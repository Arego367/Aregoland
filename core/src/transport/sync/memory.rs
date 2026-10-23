//! What the engine remembers across a restart, each under its declared key,
//! each in the web app's stored form (TS `src/app/lib/device-sync.ts`):
//!
//! * [`SeenMemory`] — `aregoland_device_sync_seen` (2943 J MED 3): the opened
//!   envelope ids (replay guard), rows `[id, ob, sealed, at]`, `ob` `"="` for
//!   „same as id" and `""` for none, at most 2000, the oldest first out.
//! * [`SealedPeers`] — `aregoland_device_sync_sealed_peers`: siblings known to
//!   send sealed receipts; their clear receipts no longer count (downgrade
//!   guard), at most 64.
//! * [`BrokenMap`] — `aregoland_device_sync_broken` (662p): siblings whose
//!   envelopes this device repeatedly cannot open, `{id: {since, lastAt}}`.
//! * known devices — `aregoland_device_sync_known_devices`: the account's
//!   other devices from the registry, a JSON array of ids.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use serde_json::Value;

use super::json::{js_num, js_str, raw_members, JsObject};
use crate::doors::keys;
use crate::store::{Store, StoreError};

pub const SEEN_PERSIST_LIMIT: usize = 2000;
pub const SEEN_PERSIST_DELAY_MS: i64 = 1_500;
pub const SEALED_PEERS_LIMIT: usize = 64;

fn read_text(store: &dyn Store, key: &crate::doors::LocalKey) -> Option<String> {
    store.get(key).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned())
}

/// One opened envelope: the `ob` it was bound to, the receipt form, when.
#[derive(Debug, Clone, PartialEq)]
pub struct SeenEntry {
    pub ob: Option<String>,
    pub sealed: bool,
    pub at: f64,
}

/// An insertion-ordered map id → entry (JavaScript's `Map`).
#[derive(Default)]
pub struct SeenMemory {
    by_id: HashMap<String, (u64, SeenEntry)>,
    order: BTreeMap<u64, String>,
    next: u64,
}

impl SeenMemory {
    /// `loadSeenMemory`: unreadable = empty; trimmed to the limit, oldest out.
    pub fn parse(raw: Option<&str>) -> SeenMemory {
        let mut m = SeenMemory::default();
        if let Some(Value::Array(rows)) = raw.and_then(|r| serde_json::from_str::<Value>(r).ok()) {
            for r in rows {
                let Some(row) = r.as_array() else { continue };
                let (Some(id), Some(ob)) = (row.first().and_then(Value::as_str), row.get(1).and_then(Value::as_str)) else { continue };
                let ob = match ob {
                    "=" => Some(id.to_string()),
                    "" => None,
                    o => Some(o.to_string()),
                };
                let sealed = row.get(2).and_then(Value::as_f64) == Some(1.0);
                let at = row.get(3).and_then(Value::as_f64).unwrap_or(0.0);
                // `Map.set` on an existing id keeps its place.
                m.set_keep_place(id, SeenEntry { ob, sealed, at });
            }
        }
        m.trim();
        m
    }

    pub fn load(store: &dyn Store) -> SeenMemory {
        SeenMemory::parse(read_text(store, &keys::AREGOLAND_DEVICE_SYNC_SEEN).as_deref())
    }

    fn set_keep_place(&mut self, id: &str, e: SeenEntry) {
        if let Some(slot) = self.by_id.get_mut(id) {
            slot.1 = e;
            return;
        }
        self.by_id.insert(id.to_string(), (self.next, e));
        self.order.insert(self.next, id.to_string());
        self.next += 1;
    }

    fn trim(&mut self) {
        while self.by_id.len() > SEEN_PERSIST_LIMIT {
            let Some((_, oldest)) = self.order.pop_first() else { break };
            self.by_id.remove(&oldest);
        }
    }

    pub fn get(&self, id: &str) -> Option<&SeenEntry> {
        self.by_id.get(id).map(|(_, e)| e)
    }

    pub fn len(&self) -> usize {
        self.by_id.len()
    }

    pub fn is_empty(&self) -> bool {
        self.by_id.is_empty()
    }

    /// `rememberSeen`: re-insert = newest.
    pub fn remember(&mut self, id: &str, ob: Option<&str>, sealed: bool, at: f64) {
        if let Some((seq, _)) = self.by_id.remove(id) {
            self.order.remove(&seq);
        }
        self.set_keep_place(id, SeenEntry { ob: ob.map(str::to_string), sealed, at });
        self.trim();
    }

    /// `saveSeenMemory`'s text.
    pub fn stored_text(&self) -> String {
        let mut out = String::from("[");
        for (i, id) in self.order.values().enumerate() {
            let e = &self.by_id[id].1;
            let ob = match &e.ob {
                None => String::new(),
                Some(o) if o == id => "=".to_string(),
                Some(o) => o.clone(),
            };
            if i > 0 {
                out.push(',');
            }
            out.push_str(&format!("[{},{},{},{}]", js_str(id), js_str(&ob), u8::from(e.sealed), js_num(e.at)));
        }
        out.push(']');
        out
    }

    pub fn save(&self, store: &dyn Store) -> Result<(), StoreError> {
        store.put(&keys::AREGOLAND_DEVICE_SYNC_SEEN, self.stored_text().as_bytes())
    }
}

/// An insertion-ordered set of sibling ids (JavaScript's `Set`).
#[derive(Default, Debug, Clone, PartialEq)]
pub struct SealedPeers {
    ids: Vec<String>,
}

impl SealedPeers {
    /// `loadSealedPeers`: the strings of a stored array, unreadable = empty.
    pub fn parse(raw: Option<&str>) -> SealedPeers {
        let mut s = SealedPeers::default();
        if let Some(Value::Array(a)) = raw.and_then(|r| serde_json::from_str::<Value>(r).ok()) {
            for v in a {
                if let Some(id) = v.as_str() {
                    if !s.ids.iter().any(|x| x == id) {
                        s.ids.push(id.to_string());
                    }
                }
            }
        }
        s
    }

    pub fn load(store: &dyn Store) -> SealedPeers {
        SealedPeers::parse(read_text(store, &keys::AREGOLAND_DEVICE_SYNC_SEALED_PEERS).as_deref())
    }

    pub fn has(&self, id: &str) -> bool {
        self.ids.iter().any(|x| x == id)
    }

    /// `noteSealedPeer`: added once, bounded (oldest out), written at once.
    pub fn note(&mut self, id: &str, store: &dyn Store) -> Result<(), StoreError> {
        if self.has(id) {
            return Ok(());
        }
        self.ids.push(id.to_string());
        while self.ids.len() > SEALED_PEERS_LIMIT {
            self.ids.remove(0);
        }
        store.put(&keys::AREGOLAND_DEVICE_SYNC_SEALED_PEERS, string_array(&self.ids).as_bytes())
    }

    pub fn ids(&self) -> &[String] {
        &self.ids
    }
}

/// `JSON.stringify` of a string array.
pub fn string_array(ids: &[String]) -> String {
    format!("[{}]", ids.iter().map(|s| js_str(s)).collect::<Vec<_>>().join(","))
}

/// A proven sync failure with one sibling (662p), ISO times.
#[derive(Debug, Clone, PartialEq)]
pub struct Broken {
    pub since: String,
    pub last_at: String,
}

pub type BrokenMap = JsObject<Broken>;

/// `loadSyncBrokenMap`: entries with string `since` and `lastAt` only.
pub fn parse_broken(raw: Option<&str>) -> BrokenMap {
    let mut out = BrokenMap::new();
    let Some(raw) = raw else { return out };
    for (id, v) in raw_members(raw).unwrap_or_default() {
        if let Ok(Value::Object(e)) = serde_json::from_str::<Value>(v) {
            if let (Some(since), Some(last)) = (e.get("since").and_then(Value::as_str), e.get("lastAt").and_then(Value::as_str)) {
                out.set(&id, Broken { since: since.to_string(), last_at: last.to_string() });
            }
        }
    }
    out
}

pub fn load_broken(store: &dyn Store) -> BrokenMap {
    parse_broken(read_text(store, &keys::AREGOLAND_DEVICE_SYNC_BROKEN).as_deref())
}

pub fn broken_text(map: &BrokenMap) -> String {
    map.to_json(|b| format!("{{\"since\":{},\"lastAt\":{}}}", js_str(&b.since), js_str(&b.last_at)))
}

/// `saveSyncBrokenMap`: empty = the key goes.
pub fn save_broken(store: &dyn Store, map: &BrokenMap) -> Result<(), StoreError> {
    if map.is_empty() {
        store.remove(&keys::AREGOLAND_DEVICE_SYNC_BROKEN)
    } else {
        store.put(&keys::AREGOLAND_DEVICE_SYNC_BROKEN, broken_text(map).as_bytes())
    }
}

/// `loadKnownDevices`: the stored array's strings (a `Set`: first place wins).
pub fn load_known(store: &Arc<dyn Store>) -> Vec<String> {
    SealedPeers::parse(read_text(store.as_ref(), &keys::AREGOLAND_DEVICE_SYNC_KNOWN_DEVICES).as_deref()).ids
}
