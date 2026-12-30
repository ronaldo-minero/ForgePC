use crate::models::{
    DiskInfo, DriverRecommendation, GpuInfo, HardwareInfo, PeripheralMatch, RamModuleInfo,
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

fn decode_smbios_ram_type(code: u64) -> Option<String> {
    match code {
        20 => Some("DDR".into()),
        21 => Some("DDR2".into()),
        24 => Some("DDR3".into()),
        26 => Some("DDR4".into()),
        27 => Some("LPDDR".into()),
        28 => Some("LPDDR2".into()),
        29 => Some("LPDDR3".into()),
        30 => Some("LPDDR4".into()),
        34 => Some("DDR5".into()),
        35 => Some("LPDDR5".into()),
        _ => None,
    }
}

fn decode_cpu_arch(code: u64) -> Option<String> {
    match code {
        0 => Some("x86".into()),
        5 => Some("ARM".into()),
        9 => Some("x64".into()),
        12 => Some("ARM64".into()),
        _ => None,
    }
}

fn clean_opt_str(v: &Value) -> Option<String> {
    let s = v.as_str()?.trim();
    if s.is_empty() || s.eq_ignore_ascii_case("unknown") || s.eq_ignore_ascii_case("to be filled by o.e.m.") {
        None
    } else {
        Some(s.to_string())
    }
}

pub fn scan_hardware() -> Result<HardwareInfo, String> {
    let ps_script = r#"
$os = Get-CimInstance Win32_OperatingSystem | Select-Object -First 1
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$cs = Get-CimInstance Win32_ComputerSystem | Select-Object -First 1
$mb = Get-CimInstance Win32_BaseBoard | Select-Object -First 1
$bios = Get-CimInstance Win32_BIOS -ErrorAction SilentlyContinue | Select-Object -First 1
$ramArr = Get-CimInstance Win32_PhysicalMemoryArray -ErrorAction SilentlyContinue | Select-Object -First 1
$ramMods = @(Get-CimInstance Win32_PhysicalMemory -ErrorAction SilentlyContinue | ForEach-Object {
    @{
        manufacturer = if ($_.Manufacturer) { "$($_.Manufacturer)".Trim() } else { "" }
        partNumber = if ($_.PartNumber) { "$($_.PartNumber)".Trim() } else { "" }
        capacityGb = if ($_.Capacity) { [math]::Round($_.Capacity / 1GB, 1) } else { 0 }
        speedMhz = if ($_.ConfiguredClockSpeed) { [int]$_.ConfiguredClockSpeed } elseif ($_.Speed) { [int]$_.Speed } else { 0 }
        smbiosType = if ($_.SMBIOSMemoryType) { [int]$_.SMBIOSMemoryType } else { 0 }
        voltageMv = if ($_.ConfiguredVoltage) { [int]$_.ConfiguredVoltage } else { $null }
        slot = if ($_.DeviceLocator) { "$($_.DeviceLocator)".Trim() } else { "DIMM" }
    }
})

# Map drive letters -> physical disk model, bus (NVMe/SATA), media (SSD/HDD), SMART health/temp/hours
$physByDrive = @{}
try {
    $allPhys = @(Get-PhysicalDisk -ErrorAction SilentlyContinue)
    $relMap = @{}
    foreach ($p in $allPhys) {
        try {
            $rel = $p | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue
            if ($rel) { $relMap["$($p.DeviceId)"] = $rel }
        } catch {}
    }
    Get-Partition -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter } | ForEach-Object {
        $dl = "$($_.DriveLetter):"
        $dk = $_ | Get-Disk -ErrorAction SilentlyContinue
        if ($dk) {
            $pd = $allPhys | Where-Object { "$($_.DeviceId)" -eq "$($dk.Number)" } | Select-Object -First 1
            $rel = if ($pd -and $relMap.ContainsKey("$($pd.DeviceId)")) { $relMap["$($pd.DeviceId)"] } else { $null }
            $physByDrive[$dl] = @{
                model = if ($pd -and $pd.FriendlyName) { "$($pd.FriendlyName)".Trim() } else { $null }
                mediaType = if ($pd -and $pd.MediaType -and "$($pd.MediaType)" -ne "Unspecified") { "$($pd.MediaType)" } else { $null }
                busType = if ($pd -and $pd.BusType -and "$($pd.BusType)" -ne "Unknown") { "$($pd.BusType)" } else { $null }
                healthStatus = if ($pd -and $pd.HealthStatus) { "$($pd.HealthStatus)" } else { $null }
                partitionStyle = if ($dk.PartitionStyle) { "$($dk.PartitionStyle)" } else { $null }
                temperatureC = if ($rel -and $rel.Temperature -and $rel.Temperature -gt 0 -and $rel.Temperature -lt 120) { [int]$rel.Temperature } else { $null }
                wearPercent = if ($rel -and $null -ne $rel.Wear -and $rel.Wear -ge 0 -and $rel.Wear -le 100) { [int]$rel.Wear } else { $null }
                powerOnHours = if ($rel -and $rel.PowerOnHours -and $rel.PowerOnHours -gt 0) { [int64]$rel.PowerOnHours } else { $null }
            }
        }
    }
} catch {}

$disks = @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object {
    $extra = if ($physByDrive.ContainsKey($_.DeviceID)) { $physByDrive[$_.DeviceID] } else { @{} }
    @{
        drive = $_.DeviceID
        label = if ($_.VolumeName) { $_.VolumeName } else { "Disco Local" }
        totalGb = [math]::Round($_.Size / 1GB, 1)
        freeGb = [math]::Round($_.FreeSpace / 1GB, 1)
        fileSystem = if ($_.FileSystem) { "$($_.FileSystem)" } else { $null }
        model = $extra.model
        mediaType = $extra.mediaType
        busType = $extra.busType
        healthStatus = $extra.healthStatus
        partitionStyle = $extra.partitionStyle
        temperatureC = $extra.temperatureC
        wearPercent = $extra.wearPercent
        powerOnHours = $extra.powerOnHours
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
    $dd = if ($_.DriverDate) { try { $_.DriverDate.ToString("dd/MM/yyyy") } catch { $null } } else { $null }
    $res = if ($_.CurrentHorizontalResolution -and $_.CurrentVerticalResolution) { "$($_.CurrentHorizontalResolution)x$($_.CurrentVerticalResolution)" } else { $null }
    @{
        name = $_.Name
        driverVersion = if ($_.DriverVersion) { $_.DriverVersion } else { "N/A" }
        vramGb = $vram
        driverDate = $dd
        resolution = $res
        refreshHz = if ($_.CurrentRefreshRate) { [int]$_.CurrentRefreshRate } else { $null }
        dacType = if ($_.AdapterDACType) { "$($_.AdapterDACType)".Trim() } else { $null }
    }
})

$net = Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' } | Select-Object -First 1

$pnpNames = @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue |
    Where-Object { $_.Class -in @('HIDClass','Mouse','Keyboard','AudioEndpoint','MEDIA','USB','Bluetooth') -and $_.FriendlyName } |
    Select-Object -ExpandProperty FriendlyName -Unique)

$hasRapooUsb = @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue |
    Where-Object { $_.InstanceId -match 'VID_24AE' }).Count -gt 0

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

$biosDate = if ($bios -and $bios.ReleaseDate) { try { $bios.ReleaseDate.ToString("dd/MM/yyyy") } catch { $null } } else { $null }
$maxRamGb = if ($ramArr -and $ramArr.MaxCapacityEx) { [int][math]::Round($ramArr.MaxCapacityEx / 1MB) } elseif ($ramArr -and $ramArr.MaxCapacity) { [int][math]::Round($ramArr.MaxCapacity / 1MB) } else { $null }

@{
    hostname = $cs.Name
    osName = $os.Caption
    osBuild = $os.BuildNumber
    cpuName = $cpu.Name.Trim()
    cpuManufacturer = $cpu.Manufacturer
    cpuCores = [int]$cpu.NumberOfCores
    cpuThreads = [int]$cpu.NumberOfLogicalProcessors
    cpuSocket = if ($cpu.SocketDesignation) { "$($cpu.SocketDesignation)".Trim() } else { $null }
    cpuBaseMhz = if ($cpu.MaxClockSpeed) { [int]$cpu.MaxClockSpeed } else { $null }
    cpuL2Kb = if ($cpu.L2CacheSize) { [int]$cpu.L2CacheSize } else { $null }
    cpuL3Kb = if ($cpu.L3CacheSize) { [int]$cpu.L3CacheSize } else { $null }
    cpuVirtualization = if ($null -ne $cpu.VirtualizationFirmwareEnabled) { [bool]$cpu.VirtualizationFirmwareEnabled } else { $null }
    cpuArch = if ($null -ne $cpu.Architecture) { [int]$cpu.Architecture } else { $null }
    ramTotalGb = [math]::Round($cs.TotalPhysicalMemory / 1GB, 1)
    ramSlotsTotal = if ($ramArr -and $ramArr.MemoryDevices) { [int]$ramArr.MemoryDevices } else { $null }
    ramMaxGb = $maxRamGb
    ramModules = $ramMods
    mbVendor = if ($mb.Manufacturer) { $mb.Manufacturer.Trim() } else { "Desconhecido" }
    mbModel = if ($mb.Product) { $mb.Product.Trim() } else { "Desconhecido" }
    biosVersion = if ($bios -and $bios.SMBIOSBIOSVersion) { "$($bios.SMBIOSBIOSVersion)".Trim() } else { $null }
    biosDate = $biosDate
    biosVendor = if ($bios -and $bios.Manufacturer) { "$($bios.Manufacturer)".Trim() } else { $null }
    netAdapter = if ($net -and $net.InterfaceDescription) { "$($net.InterfaceDescription)".Trim() } else { $null }
    netLinkSpeed = if ($net -and $net.LinkSpeed) { "$($net.LinkSpeed)".Trim() } else { $null }
    gpus = $gpus
    disks = $disks
    pnpNames = $pnpNames
    hasRapooUsb = $hasRapooUsb
    isAdmin = $isAdmin
} | ConvertTo-Json -Depth 6 -Compress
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
    let cpu_socket = clean_opt_str(&data["cpuSocket"]);
    let cpu_base_mhz = data["cpuBaseMhz"].as_u64().filter(|&v| v > 0).map(|v| v as u32);
    let cpu_l2_kb = data["cpuL2Kb"].as_u64().filter(|&v| v > 0).map(|v| v as u32);
    let cpu_l3_kb = data["cpuL3Kb"].as_u64().filter(|&v| v > 0).map(|v| v as u32);
    let cpu_virtualization = data["cpuVirtualization"].as_bool();
    let cpu_architecture = data["cpuArch"].as_u64().and_then(decode_cpu_arch);

    let ram_total_gb = data["ramTotalGb"].as_f64().unwrap_or(0.0);
    let ram_slots_total = data["ramSlotsTotal"].as_u64().filter(|&v| v > 0).map(|v| v as u32);
    let ram_max_gb = data["ramMaxGb"].as_u64().filter(|&v| v > 0).map(|v| v as u32);

    let mut ram_modules = Vec::new();
    let mut ram_speed_mhz: Option<u32> = None;
    let mut ram_type: Option<String> = None;
    if let Some(arr) = data["ramModules"].as_array() {
        for m in arr {
            let speed = m["speedMhz"].as_u64().unwrap_or(0) as u32;
            if ram_speed_mhz.is_none() && speed > 0 {
                ram_speed_mhz = Some(speed);
            }
            if ram_type.is_none() {
                if let Some(code) = m["smbiosType"].as_u64() {
                    ram_type = decode_smbios_ram_type(code);
                }
            }
            let mfg = clean_opt_str(&m["manufacturer"]).unwrap_or_else(|| "Genérico".into());
            let part = clean_opt_str(&m["partNumber"]).unwrap_or_else(|| "—".into());
            ram_modules.push(RamModuleInfo {
                manufacturer: mfg,
                part_number: part,
                capacity_gb: m["capacityGb"].as_f64().unwrap_or(0.0),
                speed_mhz: speed,
                voltage_mv: m["voltageMv"].as_u64().filter(|&v| v > 0).map(|v| v as u32),
                slot: m["slot"].as_str().unwrap_or("DIMM").to_string(),
            });
        }
    }
    let ram_slots_used = if !ram_modules.is_empty() {
        Some(ram_modules.len() as u32)
    } else {
        None
    };

    let motherboard_vendor = data["mbVendor"].as_str().unwrap_or("Desconhecido").to_string();
    let motherboard_model = data["mbModel"].as_str().unwrap_or("Desconhecido").to_string();
    let bios_version = clean_opt_str(&data["biosVersion"]);
    let bios_date = clean_opt_str(&data["biosDate"]);
    let bios_vendor = clean_opt_str(&data["biosVendor"]);
    let network_adapter = clean_opt_str(&data["netAdapter"]);
    let network_link_speed = clean_opt_str(&data["netLinkSpeed"]);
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
                driver_date: clean_opt_str(&g["driverDate"]),
                resolution: clean_opt_str(&g["resolution"]),
                refresh_hz: g["refreshHz"].as_u64().filter(|&v| v > 0).map(|v| v as u32),
                dac_type: clean_opt_str(&g["dacType"]),
            });
        }
    }

    let smart_quick = crate::disk_health::quick_smart_by_drive_letter();

    let mut disks = Vec::new();
    if let Some(arr) = data["disks"].as_array() {
        for d in arr {
            let drive = d["drive"].as_str().unwrap_or("C:").to_string();
            let sm = smart_quick.get(&drive);
            let temp_ps = d["temperatureC"]
                .as_i64()
                .filter(|&v| v > 0 && v < 120)
                .map(|v| v as i32);
            let wear_ps = d["wearPercent"].as_u64().map(|v| v as u32);
            let hours_ps = d["powerOnHours"].as_u64().filter(|&v| v > 0);

            let health_percent = sm
                .and_then(|s| s.health_percent)
                .or_else(|| wear_ps.map(|w| 100u8.saturating_sub(w.min(100) as u8)));
            let wear_percent = wear_ps.or_else(|| health_percent.map(|h| 100u32.saturating_sub(h as u32)));
            let power_on_count = sm.and_then(|s| s.power_on_count);
            let power_on_hours = sm.and_then(|s| s.power_on_hours).or(hours_ps);
            let temperature_c = sm.and_then(|s| s.temperature_c).or(temp_ps);
            let caution_sensor_count = sm.map(|s| s.caution_count);
            let bad_sensor_count = sm.map(|s| s.bad_count);
            let ps_health = clean_opt_str(&d["healthStatus"]);
            let health_status = match sm.map(|s| s.health_status.as_str()) {
                Some("bad") => Some("Unhealthy".to_string()),
                Some("caution") => Some("Warning".to_string()),
                _ => ps_health,
            };

            disks.push(DiskInfo {
                drive,
                label: d["label"].as_str().unwrap_or("Disco Local").to_string(),
                total_gb: d["totalGb"].as_f64().unwrap_or(0.0),
                free_gb: d["freeGb"].as_f64().unwrap_or(0.0),
                file_system: clean_opt_str(&d["fileSystem"]),
                model: clean_opt_str(&d["model"]),
                media_type: clean_opt_str(&d["mediaType"]),
                bus_type: clean_opt_str(&d["busType"]),
                health_status,
                partition_style: clean_opt_str(&d["partitionStyle"]),
                temperature_c,
                wear_percent,
                power_on_hours,
                power_on_count,
                health_percent,
                caution_sensor_count,
                bad_sensor_count,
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
        cpu_socket,
        cpu_base_mhz,
        cpu_l2_kb,
        cpu_l3_kb,
        cpu_virtualization,
        cpu_architecture,
        ram_total_gb,
        ram_speed_mhz,
        ram_type,
        ram_slots_used,
        ram_slots_total,
        ram_max_gb,
        ram_modules,
        motherboard_vendor,
        motherboard_model,
        bios_version,
        bios_date,
        bios_vendor,
        network_adapter,
        network_link_speed,
        gpus,
        disks,
        peripherals,
        recommendations,
        is_admin,
    })
}
