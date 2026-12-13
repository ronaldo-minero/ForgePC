use crate::models::{SelfUpdateInfo, SelfUpdateProgress, TaskResult};
use crate::system_ops::emit_log;
use futures_util::StreamExt;
use serde_json::Value;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const CREATE_NO_WINDOW: u32 = 0x08000000;
const GITHUB_OWNER: &str = "ronaldo-minero";
const GITHUB_REPO: &str = "ForgePC";
pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

fn parse_semver(raw: &str) -> (u32, u32, u32) {
    let cleaned = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let main_part = cleaned.split('-').next().unwrap_or(cleaned);
    let mut parts = main_part.split('.').map(|s| s.parse::<u32>().unwrap_or(0));
    let major = parts.next().unwrap_or(0);
    let minor = parts.next().unwrap_or(0);
    let patch = parts.next().unwrap_or(0);
    (major, minor, patch)
}

fn find_gh_exe() -> Option<PathBuf> {
    let default_path = PathBuf::from(r"C:\Program Files\GitHub CLI\gh.exe");
    if default_path.exists() {
        return Some(default_path);
    }
    if let Ok(out) = Command::new("where")
        .arg("gh")
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        if out.status.success() {
            if let Some(first) = String::from_utf8_lossy(&out.stdout).lines().next() {
                let p = PathBuf::from(first.trim());
                if p.exists() {
                    return Some(p);
                }
            }
        }
    }
    None
}

fn parse_release_json(json: &Value, used_gh_cli: bool) -> SelfUpdateInfo {
    let tag = json["tag_name"]
        .as_str()
        .unwrap_or(CURRENT_VERSION)
        .trim()
        .to_string();
    let release_url = json["html_url"]
        .as_str()
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            format!(
                "https://github.com/{}/{}/releases/latest",
                GITHUB_OWNER, GITHUB_REPO
            )
        });
    let notes = json["body"].as_str().unwrap_or("").trim().to_string();

    let mut download_url: Option<String> = None;
    let mut asset_size_bytes: u64 = 0;

    if let Some(assets) = json["assets"].as_array() {
        for a in assets {
            let name = a["name"].as_str().unwrap_or("").to_lowercase();
            if name == "forgepc.exe" || name.ends_with(".exe") {
                download_url = a["browser_download_url"].as_str().map(|s| s.to_string());
                asset_size_bytes = a["size"].as_u64().unwrap_or(0);
                break;
            }
        }
    }

    let cur_tuple = parse_semver(CURRENT_VERSION);
    let latest_tuple = parse_semver(&tag);
    let update_available = latest_tuple > cur_tuple && (download_url.is_some() || used_gh_cli);

    let status_message = if update_available {
        format!("Nova versão {} disponível!", tag)
    } else {
        format!("ForgePC v{} está atualizado.", CURRENT_VERSION)
    };

    SelfUpdateInfo {
        current_version: format!("v{}", CURRENT_VERSION),
        latest_version: if tag.starts_with('v') || tag.starts_with('V') {
            tag
        } else {
            format!("v{}", tag)
        },
        update_available,
        release_url,
        download_url,
        asset_size_mb: (asset_size_bytes as f64) / 1_048_576.0,
        notes,
        status_message,
        checked_ok: true,
        used_gh_cli,
    }
}

pub async fn check_self_update() -> SelfUpdateInfo {
    let api_url = format!(
        "https://api.github.com/repos/{}/{}/releases/latest",
        GITHUB_OWNER, GITHUB_REPO
    );
    let fallback_release_url = format!(
        "https://github.com/{}/{}/releases/latest",
        GITHUB_OWNER, GITHUB_REPO
    );

    let client = match reqwest::Client::builder()
        .user_agent("ForgePC-Updater/1.0")
        .timeout(Duration::from_secs(5))
        .build()
    {
        Ok(c) => c,
        Err(_) => {
            return SelfUpdateInfo {
                current_version: format!("v{}", CURRENT_VERSION),
                latest_version: format!("v{}", CURRENT_VERSION),
                update_available: false,
                release_url: fallback_release_url,
                download_url: None,
                asset_size_mb: 0.0,
                notes: String::new(),
                status_message: "Não foi possível iniciar o verificador de atualização.".into(),
                checked_ok: false,
                used_gh_cli: false,
            };
        }
    };

    let mut try_gh_fallback = false;

    match client.get(&api_url).send().await {
        Ok(resp) if resp.status().is_success() => {
            if let Ok(json) = resp.json::<Value>().await {
                return parse_release_json(&json, false);
            }
        }
        Ok(resp) if matches!(resp.status().as_u16(), 401 | 403 | 404) => {
            try_gh_fallback = true;
        }
        _ => {}
    }

    // Fallback for private repo when GitHub CLI (gh) is authenticated on this PC
    if try_gh_fallback {
        let gh_res = tokio::task::spawn_blocking(move || -> Option<Value> {
            let gh = find_gh_exe()?;
            let endpoint = format!("repos/{}/{}/releases/latest", GITHUB_OWNER, GITHUB_REPO);
            let out = Command::new(gh)
                .args(["api", &endpoint])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .ok()?;
            if !out.status.success() {
                return None;
            }
            serde_json::from_slice::<Value>(&out.stdout).ok()
        })
        .await
        .ok()
        .flatten();

        if let Some(json) = gh_res {
            return parse_release_json(&json, true);
        }
    }

    SelfUpdateInfo {
        current_version: format!("v{}", CURRENT_VERSION),
        latest_version: format!("v{}", CURRENT_VERSION),
        update_available: false,
        release_url: fallback_release_url,
        download_url: None,
        asset_size_mb: 0.0,
        notes: String::new(),
        status_message: format!(
            "ForgePC v{} pronto (sem acesso à Release pública no momento).",
            CURRENT_VERSION
        ),
        checked_ok: false,
        used_gh_cli: false,
    }
}

fn emit_progress(app: &AppHandle, percent: u8, downloaded_mb: f64, total_mb: f64, stage: &str) {
    let _ = app.emit(
        "self-update-progress",
        SelfUpdateProgress {
            percent,
            downloaded_mb,
            total_mb,
            stage: stage.to_string(),
        },
    );
}

fn verify_pe_file(path: &Path) -> Result<(), String> {
    let meta = fs::metadata(path).map_err(|e| format!("Arquivo de atualização ausente: {}", e))?;
    if meta.len() < 3_000_000 {
        return Err(format!(
            "Arquivo baixado muito pequeno ({:.2} MB). Download incompleto.",
            meta.len() as f64 / 1_048_576.0
        ));
    }
    let mut f = File::open(path).map_err(|e| e.to_string())?;
    let mut sig = [0u8; 2];
    f.read_exact(&mut sig).map_err(|e| e.to_string())?;
    if sig != [b'M', b'Z'] {
        return Err("O arquivo baixado não é um executável Windows válido.".into());
    }
    Ok(())
}

pub async fn download_and_apply_self_update(
    app: &AppHandle,
    download_url: Option<&str>,
    latest_version: &str,
    expected_mb: f64,
    use_gh_cli: bool,
) -> TaskResult {
    let source = "Auto-Updater";
    let current_exe = match std::env::current_exe() {
        Ok(p) => p,
        Err(e) => {
            return TaskResult {
                ok: false,
                message: format!("Erro ao localizar executável atual: {}", e),
                detail: None,
            }
        }
    };
    let Some(exe_dir) = current_exe.parent() else {
        return TaskResult {
            ok: false,
            message: "Pasta do executável inválida.".into(),
            detail: None,
        };
    };

    let tmp_exe = exe_dir.join("ForgePC_update.tmp.exe");
    let _ = fs::remove_file(&tmp_exe);

    emit_log(
        app,
        "info",
        source,
        format!("Iniciando download da atualização {}...", latest_version),
    );
    emit_progress(app, 1, 0.0, expected_mb, "downloading");

    let dl_result: Result<(), String> = if use_gh_cli {
        let tag = latest_version.to_string();
        let tmp_clone = tmp_exe.clone();
        let app_clone = app.clone();
        tokio::task::spawn_blocking(move || -> Result<(), String> {
            let gh = find_gh_exe().ok_or("GitHub CLI (gh) não encontrado.")?;
            let repo_arg = format!("{}/{}", GITHUB_OWNER, GITHUB_REPO);
            let mut child = Command::new(gh)
                .args([
                    "release",
                    "download",
                    &tag,
                    "--repo",
                    &repo_arg,
                    "--pattern",
                    "ForgePC.exe",
                    "--output",
                    &tmp_clone.to_string_lossy(),
                    "--clobber",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("Falha ao iniciar download via gh: {}", e))?;

            loop {
                match child.try_wait() {
                    Ok(Some(status)) => {
                        if status.success() {
                            emit_progress(&app_clone, 98, expected_mb, expected_mb, "verifying");
                            return Ok(());
                        } else {
                            return Err(format!(
                                "gh release download falhou (código {:?}).",
                                status.code()
                            ));
                        }
                    }
                    Ok(None) => {
                        if let Ok(m) = fs::metadata(&tmp_clone) {
                            let dl_mb = m.len() as f64 / 1_048_576.0;
                            let pct = if expected_mb > 1.0 {
                                ((dl_mb / expected_mb) * 96.0).clamp(1.0, 96.0) as u8
                            } else {
                                25
                            };
                            emit_progress(&app_clone, pct, dl_mb, expected_mb, "downloading");
                        }
                        std::thread::sleep(Duration::from_millis(350));
                    }
                    Err(e) => return Err(e.to_string()),
                }
            }
        })
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r)
    } else {
        let Some(url) = download_url.filter(|s| !s.trim().is_empty()) else {
            return TaskResult {
                ok: false,
                message: "Link de download da Release não encontrado.".into(),
                detail: None,
            };
        };

        let client = match reqwest::Client::builder()
            .user_agent("ForgePC-Updater/1.0")
            .build()
        {
            Ok(c) => c,
            Err(e) => {
                return TaskResult {
                    ok: false,
                    message: e.to_string(),
                    detail: None,
                }
            }
        };

        let resp = match client.get(url).send().await {
            Ok(r) => r,
            Err(e) => {
                return TaskResult {
                    ok: false,
                    message: format!("Erro de rede ao baixar atualização: {}", e),
                    detail: None,
                }
            }
        };
        if !resp.status().is_success() {
            return TaskResult {
                ok: false,
                message: format!("Download retornou HTTP {}.", resp.status()),
                detail: None,
            };
        }

        let total_bytes = resp.content_length().unwrap_or((expected_mb * 1_048_576.0) as u64);
        let total_mb = total_bytes as f64 / 1_048_576.0;
        let mut out_file = match File::create(&tmp_exe) {
            Ok(f) => f,
            Err(e) => {
                return TaskResult {
                    ok: false,
                    message: format!("Erro ao criar arquivo temporário: {}", e),
                    detail: None,
                }
            }
        };

        let mut stream = resp.bytes_stream();
        let mut downloaded: u64 = 0;
        let mut last_pct: u8 = 0;
        let mut stream_err: Option<String> = None;

        while let Some(chunk) = stream.next().await {
            match chunk {
                Ok(bytes) => {
                    if let Err(e) = out_file.write_all(&bytes) {
                        stream_err = Some(e.to_string());
                        break;
                    }
                    downloaded += bytes.len() as u64;
                    let pct = if total_bytes > 0 {
                        ((downloaded * 97) / total_bytes).min(97) as u8
                    } else {
                        50
                    };
                    if pct > last_pct {
                        last_pct = pct;
                        emit_progress(
                            app,
                            pct,
                            downloaded as f64 / 1_048_576.0,
                            total_mb,
                            "downloading",
                        );
                    }
                }
                Err(e) => {
                    stream_err = Some(format!("Erro durante o download: {}", e));
                    break;
                }
            }
        }
        let _ = out_file.flush();
        match stream_err {
            Some(e) => Err(e),
            None => Ok(()),
        }
    };

    if let Err(e) = dl_result {
        let _ = fs::remove_file(&tmp_exe);
        emit_log(app, "error", source, &e);
        return TaskResult {
            ok: false,
            message: e,
            detail: None,
        };
    }

    emit_progress(app, 99, expected_mb, expected_mb, "verifying");
    if let Err(e) = verify_pe_file(&tmp_exe) {
        let _ = fs::remove_file(&tmp_exe);
        emit_log(app, "error", source, &e);
        return TaskResult {
            ok: false,
            message: e,
            detail: None,
        };
    }

    // Create safe swap-and-relaunch script in %TEMP%
    let pid = std::process::id();
    let script_path = std::env::temp_dir().join("forgepc_apply_update.cmd");
    let current_str = current_exe.to_string_lossy().replace('"', "");
    let tmp_str = tmp_exe.to_string_lossy().replace('"', "");

    let cmd_script = format!(
        "@echo off\r\n\
        setlocal\r\n\
        :waitloop\r\n\
        tasklist /FI \"PID eq {pid}\" 2>NUL | find /I \"{pid}\" >NUL\r\n\
        if not errorlevel 1 (\r\n\
          timeout /t 1 /nobreak >NUL\r\n\
          goto waitloop\r\n\
        )\r\n\
        set tries=0\r\n\
        :moveloop\r\n\
        move /Y \"{tmp}\" \"{cur}\" >NUL 2>&1\r\n\
        if errorlevel 1 (\r\n\
          set /a tries+=1\r\n\
          if %tries% LSS 12 (\r\n\
            timeout /t 1 /nobreak >NUL\r\n\
            goto moveloop\r\n\
          )\r\n\
        )\r\n\
        start \"\" \"{cur}\"\r\n\
        del \"%~f0\" >NUL 2>&1\r\n",
        pid = pid,
        tmp = tmp_str,
        cur = current_str
    );

    if let Err(e) = fs::write(&script_path, cmd_script) {
        let _ = fs::remove_file(&tmp_exe);
        return TaskResult {
            ok: false,
            message: format!("Erro ao preparar script de atualização: {}", e),
            detail: None,
        };
    }

    emit_progress(app, 100, expected_mb, expected_mb, "restarting");
    emit_log(
        app,
        "success",
        source,
        format!("Atualização {} pronta! Reiniciando ForgePC...", latest_version),
    );

    let spawn_res = Command::new("cmd")
        .args(["/C", &script_path.to_string_lossy()])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();

    if let Err(e) = spawn_res {
        return TaskResult {
            ok: false,
            message: format!("Erro ao aplicar atualização: {}", e),
            detail: None,
        };
    }

    let app_exit = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(350));
        app_exit.exit(0);
    });

    TaskResult {
        ok: true,
        message: format!("Atualizando para {} e reiniciando...", latest_version),
        detail: None,
    }
}
