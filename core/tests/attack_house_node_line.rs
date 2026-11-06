//! Attacks on the node's line, its channel keys and joins through it (4017d,
//! `core/src/cards/house/node_line.rs`). The server stamps a node's frame and
//! hands on the node list and a join answer; a node may be withdrawn, removed
//! or another account's. Nobody on the way may slip in a frame of another
//! form, a message naming another house, a channel key for this device or for
//! someone outside the house, a key from a node without a holding grant, a
//! join grant of another account or node, or flood a list — and long input is
//! handled in bounded time. The signed grants are the web's own (the vector
//! file's fixtures), the chain checked by the core's account card (card 2).

use std::cell::Cell;
use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const S: &str = "space-4017-linie";
const A: &str = "node-4017linea";
const B: &str = "node-4017lineb";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-node-line.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// JSON text with a P-256 key's members in the web's order (`kty, crv, x, y`)
/// and a grant's in its own; serde_json would sort them, and only the
/// canonical key spelling verifies.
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

struct Fx {
    doc: Value,
    account: AppModel,
    model: AppModel,
    chains: Cell<usize>,
    rounds: Cell<usize>,
}

impl Fx {
    fn new() -> Fx {
        let mk = || AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
        Fx { doc: doc(), account: mk(), model: mk(), chains: Cell::new(0), rounds: Cell::new(0) }
    }

    fn case(&self, name: &str) -> &Value {
        self.doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}"))
    }

    fn arg(&self, name: &str, k: &str) -> Value {
        serde_json::from_str(self.case(name)["args"][k].as_str().unwrap()).unwrap()
    }

    fn founder(&self) -> String {
        self.doc["people"]["F"]["id"].as_str().unwrap().to_string()
    }

    fn other(&self) -> String {
        self.doc["people"]["G"]["id"].as_str().unwrap().to_string()
    }

    fn member(&self) -> String {
        self.doc["people"]["M"]["id"].as_str().unwrap().to_string()
    }

    /// The founder's honest grants for node A and node B; another account's for A.
    fn grants(&self) -> (Value, Value, Value) {
        let two = self.arg("readers: two nodes", "space")["nodeGrants"].clone();
        let other = self.arg("readers: an earlier founder's grant", "space")["nodeGrants"][0].clone();
        (two[0].clone(), two[1].clone(), other)
    }

    fn ask(&self, op: &str, args: Value) -> Value {
        self.chains.set(0);
        self.rounds.set(0);
        let now = self.doc["cases"][0]["now"].as_f64().unwrap();
        let mut answers = Map::new();
        for _ in 0..100 {
            self.rounds.set(self.rounds.get() + 1);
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
                    "retired" => json!(false),
                    f => panic!("asked {f}"),
                };
                answers.insert(n["key"].as_str().unwrap().into(), v);
            }
        }
        panic!("{op}: still asking");
    }

    fn house(&self, grants: Value) -> Value {
        json!({ "id": S, "founderId": self.founder(), "nodeGrants": grants, "members": [{ "deviceId": self.founder() }, { "deviceId": self.member() }] })
    }
}

#[test]
fn a_frame_of_another_form_is_never_opened() {
    let fx = Fx::new();
    let head = |f: Value| fx.ask("nodeFrameHead", json!({ "frame": f }));
    let ok = json!({ "space_id": S, "node_id": A, "olm_message": { "type": 0, "body": "b" } });
    assert_ne!(head(ok.clone()), Value::Null);
    for bad in [
        json!({ "space_id": S, "node_id": A, "olm_message": { "type": 3, "body": "b" } }),
        json!({ "space_id": S, "node_id": A, "olm_message": { "type": -0.0, "body": "b" } }),
        json!({ "space_id": S, "node_id": A, "olm_message": { "type": 0.5, "body": "b" } }),
        json!({ "space_id": S, "node_id": A, "olm_message": { "type": 0, "body": ["b"] } }),
        json!({ "space_id": [S], "node_id": A, "olm_message": { "type": 0, "body": "b" } }),
        json!({ "space_id": S, "node_id": { "id": A }, "olm_message": { "type": 0, "body": "b" } }),
        json!("frame"),
    ] {
        let got = head(bad.clone());
        // -0 is 0 in JavaScript (`-0 !== 0` is false): it passes there too.
        if bad["olm_message"]["type"] == json!(-0.0) {
            assert_ne!(got, Value::Null);
        } else {
            assert_eq!(got, Value::Null, "{bad}");
        }
    }
    // Extra members of the frame never reach the head.
    let got = head(json!({ "space_id": S, "node_id": A, "founder": true, "olm_message": { "type": 1, "body": "b", "admin": 1 } }));
    assert!(got.get("founder").is_none() && got.get("admin").is_none(), "{got}");
    let big = "x".repeat(2_000_000);
    let t = Instant::now();
    assert_eq!(head(json!({ "space_id": S, "node_id": A, "olm_message": { "type": 1, "body": big } }))["body"].as_str().unwrap().len(), 2_000_000);
    assert!(t.elapsed() < Duration::from_secs(20));
}

#[test]
fn a_message_counts_only_for_its_own_house() {
    let fx = Fx::new();
    let names = |inner: Value| fx.ask("nodeMessageNamesHouse", json!({ "inner": inner, "spaceId": S }));
    assert_eq!(names(json!({ "kind": "room_tasks", "spaceId": S })), json!(true));
    assert_eq!(names(json!({ "kind": "room_tasks", "spaceId": "space-other" })), json!(false), "another house's message over this house's node");
    assert_eq!(names(json!({ "kind": "room_tasks", "spaceId": [S] })), json!(false));
    let state = |st: Value| fx.ask("houseSyncStateFor", json!({ "msg": { "kind": "house_sync", "state": st }, "spaceId": S }));
    assert_eq!(state(json!({ "space_id": "space-other", "founderId": "x" })), Value::Null, "a house sync naming another house");
}

#[test]
fn only_a_holding_grant_of_the_current_founder_reads_the_house() {
    let fx = Fx::new();
    let (ga, gb, gother) = fx.grants();
    let readers = |space: Value| fx.ask("houseNodeReaders", json!({ "space": space }));
    assert_eq!(readers(fx.house(json!([ga, gb]))), json!([A, B]));
    assert_eq!(readers(fx.house(json!([gother]))), json!([]), "another account's grant");
    let mut flipped = ga.clone();
    flipped["founder_id"] = json!(fx.other());
    assert_eq!(readers(fx.house(json!([flipped]))), json!([]), "a grant naming another founder");
    // A flood of stored grants stays capped and linear.
    let many: Vec<Value> = (0..20_000).map(|i| { let mut g = ga.clone(); g["node_id"] = json!(format!("node-flood{i:06}")); g["issued_at"] = json!(i); g }).collect();
    let t = Instant::now();
    assert_eq!(readers(fx.house(Value::Array(many))).as_array().unwrap().len(), 32);
    assert!(t.elapsed() < Duration::from_secs(20), "took {:?}", t.elapsed());
}

#[test]
fn a_node_s_channel_key_is_taken_only_for_a_device_of_the_house() {
    let fx = Fx::new();
    let (ga, gb, gother) = fx.grants();
    let key = "B".repeat(43) + "=";
    let take = |msg: Value, node: &str, me: &str, space: Value| fx.ask("nodeSenderKeyTaken", json!({ "msg": msg, "ctx": { "spaceId": S, "nodeId": node, "myDeviceId": me }, "space": space }));
    let msg = |author: &str| json!({ "channelId": "ch", "authorId": author, "keyBase64": key });
    let house = fx.house(json!([ga, gb]));
    assert_ne!(take(msg(&fx.member()), A, "dev-me", house.clone()), Value::Null);
    // This device is a member of the house: only the own-key rule refuses it.
    assert_eq!(take(msg(&fx.member()), A, &fx.member(), house.clone()), Value::Null, "a key in this device's own name");
    assert_eq!(take(msg("dev-stranger"), A, "dev-me", house.clone()), Value::Null, "an author outside the house");
    assert_eq!(take(msg(&fx.member()), "node-4017linec", "dev-me", house.clone()), Value::Null, "a node without a grant");
    assert_eq!(take(msg(&fx.member()), A, "dev-me", fx.house(json!([gother]))), Value::Null, "another account's grant");
    let mut bad = msg(&fx.member());
    bad["keyBase64"] = json!(format!("{key}{key}"));
    assert_eq!(take(bad, A, "dev-me", house.clone()), Value::Null, "an over-long key");
    let mut long = msg(&fx.member());
    long["channelId"] = json!("c".repeat(1_000_000));
    assert_eq!(take(long, A, "dev-me", house), Value::Null, "a megabyte channel id");
    // 100 000 members, the author last: found, in bounded time.
    let mut members: Vec<Value> = (0..100_000).map(|i| json!({ "deviceId": format!("dev-{i}") })).collect();
    members.push(json!({ "deviceId": "dev-x", "memberDevices": { "devices": [{ "deviceId": "dev-last" }] } }));
    let big = json!({ "id": S, "founderId": fx.founder(), "nodeGrants": [ga], "members": members });
    let t = Instant::now();
    assert_ne!(take(msg("dev-last"), A, "dev-me", big), Value::Null);
    assert!(t.elapsed() < Duration::from_secs(20), "took {:?}", t.elapsed());
}

#[test]
fn a_join_answer_brings_only_the_founder_s_grant_for_that_node() {
    let fx = Fx::new();
    let (ga, gb, gother) = fx.grants();
    let answer = |node: &str, grant: &Value, founder: &str| fx.ask("nodeGrantsForJoinAnswer", json!({ "answer": { "space_id": S, "action": "approve", "node_id": node, "node_grant": grant }, "ownMark": { "gruender_id": founder } }));
    assert_eq!(answer(A, &ga, &fx.founder()).as_array().unwrap().len(), 1);
    assert_eq!(answer(A, &gother, &fx.founder()), json!([]), "another account's grant for the node");
    assert_eq!(answer(A, &gb, &fx.founder()), json!([]), "the grant of another node");
    let mut forged = ga.clone();
    forged["node_key_jwk"] = gb["node_key_jwk"].clone();
    assert_eq!(answer(A, &forged, &fx.founder()), json!([]), "the node key swapped");
    assert_eq!(answer(A, &ga, &fx.other()), json!([]), "a founder this device did not ask");
}

#[test]
fn a_request_is_sealed_only_for_nodes_whose_grant_holds_and_a_flood_stays_bounded() {
    let fx = Fx::new();
    let (ga, gb, gother) = fx.grants();
    let row = |id: &str, g: &Value| json!({ "id": id, "status": "active", "kind": "main", "grant": g });
    let targets = |nodes: Vec<Value>| fx.ask("nodeJoinSealTargets", json!({ "args": { "spaceId": S, "founderId": fx.founder() }, "nodes": nodes }));
    let got = targets(vec![row(A, &gother), row(B, &ga), row(A, &ga), row(B, &gb)]);
    assert_eq!(got.as_array().unwrap().iter().map(|t| t["node_id"].clone()).collect::<Vec<_>>(), vec![json!(A), json!(B)], "{got}");
    assert_eq!(got[0]["node_key_jwk"], ga["node_key_jwk"], "the key of the grant, not of the row");
    // 2 000 rows of forged grants: refused, in a fixed number of rounds.
    let mut flood: Vec<Value> = (0..2_000).map(|i| { let mut g = ga.clone(); g["issued_at"] = json!(i); row(A, &g) }).collect();
    flood.push(row(A, &ga));
    let t = Instant::now();
    let got = targets(flood);
    assert_eq!(got.as_array().unwrap().len(), 1);
    assert!(fx.rounds.get() <= 4, "{} rounds", fx.rounds.get());
    assert!(t.elapsed() < Duration::from_secs(60), "took {:?}", t.elapsed());
}

#[test]
fn the_node_s_request_list_is_cut_to_its_bounds() {
    let fx = Fx::new();
    let rows = |reqs: Value| fx.ask("nodeJoinRequestRows", json!({ "msg": { "requests": reqs }, "ctx": { "spaceId": S, "nodeId": A }, "nowIso": "2026-10-21T12:00:00.000Z" }));
    let many: Vec<Value> = (0..10_000).map(|i| json!({ "user_id": format!("u{i}"), "user_name": "n".repeat(1_000), "al_id": "A".repeat(65), "founder": true })).collect();
    let t = Instant::now();
    let got = rows(Value::Array(many));
    assert!(t.elapsed() < Duration::from_secs(20), "took {:?}", t.elapsed());
    let list = got.as_array().unwrap();
    assert_eq!(list.len(), 50);
    assert_eq!(list[0]["user_name"].as_str().unwrap().len(), 200);
    assert!(list[0].get("al_id").is_none() && list[0].get("founder").is_none(), "{}", list[0]);
    assert_eq!(list[0]["gruender_id"], json!(""), "a node's row never names a founder");
    assert_eq!(list[0]["via_node"], json!(A));
}
