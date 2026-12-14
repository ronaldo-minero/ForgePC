use crate::models::{
    BiosUpdateInfo, DriverBiosScanReport, DriverDownloadProgress, DriverScanStep, DriverUpdateItem,
    InstalledDriverItem, TaskResult,
};
use crate::system_ops::{emit_log, get_portable_paths};
use chrono::{Local, NaiveDate};
use futures_util::StreamExt;
use reqwest::header::USER_AGENT;
use serde_json::Value;
use std::fs::File;
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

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
        return Err(if stderr.is_empty() {
            "Saída vazia do PowerShell".to_string()
        } else {
            stderr
        });
    }
    serde_json::from_str(&stdout)
        .map_err(|e| format!("Erro ao ler JSON: {} | raw={}", e, &stdout[..stdout.len().min(300)]))
}

fn clean_motherboard_model(vendor: &str, raw_model: &str) -> String {
    let mut s = raw_model.trim().to_string();
    let v_up = vendor.to_ascii_uppercase();

    // Gigabyte SMBIOS often appends "-CF" (e.g. A320M-S2H-CF -> A320M-S2H)
    if v_up.contains("GIGABYTE") {
        for suffix in ["-CF", " -CF", "-CF2"] {
            if s.to_ascii_uppercase().ends_with(suffix) {
                s.truncate(s.len() - suffix.len());
                s = s.trim().to_string();
            }
        }
    }

    // MSI SMBIOS sometimes puts "(MS-7C95)" in parentheses
    if let Some(idx) = s.find("(MS-") {
        s = s[..idx].trim().to_string();
    }

    s
}

fn url_encode_simple(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => {
                out.push(b as char);
            }
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn build_manufacturer_support_url(vendor: &str, clean_model: &str) -> String {
    let v_up = vendor.to_ascii_uppercase();
    let encoded = url_encode_simple(clean_model);

    if v_up.contains("GIGABYTE") {
        format!("https://www.gigabyte.com/br/Search?kw={}", encoded)
    } else if v_up.contains("ASUS") || v_up.contains("ASUSTEK") {
        let slug = clean_model.replace(' ', "-");
        format!(
            "https://www.asus.com/br/supportonly/{}/helpdesk_bios/",
            url_encode_simple(&slug)
        )
    } else if v_up.contains("MSI") || v_up.contains("MICRO-STAR") {
        format!("https://br.msi.com/search/{}", encoded)
    } else if v_up.contains("ASROCK") {
        format!("https://www.asrock.com/support/index.asp?Model={}", encoded)
    } else if v_up.contains("BIOSTAR") {
        "https://www.biostar.com.tw/app/en/mb/index.php".to_string()
    } else if v_up.contains("DELL") {
        "https://www.dell.com/support/home/pt-br".to_string()
    } else if v_up.contains("LENOVO") {
        "https://pcsupport.lenovo.com/br/pt".to_string()
    } else if v_up.contains("HP") || v_up.contains("HEWLETT") {
        "https://support.hp.com/br-pt/drivers".to_string()
    } else if v_up.contains("ACER") {
        "https://www.acer.com/br-pt/support/drivers-and-manuals".to_string()
    } else {
        format!(
            "https://www.google.com/search?q={}+BIOS+download+official",
            url_encode_simple(&format!("{} {}", vendor.trim(), clean_model))
        )
    }
}

fn compute_age_days(date_str: &str) -> Option<u64> {
    let clean = date_str.trim();
    if clean.len() < 10 {
        return None;
    }
    let parsed = NaiveDate::parse_from_str(&clean[..10], "%Y-%m-%d").ok()?;
    let today = Local::now().date_naive();
    let diff = today.signed_duration_since(parsed).num_days();
    if diff >= 0 {
        Some(diff as u64)
    } else {
        Some(0)
    }
}

/// Converts Windows WDDM NVIDIA driver version (e.g. "32.0.16.2101") to public version ("621.01").
fn parse_nvidia_public_version(wmi_ver: &str) -> Option<(u32, u32, String)> {
    let parts: Vec<&str> = wmi_ver.trim().split('.').collect();
    if parts.len() == 4 {
        let p3: u32 = parts[2].parse().ok()?;
        let p4: u32 = parts[3].parse().ok()?;
        let combined = format!("{}{:04}", p3, p4);
        if combined.len() >= 5 {
            let last5 = &combined[combined.len() - 5..];
            let major: u32 = last5[..3].parse().ok()?;
            let minor: u32 = last5[3..5].parse().ok()?;
            return Some((major, minor, format!("{}.{:02}", major, minor)));
        }
    }
    None
}

fn parse_simple_version_pair(v: &str) -> Option<(u32, u32)> {
    let clean = v.trim();
    let mut parts = clean.split('.');
    let major: u32 = parts.next()?.parse().ok()?;
    let minor_str = parts.next().unwrap_or("0");
    let minor: u32 = minor_str
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .collect::<String>()
        .parse()
        .unwrap_or(0);
    Some((major, minor))
}

fn parse_size_mb_text(raw: &str) -> f64 {
    let up = raw.trim().to_ascii_uppercase();
    let num_str: String = up
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == ',')
        .collect::<String>()
        .replace(',', ".");
    let val: f64 = num_str.parse().unwrap_or(0.0);
    if up.contains("GB") {
        (val * 1024.0 * 10.0).round() / 10.0
    } else {
        (val * 10.0).round() / 10.0
    }
}

fn map_driver_class_pt(class_raw: &str, title: &str) -> String {
    let c = class_raw.to_ascii_uppercase();
    let t = title.to_ascii_uppercase();
    if c.contains("FIRMWARE") || t.contains("FIRMWARE") || t.contains("BIOS") || t.contains("UEFI")
    {
        return "BIOS / Firmware".to_string();
    }
    if c.contains("DISPLAY") || t.contains("NVIDIA") || t.contains("RADEON") || t.contains("GRAPHICS")
    {
        return "GPU".to_string();
    }
    if c.contains("NET") || t.contains("ETHERNET") || t.contains("WI-FI") || t.contains("WIFI") || t.contains("LAN")
    {
        return "Rede".to_string();
    }
    if c.contains("MEDIA") || c.contains("AUDIO") || t.contains("REALTEK AUDIO") || t.contains("SOUND")
    {
        return "Áudio".to_string();
    }
    if c.contains("BLUETOOTH") || t.contains("BLUETOOTH") {
        return "Bluetooth".to_string();
    }
    if c.contains("SCSI") || c.contains("HDC") || c.contains("DISK") || t.contains("NVME") || t.contains("SATA") || t.contains("STORAGE")
    {
        return "Armazenamento".to_string();
    }
    if c.contains("USB") || c.contains("HID") || c.contains("MOUSE") || c.contains("KEYBOARD") {
        return "Periférico".to_string();
    }
    if c.contains("SYSTEM") || t.contains("CHIPSET") || t.contains("PCI") || t.contains("SMBUS") || t.contains("AMD") || t.contains("INTEL")
    {
        return "Chipset".to_string();
    }
    "Sistema".to_string()
}

struct LocalSystemScan {
    mb_vendor: String,
    mb_model: String,
    bios_vendor: String,
    bios_version: String,
    bios_date: String,
    bios_mode: String,
    secure_boot: Option<bool>,
    tpm_present: Option<bool>,
    tpm_version: Option<String>,
    gpus: Vec<(String, String)>, // (name, driver_version)
    installed_drivers: Vec<InstalledDriverItem>,
}

fn scan_local_bios_and_drivers() -> Result<LocalSystemScan, String> {
    let ps = r#"
$bios = Get-CimInstance Win32_BIOS | Select-Object -First 1
$mb = Get-CimInstance Win32_BaseBoard | Select-Object -First 1

$biosDate = "N/D"
if ($bios.ReleaseDate) {
    try { $biosDate = ([DateTime]$bios.ReleaseDate).ToString("yyyy-MM-dd") } catch {}
}

$biosMode = "Desconhecido"
$secureBoot = $null
try {
    $sb = Confirm-SecureBootUEFI -ErrorAction Stop
    $biosMode = "UEFI"
    $secureBoot = [bool]$sb
} catch {
    if ($_.Exception.Message -match 'not supported|não há suporte') {
        $biosMode = "Legacy"
    } else {
        # Fallback check via PEFirmwareType or SecureBoot registry key
        $regSb = Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\State' -ErrorAction SilentlyContinue
        if ($null -ne $regSb -and $null -ne $regSb.UEFISecureBootEnabled) {
            $biosMode = "UEFI"
            $secureBoot = ($regSb.UEFISecureBootEnabled -eq 1)
        }
    }
}

$tpmPresent = $null
$tpmVersion = $null
try {
    $tpm = Get-CimInstance -Namespace 'root\cimv2\Security\MicrosoftTpm' -ClassName Win32_Tpm -ErrorAction Stop | Select-Object -First 1
    if ($tpm) {
        $tpmPresent = $true
        $spec = if ($tpm.SpecVersion) { ($tpm.SpecVersion -split ',')[0].Trim() } else { "2.0" }
        $tpmVersion = $spec
    } else {
        $tpmPresent = $false
    }
} catch {
    try {
        $t2 = Get-Tpm -ErrorAction Stop
        $tpmPresent = [bool]$t2.TpmPresent
        $tpmVersion = if ($t2.TpmPresent) { "2.0" } else { $null }
    } catch {}
}

$gpus = @(Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch 'Microsoft Basic|Parsec|Virtual' } | ForEach-Object {
    @{
        name = if ($_.Name) { $_.Name.Trim() } else { "GPU" }
        driverVersion = if ($_.DriverVersion) { $_.DriverVersion.Trim() } else { "N/A" }
    }
})

$wantedClasses = @('Display','Net','MEDIA','Bluetooth','SCSIAdapter','HDC','Firmware','System')
$rawDrvs = @(Get-CimInstance Win32_PnPSignedDriver -ErrorAction SilentlyContinue | Where-Object {
    $_.DeviceName -and $_.DriverVersion -and $_.DeviceClass -in $wantedClasses -and
    $_.DeviceName -notmatch 'WAN Miniport|Kernel Debug|Virtual|Microsoft Basic|Root Enumerator|Composite Bus|Redirector|Plug and Play Software|High precision event|System timer|System speaker|System CMOS|Programmable interrupt|Numeric data|Motherboard resources|Direct memory access|ACPI Fixed|ACPI Thermal|ACPI Power|ACPI Sleep|ACPI Processor|ACPI Fan|Microsoft ACPI|Volume Manager|UMBus|NDIS|Hyper-V'
})

$seen = @{}
$drivers = @()
foreach ($d in $rawDrvs) {
    $devName = $d.DeviceName.Trim()
    $key = ($devName + '|' + $d.DriverVersion).ToLower()
    if ($seen.ContainsKey($key)) { continue }
    $seen[$key] = $true

    # Keep System class focused on real vendor chipset / PCI / SMBus / PSP / Management Engine drivers
    if ($d.DeviceClass -eq 'System' -and ($d.Manufacturer -match 'Microsoft|\(Standard')) { continue }

    $dDate = "N/D"
    if ($d.DriverDate) {
        try { $dDate = ([DateTime]$d.DriverDate).ToString("yyyy-MM-dd") } catch {}
    }

    $drivers += @{
        deviceName = $devName
        deviceClass = if ($d.DeviceClass) { $d.DeviceClass } else { "System" }
        manufacturer = if ($d.Manufacturer) { $d.Manufacturer.Trim() } else { "Desconhecido" }
        version = $d.DriverVersion.Trim()
        driverDate = $dDate
    }
}

@{
    mbVendor = if ($mb.Manufacturer) { $mb.Manufacturer.Trim() } else { "Desconhecido" }
    mbModel = if ($mb.Product) { $mb.Product.Trim() } else { "Desconhecido" }
    biosVendor = if ($bios.Manufacturer) { $bios.Manufacturer.Trim() } else { "Desconhecido" }
    biosVersion = if ($bios.SMBIOSBIOSVersion) { $bios.SMBIOSBIOSVersion.Trim() } else { "N/D" }
    biosDate = $biosDate
    biosMode = $biosMode
    secureBoot = $secureBoot
    tpmPresent = $tpmPresent
    tpmVersion = $tpmVersion
    gpus = $gpus
    drivers = @($drivers | Select-Object -First 45)
} | ConvertTo-Json -Depth 5 -Compress
"#;

    let v = run_ps_json(ps)?;

    let mut gpus = Vec::new();
    if let Some(arr) = v["gpus"].as_array() {
        for g in arr {
            gpus.push((
                g["name"].as_str().unwrap_or("GPU").to_string(),
                g["driverVersion"].as_str().unwrap_or("N/A").to_string(),
            ));
        }
    }

    let mut installed_drivers = Vec::new();
    if let Some(arr) = v["drivers"].as_array() {
        for d in arr {
            let dev_name = d["deviceName"].as_str().unwrap_or("").to_string();
            let dev_class = d["deviceClass"].as_str().unwrap_or("System");
            let driver_date = d["driverDate"].as_str().unwrap_or("N/D").to_string();
            let age_days = compute_age_days(&driver_date);
            let is_old = age_days.map(|a| a >= 730).unwrap_or(false); // >= 2 years
            installed_drivers.push(InstalledDriverItem {
                category: map_driver_class_pt(dev_class, &dev_name),
                device_name: dev_name,
                manufacturer: d["manufacturer"].as_str().unwrap_or("Desconhecido").to_string(),
                version: d["version"].as_str().unwrap_or("N/A").to_string(),
                driver_date,
                age_days,
                is_old,
            });
        }
    }

    // Sort installed drivers: GPU -> BIOS/Firmware -> Rede -> Áudio -> Chipset -> Armazenamento -> others
    let cat_rank = |c: &str| match c {
        "GPU" => 0,
        "BIOS / Firmware" => 1,
        "Chipset" => 2,
        "Rede" => 3,
        "Áudio" => 4,
        "Bluetooth" => 5,
        "Armazenamento" => 6,
        _ => 7,
    };
    installed_drivers.sort_by(|a, b| {
        cat_rank(&a.category)
            .cmp(&cat_rank(&b.category))
            .then_with(|| a.device_name.cmp(&b.device_name))
    });

    Ok(LocalSystemScan {
        mb_vendor: v["mbVendor"].as_str().unwrap_or("Desconhecido").to_string(),
        mb_model: v["mbModel"].as_str().unwrap_or("Desconhecido").to_string(),
        bios_vendor: v["biosVendor"].as_str().unwrap_or("Desconhecido").to_string(),
        bios_version: v["biosVersion"].as_str().unwrap_or("N/D").to_string(),
        bios_date: v["biosDate"].as_str().unwrap_or("N/D").to_string(),
        bios_mode: v["biosMode"].as_str().unwrap_or("Desconhecido").to_string(),
        secure_boot: v["secureBoot"].as_bool(),
        tpm_present: v["tpmPresent"].as_bool(),
        tpm_version: v["tpmVersion"].as_str().map(|s| s.to_string()),
        gpus,
        installed_drivers,
    })
}

/// Searches Windows Update Agent (WUA) COM API for official pending Driver & UEFI Firmware updates.
fn query_windows_update_drivers() -> Result<Vec<DriverUpdateItem>, String> {
    let ps = r#"
$ErrorActionPreference = 'Stop'
$session = New-Object -ComObject Microsoft.Update.Session
$searcher = $session.CreateUpdateSearcher()
$searcher.Online = $true
$res = $searcher.Search("IsInstalled=0 and Type='Driver' and IsHidden=0")
$list = @()
for ($i = 0; $i -lt $res.Updates.Count; $i++) {
    $u = $res.Updates.Item($i)
    $dDate = ""
    try {
        if ($u.DriverVerDate) { $dDate = ([DateTime]$u.DriverVerDate).ToString("yyyy-MM-dd") }
    } catch {}
    $sizeMb = 0
    try {
        if ($u.MaxDownloadSize -gt 0) { $sizeMb = [math]::Round($u.MaxDownloadSize / 1MB, 1) }
    } catch {}
    $list += @{
        updateId = $u.Identity.UpdateID
        title = $u.Title
        driverClass = if ($u.DriverClass) { $u.DriverClass } else { "" }
        manufacturer = if ($u.DriverManufacturer) { $u.DriverManufacturer } else { "Microsoft / OEM" }
        model = if ($u.DriverModel) { $u.DriverModel } else { "" }
        driverDate = $dDate
        sizeMb = $sizeMb
        description = if ($u.Description) { $u.Description } else { "" }
    }
}
@{ items = $list } | ConvertTo-Json -Depth 4 -Compress
"#;

    let data = run_ps_json(ps)?;
    let mut updates = Vec::new();
    if let Some(arr) = data["items"].as_array() {
        for item in arr {
            let update_id = item["updateId"].as_str().unwrap_or("").to_string();
            let title = item["title"].as_str().unwrap_or("Driver Windows Update").to_string();
            let d_class = item["driverClass"].as_str().unwrap_or("");
            let mfg = item["manufacturer"].as_str().unwrap_or("Windows Update").to_string();
            let d_date = item["driverDate"].as_str().unwrap_or("").to_string();
            let size_mb = item["sizeMb"].as_f64().unwrap_or(0.0);
            let desc = item["description"].as_str().unwrap_or("").trim().to_string();

            let cat = map_driver_class_pt(d_class, &title);
            let is_bios = cat == "BIOS / Firmware";

            // Extract version token from title if present (e.g. "Realtek - Net - 10.68.815.2023")
            let avail_ver = title
                .rsplit(" - ")
                .next()
                .map(|s| s.trim().to_string())
                .filter(|s| s.chars().any(|c| c.is_ascii_digit()) && s.len() <= 32)
                .unwrap_or_else(|| {
                    if !d_date.is_empty() {
                        d_date.clone()
                    } else {
                        "Windows Update".to_string()
                    }
                });

            updates.push(DriverUpdateItem {
                id: format!("wua-{}", update_id),
                name: title,
                category: cat,
                manufacturer: mfg,
                current_version: None,
                available_version: avail_ver,
                release_date: if d_date.is_empty() { None } else { Some(d_date) },
                size_mb,
                source: "windows_update".to_string(),
                download_url: None,
                wua_update_id: Some(update_id),
                is_bios_firmware: is_bios,
                notes: if desc.is_empty() { None } else { Some(desc) },
            });
        }
    }

    Ok(updates)
}

/// Checks NVIDIA official Game Ready WHQL driver API for any detected NVIDIA GeForce GPU.
async fn check_nvidia_gpu_update(
    gpus: &[(String, String)],
) -> (bool, Option<DriverUpdateItem>) {
    let nvidia_gpu = gpus.iter().find(|(name, _)| {
        let up = name.to_ascii_uppercase();
        up.contains("NVIDIA") || up.contains("GEFORCE") || up.contains("RTX") || up.contains("GTX")
    });

    let Some((gpu_name, wmi_ver)) = nvidia_gpu else {
        return (false, None);
    };

    let up_name = gpu_name.to_ascii_uppercase();
    let is_laptop =
        up_name.contains("LAPTOP") || up_name.contains("NOTEBOOK") || up_name.contains("MAX-Q");

    // NVIDIA Desktop & Notebook WHQL Game Ready drivers are unified packages across RTX/GTX GPUs
    let (psid, pfid) = if is_laptop {
        (129, 1008) // GeForce RTX 40 Series (Notebooks) unified Game Ready
    } else {
        (127, 1015) // GeForce RTX 40 Series (Desktop) unified Game Ready
    };

    let url = format!(
        "https://gfwsl.geforce.com/services_toolkit/services/com/nvidia/services/AjaxDriverService.php?func=DriverManualLookup&psid={}&pfid={}&osID=57&languageCode=1046&isWHQL=1&dch=1&upCRD=0&dtcid=1&sort1=0&numberOfResults=1",
        psid, pfid
    );

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
    {
        Ok(c) => c,
        Err(_) => return (false, None),
    };

    let resp = match client
        .get(&url)
        .header(USER_AGENT, "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return (false, None),
    };

    let json: Value = match resp.json().await {
        Ok(j) => j,
        Err(_) => return (false, None),
    };

    let info = &json["IDS"][0]["downloadInfo"];
    let latest_ver_str = match info["Version"].as_str() {
        Some(s) if !s.trim().is_empty() => s.trim().to_string(),
        _ => return (false, None),
    };
    let download_url = info["DownloadURL"].as_str().map(|s| s.trim().to_string());
    let release_date = info["ReleaseDateTime"]
        .as_str()
        .map(|s| s.trim().to_string());
    let size_mb = info["DownloadURLFileSize"]
        .as_str()
        .map(parse_size_mb_text)
        .unwrap_or(0.0);

    let installed = parse_nvidia_public_version(wmi_ver);
    let latest_pair = parse_simple_version_pair(&latest_ver_str);

    let needs_update = match (installed.as_ref(), latest_pair) {
        (Some((imaj, imin, _)), Some((lmaj, lmin))) => (lmaj, lmin) > (*imaj, *imin),
        _ => false,
    };

    if needs_update {
        let cur_label = installed.map(|(_, _, s)| s).unwrap_or_else(|| wmi_ver.clone());
        return (
            true,
            Some(DriverUpdateItem {
                id: format!("nvidia-grd-{}", latest_ver_str),
                name: format!("NVIDIA GeForce Game Ready ({})", gpu_name),
                category: "GPU".to_string(),
                manufacturer: "NVIDIA".to_string(),
                current_version: Some(cur_label),
                available_version: latest_ver_str,
                release_date,
                size_mb,
                source: "nvidia_official".to_string(),
                download_url,
                wua_update_id: None,
                is_bios_firmware: false,
                notes: Some(
                    "Driver oficial WHQL Game Ready direto dos servidores da NVIDIA.".to_string(),
                ),
            }),
        );
    }

    (true, None)
}

/// Checks ASUS official public BIOS JSON API when motherboard is ASUS.
async fn check_asus_bios_online(
    clean_model: &str,
    current_bios_ver: &str,
) -> Option<(String, String, Option<String>, Option<String>, Option<String>)> {
    // Returns (status, latest_ver, latest_date, notes, download_url)
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(9))
        .build()
        .ok()?;

    let encoded = url_encode_simple(clean_model);
    let url = format!(
        "https://www.asus.com/support/api/product.asmx/GetPDBIOS?website=global&model={}",
        encoded
    );

    let resp = client
        .get(&url)
        .header(USER_AGENT, "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
        .send()
        .await
        .ok()?;

    if !resp.status().is_success() {
        return None;
    }

    let json: Value = resp.json().await.ok()?;
    let files = json["Result"]["Obj"][0]["Files"].as_array()?;
    if files.is_empty() {
        return None;
    }

    // Prefer first stable (non-beta) BIOS; fallback to newest entry
    let chosen = files
        .iter()
        .find(|f| {
            let title = f["Title"].as_str().unwrap_or("").to_ascii_lowercase();
            let desc = f["Description"].as_str().unwrap_or("").to_ascii_lowercase();
            !title.contains("beta") && !desc.contains("beta version")
        })
        .unwrap_or(&files[0]);

    let latest_ver = chosen["Version"].as_str()?.trim().to_string();
    if latest_ver.is_empty() {
        return None;
    }
    let latest_date = chosen["ReleaseDate"]
        .as_str()
        .map(|s| s.trim().replace('/', "-"));
    let notes = chosen["Description"]
        .as_str()
        .map(|s| {
            s.replace("<br/>", " ")
                .replace("<br>", " ")
                .replace('\r', " ")
                .replace('\n', " ")
                .trim()
                .chars()
                .take(220)
                .collect::<String>()
        })
        .filter(|s| !s.is_empty());
    let dl_url = chosen["DownloadUrl"]["Global"]
        .as_str()
        .or_else(|| chosen["DownloadUrl"]["China"].as_str())
        .map(|s| s.trim().to_string());

    // Compare ASUS numeric BIOS version (e.g. "3402" vs "3645")
    let extract_num = |s: &str| -> Option<u32> {
        let digits: String = s.chars().filter(|c| c.is_ascii_digit()).collect();
        if digits.is_empty() {
            None
        } else {
            digits.parse::<u32>().ok()
        }
    };

    let status = match (extract_num(current_bios_ver), extract_num(&latest_ver)) {
        (Some(cur), Some(lat)) => {
            if lat > cur {
                "update_available"
            } else {
                "up_to_date"
            }
        }
        _ => {
            if latest_ver.eq_ignore_ascii_case(current_bios_ver) {
                "up_to_date"
            } else {
                "update_available"
            }
        }
    };

    Some((status.to_string(), latest_ver, latest_date, notes, dl_url))
}

/// Avisa o front sobre cada etapa da varredura (evento "driver-scan-step").
fn emit_scan_step(app: &AppHandle, step: &str, state: &str, detail: Option<String>) {
    let _ = app.emit(
        "driver-scan-step",
        DriverScanStep { step: step.to_string(), state: state.to_string(), detail },
    );
}

pub async fn scan_drivers_and_bios(app: &AppHandle) -> Result<DriverBiosScanReport, String> {
    emit_scan_step(app, "local", "running", None);
    emit_log(
        app,
        "info",
        "Drivers & BIOS",
        "Lendo informações de BIOS, placa-mãe e drivers instalados...",
    );

    let local = match tokio::task::spawn_blocking(scan_local_bios_and_drivers).await {
        Ok(Ok(l)) => l,
        Ok(Err(e)) => {
            emit_scan_step(app, "local", "error", Some(e.clone()));
            return Err(e);
        }
        Err(e) => {
            let msg = format!("Erro na thread de leitura local: {}", e);
            emit_scan_step(app, "local", "error", Some(msg.clone()));
            return Err(msg);
        }
    };
    emit_scan_step(app, "local", "done", Some(format!("{} {}", local.mb_vendor, local.mb_model).trim().to_string()));

    let clean_model = clean_motherboard_model(&local.mb_vendor, &local.mb_model);
    let support_url = build_manufacturer_support_url(&local.mb_vendor, &clean_model);
    let bios_age_days = compute_age_days(&local.bios_date);

    emit_log(
        app,
        "info",
        "Drivers & BIOS",
        "Consultando Windows Update (drivers + firmware UEFI), NVIDIA e fabricante da placa-mãe...",
    );

    // Run WUA driver search, NVIDIA online API, and ASUS BIOS API in parallel!
    let is_asus = local.mb_vendor.to_ascii_uppercase().contains("ASUS");
    emit_scan_step(app, "windows_update", "running", None);
    emit_scan_step(app, "nvidia", "running", None);
    emit_scan_step(app, "motherboard", if is_asus { "running" } else { "skipped" }, None);
    let wua_fut = async {
        let r = tokio::task::spawn_blocking(query_windows_update_drivers).await;
        let ok = matches!(r, Ok(Ok(_)));
        emit_scan_step(app, "windows_update", if ok { "done" } else { "error" }, None);
        r
    };
    let nvidia_fut = async {
        let r = check_nvidia_gpu_update(&local.gpus).await;
        emit_scan_step(app, "nvidia", if r.0 { "done" } else { "skipped" }, None);
        r
    };
    let asus_model = clean_model.clone();
    let cur_bios_ver = local.bios_version.clone();
    let asus_fut = async move {
        if is_asus {
            let r = check_asus_bios_online(&asus_model, &cur_bios_ver).await;
            emit_scan_step(app, "motherboard", "done", None);
            r
        } else {
            None
        }
    };

    let (wua_join, (gpu_checked_ok, nvidia_update), asus_bios) =
        tokio::join!(wua_fut, nvidia_fut, asus_fut);

    let (wua_checked_ok, wua_error, mut pending_updates) = match wua_join {
        Ok(Ok(list)) => (true, None, list),
        Ok(Err(e)) => (false, Some(e), Vec::new()),
        Err(e) => (false, Some(e.to_string()), Vec::new()),
    };

    // Put NVIDIA official Game Ready update at the top if newer than installed
    if let Some(nv) = nvidia_update {
        // Avoid duplicating an older Windows Update NVIDIA display driver if official Game Ready is newer
        pending_updates.retain(|u| !(u.category == "GPU" && u.manufacturer.to_ascii_uppercase().contains("NVIDIA")));
        pending_updates.insert(0, nv);
    }

    // Determine real BIOS update status (priority: 1. WUA Firmware Capsule -> 2. ASUS API -> 3. Age heuristic)
    let wua_bios_item = pending_updates.iter().find(|u| u.is_bios_firmware).cloned();

    let bios = if let Some(fw) = wua_bios_item {
        BiosUpdateInfo {
            motherboard_vendor: local.mb_vendor,
            motherboard_model: local.mb_model,
            clean_model,
            bios_vendor: local.bios_vendor,
            current_version: local.bios_version,
            release_date: local.bios_date,
            age_days: bios_age_days,
            bios_mode: local.bios_mode,
            secure_boot_enabled: local.secure_boot,
            tpm_present: local.tpm_present,
            tpm_version: local.tpm_version,
            status: "update_available".to_string(),
            check_source: "windows_update_capsule".to_string(),
            latest_version: Some(fw.available_version.clone()),
            latest_date: fw.release_date.clone(),
            latest_notes: fw.notes.clone().or_else(|| Some(fw.name.clone())),
            download_url: None,
            support_page_url: support_url,
            wua_update_id: fw.wua_update_id.clone(),
            summary_message: format!(
                "Atualização oficial de BIOS/Firmware UEFI disponível via Windows Update ({})!",
                fw.name
            ),
        }
    } else if let Some((st, lat_ver, lat_date, lat_notes, dl_url)) = asus_bios {
        let msg = if st == "update_available" {
            format!(
                "Nova BIOS oficial ASUS {} encontrada (sua atual: {}).",
                lat_ver, local.bios_version
            )
        } else {
            format!(
                "Sua BIOS ASUS {} já está na versão mais recente publicada ({}).",
                local.bios_version, lat_ver
            )
        };
        BiosUpdateInfo {
            motherboard_vendor: local.mb_vendor,
            motherboard_model: local.mb_model,
            clean_model,
            bios_vendor: local.bios_vendor,
            current_version: local.bios_version,
            release_date: local.bios_date,
            age_days: bios_age_days,
            bios_mode: local.bios_mode,
            secure_boot_enabled: local.secure_boot,
            tpm_present: local.tpm_present,
            tpm_version: local.tpm_version,
            status: st,
            check_source: "asus_api".to_string(),
            latest_version: Some(lat_ver),
            latest_date: lat_date,
            latest_notes: lat_notes,
            download_url: dl_url,
            support_page_url: support_url,
            wua_update_id: None,
            summary_message: msg,
        }
    } else {
        let (status, msg) = match bios_age_days {
            Some(days) if days >= 365 => {
                let years = days as f64 / 365.25;
                (
                    "check_recommended".to_string(),
                    format!(
                        "BIOS {} tem {:.1} ano(s) ({}). Nenhum firmware pendente no Windows Update — recomenda-se conferir se há versão mais nova no site oficial da {}.",
                        local.bios_version, years, local.bios_date, local.mb_vendor
                    ),
                )
            }
            Some(_) => (
                "recent".to_string(),
                format!(
                    "BIOS {} é recente ({}) e não há atualização de firmware pendente no Windows Update.",
                    local.bios_version, local.bios_date
                ),
            ),
            None => (
                "check_recommended".to_string(),
                format!(
                    "BIOS {} detectada. Confira no site oficial do fabricante se existe revisão mais recente.",
                    local.bios_version
                ),
            ),
        };

        BiosUpdateInfo {
            motherboard_vendor: local.mb_vendor,
            motherboard_model: local.mb_model,
            clean_model,
            bios_vendor: local.bios_vendor,
            current_version: local.bios_version,
            release_date: local.bios_date,
            age_days: bios_age_days,
            bios_mode: local.bios_mode,
            secure_boot_enabled: local.secure_boot,
            tpm_present: local.tpm_present,
            tpm_version: local.tpm_version,
            status,
            check_source: "age_heuristic".to_string(),
            latest_version: None,
            latest_date: None,
            latest_notes: None,
            download_url: None,
            support_page_url: support_url,
            wua_update_id: None,
            summary_message: msg,
        }
    };

    emit_log(
        app,
        "success",
        "Drivers & BIOS",
        format!(
            "Verificação concluída: {} atualização(ões) de driver/firmware encontrada(s) · BIOS {} ({}).",
            pending_updates.len(),
            bios.current_version,
            bios.release_date
        ),
    );

    Ok(DriverBiosScanReport {
        bios,
        pending_updates,
        installed_drivers: local.installed_drivers,
        wua_checked_ok,
        wua_error,
        gpu_checked_ok,
        scanned_at: Local::now().format("%H:%M:%S").to_string(),
    })
}

fn is_current_process_admin() -> bool {
    let out = Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    match out {
        Ok(o) => String::from_utf8_lossy(&o.stdout)
            .trim()
            .eq_ignore_ascii_case("true"),
        Err(_) => false,
    }
}

/// Downloads and installs selected Windows Update driver/firmware packages via WUA COM API.
pub fn install_windows_driver_updates(app: &AppHandle, update_ids: Vec<String>) -> TaskResult {
    if !is_current_process_admin() {
        let msg = "Instalar drivers do Windows Update exige executar o ForgePC como Administrador (clique no botão 'Admin' na barra superior).".to_string();
        emit_log(app, "warn", "Drivers & BIOS", &msg);
        return TaskResult {
            ok: false,
            message: msg,
            detail: None,
        };
    }

    emit_log(
        app,
        "info",
        "Drivers & BIOS",
        format!(
            "Baixando e instalando {} driver(s) oficial(is) via Windows Update...",
            if update_ids.is_empty() {
                "todos os".to_string()
            } else {
                update_ids.len().to_string()
            }
        ),
    );

    let ids_literal = update_ids
        .iter()
        .map(|id| format!("'{}'", id.replace('\'', "")))
        .collect::<Vec<_>>()
        .join(",");

    let ps = format!(
        r#"
$ErrorActionPreference = 'Stop'
$wantedIds = @({ids})
$session = New-Object -ComObject Microsoft.Update.Session
$searcher = $session.CreateUpdateSearcher()
$searcher.Online = $true
$res = $searcher.Search("IsInstalled=0 and Type='Driver' and IsHidden=0")

$toInstall = New-Object -ComObject Microsoft.Update.UpdateColl
for ($i = 0; $i -lt $res.Updates.Count; $i++) {{
    $u = $res.Updates.Item($i)
    if ($wantedIds.Count -eq 0 -or $wantedIds -contains $u.Identity.UpdateID) {{
        if (-not $u.EulaAccepted) {{ $u.AcceptEula() }}
        [void]$toInstall.Add($u)
    }}
}}

if ($toInstall.Count -eq 0) {{
    @{{ ok = $true; installed = 0; failed = 0; rebootRequired = $false; message = "Nenhum driver pendente correspondente encontrado." }} | ConvertTo-Json -Compress
    exit 0
}}

$downloader = $session.CreateUpdateDownloader()
$downloader.Updates = $toInstall
$dlRes = $downloader.Download()

$installer = $session.CreateUpdateInstaller()
$installer.Updates = $toInstall
$instRes = $installer.Install()

$installed = 0
$failed = 0
for ($i = 0; $i -lt $toInstall.Count; $i++) {{
    $ur = $instRes.GetUpdateResult($i)
    if ($ur.ResultCode -eq 2 -or $ur.ResultCode -eq 3) {{ $installed++ }} else {{ $failed++ }}
}}

@{{
    ok = ($installed -gt 0 -and $failed -eq 0)
    installed = $installed
    failed = $failed
    resultCode = [int]$instRes.ResultCode
    rebootRequired = [bool]$instRes.RebootRequired
    message = "$installed driver(s) instalado(s)" + $(if ($failed -gt 0) {{ ", $failed falha(s)" }} else {{ "" }}) + $(if ($instRes.RebootRequired) {{ " (reinicialização recomendada)." }} else {{ "." }})
}} | ConvertTo-Json -Compress
"#,
        ids = ids_literal
    );

    match run_ps_json(&ps) {
        Ok(val) => {
            let ok = val["ok"].as_bool().unwrap_or(false);
            let msg = val["message"]
                .as_str()
                .unwrap_or("Operação de driver concluída.")
                .to_string();
            emit_log(
                app,
                if ok { "success" } else { "warn" },
                "Drivers & BIOS",
                &msg,
            );
            TaskResult {
                ok,
                message: msg,
                detail: None,
            }
        }
        Err(e) => {
            let msg = format!("Falha ao instalar driver via Windows Update: {}", e);
            emit_log(app, "error", "Drivers & BIOS", &msg);
            TaskResult {
                ok: false,
                message: msg,
                detail: None,
            }
        }
    }
}

/// Streams an official driver installer (e.g. NVIDIA Game Ready WHQL) and launches it.
pub async fn download_and_run_driver_installer(
    app: &AppHandle,
    driver_id: &str,
    name: &str,
    url: &str,
    version: &str,
) -> TaskResult {
    let paths = match get_portable_paths() {
        Ok(p) => p,
        Err(e) => {
            return TaskResult {
                ok: false,
                message: e,
                detail: None,
            };
        }
    };

    let safe_ver: String = version
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-' || *c == '_')
        .collect();
    let filename = url
        .rsplit('/')
        .next()
        .filter(|s| s.ends_with(".exe") || s.ends_with(".msi"))
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("driver_{}.exe", safe_ver));

    let dest_path = std::path::Path::new(&paths.downloads_dir).join(&filename);
    let temp_path = std::path::Path::new(&paths.downloads_dir).join(format!("{}.part", filename));

    emit_log(
        app,
        "info",
        "Drivers & BIOS",
        format!("Baixando instalador oficial {} ({})...", name, filename),
    );

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(1800))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return TaskResult {
                ok: false,
                message: format!("Erro ao inicializar cliente HTTP: {}", e),
                detail: None,
            };
        }
    };

    let resp = match client
        .get(url)
        .header(USER_AGENT, "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => {
            return TaskResult {
                ok: false,
                message: format!("Servidor retornou HTTP {} ao baixar driver.", r.status()),
                detail: None,
            };
        }
        Err(e) => {
            return TaskResult {
                ok: false,
                message: format!("Falha ao baixar driver: {}", e),
                detail: None,
            };
        }
    };

    let total_bytes = resp.content_length().unwrap_or(0);
    let total_mb = total_bytes as f64 / 1_048_576.0;

    let mut file = match File::create(&temp_path) {
        Ok(f) => f,
        Err(e) => {
            return TaskResult {
                ok: false,
                message: format!("Falha ao criar arquivo de download: {}", e),
                detail: None,
            };
        }
    };

    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 255;

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                let _ = std::fs::remove_file(&temp_path);
                return TaskResult {
                    ok: false,
                    message: format!("Download interrompido: {}", e),
                    detail: None,
                };
            }
        };
        if let Err(e) = file.write_all(&chunk) {
            let _ = std::fs::remove_file(&temp_path);
            return TaskResult {
                ok: false,
                message: format!("Erro ao gravar instalador: {}", e),
                detail: None,
            };
        }
        downloaded += chunk.len() as u64;
        let pct = if total_bytes > 0 {
            ((downloaded as f64 / total_bytes as f64) * 100.0).min(99.0) as u8
        } else {
            50
        };
        if pct != last_pct {
            last_pct = pct;
            let _ = app.emit(
                "driver-download-progress",
                DriverDownloadProgress {
                    driver_id: driver_id.to_string(),
                    percent: pct,
                    downloaded_mb: downloaded as f64 / 1_048_576.0,
                    total_mb,
                    stage: "downloading".to_string(),
                },
            );
        }
    }

    drop(file);
    let _ = std::fs::remove_file(&dest_path);
    if let Err(e) = std::fs::rename(&temp_path, &dest_path) {
        return TaskResult {
            ok: false,
            message: format!("Erro ao finalizar arquivo do instalador: {}", e),
            detail: None,
        };
    }

    let _ = app.emit(
        "driver-download-progress",
        DriverDownloadProgress {
            driver_id: driver_id.to_string(),
            percent: 100,
            downloaded_mb: downloaded as f64 / 1_048_576.0,
            total_mb: if total_mb > 0.0 {
                total_mb
            } else {
                downloaded as f64 / 1_048_576.0
            },
            stage: "launching".to_string(),
        },
    );

    emit_log(
        app,
        "success",
        "Drivers & BIOS",
        format!("Download concluído! Abrindo instalador oficial: {}", dest_path.display()),
    );

    // Launch official driver installer (triggers UAC natively via ShellExecute / cmd start)
    let launch_res = Command::new("cmd")
        .args(["/C", "start", "", &dest_path.to_string_lossy()])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();

    match launch_res {
        Ok(_) => {
            let _ = app.emit(
                "driver-download-progress",
                DriverDownloadProgress {
                    driver_id: driver_id.to_string(),
                    percent: 100,
                    downloaded_mb: downloaded as f64 / 1_048_576.0,
                    total_mb,
                    stage: "done".to_string(),
                },
            );
            TaskResult {
                ok: true,
                message: format!(
                    "Instalador oficial {} aberto! Siga os passos na janela da {}.",
                    version,
                    if name.to_ascii_uppercase().contains("NVIDIA") {
                        "NVIDIA"
                    } else {
                        "fabricante"
                    }
                ),
                detail: Some(dest_path.to_string_lossy().to_string()),
            }
        }
        Err(e) => TaskResult {
            ok: false,
            message: format!("Baixado em {}, mas falhou ao abrir: {}", dest_path.display(), e),
            detail: None,
        },
    }
}
