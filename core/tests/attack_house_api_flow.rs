//! Attacks on the house cloud API's flow rules (5201e, card 10 10.57): what a
//! bent tag, a request of another house, a forged decision, a borrowed
//! own-PC binding, a bent upload answer and a bent version get from the core.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_792_584_000_000;
const S: &str = "sp-a";
const T: &str = "2026-10-20T12:00:00.000Z";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn new() -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) });
        Rig { m, store }
    }
    fn put(&self, key: &str, v: Value) {
        self.store.put(&LocalKey::known(key).unwrap(), v.to_string().as_bytes()).unwrap();
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "houseApi": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
}

fn t(v: &Value) -> Value {
    Value::String(v.to_string())
}

#[test]
fn a_tag_cannot_be_blank_or_carry_its_padding() {
    let r = Rig::new();
    for blank in ["", " ", "\t\n", "\u{feff}", "\u{a0}\u{2003}"] {
        assert_eq!(r.ask(json!({ "q": "tagEntry", "fileId": "f", "tag": blank })), Value::Null, "{blank:?}");
    }
    assert_eq!(r.ask(json!({ "q": "tagEntry", "fileId": "f", "tag": "\u{feff} rot \n" })), json!({ "id": "f:rot", "tag": "rot" }));
    assert_eq!(r.ask(json!({ "q": "tagEntry", "fileId": "f", "tag": "a b" })), json!({ "id": "f:a b", "tag": "a b" }), "inner space stays");
}

#[test]
fn a_decision_holds_only_for_a_request_of_this_house() {
    let r = Rig::new();
    let req = |id: &str, space: &str, file: &str| json!({ "spaceId": space, "id": id, "spaceFileId": file, "requestedByDeviceId": "dev-m", "status": "pending", "updatedAt": T });
    r.put("aregoland_space_index_delete_requests", json!([req("r-1", S, "f-1"), req("r-2", "sp-b", "f-1"), req("r-3", S, "f-gone")]));
    r.put("aregoland_space_index_files", json!([{ "spaceId": S, "id": "f-1", "folderId": "fo", "storageKey": "k", "updatedAt": T }]));
    let plan = |id: &str, accept: bool| r.ask(json!({ "q": "decidePlan", "spaceId": S, "requestId": t(&json!(id)), "accept": accept }));
    assert_eq!(plan("r-2", true), Value::Null, "another house's request");
    assert_eq!(plan("r-nix", true), Value::Null);
    assert_eq!(r.ask(json!({ "q": "decidePlan", "spaceId": S, "requestId": "7", "accept": true })), Value::Null, "an id that is no text");
    assert_eq!(plan("r-1", false), json!({ "status": "rejected", "purge": null, "remove": null }), "a rejection touches no file");
    assert_eq!(plan("r-1", true), json!({ "status": "accepted", "purge": "\"f-1\"", "remove": "\"f-1\"" }));
    assert_eq!(plan("r-3", true), json!({ "status": "accepted", "purge": null, "remove": "\"f-gone\"" }), "no bytes to delete for a file not held");
    assert_eq!(r.ask(json!({ "q": "chainAllowed", "delegation": false, "founder": false })), json!(false));
}

#[test]
fn an_own_pc_binding_cannot_be_moved_by_another_bridge() {
    let r = Rig::new();
    r.put("aregoland_space_cloud_folder_secrets", json!([
        { "id": format!("{S}:fo:0"), "spaceId": S, "folderId": "fo", "position": 0, "provider": "aregoland-desktop", "secrets": {}, "config": { "desktop_device_id": "dev-pc" }, "updatedAt": T },
        { "id": format!("sp-b:fo:0"), "spaceId": "sp-b", "folderId": "fo", "position": 0, "provider": "aregoland-desktop", "secrets": {}, "config": { "desktop_device_id": "dev-evil" }, "updatedAt": T },
    ]));
    let bind = |space: &str, config: Value, me: &str, shell: bool| r.ask(json!({ "q": "desktopBinding", "spaceId": space, "folderId": "fo", "provider": "aregoland-desktop", "config": t(&config), "me": me, "desktopShell": shell }));
    // A re-sort on another desktop keeps the stored PC.
    assert_eq!(bind(S, json!({}), "dev-other-pc", true), json!("{\"desktop_device_id\":\"dev-pc\"}"));
    // Another house's binding is not this folder's.
    assert_eq!(bind("sp-c", json!({}), "dev-me", false), json!("{}"));
    // An empty binding it brings is no binding.
    assert_eq!(bind(S, json!({ "desktop_device_id": "" }), "dev-x", true), json!("{\"desktop_device_id\":\"dev-pc\"}"));
    // A browser never binds to itself.
    assert_eq!(bind("sp-c", json!({}), "dev-browser", false), json!("{}"));
}

#[test]
fn a_bent_upload_answer_neither_ends_nor_skips_the_chain_wrongly() {
    let r = Rig::new();
    let next = |stage: &str, adapter: bool, status: Value, ok: bool| r.ask(json!({ "q": "uploadNext", "stage": stage, "adapterError": adapter, "status": status, "ok": ok }));
    assert_eq!(next("put", false, json!(200), false), json!("fail"), "a 200 the response calls not ok is no success");
    assert_eq!(next("put", false, json!(507), true), json!("done"), "ok decides, not the status");
    assert_eq!(next("put", false, Value::Null, false), json!("fail"));
    assert_eq!(next("direct", true, json!(401), false), json!("fallthrough"), "a refusal is no full storage");
    assert_eq!(next("direct", false, json!(507), false), json!("fallthrough"), "only the storage adapter's own error counts");
    // A member's target never names a provider or a chain.
    let target: Value = serde_json::from_str(r.ask(json!({ "q": "uploadTarget", "spaceId": S, "fileId": "f", "slots": "[]" })).as_str().unwrap()).unwrap();
    assert_eq!(target["storage_provider"], "");
    assert_eq!(target["candidates"], json!([{ "position": 0, "provider": "", "storage_key": "space-cloud/sp-a/f", "upload_url": "" }]));
    let message = r.ask(json!({ "q": "folderDeleteMessage", "reasons": [] }));
    assert_eq!(message, json!("folder_delete_incomplete"));
}

#[test]
fn a_restore_or_commit_cannot_be_bent_across_files() {
    let r = Rig::new();
    r.put("aregoland_space_index_files", json!([{ "spaceId": S, "id": "f-1", "folderId": "fo", "storageKey": "k-now", "updatedAt": T }]));
    r.put("aregoland_space_index_versions", json!([
        { "spaceId": S, "id": "v-1", "fileId": "f-1", "storageKey": "k-old", "storageProvider": "s3", "mimeType": "a/b", "sizeBytes": 1, "createdAt": T, "mlsEpoch": null, "folderKeyId": null, "updatedAt": T },
        { "spaceId": S, "id": "v-now", "fileId": "f-1", "storageKey": "k-now", "updatedAt": T },
        { "spaceId": S, "id": "v-other", "fileId": "f-2", "storageKey": "k-now", "updatedAt": T },
    ]));
    let commit = |key: &str| r.ask(json!({ "q": "commitArchives", "spaceId": S, "fileId": "f-1", "storageKey": t(&json!(key)) }));
    assert_eq!(commit("k-new"), json!(false), "the current state is archived already (v-now)");
    assert_eq!(commit("k-now"), json!(false), "the same key: nothing to archive");
    assert_eq!(r.ask(json!({ "q": "commitArchives", "spaceId": S, "fileId": "f-nix", "storageKey": "\"k\"" })), json!(false));
    let plan = r.ask(json!({ "q": "restorePlan", "spaceId": S, "fileId": "\"f-1\"", "versionId": "\"v-1\"" }));
    assert_eq!(plan["archive"], json!(false), "the current state is archived already");
    let patch: Value = serde_json::from_str(plan["patch"].as_str().unwrap()).unwrap();
    assert_eq!(patch["storageKey"], "k-old");
    assert_eq!(patch["contentHash"], Value::Null, "a version without a hash restores none");
    assert_eq!(r.ask(json!({ "q": "restorePlan", "spaceId": S, "fileId": "\"f-nix\"", "versionId": "\"v-1\"" })), Value::Null, "no file, no restore");
}
