//! Attacks on card 4's person index and purge (3882d). The index decides who
//! is ONE person — and with it whom a permission reaches and what a purge
//! deletes — so a claim never counts where proof is asked: a device list that
//! names another person's device unites nothing in the proven mode, a bound
//! account key unites nothing there at all, and in the full mode only a key
//! that carries its certificate does; a device that spoke itself vetoes a
//! foreign list claiming it. A purge takes only proven devices of the person
//! (never a claimed one, never the empty id); clearing the child pots never
//! touches another child's entry, and a prototype name deletes nothing. The
//! wire refuses what it does not know, and a head the web did not hand in
//! is no head.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

const ANNA: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const ANNA2: &str = "a2a2a2a2a2a2a2a2a2a2a2a2";
const BEN: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";
const BEN2: &str = "b2b2b2b2b2b2b2b2b2b2b2b2";

fn roster(known: &str, devices: &[&str], attested: &[&str]) -> Value {
    json!({ "knownDeviceId": known, "devices": devices.iter().map(|d| json!({ "deviceId": d })).collect::<Vec<_>>(), "attestedIds": attested })
}

fn index(r: &Rig, proven: bool, rosters: Value, extra: Value) -> Value {
    let mut q = json!({ "q": "index", "proven": proven, "rosters": rosters.to_string(), "verbund": "[]", "pairs": "[]" });
    for (k, v) in extra.as_object().unwrap() {
        q[k] = v.clone();
    }
    r.ask("persons", q).unwrap()
}

/// The person id of `id` in an index answer (the id itself when alone).
fn person(ix: &Value, id: &str) -> String {
    ix["persons"].as_array().unwrap().iter().find(|p| p[1].as_array().unwrap().iter().any(|m| m == id)).map(|p| s(&p[0])).unwrap_or_else(|| id.to_string())
}

fn targets(r: &Rig, id: &str, rosters: Value) -> Value {
    r.ask("persons", json!({ "q": "targets", "id": id, "extra": [], "rosters": rosters.to_string(), "verbund": "[]", "pairs": "[]" })).unwrap()
}

/// A stored contact as JSON text — the key keeps its member order (`KEY`).
fn contact(id: &str, cert: Option<&str>) -> String {
    let cert = cert.map(|c| format!(r#","accountKeyCert":"{c}""#)).unwrap_or_default();
    format!(r#"{{"deviceId":"{id}","displayName":"X","publicKeyJwk":{{"kty":"EC"}},"addedAt":"2026-10-20T12:00:00.000Z","accountKeyJwk":{KEY}{cert}}}"#)
}

fn contacts(list: &[String]) -> Value {
    json!(format!("[{}]", list.join(",")))
}

const KEY: &str = r#"{"kty":"EC","crv":"P-256","x":"ax","y":"ay"}"#;

#[test]
fn a_claimed_device_never_joins_in_the_proven_mode() {
    let r = rig();
    // Ben lists Anna's device in his own list — signed by him, but not attested for it.
    let lists = json!([roster(BEN, &[BEN, ANNA], &[BEN])]);
    let ix = index(&r, true, lists.clone(), json!({}));
    assert_ne!(person(&ix, BEN), person(&ix, ANNA));
    // The full index shows the claim (display only) — the proven one never.
    let full = index(&r, false, lists, json!({}));
    assert_eq!(person(&full, BEN), person(&full, ANNA));
    // A list without any attestation is no proof at all.
    let ix = index(&r, true, json!([roster(BEN, &[BEN, BEN2], &[])]), json!({}));
    assert_ne!(person(&ix, BEN), person(&ix, BEN2));
}

#[test]
fn a_device_that_spoke_itself_vetoes_a_foreign_list() {
    let r = rig();
    // Anna's own list names only her devices; Ben's names hers too.
    let lists = json!([roster(ANNA, &[ANNA, ANNA2], &[]), roster(BEN, &[BEN, ANNA], &[])]);
    let ix = index(&r, false, lists, json!({}));
    assert_eq!(person(&ix, ANNA), person(&ix, ANNA2));
    assert_ne!(person(&ix, BEN), person(&ix, ANNA));
}

#[test]
fn an_account_key_unites_only_with_its_certificate_and_never_in_proof() {
    let mut r = rig();
    r.raw("aregoland_contacts", &contacts(&[contact(ANNA, Some("cert")), contact(BEN, None), contact(BEN2, Some(""))]));
    // Only Anna's key counts: one key asked for, nobody united.
    let need = index(&r, false, json!([]), json!({}));
    assert_eq!(need["need"]["heads"], json!([KEY]));
    let ix = index(&r, false, json!([]), json!({ "heads": json!([[KEY, "H"]]).to_string() }));
    assert_ne!(person(&ix, ANNA), person(&ix, BEN));
    assert_ne!(person(&ix, ANNA), person(&ix, BEN2));
    // Two certified contacts on one key unite in the full index — never in the proven one.
    r.raw("aregoland_contacts", &contacts(&[contact(ANNA, Some("cert")), contact(BEN, Some("cert"))]));
    let ix = index(&r, false, json!([]), json!({ "heads": json!([[KEY, "H"], [KEY, "H"]]).to_string() }));
    assert_eq!(person(&ix, ANNA), person(&ix, BEN));
    let proven = index(&r, true, json!([]), json!({}));
    assert!(proven.get("need").is_none(), "the proven mode never asks for keys");
    assert_ne!(person(&proven, ANNA), person(&proven, BEN));
    // A head the web did not hand in is refused, not guessed.
    let _ = &mut r;
    assert!(r.ask("persons", json!({ "q": "index", "proven": false, "rosters": "[]", "verbund": "[]", "pairs": "[]", "heads": "[]" })).is_err());
}

#[test]
fn a_purge_takes_only_proven_devices_and_never_the_empty_id() {
    let r = rig();
    // Ben claims Anna's device; a purge of Ben must leave Anna alone.
    let t = targets(&r, BEN, json!([roster(BEN, &[BEN, ANNA, BEN2], &[BEN, BEN2])]));
    assert_eq!(t, json!([BEN, BEN2]));
    let t = r.ask("persons", json!({ "q": "targets", "id": "", "extra": ["", BEN], "rosters": "[]", "verbund": "[]", "pairs": "[]" })).unwrap();
    assert_eq!(t, json!([BEN]));
}

#[test]
fn clearing_the_child_pots_touches_nothing_else() {
    let mut r = rig();
    let settings = json!({ ANNA: { "fsk": 6 }, BEN: { "fsk": 12 } }).to_string();
    r.raw("aregoland_child_guardian_settings", &json!(settings));
    // Prototype names delete nothing (the pot is written back as it stood).
    r.act("persons", json!({ "op": "kids", "ids": ["__proto__", "toString", "constructor", "hasOwnProperty"] })).unwrap();
    assert_eq!(r.committed("aregoland_child_guardian_settings"), Some(settings));
    r.act("persons", json!({ "op": "kids", "ids": [ANNA] })).unwrap();
    assert_eq!(r.committed("aregoland_child_guardian_settings"), Some(json!({ BEN: { "fsk": 12 } }).to_string()));
    // The last entry gone: the pot goes, no `{}` left behind.
    r.act("persons", json!({ "op": "kids", "ids": [BEN] })).unwrap();
    assert_eq!(r.committed("aregoland_child_guardian_settings"), None);
    // A pot that is no object is left as it is.
    r.raw("aregoland_child_visible_spaces", &json!(json!([ANNA]).to_string()));
    r.act("persons", json!({ "op": "kids", "ids": [ANNA, "0"] })).unwrap();
    assert_eq!(r.committed("aregoland_child_visible_spaces"), Some(json!([ANNA]).to_string()));
}

#[test]
fn a_group_or_identity_row_is_never_a_trace() {
    let r = rig();
    r.raw("aregoland_chats", &json!(json!([
        { "id": "group-x", "isGroup": true, "sortKey": 5 },
        { "id": ANNA, "identityId": "id1", "sortKey": 5 },
        { "id": BEN, "sortKey": 7 },
    ]).to_string()));
    let t = r.ask("persons", json!({ "q": "traces", "calls": "[]" })).unwrap();
    assert_eq!(t, json!(r#"[{"id":"b1b1b1b1b1b1b1b1b1b1b1b1","at":"1970-01-01T00:00:00.007Z"}]"#));
}

#[test]
fn the_wire_refuses_what_it_does_not_know() {
    let mut r = rig();
    for bad in [
        json!({ "q": "index", "proven": true, "rosters": "[]", "verbund": "[[1]]", "pairs": "[]" }),
        json!({ "q": "index", "proven": true, "rosters": "{}", "verbund": "[]", "pairs": "[]" }),
        json!({ "q": "index", "proven": true, "rosters": "[]", "verbund": "[]", "pairs": "[]", "extra": 1 }),
        json!({ "q": "index", "proven": "yes", "rosters": "[]", "verbund": "[]", "pairs": "[]" }),
        json!({ "q": "unknown" }),
    ] {
        assert!(r.ask("persons", bad.clone()).is_err(), "{bad}");
    }
    assert!(r.act("persons", json!({ "op": "kids", "ids": [1] })).is_err());
    assert!(r.act("persons", json!({ "op": "drop-all" })).is_err());
}
