mod device_watcher;
mod display_nvidia;
mod dns_bench;
mod drivers_bios;
mod fivem_keybinds;
mod fivem_mods;
mod fivem_reshade;
mod game_profiles;
mod hardware;
mod medal_config;
mod models;
mod mouse_battery;
mod optimizer;
mod perf_monitor;
mod plugins_manager;
mod quick_cleanup;
mod self_updater;
mod start_menu;
mod startup_manager;
mod storage_scanner;
mod system_ops;
mod tweaks;
mod verified_optimizations;
mod win_notify;

use models::{
    ActiveDnsInfo, AppItem, CustomFileTask, DnsBenchResult, DriverBiosScanReport,
    FivemCacheStatus, FivemGraphicsStatus, FivemKeybindsStatus, FivemPluginStatus,
    GameAutoProfilesConfig, GameModAction, GameWatcherState, HardwareInfo, HeavyProcess,
    KeybindEntry, KsGraphicStatus, LivePerfSnapshot, MedalConfig, MedalStatus,
    MonitorDisplayInfo, PeripheralBatteries, PortablePaths, QuickModeResult, RamCleanResult,
    ReShadeConfig, ReShadeStatus, SelfUpdateInfo, StartupItem, StorageDeleteResult,
    StorageDriveInfo, StorageSubtreeResponse, TaskResult, UserProfile, ValorantDisplayStatus,
    VerifiedBatchItemResult, VerifiedIniTarget, VerifiedOptimizationsStatus, WingetUpgradeItem,
};
use std::fs;
use tauri::{AppHandle, Manager};

#[tauri::command]
fn get_fivem_plugin_status() -> FivemPluginStatus {
    plugins_manager::get_fivem_plugin_status()
}

#[tauri::command]
async fn install_fivem_plugin(app: AppHandle) -> TaskResult {
    plugins_manager::install_fivem_plugin(&app).await
}

#[tauri::command]
async fn import_fivem_plugin_file(app: AppHandle, zip_path: String) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        plugins_manager::import_fivem_plugin_from_file(&app, &zip_path)
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
fn uninstall_fivem_plugin(app: AppHandle) -> TaskResult {
    plugins_manager::uninstall_fivem_plugin(&app)
}

#[tauri::command]
fn get_app_version() -> String {
    format!("v{}", self_updater::CURRENT_VERSION)
}

#[tauri::command]
async fn check_self_update() -> SelfUpdateInfo {
    self_updater::check_self_update().await
}

#[tauri::command]
async fn apply_self_update(app: AppHandle) -> TaskResult {
    self_updater::download_and_apply_self_update(&app).await
}

#[tauri::command]
fn take_post_update_version() -> Option<String> {
    self_updater::take_updated_from()
}

#[tauri::command]
fn get_windows_username() -> String {
    start_menu::get_windows_display_first_name()
}

#[tauri::command]
async fn send_windows_notification(
    app: AppHandle,
    title: String,
    body: String,
    silent: Option<bool>,
    tag: Option<String>,
) -> TaskResult {
    let is_silent = silent.unwrap_or(false);
    tokio::task::spawn_blocking(move || {
        win_notify::send_windows_notification(&app, &title, &body, is_silent, tag.as_deref())
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn get_peripheral_batteries() -> PeripheralBatteries {
    tokio::task::spawn_blocking(mouse_battery::get_peripheral_batteries)
        .await
        .unwrap_or(PeripheralBatteries {
            mouse: None,
            headset: None,
            controller: None,
        })
}

#[tauri::command]
async fn get_hardware_info() -> Result<HardwareInfo, String> {
    tokio::task::spawn_blocking(hardware::scan_hardware)
        .await
        .map_err(|e| format!("Erro na thread de hardware: {}", e))?
}

#[tauri::command]
fn get_portable_paths() -> Result<PortablePaths, String> {
    system_ops::get_portable_paths()
}

#[tauri::command]
fn load_profile_json() -> Result<Option<String>, String> {
    let paths = system_ops::get_portable_paths()?;
    let p = std::path::Path::new(&paths.profile_path);
    if !p.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(p).map_err(|e| format!("Erro ao ler profile.json: {}", e))?;
    Ok(Some(content))
}

#[tauri::command]
fn save_profile_json(profile_json: String) -> Result<String, String> {
    // Validate JSON before saving
    let _: UserProfile = serde_json::from_str(&profile_json)
        .map_err(|e| format!("JSON de perfil inválido: {}", e))?;
    let paths = system_ops::get_portable_paths()?;
    fs::write(&paths.profile_path, profile_json)
        .map_err(|e| format!("Erro ao salvar profile.json: {}", e))?;
    Ok(paths.profile_path)
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let resolved = system_ops::expand_windows_path(&path);
    fs::read_to_string(&resolved)
        .map_err(|e| format!("Erro ao ler {}: {}", resolved.display(), e))
}

#[tauri::command]
fn relaunch_as_admin(app: AppHandle) -> Result<(), String> {
    system_ops::relaunch_as_admin()?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn open_folder(path: String, create_if_missing: Option<bool>) -> Result<String, String> {
    system_ops::open_path_in_explorer(&path, create_if_missing.unwrap_or(false))
}

#[tauri::command]
fn check_path_exists(path: String) -> bool {
    system_ops::expand_windows_path(&path).exists()
}

#[tauri::command]
async fn check_installed_winget() -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(system_ops::check_installed_winget_ids)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn install_app(app: AppHandle, item: AppItem, install_root: Option<String>) -> TaskResult {
    if item.source_type == "winget" {
        let app_clone = app.clone();
        let item_clone = item.clone();
        // Winget uses blocking child process streaming; run on blocking pool inside async
        let res = tokio::task::spawn_blocking(move || {
            let rt = tokio::runtime::Handle::current();
            rt.block_on(system_ops::install_app_item(
                &app_clone,
                &item_clone,
                install_root.as_deref(),
            ))
        })
        .await;
        res.unwrap_or_else(|e| TaskResult {
            ok: false,
            message: format!("Erro interno: {}", e),
            detail: None,
        })
    } else {
        system_ops::install_app_item(&app, &item, install_root.as_deref()).await
    }
}

#[tauri::command]
async fn apply_game_action(
    app: AppHandle,
    game_name: String,
    base_game_dir: String,
    action: GameModAction,
) -> TaskResult {
    system_ops::apply_game_mod_action(&app, &game_name, &base_game_dir, &action).await
}

#[tauri::command]
async fn apply_custom_file(app: AppHandle, task: CustomFileTask) -> TaskResult {
    system_ops::apply_custom_file_task(&app, &task).await
}

#[tauri::command]
async fn check_winget_upgrades() -> Result<Vec<WingetUpgradeItem>, String> {
    tokio::task::spawn_blocking(system_ops::check_winget_upgrades)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn upgrade_winget_app(app: AppHandle, id: Option<String>) -> TaskResult {
    tokio::task::spawn_blocking(move || system_ops::upgrade_winget_package(&app, id.as_deref()))
        .await
        .unwrap_or_else(|e| TaskResult {
            ok: false,
            message: e.to_string(),
            detail: None,
        })
}

#[tauri::command]
fn list_installed_ai_skills() -> Vec<String> {
    system_ops::list_installed_ai_skills()
}

#[tauri::command]
async fn install_ai_skill(app: AppHandle, skill_name: String, repo: String) -> TaskResult {
    tokio::task::spawn_blocking(move || system_ops::install_ai_skill_repo(&app, &skill_name, &repo))
        .await
        .unwrap_or_else(|e| TaskResult {
            ok: false,
            message: e.to_string(),
            detail: None,
        })
}

#[tauri::command]
async fn create_restore_point(app: AppHandle) -> TaskResult {
    tokio::task::spawn_blocking(move || system_ops::create_restore_point(&app))
        .await
        .unwrap_or_else(|e| TaskResult {
            ok: false,
            message: e.to_string(),
            detail: None,
        })
}

#[tauri::command]
async fn run_tweak(app: AppHandle, tweak_id: String, revert: bool) -> TaskResult {
    tokio::task::spawn_blocking(move || tweaks::apply_windows_tweak(&app, &tweak_id, revert))
        .await
        .unwrap_or_else(|e| TaskResult {
            ok: false,
            message: e.to_string(),
            detail: None,
        })
}

#[tauri::command]
async fn preview_github_latest(
    repo: String,
    asset_pattern: Option<String>,
) -> Result<(String, String, String), String> {
    system_ops::resolve_github_latest(&repo, asset_pattern.as_deref()).await
}

#[tauri::command]
fn get_fivem_graphics_status() -> FivemGraphicsStatus {
    system_ops::get_fivem_graphics_status()
}

#[tauri::command]
async fn apply_fivem_graphics_preset(
    app: AppHandle,
    preset: String,
    gpu_name: Option<String>,
) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        system_ops::apply_fivem_graphics_preset(&app, &preset, gpu_name.as_deref())
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
fn get_valorant_display_status() -> ValorantDisplayStatus {
    display_nvidia::get_valorant_display_status()
}

#[tauri::command]
async fn setup_nvidia_1568_and_fullscreen(app: AppHandle) -> TaskResult {
    tokio::task::spawn_blocking(move || display_nvidia::setup_nvidia_1568_and_fullscreen(&app))
        .await
        .unwrap_or_else(|e| TaskResult {
            ok: false,
            message: e.to_string(),
            detail: None,
        })
}

#[tauri::command]
async fn setup_nvidia_custom_resolution(
    app: AppHandle,
    width: u32,
    height: u32,
    label: String,
) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        display_nvidia::setup_nvidia_custom_resolution(&app, width, height, &label)
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn switch_primary_resolution(
    app: AppHandle,
    width: u32,
    height: u32,
    hz: Option<u32>,
) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        display_nvidia::switch_primary_resolution(&app, width, height, hz)
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
fn list_monitors_refresh_rates() -> Vec<MonitorDisplayInfo> {
    display_nvidia::list_monitors_refresh_rates()
}

#[tauri::command]
async fn apply_max_refresh_rate(app: AppHandle, device_name: Option<String>) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        display_nvidia::apply_max_refresh_rate(&app, device_name.as_deref())
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
fn open_nvidia_control_panel() -> Result<(), String> {
    display_nvidia::open_nvidia_control_panel()
}

#[tauri::command]
fn get_live_perf_snapshot() -> LivePerfSnapshot {
    perf_monitor::get_live_perf_snapshot()
}

#[tauri::command]
fn get_perf_history() -> Vec<LivePerfSnapshot> {
    perf_monitor::get_perf_history()
}

#[tauri::command]
fn clear_perf_history() {
    perf_monitor::clear_perf_history()
}

#[tauri::command]
fn start_perf_stream(app: AppHandle, interval_ms: Option<u64>) -> u64 {
    perf_monitor::start_perf_stream(app, interval_ms.unwrap_or(1000))
}

#[tauri::command]
fn stop_perf_stream(generation: u64) {
    perf_monitor::stop_perf_stream(generation)
}

#[tauri::command]
async fn get_tweaks_state() -> std::collections::HashMap<String, bool> {
    tokio::task::spawn_blocking(tweaks::get_tweaks_state)
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn run_quick_mode(app: AppHandle, mode: String) -> QuickModeResult {
    let fallback = mode.clone();
    tokio::task::spawn_blocking(move || optimizer::run_quick_mode(&app, &mode))
        .await
        .unwrap_or_else(|e| QuickModeResult {
            ok: false,
            mode: fallback.clone(),
            title: fallback,
            steps: Vec::new(),
            ram_before_percent: None,
            ram_after_percent: None,
            ram_freed_mb: 0.0,
            disk_freed_mb: 0.0,
            message: e.to_string(),
        })
}

#[tauri::command]
async fn list_heavy_processes() -> Vec<HeavyProcess> {
    tokio::task::spawn_blocking(optimizer::list_heavy_processes)
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn end_process_by_name(app: AppHandle, name: String) -> TaskResult {
    tokio::task::spawn_blocking(move || optimizer::end_process_by_name(&app, &name))
        .await
        .unwrap_or_else(|e| TaskResult { ok: false, message: e.to_string(), detail: None })
}

#[tauri::command]
async fn optimize_ram_now(app: AppHandle, clean_temp: bool) -> RamCleanResult {
    tokio::task::spawn_blocking(move || perf_monitor::optimize_ram_now(&app, clean_temp))
        .await
        .unwrap_or_else(|e| RamCleanResult {
            ok: false,
            before_percent: 0.0,
            after_percent: 0.0,
            before_used_mb: 0.0,
            after_used_mb: 0.0,
            freed_mb: 0.0,
            available_mb: 0.0,
            temp_freed_mb: 0.0,
            message: e.to_string(),
        })
}

#[tauri::command]
async fn list_startup_items() -> Result<Vec<StartupItem>, String> {
    tokio::task::spawn_blocking(startup_manager::list_startup_items)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn toggle_startup_item(
    app: AppHandle,
    scope: String,
    raw_name: String,
    enable: bool,
) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        startup_manager::toggle_startup_item(&app, &scope, &raw_name, enable)
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn get_active_dns() -> ActiveDnsInfo {
    tokio::task::spawn_blocking(dns_bench::get_active_dns)
        .await
        .unwrap_or(ActiveDnsInfo {
            adapter: "Rede".into(),
            servers: Vec::new(),
        })
}

#[tauri::command]
async fn run_dns_benchmark() -> Vec<DnsBenchResult> {
    tokio::task::spawn_blocking(dns_bench::run_dns_benchmark)
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn apply_dns_servers(
    app: AppHandle,
    provider_name: String,
    primary: String,
    secondary: String,
) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        dns_bench::apply_dns_servers(&app, &provider_name, &primary, &secondary)
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn reset_dns_dhcp(app: AppHandle) -> TaskResult {
    tokio::task::spawn_blocking(move || dns_bench::reset_dns_dhcp(&app))
        .await
        .unwrap_or_else(|e| TaskResult {
            ok: false,
            message: e.to_string(),
            detail: None,
        })
}

#[tauri::command]
fn get_ks_graphic_status(
    gta_override: Option<String>,
    fivem_override: Option<String>,
) -> KsGraphicStatus {
    fivem_mods::get_ks_graphic_status(gta_override.as_deref(), fivem_override.as_deref())
}

#[tauri::command]
async fn install_ks_iksi(
    app: AppHandle,
    gta_override: Option<String>,
    fivem_override: Option<String>,
) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        fivem_mods::install_ks_iksi(&app, gta_override.as_deref(), fivem_override.as_deref())
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn remove_ks_iksi(
    app: AppHandle,
    gta_override: Option<String>,
    fivem_override: Option<String>,
) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        fivem_mods::remove_ks_iksi(&app, gta_override.as_deref(), fivem_override.as_deref())
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn install_ks_iksm(app: AppHandle, fivem_override: Option<String>) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        fivem_mods::install_ks_iksm(&app, fivem_override.as_deref())
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn remove_ks_iksm(app: AppHandle, fivem_override: Option<String>) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        fivem_mods::remove_ks_iksm(&app, fivem_override.as_deref())
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn install_sound_mod(
    app: AppHandle,
    gta_override: Option<String>,
    fivem_override: Option<String>,
) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        fivem_mods::install_sound_mod(&app, gta_override.as_deref(), fivem_override.as_deref())
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn restore_original_sound(
    app: AppHandle,
    gta_override: Option<String>,
    fivem_override: Option<String>,
) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        fivem_mods::restore_original_sound(
            &app,
            gta_override.as_deref(),
            fivem_override.as_deref(),
        )
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn get_fivem_cache_status(fivem_override: Option<String>) -> FivemCacheStatus {
    tokio::task::spawn_blocking(move || {
        fivem_reshade::get_fivem_cache_status(fivem_override.as_deref())
    })
    .await
    .unwrap_or(FivemCacheStatus {
        fivem_found: false,
        data_dir: String::new(),
        cache_size_mb: 0.0,
    })
}

#[tauri::command]
async fn clean_fivem_cache(app: AppHandle, fivem_override: Option<String>) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        fivem_reshade::clean_fivem_cache(&app, fivem_override.as_deref())
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
fn get_reshade_status(
    presets_dir_override: Option<String>,
    fivem_override: Option<String>,
) -> ReShadeStatus {
    fivem_reshade::get_reshade_status(presets_dir_override.as_deref(), fivem_override.as_deref())
}

#[tauri::command]
async fn install_reshade(app: AppHandle, fivem_override: Option<String>) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        fivem_reshade::install_reshade(&app, fivem_override.as_deref())
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn remove_reshade(app: AppHandle, fivem_override: Option<String>) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        fivem_reshade::remove_reshade(&app, fivem_override.as_deref())
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
fn save_reshade_config(
    app: AppHandle,
    config: ReShadeConfig,
    fivem_override: Option<String>,
) -> TaskResult {
    fivem_reshade::save_reshade_config(&app, &config, fivem_override.as_deref())
}

#[tauri::command]
fn get_fivem_keybinds_status() -> FivemKeybindsStatus {
    fivem_keybinds::get_fivem_keybinds_status()
}

#[tauri::command]
fn get_ronaldo_keybinds_preset() -> Vec<KeybindEntry> {
    fivem_keybinds::default_ronaldo_entries()
}

#[tauri::command]
fn save_fivem_keybinds(app: AppHandle, entries: Vec<KeybindEntry>) -> TaskResult {
    fivem_keybinds::save_fivem_keybinds(&app, &entries)
}

#[tauri::command]
fn restore_fivem_keybinds_backup(app: AppHandle) -> TaskResult {
    fivem_keybinds::restore_fivem_keybinds_backup(&app)
}

#[tauri::command]
async fn get_medal_status() -> MedalStatus {
    tokio::task::spawn_blocking(medal_config::get_medal_status)
        .await
        .unwrap_or_else(|e| MedalStatus {
            installed: false,
            running: false,
            user_id: None,
            db_path: None,
            config: None,
            mics: Vec::new(),
            outputs: Vec::new(),
            gpu_name: None,
            gpu_codecs: Vec::new(),
            encoder_options: Vec::new(),
            has_last_backup: false,
            has_original_backup: false,
            backup_dir: None,
            error: Some(format!("Falha interna: {}", e)),
        })
}

#[tauri::command]
async fn save_medal_config(app: AppHandle, config: MedalConfig, restart_medal: bool) -> TaskResult {
    tokio::task::spawn_blocking(move || medal_config::save_medal_config(&app, &config, restart_medal))
        .await
        .unwrap_or_else(|e| TaskResult { ok: false, message: format!("Falha interna: {}", e), detail: None })
}

#[tauri::command]
async fn restore_medal_backup(app: AppHandle, which: String) -> TaskResult {
    tokio::task::spawn_blocking(move || medal_config::restore_medal_backup(&app, &which))
        .await
        .unwrap_or_else(|e| TaskResult { ok: false, message: format!("Falha interna: {}", e), detail: None })
}

#[tauri::command]
async fn open_medal(app: AppHandle) -> TaskResult {
    tokio::task::spawn_blocking(move || medal_config::open_medal(&app))
        .await
        .unwrap_or_else(|e| TaskResult { ok: false, message: format!("Falha interna: {}", e), detail: None })
}

#[tauri::command]
async fn list_storage_drives() -> Vec<StorageDriveInfo> {
    tokio::task::spawn_blocking(storage_scanner::list_storage_drives)
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn scan_storage_disk(
    app: AppHandle,
    root_path: String,
    force_rescan: Option<bool>,
) -> Result<StorageSubtreeResponse, String> {
    let force = force_rescan.unwrap_or(false);
    tokio::task::spawn_blocking(move || storage_scanner::scan_disk_blocking(&app, &root_path, force))
        .await
        .map_err(|e| format!("Erro na thread de varredura: {}", e))?
}

#[tauri::command]
fn cancel_storage_scan() {
    storage_scanner::cancel_active_scan();
}

#[tauri::command]
async fn get_storage_subtree(
    scan_root: String,
    target_path: String,
    max_depth: Option<u8>,
    search_query: Option<String>,
    category_filter: Option<String>,
    min_size_bytes: Option<u64>,
) -> Result<StorageSubtreeResponse, String> {
    let depth = max_depth.unwrap_or(2);
    tokio::task::spawn_blocking(move || {
        storage_scanner::get_storage_subtree(
            &scan_root,
            &target_path,
            depth,
            search_query,
            category_filter,
            min_size_bytes,
        )
    })
    .await
    .map_err(|e| format!("Erro ao consultar subárvore: {}", e))?
}

#[tauri::command]
async fn delete_storage_items(
    app: AppHandle,
    scan_root: String,
    paths: Vec<String>,
    permanent: bool,
) -> StorageDeleteResult {
    tokio::task::spawn_blocking(move || {
        storage_scanner::delete_storage_items(&app, &scan_root, paths, permanent)
    })
    .await
    .unwrap_or_else(|e| StorageDeleteResult {
        ok: false,
        deleted_count: 0,
        failed_count: 1,
        freed_bytes: 0,
        permanent,
        deleted_paths: Vec::new(),
        errors: vec![e.to_string()],
        message: format!("Erro interno ao excluir: {}", e),
        drive_free_bytes: 0,
    })
}

#[tauri::command]
async fn scan_quick_cleanup() -> Vec<quick_cleanup::CleanupItem> {
    tokio::task::spawn_blocking(quick_cleanup::scan_cleanup_items)
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn run_quick_cleanup(app: AppHandle, ids: Vec<String>) -> quick_cleanup::CleanupRunResult {
    tokio::task::spawn_blocking(move || quick_cleanup::run_cleanup(&app, ids))
        .await
        .unwrap_or_else(|e| quick_cleanup::CleanupRunResult {
            ok: false,
            freed_bytes: 0,
            cleaned_ids: Vec::new(),
            partial_ids: Vec::new(),
            message: format!("Erro interno na limpeza: {}", e),
            drive_free_bytes: 0,
        })
}

#[tauri::command]
async fn scan_space_hotspots() -> Vec<quick_cleanup::SpaceHotspot> {
    tokio::task::spawn_blocking(quick_cleanup::scan_hotspots)
        .await
        .unwrap_or_default()
}

#[tauri::command]
fn reveal_storage_in_explorer(path: String) -> Result<(), String> {
    storage_scanner::reveal_in_explorer(&path)
}

#[tauri::command]
async fn empty_storage_recycle_bin(app: AppHandle, drive_root: Option<String>) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        storage_scanner::empty_recycle_bin(&app, drive_root.as_deref())
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn scan_drivers_and_bios(app: AppHandle) -> Result<DriverBiosScanReport, String> {
    drivers_bios::scan_drivers_and_bios(&app).await
}

#[tauri::command]
async fn install_windows_driver_updates(
    app: AppHandle,
    update_ids: Vec<String>,
) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        drivers_bios::install_windows_driver_updates(&app, update_ids)
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn download_and_run_driver_installer(
    app: AppHandle,
    driver_id: String,
    name: String,
    url: String,
    version: String,
) -> TaskResult {
    drivers_bios::download_and_run_driver_installer(&app, &driver_id, &name, &url, &version).await
}

#[tauri::command]
async fn scan_verified_ini_targets() -> Vec<VerifiedIniTarget> {
    tokio::task::spawn_blocking(verified_optimizations::scan_verified_ini_targets)
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn get_verified_optimizations_status(
    ini_paths: std::collections::HashMap<String, String>,
) -> VerifiedOptimizationsStatus {
    tokio::task::spawn_blocking(move || {
        verified_optimizations::get_verified_optimizations_status(&ini_paths)
    })
    .await
    .unwrap_or_else(|_| VerifiedOptimizationsStatus {
        states: std::collections::HashMap::new(),
        system_drive_is_ssd: None,
        detected_vram_gb: None,
        ini_targets_status: std::collections::HashMap::new(),
    })
}

#[tauri::command]
async fn apply_verified_optimization(
    app: AppHandle,
    id: String,
    revert: bool,
    ini_path: Option<String>,
    vram_gb: Option<f64>,
) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        verified_optimizations::apply_verified_optimization(
            &app,
            &id,
            revert,
            ini_path.as_deref(),
            vram_gb,
        )
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn revert_verified_ini_backup(app: AppHandle, ini_path: String) -> TaskResult {
    tokio::task::spawn_blocking(move || {
        verified_optimizations::revert_verified_ini_backup(&app, &ini_path)
    })
    .await
    .unwrap_or_else(|e| TaskResult {
        ok: false,
        message: e.to_string(),
        detail: None,
    })
}

#[tauri::command]
async fn apply_verified_optimizations_batch(
    app: AppHandle,
    ids: Vec<String>,
    revert: bool,
    ini_paths: std::collections::HashMap<String, String>,
    vram_gb: Option<f64>,
) -> Vec<VerifiedBatchItemResult> {
    let fallback_ids = ids.clone();
    tokio::task::spawn_blocking(move || {
        verified_optimizations::apply_verified_optimizations_batch(
            &app,
            &ids,
            revert,
            &ini_paths,
            vram_gb,
        )
    })
    .await
    .unwrap_or_else(|e| {
        fallback_ids
            .into_iter()
            .map(|id| VerifiedBatchItemResult {
                id,
                ok: false,
                skipped: false,
                message: e.to_string(),
            })
            .collect()
    })
}

#[tauri::command]
fn sync_game_profiles_config(
    app: AppHandle,
    config: GameAutoProfilesConfig,
) -> GameWatcherState {
    game_profiles::sync_game_profiles_config(&app, config)
}

#[tauri::command]
fn get_game_watcher_state() -> GameWatcherState {
    game_profiles::get_game_watcher_state()
}

#[tauri::command]
fn set_game_watcher_paused(app: AppHandle, paused: bool) -> GameWatcherState {
    game_profiles::set_game_watcher_paused(&app, paused)
}

#[tauri::command]
async fn apply_game_profile_now(app: AppHandle, profile_id: String) -> TaskResult {
    tokio::task::spawn_blocking(move || game_profiles::apply_game_profile_now(&app, &profile_id))
        .await
        .unwrap_or_else(|e| TaskResult {
            ok: false,
            message: e.to_string(),
            detail: None,
        })
}

#[tauri::command]
fn dismiss_pending_game_prompt(app: AppHandle, profile_id: String) -> GameWatcherState {
    game_profiles::dismiss_pending_game_prompt(&app, &profile_id)
}

#[tauri::command]
async fn restore_active_game_session(app: AppHandle) -> TaskResult {
    tokio::task::spawn_blocking(move || game_profiles::restore_active_game_session(&app))
        .await
        .unwrap_or_else(|e| TaskResult {
            ok: false,
            message: e.to_string(),
            detail: None,
        })
}

#[tauri::command]
async fn list_running_process_names() -> Vec<String> {
    tokio::task::spawn_blocking(game_profiles::list_running_process_names)
        .await
        .unwrap_or_default()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                game_profiles::restore_on_app_exit(window.app_handle());
            }
        })
        .setup(|app| {
            self_updater::finish_pending_update();
            let handle = app.handle().clone();
            device_watcher::start_device_watcher(handle);
            std::thread::spawn(|| {
                start_menu::ensure_windows_search_registration();
                win_notify::ensure_aumid_registered();
            });
            Ok(())
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_fivem_plugin_status,
            install_fivem_plugin,
            import_fivem_plugin_file,
            uninstall_fivem_plugin,
            get_app_version,
            check_self_update,
            apply_self_update,
            take_post_update_version,
            get_windows_username,
            send_windows_notification,
            get_peripheral_batteries,
            get_hardware_info,
            get_portable_paths,
            load_profile_json,
            save_profile_json,
            read_text_file,
            relaunch_as_admin,
            open_folder,
            check_path_exists,
            check_installed_winget,
            install_app,
            apply_game_action,
            apply_custom_file,
            check_winget_upgrades,
            upgrade_winget_app,
            list_installed_ai_skills,
            install_ai_skill,
            create_restore_point,
            run_tweak,
            preview_github_latest,
            get_fivem_graphics_status,
            apply_fivem_graphics_preset,
            get_valorant_display_status,
            setup_nvidia_1568_and_fullscreen,
            setup_nvidia_custom_resolution,
            switch_primary_resolution,
            list_monitors_refresh_rates,
            apply_max_refresh_rate,
            open_nvidia_control_panel,
            get_live_perf_snapshot,
            get_perf_history,
            clear_perf_history,
            start_perf_stream,
            stop_perf_stream,
            optimize_ram_now,
            get_tweaks_state,
            run_quick_mode,
            list_heavy_processes,
            end_process_by_name,
            list_startup_items,
            toggle_startup_item,
            get_active_dns,
            run_dns_benchmark,
            apply_dns_servers,
            reset_dns_dhcp,
            get_ks_graphic_status,
            install_ks_iksi,
            remove_ks_iksi,
            install_ks_iksm,
            remove_ks_iksm,
            install_sound_mod,
            restore_original_sound,
            get_fivem_cache_status,
            clean_fivem_cache,
            get_reshade_status,
            install_reshade,
            remove_reshade,
            save_reshade_config,
            get_fivem_keybinds_status,
            get_ronaldo_keybinds_preset,
            save_fivem_keybinds,
            restore_fivem_keybinds_backup,
            get_medal_status,
            save_medal_config,
            restore_medal_backup,
            open_medal,
            list_storage_drives,
            scan_storage_disk,
            cancel_storage_scan,
            get_storage_subtree,
            delete_storage_items,
            reveal_storage_in_explorer,
            scan_quick_cleanup,
            run_quick_cleanup,
            scan_space_hotspots,
            empty_storage_recycle_bin,
            scan_drivers_and_bios,
            install_windows_driver_updates,
            download_and_run_driver_installer,
            scan_verified_ini_targets,
            get_verified_optimizations_status,
            apply_verified_optimization,
            revert_verified_ini_backup,
            apply_verified_optimizations_batch,
            sync_game_profiles_config,
            get_game_watcher_state,
            set_game_watcher_paused,
            apply_game_profile_now,
            dismiss_pending_game_prompt,
            restore_active_game_session,
            list_running_process_names
        ])
        .run(tauri::generate_context!())
        .expect("Erro ao iniciar ForgePC");
}
