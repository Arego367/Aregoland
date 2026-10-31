//! Card 6's member devices under attack (4010f): forged, replayed, foreign and
//! over-long device proofs against the check and the choice of the best proof,
//! through the JSON face, on the real signed proofs of the vector file
//! (house-member-devices.json). The chain and certificate checks are the core's
//! own account card; the retired-key question is answered by the test.

use std::cell::Cell;
use std::sync::Arc;

use aregoland_core::js::parse_iso;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: f64 = 1_792_584_000_000.0;
const DAY: f64 = 86_400_000.0;
const SP: &str = "space-4010-devices";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-member-devices.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn proof(doc: &Value, name: &str) -> Value {
    let c = doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap();
    serde_json::from_str::<Value>(c["ret"].as_str().unwrap()).unwrap()["proof"].clone()
}

struct W {
    m: AppModel,
    account: AppModel,
    chains: Cell<usize>,
    retired: bool,
}

impl W {
    fn new() -> W {
        let mk = |at: f64| AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) });
        W { m: mk(NOW), account: mk(0.0), chains: Cell::new(0), retired: false }
    }

    fn op(&self, op: &str, args: Value) -> Value {
        let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        let mut answers = Map::new();
        for _ in 0..400 {
            let mut q = base.clone();
            q.insert("clock".into(), json!(NOW.to_string()));
            q.insert("q".into(), json!(op));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let done = self.m.query(Card::House, json!({ "roles": q })).expect("the core answers");
            let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
                return done.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null);
            };
            for n in need.as_array().unwrap() {
                let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                let named = |names: &[&str]| -> Map<String, Value> { names.iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect() };
                let ans = match n["fn"].as_str().unwrap() {
                    "fullChain" => {
                        self.chains.set(self.chains.get() + 1);
                        let mut q = named(&["sender", "identity", "account", "cert", "payload", "sig"]);
                        q.insert("q".into(), json!("chain"));
                        q.insert("stored".into(), json!(false));
                        self.account.query(Card::Account, json!({ "cert": q })).unwrap()
                    }
                    "deviceCert" => {
                        let mut q = named(&["deviceId", "identity", "account", "cert"]);
                        q.insert("q".into(), json!("certificate"));
                        q.insert("actor".into(), json!(false));
                        self.account.query(Card::Account, json!({ "cert": q })).unwrap()
                    }
                    "retiredKey" => json!(self.retired),
                    "dateParse" => {
                        let s: Value = serde_json::from_str(a[0].as_str().unwrap()).unwrap();
                        parse_iso(s.as_str().unwrap()).map_or(Value::Null, |ms| json!(ms as f64))
                    }
                    f => panic!("unexpected need {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().to_string(), ans);
            }
        }
        panic!("{op}: still asking");
    }

    fn verify(&self, member: &str, p: &Value) -> bool {
        self.op("verifyMemberDevices", json!({ "spaceId": SP, "memberId": member, "proof": p, "now": NOW })) == json!(true)
    }
}

/// A member cannot list a device that is not its own: a foreign device's own
/// certificate is of another account key, and a key swapped under a listed id
/// breaks the signature.
#[test]
fn a_foreign_device_cannot_be_listed() {
    let doc = vectors();
    let me = doc["people"]["M"]["id"].as_str().unwrap();
    let w = W::new();
    let good = proof(&doc, "own proof: two siblings with their certificates");
    assert!(w.verify(me, &good), "the genuine proof was refused");
    let other = proof(&doc, "own proof: another member");
    let mut p = good.clone();
    p["devices"].as_array_mut().unwrap().push(other["devices"][0].clone());
    assert!(!w.verify(me, &p), "another account's device was taken into the list");
    let mut p = good.clone();
    p["devices"][0]["publicKeyJwk"] = other["devices"][0]["publicKeyJwk"].clone();
    assert!(!w.verify(me, &p), "a swapped device key was taken");
    let mut p = good.clone();
    p["devices"][0]["accountKeyCert"] = other["devices"][0]["accountKeyCert"].clone();
    assert!(!w.verify(me, &p), "another account's certificate was taken");
}

/// A proof is bound to its house and its member, and to its moment.
#[test]
fn a_proof_is_bound_to_house_member_and_time() {
    let doc = vectors();
    let (me, s1) = (doc["people"]["M"]["id"].as_str().unwrap(), doc["people"]["S1"]["id"].as_str().unwrap());
    let w = W::new();
    let good = proof(&doc, "own proof: two siblings with their certificates");
    assert_eq!(w.op("verifyMemberDevices", json!({ "spaceId": "space-4010-anderes", "memberId": me, "proof": good, "now": NOW })), json!(false), "the proof was taken in another house");
    assert!(!w.verify(s1, &good), "the proof was hung on a sibling as member");
    assert!(!w.verify(doc["people"]["X"]["id"].as_str().unwrap(), &good), "the proof was hung on another member");
    // Dated a day ahead: the stamp is signed, so it cannot be capped — refused.
    assert_eq!(w.op("verifyMemberDevices", json!({ "spaceId": SP, "memberId": me, "proof": good, "now": NOW - DAY })), json!(false));
    let mut p = good.clone();
    p["issuedAt"] = json!("2027-01-01T00:00:00.000Z");
    assert!(!w.verify(me, &p), "a re-dated proof was taken");
}

/// A replay of an older proof never wins over a newer one: a removed device
/// stays removed. An older incoming proof is not even checked.
#[test]
fn an_older_proof_cannot_bring_a_device_back() {
    let doc = vectors();
    let me = doc["people"]["M"]["id"].as_str().unwrap();
    let w = W::new();
    let two = proof(&doc, "own proof: two siblings with their certificates");
    let one = proof(&doc, "own proof: one sibling left");
    let alone = proof(&doc, "own proof: alone: the empty list");
    let at = NOW + 3.0 * DAY;
    let best = |local: &Value, incoming: &Value| w.op("computeBestMemberDevices", json!({ "spaceId": SP, "localMembers": [{ "deviceId": me, "memberDevices": local }], "incomingMembers": [{ "deviceId": me, "memberDevices": incoming }], "now": at }));
    assert_eq!(best(&alone, &two), json!([[me, alone]]), "an old proof with two devices displaced „alone\"");
    assert_eq!(best(&one, &two), json!([[me, one]]));
    // Once the local proof is known, an older incoming one costs nothing at all.
    best(&alone, &two);
    w.chains.set(0);
    best(&alone, &two);
    assert_eq!(w.chains.get(), 0, "the older incoming proof was checked");
}

/// A key that was retired (a removed device signed with it) carries no proof,
/// however new.
#[test]
fn a_retired_account_key_carries_no_proof() {
    let doc = vectors();
    let me = doc["people"]["M"]["id"].as_str().unwrap();
    let mut w = W::new();
    w.retired = true;
    let good = proof(&doc, "own proof: alone: the empty list");
    assert_eq!(w.op("verifyMemberDevices", json!({ "spaceId": SP, "memberId": me, "proof": good, "now": NOW + 3.0 * DAY })), json!(false));
    assert_eq!(w.chains.get(), 0, "a retired key's proof cost a chain check");
}

/// A flood: 10,000 listed devices, a list naming the member itself or a device
/// twice — refused before any signature is checked.
#[test]
fn an_over_long_or_malformed_list_costs_no_check() {
    let doc = vectors();
    let me = doc["people"]["M"]["id"].as_str().unwrap();
    let w = W::new();
    let good = proof(&doc, "own proof: two siblings with their certificates");
    let d0 = good["devices"][0].clone();
    let mut flood = good.clone();
    flood["devices"] = json!((0..10_000).map(|i| { let mut d = d0.clone(); d["deviceId"] = json!(format!("d-{i}")); d }).collect::<Vec<_>>());
    let mut own = good.clone();
    own["devices"].as_array_mut().unwrap().push(json!({ "deviceId": me, "publicKeyJwk": d0["publicKeyJwk"], "accountKeyCert": d0["accountKeyCert"] }));
    let mut twice = good.clone();
    twice["devices"] = json!([d0, d0]);
    for (label, p) in [("flood", flood), ("member listed", own), ("twice", twice)] {
        assert!(!w.verify(me, &p), "{label} was taken");
    }
    assert_eq!(w.chains.get(), 0, "a malformed list cost a chain check");
}

/// After the merge a removed device is not carried as a sibling of anyone.
#[test]
fn a_removed_device_is_narrowed_out() {
    let doc = vectors();
    let me = doc["people"]["M"]["id"].as_str().unwrap();
    let w = W::new();
    let good = proof(&doc, "own proof: two siblings with their certificates");
    let gone = good["devices"][0]["deviceId"].clone();
    let out = w.op("applyMemberDevices", json!({ "mergedMembers": [{ "deviceId": me }], "best": [[me, good]], "removedDeviceIds": [gone] }));
    let listed: Vec<&Value> = out[0]["memberDevices"]["devices"].as_array().unwrap().iter().map(|d| &d["deviceId"]).collect();
    assert!(!listed.contains(&&gone), "the removed device came back as a sibling");
    assert_eq!(listed.len(), 1);
}
