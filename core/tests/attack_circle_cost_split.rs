//! Attacks on „Kosten teilen" (card 11, `costSplit`, 4004a). Expenses and
//! settlements come from other members' devices: a member who files an
//! expense in another's name, rewrites or removes an expense that is not
//! theirs, moves it into another group by its id, claims a debt that is not
//! theirs, confirms a pay-back to someone else, changes who pays whom or how
//! much while confirming, retracts a confirmed settlement, freezes the state
//! with a stamp far ahead, replays an older state, floods a group or sends
//! garbage must change nothing that is not theirs — and nothing must panic.
//! The debt overview must finish and stay balanced on whatever lies in the
//! store.
//!
//! Where today's web code has no limit (the length of ids, notes, names and
//! receipt ids), the tests pin what happens — they do not invent one.
//!
//! The rig answers the core's questions strictly: two device ids are one
//! account only when they are equal (no proof anywhere), `Date.parse` reads
//! the ISO forms, an id the web draws is a counter.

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

#[test]
fn a_member_never_files_an_expense_in_anothers_name() {
    let mut r = rig();
    let forged = expense("e1", "anna", NOW - MIN);
    assert_eq!(r.refusal("expense", &forged, "ben"), json!("unauthorized"));
    assert!(!r.received("expense", &forged, "ben"));
    assert_eq!(r.stored(EXP), None);
    assert!(r.received("expense", &forged, "anna"));
}

#[test]
fn only_the_creator_rewrites_moves_or_removes_an_expense() {
    let mut r = rig();
    assert!(r.received("expense", &expense("e1", "anna", NOW - 10 * MIN), "anna"));
    let before = r.stored(EXP);
    let newer = |over: &[(&str, Value)]| {
        let mut e = expense("e1", "anna", NOW - MIN);
        for (k, v) in over {
            e[*k] = v.clone();
        }
        e
    };
    for attack in [
        newer(&[("amountCents", json!(1))]),
        newer(&[("deleted", json!(true))]),
        newer(&[("createdBy", json!("ben"))]),
        newer(&[("createdBy", json!("ben")), ("payerDeviceId", json!("ben"))]),
    ] {
        assert_eq!(r.refusal("expense", &attack, "ben"), json!("unauthorized"), "{attack}");
        assert!(!r.received("expense", &attack, "ben"));
    }
    // Even the creator moves no expense into another group by its id, nor
    // hands it to someone else.
    for attack in [newer(&[("groupId", json!("g2"))]), newer(&[("createdBy", json!("ben"))])] {
        assert_eq!(r.refusal("expense", &attack, "anna"), json!("unauthorized"), "{attack}");
        assert!(!r.received("expense", &attack, "anna"));
    }
    assert_eq!(r.stored(EXP), before);
    // The creator's own newer state is taken.
    assert!(r.received("expense", &newer(&[("deleted", json!(true))]), "anna"));
    assert_eq!(r.item(EXP, "e1")["deleted"], json!(true));
}

#[test]
fn settlement_roles_hold() {
    let mut r = rig();
    // Carla claims Ben's debt; Anna (the creditor) claims it herself; a new
    // settlement arriving confirmed from the debtor.
    assert!(!r.received("settlement", &settlement("s1", "ben", "anna", "claimed", NOW - 10 * MIN), "carla"));
    assert!(!r.received("settlement", &settlement("s1", "ben", "anna", "claimed", NOW - 10 * MIN), "anna"));
    assert!(!r.received("settlement", &settlement("s1", "ben", "anna", "confirmed", NOW - 10 * MIN), "ben"));
    assert_eq!(r.stored(STL), None);
    assert!(r.received("settlement", &settlement("s1", "ben", "anna", "claimed", NOW - 10 * MIN), "ben"));
    let before = r.stored(STL);
    let later = |status: &str, at: i64| settlement("s1", "ben", "anna", status, at);
    for (attack, sender) in [
        (later("confirmed", NOW - 5 * MIN), "carla"),
        (later("confirmed", NOW - 5 * MIN), "ben"),
        (with(later("confirmed", NOW - 5 * MIN), "amountCents", json!(1)), "anna"),
        (with(later("confirmed", NOW - 5 * MIN), "toDeviceId", json!("carla")), "carla"),
        (with(later("confirmed", NOW - 5 * MIN), "fromDeviceId", json!("carla")), "anna"),
        (with(later("confirmed", NOW - 5 * MIN), "groupId", json!("g2")), "anna"),
        (with(later("confirmed", NOW - 5 * MIN), "deleted", json!(true)), "anna"),
        (with(later("claimed", NOW - 5 * MIN), "deleted", json!(true)), "anna"),
    ] {
        assert_eq!(r.refusal("settlement", &attack, sender), json!("unauthorized"), "{attack} from {sender}");
        assert!(!r.received("settlement", &attack, sender));
    }
    assert_eq!(r.stored(STL), before);
    // The creditor confirms: final from then on — no retraction, no way back.
    assert!(r.received("settlement", &later("confirmed", NOW - 5 * MIN), "anna"));
    let confirmed = r.stored(STL);
    for (attack, sender) in [
        (with(later("claimed", NOW - 4 * MIN), "deleted", json!(true)), "ben"),
        (later("claimed", NOW - 4 * MIN), "ben"),
        (with(later("confirmed", NOW - 4 * MIN), "deleted", json!(true)), "anna"),
        (later("confirmed", NOW - 4 * MIN), "anna"),
    ] {
        assert_eq!(r.refusal("settlement", &attack, sender), json!("unauthorized"), "{attack} from {sender}");
        assert!(!r.received("settlement", &attack, sender));
    }
    assert_eq!(r.stored(STL), confirmed);
    // My own device (sync) is not bound to the roles — the same as before 2950.
    assert!(r.synced("settlement", &later("claimed", NOW - 3 * MIN)));
}

#[test]
fn stamps_ahead_and_replays_change_nothing() {
    let mut r = rig();
    assert!(r.received("expense", &expense("e1", "anna", NOW - 10 * MIN), "anna"));
    let before = r.stored(EXP);
    for stamp in [iso(NOW + 5 * MIN + 1), "9999-01-01T00:00:00.000Z".into(), "+275760-09-13T00:00:00.000Z".into()] {
        let e = with(expense("e1", "anna", NOW), "updatedAt", json!(stamp));
        assert_eq!(r.refusal("expense", &e, "anna"), json!(if stamp.starts_with('+') { "malformed" } else { "future" }), "{stamp}");
        assert!(!r.received("expense", &e, "anna"));
        assert!(!r.synced("expense", &e));
    }
    for stamp in ["z", "", "2026-13-01T00:00:00.000Z"] {
        let e = with(expense("e1", "anna", NOW), "updatedAt", json!(stamp));
        assert_eq!(r.refusal("expense", &e, "anna"), json!("malformed"), "{stamp}");
        assert!(!r.received("expense", &e, "anna"));
    }
    // An older or equal state is never refused — the receipt says „covered".
    let old = with(expense("e1", "anna", NOW - 20 * MIN), "note", json!("alt"));
    assert_eq!(r.refusal("expense", &old, "ben"), Value::Null);
    assert!(!r.received("expense", &old, "anna"));
    let covered = r.run(false, json!({ "q": "covered", "kind": "expense", "item": old.to_string() })).unwrap();
    assert_eq!(covered, json!(true));
    assert_eq!(r.stored(EXP), before);
}

#[test]
fn bounds_hold_and_unbounded_fields_are_pinned() {
    let mut r = rig();
    let e = |over: Value| {
        let mut x = expense("eb", "anna", NOW - MIN);
        for (k, v) in over.as_object().unwrap() {
            x[k] = v.clone();
        }
        x
    };
    for bad in [
        json!({ "amountCents": 0 }),
        json!({ "amountCents": 1_000_000_001u64 }),
        json!({ "amountCents": 1.5 }),
        json!({ "amountCents": "100" }),
        json!({ "participants": (0..201).map(|i| json!({ "deviceId": format!("p{i}") })).collect::<Vec<_>>() }),
        json!({ "participants": [{ "deviceId": "a", "shares": 1001 }] }),
        json!({ "participants": [{ "deviceId": "a", "shares": -1 }] }),
    ] {
        assert_eq!(r.refusal("expense", &e(bad.clone()), "anna"), json!("malformed"), "{bad}");
        assert!(!r.received("expense", &e(bad), "anna"));
    }
    assert_eq!(r.stored(EXP), None);
    // No limit in the web code: an id of 10 000 units, a note of 100 000, a
    // name of 50 000 and a receipt id of 10 000 are kept as they came
    // (finding for the CEO, not invented here).
    let long = e(json!({
        "id": "i".repeat(10_000), "note": "n".repeat(100_000), "payerName": "p".repeat(50_000), "receiptId": "r".repeat(10_000),
        "participants": [{ "deviceId": "d".repeat(10_000), "name": "x".repeat(50_000) }],
    }));
    assert!(r.received("expense", &long, "anna"));
    let kept = &r.list(EXP)[0];
    assert_eq!(kept["id"].as_str().unwrap().len(), 10_000);
    assert_eq!(kept["note"].as_str().unwrap().len(), 100_000);
    assert_eq!(kept["participants"][0]["name"].as_str().unwrap().len(), 50_000);
    // Duplicate participants: the first wins, so the split always adds up.
    assert!(r.received("expense", &e(json!({ "id": "dup", "participants": [{ "deviceId": "anna" }, { "deviceId": "anna", "shares": 5000 }, { "deviceId": "ben" }] })), "anna"));
    assert_eq!(r.item(EXP, "dup")["participants"], json!([{ "deviceId": "anna", "name": "" }, { "deviceId": "ben", "name": "" }]));
}

#[test]
fn a_flood_stops_at_the_cap_and_only_in_its_group() {
    let mut r = rig();
    // 1999 lie in the store already; the 2000th still comes in, the next not.
    let seeded: Vec<Value> = (0..1999).map(|i| expense(&format!("f{i}"), "ben", NOW - MIN)).collect();
    r.put(EXP, &Value::Array(seeded).to_string());
    assert!(r.received("expense", &expense("f1999", "ben", NOW - MIN), "ben"));
    assert!(!r.received("expense", &expense("f2000", "ben", NOW - MIN), "ben"));
    // My own new expense in that group is refused too (`null`) — the flood
    // is the group's, nothing of mine is thrown away for it.
    let mine = r.run(true, json!({ "op": "create", "groupId": "g1", "input": json!({ "note": "x", "amountCents": 5, "participants": [] }).to_string(), "deviceId": "\"me\"" })).unwrap();
    assert_eq!(mine, Value::Null);
    // Another group has room; an existing item still takes its newer state.
    assert!(r.received("expense", &with(expense("o1", "anna", NOW - MIN), "groupId", json!("g2")), "anna"));
    assert!(r.received("expense", &with(expense("f0", "ben", NOW), "note", json!("neu")), "ben"));
    assert_eq!(r.list(EXP).len(), 2001);
}

#[test]
fn the_debt_overview_finishes_and_balances_on_any_store() {
    let mut r = rig();
    // A store from before 2950 (1e999, huge shares) and odd ids.
    let raw = r#"[
        {"id":"a","groupId":"g1","amountCents":1e999,"payerDeviceId":"x","participants":[{"deviceId":"y"}],"splitMode":"equal"},
        {"id":"b","groupId":"g1","amountCents":3000,"payerDeviceId":"x","participants":[{"deviceId":"y","shares":1e300}],"splitMode":"shares"},
        {"id":"c","groupId":"g1","amountCents":1000000000,"payerDeviceId":"x","participants":[{"deviceId":"y"},{"deviceId":"z"},{"deviceId":"y"}],"splitMode":"equal"},
        {"id":"d","groupId":"g1","amountCents":999999999,"payerDeviceId":5,"participants":[{"deviceId":"5","shares":7},{"deviceId":{"o":1},"shares":3}],"splitMode":"shares"},
        {"id":"e","groupId":"g1","amountCents":7,"payerDeviceId":"z","participants":[],"splitMode":"equal"}
    ]"#;
    r.put(EXP, raw);
    r.put(STL, r#"[{"id":"s","groupId":"g1","fromDeviceId":"y","toDeviceId":"x","amountCents":1e999,"status":"confirmed"},{"id":"t","groupId":"g1","fromDeviceId":"y","toDeviceId":"x","amountCents":100,"status":"confirmed"}]"#);
    let debts = r.debts("g1");
    assert!(!debts.is_empty());
    for d in &debts {
        let a = d["amountCents"].as_f64().unwrap();
        assert!(a > 0.0 && a.fract() == 0.0 && a <= 9_007_199_254_740_991.0, "{d}");
    }
    // 300 big expenses among 11 members: every cent goes somewhere.
    let mut list = Vec::new();
    for i in 0..300 {
        let parts: Vec<Value> = (0..1 + i % 9).map(|k| json!({ "deviceId": format!("m{}", (i + k) % 11), "shares": (k * 13 + i) % 1001 })).collect();
        list.push(json!({ "id": format!("b{i}"), "groupId": "g2", "amountCents": 1_000_000_000 - i, "payerDeviceId": format!("m{}", i % 7), "participants": parts, "splitMode": if i % 2 == 1 { "shares" } else { "equal" } }));
    }
    r.put(EXP, &Value::Array(list).to_string());
    let debts = r.debts("g2");
    let mut net = std::collections::BTreeMap::<String, i64>::new();
    for d in &debts {
        let a = d["amountCents"].as_i64().unwrap();
        *net.entry(d["fromDeviceId"].as_str().unwrap().into()).or_default() -= a;
        *net.entry(d["toDeviceId"].as_str().unwrap().into()).or_default() += a;
    }
    assert_eq!(net.values().sum::<i64>(), 0);
}

#[test]
fn garbage_never_panics_and_changes_nothing() {
    let mut r = rig();
    assert!(r.received("expense", &expense("e1", "anna", NOW - MIN), "anna"));
    assert!(r.received("settlement", &settlement("s1", "ben", "anna", "claimed", NOW - MIN), "ben"));
    let (e0, s0) = (r.stored(EXP), r.stored(STL));
    let junk = [
        "null", "5", "\"x\"", "[]", "[null]", "{}", "{\"id\":\"e1\"}", "{\"id\":\"e1\",\"groupId\":\"g1\",\"amountCents\":5,\"updatedAt\":{}}",
        "{\"id\":[\"e1\"],\"groupId\":\"g1\",\"amountCents\":5}", "{\"id\":\"e1\",\"groupId\":\"g1\",\"amountCents\":-0,\"updatedAt\":\"2026-10-21T12:00:00.000Z\"}",
        "{\"id\":\"e1\",\"groupId\":\"g1\",\"amountCents\":1e999}", "{\"__proto__\":{\"x\":1},\"id\":\"e1\"}",
    ];
    for kind in ["expense", "settlement", "", "nope"] {
        for j in junk {
            for sender in [Some("anna"), Some("ben"), Some(""), None] {
                let mut a = json!({ "op": "merge", "kind": kind, "item": j });
                let mut q = json!({ "q": "refusal", "kind": kind, "item": j });
                if let Some(s) = sender {
                    a["sender"] = json!(s);
                    q["sender"] = json!(s);
                }
                let d = r.run(true, a).unwrap();
                assert_eq!(d["ok"], json!(false), "{kind} {j} {sender:?}");
                r.run(false, q).unwrap();
            }
            r.run(false, json!({ "q": "covered", "kind": kind, "item": j })).unwrap();
            r.run(true, json!({ "op": "drop", "kind": kind, "id": j })).unwrap();
        }
    }
    assert_eq!((r.stored(EXP), r.stored(STL)), (e0, s0));
    // Garbled own inputs: refused or a TypeError, never a panic.
    for input in junk.iter().chain(["{\"amountCents\":5}", "{\"amountCents\":5,\"participants\":5}", "{\"amountCents\":5,\"participants\":[],\"note\":[]}"].iter()) {
        let _ = r.run(true, json!({ "op": "create", "groupId": "g1", "input": input, "deviceId": "\"me\"" }));
        for x in junk {
            let _ = r.run(true, json!({ "op": "claim", "groupId": "g1", "from": x, "to": x, "amount": input, "deviceId": "\"me\"" }));
        }
    }
    for q in ["load", "settlements", "count", "claimed", "debts"] {
        r.put(EXP, "[null,5,{\"groupId\":\"g1\",\"participants\":[null]}]");
        let _ = r.run(false, json!({ "q": q, "groupId": "g1" }));
    }
    for w in junk {
        let _ = r.run(false, json!({ "q": "split", "amount": 5, "weights": w }));
        let _ = r.run(false, json!({ "q": "splitExpense", "expense": w }));
    }
}

#[test]
fn a_group_change_by_move_or_clean_up_touches_only_that_group() {
    let mut r = rig();
    assert!(r.received("expense", &expense("e1", "anna", NOW - MIN), "anna"));
    assert!(r.received("expense", &with(expense("e2", "anna", NOW - MIN), "groupId", json!("g2")), "anna"));
    assert!(r.received("settlement", &with(settlement("s2", "ben", "anna", "claimed", NOW - MIN), "groupId", json!("g2")), "ben"));
    let moved = r.run(true, json!({ "op": "move", "from": "g1", "to": "g3" })).unwrap();
    assert_eq!(moved["n"], json!(1));
    assert_eq!(r.item(EXP, "e2")["groupId"], json!("g2"));
    let gone = r.run(true, json!({ "op": "removeGroup", "groupId": "g3" })).unwrap();
    assert_eq!(serde_json::from_str::<Vec<Value>>(gone["expenses"].as_str().unwrap()).unwrap().len(), 1);
    assert_eq!(r.list(EXP).len(), 1);
    assert_eq!(r.list(STL).len(), 1);
}
