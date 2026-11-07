//! Attacks on the house's FSK (4016g, `core/src/cards/house/space_fsk.rs`).
//! The grant is the founder's signed word about which ages a house admits,
//! and the own-FSK rule decides which found houses a child's device keeps.
//! A grant with its levels widened, written out of order, moved to another
//! house or founder, stamped ahead, an old grant replayed over a newer one,
//! a level list of a hundred thousand members, a flood of houses and members
//! — none of it may admit a younger device, put an older grant back or take
//! long; and a child that came into an older house through its guardian
//! stays in it. The genuine grants are the vector file's.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: f64 = 1_792_584_000_000.0;

fn model(store: Arc<MemoryStore>) -> AppModel {
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| NOW as i64) })
}

struct Fx {
    doc: Value,
    store: Arc<MemoryStore>,
    m: AppModel,
    account: AppModel,
}

impl Fx {
    fn new() -> Fx {
        let p = format!("{}/../native/shared/generated/vectors/house-fsk.json", env!("CARGO_MANIFEST_DIR"));
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
        let store = Arc::new(MemoryStore::default());
        Fx { doc, m: model(store.clone()), store, account: model(Arc::new(MemoryStore::default())) }
    }

    /// A grant the web issued, by its case name.
    fn grant(&self, name: &str) -> Value {
        let c = self.doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap();
        serde_json::from_str(c["ret"].as_str().unwrap()).unwrap()
    }

    fn ask(&self, op: &str, args: Value) -> Result<Value, String> {
        let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        let mut answers = Map::new();
        for _ in 0..50 {
            let mut q = base.clone();
            q.insert("clock".into(), json!(NOW.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            q.insert("q".into(), json!(op));
            let out = self.m.query(Card::House, json!({ "roles": q })).map_err(|e| format!("{e:?}"))?;
            let Some(need) = out.get("need").and_then(Value::as_array) else {
                return Ok(out.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null));
            };
            for n in need.clone() {
                let a = n["args"].as_array().unwrap();
                let v = match n["fn"].as_str().unwrap() {
                    "chain" => {
                        let mut q: Map<String, Value> = ["sender", "identity", "account", "cert", "payload", "sig"].iter().zip(a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect();
                        q.insert("q".into(), json!("chain"));
                        q.insert("stored".into(), json!(true));
                        self.account.query(Card::Account, json!({ "cert": q })).unwrap()
                    }
                    "retired" => json!(false),
                    "accountDevices" => json!([]),
                    "hausDevice" => json!(null),
                    f => panic!("asked {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().into(), v);
            }
        }
        panic!("{op}: still asking");
    }

    fn verify(&self, g: &Value) -> bool {
        let founder = self.grant("grant: the founder")["founder_id"].clone();
        self.ask("verifySpaceFskGrant", json!({ "grant": g, "expected": { "spaceId": "space-4016-fsk", "founderId": founder, "now": NOW } })).unwrap() == json!(true)
    }
}

#[test]
fn a_grant_with_its_levels_widened_or_reordered_never_holds() {
    let f = Fx::new();
    let g = f.grant("grant: the founder");
    assert!(f.verify(&g), "the genuine grant must hold");
    for levels in [json!([0, 6, 12, 16, 18]), json!([6, 12, 16, 18]), json!([18, 16, 12]), json!([12, 16, 18, 18]), json!(12), json!(null)] {
        let mut forged = g.clone();
        forged["levels"] = levels.clone();
        assert!(!f.verify(&forged), "levels {levels} held");
    }
    // The same signed set in another spelling is the same grant — it widens nothing:
    // every reader takes the set through `canonicalFskLevels`.
    let mut spelled = g.clone();
    spelled["levels"] = json!([12, "16", 18]);
    assert!(f.verify(&spelled));
    assert_eq!(f.ask("canonicalFskLevels", json!({ "value": [12, "16", 18] })).unwrap(), json!([12, 16, 18]));
}

#[test]
fn a_grant_moved_to_another_house_or_founder_or_stamped_ahead_never_holds() {
    let f = Fx::new();
    let g = f.grant("grant: the founder");
    let mut moved = g.clone();
    moved["space_id"] = json!("space-elsewhere");
    assert!(!f.verify(&moved));
    let mut other = g.clone();
    other["founder_id"] = json!("m0000000000000000000mmmm");
    assert!(!f.verify(&other));
    let mut ahead = g.clone();
    ahead["issued_at"] = json!(NOW + 10.0 * 60_000.0);
    assert!(!f.verify(&ahead));
    let mut sig = g.clone();
    let s = sig["account_signature"].as_str().unwrap().to_string();
    sig["account_signature"] = json!(format!("{}A", &s[..s.len() - 1]));
    assert!(!f.verify(&sig) || s.ends_with('A'));
    assert!(!f.verify(&f.grant("grant: for another house")));
}

#[test]
fn an_old_grant_replayed_never_takes_the_place_of_a_newer_one() {
    let f = Fx::new();
    let (old, new) = (f.grant("grant: the founder"), f.grant("grant: a newer one"));
    let founder = old["founder_id"].clone();
    let out = f.ask("resolveIncomingSpaceFskGrant", json!({ "args": { "spaceId": "space-4016-fsk", "founderId": founder, "now": NOW, "localGrant": new, "incomingGrant": old } })).unwrap();
    assert_eq!(out["via"], "local");
    assert_eq!(out["fskGrant"]["issued_at"], new["issued_at"]);
    // A newer forged one is kept out too.
    let mut wider = new.clone();
    wider["levels"] = json!([0, 6, 12, 16, 18]);
    wider["issued_at"] = json!(NOW);
    let out = f.ask("resolveIncomingSpaceFskGrant", json!({ "args": { "spaceId": "space-4016-fsk", "founderId": founder, "now": NOW, "localGrant": new, "incomingGrant": wider } })).unwrap();
    assert_eq!(out["fskGrant"]["levels"], json!([16, 18]), "{out}");
}

#[test]
fn an_over_long_level_list_is_refused_at_once() {
    let f = Fx::new();
    let t = Instant::now();
    let huge: Vec<Value> = (0..100_000).map(|i| json!([0, 6, 12, 16, 18][i % 5])).collect();
    assert_eq!(f.ask("canonicalFskLevels", json!({ "value": huge })).unwrap(), Value::Null);
    let mut g = f.grant("grant: the founder");
    g["levels"] = Value::Array(huge);
    assert!(!f.verify(&g));
    assert!(t.elapsed() < Duration::from_secs(30), "{:?}", t.elapsed());
}

#[test]
fn a_child_keeps_the_older_house_it_is_in_and_loses_only_found_ones() {
    let f = Fx::new();
    let child = json!("c0000000000000000000cccc");
    let mut houses = Vec::new();
    for i in 0..2_000 {
        let members: Vec<Value> = (0..50).map(|j| json!({ "deviceId": format!("p-{i}-{j}") })).collect();
        houses.push(json!({ "id": format!("found-{i}"), "founderId": "x", "visibility": "public", "fsk": 18, "members": members }));
    }
    houses.push(json!({ "id": "with-guardian", "founderId": "g", "visibility": "public", "fsk": 18, "members": [{ "deviceId": "g" }, { "deviceId": child }] }));
    houses.push(json!({ "id": "private-18", "founderId": "x", "visibility": "private", "fsk": 18, "members": [{ "deviceId": "x" }] }));
    houses.push(json!({ "id": "open-6", "founderId": "x", "visibility": "public", "fskLevels": [0, 6, 12, 16, 18], "members": [{ "deviceId": "x" }] }));
    f.store.put(&LocalKey::known("aregoland_spaces").unwrap(), Value::Array(houses).to_string().as_bytes()).unwrap();
    let t = Instant::now();
    let gone = f.ask("spacesAboveOwnFsk", json!({ "myDeviceId": child, "ownLevel": 6 })).unwrap();
    let ids = ["with-guardian", "private-18", "open-6"];
    let gone: Vec<String> = gone.as_array().unwrap().iter().map(|v| { let i = v.as_u64().unwrap() as usize; if i < 2_000 { format!("found-{i}") } else { ids[i - 2_000].to_string() } }).collect();
    let gone: Vec<&str> = gone.iter().map(String::as_str).collect();
    assert_eq!(gone.len(), 2_000);
    assert!(!gone.contains(&"with-guardian") && !gone.contains(&"private-18") && !gone.contains(&"open-6"));
    assert!(t.elapsed() < Duration::from_secs(120), "{:?}", t.elapsed());
    // Without a known level nothing goes.
    assert_eq!(f.ask("spacesAboveOwnFsk", json!({ "myDeviceId": child, "ownLevel": null })).unwrap(), json!([]));
}
