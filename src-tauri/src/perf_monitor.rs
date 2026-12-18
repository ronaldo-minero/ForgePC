use crate::models::{LivePerfSnapshot, RamCleanResult};
use crate::system_ops::emit_log;
use std::ffi::{c_char, c_void, CString};
use std::fs;
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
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

fn sample_cpu_percent() -> f64 {
    let mut idle = FileTime::default();
    let mut kernel = FileTime::default();
    let mut user = FileTime::default();
    if unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) } == 0 {
        return 0.0;
    }
    let i = idle.to_u64();
    let k = kernel.to_u64();
    let u = user.to_u64();

    let lock = LAST_CPU_TIMES.get_or_init(|| Mutex::new(None));
    let mut guard = match lock.lock() {
        Ok(g) => g,
        Err(_) => return 0.0,
    };

    let pct = if let Some((pi, pk, pu)) = *guard {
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

    *guard = Some((i, k, u));
    (pct * 10.0).round() / 10.0
}

fn read_ram_mb() -> (f64, f64, f64, f64) {
    let mut mem = MemoryStatusEx::default();
    if unsafe { GlobalMemoryStatusEx(&mut mem) } == 0 {
        return (0.0, 0.0, 0.0, 0.0);
    }
    let total_mb = mem.ull_total_phys as f64 / 1_048_576.0;
    let avail_mb = mem.ull_avail_phys as f64 / 1_048_576.0;
    let used_mb = (total_mb - avail_mb).max(0.0);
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

fn sample_gpu_nvapi() -> (
    Option<u32>,
    Option<u32>,
    Option<u32>,
    Option<i32>,
    Option<u32>,
    Option<u32>,
    Option<u32>,
) {
    let Some(nv) = NV_TELEMETRY.get_or_init(init_nv_telemetry).as_ref() else {
        return (None, None, None, None, None, None, None);
    };
    let h_gpu = nv.gpu_handle as *mut c_void;

    // 1. Dynamic Pstates (GPU core load %) — 72 bytes, v1
    let mut ps_buf = [0u8; 72];
    let ps_ver = (72u32 | (1u32 << 16)).to_le_bytes();
    ps_buf[0..4].copy_from_slice(&ps_ver);
    let gpu_util = if unsafe { (nv.get_pstates)(h_gpu, ps_buf.as_mut_ptr()) } == 0 {
        let pct = u32::from_le_bytes([ps_buf[12], ps_buf[13], ps_buf[14], ps_buf[15]]);
        Some(pct.min(100))
    } else {
        None
    };

    // 2. MemoryInfo V2 — 24 bytes, v2 (dedicated KB at offset 4, curAvail KB at offset 20)
    let mut mem_buf = [0u8; 24];
    let mem_ver = (24u32 | (2u32 << 16)).to_le_bytes();
    mem_buf[0..4].copy_from_slice(&mem_ver);
    let (vram_used_mb, vram_total_mb) =
        if unsafe { (nv.get_mem)(h_gpu, mem_buf.as_mut_ptr()) } == 0 {
            let total_kb = u32::from_le_bytes([mem_buf[4], mem_buf[5], mem_buf[6], mem_buf[7]]);
            let avail_kb = u32::from_le_bytes([mem_buf[20], mem_buf[21], mem_buf[22], mem_buf[23]]);
            let used_kb = total_kb.saturating_sub(avail_kb);
            (Some(used_kb / 1024), Some(total_kb / 1024))
        } else {
            (None, None)
        };

    // 3. ThermalSettings V2 — 68 bytes, v2 (curTemp at offset 20)
    let mut th_buf = [0u8; 68];
    let th_ver = (68u32 | (2u32 << 16)).to_le_bytes();
    th_buf[0..4].copy_from_slice(&th_ver);
    let gpu_temp = if unsafe { (nv.get_therm)(h_gpu, 15, th_buf.as_mut_ptr()) } == 0 {
        let t = i32::from_le_bytes([th_buf[20], th_buf[21], th_buf[22], th_buf[23]]);
        if t > 0 && t < 130 {
            Some(t)
        } else {
            None
        }
    } else {
        None
    };

    // 4. Fan RPM (NvAPI_GPU_GetTachReading)
    let gpu_fan_rpm = nv.get_tach.and_then(|f| {
        let mut rpm: u32 = 0;
        if unsafe { f(h_gpu, &mut rpm) } == 0 && rpm < 15_000 {
            Some(rpm)
        } else {
            None
        }
    });

    // 5. GPU Core & Memory Clocks (NV_GPU_CLOCK_FREQUENCIES_V2: 264 bytes, version = 264 | (2<<16))
    // Layout: u32 version (0..4), u32 ClockType (4..8: 0 = CURRENT), domain[32] of { u32 bIsPresent, u32 frequency_kHz }
    // Domain 0 = Graphics (offset 8..16), Domain 4 = Memory (offset 8 + 4*8 = 40..48)
    let (gpu_core_mhz, gpu_mem_mhz) = nv
        .get_clocks
        .map(|f| {
            let mut clk_buf = [0u8; 264];
            let ver = (264u32 | (2u32 << 16)).to_le_bytes();
            clk_buf[0..4].copy_from_slice(&ver);
            if unsafe { f(h_gpu, clk_buf.as_mut_ptr()) } == 0 {
                let g_present = u32::from_le_bytes([clk_buf[8], clk_buf[9], clk_buf[10], clk_buf[11]]) & 1;
                let g_khz = u32::from_le_bytes([clk_buf[12], clk_buf[13], clk_buf[14], clk_buf[15]]);
                let m_present = u32::from_le_bytes([clk_buf[40], clk_buf[41], clk_buf[42], clk_buf[43]]) & 1;
                let m_khz = u32::from_le_bytes([clk_buf[44], clk_buf[45], clk_buf[46], clk_buf[47]]);
                let core = if g_present == 1 && g_khz > 0 { Some(g_khz / 1000) } else { None };
                let mem = if m_present == 1 && m_khz > 0 { Some(m_khz / 1000) } else { None };
                (core, mem)
            } else {
                (None, None)
            }
        })
        .unwrap_or((None, None));

    (
        gpu_util,
        vram_used_mb,
        vram_total_mb,
        gpu_temp,
        gpu_fan_rpm,
        gpu_core_mhz,
        gpu_mem_mhz,
    )
}

fn read_cpu_clock_mhz() -> (Option<u32>, Option<u32>) {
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
        return (None, None);
    }
    let cur = infos.iter().map(|i| i.current_mhz).max().filter(|&v| v > 0);
    let max = infos.iter().map(|i| i.max_mhz).max().filter(|&v| v > 0);
    (cur, max)
}

fn read_perf_counters() -> (u32, u32, f64, f64, f64) {
    let mut pi: PerformanceInformation = unsafe { std::mem::zeroed() };
    pi.cb = std::mem::size_of::<PerformanceInformation>() as u32;
    if unsafe { GetPerformanceInfo(&mut pi, pi.cb) } == 0 || pi.page_size == 0 {
        return (0, 0, 0.0, 0.0, 0.0);
    }
    let page_mb = pi.page_size as f64 / 1_048_576.0;
    let commit_used_mb = (pi.commit_total as f64 * page_mb).round();
    let commit_limit_mb = (pi.commit_limit as f64 * page_mb).round();
    let cache_mb = (pi.system_cache as f64 * page_mb).round();
    (
        pi.process_count,
        pi.thread_count,
        commit_used_mb,
        commit_limit_mb,
        cache_mb,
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

pub fn get_live_perf_snapshot() -> LivePerfSnapshot {
    let cpu_percent = sample_cpu_percent();
    let (cpu_freq_mhz, cpu_max_mhz) = read_cpu_clock_mhz();
    let cpu_temp_c = sample_cpu_temp_cached();
    let uptime_secs = unsafe { GetTickCount64() } / 1000;
    let (process_count, thread_count, ram_commit_used_mb, ram_commit_limit_mb, ram_cache_mb) =
        read_perf_counters();
    let (ram_percent, ram_used_mb, ram_total_mb, ram_available_mb) = read_ram_mb();
    let (
        gpu_percent,
        vram_used_mb,
        vram_total_mb,
        gpu_temp_c,
        gpu_fan_rpm,
        gpu_core_mhz,
        gpu_mem_mhz,
    ) = sample_gpu_nvapi();

    LivePerfSnapshot {
        cpu_percent,
        cpu_freq_mhz,
        cpu_max_mhz,
        cpu_temp_c,
        uptime_secs,
        process_count,
        thread_count,
        ram_percent,
        ram_used_mb,
        ram_total_mb,
        ram_available_mb,
        ram_commit_used_mb,
        ram_commit_limit_mb,
        ram_cache_mb,
        gpu_percent,
        vram_used_mb,
        vram_total_mb,
        gpu_temp_c,
        gpu_fan_rpm,
        gpu_core_mhz,
        gpu_mem_mhz,
    }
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
    let (before_pct, before_used_mb, total_mb, _) = read_ram_mb();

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
    let (after_pct, after_used_mb, _, after_avail_mb) = read_ram_mb();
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
