use crate::models::{FivemPluginStatus, PluginDownloadProgress, TaskResult};
use crate::system_ops::{emit_log, get_portable_paths};
use futures_util::StreamExt;
use std::fs::{self, File};
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use zip::ZipArchive;

const CREATE_NO_WINDOW: u32 = 0x08000000;
const GITHUB_OWNER: &str = "ronaldo-minero";
const GITHUB_REPO: &str = "ForgePC";
const PLUGIN_RELEASE_TAG: &str = "plugins-fivem-v1";
const PLUGIN_ASSET_NAME: &str = "ks_graphic_v3.zip";
const PLUGIN_EXPECTED_MB: f64 = 421.62;

pub fn get_plugins_dir() -> Result<PathBuf, String> {
    let paths = get_portable_paths()?;
    let dir = PathBuf::from(paths.data_dir).join("plugins");
    fs::create_dir_all(&dir).map_err(|e| format!("Erro ao criar pasta plugins: {}", e))?;
    Ok(dir)
}

pub fn get_fivem_plugin_path() -> Result<PathBuf, String> {
    Ok(get_plugins_dir()?.join("fivem_pack.zip"))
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

fn validate_plugin_zip(path: &Path) -> Result<(f64, usize), String> {
    let meta = fs::metadata(path).map_err(|e| format!("Arquivo do plugin não encontrado: {}", e))?;
    let size_mb = meta.len() as f64 / 1_048_576.0;
    if meta.len() < 10_000_000 {
        return Err(format!(
            "Arquivo ZIP muito pequeno ({:.1} MB). O download pode ter sido interrompido.",
            size_mb
        ));
    }
    let file = File::open(path).map_err(|e| format!("Erro ao abrir ZIP do plugin: {}", e))?;
    let archive = ZipArchive::new(file).map_err(|e| format!("Arquivo ZIP inválido: {}", e))?;
    let count = archive.len();
    if count < 50 {
        return Err(format!(
            "ZIP não parece ser o Pacote FiveM completo (apenas {} entradas).",
            count
        ));
    }
    Ok((size_mb, count))
}

pub fn get_fivem_plugin_status() -> FivemPluginStatus {
    let plugins_dir = get_plugins_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| "ForgePC_Data\\plugins".into());
    let plugin_path = get_fivem_plugin_path().ok();
    let path_str = plugin_path
        .as_ref()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| format!("{}\\fivem_pack.zip", plugins_dir));

    if let Some(ref p) = plugin_path {
        if p.exists() {
            if let Ok((size_mb, count)) = validate_plugin_zip(p) {
                return FivemPluginStatus {
                    installed: true,
                    source: "plugin".into(),
                    path: path_str,
                    plugins_dir,
                    size_mb,
                    entry_count: count,
                };
            }
        }
    }

    // Check if embedded in monolithic exe
    if let Ok(archive) = crate::fivem_mods::open_embedded_payload_pub() {
        let count = archive.len();
        return FivemPluginStatus {
            installed: true,
            source: "embedded".into(),
            path: path_str,
            plugins_dir,
            size_mb: PLUGIN_EXPECTED_MB,
            entry_count: count,
        };
    }

    FivemPluginStatus {
        installed: false,
        source: "none".into(),
        path: path_str,
        plugins_dir,
        size_mb: 0.0,
        entry_count: 0,
    }
}

fn emit_progress(app: &AppHandle, percent: u8, downloaded_mb: f64, total_mb: f64, stage: &str) {
    let _ = app.emit(
        "plugin-download-progress",
        PluginDownloadProgress {
            plugin_id: "fivem-pack".into(),
            percent,
            downloaded_mb,
            total_mb,
            stage: stage.into(),
        },
    );
}

pub async fn install_fivem_plugin(app: &AppHandle) -> TaskResult {
    let source = "Plugin · FiveM";
    let dest_path = match get_fivem_plugin_path() {
        Ok(p) => p,
        Err(e) => return TaskResult { ok: false, message: e, detail: None },
    };
    let tmp_path = dest_path.with_extension("zip.tmp");
    let _ = fs::remove_file(&tmp_path);

    let direct_url = format!(
        "https://github.com/{}/{}/releases/download/{}/{}",
        GITHUB_OWNER, GITHUB_REPO, PLUGIN_RELEASE_TAG, PLUGIN_ASSET_NAME
    );

    emit_log(
        app,
        "info",
        source,
        format!("Baixando Pacote FiveM ({:.0} MB) de GitHub Releases...", PLUGIN_EXPECTED_MB),
    );
    emit_progress(app, 1, 0.0, PLUGIN_EXPECTED_MB, "downloading");

    let client = match reqwest::Client::builder()
        .user_agent("ForgePC-PluginManager/1.0")
        .build()
    {
        Ok(c) => c,
        Err(e) => return TaskResult { ok: false, message: e.to_string(), detail: None },
    };

    let mut need_gh_fallback = false;
    let mut dl_error: Option<String> = None;

    match client.get(&direct_url).send().await {
        Ok(resp) if resp.status().is_success() => {
            let total_bytes = resp
                .content_length()
                .unwrap_or((PLUGIN_EXPECTED_MB * 1_048_576.0) as u64);
            let total_mb = total_bytes as f64 / 1_048_576.0;

            match File::create(&tmp_path) {
                Ok(mut out_file) => {
                    let mut stream = resp.bytes_stream();
                    let mut downloaded: u64 = 0;
                    let mut last_pct: u8 = 0;

                    while let Some(chunk) = stream.next().await {
                        match chunk {
                            Ok(bytes) => {
                                if let Err(e) = out_file.write_all(&bytes) {
                                    dl_error = Some(e.to_string());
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
                                dl_error = Some(format!("Erro durante download: {}", e));
                                break;
                            }
                        }
                    }
                    let _ = out_file.flush();
                }
                Err(e) => dl_error = Some(format!("Erro ao criar arquivo temporário: {}", e)),
            }
        }
        Ok(resp) if matches!(resp.status().as_u16(), 401 | 403 | 404) => {
            need_gh_fallback = true;
        }
        Ok(resp) => {
            dl_error = Some(format!("Servidor retornou HTTP {}.", resp.status()));
        }
        Err(e) => {
            dl_error = Some(format!("Erro de rede ao baixar plugin: {}", e));
        }
    }

    if need_gh_fallback {
        emit_log(
            app,
            "info",
            source,
            "Repositório privado detectado. Baixando Pacote FiveM via GitHub CLI (gh)...",
        );
        let tmp_clone = tmp_path.clone();
        let app_clone = app.clone();
        let gh_res = tokio::task::spawn_blocking(move || -> Result<(), String> {
            let gh = find_gh_exe().ok_or(
                "O repositório do ForgePC está privado e o GitHub CLI (gh) não está disponível neste PC. Torne o repositório público ou importe o .zip localmente.",
            )?;
            let repo_arg = format!("{}/{}", GITHUB_OWNER, GITHUB_REPO);
            let mut child = Command::new(gh)
                .args([
                    "release",
                    "download",
                    PLUGIN_RELEASE_TAG,
                    "--repo",
                    &repo_arg,
                    "--pattern",
                    PLUGIN_ASSET_NAME,
                    "--output",
                    &tmp_clone.to_string_lossy(),
                    "--clobber",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("Falha ao iniciar gh release download: {}", e))?;

            loop {
                match child.try_wait() {
                    Ok(Some(status)) => {
                        if status.success() {
                            emit_progress(&app_clone, 98, PLUGIN_EXPECTED_MB, PLUGIN_EXPECTED_MB, "verifying");
                            return Ok(());
                        }
                        return Err(format!(
                            "gh release download falhou (código {:?}). Verifique se a release '{}' existe.",
                            status.code(),
                            PLUGIN_RELEASE_TAG
                        ));
                    }
                    Ok(None) => {
                        if let Ok(m) = fs::metadata(&tmp_clone) {
                            let dl_mb = m.len() as f64 / 1_048_576.0;
                            let pct = ((dl_mb / PLUGIN_EXPECTED_MB) * 96.0).clamp(1.0, 96.0) as u8;
                            emit_progress(&app_clone, pct, dl_mb, PLUGIN_EXPECTED_MB, "downloading");
                        }
                        std::thread::sleep(Duration::from_millis(350));
                    }
                    Err(e) => return Err(e.to_string()),
                }
            }
        })
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);

        if let Err(e) = gh_res {
            dl_error = Some(e);
        }
    }

    if let Some(err) = dl_error {
        let _ = fs::remove_file(&tmp_path);
        emit_log(app, "error", source, &err);
        return TaskResult {
            ok: false,
            message: err,
            detail: None,
        };
    }

    emit_progress(app, 99, PLUGIN_EXPECTED_MB, PLUGIN_EXPECTED_MB, "verifying");
    let (size_mb, count) = match validate_plugin_zip(&tmp_path) {
        Ok(v) => v,
        Err(e) => {
            let _ = fs::remove_file(&tmp_path);
            emit_log(app, "error", source, &e);
            return TaskResult {
                ok: false,
                message: e,
                detail: None,
            };
        }
    };

    let _ = fs::remove_file(&dest_path);
    if let Err(e) = fs::rename(&tmp_path, &dest_path) {
        let _ = fs::remove_file(&tmp_path);
        let msg = format!("Erro ao finalizar instalação do plugin: {}", e);
        emit_log(app, "error", source, &msg);
        return TaskResult {
            ok: false,
            message: msg,
            detail: None,
        };
    }

    emit_progress(app, 100, size_mb, size_mb, "done");
    let msg = format!(
        "Plugin FiveM instalado com sucesso ({:.1} MB | {} arquivos)!",
        size_mb, count
    );
    emit_log(app, "success", source, &msg);
    TaskResult {
        ok: true,
        message: msg,
        detail: Some(dest_path.to_string_lossy().to_string()),
    }
}

pub fn import_fivem_plugin_from_file(app: &AppHandle, zip_path: &str) -> TaskResult {
    let source = "Plugin · FiveM";
    let src = PathBuf::from(zip_path.trim());
    let (size_mb, count) = match validate_plugin_zip(&src) {
        Ok(v) => v,
        Err(e) => return TaskResult { ok: false, message: e, detail: None },
    };
    let dest = match get_fivem_plugin_path() {
        Ok(p) => p,
        Err(e) => return TaskResult { ok: false, message: e, detail: None },
    };
    if let Err(e) = fs::copy(&src, &dest) {
        return TaskResult {
            ok: false,
            message: format!("Erro ao copiar plugin: {}", e),
            detail: None,
        };
    }
    let msg = format!(
        "Plugin FiveM importado ({:.1} MB | {} arquivos)!",
        size_mb, count
    );
    emit_log(app, "success", source, &msg);
    TaskResult {
        ok: true,
        message: msg,
        detail: Some(dest.to_string_lossy().to_string()),
    }
}

pub fn uninstall_fivem_plugin(app: &AppHandle) -> TaskResult {
    let source = "Plugin · FiveM";
    let dest = match get_fivem_plugin_path() {
        Ok(p) => p,
        Err(e) => return TaskResult { ok: false, message: e, detail: None },
    };
    if !dest.exists() {
        return TaskResult {
            ok: true,
            message: "Plugin FiveM já não está instalado.".into(),
            detail: None,
        };
    }
    let freed_mb = fs::metadata(&dest).map(|m| m.len() as f64 / 1_048_576.0).unwrap_or(0.0);
    if let Err(e) = fs::remove_file(&dest) {
        let msg = format!("Erro ao remover plugin FiveM: {}", e);
        emit_log(app, "error", source, &msg);
        return TaskResult { ok: false, message: msg, detail: None };
    }
    let msg = format!(
        "Plugin FiveM desinstalado ({:.1} MB liberados)! ForgePC agora está no Modo Leve.",
        freed_mb
    );
    emit_log(app, "success", source, &msg);
    TaskResult {
        ok: true,
        message: msg,
        detail: None,
    }
}
