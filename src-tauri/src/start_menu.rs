use std::ffi::c_void;
use std::path::Path;

#[repr(C)]
#[derive(Clone, Copy)]
struct Guid {
    data1: u32,
    data2: u16,
    data3: u16,
    data4: [u8; 8],
}

// CLSID_ShellLink = {00021401-0000-0000-C000-000000000046}
const CLSID_SHELL_LINK: Guid = Guid {
    data1: 0x00021401,
    data2: 0x0000,
    data3: 0x0000,
    data4: [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
};

// IID_IShellLinkW = {000214F9-0000-0000-C000-000000000046}
const IID_ISHELL_LINK_W: Guid = Guid {
    data1: 0x000214F9,
    data2: 0x0000,
    data3: 0x0000,
    data4: [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
};

// IID_IPersistFile = {0000010B-0000-0000-C000-000000000046}
const IID_IPERSIST_FILE: Guid = Guid {
    data1: 0x0000010B,
    data2: 0x0000,
    data3: 0x0000,
    data4: [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
};

const CLSCTX_INPROC_SERVER: u32 = 1;
const COINIT_APARTMENTTHREADED: u32 = 0x2;
const HKEY_CURRENT_USER: isize = 0x80000001u32 as isize;
const KEY_SET_VALUE: u32 = 0x0002;
const REG_SZ: u32 = 1;

#[link(name = "ole32")]
extern "system" {
    fn CoInitializeEx(pv_reserved: *mut c_void, dw_co_init: u32) -> i32;
    fn CoUninitialize();
    fn CoCreateInstance(
        rclsid: *const Guid,
        p_unk_outer: *mut c_void,
        dw_cls_context: u32,
        riid: *const Guid,
        ppv: *mut *mut c_void,
    ) -> i32;
}

#[link(name = "advapi32")]
extern "system" {
    fn RegCreateKeyExW(
        hkey: isize,
        lp_sub_key: *const u16,
        reserved: u32,
        lp_class: *const u16,
        dw_options: u32,
        sam_desired: u32,
        lp_security_attributes: *const c_void,
        phk_result: *mut isize,
        lpdw_disposition: *mut u32,
    ) -> i32;

    fn RegSetValueExW(
        hkey: isize,
        lp_value_name: *const u16,
        reserved: u32,
        dw_type: u32,
        lp_data: *const u8,
        cb_data: u32,
    ) -> i32;

    fn RegCloseKey(hkey: isize) -> i32;
}

#[link(name = "secur32")]
extern "system" {
    fn GetUserNameExW(name_format: i32, lp_name_buffer: *mut u16, n_size: *mut u32) -> u8;
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

unsafe fn vtable_fn(obj: *mut c_void, index: usize) -> *const c_void {
    let vtable = *(obj as *const *const *const c_void);
    *vtable.add(index)
}

/// Creates or updates a Windows Start Menu shortcut (.lnk) using pure Win32 COM
/// (zero child processes like powershell/cmd spawned on startup).
fn create_shortcut_com(
    lnk_path: &Path,
    target_exe: &Path,
    working_dir: &Path,
    description: &str,
) -> Result<(), String> {
    if let Some(parent) = lnk_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    unsafe {
        let hr_init = CoInitializeEx(std::ptr::null_mut(), COINIT_APARTMENTTHREADED);
        let did_init = hr_init == 0 || hr_init == 1; // S_OK or S_FALSE

        let result = (|| -> Result<(), String> {
            let mut shell_link: *mut c_void = std::ptr::null_mut();
            let hr = CoCreateInstance(
                &CLSID_SHELL_LINK,
                std::ptr::null_mut(),
                CLSCTX_INPROC_SERVER,
                &IID_ISHELL_LINK_W,
                &mut shell_link,
            );
            if hr < 0 || shell_link.is_null() {
                return Err(format!("CoCreateInstance(IShellLinkW) failed: 0x{:08X}", hr as u32));
            }

            type QueryInterfaceFn =
                unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> i32;
            type ReleaseFn = unsafe extern "system" fn(*mut c_void) -> u32;
            type SetStrFn = unsafe extern "system" fn(*mut c_void, *const u16) -> i32;
            type SetIconFn = unsafe extern "system" fn(*mut c_void, *const u16, i32) -> i32;
            type SaveFn = unsafe extern "system" fn(*mut c_void, *const u16, i32) -> i32;

            // IShellLinkW vtable indices:
            // 0: QueryInterface, 1: AddRef, 2: Release
            // 7: SetDescription, 9: SetWorkingDirectory, 17: SetIconLocation, 20: SetPath
            let set_desc: SetStrFn = std::mem::transmute(vtable_fn(shell_link, 7));
            let set_workdir: SetStrFn = std::mem::transmute(vtable_fn(shell_link, 9));
            let set_icon: SetIconFn = std::mem::transmute(vtable_fn(shell_link, 17));
            let set_path: SetStrFn = std::mem::transmute(vtable_fn(shell_link, 20));
            let query_if: QueryInterfaceFn = std::mem::transmute(vtable_fn(shell_link, 0));
            let release_sl: ReleaseFn = std::mem::transmute(vtable_fn(shell_link, 2));

            let w_target = to_wide(&target_exe.to_string_lossy());
            let w_workdir = to_wide(&working_dir.to_string_lossy());
            let w_desc = to_wide(description);

            let _ = set_path(shell_link, w_target.as_ptr());
            let _ = set_workdir(shell_link, w_workdir.as_ptr());
            let _ = set_desc(shell_link, w_desc.as_ptr());
            let _ = set_icon(shell_link, w_target.as_ptr(), 0);

            let mut persist_file: *mut c_void = std::ptr::null_mut();
            let hr_qi = query_if(shell_link, &IID_IPERSIST_FILE, &mut persist_file);
            if hr_qi < 0 || persist_file.is_null() {
                release_sl(shell_link);
                return Err(format!("QueryInterface(IPersistFile) failed: 0x{:08X}", hr_qi as u32));
            }

            // IPersistFile vtable indices: 2: Release, 6: Save
            let save_fn: SaveFn = std::mem::transmute(vtable_fn(persist_file, 6));
            let release_pf: ReleaseFn = std::mem::transmute(vtable_fn(persist_file, 2));

            let w_lnk = to_wide(&lnk_path.to_string_lossy());
            let hr_save = save_fn(persist_file, w_lnk.as_ptr(), 1);

            release_pf(persist_file);
            release_sl(shell_link);

            if hr_save < 0 {
                return Err(format!("IPersistFile::Save failed: 0x{:08X}", hr_save as u32));
            }
            Ok(())
        })();

        if did_init {
            CoUninitialize();
        }
        result
    }
}

/// Registers HKCU\Software\Microsoft\Windows\CurrentVersion\App Paths\ForgePC.exe
/// so users can also launch ForgePC via Win+R ("forgepc") and Windows Search.
fn register_app_path(exe_path: &Path, exe_dir: &Path) {
    let subkey = to_wide(r"Software\Microsoft\Windows\CurrentVersion\App Paths\ForgePC.exe");
    let mut hkey: isize = 0;
    let rc = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            0,
            std::ptr::null(),
            0,
            KEY_SET_VALUE,
            std::ptr::null(),
            &mut hkey,
            std::ptr::null_mut(),
        )
    };
    if rc != 0 || hkey == 0 {
        return;
    }

    let w_exe = to_wide(&exe_path.to_string_lossy());
    let w_dir = to_wide(&exe_dir.to_string_lossy());
    let w_path_name = to_wide("Path");

    unsafe {
        let _ = RegSetValueExW(
            hkey,
            std::ptr::null(),
            0,
            REG_SZ,
            w_exe.as_ptr() as *const u8,
            (w_exe.len() * 2) as u32,
        );
        let _ = RegSetValueExW(
            hkey,
            w_path_name.as_ptr(),
            0,
            REG_SZ,
            w_dir.as_ptr() as *const u8,
            (w_dir.len() * 2) as u32,
        );
        let _ = RegCloseKey(hkey);
    }
}

/// Ensures ForgePC appears in Windows Start Menu Search and Win+R App Paths.
/// Skips debug builds in target\debug so development runs don't overwrite the real shortcut.
pub fn ensure_windows_search_registration() {
    let Ok(exe_path) = std::env::current_exe() else {
        return;
    };
    let lower = exe_path.to_string_lossy().to_lowercase();
    if lower.contains(r"\target\debug\") {
        return;
    }
    let Some(exe_dir) = exe_path.parent() else {
        return;
    };

    if let Some(roaming) = dirs::config_dir() {
        let lnk_path = roaming
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs")
            .join("ForgePC.lnk");
        let _ = create_shortcut_com(
            &lnk_path,
            &exe_path,
            exe_dir,
            "ForgePC - Hub Portátil Pós-Formatação",
        );
    }

    register_app_path(&exe_path, exe_dir);
}

fn capitalize_word(word: &str) -> String {
    let mut chars = word.chars();
    match chars.next() {
        None => String::new(),
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
    }
}

/// Returns the user's Windows Display First Name (e.g. "Ronaldo") in <1ms via Win32 GetUserNameExW,
/// falling back to the USERNAME environment variable.
pub fn get_windows_display_first_name() -> String {
    let mut buf = [0u16; 256];
    let mut size: u32 = buf.len() as u32;
    // NameDisplay = 3
    let ok = unsafe { GetUserNameExW(3, buf.as_mut_ptr(), &mut size) };
    if ok != 0 && size > 1 {
        let len = (size as usize).saturating_sub(1).min(buf.len());
        let full = String::from_utf16_lossy(&buf[..len]).trim().to_string();
        if let Some(first) = full.split_whitespace().next() {
            if !first.is_empty() {
                return capitalize_word(first);
            }
        }
    }

    if let Ok(env_user) = std::env::var("USERNAME") {
        let trimmed = env_user.trim();
        if !trimmed.is_empty() {
            return capitalize_word(trimmed);
        }
    }

    "Usuário".to_string()
}
