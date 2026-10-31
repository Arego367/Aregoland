//! Card 11.35's founder binding under attack (4010g): a member who signs a
//! proof with its own key for a group anchored on the founder's, a replay of
//! an older genuine proof, a proof carried into another group, a stamp ahead,
//! junk and over-long ids, a wire list that names itself owner, a handover
//! rider — through the JSON face, on the real proofs of the vector file
//! (circle-founder-binding.json). The key-against-anchor judgement is the
//! core's own account card.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: f64 = 1_792_584_000_000.0;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-founder-binding.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn made(doc: &Value, name: &str) -> Value {
    let c = doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap();
    serde_json::from_str(c["ret"].as_str().unwrap()).unwrap()
}

struct W {
    m: AppModel,
    account: AppModel,
    handover: Value,
    now: f64,
}

impl W {
    fn new() -> W {
        let mk = |at: f64| AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) });
        W { m: mk(NOW), account: mk(0.0), handover: Value::Null, now: NOW }
    }

    fn op(&self, op: &str, args: Value) -> Value {
        let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        let mut answers = Map::new();
        for _ in 0..200 {
            let mut q = base.clone();
            q.insert("clock".into(), json!(self.now.to_string()));
            q.insert("q".into(), json!(op));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let done = self.m.query(Card::House, json!({ "roles": q })).expect("the core answers");
            let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
                return done.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null);
            };
            for n in need.as_array().unwrap() {
                let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                let ans = match n["fn"].as_str().unwrap() {
                    "judgePin" => {
                        let mut q = Map::new();
                        q.insert("q".into(), json!("judge"));
                        q.insert("pin".into(), serde_json::from_str(a[0].as_str().unwrap()).unwrap());
                        if let Some(t) = a[1].as_str() {
                            q.insert("candidate".into(), json!(t));
                        }
                        self.account.query(Card::Account, json!({ "lineage": q })).unwrap()
                    }
                    "handover" => self.handover.clone(),
                    "absorb" => json!(0),
                    f => panic!("unexpected need {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().to_string(), ans);
            }
        }
        panic!("{op}: still asking");
    }

    fn verdict(&self, group: &Value, members: &Value, proof: &Value, local_at: f64) -> Value {
        self.op("evaluateGroupFounderBinding", json!({ "args": { "groupId": group, "members": members, "proof": proof, "localProofAt": local_at } }))
    }
}

/// A member's own signature over a founder proof is no founder proof: the key
/// does not fit the anchor in the id, whatever the member writes into it.
#[test]
fn a_member_cannot_sign_itself_founder() {
    let doc = vectors();
    let w = W::new();
    let real = made(&doc, "build: the founder");
    let group = real["group_id"].clone();
    // The member's key with the real signature, and the real key with a forged id inside.
    let mut theirs = real.clone();
    theirs["founder_account_key_jwk"] = doc["people"]["M"]["accountJwk"].clone();
    theirs["founder_member_id"] = doc["people"]["M"]["id"].clone();
    assert_eq!(w.verdict(&group, &json!([]), &theirs, 0.0)["kind"], "reject", "a member's key was taken as founder");
    let mut moved = real.clone();
    moved["founder_member_id"] = doc["people"]["M"]["id"].clone();
    assert_eq!(w.verdict(&group, &json!([]), &moved, 0.0)["kind"], "reject", "a changed founder id kept its signature");
    // Carried into another founder's group.
    let other = json!(format!("group-g{}{}", doc["people"]["X"]["anchor"].as_str().unwrap(), "b2".repeat(12)));
    assert_eq!(w.verdict(&other, &json!([]), &real, 0.0)["kind"], "reject");
}

/// A replay of an older genuine proof is accepted (it proves the founder) but
/// heals nothing; its list is hearsay unless it is exactly the attested one.
#[test]
fn an_older_proof_heals_nothing() {
    let doc = vectors();
    let w = W::new();
    let real = made(&doc, "build: the founder");
    let group = real["group_id"].clone();
    let members: Value = serde_json::from_str(doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == "build: the founder").unwrap()["args"]["args"].as_str().unwrap()).unwrap();
    let list = members["members"].clone();
    let v = w.verdict(&group, &list, &real, NOW);
    assert_eq!((v["kind"].as_str(), v["attested"].as_bool(), v["heals"].as_bool()), (Some("accept"), Some(true), Some(false)), "an old proof healed a newer mirror");
    let v = w.verdict(&group, &json!([{ "deviceId": "intruder", "role": "owner" }]), &real, 0.0);
    assert_eq!((v["attested"].as_bool(), v["heals"].as_bool()), (Some(false), Some(false)), "a foreign list was taken as attested");
}

/// A proof dated ahead is refused; only the clock question says so.
#[test]
fn a_proof_ahead_of_time_is_refused() {
    let doc = vectors();
    let w = W::new();
    let real = made(&doc, "build: the founder");
    let group = real["group_id"].clone();
    let mut ahead = real.clone();
    ahead["issued_at"] = json!(NOW + 3_600_000.0);
    assert_eq!(w.op("verifyGroupFounderProof", json!({ "raw": ahead, "groupId": group })), Value::Null);
    // The stamp is signed: moving it breaks the signature, so the clock question says no too.
    assert_eq!(w.op("founderProofOnlyStampAhead", json!({ "raw": ahead, "groupId": group, "now": NOW })), json!(false));
    // A genuine proof read on a device whose clock stands an hour behind: refused,
    // and only the clock is what fails.
    let behind = W { now: NOW - 3_600_000.0, ..W::new() };
    assert_eq!(behind.op("verifyGroupFounderProof", json!({ "raw": real, "groupId": group })), Value::Null, "a proof from the future was taken");
    assert_eq!(behind.op("founderProofOnlyStampAhead", json!({ "raw": real, "groupId": group, "now": NOW - 3_600_000.0 })), json!(true));
    assert_eq!(w.op("verifyGroupFounderProof", json!({ "raw": real, "groupId": group })), real);
}

/// Junk and over-long ids carry no anchor; a malformed proof never reaches a check.
#[test]
fn junk_ids_and_proofs_carry_nothing() {
    let doc = vectors();
    let w = W::new();
    let real = made(&doc, "build: the founder");
    let anchor = doc["people"]["F"]["anchor"].as_str().unwrap();
    for id in [format!("group-g{}{}", anchor.to_uppercase(), "a1".repeat(12)), format!("group-g{}", "a".repeat(1_000_000)), format!("group-g{anchor}"), "group-g".into(), String::new()] {
        let got = w.op("founderAnchorOf", json!({ "groupId": id }));
        if id.len() > 1000 {
            assert_eq!(got, json!("a".repeat(24)), "an over-long id lost its anchor");
        } else {
            assert_eq!(got, Value::Null, "{id:?} carried an anchor");
        }
    }
    for junk in [json!(5), json!("proof"), json!([real.clone()]), json!({ "v": 1 })] {
        assert_eq!(w.op("verifyGroupFounderProof", json!({ "raw": junk, "groupId": real["group_id"] })), Value::Null);
    }
}

/// In a bound group the wire role means nothing: only the proven owner is owner.
#[test]
fn a_wire_owner_is_not_an_owner() {
    let doc = vectors();
    let w = W::new();
    let real = made(&doc, "build: the founder");
    let v = w.verdict(&real["group_id"], &json!([]), &real, 0.0);
    let role = |dev: &Value, wire: &str| w.op("mirrorRoleFor", json!({ "verdict": v, "member": { "deviceId": dev, "role": wire } }));
    assert_eq!(role(&doc["people"]["M"]["id"], "owner"), json!("member"), "a self-declared owner became owner");
    assert_eq!(role(&doc["people"]["F"]["id"], "member"), json!("owner"));
}

/// A handover rider the chain check refuses is dropped; one it takes makes its
/// tip the owner, and the founder's list heals nothing any more.
#[test]
fn a_handover_rider_counts_only_when_it_checks_out() {
    let doc = vectors();
    let mut w = W::new();
    let real = made(&doc, "build: the founder");
    let mut rider = real.clone();
    rider["owner_handover"] = json!([{ "to_member_id": "thief" }]);
    let v = w.verdict(&real["group_id"], &json!([]), &rider, 0.0);
    assert_eq!(v["ownerMemberId"], doc["people"]["F"]["id"], "a refused rider moved the owner");
    assert!(v["proof"].get("owner_handover").is_none(), "a refused rider was kept");
    w.handover = json!(json!([{ "to_member_id": "heir" }]).to_string());
    let v = w.verdict(&real["group_id"], &json!([]), &rider, 0.0);
    assert_eq!((v["ownerMemberId"].clone(), v["heals"].clone()), (json!("heir"), json!(false)));
}
