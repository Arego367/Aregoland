//! Attacks on the backup engine's paths and versions (3835ax, card 10). Who
//! may write into the backup's storage can copy, re-lay and delete objects —
//! without the account's key. The rules hold:
//!
//! * a re-laid OLD package (its sealed stand strictly older than one already
//!   seen from this path) is refused; the same stand again is not (the rescue);
//! * a package moved to another device's or category's path is refused;
//! * a package without the sealed note counts only when the PROVIDER laid it
//!   before the note existed — the time a writer puts into a path is never
//!   asked, and a missing stamp keeps the door shut; the same for unsealed
//!   elements;
//! * a worthless newest element (a forged „2030" path) never hides the honest
//!   versions: every candidate stays in the ranking.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Cloud, json!({ "backupKeys": q })).unwrap()
}

fn verdict(m: &AppModel, note: Option<Value>, device: &str, pre: bool, category: &str, seen: Option<&str>) -> Option<String> {
    let r = ask(m, json!({ "q": "verdict", "note": note.map(|n| n.to_string()), "device": device, "preNote": pre, "category": category, "seen": seen }));
    r.as_str().map(|t| serde_json::from_str::<Value>(t).unwrap()["reason"].as_str().unwrap().to_string())
}

fn note(written: &str, device: &str, category: &str) -> Value {
    json!({ "v": 1, "writtenAt": written, "deviceId": device, "category": category })
}

#[test]
fn a_relaid_older_stand_is_refused_the_same_stand_is_not() {
    let m = model();
    let seen = Some("2026-10-21T12:00:00.000Z");
    assert_eq!(verdict(&m, Some(note("2026-10-21T11:59:59.999Z", "d", "people")), "d", false, "people", seen).as_deref(), Some("stand_schon_dagewesen"));
    assert_eq!(verdict(&m, Some(note("2026-01-01T00:00:00.000Z", "d", "people")), "d", false, "people", seen).as_deref(), Some("stand_schon_dagewesen"));
    assert_eq!(verdict(&m, Some(note("2026-10-21T12:00:00.000Z", "d", "people")), "d", false, "people", seen), None, "the rescue offers the same stand again");
}

#[test]
fn a_package_on_another_path_is_refused() {
    let m = model();
    assert_eq!(verdict(&m, Some(note("2026-10-21T12:00:00.000Z", "other-device", "people")), "d", false, "people", None).as_deref(), Some("paket_gehoert_nicht_hierher"));
    assert_eq!(verdict(&m, Some(note("2026-10-21T12:00:00.000Z", "d", "passwords")), "d", false, "people", None).as_deref(), Some("paket_gehoert_nicht_hierher"));
}

#[test]
fn only_the_providers_stamp_opens_the_door_for_unsealed_objects() {
    let m = model();
    // After the rollout, a package without the note is refused …
    let after = ask(&m, json!({ "q": "windows", "stamp": "2026-10-21T12:00:00.000Z" }));
    assert_eq!(after, json!({ "preNote": false, "preBinding": false }));
    assert_eq!(verdict(&m, None, "d", false, "people", None).as_deref(), Some("paket_ohne_beipackzettel"));
    // … no stamp, or one that is no date, keeps the door shut.
    for stamp in [Value::Null, json!(""), json!("kaputt"), json!("Sun, 06 Sep 2026 12:00:00 GMT")] {
        assert_eq!(ask(&m, json!({ "q": "windows", "stamp": stamp })), json!({ "preNote": false, "preBinding": false }), "stamp {stamp}");
    }
    // The listing's meta asks the provider's stamp, never the path.
    let meta = ask(&m, json!({ "q": "listingMeta", "key": "Aregoland/Konto/profile.ZA.bkv1", "lastModified": "2026-10-21T00:00:00.000Z", "sizeBytes": 1 }));
    let meta: Value = serde_json::from_str(meta.as_str().unwrap()).unwrap();
    assert_eq!(meta["preZettelEligible"], false);
}

#[test]
fn a_forged_newest_element_never_hides_the_honest_ones() {
    let m = model();
    let honest = json!({ "storageKey": "D/x/c/photo/aXRlbQ.1792584000000.ZA.bcv1", "lastModified": "2026-10-21T00:00:00.000Z", "itemId": "item", "updatedAt": "2026-10-21T12:00:00.000Z", "deviceId": "d", "kind": "photo", "chunked": true });
    let forged = json!({ "storageKey": "D/x/c/photo/aXRlbQ.1893456000000.ZA.bbv1", "lastModified": "2026-10-22T00:00:00.000Z", "itemId": "item", "updatedAt": "2030-01-01T00:00:00.000Z", "deviceId": "d", "kind": "photo" });
    let r = ask(&m, json!({ "q": "rankElements", "cands": json!([forged, honest]).to_string() }));
    let r: Value = serde_json::from_str(r.as_str().unwrap()).unwrap();
    let list = r[0][1].as_array().unwrap();
    assert_eq!(list.len(), 2, "a candidate was dropped");
    assert!(list.iter().any(|c| c["chunked"] == true), "the sealed honest version is gone");
    // The forged one is unsealed and laid after the binding cutoff: the door stays shut for it.
    assert_eq!(ask(&m, json!({ "q": "windows", "stamp": "2026-10-22T00:00:00.000Z" }))["preBinding"], false);
}
