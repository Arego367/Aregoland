//! The Kreis budget, against the web app's vectors (circle-budget.json;
//! writer `scripts/native-shared/vectors/circle-budget.ts`, written before
//! the web ran them on the core): card 11's part `groupBudget` replays every
//! step through the JSON face as the web's adapter calls it, and gives the
//! same answers and stores the same bytes — the credit rules (`credit.rs`)
//! pinned through it.
//!
//! The rig plays the adapter's part: the local day the web hands in
//! (`today` of the step), the ids the web drew (read off the rows it
//! returned), the answers the core asks for (`{need}`: account proof = the
//! same id or both my own devices, `Date.parse` = V8's answers for the texts
//! in the file), and the pending queues per line the web clears after a
//! group's budget went.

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
    let p = format!("{}/../native/shared/generated/vectors/circle-budget.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const ROOMS: [&str; 2] = ["me1:a1", "me1:b1"];
const KEYS: [&str; 4] = ["aregoland_budget_config", "aregoland_budget_ledger", "aregoland_budget_pending_me1:a1", "aregoland_budget_pending_me1:b1"];
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;
const BUDGET_EVENT: &str = "aregoland-budget-changed";

/// What V8's `Date.parse` gives for the texts in the file that are not in
/// the `toISOString` form (measured with node 22; `None` = NaN).
fn v8_date_parse(s: &str) -> Option<f64> {
    match s {
        "Wed, 21 Oct 2026 11:30:00 GMT" => return Some(1_792_582_200_000.0),
        "Wed, 21 Oct 2026 12:30:00 GMT" => return Some(1_792_585_800_000.0),
        "+275760-09-13T00:00:00.000Z" => return Some(8.64e15),
        "1000" => return Some(-30_610_224_000_000.0),
        "z" | "kaputt" | "undefined" | "T" => return None,
        _ => {}
    }
    if let Some(day) = s.strip_suffix("T00:00:00Z") {
        return match day {
            "kaputt" | "undefined" | "" | "zzz" | "5" | "7" | "null" | "[object Object]" | "abc" | "2026-2-01" => None,
            other => unknown(&format!("{other}T00:00:00Z")),
        };
    }
    match parse_iso(s) {
        Some(ms) => Some(ms as f64),
        None => unknown(s),
    }
}

/// `localeCompare` (ICU) ranks V8 gives the texts a sort hands the web
/// (`[...texts].sort((a, b) => a.localeCompare(b))`, made with node).
fn v8_collate(texts: &str) -> Option<&'static str> {
    V8_COLLATE.iter().find(|(t, _)| *t == texts).map(|(_, r)| *r)
}

const V8_COLLATE: &[(&str, &str)] = &[
    (r#"["gb-b","gb-a","gb-ä","gb-Z","gb-_","gb-1"]"#, "[4,2,3,5,0,1]"),
];

/// A text the rig has no V8 answer for: noted, the test fails at its end.
static UNKNOWN: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn unknown(s: &str) -> Option<f64> {
    UNKNOWN.lock().unwrap().push(s.to_string());
    None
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

/// `fill`'s day `k` (see the writer).
fn fill_date(k: u64) -> String {
    format!("{}-{:02}-{:02}", 2026 + k / 336, (k % 336) / 28 + 1, k % 28 + 1)
}

/// A step's JSON text with its `"@FILL@"` written out.
fn filled(t: &str, st: &Value) -> String {
    let Some(f) = st.get("fill") else { return t.to_string() };
    let n = f["n"].as_u64().unwrap();
    let from = f.get("from").and_then(Value::as_u64).unwrap_or(0);
    let item = f["item"].as_str().unwrap();
    let rows: Vec<String> = (from..from + n).map(|k| item.replace("{i}", &k.to_string()).replace("{date}", &fill_date(k))).collect();
    t.replacen("\"@FILL@\"", &rows.join(","), 1)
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
    /// `readLocalList("aregoland_budget_ledger")`.
    fn ledger(&self) -> Vec<Value> {
        match self.seen("aregoland_budget_ledger").and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
            Some(Value::Array(a)) => a,
            _ => Vec::new(),
        }
    }

    // The web's answers (see the file header).
    fn answer(&self, need: &Value, drawn: &str) -> Value {
        let parsed = |v: &Value| v.as_str().map(|t| serde_json::from_str::<Value>(t).unwrap());
        let args: Vec<Option<Value>> = need["args"].as_array().unwrap().iter().map(parsed).collect();
        match need["fn"].as_str().unwrap() {
            "dateParse" => match v8_date_parse(args[0].as_ref().unwrap().as_str().unwrap()) {
                Some(ms) => json!(ms),
                None => Value::Null,
            },
            "collate" => {
                let arg = args[0].as_ref().unwrap();
                match v8_collate(&arg.to_string()) {
                    Some(r) => serde_json::from_str(r).unwrap(),
                    None => {
                        UNKNOWN.lock().unwrap().push(format!("collate {arg}"));
                        Value::Null
                    }
                }
            }
            "rid" => {
                assert_eq!(args[0].as_ref().unwrap(), "gbe");
                Value::String(drawn.to_string())
            }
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
    fn asking(&mut self, act: bool, mut body: Value, drawn: &str) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        loop {
            body["answers"] = Value::Object(answers.clone());
            let d = if act { self.m.act(Card::Circle, json!({ "groupBudget": body.clone() }))? } else { self.m.query(Card::Circle, json!({ "groupBudget": body.clone() }))? };
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        let k = s(&n["key"]);
                        assert!(!answers.contains_key(&k), "asked twice: {k}");
                        answers.insert(k, self.answer(n, drawn));
                    }
                }
                None => return Ok(d),
            }
        }
    }
    fn ask(&self, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Circle, json!({ "groupBudget": q }))
    }
    /// The pending queues after a group's budget went: entries of that group
    /// leave (`placeLocalList`: an empty list drops the key).
    fn clear_pending(&self, group: &str) {
        for room in ROOMS {
            let key = format!("aregoland_budget_pending_{room}");
            let items = match self.seen(&key).and_then(|t| Jv::parse(&t)) {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            };
            let rest: Vec<Jv> = items.iter().filter(|p| !p.get("item").and_then(|i| i.get("groupId")).is_some_and(|g| g.is_str(group))).cloned().collect();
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
}

/// The record the web returned, as a value (for the id it drew).
fn ret_record(st: &Value) -> Option<Value> {
    st["ret"].as_str().and_then(|t| serde_json::from_str::<Value>(t).ok()).filter(|v| v.is_object())
}

fn step(r: &mut Rig, st: &Value) -> Result<Value, Value> {
    let op = st["op"].as_str().unwrap();
    let event = |name: &str| st["events"].as_array().unwrap().iter().any(|e| e == name);
    let today = st["today"].clone();
    let text_of = |k: &str| st.get(k).and_then(Value::as_str).map(|t| Value::String(filled(t, st))).unwrap_or(Value::Null);
    let ret = match op {
        "raw" => {
            let key = r.key(st["key"].as_str().unwrap());
            match st["value"].as_str() {
                Some(t) => {
                    let big = "z".repeat(st["big"].as_u64().unwrap_or(0) as usize);
                    r.store.inner.put(&key, filled(t, st).replace("@BIG@", &big).as_bytes()).unwrap()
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
        "bGet" => thrown(r.ask(json!({ "q": "get", "groupId": st["groupId"], "memberDeviceId": st["member"] })))?,
        "bList" => thrown(r.ask(json!({ "q": "list", "groupId": st["groupId"] })))?,
        "bListAll" => thrown(r.ask(json!({ "q": "listAll" })))?,
        "bCount" => Value::String(thrown(r.ask(json!({ "q": "count", "groupId": st["groupId"] })))?.to_string()),
        "bLedger" | "bBalance" => {
            let at = st.get("at").cloned().unwrap_or(today);
            let q = if op == "bLedger" { "ledger" } else { "balance" };
            let d = thrown(r.asking(false, json!({ "q": q, "groupId": st["groupId"], "memberDeviceId": st["member"], "at": at }), ""))?;
            match d {
                Value::Object(o) => json!({ "number": o["nonFinite"] }),
                Value::String(t) if op == "bBalance" => Value::String(Value::String(t).to_string()),
                Value::Number(n) => Value::String(n.to_string()),
                other => other,
            }
        }
        "bSet" => {
            let d = thrown(r.asking(true, json!({ "op": "set", "input": st["input"], "today": today }), ""))?;
            assert_eq!(!d.is_null(), event(BUDGET_EVENT), "event");
            d
        }
        "bMigrate" => {
            let d = thrown(r.asking(true, json!({ "op": "migrate", "groupId": st["groupId"], "memberDeviceId": st["member"] }), ""))?;
            assert_eq!(!d.is_null(), event(BUDGET_EVENT), "event");
            d
        }
        "bAdd" => {
            let drawn = ret_record(st).map(|e| s(&e["id"])).unwrap_or_else(|| "gbe-unused".into());
            let d = thrown(r.asking(true, json!({ "op": "add", "input": st["input"], "today": today }), &drawn))?;
            assert_eq!(!d.is_null(), event(BUDGET_EVENT), "event");
            d
        }
        "bRemove" => {
            let id = match st["at"].as_u64() {
                Some(i) => r.ledger().get(i as usize).and_then(|e| e.get("id")).cloned().unwrap_or(Value::Null),
                None => st["id"].clone(),
            };
            let id = if id.is_null() { Value::Null } else { Value::String(id.to_string()) };
            let d = thrown(r.asking(true, json!({ "op": "remove", "id": id, "owner": Value::String(st["owner"].to_string()) }), ""))?;
            assert_eq!(!d.is_null(), event(BUDGET_EVENT), "event");
            d
        }
        "bReceive" | "bSynced" => {
            let mut a = json!({ "op": if op == "bReceive" { "receive" } else { "synced" }, "kind": st["kind"], "item": text_of("item") });
            if op == "bReceive" {
                a["sender"] = st["sender"].clone();
            }
            let d = thrown(r.asking(true, a, ""))?;
            assert_eq!(d.as_bool().unwrap(), event(BUDGET_EVENT), "event");
            d
        }
        "bCovered" => {
            let item = match st["at"].as_u64() {
                Some(i) => Value::String(r.ledger()[i as usize].to_string()),
                None => text_of("item"),
            };
            thrown(r.asking(false, json!({ "q": "covered", "kind": st["kind"], "item": item }), ""))?
        }
        "bMalformed" | "bEntryMalformed" => {
            let kind = if op == "bMalformed" { st["kind"].clone() } else { json!("entry") };
            thrown(r.asking(false, json!({ "q": "malformed", "kind": kind, "item": text_of("item") }), ""))?
        }
        "bGroupRemove" => {
            let d = thrown(r.asking(true, json!({ "op": "removeGroup", "groupId": st["groupId"] }), ""))?;
            assert_eq!(d["touched"].as_bool().unwrap(), event(BUDGET_EVENT), "event");
            r.clear_pending(st["groupId"].as_str().unwrap());
            Value::Null
        }
        "bMove" => {
            let d = thrown(r.asking(true, json!({ "op": "move", "from": st["from"], "to": st["to"] }), ""))?;
            let n = d["n"].as_u64().unwrap();
            assert_eq!(n > 0, event(BUDGET_EVENT), "event");
            Value::String(n.to_string())
        }
        other => panic!("no op {other}"),
    };
    Ok(ret)
}

/// What the file records of an answer: the adapter's return as JSON text.
fn ret_text(op: &str, v: Value) -> Value {
    match (op, v) {
        ("raw" | "full" | "identity" | "bGroupRemove", _) => Value::Null,
        (_, Value::Null) => Value::String("null".into()),
        (_, Value::Bool(b)) => Value::String(b.to_string()),
        (_, Value::String(t)) => rec(Some(t)),
        (_, o @ Value::Object(_)) => o,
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
            let unknown = std::mem::take(&mut *UNKNOWN.lock().unwrap());
            assert!(unknown.is_empty(), "{at}: the rig knows no V8 answer for {unknown:?}");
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
        json!({ "groupBudget": { "q": "get" } }),
        json!({ "groupBudget": { "q": "nope" } }),
        json!({ "groupBudget": { "q": "listAll", "extra": 1 } }),
        json!({ "groupBudget": { "q": "ledger", "groupId": "g", "memberDeviceId": "m" } }),
        json!({ "groupBudget": { "q": "covered", "kind": "entry", "item": {} } }),
        json!({ "groupBudget": { "q": "balance", "groupId": "g", "memberDeviceId": "m", "at": 5 } }),
    ] {
        assert!(r.m.query(Card::Circle, q.clone()).is_err(), "{q}");
    }
    let mut r = rig();
    for a in [
        json!({ "groupBudget": { "op": "set", "input": 5, "today": "2026-10-21" } }),
        json!({ "groupBudget": { "op": "set", "input": "{}" } }),
        json!({ "groupBudget": { "op": "add", "input": "{", "today": "2026-10-21" } }),
        json!({ "groupBudget": { "op": "receive", "kind": "entry", "item": "{}" } }),
        json!({ "groupBudget": { "op": "move", "from": "a" } }),
        json!({ "groupBudget": { "op": "dropConfig", "key": 5 } }),
        json!({ "groupBudget": { "op": "remove", "id": "\"x\"", "owner": "\"y\"", "answers": [] } }),
    ] {
        assert!(r.m.act(Card::Circle, a.clone()).is_err(), "{a}");
    }
    assert_eq!(r.committed("aregoland_budget_ledger"), None);
    assert_eq!(r.committed("aregoland_budget_config"), None);
}
