//! Card 6's member continue under attack (4010t): a statement with a forged or
//! a foreign half, a replayed statement (too old, carried into another house,
//! its date moved), one dated ahead, junk and over-long input, a pending
//! statement sent from the wrong identity, and a re-key that would touch
//! another member — through the JSON face, on the real statements of the
//! vector file (house-member-continue.json). The chain check is card 2's own.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-member-continue.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn case<'a>(doc: &'a Value, name: &str) -> &'a Value {
    doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}"))
}

fn made(doc: &Value, name: &str) -> Value {
    serde_json::from_str(case(doc, name)["ret"].as_str().unwrap()).unwrap()
}

struct W {
    m: AppModel,
    account: AppModel,
    store: Arc<MemoryStore>,
    now: f64,
}

impl W {
    fn new(now: f64) -> W {
        let store = Arc::new(MemoryStore::default());
        let at = now;
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) });
        let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
        W { m, account, store, now }
    }

    fn call(&mut self, op: &str, args: Value, write: bool) -> Result<Value, CoreError> {
        let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        let mut answers = Map::new();
        for _ in 0..200 {
            let mut q = base.clone();
            q.insert("clock".into(), json!(self.now.to_string()));
            q.insert("q".into(), json!(op));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let done = self.m.query(Card::House, json!({ "roles": q }))?;
            let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
                if write {
                    let mut q = base.clone();
                    q.insert("clock".into(), json!(self.now.to_string()));
                    q.insert("op".into(), json!(op));
                    q.insert("answers".into(), Value::Object(answers));
                    let out = self.m.act(Card::House, json!({ "roles": q }))?;
                    return Ok(out.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null));
                }
                return Ok(done.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null));
            };
            for n in need.as_array().unwrap() {
                let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                let ans = match n["fn"].as_str().unwrap() {
                    "fullChain" => {
                        let mut q = Map::new();
                        for (k, v) in ["sender", "identity", "account", "cert", "payload", "sig"].iter().zip(&a) {
                            if v.is_string() {
                                q.insert((*k).to_string(), v.clone());
                            }
                        }
                        q.insert("q".into(), json!("chain"));
                        q.insert("stored".into(), json!(false));
                        self.account.query(Card::Account, json!({ "cert": q })).unwrap()
                    }
                    f => panic!("{op}: unexpected need {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().to_string(), ans);
            }
        }
        panic!("{op}: still asking");
    }

    fn verify(&mut self, msg: &Value, now: f64) -> bool {
        self.call("verifyContinueStatement", json!({ "msg": msg, "now": now }), false).unwrap() == json!(true)
    }
}

fn now_of(doc: &Value) -> f64 {
    case(doc, "build: the main profile goes on as the profile")["now"].as_f64().unwrap()
}

/// A half signed by a foreign account key, a forged signature, a foreign
/// certificate: the statement is refused, whatever the rest says.
#[test]
fn a_forged_or_foreign_half_is_refused() {
    let doc = vectors();
    let now = now_of(&doc);
    let mut w = W::new(now);
    let real = made(&doc, "build: the main profile goes on as the profile");
    assert!(w.verify(&real, now), "the genuine statement must hold");
    let back = made(&doc, "build: the profile goes back to the main profile");
    let mut foreign = real.clone();
    foreign["next"]["account_key_jwk"] = back["next"]["account_key_jwk"].clone();
    foreign["next"]["account_key_cert"] = back["next"]["account_key_cert"].clone();
    assert!(!w.verify(&foreign, now), "a half with another account key was taken");
    let mut forged = real.clone();
    let sig = forged["old"]["account_signature"].as_str().unwrap().to_string();
    let flipped = format!("{}{}", if sig.starts_with('A') { "B" } else { "A" }, &sig[1..]);
    forged["old"]["account_signature"] = json!(flipped);
    assert!(!w.verify(&forged, now), "a forged signature was taken");
    let mut swapped = real.clone();
    swapped["old"]["account_key_cert"] = real["next"]["account_key_cert"].clone();
    assert!(!w.verify(&swapped, now), "a foreign certificate was taken");
}

/// A replay: too old, carried into another house, its date or ids moved.
#[test]
fn a_replayed_statement_is_refused() {
    let doc = vectors();
    let now = now_of(&doc);
    let mut w = W::new(now);
    let real = made(&doc, "build: the main profile goes on as the profile");
    assert!(!w.verify(&real, now + 31.0 * 86_400_000.0), "a statement older than 30 days was taken");
    let mut other = real.clone();
    other["space_id"] = json!("space-4010t-other");
    assert!(!w.verify(&other, now), "a statement carried into another house was taken");
    let mut moved = real.clone();
    moved["at"] = json!(real["at"].as_f64().unwrap() - 1.0);
    assert!(!w.verify(&moved, now), "a statement with its date moved was taken");
    let mut turned = real.clone();
    turned["old"] = real["next"].clone();
    turned["next"] = real["old"].clone();
    assert!(!w.verify(&turned, now), "the halves turned round were taken");
}

/// A stamp ahead of the clock is refused; inside the tolerance it holds.
#[test]
fn a_statement_ahead_of_time_is_refused() {
    let doc = vectors();
    let now = now_of(&doc);
    let real = made(&doc, "build: the main profile goes on as the profile");
    let mut w = W::new(now - 3_600_000.0);
    assert!(!w.verify(&real, now - 3_600_000.0), "a statement from the future was taken");
    let mut w = W::new(now);
    assert!(w.verify(&real, now - 4.0 * 60_000.0), "a statement inside the tolerance was refused");
}

/// Junk and over-long input never holds and never takes the core down.
#[test]
fn junk_and_over_long_input_carry_nothing() {
    let doc = vectors();
    let now = now_of(&doc);
    let mut w = W::new(now);
    let real = made(&doc, "build: the main profile goes on as the profile");
    for junk in [json!(null), json!("space-member-continue"), json!([real.clone()]), json!({ "v": 1 }), json!({ "v": 1, "space_id": "s", "at": now })] {
        assert!(!w.verify(&junk, now), "junk was taken: {junk}");
    }
    let mut long = real.clone();
    long["space_id"] = json!("x".repeat(200_000));
    assert!(!w.verify(&long, now), "an over-long house id was taken");
    let mut long_id = real.clone();
    long_id["next"]["device_id"] = json!("y".repeat(200_000));
    assert!(!w.verify(&long_id, now), "an over-long device id was taken");
    // A roster that is no list throws as the web's `.find` does, nothing more.
    assert!(w.call("continueMemberInSpace", json!({ "space": { "id": "s", "members": "not a list" }, "oldId": "a", "newId": "b", "patch": { "at": "x" } }), false).is_err());
    let canonical = w.call("spaceContinueCanonical", json!({ "spaceId": "z".repeat(100_000), "oldId": "a", "newId": "b", "at": 1 }), false).unwrap();
    assert_eq!(canonical.as_str().unwrap().len(), "space-member-continue|".len() + 100_000 + "|a|b|1".len());
}

/// The pending statement goes only from the old identity, only to this
/// house's founder; a refused one never goes again.
#[test]
fn a_pending_statement_goes_only_from_the_old_id_to_its_founder() {
    let doc = vectors();
    let c = case(&doc, "send: pending, the founder not reachable");
    let mut w = W::new(c["now"].as_f64().unwrap());
    w.store.put(&keys::AREGOLAND_SPACES, c["seed"]["aregoland_spaces"].as_str().unwrap().as_bytes()).unwrap();
    w.store.put(&keys::AREGOLAND_SPACE_CONTINUE_PENDING, c["seed"]["aregoland_space_continue_pending"].as_str().unwrap().as_bytes()).unwrap();
    let pending: Value = serde_json::from_str(c["seed"]["aregoland_space_continue_pending"].as_str().unwrap()).unwrap();
    let msg = &pending[0]["message"];
    let houses: Value = serde_json::from_str(c["seed"]["aregoland_spaces"].as_str().unwrap()).unwrap();
    let founder = houses[0]["founderId"].clone();
    let sent = w.call("pendingToSend", json!({ "spaceId": "space-4010t", "me": msg["old"]["device_id"] }), true).unwrap();
    assert_eq!(sent["to"], founder, "it went to someone other than this house's founder");
    let from_new = w.call("pendingToSend", json!({ "spaceId": "space-4010t", "me": msg["next"]["device_id"] }), true).unwrap();
    assert!(from_new.get("to").is_none(), "it went out from the new identity");
    let other = w.call("pendingToSend", json!({ "spaceId": "space-4010t-other", "me": msg["old"]["device_id"] }), true).unwrap();
    assert!(other.get("to").is_none(), "another house's founder got it");
    let mut refused = pending.clone();
    refused[0]["refused"] = json!("blocked");
    w.store.put(&keys::AREGOLAND_SPACE_CONTINUE_PENDING, refused.to_string().as_bytes()).unwrap();
    let again = w.call("pendingToSend", json!({ "spaceId": "space-4010t", "me": msg["old"]["device_id"] }), true).unwrap();
    assert!(again.get("to").is_none(), "a refused statement went again");
}

/// The re-key moves only the old id's own row: every other member stays as it
/// was, and the old id is tombstoned.
#[test]
fn the_re_key_touches_no_other_member() {
    let doc = vectors();
    let c = case(&doc, "re-key: the member goes on as the profile");
    let mut w = W::new(c["now"].as_f64().unwrap());
    let space: Value = serde_json::from_str(c["args"]["space"].as_str().unwrap()).unwrap();
    let old: Value = serde_json::from_str(c["args"]["oldId"].as_str().unwrap()).unwrap();
    let new: Value = serde_json::from_str(c["args"]["newId"].as_str().unwrap()).unwrap();
    let founder = space["members"][0].clone();
    let out = w.call("continueMemberInSpace", json!({ "space": space, "oldId": old, "newId": new, "patch": { "at": "2026-10-21T12:00:00.000Z" } }), false).unwrap();
    assert_eq!(out["members"][0], founder, "the founder's row changed");
    assert!(out["members"].as_array().unwrap().iter().all(|m| m["deviceId"] != old), "the old id stayed in the roster");
    assert!(out["removedMembers"].as_array().unwrap().iter().any(|t| t["deviceId"] == old), "the old id was not tombstoned");
    // An id that is no member is re-keyed onto nothing.
    let stranger = w.call("continueMemberInSpace", json!({ "space": space, "oldId": "nobody", "newId": new, "patch": { "at": "x" } }), false).unwrap();
    assert_eq!(stranger, Value::Null, "a non-member was re-keyed");
}
