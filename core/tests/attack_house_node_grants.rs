//! Attacks on the house grant for a node and the node's keys (4017a,
//! `core/src/cards/house/node_grants.rs`). A node's grant travels in the house
//! state through every member, and the server hands a node's Olm bundle and
//! MLS KeyPackages on: anyone on the way can flip a withdrawal back to
//! `active`, move a grant into another house or onto another node or key,
//! present a grant the house's founder never signed (another account's, or an
//! earlier founder's after a hand-over), date it ahead so it wins every
//! newest-wins comparison, replay an older grant over a newer one, flood a
//! sync with grants, sign a bundle with his own key, or swap the keys inside a
//! signed bundle. None of it may pass — and a flood is cut before any crypto.
//! The signed records are the web's own (the vector file's fixtures), the
//! chain checked by the core's account card (card 2).

use std::cell::Cell;
use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const S: &str = "space-4017-knoten";
const A: &str = "node-4017aaaa";
const B: &str = "node-4017bbbb";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-node-grants.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Fx {
    doc: Value,
    account: AppModel,
    model: AppModel,
    /// What `retired` answers (3510ce).
    retired: Cell<bool>,
    /// How many chain checks the last call asked.
    chains: Cell<usize>,
}

impl Fx {
    fn new() -> Fx {
        let mk = || AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
        Fx { doc: doc(), account: mk(), model: mk(), retired: Cell::new(false), chains: Cell::new(0) }
    }

    fn case(&self, name: &str) -> &Value {
        self.doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}"))
    }

    /// An argument a named case was called with.
    fn arg(&self, name: &str, k: &str) -> Value {
        serde_json::from_str(self.case(name)["args"][k].as_str().unwrap()).unwrap()
    }

    /// The answer of a named case, as a value.
    fn ret(&self, name: &str) -> Value {
        serde_json::from_str(self.case(name)["ret"].as_str().unwrap()).unwrap()
    }

    fn founder(&self) -> String {
        self.doc["people"]["F"]["id"].as_str().unwrap().to_string()
    }

    fn other(&self) -> String {
        self.doc["people"]["G"]["id"].as_str().unwrap().to_string()
    }

    fn now(&self) -> f64 {
        self.case("verify: a grant")["now"].as_f64().unwrap()
    }

    /// The founder's honest grant for node A (and for B).
    fn grant(&self) -> Value {
        self.arg("verify: a grant", "grant")
    }

    fn grant_b(&self) -> Value {
        self.arg("verify: another node", "grant")
    }

    fn ask(&self, op: &str, args: Value, now: f64) -> Value {
        self.chains.set(0);
        let mut answers = Map::new();
        for _ in 0..100 {
            let mut q = Map::new();
            q.insert("q".into(), json!(op));
            q.insert("clock".into(), json!(now.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            for (k, v) in args.as_object().unwrap() {
                q.insert(k.clone(), json!(text(v)));
            }
            let out = self.model.query(Card::House, json!({ "roles": q })).unwrap();
            let Some(need) = out.get("need").and_then(Value::as_array) else {
                return serde_json::from_str(out.as_str().unwrap()).unwrap();
            };
            for n in need {
                let a: Vec<Value> = n["args"].as_array().unwrap().clone();
                let v = match n["fn"].as_str().unwrap() {
                    "chain" => {
                        self.chains.set(self.chains.get() + 1);
                        let mut q: Map<String, Value> = ["sender", "identity", "account", "cert", "payload", "sig"].iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect();
                        q.insert("q".into(), json!("chain"));
                        q.insert("stored".into(), json!(true));
                        self.account.query(Card::Account, json!({ "cert": q })).unwrap()
                    }
                    "retired" => json!(self.retired.get()),
                    f => panic!("asked {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().into(), v);
            }
        }
        panic!("{op}: still asking");
    }

    fn verify(&self, grant: &Value, founder: &str, space: &str) -> bool {
        self.ask("verifyNodeGrant", json!({ "grant": grant, "expected": { "spaceId": space, "founderId": founder } }), self.now()) == json!(true)
    }

    fn incoming(&self, local: Value, incoming: Value) -> Vec<Value> {
        let out = self.ask("verifyIncomingNodeGrants", json!({ "args": { "spaceId": S, "founderId": self.founder(), "local": local, "incoming": incoming } }), self.now());
        out.as_array().unwrap().clone()
    }

    fn space(&self, grants: Value, founder: &str) -> Value {
        json!({ "id": S, "founderId": founder, "nodeGrants": grants })
    }
}

/// JSON text as the web writes it: a P-256 key's members in the order
/// `kty, crv, x, y` (serde_json sorts keys, and only the canonical spelling
/// of a node key verifies), every other object as serde_json orders it.
fn text(v: &Value) -> String {
    match v {
        Value::Object(m) => {
            let first = ["v", "space_id", "node_id", "founder_id", "issued_at", "active", "kty", "crv", "x", "y"];
            let mut keys: Vec<&String> = first.iter().filter_map(|k| m.get_key_value(*k).map(|(k, _)| k)).collect();
            keys.extend(m.keys().filter(|k| !first.contains(&k.as_str())));
            let parts: Vec<String> = keys.iter().map(|k| format!("{}:{}", Value::String((*k).clone()), text(&m[k.as_str()]))).collect();
            format!("{{{}}}", parts.join(","))
        }
        Value::Array(a) => format!("[{}]", a.iter().map(text).collect::<Vec<_>>().join(",")),
        other => other.to_string(),
    }
}

fn with(v: &Value, k: &str, x: Value) -> Value {
    let mut o = v.clone();
    o[k] = x;
    o
}

#[test]
fn a_flipped_moved_or_rekeyed_grant_never_holds() {
    let fx = Fx::new();
    let (g, f) = (fx.grant(), fx.founder());
    assert!(fx.verify(&g, &f, S), "the honest grant holds");
    let mut taken_back = fx.arg("verify: a withdrawal", "grant");
    assert!(fx.verify(&taken_back, &f, S), "the honest withdrawal holds");
    taken_back["active"] = json!(true);
    assert!(!fx.verify(&taken_back, &f, S), "a withdrawal flipped back to active");
    for (k, v) in [
        ("space_id", json!("space-4017-nebenan")),
        ("node_id", json!(B)),
        ("node_key_jwk", fx.doc["nodes"][B].clone()),
        ("issued_at", json!(g["issued_at"].as_f64().unwrap() + 1.0)),
        ("founder_id", json!(fx.other())),
        ("account_signature", fx.grant_b()["account_signature"].clone()),
    ] {
        assert!(!fx.verify(&with(&g, k, v.clone()), &f, S), "{k} changed");
    }
    assert!(!fx.verify(&with(&g, "space_id", json!("space-4017-nebenan")), &f, "space-4017-nebenan"), "replayed into another house");
}

#[test]
fn only_the_resolved_founder_counts_never_the_record_s_own_word() {
    let fx = Fx::new();
    let g = fx.grant();
    assert!(!fx.verify(&g, &fx.other(), S), "the founder's grant against another founder");
    // Another account signs a grant for the same node, honestly with its own key.
    let foreign = fx.arg("verify: an earlier founder's own grant", "grant");
    assert!(fx.verify(&foreign, &fx.other(), S), "its own chain holds …");
    assert!(!fx.verify(&foreign, &fx.founder(), S), "… but it is no grant of this house's founder");
    let taken = fx.incoming(json!([]), json!([foreign]));
    assert!(taken.is_empty(), "a sync cannot carry it in");
    // Stored, it never counts while another founder holds the house.
    let space = fx.space(json!([g, foreign]), &fx.founder());
    assert_eq!(fx.ask("activeNodeGrant", json!({ "space": space, "nodeId": A }), fx.now()), Value::Null, "the newest is the foreign one: none holds");
    let after = fx.space(json!([g]), &fx.other());
    assert_eq!(fx.ask("activeNodeGrant", json!({ "space": after, "nodeId": A }), fx.now()), Value::Null, "after a hand-over the earlier founder's grant counts no more");
}

#[test]
fn a_grant_dated_ahead_or_replayed_over_a_newer_one_is_refused() {
    let fx = Fx::new();
    let ahead = fx.arg("verify: six minutes ahead", "grant");
    assert!(!fx.verify(&ahead, &fx.founder(), S), "six minutes ahead");
    assert!(fx.incoming(json!([]), json!([ahead])).is_empty(), "not through a sync either");
    let newer = fx.arg("incoming: newer than the local one", "args")["incoming"][0].clone();
    let older = fx.grant();
    assert!(fx.incoming(json!([newer]), json!([older])).is_empty(), "an older grant replayed over the newer local one");
    assert!(fx.incoming(json!([older]), json!([older])).is_empty(), "the same grant again is nothing new");
}

#[test]
fn a_new_grant_signed_with_a_retired_account_key_is_refused() {
    let fx = Fx::new();
    let g = fx.grant();
    assert_eq!(fx.incoming(json!([]), json!([g])).len(), 1);
    fx.retired.set(true);
    assert!(fx.incoming(json!([]), json!([g])).is_empty(), "3510ce: a retired key's new grant");
    assert_eq!(fx.chains.get(), 0, "and it is not even checked");
}

#[test]
fn a_flood_of_grants_is_cut_before_any_crypto() {
    let fx = Fx::new();
    let g = fx.grant();
    // 10 000 copies under distinct well-formed node ids, every one a forgery.
    let flood: Vec<Value> = (0..10_000).map(|i| with(&with(&g, "node_id", json!(format!("node-flood{i:06}"))), "issued_at", json!(g["issued_at"].as_f64().unwrap() + f64::from(i)))).collect();
    let t = Instant::now();
    let taken = fx.incoming(json!([]), Value::Array(flood));
    assert!(taken.is_empty(), "none of them holds");
    assert!(fx.chains.get() <= 32, "at most 32 chains checked, not {}", fx.chains.get());
    assert!(t.elapsed() < Duration::from_secs(20), "the flood took {:?}", t.elapsed());
    // The merge and the duty keep the cap too.
    let many: Vec<Value> = (0..5_000).map(|i| with(&with(&g, "node_id", json!(format!("node-many{i:06}"))), "issued_at", json!(f64::from(i)))).collect();
    let combined = fx.ask("combineNodeGrants", json!({ "local": many, "accepted": [], "spaceId": S }), fx.now());
    assert_eq!(combined.as_array().unwrap().len(), 32, "the merge keeps 32");
    assert_eq!(combined[0]["issued_at"], json!(4999), "the newest first");
}

#[test]
fn over_long_ids_and_keys_are_refused() {
    let fx = Fx::new();
    let g = fx.grant();
    let long_node = format!("node-{}", "a".repeat(65));
    assert!(!fx.verify(&with(&g, "node_id", json!(long_node)), &fx.founder(), S), "a node id past 64");
    let mut key = g["node_key_jwk"].clone();
    key["x"] = json!("x".repeat(100_000));
    assert_eq!(fx.ask("publicNodeKey", json!({ "v": key }), fx.now()), Value::Null, "a coordinate past 64 units");
    assert!(!fx.verify(&with(&g, "node_key_jwk", key), &fx.founder(), S));
    let mut private = g["node_key_jwk"].clone();
    private["d"] = json!("secret");
    assert_eq!(fx.ask("publicNodeKey", json!({ "v": private }), fx.now()), Value::Null, "a private part");
}

#[test]
fn a_node_bundle_counts_only_under_the_granted_key() {
    let fx = Fx::new();
    let space = fx.arg("olm: signed by the granted key", "space");
    let bundle = fx.arg("olm: signed by the granted key", "bundle");
    assert_eq!(fx.ask("verifyNodeOlmBundle", json!({ "space": space, "bundle": bundle }), fx.now()), fx.ret("olm: signed by the granted key"));
    let own_key = fx.arg("olm: signed by another key", "bundle");
    assert_eq!(fx.ask("verifyNodeOlmBundle", json!({ "space": space, "bundle": own_key }), fx.now()), Value::Null, "a bundle signed by another key");
    let mut swapped = bundle.clone();
    swapped["olm"]["identityKey"] = json!("YXR0YWNrZXI");
    assert_eq!(fx.ask("verifyNodeOlmBundle", json!({ "space": space, "bundle": swapped }), fx.now()), Value::Null, "the identity key swapped under the signature");
    let mut moved = bundle.clone();
    moved["node_id"] = json!(B);
    let both = fx.space(json!([fx.grant(), fx.grant_b()]), &fx.founder());
    assert_eq!(fx.ask("verifyNodeOlmBundle", json!({ "space": both, "bundle": moved }), fx.now()), Value::Null, "moved onto another node");
    let withdrawn = fx.arg("olm: the grant withdrawn", "space");
    assert_eq!(fx.ask("verifyNodeOlmBundle", json!({ "space": withdrawn, "bundle": bundle }), fx.now()), Value::Null, "the grant withdrawn");
    // Another account's grant for the node, with the bundle signed by its key.
    let foreign = fx.space(json!([fx.arg("verify: an earlier founder's own grant", "grant")]), &fx.founder());
    assert_eq!(fx.ask("verifyNodeOlmBundle", json!({ "space": foreign, "bundle": bundle }), fx.now()), Value::Null, "a grant not of the current founder");
}

#[test]
fn node_key_packages_count_only_as_signed_and_a_long_list_stays_linear() {
    let fx = Fx::new();
    let space = fx.arg("mls: signed by the granted key", "space");
    let bundle = fx.arg("mls: signed by the granted key", "bundle");
    assert_eq!(fx.ask("verifyNodeMlsKeyPackages", json!({ "space": space, "bundle": bundle }), fx.now()), fx.ret("mls: signed by the granted key"));
    let mut more = bundle.clone();
    more["mls"]["keyPackages"].as_array_mut().unwrap().push(json!("a3AtZnJlbWQ"));
    assert_eq!(fx.ask("verifyNodeMlsKeyPackages", json!({ "space": space, "bundle": more }), fx.now()), Value::Null, "a package slipped in");
    let mut flood = bundle.clone();
    flood["mls"]["keyPackages"] = Value::Array((0..50_000).map(|i| json!(format!("kp{i}"))).collect());
    let t = Instant::now();
    assert_eq!(fx.ask("verifyNodeMlsKeyPackages", json!({ "space": space, "bundle": flood }), fx.now()), Value::Null, "50 000 unsigned packages");
    assert!(t.elapsed() < Duration::from_secs(20), "took {:?}", t.elapsed());
}

#[test]
fn a_house_line_counts_only_as_the_granted_key_signed_it_and_a_flood_is_cut() {
    // 5567: the server hands the node list on; its word on an address counts for nothing.
    let fx = Fx::new();
    let space = fx.arg("line: signed by the granted key", "space");
    let nodes = fx.arg("line: signed by the granted key", "nodes");
    let held = fx.ask("verifyNodeHouseLines", json!({ "space": space, "nodes": nodes }), fx.now());
    assert_eq!(held, fx.ret("line: signed by the granted key"));
    assert_eq!(held.as_array().map(Vec::len), Some(1), "the honest address holds");
    let row = nodes[0].clone();
    let none = |nodes: Value, why: &str| {
        assert_eq!(fx.ask("verifyNodeHouseLines", json!({ "space": space, "nodes": nodes }), fx.now()), json!([]), "{why}");
    };
    let mut swapped = row.clone();
    swapped["house_line"]["url"] = json!("wss://evil.example.org:8443");
    none(json!([swapped]), "the address swapped under the signature");
    let mut pathed = row.clone();
    pathed["house_line"]["url"] = json!(format!("{}/x", row["house_line"]["url"].as_str().unwrap()));
    none(json!([pathed]), "a path added under the signature");
    let mut moved = row.clone();
    moved["id"] = json!(B);
    let both = fx.space(json!([fx.grant(), fx.grant_b()]), &fx.founder());
    assert_eq!(fx.ask("verifyNodeHouseLines", json!({ "space": both, "nodes": [moved] }), fx.now()), json!([]), "moved onto another granted node");
    let withdrawn = fx.arg("line: the grant withdrawn", "space");
    assert_eq!(fx.ask("verifyNodeHouseLines", json!({ "space": withdrawn, "nodes": nodes }), fx.now()), json!([]), "the grant withdrawn");
    // A flood: only the first 32 rows are read, so an honest row behind them is not reached.
    let mut flood: Vec<Value> = (0..40).map(|i| json!({ "id": format!("node-flood{i:04}"), "house_line": row["house_line"].clone() })).collect();
    flood.push(row.clone());
    assert_eq!(fx.ask("verifyNodeHouseLines", json!({ "space": space, "nodes": flood }), fx.now()), json!([]), "rows past the cap are never checked");
}
