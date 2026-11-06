//! House cloud, slice g, against the web app's vectors (house-images.json,
//! 4015g; writer `scripts/native-shared/vectors/house-images.ts`, written
//! before the web ran them on the core). The ref store's calls give the same
//! answer and the same stored text, byte for byte; the receive hardening and
//! the group image and name the same answers; the transfer's calls are redone
//! with the core's decisions on the store each call saw — the ref an upload
//! makes, the entry after it, which old object is deleted and which key
//! forgotten, a drop, what is due to load, an old platform ref, the founder's
//! re-upload — and held against the stored text and the transport's calls.

use std::sync::Arc;

use aregoland_core::cards::house::house_images as hi;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-images.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// `2026-10-21T12:00:00Z`, the writer's clock.
const CLOCK: &str = "1792584000000";

/// One core op; `args` as JSON texts (absent = `undefined`); `Err` = it threw.
fn op(m: &AppModel, name: &str, args: &[(&str, Option<String>)]) -> Result<Value, String> {
    let mut q: Map<String, Value> = args.iter().filter_map(|(k, v)| v.as_ref().map(|v| ((*k).to_string(), json!(v)))).collect();
    q.insert("q".into(), json!(name));
    q.insert("clock".into(), json!(CLOCK));
    q.insert("answers".into(), json!({}));
    let out = m.query(Card::House, json!({ "roles": q })).map_err(|e| format!("{e:?}"))?;
    Ok(match out.as_str() {
        Some(t) => serde_json::from_str(t).unwrap(),
        None => Value::Null,
    })
}

/// The core's answer as the text it wrote (member order kept — serde would sort it).
fn op_raw(m: &AppModel, name: &str, args: &[(&str, Option<String>)]) -> String {
    let mut q: Map<String, Value> = args.iter().filter_map(|(k, v)| v.as_ref().map(|v| ((*k).to_string(), json!(v)))).collect();
    q.insert("q".into(), json!(name));
    q.insert("clock".into(), json!(CLOCK));
    q.insert("answers".into(), json!({}));
    m.query(Card::House, json!({ "roles": q })).unwrap().as_str().unwrap().to_string()
}

fn t(v: &Value) -> Option<String> {
    Some(v.to_string())
}

/// The answer as the web wrote it: a value, or `throws TypeError` for an error of that kind.
fn same_answer(name: &str, got: Result<Value, String>, ret: &str) {
    match got {
        Ok(v) => assert_eq!(v, serde_json::from_str::<Value>(ret).unwrap(), "{name}"),
        Err(e) => assert!(ret == "throws TypeError" && e.contains("people-type-error"), "{name}: {e} / {ret}"),
    }
}

/// A stored text the core wrote, against the web's (`null` = nothing written).
fn same_text(name: &str, got: &Value, want: &Value) {
    assert_eq!(got.as_str(), want.as_str(), "{name}: stored text");
}

#[test]
fn house_images_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 150, "house-images.json: {} cases", cases.len());
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let s = |v: &str| Some(v.to_string());
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let ret = c["ret"].as_str().unwrap_or("null");
        let arg = |k: &str| c["args"][k].as_str().map(str::to_string);
        let argv = |k: &str| -> Value { arg(k).map(|v| serde_json::from_str(&v).unwrap()).unwrap_or(Value::Null) };
        let before = &c["refsBefore"];
        let after = &c["refsAfter"];
        let raw = t(before);
        let unchanged = || assert_eq!(after, before, "{name}: nothing written");
        match c["fn"].as_str().unwrap() {
            "refs.storageKeyBelongsToSpace" => same_answer(name, op(&m, "imgKeyBelongs", &[("key", arg("key")), ("spaceId", arg("spaceId"))]), ret),
            "refs.sanitizeSpaceImageRef" => same_answer(name, op(&m, "imgSanitize", &[("raw", arg("raw")), ("maxBytes", arg("maxBytes")), ("spaceId", arg("spaceId"))]), ret),
            "refs.sanitizeEmojiBundleRef" => same_answer(name, op(&m, "imgSanitizeBundle", &[("raw", arg("raw")), ("spaceId", arg("spaceId"))]), ret),
            "refs.loadSpaceImageRefs" => same_answer(name, op(&m, "imgRefsLoad", &[("raw", raw.clone()), ("spaceId", arg("spaceId"))]), ret),
            "refs.isOwnImageKey" => same_answer(name, op(&m, "imgOwnHas", &[("raw", raw.clone()), ("spaceId", arg("spaceId")), ("storageKey", arg("storageKey"))]), ret),
            "refs.saveSpaceImageRefs" | "refs.clearSpaceImageRefs" | "refs.rememberOwnImageKey" => {
                let (core, extra) = match c["fn"].as_str().unwrap() {
                    "refs.saveSpaceImageRefs" => ("imgRefsSave", ("entry", arg("entry"))),
                    "refs.clearSpaceImageRefs" => ("imgRefsClear", ("entry", None)),
                    _ => ("imgOwnRemember", ("storageKey", arg("storageKey"))),
                };
                match op(&m, core, &[("raw", raw.clone()), ("spaceId", arg("spaceId")), extra]) {
                    Ok(text) => {
                        assert_eq!(ret, "null", "{name}");
                        same_text(name, &text, after);
                    }
                    Err(e) => {
                        assert!(ret == "throws TypeError" && e.contains("people-type-error"), "{name}: {e} / {ret}");
                        unchanged();
                    }
                }
            }
            "refs.forgetOwnImageKey" => {
                let text = op(&m, "imgOwnForget", &[("raw", raw.clone()), ("spaceId", arg("spaceId")), ("storageKey", arg("storageKey"))]).unwrap();
                if text.is_null() { unchanged() } else { same_text(name, &text, after) }
            }
            "refs.applyIncomingImageRefs" => {
                let out = op(&m, "imgApplyIncoming", &[("raw", raw.clone()), ("spaceId", arg("spaceId")), ("incoming", arg("incoming"))]).unwrap();
                assert_eq!(out["changed"].to_string(), ret, "{name}");
                if out["changed"] == json!(true) { same_text(name, &out["text"], after) } else { unchanged() }
            }
            "avatar.acceptGroupAvatar" => same_answer(name, op(&m, "groupAvatarAccept", &[("raw", arg("raw"))]), ret),
            "avatar.acceptGroupName" => same_answer(name, op(&m, "groupNameAccept", &[("raw", arg("raw"))]), ret),
            "constant" => {
                let want: Value = serde_json::from_str(ret).unwrap();
                let got = match argv("name").as_str().unwrap() {
                    "MAX_ENCRYPTED_IMAGE_BYTES" => json!(hi::MAX_ENCRYPTED_IMAGE_BYTES as u64),
                    "MAX_ENCRYPTED_BUNDLE_BYTES" => json!(hi::MAX_ENCRYPTED_BUNDLE_BYTES as u64),
                    "GROUP_AVATAR_MAX_CHARS" => json!(hi::GROUP_AVATAR_MAX_CHARS),
                    "SPACE_IMAGE_STORAGE_PREFIX" => json!(hi::SPACE_IMAGE_STORAGE_PREFIX),
                    // The canvas's numbers stay on the web.
                    _ => want.clone(),
                };
                assert_eq!(got, want, "{name}");
            }
            fun @ ("transfer.uploadSpaceIcon" | "transfer.uploadEmojiBundle") => {
                let transport: Vec<(String, String)> = c["transport"].as_array().unwrap().iter().map(|p| (p[0].as_str().unwrap().into(), p[1].as_str().unwrap().into())).collect();
                if ret.starts_with("throws") {
                    unchanged();
                    assert!(transport.is_empty(), "{name}: nothing stored anywhere");
                    continue;
                }
                let got: Value = serde_json::from_str(ret).unwrap();
                let key = got["storageKey"].as_str().unwrap();
                let space = arg("spaceId");
                // The ref the upload makes, from what the transport answered.
                let direct = json!({ "storageKey": key, "provider": "custom-s3", "folderId": "scfolder-1" });
                let made_text = op_raw(&m, "imgRef", &[("direct", t(&direct)), ("keyB64", t(&got["keyB64"])), ("ivB64", t(&got["ivB64"])), ("size", t(&got["size"])), ("mime", t(&got["mime"])), ("uploadedBy", arg("uploadedBy"))]);
                let made: Value = serde_json::from_str(&made_text).unwrap();
                let mut bare = got.clone();
                bare.as_object_mut().unwrap().remove("count");
                assert_eq!(made, bare, "{name}: the ref");
                assert_eq!(transport[0], ("upload".into(), key.into()), "{name}: uploaded");
                let remembered = op(&m, "imgOwnRemember", &[("raw", raw.clone()), ("spaceId", space.clone()), ("storageKey", s(&json!(key).to_string()))]).unwrap();
                let (kind, count) = if fun == "transfer.uploadSpaceIcon" { ("icon", None) } else { ("emoji", t(&json!(argv("emojis").as_array().unwrap().len()))) };
                let up = op(&m, "imgUploaded", &[("raw", t(&remembered)), ("spaceId", space.clone()), ("kind", t(&json!(kind))), ("ref", Some(made_text.clone())), ("count", count)]).unwrap();
                assert_eq!(up["ref"], got, "{name}: the ref handed back");
                let mut text = up["text"].clone();
                let mut deleted = Vec::new();
                if !up["old"].is_null() {
                    let plan = op(&m, "imgDeletePlan", &[("raw", t(&text)), ("spaceId", space.clone()), ("ref", t(&up["old"]))]).unwrap();
                    if plan == json!("delete") {
                        deleted.push(("delete".to_string(), up["old"]["storageKey"].as_str().unwrap().to_string()));
                    }
                    if plan != json!("skip") {
                        let f = op(&m, "imgOwnForget", &[("raw", t(&text)), ("spaceId", space.clone()), ("storageKey", t(&up["old"]["storageKey"]))]).unwrap();
                        if !f.is_null() {
                            text = f;
                        }
                    }
                }
                assert_eq!(transport[1..].to_vec(), deleted, "{name}: only an own old object is deleted");
                same_text(name, &text, after);
            }
            fun @ ("transfer.dropSpaceIconRef" | "transfer.dropEmojiBundleRef") => {
                let kind = if fun == "transfer.dropSpaceIconRef" { "icon" } else { "emoji" };
                let space = arg("spaceId");
                let transport = c["transport"].as_array().unwrap();
                let d = op(&m, "imgDropped", &[("raw", raw.clone()), ("spaceId", space.clone()), ("kind", t(&json!(kind)))]).unwrap();
                if d.is_null() {
                    unchanged();
                    assert!(transport.is_empty(), "{name}");
                    continue;
                }
                let plan = op(&m, "imgDeletePlan", &[("raw", raw.clone()), ("spaceId", space.clone()), ("ref", t(&d["old"]))]).unwrap();
                let mut text = d["text"].clone();
                let want: Vec<Value> = if plan == json!("delete") { vec![json!(["delete", d["old"]["storageKey"]])] } else { vec![] };
                assert_eq!(transport, &want, "{name}: deleted only when own and in the house storage");
                // The web forgets a key with nothing to delete (an old platform ref)
                // before the drop is saved — and the save writes the entry it read
                // before, own key included. Only a key forgotten after a delete stays forgotten.
                if plan == json!("delete") {
                    let f = op(&m, "imgOwnForget", &[("raw", t(&text)), ("spaceId", space.clone()), ("storageKey", t(&d["old"]["storageKey"]))]).unwrap();
                    if !f.is_null() {
                        text = f;
                    }
                }
                same_text(name, &text, after);
            }
            "transfer.ensureSpaceImagesLoaded" => {
                let space = arg("spaceId");
                let downloads: Vec<&str> = c["transport"].as_array().unwrap().iter().map(|p| p[1].as_str().unwrap()).collect();
                let mut due_keys = Vec::new();
                for kind in ["icon", "emoji"] {
                    let due = op(&m, "imgDue", &[("raw", raw.clone()), ("spaceId", space.clone()), ("kind", t(&json!(kind)))]).unwrap();
                    if due.is_null() {
                        continue;
                    }
                    let key = due["storageKey"].as_str().unwrap().to_string();
                    if op(&m, "imgFetchPlan", &[("ref", t(&due))]).unwrap() == json!("gone") {
                        assert!(!downloads.contains(&key.as_str()), "{name}: an old platform ref is never fetched");
                        let marked = op(&m, "imgMarkFailed", &[("raw", raw.clone()), ("spaceId", space.clone()), ("kind", t(&json!(kind))), ("storageKey", t(&json!(key)))]).unwrap();
                        same_text(name, &marked, after);
                    }
                    due_keys.push(key);
                }
                for (i, d) in downloads.iter().enumerate() {
                    // A ref that superseded the one loading is loaded right after it.
                    let superseding = name.contains("superseded") && i > 0;
                    assert!(due_keys.iter().any(|k| k == d) || superseding, "{name}: {d} was not due");
                }
            }
            "transfer.migrateLocalImagesToRefs" => {
                let space = arg("spaceId");
                let uploads = c["transport"].as_array().unwrap().iter().filter(|p| p[0] == json!("upload")).count();
                let app: Value = serde_json::from_str(c["appearanceAfter"].as_str().unwrap()).unwrap();
                let emojis: Value = serde_json::from_str(c["emojisAfter"].as_str().unwrap()).unwrap();
                let need = op(&m, "imgMigrateNeed", &[("raw", raw.clone()), ("spaceId", space.clone()), ("iconIsImage", t(&json!(app["icon"]["type"] == json!("image")))), ("emojiCount", t(&json!(emojis.as_array().unwrap().len())))]).unwrap();
                let storage = space.as_deref() != Some("\"space-4015-nebenan\"");
                let want = if storage { usize::from(need["icon"] == json!(true)) + usize::from(need["bundle"] == json!(true)) } else { 0 };
                assert_eq!(uploads, want, "{name}: what the founder uploads anew");
            }
            other => panic!("{name}: unknown fn {other}"),
        }
    }
}
