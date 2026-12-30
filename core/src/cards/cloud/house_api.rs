//! The house cloud's API rules (N2, 3835ct, card 10 10.57) — part `houseApi`,
//! from the web app's `space-cloud-api.ts`.
//!
//! The house cloud lives in the house index (part `houseIndex`) and the
//! bridges' secret store (part `houseSecrets`); this part holds the rules the
//! web's API reads them with: the views of folders, files, versions and
//! delete requests and the records made from them, the folder and file lists
//! with the tag filter, a file's tags and the tag edits, the folder tree's
//! depth and moves and what a folder delete takes along, which storage keys a
//! purge may delete and whether a key is still referenced, the archived copy
//! of a file's current state, the delete requests, the provider chain and its
//! non-secret result, the settings and the retention a file follows, and the
//! storage key forms. Sorting by name (the platform's German collation), the
//! index writes and broadcasts, the storage adapters and the room gates stay
//! on the web.

use super::house_index::HouseIndex;
use super::house_secrets::{non_secret, Secrets};
use super::index::same;
use crate::cards::world::rec::js_string;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};

/// Top level = 1; a tree no deeper (`MAX_SPACE_CLOUD_FOLDER_DEPTH`).
pub const MAX_DEPTH: f64 = 32.0;
/// Direct-capable house providers; „Eigener PC" only in the desktop shell.
const ACCEPTED: [&str; 2] = ["custom-s3", "webdav"];
const DESKTOP: &str = "aregoland-desktop";
const EPOCH: &str = "1970-01-01T00:00:00.000Z";

fn units(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// `o[to] = r[from]` — absent stays absent (`undefined` drops out of JSON).
fn copy(o: &mut crate::js::JsObject<Jv>, to: &str, r: &Jv, from: &str) {
    if let Some(v) = r.get(from) {
        o.set(to, v.clone());
    }
}

/// `o[to] = r[from] ?? null`.
fn or_null(o: &mut crate::js::JsObject<Jv>, to: &str, r: &Jv, from: &str) {
    o.set(to, r.get(from).cloned().unwrap_or(Jv::Null));
}

/// `a || b` over two members (absent = `undefined`).
fn or<'a>(a: Option<&'a Jv>, b: Option<&'a Jv>) -> Option<&'a Jv> {
    if a.is_some_and(Jv::truthy) {
        a
    } else {
        b
    }
}

// ── views and records ───────────────────────────────────────────────────────

/// `indexToSpaceFolder`.
pub fn folder_view(r: &Jv) -> Jv {
    let mut o = Jv::obj();
    for (to, from) in [("id", "id"), ("owner_space_id", "spaceId"), ("parent_folder_id", "parentFolderId"), ("name", "name"), ("created_by_device_id", "createdByDeviceId"), ("created_at", "createdAt"), ("updated_at", "updatedAt")] {
        copy(&mut o, to, r, from);
    }
    Jv::Obj(o)
}

/// `indexToSpaceFile`.
pub fn file_view(r: &Jv, tags: Vec<Jv>) -> Jv {
    let mut o = Jv::obj();
    for (to, from) in [("id", "id"), ("owner_space_id", "spaceId"), ("folder_id", "folderId"), ("name", "name"), ("mime_type", "mimeType"), ("size_bytes", "sizeBytes"), ("storage_provider", "storageProvider"), ("storage_key", "storageKey"), ("created_by_device_id", "createdByDeviceId"), ("created_at", "createdAt")] {
        copy(&mut o, to, r, from);
    }
    or_null(&mut o, "content_at", r, "contentAt");
    copy(&mut o, "mls_epoch", r, "mlsEpoch");
    copy(&mut o, "folder_key_id", r, "folderKeyId");
    or_null(&mut o, "content_hash", r, "contentHash");
    for (to, from) in [("deletable_after", "deletableAfter"), ("recipient_device_id", "recipientDeviceId"), ("recipient_user_file_id", "recipientUserFileId"), ("recipient_received_at", "recipientReceivedAt"), ("deleted_at", "deletedAt"), ("retention_mode", "retentionMode"), ("retention_value", "retentionValue")] {
        copy(&mut o, to, r, from);
    }
    o.set("tags", Jv::Arr(tags));
    Jv::Obj(o)
}

/// `indexToSpaceVersion`.
pub fn version_view(r: &Jv) -> Jv {
    let mut o = Jv::obj();
    for (to, from) in [("id", "id"), ("file_id", "fileId"), ("storage_provider", "storageProvider"), ("storage_key", "storageKey"), ("mime_type", "mimeType"), ("size_bytes", "sizeBytes"), ("mls_epoch", "mlsEpoch"), ("folder_key_id", "folderKeyId"), ("created_by_device_id", "createdByDeviceId"), ("created_at", "createdAt"), ("archived_at", "archivedAt")] {
        copy(&mut o, to, r, from);
    }
    Jv::Obj(o)
}

/// `spaceFolderToIndex`.
pub fn folder_record(f: &Jv) -> Jv {
    let mut o = Jv::obj();
    copy(&mut o, "spaceId", f, "owner_space_id");
    copy(&mut o, "id", f, "id");
    o.set("updatedAt", or(or(f.get("updated_at"), f.get("created_at")), None).cloned().unwrap_or(Jv::s(EPOCH)));
    copy(&mut o, "parentFolderId", f, "parent_folder_id");
    copy(&mut o, "name", f, "name");
    copy(&mut o, "createdByDeviceId", f, "created_by_device_id");
    copy(&mut o, "createdAt", f, "created_at");
    Jv::Obj(o)
}

/// `spaceFileToIndex`.
pub fn file_record(f: &Jv) -> Jv {
    let mut o = Jv::obj();
    copy(&mut o, "spaceId", f, "owner_space_id");
    copy(&mut o, "id", f, "id");
    o.set("updatedAt", or(f.get("created_at"), None).cloned().unwrap_or(Jv::s(EPOCH)));
    for (to, from) in [("folderId", "folder_id"), ("name", "name"), ("mimeType", "mime_type"), ("sizeBytes", "size_bytes"), ("storageProvider", "storage_provider"), ("storageKey", "storage_key"), ("createdByDeviceId", "created_by_device_id"), ("createdAt", "created_at")] {
        copy(&mut o, to, f, from);
    }
    or_null(&mut o, "mlsEpoch", f, "mls_epoch");
    or_null(&mut o, "folderKeyId", f, "folder_key_id");
    if let Some(h) = f.get("content_hash").filter(|h| h.truthy()) {
        o.set("contentHash", h.clone());
    }
    for (to, from) in [("deletableAfter", "deletable_after"), ("recipientDeviceId", "recipient_device_id"), ("recipientUserFileId", "recipient_user_file_id"), ("recipientReceivedAt", "recipient_received_at"), ("deletedAt", "deleted_at"), ("retentionMode", "retention_mode"), ("retentionValue", "retention_value")] {
        or_null(&mut o, to, f, from);
    }
    Jv::Obj(o)
}

/// `deleteRequestIndexToApi`.
pub fn delete_request_view(r: &Jv) -> Jv {
    let mut o = Jv::obj();
    for (to, from) in [("id", "id"), ("space_file_id", "spaceFileId"), ("owner_space_id", "spaceId"), ("requested_by_device_id", "requestedByDeviceId"), ("reason", "reason"), ("status", "status"), ("decided_by_device_id", "decidedByDeviceId"), ("decided_at", "decidedAt"), ("decided_reason", "decidedReason"), ("created_at", "createdAt")] {
        copy(&mut o, to, r, from);
    }
    Jv::Obj(o)
}

/// A new folder (`createSpaceFolder`): the view the caller gets.
pub fn new_folder(space: &str, id: &str, parent: &Jv, name: &Jv, actor: &str, now: &str) -> Jv {
    let mut o = Jv::obj();
    o.set("id", Jv::s(id));
    o.set("owner_space_id", Jv::s(space));
    o.set("parent_folder_id", parent.clone());
    o.set("name", name.clone());
    o.set("created_by_device_id", Jv::s(actor));
    o.set("created_at", Jv::s(now));
    o.set("updated_at", Jv::s(now));
    Jv::Obj(o)
}

/// A committed file (`commitSpaceFile`, a direct-capable provider): the view.
pub fn new_file(space: &str, actor: &str, now: &str, provider: &str, a: &Jv) -> Jv {
    let mut o = Jv::obj();
    copy(&mut o, "id", a, "file_id");
    o.set("owner_space_id", Jv::s(space));
    for k in ["folder_id", "name", "mime_type", "size_bytes"] {
        copy(&mut o, k, a, k);
    }
    o.set("storage_provider", Jv::s(provider));
    copy(&mut o, "storage_key", a, "storage_key");
    o.set("created_by_device_id", Jv::s(actor));
    o.set("created_at", Jv::s(now));
    or_null(&mut o, "mls_epoch", a, "mls_epoch");
    or_null(&mut o, "folder_key_id", a, "folder_key_id");
    copy(&mut o, "content_hash", a, "content_hash");
    or_null(&mut o, "deletable_after", a, "deletable_after");
    for k in ["recipient_device_id", "recipient_user_file_id", "recipient_received_at", "deleted_at", "retention_mode", "retention_value"] {
        o.set(k, Jv::Null);
    }
    o.set("tags", Jv::Arr(Vec::new()));
    Jv::Obj(o)
}

// ── tags ────────────────────────────────────────────────────────────────────

/// `String.prototype.trim`'s white space and line terminators.
fn js_space(c: u16) -> bool {
    matches!(c, 0x09..=0x0d | 0x20 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff)
}

pub fn trim(s: &[u16]) -> Vec<u16> {
    let a = s.iter().position(|&c| !js_space(c)).unwrap_or(s.len());
    let b = s.iter().rposition(|&c| !js_space(c)).map_or(a, |i| i + 1);
    s[a..b.max(a)].to_vec()
}

fn lower(s: &[u16]) -> String {
    lossy(s).to_lowercase()
}

/// `spaceTagMap`: the tags of each file, in the order the pot holds them.
fn tag_map(ix: &HouseIndex, space: &str) -> Result<Vec<(Jv, Vec<Jv>)>, CoreError> {
    let mut map: Vec<(Jv, Vec<Jv>)> = Vec::new();
    for t in ix.read("fileTag", space)? {
        let file = t.get("fileId").cloned().unwrap_or(Jv::Null);
        let tag = t.get("tag").cloned().unwrap_or(Jv::Null);
        match map.iter_mut().find(|(k, _)| k.strict_eq(&file) || (matches!(k, Jv::Null) && matches!(file, Jv::Null))) {
            Some((_, list)) => list.push(tag),
            None => map.push((file, vec![tag])),
        }
    }
    Ok(map)
}

fn tags_of(map: &[(Jv, Vec<Jv>)], file: Option<&Jv>) -> Vec<Jv> {
    let f = file.cloned().unwrap_or(Jv::Null);
    map.iter().find(|(k, _)| k.strict_eq(&f)).map(|(_, l)| l.clone()).unwrap_or_default()
}

/// `spaceTagsForFile`: sorted as `Array.prototype.sort` does (by UTF-16 units of the text).
pub fn tags_for(ix: &HouseIndex, space: &str, file: &Jv) -> Result<Vec<Jv>, CoreError> {
    let mut tags = tags_of(&tag_map(ix, space)?, Some(file));
    // `undefined` sorts last; everything else by its text.
    tags.sort_by(|a, b| js_string(Some(a)).cmp(&js_string(Some(b))));
    Ok(tags)
}

/// `setSpaceFileTags`' diff: (to remove, to add), compared trimmed and in lower case.
pub fn tag_diff(old: &[Vec<u16>], new: &[Vec<u16>]) -> (Vec<Vec<u16>>, Vec<Vec<u16>>) {
    let map = |l: &[Vec<u16>]| {
        let mut m: Vec<(String, Vec<u16>)> = Vec::new();
        for t in l {
            let k = lower(&trim(t));
            match m.iter_mut().find(|(x, _)| *x == k) {
                Some(e) => e.1 = trim(t),
                None => m.push((k, trim(t))),
            }
        }
        m
    };
    let (o, n) = (map(old), map(new));
    let remove = o.iter().filter(|(k, _)| !n.iter().any(|(x, _)| x == k)).map(|(_, v)| v.clone()).collect();
    let add = n.iter().filter(|(k, _)| !o.iter().any(|(x, _)| x == k)).map(|(_, v)| v.clone()).collect();
    (remove, add)
}

// ── lists ───────────────────────────────────────────────────────────────────

/// `listSpaceFolders` before the sort by name: the folders under `parent`.
pub fn folders(ix: &HouseIndex, space: &str, parent: &Jv) -> Result<Vec<Jv>, CoreError> {
    // `(r.parentFolderId ?? null) === wantParent`
    let of = |r: &Jv| match r.get("parentFolderId") {
        None | Some(Jv::Null) => Jv::Null,
        Some(p) => p.clone(),
    };
    Ok(ix.read("folder", space)?.iter().filter(|r| of(r).strict_eq(parent)).map(folder_view).collect())
}

/// `listSpaceFiles`: the folder's files outside the trash, with a tag filter.
pub fn files(ix: &HouseIndex, space: &str, folder: &Jv, tag: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    let map = tag_map(ix, space)?;
    let want = trim(&match tag {
        None | Some(Jv::Null) => Vec::new(),
        Some(t) => js_string(Some(t)),
    });
    let want = lower(&want);
    Ok(ix
        .read("file", space)?
        .iter()
        .filter(|r| same(r.get("folderId"), Some(folder)) && !r.get("deletedAt").is_some_and(Jv::truthy))
        .filter(|r| want.is_empty() || tags_of(&map, r.get("id")).iter().any(|t| lower(&js_string(Some(t))) == want))
        .map(|r| file_view(r, tags_of(&map, r.get("id"))))
        .collect())
}

/// `listSpaceTrashFiles`.
pub fn trash(ix: &HouseIndex, space: &str) -> Result<Vec<Jv>, CoreError> {
    let map = tag_map(ix, space)?;
    Ok(ix.read("file", space)?.iter().filter(|r| r.get("deletedAt").is_some_and(Jv::truthy)).map(|r| file_view(r, tags_of(&map, r.get("id")))).collect())
}

// ── the folder tree ─────────────────────────────────────────────────────────

/// `spaceFolderParents`: id → parent (a later record of an id wins, the first one's place stays).
fn parents(ix: &HouseIndex, space: &str) -> Result<Vec<(Vec<u16>, Option<Vec<u16>>)>, CoreError> {
    let mut out: Vec<(Vec<u16>, Option<Vec<u16>>)> = Vec::new();
    for f in ix.read("folder", space)? {
        let id = js_string(f.get("id"));
        let parent = match f.get("parentFolderId") {
            None | Some(Jv::Null) => None,
            Some(p) => Some(js_string(Some(p))),
        };
        match out.iter_mut().find(|(k, _)| *k == id) {
            Some(e) => e.1 = parent,
            None => out.push((id, parent)),
        }
    }
    Ok(out)
}

fn parent_of(p: &[(Vec<u16>, Option<Vec<u16>>)], id: &[u16]) -> Option<Vec<u16>> {
    p.iter().find(|(k, _)| k.as_slice() == id).and_then(|(_, v)| v.clone()).filter(|v| !v.is_empty())
}

/// `spaceFolderDepth`: top level = 1, the root 0; a cycle is too deep.
fn depth(p: &[(Vec<u16>, Option<Vec<u16>>)], folder: Option<Vec<u16>>) -> f64 {
    let mut d = 0.0;
    let mut cur = folder.filter(|f| !f.is_empty());
    let mut seen: Vec<Vec<u16>> = Vec::new();
    while let Some(c) = cur {
        if seen.contains(&c) {
            return f64::INFINITY;
        }
        d += 1.0;
        cur = parent_of(p, &c);
        seen.push(c);
    }
    d
}

/// `spaceFolderHeight`: the subtree's height below and with the folder (a leaf = 1), bounded.
fn height(p: &[(Vec<u16>, Option<Vec<u16>>)], folder: &[u16]) -> f64 {
    let mut h = 0.0;
    let mut level = vec![folder.to_vec()];
    let mut seen: Vec<Vec<u16>> = Vec::new();
    while !level.is_empty() && h <= MAX_DEPTH {
        h += 1.0;
        let mut next = Vec::new();
        for id in &level {
            if seen.contains(id) {
                continue;
            }
            seen.push(id.clone());
            next.extend(p.iter().filter(|(_, par)| par.as_deref().is_some_and(|x| !x.is_empty() && x == id.as_slice())).map(|(k, _)| k.clone()));
        }
        level = next;
    }
    h
}

fn text(v: &Jv) -> Option<Vec<u16>> {
    match v {
        Jv::Null => None,
        other => Some(js_string(Some(other))),
    }
}

/// `createSpaceFolder`'s check: one more level must fit.
pub fn create_ok(ix: &HouseIndex, space: &str, parent: &Jv) -> Result<bool, CoreError> {
    Ok(depth(&parents(ix, space)?, text(parent)) + 1.0 <= MAX_DEPTH)
}

/// `moveSpaceFolder`'s check: not into itself or below, and the subtree still fits.
pub fn move_check(ix: &HouseIndex, space: &str, folder: &[u16], parent: &Jv) -> Result<Option<&'static str>, CoreError> {
    let p = parents(ix, space)?;
    let mut cur = text(parent).filter(|c| !c.is_empty());
    let mut guard = 0;
    while let Some(c) = cur {
        if guard > p.len() {
            break;
        }
        if c.as_slice() == folder {
            return Ok(Some("folder_move_into_itself"));
        }
        cur = parent_of(&p, &c);
        guard += 1;
    }
    if depth(&p, text(parent)) + height(&p, folder) > MAX_DEPTH {
        return Ok(Some("max_depth_exceeded"));
    }
    Ok(None)
}

/// `deleteSpaceFolder`: the folder and everything below it.
pub fn subtree(ix: &HouseIndex, space: &str, folder: &[u16]) -> Result<Vec<Vec<u16>>, CoreError> {
    let p = parents(ix, space)?;
    let mut out = vec![folder.to_vec()];
    let mut grew = true;
    while grew {
        grew = false;
        for (id, parent) in &p {
            if parent.as_ref().is_some_and(|x| !x.is_empty() && out.contains(x)) && !out.contains(id) {
                out.push(id.clone());
                grew = true;
            }
        }
    }
    Ok(out)
}

/// The folders that keep holding a file that could not be deleted: from its
/// folder upwards while inside the subtree.
pub fn keep_up(ix: &HouseIndex, space: &str, from: &Jv, sub: &[Vec<u16>], keep: &mut Vec<Vec<u16>>) -> Result<(), CoreError> {
    let p = parents(ix, space)?;
    let mut id = text(from).filter(|c| !c.is_empty());
    let mut guard = 0;
    while let Some(c) = id {
        if !sub.contains(&c) || keep.contains(&c) || guard > p.len() {
            break;
        }
        keep.push(c.clone());
        id = parent_of(&p, &c);
        guard += 1;
    }
    Ok(())
}

// ── bytes ───────────────────────────────────────────────────────────────────

/// `deleteSpaceFileBytes`' keys: the file's content and its versions, each once,
/// none another record still points at.
pub fn purge_keys(ix: &HouseIndex, space: &str, file: &Jv) -> Result<Vec<Jv>, CoreError> {
    let files = ix.read("file", space)?;
    let versions = ix.read("fileVersion", space)?;
    let own: Vec<&Jv> = versions.iter().filter(|v| same(v.get("fileId"), file.get("id"))).collect();
    let mut keys: Vec<Option<Jv>> = Vec::new();
    for k in std::iter::once(file.get("storageKey")).chain(own.iter().map(|v| v.get("storageKey"))) {
        if !keys.iter().any(|x| same(x.as_ref(), k)) {
            keys.push(k.cloned());
        }
    }
    let own_ids: Vec<Option<&Jv>> = own.iter().map(|v| v.get("id")).collect();
    Ok(keys
        .into_iter()
        .flatten()
        .filter(|k| k.truthy())
        .filter(|k| !files.iter().any(|f| !same(f.get("id"), file.get("id")) && same(f.get("storageKey"), Some(k))))
        .filter(|k| !versions.iter().any(|v| !own_ids.iter().any(|o| same(*o, v.get("id"))) && same(v.get("storageKey"), Some(k))))
        .collect())
}

/// `isSpaceStorageKeyReferenced`.
pub fn referenced(ix: &HouseIndex, space: &str, key: &Jv, except_file: Option<&Jv>, except_version: Option<&Jv>) -> Result<bool, CoreError> {
    Ok(ix.read("file", space)?.iter().any(|f| !same(f.get("id"), except_file) && same(f.get("storageKey"), Some(key)))
        || ix.read("fileVersion", space)?.iter().any(|v| !same(v.get("id"), except_version) && same(v.get("storageKey"), Some(key))))
}

/// `isArchivedAlready`.
pub fn archived(ix: &HouseIndex, space: &str, file: &Jv, key: &Jv) -> Result<bool, CoreError> {
    Ok(ix.read("fileVersion", space)?.iter().any(|v| same(v.get("fileId"), Some(file)) && same(v.get("storageKey"), Some(key))))
}

/// The archived copy of a file's current state (commit and restore of a version).
pub fn archive_record(space: &str, id: &str, file: &Jv, prev: &Jv, now: &str) -> Jv {
    let mut o = Jv::obj();
    o.set("spaceId", Jv::s(space));
    o.set("id", Jv::s(id));
    o.set("updatedAt", Jv::s(""));
    o.set("fileId", file.clone());
    for k in ["storageProvider", "storageKey", "mimeType", "sizeBytes", "mlsEpoch", "folderKeyId"] {
        copy(&mut o, k, prev, k);
    }
    if let Some(h) = prev.get("contentHash").filter(|h| h.truthy()) {
        o.set("contentHash", h.clone());
    }
    copy(&mut o, "createdByDeviceId", prev, "createdByDeviceId");
    if let Some(p) = prev.get("createProof").filter(|p| p.truthy()) {
        o.set("createProof", p.clone());
    }
    if let Some(c) = or(prev.get("contentAt"), prev.get("createdAt")) {
        o.set("createdAt", c.clone());
    }
    o.set("archivedAt", Jv::s(now));
    Jv::Obj(o)
}

/// `recordSpaceFileContentHash`'s check: the record still has none and still
/// points at the body read; the hash is 64 lower-case hex digits.
pub fn content_hash_ok(record: Option<&Jv>, key: &Jv, hash: &[u16]) -> bool {
    let Some(r) = record.filter(|r| r.truthy()) else { return false };
    if r.get("contentHash").is_some_and(Jv::truthy) || !same(r.get("storageKey"), Some(key)) {
        return false;
    }
    hash.len() == 64 && hash.iter().all(|&c| (b'0' as u16..=b'9' as u16).contains(&c) || (b'a' as u16..=b'f' as u16).contains(&c))
}

// ── delete requests ─────────────────────────────────────────────────────────

/// `(reason || '').slice(0, 500)`.
fn reason(r: Option<&Jv>) -> Jv {
    let t = match r.filter(|r| r.truthy()) {
        Some(v) => js_string(Some(v)),
        None => Vec::new(),
    };
    Jv::Str(t.into_iter().take(500).collect())
}

/// A member's delete request (`createSpaceCloudFileDeleteRequest`).
pub fn new_delete_request(space: &str, id: &str, now: &str, file: &Jv, by: &str, why: Option<&Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("spaceId", Jv::s(space));
    o.set("id", Jv::s(id));
    o.set("updatedAt", Jv::s(now));
    o.set("spaceFileId", file.clone());
    o.set("requestedByDeviceId", Jv::s(by));
    o.set("reason", reason(why));
    o.set("status", Jv::s("pending"));
    o.set("decidedByDeviceId", Jv::s(""));
    o.set("decidedAt", Jv::s(""));
    o.set("decidedReason", Jv::s(""));
    o.set("createdAt", Jv::s(now));
    Jv::Obj(o)
}

/// The decided request (`decideSpaceCloudFileDeleteRequest`): a new stamp of the same record.
pub fn decided(rec: &Jv, accept: bool, actor: &str, now: &str, why: Option<&Jv>) -> Jv {
    let mut o = rec.spread();
    o.set("status", Jv::s(if accept { "accepted" } else { "rejected" }));
    o.set("decidedByDeviceId", Jv::s(actor));
    o.set("decidedAt", Jv::s(now));
    o.set("decidedReason", reason(why));
    Jv::Obj(o)
}

fn by_one_of(r: &Jv, key: &str, mine: &[Jv]) -> bool {
    r.get(key).is_some_and(|x| x.truthy() && mine.contains(x))
}

/// 6878: the newest delete request `mine` (this person's devices in the house)
/// made for this house file — what its line in the own cloud says. It stays
/// readable after the house file is gone: an accepted one is the last word
/// (6878n), a request made after it has no file left that anyone could decide on.
pub fn own_request<'a>(requests: &'a [Jv], file: &Jv, mine: &[Jv]) -> Option<&'a Jv> {
    requests
        .iter()
        .filter(|r| r.get("spaceFileId") == Some(file) && by_one_of(r, "requestedByDeviceId", mine))
        .max_by_key(|r| (r.get("status").is_some_and(|s| s.is_str("accepted")), r.get("createdAt").and_then(Jv::as_str)))
}

/// `delete_request_view` for the asker: an open request whose file the house
/// deleted for good otherwise (`gone`: when) reads as deleted, without a reason (6878r).
pub fn own_request_view(r: &Jv, gone: Option<&Jv>) -> Jv {
    let mut o = delete_request_view(r).spread();
    if let Some(at) = gone.filter(|g| g.truthy() && r.get("status").is_some_and(|s| s.is_str("pending"))) {
        o.set("status", Jv::s("accepted"));
        o.set("decided_at", at.clone());
        o.set("decided_reason", Jv::s(""));
    }
    Jv::Obj(o)
}

/// 6878r: which of these house files are deleted for good, and when. Only a
/// deletion this device checked and keeps (the archive) says so: a file that is
/// merely missing here is unknown, one in the trash still has its record.
pub fn gone_files(ix: &HouseIndex, space: &str, files: &[Jv]) -> Result<Vec<(Jv, Jv)>, CoreError> {
    let gone: Vec<(Jv, Jv)> = ix
        .deletions(space)?
        .iter()
        .filter(|p| p.get("record_kind").is_some_and(|k| k.is_str("file")))
        .filter_map(|p| Some((p.get("record_id")?.clone(), p.get("deleted_at")?.clone())))
        .filter(|(id, _)| files.contains(id))
        .collect();
    if gone.is_empty() {
        return Ok(gone);
    }
    let held = ix.read("file", space)?;
    Ok(gone.into_iter().filter(|(id, _)| !held.iter().any(|f| f.get("id") == Some(id))).collect())
}

/// 6878r: the open request of `mine` that this deletion settles — asked BEFORE
/// it is applied, so a repeated sync tells nothing twice; who deleted the file
/// themselves is not told.
pub fn settles_mine(ix: &HouseIndex, space: &str, proof: &Jv, mine: &[Jv]) -> Result<Option<Jv>, CoreError> {
    let Some(file) = proof.get("record_id").filter(|_| proof.get("record_kind").is_some_and(|k| k.is_str("file"))) else { return Ok(None) };
    if by_one_of(proof, "signer_id", mine) || !gone_files(ix, space, std::slice::from_ref(file))?.is_empty() {
        return Ok(None);
    }
    let requests = ix.read("fileDeleteRequest", space)?;
    Ok(own_request(&requests, file, mine).filter(|r| r.get("status").is_some_and(|s| s.is_str("pending"))).and_then(|r| r.get("id").cloned()))
}

/// 6878: does this record bring the answer to an open request of `mine`? Only
/// the step from open to decided counts, so a reload or a repeated sync tells
/// nothing twice; who decided it themselves is not told.
pub fn answers_mine(before: Option<&Jv>, after: &Jv, mine: &[Jv]) -> bool {
    before.is_some_and(|b| b.get("status").is_some_and(|s| s.is_str("pending")))
        && after.get("status").is_some_and(|s| s.is_str("accepted") || s.is_str("rejected"))
        && by_one_of(after, "requestedByDeviceId", mine)
        && !by_one_of(after, "decidedByDeviceId", mine)
}

// ── the provider chain ──────────────────────────────────────────────────────

pub fn accepted(desktop_shell: bool) -> Vec<Jv> {
    let mut out: Vec<Jv> = ACCEPTED.iter().map(|p| Jv::s(p)).collect();
    if desktop_shell {
        out.push(Jv::s(DESKTOP));
    }
    out
}

fn chain_response(space: &str, folder: &str, providers: Vec<Jv>, desktop_shell: bool) -> Jv {
    let mut o = Jv::obj();
    o.set("folder_id", Jv::s(folder));
    o.set("space_id", Jv::s(space));
    o.set("providers", Jv::Arr(providers));
    o.set("accepted_providers", Jv::Arr(accepted(desktop_shell)));
    o.set("known_providers", Jv::Arr(accepted(desktop_shell)));
    o.set("default_provider", Jv::s(""));
    Jv::Obj(o)
}

/// `getSpaceFolderProviderChain`: the folder's slots on this device, by position, without secrets.
pub fn chain(cx: &Context, space: &str, folder: &str, desktop_shell: bool) -> Jv {
    let mut providers: Vec<Jv> = Secrets::new(cx)
        .all()
        .iter()
        .filter(|r| r.get("spaceId").is_some_and(|s| s.is_str(space)) && r.get("folderId").is_some_and(|f| f.is_str(folder)))
        .map(|r| {
            let mut o = Jv::obj();
            o.set("position", r.get("position").cloned().unwrap_or(Jv::Null));
            o.set("provider", r.get("provider").cloned().unwrap_or(Jv::Null));
            let cfg = or(r.get("config"), None).map(|c| Jv::Obj(c.spread())).unwrap_or(Jv::Obj(Jv::obj()));
            o.set("config", cfg);
            Jv::Obj(o)
        })
        .collect();
    let pos = |r: &Jv| match r.get("position") {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    };
    providers.sort_by(|a, b| pos(a).partial_cmp(&pos(b)).unwrap_or(std::cmp::Ordering::Equal));
    chain_response(space, folder, providers, desktop_shell)
}

/// `setSpaceFolderProviderChain`'s answer: positions from the input order, the non-secret config.
pub fn chain_result(space: &str, folder: &str, bound: &[Jv], desktop_shell: bool) -> Jv {
    let providers = bound
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let provider = lossy(&js_string(p.get("provider")));
            let mut o = Jv::obj();
            o.set("position", Jv::Num(i as f64));
            o.set("provider", p.get("provider").cloned().unwrap_or(Jv::Null));
            o.set("config", non_secret(&provider, p.get("config")).unwrap_or(Jv::Obj(Jv::obj())));
            Jv::Obj(o)
        })
        .collect();
    chain_response(space, folder, providers, desktop_shell)
}

/// The configs of this folder's „Eigener PC" slots, in store order (its binding stays the one set up).
pub fn desktop_configs(cx: &Context, space: &str, folder: &str) -> Vec<Jv> {
    let prefix = units(&format!("{space}:{folder}:"));
    Secrets::new(cx)
        .all()
        .iter()
        .filter(|r| r.get("id").and_then(Jv::as_str).is_some_and(|id| id.starts_with(&prefix)) && r.get("provider").is_some_and(|p| p.is_str(DESKTOP)))
        .map(|r| r.get("config").cloned().unwrap_or(Jv::Null))
        .collect()
}

// ── settings, versions, keys ────────────────────────────────────────────────

fn settings_parts(ix: &HouseIndex, space: &str) -> Result<(Jv, Jv), CoreError> {
    Ok(match ix.read_one("settings", Some(&Jv::s(space)))? {
        Some(s) => (s.get("defaultRetentionMode").cloned().unwrap_or(Jv::Null), s.get("defaultRetentionValue").cloned().unwrap_or(Jv::Null)),
        None => (Jv::s("all"), Jv::Null),
    })
}

/// `getSpaceCloudSettings`.
pub fn settings(ix: &HouseIndex, space: &str) -> Result<Jv, CoreError> {
    let mut o = Jv::obj();
    match ix.read_one("settings", Some(&Jv::s(space)))? {
        Some(s) => {
            copy(&mut o, "default_retention_mode", &s, "defaultRetentionMode");
            copy(&mut o, "default_retention_value", &s, "defaultRetentionValue");
        }
        None => {
            o.set("default_retention_mode", Jv::s("all"));
            o.set("default_retention_value", Jv::Null);
        }
    }
    Ok(Jv::Obj(o))
}

/// `getSpaceFileVersions`: the current state, the versions newest first, the retention it follows.
pub fn versions(ix: &HouseIndex, space: &str, file: &Jv) -> Result<Option<Jv>, CoreError> {
    let Some(rec) = ix.read_one("file", Some(file))? else { return Ok(None) };
    let tags = tags_of(&tag_map(ix, space)?, Some(file));
    let mut list: Vec<Jv> = ix.read("fileVersion", space)?.into_iter().filter(|v| same(v.get("fileId"), Some(file))).collect();
    // `(b.archivedAt > a.archivedAt ? 1 : -1)`: newest first, the texts compared
    // as JS does. The comparator calls a tie „less“, so the engine's sort puts
    // equal times in the reverse of their stored order: reversed, then stable.
    let at = |v: &Jv| js_string(v.get("archivedAt"));
    list.reverse();
    list.sort_by(|a, b| at(b).cmp(&at(a)));
    let mut retention = Jv::obj();
    if rec.get("retentionMode").is_some_and(Jv::truthy) {
        copy(&mut retention, "mode", &rec, "retentionMode");
        copy(&mut retention, "value", &rec, "retentionValue");
        retention.set("source", Jv::s("file"));
    } else {
        let (mode, value) = settings_parts(ix, space)?;
        retention.set("mode", if matches!(mode, Jv::Null) { Jv::s("all") } else { mode });
        retention.set("value", value);
        retention.set("source", Jv::s("default"));
    }
    let mut o = Jv::obj();
    o.set("space_id", Jv::s(space));
    o.set("file_id", file.clone());
    o.set("current", file_view(&rec, tags));
    o.set("versions", Jv::Arr(list.iter().map(version_view).collect()));
    o.set("retention", Jv::Obj(retention));
    Ok(Some(Jv::Obj(o)))
}

/// `space-cloud/<house>/<file>[/v-<version>]`.
pub fn storage_key(space: &str, file: &str, version: Option<&str>) -> String {
    match version {
        Some(v) => format!("space-cloud/{space}/{file}/v-{v}"),
        None => format!("space-cloud/{space}/{file}"),
    }
}

// ── the view-model interface ────────────────────────────────────────────────

use super::Obj;
use serde_json::Value;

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

fn b(m: &mut Obj, k: &str) -> Result<bool, CoreError> {
    m.bool(k).map_err(bad)
}

fn txt(v: Jv) -> Value {
    Value::String(v.text())
}

fn list(v: Vec<Jv>) -> Value {
    txt(Jv::Arr(v))
}

fn strs(v: Option<Jv>) -> Vec<Vec<u16>> {
    match v {
        Some(Jv::Arr(a)) => a.iter().map(|x| js_string(Some(x))).collect(),
        _ => Vec::new(),
    }
}

fn texts(v: Vec<Vec<u16>>) -> Jv {
    Jv::Arr(v.into_iter().map(Jv::Str).collect())
}

/// A list of ids; anything else is none.
fn ids(v: Option<Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

fn must(v: Option<Jv>) -> Jv {
    v.unwrap_or(Jv::Null)
}

pub(super) fn query(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let ix = HouseIndex::new(cx);
    Ok(match q {
        "folderView" => txt(folder_view(&must(jv(m, "record")?))),
        "fileView" => {
            let r = must(jv(m, "record")?);
            let tags = match jv(m, "tags")? {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            };
            txt(file_view(&r, tags))
        }
        "versionView" => txt(version_view(&must(jv(m, "record")?))),
        "folderRecord" => txt(folder_record(&must(jv(m, "view")?))),
        "fileRecord" => txt(file_record(&must(jv(m, "view")?))),
        "newFolder" => {
            let (space, id, parent, name, actor, now) = (s(m, "spaceId")?, s(m, "id")?, must(jv(m, "parent")?), must(jv(m, "name")?), s(m, "actor")?, s(m, "now")?);
            let view = new_folder(&space, &id, &parent, &name, &actor, &now);
            let record = folder_record(&view);
            let mut out = Jv::obj();
            out.set("view", view);
            out.set("record", record);
            txt(Jv::Obj(out))
        }
        "newFile" => {
            let (space, actor, now, provider, args) = (s(m, "spaceId")?, s(m, "actor")?, s(m, "now")?, s(m, "provider")?, must(jv(m, "args")?));
            txt(new_file(&space, &actor, &now, &provider, &args))
        }
        "folders" => {
            let (space, parent) = (s(m, "spaceId")?, must(jv(m, "parent")?));
            list(folders(&ix, &space, &parent)?)
        }
        "files" => {
            let (space, folder, tag) = (s(m, "spaceId")?, must(jv(m, "folderId")?), jv(m, "tag")?);
            list(files(&ix, &space, &folder, tag.as_ref())?)
        }
        "trash" => list(trash(&ix, &s(m, "spaceId")?)?),
        "tags" => {
            let (space, file) = (s(m, "spaceId")?, must(jv(m, "fileId")?));
            list(tags_for(&ix, &space, &file)?)
        }
        "tagDiff" => {
            let (old, new) = (strs(jv(m, "old")?), strs(jv(m, "new")?));
            let (remove, add) = tag_diff(&old, &new);
            let mut o = Jv::obj();
            o.set("remove", texts(remove));
            o.set("add", texts(add));
            txt(Jv::Obj(o))
        }
        "createOk" => {
            let (space, parent) = (s(m, "spaceId")?, must(jv(m, "parent")?));
            Value::Bool(create_ok(&ix, &space, &parent)?)
        }
        "moveCheck" => {
            let (space, folder, parent) = (s(m, "spaceId")?, js_string(jv(m, "folderId")?.as_ref()), must(jv(m, "parent")?));
            move_check(&ix, &space, &folder, &parent)?.map(|e| Value::String(e.into())).unwrap_or(Value::Null)
        }
        "subtree" => {
            let (space, folder) = (s(m, "spaceId")?, js_string(jv(m, "folderId")?.as_ref()));
            txt(texts(subtree(&ix, &space, &folder)?))
        }
        "subtreeFiles" => {
            let space = s(m, "spaceId")?;
            let sub = strs(jv(m, "subtree")?);
            let hit = |f: &Jv| f.get("folderId").is_some_and(|x| matches!(x, Jv::Str(s) if sub.contains(s)));
            list(ix.read("file", &space)?.into_iter().filter(hit).collect())
        }
        "keepUp" => {
            let (space, from) = (s(m, "spaceId")?, must(jv(m, "from")?));
            let (sub, mut keep) = (strs(jv(m, "subtree")?), strs(jv(m, "keep")?));
            keep_up(&ix, &space, &from, &sub, &mut keep)?;
            txt(texts(keep))
        }
        "purgeKeys" => {
            let (space, file) = (s(m, "spaceId")?, must(jv(m, "file")?));
            list(purge_keys(&ix, &space, &file)?)
        }
        "referenced" => {
            let (space, key, ef, ev) = (s(m, "spaceId")?, must(jv(m, "storageKey")?), jv(m, "exceptFileId")?, jv(m, "exceptVersionId")?);
            Value::Bool(referenced(&ix, &space, &key, ef.as_ref(), ev.as_ref())?)
        }
        "archived" => {
            let (space, file, key) = (s(m, "spaceId")?, must(jv(m, "fileId")?), must(jv(m, "storageKey")?));
            Value::Bool(archived(&ix, &space, &file, &key)?)
        }
        "archiveRecord" => {
            let (space, id, file, prev, now) = (s(m, "spaceId")?, s(m, "id")?, must(jv(m, "fileId")?), must(jv(m, "prev")?), s(m, "now")?);
            txt(archive_record(&space, &id, &file, &prev, &now))
        }
        "contentHashOk" => {
            let (rec, key, hash) = (jv(m, "record")?, must(jv(m, "storageKey")?), js_string(jv(m, "contentHash")?.as_ref()));
            Value::Bool(content_hash_ok(rec.as_ref(), &key, &hash))
        }
        "newDeleteRequest" => {
            let (space, id, now, file, by, why) = (s(m, "spaceId")?, s(m, "id")?, s(m, "now")?, must(jv(m, "spaceFileId")?), s(m, "requestedBy")?, jv(m, "reason")?);
            txt(new_delete_request(&space, &id, &now, &file, &by, why.as_ref()))
        }
        "decided" => {
            let (rec, accept, actor, now, why) = (must(jv(m, "record")?), b(m, "accept")?, s(m, "actor")?, s(m, "now")?, jv(m, "reason")?);
            txt(decided(&rec, accept, &actor, &now, why.as_ref()))
        }
        "deleteRequests" => {
            let (space, all) = (s(m, "spaceId")?, b(m, "all")?);
            list(ix.read("fileDeleteRequest", &space)?.iter().filter(|r| all || r.get("status").is_some_and(|s| s.is_str("pending"))).map(delete_request_view).collect())
        }
        "ownRequest" => {
            let (space, file, mine, gone) = (s(m, "spaceId")?, must(jv(m, "spaceFileId")?), ids(jv(m, "mine")?), jv(m, "goneAt")?);
            own_request(&ix.read("fileDeleteRequest", &space)?, &file, &mine).map(|r| own_request_view(r, gone.as_ref())).map_or(Value::Null, txt)
        }
        "goneFiles" => {
            let (space, files) = (s(m, "spaceId")?, ids(jv(m, "files")?));
            list(gone_files(&ix, &space, &files)?.into_iter().map(|(id, at)| Jv::Arr(vec![id, at])).collect())
        }
        "settlesMine" => {
            let (space, proof, mine) = (s(m, "spaceId")?, must(jv(m, "proof")?), ids(jv(m, "mine")?));
            settles_mine(&ix, &space, &proof, &mine)?.map_or(Value::Null, |id| Value::String(lossy(&js_string(Some(&id)))))
        }
        "answersMine" => {
            let (before, after, mine) = (jv(m, "before")?, must(jv(m, "after")?), ids(jv(m, "mine")?));
            // 6878r: the deletion came first and was told already.
            let told = match (after.get("spaceId").and_then(Jv::as_str), after.get("spaceFileId")) {
                (Some(space), Some(file)) => !gone_files(&ix, &lossy(space), std::slice::from_ref(file))?.is_empty(),
                _ => false,
            };
            Value::Bool(!told && answers_mine(before.as_ref(), &after, &mine))
        }
        "chain" => {
            let (space, folder, shell) = (s(m, "spaceId")?, s(m, "folderId")?, b(m, "desktopShell")?);
            txt(chain(cx, &space, &folder, shell))
        }
        "chainResult" => {
            let (space, folder, shell) = (s(m, "spaceId")?, s(m, "folderId")?, b(m, "desktopShell")?);
            let bound = match jv(m, "bound")? {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            };
            txt(chain_result(&space, &folder, &bound, shell))
        }
        "desktopConfigs" => {
            let (space, folder) = (s(m, "spaceId")?, s(m, "folderId")?);
            list(desktop_configs(cx, &space, &folder))
        }
        "settings" => txt(settings(&ix, &s(m, "spaceId")?)?),
        "versions" => {
            let (space, file) = (s(m, "spaceId")?, must(jv(m, "fileId")?));
            versions(&ix, &space, &file)?.map(txt).unwrap_or(Value::Null)
        }
        "storageKey" => {
            let (space, file) = (s(m, "spaceId")?, s(m, "fileId")?);
            let version = m.opt_string("versionId").map_err(bad)?;
            Value::String(storage_key(&space, &file, version.as_deref()))
        }
        // 5201e: the API's flow rules.
        other => return super::house_api_flow::query(cx, other, m),
    })
}
