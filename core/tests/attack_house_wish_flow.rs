//! Attacks on card 6's Wünsche flow rules (5202e,
//! `core/src/cards/house/wishes_flow.rs`): a node grant nobody signed or a
//! member gave, a node already reached sealed twice, someone else's record
//! re-signed as mine, a device id passed off as a name, an own device sealed
//! to a key it cannot open, an unsigned verdict waking the house, a decision
//! that hides without a violation, rules defaults that drift from the check.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const S: &str = "h";

fn model(stores: &[(&str, Value)]) -> AppModel {
    let store = Arc::new(MemoryStore::default());
    for (k, v) in stores {
        store.put(&LocalKey::known(k).unwrap(), v.to_string().as_bytes()).unwrap();
    }
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn roles(m: &AppModel, op: &str, args: Value) -> Value {
    let mut q = Map::new();
    q.insert("q".into(), json!(op));
    q.insert("clock".into(), json!("0"));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), Value::String(v.to_string()));
    }
    match m.query(Card::House, json!({ "roles": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => panic!("{op}: no answer text: {v}"),
    }
}

fn grant(node: &str, by: &str, proof: bool) -> Value {
    let mut g = json!({ "id": format!("node:{node}"), "spaceId": S, "updatedAt": "2026-10-01T10:00:00.000Z", "nodeId": node,
        "nodeKeyJwk": { "kty": "EC" }, "label": "K", "moderates": true, "byId": by });
    if proof {
        g["writeProof"] = json!({ "v": 1 });
    }
    g
}

fn space() -> Value {
    json!({ "id": S, "founderId": "f", "features": { "wishes": true }, "members": [{ "deviceId": "f", "role": "founder" }, { "deviceId": "a", "role": "member" }] })
}

#[test]
fn only_founder_signed_grants_get_sealed_copies_and_never_twice() {
    let m = model(&[("aregoland_space_wish_nodes", json!([grant("node-Aaaaaaa1", "f", true), grant("node-Bbbbbbb2", "a", true), grant("node-Ccccccc3", "f", false)]))]);
    let t = |reached: Value, also: Value| roles(&m, "wishSealedTargets", json!({ "space": space(), "reached": reached, "alsoGrant": also }));
    let ids = |v: Value| v.as_array().unwrap().iter().map(|n| n["nodeId"].clone()).collect::<Vec<_>>();
    assert_eq!(ids(t(json!([]), Value::Null)), vec![json!("node-Aaaaaaa1")], "a member's grant and an unsigned one are no grants");
    assert_eq!(ids(t(json!(["node-Aaaaaaa1"]), Value::Null)), Vec::<Value>::new(), "reached over the line: not sealed again");
    assert_eq!(ids(t(json!([]), grant("node-Aaaaaaa1", "f", true))), vec![json!("node-Aaaaaaa1")], "a new grant already active: once");
    assert_eq!(ids(t(json!([]), grant("node-Ddddddd4", "f", true))), vec![json!("node-Aaaaaaa1"), json!("node-Ddddddd4")]);
}

#[test]
fn only_my_own_unsigned_records_are_signed_again() {
    let wish = |id: &str, author: &str, proof: bool| {
        let mut w = json!({ "id": id, "spaceId": S, "updatedAt": "2026-10-01T10:00:00.000Z", "text": "t", "category": "Idee", "authorId": author, "createdAt": "2026-10-01T10:00:00.000Z" });
        if proof {
            w["writeProof"] = json!({ "v": 1 });
        }
        w
    };
    let m = model(&[("aregoland_space_wishes", json!([wish("w1", "a", false), wish("w2", "f", false), wish("w3", "a", true)]))]);
    let own = roles(&m, "wishUnsignedOwn", json!({ "space": space(), "me": "a" }));
    assert_eq!(own.as_array().unwrap().iter().map(|o| o["rec"]["id"].clone()).collect::<Vec<_>>(), vec![json!("w1")]);
    let mut off = space();
    off["features"]["wishes"] = json!("true");
    assert_eq!(roles(&m, "wishUnsignedOwn", json!({ "space": off, "me": "a" })), Value::Null, "the area must be on, not truthy");
    assert_eq!(roles(&m, "wishUnsignedOwn", json!({ "space": space(), "me": "x" })), Value::Null, "no member, nothing");
    assert_eq!(roles(&m, "wishUnsignedOwn", json!({ "space": null, "me": "a" })), Value::Null);
}

#[test]
fn a_device_id_is_no_name() {
    let m = model(&[]);
    for (given, stands) in [(json!("Anna"), true), (json!(" AC-12-34 "), false), (json!("c3c3c3c3c3c3"), false), (json!("c3c3c3c3c3c3c3"), true), (json!("   "), false), (json!(7), false)] {
        assert_eq!(roles(&m, "wishRosterNameStands", json!({ "given": given })), json!(stands), "{given}");
    }
}

#[test]
fn an_own_device_is_sealed_only_to_a_key_it_can_open() {
    let m = model(&[]);
    let pick = |a: Value| roles(&m, "wishSealKeyPick", a);
    assert_eq!(pick(json!({ "own": true, "ownPrivate": true, "ownPublic": { "k": 1 } })), json!({ "use": { "k": 1 } }));
    assert_eq!(pick(json!({ "own": true, "ownPrivate": false, "ownPublic": { "k": 1 }, "sealCert": { "c": 1 } })), json!({ "use": { "c": 1 } }), "no private key here: the seal certificate");
    assert_eq!(pick(json!({ "own": true, "ownPrivate": false, "ownPublic": { "k": 1 }, "sealCert": null })), Value::Null);
    assert_eq!(pick(json!({ "own": false, "learned": { "l": 1 }, "proven": { "p": 1 } })), json!({ "sealOf": { "l": 1 } }), "the learned key before the roster's");
    assert_eq!(pick(json!({ "own": false, "learned": null, "proven": { "p": 1 } })), json!({ "sealOf": { "p": 1 } }));
    assert_eq!(pick(json!({ "own": false })), Value::Null);
}

#[test]
fn only_signed_verdicts_wake_and_only_a_violation_locks() {
    let m = model(&[]);
    let sent = roles(&m, "wishVerdictsSent", json!({ "results": [
        { "ok": true, "record": { "itemId": "a", "writeProof": { "v": 1 } } }, { "ok": true, "record": { "itemId": "b" } }, { "ok": false, "reason": "invalid" },
    ] }));
    assert_eq!(sent, json!(["a"]));
    let after = |writer: &str, input: Value, ok: bool| roles(&m, "wishAfterWrite", json!({ "writer": writer, "input": input, "result": { "ok": ok, "record": { "personId": "p" } } }));
    assert_eq!(after("decideWishReport", json!({ "outcome": "no-violation" }), true), json!({ "hide": false, "lockFor": null, "push": false }));
    assert_eq!(after("decideWishReport", json!({ "outcome": "hide-only" }), true), json!({ "hide": true, "lockFor": null, "push": false }));
    assert_eq!(after("decideWishReport", json!({ "outcome": "violation" }), true), json!({ "hide": true, "lockFor": "p", "push": false }));
    assert_eq!(after("decideWishReport", json!({ "outcome": "violation" }), false), json!({ "hide": false, "lockFor": null, "push": false }), "a refused decision does nothing");
    assert_eq!(after("setWishNode", json!({ "moderates": true }), true)["push"], json!(true));
    assert_eq!(after("setWishNode", json!({ "moderates": false }), true)["push"], json!(false));
    assert_eq!(after("postWish", json!({ "moderates": true, "outcome": "violation" }), true), json!({ "hide": false, "lockFor": null, "push": false }));
}

#[test]
fn the_defaults_pass_the_rules_check() {
    let m = model(&[]);
    let v = roles(&m, "wishRuleValues", json!({}));
    assert_eq!(roles(&m, "wishRulesAreValid", json!({ "v": v["defaults"] })), json!(true));
    assert_eq!(v["limits"]["maxSteps"], json!(10));
}
