//! Card 6's founder seat under attack (4010aa): a member, a stranger or the
//! founder's own id trying to take the seat, a hand-over of another house or a
//! forged link slipped into the chain, a chain flooded past its cap, a dead
//! house's seat moved, a refused move waved through, and over-long or junk
//! input — through the JSON face, on the houses of the vector file
//! (house-founder-seat.json).

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-founder-seat.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn arg(doc: &Value, name: &str, k: &str) -> Value {
    let c = doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}"));
    serde_json::from_str(c["args"][k].as_str().unwrap()).unwrap()
}

fn op(op: &str, args: Value, dead: &[&str]) -> Result<Value, CoreError> {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
    let mut answers = Map::new();
    for _ in 0..50 {
        let mut q = base.clone();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = m.query(Card::House, json!({ "roles": q }))?;
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else {
            return Ok(v.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null));
        };
        for n in need.as_array().unwrap() {
            let id: Value = serde_json::from_str(n["args"][0].as_str().unwrap()).unwrap();
            answers.insert(n["key"].as_str().unwrap().to_string(), json!(dead.iter().any(|d| id == json!(d))));
        }
    }
    panic!("{op}: still asking");
}

const HOUSE: &str = "continue start: the founder as a new identity";

/// Only the founder may continue, and never onto an id already in the house.
#[test]
fn only_the_founder_continues_and_never_onto_a_member() {
    let doc = vectors();
    let space = arg(&doc, HOUSE, "space");
    let founder = space["founderId"].clone();
    for m in space["members"].as_array().unwrap() {
        if m["deviceId"] != founder {
            assert_eq!(op("founderContinueStart", json!({ "space": space, "fromId": m["deviceId"], "toId": "z".repeat(24) }), &[]).unwrap(), "not-possible", "a member continued as founder");
            assert_eq!(op("founderContinueStart", json!({ "space": space, "fromId": founder, "toId": m["deviceId"] }), &[]).unwrap(), "not-possible", "the founder continued onto a member");
        }
    }
}

/// The seat moves only to a founder device that is not the founder already.
#[test]
fn the_seat_moves_only_to_a_founder_device() {
    let doc = vectors();
    let space = arg(&doc, HOUSE, "space");
    let out = op("seatMoveStart", json!({ "space": space, "meId": "z".repeat(24), "founderDevice": false }), &[]).unwrap();
    assert_eq!(out["go"], false, "a device of another account took the seat");
    let out = op("seatMoveStart", json!({ "space": space, "meId": space["founderId"], "founderDevice": true }), &[]).unwrap();
    assert_eq!(out["go"], false, "the founder moved the seat onto himself");
    let out = op("seatMoveStart", json!({ "space": space, "meId": "e".repeat(24), "founderDevice": true }), &[]).unwrap();
    assert_eq!((out["go"].clone(), out["oldId"].clone()), (json!(true), space["founderId"].clone()));
}

/// A link of another house, a forged one and a flood past the cap never sit
/// in the chain; the old founder's grants never survive the move.
#[test]
fn the_chain_takes_only_this_houses_links_up_to_its_cap() {
    let doc = vectors();
    let name = "seat next: a first hand-over";
    let (space, rekeyed, hand) = (arg(&doc, name, "space"), arg(&doc, name, "rekeyed"), arg(&doc, name, "handOver"));
    let mut foreign = hand.clone();
    foreign["space_id"] = json!("space-other");
    let mut unsigned = hand.clone();
    unsigned["account_signature"] = json!("");
    let mut flooded = space.clone();
    flooded["founderTransferChain"] = Value::Array((0..500).map(|i| {
        let mut t = hand.clone();
        t["account_signature"] = json!(format!("sig-{i}"));
        t["transferred_at"] = json!(i);
        t
    }).collect());
    flooded["founderTransfer"] = foreign.clone();
    let mut with_grants = rekeyed.clone();
    for m in with_grants["members"].as_array_mut().unwrap() {
        m["roleGrant"] = json!({ "by": "old founder" });
    }
    let next = op("founderSeatNext", json!({ "space": flooded, "rekeyed": with_grants, "newFounderId": "e".repeat(24), "handOver": unsigned, "at": "x" }), &[]).unwrap();
    let chain = next["founderTransferChain"].as_array().unwrap();
    assert_eq!(chain.len(), 32, "the chain was not capped");
    assert!(chain.iter().all(|t| t["space_id"] == space["id"] && t["account_signature"] != ""), "a foreign or unsigned link sat in the chain");
    assert!(next["members"].as_array().unwrap().iter().all(|m| m.get("roleGrant").is_none()), "an old grant survived the move");
}

/// A dead house's seat is never moved; another device's houses are not named.
#[test]
fn dead_and_foreign_houses_hold_no_seat() {
    let doc = vectors();
    let name = "seats: the alive houses it founds";
    let (spaces, leaving) = (arg(&doc, name, "spaces"), arg(&doc, name, "leavingId"));
    let all_dead: Vec<String> = spaces.as_array().unwrap().iter().filter_map(|s| s["id"].as_str().map(str::to_string)).collect();
    let refs: Vec<&str> = all_dead.iter().map(String::as_str).collect();
    assert_eq!(op("seatSpaceIds", json!({ "spaces": spaces, "leavingId": leaving }), &refs).unwrap(), json!([]), "a dead house's seat was named");
    assert_eq!(op("seatSpaceIds", json!({ "spaces": spaces, "leavingId": "" }), &[]).unwrap(), json!([]), "houses were named for no device");
}

/// A refused move never lets the removal go on by itself; a network gap waits.
#[test]
fn a_refused_move_asks_and_a_network_gap_waits() {
    for (outcome, want) in [
        (json!({ "ok": false, "failed": ["a"], "unreachable": [] }), "ask"),
        (json!({ "ok": false, "failed": ["a"], "unreachable": ["a"] }), "retry"),
        (json!({ "ok": "", "failed": [], "unreachable": [] }), "ask"),
    ] {
        assert_eq!(op("removalAfterSeatMoves", json!({ "outcome": outcome, "removeAnyway": false }), &[]).unwrap(), want);
    }
}

/// Over-long and junk input: no panic, nothing taken that should not be.
#[test]
fn over_long_and_junk_input() {
    let doc = vectors();
    let mut space = arg(&doc, HOUSE, "space");
    space["founderId"] = json!("f".repeat(100_000));
    assert_eq!(op("founderContinueStart", json!({ "space": space, "fromId": "f".repeat(99_999), "toId": "x" }), &[]).unwrap(), "not-possible");
    assert!(op("resignTargets", json!({ "space": { "members": "not a list" }, "meId": "x" }), &[]).is_err());
    assert!(op("seatSpaceIds", json!({ "spaces": { "a": 1 }, "leavingId": "x" }), &[]).is_err());
    let grants = op("withGrants", json!({ "space": arg(&doc, HOUSE, "space"), "grants": "not an object" }), &[]).unwrap();
    assert!(grants["members"].as_array().unwrap().iter().all(|m| m["roleGrant"] != json!("n")), "a string was spread into grants");
}
