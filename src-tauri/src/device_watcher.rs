use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

const WM_DEVICECHANGE: u32 = 0x0219;
const DBT_DEVICEARRIVAL: usize = 0x8000;
const DBT_DEVICEREMOVECOMPLETE: usize = 0x8004;
const DBT_DEVNODES_CHANGED: usize = 0x0007;

#[repr(C)]
struct WndClassExW {
    cb_size: u32,
    style: u32,
    lpfn_wnd_proc: unsafe extern "system" fn(isize, u32, usize, isize) -> isize,
    cb_cls_extra: i32,
    cb_wnd_extra: i32,
    h_instance: isize,
    h_icon: isize,
    h_cursor: isize,
    hbr_background: isize,
    lpsz_menu_name: *const u16,
    lpsz_class_name: *const u16,
    h_icon_sm: isize,
}

#[repr(C)]
struct Msg {
    hwnd: isize,
    message: u32,
    w_param: usize,
    l_param: isize,
    time: u32,
    pt_x: i32,
    pt_y: i32,
}

#[link(name = "user32")]
extern "system" {
    fn RegisterClassExW(lpwcx: *const WndClassExW) -> u16;
    fn CreateWindowExW(
        dw_ex_style: u32,
        lp_class_name: *const u16,
        lp_window_name: *const u16,
        dw_style: u32,
        x: i32,
        y: i32,
        n_width: i32,
        n_height: i32,
        h_wnd_parent: isize,
        h_menu: isize,
        h_instance: isize,
        lp_param: *mut c_void,
    ) -> isize;
    fn DefWindowProcW(hwnd: isize, msg: u32, w_param: usize, l_param: isize) -> isize;
    fn GetMessageW(lp_msg: *mut Msg, hwnd: isize, w_msg_filter_min: u32, w_msg_filter_max: u32) -> i32;
    fn TranslateMessage(lp_msg: *const Msg) -> i32;
    fn DispatchMessageW(lp_msg: *const Msg) -> isize;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetModuleHandleW(lp_module_name: *const u16) -> isize;
}

static WATCHER_APP: OnceLock<AppHandle> = OnceLock::new();
static LAST_EVENT_MS: AtomicU64 = AtomicU64::new(0);
static DEBOUNCE_PENDING: AtomicBool = AtomicBool::new(false);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn schedule_debounced_emit() {
    LAST_EVENT_MS.store(now_ms(), Ordering::SeqCst);
    if DEBOUNCE_PENDING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }

    std::thread::spawn(|| {
        loop {
            std::thread::sleep(Duration::from_millis(450));
            let last = LAST_EVENT_MS.load(Ordering::SeqCst);
            let elapsed = now_ms().saturating_sub(last);
            // Wait until 1.3s of quiet after last USB/BT device change burst
            if elapsed >= 1300 {
                break;
            }
        }
        DEBOUNCE_PENDING.store(false, Ordering::SeqCst);
        if let Some(app) = WATCHER_APP.get() {
            let _ = app.emit("hardware-changed", ());
            // Second emit after 2.8s so Bluetooth controllers (like DualSense) that take
            // a moment to finish HID enumeration after powering on are always caught automatically!
            let app2 = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(2800));
                let _ = app2.emit("hardware-changed", ());
            });
        }
    });
}

unsafe extern "system" fn watcher_wnd_proc(
    hwnd: isize,
    msg: u32,
    w_param: usize,
    l_param: isize,
) -> isize {
    if msg == WM_DEVICECHANGE
        && matches!(
            w_param,
            DBT_DEVNODES_CHANGED | DBT_DEVICEARRIVAL | DBT_DEVICEREMOVECOMPLETE
        )
    {
        schedule_debounced_emit();
    }
    DefWindowProcW(hwnd, msg, w_param, l_param)
}

/// Starts a zero-CPU background Win32 message loop that listens for native WM_DEVICECHANGE
/// (USB / Bluetooth / Audio / Controller / Disk plug & unplug) and emits "hardware-changed".
pub fn start_device_watcher(app: AppHandle) {
    let _ = WATCHER_APP.set(app);

    std::thread::spawn(|| {
        let class_name: Vec<u16> = "ForgePCDeviceWatcherClass\0".encode_utf16().collect();
        let win_name: Vec<u16> = "ForgePCDeviceWatcher\0".encode_utf16().collect();

        unsafe {
            let h_instance = GetModuleHandleW(std::ptr::null());
            let wc = WndClassExW {
                cb_size: std::mem::size_of::<WndClassExW>() as u32,
                style: 0,
                lpfn_wnd_proc: watcher_wnd_proc,
                cb_cls_extra: 0,
                cb_wnd_extra: 0,
                h_instance,
                h_icon: 0,
                h_cursor: 0,
                hbr_background: 0,
                lpsz_menu_name: std::ptr::null(),
                lpsz_class_name: class_name.as_ptr(),
                h_icon_sm: 0,
            };

            RegisterClassExW(&wc);

            // Top-level invisible window (receives broadcast WM_DEVICECHANGE automatically)
            let hwnd = CreateWindowExW(
                0,
                class_name.as_ptr(),
                win_name.as_ptr(),
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                h_instance,
                std::ptr::null_mut(),
            );
            if hwnd == 0 {
                return;
            }

            let mut msg: Msg = std::mem::zeroed();
            while GetMessageW(&mut msg, 0, 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    });
}
