//! Attacks on the travelling queue through card 0's part `delivery` (4454u):
//! an arrival that carries a deletion note parked again, a further identity's
//! order delivered by the wrong device, a forget or prune that takes more
//! than the caller let go, a roster receipt read that was never opened or is
//! about another peer, a shape the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const ME: &str = "AL-ME-0001";
const P: &str = "AL-PEER-0002";

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn act(m: &mut AppModel, a: Value) -> Value {
    match m.act(Card::App, json!({ "delivery": a })).unwrap() {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other}"),
    }
}

fn order(id: &str, target: &str, created: &str) -> String {
    format!(r#"{{"id":"{id}","family":"text","kind":"message","target":"{target}","receipt":"r","order":{{}},"createdBy":"{created}","updatedAt":"2026-10-21T12:00:00.000Z"}}"#)
}

/// An order whose id carries a deletion note never comes back over the pot.
#[test]
fn a_deleted_order_never_parks_again() {
    let mut m = model();
    let d = act(&mut m, json!({ "op": "qPotUpsert", "me": ME, "item": order(&format!("{P}|r"), P, "AL-SIS"), "tombstoned": true }));
    assert_eq!(d["ret"], json!(false));
    assert_eq!(act(&mut m, json!({ "op": "qAll", "me": ME }))["ret"], json!([]));
}

/// A further identity's order goes only through a device that holds that
/// identity — never through the identity itself, never through a stranger.
#[test]
fn a_further_identitys_order_only_where_its_key_lies() {
    let mut m = model();
    let o = order(&format!("{P}@AL-ID|r"), &format!("{P}@AL-ID"), ME);
    for (me, mine, want) in [(ME, false, false), ("AL-ID", true, false), (ME, true, true)] {
        let d = act(&mut m, json!({ "op": "qMayDeliver", "me": me, "order": o, "acknowledges": true, "senderIsMine": mine }));
        assert_eq!(d["ret"], json!(want), "{me} {mine}");
    }
    // An identity's order never travels.
    let d = act(&mut m, json!({ "op": "qEnqueue", "me": ME, "now": 1, "family": "text", "kind": "message", "target": format!("{P}@AL-ID"), "receipt": "x", "order": "{}" }));
    assert_eq!(d["sync"], json!([]));
}

/// Forget and prune take exactly what the caller let go.
#[test]
fn forget_and_prune_take_only_what_was_let_go() {
    let mut m = model();
    for r in ["a", "b"] {
        act(&mut m, json!({ "op": "qEnqueue", "me": ME, "now": 1, "family": "text", "kind": "message", "target": P, "receipt": r, "order": "{}" }));
    }
    act(&mut m, json!({ "op": "qForget", "me": ME, "target": P, "keep": ["b"] }));
    let left = act(&mut m, json!({ "op": "qLoad", "me": ME, "target": P }))["ret"].clone();
    assert_eq!(left.as_array().unwrap().iter().map(|o| o["receipt"].clone()).collect::<Vec<_>>(), vec![json!("b")]);
    for t in ["x", "y"] {
        act(&mut m, json!({ "op": "qIntroduced", "me": ME, "now": 2, "target": t, "attested": true }));
    }
    assert_eq!(act(&mut m, json!({ "op": "qPruneIntros", "me": ME, "connected": ["x"] }))["ret"], json!(1));
    let ids: Vec<Value> = act(&mut m, json!({ "op": "qIntros", "me": ME }))["ret"].as_array().unwrap().iter().map(|i| i["id"].clone()).collect();
    assert_eq!(ids, vec![json!("x")]);
}

/// A roster receipt reads only when we minted and opened it, for that peer, once.
#[test]
fn a_roster_receipt_reads_only_once_and_only_for_its_peer() {
    let mut m = model();
    let i = act(&mut m, json!({ "op": "qRosterMint", "me": ME, "target": P, "claimNonce": "c1", "attestedNonce": "a1" }))["ret"].clone();
    let ack = |m: &mut AppModel, peer: &str, id: &Value| act(m, json!({ "op": "qRosterAck", "me": ME, "peer": peer, "id": id }))["ret"].clone();
    assert_eq!(ack(&mut m, P, &i["claim"]), Value::Null, "not opened yet");
    act(&mut m, json!({ "op": "qRosterOpen", "me": ME, "target": P, "claim": i["claim"], "attested": i["attested"] }));
    assert_eq!(ack(&mut m, "AL-OTHER", &i["attested"]), Value::Null, "another peer");
    assert_eq!(ack(&mut m, P, &i["attested"]), json!({ "target": P, "attested": true }));
    assert_eq!(ack(&mut m, P, &i["claim"]), Value::Null, "the sister id goes with it");
}

/// An edit never sends the old content along: the carried packet goes with it.
#[test]
fn an_edit_takes_the_old_packet_off() {
    let mut m = model();
    act(&mut m, json!({ "op": "qEnqueue", "me": ME, "now": 1, "family": "text", "kind": "message", "target": P, "receipt": "m", "order": r#"{"t":"old"}"# }));
    act(&mut m, json!({ "op": "qCarry", "me": ME, "now": 2, "target": P, "ids": ["m"], "carry": r#"{"sealed":"old"}"# }));
    act(&mut m, json!({ "op": "qUpdate", "me": ME, "now": 3, "target": P, "receipt": "m", "payload": r#"{"t":"new"}"# }));
    let o = act(&mut m, json!({ "op": "qLoad", "me": ME, "target": P }))["ret"][0].clone();
    assert_eq!((o["order"]["t"].clone(), o.get("carry").cloned()), (json!("new"), None), "{o}");
}

/// A member or a text the face does not know is refused.
#[test]
fn an_unknown_shape_is_refused() {
    let mut m = model();
    for a in [
        json!({ "op": "qEnqueue", "me": ME, "now": 1, "family": "text", "kind": "message", "target": P, "receipt": "x", "order": "{oops" }),
        json!({ "op": "qLoad", "me": ME, "target": P, "evil": 1 }),
        json!({ "op": "qLoad", "target": P }),
        json!({ "op": "qPlace", "me": ME, "now": 1, "target": P, "family": "circle", "queue": "poll", "slots": "{}", "shelfHolds": false }),
    ] {
        let got = m.act(Card::App, json!({ "delivery": a.clone() }));
        assert!(matches!(got, Err(CoreError::Format(_))), "{a}: {got:?}");
    }
}
