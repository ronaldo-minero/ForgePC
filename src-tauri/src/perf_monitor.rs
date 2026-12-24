use crate::models::{LivePerfSnapshot, RamCleanResult};
use crate::system_ops::emit_log;
use std::collections::VecDeque;
use std::ffi::{c_char, c_void, CString};
use std::fs;
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

// ---- Win32 Kernel32 / Advapi32 / Ntdll FFI ----

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct FileTime {
    dw_low_date_time: u32,
    dw_high_date_time: u32,
}

impl FileTime {
    fn to_u64(self) -> u64 {
        ((self.dw_high_date_time as u64) << 32) | (self.dw_low_date_time as u64)
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
struct MemoryStatusEx {
    dw_length: u32,
    dw_memory_load: u32,
    ull_total_phys: u64,
    ull_avail_phys: u64,
    ull_total_page_file: u64,
    ull_avail_page_file: u64,
    ull_total_virtual: u64,
    ull_avail_virtual: u64,
    ull_avail_extended_virtual: u64,
}

impl Default for MemoryStatusEx {
    fn default() -> Self {
        Self {
            dw_length: std::mem::size_of::<Self>() as u32,
            dw_memory_load: 0,
            ull_total_phys: 0,
            ull_avail_phys: 0,
            ull_total_page_file: 0,
            ull_avail_page_file: 0,
            ull_total_virtual: 0,
            ull_avail_virtual: 0,
            ull_avail_extended_virtual: 0,
        }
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
struct LuidAndAttributes {
    luid: Luid,
    attributes: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct TokenPrivileges {
    privilege_count: u32,
    privileges: [LuidAndAttributes; 1],
}

const TOKEN_ADJUST_PRIVILEGES: u32 = 0x0020;
const TOKEN_QUERY: u32 = 0x0008;
const SE_PRIVILEGE_ENABLED: u32 = 0x00000002;
const SYSTEM_MEMORY_LIST_INFORMATION: u32 = 80;

#[link(name = "kernel32")]
extern "system" {
    fn GetSystemTimes(
        lp_idle_time: *mut FileTime,
        lp_kernel_time: *mut FileTime,
        lp_user_time: *mut FileTime,
    ) -> i32;
    fn GlobalMemoryStatusEx(lp_buffer: *mut MemoryStatusEx) -> i32;
    fn GetCurrentProcess() -> *mut c_void;
    fn CloseHandle(h_object: *mut c_void) -> i32;
    fn SetProcessWorkingSetSize(
        h_process: *mut c_void,
        dw_minimum_working_set_size: usize,
        dw_maximum_working_set_size: usize,
    ) -> i32;
    fn LoadLibraryA(lp_lib_file_name: *const c_char) -> *mut c_void;
    fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const c_char) -> *mut c_void;
    fn GetTickCount64() -> u64;
    fn GetActiveProcessorCount(group_number: u16) -> u32;
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct ProcessorPowerInformation {
    number: u32,
    max_mhz: u32,
    current_mhz: u32,
    mhz_limit: u32,
    max_idle_state: u32,
    current_idle_state: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct PerformanceInformation {
    cb: u32,
    commit_total: usize,
    commit_limit: usize,
    commit_peak: usize,
    physical_total: usize,
    physical_available: usize,
    system_cache: usize,
    kernel_total: usize,
    kernel_paged: usize,
    kernel_nonpaged: usize,
    page_size: usize,
    handle_count: u32,
    process_count: u32,
    thread_count: u32,
}

#[link(name = "powrprof")]
extern "system" {
    fn CallNtPowerInformation(
        information_level: i32,
        input_buffer: *const c_void,
        input_buffer_length: u32,
        output_buffer: *mut c_void,
        output_buffer_length: u32,
    ) -> i32;
}

#[link(name = "psapi")]
extern "system" {
    fn GetPerformanceInfo(p_performance_information: *mut PerformanceInformation, cb: u32) -> i32;
}

#[link(name = "advapi32")]
extern "system" {
    fn OpenProcessToken(
        process_handle: *mut c_void,
        desired_access: u32,
        token_handle: *mut *mut c_void,
    ) -> i32;
    fn LookupPrivilegeValueA(
        lp_system_name: *const c_char,
        lp_name: *const c_char,
        lp_luid: *mut Luid,
    ) -> i32;
    fn AdjustTokenPrivileges(
        token_handle: *mut c_void,
        disable_all_privileges: i32,
        new_state: *const TokenPrivileges,
        buffer_length: u32,
        previous_state: *mut c_void,
        return_length: *mut u32,
    ) -> i32;
}

// ---- CPU delta cache (zero sleep, ~0.01ms) ----
static LAST_CPU_TIMES: OnceLock<Mutex<Option<(u64, u64, u64)>>> = OnceLock::new();

fn sample_cpu_usage() -> (f64, f64, f64) {
    let mut idle = FileTime::default();
    let mut kernel = FileTime::default();
    let mut user = FileTime::default();
    if unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) } == 0 {
        return (0.0, 0.0, 0.0);
    }
    let i = idle.to_u64();
    let k = kernel.to_u64();
    let u = user.to_u64();

    let lock = LAST_CPU_TIMES.get_or_init(|| Mutex::new(None));
    let mut guard = match lock.lock() {
        Ok(g) => g,
        Err(_) => return (0.0, 0.0, 0.0),
    };

    let (total_pct, user_pct, kernel_pct) = if let Some((pi, pk, pu)) = *guard {
        let di = i.saturating_sub(pi);
        let dk = k.saturating_sub(pk);
        let du = u.saturating_sub(pu);
        let total = dk.saturating_add(du);
        if total > 0 {
            let kernel_busy = dk.saturating_sub(di);
            let busy = kernel_busy.saturating_add(du);
            let t = ((busy as f64) / (total as f64) * 100.0).clamp(0.0, 100.0);
            let up = ((du as f64) / (total as f64) * 100.0).clamp(0.0, 100.0);
            let kp = ((kernel_busy as f64) / (total as f64) * 100.0).clamp(0.0, 100.0);
            (t, up, kp)
        } else {
            (0.0, 0.0, 0.0)
        }
    } else {
        (0.0, 0.0, 0.0)
    };

    *guard = Some((i, k, u));
    (
        (total_pct * 10.0).round() / 10.0,
        (user_pct * 10.0).round() / 10.0,
        (kernel_pct * 10.0).round() / 10.0,
    )
}

// ---- Per-logical-core CPU utilization via ntdll!NtQuerySystemInformation(8) ----
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct SystemProcessorPerformanceInformation {
    idle_time: i64,
    kernel_time: i64,
    user_time: i64,
    dpc_time: i64,
    interrupt_time: i64,
    interrupt_count: u32,
    _pad: u32,
}

type NtQuerySystemInfoFn = unsafe extern "system" fn(u32, *mut c_void, u32, *mut u32) -> i32;
static NT_QUERY_SYS_INFO: OnceLock<Option<NtQuerySystemInfoFn>> = OnceLock::new();
static LAST_CORE_TIMES: OnceLock<Mutex<Vec<(u64, u64, u64)>>> = OnceLock::new();

fn load_nt_query_sys_info() -> Option<NtQuerySystemInfoFn> {
    let dll = CString::new("ntdll.dll").ok()?;
    let hmod = unsafe { LoadLibraryA(dll.as_ptr()) };
    if hmod.is_null() {
        return None;
    }
    let sym = CString::new("NtQuerySystemInformation").ok()?;
    let ptr = unsafe { GetProcAddress(hmod, sym.as_ptr()) };
    if ptr.is_null() {
        return None;
    }
    Some(unsafe { std::mem::transmute(ptr) })
}

fn sample_cpu_cores_percent() -> Vec<f64> {
    let Some(nt_query) = *NT_QUERY_SYS_INFO.get_or_init(load_nt_query_sys_info) else {
        return Vec::new();
    };
    let count = unsafe { GetActiveProcessorCount(0xFFFF) }.clamp(1, 256) as usize;
    let mut infos = vec![SystemProcessorPerformanceInformation::default(); count];
    let bytes = (infos.len() * std::mem::size_of::<SystemProcessorPerformanceInformation>()) as u32;
    let mut ret_len: u32 = 0;
    // SystemProcessorPerformanceInformation = 8
    let status = unsafe {
        nt_query(
            8,
            infos.as_mut_ptr() as *mut c_void,
            bytes,
            &mut ret_len,
        )
    };
    if status < 0 {
        return Vec::new();
    }
    let valid_count = ((ret_len as usize)
        / std::mem::size_of::<SystemProcessorPerformanceInformation>())
        .min(infos.len());
    if valid_count == 0 {
        return Vec::new();
    }

    let lock = LAST_CORE_TIMES.get_or_init(|| Mutex::new(Vec::new()));
    let mut prev = match lock.lock() {
        Ok(g) => g,
        Err(_) => return Vec::new(),
    };

    let mut result = Vec::with_capacity(valid_count);
    let mut next_prev = Vec::with_capacity(valid_count);

    for (idx, info) in infos[..valid_count].iter().enumerate() {
        let i = info.idle_time.max(0) as u64;
        let k = info.kernel_time.max(0) as u64;
        let u = info.user_time.max(0) as u64;
        next_prev.push((i, k, u));

        let pct = if let Some(&(pi, pk, pu)) = prev.get(idx) {
            let di = i.saturating_sub(pi);
            let dk = k.saturating_sub(pk);
            let du = u.saturating_sub(pu);
            let total = dk.saturating_add(du);
            if total > 0 {
                let busy = total.saturating_sub(di);
                ((busy as f64) / (total as f64) * 100.0).clamp(0.0, 100.0)
            } else {
                0.0
            }
        } else {
            0.0
        };
        result.push((pct * 10.0).round() / 10.0);
    }

    *prev = next_prev;
    result
}

fn read_ram_mb() -> (f64, f64, f64, f64, f64) {
    let mut mem = MemoryStatusEx::default();
    if unsafe { GlobalMemoryStatusEx(&mut mem) } == 0 {
        return (0.0, 0.0, 0.0, 0.0, 0.0);
    }
    let total_mb = mem.ull_total_phys as f64 / 1_048_576.0;
    let avail_mb = mem.ull_avail_phys as f64 / 1_048_576.0;
    let used_mb = (total_mb - avail_mb).max(0.0);
    let pagefile_total_mb =
        mem.ull_total_page_file.saturating_sub(mem.ull_total_phys) as f64 / 1_048_576.0;
    let pct = if total_mb > 0.0 {
        ((used_mb / total_mb) * 1000.0).round() / 10.0
    } else {
        mem.dw_memory_load as f64
    };
    (
        pct,
        used_mb.round(),
        total_mb.round(),
        avail_mb.round(),
        pagefile_total_mb.round(),
    )
}

// ---- Cached NVAPI GPU telemetry handle (loaded once, <0.1ms per sample) ----

type NvQueryFn = unsafe extern "C" fn(u32) -> *const c_void;
type NvInitFn = unsafe extern "C" fn() -> i32;
type NvEnumGpusFn = unsafe extern "C" fn(*mut *mut c_void, *mut u32) -> i32;
type NvGetPstatesFn = unsafe extern "C" fn(*mut c_void, *mut u8) -> i32;
type NvGetMemFn = unsafe extern "C" fn(*mut c_void, *mut u8) -> i32;
type NvGetThermFn = unsafe extern "C" fn(*mut c_void, u32, *mut u8) -> i32;
type NvGetTachFn = unsafe extern "C" fn(*mut c_void, *mut u32) -> i32;
type NvGetClocksFn = unsafe extern "C" fn(*mut c_void, *mut u8) -> i32;

struct NvTelemetry {
    gpu_handle: usize,
    get_pstates: NvGetPstatesFn,
    get_mem: NvGetMemFn,
    get_therm: NvGetThermFn,
    get_tach: Option<NvGetTachFn>,
    get_clocks: Option<NvGetClocksFn>,
}

static NV_TELEMETRY: OnceLock<Option<NvTelemetry>> = OnceLock::new();

fn init_nv_telemetry() -> Option<NvTelemetry> {
    let dll = CString::new("nvapi64.dll").ok()?;
    let hmod = unsafe { LoadLibraryA(dll.as_ptr()) };
    if hmod.is_null() {
        return None;
    }
    let qi_name = CString::new("nvapi_QueryInterface").ok()?;
    let qi_ptr = unsafe { GetProcAddress(hmod, qi_name.as_ptr()) };
    if qi_ptr.is_null() {
        return None;
    }
    let qi: NvQueryFn = unsafe { std::mem::transmute(qi_ptr) };

    let p_init = unsafe { qi(0x0150E828) };
    let p_enum = unsafe { qi(0xE5AC921F) };
    let p_ps = unsafe { qi(0x60DED2ED) };
    let p_mem = unsafe { qi(0x07F9B368) };
    let p_th = unsafe { qi(0xE3640A56) };
    let p_tach = unsafe { qi(0x5F608315) };
    let p_clk = unsafe { qi(0xDCB616C3) };

    if p_init.is_null() || p_enum.is_null() || p_ps.is_null() || p_mem.is_null() || p_th.is_null() {
        return None;
    }

    let nv_init: NvInitFn = unsafe { std::mem::transmute(p_init) };
    if unsafe { nv_init() } != 0 {
        return None;
    }

    let nv_enum: NvEnumGpusFn = unsafe { std::mem::transmute(p_enum) };
    let mut handles: [*mut c_void; 64] = [std::ptr::null_mut(); 64];
    let mut count: u32 = 0;
    if unsafe { nv_enum(handles.as_mut_ptr(), &mut count) } != 0 || count == 0 || handles[0].is_null() {
        return None;
    }

    Some(NvTelemetry {
        gpu_handle: handles[0] as usize,
        get_pstates: unsafe { std::mem::transmute(p_ps) },
        get_mem: unsafe { std::mem::transmute(p_mem) },
        get_therm: unsafe { std::mem::transmute(p_th) },
        get_tach: if p_tach.is_null() {
            None
        } else {
            Some(unsafe { std::mem::transmute(p_tach) })
        },
        get_clocks: if p_clk.is_null() {
            None
        } else {
            Some(unsafe { std::mem::transmute(p_clk) })
        },
    })
}

#[derive(Default)]
struct GpuSample {
    gpu_percent: Option<u32>,
    gpu_mem_util_percent: Option<u32>,
    gpu_video_percent: Option<u32>,
    vram_used_mb: Option<u32>,
    vram_total_mb: Option<u32>,
    gpu_temp_c: Option<i32>,
    gpu_temp_limit_c: Option<i32>,
    gpu_fan_rpm: Option<u32>,
    gpu_fan_percent: Option<u32>,
    gpu_core_mhz: Option<u32>,
    gpu_mem_mhz: Option<u32>,
    gpu_power_w: Option<f64>,
    gpu_power_limit_w: Option<f64>,
    gpu_pcie_gen: Option<u32>,
    gpu_pcie_width: Option<u32>,
    gpu_pstate: Option<String>,
    gpu_driver_short: Option<String>,
}

fn sample_gpu_nvapi() -> GpuSample {
    let mut out = GpuSample::default();
    let Some(nv) = NV_TELEMETRY.get_or_init(init_nv_telemetry).as_ref() else {
        return out;
    };
    let h_gpu = nv.gpu_handle as *mut c_void;

    // 1. Dynamic Pstates — 72 bytes, v1
    // utilization[0] = GPU core (8..16), [1] = Frame Buffer/Mem (16..24), [2] = Video Engine (24..32)
    let mut ps_buf = [0u8; 72];
    let ps_ver = (72u32 | (1u32 << 16)).to_le_bytes();
    ps_buf[0..4].copy_from_slice(&ps_ver);
    if unsafe { (nv.get_pstates)(h_gpu, ps_buf.as_mut_ptr()) } == 0 {
        let read_domain = |idx: usize| -> Option<u32> {
            let off = 8 + idx * 8;
            let present = u32::from_le_bytes([ps_buf[off], ps_buf[off + 1], ps_buf[off + 2], ps_buf[off + 3]]) & 1;
            if present == 1 {
                let pct = u32::from_le_bytes([ps_buf[off + 4], ps_buf[off + 5], ps_buf[off + 6], ps_buf[off + 7]]);
                Some(pct.min(100))
            } else {
                None
            }
        };
        out.gpu_percent = read_domain(0);
        out.gpu_mem_util_percent = read_domain(1);
        out.gpu_video_percent = read_domain(2);
    }

    // 2. MemoryInfo V2 — 24 bytes, v2 (dedicated KB at offset 4, curAvail KB at offset 20)
    let mut mem_buf = [0u8; 24];
    let mem_ver = (24u32 | (2u32 << 16)).to_le_bytes();
    mem_buf[0..4].copy_from_slice(&mem_ver);
    if unsafe { (nv.get_mem)(h_gpu, mem_buf.as_mut_ptr()) } == 0 {
        let total_kb = u32::from_le_bytes([mem_buf[4], mem_buf[5], mem_buf[6], mem_buf[7]]);
        let avail_kb = u32::from_le_bytes([mem_buf[20], mem_buf[21], mem_buf[22], mem_buf[23]]);
        let used_kb = total_kb.saturating_sub(avail_kb);
        out.vram_used_mb = Some(used_kb / 1024);
        out.vram_total_mb = Some(total_kb / 1024);
    }

    // 3. ThermalSettings V2 — 68 bytes, v2 (curTemp at offset 20)
    let mut th_buf = [0u8; 68];
    let th_ver = (68u32 | (2u32 << 16)).to_le_bytes();
    th_buf[0..4].copy_from_slice(&th_ver);
    if unsafe { (nv.get_therm)(h_gpu, 15, th_buf.as_mut_ptr()) } == 0 {
        let t = i32::from_le_bytes([th_buf[20], th_buf[21], th_buf[22], th_buf[23]]);
        if t > 0 && t < 130 {
            out.gpu_temp_c = Some(t);
        }
    }

    // 4. Fan RPM (NvAPI_GPU_GetTachReading)
    out.gpu_fan_rpm = nv.get_tach.and_then(|f| {
        let mut rpm: u32 = 0;
        if unsafe { f(h_gpu, &mut rpm) } == 0 && rpm < 15_000 {
            Some(rpm)
        } else {
            None
        }
    });

    // 5. GPU Core & Memory Clocks (NV_GPU_CLOCK_FREQUENCIES_V2: 264 bytes)
    if let Some(f) = nv.get_clocks {
        let mut clk_buf = [0u8; 264];
        let ver = (264u32 | (2u32 << 16)).to_le_bytes();
        clk_buf[0..4].copy_from_slice(&ver);
        if unsafe { f(h_gpu, clk_buf.as_mut_ptr()) } == 0 {
            let g_present = u32::from_le_bytes([clk_buf[8], clk_buf[9], clk_buf[10], clk_buf[11]]) & 1;
            let g_khz = u32::from_le_bytes([clk_buf[12], clk_buf[13], clk_buf[14], clk_buf[15]]);
            let m_present = u32::from_le_bytes([clk_buf[40], clk_buf[41], clk_buf[42], clk_buf[43]]) & 1;
            let m_khz = u32::from_le_bytes([clk_buf[44], clk_buf[45], clk_buf[46], clk_buf[47]]);
            if g_present == 1 && g_khz > 0 {
                out.gpu_core_mhz = Some(g_khz / 1000);
            }
            if m_present == 1 && m_khz > 0 {
                out.gpu_mem_mhz = Some(m_khz / 1000);
            }
        }
    }

    out
}

// ---- Cached NVML GPU telemetry (power W, fan %, PCIe link, P-State, driver version, thermal limit) ----

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct NvmlUtilization {
    gpu: u32,
    memory: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct NvmlMemory {
    total: u64,
    free: u64,
    used: u64,
}

type NvmlInitFn = unsafe extern "C" fn() -> i32;
type NvmlGetDeviceFn = unsafe extern "C" fn(u32, *mut *mut c_void) -> i32;
type NvmlDriverVerFn = unsafe extern "C" fn(*mut c_char, u32) -> i32;
type NvmlGetU32Fn = unsafe extern "C" fn(*mut c_void, *mut u32) -> i32;
type NvmlGetU32ArgFn = unsafe extern "C" fn(*mut c_void, u32, *mut u32) -> i32;
type NvmlGetUtilFn = unsafe extern "C" fn(*mut c_void, *mut NvmlUtilization) -> i32;
type NvmlGetEncUtilFn = unsafe extern "C" fn(*mut c_void, *mut u32, *mut u32) -> i32;
type NvmlGetMemFn = unsafe extern "C" fn(*mut c_void, *mut NvmlMemory) -> i32;

struct NvmlTelemetry {
    device: usize,
    driver_short: Option<String>,
    power_limit_w: Option<f64>,
    temp_limit_c: Option<i32>,
    get_power_usage: Option<NvmlGetU32Fn>,
    get_fan_speed: Option<NvmlGetU32Fn>,
    get_util: Option<NvmlGetUtilFn>,
    get_enc_util: Option<NvmlGetEncUtilFn>,
    get_pcie_gen: Option<NvmlGetU32Fn>,
    get_pcie_width: Option<NvmlGetU32Fn>,
    get_pstate: Option<NvmlGetU32Fn>,
    get_temp: Option<NvmlGetU32ArgFn>,
    get_clock: Option<NvmlGetU32ArgFn>,
    get_mem: Option<NvmlGetMemFn>,
}

static NVML_TELEMETRY: OnceLock<Option<NvmlTelemetry>> = OnceLock::new();

fn load_nvml_sym(hmod: *mut c_void, name: &str) -> *mut c_void {
    CString::new(name)
        .ok()
        .map(|s| unsafe { GetProcAddress(hmod, s.as_ptr()) })
        .unwrap_or(std::ptr::null_mut())
}

fn init_nvml_telemetry() -> Option<NvmlTelemetry> {
    let candidates = [
        "nvml.dll",
        "C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvml.dll",
    ];
    let mut hmod: *mut c_void = std::ptr::null_mut();
    for path in candidates {
        if let Ok(c) = CString::new(path) {
            hmod = unsafe { LoadLibraryA(c.as_ptr()) };
            if !hmod.is_null() {
                break;
            }
        }
    }
    if hmod.is_null() {
        return None;
    }

    let p_init = {
        let p = load_nvml_sym(hmod, "nvmlInit_v2");
        if p.is_null() { load_nvml_sym(hmod, "nvmlInit") } else { p }
    };
    let p_dev = {
        let p = load_nvml_sym(hmod, "nvmlDeviceGetHandleByIndex_v2");
        if p.is_null() { load_nvml_sym(hmod, "nvmlDeviceGetHandleByIndex") } else { p }
    };
    if p_init.is_null() || p_dev.is_null() {
        return None;
    }

    let nvml_init: NvmlInitFn = unsafe { std::mem::transmute(p_init) };
    if unsafe { nvml_init() } != 0 {
        return None;
    }

    let get_dev: NvmlGetDeviceFn = unsafe { std::mem::transmute(p_dev) };
    let mut dev: *mut c_void = std::ptr::null_mut();
    if unsafe { get_dev(0, &mut dev) } != 0 || dev.is_null() {
        return None;
    }

    // Driver version string (static, read once)
    let p_drv = load_nvml_sym(hmod, "nvmlSystemGetDriverVersion");
    let driver_short = if !p_drv.is_null() {
        let f: NvmlDriverVerFn = unsafe { std::mem::transmute(p_drv) };
        let mut buf = [0u8; 80];
        if unsafe { f(buf.as_mut_ptr() as *mut c_char, buf.len() as u32) } == 0 {
            let len = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
            let s = String::from_utf8_lossy(&buf[..len]).trim().to_string();
            if s.is_empty() { None } else { Some(s) }
        } else {
            None
        }
    } else {
        None
    };

    // Enforced power limit (static/semi-static, read once)
    let p_plim = {
        let p = load_nvml_sym(hmod, "nvmlDeviceGetEnforcedPowerLimit");
        if p.is_null() { load_nvml_sym(hmod, "nvmlDeviceGetPowerManagementLimit") } else { p }
    };
    let power_limit_w = if !p_plim.is_null() {
        let f: NvmlGetU32Fn = unsafe { std::mem::transmute(p_plim) };
        let mut mw: u32 = 0;
        if unsafe { f(dev, &mut mw) } == 0 && mw > 0 {
            Some((mw as f64 / 100.0).round() / 10.0)
        } else {
            None
        }
    } else {
        None
    };

    // Thermal slowdown / max threshold (static, read once)
    let p_tlim = load_nvml_sym(hmod, "nvmlDeviceGetTemperatureThreshold");
    let temp_limit_c = if !p_tlim.is_null() {
        let f: NvmlGetU32ArgFn = unsafe { std::mem::transmute(p_tlim) };
        let mut t: u32 = 0;
        // 1 = NVML_TEMPERATURE_THRESHOLD_SLOWDOWN, 3 = NVML_TEMPERATURE_THRESHOLD_GPU_MAX
        if unsafe { f(dev, 1, &mut t) } == 0 && t > 40 && t < 130 {
            Some(t as i32)
        } else if unsafe { f(dev, 3, &mut t) } == 0 && t > 40 && t < 130 {
            Some(t as i32)
        } else {
            None
        }
    } else {
        None
    };

    macro_rules! opt_fn {
        ($name:expr, $ty:ty) => {{
            let p = load_nvml_sym(hmod, $name);
            if p.is_null() { None } else { Some(unsafe { std::mem::transmute::<*mut c_void, $ty>(p) }) }
        }};
    }

    Some(NvmlTelemetry {
        device: dev as usize,
        driver_short,
        power_limit_w,
        temp_limit_c,
        get_power_usage: opt_fn!("nvmlDeviceGetPowerUsage", NvmlGetU32Fn),
        get_fan_speed: opt_fn!("nvmlDeviceGetFanSpeed", NvmlGetU32Fn),
        get_util: opt_fn!("nvmlDeviceGetUtilizationRates", NvmlGetUtilFn),
        get_enc_util: opt_fn!("nvmlDeviceGetEncoderUtilization", NvmlGetEncUtilFn),
        get_pcie_gen: opt_fn!("nvmlDeviceGetCurrPcieLinkGeneration", NvmlGetU32Fn),
        get_pcie_width: opt_fn!("nvmlDeviceGetCurrPcieLinkWidth", NvmlGetU32Fn),
        get_pstate: opt_fn!("nvmlDeviceGetPerformanceState", NvmlGetU32Fn),
        get_temp: opt_fn!("nvmlDeviceGetTemperature", NvmlGetU32ArgFn),
        get_clock: opt_fn!("nvmlDeviceGetClockInfo", NvmlGetU32ArgFn),
        get_mem: opt_fn!("nvmlDeviceGetMemoryInfo", NvmlGetMemFn),
    })
}

fn sample_gpu_combined() -> GpuSample {
    let mut sample = sample_gpu_nvapi();
    let Some(nvml) = NVML_TELEMETRY.get_or_init(init_nvml_telemetry).as_ref() else {
        return sample;
    };
    let dev = nvml.device as *mut c_void;
    sample.gpu_driver_short = nvml.driver_short.clone();
    sample.gpu_power_limit_w = nvml.power_limit_w;
    sample.gpu_temp_limit_c = nvml.temp_limit_c;

    if let Some(f) = nvml.get_power_usage {
        let mut mw: u32 = 0;
        if unsafe { f(dev, &mut mw) } == 0 && mw < 2_000_000 {
            sample.gpu_power_w = Some((mw as f64 / 100.0).round() / 10.0);
        }
    }
    if let Some(f) = nvml.get_fan_speed {
        let mut pct: u32 = 0;
        if unsafe { f(dev, &mut pct) } == 0 && pct <= 100 {
            sample.gpu_fan_percent = Some(pct);
        }
    }
    if let Some(f) = nvml.get_pcie_gen {
        let mut gen: u32 = 0;
        if unsafe { f(dev, &mut gen) } == 0 && gen > 0 && gen <= 7 {
            sample.gpu_pcie_gen = Some(gen);
        }
    }
    if let Some(f) = nvml.get_pcie_width {
        let mut w: u32 = 0;
        if unsafe { f(dev, &mut w) } == 0 && w > 0 && w <= 32 {
            sample.gpu_pcie_width = Some(w);
        }
    }
    if let Some(f) = nvml.get_pstate {
        let mut ps: u32 = 0;
        if unsafe { f(dev, &mut ps) } == 0 && ps <= 15 {
            sample.gpu_pstate = Some(format!("P{}", ps));
        }
    }
    if sample.gpu_percent.is_none() || sample.gpu_mem_util_percent.is_none() {
        if let Some(f) = nvml.get_util {
            let mut u = NvmlUtilization::default();
            if unsafe { f(dev, &mut u) } == 0 {
                if sample.gpu_percent.is_none() {
                    sample.gpu_percent = Some(u.gpu.min(100));
                }
                if sample.gpu_mem_util_percent.is_none() {
                    sample.gpu_mem_util_percent = Some(u.memory.min(100));
                }
            }
        }
    }
    if sample.gpu_video_percent.is_none() {
        if let Some(f) = nvml.get_enc_util {
            let mut util: u32 = 0;
            let mut period: u32 = 0;
            if unsafe { f(dev, &mut util, &mut period) } == 0 {
                sample.gpu_video_percent = Some(util.min(100));
            }
        }
    }
    if sample.gpu_temp_c.is_none() {
        if let Some(f) = nvml.get_temp {
            let mut t: u32 = 0;
            if unsafe { f(dev, 0, &mut t) } == 0 && t > 0 && t < 130 {
                sample.gpu_temp_c = Some(t as i32);
            }
        }
    }
    if sample.vram_used_mb.is_none() || sample.vram_total_mb.is_none() {
        if let Some(f) = nvml.get_mem {
            let mut m = NvmlMemory::default();
            if unsafe { f(dev, &mut m) } == 0 && m.total > 0 {
                sample.vram_used_mb = Some((m.used / 1_048_576) as u32);
                sample.vram_total_mb = Some((m.total / 1_048_576) as u32);
            }
        }
    }
    if sample.gpu_core_mhz.is_none() {
        if let Some(f) = nvml.get_clock {
            let mut mhz: u32 = 0;
            if unsafe { f(dev, 0, &mut mhz) } == 0 && mhz > 0 {
                sample.gpu_core_mhz = Some(mhz);
            }
        }
    }
    if sample.gpu_mem_mhz.is_none() {
        if let Some(f) = nvml.get_clock {
            let mut mhz: u32 = 0;
            if unsafe { f(dev, 2, &mut mhz) } == 0 && mhz > 0 {
                sample.gpu_mem_mhz = Some(mhz);
            }
        }
    }

    sample
}

// ---- Native Windows PDH Disk I/O Monitor (language-independent via PdhAddEnglishCounterW) ----

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct PdhFmtCounterValue {
    c_status: u32,
    _pad: u32,
    double_value: f64,
}

type PdhOpenQueryWFn = unsafe extern "system" fn(*const u16, usize, *mut *mut c_void) -> i32;
type PdhAddEnglishCounterWFn = unsafe extern "system" fn(*mut c_void, *const u16, usize, *mut *mut c_void) -> i32;
type PdhCollectQueryDataFn = unsafe extern "system" fn(*mut c_void) -> i32;
type PdhGetFormattedValueFn = unsafe extern "system" fn(*mut c_void, u32, *mut u32, *mut PdhFmtCounterValue) -> i32;

const PDH_FMT_DOUBLE: u32 = 0x00000200;

struct DiskPdhMonitor {
    query: usize,
    c_active: usize,
    c_read: usize,
    c_write: usize,
    c_latency: usize,
    c_queue: usize,
    collect: PdhCollectQueryDataFn,
    get_val: PdhGetFormattedValueFn,
}

static DISK_PDH: OnceLock<Mutex<Option<DiskPdhMonitor>>> = OnceLock::new();

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn init_disk_pdh() -> Option<DiskPdhMonitor> {
    let dll = CString::new("pdh.dll").ok()?;
    let hmod = unsafe { LoadLibraryA(dll.as_ptr()) };
    if hmod.is_null() {
        return None;
    }
    let sym = |name: &str| -> *mut c_void {
        CString::new(name)
            .ok()
            .map(|c| unsafe { GetProcAddress(hmod, c.as_ptr()) })
            .unwrap_or(std::ptr::null_mut())
    };

    let p_open = sym("PdhOpenQueryW");
    let p_add = sym("PdhAddEnglishCounterW");
    let p_collect = sym("PdhCollectQueryData");
    let p_get = sym("PdhGetFormattedCounterValue");
    if p_open.is_null() || p_add.is_null() || p_collect.is_null() || p_get.is_null() {
        return None;
    }

    let open_q: PdhOpenQueryWFn = unsafe { std::mem::transmute(p_open) };
    let add_c: PdhAddEnglishCounterWFn = unsafe { std::mem::transmute(p_add) };
    let collect: PdhCollectQueryDataFn = unsafe { std::mem::transmute(p_collect) };
    let get_val: PdhGetFormattedValueFn = unsafe { std::mem::transmute(p_get) };

    let mut query: *mut c_void = std::ptr::null_mut();
    if unsafe { open_q(std::ptr::null(), 0, &mut query) } != 0 || query.is_null() {
        return None;
    }

    let add_one = |path: &str| -> usize {
        let wide = to_wide_null(path);
        let mut h: *mut c_void = std::ptr::null_mut();
        if unsafe { add_c(query, wide.as_ptr(), 0, &mut h) } == 0 {
            h as usize
        } else {
            0
        }
    };

    let c_active = add_one("\\PhysicalDisk(_Total)\\% Disk Time");
    let c_read = add_one("\\PhysicalDisk(_Total)\\Disk Read Bytes/sec");
    let c_write = add_one("\\PhysicalDisk(_Total)\\Disk Write Bytes/sec");
    let c_latency = add_one("\\PhysicalDisk(_Total)\\Avg. Disk sec/Transfer");
    let c_queue = add_one("\\PhysicalDisk(_Total)\\Current Disk Queue Length");

    if c_active == 0 && c_read == 0 && c_write == 0 {
        return None;
    }

    // Prime baseline sample so the next poll yields valid rate deltas immediately
    let _ = unsafe { collect(query) };

    Some(DiskPdhMonitor {
        query: query as usize,
        c_active,
        c_read,
        c_write,
        c_latency,
        c_queue,
        collect,
        get_val,
    })
}

fn sample_disk_io() -> (Option<f64>, Option<f64>, Option<f64>, Option<f64>, Option<f64>) {
    let lock = DISK_PDH.get_or_init(|| Mutex::new(init_disk_pdh()));
    let guard = match lock.lock() {
        Ok(g) => g,
        Err(_) => return (None, None, None, None, None),
    };
    let Some(pdh) = guard.as_ref() else {
        return (None, None, None, None, None);
    };

    if unsafe { (pdh.collect)(pdh.query as *mut c_void) } != 0 {
        return (None, None, None, None, None);
    }

    let read_f64 = |handle: usize| -> Option<f64> {
        if handle == 0 {
            return None;
        }
        let mut val = PdhFmtCounterValue::default();
        let rc = unsafe { (pdh.get_val)(handle as *mut c_void, PDH_FMT_DOUBLE, std::ptr::null_mut(), &mut val) };
        if rc == 0 && (val.c_status == 0 || val.c_status == 1) && val.double_value.is_finite() {
            Some(val.double_value)
        } else {
            None
        }
    };

    let active = read_f64(pdh.c_active).map(|v| (v.clamp(0.0, 100.0) * 10.0).round() / 10.0);
    let read_mbps = read_f64(pdh.c_read).map(|v| ((v.max(0.0) / 1_048_576.0) * 100.0).round() / 100.0);
    let write_mbps = read_f64(pdh.c_write).map(|v| ((v.max(0.0) / 1_048_576.0) * 100.0).round() / 100.0);
    let latency_ms = read_f64(pdh.c_latency).map(|v| ((v.max(0.0) * 1000.0) * 100.0).round() / 100.0);
    let queue = read_f64(pdh.c_queue).map(|v| (v.max(0.0) * 100.0).round() / 100.0);

    (active, read_mbps, write_mbps, latency_ms, queue)
}

fn read_cpu_clock_mhz() -> (Option<u32>, Option<u32>, Option<u32>) {
    let count = unsafe { GetActiveProcessorCount(0xFFFF) }.clamp(1, 256) as usize;
    let mut infos = vec![ProcessorPowerInformation::default(); count];
    let bytes = (infos.len() * std::mem::size_of::<ProcessorPowerInformation>()) as u32;
    // InformationLevel 11 = ProcessorInformation
    let rc = unsafe {
        CallNtPowerInformation(
            11,
            std::ptr::null(),
            0,
            infos.as_mut_ptr() as *mut c_void,
            bytes,
        )
    };
    if rc != 0 || infos.is_empty() {
        return (None, None, None);
    }
    let cur = infos.iter().map(|i| i.current_mhz).max().filter(|&v| v > 0);
    let valid_freqs: Vec<u32> = infos.iter().map(|i| i.current_mhz).filter(|&v| v > 0).collect();
    let avg = if !valid_freqs.is_empty() {
        let sum: u64 = valid_freqs.iter().map(|&v| v as u64).sum();
        Some((sum / valid_freqs.len() as u64) as u32)
    } else {
        None
    };
    let max = infos.iter().map(|i| i.max_mhz).max().filter(|&v| v > 0);
    (cur, avg, max)
}

fn read_perf_counters() -> (u32, u32, u32, f64, f64, f64, f64, f64, f64) {
    let mut pi: PerformanceInformation = unsafe { std::mem::zeroed() };
    pi.cb = std::mem::size_of::<PerformanceInformation>() as u32;
    if unsafe { GetPerformanceInfo(&mut pi, pi.cb) } == 0 || pi.page_size == 0 {
        return (0, 0, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    }
    let page_mb = pi.page_size as f64 / 1_048_576.0;
    let commit_used_mb = (pi.commit_total as f64 * page_mb).round();
    let commit_limit_mb = (pi.commit_limit as f64 * page_mb).round();
    let commit_peak_mb = (pi.commit_peak as f64 * page_mb).round();
    let cache_mb = (pi.system_cache as f64 * page_mb).round();
    let paged_pool_mb = (pi.kernel_paged as f64 * page_mb).round();
    let nonpaged_pool_mb = (pi.kernel_nonpaged as f64 * page_mb).round();
    (
        pi.process_count,
        pi.thread_count,
        pi.handle_count,
        commit_used_mb,
        commit_limit_mb,
        commit_peak_mb,
        cache_mb,
        paged_pool_mb,
        nonpaged_pool_mb,
    )
}

struct CpuTempCache {
    value: Option<f64>,
    last_checked: Option<Instant>,
    /// A refresh (PowerShell) is running: never start a second one.
    refreshing: bool,
}

/// Reading the temperature launches PowerShell (~0.3–0.5 s of CPU each time), so it is
/// refreshed sparingly: temperature changes slowly, and on PCs without a readable sensor
/// (no LibreHardwareMonitor and no ACPI thermal zone, common on desktops) asking again every
/// few seconds only burns CPU.
const CPU_TEMP_REFRESH_OK: u64 = 30;
const CPU_TEMP_REFRESH_NO_SENSOR: u64 = 600;

static CPU_TEMP_CACHE: OnceLock<Mutex<CpuTempCache>> = OnceLock::new();

fn sample_cpu_temp_cached() -> Option<f64> {
    let mutex = CPU_TEMP_CACHE.get_or_init(|| {
        Mutex::new(CpuTempCache {
            value: None,
            last_checked: None,
            refreshing: false,
        })
    });
    if let Ok(mut guard) = mutex.lock() {
        let refresh_after = if guard.value.is_some() {
            CPU_TEMP_REFRESH_OK
        } else {
            CPU_TEMP_REFRESH_NO_SENSOR
        };
        if guard.refreshing
            || guard.last_checked.map_or(false, |t| t.elapsed().as_secs() < refresh_after)
        {
            return guard.value;
        }
        guard.last_checked = Some(Instant::now());
        guard.refreshing = true;
        // Spawn background refresh so get_live_perf_snapshot() stays <1ms and never blocks!
        std::thread::spawn(move || {
            let script = r#"
$t = $null
foreach ($ns in @('root/LibreHardwareMonitor','root/OpenHardwareMonitor')) {
  try {
    $s = Get-CimInstance -Namespace $ns -ClassName Sensor -ErrorAction Stop | Where-Object { $_.SensorType -eq 'Temperature' -and $_.Name -match 'CPU|Package|Tctl|Core' } | Select-Object -First 1
    if ($s -and $s.Value -gt 22 -and $s.Value -lt 115) { $t = [math]::Round([double]$s.Value, 1); break }
  } catch {}
}
if ($null -eq $t) {
  try {
    $z = Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | ForEach-Object { [math]::Round(($_.CurrentTemperature / 10) - 273.15, 1) } | Where-Object { $_ -gt 22 -and $_ -lt 115 } | Sort-Object -Descending | Select-Object -First 1
    if ($z) { $t = $z }
  } catch {}
}
if ($null -ne $t) { Write-Output $t }
"#;
            let out = Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
                .creation_flags(0x08000000)
                .output();
            let parsed = out.ok().and_then(|o| {
                let s = String::from_utf8_lossy(&o.stdout).trim().replace(',', ".");
                s.parse::<f64>().ok().filter(|&v| v > 22.0 && v < 115.0)
            });
            if let Some(m) = CPU_TEMP_CACHE.get() {
                if let Ok(mut g) = m.lock() {
                    g.value = parsed;
                    g.last_checked = Some(Instant::now());
                    g.refreshing = false;
                }
            }
        });
        return guard.value;
    }
    None
}

const MAX_HISTORY_SAMPLES: usize = 240;
static PERF_HISTORY: OnceLock<Mutex<(Option<Instant>, VecDeque<LivePerfSnapshot>)>> = OnceLock::new();

fn record_perf_history(snap: &LivePerfSnapshot) {
    let lock = PERF_HISTORY.get_or_init(|| Mutex::new((None, VecDeque::with_capacity(MAX_HISTORY_SAMPLES))));
    if let Ok(mut guard) = lock.lock() {
        let should_push = guard
            .0
            .map_or(true, |last| last.elapsed() >= Duration::from_millis(450));
        if should_push {
            guard.0 = Some(Instant::now());
            if guard.1.len() >= MAX_HISTORY_SAMPLES {
                guard.1.pop_front();
            }
            guard.1.push_back(snap.clone());
        }
    }
}

pub fn get_perf_history() -> Vec<LivePerfSnapshot> {
    let lock = PERF_HISTORY.get_or_init(|| Mutex::new((None, VecDeque::with_capacity(MAX_HISTORY_SAMPLES))));
    lock.lock()
        .map(|g| g.1.iter().cloned().collect())
        .unwrap_or_default()
}

pub fn clear_perf_history() {
    if let Some(lock) = PERF_HISTORY.get() {
        if let Ok(mut g) = lock.lock() {
            g.0 = None;
            g.1.clear();
        }
    }
}

pub fn get_live_perf_snapshot() -> LivePerfSnapshot {
    let timestamp_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let (cpu_percent, cpu_user_percent, cpu_kernel_percent) = sample_cpu_usage();
    let cpu_cores_percent = sample_cpu_cores_percent();
    let (cpu_freq_mhz, cpu_avg_freq_mhz, cpu_max_mhz) = read_cpu_clock_mhz();
    let cpu_temp_c = sample_cpu_temp_cached();
    let uptime_secs = unsafe { GetTickCount64() } / 1000;
    let (
        process_count,
        thread_count,
        handle_count,
        ram_commit_used_mb,
        ram_commit_limit_mb,
        ram_commit_peak_mb,
        ram_cache_mb,
        ram_paged_pool_mb,
        ram_nonpaged_pool_mb,
    ) = read_perf_counters();
    let (ram_percent, ram_used_mb, ram_total_mb, ram_available_mb, ram_pagefile_total_mb) =
        read_ram_mb();
    let ram_pagefile_used_mb = (ram_commit_used_mb - ram_used_mb)
        .max(0.0)
        .min(ram_pagefile_total_mb)
        .round();
    let gpu = sample_gpu_combined();
    let (
        disk_active_percent,
        disk_read_mbps,
        disk_write_mbps,
        disk_latency_ms,
        disk_queue_length,
    ) = sample_disk_io();

    let snap = LivePerfSnapshot {
        timestamp_ms,
        cpu_percent,
        cpu_user_percent,
        cpu_kernel_percent,
        cpu_cores_percent,
        cpu_freq_mhz,
        cpu_avg_freq_mhz,
        cpu_max_mhz,
        cpu_temp_c,
        uptime_secs,
        process_count,
        thread_count,
        handle_count,
        ram_percent,
        ram_used_mb,
        ram_total_mb,
        ram_available_mb,
        ram_commit_used_mb,
        ram_commit_limit_mb,
        ram_commit_peak_mb,
        ram_cache_mb,
        ram_paged_pool_mb,
        ram_nonpaged_pool_mb,
        ram_pagefile_used_mb,
        ram_pagefile_total_mb,
        gpu_percent: gpu.gpu_percent,
        gpu_mem_util_percent: gpu.gpu_mem_util_percent,
        gpu_video_percent: gpu.gpu_video_percent,
        vram_used_mb: gpu.vram_used_mb,
        vram_total_mb: gpu.vram_total_mb,
        gpu_temp_c: gpu.gpu_temp_c,
        gpu_temp_limit_c: gpu.gpu_temp_limit_c,
        gpu_fan_rpm: gpu.gpu_fan_rpm,
        gpu_fan_percent: gpu.gpu_fan_percent,
        gpu_core_mhz: gpu.gpu_core_mhz,
        gpu_mem_mhz: gpu.gpu_mem_mhz,
        gpu_power_w: gpu.gpu_power_w,
        gpu_power_limit_w: gpu.gpu_power_limit_w,
        gpu_pcie_gen: gpu.gpu_pcie_gen,
        gpu_pcie_width: gpu.gpu_pcie_width,
        gpu_pstate: gpu.gpu_pstate,
        gpu_driver_short: gpu.gpu_driver_short,
        disk_active_percent,
        disk_read_mbps,
        disk_write_mbps,
        disk_latency_ms,
        disk_queue_length,
    };
    record_perf_history(&snap);
    snap
}

// ---- Streaming em tempo real ----
// Cada start_perf_stream incrementa a geração e devolve o número; a thread anterior percebe que
// a geração mudou e termina sozinha. Assim nunca existem duas streams, mesmo com o StrictMode do
// React montando o componente duas vezes.
static PERF_STREAM_GEN: AtomicU64 = AtomicU64::new(0);

pub fn start_perf_stream(app: AppHandle, interval_ms: u64) -> u64 {
    let gen = PERF_STREAM_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let interval = Duration::from_millis(interval_ms.clamp(250, 5000));
    std::thread::spawn(move || {
        while PERF_STREAM_GEN.load(Ordering::SeqCst) == gen {
            let started = Instant::now();
            let snap = get_live_perf_snapshot();
            if PERF_STREAM_GEN.load(Ordering::SeqCst) != gen || app.emit("perf-snapshot", &snap).is_err() {
                break;
            }
            let elapsed = started.elapsed();
            if elapsed < interval {
                std::thread::sleep(interval - elapsed);
            }
        }
    });
    gen
}

/// Para a stream só se ela ainda for a geração informada (um stop atrasado não derruba uma
/// stream nova).
pub fn stop_perf_stream(gen: u64) {
    let _ = PERF_STREAM_GEN.compare_exchange(gen, gen + 1, Ordering::SeqCst, Ordering::SeqCst);
}

// ---- Real Windows RAM Cleaner (Memory Cleaner / ISLC native NT syscalls) ----

fn enable_privilege(priv_name: &str) -> bool {
    let Ok(c_name) = CString::new(priv_name) else {
        return false;
    };
    let mut token: *mut c_void = std::ptr::null_mut();
    let ok_open = unsafe {
        OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
            &mut token,
        )
    };
    if ok_open == 0 || token.is_null() {
        return false;
    }

    let mut luid = Luid::default();
    let ok_lookup = unsafe { LookupPrivilegeValueA(std::ptr::null(), c_name.as_ptr(), &mut luid) };
    if ok_lookup == 0 {
        unsafe { CloseHandle(token) };
        return false;
    }

    let tp = TokenPrivileges {
        privilege_count: 1,
        privileges: [LuidAndAttributes {
            luid,
            attributes: SE_PRIVILEGE_ENABLED,
        }],
    };
    let ok_adj = unsafe {
        AdjustTokenPrivileges(
            token,
            0,
            &tp,
            std::mem::size_of::<TokenPrivileges>() as u32,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    unsafe { CloseHandle(token) };
    ok_adj != 0
}

fn call_nt_memory_list_command(cmd: u32) -> i32 {
    let Ok(ntdll) = CString::new("ntdll.dll") else {
        return -1;
    };
    let hmod = unsafe { LoadLibraryA(ntdll.as_ptr()) };
    if hmod.is_null() {
        return -1;
    }
    let Ok(fn_name) = CString::new("NtSetSystemInformation") else {
        return -1;
    };
    let ptr = unsafe { GetProcAddress(hmod, fn_name.as_ptr()) };
    if ptr.is_null() {
        return -1;
    }
    type NtSetSystemInformationFn = unsafe extern "system" fn(u32, *mut c_void, u32) -> i32;
    let nt_set: NtSetSystemInformationFn = unsafe { std::mem::transmute(ptr) };
    let mut command = cmd;
    unsafe {
        nt_set(
            SYSTEM_MEMORY_LIST_INFORMATION,
            (&mut command as *mut u32) as *mut c_void,
            std::mem::size_of::<u32>() as u32,
        )
    }
}

pub fn dir_size_and_clean(dir: &std::path::Path) -> (u64, usize) {
    let mut freed_bytes: u64 = 0;
    let mut removed_count: usize = 0;

    fn calc_dir_bytes(path: &std::path::Path) -> u64 {
        let mut total = 0u64;
        if let Ok(entries) = fs::read_dir(path) {
            for e in entries.flatten() {
                if let Ok(m) = e.metadata() {
                    if m.is_file() {
                        total += m.len();
                    } else if m.is_dir() {
                        total += calc_dir_bytes(&e.path());
                    }
                }
            }
        }
        total
    }

    if !dir.exists() {
        return (0, 0);
    }

    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    let sz = meta.len();
                    if fs::remove_file(&path).is_ok() {
                        freed_bytes += sz;
                        removed_count += 1;
                    }
                } else if meta.is_dir() {
                    let sz = calc_dir_bytes(&path);
                    if fs::remove_dir_all(&path).is_ok() {
                        freed_bytes += sz;
                        removed_count += 1;
                    } else {
                        // Clean unlocked files inside locked subdirs
                        let (sub_b, sub_c) = dir_size_and_clean(&path);
                        freed_bytes += sub_b;
                        removed_count += sub_c;
                    }
                }
            }
        }
    }
    (freed_bytes, removed_count)
}

fn clean_safe_system_junk(app: &AppHandle, source: &str) -> (u64, usize) {
    let mut targets: Vec<(&str, std::path::PathBuf)> = Vec::new();
    let win_dir = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());

    targets.push(("%TEMP% (Usuário)", std::env::temp_dir()));
    targets.push(("Windows\\Temp", std::path::PathBuf::from(format!("{}\\Temp", win_dir))));
    targets.push((
        "Windows Update Cache",
        std::path::PathBuf::from(format!("{}\\SoftwareDistribution\\Download", win_dir)),
    ));

    if let Some(local) = dirs::data_local_dir() {
        targets.push(("CrashDumps", local.join("CrashDumps")));
        targets.push(("Relatórios WER", local.join("Microsoft").join("Windows").join("WER")));
        targets.push(("DirectX Shader Cache", local.join("D3DSCache")));
        targets.push(("NVIDIA DXCache", local.join("NVIDIA").join("DXCache")));
        targets.push(("NVIDIA GLCache", local.join("NVIDIA").join("GLCache")));
    }

    let mut total_bytes: u64 = 0;
    let mut total_items: usize = 0;

    for (label, path) in targets {
        let (bytes, count) = dir_size_and_clean(&path);
        if count > 0 || bytes > 0 {
            total_bytes += bytes;
            total_items += count;
            emit_log(
                app,
                "info",
                source,
                format!(
                    "Limpo {}: {} itens ({:.1} MB)",
                    label,
                    count,
                    bytes as f64 / 1_048_576.0
                ),
            );
        }
    }

    // Flush DNS cache silently
    use std::os::windows::process::CommandExt;
    let _ = std::process::Command::new("ipconfig")
        .arg("/flushdns")
        .creation_flags(0x08000000)
        .output();

    (total_bytes, total_items)
}

pub fn optimize_ram_now(app: &AppHandle, clean_temp: bool) -> RamCleanResult {
    optimize_ram_core(app, clean_temp, true)
}

/// `empty_working_sets = false` só devolve ao sistema a Standby List e as páginas modificadas
/// (o que o ISLC faz): ideal em jogo, porque não tira da RAM as páginas ativas dos apps.
pub fn optimize_ram_core(app: &AppHandle, clean_temp: bool, empty_working_sets: bool) -> RamCleanResult {
    let source = "Otimizador PC";
    let (before_pct, before_used_mb, total_mb, _, _) = read_ram_mb();

    emit_log(
        app,
        "info",
        source,
        format!(
            "Iniciando otimização de RAM ({:.1}% em uso | {:.0} / {:.0} MB)...",
            before_pct, before_used_mb, total_mb
        ),
    );

    // Enable required Windows privileges for SystemMemoryListInformation
    let _ = enable_privilege("SeProfileSingleProcessPrivilege");
    let _ = enable_privilege("SeIncreaseQuotaPrivilege");

    // 1. Empty working sets across idle processes (cmd = 2)
    let rc_ws = if empty_working_sets { call_nt_memory_list_command(2) } else { 0 };
    // 2. Flush modified page list (cmd = 3)
    let rc_mod = call_nt_memory_list_command(3);
    // 3. Purge standby list cache (cmd = 4)
    let rc_sb = call_nt_memory_list_command(4);
    // 4. Purge low-priority standby list (cmd = 5)
    let _ = call_nt_memory_list_command(5);

    // Trim our own process working set
    unsafe {
        SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX);
    }

    let mut temp_freed_mb = 0.0;
    let mut temp_files_removed = 0usize;
    if clean_temp {
        emit_log(
            app,
            "info",
            source,
            "Limpando Temp, Windows\\Temp, Windows Update Cache, CrashDumps, Shader Cache e DNS...",
        );
        let (bytes, count) = clean_safe_system_junk(app, source);
        temp_freed_mb = ((bytes as f64 / 1_048_576.0) * 10.0).round() / 10.0;
        temp_files_removed = count;
    }

    // Small settle pause so OS updates memory counters accurately
    std::thread::sleep(std::time::Duration::from_millis(120));
    let (after_pct, after_used_mb, _, after_avail_mb, _) = read_ram_mb();
    let freed_mb = (before_used_mb - after_used_mb).max(0.0).round();

    let nt_ok = (empty_working_sets && rc_ws == 0) || rc_sb == 0 || rc_mod == 0;
    let message = if nt_ok {
        format!(
            "RAM: {:.1}% → {:.1}% ({:.0} MB livres){}",
            before_pct,
            after_pct,
            freed_mb,
            if clean_temp {
                format!(" · Limpeza de disco: {:.1} MB ({} itens)", temp_freed_mb, temp_files_removed)
            } else {
                String::new()
            }
        )
    } else {
        "Limpeza parcial: execute como Administrador para liberar Working Sets e Standby List.".to_string()
    };

    emit_log(app, if nt_ok { "success" } else { "warn" }, source, &message);

    RamCleanResult {
        ok: true,
        before_percent: before_pct,
        after_percent: after_pct,
        before_used_mb,
        after_used_mb,
        freed_mb,
        available_mb: after_avail_mb,
        temp_freed_mb,
        message,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn telemetry_smoke_reads_real_windows_sensors() {
        let _prime = get_live_perf_snapshot();
        std::thread::sleep(Duration::from_millis(550));
        let snap = get_live_perf_snapshot();
        println!(
            "SNAP cpu={}% (usr={}% krn={}%) cores={} freq={:?}/{:?} handles={} ram={}% ({}/{} MB) gpu={:?}% memUtil={:?}% vid={:?}% temp={:?}/{:?} fan={:?}rpm/{:?}% pwr={:?}/{:?}W pcie={:?}x{:?} ps={:?} drv={:?} diskAct={:?}% r={:?} w={:?} lat={:?}ms q={:?}",
            snap.cpu_percent,
            snap.cpu_user_percent,
            snap.cpu_kernel_percent,
            snap.cpu_cores_percent.len(),
            snap.cpu_freq_mhz,
            snap.cpu_avg_freq_mhz,
            snap.handle_count,
            snap.ram_percent,
            snap.ram_used_mb,
            snap.ram_total_mb,
            snap.gpu_percent,
            snap.gpu_mem_util_percent,
            snap.gpu_video_percent,
            snap.gpu_temp_c,
            snap.gpu_temp_limit_c,
            snap.gpu_fan_rpm,
            snap.gpu_fan_percent,
            snap.gpu_power_w,
            snap.gpu_power_limit_w,
            snap.gpu_pcie_gen,
            snap.gpu_pcie_width,
            snap.gpu_pstate,
            snap.gpu_driver_short,
            snap.disk_active_percent,
            snap.disk_read_mbps,
            snap.disk_write_mbps,
            snap.disk_latency_ms,
            snap.disk_queue_length,
        );
        assert!(snap.timestamp_ms > 0);
        assert!(snap.ram_total_mb > 0.0);
        assert!(!snap.cpu_cores_percent.is_empty());
        assert!(!get_perf_history().is_empty());

        let hw = crate::hardware::scan_hardware().expect("scan_hardware should succeed");
        println!(
            "HW cpu={} socket={:?} L2={:?} L3={:?} virt={:?} ramType={:?} ramSpeed={:?} slots={:?}/{:?} mods={} bios={:?}({:?}) net={:?}({:?}) gpus={:?} disks={:?}",
            hw.cpu_name,
            hw.cpu_socket,
            hw.cpu_l2_kb,
            hw.cpu_l3_kb,
            hw.cpu_virtualization,
            hw.ram_type,
            hw.ram_speed_mhz,
            hw.ram_slots_used,
            hw.ram_slots_total,
            hw.ram_modules.len(),
            hw.bios_version,
            hw.bios_date,
            hw.network_adapter,
            hw.network_link_speed,
            hw.gpus,
            hw.disks,
        );
        assert!(!hw.cpu_name.is_empty());
        assert!(!hw.disks.is_empty());
    }
}
