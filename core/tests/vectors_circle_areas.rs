//! The Kreis area stores, against the web app's vectors (circle-areas.json;
//! writer `scripts/native-shared/vectors/circle-areas.ts`, written before the
//! web ran them on the core): card 11's parts `pinboard` and `bring` replay
//! every step through the JSON face as the web's adapters call them, and
//! give the same answers and store the same bytes.
//!
//! The rig plays the adapters' part: the ids the web drew (read off the
//! records it returned), the answers the core asks for (`{need}`: account
//! proof = the same id or both my own devices, `Date.parse` = V8's answers
//! for the stamps in the file), the link check (`new URL`, `http:`/`https:`),
//! the group's member list from `aregoland_group_members`, and the pending
//! queues per line the web clears after a group's records went.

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
    let p = format!("{}/../native/shared/generated/vectors/circle-areas.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const R1: &str = "me1:a1";
const KEYS: [&str; 4] = ["aregoland_pinboard", "aregoland_bring_lists", "aregoland_pinboard_pending_me1:a1", "aregoland_bring_pending_me1:a1"];
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;
const PINBOARD_EVENT: &str = "aregoland-pinboard-changed";
const BRING_EVENT: &str = "aregoland-bring-changed";

/// What V8's `Date.parse` gives for the stamps in the file that are not in
/// the `toISOString` form (measured with node; `None` = NaN).
fn v8_date_parse(s: &str) -> Option<f64> {
    match s {
        "Wed, 21 Oct 2026 11:30:00 GMT" => return Some(1_792_582_200_000.0),
        "2026-10-21T24:00:00.000Z" => return Some(1_792_627_200_000.0),
        "2026-10-21T11:00:00.000z" => return Some(1_792_580_400_000.0),
        "z" | "kaputt" | "a" | "b" | "c" => return None,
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

/// `safePinboardLink(raw)`: trimmed, at most 2048, `new URL` with an
/// `http:`/`https:` protocol (the WHATWG parser's answers for the links in
/// the file).
fn safe_link(raw: Option<&Value>) -> Option<Value> {
    let link = raw?.as_str()?.trim();
    if link.is_empty() || link.encode_utf16().count() > 2048 {
        return None;
    }
    let rest = link.strip_prefix("https://").or_else(|| link.strip_prefix("http://"))?;
    let host = rest.split('/').next().unwrap_or("");
    (!host.is_empty() && !host.contains(' ')).then(|| Value::String(link.to_string()))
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
            other => panic!("no rule {other}"),
        }
    }
    /// A question or an action asked again until every answer is there.
    fn asking(&mut self, act: bool, part: &str, mut body: Value) -> Result<Value, CoreError> {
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
    fn ask(&self, part: &str, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Circle, json!({ part: q }))
    }
    fn members_of(&self, group: Option<&Value>) -> Vec<Value> {
        let Some(Value::String(g)) = group else { return Vec::new() };
        let all: Value = self.seen("aregoland_group_members").and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
        all.get(g).and_then(Value::as_array).map(|ms| ms.iter().map(|m| text(m.get("deviceId"))).collect()).unwrap_or_default()
    }
    /// The pending queue of `R1` after a group's records went: entries of
    /// that group leave (`placeLocalList`: an empty list drops the key).
    fn clear_pending(&self, prefix: &str, group: &str) {
        let key = format!("{prefix}{R1}");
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
        }
    }
    fn pick(&self, key: &str, st: &Value) -> String {
        match st["at"].as_u64() {
            Some(i) => self.list(key).get(i as usize).and_then(|r| r.get("id")).and_then(Value::as_str).unwrap_or("").to_string(),
            None => s(&st["id"]),
        }
    }
    fn pick_item(&self, st: &Value) -> String {
        match st["itemAt"].as_u64() {
            Some(k) => s(&self.list("aregoland_bring_lists")[st["at"].as_u64().unwrap() as usize]["items"][k as usize]["id"]),
            None => s(&st["item"]),
        }
    }
}

/// The record the web returned, as a value (for the ids it drew).
fn ret_record(st: &Value) -> Option<Value> {
    st["ret"].as_str().and_then(|t| serde_json::from_str::<Value>(t).ok()).filter(|v| v.is_object())
}

fn step(r: &mut Rig, st: &Value) -> Result<Value, Value> {
    let op = st["op"].as_str().unwrap();
    let event = |name: &str| st["events"].as_array().unwrap().iter().any(|e| e == name);
    let ret = match op {
        "raw" => {
            let key = r.key(st["key"].as_str().unwrap());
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
                r.store.shelf.lock().unwrap().clear();
            }
            Value::Null
        }
        "identity" => {
            r.own = std::iter::once(s(&st["deviceId"])).chain(st["linked"].as_array().unwrap().iter().map(s)).collect();
            Value::Null
        }
        // ── Pinnwand ──
        "pLoad" => thrown(r.ask("pinboard", json!({ "q": "load", "groupId": st["groupId"] })))?,
        "pCount" => {
            let n = thrown(r.ask("pinboard", json!({ "q": "count", "groupId": st["groupId"] })))?;
            Value::String(n.to_string())
        }
        "pAdd" => {
            let input = parsed(&st["input"]).unwrap();
            let me = parsed(&st["me"]).unwrap();
            let link = input.get("link").and_then(Value::as_str).map(str::trim).filter(|l| !l.is_empty());
            if link.is_some() && safe_link(input.get("link")).is_none() {
                Value::Null
            } else {
                let id = ret_record(st).map(|e| s(&e["id"])).unwrap_or_else(|| "pin-unused".into());
                let d = thrown(r.asking(true, "pinboard", json!({
                    "op": "add", "groupId": st["groupId"], "id": id,
                    "text": text(input.get("text")), "link": text(input.get("link")), "photoId": text(input.get("photoId")), "photoMime": text(input.get("photoMime")),
                    "deviceId": text(me.get("deviceId")), "name": text(me.get("name")), "audience": text(input.get("audience")),
                })))?;
                assert_eq!(!d.is_null(), event(PINBOARD_EVENT), "event");
                d
            }
        }
        "pRemove" => {
            let id = r.pick("aregoland_pinboard", st);
            let d = thrown(r.asking(true, "pinboard", json!({ "op": "remove", "id": id })))?;
            assert_eq!(!d.is_null(), event(PINBOARD_EVENT), "event");
            d
        }
        "pReceive" | "pSynced" => {
            let incoming = parsed(&st["entry"]);
            let mut a = json!({ "op": "merge", "incoming": st["entry"], "link": text(safe_link(incoming.as_ref().and_then(|e| e.get("link"))).as_ref()), "members": [] });
            if op == "pReceive" {
                a["peer"] = text(Some(&st["peer"]));
                a["members"] = Value::Array(r.members_of(incoming.as_ref().and_then(|e| e.get("groupId"))));
            }
            let d = thrown(r.asking(true, "pinboard", a))?;
            assert_eq!(d["ok"].as_bool().unwrap(), event(PINBOARD_EVENT), "event");
            d["ok"].clone()
        }
        "pRefused" | "pCovered" => {
            let q = if op == "pRefused" { "refused" } else { "covered" };
            thrown(r.asking(false, "pinboard", json!({ "q": q, "incoming": st["entry"] })))?
        }
        "pGroupRemove" => {
            let d = thrown(r.asking(true, "pinboard", json!({ "op": "removeGroup", "groupId": st["groupId"] })))?;
            let gone: Vec<Value> = serde_json::from_str(d["gone"].as_str().unwrap()).unwrap();
            assert_eq!(!gone.is_empty(), event(PINBOARD_EVENT), "event");
            r.clear_pending("aregoland_pinboard_pending_", st["groupId"].as_str().unwrap());
            // `gone.map((e) => e.photoId).filter((id) => !!id)`
            let photos: Vec<Value> = gone.iter().filter_map(|e| e.get("photoId")).filter(|p| p.as_str().is_some_and(|p| !p.is_empty())).cloned().collect();
            Value::String(Value::Array(photos).to_string())
        }
        "pMove" | "bMove" => {
            let part = if op == "pMove" { "pinboard" } else { "bring" };
            let d = thrown(r.asking(true, part, json!({ "op": "move", "from": st["from"], "to": st["to"] })))?;
            let n = d["n"].as_u64().unwrap();
            assert_eq!(n > 0, event(if op == "pMove" { PINBOARD_EVENT } else { BRING_EVENT }), "event");
            Value::String(n.to_string())
        }
        // ── Wer bringt was ──
        "bLoad" => thrown(r.ask("bring", json!({ "q": "load", "groupId": st["groupId"] })))?,
        "bCount" => {
            let n = thrown(r.ask("bring", json!({ "q": "count", "groupId": st["groupId"] })))?;
            Value::String(n.to_string())
        }
        "bCreate" => {
            let made = ret_record(st);
            let id = made.as_ref().map(|l| s(&l["id"])).unwrap_or_else(|| "bring-unused".into());
            let labels: Vec<String> = st["labels"].as_array().unwrap().iter().map(s).collect();
            let wanted = labels.iter().filter(|l| !l.trim().is_empty()).count();
            let item_ids: Vec<String> = match &made {
                Some(l) => l["items"].as_array().unwrap().iter().map(|i| s(&i["id"])).collect(),
                None => (0..wanted).map(|k| format!("bi-unused-{k}")).collect(),
            };
            let me = parsed(&st["me"]).unwrap();
            let d = thrown(r.asking(true, "bring", json!({
                "op": "create", "groupId": st["groupId"], "title": st["title"], "labels": labels, "id": id, "itemIds": item_ids, "deviceId": text(me.get("deviceId")),
                "audience": text(st.get("audience")),
            })))?;
            assert_eq!(!d.is_null(), event(BRING_EVENT), "event");
            d
        }
        "bAddItem" => {
            let list_id = r.pick("aregoland_bring_lists", st);
            if st["label"].as_str().unwrap().trim().is_empty() {
                Value::Null
            } else if !thrown(r.ask("bring", json!({ "q": "has", "id": list_id })))?.as_bool().unwrap() {
                Value::Null
            } else {
                let id = ret_record(st).and_then(|l| l["items"].as_array().and_then(|a| a.last().cloned())).map(|i| s(&i["id"])).unwrap_or_else(|| "bi-unused".into());
                let d = thrown(r.asking(true, "bring", json!({ "op": "addItem", "listId": list_id, "label": st["label"], "id": id })))?;
                assert_eq!(!d.is_null(), event(BRING_EVENT), "event");
                d
            }
        }
        "bClaim" | "bRemoveItem" => {
            let list_id = r.pick("aregoland_bring_lists", st);
            let item_id = r.pick_item(st);
            let a = if op == "bClaim" {
                let claimer = match parsed(&st["claimer"]) {
                    Some(c) => json!({ "deviceId": text(c.get("deviceId")), "name": text(c.get("name")) }),
                    None => Value::Null,
                };
                json!({ "op": "claim", "listId": list_id, "itemId": item_id, "claimer": claimer })
            } else {
                json!({ "op": "removeItem", "listId": list_id, "itemId": item_id })
            };
            let d = thrown(r.asking(true, "bring", a))?;
            assert_eq!(!d.is_null(), event(BRING_EVENT), "event");
            d
        }
        "bRemoveList" => {
            let list_id = r.pick("aregoland_bring_lists", st);
            let d = thrown(r.asking(true, "bring", json!({ "op": "removeList", "listId": list_id })))?;
            assert_eq!(!d.is_null(), event(BRING_EVENT), "event");
            d
        }
        "bReceive" | "bSynced" => {
            let mut a = json!({ "op": "merge", "incoming": st["list"] });
            if op == "bReceive" {
                a["sender"] = st["sender"].clone();
            }
            let d = thrown(r.asking(true, "bring", a))?;
            assert_eq!(d["ok"].as_bool().unwrap(), event(BRING_EVENT), "event");
            d["ok"].clone()
        }
        "bRefused" => thrown(r.ask("bring", json!({ "q": "refused", "incoming": st["list"] })))?,
        "bWaits" => thrown(r.asking(false, "bring", json!({ "q": "waits", "incoming": st["list"], "sender": st["sender"] })))?,
        "bGroupRemove" => {
            let d = thrown(r.asking(true, "bring", json!({ "op": "removeGroup", "groupId": st["groupId"] })))?;
            let gone: Vec<Value> = serde_json::from_str(d["gone"].as_str().unwrap()).unwrap();
            assert_eq!(!gone.is_empty(), event(BRING_EVENT), "event");
            r.clear_pending("aregoland_bring_pending_", st["groupId"].as_str().unwrap());
            Value::Null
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

/// A shape the parts do not know is refused, never guessed at.
#[test]
fn unknown_shapes_are_refused() {
    let r = rig();
    for q in [
        json!({ "pinboard": { "q": "load" } }),
        json!({ "pinboard": { "q": "nope" } }),
        json!({ "pinboard": { "q": "list", "extra": 1 } }),
        json!({ "bring": { "q": "has", "id": 5 } }),
        json!({ "bring": { "q": "refused", "incoming": {} } }),
    ] {
        assert!(r.m.query(Card::Circle, q.clone()).is_err(), "{q}");
    }
    let mut r = rig();
    for a in [
        json!({ "pinboard": { "op": "merge", "incoming": null } }),
        json!({ "pinboard": { "op": "add", "groupId": "g1" } }),
        json!({ "pinboard": { "op": "merge", "incoming": "{", "members": [] } }),
        json!({ "bring": { "op": "create", "groupId": "g", "title": "t", "labels": ["a"], "id": "x", "itemIds": [] } }),
        json!({ "bring": { "op": "claim", "listId": "l", "itemId": "i", "claimer": { "deviceId": null, "x": 1 } } }),
        json!({ "bring": { "op": "merge", "incoming": null, "answers": [] } }),
    ] {
        assert!(r.m.act(Card::Circle, a.clone()).is_err(), "{a}");
    }
    assert_eq!(r.committed("aregoland_pinboard"), None);
    assert_eq!(r.committed("aregoland_bring_lists"), None);
}
