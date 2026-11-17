//! Card 2's child guardian state, the rules the web kept (cover 4456, piece
//! 4456ar), against the web app's vectors (guardian-state-rules.json; writer
//! `scripts/native-shared/vectors/guardian-state-rules.ts`, written before
//! `child-guardian-state.ts` asked the core): the legacy value per category,
//! the approvals that move, when a report goes, who may report and the empty
//! state, the pull's answer, targets and frame, the legacy profile report's
//! gate — through the part `guardianState`.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn the_child_state_rules_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/guardian-state-rules.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 100, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    let mut m = AppModel::new(cx);
    let mut approved: Vec<Value> = Vec::new();
    let mut contacts = String::from("[]");
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("state rules step {i} {op} {}", step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        // The two actions the writer took (the state cleared, a setting held).
        let action = match op {
            "clear" => Some(json!({ "op": "clear" })),
            "record" => Some(json!({ "op": "recordSetting", "kategorie": "language", "payload": "de", "at": "2026-11-17T08:00:00.000Z" })),
            _ => None,
        };
        if let Some(a) = action {
            m.act(Card::Account, json!({ "guardianState": a })).unwrap_or_else(|e| panic!("{at}: {e}"));
            continue;
        }
        let q = |b: Value| m.query(Card::Account, json!({ "guardianState": b })).unwrap_or_else(|e| panic!("{at}: {e}"));
        let ret = &step["ret"];
        let out = match op {
            "raw" => {
                let name = step["key"].as_str().unwrap();
                if name == "aregoland_contacts" {
                    contacts = step["value"].as_str().unwrap_or("[]").to_string();
                    continue; // the web's contacts, handed in with the question
                }
                let key = match name {
                    "aregoland_language" => &keys::AREGOLAND_LANGUAGE,
                    "aregoland_start_screen" => &keys::AREGOLAND_START_SCREEN,
                    "aregoland_child_world_mode" => &keys::AREGOLAND_CHILD_WORLD_MODE,
                    "aregoland_child_room_likes" => &keys::AREGOLAND_CHILD_ROOM_LIKES,
                    "aregoland_child_call_votes" => &keys::AREGOLAND_CHILD_CALL_VOTES,
                    "aregoland_child_allow_links" => &keys::AREGOLAND_CHILD_ALLOW_LINKS,
                    "aregoland_child_space_search" => &keys::AREGOLAND_CHILD_SPACE_SEARCH,
                    "aregoland_child_strangers" => &keys::AREGOLAND_CHILD_STRANGERS,
                    "aregoland_notifications" => &keys::AREGOLAND_NOTIFICATIONS,
                    "aregoland_guardian_fsk_last" => &keys::AREGOLAND_GUARDIAN_FSK_LAST,
                    "aregoland_linked_children" => &keys::AREGOLAND_LINKED_CHILDREN,
                    "aregoland_pending_guardian_deliveries" => &keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES,
                    other => panic!("{at}: unknown store {other}"),
                };
                match step["value"].as_str() {
                    Some(v) => store.put(key, v.as_bytes()).unwrap(),
                    None => store.remove(key).unwrap(),
                }
                continue;
            }
            "approve" => {
                approved = step["ids"].as_array().unwrap().clone();
                continue;
            }
            "legacy" => q(json!({ "q": "legacyPayload", "kategorie": step["kategorie"], "at": step["at"] }))["value"].clone(),
            "contacts" => {
                let subjects: serde_json::Map<String, Value> = approved.iter().map(|id| (id.as_str().unwrap().to_string(), json!(format!("contact:{}", id.as_str().unwrap())))).collect();
                serde_json::from_str(q(json!({ "q": "legacyContacts", "approved": approved, "contacts": contacts, "subjects": subjects })).as_str().unwrap()).unwrap()
            }
            "schedule" => q(json!({ "q": "schedule", "reason": step["reason"], "armed": step["armed"], "last": step["last"], "now": step["now"] })),
            "open" => q(json!({ "q": "open", "child": step["child"], "isChild": step["isChild"], "guardians": step["guardians"] })),
            "emptyStop" => q(json!({ "q": "emptyStop", "child": step["child"], "answerEmpty": step["answerEmpty"] })),
            "pullAnswered" => q(json!({ "q": "pullAnswered", "childId": step["childId"], "me": step["me"], "isChild": step["isChild"] })),
            "pullTargets" => q(json!({ "q": "pullTargets" })),
            "pullFrame" => serde_json::from_str(q(json!({ "q": "pullFrame", "child": step["child"], "pullId": step["pullId"] })).as_str().unwrap()).unwrap(),
            "resendRow" => q(json!({ "q": "resendRow", "child": step["child"] })),
            "resendHeld" => q(json!({ "q": "resendHeld", "child": step["child"] })),
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(&out, ret, "{at}");
    }
}
