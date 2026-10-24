//! Media between own devices, and the orphan sweep (card 12.9, 12.2; from
//! `lib/diary.ts`).
//!
//! The bytes travel on request, not with the entry:
//!
//! 1. The entry (small) carries only the media ids and syncs normally.
//! 2. A device that gets an entry whose medium it lacks puts a **want** into
//!    `aregoland_diary_media_wants` (`diary_media_want`) — tiny, buffered
//!    normally: it waits locally, wakes the other device and survives the
//!    app being closed.
//! 3. The holding device sees the want and sends the bytes (`diary_media`)
//!    — volatile: never into the outbox (it buffers plain text in the
//!    browser's storage) and never into the full state.
//! 4. Only when the bytes really lie here does the wanting device withdraw
//!    the want. If the answer does not arrive, the want stays and is
//!    answered again at the next meeting — so it converges.
//!
//! The sweep (12.2) removes what no entry needs any more: media no entry
//! and no open draft names, and wants whose id no entry names. Such media
//! come from a composer closed with the app, or a byte delete that failed
//! after its entry was gone — without the sweep they would stay forever and
//! be uploaded to the own cloud. Grace times protect what is on its way.

use serde_json::{json, Value};

use super::entries::{read_entries, read_entries_in_full, referenced};
use super::wire::{Members, Read};
use super::{read_list, type_error, unreadable, write, IdSet};
use crate::jsv::jv::{lossy, Jv};
use crate::doors::keys;
use crate::js::{iso, parse_iso};
use crate::viewmodel::{Context, CoreError};

/// Media younger than this are never swept: a composer may still be filling.
pub const ORPHAN_MEDIA_GRACE_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
/// A want nobody's entry names — kept a week in case its entry is still on the way.
pub const ORPHAN_WANT_GRACE_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;

#[derive(Debug, Clone)]
pub enum WantsAction {
    /// `requestMissingMedia`: want the media the web found missing here
    /// (after asking its media store). Answers the new wants to send, as
    /// JSON text, or `null`.
    Request { missing: Vec<String> },
    /// `removeWantLocal(id)`: `true` = withdrawn (the web sends the removal).
    Withdraw { id: Value },
    /// `applyIncomingDiaryMediaWant(want)` — JSON text.
    Incoming { want: Option<String> },
    /// `dropWants(ids)`: withdraw the wants of media no remaining entry
    /// names. Answers the withdrawn ids to send.
    Drop { ids: Vec<String> },
    /// The sweep's first half: drop old wants nobody names. `null` when the
    /// entries could not all be read (then nothing is swept).
    Sweep { keep: Vec<String>, now: f64, locked: bool },
}

#[derive(Debug, Clone)]
pub enum WantsQuery {
    /// The stored wants as JSON text (`readWants`, the sync state).
    List,
    /// The sweep's second half: of the media the web listed, the ids to
    /// delete — read against the entries once more right before deleting
    /// (an entry saved meanwhile keeps its media). `null`: not read in full.
    Orphans { referenced: Vec<String>, media: Value, now: f64, locked: bool },
}

impl WantsAction {
    pub(super) fn read(op: &str, mut m: Members) -> Read<WantsAction> {
        let a = match op {
            "request" => WantsAction::Request { missing: m.strings("missing")? },
            "withdraw" => WantsAction::Withdraw { id: m.need("id")? },
            "incoming" => WantsAction::Incoming { want: m.maybe_string("want")? },
            "drop" => WantsAction::Drop { ids: m.strings("ids")? },
            "sweep" => WantsAction::Sweep { keep: m.strings("keep")?, now: m.number("now")?, locked: m.flag("locked")? },
            _ => return m.unknown(),
        };
        m.done()?;
        Ok(a)
    }
}

impl WantsQuery {
    pub(super) fn read(q: &str, mut m: Members) -> Read<WantsQuery> {
        let a = match q {
            "list" => WantsQuery::List,
            "orphans" => WantsQuery::Orphans { referenced: m.strings("referenced")?, media: m.need("media")?, now: m.number("now")?, locked: m.flag("locked")? },
            _ => return m.unknown(),
        };
        m.done()?;
        Ok(a)
    }
}

fn read_wants(cx: &Context) -> Result<Vec<Jv>, CoreError> {
    read_list(cx, &keys::AREGOLAND_DIARY_MEDIA_WANTS).map_err(unreadable)
}

/// `writeWants` — `false`: the want list does NOT lie like this (1409e).
fn write_wants(cx: &Context, wants: &[Jv]) -> bool {
    write(cx, &keys::AREGOLAND_DIARY_MEDIA_WANTS, &Jv::Arr(wants.to_vec()).text())
}

/// `w.id` of a stored want: `undefined` for a primitive, a throw for `null`.
fn want_id(w: &Jv) -> Result<Option<&Jv>, CoreError> {
    match w {
        Jv::Null => Err(type_error("Cannot read properties of null (reading 'id')")),
        _ => Ok(w.get("id")),
    }
}

fn id_text(id: Option<&Jv>) -> Option<String> {
    id.and_then(Jv::as_str).map(lossy)
}

/// `Date.parse(v) || 0` for the stamps the app writes.
fn stamp(v: Option<&Jv>) -> f64 {
    v.and_then(Jv::as_str).map(lossy).and_then(|t| parse_iso(&t)).map_or(0.0, |ms| ms as f64)
}

fn want(id: &str, updated_at: Jv) -> Jv {
    let mut w = Jv::obj();
    w.set("id", Jv::s(id));
    w.set("updatedAt", updated_at);
    Jv::Obj(w)
}

/// Stored first, then asked (1409e): a want that lies nowhere is not
/// repeated at the next start — the photo would stay away for good.
fn request(cx: &Context, missing: &[String]) -> Result<Value, CoreError> {
    if missing.is_empty() {
        return Ok(Value::Null);
    }
    let mut wants = read_wants(cx)?;
    let now = iso(cx.clock.now());
    let mut fresh: Vec<Jv> = Vec::new();
    let mut seen = IdSet::default();
    for id in missing {
        if !seen.insert(id) {
            continue;
        }
        let mut known = false;
        for w in &wants {
            if want_id(w)?.is_some_and(|x| x.is_str(id)) {
                known = true;
                break;
            }
        }
        if known {
            continue;
        }
        let w = want(id, Jv::s(&now));
        wants.push(w.clone());
        fresh.push(w);
    }
    if fresh.is_empty() || !write_wants(cx, &wants) {
        return Ok(Value::Null);
    }
    Ok(json!(Jv::Arr(fresh).text()))
}

/// Not stored ⇒ the want still stands: then no removal may go to the own
/// devices either, or nobody would ever ask for the bytes again.
fn withdraw(cx: &Context, id: &Jv) -> Result<bool, CoreError> {
    let wants = read_wants(cx)?;
    let mut next = Vec::with_capacity(wants.len());
    for w in &wants {
        if !want_id(w)?.is_some_and(|x| x.strict_eq(id)) {
            next.push(w.clone());
        }
    }
    if next.len() == wants.len() {
        return Ok(false);
    }
    Ok(write_wants(cx, &next))
}

/// A want from an own device: kept AND (by the web, before this) always
/// answered — even when it is known already. That is the retry at every
/// meeting: the bytes are volatile, their delivery never acknowledged.
fn incoming(cx: &Context, raw: Option<&str>) -> Result<Value, CoreError> {
    let w = raw.and_then(Jv::parse);
    let Some(w) = w.filter(|w| w.truthy()) else { return Ok(json!({ "valid": false, "taken": false })) };
    let Some(id) = w.get("id").and_then(Jv::as_str).map(lossy) else { return Ok(json!({ "valid": false, "taken": false })) };
    let mut wants = read_wants(cx)?;
    for x in &wants {
        // The web answers the want BEFORE it reads the list, so a `null` in the
        // list is told, not thrown: the web answers, then throws.
        match want_id(x) {
            Err(CoreError::Format(e)) => return Ok(json!({ "valid": true, "taken": false, "typeError": e })),
            Err(e) => return Err(e),
            Ok(found) if found.is_some_and(|x| x.is_str(&id)) => return Ok(json!({ "valid": true, "taken": false })),
            Ok(_) => {}
        }
    }
    let updated_at = match w.get("updatedAt") {
        None | Some(Jv::Null) => Jv::s(&iso(cx.clock.now())),
        Some(u) => u.clone(),
    };
    wants.push(want(&id, updated_at));
    // Not stored ⇒ not taken over; the engine keeps it for the next round.
    Ok(json!({ "valid": true, "taken": write_wants(cx, &wants) }))
}

/// Withdraw the wants of media of an entry that is gone — no device has to
/// send bytes nobody will show. Only for ids no remaining entry names.
fn drop_wants(cx: &Context, ids: &[String]) -> Result<Value, CoreError> {
    if ids.is_empty() {
        return Ok(json!([]));
    }
    let named = referenced(&read_entries(cx, &Vec::new()).map_err(unreadable)?);
    let mut gone = IdSet::default();
    for id in ids.iter().filter(|id| !named.contains(id)) {
        gone.insert(id);
    }
    let wants = read_wants(cx)?;
    let mut next = Vec::new();
    let mut dropped = Vec::new();
    for w in &wants {
        match id_text(want_id(w)?) {
            Some(id) if gone.contains(&id) => dropped.push(id),
            _ => next.push(w.clone()),
        }
    }
    if next.len() == wants.len() || !write_wants(cx, &next) {
        return Ok(json!([]));
    }
    Ok(json!(dropped))
}

/// Unreadable entries are not „no entries": only a list read in full may
/// say what no entry needs — otherwise every medium would count as an orphan.
fn sweep(cx: &Context, keep: &[String], now: f64, locked: bool) -> Result<Value, CoreError> {
    let Some(entries) = read_entries_in_full(cx, locked) else { return Ok(Value::Null) };
    let mut named = IdSet::default();
    for id in keep.iter().cloned().chain(referenced(&entries).into_vec()) {
        named.insert(&id);
    }
    let wants = read_wants(cx)?;
    let mut stale = Vec::with_capacity(wants.len());
    for w in &wants {
        let id = want_id(w)?;
        let is_named = id_text(id).is_some_and(|i| named.contains(&i));
        stale.push(!is_named && now - stamp(w.get("updatedAt")) > ORPHAN_WANT_GRACE_MS);
    }
    let mut dropped: Vec<Value> = Vec::new();
    if stale.iter().any(|s| *s) {
        let next: Vec<Jv> = wants.iter().zip(&stale).filter(|(_, s)| !**s).map(|(w, _)| w.clone()).collect();
        if write_wants(cx, &next) {
            dropped = wants.iter().zip(&stale).filter(|(_, s)| **s).map(|(w, _)| w.get("id").map_or(Value::Null, Jv::to_value)).collect();
        }
    }
    Ok(json!({ "referenced": named.into_vec(), "staleWants": dropped }))
}

fn orphans(cx: &Context, named: &[String], media: &Value, now: f64, locked: bool) -> Result<Value, CoreError> {
    let Value::Array(media) = media else { return Err(CoreError::Format("diary orphans: \"media\" must be a list".into())) };
    let mut candidates = Vec::new();
    for m in media {
        let id = m.get("id").and_then(Value::as_str).ok_or_else(|| CoreError::Format("diary orphans: a medium without id".into()))?;
        let stored = m.get("storedAt").and_then(Value::as_str).and_then(parse_iso).map_or(0.0, |ms| ms as f64);
        if !named.iter().any(|n| n == id) && now - stored > ORPHAN_MEDIA_GRACE_MS {
            candidates.push(id.to_string());
        }
    }
    // Read again right before deleting: an entry saved meanwhile must keep its media.
    let Some(again) = read_entries_in_full(cx, locked) else { return Ok(Value::Null) };
    let still = referenced(&again);
    Ok(json!(candidates.into_iter().filter(|id| !still.contains(id)).collect::<Vec<_>>()))
}

pub(super) fn act(cx: &Context, a: WantsAction) -> Result<Value, CoreError> {
    match a {
        WantsAction::Request { missing } => request(cx, &missing),
        WantsAction::Withdraw { id } => Ok(json!(withdraw(cx, &Jv::from_value(&id))?)),
        WantsAction::Incoming { want } => incoming(cx, want.as_deref()),
        WantsAction::Drop { ids } => drop_wants(cx, &ids),
        WantsAction::Sweep { keep, now, locked } => sweep(cx, &keep, now, locked),
    }
}

pub(super) fn query(cx: &Context, q: WantsQuery) -> Result<Value, CoreError> {
    match q {
        WantsQuery::List => Ok(json!(Jv::Arr(read_wants(cx)?).text())),
        WantsQuery::Orphans { referenced, media, now, locked } => orphans(cx, &referenced, &media, now, locked),
    }
}
