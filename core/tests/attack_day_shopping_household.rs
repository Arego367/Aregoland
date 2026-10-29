//! Attacks on the shopping list's household side (3897an): what another
//! household's device, a former member or a forged packet can send.
//!
//! * A member I removed is not revived by any packet, however new its stamp.
//! * A sender I removed is refused, even when its roster lists me; a roster
//!   that lists me does not seat anybody once I have a household of my own.
//! * Items out of shape never reach the store; a recipe tombstone without a
//!   row of mine writes nothing.
//! * An identity-tagged entry whose tag does not name it is refused — nothing
//!   is written into another identity's list.
//! * Taking a sent version out of the outbox never drops a newer one.

mod people_rig;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, Rig};
use serde_json::{json, Value};

const ME: &str = "a2a2a2a2a2a2a2a2a2a2a2a2";
const PEER: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";
const FORMER: &str = "c1c1c1c1c1c1c1c1c1c1c1c1";

fn run(r: &mut Rig, act: bool, q: &str, mut args: Value, provens: Value) -> Result<Value, CoreError> {
    args["clock"] = json!({ "walls": {}, "days": {}, "parses": {}, "provens": provens });
    let c = json!({ "tasks": { "q": q, "args": args.to_string() } });
    let out = if act { r.m.act(Card::Day, c)? } else { r.m.query(Card::Day, c)? };
    let v = serde_json::from_str::<Value>(out.as_str().unwrap()).unwrap()["v"].clone();
    assert!(v.get("need").is_none(), "{q} asks: {v}");
    Ok(v["ret"].clone())
}

fn stored(r: &Rig, key: &str) -> Option<String> {
    r.store.inner.get(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
}

fn seed(r: &Rig, key: &str, v: Value) {
    r.store.raw_put(&LocalKey::known(key).unwrap(), Some(&v.to_string()));
}

fn member(id: &str, at: &str, removed: bool) -> Value {
    let mut m = json!({ "deviceId": id, "name": "N", "updatedAt": at });
    if removed {
        m["removed"] = json!(true);
    }
    m
}

#[test]
fn a_removed_member_is_not_revived() {
    let mut r = rig();
    seed(&r, "aregoland_shopping_members", json!([member(PEER, "2026-10-10T00:00:00.000Z", false), member(FORMER, "2026-10-20T00:00:00.000Z", true)]));
    let before = stored(&r, "aregoland_shopping_members");
    run(&mut r, true, "shopReceived", json!({ "payload": { "members": [member(FORMER, "2099-01-01T00:00:00.000Z", false)] }, "scope": null }), json!({})).unwrap();
    assert_eq!(stored(&r, "aregoland_shopping_members"), before);
}

#[test]
fn a_removed_sender_or_a_foreign_bootstrap_is_refused() {
    let mut r = rig();
    seed(&r, "aregoland_shopping_members", json!([member(FORMER, "2026-10-20T00:00:00.000Z", true)]));
    let roster = json!([member(FORMER, "x", false), member(ME, "x", false)]);
    let got = run(&mut r, false, "shopSenderMember", json!({ "sender": FORMER, "members": roster, "scope": null, "me": ME }), json!({ FORMER: false, ME: false })).unwrap();
    assert_eq!(got, json!(false), "a removed sender");
    seed(&r, "aregoland_shopping_members", json!([member(PEER, "2026-10-20T00:00:00.000Z", false), member(ME, "x", false)]));
    let roster = json!([member(FORMER, "x", false), member(ME, "x", false)]);
    let got = run(&mut r, false, "shopSenderMember", json!({ "sender": FORMER, "members": roster, "scope": null, "me": ME }), json!({ FORMER: false, ME: false, PEER: false })).unwrap();
    assert_eq!(got, json!(false), "I have a household of my own");
}

#[test]
fn items_out_of_shape_never_reach_the_store() {
    let mut r = rig();
    seed(&r, "aregoland_shopping_items", json!([]));
    let junk = json!([null, 5, "x", { "id": "" , "name": "a" }, { "id": "m:1" }, { "id": 7, "name": "b" }, { "id": "r:x", "name": "x", "origin": "recipe", "removed": true }]);
    let got = run(&mut r, true, "shopReceived", json!({ "payload": { "items": junk }, "scope": null }), json!({})).unwrap();
    assert_eq!(got, json!(false));
    assert_eq!(stored(&r, "aregoland_shopping_items").as_deref(), Some("[]"));
}

#[test]
fn a_mistagged_entry_writes_into_no_list() {
    let mut r = rig();
    seed(&r, "aregoland_shopping_items_id_p1", json!([]));
    seed(&r, "aregoland_shopping_items_id_p2", json!([]));
    let item = json!({ "id": "m:1", "key": "1", "name": "1", "origin": "manual", "boughtBy": [], "updatedAt": "2026-10-10T00:00:00.000Z" });
    for w in [
        json!({ "key": "p1|m:1", "identityId": "p2", "entry": item }),
        json!({ "key": "p2|m:9", "identityId": "p2", "entry": item }),
        json!({ "key": "|m:1", "identityId": "", "entry": item }),
    ] {
        let got = run(&mut r, true, "shopIdPotUpsert", json!({ "kind": "item", "entry": w }), json!({})).unwrap();
        assert_eq!(got, json!(false), "{w}");
    }
    assert_eq!(stored(&r, "aregoland_shopping_items_id_p1").as_deref(), Some("[]"));
    assert_eq!(stored(&r, "aregoland_shopping_items_id_p2").as_deref(), Some("[]"));
}

#[test]
fn a_sent_version_never_takes_a_newer_one_out() {
    let mut r = rig();
    let newer = json!([{ "items": [{ "id": "m:2" }], "members": [] }]);
    seed(&r, "aregoland_shopping_pending_room1", newer.clone());
    run(&mut r, true, "shopPendingRemove", json!({ "roomId": "room1", "sent": [{ "items": [{ "id": "m:1" }], "members": [] }] }), json!({})).unwrap();
    assert_eq!(stored(&r, "aregoland_shopping_pending_room1"), Some(newer.to_string()));
}
