use crate::fivem_mods::{
    detect_fivem_app_dir, extract_prefix_to_dir_pub, open_embedded_payload_pub,
};
use crate::models::{FivemCacheStatus, ReShadeConfig, ReShadeStatus, TaskResult};
use crate::system_ops::{emit_log, expand_windows_path};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

fn calc_dir_bytes(path: &Path) -> u64 {
    if !path.exists() {
        return 0;
    }
    let mut total = 0u64;
    if let Ok(entries) = fs::read_dir(path) {
        for e in entries.flatten() {
            if let Ok(m) = e.metadata() {
                if m.is_file() {
                    total += m.len();
                } else if m.is_dir() {
                    total += calc_dir_bytes(&e.path());
                }
            }
        }
    }
    total
}

// ---- FiveM Cache Cleaner ----

pub fn get_fivem_cache_status(fivem_override: Option<&str>) -> FivemCacheStatus {
    let (app_dir, fivem_found) = detect_fivem_app_dir(fivem_override);
    let data_dir = app_dir.join("data");
    let targets = [
        data_dir.join("cache"),
        data_dir.join("server-cache"),
        data_dir.join("server-cache-priv"),
        data_dir.join("nui-storage"),
        app_dir.join("crashes"),
    ];
    let total_bytes: u64 = targets.iter().map(|p| calc_dir_bytes(p)).sum();
    let total_mb = ((total_bytes as f64 / 1_048_576.0) * 10.0).round() / 10.0;

    FivemCacheStatus {
        fivem_found,
        data_dir: data_dir.to_string_lossy().to_string(),
        cache_size_mb: total_mb,
    }
}

pub fn clean_fivem_cache(app: &AppHandle, fivem_override: Option<&str>) -> TaskResult {
    let source = "FiveM | Cache";
    let (app_dir, fivem_found) = detect_fivem_app_dir(fivem_override);
    let data_dir = app_dir.join("data");

    if !fivem_found {
        let msg = "Pasta FiveM.app não encontrada automaticamente. Selecione a pasta onde o FiveM está instalado!".to_string();
        emit_log(app, "warn", source, &msg);
        return TaskResult {
            ok: false,
            message: msg,
            detail: Some("NEED_FIVEM_FOLDER".into()),
        };
    }

    // Never touch game-storage!
    let targets = [
        ("data\\cache", data_dir.join("cache")),
        ("data\\server-cache", data_dir.join("server-cache")),
        ("data\\server-cache-priv", data_dir.join("server-cache-priv")),
        ("data\\nui-storage", data_dir.join("nui-storage")),
        ("crashes", app_dir.join("crashes")),
    ];

    let mut total_freed: u64 = 0;
    for (label, path) in targets {
        if !path.exists() {
            continue;
        }
        let sz = calc_dir_bytes(&path);
        match fs::remove_dir_all(&path) {
            Ok(_) => {
                total_freed += sz;
                emit_log(
                    app,
                    "info",
                    source,
                    format!("Limpo {} ({:.1} MB)", label, sz as f64 / 1_048_576.0),
                );
            }
            Err(e) => {
                emit_log(
                    app,
                    "warn",
                    source,
                    format!("Aviso em {} (feche o FiveM se aberto): {}", label, e),
                );
            }
        }
    }

    let freed_mb = total_freed as f64 / 1_048_576.0;
    let msg = if freed_mb >= 1024.0 {
        format!(
            "Cache do FiveM limpo ({:.2} GB liberados, game-storage preservado)!",
            freed_mb / 1024.0
        )
    } else {
        format!(
            "Cache do FiveM limpo ({:.1} MB liberados, game-storage preservado)!",
            freed_mb
        )
    };
    emit_log(app, "success", source, &msg);
    TaskResult {
        ok: true,
        message: msg,
        detail: None,
    }
}

// ---- ReShade INI Parser / Editor ----

fn read_ini_value(content: &str, section: &str, key: &str) -> Option<String> {
    let mut in_section = false;
    let target_sec = format!("[{}]", section).to_lowercase();
    let target_key = key.to_lowercase();

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            in_section = trimmed.to_lowercase() == target_sec;
            continue;
        }
        if in_section {
            if let Some((k, v)) = trimmed.split_once('=') {
                if k.trim().to_lowercase() == target_key {
                    return Some(v.trim().to_string());
                }
            }
        }
    }
    None
}

fn upsert_ini_value(content: &str, section: &str, key: &str, new_val: &str) -> String {
    let target_sec = format!("[{}]", section).to_lowercase();
    let target_key = key.to_lowercase();
    let mut lines: Vec<String> = content.lines().map(|l| l.to_string()).collect();

    let mut in_section = false;
    let mut section_found = false;
    let mut section_end_idx = lines.len();
    let mut replaced = false;

    for i in 0..lines.len() {
        let trimmed = lines[i].trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            if in_section && !replaced {
                section_end_idx = i;
            }
            in_section = trimmed.to_lowercase() == target_sec;
            if in_section {
                section_found = true;
            }
            continue;
        }
        if in_section {
            if let Some((k, _)) = trimmed.split_once('=') {
                if k.trim().to_lowercase() == target_key {
                    lines[i] = format!("{}={}", key, new_val);
                    replaced = true;
                    break;
                }
            }
        }
    }

    if !replaced {
        if section_found {
            let insert_at = section_end_idx.min(lines.len());
            lines.insert(insert_at, format!("{}={}", key, new_val));
        } else {
            if !lines.is_empty() && !lines.last().unwrap().trim().is_empty() {
                lines.push(String::new());
            }
            lines.push(format!("[{}]", section));
            lines.push(format!("{}={}", key, new_val));
        }
    }

    lines.join("\r\n") + "\r\n"
}

fn collect_preset_inis(root: &Path, current: &Path, out: &mut Vec<String>) {
    if !current.exists() {
        return;
    }
    if let Ok(entries) = fs::read_dir(current) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                collect_preset_inis(root, &p, out);
            } else if p
                .extension()
                .and_then(|s| s.to_str())
                .map(|s| s.eq_ignore_ascii_case("ini"))
                .unwrap_or(false)
            {
                if let Ok(rel) = p.strip_prefix(root) {
                    out.push(rel.to_string_lossy().to_string());
                }
            }
        }
    }
}

pub fn get_reshade_status(
    presets_dir_override: Option<&str>,
    fivem_override: Option<&str>,
) -> ReShadeStatus {
    let (app_dir, _) = detect_fivem_app_dir(fivem_override);
    let plugins_dir = app_dir.join("plugins");
    let default_presets_dir = plugins_dir.join("reshades");
    let ini_path = plugins_dir.join("ReShade.ini");
    let dll_path = plugins_dir.join("dxgi.dll");
    let shaders_dir = plugins_dir.join("reshade-shaders");

    let installed = dll_path.exists() && ini_path.exists();
    let shaders_installed = shaders_dir.exists();

    let ini_content = fs::read_to_string(&ini_path).unwrap_or_default();
    let key_overlay = read_ini_value(&ini_content, "INPUT", "KeyOverlay")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "36,0,0,0".into()); // Home
    let key_screenshot = read_ini_value(&ini_content, "INPUT", "KeyScreenshot")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "46,0,0,0".into()); // Delete

    let default_shots = dirs::picture_dir()
        .unwrap_or_else(|| plugins_dir.clone())
        .join("FiveM RP");
    let screenshot_path = read_ini_value(&ini_content, "SCREENSHOT", "SavePath")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("{}\\", default_shots.to_string_lossy()));

    let preset_path = read_ini_value(&ini_content, "GENERAL", "PresetPath").unwrap_or_default();

    // Determine active presets folder: override -> parent of PresetPath if exists -> default plugins\reshades
    let presets_folder = if let Some(ov) = presets_dir_override.filter(|s| !s.trim().is_empty()) {
        expand_windows_path(ov)
    } else if !preset_path.is_empty() {
        let pp = PathBuf::from(&preset_path);
        if let Some(parent) = pp.parent() {
            if parent.exists() {
                parent.to_path_buf()
            } else {
                default_presets_dir.clone()
            }
        } else {
            default_presets_dir.clone()
        }
    } else {
        default_presets_dir.clone()
    };

    let mut available_presets = Vec::new();
    collect_preset_inis(&presets_folder, &presets_folder, &mut available_presets);
    available_presets.sort_by_key(|a| a.to_lowercase());

    ReShadeStatus {
        installed,
        shaders_installed,
        payload_ready: open_embedded_payload_pub().is_ok(),
        plugins_dir: plugins_dir.to_string_lossy().to_string(),
        ini_path: ini_path.to_string_lossy().to_string(),
        default_presets_dir: default_presets_dir.to_string_lossy().to_string(),
        presets_folder: presets_folder.to_string_lossy().to_string(),
        preset_path,
        available_presets,
        key_overlay,
        key_screenshot,
        screenshot_path,
    }
}

pub fn install_reshade(app: &AppHandle, fivem_override: Option<&str>) -> TaskResult {
    let source = "FiveM | ReShade";
    let mut archive = match open_embedded_payload_pub() {
        Ok(a) => a,
        Err(e) => {
            emit_log(app, "error", source, &e);
            return TaskResult {
                ok: false,
                message: e,
                detail: None,
            };
        }
    };

    let (app_dir, fivem_found) = detect_fivem_app_dir(fivem_override);
    if !fivem_found {
        let msg = "Pasta FiveM.app não encontrada automaticamente. Selecione a pasta onde o FiveM está instalado!".to_string();
        emit_log(app, "warn", source, &msg);
        return TaskResult {
            ok: false,
            message: msg,
            detail: Some("NEED_FIVEM_FOLDER".into()),
        };
    }
    let plugins_dir = app_dir.join("plugins");
    let presets_dir = plugins_dir.join("reshades");

    emit_log(
        app,
        "info",
        source,
        format!("Instalando ReShade + Shaders em {}...", plugins_dir.display()),
    );
    let core_count = match extract_prefix_to_dir_pub(
        app,
        source,
        &mut archive,
        "ReShadeCore/",
        &plugins_dir,
        false,
    ) {
        Ok(n) => n,
        Err(e) => {
            emit_log(app, "error", source, &e);
            return TaskResult {
                ok: false,
                message: e,
                detail: None,
            };
        }
    };

    emit_log(
        app,
        "info",
        source,
        format!(
            "Instalando 28 presets ReShade (iKsR) em {}...",
            presets_dir.display()
        ),
    );
    let preset_count = match extract_prefix_to_dir_pub(
        app,
        source,
        &mut archive,
        "ReShadePresets/",
        &presets_dir,
        false,
    ) {
        Ok(n) => n,
        Err(e) => {
            emit_log(app, "error", source, &e);
            return TaskResult {
                ok: false,
                message: e,
                detail: None,
            };
        }
    };

    // Configure ReShade.ini automatically to point PresetPath to plugins\reshades\ByKs - KsGraphicV3.ini
    // and ensure SavePath & IntermediateCachePath are valid for the current Windows user!
    let ini_path = plugins_dir.join("ReShade.ini");
    if let Ok(mut content) = fs::read_to_string(&ini_path) {
        let default_preset = presets_dir.join("ByKs - KsGraphicV3.ini");
        if default_preset.exists() {
            content = upsert_ini_value(
                &content,
                "GENERAL",
                "PresetPath",
                &default_preset.to_string_lossy(),
            );
        }
        let temp_cache = std::env::temp_dir().join("ReShade");
        content = upsert_ini_value(
            &content,
            "GENERAL",
            "IntermediateCachePath",
            &temp_cache.to_string_lossy(),
        );

        let cur_shot = read_ini_value(&content, "SCREENSHOT", "SavePath").unwrap_or_default();
        if cur_shot.is_empty() || !Path::new(&cur_shot).exists() {
            let shots_dir = dirs::picture_dir()
                .unwrap_or_else(|| plugins_dir.clone())
                .join("FiveM RP");
            let _ = fs::create_dir_all(&shots_dir);
            content = upsert_ini_value(
                &content,
                "SCREENSHOT",
                "SavePath",
                &format!("{}\\", shots_dir.to_string_lossy()),
            );
        }
        let _ = fs::write(&ini_path, content);
    }

    let msg = format!(
        "ReShade instalado ({} arquivos + {} presets em plugins\\reshades)!",
        core_count, preset_count
    );
    emit_log(app, "success", source, &msg);
    TaskResult {
        ok: true,
        message: msg,
        detail: Some(presets_dir.to_string_lossy().to_string()),
    }
}

pub fn remove_reshade(app: &AppHandle, fivem_override: Option<&str>) -> TaskResult {
    let source = "FiveM | ReShade";
    let (app_dir, _) = detect_fivem_app_dir(fivem_override);
    let plugins_dir = app_dir.join("plugins");
    let mut removed = 0usize;

    for f in ["dxgi.dll", "ReShade.ini", "ReShade.log", "ReShadePreset.ini"] {
        let p = plugins_dir.join(f);
        if p.exists() && fs::remove_file(&p).is_ok() {
            removed += 1;
        }
    }
    for d in ["reshade-shaders", "reshades"] {
        let p = plugins_dir.join(d);
        if p.exists() && fs::remove_dir_all(&p).is_ok() {
            removed += 1;
        }
    }

    let msg = format!(
        "ReShade removido de FiveM\\plugins ({} itens limpos; iKsI/ENB preservado).",
        removed
    );
    emit_log(app, "success", source, &msg);
    TaskResult {
        ok: true,
        message: msg,
        detail: None,
    }
}

pub fn save_reshade_config(
    app: &AppHandle,
    config: &ReShadeConfig,
    fivem_override: Option<&str>,
) -> TaskResult {
    let source = "FiveM | ReShade Config";
    let (app_dir, _) = detect_fivem_app_dir(fivem_override);
    let plugins_dir = app_dir.join("plugins");
    let ini_path = plugins_dir.join("ReShade.ini");

    if !ini_path.exists() {
        let msg = "ReShade.ini não encontrado. Instale o ReShade primeiro!".to_string();
        emit_log(app, "warn", source, &msg);
        return TaskResult {
            ok: false,
            message: msg,
            detail: None,
        };
    }

    let mut content = match fs::read_to_string(&ini_path) {
        Ok(c) => c,
        Err(e) => {
            return TaskResult {
                ok: false,
                message: format!("Erro ao ler ReShade.ini: {}", e),
                detail: None,
            }
        }
    };

    if !config.key_overlay.trim().is_empty() {
        content = upsert_ini_value(&content, "INPUT", "KeyOverlay", config.key_overlay.trim());
    }
    if !config.key_screenshot.trim().is_empty() {
        content = upsert_ini_value(
            &content,
            "INPUT",
            "KeyScreenshot",
            config.key_screenshot.trim(),
        );
    }
    if !config.screenshot_path.trim().is_empty() {
        let expanded = expand_windows_path(&config.screenshot_path);
        let _ = fs::create_dir_all(&expanded);
        let mut norm = expanded.to_string_lossy().to_string();
        if !norm.ends_with('\\') {
            norm.push('\\');
        }
        content = upsert_ini_value(&content, "SCREENSHOT", "SavePath", &norm);
    }
    if !config.preset_path.trim().is_empty() {
        let expanded = expand_windows_path(&config.preset_path);
        content = upsert_ini_value(
            &content,
            "GENERAL",
            "PresetPath",
            &expanded.to_string_lossy(),
        );
    }

    match fs::write(&ini_path, content) {
        Ok(_) => {
            let msg = "Configurações do ReShade salvas no ReShade.ini com sucesso!".to_string();
            emit_log(app, "success", source, &msg);
            TaskResult {
                ok: true,
                message: msg,
                detail: None,
            }
        }
        Err(e) => {
            let msg = format!("Erro ao salvar ReShade.ini: {}", e);
            emit_log(app, "error", source, &msg);
            TaskResult {
                ok: false,
                message: msg,
                detail: None,
            }
        }
    }
}
