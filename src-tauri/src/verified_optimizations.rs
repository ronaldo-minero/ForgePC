//! Otimizações Verificadas (Windows + .ini de jogos/engines).
//!
//! Implementa:
//! - 12 ajustes reais do Windows com validação de estado e guardrails (ClearType/miniaturas preservados, SysMain apenas em SSD/NVMe)
//! - 4 ajustes reais de arquivos `.ini`/`.conf` (Unreal Engine `Engine.ini` / `Input.ini` e DXVK `dxvk.conf`)
//! - Descoberta conjunta de jogos Unreal em `%LOCALAPPDATA%`
//! - Merge e remoção não-destrutivos de seções/chaves `.ini` com backup `.forgepc.bak`

use crate::models::{
    TaskResult, VerifiedBatchItemResult, VerifiedIniTarget, VerifiedIniTargetStatus,
    VerifiedOptimizationsStatus,
};
use crate::system_ops::{emit_log, expand_windows_path, run_streaming_command_detailed};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use tauri::AppHandle;

const CREATE_NO_WINDOW: u32 = 0x08000000;

pub const WINDOWS_OPTIMIZATION_IDS: &[&str] = &[
    "win-ui-animations-clean",
    "win-transparency-off",
    "win-gamedvr-off",
    "win-hags-on",
    "win-usb-selective-suspend-off",
    "win-power-throttling-off",
    "win-fth-off",
    "win-sysmain-ssd-off",
    "win-delivery-opt-off",
    "win-mouse-accel-off",
    "win-startup-delay-off",
    "win-fast-startup-off",
];

pub const INI_TARGET_FILES: &[&str] = &["Engine.ini", "Input.ini", "dxvk.conf"];

const UNREAL_PLATFORMS: &[&str] = &["WindowsClient", "WindowsNoEditor", "Windows", "WinGDK"];
const UNREAL_INI_FILES: &[&str] = &["Engine.ini", "Input.ini"];

const PS_HELPERS: &str = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function SetReg($p, $n, $v, $t = 'DWord') {
  if (-not (Test-Path -LiteralPath $p)) { New-Item -Path $p -Force | Out-Null }
  New-ItemProperty -LiteralPath $p -Name $n -Value $v -PropertyType $t -Force | Out-Null
}
function DelReg($p, $n) { Remove-ItemProperty -LiteralPath $p -Name $n -ErrorAction SilentlyContinue }
"#;

#[derive(Debug, Clone)]
pub struct IniEntrySpec {
    pub key: &'static str,
    pub value: String,
}

#[derive(Debug, Clone)]
pub struct IniSectionSpec {
    pub section: &'static str,
    pub entries: Vec<IniEntrySpec>,
}

pub fn expected_ini_filename(id: &str) -> Option<&'static str> {
    match id {
        "ini-ue-pso-async" => Some("Engine.ini"),
        "ini-ue-vram-streaming" => Some("Engine.ini"),
        "ini-ue-raw-mouse" => Some("Input.ini"),
        "ini-dxvk-low-latency" => Some("dxvk.conf"),
        _ => None,
    }
}

pub fn is_windows_optimization_id(id: &str) -> bool {
    WINDOWS_OPTIMIZATION_IDS.contains(&id)
}

pub fn compute_vram_pool_mb(vram_gb: Option<f64>) -> u32 {
    match vram_gb {
        Some(gb) if gb > 0.0 => {
            if gb < 5.5 {
                2048
            } else if gb < 9.5 {
                4096
            } else if gb < 13.5 {
                6144
            } else {
                8192
            }
        }
        _ => 4096,
    }
}

pub fn compute_dxvk_compiler_threads() -> usize {
    let logical = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);
    (logical / 2).clamp(2, 4)
}

pub fn ini_specs_for_id(id: &str, vram_gb: Option<f64>) -> Option<Vec<IniSectionSpec>> {
    match id {
        "ini-ue-pso-async" => Some(vec![
            IniSectionSpec {
                section: "SystemSettings",
                entries: vec![
                    IniEntrySpec { key: "D3D12.PSO.DiskCache", value: "1".into() },
                    IniEntrySpec { key: "D3D12.PSO.DriverOptimizedDiskCache", value: "1".into() },
                    IniEntrySpec { key: "r.ShaderPipelineCache.Enabled", value: "1".into() },
                    IniEntrySpec { key: "r.ShaderPipelineCache.StartupMode", value: "2".into() },
                    IniEntrySpec { key: "r.ShaderPipelineCache.GameFileMaskEnabled", value: "1".into() },
                    IniEntrySpec {
                        key: "r.ShaderPipelineCache.LazyLoadShadersWhenPSOCacheIsPresent",
                        value: "1".into(),
                    },
                    IniEntrySpec { key: "r.CreateShadersOnLoad", value: "1".into() },
                ],
            },
            IniSectionSpec {
                section: "/Script/Engine.StreamingSettings",
                entries: vec![IniEntrySpec {
                    key: "s.AsyncLoadingThreadEnabled",
                    value: "True".into(),
                }],
            },
        ]),
        "ini-ue-vram-streaming" => {
            let pool_mb = compute_vram_pool_mb(vram_gb);
            Some(vec![IniSectionSpec {
                section: "SystemSettings",
                entries: vec![
                    IniEntrySpec { key: "r.Streaming.PoolSize", value: pool_mb.to_string() },
                    IniEntrySpec { key: "r.Streaming.LimitPoolSizeToVRAM", value: "1".into() },
                    IniEntrySpec { key: "r.Streaming.DefragDynamicBounds", value: "1".into() },
                ],
            }])
        }
        "ini-ue-raw-mouse" => Some(vec![IniSectionSpec {
            section: "/script/engine.inputsettings",
            entries: vec![
                IniEntrySpec { key: "RawMouseInputEnabled", value: "Enabled".into() },
                IniEntrySpec { key: "bEnableMouseSmoothing", value: "False".into() },
                IniEntrySpec { key: "bViewAccelerationEnabled", value: "False".into() },
            ],
        }]),
        "ini-dxvk-low-latency" => {
            let threads = compute_dxvk_compiler_threads();
            Some(vec![IniSectionSpec {
                section: "",
                entries: vec![
                    IniEntrySpec { key: "dxgi.maxFrameLatency", value: "1".into() },
                    IniEntrySpec { key: "d3d9.maxFrameLatency", value: "1".into() },
                    IniEntrySpec { key: "dxvk.numCompilerThreads", value: threads.to_string() },
                ],
            }])
        }
        _ => None,
    }
}

pub fn backup_path_for(ini_path: &Path) -> PathBuf {
    let mut os = ini_path.as_os_str().to_os_string();
    os.push(".forgepc.bak");
    PathBuf::from(os)
}

pub fn validate_ini_target_path(raw_path: &str) -> Result<PathBuf, String> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err("Caminho do arquivo .ini não informado.".into());
    }

    if Path::new(trimmed)
        .components()
        .any(|c| matches!(c, Component::ParentDir))
        || trimmed.contains("/../")
        || trimmed.contains("\\..\\")
        || trimmed == ".."
        || trimmed.starts_with("../")
        || trimmed.starts_with("..\\")
        || trimmed.ends_with("/..")
        || trimmed.ends_with("\\..")
    {
        return Err("Caminho inválido: '..' não é permitido.".into());
    }

    let expanded = expand_windows_path(trimmed);
    if expanded
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err("Caminho inválido: '..' não é permitido.".into());
    }

    let ext_ok = expanded
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("ini") || e.eq_ignore_ascii_case("conf"))
        .unwrap_or(false);

    if !ext_ok {
        return Err("Extensão inválida: selecione um arquivo .ini ou .conf.".into());
    }

    if !expanded.exists() || expanded.is_dir() {
        return Err(format!("Arquivo alvo não encontrado: {}", expanded.display()));
    }

    Ok(expanded)
}

pub fn validate_ini_target_for_id(id: &str, raw_path: &str) -> Result<PathBuf, String> {
    let expected = expected_ini_filename(id)
        .ok_or_else(|| format!("Otimização '{}' não aceita arquivo .ini.", id))?;
    let valid_path = validate_ini_target_path(raw_path)?;
    let actual_name = valid_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");
    if !actual_name.eq_ignore_ascii_case(expected) {
        return Err(format!(
            "Arquivo incompatível: esperado '{}', recebido '{}'.",
            expected, actual_name
        ));
    }
    Ok(valid_path)
}

#[derive(Debug, Clone)]
struct IniBlock {
    section_name: String,
    header_line: Option<String>,
    lines: Vec<String>,
    had_removal: bool,
}

fn strip_bom(content: &str) -> &str {
    content.strip_prefix('\u{FEFF}').unwrap_or(content)
}

fn parse_section_header(line: &str) -> Option<String> {
    let t = line.trim();
    if t.starts_with('[') && t.ends_with(']') && t.len() >= 2 {
        Some(t[1..t.len() - 1].trim().to_string())
    } else {
        None
    }
}

fn parse_key_value_line(line: &str) -> Option<(&str, &str)> {
    let t = line.trim();
    if t.is_empty() || t.starts_with(';') || t.starts_with('#') || t.starts_with('[') {
        return None;
    }
    let eq_idx = t.find('=')?;
    let key = t[..eq_idx].trim();
    if key.is_empty() {
        return None;
    }
    let val = t[eq_idx + 1..].trim();
    Some((key, val))
}

fn parse_ini_blocks(content: &str) -> Vec<IniBlock> {
    let clean = strip_bom(content);
    let mut blocks = vec![IniBlock {
        section_name: String::new(),
        header_line: None,
        lines: Vec::new(),
        had_removal: false,
    }];

    for raw_line in clean.lines() {
        let line = raw_line.trim_end_matches('\r');
        if let Some(sec_name) = parse_section_header(line) {
            blocks.push(IniBlock {
                section_name: sec_name,
                header_line: Some(line.to_string()),
                lines: Vec::new(),
                had_removal: false,
            });
        } else if let Some(last) = blocks.last_mut() {
            last.lines.push(line.to_string());
        }
    }

    blocks
}

fn format_ini_kv(section: &str, key: &str, value: &str) -> String {
    if section.is_empty() {
        format!("{} = {}", key, value)
    } else {
        format!("{}={}", key, value)
    }
}

fn insert_before_trailing_blanks(lines: &mut Vec<String>, new_line: String) {
    let insert_pos = lines
        .iter()
        .rposition(|l| !l.trim().is_empty())
        .map(|i| i + 1)
        .unwrap_or(0);
    lines.insert(insert_pos, new_line);
}

fn serialize_ini_blocks(blocks: &[IniBlock]) -> String {
    let mut out_lines: Vec<String> = Vec::new();

    for block in blocks {
        if block.header_line.is_none() {
            if !block.lines.is_empty() {
                out_lines.extend(block.lines.iter().cloned());
            }
            continue;
        }

        if block.had_removal && block.lines.iter().all(|l| l.trim().is_empty()) {
            continue;
        }

        if !out_lines.is_empty() && !out_lines.last().map(|l| l.trim().is_empty()).unwrap_or(false) {
            out_lines.push(String::new());
        }

        if let Some(ref header) = block.header_line {
            out_lines.push(header.clone());
        }
        out_lines.extend(block.lines.iter().cloned());
    }

    while out_lines.last().map(|l| l.trim().is_empty()).unwrap_or(false) {
        out_lines.pop();
    }

    if out_lines.is_empty() {
        String::new()
    } else {
        let mut joined = out_lines.join("\r\n");
        joined.push_str("\r\n");
        joined
    }
}

pub fn merge_ini_entries(content: &str, specs: &[IniSectionSpec]) -> String {
    let mut blocks = parse_ini_blocks(content);

    for spec in specs {
        let block_idx = blocks
            .iter()
            .position(|b| b.section_name.eq_ignore_ascii_case(spec.section));

        let idx = match block_idx {
            Some(i) => i,
            None => {
                blocks.push(IniBlock {
                    section_name: spec.section.to_string(),
                    header_line: Some(format!("[{}]", spec.section)),
                    lines: Vec::new(),
                    had_removal: false,
                });
                blocks.len() - 1
            }
        };

        let managed_keys: Vec<&str> = spec.entries.iter().map(|e| e.key).collect();

        // Update first occurrence and remove duplicate occurrences within the primary section block
        {
            let block = &mut blocks[idx];
            for entry in &spec.entries {
                let formatted = format_ini_kv(spec.section, entry.key, &entry.value);
                let mut replaced = false;
                let mut new_lines = Vec::with_capacity(block.lines.len() + 1);
                for line in block.lines.drain(..) {
                    let is_match = parse_key_value_line(&line)
                        .map(|(k, _)| k.eq_ignore_ascii_case(entry.key))
                        .unwrap_or(false);
                    if is_match {
                        if !replaced {
                            new_lines.push(formatted.clone());
                            replaced = true;
                        }
                    } else {
                        new_lines.push(line);
                    }
                }
                block.lines = new_lines;
                if !replaced {
                    insert_before_trailing_blanks(&mut block.lines, formatted);
                }
            }
        }

        // Remove stale occurrences of managed keys from any duplicate matching sections
        for (b_idx, block) in blocks.iter_mut().enumerate() {
            if b_idx == idx || !block.section_name.eq_ignore_ascii_case(spec.section) {
                continue;
            }
            let before_len = block.lines.len();
            block.lines.retain(|line| {
                if let Some((k, _)) = parse_key_value_line(line) {
                    !managed_keys.iter().any(|mk| k.eq_ignore_ascii_case(mk))
                } else {
                    true
                }
            });
            if block.lines.len() != before_len {
                block.had_removal = true;
            }
        }
    }

    serialize_ini_blocks(&blocks)
}

pub fn remove_ini_entries(content: &str, specs: &[IniSectionSpec]) -> String {
    let mut blocks = parse_ini_blocks(content);

    for block in &mut blocks {
        let matching_keys: Vec<&str> = specs
            .iter()
            .filter(|s| s.section.eq_ignore_ascii_case(&block.section_name))
            .flat_map(|s| s.entries.iter().map(|e| e.key))
            .collect();

        if matching_keys.is_empty() {
            continue;
        }

        let before_len = block.lines.len();
        block.lines.retain(|line| {
            if let Some((k, _)) = parse_key_value_line(line) {
                !matching_keys.iter().any(|mk| k.eq_ignore_ascii_case(mk))
            } else {
                true
            }
        });
        if block.lines.len() != before_len {
            block.had_removal = true;
        }
    }

    serialize_ini_blocks(&blocks)
}

fn strip_inline_hash_comment(val: &str) -> &str {
    let mut in_quotes = false;
    for (idx, ch) in val.char_indices() {
        match ch {
            '"' => in_quotes = !in_quotes,
            '#' if !in_quotes => return val[..idx].trim(),
            _ => {}
        }
    }
    val.trim()
}

pub fn check_ini_entries_applied(content: &str, id: &str) -> bool {
    let blocks = parse_ini_blocks(content);

    let find_val = |section: &str, key: &str| -> Option<String> {
        let mut found = None;
        for b in &blocks {
            if b.section_name.eq_ignore_ascii_case(section) {
                for line in &b.lines {
                    if let Some((k, v)) = parse_key_value_line(line) {
                        if k.eq_ignore_ascii_case(key) {
                            let cleaned = if section.is_empty() {
                                strip_inline_hash_comment(v)
                            } else {
                                v.trim()
                            };
                            found = Some(cleaned.to_string());
                        }
                    }
                }
            }
        }
        found
    };

    match id {
        "ini-ue-pso-async" => {
            let sys_ok = [
                ("D3D12.PSO.DiskCache", "1"),
                ("D3D12.PSO.DriverOptimizedDiskCache", "1"),
                ("r.ShaderPipelineCache.Enabled", "1"),
                ("r.ShaderPipelineCache.StartupMode", "2"),
                ("r.ShaderPipelineCache.GameFileMaskEnabled", "1"),
                ("r.ShaderPipelineCache.LazyLoadShadersWhenPSOCacheIsPresent", "1"),
                ("r.CreateShadersOnLoad", "1"),
            ]
            .iter()
            .all(|(k, expected)| {
                find_val("SystemSettings", k)
                    .map(|v| v.eq_ignore_ascii_case(expected))
                    .unwrap_or(false)
            });

            let stream_ok = find_val("/Script/Engine.StreamingSettings", "s.AsyncLoadingThreadEnabled")
                .map(|v| v.eq_ignore_ascii_case("true") || v == "1")
                .unwrap_or(false);

            sys_ok && stream_ok
        }
        "ini-ue-vram-streaming" => {
            let pool_ok = find_val("SystemSettings", "r.Streaming.PoolSize")
                .and_then(|v| v.parse::<u32>().ok())
                .map(|n| n >= 2048)
                .unwrap_or(false);
            let limit_ok = find_val("SystemSettings", "r.Streaming.LimitPoolSizeToVRAM")
                .map(|v| v == "1")
                .unwrap_or(false);
            let defrag_ok = find_val("SystemSettings", "r.Streaming.DefragDynamicBounds")
                .map(|v| v == "1")
                .unwrap_or(false);

            pool_ok && limit_ok && defrag_ok
        }
        "ini-ue-raw-mouse" => {
            let raw_ok = find_val("/script/engine.inputsettings", "RawMouseInputEnabled")
                .map(|v| v.eq_ignore_ascii_case("enabled"))
                .unwrap_or(false);
            let smooth_ok = find_val("/script/engine.inputsettings", "bEnableMouseSmoothing")
                .map(|v| v.eq_ignore_ascii_case("false"))
                .unwrap_or(false);
            let accel_ok = find_val("/script/engine.inputsettings", "bViewAccelerationEnabled")
                .map(|v| v.eq_ignore_ascii_case("false"))
                .unwrap_or(false);

            raw_ok && smooth_ok && accel_ok
        }
        "ini-dxvk-low-latency" => {
            let dxgi_ok = find_val("", "dxgi.maxFrameLatency")
                .map(|v| v == "1")
                .unwrap_or(false);
            let d3d9_ok = find_val("", "d3d9.maxFrameLatency")
                .map(|v| v == "1")
                .unwrap_or(false);
            let threads_ok = find_val("", "dxvk.numCompilerThreads")
                .and_then(|v| v.parse::<usize>().ok())
                .map(|n| (1..=8).contains(&n))
                .unwrap_or(false);

            dxgi_ok && d3d9_ok && threads_ok
        }
        _ => false,
    }
}

pub fn apply_ini_optimization_to_file(
    id: &str,
    ini_path: &Path,
    vram_gb: Option<f64>,
) -> Result<String, String> {
    let raw_str = ini_path.to_string_lossy();
    let valid_path = validate_ini_target_for_id(id, &raw_str)?;
    let specs = ini_specs_for_id(id, vram_gb)
        .ok_or_else(|| format!("Especificação .ini não encontrada para '{}'.", id))?;

    let original = fs::read_to_string(&valid_path)
        .map_err(|e| format!("Erro ao ler {}: {}", valid_path.display(), e))?;

    let bak_path = backup_path_for(&valid_path);
    let created_backup = !bak_path.exists();
    if created_backup {
        fs::write(&bak_path, original.as_bytes()).map_err(|e| {
            format!(
                "Erro ao criar backup {}: {}",
                bak_path.display(),
                e
            )
        })?;
    }

    let updated = merge_ini_entries(&original, &specs);
    if let Err(e) = fs::write(&valid_path, updated.as_bytes()) {
        if created_backup {
            let _ = fs::remove_file(&bak_path);
        }
        return Err(format!("Erro ao gravar {}: {}", valid_path.display(), e));
    }

    Ok(format!(
        "Configuração '{}' aplicada em {} (backup protegido em {}).",
        id,
        valid_path.display(),
        bak_path.file_name().and_then(|n| n.to_str()).unwrap_or(".forgepc.bak")
    ))
}

pub fn revert_ini_optimization_item_in_file(id: &str, ini_path: &Path) -> Result<String, String> {
    let raw_str = ini_path.to_string_lossy();
    let valid_path = validate_ini_target_for_id(id, &raw_str)?;
    let specs = ini_specs_for_id(id, None)
        .ok_or_else(|| format!("Especificação .ini não encontrada para '{}'.", id))?;

    let current = fs::read_to_string(&valid_path)
        .map_err(|e| format!("Erro ao ler {}: {}", valid_path.display(), e))?;

    let updated = remove_ini_entries(&current, &specs);
    fs::write(&valid_path, updated.as_bytes())
        .map_err(|e| format!("Erro ao gravar {}: {}", valid_path.display(), e))?;

    Ok(format!(
        "Chaves de '{}' removidas com segurança de {}.",
        id,
        valid_path.display()
    ))
}

pub fn revert_ini_optimization_file(ini_path: &Path) -> Result<String, String> {
    let raw_str = ini_path.to_string_lossy();
    let valid_path = validate_ini_target_path(&raw_str)?;
    let bak_path = backup_path_for(&valid_path);

    if !bak_path.exists() || bak_path.is_dir() {
        return Err("Backup .forgepc.bak não encontrado para este arquivo.".into());
    }

    let bak_bytes = fs::read(&bak_path)
        .map_err(|e| format!("Erro ao ler backup {}: {}", bak_path.display(), e))?;
    fs::write(&valid_path, &bak_bytes)
        .map_err(|e| format!("Erro ao restaurar {}: {}", valid_path.display(), e))?;
    fs::remove_file(&bak_path)
        .map_err(|e| format!("Arquivo restaurado, mas erro ao remover {}: {}", bak_path.display(), e))?;

    Ok(format!(
        "Backup original restaurado em {} e .forgepc.bak removido.",
        valid_path.display()
    ))
}

fn collect_unreal_config_targets(
    game_name: &str,
    game_dir: &Path,
    seen_paths: &mut HashSet<String>,
    out: &mut Vec<VerifiedIniTarget>,
) {
    let config_root = game_dir.join("Saved").join("Config");
    if !config_root.is_dir() {
        return;
    }

    for &platform in UNREAL_PLATFORMS {
        let plat_dir = config_root.join(platform);
        if !plat_dir.is_dir() {
            continue;
        }
        for &file_name in UNREAL_INI_FILES {
            let file_path = plat_dir.join(file_name);
            if file_path.is_file() {
                let norm = file_path.to_string_lossy().to_lowercase();
                if seen_paths.insert(norm) {
                    let has_backup = backup_path_for(&file_path).exists();
                    out.push(VerifiedIniTarget {
                        game_name: game_name.to_string(),
                        platform: platform.to_string(),
                        file_name: file_name.to_string(),
                        path: file_path.to_string_lossy().to_string(),
                        has_backup,
                    });
                }
            }
        }
    }
}

pub fn scan_verified_ini_targets_in(local_appdata: &Path) -> Vec<VerifiedIniTarget> {
    let mut out = Vec::new();
    let mut seen_paths = HashSet::new();

    if !local_appdata.is_dir() {
        return out;
    }

    let Ok(level1_entries) = fs::read_dir(local_appdata) else {
        return out;
    };

    for entry1 in level1_entries.flatten() {
        let path1 = entry1.path();
        if !path1.is_dir() {
            continue;
        }
        let name1 = entry1.file_name().to_string_lossy().to_string();
        if name1.starts_with('.') {
            continue;
        }

        // 1-level: <LOCALAPPDATA>/<Game>/Saved/Config/<Platform>/(Engine.ini|Input.ini)
        collect_unreal_config_targets(&name1, &path1, &mut seen_paths, &mut out);

        // 2-level: <LOCALAPPDATA>/<Publisher>/<Game>/Saved/Config/<Platform>/(Engine.ini|Input.ini)
        if let Ok(level2_entries) = fs::read_dir(&path1) {
            for entry2 in level2_entries.flatten() {
                let path2 = entry2.path();
                if !path2.is_dir() {
                    continue;
                }
                let name2 = entry2.file_name().to_string_lossy().to_string();
                if name2.starts_with('.') || name2.eq_ignore_ascii_case("Saved") {
                    continue;
                }
                let combined_name = format!("{}/{}", name1, name2);
                collect_unreal_config_targets(&combined_name, &path2, &mut seen_paths, &mut out);
            }
        }
    }

    out.sort_by(|a, b| {
        a.game_name
            .to_lowercase()
            .cmp(&b.game_name.to_lowercase())
            .then_with(|| a.platform.cmp(&b.platform))
            .then_with(|| a.file_name.cmp(&b.file_name))
    });

    out
}

pub fn scan_verified_ini_targets() -> Vec<VerifiedIniTarget> {
    let Some(local_appdata) = dirs::data_local_dir() else {
        return Vec::new();
    };
    scan_verified_ini_targets_in(&local_appdata)
}

fn windows_script_for(id: &str, revert: bool) -> Option<String> {
    let body: String = match (id, revert) {
        ("win-ui-animations-clean", false) => r#"
Add-Type -Namespace ForgeVerified -Name Win -MemberDefinition '
[DllImport("user32.dll", SetLastError=true)]
public static extern bool SystemParametersInfo(uint a, uint b, IntPtr c, uint d);
'
$info = [Runtime.InteropServices.Marshal]::AllocHGlobal(8)
try {
  [Runtime.InteropServices.Marshal]::WriteInt32($info, 0, 8)
  [Runtime.InteropServices.Marshal]::WriteInt32($info, 4, 0)
  [void][ForgeVerified.Win]::SystemParametersInfo(0x0049, 8, $info, 3)
} finally {
  [Runtime.InteropServices.Marshal]::FreeHGlobal($info)
}
foreach ($a in 0x1003, 0x1005, 0x1013, 0x1015, 0x1017, 0x1043) {
  [void][ForgeVerified.Win]::SystemParametersInfo($a, 0, [IntPtr]0, 3)
}
[void][ForgeVerified.Win]::SystemParametersInfo(0x004B, 1, [IntPtr]0, 3)
[void][ForgeVerified.Win]::SystemParametersInfo(0x0025, 1, [IntPtr]0, 3)

SetReg 'HKCU:\Control Panel\Desktop\WindowMetrics' 'MinAnimate' '0' 'String'
SetReg 'HKCU:\Control Panel\Desktop' 'MenuShowDelay' '0' 'String'
SetReg 'HKCU:\Control Panel\Desktop' 'FontSmoothing' '2' 'String'
SetReg 'HKCU:\Control Panel\Desktop' 'FontSmoothingType' 2
SetReg 'HKCU:\Control Panel\Desktop' 'DragFullWindows' '1' 'String'
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'TaskbarAnimations' 0
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'IconsOnly' 0
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\VisualEffects' 'VisualFXSetting' 3
Write-Output 'Animações desativadas preservando ClearType, miniaturas e arraste de janela.'
"#.into(),
        ("win-ui-animations-clean", true) => r#"
Add-Type -Namespace ForgeVerified -Name Win -MemberDefinition '
[DllImport("user32.dll", SetLastError=true)]
public static extern bool SystemParametersInfo(uint a, uint b, IntPtr c, uint d);
'
$info = [Runtime.InteropServices.Marshal]::AllocHGlobal(8)
try {
  [Runtime.InteropServices.Marshal]::WriteInt32($info, 0, 8)
  [Runtime.InteropServices.Marshal]::WriteInt32($info, 4, 1)
  [void][ForgeVerified.Win]::SystemParametersInfo(0x0049, 8, $info, 3)
} finally {
  [Runtime.InteropServices.Marshal]::FreeHGlobal($info)
}
foreach ($a in 0x1003, 0x1005, 0x1013, 0x1015, 0x1017, 0x1043) {
  [void][ForgeVerified.Win]::SystemParametersInfo($a, 0, [IntPtr]1, 3)
}
SetReg 'HKCU:\Control Panel\Desktop\WindowMetrics' 'MinAnimate' '1' 'String'
SetReg 'HKCU:\Control Panel\Desktop' 'MenuShowDelay' '400' 'String'
SetReg 'HKCU:\Control Panel\Desktop' 'FontSmoothing' '2' 'String'
SetReg 'HKCU:\Control Panel\Desktop' 'FontSmoothingType' 2
SetReg 'HKCU:\Control Panel\Desktop' 'DragFullWindows' '1' 'String'
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'TaskbarAnimations' 1
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'IconsOnly' 0
Write-Output 'Animações padrão do Windows restauradas.'
"#.into(),

        ("win-transparency-off", false) => r#"
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' 'EnableTransparency' 0
Write-Output 'Transparência acrílica/Mica do Shell desativada.'
"#.into(),
        ("win-transparency-off", true) => r#"
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' 'EnableTransparency' 1
Write-Output 'Transparência do Shell restaurada.'
"#.into(),

        ("win-gamedvr-off", false) => r#"
SetReg 'HKCU:\System\GameConfigStore' 'GameDVR_Enabled' 0
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\GameDVR' 'AppCaptureEnabled' 0
SetReg 'HKCU:\Software\Microsoft\GameBar' 'UseNexusForGameBarEnabled' 0
Write-Output 'Gravação em segundo plano (GameDVR) desativada.'
"#.into(),
        ("win-gamedvr-off", true) => r#"
SetReg 'HKCU:\System\GameConfigStore' 'GameDVR_Enabled' 1
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\GameDVR' 'AppCaptureEnabled' 1
SetReg 'HKCU:\Software\Microsoft\GameBar' 'UseNexusForGameBarEnabled' 1
Write-Output 'GameDVR restaurado.'
"#.into(),

        ("win-hags-on", false) => r#"
SetReg 'HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers' 'HwSchMode' 2
Write-Output 'Hardware-Accelerated GPU Scheduling (HAGS) ativado (requer reinício).'
"#.into(),
        ("win-hags-on", true) => r#"
SetReg 'HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers' 'HwSchMode' 1
Write-Output 'HAGS revertido para padrão (requer reinício).'
"#.into(),

        ("win-usb-selective-suspend-off", false) => r#"
powercfg -setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0
if ($LASTEXITCODE -ne 0) { throw 'powercfg falhou ao configurar suspensão USB.' }
powercfg -setactive SCHEME_CURRENT
if ($LASTEXITCODE -ne 0) { throw 'powercfg falhou ao reativar o plano atual.' }
Write-Output 'Suspensão seletiva de USB desativada na tomada (AC).'
"#.into(),
        ("win-usb-selective-suspend-off", true) => r#"
powercfg -setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 1
if ($LASTEXITCODE -ne 0) { throw 'powercfg falhou ao restaurar suspensão USB.' }
powercfg -setactive SCHEME_CURRENT
if ($LASTEXITCODE -ne 0) { throw 'powercfg falhou ao reativar o plano atual.' }
Write-Output 'Suspensão seletiva de USB restaurada na tomada (AC).'
"#.into(),

        ("win-power-throttling-off", false) => r#"
SetReg 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\PowerThrottling' 'PowerThrottlingOff' 1
Write-Output 'Power Throttling do Windows desativado (requer reinício).'
"#.into(),
        ("win-power-throttling-off", true) => r#"
DelReg 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\PowerThrottling' 'PowerThrottlingOff'
Write-Output 'Power Throttling restaurado ao padrão.'
"#.into(),

        ("win-fth-off", false) => r#"
SetReg 'HKLM:\SOFTWARE\Microsoft\FTH' 'Enabled' 0
Write-Output 'Fault Tolerant Heap (FTH) desativado (requer reinício).'
"#.into(),
        ("win-fth-off", true) => r#"
SetReg 'HKLM:\SOFTWARE\Microsoft\FTH' 'Enabled' 1
Write-Output 'Fault Tolerant Heap (FTH) reativado.'
"#.into(),

        ("win-sysmain-ssd-off", false) => r#"
$sysLetter = ($env:SystemDrive -replace '[:\\]', '').Trim()
if ([string]::IsNullOrWhiteSpace($sysLetter)) {
  throw 'Não foi possível identificar a unidade do sistema.'
}
$part = Get-Partition -DriveLetter $sysLetter -ErrorAction Stop | Select-Object -First 1
$disk = $part | Get-Disk -ErrorAction Stop | Select-Object -First 1
$pd = Get-PhysicalDisk -ErrorAction Stop | Where-Object { "$($_.DeviceId)" -eq "$($disk.Number)" } | Select-Object -First 1
if (-not $pd) {
  throw 'Disco físico do sistema não confirmado; SysMain mantido ativo por segurança.'
}
$media = "$($pd.MediaType)".Trim()
$bus = "$($pd.BusType)".Trim()
if (($media -ne 'SSD') -and ($bus -ne 'NVMe')) {
  throw "Unidade do sistema ($($env:SystemDrive)) não confirmada como SSD/NVMe (MediaType=$media, BusType=$bus). SysMain mantido ativo."
}
SetReg 'HKLM:\SYSTEM\CurrentControlSet\Services\SysMain' 'Start' 4
Stop-Service -Name 'SysMain' -Force -ErrorAction SilentlyContinue
Write-Output "SysMain desativado em SSD/NVMe ($media / $bus)."
"#.into(),
        ("win-sysmain-ssd-off", true) => r#"
SetReg 'HKLM:\SYSTEM\CurrentControlSet\Services\SysMain' 'Start' 2
Set-Service -Name 'SysMain' -StartupType Automatic -ErrorAction SilentlyContinue
Start-Service -Name 'SysMain' -ErrorAction SilentlyContinue
Write-Output 'SysMain restaurado para início automático.'
"#.into(),

        ("win-delivery-opt-off", false) => r#"
SetReg 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\DeliveryOptimization' 'DODownloadMode' 0
Write-Output 'Upload P2P da Otimização de Entrega desativado (HTTP direto).'
"#.into(),
        ("win-delivery-opt-off", true) => r#"
DelReg 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\DeliveryOptimization' 'DODownloadMode'
Write-Output 'Otimização de Entrega restaurada.'
"#.into(),

        ("win-mouse-accel-off", false) => r#"
SetReg 'HKCU:\Control Panel\Mouse' 'MouseSpeed' '0' 'String'
SetReg 'HKCU:\Control Panel\Mouse' 'MouseThreshold1' '0' 'String'
SetReg 'HKCU:\Control Panel\Mouse' 'MouseThreshold2' '0' 'String'
Write-Output 'Aceleração do mouse desativada (resposta 1:1).'
"#.into(),
        ("win-mouse-accel-off", true) => r#"
SetReg 'HKCU:\Control Panel\Mouse' 'MouseSpeed' '1' 'String'
SetReg 'HKCU:\Control Panel\Mouse' 'MouseThreshold1' '6' 'String'
SetReg 'HKCU:\Control Panel\Mouse' 'MouseThreshold2' '10' 'String'
Write-Output 'Aceleração padrão do mouse restaurada.'
"#.into(),

        ("win-startup-delay-off", false) => r#"
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Serialize' 'StartupDelayInMSec' 0
Write-Output 'Atraso artificial de inicialização removido.'
"#.into(),
        ("win-startup-delay-off", true) => r#"
DelReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Serialize' 'StartupDelayInMSec'
Write-Output 'Atraso de inicialização padrão restaurado.'
"#.into(),

        ("win-fast-startup-off", false) => r#"
SetReg 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' 'HiberbootEnabled' 0
Write-Output 'Inicialização Rápida (Fast Startup) desativada.'
"#.into(),
        ("win-fast-startup-off", true) => r#"
SetReg 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' 'HiberbootEnabled' 1
Write-Output 'Inicialização Rápida restaurada.'
"#.into(),

        _ => return None,
    };

    Some(format!("{}\n{}", PS_HELPERS, body))
}

fn read_windows_states_and_hardware() -> (HashMap<String, bool>, Option<bool>, Option<f64>) {
    const SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function V($p, $n) { (Get-ItemProperty -LiteralPath $p -Name $n -ErrorAction SilentlyContinue).$n }
function O($id, $c) { if ($c) { "$id=1" } else { "$id=0" } }

$desk = 'HKCU:\Control Panel\Desktop'
$wm = 'HKCU:\Control Panel\Desktop\WindowMetrics'
$adv = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'
$pers = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
$gcs = 'HKCU:\System\GameConfigStore'
$mouse = 'HKCU:\Control Panel\Mouse'

O 'win-ui-animations-clean' (((V $wm 'MinAnimate') -eq '0') -and ((V $desk 'MenuShowDelay') -eq '0') -and ((V $adv 'TaskbarAnimations') -eq 0) -and ((V $desk 'FontSmoothing') -eq '2'))
O 'win-transparency-off' ((V $pers 'EnableTransparency') -eq 0)
O 'win-gamedvr-off' (((V $gcs 'GameDVR_Enabled') -eq 0) -and ((V 'HKCU:\Software\Microsoft\Windows\CurrentVersion\GameDVR' 'AppCaptureEnabled') -eq 0))
O 'win-hags-on' ((V 'HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers' 'HwSchMode') -eq 2)

$q = powercfg /query SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 | Out-String
$m = [regex]::Matches($q, '0x[0-9a-fA-F]{8}')
O 'win-usb-selective-suspend-off' (($m.Count -ge 2) -and ($m[$m.Count - 2].Value -eq '0x00000000'))

O 'win-power-throttling-off' ((V 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\PowerThrottling' 'PowerThrottlingOff') -eq 1)
O 'win-fth-off' ((V 'HKLM:\SOFTWARE\Microsoft\FTH' 'Enabled') -eq 0)
O 'win-sysmain-ssd-off' ((V 'HKLM:\SYSTEM\CurrentControlSet\Services\SysMain' 'Start') -eq 4)
O 'win-delivery-opt-off' ((V 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\DeliveryOptimization' 'DODownloadMode') -eq 0)
O 'win-mouse-accel-off' (((V $mouse 'MouseSpeed') -eq '0') -and ((V $mouse 'MouseThreshold1') -eq '0') -and ((V $mouse 'MouseThreshold2') -eq '0'))
O 'win-startup-delay-off' ((V 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Serialize' 'StartupDelayInMSec') -eq 0)
O 'win-fast-startup-off' ((V 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' 'HiberbootEnabled') -eq 0)

$ssdState = -1
try {
  $sysLetter = ($env:SystemDrive -replace '[:\\]', '').Trim()
  if ($sysLetter) {
    $part = Get-Partition -DriveLetter $sysLetter -ErrorAction Stop | Select-Object -First 1
    $disk = $part | Get-Disk -ErrorAction Stop | Select-Object -First 1
    $pd = Get-PhysicalDisk -ErrorAction Stop | Where-Object { "$($_.DeviceId)" -eq "$($disk.Number)" } | Select-Object -First 1
    if ($pd) {
      if (("$($pd.MediaType)" -eq 'SSD') -or ("$($pd.BusType)" -eq 'NVMe')) { $ssdState = 1 }
      elseif ("$($pd.MediaType)" -eq 'HDD') { $ssdState = 0 }
    }
  }
} catch {}
"__SYS_SSD=$ssdState"

$vramGb = $null
try {
  $regVram = Get-ItemProperty 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*' -ErrorAction SilentlyContinue |
    Where-Object { $_.'HardwareInformation.qwMemorySize' -and $_.DriverDesc -notmatch 'Microsoft Basic|Parsec|Virtual' } |
    Select-Object -First 1
  if ($regVram) {
    $vramGb = [math]::Round($regVram.'HardwareInformation.qwMemorySize' / 1GB, 1)
  } else {
    $vc = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -notmatch 'Microsoft Basic|Parsec|Virtual' -and $_.AdapterRAM } |
      Select-Object -First 1
    if ($vc -and $vc.AdapterRAM) { $vramGb = [math]::Round($vc.AdapterRAM / 1GB, 1) }
  }
} catch {}
if ($null -ne $vramGb) { "__VRAM_GB=$vramGb" }
"#;

    let mut states = HashMap::new();
    let mut sys_ssd: Option<bool> = None;
    let mut vram_gb: Option<f64> = None;

    let Ok(output) = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", SCRIPT])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    else {
        return (states, sys_ssd, vram_gb);
    };

    for line in String::from_utf8_lossy(&output.stdout).lines() {
        let trimmed = line.trim();
        if let Some((k, v)) = trimmed.split_once('=') {
            if k == "__SYS_SSD" {
                sys_ssd = match v {
                    "1" => Some(true),
                    "0" => Some(false),
                    _ => None,
                };
            } else if k == "__VRAM_GB" {
                vram_gb = v.parse::<f64>().ok().filter(|n| *n > 0.0);
            } else if v == "1" || v == "0" {
                states.insert(k.to_string(), v == "1");
            }
        }
    }

    (states, sys_ssd, vram_gb)
}

pub fn get_verified_optimizations_status(
    ini_paths: &HashMap<String, String>,
) -> VerifiedOptimizationsStatus {
    let (mut states, system_drive_is_ssd, detected_vram_gb) = read_windows_states_and_hardware();
    let mut ini_targets_status = HashMap::new();

    let ini_ids_for_file = |file_name: &str| -> &'static [&'static str] {
        match file_name {
            "Engine.ini" => &["ini-ue-pso-async", "ini-ue-vram-streaming"],
            "Input.ini" => &["ini-ue-raw-mouse"],
            "dxvk.conf" => &["ini-dxvk-low-latency"],
            _ => &[],
        }
    };

    for &file_name in INI_TARGET_FILES {
        let ids = ini_ids_for_file(file_name);
        let raw_opt = ini_paths
            .get(file_name)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let Some(raw_path) = raw_opt else {
            for &id in ids {
                states.insert(id.to_string(), false);
            }
            ini_targets_status.insert(
                file_name.to_string(),
                VerifiedIniTargetStatus {
                    file_name: file_name.to_string(),
                    path: None,
                    valid: false,
                    error: Some("Alvo não selecionado.".into()),
                    has_backup: false,
                },
            );
            continue;
        };

        let first_id = ids[0];
        match validate_ini_target_for_id(first_id, &raw_path) {
            Ok(valid_path) => {
                let has_backup = backup_path_for(&valid_path).exists();
                match fs::read_to_string(&valid_path) {
                    Ok(content) => {
                        for &id in ids {
                            states.insert(id.to_string(), check_ini_entries_applied(&content, id));
                        }
                        ini_targets_status.insert(
                            file_name.to_string(),
                            VerifiedIniTargetStatus {
                                file_name: file_name.to_string(),
                                path: Some(valid_path.to_string_lossy().to_string()),
                                valid: true,
                                error: None,
                                has_backup,
                            },
                        );
                    }
                    Err(e) => {
                        for &id in ids {
                            states.insert(id.to_string(), false);
                        }
                        ini_targets_status.insert(
                            file_name.to_string(),
                            VerifiedIniTargetStatus {
                                file_name: file_name.to_string(),
                                path: Some(valid_path.to_string_lossy().to_string()),
                                valid: false,
                                error: Some(format!("Erro ao ler arquivo: {}", e)),
                                has_backup,
                            },
                        );
                    }
                }
            }
            Err(err) => {
                for &id in ids {
                    states.insert(id.to_string(), false);
                }
                ini_targets_status.insert(
                    file_name.to_string(),
                    VerifiedIniTargetStatus {
                        file_name: file_name.to_string(),
                        path: Some(raw_path),
                        valid: false,
                        error: Some(err),
                        has_backup: false,
                    },
                );
            }
        }
    }

    VerifiedOptimizationsStatus {
        states,
        system_drive_is_ssd,
        detected_vram_gb,
        ini_targets_status,
    }
}

pub fn apply_verified_optimization_core(
    app: Option<&AppHandle>,
    id: &str,
    revert: bool,
    ini_path: Option<&str>,
    vram_gb: Option<f64>,
) -> TaskResult {
    let source = format!("Verificados · {}", id);

    if is_windows_optimization_id(id) {
        let Some(script) = windows_script_for(id, revert) else {
            return TaskResult {
                ok: false,
                message: format!("Otimização '{}' não encontrada.", id),
                detail: None,
            };
        };

        let Some(app_handle) = app else {
            return TaskResult {
                ok: false,
                message: "Execução de ajustes do Windows requer contexto Tauri ativo.".into(),
                detail: None,
            };
        };

        return match run_streaming_command_detailed(
            app_handle,
            &source,
            "powershell",
            &[
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &script,
            ],
        ) {
            Ok((0, out)) => {
                let msg = out
                    .lines()
                    .rev()
                    .find(|l| !l.trim().is_empty())
                    .map(|l| l.trim().to_string())
                    .unwrap_or_else(|| {
                        if revert {
                            "Otimização revertida!".into()
                        } else {
                            "Otimização aplicada!".into()
                        }
                    });
                emit_log(app_handle, "success", &source, &msg);
                TaskResult {
                    ok: true,
                    message: msg,
                    detail: None,
                }
            }
            Ok((code, out)) => {
                let first_err = out
                    .lines()
                    .find(|l| !l.trim().is_empty())
                    .map(|l| l.trim().to_string())
                    .unwrap_or_else(|| {
                        "Não foi possível aplicar. Ajustes marcados como ADMIN exigem executar o ForgePC como Administrador.".into()
                    });
                let msg = if id == "win-sysmain-ssd-off" && out.contains("SSD/NVMe") {
                    first_err
                } else if out.to_lowercase().contains("acesso negado")
                    || out.to_lowercase().contains("access is denied")
                    || out.to_lowercase().contains("security")
                {
                    "Permissão insuficiente: execute o ForgePC como Administrador para este ajuste.".into()
                } else {
                    first_err
                };
                emit_log(app_handle, "warn", &source, &msg);
                TaskResult {
                    ok: false,
                    message: msg,
                    detail: Some(format!("exit={}", code)),
                }
            }
            Err(e) => TaskResult {
                ok: false,
                message: e,
                detail: None,
            },
        };
    }

    if expected_ini_filename(id).is_some() {
        let Some(raw_path) = ini_path.map(str::trim).filter(|s| !s.is_empty()) else {
            return TaskResult {
                ok: false,
                message: format!(
                    "Selecione o arquivo '{}' válido antes de aplicar '{}'.",
                    expected_ini_filename(id).unwrap_or(".ini"),
                    id
                ),
                detail: None,
            };
        };

        let target_path = match validate_ini_target_for_id(id, raw_path) {
            Ok(p) => p,
            Err(e) => {
                if let Some(app_handle) = app {
                    emit_log(app_handle, "warn", &source, &e);
                }
                return TaskResult {
                    ok: false,
                    message: e,
                    detail: None,
                };
            }
        };

        let res = if revert {
            revert_ini_optimization_item_in_file(id, &target_path)
        } else {
            apply_ini_optimization_to_file(id, &target_path, vram_gb)
        };

        return match res {
            Ok(msg) => {
                if let Some(app_handle) = app {
                    emit_log(app_handle, "success", &source, &msg);
                }
                TaskResult {
                    ok: true,
                    message: msg,
                    detail: Some(target_path.to_string_lossy().to_string()),
                }
            }
            Err(e) => {
                if let Some(app_handle) = app {
                    emit_log(app_handle, "error", &source, &e);
                }
                TaskResult {
                    ok: false,
                    message: e,
                    detail: None,
                }
            }
        };
    }

    TaskResult {
        ok: false,
        message: format!("Otimização verificada desconhecida: '{}'.", id),
        detail: None,
    }
}

pub fn apply_verified_optimization(
    app: &AppHandle,
    id: &str,
    revert: bool,
    ini_path: Option<&str>,
    vram_gb: Option<f64>,
) -> TaskResult {
    apply_verified_optimization_core(Some(app), id, revert, ini_path, vram_gb)
}

pub fn revert_verified_ini_backup(app: &AppHandle, ini_path: &str) -> TaskResult {
    let source = "Verificados · Backup .ini";
    let valid_path = match validate_ini_target_path(ini_path) {
        Ok(p) => p,
        Err(e) => {
            emit_log(app, "warn", source, &e);
            return TaskResult {
                ok: false,
                message: e,
                detail: None,
            };
        }
    };

    match revert_ini_optimization_file(&valid_path) {
        Ok(msg) => {
            emit_log(app, "success", source, &msg);
            TaskResult {
                ok: true,
                message: msg,
                detail: Some(valid_path.to_string_lossy().to_string()),
            }
        }
        Err(e) => {
            emit_log(app, "warn", source, &e);
            TaskResult {
                ok: false,
                message: e,
                detail: None,
            }
        }
    }
}

pub fn apply_verified_optimizations_batch_core(
    app: Option<&AppHandle>,
    ids: &[String],
    revert: bool,
    ini_paths: &HashMap<String, String>,
    vram_gb: Option<f64>,
) -> Vec<VerifiedBatchItemResult> {
    ids.iter()
        .map(|id| {
            let ini_path = expected_ini_filename(id)
                .and_then(|fname| ini_paths.get(fname))
                .map(|s| s.as_str());
            let res = apply_verified_optimization_core(app, id, revert, ini_path, vram_gb);
            VerifiedBatchItemResult {
                id: id.clone(),
                ok: res.ok,
                skipped: false,
                message: res.message,
            }
        })
        .collect()
}

pub fn apply_verified_optimizations_batch(
    app: &AppHandle,
    ids: &[String],
    revert: bool,
    ini_paths: &HashMap<String, String>,
    vram_gb: Option<f64>,
) -> Vec<VerifiedBatchItemResult> {
    apply_verified_optimizations_batch_core(Some(app), ids, revert, ini_paths, vram_gb)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("forgepc_verified_{}_{}", label, nanos));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn merge_and_remove_ini_preserves_unrelated_keys_comments_and_bom() {
        let initial = "\u{FEFF}; Comentário do usuário\r\n[Core.System]\r\nPaths=../../../Engine/Content\r\n\r\n[SystemSettings]\r\nr.ShadowQuality=2\r\nr.Streaming.PoolSize=1024\r\n";

        let pso_specs = ini_specs_for_id("ini-ue-pso-async", None).unwrap();
        let after_pso = merge_ini_entries(initial, &pso_specs);

        assert!(!after_pso.starts_with('\u{FEFF}'));
        assert!(after_pso.contains("; Comentário do usuário"));
        assert!(after_pso.contains("[Core.System]\r\nPaths=../../../Engine/Content"));
        assert!(after_pso.contains("r.ShadowQuality=2"));
        assert!(after_pso.contains("r.Streaming.PoolSize=1024"));
        assert!(after_pso.contains("[/Script/Engine.StreamingSettings]\r\ns.AsyncLoadingThreadEnabled=True"));
        assert!(check_ini_entries_applied(&after_pso, "ini-ue-pso-async"));
        assert!(!check_ini_entries_applied(&after_pso, "ini-ue-vram-streaming"));

        let vram_specs = ini_specs_for_id("ini-ue-vram-streaming", Some(8.0)).unwrap();
        let after_both = merge_ini_entries(&after_pso, &vram_specs);
        assert!(after_both.contains("r.Streaming.PoolSize=4096"));
        assert!(!after_both.contains("r.Streaming.PoolSize=1024"));
        assert!(check_ini_entries_applied(&after_both, "ini-ue-pso-async"));
        assert!(check_ini_entries_applied(&after_both, "ini-ue-vram-streaming"));

        // Per-item revert of PSO leaves VRAM streaming and unrelated keys intact
        let after_revert_pso = remove_ini_entries(&after_both, &pso_specs);
        assert!(!check_ini_entries_applied(&after_revert_pso, "ini-ue-pso-async"));
        assert!(check_ini_entries_applied(&after_revert_pso, "ini-ue-vram-streaming"));
        assert!(!after_revert_pso.contains("[/Script/Engine.StreamingSettings]"));
        assert!(after_revert_pso.contains("[SystemSettings]"));
        assert!(after_revert_pso.contains("r.ShadowQuality=2"));
        assert!(after_revert_pso.contains("[Core.System]\r\nPaths=../../../Engine/Content"));

        // Per-item revert of VRAM removes its keys while keeping r.ShadowQuality=2
        let after_revert_vram = remove_ini_entries(&after_revert_pso, &vram_specs);
        assert!(!check_ini_entries_applied(&after_revert_vram, "ini-ue-vram-streaming"));
        assert!(after_revert_vram.contains("[SystemSettings]"));
        assert!(after_revert_vram.contains("r.ShadowQuality=2"));
    }

    #[test]
    fn merge_and_remove_dxvk_root_level_keys_and_case_insensitive_sections() {
        let initial = "# DXVK user config\r\ndxgi.maxFrameLatency = 2\r\ndxvk.enableAsync = True\r\n";
        let dxvk_specs = ini_specs_for_id("ini-dxvk-low-latency", None).unwrap();
        let merged = merge_ini_entries(initial, &dxvk_specs);

        assert!(merged.contains("# DXVK user config"));
        assert!(merged.contains("dxvk.enableAsync = True"));
        assert!(merged.contains("dxgi.maxFrameLatency = 1"));
        assert!(merged.contains("d3d9.maxFrameLatency = 1"));
        assert!(check_ini_entries_applied(&merged, "ini-dxvk-low-latency"));

        let reverted = remove_ini_entries(&merged, &dxvk_specs);
        assert!(reverted.contains("# DXVK user config"));
        assert!(reverted.contains("dxvk.enableAsync = True"));
        assert!(!reverted.contains("dxgi.maxFrameLatency"));
        assert!(!check_ini_entries_applied(&reverted, "ini-dxvk-low-latency"));

        // Case-insensitive Unreal section header matching
        let input_ini = "[/Script/Engine.InputSettings]\r\nActionMappings=(ActionName=\"Jump\")\r\n";
        let raw_mouse = ini_specs_for_id("ini-ue-raw-mouse", None).unwrap();
        let merged_input = merge_ini_entries(input_ini, &raw_mouse);
        assert_eq!(merged_input.matches("[/Script/Engine.InputSettings]").count(), 1);
        assert!(merged_input.contains("ActionMappings=(ActionName=\"Jump\")"));
        assert!(check_ini_entries_applied(&merged_input, "ini-ue-raw-mouse"));
    }

    #[test]
    fn vram_pool_buckets_match_spec() {
        assert_eq!(compute_vram_pool_mb(Some(4.0)), 2048);
        assert_eq!(compute_vram_pool_mb(Some(6.0)), 4096);
        assert_eq!(compute_vram_pool_mb(Some(8.0)), 4096);
        assert_eq!(compute_vram_pool_mb(Some(10.0)), 6144);
        assert_eq!(compute_vram_pool_mb(Some(12.0)), 6144);
        assert_eq!(compute_vram_pool_mb(Some(16.0)), 8192);
        assert_eq!(compute_vram_pool_mb(None), 4096);
    }

    #[test]
    fn validate_ini_target_for_id_enforces_safety_and_filename_match() {
        let dir = make_temp_dir("validate");
        let engine_ini = dir.join("Engine.ini");
        let input_ini = dir.join("Input.ini");
        let dxvk_conf = dir.join("dxvk.conf");
        let bad_txt = dir.join("Engine.txt");
        let sub_dir = dir.join("Folder.ini");

        fs::write(&engine_ini, "[SystemSettings]\r\n").unwrap();
        fs::write(&input_ini, "").unwrap();
        fs::write(&dxvk_conf, "").unwrap();
        fs::write(&bad_txt, "").unwrap();
        fs::create_dir_all(&sub_dir).unwrap();

        assert!(validate_ini_target_for_id("ini-ue-pso-async", "").is_err());
        assert!(validate_ini_target_for_id("ini-ue-pso-async", "   ").is_err());
        assert!(validate_ini_target_for_id(
            "ini-ue-pso-async",
            &format!("{}\\..\\Engine.ini", dir.display())
        )
        .is_err());
        assert!(validate_ini_target_for_id("ini-ue-pso-async", &bad_txt.to_string_lossy()).is_err());
        assert!(validate_ini_target_for_id("ini-ue-pso-async", &sub_dir.to_string_lossy()).is_err());
        assert!(validate_ini_target_for_id(
            "ini-ue-pso-async",
            &dir.join("Missing.ini").to_string_lossy()
        )
        .is_err());

        // Filename mismatch rejected
        let mismatch = validate_ini_target_for_id("ini-ue-raw-mouse", &engine_ini.to_string_lossy());
        assert!(mismatch.is_err());
        assert!(mismatch.unwrap_err().contains("Input.ini"));
        assert!(validate_ini_target_for_id("ini-dxvk-low-latency", &engine_ini.to_string_lossy()).is_err());

        // Valid matches accepted
        assert!(validate_ini_target_for_id("ini-ue-pso-async", &engine_ini.to_string_lossy()).is_ok());
        assert!(validate_ini_target_for_id("ini-ue-vram-streaming", &engine_ini.to_string_lossy()).is_ok());
        assert!(validate_ini_target_for_id("ini-ue-raw-mouse", &input_ini.to_string_lossy()).is_ok());
        assert!(validate_ini_target_for_id("ini-dxvk-low-latency", &dxvk_conf.to_string_lossy()).is_ok());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn scan_verified_ini_targets_discovers_unreal_configs_in_temp_dir() {
        let dir = make_temp_dir("scan");
        let p1 = dir.join("GameOne").join("Saved").join("Config").join("WindowsClient");
        let p2 = dir.join("Studio").join("GameTwo").join("Saved").join("Config").join("WindowsNoEditor");
        fs::create_dir_all(&p1).unwrap();
        fs::create_dir_all(&p2).unwrap();

        let eng1 = p1.join("Engine.ini");
        let inp1 = p1.join("Input.ini");
        let inp2 = p2.join("Input.ini");
        fs::write(&eng1, "").unwrap();
        fs::write(&inp1, "").unwrap();
        fs::write(&inp2, "").unwrap();
        fs::write(backup_path_for(&eng1), "").unwrap();

        let targets = scan_verified_ini_targets_in(&dir);
        assert_eq!(targets.len(), 3);

        let eng_target = targets.iter().find(|t| t.file_name == "Engine.ini").unwrap();
        assert_eq!(eng_target.game_name, "GameOne");
        assert_eq!(eng_target.platform, "WindowsClient");
        assert!(eng_target.has_backup);

        let inp2_target = targets.iter().find(|t| t.game_name == "Studio/GameTwo").unwrap();
        assert_eq!(inp2_target.platform, "WindowsNoEditor");
        assert_eq!(inp2_target.file_name, "Input.ini");
        assert!(!inp2_target.has_backup);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn apply_per_item_revert_and_full_backup_restore_lifecycle() {
        let dir = make_temp_dir("lifecycle");
        let engine_ini = dir.join("Engine.ini");
        let original_text = "[Core.System]\r\nPaths=Game\r\n";
        fs::write(&engine_ini, original_text).unwrap();

        // Missing target fails safely
        assert!(apply_ini_optimization_to_file("ini-ue-pso-async", &dir.join("Missing.ini"), None).is_err());
        assert!(revert_ini_optimization_file(&engine_ini).is_err());

        // 1st apply creates .forgepc.bak with original content
        apply_ini_optimization_to_file("ini-ue-pso-async", &engine_ini, None).unwrap();
        let bak_path = backup_path_for(&engine_ini);
        assert!(bak_path.exists());
        assert_eq!(fs::read_to_string(&bak_path).unwrap(), original_text);

        // 2nd apply on same Engine.ini preserves original .forgepc.bak
        apply_ini_optimization_to_file("ini-ue-vram-streaming", &engine_ini, Some(12.0)).unwrap();
        assert_eq!(fs::read_to_string(&bak_path).unwrap(), original_text);
        let after_both = fs::read_to_string(&engine_ini).unwrap();
        assert!(after_both.contains("r.Streaming.PoolSize=6144"));
        assert!(check_ini_entries_applied(&after_both, "ini-ue-pso-async"));
        assert!(check_ini_entries_applied(&after_both, "ini-ue-vram-streaming"));

        // Per-item revert removes only PSO keys while keeping VRAM keys
        revert_ini_optimization_item_in_file("ini-ue-pso-async", &engine_ini).unwrap();
        let after_item_revert = fs::read_to_string(&engine_ini).unwrap();
        assert!(!check_ini_entries_applied(&after_item_revert, "ini-ue-pso-async"));
        assert!(check_ini_entries_applied(&after_item_revert, "ini-ue-vram-streaming"));
        assert!(bak_path.exists());

        // Full backup restore restores original_text and removes .forgepc.bak
        revert_ini_optimization_file(&engine_ini).unwrap();
        assert!(!bak_path.exists());
        assert_eq!(fs::read_to_string(&engine_ini).unwrap(), original_text);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn core_apply_and_batch_handle_invalid_inputs_safely() {
        let dir = make_temp_dir("batch");
        let engine_ini = dir.join("Engine.ini");
        fs::write(&engine_ini, "[SystemSettings]\r\n").unwrap();

        let unknown = apply_verified_optimization_core(None, "nonexistent-id", false, None, None);
        assert!(!unknown.ok);

        let missing_ini = apply_verified_optimization_core(None, "ini-ue-pso-async", false, None, None);
        assert!(!missing_ini.ok);

        let mut ini_paths = HashMap::new();
        ini_paths.insert("Engine.ini".to_string(), engine_ini.to_string_lossy().to_string());
        // Intentionally mismatch Input.ini -> Engine.ini to ensure safe failure without aborting batch
        ini_paths.insert("Input.ini".to_string(), engine_ini.to_string_lossy().to_string());

        let ids = vec![
            "ini-ue-pso-async".to_string(),
            "ini-ue-raw-mouse".to_string(),
            "unknown-id".to_string(),
        ];
        let results = apply_verified_optimizations_batch_core(None, &ids, false, &ini_paths, Some(8.0));
        assert_eq!(results.len(), 3);
        assert!(results[0].ok);
        assert!(!results[1].ok);
        assert!(!results[2].ok);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn animations_script_preserves_cleartype_and_never_uses_visualfx_2() {
        let apply_script = windows_script_for("win-ui-animations-clean", false).unwrap();
        assert!(!apply_script.contains("VisualFXSetting' 2"));
        assert!(apply_script.contains("VisualFXSetting' 3"));
        assert!(apply_script.contains("FontSmoothing' '2'"));
        assert!(apply_script.contains("FontSmoothingType' 2"));
        assert!(apply_script.contains("DragFullWindows' '1'"));
        assert!(apply_script.contains("IconsOnly' 0"));

        let sysmain_script = windows_script_for("win-sysmain-ssd-off", false).unwrap();
        assert!(sysmain_script.contains("MediaType"));
        assert!(sysmain_script.contains("NVMe"));
    }

    #[test]
    fn regression_duplicate_keys_within_section_are_updated_consistently() {
        let initial = "[SystemSettings]\r\nr.Streaming.PoolSize=1024\r\nr.Streaming.PoolSize=512\r\n";
        let vram_specs = ini_specs_for_id("ini-ue-vram-streaming", Some(8.0)).unwrap();
        let merged = merge_ini_entries(initial, &vram_specs);

        assert!(
            check_ini_entries_applied(&merged, "ini-ue-vram-streaming"),
            "check_ini_entries_applied failed after merge on duplicate keys:\n{}",
            merged
        );
        assert!(
            !merged.contains("r.Streaming.PoolSize=512"),
            "stale duplicate key remained after merge:\n{}",
            merged
        );
    }

    #[test]
    fn regression_duplicate_sections_do_not_leave_stale_override() {
        let initial = "[SystemSettings]\r\nr.ShadowQuality=2\r\n\r\n[SystemSettings]\r\nr.Streaming.PoolSize=512\r\n";
        let vram_specs = ini_specs_for_id("ini-ue-vram-streaming", Some(8.0)).unwrap();
        let merged = merge_ini_entries(initial, &vram_specs);

        assert!(
            check_ini_entries_applied(&merged, "ini-ue-vram-streaming"),
            "check_ini_entries_applied failed with duplicate [SystemSettings] sections:\n{}",
            merged
        );
        assert!(
            !merged.contains("r.Streaming.PoolSize=512"),
            "stale key in second [SystemSettings] section remained:\n{}",
            merged
        );
    }

    #[test]
    fn regression_dxvk_inline_hash_comments_are_recognized() {
        let dxvk_with_inline = "dxgi.maxFrameLatency = 1 # low latency\nd3d9.maxFrameLatency = 1 # low latency\ndxvk.numCompilerThreads = 4 # half threads\n";
        assert!(
            check_ini_entries_applied(dxvk_with_inline, "ini-dxvk-low-latency"),
            "inline '#' comments in dxvk.conf should not break status detection"
        );
    }

    #[test]
    fn regression_readonly_ini_apply_failure_does_not_leave_orphan_backup() {
        let dir = make_temp_dir("readonly_orphan_bak");
        let engine_ini = dir.join("Engine.ini");
        fs::write(&engine_ini, "[SystemSettings]\r\n").unwrap();

        let mut perms = fs::metadata(&engine_ini).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&engine_ini, perms).unwrap();

        let res = apply_ini_optimization_to_file("ini-ue-pso-async", &engine_ini, None);
        assert!(res.is_err());

        let bak_exists = backup_path_for(&engine_ini).exists();

        let mut restore_perms = fs::metadata(&engine_ini).unwrap().permissions();
        restore_perms.set_readonly(false);
        let _ = fs::set_permissions(&engine_ini, restore_perms);
        let _ = fs::remove_dir_all(&dir);

        assert!(
            !bak_exists,
            "failed apply on read-only Engine.ini should not leave an orphan .forgepc.bak"
        );
    }
}
