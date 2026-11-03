//! Card 6's house removal under attack (4011c): forged, replayed and foreign
//! removal notices against the receive path and the check, a flood against the
//! proof book's cap of 50, over-long input — through the JSON face, on the real
//! signed notices of the vector file (house-removal.json). Card 2's chain is
//! the core's own account card.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const BOOK: &str = "aregoland_space_removal_proofs";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-removal.json", env!("CARGO_MANIFEST_DIR"));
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
                    "retired" => json!(false),
                    "dateParse" => Value::Null,
                    f => panic!("unexpected need {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().to_string(), ans);
            }
        }
        panic!("still asking");
    }

    fn book(&self) -> Value {
        self.store.get_committed(&LocalKey::known(BOOK).unwrap()).unwrap().map(|b| serde_json::from_slice(&b).unwrap()).unwrap_or(Value::Null)
    }
}

/// The founder's real notice about M and the receive case it starts from.
fn notice(d: &Value) -> (Value, Value) {
    let c = case(d, "apply: about someone else: remembered");
    let msg = parsed(&c["args"]["message"]);
    (c, msg)
}

fn apply(w: &mut W, c: &Value, msg: Value, sender: Option<&str>) -> Value {
    let mut args = json!({ "message": msg, "expectedSpaceId": parsed(&c["args"]["expectedSpaceId"]), "myDeviceId": parsed(&c["args"]["myDeviceId"]) });
    if let Some(s) = sender {
        args["senderDeviceId"] = json!(s);
    }
    w.run("applyIncomingSpaceRemoval", args, true)
}

#[test]
fn the_genuine_notice_is_remembered() {
    let d = doc();
    let (c, msg) = notice(&d);
    let mut w = W::from(&c);
    let founder = d["people"]["F"]["id"].as_str().unwrap();
    assert_eq!(apply(&mut w, &c, msg, Some(founder)), json!("remembered"));
    assert!(w.book().as_object().is_some_and(|b| !b.is_empty()));
}

#[test]
fn a_forged_notice_is_ignored_and_never_reaches_the_book() {
    let d = doc();
    let (c, msg) = notice(&d);
    let founder = d["people"]["F"]["id"].as_str().unwrap();
    let stranger = d["people"]["X"]["id"].as_str().unwrap();
    for (field, value) in [
        ("removed_device_id", json!(stranger)),
        ("removed_at", json!(msg["removal"]["removed_at"].as_f64().unwrap() - 1.0)),
        ("remover_id", json!(stranger)),
        ("remover_account_key_jwk", msg["removal"]["remover_identity_public_key_jwk"].clone()),
        ("account_signature", json!("AAAA")),
    ] {
        let mut w = W::from(&c);
        let mut m = msg.clone();
        m["removal"][field] = value;
        assert_eq!(apply(&mut w, &c, m, Some(founder)), json!("ignored"), "{field}");
        assert_eq!(w.book(), Value::Null, "{field}: nothing in the book");
    }
}

#[test]
fn a_replayed_or_foreign_notice_is_ignored() {
    let d = doc();
    let (c, msg) = notice(&d);
    let founder = d["people"]["F"]["id"].as_str().unwrap();
    let stranger = d["people"]["X"]["id"].as_str().unwrap();
    // Relayed by a stranger.
    let mut w = W::from(&c);
    assert_eq!(apply(&mut w, &c, msg.clone(), Some(stranger)), json!("ignored"));
    // Replayed into another house's envelope.
    let mut w = W::from(&c);
    let mut other = msg.clone();
    other["space_id"] = json!("space-other");
    assert_eq!(apply(&mut w, &c, other, Some(founder)), json!("ignored"));
    // A notice by a member whose role does not carry the right, although signed and granted.
    let gast = case(&d, "apply: a remover without the right here");
    let mut w = W::from(&gast);
    let m = parsed(&gast["args"]["message"]);
    assert_eq!(apply(&mut w, &gast, m, gast["args"]["senderDeviceId"].as_str().map(|s| serde_json::from_str::<String>(s).unwrap()).as_deref()), json!("ignored"));
    // An older notice never replaces a newer one in the book.
    let mut w = W::from(&c);
    assert_eq!(apply(&mut w, &c, msg.clone(), Some(founder)), json!("remembered"));
    let before = w.book();
    let mut older = msg["removal"].clone();
    older["removed_at"] = json!(1);
    w.run("rememberSpaceRemoval", json!({ "removal": older }), true);
    assert_eq!(w.book(), before);
}

#[test]
fn a_flood_stays_at_the_cap_of_fifty_newest_first() {
    let d = doc();
    let (c, msg) = notice(&d);
    let mut w = W::from(&c);
    let base = msg["removal"].clone();
    let t = std::time::Instant::now();
    for i in 0..500 {
        let mut r = base.clone();
        r["removed_device_id"] = json!(format!("flood-{i:03}"));
        r["removed_at"] = json!(1_000_000 + i);
        w.run("rememberSpaceRemoval", json!({ "removal": r }), true);
    }
    let book = w.book();
    let per = book.as_object().unwrap().values().next().unwrap().as_object().unwrap();
    assert_eq!(per.len(), 50);
    assert!(per.contains_key("flood-499") && !per.contains_key("flood-449"), "the newest 50 stay");
    assert!(t.elapsed().as_secs() < 30, "took {:?}", t.elapsed());
}

#[test]
fn over_long_input_is_bounded() {
    let d = doc();
    let (c, msg) = notice(&d);
    let founder = d["people"]["F"]["id"].as_str().unwrap();
    let mut w = W::from(&c);
    let mut m = msg.clone();
    m["removal"]["removed_device_id"] = json!("x".repeat(1 << 20));
    assert_eq!(apply(&mut w, &c, m, Some(founder)), json!("ignored"));
    let roster: Vec<Value> = (0..50_000).map(|i| json!({ "deviceId": format!("m-{i}"), "roles": ["member"] })).collect();
    let t = std::time::Instant::now();
    let right = w.run("removerHoldsRightLocally", json!({ "removal": { "remover_id": "m-49999" }, "local": { "founderId": founder, "members": roster } }), false);
    assert_eq!(right, json!(false));
    assert!(t.elapsed().as_secs() < 10, "took {:?}", t.elapsed());
}
