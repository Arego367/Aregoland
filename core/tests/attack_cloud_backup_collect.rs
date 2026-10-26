//! Attacks on what a restore writes back (3835ay, card 10). Whoever can lay a
//! package into the backup's storage chooses its path — and with it the
//! category — and every key in it. The rules hold:
//!
//! * the account secret, the contact device rosters and the age level are
//!   never written, from no package, not even the `account` one;
//! * the account anchors (identity with its private key, EUDI hash, AL-ID)
//!   come only from the `account` package, and only into an empty place;
//! * a key this device does not back up itself is dropped, whatever its name
//!   looks like (case, a trailing space, a near prefix);
//! * the account secret is never in a backup either.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn plan(m: &AppModel, keys: &[&str], allow: bool) -> Vec<String> {
    let r = m.query(Card::Cloud, json!({ "backupSources": { "q": "apply", "keys": keys, "allowAccountKeys": allow } })).unwrap();
    r.as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()).collect()
}

const NEVER: [&str; 3] = ["aregoland_account_secret", "aregoland_contact_device_rosters", "aregoland_fsk"];
const ANCHORS: [&str; 3] = ["aregoland_identity", "aregoland_eudi_hash", "aregoland_al_id"];

#[test]
fn the_secret_rosters_and_age_level_are_never_written() {
    let m = model();
    for allow in [false, true] {
        assert_eq!(plan(&m, &NEVER, allow), vec!["drop"; 3], "account package: {allow}");
    }
}

#[test]
fn the_anchors_only_from_the_account_package_and_only_into_an_empty_place() {
    let m = model();
    assert_eq!(plan(&m, &ANCHORS, false), vec!["drop"; 3], "a category package carries an anchor");
    assert_eq!(plan(&m, &ANCHORS, true), vec!["ifEmpty"; 3], "the account package overwrites a living identity");
}

#[test]
fn a_key_not_backed_up_is_dropped_whatever_it_looks_like() {
    let m = model();
    let forged = ["aregoland_cloud_index_replicas", "aregoland_pocket_money_pending_x", "aregoland_chatbg_x", "Aregoland_contacts", "aregoland_contacts ", "aregoland_ms", "aregoland_cloud_backup_upload_state", "aregoland_unknown"];
    for allow in [false, true] {
        let p = plan(&m, &forged, allow);
        assert_eq!(p, vec!["drop", "drop", "drop", "skip", "drop", "drop", "drop", "drop"], "allow {allow}");
    }
    // The honest ones still come back.
    assert_eq!(plan(&m, &["aregoland_contacts", "aregoland_msg_room"], false), vec!["write", "write"]);
}

#[test]
fn the_secret_is_never_in_a_backup() {
    let m = model();
    let set = m.query(Card::Cloud, json!({ "backupSources": { "q": "backedUp" } })).unwrap();
    for k in NEVER {
        assert!(!set["keys"].as_array().unwrap().contains(&Value::from(k)), "{k} is backed up");
    }
    let acc = m.query(Card::Cloud, json!({ "backupSources": { "q": "source", "category": "account" } })).unwrap();
    assert!(!acc.as_str().unwrap().contains("account_secret"));
}
