//! Card 4's contact store, block list and the stores beside them, against
//! the web app's vectors (people-*.json, 3882a; writer
//! `scripts/native-shared/vectors/people.ts`, written before the web ran them
//! on the core): every step replays through the JSON face as the web's
//! adapters call it, gives the same answers and stores the same bytes.
//!
//! The rig plays the adapters' part and the own-devices distributor's: the
//! other cards' answers each step recorded (`in`: my device id, my account's
//! devices, the tombstone, the retired keys), the distributor's checks before
//! it hands an entry or a removal to the pot (a tombstone not older than the
//! entry declines it; a removal older than the local edit loses), the
//! removal's companions that are this card's (the contact's notes), the
//! server mirror's requests (`answers`) and the sweep's gathering (`in`).

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use aregoland_core::jsv::jv::Jv;
use serde_json::{json, Value};

fn vectors(name: &str) -> Value {
    let p = format!("{}/../native/shared/generated/vectors/people-{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// `local-store.ts`: what the shelf of refused writes takes.
const SHELF_MAX: usize = 512 * 1024;
const SHELF_TOTAL: usize = 2 * 1024 * 1024;
/// `device-sync-clock.ts`.
const MAX_FUTURE_SKEW_MS: i64 = 5 * 60 * 1000;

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
    /// `loadIdentity()?.deviceId` as the `identity` steps set it.
    me: Option<String>,
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let now = Arc::new(AtomicI64::new(0));
    let clock_now = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || clock_now.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, me: None }
}

/// What the adapter makes of a refusal: the TypeError JavaScript threw.
fn thrown(r: Result<Value, CoreError>) -> Result<Value, Value> {
    match r {
        Ok(v) => Ok(v),
        Err(CoreError::Refused("people-type-error")) => Err(json!({ "throws": "TypeError" })),
        Err(e) => panic!("{e}"),
    }
}

fn s(v: &Value) -> String {
    v.as_str().unwrap_or_else(|| panic!("no string: {v}")).to_string()
}

fn opt_s(v: &Value) -> Option<String> {
    v.as_str().map(str::to_string)
}

/// `Date.parse(v) || 0` of the distributor's `tsMs` (ISO stamps).
fn ts_ms(v: &Value) -> i64 {
    v.as_str().filter(|t| !t.is_empty()).and_then(parse_iso).unwrap_or(0)
}

/// The step's caller object as the adapter hands it: its JSON text and
/// `Object.keys` — `undefFront` members first, then the text's own,
/// `undefBack` set to `undefined` (`JSON.stringify` drops those; a front
/// member that is set again keeps its front place).
fn caller(text: &str, st: &Value) -> (String, Vec<String>) {
    let base = Jv::parse(text).unwrap();
    let names = |k: &str| st[k].as_array().map(|a| a.iter().map(s).collect::<Vec<_>>()).unwrap_or_default();
    let mut o: aregoland_core::js::JsObject<Option<Jv>> = aregoland_core::js::JsObject::new();
    for k in names("undefFront") {
        o.set(&k, None);
    }
    for (k, v) in base.spread().iter() {
        o.set(k, Some(v.clone()));
    }
    for k in names("undefBack") {
        o.set(&k, None);
    }
    let mut out = aregoland_core::js::JsObject::new();
    for (k, v) in o.iter() {
        if let Some(v) = v {
            out.set(k, v.clone());
        }
    }
    (Jv::Obj(out).text(), o.keys().map(str::to_string).collect())
}

/// `[...snapshot.values()]` of the distributor: each entry's JSON text, in
/// the order (and member order) the pot's state lists them; no id, no entry.
fn snapshot(list_text: &str) -> Value {
    let Some(Jv::Arr(items)) = Jv::parse(list_text) else { panic!("no list: {list_text}") };
    let texts: Vec<Value> = items.iter().filter(|x| x.get("deviceId").is_some_and(Jv::truthy)).map(|x| Value::String(x.text())).collect();
    Value::String(Value::Array(texts).to_string())
}

/// The entries of a step (JSON text each, in the store's member order).
fn items_of(st: &Value) -> Vec<String> {
    st["items"].as_array().map(|a| a.iter().map(s).collect()).unwrap_or_default()
}

fn field(text: &str, k: &str) -> Value {
    serde_json::from_str::<Value>(text).unwrap()[k].clone()
}

impl Rig {
    fn ask(&self, part: &str, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::People, json!({ part: q }))
    }
    fn act(&mut self, part: &str, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::People, json!({ part: a }))
    }
    fn committed(&self, key: &str) -> Option<String> {
        self.store.get_committed(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn seen(&self, key: &str) -> Option<String> {
        self.store.get(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn raw(&self, key: &str, value: &Value) {
        let k = LocalKey::known(key).unwrap();
        match value.as_str() {
            None => self.store.inner.remove(&k).unwrap(),
            Some(v) => self.store.inner.put(&k, v.as_bytes()).unwrap(),
        }
    }
    /// The steps every file knows; `true` = handled.
    fn common(&mut self, st: &Value) -> bool {
        match st["op"].as_str().unwrap() {
            "raw" => self.raw(&s(&st["key"]), &st["value"]),
            "full" => {
                let on = st["on"].as_bool().unwrap();
                self.store.full.store(on, Ordering::SeqCst);
                if !on {
                    // `resetLocalWriteState`: the shelf goes with the refusals.
                    self.store.shelf.lock().unwrap().clear();
                }
            }
            "identity" => self.me = opt_s(&st["deviceId"]),
            "roster" => {}
            _ => return false,
        }
        true
    }
    fn check_after(&self, file: &str, sc: &str, i: usize, st: &Value) {
        for (k, v) in st["after"]["store"].as_object().unwrap() {
            assert_eq!(self.committed(k).map(Value::String).unwrap_or(Value::Null), *v, "{file} {sc} step {i} ({}): store {k}", st["op"]);
        }
        let shelf = st["after"]["shelf"].as_object().unwrap();
        for k in st["after"]["store"].as_object().unwrap().keys() {
            let differs = self.seen(k) != self.committed(k);
            match shelf.get(k) {
                Some(v) => assert_eq!(self.seen(k).map(Value::String).unwrap_or(Value::Null), *v, "{file} {sc} step {i}: shelf {k}"),
                None => assert!(!differs, "{file} {sc} step {i}: {k} lies on the shelf"),
            }
        }
    }

    // ── contacts ────────────────────────────────────────────────────────────

    /// `loadContacts()` as the adapter runs it: the question, then the heal.
    fn contacts_list(&mut self, me: &Value) -> String {
        let r = self.ask("contacts", json!({ "q": "list", "me": me })).unwrap();
        if r["heal"] == json!(true) {
            self.act("contacts", json!({ "op": "heal" })).unwrap();
        }
        s(&r["list"])
    }
    /// `saveContact` / the distributor's upsert, with the retired keys asked
    /// for when the core needs them and the stale copy removed on a tombstone.
    fn contacts_save(&mut self, contact: &str, keys: Option<Vec<String>>, inn: &Value) -> Result<Value, CoreError> {
        let base = json!({ "op": "save", "contact": contact, "keys": keys, "me": inn["me"], "own": inn["own"].as_array().cloned().unwrap_or_default(), "tomb": inn["tomb"] });
        let mut r = self.act("contacts", base.clone())?;
        if let Some(need) = r.get("need").and_then(Value::as_array).cloned() {
            let retired: Vec<Value> = need.into_iter().filter(|t| inn["retired"].as_array().unwrap().contains(t)).collect();
            let mut again = base;
            again["retired"] = Value::Array(retired);
            r = self.act("contacts", again)?;
        }
        if r["why"] == json!("tombstone") {
            let id = serde_json::from_str::<Value>(contact).unwrap()["deviceId"].clone();
            if let Some(id) = id.as_str() {
                self.contacts_remove(id, &inn["me"]);
            }
        }
        Ok(json!(r["stored"].as_bool().unwrap()))
    }
    /// `internalRemoveContact`: the store, and the notes when it was there.
    fn contacts_remove(&mut self, id: &str, me: &Value) {
        let removed = self.act("contacts", json!({ "op": "remove", "id": id, "me": me })).unwrap();
        if removed == json!(true) {
            self.act("notes", json!({ "op": "delete", "id": id })).unwrap();
        }
    }
}

fn ret_of(r: Result<Value, Value>) -> Value {
    match r {
        Ok(Value::Null) => Value::Null,
        Ok(v) => Value::String(v.to_string()),
        Err(t) => t,
    }
}

/// A question's answer that is already JSON text (or `null`).
fn ret_text(r: Result<Value, Value>) -> Value {
    match r {
        Ok(Value::String(t)) => Value::String(t),
        Ok(Value::Null) => Value::Null,
        Ok(v) => Value::String(v.to_string()),
        Err(t) => t,
    }
}

#[test]
fn contacts_replay() {
    let doc = vectors("contacts");
    let keys = doc["keys"].clone();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            steps += 1;
            if r.common(st) {
                r.check_after("contacts", &name, i, st);
                continue;
            }
            let inn = &st["in"];
            let got = match st["op"].as_str().unwrap() {
                "load" => Value::String(r.contacts_list(&inn["me"])),
                "save" => {
                    let (text, keys) = caller(&s(&st["contact"]), st);
                    ret_of(thrown(r.contacts_save(&text, Some(keys), inn)))
                }
                "remove" => {
                    r.contacts_remove(&s(&st["id"]), &inn["me"]);
                    Value::Null
                }
                "updateName" => ret_of(thrown(r.act("contacts", json!({ "op": "updateName", "id": st["id"], "name": st["name"].to_string(), "me": inn["me"] })))),
                "clearName" => ret_of(thrown(r.act("contacts", json!({ "op": "clearName", "id": st["id"], "me": inn["me"] })))),
                "updateAlId" => ret_of(thrown(r.act("contacts", json!({ "op": "updateAlId", "id": st["id"], "alId": st["alId"], "me": inn["me"] })))),
                "bindKey" => ret_of(thrown(r.act("contacts", json!({ "op": "bindKey", "id": st["id"], "jwk": keys[s(&st["key"])], "cert": st["cert"], "me": inn["me"] })))),
                "retire" => Value::Null,
                "apply" => {
                    for (item, inn) in items_of(st).iter().zip(inn.as_array().cloned().unwrap_or_default()) {
                        // The distributor: no id, or a tombstone not older → declined.
                        let tomb = inn["tomb"].as_f64().unwrap();
                        if !field(item, "deviceId").as_str().is_some_and(|x| !x.is_empty()) || (tomb > 0.0 && tomb >= ts_ms(&field(item, "addedAt")) as f64) {
                            continue;
                        }
                        let _ = r.contacts_save(item, None, &inn).unwrap();
                    }
                    for rm in st["removes"].as_array().cloned().unwrap_or_default() {
                        let id = s(&rm["id"]);
                        let now = r.now.load(Ordering::SeqCst);
                        let at = rm["at"].as_i64().unwrap();
                        let at = if at > now + MAX_FUTURE_SKEW_MS { now } else { at };
                        let me = json!(r.me);
                        let state: Vec<Value> = serde_json::from_str(&r.contacts_list(&me)).unwrap();
                        if state.iter().find(|c| c["deviceId"] == json!(id)).is_some_and(|c| ts_ms(&c["addedAt"]) > at) {
                            continue; // the local edit is newer
                        }
                        r.contacts_remove(&id, &me);
                    }
                    Value::Null
                }
                "state" => {
                    let me = json!(r.me);
                    let list = r.contacts_list(&me);
                    snapshot(&list)
                }
                "nonceUsed" => ret_of(thrown(r.ask("contacts", json!({ "q": "nonceUsed", "nonce": st["nonce"] })))),
                "markNonce" => ret_of(thrown(r.act("contacts", json!({ "op": "markNonce", "nonce": st["nonce"] })))),
                "markMany" => {
                    for n in 0..st["n"].as_u64().unwrap() {
                        r.act("contacts", json!({ "op": "markNonce", "nonce": format!("m-{n}") })).unwrap();
                    }
                    Value::Null
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "contacts {name} step {i} ({}): answer", st["op"]);
            r.check_after("contacts", &name, i, st);
        }
    }
    assert!(steps > 100, "{steps} steps");
}

#[test]
fn blocked_replay() {
    let doc = vectors("blocked");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("blocked", &name, i, st);
                continue;
            }
            let inn = &st["in"];
            let got = match st["op"].as_str().unwrap() {
                "bLoad" => ret_text(thrown(r.ask("blocked", json!({ "q": "list" })))),
                "isBlocked" => ret_of(thrown(r.ask("blocked", json!({ "q": "has", "id": st["id"] })))),
                // `loadBlockedLabel` answers `null`, not `undefined`.
                "bLabel" => match thrown(r.ask("blocked", json!({ "q": "label", "id": st["id"] }))) {
                    Ok(Value::Null) => json!("null"),
                    other => ret_text(other),
                },
                "block" => {
                    let id = s(&st["id"]);
                    match thrown(r.act("blocked", json!({ "op": "block", "id": id, "label": st["label"], "tomb": inn["tomb"] }))) {
                        Err(t) => t,
                        Ok(_) => {
                            // `registerContactBan`: the queue note before the (offline) request.
                            if r.me.as_deref().is_some_and(|me| !id.is_empty() && id != me) {
                                r.act("bans", json!({ "op": "note", "target": id, "kind": "set" })).unwrap();
                            }
                            Value::Null
                        }
                    }
                }
                "unblock" => {
                    let id = s(&st["id"]);
                    match thrown(r.act("blocked", json!({ "op": "unblock", "id": id }))) {
                        Err(t) => t,
                        Ok(_) => {
                            if r.me.is_some() && !id.is_empty() {
                                r.act("bans", json!({ "op": "note", "target": id, "kind": "revoke" })).unwrap();
                            }
                            Value::Null
                        }
                    }
                }
                "apply" => {
                    for (item, inn) in items_of(st).iter().zip(inn.as_array().cloned().unwrap_or_default()) {
                        let tomb = inn["tomb"].as_f64().unwrap();
                        if !field(item, "deviceId").as_str().is_some_and(|x| !x.is_empty()) || (tomb > 0.0 && tomb >= ts_ms(&field(item, "blockedAt")) as f64) {
                            continue;
                        }
                        r.act("blocked", json!({ "op": "apply", "item": item, "tomb": tomb })).unwrap();
                    }
                    for rm in st["removes"].as_array().cloned().unwrap_or_default() {
                        // Blocks carry no stamp in the readable state: a removal never loses.
                        r.act("blocked", json!({ "op": "unblock", "id": rm["id"] })).unwrap();
                    }
                    Value::Null
                }
                "state" => snapshot(&s(&r.ask("blocked", json!({ "q": "state" })).unwrap())),
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "blocked {name} step {i} ({}): answer", st["op"]);
            r.check_after("blocked", &name, i, st);
        }
    }
}

#[test]
fn categories_replay() {
    let doc = vectors("categories");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("categories", &name, i, st);
                continue;
            }
            let got = match st["op"].as_str().unwrap() {
                "cLoad" => ret_text(thrown(r.ask("categories", json!({ "q": "map" })))),
                "known" => ret_text(thrown(r.ask("categories", json!({ "q": "known", "keep": if st["keep"].is_null() { Value::Null } else { Value::String(st["keep"].to_string()) } })))),
                "remove" | "removeLocal" => {
                    r.act("categories", json!({ "op": "removeLocal", "id": st["id"] })).unwrap();
                    Value::Null
                }
                "apply" => {
                    for (item, inn) in items_of(st).iter().zip(st["in"].as_array().cloned().unwrap_or_default()) {
                        let tomb = inn["tomb"].as_f64().unwrap();
                        if !field(item, "deviceId").as_str().is_some_and(|x| !x.is_empty()) || (tomb > 0.0 && tomb >= ts_ms(&field(item, "updatedAt")) as f64) {
                            continue;
                        }
                        r.act("categories", json!({ "op": "apply", "entry": item })).unwrap();
                    }
                    for rm in st["removes"].as_array().cloned().unwrap_or_default() {
                        let id = s(&rm["id"]);
                        let state: Vec<Value> = serde_json::from_str(&s(&r.ask("categories", json!({ "q": "state" })).unwrap())).unwrap();
                        if state.iter().find(|e| e["deviceId"] == json!(id)).is_some_and(|e| ts_ms(&e["updatedAt"]) > rm["at"].as_i64().unwrap()) {
                            continue;
                        }
                        r.act("categories", json!({ "op": "removeLocal", "id": id })).unwrap();
                    }
                    Value::Null
                }
                "state" => snapshot(&s(&r.ask("categories", json!({ "q": "state" })).unwrap())),
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "categories {name} step {i} ({}): answer", st["op"]);
            r.check_after("categories", &name, i, st);
        }
    }
}

#[test]
fn notes_replay() {
    let doc = vectors("notes");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("notes", &name, i, st);
                continue;
            }
            let got = match st["op"].as_str().unwrap() {
                "nLoad" => ret_text(thrown(r.ask("notes", json!({ "q": "map" })))),
                // `getContactNote` answers `null`, not `undefined`.
                "nGet" => match thrown(r.ask("notes", json!({ "q": "get", "id": st["id"] }))) {
                    Ok(Value::Null) => json!("null"),
                    other => ret_text(other),
                },
                "nSave" => match thrown(r.act("notes", json!({ "op": "save", "id": st["id"], "fields": st["fields"] }))) {
                    Err(t) => t,
                    Ok(_) => Value::Null,
                },
                "nDelete" => match thrown(r.act("notes", json!({ "op": "delete", "id": st["id"] }))) {
                    Err(t) => t,
                    Ok(_) => Value::Null,
                },
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "notes {name} step {i} ({}): answer", st["op"]);
            r.check_after("notes", &name, i, st);
        }
    }
}

#[test]
fn shares_replay() {
    let doc = vectors("shares");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("shares", &name, i, st);
                continue;
            }
            let got = match st["op"].as_str().unwrap() {
                "sLoad" => ret_text(thrown(r.ask("shares", json!({ "q": "list" })))),
                "sGet" => ret_text(thrown(r.ask("shares", json!({ "q": "get", "id": st["id"] })))),
                "sAdd" => match thrown(r.act("shares", json!({ "op": "add", "share": st["share"] }))) {
                    Err(t) => t,
                    Ok(_) => Value::Null,
                },
                "sRemove" => match thrown(r.act("shares", json!({ "op": "remove", "id": st["id"] }))) {
                    Err(t) => t,
                    Ok(_) => Value::Null,
                },
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "shares {name} step {i} ({}): answer", st["op"]);
            r.check_after("shares", &name, i, st);
        }
    }
}

/// The server mirror as `contact-bans.ts` runs it, the queue in the core.
struct Mirror<'a> {
    r: &'a mut Rig,
    me: Option<String>,
    answers: Vec<Value>,
    sent: Vec<String>,
}

impl Mirror<'_> {
    fn send(&mut self, target: &str, op: &str) -> Option<f64> {
        self.me.as_ref()?;
        self.sent.push(format!("/contact-ban{} {target}", if op == "revoke" { "/revoke" } else { "" }));
        if self.answers.is_empty() {
            return None;
        }
        self.answers.remove(0).as_f64()
    }
    fn retryable(&self, status: Option<f64>) -> bool {
        self.r.ask("bans", json!({ "q": "retryable", "status": status })).unwrap() == json!(true)
    }
    fn retry(&mut self) {
        let pending: Vec<Value> = serde_json::from_str(&s(&self.r.ask("bans", json!({ "q": "pending" })).unwrap())).unwrap();
        for e in pending {
            let status = self.send(&s(&e["target"]), &s(&e["op"]));
            if !self.retryable(status) {
                self.r.act("bans", json!({ "op": "settle", "entry": e.to_string() })).unwrap();
            }
            if status.is_none() {
                break;
            }
        }
    }
    fn mirror(&mut self, target: &str, op: &str) -> bool {
        let entry = self.r.act("bans", json!({ "op": "note", "target": target, "kind": op })).unwrap();
        let status = self.send(target, op);
        let ok = status.is_some_and(|s| (200.0..300.0).contains(&s));
        if !self.retryable(status) {
            self.r.act("bans", json!({ "op": "settle", "entry": entry })).unwrap();
        }
        if ok {
            self.retry();
        }
        ok
    }
}

#[test]
fn bans_replay() {
    let doc = vectors("bans");
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("bans", &name, i, st);
                continue;
            }
            let me = opt_s(&st["in"]["me"]);
            let target = opt_s(&st["target"]).unwrap_or_default();
            let mut mi = Mirror { r: &mut r, me: me.clone(), answers: st["answers"].as_array().unwrap().clone(), sent: Vec::new() };
            let got = match st["op"].as_str().unwrap() {
                "ban" => json!(if me.is_none() || target.is_empty() || me.as_deref() == Some(target.as_str()) { false } else { mi.mirror(&target, "set") }).to_string(),
                "unban" => json!(if me.is_none() || target.is_empty() { false } else { mi.mirror(&target, "revoke") }).to_string(),
                "retry" => {
                    mi.retry();
                    String::new()
                }
                other => panic!("no op {other}"),
            };
            let sent = std::mem::take(&mut mi.sent);
            let got = if got.is_empty() { Value::Null } else { Value::String(got) };
            assert_eq!(got, st["ret"], "bans {name} step {i} ({}): answer", st["op"]);
            assert_eq!(json!(sent), st["sent"], "bans {name} step {i}: requests");
            r.check_after("bans", &name, i, st);
        }
    }
}

#[test]
fn sweep_replay() {
    let doc = vectors("sweep");
    const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        let mut swept = false;
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("sweep", &name, i, st);
                continue;
            }
            assert_eq!(st["op"], "sweep");
            if st["fresh"] != json!(false) {
                swept = false;
            }
            let now = st["now"].as_f64().unwrap();
            let mut asked = Vec::new();
            let mut changed = false;
            if !swept {
                swept = true;
                if r.act("sweep", json!({ "op": "begin", "now": now })).unwrap() == json!(true) {
                    let cands = st["in"]["candidates"].as_array().unwrap().clone();
                    let mut guardians: Vec<String> = st["in"]["guardians"].as_array().unwrap().iter().map(s).collect();
                    let first_guardians = guardians.clone();
                    if !cands.is_empty() {
                        let ids: Vec<Value> = cands.iter().map(|c| c["id"].clone()).collect();
                        r.act("sweep", json!({ "op": "forget", "candidates": ids })).unwrap();
                        for c in &cands {
                            let id = s(&c["id"]);
                            if c["check"] != json!(true) {
                                continue;
                            }
                            if r.ask("sweep", json!({ "q": "heard", "call": c["call"], "seen": c["seen"], "now": now })).unwrap() == json!(true) {
                                continue;
                            }
                            asked.push(Value::String(id.clone()));
                            let status = st["answers"].get(&id).cloned().unwrap_or(Value::Null);
                            if r.act("sweep", json!({ "op": "verdict", "id": id, "status": status, "now": now })).unwrap() != json!(true) {
                                continue;
                            }
                            if first_guardians.contains(&id) {
                                let remaining: Vec<String> = guardians.iter().filter(|g| **g != id).cloned().collect();
                                if remaining.is_empty() {
                                    continue;
                                }
                                guardians = remaining;
                            }
                            r.contacts_remove(&id, &json!(ME));
                            changed = true;
                        }
                    }
                }
            }
            assert_eq!(Value::String(json!(changed).to_string()), st["ret"], "sweep {name} step {i}: answer");
            let want_asked = st["asked"].as_array().cloned().unwrap_or_default();
            assert_eq!(asked, want_asked, "sweep {name} step {i}: asked");
            r.check_after("sweep", &name, i, st);
        }
    }
}
