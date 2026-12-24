use serde::{Deserialize, Serialize};
use serialport::{SerialPortType, available_ports};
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

pub fn test_port_connection(adapter: &str, port_name: &str) -> PortTestResult {
    if adapter == "Simulátor" {
        return PortTestResult {
            ok: true,
            message: "Simulátor je aktivní · Připraveno pro čtení i bezpečné testování bez auta."
                .to_string(),
            voltage: Some("13.8 V".to_string()),
            firmware: Some("Autodiag Sim 1.0".to_string()),
        };
    }

    let resolved_port = if port_name == "Automaticky" {
        let ports = list_serial_ports();
        if let Some(found) = ports.iter().find(|p| p.adapter_hint.is_some()) {
            found.port_name.clone()
        } else if let Some(first) = ports.first() {
            first.port_name.clone()
        } else {
            let hint = detect_ftdi_missing_driver_hint();
            return PortTestResult {
                ok: false,
                message: hint.unwrap_or_else(|| {
                    "Nebyl nalezen žádný připojený sériový COM port. Připojte USB kabel a klikněte na Obnovit porty."
                        .to_string()
                }),
                voltage: None,
                firmware: None,
            };
        }
    } else {
        port_name.trim().to_string()
    };

    if adapter == "ELM327 / vLinker" {
        let baud_candidates = [38400u32, 115200u32];
        let mut last_err = String::new();
        for baud in baud_candidates {
            match serialport::new(&resolved_port, baud)
                .timeout(Duration::from_millis(250))
                .open()
            {
                Ok(mut port) => {
                    let _ = exchange_ascii(port.as_mut(), "ATZ\r", 1200, Some('>'));
                    let id = exchange_ascii(port.as_mut(), "ATI\r", 600, Some('>'))
                        .unwrap_or_default()
                        .replace('>', "")
                        .replace("ATI", "")
                        .trim()
                        .to_string();
                    let volt = exchange_ascii(port.as_mut(), "ATRV\r", 600, Some('>'))
                        .unwrap_or_default()
                        .replace('>', "")
                        .replace("ATRV", "")
                        .trim()
                        .to_string();
                    if !id.is_empty() {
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
                    last_err = format!(
                        "Port {resolved_port} se otevřel ({baud} Bd), ale adaptér neodpověděl na ATI."
                    );
                }
                Err(e) => {
                    last_err = format!("Port {resolved_port} nelze otevřít: {e}");
                }
            }
        }
        return PortTestResult {
            ok: false,
            message: last_err,
            voltage: None,
            firmware: None,
        };
    }

    // Autocom CDP+ USB — read-only non-destructive probe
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
    fn identifies_autocom_vid_pid() {
        assert_eq!(
            identify_usb_adapter(0x0403, 0xD6DA),
            Some("Autocom CDP+ USB")
        );
    }
}
