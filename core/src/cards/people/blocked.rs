//! The block list `aregoland_blocked` and its labels
//! `aregoland_blocked_labels` (card 4 4.12, 4.60), moved into the core from
//! `src/app/auth/contacts.ts` (3882a).
//!
//! A block is a device id in the list; its label is what the person showed
//! where they were blocked (name, AL-ID) — a blocked stranger is in no other
//! store, so without it the blocked list could only say „Unbekannt". Display
//! only, never a key; the label is the person's own snapshot from the wire,
//! never the local nickname, and only plausible texts are kept (a device id
//! is no name, at most 200 units).
//!
//! **Tombstones (370).** An unblock leaves a note at the distributor; a block
//! with a time not older than that note overtakes it (the adapter clears the
//! note on `clearTomb`), a block without a time (a snapshot without per-entry
//! stamps, `blockedAt` empty or unreadable) loses against it.
//!
//! The stored list is read as JavaScript read it — `JSON.parse` of whatever
//! lies there: a stored text answers `includes` by searching in itself, and
//! anything else that is no array makes the writers throw ([`TYPE_ERROR`]).
//!
//! What stays on the web: the distributor (`syncUpsert` with the block time,
//! `syncRemove`), the call grants a block takes along, the server mirror on
//! the person's EUDI hash (`contact-bans.ts`; its queue is [`super::bans`]),
//! the change event.
//!
//! [`TYPE_ERROR`]: super::js::TYPE_ERROR

use serde_json::{json, Value};

use super::js::{self, prop, truthy};
use crate::doors::keys;
use crate::formats::account::is_device_id;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};

/// Longest label text kept (units).
pub const LABEL_MAX: usize = 200;

#[derive(Debug, Clone)]
pub enum BlockedAction {
    /// `blockContact(id, label)`: the label as JSON text (`None` = none),
    /// `tomb` = the distributor's note for this id (0 = none).
    Block { id: String, label: Option<String>, tomb: f64 },
    /// The distributor's upsert of a block entry (JSON text).
    Apply { item: String, tomb: f64 },
    /// `unblockContact(id)` (and the distributor's removal).
    Unblock { id: String },
}

#[derive(Debug, Clone)]
pub enum BlockedQuery {
    /// `loadBlocked()` (JSON text).
    List {},
    /// `isBlocked(id)`.
    Has { id: String },
    /// `loadBlockedLabel(id)` (JSON text or `null`).
    Label { id: String },
    /// The distributor's `readState` (JSON text).
    State {},
}

/// `loadBlocked()`: whatever the stored text parses to, `[]` for none.
fn load(cx: &Context) -> Jv {
    let raw = js::read(cx, &keys::AREGOLAND_BLOCKED).unwrap_or_else(|| "[]".into());
    js::parse_stored(&raw).unwrap_or(Jv::Arr(Vec::new()))
}

/// `loadBlockedLabels()`: a stored object, else `{}`.
fn labels(cx: &Context) -> crate::js::JsObject<Jv> {
    let raw = js::read(cx, &keys::AREGOLAND_BLOCKED_LABELS).unwrap_or_else(|| "{}".into());
    match js::parse_stored(&raw) {
        Some(Jv::Obj(o)) => o,
        _ => crate::js::JsObject::new(),
    }
}

/// `cleanBlockedLabel`: only plausible display texts.
fn clean_label(label: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    if !truthy(label) {
        return Ok(None);
    }
    let pick = |v: Option<&Jv>| -> Option<Jv> {
        let s = js::as_str(v)?;
        let t = js::trim(s);
        (!t.is_empty() && s.len() <= LABEL_MAX && !is_device_id(&lossy(&t))).then_some(Jv::Str(t))
    };
    let name = pick(prop(label, "displayName")?);
    let al = pick(prop(label, "alId")?);
    if name.is_none() && al.is_none() {
        return Ok(None);
    }
    let mut o = crate::js::JsObject::new();
    if let Some(n) = name {
        o.set("displayName", n);
    }
    if let Some(a) = al {
        o.set("alId", a);
    }
    Ok(Some(Jv::Obj(o)))
}

/// `setBlockedLabel(id, label)`.
fn set_label(cx: &Context, id: &str, label: Option<Jv>) -> Result<(), CoreError> {
    let mut all = labels(cx);
    match label {
        Some(l) => all.set(id, l),
        None if js::has_in(&Jv::Obj(all.clone()), id)? => {
            all.remove(id);
        }
        None => return Ok(()),
    }
    js::write(cx, &keys::AREGOLAND_BLOCKED_LABELS, &Jv::Obj(all).text());
    Ok(())
}

/// `internalBlockContact`: `(blocked, clear the tombstone)`.
fn block(cx: &Context, id: &Jv, at: Option<f64>, label: Option<Jv>, tomb: f64) -> Result<(bool, bool), CoreError> {
    let mut clear = false;
    if tomb > 0.0 {
        if at.is_some_and(|t| t >= tomb) {
            clear = true; // a fresh block overtakes the unblock
        } else {
            return Ok((false, false)); // the unblock wins
        }
    }
    let list = load(cx);
    if js::includes(&list, Some(id))? {
        return Ok((false, clear));
    }
    if let Some(l) = label {
        set_label(cx, &js::key_of(Some(id)), Some(l))?;
    }
    // `list.push(id)` — only an array has it.
    let Jv::Arr(mut items) = list else { return Err(js::type_err()) };
    items.push(id.clone());
    js::write(cx, &keys::AREGOLAND_BLOCKED, &Jv::Arr(items).text());
    Ok((true, clear))
}

fn done(blocked: bool, clear: bool, label: Option<&Jv>) -> Value {
    json!({ "blocked": blocked, "clearTomb": clear, "label": label.map(Jv::text) })
}

pub fn act(cx: &Context, a: BlockedAction) -> Result<Value, CoreError> {
    match a {
        BlockedAction::Block { id, label, tomb } => {
            let label = label.map(|t| js::parse(&t)).transpose()?;
            let clean = clean_label(label.as_ref())?;
            let (blocked, clear) = block(cx, &Jv::s(&id), Some(cx.clock.now() as f64), clean.clone(), tomb)?;
            Ok(done(blocked, clear, clean.as_ref()))
        }
        BlockedAction::Apply { item, tomb } => {
            let b = js::parse(&item)?;
            // `b.blockedAt ? Date.parse(b.blockedAt) || undefined : undefined`
            let at = if truthy(prop(Some(&b), "blockedAt")?) { js::date_ms(prop(Some(&b), "blockedAt")?).filter(|t| *t != 0.0) } else { None };
            let clean = clean_label(Some(&b))?;
            let id = prop(Some(&b), "deviceId")?.cloned().unwrap_or(Jv::Null);
            let (blocked, clear) = block(cx, &id, at, clean.clone(), tomb)?;
            Ok(done(blocked, clear, clean.as_ref()))
        }
        BlockedAction::Unblock { id } => {
            let list = load(cx);
            let jid = Jv::s(&id);
            if !js::includes(&list, Some(&jid))? {
                return Ok(json!(false));
            }
            set_label(cx, &id, None)?;
            // `list.filter(…)` — only an array has it.
            let Jv::Arr(items) = list else { return Err(js::type_err()) };
            let rest: Vec<Jv> = items.into_iter().filter(|x| !x.strict_eq(&jid)).collect();
            js::write(cx, &keys::AREGOLAND_BLOCKED, &Jv::Arr(rest).text());
            Ok(json!(true))
        }
    }
}

pub fn query(cx: &Context, q: BlockedQuery) -> Result<Value, CoreError> {
    Ok(match q {
        BlockedQuery::List {} => json!(load(cx).text()),
        BlockedQuery::Has { id } => json!(js::includes(&load(cx), Some(&Jv::s(&id)))?),
        BlockedQuery::Label { id } => match labels(cx).get(&id) {
            None | Some(Jv::Null) => Value::Null,
            Some(l) => json!(l.text()),
        },
        BlockedQuery::State {} => {
            // `loadBlocked().map(…)` — only an array has it.
            let Jv::Arr(items) = load(cx) else { return Err(js::type_err()) };
            let all = labels(cx);
            let state: Vec<Jv> = items
                .iter()
                .map(|id| {
                    let mut o = crate::js::JsObject::new();
                    o.set("deviceId", id.clone());
                    o.set("blockedAt", Jv::s(""));
                    if let Some(l) = all.get(&js::key_of(Some(id))).filter(|l| !matches!(l, Jv::Null)) {
                        for (k, v) in l.spread().iter() {
                            o.set(k, v.clone());
                        }
                    }
                    Jv::Obj(o)
                })
                .collect();
            json!(Jv::Arr(state).text())
        }
    })
}
