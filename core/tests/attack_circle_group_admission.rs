//! A child's admission to a circle group under attack (4010x): a forged or
//! malformed yes coming in through the sync, a replayed yes, a yes of another
//! group, a join without a yes, a flood of held invitations, a roster digest
//! with a changed group, name or member, and over-long or junk input —
//! through the JSON face.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const G: &str = "group-aaaaaaaaaaaaaaaaaaaaaaaa";
const G2: &str = "group-bbbbbbbbbbbbbbbbbbbbbbbb";

struct W {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl W {
    fn new() -> W {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) });
        W { m, store }
    }

    fn call(&mut self, op: &str, args: Value, write: bool) -> Value {
        let mut q: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!("1792584000000"));
        q.insert("answers".into(), json!({}));
        let v = if write { self.m.act(Card::House, json!({ "roles": q })) } else { self.m.query(Card::House, json!({ "roles": q })) };
        serde_json::from_str(v.unwrap().as_str().unwrap()).unwrap()
    }

    fn admitted(&mut self, g: &str) -> bool {
        self.call("isGroupAdmittedByGuardian", json!({ "groupId": g }), false) == json!(true)
    }
}

/// A yes that comes in malformed is no yes; a good one is kept in its one form.
#[test]
fn a_forged_or_malformed_yes_is_no_yes() {
    let mut w = W::new();
    for r in [json!(null), json!("group-x"), json!({ "id": "" }), json!({ "id": 7 }), json!({ "id": [G] }), json!({ "updatedAt": "x" }), json!([{ "id": G }])] {
        assert_eq!(w.call("admissionUpsert", json!({ "r": r }), true), json!(false), "a malformed yes was taken: {r}");
    }
    assert!(!w.admitted(G));
    assert_eq!(w.call("admissionUpsert", json!({ "r": { "id": G, "updatedAt": "x", "extra": { "role": "owner" } } }), true), json!(true));
    let stored = String::from_utf8(w.store.get(&keys::AREGOLAND_GROUP_GUARDIAN_ADMITTED).unwrap().unwrap()).unwrap();
    assert_eq!(stored, format!("[{{\"id\":\"{G}\",\"updatedAt\":\"x\"}}]"), "a yes carried more than its id and stamp");
}

/// A replayed yes is never stored twice; a yes is for its one group only.
#[test]
fn a_replayed_or_foreign_yes_changes_nothing() {
    let mut w = W::new();
    assert_eq!(w.call("markGroupAdmittedByGuardian", json!({ "groupId": G }), true)["ok"], true);
    let once = w.store.get(&keys::AREGOLAND_GROUP_GUARDIAN_ADMITTED).unwrap();
    for _ in 0..3 {
        w.call("admissionUpsert", json!({ "r": { "id": G, "updatedAt": "replayed" } }), true);
        let again = w.call("markGroupAdmittedByGuardian", json!({ "groupId": G }), true);
        assert!(again.get("record").is_none(), "a replayed yes went to the sync again");
    }
    assert_eq!(w.store.get(&keys::AREGOLAND_GROUP_GUARDIAN_ADMITTED).unwrap(), once, "a replayed yes was stored again");
    assert!(!w.admitted(G2), "a yes of one group admitted another");
    assert_eq!(w.call("mayJoinFrom", json!({ "admission": "guardian", "groupId": G2 }), false), json!(false), "a child joined without its guardian's yes");
    assert_eq!(w.call("mayJoinFrom", json!({ "admission": "none", "groupId": G2 }), false), json!(false));
    assert_eq!(w.call("admissionFrom", json!({ "facts": { "childLocked": true, "guardianConfirmed": "yes", "unverified": false } }), false), json!("guardian"));
    assert_eq!(w.call("admissionFrom", json!({ "facts": { "childLocked": true, "unverified": false } }), false), json!("none"), "a missing confirmation counted as confirmed");
}

/// A flood of held invitations keeps 50, the newest; another group's never answers.
#[test]
fn a_flood_of_invitations_stays_capped() {
    let mut w = W::new();
    let flood: Vec<Value> = (0..5000).map(|i| json!({ "groupId": format!("group-{i:024}"), "name": "x", "members": [], "heldAt": i })).collect();
    w.store.put(&keys::AREGOLAND_GROUP_INVITATIONS_HELD, Value::Array(flood).to_string().as_bytes()).unwrap();
    assert_eq!(w.call("holdGroupInvitation", json!({ "inv": { "groupId": G, "name": "Kochen", "members": [], "heldAt": 1 } }), true), json!(true));
    let held = w.call("loadHeldGroupInvitations", json!({}), false);
    assert_eq!(held.as_array().unwrap().len(), 50, "the held invitations were not capped");
    assert_eq!(held[49]["groupId"], G);
    assert_eq!(held[0]["groupId"], json!(format!("group-{:024}", 4951)), "not the newest were kept");
    assert_eq!(w.call("heldGroupInvitation", json!({ "groupId": G2 }), false), Value::Null, "another group's invitation answered");
}

/// The digest a yes is signed over binds the group, its name and the roster;
/// only the order of the members does not count.
#[test]
fn the_roster_digest_binds_group_name_and_members() {
    let mut w = W::new();
    let d = |w: &mut W, g: &str, n: &str, ids: Value| w.call("groupJoinRosterDigest", json!({ "groupId": g, "name": n, "memberIds": ids }), false);
    let base = d(&mut w, G, "Kochen", json!(["a", "b"]));
    assert_eq!(d(&mut w, G, "Kochen", json!(["b", "a", "a"])), base, "order or a doubled member changed the digest");
    assert_ne!(d(&mut w, G2, "Kochen", json!(["a", "b"])), base, "another group gave the same digest");
    assert_ne!(d(&mut w, G, "Kochen!", json!(["a", "b"])), base, "another name gave the same digest");
    assert_ne!(d(&mut w, G, "Kochen", json!(["a", "b", "c"])), base, "an extra member gave the same digest");
    assert_ne!(d(&mut w, G, "Kochen", json!(["a"])), base, "a missing member gave the same digest");
}

/// Junk and over-long input: no panic, no yes, no invitation.
#[test]
fn junk_and_over_long_input() {
    let mut w = W::new();
    w.store.put(&keys::AREGOLAND_GROUP_GUARDIAN_ADMITTED, b"{not json").unwrap();
    assert!(!w.admitted(G));
    let long = "g".repeat(500_000);
    assert_eq!(w.call("markGroupAdmittedByGuardian", json!({ "groupId": long }), true)["ok"], true);
    assert!(!w.admitted(G), "an over-long id admitted another group");
    w.store.put(&keys::AREGOLAND_GROUP_INVITATIONS_HELD, b"[null,1,\"x\",{\"groupId\":\"\",\"members\":[]},{\"groupId\":\"g\",\"members\":{}}]").unwrap();
    assert_eq!(w.call("loadHeldGroupInvitations", json!({}), false), json!([]), "junk passed as an invitation");
    assert_eq!(w.call("isGroupInvitationDismissed", json!({ "groupId": "" }), false), json!(false));
    let digest = w.call("groupCreationDigest", json!({ "name": "n".repeat(100_000), "memberIds": ["x"] }), false);
    assert_eq!(digest.as_str().unwrap().len(), 64);
}
