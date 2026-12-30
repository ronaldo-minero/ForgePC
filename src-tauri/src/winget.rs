//! winget: status e reparo do "Instalador de Aplicativo", usados pelo preflight do assistente Pós-Formatação.

use crate::models::{TaskResult, WingetStatus};
use crate::system_ops::{emit_log, run_streaming_command_detailed};
use std::os::windows::process::CommandExt;
use std::process::Command;
use tauri::AppHandle;

const CREATE_NO_WINDOW: u32 = 0x08000000;
const SOURCE: &str = "winget";

pub fn winget_status() -> WingetStatus {
    match Command::new("winget")
        .args(["--version"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        Ok(out) if out.status.success() => {
            let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
            WingetStatus {
                available: true,
                version: if v.is_empty() { None } else { Some(v.clone()) },
                message: format!("winget {} disponível", v),
            }
        }
        Ok(out) => WingetStatus {
            available: false,
            version: None,
            message: format!(
                "winget respondeu com erro (código {})",
                out.status.code().unwrap_or(-1)
            ),
        },
        Err(_) => WingetStatus {
            available: false,
            version: None,
            message: "winget não encontrado (Instalador de Aplicativo ainda não registrado)".into(),
        },
    }
}

/// Registra de novo o "Instalador de Aplicativo" (winget). Se não resolver, abre a página dele na Store.
pub fn repair_winget(app: &AppHandle) -> TaskResult {
    let before = winget_status();
    if before.available {
        return TaskResult { ok: true, message: before.message, detail: before.version };
    }
    emit_log(app, "info", SOURCE, "Registrando o Instalador de Aplicativo (winget)...");
    let _ = run_streaming_command_detailed(
        app,
        SOURCE,
        "powershell",
        &[
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Add-AppxPackage -RegisterByFamilyName -MainPackage Microsoft.DesktopAppInstaller_8wekyb3d8bbwe -ErrorAction Stop",
        ],
    );
    let after = winget_status();
    if after.available {
        let _ = Command::new("winget")
            .args(["source", "update", "--disable-interactivity"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        emit_log(app, "success", SOURCE, &after.message);
        return TaskResult { ok: true, message: format!("winget reparado: {}", after.message), detail: after.version };
    }
    let _ = Command::new("cmd")
        .args(["/C", "start", "", "ms-windows-store://pdp/?productid=9NBLGGH4NNS1"])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
    let msg = "Não foi possível registrar o winget automaticamente. Abri a Microsoft Store no \"Instalador de Aplicativo\": clique em Atualizar/Obter, rode o Windows Update e tente de novo.".to_string();
    emit_log(app, "warn", SOURCE, &msg);
    TaskResult { ok: false, message: msg, detail: None }
}

