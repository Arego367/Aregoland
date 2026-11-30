//! The account card's roster shared with contacts, against the web app's
//! vectors (account-rosters.json, 3906p; writer
//! `scripts/native-shared/vectors/account-rosters.ts`, written before the web
//! ran them on the core): every step goes through card 2's JSON face exactly
//! as the adapters in `device-roster-share.ts`, `roster-attestation.ts`,
//! `peer-device-names.ts` and `contact-device-rosters.ts` call it, with what
//! stays on the web done here as the web does it — the session's proven ids
//! and removal counter, the proven-event, a listed key's self-certification
//! (from the writer's four fixed keys). Inputs come from each step's wire
//! text (the file sorts members; the forms are signed in JavaScript's order).

use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const KEYS: &[(&str, &str)] = &[
    ("6e931b009803cfde0c0f6736", r#"{"kty":"EC","crv":"P-256","x":"pX8NAX0ZEZryZu0GNiBD2qw40GfKXUI6LKMNAdj4SYM","y":"HLA3aZ2ZOw1MTGfCtupJuYnfuts3Ysu0RcgKu8PZDKA","ext":true}"#),
    ("a6676c0a1b79cee8594dd767", r#"{"kty":"EC","crv":"P-256","x":"PD6c_XU1ewgJ8tBYPHyylwpsmMrRpzTCu_ny7lNobwo","y":"Jjxx1QsaP6Xjpc_8FERalcqkx3s8LZZKMNcReufci3A","ext":true}"#),
    ("b57a6da772ba97ca36a7c4a6", r#"{"kty":"EC","crv":"P-256","x":"ikDuEfH1wIVukQVBsgqXnM4S-spgxKTZoHSArj9F4_A","y":"oyk9QzaK2lkX-wGSbBL3GB_FwxIE8qZit9zS3_DMqhY","ext":true}"#),
    ("76440e38104750fdf8c41a14", r#"{"kty":"EC","crv":"P-256","x":"7ltNOiShB7F8uCWOqe5nzHTHz6mP5pBt_ryCHl2Lt7g","y":"HKjJhbx6_gSq9oE6PjAnRlZDK9L17mLVwN8ShrIGiwA","ext":true}"#),
    ("27ef52af6ed664300ad1f49a", r#"{"kty":"EC","crv":"P-256","x":"L8PJ2S6bTn2GZXtehJykKIdB0szzxdRSihmFDcx41aA","y":"hjsKGIfGo062yPEol1DYskFgNTUUV1Uip6fvng0OE0U","ext":true}"#),
    ("5a7dadbd7ea08a21a4670aba", r#"{"kty":"EC","crv":"P-256","x":"DGzOzeUsvxwxguM7A5y4LmHeaV4taX9rFPpdyjHxBQY","y":"yVQerDlDEVdPvNF7vr7eeaLlAYmw-fhQEOWva5zGI0M","ext":true}"#)
];

/// The writer's one real attestation (`ATT` in the writer): the web's check
/// proves both devices exactly when this signature comes for this contact and
/// version — signatures are the web's, this stands in for its answer.
const ATT_SIG: &str = "mFEN2GbY8voi46voVvGRdvDoOQW0bf+GKPMgsKraem+QienNrQQ3mVN2Ct74K1ki/AkIP7acYIiE309sMP8wiA==";
const ATT_CONTACT: &str = "6e931b009803cfde0c0f6736";
const ATT_PROVEN: &[&str] = &["6e931b009803cfde0c0f6736", "a6676c0a1b79cee8594dd767"];
const ATT_U: &str = "2026-10-21T11:30:00.000Z";

/// `verifyRosterAttestation(contact, msg)` as the web answers it here.
fn verify(contact: &str, msg: &Jv) -> Vec<String> {
    let ok = contact == ATT_CONTACT
        && msg.get("rosterAttestation").is_some_and(|v| v.is_str(ATT_SIG))
        && msg.get("updatedAt").is_some_and(|v| v.is_str(ATT_U))
        && msg.get("accountKeyJwk").is_some_and(Jv::truthy);
    if ok { ATT_PROVEN.iter().map(|s| s.to_string()).collect() } else { Vec::new() }
}

/// The writer's clock at the start of every scenario (2026-10-21T12:00:00Z).
const T0: i64 = 1_792_584_000_000;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-rosters.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const OWNED: &[(&str, LocalKey)] = &[
    ("aregoland_contact_device_rosters", keys::AREGOLAND_CONTACT_DEVICE_ROSTERS),
    ("aregoland_peer_device_names", keys::AREGOLAND_PEER_DEVICE_NAMES),
    ("aregoland_account_devices_share_sig", keys::AREGOLAND_ACCOUNT_DEVICES_SHARE_SIG),
];

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
    /// The session's proven ids per contact, in insertion order (`provenAttested`).
    proven: Vec<(String, Vec<String>)>,
    removals: HashMap<String, i64>,
    events: Vec<Value>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, proven: Vec::new(), removals: HashMap::new(), events: Vec::new() }
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "rosters": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "rosters": a })).map_err(|e| e.to_string())
    }
    fn text(&self, key: &LocalKey) -> Value {
        self.store.get(key).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
    fn proven_of(&self, c: &str) -> Vec<String> {
        self.proven.iter().find(|(k, _)| k == c).map(|(_, v)| v.clone()).unwrap_or_default()
    }
    /// TS `noteProven`.
    fn note(&mut self, c: &str, ids: Vec<String>) {
        let before = self.proven_of(c);
        if ids.is_empty() {
            self.proven.retain(|(k, _)| k != c);
        } else if let Some(slot) = self.proven.iter_mut().find(|(k, _)| k == c) {
            slot.1 = ids.clone();
        } else {
            self.proven.push((c.to_string(), ids.clone()));
        }
        // Which ids are new is the core's (5461).
        let added: Vec<String> = serde_json::from_value(self.ask(json!({ "q": "added", "contact": c, "before": before, "ids": ids })).unwrap()).unwrap();
        if !added.is_empty() {
            self.events.push(json!({ "type": "aregoland-contact-devices-proven", "detail": { "contactDeviceId": c, "added": added } }));
        }
    }
    /// `saveVerifiedContactRoster`.
    fn save_verified(&mut self, c: &str, msg: &Jv, with_profiles: bool, attested: Vec<String>, removals_before: i64) -> Result<bool, String> {
        let wire = msg.text();
        let updated = msg.get("updatedAt").map_or_else(|| "null".to_string(), Jv::text);
        if self.ask(json!({ "q": "stale", "contact": c, "updatedAt": updated }))? == json!(true) {
            let before = self.proven_of(c);
            let ids = self.act(json!({ "op": "upgrade", "contact": c, "msg": wire, "attested": attested, "before": before }))?;
            let Some(ids) = ids.as_array() else { return Ok(false) };
            self.note(c, ids.iter().map(|v| v.as_str().unwrap().to_string()).collect());
            return Ok(true);
        }
        let mut kept = Vec::new();
        if let Some(Jv::Arr(devices)) = msg.get("devices") {
            for d in devices {
                if !d.truthy() {
                    continue;
                }
                let k = self.ask(json!({ "q": "kept", "device": d.text(), "withProfiles": with_profiles }))?;
                let Some(k) = k.as_str() else { continue };
                let certifies = KEYS.iter().any(|(id, jwk)| d.get("deviceId").is_some_and(|x| x.is_str(id)) && d.get("publicKeyJwk").map(|j| j.to_value()) == Some(serde_json::from_str::<Value>(jwk).unwrap()));
                if certifies {
                    kept.push(k.to_string());
                }
            }
        }
        if kept.is_empty() || *self.removals.get(c).unwrap_or(&0) != removals_before {
            return Ok(false);
        }
        let ids = self.act(json!({ "op": "save", "contact": c, "msg": wire, "kept": kept, "attested": attested }))?;
        let Some(ids) = ids.as_array() else { return Ok(false) };
        self.note(c, ids.iter().map(|v| v.as_str().unwrap().to_string()).collect());
        Ok(true)
    }
}

fn s(v: &Jv) -> String {
    String::from_utf16(v.as_str().unwrap()).unwrap()
}

#[test]
fn account_rosters_vectors() {
    let doc = vectors();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        for step in sc["steps"].as_array().unwrap() {
            let what = format!("{} {} {}", sc["name"], step["op"], step["wire"].as_str().unwrap_or("").chars().take(300).collect::<String>());
            if let Some(n) = step.get("now").and_then(Value::as_i64) {
                r.now.store(n, Ordering::SeqCst);
            }
            r.events.clear();
            let a = Jv::parse(step["wire"].as_str().unwrap()).unwrap();
            let arg = |k: &str| a.get(k).map_or_else(|| "null".to_string(), Jv::text);
            let res: Result<Value, String> = match step["op"].as_str().unwrap() {
                "raw" => {
                    let key = OWNED.iter().find(|(n, _)| *n == step["key"].as_str().unwrap()).unwrap().1.clone();
                    match &step["value"] {
                        Value::Null => r.store.remove(&key).unwrap(),
                        Value::String(v) => r.store.put(&key, v.as_bytes()).unwrap(),
                        other => panic!("{other}"),
                    }
                    Ok(Value::Null)
                }
                "canonRoster" => r.ask(json!({ "q": "canonRoster", "devices": arg("devices"), "updatedAt": arg("updatedAt") })),
                "canonProfiles" => r.ask(json!({ "q": "canonProfiles", "devices": arg("devices") })),
                "canonPeer" => r.ask(json!({ "q": "canonPeer", "rows": arg("rows") })),
                "attestable" => r.ask(json!({ "q": "attestable", "devices": arg("devices") })),
                "canonAttestation" => r.ask(json!({ "q": "canonAttestation", "sender": arg("sender"), "devices": arg("devices"), "updatedAt": arg("updatedAt") })),
                "sigRead" => r.ask(json!({ "q": "cachedSig", "updatedAt": s(a.get("updatedAt").unwrap()) })),
                "sigWrite" => r.act(json!({ "op": "writeSig", "updatedAt": s(a.get("updatedAt").unwrap()), "signature": s(a.get("signature").unwrap()) })).map(|_| Value::Null),
                "peerGet" => r.ask(json!({ "q": "peerName", "deviceId": s(a.get("id").unwrap()) })).map(|v| if v.is_null() { json!("null") } else { v }),
                "peerAll" => r.ask(json!({ "q": "peerNames" })),
                "peerSet" => r.act(json!({ "op": "setPeerName", "deviceId": s(a.get("id").unwrap()), "name": s(a.get("name").unwrap()) })).map(|v| if v.is_null() { json!("null") } else { v }),
                "peerDrop" => r.act(json!({ "op": "dropPeerName", "deviceId": s(a.get("id").unwrap()), "other": s(a.get("other").unwrap()) })),
                "peerForget" => r.act(json!({ "op": "forgetPeerNames", "ids": a.get("ids").unwrap().to_value() })).map(|_| Value::Null),
                "save" => {
                    let c = s(a.get("contact").unwrap());
                    let msg = a.get("msg").unwrap().clone();
                    let gated = r.ask(json!({ "q": "gate", "contact": c, "msg": msg.text() })).unwrap() == json!(true);
                    if gated {
                        let before = *r.removals.get(&c).unwrap_or(&0);
                        let with = a.get("withProfiles") == Some(&Jv::Bool(true));
                        let attested = verify(&c, &msg);
                        r.save_verified(&c, &msg, with, attested, before).map(Value::Bool)
                    } else {
                        Ok(json!(false))
                    }
                }
                "devices" => r.ask(json!({ "q": "devices", "contact": s(a.get("contact").unwrap()) })),
                "attested" => {
                    let c = s(a.get("contact").unwrap());
                    let ids = r.proven_of(&c);
                    r.ask(json!({ "q": "attested", "contact": c, "ids": ids }))
                }
                "find" => {
                    let proven: serde_json::Map<String, Value> = r.proven.iter().map(|(k, v)| (k.clone(), json!(v))).collect();
                    r.ask(json!({ "q": "find", "deviceId": s(a.get("id").unwrap()), "proven": serde_json::to_string(&proven).unwrap() }))
                }
                "all" => r.ask(json!({ "q": "all" })).map(|v| {
                    // The web adds the session's ids to each row: knownDeviceId, devices, attestedIds.
                    let Jv::Arr(rows) = Jv::parse(v.as_str().unwrap()).unwrap() else { panic!("rows") };
                    let text: Vec<String> = rows.iter().map(|row| {
                        let k = s(row.get("knownDeviceId").unwrap());
                        let mut parts = vec![format!(r#""knownDeviceId":{}"#, Jv::s(&k).text())];
                        if let Some(d) = row.get("devices") {
                            parts.push(format!(r#""devices":{}"#, d.text()));
                        }
                        parts.push(format!(r#""attestedIds":{}"#, json!(r.proven_of(&k))));
                        format!("{{{}}}", parts.join(","))
                    }).collect();
                    json!(format!("[{}]", text.join(",")))
                }),
                "legacy" => r.ask(json!({ "q": "legacy" })),
                "remove" => {
                    let c = s(a.get("contact").unwrap());
                    if !c.is_empty() {
                        *r.removals.entry(c.clone()).or_insert(0) += 1;
                        if r.act(json!({ "op": "remove", "contact": c })).unwrap() == json!(true) {
                            r.proven.retain(|(k, _)| *k != c);
                        }
                    }
                    Ok(Value::Null)
                }
                "verifyStored" => r.ask(json!({ "q": "stored" })).map(|v| {
                    let rows = v.as_array().unwrap().clone();
                    let (mut checked, mut proven) = (0, 0);
                    for row in rows {
                        checked += 1;
                        let c = row["contact"].as_str().unwrap().to_string();
                        let ids = verify(&c, &Jv::parse(row["msg"].as_str().unwrap()).unwrap());
                        // What the stored list knew, and nothing when its signature changed: the core's (5461).
                        let sig = row["sig"].to_string();
                        let next = r.ask(json!({ "q": "recheck", "contact": c, "ids": ids, "known": row["known"], "sig": sig })).unwrap();
                        if next.is_null() {
                            continue;
                        }
                        let next: Vec<String> = serde_json::from_value(next).unwrap();
                        if !next.is_empty() {
                            proven += 1;
                        }
                        r.note(&c, next);
                    }
                    json!({ "geprueft": checked, "belegt": proven })
                }),
                other => panic!("no op {other}"),
            };
            let (ret, threw) = match res {
                Ok(v) => (v, false),
                Err(_) => (Value::Null, true),
            };
            assert_eq!(threw, step["error"] == json!("threw"), "throw of {what}");
            if !threw {
                assert_eq!(ret, step["ret"], "answer of {what}");
            }
            assert_eq!(Value::Array(r.events.clone()), step["events"], "events of {what}");
            for (name, key) in OWNED {
                assert_eq!(r.text(key), step["after"][name], "{name} after {what}");
            }
            steps += 1;
        }
    }
    assert!(steps > 140, "the vectors carry every step ({steps})");
}
