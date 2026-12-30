use crate::models::{KsGraphicStatus, TaskResult};
use crate::system_ops::{emit_log, expand_windows_path, get_portable_paths};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::AppHandle;
use zip::ZipArchive;

const PAYLOAD_MAGIC: &[u8; 8] = b"FGPCZIP1";
const SOUND_MOD_FILES: &[(&str, u64)] = &[
    ("RESIDENT.rpf", 128_155_136),
    ("WEAPONS_PLAYER.rpf", 6_203_904),
];

pub(crate) struct SubFile {
    file: File,
    start: u64,
    len: u64,
    pos: u64,
}

impl SubFile {
    fn new(mut file: File, start: u64, len: u64) -> io::Result<Self> {
        file.seek(SeekFrom::Start(start))?;
        Ok(Self {
            file,
            start,
            len,
            pos: 0,
        })
    }
}

impl Read for SubFile {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.pos >= self.len {
            return Ok(0);
        }
        let remaining = (self.len - self.pos) as usize;
        let to_read = buf.len().min(remaining);
        let n = self.file.read(&mut buf[..to_read])?;
        self.pos += n as u64;
        Ok(n)
    }
}

impl Seek for SubFile {
    fn seek(&mut self, style: SeekFrom) -> io::Result<u64> {
        let next: i128 = match style {
            SeekFrom::Start(o) => o as i128,
            SeekFrom::End(o) => (self.len as i128) + (o as i128),
            SeekFrom::Current(o) => (self.pos as i128) + (o as i128),
        };
        if next < 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "seek before start"));
        }
        let clamped = (next as u64).min(self.len);
        self.file.seek(SeekFrom::Start(self.start + clamped))?;
        self.pos = clamped;
        Ok(self.pos)
    }
}

const IKSI_MARKER_FILES: &[&str] = &["d3d11.dll", "enbseries.ini", "enbfeeder.asi"];
const IKSM_FILES: &[&str] = &[
    "8k_Water.rpf",
    "iKsCreaM.rpf",
    "iKsGraphicV3M.rpf",
    "iKsGraphicV3P.rpf",
    "iKsGraphicV3W.rpf",
    "KsGraphicV3.rpf",
    "KsGraphicV3mot.rpf",
    "KsGraphicV3nvolumetrics.rpf",
    "KsGraphicV3wa.rpf",
    "KsImprovement.rpf",
    "sculpture_revival.rpf",
];

pub(crate) fn normalize_fivem_app_dir(path: PathBuf) -> PathBuf {
    let lower = path.to_string_lossy().to_lowercase();
    if lower.ends_with("\\plugins")
        || lower.ends_with("\\mods")
        || lower.ends_with("\\data")
        || lower.ends_with("\\citizen")
    {
        if let Some(p) = path.parent() {
            return p.to_path_buf();
        }
    }
    if path.join("FiveM.app").exists() {
        return path.join("FiveM.app");
    }
    path
}

pub(crate) fn detect_fivem_app_dir(fivem_override: Option<&str>) -> (PathBuf, bool) {
    if let Some(ov) = fivem_override {
        let trimmed = ov.trim();
        if !trimmed.is_empty() {
            let p = normalize_fivem_app_dir(expand_windows_path(trimmed));
            let exists = p.exists();
            return (p, exists);
        }
    }

    let default_path = dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("FiveM")
        .join("FiveM.app");
    if default_path.exists() {
        return (default_path, true);
    }

    let extra_candidates = [
        r"C:\FiveM\FiveM.app",
        r"D:\FiveM\FiveM.app",
        r"E:\FiveM\FiveM.app",
        r"D:\Games\FiveM\FiveM.app",
        r"D:\Jogos\FiveM\FiveM.app",
    ];
    for c in extra_candidates {
        let p = PathBuf::from(c);
        if p.exists() {
            return (p, true);
        }
    }
    if let Some(desk) = dirs::desktop_dir() {
        let p = desk.join("FiveM").join("FiveM.app");
        if p.exists() {
            return (p, true);
        }
    }

    (default_path, false)
}

fn read_gta_path_from_steam_vdf() -> Option<PathBuf> {
    let mut steam_roots = vec![PathBuf::from(r"C:\Program Files (x86)\Steam")];
    // Also check SteamPath in HKCU registry
    if let Ok(out) = Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "(Get-ItemProperty 'HKCU:\\Software\\Valve\\Steam' -ErrorAction SilentlyContinue).SteamPath",
        ])
        .creation_flags(0x08000000)
        .output()
    {
        let p = String::from_utf8_lossy(&out.stdout).trim().replace('/', "\\");
        if !p.is_empty() {
            steam_roots.push(PathBuf::from(p));
        }
    }

    for root in steam_roots {
        for name in ["Grand Theft Auto V", "Grand Theft Auto V Enhanced"] {
            let direct = root.join("steamapps").join("common").join(name);
            if direct.join("GTA5.exe").exists() || direct.join("x64").join("audio").join("sfx").exists() {
                return Some(direct);
            }
        }
        let vdf = root.join("steamapps").join("libraryfolders.vdf");
        if let Ok(content) = fs::read_to_string(&vdf) {
            for line in content.lines() {
                let trimmed = line.trim();
                if trimmed.starts_with("\"path\"") {
                    let parts: Vec<&str> = trimmed.split('"').collect();
                    if parts.len() >= 4 {
                        let lib_path = PathBuf::from(parts[3].replace("\\\\", "\\"));
                        for name in ["Grand Theft Auto V", "Grand Theft Auto V Enhanced"] {
                            let cand = lib_path.join("steamapps").join("common").join(name);
                            if cand.join("GTA5.exe").exists()
                                || cand.join("x64").join("audio").join("sfx").exists()
                            {
                                return Some(cand);
                            }
                        }
                    }
                }
            }
        }
    }
    None
}

fn read_gta_path_from_epic_manifests() -> Option<PathBuf> {
    let prog_data = std::env::var("PROGRAMDATA").unwrap_or_else(|_| r"C:\ProgramData".to_string());

    // 1. LauncherInstalled.dat (JSON list of all Epic installed games)
    let dat_path = PathBuf::from(&prog_data)
        .join("Epic")
        .join("UnrealEngineLauncher")
        .join("LauncherInstalled.dat");
    if let Ok(raw) = fs::read_to_string(&dat_path) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(arr) = v["InstallationList"].as_array() {
                for item in arr {
                    let app_name = item["AppName"].as_str().unwrap_or("").to_lowercase();
                    let loc = item["InstallLocation"].as_str().unwrap_or("");
                    if (app_name.contains("9d2d0eb64d5c44529cece33fe2a46482")
                        || loc.to_lowercase().contains("gtav")
                        || loc.to_lowercase().contains("grand theft auto"))
                        && !loc.is_empty()
                    {
                        let p = PathBuf::from(loc);
                        if p.exists() {
                            return Some(p);
                        }
                    }
                }
            }
        }
    }

    // 2. Manifests\*.item files
    let manifests_dir = PathBuf::from(&prog_data)
        .join("Epic")
        .join("EpicGamesLauncher")
        .join("Data")
        .join("Manifests");
    if let Ok(entries) = fs::read_dir(&manifests_dir) {
        for e in entries.flatten() {
            let path = e.path();
            if path.extension().and_then(|s| s.to_str()) == Some("item") {
                if let Ok(raw) = fs::read_to_string(&path) {
                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                        let disp = v["DisplayName"].as_str().unwrap_or("").to_lowercase();
                        let loc = v["InstallLocation"].as_str().unwrap_or("");
                        if (disp.contains("grand theft auto") || disp.contains("gtav"))
                            && !loc.is_empty()
                        {
                            let p = PathBuf::from(loc);
                            if p.exists() {
                                return Some(p);
                            }
                        }
                    }
                }
            }
        }
    }
    None
}

fn read_gta_path_from_registry() -> Option<PathBuf> {
    let script = r#"
foreach ($k in @(
  'HKLM:\SOFTWARE\WOW6432Node\Rockstar Games\Grand Theft Auto V',
  'HKLM:\SOFTWARE\Rockstar Games\Grand Theft Auto V',
  'HKLM:\SOFTWARE\WOW6432Node\Rockstar Games\Grand Theft Auto V Enhanced',
  'HKLM:\SOFTWARE\WOW6432Node\Rockstar Games\GTAV'
)) {
  $p = (Get-ItemProperty -Path $k -ErrorAction SilentlyContinue).InstallFolder
  if ($p -and (Test-Path $p)) { Write-Output $p; break }
}
"#;
    let out = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .creation_flags(0x08000000)
        .output()
        .ok()?;
    let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if !raw.is_empty() {
        let p = PathBuf::from(raw);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

fn normalize_gta_root(path: PathBuf) -> PathBuf {
    // If user accidentally picked "...\x64\audio\sfx", walk back up to the GTA V root cleanly
    let lower = path.to_string_lossy().to_lowercase();
    if lower.ends_with("\\x64\\audio\\sfx") {
        if let Some(root) = path.parent().and_then(|p| p.parent()).and_then(|p| p.parent()) {
            return root.to_path_buf();
        }
    } else if lower.ends_with("\\x64\\audio") {
        if let Some(root) = path.parent().and_then(|p| p.parent()) {
            return root.to_path_buf();
        }
    } else if lower.ends_with("\\x64") {
        if let Some(root) = path.parent() {
            return root.to_path_buf();
        }
    }
    path
}

fn read_gta_path_from_citizenfx_ini(fivem_app: &Path) -> Option<PathBuf> {
    let ini_path = fivem_app.join("CitizenFX.ini");
    let content = fs::read_to_string(&ini_path).ok()?;
    for line in content.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed
            .strip_prefix("IVPath=")
            .or_else(|| trimmed.strip_prefix("ivpath="))
        {
            let p = PathBuf::from(rest.trim());
            if p.exists() {
                return Some(p);
            }
        }
    }
    None
}

fn detect_gta_dir(gta_override: Option<&str>, fivem_app: &Path) -> (PathBuf, bool) {
    if let Some(ov) = gta_override {
        let trimmed = ov.trim();
        if !trimmed.is_empty() {
            let p = normalize_gta_root(expand_windows_path(trimmed));
            let exists = p.exists();
            return (p, exists);
        }
    }

    if let Some(from_ini) = read_gta_path_from_citizenfx_ini(fivem_app) {
        return (from_ini, true);
    }
    if let Some(from_epic) = read_gta_path_from_epic_manifests() {
        return (from_epic, true);
    }
    if let Some(from_steam) = read_gta_path_from_steam_vdf() {
        return (from_steam, true);
    }
    if let Some(from_reg) = read_gta_path_from_registry() {
        return (from_reg, true);
    }

    let subpaths = [
        r"EpicGames\GTAV",
        r"Epic Games\GTAV",
        r"Program Files\Epic Games\GTAV",
        r"Program Files (x86)\Steam\steamapps\common\Grand Theft Auto V",
        r"SteamLibrary\steamapps\common\Grand Theft Auto V",
        r"Steam\steamapps\common\Grand Theft Auto V",
        r"Program Files\Rockstar Games\Grand Theft Auto V",
        r"Games\Grand Theft Auto V",
        r"Jogos\Grand Theft Auto V",
        r"Grand Theft Auto V",
        r"GTAV",
    ];

    for drive in ["C:", "D:", "E:", "F:", "G:"] {
        for sub in subpaths {
            let p = PathBuf::from(format!("{}\\{}", drive, sub));
            if p.join("GTA5.exe").exists()
                || p.join("GTA5_Enhanced.exe").exists()
                || p.join("x64").join("audio").join("sfx").exists()
            {
                return (p, true);
            }
        }
    }

    (PathBuf::from(r"D:\EpicGames\GTAV"), false)
}

pub(crate) fn open_embedded_payload_pub() -> Result<ZipArchive<SubFile>, String> {
    open_embedded_payload()
}

pub(crate) fn extract_prefix_to_dir_pub(
    app: &AppHandle,
    source: &str,
    archive: &mut ZipArchive<SubFile>,
    prefix: &str,
    target_dir: &Path,
    log_each_file: bool,
) -> Result<usize, String> {
    extract_prefix_to_dir(app, source, archive, prefix, target_dir, log_each_file)
}

/// Opens the FiveM mod pack ZIP from:
/// 1) Installed optional plugin (ForgePC_Data\plugins\fivem_pack.zip)
/// 2) Legacy embedded PE overlay (FGPCZIP1 trailer) if present
/// 3) Dev-mode workspace asset (only in target\debug)
fn open_embedded_payload() -> Result<ZipArchive<SubFile>, String> {
    // 1) Optional plugin installed in ForgePC_Data\plugins\fivem_pack.zip
    if let Ok(plugin_zip) = crate::plugins_manager::get_fivem_plugin_path() {
        if let Ok(file) = File::open(&plugin_zip) {
            if let Ok(len) = file.metadata().map(|m| m.len()) {
                if let Ok(sub) = SubFile::new(file, 0, len) {
                    if let Ok(archive) = ZipArchive::new(sub) {
                        if archive.len() > 0 {
                            return Ok(archive);
                        }
                    }
                }
            }
        }
    }

    if let Ok(exe_path) = std::env::current_exe() {
        // 2) Legacy embedded PE overlay (FGPCZIP1 trailer)
        if let Ok(mut file) = File::open(&exe_path) {
            if let Ok(file_len) = file.metadata().map(|m| m.len()) {
                if file_len > 24 && file.seek(SeekFrom::Start(file_len - 24)).is_ok() {
                    let mut trailer = [0u8; 24];
                    if file.read_exact(&mut trailer).is_ok() && &trailer[16..24] == PAYLOAD_MAGIC {
                        let start = u64::from_le_bytes(trailer[0..8].try_into().unwrap());
                        let len = u64::from_le_bytes(trailer[8..16].try_into().unwrap());
                        if start + len + 24 == file_len {
                            if let Ok(sub) = SubFile::new(file, start, len) {
                                if let Ok(archive) = ZipArchive::new(sub) {
                                    if archive.len() > 0 {
                                        return Ok(archive);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // 3) Dev build fallback only (target\debug)
        let exe_lower = exe_path.to_string_lossy().to_lowercase();
        if exe_lower.contains(r"\target\debug\") {
            if let Some(parent) = exe_path.parent() {
                let cand = parent.join(r"..\..\assets\fivem\ks_graphic_v3.zip");
                if let Ok(file) = File::open(&cand) {
                    if let Ok(len) = file.metadata().map(|m| m.len()) {
                        if let Ok(sub) = SubFile::new(file, 0, len) {
                            if let Ok(archive) = ZipArchive::new(sub) {
                                return Ok(archive);
                            }
                        }
                    }
                }
            }
        }
    }

    Err("Plugin FiveM não instalado. Baixe na aba Configurações > Plugins para usar os mods do FiveM.".into())
}

fn check_iksi_present(dir: &Path) -> bool {
    if !dir.exists() {
        return false;
    }
    IKSI_MARKER_FILES.iter().all(|f| dir.join(f).exists())
}

fn get_sound_backup_dir() -> Option<PathBuf> {
    let paths = get_portable_paths().ok()?;
    Some(PathBuf::from(paths.backups_dir).join("gtav_audio_sfx_original"))
}

fn check_sound_mod_installed(sfx_dir: &Path) -> bool {
    if !sfx_dir.exists() {
        return false;
    }
    SOUND_MOD_FILES.iter().all(|(fname, expected_len)| {
        sfx_dir
            .join(fname)
            .metadata()
            .map(|m| m.len() == *expected_len)
            .unwrap_or(false)
    })
}

fn check_sound_backup_exists() -> bool {
    let Some(bdir) = get_sound_backup_dir() else {
        return false;
    };
    SOUND_MOD_FILES.iter().all(|(fname, _)| bdir.join(fname).exists())
}

pub fn get_ks_graphic_status(
    gta_override: Option<&str>,
    fivem_override: Option<&str>,
) -> KsGraphicStatus {
    let (fivem_app, fivem_found) = detect_fivem_app_dir(fivem_override);
    let plugins_dir = fivem_app.join("plugins");
    let mods_dir = fivem_app.join("mods");
    let (gta_dir, gta_found) = detect_gta_dir(gta_override, &fivem_app);
    let gta_audio_sfx_dir = gta_dir.join("x64").join("audio").join("sfx");
    let gta_audio_sfx_found = gta_audio_sfx_dir.exists();

    let iksi_installed_fivem = check_iksi_present(&plugins_dir);
    let iksi_installed_gta = gta_found && check_iksi_present(&gta_dir);

    let iksm_installed_count = if mods_dir.exists() {
        IKSM_FILES
            .iter()
            .filter(|f| mods_dir.join(f).exists())
            .count()
    } else {
        0
    };

    let sound_mod_installed = check_sound_mod_installed(&gta_audio_sfx_dir);
    let sound_backup_available = check_sound_backup_exists();
    let payload_ready = open_embedded_payload().is_ok();

    KsGraphicStatus {
        payload_ready,
        fivem_found,
        gta_found,
        fivem_plugins_dir: plugins_dir.to_string_lossy().to_string(),
        fivem_mods_dir: mods_dir.to_string_lossy().to_string(),
        gta_dir: gta_dir.to_string_lossy().to_string(),
        gta_audio_sfx_dir: gta_audio_sfx_dir.to_string_lossy().to_string(),
        gta_audio_sfx_found,
        iksi_installed_fivem,
        iksi_installed_gta,
        iksm_installed_count,
        iksm_total_count: IKSM_FILES.len(),
        sound_mod_installed,
        sound_backup_available,
    }
}

fn extract_prefix_to_dir(
    app: &AppHandle,
    source: &str,
    archive: &mut ZipArchive<SubFile>,
    prefix: &str,
    target_dir: &Path,
    log_each_file: bool,
) -> Result<usize, String> {
    fs::create_dir_all(target_dir)
        .map_err(|e| format!("Erro ao criar pasta {}: {}", target_dir.display(), e))?;

    let mut extracted = 0usize;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().replace('\\', "/");
        let Some(rel) = name.strip_prefix(prefix) else {
            continue;
        };
        if rel.is_empty() || entry.is_dir() {
            continue;
        }
        // Prevent path traversal
        if rel.contains("..") {
            continue;
        }
        let out_path = target_dir.join(rel.replace('/', "\\"));
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        if log_each_file {
            emit_log(app, "info", source, format!("Extraindo {}...", rel));
        }
        let mut out_file = File::create(&out_path)
            .map_err(|e| format!("Erro ao gravar {} (feche o FiveM/GTA se estiver aberto): {}", out_path.display(), e))?;
        std::io::copy(&mut entry, &mut out_file).map_err(|e| e.to_string())?;
        extracted += 1;
    }
    Ok(extracted)
}

fn remove_prefix_from_dir(
    archive: &mut ZipArchive<SubFile>,
    prefix: &str,
    target_dir: &Path,
) -> usize {
    if !target_dir.exists() {
        return 0;
    }
    let mut removed = 0usize;
    let mut subdirs: HashSet<PathBuf> = HashSet::new();

    for i in 0..archive.len() {
        let Ok(entry) = archive.by_index(i) else {
            continue;
        };
        let name = entry.name().replace('\\', "/");
        let Some(rel) = name.strip_prefix(prefix) else {
            continue;
        };
        if rel.is_empty() || rel.contains("..") {
            continue;
        }
        let full = target_dir.join(rel.replace('/', "\\"));
        if full.is_file() && fs::remove_file(&full).is_ok() {
            removed += 1;
        }
        // Track top-level subdirectories created by this pack (e.g. "enbseries")
        if let Some(first_seg) = rel.split('/').next() {
            if rel.contains('/') {
                subdirs.insert(target_dir.join(first_seg));
            }
        }
    }

    // Clean empty pack subdirectories (like enbseries/)
    for dir in subdirs {
        if dir.exists() && dir.is_dir() {
            let _ = fs::remove_dir_all(&dir);
        }
    }
    removed
}

pub fn install_ks_iksi(
    app: &AppHandle,
    gta_override: Option<&str>,
    fivem_override: Option<&str>,
) -> TaskResult {
    let source = "Ks Graphic V3 | iKsI";
    let mut archive = match open_embedded_payload() {
        Ok(a) => a,
        Err(e) => {
            emit_log(app, "error", source, &e);
            return TaskResult { ok: false, message: e, detail: None };
        }
    };

    let (fivem_app, fivem_found) = detect_fivem_app_dir(fivem_override);
    if !fivem_found {
        let msg = "Pasta FiveM.app não encontrada automaticamente. Selecione a pasta onde o FiveM está instalado!".to_string();
        emit_log(app, "warn", source, &msg);
        return TaskResult { ok: false, message: msg, detail: Some("NEED_FIVEM_FOLDER".into()) };
    }
    let plugins_dir = fivem_app.join("plugins");
    let (gta_dir, gta_found) = detect_gta_dir(gta_override, &fivem_app);
    if !gta_found {
        let msg = "Pasta nativa do GTA V não encontrada automaticamente. Selecione a pasta do GTA V (onde fica o GTA5.exe)!".to_string();
        emit_log(app, "warn", source, &msg);
        return TaskResult { ok: false, message: msg, detail: Some("NEED_GTA_FOLDER".into()) };
    }

    emit_log(
        app,
        "info",
        source,
        format!("Instalando iKsI (ENB) em {}...", plugins_dir.display()),
    );
    let fivem_count = match extract_prefix_to_dir(app, source, &mut archive, "iKsI/", &plugins_dir, false) {
        Ok(n) => n,
        Err(e) => {
            emit_log(app, "error", source, &e);
            return TaskResult { ok: false, message: e, detail: None };
        }
    };
    emit_log(
        app,
        "success",
        source,
        format!("FiveM plugins: {} arquivos aplicados.", fivem_count),
    );

    if gta_found {
        emit_log(
            app,
            "info",
            source,
            format!("Instalando iKsI (ENB) na pasta nativa do GTA V: {}...", gta_dir.display()),
        );
        match extract_prefix_to_dir(app, source, &mut archive, "iKsI/", &gta_dir, false) {
            Ok(gta_count) => {
                let msg = format!(
                    "iKsI instalado com sucesso no FiveM/plugins ({} arq.) e no GTA V ({} arq.)!",
                    fivem_count, gta_count
                );
                emit_log(app, "success", source, &msg);
                TaskResult { ok: true, message: msg, detail: Some(gta_dir.to_string_lossy().to_string()) }
            }
            Err(e) => {
                emit_log(app, "error", source, &e);
                TaskResult { ok: false, message: e, detail: None }
            }
        }
    } else {
        let msg = format!(
            "iKsI instalado em FiveM/plugins ({} arq.). Pasta do GTA V não encontrada ({}) - selecione a pasta do GTA V se quiser aplicar lá também.",
            fivem_count,
            gta_dir.display()
        );
        emit_log(app, "warn", source, &msg);
        TaskResult { ok: true, message: msg, detail: None }
    }
}

pub fn remove_ks_iksi(
    app: &AppHandle,
    gta_override: Option<&str>,
    fivem_override: Option<&str>,
) -> TaskResult {
    let source = "Ks Graphic V3 | iKsI";
    let mut archive = match open_embedded_payload() {
        Ok(a) => a,
        Err(e) => return TaskResult { ok: false, message: e, detail: None },
    };

    let (fivem_app, _) = detect_fivem_app_dir(fivem_override);
    let plugins_dir = fivem_app.join("plugins");
    let (gta_dir, gta_found) = detect_gta_dir(gta_override, &fivem_app);

    let r1 = remove_prefix_from_dir(&mut archive, "iKsI/", &plugins_dir);
    let r2 = if gta_found {
        remove_prefix_from_dir(&mut archive, "iKsI/", &gta_dir)
    } else {
        0
    };

    let msg = format!(
        "iKsI removido: {} arquivos removidos de FiveM/plugins e {} do GTA V (arquivos originais preservados).",
        r1, r2
    );
    emit_log(app, "success", source, &msg);
    TaskResult { ok: true, message: msg, detail: None }
}

pub fn install_ks_iksm(app: &AppHandle, fivem_override: Option<&str>) -> TaskResult {
    let source = "Ks Graphic V3 | iKsM";
    let mut archive = match open_embedded_payload() {
        Ok(a) => a,
        Err(e) => {
            emit_log(app, "error", source, &e);
            return TaskResult { ok: false, message: e, detail: None };
        }
    };

    let (fivem_app, fivem_found) = detect_fivem_app_dir(fivem_override);
    if !fivem_found {
        let msg = "Pasta FiveM.app não encontrada automaticamente. Selecione a pasta do FiveM (que contém FiveM.app)!".to_string();
        emit_log(app, "warn", source, &msg);
        return TaskResult { ok: false, message: msg, detail: Some("NEED_FIVEM_FOLDER".into()) };
    }
    let mods_dir = fivem_app.join("mods");
    emit_log(
        app,
        "info",
        source,
        format!("Extraindo 11 mods .rpf (iKsM) para {}...", mods_dir.display()),
    );

    match extract_prefix_to_dir(app, source, &mut archive, "iKsM/", &mods_dir, true) {
        Ok(n) => {
            let msg = format!("Ks Graphic V3 (iKsM): {} mods .rpf aplicados em FiveM/mods!", n);
            emit_log(app, "success", source, &msg);
            TaskResult {
                ok: true,
                message: msg,
                detail: Some(mods_dir.to_string_lossy().to_string()),
            }
        }
        Err(e) => {
            emit_log(app, "error", source, &e);
            TaskResult { ok: false, message: e, detail: None }
        }
    }
}

pub fn remove_ks_iksm(app: &AppHandle, fivem_override: Option<&str>) -> TaskResult {
    let source = "Ks Graphic V3 | iKsM";
    let (fivem_app, _) = detect_fivem_app_dir(fivem_override);
    let mods_dir = fivem_app.join("mods");
    let mut removed = 0usize;

    for fname in IKSM_FILES {
        let p = mods_dir.join(fname);
        if p.exists() && fs::remove_file(&p).is_ok() {
            removed += 1;
        }
    }

    let msg = format!(
        "Ks Graphic V3 (iKsM): {} mods .rpf removidos de FiveM/mods.",
        removed
    );
    emit_log(app, "success", source, &msg);
    TaskResult { ok: true, message: msg, detail: None }
}

pub fn install_sound_mod(
    app: &AppHandle,
    gta_override: Option<&str>,
    fivem_override: Option<&str>,
) -> TaskResult {
    let source = "Mod de Som | Paintball";
    let mut archive = match open_embedded_payload() {
        Ok(a) => a,
        Err(e) => {
            emit_log(app, "error", source, &e);
            return TaskResult { ok: false, message: e, detail: None };
        }
    };

    let (fivem_app, _) = detect_fivem_app_dir(fivem_override);
    let (gta_dir, gta_found) = detect_gta_dir(gta_override, &fivem_app);
    let sfx_dir = gta_dir.join("x64").join("audio").join("sfx");

    if !gta_found || !sfx_dir.exists() {
        let msg = format!(
            "Pasta do GTA V (x64\\audio\\sfx) não encontrada automaticamente (procurado em {}). Selecione a pasta do GTA V!",
            sfx_dir.display()
        );
        emit_log(app, "warn", source, &msg);
        return TaskResult {
            ok: false,
            message: msg,
            detail: Some("NEED_GTA_FOLDER".into()),
        };
    }

    // Automatically back up original vanilla audio files once before overwriting
    if !check_sound_mod_installed(&sfx_dir) {
        if let Some(backup_dir) = get_sound_backup_dir() {
            if !check_sound_backup_exists() {
                if fs::create_dir_all(&backup_dir).is_ok() {
                    emit_log(
                        app,
                        "info",
                        source,
                        format!("Salvando backup do som original do GTA V em {}...", backup_dir.display()),
                    );
                    for (fname, _) in SOUND_MOD_FILES {
                        let orig = sfx_dir.join(fname);
                        let dst = backup_dir.join(fname);
                        if orig.exists() && !dst.exists() {
                            let _ = fs::copy(&orig, &dst);
                        }
                    }
                }
            }
        }
    }

    emit_log(
        app,
        "info",
        source,
        format!("Aplicando Pack Paintball (RESIDENT.rpf + WEAPONS_PLAYER.rpf) em {}...", sfx_dir.display()),
    );

    match extract_prefix_to_dir(app, source, &mut archive, "ModSom/", &sfx_dir, true) {
        Ok(n) => {
            let msg = format!(
                "Mod de Som Paintball aplicado ({} arquivos em {})!",
                n,
                sfx_dir.display()
            );
            emit_log(app, "success", source, &msg);
            TaskResult {
                ok: true,
                message: msg,
                detail: Some(sfx_dir.to_string_lossy().to_string()),
            }
        }
        Err(e) => {
            emit_log(app, "error", source, &e);
            TaskResult { ok: false, message: e, detail: None }
        }
    }
}

pub fn restore_original_sound(
    app: &AppHandle,
    gta_override: Option<&str>,
    fivem_override: Option<&str>,
) -> TaskResult {
    let source = "Mod de Som | Restaurar";
    let (fivem_app, _) = detect_fivem_app_dir(fivem_override);
    let (gta_dir, gta_found) = detect_gta_dir(gta_override, &fivem_app);
    let sfx_dir = gta_dir.join("x64").join("audio").join("sfx");

    if !gta_found || !sfx_dir.exists() {
        return TaskResult {
            ok: false,
            message: "Pasta x64\\audio\\sfx do GTA V não encontrada. Selecione a pasta do GTA V primeiro.".into(),
            detail: Some("NEED_GTA_FOLDER".into()),
        };
    }

    let Some(backup_dir) = get_sound_backup_dir() else {
        return TaskResult {
            ok: false,
            message: "Pasta de backup indisponível.".into(),
            detail: None,
        };
    };

    if !check_sound_backup_exists() {
        return TaskResult {
            ok: false,
            message: "Nenhum backup do som original encontrado ainda (o backup é criado automaticamente na 1a aplicação).".into(),
            detail: None,
        };
    }

    let mut restored = 0usize;
    for (fname, _) in SOUND_MOD_FILES {
        let src = backup_dir.join(fname);
        let dst = sfx_dir.join(fname);
        if src.exists() {
            if let Err(e) = fs::copy(&src, &dst) {
                let msg = format!("Erro ao restaurar {} (feche o FiveM/GTA V): {}", fname, e);
                emit_log(app, "error", source, &msg);
                return TaskResult { ok: false, message: msg, detail: None };
            }
            restored += 1;
        }
    }

    let msg = format!(
        "Som original do GTA V restaurado ({} arquivos em {})!",
        restored,
        sfx_dir.display()
    );
    emit_log(app, "success", source, &msg);
    TaskResult { ok: true, message: msg, detail: None }
}
