//! The Kreis timetables per group, against the web app's vectors
//! (circle-timetable.json; writer `scripts/native-shared/vectors/circle-timetable.ts`,
//! written before the web ran them on the core): card 11's part
//! `groupTimetable` replays every step through the JSON face as the web's
//! adapter calls it, and gives the same answers, stores the same bytes and
//! raises the same events.
//!
//! The rig plays the adapter's part: the ids the web drew (read off the
//! records it returned — the plan's id and the default grid before the
//! core runs, a new lesson's id when the core asks `rid`), the device's day
//! (recorded per step), the answers the core asks for (`{need}`: account
//! proof = the same id or both my own devices, `Date.parse` = V8's answers
//! for the stamps in the file), the events (the plans', the ticks' — on
//! every write of the ticks — and the pending queues'), and the pending
//! queues per line the web clears after a group's plans went.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::crypto;
use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-timetable.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const ROOMS: [&str; 2] = ["me1:a1", "me1:b1"];
const KEYS: [&str; 5] = [
    "aregoland_group_timetable",
    "aregoland_timetable_packed",
    "aregoland_timetable_week",
    "aregoland_group_timetable_pending_me1:a1",
    "aregoland_group_timetable_pending_me1:b1",
];
const PLANS: &str = "aregoland_group_timetable";
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;
const TIMETABLE_EVENT: &str = "aregoland-group-timetable-changed";
const PACKED_EVENT: &str = "aregoland-timetable-packed-changed";
const PENDING_EVENT: &str = "aregoland-circle-pending-changed";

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
    /// The id the web drew for a new lesson in this step.
    rid: String,
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let now = Arc::new(AtomicI64::new(0));
    let clock_now = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || clock_now.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, own: Vec::new(), rid: String::new() }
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

/// `JSON.stringify(v) ?? null` of a value the adapter holds.
fn text(v: Option<&Value>) -> Value {
    match v {
        Some(v) => Value::String(v.to_string()),
        None => Value::Null,
    }
}

/// JavaScript's truthiness of a JSON value (`None` = `undefined`).
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => false,
        Some(Value::String(t)) => !t.is_empty(),
        Some(Value::Number(n)) => n.as_f64() != Some(0.0),
        _ => true,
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
    /// `readLocalList("aregoland_group_timetable")`.
    fn list(&self) -> Vec<Value> {
        match self.seen(PLANS).and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
            Some(Value::Array(a)) => a,
            _ => Vec::new(),
        }
    }

    // The web's answers (see the file header).
    fn answer(&self, need: &Value) -> Value {
        let args: Vec<Option<Value>> = need["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|t| serde_json::from_str(t).unwrap())).collect();
        match need["fn"].as_str().unwrap() {
            "dateParse" => match v8_date_parse(args[0].as_ref().unwrap().as_str().unwrap()) {
                Some(ms) => json!(ms),
                None => Value::Null,
            },
            "accountProven" => {
                if !truthy(args[0].as_ref()) || !truthy(args[1].as_ref()) {
                    return Value::Bool(false);
                }
                if args[0] == args[1] {
                    return Value::Bool(true);
                }
                let own = |v: &Option<Value>| v.as_ref().and_then(Value::as_str).is_some_and(|id| self.own.iter().any(|o| o == id));
                Value::Bool(own(&args[0]) && own(&args[1]))
            }
            "rid" => {
                assert_eq!(args[0], Some(json!("tl")), "a lesson's id");
                Value::String(self.rid.clone())
            }
            other => panic!("no rule {other}"),
        }
    }
    /// A question or an action asked again until every answer is there.
    fn asking(&mut self, act: bool, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        loop {
            body["answers"] = Value::Object(answers.clone());
            let d = self.call(act, body.clone())?;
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
    fn call(&mut self, act: bool, body: Value) -> Result<Value, CoreError> {
        if act { self.m.act(Card::Circle, json!({ "groupTimetable": body })) } else { self.m.query(Card::Circle, json!({ "groupTimetable": body })) }
    }
    /// The pending queues after a group's plans went: entries of that group
    /// leave (`placeLocalList`: an empty list drops the key); each write
    /// announces the queues.
    fn clear_pending(&self, group: &str) -> Vec<&'static str> {
        let mut events = Vec::new();
        for room in ROOMS {
            let key = format!("aregoland_group_timetable_pending_{room}");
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
                events.push(PENDING_EVENT);
            }
        }
        events
    }
}

/// The record the web returned, as a value (for the ids it drew).
fn ret_record(st: &Value) -> Option<Value> {
    st["ret"].as_str().and_then(|t| serde_json::from_str::<Value>(t).ok()).filter(|v| v.is_object())
}

/// A writer's answer: the plan (JSON text) or `null`; its event when it stood.
fn written(d: Value, events: &mut Vec<&'static str>) -> Value {
    if !d.is_null() {
        events.push(TIMETABLE_EVENT);
    }
    d
}

fn step(r: &mut Rig, st: &Value, events: &mut Vec<&'static str>) -> Result<Value, Value> {
    let op = st["op"].as_str().unwrap();
    let args: Vec<Value> = serde_json::from_str(st["args"].as_str().unwrap()).unwrap();
    let arg = |k: usize| args.get(k).filter(|v| !v.is_null());
    // The caller's values as JSON text, in JavaScript's member order.
    let jargs = match Jv::parse(st["args"].as_str().unwrap()) {
        Some(Jv::Arr(a)) => a,
        _ => panic!("args"),
    };
    let jt = |k: usize| jargs.get(k).map(|v| Value::String(v.text())).unwrap_or(Value::Null);
    let day = st["day"].clone();
    let ret = match op {
        "raw" => {
            let key = r.key(st["key"].as_str().unwrap());
            match st["value"].as_str() {
                Some(t) => {
                    let big = "z".repeat(st["big"].as_u64().unwrap_or(0) as usize);
                    let t = t.replace("@BIG@", &big).replace("@DAY@", day.as_str().unwrap());
                    r.store.inner.put(&key, t.as_bytes()).unwrap()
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
        "tList" => thrown(r.call(false, json!({ "q": "list" })))?,
        "tLoad" => thrown(r.call(false, json!({ "q": "load", "groupId": args[0] })))?,
        "tCount" => Value::String(thrown(r.call(false, json!({ "q": "count", "groupId": args[0] })))?.to_string()),
        "tCreate" => {
            // The adapter draws the plan's id first, then the default grid
            // (`opts?.slots ?? defaultTimetableSlots()`).
            let made = ret_record(st);
            let opts = arg(3);
            let id = made.as_ref().map(|p| s(&p["id"])).unwrap_or_else(|| "tt-unused".into());
            let given = jargs.get(3).and_then(|o| o.get("slots")).filter(|v| !matches!(v, Jv::Null)).map(Jv::text);
            let drawn = st["ret"].as_str().and_then(Jv::parse).and_then(|p| p.get("slots").map(Jv::text));
            let slots = given.or(drawn).unwrap_or_else(|| "[]".into());
            let alternating = opts.and_then(|o| o.get("alternating")) == Some(&Value::Bool(true));
            let me = arg(2);
            let d = thrown(r.asking(true, json!({
                "op": "create", "groupId": args[0], "name": args[1], "deviceId": text(me.and_then(|m| m.get("deviceId"))),
                "alternating": alternating, "slots": slots, "id": id,
            })))?;
            written(d, events)
        }
        "tRename" => written(thrown(r.asking(true, json!({ "op": "rename", "planId": args[0], "name": args[1] })))?, events),
        "tSettings" => written(thrown(r.asking(true, json!({ "op": "settings", "planId": args[0], "patch": jt(1) })))?, events),
        "tSlots" => written(thrown(r.asking(true, json!({ "op": "slots", "planId": args[0], "slots": jt(1) })))?, events),
        "tLesson" => {
            // A new lesson's id: the one in the returned plan the plan had not before.
            let before: Vec<Value> = r
                .list()
                .into_iter()
                .find(|p| p.get("id") == Some(&args[0]))
                .and_then(|p| p.get("lessons").and_then(Value::as_array).cloned())
                .unwrap_or_default();
            r.rid = ret_record(st)
                .and_then(|p| p["lessons"].as_array().and_then(|ls| ls.iter().filter_map(|l| l.get("id").cloned()).find(|id| !before.iter().any(|b| b.get("id") == Some(id)))))
                .and_then(|v| v.as_str().map(str::to_string))
                .unwrap_or_else(|| "tl-unused".into());
            let apply = truthy(arg(2).and_then(|o| o.get("applyToSubject")));
            written(thrown(r.asking(true, json!({ "op": "lesson", "planId": args[0], "lesson": jt(1), "applyToSubject": apply })))?, events)
        }
        "tImage" => written(thrown(r.asking(true, json!({ "op": "image", "planId": args[0], "image": jt(1) })))?, events),
        "tDay" => written(thrown(r.asking(true, json!({ "op": "day", "planId": args[0], "weekday": jt(1), "patch": jt(2) })))?, events),
        "tSpace" => written(thrown(r.asking(true, json!({ "op": "space", "planId": args[0], "link": jt(1), "lessons": jt(2) })))?, events),
        "tRemoveLesson" => written(thrown(r.asking(true, json!({ "op": "removeLesson", "planId": args[0], "lessonId": args[1] })))?, events),
        "tRemove" => written(thrown(r.asking(true, json!({ "op": "remove", "planId": args[0] })))?, events),
        "tReceive" | "tSynced" => {
            let mut a = json!({ "op": "merge", "incoming": jt(0) });
            if op == "tReceive" {
                a["sender"] = args[1].clone();
            }
            let d = thrown(r.asking(true, a))?;
            if d["ok"].as_bool().unwrap() {
                events.push(TIMETABLE_EVENT);
            }
            d["ok"].clone()
        }
        "tRefused" => thrown(r.call(false, json!({ "q": "refused", "incoming": jt(0) })))?,
        "tFull" => thrown(r.call(false, json!({ "q": "full", "incoming": jt(0) })))?,
        "tWaits" => thrown(r.asking(false, json!({ "q": "waits", "incoming": jt(0), "sender": args[1] })))?,
        "tGroupRemove" => {
            let d = thrown(r.asking(true, json!({ "op": "removeGroup", "groupId": args[0], "day": day })))?;
            if d["packed"].as_bool().unwrap() {
                events.push(PACKED_EVENT);
            }
            let gone: Vec<Value> = serde_json::from_str(d["gone"].as_str().unwrap()).unwrap();
            if !gone.is_empty() {
                events.push(TIMETABLE_EVENT);
            }
            events.extend(r.clear_pending(args[0].as_str().unwrap()));
            Value::Null
        }
        "tMove" => {
            let d = thrown(r.asking(true, json!({ "op": "move", "from": args[0], "to": args[1] })))?;
            let n = d["n"].as_u64().unwrap();
            if n > 0 {
                events.push(TIMETABLE_EVENT);
            }
            Value::String(n.to_string())
        }
        "tDrop" => {
            let d = thrown(r.asking(true, json!({ "op": "drop", "id": jt(0), "day": day })))?;
            if d["packed"].as_bool().unwrap() {
                events.push(PACKED_EVENT);
            }
            if d["ok"].as_bool().unwrap() {
                events.push(TIMETABLE_EVENT);
            }
            d["ok"].clone()
        }
        "tPacked" => thrown(r.call(true, json!({ "op": "packed", "planId": args[0], "day": day })))?,
        "tSetPacked" => {
            let d = thrown(r.call(true, json!({ "op": "setPacked", "planId": args[0], "item": args[1], "packed": args[2], "day": day })))?;
            events.push(PACKED_EVENT);
            d
        }
        "tWeek" => Value::String(thrown(r.call(false, json!({ "q": "week", "planId": args[0] })))?.to_string()),
        "tSetWeek" => thrown(r.call(true, json!({ "op": "setWeek", "planId": args[0], "week": args[1] })))?,
        other => panic!("no op {other}"),
    };
    Ok(ret_text(op, ret))
}

/// What the file records of an answer: the adapter's return as JSON text.
fn ret_text(op: &str, v: Value) -> Value {
    match (op, v) {
        ("raw" | "full" | "identity" | "tGroupRemove", _) => Value::Null,
        (_, Value::Null) => Value::String("null".into()),
        (_, Value::Bool(b)) => Value::String(b.to_string()),
        (_, Value::String(t)) => rec(Some(t)),
        (_, other) => rec(Some(other.to_string())),
    }
}

#[test]
fn every_step_as_the_web_did_it() {
    let v = vectors();
    let mut steps = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let mut events = Vec::new();
            let ret = match step(&mut r, st, &mut events) {
                Ok(t) => t,
                Err(thrown) => thrown,
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            assert_eq!(json!(events), st["events"], "{at}: events");
            let after = &st["after"];
            for key in KEYS {
                assert_eq!(rec(r.committed(key)), after["store"][key], "{at}: stored {key}");
                let seen = r.seen(key);
                let shelf = if seen != r.committed(key) { rec(seen) } else { Value::Null };
                assert_eq!(shelf, after["shelf"].get(key).cloned().unwrap_or(Value::Null), "{at}: shelf {key}");
            }
            steps += 1;
        }
    }
    assert!(steps > 400, "the file holds {steps} steps");
}

/// A shape the part does not know is refused, never guessed at.
#[test]
fn unknown_shapes_are_refused() {
    let r = rig();
    for q in [
        json!({ "groupTimetable": { "q": "load" } }),
        json!({ "groupTimetable": { "q": "nope" } }),
        json!({ "groupTimetable": { "q": "list", "extra": 1 } }),
        json!({ "groupTimetable": { "q": "waits", "incoming": null } }),
        json!({ "groupTimetable": { "q": "refused", "incoming": {} } }),
        json!({ "groupTimetable": { "q": "week" } }),
    ] {
        assert!(r.m.query(Card::Circle, q.clone()).is_err(), "{q}");
    }
    let mut r = rig();
    for a in [
        json!({ "groupTimetable": { "op": "merge", "incoming": 5 } }),
        json!({ "groupTimetable": { "op": "create", "groupId": "g1" } }),
        json!({ "groupTimetable": { "op": "merge", "incoming": "{" } }),
        json!({ "groupTimetable": { "op": "create", "groupId": "g", "name": "n", "alternating": 1, "id": "x" } }),
        json!({ "groupTimetable": { "op": "lesson", "planId": "p", "lesson": "{}" } }),
        json!({ "groupTimetable": { "op": "setPacked", "planId": "p", "item": "i", "packed": true } }),
        json!({ "groupTimetable": { "op": "drop", "id": "\"p\"" } }),
        json!({ "groupTimetable": { "op": "merge", "incoming": null, "answers": [] } }),
    ] {
        assert!(r.m.act(Card::Circle, a.clone()).is_err(), "{a}");
    }
    assert_eq!(r.committed(PLANS), None);
}
