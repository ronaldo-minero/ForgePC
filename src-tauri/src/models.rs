use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskInfo {
    pub drive: String,
    pub label: String,
    pub total_gb: f64,
    pub free_gb: f64,
    #[serde(default)]
    pub file_system: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub media_type: Option<String>,
    #[serde(default)]
    pub bus_type: Option<String>,
    #[serde(default)]
    pub health_status: Option<String>,
    #[serde(default)]
    pub partition_style: Option<String>,
    #[serde(default)]
    pub temperature_c: Option<i32>,
    #[serde(default)]
    pub wear_percent: Option<u32>,
    #[serde(default)]
    pub power_on_hours: Option<u64>,
    #[serde(default)]
    pub power_on_count: Option<u64>,
    #[serde(default)]
    pub health_percent: Option<u8>,
    #[serde(default)]
    pub caution_sensor_count: Option<usize>,
    #[serde(default)]
    pub bad_sensor_count: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    pub name: String,
    pub vendor: String, // "NVIDIA" | "AMD" | "Intel" | "Outro"
    pub driver_version: String,
    pub vram_gb: f64,
    #[serde(default)]
    pub driver_date: Option<String>,
    #[serde(default)]
    pub resolution: Option<String>,
    #[serde(default)]
    pub refresh_hz: Option<u32>,
    #[serde(default)]
    pub dac_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RamModuleInfo {
    pub manufacturer: String,
    pub part_number: String,
    pub capacity_gb: f64,
    pub speed_mhz: u32,
    pub voltage_mv: Option<u32>,
    pub slot: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeripheralMatch {
    pub brand: String,
    pub device_name: String,
    pub category: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriverRecommendation {
    pub id: String,
    pub name: String,
    pub reason: String,
    pub category: String,
    pub source_type: String, // "winget" | "github" | "direct" | "url_page"
    pub winget_id: Option<String>,
    pub github_repo: Option<String>,
    pub asset_pattern: Option<String>,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareInfo {
    pub hostname: String,
    pub os_name: String,
    pub os_build: String,
    pub cpu_name: String,
    pub cpu_vendor: String, // "AMD" | "Intel" | "Outro"
    pub cpu_cores: u32,
    pub cpu_threads: u32,
    #[serde(default)]
    pub cpu_socket: Option<String>,
    #[serde(default)]
    pub cpu_base_mhz: Option<u32>,
    #[serde(default)]
    pub cpu_l2_kb: Option<u32>,
    #[serde(default)]
    pub cpu_l3_kb: Option<u32>,
    #[serde(default)]
    pub cpu_virtualization: Option<bool>,
    #[serde(default)]
    pub cpu_architecture: Option<String>,
    pub ram_total_gb: f64,
    #[serde(default)]
    pub ram_speed_mhz: Option<u32>,
    #[serde(default)]
    pub ram_type: Option<String>,
    #[serde(default)]
    pub ram_slots_used: Option<u32>,
    #[serde(default)]
    pub ram_slots_total: Option<u32>,
    #[serde(default)]
    pub ram_max_gb: Option<u32>,
    #[serde(default)]
    pub ram_modules: Vec<RamModuleInfo>,
    pub motherboard_vendor: String,
    pub motherboard_model: String,
    #[serde(default)]
    pub bios_version: Option<String>,
    #[serde(default)]
    pub bios_date: Option<String>,
    #[serde(default)]
    pub bios_vendor: Option<String>,
    #[serde(default)]
    pub network_adapter: Option<String>,
    #[serde(default)]
    pub network_link_speed: Option<String>,
    pub gpus: Vec<GpuInfo>,
    pub disks: Vec<DiskInfo>,
    pub peripherals: Vec<PeripheralMatch>,
    pub recommendations: Vec<DriverRecommendation>,
    pub is_admin: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppItem {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub source_type: String, // "winget" | "github" | "direct"
    pub winget_id: Option<String>,
    pub github_repo: Option<String>,
    pub asset_pattern: Option<String>,
    pub direct_url: Option<String>,
    pub target_dir: Option<String>,
    pub tags: Vec<String>,
    pub hardware_match: Option<String>, // e.g. "NVIDIA", "AMD_GPU", "AMD_CPU", "INTEL_CPU", "LOGITECH", "RAZER"
    /// Fonte do winget: "winget" (padrão) ou "msstore" (apps da Microsoft Store, ex.: WhatsApp)
    #[serde(default)]
    pub winget_source: Option<String>,
    /// Argumentos repassados ao instalador via `winget --override` (ex.: workloads do VS Build Tools)
    #[serde(default)]
    pub winget_override: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameModAction {
    pub id: String,
    pub name: String,
    pub description: String,
    pub action_type: String, // "github_zip" | "github_file" | "direct_zip" | "direct_file" | "write_file"
    pub github_repo: Option<String>,
    pub asset_pattern: Option<String>,
    pub url: Option<String>,
    pub relative_target_path: String, // relative to game folder, or absolute with %ENV%
    pub file_content: Option<String>, // used when action_type == "write_file"
    pub file_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameSnippet {
    pub id: String,
    pub label: String,
    pub code: String,
    pub hint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameChecklistStep {
    pub id: String,
    pub text: String,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameLink {
    pub id: String,
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameGuide {
    pub id: String,
    pub name: String,
    pub icon_emoji: String,
    pub accent: String, // tailwind color token like "sky" | "amber" | "emerald" | "violet" | "rose"
    pub mode: String,   // "hybrid" | "auto" | "manual"
    pub game_folder: String,
    pub config_folder: Option<String>,
    pub summary: String,
    pub auto_actions: Vec<GameModAction>,
    pub snippets: Vec<GameSnippet>,
    pub checklist: Vec<GameChecklistStep>,
    pub links: Vec<GameLink>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomFileTask {
    pub id: String,
    pub name: String,
    pub category: String, // "Dotfiles" | "Ferramentas Portáteis" | "Fontes & Visual" | "Scripts"
    pub description: String,
    pub action_type: String, // "github_zip" | "direct_zip" | "direct_file" | "write_file" | "merge_ini"
    pub github_repo: Option<String>,
    pub asset_pattern: Option<String>,
    pub url: Option<String>,
    pub target_dir: String,
    pub file_name: Option<String>,
    pub file_content: Option<String>,
}

fn default_true() -> bool {
    true
}

fn default_battery_low_threshold() -> u8 {
    20
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatteryAlertSettings {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_battery_low_threshold")]
    pub low_threshold: u8,
    #[serde(default)]
    pub notify_full: bool,
    #[serde(default = "default_true")]
    pub sound: bool,
    #[serde(default = "default_true")]
    pub mouse: bool,
    #[serde(default = "default_true")]
    pub headset: bool,
    #[serde(default = "default_true")]
    pub controller: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    pub version: u32,
    pub remote_sync_url: Option<String>,
    #[serde(default)]
    pub custom_install_dir: Option<String>,
    #[serde(default)]
    pub onboarding_done: bool,
    /// Última aba aberta (restaurada na próxima abertura).
    #[serde(default)]
    pub last_tab: Option<String>,
    /// Ordem das abas na barra lateral (Configurações → Interface).
    #[serde(default)]
    pub tab_order: Option<Vec<String>>,
    /// Data local (AAAA-MM-DD) da última abertura com a animação completa.
    #[serde(default)]
    pub last_full_intro_date: Option<String>,
    /// Preset portátil do Medal.tv (restaurado depois de formatar).
    #[serde(default)]
    pub medal_preset: Option<MedalConfig>,
    /// Configurações de notificação do Windows para bateria de periféricos.
    #[serde(default)]
    pub battery_alerts: Option<BatteryAlertSettings>,
    pub apps: Vec<AppItem>,
    pub games: Vec<GameGuide>,
    pub custom_files: Vec<CustomFileTask>,
    pub applied_tweaks: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WingetUpgradeItem {
    pub name: String,
    pub id: String,
    pub current_version: String,
    pub available_version: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortablePaths {
    pub exe_dir: String,
    pub data_dir: String,
    pub downloads_dir: String,
    pub backups_dir: String,
    pub profile_path: String,
    pub is_portable_next_to_exe: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskLogEvent {
    pub timestamp: String,
    pub level: String, // "info" | "success" | "warn" | "error"
    pub source: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskResult {
    pub ok: bool,
    pub message: String,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FivemGraphicsStatus {
    pub settings_path: String,
    pub citizenfx_dir: String,
    pub exists: bool,
    pub active_preset: String, // "ultra" | "low" | "custom" | "missing"
    pub current_xml_gpu: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FivemCitizenPackInfo {
    pub id: String,          // "ks_v3" | "priv_psiu" | "massinha_catatau"
    pub name: String,
    pub short_name: String,
    pub mode: String,        // "ultra" | "low"
    pub description: String,
    pub asset_name: String,
    pub size_mb: f64,
    pub cached: bool,
    pub cached_size_mb: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FivemCitizensStatus {
    pub fivem_found: bool,
    pub fivem_app_dir: String,
    pub citizen_dir: String,
    pub citizen_exists: bool,
    pub installed_citizen: String, // "ks_v3" | "priv_psiu" | "massinha_catatau" | "custom" | "missing"
    pub citizens_cache_dir: String,
    pub packs: Vec<FivemCitizenPackInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FivemCitizenProgress {
    pub citizen_id: String,
    pub percent: u8,
    pub downloaded_mb: f64,
    pub total_mb: f64,
    pub stage: String, // "downloading" | "verifying" | "replacing" | "done"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValorantDisplayStatus {
    pub primary_device: String,
    pub current_width: u32,
    pub current_height: u32,
    pub current_hz: u32,
    pub has_1568_mode: bool,
    pub mode_1568_hz: u32,
    pub has_1024_mode: bool,
    pub mode_1024_hz: u32,
    pub has_1100_mode: bool,
    pub mode_1100_hz: u32,
    pub is_fullscreen_scaling: bool,
    pub nvidia_driver_ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorDisplayInfo {
    pub device_name: String,
    pub friendly_name: String,
    pub is_primary: bool,
    pub width: u32,
    pub height: u32,
    pub current_hz: u32,
    pub max_hz: u32,
    pub needs_boost: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FivemPluginStatus {
    pub installed: bool,
    pub source: String, // "plugin" | "embedded" | "none"
    pub path: String,
    pub plugins_dir: String,
    pub size_mb: f64,
    pub entry_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginDownloadProgress {
    pub plugin_id: String,
    pub percent: u8,
    pub downloaded_mb: f64,
    pub total_mb: f64,
    pub stage: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_url: String,
    pub download_url: Option<String>,
    pub asset_size_mb: f64,
    pub notes: String,
    pub status_message: String,
    pub checked_ok: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfUpdateProgress {
    pub percent: u8,
    pub downloaded_mb: f64,
    pub total_mb: f64,
    pub stage: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MouseBatteryInfo {
    pub device_name: String,
    pub brand: String,
    pub percent: u8,
    pub charging: bool,
    pub connected: bool,
    pub connection: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeripheralBatteries {
    pub mouse: Option<MouseBatteryInfo>,
    pub headset: Option<MouseBatteryInfo>,
    pub controller: Option<MouseBatteryInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LivePerfSnapshot {
    pub timestamp_ms: u64,
    pub cpu_percent: f64,
    pub cpu_user_percent: f64,
    pub cpu_kernel_percent: f64,
    pub cpu_cores_percent: Vec<f64>,
    pub cpu_freq_mhz: Option<u32>,
    pub cpu_avg_freq_mhz: Option<u32>,
    pub cpu_max_mhz: Option<u32>,
    pub cpu_temp_c: Option<f64>,
    pub uptime_secs: u64,
    pub process_count: u32,
    pub thread_count: u32,
    pub handle_count: u32,
    pub ram_percent: f64,
    pub ram_used_mb: f64,
    pub ram_total_mb: f64,
    pub ram_available_mb: f64,
    pub ram_commit_used_mb: f64,
    pub ram_commit_limit_mb: f64,
    pub ram_commit_peak_mb: f64,
    pub ram_cache_mb: f64,
    pub ram_paged_pool_mb: f64,
    pub ram_nonpaged_pool_mb: f64,
    pub ram_pagefile_used_mb: f64,
    pub ram_pagefile_total_mb: f64,
    pub gpu_percent: Option<u32>,
    pub gpu_mem_util_percent: Option<u32>,
    pub gpu_video_percent: Option<u32>,
    pub vram_used_mb: Option<u32>,
    pub vram_total_mb: Option<u32>,
    pub gpu_temp_c: Option<i32>,
    pub gpu_temp_limit_c: Option<i32>,
    pub gpu_fan_rpm: Option<u32>,
    pub gpu_fan_percent: Option<u32>,
    pub gpu_core_mhz: Option<u32>,
    pub gpu_mem_mhz: Option<u32>,
    pub gpu_power_w: Option<f64>,
    pub gpu_power_limit_w: Option<f64>,
    pub gpu_pcie_gen: Option<u32>,
    pub gpu_pcie_width: Option<u32>,
    pub gpu_pstate: Option<String>,
    pub gpu_driver_short: Option<String>,
    pub disk_active_percent: Option<f64>,
    pub disk_read_mbps: Option<f64>,
    pub disk_write_mbps: Option<f64>,
    pub disk_latency_ms: Option<f64>,
    pub disk_queue_length: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RamCleanResult {
    pub ok: bool,
    pub before_percent: f64,
    pub after_percent: f64,
    pub before_used_mb: f64,
    pub after_used_mb: f64,
    pub freed_mb: f64,
    pub available_mb: f64,
    pub temp_freed_mb: f64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupItem {
    pub id: String,
    pub name: String,
    pub raw_name: String,
    pub command: String,
    pub scope: String,
    pub scope_label: String,
    pub enabled: bool,
    pub is_system: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsBenchResult {
    pub id: String,
    pub name: String,
    pub tag: String,
    pub primary: String,
    pub secondary: String,
    pub avg_ms: Option<f64>,
    pub min_ms: Option<f64>,
    pub reachable: bool,
    pub is_fastest: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveDnsInfo {
    pub adapter: String,
    pub servers: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KsGraphicStatus {
    pub payload_ready: bool,
    pub fivem_found: bool,
    pub gta_found: bool,
    pub fivem_plugins_dir: String,
    pub fivem_mods_dir: String,
    pub gta_dir: String,
    pub gta_audio_sfx_dir: String,
    pub gta_audio_sfx_found: bool,
    pub iksi_installed_fivem: bool,
    pub iksi_installed_gta: bool,
    pub iksm_installed_count: usize,
    pub iksm_total_count: usize,
    pub sound_mod_installed: bool,
    pub sound_backup_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FivemCacheStatus {
    pub fivem_found: bool,
    pub data_dir: String,
    pub cache_size_mb: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReShadeStatus {
    pub installed: bool,
    pub shaders_installed: bool,
    pub payload_ready: bool,
    pub plugins_dir: String,
    pub ini_path: String,
    pub default_presets_dir: String,
    pub presets_folder: String,
    pub preset_path: String,
    pub available_presets: Vec<String>,
    pub key_overlay: String,
    pub key_screenshot: String,
    pub screenshot_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReShadeConfig {
    pub key_overlay: String,
    pub key_screenshot: String,
    pub screenshot_path: String,
    pub preset_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeybindEntry {
    pub id: String,
    pub category: String, // "voice" | "aircraft"
    pub label: String,
    pub target: String,   // "user_xml" | "fivem_cfg"
    pub input_id: String, // e.g. "INPUT_PUSH_TO_TALK" or "cycleproximity"
    pub source: String,   // "IOMS_KEYBOARD" | "IOMS_MOUSE_BUTTON"
    pub key: String,      // e.g. "KEY_LSHIFT" | "MOUSE_EXTRABTN2"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FivemKeybindsStatus {
    pub fivem_user_xml_path: String,
    pub fivem_user_xml_exists: bool,
    pub fivem_cfg_path: String,
    pub fivem_cfg_exists: bool,
    pub gta_profile_xml_paths: Vec<String>,
    pub backup_available: bool,
    pub entries: Vec<KeybindEntry>,
}

// ============================================================
// Storage Analyzer (SpaceSniffer-style Treemap & Cleaner)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageDriveInfo {
    pub root_path: String,     // e.g. "C:\\"
    pub drive_letter: String,  // e.g. "C:"
    pub label: String,         // e.g. "NVMe Sistema"
    pub file_system: String,   // e.g. "NTFS"
    pub drive_type: String,    // "Local" | "Removível" | "Rede" | "Outro"
    pub total_bytes: u64,
    pub free_bytes: u64,
    pub used_bytes: u64,
    pub is_system_drive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageNodeDto {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    pub file_count: u64,
    pub dir_count: u64,
    pub ext: String,
    pub category: String,      // "folder" | "video" | "archive" | "installer" | "game" | "image" | "audio" | "code" | "cache" | "system" | "other" | "grouped"
    pub modified_ts: u64,
    pub protection: String,    // "safe" | "caution" | "protected"
    pub protection_reason: Option<String>,
    pub is_grouped: bool,      // true for synthetic "Outros X itens" bucket
    pub grouped_count: u64,
    pub children: Vec<StorageNodeDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageBreadcrumb {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageExtensionStat {
    pub category: String,
    pub label: String,
    pub size_bytes: u64,
    pub file_count: u64,
    pub percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageSubtreeResponse {
    pub scan_id: u64,
    pub scan_root: String,
    pub current_path: String,
    pub root_node: StorageNodeDto,
    pub breadcrumbs: Vec<StorageBreadcrumb>,
    pub direct_children: Vec<StorageNodeDto>,
    pub largest_files: Vec<StorageNodeDto>,
    pub category_stats: Vec<StorageExtensionStat>,
    pub total_scanned_bytes: u64,
    pub total_scanned_files: u64,
    pub total_scanned_dirs: u64,
    pub skipped_dirs: u64,
    pub drive_total_bytes: u64,
    pub drive_free_bytes: u64,
    pub scan_duration_ms: u64,
    pub filter_applied: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageScanProgress {
    pub scan_id: u64,
    pub root_path: String,
    pub scanned_bytes: u64,
    pub scanned_files: u64,
    pub scanned_dirs: u64,
    pub skipped_dirs: u64,
    pub current_path: String,
    pub elapsed_ms: u64,
    pub done: bool,
    pub cancelled: bool,
    pub preview_root: Option<StorageNodeDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageDeleteResult {
    pub ok: bool,
    pub deleted_count: usize,
    pub failed_count: usize,
    pub freed_bytes: u64,
    pub permanent: bool,
    pub deleted_paths: Vec<String>,
    pub errors: Vec<String>,
    pub message: String,
    pub drive_free_bytes: u64,
}

// ============================================================
// Drivers & BIOS Update Checker / Installer
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BiosUpdateInfo {
    pub motherboard_vendor: String,
    pub motherboard_model: String,
    pub clean_model: String,
    pub bios_vendor: String,
    pub current_version: String,
    pub release_date: String,         // "YYYY-MM-DD" or "N/D"
    pub age_days: Option<u64>,
    pub bios_mode: String,            // "UEFI" | "Legacy" | "Desconhecido"
    pub secure_boot_enabled: Option<bool>,
    pub tpm_present: Option<bool>,
    pub tpm_version: Option<String>,
    pub status: String,               // "update_available" | "up_to_date" | "check_recommended" | "recent"
    pub check_source: String,         // "windows_update_capsule" | "asus_api" | "age_heuristic"
    pub latest_version: Option<String>,
    pub latest_date: Option<String>,
    pub latest_notes: Option<String>,
    pub download_url: Option<String>,
    pub support_page_url: String,
    pub wua_update_id: Option<String>,
    pub summary_message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriverUpdateItem {
    pub id: String,
    pub name: String,
    pub category: String,             // "GPU" | "BIOS / Firmware" | "Rede" | "Áudio" | "Chipset" | "Bluetooth" | "Armazenamento" | "Periférico" | "Sistema"
    pub manufacturer: String,
    pub current_version: Option<String>,
    pub available_version: String,
    pub release_date: Option<String>,
    pub size_mb: f64,
    pub source: String,               // "nvidia_official" | "windows_update" | "vendor_page"
    pub download_url: Option<String>,
    pub wua_update_id: Option<String>,
    pub is_bios_firmware: bool,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledDriverItem {
    pub device_name: String,
    pub category: String,
    pub manufacturer: String,
    pub version: String,
    pub driver_date: String,
    pub age_days: Option<u64>,
    pub is_old: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriverBiosScanReport {
    pub bios: BiosUpdateInfo,
    pub pending_updates: Vec<DriverUpdateItem>,
    pub installed_drivers: Vec<InstalledDriverItem>,
    pub wua_checked_ok: bool,
    pub wua_error: Option<String>,
    pub gpu_checked_ok: bool,
    pub scanned_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriverScanStep {
    /// "local" | "windows_update" | "nvidia" | "motherboard"
    pub step: String,
    /// "running" | "done" | "skipped" | "error"
    pub state: String,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriverDownloadProgress {
    pub driver_id: String,
    pub percent: u8,
    pub downloaded_mb: f64,
    pub total_mb: f64,
    pub stage: String, // "downloading" | "launching" | "done"
}

// ---------------------------------------------------------------------------
// Medal.tv
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MedalAudioSource {
    /// "game-audio" ou o nome do executável (ex.: "Discord.exe").
    pub id: String,
    pub enabled: bool,
    pub volume: u32,
}

/// Configurações editáveis do Medal (espelho de `MedalConfig` em src/types.ts).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MedalConfig {
    // Clipe & atalhos (formato do Medal: "END", "F8", "ALT + F10", "" = sem atalho)
    pub clip_key: String,
    pub clip_seconds: u32,
    pub bookmark_key: String,
    pub screenshot_key: String,
    pub push_to_talk_key: String,
    // Áudio
    pub multiple_audio_tracks: bool,
    /// "splitByProcess" | "allPcAudio"
    pub audio_mode: String,
    pub split_sources: Vec<MedalAudioSource>,
    pub all_pc_enabled: bool,
    pub all_pc_volume: u32,
    /// Dispositivos de saída selecionados; "Auto" = padrão do Windows.
    pub output_devices: Vec<String>,
    pub game_audio_only: bool,
    // Microfone
    pub mic_device: String,
    pub mic_enabled: bool,
    pub mic_gain: u32,
    pub mono_mic: bool,
    pub noise_suppression: bool,
    pub noise_gate: bool,
    pub noise_gate_threshold: i32,
    pub push_to_talk: bool,
    // Discord
    pub discord_rpc: bool,
    pub discord_rpc_subgame: bool,
    // Vídeo
    /// "low" | "high" | "fullHD" | "custom"
    pub recording_preset: String,
    pub width: u32,
    pub height: u32,
    pub target_fps: u32,
    pub bitrate: u32,
    pub codec: String,
    pub fps_mode: String,
    pub encoder: String,
    pub clip_folder: String,
    // Extras
    pub show_overlay: bool,
    pub show_cursor: bool,
    pub global_sound_alerts: bool,
    pub clip_saved_sound_alerts: bool,
    pub allow_notification_popups: bool,
    pub icymi_enabled: bool,
    pub launch_automatically: bool,
    pub start_minimized: bool,
    pub quit_on_close: bool,
    pub free_up_space: bool,
    pub streamer_mode: bool,
    /// "Public" | "Unlisted"
    pub default_privacy: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MedalStatus {
    pub installed: bool,
    pub running: bool,
    pub user_id: Option<String>,
    pub db_path: Option<String>,
    pub config: Option<MedalConfig>,
    pub mics: Vec<String>,
    pub outputs: Vec<String>,
    pub gpu_name: Option<String>,
    pub gpu_codecs: Vec<String>,
    pub encoder_options: Vec<String>,
    pub has_last_backup: bool,
    pub has_original_backup: bool,
    pub backup_dir: Option<String>,
    pub error: Option<String>,
}


#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickStep {
    pub label: String,
    /// "ok" | "warn" | "skip"
    pub status: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickModeResult {
    pub ok: bool,
    pub mode: String,
    pub title: String,
    pub steps: Vec<QuickStep>,
    pub ram_before_percent: Option<f64>,
    pub ram_after_percent: Option<f64>,
    pub ram_freed_mb: f64,
    pub disk_freed_mb: f64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeavyProcess {
    pub name: String,
    pub count: u32,
    pub mem_mb: f64,
    pub cpu_percent: f64,
    pub not_responding: bool,
    pub protected: bool,
}

// ============================================================
// Verified Windows & .ini Optimizations
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifiedIniTarget {
    pub game_name: String,
    pub platform: String,
    pub file_name: String,
    pub path: String,
    pub has_backup: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifiedIniTargetStatus {
    pub file_name: String,
    pub path: Option<String>,
    pub valid: bool,
    pub error: Option<String>,
    pub has_backup: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifiedOptimizationsStatus {
    pub states: std::collections::HashMap<String, bool>,
    pub system_drive_is_ssd: Option<bool>,
    pub detected_vram_gb: Option<f64>,
    pub ini_targets_status: std::collections::HashMap<String, VerifiedIniTargetStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifiedBatchItemResult {
    pub id: String,
    pub ok: bool,
    pub skipped: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WingetStatus {
    pub available: bool,
    pub version: Option<String>,
    pub message: String,
}

// ============================================================
// Disk Health / S.M.A.R.T. Diagnostics (CrystalDiskInfo-style)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartAttribute {
    pub id: String,
    pub name: String,
    pub current: Option<u8>,
    pub worst: Option<u8>,
    pub threshold: Option<u8>,
    pub raw_value: u64,
    pub raw_hex: String,
    pub display_value: String,
    /// "good" | "caution" | "bad" | "unknown"
    pub status: String,
    pub issue_reason: Option<String>,
    pub is_critical: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskSmartReport {
    pub device_index: u32,
    pub device_path: String,
    pub drive_letters: Vec<String>,
    pub model: String,
    pub serial_number: Option<String>,
    pub firmware: Option<String>,
    pub media_type: String,
    pub bus_type: String,
    pub interface_label: String,
    pub size_bytes: u64,
    pub size_gb: f64,
    pub rotation_rate_rpm: Option<u32>,
    /// "good" | "caution" | "bad" | "unknown"
    pub health_status: String,
    pub health_label: String,
    pub health_percent: Option<u8>,
    pub temperature_c: Option<i32>,
    pub temp_status: String,
    pub power_on_count: Option<u64>,
    pub start_stop_count: Option<u64>,
    pub power_on_hours: Option<u64>,
    pub total_host_reads_gb: Option<f64>,
    pub total_host_writes_gb: Option<f64>,
    pub unsafe_shutdowns: Option<u64>,
    pub available_spare_percent: Option<u8>,
    pub available_spare_threshold: Option<u8>,
    pub percentage_used: Option<u8>,
    pub media_errors: Option<u64>,
    pub features: Vec<String>,
    pub attributes: Vec<SmartAttribute>,
    pub caution_count: usize,
    pub bad_count: usize,
    pub alerts: Vec<String>,
    pub smart_source: String,
    pub requires_admin_for_smart: bool,
    pub smart_note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskHealthScanResult {
    pub disks: Vec<DiskSmartReport>,
    pub is_admin: bool,
    pub scanned_at: String,
    pub total_caution_sensors: usize,
    pub total_bad_sensors: usize,
}
