//! Auto-atualização do ForgePC portátil (um único `.exe`).
//!
//! Fluxo:
//! 1. `check_self_update` lê `latest.json` da última Release
//!    (`github.com/<owner>/<repo>/releases/latest/download/latest.json?t=<nonce>`, sem limite da
//!    API REST; o `?t=` evita o redirecionamento em cache logo após uma Release nova).
//!    Se o manifesto não existir, usa a API REST como fallback (digest SHA256 do asset).
//! 2. `download_and_apply_self_update` baixa o novo `.exe` ao lado do atual, confere tamanho,
//!    SHA256 e assinatura PE, renomeia o `.exe` em execução para `<nome>.old.exe` (o Windows
//!    permite renomear um executável em uso), coloca o novo no lugar e o inicia com
//!    `--forgepc-updated-from=<versão>`. Se o novo processo morrer logo na partida, desfaz a troca.
//! 3. Na partida, `finish_pending_update` apaga `.old.exe` / temporários e guarda a versão
//!    anterior para o frontend mostrar o aviso "Atualizado para vX".

use crate::models::{SelfUpdateInfo, SelfUpdateProgress, TaskResult};
use crate::system_ops::emit_log;
use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const GITHUB_OWNER: &str = "ronaldo-minero";
const GITHUB_REPO: &str = "ForgePC";
const UPDATED_FROM_ARG: &str = "--forgepc-updated-from=";
const TMP_SUFFIX: &str = ".update.tmp";
pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Alvo validado da última checagem: o frontend nunca escolhe a URL baixada.
#[derive(Debug, Clone)]
struct ReleaseTarget {
    version: String,
    url: String,
    sha256: String,
    size_bytes: u64,
}

static LAST_TARGET: Mutex<Option<ReleaseTarget>> = Mutex::new(None);
static UPDATED_FROM: Mutex<Option<String>> = Mutex::new(None);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    version: String,
    url: String,
    sha256: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    notes: String,
}

fn parse_semver(raw: &str) -> (u32, u32, u32) {
    let cleaned = raw.trim().trim_start_matches(['v', 'V']);
    let main_part = cleaned.split(['-', '+']).next().unwrap_or(cleaned);
    let mut parts = main_part.split('.').map(|s| s.parse::<u32>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

fn display_version(raw: &str) -> String {
    format!("v{}", raw.trim().trim_start_matches(['v', 'V']))
}

fn release_page_url() -> String {
    format!(
        "https://github.com/{}/{}/releases/latest",
        GITHUB_OWNER, GITHUB_REPO
    )
}

fn normalize_sha(raw: &str) -> Option<String> {
    let s = raw.trim().trim_start_matches("sha256:").to_ascii_lowercase();
    (s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit())).then_some(s)
}

fn http_client(timeout: Duration) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!("ForgePC-Updater/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(4))
        .timeout(timeout)
        .build()
        .map_err(|e| e.to_string())
}

enum FetchError {
    /// Manifesto inexistente / inválido: vale tentar a API.
    Missing,
    /// Rede fora / timeout: não adianta insistir agora.
    Network(String),
}

async fn fetch_manifest(client: &reqwest::Client) -> Result<(ReleaseTarget, String), FetchError> {
    // Parâmetro único por checagem: o redirecionamento de "releases/latest" fica em cache no
    // GitHub por alguns minutos após uma Release nova e devolveria o manifesto anterior.
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let url = format!(
        "https://github.com/{}/{}/releases/latest/download/latest.json?t={}",
        GITHUB_OWNER, GITHUB_REPO, nonce
    );
    let mut last_net_err = String::new();
    for attempt in 0..2 {
        if attempt > 0 {
            tokio::time::sleep(Duration::from_millis(600)).await;
        }
        match client.get(&url).send().await {
            Ok(resp) if resp.status().is_success() => {
                let m: Manifest = resp.json().await.map_err(|_| FetchError::Missing)?;
                let sha = normalize_sha(&m.sha256).ok_or(FetchError::Missing)?;
                if !m.url.starts_with("https://") {
                    return Err(FetchError::Missing);
                }
                return Ok((
                    ReleaseTarget {
                        version: m.version,
                        url: m.url,
                        sha256: sha,
                        size_bytes: m.size,
                    },
                    m.notes,
                ));
            }
            Ok(resp) if resp.status().as_u16() == 404 => return Err(FetchError::Missing),
            Ok(resp) => last_net_err = format!("HTTP {}", resp.status()),
            Err(e) => last_net_err = e.to_string(),
        }
    }
    Err(FetchError::Network(last_net_err))
}

async fn fetch_via_api(client: &reqwest::Client) -> Result<(ReleaseTarget, String), String> {
    let api_url = format!(
        "https://api.github.com/repos/{}/{}/releases/latest",
        GITHUB_OWNER, GITHUB_REPO
    );
    let resp = client
        .get(&api_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("API do GitHub respondeu HTTP {}", resp.status()));
    }
    let json: Value = resp.json().await.map_err(|e| e.to_string())?;
    let tag = json["tag_name"].as_str().unwrap_or("").to_string();
    let notes = json["body"].as_str().unwrap_or("").trim().to_string();
    let asset = json["assets"]
        .as_array()
        .and_then(|assets| {
            assets
                .iter()
                .find(|a| a["name"].as_str().unwrap_or("").eq_ignore_ascii_case("ForgePC.exe"))
        })
        .ok_or("Release sem o asset ForgePC.exe.")?;
    let url = asset["browser_download_url"]
        .as_str()
        .ok_or("Asset sem link de download.")?
        .to_string();
    let sha = asset["digest"]
        .as_str()
        .and_then(normalize_sha)
        .ok_or("Release sem SHA256 do executável.")?;
    Ok((
        ReleaseTarget {
            version: tag,
            url,
            sha256: sha,
            size_bytes: asset["size"].as_u64().unwrap_or(0),
        },
        notes,
    ))
}

fn offline_info(message: String) -> SelfUpdateInfo {
    SelfUpdateInfo {
        current_version: display_version(CURRENT_VERSION),
        latest_version: display_version(CURRENT_VERSION),
        update_available: false,
        release_url: release_page_url(),
        download_url: None,
        asset_size_mb: 0.0,
        notes: String::new(),
        status_message: message,
        checked_ok: false,
    }
}

pub async fn check_self_update() -> SelfUpdateInfo {
    let client = match http_client(Duration::from_secs(6)) {
        Ok(c) => c,
        Err(e) => return offline_info(format!("Verificador indisponível: {}", e)),
    };

    let fetched = match fetch_manifest(&client).await {
        Ok(v) => Ok(v),
        Err(FetchError::Missing) => fetch_via_api(&client).await,
        Err(FetchError::Network(e)) => Err(format!("sem conexão com o GitHub ({})", e)),
    };

    let (target, notes) = match fetched {
        Ok(v) => v,
        Err(e) => {
            return offline_info(format!(
                "ForgePC {} pronto ({}).",
                display_version(CURRENT_VERSION),
                e
            ))
        }
    };

    let update_available = parse_semver(&target.version) > parse_semver(CURRENT_VERSION);
    let latest = display_version(&target.version);
    let info = SelfUpdateInfo {
        current_version: display_version(CURRENT_VERSION),
        latest_version: latest.clone(),
        update_available,
        release_url: release_page_url(),
        download_url: Some(target.url.clone()),
        asset_size_mb: target.size_bytes as f64 / 1_048_576.0,
        notes,
        status_message: if update_available {
            format!("Nova versão {} disponível!", latest)
        } else {
            format!("ForgePC {} está atualizado.", display_version(CURRENT_VERSION))
        },
        checked_ok: true,
    };

    *LAST_TARGET.lock().unwrap() = update_available.then_some(target);
    info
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

fn fail(app: &AppHandle, message: impl Into<String>) -> TaskResult {
    let message = message.into();
    emit_log(app, "error", "Auto-Updater", &message);
    TaskResult {
        ok: false,
        message,
        detail: None,
    }
}

fn verify_pe_header(path: &Path) -> Result<(), String> {
    let mut sig = [0u8; 2];
    File::open(path)
        .and_then(|mut f| f.read_exact(&mut sig))
        .map_err(|e| e.to_string())?;
    if sig != *b"MZ" {
        return Err("O arquivo baixado não é um executável Windows válido.".into());
    }
    Ok(())
}

fn sibling_with_suffix(exe: &Path, suffix: &str) -> PathBuf {
    let stem = exe
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "ForgePC".into());
    exe.with_file_name(format!("{}{}", stem, suffix))
}

/// Baixa para `tmp`, calculando o SHA256 durante o streaming.
async fn download_to(
    app: &AppHandle,
    target: &ReleaseTarget,
    tmp: &Path,
) -> Result<String, String> {
    let client = http_client(Duration::from_secs(600))?;
    let resp = client
        .get(&target.url)
        .send()
        .await
        .map_err(|e| format!("Erro de rede ao baixar atualização: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Download retornou HTTP {}.", resp.status()));
    }

    let total_bytes = resp.content_length().unwrap_or(target.size_bytes);
    let total_mb = total_bytes as f64 / 1_048_576.0;
    let mut out = File::create(tmp).map_err(|e| format!("Erro ao criar arquivo temporário: {}", e))?;
    let mut hasher = Sha256::new();
    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 0;

    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("Erro durante o download: {}", e))?;
        out.write_all(&bytes).map_err(|e| e.to_string())?;
        hasher.update(&bytes);
        downloaded += bytes.len() as u64;
        let pct = if total_bytes > 0 {
            ((downloaded * 96) / total_bytes).min(96) as u8
        } else {
            50
        };
        if pct > last_pct {
            last_pct = pct;
            emit_progress(app, pct, downloaded as f64 / 1_048_576.0, total_mb, "downloading");
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    out.sync_all().map_err(|e| e.to_string())?;
    drop(out);

    if target.size_bytes > 0 && downloaded != target.size_bytes {
        return Err(format!(
            "Download incompleto ({} de {} bytes).",
            downloaded, target.size_bytes
        ));
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|b| format!("{:02x}", b))
        .collect())
}

fn spawn_updated(exe: &Path) -> std::io::Result<std::process::Child> {
    Command::new(exe)
        .arg(format!("{}{}", UPDATED_FROM_ARG, CURRENT_VERSION))
        .current_dir(exe.parent().unwrap_or(Path::new(".")))
        .spawn()
}

pub async fn download_and_apply_self_update(app: &AppHandle) -> TaskResult {
    let source = "Auto-Updater";

    let cached = LAST_TARGET.lock().unwrap().clone();
    let target = match cached {
        Some(t) => t,
        None => {
            let info = check_self_update().await;
            if !info.update_available {
                return fail(app, info.status_message);
            }
            match LAST_TARGET.lock().unwrap().clone() {
                Some(t) => t,
                None => return fail(app, "Não foi possível obter a nova versão."),
            }
        }
    };
    let latest = display_version(&target.version);

    let current_exe = match std::env::current_exe() {
        Ok(p) => p,
        Err(e) => return fail(app, format!("Erro ao localizar executável atual: {}", e)),
    };
    let tmp_exe = sibling_with_suffix(&current_exe, TMP_SUFFIX);
    let old_exe = sibling_with_suffix(&current_exe, ".old.exe");

    // Pasta sem permissão de escrita (ex.: Program Files) → precisa de Admin.
    let _ = fs::remove_file(&tmp_exe);
    if let Err(e) = File::create(&tmp_exe) {
        let _ = fs::remove_file(&tmp_exe);
        if e.kind() == ErrorKind::PermissionDenied {
            emit_log(app, "warn", source, "Pasta do ForgePC protegida: é preciso abrir como Administrador para atualizar.");
            return TaskResult {
                ok: false,
                message: "A pasta do ForgePC é protegida. Abra como Administrador para atualizar.".into(),
                detail: Some("needs_admin".into()),
            };
        }
        return fail(app, format!("Não foi possível gravar a atualização: {}", e));
    }

    emit_log(app, "info", source, format!("Baixando {}...", latest));
    let total_mb = target.size_bytes as f64 / 1_048_576.0;
    emit_progress(app, 1, 0.0, total_mb, "downloading");

    let digest = match download_to(app, &target, &tmp_exe).await {
        Ok(d) => d,
        Err(e) => {
            let _ = fs::remove_file(&tmp_exe);
            return fail(app, e);
        }
    };

    emit_progress(app, 97, total_mb, total_mb, "verifying");
    if digest != target.sha256 {
        let _ = fs::remove_file(&tmp_exe);
        return fail(
            app,
            "Falha na verificação de integridade (SHA256 diferente). Atualização cancelada.",
        );
    }
    if let Err(e) = verify_pe_header(&tmp_exe) {
        let _ = fs::remove_file(&tmp_exe);
        return fail(app, e);
    }

    // Troca: atual → .old.exe, novo → atual.
    emit_progress(app, 99, total_mb, total_mb, "restarting");
    let _ = fs::remove_file(&old_exe);
    let old_exe = if old_exe.exists() {
        // .old anterior ainda travado (processo antigo vivo): usa nome único.
        sibling_with_suffix(&current_exe, &format!(".old-{}.exe", std::process::id()))
    } else {
        old_exe
    };
    if let Err(e) = fs::rename(&current_exe, &old_exe) {
        let _ = fs::remove_file(&tmp_exe);
        return fail(app, format!("Não foi possível substituir o executável: {}", e));
    }
    if let Err(e) = fs::rename(&tmp_exe, &current_exe) {
        let _ = fs::rename(&old_exe, &current_exe);
        let _ = fs::remove_file(&tmp_exe);
        return fail(app, format!("Não foi possível instalar a nova versão: {}", e));
    }

    let rollback = |reason: String| -> TaskResult {
        let bad = sibling_with_suffix(&current_exe, ".failed.exe");
        let _ = fs::remove_file(&bad);
        let _ = fs::rename(&current_exe, &bad);
        let _ = fs::rename(&old_exe, &current_exe);
        let _ = fs::remove_file(&bad);
        fail(app, format!("{} A versão anterior foi restaurada.", reason))
    };

    let mut child = match spawn_updated(&current_exe) {
        Ok(c) => c,
        Err(e) => return rollback(format!("A nova versão não iniciou ({}).", e)),
    };

    // Se a versão nova morrer logo na partida, desfaz a troca.
    tokio::time::sleep(Duration::from_millis(2500)).await;
    if let Ok(Some(status)) = child.try_wait() {
        return rollback(format!(
            "A nova versão fechou ao iniciar (código {:?}).",
            status.code()
        ));
    }

    emit_progress(app, 100, total_mb, total_mb, "restarting");
    emit_log(app, "success", source, format!("ForgePC atualizado para {}.", latest));

    let app_exit = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(250));
        app_exit.exit(0);
    });

    TaskResult {
        ok: true,
        message: format!("Atualizado para {}. Reiniciando...", latest),
        detail: None,
    }
}

/// Chamado no `setup`: registra a versão anterior (se veio de uma atualização)
/// e limpa `.old.exe`, `.failed.exe` e temporários deixados ao lado do executável.
pub fn finish_pending_update() {
    if let Some(prev) = std::env::args().find_map(|a| a.strip_prefix(UPDATED_FROM_ARG).map(String::from)) {
        *UPDATED_FROM.lock().unwrap() = Some(display_version(&prev));
    }

    let Ok(current_exe) = std::env::current_exe() else {
        return;
    };
    let Some(dir) = current_exe.parent().map(Path::to_path_buf) else {
        return;
    };
    let stem = current_exe
        .file_stem()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    std::thread::spawn(move || {
        // O processo antigo pode levar alguns segundos para fechar e liberar o arquivo.
        for _ in 0..40 {
            let mut pending = 0;
            if let Ok(entries) = fs::read_dir(&dir) {
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().to_lowercase();
                    let leftover = name.starts_with(&format!("{}.old", stem))
                        || name == format!("{}.failed.exe", stem)
                        || name == format!("{}{}", stem, TMP_SUFFIX)
                        || name == "forgepc_update.tmp.exe";
                    if leftover && fs::remove_file(entry.path()).is_err() {
                        pending += 1;
                    }
                }
            }
            if pending == 0 {
                break;
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    });
}

/// Versão anterior quando este processo foi iniciado por uma atualização (para o aviso na UI).
pub fn take_updated_from() -> Option<String> {
    UPDATED_FROM.lock().unwrap().take()
}
