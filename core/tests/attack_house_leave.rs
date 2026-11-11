//! Card 6's house leave under attack (4011d): forged, replayed and foreign
//! leave requests against the applier's decision, forged and foreign answers
//! against the parked requests, over-long input and floods — through the JSON
//! face, on the real signed request of the vector file (house-leave.json).
//! Card 2's chain is the core's own account card.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const PENDING: &str = "aregoland_space_leave_pending";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-leave.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn case(d: &Value, name: &str) -> Value {
    d["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("{name}")).clone()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

struct W {
    store: Arc<MemoryStore>,
    m: AppModel,
    account: AppModel,
    device: Value,
    now: i64,
}

impl W {
    fn from(c: &Value) -> W {
        let now = c["now"].as_f64().unwrap() as i64;
        let store = Arc::new(MemoryStore::default());
        for (k, v) in c["seed"].as_object().unwrap() {
            if let Some(t) = v.as_str() {
                store.put(&LocalKey::known(k).unwrap(), t.as_bytes()).unwrap();
            }
        }
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now) });
        let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
        W { store, m, account, device: c["device"].clone(), now }
    }

    fn run(&mut self, op: &str, args: Value, write: bool) -> Value {
        let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        let mut answers = Map::new();
        for _ in 0..20 {
            let mut q = base.clone();
            q.insert("q".into(), json!(op));
            q.insert("clock".into(), json!(self.now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let done = self.m.query(Card::House, json!({ "roles": q })).expect("the core answers");
            let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
                let out = if write {
                    let mut a = base.clone();
                    a.insert("op".into(), json!(op));
                    a.insert("clock".into(), json!(self.now.to_string()));
                    a.insert("answers".into(), Value::Object(answers.clone()));
                    self.m.act(Card::House, json!({ "roles": a })).expect("the core acts")
                } else {
                    done
                };
                return out.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null);
            };
            for n in need.as_array().unwrap() {
                let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                let ans = match n["fn"].as_str().unwrap() {
                    "chain" => {
                        let mut q: Map<String, Value> = ["sender", "identity", "account", "cert", "payload", "sig"].iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect();
                        q.insert("q".into(), json!("chain"));
                        q.insert("stored".into(), json!(true));
                        self.account.query(Card::Account, json!({ "cert": q })).unwrap()
                    }
                    "signer" => self.device["signer"].clone(),
                    "isSpaceDead" => json!(false),
                    "dateParse" => Value::Null,
                    f => panic!("unexpected need {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().to_string(), ans);
            }
        }
        panic!("still asking");
    }

    fn decide(&mut self, msg: Value, envelope: &str, sender: &str) -> String {
        let now = self.now;
        let out = self.run("decideIncomingSpaceLeave", json!({ "msg": msg, "envelopeSpaceId": envelope, "senderDeviceId": sender, "now": now }), false);
        out["result"].as_str().unwrap().to_string()
    }

    fn pending(&self) -> Value {
        self.store.get(&LocalKey::known(PENDING).unwrap()).unwrap().map(|b| serde_json::from_slice(&b).unwrap()).unwrap_or(Value::Null)
    }
}

/// The founder's device about to apply M's genuine request.
fn applying(d: &Value) -> (Value, Value, String, String) {
    let c = case(d, "apply: applied by the founder");
    let msg = parsed(&c["args"]["msg"]);
    let space = parsed(&c["args"]["envelopeSpaceId"]).as_str().unwrap().to_string();
    let sender = parsed(&c["args"]["senderDeviceId"]).as_str().unwrap().to_string();
    (c, msg, space, sender)
}

#[test]
fn the_genuine_request_is_applied() {
    let d = doc();
    let (c, msg, space, sender) = applying(&d);
    let mut w = W::from(&c);
    assert_eq!(w.decide(msg, &space, &sender), "apply");
}

#[test]
fn a_forged_request_is_ignored() {
    let d = doc();
    let (c, msg, space, sender) = applying(&d);
    let founder = d["people"]["F"]["id"].as_str().unwrap();
    let other = d["people"]["N"]["id"].as_str().unwrap();
    for (field, value) in [
        ("member_id", json!(other)),
        ("left_at", json!(msg["leave"]["left_at"].as_f64().unwrap() - 1.0)),
        ("founder_id", json!(other)),
        ("account_key_jwk", msg["leave"]["identity_public_key_jwk"].clone()),
        ("account_signature", json!("AAAA")),
        ("v", json!(2)),
        ("member_id", json!(founder)),
    ] {
        let mut w = W::from(&c);
        let mut m = msg.clone();
        m["leave"][field] = value;
        assert_eq!(w.decide(m, &space, &sender), "ignored", "{field}");
    }
}

#[test]
fn a_replayed_or_foreign_request_is_ignored() {
    let d = doc();
    let (c, msg, space, sender) = applying(&d);
    let stranger = d["people"]["X"]["id"].as_str().unwrap();
    let other = d["people"]["N"]["id"].as_str().unwrap();
    // Relayed by someone else than the signing device.
    let mut w = W::from(&c);
    assert_eq!(w.decide(msg.clone(), &space, stranger), "ignored");
    // Another member relaying it with its own envelope.
    let mut w = W::from(&c);
    assert_eq!(w.decide(msg.clone(), &space, other), "ignored");
    // Replayed into another house's envelope.
    let mut w = W::from(&c);
    let mut moved = msg.clone();
    moved["space_id"] = json!("space-other");
    assert_eq!(w.decide(moved, "space-other", &sender), "ignored");
    // A stranger's own signed claim to be M's device: the row does not hold it.
    let mut w = W::from(&c);
    let mut claim = msg.clone();
    claim["leave"]["device_id"] = json!(stranger);
    assert_eq!(w.decide(claim, &space, stranger), "ignored");
    // A request older than a re-join only ends, the member stays.
    let re = case(&d, "apply: re-invited after the request");
    let mut w = W::from(&re);
    let m = parsed(&re["args"]["msg"]);
    assert_eq!(w.decide(m, &space, &sender), "confirmed-again");
}

/// 4350f: a sister device of the leaving member — named in the member's row —
/// may deliver the request it did not sign; the signature stays the signing
/// device's, and a device the row does not name is still ignored.
#[test]
fn a_sister_device_of_the_member_may_deliver_it() {
    let d = doc();
    let (c, msg, space, _sender) = applying(&d);
    let member = d["people"]["M"]["id"].as_str().unwrap().to_string();
    let mut c = c.clone();
    let spaces_key = c["seed"].as_object().unwrap().keys().find(|k| k.as_str() == "aregoland_spaces").cloned().expect("the founder's houses are seeded");
    let mut spaces: Value = serde_json::from_str(c["seed"][&spaces_key].as_str().unwrap()).unwrap();
    for h in spaces.as_array_mut().unwrap() {
        for m in h["members"].as_array_mut().unwrap() {
            if m["deviceId"] == json!(member) {
                let own = m["deviceId"].clone();
                m["memberDevices"] = json!({ "devices": [{ "deviceId": own }, { "deviceId": "a1a1a1a1a1a1a1a1a1a1a1a1" }] });
            }
        }
    }
    c["seed"][&spaces_key] = json!(spaces.to_string());
    let mut w = W::from(&c);
    assert_eq!(w.decide(msg.clone(), &space, "a1a1a1a1a1a1a1a1a1a1a1a1"), "apply", "the member's sister device delivers");
    let stranger = d["people"]["X"]["id"].as_str().unwrap();
    let mut w = W::from(&c);
    assert_eq!(w.decide(msg, &space, stranger), "ignored", "a device the row does not name");
}

#[test]
fn a_member_without_the_right_never_applies() {
    let d = doc();
    let c = case(&d, "apply: a member without the right");
    let mut w = W::from(&c);
    let msg = parsed(&c["args"]["msg"]);
    let space = parsed(&c["args"]["envelopeSpaceId"]).as_str().unwrap().to_string();
    let sender = parsed(&c["args"]["senderDeviceId"]).as_str().unwrap().to_string();
    assert_eq!(w.decide(msg, &space, &sender), "ignored");
}

#[test]
fn a_forged_or_foreign_answer_keeps_the_request_parked() {
    let d = doc();
    let c = case(&d, "done: from the admin");
    let msg = parsed(&c["args"]["msg"]);
    let space = parsed(&c["args"]["envelopeSpaceId"]).as_str().unwrap().to_string();
    let admin = d["people"]["A"]["id"].as_str().unwrap();
    let stranger = d["people"]["X"]["id"].as_str().unwrap();
    for (label, m, env, sender) in [
        ("a stranger", msg.clone(), space.clone(), stranger.to_string()),
        ("another stamp", { let mut x = msg.clone(); x["left_at"] = json!(1); x }, space.clone(), admin.to_string()),
        ("another member", { let mut x = msg.clone(); x["member_id"] = json!(stranger); x }, space.clone(), admin.to_string()),
        ("another envelope", msg.clone(), "space-other".to_string(), admin.to_string()),
        ("the stamp a text", { let mut x = msg.clone(); x["left_at"] = json!(x["left_at"].to_string()); x }, space.clone(), admin.to_string()),
    ] {
        let mut w = W::from(&c);
        let before = w.pending();
        let ok = w.run("applyIncomingSpaceLeaveDone", json!({ "msg": m, "envelopeSpaceId": env, "senderDeviceId": sender }), true);
        assert_eq!(ok, json!(false), "{label}");
        assert_eq!(w.pending(), before, "{label}: still parked");
    }
    let mut w = W::from(&c);
    assert_eq!(w.run("applyIncomingSpaceLeaveDone", json!({ "msg": msg, "envelopeSpaceId": space, "senderDeviceId": admin }), true), json!(true));
    assert_eq!(w.pending()[0]["targets"].as_array().map(|t| t.iter().any(|x| x == admin)), Some(false), "the admin's genuine answer is taken");
}

/// 4012cm (P61): an admin who applied the leave answers first; the founder,
/// offline then, must still get the request. Only the founder's answer ends
/// it — the admin's takes that admin off the targets, nothing more.
#[test]
fn only_the_founders_answer_ends_the_request() {
    let d = doc();
    let c = case(&d, "done: from the admin");
    let msg = parsed(&c["args"]["msg"]);
    let space = parsed(&c["args"]["envelopeSpaceId"]).as_str().unwrap().to_string();
    let admin = d["people"]["A"]["id"].as_str().unwrap();
    let founder = d["people"]["F"]["id"].as_str().unwrap();
    let mut w = W::from(&c);
    let before = w.pending();
    let targets = |p: &Value| p[0]["targets"].as_array().cloned().unwrap_or_default();
    assert!(targets(&before).iter().any(|t| t == admin) && targets(&before).iter().any(|t| t == founder), "(rig) both are targets");
    assert_eq!(w.run("applyIncomingSpaceLeaveDone", json!({ "msg": msg, "envelopeSpaceId": space, "senderDeviceId": admin }), true), json!(true));
    let after = w.pending();
    assert_eq!(after.as_array().map(|a| a.len()), Some(1), "the request stays parked after the admin's answer");
    assert!(!targets(&after).iter().any(|t| t == admin), "the admin is off the targets");
    assert!(targets(&after).iter().any(|t| t == founder), "the founder is still a target");
    assert_eq!(after[0]["leave"], before[0]["leave"], "the request itself is unchanged");
    // The admin again: no longer a target, nothing changes.
    assert_eq!(w.run("applyIncomingSpaceLeaveDone", json!({ "msg": msg, "envelopeSpaceId": space, "senderDeviceId": admin }), true), json!(false));
    assert_eq!(w.pending(), after);
    // The founder's answer ends it.
    assert_eq!(w.run("applyIncomingSpaceLeaveDone", json!({ "msg": msg, "envelopeSpaceId": space, "senderDeviceId": founder }), true), json!(true));
    assert_eq!(w.pending(), json!([]));
}

#[test]
fn over_long_input_and_floods_are_bounded() {
    let d = doc();
    let (c, msg, space, sender) = applying(&d);
    // A member id of a mebibyte.
    let mut w = W::from(&c);
    let mut m = msg.clone();
    m["leave"]["member_id"] = json!("x".repeat(1 << 20));
    assert_eq!(w.decide(m, &space, &sender), "ignored");
    // The targets of a roster of 50 000 members, every one with the right.
    let founder = d["people"]["F"]["id"].as_str().unwrap();
    let roster: Vec<Value> = (0..50_000).map(|i| json!({ "deviceId": format!("m-{i}"), "roles": ["admin"] })).collect();
    let t = std::time::Instant::now();
    let out = w.run("leaveTargets", json!({ "space": { "founderId": founder, "members": roster }, "leavingMemberId": "m-0" }), false);
    assert_eq!(out.as_array().unwrap().len(), 50_000);
    assert!(t.elapsed().as_secs() < 30, "targets took {:?}", t.elapsed());
    // A list of 5 000 parked requests: one plan, one finish.
    let base = parsed(&case(&d, "pending list").c_ret());
    let one = base[0].clone();
    let list: Vec<Value> = (0..5_000).map(|i| { let mut p = one.clone(); p["spaceId"] = json!(format!("space-{i}")); p["runDays"] = json!([]); p }).collect();
    let mut w = W::from(&c);
    w.store.put(&LocalKey::known(PENDING).unwrap(), Value::Array(list).to_string().as_bytes()).unwrap();
    let now = w.now;
    let t = std::time::Instant::now();
    let plan = w.run("planPendingLeaves", json!({ "now": now }), false);
    assert_eq!(plan.as_array().unwrap().len(), 5_000);
    let all: Vec<Value> = (0..5_000).map(|i| json!(format!("space-{i}"))).collect();
    w.run("finishPendingLeaves", json!({ "now": now, "drop": [], "postedToday": all }), true);
    assert!(w.pending().as_array().unwrap().iter().all(|p| p["runDays"].as_array().unwrap().len() == 1));
    assert!(t.elapsed().as_secs() < 60, "the run took {:?}", t.elapsed());
}

trait Ret {
    fn c_ret(&self) -> Value;
}

impl Ret for Value {
    fn c_ret(&self) -> Value {
        self["ret"].clone()
    }
}
