//! The server mirror's queue of contact blocks (card 4 4.60, 418b/2943):
//! `aregoland_contact_ban_pending`, moved into the core from
//! `src/app/lib/contact-bans.ts` (3882a).
//!
//! A block is mirrored to the server on the person's EUDI hash, so a new or
//! split-off profile of the same person cannot write either. A mirror that
//! failed is remembered — the newest wish per target (set or revoke) wins —
//! and tried again on the next start, when the device comes back online and
//! before each further block/unblock. A definite answer (2xx, or a 4xx
//! other than 408/429) ends the attempt; retrying a refused request would
//! only loop. Wishes older than 30 days are dropped, at most 200 are kept.
//!
//! What stays on the web: the signed request and the network, the retry
//! loop's timing (start, `online`), the guard on identity and own id.

use serde_json::{json, Value};

use super::js;
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

pub const MAX_PENDING: usize = 200;
pub const MAX_AGE_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;

#[derive(Debug, Clone)]
pub enum BansAction {
    /// `notePendingBan(target, op)`: the entry as JSON text.
    Note { target: String, kind: String },
    /// `settlePendingBan(entry)` — exactly this wish (JSON text).
    Settle { entry: String },
}

#[derive(Debug, Clone)]
pub enum BansQuery {
    /// `loadPendingBans()` (JSON text).
    Pending {},
    /// `isRetryable(status)` — `None` = no answer (network, no identity).
    Retryable { status: Option<f64> },
}

fn load(cx: &Context) -> Vec<Jv> {
    let raw = js::read(cx, &keys::AREGOLAND_CONTACT_BAN_PENDING).unwrap_or_else(|| "[]".into());
    let Some(Jv::Arr(items)) = js::parse_stored(&raw) else { return Vec::new() };
    let now = cx.clock.now() as f64;
    items
        .into_iter()
        .filter(|e| {
            e.truthy()
                && js::as_str(e.get("target")).is_some_and(|t| !t.is_empty())
                && (js::is_text(e.get("op"), "set") || js::is_text(e.get("op"), "revoke"))
                && matches!(e.get("at"), Some(Jv::Num(at)) if now - at < MAX_AGE_MS)
        })
        .collect()
}

fn save(cx: &Context, list: Vec<Jv>) {
    if list.is_empty() {
        js::drop(cx, &keys::AREGOLAND_CONTACT_BAN_PENDING);
        return;
    }
    let from = list.len().saturating_sub(MAX_PENDING);
    js::write(cx, &keys::AREGOLAND_CONTACT_BAN_PENDING, &Jv::Arr(list[from..].to_vec()).text());
}

pub fn act(cx: &Context, a: BansAction) -> Result<Value, CoreError> {
    match a {
        BansAction::Note { target, kind } => {
            let mut o = crate::js::JsObject::new();
            o.set("target", Jv::s(&target));
            o.set("op", Jv::s(&kind));
            o.set("at", Jv::Num(cx.clock.now() as f64));
            let entry = Jv::Obj(o);
            let mut list: Vec<Jv> = load(cx).into_iter().filter(|e| !js::is_text(e.get("target"), &target)).collect();
            list.push(entry.clone());
            save(cx, list);
            Ok(json!(entry.text()))
        }
        BansAction::Settle { entry } => {
            let entry = js::parse(&entry)?;
            let list = load(cx);
            let n = list.len();
            let rest: Vec<Jv> = list
                .into_iter()
                .filter(|e| !(js::same(e.get("target"), entry.get("target")) && js::same(e.get("op"), entry.get("op")) && js::same(e.get("at"), entry.get("at"))))
                .collect();
            if rest.len() != n {
                save(cx, rest);
            }
            Ok(Value::Null)
        }
    }
}

/// 2xx = done; 408/429/5xx/network = again later; any other 4xx = final.
pub fn retryable(status: Option<f64>) -> bool {
    match status {
        None => true,
        Some(s) => s == 408.0 || s == 429.0 || s >= 500.0,
    }
}

pub fn query(cx: &Context, q: BansQuery) -> Result<Value, CoreError> {
    Ok(match q {
        BansQuery::Pending {} => json!(Jv::Arr(load(cx)).text()),
        BansQuery::Retryable { status } => json!(retryable(status)),
    })
}
