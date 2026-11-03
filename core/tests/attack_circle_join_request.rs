//! A guardian's yes to a child's circle request under attack (4012d): forged,
//! replayed, foreign and over-long input against the roster digest the yes is
//! signed over, the payload the yes sends, the creation gate and the wish —
//! through the JSON face. The child checks the yes against the digest, so the
//! digest must not be steerable by whoever built the request.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, op: &str, args: Value) -> Result<Value, CoreError> {
    let mut q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
    q.insert("q".into(), json!(op));
    q.insert("clock".into(), json!("0"));
    q.insert("answers".into(), json!({}));
    m.query(Card::House, json!({ "roles": q })).map(|v| v.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null))
}

fn ids(list: &[&str]) -> Value {
    Value::Array(list.iter().map(|d| json!({ "deviceId": d })).collect())
}

fn digest(m: &AppModel, group: &str, name: &str, members: Value, count: Value, theirs: Option<&str>) -> Value {
    let mut a = json!({ "groupId": group, "groupName": name, "members": members, "memberCount": count });
    if let Some(t) = theirs {
        a["rosterDigest"] = json!(t);
    }
    ask(m, "groupJoinApprovalDigest", json!({ "a": a })).unwrap()
}

#[test]
fn a_forged_child_digest_does_not_steer_a_yes_over_the_whole_list() {
    let m = model();
    let own = digest(&m, "g", "Kreis", ids(&["a", "b"]), json!(2), None);
    for forged in ["forged-digest", "0000", ""] {
        assert_eq!(digest(&m, "g", "Kreis", ids(&["a", "b"]), json!(2), Some(forged)), own, "the guardian saw every member: his own digest");
    }
    // A member count that claims more than were shown cannot turn a full list into a short one.
    assert_eq!(digest(&m, "g", "Kreis", ids(&["a", "b"]), json!("2"), Some("x")), own);
}

#[test]
fn order_and_doubles_do_not_change_the_digest_but_any_member_name_or_group_does() {
    let m = model();
    let base = digest(&m, "g", "Kreis", ids(&["a", "b"]), json!(2), None);
    assert_eq!(digest(&m, "g", "Kreis", ids(&["b", "a", "a"]), json!(3), None), base, "a replay with another order is the same roster");
    for (what, other) in [
        ("another member", digest(&m, "g", "Kreis", ids(&["a", "c"]), json!(2), None)),
        ("one more member", digest(&m, "g", "Kreis", ids(&["a", "b", "c"]), json!(3), None)),
        ("another name", digest(&m, "g", "Kreis 2", ids(&["a", "b"]), json!(2), None)),
        ("another group", digest(&m, "h", "Kreis", ids(&["a", "b"]), json!(2), None)),
    ] {
        assert_ne!(other, base, "{what}");
    }
}

#[test]
fn an_over_long_roster_is_digested_and_junk_refused() {
    let m = model();
    let many: Vec<Value> = (0..10_000).map(|i| json!({ "deviceId": format!("d{i}") })).collect();
    let big = digest(&m, "g", &"N".repeat(64 * 1024), Value::Array(many), json!(10_000), Some("x"));
    assert_eq!(big.as_str().map(str::len), Some(64), "a sha-256 hex over the whole roster");
    for junk in [json!("ab"), json!([null]), json!({ "0": { "deviceId": "a" } })] {
        let r = ask(&m, "groupJoinApprovalDigest", json!({ "a": { "groupId": "g", "groupName": "K", "members": junk, "memberCount": 1 } }));
        assert!(matches!(r, Err(CoreError::Refused("people-type-error"))), "{junk}: refused like the web threw");
    }
}

#[test]
fn the_payload_carries_only_its_own_members() {
    let m = model();
    let args = json!({
        "parentId": "g1", "childId": "k1", "id": "grp", "digest": "d", "parentPublicKeyJwk": { "kty": "EC" },
        "signature": "s", "timestamp": "t", "type": "forged", "group_name": "Klartext", "extra": 1,
    });
    for (kind, ty) in [("group_join", "child_group_join_approved"), ("group_create", "child_group_create_approved"), ("calendar_invite", "child_calendar_invite_approved"), ("forged", "child_calendar_invite_approved")] {
        let got = ask(&m, "guardianYesDelivery", json!({ "kind": kind, "args": args })).unwrap();
        assert_eq!(got["type"], ty, "{kind}: the type cannot be handed in");
        assert_eq!(got.as_object().unwrap().len(), 8, "{kind}: only the eight members of a yes");
        assert!(!got.to_string().contains("Klartext"), "{kind}: no group name travels");
    }
}

#[test]
fn only_a_real_yes_opens_the_gate_and_the_cap_holds() {
    let m = model();
    let gate = |ad: Value, yes: Value, n: Value| ask(&m, "groupCreateGate", json!({ "admission": ad, "guardianYes": yes, "memberCount": n })).unwrap();
    for yes in [json!("true"), json!(1), json!(null), json!({ "yes": true })] {
        assert_eq!(gate(json!("guardian"), yes.clone(), json!(2)), json!("admission"), "{yes}: no yes");
    }
    assert_eq!(gate(json!("Self"), json!(true), json!(2)), json!("admission"));
    assert_eq!(gate(json!("none"), json!(true), json!(2)), json!("admission"));
    assert_eq!(gate(json!("guardian"), json!(true), json!(30)), json!("ok"));
    assert_eq!(gate(json!("guardian"), json!(true), json!(31)), json!("too_many"));
    assert_eq!(gate(json!("guardian"), json!(true), json!(1e9)), json!("too_many"));
}

#[test]
fn a_wish_holds_at_most_thirty_and_its_id_comes_from_the_bytes_only() {
    let m = model();
    let mem = |n: usize| Value::Array((0..n).map(|i| json!({ "deviceId": format!("d{i}") })).collect());
    let bytes = json!([0, 1, 15, 16, 127, 128, 254, 255, 9, 10, 11, 12]);
    let w = ask(&m, "groupCreationWish", json!({ "args": { "name": "K", "members": mem(30), "requestId": "forged" }, "random": bytes, "now": 5 })).unwrap();
    assert_eq!(w["creation"]["requestId"], "00010f107f80feff090a0b0c", "the id is the bytes, never one handed in");
    assert_eq!(w["bitte"]["requestId"], w["creation"]["requestId"]);
    let many = ask(&m, "groupCreationWish", json!({ "args": { "name": "K", "members": mem(31) }, "random": bytes, "now": 5 })).unwrap();
    assert_eq!(many, json!({ "kind": "too_many" }));
    let flood = ask(&m, "groupCreationWish", json!({ "args": { "name": "K", "members": mem(10_000) }, "random": bytes, "now": 5 })).unwrap();
    assert_eq!(flood, json!({ "kind": "too_many" }));
}
