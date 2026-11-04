//! Card 6's house death sync under attack (4011f): forged, replayed and
//! foreign death notices on the receive path, acknowledgements that try to
//! strike others from the outbox, a peer hammering a dead house for answers,
//! floods and over-long input — through the JSON face, on the real signed
//! death and houses of the vector file (house-death-sync.json). Card 2's chain
//! is the core's own account card.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const BOOK: &str = "aregoland_space_deaths";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-death-sync.json", env!("CARGO_MANIFEST_DIR"));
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
        W { store, m, account, now }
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
                    f => panic!("unexpected need {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().to_string(), ans);
            }
        }
        panic!("still asking");
    }

    fn apply(&mut self, msg: &Value, expected: &str, me: &str, sender: &str) -> Value {
        self.run("applyIncomingSpaceDeath", json!({ "message": msg, "expectedSpaceId": expected, "myDeviceId": me, "senderDeviceId": sender }), true)
    }

    fn book(&self) -> Option<String> {
        self.store.get(&LocalKey::known(BOOK).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }

    fn pending(&mut self, space: &str) -> Value {
        self.run("deathDeliveries", json!({ "onlySpaceId": space }), false).as_array().unwrap().first().map(|e| e["pending"].clone()).unwrap_or(json!([]))
    }
}

/// The member's device before the founder's genuine notice: the case, the notice, the house, me, the founder.
fn receiving(d: &Value) -> (Value, Value, String, String, String) {
    let c = case(d, "apply: genuine from the founder: recorded, acknowledged, forwarded");
    let msg = parsed(&c["args"]["message"]);
    let space = parsed(&c["args"]["expectedSpaceId"]).as_str().unwrap().to_string();
    let me = parsed(&c["args"]["myDeviceId"]).as_str().unwrap().to_string();
    let founder = parsed(&c["args"]["senderDeviceId"]).as_str().unwrap().to_string();
    (c, msg, space, me, founder)
}

#[test]
fn the_genuine_notice_is_taken_in_and_forwarded() {
    let d = doc();
    let (c, msg, space, me, founder) = receiving(&d);
    let mut w = W::from(&c);
    let out = w.apply(&msg, &space, &me, &founder);
    assert_eq!(out["ret"], json!(true));
    assert!(out["events"].as_array().unwrap().iter().any(|e| e == "flush"));
    let pending = w.pending(&space);
    assert!(!pending.as_array().unwrap().iter().any(|p| p == &json!(me) || p == &json!(founder) || p == "aregoland"), "{pending}");
}

#[test]
fn a_forged_notice_kills_nothing_and_is_not_acknowledged() {
    let d = doc();
    let (c, msg, space, me, founder) = receiving(&d);
    let stranger = parsed(&case(&d, "apply: a stranger's death")["args"]["message"]);
    for (field, value) in [
        ("died_at", json!(msg["death"]["died_at"].as_f64().unwrap() + 1.0)),
        ("founder_id", stranger["death"]["founder_id"].clone()),
        ("founder_account_key_jwk", stranger["death"]["founder_account_key_jwk"].clone()),
        ("account_signature", stranger["death"]["account_signature"].clone()),
        ("space_id", json!("space-other")),
    ] {
        let mut w = W::from(&c);
        let mut m = msg.clone();
        m["death"][field] = value;
        let out = w.apply(&m, &space, &me, &founder);
        assert_eq!(out["ret"], json!(false), "{field}");
        assert_eq!(out["events"], json!([]), "{field}: no ack, no write");
        assert_eq!(w.book(), None, "{field}: the book untouched");
    }
}

#[test]
fn a_replayed_or_foreign_notice_kills_nothing() {
    let d = doc();
    let (c, msg, space, me, founder) = receiving(&d);
    // Into another house's envelope.
    let mut w = W::from(&c);
    let mut moved = msg.clone();
    moved["space_id"] = json!("space-elsewhere");
    assert_eq!(w.apply(&moved, "space-elsewhere", &me, &founder)["ret"], json!(false));
    // The envelope names another house than the notice.
    assert_eq!(w.apply(&msg, "space-elsewhere", &me, &founder)["ret"], json!(false));
    // A stranger's own genuine death for a house he does not found.
    let x = parsed(&case(&d, "apply: a stranger's death")["args"]["message"]);
    assert_eq!(w.apply(&x, &space, &me, &founder)["ret"], json!(false));
    assert_eq!(w.book(), None);
    // A house whose founder here is another: the founder's real notice is not his.
    let other = case(&d, "apply: the founder here is another");
    let mut w = W::from(&other);
    let m = parsed(&other["args"]["message"]);
    let s = parsed(&other["args"]["expectedSpaceId"]).as_str().unwrap().to_string();
    assert_eq!(w.apply(&m, &s, &me, &founder)["ret"], json!(false));
}

#[test]
fn an_acknowledgement_strikes_only_its_sender() {
    let d = doc();
    let c = case(&d, "ack: a stranger");
    let space = parsed(&c["args"]["expectedSpaceId"]).as_str().unwrap().to_string();
    let mut w = W::from(&c);
    let before = w.pending(&space);
    assert!(before.as_array().unwrap().len() >= 2);
    // Strangers and forged bodies naming others change nothing.
    for i in 0..2_000 {
        w.run("applyIncomingSpaceDeathAck", json!({ "message": { "kind": "space-death-ack", "space_id": space, "member": before[0] }, "expectedSpaceId": space, "senderDeviceId": format!("stranger-{i}") }), true);
    }
    w.run("applyIncomingSpaceDeathAck", json!({ "message": { "kind": "space-death-ack", "space_id": "space-elsewhere" }, "expectedSpaceId": space, "senderDeviceId": before[0] }), true);
    assert_eq!(w.pending(&space), before);
    // The member itself leaves, the other stays.
    w.run("applyIncomingSpaceDeathAck", json!({ "message": { "kind": "space-death-ack", "space_id": space }, "expectedSpaceId": space, "senderDeviceId": before[0] }), true);
    let after = w.pending(&space);
    assert!(!after.as_array().unwrap().contains(&before[0]) && after.as_array().unwrap().contains(&before[1]));
}

#[test]
fn a_peer_hammering_a_dead_house_gets_one_answer_a_minute() {
    let d = doc();
    let c = case(&d, "answer: the peer gets the death");
    let space = parsed(&c["args"]["spaceId"]).as_str().unwrap().to_string();
    let mut w = W::from(&c);
    let t0 = c["now"].as_f64().unwrap();
    let mut answered = 0;
    for i in 0..10_000 {
        let out = w.run("answerWithSpaceDeath", json!({ "peerDeviceId": "hammer", "spaceId": space, "now": t0 + f64::from(i) * 10.0 }), false);
        if out.is_object() {
            answered += 1;
        }
    }
    assert_eq!(answered, 2, "100 s of hammering: two answers");
    // 20 000 different peers are each answered once, quickly.
    let t = std::time::Instant::now();
    for i in 0..20_000 {
        assert!(w.run("answerWithSpaceDeath", json!({ "peerDeviceId": format!("p-{i}"), "spaceId": space, "now": t0 }), false).is_object());
    }
    assert!(t.elapsed().as_secs() < 60, "took {:?}", t.elapsed());
}

#[test]
fn over_long_input_is_bounded() {
    let d = doc();
    let (c, msg, space, me, founder) = receiving(&d);
    let mut w = W::from(&c);
    let mut m = msg.clone();
    m["death"]["account_signature"] = json!("A".repeat(1 << 20));
    assert_eq!(w.apply(&m, &space, &me, &founder)["ret"], json!(false));
    let big: Vec<Value> = (0..50_000).map(|i| json!({ "deviceId": format!("m-{i}") })).collect();
    let t = std::time::Instant::now();
    let b = case(&d, "broadcast: the founder closes");
    let mut w = W::from(&b);
    let mut args = parsed(&b["args"]["args"]);
    args["members"] = json!(big);
    w.run("broadcastSpaceDeath", json!({ "args": args }), true);
    let s = args["death"]["space_id"].as_str().unwrap().to_string();
    assert_eq!(w.pending(&s).as_array().unwrap().len(), 50_000);
    assert!(t.elapsed().as_secs() < 60, "took {:?}", t.elapsed());
}
