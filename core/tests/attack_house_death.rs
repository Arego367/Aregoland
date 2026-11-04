//! Card 6's house death under attack (4011e): forged, replayed and foreign
//! death notices against the check, a stranger and a member trying to close a
//! house, attempts to bring a dead house back through the book (a second
//! death, a damaged row, an unreadable book), a flood of recipients and of
//! houses, over-long input — through the JSON face, on the real signed deaths
//! of the vector file (house-death.json). Card 2's chain is the core's own
//! account card.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const BOOK: &str = "aregoland_space_deaths";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-death.json", env!("CARGO_MANIFEST_DIR"));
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
    fn new(book: Option<&str>) -> W {
        let now = 1_792_584_000_000;
        let store = Arc::new(MemoryStore::default());
        if let Some(b) = book {
            store.put(&LocalKey::known(BOOK).unwrap(), b.as_bytes()).unwrap();
        }
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now) });
        let account = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
        W { store, m, account, now }
    }

    /// One op; a writer's answer is its `ret`.
    fn run(&mut self, op: &str, args: Value, write: bool) -> Value {
        let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        let mut answers = Map::new();
        for _ in 0..20 {
            let mut q = base.clone();
            q.insert(if write { "op" } else { "q" }.into(), json!(op));
            q.insert("clock".into(), json!(self.now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let done = if write { self.m.act(Card::House, json!({ "roles": q })) } else { self.m.query(Card::House, json!({ "roles": q })) }.expect("the core answers");
            let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
                let v = done.as_str().map(|s| serde_json::from_str::<Value>(s).unwrap()).unwrap_or(Value::Null);
                return if write { v["ret"].clone() } else { v };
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
                    "hausDeviceId" => Value::Null,
                    f => panic!("unexpected need {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().to_string(), ans);
            }
        }
        panic!("still asking");
    }

    fn book(&self) -> Option<String> {
        self.store.get(&LocalKey::known(BOOK).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }

    fn dead(&mut self, space: &str) -> bool {
        self.run("isSpaceDead", json!({ "spaceId": space }), false) == json!(true)
    }
}

/// The founder's real death and the house and founder it is for.
fn death(d: &Value) -> (Value, String, String) {
    let c = case(d, "verify: the founder's");
    let death = parsed(&c["args"]["death"]);
    let space = death["space_id"].as_str().unwrap().to_string();
    let founder = death["founder_id"].as_str().unwrap().to_string();
    (death, space, founder)
}

fn verify(w: &mut W, death: &Value, space: &str, founder: &str) -> bool {
    w.run("verifySpaceDeath", json!({ "death": death, "expected": { "spaceId": space, "founderId": founder } }), false) == json!(true)
}

#[test]
fn the_genuine_death_is_accepted() {
    let d = doc();
    let (death, space, founder) = death(&d);
    let mut w = W::new(None);
    assert!(verify(&mut w, &death, &space, &founder));
}

#[test]
fn a_forged_death_is_refused() {
    let d = doc();
    let (death, space, founder) = death(&d);
    let other = parsed(&case(&d, "verify: a member, its own id expected")["args"]["death"]);
    for (field, value) in [
        ("space_id", json!("space-other")),
        ("died_at", json!(death["died_at"].as_f64().unwrap() + 1.0)),
        ("founder_account_key_jwk", other["founder_account_key_jwk"].clone()),
        ("founder_identity_public_key_jwk", other["founder_identity_public_key_jwk"].clone()),
        ("founder_account_key_cert", other["founder_account_key_cert"].clone()),
        ("account_signature", other["account_signature"].clone()),
        ("v", json!(2)),
    ] {
        let mut w = W::new(None);
        let mut f = death.clone();
        f[field] = value;
        assert!(!verify(&mut w, &f, &space, &founder), "{field}");
    }
}

#[test]
fn a_replayed_or_foreign_death_is_refused() {
    let d = doc();
    let (death, space, founder) = death(&d);
    // Replayed into another house.
    let mut w = W::new(None);
    assert!(!verify(&mut w, &death, "space-other", &founder));
    // A member's own genuine signature on its own claim to be founder.
    let mine = parsed(&case(&d, "verify: a member as founder of its own")["args"]["death"]);
    assert!(!verify(&mut w, &mine, &space, &founder));
    // The founder this device knows is another one (handed over).
    assert!(!verify(&mut w, &death, &space, &mine["founder_id"].as_str().unwrap().to_string()));
    // A house this device does not know: no founder to check against.
    assert_eq!(w.run("verifySpaceDeath", json!({ "death": death, "expected": { "spaceId": space } }), false), json!(false));
}

#[test]
fn a_dead_house_never_comes_back() {
    let d = doc();
    let (death, space, _) = death(&d);
    let mut w = W::new(None);
    assert_eq!(w.run("recordSpaceDeath", json!({ "death": death }), true), json!(true));
    let first = w.book();
    // A second genuine-looking death replaces nothing.
    let mut later = death.clone();
    later["died_at"] = json!(1);
    assert_eq!(w.run("recordSpaceDeath", json!({ "death": later }), true), json!(false));
    assert_eq!(w.book(), first);
    // Flags and the outbox never drop the death.
    for (op, args) in [
        ("clearDeathPending", json!({ "spaceId": space, "recipients": ["x"] })),
        ("clearPurgePending", json!({ "spaceId": space })),
        ("hideClosingSpace", json!({ "spaceId": space })),
    ] {
        w.run(op, args, true);
        assert!(w.dead(&space), "{op}");
    }
    // A damaged row stays dead and is written back as it was.
    let mut w = W::new(Some(r#"{"space-a":{"death":{"v":1,"space_id":"space-a"}}}"#));
    assert!(w.dead("space-a"));
    w.run("recordSpaceDeath", json!({ "death": { "v": 1, "space_id": "space-b", "founder_id": "f", "died_at": 1, "account_signature": "s" } }), true);
    assert!(w.dead("space-a") && w.book().unwrap().contains(r#""space-a":{"death":{"v":1,"space_id":"space-a"}}"#));
    // An unreadable book: every house it names is dead, and the text is kept.
    let mut w = W::new(Some(r#"{"space-c": {"death": brok"#));
    assert!(w.dead("space-c") && !w.dead("space-d"));
    w.run("recordSpaceDeath", json!({ "death": { "v": 1, "space_id": "space-d", "founder_id": "f", "died_at": 1, "account_signature": "s" } }), true);
    assert!(w.dead("space-c") && w.dead("space-d"));
}

#[test]
fn floods_and_over_long_input_are_bounded() {
    let d = doc();
    let (death, space, founder) = death(&d);
    let mut w = W::new(None);
    w.run("recordSpaceDeath", json!({ "death": death }), true);
    // 20 000 recipients, the same one 20 000 times, then all acknowledged.
    let many: Vec<Value> = (0..20_000).map(|i| json!(format!("m-{i}"))).collect();
    let t = std::time::Instant::now();
    w.run("setDeathPending", json!({ "spaceId": space, "recipients": many }), true);
    w.run("setDeathPending", json!({ "spaceId": space, "recipients": vec![json!("m-0"); 20_000] }), true);
    assert_eq!(w.run("getDeathPending", json!({ "spaceId": space }), false).as_array().unwrap().len(), 20_000);
    w.run("clearDeathPending", json!({ "spaceId": space, "recipients": many }), true);
    assert_eq!(w.run("hasPendingSpaceDeaths", json!({}), false), json!(false));
    assert!(t.elapsed().as_secs() < 60, "the outbox took {:?}", t.elapsed());
    // 2 000 dead houses: a question about one stays quick.
    let mut book = serde_json::Map::new();
    for i in 0..2_000 {
        let mut x = death.clone();
        x["space_id"] = json!(format!("space-{i}"));
        book.insert(format!("space-{i}"), json!({ "death": x }));
    }
    let mut w = W::new(Some(&Value::Object(book).to_string()));
    let t = std::time::Instant::now();
    assert!(w.dead("space-1999") && !w.dead("space-2000"));
    assert!(t.elapsed().as_secs() < 30, "took {:?}", t.elapsed());
    // A megabyte house id and founder.
    let mut big = death.clone();
    big["space_id"] = json!("x".repeat(1 << 20));
    let mut w = W::new(None);
    assert!(!verify(&mut w, &big, &space, &founder));
    assert!(!w.dead(&"x".repeat(1 << 20)));
}

#[test]
fn the_other_device_never_sends_a_death_that_fails_the_check() {
    // The founder's other device signs with the parts of two places; a persona
    // whose device key is not the founder device's must give no death at all.
    let d = doc();
    let c = case(&d, "create: on the founder's other device");
    let stranger = parsed(&case(&d, "verify: a member, its own id expected")["args"]["death"]);
    for forged in [false, true] {
        let mut sibling = parsed(&c["device"]["sibling"]);
        if forged {
            sibling["identityPublicKeyJwk"] = stranger["founder_identity_public_key_jwk"].clone();
        }
        let w = W::new(None);
        let args: Map<String, Value> = c["args"].as_object().unwrap().clone();
        let mut answers = Map::new();
        let out = loop {
            let mut q = args.clone();
            q.insert("q".into(), json!("createSpaceDeath"));
            q.insert("clock".into(), json!(w.now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let done = w.m.query(Card::House, json!({ "roles": q })).unwrap();
            let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else { break done };
            for n in need.as_array().unwrap() {
                let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                let ans = match n["fn"].as_str().unwrap() {
                    "signer" => c["device"]["signer"].clone(),
                    "sibling" => json!(sibling.to_string()),
                    "cert" => c["device"]["cert"].clone(),
                    "sign" => {
                        let canonical = parsed(&a[0]);
                        c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap()[1].clone()
                    }
                    "chain" => {
                        let mut q: Map<String, Value> = ["sender", "identity", "account", "cert", "payload", "sig"].iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect();
                        q.insert("q".into(), json!("chain"));
                        q.insert("stored".into(), json!(true));
                        w.account.query(Card::Account, json!({ "cert": q })).unwrap()
                    }
                    f => panic!("unexpected need {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().to_string(), ans);
            }
        };
        let death = parsed(&out);
        assert_eq!(death.is_object(), !forged, "forged persona: {forged}");
    }
}
