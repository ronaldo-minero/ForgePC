use crate::models::{DiskHealthScanResult, DiskSmartReport, SmartAttribute};
use chrono::Local;
use serde_json::Value;
use std::collections::HashMap;
use std::ffi::c_void;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::process::CommandExt;
use std::process::Command;

const CREATE_NO_WINDOW: u32 = 0x08000000;
const INVALID_HANDLE_VALUE: isize = -1;
const GENERIC_READ: u32 = 0x8000_0000;
const GENERIC_WRITE: u32 = 0x4000_0000;
const FILE_SHARE_READ: u32 = 0x0000_0001;
const FILE_SHARE_WRITE: u32 = 0x0000_0002;
const OPEN_EXISTING: u32 = 3;
const ERROR_ACCESS_DENIED: u32 = 5;

const IOCTL_STORAGE_QUERY_PROPERTY: u32 = 0x002D_1400;
const SMART_RCV_DRIVE_DATA: u32 = 0x0007_C088;
const IOCTL_ATA_PASS_THROUGH: u32 = 0x0004_D02C;
const IOCTL_SCSI_PASS_THROUGH_DIRECT: u32 = 0x0004_D014;

const STORAGE_DEVICE_PROTOCOL_SPECIFIC_PROPERTY: u32 = 49;
const STORAGE_DEVICE_TEMPERATURE_PROPERTY: u32 = 52;
const PROPERTY_STANDARD_QUERY: u32 = 0;
const PROTOCOL_TYPE_NVME: u32 = 3;
const NVME_DATA_TYPE_LOG_PAGE: u32 = 2;
const NVME_LOG_PAGE_HEALTH_INFO: u32 = 2;

const ATA_FLAGS_DATA_IN: u16 = 0x02;
const SCSI_IOCTL_DATA_IN: u8 = 1;

const SMART_CMD: u8 = 0xB0;
const ID_CMD: u8 = 0xEC;
const READ_ATTRIBUTES: u8 = 0xD0;
const READ_THRESHOLDS: u8 = 0xD1;
const SMART_CYL_LOW: u8 = 0x4F;
const SMART_CYL_HI: u8 = 0xC2;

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

    fn DeviceIoControl(
        h_device: *mut c_void,
        dw_io_control_code: u32,
        lp_in_buffer: *const c_void,
        n_in_buffer_size: u32,
        lp_out_buffer: *mut c_void,
        n_out_buffer_size: u32,
        lp_bytes_returned: *mut u32,
        lp_overlapped: *mut c_void,
    ) -> i32;

    fn CloseHandle(h_object: *mut c_void) -> i32;
    fn GetLastError() -> u32;
}

struct SafeHandle(*mut c_void);

impl Drop for SafeHandle {
    fn drop(&mut self) {
        if !self.0.is_null() && self.0 as isize != INVALID_HANDLE_VALUE {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}

fn to_wide_null(s: &str) -> Vec<u16> {
    std::ffi::OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn open_physical_drive(device_path: &str, access: u32) -> Result<SafeHandle, u32> {
    let wide = to_wide_null(device_path);
    let h = unsafe {
        CreateFileW(
            wide.as_ptr(),
            access,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            std::ptr::null(),
            OPEN_EXISTING,
            0,
            0,
        )
    };
    if h == 0 || h == INVALID_HANDLE_VALUE {
        Err(unsafe { GetLastError() })
    } else {
        Ok(SafeHandle(h as *mut c_void))
    }
}

fn write_u32_le(buf: &mut [u8], offset: usize, val: u32) {
    buf[offset..offset + 4].copy_from_slice(&val.to_le_bytes());
}

fn read_u16_le(buf: &[u8], offset: usize) -> u16 {
    if offset + 2 > buf.len() {
        return 0;
    }
    u16::from_le_bytes([buf[offset], buf[offset + 1]])
}

fn read_u32_le(buf: &[u8], offset: usize) -> u32 {
    if offset + 4 > buf.len() {
        return 0;
    }
    u32::from_le_bytes([
        buf[offset],
        buf[offset + 1],
        buf[offset + 2],
        buf[offset + 3],
    ])
}

fn read_u64_le(buf: &[u8], offset: usize) -> u64 {
    if offset + 8 > buf.len() {
        return 0;
    }
    u64::from_le_bytes([
        buf[offset],
        buf[offset + 1],
        buf[offset + 2],
        buf[offset + 3],
        buf[offset + 4],
        buf[offset + 5],
        buf[offset + 6],
        buf[offset + 7],
    ])
}

fn read_u48_le(buf: &[u8], offset: usize) -> u64 {
    if offset + 6 > buf.len() {
        return 0;
    }
    let mut b = [0u8; 8];
    b[..6].copy_from_slice(&buf[offset..offset + 6]);
    u64::from_le_bytes(b)
}

fn fmt_raw_hex(v: u64) -> String {
    format!("{:012X}", v & 0x0000_FFFF_FFFF_FFFF)
}

fn fmt_int_pt(v: u64) -> String {
    let s = v.to_string();
    let mut out = String::with_capacity(s.len() + s.len() / 3);
    for (i, ch) in s.chars().rev().enumerate() {
        if i > 0 && i % 3 == 0 {
            out.push('.');
        }
        out.push(ch);
    }
    out.chars().rev().collect()
}

fn fmt_hours_pt(hours: u64) -> String {
    let days = hours / 24;
    if days >= 365 {
        let years = (days as f64) / 365.0;
        format!("{} h (~{:.1} anos)", fmt_int_pt(hours), years)
    } else if days >= 2 {
        format!("{} h ({} dias)", fmt_int_pt(hours), fmt_int_pt(days))
    } else {
        format!("{} h", fmt_int_pt(hours))
    }
}

fn fmt_gb_tb(gb: f64) -> String {
    if gb >= 1024.0 {
        format!("{:.2} TB", gb / 1024.0)
    } else if gb >= 10.0 {
        format!("{:.1} GB", gb)
    } else {
        format!("{:.2} GB", gb)
    }
}

fn status_rank(status: &str) -> u8 {
    match status {
        "bad" => 3,
        "caution" => 2,
        "good" => 1,
        _ => 0,
    }
}

fn worst_status<'a>(a: &'a str, b: &'a str) -> &'a str {
    if status_rank(a) >= status_rank(b) {
        a
    } else {
        b
    }
}

pub fn health_status_label(status: &str) -> String {
    match status {
        "good" => "Saudável".into(),
        "caution" => "Alerta".into(),
        "bad" => "Crítico".into(),
        _ => "Desconhecido".into(),
    }
}

pub fn evaluate_temp_status(temp_c: Option<i32>, is_hdd: bool) -> String {
    match temp_c {
        None => "unknown".into(),
        Some(t) => {
            let warn = if is_hdd { 50 } else { 60 };
            let crit = if is_hdd { 60 } else { 70 };
            if t >= crit {
                "bad".into()
            } else if t >= warn {
                "caution".into()
            } else {
                "good".into()
            }
        }
    }
}

// ============================================================
// Native NVMe IOCTL_STORAGE_QUERY_PROPERTY (Works even without Admin!)
// ============================================================

fn query_nvme_health_log(device_path: &str) -> Result<[u8; 512], u32> {
    let handle = open_physical_drive(device_path, 0)
        .or_else(|_| open_physical_drive(device_path, GENERIC_READ))
        .or_else(|_| open_physical_drive(device_path, GENERIC_READ | GENERIC_WRITE))?;

    const HEADER_SIZE: usize = 8; // PropertyId (4) + QueryType (4)
    const PROTO_DATA_SIZE: usize = 40; // sizeof(STORAGE_PROTOCOL_SPECIFIC_DATA)
    const PAYLOAD_SIZE: usize = 512;
    let total_size = HEADER_SIZE + PROTO_DATA_SIZE + PAYLOAD_SIZE;

    let mut buf = vec![0u8; total_size];
    write_u32_le(&mut buf, 0, STORAGE_DEVICE_PROTOCOL_SPECIFIC_PROPERTY);
    write_u32_le(&mut buf, 4, PROPERTY_STANDARD_QUERY);
    write_u32_le(&mut buf, 8, PROTOCOL_TYPE_NVME);
    write_u32_le(&mut buf, 12, NVME_DATA_TYPE_LOG_PAGE);
    write_u32_le(&mut buf, 16, NVME_LOG_PAGE_HEALTH_INFO);
    write_u32_le(&mut buf, 20, 0);
    write_u32_le(&mut buf, 24, PROTO_DATA_SIZE as u32);
    write_u32_le(&mut buf, 28, PAYLOAD_SIZE as u32);

    let mut bytes_returned: u32 = 0;
    let ok = unsafe {
        DeviceIoControl(
            handle.0,
            IOCTL_STORAGE_QUERY_PROPERTY,
            buf.as_ptr() as *const c_void,
            total_size as u32,
            buf.as_mut_ptr() as *mut c_void,
            total_size as u32,
            &mut bytes_returned,
            std::ptr::null_mut(),
        )
    };

    if ok == 0 {
        return Err(unsafe { GetLastError() });
    }

    let data_offset = HEADER_SIZE + read_u32_le(&buf, 24) as usize;
    let data_len = read_u32_le(&buf, 28) as usize;
    if data_len < 192 || data_offset + PAYLOAD_SIZE > buf.len() {
        return Err(13); // ERROR_INVALID_DATA
    }

    let mut out = [0u8; 512];
    out.copy_from_slice(&buf[data_offset..data_offset + PAYLOAD_SIZE]);
    Ok(out)
}

fn query_storage_temperature_property(device_path: &str) -> Option<i32> {
    let handle = open_physical_drive(device_path, 0)
        .or_else(|_| open_physical_drive(device_path, GENERIC_READ))
        .ok()?;

    let mut in_buf = [0u8; 12];
    write_u32_le(&mut in_buf, 0, STORAGE_DEVICE_TEMPERATURE_PROPERTY);
    write_u32_le(&mut in_buf, 4, PROPERTY_STANDARD_QUERY);

    let mut out_buf = [0u8; 1024];
    let mut returned: u32 = 0;
    let ok = unsafe {
        DeviceIoControl(
            handle.0,
            IOCTL_STORAGE_QUERY_PROPERTY,
            in_buf.as_ptr() as *const c_void,
            in_buf.len() as u32,
            out_buf.as_mut_ptr() as *mut c_void,
            out_buf.len() as u32,
            &mut returned,
            std::ptr::null_mut(),
        )
    };

    if ok == 0 || (returned as usize) < 40 {
        return None;
    }

    let count = read_u16_le(&out_buf, 12) as usize;
    // STORAGE_TEMPERATURE_DATA_DESCRIPTOR:
    // Version(4) Size(4) CriticalTemp(2) WarningTemp(2) InfoCount(2) Reserved0(2) Reserved1(8) -> TemperatureInfo[0] starts at offset 24
    // Each STORAGE_TEMPERATURE_INFO: Index(2) Temperature(2 i16) OverThreshold(2) UnderThreshold(2) ... (16 bytes)
    for i in 0..count.min(8) {
        let off = 24 + i * 16;
        if off + 4 <= returned as usize {
            let t = i16::from_le_bytes([out_buf[off + 2], out_buf[off + 3]]) as i32;
            if t > 0 && t < 120 {
                return Some(t);
            }
        }
    }
    None
}

pub struct ParsedNvmeHealth {
    pub health_status: String,
    pub health_percent: u8,
    pub temperature_c: Option<i32>,
    pub power_on_count: u64,
    pub power_on_hours: u64,
    pub total_host_reads_gb: f64,
    pub total_host_writes_gb: f64,
    pub unsafe_shutdowns: u64,
    pub available_spare_percent: u8,
    pub available_spare_threshold: u8,
    pub percentage_used: u8,
    pub media_errors: u64,
    pub attributes: Vec<SmartAttribute>,
    pub alerts: Vec<String>,
}

pub fn parse_nvme_health_log(log: &[u8; 512]) -> ParsedNvmeHealth {
    let critical_warning = log[0];
    let composite_temp_k = read_u16_le(log, 1) as i32;
    let available_spare = log[3];
    let available_spare_threshold = log[4];
    let percentage_used = log[5];

    // NVMe composite temperature in Kelvin (273K = 0C often means unimplemented sensor on budget controllers)
    let mut temp_c = if composite_temp_k >= 274 && composite_temp_k <= 423 {
        Some(composite_temp_k - 273)
    } else {
        None
    };

    // Fallback: inspect NVMe Temperature Sensors 1..8 (bytes 200..216)
    if temp_c.is_none() {
        for idx in 0..8 {
            let k = read_u16_le(log, 200 + idx * 2) as i32;
            if k >= 274 && k <= 423 {
                temp_c = Some(k - 273);
                break;
            }
        }
    }

    let du_read = read_u64_le(log, 32);
    let du_written = read_u64_le(log, 48);
    let host_read_cmds = read_u64_le(log, 64);
    let host_write_cmds = read_u64_le(log, 80);
    let controller_busy_min = read_u64_le(log, 96);
    let power_cycles = read_u64_le(log, 112);
    let power_on_hours = read_u64_le(log, 128);
    let unsafe_shutdowns = read_u64_le(log, 144);
    let media_errors = read_u64_le(log, 160);
    let error_log_entries = read_u64_le(log, 176);

    // CrystalDiskInfo convention: 1 Data Unit = 1000 * 512 bytes = 512,000 bytes; GiB = units * 512000 / 1073741824
    let reads_gb = (du_read as f64) * 512_000.0 / 1_073_741_824.0;
    let writes_gb = (du_written as f64) * 512_000.0 / 1_073_741_824.0;

    let health_percent = 100u8.saturating_sub(percentage_used);
    let temp_status = evaluate_temp_status(temp_c, false);

    let mut alerts: Vec<String> = Vec::new();
    let mut attributes: Vec<SmartAttribute> = Vec::new();

    // 01: Critical Warning
    let (cw_status, cw_reason) = if critical_warning != 0 {
        let mut flags = Vec::new();
        if critical_warning & 0x01 != 0 {
            flags.push("reserva disponível abaixo do limite");
        }
        if critical_warning & 0x02 != 0 {
            flags.push("temperatura fora da faixa segura");
        }
        if critical_warning & 0x04 != 0 {
            flags.push("confiabilidade da mídia degradada");
        }
        if critical_warning & 0x08 != 0 {
            flags.push("mídia em modo somente leitura");
        }
        if critical_warning & 0x10 != 0 {
            flags.push("falha no backup de memória volátil");
        }
        if critical_warning & 0x20 != 0 {
            flags.push("região de memória persistente degradada");
        }
        let reason = format!(
            "Aviso crítico NVMe ativo (0x{:02X}): {}",
            critical_warning,
            if flags.is_empty() {
                "falha reportada pelo controlador".into()
            } else {
                flags.join(", ")
            }
        );
        alerts.push(reason.clone());
        ("bad", Some(reason))
    } else {
        ("good", None)
    };
    attributes.push(SmartAttribute {
        id: "01".into(),
        name: "Aviso Crítico (Critical Warning)".into(),
        current: None,
        worst: None,
        threshold: None,
        raw_value: critical_warning as u64,
        raw_hex: fmt_raw_hex(critical_warning as u64),
        display_value: if critical_warning == 0 {
            "0 (Normal)".into()
        } else {
            format!("0x{:02X} (Alerta ativo)", critical_warning)
        },
        status: cw_status.into(),
        issue_reason: cw_reason,
        is_critical: true,
    });

    // 02: Composite Temperature
    let temp_reason = match temp_status.as_str() {
        "bad" => {
            let msg = format!(
                "Temperatura crítica ({}°C) — verifique ventilação ou dissipador do NVMe.",
                temp_c.unwrap_or(0)
            );
            alerts.push(msg.clone());
            Some(msg)
        }
        "caution" => {
            let msg = format!(
                "Temperatura elevada ({}°C) — acima de 60°C reduz a vida útil do SSD.",
                temp_c.unwrap_or(0)
            );
            alerts.push(msg.clone());
            Some(msg)
        }
        _ => None,
    };
    attributes.push(SmartAttribute {
        id: "02".into(),
        name: "Temperatura Composta (Composite Temperature)".into(),
        current: None,
        worst: None,
        threshold: None,
        raw_value: composite_temp_k.max(0) as u64,
        raw_hex: fmt_raw_hex(composite_temp_k.max(0) as u64),
        display_value: match temp_c {
            Some(t) => format!("{} °C ({} K)", t, t + 273),
            None => "N/D (sensor reportou 0 °C)".into(),
        },
        status: if temp_c.is_some() {
            temp_status.clone()
        } else {
            "good".into()
        },
        issue_reason: temp_reason,
        is_critical: false,
    });

    // 03: Available Spare
    let (spare_status, spare_reason) = if available_spare < available_spare_threshold {
        let msg = format!(
            "Reserva disponível ({}%) caiu abaixo do limite mínimo ({}%).",
            available_spare, available_spare_threshold
        );
        alerts.push(msg.clone());
        ("bad", Some(msg))
    } else if available_spare <= available_spare_threshold.saturating_add(10) && available_spare < 30 {
        let msg = format!(
            "Reserva disponível baixa ({}%, limite {}%).",
            available_spare, available_spare_threshold
        );
        alerts.push(msg.clone());
        ("caution", Some(msg))
    } else {
        ("good", None)
    };
    attributes.push(SmartAttribute {
        id: "03".into(),
        name: "Reserva Disponível (Available Spare)".into(),
        current: Some(available_spare),
        worst: None,
        threshold: Some(available_spare_threshold),
        raw_value: available_spare as u64,
        raw_hex: fmt_raw_hex(available_spare as u64),
        display_value: format!("{}%", available_spare),
        status: spare_status.into(),
        issue_reason: spare_reason,
        is_critical: true,
    });

    // 04: Available Spare Threshold
    attributes.push(SmartAttribute {
        id: "04".into(),
        name: "Limite de Reserva Disponível (Available Spare Threshold)".into(),
        current: None,
        worst: None,
        threshold: None,
        raw_value: available_spare_threshold as u64,
        raw_hex: fmt_raw_hex(available_spare_threshold as u64),
        display_value: format!("{}%", available_spare_threshold),
        status: "good".into(),
        issue_reason: None,
        is_critical: false,
    });

    // 05: Percentage Used
    let (wear_status, wear_reason) = if percentage_used >= 100 {
        let msg = format!(
            "Desgaste da NAND atingiu {}% (vida útil estimada esgotada — faça backup).",
            percentage_used
        );
        alerts.push(msg.clone());
        ("bad", Some(msg))
    } else if percentage_used >= 90 {
        let msg = format!(
            "Desgaste elevado da NAND ({}% usado · apenas {}% de saúde restante).",
            percentage_used, health_percent
        );
        alerts.push(msg.clone());
        ("caution", Some(msg))
    } else {
        ("good", None)
    };
    attributes.push(SmartAttribute {
        id: "05".into(),
        name: "Porcentagem Utilizada (Percentage Used)".into(),
        current: Some(health_percent),
        worst: None,
        threshold: Some(10),
        raw_value: percentage_used as u64,
        raw_hex: fmt_raw_hex(percentage_used as u64),
        display_value: format!("{}% usado ({}% restante)", percentage_used, health_percent),
        status: wear_status.into(),
        issue_reason: wear_reason,
        is_critical: true,
    });

    // 06..0D informational counters
    attributes.push(SmartAttribute {
        id: "06".into(),
        name: "Unidades de Dados Lidas (Data Units Read)".into(),
        current: None,
        worst: None,
        threshold: None,
        raw_value: du_read,
        raw_hex: fmt_raw_hex(du_read),
        display_value: fmt_gb_tb(reads_gb),
        status: "good".into(),
        issue_reason: None,
        is_critical: false,
    });
    attributes.push(SmartAttribute {
        id: "07".into(),
        name: "Unidades de Dados Gravadas (Data Units Written)".into(),
        current: None,
        worst: None,
        threshold: None,
        raw_value: du_written,
        raw_hex: fmt_raw_hex(du_written),
        display_value: fmt_gb_tb(writes_gb),
        status: "good".into(),
        issue_reason: None,
        is_critical: false,
    });
    attributes.push(SmartAttribute {
        id: "08".into(),
        name: "Comandos de Leitura do Host (Host Read Commands)".into(),
        current: None,
        worst: None,
        threshold: None,
        raw_value: host_read_cmds,
        raw_hex: fmt_raw_hex(host_read_cmds),
        display_value: fmt_int_pt(host_read_cmds),
        status: "good".into(),
        issue_reason: None,
        is_critical: false,
    });
    attributes.push(SmartAttribute {
        id: "09".into(),
        name: "Comandos de Gravação do Host (Host Write Commands)".into(),
        current: None,
        worst: None,
        threshold: None,
        raw_value: host_write_cmds,
        raw_hex: fmt_raw_hex(host_write_cmds),
        display_value: fmt_int_pt(host_write_cmds),
        status: "good".into(),
        issue_reason: None,
        is_critical: false,
    });
    attributes.push(SmartAttribute {
        id: "0A".into(),
        name: "Tempo Ocupado do Controlador (Controller Busy Time)".into(),
        current: None,
        worst: None,
        threshold: None,
        raw_value: controller_busy_min,
        raw_hex: fmt_raw_hex(controller_busy_min),
        display_value: format!("{} min", fmt_int_pt(controller_busy_min)),
        status: "good".into(),
        issue_reason: None,
        is_critical: false,
    });
    attributes.push(SmartAttribute {
        id: "0B".into(),
        name: "Ciclos de Energia (Power Cycles)".into(),
        current: None,
        worst: None,
        threshold: None,
        raw_value: power_cycles,
        raw_hex: fmt_raw_hex(power_cycles),
        display_value: format!("{} vezes", fmt_int_pt(power_cycles)),
        status: "good".into(),
        issue_reason: None,
        is_critical: false,
    });
    attributes.push(SmartAttribute {
        id: "0C".into(),
        name: "Horas Ligado (Power On Hours)".into(),
        current: None,
        worst: None,
        threshold: None,
        raw_value: power_on_hours,
        raw_hex: fmt_raw_hex(power_on_hours),
        display_value: fmt_hours_pt(power_on_hours),
        status: "good".into(),
        issue_reason: None,
        is_critical: false,
    });
    attributes.push(SmartAttribute {
        id: "0D".into(),
        name: "Desligamentos Inesperados (Unsafe Shutdowns)".into(),
        current: None,
        worst: None,
        threshold: None,
        raw_value: unsafe_shutdowns,
        raw_hex: fmt_raw_hex(unsafe_shutdowns),
        display_value: format!("{} vezes", fmt_int_pt(unsafe_shutdowns)),
        status: "good".into(),
        issue_reason: None,
        is_critical: false,
    });

    // 0E: Media and Data Integrity Errors
    let (media_status, media_reason) = if media_errors > 0 {
        let msg = format!(
            "{} erro(s) de mídia e integridade de dados detectados na NAND (risco de corrupção).",
            fmt_int_pt(media_errors)
        );
        alerts.push(msg.clone());
        ("bad", Some(msg))
    } else {
        ("good", None)
    };
    attributes.push(SmartAttribute {
        id: "0E".into(),
        name: "Erros de Mídia e Integridade (Media and Data Integrity Errors)".into(),
        current: None,
        worst: None,
        threshold: None,
        raw_value: media_errors,
        raw_hex: fmt_raw_hex(media_errors),
        display_value: if media_errors == 0 {
            "0 erros".into()
        } else {
            format!("{} erro(s)", fmt_int_pt(media_errors))
        },
        status: media_status.into(),
        issue_reason: media_reason,
        is_critical: true,
    });

    // 0F: Error Information Log Entries
    attributes.push(SmartAttribute {
        id: "0F".into(),
        name: "Entradas no Log de Erros (Error Information Log Entries)".into(),
        current: None,
        worst: None,
        threshold: None,
        raw_value: error_log_entries,
        raw_hex: fmt_raw_hex(error_log_entries),
        display_value: format!("{} entradas", fmt_int_pt(error_log_entries)),
        status: "good".into(),
        issue_reason: None,
        is_critical: false,
    });

    let mut overall = "good";
    for attr in &attributes {
        overall = worst_status(overall, &attr.status);
    }

    ParsedNvmeHealth {
        health_status: overall.into(),
        health_percent,
        temperature_c: temp_c,
        power_on_count: power_cycles,
        power_on_hours,
        total_host_reads_gb: (reads_gb * 10.0).round() / 10.0,
        total_host_writes_gb: (writes_gb * 10.0).round() / 10.0,
        unsafe_shutdowns,
        available_spare_percent: available_spare,
        available_spare_threshold,
        percentage_used,
        media_errors,
        attributes,
        alerts,
    }
}

// ============================================================
// Native SATA / ATA S.M.A.R.T. IOCTLs (SMART_RCV_DRIVE_DATA, ATA_PASS_THROUGH, SAT-12)
// ============================================================

fn ioctl_smart_rcv_drive_data(
    handle: *mut c_void,
    drive_index: u8,
    feature: u8,
    command: u8,
) -> Result<[u8; 512], u32> {
    // SENDCMDINPARAMS is 1-byte packed (33 bytes total)
    let mut in_buf = [0u8; 33];
    write_u32_le(&mut in_buf, 0, 512); // cBufferSize
    in_buf[4] = feature; // bFeaturesReg
    in_buf[5] = 1; // bSectorCountReg
    in_buf[6] = 1; // bSectorNumberReg
    if command == SMART_CMD {
        in_buf[7] = SMART_CYL_LOW;
        in_buf[8] = SMART_CYL_HI;
    }
    in_buf[9] = 0xA0; // bDriveHeadReg
    in_buf[10] = command; // bCommandReg
    in_buf[12] = drive_index;

    // SENDCMDOUTPARAMS is 1-byte packed (16 header + 512 data = 528 bytes)
    let mut out_buf = [0u8; 528];
    let mut returned: u32 = 0;

    let ok = unsafe {
        DeviceIoControl(
            handle,
            SMART_RCV_DRIVE_DATA,
            in_buf.as_ptr() as *const c_void,
            in_buf.len() as u32,
            out_buf.as_mut_ptr() as *mut c_void,
            out_buf.len() as u32,
            &mut returned,
            std::ptr::null_mut(),
        )
    };

    if ok == 0 {
        return Err(unsafe { GetLastError() });
    }
    if (returned as usize) < 528 {
        return Err(13);
    }

    let mut data = [0u8; 512];
    data.copy_from_slice(&out_buf[16..528]);
    Ok(data)
}

#[repr(C)]
struct AtaPassThroughEx {
    length: u16,
    ata_flags: u16,
    path_id: u8,
    target_id: u8,
    lun: u8,
    reserved_as_uchar: u8,
    data_transfer_length: u32,
    time_out_value: u32,
    reserved_as_ulong: u32,
    data_buffer_offset: usize,
    previous_task_file: [u8; 8],
    current_task_file: [u8; 8],
}

#[repr(C)]
struct AtaPassThroughWithBuf {
    header: AtaPassThroughEx,
    data: [u8; 512],
}

fn ioctl_ata_pass_through(
    handle: *mut c_void,
    feature: u8,
    command: u8,
) -> Result<[u8; 512], u32> {
    let header_len = std::mem::size_of::<AtaPassThroughEx>();
    let mut req = AtaPassThroughWithBuf {
        header: AtaPassThroughEx {
            length: header_len as u16,
            ata_flags: ATA_FLAGS_DATA_IN,
            path_id: 0,
            target_id: 0,
            lun: 0,
            reserved_as_uchar: 0,
            data_transfer_length: 512,
            time_out_value: 5,
            reserved_as_ulong: 0,
            data_buffer_offset: header_len,
            previous_task_file: [0; 8],
            current_task_file: [
                feature,
                1,
                1,
                if command == SMART_CMD { SMART_CYL_LOW } else { 0 },
                if command == SMART_CMD { SMART_CYL_HI } else { 0 },
                0xA0,
                command,
                0,
            ],
        },
        data: [0; 512],
    };

    let total_size = std::mem::size_of::<AtaPassThroughWithBuf>() as u32;
    let mut returned: u32 = 0;
    let ok = unsafe {
        DeviceIoControl(
            handle,
            IOCTL_ATA_PASS_THROUGH,
            &req as *const _ as *const c_void,
            total_size,
            &mut req as *mut _ as *mut c_void,
            total_size,
            &mut returned,
            std::ptr::null_mut(),
        )
    };

    if ok == 0 {
        return Err(unsafe { GetLastError() });
    }
    Ok(req.data)
}

#[repr(C)]
struct ScsiPassThroughDirect {
    length: u16,
    scsi_status: u8,
    path_id: u8,
    target_id: u8,
    lun: u8,
    cdb_length: u8,
    sense_info_length: u8,
    data_in: u8,
    data_transfer_length: u32,
    time_out_value: u32,
    data_buffer: *mut c_void,
    sense_info_offset: u32,
    cdb: [u8; 16],
}

#[repr(C)]
struct ScsiPassThroughDirectWithSense {
    sptd: ScsiPassThroughDirect,
    _filler: u32,
    sense: [u8; 32],
}

fn ioctl_sat12_smart(handle: *mut c_void, feature: u8, command: u8) -> Result<[u8; 512], u32> {
    let mut data = [0u8; 512];
    let sense_offset = std::mem::size_of::<ScsiPassThroughDirect>() as u32 + 4;
    let mut cdb = [0u8; 16];
    // SAT ATA PASS-THROUGH (12): op 0xA1, protocol PIO Data-In (4 << 1 = 8), t_dir=1, byt_blok=1, t_length=2 -> 0x0E
    cdb[0] = 0xA1;
    cdb[1] = 4 << 1;
    cdb[2] = 0x0E;
    cdb[3] = feature;
    cdb[4] = 1; // sector count
    cdb[5] = 1; // lba low
    if command == SMART_CMD {
        cdb[6] = SMART_CYL_LOW;
        cdb[7] = SMART_CYL_HI;
    }
    cdb[8] = 0xA0; // device
    cdb[9] = command;

    let mut req = ScsiPassThroughDirectWithSense {
        sptd: ScsiPassThroughDirect {
            length: std::mem::size_of::<ScsiPassThroughDirect>() as u16,
            scsi_status: 0,
            path_id: 0,
            target_id: 0,
            lun: 0,
            cdb_length: 12,
            sense_info_length: 32,
            data_in: SCSI_IOCTL_DATA_IN,
            data_transfer_length: 512,
            time_out_value: 5,
            data_buffer: data.as_mut_ptr() as *mut c_void,
            sense_info_offset: sense_offset,
            cdb,
        },
        _filler: 0,
        sense: [0; 32],
    };

    let size = std::mem::size_of::<ScsiPassThroughDirectWithSense>() as u32;
    let mut returned: u32 = 0;
    let ok = unsafe {
        DeviceIoControl(
            handle,
            IOCTL_SCSI_PASS_THROUGH_DIRECT,
            &req as *const _ as *const c_void,
            size,
            &mut req as *mut _ as *mut c_void,
            size,
            &mut returned,
            std::ptr::null_mut(),
        )
    };

    if ok == 0 || req.sptd.scsi_status != 0 {
        return Err(unsafe { GetLastError() });
    }
    // Verify at least one non-zero attribute ID exists
    if data[2..362].iter().all(|&b| b == 0) {
        return Err(13);
    }
    Ok(data)
}

struct AtaRawSmartData {
    values: [u8; 512],
    thresholds: Option<[u8; 512]>,
    identify: Option<[u8; 512]>,
    source: &'static str,
}

fn read_ata_smart_native(device_path: &str, device_index: u32) -> Result<AtaRawSmartData, u32> {
    let handle = open_physical_drive(device_path, GENERIC_READ | GENERIC_WRITE)
        .or_else(|e| {
            if e == ERROR_ACCESS_DENIED {
                Err(e)
            } else {
                open_physical_drive(device_path, GENERIC_READ)
            }
        })?;

    // 1) Try SMART_RCV_DRIVE_DATA
    if let Ok(values) = ioctl_smart_rcv_drive_data(handle.0, device_index as u8, READ_ATTRIBUTES, SMART_CMD) {
        if has_valid_ata_entries(&values) {
            let thresholds = ioctl_smart_rcv_drive_data(handle.0, device_index as u8, READ_THRESHOLDS, SMART_CMD).ok();
            let identify = ioctl_smart_rcv_drive_data(handle.0, device_index as u8, 0, ID_CMD).ok();
            return Ok(AtaRawSmartData {
                values,
                thresholds,
                identify,
                source: "ata_smart_ioctl",
            });
        }
    }

    // 2) Try IOCTL_ATA_PASS_THROUGH
    if let Ok(values) = ioctl_ata_pass_through(handle.0, READ_ATTRIBUTES, SMART_CMD) {
        if has_valid_ata_entries(&values) {
            let thresholds = ioctl_ata_pass_through(handle.0, READ_THRESHOLDS, SMART_CMD).ok();
            let identify = ioctl_ata_pass_through(handle.0, 0, ID_CMD).ok();
            return Ok(AtaRawSmartData {
                values,
                thresholds,
                identify,
                source: "ata_passthrough",
            });
        }
    }

    // 3) Try SAT-12 SCSI Pass-Through (USB-to-SATA bridges & StorPort)
    if let Ok(values) = ioctl_sat12_smart(handle.0, READ_ATTRIBUTES, SMART_CMD) {
        if has_valid_ata_entries(&values) {
            let thresholds = ioctl_sat12_smart(handle.0, READ_THRESHOLDS, SMART_CMD).ok();
            let identify = ioctl_sat12_smart(handle.0, 0, ID_CMD).ok();
            return Ok(AtaRawSmartData {
                values,
                thresholds,
                identify,
                source: "sat_passthrough",
            });
        }
    }

    Err(1)
}

fn has_valid_ata_entries(buf: &[u8]) -> bool {
    if buf.len() < 362 {
        return false;
    }
    for i in 0..30 {
        let off = 2 + i * 12;
        if buf[off] != 0 {
            return true;
        }
    }
    false
}

fn parse_ata_identify_features(id_buf: &[u8; 512]) -> (Option<u32>, Vec<String>) {
    let mut features = Vec::new();
    let word82 = read_u16_le(id_buf, 82 * 2);
    let word76 = read_u16_le(id_buf, 76 * 2);
    let word169 = read_u16_le(id_buf, 169 * 2);
    let word217 = read_u16_le(id_buf, 217 * 2);

    if word82 & 0x0001 != 0 {
        features.push("S.M.A.R.T.".into());
    }
    if word82 & 0x0008 != 0 {
        features.push("APM".into());
    }
    if word76 & 0x0100 != 0 {
        features.push("NCQ".into());
    }
    if word169 & 0x0001 != 0 {
        features.push("TRIM".into());
    }

    let rpm = match word217 {
        1 => Some(0), // Non-rotating media (SSD)
        0x0401..=0xFFFE => Some(word217 as u32),
        _ => None,
    };

    (rpm, features)
}

// ============================================================
// CrystalDiskInfo-Compatible ATA S.M.A.R.T. Attribute Catalog & Evaluator
// ============================================================

fn ata_attribute_name(id: u8, is_ssd: bool) -> &'static str {
    match id {
        0x01 => "Taxa de Erros de Leitura (Read Error Rate)",
        0x02 => "Desempenho de Transferência (Throughput Performance)",
        0x03 => "Tempo de Aceleração do Motor (Spin-Up Time)",
        0x04 => "Contagem de Partidas/Paradas (Start/Stop Count)",
        0x05 => "Setores Realocados (Reallocated Sectors Count)",
        0x06 => "Margem do Canal de Leitura (Read Channel Margin)",
        0x07 => "Taxa de Erros de Busca (Seek Error Rate)",
        0x08 => "Desempenho de Busca (Seek Time Performance)",
        0x09 => "Horas Ligado (Power-On Hours)",
        0x0A => "Tentativas de Aceleração (Spin Retry Count)",
        0x0B => "Tentativas de Recalibração (Recalibration Retries)",
        0x0C => "Ciclos de Energia (Power Cycle Count)",
        0x0D => "Erros de Leitura de Software (Soft Read Error Rate)",
        0xA0 => "Contagem de Setores Incorrigíveis (Uncorrectable Sector Count)",
        0xA1 => "Blocos de Reserva Válidos (Valid Spare Blocks)",
        0xA3 => "Blocos Inválidos Iniciais (Initial Invalid Blocks)",
        0xA4 => "Total de Apagamentos (Total Erase Count)",
        0xA5 => "Máximo de Apagamentos (Maximum Erase Count)",
        0xA6 => "Mínimo de Apagamentos (Minimum Erase Count)",
        0xA7 => "Média de Apagamentos (Average Erase Count)",
        0xA8 => "Erros SATA PHY (SATA PHY Error Count)",
        0xA9 => "Vida Útil Restante (Remaining Lifetime %)",
        0xAA => "Espaço Reservado Disponível (Available Reserved Space)",
        0xAB => "Falhas de Programação (Program Fail Count)",
        0xAC => "Falhas de Apagamento (Erase Fail Count)",
        0xAD => "Nivelamento de Desgaste (Wear Leveling Count)",
        0xAE => "Perdas de Energia Inesperadas (Unexpected Power Loss)",
        0xAF => "Falhas de Programação no Chip (Program Fail Count Chip)",
        0xB0 => "Falhas de Apagamento no Chip (Erase Fail Count Chip)",
        0xB1 => "Nivelamento de Desgaste (Wear Leveling Count)",
        0xB2 => "Blocos Reservados Usados no Chip (Used Reserved Block Chip)",
        0xB3 => "Blocos Reservados Usados (Used Reserved Block Count)",
        0xB4 => "Blocos Reservados Livres (Unused Reserved Block Count)",
        0xB5 => "Falhas de Programação Total (Program Fail Count Total)",
        0xB6 => "Falhas de Apagamento Total (Erase Fail Count Total)",
        0xB7 => "Blocos Defeituosos em Execução (Runtime Bad Block)",
        0xB8 => "Erro Ponta a Ponta (End-to-End Error)",
        0xBB => "Erros Incorrigíveis Reportados (Reported Uncorrectable Errors)",
        0xBC => "Tempo Limite de Comando (Command Timeout)",
        0xBD => "Gravações em Voo Alto (High Fly Writes)",
        0xBE => "Temperatura do Fluxo de Ar (Airflow Temperature)",
        0xBF => "Erros por Impacto/Choque (G-Sense Error Rate)",
        0xC0 => "Retração por Queda de Energia (Power-Off Retract Count)",
        0xC1 => "Ciclos de Carga/Descarga (Load/Unload Cycle Count)",
        0xC2 => "Temperatura (Temperature)",
        0xC3 => "ECC de Hardware Recuperado (Hardware ECC Recovered)",
        0xC4 => "Eventos de Realocação (Reallocation Event Count)",
        0xC5 => "Setores Pendentes Atuais (Current Pending Sector Count)",
        0xC6 => "Setores Incorrigíveis (Uncorrectable Sector Count)",
        0xC7 => "Erros CRC UltraDMA (UltraDMA CRC Error Count)",
        0xC8 => "Taxa de Erros de Gravação (Write Error Rate)",
        0xC9 => "Erros de Leitura Fora da Trilha (Soft Read Error Rate)",
        0xCA => {
            if is_ssd {
                "Porcentagem de Vida Útil Usada (Percent Lifetime Used)"
            } else {
                "Erros de Marcação de Endereço (Data Address Mark Errors)"
            }
        }
        0xCE => "Altura de Voo da Cabeça (Flying Height)",
        0xD2 => "Erros Recuperados por Vibração (Vibration During Write)",
        0xDC => "Deslocamento do Disco (Disk Shift)",
        0xDD => "Taxa de Erros por Impacto (G-Sense Error Rate)",
        0xDE => "Horas com Cabeça Carregada (Loaded Hours)",
        0xDF => "Tentativas de Carga/Descarga (Load/Unload Retry Count)",
        0xE0 => "Atrito de Carga (Load Friction)",
        0xE1 => "Ciclos de Carga (Load/Unload Cycle Count)",
        0xE2 => "Tempo de Carga da Cabeça (Load-In Time)",
        0xE6 => "Status de Proteção de Vida (Drive Life Protection Status)",
        0xE7 => "Vida Útil Restante do SSD (SSD Life Left)",
        0xE8 => "Espaço Reservado Disponível (Available Reserved Space)",
        0xE9 => "Indicador de Desgaste de Mídia (Media Wearout Indicator)",
        0xEA => "Contagem de Apagamentos (Average/Max Erase Count)",
        0xEB => "Recuperações de Queda de Energia (POR Recovery Count)",
        0xF0 => "Horas de Voo da Cabeça (Head Flying Hours)",
        0xF1 => "Total de Escritas do Host (Total Host Writes)",
        0xF2 => "Total de Leituras do Host (Total Host Reads)",
        0xF3 => "Total de Escritas NAND (Total NAND Writes)",
        0xF4 => "Temperatura Máxima / Média (Temperature Sensor)",
        0xF5 => "Vida Útil Restante do SSD (Remaining Drive Life)",
        0xF9 => "Escritas NAND em GiB (NAND Writes 1GiB)",
        0xFA => "Tentativas de Erro de Leitura (Read Error Retry Rate)",
        0xFE => "Proteção Contra Queda Livre (Free Fall Protection)",
        _ => "Atributo S.M.A.R.T. do Fabricante",
    }
}

pub struct ParsedAtaSmart {
    pub health_status: String,
    pub health_percent: Option<u8>,
    pub temperature_c: Option<i32>,
    pub power_on_count: Option<u64>,
    pub start_stop_count: Option<u64>,
    pub power_on_hours: Option<u64>,
    pub total_host_reads_gb: Option<f64>,
    pub total_host_writes_gb: Option<f64>,
    pub unsafe_shutdowns: Option<u64>,
    pub media_errors: Option<u64>,
    pub attributes: Vec<SmartAttribute>,
    pub alerts: Vec<String>,
}

pub fn parse_ata_smart_tables(
    values_buf: &[u8],
    thresholds_buf: Option<&[u8]>,
    is_ssd: bool,
) -> ParsedAtaSmart {
    let mut thresholds_map: HashMap<u8, u8> = HashMap::new();
    if let Some(tbuf) = thresholds_buf {
        if tbuf.len() >= 362 {
            for i in 0..30 {
                let off = 2 + i * 12;
                let id = tbuf[off];
                if id != 0 {
                    thresholds_map.insert(id, tbuf[off + 1]);
                }
            }
        }
    }

    let mut attributes = Vec::new();
    let mut alerts = Vec::new();
    let mut temperature_c: Option<i32> = None;
    let mut power_on_count: Option<u64> = None;
    let mut start_stop_count: Option<u64> = None;
    let mut power_on_hours: Option<u64> = None;
    let mut total_host_reads_gb: Option<f64> = None;
    let mut total_host_writes_gb: Option<f64> = None;
    let mut unsafe_shutdowns: Option<u64> = None;
    let mut media_errors_acc: u64 = 0;
    let mut saw_media_error_attr = false;

    // Candidate SSD remaining life % extracted from vendor-specific life attributes (priority order)
    let mut ssd_life_candidates: Vec<(u8, u8)> = Vec::new();

    if values_buf.len() >= 362 {
        for i in 0..30 {
            let off = 2 + i * 12;
            let id = values_buf[off];
            if id == 0 {
                continue;
            }
            let current = values_buf[off + 3];
            let worst = values_buf[off + 4];
            let raw = read_u48_le(values_buf, off + 5);
            let threshold = thresholds_map.get(&id).copied();
            let raw_low32 = raw & 0xFFFF_FFFF;
            let raw_low16 = raw & 0xFFFF;

            let name = ata_attribute_name(id, is_ssd);
            let mut is_critical = false;
            let mut status = "good";
            let mut issue_reason: Option<String> = None;

            // Extract summary metrics & human-readable display value
            let display_value = match id {
                0x04 => {
                    start_stop_count = Some(raw_low32);
                    format!("{} ciclos", fmt_int_pt(raw_low32))
                }
                0x09 => {
                    // Some drives store minutes/seconds in upper 16/24 bits
                    let hrs = if raw > 1_000_000 {
                        raw & 0x00FF_FFFF
                    } else {
                        raw
                    };
                    power_on_hours = Some(hrs);
                    fmt_hours_pt(hrs)
                }
                0x0C => {
                    power_on_count = Some(raw_low32);
                    format!("{} vezes", fmt_int_pt(raw_low32))
                }
                0xC2 | 0xBE => {
                    let t = (raw & 0xFF) as i32;
                    if t > 0 && t < 115 {
                        if temperature_c.is_none() || id == 0xC2 {
                            temperature_c = Some(t);
                        }
                        format!("{} °C", t)
                    } else {
                        format!("{}", raw_low16)
                    }
                }
                0xAE | 0xC0 => {
                    if unsafe_shutdowns.is_none() || id == 0xAE {
                        unsafe_shutdowns = Some(raw_low32);
                    }
                    format!("{} vezes", fmt_int_pt(raw_low32))
                }
                0xE7 => {
                    // Kingston / SandForce / Phison / SMI: Current is remaining % (1..100) or raw is % used
                    let rem = if current <= 100 && current > 0 {
                        current
                    } else if raw <= 100 {
                        100u8.saturating_sub(raw as u8)
                    } else {
                        current.min(100)
                    };
                    if is_ssd {
                        ssd_life_candidates.push((1, rem));
                    }
                    format!("{}% restante", rem)
                }
                0xE9 | 0xA9 | 0xF5 => {
                    let rem = if current <= 100 { current } else { (raw.min(100)) as u8 };
                    if is_ssd {
                        let prio = if id == 0xE9 { 2 } else { 3 };
                        ssd_life_candidates.push((prio, rem));
                    }
                    format!("{}% restante", rem)
                }
                0xCA if is_ssd => {
                    let used = if raw <= 100 {
                        raw as u8
                    } else {
                        100u8.saturating_sub(current.min(100))
                    };
                    let rem = 100u8.saturating_sub(used);
                    ssd_life_candidates.push((2, rem));
                    format!("{}% usado ({}% restante)", used, rem)
                }
                0xB1 | 0xAD if is_ssd => {
                    if current <= 100 {
                        ssd_life_candidates.push((4, current));
                    }
                    format!("{} ciclos (saúde {}%)", fmt_int_pt(raw_low32), current)
                }
                0xF1 => {
                    // Vendor conventions: GB directly if small (< 2_000_000), or 32MiB blocks / 512B LBAs if huge
                    let gb = estimate_sata_host_gb(raw);
                    if let Some(g) = gb {
                        total_host_writes_gb = Some(g);
                        fmt_gb_tb(g)
                    } else {
                        fmt_int_pt(raw)
                    }
                }
                0xF2 => {
                    let gb = estimate_sata_host_gb(raw);
                    if let Some(g) = gb {
                        total_host_reads_gb = Some(g);
                        fmt_gb_tb(g)
                    } else {
                        fmt_int_pt(raw)
                    }
                }
                0xF9 => {
                    let gb = raw as f64;
                    if total_host_writes_gb.is_none() && gb > 0.0 {
                        total_host_writes_gb = Some(gb);
                    }
                    fmt_gb_tb(gb)
                }
                0x05 | 0xC4 | 0xC5 | 0xC6 => {
                    let count = raw_low32;
                    if count == 0 {
                        "0 setores".into()
                    } else {
                        format!("{} setor(es)", fmt_int_pt(count))
                    }
                }
                0xBB | 0xBC | 0xB8 | 0xC7 | 0x0A | 0xA0 | 0xAB | 0xAC => {
                    let count = if id == 0xBC { raw_low16 } else { raw_low32 };
                    if count == 0 {
                        "0 erros".into()
                    } else {
                        format!("{} erro(s)", fmt_int_pt(count))
                    }
                }
                _ => fmt_int_pt(raw),
            };

            // CrystalDiskInfo-style anomaly & threshold evaluation
            // 1) Universal SMART threshold check (Current <= Threshold when Threshold > 0)
            if let Some(thr) = threshold {
                if thr > 0 && current <= thr {
                    is_critical = true;
                    status = "bad";
                    let msg = format!(
                        "[{}] {}: valor atual ({}) atingiu o limite crítico ({}).",
                        format!("{:02X}", id),
                        name,
                        current,
                        thr
                    );
                    issue_reason = Some(msg.clone());
                    alerts.push(msg);
                }
            }

            // 2) CrystalDiskInfo critical raw-value rules (05, C4, C5, C6, 0A, B8, BB, C7, etc.)
            if status == "good" {
                match id {
                    0x05 => {
                        is_critical = true;
                        saw_media_error_attr = true;
                        media_errors_acc = media_errors_acc.saturating_add(raw_low32);
                        if raw_low32 >= 100 {
                            status = "bad";
                            let msg = format!(
                                "[05] {} setores realocados — desgaste severo de superfície/blocos (faça backup imediato).",
                                fmt_int_pt(raw_low32)
                            );
                            issue_reason = Some(msg.clone());
                            alerts.push(msg);
                        } else if raw_low32 > 0 {
                            status = "caution";
                            let msg = format!(
                                "[05] {} setor(es) realocado(s) — o disco já precisou substituir blocos defeituosos.",
                                fmt_int_pt(raw_low32)
                            );
                            issue_reason = Some(msg.clone());
                            alerts.push(msg);
                        }
                    }
                    0xC4 => {
                        is_critical = true;
                        if raw_low32 > 0 {
                            status = "caution";
                            let msg = format!(
                                "[C4] {} evento(s) de realocação de setores registrado(s).",
                                fmt_int_pt(raw_low32)
                            );
                            issue_reason = Some(msg.clone());
                            alerts.push(msg);
                        }
                    }
                    0xC5 => {
                        is_critical = true;
                        saw_media_error_attr = true;
                        media_errors_acc = media_errors_acc.saturating_add(raw_low32);
                        if raw_low32 >= 50 {
                            status = "bad";
                            let msg = format!(
                                "[C5] {} setores pendentes instáveis — alto risco de perda de dados.",
                                fmt_int_pt(raw_low32)
                            );
                            issue_reason = Some(msg.clone());
                            alerts.push(msg);
                        } else if raw_low32 > 0 {
                            status = "caution";
                            let msg = format!(
                                "[C5] {} setor(es) pendente(s) aguardando remapeamento por erro de leitura.",
                                fmt_int_pt(raw_low32)
                            );
                            issue_reason = Some(msg.clone());
                            alerts.push(msg);
                        }
                    }
                    0xC6 | 0xA0 => {
                        is_critical = true;
                        saw_media_error_attr = true;
                        media_errors_acc = media_errors_acc.saturating_add(raw_low32);
                        if raw_low32 >= 50 {
                            status = "bad";
                            let msg = format!(
                                "[{:02X}] {} setores incorrigíveis — falha física grave detectada.",
                                id,
                                fmt_int_pt(raw_low32)
                            );
                            issue_reason = Some(msg.clone());
                            alerts.push(msg);
                        } else if raw_low32 > 0 {
                            status = "caution";
                            let msg = format!(
                                "[{:02X}] {} setor(es) incorrigível(is) — erros de leitura/gravação sem recuperação ECC.",
                                id,
                                fmt_int_pt(raw_low32)
                            );
                            issue_reason = Some(msg.clone());
                            alerts.push(msg);
                        }
                    }
                    0x0A => {
                        is_critical = true;
                        if raw_low32 > 0 {
                            status = "caution";
                            let msg = format!(
                                "[0A] {} tentativa(s) de aceleração do motor — possível problema mecânico ou de alimentação.",
                                fmt_int_pt(raw_low32)
                            );
                            issue_reason = Some(msg.clone());
                            alerts.push(msg);
                        }
                    }
                    0xB8 => {
                        is_critical = true;
                        if raw_low32 > 0 {
                            status = "caution";
                            let msg = format!(
                                "[B8] {} erro(s) ponta a ponta no cache/controlador do disco.",
                                fmt_int_pt(raw_low32)
                            );
                            issue_reason = Some(msg.clone());
                            alerts.push(msg);
                        }
                    }
                    0xBB => {
                        is_critical = true;
                        saw_media_error_attr = true;
                        media_errors_acc = media_errors_acc.saturating_add(raw_low32);
                        if raw_low32 > 0 {
                            status = "caution";
                            let msg = format!(
                                "[BB] {} erro(s) incorrigível(is) reportados ao sistema operacional.",
                                fmt_int_pt(raw_low32)
                            );
                            issue_reason = Some(msg.clone());
                            alerts.push(msg);
                        }
                    }
                    0xC7 => {
                        if raw_low32 > 0 {
                            status = "caution";
                            let msg = format!(
                                "[C7] {} erro(s) CRC UltraDMA — geralmente indica cabo SATA com folga/defeito ou porta instável.",
                                fmt_int_pt(raw_low32)
                            );
                            issue_reason = Some(msg.clone());
                            alerts.push(msg);
                        }
                    }
                    0xAB | 0xAC => {
                        if raw_low32 > 0 {
                            status = "caution";
                            let msg = format!(
                                "[{:02X}] {} falha(s) de programação/apagamento na memória flash.",
                                id,
                                fmt_int_pt(raw_low32)
                            );
                            issue_reason = Some(msg.clone());
                            alerts.push(msg);
                        }
                    }
                    0xC2 | 0xBE => {
                        let t = (raw & 0xFF) as i32;
                        if t > 0 && t < 115 {
                            let ts = evaluate_temp_status(Some(t), !is_ssd);
                            if ts == "bad" {
                                status = "bad";
                                let msg = format!("[{:02X}] Temperatura crítica ({}°C).", id, t);
                                issue_reason = Some(msg.clone());
                                alerts.push(msg);
                            } else if ts == "caution" {
                                status = "caution";
                                let msg = format!("[{:02X}] Temperatura elevada ({}°C).", id, t);
                                issue_reason = Some(msg.clone());
                                alerts.push(msg);
                            }
                        }
                    }
                    _ => {}
                }
            }

            attributes.push(SmartAttribute {
                id: format!("{:02X}", id),
                name: name.into(),
                current: Some(current),
                worst: Some(worst),
                threshold,
                raw_value: raw,
                raw_hex: fmt_raw_hex(raw),
                display_value,
                status: status.into(),
                issue_reason,
                is_critical,
            });
        }
    }

    // Determine health percentage
    ssd_life_candidates.sort_by_key(|(prio, _)| *prio);
    let mut health_percent = ssd_life_candidates.first().map(|(_, pct)| (*pct).min(100));

    let mut overall = "good";
    for attr in &attributes {
        overall = worst_status(overall, &attr.status);
    }

    if let Some(hp) = health_percent {
        if hp == 0 {
            overall = worst_status(overall, "bad");
            alerts.push("Saúde do SSD em 0% — vida útil estimada esgotada.".into());
        } else if hp <= 10 {
            overall = worst_status(overall, "caution");
            alerts.push(format!("Saúde do SSD baixa ({}%) — planeje substituição.", hp));
        }
    } else if !attributes.is_empty() {
        // For HDDs or SSDs without a dedicated life-% attribute, synthesize CrystalDiskInfo-style %
        let bad_cnt = attributes.iter().filter(|a| a.status == "bad").count();
        let caution_cnt = attributes.iter().filter(|a| a.status == "caution").count();
        health_percent = Some(if bad_cnt > 0 {
            20u8.saturating_sub((bad_cnt.saturating_sub(1) * 10) as u8).max(5)
        } else if caution_cnt > 0 {
            85u8.saturating_sub((caution_cnt * 10) as u8).max(40)
        } else {
            100
        });
    }

    ParsedAtaSmart {
        health_status: if attributes.is_empty() {
            "unknown".into()
        } else {
            overall.into()
        },
        health_percent,
        temperature_c,
        power_on_count,
        start_stop_count,
        power_on_hours,
        total_host_reads_gb,
        total_host_writes_gb,
        unsafe_shutdowns,
        media_errors: if saw_media_error_attr {
            Some(media_errors_acc)
        } else {
            None
        },
        attributes,
        alerts,
    }
}

fn estimate_sata_host_gb(raw: u64) -> Option<f64> {
    if raw == 0 {
        return Some(0.0);
    }
    // Many SATA SSDs (Kingston/SMI/Crucial/Phison) report F1/F2 directly in GB (typically 1..500_000)
    // Others (Samsung/Seagate) report 512-byte LBAs (typically > 50_000_000)
    if raw >= 50_000_000 {
        let gb = (raw as f64) * 512.0 / 1_073_741_824.0;
        Some((gb * 10.0).round() / 10.0)
    } else if raw <= 2_000_000 {
        Some(raw as f64)
    } else {
        // 32 MiB units (common on Intel/Phison SSDs)
        let gb = (raw as f64) * 32.0 / 1024.0;
        Some((gb * 10.0).round() / 10.0)
    }
}

// ============================================================
// Metadata Enumeration via PowerShell (PhysicalDisk + Drive Letters + Optional WMI/Reliability Fallback)
// ============================================================

struct PhysicalDiskMeta {
    device_index: u32,
    model: String,
    serial_number: Option<String>,
    firmware: Option<String>,
    media_type: String,
    bus_type: String,
    windows_health: String,
    size_bytes: u64,
    spindle_speed: Option<u32>,
    drive_letters: Vec<String>,
    // Fallback reliability counters (available when elevated)
    rel_temp: Option<i32>,
    rel_wear: Option<u8>,
    rel_hours: Option<u64>,
    rel_cycles: Option<u64>,
    rel_read_err_uncorr: Option<u64>,
    rel_write_err_uncorr: Option<u64>,
    // Fallback WMI raw SMART buffers (when elevated)
    wmi_values: Option<Vec<u8>>,
    wmi_thresholds: Option<Vec<u8>>,
    wmi_predict_failure: Option<bool>,
}

fn fetch_physical_disks_meta() -> Result<(bool, Vec<PhysicalDiskMeta>), String> {
    let ps_script = r#"
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

# Map physical disk number -> drive letters
$lettersByDisk = @{}
try {
    Get-Partition -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter } | ForEach-Object {
        $dn = "$($_.DiskNumber)"
        if (-not $lettersByDisk.ContainsKey($dn)) { $lettersByDisk[$dn] = @() }
        $lettersByDisk[$dn] += "$($_.DriveLetter):"
    }
} catch {}

# Optional WMI SMART (usually requires Admin)
$wmiData = @{}
$wmiThresh = @{}
$wmiStatus = @{}
if ($isAdmin) {
    try {
        Get-CimInstance -Namespace root\wmi -ClassName MSStorageDriver_FailurePredictData -ErrorAction SilentlyContinue | ForEach-Object {
            if ($_.InstanceName -and $_.VendorSpecific) {
                $wmiData[$_.InstanceName.ToUpper()] = [Convert]::ToBase64String([byte[]]$_.VendorSpecific)
            }
        }
        Get-CimInstance -Namespace root\wmi -ClassName MSStorageDriver_FailurePredictThresholds -ErrorAction SilentlyContinue | ForEach-Object {
            if ($_.InstanceName -and $_.VendorSpecific) {
                $wmiThresh[$_.InstanceName.ToUpper()] = [Convert]::ToBase64String([byte[]]$_.VendorSpecific)
            }
        }
        Get-CimInstance -Namespace root\wmi -ClassName MSStorageDriver_FailurePredictStatus -ErrorAction SilentlyContinue | ForEach-Object {
            if ($_.InstanceName) {
                $wmiStatus[$_.InstanceName.ToUpper()] = [bool]$_.PredictFailure
            }
        }
    } catch {}
}

# Map disk index -> PNPDeviceID for matching WMI SMART instances
$pnpByIndex = @{}
try {
    Get-CimInstance Win32_DiskDrive -ErrorAction SilentlyContinue | ForEach-Object {
        if ($null -ne $_.Index -and $_.PNPDeviceID) {
            $pnpByIndex["$($_.Index)"] = $_.PNPDeviceID.ToUpper()
        }
    }
} catch {}

$disks = @(Get-PhysicalDisk -ErrorAction SilentlyContinue | Sort-Object { [int]$_.DeviceId } | ForEach-Object {
    $idStr = "$($_.DeviceId)"
    $rel = $null
    if ($isAdmin) {
        try { $rel = $_ | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue } catch {}
    }

    $pnp = if ($pnpByIndex.ContainsKey($idStr)) { $pnpByIndex[$idStr] } else { "" }
    $wVal = $null; $wThr = $null; $wFail = $null
    if ($pnp -and $wmiData.Count -gt 0) {
        foreach ($k in $wmiData.Keys) {
            if ($k.StartsWith($pnp) -or $pnp.StartsWith($k.Split('_')[0])) {
                $wVal = $wmiData[$k]
                if ($wmiThresh.ContainsKey($k)) { $wThr = $wmiThresh[$k] }
                if ($wmiStatus.ContainsKey($k)) { $wFail = $wmiStatus[$k] }
                break
            }
        }
    }

    @{
        deviceIndex = [int]$_.DeviceId
        model = if ($_.FriendlyName) { "$($_.FriendlyName)".Trim() } else { "Disco $idStr" }
        serialNumber = if ($_.SerialNumber) { "$($_.SerialNumber)".Trim() } else { $null }
        firmware = if ($_.FirmwareVersion) { "$($_.FirmwareVersion)".Trim() } else { $null }
        mediaType = if ($_.MediaType) { "$($_.MediaType)" } else { "Unspecified" }
        busType = if ($_.BusType) { "$($_.BusType)" } else { "Unknown" }
        healthStatus = if ($_.HealthStatus) { "$($_.HealthStatus)" } else { "Unknown" }
        sizeBytes = if ($_.Size) { [int64]$_.Size } else { 0 }
        spindleSpeed = if ($null -ne $_.SpindleSpeed) { [int]$_.SpindleSpeed } else { $null }
        driveLetters = if ($lettersByDisk.ContainsKey($idStr)) { @($lettersByDisk[$idStr] | Sort-Object) } else { @() }
        relTemp = if ($rel -and $rel.Temperature -and $rel.Temperature -gt 0 -and $rel.Temperature -lt 120) { [int]$rel.Temperature } else { $null }
        relWear = if ($rel -and $null -ne $rel.Wear -and $rel.Wear -ge 0 -and $rel.Wear -le 100) { [int]$rel.Wear } else { $null }
        relHours = if ($rel -and $rel.PowerOnHours -and $rel.PowerOnHours -gt 0) { [int64]$rel.PowerOnHours } else { $null }
        relCycles = if ($rel -and $rel.StartStopCycleCount -and $rel.StartStopCycleCount -gt 0) { [int64]$rel.StartStopCycleCount } else { $null }
        relReadErrUncorr = if ($rel -and $null -ne $rel.ReadErrorsUncorrected) { [int64]$rel.ReadErrorsUncorrected } else { $null }
        relWriteErrUncorr = if ($rel -and $null -ne $rel.WriteErrorsUncorrected) { [int64]$rel.WriteErrorsUncorrected } else { $null }
        wmiValuesB64 = $wVal
        wmiThresholdsB64 = $wThr
        wmiPredictFailure = $wFail
    }
})

@{
    isAdmin = $isAdmin
    disks = $disks
} | ConvertTo-Json -Depth 6 -Compress
"#;

    let wrapped = format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $ProgressPreference = 'SilentlyContinue'; {}",
        ps_script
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
        .map_err(|e| format!("Falha ao consultar discos físicos: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if stdout.is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("Resposta vazia ao consultar discos: {}", stderr));
    }

    let root: Value = serde_json::from_str(&stdout)
        .map_err(|e| format!("JSON inválido de discos físicos: {}", e))?;

    let is_admin = root["isAdmin"].as_bool().unwrap_or(false);
    let mut metas = Vec::new();
    if let Some(arr) = root["disks"].as_array() {
        for d in arr {
            let letters: Vec<String> = if let Some(arr) = d["driveLetters"].as_array() {
                arr.iter()
                    .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
                    .filter(|s| !s.is_empty())
                    .collect()
            } else if let Some(single) = d["driveLetters"].as_str() {
                let s = single.trim();
                if s.is_empty() {
                    Vec::new()
                } else {
                    vec![s.to_string()]
                }
            } else {
                Vec::new()
            };

            metas.push(PhysicalDiskMeta {
                device_index: d["deviceIndex"].as_u64().unwrap_or(0) as u32,
                model: d["model"].as_str().unwrap_or("Disco").to_string(),
                serial_number: clean_meta_str(&d["serialNumber"]),
                firmware: clean_meta_str(&d["firmware"]),
                media_type: d["mediaType"].as_str().unwrap_or("Unspecified").to_string(),
                bus_type: d["busType"].as_str().unwrap_or("Unknown").to_string(),
                windows_health: d["healthStatus"].as_str().unwrap_or("Unknown").to_string(),
                size_bytes: d["sizeBytes"].as_u64().unwrap_or(0),
                spindle_speed: d["spindleSpeed"].as_u64().map(|v| v as u32),
                drive_letters: letters,
                rel_temp: d["relTemp"].as_i64().map(|v| v as i32),
                rel_wear: d["relWear"].as_u64().map(|v| v.min(100) as u8),
                rel_hours: d["relHours"].as_u64(),
                rel_cycles: d["relCycles"].as_u64(),
                rel_read_err_uncorr: d["relReadErrUncorr"].as_u64(),
                rel_write_err_uncorr: d["relWriteErrUncorr"].as_u64(),
                wmi_values: d["wmiValuesB64"].as_str().and_then(decode_base64),
                wmi_thresholds: d["wmiThresholdsB64"].as_str().and_then(decode_base64),
                wmi_predict_failure: d["wmiPredictFailure"].as_bool(),
            });
        }
    }

    Ok((is_admin, metas))
}

fn clean_meta_str(v: &Value) -> Option<String> {
    let s = v.as_str()?.trim();
    if s.is_empty() || s.eq_ignore_ascii_case("unknown") {
        None
    } else {
        Some(s.to_string())
    }
}

fn decode_base64(input: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity((input.len() * 3) / 4);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in input.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\r' | b'\n' | b' ' => continue,
            _ => return None,
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Some(out)
}

fn map_windows_health(h: &str) -> &'static str {
    match h.to_ascii_lowercase().as_str() {
        "healthy" | "ok" => "good",
        "warning" => "caution",
        "unhealthy" => "bad",
        _ => "unknown",
    }
}

pub fn scan_disk_health() -> Result<DiskHealthScanResult, String> {
    let (is_admin, metas) = fetch_physical_disks_meta()?;
    let mut reports = Vec::with_capacity(metas.len());

    for meta in metas {
        let device_path = format!(r"\\.\PhysicalDrive{}", meta.device_index);
        let bus_upper = meta.bus_type.to_uppercase();
        let is_nvme = bus_upper.contains("NVME");
        let is_ssd = is_nvme
            || meta.media_type.eq_ignore_ascii_case("SSD")
            || meta.spindle_speed == Some(0)
            || meta.model.to_uppercase().contains("SSD")
            || meta.model.to_uppercase().contains("NVME");
        let media_label = if is_nvme {
            "NVMe SSD".to_string()
        } else if is_ssd {
            "SSD".to_string()
        } else if meta.media_type.eq_ignore_ascii_case("HDD") || meta.spindle_speed.unwrap_or(0) > 100 {
            "HDD".to_string()
        } else {
            meta.media_type.clone()
        };

        let size_gb = ((meta.size_bytes as f64) / 1_000_000_000.0 * 10.0).round() / 10.0;
        let interface_label = if is_nvme {
            "NVM Express (PCIe)".to_string()
        } else if bus_upper.contains("SATA") || bus_upper.contains("ATA") {
            "Serial ATA (SATA)".to_string()
        } else if bus_upper.contains("USB") {
            "USB (SAT / Externo)".to_string()
        } else {
            meta.bus_type.clone()
        };

        let mut report = DiskSmartReport {
            device_index: meta.device_index,
            device_path: device_path.clone(),
            drive_letters: meta.drive_letters.clone(),
            model: meta.model.clone(),
            serial_number: meta.serial_number.clone(),
            firmware: meta.firmware.clone(),
            media_type: media_label,
            bus_type: meta.bus_type.clone(),
            interface_label,
            size_bytes: meta.size_bytes,
            size_gb,
            rotation_rate_rpm: meta.spindle_speed,
            health_status: map_windows_health(&meta.windows_health).into(),
            health_label: health_status_label(map_windows_health(&meta.windows_health)),
            health_percent: None,
            temperature_c: None,
            temp_status: "unknown".into(),
            power_on_count: None,
            start_stop_count: None,
            power_on_hours: None,
            total_host_reads_gb: None,
            total_host_writes_gb: None,
            unsafe_shutdowns: None,
            available_spare_percent: None,
            available_spare_threshold: None,
            percentage_used: None,
            media_errors: None,
            features: Vec::new(),
            attributes: Vec::new(),
            caution_count: 0,
            bad_count: 0,
            alerts: Vec::new(),
            smart_source: "basic_only".into(),
            requires_admin_for_smart: false,
            smart_note: None,
        };

        // ---- Path 1: NVMe native IOCTL (works without Admin!) ----
        if is_nvme {
            if let Ok(log) = query_nvme_health_log(&device_path) {
                let parsed = parse_nvme_health_log(&log);
                let mut temp = parsed.temperature_c;
                if temp.is_none() {
                    temp = query_storage_temperature_property(&device_path).or(meta.rel_temp);
                }
                let final_temp_status = evaluate_temp_status(temp, false);
                let win_h = map_windows_health(&meta.windows_health);
                let final_status = worst_status(&parsed.health_status, win_h);

                report.health_status = final_status.into();
                report.health_label = health_status_label(final_status);
                report.health_percent = Some(parsed.health_percent);
                report.temperature_c = temp;
                report.temp_status = final_temp_status;
                report.power_on_count = Some(parsed.power_on_count);
                report.power_on_hours = Some(parsed.power_on_hours);
                report.total_host_reads_gb = Some(parsed.total_host_reads_gb);
                report.total_host_writes_gb = Some(parsed.total_host_writes_gb);
                report.unsafe_shutdowns = Some(parsed.unsafe_shutdowns);
                report.available_spare_percent = Some(parsed.available_spare_percent);
                report.available_spare_threshold = Some(parsed.available_spare_threshold);
                report.percentage_used = Some(parsed.percentage_used);
                report.media_errors = Some(parsed.media_errors);
                report.features = vec!["S.M.A.R.T.".into(), "NVMe".into(), "TRIM".into()];
                report.attributes = parsed.attributes;
                report.alerts = parsed.alerts;
                report.smart_source = "nvme_ioctl".into();
            } else {
                report.smart_note = Some(
                    "Controlador NVMe não respondeu ao log SMART nativo.".into(),
                );
            }
        }

        // ---- Path 2: SATA / ATA / USB native IOCTLs ----
        if report.smart_source == "basic_only" {
            match read_ata_smart_native(&device_path, meta.device_index) {
                Ok(raw) => {
                    let mut features = vec!["S.M.A.R.T.".into()];
                    if let Some(ref id_buf) = raw.identify {
                        let (rpm, id_feats) = parse_ata_identify_features(id_buf);
                        if report.rotation_rate_rpm.is_none() || report.rotation_rate_rpm == Some(0) {
                            if let Some(r) = rpm {
                                report.rotation_rate_rpm = Some(r);
                            }
                        }
                        if !id_feats.is_empty() {
                            features = id_feats;
                        }
                    } else if is_ssd {
                        features.push("TRIM".into());
                    }

                    let parsed = parse_ata_smart_tables(
                        &raw.values,
                        raw.thresholds.as_ref().map(|b| &b[..]),
                        is_ssd,
                    );
                    let win_h = map_windows_health(&meta.windows_health);
                    let final_status = worst_status(&parsed.health_status, win_h);

                    report.health_status = final_status.into();
                    report.health_label = health_status_label(final_status);
                    report.health_percent = parsed.health_percent;
                    report.temperature_c = parsed.temperature_c.or(meta.rel_temp);
                    report.temp_status = evaluate_temp_status(report.temperature_c, !is_ssd);
                    report.power_on_count = parsed.power_on_count.or(meta.rel_cycles);
                    report.start_stop_count = parsed.start_stop_count;
                    report.power_on_hours = parsed.power_on_hours.or(meta.rel_hours);
                    report.total_host_reads_gb = parsed.total_host_reads_gb;
                    report.total_host_writes_gb = parsed.total_host_writes_gb;
                    report.unsafe_shutdowns = parsed.unsafe_shutdowns;
                    report.media_errors = parsed.media_errors;
                    report.features = features;
                    report.attributes = parsed.attributes;
                    report.alerts = parsed.alerts;
                    report.smart_source = raw.source.into();
                }
                Err(err_code) => {
                    if err_code == ERROR_ACCESS_DENIED && !is_admin {
                        report.requires_admin_for_smart = true;
                        report.smart_note = Some(
                            "O Windows exige permissão de Administrador para ler os sensores S.M.A.R.T. completos de discos SATA/HDD/USB."
                                .into(),
                        );
                    }
                }
            }
        }

        // ---- Path 3: WMI MSStorageDriver_FailurePredictData fallback (when elevated) ----
        if report.smart_source == "basic_only" {
            if let Some(ref wmi_vals) = meta.wmi_values {
                if has_valid_ata_entries(wmi_vals) {
                    let parsed = parse_ata_smart_tables(
                        wmi_vals,
                        meta.wmi_thresholds.as_deref(),
                        is_ssd,
                    );
                    let mut final_status = worst_status(
                        &parsed.health_status,
                        map_windows_health(&meta.windows_health),
                    );
                    let mut alerts = parsed.alerts;
                    if meta.wmi_predict_failure == Some(true) {
                        final_status = "bad";
                        alerts.insert(
                            0,
                            "O disco sinalizou previsão iminente de falha (S.M.A.R.T. PredictFailure = true)."
                                .into(),
                        );
                    }
                    report.health_status = final_status.into();
                    report.health_label = health_status_label(final_status);
                    report.health_percent = parsed.health_percent;
                    report.temperature_c = parsed.temperature_c.or(meta.rel_temp);
                    report.temp_status = evaluate_temp_status(report.temperature_c, !is_ssd);
                    report.power_on_count = parsed.power_on_count.or(meta.rel_cycles);
                    report.start_stop_count = parsed.start_stop_count;
                    report.power_on_hours = parsed.power_on_hours.or(meta.rel_hours);
                    report.total_host_reads_gb = parsed.total_host_reads_gb;
                    report.total_host_writes_gb = parsed.total_host_writes_gb;
                    report.unsafe_shutdowns = parsed.unsafe_shutdowns;
                    report.media_errors = parsed.media_errors;
                    report.features = if is_ssd {
                        vec!["S.M.A.R.T.".into(), "TRIM".into()]
                    } else {
                        vec!["S.M.A.R.T.".into()]
                    };
                    report.attributes = parsed.attributes;
                    report.alerts = alerts;
                    report.smart_source = "wmi_smart".into();
                    report.requires_admin_for_smart = false;
                    report.smart_note = None;
                }
            }
        }

        // ---- Path 4: Windows StorageReliabilityCounter fallback ----
        if report.smart_source == "basic_only"
            && (meta.rel_temp.is_some()
                || meta.rel_wear.is_some()
                || meta.rel_hours.is_some()
                || meta.rel_cycles.is_some())
        {
            report.temperature_c = meta.rel_temp;
            report.temp_status = evaluate_temp_status(meta.rel_temp, !is_ssd);
            report.power_on_hours = meta.rel_hours;
            report.power_on_count = meta.rel_cycles;
            if let Some(wear) = meta.rel_wear {
                report.percentage_used = Some(wear);
                report.health_percent = Some(100u8.saturating_sub(wear));
            }
            let uncorr = meta.rel_read_err_uncorr.unwrap_or(0)
                + meta.rel_write_err_uncorr.unwrap_or(0);
            if uncorr > 0 {
                report.media_errors = Some(uncorr);
                report.health_status = "caution".into();
                report.health_label = "Alerta".into();
                report.alerts.push(format!(
                    "{} erro(s) incorrigível(is) de leitura/escrita reportados pelo Windows.",
                    fmt_int_pt(uncorr)
                ));
            }
            report.smart_source = "storage_reliability".into();
        }

        // Finalize counters
        report.caution_count = report
            .attributes
            .iter()
            .filter(|a| a.status == "caution")
            .count();
        report.bad_count = report
            .attributes
            .iter()
            .filter(|a| a.status == "bad")
            .count();

        // Also reflect Windows PhysicalDisk warning/unhealthy in alerts if no specific sensor explained it
        if report.alerts.is_empty() {
            if report.health_status == "bad" {
                report.alerts.push(
                    "O Windows reportou estado crítico (Unhealthy) para este disco.".into(),
                );
            } else if report.health_status == "caution" {
                report.alerts.push(
                    "O Windows reportou alerta (Warning) para este disco.".into(),
                );
            }
        }

        reports.push(report);
    }

    let total_caution_sensors = reports.iter().map(|d| d.caution_count).sum();
    let total_bad_sensors = reports.iter().map(|d| d.bad_count).sum();

    Ok(DiskHealthScanResult {
        disks: reports,
        is_admin,
        scanned_at: Local::now().format("%d/%m/%Y %H:%M:%S").to_string(),
        total_caution_sensors,
        total_bad_sensors,
    })
}

/// Fast NVMe/basic SMART summary keyed by drive letter (e.g., "C:") for OverviewTab startup enrichment.
pub struct QuickSmartSummary {
    pub health_status: String,
    pub health_percent: Option<u8>,
    pub power_on_count: Option<u64>,
    pub power_on_hours: Option<u64>,
    pub temperature_c: Option<i32>,
    pub caution_count: usize,
    pub bad_count: usize,
}

pub fn quick_smart_by_drive_letter() -> HashMap<String, QuickSmartSummary> {
    let mut map = HashMap::new();
    if let Ok(scan) = scan_disk_health() {
        for d in scan.disks {
            for letter in d.drive_letters {
                map.insert(
                    letter,
                    QuickSmartSummary {
                        health_status: d.health_status.clone(),
                        health_percent: d.health_percent,
                        power_on_count: d.power_on_count,
                        power_on_hours: d.power_on_hours,
                        temperature_c: d.temperature_c,
                        caution_count: d.caution_count,
                        bad_count: d.bad_count,
                    },
                );
            }
        }
    }
    map
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put_u64(buf: &mut [u8], off: usize, val: u64) {
        buf[off..off + 8].copy_from_slice(&val.to_le_bytes());
    }

    fn put_ata_entry(buf: &mut [u8], slot: usize, id: u8, current: u8, worst: u8, raw: u64) {
        let off = 2 + slot * 12;
        buf[off] = id;
        buf[off + 3] = current;
        buf[off + 4] = worst;
        let bytes = raw.to_le_bytes();
        buf[off + 5..off + 11].copy_from_slice(&bytes[..6]);
    }

    fn put_ata_threshold(buf: &mut [u8], slot: usize, id: u8, threshold: u8) {
        let off = 2 + slot * 12;
        buf[off] = id;
        buf[off + 1] = threshold;
    }

    #[test]
    fn parses_real_nvme_health_log_accurately() {
        // Mirrors real NE-256 NVMe drive values observed on hardware
        let mut log = [0u8; 512];
        log[0] = 0; // critical_warning = 0
        log[1..3].copy_from_slice(&313u16.to_le_bytes()); // 40 C (313 K)
        log[3] = 100; // available_spare = 100%
        log[4] = 10; // available_spare_threshold = 10%
        log[5] = 21; // percentage_used = 21% -> 79% health
        put_u64(&mut log, 32, 213_054_303); // data_units_read
        put_u64(&mut log, 48, 172_805_304); // data_units_written
        put_u64(&mut log, 112, 2_578); // power_cycles
        put_u64(&mut log, 128, 14_778); // power_on_hours
        put_u64(&mut log, 144, 166); // unsafe_shutdowns
        put_u64(&mut log, 160, 0); // media_errors

        let parsed = parse_nvme_health_log(&log);
        assert_eq!(parsed.health_status, "good");
        assert_eq!(parsed.health_percent, 79);
        assert_eq!(parsed.temperature_c, Some(40));
        assert_eq!(parsed.power_on_count, 2_578);
        assert_eq!(parsed.power_on_hours, 14_778);
        assert_eq!(parsed.unsafe_shutdowns, 166);
        assert_eq!(parsed.media_errors, 0);
        assert!(parsed.alerts.is_empty());
        assert_eq!(parsed.attributes.len(), 15);
        assert!(parsed.total_host_writes_gb > 80_000.0);
    }

    #[test]
    fn nvme_falls_back_to_sensor_1_when_composite_is_zero_celsius() {
        let mut log = [0u8; 512];
        log[1..3].copy_from_slice(&273u16.to_le_bytes()); // 0 C dummy
        log[3] = 100;
        log[4] = 10;
        log[200..202].copy_from_slice(&318u16.to_le_bytes()); // Sensor 1 = 45 C
        let parsed = parse_nvme_health_log(&log);
        assert_eq!(parsed.temperature_c, Some(45));
    }

    #[test]
    fn nvme_flags_critical_warning_media_errors_and_high_wear() {
        let mut log = [0u8; 512];
        log[0] = 0x05; // bit 0 (spare low) + bit 2 (media degraded)
        log[1..3].copy_from_slice(&346u16.to_le_bytes()); // 73 C -> bad
        log[3] = 5; // available_spare = 5% < threshold 10%
        log[4] = 10;
        log[5] = 94; // 94% used -> 6% health -> caution
        put_u64(&mut log, 160, 7); // 7 media errors -> bad

        let parsed = parse_nvme_health_log(&log);
        assert_eq!(parsed.health_status, "bad");
        assert_eq!(parsed.health_percent, 6);
        assert!(parsed.alerts.len() >= 4);
        assert_eq!(
            parsed.attributes.iter().filter(|a| a.status == "bad").count(),
            4
        );
        assert_eq!(
            parsed.attributes.iter().filter(|a| a.status == "caution").count(),
            1
        );
    }

    #[test]
    fn parses_healthy_sata_ssd_smart_attributes() {
        let mut vals = [0u8; 512];
        let mut thrs = [0u8; 512];

        put_ata_entry(&mut vals, 0, 0x05, 100, 100, 0);
        put_ata_threshold(&mut thrs, 0, 0x05, 10);

        put_ata_entry(&mut vals, 1, 0x09, 100, 100, 17_461); // power-on hours
        put_ata_entry(&mut vals, 2, 0x0C, 100, 100, 1_840); // power cycles
        put_ata_entry(&mut vals, 3, 0xC2, 62, 50, 38); // 38 C
        put_ata_entry(&mut vals, 4, 0xE7, 94, 94, 6); // SSD Life Left = 94%
        put_ata_threshold(&mut thrs, 4, 0xE7, 10);
        put_ata_entry(&mut vals, 5, 0xF1, 100, 100, 18_500); // 18.5 TB written

        let parsed = parse_ata_smart_tables(&vals, Some(&thrs), true);
        assert_eq!(parsed.health_status, "good");
        assert_eq!(parsed.health_percent, Some(94));
        assert_eq!(parsed.power_on_hours, Some(17_461));
        assert_eq!(parsed.power_on_count, Some(1_840));
        assert_eq!(parsed.temperature_c, Some(38));
        assert_eq!(parsed.total_host_writes_gb, Some(18_500.0));
        assert!(parsed.alerts.is_empty());
    }

    #[test]
    fn flags_failing_hdd_bad_and_caution_sensors_like_crystaldiskinfo() {
        let mut vals = [0u8; 512];
        let mut thrs = [0u8; 512];

        // 05 Reallocated Sectors = 12 (caution)
        put_ata_entry(&mut vals, 0, 0x05, 95, 95, 12);
        put_ata_threshold(&mut thrs, 0, 0x05, 36);

        // C5 Current Pending Sector = 4 (caution)
        put_ata_entry(&mut vals, 1, 0xC5, 99, 99, 4);
        put_ata_threshold(&mut thrs, 1, 0xC5, 0);

        // C6 Uncorrectable Sector = 2 (caution)
        put_ata_entry(&mut vals, 2, 0xC6, 99, 99, 2);

        // C7 UltraDMA CRC Error = 7 (caution - cable issue)
        put_ata_entry(&mut vals, 3, 0xC7, 200, 198, 7);

        // 0A Spin Retry Count breaching threshold (current 80 <= threshold 97 -> bad)
        put_ata_entry(&mut vals, 4, 0x0A, 80, 80, 3);
        put_ata_threshold(&mut thrs, 4, 0x0A, 97);

        // 09 Hours & 0C Cycles
        put_ata_entry(&mut vals, 5, 0x09, 85, 85, 22_340);
        put_ata_entry(&mut vals, 6, 0x0C, 98, 98, 3_120);

        let parsed = parse_ata_smart_tables(&vals, Some(&thrs), false);
        assert_eq!(parsed.health_status, "bad");
        assert_eq!(parsed.power_on_hours, Some(22_340));
        assert_eq!(parsed.power_on_count, Some(3_120));
        assert_eq!(parsed.media_errors, Some(18)); // 12 + 4 + 2
        assert_eq!(
            parsed.attributes.iter().filter(|a| a.status == "bad").count(),
            1
        );
        assert_eq!(
            parsed.attributes.iter().filter(|a| a.status == "caution").count(),
            4
        );
        assert_eq!(parsed.alerts.len(), 5);
    }

    #[test]
    fn live_scan_disk_health_succeeds_on_local_windows_machine() {
        let res = scan_disk_health().expect("scan_disk_health should succeed on Windows");
        assert!(!res.disks.is_empty(), "expected at least one physical disk");
        for d in &res.disks {
            println!(
                "[LIVE DISK] #{} {} ({} / {}) letters={:?} health={} ({:?}%) temp={:?}C cycles={:?} hours={:?} attrs={} caution={} bad={} src={} needsAdmin={}",
                d.device_index,
                d.model,
                d.bus_type,
                d.media_type,
                d.drive_letters,
                d.health_label,
                d.health_percent,
                d.temperature_c,
                d.power_on_count,
                d.power_on_hours,
                d.attributes.len(),
                d.caution_count,
                d.bad_count,
                d.smart_source,
                d.requires_admin_for_smart
            );
        }
    }
}
