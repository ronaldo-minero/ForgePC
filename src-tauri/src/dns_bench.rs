use crate::models::{ActiveDnsInfo, DnsBenchResult, TaskResult};
use crate::system_ops::emit_log;
use std::net::UdpSocket;
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant};
use tauri::AppHandle;

const CREATE_NO_WINDOW: u32 = 0x08000000;

struct DnsProvider {
    id: &'static str,
    name: &'static str,
    tag: &'static str,
    primary: &'static str,
    secondary: &'static str,
}

const DNS_PROVIDERS: &[DnsProvider] = &[
    DnsProvider {
        id: "cloudflare",
        name: "Cloudflare",
        tag: "Gaming / Privacidade",
        primary: "1.1.1.1",
        secondary: "1.0.0.1",
    },
    DnsProvider {
        id: "google",
        name: "Google DNS",
        tag: "Estabilidade Global",
        primary: "8.8.8.8",
        secondary: "8.8.4.4",
    },
    DnsProvider {
        id: "quad9",
        name: "Quad9",
        tag: "Proteção Malware",
        primary: "9.9.9.9",
        secondary: "149.112.112.112",
    },
    DnsProvider {
        id: "opendns",
        name: "OpenDNS (Cisco)",
        tag: "Rota Alternativa",
        primary: "208.67.222.222",
        secondary: "208.67.220.220",
    },
    DnsProvider {
        id: "adguard",
        name: "AdGuard DNS",
        tag: "Bloqueia Anúncios",
        primary: "94.140.14.14",
        secondary: "94.140.15.15",
    },
];

/// Builds a minimal valid RFC-1035 UDP DNS A-record query packet for a domain (e.g. "google.com")
fn build_dns_query(tx_id: u16, domain: &str) -> Vec<u8> {
    let mut pkt = Vec::with_capacity(48);
    pkt.extend_from_slice(&tx_id.to_be_bytes());
    pkt.extend_from_slice(&[0x01, 0x00]); // Standard query, recursion desired
    pkt.extend_from_slice(&[0x00, 0x01]); // QDCOUNT = 1
    pkt.extend_from_slice(&[0x00, 0x00, 0x00, 0x00, 0x00, 0x00]); // AN/NS/AR = 0
    for label in domain.split('.') {
        pkt.push(label.len() as u8);
        pkt.extend_from_slice(label.as_bytes());
    }
    pkt.push(0x00); // Root label
    pkt.extend_from_slice(&[0x00, 0x01]); // QTYPE = A
    pkt.extend_from_slice(&[0x00, 0x01]); // QCLASS = IN
    pkt
}

/// Measures actual UDP DNS resolution round-trip time in milliseconds
fn measure_dns_udp(ip: &str) -> (Option<f64>, Option<f64>, u32) {
    let domains = ["cloudflare.com", "google.com", "microsoft.com"];
    let mut samples: Vec<f64> = Vec::new();
    let target = format!("{}:53", ip);

    let Ok(sock) = UdpSocket::bind("0.0.0.0:0") else {
        return (None, None, 0);
    };
    let _ = sock.set_read_timeout(Some(Duration::from_millis(900)));
    let _ = sock.set_write_timeout(Some(Duration::from_millis(900)));

    let mut recv_buf = [0u8; 512];
    for (idx, domain) in domains.iter().enumerate() {
        let tx_id = 0x4650u16.wrapping_add(idx as u16);
        let pkt = build_dns_query(tx_id, domain);
        let start = Instant::now();
        if sock.send_to(&pkt, &target).is_ok() {
            if let Ok((len, _)) = sock.recv_from(&mut recv_buf) {
                if len >= 12 {
                    let ms = start.elapsed().as_secs_f64() * 1000.0;
                    samples.push((ms * 10.0).round() / 10.0);
                }
            }
        }
    }

    if samples.is_empty() {
        return (None, None, 0);
    }

    let min_ms = samples.iter().copied().fold(f64::INFINITY, f64::min);
    let avg_ms = samples.iter().sum::<f64>() / (samples.len() as f64);
    (
        Some((avg_ms * 10.0).round() / 10.0),
        Some((min_ms * 10.0).round() / 10.0),
        samples.len() as u32,
    )
}

pub fn run_dns_benchmark() -> Vec<DnsBenchResult> {
    let mut handles = Vec::new();

    for p in DNS_PROVIDERS {
        let id = p.id.to_string();
        let name = p.name.to_string();
        let tag = p.tag.to_string();
        let primary = p.primary.to_string();
        let secondary = p.secondary.to_string();

        handles.push(thread::spawn(move || {
            let (avg_ms, min_ms, ok_count) = measure_dns_udp(&primary);
            DnsBenchResult {
                id,
                name,
                tag,
                primary,
                secondary,
                avg_ms,
                min_ms,
                reachable: ok_count > 0,
                is_fastest: false,
            }
        }));
    }

    let mut results: Vec<DnsBenchResult> = handles
        .into_iter()
        .filter_map(|h| h.join().ok())
        .collect();

    results.sort_by(|a, b| match (a.avg_ms, b.avg_ms) {
        (Some(x), Some(y)) => x.partial_cmp(&y).unwrap_or(std::cmp::Ordering::Equal),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => a.name.cmp(&b.name),
    });

    if let Some(first) = results.first_mut() {
        if first.reachable {
            first.is_fastest = true;
        }
    }

    results
}

pub fn get_active_dns() -> ActiveDnsInfo {
    let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$adapters = @(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and $_.InterfaceDescription -notmatch 'Radmin|VirtualBox|Hyper-V|TAP|WireGuard|Proton|VPN|Loopback' })
if ($adapters.Count -eq 0) {
    $adapters = @(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' })
}
$primary = $adapters | Select-Object -First 1
if ($primary) {
    $servers = @((Get-DnsClientServerAddress -InterfaceIndex $primary.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue).ServerAddresses)
    @{ adapter = $primary.Name; servers = $servers } | ConvertTo-Json -Compress
} else {
    @{ adapter = 'Nenhum'; servers = @() } | ConvertTo-Json -Compress
}
"#;

    let output = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    if let Ok(out) = output {
        let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
            let adapter = v["adapter"].as_str().unwrap_or("Rede").to_string();
            let servers = v["servers"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            return ActiveDnsInfo { adapter, servers };
        }
    }

    ActiveDnsInfo {
        adapter: "Rede".into(),
        servers: Vec::new(),
    }
}

pub fn apply_dns_servers(
    app: &AppHandle,
    provider_name: &str,
    primary: &str,
    secondary: &str,
) -> TaskResult {
    let source = "Benchmark DNS";
    let script = format!(
        r#"
$adapters = @(Get-NetAdapter | Where-Object {{ $_.Status -eq 'Up' -and $_.InterfaceDescription -notmatch 'Radmin|VirtualBox|Hyper-V|TAP|WireGuard|Proton|VPN|Loopback' }})
if ($adapters.Count -eq 0) {{
    $adapters = @(Get-NetAdapter | Where-Object {{ $_.Status -eq 'Up' }})
}}
foreach ($a in $adapters) {{
    Set-DnsClientServerAddress -InterfaceIndex $a.ifIndex -ServerAddresses ('{primary}','{secondary}')
}}
ipconfig /flushdns | Out-Null
Write-Output 'OK'
"#
    );

    let output = Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            &script,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    match output {
        Ok(out) if out.status.success() => {
            let msg = format!(
                "DNS {} ({} / {}) aplicado e cache DNS limpo!",
                provider_name, primary, secondary
            );
            emit_log(app, "success", source, &msg);
            TaskResult {
                ok: true,
                message: msg,
                detail: None,
            }
        }
        Ok(out) => {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let msg = format!(
                "Falha ao aplicar DNS (execute como Admin): {}",
                if err.is_empty() { "permissão negada".into() } else { err }
            );
            emit_log(app, "error", source, &msg);
            TaskResult {
                ok: false,
                message: msg,
                detail: None,
            }
        }
        Err(e) => TaskResult {
            ok: false,
            message: e.to_string(),
            detail: None,
        },
    }
}

pub fn reset_dns_dhcp(app: &AppHandle) -> TaskResult {
    let source = "Benchmark DNS";
    let script = r#"
$adapters = @(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and $_.InterfaceDescription -notmatch 'Radmin|VirtualBox|Hyper-V|TAP|WireGuard|Proton|VPN|Loopback' })
if ($adapters.Count -eq 0) {
    $adapters = @(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' })
}
foreach ($a in $adapters) {
    Set-DnsClientServerAddress -InterfaceIndex $a.ifIndex -ResetServerAddresses
}
ipconfig /flushdns | Out-Null
Write-Output 'OK'
"#;

    let output = Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            script,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    match output {
        Ok(out) if out.status.success() => {
            let msg = "DNS restaurado para Automático (DHCP) e cache limpo.".to_string();
            emit_log(app, "success", source, &msg);
            TaskResult {
                ok: true,
                message: msg,
                detail: None,
            }
        }
        Ok(out) => {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let msg = format!("Falha ao restaurar DNS: {}", err);
            emit_log(app, "error", source, &msg);
            TaskResult {
                ok: false,
                message: msg,
                detail: None,
            }
        }
        Err(e) => TaskResult {
            ok: false,
            message: e.to_string(),
            detail: None,
        },
    }
}
