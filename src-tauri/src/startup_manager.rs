use crate::models::{StartupItem, TaskResult};
use crate::system_ops::emit_log;
use serde_json::Value;
use std::os::windows::process::CommandExt;
use std::process::Command;
use tauri::AppHandle;

const CREATE_NO_WINDOW: u32 = 0x08000000;

fn run_ps(script: &str) -> Result<String, String> {
    let wrapped = format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $ProgressPreference = 'SilentlyContinue'; {}",
        script
    );
    let output = Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            &wrapped,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Falha ao executar PowerShell: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if !stderr.is_empty() {
            return Err(stderr);
        }
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

pub fn list_startup_items() -> Result<Vec<StartupItem>, String> {
    let script = r#"
$items = @()

function Get-ApprovedState($approvedPath, $name) {
    try {
        $prop = Get-ItemProperty -Path $approvedPath -Name $name -ErrorAction SilentlyContinue
        if ($null -ne $prop) {
            $bytes = $prop.$name
            if ($bytes -is [byte[]] -and $bytes.Length -ge 1) {
                # Windows Task Manager convention: even first byte (0x02/0x06) = Enabled, odd (0x03/0x07) = Disabled
                return (($bytes[0] % 2) -eq 0)
            }
        }
    } catch {}
    return $true
}

$sources = @(
    @{ scope = 'HKCU_RUN'; run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'; approved = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run'; label = 'Usuário' },
    @{ scope = 'HKLM_RUN'; run = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run'; approved = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run'; label = 'Sistema' },
    @{ scope = 'HKLM_RUN32'; run = 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'; approved = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run32'; label = 'Sistema (32-bit)' }
)

foreach ($src in $sources) {
    if (Test-Path $src.run) {
        $reg = Get-Item -Path $src.run -ErrorAction SilentlyContinue
        if ($reg) {
            foreach ($propName in $reg.GetValueNames()) {
                if ([string]::IsNullOrWhiteSpace($propName)) { continue }
                $cmd = [string]$reg.GetValue($propName)
                $enabled = Get-ApprovedState $src.approved $propName
                $isSystem = ($propName -match 'SecurityHealth|RtkAud|Vanguard|Realtek|WindowsDefender')
                $items += @{
                    id = "$($src.scope)::$propName"
                    name = $propName.Trim()
                    rawName = $propName
                    command = $cmd
                    scope = $src.scope
                    scopeLabel = $src.label
                    enabled = $enabled
                    isSystem = $isSystem
                }
            }
        }
    }
}

$startupDir = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup"
$approvedFolder = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder'
if (Test-Path $startupDir) {
    Get-ChildItem -Path $startupDir -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne 'desktop.ini' } | ForEach-Object {
        $enabled = Get-ApprovedState $approvedFolder $_.Name
        $items += @{
            id = "FOLDER::$($_.Name)"
            name = $_.BaseName
            rawName = $_.Name
            command = $_.FullName
            scope = 'FOLDER'
            scopeLabel = 'Pasta Startup'
            enabled = $enabled
            isSystem = $false
        }
    }
}

ConvertTo-Json -InputObject @($items) -Depth 4 -Compress
"#;

    let raw = run_ps(script)?;
    if raw.is_empty() || raw == "null" {
        return Ok(Vec::new());
    }

    let val: Value = serde_json::from_str(&raw)
        .map_err(|e| format!("Erro ao interpretar lista de inicialização: {}", e))?;

    let mut out = Vec::new();
    if let Some(arr) = val.as_array() {
        for item in arr {
            out.push(StartupItem {
                id: item["id"].as_str().unwrap_or("").to_string(),
                name: item["name"].as_str().unwrap_or("").to_string(),
                raw_name: item["rawName"].as_str().unwrap_or("").to_string(),
                command: item["command"].as_str().unwrap_or("").to_string(),
                scope: item["scope"].as_str().unwrap_or("HKCU_RUN").to_string(),
                scope_label: item["scopeLabel"].as_str().unwrap_or("Usuário").to_string(),
                enabled: item["enabled"].as_bool().unwrap_or(true),
                is_system: item["isSystem"].as_bool().unwrap_or(false),
            });
        }
    }

    out.sort_by(|a, b| {
        b.enabled
            .cmp(&a.enabled)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(out)
}

pub fn toggle_startup_item(
    app: &AppHandle,
    scope: &str,
    raw_name: &str,
    enable: bool,
) -> TaskResult {
    let source = "Inicialização";
    let approved_path = match scope {
        "HKCU_RUN" => r"HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run",
        "HKLM_RUN" => r"HKLM:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run",
        "HKLM_RUN32" => r"HKLM:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run32",
        "FOLDER" => r"HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder",
        _ => {
            return TaskResult {
                ok: false,
                message: format!("Escopo desconhecido: {}", scope),
                detail: None,
            }
        }
    };

    let escaped_name = raw_name.replace('\'', "''");
    let first_byte = if enable { 2 } else { 3 };

    let script = format!(
        r#"
$path = '{approved_path}'
$name = '{escaped_name}'
if (-not (Test-Path $path)) {{ New-Item -Path $path -Force | Out-Null }}
$bytes = [byte[]]@({first_byte}, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
if ({first_byte} -eq 3) {{
    $ft = [BitConverter]::GetBytes([DateTime]::UtcNow.ToFileTimeUtc())
    for ($i = 0; $i -lt 8; $i++) {{ $bytes[4 + $i] = $ft[$i] }}
}}
Set-ItemProperty -Path $path -Name $name -Value $bytes -Type Binary -Force
Write-Output 'OK'
"#
    );

    match run_ps(&script) {
        Ok(_) => {
            let state_txt = if enable { "ativado" } else { "desativado" };
            let msg = format!("'{}' {} na inicialização do Windows.", raw_name.trim(), state_txt);
            emit_log(app, "success", source, &msg);
            TaskResult {
                ok: true,
                message: msg,
                detail: None,
            }
        }
        Err(e) => {
            let msg = format!(
                "Falha ao alterar '{}': {} (itens de Sistema exigem Admin).",
                raw_name.trim(),
                e
            );
            emit_log(app, "error", source, &msg);
            TaskResult {
                ok: false,
                message: msg,
                detail: None,
            }
        }
    }
}
