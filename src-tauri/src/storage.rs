use crate::safety::SafetyMode;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

const KEYRING_SERVICE: &str = "Autodiag";
const KEYRING_USER: &str = "gemini_api_key";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub adapter: String,
    pub port: String,
    pub wsc: String,
    pub interval: u32,
    pub pressure_unit: String,
    pub temp_unit: String,
    pub export_format: String,
    pub auto_save: bool,
    pub sound_alert: bool,
    pub gemini_model: String,
    pub safety_mode: SafetyMode,
    pub web_search_enabled: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            adapter: "Autocom CDP+ USB".to_string(),
            port: "Automaticky".to_string(),
            wsc: "73430".to_string(),
            interval: 500,
            pressure_unit: "bar".to_string(),
            temp_unit: "C".to_string(),
            export_format: "txt".to_string(),
            auto_save: true,
            sound_alert: false,
            gemini_model: "gemini-4-hydrogen".to_string(),
            safety_mode: SafetyMode::ReadOnly,
            web_search_enabled: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryRecord {
    pub id: String,
    pub date: String,
    pub vehicle: String,
    pub vehicle_short: String,
    pub vin: String,
    pub mileage: String,
    pub adapter: String,
    pub port: String,
    pub faults: Vec<String>,
    pub boost_bar: Option<f64>,
    pub dpf_pct: Option<f64>,
    pub volt: Option<f64>,
    pub water_c: Option<f64>,
    pub trend: String,
}

pub fn sanitize_settings(mut s: AppSettings) -> AppSettings {
    let allowed_adapters = ["Autocom CDP+ USB", "ELM327 / vLinker"];
    if !allowed_adapters.contains(&s.adapter.as_str()) {
        s.adapter = "Autocom CDP+ USB".to_string();
    }

    if s.port.trim().is_empty() {
        s.port = "Automaticky".to_string();
    }

    let wsc_digits: String = s.wsc.chars().filter(|c| c.is_ascii_digit()).take(5).collect();
    s.wsc = if wsc_digits.is_empty() {
        "73430".to_string()
    } else {
        wsc_digits
    };

    if ![250, 500, 1000].contains(&s.interval) {
        s.interval = 500;
    }

    if !["bar", "kPa", "psi"].contains(&s.pressure_unit.as_str()) {
        s.pressure_unit = "bar".to_string();
    }
    if !["C", "F"].contains(&s.temp_unit.as_str()) {
        s.temp_unit = "C".to_string();
    }
    if !["txt", "json"].contains(&s.export_format.as_str()) {
        s.export_format = "txt".to_string();
    }
    if !["gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-4-neon"]
        .contains(&s.gemini_model.as_str())
    {
        s.gemini_model = "gemini-4-hydrogen".to_string();
    }
    s
}

fn app_config_dir() -> Result<PathBuf, String> {
    let base = dirs::config_dir()
        .or_else(dirs::data_local_dir)
        .ok_or_else(|| "Nelze určit složku nastavení systému.".to_string())?;
    Ok(base.join("Autodiag"))
}

fn settings_file_path() -> Result<PathBuf, String> {
    Ok(app_config_dir()?.join("settings.json"))
}

fn history_file_path() -> Result<PathBuf, String> {
    Ok(app_config_dir()?.join("history.json"))
}

pub fn load_settings() -> AppSettings {
    let path = match settings_file_path() {
        Ok(p) => p,
        Err(_) => return AppSettings::default(),
    };
    let raw = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(_) => return AppSettings::default(),
    };
    let parsed: AppSettings = serde_json::from_str(&raw).unwrap_or_default();
    sanitize_settings(parsed)
}

pub fn save_settings(settings: &AppSettings) -> Result<AppSettings, String> {
    let clean = sanitize_settings(settings.clone());
    let path = settings_file_path()?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Nelze vytvořit složku nastavení: {e}"))?;
    }
    let json = serde_json::to_string_pretty(&clean)
        .map_err(|e| format!("Nelze uložit nastavení jako JSON: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Chyba zápisu nastavení: {e}"))?;
    Ok(clean)
}

pub fn load_history() -> Vec<HistoryRecord> {
    let path = match history_file_path() {
        Ok(p) => p,
        Err(_) => return Vec::new(),
    };
    let raw = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(_) => return Vec::new(),
    };
    serde_json::from_str::<Vec<HistoryRecord>>(&raw).unwrap_or_default()
}

pub fn save_history(records: &[HistoryRecord]) -> Result<(), String> {
    let path = history_file_path()?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Nelze vytvořit složku historie: {e}"))?;
    }
    let json = serde_json::to_string_pretty(records)
        .map_err(|e| format!("Nelze serializovat historii: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Chyba zápisu historie: {e}"))?;
    Ok(())
}

pub fn mask_api_key(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    if chars.len() <= 8 {
        return "••••".to_string();
    }
    let prefix: String = chars.iter().take(4).collect();
    let suffix: String = chars
        .iter()
        .rev()
        .take(4)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!("{prefix}••••{suffix}")
}

pub fn save_gemini_api_key(key: &str) -> Result<String, String> {
    let trimmed = key.trim();
    if trimmed.is_empty() {
        delete_gemini_api_key()?;
        return Ok(String::new());
    }
    if !trimmed.starts_with("AIza") || trimmed.len() < 20 {
        return Err(
            "Neplatný formát klíče — klíč Gemini začíná na AIza a má alespoň 20 znaků."
                .to_string(),
        );
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err("Klíč Gemini obsahuje nepovolené znaky.".to_string());
    }

    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|e| format!("Nelze otevřít správce pověření Windows: {e}"))?;
    entry
        .set_password(trimmed)
        .map_err(|e| format!("Nelze uložit klíč do správce pověření Windows: {e}"))?;

    Ok(mask_api_key(trimmed))
}

pub fn get_gemini_api_key() -> Option<String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok()?;
    let val = entry.get_password().ok()?;
    let trimmed = val.trim().to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

pub fn get_gemini_key_masked() -> Option<String> {
    get_gemini_api_key().map(|k| mask_api_key(&k))
}

pub fn delete_gemini_api_key() -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|e| format!("Nelze otevřít správce pověření Windows: {e}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Nelze odstranit klíč ze správce pověření: {e}")),
    }
}

pub fn sanitize_filename(name: &str) -> String {
    let base = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("autodiag-protokol.txt");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '-'
            }
        })
        .take(96)
        .collect();
    if cleaned.is_empty() || cleaned.starts_with('.') {
        "autodiag-protokol.txt".to_string()
    } else {
        cleaned
    }
}

pub fn save_protocol_to_disk(filename: &str, content: &str) -> Result<String, String> {
    let docs = dirs::document_dir()
        .or_else(dirs::home_dir)
        .ok_or_else(|| "Nelze najít složku Dokumenty.".to_string())?;
    let dir = docs.join("Autodiag").join("protocols");
    fs::create_dir_all(&dir).map_err(|e| format!("Nelze vytvořit složku protokolů: {e}"))?;
    let safe_name = sanitize_filename(filename);
    let full_path = dir.join(safe_name);
    fs::write(&full_path, content).map_err(|e| format!("Nelze uložit protokol: {e}"))?;
    Ok(full_path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_filename_blocks_path_traversal() {
        assert_eq!(sanitize_filename("../../evil.txt"), "evil.txt");
        assert_eq!(sanitize_filename("C:\\Windows\\system32\\x.json"), "x.json");
        assert_eq!(sanitize_filename("..."), "autodiag-protokol.txt");
    }

    #[test]
    fn mask_api_key_hides_middle() {
        assert_eq!(mask_api_key("AIzaSyDemoTestKey1234567890"), "AIza••••7890");
    }

    #[test]
    fn sanitize_settings_rejects_removed_simulator() {
        let s = AppSettings {
            adapter: "Simulátor".to_string(),
            port: "".to_string(),
            ..AppSettings::default()
        };
        let clean = sanitize_settings(s);
        assert_eq!(clean.adapter, "Autocom CDP+ USB");
        assert_eq!(clean.port, "Automaticky");
    }
}
