use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

pub const PROPOSAL_TTL_SECS: u64 = 300;

/// Safety mode enforced strictly at the Rust backend boundary.
/// Intentionally contains ONLY two modes — there is NO full-access mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum SafetyMode {
    #[default]
    ReadOnly,
    Ask,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AllowedActionType {
    ClearModuleFaults,
    ClearAllFaults,
    RunOutputTest,
    RunBasicSetting,
    ResetServiceInterval,
    EpbOpen,
    EpbClose,
    BatteryAdaptation,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ActionSource {
    pub title: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingAction {
    pub approval_id: String,
    pub action_type: AllowedActionType,
    pub module_id: String,
    pub target_id: Option<String>,
    pub title: String,
    pub summary: String,
    pub preconditions: Vec<String>,
    pub risks: Vec<String>,
    pub user_steps: Vec<String>,
    pub sources: Vec<ActionSource>,
    pub created_at_epoch: u64,
}

#[derive(Debug, Clone)]
pub struct ProposalDraft {
    pub action_type: AllowedActionType,
    pub module_id: String,
    pub target_id: Option<String>,
    pub title: String,
    pub summary: String,
    pub preconditions: Vec<String>,
    pub risks: Vec<String>,
    pub user_steps: Vec<String>,
    pub sources: Vec<ActionSource>,
}

pub fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[derive(Default)]
pub struct SafetyGate {
    pending: Mutex<HashMap<String, PendingAction>>,
}

impl SafetyGate {
    pub fn new() -> Self {
        Self {
            pending: Mutex::new(HashMap::new()),
        }
    }

    pub fn create_proposal(
        &self,
        mode: SafetyMode,
        draft: ProposalDraft,
    ) -> Result<PendingAction, String> {
        self.create_proposal_at(mode, draft, now_epoch_secs())
    }

    pub fn create_proposal_at(
        &self,
        mode: SafetyMode,
        draft: ProposalDraft,
        now_epoch: u64,
    ) -> Result<PendingAction, String> {
        if mode != SafetyMode::Ask {
            return Err(
                "Režim Pouze čtení blokuje veškeré zásahy a změny ve vozidle.".to_string(),
            );
        }

        let mut map = self
            .pending
            .lock()
            .map_err(|_| "Interní chyba bezpečnostního zámku.".to_string())?;
        Self::prune_expired_locked(&mut map, now_epoch);

        let approval_id = Uuid::new_v4().to_string();
        let action = PendingAction {
            approval_id: approval_id.clone(),
            action_type: draft.action_type,
            module_id: draft.module_id,
            target_id: draft.target_id,
            title: draft.title,
            summary: draft.summary,
            preconditions: draft.preconditions,
            risks: draft.risks,
            user_steps: draft.user_steps,
            sources: draft.sources,
            created_at_epoch: now_epoch,
        };

        map.insert(approval_id, action.clone());
        Ok(action)
    }

    pub fn approve_and_take(
        &self,
        mode: SafetyMode,
        approval_id: &str,
    ) -> Result<PendingAction, String> {
        self.approve_and_take_at(mode, approval_id, now_epoch_secs())
    }

    pub fn approve_and_take_at(
        &self,
        mode: SafetyMode,
        approval_id: &str,
        now_epoch: u64,
    ) -> Result<PendingAction, String> {
        if mode != SafetyMode::Ask {
            return Err(
                "Režim Pouze čtení blokuje veškeré zásahy a změny ve vozidle.".to_string(),
            );
        }

        let mut map = self
            .pending
            .lock()
            .map_err(|_| "Interní chyba bezpečnostního zámku.".to_string())?;
        Self::prune_expired_locked(&mut map, now_epoch);

        let trimmed = approval_id.trim();
        if trimmed.is_empty() {
            return Err("Chybí jednorázové potvrzení akce.".to_string());
        }

        map.remove(trimmed).ok_or_else(|| {
            "Potvrzení akce není platné, již bylo použito nebo vypršelo.".to_string()
        })
    }

    pub fn cancel(&self, approval_id: &str) -> bool {
        if let Ok(mut map) = self.pending.lock() {
            return map.remove(approval_id.trim()).is_some();
        }
        false
    }

    pub fn clear_all(&self) {
        if let Ok(mut map) = self.pending.lock() {
            map.clear();
        }
    }

    fn prune_expired_locked(map: &mut HashMap<String, PendingAction>, now_epoch: u64) {
        map.retain(|_, action| now_epoch.saturating_sub(action.created_at_epoch) <= PROPOSAL_TTL_SECS);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_draft() -> ProposalDraft {
        ProposalDraft {
            action_type: AllowedActionType::ClearModuleFaults,
            module_id: "01".to_string(),
            target_id: None,
            title: "Vymazat paměť závad 01 · Motor".to_string(),
            summary: "Odstraní uložené chybové kódy.".to_string(),
            preconditions: vec!["Zapnuté zapalování, motor vypnutý".to_string()],
            risks: vec!["Zmaže Freeze Frame a resetuje Readiness monitory".to_string()],
            user_steps: vec!["Před mazáním uložte protokol".to_string()],
            sources: vec![ActionSource {
                title: "Ross-Tech Wiki".to_string(),
                url: "https://wiki.ross-tech.com/".to_string(),
            }],
        }
    }

    #[test]
    fn readonly_blocks_proposal_and_approval() {
        let gate = SafetyGate::new();
        assert!(gate.create_proposal_at(SafetyMode::ReadOnly, sample_draft(), 1000).is_err());

        let created = gate
            .create_proposal_at(SafetyMode::Ask, sample_draft(), 1000)
            .expect("Ask mode should allow creating a proposal");

        // Even with a valid approval_id, switching to ReadOnly MUST unconditionally block execution
        assert!(gate
            .approve_and_take_at(SafetyMode::ReadOnly, &created.approval_id, 1010)
            .is_err());
    }

    #[test]
    fn ask_mode_enforces_single_use_and_expiry() {
        let gate = SafetyGate::new();
        let created = gate
            .create_proposal_at(SafetyMode::Ask, sample_draft(), 1000)
            .unwrap();

        // Unknown token rejected
        assert!(gate
            .approve_and_take_at(SafetyMode::Ask, "fake-id", 1005)
            .is_err());

        // First valid approval succeeds
        let approved = gate
            .approve_and_take_at(SafetyMode::Ask, &created.approval_id, 1020)
            .expect("First approval must succeed");
        assert_eq!(approved.action_type, AllowedActionType::ClearModuleFaults);

        // Replay of the same token MUST fail
        assert!(gate
            .approve_and_take_at(SafetyMode::Ask, &created.approval_id, 1021)
            .is_err());

        // Expired token MUST fail
        let old = gate
            .create_proposal_at(SafetyMode::Ask, sample_draft(), 1000)
            .unwrap();
        assert!(gate
            .approve_and_take_at(SafetyMode::Ask, &old.approval_id, 1000 + PROPOSAL_TTL_SECS + 1)
            .is_err());
    }

    #[test]
    fn safety_mode_only_deserializes_read_only_or_ask() {
        assert_eq!(
            serde_json::from_str::<SafetyMode>("\"read_only\"").unwrap(),
            SafetyMode::ReadOnly
        );
        assert_eq!(
            serde_json::from_str::<SafetyMode>("\"ask\"").unwrap(),
            SafetyMode::Ask
        );
        assert!(serde_json::from_str::<SafetyMode>("\"full_access\"").is_err());
    }
}
