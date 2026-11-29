//! Attacks on card 11's pocket money ledger (cover 4456, piece 4456s): the
//! ledger is a child's money, so a peer must never credit or correct for the
//! child, a payout's confirmation must never come from the guardian nor go
//! back, a record must never be taken twice or with bent bounds, a correction
//! must never touch another child's record, and the JSON face refuses bent
//! questions.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_794_301_200_000) };
    (AppModel::new(cx), store)
}

fn rec(id: &str, kind: &str, amount: f64) -> Value {
    json!({ "id": id, "childId": "K", "kind": kind, "amountCents": amount, "date": "2026-10-20", "createdBy": "K", "createdAt": "2026-10-20T10:00:00.000Z" })
}

fn act(m: &mut AppModel, a: Value) -> Value {
    let out = m.act(Card::Circle, json!({ "pocketMoney": a.clone() })).unwrap_or_else(|e| panic!("{a}: {e}"));
    assert!(out.get("need").is_none(), "{out}");
    out
}

fn peer(m: &mut AppModel, e: &Value, child: bool) -> bool {
    act(m, json!({ "op": "peer", "raw": e.to_string(), "child": child }))["applied"] == json!(true)
}

#[test]
fn a_peer_never_credits_or_corrects_for_the_child() {
    let (mut m, store) = rig();
    assert!(!peer(&mut m, &rec("c", "credit", 99_999.0), false));
    assert!(!peer(&mut m, &rec("k", "carried", 1.0), false));
    assert!(!peer(&mut m, &rec("e", "expense", 1.0), true), "the child books no expense of its own over the line");
    assert!(!peer(&mut m, &rec("d", "deposit", 1.0), true), "the child never writes itself money over the line (5489)");
    let mut corr = rec("x", "correction", 0.0);
    corr["refId"] = json!("e");
    assert!(!peer(&mut m, &corr, true));
    assert!(store.get(&keys::AREGOLAND_POCKET_MONEY_LEDGER).unwrap().is_none());
}

#[test]
fn a_payout_is_confirmed_only_by_the_child_and_only_forwards() {
    let (mut m, store) = rig();
    let mut p = rec("pmp-r", "payout", 300.0);
    p["payoutStatus"] = json!("pending_child");
    p["updatedAt"] = json!("2026-10-20T10:00:00.000Z");
    assert!(peer(&mut m, &p, false));
    let mut c = p.clone();
    c["payoutStatus"] = json!("confirmed");
    c["updatedAt"] = json!("2026-10-21T10:00:00.000Z");
    assert!(!peer(&mut m, &c, false), "the guardian never confirms for the child");
    assert!(peer(&mut m, &c, true));
    let mut back = p.clone();
    back["updatedAt"] = json!("2026-10-22T10:00:00.000Z");
    assert!(!peer(&mut m, &back, false), "a confirmed payout never goes back");
    let ledger: Value = serde_json::from_slice(&store.get(&keys::AREGOLAND_POCKET_MONEY_LEDGER).unwrap().unwrap()).unwrap();
    assert_eq!(ledger.as_array().unwrap().len(), 1);
    assert_eq!(ledger[0]["payoutStatus"], json!("confirmed"));
}

#[test]
fn a_bent_record_is_never_taken() {
    let (mut m, store) = rig();
    let mut entry = |e: Value| act(&mut m, json!({ "op": "entry", "raw": e.to_string() }))["applied"].clone();
    for bent in [rec("d", "deposit", 100_001.0), rec("d0", "deposit", 0.0), rec("a", "expense", 100_001.0), rec("b", "expense", -1.0), rec("c", "expense", 0.5), rec(&"x".repeat(201), "expense", 1.0)] {
        assert_eq!(entry(bent.clone()), json!(false), "{bent}");
    }
    let mut carried = rec("pmk-pm-K-2026-01-05-1", "carried", 99.0);
    carried["refId"] = json!("pm-K-2026-01-05");
    assert_eq!(entry(carried), json!(false), "a carried record names its own amount in its id");
    assert!(store.get(&keys::AREGOLAND_POCKET_MONEY_LEDGER).unwrap().is_none());
}

#[test]
fn a_correction_never_touches_another_childs_record() {
    let (mut m, store) = rig();
    let mut other = rec("o1", "expense", 100.0);
    other["childId"] = json!("OTHER");
    store.put(&keys::AREGOLAND_POCKET_MONEY_LEDGER, json!([other]).to_string().as_bytes()).unwrap();
    let args = json!({ "childId": "K", "refId": "o1", "amountCents": 0, "createdBy": "G" }).to_string();
    let out = act(&mut m, json!({ "op": "correction", "args": args, "aliases": ["K"], "today": "2026-11-10", "at": "2026-11-10T09:00:00.000Z", "answers": { "[\"rid\",\"\\\"pmc\\\"\"]": "pmc-1" } }));
    assert_eq!(out["entry"], Value::Null);
}

#[test]
fn bent_questions_are_refused() {
    let (mut m, _) = rig();
    for q in [json!({ "q": "ledger", "child": "K" }), json!({ "q": "balance", "child": "K", "aliases": [5], "today": "t" })] {
        assert!(m.query(Card::Circle, json!({ "pocketMoney": q.clone() })).is_err(), "{q}");
    }
    for a in [json!({ "op": "peer", "raw": "{}" }), json!({ "op": "expense", "args": "x", "today": "t", "at": "a" }), json!({ "op": "confirm" })] {
        assert!(m.act(Card::Circle, json!({ "pocketMoney": a.clone() })).is_err(), "{a}");
    }
}

#[test]
fn a_guardians_deposit_raises_the_balance_and_can_be_corrected() {
    let (mut m, store) = rig();
    let mut e = rec("pme-1", "expense", 300.0);
    e["createdBy"] = json!("G");
    assert!(peer(&mut m, &e, false));
    let mut d = rec("pmd-g", "deposit", 1_000.0);
    d["createdBy"] = json!("G");
    assert!(peer(&mut m, &d, false), "a guardian's deposit over the line is taken");
    let args = json!({ "childId": "K", "amountCents": 500, "note": " Oma ", "createdBy": "G" }).to_string();
    let out = act(&mut m, json!({ "op": "deposit", "args": args, "today": "2026-11-10", "at": "2026-11-10T09:00:00.000Z", "answers": { "[\"rid\",\"\\\"pmd\\\"\"]": "pmd-1" } }));
    let own: Value = serde_json::from_str(out["entry"].as_str().unwrap()).unwrap();
    assert_eq!(own["kind"], json!("deposit"));
    assert_eq!(own["id"], json!("pmd-1"));
    assert_eq!(own["note"], json!("Oma"));
    let balance = |m: &mut AppModel| m.query(Card::Circle, json!({ "pocketMoney": { "q": "balance", "child": "K", "aliases": ["K"], "today": "2026-11-10" } })).unwrap();
    assert_eq!(balance(&mut m), json!(1_200), "deposits raise, the expense lowers");
    let args = json!({ "childId": "K", "refId": "pmd-1", "amountCents": 0, "createdBy": "G" }).to_string();
    let out = act(&mut m, json!({ "op": "correction", "args": args, "aliases": ["K"], "today": "2026-11-10", "at": "2026-11-10T10:00:00.000Z", "answers": { "[\"rid\",\"\\\"pmc\\\"\"]": "pmc-1" } }));
    assert!(out["entry"].is_string(), "a deposit is corrected like every booking");
    assert_eq!(balance(&mut m), json!(700));
    let ledger: Value = serde_json::from_slice(&store.get(&keys::AREGOLAND_POCKET_MONEY_LEDGER).unwrap().unwrap()).unwrap();
    assert_eq!(ledger.as_array().unwrap().len(), 4);
}

#[test]
fn only_a_test_childs_ledger_is_ever_dropped() {
    let (mut m, store) = rig();
    let mut test = rec("pmd-t", "deposit", 100.0);
    test["childId"] = json!("testlauf-taschengeld-kind");
    store.put(&keys::AREGOLAND_POCKET_MONEY_LEDGER, json!([rec("pme-k", "expense", 100.0), test]).to_string().as_bytes()).unwrap();
    assert_eq!(act(&mut m, json!({ "op": "dropTest", "child": "K" }))["dropped"], json!(0), "a real child's ledger stays insert-only");
    assert_eq!(act(&mut m, json!({ "op": "dropTest", "child": "testlauf-taschengeld-kind" }))["dropped"], json!(1));
    let ledger: Value = serde_json::from_slice(&store.get(&keys::AREGOLAND_POCKET_MONEY_LEDGER).unwrap().unwrap()).unwrap();
    assert_eq!(ledger.as_array().unwrap().len(), 1);
    assert_eq!(ledger[0]["id"], json!("pme-k"));
}
