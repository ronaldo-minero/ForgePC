use crate::models::{FivemKeybindsStatus, KeybindEntry, TaskResult};
use crate::system_ops::{emit_log, get_portable_paths};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

pub fn default_ronaldo_entries() -> Vec<KeybindEntry> {
    let items: &[(&str, &str, &str, &str, &str, &str, &str)] = &[
        // ---- Voz & Radio (FiveM + GTA V) ----
        (
            "push_to_talk",
            "voice",
            "Falar no Jogo (Push-to-Talk)",
            "user_xml",
            "INPUT_PUSH_TO_TALK",
            "IOMS_MOUSE_BUTTON",
            "MOUSE_EXTRABTN2",
        ),
        (
            "voice_proximity",
            "voice",
            "Aumentar / Alternar Raio de Fala",
            "fivem_cfg",
            "cycleproximity",
            "IOMS_KEYBOARD",
            "KEY_CAPITAL",
        ),
        (
            "radio_talk",
            "voice",
            "Falar no Rádio (pma-voice)",
            "fivem_cfg",
            "+radiotalk",
            "IOMS_MOUSE_BUTTON",
            "MOUSE_EXTRABTN1",
        ),
        // ---- Comandos de Aeronaves (GTA V / FiveM) ----
        (
            "fly_throttle_up",
            "aircraft",
            "Aeronave: acelerar",
            "user_xml",
            "INPUT_VEH_FLY_THROTTLE_UP",
            "IOMS_KEYBOARD",
            "KEY_LSHIFT",
        ),
        (
            "fly_throttle_down",
            "aircraft",
            "Aeronave: desacelerar",
            "user_xml",
            "INPUT_VEH_FLY_THROTTLE_DOWN",
            "IOMS_KEYBOARD",
            "KEY_LCONTROL",
        ),
        (
            "fly_yaw_left",
            "aircraft",
            "Aeronave: guinar à esquerda",
            "user_xml",
            "INPUT_VEH_FLY_YAW_LEFT",
            "IOMS_KEYBOARD",
            "KEY_A",
        ),
        (
            "fly_yaw_right",
            "aircraft",
            "Aeronave: guinar à direita",
            "user_xml",
            "INPUT_VEH_FLY_YAW_RIGHT",
            "IOMS_KEYBOARD",
            "KEY_D",
        ),
        (
            "fly_roll_left",
            "aircraft",
            "Aeronave: rolar para a esquerda",
            "user_xml",
            "INPUT_VEH_FLY_ROLL_LEFT_ONLY",
            "IOMS_MOUSE_BUTTON",
            "MOUSE_LEFT",
        ),
        (
            "fly_roll_right",
            "aircraft",
            "Aeronave: rolar para a direita",
            "user_xml",
            "INPUT_VEH_FLY_ROLL_RIGHT_ONLY",
            "IOMS_MOUSE_BUTTON",
            "MOUSE_RIGHT",
        ),
        (
            "fly_pitch_up",
            "aircraft",
            "Aeronave: inclinar para a frente",
            "user_xml",
            "INPUT_VEH_FLY_PITCH_UP_ONLY",
            "IOMS_KEYBOARD",
            "KEY_W",
        ),
        (
            "fly_pitch_down",
            "aircraft",
            "Aeronave: inclinar para trás",
            "user_xml",
            "INPUT_VEH_FLY_PITCH_DOWN_ONLY",
            "IOMS_KEYBOARD",
            "KEY_S",
        ),
        (
            "fly_attack",
            "aircraft",
            "Aeronave: disparar",
            "user_xml",
            "INPUT_VEH_FLY_ATTACK",
            "IOMS_KEYBOARD",
            "KEY_SPACE",
        ),
        (
            "fly_target_left",
            "aircraft",
            "Aeronave: mirar para a esquerda",
            "user_xml",
            "INPUT_VEH_FLY_SELECT_TARGET_LEFT",
            "IOMS_KEYBOARD",
            "KEY_5",
        ),
        (
            "fly_target_right",
            "aircraft",
            "Aeronave: mirar para a direita",
            "user_xml",
            "INPUT_VEH_FLY_SELECT_TARGET_RIGHT",
            "IOMS_KEYBOARD",
            "KEY_9",
        ),
        (
            "fly_undercarriage",
            "aircraft",
            "Trem de pouso / Decolagem vert.",
            "user_xml",
            "INPUT_VEH_FLY_UNDERCARRIAGE",
            "IOMS_KEYBOARD",
            "KEY_G",
        ),
        (
            "fly_grappling_hook",
            "aircraft",
            "Gancho da Aeronave",
            "user_xml",
            "INPUT_VEH_GRAPPLING_HOOK",
            "IOMS_KEYBOARD",
            "KEY_E",
        ),
        (
            "fly_attack_camera",
            "aircraft",
            "Alternar câmera de arma",
            "user_xml",
            "INPUT_VEH_FLY_ATTACK_CAMERA",
            "IOMS_KEYBOARD",
            "KEY_INSERT",
        ),
        (
            "fly_mouse_override",
            "aircraft",
            "Controle da aeronave pelo mouse",
            "user_xml",
            "INPUT_VEH_FLY_MOUSE_CONTROL_OVERRIDE",
            "IOMS_KEYBOARD",
            "KEY_B",
        ),
        (
            "fly_boost",
            "aircraft",
            "Impulso / Boost de aeronave",
            "user_xml",
            "INPUT_VEH_FLY_BOOST",
            "IOMS_KEYBOARD",
            "KEY_LBRACKET",
        ),
    ];

    items
        .iter()
        .map(|(id, cat, label, target, input_id, source, key)| KeybindEntry {
            id: (*id).to_string(),
            category: (*cat).to_string(),
            label: (*label).to_string(),
            target: (*target).to_string(),
            input_id: (*input_id).to_string(),
            source: (*source).to_string(),
            key: (*key).to_string(),
        })
        .collect()
}

fn fivem_user_xml_path() -> PathBuf {
    let profile = std::env::var("USERPROFILE").unwrap_or_else(|_| "C:\\Users\\Public".to_string());
    PathBuf::from(profile)
        .join("Saved Games")
        .join("CitizenFX")
        .join("GTA5")
        .join("control")
        .join("user.xml")
}

fn fivem_cfg_path() -> PathBuf {
    let appdata = std::env::var("APPDATA").unwrap_or_else(|_| {
        let profile = std::env::var("USERPROFILE").unwrap_or_else(|_| "C:\\Users\\Public".to_string());
        format!("{}\\AppData\\Roaming", profile)
    });
    PathBuf::from(appdata).join("CitizenFX").join("fivem.cfg")
}

fn discover_gta_profile_xml_paths() -> Vec<PathBuf> {
    let mut results = Vec::new();
    let profile = match std::env::var("USERPROFILE") {
        Ok(p) => PathBuf::from(p),
        Err(_) => return results,
    };

    let doc_roots = [
        profile.join("Documents").join("Rockstar Games"),
        profile.join("OneDrive").join("Documents").join("Rockstar Games"),
        profile.join("OneDrive").join("Documentos").join("Rockstar Games"),
    ];

    let mut seen = HashSet::new();
    for root in doc_roots {
        for edition in ["GTA V", "GTAV Enhanced"] {
            let profiles_dir = root.join(edition).join("Profiles");
            if let Ok(entries) = fs::read_dir(&profiles_dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_dir() {
                        let xml = p.join("control").join("user.xml");
                        let key = xml.to_string_lossy().to_lowercase();
                        if seen.insert(key) {
                            results.push(xml);
                        }
                    }
                }
            }
        }
    }

    results
}

fn keybinds_backup_dir() -> Option<PathBuf> {
    let paths = get_portable_paths().ok()?;
    Some(PathBuf::from(paths.backups_dir).join("keybinds"))
}

// ---- XML Parsing & Serialization (Rockstar RAGE user.xml) ----

fn extract_tag_value(block: &str, tag: &str) -> Option<String> {
    let open = format!("<{}>", tag);
    let close = format!("</{}>", tag);
    let start = block.find(&open)? + open.len();
    let rest = &block[start..];
    let end = rest.find(&close)?;
    Some(rest[..end].trim().to_string())
}

#[derive(Debug, Clone)]
struct RawXmlMapping {
    input: String,
    source: String,
    key: String,
    raw_block: String,
}

fn parse_user_xml_mappings(content: &str) -> Vec<RawXmlMapping> {
    let mut result = Vec::new();
    let Some(map_start) = content.find("<Mappings>") else {
        return result;
    };
    let Some(map_end) = content.find("</Mappings>") else {
        return result;
    };
    if map_end <= map_start {
        return result;
    }

    let inner = &content[map_start + "<Mappings>".len()..map_end];
    let mut cursor = 0usize;

    while let Some(rel_start) = inner[cursor..].find("<Item>") {
        let item_start = cursor + rel_start;
        // A top-level <Item> contains nested <Parameters><Item>...</Item></Parameters>.
        // Find matching </Item> using simple nesting depth tracking.
        let mut depth = 0i32;
        let mut pos = item_start;
        let mut item_end = None;

        while pos < inner.len() {
            let next_open = inner[pos..].find("<Item>").map(|i| pos + i);
            let next_close = inner[pos..].find("</Item>").map(|i| pos + i);
            match (next_open, next_close) {
                (Some(o), Some(c)) if o < c => {
                    depth += 1;
                    pos = o + "<Item>".len();
                }
                (_, Some(c)) => {
                    depth -= 1;
                    pos = c + "</Item>".len();
                    if depth <= 0 {
                        item_end = Some(pos);
                        break;
                    }
                }
                _ => break,
            }
        }

        let Some(end_idx) = item_end else {
            break;
        };

        let block = &inner[item_start..end_idx];
        let input = extract_tag_value(block, "Input").unwrap_or_default();
        let source = extract_tag_value(block, "Source").unwrap_or_default();
        let key = if let Some(params_block) = extract_tag_value(block, "Parameters") {
            extract_tag_value(&params_block, "Item").unwrap_or_default()
        } else {
            String::new()
        };

        if !input.is_empty() {
            result.push(RawXmlMapping {
                input,
                source,
                key,
                raw_block: block.to_string(),
            });
        }

        cursor = end_idx;
    }

    result
}

fn format_xml_item(input: &str, source: &str, key: &str) -> String {
    format!(
        "    <Item>\r\n      <Input>{}</Input>\r\n      <Source>{}</Source>\r\n      <Parameters>\r\n        <Item>{}</Item>\r\n      </Parameters>\r\n    </Item>",
        input, source, key
    )
}

fn build_updated_user_xml(existing: Option<&str>, managed: &[&KeybindEntry]) -> String {
    let mut managed_map: HashMap<&str, &KeybindEntry> = HashMap::new();
    for entry in managed {
        managed_map.insert(entry.input_id.as_str(), *entry);
    }

    let mut written_inputs: HashSet<String> = HashSet::new();
    let mut blocks: Vec<String> = Vec::new();

    if let Some(content) = existing {
        for raw in parse_user_xml_mappings(content) {
            if let Some(entry) = managed_map.get(raw.input.as_str()) {
                if written_inputs.insert(raw.input.clone()) {
                    blocks.push(format_xml_item(&entry.input_id, &entry.source, &entry.key));
                }
            } else {
                // Preserve unrelated custom keybinds untouched
                let normalized = raw
                    .raw_block
                    .lines()
                    .map(|l| l.trim_end())
                    .collect::<Vec<_>>()
                    .join("\r\n");
                let indented = if normalized.starts_with("<Item>") {
                    format!("    {}", normalized)
                } else {
                    normalized
                };
                blocks.push(indented);
            }
        }
    }

    // Append managed entries not yet present in file
    for entry in managed {
        if written_inputs.insert(entry.input_id.clone()) {
            blocks.push(format_xml_item(&entry.input_id, &entry.source, &entry.key));
        }
    }

    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\r\n\r\n<rage__ControlInput__ControlSettings>\r\n  <Mappings>\r\n{}\r\n  </Mappings>\r\n</rage__ControlInput__ControlSettings>\r\n",
        blocks.join("\r\n")
    )
}

// ---- FiveM fivem.cfg (pma-voice rbind) Parsing & Updating ----

fn xml_to_fivem_cfg(source: &str, key: &str) -> (String, String) {
    if source.eq_ignore_ascii_case("IOMS_MOUSE_BUTTON") || source.eq_ignore_ascii_case("MOUSE_BUTTON") {
        return ("MOUSE_BUTTON".to_string(), key.to_uppercase());
    }
    let stripped = key
        .to_uppercase()
        .strip_prefix("KEY_")
        .unwrap_or(&key.to_uppercase())
        .to_string();
    let mapped = match stripped.as_str() {
        "PAGEUP" => "PRIOR".to_string(),
        other => other.to_string(),
    };
    ("KEYBOARD".to_string(), mapped)
}

fn fivem_cfg_to_xml(source: &str, key: &str) -> (String, String) {
    let src_up = source.trim().to_uppercase();
    let key_up = key.trim().to_uppercase();
    if src_up == "MOUSE_BUTTON" || src_up == "IOMS_MOUSE_BUTTON" {
        return ("IOMS_MOUSE_BUTTON".to_string(), key_up);
    }
    let normalized_key = match key_up.as_str() {
        "PRIOR" => "KEY_PAGEUP".to_string(),
        k if k.starts_with("KEY_") => k.to_string(),
        k => format!("KEY_{}", k),
    };
    ("IOMS_KEYBOARD".to_string(), normalized_key)
}

fn parse_fivem_cfg_rbinds(content: &str) -> HashMap<String, (String, String)> {
    // Maps command (e.g. "cycleproximity", "+radiotalk") -> (IOMS_SOURCE, XML_KEY)
    let mut map = HashMap::new();
    for line in content.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with("rbind ") {
            continue;
        }
        // Format: rbind <resource> <DEVICE> <KEY> "<command>"
        let Some(first_quote) = trimmed.find('"') else {
            continue;
        };
        let Some(last_quote) = trimmed.rfind('"') else {
            continue;
        };
        if last_quote <= first_quote {
            continue;
        }
        let command = trimmed[first_quote + 1..last_quote].trim().to_string();
        let prefix = trimmed[..first_quote].trim();
        let parts: Vec<&str> = prefix.split_whitespace().collect();
        if parts.len() >= 4 {
            let resource = parts[1];
            let device = parts[2];
            let key = parts[3];
            let converted = fivem_cfg_to_xml(device, key);
            // Prefer pma-voice if multiple entries exist for the same command
            if resource.eq_ignore_ascii_case("pma-voice") || !map.contains_key(&command) {
                map.insert(command, converted);
            }
        }
    }
    map
}

fn build_updated_fivem_cfg(existing: Option<&str>, cfg_entries: &[&KeybindEntry]) -> String {
    let mut target_commands: HashMap<&str, (String, String)> = HashMap::new();
    for entry in cfg_entries {
        target_commands.insert(
            entry.input_id.as_str(),
            xml_to_fivem_cfg(&entry.source, &entry.key),
        );
    }

    let mut seen_commands: HashSet<String> = HashSet::new();
    let mut out_lines: Vec<String> = Vec::new();

    if let Some(content) = existing {
        for line in content.lines() {
            let trimmed = line.trim();
            let mut replaced = false;
            if trimmed.starts_with("rbind ") {
                if let (Some(q1), Some(q2)) = (trimmed.find('"'), trimmed.rfind('"')) {
                    if q2 > q1 {
                        let cmd = trimmed[q1 + 1..q2].trim();
                        if let Some((dev, key)) = target_commands.get(cmd) {
                            let prefix = trimmed[..q1].trim();
                            let parts: Vec<&str> = prefix.split_whitespace().collect();
                            let resource = if parts.len() >= 2 { parts[1] } else { "pma-voice" };
                            out_lines.push(format!("rbind {} {} {} \"{}\"", resource, dev, key, cmd));
                            seen_commands.insert(cmd.to_string());
                            replaced = true;
                        }
                    }
                }
            }
            if !replaced {
                out_lines.push(line.to_string());
            }
        }
    }

    for entry in cfg_entries {
        if !seen_commands.contains(&entry.input_id) {
            let (dev, key) = xml_to_fivem_cfg(&entry.source, &entry.key);
            out_lines.push(format!(
                "rbind pma-voice {} {} \"{}\"",
                dev, key, entry.input_id
            ));
        }
    }

    let mut joined = out_lines.join("\r\n");
    if !joined.ends_with("\r\n") {
        joined.push_str("\r\n");
    }
    joined
}

fn backup_once(src: &Path, backup_name: &str) {
    if !src.exists() {
        return;
    }
    let Some(dir) = keybinds_backup_dir() else {
        return;
    };
    let _ = fs::create_dir_all(&dir);
    let dst = dir.join(backup_name);
    if !dst.exists() {
        let _ = fs::copy(src, &dst);
    }
}

// ---- Public API ----

pub fn get_fivem_keybinds_status() -> FivemKeybindsStatus {
    let fivem_xml = fivem_user_xml_path();
    let cfg_path = fivem_cfg_path();
    let gta_xmls = discover_gta_profile_xml_paths();

    let mut entries = default_ronaldo_entries();

    // Load XML mappings from FiveM user.xml first, falling back to any existing GTA V user.xml
    let mut xml_map: HashMap<String, (String, String)> = HashMap::new();
    let xml_source_to_read = if fivem_xml.exists() {
        Some(fivem_xml.clone())
    } else {
        gta_xmls.iter().find(|p| p.exists()).cloned()
    };

    if let Some(ref xml_path) = xml_source_to_read {
        if let Ok(content) = fs::read_to_string(xml_path) {
            for raw in parse_user_xml_mappings(&content) {
                if !raw.source.is_empty() && !raw.key.is_empty() {
                    xml_map.insert(raw.input, (raw.source, raw.key));
                }
            }
        }
    }

    // Load fivem.cfg rbind mappings
    let cfg_map = if cfg_path.exists() {
        fs::read_to_string(&cfg_path)
            .map(|c| parse_fivem_cfg_rbinds(&c))
            .unwrap_or_default()
    } else {
        HashMap::new()
    };

    for entry in &mut entries {
        if entry.target == "user_xml" {
            if let Some((src, key)) = xml_map.get(&entry.input_id) {
                entry.source = src.clone();
                entry.key = key.clone();
            }
        } else if entry.target == "fivem_cfg" {
            if let Some((src, key)) = cfg_map.get(&entry.input_id) {
                entry.source = src.clone();
                entry.key = key.clone();
            }
        }
    }

    let backup_available = keybinds_backup_dir()
        .map(|d| d.join("fivem_user.xml.bak").exists() || d.join("fivem.cfg.bak").exists())
        .unwrap_or(false);

    FivemKeybindsStatus {
        fivem_user_xml_path: fivem_xml.to_string_lossy().to_string(),
        fivem_user_xml_exists: fivem_xml.exists(),
        fivem_cfg_path: cfg_path.to_string_lossy().to_string(),
        fivem_cfg_exists: cfg_path.exists(),
        gta_profile_xml_paths: gta_xmls
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect(),
        backup_available,
        entries,
    }
}

pub fn save_fivem_keybinds(app: &AppHandle, entries: &[KeybindEntry]) -> TaskResult {
    let fivem_xml = fivem_user_xml_path();
    let cfg_path = fivem_cfg_path();
    let gta_xmls = discover_gta_profile_xml_paths();

    let xml_entries: Vec<&KeybindEntry> = entries
        .iter()
        .filter(|e| e.target == "user_xml")
        .collect();
    let cfg_entries: Vec<&KeybindEntry> = entries
        .iter()
        .filter(|e| e.target == "fivem_cfg")
        .collect();

    let mut written_files: Vec<String> = Vec::new();
    let mut errors: Vec<String> = Vec::new();

    // 1. Update FiveM Saved Games user.xml (always create directory so it works post-format)
    if let Some(parent) = fivem_xml.parent() {
        let _ = fs::create_dir_all(parent);
    }
    backup_once(&fivem_xml, "fivem_user.xml.bak");
    let existing_fivem_xml = fs::read_to_string(&fivem_xml).ok();
    let new_fivem_xml = build_updated_user_xml(existing_fivem_xml.as_deref(), &xml_entries);
    match fs::write(&fivem_xml, new_fivem_xml.as_bytes()) {
        Ok(_) => {
            let p = fivem_xml.to_string_lossy().to_string();
            emit_log(app, "success", "FiveM Keybinds", &format!("Salvo FiveM user.xml: {}", p));
            written_files.push(p);
        }
        Err(e) => {
            let msg = format!("Erro ao gravar {}: {}", fivem_xml.display(), e);
            emit_log(app, "error", "FiveM Keybinds", &msg);
            errors.push(msg);
        }
    }

    // 2. Sync to every detected GTA V / GTAV Enhanced profile user.xml
    for (idx, gta_xml) in gta_xmls.iter().enumerate() {
        if let Some(parent) = gta_xml.parent() {
            let _ = fs::create_dir_all(parent);
        }
        backup_once(gta_xml, &format!("gta_profile_{}_user.xml.bak", idx));
        let existing_gta = fs::read_to_string(gta_xml).ok();
        let new_gta = build_updated_user_xml(existing_gta.as_deref(), &xml_entries);
        match fs::write(gta_xml, new_gta.as_bytes()) {
            Ok(_) => {
                let p = gta_xml.to_string_lossy().to_string();
                emit_log(app, "info", "FiveM Keybinds", &format!("Sincronizado GTA V user.xml: {}", p));
                written_files.push(p);
            }
            Err(e) => {
                let msg = format!("Erro ao gravar {}: {}", gta_xml.display(), e);
                emit_log(app, "warn", "FiveM Keybinds", &msg);
                errors.push(msg);
            }
        }
    }

    // 3. Update %APPDATA%\CitizenFX\fivem.cfg (pma-voice proximity & radio binds)
    if let Some(parent) = cfg_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    backup_once(&cfg_path, "fivem.cfg.bak");
    let existing_cfg = fs::read_to_string(&cfg_path).ok();
    let new_cfg = build_updated_fivem_cfg(existing_cfg.as_deref(), &cfg_entries);
    match fs::write(&cfg_path, new_cfg.as_bytes()) {
        Ok(_) => {
            let p = cfg_path.to_string_lossy().to_string();
            emit_log(
                app,
                "success",
                "FiveM Keybinds",
                &format!("Salvo FiveM fivem.cfg (voz/rádio): {}", p),
            );
            written_files.push(p);
        }
        Err(e) => {
            let msg = format!("Erro ao gravar {}: {}", cfg_path.display(), e);
            emit_log(app, "error", "FiveM Keybinds", &msg);
            errors.push(msg);
        }
    }

    if !errors.is_empty() && written_files.is_empty() {
        return TaskResult {
            ok: false,
            message: errors.join(" | "),
            detail: None,
        };
    }

    TaskResult {
        ok: true,
        message: format!(
            "Teclas aplicadas com sucesso em {} arquivo(s) (FiveM + GTA V). Reinicie o jogo se estiver aberto.",
            written_files.len()
        ),
        detail: Some(written_files.join("\n")),
    }
}

pub fn restore_fivem_keybinds_backup(app: &AppHandle) -> TaskResult {
    let Some(dir) = keybinds_backup_dir() else {
        return TaskResult {
            ok: false,
            message: "Diretório de backup não encontrado.".to_string(),
            detail: None,
        };
    };

    let mut restored = 0usize;
    let fivem_bak = dir.join("fivem_user.xml.bak");
    if fivem_bak.exists() {
        let dst = fivem_user_xml_path();
        if let Some(p) = dst.parent() {
            let _ = fs::create_dir_all(p);
        }
        if fs::copy(&fivem_bak, &dst).is_ok() {
            restored += 1;
        }
    }

    let cfg_bak = dir.join("fivem.cfg.bak");
    if cfg_bak.exists() {
        let dst = fivem_cfg_path();
        if let Some(p) = dst.parent() {
            let _ = fs::create_dir_all(p);
        }
        if fs::copy(&cfg_bak, &dst).is_ok() {
            restored += 1;
        }
    }

    let gta_xmls = discover_gta_profile_xml_paths();
    for (idx, gta_xml) in gta_xmls.iter().enumerate() {
        let bak = dir.join(format!("gta_profile_{}_user.xml.bak", idx));
        if bak.exists() && fs::copy(&bak, gta_xml).is_ok() {
            restored += 1;
        }
    }

    if restored == 0 {
        return TaskResult {
            ok: false,
            message: "Nenhum backup de teclas disponível ainda.".to_string(),
            detail: None,
        };
    }

    emit_log(
        app,
        "success",
        "FiveM Keybinds",
        &format!("Backup restaurado em {} arquivo(s).", restored),
    );
    TaskResult {
        ok: true,
        message: format!("Backup original restaurado ({} arquivo(s)).", restored),
        detail: None,
    }
}
