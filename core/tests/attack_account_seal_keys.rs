//! Attacks on the account card's seal keys (4455c). The seal cert decides
//! which key a sealed envelope to a device uses — a forged one would let its
//! maker open what was meant for the device. What an attacker controls: a cert
//! a server or a peer hands over (signed by another key, naming another id, a
//! WebAuthn envelope where a plain signature belongs, a lineage past the bound,
//! an account key the identity never certified), a presence key under a
//! foreign id, an older cert replayed, the stored record, and the shape of a
//! question.

use std::sync::atomic::AtomicI64;
use std::sync::Arc;

use aregoland_core::crypto::P256Secret;
use aregoland_core::doors::keys;
use aregoland_core::formats::account::{account_key_cert_payload, device_id, public_jwk, sign_data};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_794_042_000_000;
const AT: f64 = 1_794_000_000_000.0;

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(std::sync::atomic::Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store }
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "sealKeys": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "sealKeys": a })).map_err(|e| e.to_string())
    }
    fn verify(&self, id: &str, identity: &Value, cert: &Value) -> Value {
        self.ask(json!({ "q": "verify", "device": id, "identity": identity.to_string(), "cert": cert.to_string() })).unwrap()
    }
}

fn key(seed: u8) -> P256Secret {
    P256Secret::from_bytes(&[seed; 32]).unwrap()
}

fn canon(k: &Value) -> String {
    format!(r#"{{"kty":{},"crv":{},"x":{},"y":{}}}"#, k["kty"], k["crv"], k["x"], k["y"])
}

fn id_cert(id: &str, by: &P256Secret, seal: &Value, at: f64) -> Value {
    let payload = format!("aregoland-seal-key:v1|{id}|{}|{at}", canon(seal));
    json!({ "jwk": seal, "at": at, "sig": sign_data(by, &payload) })
}

fn account_cert(id: &str, identity: &P256Secret, account: &P256Secret, seal: &Value, at: f64) -> Value {
    let payload = format!("aregoland-seal-key:v1:account|{id}|{}|{at}", canon(seal));
    json!({ "jwk": seal, "at": at, "sig": sign_data(account, &payload), "by": "account",
            "accountKeyJwk": public_jwk(&account.public()), "accountKeyCert": sign_data(identity, &account_key_cert_payload(&account.public())) })
}

struct People {
    peer: P256Secret,
    peer_id: String,
    peer_jwk: Value,
    other: P256Secret,
    seal: Value,
}

fn people() -> People {
    let peer = key(7);
    let peer_jwk = public_jwk(&peer.public());
    People { peer_id: device_id(&peer.public()), peer, peer_jwk, other: key(8), seal: public_jwk(&key(9).public()) }
}

#[test]
fn a_cert_signed_by_another_key_or_for_another_id_is_refused() {
    let r = rig();
    let p = people();
    let good = id_cert(&p.peer_id, &p.peer, &p.seal, AT);
    assert!(!r.verify(&p.peer_id, &p.peer_jwk, &good).is_null(), "the honest cert holds");
    assert!(r.verify(&p.peer_id, &p.peer_jwk, &id_cert(&p.peer_id, &p.other, &p.seal, AT)).is_null(), "a server's own signature");
    let other_id = device_id(&p.other.public());
    assert!(r.verify(&other_id, &p.peer_jwk, &good).is_null(), "the cert moved to another id");
    assert!(r.verify(&other_id, &public_jwk(&p.other.public()), &good).is_null(), "the other id with its own key, the peer's signature");
    let mut moved = good.clone();
    moved["at"] = json!(AT + 1.0);
    assert!(r.verify(&p.peer_id, &p.peer_jwk, &moved).is_null(), "a stamp changed after signing");
}

#[test]
fn the_account_form_needs_the_whole_chain() {
    let r = rig();
    let p = people();
    let account = key(11);
    let good = account_cert(&p.peer_id, &p.peer, &account, &p.seal, AT);
    assert!(!r.verify(&p.peer_id, &p.peer_jwk, &good).is_null(), "the honest account form holds");
    // An account key the identity never certified: the attacker's own key, certified by himself.
    let forged = account_cert(&p.peer_id, &p.other, &account, &p.seal, AT);
    assert!(r.verify(&p.peer_id, &p.peer_jwk, &forged).is_null(), "a certificate by another identity");
    let mut wa = good.clone();
    wa["sig"] = json!(format!("WA1:{}", good["sig"].as_str().unwrap()));
    assert!(r.verify(&p.peer_id, &p.peer_jwk, &wa).is_null(), "a WebAuthn envelope where the account key signs plainly");
    let mut long = good.clone();
    long["lineage"] = json!(vec![json!({}); 17]);
    assert!(r.verify(&p.peer_id, &p.peer_jwk, &long).is_null(), "a lineage past 16");
    let mut by = good.clone();
    by["by"] = json!("Account");
    assert!(r.verify(&p.peer_id, &p.peer_jwk, &by).is_null(), "an unknown form");
}

#[test]
fn a_presence_key_under_a_foreign_id_is_never_learned() {
    let mut r = rig();
    let p = people();
    let out = r.act(json!({ "op": "learnPresence", "device": p.peer_id, "jwk": public_jwk(&p.other.public()).to_string(), "name": "Mallory" })).unwrap();
    assert_eq!(out["learned"], json!(false));
    assert_eq!(r.store.get(&keys::AREGOLAND_LEARNED_IDENTITY_KEYS).unwrap(), None, "nothing stored");
    // The cert of another id beside a fitting key is not read for this id.
    let other_id = device_id(&p.other.public());
    let certs = json!({ other_id.clone(): id_cert(&other_id, &p.other, &p.seal, AT) });
    let out = r.act(json!({ "op": "learnPresence", "device": p.peer_id, "jwk": p.peer_jwk.to_string(), "certs": certs.to_string() })).unwrap();
    assert_eq!(out, json!({ "learned": true, "newSeal": false }));
    let sealing = r.ask(json!({ "q": "sealing", "device": p.peer_id, "identity": p.peer_jwk.to_string() })).unwrap();
    assert_eq!(sealing, Value::Null, "still sealed to the identity key");
}

#[test]
fn an_older_cert_cannot_roll_the_seal_key_back() {
    let mut r = rig();
    let p = people();
    let newer_seal = public_jwk(&key(10).public());
    let learn = |r: &mut Rig, cert: &Value| r.act(json!({ "op": "learnSeal", "device": p.peer_id, "identity": p.peer_jwk.to_string(), "cert": cert.to_string() })).unwrap();
    assert_eq!(learn(&mut r, &id_cert(&p.peer_id, &p.peer, &newer_seal, AT + 10.0))["stored"], json!(true));
    assert_eq!(learn(&mut r, &id_cert(&p.peer_id, &p.peer, &p.seal, AT))["stored"], json!(false), "an older cert, honestly signed, replayed");
    let sealing = r.ask(json!({ "q": "sealing", "device": p.peer_id, "identity": p.peer_jwk.to_string() })).unwrap();
    assert_eq!(serde_json::from_str::<Value>(sealing.as_str().unwrap()).unwrap()["x"], newer_seal["x"]);
    // A seal key learned for one identity key is not used for another key under the same id.
    let other_jwk = public_jwk(&p.other.public()).to_string();
    assert_eq!(r.ask(json!({ "q": "sealing", "device": p.peer_id, "identity": other_jwk })).unwrap(), Value::Null);
}

#[test]
fn the_own_cert_only_counts_for_the_stored_key_and_the_current_account_key() {
    let mut r = rig();
    let seal = public_jwk(&key(9).public());
    let rec = json!({ "publicKeyJwk": seal, "privateKeyJwk": { "kty": "EC", "d": "x" }, "createdAt": "2026-11-01T00:00:00.000Z",
                      "cert": { "jwk": public_jwk(&key(12).public()), "at": AT, "sig": "s" } });
    r.store.put(&keys::AREGOLAND_DEVICE_SEAL_KEY, rec.to_string().as_bytes()).unwrap();
    assert_eq!(r.ask(json!({ "q": "own" })).unwrap(), Value::Null, "a cert naming another seal key");
    let account = key(13);
    let rec = json!({ "publicKeyJwk": seal, "privateKeyJwk": { "kty": "EC", "d": "x" }, "createdAt": "2026-11-01T00:00:00.000Z",
                      "cert": { "jwk": seal, "at": AT, "sig": "s", "by": "account", "accountKeyJwk": public_jwk(&account.public()) } });
    r.store.put(&keys::AREGOLAND_DEVICE_SEAL_KEY, rec.to_string().as_bytes()).unwrap();
    assert_eq!(r.ask(json!({ "q": "own" })).unwrap(), Value::Null, "no current account key");
    r.store.put(&keys::AREGOLAND_ACCOUNT_KEY, json!({ "publicKeyJwk": public_jwk(&key(14).public()) }).to_string().as_bytes()).unwrap();
    assert_eq!(r.ask(json!({ "q": "own" })).unwrap(), Value::Null, "the account key rotated");
    // A cert is never attached to a seal key the record does not hold.
    let out = r.act(json!({ "op": "attach", "device": "d", "identity": "{}", "seal": public_jwk(&key(15).public()).to_string(), "at": AT, "sig": "s" })).unwrap();
    assert_eq!(out, json!({ "cert": null }));
}

#[test]
fn malformed_questions_are_refused() {
    let mut r = rig();
    assert!(r.ask(json!({ "q": "verify", "device": "d", "identity": "{", "cert": "{}" })).is_err(), "no JSON text");
    assert!(r.ask(json!({ "q": "verify", "device": 5, "identity": "{}", "cert": "{}" })).is_err());
    assert!(r.ask(json!({ "q": "hex", "id": 5 })).is_err(), "deviceIdHex of a number throws as `.replace` did");
    assert!(r.ask(json!({ "q": "own", "extra": 1 })).is_err());
    assert!(r.act(json!({ "op": "attach", "device": "d", "identity": "{}", "seal": "{}", "at": AT, "sig": "s", "accountKeyJwk": "{}" })).is_err(), "the account form without its certificate");
    assert!(r.act(json!({ "op": "wipe" })).is_err());
}
