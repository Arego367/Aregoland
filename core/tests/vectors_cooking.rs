//! Kochen, against the web app's vectors (cooking.json, 3642aa; writer
//! `scripts/native-shared/vectors/cooking.ts`, written before the web ran
//! them on the core): card 14 replays every step through the JSON face as the
//! web's adapters call it, and gives the same answers and stores the same
//! bytes.
//!
//! The rig plays the adapters' part: the ids the web drew, the other cards'
//! answers the core asks for (`{need}`: account proof = my own devices,
//! area stamps = ISO time within five minutes of the clock), the names the
//! labels give, and the time-block store, which is Alltag's (card 5): after
//! every step its key is set to what the web stored.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::jsv::jv::Jv;
use aregoland_core::crypto;
use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cooking.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const KEYS: [&str; 4] = ["aregoland_recipes", "aregoland_meal_plan", "aregoland_cooking_settings", "aregoland_meal_suggestions"];
const BLOCKS: &str = "aregoland_calendar_time_blocks";
/// `local-store.ts`: what the shelf of refused writes takes.
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;

/// The browser's store with the web's shelf: while `full`, a write is refused
/// and kept on the shelf if it fits (`readLocal` then gives it back).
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
        // retryShelf: a write that went in proves there is room again.
        for (k, v) in shelf.drain(..) {
            self.inner.put(&LocalKey::known(&k).unwrap(), v.as_bytes())?;
        }
        Ok(())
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
    store: Arc<Browser>,
    now: Arc<AtomicI64>,
    /// `loadIdentity().deviceId` and `loadOwnLinkedDeviceIds()`.
    own: Vec<String>,
    /// The web's `Date.parse` answers (`dateParse` of the vector file).
    parse: Map<String, Value>,
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let now = Arc::new(AtomicI64::new(0));
    let clock_now = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || clock_now.load(Ordering::SeqCst)) };
    let parse = vectors()["dateParse"].as_object().cloned().unwrap_or_default();
    Rig { m: AppModel::new(cx), store, now, own: Vec::new(), parse }
}

/// What the adapter makes of a refusal: the TypeError JavaScript threw.
fn thrown(r: Result<Value, CoreError>) -> Result<Value, Value> {
    match r {
        Ok(v) => Ok(v),
        Err(CoreError::Refused("cooking-type-error")) => Err(json!({ "throws": "TypeError" })),
        Err(e) => panic!("{e}"),
    }
}

/// The text the vector file records: long ones as length and SHA-256.
fn rec(text: Option<String>) -> Value {
    match text {
        None => Value::Null,
        Some(t) if units(&t) > 10_000 => json!({ "length": units(&t), "sha256": crypto::hex(&crypto::sha256(&[t.as_bytes()])) }),
        Some(t) => Value::String(t),
    }
}

/// `JSON.stringify(v)` of what an adapter returns, as the file records it.
fn ret_text(t: Value) -> Value {
    match t {
        Value::String(s) => rec(Some(s)),
        Value::Null => Value::Null,
        other => rec(Some(other.to_string())),
    }
}

fn s(v: &Value) -> String {
    v.as_str().unwrap().to_string()
}

/// `JSON.stringify(x)` of a value from the file, as text (absent: `undefined`).
fn text_of(v: &Value) -> Value {
    if v.is_null() { Value::Null } else { Value::String(v.to_string()) }
}

/// A caller's object as the adapter hands it over: `Object.keys(o)` with
/// each value as JSON text (`null` = `undefined`). The step's object is its
/// JSON text with `undefFront` / `undefBack` members and a `photo` of
/// `photoChars` units.
fn entries(text: &str, st: &Value) -> Value {
    let base = Jv::parse(text).unwrap();
    let names = |k: &str| st[k].as_array().map(|a| a.iter().map(s).collect::<Vec<_>>()).unwrap_or_default();
    let mut o: aregoland_core::js::JsObject<Option<Jv>> = aregoland_core::js::JsObject::new();
    let (front, back) = (names("undefFront"), names("undefBack"));
    if !front.is_empty() || !back.is_empty() {
        for k in &front {
            o.set(k, None);
        }
    }
    for (k, v) in base.spread().iter() {
        o.set(k, Some(v.clone()));
    }
    for k in &back {
        o.set(k, None);
    }
    if let Some(n) = st["photoChars"].as_u64() {
        o.set("photo", Some(Jv::s(&"x".repeat(n as usize))));
    }
    Value::Array(o.iter().map(|(k, v)| json!([k, v.as_ref().map(Jv::text)])).collect())
}

impl Rig {
    fn ask(&self, part: &str, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Cooking, json!({ part: q }))
    }
    fn act(&mut self, part: &str, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Cooking, json!({ part: a }))
    }
    fn committed(&self, key: &str) -> Option<String> {
        self.store.get_committed(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn seen(&self, key: &str) -> Option<String> {
        self.store.get(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn list(&self, part: &str) -> Vec<Value> {
        serde_json::from_str(self.ask(part, json!({ "q": "list" })).unwrap().as_str().unwrap()).unwrap()
    }
    /// The id a step names: `at` (index into the stored list) or `id`.
    fn pick(&self, part: &str, st: &Value) -> Value {
        match st["at"].as_u64() {
            Some(i) => self.list(part).get(i as usize).and_then(|r| r.get("id")).map(|id| Value::String(id.to_string())).unwrap_or(Value::Null),
            None => text_of(&st["id"]),
        }
    }

    // The other cards' answers the adapter gives (see the file header).
    fn answer(&self, need: &Value) -> Value {
        let args = need["args"].as_array().unwrap();
        match need["fn"].as_str().unwrap() {
            // What the web's `Date.parse` made of a text in another form (the writer kept every answer).
            "dateParse" => {
                let text: String = serde_json::from_str(args[0].as_str().unwrap()).unwrap();
                self.parse.get(&text).cloned().unwrap_or_else(|| panic!("the web never parsed {text:?}"))
            }
            "accountProven" => Value::Bool(args.iter().all(|a| {
                let id = a.as_str().and_then(|t| serde_json::from_str::<Value>(t).ok());
                id.as_ref().and_then(Value::as_str).is_some_and(|id| self.own.iter().any(|o| o == id))
            })),
            other => panic!("no rule {other}"),
        }
    }
    /// An action asked again until the web answered every rule it needs.
    fn act_asking(&mut self, part: &str, mut a: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        loop {
            a["answers"] = Value::Object(answers.clone());
            let d = self.act(part, a.clone())?;
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        answers.insert(s(&n["key"]), self.answer(n));
                    }
                }
                None => return Ok(d),
            }
        }
    }
}

fn names_of(settings: &Value, need: &[Value]) -> Map<String, Value> {
    let mut out = Map::new();
    for i in need {
        let m = &settings["meals"][i.as_u64().unwrap() as usize];
        // The writer's `nameOf`: `m.name ?? \`factory:${m.factory}\``.
        let name = match &m["name"] {
            Value::Null => {
                let f = match &m["factory"] {
                    Value::Null if m.get("factory").is_none() => "undefined".to_string(),
                    Value::String(f) => f.clone(),
                    other => other.to_string(),
                };
                Value::String(format!("factory:{f}"))
            }
            other => other.clone(),
        };
        out.insert(i.to_string(), Value::String(name.to_string()));
    }
    out
}

fn step(r: &mut Rig, st: &Value) -> Result<Value, Value> {
    let op = st["op"].as_str().unwrap();
    let wrote = |d: &Value| d["wrote"].as_bool().unwrap();
    let event = |name: &str| st["events"].as_array().unwrap().iter().any(|e| e == name);
    let recipes_event = "aregoland-recipes-changed";
    let plan_event = "aregoland-meal-plan-changed";
    let ret = match op {
        "raw" => {
            let key = LocalKey::known(st["key"].as_str().unwrap()).unwrap();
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
                r.store.shelf.lock().unwrap().clear(); // resetLocalWriteState
            }
            Value::Null
        }
        "identity" => {
            r.own = std::iter::once(s(&st["deviceId"])).chain(st["linked"].as_array().unwrap().iter().map(s)).collect();
            Value::Null
        }
        // ── recipes / meal plan ──
        "rLoad" | "mLoad" => {
            let part = if op == "rLoad" { "recipes" } else { "mealPlan" };
            r.ask(part, json!({ "q": "list" })).unwrap()
        }
        "rSave" | "mSave" => {
            let part = if op == "rSave" { "recipes" } else { "mealPlan" };
            let d = r.act(part, json!({ "op": "save", "list": st["list"] })).unwrap();
            assert_eq!(wrote(&d), event(if op == "rSave" { recipes_event } else { plan_event }));
            d["ok"].clone()
        }
        "rGet" => {
            let id = r.pick("recipes", st);
            thrown(r.ask("recipes", json!({ "q": "get", "id": id })))?
        }
        "rByName" => {
            let list = match st["recipes"].as_str().unwrap() {
                "stored" => r.ask("recipes", json!({ "q": "list" })).unwrap(),
                t => Value::String(t.to_string()),
            };
            let i = thrown(r.ask("recipes", json!({ "q": "byName", "recipes": list, "name": text_of(&st["name"]) })))?;
            match i.as_i64().unwrap() {
                -1 => Value::Null,
                i => json!({ "index": i }),
            }
        }
        "rAdd" | "mAdd" => {
            let (part, ev) = if op == "rAdd" { ("recipes", recipes_event) } else { ("mealPlan", plan_event) };
            let id = st["ids"][0].clone();
            let d = r.act(part, json!({ "op": "add", "entries": entries(st["input"].as_str().unwrap(), st), "id": id })).unwrap();
            assert_eq!(wrote(&d), event(ev));
            d["record"].clone()
        }
        "rUpdate" | "mUpdate" => {
            let (part, ev) = if op == "rUpdate" { ("recipes", recipes_event) } else { ("mealPlan", plan_event) };
            let id = r.pick(part, st);
            let d = thrown(r.act(part, json!({ "op": "update", "id": id, "entries": entries(st["patch"].as_str().unwrap(), st) })))?;
            assert_eq!(wrote(&d), event(ev));
            d["record"].clone()
        }
        "rRemove" | "mRemove" => {
            let (part, ev) = if op == "rRemove" { ("recipes", recipes_event) } else { ("mealPlan", plan_event) };
            let id = r.pick(part, st);
            let d = thrown(r.act(part, json!({ "op": "remove", "id": id })))?;
            assert_eq!(wrote(&d), event(ev));
            d["ok"].clone()
        }
        "mDay" => thrown(r.ask("mealPlan", json!({ "q": "day", "day": text_of(&st["day"]) })))?,
        "mName" => {
            let i = thrown(r.ask("mealPlan", json!({ "q": "displayIndex", "meal": st["meal"], "recipes": st["recipes"] })))?;
            let recipes: Value = serde_json::from_str(st["recipes"].as_str().unwrap()).unwrap();
            let meal: Value = serde_json::from_str(st["meal"].as_str().unwrap()).unwrap();
            let name = match i.as_i64().unwrap() {
                -1 => meal.get("title").cloned(),
                i => recipes[i as usize].get("name").cloned(),
            };
            name.map(|n| Value::String(n.to_string())).unwrap_or(Value::Null)
        }
        // ── settings ──
        "sLoad" => thrown(r.ask("settings", json!({ "q": "load" })))?,
        "sUpdate" | "sReplace" => {
            let current = thrown(r.ask("settings", json!({ "q": "load" })))?;
            let value = if op == "sUpdate" {
                // `(s) => ({ ...s, ...patch })`
                let mut o = match Jv::parse(current.as_str().unwrap()).unwrap() {
                    Jv::Obj(o) => o,
                    _ => unreachable!(),
                };
                for (k, v) in Jv::parse(st["patch"].as_str().unwrap()).unwrap().spread().iter() {
                    o.set(k, v.clone());
                }
                Jv::Obj(o).text()
            } else {
                s(&st["value"])
            };
            let d = r.act("settings", json!({ "op": "save", "value": value })).unwrap();
            assert!(event("aregoland-cooking-settings-changed"));
            d["ok"].clone()
        }
        "sDefault" => thrown(r.ask("settings", json!({ "q": "defaults", "recipes": st["recipes"] })))?,
        "sNormalize" => thrown(r.ask("settings", json!({ "q": "normalize", "raw": st["raw"], "recipes": st["recipes"] })))?,
        // ── shared meals ──
        "gList" => r.ask("suggestions", json!({ "q": "list" })).unwrap(),
        "gOpen" => thrown(r.ask("suggestions", json!({ "q": "open" })))?,
        "gReceive" | "gSynced" => {
            let a = if op == "gReceive" {
                json!({ "op": "received", "incoming": st["incoming"], "sender": text_of(&st["sender"]) })
            } else {
                json!({ "op": "synced", "incoming": st["incoming"] })
            };
            let d = thrown(r.act_asking("suggestions", a))?;
            assert_eq!(d["event"].as_bool().unwrap(), event("aregoland-meal-suggestions-changed"), "event");
            d["ok"].clone()
        }
        "gDecide" => {
            let id = text_of(&st["id"]);
            let found = thrown(r.ask("suggestions", json!({ "q": "get", "id": id })))?;
            if found.is_null() {
                Value::Bool(false)
            } else {
                // A taken one: the web persists the plan into Alltag's blocks.
                let d = thrown(r.act("suggestions", json!({ "op": "decide", "id": id, "decision": text_of(&st["decision"]) })))?;
                assert_eq!(d["ok"].as_bool().unwrap(), event("aregoland-meal-suggestions-changed"), "event");
                d["ok"].clone()
            }
        }
        "gPlan" => thrown(r.ask("suggestions", json!({ "q": "plan", "current": st["current"], "suggestion": st["suggestion"] })))?,
        // ── meal blocks ──
        "bPlan" => {
            let settings: Value = serde_json::from_str(st["settings"].as_str().unwrap()).unwrap();
            let mut names = Map::new();
            loop {
                let d = thrown(r.ask("blocks", json!({ "q": "plan", "current": st["current"], "settings": st["settings"], "names": names })))?;
                match d.get("need") {
                    Some(need) => names.extend(names_of(&settings, need.as_array().unwrap())),
                    None => break d["plan"].clone(),
                }
            }
        }
        // `syncMealTimeBlocks` reads and stores Alltag's blocks (card 5);
        // only the key is followed (below).
        "bSync" => Value::Null,
        other => panic!("no op {other}"),
    };
    Ok(ret)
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
                Ok(t) => ret_text(t),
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
            // Alltag's blocks: as the web stored them.
            let blocks = LocalKey::known(BLOCKS).unwrap();
            match after["store"][BLOCKS].as_str() {
                Some(t) => r.store.inner.put(&blocks, t.as_bytes()).unwrap(),
                None => r.store.inner.remove(&blocks).unwrap(),
            }
        }
    }
}

#[test]
fn the_rules_and_tables() {
    let v = vectors();
    let r = rig();
    r.now.store(v["scenarios"][0]["steps"][0]["now"].as_i64().unwrap(), Ordering::SeqCst);
    for c in v["clean"].as_array().unwrap() {
        assert_eq!(r.ask("suggestions", json!({ "q": "clean", "meals": c["input"] })).unwrap(), c["meals"], "clean {}", c["input"]);
    }
    for c in v["build"].as_array().unwrap() {
        let me: Value = serde_json::from_str(c["me"].as_str().unwrap()).unwrap();
        let made: Option<Value> = c["made"].as_str().map(|t| serde_json::from_str::<Value>(t).unwrap()).filter(|m| !m.is_null());
        // The adapter draws `rid()` only for a suggestion that has meals; the file holds it.
        let id = made.as_ref().map(|m| s(&m["id"])).unwrap_or_else(|| "unused".into());
        let got = r
            .ask("suggestions", json!({ "q": "build", "meals": c["meals"], "id": id, "deviceId": me.get("deviceId").map(|x| x.to_string()), "name": me.get("name").map(|x| x.to_string()) }))
            .unwrap();
        // `null` (no meal with a time) is `JSON.stringify(null)`.
        let got = if got.is_null() { json!("null") } else { ret_text(got) };
        assert_eq!(got, c["made"], "build {}", c["meals"]);
    }
    assert_eq!(r.ask("settings", json!({ "q": "defaults" })).unwrap(), v["defaults"]);
}

/// A shape the card does not know is refused, never guessed at.
#[test]
fn unknown_shapes_are_refused() {
    let mut r = rig();
    assert!(r.ask("recipes", json!({ "q": "list", "extra": 1 })).is_err());
    assert!(r.ask("recipes", json!({ "q": "day", "day": "\"x\"" })).is_err());
    assert!(r.act("recipes", json!({ "op": "add", "entries": [["name", "kaputt"]], "id": "a" })).is_err());
    assert!(r.act("recipes", json!({ "op": "add", "entries": [], "id": "a", "also": true })).is_err());
    assert!(r.act("settings", json!({ "op": "save", "value": "{" })).is_err());
    assert!(r.act("suggestions", json!({ "op": "synced", "incoming": "{}", "sender": "\"x\"" })).is_err());
    assert!(r.m.act(Card::Cooking, json!({ "pantry": { "op": "x" } })).is_err());
    assert_eq!(r.committed("aregoland_recipes"), None);
    let _ = BTreeMap::<u8, u8>::new();
}
