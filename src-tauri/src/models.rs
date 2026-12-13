use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskInfo {
    pub drive: String,
    pub label: String,
    pub total_gb: f64,
    pub free_gb: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    pub name: String,
    pub vendor: String, // "NVIDIA" | "AMD" | "Intel" | "Outro"
    pub driver_version: String,
    pub vram_gb: f64,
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
    pub ram_total_gb: f64,
    pub motherboard_vendor: String,
    pub motherboard_model: String,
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
    pub action_type: String, // "github_zip" | "direct_zip" | "direct_file" | "write_file"
    pub github_repo: Option<String>,
    pub asset_pattern: Option<String>,
    pub url: Option<String>,
    pub target_dir: String,
    pub file_name: Option<String>,
    pub file_content: Option<String>,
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
    pub used_gh_cli: bool,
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
    pub cpu_percent: f64,
    pub cpu_freq_mhz: Option<u32>,
    pub cpu_max_mhz: Option<u32>,
    pub cpu_temp_c: Option<f64>,
    pub uptime_secs: u64,
    pub process_count: u32,
    pub thread_count: u32,
    pub ram_percent: f64,
    pub ram_used_mb: f64,
    pub ram_total_mb: f64,
    pub ram_available_mb: f64,
    pub ram_commit_used_mb: f64,
    pub ram_commit_limit_mb: f64,
    pub ram_cache_mb: f64,
    pub gpu_percent: Option<u32>,
    pub vram_used_mb: Option<u32>,
    pub vram_total_mb: Option<u32>,
    pub gpu_temp_c: Option<i32>,
    pub gpu_fan_rpm: Option<u32>,
    pub gpu_core_mhz: Option<u32>,
    pub gpu_mem_mhz: Option<u32>,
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
