//! The storage providers of the user cloud, against the web app's vectors
//! (cloud-providers.json, 3835h card 10; writer
//! `scripts/native-shared/vectors/cloud-providers.ts`, written before the web
//! ran them on the core): the URL rules, the provider secrets, the backup
//! cloud access and the wallet replay every step through the JSON face as the
//! adapters (`cloud-provider-url.ts`, `cloud-folder-secret-sync.ts`,
//! `cloud-access-sync.ts`, `cloud-provider-api.ts`) call it, and give the same
//! answers, fire the same events, hand the same records to the sync engine and
//! store the same bytes. The parse of a URL is the platform's: the vectors
//! carry the browser's (`parsed`). The sync engine's own bookkeeping (the
//! deletion notes of a removal, the value pot's stamp) is replayed here as
//! the engine does it on the web.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::transport::sync::json::{iso, parse_iso};
use aregoland_core::transport::sync::tombstones::Tombstones;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-providers.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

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
    events: Vec<String>,
    sent: Vec<Value>,
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let clock = Arc::new(AtomicI64::new(0));
    let c = clock.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || c.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, clock, events: Vec::new(), sent: Vec::new() }
}

fn thrown(e: CoreError) -> Value {
    match e {
        CoreError::Format(m) if m.starts_with("TypeError: ") => json!({ "throws": "TypeError" }),
        e => panic!("{e}"),
    }
}

/// `JSON.stringify` of a vector value with the member order the web had
/// (the vector file sorts members, so records are compared as values).
fn jtext(v: &Value) -> String {
    v.to_string()
}

fn key(name: &str) -> LocalKey {
    LocalKey::known(name).unwrap()
}

impl Rig {
    fn now(&self) -> i64 {
        self.clock.load(Ordering::SeqCst)
    }
    fn ask(&self, part: &str, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Cloud, json!({ part: q }))
    }
    fn act(&mut self, part: &str, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Cloud, json!({ part: a }))
    }
    fn events_of(&mut self, done: &Value) {
        if let Some(evs) = done["events"].as_array() {
            self.events.extend(evs.iter().map(|e| e.as_str().unwrap().to_string()));
        }
    }
    fn committed(&self, name: &str) -> Value {
        self.store.inner.get(&key(name)).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
    fn notes(&self) -> Tombstones {
        Tombstones::new(self.store.clone())
    }
    /// `syncUpsert(pot, record)`.
    fn upsert(&mut self, pot: &str, record_text: &str) {
        let item: Value = serde_json::from_str(record_text).unwrap();
        let id = item["id"].clone();
        let up = match item["updatedAt"].as_str() {
            Some(s) if !s.is_empty() => json!(s),
            _ => json!(iso(self.now())),
        };
        self.sent.push(json!({ "op": "upsert", "pot": pot, "id": id, "item": item, "updatedAt": up }));
    }
    /// `syncRemove(pot, id)`: the deletion note, then the removal goes out.
    fn remove_sent(&mut self, pot: &str, id: &str) {
        let now = self.now();
        self.notes().mark(pot, id, now as f64, now).unwrap_or(());
        self.sent.push(json!({ "op": "remove", "pot": pot, "id": id, "updatedAt": iso(now) }));
    }
    /// `syncValueChanged(cloud_access)`: stamp, then the value goes out.
    fn value_changed(&mut self, last: &mut String) {
        let value = self.ask("access", json!({ "q": "get" })).unwrap();
        let ser = match value.as_str() {
            Some(t) => t.to_string(),
            None => "null".to_string(),
        };
        if *last == ser {
            return;
        }
        let at = iso(self.now());
        if self.store.put(&key("aregoland_backup_cloud_access_at"), at.as_bytes()).is_err() {
            return;
        }
        *last = ser.clone();
        let v: Value = serde_json::from_str(&ser).unwrap();
        self.sent.push(json!({ "op": "upsert", "pot": "cloud_access", "id": "v", "item": { "id": "v", "value": v, "updatedAt": at }, "updatedAt": at }));
    }
}

/// `tsMs`: `iso ? Date.parse(iso) || 0 : 0`.
fn ts_ms(s: Option<&str>) -> f64 {
    s.filter(|s| !s.is_empty()).and_then(parse_iso).map(|m| m as f64).unwrap_or(0.0)
}

fn opt_text(v: &Value) -> Value {
    if v.is_null() {
        Value::Null
    } else {
        json!(jtext(v))
    }
}

#[test]
fn every_provider_step_as_the_web_did_it() {
    let v = vectors();
    let mut steps = 0;
    let mut last_access = "null".to_string();
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            r.clock.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            r.events.clear();
            r.sent.clear();
            let ids = &st["ids"];
            let named = |x: &Value| -> Value {
                match x.as_str() {
                    Some(s) if s.starts_with('$') => ids[s].clone(),
                    _ => x.clone(),
                }
            };
            let got: Value = match op {
                "scheme" => Value::Array(st["values"].as_array().unwrap().iter().map(|x| r.ask("url", json!({ "q": "scheme", "value": x })).unwrap()).collect()),
                "local" => Value::Array(st["values"].as_array().unwrap().iter().map(|x| r.ask("url", json!({ "q": "local", "hostname": x })).unwrap()).collect()),
                "problem" => Value::Array(
                    st["pairs"].as_array().unwrap().iter().zip(st["parsed"].as_array().unwrap()).map(|(p, parts)| r.ask("url", json!({ "q": "problem", "provider": p[0], "value": p[1], "parts": parts })).unwrap()).collect(),
                ),
                "nextcloudRoot" => Value::Array(
                    st["values"].as_array().unwrap().iter().zip(st["parsed"].as_array().unwrap()).map(|(x, parts)| r.ask("url", json!({ "q": "nextcloudRoot", "value": x, "parts": parts })).unwrap()).collect(),
                ),
                "field" => Value::Array(st["values"].as_array().unwrap().iter().map(|x| r.ask("url", json!({ "q": "field", "provider": x })).unwrap()).collect()),
                "configProblem" => Value::Array(
                    st["pairs"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .zip(st["parsed"].as_array().unwrap())
                        .map(|(p, parts)| {
                            let field = r.ask("url", json!({ "q": "field", "provider": p[0] })).unwrap();
                            match field.as_str() {
                                None => Value::Null,
                                Some(f) => {
                                    let mut q = json!({ "q": "problem", "provider": p[0], "parts": parts });
                                    if let Some(val) = p[1].get(f) {
                                        q["value"] = val.clone();
                                    }
                                    r.ask("url", q).unwrap()
                                }
                            }
                        })
                        .collect(),
                ),
                "fields" => Value::Array(st["values"].as_array().unwrap().iter().map(|x| r.ask("secrets", json!({ "q": "fields", "provider": x })).unwrap()).collect()),
                "extract" => Value::Array(
                    st["pairs"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|p| {
                            let mut q = json!({ "q": "extract", "provider": p[0] });
                            if !p[1].is_null() {
                                q["config"] = json!(jtext(&p[1]));
                            }
                            let t = r.ask("secrets", q).unwrap();
                            t.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)
                        })
                        .collect(),
                ),
                "strip" => Value::Array(
                    st["pairs"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|p| {
                            r.ask("secrets", json!({ "q": "strip", "provider": p[0], "config": p[1] })).unwrap()
                        })
                        .collect(),
                ),
                "set" | "setWallet" => {
                    let mut a = if op == "set" {
                        json!({ "op": "set", "folderId": st["folderId"], "position": st["position"], "provider": st["provider"] })
                    } else {
                        json!({ "op": "setWallet", "id": st["id"], "provider": st["provider"] })
                    };
                    a["config"] = st["config"].clone();
                    match r.act("secrets", a) {
                        Ok(done) => {
                            r.events_of(&done);
                            if let Some(rec) = done["record"].as_str() {
                                let rec = rec.to_string();
                                r.upsert("cloud_folder_secret", &rec);
                            }
                            Value::Null
                        }
                        Err(e) => thrown(e),
                    }
                }
                "get" | "getWallet" => {
                    let id = if op == "get" { format!("{}:{}", st["folderId"].as_str().unwrap(), st["position"]) } else { st["id"].as_str().unwrap().to_string() };
                    match r.ask("secrets", json!({ "q": "get", "id": id })) {
                        Ok(a) => {
                            let s = if a["found"].as_bool().unwrap() { a["secrets"].as_str().map(str::to_string).unwrap_or_else(|| "null".into()) } else { "null".into() };
                            json!(s)
                        }
                        Err(e) => thrown(e),
                    }
                }
                "list" if name == "wallet" => match r.ask("wallet", json!({ "q": "list", "owner": "owner-1" })) {
                    Ok(t) => t,
                    Err(e) => thrown(e),
                },
                "list" => match r.ask("secrets", json!({ "q": "list" })) {
                    Ok(t) => t,
                    Err(e) => thrown(e),
                },
                "prune" => match r.act("secrets", json!({ "op": "prune", "folderId": st["folderId"], "keep": st["keep"] })) {
                    Ok(done) => {
                        r.events_of(&done);
                        for id in done["removed"].as_array().unwrap() {
                            r.remove_sent("cloud_folder_secret", id.as_str().unwrap());
                        }
                        Value::Null
                    }
                    Err(e) => thrown(e),
                },
                "remove" | "removeWallet" => {
                    let id = if op == "remove" { format!("{}:{}", st["folderId"].as_str().unwrap(), st["position"]) } else { st["id"].as_str().unwrap().to_string() };
                    match r.act("secrets", json!({ "op": "remove", "id": id })) {
                        Ok(done) => {
                            r.events_of(&done);
                            r.remove_sent("cloud_folder_secret", &id);
                            Value::Null
                        }
                        Err(e) => thrown(e),
                    }
                }
                "incoming" => {
                    let Jv::Arr(recs) = Jv::parse(st["records"].as_str().unwrap()).unwrap() else { panic!("a list") };
                    for rec in recs {
                        let text = rec.text();
                        let done = r.act("secrets", json!({ "op": "save", "record": text })).unwrap();
                        r.events_of(&done);
                    }
                    Value::Null
                }
                "incomingRemove" => {
                    for id in st["removeIds"].as_array().unwrap() {
                        let id = id.as_str().unwrap();
                        let done = r.act("secrets", json!({ "op": "remove", "id": id })).unwrap();
                        r.events_of(&done);
                        let now = r.now();
                        r.notes().mark("cloud_folder_secret", id, now as f64, now).unwrap_or(());
                    }
                    Value::Null
                }
                "accessGet" => {
                    let t = r.ask("access", json!({ "q": "get" })).unwrap();
                    json!(t.as_str().unwrap_or("null"))
                }
                "accessKnown" => {
                    let rotated = st["rotatedAt"].as_str().filter(|s| !s.trim().is_empty());
                    r.ask("access", json!({ "q": "knownToRemoved", "rotatedAt": rotated })).unwrap()
                }
                "accessSet" => {
                    let text = st["access"].as_str().unwrap().to_string();
                    let done = r.act("access", json!({ "op": "set", "value": text })).unwrap();
                    r.events_of(&done);
                    if done["stored"].as_bool().unwrap() {
                        r.value_changed(&mut last_access);
                    }
                    Value::Null
                }
                "accessClear" => {
                    let done = r.act("access", json!({ "op": "clear" })).unwrap();
                    r.events_of(&done);
                    r.value_changed(&mut last_access);
                    Value::Null
                }
                "accessIncoming" => {
                    let item_at = iso(r.now());
                    let cur = r.store.get(&key("aregoland_backup_cloud_access_at")).unwrap().map(|b| String::from_utf8(b).unwrap());
                    let fresh = !(cur.as_deref().is_some_and(|c| !c.is_empty()) && ts_ms(cur.as_deref()) >= ts_ms(Some(&item_at)));
                    if fresh {
                        let text = st["value"].as_str().unwrap().to_string();
                        last_access = text.clone();
                        let done = r.act("access", json!({ "op": "apply", "value": text })).unwrap();
                        r.events_of(&done);
                        let now_at = r.store.get(&key("aregoland_backup_cloud_access_at")).unwrap().map(|b| String::from_utf8(b).unwrap());
                        if ts_ms(now_at.as_deref()) < ts_ms(Some(&item_at)) {
                            let _ = r.store.put(&key("aregoland_backup_cloud_access_at"), item_at.as_bytes());
                        }
                    }
                    Value::Null
                }
                "any" => r.ask("wallet", json!({ "q": "any" })).unwrap(),
                "createNextcloud" | "createCred" => {
                    let args = &st["args"];
                    let (provider, config, label) = if op == "createNextcloud" {
                        // The adapter's own object, in the order the web built it.
                        let c = format!(r#"{{"url":{},"username":{},"password":{}}}"#, args["url"], args["username"], args["password"]);
                        ("nextcloud".to_string(), c, args["label"].clone())
                    } else {
                        (st["provider"].as_str().unwrap().to_string(), args["config"].as_str().unwrap().to_string(), args["label"].clone())
                    };
                    let parts = &st["parsed"];
                    let problem = r.ask("wallet", json!({ "q": "createProblem", "provider": provider, "config": config, "parts": parts })).unwrap();
                    if let Some(p) = problem.as_str() {
                        json!({ "throws": "Error", "message": p })
                    } else {
                        let id = st["ids"].as_object().unwrap().values().map(|x| x.as_str().unwrap()).find(|x| !st_had_id(sc, k, x)).expect("a new id");
                        let uuid = id.strip_prefix("account:").unwrap();
                        let quota = if args.get("quotaBytes").is_some_and(|q| !q.is_null()) { args["quotaBytes"].clone() } else { Value::Null };
                        let done = r.act("wallet", json!({ "op": "create", "uuid": uuid, "provider": provider, "label": label, "config": config, "quotaBytes": quota, "parts": parts })).unwrap();
                        r.events_of(&done);
                        let index = done["index"].as_str().unwrap().to_string();
                        r.upsert("cloudidx_provider", &index);
                        if let Some(sec) = done["secret"].as_str() {
                            let sec = sec.to_string();
                            r.upsert("cloud_folder_secret", &sec);
                        }
                        done["account"].clone()
                    }
                }
                "chainRef" => {
                    let mut text = st["record"].as_str().unwrap().to_string();
                    for (k, id) in ids.as_object().unwrap() {
                        text = text.replace(&format!("\"{k}\""), &id.to_string());
                    }
                    let done = r.act("index", json!({ "op": "saveStamped", "kind": "providerAccountRef", "record": text, "keys": null })).unwrap();
                    r.events_of(&done);
                    r.upsert("cloudidx_provider", &text);
                    done["ret"].clone()
                }
                "edit" => {
                    let t = r.ask("wallet", json!({ "q": "edit", "id": named(&st["id"]) })).unwrap();
                    json!(t.as_str().unwrap_or("null"))
                }
                "update" => {
                    let args = &st["args"];
                    let mut a = json!({ "op": "update", "owner": "owner-1", "id": named(&st["id"]), "label": args["label"], "config": args["config"], "parts": st["parsed"] });
                    if let Some(q) = args.get("quotaBytes") {
                        a["quotaBytes"] = q.clone();
                    }
                    let done = r.act("wallet", a).unwrap();
                    if let Some(p) = done["problem"].as_str() {
                        json!({ "throws": "Error", "message": p })
                    } else {
                        r.events_of(&done);
                        let index = done["index"].as_str().unwrap().to_string();
                        r.upsert("cloudidx_provider", &index);
                        if let Some(sec) = done["secret"].as_str() {
                            let sec = sec.to_string();
                            r.upsert("cloud_folder_secret", &sec);
                        }
                        done["account"].clone()
                    }
                }
                "test" => {
                    let start = r.ask("wallet", json!({ "q": "testStart", "id": named(&st["id"]) })).unwrap();
                    let want: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
                    match start["record"].as_str() {
                        None => json!(json!({ "ok": false, "detail": "account_not_found", "last_test_at": start["at"] }).to_string()),
                        Some(rec) => {
                            // The connection test is the web's network work: its result is the vector's.
                            let ok = want["ok"].as_bool().unwrap();
                            let rec_v: Value = serde_json::from_str(rec).unwrap();
                            let done = r.act("wallet", json!({ "op": "tested", "record": rec, "at": start["at"], "ok": ok })).unwrap();
                            r.events_of(&done);
                            let index = done["index"].as_str().unwrap().to_string();
                            r.upsert("cloudidx_provider", &index);
                            let mut out = serde_json::Map::new();
                            out.insert("ok".into(), json!(ok));
                            if let Some(d) = want.get("detail") {
                                out.insert("detail".into(), d.clone());
                            }
                            out.insert("last_test_at".into(), start["at"].clone());
                            out.insert("quota_bytes".into(), if rec_v["quotaBytes"].is_null() { Value::Null } else { rec_v["quotaBytes"].clone() });
                            json!(ordered(&["ok", "detail", "last_test_at", "quota_bytes"], &out))
                        }
                    }
                }
                "quota" => {
                    let done = r.act("wallet", json!({ "op": "quota", "id": named(&st["id"]), "quotaBytes": st["quotaBytes"] })).unwrap();
                    if done["found"].as_bool().unwrap() {
                        r.events_of(&done);
                        let index = done["index"].as_str().unwrap().to_string();
                        r.upsert("cloudidx_provider", &index);
                        json!(format!(r#"{{"ok":true,"quota_bytes":{}}}"#, done["quota_bytes"]))
                    } else {
                        json!(r#"{"ok":false,"quota_bytes":null}"#)
                    }
                }
                "delete" => {
                    let id = named(&st["id"]);
                    let done = r.act("wallet", json!({ "op": "delete", "id": id })).unwrap();
                    r.events_of(&done);
                    let id = id.as_str().unwrap().to_string();
                    r.remove_sent("cloudidx_provider", &id);
                    r.remove_sent("cloud_folder_secret", &id);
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
                "raw" => {
                    match st["value"].as_str() {
                        Some(t) => r.store.inner.put(&key(st["key"].as_str().unwrap()), t.as_bytes()).unwrap(),
                        None => r.store.inner.remove(&key(st["key"].as_str().unwrap())).unwrap(),
                    }
                    Value::Null
                }
                other => panic!("no op {other}"),
            };
            // Texts that are JSON compare as values (the vector writer sorts members).
            let same = |a: &Value, b: &Value| -> bool {
                match (a.as_str(), b.as_str()) {
                    (Some(x), Some(y)) => match (serde_json::from_str::<Value>(x), serde_json::from_str::<Value>(y)) {
                        (Ok(p), Ok(q)) => p == q,
                        _ => x == y,
                    },
                    _ => a == b,
                }
            };
            assert!(same(&got, &st["ret"]), "{at}: answer\n  core: {got}\n  web:  {}", st["ret"]);
            let want_events: Vec<String> = st["events"]
                .as_array()
                .unwrap()
                .iter()
                .map(|e| e.as_str().unwrap().to_string())
                .filter(|e| e != "aregoland-local-write-changed" && e != "aregoland-local-store-changed")
                .collect();
            assert_eq!(r.events, want_events, "{at}: events");
            let want_sent: Vec<Value> = st["sent"].as_array().unwrap().iter().map(|e| serde_json::from_str(e.as_str().unwrap()).unwrap()).collect();
            assert_eq!(r.sent, want_sent, "{at}: handed to the sync engine");
            for (name, want) in st["after"].as_object().unwrap() {
                assert_eq!(&r.committed(name), want, "{at}: stored {name}");
            }
        }
    }
    assert!(steps > 100, "the vectors hold {steps} steps");
    let _ = opt_text(&Value::Null);
}

/// Was this account id already there before step `k`?
fn st_had_id(sc: &Value, k: usize, id: &str) -> bool {
    k > 0 && sc["steps"][k - 1]["ids"].as_object().unwrap().values().any(|x| x.as_str() == Some(id))
}

/// An object's text with its members in the given order.
fn ordered(keys: &[&str], m: &serde_json::Map<String, Value>) -> String {
    let parts: Vec<String> = keys.iter().filter_map(|k| m.get(*k).map(|v| format!("{}:{}", json!(k), v))).collect();
    format!("{{{}}}", parts.join(","))
}
