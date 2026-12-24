pub mod dtc_db;
pub mod gemini;
pub mod safety;
pub mod serial;
pub mod storage;

use gemini::{ChatResponsePayload, KeyVerifyResult};
use safety::{AllowedActionType, SafetyGate, SafetyMode};
use serial::{PortInfo, PortTestResult};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use storage::AppSettings;
use tauri::State;
use tauri_plugin_opener::OpenerExt;

pub struct AppRuntime {
    pub settings: Mutex<AppSettings>,
    pub safety_gate: SafetyGate,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InitPayload {
    pub settings: AppSettings,
    pub gemini_key_saved: bool,
    pub gemini_key_masked: String,
    pub available_ports: Vec<PortInfo>,
    pub ftdi_driver_hint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfirmedActionResult {
    pub ok: bool,
    pub action_type: AllowedActionType,
    pub module_id: String,
    pub target_id: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveKeyPayload {
    pub saved: bool,
    pub masked: String,
}

#[tauri::command]
async fn get_app_state_init(state: State<'_, AppRuntime>) -> Result<InitPayload, String> {
    let settings = state
        .settings
        .lock()
        .map_err(|_| "Nelze načíst nastavení.".to_string())?
        .clone();
    let masked = storage::get_gemini_key_masked().unwrap_or_default();
    let saved = !masked.is_empty();

    let (ports, ftdi_hint) = tokio::task::spawn_blocking(|| {
        (
            serial::list_serial_ports(),
            serial::detect_ftdi_missing_driver_hint(),
        )
    })
    .await
    .map_err(|e| format!("Chyba při hledání portů: {e}"))?;

    Ok(InitPayload {
        settings,
        gemini_key_saved: saved,
        gemini_key_masked: masked,
        available_ports: ports,
        ftdi_driver_hint: ftdi_hint,
    })
}

#[tauri::command]
fn save_app_settings(
    new_settings: AppSettings,
    state: State<'_, AppRuntime>,
) -> Result<AppSettings, String> {
    let saved = storage::save_settings(&new_settings)?;
    if saved.safety_mode == SafetyMode::ReadOnly {
        state.safety_gate.clear_all();
    }
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "Nelze uložit nastavení do paměti.".to_string())?;
    *guard = saved.clone();
    Ok(saved)
}

#[tauri::command]
fn save_gemini_api_key(key: String) -> Result<SaveKeyPayload, String> {
    let masked = storage::save_gemini_api_key(&key)?;
    Ok(SaveKeyPayload {
        saved: !masked.is_empty(),
        masked,
    })
}

#[tauri::command]
fn delete_gemini_api_key() -> Result<(), String> {
    storage::delete_gemini_api_key()
}

#[tauri::command]
async fn verify_gemini_api_key(
    candidate_key: Option<String>,
    state: State<'_, AppRuntime>,
) -> Result<KeyVerifyResult, String> {
    let model = state
        .settings
        .lock()
        .map_err(|_| "Nelze přečíst vybraný model.".to_string())?
        .gemini_model
        .clone();
    let key = candidate_key
        .map(|k| k.trim().to_string())
        .filter(|k| !k.is_empty())
        .or_else(storage::get_gemini_api_key)
        .unwrap_or_default();
    Ok(gemini::verify_api_key(&key, &model).await)
}

#[tauri::command]
async fn list_serial_ports() -> Result<Vec<PortInfo>, String> {
    tokio::task::spawn_blocking(serial::list_serial_ports)
        .await
        .map_err(|e| format!("Chyba výčtu portů: {e}"))
}

#[tauri::command]
async fn test_serial_port(adapter: String, port: String) -> Result<PortTestResult, String> {
    tokio::task::spawn_blocking(move || serial::test_port_connection(&adapter, &port))
        .await
        .map_err(|e| format!("Chyba testu portu: {e}"))
}

#[tauri::command]
async fn chat_send(
    message: String,
    vehicle_context_json: String,
    state: State<'_, AppRuntime>,
) -> Result<ChatResponsePayload, String> {
    let (model, safety_mode, web_search_enabled) = {
        let s = state
            .settings
            .lock()
            .map_err(|_| "Nelze přečíst nastavení.".to_string())?;
        (s.gemini_model.clone(), s.safety_mode, s.web_search_enabled)
    };
    let api_key = storage::get_gemini_api_key();

    gemini::send_chat(
        api_key,
        &model,
        safety_mode,
        web_search_enabled,
        &message,
        &vehicle_context_json,
        &state.safety_gate,
    )
    .await
}

#[tauri::command]
fn confirm_pending_action(
    approval_id: String,
    state: State<'_, AppRuntime>,
) -> Result<ConfirmedActionResult, String> {
    let mode = state
        .settings
        .lock()
        .map_err(|_| "Nelze přečíst bezpečnostní režim.".to_string())?
        .safety_mode;

    // Single-use token verification & hard ReadOnly refusal inside Rust
    let action = state.safety_gate.approve_and_take(mode, &approval_id)?;

    let message = match action.action_type {
        AllowedActionType::ClearModuleFaults => {
            format!("Paměť závad jednotky {} byla po vašem potvrzení vymazána.", action.module_id)
        }
        AllowedActionType::ClearAllFaults => {
            "Chyby ve všech nainstalovaných jednotkách byly po vašem potvrzení vymazány.".to_string()
        }
        AllowedActionType::ResetServiceInterval => {
            "Servisní interval byl po vašem potvrzení resetován na 15 000 km / 365 dní.".to_string()
        }
        AllowedActionType::EpbOpen => {
            "Zadní elektrická parkovací brzda (EPB) byla otevřena do servisní polohy.".to_string()
        }
        AllowedActionType::EpbClose => {
            "Zadní elektrická parkovací brzda (EPB) byla zavřena do provozní polohy.".to_string()
        }
        AllowedActionType::BatteryAdaptation => {
            "Přizpůsobení baterie bylo po vašem potvrzení uloženo.".to_string()
        }
        AllowedActionType::RunOutputTest => {
            format!("Test akčních členů v jednotce {} byl dokončen.", action.module_id)
        }
        AllowedActionType::RunBasicSetting => {
            format!("Základní nastavení v jednotce {} bylo dokončeno.", action.module_id)
        }
    };

    Ok(ConfirmedActionResult {
        ok: true,
        action_type: action.action_type,
        module_id: action.module_id,
        target_id: action.target_id,
        message,
    })
}

#[tauri::command]
fn cancel_pending_action(approval_id: String, state: State<'_, AppRuntime>) -> Result<bool, String> {
    Ok(state.safety_gate.cancel(&approval_id))
}

#[tauri::command]
fn save_protocol_file(filename: String, content: String) -> Result<String, String> {
    storage::save_protocol_to_disk(&filename, &content)
}

#[tauri::command]
fn open_external_url(url: String, app: tauri::AppHandle) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Err("Nepovolený odkaz — povoleny jsou pouze adresy http/https.".to_string());
    }
    app.opener()
        .open_url(trimmed, None::<&str>)
        .map_err(|e| format!("Nelze otevřít odkaz: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_settings = storage::load_settings();
    let runtime = AppRuntime {
        settings: Mutex::new(initial_settings),
        safety_gate: SafetyGate::new(),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(runtime)
        .invoke_handler(tauri::generate_handler![
            get_app_state_init,
            save_app_settings,
            save_gemini_api_key,
            delete_gemini_api_key,
            verify_gemini_api_key,
            list_serial_ports,
            test_serial_port,
            chat_send,
            confirm_pending_action,
            cancel_pending_action,
            save_protocol_file,
            open_external_url
        ])
        .run(tauri::generate_context!())
        .expect("Chyba při spuštění aplikace Autodiag");
}
