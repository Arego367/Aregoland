//! The account card's own device roster, against the web app's vectors
//! (account-roster.json, 3906c; writer
//! `scripts/native-shared/vectors/account-roster.ts`, written before the web
//! ran them on the core): every step goes through card 2's JSON face exactly
//! as `src/app/lib/account-devices.ts` calls it, with what stays on the web
//! done here as the web does it — the identity's id, key and main-device mark
//! (card 2's identity part), the key's self-certification (taken from the
//! writer's four fixed keys), the session's forgotten set, the registry's
//! answer, this device's detected facts — and gives the same answers, the
//! same list event and the same stored strings in every key the part owns.

use std::collections::HashSet;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// The writer's fixed keys: id → public JWK (each id is its key's fingerprint).
const KEYS: &[(&str, &str)] = &[
    ("b57a6da772ba97ca36a7c4a6", r#"{"kty":"EC","crv":"P-256","x":"ikDuEfH1wIVukQVBsgqXnM4S-spgxKTZoHSArj9F4_A","y":"oyk9QzaK2lkX-wGSbBL3GB_FwxIE8qZit9zS3_DMqhY","ext":true}"#),
    ("76440e38104750fdf8c41a14", r#"{"kty":"EC","crv":"P-256","x":"7ltNOiShB7F8uCWOqe5nzHTHz6mP5pBt_ryCHl2Lt7g","y":"HKjJhbx6_gSq9oE6PjAnRlZDK9L17mLVwN8ShrIGiwA","ext":true}"#),
    ("27ef52af6ed664300ad1f49a", r#"{"kty":"EC","crv":"P-256","x":"L8PJ2S6bTn2GZXtehJykKIdB0szzxdRSihmFDcx41aA","y":"hjsKGIfGo062yPEol1DYskFgNTUUV1Uip6fvng0OE0U","ext":true}"#),
    ("5a7dadbd7ea08a21a4670aba", r#"{"kty":"EC","crv":"P-256","x":"DGzOzeUsvxwxguM7A5y4LmHeaV4taX9rFPpdyjHxBQY","y":"yVQerDlDEVdPvNF7vr7eeaLlAYmw-fhQEOWva5zGI0M","ext":true}"#)
];

/// What the writer's environment detects of „this device" (`detectOwnDeviceFacts`)
/// and the locale's word for its kind.
const FACTS: &str = r#"{"kind":"unknown","shell":"browser","appVersion":"unbekannt"}"#;
const LABEL: &str = "Unknown";
/// The locale's „Device N" in the writer's environment (it carries no number there).
const NUMBERED: &str = "Numbered";

/// The file sorts members; a received entry and a paired key come with their
/// own text (`deviceText`, `jwkText`) in JavaScript's member order.
fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-roster.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The keys the roster part writes — checked after every step.
const OWNED: &[(&str, LocalKey)] = &[
    ("aregoland_account_devices", keys::AREGOLAND_ACCOUNT_DEVICES),
    ("aregoland_account_devices_share_at", keys::AREGOLAND_ACCOUNT_DEVICES_SHARE_AT),
    ("aregoland_own_device_profile", keys::AREGOLAND_OWN_DEVICE_PROFILE),
    ("aregoland_own_device_name", keys::AREGOLAND_OWN_DEVICE_NAME),
];

fn key_named(name: &str) -> LocalKey {
    match name {
        "aregoland_identity" => keys::AREGOLAND_IDENTITY,
        "aregoland_elected_main_device" => keys::AREGOLAND_ELECTED_MAIN_DEVICE,
        "aregoland_eudi_hash" => keys::AREGOLAND_EUDI_HASH,
        other => OWNED.iter().find(|(n, _)| *n == other).unwrap_or_else(|| panic!("no key {other}")).1.clone(),
    }
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
    forgotten: HashSet<String>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, forgotten: HashSet::new() }
}

fn iso(ms: i64) -> String {
    aregoland_core::js::iso(ms)
}


impl Rig {
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "roster": a })).map_err(|e| e.to_string())
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "roster": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn text(&self, key: &LocalKey) -> Value {
        self.store.get(key).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
    /// `loadIdentity()` through card 2's identity part (as text: member order kept).
    fn identity(&mut self) -> Option<Jv> {
        let r = self.m.act(Card::Account, json!({ "identity": { "op": "load" } })).unwrap();
        r.as_str().map(|s| Jv::parse(s).unwrap())
    }
    fn self_id(&mut self) -> String {
        match self.identity().and_then(|i| i.get("deviceId").cloned()) {
            Some(Jv::Str(s)) => String::from_utf16(&s).unwrap(),
            _ => String::new(),
        }
    }

    /// `ensureSelf()`; the list event when it changed.
    fn ensure(&mut self, events: &mut bool) -> Result<Value, String> {
        let Some(id) = self.identity() else { return Ok(Value::Null) };
        let (Some(Jv::Str(d)), Some(jwk)) = (id.get("deviceId"), id.get("publicKeyJwk").filter(|j| j.truthy())) else { return Ok(Value::Null) };
        if d.is_empty() {
            return Ok(Value::Null);
        }
        let main = id.get("isMainDevice") == Some(&Jv::Bool(true));
        let r = self.act(json!({ "op": "ensure", "deviceId": String::from_utf16(d).unwrap(), "publicKeyJwk": jwk.text(), "isMain": main }))?;
        *events |= r["changed"] == json!(true);
        Ok(r["entry"].clone())
    }

    /// `mergeDevice(device)`; `text` is `JSON.stringify(device)`.
    fn merge(&mut self, text: &str, events: &mut bool) -> Result<bool, String> {
        let dj = Jv::parse(text).unwrap();
        let device = dj.to_value();
        if !dj.truthy() {
            return Ok(false);
        }
        let forgotten = device.is_object() && device["deviceId"].as_str().is_some_and(|d| self.forgotten.contains(d));
        if self.ask(json!({ "q": "admit", "device": text, "forgotten": forgotten })) != json!(true) {
            return Ok(false);
        }
        let certifies = KEYS.iter().any(|(id, jwk)| device["deviceId"] == json!(id) && device["publicKeyJwk"] == serde_json::from_str::<Value>(jwk).unwrap());
        if !certifies {
            return Ok(false);
        }
        let self_id = self.self_id();
        let changed = self.act(json!({ "op": "merge", "device": text, "selfId": self_id }))? == json!(true);
        *events |= changed;
        Ok(changed)
    }

    /// `readOwnClusterDevices()` over the step's registry answer, as the web
    /// hands it to the core: `{self, devices}` — no answer is `unanswered`,
    /// an answer without this device `missing` (the writer has no separated
    /// profile).
    fn cluster(&mut self, server: &Value) -> Value {
        let unanswered = json!({ "self": "unanswered", "devices": [] });
        let Some(Value::Array(a)) = server.get("/identity/list") else { return unanswered };
        let rows = match (a[0] == json!(200), a[1]["linked_identities"].as_array()) {
            (true, Some(rows)) if !rows.is_empty() => rows.clone(),
            _ => return unanswered,
        };
        let self_id = self.self_id();
        let open = |r: &&Value| r["is_separated"] != json!(true);
        let devices: Vec<Value> = rows.iter().filter(open).map(|r| json!({ "deviceId": r["device_id"], "isStorageDevice": r["is_storage_device"] == json!(true) })).collect();
        if !rows.iter().filter(open).any(|r| r["device_id"] == json!(self_id)) {
            return json!({ "self": "missing", "devices": devices });
        }
        json!({ "self": "listed", "devices": devices })
    }
}

#[test]
fn account_roster_vectors() {
    let doc = vectors();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        r.now.store(T0, Ordering::SeqCst);
        for step in sc["steps"].as_array().unwrap() {
            let what = format!("{} {}", sc["name"], step.to_string().chars().take(160).collect::<String>());
            if let Some(n) = step.get("now").and_then(Value::as_i64) {
                r.now.store(n, Ordering::SeqCst);
            }
            let mut ret = Value::Null;
            let mut threw = false;
            let mut changed = false;
            match step["op"].as_str().unwrap() {
                "raw" => {
                    let key = key_named(step["key"].as_str().unwrap());
                    match &step["value"] {
                        Value::Null => r.store.remove(&key).unwrap(),
                        Value::String(s) => r.store.put(&key, s.as_bytes()).unwrap(),
                        other => panic!("{other}"),
                    }
                }
                "token" => {}
                "list" => ret = r.ask(json!({ "q": "list" })),
                "ownProfile" => ret = r.ask(json!({ "q": "ownProfile" })),
                "shareAt" => take(r.act(json!({ "op": "shareAt" })), &mut ret, &mut threw),
                // The writer records `JSON.stringify(ensureSelf())`: no entry is `"null"`.
                "ensure" => take(r.ensure(&mut changed).map(|e| if e.is_null() { json!("null") } else { e }), &mut ret, &mut threw),
                "announce" => take(r.ensure(&mut changed).map(|_| Value::Null), &mut ret, &mut threw),
                "merge" => {
                    let text = step["deviceText"].as_str().unwrap().to_string();
                    take(r.merge(&text, &mut changed).map(Value::Bool), &mut ret, &mut threw)
                }
                "refresh" => {
                    let self_id = r.self_id();
                    if !self_id.is_empty() {
                        match r.act(json!({ "op": "refresh", "selfId": self_id, "facts": FACTS, "label": LABEL })) {
                            Ok(v) if v == json!(true) => take(r.ensure(&mut changed).map(|_| Value::Null), &mut ret, &mut threw),
                            Ok(_) => {}
                            Err(_) => threw = true,
                        }
                    }
                }
                op @ ("rename" | "peerName") => {
                    let id = step["id"].as_str().unwrap();
                    if op == "rename" && id.is_empty() {
                        ret = json!(false);
                    } else {
                        let self_id = r.self_id();
                        let mut a = json!({ "op": op, "deviceId": id, "name": step["name"], "selfId": self_id });
                        if op == "peerName" {
                            a["profileAt"] = step["at"].clone();
                        }
                        match r.act(a) {
                            Ok(v) => {
                                changed = !v.is_null();
                                ret = json!(changed);
                            }
                            Err(_) => threw = true,
                        }
                    }
                }
                "forget" => {
                    let id = step["id"].as_str().unwrap().to_string();
                    let self_id = r.self_id();
                    if r.ask(json!({ "q": "forgettable", "deviceId": id, "selfId": self_id })) != json!(true) {
                        ret = json!(false);
                    } else {
                        r.forgotten.insert(id.clone());
                        match r.act(json!({ "op": "forget", "deviceId": id })) {
                            Ok(v) => {
                                changed = v == json!(true);
                                ret = v;
                            }
                            Err(_) => threw = true,
                        }
                    }
                }
                "paired" => {
                    let id = step["id"].as_str().unwrap().to_string();
                    if id.is_empty() {
                        ret = json!(false);
                    } else {
                        r.forgotten.remove(&id);
                        let device = format!(
                            r#"{{"deviceId":{},"publicKeyJwk":{},"isMain":false,"updatedAt":"{}"}}"#,
                            Jv::s(&id).text(),
                            step["jwkText"].as_str().unwrap(),
                            iso(r.now.load(Ordering::SeqCst))
                        );
                        take(r.merge(&device, &mut changed).map(Value::Bool), &mut ret, &mut threw);
                    }
                }
                "prune" => {
                    let cluster = r.cluster(&step["server"]);
                    let self_id = r.self_id();
                    match r.act(json!({ "op": "prune", "cluster": cluster.to_string(), "selfId": self_id })) {
                        Ok(v) => changed = v == json!(true),
                        Err(_) => threw = true,
                    }
                }
                "count" => {
                    if !r.ask(json!({ "q": "count" })).is_null() {
                        let cluster = r.cluster(&step["server"]);
                        ret = r.ask(json!({ "q": "count", "cluster": cluster.to_string() }));
                    }
                }
                "labels" => {
                    let devices = &step["devices"];
                    let numbered: Vec<String> = (1..=devices.as_array().unwrap().len()).map(|_| NUMBERED.to_string()).collect();
                    match r.m.query(Card::Account, json!({ "roster": { "q": "labels", "devices": devices.to_string(), "numbered": numbered } })) {
                        Ok(v) => ret = v,
                        Err(_) => threw = true,
                    }
                }
                "has" => {
                    let p = step.get("profile").cloned().unwrap_or(Value::Null);
                    ret = r.ask(json!({ "q": "hasProfile", "profile": p.to_string() }));
                }
                "kind" => {
                    let ua = step.get("ua").and_then(Value::as_str).unwrap_or("");
                    let touch = match step.get("ua") {
                        None => Value::Null,
                        Some(_) => step.get("touch").map_or(json!(0), |t| match t {
                            Value::String(s) => s.parse::<f64>().map_or(Value::Null, |n| json!(n)),
                            other => other.clone(),
                        }),
                    };
                    ret = r.ask(json!({ "q": "kind", "platform": "", "ua": ua, "touch": touch }));
                }
                other => panic!("no op {other}"),
            }
            assert_eq!(threw, step["error"] == json!("threw"), "throw of {what}");
            assert_eq!(ret, step["ret"], "answer of {what}");
            let heard = step["events"].as_array().unwrap().iter().any(|e| e["type"] == json!("aregoland-account-devices-updated"));
            assert_eq!(changed, heard, "list event of {what}");
            for (name, key) in OWNED {
                assert_eq!(r.text(key), step["after"][name], "{name} after {what}");
            }
            steps += 1;
        }
    }
    assert!(steps > 150, "the vectors carry every step ({steps})");
}

/// The writer's clock at the start of every scenario (`env.ts` `FIXED_NOW`, 2026-10-21T12:00:00Z).
const T0: i64 = 1_792_584_000_000;

fn take(v: Result<Value, String>, ret: &mut Value, threw: &mut bool) {
    match v {
        Ok(v) => *ret = v,
        Err(_) => *threw = true,
    }
}
