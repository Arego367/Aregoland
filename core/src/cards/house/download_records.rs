//! House cloud, slice d (card 6 6.141 part 8d, 4015d): the download records of
//! a house and their way to the public page — the decisions of
//! `space-downloads.ts` and `space-download-publish.ts` (card 6.94).
//!
//! * **The record**: its storage key `space-downloads/<house>/<entry>`, the
//!   list newest first, what a device sees (the room's mask — a record whose
//!   room is not here yet is a no), the public list (listed, open, sealed), the
//!   objects it lies in (one, or `<key>.c<i>` per piece) and its piece plan,
//!   the length each piece must have, the build rules on the sending side (the
//!   same as every receiver's gate, `room_cloud.rs`), building a new record and
//!   saving one (stamped, the copy's stale write proof dropped, 3005c).
//! * **Whether a seal holds** for exactly its record: the seal's check
//!   (`download_seals.rs`) against the house's founder and the record's own
//!   entry, content, size, kind, name and version; a kept seal by default.
//! * **Who may**: publish or remove in a room (a founder device, a bridge, a
//!   member with the room's tick), list publicly (a founder device only),
//!   seal (the founder or a delegate with the room-rights power now) — and
//!   sealing itself; after the founder's key turned over, which sealed records
//!   need a new seal (a former founder named, or the retired key).
//! * **The public switch**: only a founder device, only an open record, only
//!   with a seal that holds; read again after the check, refused when the
//!   content or the seal changed meanwhile.
//! * **The sweep** after another device's deletion: only what a deletion note
//!   proves (the house-bound note or the old bare one), never a record that is
//!   still here.
//! * **The public page**: the link into the house's own storage (S3 or
//!   WebDAV, `https` only, no credentials, query or fragment in a WebDAV
//!   address; a chunked record has none), the row the page gets, the list the
//!   founder sends (listed, open, and the seal holds).
//!
//! What only the web has is asked: card 10's records (`record`, `records`), the
//! bridges, the provider's full config (`providerConfig`), the URL parser
//! (`urlParts` — the platform's WHATWG URL), this device's id in a house (`me`),
//! a retired account key (`retired`) and the signed roles' checks and signing
//! steps. Saving and sending a record, the bytes and their crypto stay on the
//! web.

use super::download_seals;
use super::js;
use super::roles::{self, tpl, Run, Stop, S, CAP_ASSIGN_ROOM_RIGHTS};
use super::sync::ask::{arg_text, iso_of};
use super::sync::members::{dot, elements, has_device, opt, same, truthy};
use crate::cards::cooking::jsx::Lit;
use crate::cards::people::js::{self as pjs, type_err};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;
use serde_json::Value;

pub const OPS: [&str; 28] = [
    "downloadStorageKey", "listSpaceDownloads", "visibleSpaceDownloads", "publicSpaceDownloads", "downloadSealIsValid",
    "mayPublishDownload", "mayRemoveDownload", "mayListPublicly", "maySealDownloads", "downloadObjectKeys",
    "downloadChunkPlan", "expectedChunkLength", "downloadRecordProblem", "buildSpaceDownload", "downloadToSave",
    "sealSpaceDownload", "resealCandidates", "publicSwitchCheck", "publicSwitchApply", "sweepCandidates",
    "derivePublicDownloadUrl", "toWire",
    // 5201i: the replacement key, the entry key's pick, the rollback, the superseded objects, the decrypt branch.
    "downloadReplacementKey", "downloadEntryKeyPick", "downloadRollbackKeys", "downloadSuperseded", "downloadDecryptPlan", "downloadHashOk",
];
/// The ops after `publicDownloadsWire`'s list.
pub const OPS_WIRE: [&str; 1] = ["publicDownloadsWire"];

pub const DOWNLOAD_STORAGE_PREFIX: &str = "space-downloads";
const DOWNLOAD_TOMBSTONE_POT: &str = "spaceidx_download";

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn is(v: Option<&Jv>, t: &str) -> bool {
    matches!(v, Some(Jv::Str(x)) if *x == u16s(t))
}

fn cat(parts: &[&[u16]]) -> Jv {
    Jv::Str(parts.concat())
}

fn house(r: &Run, space: Option<&Jv>) -> Option<Jv> {
    super::store::load(r.cx).into_iter().find(|h| same(h.get("id"), space))
}

/// `x ?? d`.
fn or(v: Option<Jv>, d: Jv) -> Jv {
    match v {
        None | Some(Jv::Null) => d,
        Some(x) => x,
    }
}

// ── what the web answers ────────────────────────────────────────────────────

/// `readSpaceRecord('download', id)`: `None` = none.
fn record(r: &mut Run, id: Option<&Jv>) -> Option<Jv> {
    match r.ask.rule("record", vec![Value::String(s("download").text()), arg_text(id)]) {
        Some(Value::String(t)) => Jv::parse(&t).filter(|v| !matches!(v, Jv::Null)),
        _ => None,
    }
}

/// `readSpaceRecords('download', spaceId)`.
fn records(r: &mut Run, space: Option<&Jv>) -> Vec<Jv> {
    match r.ask.rule("records", vec![Value::String(s("download").text()), arg_text(space)]) {
        Some(Value::String(t)) => match Jv::parse(&t) {
            Some(Jv::Arr(a)) => a,
            _ => Vec::new(),
        },
        _ => Vec::new(),
    }
}

fn is_bridge(r: &mut Run, space: Option<&Jv>, device: &Jv) -> bool {
    match r.ask.rule("bridges", vec![arg_text(space)]) {
        Some(Value::Array(ids)) => ids.iter().any(|d| matches!((d, device), (Value::String(a), Jv::Str(b)) if u16s(a) == *b)),
        _ => false,
    }
}

// ── 1) the record ───────────────────────────────────────────────────────────

/// `downloadStorageKey(spaceId, entryId)`.
fn storage_key(space: Option<&Jv>, entry: Option<&Jv>) -> Jv {
    cat(&[&u16s(DOWNLOAD_STORAGE_PREFIX), &u16s("/"), &tpl(space), &u16s("/"), &tpl(entry)])
}

/// `(field ?? '')` as `localeCompare` reads it.
fn sort_text(row: &Jv, field: &str) -> U16 {
    match row.get(field) {
        None | Some(Jv::Null) => Vec::new(),
        other => tpl(other),
    }
}

/// `listSpaceDownloads(spaceId)`: newest `createdAt` first (a stable sort).
fn list(r: &mut Run, space: Option<&Jv>) -> Vec<Jv> {
    let mut all = records(r, space);
    all.sort_by(|a, b| crate::jsv::text::collate(&sort_text(b, "createdAt"), &sort_text(a, "createdAt")));
    all
}

fn halt(e: super::sync::ask::Halt) -> Stop {
    match e {
        super::sync::ask::Halt::Err(e) => Stop::Err(e),
    }
}

/// `visibleSpaceDownloads(spaceId, deviceId)`.
fn visible(r: &mut Run, space_id: Option<&Jv>, device: Option<&Jv>) -> S<Jv> {
    let Some(space) = house(r, space_id) else { return Ok(Jv::Arr(Vec::new())) };
    if !truthy(device) {
        return Ok(Jv::Arr(Vec::new()));
    }
    let rooms = or(dot(Some(&space), "rooms")?, Jv::Arr(Vec::new()));
    let members = dot(Some(&space), "members")?;
    let mut out = Vec::new();
    for entry in list(r, space_id) {
        let room_list = elements(Some(&rooms))?;
        let mut at = None;
        for (i, room) in room_list.iter().enumerate() {
            if same(dot(Some(room), "id")?.as_ref(), entry.get("roomId")) {
                at = Some(i);
                break;
            }
        }
        let Some(i) = at else { continue };
        let room = room_list[i].clone();
        if super::sync::rooms::can_access(Some(&rooms), &room, Some(i), device, members.as_ref()).map_err(halt)? {
            out.push(entry);
        }
    }
    Ok(Jv::Arr(out))
}

/// `publicSpaceDownloads(spaceId)`: listed, open, sealed.
fn public(r: &mut Run, space: Option<&Jv>) -> Vec<Jv> {
    list(r, space).into_iter().filter(|e| truthy(e.get("publicListed")) && is(e.get("access"), "open") && truthy(e.get("seal"))).collect()
}

/// `chunkCountFor(sizeBytes, chunkBytes)`: at least one.
pub(super) fn chunk_count(size: Option<&Jv>, chunk: Option<&Jv>) -> f64 {
    let cb = pjs::number(chunk);
    if !truthy(chunk) || !(cb > 0.0) {
        return 1.0;
    }
    let n = (pjs::number(size) / cb).ceil();
    if n.is_nan() { f64::NAN } else { n.max(1.0) }
}

/// `chunkStorageKey(baseKey, index)`.
pub(super) fn chunk_key(base: Option<&Jv>, index: usize) -> Jv {
    cat(&[&tpl(base), &u16s(&format!(".c{index}"))])
}

/// `entry.chunkBytes ?? 0` when it marks a chunked record (`!cb || cb <= 0` is none).
fn chunk_bytes(entry: Option<&Jv>) -> S<Option<Jv>> {
    let cb = or(dot(entry, "chunkBytes")?, Jv::Num(0.0));
    Ok((cb.truthy() && pjs::number(Some(&cb)) > 0.0).then_some(cb))
}

/// `Array.from({length: n})`'s length (ToLength).
fn to_length(n: f64) -> usize {
    if n.is_nan() || n <= 0.0 { 0 } else { n.floor().min(1e7) as usize }
}

/// `downloadObjectKeys(entry)`.
fn object_keys(entry: Option<&Jv>) -> S<Jv> {
    let key = dot(entry, "storageKey")?;
    let Some(cb) = chunk_bytes(entry)? else { return Ok(Jv::Arr(vec![key.unwrap_or(Jv::Null)])) };
    let count = to_length(chunk_count(dot(entry, "sizeBytes")?.as_ref(), Some(&cb)));
    Ok(Jv::Arr((0..count).map(|i| chunk_key(key.as_ref(), i)).collect()))
}

/// `downloadChunkPlan(entry)`.
fn chunk_plan(entry: Option<&Jv>) -> S<Jv> {
    let Some(cb) = chunk_bytes(entry)? else { return Ok(Jv::Null) };
    let count = chunk_count(dot(entry, "sizeBytes")?.as_ref(), Some(&cb));
    let mut o = Lit::new();
    o.set("chunkBytes", Some(cb)).set("chunkCount", Some(Jv::Num(count)));
    Ok(o.done())
}

/// `expectedChunkLength(entry, index, count)`.
fn expected_length(entry: Option<&Jv>, index: Option<&Jv>, count: Option<&Jv>) -> S<Option<Jv>> {
    let Some(cb) = chunk_bytes(entry)? else { return Ok(None) };
    let size = dot(entry, "sizeBytes")?;
    let n = chunk_count(size.as_ref(), Some(&cb));
    if !matches!(count, Some(Jv::Num(c)) if *c == n) {
        return Ok(None);
    }
    let c = pjs::number(count);
    if pjs::number(index) < c - 1.0 {
        return Ok(Some(cb));
    }
    Ok(Some(Jv::Num(pjs::number(size.as_ref()) - pjs::number(Some(&cb)) * (c - 1.0))))
}

fn hex64(t: &[u16]) -> bool {
    t.len() == 64 && t.iter().all(|&u| (u16::from(b'0')..=u16::from(b'9')).contains(&u) || (u16::from(b'a')..=u16::from(b'f')).contains(&u))
}

/// `assertWellFormed(rec)` on the sending side: the error it throws, or none.
fn problem(rec: Option<&Jv>) -> S<Option<&'static str>> {
    let g = |k: &str| dot(rec, k);
    if !truthy(g("roomId")?.as_ref()) {
        return Ok(Some("space_download_no_room"));
    }
    let access = g("access")?;
    if !is(access.as_ref(), "open") && !is(access.as_ref(), "bound") {
        return Ok(Some("space_download_bad_access"));
    }
    if !hex64(&tpl(g("contentHash")?.as_ref())) {
        return Ok(Some("space_download_bad_hash"));
    }
    let key = g("entryKeyId")?;
    if is(access.as_ref(), "bound") && !truthy(key.as_ref()) {
        return Ok(Some("space_download_no_key_id"));
    }
    if is(access.as_ref(), "open") && !matches!(key, Some(Jv::Null)) {
        return Ok(Some("space_download_key_id_on_open"));
    }
    let listed = truthy(g("publicListed")?.as_ref());
    if listed && !is(access.as_ref(), "open") {
        return Ok(Some("space_download_bound_cannot_be_public"));
    }
    if listed && !truthy(g("seal")?.as_ref()) {
        return Ok(Some("space_download_public_needs_seal"));
    }
    Ok(None)
}

/// `buildSpaceDownload(args)` with the id the web minted when none was given.
fn build(r: &Run, args: Option<&Jv>, minted: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let now = iso_of(r.at);
    let access = g("access")?;
    let empty = || s("");
    let mut o = Lit::new();
    o.set("spaceId", g("spaceId")?)
        .set("id", Some(or(g("entryId")?, minted.cloned().unwrap_or(Jv::Null))))
        .set("updatedAt", Some(now.clone()))
        .set("roomId", g("roomId")?)
        .set("title", Some(or(g("title")?, empty())))
        .set("description", Some(or(g("description")?, empty())))
        .set("version", Some(or(g("version")?, empty())))
        .set("fileName", Some(or(g("fileName")?, empty())))
        .set("mimeType", Some(g("mimeType")?.filter(|m| m.truthy()).unwrap_or_else(|| s("application/octet-stream"))))
        .set("sizeBytes", g("sizeBytes")?)
        .set("contentHash", g("contentHash")?)
        .set("storageProvider", g("storageProvider")?)
        .set("storageKey", g("storageKey")?)
        .set("access", access.clone())
        .set("entryKeyId", Some(if is(access.as_ref(), "bound") { or(g("entryKeyId")?, Jv::Null) } else { Jv::Null }));
    if let Some(cb) = g("chunkBytes")?.filter(|v| v.truthy()) {
        o.set("chunkBytes", Some(cb));
    }
    o.set("publicListed", Some(Jv::Bool(truthy(g("publicListed")?.as_ref()))));
    if let Some(seal) = g("seal")?.filter(|v| v.truthy()) {
        o.set("seal", Some(seal));
    }
    o.set("createdByDeviceId", g("createdByDeviceId")?).set("createdAt", Some(or(g("createdAt")?, now)));
    if let Some(p) = g("createProof")?.filter(|v| v.truthy()) {
        o.set("createProof", Some(p));
    }
    Ok(o.done())
}

/// What `saveSpaceDownload` stores: `{error}` (the build rules) or `{record}` (stamped, without the stale write proof).
fn to_save(r: &Run, entry: Option<&Jv>) -> S<Jv> {
    let mut out = Lit::new();
    if let Some(code) = problem(entry)? {
        out.set("error", Some(s(code)));
        return Ok(out.done());
    }
    let mut rec = Lit::new();
    if let Some(Jv::Obj(o)) = entry {
        for (k, v) in o.iter() {
            if k != "writeProof" {
                rec.set(k, Some(v.clone()));
            }
        }
    }
    rec.set("updatedAt", Some(iso_of(r.at)));
    out.set("record", Some(rec.done()));
    Ok(out.done())
}

// ── 2) whether a seal holds ─────────────────────────────────────────────────

/// `downloadSealIsValid(entry, opts)`.
fn seal_holds(r: &mut Run, entry: Option<&Jv>, opts: Option<&Jv>) -> S<bool> {
    let seal = opt(entry, "seal")?;
    if !truthy(seal.as_ref()) {
        return Ok(false);
    }
    let e = |k: &str| dot(entry, k);
    let space_id = e("spaceId")?;
    let Some(space) = house(r, space_id.as_ref()).filter(|h| truthy(h.get("founderId"))) else { return Ok(false) };
    let mut ex = Lit::new();
    ex.set("spaceId", space_id)
        .set("founderId", space.get("founderId").cloned())
        .set("entryId", e("id")?)
        .set("contentHash", e("contentHash")?)
        .set("sizeBytes", e("sizeBytes")?)
        .set("access", e("access")?)
        .set("fileName", Some(or(e("fileName")?, s(""))))
        .set("version", Some(or(e("version")?, s(""))))
        .set("knownDelegations", Some(or(space.get("roleDelegations").cloned(), Jv::Arr(Vec::new()))))
        .set("now", opt(opts, "now")?)
        .set("grandfathered", Some(or(opt(opts, "grandfathered")?, Jv::Bool(true))));
    download_seals::verify_seal(r, seal.as_ref(), Some(&ex.done()))
}

// ── 3) who may ──────────────────────────────────────────────────────────────

/// `mayPublishDownload` / `mayRemoveDownload`: the room's `canUpload` / `canDelete`.
fn may_in_room(r: &mut Run, space_id: Option<&Jv>, room: Option<&Jv>, device: Option<&Jv>, tick: &str) -> S<bool> {
    let Some(space) = house(r, space_id) else { return Ok(false) };
    if !truthy(room) || !truthy(device) {
        return Ok(false);
    }
    if crate::cards::account::founder::is_sender(Some(&space), device)? {
        return Ok(true);
    }
    if is_bridge(r, space_id, device.unwrap()) {
        return Ok(true);
    }
    let members = or(dot(Some(&space), "members")?, Jv::Arr(Vec::new()));
    let mut member = false;
    for m in elements(Some(&members))? {
        if has_device(m, device)? {
            member = true;
            break;
        }
    }
    if !member {
        return Ok(false);
    }
    let rights = super::room_rights::member_rights_of(r, space_id, room, device);
    Ok(matches!(opt(Some(&rights), tick)?, Some(Jv::Bool(true))))
}

/// `mayListPublicly(spaceId, deviceId)`: a founder device only.
fn may_list(r: &Run, space_id: Option<&Jv>, device: Option<&Jv>) -> S<bool> {
    let space = house(r, space_id);
    Ok(crate::cards::account::founder::is_sender(space.as_ref(), device)?)
}

/// `resolveSpaceDownloadSigner` for `device` in a house: `Some(delegation or null)` when it may.
fn signer_in(r: &mut Run, space_id: Option<&Jv>, space: &Jv, device: &Jv) -> S<Option<Jv>> {
    let (allowed, d) = roles::signer_with(r, space_id, space.get("founderId"), space.get("roleDelegations"), Some(device), r.at, CAP_ASSIGN_ROOM_RIGHTS)?;
    Ok(allowed.then(|| d.unwrap_or(Jv::Null)))
}

/// `maySealDownloads(spaceId, deviceId)`.
fn may_seal(r: &mut Run, space_id: Option<&Jv>, device: Option<&Jv>) -> S<bool> {
    let Some(space) = house(r, space_id).filter(|h| truthy(h.get("founderId"))) else { return Ok(false) };
    let Some(device) = device.filter(|d| d.truthy()) else { return Ok(false) };
    Ok(signer_in(r, space_id, &space, device)?.is_some())
}

/// `sealSpaceDownload(entry, opts)`: this device's seal over the record, or `null`.
fn seal(r: &mut Run, entry: Option<&Jv>, opts: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let e = |k: &str| dot(entry, k);
    let space_id = e("spaceId")?;
    let space = house(r, space_id.as_ref());
    let (Some(me), Some(space)) = (me.filter(|m| m.truthy()), space.filter(|h| truthy(h.get("founderId")))) else { return Ok(Jv::Null) };
    let Some(del) = signer_in(r, space_id.as_ref(), &space, me)? else { return Ok(Jv::Null) };
    let mut a = Lit::new();
    a.set("spaceId", space_id)
        .set("entryId", e("id")?)
        .set("contentHash", e("contentHash")?)
        .set("sizeBytes", e("sizeBytes")?)
        .set("fileName", e("fileName")?)
        .set("version", e("version")?)
        .set("access", e("access")?)
        .set("founderId", space.get("founderId").cloned())
        .set("delegation", Some(del))
        .set("allowTouch", Some(or(opt(opts, "allowTouch")?, Jv::Bool(true))));
    download_seals::create_seal(r, Some(&a.done()))
}

/// `resealRetiredDownloads`'s choice: the sealed records naming a former founder or signed with a retired key.
fn reseal_candidates(r: &mut Run, space_id: Option<&Jv>) -> S<Jv> {
    let Some(space) = house(r, space_id).filter(|h| truthy(h.get("founderId"))) else { return Ok(Jv::Arr(Vec::new())) };
    let mut out = Vec::new();
    for entry in list(r, space_id) {
        let Some(seal) = entry.get("seal").filter(|v| v.truthy()).cloned() else { continue };
        if same(dot(Some(&seal), "founder_id")?.as_ref(), space.get("founderId")) && !r.retired(&seal) {
            continue;
        }
        out.push(entry);
    }
    Ok(Jv::Arr(out))
}

// ── 4) the public switch ────────────────────────────────────────────────────

/// `setSpaceDownloadPublic`, up to its wait: the record when the switch may go on.
fn switch_check(r: &mut Run, entry_id: Option<&Jv>, listed: bool) -> S<Jv> {
    let Some(entry) = record(r, entry_id) else { return Ok(Jv::Null) };
    let space_id = dot(Some(&entry), "spaceId")?;
    let me = match r.ask.rule("me", vec![arg_text(space_id.as_ref())]) {
        Some(Value::String(t)) => Jv::Str(u16s(&t)),
        _ => s(""),
    };
    if !me.truthy() || !may_list(r, space_id.as_ref(), Some(&me))? {
        return Ok(Jv::Null);
    }
    if listed && !is(entry.get("access"), "open") {
        return Ok(Jv::Null);
    }
    if listed && !truthy(entry.get("seal")) {
        return Ok(Jv::Null);
    }
    if listed && !seal_holds(r, Some(&entry), None)? {
        return Ok(Jv::Null);
    }
    Ok(entry)
}

/// `setSpaceDownloadPublic`, after its wait, on the record read again:
/// `null`, `{ret}` (already so) or `{save}` (the record to save).
fn switch_apply(r: &mut Run, entry_id: Option<&Jv>, before: Option<&Jv>, listed: bool) -> S<Jv> {
    let Some(fresh) = record(r, entry_id) else { return Ok(Jv::Null) };
    if !same(fresh.get("contentHash"), dot(before, "contentHash")?.as_ref()) {
        return Ok(Jv::Null);
    }
    let seal_text = |v: Option<Jv>| or(v, Jv::Null).text();
    if seal_text(fresh.get("seal").cloned()) != seal_text(dot(before, "seal")?) {
        return Ok(Jv::Null);
    }
    let mut out = Lit::new();
    if same(fresh.get("publicListed"), Some(&Jv::Bool(listed))) {
        out.set("ret", Some(fresh));
        return Ok(out.done());
    }
    let mut next = Lit::new();
    next.spread(Some(&fresh));
    next.set("publicListed", Some(Jv::Bool(listed)));
    out.set("save", Some(next.done()));
    Ok(out.done())
}

// ── 5) the sweep ────────────────────────────────────────────────────────────

/// `sweepRemovedDownloads`'s choice: the entries with material here whose
/// record is gone and a deletion note proves it.
fn sweep(r: &mut Run, space_id: Option<&Jv>, vault: Option<&Jv>) -> S<Jv> {
    let mut ids: Vec<Jv> = match super::download_grants::material_ids(r, space_id) {
        Jv::Arr(a) => a,
        _ => Vec::new(),
    };
    if let Some(Jv::Arr(v)) = vault {
        for id in v {
            if !ids.iter().any(|x| x.strict_eq(id)) {
                ids.push(id.clone());
            }
        }
    }
    let notes = crate::transport::sync::tombstones::Tombstones::new(r.cx.store.clone());
    let mut out = Vec::new();
    for id in ids {
        if record(r, Some(&id)).is_some() {
            continue;
        }
        let bound = crate::jsv::jv::lossy(&[tpl(space_id), u16s(":"), tpl(Some(&id))].concat());
        let bare = crate::jsv::jv::lossy(&tpl(Some(&id)));
        if notes.tombstoned_at(DOWNLOAD_TOMBSTONE_POT, &bound) > 0.0 || notes.tombstoned_at(DOWNLOAD_TOMBSTONE_POT, &bare) > 0.0 {
            out.push(id);
        }
    }
    Ok(Jv::Arr(out))
}

// ── 6) the public page ──────────────────────────────────────────────────────

/// `encodeURIComponent(s)`; a lone surrogate throws (`URIError`).
fn encode_component(t: &[u16]) -> S<U16> {
    let mut out = String::new();
    for ch in char::decode_utf16(t.iter().copied()) {
        let ch = ch.map_err(|_| Stop::Err(type_err()))?;
        if ch.is_ascii_alphanumeric() || "-_.!~*'()".contains(ch) {
            out.push(ch);
        } else {
            let mut buf = [0u8; 4];
            for b in ch.encode_utf8(&mut buf).bytes() {
                out.push_str(&format!("%{b:02X}"));
            }
        }
    }
    Ok(u16s(&out))
}

/// `.replace(/\/+$/, '')`.
fn trim_slashes(t: &[u16]) -> U16 {
    let mut end = t.len();
    while end > 0 && t[end - 1] == u16::from(b'/') {
        end -= 1;
    }
    t[..end].to_vec()
}

/// `String(cfg.k ?? '')`.
fn cfg_text(cfg: &Jv, k: &str) -> U16 {
    match cfg.get(k) {
        None | Some(Jv::Null) => Vec::new(),
        other => tpl(other),
    }
}

/// `new URL(text)` as the platform parses it: `None` when it throws.
fn url_parts(r: &mut Run, text: &[u16]) -> S<Option<Jv>> {
    match r.ask.rule("urlParts", vec![arg_text(Some(&Jv::Str(text.to_vec())))]) {
        None => Err(Stop::Wait),
        Some(Value::String(t)) => Ok(Jv::parse(&t).filter(|v| v.truthy())),
        Some(_) => Ok(None),
    }
}

fn starts_https(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(t)) if t.starts_with(&u16s("https://")))
}

/// `objectUrlFromConfig(provider, cfg, storageKey)`.
fn object_url(r: &mut Run, provider: Option<&Jv>, cfg: &Jv, seg: &[u16]) -> S<Option<Jv>> {
    if is(provider, "custom-s3") {
        let endpoint = trim_slashes(&cfg_text(cfg, "endpoint"));
        let bucket = cfg_text(cfg, "bucket");
        if endpoint.is_empty() || bucket.is_empty() {
            return Ok(None);
        }
        let Some(url) = url_parts(r, &endpoint)? else { return Ok(None) };
        let origin = url.get("origin");
        if !starts_https(origin) {
            return Ok(None);
        }
        let Ok(bucket) = encode_component(&bucket) else { return Ok(None) };
        return Ok(Some(cat(&[&tpl(origin), &u16s("/"), &bucket, &u16s("/"), seg])));
    }
    if is(provider, "webdav") {
        let base = trim_slashes(&cfg_text(cfg, "url"));
        if base.is_empty() {
            return Ok(None);
        }
        let Some(url) = url_parts(r, &base)? else { return Ok(None) };
        if !starts_https(url.get("origin")) {
            return Ok(None);
        }
        if ["username", "password", "search", "hash"].iter().any(|k| truthy(url.get(k))) {
            return Ok(None);
        }
        return Ok(Some(cat(&[&base, &u16s("/"), seg])));
    }
    Ok(None)
}

/// `derivePublicDownloadUrl(spaceId, storageKey)`.
fn public_url(r: &mut Run, space_id: Option<&Jv>, key: Option<&Jv>) -> S<Jv> {
    let folder = match house(r, space_id) {
        Some(h) => or(dot(Some(&h), "attachmentCloudFolder")?, Jv::Null),
        None => Jv::Null,
    };
    if !folder.truthy() || !truthy(key) {
        return Ok(Jv::Null);
    }
    // `storageKey.split('/').map(encodeURIComponent).join('/')`, made per
    // provider that has a config (only a text splits).
    let segment = || -> S<U16> {
        let Some(Jv::Str(k)) = key else { return Err(type_err().into()) };
        let mut seg = Vec::new();
        for (i, part) in k.split(|&u| u == u16::from(b'/')).enumerate() {
            if i > 0 {
                seg.push(u16::from(b'/'));
            }
            seg.extend(encode_component(part)?);
        }
        Ok(seg)
    };
    let folder_id = dot(Some(&folder), "folderId")?;
    let providers = dot(Some(&folder), "providers")?;
    for p in super::sync::members::iterate(&or(providers, Jv::Null))? {
        let pos = dot(Some(&p), "position")?;
        let cfg = match r.ask.rule("providerConfig", vec![arg_text(space_id), arg_text(folder_id.as_ref()), arg_text(pos.as_ref())]) {
            Some(Value::String(t)) => Jv::parse(&t).filter(|v| v.truthy()),
            _ => None,
        };
        let Some(cfg) = cfg else { continue };
        let seg = segment()?;
        if let Some(url) = object_url(r, dot(Some(&p), "provider")?.as_ref(), &cfg, &seg)? {
            return Ok(url);
        }
    }
    Ok(Jv::Null)
}

/// `toWire(entry)`: the row the public page gets.
fn wire(r: &mut Run, entry: Option<&Jv>) -> S<Jv> {
    let e = |k: &str| dot(entry, k);
    let falsy_null = |v: Option<Jv>| v.filter(|x| x.truthy()).unwrap_or(Jv::Null);
    let url = if truthy(e("chunkBytes")?.as_ref()) { Jv::Null } else { public_url(r, e("spaceId")?.as_ref(), e("storageKey")?.as_ref())? };
    let seal = e("seal")?;
    let mut o = Lit::new();
    o.set("entry_id", e("id")?)
        .set("title", e("title")?)
        .set("description", Some(falsy_null(e("description")?)))
        .set("version", Some(falsy_null(e("version")?)))
        .set("file_name", e("fileName")?)
        .set("size_bytes", e("sizeBytes")?)
        .set("content_hash", e("contentHash")?)
        .set("public_url", Some(url))
        .set("seal_json", Some(if truthy(seal.as_ref()) { Jv::Str(u16s(&seal.unwrap().text())) } else { Jv::Null }))
        .set("updated_at", e("updatedAt")?);
    Ok(o.done())
}

/// `publicDownloadsWire(spaceId)`: the listed, open records whose seal holds, as rows.
fn wire_list(r: &mut Run, space_id: Option<&Jv>) -> S<Jv> {
    let mut rows = Vec::new();
    for e in public(r, space_id) {
        if is(e.get("access"), "open") && truthy(e.get("publicListed")) && seal_holds(r, Some(&e), None)? {
            rows.push(e);
        }
    }
    let mut out = Vec::new();
    for e in rows {
        out.push(wire(r, Some(&e))?);
    }
    Ok(Jv::Arr(out))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(match op {
        "downloadStorageKey" => {
            let (sp, en) = (a("spaceId")?, a("entryId")?);
            Some(storage_key(sp.as_ref(), en.as_ref()))
        }
        "listSpaceDownloads" => Some(Jv::Arr(list(r, a("spaceId")?.as_ref()))),
        "visibleSpaceDownloads" => {
            let (sp, d) = (a("spaceId")?, a("deviceId")?);
            Some(visible(r, sp.as_ref(), d.as_ref())?)
        }
        "publicSpaceDownloads" => Some(Jv::Arr(public(r, a("spaceId")?.as_ref()))),
        "downloadSealIsValid" => {
            let (en, o) = (a("entry")?, a("opts")?);
            Some(Jv::Bool(seal_holds(r, en.as_ref(), o.as_ref())?))
        }
        "mayPublishDownload" | "mayRemoveDownload" => {
            let (sp, room, d) = (a("spaceId")?, a("roomId")?, a("deviceId")?);
            let tick = if op == "mayPublishDownload" { "canUpload" } else { "canDelete" };
            Some(Jv::Bool(may_in_room(r, sp.as_ref(), room.as_ref(), d.as_ref(), tick)?))
        }
        "mayListPublicly" => {
            let (sp, d) = (a("spaceId")?, a("deviceId")?);
            Some(Jv::Bool(may_list(r, sp.as_ref(), d.as_ref())?))
        }
        "maySealDownloads" => {
            let (sp, d) = (a("spaceId")?, a("deviceId")?);
            Some(Jv::Bool(may_seal(r, sp.as_ref(), d.as_ref())?))
        }
        "downloadObjectKeys" => Some(object_keys(a("entry")?.as_ref())?),
        // A replaced entry's new bytes go under `<key>.r<draw>` — never the old one's key (then null: draw again).
        "downloadReplacementKey" => {
            let (sp, en, prev, draw) = (a("spaceId")?, a("entryId")?, a("previousKey")?, a("draw")?);
            let mut key = match storage_key(sp.as_ref(), en.as_ref()) {
                Jv::Str(k) => k,
                other => tpl(Some(&other)),
            };
            key.extend(u16s(".r"));
            key.extend(tpl(draw.as_ref()));
            let key = Jv::Str(key);
            Some(if prev.as_ref().is_some_and(|p| p.strict_eq(&key)) { Jv::Null } else { key })
        }
        // A bound entry's key: the one given, else the one stored (a fresh key would void every issued
        // entitlement), else a fresh one; an open entry has none.
        "downloadEntryKeyPick" => {
            let (acc, given, stored) = (a("access")?, a("given")?, a("stored")?);
            Some(if !is(acc.as_ref(), "bound") {
                Jv::Null
            } else if truthy(given.as_ref()) {
                s("given")
            } else if truthy(stored.as_ref()) {
                s("stored")
            } else {
                s("fresh")
            })
        }
        // A failed chunked upload takes down only the pieces it wrote, under its own fresh key.
        "downloadRollbackKeys" => {
            let (base, written) = (a("baseKey")?, a("written")?);
            let n = to_length(pjs::number(written.as_ref()));
            Some(Jv::Arr((0..n).map(|i| chunk_key(base.as_ref(), i)).collect()))
        }
        // After a replace: the old objects go only once the store holds the new record (same house,
        // another key); what the new record names stays.
        "downloadSuperseded" => {
            let (prev, cur) = (a("previous")?, a("current")?);
            let fits = truthy(cur.as_ref())
                && same(dot(cur.as_ref(), "spaceId")?.as_ref(), dot(prev.as_ref(), "spaceId")?.as_ref())
                && !same(dot(cur.as_ref(), "storageKey")?.as_ref(), dot(prev.as_ref(), "storageKey")?.as_ref());
            let mut o = Lit::new();
            o.set("drop", Some(Jv::Bool(fits)));
            o.set("keep", Some(if fits { object_keys(cur.as_ref())? } else { Jv::Arr(Vec::new()) }));
            Some(o.done())
        }
        // A bound entry is opened with its entry key (none: refused); anything else is the stored bytes.
        "downloadDecryptPlan" => {
            let (acc, key) = (a("access")?, a("hasKey")?);
            Some(s(if !is(acc.as_ref(), "bound") { "plain" } else if truthy(key.as_ref()) { "decrypt" } else { "space_download_no_entry_key" }))
        }
        // The SHA-256 over the plain bytes must be the record's, always.
        "downloadHashOk" => {
            let (h, want) = (a("hash")?, a("contentHash")?);
            Some(Jv::Bool(same(h.as_ref(), want.as_ref())))
        }
        "downloadChunkPlan" => Some(chunk_plan(a("entry")?.as_ref())?),
        "expectedChunkLength" => {
            let (en, i, c) = (a("entry")?, a("index")?, a("count")?);
            expected_length(en.as_ref(), i.as_ref(), c.as_ref())?
        }
        "downloadRecordProblem" => Some(problem(a("rec")?.as_ref())?.map_or(Jv::Null, s)),
        "buildSpaceDownload" => {
            let (ar, minted) = (a("args")?, a("minted")?);
            Some(build(r, ar.as_ref(), minted.as_ref())?)
        }
        "downloadToSave" => Some(to_save(r, a("entry")?.as_ref())?),
        "sealSpaceDownload" => {
            let (en, o, me) = (a("entry")?, a("opts")?, a("me")?);
            Some(seal(r, en.as_ref(), o.as_ref(), me.as_ref())?)
        }
        "resealCandidates" => Some(reseal_candidates(r, a("spaceId")?.as_ref())?),
        "publicSwitchCheck" => {
            let (id, on) = (a("entryId")?, a("publicListed")?);
            Some(switch_check(r, id.as_ref(), truthy(on.as_ref()))?)
        }
        "publicSwitchApply" => {
            let (id, before, on) = (a("entryId")?, a("entry")?, a("publicListed")?);
            Some(switch_apply(r, id.as_ref(), before.as_ref(), truthy(on.as_ref()))?)
        }
        "sweepCandidates" => {
            let (sp, v) = (a("spaceId")?, a("vaultIds")?);
            Some(sweep(r, sp.as_ref(), v.as_ref())?)
        }
        "derivePublicDownloadUrl" => {
            let (sp, k) = (a("spaceId")?, a("storageKey")?);
            Some(public_url(r, sp.as_ref(), k.as_ref())?)
        }
        "toWire" => Some(wire(r, a("entry")?.as_ref())?),
        "publicDownloadsWire" => Some(wire_list(r, a("spaceId")?.as_ref())?),
        _ => return Err(super::unknown("roles", op).into()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_component_is_encoded_as_the_web_does() {
        assert_eq!(encode_component(&u16s("haus regal")).ok(), Some(u16s("haus%20regal")));
        assert_eq!(encode_component(&u16s("ä/b")).ok(), Some(u16s("%C3%A4%2Fb")));
        assert_eq!(encode_component(&u16s("a-_.!~*'()")).ok(), Some(u16s("a-_.!~*'()")));
        assert!(encode_component(&[0xD800]).is_err());
    }

    #[test]
    fn pieces_count_at_least_one() {
        assert_eq!(chunk_count(Some(&Jv::Num(20.0)), Some(&Jv::Num(8.0))), 3.0);
        assert_eq!(chunk_count(Some(&Jv::Num(0.0)), Some(&Jv::Num(8.0))), 1.0);
        assert_eq!(chunk_count(Some(&Jv::Num(10.0)), Some(&Jv::Num(0.0))), 1.0);
        assert_eq!(trim_slashes(&u16s("https://x//")), u16s("https://x"));
    }
}
