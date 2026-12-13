use crate::models::{
    AppItem, CustomFileTask, FivemGraphicsStatus, GameModAction, PortablePaths, TaskLogEvent,
    TaskResult, WingetUpgradeItem,
};
use chrono::Local;
use futures_util::StreamExt;
use reqwest::header::USER_AGENT;
use serde_json::Value;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use tauri::{AppHandle, Emitter};

const CREATE_NO_WINDOW: u32 = 0x08000000;
const FIVEM_PRESET_ULTRA_XML: &str = include_str!("../assets/fivem/modo_lindo.xml");
const FIVEM_PRESET_LOW_XML: &str = include_str!("../assets/fivem/modo_batata.xml");

pub fn emit_log(app: &AppHandle, level: &str, source: &str, message: impl Into<String>) {
    let payload = TaskLogEvent {
        timestamp: Local::now().format("%H:%M:%S").to_string(),
        level: level.to_string(),
        source: source.to_string(),
        message: message.into(),
    };
    let _ = app.emit("task-log", payload);
}

/// Resolves portable directories right next to the .exe (creates ForgePC_Data automatically).
/// Falls back to %APPDATA%\ForgePC if running from a read-only folder (e.g. Program Files).
pub fn get_portable_paths() -> Result<PortablePaths, String> {
    let exe_path = std::env::current_exe().map_err(|e| format!("Erro ao localizar .exe: {}", e))?;
    let exe_dir = exe_path
        .parent()
        .ok_or_else(|| "Diretório do executável inválido".to_string())?
        .to_path_buf();

    let candidate_data = exe_dir.join("ForgePC_Data");
    let mut is_portable = true;

    let data_dir = if fs::create_dir_all(&candidate_data).is_ok() {
        // Test writability
        let probe = candidate_data.join(".write_test");
        if fs::write(&probe, b"ok").is_ok() {
            let _ = fs::remove_file(&probe);
            candidate_data
        } else {
            is_portable = false;
            let fallback = dirs::config_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join("ForgePC");
            fs::create_dir_all(&fallback)
                .map_err(|e| format!("Erro ao criar pasta de dados: {}", e))?;
            fallback
        }
    } else {
        is_portable = false;
        let fallback = dirs::config_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("ForgePC");
        fs::create_dir_all(&fallback)
            .map_err(|e| format!("Erro ao criar pasta de dados: {}", e))?;
        fallback
    };

    let downloads_dir = data_dir.join("downloads");
    let backups_dir = data_dir.join("backups");
    let _ = fs::create_dir_all(&downloads_dir);
    let _ = fs::create_dir_all(&backups_dir);

    let profile_path = data_dir.join("profile.json");

    Ok(PortablePaths {
        exe_dir: exe_dir.to_string_lossy().to_string(),
        data_dir: data_dir.to_string_lossy().to_string(),
        downloads_dir: downloads_dir.to_string_lossy().to_string(),
        backups_dir: backups_dir.to_string_lossy().to_string(),
        profile_path: profile_path.to_string_lossy().to_string(),
        is_portable_next_to_exe: is_portable,
    })
}

/// Expands common Windows environment variables like %USERPROFILE%, %APPDATA%, %DOCUMENTS%, etc.
pub fn expand_windows_path(input: &str) -> PathBuf {
    let mut s = input.trim().to_string();
    let replacements: Vec<(&str, Option<PathBuf>)> = vec![
        ("%USERPROFILE%", dirs::home_dir()),
        ("%APPDATA%", dirs::config_dir()),
        ("%LOCALAPPDATA%", dirs::data_local_dir()),
        ("%DOCUMENTS%", dirs::document_dir()),
        ("%DESKTOP%", dirs::desktop_dir()),
        ("%DOWNLOADS%", dirs::download_dir()),
    ];

    for (token, val) in replacements {
        if let Some(p) = val {
            if s.to_uppercase().contains(token) {
                let p_str = p.to_string_lossy();
                // Case-insensitive replace
                let upper = s.to_uppercase();
                if let Some(idx) = upper.find(token) {
                    s.replace_range(idx..idx + token.len(), &p_str);
                }
            }
        }
    }

    for env_key in ["PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMDATA", "SYSTEMROOT", "TEMP"] {
        let token = format!("%{}%", env_key);
        if let Ok(val) = std::env::var(env_key) {
            let upper = s.to_uppercase();
            if let Some(idx) = upper.find(&token) {
                s.replace_range(idx..idx + token.len(), &val);
            }
        }
    }

    PathBuf::from(s)
}

pub fn relaunch_as_admin() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_str = exe.to_string_lossy().replace('\'', "''");
    Command::new("powershell")
        .args([
            "-NoProfile",
            "-WindowStyle",
            "Hidden",
            "-Command",
            &format!("Start-Process -FilePath '{}' -Verb RunAs", exe_str),
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Falha ao solicitar elevação UAC: {}", e))?;
    Ok(())
}

pub fn open_path_in_explorer(raw_path: &str, create_if_missing: bool) -> Result<String, String> {
    let path = expand_windows_path(raw_path);
    if create_if_missing && !path.exists() {
        fs::create_dir_all(&path)
            .map_err(|e| format!("Não foi possível criar a pasta {}: {}", path.display(), e))?;
    }

    let target = if path.exists() {
        path
    } else {
        // Walk up until an existing parent is found
        let mut cur = path.clone();
        while !cur.exists() {
            if let Some(p) = cur.parent() {
                cur = p.to_path_buf();
            } else {
                break;
            }
        }
        cur
    };

    Command::new("explorer.exe")
        .arg(&target)
        .spawn()
        .map_err(|e| format!("Falha ao abrir Explorer: {}", e))?;

    Ok(target.to_string_lossy().to_string())
}

pub fn run_streaming_command_detailed(
    app: &AppHandle,
    source: &str,
    program: &str,
    args: &[&str],
) -> Result<(i32, String), String> {
    emit_log(app, "info", source, format!("> {} {}", program, args.join(" ")));

    let mut child = Command::new(program)
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Erro ao iniciar {}: {}", program, e))?;

    let mut collected = String::new();

    if let Some(stdout) = child.stdout.take() {
        let reader = BufReader::new(stdout);
        for line in reader.lines().map_while(Result::ok) {
            let trimmed = line.trim();
            if !trimmed.is_empty() && !trimmed.chars().all(|c| "-\\|/█▓▒░ ".contains(c)) {
                emit_log(app, "info", source, trimmed);
                if collected.len() < 12_000 {
                    collected.push_str(trimmed);
                    collected.push('\n');
                }
            }
        }
    }

    if let Some(stderr) = child.stderr.take() {
        let reader = BufReader::new(stderr);
        for line in reader.lines().map_while(Result::ok) {
            let trimmed = line.trim();
            if !trimmed.is_empty() {
                emit_log(app, "warn", source, trimmed);
                if collected.len() < 12_000 {
                    collected.push_str(trimmed);
                    collected.push('\n');
                }
            }
        }
    }

    let status = child.wait().map_err(|e| e.to_string())?;
    let code = status.code().unwrap_or(if status.success() { 0 } else { -1 });
    Ok((code, collected))
}

pub fn run_streaming_command(
    app: &AppHandle,
    source: &str,
    program: &str,
    args: &[&str],
) -> Result<bool, String> {
    let (code, _) = run_streaming_command_detailed(app, source, program, args)?;
    Ok(code == 0)
}

fn sanitize_folder_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                ' '
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        "App".to_string()
    } else {
        trimmed.to_string()
    }
}

fn is_winget_already_installed(code: i32) -> bool {
    // 0x8A15002B (UPDATE_NOT_APPLICABLE) | 0x8A15002C (PACKAGE_ALREADY_INSTALLED)
    matches!(code, -1978335189 | -1978335188)
}

fn is_winget_reboot_required(code: i32) -> bool {
    // 0x8A150061 (INSTALL_REBOOT_REQUIRED_FOR_INSTALL)
    code == -1978335135
}

fn is_winget_location_unsupported(code: i32, output: &str) -> bool {
    // 0x8A150039 / 0x8A150047 or winget message about --location not supported
    if matches!(code, -1978335175 | -1978335161) {
        return true;
    }
    let lower = output.to_lowercase();
    lower.contains("--location")
        || lower.contains("location is not supported")
        || lower.contains("custom location")
        || lower.contains("localização personalizada")
        || lower.contains("localizacao personalizada")
        || lower.contains("não oferece suporte")
        || lower.contains("nao oferece suporte")
        || lower.contains("does not support")
}

fn build_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("ForgePC/1.0 (+https://github.com/forgepc)")
        .build()
        .map_err(|e| format!("Erro ao criar cliente HTTP: {}", e))
}

fn matches_pattern(filename: &str, pattern: &str) -> bool {
    let f = filename.to_lowercase();
    let p = pattern.trim().to_lowercase();
    if p.is_empty() || p == "*" {
        return true;
    }
    // Support simple comma-separated or wildcard patterns like "*win64*.zip"
    for part in p.split('*').filter(|s| !s.is_empty()) {
        if !f.contains(part) {
            return false;
        }
    }
    true
}

/// Resolves the latest GitHub Release asset download URL + filename + version tag
pub async fn resolve_github_latest(
    repo: &str,
    asset_pattern: Option<&str>,
) -> Result<(String, String, String), String> {
    let client = build_http_client()?;
    let api_url = format!("https://api.github.com/repos/{}/releases/latest", repo.trim());
    let resp = client
        .get(&api_url)
        .header(USER_AGENT, "ForgePC/1.0")
        .send()
        .await
        .map_err(|e| format!("Erro de rede ao consultar GitHub ({}): {}", repo, e))?;

    if !resp.status().is_success() {
        return Err(format!(
            "GitHub retornou HTTP {} para '{}'. Verifique se o repositório existe e tem Releases.",
            resp.status(),
            repo
        ));
    }

    let json: Value = resp
        .json()
        .await
        .map_err(|e| format!("Erro ao interpretar JSON do GitHub: {}", e))?;

    let tag = json["tag_name"].as_str().unwrap_or("latest").to_string();
    let assets = json["assets"]
        .as_array()
        .ok_or_else(|| "Nenhum asset encontrado na última release do GitHub.".to_string())?;

    let pattern = asset_pattern.unwrap_or("");
    for asset in assets {
        let name = asset["name"].as_str().unwrap_or("");
        let dl = asset["browser_download_url"].as_str().unwrap_or("");
        if !dl.is_empty() && matches_pattern(name, pattern) {
            return Ok((dl.to_string(), name.to_string(), tag));
        }
    }

    // Fallback to first zip/exe asset if pattern missed
    for asset in assets {
        let name = asset["name"].as_str().unwrap_or("");
        let dl = asset["browser_download_url"].as_str().unwrap_or("");
        let lower = name.to_lowercase();
        if !dl.is_empty() && (lower.ends_with(".zip") || lower.ends_with(".exe") || lower.ends_with(".msi")) {
            return Ok((dl.to_string(), name.to_string(), tag));
        }
    }

    Err(format!(
        "Nenhum arquivo compatível com '{}' encontrado na release {} de {}.",
        pattern, tag, repo
    ))
}

pub async fn download_file(
    app: &AppHandle,
    source: &str,
    url: &str,
    dest_path: &Path,
) -> Result<PathBuf, String> {
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    emit_log(app, "info", source, format!("Baixando: {}", url));
    let client = build_http_client()?;
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Falha ao baixar {}: {}", url, e))?;

    if !resp.status().is_success() {
        return Err(format!("Download falhou com HTTP {}", resp.status()));
    }

    let total = resp.content_length().unwrap_or(0);
    let mut file = File::create(dest_path)
        .map_err(|e| format!("Erro ao criar arquivo {}: {}", dest_path.display(), e))?;
    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_pct: u64 = 0;

    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("Erro durante download: {}", e))?;
        file.write_all(&bytes).map_err(|e| e.to_string())?;
        downloaded += bytes.len() as u64;
        if total > 0 {
            let pct = (downloaded * 100) / total;
            if pct >= last_pct + 20 || pct == 100 {
                last_pct = pct;
                emit_log(
                    app,
                    "info",
                    source,
                    format!(
                        "Progresso: {}% ({:.1} MB / {:.1} MB)",
                        pct,
                        downloaded as f64 / 1_048_576.0,
                        total as f64 / 1_048_576.0
                    ),
                );
            }
        }
    }

    emit_log(
        app,
        "success",
        source,
        format!("Salvo em: {}", dest_path.display()),
    );
    Ok(dest_path.to_path_buf())
}

pub fn extract_zip_to(app: &AppHandle, source: &str, zip_path: &Path, target_dir: &Path) -> Result<usize, String> {
    fs::create_dir_all(target_dir)
        .map_err(|e| format!("Erro ao criar pasta destino {}: {}", target_dir.display(), e))?;

    let file = File::open(zip_path).map_err(|e| format!("Erro ao abrir ZIP: {}", e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("ZIP inválido: {}", e))?;
    let mut count = 0usize;

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(enclosed) = entry.enclosed_name() else {
            continue;
        };
        let out_path = target_dir.join(enclosed);
        if entry.is_dir() {
            fs::create_dir_all(&out_path).map_err(|e| e.to_string())?;
        } else {
            if let Some(p) = out_path.parent() {
                fs::create_dir_all(p).map_err(|e| e.to_string())?;
            }
            let mut outfile = File::create(&out_path).map_err(|e| e.to_string())?;
            std::io::copy(&mut entry, &mut outfile).map_err(|e| e.to_string())?;
            count += 1;
        }
    }

    emit_log(
        app,
        "success",
        source,
        format!("Extraídos {} arquivos para {}", count, target_dir.display()),
    );
    Ok(count)
}

pub async fn install_app_item(
    app: &AppHandle,
    item: &AppItem,
    install_root: Option<&str>,
) -> TaskResult {
    let source = &item.name;
    let paths = match get_portable_paths() {
        Ok(p) => p,
        Err(e) => return TaskResult { ok: false, message: e, detail: None },
    };

    let custom_root = install_root
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(expand_windows_path);

    match item.source_type.as_str() {
        "winget" => {
            let Some(id) = item.winget_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
                return TaskResult {
                    ok: false,
                    message: "Winget ID não informado.".into(),
                    detail: None,
                };
            };

            let base_args: Vec<&str> = vec![
                "install",
                "--id",
                id,
                "--exact",
                "--source",
                "winget",
                "--accept-package-agreements",
                "--accept-source-agreements",
                "--silent",
            ];

            let mut used_custom_dir: Option<String> = None;
            let res = if let Some(ref root) = custom_root {
                let target_dir = root.join(sanitize_folder_name(&item.name));
                let target_str = target_dir.to_string_lossy().to_string();
                emit_log(
                    app,
                    "info",
                    source,
                    format!("Instalando versão mais recente via winget ({}) em {}...", id, target_str),
                );
                let mut custom_args = base_args.clone();
                custom_args.push("--location");
                custom_args.push(&target_str);

                match run_streaming_command_detailed(app, source, "winget", &custom_args) {
                    Ok((code, out))
                        if code != 0
                            && !is_winget_already_installed(code)
                            && !is_winget_reboot_required(code)
                            && is_winget_location_unsupported(code, &out) =>
                    {
                        emit_log(
                            app,
                            "warn",
                            source,
                            format!(
                                "{} não suporta pasta personalizada (--location). Instalando na pasta padrão do Windows...",
                                item.name
                            ),
                        );
                        run_streaming_command_detailed(app, source, "winget", &base_args)
                    }
                    other => {
                        used_custom_dir = Some(target_str);
                        other
                    }
                }
            } else {
                emit_log(
                    app,
                    "info",
                    source,
                    format!("Instalando versão mais recente via winget ({}) na pasta padrão...", id),
                );
                run_streaming_command_detailed(app, source, "winget", &base_args)
            };

            match res {
                Ok((0, _)) => {
                    let msg = if let Some(ref dir) = used_custom_dir {
                        format!("{} instalado com sucesso em {}!", item.name, dir)
                    } else {
                        format!("{} instalado com sucesso!", item.name)
                    };
                    emit_log(app, "success", source, &msg);
                    TaskResult {
                        ok: true,
                        message: msg,
                        detail: Some(used_custom_dir.unwrap_or_else(|| id.to_string())),
                    }
                }
                Ok((code, _)) if is_winget_already_installed(code) => {
                    let msg = format!("{} já está instalado na versão mais recente.", item.name);
                    emit_log(app, "success", source, &msg);
                    TaskResult {
                        ok: true,
                        message: msg,
                        detail: Some(id.to_string()),
                    }
                }
                Ok((code, _)) if is_winget_reboot_required(code) => {
                    let msg = format!("{} instalado! Reinicie o PC para concluir.", item.name);
                    emit_log(app, "warn", source, &msg);
                    TaskResult {
                        ok: true,
                        message: msg,
                        detail: Some(id.to_string()),
                    }
                }
                Ok((code, _)) => {
                    let msg = format!(
                        "Falha ao instalar {} via winget (código {}). Veja os detalhes no Console ao Vivo.",
                        item.name, code
                    );
                    emit_log(app, "error", source, &msg);
                    TaskResult {
                        ok: false,
                        message: msg,
                        detail: Some(format!("winget_exit={}", code)),
                    }
                }
                Err(e) => {
                    emit_log(app, "error", source, &e);
                    TaskResult { ok: false, message: e, detail: None }
                }
            }
        }
        "github" => {
            let Some(repo) = item.github_repo.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
                return TaskResult { ok: false, message: "Repositório GitHub não informado.".into(), detail: None };
            };
            emit_log(app, "info", source, format!("Consultando último release de {}...", repo));
            match resolve_github_latest(repo, item.asset_pattern.as_deref()).await {
                Ok((url, filename, tag)) => {
                    emit_log(app, "info", source, format!("Versão mais recente encontrada: {} ({})", tag, filename));
                    let dest = PathBuf::from(&paths.downloads_dir).join(&filename);
                    if let Err(e) = download_file(app, source, &url, &dest).await {
                        emit_log(app, "error", source, &e);
                        return TaskResult { ok: false, message: e, detail: None };
                    }
                    let dl_size = fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
                    if dl_size == 0 {
                        let msg = format!("Arquivo baixado de {} veio vazio (0 bytes).", item.name);
                        emit_log(app, "error", source, &msg);
                        return TaskResult { ok: false, message: msg, detail: None };
                    }
                    let lower = filename.to_lowercase();
                    if lower.ends_with(".zip") {
                        let out_dir = item
                            .target_dir
                            .as_deref()
                            .filter(|s| !s.trim().is_empty())
                            .map(expand_windows_path)
                            .or_else(|| custom_root.as_ref().map(|r| r.join(sanitize_folder_name(&item.name))))
                            .unwrap_or_else(|| PathBuf::from(&paths.downloads_dir).join(&item.id));
                        match extract_zip_to(app, source, &dest, &out_dir) {
                            Ok(n) => TaskResult {
                                ok: true,
                                message: format!("{} {} baixado e extraído ({} arquivos)!", item.name, tag, n),
                                detail: Some(out_dir.to_string_lossy().to_string()),
                            },
                            Err(e) => TaskResult { ok: false, message: e, detail: None },
                        }
                    } else if lower.ends_with(".exe") || lower.ends_with(".msi") {
                        emit_log(app, "info", source, format!("Abrindo instalador {}...", filename));
                        match Command::new("cmd")
                            .args(["/C", "start", "", &dest.to_string_lossy()])
                            .creation_flags(CREATE_NO_WINDOW)
                            .spawn()
                        {
                            Ok(_) => TaskResult {
                                ok: true,
                                message: format!("{} {} baixado e instalador iniciado!", item.name, tag),
                                detail: Some(dest.to_string_lossy().to_string()),
                            },
                            Err(e) => TaskResult {
                                ok: false,
                                message: format!("Arquivo baixado, mas erro ao iniciar instalador: {}", e),
                                detail: Some(dest.to_string_lossy().to_string()),
                            },
                        }
                    } else {
                        TaskResult {
                            ok: true,
                            message: format!("{} {} baixado com sucesso!", item.name, tag),
                            detail: Some(dest.to_string_lossy().to_string()),
                        }
                    }
                }
                Err(e) => {
                    emit_log(app, "error", source, &e);
                    TaskResult { ok: false, message: e, detail: None }
                }
            }
        }
        "direct" => {
            let Some(url) = item.direct_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
                return TaskResult { ok: false, message: "URL direta não informada.".into(), detail: None };
            };
            let fname = url
                .split('/')
                .last()
                .filter(|s| !s.is_empty() && s.contains('.'))
                .unwrap_or("installer.exe")
                .split('?')
                .next()
                .unwrap_or("installer.exe");
            let dest = PathBuf::from(&paths.downloads_dir).join(fname);
            if let Err(e) = download_file(app, source, url, &dest).await {
                emit_log(app, "error", source, &e);
                return TaskResult { ok: false, message: e, detail: None };
            }
            let dl_size = fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
            if dl_size == 0 {
                let msg = format!("Arquivo baixado de {} veio vazio (0 bytes).", item.name);
                emit_log(app, "error", source, &msg);
                return TaskResult { ok: false, message: msg, detail: None };
            }
            if fname.to_lowercase().ends_with(".zip") {
                let out_dir = item
                    .target_dir
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .map(expand_windows_path)
                    .or_else(|| custom_root.as_ref().map(|r| r.join(sanitize_folder_name(&item.name))))
                    .unwrap_or_else(|| PathBuf::from(&paths.downloads_dir).join(&item.id));
                match extract_zip_to(app, source, &dest, &out_dir) {
                    Ok(n) => TaskResult {
                        ok: true,
                        message: format!("{} extraído ({} arquivos)!", item.name, n),
                        detail: Some(out_dir.to_string_lossy().to_string()),
                    },
                    Err(e) => TaskResult { ok: false, message: e, detail: None },
                }
            } else {
                match Command::new("cmd")
                    .args(["/C", "start", "", &dest.to_string_lossy()])
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn()
                {
                    Ok(_) => TaskResult {
                        ok: true,
                        message: format!("{} baixado e iniciado!", item.name),
                        detail: Some(dest.to_string_lossy().to_string()),
                    },
                    Err(e) => TaskResult {
                        ok: false,
                        message: format!("Arquivo baixado, mas erro ao iniciar instalador: {}", e),
                        detail: Some(dest.to_string_lossy().to_string()),
                    },
                }
            }
        }
        other => TaskResult {
            ok: false,
            message: format!("Tipo de fonte desconhecido: {}", other),
            detail: None,
        },
    }
}

fn resolve_game_target(base_game_dir: &str, relative_or_abs: &str) -> PathBuf {
    let trimmed = relative_or_abs.trim();
    if trimmed.is_empty() || trimmed == "." {
        return expand_windows_path(base_game_dir);
    }
    if trimmed.contains('%') || trimmed.contains(':') || trimmed.starts_with("\\\\") {
        expand_windows_path(trimmed)
    } else {
        expand_windows_path(base_game_dir).join(trimmed)
    }
}

pub async fn apply_game_mod_action(
    app: &AppHandle,
    game_name: &str,
    base_game_dir: &str,
    action: &GameModAction,
) -> TaskResult {
    let source = format!("{} · {}", game_name, action.name);
    let paths = match get_portable_paths() {
        Ok(p) => p,
        Err(e) => return TaskResult { ok: false, message: e, detail: None },
    };

    let target_dir = resolve_game_target(base_game_dir, &action.relative_target_path);

    match action.action_type.as_str() {
        "write_file" => {
            let file_name = action.file_name.as_deref().unwrap_or("config.cfg");
            let content = action.file_content.as_deref().unwrap_or("");
            if let Err(e) = fs::create_dir_all(&target_dir) {
                emit_log(app, "error", &source, format!("Erro ao criar pasta: {}", e));
                return TaskResult { ok: false, message: e.to_string(), detail: None };
            }
            let full_path = target_dir.join(file_name);
            match fs::write(&full_path, content) {
                Ok(_) => {
                    emit_log(app, "success", &source, format!("Arquivo gravado em {}", full_path.display()));
                    TaskResult {
                        ok: true,
                        message: format!("Arquivo '{}' criado em {}", file_name, target_dir.display()),
                        detail: Some(full_path.to_string_lossy().to_string()),
                    }
                }
                Err(e) => {
                    emit_log(app, "error", &source, format!("Erro ao gravar arquivo: {}", e));
                    TaskResult { ok: false, message: e.to_string(), detail: None }
                }
            }
        }
        "github_zip" | "github_file" => {
            let Some(repo) = action.github_repo.as_deref() else {
                return TaskResult { ok: false, message: "Repositório GitHub não informado.".into(), detail: None };
            };
            emit_log(app, "info", &source, format!("Buscando versão mais recente em {}...", repo));
            match resolve_github_latest(repo, action.asset_pattern.as_deref()).await {
                Ok((url, filename, tag)) => {
                    emit_log(app, "info", &source, format!("Release encontrada: {} ({})", tag, filename));
                    let dl_path = PathBuf::from(&paths.downloads_dir).join(&filename);
                    if let Err(e) = download_file(app, &source, &url, &dl_path).await {
                        emit_log(app, "error", &source, &e);
                        return TaskResult { ok: false, message: e, detail: None };
                    }
                    if action.action_type == "github_zip" || filename.to_lowercase().ends_with(".zip") {
                        match extract_zip_to(app, &source, &dl_path, &target_dir) {
                            Ok(n) => TaskResult {
                                ok: true,
                                message: format!("{} ({}) extraído em {} ({} arquivos)", action.name, tag, target_dir.display(), n),
                                detail: Some(target_dir.to_string_lossy().to_string()),
                            },
                            Err(e) => TaskResult { ok: false, message: e, detail: None },
                        }
                    } else {
                        let _ = fs::create_dir_all(&target_dir);
                        let final_name = action.file_name.as_deref().filter(|s| !s.is_empty()).unwrap_or(&filename);
                        let dest_file = target_dir.join(final_name);
                        match fs::copy(&dl_path, &dest_file) {
                            Ok(_) => {
                                emit_log(app, "success", &source, format!("Copiado para {}", dest_file.display()));
                                TaskResult {
                                    ok: true,
                                    message: format!("{} ({}) instalado em {}", action.name, tag, dest_file.display()),
                                    detail: Some(dest_file.to_string_lossy().to_string()),
                                }
                            }
                            Err(e) => TaskResult { ok: false, message: e.to_string(), detail: None },
                        }
                    }
                }
                Err(e) => {
                    emit_log(app, "error", &source, &e);
                    TaskResult { ok: false, message: e, detail: None }
                }
            }
        }
        "direct_zip" | "direct_file" => {
            let Some(url) = action.url.as_deref() else {
                return TaskResult { ok: false, message: "URL não informada.".into(), detail: None };
            };
            let fallback_name = url
                .split('/')
                .last()
                .filter(|s| !s.is_empty())
                .unwrap_or("mod_download.bin")
                .split('?')
                .next()
                .unwrap_or("mod_download.bin");
            let final_name = action.file_name.as_deref().filter(|s| !s.is_empty()).unwrap_or(fallback_name);
            let dl_path = PathBuf::from(&paths.downloads_dir).join(final_name);
            if let Err(e) = download_file(app, &source, url, &dl_path).await {
                emit_log(app, "error", &source, &e);
                return TaskResult { ok: false, message: e, detail: None };
            }
            if action.action_type == "direct_zip" || final_name.to_lowercase().ends_with(".zip") {
                match extract_zip_to(app, &source, &dl_path, &target_dir) {
                    Ok(n) => TaskResult {
                        ok: true,
                        message: format!("{} extraído em {} ({} arquivos)", action.name, target_dir.display(), n),
                        detail: Some(target_dir.to_string_lossy().to_string()),
                    },
                    Err(e) => TaskResult { ok: false, message: e, detail: None },
                }
            } else {
                let _ = fs::create_dir_all(&target_dir);
                let dest_file = target_dir.join(final_name);
                match fs::copy(&dl_path, &dest_file) {
                    Ok(_) => {
                        emit_log(app, "success", &source, format!("Salvo em {}", dest_file.display()));
                        TaskResult {
                            ok: true,
                            message: format!("{} copiado para {}", action.name, dest_file.display()),
                            detail: Some(dest_file.to_string_lossy().to_string()),
                        }
                    }
                    Err(e) => TaskResult { ok: false, message: e.to_string(), detail: None },
                }
            }
        }
        other => TaskResult {
            ok: false,
            message: format!("Tipo de ação desconhecido: {}", other),
            detail: None,
        },
    }
}

pub async fn apply_custom_file_task(app: &AppHandle, task: &CustomFileTask) -> TaskResult {
    let mod_adapter = GameModAction {
        id: task.id.clone(),
        name: task.name.clone(),
        description: task.description.clone(),
        action_type: task.action_type.clone(),
        github_repo: task.github_repo.clone(),
        asset_pattern: task.asset_pattern.clone(),
        url: task.url.clone(),
        relative_target_path: task.target_dir.clone(),
        file_content: task.file_content.clone(),
        file_name: task.file_name.clone(),
    };
    apply_game_mod_action(app, &task.category, &task.target_dir, &mod_adapter).await
}

pub fn check_installed_winget_ids() -> Result<Vec<String>, String> {
    let output = Command::new("winget")
        .args(["list", "--accept-source-agreements"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Falha ao executar winget list: {}", e))?;

    let text = String::from_utf8_lossy(&output.stdout);
    let mut ids = Vec::new();

    for line in text.lines() {
        for token in line.split_whitespace() {
            if token.contains('.')
                && token.len() >= 5
                && token.chars().next().map(|c| c.is_ascii_alphanumeric()).unwrap_or(false)
                && !token.starts_with("http")
                && !token.chars().all(|c| c.is_ascii_digit() || c == '.')
            {
                ids.push(token.to_lowercase());
            }
        }
    }

    // Also check real installed Uninstall Registry DisplayNames + local paths so apps installed
    // outside winget (Brave, Discord, Vencord, Node.js, XAMPP, Stremio, Roblox Studio, VALORANT,
    // OpenIV, NVIDIA App/Broadcast, HyperX NGENUITY, TikTok LIVE) are detected accurately!
    let reg_script = r#"
$paths = @(
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
Get-ItemProperty $paths -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName } |
  Select-Object -ExpandProperty DisplayName -Unique
"#;
    if let Ok(reg_out) = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", reg_script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        let reg_text = String::from_utf8_lossy(&reg_out.stdout).to_lowercase();
        let reg_checks: &[(&str, &str)] = &[
            ("brave", "brave.brave"),
            ("discord", "discord.discord"),
            ("node.js", "openjs.nodejs.lts"),
            ("xampp", "apachefriends.xampp.8.2"),
            ("roblox studio", "roblox.robloxstudio"),
            ("stremio", "stremio.stremio"),
            ("github desktop", "github.githubdesktop"),
            ("valorant", "valorant-riot"),
            ("riot client", "valorant-riot"),
            ("openiv", "openiv"),
            ("nvidia app", "nvidia-app"),
            ("nvidia broadcast", "nvidia-broadcast"),
            ("hyperx ngenuity", "hyperx-ngenuity"),
            ("a hub", "rapoo-ahub"),
            ("rapoo", "rapoo-ahub"),
            ("tiktok live studio", "tiktok-live"),
        ];
        for (needle, app_key) in reg_checks {
            if reg_text.contains(needle) {
                ids.push((*app_key).to_string());
            }
        }
    }

    // Direct filesystem checks for portable/injected apps like Vencord, Discord, Node, XAMPP
    if let Some(roaming) = dirs::config_dir() {
        if roaming.join("Vencord").join("dist").join("patcher.js").exists()
            || roaming.join("Vencord").join("settings").join("settings.json").exists()
        {
            ids.push("vendicated.vencord".into());
        }
    }
    if let Some(local) = dirs::data_local_dir() {
        if local.join("Discord").join("Update.exe").exists() {
            ids.push("discord.discord".into());
        }
        if local.join("FiveM").join("FiveM.exe").exists() {
            ids.push("cfx.re.fivem".into());
        }
        if local.join("Programs").join("antigravity").exists() {
            ids.push("google.antigravity".into());
        }
    }
    if Path::new(r"C:\Program Files\nodejs\node.exe").exists() {
        ids.push("openjs.nodejs.lts".into());
    }
    if Path::new(r"C:\xampp\xampp-control.exe").exists() {
        ids.push("apachefriends.xampp.8.2".into());
    }
    if Path::new(r"C:\Program Files\A HUB").exists() {
        ids.push("rapoo-ahub".into());
    }

    ids.sort();
    ids.dedup();
    Ok(ids)
}

pub fn check_winget_upgrades() -> Result<Vec<WingetUpgradeItem>, String> {
    let output = Command::new("winget")
        .args(["upgrade", "--accept-source-agreements"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Falha ao executar winget upgrade: {}", e))?;

    let text = String::from_utf8_lossy(&output.stdout);
    let lines: Vec<&str> = text.lines().collect();

    // Find separator line consisting of dashes (-----)
    let Some(sep_idx) = lines.iter().position(|l| {
        let t = l.trim();
        t.len() > 20 && t.chars().all(|c| c == '-')
    }) else {
        return Ok(Vec::new());
    };

    let mut items = Vec::new();
    for line in &lines[sep_idx + 1..] {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("The following")
            || trimmed.starts_with("Os seguintes")
            || trimmed.contains("upgrades available")
            || trimmed.contains("atualizações disponíveis")
            || trimmed.contains("atualização disponível")
            || trimmed.contains("upgrade available")
        {
            continue;
        }
        // Split by 2+ consecutive spaces for reliable column parsing across locales
        let cols: Vec<&str> = trimmed
            .split("  ")
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .collect();

        if cols.len() >= 4 {
            let name = cols[0].to_string();
            let id = cols[1].to_string();
            let current_version = cols[2].to_string();
            let available_version = cols[3].to_string();
            let source = cols.get(4).copied().unwrap_or("winget").to_string();

            if id.contains('.') || id.len() >= 4 {
                items.push(WingetUpgradeItem {
                    name,
                    id,
                    current_version,
                    available_version,
                    source,
                });
            }
        }
    }

    Ok(items)
}

pub fn upgrade_winget_package(app: &AppHandle, id: Option<&str>) -> TaskResult {
    let source = id.unwrap_or("Atualizador Geral");
    let args: Vec<&str> = match id {
        Some(pkg_id) => vec![
            "upgrade",
            "--id",
            pkg_id,
            "--exact",
            "--accept-package-agreements",
            "--accept-source-agreements",
            "--silent",
        ],
        None => vec![
            "upgrade",
            "--all",
            "--accept-package-agreements",
            "--accept-source-agreements",
            "--silent",
        ],
    };

    match run_streaming_command_detailed(app, source, "winget", &args) {
        Ok((0, _)) => {
            emit_log(app, "success", source, "Atualização concluída com sucesso!");
            TaskResult {
                ok: true,
                message: "Atualização concluída!".into(),
                detail: id.map(|s| s.to_string()),
            }
        }
        Ok((code, _)) if is_winget_already_installed(code) => {
            emit_log(app, "success", source, "Aplicativo já está na versão mais recente.");
            TaskResult {
                ok: true,
                message: "Já está na versão mais recente!".into(),
                detail: id.map(|s| s.to_string()),
            }
        }
        Ok((code, _)) if is_winget_reboot_required(code) => {
            emit_log(app, "warn", source, "Atualização instalada - reinicie o PC para concluir.");
            TaskResult {
                ok: true,
                message: "Atualizado! Reinicie o PC para concluir.".into(),
                detail: id.map(|s| s.to_string()),
            }
        }
        Ok((code, out)) => {
            let lower = out.to_lowercase();
            let partial_ok = id.is_none()
                && (lower.contains("successfully installed") || lower.contains("instalado com êxito"));
            if partial_ok {
                emit_log(
                    app,
                    "warn",
                    source,
                    format!("Atualização geral concluída com avisos (código {}). Alguns apps podem exigir fechamento.", code),
                );
                TaskResult {
                    ok: true,
                    message: "Atualização concluída com avisos (veja o Console para apps ignorados).".into(),
                    detail: Some(format!("winget_exit={}", code)),
                }
            } else {
                let msg = format!(
                    "Falha na atualização via winget (código {}). Feche o aplicativo se estiver aberto e tente novamente.",
                    code
                );
                emit_log(app, "error", source, &msg);
                TaskResult {
                    ok: false,
                    message: msg,
                    detail: Some(format!("winget_exit={}", code)),
                }
            }
        }
        Err(e) => {
            emit_log(app, "error", source, &e);
            TaskResult { ok: false, message: e, detail: None }
        }
    }
}

pub fn list_installed_ai_skills() -> Vec<String> {
    let mut found = Vec::new();
    let Some(home) = dirs::home_dir() else {
        return found;
    };
    let roots = [
        home.join(".agents").join("skills"),
        home.join(".claude").join("skills"),
        home.join(".gemini").join("skills"),
        home.join(".codex").join("skills"),
        home.join(".cursor").join("skills"),
    ];
    for root in roots {
        if let Ok(entries) = fs::read_dir(&root) {
            for entry in entries.flatten() {
                if entry.path().is_dir() {
                    if let Some(name) = entry.file_name().to_str() {
                        found.push(name.to_lowercase());
                    }
                }
            }
        }
    }
    found.sort();
    found.dedup();
    found
}

pub fn install_ai_skill_repo(app: &AppHandle, skill_name: &str, repo: &str) -> TaskResult {
    let source = format!("Skill · {}", skill_name);
    let clean_repo = repo.trim();
    if clean_repo.is_empty() {
        return TaskResult {
            ok: false,
            message: "Repositório da skill não informado.".into(),
            detail: None,
        };
    }

    emit_log(
        app,
        "info",
        &source,
        format!("Instalando skill {} via npx skills add {} -g -y...", skill_name, clean_repo),
    );

    let cmd = format!("npx -y skills add {} -g -y", clean_repo);
    match run_streaming_command_detailed(app, &source, "cmd", &["/C", &cmd]) {
        Ok((0, _)) => {
            let msg = format!("Skill '{}' instalada globalmente com sucesso!", skill_name);
            emit_log(app, "success", &source, &msg);
            TaskResult {
                ok: true,
                message: msg,
                detail: Some(clean_repo.to_string()),
            }
        }
        Ok((code, _)) => {
            let msg = format!(
                "Falha ao instalar '{}' via npx (código {}). Verifique se o Node.js está instalado e veja o Console.",
                skill_name, code
            );
            emit_log(app, "error", &source, &msg);
            TaskResult {
                ok: false,
                message: msg,
                detail: Some(format!("exit={}", code)),
            }
        }
        Err(e) => {
            emit_log(app, "error", &source, &e);
            TaskResult {
                ok: false,
                message: format!("Erro ao executar npx (instale o Node.js LTS primeiro): {}", e),
                detail: None,
            }
        }
    }
}

pub fn create_restore_point(app: &AppHandle) -> TaskResult {
    let source = "Ponto de Restauração";
    emit_log(app, "info", source, "Criando Ponto de Restauração do Windows (requer Admin)...");
    let script = r#"
Enable-ComputerRestore -Drive "$env:SystemDrive\" -ErrorAction SilentlyContinue
Checkpoint-Computer -Description "ForgePC Backup" -RestorePointType "MODIFY_SETTINGS"
"#;
    match run_streaming_command(
        app,
        source,
        "powershell",
        &["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
    ) {
        Ok(true) => {
            emit_log(app, "success", source, "Ponto de Restauração 'ForgePC Backup' criado!");
            TaskResult {
                ok: true,
                message: "Ponto de Restauração criado com sucesso!".into(),
                detail: None,
            }
        }
        Ok(false) => {
            emit_log(app, "warn", source, "Não foi possível criar agora (verifique se está como Administrador ou se já criou um ponto recentemente).");
            TaskResult {
                ok: false,
                message: "Falha ao criar ponto de restauração: execute o ForgePC como Administrador.".into(),
                detail: None,
            }
        }
        Err(e) => TaskResult { ok: false, message: e, detail: None },
    }
}

pub fn apply_windows_tweak(app: &AppHandle, tweak_id: &str, revert: bool) -> TaskResult {
    let source = format!("Otimização · {}", tweak_id);
    let script_opt: Option<&str> = match (tweak_id, revert) {
        ("show-extensions", false) => Some(r#"Set-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced" -Name "HideFileExt" -Value 0; Write-Output "Extensões de arquivo ativadas.""#),
        ("show-extensions", true) => Some(r#"Set-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced" -Name "HideFileExt" -Value 1; Write-Output "Extensões de arquivo ocultadas.""#),

        ("show-hidden", false) => Some(r#"Set-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced" -Name "Hidden" -Value 1; Write-Output "Arquivos ocultos visíveis.""#),
        ("show-hidden", true) => Some(r#"Set-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced" -Name "Hidden" -Value 2; Write-Output "Arquivos ocultos escondidos.""#),

        ("dark-mode", false) => Some(r#"Set-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" -Name "AppsUseLightTheme" -Value 0; Set-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" -Name "SystemUsesLightTheme" -Value 0; Write-Output "Modo Escuro aplicado.""#),
        ("dark-mode", true) => Some(r#"Set-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" -Name "AppsUseLightTheme" -Value 1; Set-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" -Name "SystemUsesLightTheme" -Value 1; Write-Output "Modo Claro restaurado.""#),

        ("taskbar-left", false) => Some(r#"Set-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced" -Name "TaskbarAl" -Value 0; Write-Output "Barra de tarefas alinhada à esquerda.""#),
        ("taskbar-left", true) => Some(r#"Set-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced" -Name "TaskbarAl" -Value 1; Write-Output "Barra de tarefas centralizada.""#),

        ("mouse-accel-off", false) => Some(r#"Set-ItemProperty -Path "HKCU:\Control Panel\Mouse" -Name "MouseSpeed" -Value "0"; Set-ItemProperty -Path "HKCU:\Control Panel\Mouse" -Name "MouseThreshold1" -Value "0"; Set-ItemProperty -Path "HKCU:\Control Panel\Mouse" -Name "MouseThreshold2" -Value "0"; Write-Output "Aceleração do mouse desativada (raw input).""#),
        ("mouse-accel-off", true) => Some(r#"Set-ItemProperty -Path "HKCU:\Control Panel\Mouse" -Name "MouseSpeed" -Value "1"; Set-ItemProperty -Path "HKCU:\Control Panel\Mouse" -Name "MouseThreshold1" -Value "6"; Set-ItemProperty -Path "HKCU:\Control Panel\Mouse" -Name "MouseThreshold2" -Value "10"; Write-Output "Aceleração padrão do mouse restaurada.""#),

        ("ultimate-power", false) => Some(r#"powercfg -duplicatescheme e9a42b02-d5df-448d-aa00-03f14749eb61 2>$null; powercfg -setactive 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c 2>$null; Write-Output "Plano de energia de Alto Desempenho ativado.""#),
        ("ultimate-power", true) => Some(r#"powercfg -setactive 381b4222-f694-41f0-9685-ff5bb260df2e; Write-Output "Plano de energia Equilibrado restaurado.""#),

        ("game-mode", false) => Some(r#"New-Item -Path "HKCU:\Software\Microsoft\GameBar" -Force | Out-Null; Set-ItemProperty -Path "HKCU:\Software\Microsoft\GameBar" -Name "AllowAutoGameMode" -Value 1; Set-ItemProperty -Path "HKCU:\Software\Microsoft\GameBar" -Name "AutoGameModeEnabled" -Value 1; Write-Output "Windows Game Mode ativado.""#),
        ("game-mode", true) => Some(r#"Set-ItemProperty -Path "HKCU:\Software\Microsoft\GameBar" -Name "AutoGameModeEnabled" -Value 0; Write-Output "Windows Game Mode desativado.""#),

        ("disable-bing-search", false) => Some(r#"New-Item -Path "HKCU:\Software\Policies\Microsoft\Windows\Explorer" -Force | Out-Null; Set-ItemProperty -Path "HKCU:\Software\Policies\Microsoft\Windows\Explorer" -Name "DisableSearchBoxSuggestions" -Value 1; Write-Output "Busca Bing/Web no Menu Iniciar desativada.""#),
        ("disable-bing-search", true) => Some(r#"Remove-ItemProperty -Path "HKCU:\Software\Policies\Microsoft\Windows\Explorer" -Name "DisableSearchBoxSuggestions" -ErrorAction SilentlyContinue; Write-Output "Sugestões de busca restauradas.""#),

        ("disable-telemetry", false) => Some(r#"New-Item -Path "HKLM:\SOFTWARE\Policies\Microsoft\Windows\DataCollection" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\SOFTWARE\Policies\Microsoft\Windows\DataCollection" -Name "AllowTelemetry" -Value 0; Set-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager" -Name "SubscribedContent-338389Enabled" -Value 0 -ErrorAction SilentlyContinue; Write-Output "Telemetria e anúncios reduzidos.""#),
        ("disable-telemetry", true) => Some(r#"Remove-ItemProperty -Path "HKLM:\SOFTWARE\Policies\Microsoft\Windows\DataCollection" -Name "AllowTelemetry" -ErrorAction SilentlyContinue; Write-Output "Telemetria restaurada ao padrão.""#),

        ("disable-hibernation", false) => Some(r#"powercfg -h off; Write-Output "Hibernação desativada (espaço liberado no SSD).""#),
        ("disable-hibernation", true) => Some(r#"powercfg -h on; Write-Output "Hibernação reativada.""#),

        ("debloat-apps", false) => Some(r#"
$bloat = @('Microsoft.BingNews','Microsoft.BingWeather','Microsoft.MicrosoftSolitaireCollection','Clipchamp.Clipchamp','Microsoft.WindowsFeedbackHub','Microsoft.YourPhone','Microsoft.549981C3F5F10','Microsoft.GetHelp','Microsoft.Getstarted')
foreach ($b in $bloat) {
    Get-AppxPackage -Name $b -ErrorAction SilentlyContinue | Remove-AppxPackage -ErrorAction SilentlyContinue
}
Write-Output "Apps pré-instalados desnecessários removidos."
"#),
        ("debloat-apps", true) => Some(r#"Write-Output "Apps removidos podem ser reinstalados pela Microsoft Store quando desejar.""#),

        ("dns-cloudflare", false) => Some(r#"
Get-NetAdapter | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
    Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ServerAddresses ("1.1.1.1","1.0.0.1") -ErrorAction SilentlyContinue
}
Write-Output "DNS Cloudflare (1.1.1.1 / 1.0.0.1) aplicado nos adaptadores ativos."
"#),
        ("dns-cloudflare", true) => Some(r#"
Get-NetAdapter | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
    Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ResetServerAddresses -ErrorAction SilentlyContinue
}
Write-Output "DNS restaurado para Automático (DHCP)."
"#),

        _ => None,
    };

    let Some(script) = script_opt else {
        return TaskResult {
            ok: false,
            message: format!("Otimização '{}' não encontrada.", tweak_id),
            detail: None,
        };
    };

    match run_streaming_command(
        app,
        &source,
        "powershell",
        &["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
    ) {
        Ok(true) => {
            emit_log(app, "success", &source, if revert { "Ajuste revertido." } else { "Ajuste aplicado!" });
            TaskResult {
                ok: true,
                message: if revert { "Otimização revertida!" } else { "Otimização aplicada com sucesso!" }.into(),
                detail: None,
            }
        }
        Ok(false) => {
            emit_log(app, "warn", &source, "Comando terminou com erro (alguns ajustes exigem modo Administrador).");
            TaskResult {
                ok: false,
                message: "Falha ao aplicar: tente executar o ForgePC como Administrador.".into(),
                detail: None,
            }
        }
        Err(e) => TaskResult { ok: false, message: e, detail: None },
    }
}

fn find_citizenfx_dir() -> PathBuf {
    // 1. Primary standard path: %APPDATA%\CitizenFX (Roaming)
    if let Some(roaming) = dirs::config_dir() {
        let primary = roaming.join("CitizenFX");
        if primary.join("gta5_settings.xml").exists() || primary.exists() {
            return primary;
        }
    }
    // 2. Fallback: explicit %USERPROFILE%\AppData\Roaming\CitizenFX
    if let Some(home) = dirs::home_dir() {
        let fallback = home.join("AppData").join("Roaming").join("CitizenFX");
        if fallback.join("gta5_settings.xml").exists() || fallback.exists() {
            return fallback;
        }
    }
    // 3. Default target (will be created automatically on apply)
    dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("CitizenFX")
}

fn extract_video_card_description(xml: &str) -> Option<String> {
    let start_tag = "<VideoCardDescription>";
    let end_tag = "</VideoCardDescription>";
    let s = xml.find(start_tag)? + start_tag.len();
    let rest = &xml[s..];
    let e = rest.find(end_tag)?;
    let val = rest[..e].trim();
    if val.is_empty() {
        None
    } else {
        Some(val.to_string())
    }
}

fn inject_video_card_description(xml: &str, gpu_name: &str) -> String {
    let clean_gpu = gpu_name
        .trim()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let start_tag = "<VideoCardDescription>";
    let end_tag = "</VideoCardDescription>";
    if let Some(start_idx) = xml.find(start_tag) {
        let after_start = start_idx + start_tag.len();
        if let Some(rel_end) = xml[after_start..].find(end_tag) {
            let end_idx = after_start + rel_end;
            let mut out = String::with_capacity(xml.len() + 32);
            out.push_str(&xml[..after_start]);
            out.push_str(&clean_gpu);
            out.push_str(&xml[end_idx..]);
            return out;
        }
    }
    // If tag somehow missing, insert right before </Settings>
    if let Some(close_idx) = xml.rfind("</Settings>") {
        let mut out = String::with_capacity(xml.len() + 80);
        out.push_str(&xml[..close_idx]);
        out.push_str(&format!("  <VideoCardDescription>{}</VideoCardDescription>\r\n", clean_gpu));
        out.push_str(&xml[close_idx..]);
        return out;
    }
    xml.to_string()
}

fn detect_primary_gpu_fast() -> Option<String> {
    let output = Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "(Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch 'Microsoft Basic|Parsec|Virtual' } | Select-Object -First 1 -ExpandProperty Name)",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    let name = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if name.is_empty() {
        None
    } else {
        Some(name)
    }
}

pub fn get_fivem_graphics_status() -> FivemGraphicsStatus {
    let dir = find_citizenfx_dir();
    let settings_path = dir.join("gta5_settings.xml");
    let exists = settings_path.exists();

    let (active_preset, current_xml_gpu) = if exists {
        match fs::read_to_string(&settings_path) {
            Ok(content) => {
                let gpu = extract_video_card_description(&content);
                let is_ultra = content.contains("<SamplingMode value=\"5\"")
                    && content.contains("<PostFX value=\"3\"")
                    && content.contains("<ShadowQuality value=\"3\"");
                let is_low = content.contains("<SamplingMode value=\"0\"")
                    && content.contains("<PostFX value=\"0\"")
                    && content.contains("<ShadowQuality value=\"0\"");
                let preset = if is_ultra {
                    "ultra"
                } else if is_low {
                    "low"
                } else {
                    "custom"
                };
                (preset.to_string(), gpu)
            }
            Err(_) => ("custom".to_string(), None),
        }
    } else {
        ("missing".to_string(), None)
    };

    FivemGraphicsStatus {
        settings_path: settings_path.to_string_lossy().to_string(),
        citizenfx_dir: dir.to_string_lossy().to_string(),
        exists,
        active_preset,
        current_xml_gpu,
    }
}

pub fn apply_fivem_graphics_preset(
    app: &AppHandle,
    preset: &str,
    gpu_override: Option<&str>,
) -> TaskResult {
    let source = "FiveM · Gráfico";
    let (template, label) = match preset {
        "ultra" => (FIVEM_PRESET_ULTRA_XML, "2K ULTRA (Modo Bonito)"),
        "low" => (FIVEM_PRESET_LOW_XML, "FULL HD LOW (Modo Batata)"),
        other => {
            return TaskResult {
                ok: false,
                message: format!("Preset gráfico desconhecido: {}", other),
                detail: None,
            }
        }
    };

    let dir = find_citizenfx_dir();
    if let Err(e) = fs::create_dir_all(&dir) {
        let msg = format!("Erro ao criar pasta CitizenFX ({}): {}", dir.display(), e);
        emit_log(app, "error", source, &msg);
        return TaskResult { ok: false, message: msg, detail: None };
    }

    let settings_path = dir.join("gta5_settings.xml");

    // Auto-detect GPU (uses cached hardware GPU passed from UI, or detects directly via WMI)
    let detected_gpu = gpu_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(detect_primary_gpu_fast)
        .unwrap_or_else(|| "NVIDIA GeForce RTX 4060".to_string());

    let final_xml = inject_video_card_description(template, &detected_gpu);

    match fs::write(&settings_path, final_xml.as_bytes()) {
        Ok(_) => {
            emit_log(
                app,
                "success",
                source,
                format!(
                    "Preset '{}' aplicado em {} | VideoCardDescription = {}",
                    label,
                    settings_path.display(),
                    detected_gpu
                ),
            );
            TaskResult {
                ok: true,
                message: format!("FiveM alterado para {} (GPU: {})!", label, detected_gpu),
                detail: Some(settings_path.to_string_lossy().to_string()),
            }
        }
        Err(e) => {
            let msg = format!("Falha ao gravar {}: {}", settings_path.display(), e);
            emit_log(app, "error", source, &msg);
            TaskResult { ok: false, message: msg, detail: None }
        }
    }
}
