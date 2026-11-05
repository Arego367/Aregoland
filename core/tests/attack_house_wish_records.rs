//! Attacks on the Wünsche records (4016b, `core/src/cards/house/wishes.rs`).
//! A member device takes records from other members' snapshots and from house
//! nodes; whoever sends one can claim to be its author, write in a
//! moderator's name, book points on somebody else, overwrite a record of
//! another house that shares its id, rewrite a wish that is written once,
//! flood the store past its bound, or hand a private report to a device that
//! may not hold it. None of it may pass. The house is the vector file's (a
//! founder with a second device, a moderator, a moderator by a delegate's
//! grant, an admin, a member, the founder's node and an earlier founder's).

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const F: &str = "f0000000000000000000aaaa";
const F2: &str = "f2000000000000000000aaaa";
const MOD: &str = "m0000000000000000000bbbb";
const DEL: &str = "d0000000000000000000cccc";
const ADM: &str = "a0000000000000000000dddd";
const MEM: &str = "e0000000000000000000eeee";
const X: &str = "x0000000000000000000abcd";
const NODE: &str = "node-AbCdEfGh_123";
const NODE_OLD: &str = "node-OldFounder0001";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-wish-records.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Fx {
    doc: Value,
    store: Arc<MemoryStore>,
    m: AppModel,
    now: f64,
}

impl Fx {
    fn new() -> Fx {
        let doc = doc();
        let now = doc["cases"][0]["now"].as_f64().unwrap();
        let store = Arc::new(MemoryStore::default());
        for (k, v) in doc["store"].as_object().unwrap() {
            store.put(&LocalKey::known(k).unwrap(), v.as_str().unwrap().as_bytes()).unwrap();
        }
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now as i64) });
        Fx { doc, store, m, now }
    }

    fn arg(&self, name: &str, k: &str) -> Value {
        let c = self.doc["cases"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("no case {name}"));
        serde_json::from_str(c["args"][k].as_str().unwrap()).unwrap()
    }

    fn space(&self) -> Value {
        self.arg("write: own wish", "space")
    }

    fn good(&self, kind: &str) -> Value {
        self.arg(&format!("form: a good {kind}"), "rec")
    }

    fn ask(&mut self, op: &str, args: Value) -> Value {
        let mut q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        q.insert("clock".into(), json!(self.now.to_string()));
        q.insert("answers".into(), json!({}));
        let out = if op == "storeWishRecord" {
            q.insert("op".into(), json!(op));
            self.m.act(Card::House, json!({ "wishes": q })).unwrap()
        } else {
            q.insert("q".into(), json!(op));
            self.m.query(Card::House, json!({ "roles": q })).unwrap()
        };
        assert!(out.get("need").is_none(), "{op}: asked {out}");
        serde_json::from_str(out.as_str().unwrap()).unwrap()
    }

    fn may_write(&mut self, kind: &str, rec: &Value, signer: &str) -> bool {
        let space = self.space();
        self.ask("mayWriteWishRecord", json!({ "space": space, "kind": kind, "record": rec, "signerDeviceId": signer })) == json!(true)
    }

    fn may_hold(&mut self, kind: &str, rec: &Value, device: &str) -> bool {
        let space = self.space();
        self.ask("mayHoldWishRecord", json!({ "space": space, "kind": kind, "record": rec, "deviceId": device })) == json!(true)
    }

    fn formed(&mut self, kind: &str, rec: &Value) -> bool {
        self.ask("wishRecordIsWellFormed", json!({ "kind": kind, "rec": rec })) == json!(true)
    }

    fn put(&mut self, kind: &str, rec: &Value) -> bool {
        self.ask("storeWishRecord", json!({ "kind": kind, "record": rec })) == json!(true)
    }

    fn read(&mut self, kind: &str, space: &str) -> Vec<Value> {
        self.ask("readWishRecords", json!({ "kind": kind, "spaceId": space })).as_array().unwrap().clone()
    }

    fn raw(&self, key: &str) -> String {
        String::from_utf8(self.store.get(&LocalKey::known(key).unwrap()).unwrap().unwrap_or_default()).unwrap()
    }
}

fn with(v: &Value, k: &str, x: Value) -> Value {
    let mut o = v.clone();
    o[k] = x;
    o
}

#[test]
fn nobody_writes_in_another_s_name() {
    let mut f = Fx::new();
    let wish = f.good("wish");
    assert!(f.may_write("wish", &wish, MEM));
    // The sender claims the member's wish as his own, or a stranger's device writes it.
    assert!(!f.may_write("wish", &wish, ADM));
    assert!(!f.may_write("wish", &with(&wish, "authorId", json!(X)), X));
    // Another's ballot; a report in another's name.
    assert!(!f.may_write("ballot", &f.good("ballot"), MOD));
    assert!(!f.may_write("report", &f.good("report"), MEM));
    // A verdict in the founder's name by the moderator; the rules or a node grant by a moderator.
    assert!(!f.may_write("verdict", &with(&f.good("verdict"), "byId", json!(F)), MOD));
    assert!(!f.may_write("rules", &with(&f.good("rules"), "byId", json!(MOD)), MOD));
    assert!(!f.may_write("node", &with(&f.good("node"), "byId", json!(MOD)), MOD));
}

#[test]
fn moderation_needs_the_right_from_the_founder_not_a_delegate_or_an_admin() {
    let mut f = Fx::new();
    let v = f.good("verdict");
    assert!(f.may_write("verdict", &with(&v, "byId", json!(MOD)), MOD));
    // A role from a delegate-signed grant, the admin and a „yes" instead of true never moderate.
    for who in [DEL, ADM, "c0000000000000000000ffff", MEM, X] {
        assert!(!f.may_write("verdict", &with(&v, "byId", json!(who)), who), "{who} moderated");
        assert!(!f.may_write("lock", &with(&f.good("lock"), "byId", json!(who)), who), "{who} locked");
    }
    // The founder's second device is the founder.
    assert!(f.may_write("rules", &f.good("rules"), F2));
}

#[test]
fn a_decision_books_points_only_on_the_real_author() {
    let mut f = Fx::new();
    let d = f.good("decision");
    assert!(f.may_write("decision", &d, MOD));
    // The comment c1 is MEM's: points for ADM or the founder are refused.
    for victim in [ADM, F, X] {
        assert!(!f.may_write("decision", &with(&d, "personId", json!(victim)), MOD), "points on {victim}");
    }
    // An item this device does not hold has no author to book on.
    let unknown = with(&with(&d, "targetId", json!("c-unknown")), "id", json!("decision:c-unknown"));
    assert!(!f.may_write("decision", &unknown, MOD));
}

#[test]
fn a_node_moderates_and_nothing_else_and_only_the_current_founder_s() {
    let mut f = Fx::new();
    let v = with(&f.good("verdict"), "byId", json!(NODE));
    assert!(f.may_write("verdict", &v, NODE));
    // A node never posts, votes or reports — it is not a person.
    for kind in ["wish", "point", "comment", "ballot", "report", "rules", "node"] {
        let rec = with(&with(&with(&with(&f.good(kind), "authorId", json!(NODE)), "voterId", json!(NODE)), "reporterId", json!(NODE)), "byId", json!(NODE));
        assert!(!f.may_write(kind, &rec, NODE), "the node wrote a {kind}");
    }
    // An earlier founder's grant, or a grant without its proof, counts no more.
    assert!(!f.may_write("verdict", &with(&v, "byId", json!(NODE_OLD)), NODE_OLD));
    let space = f.space();
    assert_eq!(f.ask("activeWishNode", json!({ "space": space, "nodeId": "node-NoProof00001" })), Value::Null);
    // A device id that dresses as a node is no node.
    assert!(!f.may_write("verdict", &with(&v, "byId", json!("node-Fake00000000")), "node-Fake00000000"));
}

#[test]
fn private_records_reach_only_who_may_hold_them() {
    let mut f = Fx::new();
    let report = f.good("report");
    assert!(f.may_hold("report", &report, MOD) && f.may_hold("report", &report, NODE));
    // Not the reporter's neighbour, not the reported person, not a stranger.
    for who in [MEM, ADM, X, DEL] {
        assert!(!f.may_hold("report", &report, who), "{who} held a report");
    }
    let d = f.good("decision");
    assert!(f.may_hold("decision", &d, MEM));
    assert!(!f.may_hold("decision", &d, ADM));
    assert!(!f.may_hold("decision", &with(&d, "personId", json!(ADM)), MEM));
}

#[test]
fn the_store_keeps_what_it_holds() {
    let mut f = Fx::new();
    // A wish is written once: a later copy with another text does not replace it.
    let w1 = f.read("wish", "space-4016-records")[0].clone();
    let forged = with(&with(&w1, "text", json!("Gefälscht")), "updatedAt", json!("2030-01-01T00:00:00.000Z"));
    assert!(!f.put("wish", &forged));
    assert!(f.raw("aregoland_space_wishes").contains("Mehr Bänke") && !f.raw("aregoland_space_wishes").contains("Gefälscht"));
    // The neighbour house's record of the same id stays the neighbour's.
    let w9 = with(&with(&w1, "id", json!("w9")), "spaceId", json!("space-4016-records"));
    assert!(!f.put("wish", &w9));
    // An older lock never overwrites a newer one; a newer one does.
    let lock = f.read("lock", "space-4016-records")[0].clone();
    assert!(!f.put("lock", &with(&with(&lock, "lifted", json!(true)), "updatedAt", json!("2026-01-01T00:00:00.000Z"))));
    assert!(f.put("lock", &with(&with(&lock, "lifted", json!(true)), "updatedAt", json!("2026-10-21T12:00:01.000Z"))));
}

#[test]
fn a_flood_stops_at_the_bound_and_over_long_input_is_refused_in_time() {
    let mut f = Fx::new();
    let t = Instant::now();
    // 3,000 sub-points fit; the next is refused — and another house still has room.
    let list: Vec<Value> = (0..3000).map(|i| json!({ "id": format!("p{i}"), "spaceId": "space-4016-records", "updatedAt": "2026-10-20T12:00:00.000Z" })).collect();
    f.store.put(&LocalKey::known("aregoland_space_wish_points").unwrap(), Value::Array(list).to_string().as_bytes()).unwrap();
    assert!(!f.put("point", &json!({ "id": "p-new", "spaceId": "space-4016-records", "updatedAt": "2026-10-21T12:00:00.000Z" })));
    assert!(f.put("point", &json!({ "id": "p-new", "spaceId": "space-4016-nebenan", "updatedAt": "2026-10-21T12:00:00.000Z" })));
    // A megabyte text, a 129-unit id, a ballot of 10,001 entries: refused as form.
    let wish = f.good("wish");
    assert!(!f.formed("wish", &with(&wish, "text", json!("a".repeat(1 << 20)))));
    assert!(!f.formed("wish", &with(&wish, "id", json!("i".repeat(129)))));
    let votes: Map<String, Value> = (0..10_001).map(|i| (format!("i{i}"), json!("ja"))).collect();
    let ballot = with(&f.good("ballot"), "votes", Value::Object(votes));
    assert!(!f.formed("ballot", &with(&ballot, "egal", Value::Null)));
    // A private node key never travels in a grant.
    let mut key = f.good("node")["nodeKeyJwk"].clone();
    key["d"] = json!("secret");
    assert!(!f.formed("node", &with(&f.good("node"), "nodeKeyJwk", key)));
    assert!(t.elapsed() < Duration::from_secs(60), "{:?}", t.elapsed());
    // Values of every other shape are a plain no.
    for v in [json!(null), json!(5), json!("wish"), json!([wish.clone()]), json!({})] {
        assert!(!f.formed("wish", &v), "{v}");
    }
}
