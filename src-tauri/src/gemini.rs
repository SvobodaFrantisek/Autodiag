use crate::safety::{
    ActionSource, AllowedActionType, PendingAction, ProposalDraft, SafetyGate, SafetyMode,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

const INTERACTIONS_ENDPOINT: &str = "https://generativelanguage.googleapis.com/v1beta/interactions";
const API_REVISION_HEADER: &str = "2026-05-20";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatResponsePayload {
    pub reply_text: String,
    pub citations: Vec<ActionSource>,
    pub pending_action: Option<PendingAction>,
    pub blocked_by_readonly: bool,
    pub used_live_api: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyVerifyResult {
    pub ok: bool,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ParsedFunctionCall {
    pub id: String,
    pub name: String,
    pub arguments: Value,
}

#[derive(Debug, Clone)]
pub struct ParsedInteraction {
    pub id: Option<String>,
    pub text: String,
    pub citations: Vec<ActionSource>,
    pub function_calls: Vec<ParsedFunctionCall>,
}

pub fn build_tools(safety_mode: SafetyMode, web_search_enabled: bool) -> Vec<Value> {
    let mut tools = Vec::new();

    if web_search_enabled {
        tools.push(json!({ "type": "google_search" }));
    }

    tools.push(json!({
        "type": "function",
        "name": "get_vehicle_snapshot",
        "description": "Vrátí aktuální vyčtený stav vozidla (VIN, připojený adaptér, aktivní chyby, živé hodnoty). Pouze pro čtení.",
        "parameters": {
            "type": "object",
            "properties": {}
        }
    }));

    // Strictly expose action proposals ONLY in Ask mode; NEVER in ReadOnly mode.
    if safety_mode == SafetyMode::Ask {
        tools.push(json!({
            "type": "function",
            "name": "propose_vehicle_action",
            "description": "Navrhne jednu akci ve vozidle k výslovnému schválení uživatelem. Nikdy ji sám nespouštěj — vždy nejprve vyhledej ověřený postup, vypiš VŠECHNY podmínky předem, VŠECHNA možná rizika a dopady (co se může stát) a jasný postup pro uživatele.",
            "parameters": {
                "type": "object",
                "properties": {
                    "action_type": {
                        "type": "string",
                        "enum": [
                            "clear_module_faults",
                            "clear_all_faults",
                            "run_output_test",
                            "run_basic_setting",
                            "reset_service_interval",
                            "epb_open",
                            "epb_close",
                            "battery_adaptation"
                        ]
                    },
                    "module_id": {
                        "type": "string",
                        "description": "Dvouznaková adresa řídicí jednotky (např. 01, 03, 17, 19)."
                    },
                    "target_id": {
                        "type": "string",
                        "description": "Volitelné ID konkrétního testu nebo základního nastavení."
                    },
                    "title": {
                        "type": "string",
                        "description": "Stručný český název navržené akce."
                    },
                    "summary": {
                        "type": "string",
                        "description": "Jasné shrnutí, co přesně tato akce ve vozidle provede."
                    },
                    "preconditions": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "Vše, co musí uživatel předem zkontrolovat nebo nastavit."
                    },
                    "risks": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "Všechny možné vedlejší účinky, ztráty dat a rizika — co se může stát."
                    },
                    "user_steps": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "Přesný doporučený postup pro uživatele."
                    }
                },
                "required": ["action_type", "module_id", "title", "summary", "preconditions", "risks", "user_steps"]
            }
        }));
    }

    tools
}

pub fn build_system_instruction(
    safety_mode: SafetyMode,
    web_search_enabled: bool,
    vehicle_context_json: &str,
) -> String {
    let search_clause = if web_search_enabled {
        "Když uživatel řeší závadu, opravu nebo servisní akci, používej vyhledávání google_search pro ověření správného postupu, podmínek a možných rizik. Vycházej ze spolehlivých zdrojů (např. Ross-Tech Wiki, oficiální dokumentace)."
    } else {
        "Vyhledávání na internetu je nyní vypnuté — spoléhej pouze na zjištěná data vozidla a obecné ověřené diagnostické znalosti, a upozorni uživatele, pokud si něčím nejsi jistý."
    };

    let safety_clause = match safety_mode {
        SafetyMode::ReadOnly => {
            "BEZPEČNOSTNÍ REŽIM: POUZE ČTENÍ (tvrdě vynuceno aplikací). \
             Nesmíš provádět ani navrhovat žádné automatické mazání závad, resetování intervalů, testy akčních členů, kódování ani jiné změny v autě. \
             Pokud uživatel žádá provedení zásahu, jasně a slušně to odmítni s vysvětlením, že režim Pouze čtení brání jakýmkoli změnám — můžeš pouze číst data, vysvětlit příčinu a popsat, co má uživatel provést sám nebo zkontrolovat v servisu."
        }
        SafetyMode::Ask => {
            "BEZPEČNOSTNÍ REŽIM: ZEPTAT SE PŘED AKCÍ. \
             Nikdy netvrď, že jsi akci již provedl. Chce-li uživatel jakoukoli změnu či test ve vozidle, \
             nejprve ověř postup a rizika (pokud je vyhledávání zapnuté) a poté zavolej nástroj propose_vehicle_action. \
             Do parametrů vždy vypiš kompletní podmínky předem, všechna možná rizika (co se může stát) a přesný postup pro uživatele. \
             Samotné spuštění provede aplikace až po výslovném potvrzení uživatelem v dialogovém okně."
        }
    };

    format!(
        "Jsi přesný, opatrný a srozumitelný český diagnostický poradce pro vozidla (aplikace Autodiag). \
         Piš česky, lidsky a bez zbytečné omáčky. Nevymýšlej si žádná neexistující data vozidla — pokud není žádné vozidlo připojené, otevřeně to řekni.\n\
         {safety_clause}\n\
         {search_clause}\n\
         Aktuální stav vozidla (JSON):\n{vehicle_context_json}"
    )
}

pub fn parse_interaction_response(json_val: &Value) -> ParsedInteraction {
    let id = json_val
        .get("id")
        .and_then(Value::as_str)
        .map(ToString::to_string);

    let mut text_parts: Vec<String> = Vec::new();
    let mut citations: Vec<ActionSource> = Vec::new();
    let mut seen_urls = std::collections::HashSet::new();
    let mut function_calls: Vec<ParsedFunctionCall> = Vec::new();

    if let Some(steps) = json_val.get("steps").and_then(Value::as_array) {
        for step in steps {
            let step_type = step.get("type").and_then(Value::as_str).unwrap_or("");
            match step_type {
                "model_output" => {
                    if let Some(content) = step.get("content").and_then(Value::as_array) {
                        for block in content {
                            if block.get("type").and_then(Value::as_str) == Some("text") {
                                if let Some(t) = block.get("text").and_then(Value::as_str) {
                                    if !t.trim().is_empty() {
                                        text_parts.push(t.to_string());
                                    }
                                }
                                if let Some(anns) =
                                    block.get("annotations").and_then(Value::as_array)
                                {
                                    for ann in anns {
                                        let url = ann
                                            .get("url")
                                            .and_then(Value::as_str)
                                            .unwrap_or("")
                                            .trim();
                                        if url.is_empty()
                                            || (!url.starts_with("https://")
                                                && !url.starts_with("http://"))
                                        {
                                            continue;
                                        }
                                        if seen_urls.insert(url.to_string()) {
                                            let title = ann
                                                .get("title")
                                                .and_then(Value::as_str)
                                                .filter(|s| !s.trim().is_empty())
                                                .unwrap_or(url);
                                            citations.push(ActionSource {
                                                title: title.to_string(),
                                                url: url.to_string(),
                                            });
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                "function_call" => {
                    let fc_id = step
                        .get("id")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let name = step
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let arguments = step.get("arguments").cloned().unwrap_or_else(|| json!({}));
                    if !name.is_empty() {
                        function_calls.push(ParsedFunctionCall {
                            id: fc_id,
                            name,
                            arguments,
                        });
                    }
                }
                _ => {}
            }
        }
    }

    ParsedInteraction {
        id,
        text: text_parts.join("\n\n").trim().to_string(),
        citations,
        function_calls,
    }
}

fn parse_action_type(raw: &str) -> Result<AllowedActionType, String> {
    serde_json::from_value(Value::String(raw.to_string()))
        .map_err(|_| format!("Nepovolený typ akce: {raw}"))
}

fn read_string_vec(obj: &Value, key: &str) -> Vec<String> {
    obj.get(key)
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

pub fn missing_api_key_response() -> ChatResponsePayload {
    ChatResponsePayload {
        reply_text: "Pro používání chatu nejprve vložte svůj API klíč Gemini v záložce Nastavení → GEMINI API.".to_string(),
        citations: Vec::new(),
        pending_action: None,
        blocked_by_readonly: false,
        used_live_api: false,
    }
}

pub async fn verify_api_key(api_key: &str, model: &str) -> KeyVerifyResult {
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        return KeyVerifyResult {
            ok: false,
            message: "API klíč není uložený. Zadejte klíč a klikněte na Uložit.".to_string(),
        };
    }

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return KeyVerifyResult {
                ok: false,
                message: format!("Nelze vytvořit HTTPS klienta: {e}"),
            }
        }
    };

    let body = json!({
        "model": model,
        "input": "Odpověz pouze jedním slovem: OK",
        "generation_config": {
            "max_output_tokens": 16
        }
    });

    let resp = match client
        .post(INTERACTIONS_ENDPOINT)
        .header("x-goog-api-key", trimmed)
        .header("Content-Type", "application/json")
        .header("Api-Revision", API_REVISION_HEADER)
        .json(&body)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return KeyVerifyResult {
                ok: false,
                message: format!("Síťová chyba při ověřování klíče: {e}"),
            }
        }
    };

    let status = resp.status();
    if status.is_success() {
        return KeyVerifyResult {
            ok: true,
            message: format!("API klíč funguje · Model {model} odpověděl v pořádku."),
        };
    }

    let code = status.as_u16();
    let msg = match code {
        400 | 401 | 403 => {
            "API klíč byl odmítnut (neplatný klíč nebo chybějící oprávnění k modelu).".to_string()
        }
        429 => "Překročen limit požadavků (kvóta API klíče). Zkuste to za chvíli.".to_string(),
        _ => format!("Server Gemini vrátil chybu HTTP {code}."),
    };
    KeyVerifyResult { ok: false, message: msg }
}

pub async fn send_chat(
    api_key: Option<String>,
    model: &str,
    safety_mode: SafetyMode,
    web_search_enabled: bool,
    user_message: &str,
    vehicle_context_json: &str,
    safety_gate: &SafetyGate,
) -> Result<ChatResponsePayload, String> {
    let Some(key) = api_key.filter(|k| !k.trim().is_empty()) else {
        return Ok(missing_api_key_response());
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|e| format!("Nelze vytvořit HTTPS klienta: {e}"))?;

    let tools = build_tools(safety_mode, web_search_enabled);
    let system_instruction =
        build_system_instruction(safety_mode, web_search_enabled, vehicle_context_json);

    let mut collected_citations: Vec<ActionSource> = Vec::new();
    let mut seen_urls = std::collections::HashSet::new();
    let mut pending_action: Option<PendingAction> = None;
    let mut blocked_by_readonly = false;
    let mut final_text = String::new();

    let mut payload = json!({
        "model": model,
        "system_instruction": system_instruction,
        "input": user_message,
        "tools": tools,
    });

    for _round in 0..3 {
        let resp = client
            .post(INTERACTIONS_ENDPOINT)
            .header("x-goog-api-key", key.trim())
            .header("Content-Type", "application/json")
            .header("Api-Revision", API_REVISION_HEADER)
            .json(&payload)
            .send()
            .await
            .map_err(|e| format!("Chyba spojení se serverem Gemini: {e}"))?;

        if !resp.status().is_success() {
            let status = resp.status().as_u16();
            let err_body = resp.text().await.unwrap_or_default();
            return Err(match status {
                401 | 403 => "API klíč byl odmítnut. Zkontrolujte klíč v Nastavení → GEMINI API.".to_string(),
                429 => "Překročen limit požadavků Gemini API. Zkuste to za chvíli.".to_string(),
                _ => format!(
                    "Gemini API vrátilo chybu HTTP {status}: {}",
                    err_body.chars().take(180).collect::<String>()
                ),
            });
        }

        let json_resp: Value = resp
            .json()
            .await
            .map_err(|e| format!("Neplatná odpověď ze serveru Gemini: {e}"))?;
        let parsed = parse_interaction_response(&json_resp);

        for c in parsed.citations {
            if seen_urls.insert(c.url.clone()) {
                collected_citations.push(c);
            }
        }
        if !parsed.text.is_empty() {
            final_text = parsed.text;
        }

        if parsed.function_calls.is_empty() {
            break;
        }

        let mut results_input: Vec<Value> = Vec::new();
        for fc in parsed.function_calls {
            let result_json = match fc.name.as_str() {
                "get_vehicle_snapshot" => json!({
                    "ok": true,
                    "vehicle": serde_json::from_str::<Value>(vehicle_context_json).unwrap_or(json!({}))
                }),
                "propose_vehicle_action" => {
                    let action_type_raw = fc
                        .arguments
                        .get("action_type")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    match parse_action_type(action_type_raw) {
                        Ok(action_type) => {
                            let draft = ProposalDraft {
                                action_type,
                                module_id: fc
                                    .arguments
                                    .get("module_id")
                                    .and_then(Value::as_str)
                                    .unwrap_or("01")
                                    .to_string(),
                                target_id: fc
                                    .arguments
                                    .get("target_id")
                                    .and_then(Value::as_str)
                                    .map(ToString::to_string),
                                title: fc
                                    .arguments
                                    .get("title")
                                    .and_then(Value::as_str)
                                    .unwrap_or("Navržená akce ve vozidle")
                                    .to_string(),
                                summary: fc
                                    .arguments
                                    .get("summary")
                                    .and_then(Value::as_str)
                                    .unwrap_or("Akce vyžaduje vaše potvrzení.")
                                    .to_string(),
                                preconditions: read_string_vec(&fc.arguments, "preconditions"),
                                risks: read_string_vec(&fc.arguments, "risks"),
                                user_steps: read_string_vec(&fc.arguments, "user_steps"),
                                sources: collected_citations.clone(),
                            };

                            match safety_gate.create_proposal(safety_mode, draft) {
                                Ok(action) => {
                                    let aid = action.approval_id.clone();
                                    pending_action = Some(action);
                                    json!({
                                        "status": "awaiting_user_confirmation",
                                        "approval_id": aid,
                                        "note": "Zobrazeno potvrzovací okno uživateli. Akce ještě nebyla provedena."
                                    })
                                }
                                Err(err_msg) => {
                                    blocked_by_readonly = true;
                                    json!({
                                        "status": "blocked_by_safety_policy",
                                        "error": err_msg
                                    })
                                }
                            }
                        }
                        Err(err) => json!({ "status": "error", "error": err }),
                    }
                }
                _ => json!({ "status": "error", "error": "Neznámý nástroj." }),
            };

            results_input.push(json!({
                "type": "function_result",
                "name": fc.name,
                "call_id": fc.id,
                "result": [{ "type": "text", "text": result_json.to_string() }]
            }));
        }

        let Some(prev_id) = parsed.id else {
            break;
        };
        payload = json!({
            "model": model,
            "previous_interaction_id": prev_id,
            "input": results_input,
            "tools": tools
        });
    }

    if final_text.is_empty() {
        if let Some(ref pa) = pending_action {
            final_text = format!(
                "Připravil jsem návrh akce „{}“. V okně potvrzení si prosím zkontrolujte všechny podmínky a možná rizika, než akci schválíte.",
                pa.title
            );
        } else {
            final_text = "Odpověď z Gemini API neobsahovala žádný text.".to_string();
        }
    }

    Ok(ChatResponsePayload {
        reply_text: final_text,
        citations: collected_citations,
        pending_action,
        blocked_by_readonly,
        used_live_api: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_tools_strictly_omits_actions_in_readonly() {
        let ro_tools = build_tools(SafetyMode::ReadOnly, true);
        let ro_names: Vec<&str> = ro_tools
            .iter()
            .filter_map(|t| {
                t.get("name")
                    .and_then(Value::as_str)
                    .or_else(|| t.get("type").and_then(Value::as_str))
            })
            .collect();
        assert!(ro_names.contains(&"google_search"));
        assert!(ro_names.contains(&"get_vehicle_snapshot"));
        assert!(!ro_names.contains(&"propose_vehicle_action"));

        let ask_no_search = build_tools(SafetyMode::Ask, false);
        let ask_names: Vec<&str> = ask_no_search
            .iter()
            .filter_map(|t| {
                t.get("name")
                    .and_then(Value::as_str)
                    .or_else(|| t.get("type").and_then(Value::as_str))
            })
            .collect();
        assert!(!ask_names.contains(&"google_search"));
        assert!(ask_names.contains(&"get_vehicle_snapshot"));
        assert!(ask_names.contains(&"propose_vehicle_action"));
    }

    #[test]
    fn parses_steps_citations_and_function_calls() {
        let sample = json!({
            "id": "int_123",
            "steps": [
                {
                    "type": "model_output",
                    "content": [{
                        "type": "text",
                        "text": "Zkontrolujte tlakovou hadici.",
                        "annotations": [{
                            "title": "Ross-Tech Wiki",
                            "url": "https://wiki.ross-tech.com/"
                        }]
                    }]
                },
                {
                    "type": "function_call",
                    "id": "fc_9",
                    "name": "propose_vehicle_action",
                    "arguments": {
                        "action_type": "clear_module_faults",
                        "module_id": "01",
                        "title": "Vymazat chyby",
                        "summary": "Vymaže chyby motoru",
                        "preconditions": ["Motor vypnutý"],
                        "risks": ["Reset Readiness"],
                        "user_steps": ["Uložit protokol"]
                    }
                }
            ]
        });

        let parsed = parse_interaction_response(&sample);
        assert_eq!(parsed.id.as_deref(), Some("int_123"));
        assert_eq!(parsed.text, "Zkontrolujte tlakovou hadici.");
        assert_eq!(parsed.citations.len(), 1);
        assert_eq!(parsed.function_calls.len(), 1);
        assert_eq!(parsed.function_calls[0].name, "propose_vehicle_action");
    }

    #[test]
    fn missing_api_key_returns_clean_setup_prompt() {
        let resp = missing_api_key_response();
        assert!(!resp.used_live_api);
        assert!(resp.pending_action.is_none());
        assert!(resp.reply_text.contains("GEMINI API"));
    }

    #[test]
    fn readonly_safety_gate_blocks_proposal_creation() {
        let gate = SafetyGate::new();
        let draft = ProposalDraft {
            action_type: AllowedActionType::ClearModuleFaults,
            module_id: "01".to_string(),
            target_id: None,
            title: "Vymazat chyby".to_string(),
            summary: "Test".to_string(),
            preconditions: vec![],
            risks: vec![],
            user_steps: vec![],
            sources: vec![],
        };
        assert!(gate.create_proposal(SafetyMode::ReadOnly, draft).is_err());
    }
}
