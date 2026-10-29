//! The moments' records of this device, against the web app's vectors
//! (circle-moment-records.json; writer
//! `scripts/native-shared/vectors/circle-moment-records.ts`, written before
//! the web ran them on the core): card 11's parts `momentView`,
//! `momentLabels` and `momentKeep` replay every step through the JSON face as
//! the web's adapters call them, and give the same answers and store the same
//! bytes.
//!
//! The rig plays the adapters' part: the answers the core asks for (`{need}`:
//! `Date.parse` = V8's answers for the stamps in the file), and what stays in
//! the moments database on the web (IndexedDB — the round's flag, the cold
//! archive, the media records): the rig reads the flag off the file's
//! `after.flags`, keeps the media records itself, and checks the core's
//! verdicts against what the web then held.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::crypto;
use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-moment-records.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const KEYS: [&str; 11] = [
    "aregoland_moments_hidden",
    "aregoland_moments_on_this_day",
    "aregoland_moments_on_this_day_hidden",
    "aregoland_moments_video_cellular",
    "aregoland_moments_original_always",
    "aregoland_moments_keep_small_default",
    "aregoland_moments_send_place_default",
    "aregoland_moments_tags_give",
    "aregoland_moments_tags_take",
    "aregoland_moments_labels",
    "aregoland_moments_keep_rule",
];
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;
const HIDDEN_EVENT: &str = "aregoland-moments-hidden-changed";
const ON_THIS_DAY_EVENT: &str = "aregoland-moments-on-this-day-changed";
const LABELS_EVENT: &str = "aregoland-moment-labels-changed";
const KEEP_EVENT: &str = "aregoland-moment-keep-changed";

/// What V8's `Date.parse` gives for the stamps in the file that are not in
/// the `toISOString` form (measured with node; `None` = NaN). The local
/// forms (`"5"`, a wall time without zone) are measured in UTC — the file
/// only asks whether they read, or sorts them where no age counts.
fn v8_date_parse(s: &str) -> Option<f64> {
    match s {
        "Wed, 21 Oct 2026 11:30:00 GMT" => Some(1_792_582_200_000.0),
        "2024-01-01" => Some(1_704_067_200_000.0),
        "2025-06-01T10:20:30" => Some(1_748_773_230_000.0),
        "5" => Some(988_675_200_000.0),
        "7" => Some(993_945_600_000.0),
        "z" | "kaputt" | "nie" | "" | "undefined" | "null" => None,
        _ => panic!("the rig knows no V8 answer for Date.parse({s:?})"),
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
    /// The round's flag as the moments database held it before the step
    /// (JSON text in the writer's member order; `null` = none).
    round: Value,
    /// The cold archive as the web held it before the step (JSON texts).
    archive: Vec<Value>,
    /// The media records: id → (data URL, in the own cloud).
    media: HashMap<String, (String, bool)>,
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let now = Arc::new(AtomicI64::new(0));
    let clock_now = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || clock_now.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, round: Value::Null, archive: Vec::new(), media: HashMap::new() }
}

/// What the adapter makes of a refusal: the error JavaScript threw.
fn thrown(r: Result<Value, CoreError>) -> Result<Value, Value> {
    match r {
        Ok(v) => Ok(v),
        Err(CoreError::Refused("cooking-type-error")) => Err(json!({ "throws": "TypeError" })),
        Err(CoreError::Refused("moment-range-error")) => Err(json!({ "throws": "RangeError" })),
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

/// `@BIG@` in a step's text, as the writer spelled it out.
fn big(st: &Value, t: &str) -> String {
    t.replace("@BIG@", &"z".repeat(st["big"].as_u64().unwrap_or(0) as usize))
}

/// `jsonOrNull(arg(v))` of a JSON text in the file (`null` = `undefined`).
fn arg(st: &Value, v: &Value) -> Value {
    match v.as_str() {
        Some(t) => Value::String(big(st, t)),
        None => Value::Null,
    }
}

/// `jsonOrNull(v)` of a plain value in the file.
fn plain(st: &Value, v: &Value) -> Value {
    match v {
        Value::Null => Value::Null,
        Value::String(t) => Value::String(Value::String(big(st, t)).to_string()),
        other => Value::String(other.to_string()),
    }
}

/// `String(n)` of a whole number or a float the file holds.
fn js_string(n: &Value) -> String {
    let f = n.as_f64().unwrap();
    if f.fract() == 0.0 && f.abs() < 1e21 {
        format!("{}", f as i64)
    } else {
        format!("{f}")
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
    fn answer(&self, need: &Value) -> Value {
        let args: Vec<Option<Value>> = need["args"].as_array().unwrap().iter().map(parsed).collect();
        match need["fn"].as_str().unwrap() {
            "dateParse" => match v8_date_parse(args[0].as_ref().unwrap().as_str().unwrap()) {
                Some(ms) => json!(ms),
                None => Value::Null,
            },
            other => panic!("no rule {other}"),
        }
    }
    /// A question or an action of `part`, asked again until every answer is there.
    fn asking(&mut self, part: &str, act: bool, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        loop {
            body["answers"] = Value::Object(answers.clone());
            let d = if act { self.m.act(Card::Circle, json!({ part: body.clone() }))? } else { self.m.query(Card::Circle, json!({ part: body.clone() }))? };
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
    fn read(&self, part: &str, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Circle, json!({ part: q }))
    }
}

/// A writer's `{ok, told}`: the event fires when told.
fn written(d: Value, told: bool) -> Value {
    assert_eq!(d["told"].as_bool().unwrap(), told, "event");
    d["ok"].clone()
}

/// The archive entry for a moment id, as a value.
fn archived(list: &[Value], id: &Value) -> Option<Value> {
    list.iter().map(|t| serde_json::from_str::<Value>(t.as_str().unwrap()).unwrap()).find(|m| m.get("id") == Some(id))
}

fn step(r: &mut Rig, st: &Value) -> Result<Value, Value> {
    let op = st["op"].as_str().unwrap();
    let event = |name: &str| st["events"].as_array().unwrap().iter().any(|e| e == name);
    let after = &st["after"];
    let ret = match op {
        "raw" => {
            let key = r.key(st["key"].as_str().unwrap());
            match st["value"].as_str() {
                Some(t) => r.store.inner.put(&key, big(st, t).as_bytes()).unwrap(),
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
        "flag" => Value::Null,
        // „Ausgeblendet", „An diesem Tag", the switches.
        "hLoad" => thrown(r.read("momentView", json!({ "q": "hidden" })))?,
        "hPerson" => written(thrown(r.asking("momentView", true, json!({ "op": "hidePerson", "person": arg(st, &st["person"]) })))?, event(HIDDEN_EVENT)),
        "hPeriod" => written(thrown(r.asking("momentView", true, json!({ "op": "hidePeriod", "a": arg(st, &st["a"]), "b": arg(st, &st["b"]) })))?, event(HIDDEN_EVENT)),
        "hShowPerson" => written(thrown(r.asking("momentView", true, json!({ "op": "showPerson", "deviceId": arg(st, &st["deviceId"]) })))?, event(HIDDEN_EVENT)),
        "hShowPeriod" => written(thrown(r.asking("momentView", true, json!({ "op": "showPeriod", "period": arg(st, &st["period"]) })))?, event(HIDDEN_EVENT)),
        "oOn" => thrown(r.read("momentView", json!({ "q": "onThisDayOn" })))?,
        "oSetOn" => written(thrown(r.asking("momentView", true, json!({ "op": "onThisDayOn", "on": st["on"] })))?, event(ON_THIS_DAY_EVENT)),
        "oHidden" => thrown(r.read("momentView", json!({ "q": "onThisDayHidden" })))?,
        "oHide" => written(thrown(r.asking("momentView", true, json!({ "op": "hideOnThisDay", "entry": arg(st, &st["entry"]) })))?, event(ON_THIS_DAY_EVENT)),
        "oShow" => written(thrown(r.asking("momentView", true, json!({ "op": "showOnThisDay", "entry": arg(st, &st["entry"]) })))?, event(ON_THIS_DAY_EVENT)),
        "sLoad" => thrown(r.read("momentView", json!({ "q": "switch", "name": st["name"] })))?,
        "sSave" => {
            thrown(r.asking("momentView", true, json!({ "op": "switch", "name": st["name"], "on": st["on"] })))?;
            // `void`: the writer returns nothing.
            return Ok(Value::Null);
        }
        // „Nur bei dir".
        "lState" => thrown(r.asking("momentLabels", false, json!({ "q": "state" })))?,
        "lTag" => written(thrown(r.asking("momentLabels", true, json!({ "op": "addTag", "ids": arg(st, &st["ids"]), "tag": plain(st, &st["tag"]) })))?, event(LABELS_EVENT)),
        "lUntag" => written(thrown(r.asking("momentLabels", true, json!({ "op": "removeTag", "momentId": plain(st, &st["momentId"]), "tag": plain(st, &st["tag"]) })))?, event(LABELS_EVENT)),
        "lAlbum" => {
            // `now.toISOString()` — the writer's own `now`, `"invalid"` threw, absent = the clock.
            let now = match st.get("now") {
                Some(Value::String(t)) if t == "invalid" => Value::Null,
                _ => Value::String(Value::String(aregoland_core::transport::sync::json::iso(st["now"].as_i64().unwrap())).to_string()),
            };
            let d = thrown(r.asking("momentLabels", true, json!({ "op": "createAlbum", "name": plain(st, &st["name"]), "ids": arg(st, &st["ids"]), "now": now })))?;
            assert_eq!(d["told"].as_bool().unwrap(), event(LABELS_EVENT), "event");
            d["album"].clone()
        }
        "lPerson" => written(thrown(r.asking("momentLabels", true, json!({ "op": "addPerson", "momentId": plain(st, &st["momentId"]), "person": arg(st, &st["person"]) })))?, event(LABELS_EVENT)),
        "lUnperson" => written(thrown(r.asking("momentLabels", true, json!({ "op": "removePerson", "momentId": plain(st, &st["momentId"]), "person": arg(st, &st["person"]) })))?, event(LABELS_EVENT)),
        "lNew" => written(thrown(r.asking("momentLabels", true, json!({ "op": "setNew", "momentId": plain(st, &st["momentId"]), "input": arg(st, &st["input"]) })))?, event(LABELS_EVENT)),
        // „Momente aufbewahren".
        "kRule" => thrown(r.read("momentKeep", json!({ "q": "rule" })))?,
        "kActs" => thrown(r.read("momentKeep", json!({ "q": "acts", "rule": arg(st, &st["rule"]) })))?,
        "kSave" => {
            let ok = thrown(r.asking("momentKeep", true, json!({ "op": "saveRule", "rule": arg(st, &st["rule"]) })))?;
            assert_eq!(ok.as_bool().unwrap(), event(KEEP_EVENT), "event");
            ok
        }
        "kDue" => {
            let free = match &st["free"] {
                Value::Null => Value::Null,
                Value::String(t) => Value::String(t.clone()),
                n => Value::String(js_string(n)),
            };
            let q = json!({ "q": "due", "candidates": arg(st, &st["candidates"]), "rule": arg(st, &st["rule"]), "now": js_string(&st["now"]), "free": free });
            thrown(r.asking("momentKeep", false, q))?
        }
        "kNotice" => {
            if !st["cloud"].as_bool().unwrap() {
                return Ok(Value::Null);
            }
            let round = thrown(r.read("momentKeep", json!({ "q": "round", "flag": r.round.clone() })))?;
            if round.is_null() {
                return Ok(Value::Null);
            }
            thrown(r.read("momentKeep", json!({ "q": "notice", "round": round })))?
        }
        "kKeepYear" => {
            let round = thrown(r.read("momentKeep", json!({ "q": "round", "flag": r.round.clone() })))?;
            if !round.is_null() {
                let d = thrown(r.read("momentKeep", json!({ "q": "keepYear", "round": round, "year": plain(st, &st["year"]) })))?;
                let flag = &after["flags"]["keep-round"];
                if d["ends"].as_bool().unwrap() {
                    assert_eq!(flag, &json!("null"), "the round ends");
                } else {
                    assert_eq!(flag, &d["next"], "the next round");
                }
            }
            Value::Null
        }
        "kStop" => Value::Null,
        // The cold archive and the media records.
        "aArchive" => {
            for m in parsed(&st["moments"]).unwrap().as_array().unwrap() {
                let at = thrown(r.asking("momentKeep", false, json!({
                    "q": "archiveStamp", "updatedAt": plain(st, m.get("updatedAt").unwrap_or(&Value::Null)), "createdAt": plain(st, m.get("createdAt").unwrap_or(&Value::Null)),
                })))?;
                let want = match at.as_str() {
                    Some(t) => serde_json::from_str::<Value>(t).unwrap(),
                    None => m["updatedAt"].clone(),
                };
                let got = archived(after["archive"].as_array().unwrap(), &m["id"]).expect("archived");
                assert_eq!(got.get("updatedAt").cloned().unwrap_or(Value::Null), want, "stamp of {}", m["id"]);
            }
            Value::Null
        }
        "aRestore" => {
            let text = s(&st["text"]);
            let Ok(v) = serde_json::from_str::<Value>(&text) else { return Err(json!({ "throws": "SyntaxError" })) };
            let taken = thrown(r.read("momentKeep", json!({ "q": "archiveRestore", "itemId": st["itemId"], "parsed": Value::String(v.to_string()) })))?;
            let list = after["archive"].as_array().unwrap();
            if taken.as_bool().unwrap() {
                assert!(archived(list, &v["id"]).is_some(), "restored");
            } else {
                assert_eq!(list, &r.archive, "nothing restored");
            }
            Value::Null
        }
        "mRestore" => {
            let data = s(&st["dataUrl"]);
            let head: String = data.chars().take(10).collect();
            let kind = thrown(r.read("momentKeep", json!({ "q": "mediaKind", "head": head })))?;
            r.media.insert(s(&st["id"]), (data.clone(), false));
            let got: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            assert_eq!(got["kind"], kind, "kind");
            return Ok(st["ret"].clone());
        }
        "mPut" => {
            let m = parsed(&st["media"]).unwrap();
            r.media.insert(s(&m["id"]), (s(&m["dataUrl"]), m["inCloud"].as_bool().unwrap()));
            Value::Null
        }
        "mRead" => {
            let held = r.media.get(&s(&st["id"])).cloned();
            let meta = held.as_ref().map(|(d, cloud)| json!({ "inCloud": cloud, "hasData": !d.is_empty() }).to_string());
            let up = thrown(r.read("momentKeep", json!({ "q": "mediaUpload", "media": meta })))?;
            return Ok(if up.as_bool().unwrap() { Value::String(Value::String(held.unwrap().0).to_string()) } else { Value::String("null".into()) });
        }
        other => panic!("no op {other}"),
    };
    Ok(ret)
}

/// What the file records of an answer: the adapter's return as JSON text.
fn ret_text(op: &str, v: Value) -> Value {
    match (op, v) {
        ("raw" | "full" | "flag" | "kKeepYear" | "kStop" | "aArchive" | "aRestore" | "mPut", _) => Value::Null,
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
            if let Some(n) = st["now"].as_i64() {
                r.now.store(n, Ordering::SeqCst);
            }
            let ret = match step(&mut r, st) {
                Ok(t) if matches!(op, "sSave" | "mRestore" | "mRead") => t,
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
            // What stays in the moments database on the web, for the next step.
            r.round = after.get("flags").map(|f| f["keep-round"].clone()).filter(|t| t != "null").unwrap_or(Value::Null);
            r.archive = after.get("archive").and_then(Value::as_array).cloned().unwrap_or_default();
        }
    }
}

/// A shape the parts do not know is refused, never guessed at.
#[test]
fn unknown_shapes_are_refused() {
    let r = rig();
    for q in [
        json!({ "momentView": { "q": "nope" } }),
        json!({ "momentView": { "q": "hidden", "extra": 1 } }),
        json!({ "momentView": { "q": "switch" } }),
        json!({ "momentLabels": { "q": "nope" } }),
        json!({ "momentKeep": { "q": "rule", "x": 1 } }),
        json!({ "momentKeep": { "q": "due", "candidates": "[]" } }),
        json!({ "momentKeep": { "q": "acts", "rule": "{" } }),
        json!({ "momentKeep": { "q": "archiveRestore", "itemId": 5 } }),
    ] {
        assert!(r.m.query(Card::Circle, q.clone()).is_err(), "{q}");
    }
    let mut r = rig();
    for a in [
        json!({ "momentView": { "op": "switch", "name": "videoCellular", "on": "yes" } }),
        json!({ "momentView": { "op": "switch", "name": "nope", "on": true } }),
        json!({ "momentView": { "op": "hidePerson", "person": "{" } }),
        json!({ "momentLabels": { "op": "addTag", "ids": 5, "tag": "\"a\"" } }),
        json!({ "momentLabels": { "op": "nope" } }),
        json!({ "momentKeep": { "op": "saveRule", "rule": "[" } }),
    ] {
        assert!(r.m.act(Card::Circle, a.clone()).is_err(), "{a}");
    }
    for key in KEYS {
        assert_eq!(r.committed(key), None, "{key}");
    }
}
