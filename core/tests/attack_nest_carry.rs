//! Attacks on card 10's Nest carry (4459e, `core/src/cards/cloud/nest_carry.rs`):
//! a frame that names another Nest than the line that brought it, a packet
//! sealed for another device, a house leave smuggling a body, a door used
//! for a chat message or by another author, a body that is not the one the
//! form names, a further identity taking mail, a carry for another identity's
//! line, an order past the inline cap, a door without the line key. Each
//! asserts the safe outcome.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn q(args: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut o = Map::new();
    for (k, v) in args.as_object().unwrap() {
        o.insert(k.clone(), v.clone());
    }
    match m.query(Card::Cloud, json!({ "nestCarry": Value::Object(o) })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

const ME: &str = "AC-AAAA-1111-2222-3333-4444-0001";
const BEN: &str = "AC-BBBB-1111-2222-3333-4444-0001";
const NEST: &str = "AC-BENS-NEST-0000-0000-0000-0001";

fn frame() -> Value {
    json!({ "type": "nest_carry", "v": 1, "id": "carry-ben-0001", "from": BEN, "carrier": NEST, "sealed": "AAAA", "jwk": { "kty": "EC", "crv": "P-256", "x": "x", "y": "y" } })
}

/// A frame over a Nest's line must name that Nest as its carrier.
#[test]
fn the_line_is_the_carrier() {
    assert_eq!(q(json!({ "q": "frame", "msg": t(frame()), "viaNest": t(json!(NEST)), "sealedMax": 100 })), json!(true));
    assert_eq!(q(json!({ "q": "frame", "msg": t(frame()), "viaNest": t(json!("bens-nest-0000-0000-0000-0001")), "sealedMax": 100 })), json!(true));
    for via in ["AC-EVIL-NEST-0000-0000-0000-0001", ""] {
        assert_eq!(q(json!({ "q": "frame", "msg": t(frame()), "viaNest": t(json!(via)), "sealedMax": 100 })), json!("refused"), "{via}");
    }
}

/// A frame of the wrong shape is refused before any key is touched.
#[test]
fn bent_frames_are_refused() {
    let mut cases = Vec::new();
    for (k, v) in [("type", json!("nest_mail")), ("v", json!("1")), ("id", json!("short")), ("id", json!("carry ben 0001")), ("from", json!("AC!")), ("carrier", json!("nest/1")), ("sealed", json!("")), ("sealed", json!("A".repeat(101))), ("jwk", json!({ "kty": "EC", "crv": "P-384", "x": "x", "y": "y" })), ("jwk", json!("EC"))] {
        let mut f = frame();
        f[k] = v.clone();
        cases.push((k, v, f));
    }
    for (k, v, f) in cases {
        assert_eq!(q(json!({ "q": "frame", "msg": t(f), "sealedMax": 100 })), json!("refused"), "{k}={v}");
    }
}

/// What the seal held must name this device.
#[test]
fn the_seal_names_this_device() {
    let ok = json!({ "inner": "{}", "sig": "s", "to": "aaaa-1111-2222-3333-4444-0001" });
    assert_eq!(q(json!({ "q": "opened", "opened": t(ok), "me": ME })), json!(true));
    for to in [json!(BEN), json!(null), json!(5)] {
        let o = json!({ "inner": "{}", "sig": "s", "to": to });
        assert_eq!(q(json!({ "q": "opened", "opened": t(o), "me": ME })), json!("refused"), "{to}");
    }
}

/// The packet's way: a leave never brings a body, a further identity takes
/// only a leave, a door lets in only the house copy of its own author, a body
/// only with a body packet.
#[test]
fn every_packet_goes_its_one_way() {
    let way = |tag: &str, further: bool, body: bool, door: Option<Value>| {
        let mut a = json!({ "q": "route", "packet": t(json!({ "tag": tag, "payload": "p" })), "from": BEN, "further": further, "hasBody": body });
        if let Some(d) = door {
            a["door"] = t(d);
        }
        q(a)
    };
    assert_eq!(way("space_leave", true, false, None), json!("leave"));
    assert_eq!(way("space_leave", false, true, None), json!("refused"));
    assert_eq!(way("untagged:message", true, false, None), json!("refused"));
    assert_eq!(way("space_file_copy", false, false, None), json!("refused"));
    assert_eq!(way("space_file_copy", false, true, Some(json!([BEN]))), json!("copy"));
    assert_eq!(way("space_file_copy", false, true, Some(json!(["AC-EVIL-0000-0000"]))), json!("refused"));
    assert_eq!(way("untagged:message", false, false, Some(json!([BEN]))), json!("refused"));
    assert_eq!(way("nest:body", false, false, None), json!("refused"));
    assert_eq!(way("untagged:message", false, true, None), json!("refused"));
    assert_eq!(way("nest:body", false, true, None), json!("body"));
    assert_eq!(way("untagged:message", false, false, None), json!("mail"));
    assert_eq!(q(json!({ "q": "route", "packet": t(json!({ "tag": 5, "payload": "p" })), "from": BEN, "further": false, "hasBody": false })), json!("refused"));
    assert_eq!(q(json!({ "q": "route", "packet": t(json!(null)), "from": BEN, "further": false, "hasBody": false })), json!("refused"));
}

/// The body that came must be exactly the one the signed form names.
#[test]
fn only_the_named_body() {
    let form = json!({ "offer": { "a": 1 }, "body": { "size": 10, "sha": "ab" }, "rest": {} });
    assert_eq!(q(json!({ "q": "copyForm", "form": t(form.clone()), "size": "10", "sha": "\"ab\"" })), json!(true));
    for (size, sha) in [("11", "\"ab\""), ("10", "\"AB\""), ("\"10\"", "\"ab\"")] {
        assert_eq!(q(json!({ "q": "copyForm", "form": t(form.clone()), "size": size, "sha": sha })), json!(false), "{size} {sha}");
    }
    assert_eq!(q(json!({ "q": "copyForm", "form": t(json!({ "offer": {}, "body": { "size": 10, "sha": "ab" } })), "size": "10", "sha": "\"ab\"" })), json!(false), "no rest");
    assert_eq!(q(json!({ "q": "bodyForm", "form": t(json!({ "first": 1, "chunks": 2, "body": { "size": 10, "sha": "ab" } })), "size": "10", "sha": "\"ab\"" })), json!(true));
    assert_eq!(q(json!({ "q": "bodyForm", "form": t(json!({ "first": 1, "body": { "size": 10, "sha": "ab" } })), "size": "10", "sha": "\"ab\"" })), json!(false));
}

/// A door names this device, exactly the knocking Nest and its key.
#[test]
fn a_door_opens_only_for_its_knock() {
    let f = json!({ "nest": NEST, "x": "nx", "y": "ny", "line": "L".repeat(43), "space": "haus", "to": ME, "at": "t", "sig": "s" });
    let knock = json!({ "from": NEST, "jwk": { "x": "nx", "y": "ny" } });
    assert_eq!(q(json!({ "q": "doorOpened", "opened": t(f.clone()), "knock": t(knock.clone()), "me": ME })), json!(true));
    for (k, v) in [("to", json!(BEN)), ("nest", json!("AC-EVIL-NEST")), ("x", json!("other")), ("line", json!("L".repeat(42))), ("line", json!(format!("{}!", "L".repeat(42)))), ("space", json!(""))] {
        let mut g = f.clone();
        g[k] = v.clone();
        assert_eq!(q(json!({ "q": "doorOpened", "opened": t(g), "knock": t(knock.clone()), "me": ME })), json!("refused"), "{k}={v}");
    }
    assert_eq!(q(json!({ "q": "doorFrame", "door": t(json!({ "from": ME, "sealed": "A", "jwk": { "x": "x", "y": "y" } })), "me": ME })), json!("refused"), "my own door");
}

/// No carry for another identity's line, for myself, without my Nest or a
/// key, or with a touch to sign; none past the inline cap; a door needs the
/// line key and a house.
#[test]
fn what_is_never_carried() {
    let may = |me: &str, target: &str, room: &str, touch: bool, card: bool, key: bool| {
        q(json!({ "q": "carryMay", "me": t(json!(me)), "target": t(json!(target)), "roomId": room, "touch": touch, "nestCard": card, "targetKey": key }))
    };
    let room = format!("{ME}:{BEN}");
    assert_eq!(may(ME, BEN, &room, false, true, true), json!(true));
    assert_eq!(may(ME, BEN, &format!("AC-OTHER:{BEN}"), false, true, true), json!(false));
    assert_eq!(may(ME, "aaaa-1111-2222-3333-4444-0001", &room, false, true, true), json!(false));
    assert_eq!(may(ME, BEN, &room, true, true, true), json!(false));
    assert_eq!(may(ME, BEN, &room, false, false, true), json!(false));
    assert_eq!(may(ME, BEN, &room, false, true, false), json!(false));
    assert_eq!(q(json!({ "q": "carryFits", "sealed": 200_000, "nest": 62_144, "door": 0 })), json!(true));
    assert_eq!(q(json!({ "q": "carryFits", "sealed": 200_000, "nest": 62_144, "door": 1 })), json!(false));
    let card = json!({ "nestId": "n", "jwk": { "x": "x", "y": "y" }, "line": { "key": "k" } });
    assert_eq!(q(json!({ "q": "doorMay", "me": t(json!(ME)), "touch": false, "card": t(card.clone()), "space": t(json!("h")) })), json!(true));
    assert_eq!(q(json!({ "q": "doorMay", "me": t(json!(ME)), "touch": false, "card": t(json!({ "nestId": "n", "jwk": { "x": "x", "y": "y" } })), "space": t(json!("h")) })), json!(false));
    assert_eq!(q(json!({ "q": "doorMay", "me": t(json!(ME)), "touch": false, "card": t(card), "space": t(json!("")) })), json!(false));
}

/// The carry's form: the nest seal's line key and the door travel only with
/// a body.
#[test]
fn line_and_door_only_with_a_body() {
    let c = json!({ "id": "i", "from": ME, "jwk": { "x": "x", "y": "y" }, "sealed": "s", "nest": { "id": "n", "sealed": "t", "line": "L" }, "door": "D" });
    let f = q(json!({ "q": "carryForm", "carry": t(c.clone()) }));
    assert!(f["nest"].get("line").is_none() && f.get("door").is_none(), "{f}");
    assert_eq!(f["jwk"]["kty"], "EC");
    let mut with = c;
    with["body"] = json!({ "addr": "a", "size": 1, "sha": "s" });
    let f = q(json!({ "q": "carryForm", "carry": t(with) }));
    assert_eq!(f["nest"]["line"], "L");
    assert_eq!(f["door"], "D");
}
