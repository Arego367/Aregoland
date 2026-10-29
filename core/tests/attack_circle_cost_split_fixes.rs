//! The fixes of „Kosten teilen" the CEO decided after the port (card 11,
//! `costSplit`, 4004d): over-long texts are refused, a member's flood stops
//! below the cap so my own new items still fit, a retracted settlement is
//! not confirmed, a removed expense is not stamped again, my own device
//! does not move an expense into another group by its id, own amounts are
//! real finite numbers.

#![allow(dead_code)]

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z
const EXP: &str = "aregoland_cost_expenses";
const STL: &str = "aregoland_cost_settlements";
const MIN: i64 = 60_000;

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    drawn: usize,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    Rig { m: AppModel::new(cx), store, drawn: 0 }
}

fn iso(ms: i64) -> String {
    aregoland_core::js::iso(ms)
}

impl Rig {
    fn answer(&mut self, n: &Value) -> Value {
        let args: Vec<Option<Value>> = n["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|t| serde_json::from_str(t).unwrap())).collect();
        match n["fn"].as_str().unwrap() {
            "accountProven" => Value::Bool(args[0].is_some() && args[0] == args[1] && args[0].as_ref().and_then(Value::as_str).is_some_and(|s| !s.is_empty())),
            "dateParse" => args[0].as_ref().and_then(Value::as_str).and_then(parse_iso).map(|ms| json!(ms)).unwrap_or(Value::Null),
            "rid" => {
                self.drawn += 1;
                json!(format!("{}-{:016x}", args[0].as_ref().unwrap().as_str().unwrap(), self.drawn))
            }
            other => panic!("no rule {other}"),
        }
    }
    fn run(&mut self, act: bool, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        for _ in 0..50 {
            body["answers"] = Value::Object(answers.clone());
            let d = if act { self.m.act(Card::Circle, json!({ "costSplit": body.clone() }))? } else { self.m.query(Card::Circle, json!({ "costSplit": body.clone() }))? };
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        let a = self.answer(n);
                        answers.insert(n["key"].as_str().unwrap().to_string(), a);
                    }
                }
                None => return Ok(d),
            }
        }
        panic!("the core never stopped asking");
    }
    fn stored(&self, key: &str) -> Option<String> {
        self.store.get_committed(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn put(&self, key: &str, text: &str) {
        self.store.put(&LocalKey::known(key).unwrap(), text.as_bytes()).unwrap();
    }
    fn list(&self, key: &str) -> Vec<Value> {
        self.stored(key).map(|t| serde_json::from_str::<Vec<Value>>(&t).unwrap()).unwrap_or_default()
    }
    fn item(&self, key: &str, id: &str) -> Value {
        self.list(key).into_iter().find(|p| p["id"] == id).unwrap()
    }
    fn received(&mut self, kind: &str, item: &Value, sender: &str) -> bool {
        self.run(true, json!({ "op": "merge", "kind": kind, "item": item.to_string(), "sender": sender })).unwrap()["ok"].as_bool().unwrap()
    }
    fn synced(&mut self, kind: &str, item: &Value) -> bool {
        self.run(true, json!({ "op": "merge", "kind": kind, "item": item.to_string() })).unwrap()["ok"].as_bool().unwrap()
    }
    fn refusal(&mut self, kind: &str, item: &Value, sender: &str) -> Value {
        self.run(false, json!({ "q": "refusal", "kind": kind, "item": item.to_string(), "sender": sender })).unwrap()
    }
    fn debts(&mut self, group: &str) -> Vec<Value> {
        let t = self.m.query(Card::Circle, json!({ "costSplit": { "q": "debts", "groupId": group } })).unwrap();
        serde_json::from_str(t.as_str().unwrap()).unwrap()
    }
}

fn expense(id: &str, by: &str, at: i64) -> Value {
    json!({
        "id": id, "groupId": "g1", "note": "Pizza", "amountCents": 3000, "payerDeviceId": by, "payerName": by,
        "participants": [{ "deviceId": "anna", "name": "Anna" }, { "deviceId": "ben", "name": "Ben" }],
        "splitMode": "equal", "createdBy": by, "createdAt": iso(at), "updatedAt": iso(at),
    })
}

fn settlement(id: &str, from: &str, to: &str, status: &str, at: i64) -> Value {
    json!({
        "id": id, "groupId": "g1", "fromDeviceId": from, "fromName": from, "toDeviceId": to, "toName": to,
        "amountCents": 1500, "status": status, "createdBy": from, "createdAt": iso(at), "updatedAt": iso(at),
    })
}

fn with(mut v: Value, k: &str, x: Value) -> Value {
    v[k] = x;
    v
}


fn create(r: &mut Rig, input: Value) -> Value {
    r.run(true, json!({ "op": "create", "groupId": "g1", "input": input.to_string(), "deviceId": "\"anna\"" })).unwrap()
}

#[test]
fn over_long_texts_are_refused() {
    let mut r = rig();
    let base = expense("e1", "anna", NOW - MIN);
    for (k, v) in [
        ("id", json!("i".repeat(129))),
        ("groupId", json!("g".repeat(129))),
        ("createdBy", json!("a".repeat(129))),
        ("payerDeviceId", json!("d".repeat(129))),
        ("payerName", json!("p".repeat(201))),
        ("note", json!("n".repeat(2001))),
        ("receiptId", json!("r".repeat(129))),
        ("receiptMime", json!("m".repeat(101))),
        ("createdAt", json!("x".repeat(65))),
        ("participants", json!([{ "deviceId": "d".repeat(129) }])),
        ("participants", json!([{ "deviceId": "ben", "name": "x".repeat(201) }])),
    ] {
        let bad = with(base.clone(), k, v);
        assert_eq!(r.refusal("expense", &bad, "anna"), json!("malformed"), "{k}");
        assert!(!r.received("expense", &bad, "anna"), "{k}");
        assert!(!r.synced("expense", &bad), "{k}");
    }
    for (k, v) in [("fromName", json!("f".repeat(201))), ("toDeviceId", json!("t".repeat(129)))] {
        let bad = with(settlement("s1", "ben", "anna", "claimed", NOW - MIN), k, v);
        assert_eq!(r.refusal("settlement", &bad, "ben"), json!("malformed"), "{k}");
    }
    assert_eq!((r.stored(EXP), r.stored(STL)), (None, None));
    // At the bounds it is taken.
    let edge = with(with(with(base, "id", json!("i".repeat(128))), "note", json!("n".repeat(2000))), "payerName", json!("p".repeat(200)));
    assert!(r.received("expense", &edge, "anna"));
    // My own new expense keeps the same lengths.
    assert_eq!(create(&mut r, json!({ "note": "n".repeat(2001), "amountCents": 5, "participants": [] })), Value::Null);
    assert!(create(&mut r, json!({ "note": "n".repeat(2000), "amountCents": 5, "participants": [] })).is_string());
}

#[test]
fn a_members_flood_leaves_room_for_my_own_items() {
    let mut r = rig();
    // 1899 lie here; a member's 1900th still comes in, the next not.
    let seeded: Vec<Value> = (0..1899).map(|i| expense(&format!("f{i}"), "ben", NOW - MIN)).collect();
    r.put(EXP, &Value::Array(seeded).to_string());
    assert!(r.received("expense", &expense("f1899", "ben", NOW - MIN), "ben"));
    assert!(!r.received("expense", &expense("f1900", "ben", NOW - MIN), "ben"));
    // My own new expense still fits, and so does one from my own device.
    assert!(create(&mut r, json!({ "note": "x", "amountCents": 5, "participants": [] })).is_string());
    assert!(r.synced("expense", &expense("own1", "anna", NOW - MIN)));
    // Another group has room; an existing item still takes its newer state.
    assert!(r.received("expense", &with(expense("o1", "anna", NOW - MIN), "groupId", json!("g2")), "anna"));
    assert!(r.received("expense", &with(expense("f0", "ben", NOW), "note", json!("neu")), "ben"));
    assert_eq!(r.list(EXP).len(), 1903);
}

#[test]
fn a_retracted_settlement_is_not_confirmed() {
    let mut r = rig();
    let s = with(settlement("s1", "ben", "anna", "claimed", NOW - MIN), "deleted", json!(true));
    r.put(STL, &json!([s]).to_string());
    let before = r.stored(STL);
    assert_eq!(r.run(true, json!({ "op": "confirm", "id": "s1" })).unwrap(), Value::Null);
    assert_eq!(r.stored(STL), before);
    // A live claim is still confirmed.
    r.put(STL, &json!([settlement("s2", "ben", "anna", "claimed", NOW - MIN)]).to_string());
    assert!(r.run(true, json!({ "op": "confirm", "id": "s2" })).unwrap().is_string());
}

#[test]
fn a_removed_expense_is_not_stamped_again() {
    let mut r = rig();
    r.put(EXP, &json!([with(expense("e1", "anna", NOW - MIN), "deleted", json!(true))]).to_string());
    let before = r.stored(EXP);
    assert_eq!(r.run(true, json!({ "op": "remove", "id": "e1" })).unwrap(), Value::Null);
    assert_eq!(r.stored(EXP), before);
    r.put(EXP, &json!([expense("e2", "anna", NOW - MIN)]).to_string());
    assert!(r.run(true, json!({ "op": "remove", "id": "e2" })).unwrap().is_string());
}

#[test]
fn my_own_device_does_not_move_an_expense_by_its_id() {
    let mut r = rig();
    assert!(r.synced("expense", &expense("e1", "anna", NOW - 10 * MIN)));
    let before = r.stored(EXP);
    let moved = with(expense("e1", "anna", NOW - MIN), "groupId", json!("g2"));
    assert_eq!(r.run(false, json!({ "q": "refusal", "kind": "expense", "item": moved.to_string() })).unwrap(), json!("unauthorized"));
    assert!(!r.synced("expense", &moved));
    assert_eq!(r.stored(EXP), before);
    // A newer state in the same group is still taken.
    assert!(r.synced("expense", &with(expense("e1", "anna", NOW - MIN), "note", json!("neu"))));
}

#[test]
fn own_amounts_are_real_finite_numbers() {
    let mut r = rig();
    for bad in [json!(" 0x10 "), json!([7]), json!("5"), json!(true), json!(null)] {
        assert_eq!(create(&mut r, json!({ "note": "x", "amountCents": bad, "participants": [] })), Value::Null, "{bad}");
        let claim = r.run(true, json!({ "op": "claim", "groupId": "g1", "from": "{\"deviceId\":\"anna\",\"name\":\"A\"}", "to": "{\"deviceId\":\"ben\",\"name\":\"B\"}", "amount": bad.to_string(), "deviceId": "\"anna\"" })).unwrap();
        assert_eq!(claim, Value::Null, "{bad}");
    }
    assert_eq!((r.stored(EXP), r.stored(STL)), (None, None));
    // A number is still rounded as before.
    let made: Value = serde_json::from_str(create(&mut r, json!({ "note": "x", "amountCents": 4.6, "participants": [] })).as_str().unwrap()).unwrap();
    assert_eq!(made["amountCents"], 5);
}
