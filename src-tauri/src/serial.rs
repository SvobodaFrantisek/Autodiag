use crate::dtc_db;
use serde::{Deserialize, Serialize};
use serialport::{SerialPortType, available_ports};
use std::collections::HashSet;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    pub port_name: String,
    pub label: String,
    pub adapter_hint: Option<String>,
    pub vid: Option<u16>,
    pub pid: Option<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortTestResult {
    pub ok: bool,
    pub message: String,
    pub voltage: Option<String>,
    pub firmware: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FaultData {
    pub code: String,
    pub title: String,
    pub sev: String,
    pub sev_label: String,
    pub ecu: String,
    pub occurrences: String,
    pub mileage: String,
    pub description: String,
    pub causes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadinessItem {
    pub name: String,
    pub ok: bool,
    pub label: String,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveReading {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub unit: String,
    pub dec: u8,
    pub value: f64,
    pub norm_text: String,
    pub scale_min: f64,
    pub scale_max: f64,
    pub anomaly: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedModule {
    pub id: String,
    pub name: String,
    pub short_name: String,
    pub installed: bool,
    pub categories: Vec<String>,
    pub sw: String,
    pub hw: String,
    pub component: String,
    pub coding: String,
    pub protocol: String,
    pub faults: Vec<FaultData>,
    pub readiness: Vec<ReadinessItem>,
    pub output_tests: Vec<serde_json::Value>,
    pub basic_settings: Vec<serde_json::Value>,
    pub adaptations: Vec<serde_json::Value>,
    pub coding_bytes: Vec<serde_json::Value>,
    pub channels: Option<Vec<serde_json::Value>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VehicleScanInfo {
    pub name: String,
    pub short_name: String,
    pub vin: String,
    pub protocol: String,
    pub voltage: String,
    pub firmware: String,
    pub port: String,
    pub adapter: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoScanPayload {
    pub vehicle: VehicleScanInfo,
    pub modules: Vec<ScannedModule>,
    pub channels: Vec<LiveReading>,
    pub note: Option<String>,
}

fn identify_usb_adapter(vid: u16, pid: u16) -> Option<&'static str> {
    match (vid, pid) {
        (0x0403, 0xD6DA) => Some("Autocom CDP+ USB"),
        (0x0403, 0x6001) | (0x0403, 0x6015) => Some("FTDI USB-Serial"),
        (0x1A86, 0x7523) => Some("CH340 USB-Serial (ELM327)"),
        (0x10C4, 0xEA60) => Some("CP210x USB-Serial (ELM327)"),
        _ => None,
    }
}

pub fn list_serial_ports() -> Vec<PortInfo> {
    let Ok(ports) = available_ports() else {
        return Vec::new();
    };
    ports
        .into_iter()
        .map(|p| {
            let (label, adapter_hint, vid, pid) = match p.port_type {
                SerialPortType::UsbPort(info) => {
                    let hint = identify_usb_adapter(info.vid, info.pid).map(|s| s.to_string());
                    let desc = info
                        .product
                        .filter(|s| !s.trim().is_empty())
                        .or_else(|| hint.clone())
                        .unwrap_or_else(|| format!("USB {:04X}:{:04X}", info.vid, info.pid));
                    (
                        format!("{} — {desc}", p.port_name),
                        hint,
                        Some(info.vid),
                        Some(info.pid),
                    )
                }
                SerialPortType::BluetoothPort => (
                    format!("{} — Bluetooth", p.port_name),
                    Some("ELM327 / vLinker".to_string()),
                    None,
                    None,
                ),
                _ => (p.port_name.clone(), None, None, None),
            };
            PortInfo {
                port_name: p.port_name,
                label,
                adapter_hint,
                vid,
                pid,
            }
        })
        .collect()
}

#[cfg(target_os = "windows")]
pub fn detect_ftdi_missing_driver_hint() -> Option<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let output = std::process::Command::new("powershell")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Get-PnpDevice -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -match 'VID_0403&PID_D6DA' } | ForEach-Object { \"$($_.Status)|$($_.Class)\" }",
        ])
        .output()
        .ok()?;

    if !output.status.success() {
        return None;
    }

    let text = String::from_utf8_lossy(&output.stdout);
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.split('|');
        let status = parts.next().unwrap_or("");
        let class = parts.next().unwrap_or("");
        if !status.eq_ignore_ascii_case("OK") || !class.eq_ignore_ascii_case("Ports") {
            return Some(
                "Autocom CDP+ byl zjištěn v USB (VID_0403&PID_D6DA), ale chybí ovladač FTDI VCP (Kód 28). Nainstalujte ovladač FTDI VCP, aby se kabel zobrazil jako COM port."
                    .to_string(),
            );
        }
    }
    None
}

#[cfg(not(target_os = "windows"))]
pub fn detect_ftdi_missing_driver_hint() -> Option<String> {
    None
}

fn resolve_port_name(port_name: &str) -> Result<String, String> {
    let trimmed = port_name.trim();
    if !trimmed.is_empty() && trimmed != "Automaticky" {
        return Ok(trimmed.to_string());
    }
    let ports = list_serial_ports();
    if let Some(found) = ports.iter().find(|p| p.adapter_hint.is_some()) {
        return Ok(found.port_name.clone());
    }
    if let Some(first) = ports.first() {
        return Ok(first.port_name.clone());
    }
    Err(detect_ftdi_missing_driver_hint().unwrap_or_else(|| {
        "Nebyl nalezen žádný připojený sériový COM port. Připojte USB diagnostický kabel a klikněte na Obnovit porty."
            .to_string()
    }))
}

fn exchange_ascii(
    port: &mut dyn serialport::SerialPort,
    cmd: &str,
    wait_ms: u64,
    stop_char: Option<char>,
) -> Result<String, String> {
    port.clear(serialport::ClearBuffer::Input).ok();
    port.write_all(cmd.as_bytes())
        .map_err(|e| format!("Chyba zápisu na port: {e}"))?;
    port.flush().ok();

    let deadline = Instant::now() + Duration::from_millis(wait_ms);
    let mut buf = Vec::new();
    let mut chunk = [0u8; 256];
    while Instant::now() < deadline {
        match port.read(&mut chunk) {
            Ok(n) if n > 0 => {
                buf.extend_from_slice(&chunk[..n]);
                if let Some(sc) = stop_char {
                    if chunk[..n].contains(&(sc as u8)) {
                        break;
                    }
                }
            }
            Ok(_) => {}
            Err(ref e) if e.kind() == std::io::ErrorKind::TimedOut => {}
            Err(e) => return Err(format!("Chyba čtení z portu: {e}")),
        }
    }
    Ok(String::from_utf8_lossy(&buf).trim().to_string())
}

fn open_elm327(port_name: &str) -> Result<(Box<dyn serialport::SerialPort>, u32, String), String> {
    let baud_candidates = [38400u32, 115200u32];
    let mut last_err = String::new();
    for baud in baud_candidates {
        match serialport::new(port_name, baud)
            .timeout(Duration::from_millis(250))
            .open()
        {
            Ok(mut port) => {
                let _ = exchange_ascii(port.as_mut(), "ATZ\r", 1200, Some('>'));
                let _ = exchange_ascii(port.as_mut(), "ATE0\r", 400, Some('>'));
                let _ = exchange_ascii(port.as_mut(), "ATL0\r", 400, Some('>'));
                let _ = exchange_ascii(port.as_mut(), "ATS0\r", 400, Some('>'));
                let _ = exchange_ascii(port.as_mut(), "ATH0\r", 400, Some('>'));
                let id = exchange_ascii(port.as_mut(), "ATI\r", 600, Some('>'))
                    .unwrap_or_default()
                    .replace('>', "")
                    .replace("ATI", "")
                    .trim()
                    .to_string();
                if !id.is_empty() {
                    return Ok((port, baud, id));
                }
                last_err = format!(
                    "Port {port_name} se otevřel ({baud} Bd), ale adaptér neodpověděl na příkaz ATI."
                );
            }
            Err(e) => {
                last_err = format!("Port {port_name} nelze otevřít: {e}");
            }
        }
    }
    Err(last_err)
}

pub fn test_port_connection(adapter: &str, port_name: &str) -> PortTestResult {
    let resolved_port = match resolve_port_name(port_name) {
        Ok(p) => p,
        Err(msg) => {
            return PortTestResult {
                ok: false,
                message: msg,
                voltage: None,
                firmware: None,
            }
        }
    };

    if adapter == "ELM327 / vLinker" {
        match open_elm327(&resolved_port) {
            Ok((mut port, baud, id)) => {
                let volt = exchange_ascii(port.as_mut(), "ATRV\r", 600, Some('>'))
                    .unwrap_or_default()
                    .replace('>', "")
                    .replace("ATRV", "")
                    .trim()
                    .to_string();
                let v_disp = if volt.is_empty() {
                    "neznámé".to_string()
                } else {
                    volt.clone()
                };
                return PortTestResult {
                    ok: true,
                    message: format!(
                        "Port {resolved_port} ({baud} Bd): OK · {id} · Napětí: {v_disp}"
                    ),
                    voltage: if volt.is_empty() { None } else { Some(volt) },
                    firmware: Some(id),
                };
            }
            Err(err) => {
                return PortTestResult {
                    ok: false,
                    message: err,
                    voltage: None,
                    firmware: None,
                }
            }
        }
    }

    match serialport::new(&resolved_port, 115200)
        .timeout(Duration::from_millis(250))
        .open()
    {
        Ok(mut port) => {
            let resp_id = exchange_ascii(port.as_mut(), "*20A\r", 600, Some('\n'))
                .unwrap_or_default()
                .replace(['\r', '\n'], " ")
                .trim()
                .to_string();
            let resp_v = exchange_ascii(port.as_mut(), "*668\r", 600, Some('\n'))
                .unwrap_or_default()
                .replace(['\r', '\n'], " ")
                .trim()
                .to_string();
            if resp_id.is_empty() && resp_v.is_empty() {
                return PortTestResult {
                    ok: false,
                    message: format!(
                        "Port {resolved_port} se otevřel, ale kabel Autocom CDP+ neodpověděl. Zkontrolujte napájení z OBD zásuvky vozidla."
                    ),
                    voltage: None,
                    firmware: None,
                };
            }
            PortTestResult {
                ok: true,
                message: format!(
                    "Port {resolved_port}: OK · Autocom CDP+ · Odpověď: {} {}",
                    resp_id, resp_v
                )
                .trim()
                .to_string(),
                voltage: if resp_v.is_empty() { None } else { Some(resp_v) },
                firmware: if resp_id.is_empty() { None } else { Some(resp_id) },
            }
        }
        Err(e) => {
            let extra = detect_ftdi_missing_driver_hint()
                .map(|h| format!(" {h}"))
                .unwrap_or_default();
            PortTestResult {
                ok: false,
                message: format!("Port {resolved_port} nelze otevřít: {e}.{extra}"),
                voltage: None,
                firmware: None,
            }
        }
    }
}

pub fn decode_wmi_manufacturer(vin: &str) -> Option<&'static str> {
    let up = vin.trim().to_ascii_uppercase();
    if up.len() < 3 {
        return None;
    }
    let p3 = &up[..3];
    let p2 = &up[..2];
    match p3 {
        "TMB" => Some("Škoda"),
        "WVW" | "WV1" | "WV2" | "WVG" | "3VW" => Some("Volkswagen"),
        "WAU" | "WUA" => Some("Audi"),
        "VSS" => Some("SEAT"),
        "WBA" | "WBS" | "WBY" => Some("BMW"),
        "WDB" | "WDD" | "WDC" | "W1K" => Some("Mercedes-Benz"),
        "WF0" | "1FA" | "1FT" => Some("Ford"),
        "VF1" => Some("Renault"),
        "VF3" => Some("Peugeot"),
        "VF7" => Some("Citroën"),
        "TMA" | "KMH" => Some("Hyundai"),
        "U5Y" | "KNA" => Some("Kia"),
        "YV1" | "YV4" => Some("Volvo"),
        "W0L" | "VXK" => Some("Opel"),
        "ZFA" => Some("Fiat"),
        _ => match p2 {
            "JT" => Some("Toyota"),
            "JH" | "SH" => Some("Honda"),
            "JM" => Some("Mazda"),
            _ => None,
        },
    }
}

/// Parses an OBD-II Mode 09 PID 02 response (single or multi-frame) into a 17-char VIN.
pub fn decode_vin_response(raw: &str) -> Option<String> {
    let mut cleaned_tokens = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        let after_colon = if let Some(idx) = trimmed.find(':') {
            &trimmed[idx + 1..]
        } else {
            trimmed
        };
        let compact: String = after_colon
            .chars()
            .filter(|c| c.is_ascii_hexdigit())
            .collect();
        if compact.len() >= 2 && compact.len() % 2 == 0 {
            for i in (0..compact.len()).step_by(2) {
                if let Ok(b) = u8::from_str_radix(&compact[i..i + 2], 16) {
                    cleaned_tokens.push(b);
                }
            }
        }
    }

    let pos = cleaned_tokens
        .windows(3)
        .position(|w| w == [0x49, 0x02, 0x01])?;
    let payload = &cleaned_tokens[pos + 3..];
    let vin_chars: String = payload
        .iter()
        .copied()
        .filter(|b| b.is_ascii_alphanumeric())
        .map(|b| b as char)
        .take(17)
        .collect();

    if vin_chars.len() == 17 {
        Some(vin_chars.to_ascii_uppercase())
    } else {
        None
    }
}

fn compact_hex_bytes(raw: &str) -> Vec<u8> {
    let mut out = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        let after_colon = if let Some(idx) = trimmed.find(':') {
            &trimmed[idx + 1..]
        } else {
            trimmed
        };
        let hex: String = after_colon
            .chars()
            .filter(|c| c.is_ascii_hexdigit())
            .collect();
        if hex.len() >= 2 && hex.len() % 2 == 0 {
            for i in (0..hex.len()).step_by(2) {
                if let Ok(b) = u8::from_str_radix(&hex[i..i + 2], 16) {
                    out.push(b);
                }
            }
        }
    }
    out
}

/// Decodes OBD-II Mode 03 (0x43) or Mode 07 (0x47) DTC response bytes into unique codes.
pub fn decode_mode03_dtcs(raw: &str) -> Vec<String> {
    let bytes = compact_hex_bytes(raw);
    let mut codes = Vec::new();
    let mut seen = HashSet::new();

    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == 0x43 || bytes[i] == 0x47 {
            let mut j = i + 1;
            // On ISO 15765-4 CAN, the byte immediately after 0x43/0x47 may be the DTC count
            if bytes.len() > j + 1 && (bytes.len() - j) % 2 == 1 {
                j += 1;
            }
            while j + 1 < bytes.len() {
                if let Some(code) = dtc_db::decode_obd_dtc_bytes(bytes[j], bytes[j + 1]) {
                    if seen.insert(code.clone()) {
                        codes.push(code);
                    }
                }
                j += 2;
            }
            break;
        }
        i += 1;
    }

    codes
}

/// Decodes OBD-II Mode 01 PID 01 readiness status bytes (A, B, C, D).
pub fn decode_readiness_0101(raw: &str) -> Vec<ReadinessItem> {
    let Some(bytes) = parse_obd_data_bytes(raw, 0x01) else {
        return Vec::new();
    };
    if bytes.len() < 4 {
        return Vec::new();
    }
    let b = bytes[1];
    let c = bytes[2];
    let d = bytes[3];
    let is_compression = (b & 0x08) != 0;

    let mut items = Vec::new();
    let mut push_mon = |name: &str, supported: bool, incomplete: bool| {
        if !supported {
            return;
        }
        let ok = !incomplete;
        items.push(ReadinessItem {
            name: name.to_string(),
            ok,
            label: if ok { "Vyhovuje" } else { "Nedokončeno" }.to_string(),
            note: if ok {
                "Test emisního monitoru proběhl úspěšně.".to_string()
            } else {
                "Monitor zatím nebyl dokončen po posledním vymazání nebo kvůli závadě.".to_string()
            },
        });
    };

    push_mon("Výpadky spalování", (b & 0x01) != 0, (b & 0x10) != 0);
    push_mon("Palivový systém", (b & 0x02) != 0, (b & 0x20) != 0);
    push_mon("Komponenty motoru", (b & 0x04) != 0, (b & 0x40) != 0);

    if is_compression {
        push_mon("Katalyzátor NMHC", (c & 0x01) != 0, (d & 0x01) != 0);
        push_mon("NOx / SCR systém", (c & 0x02) != 0, (d & 0x02) != 0);
        push_mon("Plnicí tlak turba", (c & 0x08) != 0, (d & 0x08) != 0);
        push_mon("Snímač výfukových plynů", (c & 0x20) != 0, (d & 0x20) != 0);
        push_mon("Filtr DPF", (c & 0x40) != 0, (d & 0x40) != 0);
        push_mon("EGR / VVT systém", (c & 0x80) != 0, (d & 0x80) != 0);
    } else {
        push_mon("Katalyzátor", (c & 0x01) != 0, (d & 0x01) != 0);
        push_mon("Systém EVAP", (c & 0x04) != 0, (d & 0x04) != 0);
        push_mon("Lambda sonda (O2)", (c & 0x20) != 0, (d & 0x20) != 0);
        push_mon("Vyhřívání lambda sondy", (c & 0x40) != 0, (d & 0x40) != 0);
        push_mon("EGR systém", (c & 0x80) != 0, (d & 0x80) != 0);
    }

    items
}

fn severity_slug(label: &str) -> &'static str {
    match label {
        "Vysoká" => "high",
        "Střední" => "med",
        _ => "ok",
    }
}

fn build_live_readings_elm(port: &mut dyn serialport::SerialPort) -> Vec<LiveReading> {
    let mut list = Vec::new();

    if let Ok(raw) = exchange_ascii(port, "010C\r", 450, Some('>')) {
        if let Some(v) = decode_rpm(&raw) {
            list.push(LiveReading {
                id: "rpm".to_string(),
                name: "Otáčky motoru".to_string(),
                kind: "raw".to_string(),
                unit: "ot./min".to_string(),
                dec: 0,
                value: v,
                norm_text: "živá hodnota OBD-II (010C)".to_string(),
                scale_min: 0.0,
                scale_max: 5000.0,
                anomaly: false,
            });
        }
    }
    if let Ok(raw) = exchange_ascii(port, "0105\r", 450, Some('>')) {
        if let Some(v) = decode_coolant_c(&raw) {
            list.push(LiveReading {
                id: "water".to_string(),
                name: "Teplota chladicí kapaliny".to_string(),
                kind: "temp".to_string(),
                unit: "°C".to_string(),
                dec: 0,
                value: v,
                norm_text: "provozní cca 85–95 °C".to_string(),
                scale_min: 40.0,
                scale_max: 120.0,
                anomaly: v > 105.0,
            });
        }
    }
    if let Ok(raw) = exchange_ascii(port, "015C\r", 450, Some('>')) {
        if let Some(v) = decode_oil_c(&raw) {
            list.push(LiveReading {
                id: "oil".to_string(),
                name: "Teplota oleje".to_string(),
                kind: "temp".to_string(),
                unit: "°C".to_string(),
                dec: 0,
                value: v,
                norm_text: "provozní cca 85–110 °C".to_string(),
                scale_min: 40.0,
                scale_max: 130.0,
                anomaly: v > 120.0,
            });
        }
    }
    if let Ok(raw) = exchange_ascii(port, "010B\r", 450, Some('>')) {
        if let Some(v) = decode_map_bar(&raw) {
            list.push(LiveReading {
                id: "boost".to_string(),
                name: "Tlak v sání (MAP)".to_string(),
                kind: "pressure".to_string(),
                unit: "bar".to_string(),
                dec: 2,
                value: v,
                norm_text: "absolutní tlak (010B)".to_string(),
                scale_min: 0.2,
                scale_max: 2.5,
                anomaly: false,
            });
        }
    }
    if let Ok(raw) = exchange_ascii(port, "010D\r", 450, Some('>')) {
        if let Some(v) = decode_speed_kmh(&raw) {
            list.push(LiveReading {
                id: "speed".to_string(),
                name: "Rychlost vozidla".to_string(),
                kind: "raw".to_string(),
                unit: "km/h".to_string(),
                dec: 0,
                value: v,
                norm_text: "OBD-II (010D)".to_string(),
                scale_min: 0.0,
                scale_max: 200.0,
                anomaly: false,
            });
        }
    }
    if let Ok(raw) = exchange_ascii(port, "ATRV\r", 400, Some('>')) {
        if let Some(v) = decode_atrv_voltage(&raw) {
            list.push(LiveReading {
                id: "volt".to_string(),
                name: "Napětí baterie".to_string(),
                kind: "raw".to_string(),
                unit: "V".to_string(),
                dec: 1,
                value: v,
                norm_text: "norma 12,2–14,8 V".to_string(),
                scale_min: 10.5,
                scale_max: 15.5,
                anomaly: v < 11.8 || v > 15.0,
            });
        }
    }

    list
}

pub fn run_auto_scan(adapter: &str, port_name: &str) -> Result<AutoScanPayload, String> {
    let resolved_port = resolve_port_name(port_name)?;

    if adapter == "ELM327 / vLinker" {
        let (mut port, _baud, fw) = open_elm327(&resolved_port)?;
        let _ = exchange_ascii(port.as_mut(), "ATSP0\r", 600, Some('>'));
        let proto = exchange_ascii(port.as_mut(), "ATDP\r", 600, Some('>'))
            .unwrap_or_default()
            .replace('>', "")
            .trim()
            .to_string();
        let volt_raw = exchange_ascii(port.as_mut(), "ATRV\r", 500, Some('>'))
            .unwrap_or_default()
            .replace('>', "")
            .trim()
            .to_string();

        let vin_raw = exchange_ascii(port.as_mut(), "0902\r", 1500, Some('>')).unwrap_or_default();
        let vin = decode_vin_response(&vin_raw).unwrap_or_default();

        let dtc_raw = exchange_ascii(port.as_mut(), "03\r", 1200, Some('>')).unwrap_or_default();
        let pending_raw = exchange_ascii(port.as_mut(), "07\r", 1000, Some('>')).unwrap_or_default();
        let mut codes = decode_mode03_dtcs(&dtc_raw);
        for c in decode_mode03_dtcs(&pending_raw) {
            if !codes.contains(&c) {
                codes.push(c);
            }
        }

        let readiness_raw =
            exchange_ascii(port.as_mut(), "0101\r", 800, Some('>')).unwrap_or_default();
        let readiness = decode_readiness_0101(&readiness_raw);
        let channels = build_live_readings_elm(port.as_mut());

        if vin.is_empty() && channels.is_empty() && readiness.is_empty() && codes.is_empty() {
            return Err(format!(
                "Adaptér na portu {resolved_port} ({fw}) odpověděl, ale řídicí jednotka vozidla nevrátila žádná OBD-II data. Zapněte zapalování a zkontrolujte zasunutí kabelu."
            ));
        }

        let faults: Vec<FaultData> = codes
            .iter()
            .map(|code| {
                let (title, sev_label) = dtc_db::lookup_dtc_cs(code);
                FaultData {
                    code: code.clone(),
                    title: title.to_string(),
                    sev: severity_slug(sev_label).to_string(),
                    sev_label: sev_label.to_string(),
                    ecu: "01 · Řídicí jednotka motoru (OBD-II)".to_string(),
                    occurrences: "—".to_string(),
                    mileage: "—".to_string(),
                    description: format!(
                        "Chybový kód {code} vyčtený ze standardní paměti závad OBD-II (Mode 03/07)."
                    ),
                    causes: Vec::new(),
                }
            })
            .collect();

        let make = decode_wmi_manufacturer(&vin).unwrap_or("Vozidlo OBD-II");
        let name = if vin.is_empty() {
            format!("Připojené vozidlo ({})", if proto.is_empty() { "OBD-II" } else { &proto })
        } else {
            format!("{make} · {vin}")
        };

        let engine_mod = ScannedModule {
            id: "01".to_string(),
            name: "Motor (OBD-II)".to_string(),
            short_name: "Motor".to_string(),
            installed: true,
            categories: vec!["installed".to_string(), "common".to_string(), "drivetrain".to_string()],
            sw: fw.clone(),
            hw: "—".to_string(),
            component: "Standardní rozhraní OBD-II".to_string(),
            coding: "—".to_string(),
            protocol: if proto.is_empty() {
                "OBD-II (AUTO)".to_string()
            } else {
                proto.clone()
            },
            faults,
            readiness,
            output_tests: Vec::new(),
            basic_settings: Vec::new(),
            adaptations: Vec::new(),
            coding_bytes: Vec::new(),
            channels: None,
        };

        return Ok(AutoScanPayload {
            vehicle: VehicleScanInfo {
                name,
                short_name: make.to_string(),
                vin,
                protocol: if proto.is_empty() {
                    "OBD-II".to_string()
                } else {
                    proto
                },
                voltage: volt_raw,
                firmware: fw,
                port: resolved_port,
                adapter: adapter.to_string(),
            },
            modules: vec![engine_mod],
            channels,
            note: Some(
                "Připojeno přes standard OBD-II (ELM327 / vLinker): k dispozici je jednotka motoru, chyby, připravenost a živé PID hodnoty.".to_string(),
            ),
        });
    }

    // Autocom CDP+ USB read-only handshake
    let mut port = serialport::new(&resolved_port, 115200)
        .timeout(Duration::from_millis(250))
        .open()
        .map_err(|e| {
            let extra = detect_ftdi_missing_driver_hint()
                .map(|h| format!(" {h}"))
                .unwrap_or_default();
            format!("Port {resolved_port} nelze otevřít: {e}.{extra}")
        })?;

    let resp_id = exchange_ascii(port.as_mut(), "*20A\r", 700, Some('\n'))
        .unwrap_or_default()
        .replace(['\r', '\n'], " ")
        .trim()
        .to_string();
    let resp_v = exchange_ascii(port.as_mut(), "*668\r", 700, Some('\n'))
        .unwrap_or_default()
        .replace(['\r', '\n'], " ")
        .trim()
        .to_string();

    if resp_id.is_empty() && resp_v.is_empty() {
        return Err(format!(
            "Kabel Autocom CDP+ na portu {resolved_port} neodpověděl. Zkontrolujte napájení z OBD zásuvky vozidla a zapnuté zapalování."
        ));
    }

    let mut channels = Vec::new();
    if let Some(v) = decode_atrv_voltage(&resp_v) {
        if v > 5.0 && v < 20.0 {
            channels.push(LiveReading {
                id: "volt".to_string(),
                name: "Napětí na OBD zásuvce".to_string(),
                kind: "raw".to_string(),
                unit: "V".to_string(),
                dec: 1,
                value: v,
                norm_text: "norma 12,2–14,8 V".to_string(),
                scale_min: 10.5,
                scale_max: 15.5,
                anomaly: v < 11.8 || v > 15.0,
            });
        }
    }

    Ok(AutoScanPayload {
        vehicle: VehicleScanInfo {
            name: format!("Rozhraní Autocom CDP+ ({resolved_port})"),
            short_name: "Autocom CDP+".to_string(),
            vin: String::new(),
            protocol: "Autocom CDP+ Serial".to_string(),
            voltage: resp_v,
            firmware: resp_id.clone(),
            port: resolved_port,
            adapter: adapter.to_string(),
        },
        modules: vec![ScannedModule {
            id: "01".to_string(),
            name: "Rozhraní vozidla (Autocom CDP+)".to_string(),
            short_name: "CDP+".to_string(),
            installed: true,
            categories: vec!["installed".to_string(), "common".to_string()],
            sw: if resp_id.is_empty() { "—".to_string() } else { resp_id },
            hw: "VID_0403 / PID_D6DA".to_string(),
            component: "Autocom CDP+ USB".to_string(),
            coding: "—".to_string(),
            protocol: "Proprietární sériový protokol".to_string(),
            faults: Vec::new(),
            readiness: Vec::new(),
            output_tests: Vec::new(),
            basic_settings: Vec::new(),
            adaptations: Vec::new(),
            coding_bytes: Vec::new(),
            channels: None,
        }],
        channels,
        note: Some(
            "Kabel Autocom CDP+ odpověděl na základní identifikaci a napětí. Úplné čtení všech značkových jednotek vyžaduje konkrétní protokol vozidla (pro univerzální čtení chyb a živých dat doporučujeme adaptér ELM327 / vLinker).".to_string(),
        ),
    })
}

pub fn read_live_sensors(adapter: &str, port_name: &str) -> Result<Vec<LiveReading>, String> {
    let resolved_port = resolve_port_name(port_name)?;
    if adapter == "ELM327 / vLinker" {
        let (mut port, _baud, _fw) = open_elm327(&resolved_port)?;
        return Ok(build_live_readings_elm(port.as_mut()));
    }
    let mut port = serialport::new(&resolved_port, 115200)
        .timeout(Duration::from_millis(250))
        .open()
        .map_err(|e| format!("Port {resolved_port} nelze otevřít: {e}"))?;
    let resp_v = exchange_ascii(port.as_mut(), "*668\r", 500, Some('\n')).unwrap_or_default();
    if let Some(v) = decode_atrv_voltage(&resp_v) {
        if v > 5.0 && v < 20.0 {
            return Ok(vec![LiveReading {
                id: "volt".to_string(),
                name: "Napětí na OBD zásuvce".to_string(),
                kind: "raw".to_string(),
                unit: "V".to_string(),
                dec: 1,
                value: v,
                norm_text: "norma 12,2–14,8 V".to_string(),
                scale_min: 10.5,
                scale_max: 15.5,
                anomaly: v < 11.8 || v > 15.0,
            }]);
        }
    }
    Ok(Vec::new())
}

pub fn clear_dtcs_hardware(adapter: &str, port_name: &str) -> Result<String, String> {
    let resolved_port = resolve_port_name(port_name)?;
    if adapter == "ELM327 / vLinker" {
        let (mut port, _baud, _fw) = open_elm327(&resolved_port)?;
        let resp = exchange_ascii(port.as_mut(), "04\r", 1500, Some('>'))?;
        let compact: String = resp.chars().filter(|c| c.is_ascii_hexdigit()).collect();
        if compact.contains("44") {
            return Ok(format!(
                "Paměť závad OBD-II byla přes {resolved_port} úspěšně vymazána (odezva 44)."
            ));
        }
        return Err(format!(
            "Řídicí jednotka nepotvrdila vymazání závad (odpověď: {}). Ujistěte se, že je zapnuté zapalování a motor je vypnutý.",
            resp.trim()
        ));
    }

    Err(
        "Mazání chyb přes proprietární protokol Autocom CDP+ zatím vyžaduje přímé párování konkrétní jednotky. Pro standardní mazání chyb motoru (Mode 04) použijte adaptér ELM327 / vLinker."
            .to_string(),
    )
}

/// Parses hex bytes after an OBD-II mode 01 response prefix (e.g. "41 0C 0C D0").
fn parse_obd_data_bytes(raw: &str, pid: u8) -> Option<Vec<u8>> {
    let tokens: Vec<u8> = raw
        .split(|c: char| !c.is_ascii_hexdigit())
        .filter(|s| s.len() == 2)
        .filter_map(|s| u8::from_str_radix(s, 16).ok())
        .collect();
    for w in tokens.windows(2) {
        if w[0] == 0x41 && w[1] == pid {
            if let Some(pos) = tokens.windows(2).position(|x| x == [0x41, pid]) {
                return Some(tokens[pos + 2..].to_vec());
            }
        }
    }
    None
}

pub fn decode_rpm(raw: &str) -> Option<f64> {
    let b = parse_obd_data_bytes(raw, 0x0C)?;
    if b.len() < 2 {
        return None;
    }
    Some(((b[0] as f64) * 256.0 + (b[1] as f64)) / 4.0)
}

pub fn decode_coolant_c(raw: &str) -> Option<f64> {
    let b = parse_obd_data_bytes(raw, 0x05)?;
    Some((*b.first()? as f64) - 40.0)
}

pub fn decode_oil_c(raw: &str) -> Option<f64> {
    let b = parse_obd_data_bytes(raw, 0x5C)?;
    Some((*b.first()? as f64) - 40.0)
}

pub fn decode_map_bar(raw: &str) -> Option<f64> {
    let b = parse_obd_data_bytes(raw, 0x0B)?;
    Some((*b.first()? as f64) / 100.0)
}

pub fn decode_speed_kmh(raw: &str) -> Option<f64> {
    let b = parse_obd_data_bytes(raw, 0x0D)?;
    Some(*b.first()? as f64)
}

pub fn decode_atrv_voltage(raw: &str) -> Option<f64> {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_digit() || *c == '.' || *c == ',')
        .collect::<String>()
        .replace(',', ".");
    cleaned.parse::<f64>().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_elm_pids() {
        assert_eq!(decode_rpm("41 0C 0C D0"), Some(820.0));
        assert_eq!(decode_coolant_c("41 05 82"), Some(90.0));
        assert_eq!(decode_oil_c("41 5C 86"), Some(94.0));
        assert_eq!(decode_map_bar("41 0B 69"), Some(1.05));
        assert_eq!(decode_speed_kmh("41 0D 4C"), Some(76.0));
        assert_eq!(decode_atrv_voltage("13.8V\r>"), Some(13.8));
    }

    #[test]
    fn decodes_vin_and_manufacturer() {
        let raw = "0: 49 02 01 57 56 57\n1: 5A 5A 5A 31 4B 5A 39\n2: 50 30 30 30 30 30 31\r>";
        let vin = decode_vin_response(raw).expect("Should decode valid 17-char VIN");
        assert_eq!(vin, "WVWZZZ1KZ9P000001");
        assert_eq!(decode_wmi_manufacturer(&vin), Some("Volkswagen"));
    }

    #[test]
    fn decodes_mode03_dtcs_cleanly() {
        let raw = "43 02 01 01 04 20 00 00\r>";
        assert_eq!(decode_mode03_dtcs(raw), vec!["P0101", "P0420"]);
    }

    #[test]
    fn decodes_readiness_bytes() {
        let items = decode_readiness_0101("41 01 82 07 65 04");
        assert!(!items.is_empty());
        assert!(items.iter().any(|m| m.name == "Palivový systém" && m.ok));
        assert!(items.iter().any(|m| m.name == "Systém EVAP" && !m.ok));
    }

    #[test]
    fn identifies_autocom_vid_pid() {
        assert_eq!(
            identify_usb_adapter(0x0403, 0xD6DA),
            Some("Autocom CDP+ USB")
        );
    }
}
