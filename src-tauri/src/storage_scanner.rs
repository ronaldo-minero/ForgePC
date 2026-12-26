use crate::models::{
    StorageBreadcrumb, StorageDeleteResult, StorageDriveInfo, StorageExtensionStat, StorageNodeDto,
    StorageScanProgress, StorageSubtreeResponse, TaskResult,
};
use crate::system_ops::emit_log;
use std::collections::{HashMap, VecDeque};
use std::ffi::c_void;
use std::fs;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::MetadataExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const CREATE_NO_WINDOW: u32 = 0x08000000;
const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x00000010;
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x00000400;
const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x00400000;
const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x00040000;

const DRIVE_REMOVABLE: u32 = 2;
const DRIVE_FIXED: u32 = 3;
const DRIVE_REMOTE: u32 = 4;
const DRIVE_CDROM: u32 = 5;
const DRIVE_RAMDISK: u32 = 6;
const SEM_FAILCRITICALERRORS: u32 = 0x0001;

const FO_DELETE: u32 = 3;
const FOF_SILENT: u16 = 0x0004;
const FOF_NOCONFIRMATION: u16 = 0x0010;
const FOF_ALLOWUNDO: u16 = 0x0040;
const FOF_NOERRORUI: u16 = 0x0400;

const SHERB_NOCONFIRMATION: u32 = 0x00000001;
const SHERB_NOPROGRESSUI: u32 = 0x00000002;
const SHERB_NOSOUND: u32 = 0x00000004;

#[repr(C)]
struct ShFileOpStructW {
    hwnd: *mut c_void,
    w_func: u32,
    p_from: *const u16,
    p_to: *const u16,
    f_flags: u16,
    f_any_operations_aborted: i32,
    h_name_mappings: *mut c_void,
    lpsz_progress_title: *const u16,
}

#[link(name = "kernel32")]
extern "system" {
    fn GetLogicalDrives() -> u32;
    fn GetDriveTypeW(lpRootPathName: *const u16) -> u32;
    fn GetDiskFreeSpaceExW(
        lpDirectoryName: *const u16,
        lpFreeBytesAvailableToCaller: *mut u64,
        lpTotalNumberOfBytes: *mut u64,
        lpTotalNumberOfFreeBytes: *mut u64,
    ) -> i32;
    fn GetVolumeInformationW(
        lpRootPathName: *const u16,
        lpVolumeNameBuffer: *mut u16,
        nVolumeNameSize: u32,
        lpVolumeSerialNumber: *mut u32,
        lpMaximumComponentLength: *mut u32,
        lpFileSystemFlags: *mut u32,
        lpFileSystemNameBuffer: *mut u16,
        nFileSystemNameSize: u32,
    ) -> i32;
    fn SetErrorMode(uMode: u32) -> u32;
}

#[link(name = "shell32")]
extern "system" {
    fn SHFileOperationW(lpFileOp: *mut ShFileOpStructW) -> i32;
    fn SHEmptyRecycleBinW(hwnd: *mut c_void, pszRootPath: *const u16, dwFlags: u32) -> i32;
}

fn to_wide_null(s: &str) -> Vec<u16> {
    std::ffi::OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn from_wide_buf(buf: &[u16]) -> String {
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end]).trim().to_string()
}

pub fn normalize_win_path(raw: &str) -> String {
    let trimmed = raw.trim().replace('/', "\\");
    if trimmed.len() == 2 && trimmed.as_bytes()[1] == b':' {
        return format!("{}\\", trimmed.to_uppercase());
    }
    if trimmed.len() == 3 && trimmed.as_bytes()[1] == b':' && trimmed.as_bytes()[2] == b'\\' {
        return trimmed.to_uppercase();
    }
    let stripped = trimmed.trim_end_matches('\\');
    if stripped.len() == 2 && stripped.as_bytes()[1] == b':' {
        return format!("{}\\", stripped.to_uppercase());
    }
    // Preserve drive letter uppercase
    if stripped.len() >= 2 && stripped.as_bytes()[1] == b':' {
        let mut chars = stripped.chars();
        if let Some(first) = chars.next() {
            return format!("{}{}", first.to_ascii_uppercase(), chars.as_str());
        }
    }
    stripped.to_string()
}

fn join_win_path(parent: &str, child: &str) -> String {
    if parent.ends_with('\\') {
        format!("{}{}", parent, child)
    } else {
        format!("{}\\{}", parent, child)
    }
}

fn get_drive_root_of(path: &str) -> Option<String> {
    let norm = normalize_win_path(path);
    if norm.len() >= 2 && norm.as_bytes()[1] == b':' {
        Some(format!("{}:\\", &norm[0..1].to_uppercase()))
    } else {
        None
    }
}

pub fn query_drive_space(path: &str) -> (u64, u64) {
    let root = get_drive_root_of(path).unwrap_or_else(|| normalize_win_path(path));
    let wide = to_wide_null(&root);
    let mut free_avail: u64 = 0;
    let mut total: u64 = 0;
    let mut total_free: u64 = 0;
    unsafe {
        if GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free_avail,
            &mut total,
            &mut total_free,
        ) != 0
        {
            return (total, total_free);
        }
    }
    (0, 0)
}

pub fn list_storage_drives() -> Vec<StorageDriveInfo> {
    let sys_drive = std::env::var("SystemDrive")
        .unwrap_or_else(|_| "C:".to_string())
        .trim()
        .to_uppercase();

    let mut drives = Vec::new();
    unsafe {
        let prev_mode = SetErrorMode(SEM_FAILCRITICALERRORS);
        let mask = GetLogicalDrives();

        for i in 0..26u32 {
            if (mask & (1 << i)) == 0 {
                continue;
            }
            let letter = (b'A' + i as u8) as char;
            let drive_letter = format!("{}:", letter);
            let root_path = format!("{}:\\", letter);
            let wide_root = to_wide_null(&root_path);

            let dtype = GetDriveTypeW(wide_root.as_ptr());
            if dtype <= 1 {
                continue;
            }

            let mut free_avail: u64 = 0;
            let mut total_bytes: u64 = 0;
            let mut free_bytes: u64 = 0;
            let ok = GetDiskFreeSpaceExW(
                wide_root.as_ptr(),
                &mut free_avail,
                &mut total_bytes,
                &mut free_bytes,
            );
            if ok == 0 || total_bytes == 0 {
                continue;
            }

            let mut vol_name = [0u16; 261];
            let mut fs_name = [0u16; 64];
            let mut serial: u32 = 0;
            let mut max_comp: u32 = 0;
            let mut flags: u32 = 0;
            let vol_ok = GetVolumeInformationW(
                wide_root.as_ptr(),
                vol_name.as_mut_ptr(),
                vol_name.len() as u32,
                &mut serial,
                &mut max_comp,
                &mut flags,
                fs_name.as_mut_ptr(),
                fs_name.len() as u32,
            );

            let label = if vol_ok != 0 {
                let s = from_wide_buf(&vol_name);
                if s.is_empty() {
                    if drive_letter == sys_drive {
                        "Disco Local".to_string()
                    } else {
                        "Volume Local".to_string()
                    }
                } else {
                    s
                }
            } else {
                "Disco Local".to_string()
            };

            let file_system = if vol_ok != 0 {
                let s = from_wide_buf(&fs_name);
                if s.is_empty() { "NTFS".to_string() } else { s }
            } else {
                "NTFS".to_string()
            };

            let drive_type = match dtype {
                DRIVE_FIXED => "Local",
                DRIVE_REMOVABLE => "Removível",
                DRIVE_REMOTE => "Rede",
                DRIVE_CDROM => "Óptico",
                DRIVE_RAMDISK => "RAMDisk",
                _ => "Outro",
            }
            .to_string();

            drives.push(StorageDriveInfo {
                root_path,
                is_system_drive: drive_letter == sys_drive,
                drive_letter,
                label,
                file_system,
                drive_type,
                total_bytes,
                free_bytes,
                used_bytes: total_bytes.saturating_sub(free_bytes),
            });
        }

        SetErrorMode(prev_mode);
    }

    drives
}

// ============================================================
// File Categorization & Safety Guardrails
// ============================================================

fn classify_file_category(name: &str, ext: &str, is_dir: bool) -> &'static str {
    if is_dir {
        return "folder";
    }
    let low_name = name.to_ascii_lowercase();
    if low_name == "pagefile.sys"
        || low_name == "hiberfil.sys"
        || low_name == "swapfile.sys"
        || ext == "sys"
        || ext == "dll"
        || ext == "drv"
        || ext == "mui"
        || ext == "cat"
        || ext == "wim"
        || ext == "esd"
    {
        return "system";
    }
    match ext {
        "mp4" | "mkv" | "avi" | "mov" | "wmv" | "flv" | "webm" | "m4v" | "mpg" | "mpeg"
        | "m2ts" | "vob" => "video",
        "zip" | "rar" | "7z" | "tar" | "gz" | "bz2" | "xz" | "iso" | "img" | "cab" | "vhd"
        | "vhdx" | "zst" => "archive",
        "exe" | "msi" | "msix" | "appx" | "msu" | "msp" | "bat" | "cmd" => "installer",
        "pak" | "rpf" | "vpk" | "ucas" | "utoc" | "bsa" | "ba2" | "wad" | "pck" | "forge"
        | "cas" | "sb" | "toc" | "bik" | "bk2" | "bank" | "uasset" | "umap" | "unity3d"
        | "assets" | "bundle" => "game",
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "svg" | "ico" | "tif" | "tiff"
        | "psd" | "ai" | "raw" | "cr2" | "nef" | "heic" | "avif" | "dds" | "tga" | "exr" => "image",
        "mp3" | "wav" | "flac" | "ogg" | "aac" | "m4a" | "wma" | "opus" | "aiff" | "awc" => "audio",
        "tmp" | "temp" | "log" | "dmp" | "bak" | "old" | "cache" | "etl" | "chk" | "crdownload"
        | "part" => "cache",
        "rs" | "ts" | "tsx" | "js" | "jsx" | "py" | "cpp" | "c" | "h" | "cs" | "java" | "go"
        | "json" | "xml" | "yaml" | "yml" | "toml" | "md" | "txt" | "pdf" | "doc" | "docx"
        | "xls" | "xlsx" | "ppt" | "pptx" | "sql" | "db" | "sqlite" | "csv" | "html" | "css" => {
            "code"
        }
        _ => "other",
    }
}

fn category_display_label(cat: &str) -> &'static str {
    match cat {
        "video" => "Vídeos & Clipes",
        "game" => "Dados de Jogos",
        "archive" => "Compactados & ISOs",
        "installer" => "Instaladores & Apps",
        "image" => "Imagens & Texturas",
        "audio" => "Áudio & Músicas",
        "cache" => "Cache, Logs & Temp",
        "code" => "Docs & Código",
        "system" => "Sistema & Bibliotecas",
        _ => "Outros Arquivos",
    }
}

/// Returns ("safe" | "caution" | "protected", Option<reason>)
pub fn classify_protection(path: &str) -> (&'static str, Option<&'static str>) {
    let norm = normalize_win_path(path);
    let up = norm.to_ascii_uppercase();

    // Never allow deleting a drive root
    if up.len() <= 3 && up.ends_with(":\\") {
        return ("protected", Some("Raiz do disco não pode ser excluída."));
    }

    let sys_drive = std::env::var("SystemDrive")
        .unwrap_or_else(|_| "C:".to_string())
        .trim()
        .to_ascii_uppercase();

    let file_name = Path::new(&up)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");

    // Critical root system files on any drive
    if matches!(
        file_name,
        "PAGEFILE.SYS"
            | "HIBERFIL.SYS"
            | "SWAPFILE.SYS"
            | "BOOTMGR"
            | "BOOTNXT"
            | "NTLDR"
            | "$RECYCLE.BIN"
            | "SYSTEM VOLUME INFORMATION"
    ) {
        return ("protected", Some("Arquivo ou pasta crítica do Windows."));
    }

    if up.contains("\\SYSTEM VOLUME INFORMATION") || up.contains("\\$RECYCLE.BIN") {
        return ("protected", Some("Área protegida do sistema de arquivos."));
    }

    let sys_prefix = format!("{}\\", sys_drive);
    if up.starts_with(&sys_prefix) {
        let rel = &up[sys_prefix.len()..];
        let protected_exact = [
            "WINDOWS",
            "WINDOWS\\SYSTEM32",
            "WINDOWS\\SYSWOW64",
            "WINDOWS\\WINSXS",
            "WINDOWS\\BOOT",
            "WINDOWS\\SERVICING",
            "WINDOWS\\SYSTEMAPPS",
            "PROGRAM FILES",
            "PROGRAM FILES (X86)",
            "PROGRAMDATA",
            "USERS",
            "BOOT",
            "RECOVERY",
            "EFI",
            "PERFLOGS",
        ];
        if protected_exact.contains(&rel) {
            return (
                "protected",
                Some("Pasta estrutural crítica do Windows."),
            );
        }

        let protected_subtrees = [
            "WINDOWS\\SYSTEM32\\",
            "WINDOWS\\SYSWOW64\\",
            "WINDOWS\\WINSXS\\",
            "WINDOWS\\BOOT\\",
            "WINDOWS\\SERVICING\\",
            "WINDOWS\\SYSTEMAPPS\\",
            "BOOT\\",
            "RECOVERY\\",
            "EFI\\",
        ];
        for p in protected_subtrees {
            if rel.starts_with(p) {
                return (
                    "protected",
                    Some("Arquivo interno essencial do Windows."),
                );
            }
        }

        // User profile root itself (C:\Users\<name>) is protected, though subfolders inside are fine
        if let Some(after_users) = rel.strip_prefix("USERS\\") {
            if !after_users.contains('\\') {
                return (
                    "protected",
                    Some("Pasta raiz do usuário (limpe subpastas como Downloads ou Temp)."),
                );
            }
        }

        // Caution zones (can be cleaned, e.g. old programs or Windows\Temp, but worth warning)
        if rel.starts_with("WINDOWS\\") {
            if rel.starts_with("WINDOWS\\TEMP")
                || rel.starts_with("WINDOWS\\SOFTWAREDISTRIBUTION\\DOWNLOAD")
                || rel.starts_with("WINDOWS\\PREFETCH")
            {
                return ("safe", None);
            }
            return (
                "caution",
                Some("Dentro da pasta Windows — verifique antes de excluir."),
            );
        }
        if rel.starts_with("PROGRAM FILES\\")
            || rel.starts_with("PROGRAM FILES (X86)\\")
            || rel.starts_with("PROGRAMDATA\\")
        {
            return (
                "caution",
                Some("Pasta de aplicativo instalado — prefira desinstalar se ainda usar."),
            );
        }
    }

    ("safe", None)
}

// ============================================================
// In-Memory Tree & Parallel Scanner
// ============================================================

struct InternalNode {
    name: String,
    is_dir: bool,
    size: u64,
    file_count: u64,
    dir_count: u64,
    modified_ts: u64,
    ext: String,
    children: Vec<InternalNode>,
}

impl InternalNode {
    fn sort_recursive(&mut self) {
        if self.children.len() > 1 {
            self.children.sort_unstable_by(|a, b| b.size.cmp(&a.size));
        }
        for child in &mut self.children {
            if child.is_dir {
                child.sort_recursive();
            }
        }
    }
}

struct CachedScan {
    scan_id: u64,
    root_path: String,
    root: InternalNode,
    skipped_dirs: u64,
    duration_ms: u64,
}

static SCAN_SEQ: AtomicU64 = AtomicU64::new(1);
static ACTIVE_CANCEL: OnceLock<Mutex<Option<Arc<AtomicBool>>>> = OnceLock::new();
static SCANS_CACHE: OnceLock<RwLock<HashMap<String, CachedScan>>> = OnceLock::new();

fn cancel_slot() -> &'static Mutex<Option<Arc<AtomicBool>>> {
    ACTIVE_CANCEL.get_or_init(|| Mutex::new(None))
}

fn scans_cache() -> &'static RwLock<HashMap<String, CachedScan>> {
    SCANS_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

pub fn cancel_active_scan() {
    if let Ok(mut guard) = cancel_slot().lock() {
        if let Some(flag) = guard.take() {
            flag.store(true, Ordering::Relaxed);
        }
    }
}

struct LiveBucket {
    name: String,
    is_dir: bool,
    ext: String,
    modified_ts: u64,
    live_bytes: AtomicU64,
    live_files: AtomicU64,
    live_dirs: AtomicU64,
    sub_buckets: Vec<Arc<LiveSubBucket>>,
    // For direct files at level 1 or completed sub-results when no sub_buckets
    direct_files: Mutex<Vec<InternalNode>>,
}

struct LiveSubBucket {
    name: String,
    is_dir: bool,
    ext: String,
    modified_ts: u64,
    live_bytes: AtomicU64,
    live_files: AtomicU64,
    live_dirs: AtomicU64,
    result_node: Mutex<Option<InternalNode>>,
}

struct WorkUnit {
    path: PathBuf,
    top_bucket: Arc<LiveBucket>,
    sub_bucket: Arc<LiveSubBucket>,
}

struct SharedScanCounters {
    scanned_bytes: AtomicU64,
    scanned_files: AtomicU64,
    scanned_dirs: AtomicU64,
    skipped_dirs: AtomicU64,
    current_path: Mutex<String>,
    dir_ticks: AtomicU64,
}

fn filetime_to_unix(ft: u64) -> u64 {
    (ft / 10_000_000).saturating_sub(11_644_473_600)
}

fn extract_ext(name: &str) -> String {
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && ext.len() <= 12 => ext.to_ascii_lowercase(),
        _ => String::new(),
    }
}

fn scan_dir_recursive(
    dir_path: &Path,
    name: String,
    modified_ts: u64,
    cancel: &AtomicBool,
    counters: &SharedScanCounters,
    top_bucket: &LiveBucket,
    sub_bucket: &LiveSubBucket,
) -> InternalNode {
    let mut node = InternalNode {
        name,
        is_dir: true,
        size: 0,
        file_count: 0,
        dir_count: 0,
        modified_ts,
        ext: String::new(),
        children: Vec::new(),
    };

    if cancel.load(Ordering::Relaxed) {
        return node;
    }

    let tick = counters.dir_ticks.fetch_add(1, Ordering::Relaxed);
    if tick % 96 == 0 {
        if let Ok(mut cur) = counters.current_path.try_lock() {
            *cur = dir_path.to_string_lossy().to_string();
        }
    }

    let entries = match fs::read_dir(dir_path) {
        Ok(rd) => rd,
        Err(_) => {
            counters.skipped_dirs.fetch_add(1, Ordering::Relaxed);
            return node;
        }
    };

    let mut local_bytes: u64 = 0;
    let mut local_files: u64 = 0;
    let mut local_dirs: u64 = 0;

    for entry_res in entries {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => continue,
        };
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };

        let attrs = meta.file_attributes();
        let is_dir = (attrs & FILE_ATTRIBUTE_DIRECTORY) != 0;
        let is_reparse = (attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0;

        // Skip directory junctions / symlinks / mount points to avoid loops and double-counting
        if is_dir && is_reparse {
            continue;
        }

        let child_name = entry.file_name().to_string_lossy().to_string();
        let child_mod = filetime_to_unix(meta.last_write_time());

        if is_dir {
            local_dirs += 1;
            let child_path = entry.path();
            let child_node = scan_dir_recursive(
                &child_path,
                child_name,
                child_mod,
                cancel,
                counters,
                top_bucket,
                sub_bucket,
            );
            node.size = node.size.saturating_add(child_node.size);
            node.file_count = node.file_count.saturating_add(child_node.file_count);
            node.dir_count = node.dir_count.saturating_add(child_node.dir_count + 1);
            node.children.push(child_node);
        } else {
            // OneDrive / cloud-only unpinned files occupy 0 bytes locally
            let is_cloud_only = (attrs & FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS) != 0
                || (attrs & FILE_ATTRIBUTE_RECALL_ON_OPEN) != 0;
            let file_size = if is_cloud_only { 0 } else { meta.file_size() };
            let ext = extract_ext(&child_name);

            local_bytes = local_bytes.saturating_add(file_size);
            local_files += 1;
            node.size = node.size.saturating_add(file_size);
            node.file_count += 1;

            node.children.push(InternalNode {
                name: child_name,
                is_dir: false,
                size: file_size,
                file_count: 1,
                dir_count: 0,
                modified_ts: child_mod,
                ext,
                children: Vec::new(),
            });
        }
    }

    if local_bytes > 0 {
        counters.scanned_bytes.fetch_add(local_bytes, Ordering::Relaxed);
        top_bucket.live_bytes.fetch_add(local_bytes, Ordering::Relaxed);
        sub_bucket.live_bytes.fetch_add(local_bytes, Ordering::Relaxed);
    }
    if local_files > 0 {
        counters.scanned_files.fetch_add(local_files, Ordering::Relaxed);
        top_bucket.live_files.fetch_add(local_files, Ordering::Relaxed);
        sub_bucket.live_files.fetch_add(local_files, Ordering::Relaxed);
    }
    if local_dirs > 0 {
        counters.scanned_dirs.fetch_add(local_dirs, Ordering::Relaxed);
        top_bucket.live_dirs.fetch_add(local_dirs, Ordering::Relaxed);
        sub_bucket.live_dirs.fetch_add(local_dirs, Ordering::Relaxed);
    }

    node
}

fn build_live_preview_dto(root_path: &str, buckets: &[Arc<LiveBucket>]) -> StorageNodeDto {
    let mut children: Vec<StorageNodeDto> = Vec::new();
    let mut total_bytes: u64 = 0;
    let mut total_files: u64 = 0;
    let mut total_dirs: u64 = 0;

    for b in buckets {
        let b_size = b.live_bytes.load(Ordering::Relaxed);
        let b_files = b.live_files.load(Ordering::Relaxed);
        let b_dirs = b.live_dirs.load(Ordering::Relaxed);
        total_bytes = total_bytes.saturating_add(b_size);
        total_files = total_files.saturating_add(b_files);
        total_dirs = total_dirs.saturating_add(b_dirs + if b.is_dir { 1 } else { 0 });

        if b_size == 0 && b_files == 0 {
            continue;
        }

        let b_path = join_win_path(root_path, &b.name);
        let (prot, reason) = classify_protection(&b_path);
        let cat = classify_file_category(&b.name, &b.ext, b.is_dir).to_string();

        let mut sub_dtos: Vec<StorageNodeDto> = Vec::new();
        if b.is_dir {
            for sb in &b.sub_buckets {
                let sb_size = sb.live_bytes.load(Ordering::Relaxed);
                if sb_size == 0 {
                    continue;
                }
                let sb_path = join_win_path(&b_path, &sb.name);
                let (sp, sr) = classify_protection(&sb_path);
                let scat = classify_file_category(&sb.name, &sb.ext, sb.is_dir).to_string();
                sub_dtos.push(StorageNodeDto {
                    name: sb.name.clone(),
                    path: sb_path,
                    is_dir: sb.is_dir,
                    size_bytes: sb_size,
                    file_count: sb.live_files.load(Ordering::Relaxed),
                    dir_count: sb.live_dirs.load(Ordering::Relaxed),
                    ext: sb.ext.clone(),
                    category: scat,
                    modified_ts: sb.modified_ts,
                    protection: sp.to_string(),
                    protection_reason: sr.map(|s| s.to_string()),
                    is_grouped: false,
                    grouped_count: 0,
                    children: Vec::new(),
                });
            }
            sub_dtos.sort_unstable_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
            if sub_dtos.len() > 24 {
                let tail = sub_dtos.split_off(24);
                let other_bytes: u64 = tail.iter().map(|n| n.size_bytes).sum();
                let other_files: u64 = tail.iter().map(|n| n.file_count).sum();
                if other_bytes > 0 {
                    sub_dtos.push(StorageNodeDto {
                        name: format!("Outros {} itens", tail.len()),
                        path: format!("{}::__grouped__", b_path),
                        is_dir: false,
                        size_bytes: other_bytes,
                        file_count: other_files,
                        dir_count: 0,
                        ext: String::new(),
                        category: "grouped".to_string(),
                        modified_ts: 0,
                        protection: "safe".to_string(),
                        protection_reason: None,
                        is_grouped: true,
                        grouped_count: tail.len() as u64,
                        children: Vec::new(),
                    });
                }
            }
        }

        children.push(StorageNodeDto {
            name: b.name.clone(),
            path: b_path,
            is_dir: b.is_dir,
            size_bytes: b_size,
            file_count: b_files,
            dir_count: b_dirs,
            ext: b.ext.clone(),
            category: cat,
            modified_ts: b.modified_ts,
            protection: prot.to_string(),
            protection_reason: reason.map(|s| s.to_string()),
            is_grouped: false,
            grouped_count: 0,
            children: sub_dtos,
        });
    }

    children.sort_unstable_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    if children.len() > 42 {
        let tail = children.split_off(42);
        let other_bytes: u64 = tail.iter().map(|n| n.size_bytes).sum();
        let other_files: u64 = tail.iter().map(|n| n.file_count).sum();
        if other_bytes > 0 {
            children.push(StorageNodeDto {
                name: format!("Outros {} itens", tail.len()),
                path: format!("{}::__grouped__", root_path),
                is_dir: false,
                size_bytes: other_bytes,
                file_count: other_files,
                dir_count: 0,
                ext: String::new(),
                category: "grouped".to_string(),
                modified_ts: 0,
                protection: "safe".to_string(),
                protection_reason: None,
                is_grouped: true,
                grouped_count: tail.len() as u64,
                children: Vec::new(),
            });
        }
    }

    let root_name = Path::new(root_path)
        .file_name()
        .and_then(|s| s.to_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| root_path.trim_end_matches('\\').to_string());

    StorageNodeDto {
        name: root_name,
        path: root_path.to_string(),
        is_dir: true,
        size_bytes: total_bytes,
        file_count: total_files,
        dir_count: total_dirs,
        ext: String::new(),
        category: "folder".to_string(),
        modified_ts: 0,
        protection: "protected".to_string(),
        protection_reason: Some("Raiz do escaneamento.".to_string()),
        is_grouped: false,
        grouped_count: 0,
        children,
    }
}

pub fn scan_disk_blocking(
    app: &AppHandle,
    raw_root_path: &str,
    force_rescan: bool,
) -> Result<StorageSubtreeResponse, String> {
    let root_path = normalize_win_path(raw_root_path);
    let cache_key = root_path.to_ascii_uppercase();

    if !Path::new(&root_path).exists() {
        return Err(format!("Caminho não encontrado: {}", root_path));
    }

    if !force_rescan {
        if let Ok(cache) = scans_cache().read() {
            if cache.contains_key(&cache_key) {
                drop(cache);
                return get_storage_subtree(&root_path, &root_path, 2, None, None, None);
            }
        }
    }

    // Cancel any previous running scan
    cancel_active_scan();
    let cancel_flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut slot) = cancel_slot().lock() {
        *slot = Some(cancel_flag.clone());
    }

    let scan_id = SCAN_SEQ.fetch_add(1, Ordering::Relaxed);
    let started = Instant::now();
    emit_log(
        app,
        "info",
        "Armazenamento",
        format!("Iniciando varredura paralela em {}...", root_path),
    );

    let counters = Arc::new(SharedScanCounters {
        scanned_bytes: AtomicU64::new(0),
        scanned_files: AtomicU64::new(0),
        scanned_dirs: AtomicU64::new(0),
        skipped_dirs: AtomicU64::new(0),
        current_path: Mutex::new(root_path.clone()),
        dir_ticks: AtomicU64::new(0),
    });

    // Step 1: Expand depth 0 and depth 1 into fine-grained parallel work units
    let mut top_buckets: Vec<Arc<LiveBucket>> = Vec::new();
    let mut work_queue: VecDeque<WorkUnit> = VecDeque::new();

    let top_rd = fs::read_dir(&root_path)
        .map_err(|e| format!("Sem permissão para ler {}: {}", root_path, e))?;

    for entry_res in top_rd {
        if cancel_flag.load(Ordering::Relaxed) {
            break;
        }
        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => continue,
        };
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let attrs = meta.file_attributes();
        let is_dir = (attrs & FILE_ATTRIBUTE_DIRECTORY) != 0;
        let is_reparse = (attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0;
        if is_dir && is_reparse {
            continue;
        }

        let name = entry.file_name().to_string_lossy().to_string();
        let mod_ts = filetime_to_unix(meta.last_write_time());

        if !is_dir {
            let is_cloud_only = (attrs & FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS) != 0
                || (attrs & FILE_ATTRIBUTE_RECALL_ON_OPEN) != 0;
            let sz = if is_cloud_only { 0 } else { meta.file_size() };
            let ext = extract_ext(&name);
            counters.scanned_bytes.fetch_add(sz, Ordering::Relaxed);
            counters.scanned_files.fetch_add(1, Ordering::Relaxed);

            top_buckets.push(Arc::new(LiveBucket {
                name,
                is_dir: false,
                ext,
                modified_ts: mod_ts,
                live_bytes: AtomicU64::new(sz),
                live_files: AtomicU64::new(1),
                live_dirs: AtomicU64::new(0),
                sub_buckets: Vec::new(),
                direct_files: Mutex::new(Vec::new()),
            }));
        } else {
            counters.scanned_dirs.fetch_add(1, Ordering::Relaxed);
            let dir_path = entry.path();
            let mut sub_buckets: Vec<Arc<LiveSubBucket>> = Vec::new();
            let mut direct_files: Vec<InternalNode> = Vec::new();
            let mut init_bytes: u64 = 0;
            let mut init_files: u64 = 0;
            let mut init_dirs: u64 = 0;

            let mut pending_sub_work: Vec<(PathBuf, Arc<LiveSubBucket>)> = Vec::new();

            match fs::read_dir(&dir_path) {
                Ok(sub_rd) => {
                    for sub_res in sub_rd {
                        let sub_entry = match sub_res {
                            Ok(e) => e,
                            Err(_) => continue,
                        };
                        let sub_meta = match sub_entry.metadata() {
                            Ok(m) => m,
                            Err(_) => continue,
                        };
                        let sub_attrs = sub_meta.file_attributes();
                        let sub_is_dir = (sub_attrs & FILE_ATTRIBUTE_DIRECTORY) != 0;
                        let sub_reparse = (sub_attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0;
                        if sub_is_dir && sub_reparse {
                            continue;
                        }
                        let sub_name = sub_entry.file_name().to_string_lossy().to_string();
                        let sub_mod = filetime_to_unix(sub_meta.last_write_time());

                        if sub_is_dir {
                            init_dirs += 1;
                            counters.scanned_dirs.fetch_add(1, Ordering::Relaxed);
                            let sb = Arc::new(LiveSubBucket {
                                name: sub_name,
                                is_dir: true,
                                ext: String::new(),
                                modified_ts: sub_mod,
                                live_bytes: AtomicU64::new(0),
                                live_files: AtomicU64::new(0),
                                live_dirs: AtomicU64::new(0),
                                result_node: Mutex::new(None),
                            });
                            sub_buckets.push(sb.clone());
                            pending_sub_work.push((sub_entry.path(), sb));
                        } else {
                            let is_cloud = (sub_attrs & FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS) != 0
                                || (sub_attrs & FILE_ATTRIBUTE_RECALL_ON_OPEN) != 0;
                            let sz = if is_cloud { 0 } else { sub_meta.file_size() };
                            let ext = extract_ext(&sub_name);
                            init_bytes = init_bytes.saturating_add(sz);
                            init_files += 1;
                            counters.scanned_bytes.fetch_add(sz, Ordering::Relaxed);
                            counters.scanned_files.fetch_add(1, Ordering::Relaxed);

                            let sb = Arc::new(LiveSubBucket {
                                name: sub_name.clone(),
                                is_dir: false,
                                ext: ext.clone(),
                                modified_ts: sub_mod,
                                live_bytes: AtomicU64::new(sz),
                                live_files: AtomicU64::new(1),
                                live_dirs: AtomicU64::new(0),
                                result_node: Mutex::new(None),
                            });
                            sub_buckets.push(sb);
                            direct_files.push(InternalNode {
                                name: sub_name,
                                is_dir: false,
                                size: sz,
                                file_count: 1,
                                dir_count: 0,
                                modified_ts: sub_mod,
                                ext,
                                children: Vec::new(),
                            });
                        }
                    }
                }
                Err(_) => {
                    counters.skipped_dirs.fetch_add(1, Ordering::Relaxed);
                }
            }

            let tb = Arc::new(LiveBucket {
                name,
                is_dir: true,
                ext: String::new(),
                modified_ts: mod_ts,
                live_bytes: AtomicU64::new(init_bytes),
                live_files: AtomicU64::new(init_files),
                live_dirs: AtomicU64::new(init_dirs),
                sub_buckets,
                direct_files: Mutex::new(direct_files),
            });

            for (sub_path, sb) in pending_sub_work {
                work_queue.push_back(WorkUnit {
                    path: sub_path,
                    top_bucket: tb.clone(),
                    sub_bucket: sb,
                });
            }

            top_buckets.push(tb);
        }
    }

    // Step 2: Spawn parallel worker threads
    let queue_arc = Arc::new(Mutex::new(work_queue));
    let num_workers = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(6)
        .clamp(4, 12);
    let active_workers = Arc::new(AtomicUsize::new(num_workers));

    let mut handles = Vec::with_capacity(num_workers);
    for _ in 0..num_workers {
        let q = queue_arc.clone();
        let c_flag = cancel_flag.clone();
        let c_cnt = counters.clone();
        let aw = active_workers.clone();

        handles.push(std::thread::spawn(move || {
            loop {
                if c_flag.load(Ordering::Relaxed) {
                    break;
                }
                let unit = {
                    let mut guard = match q.lock() {
                        Ok(g) => g,
                        Err(_) => break,
                    };
                    guard.pop_front()
                };
                let Some(unit) = unit else {
                    break;
                };

                let node = scan_dir_recursive(
                    &unit.path,
                    unit.sub_bucket.name.clone(),
                    unit.sub_bucket.modified_ts,
                    &c_flag,
                    &c_cnt,
                    &unit.top_bucket,
                    &unit.sub_bucket,
                );
                if let Ok(mut res) = unit.sub_bucket.result_node.lock() {
                    *res = Some(node);
                };
            }
            aw.fetch_sub(1, Ordering::Relaxed);
        }));
    }

    // Step 3: Live SpaceSniffer-style progress emitter loop (every 220ms)
    let mut last_emit = Instant::now() - Duration::from_millis(300);
    while active_workers.load(Ordering::Relaxed) > 0 {
        if last_emit.elapsed() >= Duration::from_millis(220) {
            last_emit = Instant::now();
            let cur_path = counters
                .current_path
                .lock()
                .map(|s| s.clone())
                .unwrap_or_default();
            let preview = build_live_preview_dto(&root_path, &top_buckets);
            let _ = app.emit(
                "storage-scan-progress",
                StorageScanProgress {
                    scan_id,
                    root_path: root_path.clone(),
                    scanned_bytes: counters.scanned_bytes.load(Ordering::Relaxed),
                    scanned_files: counters.scanned_files.load(Ordering::Relaxed),
                    scanned_dirs: counters.scanned_dirs.load(Ordering::Relaxed),
                    skipped_dirs: counters.skipped_dirs.load(Ordering::Relaxed),
                    current_path: cur_path,
                    elapsed_ms: started.elapsed().as_millis() as u64,
                    done: false,
                    cancelled: false,
                    preview_root: Some(preview),
                },
            );
        }
        std::thread::sleep(Duration::from_millis(45));
    }

    for h in handles {
        let _ = h.join();
    }

    let elapsed_ms = started.elapsed().as_millis() as u64;

    if cancel_flag.load(Ordering::Relaxed) {
        let _ = app.emit(
            "storage-scan-progress",
            StorageScanProgress {
                scan_id,
                root_path: root_path.clone(),
                scanned_bytes: counters.scanned_bytes.load(Ordering::Relaxed),
                scanned_files: counters.scanned_files.load(Ordering::Relaxed),
                scanned_dirs: counters.scanned_dirs.load(Ordering::Relaxed),
                skipped_dirs: counters.skipped_dirs.load(Ordering::Relaxed),
                current_path: String::new(),
                elapsed_ms,
                done: true,
                cancelled: true,
                preview_root: None,
            },
        );
        return Err("Varredura cancelada pelo usuário.".to_string());
    }

    // Step 4: Assemble final full-depth InternalNode tree
    let root_name = Path::new(&root_path)
        .file_name()
        .and_then(|s| s.to_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| root_path.trim_end_matches('\\').to_string());

    let mut root_node = InternalNode {
        name: root_name,
        is_dir: true,
        size: 0,
        file_count: 0,
        dir_count: 0,
        modified_ts: 0,
        ext: String::new(),
        children: Vec::with_capacity(top_buckets.len()),
    };

    for tb in top_buckets {
        if !tb.is_dir {
            let sz = tb.live_bytes.load(Ordering::Relaxed);
            root_node.size = root_node.size.saturating_add(sz);
            root_node.file_count += 1;
            root_node.children.push(InternalNode {
                name: tb.name.clone(),
                is_dir: false,
                size: sz,
                file_count: 1,
                dir_count: 0,
                modified_ts: tb.modified_ts,
                ext: tb.ext.clone(),
                children: Vec::new(),
            });
        } else {
            let mut dir_node = InternalNode {
                name: tb.name.clone(),
                is_dir: true,
                size: 0,
                file_count: 0,
                dir_count: 0,
                modified_ts: tb.modified_ts,
                ext: String::new(),
                children: Vec::new(),
            };

            if let Ok(mut df) = tb.direct_files.lock() {
                for f in df.drain(..) {
                    dir_node.size = dir_node.size.saturating_add(f.size);
                    dir_node.file_count += 1;
                    dir_node.children.push(f);
                }
            }

            for sb in &tb.sub_buckets {
                if !sb.is_dir {
                    continue;
                }
                if let Ok(mut rn) = sb.result_node.lock() {
                    if let Some(sub_node) = rn.take() {
                        dir_node.size = dir_node.size.saturating_add(sub_node.size);
                        dir_node.file_count = dir_node.file_count.saturating_add(sub_node.file_count);
                        dir_node.dir_count = dir_node.dir_count.saturating_add(sub_node.dir_count + 1);
                        dir_node.children.push(sub_node);
                    }
                }
            }

            root_node.size = root_node.size.saturating_add(dir_node.size);
            root_node.file_count = root_node.file_count.saturating_add(dir_node.file_count);
            root_node.dir_count = root_node.dir_count.saturating_add(dir_node.dir_count + 1);
            root_node.children.push(dir_node);
        }
    }

    root_node.sort_recursive();

    let skipped_dirs = counters.skipped_dirs.load(Ordering::Relaxed);
    let final_bytes = root_node.size;
    let final_files = root_node.file_count;
    let final_dirs = root_node.dir_count;

    if let Ok(mut cache) = scans_cache().write() {
        cache.insert(
            cache_key,
            CachedScan {
                scan_id,
                root_path: root_path.clone(),
                root: root_node,
                skipped_dirs,
                duration_ms: elapsed_ms,
            },
        );
    }

    let _ = app.emit(
        "storage-scan-progress",
        StorageScanProgress {
            scan_id,
            root_path: root_path.clone(),
            scanned_bytes: final_bytes,
            scanned_files: final_files,
            scanned_dirs: final_dirs,
            skipped_dirs,
            current_path: String::new(),
            elapsed_ms,
            done: true,
            cancelled: false,
            preview_root: None,
        },
    );

    emit_log(
        app,
        "success",
        "Armazenamento",
        format!(
            "Varredura em {} concluída em {:.1}s ({} arquivos, {:.2} GB mapeados).",
            root_path,
            elapsed_ms as f64 / 1000.0,
            final_files,
            final_bytes as f64 / 1_073_741_824.0
        ),
    );

    get_storage_subtree(&root_path, &root_path, 2, None, None, None)
}

// ============================================================
// Instant Subtree Querying, Filtering, Largest Files & Stats
// ============================================================

struct FilterSpec {
    query: Option<String>,
    category: Option<String>,
    min_size: u64,
}

impl FilterSpec {
    fn is_active(&self) -> bool {
        self.query.is_some() || self.category.is_some() || self.min_size > 0
    }

    fn matches_file(&self, node: &InternalNode, full_path_lower: &str) -> bool {
        if node.size < self.min_size {
            return false;
        }
        if let Some(ref cat) = self.category {
            let c = classify_file_category(&node.name, &node.ext, false);
            if c != cat.as_str() {
                return false;
            }
        }
        if let Some(ref q) = self.query {
            if !full_path_lower.contains(q.as_str()) {
                return false;
            }
        }
        true
    }
}

fn find_node_and_breadcrumbs<'a>(
    root: &'a InternalNode,
    root_path: &str,
    target_path: &str,
) -> Option<(&'a InternalNode, Vec<StorageBreadcrumb>)> {
    let norm_root = normalize_win_path(root_path);
    let norm_target = normalize_win_path(target_path);

    let mut crumbs = vec![StorageBreadcrumb {
        name: root.name.clone(),
        path: norm_root.clone(),
        size_bytes: root.size,
    }];

    if norm_root.eq_ignore_ascii_case(&norm_target) {
        return Some((root, crumbs));
    }

    let root_prefix = if norm_root.ends_with('\\') {
        norm_root.clone()
    } else {
        format!("{}\\", norm_root)
    };

    if norm_target.len() < root_prefix.len()
        || !norm_target[..root_prefix.len()].eq_ignore_ascii_case(&root_prefix)
    {
        return Some((root, crumbs));
    }

    let rel = &norm_target[root_prefix.len()..];
    let mut cur = root;
    let mut cur_path = norm_root;

    for seg in rel.split('\\').filter(|s| !s.is_empty()) {
        if let Some(next) = cur
            .children
            .iter()
            .find(|c| c.name.eq_ignore_ascii_case(seg))
        {
            cur_path = join_win_path(&cur_path, &next.name);
            crumbs.push(StorageBreadcrumb {
                name: next.name.clone(),
                path: cur_path.clone(),
                size_bytes: next.size,
            });
            cur = next;
        } else {
            return Some((cur, crumbs));
        }
    }

    Some((cur, crumbs))
}

fn node_to_dto_unfiltered(
    node: &InternalNode,
    path: &str,
    depth: u8,
    max_depth: u8,
) -> StorageNodeDto {
    let (prot, reason) = classify_protection(path);
    let cat = classify_file_category(&node.name, &node.ext, node.is_dir).to_string();

    let mut dto_children = Vec::new();
    if node.is_dir && depth < max_depth && !node.children.is_empty() {
        let max_items: usize = match depth {
            0 => 56,
            1 => 24,
            2 => 12,
            _ => 8,
        };
        let min_share: f64 = match depth {
            0 => 0.0018,
            1 => 0.008,
            _ => 0.025,
        };
        let min_bytes = ((node.size as f64) * min_share) as u64;

        let mut grouped_bytes: u64 = 0;
        let mut grouped_files: u64 = 0;
        let mut grouped_count: u64 = 0;

        for (idx, child) in node.children.iter().enumerate() {
            if child.size == 0 {
                continue;
            }
            let keep = idx < 10 || (dto_children.len() < max_items && child.size >= min_bytes);
            if keep {
                let cpath = join_win_path(path, &child.name);
                dto_children.push(node_to_dto_unfiltered(child, &cpath, depth + 1, max_depth));
            } else {
                grouped_bytes = grouped_bytes.saturating_add(child.size);
                grouped_files = grouped_files.saturating_add(child.file_count);
                grouped_count += 1;
            }
        }

        if grouped_bytes > 0 && grouped_count > 0 {
            dto_children.push(StorageNodeDto {
                name: format!("Outros {} itens", grouped_count),
                path: format!("{}::__grouped__", path),
                is_dir: false,
                size_bytes: grouped_bytes,
                file_count: grouped_files,
                dir_count: 0,
                ext: String::new(),
                category: "grouped".to_string(),
                modified_ts: 0,
                protection: "safe".to_string(),
                protection_reason: None,
                is_grouped: true,
                grouped_count,
                children: Vec::new(),
            });
        }
    }

    StorageNodeDto {
        name: node.name.clone(),
        path: path.to_string(),
        is_dir: node.is_dir,
        size_bytes: node.size,
        file_count: node.file_count,
        dir_count: node.dir_count,
        ext: node.ext.clone(),
        category: cat,
        modified_ts: node.modified_ts,
        protection: prot.to_string(),
        protection_reason: reason.map(|s| s.to_string()),
        is_grouped: false,
        grouped_count: 0,
        children: dto_children,
    }
}

/// Computes filtered recursive size + builds pruned DTO in a single pass
fn build_filtered_dto(
    node: &InternalNode,
    path: &str,
    depth: u8,
    max_depth: u8,
    filter: &FilterSpec,
) -> Option<StorageNodeDto> {
    if !node.is_dir {
        let low = path.to_ascii_lowercase();
        if !filter.matches_file(node, &low) {
            return None;
        }
        let (prot, reason) = classify_protection(path);
        let cat = classify_file_category(&node.name, &node.ext, false).to_string();
        return Some(StorageNodeDto {
            name: node.name.clone(),
            path: path.to_string(),
            is_dir: false,
            size_bytes: node.size,
            file_count: 1,
            dir_count: 0,
            ext: node.ext.clone(),
            category: cat,
            modified_ts: node.modified_ts,
            protection: prot.to_string(),
            protection_reason: reason.map(|s| s.to_string()),
            is_grouped: false,
            grouped_count: 0,
            children: Vec::new(),
        });
    }

    let mut matched_bytes: u64 = 0;
    let mut matched_files: u64 = 0;
    let mut matched_dirs: u64 = 0;
    let mut child_dtos: Vec<StorageNodeDto> = Vec::new();

    for child in &node.children {
        let cpath = join_win_path(path, &child.name);
        if depth < max_depth {
            if let Some(cdto) = build_filtered_dto(child, &cpath, depth + 1, max_depth, filter) {
                matched_bytes = matched_bytes.saturating_add(cdto.size_bytes);
                matched_files = matched_files.saturating_add(cdto.file_count);
                matched_dirs = matched_dirs.saturating_add(cdto.dir_count + if cdto.is_dir { 1 } else { 0 });
                child_dtos.push(cdto);
            }
        } else {
            let (b, f, d) = sum_filtered_subtree(child, &cpath, filter);
            if b > 0 || f > 0 {
                matched_bytes = matched_bytes.saturating_add(b);
                matched_files = matched_files.saturating_add(f);
                matched_dirs = matched_dirs.saturating_add(d);
            }
        }
    }

    if matched_files == 0 && depth > 0 {
        return None;
    }

    if !child_dtos.is_empty() {
        child_dtos.sort_unstable_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
        let limit = if depth == 0 { 52 } else { 20 };
        if child_dtos.len() > limit {
            let tail = child_dtos.split_off(limit);
            let gb: u64 = tail.iter().map(|n| n.size_bytes).sum();
            let gf: u64 = tail.iter().map(|n| n.file_count).sum();
            if gb > 0 {
                child_dtos.push(StorageNodeDto {
                    name: format!("Outros {} itens", tail.len()),
                    path: format!("{}::__grouped__", path),
                    is_dir: false,
                    size_bytes: gb,
                    file_count: gf,
                    dir_count: 0,
                    ext: String::new(),
                    category: "grouped".to_string(),
                    modified_ts: 0,
                    protection: "safe".to_string(),
                    protection_reason: None,
                    is_grouped: true,
                    grouped_count: tail.len() as u64,
                    children: Vec::new(),
                });
            }
        }
    }

    let (prot, reason) = classify_protection(path);
    Some(StorageNodeDto {
        name: node.name.clone(),
        path: path.to_string(),
        is_dir: true,
        size_bytes: matched_bytes,
        file_count: matched_files,
        dir_count: matched_dirs,
        ext: String::new(),
        category: "folder".to_string(),
        modified_ts: node.modified_ts,
        protection: prot.to_string(),
        protection_reason: reason.map(|s| s.to_string()),
        is_grouped: false,
        grouped_count: 0,
        children: child_dtos,
    })
}

fn sum_filtered_subtree(node: &InternalNode, path: &str, filter: &FilterSpec) -> (u64, u64, u64) {
    if !node.is_dir {
        let low = path.to_ascii_lowercase();
        if filter.matches_file(node, &low) {
            return (node.size, 1, 0);
        }
        return (0, 0, 0);
    }
    let mut b = 0u64;
    let mut f = 0u64;
    let mut d = 0u64;
    for child in &node.children {
        let cpath = join_win_path(path, &child.name);
        let (cb, cf, cd) = sum_filtered_subtree(child, &cpath, filter);
        if cf > 0 {
            b = b.saturating_add(cb);
            f = f.saturating_add(cf);
            d = d.saturating_add(cd + if child.is_dir { 1 } else { 0 });
        }
    }
    (b, f, d)
}

fn collect_stats_and_largest(
    node: &InternalNode,
    path: &str,
    filter: &FilterSpec,
    cat_map: &mut HashMap<&'static str, (u64, u64)>,
    top_files: &mut Vec<(u64, String, String, String, u64)>, // (size, name, path, ext, mod_ts)
    top_limit: usize,
) {
    if !node.is_dir {
        if filter.is_active() {
            let low = path.to_ascii_lowercase();
            if !filter.matches_file(node, &low) {
                return;
            }
        }
        let cat = classify_file_category(&node.name, &node.ext, false);
        let entry = cat_map.entry(cat).or_insert((0, 0));
        entry.0 = entry.0.saturating_add(node.size);
        entry.1 += 1;

        if node.size > 0 {
            if top_files.len() < top_limit {
                top_files.push((
                    node.size,
                    node.name.clone(),
                    path.to_string(),
                    node.ext.clone(),
                    node.modified_ts,
                ));
                if top_files.len() == top_limit {
                    top_files.sort_unstable_by(|a, b| b.0.cmp(&a.0));
                }
            } else if let Some(last) = top_files.last() {
                if node.size > last.0 {
                    top_files.pop();
                    let pos = top_files
                        .binary_search_by(|probe| node.size.cmp(&probe.0))
                        .unwrap_or_else(|e| e);
                    top_files.insert(
                        pos,
                        (
                            node.size,
                            node.name.clone(),
                            path.to_string(),
                            node.ext.clone(),
                            node.modified_ts,
                        ),
                    );
                }
            }
        }
        return;
    }

    for child in &node.children {
        let cpath = join_win_path(path, &child.name);
        collect_stats_and_largest(child, &cpath, filter, cat_map, top_files, top_limit);
    }
}

pub fn get_storage_subtree(
    raw_scan_root: &str,
    raw_target_path: &str,
    max_depth: u8,
    search_query: Option<String>,
    category_filter: Option<String>,
    min_size_bytes: Option<u64>,
) -> Result<StorageSubtreeResponse, String> {
    let scan_root = normalize_win_path(raw_scan_root);
    let cache_key = scan_root.to_ascii_uppercase();
    let target_path = normalize_win_path(raw_target_path);
    let depth = max_depth.clamp(1, 3);

    let filter = FilterSpec {
        query: search_query
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty()),
        category: category_filter
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty() && s != "all"),
        min_size: min_size_bytes.unwrap_or(0),
    };

    let cache = scans_cache()
        .read()
        .map_err(|_| "Erro interno ao acessar cache de disco.".to_string())?;
    let scan = cache
        .get(&cache_key)
        .ok_or_else(|| format!("Disco {} ainda não foi escaneado.", scan_root))?;

    let (target_node, breadcrumbs) = find_node_and_breadcrumbs(&scan.root, &scan.root_path, &target_path)
        .ok_or_else(|| format!("Caminho não encontrado no mapa: {}", target_path))?;

    let resolved_path = breadcrumbs
        .last()
        .map(|b| b.path.clone())
        .unwrap_or_else(|| scan.root_path.clone());

    let root_dto = if filter.is_active() {
        build_filtered_dto(target_node, &resolved_path, 0, depth, &filter).unwrap_or_else(|| {
            StorageNodeDto {
                name: target_node.name.clone(),
                path: resolved_path.clone(),
                is_dir: true,
                size_bytes: 0,
                file_count: 0,
                dir_count: 0,
                ext: String::new(),
                category: "folder".to_string(),
                modified_ts: target_node.modified_ts,
                protection: "safe".to_string(),
                protection_reason: None,
                is_grouped: false,
                grouped_count: 0,
                children: Vec::new(),
            }
        })
    } else {
        node_to_dto_unfiltered(target_node, &resolved_path, 0, depth)
    };

    // Direct children list (up to 250)
    let direct_children: Vec<StorageNodeDto> = if filter.is_active() {
        root_dto
            .children
            .iter()
            .filter(|c| !c.is_grouped)
            .cloned()
            .collect()
    } else {
        target_node
            .children
            .iter()
            .take(250)
            .map(|c| {
                let cpath = join_win_path(&resolved_path, &c.name);
                let (prot, reason) = classify_protection(&cpath);
                let cat = classify_file_category(&c.name, &c.ext, c.is_dir).to_string();
                StorageNodeDto {
                    name: c.name.clone(),
                    path: cpath,
                    is_dir: c.is_dir,
                    size_bytes: c.size,
                    file_count: c.file_count,
                    dir_count: c.dir_count,
                    ext: c.ext.clone(),
                    category: cat,
                    modified_ts: c.modified_ts,
                    protection: prot.to_string(),
                    protection_reason: reason.map(|s| s.to_string()),
                    is_grouped: false,
                    grouped_count: 0,
                    children: Vec::new(),
                }
            })
            .collect()
    };

    // Category breakdown + Top 40 largest individual files
    let mut cat_map: HashMap<&'static str, (u64, u64)> = HashMap::new();
    let mut top_files: Vec<(u64, String, String, String, u64)> = Vec::with_capacity(40);
    collect_stats_and_largest(
        target_node,
        &resolved_path,
        &filter,
        &mut cat_map,
        &mut top_files,
        40,
    );
    top_files.sort_unstable_by(|a, b| b.0.cmp(&a.0));

    let largest_files: Vec<StorageNodeDto> = top_files
        .into_iter()
        .map(|(size, name, path, ext, mod_ts)| {
            let (prot, reason) = classify_protection(&path);
            let cat = classify_file_category(&name, &ext, false).to_string();
            StorageNodeDto {
                name,
                path,
                is_dir: false,
                size_bytes: size,
                file_count: 1,
                dir_count: 0,
                ext,
                category: cat,
                modified_ts: mod_ts,
                protection: prot.to_string(),
                protection_reason: reason.map(|s| s.to_string()),
                is_grouped: false,
                grouped_count: 0,
                children: Vec::new(),
            }
        })
        .collect();

    let total_cat_bytes: u64 = cat_map.values().map(|v| v.0).sum();
    let mut category_stats: Vec<StorageExtensionStat> = cat_map
        .into_iter()
        .filter(|(_, (sz, _))| *sz > 0)
        .map(|(cat, (sz, cnt))| StorageExtensionStat {
            category: cat.to_string(),
            label: category_display_label(cat).to_string(),
            size_bytes: sz,
            file_count: cnt,
            percent: if total_cat_bytes > 0 {
                (sz as f64 / total_cat_bytes as f64) * 100.0
            } else {
                0.0
            },
        })
        .collect();
    category_stats.sort_unstable_by(|a, b| b.size_bytes.cmp(&a.size_bytes));

    let (drive_total_bytes, drive_free_bytes) = query_drive_space(&scan.root_path);

    Ok(StorageSubtreeResponse {
        scan_id: scan.scan_id,
        scan_root: scan.root_path.clone(),
        current_path: resolved_path,
        root_node: root_dto,
        breadcrumbs,
        direct_children,
        largest_files,
        category_stats,
        total_scanned_bytes: scan.root.size,
        total_scanned_files: scan.root.file_count,
        total_scanned_dirs: scan.root.dir_count,
        skipped_dirs: scan.skipped_dirs,
        drive_total_bytes,
        drive_free_bytes,
        scan_duration_ms: scan.duration_ms,
        filter_applied: filter.is_active(),
    })
}

// ============================================================
// Safe Cleaning: Recycle Bin, Permanent Delete, Reveal, Empty Bin
// ============================================================

fn send_to_recycle_bin(path: &str) -> Result<(), String> {
    let clean = normalize_win_path(path);
    let mut wide: Vec<u16> = std::ffi::OsStr::new(&clean).encode_wide().collect();
    wide.push(0);
    wide.push(0); // Double-null terminated as required by SHFileOperationW

    let mut op = ShFileOpStructW {
        hwnd: std::ptr::null_mut(),
        w_func: FO_DELETE,
        p_from: wide.as_ptr(),
        p_to: std::ptr::null(),
        f_flags: FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI,
        f_any_operations_aborted: 0,
        h_name_mappings: std::ptr::null_mut(),
        lpsz_progress_title: std::ptr::null(),
    };

    let code = unsafe { SHFileOperationW(&mut op) };
    if code == 0 && op.f_any_operations_aborted == 0 {
        Ok(())
    } else {
        Err(format!(
            "Windows recusou enviar para Lixeira (código {}). Arquivo pode estar em uso ou exigir Administrador.",
            code
        ))
    }
}

fn clear_readonly_recursive(path: &Path) {
    if let Ok(meta) = fs::metadata(path) {
        let mut perms = meta.permissions();
        if perms.readonly() {
            perms.set_readonly(false);
            let _ = fs::set_permissions(path, perms);
        }
    }
    if path.is_dir() {
        if let Ok(rd) = fs::read_dir(path) {
            for e in rd.flatten() {
                clear_readonly_recursive(&e.path());
            }
        }
    }
}

fn delete_permanently(path: &str) -> Result<(), String> {
    let p = Path::new(path);
    if !p.exists() {
        return Ok(());
    }
    let res = if p.is_dir() {
        fs::remove_dir_all(p)
    } else {
        fs::remove_file(p)
    };
    if res.is_ok() {
        return Ok(());
    }
    // Retry once after stripping readonly attributes
    clear_readonly_recursive(p);
    let res2 = if p.is_dir() {
        fs::remove_dir_all(p)
    } else {
        fs::remove_file(p)
    };
    res2.map_err(|e| format!("Falha ao excluir permanentemente: {}", e))
}

/// Removes target node from the in-memory tree and propagates size/count deltas up to root.
/// Returns (removed_size, removed_files, removed_dirs) if found.
fn prune_node_from_tree(
    node: &mut InternalNode,
    segments: &[&str],
) -> Option<(u64, u64, u64)> {
    if segments.is_empty() {
        return None;
    }
    if segments.len() == 1 {
        let idx = node
            .children
            .iter()
            .position(|c| c.name.eq_ignore_ascii_case(segments[0]))?;
        let removed = node.children.remove(idx);
        let d_size = removed.size;
        let d_files = removed.file_count;
        let d_dirs = removed.dir_count + if removed.is_dir { 1 } else { 0 };
        node.size = node.size.saturating_sub(d_size);
        node.file_count = node.file_count.saturating_sub(d_files);
        node.dir_count = node.dir_count.saturating_sub(d_dirs);
        return Some((d_size, d_files, d_dirs));
    }

    let child = node
        .children
        .iter_mut()
        .find(|c| c.is_dir && c.name.eq_ignore_ascii_case(segments[0]))?;
    let (d_size, d_files, d_dirs) = prune_node_from_tree(child, &segments[1..])?;
    node.size = node.size.saturating_sub(d_size);
    node.file_count = node.file_count.saturating_sub(d_files);
    node.dir_count = node.dir_count.saturating_sub(d_dirs);
    // Keep children sorted descending by size
    node.children.sort_unstable_by(|a, b| b.size.cmp(&a.size));
    Some((d_size, d_files, d_dirs))
}

pub fn delete_storage_items(
    app: &AppHandle,
    raw_scan_root: &str,
    paths: Vec<String>,
    permanent: bool,
) -> StorageDeleteResult {
    let scan_root = normalize_win_path(raw_scan_root);
    let cache_key = scan_root.to_ascii_uppercase();

    let mut deleted_paths: Vec<String> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    let mut freed_bytes: u64 = 0;

    // Collect pre-delete estimated sizes from cache
    let mut size_estimates: HashMap<String, u64> = HashMap::new();
    if let Ok(cache) = scans_cache().read() {
        if let Some(scan) = cache.get(&cache_key) {
            for p in &paths {
                let norm = normalize_win_path(p);
                if let Some((node, crumbs)) =
                    find_node_and_breadcrumbs(&scan.root, &scan.root_path, &norm)
                {
                    if crumbs
                        .last()
                        .map(|c| c.path.eq_ignore_ascii_case(&norm))
                        .unwrap_or(false)
                    {
                        size_estimates.insert(norm.to_ascii_uppercase(), node.size);
                    }
                }
            }
        }
    }

    for raw_p in paths {
        let norm = normalize_win_path(&raw_p);
        let (prot, reason) = classify_protection(&norm);
        if prot == "protected" {
            errors.push(format!(
                "{}: bloqueado ({})",
                norm,
                reason.unwrap_or("caminho protegido")
            ));
            continue;
        }

        let op_res = if permanent {
            delete_permanently(&norm)
        } else {
            send_to_recycle_bin(&norm)
        };

        match op_res {
            Ok(()) => {
                let est = size_estimates
                    .get(&norm.to_ascii_uppercase())
                    .copied()
                    .unwrap_or(0);
                freed_bytes = freed_bytes.saturating_add(est);
                deleted_paths.push(norm.clone());
            }
            Err(e) => {
                errors.push(format!("{}: {}", norm, e));
            }
        }
    }

    // Immediately prune deleted paths from the in-memory tree so SpaceSniffer updates instantly
    if !deleted_paths.is_empty() {
        if let Ok(mut cache) = scans_cache().write() {
            if let Some(scan) = cache.get_mut(&cache_key) {
                let root_prefix = if scan.root_path.ends_with('\\') {
                    scan.root_path.clone()
                } else {
                    format!("{}\\", scan.root_path)
                };
                for dp in &deleted_paths {
                    if dp.len() > root_prefix.len()
                        && dp[..root_prefix.len()].eq_ignore_ascii_case(&root_prefix)
                    {
                        let rel = &dp[root_prefix.len()..];
                        let segs: Vec<&str> = rel.split('\\').filter(|s| !s.is_empty()).collect();
                        let _ = prune_node_from_tree(&mut scan.root, &segs);
                    }
                }
            }
        }
    }

    let (_, drive_free_bytes) = query_drive_space(&scan_root);
    let deleted_count = deleted_paths.len();
    let failed_count = errors.len();
    let ok = deleted_count > 0 && failed_count == 0;

    let action_verb = if permanent {
        "excluído(s) permanentemente"
    } else {
        "enviado(s) para a Lixeira"
    };

    let message = if deleted_count > 0 && failed_count == 0 {
        format!(
            "{} item(ns) {} ({:.2} MB liberados).",
            deleted_count,
            action_verb,
            freed_bytes as f64 / 1_048_576.0
        )
    } else if deleted_count > 0 {
        format!(
            "{} {} · {} falha(s).",
            deleted_count, action_verb, failed_count
        )
    } else {
        errors
            .first()
            .cloned()
            .unwrap_or_else(|| "Nenhum item foi excluído.".to_string())
    };

    emit_log(
        app,
        if failed_count == 0 { "success" } else { "warn" },
        "Armazenamento",
        &message,
    );

    StorageDeleteResult {
        ok,
        deleted_count,
        failed_count,
        freed_bytes,
        permanent,
        deleted_paths,
        errors,
        message,
        drive_free_bytes,
    }
}

pub fn reveal_in_explorer(raw_path: &str) -> Result<(), String> {
    let clean = normalize_win_path(raw_path);
    if !Path::new(&clean).exists() {
        return Err(format!("Caminho não existe mais: {}", clean));
    }
    Command::new("explorer.exe")
        .arg(format!("/select,{}", clean))
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Falha ao abrir Explorer: {}", e))?;
    Ok(())
}

pub fn empty_recycle_bin(app: &AppHandle, drive_root: Option<&str>) -> TaskResult {
    let wide_root = drive_root.map(|r| to_wide_null(&normalize_win_path(r)));
    let ptr = wide_root
        .as_ref()
        .map(|w| w.as_ptr())
        .unwrap_or(std::ptr::null());

    let hr = unsafe {
        SHEmptyRecycleBinW(
            std::ptr::null_mut(),
            ptr,
            SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND,
        )
    };

    // S_OK (0) or E_UNEXPECTED (0x8000FFFF when already empty on some Windows builds)
    if hr == 0 {
        let msg = match drive_root {
            Some(r) => format!("Lixeira do disco {} esvaziada com sucesso!", r),
            None => "Lixeira do Windows esvaziada com sucesso!".to_string(),
        };
        emit_log(app, "success", "Armazenamento", &msg);
        TaskResult {
            ok: true,
            message: msg,
            detail: None,
        }
    } else {
        let msg = "A Lixeira já estava vazia ou não pôde ser esvaziada.".to_string();
        emit_log(app, "info", "Armazenamento", &msg);
        TaskResult {
            ok: true,
            message: msg,
            detail: Some(format!("HRESULT=0x{:08X}", hr as u32)),
        }
    }
}
