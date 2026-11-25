//! The house cloud API's flow rules (N2, 5201e, card 10 10.57) — questions of
//! part `houseApi`, from the web app's `space-cloud-api.ts`. Vectors:
//! `house-api-flow.json`.
//!
//! [`super::house_api`] holds the records, views, the folder tree and the
//! byte keys. Here: a tag as it is stored (trimmed; an empty one refused) and
//! the records that go with a file (its tags and versions); an "own PC"
//! chain entry's binding when the chain is set (it keeps the PC it was set
//! up on); the upload target of a bridge (from its slots) and of a member
//! (no chain — the bridge resolves it); what a failed step of the upload
//! chain means (a full storage moves on, another direct failure falls
//! through to the candidate's server way, a refused server answer moves on);
//! whether a commit or a restore archives the current state, and a restore's
//! new content; a delete request's decision (a request of this house; on
//! accept the bytes first); who may set the chain; the files in the trash;
//! the message of a folder delete that could not finish. The adapters, the
//! bytes, the platform's facts (which providers have a home-made path, the
//! desktop shell) and the name order (ICU's German collation) stay on the web.

use super::house_api::{archived, desktop_configs, storage_key};
use super::house_index::HouseIndex;
use super::house_relay::full;
use super::storage::{resolve_binding, slot_device, DESKTOP_SLOT_DEVICE_FIELD};
use super::Obj;
use crate::jsv::jv::{lossy, Jv};
use crate::transport::sync::json::JsObject;
use crate::viewmodel::{Context, CoreError};
use serde_json::{json, Value};

/// JavaScript's `String.prototype.trim`.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

fn obj(pairs: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in pairs {
        o.set(k, v);
    }
    Jv::Obj(o)
}

/// A tag as it is stored: trimmed, its record id `<file>:<tag>`; an empty one is none.
pub fn tag_entry(file: &str, tag: &str) -> Option<(String, String)> {
    let t = js_trim(tag);
    (!t.is_empty()).then(|| (format!("{file}:{t}"), t.to_string()))
}

fn is(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|x| x.is_str(s))
}

/// The records that go with a file: its tags and its versions (ids, store order).
pub fn file_parts(ix: &HouseIndex, space: &str, file: &str) -> Result<(Vec<Jv>, Vec<Jv>), CoreError> {
    let of = |kind: &str| -> Result<Vec<Jv>, CoreError> {
        Ok(ix.read(kind, space)?.into_iter().filter(|r| is(r.get("fileId"), file)).map(|r| r.get("id").cloned().unwrap_or(Jv::Null)).collect())
    };
    Ok((of("fileTag")?, of("fileVersion")?))
}

/// `withSpaceDesktopSlotBinding`: an "own PC" entry is bound to the PC it was
/// set up on — the binding it brings, else the one stored for the folder,
/// else (only in the desktop shell) this device. Other entries pass unchanged.
pub fn desktop_binding(cx: &Context, space: &str, folder: &str, provider: &str, config: Option<Jv>, me: &str, desktop_shell: bool) -> Option<Jv> {
    if provider != "aregoland-desktop" {
        return config;
    }
    let existing = desktop_configs(cx, space, folder).iter().find_map(|c| slot_device(Some(c)));
    let Some(bound) = resolve_binding(slot_device(config.as_ref()).as_deref(), existing.as_deref(), me, desktop_shell) else { return config };
    let mut o = match &config {
        Some(c @ Jv::Obj(_)) => c.spread(),
        Some(Jv::Null) | None => JsObject::new(),
        Some(other) => other.spread(),
    };
    o.set(DESKTOP_SLOT_DEVICE_FIELD, Jv::s(&bound));
    Some(Jv::Obj(o))
}

/// The upload target: on a bridge with its usable slots `(position, provider)`
/// (a version: its file's provider at position 0), on a member none — then
/// the candidate names only the key (the bridge resolves the chain).
pub fn upload_target(space: &str, file: &str, version: Option<&str>, slots: &[(Jv, String)]) -> Jv {
    let key = storage_key(space, file, version);
    let candidates: Vec<Jv> = if slots.is_empty() {
        vec![obj(vec![("position", Jv::Num(0.0)), ("provider", Jv::s("")), ("storage_key", Jv::s(&key)), ("upload_url", Jv::s(""))])]
    } else {
        slots.iter().map(|(p, prov)| obj(vec![("position", p.clone()), ("provider", Jv::s(prov)), ("storage_key", Jv::s(&key)), ("upload_url", Jv::s(""))])).collect()
    };
    let provider = slots.first().map(|(_, p)| p.clone()).unwrap_or_default();
    match version {
        None => obj(vec![
            ("file_id", Jv::s(file)), ("storage_key", Jv::s(&key)), ("storage_provider", Jv::s(&provider)), ("upload_url", Jv::s("")), ("candidates", Jv::Arr(candidates)),
        ]),
        Some(v) => obj(vec![
            ("space_id", Jv::s(space)), ("file_id", Jv::s(file)), ("version_id", Jv::s(v)), ("storage_key", Jv::s(&key)),
            ("storage_provider", Jv::s(&provider)), ("upload_url", Jv::s("")), ("candidates", Jv::Arr(candidates)),
        ]),
    }
}

/// A failed step of the upload chain: `next` candidate, `fallthrough` to this
/// candidate's server way, or `done`.
pub fn upload_next(stage: &str, adapter_error: bool, status: f64, ok: bool) -> &'static str {
    match stage {
        // A direct upload failed: only a full storage moves on.
        "direct" => if adapter_error && full(status) { "next" } else { "fallthrough" },
        // A candidate seeded on this device has no server way.
        "noUrl" => "next",
        // The server way answered.
        _ => {
            if ok {
                "done"
            } else if full(status) {
                "next"
            } else {
                "fail"
            }
        }
    }
}

/// Whether committing new content archives the current state: the file is
/// known, its key changes, and that state is not archived yet.
pub fn commit_archives(ix: &HouseIndex, space: &str, file: &str, key: &Jv) -> Result<bool, CoreError> {
    let Some(prev) = ix.read_one("file", Some(&Jv::s(file)))? else { return Ok(false) };
    let pk = prev.get("storageKey").cloned().unwrap_or(Jv::Null);
    Ok(pk != *key && !archived(ix, space, &Jv::s(file), &pk)?)
}

/// A restore: whether the current state is archived first, and the file's new content.
pub fn restore_plan(ix: &HouseIndex, space: &str, file: &Jv, version: &Jv) -> Result<Option<(bool, Jv)>, CoreError> {
    let Some(v) = ix.read_one("fileVersion", Some(version))? else { return Ok(None) };
    let Some(f) = ix.read_one("file", Some(file))? else { return Ok(None) };
    let fk = f.get("storageKey").cloned().unwrap_or(Jv::Null);
    let vk = v.get("storageKey").cloned().unwrap_or(Jv::Null);
    let archive = fk != vk && !archived(ix, space, file, &fk)?;
    let g = |k: &str| v.get(k).cloned().unwrap_or(Jv::Null);
    let hash = match v.get("contentHash") {
        None | Some(Jv::Null) => Jv::Null,
        Some(h) => h.clone(),
    };
    let patch = obj(vec![
        ("storageKey", g("storageKey")), ("storageProvider", g("storageProvider")), ("mimeType", g("mimeType")), ("sizeBytes", g("sizeBytes")),
        ("contentAt", g("createdAt")), ("mlsEpoch", g("mlsEpoch")), ("folderKeyId", g("folderKeyId")), ("contentHash", hash),
    ]);
    Ok(Some((archive, patch)))
}

/// A delete request's decision: `None` = no request of this house; else its
/// new status and, on accept, the file whose bytes go first (if it is known).
pub fn decide_plan(ix: &HouseIndex, space: &str, request: &Jv, accept: bool) -> Result<Option<(&'static str, Option<Jv>, Option<Jv>)>, CoreError> {
    let Some(rec) = ix.read_one("fileDeleteRequest", Some(request))? else { return Ok(None) };
    if !is(rec.get("spaceId"), space) {
        return Ok(None);
    }
    let status = if accept { "accepted" } else { "rejected" };
    let target = rec.get("spaceFileId").cloned().unwrap_or(Jv::Null);
    let purge = if accept { ix.read_one("file", Some(&target))?.map(|_| target.clone()) } else { None };
    Ok(Some((status, purge, accept.then_some(target))))
}

/// Who may set a folder's provider chain: the founder (any of his devices) or a holder of a grant.
pub fn chain_allowed(delegation: bool, founder: bool) -> bool {
    delegation || founder
}

/// The files in the house's trash (ids, store order).
pub fn trash_ids(ix: &HouseIndex, space: &str) -> Result<Vec<Jv>, CoreError> {
    Ok(ix.read("file", space)?.into_iter().filter(|r| r.get("deletedAt").is_some_and(Jv::truthy)).map(|r| r.get("id").cloned().unwrap_or(Jv::Null)).collect())
}

/// A folder delete that could not finish: the one reason when all share it, else `folder_delete_incomplete`.
pub fn folder_delete_message(reasons: &[String]) -> String {
    match reasons.first() {
        Some(first) if reasons.iter().all(|r| r == first) => first.clone(),
        _ => "folder_delete_incomplete".into(),
    }
}

// ── the questions (`{ houseApi: … }`) ───────────────────────────────────────

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn jv(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud houseApi: `{k}` is no JSON"))),
    }
}

fn s(m: &mut Obj, k: &str) -> Result<String, CoreError> {
    m.string(k).map_err(bad)
}

fn flag(m: &mut Obj, k: &str) -> bool {
    m.value(k).is_some_and(|v| v.truthy())
}

fn num(m: &mut Obj, k: &str) -> f64 {
    match m.value(k) {
        Some(Jv::Num(n)) => n,
        _ => f64::NAN,
    }
}

fn texts(v: Vec<Jv>) -> Value {
    Value::String(Jv::Arr(v).text())
}

pub(super) fn query(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let ix = HouseIndex::new(cx);
    Ok(match q {
        "tagEntry" => {
            let (file, tag) = (s(m, "fileId")?, s(m, "tag")?);
            tag_entry(&file, &tag).map(|(id, tag)| json!({ "id": id, "tag": tag })).unwrap_or(Value::Null)
        }
        "fileParts" => {
            let (space, file) = (s(m, "spaceId")?, s(m, "fileId")?);
            let (tags, versions) = file_parts(&ix, &space, &file)?;
            json!({ "tags": Jv::Arr(tags).text(), "versions": Jv::Arr(versions).text() })
        }
        "desktopBinding" => {
            let (space, folder, provider) = (s(m, "spaceId")?, s(m, "folderId")?, s(m, "provider")?);
            let (config, me, shell) = (jv(m, "config")?, s(m, "me")?, flag(m, "desktopShell"));
            desktop_binding(cx, &space, &folder, &provider, config, &me, shell).map(|c| Value::String(c.text())).unwrap_or(Value::Null)
        }
        "uploadTarget" => {
            let (space, file) = (s(m, "spaceId")?, s(m, "fileId")?);
            let version = m.opt_string("versionId").map_err(bad)?;
            let slots: Vec<(Jv, String)> = match jv(m, "slots")? {
                Some(Jv::Arr(a)) => a.iter().map(|r| (r.get("position").cloned().unwrap_or(Jv::Num(0.0)), r.get("provider").and_then(Jv::as_str).map(lossy).unwrap_or_default())).collect(),
                _ => Vec::new(),
            };
            Value::String(upload_target(&space, &file, version.as_deref(), &slots).text())
        }
        "uploadNext" => {
            let (stage, adapter_error, status, ok) = (s(m, "stage")?, flag(m, "adapterError"), num(m, "status"), flag(m, "ok"));
            Value::String(upload_next(&stage, adapter_error, status, ok).into())
        }
        "commitArchives" => {
            let (space, file, key) = (s(m, "spaceId")?, s(m, "fileId")?, jv(m, "storageKey")?.unwrap_or(Jv::Null));
            Value::Bool(commit_archives(&ix, &space, &file, &key)?)
        }
        "restorePlan" => {
            let (space, file, version) = (s(m, "spaceId")?, jv(m, "fileId")?.unwrap_or(Jv::Null), jv(m, "versionId")?.unwrap_or(Jv::Null));
            match restore_plan(&ix, &space, &file, &version)? {
                None => Value::Null,
                Some((archive, patch)) => json!({ "archive": archive, "patch": patch.text() }),
            }
        }
        "decidePlan" => {
            let (space, request, accept) = (s(m, "spaceId")?, jv(m, "requestId")?.unwrap_or(Jv::Null), flag(m, "accept"));
            match decide_plan(&ix, &space, &request, accept)? {
                None => Value::Null,
                Some((status, purge, remove)) => json!({ "status": status, "purge": purge.map(|p| p.text()), "remove": remove.map(|r| r.text()) }),
            }
        }
        "chainAllowed" => {
            let (delegation, founder) = (flag(m, "delegation"), flag(m, "founder"));
            Value::Bool(chain_allowed(delegation, founder))
        }
        "trashIds" => texts(trash_ids(&ix, &s(m, "spaceId")?)?),
        "folderDeleteMessage" => {
            let reasons: Vec<String> = m.strings("reasons").map_err(bad)?;
            Value::String(folder_delete_message(&reasons))
        }
        other => return Err(bad(format!("cloud houseApi question: unknown variant `{other}`"))),
    })
}
