//! Card 11.41's group ownership (read side) under attack (4011j): a stranger
//! claiming a group through a forged handover, a replayed or foreign founder
//! proof, a member list that names him owner, an over-long list — through the
//! JSON face, on the real signed material of the vector file
//! (circle-ownership.json). Card 2's checks are the core's own account card;
//! the web's `proven` says no for every pair it was not asked about.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-ownership.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn case(d: &Value, name: &str) -> Value {
    d["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("{name}")).clone()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

/// `groupOwnership` with the case's facts, `meta`/`members`/`me` replaced where given.
fn ownership(c: &Value, me: Option<&str>, meta: Option<Value>, members: Option<Value>) -> Value {
    let now = c["now"].as_f64().unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
    let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut args = c["args"].as_object().unwrap().clone();
    args.insert("me".into(), match me { Some(id) => json!(json!(id).to_string()), None => c["facts"]["me"].clone() });
    args.insert("meta".into(), match meta { Some(v) => json!(v.to_string()), None => c["facts"]["meta"].clone() });
    args.insert("members".into(), match members { Some(v) => json!(v.to_string()), None => c["facts"]["members"].clone() });
    let mut answers = Map::new();
    for _ in 0..20 {
        let mut q = args.clone();
        q.insert("q".into(), json!("groupOwnership"));
        q.insert("clock".into(), json!(now.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = m.query(Card::House, json!({ "roles": q })).expect("the core answers");
        let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
            return done.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null);
        };
        for n in need.as_array().unwrap() {
            let a: Vec<Value> = n["args"].as_array().unwrap().clone();
            let ans = match n["fn"].as_str().unwrap() {
                // Only the device itself is proven: the attacker owns no device of the victim's account.
                "proven" => json!(false),
                "accountKey" => c["accountKey"].clone(),
                "lineage" => c["lineage"].clone(),
                "judgePin" => {
                    let mut q = Map::new();
                    q.insert("q".into(), json!("judge"));
                    q.insert("pin".into(), parsed(&a[0]));
                    if let Some(t) = a[1].as_str() {
                        q.insert("candidate".into(), json!(t));
                    }
                    account.query(Card::Account, json!({ "lineage": q })).unwrap()
                }
                "deviceCert" => {
                    let mut q: Map<String, Value> = ["deviceId", "identity", "account", "cert"].iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect();
                    q.insert("q".into(), json!("certificate"));
                    q.insert("actor".into(), json!(false));
                    account.query(Card::Account, json!({ "cert": q })).unwrap()
                }
                f => panic!("unexpected need {f}"),
            };
            answers.insert(n["key"].as_str().unwrap().to_string(), ans);
        }
    }
    panic!("still asking");
}

fn someone_else() -> Value {
    json!({ "mine": false, "reason": "someone-else" })
}

#[test]
fn the_real_cases_stand() {
    let d = doc();
    assert_eq!(ownership(&case(&d, "ownership: handed over: the successor"), None, None, None), json!({ "mine": true, "via": "handover" }));
    assert_eq!(ownership(&case(&d, "ownership: the founder through the anchor"), None, None, None), json!({ "mine": true, "via": "anchor" }));
}

#[test]
fn a_forged_handover_makes_no_stranger_owner() {
    let d = doc();
    let c = case(&d, "ownership: handed over: the successor");
    let stranger = d["people"]["X"]["id"].as_str().unwrap();
    // The real chain read on the stranger's device: its tip is somebody else.
    assert_eq!(ownership(&c, Some(stranger), None, None), someone_else());
    let mut meta = parsed(&c["facts"]["meta"]);
    // The link's successor swapped for the stranger, the founder's signature kept.
    meta["founderProof"]["owner_handover"][0]["to_member_id"] = json!(stranger);
    assert_eq!(ownership(&c, Some(stranger), Some(meta.clone()), None), someone_else());
    // A second link the stranger signs himself onto the end.
    let mut meta2 = parsed(&c["facts"]["meta"]);
    let mut l2 = meta2["founderProof"]["owner_handover"][0].clone();
    l2["from_member_id"] = l2["to_member_id"].clone();
    l2["to_member_id"] = json!(stranger);
    meta2["founderProof"]["owner_handover"].as_array_mut().unwrap().push(l2);
    assert_eq!(ownership(&c, Some(stranger), Some(meta2), None), someone_else());
}

#[test]
fn a_replayed_or_foreign_proof_moves_nothing() {
    let d = doc();
    let c = case(&d, "ownership: handed over: the successor");
    let successor = parsed(&c["facts"]["me"]);
    // The chain replayed under a founder proof of another group: the proof falls, so does the chain.
    let mut meta = parsed(&c["facts"]["meta"]);
    meta["founderProof"]["group_id"] = json!("group-gaaaaaaaaaaaaaaaaaaaaaaaab1b1b1b1b1b1b1b1b1b1b1b1");
    assert_eq!(ownership(&c, None, Some(meta), None), someone_else());
    // The same group under another id: the anchor in the id does not fit the founder.
    let mut other = c.clone();
    other["args"]["groupId"] = json!(json!(format!("group-g{}{}", "0".repeat(24), "a1".repeat(12))).to_string());
    assert_eq!(ownership(&other, None, None, None), someone_else());
    assert_eq!(successor.is_string(), true);
}

#[test]
fn a_list_never_names_an_owner_of_a_bound_group() {
    let d = doc();
    let c = case(&d, "ownership: a stranger");
    let me = parsed(&c["facts"]["me"]);
    // The stranger's mirror says he is owner: the anchor alone decides.
    let members = json!([{ "deviceId": me, "displayName": "X", "role": "owner" }]);
    assert_eq!(ownership(&c, None, None, Some(members)), someone_else());
}

#[test]
fn an_over_long_list_is_bounded() {
    let d = doc();
    let c = case(&d, "ownership: old: my entry under a device gone");
    let list: Vec<Value> = (0..50_000).map(|i| json!({ "deviceId": format!("m-{i}"), "displayName": "x", "role": if i == 49_999 { "owner" } else { "member" } })).collect();
    let t = std::time::Instant::now();
    assert_eq!(ownership(&c, None, None, Some(Value::Array(list))), json!({ "mine": false, "reason": "device-gone" }));
    assert!(t.elapsed().as_secs() < 20, "took {:?}", t.elapsed());
}
