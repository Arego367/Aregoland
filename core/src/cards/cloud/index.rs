//! The user cloud's metadata index (card 10 „Cloud index local"; TS
//! `src/app/lib/cloud-index-sync.ts`, 524a/A1–A6).
//!
//! File and folder names, sizes, versions, tags, replica bookkeeping, the
//! settings and the provider account references live on the device only
//! (Aras 521: the server stores nothing of them) and are reconciled device to
//! device by the sync engine — one pot per record kind:
//!
//! ```text
//! folder             aregoland_cloud_index_folders     cloudidx_folder
//! file               aregoland_cloud_index_files       cloudidx_file
//! fileVersion        aregoland_cloud_index_versions    cloudidx_version
//! fileTag            aregoland_cloud_index_tags        cloudidx_tag
//! replica            aregoland_cloud_index_replicas    cloudidx_replica
//! settings           aregoland_cloud_index_settings    cloudidx_settings   (one record, id "default")
//! providerAccountRef aregoland_cloud_index_providers   cloudidx_provider
//! ```
//!
//! Each pot is `JSON.stringify(list)` of its records; every record carries
//! `id` (its key) and `updatedAt` (ISO, the real time of the change).
//! Conflicts resolve last-write-wins per record on `updatedAt`; a missing or
//! unreadable stamp counts as the epoch and loses to any stamp. Deletions
//! leave a note in the sync engine's book (`transport::sync::tombstones`),
//! so a sibling's older snapshot does not bring a record back.
//!
//! The records cross as their JSON text and are written back with every
//! member in the caller's order (the stored bytes are the web app's). The
//! web code's coercions are kept: a stored text that is no JSON reads as an
//! empty pot; a stored value that is no list, or a `null` entry, throws the
//! `TypeError` the list methods threw.

use std::sync::Arc;

use crate::doors::{keys, LocalKey};
use crate::jsv::jv::{lossy, type_error, Jv};
use crate::transport::sync::json::{iso, js_num, parse_iso};
use crate::transport::sync::tombstones::Tombstones;
use crate::viewmodel::{Context, CoreError};

/// One record kind: its pot key, its deletion-note pot and its UI event.
pub struct Meta {
    pub key: LocalKey,
    pub pot: &'static str,
    pub notify: &'static str,
    /// Kinds whose ids are minted once (a random UUID) and never legitimately
    /// used again after a removal. For them ANY deletion note is final: an
    /// edit made on a device that was offline when the record was purged
    /// carries a newer stamp than the note and would otherwise bring the
    /// record back on every device — pointing at bytes that are already gone.
    /// Tags (`fileId:tag`) and provider slots (`folderId:pos`) are made again
    /// under the same id and keep plain last-write-wins.
    pub removal_is_final: bool,
}

fn m(key: LocalKey, pot: &'static str, notify: &'static str, removal_is_final: bool) -> Meta {
    Meta { key, pot, notify, removal_is_final }
}

/// The table of the kinds; an unknown kind throws as `STORE[kind].key` did.
pub fn meta(kind: &str, reading: &str) -> Result<Meta, CoreError> {
    Ok(match kind {
        "folder" => m(keys::AREGOLAND_CLOUD_INDEX_FOLDERS, "cloudidx_folder", "aregoland-cloud-index-folders-changed", true),
        "file" => m(keys::AREGOLAND_CLOUD_INDEX_FILES, "cloudidx_file", "aregoland-cloud-index-files-changed", true),
        "fileVersion" => m(keys::AREGOLAND_CLOUD_INDEX_VERSIONS, "cloudidx_version", "aregoland-cloud-index-versions-changed", true),
        "fileTag" => m(keys::AREGOLAND_CLOUD_INDEX_TAGS, "cloudidx_tag", "aregoland-cloud-index-tags-changed", false),
        "replica" => m(keys::AREGOLAND_CLOUD_INDEX_REPLICAS, "cloudidx_replica", "aregoland-cloud-index-replicas-changed", false),
        "settings" => m(keys::AREGOLAND_CLOUD_INDEX_SETTINGS, "cloudidx_settings", "aregoland-cloud-index-settings-changed", false),
        "providerAccountRef" => m(keys::AREGOLAND_CLOUD_INDEX_PROVIDERS, "cloudidx_provider", "aregoland-cloud-index-providers-changed", false),
        _ => return Err(type_error(&format!("Cannot read properties of undefined (reading '{reading}')"))),
    })
}

/// `String(v)` — what a value becomes as a property key (`set[id]`) or as
/// the input of `Date.parse`. `None` is `undefined`.
pub fn js_string(v: Option<&Jv>) -> String {
    match v {
        None => "undefined".into(),
        Some(Jv::Null) => "null".into(),
        Some(Jv::Bool(b)) => b.to_string(),
        Some(Jv::Num(n)) => js_num(*n),
        Some(Jv::Str(s)) => lossy(s),
        Some(Jv::Arr(a)) => a.iter().map(|e| if matches!(e, Jv::Null) { String::new() } else { js_string(Some(e)) }).collect::<Vec<_>>().join(","),
        Some(Jv::Obj(_)) => "[object Object]".into(),
    }
}

/// `a === b` where either side may be `undefined` (a missing member).
pub(crate) fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => a.strict_eq(b),
        _ => false,
    }
}

/// `ts(updatedAt)`: `updatedAt ? Date.parse(updatedAt) || 0 : 0`. The stamp
/// is read in the forms the app writes (`toISOString`, a zone offset, a date
/// alone); any other text counts as the epoch, as an unreadable one did.
pub fn ts(updated_at: Option<&Jv>) -> f64 {
    match updated_at {
        Some(v) if v.truthy() => parse_iso(&js_string(Some(v))).map(|ms| ms as f64).unwrap_or(0.0),
        _ => 0.0,
    }
}

/// `r.id` as the list callbacks read it: `null.id` throws, a primitive has none.
fn id_of(r: &Jv) -> Result<Option<&Jv>, CoreError> {
    r.prop("id")
}

/// The pots of the index on one store.
pub struct Pots<'a> {
    cx: &'a Context,
    notes: Arc<Tombstones>,
    pub events: Vec<&'static str>,
    /// The device refused a write: the record is not here, and not because a newer one is.
    pub refused: bool,
}

impl<'a> Pots<'a> {
    pub fn new(cx: &'a Context) -> Pots<'a> {
        Pots { cx, notes: cx.notes.clone(), events: Vec::new(), refused: false }
    }

    /// `safeRead`: the stored value; nothing stored, an empty text or no JSON
    /// = an empty list. The text is read with a refused write's shelf
    /// (`readLocal`).
    fn read(&self, key: &LocalKey) -> Jv {
        match self.cx.store.get(key).ok().flatten() {
            Some(b) if !b.is_empty() => Jv::parse(&String::from_utf8_lossy(&b)).unwrap_or(Jv::Arr(Vec::new())),
            _ => Jv::Arr(Vec::new()),
        }
    }

    /// The stored text as it is when it parses, `[]` otherwise — the adapter
    /// parses it into the same value `safeRead` gave.
    pub fn records_text(&self, kind: &str) -> Result<String, CoreError> {
        let meta = meta(kind, "key")?;
        if let Some(b) = self.cx.store.get(&meta.key).ok().flatten() {
            let text = String::from_utf8_lossy(&b);
            if !text.is_empty() && Jv::parse(&text).is_some() {
                return Ok(text.into_owned());
            }
        }
        Ok("[]".into())
    }

    /// `readRecords(kind)` as a list a caller walks with `method` (a stored
    /// value that is no list throws as `<value>.<method>` did).
    pub fn records(&self, kind: &str, method: &str) -> Result<Vec<Jv>, CoreError> {
        let meta = meta(kind, "key")?;
        list(self.read(&meta.key), method)
    }

    /// `readRecord`: `readRecords(kind).find(r => r.id === id)`.
    pub fn record(&self, kind: &str, id: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
        let meta = meta(kind, "key")?;
        let all = list(self.read(&meta.key), "find")?;
        for r in all {
            if same(id_of(&r)?, id) {
                return Ok(Some(r));
            }
        }
        Ok(None)
    }

    /// `safeWrite`: `false` means the stored state is NOT what was written
    /// (F6/1409g).
    fn write(&self, key: &LocalKey, list: Vec<Jv>) -> bool {
        self.cx.store.put(key, Jv::Arr(list).text().as_bytes()).is_ok()
    }

    /// `internalSaveRecord` (last-write-wins, no broadcast): true when the
    /// store changed.
    pub fn save(&mut self, kind: &str, record: &Jv) -> Result<bool, CoreError> {
        let meta = meta(kind, "pot")?;
        let id = record.prop("id")?;
        let key = js_string(id);
        if self.notes.is_resurrection(meta.pot, &key, ts(record.prop("updatedAt")?)) {
            return Ok(false);
        }
        if meta.removal_is_final && self.notes.tombstoned_at(meta.pot, &key) > 0.0 {
            return Ok(false);
        }
        let mut all = list(self.read(&meta.key), "findIndex")?;
        let mut at = None;
        for (i, r) in all.iter().enumerate() {
            if same(id_of(r)?, id) {
                at = Some(i);
                break;
            }
        }
        match at {
            Some(i) => {
                if ts(all[i].prop("updatedAt")?) >= ts(record.prop("updatedAt")?) {
                    return Ok(false);
                }
                all[i] = record.clone();
            }
            None => all.push(record.clone()),
        }
        // Store first, then clear the deletion note and report "applied" (F6,
        // the same rule as 1409g in the world's store): otherwise this device
        // books a state it does not hold.
        if !self.write(&meta.key, all) {
            self.refused = true;
            return Ok(false);
        }
        // The note's write may fail on a full store; the sync engine's change
        // history carries the change as well (1445), as on the web.
        let _ = self.notes.clear(meta.pot, &key);
        self.events.push(meta.notify);
        Ok(true)
    }

    /// `internalRemoveRecord`: true when the record was there and is gone.
    pub fn remove(&mut self, kind: &str, id: Option<&Jv>) -> Result<bool, CoreError> {
        let meta = meta(kind, "key")?;
        let all = list(self.read(&meta.key), "filter")?;
        let before = all.len();
        let mut kept = Vec::with_capacity(before);
        for r in all {
            if !same(id_of(&r)?, id) {
                kept.push(r);
            }
        }
        if kept.len() == before {
            return Ok(false);
        }
        // The record is still there when the write was refused — say so.
        if !self.write(&meta.key, kept) {
            self.refused = true;
            return Ok(false);
        }
        self.events.push(meta.notify);
        Ok(true)
    }

    /// `saveAndBroadcastRecord`'s half in the core: a record without a stamp
    /// gets `updatedAt = now` (`stampUpdatedAt`), then it is saved. Answers
    /// (applied, the stamp it got or `None` when it had one). The adapter
    /// hands the stamped record to the sync engine.
    pub fn save_stamped(&mut self, kind: &str, record: &Jv, keys: Option<&[String]>) -> Result<(bool, Option<String>), CoreError> {
        if record.prop("updatedAt")?.is_some_and(Jv::truthy) {
            return Ok((self.save(kind, record)?, None));
        }
        let now = self.now_iso();
        let stamped = stamp(record, keys, &now);
        Ok((self.save(kind, &stamped)?, Some(now)))
    }

    /// `new Date().toISOString()`.
    pub fn now_iso(&self) -> String {
        iso(self.cx.clock.now())
    }
}

/// The stored value as a list; anything else throws as `<list>.<method>` did.
pub(crate) fn list(v: Jv, method: &str) -> Result<Vec<Jv>, CoreError> {
    match v {
        Jv::Arr(a) => Ok(a),
        Jv::Null => Err(type_error(&format!("Cannot read properties of null (reading '{method}')"))),
        _ => Err(type_error(&format!("all.{method} is not a function"))),
    }
}

/// `{ ...obj, updatedAt: now }`. `keys` are the caller's `Object.keys(obj)`:
/// a member that is there with the value `undefined` (absent from the JSON
/// text) keeps the slot `updatedAt` takes; other such members vanish as in
/// `JSON.stringify`.
pub fn stamp(record: &Jv, keys: Option<&[String]>, now: &str) -> Jv {
    let mut out = Jv::obj();
    let own = record.spread();
    match keys {
        Some(keys) if record.is_obj() => {
            for k in keys {
                if k == "updatedAt" {
                    out.set(k, Jv::s(now));
                } else if let Some(v) = own.get(k) {
                    out.set(k, v.clone());
                }
            }
            for (k, v) in own.iter() {
                if !out.contains(k) && k != "updatedAt" {
                    out.set(k, v.clone());
                }
            }
        }
        _ => {
            for (k, v) in own.iter() {
                out.set(k, v.clone());
            }
        }
    }
    out.set("updatedAt", Jv::s(now));
    Jv::Obj(out)
}
