//! Card 11.41's owner handover, write side, under attack (4011r): forged,
//! replayed, foreign and over-long chains offered for adoption, a fork, the
//! A→B→A roll-back, and a build that must refuse before anything is signed —
//! through the JSON face, on the real signed links of the vector file
//! (circle-handover-write.json). Card 2's checks are the core's own account
//! card; the web's answers come from the case the attack starts from.

use std::cell::Cell;
use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-handover-write.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn case(d: &Value, name: &str) -> Value {
    d["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("{name}")).clone()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

struct W {
    signs: Cell<usize>,
}

impl W {
    /// The case's op with `raw` (adopt) or the successor (build) replaced; the answer as a value.
    fn run(&self, c: &Value, over: &[(&str, Value)]) -> Value {
        let now = c["now"].as_f64().unwrap();
        let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
        let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
        let fun = c["fn"].as_str().unwrap();
        let mut args = c["args"].as_object().unwrap().clone();
        let facts: &[&str] = if fun == "buildOwnerHandover" { &["me", "meta", "members"] } else { &["meta", "members"] };
        for k in facts {
            if let Some(v) = c["facts"][*k].as_str() {
                args.insert((*k).into(), json!(v));
            }
        }
        for (k, v) in over {
            args.insert((*k).into(), json!(v.to_string()));
        }
        let mut answers = Map::new();
        for _ in 0..20 {
            let mut q = args.clone();
            q.insert("q".into(), json!(fun));
            q.insert("clock".into(), json!(now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let done = m.query(Card::House, json!({ "roles": q })).expect("the core answers");
            let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
                return done.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null);
            };
            for n in need.as_array().unwrap() {
                let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                let ans = match n["fn"].as_str().unwrap() {
                    "proven" => {
                        let (x, y) = (parsed(&a[0]), parsed(&a[1]));
                        c["proven"].as_array().unwrap().iter().find(|p| p[0] == x && p[1] == y).map_or(json!(false), |p| p[2].clone())
                    }
                    "accountKey" => c["accountKey"].clone(),
                    "lineage" => c["lineage"].clone(),
                    "routeCert" => {
                        let from = parsed(&a[1]);
                        c["routeCert"].as_array().unwrap().iter().find(|p| p[0] == from).map_or(Value::Null, |p| p[1].clone())
                    }
                    "sign" => {
                        self.signs.set(self.signs.get() + 1);
                        let canonical = parsed(&a[0]);
                        c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).map_or(Value::Null, |s| s[1].clone())
                    }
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
}

fn refused() -> Value {
    json!({ "adopted": false })
}

fn raw_of(c: &Value) -> Vec<Value> {
    parsed(&c["args"]["raw"]).as_array().unwrap().clone()
}

#[test]
fn a_genuine_adoption_stands() {
    let d = doc();
    let w = W { signs: Cell::new(0) };
    let c = case(&d, "adopt: a bound chain from the founder");
    assert_eq!(w.run(&c, &[])["adopted"], json!(true));
}

#[test]
fn a_forged_or_foreign_chain_is_never_adopted() {
    let d = doc();
    let w = W { signs: Cell::new(0) };
    let c = case(&d, "adopt: a bound chain from the founder");
    let link = raw_of(&c)[0].clone();
    let stranger = d["people"]["X"]["id"].clone();
    // The successor swapped under the founder's signature.
    let mut forged = link.clone();
    forged["to_member_id"] = stranger.clone();
    assert_eq!(w.run(&c, &[("raw", json!([forged]))]), refused());
    // The link carried into another group.
    let mut foreign = link.clone();
    foreign["group_id"] = json!("group-other");
    assert_eq!(w.run(&c, &[("raw", json!([foreign]))]), refused());
    // Signed by another member's key in the founder's name (that key does not fit the anchor).
    let mut stranger_key = link.clone();
    stranger_key["account_key_jwk"] = parsed(&case(&d, "build: the successor hands on (certificate route, the chain before it)")["accountKey"]);
    assert_ne!(stranger_key["account_key_jwk"], link["account_key_jwk"]);
    assert_eq!(w.run(&c, &[("raw", json!([stranger_key]))]), refused());
}

#[test]
fn a_fork_or_a_replay_never_rolls_the_owner_back() {
    let d = doc();
    let w = W { signs: Cell::new(0) };
    assert_eq!(w.run(&case(&d, "adopt: a fork is refused"), &[]), refused());
    assert_eq!(w.run(&case(&d, "adopt: a shorter chain is refused"), &[]), refused());
    // A→B→A: the old [A→B] again, and the old [B→A] alone.
    let c = case(&d, "adopt: A→B→A: the old link again cannot roll the owner back");
    assert_eq!(w.run(&c, &[]), refused());
    let held = parsed(&c["facts"]["meta"])["ownerHandover"].as_array().unwrap().clone();
    assert_eq!(w.run(&c, &[("raw", json!([held[1]]))]), refused());
    assert_eq!(w.run(&c, &[("raw", json!(held))]), refused());
}

#[test]
fn an_over_long_chain_is_refused() {
    let d = doc();
    let w = W { signs: Cell::new(0) };
    let c = case(&d, "adopt: a bound chain from the founder");
    let link = raw_of(&c)[0].clone();
    let long: Vec<Value> = (0..65).map(|_| link.clone()).collect();
    assert_eq!(w.run(&c, &[("raw", json!(long))]), refused());
    let junk: Vec<Value> = (0..100_000).map(|i| json!({ "v": 1, "group_id": i })).collect();
    let t = std::time::Instant::now();
    assert_eq!(w.run(&c, &[("raw", json!(junk))]), refused());
    assert!(t.elapsed().as_secs() < 10, "took {:?}", t.elapsed());
}

#[test]
fn a_build_refuses_before_anything_is_signed() {
    let d = doc();
    let w = W { signs: Cell::new(0) };
    for name in ["build: to myself", "build: to someone not in the list", "build: handed over already: no longer mine", "build: an old group I do not own", "build: another founder's bound group"] {
        assert_eq!(w.run(&case(&d, name), &[]), Value::Null, "{name}");
    }
    assert_eq!(w.signs.get(), 0, "a refused build never signs");
    // A successor slipped into the group through a forged roster entry still needs to stand in the list.
    let c = case(&d, "build: the founder hands a bound group on (anchor route)");
    assert_eq!(w.run(&c, &[("successorId", json!("not-a-member"))]), Value::Null);
    let built = w.run(&c, &[]);
    assert_eq!(built.as_array().map(Vec::len), Some(1));
    assert!(Jv::parse(&built.to_string()).is_some());
}
