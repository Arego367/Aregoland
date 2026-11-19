//! Attacks on the Menschen house rows (4458ab): a house above my age level
//! that I am not in brings neither its name nor a message line into the list,
//! a muted house shows no count, and hiding call buttons names each member once.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

fn rows(r: &mut Rig, spaces: Value, chats: Value, fails: Value, unseen: Value) -> Value {
    let t = r
        .ask("houseRows", json!({ "q": "rows", "spaces": spaces.to_string(), "chats": chats.to_string(), "fails": fails, "unseen": unseen, "textColor": [], "words": { "image": "Bild", "voice": "Sprachnachricht", "file": "Datei" } }))
        .unwrap();
    serde_json::from_str(t.as_str().unwrap()).unwrap()
}

#[test]
fn a_house_above_my_level_brings_nothing_in() {
    let mut r = rig();
    r.act("menschen", json!({ "op": "setRoom", "id": "S", "patch": "{\"showInMenschen\":true}" })).unwrap();
    let spaces = json!([{ "id": "S", "name": "Geheim", "channels": [{ "id": "c", "unreadCount": 3 }] }]);
    let chats = json!({ "c": [{ "id": "m", "channelId": "c", "authorName": "A", "text": "secret", "timestamp": "2026-11-01T10:00:00.000Z" }] });
    let out = rows(&mut r, spaces.clone(), chats.clone(), json!([true]), json!([0]));
    assert_eq!(out, json!([]));
    assert!(!out.to_string().contains("secret") && !out.to_string().contains("Geheim"));
    let shown = rows(&mut r, spaces, chats, json!([false]), json!([0]));
    assert_eq!(shown[0]["lastActivity"]["preview"], json!("A: secret"));
}

#[test]
fn a_muted_house_counts_nothing_and_an_unseen_one_counts_one() {
    let mut r = rig();
    r.act("menschen", json!({ "op": "setRoom", "id": "S", "patch": "{\"showInMenschen\":true,\"notifications\":\"muted\"}" })).unwrap();
    r.act("menschen", json!({ "op": "setRoom", "id": "T", "patch": "{\"showInMenschen\":true}" })).unwrap();
    let spaces = json!([{ "id": "S", "channels": [{ "id": "c", "unreadCount": 4 }] }, { "id": "T", "channels": [{ "id": "d" }] }]);
    let out = rows(&mut r, spaces, json!({}), json!([false, false]), json!([2, 3]));
    assert_eq!(out[0]["unreadCount"], json!(0));
    assert_eq!(out[1]["unreadCount"], json!(1));
}

#[test]
fn hidden_callers_each_once_and_only_where_hidden() {
    let mut r = rig();
    r.act("menschen", json!({ "op": "setRoom", "id": "S", "patch": "{\"hideCallButtons\":true}" })).unwrap();
    let spaces = json!([{ "id": "S", "members": [{ "deviceId": "a" }, { "deviceId": "a" }, { "deviceId": "" }] }, { "id": "T", "members": [{ "deviceId": "b" }] }]).to_string();
    assert_eq!(r.ask("houseRows", json!({ "q": "hidden", "spaces": spaces })).unwrap(), json!(["a"]));
}
