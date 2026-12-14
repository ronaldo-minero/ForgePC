//! Configurador do Medal.tv.
//!
//! O Medal guarda as configurações em `%APPDATA%\Medal\medal-<userId>.db` (SQLite em modo WAL),
//! tabela `key_values(key TEXT UNIQUE, value BLOB)`, com os valores em JSONB nativo do SQLite.
//! Leitura: `json(value)`. Escrita: `jsonb(?)`.
//!
//! Regras de segurança:
//! - Só grava com o Medal fechado (ele mantém tudo em memória e regravaria por cima).
//! - Só grava as chaves que mudaram em relação ao valor efetivo atual (chave ausente = padrão do Medal).
//! - Antes de gravar, faz backup consistente com a API de backup do SQLite em
//!   `ForgePC_Data/backups/medal/` (um "original", que nunca é sobrescrito, e um "antes da última aplicação").
//! - Os valores padrão abaixo foram tirados do próprio app do Medal (v24.20).

use crate::models::{MedalAudioSource, MedalConfig, MedalStatus, TaskResult};
use crate::system_ops::{emit_log, get_portable_paths};
use rusqlite::{params, Connection, OpenFlags, MAIN_DB};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

const CREATE_NO_WINDOW: u32 = 0x08000000;
const LOG_SOURCE: &str = "Medal";
const MEDAL_PROCESSES: [&str; 3] = ["Medal.exe", "MedalEncoder.exe", "medal-overlay.exe"];

pub type KvMap = HashMap<String, Value>;

// ---------------------------------------------------------------------------
// Padrões do Medal (chave ausente no banco = este valor)
// ---------------------------------------------------------------------------

fn default_value(key: &str) -> Value {
    match key {
        "MultipleAudioTracks" | "ShowOverlay" | "GlobalSoundAlerts" | "ClipSavedSoundAlerts"
        | "AllowNotificationPopups" | "DiscordRpcEnabled" | "DiscordRpcShowSubgame" | "MicEnabled"
        | "ICYMIEnabled" | "LaunchAutomatically" => json!(true),
        "ShowCursor" | "QuitOnClose" | "FreeUpSpace" | "StartMinimized" | "StreamerMode"
        | "GameAudioOnly" | "PushToTalkEnabled" | "MonoMicAudio" | "MicNoiseSuppressionEnabled"
        | "MicNoiseGateEnabled" => json!(false),
        "MicSoundGain" => json!(50),
        "MicNoiseGateThreshold" => json!(-100),
        "SelectedMicDevice" => json!("Auto"),
        "SelectedAudioDevices" => json!(["Auto"]),
        "RecordingPreset" => json!("high"),
        "Resolution" => json!({ "width": 1280, "height": 720 }),
        "TargetFPS" => json!(30),
        "Bitrate" => json!(10),
        "Codec" => json!("H264"),
        "FpsMode" => json!("VFR"),
        "Encoder" => json!("GPU"),
        "DefaultPrivacy" => json!("Public"),
        "AudioModeConfig" | "LastSplitByProcessConfig" => json!({
            "type": "splitByProcess",
            "sources": [{ "id": "game-audio", "enabled": true, "volume": 100 }]
        }),
        "LastAllPcAudioConfig" => json!({
            "type": "allPcAudio",
            "pcAudioEnabled": true,
            "volume": 100,
            "devices": [{ "id": "auto", "name": "Auto", "selected": true }]
        }),
        _ => Value::Null,
    }
}

fn effective(map: &KvMap, key: &str) -> Value {
    map.get(key).cloned().unwrap_or_else(|| default_value(key))
}

fn eff_bool(map: &KvMap, key: &str) -> bool {
    effective(map, key).as_bool().unwrap_or(false)
}

fn eff_i64(map: &KvMap, key: &str) -> i64 {
    let v = effective(map, key);
    v.as_i64()
        .or_else(|| v.as_f64().map(|f| f.round() as i64))
        .unwrap_or_else(|| default_value(key).as_i64().unwrap_or(0))
}

fn eff_str(map: &KvMap, key: &str) -> String {
    match effective(map, key) {
        Value::String(s) => s,
        _ => default_value(key).as_str().unwrap_or("").to_string(),
    }
}

// ---------------------------------------------------------------------------
// Hotkeys
// ---------------------------------------------------------------------------

fn hotkey_action_base(action: &str) -> &str {
    action.split(';').next().unwrap_or(action)
}

fn find_hotkey<'a>(list: &'a [Value], base: &str) -> Option<&'a Value> {
    list.iter().find(|h| {
        h.get("action")
            .and_then(Value::as_str)
            .map(|a| hotkey_action_base(a) == base)
            .unwrap_or(false)
    })
}

fn hotkey_inputs(list: &[Value], base: &str) -> String {
    find_hotkey(list, base)
        .and_then(|h| h.get("inputs"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

fn clip_length(list: &[Value]) -> u32 {
    find_hotkey(list, "clip")
        .and_then(|h| h.get("action"))
        .and_then(Value::as_str)
        .and_then(|a| a.split(';').find_map(|p| p.strip_prefix("length=")))
        .and_then(|n| n.trim().parse::<u32>().ok())
        .unwrap_or(30)
}

/// Atualiza (ou cria) a entrada de uma ação, preservando todas as outras hotkeys.
fn upsert_hotkey(list: &mut Vec<Value>, base: &str, action: &str, kind: &str, inputs: &str) {
    if let Some(entry) = list.iter_mut().find(|h| {
        h.get("action")
            .and_then(Value::as_str)
            .map(|a| hotkey_action_base(a) == base)
            .unwrap_or(false)
    }) {
        if let Some(obj) = entry.as_object_mut() {
            obj.insert("action".into(), json!(action));
            obj.insert("inputs".into(), json!(inputs));
            obj.entry("device").or_insert(json!("keyboard"));
            obj.entry("type").or_insert(json!(kind));
        }
        return;
    }
    if inputs.is_empty() {
        return; // não cria entrada vazia para uma ação que não existia
    }
    list.push(json!({ "action": action, "device": "keyboard", "type": kind, "inputs": inputs }));
}

/// Normaliza um atalho para o formato do Medal: modificadores em maiúsculas na ordem
/// CTRL, ALT, SHIFT; letras em minúsculas; demais teclas em maiúsculas; separador " + ".
pub fn normalize_hotkey(raw: &str) -> String {
    let parts: Vec<String> = raw
        .split('+')
        .map(|p| p.trim())
        .filter(|p| !p.is_empty())
        .map(|p| p.to_string())
        .collect();
    // "NUMPAD +" vira ["NUMPAD", ""] no split acima: trata o caso explicitamente.
    let raw_upper = raw.to_uppercase();
    let numpad_plus = raw_upper.trim_end().ends_with("NUMPAD +");
    let mut mods: Vec<&str> = Vec::new();
    let mut key = String::new();
    for p in &parts {
        match p.to_uppercase().as_str() {
            "CTRL" | "CONTROL" => mods.push("CTRL"),
            "ALT" => mods.push("ALT"),
            "SHIFT" => mods.push("SHIFT"),
            _ => key = p.clone(),
        }
    }
    if numpad_plus {
        key = "NUMPAD +".to_string();
    }
    if key.is_empty() {
        return String::new();
    }
    let key = if key.chars().count() == 1 && key.chars().all(|c| c.is_ascii_alphabetic()) {
        key.to_lowercase()
    } else {
        key.to_uppercase()
    };
    let order = ["CTRL", "ALT", "SHIFT"];
    let mut out: Vec<String> = order
        .iter()
        .filter(|m| mods.contains(m))
        .map(|m| m.to_string())
        .collect();
    out.push(key);
    out.join(" + ")
}

// ---------------------------------------------------------------------------
// Leitura: KvMap -> MedalConfig
// ---------------------------------------------------------------------------

fn parse_sources(v: &Value) -> Vec<MedalAudioSource> {
    v.get("sources")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|s| {
                    Some(MedalAudioSource {
                        id: s.get("id")?.as_str()?.to_string(),
                        enabled: s.get("enabled").and_then(Value::as_bool).unwrap_or(true),
                        volume: s.get("volume").and_then(Value::as_u64).unwrap_or(100).min(100) as u32,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_config(map: &KvMap) -> MedalConfig {
    let hotkeys: Vec<Value> = effective(map, "Hotkeys").as_array().cloned().unwrap_or_default();

    let audio_mode_cfg = effective(map, "AudioModeConfig");
    let audio_mode = audio_mode_cfg
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("splitByProcess")
        .to_string();
    let split_cfg = if audio_mode == "splitByProcess" {
        audio_mode_cfg.clone()
    } else {
        effective(map, "LastSplitByProcessConfig")
    };
    let all_cfg = if audio_mode == "allPcAudio" {
        audio_mode_cfg.clone()
    } else {
        effective(map, "LastAllPcAudioConfig")
    };
    let mut output_devices: Vec<String> = all_cfg
        .get("devices")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter(|d| d.get("selected").and_then(Value::as_bool).unwrap_or(false))
                .filter_map(|d| {
                    if d.get("id").and_then(Value::as_str) == Some("auto") {
                        Some("Auto".to_string())
                    } else {
                        d.get("name").and_then(Value::as_str).map(str::to_string)
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    if output_devices.is_empty() {
        output_devices.push("Auto".into());
    }

    let resolution = effective(map, "Resolution");
    let mut split_sources = parse_sources(&split_cfg);
    if split_sources.is_empty() {
        split_sources = parse_sources(&default_value("LastSplitByProcessConfig"));
    }

    MedalConfig {
        clip_key: hotkey_inputs(&hotkeys, "clip"),
        clip_seconds: clip_length(&hotkeys),
        bookmark_key: hotkey_inputs(&hotkeys, "bookmark"),
        screenshot_key: hotkey_inputs(&hotkeys, "screenshot"),
        push_to_talk_key: hotkey_inputs(&hotkeys, "ptt_hold"),
        multiple_audio_tracks: eff_bool(map, "MultipleAudioTracks"),
        audio_mode,
        split_sources,
        all_pc_enabled: all_cfg.get("pcAudioEnabled").and_then(Value::as_bool).unwrap_or(true),
        all_pc_volume: all_cfg.get("volume").and_then(Value::as_u64).unwrap_or(100).min(100) as u32,
        output_devices,
        game_audio_only: eff_bool(map, "GameAudioOnly"),
        mic_device: eff_str(map, "SelectedMicDevice"),
        mic_enabled: eff_bool(map, "MicEnabled"),
        mic_gain: eff_i64(map, "MicSoundGain").clamp(0, 100) as u32,
        mono_mic: eff_bool(map, "MonoMicAudio"),
        noise_suppression: eff_bool(map, "MicNoiseSuppressionEnabled"),
        noise_gate: eff_bool(map, "MicNoiseGateEnabled"),
        noise_gate_threshold: eff_i64(map, "MicNoiseGateThreshold").clamp(-100, 0) as i32,
        push_to_talk: eff_bool(map, "PushToTalkEnabled"),
        discord_rpc: eff_bool(map, "DiscordRpcEnabled"),
        discord_rpc_subgame: eff_bool(map, "DiscordRpcShowSubgame"),
        recording_preset: eff_str(map, "RecordingPreset"),
        width: resolution.get("width").and_then(Value::as_u64).unwrap_or(1280) as u32,
        height: resolution.get("height").and_then(Value::as_u64).unwrap_or(720) as u32,
        target_fps: eff_i64(map, "TargetFPS").max(1) as u32,
        bitrate: eff_i64(map, "Bitrate").max(1) as u32,
        codec: eff_str(map, "Codec"),
        fps_mode: eff_str(map, "FpsMode"),
        encoder: eff_str(map, "Encoder"),
        clip_folder: eff_str(map, "ClipFolder"),
        show_overlay: eff_bool(map, "ShowOverlay"),
        show_cursor: eff_bool(map, "ShowCursor"),
        global_sound_alerts: eff_bool(map, "GlobalSoundAlerts"),
        clip_saved_sound_alerts: eff_bool(map, "ClipSavedSoundAlerts"),
        allow_notification_popups: eff_bool(map, "AllowNotificationPopups"),
        icymi_enabled: eff_bool(map, "ICYMIEnabled"),
        launch_automatically: eff_bool(map, "LaunchAutomatically"),
        start_minimized: eff_bool(map, "StartMinimized"),
        quit_on_close: eff_bool(map, "QuitOnClose"),
        free_up_space: eff_bool(map, "FreeUpSpace"),
        streamer_mode: eff_bool(map, "StreamerMode"),
        default_privacy: eff_str(map, "DefaultPrivacy"),
    }
}

// ---------------------------------------------------------------------------
// Escrita: MedalConfig -> lista de chaves alteradas
// ---------------------------------------------------------------------------

const VALID_FPS: [u32; 5] = [24, 30, 60, 120, 144];

fn sanitize(cfg: &MedalConfig) -> Result<MedalConfig, String> {
    let mut c = cfg.clone();
    c.clip_key = normalize_hotkey(&c.clip_key);
    if c.clip_key.is_empty() {
        return Err("Defina uma tecla para clipar.".into());
    }
    c.bookmark_key = normalize_hotkey(&c.bookmark_key);
    c.screenshot_key = normalize_hotkey(&c.screenshot_key);
    c.push_to_talk_key = normalize_hotkey(&c.push_to_talk_key);
    c.clip_seconds = c.clip_seconds.clamp(5, 600);
    if c.audio_mode != "allPcAudio" {
        c.audio_mode = "splitByProcess".into();
    }
    for s in &mut c.split_sources {
        s.id = s.id.trim().to_string();
        s.volume = s.volume.min(100);
    }
    c.split_sources.retain(|s| !s.id.is_empty());
    c.split_sources.dedup_by(|a, b| a.id.eq_ignore_ascii_case(&b.id));
    if !c.split_sources.iter().any(|s| s.id == "game-audio") {
        c.split_sources.insert(0, MedalAudioSource { id: "game-audio".into(), enabled: true, volume: 100 });
    }
    c.all_pc_volume = c.all_pc_volume.min(100);
    c.output_devices.retain(|d| !d.trim().is_empty());
    if c.output_devices.is_empty() {
        c.output_devices.push("Auto".into());
    }
    if c.mic_device.trim().is_empty() {
        c.mic_device = "Auto".into();
    }
    c.mic_gain = c.mic_gain.min(100);
    c.noise_gate_threshold = c.noise_gate_threshold.clamp(-100, 0);
    if !["low", "high", "fullHD", "custom"].contains(&c.recording_preset.as_str()) {
        c.recording_preset = "custom".into();
    }
    if !VALID_FPS.contains(&c.target_fps) {
        c.target_fps = 60;
    }
    c.bitrate = c.bitrate.clamp(1, 100);
    if !["H264", "H265", "AV1"].contains(&c.codec.as_str()) {
        c.codec = "H264".into();
    }
    if c.fps_mode != "CFR" {
        c.fps_mode = "VFR".into();
    }
    if c.encoder != "CPU" {
        c.encoder = "GPU".into();
    }
    if c.default_privacy != "Unlisted" {
        c.default_privacy = "Public".into();
    }
    c.clip_folder = c.clip_folder.trim().to_string();
    Ok(c)
}

fn build_all_pc_config(base: &Value, c: &MedalConfig) -> Value {
    let mut obj = base.as_object().cloned().unwrap_or_default();
    let auto = c.output_devices.iter().any(|d| d.eq_ignore_ascii_case("auto"));
    let mut devices = vec![json!({ "id": "auto", "name": "Auto", "selected": auto })];
    for d in c.output_devices.iter().filter(|d| !d.eq_ignore_ascii_case("auto")) {
        devices.push(json!({ "id": d, "name": d, "selected": true }));
    }
    obj.insert("type".into(), json!("allPcAudio"));
    obj.insert("pcAudioEnabled".into(), json!(c.all_pc_enabled));
    obj.insert("volume".into(), json!(c.all_pc_volume));
    obj.insert("devices".into(), Value::Array(devices));
    Value::Object(obj)
}

fn build_split_config(base: &Value, c: &MedalConfig) -> Value {
    let mut obj = base.as_object().cloned().unwrap_or_default();
    obj.insert("type".into(), json!("splitByProcess"));
    obj.insert(
        "sources".into(),
        Value::Array(
            c.split_sources
                .iter()
                .map(|s| json!({ "id": s.id, "enabled": s.enabled, "volume": s.volume }))
                .collect(),
        ),
    );
    Value::Object(obj)
}

/// Serial do volume no formato do Medal ("win32:9a30d9a7") e a raiz ("C:\\").
fn volume_id_for(folder: &str) -> Option<(String, String)> {
    let drive: String = folder.chars().take(2).collect();
    if drive.len() != 2 || !drive.ends_with(':') {
        return None;
    }
    let out = Command::new("cmd")
        .args(["/c", "vol", &drive])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    let serial = text.split_whitespace().find(|w| {
        w.len() == 9 && w.as_bytes()[4] == b'-' && w.chars().filter(|c| *c != '-').all(|c| c.is_ascii_hexdigit())
    })?;
    Some((
        format!("win32:{}", serial.replace('-', "").to_lowercase()),
        format!("{}\\", drive.to_uppercase()),
    ))
}

/// Calcula as chaves que precisam ser gravadas. Compara com o valor efetivo atual
/// (chave ausente = padrão do Medal) e só devolve o que realmente mudou.
pub fn build_writes(
    current: &KvMap,
    cfg: &MedalConfig,
    volume_lookup: &dyn Fn(&str) -> Option<(String, String)>,
) -> Vec<(String, Value)> {
    let mut out: Vec<(String, Value)> = Vec::new();
    let mut put = |key: &str, value: Value| {
        if effective(current, key) != value {
            out.push((key.to_string(), value));
        }
    };

    // Hotkeys: só altera clip/bookmark/screenshot/ptt; as demais ficam intactas.
    let mut hotkeys: Vec<Value> = effective(current, "Hotkeys").as_array().cloned().unwrap_or_default();
    upsert_hotkey(&mut hotkeys, "clip", &format!("clip;length={}", cfg.clip_seconds), "short_press", &cfg.clip_key);
    upsert_hotkey(&mut hotkeys, "bookmark", "bookmark", "short_press", &cfg.bookmark_key);
    upsert_hotkey(&mut hotkeys, "screenshot", "screenshot", "short_press", &cfg.screenshot_key);
    upsert_hotkey(&mut hotkeys, "ptt_hold", "ptt_hold", "hold", &cfg.push_to_talk_key);
    if current.contains_key("Hotkeys") || !hotkeys.is_empty() {
        put("Hotkeys", Value::Array(hotkeys));
    }

    // Áudio: a config ativa vai em AudioModeConfig; a do outro modo fica guardada em Last*
    // (só gravada se já existir ou se o modo estiver mudando, para não perder as fontes).
    let active = effective(current, "AudioModeConfig");
    let active_type = active.get("type").and_then(Value::as_str).unwrap_or("splitByProcess").to_string();
    let split_base = if active_type == "splitByProcess" { active.clone() } else { effective(current, "LastSplitByProcessConfig") };
    let all_base = if active_type == "allPcAudio" { active.clone() } else { effective(current, "LastAllPcAudioConfig") };
    let split = build_split_config(&split_base, cfg);
    let all_pc = build_all_pc_config(&all_base, cfg);
    let mode_changed = active_type != cfg.audio_mode;
    if current.contains_key("LastSplitByProcessConfig") || mode_changed {
        put("LastSplitByProcessConfig", split.clone());
    }
    if current.contains_key("LastAllPcAudioConfig") || mode_changed {
        put("LastAllPcAudioConfig", all_pc.clone());
    }
    if cfg.audio_mode == "allPcAudio" {
        put("AudioModeConfig", all_pc);
        let selected: Vec<Value> = if cfg.output_devices.iter().any(|d| d.eq_ignore_ascii_case("auto")) {
            vec![json!("Auto")]
        } else {
            cfg.output_devices.iter().map(|d| json!(d)).collect()
        };
        put("SelectedAudioDevices", Value::Array(selected));
    } else {
        put("AudioModeConfig", split);
    }
    put("MultipleAudioTracks", json!(cfg.multiple_audio_tracks));
    put("GameAudioOnly", json!(cfg.game_audio_only));

    // Microfone
    put("SelectedMicDevice", json!(cfg.mic_device));
    put("MicEnabled", json!(cfg.mic_enabled));
    put("MicSoundGain", json!(cfg.mic_gain));
    put("MonoMicAudio", json!(cfg.mono_mic));
    put("MicNoiseSuppressionEnabled", json!(cfg.noise_suppression));
    put("MicNoiseGateEnabled", json!(cfg.noise_gate));
    put("MicNoiseGateThreshold", json!(cfg.noise_gate_threshold));
    put("PushToTalkEnabled", json!(cfg.push_to_talk));

    // Discord
    put("DiscordRpcEnabled", json!(cfg.discord_rpc));
    put("DiscordRpcShowSubgame", json!(cfg.discord_rpc_subgame));

    // Vídeo
    put("RecordingPreset", json!(cfg.recording_preset));
    put("Resolution", json!({ "width": cfg.width, "height": cfg.height }));
    put("TargetFPS", json!(cfg.target_fps));
    put("Bitrate", json!(cfg.bitrate));
    put("Codec", json!(cfg.codec));
    put("FpsMode", json!(cfg.fps_mode));
    put("Encoder", json!(cfg.encoder));

    // Pasta de clipes (+ volume, para o Medal localizar o disco)
    if !cfg.clip_folder.is_empty() && effective(current, "ClipFolder") != json!(cfg.clip_folder) {
        put("ClipFolder", json!(cfg.clip_folder));
        if let Some((vol_id, root)) = volume_lookup(&cfg.clip_folder) {
            put("ClipFolderVolumeId", json!(vol_id));
            let mut roots: Map<String, Value> =
                effective(current, "VolumeRoots").as_object().cloned().unwrap_or_default();
            roots.insert(vol_id, json!(root));
            put("VolumeRoots", Value::Object(roots));
        }
    }

    // Extras
    put("ShowOverlay", json!(cfg.show_overlay));
    put("ShowCursor", json!(cfg.show_cursor));
    put("GlobalSoundAlerts", json!(cfg.global_sound_alerts));
    put("ClipSavedSoundAlerts", json!(cfg.clip_saved_sound_alerts));
    put("AllowNotificationPopups", json!(cfg.allow_notification_popups));
    put("ICYMIEnabled", json!(cfg.icymi_enabled));
    put("LaunchAutomatically", json!(cfg.launch_automatically));
    put("StartMinimized", json!(cfg.start_minimized));
    put("QuitOnClose", json!(cfg.quit_on_close));
    put("FreeUpSpace", json!(cfg.free_up_space));
    put("StreamerMode", json!(cfg.streamer_mode));
    put("DefaultPrivacy", json!(cfg.default_privacy));

    out
}

// ---------------------------------------------------------------------------
// SQLite
// ---------------------------------------------------------------------------

/// Lê todas as chaves. Valores que não são JSON/JSONB válidos são ignorados
/// (em vez de abortar a consulta inteira).
pub fn read_kv(conn: &Connection) -> rusqlite::Result<KvMap> {
    let mut stmt = conn.prepare(
        "SELECT key, CASE \
            WHEN json_valid(value, 8) THEN json(value) \
            WHEN typeof(value) = 'text' AND json_valid(value) THEN value \
            ELSE NULL END \
         FROM key_values",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)))?;
    let mut map = KvMap::new();
    for row in rows {
        let (key, text) = row?;
        if let Some(v) = text.and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
            map.insert(key, v);
        }
    }
    Ok(map)
}

pub fn write_kv(conn: &mut Connection, writes: &[(String, Value)]) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare(
            "INSERT INTO key_values (key, value) VALUES (?1, jsonb(?2)) \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        )?;
        for (key, value) in writes {
            stmt.execute(params![key, value.to_string()])?;
        }
    }
    tx.commit()
}

fn open_read_only(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    conn.busy_timeout(Duration::from_secs(3))?;
    Ok(conn)
}

fn open_read_write(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    Ok(conn)
}

// ---------------------------------------------------------------------------
// Ambiente: caminhos, processos, dispositivos
// ---------------------------------------------------------------------------

fn medal_appdata() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("Medal"))
}

fn medal_launcher() -> Option<PathBuf> {
    dirs::data_local_dir().map(|d| d.join("Medal").join("Medal.exe")).filter(|p| p.exists())
}

fn mtime(p: &Path) -> SystemTime {
    fs::metadata(p).and_then(|m| m.modified()).unwrap_or(UNIX_EPOCH)
}

/// `medal-<userId>.db` usado mais recentemente (ignora `medal-guest.db`).
fn find_user_db() -> Option<(PathBuf, String)> {
    let dir = medal_appdata()?;
    let mut best: Option<(PathBuf, String, SystemTime)> = None;
    for entry in fs::read_dir(&dir).ok()?.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let Some(id) = name.strip_prefix("medal-").and_then(|r| r.strip_suffix(".db")) else {
            continue;
        };
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let path = entry.path();
        let wal = PathBuf::from(format!("{}-wal", path.display()));
        let t = mtime(&path).max(mtime(&wal));
        if best.as_ref().map(|(_, _, bt)| t > *bt).unwrap_or(true) {
            best = Some((path, id.to_string(), t));
        }
    }
    best.map(|(p, id, _)| (p, id))
}

fn running_processes() -> Vec<String> {
    let Ok(out) = Command::new("tasklist")
        .args(["/FO", "CSV", "/NH"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&out.stdout).to_lowercase();
    MEDAL_PROCESSES
        .iter()
        .filter(|p| text.contains(&format!("\"{}\"", p.to_lowercase())))
        .map(|p| p.to_string())
        .collect()
}

fn medal_running() -> bool {
    running_processes().iter().any(|p| p == "Medal.exe" || p == "MedalEncoder.exe")
}

/// Encerra o Medal. Fechar a janela não basta: por padrão ele fica na bandeja.
fn close_medal(app: &AppHandle) -> Result<(), String> {
    emit_log(app, "info", LOG_SOURCE, "Fechando o Medal para aplicar as configurações...");
    for name in MEDAL_PROCESSES {
        let _ = Command::new("taskkill")
            .args(["/F", "/T", "/IM", name])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(10) {
        if running_processes().is_empty() {
            std::thread::sleep(Duration::from_millis(400)); // libera os handles do banco
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    Err("Não consegui fechar o Medal. Feche-o pela bandeja do Windows e tente de novo.".into())
}

fn launch_medal(app: &AppHandle) {
    match medal_launcher() {
        Some(exe) => {
            let res = Command::new(&exe).creation_flags(CREATE_NO_WINDOW).spawn();
            match res {
                Ok(_) => emit_log(app, "info", LOG_SOURCE, "Medal reaberto."),
                Err(e) => emit_log(app, "warn", LOG_SOURCE, format!("Não consegui reabrir o Medal: {}", e)),
            }
        }
        None => emit_log(app, "warn", LOG_SOURCE, "Medal.exe não encontrado para reabrir."),
    }
}

/// Microfones e saídas ativos, com o mesmo nome que o Medal usa (FriendlyName do endpoint).
fn list_audio_endpoints() -> (Vec<String>, Vec<String>) {
    let script = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; \
        Get-PnpDevice -Class AudioEndpoint -Status OK -ErrorAction SilentlyContinue | \
        ForEach-Object { \"$($_.InstanceId)|$($_.FriendlyName)\" }";
    let Ok(out) = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    else {
        return (Vec::new(), Vec::new());
    };
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    let mut mics = Vec::new();
    let mut outputs = Vec::new();
    for line in text.lines() {
        let Some((id, name)) = line.trim().split_once('|') else { continue };
        let name = name.trim().to_string();
        if name.is_empty() {
            continue;
        }
        if id.contains("{0.0.1.00000000}") {
            mics.push(name);
        } else if id.contains("{0.0.0.00000000}") {
            outputs.push(name);
        }
    }
    mics.sort();
    outputs.sort();
    (mics, outputs)
}

/// GPU, codecs suportados e encoders a partir de `medal-guest.db`.
fn read_gpu_info(selected_gpu: Option<&str>) -> (Option<String>, Vec<String>, Vec<String>) {
    let Some(path) = medal_appdata().map(|d| d.join("medal-guest.db")).filter(|p| p.exists()) else {
        return (None, Vec::new(), vec!["GPU".into(), "CPU".into()]);
    };
    let map = open_read_only(&path).and_then(|c| read_kv(&c)).unwrap_or_default();
    let encoders: Vec<String> = map
        .get("EncoderOptions")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
        .filter(|v: &Vec<String>| !v.is_empty())
        .unwrap_or_else(|| vec!["GPU".into(), "CPU".into()]);
    let codecs_map = map.get("AvailableGPUCodecs").and_then(Value::as_object).cloned().unwrap_or_default();
    let chosen = selected_gpu
        .filter(|g| codecs_map.contains_key(*g))
        .map(str::to_string)
        .or_else(|| codecs_map.keys().next().cloned());
    let codecs = chosen
        .as_ref()
        .and_then(|g| codecs_map.get(g))
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    (chosen, codecs, encoders)
}

fn backup_dir() -> Option<PathBuf> {
    let paths = get_portable_paths().ok()?;
    let dir = PathBuf::from(paths.backups_dir).join("medal");
    fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

fn backup_paths(user_id: &str) -> Option<(PathBuf, PathBuf)> {
    let dir = backup_dir()?;
    Some((
        dir.join(format!("medal-{}-original.db", user_id)),
        dir.join(format!("medal-{}-antes-da-ultima-aplicacao.db", user_id)),
    ))
}

fn sync_store_launch_automatically(enabled: bool) {
    let Some(path) = medal_appdata().map(|d| d.join("store").join("settings.json")) else { return };
    let mut root: Value = fs::read_to_string(&path)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_else(|| json!({}));
    if !root.is_object() {
        return;
    }
    let app = root.as_object_mut().unwrap().entry("app").or_insert_with(|| json!({}));
    if let Some(obj) = app.as_object_mut() {
        obj.insert("launchAutomatically".into(), json!(enabled));
        let _ = fs::write(&path, root.to_string());
    }
}

// ---------------------------------------------------------------------------
// API pública (comandos)
// ---------------------------------------------------------------------------

pub fn get_medal_status() -> MedalStatus {
    let mut status = MedalStatus {
        installed: false,
        running: medal_running(),
        user_id: None,
        db_path: None,
        config: None,
        mics: Vec::new(),
        outputs: Vec::new(),
        gpu_name: None,
        gpu_codecs: Vec::new(),
        encoder_options: vec!["GPU".into(), "CPU".into()],
        has_last_backup: false,
        has_original_backup: false,
        backup_dir: backup_dir().map(|d| d.to_string_lossy().to_string()),
        error: None,
    };
    let Some((db, user_id)) = find_user_db() else {
        status.installed = medal_launcher().is_some();
        if status.installed {
            status.error = Some("Abra o Medal e entre na sua conta uma vez para criar as configurações.".into());
        }
        return status;
    };
    status.installed = true;
    status.db_path = Some(db.to_string_lossy().to_string());
    if let Some((orig, last)) = backup_paths(&user_id) {
        status.has_original_backup = orig.exists();
        status.has_last_backup = last.exists();
    }
    status.user_id = Some(user_id);

    match open_read_only(&db).and_then(|c| read_kv(&c)) {
        Ok(map) => {
            let selected_gpu = map.get("SelectedGPUDevice").and_then(Value::as_str).map(str::to_string);
            let (gpu, codecs, encoders) = read_gpu_info(selected_gpu.as_deref());
            status.gpu_name = gpu;
            status.gpu_codecs = codecs;
            status.encoder_options = encoders;
            status.config = Some(parse_config(&map));
        }
        Err(e) => status.error = Some(format!("Não consegui ler o banco do Medal: {}", e)),
    }
    let (mics, outputs) = list_audio_endpoints();
    status.mics = mics;
    status.outputs = outputs;
    status
}

fn fail(app: &AppHandle, message: impl Into<String>) -> TaskResult {
    let message = message.into();
    emit_log(app, "error", LOG_SOURCE, &message);
    TaskResult { ok: false, message, detail: None }
}

pub fn save_medal_config(app: &AppHandle, cfg: &MedalConfig, restart: bool) -> TaskResult {
    let cfg = match sanitize(cfg) {
        Ok(c) => c,
        Err(e) => return fail(app, e),
    };
    let Some((db, user_id)) = find_user_db() else {
        return fail(app, "Configurações do Medal não encontradas. Abra o Medal e entre na sua conta uma vez.");
    };

    let was_running = medal_running();
    if was_running && !restart {
        return fail(app, "O Medal está aberto. Use \"Aplicar e reiniciar Medal\" para gravar com segurança.");
    }
    if was_running {
        if let Err(e) = close_medal(app) {
            return fail(app, e);
        }
    }

    let result = (|| -> Result<Vec<String>, String> {
        let mut conn = open_read_write(&db).map_err(|e| format!("Não consegui abrir o banco do Medal: {}", e))?;
        let current = read_kv(&conn).map_err(|e| format!("Não consegui ler o banco do Medal: {}", e))?;
        let writes = build_writes(&current, &cfg, &volume_id_for);
        if writes.is_empty() {
            return Ok(Vec::new());
        }

        let (orig, last) = backup_paths(&user_id).ok_or("Não consegui criar a pasta de backup.")?;
        if !orig.exists() {
            conn.backup(MAIN_DB, &orig, None::<fn(rusqlite::backup::Progress)>)
                .map_err(|e| format!("Falha no backup original: {}", e))?;
            emit_log(app, "info", LOG_SOURCE, format!("Backup original criado: {}", orig.display()));
        }
        conn.backup(MAIN_DB, &last, None::<fn(rusqlite::backup::Progress)>)
            .map_err(|e| format!("Falha no backup: {}", e))?;

        if writes.iter().any(|(k, _)| k == "ClipFolder") {
            let _ = fs::create_dir_all(&cfg.clip_folder);
        }
        write_kv(&mut conn, &writes).map_err(|e| format!("Falha ao gravar no banco do Medal: {}", e))?;
        let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");

        if writes.iter().any(|(k, _)| k == "LaunchAutomatically") {
            sync_store_launch_automatically(cfg.launch_automatically);
        }
        Ok(writes.into_iter().map(|(k, _)| k).collect())
    })();

    if was_running || restart {
        launch_medal(app);
    }

    match result {
        Ok(keys) if keys.is_empty() => {
            emit_log(app, "info", LOG_SOURCE, "Nenhuma mudança: o Medal já estava com essas configurações.");
            TaskResult { ok: true, message: "Nada mudou: o Medal já estava assim.".into(), detail: None }
        }
        Ok(keys) => {
            let msg = format!("{} configuração(ões) do Medal aplicada(s).", keys.len());
            emit_log(app, "success", LOG_SOURCE, format!("{} ({})", msg, keys.join(", ")));
            TaskResult { ok: true, message: msg, detail: Some(keys.join(", ")) }
        }
        Err(e) => fail(app, e),
    }
}

/// `which`: "last" (antes da última aplicação) ou "original" (primeiro backup feito pelo ForgePC).
pub fn restore_medal_backup(app: &AppHandle, which: &str) -> TaskResult {
    let Some((db, user_id)) = find_user_db() else {
        return fail(app, "Configurações do Medal não encontradas.");
    };
    let Some((orig, last)) = backup_paths(&user_id) else {
        return fail(app, "Pasta de backup indisponível.");
    };
    let source = if which == "original" { orig } else { last };
    if !source.exists() {
        return fail(app, "Nenhum backup do Medal encontrado ainda.");
    }
    let was_running = medal_running();
    if was_running {
        if let Err(e) = close_medal(app) {
            return fail(app, e);
        }
    }
    let result = open_read_write(&db)
        .and_then(|mut conn| {
            conn.restore(MAIN_DB, &source, None::<fn(rusqlite::backup::Progress)>)?;
            let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
            Ok(())
        })
        .map_err(|e| format!("Falha ao restaurar o backup: {}", e));
    if was_running {
        launch_medal(app);
    }
    match result {
        Ok(()) => {
            let msg = if which == "original" {
                "Configurações originais do Medal restauradas."
            } else {
                "Configurações anteriores do Medal restauradas."
            };
            emit_log(app, "success", LOG_SOURCE, msg);
            TaskResult { ok: true, message: msg.into(), detail: None }
        }
        Err(e) => fail(app, e),
    }
}

pub fn open_medal(app: &AppHandle) -> TaskResult {
    if medal_running() {
        return TaskResult { ok: true, message: "O Medal já está aberto.".into(), detail: None };
    }
    if medal_launcher().is_none() {
        return fail(app, "Medal não está instalado.");
    }
    launch_medal(app);
    TaskResult { ok: true, message: "Abrindo o Medal...".into(), detail: None }
}

// ---------------------------------------------------------------------------
// Testes (banco SQLite em memória, mesmo esquema do Medal)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn medal_like_db() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE key_values (key TEXT UNIQUE NOT NULL, value BLOB NOT NULL);")
            .unwrap();
        let seed = vec![
            (
                "Hotkeys".to_string(),
                json!([
                    {"action":"clip;length=120","device":"keyboard","type":"short_press","inputs":"END"},
                    {"action":"segment_toggle","device":"keyboard","type":"short_press","inputs":"ALT + F7"},
                    {"action":"bookmark","device":"keyboard","type":"short_press","inputs":"F8"},
                    {"action":"switch_game","device":"keyboard","type":"short_press","inputs":"F10"},
                    {"action":"screenshot","device":"keyboard","type":"short_press","inputs":""}
                ]),
            ),
            (
                "AudioModeConfig".to_string(),
                json!({"type":"splitByProcess","sources":[
                    {"id":"game-audio","enabled":true,"volume":100},
                    {"id":"Discord.exe","enabled":true,"volume":100}
                ]}),
            ),
            ("DiscordRpcEnabled".to_string(), json!(false)),
            ("MicSoundGain".to_string(), json!(100)),
            ("SelectedMicDevice".to_string(), json!("Microfone (fifine Microphone)")),
            ("Resolution".to_string(), json!({"width":1280,"height":720})),
            ("ClipFolder".to_string(), json!("C:\\Users\\x\\Videos\\Medal")),
        ];
        write_kv(&mut conn, &seed).unwrap();
        conn
    }

    fn no_volume(_: &str) -> Option<(String, String)> {
        None
    }

    #[test]
    fn jsonb_round_trip_and_defaults() {
        let conn = medal_like_db();
        let typ: String = conn
            .query_row("SELECT typeof(value) FROM key_values WHERE key='DiscordRpcEnabled'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(typ, "blob", "deve gravar em JSONB (blob), como o Medal");
        let map = read_kv(&conn).unwrap();
        let cfg = parse_config(&map);
        assert_eq!(cfg.clip_key, "END");
        assert_eq!(cfg.clip_seconds, 120);
        assert_eq!(cfg.bookmark_key, "F8");
        assert!(!cfg.discord_rpc);
        assert_eq!(cfg.mic_gain, 100);
        assert_eq!(cfg.split_sources.len(), 2);
        // Chaves ausentes usam o padrão do Medal
        assert!(cfg.multiple_audio_tracks);
        assert!(cfg.show_overlay);
        assert!(!cfg.show_cursor);
        assert!(cfg.discord_rpc_subgame);
        assert_eq!(cfg.encoder, "GPU");
        assert_eq!(cfg.output_devices, vec!["Auto".to_string()]);
    }

    #[test]
    fn unchanged_config_writes_nothing() {
        let conn = medal_like_db();
        let map = read_kv(&conn).unwrap();
        let cfg = sanitize(&parse_config(&map)).unwrap();
        let writes = build_writes(&map, &cfg, &no_volume);
        assert!(writes.is_empty(), "nada deveria mudar: {:?}", writes);
    }

    #[test]
    fn clip_change_preserves_other_hotkeys() {
        let mut conn = medal_like_db();
        let map = read_kv(&conn).unwrap();
        let mut cfg = parse_config(&map);
        cfg.clip_seconds = 90;
        cfg.clip_key = "alt + f9".into();
        cfg.push_to_talk_key = "V".into();
        let cfg = sanitize(&cfg).unwrap();
        let writes = build_writes(&map, &cfg, &no_volume);
        let keys: Vec<&str> = writes.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(keys, vec!["Hotkeys"]);
        write_kv(&mut conn, &writes).unwrap();

        let after = read_kv(&conn).unwrap();
        let hk = after["Hotkeys"].as_array().unwrap();
        assert_eq!(hk[0]["action"], "clip;length=90");
        assert_eq!(hk[0]["inputs"], "ALT + F9");
        assert_eq!(hk[1]["action"], "segment_toggle");
        assert_eq!(hk[1]["inputs"], "ALT + F7");
        assert_eq!(hk[3]["action"], "switch_game");
        let ptt = hk.iter().find(|h| h["action"] == "ptt_hold").unwrap();
        assert_eq!(ptt["type"], "hold");
        assert_eq!(ptt["inputs"], "v");
    }

    #[test]
    fn toggles_and_audio_mode() {
        let mut conn = medal_like_db();
        let map = read_kv(&conn).unwrap();
        let mut cfg = parse_config(&map);
        cfg.multiple_audio_tracks = false;
        cfg.discord_rpc = true;
        cfg.audio_mode = "allPcAudio".into();
        cfg.output_devices = vec!["Fones de ouvido (HyperX Cloud III Wireless)".into()];
        let cfg = sanitize(&cfg).unwrap();
        let writes = build_writes(&map, &cfg, &no_volume);
        write_kv(&mut conn, &writes).unwrap();
        let after = read_kv(&conn).unwrap();
        assert_eq!(after["MultipleAudioTracks"], json!(false));
        assert_eq!(after["DiscordRpcEnabled"], json!(true));
        assert_eq!(after["AudioModeConfig"]["type"], "allPcAudio");
        assert_eq!(after["AudioModeConfig"]["devices"][0]["selected"], json!(false));
        assert_eq!(after["AudioModeConfig"]["devices"][1]["name"], "Fones de ouvido (HyperX Cloud III Wireless)");
        assert_eq!(after["SelectedAudioDevices"], json!(["Fones de ouvido (HyperX Cloud III Wireless)"]));
        // A config por aplicativo continua guardada para quando voltar ao modo split
        assert_eq!(after["LastSplitByProcessConfig"]["sources"][1]["id"], "Discord.exe");
        let reparsed = parse_config(&after);
        assert_eq!(reparsed.audio_mode, "allPcAudio");
        assert_eq!(reparsed.split_sources.len(), 2);
    }

    #[test]
    fn clip_folder_updates_volume_roots() {
        let conn = medal_like_db();
        let map = read_kv(&conn).unwrap();
        let mut cfg = parse_config(&map);
        cfg.clip_folder = "D:\\Clipes".into();
        let cfg = sanitize(&cfg).unwrap();
        let lookup = |_: &str| Some(("win32:1234abcd".to_string(), "D:\\".to_string()));
        let writes = build_writes(&map, &cfg, &lookup);
        let w: HashMap<_, _> = writes.into_iter().collect();
        assert_eq!(w["ClipFolder"], json!("D:\\Clipes"));
        assert_eq!(w["ClipFolderVolumeId"], json!("win32:1234abcd"));
        assert_eq!(w["VolumeRoots"]["win32:1234abcd"], json!("D:\\"));
    }

    #[test]
    fn hotkey_normalization() {
        assert_eq!(normalize_hotkey("end"), "END");
        assert_eq!(normalize_hotkey("Shift + Alt + D"), "ALT + SHIFT + d");
        assert_eq!(normalize_hotkey("ctrl+f10"), "CTRL + F10");
        assert_eq!(normalize_hotkey("NUMPAD +"), "NUMPAD +");
        assert_eq!(normalize_hotkey("ALT + NUMPAD +"), "ALT + NUMPAD +");
        assert_eq!(normalize_hotkey(""), "");
        assert_eq!(normalize_hotkey("ALT"), "");
    }

    #[test]
    fn rejects_missing_clip_key() {
        let conn = medal_like_db();
        let mut cfg = parse_config(&read_kv(&conn).unwrap());
        cfg.clip_key = "".into();
        assert!(sanitize(&cfg).is_err());
    }
}

#[cfg(test)]
mod real_copy_tests {
    use super::*;

    /// Roda só com MEDAL_DB_COPY apontando para uma CÓPIA do banco real:
    /// `cargo test --lib real_db_copy -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_db_copy() {
        let Ok(path) = std::env::var("MEDAL_DB_COPY") else { return };
        let mut conn = open_read_write(Path::new(&path)).unwrap();
        let map = read_kv(&conn).unwrap();
        let cfg = sanitize(&parse_config(&map)).unwrap();
        println!("{:#?}", cfg);
        let writes = build_writes(&map, &cfg, &|_| None);
        assert!(writes.is_empty(), "config real sem mudanças gerou gravações: {:?}", writes);

        let mut changed = cfg.clone();
        changed.clip_seconds = 90;
        changed.multiple_audio_tracks = false;
        let writes = build_writes(&map, &changed, &|_| None);
        println!("chaves alteradas: {:?}", writes.iter().map(|(k, _)| k).collect::<Vec<_>>());
        write_kv(&mut conn, &writes).unwrap();
        let after = parse_config(&read_kv(&conn).unwrap());
        assert_eq!(after.clip_seconds, 90);
        assert!(!after.multiple_audio_tracks);
        assert_eq!(after.clip_key, cfg.clip_key);
        assert_eq!(after.mic_device, cfg.mic_device);
    }
}
