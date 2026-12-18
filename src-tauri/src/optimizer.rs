//! Modos rápidos de 1 clique (Destravar, Modo Jogo, Limpeza profunda) e lista de processos pesados.
//!
//! Cada modo devolve a lista de passos executados com o resultado real de cada um, para a
//! interface mostrar exatamente o que mudou (nada de "otimizado!" genérico).

use crate::models::{HeavyProcess, QuickModeResult, QuickStep};
use crate::perf_monitor::{dir_size_and_clean, optimize_ram_core};
use crate::system_ops::emit_log;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use tauri::AppHandle;

const CREATE_NO_WINDOW: u32 = 0x08000000;

/// Processos que nunca podem ser encerrados pela lista (sistema, shell e o próprio app).
const PROTECTED: &[&str] = &[
    "system", "registry", "smss", "csrss", "wininit", "winlogon", "services", "lsass", "lsaiso",
    "svchost", "dwm", "explorer", "fontdrvhost", "memcompression", "memory compression", "sihost",
    "taskhostw", "ctfmon", "runtimebroker", "searchhost", "startmenuexperiencehost",
    "shellexperiencehost", "textinputhost", "securityhealthservice", "securityhealthsystray",
    "msmpeng", "nissrv", "audiodg", "wudfhost", "spoolsv", "conhost", "forgepc", "idle",
    "vgc", "vgtray", "easyanticheat", "easyanticheat_eos", "beservice", "faceit",
];

fn step(label: &str, status: &str, detail: impl Into<String>) -> QuickStep {
    QuickStep {
        label: label.to_string(),
        status: status.to_string(),
        detail: detail.into(),
    }
}

fn run_ps(script: &str) -> (bool, String) {
    let full = format!(
        "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; {}",
        script
    );
    match Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &full])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        Ok(o) => (
            o.status.success(),
            String::from_utf8_lossy(&o.stdout).trim().to_string(),
        ),
        Err(e) => (false, e.to_string()),
    }
}

fn flush_dns() -> QuickStep {
    let ok = Command::new("ipconfig")
        .arg("/flushdns")
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);
    if ok {
        step(
            "Renovar cache de DNS",
            "ok",
            "Cache de DNS limpo: sites e jogos online voltam a resolver endereços do zero.",
        )
    } else {
        step("Renovar cache de DNS", "warn", "Não foi possível limpar o cache de DNS.")
    }
}

fn set_power_plan(high_performance: bool) -> QuickStep {
    let label = if high_performance { "Plano de energia: Alto Desempenho" } else { "Plano de energia: Equilibrado" };
    let script = if high_performance {
        r#"
$hp = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'
powercfg -setactive $hp 2>$null
if ($LASTEXITCODE -ne 0) {
  $o = powercfg -duplicatescheme e9a42b02-d5df-448d-aa00-03f14749eb61 2>$null | Out-String
  if ($o -match '([0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})') { powercfg -setactive $Matches[1] }
  else { throw 'indisponível' }
}
$LASTEXITCODE = 0
(powercfg /getactivescheme | Out-String).Trim()
"#
    } else {
        "powercfg -setactive 381b4222-f694-41f0-9685-ff5bb260df2e; if ($LASTEXITCODE -ne 0) { throw 'falhou' }; (powercfg /getactivescheme | Out-String).Trim()"
    };
    let (ok, out) = run_ps(script);
    if ok {
        step(label, "ok", format!("Ativo agora: {}", out.split('(').nth(1).map(|s| s.trim_end_matches(')').trim()).unwrap_or("plano atualizado")))
    } else {
        step(label, "warn", "Este PC não aceitou a troca de plano de energia.")
    }
}

fn ram_step(app: &AppHandle, empty_working_sets: bool, res_out: &mut Option<(f64, f64, f64)>) -> QuickStep {
    let res = optimize_ram_core(app, false, empty_working_sets);
    *res_out = Some((res.before_percent, res.after_percent, res.freed_mb));
    let partial = res.message.starts_with("Limpeza parcial");
    let label = if empty_working_sets {
        "Liberar memória RAM (Working Sets + Standby List)"
    } else {
        "Liberar cache de RAM (Standby List)"
    };
    if partial {
        step(
            label,
            "warn",
            "Precisa do ForgePC como Administrador para liberar a RAM. Reinicie como Admin e repita.",
        )
    } else {
        step(
            label,
            "ok",
            format!(
                "RAM em uso: {:.1}% → {:.1}% ({:.0} MB devolvidos ao sistema).",
                res.before_percent, res.after_percent, res.freed_mb
            ),
        )
    }
}

struct CleanTarget {
    label: &'static str,
    path: PathBuf,
}

fn mb(bytes: u64) -> f64 {
    ((bytes as f64 / 1_048_576.0) * 10.0).round() / 10.0
}

fn clean_targets(targets: Vec<CleanTarget>, steps: &mut Vec<QuickStep>) -> u64 {
    let mut total = 0u64;
    for t in targets {
        let (bytes, count) = dir_size_and_clean(&t.path);
        total += bytes;
        if bytes > 0 || count > 0 {
            steps.push(step(t.label, "ok", format!("{:.1} MB liberados ({} itens).", mb(bytes), count)));
        } else {
            steps.push(step(t.label, "skip", "Nada para limpar."));
        }
    }
    total
}

fn base_junk_targets() -> Vec<CleanTarget> {
    let win = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    let mut v = vec![
        CleanTarget { label: "Arquivos temporários do usuário (%TEMP%)", path: std::env::temp_dir() },
        CleanTarget { label: "Windows\\Temp", path: PathBuf::from(format!("{}\\Temp", win)) },
        CleanTarget {
            label: "Cache de downloads do Windows Update",
            path: PathBuf::from(format!("{}\\SoftwareDistribution\\Download", win)),
        },
    ];
    if let Some(local) = dirs::data_local_dir() {
        v.push(CleanTarget { label: "Relatórios de falhas (CrashDumps)", path: local.join("CrashDumps") });
        v.push(CleanTarget {
            label: "Relatórios de erro do Windows (WER)",
            path: local.join("Microsoft").join("Windows").join("WER"),
        });
    }
    v
}

fn deep_junk_targets() -> Vec<CleanTarget> {
    let win = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    let mut v = base_junk_targets();
    v.push(CleanTarget {
        label: "Cache de Otimização de Entrega do Windows",
        path: PathBuf::from(format!(
            "{}\\ServiceProfiles\\NetworkService\\AppData\\Local\\Microsoft\\Windows\\DeliveryOptimization\\Cache",
            win
        )),
    });
    if let Some(local) = dirs::data_local_dir() {
        for (label, rel) in [
            ("Cache do Google Chrome", "Google\\Chrome\\User Data\\Default"),
            ("Cache do Microsoft Edge", "Microsoft\\Edge\\User Data\\Default"),
            ("Cache do Brave", "BraveSoftware\\Brave-Browser\\User Data\\Default"),
        ] {
            let base = local.join(rel);
            // Só cache: nunca histórico, senhas, cookies ou extensões.
            v.push(CleanTarget { label, path: base.join("Cache") });
            v.push(CleanTarget { label, path: base.join("Code Cache") });
            v.push(CleanTarget { label, path: base.join("GPUCache") });
        }
        v.push(CleanTarget { label: "Cache de shaders do DirectX", path: local.join("D3DSCache") });
        v.push(CleanTarget { label: "Cache de shaders NVIDIA (DX)", path: local.join("NVIDIA").join("DXCache") });
        v.push(CleanTarget { label: "Cache de shaders NVIDIA (GL)", path: local.join("NVIDIA").join("GLCache") });
        v.push(CleanTarget { label: "Cache de shaders AMD", path: local.join("AMD").join("DxCache") });
    }
    v
}

/// Junta as linhas repetidas (ex.: 3 pastas de cache do mesmo navegador) em um passo só.
fn merge_steps(steps: Vec<QuickStep>) -> Vec<QuickStep> {
    let mut out: Vec<QuickStep> = Vec::new();
    for s in steps {
        if let Some(prev) = out.iter_mut().find(|p| p.label == s.label) {
            if s.status == "ok" {
                if prev.status == "ok" {
                    prev.detail = format!("{} + {}", prev.detail.trim_end_matches('.'), s.detail);
                } else {
                    *prev = s;
                }
            }
        } else {
            out.push(s);
        }
    }
    out
}

fn hung_apps_step() -> QuickStep {
    let (ok, out) = run_ps(
        "Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and -not $_.Responding } | Select-Object -ExpandProperty ProcessName -Unique",
    );
    let names: Vec<&str> = out.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
    if !ok {
        step("Verificar apps travados", "skip", "Não foi possível verificar.")
    } else if names.is_empty() {
        step("Verificar apps travados", "ok", "Nenhum app travado (todos respondendo).")
    } else {
        step(
            "Verificar apps travados",
            "warn",
            format!("Não respondem: {}. Encerre-os na lista de processos abaixo.", names.join(", ")),
        )
    }
}

pub fn run_quick_mode(app: &AppHandle, mode: &str) -> QuickModeResult {
    let source = format!("Modo rápido · {}", mode);
    let mut steps: Vec<QuickStep> = Vec::new();
    let mut ram: Option<(f64, f64, f64)> = None;
    let mut disk_bytes = 0u64;

    let title = match mode {
        "unfreeze" => {
            steps.push(ram_step(app, true, &mut ram));
            let mut clean_steps = Vec::new();
            disk_bytes = clean_targets(base_junk_targets(), &mut clean_steps);
            steps.extend(merge_steps(clean_steps));
            steps.push(flush_dns());
            steps.push(hung_apps_step());
            "Destravar PC"
        }
        "game" => {
            steps.push(set_power_plan(true));
            steps.push(ram_step(app, false, &mut ram));
            steps.push(flush_dns());
            let (ok, _) = run_ps(
                "New-Item -Path 'HKCU:\\Software\\Microsoft\\GameBar' -Force | Out-Null; New-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\GameBar' -Name AutoGameModeEnabled -Value 1 -PropertyType DWord -Force | Out-Null",
            );
            steps.push(if ok {
                step("Modo de Jogo do Windows", "ok", "Ligado: o Windows evita Windows Update e drivers em segundo plano durante o jogo.")
            } else {
                step("Modo de Jogo do Windows", "warn", "Não foi possível ligar.")
            });
            "Modo Jogo"
        }
        "game-off" => {
            steps.push(set_power_plan(false));
            "Sair do Modo Jogo"
        }
        "clean" => {
            let mut clean_steps = Vec::new();
            disk_bytes = clean_targets(deep_junk_targets(), &mut clean_steps);
            steps.extend(merge_steps(clean_steps));
            "Limpeza profunda"
        }
        other => {
            return QuickModeResult {
                ok: false,
                mode: other.to_string(),
                title: other.to_string(),
                steps,
                ram_before_percent: None,
                ram_after_percent: None,
                ram_freed_mb: 0.0,
                disk_freed_mb: 0.0,
                message: format!("Modo desconhecido: {}", other),
            }
        }
    };

    let warns = steps.iter().filter(|s| s.status == "warn").count();
    let disk_mb = mb(disk_bytes);
    let mut parts: Vec<String> = Vec::new();
    if let Some((b, a, f)) = ram {
        if warns == 0 || f > 0.0 {
            parts.push(format!("RAM {:.1}% → {:.1}%", b, a));
        }
    }
    if disk_mb > 0.0 {
        parts.push(format!("{:.1} MB de disco liberados", disk_mb));
    }
    let message = if parts.is_empty() {
        format!("{} concluído.", title)
    } else {
        format!("{} concluído: {}.", title, parts.join(" · "))
    };
    emit_log(app, if warns == 0 { "success" } else { "warn" }, &source, &message);

    QuickModeResult {
        ok: true,
        mode: mode.to_string(),
        title: title.to_string(),
        steps,
        ram_before_percent: ram.map(|r| r.0),
        ram_after_percent: ram.map(|r| r.1),
        ram_freed_mb: ram.map(|r| r.2).unwrap_or(0.0),
        disk_freed_mb: disk_mb,
        message,
    }
}

// ───────────── Processos pesados ─────────────

pub fn list_heavy_processes() -> Vec<HeavyProcess> {
    // Uma única consulta WMI com os contadores do Windows; agrupa "chrome#1, chrome#2..." por nome.
    let script = r#"
$cores = [Environment]::ProcessorCount
$hung = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and -not $_.Responding } | ForEach-Object { $_.ProcessName.ToLower() })
$rows = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -ne '_Total' -and $_.Name -ne 'Idle' } |
  ForEach-Object { [pscustomobject]@{ n = ($_.Name -replace '#\d+$', ''); mem = [double]$_.WorkingSetPrivate; cpu = [double]$_.PercentProcessorTime } } |
  Group-Object n | ForEach-Object {
    $name = $_.Name
    [pscustomobject]@{
      name = $name
      count = $_.Count
      memMb = [math]::Round((($_.Group | Measure-Object mem -Sum).Sum) / 1MB, 1)
      cpu = [math]::Round((($_.Group | Measure-Object cpu -Sum).Sum) / $cores, 1)
      hung = ($hung -contains $name.ToLower())
    }
  } |
  Where-Object { $_.memMb -ge 40 -or $_.cpu -ge 1 -or $_.hung } |
  Sort-Object { $_.memMb + $_.cpu * 60 } -Descending | Select-Object -First 40
ConvertTo-Json -InputObject @($rows) -Compress
"#;
    let (ok, out) = run_ps(script);
    if !ok {
        return Vec::new();
    }
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&out) else {
        return Vec::new();
    };
    let own = std::env::current_exe()
        .ok()
        .and_then(|p| p.file_stem().map(|s| s.to_string_lossy().to_lowercase()))
        .unwrap_or_default();
    value
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| {
                    let name = v.get("name")?.as_str()?.to_string();
                    let lower = name.to_lowercase();
                    Some(HeavyProcess {
                        protected: PROTECTED.contains(&lower.as_str()) || lower == own,
                        count: v.get("count").and_then(|x| x.as_u64()).unwrap_or(1) as u32,
                        mem_mb: v.get("memMb").and_then(|x| x.as_f64()).unwrap_or(0.0),
                        cpu_percent: v.get("cpu").and_then(|x| x.as_f64()).unwrap_or(0.0),
                        not_responding: v.get("hung").and_then(|x| x.as_bool()).unwrap_or(false),
                        name,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Encerra todos os processos com esse nome. Nomes protegidos e caracteres fora de
/// `[A-Za-z0-9._ -]` são recusados.
pub fn end_process_by_name(app: &AppHandle, name: &str) -> crate::models::TaskResult {
    let source = "Processos";
    let clean = name.trim();
    let valid = !clean.is_empty()
        && clean.len() <= 80
        && clean.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ' ' | '-'));
    let lower = clean.to_lowercase();
    if !valid || PROTECTED.contains(&lower.as_str()) {
        return crate::models::TaskResult {
            ok: false,
            message: format!("'{}' é um processo protegido e não pode ser encerrado por aqui.", clean),
            detail: None,
        };
    }
    let image = if lower.ends_with(".exe") { clean.to_string() } else { format!("{}.exe", clean) };
    let out = Command::new("taskkill")
        .args(["/F", "/IM", &image])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    match out {
        Ok(o) if o.status.success() => {
            emit_log(app, "success", source, format!("Processo '{}' encerrado.", clean));
            crate::models::TaskResult { ok: true, message: format!("'{}' encerrado.", clean), detail: None }
        }
        Ok(_) => {
            emit_log(app, "warn", source, format!("Não foi possível encerrar '{}'.", clean));
            crate::models::TaskResult {
                ok: false,
                message: format!("Não foi possível encerrar '{}' (já fechou ou exige Administrador).", clean),
                detail: None,
            }
        }
        Err(e) => crate::models::TaskResult { ok: false, message: e.to_string(), detail: None },
    }
}
