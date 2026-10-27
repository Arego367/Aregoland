//! Attacks on the house cloud's folder keys and delegation (3835cr, card 10
//! 10.54): what a member planting a key, naming another setter or stamping a
//! key into the future, a stranger, and a requester the founder did not name
//! get from the core. The keys never reach the core — it decides on a
//! generation's stamp and trust; whether a device is founder, admin or member
//! is card 6's answer, given as a fact.

use std::sync::Arc;

use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00Z
const SPACE: &str = "sp-haus-1";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn new() -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) });
        Rig { m, store }
    }
    fn ask(&self, mut q: Value, name: &str) -> Value {
        q["q"] = json!(name);
        self.m.query(Card::Cloud, json!({ "houseKeys": q })).unwrap()
    }
    fn verdict(&self, message: Value, sender: &str, member: bool, authority: bool) -> Value {
        self.ask(json!({ "message": message.to_string(), "envelopeSpaceId": SPACE, "sender": sender, "me": "me",
            "senderIsMember": member, "senderIsAuthority": authority, "now": NOW }), "keyVerdict")
    }
}

fn key_msg(extra: Value) -> Value {
    let mut m = json!({ "kind": "cloud-folder-key", "space_id": SPACE, "folder_id": "fo-1", "key_id": "fk-1", "wrapped_blob": "QUJD",
        "recipient_device_id": "me", "set_by": "founder", "set_at": "2026-10-21T11:00:00.000Z" });
    for (k, v) in extra.as_object().unwrap() {
        m[k] = v.clone();
    }
    m
}

#[test]
fn a_member_cannot_plant_the_key_the_others_write_with() {
    let r = Rig::new();
    // A member's key, much newer than the founder's: the founder's stays the latest.
    let rows = json!([{ "setAt": "2026-10-20T10:00:00.000Z", "trust": "authority" }, { "setAt": "2026-10-21T11:59:00.000Z", "trust": "member" }]);
    assert_eq!(r.ask(json!({ "rows": rows.to_string() }), "pickLatest"), json!(0));
    // A member's key under the founder's key id with other bytes does not replace it, nor lift itself.
    assert_eq!(r.ask(json!({ "existing": json!({ "sameBytes": false, "trust": "authority" }).to_string(), "trust": "member" }), "cacheDecision"), json!("keep"));
    assert_eq!(r.ask(json!({ "existing": json!({ "sameBytes": false, "trust": "member" }).to_string(), "trust": "authority" }), "cacheDecision"), json!("keep"));
    // Its own arrival is filed as a member key, under the member — whatever setter it names.
    let v = r.verdict(key_msg(json!({ "set_by": "founder" })), "member", true, false);
    assert_eq!((v["trust"].clone(), v["setBy"].clone()), (json!("member"), json!("member")));
}

#[test]
fn a_key_from_the_future_does_not_become_the_newest_for_good() {
    let r = Rig::new();
    let v = r.verdict(key_msg(json!({ "set_at": "9999-12-31T00:00:00.000Z" })), "founder", true, true);
    assert_eq!(v["setAt"], json!("2026-10-21T12:00:00.000Z"), "clamped to the receive time");
    let v = r.verdict(key_msg(json!({ "set_at": "2026-10-21T12:05:00.000Z" })), "founder", true, true);
    assert_eq!(v["setAt"], json!("2026-10-21T12:05:00.000Z"), "within 5 minutes it stays");
}

#[test]
fn only_a_member_of_this_house_is_heard_and_only_for_this_device() {
    let r = Rig::new();
    assert_eq!(r.verdict(key_msg(json!({})), "stranger", false, false)["action"], json!("drop"));
    assert_eq!(r.verdict(key_msg(json!({ "recipient_device_id": "other" })), "founder", true, true)["action"], json!("drop"));
    assert_eq!(r.verdict(key_msg(json!({ "space_id": "sp-other" })), "founder", true, true)["action"], json!("drop"));
    assert_eq!(r.verdict(key_msg(json!({})), "me", true, true)["action"], json!("drop"), "my own echo");
    // A request is answered — to the authenticated sender (the web sends it there), never to the named requester.
    let req = json!({ "kind": "cloud-folder-key", "op": "request", "space_id": SPACE, "requester_id": "elsewhere" });
    assert_eq!(r.verdict(req, "member", true, false)["action"], json!("request"));
}

#[test]
fn a_new_member_does_not_get_restricted_or_foreign_authority_keys() {
    let r = Rig::new();
    let skip = |restricted: bool, marker: bool, by: &str, auth: bool| {
        r.ask(json!({ "restricted": restricted, "hasMarker": marker, "setBy": by, "founderDeviceId": "founder", "setterIsAuthority": auth }), "skipForNewMember")
    };
    assert_eq!(skip(true, true, "founder", true), json!(true), "restricted");
    assert_eq!(skip(false, false, "admin", true), json!(true), "another authority's key without a marker here");
    assert_eq!(skip(false, false, "founder", true), json!(false), "my own key");
    assert_eq!(skip(false, false, "member", false), json!(false), "a member's first-upload key");
}

#[test]
fn a_grant_only_for_its_house_and_grantee_and_only_to_named_roles() {
    let mut r = Rig::new();
    let msg = json!({ "kind": "cloud-delegation", "space_id": SPACE, "grantee_device_id": "me", "wrapped_blob": "QUJD" });
    let grant = |space: &str, grantee: &str| json!({ "v": 1, "space_id": space, "grantee_device_id": grantee, "issued_at": 5 }).to_string();
    let fits = |g: String| r.ask(json!({ "grant": g, "message": msg.to_string(), "me": "me" }), "grantFits");
    assert_eq!(fits(grant(SPACE, "me")), json!(true));
    assert_eq!(fits(grant("sp-other", "me")), json!(false), "a grant of another house in this house's message");
    assert_eq!(fits(grant(SPACE, "other")), json!(false), "someone else's grant");
    // An older grant never replaces a newer kept one.
    assert_eq!(r.ask(json!({ "existing": grant(SPACE, "me"), "grant": json!({ "v": 1, "issued_at": 4 }).to_string() }), "grantReplaces"), json!(false));
    // The founder's choice names the roles; nobody else and no empty choice gets one.
    let allows = |roles: Value, req: Value| r.ask(json!({ "roles": roles, "requesterRoles": req }), "policyAllows");
    assert_eq!(allows(json!(["admin"]), json!(["member"])), json!(false));
    assert_eq!(allows(json!([]), json!(["admin"])), json!(false));
    // The choice in the store: a list of roles only; anything else reads as no choice.
    let key = aregoland_core::doors::families::AREGOLAND_SPACE_DELEGATION_.key(SPACE);
    r.store.put(&key, br#"{"roles":"admin"}"#).unwrap();
    assert_eq!(r.ask(json!({ "spaceId": SPACE }), "policy"), Value::Null);
    r.m.act(Card::Cloud, json!({ "houseKeys": { "op": "clearPolicy", "spaceId": SPACE } })).unwrap();
    assert!(r.store.get(&key).unwrap().is_none());
}
