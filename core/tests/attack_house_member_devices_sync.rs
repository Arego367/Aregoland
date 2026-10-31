//! Card 6's device-proof sync under attack (4010s): a sibling or stranger that
//! tries to write the member's proof, a forged fresh proof, a padded key that
//! tries to dodge the retired-key drop, a push to a device nobody listed or to
//! a dead house — through the JSON face, on the real proofs and houses of the
//! vector file (house-member-devices-sync.json).

use std::cell::Cell;
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: f64 = 1_792_584_000_000.0;
const SP: &str = "space-4010-sync";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-member-devices-sync.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn case<'a>(doc: &'a Value, name: &str) -> &'a Value {
    doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}"))
}

struct W {
    store: Arc<MemoryStore>,
    m: AppModel,
    account: AppModel,
    me: Value,
    retired: Vec<Value>,
    dead: bool,
    chains: Cell<usize>,
    now: f64,
}

impl W {
    fn new(spaces: &str, me: &Value) -> W {
        W::at(spaces, me, NOW)
    }

    fn at(spaces: &str, me: &Value, now: f64) -> W {
        let store = Arc::new(MemoryStore::default());
        store.put(&keys::AREGOLAND_SPACES, spaces.as_bytes()).unwrap();
        let mk = |s: Arc<MemoryStore>, at: f64| AppModel::new(Context { store: s, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) });
        W { m: mk(store.clone(), now), now, account: mk(Arc::new(MemoryStore::default()), 0.0), store, me: me.clone(), retired: Vec::new(), dead: false, chains: Cell::new(0) }
    }

    fn spaces(&self) -> Value {
        serde_json::from_slice(&self.store.get(&keys::AREGOLAND_SPACES).unwrap().unwrap()).unwrap()
    }

    fn op(&mut self, op: &str, args: Value, write: bool) -> Value {
        let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        let mut answers = Map::new();
        for _ in 0..400 {
            let mut q = base.clone();
            q.insert("clock".into(), json!(self.now.to_string()));
            q.insert("q".into(), json!(op));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let done = self.m.query(Card::House, json!({ "roles": q })).expect("the core answers");
            let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
                let out = if write {
                    let mut q = base.clone();
                    q.insert("clock".into(), json!(self.now.to_string()));
                    q.insert("op".into(), json!(op));
                    q.insert("answers".into(), Value::Object(answers));
                    self.m.act(Card::House, json!({ "roles": q })).expect("the core writes")
                } else {
                    done
                };
                return out.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null);
            };
            for n in need.as_array().unwrap() {
                let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                let p = |i: usize| -> Value { a[i].as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null) };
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
                    "retiredKey" => {
                        let k = p(0);
                        json!(self.retired.iter().any(|r| r["x"] == k["x"] && r["y"] == k["y"]))
                    }
                    "dateParse" => parse_iso(p(0).as_str().unwrap()).map_or(Value::Null, |ms| json!(ms as f64)),
                    "signer" => json!(json!({ "deviceId": self.me }).to_string()),
                    "dead" => json!(self.dead),
                    f => panic!("unexpected need {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().to_string(), ans);
            }
        }
        panic!("{op}: still asking");
    }
}

fn proof_of(doc: &Value, name: &str, at: usize) -> Value {
    let t: Value = serde_json::from_str(case(doc, name)["stores"]["aregoland_spaces"].as_str().unwrap()).unwrap();
    t[0]["members"][at]["memberDevices"].clone()
}

/// Only the member device writes the member's proof: a sibling, a stranger and
/// a dead house get no start, and a finish for them stores nothing.
#[test]
fn only_the_member_device_writes_its_proof() {
    let doc = vectors();
    let seed = case(&doc, "reconcile: nothing changed")["seed"]["aregoland_spaces"].as_str().unwrap().to_string();
    let (m, s1) = (doc["people"]["M"]["id"].clone(), doc["people"]["S1"]["id"].clone());
    let good = proof_of(&doc, "reconcile: a sibling more", 0);
    for who in [s1.clone(), json!("stranger")] {
        let mut w = W::new(&seed, &who);
        assert_eq!(w.op("reconcileStart", json!({ "spaceId": SP, "me": who, "dead": false }), false), json!(false));
        let before = w.spaces();
        let out = w.op("reconcileFinish", json!({ "spaceId": SP, "me": who, "result": { "status": "proof", "proof": good }, "lineage": [] }), true);
        assert_eq!((out["ret"].clone(), w.spaces()), (json!(false), before), "{who} wrote a proof");
    }
    let mut w = W::new(&seed, &m);
    assert_eq!(w.op("reconcileStart", json!({ "spaceId": SP, "me": m, "dead": true }), false), json!(false), "a dead house got a reconcile");
}

/// A fresh proof that does not hold is never stored, and a stored one that no
/// longer holds is replaced by a genuine one even with the same device set.
#[test]
fn a_forged_fresh_proof_is_not_stored() {
    let doc = vectors();
    let m = doc["people"]["M"]["id"].clone();
    let seed = case(&doc, "reconcile: nothing changed")["seed"]["aregoland_spaces"].as_str().unwrap().to_string();
    let more = proof_of(&doc, "reconcile: a sibling more", 0);
    let mut forged = more.clone();
    forged["sig"] = json!("AAAA");
    let mut w = W::new(&seed, &m);
    let before = w.spaces();
    let out = w.op("reconcileFinish", json!({ "spaceId": SP, "me": m, "result": { "status": "proof", "proof": forged }, "lineage": [] }), true);
    assert_eq!((out["ret"].clone(), w.spaces()), (json!(false), before), "a forged proof was stored");
    let broken = case(&doc, "reconcile: the stored proof no longer holds");
    let mut w = W::at(broken["seed"]["aregoland_spaces"].as_str().unwrap(), &m, broken["now"].as_f64().unwrap());
    let fresh = proof_of(&doc, "reconcile: the stored proof no longer holds", 0);
    let out = w.op("reconcileFinish", json!({ "spaceId": SP, "me": m, "result": { "status": "proof", "proof": fresh }, "lineage": [] }), true);
    assert_eq!(out["ret"], json!(true));
    assert_eq!(w.spaces()[0]["members"][0]["memberDevices"], fresh, "the broken proof stayed");
}

/// The drop takes every proof on a retired key, however its key is padded,
/// and never the own one.
#[test]
fn a_padded_key_does_not_dodge_the_retired_drop() {
    let doc = vectors();
    let c = case(&doc, "drop: the retired key falls in every house");
    let m = doc["people"]["M"]["id"].clone();
    let mut spaces: Value = serde_json::from_str(c["seed"]["aregoland_spaces"].as_str().unwrap()).unwrap();
    let x_key = spaces[0]["members"][1]["memberDevices"]["accountKeyJwk"].clone();
    spaces[0]["members"][1]["memberDevices"]["accountKeyJwk"]["ext"] = json!(false);
    spaces[0]["members"][1]["memberDevices"]["accountKeyJwk"]["key_ops"] = json!(["verify", "sign"]);
    // The own entry on the same retired key.
    spaces[0]["members"][0]["memberDevices"]["accountKeyJwk"] = x_key.clone();
    let mut w = W::new(&spaces.to_string(), &m);
    w.retired = vec![x_key];
    let out = w.op("dropRetiredMemberDevices", json!({}), true);
    assert_eq!(out["ret"], json!(2), "a padded key dodged the drop");
    let after = w.spaces();
    assert!(after[0]["members"][1].get("memberDevices").is_none());
    assert!(after[0]["members"][0].get("memberDevices").is_some(), "the own proof was dropped");
}

/// A newly learned device gets only the houses whose own proof lists it, and
/// never a dead one.
#[test]
fn a_push_goes_only_to_a_listed_own_device() {
    let doc = vectors();
    let m = doc["people"]["M"]["id"].clone();
    let c = case(&doc, "reconcile: a sibling more");
    let spaces = c["stores"]["aregoland_spaces"].as_str().unwrap().to_string();
    let listed = proof_of(&doc, "reconcile: a sibling more", 0)["devices"][0]["deviceId"].clone();
    let mut w = W::new(&spaces, &m);
    assert_eq!(w.op("pushTargets", json!({ "deviceId": listed }), false).as_array().unwrap().len(), 1);
    assert_eq!(w.op("pushTargets", json!({ "deviceId": "stranger" }), false), json!([]), "a stranger device got a house");
    assert_eq!(w.op("pushTargets", json!({ "deviceId": doc["people"]["X"]["id"] }), false), json!([]), "another member got my house as own device");
    w.dead = true;
    assert_eq!(w.op("pushTargets", json!({ "deviceId": listed }), false), json!([]), "a dead house was pushed");
    let mut w = W::new(&spaces, &doc["people"]["S1"]["id"]);
    assert_eq!(w.op("pushTargets", json!({ "deviceId": listed }), false), json!([]), "a sibling pushed the member's house");
}

/// The lineage rides on the old proof once; the same statements again store nothing.
#[test]
fn a_lineage_is_attached_once() {
    let doc = vectors();
    let m = doc["people"]["M"]["id"].clone();
    let seed = case(&doc, "reconcile: nothing changed")["seed"]["aregoland_spaces"].as_str().unwrap().to_string();
    let chain = json!([{ "prevSig": "p1", "nextSig": "n1" }]);
    let mut w = W::new(&seed, &m);
    let out = w.op("reconcileFinish", json!({ "spaceId": SP, "me": m, "result": { "status": "unknown" }, "lineage": chain }), true);
    assert_eq!(out["ret"], json!(true));
    assert_eq!(w.spaces()[0]["members"][0]["memberDevices"]["accountKeyLineage"], chain);
    let before = w.spaces();
    let out = w.op("reconcileFinish", json!({ "spaceId": SP, "me": m, "result": { "status": "unknown" }, "lineage": chain }), true);
    assert_eq!((out["ret"].clone(), w.spaces()), (json!(false), before), "the same lineage was stored twice");
    assert_eq!(w.chains.get(), 0, "an unknown result cost a chain check");
}
