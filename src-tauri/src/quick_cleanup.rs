//! Limpeza rápida: catálogo FIXO (whitelist) de caches e lixo reconstruível.
//! Nenhum caminho vem do frontend — a UI só envia ids do catálogo, então não há
//! como apagar algo fora do que está listado aqui.

use crate::storage_scanner::{normalize_win_path, query_drive_space};
use crate::system_ops::emit_log;
use serde::Serialize;
use std::fs;
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x00000400;
const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x00000010;

#[derive(Debug, Clone)]
struct Target {
    path: PathBuf,
    /// Se definido, só arquivos cujo nome começa com este prefixo (e termina em .db) são considerados.
    file_prefix: Option<&'static str>,
}

impl Target {
    fn dir(path: PathBuf) -> Self {
        Self { path, file_prefix: None }
    }
    fn files(path: PathBuf, prefix: &'static str) -> Self {
        Self { path, file_prefix: Some(prefix) }
    }
}

struct CatalogEntry {
    id: String,
    label: String,
    description: String,
    category: &'static str,
    /// "safe" = reconstruído sozinho, sem perda; "caution" = pode perder algo (ex.: downloads offline)
    risk: &'static str,
    requires_admin: bool,
    note: Option<String>,
    targets: Vec<Target>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupItem {
    pub id: String,
    pub label: String,
    pub description: String,
    pub category: String,
    pub risk: String,
    pub requires_admin: bool,
    pub note: Option<String>,
    pub size_bytes: u64,
    pub file_count: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupRunResult {
    pub ok: bool,
    pub freed_bytes: u64,
    pub cleaned_ids: Vec<String>,
    pub partial_ids: Vec<String>,
    pub message: String,
    pub drive_free_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceHotspot {
    pub label: String,
    pub path: String,
    pub size_bytes: u64,
    /// "folder" (dá para mapear no SpaceSniffer) ou "system" (só informativo)
    pub kind: String,
    pub hint: Option<String>,
}

fn env_path(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).map(PathBuf::from).filter(|p| !p.as_os_str().is_empty())
}

/// Soma tamanho/arquivos de um alvo, sem seguir junctions/symlinks.
fn measure_dir(path: &Path, depth: u32) -> (u64, u64) {
    if depth > 64 {
        return (0, 0);
    }
    let rd = match fs::read_dir(path) {
        Ok(rd) => rd,
        Err(_) => return (0, 0),
    };
    let mut bytes = 0u64;
    let mut files = 0u64;
    for e in rd.flatten() {
        let meta = match e.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let attrs = meta.file_attributes();
        let is_dir = attrs & FILE_ATTRIBUTE_DIRECTORY != 0;
        if is_dir {
            if attrs & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                continue;
            }
            let (b, f) = measure_dir(&e.path(), depth + 1);
            bytes = bytes.saturating_add(b);
            files += f;
        } else {
            bytes = bytes.saturating_add(meta.file_size());
            files += 1;
        }
    }
    (bytes, files)
}

fn measure_target(t: &Target) -> (u64, u64) {
    match t.file_prefix {
        None => measure_dir(&t.path, 0),
        Some(prefix) => {
            let mut bytes = 0u64;
            let mut files = 0u64;
            if let Ok(rd) = fs::read_dir(&t.path) {
                for e in rd.flatten() {
                    if let Some(sz) = matching_file_size(&e, prefix) {
                        bytes = bytes.saturating_add(sz);
                        files += 1;
                    }
                }
            }
            (bytes, files)
        }
    }
}

fn matching_file_size(e: &fs::DirEntry, prefix: &str) -> Option<u64> {
    let name = e.file_name().to_string_lossy().to_ascii_lowercase();
    if !(name.starts_with(prefix) && name.ends_with(".db")) {
        return None;
    }
    let meta = e.metadata().ok()?;
    if meta.file_attributes() & FILE_ATTRIBUTE_DIRECTORY != 0 {
        return None;
    }
    Some(meta.file_size())
}

/// Apaga o CONTEÚDO do alvo (a pasta em si permanece). Arquivos em uso são ignorados.
fn clear_target(t: &Target) {
    match t.file_prefix {
        None => clear_dir_contents(&t.path),
        Some(prefix) => {
            if let Ok(rd) = fs::read_dir(&t.path) {
                for e in rd.flatten() {
                    if matching_file_size(&e, prefix).is_some() {
                        let _ = fs::remove_file(e.path());
                    }
                }
            }
        }
    }
}

fn clear_dir_contents(dir: &Path) {
    let rd = match fs::read_dir(dir) {
        Ok(rd) => rd,
        Err(_) => return,
    };
    for e in rd.flatten() {
        let p = e.path();
        let meta = match e.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let attrs = meta.file_attributes();
        if attrs & FILE_ATTRIBUTE_DIRECTORY != 0 {
            if attrs & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                // Remove só o link, nunca o destino.
                let _ = fs::remove_dir(&p);
                continue;
            }
            if fs::remove_dir_all(&p).is_err() {
                // Pasta parcialmente em uso: limpa o que der.
                clear_dir_contents(&p);
                let _ = fs::remove_dir(&p);
            }
        } else if fs::remove_file(&p).is_err() {
            if let Ok(m) = fs::metadata(&p) {
                let mut perms = m.permissions();
                if perms.readonly() {
                    perms.set_readonly(false);
                    let _ = fs::set_permissions(&p, perms);
                    let _ = fs::remove_file(&p);
                }
            }
        }
    }
}

fn existing(paths: Vec<PathBuf>) -> Vec<Target> {
    paths.into_iter().filter(|p| p.is_dir()).map(Target::dir).collect()
}

/// Perfis Chromium (Default, Profile N) -> subpastas de cache.
fn chromium_cache_targets(user_data: &Path) -> Vec<Target> {
    let mut out = Vec::new();
    let Ok(rd) = fs::read_dir(user_data) else {
        return out;
    };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name != "Default" && !name.starts_with("Profile ") {
            continue;
        }
        let profile = e.path();
        for sub in [
            "Cache",
            "Code Cache",
            "GPUCache",
            "DawnCache",
            "Service Worker\\CacheStorage",
            "Service Worker\\ScriptCache",
        ] {
            let p = profile.join(sub);
            if p.is_dir() {
                out.push(Target::dir(p));
            }
        }
    }
    // Caches no nível do User Data
    for sub in ["ShaderCache", "GrShaderCache", "GraphiteDawnCache"] {
        let p = user_data.join(sub);
        if p.is_dir() {
            out.push(Target::dir(p));
        }
    }
    out
}

fn build_catalog() -> Vec<CatalogEntry> {
    let local = env_path("LOCALAPPDATA");
    let roaming = env_path("APPDATA");
    let profile = env_path("USERPROFILE");
    let temp = env_path("TEMP");
    let sysroot = env_path("SystemRoot").unwrap_or_else(|| PathBuf::from("C:\\Windows"));
    let progdata = env_path("ProgramData").unwrap_or_else(|| PathBuf::from("C:\\ProgramData"));

    let mut c: Vec<CatalogEntry> = Vec::new();
    let mut push = |id: &str,
                    label: &str,
                    description: &str,
                    category: &'static str,
                    risk: &'static str,
                    requires_admin: bool,
                    note: Option<&str>,
                    targets: Vec<Target>| {
        if targets.is_empty() {
            return;
        }
        c.push(CatalogEntry {
            id: id.to_string(),
            label: label.to_string(),
            description: description.to_string(),
            category,
            risk,
            requires_admin,
            note: note.map(|s| s.to_string()),
            targets,
        });
    };

    // ---------- Sistema ----------
    if let Some(t) = &temp {
        push(
            "user-temp",
            "Temporários do usuário",
            "Arquivos temporários deixados por instaladores e apps (%TEMP%).",
            "sistema",
            "safe",
            false,
            None,
            existing(vec![t.clone()]),
        );
    }
    push(
        "windows-temp",
        "Temporários do Windows",
        "C:\\Windows\\Temp — sobras de instalações e atualizações.",
        "sistema",
        "safe",
        true,
        Some("Precisa rodar o ForgePC como Administrador para limpar tudo."),
        existing(vec![sysroot.join("Temp")]),
    );
    push(
        "windows-update-cache",
        "Cache do Windows Update",
        "Pacotes de atualização já baixados (SoftwareDistribution\\Download). O Windows baixa de novo se precisar.",
        "sistema",
        "safe",
        true,
        Some("Precisa de Administrador."),
        existing(vec![sysroot.join("SoftwareDistribution").join("Download")]),
    );
    push(
        "delivery-optimization",
        "Delivery Optimization",
        "Cache de entrega peer-to-peer do Windows Update.",
        "sistema",
        "safe",
        true,
        Some("Precisa de Administrador."),
        existing(vec![sysroot
            .join("ServiceProfiles")
            .join("NetworkService")
            .join("AppData")
            .join("Local")
            .join("Microsoft")
            .join("Windows")
            .join("DeliveryOptimization")
            .join("Cache")]),
    );
    {
        let mut dumps = vec![sysroot.join("Minidump"), progdata.join("Microsoft").join("Windows").join("WER").join("ReportQueue"), progdata.join("Microsoft").join("Windows").join("WER").join("ReportArchive")];
        if let Some(l) = &local {
            dumps.push(l.join("CrashDumps"));
            dumps.push(l.join("Microsoft").join("Windows").join("WER"));
        }
        push(
            "crash-dumps",
            "Relatórios e dumps de falha",
            "Minidumps e relatórios de erro do Windows (WER).",
            "sistema",
            "safe",
            false,
            None,
            existing(dumps),
        );
    }
    if let Some(l) = &local {
        let explorer = l.join("Microsoft").join("Windows").join("Explorer");
        if explorer.is_dir() {
            push(
                "thumbnail-cache",
                "Cache de miniaturas",
                "Miniaturas do Explorer; recriadas sozinhas ao abrir as pastas.",
                "sistema",
                "safe",
                false,
                Some("Arquivos em uso são ignorados; reinicie o Explorer para liberar todos."),
                vec![
                    Target::files(explorer.clone(), "thumbcache_"),
                    Target::files(explorer, "iconcache_"),
                ],
            );
        }
    }

    // ---------- Jogos / GPU ----------
    if let Some(l) = &local {
        push(
            "gpu-shader-cache",
            "Cache de shaders (NVIDIA / AMD / DirectX)",
            "DXCache, GLCache e D3DSCache. Os jogos recompilam os shaders — a 1ª abertura pode ter micro-travadas.",
            "jogos",
            "safe",
            false,
            Some("Feche os jogos antes. Pode causar stutter só na primeira partida depois."),
            existing(vec![
                l.join("NVIDIA").join("DXCache"),
                l.join("NVIDIA").join("GLCache"),
                l.join("D3DSCache"),
                l.join("AMD").join("DxCache"),
                l.join("AMD").join("GLCache"),
            ]),
        );
    }
    push(
        "nvidia-installer-cache",
        "Cache do instalador NVIDIA",
        "Instaladores antigos de driver baixados (NVIDIA Corporation\\NV_Cache e Downloader).",
        "jogos",
        "safe",
        false,
        None,
        existing(vec![
            progdata.join("NVIDIA Corporation").join("NV_Cache"),
            progdata.join("NVIDIA Corporation").join("Downloader"),
        ]),
    );

    // ---------- Navegadores ----------
    if let Some(l) = &local {
        let browsers: [(&str, &str, PathBuf); 3] = [
            ("cache-chrome", "Cache do Chrome", l.join("Google").join("Chrome").join("User Data")),
            ("cache-edge", "Cache do Edge", l.join("Microsoft").join("Edge").join("User Data")),
            ("cache-brave", "Cache do Brave", l.join("BraveSoftware").join("Brave-Browser").join("User Data")),
        ];
        for (id, label, ud) in browsers {
            push(
                id,
                label,
                "Arquivos em cache dos sites. Logins e senhas NÃO são apagados.",
                "navegador",
                "safe",
                false,
                Some("Feche o navegador antes para liberar tudo."),
                chromium_cache_targets(&ud),
            );
        }
    }

    // ---------- Apps ----------
    if let Some(l) = &local {
        push(
            "spotify-cache",
            "Cache do Spotify",
            "Músicas em cache do streaming. O Spotify recria conforme você ouve.",
            "apps",
            "caution",
            false,
            Some("Se você baixou músicas para ouvir offline, elas podem precisar ser baixadas de novo."),
            existing(vec![l.join("Spotify").join("Data"), l.join("Spotify").join("Storage")]),
        );
    }
    if let Some(r) = &roaming {
        push(
            "discord-cache",
            "Cache do Discord",
            "Cache de imagens/vídeos e código do Discord.",
            "apps",
            "safe",
            false,
            Some("Feche o Discord antes."),
            existing(vec![
                r.join("discord").join("Cache"),
                r.join("discord").join("Code Cache"),
                r.join("discord").join("GPUCache"),
            ]),
        );
        push(
            "tiktok-live-cache",
            "Cache do TikTok LIVE Studio",
            "gecko_cache do TikTok LIVE Studio.",
            "apps",
            "safe",
            false,
            Some("Feche o TikTok LIVE Studio antes."),
            existing(vec![r.join("TikTok LIVE Studio").join("gecko_cache")]),
        );
        push(
            "vscode-cache",
            "Cache do VS Code",
            "Caches internos (CachedData, Cache, GPUCache) do VS Code.",
            "apps",
            "safe",
            false,
            Some("Feche o VS Code antes."),
            existing(vec![
                r.join("Code").join("CachedData"),
                r.join("Code").join("Cache"),
                r.join("Code").join("Code Cache"),
                r.join("Code").join("GPUCache"),
            ]),
        );
    }

    // ---------- Dev ----------
    if let Some(l) = &local {
        push(
            "npm-cache",
            "Cache do npm",
            "_cacache do npm. Pacotes são baixados de novo no próximo npm install.",
            "dev",
            "safe",
            false,
            None,
            existing(vec![l.join("npm-cache")]),
        );
        push(
            "pip-cache",
            "Cache do pip",
            "Wheels e HTTP cache do Python/pip.",
            "dev",
            "safe",
            false,
            None,
            existing(vec![l.join("pip").join("Cache")]),
        );
        push(
            "nuget-cache",
            "Cache HTTP do NuGet",
            "Pacotes .NET baixados (v3-cache e plugins-cache).",
            "dev",
            "safe",
            false,
            None,
            existing(vec![l.join("NuGet").join("v3-cache"), l.join("NuGet").join("plugins-cache")]),
        );
    }
    if let Some(p) = &profile {
        push(
            "cargo-registry-cache",
            "Cache do Cargo (registry)",
            "Crates .crate e fontes baixados. O cargo baixa de novo ao compilar.",
            "dev",
            "safe",
            false,
            Some("A próxima compilação Rust precisa de internet e fica mais lenta."),
            existing(vec![
                p.join(".cargo").join("registry").join("cache"),
                p.join(".cargo").join("registry").join("src"),
            ]),
        );
    }

    c
}

/// Mede todos os itens em paralelo (1 thread por item) e devolve só os que têm algo para limpar.
pub fn scan_cleanup_items() -> Vec<CleanupItem> {
    let catalog = build_catalog();
    let mut items: Vec<CleanupItem> = std::thread::scope(|s| {
        let handles: Vec<_> = catalog
            .iter()
            .map(|entry| {
                s.spawn(move || {
                    let mut bytes = 0u64;
                    let mut files = 0u64;
                    for t in &entry.targets {
                        let (b, f) = measure_target(t);
                        bytes = bytes.saturating_add(b);
                        files += f;
                    }
                    CleanupItem {
                        id: entry.id.clone(),
                        label: entry.label.clone(),
                        description: entry.description.clone(),
                        category: entry.category.to_string(),
                        risk: entry.risk.to_string(),
                        requires_admin: entry.requires_admin,
                        note: entry.note.clone(),
                        size_bytes: bytes,
                        file_count: files,
                    }
                })
            })
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    });
    items.retain(|i| i.size_bytes > 0);
    items.sort_unstable_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    items
}

pub fn run_cleanup(app: &AppHandle, ids: Vec<String>) -> CleanupRunResult {
    let catalog = build_catalog();
    let selected: Vec<&CatalogEntry> = catalog.iter().filter(|e| ids.iter().any(|i| i == &e.id)).collect();

    let outcomes: Vec<(String, u64, u64)> = std::thread::scope(|s| {
        let handles: Vec<_> = selected
            .iter()
            .map(|entry| {
                s.spawn(move || {
                    let before: u64 = entry.targets.iter().map(|t| measure_target(t).0).sum();
                    for t in &entry.targets {
                        clear_target(t);
                    }
                    let after: u64 = entry.targets.iter().map(|t| measure_target(t).0).sum();
                    (entry.id.clone(), before, after)
                })
            })
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    });

    let mut freed = 0u64;
    let mut cleaned = Vec::new();
    let mut partial = Vec::new();
    for (id, before, after) in outcomes {
        freed = freed.saturating_add(before.saturating_sub(after));
        // "parcial" = sobrou mais de 5% (arquivos em uso / sem permissão)
        if after > 0 && after * 20 > before {
            partial.push(id);
        } else {
            cleaned.push(id);
        }
    }

    let (_, drive_free) = query_drive_space(&std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into()));
    let mb = freed as f64 / 1_048_576.0;
    let message = if selected.is_empty() {
        "Nenhum item válido selecionado.".to_string()
    } else if partial.is_empty() {
        format!("Limpeza concluída: {:.1} MB liberados.", mb)
    } else {
        format!(
            "{:.1} MB liberados. {} item(ns) ficaram parcialmente (em uso ou exigem Administrador — feche os apps e tente de novo).",
            mb,
            partial.len()
        )
    };
    emit_log(app, if partial.is_empty() { "success" } else { "warn" }, "Limpeza Rápida", &message);

    CleanupRunResult {
        ok: !selected.is_empty(),
        freed_bytes: freed,
        cleaned_ids: cleaned,
        partial_ids: partial,
        message,
        drive_free_bytes: drive_free,
    }
}

/// Pastas "pesadas" conhecidas, para abrir direto no mapa SpaceSniffer.
pub fn scan_hotspots() -> Vec<SpaceHotspot> {
    let profile = env_path("USERPROFILE");
    let local = env_path("LOCALAPPDATA");
    let roaming = env_path("APPDATA");
    let sysroot = env_path("SystemRoot").unwrap_or_else(|| PathBuf::from("C:\\Windows"));
    let sysdrive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into());

    let mut dirs: Vec<(String, PathBuf, Option<&'static str>)> = Vec::new();
    if let Some(p) = &profile {
        dirs.push(("Downloads".into(), p.join("Downloads"), Some("Instaladores e arquivos antigos costumam ficar aqui.")));
        dirs.push(("Vídeos".into(), p.join("Videos"), Some("Clipes (Medal, NVIDIA) ocupam muito.")));
        dirs.push(("Documentos".into(), p.join("Documents"), None));
        dirs.push(("Área de Trabalho".into(), p.join("Desktop"), None));
        dirs.push(("Imagens".into(), p.join("Pictures"), None));
    }
    if let Some(l) = &local {
        dirs.push(("AppData\\Local".into(), l.clone(), Some("Caches e dados de apps.")));
    }
    if let Some(r) = &roaming {
        dirs.push(("AppData\\Roaming".into(), r.clone(), None));
    }
    dirs.push(("ProgramData".into(), env_path("ProgramData").unwrap_or_else(|| PathBuf::from("C:\\ProgramData")), None));
    dirs.push(("Program Files".into(), PathBuf::from(format!("{}\\Program Files", sysdrive)), Some("Apps instalados — prefira desinstalar.")));
    dirs.push(("Program Files (x86)".into(), PathBuf::from(format!("{}\\Program Files (x86)", sysdrive)), Some("Apps instalados — prefira desinstalar.")));
    dirs.push(("Windows\\Installer".into(), sysroot.join("Installer"), Some("Cache de instaladores MSI — NÃO apague manualmente.")));

    let dirs: Vec<_> = dirs.into_iter().filter(|(_, p, _)| p.is_dir()).collect();

    let mut out: Vec<SpaceHotspot> = std::thread::scope(|s| {
        let handles: Vec<_> = dirs
            .iter()
            .map(|(label, path, hint)| {
                s.spawn(move || SpaceHotspot {
                    label: label.clone(),
                    path: normalize_win_path(&path.to_string_lossy()),
                    size_bytes: measure_dir(path, 0).0,
                    kind: "folder".into(),
                    hint: hint.map(|h| h.to_string()),
                })
            })
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    });

    // Arquivos de sistema gigantes (informativos)
    for (name, hint) in [
        ("pagefile.sys", "Memória virtual. Dá para mover para outro disco em Configurações > Desempenho > Memória virtual."),
        ("hiberfil.sys", "Hibernação / Inicialização rápida. `powercfg /h off` (Admin) libera esse espaço."),
    ] {
        let p = PathBuf::from(format!("{}\\{}", sysdrive, name));
        if let Ok(m) = fs::metadata(&p) {
            out.push(SpaceHotspot {
                label: name.to_string(),
                path: p.to_string_lossy().to_string(),
                size_bytes: m.len(),
                kind: "system".into(),
                hint: Some(hint.to_string()),
            });
        }
    }

    out.retain(|h| h.size_bytes > 0);
    out.sort_unstable_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_ids_are_unique_and_targets_are_never_roots() {
        let cat = build_catalog();
        let mut ids: Vec<&str> = cat.iter().map(|e| e.id.as_str()).collect();
        ids.sort_unstable();
        let n = ids.len();
        ids.dedup();
        assert_eq!(n, ids.len(), "ids duplicados no catálogo");
        for e in &cat {
            for t in &e.targets {
                // nunca um disco raiz nem a pasta do usuário inteira
                assert!(t.path.components().count() > 3, "alvo perigoso: {:?}", t.path);
            }
        }
    }

    #[test]
    fn clear_dir_contents_keeps_folder_and_removes_children() {
        let base = std::env::temp_dir().join(format!("forgepc_qc_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("a").join("b")).unwrap();
        fs::write(base.join("a").join("b").join("x.bin"), vec![0u8; 1024]).unwrap();
        fs::write(base.join("y.tmp"), vec![0u8; 512]).unwrap();
        assert_eq!(measure_dir(&base, 0), (1536, 2));
        clear_dir_contents(&base);
        assert!(base.is_dir());
        assert_eq!(measure_dir(&base, 0), (0, 0));
        let _ = fs::remove_dir_all(&base);
    }
}
