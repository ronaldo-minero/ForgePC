use crate::models::{MouseBatteryInfo, PeripheralBatteries};
use std::ffi::c_void;
use std::sync::{Mutex, OnceLock};

const DIGCF_PRESENT: u32 = 0x00000002;
const DIGCF_DEVICEINTERFACE: u32 = 0x00000010;
const GENERIC_READ: u32 = 0x80000000;
const GENERIC_WRITE: u32 = 0x40000000;
const FILE_SHARE_READ: u32 = 0x00000001;
const FILE_SHARE_WRITE: u32 = 0x00000002;
const OPEN_EXISTING: u32 = 3;
const FILE_FLAG_OVERLAPPED: u32 = 0x40000000;
const ERROR_IO_PENDING: u32 = 997;
const WAIT_OBJECT_0: u32 = 0;
const INVALID_HANDLE_VALUE: isize = -1;

const CM_GETIDLIST_FILTER_PRESENT: u32 = 0x00000100;
const CM_LOCATE_DEVNODE_NORMAL: u32 = 0x00000000;

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Guid {
    data1: u32,
    data2: u16,
    data3: u16,
    data4: [u8; 8],
}

#[repr(C)]
#[derive(Clone, Copy)]
struct DevPropKey {
    fmtid: Guid,
    pid: u32,
}

// DEVPKEY_Device_BatteryLevel = {104EA319-6EE2-4701-BD47-8DDBF425BBE5}, 2
const DEVPKEY_BATTERY_LEVEL: DevPropKey = DevPropKey {
    fmtid: Guid {
        data1: 0x104EA319,
        data2: 0x6EE2,
        data3: 0x4701,
        data4: [0xBD, 0x47, 0x8D, 0xDB, 0xF4, 0x25, 0xBB, 0xE5],
    },
    pid: 2,
};

// DEVPKEY_NAME = {B725F130-47EF-101A-A5F1-02608C9EEBAC}, 10
const DEVPKEY_NAME: DevPropKey = DevPropKey {
    fmtid: Guid {
        data1: 0xB725F130,
        data2: 0x47EF,
        data3: 0x101A,
        data4: [0xA5, 0xF1, 0x02, 0x60, 0x8C, 0x9E, 0xEB, 0xAC],
    },
    pid: 10,
};

#[repr(C)]
struct SpDeviceInterfaceData {
    cb_size: u32,
    interface_class_guid: Guid,
    flags: u32,
    reserved: usize,
}

#[repr(C)]
struct HiddAttributes {
    size: u32,
    vendor_id: u16,
    product_id: u16,
    version_number: u16,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct HidpCaps {
    usage: u16,
    usage_page: u16,
    input_report_byte_length: u16,
    output_report_byte_length: u16,
    feature_report_byte_length: u16,
    reserved: [u16; 17],
    number_link_collection_nodes: u16,
    number_input_button_caps: u16,
    number_input_value_caps: u16,
    number_input_data_indices: u16,
    number_output_button_caps: u16,
    number_output_value_caps: u16,
    number_output_data_indices: u16,
    number_feature_button_caps: u16,
    number_feature_value_caps: u16,
    number_feature_data_indices: u16,
}

#[repr(C)]
struct Overlapped {
    internal: usize,
    internal_high: usize,
    offset: u32,
    offset_high: u32,
    h_event: isize,
}

#[link(name = "hid")]
extern "system" {
    fn HidD_GetHidGuid(hid_guid: *mut Guid);
    fn HidD_GetAttributes(hid_device: isize, attributes: *mut HiddAttributes) -> u8;
    fn HidD_GetPreparsedData(hid_device: isize, preparsed_data: *mut *mut c_void) -> u8;
    fn HidD_FreePreparsedData(preparsed_data: *mut c_void) -> u8;
    fn HidP_GetCaps(preparsed_data: *mut c_void, capabilities: *mut HidpCaps) -> i32;
    fn HidD_GetProductString(hid_device: isize, buffer: *mut c_void, buffer_length: u32) -> u8;
    fn HidD_GetFeature(hid_device: isize, report_buffer: *mut u8, report_buffer_length: u32) -> u8;
}

#[link(name = "setupapi")]
extern "system" {
    fn SetupDiGetClassDevsW(
        class_guid: *const Guid,
        enumerator: *const u16,
        hwnd_parent: isize,
        flags: u32,
    ) -> isize;
    fn SetupDiEnumDeviceInterfaces(
        device_info_set: isize,
        device_info_data: *const c_void,
        interface_class_guid: *const Guid,
        member_index: u32,
        device_interface_data: *mut SpDeviceInterfaceData,
    ) -> i32;
    fn SetupDiGetDeviceInterfaceDetailW(
        device_info_set: isize,
        device_interface_data: *mut SpDeviceInterfaceData,
        device_interface_detail_data: *mut u8,
        device_interface_detail_data_size: u32,
        required_size: *mut u32,
        device_info_data: *mut c_void,
    ) -> i32;
    fn SetupDiDestroyDeviceInfoList(device_info_set: isize) -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    fn CreateFileW(
        lp_file_name: *const u16,
        dw_desired_access: u32,
        dw_share_mode: u32,
        lp_security_attributes: *const c_void,
        dw_creation_disposition: u32,
        dw_flags_and_attributes: u32,
        h_template_file: isize,
    ) -> isize;
    fn ReadFile(
        h_file: isize,
        lp_buffer: *mut u8,
        n_number_of_bytes_to_read: u32,
        lp_number_of_bytes_read: *mut u32,
        lp_overlapped: *mut Overlapped,
    ) -> i32;
    fn WriteFile(
        h_file: isize,
        lp_buffer: *const u8,
        n_number_of_bytes_to_write: u32,
        lp_number_of_bytes_written: *mut u32,
        lp_overlapped: *mut Overlapped,
    ) -> i32;
    fn CancelIoEx(h_file: isize, lp_overlapped: *const Overlapped) -> i32;
    fn CreateEventW(
        lp_event_attributes: *const c_void,
        b_manual_reset: i32,
        b_initial_state: i32,
        lp_name: *const u16,
    ) -> isize;
    fn WaitForSingleObject(h_handle: isize, dw_milliseconds: u32) -> u32;
    fn GetOverlappedResult(
        h_file: isize,
        lp_overlapped: *mut Overlapped,
        lp_number_of_bytes_transferred: *mut u32,
        b_wait: i32,
    ) -> i32;
    fn GetLastError() -> u32;
    fn CloseHandle(h_object: *mut c_void) -> i32;
}

#[repr(C)]
struct XInputBatteryInformation {
    battery_type: u8,
    battery_level: u8,
}

#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryA(lp_lib_file_name: *const i8) -> *mut c_void;
    fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const i8) -> *mut c_void;
    fn FreeLibrary(h_lib_module: *mut c_void) -> i32;
}

unsafe fn close_win_handle(h_object: isize) -> i32 {
    CloseHandle(h_object as *mut c_void)
}

#[link(name = "cfgmgr32")]
extern "system" {
    fn CM_Get_Device_ID_List_SizeW(
        pul_len: *mut u32,
        psz_filter: *const u16,
        ul_flags: u32,
    ) -> u32;
    fn CM_Get_Device_ID_ListW(
        psz_filter: *const u16,
        buffer: *mut u16,
        buffer_len: u32,
        ul_flags: u32,
    ) -> u32;
    fn CM_Locate_DevNodeW(
        pdn_dev_inst: *mut u32,
        p_device_id: *const u16,
        ul_flags: u32,
    ) -> u32;
    fn CM_Get_DevNode_PropertyW(
        dn_dev_inst: u32,
        property_key: *const DevPropKey,
        property_type: *mut u32,
        property_buffer: *mut u8,
        property_buffer_size: *mut u32,
        ul_flags: u32,
    ) -> u32;
}

struct BatteryCacheState {
    mouse: Option<MouseBatteryInfo>,
    mouse_missed_polls: u8,
    headset: Option<MouseBatteryInfo>,
}

static LAST_BATTERIES: OnceLock<Mutex<BatteryCacheState>> = OnceLock::new();

fn last_batteries_cache() -> &'static Mutex<BatteryCacheState> {
    LAST_BATTERIES.get_or_init(|| {
        Mutex::new(BatteryCacheState {
            mouse: None,
            mouse_missed_polls: 0,
            headset: None,
        })
    })
}

struct HidEndpoint {
    path_w: Vec<u16>,
    vid: u16,
    pid: u16,
    usage_page: u16,
    usage: u16,
    in_len: u16,
    out_len: u16,
    product_name: String,
}

fn read_product_string(handle: isize) -> String {
    let mut buf = [0u16; 128];
    let ok = unsafe {
        HidD_GetProductString(
            handle,
            buf.as_mut_ptr() as *mut c_void,
            (buf.len() * 2) as u32,
        )
    };
    if ok != 0 {
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        let s = String::from_utf16_lossy(&buf[..len]).trim().to_string();
        if !s.is_empty() {
            return s;
        }
    }
    String::new()
}

fn enumerate_hid_endpoints(target_vids: &[u16]) -> Vec<HidEndpoint> {
    let mut result = Vec::new();
    let mut hid_guid = Guid::default();
    unsafe { HidD_GetHidGuid(&mut hid_guid) };

    let dev_info = unsafe {
        SetupDiGetClassDevsW(
            &hid_guid,
            std::ptr::null(),
            0,
            DIGCF_PRESENT | DIGCF_DEVICEINTERFACE,
        )
    };
    if dev_info == INVALID_HANDLE_VALUE || dev_info == 0 {
        return result;
    }

    let mut idx: u32 = 0;
    loop {
        let mut if_data = SpDeviceInterfaceData {
            cb_size: std::mem::size_of::<SpDeviceInterfaceData>() as u32,
            interface_class_guid: Guid::default(),
            flags: 0,
            reserved: 0,
        };
        let ok = unsafe {
            SetupDiEnumDeviceInterfaces(
                dev_info,
                std::ptr::null(),
                &hid_guid,
                idx,
                &mut if_data,
            )
        };
        if ok == 0 {
            break;
        }
        idx += 1;

        let mut req_size: u32 = 0;
        unsafe {
            SetupDiGetDeviceInterfaceDetailW(
                dev_info,
                &mut if_data,
                std::ptr::null_mut(),
                0,
                &mut req_size,
                std::ptr::null_mut(),
            );
        }
        if req_size < 8 || req_size > 4096 {
            continue;
        }

        let mut detail_buf = vec![0u8; req_size as usize];
        // cbSize for SP_DEVICE_INTERFACE_DETAIL_DATA_W on x64 is 8 (4-byte u32 + 2-byte WCHAR + 2-byte pad)
        let cb_detail: u32 = if std::mem::size_of::<usize>() == 8 { 8 } else { 6 };
        detail_buf[0..4].copy_from_slice(&cb_detail.to_le_bytes());

        let ok2 = unsafe {
            SetupDiGetDeviceInterfaceDetailW(
                dev_info,
                &mut if_data,
                detail_buf.as_mut_ptr(),
                req_size,
                &mut req_size,
                std::ptr::null_mut(),
            )
        };
        if ok2 == 0 {
            continue;
        }

        // Convert UTF-16 path starting at byte offset 4
        let u16_slice: Vec<u16> = detail_buf[4..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .take_while(|&w| w != 0)
            .collect();
        if u16_slice.is_empty() {
            continue;
        }
        let path_lower = String::from_utf16_lossy(&u16_slice).to_lowercase();
        // Match BOTH USB ("vid_054c") AND Bluetooth HID/BLE ("vid&0002054c" / "vid&0001054c")
        let vid_match = target_vids.iter().any(|v| {
            let hex = format!("{:04x}", v);
            path_lower.contains(&format!("vid_{}", hex))
                || path_lower.contains(&format!("vid&0002{}", hex))
                || path_lower.contains(&format!("vid&0001{}", hex))
                || path_lower.contains(&format!("vid&{}", hex))
        });
        if !vid_match {
            continue;
        }

        let mut path_w = u16_slice;
        path_w.push(0);

        let h = unsafe {
            CreateFileW(
                path_w.as_ptr(),
                0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                std::ptr::null(),
                OPEN_EXISTING,
                0,
                0,
            )
        };
        if h == INVALID_HANDLE_VALUE || h == 0 {
            continue;
        }

        let mut attrs = HiddAttributes {
            size: std::mem::size_of::<HiddAttributes>() as u32,
            vendor_id: 0,
            product_id: 0,
            version_number: 0,
        };
        let got_attrs = unsafe { HidD_GetAttributes(h, &mut attrs) } != 0;
        let mut pp: *mut c_void = std::ptr::null_mut();
        let got_pp = unsafe { HidD_GetPreparsedData(h, &mut pp) } != 0;

        if got_attrs && got_pp && !pp.is_null() {
            let mut caps: HidpCaps = unsafe { std::mem::zeroed() };
            let status = unsafe { HidP_GetCaps(pp, &mut caps) };
            unsafe { HidD_FreePreparsedData(pp) };
            if status >= 0 {
                let product_name = read_product_string(h);
                result.push(HidEndpoint {
                    path_w,
                    vid: attrs.vendor_id,
                    pid: attrs.product_id,
                    usage_page: caps.usage_page,
                    usage: caps.usage,
                    in_len: caps.input_report_byte_length,
                    out_len: caps.output_report_byte_length,
                    product_name,
                });
            }
        } else if !pp.is_null() {
            unsafe { HidD_FreePreparsedData(pp) };
        }

        unsafe { close_win_handle(h) };
    }

    unsafe { SetupDiDestroyDeviceInfoList(dev_info) };
    result
}

fn read_hid_packet_timeout(handle: isize, len: usize, timeout_ms: u32) -> Option<Vec<u8>> {
    if len == 0 || len > 512 {
        return None;
    }
    let ev = unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) };
    if ev == 0 {
        return None;
    }

    let mut ov = Overlapped {
        internal: 0,
        internal_high: 0,
        offset: 0,
        offset_high: 0,
        h_event: ev,
    };
    let mut buf = vec![0u8; len];
    let mut read_bytes: u32 = 0;

    let ok = unsafe {
        ReadFile(
            handle,
            buf.as_mut_ptr(),
            len as u32,
            &mut read_bytes,
            &mut ov,
        )
    };

    let got = if ok != 0 {
        true
    } else if unsafe { GetLastError() } == ERROR_IO_PENDING {
        let w = unsafe { WaitForSingleObject(ev, timeout_ms) };
        if w == WAIT_OBJECT_0 {
            unsafe { GetOverlappedResult(handle, &mut ov, &mut read_bytes, 0) != 0 }
        } else {
            unsafe { CancelIoEx(handle, &ov) };
            false
        }
    } else {
        false
    };

    unsafe { close_win_handle(ev) };
    if got && read_bytes > 0 {
        buf.truncate(read_bytes as usize);
        Some(buf)
    } else {
        None
    }
}

fn write_hid_packet(handle: isize, data: &[u8]) -> bool {
    let ev = unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) };
    if ev == 0 {
        return false;
    }
    let mut ov = Overlapped {
        internal: 0,
        internal_high: 0,
        offset: 0,
        offset_high: 0,
        h_event: ev,
    };
    let mut written: u32 = 0;
    let ok = unsafe {
        WriteFile(
            handle,
            data.as_ptr(),
            data.len() as u32,
            &mut written,
            &mut ov,
        )
    };
    let success = if ok != 0 {
        true
    } else if unsafe { GetLastError() } == ERROR_IO_PENDING {
        let w = unsafe { WaitForSingleObject(ev, 500) };
        if w == WAIT_OBJECT_0 {
            unsafe { GetOverlappedResult(handle, &mut ov, &mut written, 0) != 0 }
        } else {
            unsafe { CancelIoEx(handle, &ov) };
            false
        }
    } else {
        false
    };
    unsafe { close_win_handle(ev) };
    success
}

/// 1. Rapoo 2.4GHz / Wired (VID_24AE) — supports 19-byte (VT1/VT2/VT3/VT9, report 0x07) & 7-byte (0xBB 0xB0)
fn probe_rapoo_battery(endpoints: &[HidEndpoint]) -> Option<MouseBatteryInfo> {
    let ep = endpoints
        .iter()
        .find(|e| e.vid == 0x24AE && e.usage_page == 0xFF00 && e.usage == 0x0002 && e.in_len >= 7)?;

    let h = unsafe {
        CreateFileW(
            ep.path_w.as_ptr(),
            GENERIC_READ | GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_OVERLAPPED,
            0,
        )
    };
    if h == INVALID_HANDLE_VALUE || h == 0 {
        return None;
    }

    let mut found: Option<MouseBatteryInfo> = None;
    // Single passive wait up to 2.6s (kernel WaitForSingleObject = 0% CPU while waiting)
    if let Some(pkt) = read_hid_packet_timeout(h, ep.in_len as usize, 2600) {
        // 19-byte format: [0]=0x07, [1]=conn/sensor, [7]=status(1=battery,2=charging), [8]=percent
        if pkt.len() >= 9 && pkt[0] == 0x07 && pkt[8] >= 1 && pkt[8] <= 100 {
            let conn = match pkt[1] & 0x0F {
                0 => "2.4GHz",
                1 => "Bluetooth",
                2 => "Cabo USB",
                _ => "2.4GHz",
            };
            let charging = pkt[7] == 0x02 || (pkt[1] & 0x0F) == 0x02;
            let name = if !ep.product_name.is_empty() && !ep.product_name.to_lowercase().contains("receiver") {
                ep.product_name.clone()
            } else {
                format!("Rapoo Mouse (PID {:04X})", ep.pid)
            };
            found = Some(MouseBatteryInfo {
                device_name: name,
                brand: "Rapoo".into(),
                percent: pkt[8],
                charging,
                connected: true,
                connection: conn.into(),
            });
        } else if pkt.len() >= 7 && pkt[0] == 0xBB && pkt[1] == 0xB0 && pkt[6] >= 1 && pkt[6] <= 100 {
            found = Some(MouseBatteryInfo {
                device_name: if !ep.product_name.is_empty() {
                    ep.product_name.clone()
                } else {
                    "Rapoo Mouse".into()
                },
                brand: "Rapoo".into(),
                percent: pkt[6],
                charging: pkt[5] == 0x02,
                connected: true,
                connection: "2.4GHz".into(),
            });
        }
    }

    unsafe { close_win_handle(h) };
    found
}

/// 2. Logitech HID++ 2.0 (VID_046D) — Lightspeed / Unifying / Bolt
fn probe_logitech_battery(endpoints: &[HidEndpoint]) -> Option<MouseBatteryInfo> {
    let ep = endpoints.iter().find(|e| {
        e.vid == 0x046D
            && e.usage_page == 0xFF00
            && (e.in_len == 7 || e.in_len == 20)
            && (e.out_len == 7 || e.out_len == 20)
    })?;

    let h = unsafe {
        CreateFileW(
            ep.path_w.as_ptr(),
            GENERIC_READ | GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_OVERLAPPED,
            0,
        )
    };
    if h == INVALID_HANDLE_VALUE || h == 0 {
        return None;
    }

    let report_id: u8 = if ep.out_len == 20 { 0x11 } else { 0x10 };
    let pkt_len = ep.out_len as usize;
    let mut found: Option<MouseBatteryInfo> = None;

    // Try standard receiver slot 0x01, slot 0x02, and direct USB 0xFF
    'dev_loop: for &dev_idx in &[0x01u8, 0x02u8, 0xFFu8] {
        // Feature 0x1004 (Unified Battery) then 0x1000 (Battery Status)
        for &(feat_hi, feat_lo, is_unified) in &[(0x10u8, 0x04u8, true), (0x10u8, 0x00u8, false)] {
            let mut req = vec![0u8; pkt_len];
            req[0] = report_id;
            req[1] = dev_idx;
            req[2] = 0x00; // IRoot feature index
            req[3] = 0x0A; // getFeature(0) | sw_id(0x0A)
            req[4] = feat_hi;
            req[5] = feat_lo;

            if !write_hid_packet(h, &req) {
                continue;
            }
            let Some(resp) = read_hid_packet_timeout(h, ep.in_len as usize, 350) else {
                continue;
            };
            if resp.len() < 5 || resp[1] != dev_idx || resp[2] == 0x8F || resp[4] == 0 {
                continue;
            }
            let feat_idx = resp[4];

            // Query battery status: function 1 for 0x1004 (get_status), function 0 for 0x1000
            let mut q = vec![0u8; pkt_len];
            q[0] = report_id;
            q[1] = dev_idx;
            q[2] = feat_idx;
            q[3] = if is_unified { 0x1A } else { 0x0A };

            if !write_hid_packet(h, &q) {
                continue;
            }
            let Some(b_resp) = read_hid_packet_timeout(h, ep.in_len as usize, 400) else {
                continue;
            };
            if b_resp.len() >= 7 && b_resp[1] == dev_idx && b_resp[2] == feat_idx {
                let pct = b_resp[4];
                if pct >= 1 && pct <= 100 {
                    let charging = if is_unified {
                        // Unified Battery charging status in b_resp[6]: 1=recharging, 2=almost full, 3=full
                        matches!(b_resp[6], 1 | 2 | 3)
                    } else {
                        matches!(b_resp[6], 1 | 2 | 3)
                    };
                    found = Some(MouseBatteryInfo {
                        device_name: if !ep.product_name.is_empty() {
                            ep.product_name.clone()
                        } else {
                            "Logitech Mouse".into()
                        },
                        brand: "Logitech".into(),
                        percent: pct,
                        charging,
                        connected: true,
                        connection: if dev_idx == 0xFF { "Cabo USB".into() } else { "2.4GHz".into() },
                    });
                    break 'dev_loop;
                }
            }
        }
    }

    unsafe { close_win_handle(h) };
    found
}

/// 3. Attack Shark / Compx / VGN / Ajazz / Darmoshark (2.4GHz HID vendor reports)
fn probe_compx_attack_shark_battery(endpoints: &[HidEndpoint]) -> Option<MouseBatteryInfo> {
    let compx_vids = [0x1D57u16, 0x3554, 0x373B, 0x25A7];
    let ep = endpoints
        .iter()
        .find(|e| compx_vids.contains(&e.vid) && e.usage_page >= 0xFF00 && e.in_len >= 6)?;

    let h = unsafe {
        CreateFileW(
            ep.path_w.as_ptr(),
            GENERIC_READ | GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_OVERLAPPED,
            0,
        )
    };
    if h == INVALID_HANDLE_VALUE || h == 0 {
        return None;
    }

    let mut found: Option<MouseBatteryInfo> = None;

    // Try Compx standard battery query (0x08 0x04) if output report >= 16
    if ep.out_len >= 16 {
        let mut req = vec![0u8; ep.out_len as usize];
        req[0] = 0x08;
        req[1] = 0x04;
        let _ = write_hid_packet(h, &req);
    }

    if let Some(pkt) = read_hid_packet_timeout(h, ep.in_len as usize, 1500) {
        // Compx response: [0]=0x08, [1]=0x04, [6]=percent, [7]=charging
        if pkt.len() >= 8 && pkt[0] == 0x08 && pkt[1] == 0x04 && pkt[6] >= 1 && pkt[6] <= 100 {
            found = Some(MouseBatteryInfo {
                device_name: if !ep.product_name.is_empty() {
                    ep.product_name.clone()
                } else {
                    "Attack Shark / Wireless Mouse".into()
                },
                brand: "Attack Shark".into(),
                percent: pkt[6],
                charging: pkt[7] == 1,
                connected: true,
                connection: "2.4GHz".into(),
            });
        }
        // Attack Shark X3/X6/X11 async event: [0]=0x03 ...
        else if pkt.len() >= 7 && pkt[0] == 0x03 && pkt[5] >= 1 && pkt[5] <= 100 {
            found = Some(MouseBatteryInfo {
                device_name: if !ep.product_name.is_empty() {
                    ep.product_name.clone()
                } else {
                    "Attack Shark Mouse".into()
                },
                brand: "Attack Shark".into(),
                percent: pkt[5],
                charging: pkt[4] == 1 || pkt[6] == 1,
                connected: true,
                connection: "2.4GHz".into(),
            });
        }
    }

    unsafe { close_win_handle(h) };
    found
}

fn query_hid_cmd(
    handle: isize,
    out_len: usize,
    in_len: usize,
    cmd: &[u8],
    timeout_ms: u32,
) -> Option<Vec<u8>> {
    if out_len == 0 || in_len == 0 || out_len > 512 || in_len > 512 {
        return None;
    }
    let mut ob = vec![0u8; out_len];
    let copy_len = cmd.len().min(out_len);
    ob[..copy_len].copy_from_slice(&cmd[..copy_len]);
    if !write_hid_packet(handle, &ob) {
        return None;
    }
    read_hid_packet_timeout(handle, in_len, timeout_ms)
}

/// Headset 1: HyperX Wireless (VID_03F0 / VID_0951) — Cloud III, Cloud II, Cloud Alpha, Cloud Flight
fn probe_hyperx_headset(endpoints: &[HidEndpoint]) -> Option<MouseBatteryInfo> {
    let hx_eps: Vec<&HidEndpoint> = endpoints
        .iter()
        .filter(|e| (e.vid == 0x03F0 || e.vid == 0x0951) && e.usage_page >= 0x01C0 && e.out_len >= 16 && e.in_len >= 16)
        .collect();

    for ep in hx_eps {
        let h = unsafe {
            CreateFileW(
                ep.path_w.as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                std::ptr::null(),
                OPEN_EXISTING,
                FILE_FLAG_OVERLAPPED,
                0,
            )
        };
        if h == INVALID_HANDLE_VALUE || h == 0 {
            continue;
        }

        let dev_name = if !ep.product_name.is_empty() {
            ep.product_name.clone()
        } else {
            "HyperX Wireless Headset".to_string()
        };

        // Protocol A: Cloud III Wireless / Cloud II Wireless / Cloud Alpha Wireless
        // 0x66 0x82 = connection state (reply[2]: 1=connected, 0=off/disconnected)
        // 0x66 0x89 = battery (reply[4]: percent 1..100)
        // 0x66 0x8A = charging cable state (reply[2]: 1=charging, 0=on battery)
        if let Some(r_batt) = query_hid_cmd(h, ep.out_len as usize, ep.in_len as usize, &[0x66, 0x89], 550) {
            if r_batt.len() >= 6 && r_batt[0] == 0x66 && r_batt[1] == 0x89 {
                let is_connected = if let Some(r_conn) =
                    query_hid_cmd(h, ep.out_len as usize, ep.in_len as usize, &[0x66, 0x82], 350)
                {
                    r_conn.len() >= 3 && r_conn[0] == 0x66 && r_conn[1] == 0x82 && r_conn[2] != 0
                } else {
                    r_batt[4] > 0
                };

                if !is_connected || r_batt[4] == 0 {
                    unsafe { close_win_handle(h) };
                    return Some(MouseBatteryInfo {
                        device_name: dev_name,
                        brand: "HyperX".into(),
                        percent: 0,
                        charging: false,
                        connected: false,
                        connection: "2.4GHz".into(),
                    });
                }

                let charging = if let Some(r_chg) =
                    query_hid_cmd(h, ep.out_len as usize, ep.in_len as usize, &[0x66, 0x8A], 350)
                {
                    r_chg.len() >= 3 && r_chg[0] == 0x66 && r_chg[1] == 0x8A && r_chg[2] != 0
                } else {
                    r_batt[5] == 1
                };

                unsafe { close_win_handle(h) };
                return Some(MouseBatteryInfo {
                    device_name: dev_name,
                    brand: "HyperX".into(),
                    percent: r_batt[4].min(100),
                    charging,
                    connected: true,
                    connection: "2.4GHz".into(),
                });
            }
        }

        // Protocol B: Cloud III S / Alpha 2 (0x0C 0x02 0x03 0x01 0x00 0x06)
        if let Some(r) = query_hid_cmd(
            h,
            ep.out_len as usize,
            ep.in_len as usize,
            &[0x0C, 0x02, 0x03, 0x01, 0x00, 0x06],
            450,
        ) {
            if r.len() >= 7 && r[0] == 0x0C && r[6] >= 1 && r[6] <= 100 {
                unsafe { close_win_handle(h) };
                return Some(MouseBatteryInfo {
                    device_name: dev_name,
                    brand: "HyperX".into(),
                    percent: r[6],
                    charging: false,
                    connected: true,
                    connection: "2.4GHz".into(),
                });
            }
        }

        // Protocol C: Cloud Flight / Cloud II older (0x21 0xBB 0x0B)
        if let Some(r) = query_hid_cmd(
            h,
            ep.out_len as usize,
            ep.in_len as usize,
            &[0x21, 0xBB, 0x0B],
            450,
        ) {
            if r.len() >= 6 && r[0] == 0x21 && r[1] == 0xBB {
                let pct = if r[4] >= 1 && r[4] <= 100 { r[4] } else { r[5] };
                if pct >= 1 && pct <= 100 {
                    unsafe { close_win_handle(h) };
                    return Some(MouseBatteryInfo {
                        device_name: dev_name,
                        brand: "HyperX".into(),
                        percent: pct,
                        charging: r[3] == 1 || r[3] == 2,
                        connected: true,
                        connection: "2.4GHz".into(),
                    });
                }
            }
        }

        unsafe { close_win_handle(h) };
    }
    None
}

/// Headset 2: Logitech Wireless Headsets (VID_046D) — G Pro X Wireless, G733, G533, G535, G935, G435
fn probe_logitech_headset(endpoints: &[HidEndpoint]) -> Option<MouseBatteryInfo> {
    let is_headset_ep = |e: &&HidEndpoint| -> bool {
        if e.vid != 0x046D || (e.usage_page != 0xFF00 && e.usage_page != 0xFF43) {
            return false;
        }
        if !((e.in_len == 7 || e.in_len == 20) && (e.out_len == 7 || e.out_len == 20)) {
            return false;
        }
        let low = e.product_name.to_lowercase();
        let pid_match = matches!(
            e.pid,
            0x0AB5 | 0x0ABA | 0x0AC4 | 0x0A87 | 0x0A66 | 0x0ADF | 0x0AF0 | 0x0B1F | 0x0B20 | 0x0AAB | 0x0AAD
        );
        pid_match
            || low.contains("headset")
            || low.contains("g733")
            || low.contains("g533")
            || low.contains("g535")
            || low.contains("g935")
            || low.contains("g435")
            || low.contains("pro x")
    };

    let ep = endpoints.iter().find(is_headset_ep)?;
    let h = unsafe {
        CreateFileW(
            ep.path_w.as_ptr(),
            GENERIC_READ | GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_OVERLAPPED,
            0,
        )
    };
    if h == INVALID_HANDLE_VALUE || h == 0 {
        return None;
    }

    let report_id: u8 = if ep.out_len == 20 { 0x11 } else { 0x10 };
    let pkt_len = ep.out_len as usize;
    let mut found: Option<MouseBatteryInfo> = None;

    'dev: for &dev_idx in &[0xFFu8, 0x01u8] {
        for &(feat_hi, feat_lo, is_unified) in &[(0x10u8, 0x04u8, true), (0x10u8, 0x00u8, false)] {
            let mut req = vec![0u8; pkt_len];
            req[0] = report_id;
            req[1] = dev_idx;
            req[2] = 0x00;
            req[3] = 0x0A;
            req[4] = feat_hi;
            req[5] = feat_lo;
            if !write_hid_packet(h, &req) {
                continue;
            }
            let Some(resp) = read_hid_packet_timeout(h, ep.in_len as usize, 350) else {
                continue;
            };
            if resp.len() < 5 || resp[1] != dev_idx || resp[2] == 0x8F || resp[4] == 0 {
                continue;
            }
            let feat_idx = resp[4];
            let mut q = vec![0u8; pkt_len];
            q[0] = report_id;
            q[1] = dev_idx;
            q[2] = feat_idx;
            q[3] = if is_unified { 0x1A } else { 0x0A };
            if !write_hid_packet(h, &q) {
                continue;
            }
            let Some(b_resp) = read_hid_packet_timeout(h, ep.in_len as usize, 400) else {
                continue;
            };
            if b_resp.len() >= 7 && b_resp[1] == dev_idx && b_resp[2] == feat_idx {
                let pct = b_resp[4];
                if pct >= 1 && pct <= 100 {
                    found = Some(MouseBatteryInfo {
                        device_name: if !ep.product_name.is_empty() {
                            ep.product_name.clone()
                        } else {
                            "Logitech Wireless Headset".into()
                        },
                        brand: "Logitech".into(),
                        percent: pct,
                        charging: matches!(b_resp[6], 1 | 2 | 3),
                        connected: true,
                        connection: "2.4GHz".into(),
                    });
                    break 'dev;
                }
            }
        }
    }

    unsafe { close_win_handle(h) };
    found
}

/// Headset 3: Corsair Wireless Headsets (VID_1B1C) — Void, HS70, HS80, Virtuoso
fn probe_corsair_headset(endpoints: &[HidEndpoint]) -> Option<MouseBatteryInfo> {
    let ep = endpoints
        .iter()
        .find(|e| e.vid == 0x1B1C && e.usage_page >= 0xFF00 && e.out_len >= 16 && e.in_len >= 16)?;
    let h = unsafe {
        CreateFileW(
            ep.path_w.as_ptr(),
            GENERIC_READ | GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_OVERLAPPED,
            0,
        )
    };
    if h == INVALID_HANDLE_VALUE || h == 0 {
        return None;
    }

    let mut found: Option<MouseBatteryInfo> = None;
    if let Some(r) = query_hid_cmd(h, ep.out_len as usize, ep.in_len as usize, &[0xC9, 0x64], 450) {
        if r.len() >= 5 && r[0] == 0x64 {
            let charging = (r[2] & 0x80) != 0;
            let pct = r[2] & 0x7F;
            if pct >= 1 && pct <= 100 {
                found = Some(MouseBatteryInfo {
                    device_name: if !ep.product_name.is_empty() {
                        ep.product_name.clone()
                    } else {
                        "Corsair Wireless Headset".into()
                    },
                    brand: "Corsair".into(),
                    percent: pct,
                    charging,
                    connected: true,
                    connection: "2.4GHz".into(),
                });
            }
        }
    }
    unsafe { close_win_handle(h) };
    found
}

/// Headset 4: SteelSeries Wireless Headsets (VID_1038) — Arctis 1 / 7 / 7+ / 9 / Nova 7
fn probe_steelseries_headset(endpoints: &[HidEndpoint]) -> Option<MouseBatteryInfo> {
    let ep = endpoints
        .iter()
        .find(|e| e.vid == 0x1038 && e.usage_page >= 0xFF00 && e.out_len >= 16 && e.in_len >= 16)?;
    let h = unsafe {
        CreateFileW(
            ep.path_w.as_ptr(),
            GENERIC_READ | GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_OVERLAPPED,
            0,
        )
    };
    if h == INVALID_HANDLE_VALUE || h == 0 {
        return None;
    }

    let mut found: Option<MouseBatteryInfo> = None;
    if let Some(r) = query_hid_cmd(h, ep.out_len as usize, ep.in_len as usize, &[0x06, 0x18], 450) {
        if r.len() >= 4 && r[2] >= 1 && r[2] <= 100 {
            found = Some(MouseBatteryInfo {
                device_name: if !ep.product_name.is_empty() {
                    ep.product_name.clone()
                } else {
                    "SteelSeries Headset".into()
                },
                brand: "SteelSeries".into(),
                percent: r[2],
                charging: r[3] == 1,
                connected: true,
                connection: "2.4GHz".into(),
            });
        }
    }
    unsafe { close_win_handle(h) };
    found
}

/// Controller 1: PlayStation 5 DualSense & PlayStation 4 DualShock 4 (VID_054C — USB & Bluetooth)
fn probe_playstation_controller(endpoints: &[HidEndpoint]) -> Option<MouseBatteryInfo> {
    // Sony PIDs:
    // DualSense = 0x0CE6, DualSense Edge = 0x0DF2
    // DualShock 4 v1 = 0x05C4, v2 = 0x09CC, Wireless Adaptor = 0x0BA0
    let ep = endpoints.iter().find(|e| {
        e.vid == 0x054C
            && matches!(e.pid, 0x0CE6 | 0x0DF2 | 0x05C4 | 0x09CC | 0x0BA0)
            && e.usage_page == 0x0001
            && e.usage == 0x0005
            && e.in_len >= 10
    })?;

    let is_ps5 = matches!(ep.pid, 0x0CE6 | 0x0DF2);
    let default_name = match ep.pid {
        0x0DF2 => "DualSense Edge (PS5)",
        0x0CE6 => "DualSense (PS5)",
        _ => "DualShock 4 (PS4)",
    };

    let path_str = String::from_utf16_lossy(&ep.path_w).to_lowercase();
    let is_bluetooth_path = ep.in_len >= 78
        || path_str.contains("00001124")
        || path_str.contains("bth")
        || path_str.contains("vid&0002");

    let h = unsafe {
        CreateFileW(
            ep.path_w.as_ptr(),
            GENERIC_READ | GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_OVERLAPPED,
            0,
        )
    };
    let h = if h == INVALID_HANDLE_VALUE || h == 0 {
        unsafe {
            CreateFileW(
                ep.path_w.as_ptr(),
                GENERIC_READ,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                std::ptr::null(),
                OPEN_EXISTING,
                FILE_FLAG_OVERLAPPED,
                0,
            )
        }
    } else {
        h
    };
    if h == INVALID_HANDLE_VALUE || h == 0 {
        return None;
    }

    // Over Bluetooth, DualSense defaults to short 10-byte Report 0x01 without battery telemetry
    // until Feature Report 0x05 (calibration read-only) is requested, switching it to 78-byte Report 0x31!
    if is_ps5 && is_bluetooth_path {
        let mut feat = [0u8; 41];
        feat[0] = 0x05;
        unsafe {
            let _ = HidD_GetFeature(h, feat.as_mut_ptr(), feat.len() as u32);
        }
    } else if !is_ps5 && is_bluetooth_path {
        let mut feat = [0u8; 37];
        feat[0] = 0x02;
        unsafe {
            let _ = HidD_GetFeature(h, feat.as_mut_ptr(), feat.len() as u32);
        }
    }

    // Read up to 4 packets (400ms each) to skip any leftover short 0x01 frame after BT mode switch
    let read_len = (ep.in_len as usize).max(78);
    let mut parsed: Option<MouseBatteryInfo> = None;

    for _ in 0..4 {
        let Some(pkt) = read_hid_packet_timeout(h, read_len, 420) else {
            break;
        };

        if is_ps5 {
            // DualSense USB (Report 0x01, len >= 64): battery byte at index 53
            // DualSense BT  (Report 0x31, len >= 78): battery byte at index 54
            let (batt_byte, conn) = if pkt[0] == 0x01 && pkt.len() > 53 && !is_bluetooth_path {
                (pkt[53], "Cabo USB")
            } else if pkt[0] == 0x31 && pkt.len() > 54 {
                (pkt[54], "Bluetooth")
            } else if pkt[0] == 0x01 && pkt.len() >= 64 && pkt[53] != 0 {
                (pkt[53], if is_bluetooth_path { "Bluetooth" } else { "Cabo USB" })
            } else {
                continue;
            };

            let raw_level = batt_byte & 0x0F; // 0..=10
            let state = (batt_byte >> 4) & 0x0F; // 0=discharging, 1=charging, 2=full
            let charging = state == 1;
            let percent = if state == 2 {
                100
            } else {
                ((raw_level.min(10) * 10) + 5).min(100)
            };

            parsed = Some(MouseBatteryInfo {
                device_name: if !ep.product_name.is_empty() {
                    ep.product_name.clone()
                } else {
                    default_name.into()
                },
                brand: "PlayStation".into(),
                percent,
                charging,
                connected: true,
                connection: conn.into(),
            });
            break;
        } else {
            // DualShock 4 USB (Report 0x01, len >= 64): battery byte at index 30
            // DualShock 4 BT  (Report 0x11, len >= 78): battery byte at index 32
            let (batt_byte, conn) = if pkt[0] == 0x01 && pkt.len() > 30 && !is_bluetooth_path {
                (pkt[30], "Cabo USB")
            } else if pkt[0] == 0x11 && pkt.len() > 32 {
                (pkt[32], "Bluetooth")
            } else {
                continue;
            };

            let cable_connected = (batt_byte & 0x10) != 0;
            let raw_level = batt_byte & 0x0F;
            let percent = if cable_connected && raw_level >= 11 {
                100
            } else {
                (raw_level.min(10) * 10).max(5).min(100)
            };
            let charging = cable_connected && percent < 100;

            parsed = Some(MouseBatteryInfo {
                device_name: if !ep.product_name.is_empty() {
                    ep.product_name.clone()
                } else {
                    default_name.into()
                },
                brand: "PlayStation".into(),
                percent,
                charging,
                connected: true,
                connection: conn.into(),
            });
            break;
        }
    }

    unsafe { close_win_handle(h) };
    parsed
}

/// Controller 2: Xbox Wireless / Wired Controllers via native Windows XInput (xinput1_4.dll)
fn probe_xbox_xinput_battery() -> Option<MouseBatteryInfo> {
    type XInputGetBatteryFn =
        unsafe extern "system" fn(u32, u8, *mut XInputBatteryInformation) -> u32;

    let dll_name = b"xinput1_4.dll\0";
    let hmod = unsafe { LoadLibraryA(dll_name.as_ptr() as *const i8) };
    if hmod.is_null() {
        return None;
    }

    let proc_name = b"XInputGetBatteryInformation\0";
    let proc_ptr = unsafe { GetProcAddress(hmod, proc_name.as_ptr() as *const i8) };
    if proc_ptr.is_null() {
        unsafe { FreeLibrary(hmod) };
        return None;
    }

    let get_batt: XInputGetBatteryFn = unsafe { std::mem::transmute(proc_ptr) };
    let mut found: Option<MouseBatteryInfo> = None;

    // Check controller slots 0..4
    for user_idx in 0..4u32 {
        let mut info = XInputBatteryInformation {
            battery_type: 0,
            battery_level: 0,
        };
        // BATTERY_DEVTYPE_GAMEPAD = 0
        let rc = unsafe { get_batt(user_idx, 0, &mut info) };
        if rc != 0 {
            continue;
        }
        // BATTERY_TYPE_DISCONNECTED = 0, WIRED = 1, ALKALINE = 2, NIMH = 3
        if info.battery_type == 0 {
            continue;
        }
        if info.battery_type == 1 {
            // Wired Xbox controller (USB)
            found = Some(MouseBatteryInfo {
                device_name: "Xbox Controller".into(),
                brand: "Xbox".into(),
                percent: 100,
                charging: true,
                connected: true,
                connection: "Cabo USB".into(),
            });
            break;
        }
        // Wireless: EMPTY=0 (5%), LOW=1 (25%), MEDIUM=2 (65%), FULL=3 (100%)
        let pct = match info.battery_level {
            0 => 5,
            1 => 25,
            2 => 65,
            _ => 100,
        };
        found = Some(MouseBatteryInfo {
            device_name: "Xbox Wireless Controller".into(),
            brand: "Xbox".into(),
            percent: pct,
            charging: false,
            connected: true,
            connection: "Sem Fio".into(),
        });
        break;
    }

    unsafe { FreeLibrary(hmod) };
    found
}

/// Universal Bluetooth BLE / Windows PnP Battery Scanner — separates Mouse, Headset, and Controller automatically
/// Supports Redragon, Havit, Razer, HyperX, Logitech, Corsair, SteelSeries, PlayStation, Xbox, 8BitDo, etc.
fn probe_pnp_bluetooth_batteries() -> (
    Option<MouseBatteryInfo>,
    Option<MouseBatteryInfo>,
    Option<MouseBatteryInfo>,
) {
    let mut list_len: u32 = 0;
    let rc = unsafe {
        CM_Get_Device_ID_List_SizeW(&mut list_len, std::ptr::null(), CM_GETIDLIST_FILTER_PRESENT)
    };
    if rc != 0 || list_len == 0 || list_len > 2_000_000 {
        return (None, None, None);
    }

    let mut buf = vec![0u16; list_len as usize];
    let rc2 = unsafe {
        CM_Get_Device_ID_ListW(
            std::ptr::null(),
            buf.as_mut_ptr(),
            list_len,
            CM_GETIDLIST_FILTER_PRESENT,
        )
    };
    if rc2 != 0 {
        return (None, None, None);
    }

    let mouse_hints = [
        "mouse", "rapoo", "attack", "shark", "lamzu", "pulsar", "vgn", "ajazz", "darmoshark",
        "superlight", "viper", "deathadder", "mx master", "g305", "g502", "vt1", "vt2", "vt3", "vt9",
    ];
    let headset_hints = [
        "headset", "headphone", "fone", "earbud", "pods", "audio", "hyperx", "cloud",
        "redragon", "zeus", "havit", "fuxi", "blackshark", "barracuda", "kraken", "nari",
        "arctis", "nova", "virtuoso", "void", "hs70", "hs80", "g733", "g533", "g535", "g935",
        "g435", "jbl", "sony", "wh-", "wf-", "edifier", "anker", "soundcore", "qcy", "kz",
    ];
    let controller_hints = [
        "xbox", "dualsense", "dualshock", "wireless controller", "gamepad", "pro controller",
        "joy-con", "8bitdo", "gamesir", "flydigi", "machenike", "gulikit", "controle",
    ];

    let mut bt_mouse: Option<MouseBatteryInfo> = None;
    let mut bt_headset: Option<MouseBatteryInfo> = None;
    let mut bt_controller: Option<MouseBatteryInfo> = None;

    for slice in buf.split(|&c| c == 0) {
        if slice.is_empty() {
            continue;
        }
        let dev_id_str = String::from_utf16_lossy(slice);
        let id_up = dev_id_str.to_uppercase();
        if !id_up.starts_with("BTH") && !id_up.starts_with("HID") {
            continue;
        }

        let mut wide_id = slice.to_vec();
        wide_id.push(0);

        let mut dev_inst: u32 = 0;
        if unsafe { CM_Locate_DevNodeW(&mut dev_inst, wide_id.as_ptr(), CM_LOCATE_DEVNODE_NORMAL) }
            != 0
        {
            continue;
        }

        let mut prop_type: u32 = 0;
        let mut batt_val: u8 = 0;
        let mut batt_size: u32 = 1;
        let got_batt = unsafe {
            CM_Get_DevNode_PropertyW(
                dev_inst,
                &DEVPKEY_BATTERY_LEVEL,
                &mut prop_type,
                &mut batt_val,
                &mut batt_size,
                0,
            )
        };
        if got_batt != 0 || batt_val == 0 || batt_val > 100 {
            continue;
        }

        let mut name_buf = [0u8; 512];
        let mut name_size: u32 = name_buf.len() as u32;
        let mut name_type: u32 = 0;
        let dev_name = if unsafe {
            CM_Get_DevNode_PropertyW(
                dev_inst,
                &DEVPKEY_NAME,
                &mut name_type,
                name_buf.as_mut_ptr(),
                &mut name_size,
                0,
            )
        } == 0
            && name_size >= 2
        {
            let u16s: Vec<u16> = name_buf[..name_size as usize]
                .chunks_exact(2)
                .map(|c| u16::from_le_bytes([c[0], c[1]]))
                .take_while(|&w| w != 0)
                .collect();
            String::from_utf16_lossy(&u16s).trim().to_string()
        } else {
            "Dispositivo Bluetooth".to_string()
        };

        let low = dev_name.to_lowercase();
        let brand = if low.contains("xbox") {
            "Xbox"
        } else if low.contains("dualsense") || low.contains("dualshock") || low.contains("wireless controller") {
            "PlayStation"
        } else if low.contains("pro controller") || low.contains("joy-con") {
            "Nintendo"
        } else if low.contains("8bitdo") {
            "8BitDo"
        } else if low.contains("gamesir") {
            "GameSir"
        } else if low.contains("rapoo") {
            "Rapoo"
        } else if low.contains("hyperx") || low.contains("cloud") {
            "HyperX"
        } else if low.contains("logitech") || low.contains("g pro") || low.contains("g733") || low.contains("g435") {
            "Logitech"
        } else if low.contains("redragon") || low.contains("zeus") {
            "Redragon"
        } else if low.contains("havit") || low.contains("fuxi") {
            "Havit"
        } else if low.contains("attack") || low.contains("shark") {
            "Attack Shark"
        } else if low.contains("razer") || low.contains("blackshark") || low.contains("barracuda") {
            "Razer"
        } else if low.contains("corsair") {
            "Corsair"
        } else if low.contains("steelseries") || low.contains("arctis") {
            "SteelSeries"
        } else {
            "Bluetooth"
        };

        let info = MouseBatteryInfo {
            device_name: dev_name,
            brand: brand.into(),
            percent: batt_val,
            charging: false,
            connected: true,
            connection: "Bluetooth".into(),
        };

        if bt_controller.is_none() && controller_hints.iter().any(|h| low.contains(h)) {
            bt_controller = Some(info);
        } else if bt_headset.is_none() && headset_hints.iter().any(|h| low.contains(h)) {
            bt_headset = Some(info);
        } else if bt_mouse.is_none() && mouse_hints.iter().any(|h| low.contains(h)) {
            bt_mouse = Some(info);
        }
    }

    (bt_mouse, bt_headset, bt_controller)
}

/// Scans connected wireless mice, headsets, and game controllers (PS5 / PS4 / Xbox / BT).
pub fn get_peripheral_batteries() -> PeripheralBatteries {
    let target_vids: &[u16] = &[
        0x24AE, // Rapoo
        0x046D, // Logitech
        0x1D57, 0x3554, 0x373B, 0x25A7, // Attack Shark / Compx / VGN / Ajazz
        0x03F0, 0x0951, // HyperX (HP / Kingston)
        0x1B1C, // Corsair
        0x1038, // SteelSeries
        0x1532, // Razer
        0x054C, // Sony PlayStation (DualSense PS5 / DualShock 4 PS4)
    ];
    let endpoints = enumerate_hid_endpoints(target_vids);

    let has_mouse_dongle = endpoints
        .iter()
        .any(|e| matches!(e.vid, 0x24AE | 0x046D | 0x1D57 | 0x3554 | 0x373B | 0x25A7));

    let mut live_mouse = probe_rapoo_battery(&endpoints)
        .or_else(|| probe_logitech_battery(&endpoints))
        .or_else(|| probe_compx_attack_shark_battery(&endpoints));

    let mut live_headset = probe_hyperx_headset(&endpoints)
        .or_else(|| probe_logitech_headset(&endpoints))
        .or_else(|| probe_corsair_headset(&endpoints))
        .or_else(|| probe_steelseries_headset(&endpoints));

    // PlayStation HID (exact %) -> Xbox XInput (<1ms)
    let ps_ctrl = probe_playstation_controller(&endpoints);
    let xbox_xinput = if ps_ctrl.is_none() {
        probe_xbox_xinput_battery()
    } else {
        None
    };

    // Only run Windows PnP Bluetooth scan if any slot needs BT info (e.g. exact % for Xbox BLE or BT mouse/headset/controller)
    let need_bt_scan = live_mouse.is_none()
        || live_headset.is_none()
        || ps_ctrl.is_none();

    let mut live_controller = ps_ctrl;
    if need_bt_scan {
        let (bt_mouse, bt_headset, bt_controller) = probe_pnp_bluetooth_batteries();
        if live_mouse.is_none() {
            live_mouse = bt_mouse;
        }
        if live_headset.is_none() {
            live_headset = bt_headset;
        }
        if live_controller.is_none() {
            // Prefer Bluetooth exact % over XInput coarse buckets (5/25/65/100) when both exist
            live_controller = bt_controller.or(xbox_xinput);
        }
    } else if live_controller.is_none() {
        live_controller = xbox_xinput;
    }

    let mut out = PeripheralBatteries {
        mouse: live_mouse,
        headset: live_headset,
        controller: live_controller,
    };

    if let Ok(mut cache) = last_batteries_cache().lock() {
        if out.mouse.is_some() {
            cache.mouse = out.mouse.clone();
            cache.mouse_missed_polls = 0;
        } else if has_mouse_dongle {
            cache.mouse_missed_polls = cache.mouse_missed_polls.saturating_add(1);
            if let Some(prev) = &cache.mouse {
                if cache.mouse_missed_polls < 2 {
                    out.mouse = Some(prev.clone());
                } else {
                    out.mouse = Some(MouseBatteryInfo {
                        device_name: prev.device_name.clone(),
                        brand: prev.brand.clone(),
                        percent: 0,
                        charging: false,
                        connected: false,
                        connection: prev.connection.clone(),
                    });
                }
            }
        } else {
            cache.mouse = None;
            cache.mouse_missed_polls = 0;
        }

        if out.headset.is_some() {
            cache.headset = out.headset.clone();
        } else {
            cache.headset = None;
        }
    }

    out
}

pub fn get_mouse_battery() -> Option<MouseBatteryInfo> {
    get_peripheral_batteries().mouse
}
