//! Notificações nativas do Windows (Toast WinRT) sem dependências externas.
//!
//! Registra o AUMID `com.forgepc.hub` em `HKCU\SOFTWARE\Classes\AppUserModelId`
//! (não requer privilégios de Administrador) e dispara Toast Notifications nativas
//! via WinRT em processo PowerShell oculto (`CREATE_NO_WINDOW`).

use crate::models::TaskResult;
use crate::system_ops::{emit_log, get_portable_paths};
use std::ffi::c_void;
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Once;
use tauri::AppHandle;

const CREATE_NO_WINDOW: u32 = 0x08000000;
const HKEY_CURRENT_USER: isize = 0x80000001u32 as isize;
const KEY_SET_VALUE: u32 = 0x0002;
const REG_SZ: u32 = 1;

pub const FORGEPC_AUMID: &str = "com.forgepc.hub";

const APP_ICON_PNG: &[u8] = include_bytes!("../icons/128x128.png");
static AUMID_INIT: Once = Once::new();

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

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn set_reg_sz(hkey: isize, name: &str, value: &str) {
    let w_name = to_wide(name);
    let w_val = to_wide(value);
    unsafe {
        let _ = RegSetValueExW(
            hkey,
            w_name.as_ptr(),
            0,
            REG_SZ,
            w_val.as_ptr() as *const u8,
            (w_val.len() * 2) as u32,
        );
    }
}

/// Garante o ícone PNG em `ForgePC_Data/forgepc-notify.png` para o banner da notificação.
fn ensure_notification_icon() -> Option<PathBuf> {
    let paths = get_portable_paths().ok()?;
    let icon_path = PathBuf::from(&paths.data_dir).join("forgepc-notify.png");
    let needs_write = match fs::metadata(&icon_path) {
        Ok(meta) => meta.len() != APP_ICON_PNG.len() as u64,
        Err(_) => true,
    };
    if needs_write {
        let _ = fs::write(&icon_path, APP_ICON_PNG);
    }
    icon_path.exists().then_some(icon_path)
}

/// Registra `HKCU\SOFTWARE\Classes\AppUserModelId\com.forgepc.hub` para que
/// notificações do Windows exibam nome "ForgePC" e ícone mesmo em modo portátil.
pub fn ensure_aumid_registered() {
    AUMID_INIT.call_once(|| {
        let subkey = to_wide(&format!(r"Software\Classes\AppUserModelId\{}", FORGEPC_AUMID));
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

        set_reg_sz(hkey, "DisplayName", "ForgePC");
        set_reg_sz(hkey, "IconBackgroundColor", "FF050505");
        if let Some(icon) = ensure_notification_icon() {
            set_reg_sz(hkey, "IconUri", &icon.to_string_lossy());
        }

        unsafe {
            let _ = RegCloseKey(hkey);
        }
    });
}

fn escape_xml(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            // Remove caracteres de controle inválidos em XML 1.0
            c if (c as u32) < 0x20 && c != '\t' && c != '\n' && c != '\r' => {}
            c => out.push(c),
        }
    }
    out
}

pub fn build_toast_xml(title: &str, body: &str, silent: bool) -> String {
    let title_esc = escape_xml(title);
    let body_esc = escape_xml(body);
    let audio_node = if silent {
        r#"<audio silent="true"/>"#
    } else {
        r#"<audio src="ms-winsoundevent:Notification.Default"/>"#
    };

    format!(
        r#"<toast duration="short"><visual><binding template="ToastGeneric"><text>{}</text><text>{}</text></binding></visual>{}</toast>"#,
        title_esc, body_esc, audio_node
    )
}

/// Exibe uma notificação nativa do Windows (Action Center / Toast Banner).
pub fn send_windows_notification(
    app: &AppHandle,
    title: &str,
    body: &str,
    silent: bool,
    tag: Option<&str>,
) -> TaskResult {
    ensure_aumid_registered();

    let xml = build_toast_xml(title, body, silent);
    let ps_script = r#"
$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml($env:FORGEPC_TOAST_XML)
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
if ($env:FORGEPC_TOAST_TAG) { $toast.Tag = $env:FORGEPC_TOAST_TAG }
if ($env:FORGEPC_TOAST_GROUP) { $toast.Group = $env:FORGEPC_TOAST_GROUP }
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($env:FORGEPC_TOAST_AUMID).Show($toast)
"#;

    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        ps_script,
    ])
    .env("FORGEPC_TOAST_XML", &xml)
    .env("FORGEPC_TOAST_AUMID", FORGEPC_AUMID)
    .env("FORGEPC_TOAST_GROUP", "battery")
    .env("FORGEPC_TOAST_TAG", tag.unwrap_or(""))
    .creation_flags(CREATE_NO_WINDOW);

    match cmd.output() {
        Ok(out) if out.status.success() => {
            emit_log(app, "info", "Notificação", format!("Windows: {}", title));
            TaskResult {
                ok: true,
                message: "Notificação enviada para o Windows.".to_string(),
                detail: None,
            }
        }
        Ok(out) => {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let msg = if err.is_empty() {
                "Não foi possível exibir a notificação do Windows.".to_string()
            } else {
                format!("Falha ao enviar notificação do Windows: {}", err)
            };
            emit_log(app, "warn", "Notificação", &msg);
            TaskResult {
                ok: false,
                message: msg,
                detail: None,
            }
        }
        Err(e) => {
            let msg = format!("Erro ao acionar notificação do Windows: {}", e);
            emit_log(app, "warn", "Notificação", &msg);
            TaskResult {
                ok: false,
                message: msg,
                detail: None,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_xml_special_chars() {
        assert_eq!(
            escape_xml(r#"Mouse <Pro> & "X" '1'"#),
            "Mouse &lt;Pro&gt; &amp; &quot;X&quot; &apos;1&apos;"
        );
    }

    #[test]
    fn builds_toast_xml_with_and_without_sound() {
        let loud = build_toast_xml("Bateria baixa", "Rapoo VT2 em 15%", false);
        assert!(loud.contains("<text>Bateria baixa</text>"));
        assert!(loud.contains("<text>Rapoo VT2 em 15%</text>"));
        assert!(loud.contains("ms-winsoundevent:Notification.Default"));

        let silent = build_toast_xml("Bateria baixa", "Headset 10%", true);
        assert!(silent.contains(r#"<audio silent="true"/>"#));
    }
}
