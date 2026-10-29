//! Deletion notes (TS `src/app/lib/device-sync-tombstones.ts`, 370): per pot
//! and id the time it was deleted, so a snapshot of a sibling that still holds
//! the entry does not bring it back (257b). They travel in the snapshot; this
//! store is the device's own book of them.
//!
//! Stored under [`keys::AREGOLAND_SYNC_TOMBSTONES`] as the web app writes it:
//! `JSON.stringify({pot: {id: deletedAtMs}})`, members in JavaScript's order.
//! Notes expire after 180 days; the delivery pots (`delivery_order`,
//! `delivery_intro`, 3606) after 14 days and beyond the newest 1500.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::Value;

use super::clock::clamp_future_ms;
use super::json::{js_members, js_num, raw_members, JsObject};
use crate::doors::keys;
use crate::store::{Store, StoreError};

pub const RETENTION_MS: i64 = 180 * 24 * 60 * 60 * 1000;
const SHORT_MAX_AGE_MS: i64 = 14 * 24 * 60 * 60 * 1000;
const SHORT_MAX_COUNT: usize = 1500;

/// One pot's notes: id → deletion time (epoch ms).
pub type TombstoneSet = JsObject<f64>;
/// Several pots, as they travel in a snapshot: pot → set.
pub type TombstoneBundle = JsObject<TombstoneSet>;

fn short_lived(pot: &str) -> bool {
    matches!(pot, "delivery_order" | "delivery_intro")
}

/// `JSON.stringify(bundle)`.
pub fn bundle_json(b: &TombstoneBundle) -> String {
    b.to_json(|set| set.to_json(|at| js_num(*at)))
}

/// The stored text back into a bundle. Unreadable text = empty (as `parse`);
/// a pot that is not an object and a note that is not a number are left out
/// (the web app keeps them as they lie — only a foreign writer makes them).
pub fn parse_bundle(raw: &str) -> TombstoneBundle {
    let mut out = TombstoneBundle::new();
    for (pot, set_raw) in raw_members(raw).unwrap_or_default() {
        let Some(members) = raw_members(set_raw) else { continue };
        let mut set = TombstoneSet::new();
        for (id, at) in members {
            if let Ok(Value::Number(n)) = serde_json::from_str::<Value>(at) {
                set.set(&id, n.as_f64().unwrap_or(f64::NAN));
            }
        }
        out.set(&pot, set);
    }
    out
}

/// `gc`: sweeps expired notes, caps the delivery pots, drops empty pots.
fn gc(bundle: &mut TombstoneBundle, now: i64) -> bool {
    let mut changed = false;
    let pots: Vec<String> = bundle.keys().map(str::to_string).collect();
    for pot in pots {
        let set = bundle.get_mut(&pot).expect("listed");
        let short = short_lived(&pot);
        let cutoff = (now - if short { SHORT_MAX_AGE_MS } else { RETENTION_MS }) as f64;
        let before = set.len();
        set.retain(|_, at| !(*at < cutoff));
        changed |= set.len() != before;
        if short && set.len() > SHORT_MAX_COUNT {
            // `ids.sort((a, b) => set[a] - set[b])` — stable, the oldest go.
            let mut ids: Vec<(String, f64)> = set.iter().map(|(k, v)| (k.to_string(), *v)).collect();
            ids.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
            for (id, _) in ids.iter().take(ids.len() - SHORT_MAX_COUNT) {
                set.remove(id);
            }
            changed = true;
        }
        if set.is_empty() {
            bundle.remove(&pot);
            changed = true;
        }
    }
    changed
}

/// JavaScript's `Number(v)` for what a foreign note may carry.
fn js_number(v: &Value) -> f64 {
    match v {
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::Null => 0.0,
        Value::Bool(b) => f64::from(u8::from(*b)),
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else if t.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | '-' | '+' | 'e' | 'E')) {
                t.parse().unwrap_or(f64::NAN)
            } else {
                f64::NAN // hex/octal/binary forms and "Infinity" never come from a device
            }
        }
        _ => f64::NAN,
    }
}

/// The notes of this device.
pub struct Tombstones {
    store: Arc<dyn Store>,
    /// The notes as last parsed, with the stored text they came from (the
    /// web's 3644 view): every incoming record asks `is_resurrection`, and a
    /// parse of the whole store per record is what 3644 took away. A read
    /// parses only when the stored text changed (a compare).
    view: Mutex<Option<(Vec<u8>, TombstoneBundle)>>,
    /// How often the stored text was parsed — what 3644 is about, so a smoke
    /// can see it (the web counted its own `JSON.parse` calls before).
    parses: AtomicU64,
}

impl Tombstones {
    pub fn new(store: Arc<dyn Store>) -> Tombstones {
        Tombstones { store, view: Mutex::new(None), parses: AtomicU64::new(0) }
    }

    /// The notes as stored, lent to `f` without a copy.
    fn with_view<R>(&self, f: impl FnOnce(&TombstoneBundle) -> R) -> R {
        let raw = match self.store.get(&keys::AREGOLAND_SYNC_TOMBSTONES) {
            Ok(Some(b)) => b,
            _ => Vec::new(),
        };
        let mut view = self.view.lock().unwrap_or_else(|e| e.into_inner());
        if !view.as_ref().is_some_and(|(text, _)| *text == raw) {
            let bundle = if raw.is_empty() {
                TombstoneBundle::new()
            } else {
                self.parses.fetch_add(1, Ordering::Relaxed);
                parse_bundle(&String::from_utf8_lossy(&raw))
            };
            *view = Some((raw, bundle));
        }
        f(&view.as_ref().expect("set above").1)
    }

    /// How often the stored notes were parsed since this view was made.
    pub fn parses(&self) -> u64 {
        self.parses.load(Ordering::Relaxed)
    }

    /// The notes as stored, a copy to change.
    fn read(&self) -> TombstoneBundle {
        self.with_view(TombstoneBundle::clone)
    }

    fn write(&self, b: &TombstoneBundle) -> Result<(), StoreError> {
        let text = bundle_json(b);
        let done = self.store.put(&keys::AREGOLAND_SYNC_TOMBSTONES, text.as_bytes());
        // The written notes are the view from now on; the next read compares texts.
        *self.view.lock().unwrap_or_else(|e| e.into_inner()) = Some((text.into_bytes(), b.clone()));
        done
    }

    /// `markTombstone`: raise (never lower) the note; writes only when
    /// something changed or was swept.
    pub fn mark(&self, pot: &str, id: &str, deleted_at_ms: f64, now: i64) -> Result<(), StoreError> {
        if id.is_empty() || !deleted_at_ms.is_finite() {
            return Ok(());
        }
        let mut bundle = self.read();
        let set = bundle.entry(pot, TombstoneSet::new);
        let mut changed = false;
        if !set.get(id).is_some_and(|at| *at >= deleted_at_ms) {
            set.set(id, deleted_at_ms);
            changed = true;
        }
        if gc(&mut bundle, now) || changed {
            self.write(&bundle)?;
        }
        Ok(())
    }

    /// `tombstonedAt`: the deletion time, 0 without a note.
    /// `markTombstones` (4030): many notes of one pot, one write for all of
    /// them. An empty id or a note already as young is skipped; the pot is
    /// made only for a note that is set.
    pub fn mark_many(&self, pot: &str, ids: &[&str], deleted_at_ms: f64, now: i64) -> Result<(), StoreError> {
        if !deleted_at_ms.is_finite() {
            return Ok(());
        }
        let mut bundle = self.read();
        let mut changed = false;
        for id in ids {
            if id.is_empty() || bundle.get(pot).and_then(|s| s.get(id)).is_some_and(|at| *at >= deleted_at_ms) {
                continue;
            }
            bundle.entry(pot, TombstoneSet::new).set(id, deleted_at_ms);
            changed = true;
        }
        if gc(&mut bundle, now) || changed {
            self.write(&bundle)?;
        }
        Ok(())
    }

    pub fn tombstoned_at(&self, pot: &str, id: &str) -> f64 {
        self.with_view(|all| all.get(pot).and_then(|s| s.get(id).copied()).unwrap_or(0.0))
    }

    /// `isResurrection`: a note not older than the entry hides it (a tie
    /// goes to the deletion).
    pub fn is_resurrection(&self, pot: &str, id: &str, record_ts_ms: f64) -> bool {
        let at = self.tombstoned_at(pot, id);
        at > 0.0 && at >= record_ts_ms
    }

    /// `clearTombstone`: a provably newer entry overtook the note.
    pub fn clear(&self, pot: &str, id: &str) -> Result<(), StoreError> {
        let mut bundle = self.read();
        let Some(set) = bundle.get_mut(pot) else { return Ok(()) };
        if set.remove(id).is_none() {
            return Ok(());
        }
        if set.is_empty() {
            bundle.remove(pot);
        }
        self.write(&bundle)
    }

    /// `exportTombstones`: the notes of the named pots, empty pots left out.
    pub fn export(&self, pots: &[&str]) -> TombstoneBundle {
        self.with_view(|all| {
            let mut out = TombstoneBundle::new();
            for pot in pots {
                if let Some(set) = all.get(pot).filter(|s| !s.is_empty()) {
                    out.set(pot, set.clone());
                }
            }
            out
        })
    }

    /// `mergeTombstones`: a sibling's notes (raised to the later time, a
    /// future time clamped to `now`, 710e). `allowed` limits the pots (944a);
    /// returns, per pot, the notes that are new or raised.
    pub fn merge(&self, incoming: &str, allowed: Option<&[&str]>, now: i64) -> Result<TombstoneBundle, StoreError> {
        let mut effective = TombstoneBundle::new();
        // `typeof incoming !== "object"` → nothing.
        let Some(pots) = js_members(incoming) else { return Ok(effective) };
        let mut bundle = self.read();
        for (pot, set_raw) in pots.iter() {
            let set_raw = *set_raw;
            if allowed.is_some_and(|a| !a.contains(&pot)) {
                continue;
            }
            // `Object.entries` of an array gives its indices — an array is an object here too.
            let entries: Vec<(String, Value)> = match serde_json::from_str::<Value>(set_raw) {
                Ok(Value::Object(_)) => js_members(set_raw)
                    .unwrap_or_default()
                    .iter()
                    .map(|(k, v)| (k.to_string(), serde_json::from_str(v).unwrap_or(Value::Null)))
                    .collect(),
                Ok(Value::Array(a)) => a.into_iter().enumerate().map(|(i, v)| (i.to_string(), v)).collect(),
                _ => continue,
            };
            let local = bundle.entry(pot, TombstoneSet::new);
            for (id, at_raw) in entries {
                let raw = js_number(&at_raw);
                if !raw.is_finite() {
                    continue;
                }
                let at = clamp_future_ms(raw, now);
                if !local.get(&id).is_some_and(|l| *l >= at) {
                    local.set(&id, at);
                    effective.entry(pot, TombstoneSet::new).set(&id, at);
                }
            }
        }
        if gc(&mut bundle, now) || !effective.is_empty() {
            self.write(&bundle)?;
        }
        Ok(effective)
    }
}
