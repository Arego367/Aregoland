//! The sender's outbox (TS `src/app/lib/device-sync-outbox.ts`, 483g): every
//! lasting change waits here until a sibling's sealed receipt clears it. The
//! server buffers nothing, so the sender must.
//!
//! Stored under [`keys::AREGOLAND_DEVICE_SYNC_OUTBOX`] as the web app writes
//! it — `JSON.stringify(items.slice(-200))`, one record
//! `{"id","key","event","queuedAt"}` per entry, the key dropped when empty.
//! A record read from the store keeps its text, so a later write gives the
//! same bytes back (the event inside is the host's JSON and is never
//! re-encoded).

use std::sync::Arc;

use serde_json::Value;

use super::json::{js_num, js_str, raw_elements, raw_members};
use crate::doors::keys;
use crate::store::{Store, StoreError};

/// FIFO cap: changes are deduplicated per entity, so 200 holds even a long
/// offline stretch.
pub const CAP: usize = 200;

#[derive(Debug, Clone, PartialEq)]
pub struct OutboxItem {
    /// The stable order id = the ack id on the wire (`ob`).
    pub id: String,
    /// Dedupe key (kind + entity id): a newer state replaces the older entry.
    pub key: String,
    /// The event, as JSON text.
    pub event: String,
    pub queued_at: f64,
    /// The record as stored.
    raw: String,
}

impl OutboxItem {
    pub fn new(id: &str, key: String, event: &str, queued_at: f64) -> OutboxItem {
        let raw = format!("{{\"id\":{},\"key\":{},\"event\":{},\"queuedAt\":{}}}", js_str(id), js_str(&key), event, js_num(queued_at));
        OutboxItem { id: id.to_string(), key, event: event.to_string(), queued_at, raw }
    }

    /// The record as it lies in the store.
    pub fn record(&self) -> &str {
        &self.raw
    }
}

/// JavaScript's `String(v)` for the values an id field can hold.
fn js_string(v: Option<&Value>) -> String {
    match v {
        None => "undefined".to_string(),
        Some(Value::Null) => "null".to_string(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => n.as_f64().map(js_num).unwrap_or_default(),
        Some(Value::Array(_)) => "[array]".to_string(), // never an id; JS would join the elements
        Some(Value::Object(_)) => "[object Object]".to_string(),
    }
}

/// `isTransient`: events that never wait — answers and requests of the sync
/// itself (asked anew at every meeting), live coordination, a `vol` change
/// (bytes too big for the store), and `call_handled` (2943: replayed hours
/// later it ended a new call).
pub fn is_transient(event: &Value) -> bool {
    let t = event.get("type").and_then(Value::as_str).unwrap_or("");
    matches!(
        t,
        "sync_state"
            | "sync_state_request"
            | "backup_manifest_request"
            | "backup_manifest"
            | "restore_offer_request"
            | "restore_offer"
            | "call_handled"
    ) || (t == "sync_change" && event.get("vol") == Some(&Value::Bool(true)))
}

/// `outboxKey`: same pot + id replaces; other kinds by `fileId ?? callerDeviceId ?? ""`.
pub fn outbox_key(event: &Value) -> String {
    let t = js_string(event.get("type"));
    if t == "sync_change" {
        return format!("sync_change:{}:{}", js_string(event.get("pot")), js_string(event.get("id")));
    }
    let id = match event.get("fileId") {
        Some(v) if !v.is_null() => js_string(Some(v)),
        _ => match event.get("callerDeviceId") {
            Some(v) if !v.is_null() => js_string(Some(v)),
            _ => String::new(),
        },
    };
    format!("{t}:{id}")
}

/// Truthy as JavaScript's `!!v`.
fn truthy(raw: &str) -> bool {
    !matches!(raw, "null" | "false" | "0" | "\"\"" | "-0") && raw != "0.0"
}

/// The outbox of this device: the store's list, and what the store refused
/// stays readable in memory for the session (the web's „Nachhol-Brett").
pub struct Outbox {
    store: Arc<dyn Store>,
    items: Vec<OutboxItem>,
}

impl Outbox {
    /// `loadDeviceSyncOutbox`: entries with a string `id`, string `key` and a
    /// truthy `event`; unreadable = empty.
    pub fn load(store: Arc<dyn Store>) -> Result<Outbox, StoreError> {
        let raw = store.get(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX)?.map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
        Ok(Outbox { store, items: parse(&raw) })
    }

    pub fn items(&self) -> &[OutboxItem] {
        &self.items
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    /// `enqueueDeviceSyncOutbox`: `None` for a transient event, else the id —
    /// also when the store refused the write (1445: the live chance and the
    /// wake-up stay; the refusal is the caller's to show).
    pub fn enqueue(&mut self, event_json: &str, id: &str, queued_at: f64) -> (Option<String>, Result<(), StoreError>) {
        let Ok(event) = serde_json::from_str::<Value>(event_json) else { return (None, Ok(())) };
        if is_transient(&event) {
            return (None, Ok(()));
        }
        let key = outbox_key(&event);
        self.items.retain(|i| i.key != key);
        self.items.push(OutboxItem::new(id, key, event_json, queued_at));
        (Some(id.to_string()), self.save())
    }

    /// `removeDeviceSyncOutbox`: writes only when something went.
    pub fn remove(&mut self, id: &str) -> Result<bool, StoreError> {
        let before = self.items.len();
        self.items.retain(|i| i.id != id);
        if self.items.len() == before {
            return Ok(false);
        }
        self.save().map(|_| true)
    }

    fn save(&mut self) -> Result<(), StoreError> {
        if self.items.len() > CAP {
            self.items.drain(..self.items.len() - CAP);
        }
        if self.items.is_empty() {
            return self.store.remove(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX);
        }
        self.store.put(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX, stored_text(&self.items).as_bytes())
    }
}

/// The list as stored.
pub fn stored_text(items: &[OutboxItem]) -> String {
    let mut out = String::from("[");
    for (i, it) in items.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&it.raw);
    }
    out.push(']');
    out
}

/// The stored text back into entries (the `loadDeviceSyncOutbox` filter).
pub fn parse(raw: &str) -> Vec<OutboxItem> {
    let Some(elements) = raw_elements(raw) else { return Vec::new() };
    let mut out = Vec::new();
    for el in elements {
        let Some(members) = raw_members(el) else { continue };
        let field = |k: &str| members.iter().find(|(n, _)| n == k).map(|(_, v)| *v);
        let (Some(id), Some(key)) = (field("id").and_then(|v| serde_json::from_str::<String>(v).ok()), field("key").and_then(|v| serde_json::from_str::<String>(v).ok())) else {
            continue;
        };
        let Some(event) = field("event").filter(|e| truthy(e)) else { continue };
        let queued_at = field("queuedAt").and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0);
        // JSON.stringify(JSON.parse(x)) gives x back for text it wrote, so the
        // record is kept as it came — duplicate member names aside, which the
        // web app never writes.
        out.push(OutboxItem { id, key, event: event.to_string(), queued_at, raw: el.to_string() });
    }
    out
}
