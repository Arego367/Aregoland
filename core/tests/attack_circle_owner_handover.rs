//! Card 11.41's owner handover under attack (4011b): forged, replayed,
//! foreign and over-long handover chains against the chain's check and the
//! comparisons, through the JSON face, on the real signed links of the vector
//! file (circle-owner-handover.json). Card 2's judgement and certificate check
//! are the core's own account card.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-owner-handover.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The real links of a case that held, and its context.
struct Fx {
    chain: Vec<Value>,
    group: Value,
    anchor: Value,
    root: Value,
    now: f64,
    stranger: String,
}

fn fx() -> Fx {
    let d = doc();
    let c = d["cases"].as_array().unwrap().iter().find(|c| c["name"] == "verify: three links").unwrap();
    let p = |k: &str| -> Value { serde_json::from_str(c["args"][k].as_str().unwrap()).unwrap() };
    Fx { chain: p("raw").as_array().unwrap().clone(), group: p("groupId"), anchor: p("anchor"), root: p("root"), now: c["now"].as_f64().unwrap(), stranger: d["people"]["X"]["id"].as_str().unwrap().into() }
}

struct W {
    m: AppModel,
    account: AppModel,
    asked: std::cell::Cell<usize>,
}

impl W {
    fn new(now: f64) -> W {
        let mk = |at: f64| AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || at as i64) });
        W { m: mk(now), account: mk(0.0), asked: std::cell::Cell::new(0) }
    }

    fn op(&self, op: &str, args: Value, roots: Option<&[&str]>, now: f64) -> Value {
        let mut base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        if op == "verifyOwnerHandoverChain" {
            base.insert("hasRoot".into(), json!(if roots.is_some() { "true" } else { "false" }));
        }
        let mut answers = Map::new();
        for _ in 0..20 {
            let mut q = base.clone();
            q.insert("clock".into(), json!(now.to_string()));
            q.insert("q".into(), json!(op));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let done = self.m.query(Card::House, json!({ "roles": q })).expect("the core answers");
            let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
                return done.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null);
            };
            for n in need.as_array().unwrap() {
                self.asked.set(self.asked.get() + 1);
                let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                let parsed = |v: &Value| -> Value { v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null) };
                let ans = match n["fn"].as_str().unwrap() {
                    "judgePin" => {
                        let mut q = Map::new();
                        q.insert("q".into(), json!("judge"));
                        q.insert("pin".into(), parsed(&a[0]));
                        if let Some(t) = a[1].as_str() {
                            q.insert("candidate".into(), json!(t));
                        }
                        self.account.query(Card::Account, json!({ "lineage": q })).unwrap()
                    }
                    "deviceCert" => {
                        let mut q: Map<String, Value> = ["deviceId", "identity", "account", "cert"].iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect();
                        q.insert("q".into(), json!("certificate"));
                        q.insert("actor".into(), json!(false));
                        self.account.query(Card::Account, json!({ "cert": q })).unwrap()
                    }
                    "isRoot" => json!(roots.unwrap().contains(&parsed(&a[0]).as_str().unwrap_or(""))),
                    f => panic!("unexpected need {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().to_string(), ans);
            }
        }
        panic!("{op}: still asking");
    }

    fn verify(&self, f: &Fx, chain: Value, known: Option<Value>) -> Value {
        let mut args = json!({ "raw": chain, "groupId": f.group, "anchor": f.anchor, "root": f.root });
        if let Some(k) = known {
            args["known"] = k;
        }
        self.op("verifyOwnerHandoverChain", args, None, f.now)
    }
}

#[test]
fn the_real_chain_holds() {
    let f = fx();
    let w = W::new(f.now);
    assert_eq!(w.verify(&f, json!(f.chain), None), json!(0));
}

#[test]
fn a_forged_link_breaks_the_whole_chain() {
    let f = fx();
    let w = W::new(f.now);
    // The successor of the last link swapped for a stranger, the signature kept.
    let mut c = f.chain.clone();
    c[2]["to_member_id"] = json!(f.stranger);
    assert_eq!(w.verify(&f, json!(c), None), Value::Null);
    // A link's stamp moved: the signature covers it.
    let mut c = f.chain.clone();
    c[1]["issued_at"] = json!(c[1]["issued_at"].as_f64().unwrap() + 1.0);
    assert_eq!(w.verify(&f, json!(c), None), Value::Null);
    // The certificate route's key swapped for the founder's device key.
    let mut c = f.chain.clone();
    c[1]["from_identity_public_key_jwk"] = c[2]["from_identity_public_key_jwk"].clone();
    assert_eq!(w.verify(&f, json!(c), None), Value::Null);
    // A forged certificate passes only where the very same link is held at the very same place.
    let mut c = f.chain.clone();
    c[1]["from_account_key_cert"] = json!("forged");
    assert_eq!(w.verify(&f, json!(c.clone()), None), Value::Null);
    assert_eq!(w.verify(&f, json!(c.clone()), Some(json!([c[0], c[1]]))), json!(0));
    let mut moved = c.clone();
    moved[1]["to_member_id"] = json!(f.stranger);
    assert_eq!(w.verify(&f, json!(moved), Some(json!([c[0], c[1]]))), Value::Null);
}

#[test]
fn a_replayed_or_foreign_chain_is_refused() {
    let f = fx();
    let w = W::new(f.now);
    // The chain replayed into another group.
    let mut other = json!({ "raw": f.chain, "groupId": "group-other", "anchor": f.anchor, "root": f.root });
    assert_eq!(w.op("verifyOwnerHandoverChain", other.take(), None, f.now), Value::Null);
    // Under another founder (anchor of another account, another root).
    assert_eq!(w.op("verifyOwnerHandoverChain", json!({ "raw": f.chain, "groupId": f.group, "anchor": "0".repeat(24), "root": f.root }), None, f.now), Value::Null);
    assert_eq!(w.op("verifyOwnerHandoverChain", json!({ "raw": f.chain, "groupId": f.group, "anchor": f.anchor, "root": f.stranger }), None, f.now), Value::Null);
    // Cut at the front: a later link alone is not a chain of a bound group.
    assert_eq!(w.verify(&f, json!(f.chain[1..].to_vec()), None), Value::Null);
    // Read ahead of its time (a clock behind).
    assert_eq!(w.op("verifyOwnerHandoverChain", json!({ "raw": f.chain, "groupId": f.group, "anchor": f.anchor, "root": f.root }), None, f.chain[2]["issued_at"].as_f64().unwrap() - 6.0 * 60_000.0), Value::Null);
    // Old kind: a link already lived through cannot roll the owner back without the mirror naming its sender.
    assert_eq!(w.op("verifyOwnerHandoverChain", json!({ "raw": f.chain, "groupId": f.group, "anchor": null }), Some(&[f.stranger.as_str()]), f.now), Value::Null);
}

#[test]
fn an_over_long_chain_is_refused_before_any_question() {
    let f = fx();
    let w = W::new(f.now);
    let long: Vec<Value> = (0..65).map(|_| f.chain[0].clone()).collect();
    let t = std::time::Instant::now();
    assert_eq!(w.verify(&f, json!(long), None), Value::Null);
    assert_eq!(w.asked.get(), 0, "a chain past the cap asks nothing");
    // A megabyte member id and a hundred thousand junk entries end in no time.
    let mut huge = f.chain[0].clone();
    huge["to_member_id"] = json!("x".repeat(1 << 20));
    assert_eq!(w.verify(&f, json!([huge]), None), Value::Null);
    let junk: Vec<Value> = (0..100_000).map(|i| json!({ "v": 1, "group_id": i })).collect();
    assert_eq!(w.verify(&f, json!(junk), None), Value::Null);
    assert!(t.elapsed().as_secs() < 10, "took {:?}", t.elapsed());
}

#[test]
fn the_comparisons_hold_against_tricks() {
    let f = fx();
    let w = W::new(f.now);
    // The same signature under another successor is another link (2950ah).
    let mut b = f.chain[0].clone();
    b["to_member_id"] = json!(f.stranger);
    assert_eq!(w.op("sameHandoverLink", json!({ "a": f.chain[0], "b": b }), None, f.now), json!(false));
    // A fork never replaces the chain here; an extension does.
    let fork = json!([f.chain[0], b]);
    assert_eq!(w.op("longerChain", json!({ "here": [f.chain[0], f.chain[1]], "incoming": [f.chain[0], b, f.chain[2]] }), None, f.now), json!("here"));
    assert_eq!(w.op("longerChain", json!({ "here": [f.chain[0]], "incoming": f.chain }), None, f.now), json!("incoming"));
    assert_eq!(w.op("chainExtends", json!({ "longer": fork, "shorter": [f.chain[0], f.chain[1]] }), None, f.now), json!(false));
    // `__proto__` and prototype names in a link are plain members.
    let mut p = f.chain[0].clone();
    p["__proto__"] = json!({ "to_member_id": f.stranger });
    assert_eq!(w.op("handoverTip", json!({ "chain": [p] }), None, f.now), f.chain[0]["to_member_id"]);
}
