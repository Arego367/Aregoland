//! Attacks on the live line's send table (5984b, `core/src/cards/app/send_table.rs`).
//! No content way ever leaves over the unproven ECDH line; the group call's
//! key asks the proven line before anything else; shared profile data never
//! reaches a peer I blocked; every plain way decides once what happens
//! without a ready line (to the Nest or nowhere — never both, never neither);
//! a ticket opened for one row never carries another (a call fan-out's
//! ticket stays a call); a way the table does not know carries no row and
//! has no plain checks; odd questions are refused.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, way: &str) -> Result<Value, String> {
    m.query(Card::App, json!({ "sendtable": { "q": q, "way": way } })).map_err(|e| format!("{e:?}"))
}

fn steps(m: &AppModel, way: &str) -> Vec<String> {
    ask(m, "row", way).unwrap()["steps"].as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()).collect()
}

/// Content a person wrote or decided (454cn, 886): never over the unproven line.
const CONTENT: &[&str] = &[
    "sendEdit", "sendCalendarInvite", "sendCalendarRsvp", "sendCalendarProposal", "sendCalendarProposalResponse",
    "sendEventAlternativeProposal", "sendHistoryRestoreRequest", "sendHistoryRestoreChunk", "sendCalendarResyncOffer",
    "sendBookingRelay", "sendAbsenceRelay", "sendMomentReact", "sendMomentComment", "sendPocketMoneyConfig",
    "sendGroupAreaConfig", "sendPinboard", "sendBringList", "sendFoodOffer", "sendShoppingList", "sendPoll",
    "sendTimetablePlan", "sendCostItem", "sendBudgetItem", "sendPocketMoneyEntry", "sendFamilyReward",
    "sendPocketMoneyRequest", "sendFamilyRound", "sendNestInvite", "sendNestInviteAnswer", "sendTaskInvite",
    "sendTaskStatusUpdate", "sendTaskListInvite", "sendTaskListItemStatus", "sendTaskInviteDecline",
    "sendTaskApprovalReport", "sendTaskApprovalDecision", "sendRoomTaskUpsert", "sendRoomTaskComment",
    "sendMealSuggestion", "sendGroupCallRing", "sendGroupCallLive", "sendMomentMediaRequest", "sendProfileShare",
    "sendDeviceRoster", "sendGroupCallKey",
];

#[test]
fn no_content_leaves_over_the_unproven_line() {
    let m = core();
    for way in CONTENT {
        assert!(steps(&m, way).iter().any(|s| s == "closed"), "{way} holds fail-closed");
    }
}

#[test]
fn the_call_key_asks_the_proven_line_first() {
    let m = core();
    assert_eq!(steps(&m, "sendGroupCallKey").first().map(String::as_str), Some("closed"));
    assert!(!steps(&m, "sendGroupCallKey").iter().any(|s| s == "nest"), "a call key never waits at a Nest");
}

#[test]
fn a_blocked_peer_gets_no_profile() {
    let m = core();
    for way in ["sendProfileShare", "sendDeviceRoster"] {
        assert!(steps(&m, way).iter().any(|x| x == "block"), "{way} asks the block before it seals");
    }
}

#[test]
fn every_plain_way_decides_once_without_a_line() {
    let m = core();
    let ways = m.query(Card::App, json!({ "sendtable": { "q": "ways" } })).unwrap();
    let mut plain = CONTENT.to_vec();
    plain.extend(["sendDelete", "sendChatClear", "sendCalendarInviteCancel", "sendMomentRevoke", "sendTaskListInviteRevoke", "sendTaskInviteRevoke", "sendRoomTaskRemove", "sendMomentMediaHold", "sendGroupCallCancel", "sendDeliveryStateRequest", "sendDeliveryState"]);
    for way in &plain {
        let s = steps(&m, way);
        assert_eq!(s.iter().filter(|x| *x == "nest" || *x == "line").count(), 1, "{way}: {s:?}");
        assert!(s.iter().all(|x| ["nest", "line", "block", "closed"].contains(&x.as_str())), "{way}: {s:?}");
        let tag = ask(&m, "row", way).unwrap()["tag"].as_str().unwrap().to_string();
        assert!(!tag.is_empty() && tag.bytes().all(|b| b.is_ascii_lowercase() || b == b'_'), "{way}: tag {tag}");
    }
    assert_eq!(plain.len(), 56);
    // A live signal and a call key never wait at a Nest.
    for way in ["sendGroupCallRing", "sendGroupCallLive", "sendGroupCallCancel", "sendGroupCallKey"] {
        assert!(steps(&m, way).contains(&"line".to_string()), "{way}");
    }
    assert!(ways.as_array().unwrap().len() >= 47);
}

#[test]
fn a_ticket_never_carries_a_foreign_row() {
    let m = core();
    for way in ["sendGroupCallRing", "sendGroupCallCancel", "sendGroupCallLive"] {
        assert_eq!(ask(&m, "kinds", way).unwrap(), json!(["group-call"]), "{way}: a call fan-out's ticket stays a call");
    }
    assert_eq!(ask(&m, "kinds", "send").unwrap(), json!(["message"]));
    assert_eq!(ask(&m, "kinds", "sendTaskDiscussion").unwrap(), json!(["message"]));
    let ways = m.query(Card::App, json!({ "sendtable": { "q": "ways" } })).unwrap();
    for w in ways.as_array().unwrap() {
        let k = ask(&m, "kinds", w.as_str().unwrap()).unwrap();
        assert_eq!(k.as_array().unwrap().len(), 1, "{w}: one row per way");
    }
}

#[test]
fn unknown_ways_and_odd_questions() {
    let m = core();
    assert_eq!(ask(&m, "kinds", "sendCallSignal").unwrap(), Value::Null, "a way without a ticket carries no row");
    assert_eq!(ask(&m, "kinds", "").unwrap(), Value::Null);
    assert!(ask(&m, "row", "sendFile").is_err(), "a way with its own flow has no plain row");
    assert!(ask(&m, "row", "constructor").is_err());
    assert!(ask(&m, "nope", "send").is_err());
    assert!(m.query(Card::App, json!({ "sendtable": { "q": "row" } })).is_err(), "a row needs its way");
    assert!(m.query(Card::App, json!({ "sendtable": { "q": "kinds", "way": 7 } })).is_err());
    assert!(m.query(Card::App, json!({ "sendtable": { "q": "ways", "extra": 1 } })).is_err());
    let long = "send".repeat(50_000);
    assert_eq!(ask(&m, "kinds", &long).unwrap(), Value::Null);
}
