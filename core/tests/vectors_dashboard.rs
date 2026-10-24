//! The start page, against the web app's vectors (dashboard.json, 3642q;
//! writer `scripts/native-shared/vectors/dashboard.ts`, written before the
//! web ran these parts on the core): card 3's module replays every step
//! through the JSON face the web's adapters use, and gives the same answers
//! and stores the same bytes.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/dashboard.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The browser's store with the web door's shelf: while `full`, a write is
/// refused and kept on the shelf (`readLocal` sees it, `getItem` does not);
/// a write that lands takes its key off the shelf and retries the rest;
/// turning `full` off clears the shelf (`resetLocalWriteState`).
#[derive(Default)]
struct Browser {
    rows: Mutex<BTreeMap<String, Vec<u8>>>,
    shelf: Mutex<BTreeMap<String, Vec<u8>>>,
    full: AtomicBool,
}

impl Browser {
    fn retry(&self) {
        if self.full.load(Ordering::SeqCst) {
            return;
        }
        let shelved: Vec<_> = std::mem::take(&mut *self.shelf.lock().unwrap()).into_iter().collect();
        let mut rows = self.rows.lock().unwrap();
        for (k, v) in shelved {
            rows.insert(k, v);
        }
    }
    fn raw(&self, key: &str, value: Option<&str>) {
        let mut rows = self.rows.lock().unwrap();
        match value {
            Some(v) => rows.insert(key.to_string(), v.as_bytes().to_vec()),
            None => rows.remove(key),
        };
    }
    fn dump(&self) -> Value {
        let rows = self.rows.lock().unwrap();
        Value::Object(rows.iter().filter(|(k, _)| *k != "aregoland_identity").map(|(k, v)| (k.clone(), json!(String::from_utf8(v.clone()).unwrap()))).collect())
    }
    fn committed(&self, key: &str) -> Value {
        self.rows.lock().unwrap().get(key).map(|v| json!(String::from_utf8(v.clone()).unwrap())).unwrap_or(Value::Null)
    }
}

impl Store for Browser {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some(v) = self.shelf.lock().unwrap().get(key.name()) {
            return Ok(Some(v.clone()));
        }
        Ok(self.rows.lock().unwrap().get(key.name()).cloned())
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(self.rows.lock().unwrap().get(key.name()).cloned())
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            self.shelf.lock().unwrap().insert(key.name().to_string(), value.to_vec());
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.rows.lock().unwrap().insert(key.name().to_string(), value.to_vec());
        self.shelf.lock().unwrap().remove(key.name());
        self.retry();
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.rows.lock().unwrap().remove(key.name());
        self.shelf.lock().unwrap().remove(key.name());
        self.retry();
        Ok(())
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        Ok(self.rows.lock().unwrap().keys().filter(|k| k.starts_with(family.prefix()) && k.len() > family.prefix().len()).map(|k| family.key(&k[family.prefix().len()..])).collect())
    }
}

struct Rig {
    m: AppModel,
    store: Arc<Browser>,
    now: Arc<AtomicI64>,
    device: Option<String>,
}

fn rig(t0: i64) -> Rig {
    let store = Arc::new(Browser::default());
    let now = Arc::new(AtomicI64::new(t0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, device: None }
}

impl Rig {
    fn act(&mut self, part: &str, a: Value) -> Value {
        let at = a.clone();
        self.m.act(Card::Dashboard, json!({ part: a })).unwrap_or_else(|e| panic!("{part} {at}: {e}"))
    }
    fn ask(&self, part: &str, q: Value) -> Value {
        let at = q.clone();
        self.m.query(Card::Dashboard, json!({ part: q })).unwrap_or_else(|e| panic!("{part} {at}: {e}"))
    }
    /// The common steps: `raw` (past the refusal, as a browser would hold
    /// it) and `full`. Answers whether the step was one of them.
    fn common(&mut self, st: &Value) -> bool {
        match st["op"].as_str().unwrap() {
            "raw" => {
                let key = st["key"].as_str().unwrap();
                let value = st["value"].as_str();
                self.store.raw(key, value);
                if key == "aregoland_identity" {
                    // What card 2's `loadIdentity()?.deviceId` gives the adapter.
                    self.device = value
                        .and_then(|v| serde_json::from_str::<Value>(v).ok())
                        .and_then(|v| v["deviceId"].as_str().map(str::to_string))
                        .filter(|d| !d.is_empty());
                }
                true
            }
            "full" => {
                let on = st["on"].as_bool().unwrap();
                self.store.full.store(on, Ordering::SeqCst);
                if !on {
                    self.store.shelf.lock().unwrap().clear();
                }
                true
            }
            _ => false,
        }
    }
}

/// A JSON text as a value (for answers the adapter `JSON.parse`s).
fn parsed(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap_or_else(|| panic!("no text: {v}"))).unwrap()
}

fn scenarios<'a>(v: &'a Value, part: &str) -> &'a Vec<Value> {
    v[part]["scenarios"].as_array().unwrap()
}

const T0: i64 = 1_792_584_000_000;

#[test]
fn tiles_as_the_web_did_them() {
    let v = vectors();
    for sc in scenarios(&v, "tiles") {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig(T0);
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            let dev = json!(r.device);
            let ret = if r.common(st) {
                Value::Null
            } else {
                match op {
                    "tilesLoad" => r.ask("tiles", json!({ "q": "prefs", "device": dev })),
                    "tilesSave" => {
                        r.act("tiles", json!({ "op": "save", "device": dev, "prefs": st["prefs"] }));
                        Value::Null
                    }
                    "tilesReset" => {
                        r.act("tiles", json!({ "op": "reset", "device": dev }));
                        Value::Null
                    }
                    "columnsLoad" => r.ask("tiles", json!({ "q": "columns", "device": dev })),
                    "columnsSave" => {
                        r.act("tiles", json!({ "op": "saveColumns", "device": dev, "cols": st["cols"] }));
                        Value::Null
                    }
                    "prune" => {
                        let keep = r.ask("tiles", json!({ "q": "imageKeep", "device": dev }));
                        let mut left: Vec<String> = st["images"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
                        if let Some(keep) = keep.as_array() {
                            left.retain(|id| keep.iter().any(|x| x == id));
                        }
                        left.sort();
                        json!(left)
                    }
                    other => panic!("no op {other}"),
                }
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            assert_eq!(r.store.dump(), st["after"]["store"], "{at}: store");
            let dev = json!(r.device);
            assert_eq!(r.ask("tiles", json!({ "q": "prefs", "device": dev })), st["after"]["prefs"], "{at}: prefs");
            assert_eq!(r.ask("tiles", json!({ "q": "columns", "device": dev })), st["after"]["columns"], "{at}: columns");
        }
    }
}

#[test]
fn tile_rules_and_tables() {
    let v = vectors();
    let t = &v["tiles"];
    let r = rig(T0);
    let tables = r.ask("tiles", json!({ "q": "tables" }));
    assert_eq!(tables["defaultOrder"], t["defaultOrder"]);
    assert_eq!(tables["labelMax"], t["labelMax"]);
    assert_eq!(tables["tones"], t["tones"]);
    assert_eq!(tables["icons"], t["icons"]);
    let text = |x: &Value| json!(serde_json::to_string(x).unwrap());
    for l in t["labels"].as_array().unwrap() {
        let got = r.ask("tiles", json!({ "q": "label", "label": text(&l["label"]) }));
        let got = if got.is_null() { got } else { parsed(&got) };
        assert_eq!(got, l["normalized"], "label {}", l["label"]);
    }
    for k in t["storageKeys"].as_array().unwrap() {
        assert_eq!(r.ask("tiles", json!({ "q": "storageKey", "key": k["key"] })), k["ours"], "key {}", k["key"]);
    }
    for x in t["toneInputs"].as_array().unwrap() {
        assert_eq!(r.ask("tiles", json!({ "q": "tone", "v": text(&x["v"]) })), x["ok"], "tone {}", x["v"]);
    }
    for x in t["iconInputs"].as_array().unwrap() {
        assert_eq!(r.ask("tiles", json!({ "q": "icon", "v": text(&x["v"]) })), x["ok"], "icon {}", x["v"]);
    }
    // `undefined` (no member) is no tone, no icon, no label.
    assert_eq!(r.ask("tiles", json!({ "q": "tone" })), json!(false));
    assert_eq!(r.ask("tiles", json!({ "q": "icon" })), json!(false));
    assert_eq!(r.ask("tiles", json!({ "q": "label" })), Value::Null);
}

#[test]
fn start_screen_as_the_web_did_it() {
    let v = vectors();
    assert_eq!(rig(T0).ask("start", json!({ "q": "choices" })), v["start"]["choices"]);
    for sc in scenarios(&v, "start") {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig(T0);
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            let ret = if r.common(st) {
                Value::Null
            } else {
                match op {
                    "boot" => r.act("start", json!({ "op": "boot", "reachable": st["reachable"] })),
                    "landing" => r.ask("start", json!({ "q": "landing" })),
                    "saved" => r.ask("start", json!({ "q": "saved" })),
                    "save" => r.act("start", json!({ "op": "save", "screen": st["screen"] })),
                    other => panic!("no op {other}"),
                }
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            assert_eq!(r.store.dump(), st["after"]["store"], "{at}: store");
            assert_eq!(r.ask("start", json!({ "q": "saved" })), st["after"]["saved"], "{at}: saved");
        }
    }
}

#[test]
fn weather_as_the_web_did_it() {
    let v = vectors();
    for sc in scenarios(&v, "weather") {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig(T0);
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            if let Some(n) = st["now"].as_i64() {
                r.now.store(n, Ordering::SeqCst);
            }
            let w = |r: &mut Rig, a: Value| r.act("weather", a)["ret"].clone();
            let ret = if r.common(st) {
                Value::Null
            } else {
                match op {
                    "locations" => r.ask("weather", json!({ "q": "locations" })),
                    "active" => json!({ "id": r.ask("weather", json!({ "q": "activeId" })), "location": r.ask("weather", json!({ "q": "active" })) }),
                    "setActive" => w(&mut r, json!({ "op": "setActive", "id": st["id"] })),
                    "add" => {
                        // The adapter's `Math.random` suffix: read off the id the web made.
                        let suffix = st["ret"].as_str().and_then(|t| serde_json::from_str::<Value>(t).ok()).and_then(|e| e["id"].as_str().map(str::to_string)).and_then(|id| id.rsplit('-').next().map(str::to_string)).unwrap_or_default();
                        w(&mut r, json!({ "op": "add", "loc": st["loc"], "suffix": suffix }))
                    }
                    "remove" => w(&mut r, json!({ "op": "remove", "id": st["id"] })),
                    "stillStands" => r.ask("weather", json!({ "q": "stillStands", "loc": st["loc"] })),
                    "gpsName" => {
                        let name = json!(serde_json::to_string(&st["name"]).unwrap());
                        match w(&mut r, json!({ "op": "gpsName", "entry": st["entry"], "name": name })) {
                            Value::Bool(true) => st["name"].clone(),
                            other => other,
                        }
                    }
                    "syncValue" => r.ask("weather", json!({ "q": "syncValue" })),
                    "parse" => r.ask("weather", json!({ "q": "parse", "value": st["value"] })),
                    "merge" => r.ask("weather", json!({ "q": "merge", "local": st["local"], "incoming": st["incoming"] })),
                    "apply" => w(&mut r, json!({ "op": "apply", "value": st["value"] })),
                    "snapshot" => {
                        let raw = r.act("weather", json!({ "op": "snapshot", "id": st["id"] }));
                        match raw.as_str() {
                            Some(t) => json!(serde_json::to_string(&serde_json::from_str::<Value>(t).unwrap()).unwrap()),
                            None => json!("null"),
                        }
                    }
                    "viewLoad" => r.ask("weather", json!({ "q": "view", "device": st["device"] })),
                    "viewSave" => r.act("weather", json!({ "op": "viewSave", "device": st["device"], "items": st["items"] })),
                    "viewReset" => r.act("weather", json!({ "op": "viewReset", "device": st["device"] })),
                    "hoursLoad" => r.ask("weather", json!({ "q": "hours", "device": st["device"] })),
                    "hoursSave" => r.act("weather", json!({ "op": "hoursSave", "device": st["device"], "hours": st["hours"] })),
                    other => panic!("no op {other}"),
                }
            };
            // A snapshot's text is compared as what `JSON.stringify(JSON.parse(…))` gives.
            let want = if op == "snapshot" && st["ret"] != json!("null") {
                json!(serde_json::to_string(&parsed(&st["ret"])).unwrap())
            } else {
                st["ret"].clone()
            };
            assert_eq!(ret, want, "{at}: answer");
            assert_eq!(r.store.dump(), st["after"]["store"], "{at}: store");
            assert_eq!(r.ask("weather", json!({ "q": "locations" })), st["after"]["locations"], "{at}: locations");
            assert_eq!(r.ask("weather", json!({ "q": "activeId" })), st["after"]["activeId"], "{at}: active id");
        }
    }
}

#[test]
fn weather_rules_and_tables() {
    let v = vectors();
    let w = &v["weather"];
    let r = rig(T0);
    let tables = r.ask("weather", json!({ "q": "tables" }));
    assert_eq!(tables["valueDefaults"], w["valueDefaults"]);
    assert_eq!(tables["headerHoursDefault"], w["headerHoursDefault"]);
    assert_eq!(tables["headerHoursMax"], w["headerHoursMax"]);
    assert_eq!(tables["staleAfterMs"], w["staleAfterMs"]);
    for u in w["upcoming"].as_array().unwrap() {
        r.now.store(u["now"].as_i64().unwrap(), Ordering::SeqCst);
        let got = r.ask("weather", json!({ "q": "upcoming", "snap": u["snap"], "count": u["count"] }));
        assert_eq!(got, u["hours"], "upcoming count {} at {}", u["count"], u["now"]);
    }
    for x in w["stale"].as_array().unwrap() {
        assert_eq!(r.ask("weather", json!({ "q": "stale", "fetchedAt": x["fetchedAt"], "now": x["now"] })), x["stale"], "stale {x}");
        r.now.store(x["now"].as_i64().unwrap(), Ordering::SeqCst);
        assert_eq!(r.ask("weather", json!({ "q": "stale", "fetchedAt": x["fetchedAt"] })), x["staleNow"], "stale now {x}");
    }
    for x in w["placeToday"].as_array().unwrap() {
        assert_eq!(r.ask("weather", json!({ "q": "placeToday", "offset": x["offset"], "now": x["now"] })), x["today"], "today {x}");
    }
}

#[test]
fn first_start_as_the_web_did_it() {
    let v = vectors();
    let b = &v["boot"];
    for sc in b["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig(T0);
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            let ret = if r.common(st) {
                Value::Null
            } else {
                assert_eq!(op, "quarantine");
                // Card 2's answer: does the stored identity read (a JSON
                // object with a non-empty string `deviceId`)?
                let raw = r.store.get(&LocalKey::known("aregoland_identity").unwrap()).unwrap();
                let readable = raw
                    .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
                    .is_some_and(|v| v["deviceId"].as_str().is_some_and(|d| !d.is_empty()));
                r.act("boot", json!({ "op": "quarantine", "readable": readable }))
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            assert_eq!(r.store.dump(), st["after"]["store"], "{at}: store");
            assert_eq!(r.store.committed("aregoland_identity"), st["after"]["identity"], "{at}: identity");
        }
    }
    let r = rig(T0);
    for x in b["createErrors"].as_array().unwrap() {
        // What the adapter hands in: the message as `String(err ?? "")`, the
        // door's failure for the identity key, `crypto.subtle`.
        let message = match &x["message"] {
            Value::Null => String::new(),
            Value::String(s) => s.clone(),
            other => other.to_string(),
        };
        let failure = match x["failure"].as_str() {
            Some("SecurityError") => json!("blocked"),
            Some(_) => json!("full"),
            None => Value::Null,
        };
        let got = r.ask("boot", json!({ "q": "problem", "message": message, "failure": failure, "subtle": x["subtle"] }));
        assert_eq!(got, x["problem"], "{x}");
    }
    for x in b["staged"].as_array().unwrap() {
        assert_eq!(r.ask("boot", json!({ "q": "staged", "outcome": x["outcome"] })), x["problem"], "{x}");
    }
}
