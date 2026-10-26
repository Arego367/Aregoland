//! Attacks on card 4's guardian relations (3882z). The anchor set decides who
//! may become a child's guardian at all, the ledger keeps a revoked approval
//! from coming back, the tier decides whether the guardians hear of a child —
//! so: an anchor the store refused unlocks nothing (1409z), a server's word
//! never adds or removes one, an established guardian keeps its anchor; an
//! older or unreadable approval is refused, a ledger that cannot be written
//! admits nothing (1409m), a poisoned ledger value is dropped, not trusted; a
//! child that raised its stored level still wakes its guardians while the
//! server says otherwise (2943 D8); the device id never becomes a child's name
//! (1101a), a name once set survives a server list without names (448bd), an
//! older child profile never overwrites a newer one. The wire refuses what it
//! does not know.

mod people_rig;

use std::sync::atomic::Ordering;

use people_rig::*;
use serde_json::{json, Value};

const G: &str = "f6f6f6f6f6f6f6f6f6f6f6f6";
const K: &str = "c8c8c8c8c8c8c8c8c8c8c8c8";
const T: f64 = 1_792_584_000_000.0;

fn anchored(r: &Rig, id: &str) -> bool {
    r.ask("family", json!({ "q": "anchored", "id": id })).unwrap() == json!(true)
}

fn admit(r: &mut Rig, subject: &str, ts: &str) -> bool {
    r.act("family", json!({ "op": "admit", "subject": subject, "ts": ts })).unwrap() == json!(true)
}

fn children(r: &Rig) -> Vec<Value> {
    serde_json::from_str(r.ask("family", json!({ "q": "children" })).unwrap().as_str().unwrap()).unwrap()
}

fn save(r: &mut Rig, raw: Value) {
    r.act("family", json!({ "op": "saveServer", "raw": raw.to_string(), "aliases": "{}", "shared": "{}", "me": null })).unwrap();
}

#[test]
fn a_refused_anchor_unlocks_nothing() {
    let mut r = rig();
    r.store.full.store(true, Ordering::SeqCst);
    let a = r.act("family", json!({ "op": "addAnchor", "id": G, "now": T })).unwrap();
    assert_eq!(a["ok"], json!(false));
    // The shelf holds the try — the permission reads past it.
    assert!(!anchored(&r, G));
}

#[test]
fn an_anchor_is_never_taken_by_the_server_word() {
    let mut r = rig();
    assert_eq!(r.act("family", json!({ "op": "addAnchor", "id": "", "now": T })).unwrap()["ok"], json!(false));
    r.act("family", json!({ "op": "addAnchor", "id": G, "now": T })).unwrap();
    // An established guardian keeps its anchor; an unknown id removes nothing.
    assert_eq!(r.act("family", json!({ "op": "revokeAnchor", "id": G, "guardian": true })).unwrap(), json!(false));
    assert_eq!(r.act("family", json!({ "op": "revokeAnchor", "id": K, "guardian": false })).unwrap(), json!(false));
    assert!(anchored(&r, G));
    // A stored entry without a text id is no anchor.
    r.raw("aregoland_guardian_anchors", &json!(json!([{ "id": 7 }, { "id": null }, K]).to_string()));
    assert!(!anchored(&r, "7") && !anchored(&r, K));
}

#[test]
fn a_replayed_or_unreadable_approval_is_refused() {
    let mut r = rig();
    assert!(admit(&mut r, "contact:x", "2026-10-21T12:00:00.000Z"));
    assert!(!admit(&mut r, "contact:x", "2026-10-20T12:00:00.000Z"), "an older stand is a replay");
    assert!(admit(&mut r, "contact:x", "2026-10-21T12:00:00.000Z"), "the same stand passes again");
    for bad in ["", "nonsense", "21.10.2026"] {
        assert!(!admit(&mut r, "contact:y", bad), "{bad}");
    }
    // A poisoned value is dropped, not trusted as a high-water mark.
    r.raw("aregoland_guardian_grant_ledger", &json!(json!({ "contact:z": "9999-12-31", "contact:w": 1e300 }).to_string()));
    assert!(admit(&mut r, "contact:z", "2026-10-21T12:00:00.000Z"));
    assert!(!admit(&mut r, "contact:w", "2026-10-21T12:00:00.000Z"), "a finite number stands");
    // No ledger written, no admission.
    r.store.full.store(true, Ordering::SeqCst);
    assert!(!admit(&mut r, "contact:v", "2026-10-21T12:00:00.000Z"));
}

#[test]
fn a_raised_stored_level_never_silences_the_guardians() {
    let r = rig();
    let tier = |l: Value, s: Value| r.ask("family", json!({ "q": "tier", "local": l, "server": s })).unwrap();
    assert_eq!(tier(json!(18), json!(6)), json!("wake"));
    assert_eq!(tier(Value::Null, Value::Null), json!("wake"));
    assert_eq!(tier(json!("NaN"), json!(18)), json!("wake"));
    assert_eq!(tier(json!(12), json!(16)), json!("none"));
}

#[test]
fn a_child_name_is_never_the_device_id_and_survives_a_list_without_names() {
    let mut r = rig();
    save(&mut r, json!([{ "child_id": K }]));
    assert_eq!(children(&r)[0]["displayName"], json!(""), "no name, no AL-ID: empty, never the device id");
    save(&mut r, json!([{ "child_id": K, "nickname": "Emma" }]));
    assert_eq!(children(&r)[0]["displayName"], json!("Emma"));
    save(&mut r, json!([{ "child_id": K, "al_id": "AL-77" }]));
    assert_eq!(children(&r)[0]["displayName"], json!("Emma"), "a real name beats the AL-ID");
    // The child's own name never replaces a real one.
    let changed = r.act("family", json!({ "op": "reapplyOwn", "aliases": json!({ K: [K] }).to_string(), "shared": json!({ K: { "displayName": "Anders" } }).to_string(), "me": null })).unwrap();
    assert_eq!(changed, json!(false));
    assert_eq!(children(&r)[0]["displayName"], json!("Emma"));
}

#[test]
fn an_older_child_profile_never_overwrites_a_newer_one() {
    let mut r = rig();
    let merge = |r: &mut Rig, e: Value| r.act("family", json!({ "op": "mergeProfile", "id": K, "entry": e.to_string() })).unwrap()["changed"].clone();
    assert_eq!(merge(&mut r, json!({ "firstName": "Neu", "updatedAt": "2026-10-21T00:00:00.000Z" })), json!(true));
    assert_eq!(merge(&mut r, json!({ "firstName": "Alt", "updatedAt": "2026-10-20T00:00:00.000Z" })), json!(false));
    assert_eq!(merge(&mut r, json!({ "firstName": "Gleich", "updatedAt": "2026-10-21T00:00:00.000Z" })), json!(false));
    assert_eq!(merge(&mut r, json!({ "firstName": "Ohne" })), json!(false), "no stamp is older than any");
    let p: Value = serde_json::from_str(r.ask("family", json!({ "q": "profiles" })).unwrap().as_str().unwrap()).unwrap();
    assert_eq!(p[K]["firstName"], json!("Neu"));
}

#[test]
fn the_wire_refuses_what_it_does_not_know() {
    let mut r = rig();
    for bad in [
        json!({ "q": "subject", "kind": "anything", "id": "x" }),
        json!({ "q": "tier", "local": [1] }),
        json!({ "q": "profile", "id": K, "aliases": "not json" }),
        json!({ "q": "children", "extra": true }),
    ] {
        assert!(r.ask("family", bad.clone()).is_err(), "{bad}");
    }
    assert!(r.act("family", json!({ "op": "writeProfile", "id": K, "patch": "not json", "now": T })).is_err());
    assert!(r.act("family", json!({ "op": "addAnchor", "id": G })).is_err());
}
