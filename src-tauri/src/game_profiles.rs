//! Auto-Perfis por Jogo (Process Watcher Passivo / Anti-Cheat Safe).
//!
//! Segurança e compatibilidade com anti-cheats (ex.: Riot Vanguard / EasyAntiCheat):
//! - Enumera processos EXCLUSIVAMENTE via `WTSEnumerateProcessesW` (`wtsapi32.dll`), sem nunca
//!   chamar `OpenProcess`, `ReadProcessMemory`, `CreateToolhelp32Snapshot(MODULE)`, hooks de
//!   janela (`SetWindowLong`/WinExp) ou injeção de DLL em nenhum processo do sistema.
//! - Trocas de resolução usam apenas a API padrão de tela do Windows (`ChangeDisplaySettingsExA`),
//!   idêntica às Configurações de Tela do Windows, com snapshot do modo anterior e restauração
//!   automática ao sair do jogo.
//! - O watcher começa DESLIGADO por padrão e só roda thread em background quando explicitamente
//!   ativado pelo usuário (ou enquanto uma sessão aplicada manualmente aguarda restauração ao sair).

use crate::display_nvidia;
use crate::models::{
    ActiveGameSession, GameAutoProfile, GameAutoProfilesConfig, GameWatcherState,
    PendingGamePrompt, TaskResult,
};
use crate::optimizer;
use crate::perf_monitor;
use crate::system_ops::emit_log;
use crate::win_notify;
use chrono::Local;
use std::collections::BTreeSet;
use std::ffi::c_void;
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const CREATE_NO_WINDOW: u32 = 0x08000000;
const WATCHER_POLL_MS: u64 = 2800;
const EXIT_DEBOUNCE_TICKS: u8 = 2; // ~5.6s de tolerância para reconexões (ex.: FiveM)
const BALANCED_POWER_GUID: &str = "381b4222-f694-41f0-9685-ff5bb260df2e";
const HIGH_PERF_POWER_GUID: &str = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c";
const ULTIMATE_PERF_POWER_GUID: &str = "e9a42b02-d5df-448d-aa00-03f14749eb61";

/// Processos que nunca podem ser fechados pela ação `closeProcesses` de um perfil.
const NEVER_CLOSE_PROCESSES: &[&str] = &[
    "system",
    "registry",
    "smss",
    "csrss",
    "wininit",
    "winlogon",
    "services",
    "lsass",
    "lsaiso",
    "svchost",
    "dwm",
    "explorer",
    "fontdrvhost",
    "memcompression",
    "sihost",
    "taskhostw",
    "ctfmon",
    "runtimebroker",
    "searchhost",
    "startmenuexperiencehost",
    "shellexperiencehost",
    "textinputhost",
    "securityhealthservice",
    "securityhealthsystray",
    "msmpeng",
    "nissrv",
    "audiodg",
    "wudfhost",
    "spoolsv",
    "conhost",
    "forgepc",
    "idle",
    "vgc",
    "vgtray",
    "riotclientservices",
    "riotclientux",
    "riotclientuxrender",
    "valorant",
    "valorant-win64-shipping",
    "easyanticheat",
    "easyanticheat_eos",
    "beservice",
    "faceit",
    "faceitclient",
];

// ---------------------------------------------------------------------------
// Passive Win32 Process Enumeration (WTSEnumerateProcessesW — zero OpenProcess)
// ---------------------------------------------------------------------------

#[repr(C)]
struct WtsProcessInfoW {
    session_id: u32,
    process_id: u32,
    p_process_name: *mut u16,
    p_user_sid: *mut c_void,
}

#[link(name = "wtsapi32")]
extern "system" {
    fn WTSEnumerateProcessesW(
        h_server: *mut c_void,
        reserved: u32,
        version: u32,
        pp_process_info: *mut *mut WtsProcessInfoW,
        p_count: *mut u32,
    ) -> i32;

    fn WTSFreeMemory(p_memory: *mut c_void);
}

unsafe fn wide_ptr_to_string(ptr: *const u16) -> String {
    if ptr.is_null() {
        return String::new();
    }
    let mut len = 0usize;
    while len < 512 && *ptr.add(len) != 0 {
        len += 1;
    }
    let slice = std::slice::from_raw_parts(ptr, len);
    String::from_utf16_lossy(slice)
}

/// Lista nomes de executáveis em execução sem abrir handles (`OpenProcess`) de nenhum processo.
pub fn enumerate_running_processes_passive() -> Vec<String> {
    let mut ptr: *mut WtsProcessInfoW = std::ptr::null_mut();
    let mut count: u32 = 0;

    let ok = unsafe { WTSEnumerateProcessesW(std::ptr::null_mut(), 0, 1, &mut ptr, &mut count) };
    if ok == 0 || ptr.is_null() {
        return Vec::new();
    }

    let mut names = BTreeSet::new();
    let entries = unsafe { std::slice::from_raw_parts(ptr, count as usize) };
    for entry in entries {
        if entry.process_id == 0 || entry.p_process_name.is_null() {
            continue;
        }
        let raw = unsafe { wide_ptr_to_string(entry.p_process_name) };
        let trimmed = raw.trim();
        if trimmed.is_empty()
            || trimmed.eq_ignore_ascii_case("System")
            || trimmed.eq_ignore_ascii_case("Registry")
            || trimmed.eq_ignore_ascii_case("System Idle Process")
            || trimmed.eq_ignore_ascii_case("Memory Compression")
        {
            continue;
        }
        names.insert(trimmed.to_string());
    }

    unsafe {
        WTSFreeMemory(ptr as *mut c_void);
    }

    names.into_iter().collect()
}

// ---------------------------------------------------------------------------
// Matching, Validation & Helpers
// ---------------------------------------------------------------------------

fn strip_exe_suffix(s: &str) -> &str {
    if s.len() > 4 && s[s.len() - 4..].eq_ignore_ascii_case(".exe") {
        &s[..s.len() - 4]
    } else {
        s
    }
}

/// Wildcard `*` matcher (case-insensitive) para suportar executáveis dinâmicos como `FiveM*GTAProcess.exe`.
pub fn matches_process_pattern(pattern: &str, process_name: &str) -> bool {
    let pat_raw = pattern.trim();
    let proc_raw = process_name.trim();
    if pat_raw.is_empty() || proc_raw.is_empty() {
        return false;
    }

    let pat_lower = if pat_raw.to_ascii_lowercase().ends_with(".exe") {
        pat_raw.to_ascii_lowercase()
    } else {
        format!("{}.exe", pat_raw.to_ascii_lowercase())
    };
    let proc_lower = if proc_raw.to_ascii_lowercase().ends_with(".exe") {
        proc_raw.to_ascii_lowercase()
    } else {
        format!("{}.exe", proc_raw.to_ascii_lowercase())
    };

    wildcard_match_bytes(pat_lower.as_bytes(), proc_lower.as_bytes())
}

fn wildcard_match_bytes(pat: &[u8], text: &[u8]) -> bool {
    let (mut p, mut t) = (0usize, 0usize);
    let mut star_idx: Option<usize> = None;
    let mut match_idx: usize = 0;

    while t < text.len() {
        if p < pat.len() && pat[p] == text[t] {
            p += 1;
            t += 1;
        } else if p < pat.len() && pat[p] == b'*' {
            star_idx = Some(p);
            match_idx = t;
            p += 1;
        } else if let Some(s) = star_idx {
            p = s + 1;
            match_idx += 1;
            t = match_idx;
        } else {
            return false;
        }
    }

    while p < pat.len() && pat[p] == b'*' {
        p += 1;
    }
    p == pat.len()
}

pub fn is_protected_close_target(name: &str) -> bool {
    let clean = strip_exe_suffix(name.trim()).to_ascii_lowercase();
    if clean.is_empty() {
        return true;
    }
    if NEVER_CLOSE_PROCESSES.contains(&clean.as_str()) {
        return true;
    }
    let own = std::env::current_exe()
        .ok()
        .and_then(|p| p.file_stem().map(|s| s.to_string_lossy().to_ascii_lowercase()))
        .unwrap_or_default();
    !own.is_empty() && clean == own
}

fn find_matching_process(profile: &GameAutoProfile, running: &[String]) -> Option<String> {
    for pattern in &profile.process_names {
        for proc_name in running {
            if matches_process_pattern(pattern, proc_name) {
                return Some(proc_name.clone());
            }
        }
    }
    None
}

fn effective_mode<'a>(profile: &'a GameAutoProfile, global_mode: &'a str) -> &'a str {
    match profile.mode_override.as_str() {
        "ask" | "auto" | "manual" => profile.mode_override.as_str(),
        _ => {
            if global_mode == "auto" {
                "auto"
            } else {
                "ask"
            }
        }
    }
}

fn summarize_profile_actions(profile: &GameAutoProfile) -> Vec<String> {
    let mut actions = Vec::new();
    if profile.switch_resolution {
        if let (Some(w), Some(h)) = (profile.target_width, profile.target_height) {
            if let Some(hz) = profile.target_hz {
                actions.push(format!("Resolução {}×{} @{}Hz", w, h, hz));
            } else {
                actions.push(format!("Resolução {}×{}", w, h));
            }
        }
    }
    if profile.power_plan_high_perf {
        actions.push("Energia: Alto Desempenho".to_string());
    }
    if profile.clean_ram_standby {
        actions.push("Limpar cache de RAM (Standby)".to_string());
    }
    let close_count = profile
        .close_processes
        .iter()
        .filter(|p| !is_protected_close_target(p))
        .count();
    if close_count == 1 {
        if let Some(first) = profile
            .close_processes
            .iter()
            .find(|p| !is_protected_close_target(p))
        {
            actions.push(format!("Fechar {}", first));
        }
    } else if close_count > 1 {
        actions.push(format!("Fechar {} apps", close_count));
    }
    actions
}

// ---------------------------------------------------------------------------
// Power Plan Helpers (powercfg.exe — zero shell injection, strict GUID check)
// ---------------------------------------------------------------------------

pub fn extract_guid_from_text(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    if bytes.len() < 36 {
        return None;
    }
    for i in 0..=bytes.len() - 36 {
        let candidate = &text[i..i + 36];
        if is_valid_guid(candidate) {
            return Some(candidate.to_ascii_lowercase());
        }
    }
    None
}

pub fn is_valid_guid(s: &str) -> bool {
    if s.len() != 36 {
        return false;
    }
    for (idx, b) in s.bytes().enumerate() {
        match idx {
            8 | 13 | 18 | 23 => {
                if b != b'-' {
                    return false;
                }
            }
            _ => {
                if !b.is_ascii_hexdigit() {
                    return false;
                }
            }
        }
    }
    true
}

fn get_active_power_scheme_guid() -> Option<String> {
    let out = Command::new("powercfg")
        .arg("/getactivescheme")
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    extract_guid_from_text(&stdout)
}

fn set_power_scheme_guid(guid: &str) -> bool {
    if !is_valid_guid(guid) {
        return false;
    }
    Command::new("powercfg")
        .args(["-setactive", guid])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn activate_high_performance_plan() -> bool {
    if set_power_scheme_guid(HIGH_PERF_POWER_GUID) {
        return true;
    }
    // Fallback: duplicar Ultimate Performance se Alto Desempenho estiver oculto
    if let Ok(out) = Command::new("powercfg")
        .args(["-duplicatescheme", ULTIMATE_PERF_POWER_GUID])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            if let Some(new_guid) = extract_guid_from_text(&text) {
                return set_power_scheme_guid(&new_guid);
            }
        }
    }
    false
}

// ---------------------------------------------------------------------------
// Global Watcher Runtime State
// ---------------------------------------------------------------------------

struct WatcherRuntime {
    config: GameAutoProfilesConfig,
    paused_for_session: bool,
    active_session: Option<ActiveGameSession>,
    pending_prompt: Option<PendingGamePrompt>,
    dismissed_profile_id: Option<String>,
    running_matched_profile_id: Option<String>,
    running_matched_process: Option<String>,
    first_seen: Option<(String, Instant)>,
    missing_ticks: u8,
    watcher_running: bool,
    generation: u64,
}

impl Default for WatcherRuntime {
    fn default() -> Self {
        Self {
            config: GameAutoProfilesConfig {
                enabled: false,
                activation_mode: "ask".to_string(),
                launch_delay_secs: 3,
                notify_windows: true,
                profiles: Vec::new(),
            },
            paused_for_session: false,
            active_session: None,
            pending_prompt: None,
            dismissed_profile_id: None,
            running_matched_profile_id: None,
            running_matched_process: None,
            first_seen: None,
            missing_ticks: 0,
            watcher_running: false,
            generation: 0,
        }
    }
}

impl WatcherRuntime {
    fn snapshot(&self) -> GameWatcherState {
        GameWatcherState {
            watcher_running: self.watcher_running,
            paused_for_session: self.paused_for_session,
            enabled: self.config.enabled,
            activation_mode: self.config.activation_mode.clone(),
            active_session: self.active_session.clone(),
            pending_prompt: self.pending_prompt.clone(),
            running_matched_profile_id: self.running_matched_profile_id.clone(),
            running_matched_process: self.running_matched_process.clone(),
        }
    }

    fn should_run_thread(&self) -> bool {
        let wants_detection = self.config.enabled
            && !self.paused_for_session
            && self.config.profiles.iter().any(|p| {
                p.enabled
                    && !p.process_names.is_empty()
                    && effective_mode(p, &self.config.activation_mode) != "manual"
            });
        let wants_exit_watch = self
            .active_session
            .as_ref()
            .map(|s| s.restore_on_exit)
            .unwrap_or(false);
        wants_detection || wants_exit_watch
    }
}

static WATCHER: OnceLock<Mutex<WatcherRuntime>> = OnceLock::new();

fn runtime() -> &'static Mutex<WatcherRuntime> {
    WATCHER.get_or_init(|| Mutex::new(WatcherRuntime::default()))
}

fn emit_state(app: &AppHandle, state: &GameWatcherState) {
    let _ = app.emit("game-watcher-state", state);
}

fn ensure_watcher_lifecycle(app: &AppHandle) -> GameWatcherState {
    let (should_spawn, generation, state) = {
        let mut rt = runtime().lock().unwrap_or_else(|e| e.into_inner());
        let needs = rt.should_run_thread();
        if needs && !rt.watcher_running {
            rt.generation = rt.generation.wrapping_add(1);
            rt.watcher_running = true;
            (true, rt.generation, rt.snapshot())
        } else if !needs && rt.watcher_running {
            rt.generation = rt.generation.wrapping_add(1);
            rt.watcher_running = false;
            rt.pending_prompt = None;
            rt.first_seen = None;
            (false, rt.generation, rt.snapshot())
        } else {
            (false, rt.generation, rt.snapshot())
        }
    };

    if should_spawn {
        let app_clone = app.clone();
        std::thread::spawn(move || watcher_loop(app_clone, generation));
    }

    emit_state(app, &state);
    state
}

// ---------------------------------------------------------------------------
// Core Apply & Restore Operations
// ---------------------------------------------------------------------------

fn apply_profile_internal(
    app: &AppHandle,
    profile: &GameAutoProfile,
    matched_process: Option<String>,
    applied_manually: bool,
) -> TaskResult {
    let source = format!("Auto-Perfil · {}", profile.name);
    let mut notes: Vec<String> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();

    // Se havia outra sessão ativa, restaura antes de aplicar a nova
    let has_other_active = {
        let rt = runtime().lock().unwrap_or_else(|e| e.into_inner());
        rt.active_session
            .as_ref()
            .map(|s| s.profile_id != profile.id)
            .unwrap_or(false)
    };
    if has_other_active {
        let _ = restore_active_game_session(app);
    }

    // 1. Resolução do monitor principal (API nativa ChangeDisplaySettingsExA)
    let mut resolution_changed = false;
    let mut applied_resolution: Option<String> = None;
    let mut previous_width: Option<u32> = None;
    let mut previous_height: Option<u32> = None;
    let mut previous_hz: Option<u32> = None;

    if profile.switch_resolution {
        if let (Some(w), Some(h)) = (profile.target_width, profile.target_height) {
            let (cur_w, cur_h, cur_hz) = display_nvidia::get_primary_current_mode();
            if cur_w == w && cur_h == h && profile.target_hz.map(|t| t == cur_hz).unwrap_or(true) {
                notes.push(format!("Monitor já estava em {}×{} @{}Hz", w, h, cur_hz));
            } else {
                previous_width = Some(cur_w);
                previous_height = Some(cur_h);
                previous_hz = Some(cur_hz);
                let res = display_nvidia::switch_primary_resolution(app, w, h, profile.target_hz);
                if res.ok {
                    resolution_changed = true;
                    applied_resolution = Some(format!(
                        "{}×{} @{}Hz",
                        w,
                        h,
                        profile.target_hz.unwrap_or(cur_hz)
                    ));
                    notes.push(format!("Resolução {}×{}", w, h));
                } else {
                    warnings.push(res.message);
                }
            }
        }
    }

    // 2. Plano de energia (salva GUID anterior para restauração exata)
    let mut power_plan_changed = false;
    let mut previous_power_guid: Option<String> = None;

    if profile.power_plan_high_perf {
        let cur_guid = get_active_power_scheme_guid();
        if cur_guid
            .as_deref()
            .map(|g| g.eq_ignore_ascii_case(HIGH_PERF_POWER_GUID))
            .unwrap_or(false)
        {
            notes.push("Energia já estava em Alto Desempenho".to_string());
        } else {
            previous_power_guid = cur_guid.or_else(|| Some(BALANCED_POWER_GUID.to_string()));
            if activate_high_performance_plan() {
                power_plan_changed = true;
                notes.push("Energia: Alto Desempenho".to_string());
            } else {
                warnings.push("Não foi possível ativar o plano Alto Desempenho.".to_string());
            }
        }
    }

    // 3. Limpeza leve da Standby List (sem EmptyWorkingSet — nunca abre processos do jogo)
    if profile.clean_ram_standby {
        let ram = perf_monitor::optimize_ram_core(app, false, false);
        if ram.freed_mb > 0.0 {
            notes.push(format!("RAM Standby: {:.0} MB livres", ram.freed_mb));
        } else {
            notes.push("RAM Standby verificada".to_string());
        }
    }

    // 4. Fechar apps opcionais configurados (sempre filtrando protegidos e anti-cheats)
    let mut closed_processes: Vec<String> = Vec::new();
    if !profile.close_processes.is_empty() {
        let running = enumerate_running_processes_passive();
        for target in &profile.close_processes {
            if is_protected_close_target(target) {
                warnings.push(format!("'{}' é protegido e foi ignorado.", target));
                continue;
            }
            let is_open = running
                .iter()
                .any(|r| matches_process_pattern(target, r));
            if !is_open {
                continue;
            }
            let r = optimizer::end_process_by_name(app, target);
            if r.ok {
                closed_processes.push(target.clone());
            }
        }
        if !closed_processes.is_empty() {
            notes.push(format!("Fechados: {}", closed_processes.join(", ")));
        }
    }

    let waiting_for_game = matched_process.is_none();
    let session = ActiveGameSession {
        profile_id: profile.id.clone(),
        profile_name: profile.name.clone(),
        matched_process: matched_process.clone(),
        applied_manually,
        waiting_for_game,
        resolution_changed,
        applied_resolution,
        previous_width,
        previous_height,
        previous_hz,
        power_plan_changed,
        previous_power_guid,
        closed_processes,
        restore_on_exit: profile.restore_on_exit,
        applied_at: Local::now().format("%H:%M:%S").to_string(),
    };

    let notify_windows = {
        let mut rt = runtime().lock().unwrap_or_else(|e| e.into_inner());
        rt.active_session = Some(session);
        rt.pending_prompt = None;
        rt.dismissed_profile_id = None;
        rt.missing_ticks = 0;
        rt.config.notify_windows
    };

    let _ = ensure_watcher_lifecycle(app);

    let summary = if notes.is_empty() {
        "Nenhuma ação precisou ser alterada.".to_string()
    } else {
        notes.join(" · ")
    };

    let message = if waiting_for_game && profile.restore_on_exit {
        format!(
            "Perfil '{}' preparado ({}). Abra o jogo — quando ele fechar, o ForgePC restaura tudo automaticamente.",
            profile.name, summary
        )
    } else {
        format!("Perfil '{}' ativo: {}.", profile.name, summary)
    };

    emit_log(
        app,
        if warnings.is_empty() { "success" } else { "warn" },
        &source,
        &message,
    );

    if notify_windows && !applied_manually {
        let _ = win_notify::send_windows_notification(
            app,
            &format!("ForgePC · Perfil {} ativo", profile.name),
            &summary,
            true,
            Some("game-profile"),
        );
    }

    TaskResult {
        ok: true,
        message,
        detail: if warnings.is_empty() {
            None
        } else {
            Some(warnings.join(" | "))
        },
    }
}

pub fn restore_active_game_session(app: &AppHandle) -> TaskResult {
    let (session_opt, notify_windows) = {
        let mut rt = runtime().lock().unwrap_or_else(|e| e.into_inner());
        let s = rt.active_session.take();
        rt.missing_ticks = 0;
        (s, rt.config.notify_windows)
    };

    let Some(session) = session_opt else {
        let _ = ensure_watcher_lifecycle(app);
        return TaskResult {
            ok: true,
            message: "Nenhum perfil de jogo ativo para restaurar.".to_string(),
            detail: None,
        };
    };

    let source = format!("Auto-Perfil · {}", session.profile_name);
    let mut restored: Vec<String> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();

    if session.resolution_changed {
        if let (Some(w), Some(h)) = (session.previous_width, session.previous_height) {
            let res = display_nvidia::switch_primary_resolution(app, w, h, session.previous_hz);
            if res.ok {
                restored.push(format!(
                    "Resolução restaurada para {}×{} @{}Hz",
                    w,
                    h,
                    session.previous_hz.unwrap_or(60)
                ));
            } else {
                warnings.push(res.message);
            }
        }
    }

    if session.power_plan_changed {
        let target_guid = session
            .previous_power_guid
            .as_deref()
            .unwrap_or(BALANCED_POWER_GUID);
        if set_power_scheme_guid(target_guid) {
            restored.push("Plano de energia anterior restaurado".to_string());
        } else if set_power_scheme_guid(BALANCED_POWER_GUID) {
            restored.push("Plano de energia restaurado para Equilibrado".to_string());
        } else {
            warnings.push("Não foi possível restaurar o plano de energia.".to_string());
        }
    }

    let _ = ensure_watcher_lifecycle(app);

    let summary = if restored.is_empty() {
        format!("Sessão '{}' encerrada.", session.profile_name)
    } else {
        format!("Perfil '{}' restaurado: {}.", session.profile_name, restored.join(" · "))
    };

    emit_log(
        app,
        if warnings.is_empty() { "success" } else { "warn" },
        &source,
        &summary,
    );

    if notify_windows && !restored.is_empty() {
        let _ = win_notify::send_windows_notification(
            app,
            &format!("ForgePC · {} fechado", session.profile_name),
            &restored.join(" · "),
            true,
            Some("game-profile"),
        );
    }

    TaskResult {
        ok: warnings.is_empty(),
        message: summary,
        detail: if warnings.is_empty() {
            None
        } else {
            Some(warnings.join(" | "))
        },
    }
}

/// Restaura com segurança qualquer sessão ativa quando o ForgePC for fechado.
pub fn restore_on_app_exit(app: &AppHandle) {
    let should_restore = {
        let rt = runtime().lock().unwrap_or_else(|e| e.into_inner());
        rt.active_session
            .as_ref()
            .map(|s| s.restore_on_exit && (s.resolution_changed || s.power_plan_changed))
            .unwrap_or(false)
    };
    if should_restore {
        let _ = restore_active_game_session(app);
    }
}

// ---------------------------------------------------------------------------
// Background Watcher Loop (Passive, Gentle, Debounced)
// ---------------------------------------------------------------------------

enum TickAction {
    None,
    EmitState(GameWatcherState),
    TriggerAutoApply {
        profile: GameAutoProfile,
        matched_process: String,
    },
    TriggerPromptNotify {
        state: GameWatcherState,
        title: String,
        body: String,
    },
    TriggerRestore,
}

fn evaluate_watcher_tick(running: &[String], now: Instant) -> TickAction {
    let mut rt = runtime().lock().unwrap_or_else(|e| e.into_inner());

    // 1. Se há sessão ativa, acompanha o ciclo de vida do processo do jogo
    if let Some(active) = rt.active_session.clone() {
        let matched = rt
            .config
            .profiles
            .iter()
            .find(|p| p.id == active.profile_id)
            .and_then(|p| find_matching_process(p, running));

        let prev_matched = rt.running_matched_process.clone();
        rt.running_matched_profile_id = matched.as_ref().map(|_| active.profile_id.clone());
        rt.running_matched_process = matched.clone();

        if let Some(proc_name) = matched {
            rt.missing_ticks = 0;
            if let Some(sess) = rt.active_session.as_mut() {
                if sess.waiting_for_game || sess.matched_process.as_deref() != Some(proc_name.as_str()) {
                    sess.waiting_for_game = false;
                    sess.matched_process = Some(proc_name);
                    return TickAction::EmitState(rt.snapshot());
                }
            }
            if prev_matched != rt.running_matched_process {
                return TickAction::EmitState(rt.snapshot());
            }
            return TickAction::None;
        }

        // Jogo não encontrado neste tick:
        if active.waiting_for_game {
            // Aplicado manualmente antes de abrir o jogo — ainda aguardando ele abrir.
            return TickAction::None;
        }

        if active.restore_on_exit {
            rt.missing_ticks = rt.missing_ticks.saturating_add(1);
            if rt.missing_ticks >= EXIT_DEBOUNCE_TICKS {
                return TickAction::TriggerRestore;
            }
        }
        return TickAction::None;
    }

    // 2. Sem sessão ativa: se watcher estiver desativado ou pausado, não detecta novos jogos
    if !rt.config.enabled || rt.paused_for_session {
        return TickAction::None;
    }

    // Procura o primeiro perfil habilitado (não-manual) cujo executável está rodando
    let mut detected: Option<(GameAutoProfile, String)> = None;
    for profile in &rt.config.profiles {
        if !profile.enabled || profile.process_names.is_empty() {
            continue;
        }
        if effective_mode(profile, &rt.config.activation_mode) == "manual" {
            continue;
        }
        if let Some(proc_name) = find_matching_process(profile, running) {
            detected = Some((profile.clone(), proc_name));
            break;
        }
    }

    let Some((profile, proc_name)) = detected else {
        let mut changed = false;
        if rt.running_matched_profile_id.is_some() {
            rt.running_matched_profile_id = None;
            rt.running_matched_process = None;
            changed = true;
        }
        if rt.pending_prompt.is_some() {
            rt.pending_prompt = None;
            changed = true;
        }
        rt.dismissed_profile_id = None;
        rt.first_seen = None;
        return if changed {
            TickAction::EmitState(rt.snapshot())
        } else {
            TickAction::None
        };
    };

    rt.running_matched_profile_id = Some(profile.id.clone());
    rt.running_matched_process = Some(proc_name.clone());

    // Usuário clicou "Ignorar desta vez" enquanto este jogo continua aberto
    if rt.dismissed_profile_id.as_deref() == Some(profile.id.as_str()) {
        return TickAction::None;
    }

    // Já existe um prompt aberto para este perfil
    if rt
        .pending_prompt
        .as_ref()
        .map(|p| p.profile_id == profile.id)
        .unwrap_or(false)
    {
        return TickAction::None;
    }

    // Aguarda o delay configurado (launch_delay_secs) antes de disparar
    let delay = Duration::from_secs(rt.config.launch_delay_secs as u64);
    match &rt.first_seen {
        Some((id, since)) if id == &profile.id => {
            if now.duration_since(*since) < delay {
                return TickAction::None;
            }
        }
        _ => {
            rt.first_seen = Some((profile.id.clone(), now));
            if !delay.is_zero() {
                return TickAction::EmitState(rt.snapshot());
            }
        }
    }

    let mode = effective_mode(&profile, &rt.config.activation_mode);
    if mode == "auto" {
        return TickAction::TriggerAutoApply {
            profile,
            matched_process: proc_name,
        };
    }

    // Modo "ask" (Perguntar antes — padrão recomendado)
    let summary = summarize_profile_actions(&profile);
    let prompt = PendingGamePrompt {
        profile_id: profile.id.clone(),
        profile_name: profile.name.clone(),
        matched_process: proc_name.clone(),
        actions_summary: summary.clone(),
        has_resolution_change: profile.switch_resolution
            && profile.target_width.is_some()
            && profile.target_height.is_some(),
        anti_cheat_level: profile.anti_cheat_level.clone(),
        detected_at: Local::now().format("%H:%M:%S").to_string(),
    };
    rt.pending_prompt = Some(prompt);
    let state = rt.snapshot();
    let should_notify = rt.config.notify_windows;

    if should_notify {
        let body = if summary.is_empty() {
            "Abra o ForgePC para confirmar a aplicação do perfil.".to_string()
        } else {
            format!("Abra o ForgePC para confirmar: {}.", summary.join(" · "))
        };
        TickAction::TriggerPromptNotify {
            state,
            title: format!("{} detectado — aplicar perfil?", profile.name),
            body,
        }
    } else {
        TickAction::EmitState(state)
    }
}

fn watcher_loop(app: AppHandle, my_generation: u64) {
    loop {
        // Verifica se esta geração ainda está ativa
        let still_mine = {
            let rt = runtime().lock().unwrap_or_else(|e| e.into_inner());
            rt.watcher_running && rt.generation == my_generation
        };
        if !still_mine {
            break;
        }

        let running = enumerate_running_processes_passive();
        let action = evaluate_watcher_tick(&running, Instant::now());

        match action {
            TickAction::None => {}
            TickAction::EmitState(state) => {
                emit_state(&app, &state);
            }
            TickAction::TriggerAutoApply {
                profile,
                matched_process,
            } => {
                let _ = apply_profile_internal(&app, &profile, Some(matched_process), false);
            }
            TickAction::TriggerPromptNotify { state, title, body } => {
                emit_state(&app, &state);
                let _ = win_notify::send_windows_notification(
                    &app,
                    &title,
                    &body,
                    false,
                    Some("game-profile-prompt"),
                );
            }
            TickAction::TriggerRestore => {
                let _ = restore_active_game_session(&app);
            }
        }

        // Dorme em fatias curtas para encerrar rápido se o usuário desligar o watcher
        let mut slept = 0u64;
        while slept < WATCHER_POLL_MS {
            std::thread::sleep(Duration::from_millis(350));
            slept += 350;
            let keep = {
                let rt = runtime().lock().unwrap_or_else(|e| e.into_inner());
                rt.watcher_running && rt.generation == my_generation
            };
            if !keep {
                return;
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Public API for Tauri Commands
// ---------------------------------------------------------------------------

pub fn sync_game_profiles_config(
    app: &AppHandle,
    config: GameAutoProfilesConfig,
) -> GameWatcherState {
    {
        let mut rt = runtime().lock().unwrap_or_else(|e| e.into_inner());
        rt.config = config;
        if !rt.config.enabled {
            rt.pending_prompt = None;
            rt.first_seen = None;
        }
    }
    ensure_watcher_lifecycle(app)
}

pub fn get_game_watcher_state() -> GameWatcherState {
    let rt = runtime().lock().unwrap_or_else(|e| e.into_inner());
    rt.snapshot()
}

pub fn set_game_watcher_paused(app: &AppHandle, paused: bool) -> GameWatcherState {
    {
        let mut rt = runtime().lock().unwrap_or_else(|e| e.into_inner());
        rt.paused_for_session = paused;
        if paused {
            rt.pending_prompt = None;
            rt.first_seen = None;
        }
    }
    let state = ensure_watcher_lifecycle(app);
    emit_log(
        app,
        "info",
        "Auto-Perfis",
        if paused {
            "Monitoramento de jogos pausado para esta sessão."
        } else {
            "Monitoramento de jogos retomado."
        },
    );
    state
}

pub fn apply_game_profile_now(app: &AppHandle, profile_id: &str) -> TaskResult {
    let profile_opt = {
        let rt = runtime().lock().unwrap_or_else(|e| e.into_inner());
        rt.config
            .profiles
            .iter()
            .find(|p| p.id == profile_id)
            .cloned()
    };

    let Some(profile) = profile_opt else {
        return TaskResult {
            ok: false,
            message: format!("Perfil de jogo '{}' não encontrado.", profile_id),
            detail: None,
        };
    };

    let running = enumerate_running_processes_passive();
    let matched = find_matching_process(&profile, &running);
    apply_profile_internal(app, &profile, matched, true)
}

pub fn dismiss_pending_game_prompt(app: &AppHandle, profile_id: &str) -> GameWatcherState {
    let state = {
        let mut rt = runtime().lock().unwrap_or_else(|e| e.into_inner());
        if rt
            .pending_prompt
            .as_ref()
            .map(|p| p.profile_id == profile_id)
            .unwrap_or(false)
        {
            rt.pending_prompt = None;
        }
        rt.dismissed_profile_id = Some(profile_id.to_string());
        rt.snapshot()
    };
    emit_state(app, &state);
    state
}

pub fn list_running_process_names() -> Vec<String> {
    enumerate_running_processes_passive()
}

// ---------------------------------------------------------------------------
// Unit Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wildcard_matches_valorant_and_fivem_builds() {
        assert!(matches_process_pattern(
            "VALORANT-Win64-Shipping.exe",
            "valorant-win64-shipping.exe"
        ));
        assert!(matches_process_pattern(
            "FiveM*GTAProcess.exe",
            "FiveM_b3095_GTAProcess.exe"
        ));
        assert!(matches_process_pattern(
            "FiveM*GTAProcess.exe",
            "FiveM_GTAProcess.exe"
        ));
        assert!(matches_process_pattern("chrome", "chrome.exe"));
        assert!(!matches_process_pattern("GTA5.exe", "VALORANT-Win64-Shipping.exe"));
        assert!(!matches_process_pattern("", "chrome.exe"));
    }

    #[test]
    fn protected_process_list_blocks_vanguard_and_system() {
        assert!(is_protected_close_target("vgc.exe"));
        assert!(is_protected_close_target("vgtray"));
        assert!(is_protected_close_target("VALORANT-Win64-Shipping.exe"));
        assert!(is_protected_close_target("EasyAntiCheat_EOS.exe"));
        assert!(is_protected_close_target("explorer.exe"));
        assert!(is_protected_close_target("ForgePC.exe"));
        assert!(!is_protected_close_target("chrome.exe"));
        assert!(!is_protected_close_target("Spotify.exe"));
    }

    #[test]
    fn guid_validation_and_extraction_works() {
        let sample = "Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Equilibrado)";
        assert_eq!(
            extract_guid_from_text(sample).as_deref(),
            Some("381b4222-f694-41f0-9685-ff5bb260df2e")
        );
        assert!(is_valid_guid("8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c"));
        assert!(!is_valid_guid("not-a-guid-at-all"));
        assert!(!is_valid_guid("8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c; calc"));
    }

    #[test]
    fn passive_wts_enumeration_lists_real_processes() {
        let list = enumerate_running_processes_passive();
        assert!(!list.is_empty(), "WTSEnumerateProcessesW should list active Windows processes");
        assert!(list.iter().any(|n| n.to_ascii_lowercase().ends_with(".exe")));
    }

    #[test]
    fn default_watcher_is_disabled_and_ask_mode_creates_prompt_without_auto_apply() {
        let mut rt = runtime().lock().unwrap_or_else(|e| e.into_inner());
        *rt = WatcherRuntime::default();
        assert!(!rt.config.enabled);
        assert!(!rt.should_run_thread());

        rt.config.enabled = true;
        rt.config.activation_mode = "auto".to_string();
        rt.config.launch_delay_secs = 0;
        rt.config.notify_windows = false;
        rt.config.profiles = vec![GameAutoProfile {
            id: "auto-valorant".to_string(),
            name: "VALORANT".to_string(),
            process_names: vec!["VALORANT-Win64-Shipping.exe".to_string()],
            enabled: true,
            mode_override: "ask".to_string(),
            switch_resolution: false,
            target_width: Some(1568),
            target_height: Some(1080),
            target_hz: None,
            power_plan_high_perf: true,
            clean_ram_standby: false,
            close_processes: vec![],
            restore_on_exit: true,
            anti_cheat_level: Some("kernel".to_string()),
            anti_cheat_note: None,
        }];
        drop(rt);

        let running = vec!["VALORANT-Win64-Shipping.exe".to_string()];
        let action = evaluate_watcher_tick(&running, Instant::now());
        match action {
            TickAction::EmitState(st) => {
                assert!(st.pending_prompt.is_some(), "mode_override='ask' must prompt instead of auto-applying");
                assert!(st.active_session.is_none());
            }
            _ => panic!("Expected EmitState with pending_prompt for mode_override='ask'"),
        }

        // Cleanup global static state after test
        let mut rt = runtime().lock().unwrap_or_else(|e| e.into_inner());
        *rt = WatcherRuntime::default();
    }
}
