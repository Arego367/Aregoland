//! Attacks on the budget mode (card 11, `groupBudget`, 4004a). Configs and
//! expenses come from other members' devices: a member who sends another's
//! budget, takes over a known row by its id under their own name, moves an
//! expense into another group, smuggles a credit in (as `kind: credit` or
//! under a credit id), freezes the state with a stamp far ahead, replays an
//! older state, floods a group or sends garbage must change nothing that is
//! not theirs — and nothing must panic. The ledger and the balance must
//! finish on whatever lies in the store.
//!
//! Where today's web code has no limit (the length of ids and notes) or
//! answers oddly (a stored amount that is text turns the balance into a
//! text), the tests pin what happens — they do not invent a rule.
//!
//! The rig answers the core's questions strictly: two device ids are one
//! account only when they are equal (no proof anywhere), `Date.parse` reads
//! the ISO forms, `localeCompare` orders by code unit, an id the web draws
//! is a counter.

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

#[test]
fn a_member_never_sends_anothers_budget() {
    let mut r = rig();
    assert!(!r.received("config", &config("anna", NOW - MIN), "ben"));
    assert!(!r.received("entry", &expense("gbe-1", "anna", NOW - MIN), "ben"));
    assert_eq!(r.stored(CFG), None);
    assert_eq!(r.stored(LED), None);
    // The owner herself is taken.
    assert!(r.received("config", &config("anna", NOW - MIN), "anna"));
    assert!(r.received("entry", &expense("gbe-1", "anna", NOW - MIN), "anna"));
    assert_eq!(r.config("g1", "anna")["amountCents"], 1000);
}

#[test]
fn a_known_row_changes_only_under_its_owner_group_and_kind() {
    let mut r = rig();
    assert!(r.received("entry", &expense("gbe-1", "anna", NOW - 10 * MIN), "anna"));
    let before = r.stored(LED);
    // Ben names himself the owner and takes the row by its id: refused.
    assert!(!r.received("entry", &with(expense("gbe-1", "ben", NOW - MIN), "deleted", json!(true)), "ben"));
    // Anna moves her own expense into another group by its id: refused.
    assert!(!r.received("entry", &with(expense("gbe-1", "anna", NOW - MIN), "groupId", json!("g2")), "anna"));
    assert_eq!(r.stored(LED), before);
    // Only the mutable fields change — never the whole row.
    let newer = with(with(expense("gbe-1", "anna", NOW - MIN), "amountCents", json!(700)), "createdAt", json!("2000-01-01T00:00:00.000Z"));
    assert!(r.received("entry", &newer, "anna"));
    let kept = r.entry("gbe-1").unwrap();
    assert_eq!(kept["amountCents"], 700);
    assert_eq!(kept["createdAt"], iso(NOW - 10 * MIN));
}

#[test]
fn credits_never_travel() {
    let mut r = rig();
    assert!(!r.received("entry", &with(expense("gbe-c", "anna", NOW - MIN), "kind", json!("credit")), "anna"));
    // A row named `expense` that addresses a credit id anyone can compute.
    assert!(!r.received("entry", &expense("gb-g1-anna-2026-10-01", "anna", NOW - MIN), "anna"));
    assert!(!r.synced("entry", &expense("gb-g1-anna-2026-10-01", "anna", NOW - MIN)));
    assert_eq!(r.stored(LED), None);
}

#[test]
fn stamps_ahead_and_replays_change_nothing() {
    let mut r = rig();
    assert!(!r.received("config", &config("anna", NOW + YEAR), "anna"));
    assert!(!r.received("entry", &expense("gbe-f", "anna", NOW + YEAR), "anna"));
    assert_eq!(r.stored(CFG), None);
    assert_eq!(r.stored(LED), None);
    assert!(r.received("config", &config("anna", NOW - MIN), "anna"));
    assert!(r.received("entry", &with(expense("gbe-1", "anna", NOW - MIN), "deleted", json!(true)), "anna"));
    let (cfg, led) = (r.stored(CFG), r.stored(LED));
    // An older state replayed: the config and the tombstone stand.
    assert!(!r.received("config", &with(config("anna", NOW - 10 * MIN), "amountCents", json!(1)), "anna"));
    assert!(!r.received("entry", &expense("gbe-1", "anna", NOW - 10 * MIN), "anna"));
    assert_eq!((r.stored(CFG), r.stored(LED)), (cfg, led));
}

#[test]
fn bounds_hold_and_unbounded_fields_are_pinned() {
    let mut r = rig();
    for amount in [json!(0), json!(-5), json!(1.5), json!(1_000_001), json!("500"), json!(null)] {
        assert!(!r.received("entry", &with(expense("gbe-b", "anna", NOW - MIN), "amountCents", amount), "anna"));
    }
    for date in [json!("2026-02-30x"), json!("kaputt"), json!(5)] {
        assert!(!r.received("entry", &with(expense("gbe-b", "anna", NOW - MIN), "date", date), "anna"));
    }
    for (k, v) in [("amountCents", json!(100_001)), ("dayOfMonth", json!(29)), ("rhythm", json!("daily")), ("active", json!("yes"))] {
        assert!(!r.received("config", &with(config("anna", NOW - MIN), k, v), "anna"));
    }
    assert_eq!(r.stored(LED), None);
    assert_eq!(r.stored(CFG), None);
    // Pinned (no limit today): an over-long id and note are kept as sent.
    let id = format!("gbe-{}", "x".repeat(100_000));
    assert!(r.received("entry", &with(expense(&id, "anna", NOW - MIN), "note", json!("n".repeat(100_000))), "anna"));
    assert_eq!(r.entry(&id).unwrap()["note"].as_str().unwrap().len(), 100_000);
}

#[test]
fn a_flood_stops_at_the_quota_and_only_for_its_member_and_group() {
    let mut r = rig();
    // 2999 live rows of Ben lie here already; the 3000th still comes in, the next not.
    let seeded: Vec<Value> = (0..2999).map(|i| expense(&format!("gbe-f{i}"), "ben", NOW - MIN)).collect();
    r.put(LED, &Value::Array(seeded).to_string());
    assert!(r.received("entry", &expense("gbe-f2999", "ben", NOW - MIN), "ben"));
    assert!(!r.received("entry", &expense("gbe-f3000", "ben", NOW - MIN), "ben"));
    // Ben's own new expense is refused too (`null`); Anna and another group have room.
    let own = r.run(true, json!({ "op": "add", "input": json!({ "groupId": "g1", "memberDeviceId": "ben", "amountCents": 5 }).to_string(), "today": TODAY })).unwrap();
    assert_eq!(own, Value::Null);
    assert!(r.received("entry", &expense("gbe-a1", "anna", NOW - MIN), "anna"));
    assert!(r.received("entry", &with(expense("gbe-g2", "ben", NOW - MIN), "groupId", json!("g2")), "ben"));
    // My own devices are exempt; a known row still takes its newer state.
    assert!(r.synced("entry", &expense("gbe-own", "ben", NOW - MIN)));
    assert!(r.received("entry", &with(expense("gbe-f0", "ben", NOW), "note", json!("neu")), "ben"));
    assert_eq!(r.ledger().len(), 3003);
}

#[test]
fn the_ledger_and_the_balance_finish_on_any_store() {
    let mut r = rig();
    // A config whose day lies beyond every time value: JavaScript never left
    // its loop — the core stops, nothing is due.
    let huge = json!({ "g1:anna": with(with(config("anna", NOW - MIN), "dayOfMonth", json!(1e8)), "history", Value::Null) });
    r.put(CFG, &huge.to_string());
    assert!(r.ledger_of("g1", "anna").is_empty());
    assert_eq!(r.balance("g1", "anna"), json!(0));
    // Pinned (as the web): a stored amount that is text turns the balance into a text.
    r.put(LED, &json!([{ "id": "gbe-t", "groupId": "g1", "memberDeviceId": "ben", "kind": "credit", "amountCents": "5", "date": "2026-10-01" }]).to_string());
    assert!(r.balance("g1", "ben").is_string());
    // Garbage rows and a store that is no list.
    r.put(LED, r#"[1,"x",{},{"groupId":"g1","memberDeviceId":"ben","kind":"expense","amountCents":1e999,"date":"2026-10-01"}]"#);
    let _ = r.balance("g1", "ben");
    let _ = r.ledger_of("g1", "ben");
    r.put(LED, "{\"kaputt\":");
    assert_eq!(r.balance("g1", "ben"), json!(0));
}

#[test]
fn garbage_never_panics_and_changes_nothing() {
    let mut r = rig();
    assert!(r.received("config", &config("anna", NOW - MIN), "anna"));
    assert!(r.received("entry", &expense("gbe-1", "anna", NOW - MIN), "anna"));
    let (cfg, led) = (r.stored(CFG), r.stored(LED));
    let deep = format!("{}{}", "[".repeat(5000), "]".repeat(5000));
    let garbage = [
        json!(null), json!(5), json!("x"), json!([]), json!({}), json!({ "memberDeviceId": "anna" }),
        json!({ "memberDeviceId": "anna", "groupId": "g1", "id": 5 }), json!({ "memberDeviceId": ["anna"] }),
        with(config("anna", NOW), "history", json!([{ "from": "x" }])), with(config("anna", NOW), "carried", json!("x")),
        with(config("anna", NOW), "history", json!({ "length": 1e9 })), with(expense("gbe-1", "anna", NOW), "updatedAt", json!({})),
    ];
    for kind in ["config", "entry", "credit", ""] {
        for g in &garbage {
            let _ = r.received(kind, g, "anna");
            let _ = r.run(false, json!({ "q": "malformed", "kind": kind, "item": g.to_string() }));
            let _ = r.run(false, json!({ "q": "covered", "kind": kind, "item": g.to_string() }));
        }
        let _ = r.run(true, json!({ "op": "receive", "kind": kind, "item": deep, "sender": "anna" }));
    }
    assert_eq!((r.stored(CFG), r.stored(LED)), (cfg, led));
}

#[test]
fn a_group_change_by_move_or_clean_up_touches_only_that_group() {
    let mut r = rig();
    assert!(r.received("config", &config("anna", NOW - MIN), "anna"));
    assert!(r.received("entry", &expense("gbe-1", "anna", NOW - MIN), "anna"));
    assert!(r.received("entry", &with(expense("gbe-2", "anna", NOW - MIN), "groupId", json!("g2")), "anna"));
    r.run(true, json!({ "op": "move", "from": "g1", "to": "g3" })).unwrap();
    assert_eq!(r.entry("gbe-1").unwrap()["groupId"], "g3");
    assert_eq!(r.entry("gbe-2").unwrap()["groupId"], "g2");
    assert_eq!(r.config("g3", "anna")["groupId"], "g3");
    r.run(true, json!({ "op": "removeGroup", "groupId": "g3" })).unwrap();
    assert!(r.entry("gbe-1").is_none());
    assert_eq!(r.entry("gbe-2").unwrap()["groupId"], "g2");
    assert_eq!(r.config("g3", "anna"), Value::Null);
}
