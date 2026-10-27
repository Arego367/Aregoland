//! Attacks on the house cloud's API rules (3835ct, card 10 10.57): whether a
//! storage secret leaks into the chain an API answer carries; whether a tree
//! that synced in bent (a cycle, a chain deeper than allowed) makes a folder
//! check loop or let a folder under itself; whether a purge deletes bytes
//! another record still needs; whether a later content hash can replace the
//! first; and whether a member's delete request can carry an unbounded text.
//! The writes, signatures and room gates themselves are the web's and other
//! parts'; these are the core's decisions around them.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const S: &str = "sp-haus-1";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn new() -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_792_584_000_000) });
        Rig { m, store }
    }
    fn put(&self, name: &str, v: Value) {
        self.store.put(&LocalKey::known(name).unwrap(), v.to_string().as_bytes()).unwrap();
    }
    fn ask(&self, mut q: Value, name: &str) -> Value {
        q["q"] = json!(name);
        self.m.query(Card::Cloud, json!({ "houseApi": q })).unwrap()
    }
    fn parsed(&self, q: Value, name: &str) -> Value {
        serde_json::from_str(self.ask(q, name).as_str().unwrap()).unwrap()
    }
}

fn j(v: Value) -> String {
    v.to_string()
}

#[test]
fn no_storage_secret_in_a_chain_answer() {
    let r = Rig::new();
    let slot = |pos: u32, provider: &str, config: Value| json!({ "id": format!("{S}:fo:{pos}"), "spaceId": S, "folderId": "fo", "position": pos, "provider": provider, "secrets": { "secretKey": "SECRET-IN-SLOT" }, "config": config, "updatedAt": "2026-10-21T11:00:00.000Z" });
    // The store keeps the secrets apart; its config holds only what may travel.
    r.put("aregoland_space_cloud_folder_secrets", json!([slot(0, "custom-s3", json!({ "endpoint": "https://s3.example" })), slot(1, "webdav", json!({ "url": "https://dav.example" }))]));
    let chain = r.ask(json!({ "spaceId": S, "folderId": "fo", "desktopShell": false }), "chain");
    assert!(!chain.as_str().unwrap().contains("SECRET-IN-SLOT"));
    // A chain just set carries the secrets in its input; the answer must not.
    let bound = json!([
        { "provider": "custom-s3", "config": { "endpoint": "https://s3.example", "accessKey": "AK", "secretKey": "S3-SECRET" } },
        { "provider": "webdav", "config": { "url": "https://dav.example", "username": "u", "password": "DAV-SECRET" } },
        { "provider": "nextcloud", "config": { "url": "https://nc.example", "username": "u", "password": "NC-SECRET" } },
    ]);
    let result = r.ask(json!({ "spaceId": S, "folderId": "fo", "bound": j(bound), "desktopShell": true }), "chainResult");
    for secret in ["S3-SECRET", "DAV-SECRET", "NC-SECRET"] {
        assert!(!result.as_str().unwrap().contains(secret), "{secret}");
    }
}

#[test]
fn a_bent_tree_neither_loops_nor_lets_a_folder_under_itself() {
    let r = Rig::new();
    let folder = |id: &str, parent: Value| json!({ "spaceId": S, "id": id, "parentFolderId": parent, "name": id, "updatedAt": "2026-10-21T11:00:00.000Z" });
    let mut list = vec![folder("a", json!(null)), folder("b", json!("a")), folder("x", json!("y")), folder("y", json!("x"))];
    // A chain deeper than allowed, as a bent sync could leave it.
    for i in 1..=40 {
        list.push(folder(&format!("d{i}"), if i == 1 { json!(null) } else { json!(format!("d{}", i - 1)) }));
    }
    r.put("aregoland_space_index_folders", Value::Array(list));
    // Under a cycle or below the limit nothing more is made, and the checks end.
    assert_eq!(r.ask(json!({ "spaceId": S, "parent": "\"x\"" }), "createOk"), json!(false));
    assert_eq!(r.ask(json!({ "spaceId": S, "parent": "\"d32\"" }), "createOk"), json!(false));
    assert_eq!(r.ask(json!({ "spaceId": S, "folderId": "\"a\"", "parent": "\"b\"" }), "moveCheck"), json!("folder_move_into_itself"));
    assert_eq!(r.ask(json!({ "spaceId": S, "folderId": "\"x\"", "parent": "\"y\"" }), "moveCheck"), json!("folder_move_into_itself"));
    assert_eq!(r.ask(json!({ "spaceId": S, "folderId": "\"d1\"", "parent": "\"a\"" }), "moveCheck"), json!("max_depth_exceeded"), "a subtree of 40 does not fit anywhere");
    // A delete of the cycle takes both and stops.
    assert_eq!(r.parsed(json!({ "spaceId": S, "folderId": "\"x\"" }), "subtree"), json!(["x", "y"]));
}

#[test]
fn a_purge_leaves_bytes_another_record_needs() {
    let r = Rig::new();
    let key = format!("space-cloud/{S}/shared");
    let file = |id: &str, k: &str| json!({ "spaceId": S, "id": id, "folderId": "fo", "storageKey": k, "updatedAt": "2026-10-21T11:00:00.000Z" });
    r.put("aregoland_space_index_files", json!([file("f-1", &key), file("f-2", &format!("space-cloud/{S}/f-2"))]));
    // f-2's archived version points at f-1's current bytes (two devices archived at once).
    r.put("aregoland_space_index_versions", json!([{ "spaceId": S, "id": "v-1", "fileId": "f-2", "storageKey": key, "updatedAt": "2026-10-21T11:00:00.000Z" }]));
    let f2 = file("f-2", &format!("space-cloud/{S}/f-2"));
    assert_eq!(r.parsed(json!({ "spaceId": S, "file": j(f2) }), "purgeKeys"), json!([format!("space-cloud/{S}/f-2")]), "f-2's own version key is f-1's: it stays");
    let f1 = file("f-1", &key);
    assert_eq!(r.parsed(json!({ "spaceId": S, "file": j(f1) }), "purgeKeys"), json!([]), "f-1's bytes are still f-2's version");
}

#[test]
fn the_first_content_hash_stays_and_a_request_text_is_bounded() {
    let r = Rig::new();
    let key = format!("space-cloud/{S}/f-1");
    let rec = json!({ "spaceId": S, "id": "f-1", "storageKey": key, "contentHash": "a".repeat(64) });
    let ok = |rec: &Value, h: String| r.ask(json!({ "record": j(rec.clone()), "storageKey": j(json!(key)), "contentHash": j(json!(h)) }), "contentHashOk");
    assert_eq!(ok(&rec, "b".repeat(64)), json!(false), "a record with a hash keeps it");
    let bare = json!({ "spaceId": S, "id": "f-1", "storageKey": key });
    assert_eq!(ok(&bare, "b".repeat(64)), json!(true));
    for bent in ["B".repeat(64), "b".repeat(65), format!("{}g", "b".repeat(63)), format!("{} ", "b".repeat(63))] {
        assert_eq!(ok(&bare, bent.clone()), json!(false), "{bent}");
    }
    let long = "z".repeat(100_000);
    let req = r.parsed(json!({ "spaceId": S, "id": "r", "now": "2026-10-21T12:00:00.000Z", "spaceFileId": "\"f-1\"", "requestedBy": "m", "reason": j(json!(long)) }), "newDeleteRequest");
    assert_eq!(req["reason"].as_str().unwrap().len(), 500);
    assert_eq!(req["status"], json!("pending"), "a request is always made open");
}
