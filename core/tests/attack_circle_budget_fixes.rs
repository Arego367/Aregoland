//! The fixes of the budget mode the CEO decided after the port (card 11,
//! `groupBudget`, 4004d): over-long texts are refused, a stored amount that
//! is text is skipped in the balance, a removed expense is not stamped
//! again, own amounts are real finite numbers, a config's amount below 0 or
//! not a number is refused instead of stored as 0.

#![allow(dead_code)]

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z
const TODAY: &str = "2026-10-21";
const CFG: &str = "aregoland_budget_config";
const LED: &str = "aregoland_budget_ledger";
const MIN: i64 = 60_000;
const YEAR: i64 = 365 * 24 * 60 * MIN;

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
            "collate" => {
                let texts: Vec<String> = args[0].as_ref().unwrap().as_array().unwrap().iter().map(|t| t.as_str().unwrap().to_string()).collect();
                let mut sorted = texts.clone();
                sorted.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
                json!(texts.iter().map(|t| sorted.iter().position(|s| s == t).unwrap()).collect::<Vec<_>>())
            }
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
            let d = if act { self.m.act(Card::Circle, json!({ "groupBudget": body.clone() }))? } else { self.m.query(Card::Circle, json!({ "groupBudget": body.clone() }))? };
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
    fn ledger(&self) -> Vec<Value> {
        self.stored(LED).map(|t| serde_json::from_str::<Vec<Value>>(&t).unwrap()).unwrap_or_default()
    }
    fn entry(&self, id: &str) -> Option<Value> {
        self.ledger().into_iter().find(|e| e["id"] == id)
    }
    fn config(&self, g: &str, m: &str) -> Value {
        self.stored(CFG).map(|t| serde_json::from_str::<Value>(&t).unwrap()[format!("{g}:{m}")].clone()).unwrap_or(Value::Null)
    }
    fn received(&mut self, kind: &str, item: &Value, sender: &str) -> bool {
        self.run(true, json!({ "op": "receive", "kind": kind, "item": item.to_string(), "sender": sender })).unwrap().as_bool().unwrap()
    }
    fn synced(&mut self, kind: &str, item: &Value) -> bool {
        self.run(true, json!({ "op": "synced", "kind": kind, "item": item.to_string() })).unwrap().as_bool().unwrap()
    }
    fn balance(&mut self, g: &str, m: &str) -> Value {
        self.run(false, json!({ "q": "balance", "groupId": g, "memberDeviceId": m, "at": TODAY })).unwrap()
    }
    fn ledger_of(&mut self, g: &str, m: &str) -> Vec<Value> {
        let t = self.run(false, json!({ "q": "ledger", "groupId": g, "memberDeviceId": m, "at": TODAY })).unwrap();
        serde_json::from_str(t.as_str().unwrap()).unwrap()
    }
}

fn expense(id: &str, by: &str, at: i64) -> Value {
    json!({
        "id": id, "groupId": "g1", "memberDeviceId": by, "kind": "expense", "amountCents": 500,
        "date": "2026-10-20", "note": "Kino", "createdAt": iso(at), "updatedAt": iso(at),
    })
}

fn config(by: &str, at: i64) -> Value {
    json!({
        "groupId": "g1", "memberDeviceId": by, "amountCents": 1000, "rhythm": "monthly", "dayOfMonth": 1,
        "startDate": "2026-10-01", "active": true, "updatedAt": iso(at), "history": [], "carried": [],
    })
}

fn with(mut v: Value, k: &str, x: Value) -> Value {
    v[k] = x;
    v
}


fn add(r: &mut Rig, input: Value) -> Value {
    r.run(true, json!({ "op": "add", "input": input.to_string(), "today": TODAY })).unwrap()
}

fn set(r: &mut Rig, amount: Value) -> Value {
    r.run(true, json!({ "op": "set", "input": json!({ "groupId": "g1", "memberDeviceId": "anna", "amountCents": amount, "rhythm": "monthly", "dayOfMonth": 1 }).to_string(), "today": TODAY })).unwrap()
}

#[test]
fn over_long_texts_are_refused() {
    let mut r = rig();
    for (k, v) in [
        ("id", json!(format!("gbe-{}", "x".repeat(125)))),
        ("groupId", json!("g".repeat(129))),
        ("memberDeviceId", json!("a".repeat(129))),
        ("note", json!("n".repeat(2001))),
        ("updatedAt", json!(format!("{}{}", iso(NOW - MIN), " ".repeat(60)))),
    ] {
        let mut bad = with(expense("gbe-1", "anna", NOW - MIN), k, v);
        let sender = bad["memberDeviceId"].as_str().unwrap().to_string();
        assert_eq!(r.run(false, json!({ "q": "malformed", "kind": "entry", "item": bad.to_string() })).unwrap(), json!(true), "{k}");
        assert!(!r.received("entry", &bad, &sender), "{k}");
        bad["kind"] = json!("expense");
        assert!(!r.synced("entry", &bad), "{k}");
    }
    for (k, v) in [("groupId", json!("g".repeat(129))), ("memberDeviceId", json!("a".repeat(129)))] {
        let bad = with(config("anna", NOW - MIN), k, v);
        let sender = bad["memberDeviceId"].as_str().unwrap().to_string();
        assert!(!r.received("config", &bad, &sender), "{k}");
    }
    assert_eq!((r.stored(CFG), r.stored(LED)), (None, None));
    // At the bounds it is taken; my own expense keeps the same lengths.
    assert!(r.received("entry", &with(with(expense(&format!("gbe-{}", "x".repeat(124)), "anna", NOW - MIN), "note", json!("n".repeat(2000))), "groupId", json!("g1")), "anna"));
    assert_eq!(add(&mut r, json!({ "groupId": "g1", "memberDeviceId": "anna", "amountCents": 5, "note": "n".repeat(2001) })), Value::Null);
    assert!(add(&mut r, json!({ "groupId": "g1", "memberDeviceId": "anna", "amountCents": 5, "note": "n".repeat(2000) })).is_string());
}

#[test]
fn a_text_amount_is_skipped_in_the_balance() {
    let mut r = rig();
    r.put(LED, &json!([
        { "id": "gbe-t", "groupId": "g1", "memberDeviceId": "ben", "kind": "credit", "amountCents": "5", "date": "2026-10-01" },
        { "id": "gbe-u", "groupId": "g1", "memberDeviceId": "ben", "kind": "expense", "amountCents": "7", "date": "2026-10-02", "createdAt": iso(NOW) },
        { "id": "gbe-n", "groupId": "g1", "memberDeviceId": "ben", "kind": "expense", "amountCents": 3, "date": "2026-10-03", "createdAt": iso(NOW) },
    ]).to_string());
    assert_eq!(r.balance("g1", "ben"), json!(-3));
}

#[test]
fn a_removed_expense_is_not_stamped_again() {
    let mut r = rig();
    r.put(LED, &json!([with(expense("gbe-1", "anna", NOW - MIN), "deleted", json!(true))]).to_string());
    let before = r.stored(LED);
    assert_eq!(r.run(true, json!({ "op": "remove", "id": "\"gbe-1\"", "owner": "\"anna\"" })).unwrap(), Value::Null);
    assert_eq!(r.stored(LED), before);
    r.put(LED, &json!([expense("gbe-2", "anna", NOW - MIN)]).to_string());
    assert!(r.run(true, json!({ "op": "remove", "id": "\"gbe-2\"", "owner": "\"anna\"" })).unwrap().is_string());
}

#[test]
fn own_amounts_are_real_finite_numbers() {
    let mut r = rig();
    for bad in [json!(" 0x10 "), json!([7]), json!("5"), json!(true), json!(null)] {
        assert_eq!(add(&mut r, json!({ "groupId": "g1", "memberDeviceId": "anna", "amountCents": bad })), Value::Null, "{bad}");
    }
    assert_eq!(r.stored(LED), None);
    let made: Value = serde_json::from_str(add(&mut r, json!({ "groupId": "g1", "memberDeviceId": "anna", "amountCents": 4.6 })).as_str().unwrap()).unwrap();
    assert_eq!(made["amountCents"], 5);
}

#[test]
fn a_configs_amount_below_zero_or_not_a_number_is_refused() {
    let mut r = rig();
    for bad in [json!(-5), json!(null), json!("5"), json!([7])] {
        assert_eq!(set(&mut r, bad.clone()), Value::Null, "{bad}");
    }
    assert_eq!(r.stored(CFG), None);
    // 0 and a number above the most are still taken (the latter capped).
    assert!(set(&mut r, json!(0)).is_string());
    assert_eq!(r.config("g1", "anna")["amountCents"], 0);
    assert!(set(&mut r, json!(500_000)).is_string());
    assert_eq!(r.config("g1", "anna")["amountCents"], 100_000);
}
