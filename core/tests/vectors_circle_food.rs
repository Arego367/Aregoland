//! The Kreis food offers, against the web app's vectors (circle-food.json;
//! writer `scripts/native-shared/vectors/circle-food.ts`, written before the
//! web ran them on the core): card 11's part `food` replays every step
//! through the JSON face as the web's adapter calls it, and gives the same
//! answers and stores the same bytes.
//!
//! The rig plays the adapter's part: the ids the web drew (read off the
//! records it returned), the answers the core asks for (`{need}`: account
//! proof = the same id or both my own devices, `Date.parse` = V8's answers
//! for the stamps in the file), and the pending queues per line the web
//! clears after a group's offers went.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::crypto;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-food.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const ROOMS: [&str; 2] = ["me1:a1", "me1:b1"];
const KEYS: [&str; 3] = ["aregoland_food_offers", "aregoland_food_pending_me1:a1", "aregoland_food_pending_me1:b1"];
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;
const FOOD_EVENT: &str = "aregoland-food-changed";

/// What V8's `Date.parse` gives for the stamps in the file that are not in
/// the `toISOString` form (measured with node; `None` = NaN).
fn v8_date_parse(s: &str) -> Option<f64> {
    match s {
        "Wed, 21 Oct 2026 11:30:00 GMT" => return Some(1_792_582_200_000.0),
        "z" | "kaputt" => return None,
        _ => {}
    }
    match parse_iso(s) {
        Some(ms) => Some(ms as f64),
        None => panic!("the rig knows no V8 answer for Date.parse({s:?})"),
    }
}

#[derive(Default)]
struct Browser {
    inner: MemoryStore,
    shelf: Mutex<Vec<(String, String)>>,
    full: AtomicBool,
}

fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

impl Store for Browser {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some((_, v)) = self.shelf.lock().unwrap().iter().find(|(k, _)| k == key.name()) {
            return Ok(Some(v.clone().into_bytes()));
        }
        self.inner.get(key)
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        let text = String::from_utf8(value.to_vec()).unwrap();
        let mut shelf = self.shelf.lock().unwrap();
        if self.full.load(Ordering::SeqCst) {
            shelf.retain(|(k, _)| k != key.name());
            let total: usize = shelf.iter().map(|(k, v)| units(k) + units(v)).sum();
            let cost = units(key.name()) + units(&text);
            if cost <= SHELF_MAX && total + cost <= SHELF_TOTAL {
                shelf.push((key.name().to_string(), text));
            }
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.inner.put(key, value)?;
        shelf.retain(|(k, _)| k != key.name());
        for (k, v) in shelf.drain(..) {
            self.inner.put(&LocalKey::known(&k).unwrap(), v.as_bytes())?;
        }
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.lock().unwrap().retain(|(k, _)| k != key.name());
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<Browser>,
    now: Arc<AtomicI64>,
    own: Vec<String>,
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let now = Arc::new(AtomicI64::new(0));
    let clock_now = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || clock_now.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, own: Vec::new() }
}

/// What the adapter makes of a refusal: the TypeError JavaScript threw.
fn thrown(r: Result<Value, CoreError>) -> Result<Value, Value> {
    match r {
        Ok(v) => Ok(v),
        Err(CoreError::Refused("cooking-type-error")) => Err(json!({ "throws": "TypeError" })),
        Err(e) => panic!("{e}"),
    }
}

fn rec(text: Option<String>) -> Value {
    match text {
        None => Value::Null,
        Some(t) if units(&t) > 10_000 => json!({ "length": units(&t), "sha256": crypto::hex(&crypto::sha256(&[t.as_bytes()])) }),
        Some(t) => Value::String(t),
    }
}

fn s(v: &Value) -> String {
    v.as_str().unwrap().to_string()
}

/// The value a JSON text in the file stands for (`null` text: `undefined`).
fn parsed(v: &Value) -> Option<Value> {
    v.as_str().map(|t| serde_json::from_str(t).unwrap())
}

/// `JSON.stringify(v) ?? null` of a value the adapter holds.
fn text(v: Option<&Value>) -> Value {
    match v {
        Some(v) => Value::String(v.to_string()),
        None => Value::Null,
    }
}

impl Rig {
    fn key(&self, name: &str) -> LocalKey {
        LocalKey::known(name).unwrap()
    }
    fn committed(&self, key: &str) -> Option<String> {
        self.store.get_committed(&self.key(key)).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn seen(&self, key: &str) -> Option<String> {
        self.store.get(&self.key(key)).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    /// `readLocalList("aregoland_food_offers")`.
    fn list(&self) -> Vec<Value> {
        match self.seen("aregoland_food_offers").and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
            Some(Value::Array(a)) => a,
            _ => Vec::new(),
        }
    }

    // The web's answers (see the file header).
    fn answer(&self, need: &Value) -> Value {
        let args: Vec<Option<Value>> = need["args"].as_array().unwrap().iter().map(parsed).collect();
        match need["fn"].as_str().unwrap() {
            "dateParse" => match v8_date_parse(args[0].as_ref().unwrap().as_str().unwrap()) {
                Some(ms) => json!(ms),
                None => Value::Null,
            },
            "accountProven" => {
                let truthy = |v: &Option<Value>| match v {
                    None | Some(Value::Null) | Some(Value::Bool(false)) => false,
                    Some(Value::String(s)) => !s.is_empty(),
                    Some(Value::Number(n)) => n.as_f64() != Some(0.0),
                    _ => true,
                };
                if !truthy(&args[0]) || !truthy(&args[1]) {
                    return Value::Bool(false);
                }
                if args[0] == args[1] {
                    return Value::Bool(true);
                }
                let own = |v: &Option<Value>| v.as_ref().and_then(Value::as_str).is_some_and(|id| self.own.iter().any(|o| o == id));
                Value::Bool(own(&args[0]) && own(&args[1]))
            }
            other => panic!("no rule {other}"),
        }
    }
    /// A question or an action asked again until every answer is there.
    fn asking(&mut self, act: bool, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        loop {
            body["answers"] = Value::Object(answers.clone());
            let d = if act { self.m.act(Card::Circle, json!({ "food": body.clone() }))? } else { self.m.query(Card::Circle, json!({ "food": body.clone() }))? };
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        let k = s(&n["key"]);
                        assert!(!answers.contains_key(&k), "asked twice: {k}");
                        answers.insert(k, self.answer(n));
                    }
                }
                None => return Ok(d),
            }
        }
    }
    fn ask(&self, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Circle, json!({ "food": q }))
    }
    /// The pending queues after a group's offers went: entries of that group
    /// leave (`placeLocalList`: an empty list drops the key).
    fn clear_pending(&self, group: &str) {
        for room in ROOMS {
            let key = format!("aregoland_food_pending_{room}");
            let items = match self.seen(&key).and_then(|t| Jv::parse(&t)) {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            };
            let rest: Vec<Jv> = items.iter().filter(|e| !e.get("groupId").is_some_and(|g| g.is_str(group))).cloned().collect();
            if rest.len() != items.len() {
                let k = self.key(&key);
                if rest.is_empty() {
                    self.store.remove(&k).unwrap();
                } else {
                    let _ = self.store.put(&k, Jv::Arr(rest).text().as_bytes());
                }
            }
        }
    }
    fn pick(&self, st: &Value) -> String {
        match st["at"].as_u64() {
            Some(i) => self.list().get(i as usize).and_then(|r| r.get("id")).and_then(Value::as_str).unwrap_or("").to_string(),
            None => s(&st["id"]),
        }
    }
}

/// The record the web returned, as a value (for the ids it drew).
fn ret_record(st: &Value) -> Option<Value> {
    st["ret"].as_str().and_then(|t| serde_json::from_str::<Value>(t).ok()).filter(|v| v.is_object())
}

fn step(r: &mut Rig, st: &Value) -> Result<Value, Value> {
    let op = st["op"].as_str().unwrap();
    let event = |name: &str| st["events"].as_array().unwrap().iter().any(|e| e == name);
    let ret = match op {
        "raw" => {
            let key = r.key(st["key"].as_str().unwrap());
            match st["value"].as_str() {
                Some(t) => {
                    let big = "z".repeat(st["big"].as_u64().unwrap_or(0) as usize);
                    r.store.inner.put(&key, t.replace("@BIG@", &big).as_bytes()).unwrap()
                }
                None => r.store.inner.remove(&key).unwrap(),
            }
            Value::Null
        }
        "full" => {
            let on = st["on"].as_bool().unwrap();
            r.store.full.store(on, Ordering::SeqCst);
            if !on {
                r.store.shelf.lock().unwrap().clear();
            }
            Value::Null
        }
        "identity" => {
            r.own = std::iter::once(s(&st["deviceId"])).chain(st["linked"].as_array().unwrap().iter().map(s)).collect();
            Value::Null
        }
        "fLoad" => thrown(r.ask(json!({ "q": "load", "groupId": st["groupId"] })))?,
        "fCount" => {
            let n = thrown(r.ask(json!({ "q": "count", "groupId": st["groupId"] })))?;
            Value::String(n.to_string())
        }
        "fCreate" | "fUpdate" => {
            let input = parsed(&st["input"]).unwrap();
            let me = parsed(&st["me"]).unwrap();
            let truthy = |v: Option<&Value>| match v {
                None | Some(Value::Null) | Some(Value::Bool(false)) => false,
                Some(Value::Number(n)) => n.as_f64() != Some(0.0),
                Some(Value::String(t)) => !t.is_empty(),
                _ => true,
            };
            let title = s(&input["title"]);
            let mut a = json!({
                "title": title, "day": text(input.get("day")), "recipe": Jv::parse(st["input"].as_str().unwrap()).unwrap().get("recipe").map(|v| Value::String(v.text())).unwrap_or(Value::Null), "iCook": truthy(input.get("iCook")),
                "kind": text(input.get("kind")), "deviceId": text(me.get("deviceId")), "name": text(me.get("name")),
            });
            if op == "fCreate" {
                // The adapter draws the id only where the code drew it.
                if title.trim().is_empty() || (input.get("kind") == Some(&json!("recipe")) && !truthy(input.get("recipe"))) {
                    a = Value::Null;
                } else {
                    a["op"] = json!("create");
                    a["groupId"] = st["groupId"].clone();
                    a["id"] = json!(ret_record(st).map(|o| s(&o["id"])).unwrap_or_else(|| "food-unused".into()));
                    // 4115t: read at creation only.
                    a["audience"] = text(input.get("audience"));
                }
            } else {
                a["op"] = json!("update");
                a["id"] = json!(r.pick(st));
            }
            if a.is_null() {
                Value::Null
            } else {
                let d = thrown(r.asking(true, a))?;
                assert_eq!(!d.is_null(), event(FOOD_EVENT), "event");
                d
            }
        }
        "fCook" => {
            let id = r.pick(st);
            let cook = match parsed(&st["cook"]) {
                Some(c) => json!({ "deviceId": text(c.get("deviceId")), "name": text(c.get("name")) }),
                None => Value::Null,
            };
            let d = thrown(r.asking(true, json!({ "op": "cook", "id": id, "cook": cook })))?;
            assert_eq!(!d.is_null(), event(FOOD_EVENT), "event");
            d
        }
        "fEat" => {
            let id = r.pick(st);
            let me = parsed(&st["me"]).unwrap();
            let d = thrown(r.asking(true, json!({ "op": "eat", "id": id, "deviceId": text(me.get("deviceId")), "name": text(me.get("name")), "on": st["on"] })))?;
            assert_eq!(!d.is_null(), event(FOOD_EVENT), "event");
            d
        }
        "fRemove" => {
            let id = r.pick(st);
            let d = thrown(r.asking(true, json!({ "op": "remove", "id": id })))?;
            assert_eq!(!d.is_null(), event(FOOD_EVENT), "event");
            d
        }
        "fReceive" | "fSynced" => {
            let mut a = json!({ "op": "merge", "incoming": st["offer"] });
            if op == "fReceive" {
                a["sender"] = st["sender"].clone();
            }
            let d = thrown(r.asking(true, a))?;
            assert_eq!(d["ok"].as_bool().unwrap(), event(FOOD_EVENT), "event");
            d["ok"].clone()
        }
        "fRefused" => thrown(r.ask(json!({ "q": "refused", "incoming": st["offer"] })))?,
        "fWaits" => thrown(r.asking(false, json!({ "q": "waits", "incoming": st["offer"], "sender": st["sender"] })))?,
        "fGroupRemove" => {
            let d = thrown(r.asking(true, json!({ "op": "removeGroup", "groupId": st["groupId"] })))?;
            let gone: Vec<Value> = serde_json::from_str(d["gone"].as_str().unwrap()).unwrap();
            assert_eq!(!gone.is_empty(), event(FOOD_EVENT), "event");
            r.clear_pending(st["groupId"].as_str().unwrap());
            Value::Null
        }
        "fMove" => {
            let d = thrown(r.asking(true, json!({ "op": "move", "from": st["from"], "to": st["to"] })))?;
            let n = d["n"].as_u64().unwrap();
            assert_eq!(n > 0, event(FOOD_EVENT), "event");
            Value::String(n.to_string())
        }
        other => panic!("no op {other}"),
    };
    Ok(ret)
}

/// What the file records of an answer: the adapter's return as JSON text.
fn ret_text(op: &str, v: Value) -> Value {
    match (op, v) {
        ("raw" | "full" | "identity" | "fGroupRemove", _) => Value::Null,
        (_, Value::Null) => Value::String("null".into()),
        (_, Value::Bool(b)) => Value::String(b.to_string()),
        (_, Value::String(t)) => rec(Some(t)),
        (_, other) => rec(Some(other.to_string())),
    }
}

#[test]
fn every_step_as_the_web_did_it() {
    let v = vectors();
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let ret = match step(&mut r, st) {
                Ok(t) => ret_text(op, t),
                Err(thrown) => thrown,
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            let after = &st["after"];
            for key in KEYS {
                assert_eq!(rec(r.committed(key)), after["store"][key], "{at}: stored {key}");
                let seen = r.seen(key);
                let shelf = if seen != r.committed(key) { rec(seen) } else { Value::Null };
                assert_eq!(shelf, after["shelf"].get(key).cloned().unwrap_or(Value::Null), "{at}: shelf {key}");
            }
        }
    }
}

/// A shape the part does not know is refused, never guessed at.
#[test]
fn unknown_shapes_are_refused() {
    let r = rig();
    for q in [
        json!({ "food": { "q": "load" } }),
        json!({ "food": { "q": "nope" } }),
        json!({ "food": { "q": "list", "extra": 1 } }),
        json!({ "food": { "q": "waits", "incoming": null } }),
        json!({ "food": { "q": "refused", "incoming": {} } }),
    ] {
        assert!(r.m.query(Card::Circle, q.clone()).is_err(), "{q}");
    }
    let mut r = rig();
    for a in [
        json!({ "food": { "op": "merge", "incoming": 5 } }),
        json!({ "food": { "op": "create", "groupId": "g1", "id": "x" } }),
        json!({ "food": { "op": "create", "groupId": "g1", "id": "x", "title": "t", "iCook": 1 } }),
        json!({ "food": { "op": "cook", "id": "x", "cook": { "deviceId": null, "x": 1 } } }),
        json!({ "food": { "op": "eat", "id": "x", "on": "yes" } }),
        json!({ "food": { "op": "merge", "incoming": null, "answers": [] } }),
    ] {
        assert!(r.m.act(Card::Circle, a.clone()).is_err(), "{a}");
    }
    assert_eq!(r.committed("aregoland_food_offers"), None);
}
