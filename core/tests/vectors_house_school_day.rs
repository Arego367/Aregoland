//! Card 11's part `school` (a house's school day, 4459c) against the web
//! app's vectors (house-school-day.json; writer
//! `scripts/native-shared/vectors/house-school-day.ts`, written before
//! `school-schedule.ts` ran on the core): every step replays through the
//! JSON face as the adapter calls it — the ids it drew, the weekday of a
//! date on the device's calendar, the `keepLocal` rule asked for the places
//! the core names, `localeCompare` beyond ASCII answered — and gives the
//! same answers and stores the same bytes in all three records.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::crypto;
use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-school-day.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const KEYS: [&str; 3] = ["aregoland_child_schedule_configs", "aregoland_school_holidays", "aregoland_timetable_entries"];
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
    // The steps hold each argument as its JSON text already.
    st.get(k).cloned().unwrap_or(Value::Null)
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
        assert!(date == "kaputt" || date.is_empty(), "the rig knows no weekday for {date:?}");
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


/// ICU root order for the texts the file carries beyond ASCII: base letters
/// first (an accent and the case do not count), then accents, then lower
/// before upper case — what `localeCompare` answers for them.
fn icu_key(s: &str) -> (String, Vec<u8>, Vec<u8>) {
    let mut base = String::new();
    let (mut accent, mut case) = (Vec::new(), Vec::new());
    for c in s.chars() {
        let (b, a) = match c {
            'Ä' => ('a', 1),
            'ä' => ('a', 1),
            c if c.is_ascii() => (c.to_ascii_lowercase(), 0),
            other => panic!("the rig knows no collation for {other:?}"),
        };
        base.push(b);
        accent.push(a);
        case.push(c.is_uppercase() as u8);
    }
    (base, accent, case)
}

impl Rig {
    fn key(&self, k: &str) -> LocalKey {
        LocalKey::known(k).unwrap()
    }
    fn committed(&self, k: &str) -> Option<String> {
        self.store.get_committed(&self.key(k)).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn seen(&self, k: &str) -> Option<String> {
        self.store.get(&self.key(k)).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn ask(&self, q: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        for _ in 0..4 {
            let mut q = q.clone();
            q["answers"] = Value::Object(answers.clone());
            let done = self.m.query(Card::Circle, json!({ "school": q }))?;
            let Some(need) = done.get("need").filter(|_| done.is_object()) else { return Ok(done) };
            for n in need.as_array().unwrap() {
                assert_eq!(n["fn"], "collate", "{n}");
                let texts: Vec<String> = serde_json::from_str(n["args"][0].as_str().unwrap()).unwrap();
                let mut sorted = texts.clone();
                sorted.sort_by_key(|t| icu_key(t));
                sorted.dedup();
                let ranks: Vec<Value> = texts.iter().map(|t| json!(sorted.iter().position(|x| x == t).unwrap())).collect();
                answers.insert(n["key"].as_str().unwrap().to_string(), Value::Array(ranks));
            }
        }
        panic!("asked four times")
    }
    fn read(&self, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Circle, json!({ "school": q }))
    }
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Circle, json!({ "school": a }))
    }
    /// `loadX()[0].id` as the adapter hands it (`jsonOrNull`).
    fn first_id(&self, q: &str) -> Value {
        let all: Value = serde_json::from_str(self.read(json!({ "q": q })).unwrap().as_str().unwrap()).unwrap();
        Value::String(all[0]["id"].to_string())
    }
}

/// The text a step carries (`null` = absent: `JSON.stringify(undefined ?? null)`).
fn text_or_null(st: &Value, k: &str) -> String {
    st.get(k).and_then(Value::as_str).unwrap_or("null").to_string()
}

/// The id the web drew, off the record it returned (drawn also when it threw).
fn drawn(st: &Value) -> String {
    st["ret"].as_str().and_then(|t| serde_json::from_str::<Value>(t).ok()).map(|v| v["id"].as_str().unwrap().to_string()).unwrap_or_else(|| "id-unused".into())
}

/// One step as the adapter runs it: its answer (or the TypeError) and, for
/// a `keepLocal` sync, the ids the rule was asked for.
fn step(r: &mut Rig, st: &Value, asked: &mut Option<Vec<Value>>) -> Result<Value, Value> {
    let op = st["op"].as_str().unwrap();
    Ok(match op {
        "seed" => {
            let k = r.key(st["key"].as_str().unwrap());
            match st["raw"].as_str() {
                Some(t) => r.store.inner.put(&k, t.as_bytes()).unwrap(),
                None => r.store.inner.remove(&k).unwrap(),
            }
            Value::Null
        }
        "full" | "notFull" => {
            let on = op == "full";
            r.store.full.store(on, Ordering::SeqCst);
            if !on {
                r.store.shelf.lock().unwrap().clear();
            }
            Value::Null
        }
        "loadConfigs" | "loadHolidays" => thrown(r.read(json!({ "q": op })))?,
        "saveConfigs" => thrown(r.act(json!({ "op": "saveConfigs", "text": st["configs"] })))?,
        "saveHolidays" => thrown(r.act(json!({ "op": "saveHolidays", "text": st["holidays"] })))?,
        "saveLessons" => thrown(r.m.act(Card::Circle, json!({ "timetable": { "op": "save", "text": st["lessons"] } })))?,
        "addConfig" | "addHoliday" => {
            let entry = text_or_null(st, if op == "addConfig" { "config" } else { "holiday" });
            thrown(r.act(json!({ "op": op, "entry": entry, "keys": keys_of(&entry, None), "id": drawn(st) })))?
        }
        "updateConfig" | "updateHoliday" | "updateFirst" | "updateFirstHoliday" => {
            let (real, id) = match op {
                "updateFirst" => ("updateConfig", r.first_id("loadConfigs")),
                "updateFirstHoliday" => ("updateHoliday", r.first_id("loadHolidays")),
                o => (o, js_arg(st, "id")),
            };
            let patch = text_or_null(st, "patch");
            let keys = if patch == "null" { Value::Null } else { keys_of(&patch, None) };
            thrown(r.act(json!({ "op": real, "id": id, "patch": patch, "keys": keys })))?;
            Value::Null
        }
        "deleteHoliday" => {
            thrown(r.act(json!({ "op": "deleteHoliday", "id": js_arg(st, "id") })))?;
            Value::Null
        }
        "configByChild" => thrown(r.read(json!({ "q": op, "childId": js_arg(st, "childId"), "spaceId": js_arg(st, "spaceId") })))?,
        "configsBySpace" | "holidaysBySpace" => thrown(r.read(json!({ "q": op, "spaceId": js_arg(st, "spaceId") })))?,
        "holidayForDate" => thrown(r.read(json!({ "q": op, "spaceId": js_arg(st, "spaceId"), "date": js_arg(st, "date") })))?,
        "summary" => thrown(r.read(json!({ "q": "summary", "config": js_arg(st, "config") })))?,
        "replaceHolidays" => {
            thrown(r.act(json!({ "op": op, "spaceId": js_arg(st, "spaceId"), "remote": js_arg(st, "remote") })))?;
            Value::Null
        }
        "replaceConfigs" => {
            let args = json!({ "spaceId": js_arg(st, "spaceId"), "remote": js_arg(st, "remote") });
            let mut a = json!({ "op": "replaceConfigs" });
            a["spaceId"] = args["spaceId"].clone();
            a["remote"] = args["remote"].clone();
            if let Some(keep) = st.get("keep") {
                let keep: Vec<Value> = serde_json::from_str(keep.as_str().unwrap()).unwrap();
                *asked = Some(Vec::new());
                let mut q = json!({ "q": "configsKeep" });
                q["spaceId"] = args["spaceId"].clone();
                q["remote"] = args["remote"].clone();
                let places = thrown(r.read(q))?;
                let places = places.as_array().unwrap().clone();
                let all: Value = if places.is_empty() { json!([]) } else { serde_json::from_str(r.read(json!({ "q": "loadConfigs" })).unwrap().as_str().unwrap()).unwrap() };
                let mut answers = Vec::new();
                for p in places {
                    let id = all[p.as_u64().unwrap() as usize].get("id").cloned().unwrap_or(Value::Null);
                    let id = if id.is_null() { Value::Null } else { id };
                    answers.push(Value::Bool(keep.contains(&id)));
                    asked.as_mut().unwrap().push(id);
                }
                a["keep"] = Value::Array(answers);
            }
            thrown(r.act(a))?;
            Value::Null
        }
        "dayPlan" => {
            let mut q = json!({ "q": "dayPlan", "childId": js_arg(st, "childId"), "date": js_arg(st, "date"), "spaceId": js_arg(st, "spaceId") });
            let date: String = serde_json::from_str(st["date"].as_str().unwrap()).unwrap();
            match js_day(&date) {
                Some(0) | Some(6) => {}
                Some(d) => q["weekday"] = Value::String(d.to_string()),
                None => q["never"] = Value::Bool(true),
            }
            thrown(r.ask(q))?
        }
        other => panic!("no op {other}"),
    })
}

/// What the file records of an answer: the adapter's return as JSON text.
fn ret_text(op: &str, v: Value) -> Value {
    match (op, v) {
        ("seed" | "full" | "notFull" | "saveConfigs" | "saveHolidays" | "saveLessons" | "updateConfig" | "updateHoliday" | "updateFirst" | "updateFirstHoliday" | "deleteHoliday" | "replaceConfigs" | "replaceHolidays", _) => Value::Null,
        (_, Value::Null) => Value::Null,
        (_, Value::String(t)) => rec(Some(t)),
        (_, other) => panic!("{op}: {other}"),
    }
}

#[test]
fn every_step_as_the_web_did_it() {
    let v = vectors();
    let mut n = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let mut asked = None;
            let ret = match step(&mut r, st, &mut asked) {
                Ok(t) => ret_text(op, t),
                Err(thrown) => thrown,
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            if let Some(asked) = asked {
                let want = st.get("asked").or_else(|| st.get("in").and_then(|i| i.get("asked"))).cloned().unwrap_or(json!([]));
                assert_eq!(Value::Array(asked), want, "{at}: the rule asked");
            }
            let after = &st["after"];
            for key in KEYS {
                assert_eq!(rec(r.committed(key)), after["store"][key], "{at}: stored {key}");
                let seen = r.seen(key);
                let shelf = if seen != r.committed(key) { rec(seen) } else { Value::Null };
                assert_eq!(shelf, after["shelf"].get(key).cloned().unwrap_or(Value::Null), "{at}: shelf {key}");
            }
            n += 1;
        }
    }
    assert!(n >= 180, "only {n} steps");
}

/// A shape the part does not know is refused, never guessed at.
#[test]
fn unknown_shapes_are_refused() {
    let r = rig();
    for q in [
        json!({ "school": { "q": "nope" } }),
        json!({ "school": { "q": "loadConfigs", "extra": 1 } }),
        json!({ "school": { "q": "configsBySpace", "spaceId": 5 } }),
        json!({ "school": { "q": "configsBySpace", "spaceId": "{" } }),
        json!({ "school": { "q": "dayPlan", "never": 1 } }),
    ] {
        assert!(r.m.query(Card::Circle, q.clone()).is_err(), "{q}");
    }
    let mut r = rig();
    for a in [
        json!({ "school": { "op": "addConfig", "entry": "{}" } }),
        json!({ "school": { "op": "addConfig", "entry": "{", "id": "x" } }),
        json!({ "school": { "op": "replaceConfigs", "spaceId": "\"s\"", "remote": "[]", "keep": [1] } }),
        json!({ "school": { "op": "replaceConfigs", "spaceId": "\"s\"", "remote": "[]", "keep": [true] } }),
        json!({ "school": { "op": "saveHolidays" } }),
        json!({ "school": { "op": "nope" } }),
    ] {
        assert!(r.m.act(Card::Circle, a.clone()).is_err(), "{a}");
    }
    for key in KEYS {
        assert_eq!(r.committed(key), None);
    }
}
