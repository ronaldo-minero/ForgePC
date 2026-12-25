use crate::models::{MonitorDisplayInfo, TaskResult, ValorantDisplayStatus};
use crate::system_ops::emit_log;
use std::ffi::{c_char, c_void, CStr, CString};
use std::os::windows::process::CommandExt;
use std::process::Command;
use tauri::AppHandle;

const CREATE_NO_WINDOW: u32 = 0x08000000;
const ENUM_CURRENT_SETTINGS: u32 = u32::MAX;
const DISPLAY_DEVICE_ACTIVE: u32 = 0x00000001;
const DISPLAY_DEVICE_PRIMARY_DEVICE: u32 = 0x00000004;

const DM_DISPLAYFIXEDOUTPUT: u32 = 0x20000000;
const DM_BITSPERPEL: u32 = 0x00040000;
const DM_PELSWIDTH: u32 = 0x00080000;
const DM_PELSHEIGHT: u32 = 0x00100000;
const DM_DISPLAYFREQUENCY: u32 = 0x00400000;
const DMDFO_STRETCH: u32 = 1;
const CDS_UPDATEREGISTRY: u32 = 0x00000001;

// DisplayConfig (CCD) constants
const QDC_ONLY_ACTIVE_PATHS: u32 = 0x00000002;
const DISPLAYCONFIG_SCALING_STRETCHED: u32 = 3;
const SDC_USE_SUPPLIED_DISPLAY_CONFIG: u32 = 0x00000020;
const SDC_APPLY: u32 = 0x00000080;
const SDC_ALLOW_CHANGES: u32 = 0x00000400;
const SDC_SAVE_TO_DATABASE: u32 = 0x00000200;

#[repr(C)]
#[derive(Clone, Copy)]
struct DisplayDeviceA {
    cb: u32,
    device_name: [u8; 32],
    device_string: [u8; 128],
    state_flags: u32,
    device_id: [u8; 128],
    device_key: [u8; 128],
}

impl Default for DisplayDeviceA {
    fn default() -> Self {
        Self {
            cb: std::mem::size_of::<Self>() as u32,
            device_name: [0; 32],
            device_string: [0; 128],
            state_flags: 0,
            device_id: [0; 128],
            device_key: [0; 128],
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
struct DevModeA {
    dm_device_name: [u8; 32],
    dm_spec_version: u16,
    dm_driver_version: u16,
    dm_size: u16,
    dm_driver_extra: u16,
    dm_fields: u32,
    dm_position_x: i32,
    dm_position_y: i32,
    dm_display_orientation: u32,
    dm_display_fixed_output: u32,
    dm_color: i16,
    dm_duplex: i16,
    dm_y_resolution: i16,
    dm_tt_option: i16,
    dm_collate: i16,
    dm_form_name: [u8; 32],
    dm_log_pixels: u16,
    dm_bits_per_pel: u32,
    dm_pels_width: u32,
    dm_pels_height: u32,
    dm_display_flags: u32,
    dm_display_frequency: u32,
    dm_icm_method: u32,
    dm_icm_intent: u32,
    dm_media_type: u32,
    dm_dither_type: u32,
    dm_reserved1: u32,
    dm_reserved2: u32,
    dm_panning_width: u32,
    dm_panning_height: u32,
}

impl Default for DevModeA {
    fn default() -> Self {
        let mut dm: Self = unsafe { std::mem::zeroed() };
        dm.dm_size = std::mem::size_of::<Self>() as u16;
        dm
    }
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Luid {
    low_part: u32,
    high_part: i32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct DisplayConfigRational {
    numerator: u32,
    denominator: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct DisplayConfigPathSourceInfo {
    adapter_id: Luid,
    id: u32,
    mode_info_idx: u32,
    status_flags: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct DisplayConfigPathTargetInfo {
    adapter_id: Luid,
    id: u32,
    mode_info_idx: u32,
    output_technology: u32,
    rotation: u32,
    scaling: u32,
    refresh_rate: DisplayConfigRational,
    scanline_ordering: u32,
    target_available: i32,
    status_flags: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct DisplayConfigPathInfo {
    source_info: DisplayConfigPathSourceInfo,
    target_info: DisplayConfigPathTargetInfo,
    flags: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct DisplayConfigModeInfo {
    info_type: u32,
    id: u32,
    adapter_id: Luid,
    union_data: [u8; 48],
}

impl Default for DisplayConfigModeInfo {
    fn default() -> Self {
        unsafe { std::mem::zeroed() }
    }
}

#[link(name = "user32")]
extern "system" {
    fn EnumDisplayDevicesA(
        lp_device: *const c_char,
        i_dev_num: u32,
        lp_display_device: *mut DisplayDeviceA,
        dw_flags: u32,
    ) -> i32;

    fn EnumDisplaySettingsA(
        lpsz_device_name: *const c_char,
        i_mode_num: u32,
        lp_dev_mode: *mut DevModeA,
    ) -> i32;

    fn ChangeDisplaySettingsExA(
        lpsz_device_name: *const c_char,
        lp_dev_mode: *mut DevModeA,
        hwnd: *mut c_void,
        dwflags: u32,
        lparam: *mut c_void,
    ) -> i32;

    fn GetDisplayConfigBufferSizes(
        flags: u32,
        num_path_array_elements: *mut u32,
        num_mode_info_array_elements: *mut u32,
    ) -> i32;

    fn QueryDisplayConfig(
        flags: u32,
        num_path_array_elements: *mut u32,
        path_array: *mut DisplayConfigPathInfo,
        num_mode_info_array_elements: *mut u32,
        mode_info_array: *mut DisplayConfigModeInfo,
        current_topology_id: *mut u32,
    ) -> i32;

    fn SetDisplayConfig(
        num_path_array_elements: u32,
        path_array: *mut DisplayConfigPathInfo,
        num_mode_info_array_elements: u32,
        mode_info_array: *mut DisplayConfigModeInfo,
        flags: u32,
    ) -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryA(lp_lib_file_name: *const c_char) -> *mut c_void;
    fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const c_char) -> *mut c_void;
    fn FreeLibrary(h_lib_module: *mut c_void) -> i32;
}

fn cstr_from_buf(buf: &[u8]) -> String {
    let end = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
    String::from_utf8_lossy(&buf[..end]).to_string()
}

fn get_primary_display_name() -> String {
    for idx in 0..16 {
        let mut dd = DisplayDeviceA::default();
        let ok = unsafe { EnumDisplayDevicesA(std::ptr::null(), idx, &mut dd, 0) };
        if ok == 0 {
            break;
        }
        if (dd.state_flags & DISPLAY_DEVICE_ACTIVE) != 0
            && (dd.state_flags & DISPLAY_DEVICE_PRIMARY_DEVICE) != 0
        {
            return cstr_from_buf(&dd.device_name);
        }
    }
    "\\\\.\\DISPLAY1".to_string()
}

fn get_current_mode(device_name: &str) -> (u32, u32, u32) {
    let c_dev = CString::new(device_name).ok();
    let ptr = c_dev.as_ref().map(|c| c.as_ptr()).unwrap_or(std::ptr::null());
    let mut dm = DevModeA::default();
    let ok = unsafe { EnumDisplaySettingsA(ptr, ENUM_CURRENT_SETTINGS, &mut dm) };
    if ok != 0 {
        (dm.dm_pels_width, dm.dm_pels_height, dm.dm_display_frequency)
    } else {
        (1920, 1080, 60)
    }
}

/// Retorna `(width, height, hz)` atuais do monitor principal para snapshot e restauração fiel.
pub fn get_primary_current_mode() -> (u32, u32, u32) {
    let primary = get_primary_display_name();
    get_current_mode(&primary)
}

fn has_resolution_mode(device_name: &str, target_w: u32, target_h: u32) -> (bool, u32) {
    let c_dev = CString::new(device_name).ok();
    let ptr = c_dev.as_ref().map(|c| c.as_ptr()).unwrap_or(std::ptr::null());
    let mut best_hz = 0u32;
    let mut idx = 0u32;
    loop {
        let mut dm = DevModeA::default();
        let ok = unsafe { EnumDisplaySettingsA(ptr, idx, &mut dm) };
        if ok == 0 {
            break;
        }
        if dm.dm_pels_width == target_w && dm.dm_pels_height == target_h {
            if dm.dm_display_frequency > best_hz {
                best_hz = dm.dm_display_frequency;
            }
        }
        idx += 1;
        if idx > 2000 {
            break;
        }
    }
    (best_hz > 0, best_hz)
}

fn check_primary_scaling_is_stretched() -> bool {
    let mut num_paths = 0u32;
    let mut num_modes = 0u32;
    let rc = unsafe {
        GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut num_paths, &mut num_modes)
    };
    if rc != 0 || num_paths == 0 {
        return false;
    }
    let mut paths = vec![DisplayConfigPathInfo::default(); num_paths as usize];
    let mut modes = vec![DisplayConfigModeInfo::default(); num_modes as usize];
    let rc2 = unsafe {
        QueryDisplayConfig(
            QDC_ONLY_ACTIVE_PATHS,
            &mut num_paths,
            paths.as_mut_ptr(),
            &mut num_modes,
            modes.as_mut_ptr(),
            std::ptr::null_mut(),
        )
    };
    if rc2 != 0 {
        return false;
    }
    // Find primary path (source mode position 0,0) or fallback to first path
    for p in &paths[..num_paths as usize] {
        let idx = p.source_info.mode_info_idx as usize;
        if idx < num_modes as usize && modes[idx].info_type == 1 {
            // DISPLAYCONFIG_SOURCE_MODE: width(u32), height(u32), pixelFormat(u32), pos.x(i32), pos.y(i32)
            let px = i32::from_le_bytes([
                modes[idx].union_data[12],
                modes[idx].union_data[13],
                modes[idx].union_data[14],
                modes[idx].union_data[15],
            ]);
            let py = i32::from_le_bytes([
                modes[idx].union_data[16],
                modes[idx].union_data[17],
                modes[idx].union_data[18],
                modes[idx].union_data[19],
            ]);
            if px == 0 && py == 0 {
                return p.target_info.scaling == DISPLAYCONFIG_SCALING_STRETCHED;
            }
        }
    }
    paths
        .first()
        .map(|p| p.target_info.scaling == DISPLAYCONFIG_SCALING_STRETCHED)
        .unwrap_or(false)
}

fn set_primary_scaling_stretched() -> Result<(), String> {
    let mut num_paths = 0u32;
    let mut num_modes = 0u32;
    let rc = unsafe {
        GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut num_paths, &mut num_modes)
    };
    if rc != 0 || num_paths == 0 {
        return Err(format!("GetDisplayConfigBufferSizes falhou (rc={})", rc));
    }
    let mut paths = vec![DisplayConfigPathInfo::default(); num_paths as usize];
    let mut modes = vec![DisplayConfigModeInfo::default(); num_modes as usize];
    let rc2 = unsafe {
        QueryDisplayConfig(
            QDC_ONLY_ACTIVE_PATHS,
            &mut num_paths,
            paths.as_mut_ptr(),
            &mut num_modes,
            modes.as_mut_ptr(),
            std::ptr::null_mut(),
        )
    };
    if rc2 != 0 {
        return Err(format!("QueryDisplayConfig falhou (rc={})", rc2));
    }

    let mut updated = false;
    for p in &mut paths[..num_paths as usize] {
        let idx = p.source_info.mode_info_idx as usize;
        if idx < num_modes as usize && modes[idx].info_type == 1 {
            let px = i32::from_le_bytes([
                modes[idx].union_data[12],
                modes[idx].union_data[13],
                modes[idx].union_data[14],
                modes[idx].union_data[15],
            ]);
            let py = i32::from_le_bytes([
                modes[idx].union_data[16],
                modes[idx].union_data[17],
                modes[idx].union_data[18],
                modes[idx].union_data[19],
            ]);
            if px == 0 && py == 0 {
                p.target_info.scaling = DISPLAYCONFIG_SCALING_STRETCHED;
                updated = true;
            }
        }
    }
    if !updated && !paths.is_empty() {
        paths[0].target_info.scaling = DISPLAYCONFIG_SCALING_STRETCHED;
    }

    let rc3 = unsafe {
        SetDisplayConfig(
            num_paths,
            paths.as_mut_ptr(),
            num_modes,
            modes.as_mut_ptr(),
            SDC_APPLY | SDC_USE_SUPPLIED_DISPLAY_CONFIG | SDC_SAVE_TO_DATABASE | SDC_ALLOW_CHANGES,
        )
    };
    if rc3 != 0 {
        return Err(format!("SetDisplayConfig retornou erro {}", rc3));
    }
    Ok(())
}

/// Exact 144-byte NV_CUSTOM_DISPLAY_V1 verified via NvAPI_DISP_EnumCustomDisplay
/// for 1568x1080 @ 180Hz progressive on 1920x1080@180Hz monitor.
const NV_CUSTOM_1568X1080_180HZ: [u8; 144] = [
    0x90, 0x00, 0x01, 0x00, // version = 144 | (1 << 16)
    0x20, 0x06, 0x00, 0x00, // width = 1568
    0x38, 0x04, 0x00, 0x00, // height = 1080
    0x20, 0x00, 0x00, 0x00, // depth = 32
    0x15, 0x00, 0x00, 0x00, // colorFormat = 21 (A8R8G8B8)
    0x00, 0x00, 0x00, 0x00, // srcPartition.x
    0x00, 0x00, 0x00, 0x00, // srcPartition.y
    0x00, 0x00, 0x00, 0x00, // srcPartition.w
    0x00, 0x00, 0x00, 0x00, // srcPartition.h
    0x00, 0x00, 0x80, 0x3F, // xRatio = 1.0
    0x00, 0x00, 0x80, 0x3F, // yRatio = 1.0
    // NV_TIMING (1920x1080 @ 180.000Hz active timing, CVT-RB)
    0x80, 0x07, 0x00, 0x00, 0x30, 0x00, 0x40, 0x00, 0x20, 0x08, 0x00, 0x00,
    0x38, 0x04, 0x00, 0x00, 0x03, 0x00, 0x05, 0x00, 0x52, 0x04, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0xC1, 0xA1, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0xB4, 0x00, 0x00, 0x00, 0x20, 0xBF, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x00, 0x00, 0x00, 0x1C, 0x00, 0x40,
    // timing name: "CUST:1920x1080x180.000Hz"
    0x43, 0x55, 0x53, 0x54, 0x3A, 0x31, 0x39, 0x32, 0x30, 0x78, 0x31, 0x30,
    0x38, 0x30, 0x78, 0x31, 0x38, 0x30, 0x2E, 0x30, 0x30, 0x30, 0x48, 0x7A,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
];

fn create_nvapi_custom_resolution(
    device_name: &str,
    width: u32,
    height: u32,
    monitor_hz: u32,
) -> Result<String, String> {
    let dll_name = CString::new("nvapi64.dll").unwrap();
    let hmod = unsafe { LoadLibraryA(dll_name.as_ptr()) };
    if hmod.is_null() {
        return Err("Driver NVIDIA (nvapi64.dll) não detectado. Instale o driver da NVIDIA primeiro.".into());
    }

    let qi_name = CString::new("nvapi_QueryInterface").unwrap();
    let qi_ptr = unsafe { GetProcAddress(hmod, qi_name.as_ptr()) };
    if qi_ptr.is_null() {
        unsafe { FreeLibrary(hmod) };
        return Err("nvapi_QueryInterface indisponível na nvapi64.dll.".into());
    }

    type QueryInterfaceFn = unsafe extern "C" fn(u32) -> *const c_void;
    type NvInitFn = unsafe extern "C" fn() -> i32;
    type NvGetDispIdFn = unsafe extern "C" fn(*const c_char, *mut u32) -> i32;
    type NvTryCustFn = unsafe extern "C" fn(*const u32, u32, *mut u8) -> i32;
    type NvSaveCustFn = unsafe extern "C" fn(*const u32, u32, u32, u32) -> i32;
    type NvRevertCustFn = unsafe extern "C" fn(*const u32, u32) -> i32;

    let query_interface: QueryInterfaceFn = unsafe { std::mem::transmute(qi_ptr) };

    let res = (|| -> Result<String, String> {
        let p_init = unsafe { query_interface(0x0150E828) };
        let p_get_id = unsafe { query_interface(0xAE457190) };
        let p_try = unsafe { query_interface(0x1F7DB630) };
        let p_save = unsafe { query_interface(0x49882876) };
        let p_revert = unsafe { query_interface(0xCBBD40F0) };

        if p_init.is_null() || p_get_id.is_null() || p_try.is_null() || p_save.is_null() {
            return Err("Funções NVAPI de resolução personalizada não encontradas.".into());
        }

        let nv_init: NvInitFn = unsafe { std::mem::transmute(p_init) };
        let rc_init = unsafe { nv_init() };
        if rc_init != 0 {
            return Err(format!("NvAPI_Initialize falhou (código {})", rc_init));
        }

        let nv_get_id: NvGetDispIdFn = unsafe { std::mem::transmute(p_get_id) };
        let c_dev = CString::new(device_name).map_err(|e| e.to_string())?;
        let mut disp_id: u32 = 0;
        let rc_id = unsafe { nv_get_id(c_dev.as_ptr(), &mut disp_id) };
        if rc_id != 0 {
            return Err(format!(
                "Não foi possível localizar o monitor principal {} na NVIDIA (código {}).",
                device_name, rc_id
            ));
        }

        let mut cust = NV_CUSTOM_1568X1080_180HZ;
        let w_bytes = width.to_le_bytes();
        cust[4..8].copy_from_slice(&w_bytes);
        let h_bytes = height.to_le_bytes();
        cust[8..12].copy_from_slice(&h_bytes);

        // If monitor native Hz isn't 180Hz, update rr (offset 80) and rr_x1k (offset 84) cleanly
        if monitor_hz > 0 && monitor_hz != 180 {
            let rr_bytes = (monitor_hz as u16).to_le_bytes();
            cust[80] = rr_bytes[0];
            cust[81] = rr_bytes[1];
            let rrx1k = (monitor_hz * 1000).to_le_bytes();
            cust[84] = rrx1k[0];
            cust[85] = rrx1k[1];
            cust[86] = rrx1k[2];
            cust[87] = rrx1k[3];
            // Let NVIDIA auto-compute timing when Hz differs from 180Hz
            for b in &mut cust[44..80] {
                *b = 0;
            }
        }

        let nv_try: NvTryCustFn = unsafe { std::mem::transmute(p_try) };
        let mut rc_try = unsafe { nv_try(&disp_id, 1, cust.as_mut_ptr()) };
        if rc_try != 0 {
            // Fallback: let NVIDIA driver auto-compute timing fields
            for b in &mut cust[44..80] {
                *b = 0;
            }
            rc_try = unsafe { nv_try(&disp_id, 1, cust.as_mut_ptr()) };
        }
        if rc_try != 0 {
            return Err(format!(
                "NvAPI_DISP_TryCustomDisplay ({}x{}) retornou erro {} no monitor {}.",
                width, height, rc_try, device_name
            ));
        }

        let nv_save: NvSaveCustFn = unsafe { std::mem::transmute(p_save) };
        let rc_save = unsafe { nv_save(&disp_id, 1, 1, 1) };

        if !p_revert.is_null() {
            let nv_revert: NvRevertCustFn = unsafe { std::mem::transmute(p_revert) };
            let _ = unsafe { nv_revert(&disp_id, 1) };
        }

        if rc_save != 0 {
            return Err(format!(
                "NvAPI_DISP_SaveCustomDisplay ({}x{}) retornou erro {}.",
                width, height, rc_save
            ));
        }

        Ok(format!(
            "Resolução {}x{} @{}Hz criada e salva no Painel NVIDIA ({}).",
            width,
            height,
            if monitor_hz > 0 { monitor_hz } else { 180 },
            device_name
        ))
    })();

    unsafe { FreeLibrary(hmod) };
    res
}

pub fn get_valorant_display_status() -> ValorantDisplayStatus {
    let primary_device = get_primary_display_name();
    let (cur_w, cur_h, cur_hz) = get_current_mode(&primary_device);
    let (has_1568, hz_1568) = has_resolution_mode(&primary_device, 1568, 1080);
    let (has_1024, hz_1024) = has_resolution_mode(&primary_device, 1024, 1024);
    let (has_1100, hz_1100) = has_resolution_mode(&primary_device, 1100, 1080);
    let is_fullscreen_scaling = check_primary_scaling_is_stretched();

    let nvapi_path = std::env::var("SystemRoot")
        .map(|r| format!("{}\\System32\\nvapi64.dll", r))
        .unwrap_or_else(|_| "C:\\Windows\\System32\\nvapi64.dll".to_string());
    let nvidia_driver_ready = std::path::Path::new(&nvapi_path).exists();

    ValorantDisplayStatus {
        primary_device,
        current_width: cur_w,
        current_height: cur_h,
        current_hz: cur_hz,
        has_1568_mode: has_1568,
        mode_1568_hz: if hz_1568 > 0 { hz_1568 } else { cur_hz },
        has_1024_mode: has_1024,
        mode_1024_hz: if hz_1024 > 0 { hz_1024 } else { cur_hz },
        has_1100_mode: has_1100,
        mode_1100_hz: if hz_1100 > 0 { hz_1100 } else { cur_hz },
        is_fullscreen_scaling,
        nvidia_driver_ready,
    }
}

pub fn setup_nvidia_custom_resolution(
    app: &AppHandle,
    width: u32,
    height: u32,
    label: &str,
) -> TaskResult {
    let source = if label.trim().is_empty() {
        "NVIDIA · Resolução".to_string()
    } else {
        format!("{} · NVIDIA", label.trim())
    };
    let primary = get_primary_display_name();
    let (_, _, cur_hz) = get_current_mode(&primary);
    let (already_exists, _) = has_resolution_mode(&primary, width, height);

    emit_log(
        app,
        "info",
        &source,
        format!("Monitor principal detectado: {} (@{}Hz)", primary, cur_hz),
    );

    let mut notes: Vec<String> = Vec::new();

    if already_exists {
        emit_log(
            app,
            "info",
            &source,
            format!("Resolução {}x{} já está criada no Painel NVIDIA.", width, height),
        );
        notes.push(format!("{}x{} já existente", width, height));
    } else {
        emit_log(
            app,
            "info",
            &source,
            format!("Criando resolução personalizada {}x{} @{}Hz via NVAPI...", width, height, cur_hz),
        );
        match create_nvapi_custom_resolution(&primary, width, height, cur_hz) {
            Ok(msg) => {
                emit_log(app, "success", &source, &msg);
                notes.push(format!("{}x{} criada no Painel NVIDIA", width, height));
            }
            Err(e) => {
                emit_log(app, "error", &source, &e);
                return TaskResult {
                    ok: false,
                    message: e,
                    detail: None,
                };
            }
        }
    }

    emit_log(
        app,
        "info",
        &source,
        "Aplicando modo de escala: Tela inteira (Stretched) no monitor principal...",
    );
    match set_primary_scaling_stretched() {
        Ok(_) => {
            emit_log(
                app,
                "success",
                &source,
                "Modo de escala 'Tela inteira' aplicado com sucesso!",
            );
            notes.push("Escala Tela Inteira ativa".into());
        }
        Err(e) => {
            emit_log(app, "warn", &source, format!("Aviso ao definir escala: {}", e));
            notes.push("Verifique escala no Painel NVIDIA".into());
        }
    }

    TaskResult {
        ok: true,
        message: format!("{} configurado: {}!", label, notes.join(" | ")),
        detail: Some(primary),
    }
}

pub fn setup_nvidia_1568_and_fullscreen(app: &AppHandle) -> TaskResult {
    let source = "VALORANT · NVIDIA";
    let primary = get_primary_display_name();
    let (_, _, cur_hz) = get_current_mode(&primary);

    emit_log(
        app,
        "info",
        source,
        format!("Monitor principal detectado: {} (@{}Hz)", primary, cur_hz),
    );

    let mut notes: Vec<String> = Vec::new();
    let targets: [(u32, u32); 2] = [(1568, 1080), (1024, 1024)];

    for (w, h) in targets {
        let (already_exists, _) = has_resolution_mode(&primary, w, h);
        if already_exists {
            emit_log(
                app,
                "info",
                source,
                format!("Resolução {}x{} já está criada no Painel NVIDIA.", w, h),
            );
            notes.push(format!("{}x{} OK", w, h));
        } else {
            emit_log(
                app,
                "info",
                source,
                format!("Criando resolução personalizada {}x{} @{}Hz via NVAPI...", w, h, cur_hz),
            );
            match create_nvapi_custom_resolution(&primary, w, h, cur_hz) {
                Ok(msg) => {
                    emit_log(app, "success", source, &msg);
                    notes.push(format!("{}x{} criada", w, h));
                }
                Err(e) => {
                    emit_log(app, "error", source, &e);
                    return TaskResult {
                        ok: false,
                        message: e,
                        detail: None,
                    };
                }
            }
        }
    }

    // Apply Windows DisplayConfig Scaling = Stretched (Tela inteira)
    emit_log(
        app,
        "info",
        source,
        "Aplicando modo de escala: Tela inteira (Stretched) no monitor principal...",
    );
    match set_primary_scaling_stretched() {
        Ok(_) => {
            emit_log(
                app,
                "success",
                source,
                "Modo de escala 'Tela inteira' aplicado com sucesso!",
            );
            notes.push("Escala Tela Inteira ativa".into());
        }
        Err(e) => {
            emit_log(app, "warn", source, format!("Aviso ao definir escala: {}", e));
            notes.push("Verifique escala no Painel NVIDIA".into());
        }
    }

    TaskResult {
        ok: true,
        message: format!("VALORANT configurado: {}!", notes.join(" | ")),
        detail: Some(primary),
    }
}

pub fn switch_primary_resolution(
    app: &AppHandle,
    width: u32,
    height: u32,
    hz: Option<u32>,
) -> TaskResult {
    let source = "Monitor · Resolução";
    let primary = get_primary_display_name();
    let (_, _, cur_hz) = get_current_mode(&primary);
    let desired_hz = hz.unwrap_or(cur_hz);

    let c_dev = match CString::new(primary.clone()) {
        Ok(c) => c,
        Err(e) => return TaskResult { ok: false, message: e.to_string(), detail: None },
    };

    // Find the exact driver-validated DEVMODEA from EnumDisplaySettingsA to avoid DISP_CHANGE_BADMODE (-2)
    let mut best_mode: Option<DevModeA> = None;
    let mut best_hz: u32 = 0;
    let mut idx: u32 = 0;
    loop {
        let mut candidate = DevModeA::default();
        let ok = unsafe { EnumDisplaySettingsA(c_dev.as_ptr(), idx, &mut candidate) };
        if ok == 0 {
            break;
        }
        if candidate.dm_pels_width == width
            && candidate.dm_pels_height == height
            && candidate.dm_bits_per_pel == 32
        {
            if candidate.dm_display_frequency == desired_hz {
                best_mode = Some(candidate);
                best_hz = candidate.dm_display_frequency;
                break;
            }
            if candidate.dm_display_frequency > best_hz {
                best_hz = candidate.dm_display_frequency;
                best_mode = Some(candidate);
            }
        }
        idx += 1;
        if idx > 2000 {
            break;
        }
    }

    let Some(mut dm) = best_mode else {
        let msg = format!(
            "Modo {}x{} não encontrado em {}. Clique em 'Criar {}x{}' primeiro!",
            width, height, primary, width, height
        );
        emit_log(app, "error", source, &msg);
        return TaskResult { ok: false, message: msg, detail: None };
    };

    // Only set DMDFO_STRETCH on non-native stretched modes; keep driver fields untouched for native 1920x1080
    dm.dm_fields = DM_PELSWIDTH | DM_PELSHEIGHT | DM_BITSPERPEL | DM_DISPLAYFREQUENCY;
    if width != 1920 || height != 1080 {
        dm.dm_fields |= DM_DISPLAYFIXEDOUTPUT;
        dm.dm_display_fixed_output = DMDFO_STRETCH;
    }

    let mut rc = unsafe {
        ChangeDisplaySettingsExA(
            c_dev.as_ptr(),
            &mut dm,
            std::ptr::null_mut(),
            CDS_UPDATEREGISTRY,
            std::ptr::null_mut(),
        )
    };

    // Retry without DM_DISPLAYFIXEDOUTPUT if driver prefers scaling via DisplayConfig alone
    if rc != 0 && (dm.dm_fields & DM_DISPLAYFIXEDOUTPUT) != 0 {
        dm.dm_fields &= !DM_DISPLAYFIXEDOUTPUT;
        rc = unsafe {
            ChangeDisplaySettingsExA(
                c_dev.as_ptr(),
                &mut dm,
                std::ptr::null_mut(),
                CDS_UPDATEREGISTRY,
                std::ptr::null_mut(),
            )
        };
    }

    if rc == 0 {
        let _ = set_primary_scaling_stretched();
        let msg = format!(
            "Resolução alterada para {}x{} @{}Hz (Tela inteira) em {}.",
            width, height, best_hz, primary
        );
        emit_log(app, "success", source, &msg);
        TaskResult {
            ok: true,
            message: msg,
            detail: None,
        }
    } else {
        let msg = format!(
            "Não foi possível aplicar {}x{} @{}Hz (código {}).",
            width, height, best_hz, rc
        );
        emit_log(app, "error", source, &msg);
        TaskResult {
            ok: false,
            message: msg,
            detail: None,
        }
    }
}

pub fn list_monitors_refresh_rates() -> Vec<MonitorDisplayInfo> {
    let mut monitors = Vec::new();
    for idx in 0..16 {
        let mut dd = DisplayDeviceA::default();
        let ok = unsafe { EnumDisplayDevicesA(std::ptr::null(), idx, &mut dd, 0) };
        if ok == 0 {
            break;
        }
        if (dd.state_flags & DISPLAY_DEVICE_ACTIVE) == 0 {
            continue;
        }
        let dev_name = cstr_from_buf(&dd.device_name);
        if dev_name.is_empty() {
            continue;
        }
        let is_primary = (dd.state_flags & DISPLAY_DEVICE_PRIMARY_DEVICE) != 0;
        let (width, height, current_hz) = get_current_mode(&dev_name);
        if width == 0 || height == 0 {
            continue;
        }
        let (_, best_hz) = has_resolution_mode(&dev_name, width, height);
        let max_hz = best_hz.max(current_hz);

        // Read friendly monitor name attached to this display adapter output
        let mut mon_name = String::new();
        if let Ok(c_dev) = CString::new(dev_name.as_str()) {
            let mut mon = DisplayDeviceA::default();
            if unsafe { EnumDisplayDevicesA(c_dev.as_ptr(), 0, &mut mon, 0) } != 0 {
                let s = cstr_from_buf(&mon.device_string).trim().to_string();
                if !s.is_empty() && !s.eq_ignore_ascii_case("generic pnp monitor") {
                    mon_name = s;
                }
            }
        }
        let short_id = dev_name.trim_start_matches("\\\\.\\");
        let friendly_name = if !mon_name.is_empty() {
            format!("{} ({})", mon_name, short_id)
        } else if is_primary {
            format!("Monitor Principal ({})", short_id)
        } else {
            format!("Monitor {}", short_id)
        };

        monitors.push(MonitorDisplayInfo {
            device_name: dev_name,
            friendly_name,
            is_primary,
            width,
            height,
            current_hz,
            max_hz,
            needs_boost: max_hz > current_hz,
        });
    }
    monitors.sort_by_key(|m| !m.is_primary);
    monitors
}

pub fn apply_max_refresh_rate(app: &AppHandle, device_name: Option<&str>) -> TaskResult {
    let source = "Tela & Monitores";
    let monitors = list_monitors_refresh_rates();
    if monitors.is_empty() {
        return TaskResult {
            ok: false,
            message: "Nenhum monitor ativo detectado.".into(),
            detail: None,
        };
    }

    let targets: Vec<MonitorDisplayInfo> = match device_name {
        Some(target) if !target.trim().is_empty() => monitors
            .into_iter()
            .filter(|m| m.device_name.eq_ignore_ascii_case(target.trim()))
            .collect(),
        _ => monitors,
    };

    if targets.is_empty() {
        return TaskResult {
            ok: false,
            message: "Monitor especificado não encontrado.".into(),
            detail: None,
        };
    }

    let mut applied = Vec::new();
    let mut already_max = Vec::new();
    let mut errors = Vec::new();

    for m in targets {
        if !m.needs_boost {
            already_max.push(format!("{} já em {}Hz", m.friendly_name, m.current_hz));
            continue;
        }
        let Ok(c_dev) = CString::new(m.device_name.as_str()) else {
            continue;
        };
        let mut dm = DevModeA::default();
        if unsafe { EnumDisplaySettingsA(c_dev.as_ptr(), ENUM_CURRENT_SETTINGS, &mut dm) } == 0 {
            errors.push(format!("{}: falha ao ler modo atual", m.friendly_name));
            continue;
        }
        dm.dm_display_frequency = m.max_hz;
        dm.dm_fields |= DM_PELSWIDTH | DM_PELSHEIGHT | DM_BITSPERPEL | DM_DISPLAYFREQUENCY;
        let rc = unsafe {
            ChangeDisplaySettingsExA(
                c_dev.as_ptr(),
                &mut dm,
                std::ptr::null_mut(),
                CDS_UPDATEREGISTRY,
                std::ptr::null_mut(),
            )
        };
        if rc == 0 {
            let line = format!("{} atualizado: {}Hz → {}Hz", m.friendly_name, m.current_hz, m.max_hz);
            emit_log(app, "success", source, &line);
            applied.push(line);
        } else {
            let line = format!("{}: erro {} ao aplicar {}Hz", m.friendly_name, rc, m.max_hz);
            emit_log(app, "warn", source, &line);
            errors.push(line);
        }
    }

    if !applied.is_empty() {
        TaskResult {
            ok: errors.is_empty(),
            message: applied.join(" · "),
            detail: if errors.is_empty() { None } else { Some(errors.join("\n")) },
        }
    } else if !errors.is_empty() {
        TaskResult {
            ok: false,
            message: errors.join(" · "),
            detail: None,
        }
    } else {
        let msg = format!("Todos os monitores já estão no Hz máximo ({}).", already_max.join(" · "));
        emit_log(app, "info", source, &msg);
        TaskResult {
            ok: true,
            message: msg,
            detail: None,
        }
    }
}

pub fn open_nvidia_control_panel() -> Result<(), String> {
    // Try Microsoft Store / DCH NVIDIA Control Panel first (standard on Win11)
    let launched = Command::new("explorer.exe")
        .arg("shell:AppsFolder\\NVIDIACorp.NVIDIAControlPanel_56jybvy8sckqj!NVIDIACorp.NVIDIAControlPanel")
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();

    if launched.is_ok() {
        return Ok(());
    }

    Command::new("nvcplui.exe")
        .spawn()
        .map_err(|e| format!("Não foi possível abrir o Painel de Controle NVIDIA: {}", e))?;
    Ok(())
}

// Keep unused CStr warning quiet if needed
#[allow(dead_code)]
fn _keep_cstr(_: &CStr) {}
