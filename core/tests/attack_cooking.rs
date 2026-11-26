//! Attacks on card 14's shared meals and settings (3642aa). A suggestion
//! arrives from other people's devices; what it may change is a permission:
//! only its author sends it, a sender never decides for me, a stored
//! suggestion's content never changes, a far-future stamp does not freeze a
//! decision, a flood stays capped, and a store that refuses never reports a
//! write as done. The other cards' answers (account proof, stamps) come from
//! the rig the way the web gives them; the core must obey them.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::js::iso;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const T0: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00Z
/// T0 as `toUTCString` writes it — a form only `Date.parse` reads.
const RFC_T0: &str = "Wed, 21 Oct 2026 12:00:00 GMT";
const MIN: i64 = 60_000;

/// A store that refuses every write while `full` and has no shelf.
#[derive(Default)]
struct Refusing {
    inner: MemoryStore,
    full: AtomicBool,
}

impl Store for Refusing {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<Refusing>,
    now: Arc<AtomicI64>,
    /// Device ids proven to be one account (`isSenderAccountProven`).
    accounts: Vec<Vec<&'static str>>,
}

fn rig() -> Rig {
    let store = Arc::new(Refusing::default());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, accounts: Vec::new() }
}

fn sugg(id: &str, from: &str, sent: i64, extra: Value) -> String {
    let mut v = json!({ "id": id, "fromDeviceId": from, "fromName": from, "meals": [{ "name": "Frühstück", "from": "07:00", "to": "07:30" }], "sentAt": iso(sent) });
    for (k, x) in extra.as_object().unwrap() {
        v[k] = x.clone();
    }
    v.to_string()
}

impl Rig {
    fn answer(&self, n: &Value) -> Value {
        let a = n["args"].as_array().unwrap();
        let id = |v: &Value| serde_json::from_str::<Value>(v.as_str().unwrap()).unwrap().as_str().map(str::to_string);
        match n["fn"].as_str().unwrap() {
            // `Date.parse` of the one non-ISO form these attacks send; anything else NaN.
            "dateParse" => match serde_json::from_str::<Value>(a[0].as_str().unwrap()).unwrap().as_str() {
                Some(RFC_T0) => json!(T0),
                _ => Value::Null,
            },
            "accountProven" => {
                let (x, y) = (id(&a[0]), id(&a[1]));
                Value::Bool(self.accounts.iter().any(|acc| x.as_deref().is_some_and(|x| acc.contains(&x)) && y.as_deref().is_some_and(|y| acc.contains(&y))))
            }
            other => panic!("{other}"),
        }
    }

    fn merge(&mut self, op: &str, incoming: &str, sender: Option<&str>) -> Value {
        let mut answers = Map::new();
        loop {
            let mut a = json!({ "op": op, "incoming": incoming, "answers": answers });
            if let Some(s) = sender {
                a["sender"] = Value::String(Value::String(s.into()).to_string());
            }
            let d = self.m.act(Card::Cooking, json!({ "suggestions": a })).unwrap();
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        answers.insert(n["key"].as_str().unwrap().into(), self.answer(n));
                    }
                }
                None => return d,
            }
        }
    }

    fn list(&self) -> Vec<Value> {
        let t = self.m.query(Card::Cooking, json!({ "suggestions": { "q": "list" } })).unwrap();
        serde_json::from_str(t.as_str().unwrap()).unwrap()
    }

    fn raw(&self) -> Option<String> {
        self.store.inner.get(&keys::AREGOLAND_MEAL_SUGGESTIONS).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
}

#[test]
fn only_the_author_sends_a_suggestion() {
    let mut r = rig();
    // Mallory's device sends a suggestion in Karin's name.
    let d = r.merge("received", &sugg("s1", "karin", T0, json!({})), Some("mallory"));
    assert_eq!(d["ok"], false);
    assert_eq!(r.raw(), None, "nothing stored");
    // Karin's second device is proven to be Karin's account: allowed.
    r.accounts.push(vec!["karin", "karin-phone"]);
    let d = r.merge("received", &sugg("s1", "karin", T0, json!({})), Some("karin-phone"));
    assert_eq!(d["ok"], true);
    assert_eq!(r.list().len(), 1);
}

#[test]
fn a_sender_never_decides_and_never_rewrites() {
    let mut r = rig();
    let d = r.merge("received", &sugg("s1", "karin", T0, json!({ "decision": "taken", "decidedAt": iso(T0) })), Some("karin"));
    assert_eq!(d["ok"], true);
    let stored = r.list();
    assert!(stored[0].get("decision").is_none(), "a sender's decision is dropped: {:?}", stored[0]);
    // The same id again with other meals: the stored content stays.
    let before = r.raw();
    let other = sugg("s1", "karin", T0, json!({ "meals": [{ "name": "Gift", "from": "01:00", "to": "02:00" }] }));
    assert_eq!(r.merge("received", &other, Some("karin"))["ok"], true);
    assert_eq!(r.raw(), before);
    // Even from my own device, only the decision changes — never the meals.
    let synced = sugg("s1", "karin", T0, json!({ "meals": [{ "name": "Gift", "from": "01:00", "to": "02:00" }], "decision": "left", "decidedAt": iso(T0 + MIN) }));
    r.now.store(T0 + 2 * MIN, Ordering::SeqCst);
    assert_eq!(r.merge("synced", &synced, None)["ok"], true);
    let s = &r.list()[0];
    assert_eq!(s["decision"], "left");
    assert_eq!(s["meals"][0]["name"], "Frühstück");
}

#[test]
fn a_far_future_stamp_does_not_freeze_a_decision() {
    let mut r = rig();
    r.merge("received", &sugg("s1", "karin", T0, json!({})), Some("karin"));
    // A decision stamped a year ahead is not accepted…
    let ahead = sugg("s1", "karin", T0, json!({ "decision": "taken", "decidedAt": iso(T0 + 365 * 24 * 60 * MIN) }));
    r.merge("synced", &ahead, None);
    assert!(r.list()[0].get("decision").is_none());
    // …so a real later one still lands.
    let real = sugg("s1", "karin", T0, json!({ "decision": "left", "decidedAt": iso(T0 + MIN) }));
    r.now.store(T0 + MIN, Ordering::SeqCst);
    r.merge("synced", &real, None);
    assert_eq!(r.list()[0]["decision"], "left");
    // And a suggestion sent from the future is not taken at all.
    let d = r.merge("received", &sugg("s2", "karin", T0 + 60 * MIN, json!({})), Some("karin"));
    assert_eq!(d["ok"], false);
}

#[test]
fn a_flood_stays_capped_and_bounded() {
    let mut r = rig();
    for i in 0..120 {
        let from = format!("p{i}");
        let id = format!("f{i:03}");
        let meals: Vec<Value> = (0..40).map(|k| json!({ "name": format!("{}{k}", "n".repeat(200)), "from": "07:00", "to": "08:00" })).collect();
        let s = sugg(&id, &from, T0 - (120 - i) * MIN, json!({ "meals": meals }));
        assert_eq!(r.merge("received", &s, Some(&from))["ok"], true);
    }
    let list = r.list();
    assert_eq!(list.len(), 50, "the newest fifty");
    assert_eq!(list[0]["id"], "f070");
    assert_eq!(list[49]["id"], "f119");
    for s in &list {
        let meals = s["meals"].as_array().unwrap();
        assert_eq!(meals.len(), 12, "at most twelve meals");
        assert!(meals.iter().all(|m| m["name"].as_str().unwrap().encode_utf16().count() <= 60));
    }
    // An id longer than 128 is refused.
    assert_eq!(r.merge("received", &sugg(&"x".repeat(129), "p1", T0, json!({})), Some("p1"))["ok"], false);
}

#[test]
fn nothing_is_written_before_every_answer_is_in() {
    let mut r = rig();
    r.merge("received", &sugg("s1", "karin", T0 - MIN, json!({})), Some("karin"));
    let before = r.raw();
    // A stamp in a form the core does not read itself: without answers the core only asks.
    let late = sugg("s2", "karin", T0, json!({ "sentAt": RFC_T0 }));
    let d = r.m.act(Card::Cooking, json!({ "suggestions": { "op": "received", "incoming": late, "sender": "\"karin\"" } })).unwrap();
    assert!(d.get("need").is_some());
    assert_eq!(r.raw(), before);
    // A wrong answer table entry for another question does not count as an answer.
    let d = r
        .m
        .act(Card::Cooking, json!({ "suggestions": { "op": "received", "incoming": late, "sender": "\"karin\"", "answers": { "[\"dateParse\",null]": 0 } } }))
        .unwrap();
    assert!(d.get("need").is_some());
    assert_eq!(r.raw(), before);
    // Answered, it is taken.
    assert_eq!(r.merge("received", &late, Some("karin"))["ok"], true);
}

#[test]
fn a_refusing_store_never_reports_done() {
    let mut r = rig();
    r.merge("received", &sugg("s1", "karin", T0, json!({})), Some("karin"));
    let before = r.raw();
    r.store.full.store(true, Ordering::SeqCst);
    let d = r.merge("received", &sugg("s2", "lena", T0, json!({})), Some("lena"));
    assert_eq!(d["ok"], false, "not stored, no shelf: nowhere");
    assert_eq!(d["event"], false);
    let d = r.m.act(Card::Cooking, json!({ "suggestions": { "op": "decide", "id": "\"s1\"", "decision": "\"taken\"" } })).unwrap();
    assert_eq!(d["ok"], false);
    assert_eq!(d["record"], Value::Null);
    let d = r.m.act(Card::Cooking, json!({ "recipes": { "op": "add", "entries": [["name", "\"X\""]], "id": "r1" } })).unwrap();
    assert_eq!((d["wrote"].clone(), d["ok"].clone(), d["record"].clone()), (json!(true), json!(false), Value::Null));
    let d = r.m.act(Card::Cooking, json!({ "settings": { "op": "save", "value": "{\"kcal\":true}" } })).unwrap();
    assert_eq!(d["ok"], false);
    assert_eq!(r.raw(), before);
    assert_eq!(r.store.inner.get(&keys::AREGOLAND_RECIPES).unwrap(), None);
}

#[test]
fn a_received_settings_value_cannot_smuggle_members() {
    let mut r = rig();
    let evil = r#"{"__proto__":{"kcal":true},"meals":[{"id":"all","name":"Alle"},{"id":"x","name":"X","onclick":"alert(1)","factory":"constructor"}],"filters":[{"id":"f","name":"F","origin":"<script>","meals":[{"a":1}]}],"evil":1,"view":{"mode":"list","x":1}}"#;
    let d = r.m.act(Card::Cooking, json!({ "settings": { "op": "save", "value": evil } })).unwrap();
    assert_eq!(d["ok"], true);
    let stored = String::from_utf8(r.store.inner.get(&keys::AREGOLAND_COOKING_SETTINGS).unwrap().unwrap()).unwrap();
    let v: Value = serde_json::from_str(&stored).unwrap();
    let keys_of = |v: &Value| v.as_object().unwrap().keys().cloned().collect::<Vec<_>>();
    let mut top = keys_of(&v);
    top.sort();
    assert_eq!(top, ["allergens", "filters", "kcal", "mealBlocks", "meals", "shops", "sorts", "sources", "units", "view"]);
    assert_eq!(v["kcal"], false);
    assert_eq!(v["meals"], json!([{ "id": "x", "name": "X" }]));
    assert_eq!(v["filters"][0]["origin"], "any");
    assert_eq!(v["filters"][0]["meals"], json!([]));
    let mut view = keys_of(&v["view"]);
    view.sort();
    assert_eq!(view, ["favoritesFirst", "groupByMeal", "mode"]);
}

#[test]
fn own_units_are_plain_words_unique_case_aside() {
    let mut r = rig();
    let value = r#"{"units":[" Tasse ","tasse","",7,{"a":1},"Becher"]}"#;
    let d = r.m.act(Card::Cooking, json!({ "settings": { "op": "save", "value": value } })).unwrap();
    assert_eq!(d["ok"], true);
    let stored = String::from_utf8(r.store.inner.get(&keys::AREGOLAND_COOKING_SETTINGS).unwrap().unwrap()).unwrap();
    let v: Value = serde_json::from_str(&stored).unwrap();
    assert_eq!(v["units"], json!(["Tasse", "Becher"]));
    let d = r.m.act(Card::Cooking, json!({ "settings": { "op": "save", "value": "{\"units\":\"none\"}" } })).unwrap();
    assert_eq!(d["ok"], true);
    let stored = String::from_utf8(r.store.inner.get(&keys::AREGOLAND_COOKING_SETTINGS).unwrap().unwrap()).unwrap();
    let v: Value = serde_json::from_str(&stored).unwrap();
    assert_eq!(v["units"], json!([]));
}
