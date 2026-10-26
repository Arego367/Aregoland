//! Attacks on the desktop relay (3835am, card 10). The own devices' channel
//! keeps strangers out; inside it, a PC must answer only for a folder that
//! really lies with it — else a second PC of the account (or a slot meant for
//! it) would take and write files for a folder it does not hold.
//!
//! * a slot bound to another device is never this PC's;
//! * a folder id that merely starts like another (`rootx` vs `root`) does not
//!   borrow that folder's slots;
//! * a hash in any form but 64 lower-case hex digits is no hash (the PC then
//!   does not claim to have checked anything).

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn save(m: &mut AppModel, kind: &str, record: Value) {
    m.act(Card::Cloud, json!({ "index": { "op": "save", "kind": kind, "record": record.to_string() } })).unwrap();
}

fn slots(m: &AppModel, folder: &str, me: &str) -> Value {
    let t = m.query(Card::Cloud, json!({ "desktopRelay": { "q": "slots", "folderId": folder, "me": me } })).unwrap();
    serde_json::from_str(t.as_str().unwrap()).unwrap()
}

const AT: &str = "2026-10-21T12:00:00.000Z";

#[test]
fn another_devices_slot_is_never_this_pcs() {
    let mut m = model();
    save(&mut m, "folder", json!({ "id": "f", "parentFolderId": null, "updatedAt": AT }));
    save(&mut m, "providerAccountRef", json!({ "id": "f:0", "provider": "aregoland-desktop", "config": { "desktop_device_id": "PC-2", "path": "/x" }, "updatedAt": AT }));
    assert_eq!(slots(&m, "f", "PC-1"), json!([]), "PC-1 would answer for PC-2's folder");
    assert_eq!(slots(&m, "f", "PC-2").as_array().unwrap().len(), 1);
}

#[test]
fn a_look_alike_folder_id_borrows_nothing() {
    let mut m = model();
    save(&mut m, "folder", json!({ "id": "root", "parentFolderId": null, "updatedAt": AT }));
    save(&mut m, "folder", json!({ "id": "rootx", "parentFolderId": null, "updatedAt": AT }));
    save(&mut m, "providerAccountRef", json!({ "id": "root:0", "provider": "aregoland-desktop", "config": { "desktop_device_id": "PC", "path": "/r" }, "updatedAt": AT }));
    assert_eq!(slots(&m, "rootx", "PC"), json!([]));
    assert_eq!(slots(&m, "roo", "PC"), json!([]));
}

#[test]
fn only_an_exact_hash_is_a_hash() {
    let m = model();
    let ask = |h: Value| m.query(Card::Cloud, json!({ "desktopRelay": { "q": "offerHash", "sha256": h.to_string() } })).unwrap();
    let good = "0123456789abcdef".repeat(4);
    assert_eq!(ask(json!(good)), json!(good));
    for bad in [good.to_uppercase(), format!("{good}\n"), format!("{}", &good[1..]), format!("{good}0"), "z".repeat(64)] {
        assert_eq!(ask(json!(bad)), Value::Null, "{bad:?}");
    }
}
