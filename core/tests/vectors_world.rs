//! The world's own data and the age ceiling of its content, against the web
//! app's vectors (world.json, 3642t; writer
//! `scripts/native-shared/vectors/world.ts`, written before the web ran them
//! on the core): card 7 replays every step through the JSON face exactly as
//! the web's adapters (`world-storage.ts`, `world-content-source.ts`) call
//! it, and gives the same answers and stores the same bytes.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/world.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const UNDEF: &str = "\u{0}undef";
const WORLD_EVENTS: &[&str] = &[
    "aregoland-world-filters-changed",
    "aregoland-world-lists-changed",
    "aregoland-world-seen-changed",
    "aregoland-world-settings-changed",
];

/// The browser's store with the web's shelf: while `full`, a write is
/// refused and kept on the shelf, which reads see (`readLocal`) and the
/// committed store does not; a stored write takes its key off the shelf;
/// switching `full` off clears it (`resetLocalWriteState`).
#[derive(Default)]
struct Browser {
    inner: MemoryStore,
    full: AtomicBool,
    shelf: Mutex<HashMap<String, Vec<u8>>>,
}

impl Store for Browser {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some(v) = self.shelf.lock().unwrap().get(key.name()) {
            return Ok(Some(v.clone()));
        }
        self.inner.get(key)
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            self.shelf.lock().unwrap().insert(key.name().to_string(), value.to_vec());
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.shelf.lock().unwrap().remove(key.name());
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.lock().unwrap().remove(key.name());
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<Browser>,
    clock: Arc<AtomicI64>,
    legacy: serde_json::Map<String, Value>,
}

/// Card 0's palette as the adapter hands it in (`palette-color.ts`): the tone
/// of an old gradient string — the `from-<name>-` part, or a bare colour
/// name; this test's stand-in for `toPaletteTone` covers the vectors' strings.
fn tone_for(g: &str) -> &'static str {
    let names: &[(&str, &str)] = &[
        ("amber", "amber"), ("yellow", "amber"), ("orange", "amber"), ("green", "green"), ("emerald", "green"), ("lime", "green"),
        ("teal", "teal"), ("cyan", "cyan"), ("sky", "cyan"), ("blue", "blue"), ("indigo", "indigo"), ("violet", "violet"),
        ("purple", "violet"), ("fuchsia", "violet"), ("pink", "pink"), ("rose", "pink"), ("red", "pink"),
    ];
    let pick = |n: &str| names.iter().find(|(k, _)| *k == n).map(|(_, t)| *t);
    if let Some(i) = g.find("from-") {
        let rest = &g[i + 5..];
        let name: String = rest.chars().take_while(|c| c.is_ascii_lowercase()).collect();
        let digit = rest[name.len()..].starts_with('-') && rest[name.len() + 1..].starts_with(|c: char| c.is_ascii_digit());
        return if digit { pick(&name).unwrap_or("blue") } else { "blue" };
    }
    pick(g.trim()).expect("a hex colour is not among the vectors' gradients")
}

const TONES: &[&str] = &["amber", "green", "teal", "cyan", "blue", "indigo", "violet", "pink"];

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let clock = Arc::new(AtomicI64::new(0));
    let c = clock.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || c.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, clock, legacy: serde_json::Map::new() }
}

/// A caller-built record of the vectors: text without its `undefined`
/// members, and every member name in the caller's order.
fn record(text: &str) -> (String, Option<Vec<String>>) {
    match Jv::parse(text).unwrap() {
        Jv::Obj(o) => {
            let keys: Vec<String> = o.keys().map(str::to_string).collect();
            let mut kept = Jv::obj();
            for (k, v) in o.iter() {
                if !v.is_str(UNDEF) {
                    kept.set(k, v.clone());
                }
            }
            (Jv::Obj(kept).text(), Some(keys))
        }
        other => (other.text(), None),
    }
}

impl Rig {
    /// A store action the way the adapter runs it: when the core asks for
    /// tones, fill them in and ask again.
    fn store(&mut self, mut a: Value) -> Result<Value, CoreError> {
        loop {
            a["palette"] = json!({ "tones": TONES, "fallback": "blue", "legacy": self.legacy });
            let done = self.m.act(Card::World, json!({ "store": a.clone() }))?;
            match done.get("needTones") {
                Some(Value::Array(need)) => {
                    assert!(!need.is_empty());
                    for g in need {
                        let g = g.as_str().unwrap();
                        self.legacy.insert(g.to_string(), json!(tone_for(g)));
                    }
                }
                _ => return Ok(done),
            }
        }
    }
    fn with_record(&mut self, op: &str, member: &str, text: &str, extra: Value) -> Result<Value, CoreError> {
        let (t, keys) = record(text);
        let mut a = json!({ "op": op });
        a[member] = json!(t);
        if let Some(k) = keys {
            a["keys"] = json!(k);
        }
        if let Value::Object(e) = extra {
            for (k, v) in e {
                a[k] = v;
            }
        }
        self.store(a)
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::World, q.clone()).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn seen(&self) -> Value {
        self.ask(json!({ "store": { "q": "seen" } }))
    }
    fn settings(&self) -> Value {
        self.ask(json!({ "store": { "q": "settings" } }))
    }
    fn committed(&self, name: &str) -> Value {
        let key = LocalKey::known(name).unwrap();
        self.store.inner.get(&key).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
}

/// The adapter's answer of an action: `{throws: "TypeError"}` where the web threw.
fn ret(r: Result<Value, CoreError>, events: &mut Vec<String>) -> Value {
    match r {
        Ok(done) => {
            events.extend(done["events"].as_array().unwrap().iter().map(|e| e.as_str().unwrap().to_string()));
            done["ret"].clone()
        }
        Err(CoreError::Refused("world-record-null" | "world-record-shape")) => json!({ "throws": "TypeError" }),
        Err(e) => panic!("{e}"),
    }
}

#[test]
fn every_store_step_as_the_web_did_it() {
    let v = vectors();
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            r.clock.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let rec_text = || st["record"].as_str().unwrap().to_string();
            let deleted = || st.get("deletedAtMs").filter(|d| !d.is_null()).map(|d| json!({ "deletedAtMs": d })).unwrap_or(json!({}));
            let mut events: Vec<String> = Vec::new();
            let got = match op {
                "filters" | "lists" | "forLater" | "seed" => ret(r.store(json!({ "op": op })), &mut events),
                "settings" => r.settings(),
                "seenIds" => {
                    let list: Vec<Value> = serde_json::from_str(r.seen().as_str().unwrap()).unwrap();
                    let mut ids: Vec<Value> = Vec::new();
                    for s in list {
                        if !ids.contains(&s["itemId"]) {
                            ids.push(s["itemId"].clone());
                        }
                    }
                    Value::Array(ids)
                }
                "isSeen" => {
                    let list: Vec<Value> = serde_json::from_str(r.seen().as_str().unwrap()).unwrap();
                    json!(list.iter().any(|s| s["itemId"] == st["id"]))
                }
                "saveFilterIn" | "saveListIn" | "saveSeenIn" | "saveSettingsIn" | "saveFilter" | "saveList" => ret(r.with_record(op, "record", &rec_text(), json!({})), &mut events),
                "saveSettings" => ret(r.with_record("saveSettings", "patch", st["patch"].as_str().unwrap(), json!({})), &mut events),
                "removeFilterIn" | "removeListIn" | "removeSeenIn" => {
                    let mut a = json!({ "op": op, "id": st["id"] });
                    if let Value::Object(d) = deleted() {
                        for (k, x) in d {
                            a[k] = x;
                        }
                    }
                    ret(r.store(a), &mut events)
                }
                "removeFilter" => {
                    ret(r.store(json!({ "op": "removeFilterIn", "id": st["id"] })), &mut events);
                    Value::Null
                }
                "removeList" => {
                    ret(r.store(json!({ "op": "removeListIn", "id": st["id"] })), &mut events);
                    Value::Null
                }
                "unmarkSeen" => ret(r.store(json!({ "op": "removeSeenIn", "id": st["id"] })), &mut events),
                "addItem" | "removeItem" => ret(r.store(json!({ "op": op, "listId": st["listId"], "itemId": st["itemId"] })), &mut events),
                "markSeen" => ret(r.store(json!({ "op": "markSeen", "itemId": st["id"] })), &mut events),
                "normalizeFilter" | "normalizeList" => {
                    let (t, keys) = record(&rec_text());
                    let mut q = json!({ "q": op, "record": t });
                    if let Some(k) = keys {
                        q["keys"] = json!(k);
                    }
                    r.ask(json!({ "store": q }))
                }
                "build" => r.ask(json!({ "store": { "q": "defaults" } })),
                "full" => {
                    let on = st["on"].as_bool().unwrap();
                    r.store.full.store(on, Ordering::SeqCst);
                    if !on {
                        r.store.shelf.lock().unwrap().clear();
                    }
                    Value::Null
                }
                "raw" => {
                    let key = LocalKey::known(st["key"].as_str().unwrap()).unwrap();
                    match st["value"].as_str() {
                        Some(t) => r.store.inner.put(&key, t.as_bytes()).unwrap(),
                        None => r.store.inner.remove(&key).unwrap(),
                    }
                    Value::Null
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "{at}: answer");
            let want_events: Vec<String> = st["events"].as_array().unwrap().iter().map(|e| e.as_str().unwrap().to_string()).filter(|e| WORLD_EVENTS.contains(&e.as_str())).collect();
            assert_eq!(events, want_events, "{at}: events");
            let after = &st["after"];
            for (key, want) in after["store"].as_object().unwrap() {
                assert_eq!(&r.committed(key), want, "{at}: stored {key}");
            }
            assert_eq!(r.seen(), after["seen"], "{at}: listSeen");
            assert_eq!(r.settings(), after["settings"], "{at}: loadWorldSettings");
        }
    }
}

/// `JSON.stringify` of the picked members of a list given as text.
fn picked(list_text: &str, idx: &Value) -> String {
    let Jv::Arr(all) = Jv::parse(list_text).unwrap() else { panic!("no list") };
    Jv::Arr(idx.as_array().unwrap().iter().map(|i| all[i.as_u64().unwrap() as usize].clone()).collect()).text()
}

/// What the adapter loads up to a ceiling: the levels ≤ cap, in order.
fn loaded(catalogue: &Value, cap: &Value) -> Vec<Value> {
    let Some(cap) = cap.as_f64() else { return Vec::new() };
    let mut out = Vec::new();
    for level in [0, 6, 12, 16, 18] {
        if (level as f64) <= cap {
            if let Some(t) = catalogue.get(level.to_string()).and_then(Value::as_str) {
                out.extend(serde_json::from_str::<Vec<Value>>(t).unwrap());
            }
        }
    }
    out
}

#[test]
fn the_ceiling_at_every_level() {
    let v = vectors();
    let r = rig();
    let tables = r.ask(json!({ "content": { "q": "tables" } }));
    assert_eq!(tables["broadcasters"], v["tables"]["broadcasters"]);
    assert_eq!(tables["categories"], v["tables"]["categories"]);
    assert_eq!(tables["shows"], v["tables"]["shows"]);
    assert_eq!(tables["broadcasters"], v["tables"]["listBroadcasters"]);
    assert_eq!(tables["categories"], v["tables"]["listCategories"]);
    let shows_text = tables["shows"].as_str().unwrap();
    let base: Value = serde_json::from_str(v["filterBase"].as_str().unwrap()).unwrap();
    for c in v["content"].as_array().unwrap() {
        let level = c["level"].as_i64().unwrap();
        let inputs = json!({ "level": c["inputs"]["level"], "mode": c["inputs"]["mode"] });
        let q = |mut x: Value| {
            for (k, val) in inputs.as_object().unwrap() {
                x[k] = val.clone();
            }
            r.ask(json!({ "content": x }))
        };
        assert_eq!(q(json!({ "q": "cap" })), c["cap"], "level {level}: cap");
        for cc in c["caps"].as_array().unwrap() {
            let mut x = json!({ "q": "filterCap" });
            if cc["override"] != json!(UNDEF) {
                x["override"] = cc["override"].clone();
            }
            assert_eq!(q(x), cc["cap"], "level {level}: cap with override {}", cc["override"]);
        }
        for s in c["shows"].as_array().unwrap() {
            let mut x = json!({ "q": "shows" });
            if !s["query"].is_null() {
                x["query"] = s["query"].clone();
            }
            assert_eq!(picked(shows_text, &q(x)), s["shows"].as_str().unwrap(), "level {level}: shows {}", s["query"]);
        }
        for s in c["visible"].as_array().unwrap() {
            let idx = q(json!({ "q": "visibleShows", "shows": s["shows"] }));
            let got: Vec<Value> = idx.as_array().unwrap().iter().map(|i| s["shows"][i.as_u64().unwrap() as usize].clone()).collect();
            assert_eq!(Value::Array(got), s["visible"], "level {level}: visible {}", s["shows"]);
        }
        for f in c["feeds"].as_array().unwrap() {
            let over: Value = serde_json::from_str(f["filter"].as_str().unwrap()).unwrap();
            let mut filter = base.clone();
            for (k, val) in over.as_object().unwrap() {
                filter[k] = val.clone();
            }
            let mut x = json!({ "q": "filterCap" });
            if let Some(o) = filter.get("fskOverride") {
                x["override"] = o.clone();
            }
            let cap = q(x);
            let items = loaded(&v["catalogue"], &cap);
            let pick = |k: &str| filter[k].clone();
            let mut fq = json!({ "q": "feed", "filter": { "broadcasters": pick("broadcasters"), "categories": pick("categories"), "shows": pick("shows"), "contentTypes": pick("contentTypes"), "hideKeywords": pick("hideKeywords") }, "items": items });
            if !cap.is_null() {
                fq["cap"] = cap.clone();
            }
            let idx = r.ask(json!({ "content": fq }));
            let ids: Vec<Value> = idx.as_array().unwrap().iter().map(|i| items[i.as_u64().unwrap() as usize]["id"].clone()).collect();
            assert_eq!(Value::Array(ids), f["ids"], "level {level}: feed {}", f["filter"]);
        }
        for it in c["items"].as_array().unwrap() {
            let cap = q(json!({ "q": "cap" }));
            let items = loaded(&v["catalogue"], &cap);
            let mut iq = json!({ "q": "item", "items": items, "id": it["id"] });
            if !cap.is_null() {
                iq["cap"] = cap.clone();
            }
            let got = match r.ask(json!({ "content": iq })) {
                Value::Null => Value::Null,
                i => {
                    // The item as loaded, in the level file's member order.
                    let level_text = [0, 6, 12].iter().find_map(|l| {
                        let t = v["catalogue"][l.to_string()].as_str().unwrap();
                        let Jv::Arr(a) = Jv::parse(t).unwrap() else { return None };
                        a.into_iter().find(|x| x.get("id").is_some_and(|id| id.is_str(it["id"].as_str().unwrap())))
                    });
                    assert_eq!(items[i.as_u64().unwrap() as usize]["id"], it["id"], "level {level}: the index names the item");
                    Value::String(level_text.unwrap().text())
                }
            };
            assert_eq!(got, it["item"], "level {level}: item {}", it["id"]);
        }
    }
}
