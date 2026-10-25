//! The Nest send gate of card 0 (part `nestGate`, start module; 3835m, CEO
//! 3835g; card 10 10.29). A person who chose „Nur dieses Gerät" (`only-this`)
//! for one of the two metadata areas — Menschen (contacts, blocks, chats,
//! removed people) or Alltag (the calendar) — keeps that area's changes on
//! this device: the sync engine asks this gate before a change or a pot's
//! state leaves (TS `nest-placement-sync.ts`: `setNestEmitGate`,
//! `setPotEmitFilter`).
//!
//! **Why the start module.** The gate answers from the first second after a
//! start, before the cards module stands; waiting for it would let the first
//! changes leave unfiltered. The rest of the placements and the distribution
//! live in card 10 (`cards/cloud/nest_placements.rs`, cards module), which
//! reads a placement through [`placement_for`] here — one place for the rule.
//!
//! **Fail closed (CEO 3835g).** A stored placement map that cannot be read —
//! not JSON, not a JSON object, or this device's own entry or its
//! `placements` not an object — holds the two metadata areas back rather than
//! let them pass; the web read such a map as „nothing chosen" and sent.

use serde::Deserialize;
use serde_json::Value;

use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

/// The choice that holds when an area has none: `all`.
pub const DEFAULT_PLACEMENT: &str = "all";

/// `nestGateAreaForPot`: the metadata area a pot belongs to, if any. The byte
/// areas (photos, videos, documents) are kept by the Nest's byte transport.
pub fn area_for_pot(pot: &str) -> Option<&'static str> {
    match pot {
        "contact" | "blocked" | "chat_message" | "person_removed" => Some("people"),
        p if p.starts_with("cal_") => Some("day"),
        _ => None,
    }
}

/// `placementFor`: `map[device]?.placements?.[area] ?? "all"`, the value as
/// it stands (a stored choice the app does not know is returned as is).
pub fn placement_for(map: &Jv, device: &str, area: &str) -> Jv {
    match map.get(device).and_then(|e| e.get("placements")).and_then(|p| p.get(area)) {
        None | Some(Jv::Null) => Jv::s(DEFAULT_PLACEMENT),
        Some(v) => v.clone(),
    }
}

/// The stored map as the gate reads it: `None` when it cannot be read.
fn readable_map(cx: &Context, own: Option<&str>) -> Option<Jv> {
    let raw = match cx.store.get(&keys::AREGOLAND_NEST_PLACEMENTS) {
        Ok(None) => return Some(Jv::Obj(Jv::obj())),
        Ok(Some(raw)) => raw,
        Err(_) => return None,
    };
    let map = Jv::parse(std::str::from_utf8(&raw).ok()?)?;
    if !map.is_obj() {
        return None;
    }
    if let Some(entry) = own.and_then(|o| map.get(o)) {
        if !entry.is_obj() || entry.get("placements").is_some_and(|p| !p.is_obj()) {
            return None;
        }
    }
    Some(map)
}

/// `nestPotSuppressed`: does a change of this pot stay on the device?
pub fn suppressed(cx: &Context, own: Option<&str>, pot: &str) -> bool {
    let Some(area) = area_for_pot(pot) else { return false };
    let Some(map) = readable_map(cx, own) else { return true };
    let Some(own) = own.filter(|o| !o.is_empty()) else { return false };
    placement_for(&map, own, area).is_str("only-this")
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "q", rename_all = "camelCase", deny_unknown_fields)]
pub enum NestGateQuery {
    /// `nestPotSuppressed`: the engine's pot filter (states and deltas).
    Suppressed { pot: String, #[serde(rename = "self")] own: Option<String> },
    /// `nestShouldSuppressEmit`: the transport's gate for single changes.
    SuppressEmit { #[serde(rename = "type")] kind: String, pot: String, #[serde(rename = "self")] own: Option<String> },
}

#[derive(Debug, Default)]
pub struct NestGate;

impl NestGate {
    pub fn query(&self, cx: &Context, q: NestGateQuery) -> Result<Value, CoreError> {
        Ok(Value::Bool(match q {
            NestGateQuery::Suppressed { pot, own } => suppressed(cx, own.as_deref(), &pot),
            NestGateQuery::SuppressEmit { kind, pot, own } => kind == "sync_change" && suppressed(cx, own.as_deref(), &pot),
        }))
    }
}
