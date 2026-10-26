//! Attacks on the transfer engine (3835ao, card 10). Stored progress is local
//! but outlives the source it was made for — a file sealed again with a new
//! key, another file under the same transfer id. The rules hold:
//!
//! * a session whose recorded parts do not match the source's hashes is
//!   never resumed: it is dropped, and no old part is mixed with new ones;
//! * a recorded part beyond the plan or without a hash counts as a mismatch;
//! * progress for another size or chunk size, or without a session, is never
//!   resumed;
//! * a part is skipped only when its exact content is up; a download whose
//!   hash differs from the expected one is refused.

use std::sync::Arc;

use aregoland_core::doors::families;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::default());
    (AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1) }), store)
}

fn resume(m: &mut AppModel, store: &MemoryStore, progress: Value, hashes: &[&str]) -> Value {
    store.put(&families::AREGOLAND_CLOUD_TRANSFER_.key("t"), progress.to_string().as_bytes()).unwrap();
    m.act(Card::Cloud, json!({ "transfer": { "op": "resume", "id": "t", "size": 10, "chunkSize": 4, "hashes": hashes } })).unwrap()["act"].clone()
}

fn prog(parts: Value) -> Value {
    json!({ "v": 1, "key": "k", "size": 10, "chunkSize": 4, "uploadId": "u", "parts": parts, "updatedAt": 1 })
}

#[test]
fn a_session_for_other_content_is_never_resumed() {
    let (mut m, s) = rig();
    let hashes = ["h1", "h2", "h3"];
    assert_eq!(resume(&mut m, &s, prog(json!([{ "partNumber": 1, "etag": "e", "sha256": "h1" }])), &hashes), "resume");
    assert_eq!(resume(&mut m, &s, prog(json!([{ "partNumber": 1, "etag": "e", "sha256": "OLD" }])), &hashes), "stale");
    assert_eq!(resume(&mut m, &s, prog(json!([{ "partNumber": 1, "etag": "e", "sha256": "h1" }, { "partNumber": 2, "etag": "e", "sha256": "OLD" }])), &hashes), "stale", "one changed part");
    assert_eq!(resume(&mut m, &s, prog(json!([{ "partNumber": 4, "etag": "e", "sha256": "h1" }])), &hashes), "stale", "a part beyond the plan");
    assert_eq!(resume(&mut m, &s, prog(json!([{ "partNumber": 1, "etag": "e" }])), &hashes), "stale", "a part without a hash");
    // A stale session's progress is gone at once.
    assert_eq!(s.get(&families::AREGOLAND_CLOUD_TRANSFER_.key("t")).unwrap(), None);
}

#[test]
fn progress_for_another_file_is_never_resumed() {
    let (mut m, s) = rig();
    let mut other = prog(json!([]));
    other["size"] = json!(11);
    assert_eq!(resume(&mut m, &s, other, &["h1", "h2", "h3"]), "fresh");
    let mut no_session = prog(json!([]));
    no_session["uploadId"] = json!("");
    assert_eq!(resume(&mut m, &s, no_session, &["h1", "h2", "h3"]), "fresh");
}

#[test]
fn only_exact_content_is_skipped_and_a_wrong_download_refused() {
    let (m, _) = rig();
    let progress = prog(json!([{ "partNumber": 1, "etag": "e", "sha256": "h1" }, { "partNumber": 2, "etag": "e", "sha256": "X" }])).to_string();
    let skip = m.query(Card::Cloud, json!({ "transfer": { "q": "skip", "progress": progress, "hashes": ["h1", "h2", "h3"] } })).unwrap();
    assert_eq!(skip, json!([true, false, false]));
    let r = m.query(Card::Cloud, json!({ "transfer": { "q": "integrity", "actual": "aa", "expected": "bb" } })).unwrap();
    assert!(r.as_str().is_some_and(|t| t.starts_with("cloud_transfer_integrity_mismatch")));
}
