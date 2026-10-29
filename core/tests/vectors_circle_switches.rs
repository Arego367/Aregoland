//! The Kreis area switches, against the web app's vectors
//! (circle-switches.json; writer `scripts/native-shared/vectors/circle-switches.ts`,
//! written before the web ran them on the core): card 11's part
//! `areaSwitches` replays every step through the JSON face as the adapters
//! (`group-areas.ts`, `group-area-gate.ts`) call it, and gives the same
//! answers, stores the same bytes, fires the same change events and sends the
//! same notes to my other devices.
//!
//! The rig plays the adapters' part: the answers the core asks for (`{need}`:
//! account proof = the same id or both my own devices, `Date.parse` = V8's
//! answers for the stamps in the file) and the store with the web's shelf of
//! refused writes.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::crypto;
use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-switches.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const KEYS: [&str; 5] = [
    "aregoland_group_area_config",
    "aregoland_group_area_hidden",
    "aregoland_group_area_order",
    "aregoland_group_areas_pending_me1:a1",
    "aregoland_group_areas_pending_me1:b1",
];
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;
const EVENT: &str = "aregoland-group-areas-changed";

/// What V8's `Date.parse` gives for the stamps in the file that are not in
/// the `toISOString` form (measured with node; `None` = NaN).
fn v8_date_parse(s: &str) -> Option<f64> {
    match s {
        "Wed, 21 Oct 2026 11:30:00 GMT" => return Some(1_792_582_200_000.0),
        "2026-10-21T11:00:00.000z" => return Some(1_792_580_400_000.0),
        "z" => return None,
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
        let mut out = self.inner.members(family)?;
        for (k, _) in self.shelf.lock().unwrap().iter() {
            if k.starts_with(family.prefix()) && !out.iter().any(|o| o.name() == k) {
                out.push(LocalKey::known(k).unwrap());
            }
        }
        Ok(out)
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
        Err(CoreError::Refused("people-type-error" | "cooking-type-error")) => Err(json!({ "throws": "TypeError" })),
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

    // The web's answers (see the file header).
    fn answer(&self, need: &Value) -> Value {
        let args: Vec<Option<Value>> = need["args"].as_array().unwrap().iter().map(parsed).collect();
        match need["fn"].as_str().unwrap() {
            "dateParse" => match v8_date_parse(args[0].as_ref().unwrap().as_str().unwrap()) {
                Some(ms) => json!(ms),
                None => Value::Null,
            },
            "accountProven" => {
                let id = |v: &Option<Value>| v.as_ref().and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
                let (Some(a), Some(b)) = (id(&args[0]), id(&args[1])) else { return Value::Bool(false) };
                Value::Bool(a == b || (self.own.contains(&a) && self.own.contains(&b)))
            }
            other => panic!("no rule {other}"),
        }
    }
    /// A question or an action asked again until every answer is there.
    fn asking(&mut self, act: bool, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        loop {
            body["answers"] = Value::Object(answers.clone());
            let msg = json!({ "areaSwitches": body.clone() });
            let d = if act { self.m.act(Card::Circle, msg)? } else { self.m.query(Card::Circle, msg)? };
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
        self.m.query(Card::Circle, json!({ "areaSwitches": q }))
    }
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Circle, json!({ "areaSwitches": a }))
    }
    /// The ids the pot's `readState` gives (`snapshotPots`).
    fn pot(&self) -> Value {
        let state = self.ask(json!({ "q": "state" })).unwrap();
        let items: Vec<Value> = state.as_array().unwrap().iter().map(|t| serde_json::from_str(t.as_str().unwrap()).unwrap()).collect();
        // `idOf(null)` throws, and a pot that cannot read counts as empty.
        if items.iter().any(Value::is_null) {
            return json!([]);
        }
        let mut ids: Vec<String> = items.iter().filter_map(|c| c.get("groupId").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string)).collect();
        ids.sort();
        json!(ids)
    }
}

/// What a step answers, the change event it fires and the notes to my devices.
struct Out {
    ret: Value,
    notify: bool,
    sync: Vec<String>,
}

fn out(ret: Value) -> Out {
    Out { ret, notify: false, sync: Vec::new() }
}

/// The sync engine skips an empty id.
fn upsert(id: &str) -> Vec<String> {
    if id.is_empty() { Vec::new() } else { vec![format!("upsert:{id}")] }
}

fn step(r: &mut Rig, st: &Value) -> Result<Out, Value> {
    let op = st["op"].as_str().unwrap();
    let id = || st["id"].clone();
    Ok(match op {
        "raw" => {
            let key = r.key(st["key"].as_str().unwrap());
            match st["value"].as_str() {
                Some(t) => r.store.inner.put(&key, t.as_bytes()).unwrap(),
                None => r.store.inner.remove(&key).unwrap(),
            }
            out(Value::Null)
        }
        "full" => {
            let on = st["on"].as_bool().unwrap();
            r.store.full.store(on, Ordering::SeqCst);
            if !on {
                r.store.shelf.lock().unwrap().clear();
            }
            out(Value::Null)
        }
        "big" => {
            let _ = r.store.put(&r.key("aregoland_group_area_order"), "x".repeat(st["bytes"].as_u64().unwrap() as usize).as_bytes());
            out(Value::Null)
        }
        "identity" => {
            r.own = std::iter::once(s(&st["deviceId"])).chain(st["linked"].as_array().unwrap().iter().map(s)).collect();
            out(Value::Null)
        }
        "config" => out(thrown(r.ask(json!({ "q": "config", "id": id() })))?),
        "enabled" | "hidden" | "order" => out(thrown(r.ask(json!({ "q": op, "id": id() })))?),
        "isEnabled" => {
            let list = thrown(r.ask(json!({ "q": "enabled", "id": id() })))?;
            out(json!(list.as_array().unwrap().contains(&st["area"])))
        }
        "isDefault" => out(thrown(r.ask(json!({ "q": "isDefault", "id": id() })))?),
        "visible" => out(thrown(r.ask(json!({ "q": "visible", "id": id(), "activity": st["activity"] })))?),
        "set" | "setAll" => {
            let mut a = json!({ "op": op, "id": id(), "setBy": st["setBy"] });
            if op == "set" {
                a["area"] = st["area"].clone();
                a["on"] = st["on"].clone();
            } else {
                a["areas"] = st["areas"].clone();
            }
            let d = thrown(r.act(a))?;
            let taken = !d.is_null();
            Out { ret: d, notify: taken, sync: if taken { upsert(st["id"].as_str().unwrap()) } else { Vec::new() } }
        }
        "apply" => {
            let d = thrown(r.asking(true, json!({ "op": "apply", "incoming": st["incoming"], "sender": st.get("sender").cloned().unwrap_or(Value::Null) })))?;
            Out { notify: d == json!(true), ret: d, sync: Vec::new() }
        }
        "may" => out(thrown(r.asking(false, json!({ "q": "mayChange", "id": id(), "sender": st["sender"] })))?),
        "wire" => {
            let d = thrown(r.asking(true, json!({ "op": "fromWire", "id": id(), "wire": st["wire"], "sender": st["sender"] })))?;
            Out { notify: d == json!(true), ret: d, sync: Vec::new() }
        }
        "hide" => {
            let d = thrown(r.act(json!({ "op": "hide", "id": id(), "area": st["area"], "hidden": st["hidden"] })))?;
            Out { ret: Value::Null, notify: d == json!(true), sync: Vec::new() }
        }
        "setOrder" => {
            let d = thrown(r.act(json!({ "op": "setOrder", "id": id(), "order": st["order"] })))?;
            Out { ret: Value::Null, notify: d == json!(true), sync: Vec::new() }
        }
        "resetOrder" => {
            let d = thrown(r.act(json!({ "op": "resetOrder", "id": id() })))?;
            Out { ret: Value::Null, notify: d == json!(true), sync: Vec::new() }
        }
        "remove" => {
            let d = thrown(r.act(json!({ "op": "remove", "id": id() })))?;
            let sync = if d["syncRemove"] == json!(true) { vec![format!("remove:{}", s(&st["id"]))] } else { Vec::new() };
            if d.get("throws").is_some() {
                return Err(json!({ "throws": "TypeError" }));
            }
            Out { ret: Value::Null, notify: d["notify"] == json!(true), sync }
        }
        "move" => {
            let d = thrown(r.act(json!({ "op": "move", "from": st["from"], "to": st["to"] })))?;
            let sync = if d.get("moved").is_some() { vec![format!("remove:{}", s(&st["from"])), format!("upsert:{}", s(&st["to"]))] } else { Vec::new() };
            Out { notify: d["n"].as_u64().unwrap() > 0, ret: d["n"].clone(), sync }
        }
        "addPending" => out(thrown(r.act(json!({ "op": "addPending", "room": st["room"], "config": st["config"] })))?),
        "removePending" => {
            thrown(r.act(json!({ "op": "removePending", "room": st["room"], "id": id(), "updatedAt": st["updatedAt"] })))?;
            out(Value::Null)
        }
        "pending" => out(thrown(r.ask(json!({ "q": "pending", "room": st["room"] })))?),
        "rooms" => {
            let mut rooms: Vec<String> = thrown(r.ask(json!({ "q": "rooms" })))?.as_array().unwrap().iter().map(s).collect();
            rooms.sort();
            out(json!(rooms))
        }
        other => panic!("no op {other}"),
    })
}

fn ret_text(op: &str, v: Value) -> Value {
    match (op, v) {
        ("raw" | "full" | "big" | "identity" | "hide" | "setOrder" | "resetOrder" | "remove" | "removePending", _) => Value::Null,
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
            let (ret, notify, sync) = match step(&mut r, st) {
                Ok(o) => (ret_text(op, o.ret), o.notify, o.sync),
                // The web threw — after the records were written and told, for a removal.
                Err(thrown) => (thrown, !st["events"].as_array().unwrap().is_empty(), st["sync"].as_array().unwrap().iter().map(s).collect()),
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            assert_eq!(notify, st["events"].as_array().unwrap().iter().any(|e| e == EVENT), "{at}: change event");
            assert_eq!(json!(sync), st["sync"], "{at}: notes to my devices");
            let after = &st["after"];
            for key in KEYS {
                assert_eq!(rec(r.committed(key)), after["store"][key], "{at}: stored {key}");
                let seen = r.seen(key);
                let shelf = if seen != r.committed(key) { rec(seen) } else { Value::Null };
                assert_eq!(shelf, after["shelf"].get(key).cloned().unwrap_or(Value::Null), "{at}: shelf {key}");
            }
            assert_eq!(r.pot(), after["pot"], "{at}: the pot's state");
        }
    }
}

/// A shape the part does not know is refused, never guessed at.
#[test]
fn unknown_shapes_are_refused() {
    let r = rig();
    for q in [
        json!({ "areaSwitches": { "q": "config" } }),
        json!({ "areaSwitches": { "q": "nope" } }),
        json!({ "areaSwitches": { "q": "enabled", "id": "g", "extra": 1 } }),
        json!({ "areaSwitches": { "q": "mayChange", "id": 5, "sender": "a" } }),
        json!({ "areaSwitches": { "q": "visible", "id": "g", "activity": "{" } }),
    ] {
        assert!(r.m.query(Card::Circle, q.clone()).is_err(), "{q}");
    }
    let mut r = rig();
    for a in [
        json!({ "areaSwitches": { "op": "set", "id": "g", "area": "events", "on": "yes", "setBy": "me" } }),
        json!({ "areaSwitches": { "op": "setAll", "id": "g", "areas": [5], "setBy": "me" } }),
        json!({ "areaSwitches": { "op": "apply", "incoming": "{" } }),
        json!({ "areaSwitches": { "op": "apply", "incoming": null, "answers": [] } }),
        json!({ "areaSwitches": { "op": "remove", "id": "g", "applying": 1 } }),
        json!({ "areaSwitches": { "op": "addPending", "room": "r", "config": {} } }),
    ] {
        assert!(r.m.act(Card::Circle, a.clone()).is_err(), "{a}");
    }
    assert_eq!(r.committed("aregoland_group_area_config"), None);
}
