//! Attacks on the shared profile and the profiles' cards (5455): a contact
//! speaking for another, a replayed old profile bringing back a replaced
//! AL-ID, a bare device id or a withheld card as a name, an essay as a
//! nickname, a picture kept against its removal, an emptied name beside a
//! profile name taken as a deletion, a withdrawal sent twice.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

fn q(r: &Rig, v: Value) -> Value {
    r.ask("profileShare", v).unwrap()
}

#[test]
fn only_the_room_peer_speaks_and_a_replay_keeps_the_newer_al_id() {
    let r = rig();
    let sender = |p: Value, c: Value| q(&r, json!({ "q": "sender", "peer": p, "claimed": c }));
    assert_eq!(sender(json!("aaa"), json!("bbb")), json!(false), "a contact speaks for another");
    assert_eq!(sender(json!(null), json!("bbb")), json!(false), "no room peer, no speaker");
    assert_eq!(sender(json!(" "), json!(" ")), json!(false), "blank is nobody");
    assert_eq!(sender(json!("aaa "), json!("aaa")), json!(true));
    let al = |i: Value, k: Value, f: bool| q(&r, json!({ "q": "alId", "incoming": i, "known": k, "fresher": f }));
    assert_eq!(al(json!("AL-OLD-1"), json!("AL-NEW-2"), false), json!(null), "a replay brings back the replaced AL-ID");
    assert_eq!(al(json!("AL-NEW-2"), json!("AL-OLD-1"), true), json!("AL-NEW-2"));
    assert_eq!(al(json!("AL-A-1"), json!(null), false), json!("AL-A-1"), "none known: any age counts");
    assert_eq!(al(json!(null), json!(null), true), json!(null), "a broken form is never taken");
}

#[test]
fn a_card_names_no_device_and_a_withheld_card_empties() {
    let r = rig();
    let known = json!({ "identityId": "p", "deviceId": "x", "displayName": "Xaver", "cardAt": "2026-10-01T00:00:00.000Z", "alId": "AL-X-1" }).to_string();
    let row = json!({ "name": "Xaver", "avatarUrl": "data:a" }).to_string();
    let apply = |share: Value, fresher_stamp: f64| {
        q(&r, json!({ "q": "cardApply", "known": known, "share": share.to_string(), "alId": null, "shareAt": fresher_stamp, "knownAt": 10.0, "row": row }))
    };
    let p = apply(json!({ "profile": { "displayName": "a1a1a1a1a1a1a1a1a1a1a1a1" }, "updatedAt": "t" }), 20.0);
    assert!(p["chat"].is_null(), "a bare device id became the name: {p}");
    let p = apply(json!({ "profile": { "withheld": ["personal"], "displayName": "Secret", "avatarBase64": "data:s" }, "updatedAt": "t" }), 20.0);
    let chat: Value = serde_json::from_str(p["chat"].as_str().unwrap()).unwrap();
    assert_eq!(chat, json!({ "name": "", "avatarUrl": "" }), "a withheld card left name or picture");
    let contact: Value = serde_json::from_str(p["contact"].as_str().unwrap()).unwrap();
    assert_eq!(contact["displayName"], json!(""));
    let p = apply(json!({ "profile": { "displayName": "Old" }, "updatedAt": "t" }), 5.0);
    assert_eq!(p["fresher"], json!(false));
    assert!(p["contact"].is_null() && p["chat"].is_null(), "an older card turned the name back: {p}");
}

#[test]
fn a_nickname_is_short_and_a_removed_picture_goes() {
    let r = rig();
    let record = json!({ "id": "p", "nickname": "Pia", "avatar": "data:a" }).to_string();
    let edit = |card: Value| q(&r, json!({ "q": "cardEdit", "record": record, "card": card.to_string() }));
    assert_eq!(edit(json!({ "nickname": "x".repeat(61) })), json!({ "take": false }), "an essay as a nickname");
    assert_eq!(edit(json!({ "nickname": "   " })), json!({ "take": false }));
    assert_eq!(edit(json!({ "nickname": " Pia " })), json!({ "same": true }));
    let c = edit(json!({ "avatar": "" }));
    assert_eq!(serde_json::from_str::<Value>(c["card"].as_str().unwrap()).unwrap(), json!({ "nickname": "Pia", "avatar": null }), "an emptied picture is kept");
    let bindings = json!([{ "identityId": "p", "kind": "haus", "ref": "h1" }, { "identityId": "o", "kind": "haus", "ref": "h2" }, { "identityId": "p", "kind": "kreis", "ref": "k" }]).to_string();
    assert_eq!(q(&r, json!({ "q": "cardHouses", "identity": "p", "bindings": bindings })), json!(["h1"]), "another identity's Haus or a Kreis told");
}

#[test]
fn my_profile_keeps_its_name_and_drops_a_removed_picture() {
    let r = rig();
    let prev = json!({ "firstName": "Anna", "avatarBase64": "data:old" }).to_string();
    let apply = |v: Value| q(&r, json!({ "q": "ownApply", "value": v.to_string(), "previous": prev }));
    let p = apply(json!({ "firstName": "Anna", "avatarBase64": null, "displayName": "" }));
    assert_eq!(p["takeName"], json!(false), "an emptied name beside a first name was taken as a deletion");
    let w: Value = serde_json::from_str(p["writes"][0].as_str().unwrap()).unwrap();
    assert_eq!(w["avatarBase64"], json!(null), "a removed picture stayed");
    let p = apply(json!({ "firstName": " ", "lastName": "", "displayName": "" }));
    assert_eq!(p["takeName"], json!(true));
    let p = apply(json!({ "firstName": "Anna", "avatarBase64": "data:new" }));
    let first: Value = serde_json::from_str(p["writes"][0].as_str().unwrap()).unwrap();
    assert_eq!(first["avatarBase64"], json!("data:old"), "the core data went first with the new picture");
    assert_eq!(p["writes"].as_array().unwrap().len(), 2);
    assert_eq!(q(&r, json!({ "q": "ownApply", "value": "null", "previous": prev })), json!({ "clear": true }));
    assert_eq!(q(&r, json!({ "q": "ownClear", "withdrawn": true, "nameCleared": false })), json!({ "mark": false, "dispatch": false }), "a withdrawal sent twice");
    assert_eq!(q(&r, json!({ "q": "ownClear", "withdrawn": false, "nameCleared": false })), json!({ "mark": true, "dispatch": true }));
}
