//! Attacks on a large backup element in parts (3835bf, card 10). Who may
//! write into the backup's storage can copy, swap, drop and re-lay objects —
//! without the account's key. The sealed head and the manifest's checks hold:
//!
//! * a part from another element (another path, even the same element under a
//!   later time in its path) is refused;
//! * a part moved to another number, or counted against another total, is
//!   refused — no part is swapped, dropped or added unseen;
//! * a manifest re-laid under a path that names another item, device or a
//!   later version is refused; so is one whose time no one can read;
//! * a manifest that claims no parts or a broken size is refused.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Cloud, json!({ "backupChunks": q })).unwrap()
}

const KEY: &str = "Aregoland-Dateien/Chats/chatMedia/photo/aXRlbQ.1792584000000.ZA.bcv1";
const LATER: &str = "Aregoland-Dateien/Chats/chatMedia/photo/aXRlbQ.1893456000000.ZA.bcv1";

fn id(m: &AppModel, key: &str) -> String {
    ask(m, json!({ "q": "objectId", "key": key })).as_str().unwrap().to_string()
}

fn check(m: &AppModel, own: &str, part_of: &str, index: u32, total: u32, at: u32, of: u32) -> Value {
    let head = ask(m, json!({ "q": "head", "objectId": id(m, part_of), "index": index, "total": total }));
    ask(m, json!({ "q": "check", "objectId": id(m, own), "index": at, "total": of, "first": head, "len": 28 + 4 }))
}

#[test]
fn a_part_of_another_element_is_refused() {
    let m = model();
    assert_eq!(check(&m, KEY, KEY, 0, 2, 0, 2), Value::Null, "the honest part");
    assert_eq!(check(&m, KEY, "a/b.bcv1", 0, 2, 0, 2), "chunk_part_wrong_object");
    assert_eq!(check(&m, LATER, KEY, 0, 2, 0, 2), "chunk_part_wrong_object", "re-laid under a later time");
}

#[test]
fn a_part_moved_or_counted_otherwise_is_refused() {
    let m = model();
    assert_eq!(check(&m, KEY, KEY, 1, 2, 0, 2), "chunk_part_wrong_index: 1 != 0");
    assert_eq!(check(&m, KEY, KEY, 0, 2, 0, 3), "chunk_part_wrong_total: 2 != 3", "a part added at the end");
    assert_eq!(check(&m, KEY, KEY, 0, 3, 0, 2), "chunk_part_wrong_total: 3 != 2", "a part dropped at the end");
}

#[test]
fn a_manifest_under_another_path_or_version_is_refused() {
    let m = model();
    let text = json!({ "v": 1, "itemId": "item", "updatedAt": "2026-10-21T12:00:00.000Z", "deviceId": "dev", "size": 5, "chunkSize": 8, "parts": 1 }).to_string();
    let read = |item: &str, at: &str, dev: &str| ask(&m, json!({ "q": "manifest", "text": text, "itemId": item, "updatedAt": at, "deviceId": dev }));
    assert!(read("item", "2026-10-21T12:00:00.000Z", "dev").get("ok").is_some(), "the honest manifest");
    assert_eq!(read("other", "2026-10-21T12:00:00.000Z", "dev")["throws"], "chunk_manifest_wrong_item");
    assert_eq!(read("item", "2026-10-21T12:00:00.000Z", "other")["throws"], "chunk_manifest_wrong_item");
    assert_eq!(read("item", "2030-01-01T00:00:00.000Z", "dev")["throws"], "chunk_manifest_wrong_version");
    assert_eq!(read("item", "kaputt", "dev")["throws"], "chunk_manifest_wrong_version", "no readable time on either side keeps it shut");
}

#[test]
fn a_manifest_without_parts_or_size_is_refused() {
    let m = model();
    for (parts, size, want) in [(json!(0), json!(5), "chunk_manifest_bad_parts"), (json!(-1), json!(5), "chunk_manifest_bad_parts"), (json!("1"), json!(5), "chunk_manifest_bad_parts"), (json!(1), json!(-1), "chunk_manifest_bad_size"), (json!(1), json!(0.5), "chunk_manifest_bad_size")] {
        let text = json!({ "v": 1, "itemId": "i", "updatedAt": "2026-10-21T12:00:00.000Z", "deviceId": "d", "size": size, "parts": parts }).to_string();
        let r = ask(&m, json!({ "q": "manifest", "text": text, "itemId": "i", "updatedAt": "2026-10-21T12:00:00.000Z", "deviceId": "d" }));
        assert_eq!(r["throws"], want, "parts {parts} size {size}");
    }
}
