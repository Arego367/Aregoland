//! The house timetable, against the web app's vectors (spaces-timetable.json;
//! writer `scripts/native-shared/vectors/spaces-timetable.ts`, written before
//! the web ran them on the core): card 11's part `timetable` replays every
//! step through the JSON face as the web's adapter calls it, and gives the
//! same answers and stores the same bytes.
//!
//! The rig plays the adapter's part: the id the web drew for an add (read
//! off the record it returned), the weekday of a date (the device's local
//! calendar; the weekend answers `[]` without asking the core), the values
//! JavaScript compares with `===` as JSON text, and the disrupted lessons
//! handed back from the incoming list by their place.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::crypto;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/spaces-timetable.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const KEY: &str = "aregoland_timetable_entries";
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;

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
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let now = Arc::new(AtomicI64::new(0));
    let clock_now = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || clock_now.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

/// What the adapter makes of a refusal: the TypeError JavaScript threw.
fn thrown(r: Result<Value, CoreError>) -> Result<Value, Value> {
    match r {
        Ok(v) => Ok(v),
        Err(CoreError::Refused("people-type-error")) => Err(json!({ "throws": "TypeError" })),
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

/// `jsonOrNull(step[k])` — a member absent from the step is `undefined`.
fn js_arg(st: &Value, k: &str) -> Value {
    match st.get(k) {
        None => Value::Null,
        Some(v) => Value::String(v.to_string()),
    }
}

/// `Object.keys` of the caller's object: its JSON members, then those set to `undefined`.
fn keys_of(text: &str, undef: Option<&Value>) -> Value {
    let mut keys: Vec<Value> = match Jv::parse(text).unwrap() {
        Jv::Obj(o) => o.keys().map(|k| Value::String(k.to_string())).collect(),
        _ => Vec::new(),
    };
    for u in undef.and_then(Value::as_array).cloned().unwrap_or_default() {
        if !keys.contains(&u) {
            keys.push(u);
        }
    }
    Value::Array(keys)
}

/// `new Date(date + "T00:00:00").getDay()` for the dates in the file (the
/// local calendar's weekday of the day itself); `None` = NaN.
fn js_day(date: &str) -> Option<i64> {
    let p: Vec<&str> = date.split('-').collect();
    if p.len() != 3 || p.iter().any(|x| x.is_empty() || !x.bytes().all(|b| b.is_ascii_digit())) {
        assert_eq!(date, "kaputt", "the rig knows no weekday for {date:?}");
        return None;
    }
    let (y, m, d): (i64, i64, i64) = (p[0].parse().unwrap(), p[1].parse().unwrap(), p[2].parse().unwrap());
    // days from civil (Howard Hinnant), 1970-01-01 a Thursday.
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some((days + 4).rem_euclid(7))
}

impl Rig {
    fn key(&self) -> LocalKey {
        LocalKey::known(KEY).unwrap()
    }
    fn committed(&self) -> Option<String> {
        self.store.get_committed(&self.key()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn seen(&self) -> Option<String> {
        self.store.get(&self.key()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn ask(&self, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Circle, json!({ "timetable": q }))
    }
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Circle, json!({ "timetable": a }))
    }
    fn by_weekday(&self, space: Value, weekday: Option<f64>) -> Result<Value, Value> {
        let q = match weekday {
            Some(w) if w.is_finite() => json!({ "q": "byWeekday", "spaceId": space, "weekday": serde_json::to_string(&json!(w)).unwrap() }),
            _ => json!({ "q": "byWeekday", "spaceId": space, "never": true }),
        };
        thrown(self.ask(q))
    }
}

fn step(r: &mut Rig, st: &Value) -> Result<Value, Value> {
    let op = st["op"].as_str().unwrap();
    let ret = match op {
        "raw" => {
            match st["value"].as_str() {
                Some(t) => {
                    let big = "z".repeat(st["big"].as_u64().unwrap_or(0) as usize);
                    r.store.inner.put(&r.key(), t.replace("@BIG@", &big).as_bytes()).unwrap()
                }
                None => r.store.inner.remove(&r.key()).unwrap(),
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
        "load" => thrown(r.ask(json!({ "q": "load" })))?,
        "bySpace" => thrown(r.ask(json!({ "q": "bySpace", "spaceId": js_arg(st, "spaceId") })))?,
        "byWeekday" => {
            let w = match &st["weekday"] {
                Value::String(s) if s == "NaN" => None,
                Value::String(s) if s == "Infinity" => Some(f64::INFINITY),
                v => Some(v.as_f64().unwrap()),
            };
            r.by_weekday(js_arg(st, "spaceId"), w)?
        }
        "forDay" => match js_day(st["date"].as_str().unwrap()) {
            Some(0) | Some(6) => Value::String("[]".into()),
            d => r.by_weekday(js_arg(st, "spaceId"), d.map(|d| d as f64))?,
        },
        "save" => thrown(r.act(json!({ "op": "save", "text": st["entries"] })))?,
        "add" => {
            let entry = st["entry"].as_str().unwrap();
            // The id the web drew, off the record it returned (drawn also when it threw).
            let id = st["ret"].as_str().and_then(|t| serde_json::from_str::<Value>(t).ok()).map(|v| v["id"].as_str().unwrap().to_string()).unwrap_or_else(|| "id-unused".into());
            thrown(r.act(json!({ "op": "add", "entry": entry, "keys": keys_of(entry, st.get("undef")), "id": id })))?
        }
        "update" => {
            let patch = st["patch"].as_str().unwrap();
            thrown(r.act(json!({ "op": "update", "id": js_arg(st, "id"), "patch": patch, "keys": keys_of(patch, st.get("undef")) })))?;
            Value::Null
        }
        "delete" => {
            thrown(r.act(json!({ "op": "delete", "id": js_arg(st, "id") })))?;
            Value::Null
        }
        "replace" => {
            let remote_text = st.get("remote").and_then(Value::as_str);
            let d = thrown(r.act(json!({ "op": "replace", "spaceId": js_arg(st, "spaceId"), "remote": remote_text })))?;
            // A refused sync (4003c) answers `[]` whatever `remote` is.
            let at = d.as_array().unwrap();
            let picked: Vec<Jv> = if at.is_empty() {
                Vec::new()
            } else {
                let Jv::Arr(remote) = Jv::parse(remote_text.unwrap()).unwrap() else { panic!("{op}: answered on a non-array") };
                at.iter().map(|i| remote[i.as_u64().unwrap() as usize].clone()).collect()
            };
            Value::String(Jv::Arr(picked).text())
        }
        other => panic!("no op {other}"),
    };
    Ok(ret)
}

/// What the file records of an answer: the adapter's return as JSON text.
fn ret_text(op: &str, v: Value) -> Value {
    match (op, v) {
        ("raw" | "full" | "save" | "update" | "delete", _) => Value::Null,
        (_, Value::String(t)) => rec(Some(t)),
        (_, other) => panic!("{op}: {other}"),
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
            assert_eq!(rec(r.committed()), after["store"][KEY], "{at}: stored");
            let seen = r.seen();
            let shelf = if seen != r.committed() { rec(seen) } else { Value::Null };
            assert_eq!(shelf, after["shelf"].get(KEY).cloned().unwrap_or(Value::Null), "{at}: shelf");
        }
    }
}

/// A shape the part does not know is refused, never guessed at.
#[test]
fn unknown_shapes_are_refused() {
    let r = rig();
    for q in [
        json!({ "timetable": { "q": "nope" } }),
        json!({ "timetable": { "q": "load", "extra": 1 } }),
        json!({ "timetable": { "q": "bySpace", "spaceId": 5 } }),
        json!({ "timetable": { "q": "bySpace", "spaceId": "{" } }),
        json!({ "timetable": { "q": "byWeekday", "weekday": 1 } }),
        json!({ "timetable": { "q": "byWeekday", "never": 1 } }),
    ] {
        assert!(r.m.query(Card::Circle, q.clone()).is_err(), "{q}");
    }
    let mut r = rig();
    for a in [
        json!({ "timetable": { "op": "add", "entry": "{}" } }),
        json!({ "timetable": { "op": "add", "entry": "{", "id": "x" } }),
        json!({ "timetable": { "op": "add", "entry": "{}", "id": "x", "keys": [5] } }),
        json!({ "timetable": { "op": "update", "patch": 5 } }),
        json!({ "timetable": { "op": "replace", "remote": [] } }),
        json!({ "timetable": { "op": "replace", "remote": "[", "spaceId": "\"s1\"" } }),
        json!({ "timetable": { "op": "save" } }),
        json!({ "timetable": { "op": "nope" } }),
    ] {
        assert!(r.m.act(Card::Circle, a.clone()).is_err(), "{a}");
    }
    assert_eq!(r.committed(), None);
}
