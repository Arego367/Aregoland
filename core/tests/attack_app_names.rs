//! Attacks on the app's name, room and recipient rules (4931c,
//! `core/src/cards/app/app_names.rs`). A device id never surfaces as a name
//! — not from the contact, the shared profile, a chat, the wire or the group
//! roster (forged); my own nickname never leaves the device (foreign); an
//! AL-ID never beats a real name, and a snapshot that is only the AL-ID is
//! no name (replayed); a blocked member and my own devices get nothing of
//! what I say; a stranger at a child under 12 is never let through and
//! never named with the frozen placeholder; a question stops for the facts
//! it lacks and reads nothing more once a name is found; long rosters read
//! in bounded time.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const ID: &str = "e1e1e1e1e1e1e1e1e1e1e1e1";
const OTHER: &str = "e2e2e2e2e2e2e2e2e2e2e2e2";

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn raw(m: &AppModel, q: &str, a: Value) -> Value {
    let t = m.query(Card::App, json!({ "names": { "q": q, "a": a.to_string() } })).unwrap();
    serde_json::from_str(t.as_str().unwrap()).unwrap()
}

fn v(m: &AppModel, q: &str, a: Value) -> Value {
    let out = raw(m, q, a);
    assert!(out.get("need").is_none(), "{q}: {out}");
    out["v"].clone()
}

fn facts(over: Value) -> Value {
    let mut f = json!({ "nick": null, "child": null, "contact": null, "shared": null, "chat": [], "identityName": "Ich", "alId": "AL-ICH",
        "ownDevices": [], "further": null, "furtherNick": null, "furtherAlId": null, "roster": null, "learned": null, "deviceRoster": null,
        "person": null, "contactIds": [], "member": null, "screened": true, "strangersOff": false });
    for (k, x) in over.as_object().unwrap() {
        f[k] = x.clone();
    }
    f
}

#[test]
fn a_device_id_is_never_a_name() {
    let m = core();
    let f = facts(json!({ "contact": { "displayName": OTHER }, "shared": { "displayName": ID, "nickname": " AC-12-34 " }, "chat": [{ "isGroup": false, "name": OTHER }] }));
    assert_eq!(v(&m, "known", json!({ "id": ID, "f": f })), Value::Null);
    let f = facts(json!({ "member": { "displayName": OTHER } }));
    assert_eq!(v(&m, "groupSender", json!({ "id": ID, "groupId": "g", "wire": ID, "me": "ME", "unknown": "?", "f": f })), json!("?"));
    assert_eq!(v(&m, "requestKnown", json!({ "id": ID, "displayName": OTHER, "f": facts(json!({})) })), Value::Null);
}

#[test]
fn my_nickname_stays_on_the_device() {
    let m = core();
    let f = facts(json!({ "nick": { "nickname": "Mausi" }, "contact": { "displayName": "Peter" } }));
    assert_eq!(v(&m, "known", json!({ "id": ID, "f": f })), json!("Mausi"));
    assert_eq!(v(&m, "known", json!({ "id": ID, "noNick": true, "f": f })), json!("Peter"), "a name that leaves the device");
    assert_eq!(v(&m, "peerName", json!({ "id": ID, "unknown": "?", "f": f })), json!("Peter"));
    let f = facts(json!({ "nick": { "nickname": "Mausi" } }));
    assert_eq!(v(&m, "childLock", json!({ "id": ID, "senderName": "", "unknown": "?", "f": f }))["name"], json!(""), "the guardians never learn my nickname");
}

#[test]
fn an_al_id_never_beats_a_name() {
    let m = core();
    let f = facts(json!({ "contact": { "displayName": ID, "alId": "AL-XY" }, "member": { "displayName": "Onkel Ben" } }));
    assert_eq!(v(&m, "groupSender", json!({ "id": ID, "groupId": "g", "me": "ME", "unknown": "?", "f": f })), json!("Onkel Ben"));
    assert_eq!(v(&m, "peerName", json!({ "id": ID, "wire": " AL-XY ", "unknown": "?", "f": f })), json!("AL-XY"), "a snapshot of the AL-ID falls back to the cascade");
    assert_eq!(v(&m, "hasLocalRow", json!({ "id": ID, "f": f })), json!(false), "an AL-ID alone is no row");
}

#[test]
fn nothing_i_say_reaches_a_blocked_member_or_my_own_devices() {
    let m = core();
    let members = json!([{ "deviceId": "ME" }, { "deviceId": "B" }, { "deviceId": "S" }, { "deviceId": "C" }]);
    let f = json!({ "blocked": [false, true, false, false], "ownPeer": [false, false, true, false] });
    let r = v(&m, "contentRecipients", json!({ "me": "ME", "members": members, "f": f }));
    assert_eq!(r, json!([{ "deviceId": "C", "roomId": "C:ME" }]));
    let r = v(&m, "groupRecipients", json!({ "me": "ME", "members": members, "f": f }));
    assert_eq!(r.as_array().unwrap().len(), 2, "my other device still gets the group's own frames");
}

#[test]
fn a_stranger_never_gets_through_to_a_young_child() {
    let m = core();
    assert_eq!(v(&m, "childLock", json!({ "id": ID, "senderName": "Bernd", "unknown": "?", "f": facts(json!({ "strangersOff": true })) })), json!(true));
    assert_eq!(v(&m, "childLock", json!({ "id": ID, "senderName": "?", "unknown": "?", "f": facts(json!({ "roster": "Ben" })) })), json!({ "name": "Ben" }), "the placeholder is no name");
    assert_eq!(v(&m, "childLock", json!({ "id": ID, "senderName": "?", "unknown": "?", "f": facts(json!({})) })), json!({ "name": "" }));
    assert_eq!(v(&m, "childLock", json!({ "id": ID, "senderName": "Bernd", "unknown": "?", "f": facts(json!({ "screened": false })) })), json!(false));
}

#[test]
fn a_question_reads_only_what_it_needs() {
    let m = core();
    assert_eq!(raw(&m, "known", json!({ "id": ID, "f": {} })), json!({ "need": ["nick", "child", "contact"] }));
    let early = raw(&m, "known", json!({ "id": ID, "f": { "nick": null, "child": null, "contact": { "displayName": "Peter" } } }));
    assert_eq!(early, json!({ "v": "Peter" }), "found at the contact: no shared profile, no chat read");
    assert_eq!(raw(&m, "known", json!({ "id": ID, "f": { "nick": null, "child": null, "contact": null } })), json!({ "need": ["shared", "chat"] }));
    assert_eq!(raw(&m, "canonicalRoom", json!({ "room": "kein-raum", "me": "ME", "f": {} })), json!({ "v": "kein-raum" }), "no peer: nothing read");
}

#[test]
fn long_rosters_read_in_bounded_time() {
    let m = core();
    let members: Vec<Value> = (0..20_000).map(|i| json!({ "deviceId": format!("{i:024x}") })).collect();
    let flags: Vec<bool> = (0..20_000).map(|i| i % 3 == 0).collect();
    let t0 = Instant::now();
    let r = v(&m, "contentRecipients", json!({ "me": "ME", "members": members, "f": { "blocked": flags, "ownPeer": flags } }));
    assert_eq!(r.as_array().unwrap().len(), 13_333);
    let chats: Vec<Value> = (0..20_000).map(|_| json!({ "isGroup": true, "name": "G" })).collect();
    assert_eq!(v(&m, "known", json!({ "id": ID, "f": facts(json!({ "chat": chats })) })), Value::Null);
    assert!(t0.elapsed() < Duration::from_secs(10), "{:?}", t0.elapsed());
}
