//! Attacks on card 6's small house rules (4459d,
//! `core/src/cards/house/sync/small.rs`): a frame or a proxy page posing as
//! the server's „house gone", a guest posing as one who may show the lists,
//! a ladder that never ends, an open entry slipped onto the bound shelf, an
//! expiry that cannot be read, a clock turned back to storm the houses, the
//! founder's own id sent as `founderOf`. Each asserts the safe outcome.

mod house_sync_rig;

use house_sync_rig::*;
use serde_json::{json, Map, Value};

fn q(op: &str, args: Value) -> Value {
    let mut m = Map::new();
    for (k, v) in args.as_object().unwrap() {
        m.insert(k.clone(), Value::String(v.to_string()));
    }
    match ask(&rig(), &json!({}), op, m).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => v,
    }
}

const F: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const G: &str = "d4d4d4d4d4d4d4d4d4d4d4d4";
const L: &str = "c3c3c3c3c3c3c3c3c3c3c3c3";

fn house() -> Value {
    json!({ "id": "s", "founderId": F,
        "members": [{ "deviceId": F, "role": "founder" }, { "deviceId": G, "role": "guest" }, { "deviceId": L, "role": "Lehrer" }],
        "channels": [{ "id": "ch-1", "readRoles": ["Lehrer"] }], "rooms": [] })
}

/// Only the server's own `{error:"not_found"}` on a 404 is `gone`; a proxy
/// page, a non-JSON 404, a 401 and a 500 are never.
#[test]
fn only_the_server_says_gone() {
    let st = |status: u32, ok: bool, readable: bool, body: Value| q("standingOf", json!({ "status": status, "ok": ok, "readable": readable, "body": body }))["status"].clone();
    assert_eq!(st(404, false, true, json!({ "error": "not_found" })), "gone");
    for (status, readable, body) in [
        (404, false, json!({ "error": "not_found" })),
        (404, true, json!("not_found")),
        (404, true, json!({ "error": "Not_Found" })),
        (404, true, json!({ "error": ["not_found"] })),
        (401, true, json!({ "error": "not_found" })),
        (500, true, json!({ "error": "not_found" })),
        (410, true, json!({ "error": "not_found" })),
    ] {
        assert_eq!(st(status, false, readable, body.clone()), "unknown", "{status} {body}");
    }
    assert_eq!(q("standingAsk", json!({ "spaceId": "s", "hasToken": false })), json!(false), "no session asks nothing");
}

/// A guest (no right over chats or rooms) may not show the lists:
/// its ladder never sends.
#[test]
fn a_guest_may_not_show_lists() {
    let r = q("listShowRung", json!({ "space": house(), "peer": L, "me": G, "i": 0 }));
    assert_eq!(r["send"], json!(false));
    let r = q("listShowRung", json!({ "space": house(), "peer": L, "me": F, "i": 0 }));
    assert_eq!(r["send"], json!(true));
}

/// Every ladder ends: past the last rung, and for a rung number that is no
/// whole number, no next pause is named.
#[test]
fn every_ladder_ends() {
    for i in [json!(4), json!(5), json!(1e300), json!(-1), json!(1.5), json!("x")] {
        let r = q("listShowRung", json!({ "space": house(), "peer": L, "me": F, "i": i }));
        assert!(r["next"].is_null(), "{i}: {r}");
    }
    let mut pauses = 0.0;
    for i in 0..4 {
        pauses += q("listShowRung", json!({ "space": house(), "peer": L, "me": F, "i": i }))["next"].as_f64().unwrap();
    }
    assert_eq!(pauses, 480_000.0, "the whole ladder is eight minutes");
}

/// An entry whose record turned `open` (or lies about its access) is not on
/// the bound shelf; an expiry that cannot be read does not run out; a
/// future one does not either.
#[test]
fn the_shelf_holds_only_bound_entries() {
    let ent = |id: &str, exp: Value| json!({ "entry_id": id, "granted_at": "2026-08-02T10:00:00.000Z", "expires_at": exp });
    let rows = json!([
        { "spaceId": "s", "name": "H", "ent": ent("a", Value::Null), "record": { "id": "a", "access": "open" }, "onDevice": false },
        { "spaceId": "s", "name": "H", "ent": ent("b", Value::Null), "record": { "id": "b", "access": "BOUND" }, "onDevice": false },
        { "spaceId": "s", "name": "H", "ent": ent("c", json!("2027-01-01T00:00:00.000Z")), "record": { "id": "c", "access": "bound" }, "onDevice": true },
        { "spaceId": "s", "name": "H", "ent": ent("d", json!("2026-08-01T00:00:00.000Z")), "record": null, "onDevice": false },
    ]);
    let items = q("libraryItems", json!({ "rows": rows, "now": 1_786_000_000_000.0f64 }));
    let by = |id: &str| items.as_array().unwrap().iter().find(|x| x["entryId"] == id).unwrap().clone();
    assert!(by("a")["entry"].is_null() && by("b")["entry"].is_null(), "an open entry on the bound shelf");
    assert_eq!(by("c")["entry"]["id"], "c");
    assert_eq!(by("c")["expired"], json!(false));
    assert_eq!(by("d")["expired"], json!(true));
}

/// A clock turned back never makes the sweep due again at once (no storm of
/// requests to every house).
#[test]
fn a_clock_turned_back_does_not_storm() {
    let last = 1_800_000_000_000.0f64;
    for now in [last - 1.0, last - 86_400_000.0, last + 299_999.0] {
        assert_eq!(q("librarySweepDue", json!({ "now": now, "last": last })), json!(false), "{now}");
    }
    assert_eq!(q("librarySweepDue", json!({ "now": last + 300_000.0, "last": last })), json!(true));
}

/// The recheck never asks for this device's own id as the founder, and an
/// unknown note names no house.
#[test]
fn the_recheck_asks_as_the_founder_only() {
    let me = json!({ "deviceId": "ME" });
    let a = q("anchorRecheckArgs", json!({ "space": { "founderId": "ME", "alId": "x" }, "me": me }));
    assert!(a.get("founderOf").is_none(), "{a}");
    let a = q("anchorRecheckArgs", json!({ "space": { "founderId": "PHONE" }, "me": me }));
    assert_eq!(a["founderOf"], "PHONE");
    let plan = q("anchorRecheckPlan", json!({ "notes": [{ "spaceId": "x" }, { "spaceId": null }], "spaces": [{ "id": "a" }] }));
    assert_eq!(plan, json!([-1, -1]));
}
