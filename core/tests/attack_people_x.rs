//! Attacks on card 4's Menschen lists (3882x). The gates decide whose packet,
//! request and call reach me, the list decides which row a tap opens — so a
//! claim never counts where proof is asked: a device a contact merely lists is
//! no known sender and folds no row (1650: Mallory listing Bea's silent
//! device must neither pass the gate nor take Bea's row, unread count and
//! preview), a blocked id stays out of the list and its calls are dropped even
//! when it is a contact, a further own identity knows only its own contacts.
//! The list never shows a group, a blocked id, my own devices, a hidden
//! identity's row or a bare device id as a name; a row waiting for my answer
//! shows in every tab and a gone house never hides the others; an old „all"
//! never turns into a choice that wakes for every chat, and at a device's
//! first sync „block" wins. The wire refuses what it does not know.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const BEA: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";
const BEA2: &str = "b2b2b2b2b2b2b2b2b2b2b2b2";
const MAL: &str = "c1c1c1c1c1c1c1c1c1c1c1c1";
const SIS: &str = "d1d1d1d1d1d1d1d1d1d1d1d1";

fn contacts(r: &Rig, ids: &[&str]) {
    let list: Vec<Value> = ids.iter().map(|id| json!({ "deviceId": id, "displayName": format!("K {}", &id[..4]), "publicKeyJwk": { "kty": "EC" }, "addedAt": "2026-10-20T12:00:00.000Z" })).collect();
    r.raw("aregoland_contacts", &json!(json!(list).to_string()));
}

fn chats(r: &Rig, rows: Value) {
    r.raw("aregoland_chats", &json!(rows.to_string()));
}

fn chat(id: &str, unread: u32, sort: i64) -> Value {
    json!({ "id": id, "name": format!("Chat {}", &id[..4]), "avatarUrl": "", "isGroup": false, "lastMessage": format!("von {}", &id[..4]), "time": "", "sortKey": sort, "unreadCount": unread, "roomId": format!("{ME}:{id}") })
}

/// A gate, answering the core's questions: `persons` = the gathered rosters.
fn gate(r: &Rig, kind: &str, id: &str, further: Value, can_self: bool, rosters: Value) -> bool {
    let mut q = json!({ "q": "gate", "kind": kind, "id": id, "me": ME, "self": true, "further": further });
    loop {
        let a = r.ask("menschen", q.clone()).unwrap();
        match a.get("need").and_then(Value::as_str) {
            None => return a.as_bool().unwrap(),
            Some("persons") => {
                q["rosters"] = json!(rosters.to_string());
                q["verbund"] = json!("[]");
                q["pairs"] = json!("[]");
            }
            Some(_) => q["canSelf"] = json!(can_self),
        }
    }
}

/// The list, answering every question; hidden rows as given.
fn list(r: &Rig, g: Value, hidden: &[&str]) -> Vec<Value> {
    let mut base = json!({ "calls": [], "seen": {}, "shared": {}, "deleted": [], "children": [], "pending": [], "own": [ME], "rooms": [], "texts": { "deletedAccount": "X", "contactRequestPreview": "R", "pendingSharePreview": "P" }, "persons": { "rosters": [], "verbund": [], "pairs": [] } });
    for (k, v) in g.as_object().unwrap() {
        base[k] = v.clone();
    }
    let (mut names, mut reqs, mut prevs, mut hid): (Vec<Value>, Vec<Value>, Vec<Value>, Option<Vec<String>>) = (vec![], vec![], vec![], None);
    loop {
        let mut q = json!({ "q": "build", "g": base.to_string(), "me": ME, "names": json!(names).to_string(), "requests": json!(reqs).to_string(), "previews": json!(prevs).to_string() });
        if let Some(h) = &hid {
            q["hidden"] = json!(json!(h).to_string());
        }
        let a = r.ask("list", q).unwrap();
        let Some(need) = a.get("need") else { return serde_json::from_str(a.as_str().unwrap()).unwrap() };
        for id in need["names"].as_array().unwrap() {
            names.push(json!([id, "Unbekannt"]));
        }
        for q in need["requests"].as_array().unwrap() {
            reqs.push(json!([q, "Anfrage"]));
        }
        for p in need["previews"].as_array().unwrap() {
            prevs.push(json!([p, "Empfohlen"]));
        }
        let h: Vec<String> = need["hidden"].as_array().unwrap().iter().map(s).filter(|x| hidden.contains(&x.as_str())).collect();
        if !need["hidden"].as_array().unwrap().is_empty() {
            hid = Some(h);
        }
    }
}

fn ids(rows: &[Value]) -> Vec<String> {
    rows.iter().map(|e| s(&e["id"])).collect()
}

#[test]
fn a_claimed_device_never_passes_a_gate() {
    let mut r = rig();
    contacts(&r, &[MAL]);
    r.act("menschen", json!({ "op": "setUnknown", "value": "block" })).unwrap();
    // Mallory lists Bea's silent device — signed by him, attested for nothing of hers.
    let claimed = json!([{ "knownDeviceId": MAL, "devices": [{ "deviceId": MAL }, { "deviceId": BEA2 }], "attestedIds": [MAL] }]);
    assert!(gate(&r, "unknown", BEA2, Value::Null, false, claimed.clone()));
    assert!(gate(&r, "dropUnknown", BEA2, Value::Null, false, claimed.clone()));
    assert!(gate(&r, "dropIncoming", BEA2, Value::Null, false, claimed));
    // Proven, it is Mallory's device and known.
    let proven = json!([{ "knownDeviceId": MAL, "devices": [{ "deviceId": MAL }, { "deviceId": BEA2 }], "attestedIds": [MAL, BEA2] }]);
    assert!(!gate(&r, "unknown", BEA2, Value::Null, false, proven));
}

#[test]
fn a_blocked_contact_and_a_further_identity_never_pass() {
    let mut r = rig();
    contacts(&r, &[BEA]);
    r.raw("aregoland_blocked", &json!(json!([BEA]).to_string()));
    assert!(gate(&r, "dropIncoming", BEA, Value::Null, true, json!([])), "a blocked contact's call is dropped");
    assert!(gate(&r, "dropIncoming", "", Value::Null, true, json!([])), "no sender, no call");
    // Seen from a further own identity, the page's contact is a stranger.
    r.raw("aregoland_blocked", &json!("[]"));
    assert!(gate(&r, "unknown", BEA, json!(false), false, json!([])));
    assert!(!gate(&r, "unknown", MAL, json!(true), false, json!([])));
    // A stranger's call needs both the self-unlock and the calls switch (4936o).
    r.act("contacts", json!({ "op": "heal" })).ok();
    r.raw("aregoland_unknown_call_policy", &json!("allow"));
    assert!(gate(&r, "dropIncoming", MAL, Value::Null, false, json!([])));
    assert!(!gate(&r, "dropIncoming", MAL, Value::Null, true, json!([])));
    let _ = &mut r;
}

#[test]
fn a_claimed_device_never_takes_a_row() {
    let r = rig();
    contacts(&r, &[MAL, BEA2]);
    chats(&r, json!([chat(MAL, 0, 100), chat(BEA2, 7, 200)]));
    let claimed = json!({ "rosters": [{ "knownDeviceId": MAL, "devices": [{ "deviceId": MAL }, { "deviceId": BEA2 }], "attestedIds": [MAL] }], "verbund": [], "pairs": [] });
    let rows = list(&r, json!({ "persons": claimed }), &[]);
    assert_eq!(ids(&rows), vec![MAL, BEA2]);
    let bea = rows.iter().find(|e| e["id"] == BEA2).unwrap();
    assert_eq!(bea["unreadCount"], json!(7));
    assert_eq!(rows.iter().find(|e| e["id"] == MAL).unwrap()["unreadCount"], json!(0));
}

#[test]
fn the_list_shows_no_group_blocked_own_hidden_or_bare_id() {
    let r = rig();
    contacts(&r, &[BEA, MAL]);
    let mut grp = chat("group-x", 3, 300);
    grp["isGroup"] = json!(true);
    let mut bare = chat(BEA, 0, 100);
    bare["name"] = json!(BEA);
    chats(&r, json!([grp, bare, chat(SIS, 1, 50), chat(&format!("{MAL}@id9"), 1, 60)]));
    r.raw("aregoland_blocked", &json!(json!([MAL]).to_string()));
    let rows = list(&r, json!({ "own": [ME, SIS], "shared": { BEA: { "displayName": BEA2, "nickname": "" } } }), &[&format!("{MAL}@id9")]);
    assert_eq!(ids(&rows), vec![BEA]);
    // The shared name is itself a device id: the safety net names the row.
    assert_eq!(rows[0]["name"], json!("Unbekannt"));
}

#[test]
fn a_waiting_row_shows_in_every_tab_and_a_gone_house_hides_none() {
    let r = rig();
    let wait = json!({ "id": BEA, "kind": "person", "contactRequest": true });
    for f in [json!({ "kinds": ["room"], "categories": [], "roomIds": [] }), json!({ "kinds": [], "categories": ["family"], "roomIds": [] })] {
        assert_eq!(r.ask("menschen", json!({ "q": "match", "entry": wait.to_string(), "filter": f.to_string() })).unwrap(), json!(true));
    }
    let house = json!({ "id": "space-2", "kind": "room" });
    let gone = json!({ "kinds": [], "categories": [], "roomIds": ["space-1"] });
    assert_eq!(r.ask("menschen", json!({ "q": "match", "entry": house.to_string(), "filter": gone.to_string(), "live": "[\"space-2\"]" })).unwrap(), json!(true));
}

#[test]
fn an_old_all_never_becomes_a_choice() {
    let mut r = rig();
    r.raw("aregoland_room_floating", &json!(json!({ "space-1": { "notifications": "all", "showInMenschen": true } }).to_string()));
    let room = |r: &Rig| serde_json::from_str::<Value>(r.ask("menschen", json!({ "q": "room", "id": "space-1" })).unwrap().as_str().unwrap()).unwrap();
    assert_eq!(room(&r)["notifications"], json!("mentions"));
    r.act("menschen", json!({ "op": "setRoom", "id": "space-1", "patch": json!({ "hideCallButtons": true }).to_string() })).unwrap();
    assert_eq!(room(&r)["notifications"], json!("mentions"));
    assert_eq!(room(&r)["modeChosen"], json!(false));
    // An unknown mode is the default, never „all".
    r.act("menschen", json!({ "op": "setRoom", "id": "space-1", "patch": json!({ "notifications": "everything" }).to_string() })).unwrap();
    assert_eq!(room(&r)["notifications"], json!("mentions"));
}

#[test]
fn at_the_first_sync_block_wins() {
    let mut r = rig();
    r.act("menschen", json!({ "op": "setUnknown", "value": "block" })).unwrap();
    let a = r.act("menschen", json!({ "op": "applyUnknown", "value": "\"allow\"" })).unwrap();
    assert_eq!(a["set"], json!(false));
    assert_eq!(r.ask("menschen", json!({ "q": "unknownSetting" })).unwrap(), json!("block"));
    for bad in ["\"ALLOW\"", "5", "null", "{}"] {
        assert_eq!(r.act("menschen", json!({ "op": "applyUnknown", "value": bad })).unwrap()["set"], json!(false), "{bad}");
    }
}

#[test]
fn the_wire_refuses_what_it_does_not_know() {
    let mut r = rig();
    for bad in [
        json!({ "q": "gate", "kind": "anything", "id": BEA, "self": true }),
        json!({ "q": "gate", "kind": "unknown", "id": BEA, "self": "yes" }),
        json!({ "q": "gate", "kind": "unknown", "id": BEA, "self": true, "further": "yes" }),
        json!({ "q": "match", "entry": "{}", "filter": "{}", "live": "{}" }),
        json!({ "q": "tabs", "extra": 1 }),
    ] {
        assert!(r.ask("menschen", bad.clone()).is_err(), "{bad}");
    }
    assert!(r.ask("list", json!({ "q": "build", "g": "not json" })).is_err());
    assert!(r.ask("list", json!({ "q": "build", "g": "{}", "names": "[[1,2]]" })).is_err());
    assert!(r.act("menschen", json!({ "op": "setGroup", "id": "g", "patch": "not json" })).is_err());
}
