//! Attacks on the house sync merges (4007a, `core/src/cards/house/sync/merges.rs`):
//! what a hostile member or a stranger can put into a received house state —
//! eternal and over-long activity stamps, a forged preview and unread count,
//! a sender without the right reshaping or adding channels, a replayed or
//! forged house version, a guest or stranger payload posing as a deletion,
//! reports for a role I do not carry (and a forged copy of one I hold), a
//! replayed post that would wipe votes and comments, an old room copy. Each
//! asserts the safe outcome.

mod house_sync_rig;

use std::sync::atomic::Ordering;

use house_sync_rig::*;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z
const NOW_ISO: &str = "2026-10-21T12:00:00.000Z";
const CAP_ISO: &str = "2026-10-21T12:05:00.000Z"; // now + 5 min
const SOON: &str = "2026-10-21T12:04:00.000Z";
const PAST: &str = "2026-10-20T12:00:00.000Z";
const OLDER: &str = "2026-10-19T12:00:00.000Z";
const OLDEST: &str = "2026-10-11T12:00:00.000Z";
const Y9999: &str = "9999-12-31T23:59:59.999Z";

/// One sync question with JSON arguments; the answer as a value.
fn q(op: &str, args: Value) -> Value {
    let r = rig();
    r.now.store(NOW, Ordering::SeqCst);
    let mut m = Map::new();
    for (k, v) in args.as_object().unwrap() {
        m.insert(k.clone(), Value::String(v.to_string()));
    }
    // V8's answer for the one stamp beyond the rig's ISO form.
    let st = json!({ "dates": { "+275760-09-13T00:00:00.000Z": 8.64e15 } });
    match ask(&r, &st, op, m).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => v,
    }
}

fn by_id<'a>(list: &'a Value, id: &str) -> Option<&'a Value> {
    list.as_array().unwrap().iter().find(|x| x["id"] == id)
}

fn members() -> Value {
    json!([
        { "deviceId": "f", "role": "founder", "roles": ["founder"] },
        { "deviceId": "a", "role": "admin", "roles": ["admin"] },
        { "deviceId": "me", "role": "guest" },
    ])
}

/// A stamp far in the future is clamped to now + 5 min (the unread dot cannot
/// be pinned on); an over-long or unparsable one is ignored.
#[test]
fn eternal_and_over_long_stamps_are_cut() {
    let local = json!([{ "id": "c1", "name": "#c1", "lastMessageTime": PAST, "createdAt": OLDEST }]);
    let long = format!("{NOW_ISO}{}", " ".repeat(17)); // 41 units, parses
    let remote = json!([
        { "id": "c1", "lastMessageTime": Y9999 },
        { "id": "c2", "name": "#c2", "lastMessageTime": long },
        { "id": "c3", "name": "#c3", "lastMessageTime": "+275760-09-13T00:00:00.000Z" },
    ]);
    let out = q("mergeSpaceChannels", json!({ "local": local, "remote": remote, "nowMs": NOW }));
    assert_eq!(by_id(&out, "c1").unwrap()["lastMessageTime"], CAP_ISO);
    assert!(by_id(&out, "c2").unwrap().get("lastMessageTime").is_none(), "{out}");
    assert_eq!(by_id(&out, "c3").unwrap()["lastMessageTime"], CAP_ISO);
    // The activity-only merge clamps the same way; an over-long stamp keeps mine.
    let out = q("mergeChannelActivityOnly", json!({ "local": local, "remote": [{ "id": "c1", "lastMessageTime": long }], "nowMs": NOW }));
    assert_eq!(out[0]["lastMessageTime"], PAST);
    assert_eq!(q("laterChannelActivity", json!({ "local": PAST, "incoming": Y9999, "nowMs": NOW })), CAP_ISO);
}

/// The preview of a channel never comes from the line, and a held channel
/// keeps its own unread count.
#[test]
fn forged_preview_and_unread_count_are_not_taken() {
    let local = json!([{ "id": "c1", "name": "#c1", "lastMessage": "hallo", "unreadCount": 2, "createdAt": OLDEST }]);
    let remote = json!([
        { "id": "c1", "name": "#c1", "lastMessage": "Klick hier: evil.example", "unreadCount": 999 },
        { "id": "c2", "name": "#c2", "lastMessage": "Klick hier: evil.example" },
    ]);
    let out = q("mergeSpaceChannels", json!({ "local": local, "remote": remote, "nowMs": NOW }));
    let c1 = by_id(&out, "c1").unwrap();
    assert_eq!(c1["lastMessage"], "hallo");
    assert_eq!(c1["unreadCount"], 2);
    let c2 = by_id(&out, "c2").unwrap();
    assert!(c2.get("lastMessage").is_none(), "{c2}");
    assert_eq!(c2["unreadCount"], 0);
}

/// A sender who may not change the channels adds none and reshapes none —
/// neither top-level nor inside a room; only held stamps move forward.
#[test]
fn activity_only_sender_cannot_add_or_reshape() {
    let local = json!([{ "id": "c1", "name": "#c1", "readRoles": ["admin"], "lastMessageTime": OLDER }]);
    let remote = json!([
        { "id": "c1", "name": "#offen", "readRoles": ["guest"], "isGlobal": true, "lastMessageTime": PAST },
        { "id": "evil", "name": "#evil", "isGlobal": true, "lastMessageTime": NOW_ISO },
    ]);
    let out = q("mergeChannelActivityOnly", json!({ "local": local, "remote": remote, "nowMs": NOW }));
    assert_eq!(out, json!([{ "id": "c1", "name": "#c1", "readRoles": ["admin"], "lastMessageTime": PAST }]));
    let rooms = json!([{ "id": "r1", "name": "R", "memberIds": ["f"], "channels": local }]);
    let inc = json!([
        { "id": "r1", "name": "Übernommen", "memberIds": ["x"], "channels": remote },
        { "id": "r-evil", "name": "Fremd", "channels": [] },
    ]);
    let out = q("mergeRoomChannelActivityOnly", json!({ "local": rooms, "remote": inc, "nowMs": NOW }));
    assert_eq!(out.as_array().unwrap().len(), 1);
    assert_eq!(out[0]["name"], "R");
    assert_eq!(out[0]["memberIds"], json!(["f"]));
    assert_eq!(out[0]["channels"], json!([{ "id": "c1", "name": "#c1", "readRoles": ["admin"], "lastMessageTime": PAST }]));
}

/// A replayed (equal or older) version deletes nothing; a forged version
/// (huge, negative, fractional, text) deletes nothing and leaves `seen`; a
/// member without the right never uses up the founder's step.
#[test]
fn replayed_or_forged_versions_delete_nothing() {
    let gate = |inc: Value, may: bool| {
        q("listDeletionGate", json!({ "args": { "seen": { "channels": 7, "rooms": 7 }, "localVersion": 7, "incomingVersion": inc, "mayChannels": may, "mayRooms": may } }))
    };
    for inc in [json!(7), json!(6), json!(0), json!(1e300), json!(-1), json!(7.5), json!("8"), json!(null)] {
        let g = gate(inc.clone(), true);
        assert_eq!((g["channels"].clone(), g["rooms"].clone()), (json!(false), json!(false)), "{inc}: {g}");
        assert!(g["seen"]["channels"].as_f64().unwrap() <= 7.0, "{inc}: {g}");
    }
    let g = gate(json!(100), false);
    assert_eq!(g, json!({ "channels": false, "rooms": false, "seen": { "channels": 7, "rooms": 7 } }));
    // Control: the authorised newer step does delete.
    assert_eq!(gate(json!(8), true)["channels"], true);
}

/// Deletion is read only from a member payload for me, from an entry the
/// sender would have sent me, created before the sender's change (capped at
/// now): a stranger's or guest payload, an eternal change stamp, a channel
/// filtered away for me or one without a creation stamp delete nothing.
#[test]
fn guest_or_stranger_payload_deletes_nothing() {
    let local = json!([
        { "id": "old", "isGlobal": true, "createdAt": OLDEST },
        { "id": "fresh", "isGlobal": true, "createdAt": SOON },
        { "id": "admins", "readRoles": ["admin"], "createdAt": OLDEST },
        { "id": "nostamp", "isGlobal": true },
    ]);
    let removed = |members: Value, changed: &str, auth: bool| {
        q("channelsRemovedBySync", json!({ "args": {
            "localChannels": local, "localRooms": [], "incomingChannels": [], "incomingRooms": [],
            "incomingMembers": members, "myDeviceId": "me", "founderId": "f", "senderChangedAt": changed,
            "channelsAuthoritative": auth, "roomsAuthoritative": auth, "nowMs": NOW }, "nowMs": NOW }))
    };
    let none = json!({ "channelIds": [], "roomIds": [] });
    // A payload whose roster lacks me (guest payload, stranger), or a forged roster entry without a device id.
    let stranger = json!([{ "deviceId": "f", "role": "founder" }, { "role": "guest", "id": "me" }]);
    assert_eq!(removed(stranger, PAST, true), none);
    // Not authoritative (sender without the right, or a replay).
    assert_eq!(removed(members(), PAST, false), none);
    // An eternal change stamp is capped at now: what was made since stays.
    assert_eq!(removed(members(), Y9999, true), json!({ "channelIds": ["old"], "roomIds": [] }));
    // Control: only the old public channel goes; admins-only, fresh and unstamped stay.
    assert_eq!(removed(members(), PAST, true), json!({ "channelIds": ["old"], "roomIds": [] }));
    // The same through syncLeavesDeletionsOpen: a non-authorised newer sync leaves it open, an older one does not.
    let leaves = |newer: bool| {
        q("syncLeavesDeletionsOpen", json!({ "args": {
            "localChannels": local, "localRooms": [], "incomingChannels": [], "incomingRooms": [],
            "incomingMembers": members(), "myDeviceId": "me", "founderId": "f", "senderChangedAt": PAST,
            "mayChannels": false, "mayRooms": false, "strictlyNewer": newer, "nowMs": NOW }, "nowMs": NOW }))
    };
    assert_eq!(leaves(true), json!(true));
    assert_eq!(leaves(false), json!(false));
}

/// Reports belong only to their target role: one for a role I do not carry
/// never lands nor is announced; a forged copy of a held report cannot
/// rewrite it; malformed entries are dropped.
#[test]
fn reports_for_other_roles_never_land() {
    let local = json!([{ "id": "r1", "targetRoleId": "guest", "note": "echt" }]);
    let remote = json!([
        { "id": "r1", "targetRoleId": "guest", "note": "gefälscht" },
        { "id": "r2", "targetRoleId": "admin", "reporter": "kind", "preview": "Kind-Daten" },
        { "id": "r3", "targetRoleId": "guest" },
        { "id": 4, "targetRoleId": "guest" },
        { "id": "r5" },
        null,
    ]);
    let out = q("mergeIncomingReports", json!({ "local": local, "remote": remote, "myDeviceId": "me", "members": members() }));
    assert_eq!(out["reports"], json!([{ "id": "r1", "targetRoleId": "guest", "note": "echt" }, { "id": "r3", "targetRoleId": "guest" }]));
    assert_eq!(out["added"], json!([{ "id": "r3", "targetRoleId": "guest" }]));
}

/// A replayed or trimmed post never erases votes, comments or answers, and a
/// forged copy of a held comment does not rewrite it.
#[test]
fn replayed_post_cannot_erase() {
    let local = json!([{ "id": "p", "title": "t", "createdAt": OLDER, "upvotes": ["f", "a"],
        "comments": [{ "id": "c1", "text": "echt", "createdAt": OLDER }], "rsvp": { "f": "yes" } }]);
    let remote = json!([{ "id": "p", "title": "t", "createdAt": OLDER, "upvotes": [],
        "comments": [{ "id": "c1", "text": "gefälscht", "createdAt": OLDER }] }]);
    let out = q("mergeSpacePosts", json!({ "local": local, "remote": remote }));
    assert_eq!(out[0]["upvotes"], json!(["f", "a"]));
    assert_eq!(out[0]["comments"], json!([{ "id": "c1", "text": "echt", "createdAt": OLDER }]));
    assert_eq!(out[0]["rsvp"], json!({ "f": "yes" }));
    // An empty or absent remote list removes nothing ("unchanged").
    assert_eq!(q("mergeSpacePosts", json!({ "local": local, "remote": [] })), Value::Null);
}

/// An old copy of a room does not take its fields back, removes no member and
/// no channel, and an older folder choice does not beat a newer one.
#[test]
fn old_room_copy_takes_nothing_back() {
    let local = json!([{ "id": "r1", "name": "Neu", "createdAt": PAST, "memberIds": ["f", "me"],
        "channels": [{ "id": "c1", "name": "#c1" }], "cloudFolderId": "neu", "cloudFolderSetAt": PAST }]);
    let remote = json!([{ "id": "r1", "name": "Alt", "createdAt": OLDER, "memberIds": [],
        "channels": [], "cloudFolderId": "zzz-alt", "cloudFolderSetAt": OLDER }]);
    let out = q("mergeSpaceRooms", json!({ "local": local, "remote": remote }));
    assert_eq!(out[0]["name"], "Neu");
    assert_eq!(out[0]["memberIds"], json!(["f", "me"]));
    assert_eq!(out[0]["channels"][0]["id"], "c1");
    assert_eq!(out[0]["cloudFolderId"], "neu");
    assert_eq!(out[0]["cloudFolderSetAt"], PAST);
}
