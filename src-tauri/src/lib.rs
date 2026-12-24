pub mod dtc_db;
pub mod gemini;
pub mod safety;
pub mod serial;
pub mod storage;

use gemini::{ChatResponsePayload, KeyVerifyResult};
use safety::{AllowedActionType, SafetyGate, SafetyMode};
use serial::{AutoScanPayload, LiveReading, PortInfo, PortTestResult};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use storage::{AppSettings, HistoryRecord};
use tauri::State;
use tauri_plugin_opener::OpenerExt;
use uuid::Uuid;

pub struct AppRuntime {
    pub settings: Mutex<AppSettings>,
    pub history: Mutex<Vec<HistoryRecord>>,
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
    pub history_records: Vec<HistoryRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoScanResponse {
    pub scan: AutoScanPayload,
    pub history_records: Vec<HistoryRecord>,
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
    let history_records = state
        .history
        .lock()
        .map_err(|_| "Nelze načíst historii.".to_string())?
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
        history_records,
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
async fn run_auto_scan(
    adapter: String,
    port: String,
    state: State<'_, AppRuntime>,
) -> Result<AutoScanResponse, String> {
    let auto_save = state
        .settings
        .lock()
        .map_err(|_| "Nelze přečíst nastavení.".to_string())?
        .auto_save;

    let scan = tokio::task::spawn_blocking(move || serial::run_auto_scan(&adapter, &port))
        .await
        .map_err(|e| format!("Chyba při spouštění Auto-Scan: {e}"))??;

    let updated_history = if auto_save {
        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let faults: Vec<String> = scan
            .modules
            .iter()
            .flat_map(|m| m.faults.iter().map(|f| f.code.clone()))
            .collect();
        let boost_bar = scan.channels.iter().find(|c| c.id == "boost").map(|c| c.value);
        let water_c = scan.channels.iter().find(|c| c.id == "water").map(|c| c.value);
        let volt = scan.channels.iter().find(|c| c.id == "volt").map(|c| c.value);

        let rec = HistoryRecord {
            id: format!("scan-{}-{}", now_secs, &Uuid::new_v4().to_string()[..8]),
            date: format!("Záznam #{now_secs}"),
            vehicle: scan.vehicle.name.clone(),
            vehicle_short: scan.vehicle.short_name.clone(),
            vin: scan.vehicle.vin.clone(),
            mileage: "—".to_string(),
            adapter: scan.vehicle.adapter.clone(),
            port: scan.vehicle.port.clone(),
            faults: faults.clone(),
            boost_bar,
            dpf_pct: None,
            volt,
            water_c,
            trend: if faults.is_empty() {
                "Auto-Scan dokončen bez nalezených závad.".to_string()
            } else {
                format!("Nalezeny kódy závad: {}.", faults.join(", "))
            },
        };

        let mut list = state
            .history
            .lock()
            .map_err(|_| "Nelze uložit historii.".to_string())?;
        list.insert(0, rec);
        if list.len() > 100 {
            list.truncate(100);
        }
        storage::save_history(&list).ok();
        list.clone()
    } else {
        state
            .history
            .lock()
            .map_err(|_| "Nelze načíst historii.".to_string())?
            .clone()
    };

    Ok(AutoScanResponse {
        scan,
        history_records: updated_history,
    })
}

#[tauri::command]
async fn read_live_sensors(adapter: String, port: String) -> Result<Vec<LiveReading>, String> {
    tokio::task::spawn_blocking(move || serial::read_live_sensors(&adapter, &port))
        .await
        .map_err(|e| format!("Chyba při čtení živých dat: {e}"))?
}

#[tauri::command]
async fn clear_module_faults_direct(
    adapter: String,
    port: String,
    _module_id: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || serial::clear_dtcs_hardware(&adapter, &port))
        .await
        .map_err(|e| format!("Chyba při mazání závad: {e}"))?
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
async fn confirm_pending_action(
    approval_id: String,
    state: State<'_, AppRuntime>,
) -> Result<ConfirmedActionResult, String> {
    let (mode, adapter, port) = {
        let s = state
            .settings
            .lock()
            .map_err(|_| "Nelze přečíst bezpečnostní režim.".to_string())?;
        (s.safety_mode, s.adapter.clone(), s.port.clone())
    };

    // Single-use token verification & hard ReadOnly refusal inside Rust
    let action = state.safety_gate.approve_and_take(mode, &approval_id)?;

    let message = match action.action_type {
        AllowedActionType::ClearModuleFaults | AllowedActionType::ClearAllFaults => {
            let a = adapter.clone();
            let p = port.clone();
            tokio::task::spawn_blocking(move || serial::clear_dtcs_hardware(&a, &p))
                .await
                .map_err(|e| format!("Chyba komunikace: {e}"))??
        }
        _ => {
            return Err(
                "Tato pokročilá servisní funkce vyžaduje aktivní značkovou relaci UDS/VAG s připojeným kompatibilním kabelem. Přes univerzální OBD-II nelze tento zápis bezpečně provést."
                    .to_string(),
            );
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
    let initial_history = storage::load_history();
    let runtime = AppRuntime {
        settings: Mutex::new(initial_settings),
        history: Mutex::new(initial_history),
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
            run_auto_scan,
            read_live_sensors,
            clear_module_faults_direct,
            chat_send,
            confirm_pending_action,
            cancel_pending_action,
            save_protocol_file,
            open_external_url
        ])
        .run(tauri::generate_context!())
        .expect("Chyba při spuštění aplikace Autodiag");
}
