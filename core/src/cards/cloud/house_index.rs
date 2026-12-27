//! The house cloud's metadata index on one device (N2, 3835cq, card 10
//! 10.53) — part `houseIndex`, from the web app's `space-cloud-index-sync.ts`.
//!
//! ```text
//! folder             aregoland_space_index_folders          spaceidx_folder
//! file               aregoland_space_index_files            spaceidx_file
//! fileVersion        aregoland_space_index_versions         spaceidx_version
//! fileTag            aregoland_space_index_tags             spaceidx_tag
//! settings           aregoland_space_index_settings         spaceidx_settings   (id = the house)
//! fileDeleteRequest  aregoland_space_index_delete_requests  spaceidx_delreq
//! download           aregoland_space_index_downloads        spaceidx_download
//! the deletion archive  aregoland_space_index_deletions      (signed delete proofs, newest first, at most 500, 180 days)
//! ```
//!
//! All houses share the pots, keyed by `id`. Last write wins on `updatedAt`;
//! a deletion leaves a note keyed `<house>:<id>` in the sync engine's book
//! (`transport::sync::tombstones`; notes of the old form, the bare id, are
//! still read). The HOUSE BOUNDARY (1051a): a record never overwrites, and a
//! removal never takes away, one of the same id from another house. An
//! incoming record counts only with its writer's proof (part `houseProofs`)
//! and with its creator settled (3005c); an incoming deletion only with its
//! proof. Whether the signer may write or delete there is card 6's answer
//! (`space-room-cloud.ts`) — the web asks it between the check and the apply
//! halves here, keeps the writes that wait for their folder (this session
//! only), sends, and fires the events these calls name.

use std::sync::Arc;

use super::house_proofs::{verify_create, verify_delete, verify_write, CREATE_PROOF_CUTOFF_ISO};
use super::index::{js_string, same, ts};
use crate::doors::{keys, LocalKey};
use crate::jsv::canon::MARKED_ON;
use crate::jsv::jv::{lossy, Jv};
use crate::store::Store;
use crate::transport::sync::json::{iso, parse_iso};
use crate::transport::sync::tombstones::{bundle_json, Tombstones, TombstoneBundle, TombstoneSet};
use crate::viewmodel::{Context, CoreError};

/// The kinds in pot order (folders before files before versions and tags).
pub const KINDS: [&str; 7] = ["folder", "file", "fileVersion", "fileTag", "settings", "fileDeleteRequest", "download"];
const ALL_POTS: [&str; 7] = ["spaceidx_folder", "spaceidx_file", "spaceidx_version", "spaceidx_tag", "spaceidx_settings", "spaceidx_delreq", "spaceidx_download"];
/// How far ahead of the own clock a re-stamp may follow an old stamp.
const STAMP_FUTURE_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;
const MAX_DELETIONS: usize = 500;
const DELETION_RETENTION_MS: f64 = 180.0 * 24.0 * 60.0 * 60.0 * 1000.0;
/// Characters a snapshot message may carry (before base64 and envelope).
const SNAPSHOT_BUDGET: usize = 300_000;
/// Kinds that name a creator.
const CREATOR_KINDS: [&str; 4] = ["folder", "file", "fileVersion", "download"];

pub struct Meta {
    pub key: LocalKey,
    pub pot: &'static str,
    pub notify: &'static str,
}

/// The table of the kinds; `None` for anything else (`Set.has`, so no
/// `__proto__` slips through, 944a).
pub fn meta(kind: &str) -> Option<Meta> {
    let m = |key, pot, notify| Some(Meta { key, pot, notify });
    match kind {
        "folder" => m(keys::AREGOLAND_SPACE_INDEX_FOLDERS, "spaceidx_folder", "aregoland-space-index-folders-changed"),
        "file" => m(keys::AREGOLAND_SPACE_INDEX_FILES, "spaceidx_file", "aregoland-space-index-files-changed"),
        "fileVersion" => m(keys::AREGOLAND_SPACE_INDEX_VERSIONS, "spaceidx_version", "aregoland-space-index-versions-changed"),
        "fileTag" => m(keys::AREGOLAND_SPACE_INDEX_TAGS, "spaceidx_tag", "aregoland-space-index-tags-changed"),
        "settings" => m(keys::AREGOLAND_SPACE_INDEX_SETTINGS, "spaceidx_settings", "aregoland-space-index-settings-changed"),
        "fileDeleteRequest" => m(keys::AREGOLAND_SPACE_INDEX_DELETE_REQUESTS, "spaceidx_delreq", "aregoland-space-index-delete-requests-changed"),
        "download" => m(keys::AREGOLAND_SPACE_INDEX_DOWNLOADS, "spaceidx_download", "aregoland-space-index-downloads-changed"),
        _ => None,
    }
}

fn known(kind: &str) -> Result<Meta, CoreError> {
    meta(kind).ok_or_else(|| crate::jsv::jv::type_error(&format!("Cannot read properties of undefined (reading 'key') [{kind}]")))
}

/// `isKnownKind`.
pub fn known_kind(kind: Option<&Jv>) -> bool {
    kind.and_then(Jv::as_str).is_some_and(|k| meta(&lossy(k)).is_some())
}

fn str_is(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|x| x.is_str(s))
}

/// `${spaceId}:${id}` — a deletion note's key since 1051a.
fn tomb_key(space: &str, id: Option<&Jv>) -> String {
    format!("{space}:{}", js_string(id))
}

/// `Date.parse(x) || 0`.
fn parse_or_0(v: Option<&Jv>) -> f64 {
    match v {
        None => 0.0,
        some => parse_iso(&js_string(some)).map(|m| m as f64).unwrap_or(0.0),
    }
}

/// The house index on one store, with the events its writes fire.
pub struct HouseIndex<'a> {
    cx: &'a Context,
    notes: Tombstones,
    pub events: Vec<&'static str>,
}

impl<'a> HouseIndex<'a> {
    pub fn new(cx: &'a Context) -> HouseIndex<'a> {
        let store: Arc<dyn Store> = cx.store.clone();
        HouseIndex { cx, notes: Tombstones::new(store), events: Vec::new() }
    }

    fn now(&self) -> f64 {
        self.cx.clock.now() as f64
    }

    /// `readLocalList`: through the shelf; no JSON or no list = empty.
    fn list(&self, key: &LocalKey) -> Vec<Jv> {
        let text = crate::cards::dashboard::read_local(self.cx, key).unwrap_or_default();
        match Jv::parse(&text) {
            Some(Jv::Arr(a)) if !text.is_empty() => a,
            _ => Vec::new(),
        }
    }

    fn write(&self, key: &LocalKey, list: &[Jv]) {
        let _ = crate::cards::dashboard::write_local(self.cx, key, &Jv::Arr(list.to_vec()).text());
    }

    /// `readSpaceRecords(kind, spaceId)` (`null.spaceId` throws).
    pub fn read(&self, kind: &str, space: &str) -> Result<Vec<Jv>, CoreError> {
        let mut out = Vec::new();
        for r in self.list(&known(kind)?.key) {
            if str_is(r.prop("spaceId")?, space) {
                out.push(r);
            }
        }
        Ok(out)
    }

    /// `readSpaceRecord(kind, id)`.
    pub fn read_one(&self, kind: &str, id: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
        for r in self.list(&known(kind)?.key) {
            if same(r.prop("id")?, id) {
                return Ok(Some(r));
            }
        }
        Ok(None)
    }

    /// `isIndexResurrection`: the house-bound note or the old bare-id one.
    fn covered(&self, pot: &str, space: &str, id: Option<&Jv>, at: f64) -> bool {
        self.notes.is_resurrection(pot, &tomb_key(space, id), at) || self.notes.is_resurrection(pot, &js_string(id), at)
    }

    /// `internalSaveSpaceRecord`: true when the store changed.
    pub fn save(&mut self, kind: &str, record: &Jv) -> Result<bool, CoreError> {
        let meta = known(kind)?;
        let space = js_string(record.prop("spaceId")?);
        let id = record.prop("id")?;
        if self.covered(meta.pot, &space, id, ts(record.prop("updatedAt")?)) {
            return Ok(false);
        }
        let mut all = self.list(&meta.key);
        let mut at = None;
        for (i, r) in all.iter().enumerate() {
            if same(r.prop("id")?, id) {
                at = Some(i);
                break;
            }
        }
        match at {
            Some(i) => {
                if !same(all[i].prop("spaceId")?, record.prop("spaceId")?) {
                    return Ok(false);
                }
                if ts(all[i].prop("updatedAt")?) >= ts(record.prop("updatedAt")?) {
                    return Ok(false);
                }
                all[i] = record.clone();
            }
            None => all.push(record.clone()),
        }
        let _ = self.notes.clear(meta.pot, &tomb_key(&space, id));
        let _ = self.notes.clear(meta.pot, &js_string(id));
        self.write(&meta.key, &all);
        self.events.push(meta.notify);
        Ok(true)
    }

    /// `internalRemoveSpaceRecord`: a record of this id from another house
    /// stays, and no note is made; else the note is made even for an id not
    /// held here (that is its purpose).
    pub fn remove(&mut self, kind: &str, space: &str, id: &str, at: f64) -> Result<bool, CoreError> {
        let meta = known(kind)?;
        let idv = Jv::s(id);
        let all = self.list(&meta.key);
        for r in &all {
            if same(r.prop("id")?, Some(&idv)) {
                if !str_is(r.prop("spaceId")?, space) {
                    return Ok(false);
                }
                break;
            }
        }
        let _ = self.notes.mark(meta.pot, &format!("{space}:{id}"), at, self.cx.clock.now());
        let mut kept = Vec::new();
        for r in &all {
            if !same(r.prop("id")?, Some(&idv)) {
                kept.push(r.clone());
            }
        }
        if kept.len() == all.len() {
            return Ok(false);
        }
        self.write(&meta.key, &kept);
        self.events.push(meta.notify);
        Ok(true)
    }

    /// `spaceChainFolderId`: the top ancestor; an unknown folder or a circle
    /// answers with the last folder reached.
    pub fn chain_folder(&self, space: &str, folder: &str) -> Result<String, CoreError> {
        let folders = self.read("folder", space)?;
        // `new Map` over the list: a later entry of the same id wins.
        let parent_of = |id: &str| -> Option<String> {
            let mut found: Option<Option<String>> = None;
            for f in &folders {
                if str_is(f.get("id"), id) {
                    found = Some(match f.get("parentFolderId") {
                        None | Some(Jv::Null) => None,
                        Some(p) => Some(js_string(Some(p))),
                    });
                }
            }
            found.flatten().filter(|p| !p.is_empty())
        };
        let mut cur = folder.to_string();
        let mut seen = vec![cur.clone()];
        loop {
            match parent_of(&cur) {
                Some(p) if !seen.contains(&p) => {
                    seen.push(p.clone());
                    cur = p;
                }
                _ => return Ok(cur),
            }
        }
    }

    /// `attachWriteProof`: only on the stored copy with the same stamp and no proof yet.
    pub fn attach_write_proof(&mut self, kind: &str, record: &Jv, proof: &Jv) -> Result<(), CoreError> {
        let meta = known(kind)?;
        let mut all = self.list(&meta.key);
        let Some(i) = self.position(&all, record)? else { return Ok(()) };
        if !same(all[i].prop("updatedAt")?, record.prop("updatedAt")?) || all[i].prop("writeProof")?.is_some_and(Jv::truthy) {
            return Ok(());
        }
        all[i] = with(&all[i], "writeProof", proof);
        self.write(&meta.key, &all);
        Ok(())
    }

    /// The store half of `withOwnCreateProof`: the record back, with the proof when it went on.
    pub fn attach_create_proof(&mut self, kind: &str, record: &Jv, proof: &Jv) -> Result<Jv, CoreError> {
        let meta = known(kind)?;
        let mut all = self.list(&meta.key);
        let Some(i) = self.position(&all, record)? else { return Ok(record.clone()) };
        let stored = &all[i];
        if !same(stored.prop("updatedAt")?, record.prop("updatedAt")?)
            || stored.prop("writeProof")?.is_some_and(Jv::truthy)
            || stored.prop("createProof")?.is_some_and(Jv::truthy)
        {
            return Ok(record.clone());
        }
        all[i] = with(stored, "createProof", proof);
        self.write(&meta.key, &all);
        Ok(with(record, "createProof", proof))
    }

    /// `findIndex(r => r.id === record.id && r.spaceId === record.spaceId)`.
    fn position(&self, all: &[Jv], record: &Jv) -> Result<Option<usize>, CoreError> {
        for (i, r) in all.iter().enumerate() {
            if same(r.prop("id")?, record.prop("id")?) && same(r.prop("spaceId")?, record.prop("spaceId")?) {
                return Ok(Some(i));
            }
        }
        Ok(None)
    }

    /// The own records of a kind still to be signed (1051e): no proof, made
    /// by this device (an open request it made), not covered by a note.
    pub fn backfill_todo(&self, kind: &str, space: &str, me: &str) -> Result<Vec<Jv>, CoreError> {
        let meta = known(kind)?;
        let mut out = Vec::new();
        for r in self.read(kind, space)? {
            if r.get("writeProof").is_some_and(Jv::truthy) || !own_authored(kind, &r, me) {
                continue;
            }
            if self.covered(meta.pot, space, r.get("id"), ts(r.get("updatedAt"))) {
                continue;
            }
            out.push(r);
        }
        Ok(out)
    }

    fn deletions_all(&self) -> Vec<Jv> {
        self.list(&keys::AREGOLAND_SPACE_INDEX_DELETIONS)
    }

    /// `storeDeletionProof`: newest first, one per record (the latest), 180
    /// days, at most 500.
    pub fn store_deletion(&mut self, proof: &Jv) -> Result<(), CoreError> {
        let at = parse_or_0(proof.prop("deleted_at")?);
        let same_record = |p: &Jv| -> Result<bool, CoreError> {
            Ok(same(p.prop("space_id")?, proof.prop("space_id")?)
                && same(p.prop("record_kind")?, proof.prop("record_kind")?)
                && same(p.prop("record_id")?, proof.prop("record_id")?))
        };
        let existing = self.deletions_all();
        for p in &existing {
            if same_record(p)? && parse_or_0(p.prop("deleted_at")?) >= at {
                return Ok(());
            }
        }
        let cutoff = self.now() - DELETION_RETENTION_MS;
        let mut kept = vec![proof.clone()];
        for p in existing {
            if !same_record(&p)? {
                kept.push(p);
            }
        }
        let mut kept: Vec<Jv> = kept.into_iter().filter(|p| parse_or_0(p.get("deleted_at")) >= cutoff).collect();
        kept.sort_by(|a, b| parse_or_0(b.get("deleted_at")).partial_cmp(&parse_or_0(a.get("deleted_at"))).unwrap_or(std::cmp::Ordering::Equal));
        kept.truncate(MAX_DELETIONS);
        self.write(&keys::AREGOLAND_SPACE_INDEX_DELETIONS, &kept);
        Ok(())
    }

    /// `deletionsForSpace`.
    pub fn deletions(&self, space: &str) -> Result<Vec<Jv>, CoreError> {
        let mut out = Vec::new();
        for p in self.deletions_all() {
            if str_is(p.prop("space_id")?, space) {
                out.push(p);
            }
        }
        Ok(out)
    }

    /// `legacyTombstonesForSpace`: this house's notes, the house taken off the key.
    pub fn legacy_notes(&self, space: &str) -> TombstoneBundle {
        let prefix = format!("{space}:");
        let mut out = TombstoneBundle::new();
        for (pot, set) in self.notes.export(&ALL_POTS).iter() {
            for (key, at) in set.iter() {
                if let Some(id) = key.strip_prefix(&prefix) {
                    out.entry(pot, TombstoneSet::new).set(id, *at);
                }
            }
        }
        out
    }

    /// `buildSpaceSnapshots`: first the signed deletions, then the records
    /// kind by kind, each cut to the budget; the old-form notes on the first.
    /// Of the delete requests only `requests`, the ids the receiver may read
    /// (7102b): the house card says which.
    pub fn snapshots(&self, space: &str, requests: &[String]) -> Result<Vec<Jv>, CoreError> {
        let ts_now = Jv::s(&iso(self.cx.clock.now()));
        let head = |records: Jv, deletions: Vec<Jv>| {
            let mut o = Jv::obj();
            o.set("kind", Jv::s("space-cloud-index"));
            o.set("op", Jv::s("snapshot"));
            o.set("space_id", Jv::s(space));
            o.set("records", records);
            o.set("tombstones", Jv::Obj(Jv::obj()));
            o.set("deletions", Jv::Arr(deletions));
            o.set("ts", ts_now.clone());
            o
        };
        let mut out = Vec::new();
        for chunk in chunk_by_size(self.deletions(space)?) {
            out.push(head(Jv::Obj(Jv::obj()), chunk));
        }
        for kind in KINDS {
            let mut items = self.read(kind, space)?;
            if kind == "fileDeleteRequest" {
                items.retain(|x| requests.contains(&js_string(x.get("id"))));
            }
            if items.is_empty() {
                continue;
            }
            for chunk in chunk_by_size(items) {
                let mut records = Jv::obj();
                records.set(kind, Jv::Arr(chunk));
                out.push(head(Jv::Obj(records), Vec::new()));
            }
        }
        if out.is_empty() {
            out.push(head(Jv::Obj(Jv::obj()), Vec::new()));
        }
        let notes = Jv::parse(&bundle_json(&self.legacy_notes(space))).unwrap_or(Jv::Obj(Jv::obj()));
        out[0].set("tombstones", notes);
        Ok(out.into_iter().map(Jv::Obj).collect())
    }

    /// Delete requests this device is no reader of go (7102b), WITHOUT a
    /// deletion note: a device that may decide later gets them again.
    pub fn forget_requests(&mut self, space: &str, ids: &[String]) -> Result<bool, CoreError> {
        let meta = known("fileDeleteRequest")?;
        let all = self.list(&meta.key);
        let mut keep = Vec::new();
        for r in &all {
            if !(str_is(r.prop("spaceId")?, space) && ids.contains(&js_string(r.prop("id")?))) {
                keep.push(r.clone());
            }
        }
        if keep.len() == all.len() {
            return Ok(false);
        }
        self.write(&meta.key, &keep);
        self.events.push(meta.notify);
        Ok(true)
    }

    /// `pruneTombstoned`: records a note covers go (no broadcast).
    pub fn prune(&mut self) -> Result<(), CoreError> {
        for kind in KINDS {
            let meta = known(kind)?;
            let all = self.list(&meta.key);
            let mut keep = Vec::new();
            for r in &all {
                let space = js_string(r.prop("spaceId")?);
                if !self.covered(meta.pot, &space, r.prop("id")?, ts(r.prop("updatedAt")?)) {
                    keep.push(r.clone());
                }
            }
            if keep.len() != all.len() {
                self.write(&meta.key, &keep);
                self.events.push(meta.notify);
            }
        }
        Ok(())
    }

    /// `settleIncomingCreator` (3005c): the creator a record claims stands
    /// when the signer is it, a copy here already names it, its creation
    /// proof holds, or it was created before the cutoff; else the record is
    /// credited to the signer and loses both proofs.
    pub fn settle_creator(&self, kind: &str, record: &Jv, space: &str, signer: &str) -> Result<Jv, CoreError> {
        if !CREATOR_KINDS.contains(&kind) {
            return Ok(record.clone());
        }
        let Some(claimed) = record.get("createdByDeviceId").and_then(Jv::as_str).filter(|c| !c.is_empty()).map(lossy) else {
            return Ok(record.clone());
        };
        if claimed == signer {
            return Ok(record.clone());
        }
        let creator_of = |r: Option<Jv>| r.filter(|r| str_is(r.get("spaceId"), space)).is_some_and(|r| str_is(r.get("createdByDeviceId"), &claimed));
        if creator_of(self.read_one(kind, record.get("id"))?) {
            return Ok(record.clone());
        }
        if kind == "fileVersion" {
            if let Some(file_id @ Jv::Str(_)) = record.get("fileId") {
                if creator_of(self.read_one("file", Some(file_id))?) {
                    return Ok(record.clone());
                }
            }
        }
        if verify_create(Some(record), space, kind) {
            return Ok(record.clone());
        }
        // `Date.parse(String(createdAt ?? ''))`.
        let created = match record.get("createdAt") {
            None | Some(Jv::Null) => None,
            v => parse_iso(&js_string(v)),
        };
        let cutoff = parse_iso(CREATE_PROOF_CUTOFF_ISO).expect("the cutoff is ISO");
        if created.is_some_and(|c| c < cutoff) {
            return Ok(record.clone());
        }
        let mut bare = with(record, "createdByDeviceId", &Jv::s(signer));
        if let Jv::Obj(o) = &mut bare {
            o.remove("writeProof");
            o.remove("createProof");
            o.remove(MARKED_ON);
        }
        Ok(bare)
    }

    /// 7106: the state a file record was marked on (`markedOn`: its stamps and
    /// its writer's proof), if that proof holds for exactly this content: who
    /// wrote it and when. The marker answers for the deletion mark alone.
    fn content_writer(kind: &str, record: &Jv, space: &str, now: f64) -> Option<(String, Jv)> {
        let base = record.get(MARKED_ON).filter(|b| kind == "file" && b.is_obj())?;
        let mut o = record.spread();
        o.remove(MARKED_ON);
        for k in ["updatedAt", "deletedAt", "writeProof"] {
            match base.get(k) {
                Some(v) => o.set(k, v.clone()),
                None => {
                    o.remove(k);
                }
            }
        }
        let proof = verify_write(Some(&Jv::Obj(o)), space, kind, now)?;
        Some((js_string(proof.get("signer_id")), base.get("updatedAt")?.clone()))
    }

    /// The check half of an incoming record: its signer, the record with its
    /// creator settled, its time anchor — or none without a valid proof.
    pub fn incoming(&self, kind: &str, record: &Jv, space: &str, now: f64) -> Result<Option<Incoming>, CoreError> {
        let Some(proof) = verify_write(Some(record), space, kind, now) else { return Ok(None) };
        let signer = js_string(proof.get("signer_id"));
        let content = Self::content_writer(kind, record, space, now);
        let settled = self.settle_creator(kind, record, space, content.as_ref().map_or(&signer, |(w, _)| w))?;
        Ok(Some(Incoming { signer, record: settled, at: ts(record.get("updatedAt")), content }))
    }

    /// The check half of a deletion: a proof of a known kind that holds, and
    /// no record of its id from another house here. Its time anchor and the
    /// record held before.
    pub fn deletion_target(&self, proof: Option<&Jv>, space: &str, now: f64) -> Result<Option<(f64, Option<Jv>)>, CoreError> {
        let Some(p) = proof.filter(|p| p.is_obj()) else { return Ok(None) };
        if !known_kind(p.get("record_kind")) || !verify_delete(Some(p), space, None, None, now) {
            return Ok(None);
        }
        let kind = js_string(p.get("record_kind"));
        let before = self.read_one(&kind, p.get("record_id"))?;
        if before.as_ref().is_some_and(|b| !str_is(b.get("spaceId"), space)) {
            return Ok(None);
        }
        let at = match parse_or_0(p.get("deleted_at")) {
            x if x == 0.0 => now,
            x => x,
        };
        Ok(Some((at, before)))
    }

    /// The apply half, once the signer may delete there: the note never
    /// ahead of the receive time; a newer record held here stays (`Kept`).
    pub fn apply_deletion(&mut self, proof: &Jv, at: f64, before: Option<&Jv>, space: &str, now: f64) -> Result<Applied, CoreError> {
        let tomb_at = at.min(now);
        if before.is_some_and(|b| ts(b.get("updatedAt")) > tomb_at) {
            return Ok(Applied::Kept);
        }
        let kind = js_string(proof.get("record_kind"));
        let id = js_string(proof.get("record_id"));
        self.remove(&kind, space, &id, tomb_at)?;
        self.store_deletion(proof)?;
        Ok(Applied::Removed)
    }
}

/// An incoming record whose proof holds.
pub struct Incoming {
    pub signer: String,
    /// With its creator settled.
    pub record: Jv,
    /// Its time anchor.
    pub at: f64,
    /// Of a marked file record: who wrote its content, and that state's stamp (7106).
    pub content: Option<(String, Jv)>,
}

/// What an allowed deletion did.
pub enum Applied {
    /// A newer record held here stayed.
    Kept,
    /// The record went (if it was here), the note and the archive took it.
    Removed,
}

/// `{ ...v, k: x }`.
fn with(v: &Jv, k: &str, x: &Jv) -> Jv {
    let mut o = v.spread();
    o.set(k, x.clone());
    Jv::Obj(o)
}

/// `isOwnAuthored`.
fn own_authored(kind: &str, r: &Jv, me: &str) -> bool {
    if kind == "fileDeleteRequest" {
        return str_is(r.get("requestedByDeviceId"), me) && str_is(r.get("status"), "pending");
    }
    str_is(r.get("createdByDeviceId"), me)
}

/// `chunkBySize`: by `JSON.stringify(item).length` (UTF-16 units).
fn chunk_by_size(items: Vec<Jv>) -> Vec<Vec<Jv>> {
    let mut out = Vec::new();
    let mut cur: Vec<Jv> = Vec::new();
    let mut size = 0;
    for item in items {
        let s = item.text().encode_utf16().count();
        if !cur.is_empty() && size + s > SNAPSHOT_BUDGET {
            out.push(std::mem::take(&mut cur));
            size = 0;
        }
        cur.push(item);
        size += s;
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// The new stamp of `stampUpdatedAt`: now, or 1 ms after an old stamp (up
/// to the tolerance ahead, 2949r).
pub fn stamp_at(updated_at: Option<&Jv>, now: f64) -> String {
    let prev = match updated_at {
        Some(v) if v.truthy() => parse_iso(&js_string(Some(v))).map(|m| m as f64).unwrap_or(f64::NAN),
        _ => f64::NAN,
    };
    let at = if prev.is_finite() { now.max((prev + 1.0).min(now + STAMP_FUTURE_TOLERANCE_MS)) } else { now };
    iso(at as i64)
}

/// `stampUpdatedAt`: the record with its new stamp; a copied write proof goes
/// (it covered the old content).
pub fn stamp(record: &Jv, now: f64) -> Jv {
    let mut o = record.spread();
    o.remove("writeProof");
    o.set("updatedAt", Jv::s(&stamp_at(record.get("updatedAt"), now)));
    Jv::Obj(o)
}

/// `recordFitsSpace`: an object with an id, of this house; settings under the house's id.
pub fn fits(kind: &str, record: Option<&Jv>, space: &str) -> bool {
    let Some(r) = record.filter(|r| r.is_obj()) else { return false };
    let Some(id) = r.get("id").and_then(Jv::as_str).filter(|i| !i.is_empty()) else { return false };
    if !str_is(r.get("spaceId"), space) {
        return false;
    }
    !(kind == "settings" && lossy(id) != space)
}

// ── the part's questions and actions (`{ houseIndex: … }`) ──────────────────

use super::Obj;
use serde_json::{json, Value};

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

/// A value handed over as JSON text (`undefined` = absent).
fn jv(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud houseIndex: `{k}` is no JSON"))),
    }
}

/// A record whose proof is checked: only when every member name survives
/// (as part `houseProofs` reads it); `Err` = it does not.
fn exact(m: &mut Obj, k: &str) -> Result<Result<Jv, ()>, CoreError> {
    let t = m.string(k).map_err(bad)?;
    let v = Jv::parse(&t).ok_or_else(|| bad(format!("cloud houseIndex: `{k}` is no JSON")))?;
    Ok(if v.text() == t { Ok(v) } else { Err(()) })
}

fn text(m: &mut Obj, k: &str) -> Result<String, CoreError> {
    m.string(k).map_err(bad)
}

fn num(m: &mut Obj, k: &str) -> f64 {
    match m.value(k) {
        Some(Jv::Num(n)) => n,
        _ => f64::NAN,
    }
}

fn list_text(v: Vec<Jv>) -> Value {
    Value::String(Jv::Arr(v).text())
}

fn with_events(ix: HouseIndex, out: Value) -> Value {
    json!({ "out": out, "events": ix.events })
}

pub(super) fn query(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let ix = HouseIndex::new(cx);
    Ok(match q {
        "kinds" => json!(KINDS),
        "knownKind" => Value::Bool(known_kind(jv(m, "kind")?.as_ref())),
        "read" => {
            let (kind, space) = (text(m, "kind")?, text(m, "spaceId")?);
            list_text(ix.read(&kind, &space)?)
        }
        "readOne" => {
            let kind = text(m, "kind")?;
            let id = jv(m, "id")?;
            ix.read_one(&kind, id.as_ref())?.map(|r| Value::String(r.text())).unwrap_or(Value::Null)
        }
        "chainFolder" => {
            let (space, folder) = (text(m, "spaceId")?, text(m, "folderId")?);
            Value::String(ix.chain_folder(&space, &folder)?)
        }
        "stamp" => Value::String(stamp(&jv(m, "record")?.unwrap_or(Jv::Null), cx.clock.now() as f64).text()),
        "stampAt" => Value::String(stamp_at(jv(m, "updatedAt")?.as_ref(), cx.clock.now() as f64)),
        "fits" => {
            let kind = text(m, "kind")?;
            let record = jv(m, "record")?;
            Value::Bool(fits(&kind, record.as_ref(), &text(m, "spaceId")?))
        }
        "backfillTodo" => {
            let (kind, space, me) = (text(m, "kind")?, text(m, "spaceId")?, text(m, "me")?);
            list_text(ix.backfill_todo(&kind, &space, &me)?)
        }
        "deletions" => list_text(ix.deletions(&text(m, "spaceId")?)?),
        "snapshots" => list_text(ix.snapshots(&text(m, "spaceId")?, &m.strings("requests").map_err(bad)?)?),
        "incoming" => {
            let kind = text(m, "kind")?;
            let record = exact(m, "record")?;
            let (space, now) = (text(m, "spaceId")?, num(m, "now"));
            match record {
                Ok(record) => match ix.incoming(&kind, &record, &space, now)? {
                    Some(i) => json!({
                        "signerId": i.signer, "record": i.record.text(), "at": crate::jsv::jv::num_value(i.at),
                        "content": i.content.map(|(writer, at)| json!({ "signerDeviceId": writer, "updatedAt": js_string(Some(&at)) })),
                    }),
                    None => Value::Null,
                },
                Err(()) => Value::Null,
            }
        }
        "deletionTarget" => {
            let proof = jv(m, "proof")?;
            let (space, now) = (text(m, "spaceId")?, num(m, "now"));
            match ix.deletion_target(proof.as_ref(), &space, now)? {
                Some((at, before)) => json!({ "at": crate::jsv::jv::num_value(at), "localBefore": before.map(|b| b.text()) }),
                None => Value::Null,
            }
        }
        // 5201c: the sync's rules around the index.
        other => return super::house_index_sync::query(cx, other, m),
    })
}

pub(super) fn act(cx: &Context, op: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let mut ix = HouseIndex::new(cx);
    let out = match op {
        "save" => {
            let kind = text(m, "kind")?;
            let record = jv(m, "record")?.unwrap_or(Jv::Null);
            Value::Bool(ix.save(&kind, &record)?)
        }
        "remove" => {
            let (kind, space, id) = (text(m, "kind")?, text(m, "spaceId")?, text(m, "id")?);
            let at = match m.value("at") {
                Some(Jv::Num(n)) => n,
                _ => cx.clock.now() as f64,
            };
            Value::Bool(ix.remove(&kind, &space, &id, at)?)
        }
        "attachWriteProof" => {
            let kind = text(m, "kind")?;
            let (record, proof) = (jv(m, "record")?.unwrap_or(Jv::Null), jv(m, "proof")?.unwrap_or(Jv::Null));
            ix.attach_write_proof(&kind, &record, &proof)?;
            Value::Null
        }
        "attachCreateProof" => {
            let kind = text(m, "kind")?;
            let (record, proof) = (jv(m, "record")?.unwrap_or(Jv::Null), jv(m, "proof")?.unwrap_or(Jv::Null));
            Value::String(ix.attach_create_proof(&kind, &record, &proof)?.text())
        }
        "storeDeletion" => {
            ix.store_deletion(&jv(m, "proof")?.unwrap_or(Jv::Null))?;
            Value::Null
        }
        "forgetRequests" => {
            let (space, ids) = (text(m, "spaceId")?, m.strings("ids").map_err(bad)?);
            Value::Bool(ix.forget_requests(&space, &ids)?)
        }
        "prune" => {
            ix.prune()?;
            Value::Null
        }
        "applyDeletion" => {
            let proof = jv(m, "proof")?.unwrap_or(Jv::Null);
            let before = jv(m, "localBefore")?;
            let (at, space, now) = (num(m, "at"), text(m, "spaceId")?, num(m, "now"));
            Value::String(match ix.apply_deletion(&proof, at, before.as_ref(), &space, now)? {
                Applied::Kept => "kept",
                Applied::Removed => "removed",
            }.into())
        }
        other => return Err(bad(format!("cloud houseIndex action: unknown variant `{other}`"))),
    };
    Ok(with_events(ix, out))
}
