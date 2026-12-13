use crate::models::{
    DiskInfo, DriverRecommendation, GpuInfo, HardwareInfo, PeripheralMatch,
};
use serde_json::Value;
use std::collections::HashSet;
use std::os::windows::process::CommandExt;
use std::process::Command;

const CREATE_NO_WINDOW: u32 = 0x08000000;

fn run_ps_json(script: &str) -> Result<Value, String> {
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

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if stdout.is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("Saída vazia do PowerShell: {}", stderr));
    }
    serde_json::from_str(&stdout).map_err(|e| format!("Erro ao ler JSON de hardware: {} | raw={}", e, stdout))
}

fn detect_gpu_vendor(name: &str) -> String {
    let up = name.to_uppercase();
    if up.contains("NVIDIA") || up.contains("GEFORCE") || up.contains("RTX") || up.contains("GTX") {
        "NVIDIA".to_string()
    } else if up.contains("AMD") || up.contains("RADEON") {
        "AMD".to_string()
    } else if up.contains("INTEL") || up.contains("ARC") || up.contains("UHD") || up.contains("IRIS") {
        "Intel".to_string()
    } else {
        "Outro".to_string()
    }
}

fn detect_cpu_vendor(name: &str, manufacturer: &str) -> String {
    let up = format!("{} {}", name, manufacturer).to_uppercase();
    if up.contains("AMD") || up.contains("RYZEN") || up.contains("ATHLON") {
        "AMD".to_string()
    } else if up.contains("INTEL") || up.contains("CORE") {
        "Intel".to_string()
    } else {
        "Outro".to_string()
    }
}

fn build_recommendations(
    cpu_vendor: &str,
    gpus: &[GpuInfo],
    peripherals: &[PeripheralMatch],
    mb_vendor: &str,
) -> Vec<DriverRecommendation> {
    let mut recs = Vec::new();
    let mut seen_ids = HashSet::new();

    let mut push_unique = |rec: DriverRecommendation| {
        if seen_ids.insert(rec.id.clone()) {
            recs.push(rec);
        }
    };

    // GPU-based recommendations
    for gpu in gpus {
        match gpu.vendor.as_str() {
            "NVIDIA" => {
                push_unique(DriverRecommendation {
                    id: "rec-nvidia-app".into(),
                    name: "NVIDIA App (Drivers Oficiais)".into(),
                    reason: format!("GPU detectada: {}", gpu.name),
                    category: "GPU".into(),
                    source_type: "url_page".into(),
                    winget_id: None,
                    github_repo: None,
                    asset_pattern: None,
                    url: Some("https://www.nvidia.com/pt-br/software/nvidia-app/".into()),
                });
                push_unique(DriverRecommendation {
                    id: "rec-nvcleanstall".into(),
                    name: "NVCleanstall (Driver Limpo sem Telemetria)".into(),
                    reason: format!("Instalação limpa otimizada para {}", gpu.name),
                    category: "GPU".into(),
                    source_type: "winget".into(),
                    winget_id: Some("TechPowerUp.NVCleanstall".into()),
                    github_repo: None,
                    asset_pattern: None,
                    url: None,
                });
            }
            "AMD" => {
                push_unique(DriverRecommendation {
                    id: "rec-amd-adrenalin".into(),
                    name: "AMD Software: Adrenalin Edition".into(),
                    reason: format!("GPU detectada: {}", gpu.name),
                    category: "GPU".into(),
                    source_type: "url_page".into(),
                    winget_id: None,
                    github_repo: None,
                    asset_pattern: None,
                    url: Some("https://www.amd.com/pt/support/download/drivers.html".into()),
                });
            }
            "Intel" => {
                push_unique(DriverRecommendation {
                    id: "rec-intel-dsa".into(),
                    name: "Intel Driver & Support Assistant".into(),
                    reason: format!("GPU/Chip Intel detectado: {}", gpu.name),
                    category: "GPU / Chipset".into(),
                    source_type: "winget".into(),
                    winget_id: Some("Intel.IntelDriverAndSupportAssistant".into()),
                    github_repo: None,
                    asset_pattern: None,
                    url: None,
                });
            }
            _ => {}
        }
    }

    // CPU / Chipset recommendations
    if cpu_vendor == "AMD" {
        push_unique(DriverRecommendation {
            id: "rec-amd-chipset".into(),
            name: "AMD Ryzen Chipset Drivers".into(),
            reason: "Processador AMD detectado (essencial para plano de energia e estabilidade)".into(),
            category: "Chipset".into(),
            source_type: "url_page".into(),
            winget_id: None,
            github_repo: None,
            asset_pattern: None,
            url: Some("https://www.amd.com/pt/support/download/drivers.html".into()),
        });
    } else if cpu_vendor == "Intel" {
        push_unique(DriverRecommendation {
            id: "rec-intel-dsa".into(),
            name: "Intel Driver & Support Assistant".into(),
            reason: "Processador Intel detectado (atualiza Chipset, Wi-Fi e Bluetooth)".into(),
            category: "Chipset".into(),
            source_type: "winget".into(),
            winget_id: Some("Intel.IntelDriverAndSupportAssistant".into()),
            github_repo: None,
            asset_pattern: None,
            url: None,
        });
    }

    // Peripheral brand recommendations
    for p in peripherals {
        match p.brand.as_str() {
            "Logitech" => push_unique(DriverRecommendation {
                id: "rec-logitech-ghub".into(),
                name: "Logitech G HUB".into(),
                reason: format!("Periférico detectado: {}", p.device_name),
                category: "Periférico".into(),
                source_type: "winget".into(),
                winget_id: Some("Logitech.GHUB".into()),
                github_repo: None,
                asset_pattern: None,
                url: None,
            }),
            "Razer" => push_unique(DriverRecommendation {
                id: "rec-razer-synapse".into(),
                name: "Razer Synapse".into(),
                reason: format!("Periférico detectado: {}", p.device_name),
                category: "Periférico".into(),
                source_type: "url_page".into(),
                winget_id: None,
                github_repo: None,
                asset_pattern: None,
                url: Some("https://www.razer.com/synapse-4".into()),
            }),
            "Corsair" => push_unique(DriverRecommendation {
                id: "rec-corsair-icue".into(),
                name: "Corsair iCUE".into(),
                reason: format!("Periférico detectado: {}", p.device_name),
                category: "Periférico".into(),
                source_type: "winget".into(),
                winget_id: Some("Corsair.iCUE.5".into()),
                github_repo: None,
                asset_pattern: None,
                url: None,
            }),
            "SteelSeries" => push_unique(DriverRecommendation {
                id: "rec-steelseries-gg".into(),
                name: "SteelSeries GG".into(),
                reason: format!("Periférico detectado: {}", p.device_name),
                category: "Periférico".into(),
                source_type: "winget".into(),
                winget_id: Some("SteelSeries.GG".into()),
                github_repo: None,
                asset_pattern: None,
                url: None,
            }),
            "HyperX" => push_unique(DriverRecommendation {
                id: "rec-hyperx-ngenuity".into(),
                name: "HyperX NGENUITY".into(),
                reason: format!("Periférico detectado: {}", p.device_name),
                category: "Periférico".into(),
                source_type: "url_page".into(),
                winget_id: None,
                github_repo: None,
                asset_pattern: None,
                url: Some("https://hyperx.com/pages/ngenuity".into()),
            }),
            "Rapoo" => push_unique(DriverRecommendation {
                id: "rec-rapoo-ahub".into(),
                name: "Rapoo A HUB".into(),
                reason: format!("Periférico detectado: {}", p.device_name),
                category: "Periférico".into(),
                source_type: "url_page".into(),
                winget_id: None,
                github_repo: None,
                asset_pattern: None,
                url: Some("https://www.rapoo.com/en/support/downloadcenter".into()),
            }),
            "Elgato" => push_unique(DriverRecommendation {
                id: "rec-elgato-streamdeck".into(),
                name: "Elgato Stream Deck".into(),
                reason: format!("Dispositivo detectado: {}", p.device_name),
                category: "Periférico".into(),
                source_type: "winget".into(),
                winget_id: Some("Elgato.StreamDeck".into()),
                github_repo: None,
                asset_pattern: None,
                url: None,
            }),
            "PlayStation" => push_unique(DriverRecommendation {
                id: "rec-ds4windows".into(),
                name: "DS4Windows (GitHub Latest)".into(),
                reason: format!("Controle detectado: {}", p.device_name),
                category: "Controle".into(),
                source_type: "github".into(),
                winget_id: None,
                github_repo: Some("schmaldeo/DS4Windows".into()),
                asset_pattern: Some("x64.zip".into()),
                url: None,
            }),
            _ => {}
        }
    }

    // Essential post-format runtimes (always useful on any PC!)
    push_unique(DriverRecommendation {
        id: "rec-vcredist".into(),
        name: "Visual C++ Redistributable (x64)".into(),
        reason: "Obrigatório para quase todos os jogos e apps após formatar".into(),
        category: "Runtime Essencial".into(),
        source_type: "winget".into(),
        winget_id: Some("Microsoft.VCRedist.2015+.x64".into()),
        github_repo: None,
        asset_pattern: None,
        url: None,
    });
    push_unique(DriverRecommendation {
        id: "rec-directx".into(),
        name: "DirectX End-User Runtime".into(),
        reason: "Evita erros de DLL (d3dx9/xinput) em jogos antigos e mods".into(),
        category: "Runtime Essencial".into(),
        source_type: "winget".into(),
        winget_id: Some("Microsoft.DirectX".into()),
        github_repo: None,
        asset_pattern: None,
        url: None,
    });
    push_unique(DriverRecommendation {
        id: "rec-dotnet8".into(),
        name: ".NET Desktop Runtime 8".into(),
        reason: "Necessário para gerenciadores de mods e ferramentas modernas".into(),
        category: "Runtime Essencial".into(),
        source_type: "winget".into(),
        winget_id: Some("Microsoft.DotNet.DesktopRuntime.8".into()),
        github_repo: None,
        asset_pattern: None,
        url: None,
    });

    // Subtle motherboard note if recognized
    let mb_up = mb_vendor.to_uppercase();
    if mb_up.contains("ASUS") {
        push_unique(DriverRecommendation {
            id: "rec-asus-support".into(),
            name: "Página de Drivers ASUS (Áudio / LAN / BIOS)".into(),
            reason: format!("Placa-mãe detectada: {}", mb_vendor),
            category: "Placa-mãe".into(),
            source_type: "url_page".into(),
            winget_id: None,
            github_repo: None,
            asset_pattern: None,
            url: Some("https://www.asus.com/br/support/download-center/".into()),
        });
    } else if mb_up.contains("MSI") || mb_up.contains("MICRO-STAR") {
        push_unique(DriverRecommendation {
            id: "rec-msi-support".into(),
            name: "Página de Drivers MSI (Áudio / LAN / BIOS)".into(),
            reason: format!("Placa-mãe detectada: {}", mb_vendor),
            category: "Placa-mãe".into(),
            source_type: "url_page".into(),
            winget_id: None,
            github_repo: None,
            asset_pattern: None,
            url: Some("https://br.msi.com/support".into()),
        });
    } else if mb_up.contains("GIGABYTE") {
        push_unique(DriverRecommendation {
            id: "rec-gigabyte-support".into(),
            name: "Página de Drivers Gigabyte (Áudio / LAN / BIOS)".into(),
            reason: format!("Placa-mãe detectada: {}", mb_vendor),
            category: "Placa-mãe".into(),
            source_type: "url_page".into(),
            winget_id: None,
            github_repo: None,
            asset_pattern: None,
            url: Some("https://www.gigabyte.com/br/Support".into()),
        });
    }

    recs
}

pub fn scan_hardware() -> Result<HardwareInfo, String> {
    let ps_script = r#"
$os = Get-CimInstance Win32_OperatingSystem | Select-Object -First 1
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$cs = Get-CimInstance Win32_ComputerSystem | Select-Object -First 1
$mb = Get-CimInstance Win32_BaseBoard | Select-Object -First 1
$disks = @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object {
    @{
        drive = $_.DeviceID
        label = if ($_.VolumeName) { $_.VolumeName } else { "Disco Local" }
        totalGb = [math]::Round($_.Size / 1GB, 1)
        freeGb = [math]::Round($_.FreeSpace / 1GB, 1)
    }
})

# Read real 64-bit VRAM from registry when available
$regVram = @{}
try {
    Get-ItemProperty "HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*" -ErrorAction SilentlyContinue | ForEach-Object {
        if ($_.DriverDesc -and $_.'HardwareInformation.qwMemorySize') {
            $regVram[$_.DriverDesc] = [math]::Round($_.'HardwareInformation.qwMemorySize' / 1GB, 1)
        }
    }
} catch {}

$gpus = @(Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch 'Microsoft Basic|Parsec|Virtual' } | ForEach-Object {
    $vram = if ($regVram.ContainsKey($_.Name)) { $regVram[$_.Name] } elseif ($_.AdapterRAM) { [math]::Round($_.AdapterRAM / 1GB, 1) } else { 0 }
    @{
        name = $_.Name
        driverVersion = if ($_.DriverVersion) { $_.DriverVersion } else { "N/A" }
        vramGb = $vram
    }
})

$pnpNames = @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue |
    Where-Object { $_.Class -in @('HIDClass','Mouse','Keyboard','AudioEndpoint','MEDIA','USB','Bluetooth') -and $_.FriendlyName } |
    Select-Object -ExpandProperty FriendlyName -Unique)

$hasRapooUsb = @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue |
    Where-Object { $_.InstanceId -match 'VID_24AE' }).Count -gt 0

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

@{
    hostname = $cs.Name
    osName = $os.Caption
    osBuild = $os.BuildNumber
    cpuName = $cpu.Name.Trim()
    cpuManufacturer = $cpu.Manufacturer
    cpuCores = [int]$cpu.NumberOfCores
    cpuThreads = [int]$cpu.NumberOfLogicalProcessors
    ramTotalGb = [math]::Round($cs.TotalPhysicalMemory / 1GB, 1)
    mbVendor = if ($mb.Manufacturer) { $mb.Manufacturer.Trim() } else { "Desconhecido" }
    mbModel = if ($mb.Product) { $mb.Product.Trim() } else { "Desconhecido" }
    gpus = $gpus
    disks = $disks
    pnpNames = $pnpNames
    hasRapooUsb = $hasRapooUsb
    isAdmin = $isAdmin
} | ConvertTo-Json -Depth 5 -Compress
"#;

    let data = run_ps_json(ps_script)?;

    let hostname = data["hostname"].as_str().unwrap_or("Meu PC").to_string();
    let os_name = data["osName"].as_str().unwrap_or("Windows").to_string();
    let os_build = data["osBuild"].as_str().unwrap_or("").to_string();
    let cpu_name = data["cpuName"].as_str().unwrap_or("CPU Desconhecida").to_string();
    let cpu_mfg = data["cpuManufacturer"].as_str().unwrap_or("");
    let cpu_vendor = detect_cpu_vendor(&cpu_name, cpu_mfg);
    let cpu_cores = data["cpuCores"].as_u64().unwrap_or(0) as u32;
    let cpu_threads = data["cpuThreads"].as_u64().unwrap_or(0) as u32;
    let ram_total_gb = data["ramTotalGb"].as_f64().unwrap_or(0.0);
    let motherboard_vendor = data["mbVendor"].as_str().unwrap_or("Desconhecido").to_string();
    let motherboard_model = data["mbModel"].as_str().unwrap_or("Desconhecido").to_string();
    let is_admin = data["isAdmin"].as_bool().unwrap_or(false);

    let mut gpus = Vec::new();
    if let Some(arr) = data["gpus"].as_array() {
        for g in arr {
            let name = g["name"].as_str().unwrap_or("GPU").to_string();
            gpus.push(GpuInfo {
                vendor: detect_gpu_vendor(&name),
                name,
                driver_version: g["driverVersion"].as_str().unwrap_or("N/A").to_string(),
                vram_gb: g["vramGb"].as_f64().unwrap_or(0.0),
            });
        }
    }

    let mut disks = Vec::new();
    if let Some(arr) = data["disks"].as_array() {
        for d in arr {
            disks.push(DiskInfo {
                drive: d["drive"].as_str().unwrap_or("C:").to_string(),
                label: d["label"].as_str().unwrap_or("Disco Local").to_string(),
                total_gb: d["totalGb"].as_f64().unwrap_or(0.0),
                free_gb: d["freeGb"].as_f64().unwrap_or(0.0),
            });
        }
    }

    let known_brands: &[(&str, &str, &str)] = &[
        ("LOGITECH", "Logitech", "Periférico"),
        ("RAZER", "Razer", "Periférico"),
        ("HYPERX", "HyperX", "Áudio / Periférico"),
        ("RAPOO", "Rapoo", "Mouse / Periférico"),
        ("CORSAIR", "Corsair", "Periférico"),
        ("STEELSERIES", "SteelSeries", "Periférico"),
        ("ELGATO", "Elgato", "Streaming"),
        ("DUALSENSE", "PlayStation", "Controle"),
        ("WIRELESS CONTROLLER", "PlayStation", "Controle"),
        ("XBOX", "Xbox", "Controle"),
        ("FIFINE", "Fifine", "Áudio"),
        ("REDRAGON", "Redragon", "Periférico"),
        ("WOOTING", "Wooting", "Teclado"),
        ("FOCUSRITE", "Focusrite", "Áudio"),
    ];

    let mut peripherals = Vec::new();
    let mut seen_brand_device = HashSet::new();
    if let Some(arr) = data["pnpNames"].as_array() {
        for item in arr {
            if let Some(dev_name) = item.as_str() {
                let up = dev_name.to_uppercase();
                for (needle, brand, category) in known_brands {
                    if up.contains(needle) {
                        let key = format!("{}::{}", brand, dev_name);
                        if seen_brand_device.insert(key) {
                            peripherals.push(PeripheralMatch {
                                brand: brand.to_string(),
                                device_name: dev_name.to_string(),
                                category: category.to_string(),
                            });
                        }
                        break;
                    }
                }
            }
        }
    }

    if data["hasRapooUsb"].as_bool().unwrap_or(false)
        && !peripherals.iter().any(|p| p.brand == "Rapoo")
    {
        peripherals.push(PeripheralMatch {
            brand: "Rapoo".to_string(),
            device_name: "Rapoo Mouse (USB VID_24AE)".to_string(),
            category: "Mouse / Periférico".to_string(),
        });
    }

    let recommendations = build_recommendations(&cpu_vendor, &gpus, &peripherals, &motherboard_vendor);

    Ok(HardwareInfo {
        hostname,
        os_name,
        os_build,
        cpu_name,
        cpu_vendor,
        cpu_cores,
        cpu_threads,
        ram_total_gb,
        motherboard_vendor,
        motherboard_model,
        gpus,
        disks,
        peripherals,
        recommendations,
        is_admin,
    })
}
