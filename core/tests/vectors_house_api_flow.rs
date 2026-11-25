//! The house cloud API's flow rules (5201e, card 10 10.57) against the web
//! app's vectors (house-api-flow.json; writer
//! `scripts/native-shared/vectors/house-api-flow.ts`, written before
//! `space-cloud-api.ts` asked these rules of the core). Each rule is asked on
//! the stores its step ran on, and what the web did must follow from the
//! core's answer: the stored tags, the records that go with a file, the
//! delete-request decision, who sets the chain and an own-PC binding, the
//! upload targets, the upload chain's steps, whether a commit or restore
//! archives and what a restore writes, the trash, a folder delete's message.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-api-flow.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
}

/// The rig at a step: its clock and the stores it ran on.
fn at(s: &Value) -> Rig {
    let store = Arc::new(MemoryStore::default());
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(s["now"].as_i64().unwrap()) });
    for (k, t) in s["before"].as_object().unwrap() {
        if let Some(t) = t.as_str() {
            store.put(&LocalKey::known(k).unwrap_or_else(|| panic!("no key {k}")), t.as_bytes()).unwrap();
        }
    }
    Rig { m }
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "houseApi": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
}

fn t(v: &Value) -> Value {
    if v.is_null() { Value::Null } else { Value::String(v.to_string()) }
}

fn step<'a>(v: &'a Value, name: &str) -> &'a Value {
    v["steps"].as_array().unwrap().iter().find(|s| s["name"] == name).unwrap_or_else(|| panic!("no step {name}"))
}

fn ret(s: &Value) -> Value {
    s["ret"].as_str().map(|r| serde_json::from_str(r).unwrap()).unwrap_or(Value::Null)
}

fn throws(s: &Value) -> Option<String> {
    ret(s)["throws"].as_str().map(str::to_string)
}

/// The ids of the records a step's sends removed, of a kind.
fn removed(s: &Value, kind: &str) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for x in s["sends"].as_array().unwrap() {
        if x[1] == "remove" && x[2] == kind && !out.contains(&x[3]) {
            out.push(x[3].clone());
        }
    }
    out
}

#[test]
fn tags_and_the_records_of_a_file() {
    let v = vectors();
    for (name, tag, want) in [("add a padded tag", "  gelb ", Some("gelb")), ("add an empty tag", "   ", None), ("remove a padded tag", " blau", Some("blau")), ("remove an empty tag", "", None)] {
        let s = step(&v, name);
        let got = at(s).ask(json!({ "q": "tagEntry", "fileId": "fi-1", "tag": tag }));
        match want {
            None => {
                assert_eq!(got, Value::Null, "{name}");
                assert!(throws(s).unwrap().ends_with("empty tag"), "{name}");
            }
            Some(w) => {
                assert_eq!(got, json!({ "id": format!("fi-1:{w}"), "tag": w }), "{name}");
                let tags = s["index"]["fileTag"].as_array().unwrap();
                assert_eq!(tags.contains(&json!(format!("fi-1:{w}"))), name.starts_with("add"), "{name}");
            }
        }
    }
    // An accepted request takes the file with exactly the tags and versions the core names.
    let s = step(&v, "accept one: bytes, then the file, its tags and versions");
    let parts = at(s).ask(json!({ "q": "fileParts", "spaceId": v["space"], "fileId": "fi-1" }));
    let tags: Vec<Value> = serde_json::from_str(parts["tags"].as_str().unwrap()).unwrap();
    let versions: Vec<Value> = serde_json::from_str(parts["versions"].as_str().unwrap()).unwrap();
    assert_eq!(tags, removed(s, "fileTag"));
    assert_eq!(versions, removed(s, "fileVersion"));
}

#[test]
fn the_delete_request_decisions() {
    let v = vectors();
    let space = v["space"].as_str().unwrap();
    let mut played = 0;
    for s in v["steps"].as_array().unwrap().iter().filter(|s| ["decide", "reject", "accept"].iter().any(|p| s["name"].as_str().unwrap().starts_with(p))) {
        let name = s["name"].as_str().unwrap();
        // The request id the step decided is the one whose status changed (or, for the refusals, none).
        let accept = name.starts_with("accept");
        let r = at(s);
        let before: Vec<Value> = serde_json::from_str(s["before"]["aregoland_space_index_delete_requests"].as_str().unwrap_or("[]")).unwrap();
        let space_of = if name.contains("another house") { v["otherSpace"].as_str().unwrap() } else { space };
        let target = if name == "decide an unknown request" { json!("nix") } else {
            let wanted = if name.starts_with("reject") || name.contains("another house") { "fi-sub" } else if name.contains("no path") { "fi-od" } else { "fi-1" };
            before.iter().find(|q| q["spaceFileId"] == wanted).unwrap()["id"].clone()
        };
        let plan = r.ask(json!({ "q": "decidePlan", "spaceId": space_of, "requestId": t(&target), "accept": accept }));
        match throws(s).as_deref() {
            Some(e) if e.ends_with("request_not_found") => assert_eq!(plan, Value::Null, "{name}"),
            Some(e) => {
                // The bytes went first and failed: the core named a file to purge.
                assert!(e.starts_with("unsupported_provider"), "{name}: {e}");
                assert!(!plan["purge"].is_null(), "{name}");
            }
            None => {
                assert_eq!(plan["status"].as_str(), ret(s)["status"].as_str(), "{name}");
                assert_eq!(plan["remove"].is_null(), !accept, "{name}");
                if accept {
                    assert!(!s["storage"].as_array().unwrap().is_empty(), "{name}: the bytes went first");
                }
            }
        }
        played += 1;
    }
    assert_eq!(played, 5);
}

#[test]
fn the_chain_and_its_own_pc_binding() {
    let v = vectors();
    let r = at(step(&v, "a member sets the chain"));
    assert_eq!(r.ask(json!({ "q": "chainAllowed", "delegation": false, "founder": false })), json!(false));
    assert_eq!(throws(step(&v, "a member sets the chain")).as_deref(), Some("chain_not_allowed"));
    assert_eq!(r.ask(json!({ "q": "chainAllowed", "delegation": true, "founder": false })), json!(true));
    assert!(throws(step(&v, "a member with a grant sets the chain")).is_none());
    let s = step(&v, "the founder re-sorts an own-PC chain");
    // No binding stored for the folder and not the desktop shell: the entry stays as it came.
    let ask_bound = |shell: bool| -> Value {
        let b = at(s).ask(json!({ "q": "desktopBinding", "spaceId": v["space"], "folderId": "fo-desk", "provider": "aregoland-desktop", "config": "{}", "me": v["me"], "desktopShell": shell }));
        serde_json::from_str(b.as_str().unwrap()).unwrap()
    };
    assert_eq!(ask_bound(false), json!({}));
    let provider = ret(s)["providers"].as_array().unwrap().iter().find(|p| p["provider"] == "aregoland-desktop").cloned().unwrap();
    assert_eq!(provider["config"], json!({}), "the web set no binding either");
    // In the desktop shell it binds to this device; a binding it brings stays.
    assert_eq!(ask_bound(true), json!({ "desktop_device_id": v["me"] }));
    let brought = at(s).ask(json!({ "q": "desktopBinding", "spaceId": v["space"], "folderId": "fo-desk", "provider": "aregoland-desktop", "config": "{\"desktop_device_id\":\"dev-x\"}", "me": v["me"], "desktopShell": true }));
    assert_eq!(brought, json!("{\"desktop_device_id\":\"dev-x\"}"));
    let other = at(s).ask(json!({ "q": "desktopBinding", "spaceId": v["space"], "folderId": "fo-desk", "provider": "custom-s3", "config": "{\"bucket\":\"b\"}", "me": v["me"], "desktopShell": true }));
    assert_eq!(other, json!("{\"bucket\":\"b\"}"), "other providers pass unchanged");
}

#[test]
fn the_upload_targets() {
    let v = vectors();
    let space = v["space"].as_str().unwrap();
    for name in ["an upload target on the bridge", "an upload target where this device has no slot", "a version target on the bridge", "a version target of a file with no path", "a version target of an unknown file"] {
        let s = step(&v, name);
        let web = ret(s);
        let slots: Vec<Value> = web["candidates"].as_array().unwrap().iter().filter(|c| c["provider"] != "").map(|c| json!({ "position": c["position"], "provider": c["provider"] })).collect();
        let mut q = json!({ "q": "uploadTarget", "spaceId": space, "fileId": web["file_id"], "slots": Value::String(Value::Array(slots).to_string()) });
        if let Some(ver) = web["version_id"].as_str() {
            q["versionId"] = json!(ver);
        }
        let got = at(s).ask(q);
        assert_eq!(got.as_str().unwrap(), s["ret"].as_str().unwrap(), "{name}: the same target, key for key");
    }
}

#[test]
fn the_upload_chain_steps() {
    let v = vectors();
    let r = at(step(&v, "an empty chain"));
    let next = |stage: &str, adapter: bool, status: f64, ok: bool| r.ask(json!({ "q": "uploadNext", "stage": stage, "adapterError": adapter, "status": status, "ok": ok }));
    // A full storage moves on: the full bucket, then the next slot.
    assert_eq!(next("direct", true, 507.0, false), json!("next"));
    assert_eq!(step(&v, "a full storage, then the next slot")["storage"].as_array().unwrap().len(), 2);
    // A refused direct upload falls through to the candidate's server way.
    assert_eq!(next("direct", true, 403.0, false), json!("fallthrough"));
    assert!(step(&v, "a refused direct upload falls through to the next")["storage"].as_array().unwrap().iter().any(|x| x.as_str().unwrap().contains("upload.example")));
    assert_eq!(next("direct", false, 507.0, false), json!("fallthrough"));
    // The server way: taken, full (next), refused (the error, then the next candidate).
    assert_eq!(next("put", false, 201.0, true), json!("done"));
    assert_eq!(next("put", false, 507.0, false), json!("next"));
    assert_eq!(next("put", false, 403.0, false), json!("fail"));
    assert_eq!(ret(step(&v, "server URLs: full, then taken"))["storage_key"], "k-b");
    assert_eq!(next("noUrl", false, 0.0, false), json!("next"));
    assert_eq!(throws(step(&v, "no URL and no direct way")).as_deref(), Some("direct_only_no_server_url:onedrive"));
}

#[test]
fn commits_and_restores() {
    let v = vectors();
    let space = v["space"].as_str().unwrap();
    for (name, key, archives) in [("commit a new version: the old state archived", "space-cloud/sp-api-1/fi-1/v-new", true), ("commit the same key again: nothing archived", "space-cloud/sp-api-1/fi-1/v-new", false)] {
        let s = step(&v, name);
        let got = at(s).ask(json!({ "q": "commitArchives", "spaceId": space, "fileId": "fi-1", "storageKey": t(&json!(key)) }));
        assert_eq!(got, json!(archives), "{name}");
        let added = s["sends"].as_array().unwrap().iter().any(|x| x[1] == "add" && x[2] == "fileVersion");
        assert_eq!(added, archives, "{name}: an archive went out");
    }
    let s = step(&v, "restore a version: the current one archived, the chosen one current");
    let plan = at(s).ask(json!({ "q": "restorePlan", "spaceId": space, "fileId": "\"fi-1\"", "versionId": "\"v-a\"" }));
    assert_eq!(plan["archive"], json!(true));
    let patch: Value = serde_json::from_str(plan["patch"].as_str().unwrap()).unwrap();
    let restored = ret(s);
    for (k, w) in [("storageKey", "storage_key"), ("storageProvider", "storage_provider"), ("mimeType", "mime_type"), ("sizeBytes", "size_bytes"), ("contentHash", "content_hash")] {
        assert_eq!(patch[k], restored[w], "restore: {k}");
    }
    assert_eq!(removed(s, "fileVersion"), vec![json!("v-a")]);
    let s = step(&v, "restore an unknown version");
    assert_eq!(at(s).ask(json!({ "q": "restorePlan", "spaceId": space, "fileId": "\"fi-1\"", "versionId": "\"v-nix\"" })), Value::Null);
    assert!(s["sends"].as_array().unwrap().is_empty());
}

#[test]
fn the_trash_and_a_folder_delete_that_could_not_finish() {
    let v = vectors();
    let s = step(&v, "empty the trash: one purged, one with no path stays");
    let ids: Vec<Value> = serde_json::from_str(at(s).ask(json!({ "q": "trashIds", "spaceId": v["space"] })).as_str().unwrap()).unwrap();
    let mut sorted = ids.clone();
    sorted.sort_by_key(|i| i.as_str().unwrap().to_string());
    assert_eq!(sorted, vec![json!("fi-od"), json!("fi-sub")], "both trashed files are tried");
    assert_eq!(ret(s)["purged"], json!(1));
    let r = at(s);
    let msg = |reasons: Value| r.ask(json!({ "q": "folderDeleteMessage", "reasons": reasons }));
    assert_eq!(msg(json!(["unsupported_provider:onedrive"])).as_str(), throws(step(&v, "delete a folder: one reason")).as_deref());
    assert_eq!(msg(json!(["unsupported_provider:onedrive", "purge_secret_missing"])).as_str(), throws(step(&v, "delete a folder: two reasons")).as_deref());
    assert_eq!(msg(json!(["a", "a", "a"])), json!("a"));
}
