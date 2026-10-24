//! The diary's entries (card 12.2, 12.5, 12.6, 12.9; from `lib/diary.ts`).
//!
//! An entry carries text, mood and the ids of its media — never the bytes:
//! the own-device sync buffers its outbox as plain text in the browser's
//! ~5 MB storage (capped at 200 events), and one photo DataURL (~350 KB) in
//! an entry would blow that budget after a few entries; the quota error is
//! swallowed and the sync would freeze unnoticed. The bytes stay in the
//! diary's media store and travel on request (`wants`).
//!
//! Every entry has ONE shape wherever it comes from — this device, another
//! own device, a cloud restore that writes the package raw (2951h): only the
//! id is required; a bad `date` becomes the local day of `createdAt` (or
//! today), a mood outside 1–5 becomes none, non-string media ids drop out.
//! One bad entry must not take the whole screen down.
//!
//! A place is the name the person types, nothing else (2951q): saving keeps
//! `{ name }` only; older entries keep their `lat`/`lon` until saved again
//! (no migration sweep). No position is ever asked for.
//!
//! Sync between own devices is LWW over `updatedAt` — the real change time,
//! never the sync time.
//!
//! Stored bytes: each entry as `JSON.stringify` wrote the object the web
//! built — `id, date, title?, text, mood, photos, voices, place?, answers?,
//! createdAt, updatedAt`, members the web left `undefined` absent.

use std::cmp::Ordering;

use serde_json::{json, Value};

use super::wire::{Members, Read};
use super::{read_list, stable_order, stored_text, type_error, unreadable, write, IdSet, Zone};
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::text::collate;
use crate::doors::keys;
use crate::js::{iso, parse_iso};
use crate::store::StoreError;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum EntriesAction {
    /// `saveDiaryEntry(input)`. `input` is the caller's object as JSON text
    /// (its member order is stored); `newId` the id the web drew
    /// (`randomId("dia")`) — sent only when no entry has `input.id`.
    Save { input: String, new_id: Option<String>, zone: Zone },
    /// `deleteDiaryEntry(id)` — the entries half; the web then sends the
    /// removal, drops the wants (`wants.drop`) and deletes the media.
    Delete { id: Value, zone: Zone },
    /// `applyIncomingDiaryEntry(entry)` — JSON text, absent for `undefined`.
    Incoming { entry: Option<String>, zone: Zone },
    /// `applyRemoveDiaryEntry(id)` — the entries half, as `Delete`.
    Remove { id: Value, zone: Zone },
}

#[derive(Debug, Clone)]
pub enum EntriesQuery {
    /// The instants whose local day a step may need: now, and the
    /// `createdAt` of every stored entry (and of `entry`) without a valid
    /// day. The web answers with their offsets (`zone`).
    Times { entry: Option<String> },
    /// `loadDiaryEntries()`: all entries, newest day first (JSON text).
    Load { zone: Zone },
    /// `readEntries()`: the entries as stored, normalised (the sync state).
    List { zone: Zone },
    /// Is there an entry with this id? (Whether `saveDiaryEntry` draws a new id.)
    Has { id: Value },
    /// `normalizeDiaryEntry(raw)` — JSON text or `null`.
    Normalize { raw: Option<String>, zone: Zone },
    /// `entriesOnThisDay(entries, today)` — `[{yearsAgo, index}]`.
    OnThisDay { entries: String, today: (i64, i64, i64) },
    /// `moodWeek(entries, today)` — `[{date, index}]`, `index` of the entry
    /// whose mood counts (`null`: none).
    MoodWeek { entries: String, today: (i64, i64, i64) },
    /// Does an entry name this medium? `null` when `id` is no string.
    Referenced { id: Value },
}

impl EntriesAction {
    pub(super) fn read(op: &str, mut m: Members) -> Read<EntriesAction> {
        let a = match op {
            "save" => EntriesAction::Save { input: m.string("input")?, new_id: m.maybe_string("newId")?, zone: m.zone("zone")? },
            "delete" => EntriesAction::Delete { id: m.value("id").unwrap_or(Value::Null), zone: m.zone("zone")? },
            "incoming" => EntriesAction::Incoming { entry: m.maybe_string("entry")?, zone: m.zone("zone")? },
            "remove" => EntriesAction::Remove { id: m.value("id").unwrap_or(Value::Null), zone: m.zone("zone")? },
            _ => return m.unknown(),
        };
        m.done()?;
        Ok(a)
    }
}

impl EntriesQuery {
    pub(super) fn read(q: &str, mut m: Members) -> Read<EntriesQuery> {
        let a = match q {
            "times" => EntriesQuery::Times { entry: m.maybe_string("entry")? },
            "load" => EntriesQuery::Load { zone: m.zone("zone")? },
            "list" => EntriesQuery::List { zone: m.zone("zone")? },
            "has" => EntriesQuery::Has { id: m.need("id")? },
            "normalize" => EntriesQuery::Normalize { raw: m.maybe_string("raw")?, zone: m.zone("zone")? },
            "onThisDay" => EntriesQuery::OnThisDay { entries: m.string("entries")?, today: m.day("today")? },
            "moodWeek" => EntriesQuery::MoodWeek { entries: m.string("entries")?, today: m.day("today")? },
            "referenced" => EntriesQuery::Referenced { id: m.value("id").unwrap_or(Value::Null) },
            _ => return m.unknown(),
        };
        m.done()?;
        Ok(a)
    }
}

// ── time and days ───────────────────────────────────────────────────────────

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// `todayYmd`: the device's local date as `YYYY-MM-DD` — not UTC, or the day
/// would tip over with the time zone.
fn ymd(y: i64, m: i64, d: i64) -> String {
    format!("{y}-{m:02}-{d:02}")
}

fn offset_at(zone: &Zone, ms: i64) -> f64 {
    let at = ms as f64;
    zone.iter().min_by(|a, b| (a.0 - at).abs().total_cmp(&(b.0 - at).abs())).map(|z| z.1).unwrap_or(0.0)
}

/// The local date of an instant in the device's zone.
fn local_ymd(zone: &Zone, ms: i64) -> String {
    let at = (ms as f64 - offset_at(zone, ms) * 60_000.0).round() as i64;
    let (y, m, d) = civil_from_days(at.div_euclid(86_400_000));
    ymd(y, m, d)
}

/// `Date.parse` for the stamps the app writes (`js::parse_iso`).
fn date_parse(s: &str) -> Option<i64> {
    parse_iso(s)
}

/// A date-time without a zone (`2026-03-04T10:00`): JavaScript reads it in
/// the device's local time, so its local day is the day it names.
fn zoneless_date_time(s: &str) -> bool {
    s.len() > 10 && s.as_bytes()[10] == b'T' && !s.ends_with('Z') && !matches!(s.as_bytes().get(s.len().saturating_sub(6)), Some(b'+' | b'-'))
}

/// `parseYmd`: `^(\d{4})-(\d{2})-(\d{2})$`, read numerically (no `Date`, so
/// no time zone moves the day).
fn parse_ymd(s: &[u16]) -> Option<(i64, i64, i64)> {
    if s.len() != 10 || s[4] != b'-' as u16 || s[7] != b'-' as u16 {
        return None;
    }
    let digits = |a: usize, b: usize| -> Option<i64> {
        let mut n = 0;
        for &u in &s[a..b] {
            if !(b'0' as u16..=b'9' as u16).contains(&u) {
                return None;
            }
            n = n * 10 + (u - b'0' as u16) as i64;
        }
        Some(n)
    };
    Some((digits(0, 4)?, digits(5, 7)?, digits(8, 10)?))
}

/// JavaScript's `String.prototype.trim` (WhiteSpace and LineTerminator).
pub fn js_trim(s: &[u16]) -> &[u16] {
    let ws = |u: &u16| matches!(*u, 0x09..=0x0D | 0x20 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF);
    let start = s.iter().position(|u| !ws(u)).unwrap_or(s.len());
    let end = s.iter().rposition(|u| !ws(u)).map_or(start, |i| i + 1);
    &s[start..end]
}

// ── the normaliser ──────────────────────────────────────────────────────────

fn s(text: &str) -> Jv {
    Jv::s(text)
}

/// The text of a JavaScript string value.
fn text_of(v: &Jv) -> Option<String> {
    v.as_str().map(lossy)
}

/// `normalizeDiaryEntry(raw)`: the entry in the one shape, or `None` when it
/// has no id. `now` is the device's clock (the fallback day is today).
pub fn normalize(raw: &Jv, zone: &Zone, now: i64) -> Option<Jv> {
    let Jv::Obj(e) = raw else { return None };
    let id = match e.get("id") {
        Some(Jv::Str(id)) if !id.is_empty() => id.clone(),
        _ => return None,
    };
    let created_at: U16 = match e.get("createdAt") {
        Some(Jv::Str(c)) => c.clone(),
        _ => Vec::new(),
    };
    let updated_at = match e.get("updatedAt") {
        Some(Jv::Str(u)) => u.clone(),
        _ => created_at.clone(),
    };
    let date = match e.get("date") {
        Some(Jv::Str(d)) if parse_ymd(d).is_some() => lossy(d),
        _ => fallback_day(&lossy(&created_at), zone, now),
    };
    let ids = |v: Option<&Jv>| -> Jv {
        match v {
            Some(Jv::Arr(a)) => Jv::Arr(a.iter().filter(|x| matches!(x, Jv::Str(s) if !s.is_empty())).cloned().collect()),
            _ => Jv::Arr(Vec::new()),
        }
    };
    let mood = match e.get("mood") {
        Some(Jv::Num(n)) if n.fract() == 0.0 && (1.0..=5.0).contains(n) => Jv::Num(*n),
        _ => Jv::Null,
    };
    let title = match e.get("title") {
        Some(Jv::Str(t)) if !js_trim(t).is_empty() => Some(Jv::Str(t.clone())),
        _ => None,
    };
    let place = match e.get("place") {
        Some(Jv::Obj(p)) => match p.get("name") {
            Some(name @ Jv::Str(_)) => {
                let mut out = Jv::obj();
                out.set("name", name.clone());
                // Older entries may still carry coordinates; they stay until
                // the entry is saved again (no migration sweep, 2951q).
                if let (Some(Jv::Num(lat)), Some(Jv::Num(lon))) = (p.get("lat"), p.get("lon")) {
                    if lat.is_finite() && lon.is_finite() {
                        out.set("lat", Jv::Num(*lat));
                        out.set("lon", Jv::Num(*lon));
                    }
                }
                Some(Jv::Obj(out))
            }
            _ => None,
        },
        _ => None,
    };
    let answers = match e.get("answers") {
        Some(Jv::Obj(a)) => {
            let mut clean = Jv::obj();
            for (k, v) in a.iter() {
                if matches!(v, Jv::Str(_)) {
                    clean.set(k, v.clone());
                }
            }
            (!clean.is_empty()).then_some(Jv::Obj(clean))
        }
        _ => None,
    };
    let mut out = Jv::obj();
    out.set("id", Jv::Str(id));
    out.set("date", s(&date));
    if let Some(t) = title {
        out.set("title", t);
    }
    out.set("text", match e.get("text") {
        Some(t @ Jv::Str(_)) => t.clone(),
        _ => s(""),
    });
    out.set("mood", mood);
    out.set("photos", ids(e.get("photos")));
    out.set("voices", ids(e.get("voices")));
    if let Some(p) = place {
        out.set("place", p);
    }
    if let Some(a) = answers {
        out.set("answers", a);
    }
    out.set("createdAt", Jv::Str(created_at));
    out.set("updatedAt", Jv::Str(updated_at));
    Some(Jv::Obj(out))
}

/// The day of an entry without a valid one: the local day it was created,
/// or today.
fn fallback_day(created_at: &str, zone: &Zone, now: i64) -> String {
    match date_parse(created_at) {
        Some(_) if zoneless_date_time(created_at) => created_at[..10].to_string(),
        Some(ms) => local_ymd(zone, ms),
        None => local_ymd(zone, now),
    }
}

/// Needs `raw` the zone at its `createdAt`? Then that instant.
fn time_needed(raw: &Jv) -> Option<i64> {
    let Jv::Obj(e) = raw else { return None };
    if !matches!(e.get("id"), Some(Jv::Str(id)) if !id.is_empty()) {
        return None;
    }
    if matches!(e.get("date"), Some(Jv::Str(d)) if parse_ymd(d).is_some()) {
        return None;
    }
    let created = text_of(e.get("createdAt")?)?;
    if zoneless_date_time(&created) {
        return None;
    }
    date_parse(&created)
}

// ── the stored list ─────────────────────────────────────────────────────────

/// `readEntries()`: every stored entry that normalises.
pub fn read_entries(cx: &Context, zone: &Zone) -> Result<Vec<Jv>, StoreError> {
    let now = cx.clock.now();
    Ok(read_list(cx, &keys::AREGOLAND_DIARY_ENTRIES)?.iter().filter_map(|raw| normalize(raw, zone, now)).collect())
}

/// `readEntriesInFull()`: the entries for a decision that deletes (the
/// orphan sweep) — `None` when they could not ALL be read: storage locked
/// (`locked`, the web's probe), the stored value not a JSON list, or one
/// entry that does not normalise (it may still name media). Unreadable
/// entries are not „no entries".
pub fn read_entries_in_full(cx: &Context, locked: bool) -> Option<Vec<Jv>> {
    if locked {
        return None;
    }
    let raw = match stored_text(cx, &keys::AREGOLAND_DIARY_ENTRIES) {
        Err(_) => return None,
        Ok(None) => return Some(Vec::new()),
        Ok(Some(raw)) => raw,
    };
    let Some(Jv::Arr(items)) = Jv::parse(&raw) else { return None };
    // The day of an entry plays no part in what it names.
    let now = cx.clock.now();
    items.iter().map(|item| normalize(item, &Vec::new(), now)).collect()
}

/// `writeEntries` — `false`: the entries do NOT lie like this (1409e). A
/// diary entry lies only on this device and in the own backup; no server
/// brings it back, so every caller reads the outcome before it answers,
/// sends or throws media away.
fn write_entries(cx: &Context, entries: &[Jv]) -> bool {
    write(cx, &keys::AREGOLAND_DIARY_ENTRIES, &Jv::Arr(entries.to_vec()).text())
}

fn id_of(e: &Jv) -> Option<&Jv> {
    e.get("id")
}

fn same(a: Option<&Jv>, b: &Jv) -> bool {
    a.is_some_and(|a| a.strict_eq(b))
}

/// Every media id an entry names, photos first.
pub fn media_of(e: &Jv) -> Vec<String> {
    let mut out = Vec::new();
    for k in ["photos", "voices"] {
        if let Some(Jv::Arr(a)) = e.get(k) {
            out.extend(a.iter().filter_map(text_of));
        }
    }
    out
}

/// Every media id the entries name.
pub fn referenced(entries: &[Jv]) -> IdSet {
    let mut out = IdSet::default();
    for e in entries {
        for id in media_of(e) {
            out.insert(&id);
        }
    }
    out
}

// ── writers ─────────────────────────────────────────────────────────────────

/// `saveDiaryEntry`: create or change. `updatedAt` is always the real
/// change time.
fn save(cx: &Context, input: &str, new_id: Option<String>, zone: &Zone) -> Result<Value, CoreError> {
    let mut entries = read_entries(cx, zone).map_err(unreadable)?;
    let input = Jv::parse(input).ok_or_else(|| CoreError::Format("diary save: the input is no JSON".into()))?;
    let now = iso(cx.clock.now());
    let in_id = input.get("id");
    let idx = match in_id {
        Some(id) if id.truthy() => entries.iter().position(|e| same(id_of(e), id)),
        _ => None,
    };
    let existing = idx.map(|i| entries[i].clone());
    // `input.title?.trim()`: a title that is no string throws there.
    let title = match input.get("title") {
        None | Some(Jv::Null) => None,
        Some(Jv::Str(t)) => Some(js_trim(t).to_vec()),
        Some(_) => return Err(type_error("input.title?.trim is not a function")),
    };
    let nullish = |v: Option<&Jv>| matches!(v, None | Some(Jv::Null));
    let id = match existing.as_ref().and_then(id_of) {
        Some(id) => id.clone(),
        None => s(&new_id.ok_or_else(|| CoreError::Format("diary save: newId missing for a new entry".into()))?),
    };
    let date = if !nullish(input.get("date")) {
        input.get("date").cloned().expect("not nullish")
    } else if let Some(d) = existing.as_ref().and_then(|e| e.get("date")).filter(|d| !matches!(d, Jv::Null)) {
        d.clone()
    } else {
        s(&local_ymd(zone, cx.clock.now()))
    };
    let mut entry = Jv::obj();
    entry.set("id", id);
    entry.set("date", date);
    if let Some(t) = title.filter(|t| !t.is_empty()) {
        entry.set("title", Jv::Str(t));
    }
    // A member the input leaves `undefined` is not written (JSON.stringify).
    if let Some(t) = input.get("text") {
        entry.set("text", t.clone());
    }
    if let Some(m) = input.get("mood") {
        entry.set("mood", m.clone());
    }
    for k in ["photos", "voices"] {
        entry.set(k, if nullish(input.get(k)) { Jv::Arr(Vec::new()) } else { input.get(k).cloned().expect("not nullish") });
    }
    // Name only: saving drops the coordinates an older entry still carried (2951q).
    if let Some(p) = input.get("place").filter(|p| p.truthy()) {
        let mut place = Jv::obj();
        if let Some(name) = p.get("name") {
            place.set("name", name.clone());
        }
        entry.set("place", Jv::Obj(place));
    }
    if let Some(a) = input.get("answers").filter(|a| a.truthy() && keys_len(a) > 0) {
        entry.set("answers", a.clone());
    }
    let created = existing.as_ref().and_then(|e| e.get("createdAt")).filter(|c| !matches!(c, Jv::Null)).cloned().unwrap_or_else(|| s(&now));
    entry.set("createdAt", created);
    entry.set("updatedAt", s(&now));
    let entry = Jv::Obj(entry);
    match idx {
        Some(i) => entries[i] = entry.clone(),
        None => entries.push(entry.clone()),
    }
    // Stored first, then sent and announced (1409e). `null`: the entry lies
    // nowhere — the caller keeps the text instead of clearing it away.
    if !write_entries(cx, &entries) {
        return Ok(json!({ "entry": null }));
    }
    Ok(json!({ "entry": entry.text() }))
}

/// `Object.keys(v).length` for the values JSON carries.
fn keys_len(v: &Jv) -> usize {
    match v {
        Jv::Obj(o) => o.len(),
        Jv::Arr(a) => a.len(),
        Jv::Str(s) => s.len(),
        _ => 0,
    }
}

/// The entries half of a delete (own or from an own device): store the
/// shorter list FIRST (1409e). If it does not go in, the entry still stands
/// here — then no removal may go to the own devices and the media must not
/// go either, or an entry without its pictures would stand here and none at
/// all on the second device.
fn delete(cx: &Context, id: &Value, zone: &Zone) -> Result<Value, CoreError> {
    let entries = read_entries(cx, zone).map_err(unreadable)?;
    let id = Jv::from_value(id);
    let Some(entry) = entries.iter().find(|e| same(id_of(e), &id)).cloned() else {
        return Ok(json!({ "removed": false }));
    };
    let rest: Vec<Jv> = entries.into_iter().filter(|e| !same(id_of(e), &id)).collect();
    if !write_entries(cx, &rest) {
        return Ok(json!({ "removed": false }));
    }
    Ok(json!({ "removed": true, "media": media_of(&entry) }))
}

/// `applyIncomingDiaryEntry`: the newest `updatedAt` wins; an equal or older
/// one is not taken. Not stored ⇒ not taken over.
fn incoming(cx: &Context, raw: Option<&str>, zone: &Zone) -> Result<Value, CoreError> {
    let now = cx.clock.now();
    let Some(entry) = raw.and_then(Jv::parse).and_then(|r| normalize(&r, zone, now)) else { return Ok(json!(false)) };
    let mut entries = read_entries(cx, zone).map_err(unreadable)?;
    let id = id_of(&entry).cloned().expect("a normalised entry has an id");
    let idx = entries.iter().position(|e| same(id_of(e), &id));
    if let Some(i) = idx {
        let stamp = |e: &Jv| e.get("updatedAt").and_then(text_of).and_then(|t| date_parse(&t));
        // `Date.parse(local) >= (Date.parse(incoming) || 0)`: an unreadable
        // local stamp compares false, so the incoming entry wins.
        if let Some(local) = stamp(&entries[i]) {
            if local >= stamp(&entry).unwrap_or(0) {
                return Ok(json!(false));
            }
        }
        entries[i] = entry;
    } else {
        entries.push(entry);
    }
    Ok(json!(write_entries(cx, &entries)))
}

pub(super) fn act(cx: &Context, a: EntriesAction) -> Result<Value, CoreError> {
    match a {
        EntriesAction::Save { input, new_id, zone } => save(cx, &input, new_id, &zone),
        EntriesAction::Delete { id, zone } | EntriesAction::Remove { id, zone } => delete(cx, &id, &zone),
        EntriesAction::Incoming { entry, zone } => incoming(cx, entry.as_deref(), &zone),
    }
}

// ── questions ───────────────────────────────────────────────────────────────

fn parse_list(text: &str) -> Result<Vec<Jv>, CoreError> {
    match Jv::parse(text) {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(CoreError::Format("diary: a list of entries expected".into())),
    }
}

/// `loadDiaryEntries` order: newest day first, then the newest creation
/// (both by `localeCompare`).
fn by_day(a: &Jv, b: &Jv) -> Ordering {
    let k = |e: &Jv, f: &str| -> U16 { e.get(f).and_then(Jv::as_str).map(<[u16]>::to_vec).unwrap_or_default() };
    collate(&k(b, "date"), &k(a, "date")).then_with(|| collate(&k(b, "createdAt"), &k(a, "createdAt")))
}

/// `entriesOnThisDay`: entries of today's day and month in every PAST year —
/// not only a year ago. Day and month compared as numbers; the year gives
/// the distance.
fn on_this_day(entries: &[Jv], (year, month, day): (i64, i64, i64)) -> Value {
    let mut out: Vec<(i64, usize)> = Vec::new();
    for (i, e) in entries.iter().enumerate() {
        let Some((y, m, d)) = e.get("date").and_then(Jv::as_str).and_then(parse_ymd) else { continue };
        if m != month || d != day {
            continue;
        }
        let years_ago = year - y;
        if years_ago <= 0 {
            continue;
        }
        out.push((years_ago, i));
    }
    let order = stable_order(out.len(), &|a, b| out[a].0.cmp(&out[b].0));
    Value::Array(order.into_iter().map(|k| json!({ "yearsAgo": out[k].0, "index": out[k].1 })).collect())
}

/// `moodWeek`: the last 7 days up to today; of several entries of a day the
/// most recently changed counts. A day without an entry stays empty — no
/// pressure to write.
fn mood_week(entries: &[Jv], (y, m, d): (i64, i64, i64)) -> Result<Value, CoreError> {
    let today = days_from_civil(y, m, d);
    let mut days = Vec::new();
    for back in (0..=6).rev() {
        let (yy, mm, dd) = civil_from_days(today - back);
        let date = u16s(&ymd(yy, mm, dd));
        let mut of_day: Vec<usize> = entries
            .iter()
            .enumerate()
            .filter(|(_, e)| matches!(e.get("date"), Some(Jv::Str(x)) if *x == date) && !matches!(e.get("mood"), None | Some(Jv::Null)))
            .map(|(i, _)| i)
            .collect();
        if of_day.len() > 1 {
            // `(b.updatedAt ?? "").localeCompare(…)`: a stamp that is no
            // string throws there.
            let stamp = |i: usize| -> Result<U16, CoreError> {
                match entries[i].get("updatedAt") {
                    None | Some(Jv::Null) => Ok(Vec::new()),
                    Some(Jv::Str(s)) => Ok(s.clone()),
                    Some(_) => Err(type_error("updatedAt.localeCompare is not a function")),
                }
            };
            let stamps: Vec<U16> = of_day.iter().map(|&i| stamp(i)).collect::<Result<_, _>>()?;
            of_day = stable_order(of_day.len(), &|a, b| collate(&stamps[b], &stamps[a])).into_iter().map(|k| of_day[k]).collect();
        }
        days.push(json!({ "date": lossy(&date), "index": of_day.first() }));
    }
    Ok(Value::Array(days))
}

pub(super) fn query(cx: &Context, q: EntriesQuery) -> Result<Value, CoreError> {
    match q {
        EntriesQuery::Times { entry } => {
            let mut out = vec![cx.clock.now()];
            let mut raws = read_list(cx, &keys::AREGOLAND_DIARY_ENTRIES).map_err(unreadable)?;
            if let Some(e) = entry.as_deref().and_then(Jv::parse) {
                raws.push(e);
            }
            for raw in &raws {
                if let Some(ms) = time_needed(raw) {
                    if !out.contains(&ms) {
                        out.push(ms);
                    }
                }
            }
            Ok(json!(out))
        }
        EntriesQuery::Load { zone } => {
            let entries = read_entries(cx, &zone).map_err(unreadable)?;
            let order = stable_order(entries.len(), &|a, b| by_day(&entries[a], &entries[b]));
            Ok(json!(Jv::Arr(order.into_iter().map(|k| entries[k].clone()).collect()).text()))
        }
        EntriesQuery::List { zone } => Ok(json!(Jv::Arr(read_entries(cx, &zone).map_err(unreadable)?).text())),
        EntriesQuery::Has { id } => {
            let id = Jv::from_value(&id);
            Ok(json!(read_entries(cx, &Vec::new()).map_err(unreadable)?.iter().any(|e| same(id_of(e), &id))))
        }
        EntriesQuery::Normalize { raw, zone } => {
            let now = cx.clock.now();
            Ok(match raw.as_deref().and_then(Jv::parse).and_then(|r| normalize(&r, &zone, now)) {
                Some(e) => json!(e.text()),
                None => Value::Null,
            })
        }
        EntriesQuery::OnThisDay { entries, today } => Ok(on_this_day(&parse_list(&entries)?, today)),
        EntriesQuery::MoodWeek { entries, today } => mood_week(&parse_list(&entries)?, today),
        EntriesQuery::Referenced { id } => {
            let Value::String(id) = id else { return Ok(Value::Null) };
            Ok(json!(referenced(&read_entries(cx, &Vec::new()).map_err(unreadable)?).contains(&id)))
        }
    }
}
