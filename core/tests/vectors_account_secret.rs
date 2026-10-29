//! The account card's secret, rotation, proof fingerprint and whoami
//! readers, against the web app's vectors (account-secret.json, 3996a;
//! writer `scripts/native-shared/vectors/account-secret.ts`, written before
//! the web ran them on the core): every step goes through card 2's JSON face
//! exactly as the adapters (`account-secret.ts`, `account-secret-rotation.ts`,
//! `account-proof-fp.ts`, `account-truth.ts`) call it, and gives the same
//! answers, stores the same bytes in every key the parts own and sends the
//! same frames. What the adapters keep on the web is done here as they do it:
//! the session's stand-in secret, a fresh secret (taken from the vector), the
//! signatures and the seal (the tape of what the web signed and sealed —
//! checked against the core's strings, then used), the registry with its
//! minute's cache, the one-time keys.

use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-secret.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const SECRET_OWNED: &[(&str, LocalKey)] = &[
    ("aregoland_account_secret", keys::AREGOLAND_ACCOUNT_SECRET),
    ("aregoland_account_secret_prev", keys::AREGOLAND_ACCOUNT_SECRET_PREV),
    ("aregoland_account_secret_prev_at", keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT),
    ("aregoland_account_secret_rotated_at", keys::AREGOLAND_ACCOUNT_SECRET_ROTATED_AT),
];
const ROTATION_OWNED: &[(&str, LocalKey)] = &[
    ("aregoland_account_secret", keys::AREGOLAND_ACCOUNT_SECRET),
    ("aregoland_account_secret_prev", keys::AREGOLAND_ACCOUNT_SECRET_PREV),
    ("aregoland_account_secret_prev_at", keys::AREGOLAND_ACCOUNT_SECRET_PREV_AT),
    ("aregoland_account_secret_rotated_at", keys::AREGOLAND_ACCOUNT_SECRET_ROTATED_AT),
    ("aregoland_account_secret_rotation_pending", keys::AREGOLAND_ACCOUNT_SECRET_ROTATION_PENDING),
];

struct Dev {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn dev(now: &Arc<AtomicI64>) -> Dev {
    let store = Arc::new(MemoryStore::new());
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Dev { m: AppModel::new(cx), store }
}

impl Dev {
    fn ask(&self, part: &str, q: Value) -> Value {
        self.m.query(Card::Account, json!({ part: q })).unwrap_or_else(|e| panic!("{part} {q}: {e}"))
    }
    fn act(&mut self, part: &str, a: Value) -> Value {
        self.m.act(Card::Account, json!({ part: a })).unwrap_or_else(|e| panic!("{part} {a}: {e}"))
    }
    fn raw(&self, k: &LocalKey) -> Value {
        match self.store.get(k).unwrap() {
            Some(b) => json!(String::from_utf8(b).unwrap()),
            None => Value::Null,
        }
    }
    fn set_raw(&self, k: &LocalKey, v: &Value) {
        match v.as_str() {
            Some(t) => self.store.put(k, t.as_bytes()).unwrap(),
            None => self.store.remove(k).unwrap(),
        }
    }
    fn check(&self, owned: &[(&str, LocalKey)], want: &Value, at: &str) {
        for (name, k) in owned {
            assert_eq!(self.raw(k), want[*name], "{at}: stored {name}");
        }
    }
}

fn text(v: &str) -> Value {
    json!(json!(v).to_string())
}

fn key_of(name: &str) -> &'static LocalKey {
    SECRET_OWNED.iter().chain(ROTATION_OWNED).find(|(n, _)| *n == name).map(|(_, k)| k).unwrap_or_else(|| panic!("no key {name}"))
}

// ── the secret on one device ────────────────────────────────────────────────

/// `account-secret.ts` as an adapter: the session's stand-in stays here.
struct SecretWeb {
    d: Dev,
    fallback: Option<String>,
}

impl SecretWeb {
    fn get(&self) -> Option<String> {
        self.d.ask("secret", json!({ "q": "current" })).as_str().map(str::to_string).or_else(|| self.fallback.clone())
    }
    fn set(&mut self, secret: &str) {
        let normalized = secret.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}').to_string();
        if normalized.is_empty() || self.get().as_deref() == Some(normalized.as_str()) {
            return;
        }
        self.fallback = Some(normalized.clone());
        self.d.act("secret", json!({ "op": "put", "secret": normalized }));
    }
    fn apply(&mut self, secret: &str, at: &str) {
        let current = self.get();
        let normalized = self.d.act("secret", json!({ "op": "rotate", "secret": secret, "rotatedAt": at, "current": current }));
        let Some(n) = normalized.as_str().map(str::to_string) else { return };
        self.set(&n);
        self.d.act("secret", json!({ "op": "guard", "rotatedAt": at }));
    }
}

#[test]
fn the_secret_step_by_step() {
    let v = vectors();
    let now = Arc::new(AtomicI64::new(0));
    let mut w = SecretWeb { d: dev(&now), fallback: None };
    let steps = v["secret"].as_array().unwrap();
    assert!(steps.len() > 50);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("secret step {i} {}", step["op"]);
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        let ret = match step["op"].as_str().unwrap() {
            "get" => json!(w.get()),
            "rotatedAt" => w.d.ask("secret", json!({ "q": "rotatedAt" })),
            "prev" => w.d.act("secret", json!({ "op": "prev" })),
            "clearPrev" => w.d.act("secret", json!({ "op": "clearPrev" })),
            "ensure" => match w.get() {
                Some(existing) => {
                    if w.fallback.as_deref() == Some(existing.as_str()) {
                        w.d.act("secret", json!({ "op": "put", "secret": existing }));
                    }
                    json!(existing)
                }
                None => {
                    // A fresh secret is the platform's randomness: the vector's.
                    let fresh = step["ret"].as_str().unwrap().to_string();
                    w.fallback = Some(fresh.clone());
                    w.d.act("secret", json!({ "op": "put", "secret": fresh }));
                    json!(fresh)
                }
            },
            "set" => {
                w.set(step["secret"].as_str().unwrap());
                Value::Null
            }
            "apply" => {
                w.apply(step["secret"].as_str().unwrap(), step["at"].as_str().unwrap());
                Value::Null
            }
            "clock" => Value::Null,
            "raw" => {
                w.d.set_raw(key_of(step["key"].as_str().unwrap()), &step["value"]);
                Value::Null
            }
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(ret, step["ret"], "{at}");
        w.d.check(SECRET_OWNED, &step["store"], &at);
    }
}

// ── the rotation between devices ────────────────────────────────────────────

/// The web's side of the handshake, shared by the simulated devices as the
/// writer's single process shared it: the one-time keys, the registry's
/// cache, the seals made so far.
#[derive(Default)]
struct Platform {
    /// `${from}:${rotatedAt}` → the one-time public key (`eph`) it answers.
    eph: HashMap<String, String>,
    /// sealed text → (inner record, recipient, one-time key).
    seals: HashMap<String, (String, String, String)>,
    /// The registry's last answer (device ids) and the minute's cache.
    registry: Vec<String>,
    cache: Option<(i64, Vec<String>)>,
}

struct World2 {
    devs: HashMap<String, Dev>,
    ids: HashMap<String, String>,
    keys: HashMap<String, Value>,
    p: Platform,
    now: Arc<AtomicI64>,
}

impl World2 {
    fn name_of(&self, id: &str) -> Option<String> {
        self.ids.iter().find(|(_, v)| v.as_str() == id).map(|(k, _)| k.clone())
    }
    /// `rosterPubkey`: the stranger's roster holds only itself.
    fn roster_key(&self, me: &str, id: &str) -> Option<Value> {
        let roster: Vec<&str> = if me == "FD" { vec!["FD"] } else { vec!["RM", "T1", "T2", "XD"] };
        let name = self.name_of(id)?;
        roster.contains(&name.as_str()).then(|| self.keys[&name].clone())
    }
    /// `isStillLinked` with its 60 s cache (shared, as in the writer's process).
    fn still_linked(&mut self, me: &str, id: &str) -> bool {
        let now = self.now.load(Ordering::SeqCst);
        if self.p.cache.as_ref().is_none_or(|(at, _)| now - at > 60_000) {
            let my_id = &self.ids[me];
            if !self.p.registry.contains(my_id) {
                return false;
            }
            self.p.cache = Some((now, self.p.registry.clone()));
        }
        self.p.cache.as_ref().unwrap().1.iter().any(|x| x == id)
    }
}

fn wire(v: &Value) -> Value {
    json!(v.to_string())
}

#[test]
fn the_rotation_step_by_step() {
    let v = vectors();
    let now = Arc::new(AtomicI64::new(v["t0"].as_i64().unwrap()));
    let mut w = World2 { devs: HashMap::new(), ids: HashMap::new(), keys: HashMap::new(), p: Platform::default(), now: now.clone() };
    for (name, d) in v["devices"].as_object().unwrap() {
        w.ids.insert(name.clone(), d["id"].as_str().unwrap().to_string());
        w.keys.insert(name.clone(), d["publicKeyJwk"].clone());
        let dv = dev(&now);
        dv.store.put(&keys::AREGOLAND_ACCOUNT_SECRET, b"alt-geheim").unwrap();
        w.devs.insert(name.clone(), dv);
    }
    let steps = v["rotation"].as_array().unwrap();
    let mut sends = 0;
    for (i, step) in steps.iter().enumerate() {
        let at = format!("rotation step {i} {}", step["op"]);
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        if let Some(reg) = step["registry"].as_array() {
            w.p.registry = reg.iter().map(|n| w.ids[n.as_str().unwrap()].clone()).collect();
        }
        let me = step["dev"].as_str().unwrap_or("").to_string();
        let my_id = w.ids.get(&me).cloned().unwrap_or_default();
        let signed: Vec<String> = step["signed"].as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()).collect();
        let sealed_tape: Vec<String> = step["sealed"].as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()).collect();
        let want_sent: Vec<(String, String)> = step["sent"].as_array().unwrap().iter().map(|s| (s["to"].as_str().unwrap().to_string(), s["raw"].as_str().unwrap().to_string())).collect();
        let mut sent: Vec<(String, String)> = Vec::new();
        let mut saves = 0;
        let mut ret = Value::Null;
        let mut sign_at = 0usize;
        // The web signs: the tape must hold exactly the core's string.
        macro_rules! sign {
            ($data:expr) => {{
                assert_eq!(signed.get(sign_at).map(String::as_str), Some($data.as_str()), "{at}: what the web signed");
                sign_at += 1;
            }};
        }
        match step["op"].as_str().unwrap() {
            "clock" => {}
            "raw" => {
                w.devs[&me].set_raw(key_of(step["key"].as_str().unwrap()), &step["value"]);
            }
            "pending" => {
                let p = w.devs[&me].ask("rotation", json!({ "q": "pending" }));
                ret = match p.as_str() {
                    Some(t) => serde_json::from_str::<Value>(t).unwrap()["targets"].clone(),
                    None => json!([]),
                };
            }
            "begin" => {
                let targets: Vec<String> = step["targets"].as_array().unwrap().iter().map(|t| w.ids.get(t.as_str().unwrap()).cloned().unwrap_or_default()).collect();
                let d = w.devs.get_mut(&me).unwrap();
                let b: Value = serde_json::from_str(d.ask("rotation", json!({ "q": "begin", "me": text(&my_id), "targets": wire(&json!(targets)) })).as_str().unwrap()).unwrap();
                // The fresh secret is the platform's: the one the vector's device holds after.
                let fresh = step["store"]["aregoland_account_secret"].as_str().unwrap();
                let current = d.ask("secret", json!({ "q": "current" }));
                let n = d.act("secret", json!({ "op": "rotate", "secret": fresh, "rotatedAt": b["rotatedAt"], "current": current }));
                if n.as_str().is_some() {
                    if d.ask("secret", json!({ "q": "current" })).as_str() != n.as_str() {
                        d.act("secret", json!({ "op": "put", "secret": n }));
                    }
                    d.act("secret", json!({ "op": "guard", "rotatedAt": b["rotatedAt"] }));
                }
                if !b["targets"].as_array().unwrap().is_empty() {
                    d.act("rotation", json!({ "op": "save", "pending": wire(&b) }));
                } else {
                    d.act("rotation", json!({ "op": "save" }));
                    d.act("secret", json!({ "op": "clearPrev" }));
                }
                saves += 1;
                w.p.cache = None;
                ret = json!({ "keyRotated": false });
            }
            "nudge" => {
                let peer = step["peer"].as_str().unwrap();
                let peer_id = w.ids.get(peer).cloned().unwrap_or_else(|| peer.to_string());
                let d = w.devs.get_mut(&me).unwrap();
                let r = d.act("rotation", json!({ "op": "nudge", "peer": text(&peer_id) }));
                if let Some(t) = r.as_str() {
                    let rotated_at: String = serde_json::from_str(t).unwrap();
                    let data: String = serde_json::from_str(d.ask("rotation", json!({ "q": "signed", "form": "offer", "target": text(&peer_id), "issuer": text(&my_id), "rotatedAt": text(&rotated_at) })).as_str().unwrap()).unwrap();
                    sign!(data);
                    let sig = serde_json::from_str::<Value>(&want_sent[0].1).unwrap()["sig"].clone();
                    let f = d.ask("rotation", json!({ "q": "frame", "kind": "offer", "from": text(&my_id), "to": text(&peer_id), "rotatedAt": text(&rotated_at), "sig": wire(&sig) }));
                    sent.push((peer_id, f.as_str().unwrap().to_string()));
                }
            }
            "frame" | "offerBy" => {
                let frame_text = step["frameText"].as_str().unwrap().to_string();
                let frame: Value = serde_json::from_str(&frame_text).unwrap();
                let from_peer = match step["op"].as_str().unwrap() {
                    "offerBy" => {
                        // The writer signed this offer itself.
                        sign_at += 1;
                        w.ids[step["by"].as_str().unwrap()].clone()
                    }
                    _ => {
                        let p = step["peer"].as_str().unwrap();
                        w.ids.get(p).cloned().unwrap_or_else(|| p.to_string())
                    }
                };
                let me_t = text(&my_id);
                let frame_w = json!(frame_text);
                let head = w.devs[&me].ask("rotation", json!({ "q": "head", "frame": frame_w, "me": me_t }));
                if let Some(h) = head.as_str() {
                    let h: Value = serde_json::from_str(h).unwrap();
                    let from = h["from"].as_str().unwrap().to_string();
                    let rotated_at = h["rotatedAt"].as_str().unwrap().to_string();
                    let ack = |d: &Dev| d.ask("rotation", json!({ "q": "frame", "kind": "ack", "from": text(&my_id), "to": text(&from), "rotatedAt": text(&rotated_at) })).as_str().unwrap().to_string();
                    match h["kind"].as_str().unwrap() {
                        "offer" => {
                            let held = w.devs[&me].ask("rotation", json!({ "q": "held", "rotatedAt": text(&rotated_at) }));
                            // No account key travels in these vectors: the key is held.
                            if held == json!(true) {
                                sent.push((from_peer.clone(), ack(&w.devs[&me])));
                            } else if let Some(issuer) = w.roster_key(&me, &from) {
                                let ok = w.devs[&me].ask("rotation", json!({ "q": "offerSigned", "frame": frame_w, "me": me_t, "issuer": wire(&issuer) }));
                                if ok == json!(true) && w.still_linked(&me, &from) {
                                    // The one-time key is the platform's: the one the sent request names.
                                    let req: Value = serde_json::from_str(&want_sent[0].1).unwrap();
                                    let eph = req["eph"].as_str().unwrap().to_string();
                                    w.p.eph.insert(format!("{from}:{rotated_at}"), eph.clone());
                                    let d = &w.devs[&me];
                                    let data: String = serde_json::from_str(d.ask("rotation", json!({ "q": "signed", "form": "request", "target": me_t, "issuer": text(&from), "rotatedAt": text(&rotated_at), "extra": text(&eph) })).as_str().unwrap()).unwrap();
                                    sign!(data);
                                    let f = d.ask("rotation", json!({ "q": "frame", "kind": "request", "from": me_t, "to": text(&from), "rotatedAt": text(&rotated_at), "eph": text(&eph), "sig": wire(&req["sig"]) }));
                                    sent.push((from_peer.clone(), f.as_str().unwrap().to_string()));
                                }
                            }
                        }
                        "request" => {
                            let target = w.roster_key(&me, &from);
                            let d = &w.devs[&me];
                            let mut q = json!({ "q": "request", "frame": frame_w, "me": me_t });
                            if let Some(t) = &target {
                                q["target"] = wire(t);
                            }
                            let eph = d.ask("rotation", q);
                            if let Some(eph) = eph.as_str() {
                                let eph: String = serde_json::from_str(eph).unwrap();
                                let secret = d.ask("secret", json!({ "q": "current" })).as_str().unwrap().to_string();
                                let data: String = serde_json::from_str(d.ask("rotation", json!({ "q": "signed", "form": "secret", "target": text(&from), "issuer": me_t, "rotatedAt": text(&rotated_at), "extra": text(&secret) })).as_str().unwrap()).unwrap();
                                sign!(data);
                                let inner_tape: Value = serde_json::from_str(&sealed_tape[0]).unwrap();
                                let inner = d.ask("rotation", json!({ "q": "inner", "secret": text(&secret), "rotatedAt": text(&rotated_at), "issuer": me_t, "sig": wire(&inner_tape["sig"]) }));
                                assert_eq!(inner.as_str(), Some(sealed_tape[0].as_str()), "{at}: the sealed inner record");
                                let deliver: Value = serde_json::from_str(&want_sent[0].1).unwrap();
                                let sealed = deliver["sealed"].as_str().unwrap().to_string();
                                w.p.seals.insert(sealed.clone(), (sealed_tape[0].clone(), from.clone(), eph));
                                let f = d.ask("rotation", json!({ "q": "frame", "kind": "deliver", "from": me_t, "to": text(&from), "rotatedAt": text(&rotated_at), "sealed": text(&sealed) }));
                                sent.push((from_peer.clone(), f.as_str().unwrap().to_string()));
                            }
                        }
                        "deliver" => {
                            let key = format!("{from}:{rotated_at}");
                            let opened = match (w.p.eph.get(&key), frame["sealed"].as_str()) {
                                (Some(eph), Some(s)) if !s.is_empty() => w.p.seals.get(s).filter(|(_, to, e)| *to == my_id && e == eph).map(|(inner, _, _)| inner.clone()),
                                _ => None,
                            };
                            if let Some(inner) = opened {
                                let issuer = w.roster_key(&me, &from);
                                let mut q = json!({ "q": "deliver", "frame": frame_w, "me": me_t, "inner": inner });
                                if let Some(k) = &issuer {
                                    q["issuer"] = wire(k);
                                }
                                let taken = w.devs[&me].ask("rotation", q);
                                if let Some(t) = taken.as_str() {
                                    let t: Value = serde_json::from_str(t).unwrap();
                                    w.p.eph.remove(&key);
                                    let d = w.devs.get_mut(&me).unwrap();
                                    let held = d.ask("rotation", json!({ "q": "held", "rotatedAt": text(&rotated_at) }));
                                    if held == json!(false) {
                                        let current = d.ask("secret", json!({ "q": "current" }));
                                        let n = d.act("secret", json!({ "op": "rotate", "secret": t["secret"], "rotatedAt": rotated_at, "current": current }));
                                        if n.as_str().is_some() {
                                            if d.ask("secret", json!({ "q": "current" })).as_str() != n.as_str() {
                                                d.act("secret", json!({ "op": "put", "secret": n }));
                                            }
                                            d.act("secret", json!({ "op": "guard", "rotatedAt": rotated_at }));
                                        }
                                    }
                                    sent.push((from_peer.clone(), ack(d)));
                                }
                            }
                        }
                        "ack" => {
                            let d = w.devs.get_mut(&me).unwrap();
                            let left = d.act("rotation", json!({ "op": "ack", "from": text(&from), "rotatedAt": text(&rotated_at) }));
                            match left.as_str().unwrap() {
                                "rest" => saves += 1,
                                "last" => {
                                    d.act("rotation", json!({ "op": "save" }));
                                    d.act("secret", json!({ "op": "clearPrev" }));
                                    saves += 1;
                                }
                                _ => {}
                            }
                        }
                        _ => {}
                    }
                }
            }
            other => panic!("{at}: no op {other}"),
        }
        assert_eq!(sign_at, signed.len(), "{at}: everything the web signed");
        assert_eq!(sent, want_sent, "{at}: what went out");
        sends += sent.len();
        let events = step["events"].as_array().unwrap().iter().filter(|e| e == &&json!("aregoland-account-secret-rotation-changed")).count();
        assert_eq!(saves, events, "{at}: the device list's notices");
        assert_eq!(ret, step["ret"], "{at}");
        if !me.is_empty() {
            w.devs[&me].check(ROTATION_OWNED, &step["store"], &at);
        }
    }
    assert!(sends >= 12, "the handshake ran");
}

// ── the proof fingerprint ───────────────────────────────────────────────────

#[test]
fn the_proof_fingerprint_step_by_step() {
    let v = vectors();
    let now = Arc::new(AtomicI64::new(0));
    let mut d = dev(&now);
    let steps = v["proof"].as_array().unwrap();
    assert!(steps.len() > 60);
    let t = |step: &Value, k: &str| step.get(format!("{k}Text")).cloned();
    for (i, step) in steps.iter().enumerate() {
        let at = format!("proof step {i} {}", step["op"]);
        let mut events = 0;
        let parsed = |v: Value| -> Value {
            match v.as_str() {
                Some(t) => serde_json::from_str(t).unwrap(),
                None => Value::Null,
            }
        };
        let with = |mut q: Value, k: &str, step: &Value| {
            if let Some(x) = t(step, k).filter(|x| x != &json!("null")) {
                q[k] = x;
            }
            q
        };
        let ret = match step["op"].as_str().unwrap() {
            "get" => parsed(d.ask("proofFp", json!({ "q": "get" }))),
            "parse" => {
                let mut q = json!({ "q": "parse" });
                if let Some(r) = step["rawText"].as_str() {
                    q["raw"] = json!(r);
                }
                parsed(d.ask("proofFp", q))
            }
            "verdict" => d.ask("proofFp", json!({ "q": "verdict", "fp": t(step, "fp").unwrap() })),
            "matches" => d.ask("proofFp", with(json!({ "q": "matches" }), "proof", step)),
            "adopt" => {
                let r = d.act("proofFp", with(json!({ "op": "adopt", "proof": t(step, "proof").unwrap() }), "prev", step));
                if r["wrote"] == json!(true) {
                    events += 1;
                }
                r["ret"].clone()
            }
            "snap" => Value::Null,
            "may" => d.ask("proofFp", with(with(json!({ "q": "may" }), "stored", step), "incoming", step)),
            "take" => {
                let r = d.act("proofFp", with(json!({ "op": "take" }), "raw", step));
                if r["wrote"] == json!(true) {
                    events += 1;
                }
                r["ok"].clone()
            }
            "store" => {
                let r = d.act("proofFp", json!({ "op": "store", "rec": t(step, "rec").unwrap() }));
                if r == json!(true) && step["announce"] != json!(false) {
                    events += 1;
                }
                r
            }
            "clear" => {
                d = dev(&now);
                Value::Null
            }
            "raw" => {
                d.set_raw(&keys::AREGOLAND_ACCOUNT_PROOF_FP, &step["value"]);
                Value::Null
            }
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        assert_eq!(ret, step["ret"], "{at}");
        let want_events = step["events"].as_array().unwrap().iter().filter(|e| e == &&json!("aregoland-account-proof-fp-changed")).count();
        assert_eq!(events, want_events, "{at}: the change event");
        assert_eq!(d.raw(&keys::AREGOLAND_ACCOUNT_PROOF_FP), step["store"]["aregoland_account_proof_fp"], "{at}: stored");
    }
}

// ── the whoami readers ──────────────────────────────────────────────────────

#[test]
fn the_whoami_readers() {
    let v = vectors();
    let now = Arc::new(AtomicI64::new(0));
    let d = dev(&now);
    let read = |ask: &str, body: &Value, id: Option<&str>| -> Value {
        let mut q = json!({ "ask": ask, "body": body.to_string() });
        if let Some(id) = id {
            q["id"] = text(id);
        }
        match d.ask("truth", q).as_str() {
            Some(t) => serde_json::from_str(t).unwrap(),
            None => Value::Null,
        }
    };
    let mut read_rows = 0;
    for (i, row) in v["truth"].as_array().unwrap().iter().enumerate() {
        let at = format!("whoami answer {i} {}", row["answer"]);
        // The statuses, a broken body and a lost line are the web's (fetch).
        let Some([status, body]) = row["answer"].as_array().map(|a| [a[0].clone(), a[1].clone()]) else { continue };
        if status != json!(200) {
            continue;
        }
        read_rows += 1;
        assert_eq!(read("truth", &body, None), row["truth"], "{at}: truth");
        assert_eq!(read("children", &body, None), row["children"], "{at}: children");
        assert_eq!(read("guardianLinked", &body, Some("g1")), row["guardianG1"], "{at}: guardian");
        assert_eq!(read("slots", &body, None), row["slots"], "{at}: slots");
        assert_eq!(read("confirmed", &body, None), row["confirmed"], "{at}: confirmed");
        assert_eq!(read("nickname", &body, Some("k1")), row["nicknameK1"], "{at}: nickname k1");
        assert_eq!(read("nickname", &body, Some("k2")), row["nicknameK2"], "{at}: nickname k2");
        assert_eq!(read("alId", &body, None), row["alId"], "{at}: AL-ID");
    }
    assert!(read_rows > 20);
}
