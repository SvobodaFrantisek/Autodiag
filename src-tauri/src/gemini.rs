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

    // Read-only context inspection tool is always safe to expose
    tools.push(json!({
        "type": "function",
        "name": "get_vehicle_snapshot",
        "description": "Vrátí aktuální vyčtený stav vozidla (VIN, nájezd, aktivní chyby, živé hodnoty, připravenost emisních monitorů). Pouze pro čtení.",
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
         Piš česky, lidsky a bez zbytečné omáčky. \
         {safety_clause}\n\
         {search_clause}\n\
         Aktuální vyčtená data vozidla (JSON):\n{vehicle_context_json}"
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
        return Ok(offline_fallback_chat(
            safety_mode,
            web_search_enabled,
            user_message,
            vehicle_context_json,
            safety_gate,
        ));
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
                _ => format!("Gemini API vrátilo chybu HTTP {status}: {}", err_body.chars().take(180).collect::<String>()),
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

fn normalize_cs(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.to_lowercase().chars() {
        let mapped = match ch {
            'á' | 'à' | 'ä' => 'a',
            'č' => 'c',
            'ď' => 'd',
            'é' | 'ě' | 'è' => 'e',
            'í' | 'ì' => 'i',
            'ň' => 'n',
            'ó' | 'ö' => 'o',
            'ř' => 'r',
            'š' => 's',
            'ť' => 't',
            'ú' | 'ů' | 'ü' => 'u',
            'ý' => 'y',
            'ž' => 'z',
            other => other,
        };
        out.push(mapped);
    }
    out
}

fn detect_offline_action_draft(q_norm: &str) -> Option<ProposalDraft> {
    let sources = vec![ActionSource {
        title: "Ross-Tech Wiki — obecné diagnostické postupy VAG".to_string(),
        url: "https://wiki.ross-tech.com/wiki/index.php/Diagnostic_Procedures".to_string(),
    }];

    if (q_norm.contains("smaz") || q_norm.contains("vymaz") || q_norm.contains("odstran") || q_norm.contains("clear"))
        && q_norm.contains("vsech")
    {
        return Some(ProposalDraft {
            action_type: AllowedActionType::ClearAllFaults,
            module_id: "ALL".to_string(),
            target_id: None,
            title: "Smazat chyby ve všech nainstalovaných jednotkách".to_string(),
            summary: "Vyšle příkaz k vymazání paměti závad do všech nalezených řídicích jednotek vozidla.".to_string(),
            preconditions: vec![
                "Zapnuté zapalování, motor vypnutý.".to_string(),
                "Vozidlo stojí na rovině se zataženou ruční brzdou.".to_string(),
                "Uložte si aktuální protokol Auto-Scan, ať nepřijdete o záznam chyb.".to_string(),
            ],
            risks: vec![
                "Smažou se uložené Freeze Frame údaje (podmínky, při kterých chyba vznikla).".to_string(),
                "Resetují se emisní Readiness monitory (před STK mohou být dočasně nedokončené).".to_string(),
                "Pokud není odstraněna skutečná příčina (např. prasklá hadice nebo vadný EGR), závady se znovu vrátí.".to_string(),
            ],
            user_steps: vec![
                "Nejprve uložte zálohu v horní liště tlačítkem Uložit protokol.".to_string(),
                "Po vymazání vypněte a znovu zapněte zapalování a proveďte kontrolní jízdu.".to_string(),
            ],
            sources,
        });
    }

    if q_norm.contains("smaz") || q_norm.contains("vymaz") || q_norm.contains("odstran") || q_norm.contains("clear") {
        return Some(ProposalDraft {
            action_type: AllowedActionType::ClearModuleFaults,
            module_id: "01".to_string(),
            target_id: None,
            title: "Vymazat paměť závad (01 · Motor)".to_string(),
            summary: "Vymaže uložené chybové kódy v řídicí jednotce motoru 01 (např. P0299, P0401).".to_string(),
            preconditions: vec![
                "Zapnuté zapalování, motor vypnutý.".to_string(),
                "Dostatečné napětí baterie (alespoň 12,2 V).".to_string(),
                "Uložte si předchozí protokol Auto-Scan pro historii oprav.".to_string(),
            ],
            risks: vec![
                "Nenávratně smaže Freeze Frame hodnoty zaznamenané v okamžiku vzniku závady.".to_string(),
                "Resetuje Readiness monitory (na STK bude nutné nejprve absolvovat jízdní cyklus).".to_string(),
                "Trvalá mechanická závada (netěsnost hadice, zanesený EGR) způsobí okamžitý návrat chyby.".to_string(),
            ],
            user_steps: vec![
                "Zkontrolujte, že máte uložený protokol se seznamem chyb.".to_string(),
                "Po potvrzení a vymazání zkontrolujte tlakovou hadici turba a ventil EGR před další jízdou.".to_string(),
            ],
            sources,
        });
    }

    if q_norm.contains("reset") && (q_norm.contains("servis") || q_norm.contains("olej") || q_norm.contains("sri")) {
        return Some(ProposalDraft {
            action_type: AllowedActionType::ResetServiceInterval,
            module_id: "17".to_string(),
            target_id: None,
            title: "Reset servisního intervalu (17 · Přístrojová deska)".to_string(),
            summary: "Obnoví odpočet kilometrů a dnů do další výměny oleje na 15 000 km / 365 dní.".to_string(),
            preconditions: vec![
                "Olej a olejový filtr již byly fyzicky vyměněny.".to_string(),
                "Zapnuté zapalování, vozidlo v klidu.".to_string(),
            ],
            risks: vec![
                "Pokud reset provedete bez skutečné výměny oleje, ztratíte správný přehled o údržbě a hrozí poškození motoru.".to_string(),
                "Přepíše aktuálně uložený zbytek kilometrů a dnů v přístrojové desce.".to_string(),
            ],
            user_steps: vec![
                "Zkontrolujte hladinu a kvalitu nového oleje.".to_string(),
                "Po potvrzení ověřte na palubním displeji nový interval.".to_string(),
            ],
            sources,
        });
    }

    if q_norm.contains("epb") || (q_norm.contains("brzd") && (q_norm.contains("otevr") || q_norm.contains("zavr") || q_norm.contains("servis"))) {
        let open = !q_norm.contains("zavr");
        return Some(ProposalDraft {
            action_type: if open {
                AllowedActionType::EpbOpen
            } else {
                AllowedActionType::EpbClose
            },
            module_id: "03".to_string(),
            target_id: None,
            title: if open {
                "Otevřít zadní brzdy do servisní polohy (EPB)".to_string()
            } else {
                "Zavřít zadní brzdy ze servisní polohy (EPB)".to_string()
            },
            summary: if open {
                "Zatáhne motorky zadní elektrické parkovací brzdy pro bezpečnou výměnu destiček.".to_string()
            } else {
                "Uvede motorky zadní parkovací brzdy zpět do provozní polohy a vymezí vůli.".to_string()
            },
            preconditions: vec![
                "Vozidlo stojí na rovné ploše se zaklínovanými předními koly.".to_string(),
                "Připojená nabíječka baterie (stabilní napětí > 12,2 V).".to_string(),
                "Při zavírání musí být brzdiče a destičky již plně smontované.".to_string(),
            ],
            risks: vec![
                "Pokles napětí během přesunu pístku může vyvolat chybu EPB a zablokovat parkovací brzdu.".to_string(),
                "S otevřenou brzdou nesmí vozidlo vyjet na silnici — parkovací brzda nebrzdí.".to_string(),
            ],
            user_steps: vec![
                "Během pohybu motorků nevypínejte zapalování a neodpojujte kabel.".to_string(),
                "Po dokončení vyzkoušejte krátké zatažení a uvolnění ruční brzdy.".to_string(),
            ],
            sources,
        });
    }

    if q_norm.contains("regenerac") || q_norm.contains("dpf") && q_norm.contains("spust") {
        return Some(ProposalDraft {
            action_type: AllowedActionType::RunBasicSetting,
            module_id: "01".to_string(),
            target_id: Some("dpf-regen".to_string()),
            title: "Spustit regeneraci filtru DPF na místě (01 · Motor)".to_string(),
            summary: "Spustí řízené vypálení sazí v DPF se zvýšenými otáčkami motoru.".to_string(),
            preconditions: vec![
                "Vozidlo stojí venku na nehořlavém povrchu (výfuk dosahuje extrémní teploty).".to_string(),
                "Teplota chladicí kapaliny > 70 °C, palivo > 25 %, volnoběh.".to_string(),
                "Žádná kritická mechanická závada motoru.".to_string(),
            ],
            risks: vec![
                "Výfuk a okolí se rozpálí na několik set °C — riziko požáru u trávy nebo v garáži.".to_string(),
                "Může dojít k naředění motorového oleje naftou.".to_string(),
                "Při aktivní chybě plnicího tlaku (P0299) nemusí řídicí jednotka regeneraci vůbec povolit.".to_string(),
            ],
            user_steps: vec![
                "Přesuňte vůz na otevřené prostranství a otevřete kapotu.".to_string(),
                "Během procesu nevypínejte motor, sledujte teploty.".to_string(),
            ],
            sources,
        });
    }

    None
}

fn offline_fallback_chat(
    safety_mode: SafetyMode,
    web_search_enabled: bool,
    user_message: &str,
    vehicle_context_json: &str,
    safety_gate: &SafetyGate,
) -> ChatResponsePayload {
    let q_norm = normalize_cs(user_message);

    if let Some(draft) = detect_offline_action_draft(&q_norm) {
        if safety_mode == SafetyMode::ReadOnly {
            return ChatResponsePayload {
                reply_text: "Režim bezpečnosti je nastaven na Pouze čtení — žádný zápis, mazání závad ani změnu nastavení ve vozidle nemohu provést. Můžu vám pouze vysvětlit příčinu chyb nebo doporučit ruční postup.".to_string(),
                citations: Vec::new(),
                pending_action: None,
                blocked_by_readonly: true,
                used_live_api: false,
            };
        }

        let title = draft.title.clone();
        let sources = if web_search_enabled {
            draft.sources.clone()
        } else {
            Vec::new()
        };
        let mut clean_draft = draft;
        clean_draft.sources = sources.clone();

        match safety_gate.create_proposal(safety_mode, clean_draft) {
            Ok(action) => {
                return ChatResponsePayload {
                    reply_text: format!(
                        "Připravil jsem návrh akce „{title}“. V potvrzovacím okně si prosím pročtěte všechny podmínky a možná rizika — akce proběhne až po vašem souhlasu."
                    ),
                    citations: sources,
                    pending_action: Some(action),
                    blocked_by_readonly: false,
                    used_live_api: false,
                };
            }
            Err(err) => {
                return ChatResponsePayload {
                    reply_text: err,
                    citations: Vec::new(),
                    pending_action: None,
                    blocked_by_readonly: true,
                    used_live_api: false,
                };
            }
        }
    }

    let ctx: Value = serde_json::from_str(vehicle_context_json).unwrap_or(json!({}));
    let faults_count = ctx
        .get("faults")
        .and_then(Value::as_array)
        .map(|a| a.len())
        .unwrap_or(0);

    let reply = if q_norm.contains("dojet") || q_norm.contains("bezpec") || q_norm.contains("muzu jet") {
        "Ano, při současných chybách P0299 a P0401 lze klidně dojet do dílny nebo domů. Jeďte plynule, vyhněte se prudkému zrychlování a vysoké zátěži do kopce. Pokud by kontrolka motoru začala blikat, zastavte."
    } else if q_norm.contains("cena") || q_norm.contains("kolik") || q_norm.contains("stoj") {
        "Prasklá tlaková hadice nebo spona obvykle vyjde na 800 až 2 500 Kč včetně práce. Výměna podtlakové hadičky či vyčištění ventilu EGR bývá mezi 1 500 a 4 500 Kč. Samotný repas turbodmychadla je dražší, proto se vždy začíná kontrolou těsnosti."
    } else if q_norm.contains("p0299") || q_norm.contains("turbo") || q_norm.contains("tlak") {
        "Chyba P0299 znamená nízký plnicí tlak turbodmychadla. Nejčastěji ji způsobuje netěsná nebo prasklá tlaková hadice k intercooleru, zatuhlá regulace geometrie lopatek nebo unavený ventil N75."
    } else if q_norm.contains("p0401") || q_norm.contains("egr") {
        "Chyba P0401 hlásí nedostatečný průtok přes ventil EGR. Může souviset se zanesením karbonem, prasklou podtlakovou hadičkou nebo vznikat jako navazující důsledek chyby P0299."
    } else if q_norm.contains("teplot") || q_norm.contains("vod") || q_norm.contains("olej") {
        "Chladicí kapalina i motorový olej jsou v běžném provozním rozsahu. Přesné hodnoty vidíte v záložce 01 · Motor → 08 · Měřené hodnoty."
    } else if q_norm.starts_with("ahoj") || q_norm.starts_with("dobry den") || q_norm.starts_with("cau") {
        return ChatResponsePayload {
            reply_text: format!(
                "Dobrý den. V ukázkovém režimu (bez uloženého klíče Gemini) vidím v paměti {faults_count} aktivní závady. Na co se chcete zeptat?"
            ),
            citations: Vec::new(),
            pending_action: None,
            blocked_by_readonly: false,
            used_live_api: false,
        };
    } else {
        return ChatResponsePayload {
            reply_text: format!(
                "Aktuálně běží ukázkový režim (v Nastavení → GEMINI API není zadaný API klíč). V paměti je {faults_count} aktivních závad. Pro živé odpovědi s vyhledáváním ověřených postupů na internetu vložte svůj klíč Gemini."
            ),
            citations: Vec::new(),
            pending_action: None,
            blocked_by_readonly: false,
            used_live_api: false,
        };
    };

    ChatResponsePayload {
        reply_text: reply.to_string(),
        citations: Vec::new(),
        pending_action: None,
        blocked_by_readonly: false,
        used_live_api: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_tools_strictly_omits_actions_in_readonly() {
        let ro_tools = build_tools(SafetyMode::ReadOnly, true);
        let ro_names: Vec<&str> = ro_tools
            .iter()
            .filter_map(|t| t.get("name").and_then(Value::as_str).or_else(|| t.get("type").and_then(Value::as_str)))
            .collect();
        assert!(ro_names.contains(&"google_search"));
        assert!(ro_names.contains(&"get_vehicle_snapshot"));
        assert!(!ro_names.contains(&"propose_vehicle_action"));

        let ask_no_search = build_tools(SafetyMode::Ask, false);
        let ask_names: Vec<&str> = ask_no_search
            .iter()
            .filter_map(|t| t.get("name").and_then(Value::as_str).or_else(|| t.get("type").and_then(Value::as_str)))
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
                        "text": "Zkontrolujte tlakovou hadici turba.",
                        "annotations": [{
                            "title": "Ross-Tech Wiki P0299",
                            "url": "https://wiki.ross-tech.com/wiki/index.php/16683/P0299/000665"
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
        assert_eq!(parsed.text, "Zkontrolujte tlakovou hadici turba.");
        assert_eq!(parsed.citations.len(), 1);
        assert_eq!(parsed.citations[0].title, "Ross-Tech Wiki P0299");
        assert_eq!(parsed.function_calls.len(), 1);
        assert_eq!(parsed.function_calls[0].name, "propose_vehicle_action");
    }

    #[test]
    fn offline_chat_enforces_safety_modes() {
        let gate = SafetyGate::new();
        let ro = offline_fallback_chat(
            SafetyMode::ReadOnly,
            true,
            "Vymaž chyby v motoru",
            r#"{"faults":["P0299","P0401"]}"#,
            &gate,
        );
        assert!(ro.blocked_by_readonly);
        assert!(ro.pending_action.is_none());

        let ask = offline_fallback_chat(
            SafetyMode::Ask,
            true,
            "Vymaž chyby v motoru",
            r#"{"faults":["P0299","P0401"]}"#,
            &gate,
        );
        assert!(!ask.blocked_by_readonly);
        assert!(ask.pending_action.is_some());
    }
}
