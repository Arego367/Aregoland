//! Attacks on where a tapped notification leads (4454ay, card 0's part
//! `delivery`): targets from outside that try to smuggle fields or reach a
//! channel without its house, tags that are not base64url, a reservation that
//! another chat or an old message tries to redeem, a tap number replayed,
//! an old unread chat that tries to catch a coarse tap, shapes the face does
//! not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: f64 = 1_800_000_000_000.0;

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Result<Value, ()> {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

fn act(m: &mut AppModel, a: Value) -> Result<Value, ()> {
    match m.act(Card::App, json!({ "delivery": a })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

fn decode(m: &AppModel, raw: Value) -> Value {
    ask(m, json!({ "q": "ntDecode", "raw": raw.to_string(), "form": "value" })).unwrap()
}

/// Only the known fields of the known screens survive; a channel or wish needs its house.
#[test]
fn a_target_keeps_only_what_it_may() {
    let m = model();
    assert_eq!(decode(&m, json!({ "screen": "chat", "chatId": "c", "sender": "x", "text": "geheim" })), json!({ "screen": "chat", "chatId": "c" }));
    assert_eq!(decode(&m, json!({ "screen": "spaces", "channelId": "ch", "wishId": "w" })), json!({ "screen": "spaces" }));
    assert_eq!(decode(&m, json!({ "screen": "calendar", "date": "2026-1-14", "eventId": 7 })), json!({ "screen": "calendar" }));
    assert_eq!(decode(&m, json!({ "screen": "calendar", "date": "2026-11-14x" })), json!({ "screen": "calendar" }));
    assert_eq!(decode(&m, json!({ "screen": "kreis", "kids": 1 })), json!({ "screen": "kreis" }));
    assert_eq!(decode(&m, json!({ "screen": "Chat", "chatId": "c" })), Value::Null);
    assert_eq!(decode(&m, json!({ "screen": ["chat"] })), Value::Null);
    assert_eq!(decode(&m, json!("{\"screen\":\"family\"}")), Value::Null, "a text in an object's place is not parsed twice");
    // text form: parsed once, nothing past the JSON
    assert_eq!(ask(&m, json!({ "q": "ntDecode", "raw": "{\"screen\":\"family\"} x", "form": "text" })).unwrap(), Value::Null);
    assert_eq!(ask(&m, json!({ "q": "ntDecode", "raw": "\"{\\\"screen\\\":\\\"family\\\"}\"", "form": "text" })).unwrap(), Value::Null);
}

/// The wake's chat tags only as base64url of 8–64 characters; a nonce and one to four tags.
#[test]
fn chat_tags_are_checked() {
    let m = model();
    let plain = json!({ "screen": "messages" });
    for (cn, ct) in [("abcdefgh", "tag1234/"), ("abcdefg", "tag12345"), ("abcdefgh=", "tag12345"), ("abcdefgh", ""), ("abcdefgh", "a1b2c3d4.e5f6g7h8.i9j0k1l2.m3n4o5p6.q7r8s9t0"), ("äbcdefgh", "tag12345")] {
        assert_eq!(decode(&m, json!({ "screen": "messages", "cn": cn, "ct": ct })), plain, "{cn} {ct}");
    }
    assert_eq!(decode(&m, json!({ "screen": "messages", "cn": "abcdefgh", "ct": "tag12345.<script>" })), json!({ "screen": "messages", "cn": "abcdefgh", "ct": ["tag12345"] }));
}

/// A reservation is redeemed once, by its own chat, inside its window — and the window is counted from the tap.
#[test]
fn a_reservation_is_redeemed_once_by_its_own() {
    let mut m = model();
    act(&mut m, json!({ "op": "ntNote", "target": "{\"screen\":\"chat\",\"chatId\":\"anna\"}", "now": T0 })).unwrap();
    let other = act(&mut m, json!({ "op": "ntClaim", "chat": "bernd", "now": T0 + 1000.0 })).unwrap();
    assert_eq!(other["claimed"], false);
    assert_eq!(other["probe"]["outcome"], "other-chat");
    assert_eq!(act(&mut m, json!({ "op": "ntClaim", "chat": "anna", "now": T0 + 30_000.0 })).unwrap()["claimed"], true, "the window's edge still counts");
    assert_eq!(act(&mut m, json!({ "op": "ntClaim", "chat": "anna", "now": T0 + 30_001.0 })).unwrap()["claimed"], false, "once");
    // a coarse one: any message, but only within 180 s
    act(&mut m, json!({ "op": "ntNote", "target": "{\"screen\":\"messages\"}", "now": T0 })).unwrap();
    let late = act(&mut m, json!({ "op": "ntClaim", "chat": "x", "now": T0 + 180_001.0 })).unwrap();
    assert_eq!((late["claimed"].clone(), late["probe"]["outcome"].clone()), (json!(false), json!("expired")));
    // a new intent clears it
    act(&mut m, json!({ "op": "ntNote", "target": "{\"screen\":\"messages\"}", "now": T0 })).unwrap();
    assert_eq!(act(&mut m, json!({ "op": "ntNote", "target": "{\"screen\":\"spaces\"}", "now": T0 + 1.0 })).unwrap(), Value::Null);
    assert_eq!(act(&mut m, json!({ "op": "ntClaim", "chat": "x", "now": T0 + 2.0 })).unwrap()["claimed"], false);
    // a Kreis tap: once, within 30 s
    act(&mut m, json!({ "op": "ntNote", "target": "{\"screen\":\"kreis\"}", "now": T0 })).unwrap();
    assert_eq!(act(&mut m, json!({ "op": "ntCircle", "now": T0 + 30_001.0 })).unwrap(), false);
    assert_eq!(act(&mut m, json!({ "op": "ntCircle", "now": T0 + 1.0 })).unwrap(), false, "spent by the late look");
}

/// A settled tap number is a duplicate however the target reads; only a readable target is taken.
#[test]
fn a_tap_number_counts_once() {
    let m = model();
    let v = |d: bool, tid: Value, last: Value| ask(&m, json!({ "q": "ntVerdict", "decoded": d, "tid": tid, "last": last })).unwrap();
    assert_eq!(v(true, json!(7), json!(7)), "duplicate");
    assert_eq!(v(false, json!(7), json!(7)), "duplicate");
    assert_eq!(v(true, json!(8), json!(7)), "take");
    assert_eq!(v(false, json!(8), json!(7)), "undecodable");
    assert_eq!(v(true, Value::Null, Value::Null), "take", "no number is never a duplicate");
}

/// An old unread chat never catches a coarse tap; two fresh ones leave the choice to the person.
#[test]
fn a_coarse_tap_opens_only_a_fresh_single_chat() {
    let m = model();
    let now = T0;
    let row = |id: &str, group: bool, unread: f64, age: f64| json!({ "id": id, "group": group, "unread": unread, "sortKey": now - age });
    let state = |chats: Value| ask(&m, json!({ "q": "ntStart", "part": "state", "target": "{\"screen\":\"messages\"}", "chats": chats, "now": now })).unwrap();
    let old = state(json!([row("alt", false, 5.0, 600_001.0)]));
    assert_eq!((old["screen"].clone(), old["chat"].clone()), (json!("menschen"), Value::Null));
    assert_eq!(state(json!([row("a", false, 1.0, 1.0), row("b", false, 1.0, 1.0)]))["chat"], Value::Null);
    assert_eq!(state(json!([row("a", false, 0.0, 1.0), row("b", false, 1.0, 1.0)]))["chat"], 1);
    assert_eq!(state(json!([row("g", true, 1.0, 1.0), row("h", true, 2.0, 1.0)]))["screen"], "kreis");
    assert_eq!(state(json!([row("a", false, 1.0, 1.0)]))["screen"], "chatConversation");
    let named = ask(&m, json!({ "q": "ntStart", "part": "state", "target": "{\"screen\":\"chat\",\"chatId\":\"weg\"}", "chats": json!([row("a", false, 1.0, 1.0)]), "now": now })).unwrap();
    assert_eq!((named["screen"].clone(), named["chat"].clone()), (json!("menschen"), Value::Null), "named but gone: the list, never an empty chat");
}

/// Unknown shapes are refused.
#[test]
fn unknown_shapes_are_refused() {
    let mut m = model();
    assert!(ask(&m, json!({ "q": "ntDecode", "raw": "{}", "form": "html" })).is_err());
    assert!(ask(&m, json!({ "q": "ntDecode", "raw": {}, "form": "value" })).is_err());
    assert!(ask(&m, json!({ "q": "ntBuild", "kind": "house", "a": "s" })).is_err());
    assert!(ask(&m, json!({ "q": "ntStart", "part": "state", "target": "[]", "chats": [], "now": T0 })).is_err());
    assert!(ask(&m, json!({ "q": "ntStart", "part": "state", "target": "{\"screen\":\"chat\"}", "chats": [{ "id": "a", "group": false, "unread": 1, "sortKey": 1, "name": "x" }], "now": T0 })).is_err());
    assert!(act(&mut m, json!({ "op": "ntNote", "target": "{\"screen\":\"chat\"}", "now": T0, "x": 1 })).is_err());
    assert!(act(&mut m, json!({ "op": "ntClaim", "chat": 5, "now": T0 })).is_err());
    assert!(act(&mut m, json!({ "op": "ntCircle", "now": "jetzt" })).is_err());
}
