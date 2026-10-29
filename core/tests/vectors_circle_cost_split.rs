//! „Kosten teilen", against the web app's vectors (circle-cost-split.json;
//! writer `scripts/native-shared/vectors/circle-cost-split.ts`, written
//! before the web ran them on the core): card 11's part `costSplit` replays
//! every step through the JSON face as the web's adapter calls it, and gives
//! the same answers and stores the same bytes.
//!
//! The rig plays the adapter's part: the ids the web drew (`rid`, read off
//! the records it returned), the answers the core asks for (`{need}`:
//! account proof = the same id or both my own devices, `Date.parse` = V8's
//! answers for the stamps in the file), the events it fires on the core's
//! answers, and the pending queues per line the web clears after a group's
//! items went.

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
    let p = format!("{}/../native/shared/generated/vectors/circle-cost-split.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const ROOMS: [&str; 2] = ["me1:a1", "me1:b1"];
const KEYS: [&str; 4] = [EXP, STL, "aregoland_cost_pending_me1:a1", "aregoland_cost_pending_me1:b1"];
const EXP: &str = "aregoland_cost_expenses";
const STL: &str = "aregoland_cost_settlements";
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;
const COST_EVENT: &str = "aregoland-cost-changed";

/// What V8's `Date.parse` gives for the stamps in the file that are not in
/// the `toISOString` form (measured with node; `None` = NaN).
fn v8_date_parse(s: &str) -> Option<f64> {
    match s {
        "Wed, 21 Oct 2026 11:30:00 GMT" => return Some(1_792_582_200_000.0),
        "z" | "kaputt" | "" => return None,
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
    /// The id the web drew in this step (`rid`).
    rid: Option<String>,
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let now = Arc::new(AtomicI64::new(0));
    let clock_now = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || clock_now.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, own: Vec::new(), rid: None }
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
    /// `readLocalList(key)`.
    fn list(&self, key: &str) -> Vec<Value> {
        match self.seen(key).and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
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
            // The id the web drew (read off the record it returned).
            "rid" => Value::String(self.rid.clone().expect("an id asked for where the web drew none")),
            other => panic!("no rule {other}"),
        }
    }
    /// A question or an action asked again until every answer is there.
    fn asking(&mut self, act: bool, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        loop {
            body["answers"] = Value::Object(answers.clone());
            let d = if act { self.m.act(Card::Circle, json!({ "costSplit": body.clone() }))? } else { self.m.query(Card::Circle, json!({ "costSplit": body.clone() }))? };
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
        self.m.query(Card::Circle, json!({ "costSplit": q }))
    }
    /// The pending queues after a group's items went: entries of that group
    /// leave (`p.item?.groupId !== groupId`; `placeLocalList`: an empty list
    /// drops the key).
    fn clear_pending(&self, group: &str) {
        for room in ROOMS {
            let key = format!("aregoland_cost_pending_{room}");
            let items = match self.seen(&key).and_then(|t| Jv::parse(&t)) {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            };
            let rest: Vec<Jv> = items.iter().filter(|e| !e.get("item").and_then(|i| i.get("groupId")).is_some_and(|g| g.is_str(group))).cloned().collect();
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
    fn pick(&self, st: &Value, key: &str) -> String {
        match st["at"].as_u64() {
            Some(i) => self.list(key).get(i as usize).and_then(|r| r.get("id")).and_then(Value::as_str).unwrap_or("").to_string(),
            None => s(&st["id"]),
        }
    }
}

/// The record the web returned, as a value (for the id it drew).
fn ret_record(st: &Value) -> Option<Value> {
    st["ret"].as_str().and_then(|t| serde_json::from_str::<Value>(t).ok()).filter(|v| v.is_object())
}

/// A long stored list without its text in the file (`many` in the writer).
fn many(st: &Value) -> String {
    let each: Vec<&str> = st["each"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
    let mut items: Vec<String> = (0..st["n"].as_u64().unwrap() as usize).map(|i| each[i % each.len()].replace("@I@", &i.to_string())).collect();
    if let Some(t) = st["tail"].as_str() {
        items.push(t.to_string());
    }
    format!("[{}]", items.join(","))
}

fn step(r: &mut Rig, st: &Value) -> Result<Value, Value> {
    let op = st["op"].as_str().unwrap();
    let event = |name: &str| st["events"].as_array().unwrap().iter().any(|e| e == name);
    // The web announces only what it holds: a record back, or `null`.
    let announced = |d: &Value| assert_eq!(!d.is_null(), event(COST_EVENT), "event");
    r.rid = None;
    let ret = match op {
        "raw" => {
            let key = r.key(st["key"].as_str().unwrap());
            if st.get("each").is_some() {
                r.store.inner.put(&key, many(st).as_bytes()).unwrap()
            } else {
                match st["value"].as_str() {
                    Some(t) => {
                        let big = "z".repeat(st["big"].as_u64().unwrap_or(0) as usize);
                        r.store.inner.put(&key, t.replace("@BIG@", &big).as_bytes()).unwrap()
                    }
                    None => r.store.inner.remove(&key).unwrap(),
                }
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
        "cLoad" => thrown(r.ask(json!({ "q": "load", "groupId": st["groupId"] })))?,
        "cSettle" => thrown(r.ask(json!({ "q": "settlements", "groupId": st["groupId"] })))?,
        "cClaimed" => thrown(r.ask(json!({ "q": "claimed", "groupId": st["groupId"] })))?,
        "cDebts" => thrown(r.ask(json!({ "q": "debts", "groupId": st["groupId"] })))?,
        "cList" => thrown(r.ask(json!({ "q": "list", "kind": st["kind"] })))?,
        "cCount" => {
            let n = thrown(r.ask(json!({ "q": "count", "groupId": st["groupId"] })))?;
            Value::String(n.to_string())
        }
        "cName" => thrown(r.ask(json!({ "q": "name", "groupId": st["groupId"], "deviceId": st["deviceId"] })))?,
        "cSplit" => thrown(r.ask(json!({ "q": "split", "amount": st["amount"], "weights": st["weights"] })))?,
        "cSplitExpense" => thrown(r.ask(json!({ "q": "splitExpense", "expense": st["expense"] })))?,
        "cCreate" => {
            r.rid = Some(ret_record(st).map(|e| s(&e["id"])).unwrap_or_else(|| "exp-unused".into()));
            let me = parsed(&st["me"]).unwrap();
            let d = thrown(r.asking(true, json!({ "op": "create", "groupId": st["groupId"], "input": st["input"], "deviceId": text(me.get("deviceId")) })))?;
            announced(&d);
            d
        }
        "cClaim" => {
            r.rid = Some(ret_record(st).map(|e| s(&e["id"])).unwrap_or_else(|| "stl-unused".into()));
            let me = parsed(&st["me"]).unwrap();
            let d = thrown(r.asking(true, json!({
                "op": "claim", "groupId": st["groupId"], "from": st["from"], "to": st["to"], "amount": st["amount"], "deviceId": text(me.get("deviceId")),
            })))?;
            announced(&d);
            d
        }
        "cRemove" | "cConfirm" | "cRetract" => {
            let (name, key) = match op {
                "cRemove" => ("remove", EXP),
                "cConfirm" => ("confirm", STL),
                _ => ("retract", STL),
            };
            let id = r.pick(st, key);
            let d = thrown(r.asking(true, json!({ "op": name, "id": id })))?;
            announced(&d);
            d
        }
        "cRefusal" => {
            let mut q = json!({ "q": "refusal", "kind": st["kind"], "item": st["item"] });
            if !st["sender"].is_null() {
                q["sender"] = st["sender"].clone();
            }
            match thrown(r.asking(false, q))? {
                // `JSON.stringify` of the web's answer.
                Value::String(w) => Value::String(Value::String(w).to_string()),
                other => other,
            }
        }
        "cCovered" => thrown(r.asking(false, json!({ "q": "covered", "kind": st["kind"], "item": st["item"] })))?,
        "cReceive" | "cSynced" => {
            let mut a = json!({ "op": "merge", "kind": st["kind"], "item": st["item"] });
            if op == "cReceive" {
                a["sender"] = st["sender"].clone();
            }
            let d = thrown(r.asking(true, a))?;
            let ok = d["ok"].as_bool().unwrap();
            assert_eq!(ok, event(COST_EVENT), "event");
            assert_eq!(ok, d["clean"].is_string(), "the clean item to mirror");
            d["ok"].clone()
        }
        "cGroupRemove" => {
            let d = thrown(r.asking(true, json!({ "op": "removeGroup", "groupId": st["groupId"] })))?;
            let gone = |k: &str| serde_json::from_str::<Vec<Value>>(d[k].as_str().unwrap()).unwrap().len();
            assert_eq!(gone("expenses") + gone("settlements") > 0, event(COST_EVENT), "event");
            r.clear_pending(st["groupId"].as_str().unwrap());
            d["receipts"].clone()
        }
        "cMove" => {
            let d = thrown(r.asking(true, json!({ "op": "move", "from": st["from"], "to": st["to"] })))?;
            let n = d["n"].as_u64().unwrap();
            assert_eq!(n > 0, event(COST_EVENT), "event");
            Value::String(n.to_string())
        }
        other => panic!("no op {other}"),
    };
    Ok(ret)
}

/// What the file records of an answer: the adapter's return as JSON text.
fn ret_text(op: &str, v: Value) -> Value {
    match (op, v) {
        ("raw" | "full" | "identity", _) => Value::Null,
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
            steps += 1;
        }
    }
    assert!(steps > 300, "the file holds every step");
}

/// A shape the part does not know is refused, never guessed at.
#[test]
fn unknown_shapes_are_refused() {
    let r = rig();
    for q in [
        json!({ "costSplit": { "q": "load" } }),
        json!({ "costSplit": { "q": "nope" } }),
        json!({ "costSplit": { "q": "list", "kind": "expense", "extra": 1 } }),
        json!({ "costSplit": { "q": "refusal", "item": null } }),
        json!({ "costSplit": { "q": "covered", "kind": "expense", "item": {} } }),
        json!({ "costSplit": { "q": "split", "amount": "1", "weights": "[]" } }),
        json!({ "costSplit": { "q": "splitExpense", "expense": "{" } }),
    ] {
        assert!(r.m.query(Card::Circle, q.clone()).is_err(), "{q}");
    }
    let mut r = rig();
    for a in [
        json!({ "costSplit": { "op": "merge", "kind": "expense", "item": 5 } }),
        json!({ "costSplit": { "op": "create", "groupId": "g1" } }),
        json!({ "costSplit": { "op": "merge", "kind": "expense", "item": "{" } }),
        json!({ "costSplit": { "op": "create", "groupId": "g1", "input": "{\"amountCents\":5,\"participants\":[],\"note\":\"x\"}", "answers": [] } }),
        json!({ "costSplit": { "op": "remove", "id": 5 } }),
        json!({ "costSplit": { "op": "claim", "groupId": "g", "amount": "{" } }),
    ] {
        assert!(r.m.act(Card::Circle, a.clone()).is_err(), "{a}");
    }
    assert_eq!(r.committed(EXP), None);
}
