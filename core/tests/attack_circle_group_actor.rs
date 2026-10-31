//! A circle group's actor proofs under attack (4010w): a forged signature, a
//! proof carried into another group or onto another member entry, a stranger
//! posing as the actor, a proof about itself, a founder proof for an account
//! that is not the anchor, a founder proof passed off as kinship, a received
//! packet with a forged or foreign proof, and junk and over-long input —
//! through the JSON face, on the real proofs of the vector file
//! (circle-group-actor.json). The certificates and the anchor judgement are
//! card 2's own.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-group-actor.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn made(doc: &Value, name: &str) -> Value {
    let c = doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}"));
    serde_json::from_str(c["ret"].as_str().unwrap()).unwrap()
}

struct W {
    m: AppModel,
    account: AppModel,
    /// The member list every group answers.
    members: Value,
}

impl W {
    fn new(members: Value) -> W {
        let mk = |at: i64| AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at) });
        W { m: mk(1_792_584_000_000), account: mk(0), members }
    }

    fn call(&mut self, op: &str, args: Value, write: bool) -> Result<Value, CoreError> {
        let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        let mut answers = Map::new();
        for _ in 0..200 {
            let mut q = base.clone();
            q.insert("q".into(), json!(op));
            q.insert("clock".into(), json!("1792584000000"));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let v = self.m.query(Card::House, json!({ "roles": q }))?;
            if let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() {
                for n in need.as_array().unwrap() {
                    let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                    let ans = match n["fn"].as_str().unwrap() {
                        "deviceCert" | "actorCert" => {
                            let mut q = Map::new();
                            for (k, v) in ["deviceId", "identity", "account", "cert", "lineage"].iter().zip(&a) {
                                if v.is_string() {
                                    q.insert((*k).to_string(), v.clone());
                                }
                            }
                            q.insert("q".into(), json!("certificate"));
                            q.insert("actor".into(), json!(n["fn"] == "actorCert"));
                            self.account.query(Card::Account, json!({ "cert": q })).unwrap()
                        }
                        "judgePin" => {
                            let mut q = Map::new();
                            q.insert("q".into(), json!("judge"));
                            q.insert("pin".into(), serde_json::from_str::<Value>(a[0].as_str().unwrap()).unwrap());
                            if let Some(t) = a[1].as_str() {
                                q.insert("candidate".into(), json!(t));
                            }
                            self.account.query(Card::Account, json!({ "lineage": q })).unwrap()
                        }
                        "members" => json!(self.members.to_string()),
                        "absorb" => json!(0),
                        f => panic!("{op}: unexpected need {f}"),
                    };
                    answers.insert(n["key"].as_str().unwrap().to_string(), ans);
                }
                continue;
            }
            if !write {
                return Ok(v.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null));
            }
            let mut q = base.clone();
            q.insert("op".into(), json!(op));
            q.insert("clock".into(), json!("1792584000000"));
            q.insert("answers".into(), Value::Object(answers));
            let out = self.m.act(Card::House, json!({ "roles": q }))?;
            return Ok(out.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null));
        }
        panic!("{op}: still asking");
    }

    fn verify(&mut self, proof: &Value) -> Value {
        self.call("verifyGroupActorProof", json!({ "proof": proof }), false).unwrap()
    }

    fn verify_founder(&mut self, proof: &Value) -> Value {
        self.call("verifyFounderActorProof", json!({ "proof": proof }), false).unwrap()
    }

    fn pairs(&mut self) -> Value {
        self.call("provenKinshipPairs", json!({}), false).unwrap()
    }
}

const MEMBER: &str = "build: this device acts for the member entry of its account";
const FOUNDER: &str = "founder build: this device acts for the anchor";

/// A forged signature, another group, another member entry: nothing holds.
#[test]
fn a_forged_or_carried_member_proof_is_refused() {
    let doc = vectors();
    let mut w = W::new(json!([]));
    let real = made(&doc, MEMBER);
    assert_eq!(w.verify(&real), doc["people"]["D"]["id"], "the genuine proof must hold");
    let mut forged = real.clone();
    let sig = forged["sig"].as_str().unwrap().to_string();
    forged["sig"] = json!(format!("{}AAAA", &sig[..sig.len() - 4]));
    assert_eq!(w.verify(&forged), Value::Null, "a forged signature was taken");
    let mut moved = real.clone();
    moved["groupId"] = json!("group-222222222222222222222222");
    assert_eq!(w.verify(&moved), Value::Null, "a proof carried into another group was taken");
    let mut other = real.clone();
    other["memberId"] = doc["people"]["X"]["id"].clone();
    assert_eq!(w.verify(&other), Value::Null, "a proof moved onto another member entry was taken");
}

/// A stranger cannot pose as the actor; a proof about itself says nothing.
#[test]
fn a_stranger_or_a_self_proof_is_refused() {
    let doc = vectors();
    let mut w = W::new(json!([]));
    let real = made(&doc, MEMBER);
    let mut stranger = real.clone();
    stranger["actorIdentityPublicKeyJwk"] = doc["people"]["X"]["publicJwk"].clone();
    assert_eq!(w.verify(&stranger), Value::Null, "a stranger's key was taken as the actor");
    let mut itself = real.clone();
    itself["memberId"] = doc["people"]["D"]["id"].clone();
    itself["identityPublicKeyJwk"] = real["actorIdentityPublicKeyJwk"].clone();
    assert_eq!(w.verify(&itself), Value::Null, "a proof about itself was taken");
}

/// The founder proof holds only for the account in the anchor, and only as
/// the founder question: it never makes a proven pair.
#[test]
fn a_founder_proof_holds_only_for_its_anchor_and_never_as_kinship() {
    let doc = vectors();
    let real = made(&doc, FOUNDER);
    let mut w = W::new(json!([{ "deviceId": doc["people"]["M"]["id"], "role": "owner" }]));
    assert_eq!(w.verify_founder(&real), doc["people"]["D"]["id"], "the genuine founder proof must hold");
    let member = made(&doc, MEMBER);
    let mut foreign = real.clone();
    foreign["accountKeyJwk"] = member["identityPublicKeyJwk"].clone();
    assert_eq!(w.verify_founder(&foreign), Value::Null, "a key that is not the anchor was taken");
    let mut unbound = real.clone();
    unbound["groupId"] = json!("group-111111111111111111111111");
    assert_eq!(w.verify_founder(&unbound), Value::Null, "a founder proof for an unbound group was taken");
    w.call("clearProvenKinship", json!({}), false).unwrap();
    w.call("absorbGroupActorProof", json!({ "text": json!({ "type": "group_moderation", "_kg": real }).to_string() }), true).unwrap();
    assert_eq!(w.pairs(), json!([]), "a founder proof made a proven pair");
    let founder_ok = w.call("isProvenFounderActor", json!({ "groupId": real["groupId"], "deviceId": doc["people"]["D"]["id"] }), false).unwrap();
    assert_eq!(founder_ok, json!(true), "the genuine founder proof was not learned");
    w.call("clearProvenFounderActors", json!({}), false).unwrap();
}

/// A received packet with a forged or foreign proof learns nothing; a genuine
/// one for a member entry the group does not name learns nothing either.
#[test]
fn a_received_forged_or_foreign_proof_learns_nothing() {
    let doc = vectors();
    let real = made(&doc, MEMBER);
    let mut w = W::new(json!([{ "deviceId": doc["people"]["X"]["id"] }, { "deviceId": doc["people"]["D"]["id"] }]));
    w.call("clearProvenKinship", json!({}), false).unwrap();
    let mut forged = real.clone();
    forged["sig"] = json!("AAAA");
    for text in [json!({ "_ka": forged }).to_string(), json!({ "_ka": real }).to_string()] {
        w.call("absorbGroupActorProof", json!({ "text": text }), true).unwrap();
    }
    assert_eq!(w.pairs(), json!([]), "a forged proof or one for an entry the group does not name was learned");
}

/// Junk and over-long input never take the core down and never learn.
#[test]
fn junk_and_over_long_input_learn_nothing() {
    let doc = vectors();
    let real = made(&doc, MEMBER);
    let mut w = W::new(json!([]));
    w.call("clearProvenKinship", json!({}), false).unwrap();
    let long = format!("{{\"_ka\":\"{}\"}}", "x".repeat(1_000_000));
    for text in [long, "{\"_ka\":".to_string(), "_ka".to_string(), json!({ "_ka": null }).to_string(), json!({ "_ka": [real.clone()] }).to_string()] {
        w.call("absorbGroupActorProof", json!({ "text": text }), true).unwrap();
    }
    assert_eq!(w.pairs(), json!([]), "junk was learned");
    let mut huge = real.clone();
    huge["memberId"] = json!("m".repeat(200_000));
    assert_eq!(w.verify(&huge), Value::Null, "an over-long member id was taken");
    assert_eq!(w.verify(&json!("proof")), Value::Null);
}
