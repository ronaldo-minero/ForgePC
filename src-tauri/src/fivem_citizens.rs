//! Gerenciador de Citizens do FiveM (download sob demanda via GitHub Releases + cache portátil
//! em `ForgePC_Data\plugins\citizens\` + substituição atômica de `<FiveM.app>\citizen`).

use crate::fivem_mods::detect_fivem_app_dir;
use crate::models::{FivemCitizenPackInfo, FivemCitizenProgress, FivemCitizensStatus, TaskResult};
use crate::system_ops::{self, emit_log, get_portable_paths};
use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use zip::ZipArchive;

const CREATE_NO_WINDOW: u32 = 0x08000000;
const GITHUB_OWNER: &str = "ronaldo-minero";
const GITHUB_REPO: &str = "ForgePC";
const CITIZENS_RELEASE_TAG: &str = "plugins-fivem-citizens-v1";

#[derive(Debug, Clone, Copy)]
pub struct CitizenPackSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub short_name: &'static str,
    pub mode: &'static str, // "ultra" | "low"
    pub description: &'static str,
    pub asset_name: &'static str,
    pub expected_bytes: u64,
    pub sha256: &'static str,
    pub min_entries: usize,
}

pub const CITIZEN_PACKS: &[CitizenPackSpec] = &[
    CitizenPackSpec {
        id: "ks_v3",
        name: "Citizen Ks Graphic V3 (iKsC)",
        short_name: "Ks Graphic V3 (iKsC)",
        mode: "ultra",
        description: "Citizen oficial do Ks Graphic V3 (iKsC) com iluminação, clima e texturas para o Modo Bonito.",
        asset_name: "citizen_ks_v3.zip",
        expected_bytes: 5_948_428,
        sha256: "f83aa40096a36ea0ebc751939c331c08de30530b6e69e6f7bb52a1e70b6254a2",
        min_entries: 15,
    },
    CitizenPackSpec {
        id: "priv_psiu",
        name: "Citizen @priv psiu (@silvathek1ng)",
        short_name: "@priv psiu",
        mode: "low",
        description: "Citizen leve otimizada para desempenho no FiveM (@priv psiu / @silvathek1ng).",
        asset_name: "citizen_priv_psiu.zip",
        expected_bytes: 41_582_717,
        sha256: "c36c166a8054456eef96a528dd7bc04448bdc52636dd10f06b26fd63d820a126",
        min_entries: 150,
    },
    CitizenPackSpec {
        id: "massinha_catatau",
        name: "Citizen Massinha muito leve (by catatau)",
        short_name: "Massinha (catatau)",
        mode: "low",
        description: "Citizen Massinha super leve (by catatau) focada em FPS máximo no Modo Batata.",
        asset_name: "citizen_massinha_catatau.zip",
        expected_bytes: 193_777_570,
        sha256: "b9f2a71c601e5846ed078f945bbcd66d1a6b740866fc19b426c3d8e33b63db11",
        min_entries: 800,
    },
];

pub fn find_pack(id: &str) -> Option<&'static CitizenPackSpec> {
    CITIZEN_PACKS.iter().find(|p| p.id == id.trim())
}

pub fn get_citizens_cache_dir() -> Result<PathBuf, String> {
    let paths = get_portable_paths()?;
    let dir = PathBuf::from(paths.data_dir)
        .join("plugins")
        .join("citizens");
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Erro ao criar pasta de cache das Citizens: {}", e))?;
    Ok(dir)
}

pub fn get_citizen_pack_cache_path(spec: &CitizenPackSpec) -> Result<PathBuf, String> {
    Ok(get_citizens_cache_dir()?.join(spec.asset_name))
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

/// Detecta qual Citizen está instalada atualmente em `<FiveM.app>\citizen` usando assinaturas
/// exclusivas dos arquivos de `common\data\...` (funciona mesmo se instalada manualmente antes).
pub fn detect_installed_citizen(citizen_dir: &Path) -> &'static str {
    if !citizen_dir.exists() || !citizen_dir.is_dir() {
        return "missing";
    }
    let common_data = citizen_dir.join("common").join("data");

    // 1. @priv psiu (@silvathek1ng) — contém timecycle/BY'WOJTEK.xml exclusivo
    if common_data
        .join("timecycle")
        .join("BY'WOJTEK.xml")
        .exists()
    {
        return "priv_psiu";
    }

    // 2. Citizen Massinha muito leve (by catatau) — contém fxweather.ytd / thunder_render_drop.xml
    if common_data.join("fxweather.ytd").exists()
        || common_data
            .join("timecycle")
            .join("thunder_render_drop.xml")
            .exists()
    {
        return "massinha_catatau";
    }

    // 3. Citizen Ks Graphic V3 (iKsC) — contém textures/graphics.ytd + effects/vfxlightningsettings.xml
    if common_data.join("textures").join("graphics.ytd").exists()
        && common_data
            .join("effects")
            .join("vfxlightningsettings.xml")
            .exists()
    {
        return "ks_v3";
    }

    "custom"
}

fn sha256_file_hex(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("Erro ao abrir arquivo: {}", e))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65_536];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("Erro ao ler arquivo para verificação: {}", e))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|b| format!("{:02x}", b))
        .collect())
}

/// Valida o ZIP de uma Citizen conferindo tamanho, integridade ZIP, quantidade mínima de entradas
/// e SHA-256 esperado (quando definido na spec).
pub fn validate_citizen_zip(path: &Path, spec: &CitizenPackSpec) -> Result<(f64, usize), String> {
    let meta = fs::metadata(path)
        .map_err(|e| format!("Pacote {} não encontrado: {}", spec.asset_name, e))?;
    let bytes = meta.len();
    let size_mb = bytes as f64 / 1_048_576.0;

    if spec.expected_bytes > 0 && bytes != spec.expected_bytes {
        return Err(format!(
            "Tamanho divergente em {} ({} bytes; esperado {} bytes).",
            spec.asset_name, bytes, spec.expected_bytes
        ));
    }

    if !spec.sha256.is_empty() {
        let actual_sha = sha256_file_hex(path)?;
        if !actual_sha.eq_ignore_ascii_case(spec.sha256) {
            return Err(format!(
                "Falha na verificação de integridade (SHA-256) de {}.",
                spec.asset_name
            ));
        }
    }

    let file =
        File::open(path).map_err(|e| format!("Erro ao abrir ZIP {}: {}", spec.asset_name, e))?;
    let archive = ZipArchive::new(file)
        .map_err(|e| format!("Arquivo ZIP inválido ({}): {}", spec.asset_name, e))?;
    let count = archive.len();
    if count < spec.min_entries {
        return Err(format!(
            "Pacote {} incompleto (apenas {} entradas; esperado ao menos {}).",
            spec.asset_name, count, spec.min_entries
        ));
    }

    Ok((size_mb, count))
}

/// Normaliza uma entrada de caminho de ZIP (aceitando `/` e `\`) e bloqueia path traversal (`..`,
/// caminhos absolutos ou letras de drive).
pub fn sanitize_zip_rel_path(raw: &str) -> Option<PathBuf> {
    let normalized = raw.replace('\\', "/");
    let trimmed = normalized.trim_start_matches('/');
    if trimmed.is_empty() {
        return None;
    }

    let mut out = PathBuf::new();
    for seg in trimmed.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." || seg.contains(':') || seg.contains('\0') {
            return None;
        }
        out.push(seg);
    }

    if out.as_os_str().is_empty() {
        None
    } else {
        Some(out)
    }
}

/// Extrai um ZIP de Citizen para `staging` e faz a troca atômica em `<fivem_app>\citizen`:
/// 1) Extrai tudo para `<fivem_app>\citizen.__forgepc_new`
/// 2) Renomeia `<fivem_app>\citizen` (se existir) para `citizen.__forgepc_old` (detecta lock se o FiveM estiver aberto!)
/// 3) Renomeia `citizen.__forgepc_new` para `citizen` (com rollback automático em caso de erro)
/// 4) Apaga completamente `citizen.__forgepc_old`
pub fn replace_citizen_dir_from_zip_core<F>(
    zip_path: &Path,
    fivem_app: &Path,
    spec: &CitizenPackSpec,
    mut on_progress: F,
) -> Result<usize, String>
where
    F: FnMut(u8),
{
    if !fivem_app.exists() || !fivem_app.is_dir() {
        return Err("NEED_FIVEM_FOLDER".into());
    }

    let file =
        File::open(zip_path).map_err(|e| format!("Erro ao abrir {}: {}", spec.asset_name, e))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| format!("Pacote {} corrompido: {}", spec.asset_name, e))?;

    let target_dir = fivem_app.join("citizen");
    let staging_dir = fivem_app.join("citizen.__forgepc_new");
    let old_dir = fivem_app.join("citizen.__forgepc_old");

    // Limpa possíveis resíduos de execuções anteriores interrompidas
    if staging_dir.exists() {
        let _ = fs::remove_dir_all(&staging_dir);
    }
    if old_dir.exists() {
        let _ = fs::remove_dir_all(&old_dir);
    }

    fs::create_dir_all(&staging_dir)
        .map_err(|e| format!("Erro ao criar pasta temporária de extração: {}", e))?;

    let total_entries = archive.len().max(1);
    let mut extracted = 0usize;
    let mut last_pct = 0u8;

    let extract_res: Result<(), String> = (|| {
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
            let raw_name = entry.name().to_string();
            let is_dir_entry =
                entry.is_dir() || raw_name.ends_with('/') || raw_name.ends_with('\\');

            let Some(rel_path) = sanitize_zip_rel_path(&raw_name) else {
                continue;
            };
            let out_path = staging_dir.join(&rel_path);

            if is_dir_entry {
                fs::create_dir_all(&out_path)
                    .map_err(|e| format!("Erro ao criar subpasta {}: {}", out_path.display(), e))?;
            } else {
                if let Some(parent) = out_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| {
                        format!("Erro ao criar subpasta {}: {}", parent.display(), e)
                    })?;
                }
                let mut out_file = File::create(&out_path).map_err(|e| {
                    format!("Erro ao gravar arquivo {}: {}", out_path.display(), e)
                })?;
                io::copy(&mut entry, &mut out_file).map_err(|e| {
                    format!("Erro ao extrair {}: {}", rel_path.display(), e)
                })?;
                extracted += 1;
            }

            let pct = (((i + 1) * 90) / total_entries).min(90) as u8;
            if pct > last_pct {
                last_pct = pct;
                on_progress(pct);
            }
        }
        Ok(())
    })();

    if let Err(e) = extract_res {
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(e);
    }

    if extracted < spec.min_entries {
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(format!(
            "A extração de {} produziu apenas {} arquivos (esperado ao menos {}).",
            spec.name, extracted, spec.min_entries
        ));
    }

    on_progress(92);

    // Move pasta citizen atual para backup temporário (se FiveM estiver aberto, falha aqui sem destruir nada)
    let had_existing = target_dir.exists();
    if had_existing {
        if let Err(e) = fs::rename(&target_dir, &old_dir) {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(format!(
                "Não foi possível substituir a pasta citizen atual (feche o FiveM e tente novamente): {}",
                e
            ));
        }
    }

    // Move a nova citizen para o lugar
    if let Err(e) = fs::rename(&staging_dir, &target_dir) {
        // Rollback imediato
        if had_existing && old_dir.exists() {
            let _ = fs::rename(&old_dir, &target_dir);
        }
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(format!(
            "Erro ao ativar a nova pasta citizen (a anterior foi restaurada): {}",
            e
        ));
    }

    on_progress(96);

    // Apaga completamente a pasta antiga
    if old_dir.exists() {
        let _ = fs::remove_dir_all(&old_dir);
    }

    on_progress(100);
    Ok(extracted)
}

fn emit_citizen_progress(
    app: &AppHandle,
    citizen_id: &str,
    percent: u8,
    downloaded_mb: f64,
    total_mb: f64,
    stage: &str,
) {
    let _ = app.emit(
        "fivem-citizen-progress",
        FivemCitizenProgress {
            citizen_id: citizen_id.to_string(),
            percent,
            downloaded_mb,
            total_mb,
            stage: stage.to_string(),
        },
    );
}

fn is_pack_cached_fast(path: &Path, spec: &CitizenPackSpec) -> Option<f64> {
    let meta = fs::metadata(path).ok()?;
    if spec.expected_bytes > 0 && meta.len() != spec.expected_bytes {
        return None;
    }
    if meta.len() < 10_000 {
        return None;
    }
    Some(meta.len() as f64 / 1_048_576.0)
}

pub fn get_fivem_citizens_status(fivem_override: Option<&str>) -> FivemCitizensStatus {
    let (fivem_app, fivem_found) = detect_fivem_app_dir(fivem_override);
    let citizen_dir = fivem_app.join("citizen");
    let citizen_exists = citizen_dir.exists() && citizen_dir.is_dir();
    let installed_citizen = detect_installed_citizen(&citizen_dir).to_string();

    let cache_dir = get_citizens_cache_dir().ok();
    let citizens_cache_dir = cache_dir
        .as_ref()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| r"ForgePC_Data\plugins\citizens".to_string());

    let packs = CITIZEN_PACKS
        .iter()
        .map(|spec| {
            let cached_mb = cache_dir
                .as_ref()
                .and_then(|d| is_pack_cached_fast(&d.join(spec.asset_name), spec));
            FivemCitizenPackInfo {
                id: spec.id.to_string(),
                name: spec.name.to_string(),
                short_name: spec.short_name.to_string(),
                mode: spec.mode.to_string(),
                description: spec.description.to_string(),
                asset_name: spec.asset_name.to_string(),
                size_mb: ((spec.expected_bytes as f64 / 1_048_576.0) * 100.0).round() / 100.0,
                cached: cached_mb.is_some(),
                cached_size_mb: cached_mb
                    .map(|m| (m * 100.0).round() / 100.0)
                    .unwrap_or(0.0),
            }
        })
        .collect();

    FivemCitizensStatus {
        fivem_found,
        fivem_app_dir: fivem_app.to_string_lossy().to_string(),
        citizen_dir: citizen_dir.to_string_lossy().to_string(),
        citizen_exists,
        installed_citizen,
        citizens_cache_dir,
        packs,
    }
}

/// Garante que o `.zip` da Citizen solicitada está baixado e validado (SHA-256) no cache local
/// `ForgePC_Data\plugins\citizens\`. Baixa da GitHub Release pública automaticamente se necessário.
pub async fn ensure_citizen_pack_cached(
    app: &AppHandle,
    spec: &'static CitizenPackSpec,
) -> Result<PathBuf, String> {
    let source = format!("FiveM · {}", spec.short_name);
    let dest_path = get_citizen_pack_cache_path(spec)?;
    let expected_mb = spec.expected_bytes as f64 / 1_048_576.0;

    // 1. Verifica se já existe em cache e é íntegro
    if dest_path.exists() {
        emit_citizen_progress(app, spec.id, 15, expected_mb, expected_mb, "verifying");
        let dest_clone = dest_path.clone();
        let valid = tokio::task::spawn_blocking(move || validate_citizen_zip(&dest_clone, spec))
            .await
            .map_err(|e| e.to_string())?;
        if valid.is_ok() {
            emit_log(
                app,
                "info",
                &source,
                format!("Pacote {} pronto no cache local ({:.1} MB).", spec.asset_name, expected_mb),
            );
            return Ok(dest_path);
        } else {
            emit_log(
                app,
                "warn",
                &source,
                format!("Cache local de {} inválido; baixando novamente do GitHub...", spec.asset_name),
            );
            let _ = fs::remove_file(&dest_path);
        }
    }

    // 2. Baixa do GitHub Releases (repositório público; fallback via gh CLI se 401/403/404)
    let tmp_path = dest_path.with_extension("zip.tmp");
    let _ = fs::remove_file(&tmp_path);

    let direct_url = format!(
        "https://github.com/{}/{}/releases/download/{}/{}",
        GITHUB_OWNER, GITHUB_REPO, CITIZENS_RELEASE_TAG, spec.asset_name
    );

    emit_log(
        app,
        "info",
        &source,
        format!(
            "Baixando {} ({:.1} MB) de GitHub Releases...",
            spec.name, expected_mb
        ),
    );
    emit_citizen_progress(app, spec.id, 1, 0.0, expected_mb, "downloading");

    let client = reqwest::Client::builder()
        .user_agent("ForgePC-CitizenManager/1.0")
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Erro ao criar cliente HTTP: {}", e))?;

    let mut need_gh_fallback = false;
    let mut dl_error: Option<String> = None;

    match client.get(&direct_url).send().await {
        Ok(resp) if resp.status().is_success() => {
            let total_bytes = resp.content_length().unwrap_or(spec.expected_bytes);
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
                                    ((downloaded * 95) / total_bytes).min(95) as u8
                                } else {
                                    50
                                };
                                if pct > last_pct {
                                    last_pct = pct;
                                    emit_citizen_progress(
                                        app,
                                        spec.id,
                                        pct,
                                        downloaded as f64 / 1_048_576.0,
                                        total_mb,
                                        "downloading",
                                    );
                                }
                            }
                            Err(e) => {
                                dl_error = Some(format!("Erro durante o download: {}", e));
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
            dl_error = Some(format!("GitHub retornou HTTP {}.", resp.status()));
        }
        Err(e) => {
            dl_error = Some(format!("Erro de rede ao baixar Citizen: {}", e));
        }
    }

    if need_gh_fallback {
        emit_log(
            app,
            "info",
            &source,
            "Tentando baixar Citizen via GitHub CLI (gh)...",
        );
        let tmp_clone = tmp_path.clone();
        let app_clone = app.clone();
        let gh_res = tokio::task::spawn_blocking(move || -> Result<(), String> {
            let gh = find_gh_exe().ok_or_else(|| {
                format!(
                    "Não foi possível baixar {} ({}) pelo GitHub. Verifique sua conexão ou se a release '{}' está publicada.",
                    spec.name, spec.asset_name, CITIZENS_RELEASE_TAG
                )
            })?;
            let repo_arg = format!("{}/{}", GITHUB_OWNER, GITHUB_REPO);
            let mut child = Command::new(gh)
                .args([
                    "release",
                    "download",
                    CITIZENS_RELEASE_TAG,
                    "--repo",
                    &repo_arg,
                    "--pattern",
                    spec.asset_name,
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
                            return Ok(());
                        }
                        return Err(format!(
                            "gh release download falhou (código {:?}). Verifique se a release '{}' existe.",
                            status.code(),
                            CITIZENS_RELEASE_TAG
                        ));
                    }
                    Ok(None) => {
                        if let Ok(m) = fs::metadata(&tmp_clone) {
                            let dl_mb = m.len() as f64 / 1_048_576.0;
                            let pct = ((dl_mb / expected_mb.max(0.1)) * 95.0).clamp(1.0, 95.0) as u8;
                            emit_citizen_progress(&app_clone, spec.id, pct, dl_mb, expected_mb, "downloading");
                        }
                        std::thread::sleep(Duration::from_millis(300));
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
        emit_log(app, "error", &source, &err);
        return Err(err);
    }

    emit_citizen_progress(app, spec.id, 97, expected_mb, expected_mb, "verifying");
    let tmp_validate = tmp_path.clone();
    let (size_mb, count) =
        tokio::task::spawn_blocking(move || validate_citizen_zip(&tmp_validate, spec))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| {
                let _ = fs::remove_file(&tmp_path);
                emit_log(app, "error", &source, &e);
                e
            })?;

    let _ = fs::remove_file(&dest_path);
    fs::rename(&tmp_path, &dest_path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Erro ao salvar cache de {}: {}", spec.asset_name, e)
    })?;

    emit_log(
        app,
        "success",
        &source,
        format!(
            "{} baixada e verificada ({:.1} MB | {} arquivos).",
            spec.name, size_mb, count
        ),
    );
    Ok(dest_path)
}

pub async fn download_fivem_citizen_pack(app: &AppHandle, citizen_id: &str) -> TaskResult {
    let Some(spec) = find_pack(citizen_id) else {
        return TaskResult {
            ok: false,
            message: format!("Citizen desconhecida: {}", citizen_id),
            detail: None,
        };
    };

    let expected_mb = spec.expected_bytes as f64 / 1_048_576.0;
    match ensure_citizen_pack_cached(app, spec).await {
        Ok(path) => {
            emit_citizen_progress(app, spec.id, 100, expected_mb, expected_mb, "done");
            TaskResult {
                ok: true,
                message: format!("{} pronta no cache local ({:.1} MB)!", spec.name, expected_mb),
                detail: Some(path.to_string_lossy().to_string()),
            }
        }
        Err(e) => TaskResult {
            ok: false,
            message: e,
            detail: None,
        },
    }
}

pub fn remove_fivem_citizen_cache(app: &AppHandle, citizen_id: &str) -> TaskResult {
    let Some(spec) = find_pack(citizen_id) else {
        return TaskResult {
            ok: false,
            message: format!("Citizen desconhecida: {}", citizen_id),
            detail: None,
        };
    };

    let source = format!("FiveM · {}", spec.short_name);
    let path = match get_citizen_pack_cache_path(spec) {
        Ok(p) => p,
        Err(e) => return TaskResult { ok: false, message: e, detail: None },
    };

    if !path.exists() {
        return TaskResult {
            ok: true,
            message: format!("{} já não está no cache local.", spec.short_name),
            detail: None,
        };
    }

    let freed_mb = fs::metadata(&path)
        .map(|m| m.len() as f64 / 1_048_576.0)
        .unwrap_or(0.0);

    if let Err(e) = fs::remove_file(&path) {
        let msg = format!("Erro ao remover cache de {}: {}", spec.short_name, e);
        emit_log(app, "error", &source, &msg);
        return TaskResult { ok: false, message: msg, detail: None };
    }

    let msg = format!(
        "Cache de {} removido ({:.1} MB liberados).",
        spec.short_name, freed_mb
    );
    emit_log(app, "success", &source, &msg);
    TaskResult {
        ok: true,
        message: msg,
        detail: None,
    }
}

/// Aplica o preset gráfico do FiveM (`ultra` ou `low`) em `CitizenFX\gta5_settings.xml` e,
/// opcionalmente, substitui completamente `<FiveM.app>\citizen` pela Citizen escolhida
/// (`"ks_v3"`, `"priv_psiu"`, `"massinha_catatau"`) ou mantém a atual (`"keep"` / `None`).
pub async fn apply_graphics_and_citizen(
    app: &AppHandle,
    preset: &str,
    gpu_override: Option<&str>,
    citizen_option: Option<&str>,
    fivem_override: Option<&str>,
) -> TaskResult {
    if preset != "ultra" && preset != "low" {
        return TaskResult {
            ok: false,
            message: format!("Preset gráfico desconhecido: {}", preset),
            detail: None,
        };
    }

    let trimmed_opt = citizen_option.map(str::trim).unwrap_or("");
    let keep_citizen = trimmed_opt.is_empty() || trimmed_opt.eq_ignore_ascii_case("keep");

    if keep_citizen {
        let app_clone = app.clone();
        let preset_owned = preset.to_string();
        let gpu_owned = gpu_override.map(String::from);
        let mut res = tokio::task::spawn_blocking(move || {
            system_ops::apply_fivem_graphics_preset(&app_clone, &preset_owned, gpu_owned.as_deref())
        })
        .await
        .unwrap_or_else(|e| TaskResult {
            ok: false,
            message: e.to_string(),
            detail: None,
        });

        if res.ok && trimmed_opt.eq_ignore_ascii_case("keep") {
            res.message = format!("{} (Citizen atual mantida)", res.message);
        }
        return res;
    }

    let Some(spec) = find_pack(trimmed_opt) else {
        return TaskResult {
            ok: false,
            message: format!("Opção de Citizen desconhecida: {}", trimmed_opt),
            detail: None,
        };
    };

    let source = format!("FiveM · {}", spec.short_name);

    // 1. Garante que FiveM.app existe antes de baixar ou alterar o XML
    let (fivem_app, fivem_found) = detect_fivem_app_dir(fivem_override);
    if !fivem_found {
        let msg = "Pasta FiveM.app não encontrada automaticamente. Selecione a pasta onde o FiveM está instalado!".to_string();
        emit_log(app, "warn", &source, &msg);
        return TaskResult {
            ok: false,
            message: msg,
            detail: Some("NEED_FIVEM_FOLDER".into()),
        };
    }

    // 2. Garante pacote em cache (baixa do GitHub sob demanda se necessário)
    let zip_path = match ensure_citizen_pack_cached(app, spec).await {
        Ok(p) => p,
        Err(e) => {
            return TaskResult {
                ok: false,
                message: e,
                detail: None,
            };
        }
    };

    // 3. Substituição atômica da pasta FiveM.app\citizen (apaga a antiga e extrai a nova)
    let expected_mb = spec.expected_bytes as f64 / 1_048_576.0;
    emit_log(
        app,
        "info",
        &source,
        format!(
            "Substituindo {} por {} (apagando a atual e aplicando a nova)...",
            fivem_app.join("citizen").display(),
            spec.name
        ),
    );
    emit_citizen_progress(app, spec.id, 5, expected_mb, expected_mb, "replacing");

    let app_for_replace = app.clone();
    let fivem_app_clone = fivem_app.clone();
    let extracted_count = match tokio::task::spawn_blocking(move || {
        replace_citizen_dir_from_zip_core(&zip_path, &fivem_app_clone, spec, |pct| {
            emit_citizen_progress(&app_for_replace, spec.id, pct, expected_mb, expected_mb, "replacing");
        })
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r)
    {
        Ok(n) => n,
        Err(e) => {
            if e == "NEED_FIVEM_FOLDER" {
                return TaskResult {
                    ok: false,
                    message: "Pasta FiveM.app não encontrada. Selecione a pasta do FiveM.".into(),
                    detail: Some("NEED_FIVEM_FOLDER".into()),
                };
            }
            emit_log(app, "error", &source, &e);
            return TaskResult {
                ok: false,
                message: e,
                detail: None,
            };
        }
    };

    emit_log(
        app,
        "success",
        &source,
        format!(
            "{} aplicada em {} ({} arquivos).",
            spec.name,
            fivem_app.join("citizen").display(),
            extracted_count
        ),
    );

    // 4. Aplica o preset de gta5_settings.xml (com GPU automática)
    let app_for_xml = app.clone();
    let preset_owned = preset.to_string();
    let gpu_owned = gpu_override.map(String::from);
    let xml_res = tokio::task::spawn_blocking(move || {
        system_ops::apply_fivem_graphics_preset(&app_for_xml, &preset_owned, gpu_owned.as_deref())
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    });

    emit_citizen_progress(app, spec.id, 100, expected_mb, expected_mb, "done");

    if !xml_res.ok {
        return TaskResult {
            ok: false,
            message: format!(
                "{} aplicada ({} arq.), mas erro ao atualizar gta5_settings.xml: {}",
                spec.short_name, extracted_count, xml_res.message
            ),
            detail: None,
        };
    }

    TaskResult {
        ok: true,
        message: format!(
            "{} + {} aplicada ({} arquivos)!",
            xml_res.message.trim_end_matches('!'),
            spec.name,
            extracted_count
        ),
        detail: Some(fivem_app.join("citizen").to_string_lossy().to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn make_temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "forgepc_citizen_test_{}_{}",
            label,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_test_zip(zip_path: &Path, entries: &[(&str, &[u8])]) {
        let file = File::create(zip_path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let opts = SimpleFileOptions::default();
        for (name, data) in entries {
            zip.start_file(*name, opts).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
    }

    #[test]
    fn sanitize_zip_rel_path_handles_windows_and_posix_and_blocks_traversal() {
        assert_eq!(
            sanitize_zip_rel_path(r"common\data\timecycle\w_clear.xml"),
            Some(PathBuf::from("common").join("data").join("timecycle").join("w_clear.xml"))
        );
        assert_eq!(
            sanitize_zip_rel_path("common/data/gameconfig.xml"),
            Some(PathBuf::from("common").join("data").join("gameconfig.xml"))
        );
        assert_eq!(sanitize_zip_rel_path("../evil.dll"), None);
        assert_eq!(sanitize_zip_rel_path(r"common\..\..\evil.dll"), None);
        assert_eq!(sanitize_zip_rel_path(r"C:\Windows\System32\cmd.exe"), None);
        assert_eq!(sanitize_zip_rel_path(""), None);
        assert_eq!(sanitize_zip_rel_path("/"), None);
    }

    #[test]
    fn detect_installed_citizen_distinguishes_all_three_packs_and_custom() {
        let root = make_temp_dir("detect");

        // missing
        let missing = root.join("missing_citizen");
        assert_eq!(detect_installed_citizen(&missing), "missing");

        // custom
        let custom = root.join("custom_citizen");
        fs::create_dir_all(custom.join("common").join("data")).unwrap();
        fs::write(custom.join("common").join("data").join("gameconfig.xml"), b"xml").unwrap();
        assert_eq!(detect_installed_citizen(&custom), "custom");

        // ks_v3
        let ks = root.join("ks_citizen");
        fs::create_dir_all(ks.join("common").join("data").join("textures")).unwrap();
        fs::create_dir_all(ks.join("common").join("data").join("effects")).unwrap();
        fs::write(ks.join("common").join("data").join("textures").join("graphics.ytd"), b"ytd").unwrap();
        fs::write(ks.join("common").join("data").join("effects").join("vfxlightningsettings.xml"), b"xml").unwrap();
        assert_eq!(detect_installed_citizen(&ks), "ks_v3");

        // priv_psiu
        let psiu = root.join("psiu_citizen");
        fs::create_dir_all(psiu.join("common").join("data").join("timecycle")).unwrap();
        fs::write(psiu.join("common").join("data").join("timecycle").join("BY'WOJTEK.xml"), b"xml").unwrap();
        assert_eq!(detect_installed_citizen(&psiu), "priv_psiu");

        // massinha_catatau (even though it also has vfxlightningsettings.xml)
        let mass = root.join("mass_citizen");
        fs::create_dir_all(mass.join("common").join("data").join("effects")).unwrap();
        fs::write(mass.join("common").join("data").join("fxweather.ytd"), b"ytd").unwrap();
        fs::write(mass.join("common").join("data").join("effects").join("vfxlightningsettings.xml"), b"xml").unwrap();
        assert_eq!(detect_installed_citizen(&mass), "massinha_catatau");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn replace_citizen_deletes_old_files_and_installs_new_cleanly() {
        let root = make_temp_dir("replace");
        let fivem_app = root.join("FiveM.app");
        let old_citizen = fivem_app.join("citizen");
        fs::create_dir_all(old_citizen.join("common").join("data")).unwrap();
        fs::write(old_citizen.join("stale_old_file.txt"), b"must_be_removed").unwrap();
        fs::write(
            old_citizen.join("common").join("data").join("fxweather.ytd"),
            b"old_massinha_marker",
        )
        .unwrap();

        // Create a zip using Windows-style backslash separators (same as .NET ZipFile)
        let zip_path = root.join("ks_test.zip");
        write_test_zip(
            &zip_path,
            &[
                (r"common\data\textures\graphics.ytd", b"new_ks_graphics"),
                (r"common\data\effects\vfxlightningsettings.xml", b"new_ks_lightning"),
                ("common/data/gameconfig.xml", b"<config/>"),
                ("../should_be_ignored.txt", b"blocked"),
            ],
        );

        let test_spec = CitizenPackSpec {
            id: "ks_v3",
            name: "Test Ks",
            short_name: "Test Ks",
            mode: "ultra",
            description: "test",
            asset_name: "ks_test.zip",
            expected_bytes: 0,
            sha256: "",
            min_entries: 3,
        };

        let mut progress_vals = Vec::new();
        let count = replace_citizen_dir_from_zip_core(&zip_path, &fivem_app, &test_spec, |p| {
            progress_vals.push(p);
        })
        .expect("replace should succeed");

        assert_eq!(count, 3);
        assert_eq!(*progress_vals.last().unwrap(), 100);
        // Old files must be completely gone!
        assert!(!old_citizen.join("stale_old_file.txt").exists());
        assert!(!old_citizen.join("common").join("data").join("fxweather.ytd").exists());
        // Path traversal must not escape!
        assert!(!fivem_app.join("should_be_ignored.txt").exists());
        // New files must exist and be detected as ks_v3!
        assert_eq!(
            fs::read(old_citizen.join("common").join("data").join("textures").join("graphics.ytd")).unwrap(),
            b"new_ks_graphics"
        );
        assert_eq!(detect_installed_citizen(&old_citizen), "ks_v3");
        // No staging/old leftover folders!
        assert!(!fivem_app.join("citizen.__forgepc_new").exists());
        assert!(!fivem_app.join("citizen.__forgepc_old").exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn validate_citizen_zip_checks_sha256_and_rejects_tampered_archive() {
        let root = make_temp_dir("validate");
        let zip_path = root.join("sample.zip");
        write_test_zip(
            &zip_path,
            &[
                ("common/data/a.xml", b"aaa"),
                ("common/data/b.xml", b"bbb"),
            ],
        );
        let actual_len = fs::metadata(&zip_path).unwrap().len();
        let actual_sha = sha256_file_hex(&zip_path).unwrap();

        let good_spec = CitizenPackSpec {
            id: "test",
            name: "Test",
            short_name: "Test",
            mode: "low",
            description: "test",
            asset_name: "sample.zip",
            expected_bytes: actual_len,
            sha256: Box::leak(actual_sha.into_boxed_str()),
            min_entries: 2,
        };
        assert!(validate_citizen_zip(&zip_path, &good_spec).is_ok());

        let bad_sha_spec = CitizenPackSpec {
            sha256: "0000000000000000000000000000000000000000000000000000000000000000",
            ..good_spec
        };
        assert!(validate_citizen_zip(&zip_path, &bad_sha_spec).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn citizen_catalog_has_all_expected_packs_and_valid_metadata() {
        assert_eq!(CITIZEN_PACKS.len(), 3);
        assert!(find_pack("ks_v3").is_some());
        assert!(find_pack("priv_psiu").is_some());
        assert!(find_pack("massinha_catatau").is_some());
        assert!(find_pack("unknown").is_none());

        for pack in CITIZEN_PACKS {
            assert_eq!(pack.sha256.len(), 64);
            assert!(pack.sha256.chars().all(|c| c.is_ascii_hexdigit()));
            assert!(pack.expected_bytes > 1_000_000);
            assert!(pack.asset_name.ends_with(".zip"));
        }
    }

    #[test]
    #[ignore = "Requer os 3 ZIPs reais em FORGEPC_CITIZENS_TEST_DIR"]
    fn real_zips_round_trip_swap_and_detect() {
        let dir = std::env::var("FORGEPC_CITIZENS_TEST_DIR")
            .map(PathBuf::from)
            .expect("defina FORGEPC_CITIZENS_TEST_DIR com os 3 zips reais");
        let root = make_temp_dir("real_round_trip");
        let fivem_app = root.join("FiveM.app");
        fs::create_dir_all(&fivem_app).unwrap();
        let citizen_dir = fivem_app.join("citizen");

        // 1. Validate SHA-256 & zip integrity of all 3 real packs
        let ks = find_pack("ks_v3").unwrap();
        let psiu = find_pack("priv_psiu").unwrap();
        let mass = find_pack("massinha_catatau").unwrap();

        let ks_zip = dir.join(ks.asset_name);
        let psiu_zip = dir.join(psiu.asset_name);
        let mass_zip = dir.join(mass.asset_name);

        let (_, ks_entries) = validate_citizen_zip(&ks_zip, ks).expect("ks_v3 zip valid");
        let (_, psiu_entries) = validate_citizen_zip(&psiu_zip, psiu).expect("priv_psiu zip valid");
        let (_, mass_entries) = validate_citizen_zip(&mass_zip, mass).expect("massinha zip valid");
        assert_eq!(ks_entries, 21);
        assert_eq!(psiu_entries, 230);
        assert_eq!(mass_entries, 1038);

        // 2. Apply ks_v3
        let n1 = replace_citizen_dir_from_zip_core(&ks_zip, &fivem_app, ks, |_| {}).unwrap();
        assert_eq!(n1, 21);
        assert_eq!(detect_installed_citizen(&citizen_dir), "ks_v3");
        assert!(citizen_dir.join("common/data/textures/graphics.ytd").exists());

        // 3. Swap to priv_psiu -> must completely delete ks_v3 files!
        let n2 = replace_citizen_dir_from_zip_core(&psiu_zip, &fivem_app, psiu, |_| {}).unwrap();
        assert_eq!(n2, 230);
        assert_eq!(detect_installed_citizen(&citizen_dir), "priv_psiu");
        assert!(!citizen_dir.join("common/data/textures/graphics.ytd").exists());
        assert!(citizen_dir.join("common/data/timecycle/BY'WOJTEK.xml").exists());

        // 4. Swap to massinha_catatau -> must completely delete priv_psiu files!
        let n3 = replace_citizen_dir_from_zip_core(&mass_zip, &fivem_app, mass, |_| {}).unwrap();
        assert_eq!(n3, 1038);
        assert_eq!(detect_installed_citizen(&citizen_dir), "massinha_catatau");
        assert!(!citizen_dir.join("common/data/timecycle/BY'WOJTEK.xml").exists());
        assert!(citizen_dir.join("common/data/fxweather.ytd").exists());

        // 5. Swap back to ks_v3 -> must completely delete massinha files!
        let n4 = replace_citizen_dir_from_zip_core(&ks_zip, &fivem_app, ks, |_| {}).unwrap();
        assert_eq!(n4, 21);
        assert_eq!(detect_installed_citizen(&citizen_dir), "ks_v3");
        assert!(!citizen_dir.join("common/data/fxweather.ytd").exists());
        assert!(!citizen_dir.join("re3.rpf").exists());
        assert!(citizen_dir.join("common/data/textures/graphics.ytd").exists());

        // 6. Verify real FiveM.app\citizen on this PC is also detected cleanly (read-only)
        let (real_fivem, found) = detect_fivem_app_dir(None);
        if found {
            let detected = detect_installed_citizen(&real_fivem.join("citizen"));
            assert_eq!(detected, "ks_v3");
        }

        let _ = fs::remove_dir_all(&root);
    }
}
