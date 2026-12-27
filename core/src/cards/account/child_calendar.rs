//! A child's calendar on the guardian's terms (card 2.5; cover 4456, piece
//! 4456c), moved into the core from `src/app/lib/calendar-guardian-hold.ts`
//! (4175: an appointment invitation for a child under 12 from somebody who is
//! not its guardian waits on the child's device for the guardian's yes —
//! `aregoland_calendar_invites_held`: at most 30 at once and 10 from one
//! inviter, gone two days after its day, the same invitation again neither
//! stacks nor asks twice, a changed one replaces the held one and asks again,
//! another inviter under the same id is refused; the digest the guardian's
//! yes is bound to) and `src/app/lib/calendar-proposals.ts` (1083: the
//! proposals a child sends `aregoland_calendar_proposals_outbox` with their
//! status, the ones a guardian received `aregoland_calendar_proposals_inbox`,
//! the guardian's house list in `aregoland_child_settings` — none from 12 on —
//! and the display filter by house).
//!
//! **Start module** (card 0.134.5), beside the other guardian parts: the
//! receivers hold and file from the start on.
//!
//! What stays on the web: `Date.parse` of a day the app did not write (asked,
//! `circle::ask`), the inviter's name in its wire form (`wireName`), which
//! group of mine the inviter is in, asking the guardians through the relay and
//! putting the held one back when that fails, whether a line is the
//! organizer's (card 4), the times it draws, the events.

use serde_json::{json, Value};

use crate::cards::circle::ask::{Ask, Run};
use crate::crypto::{hex, sha256};
use crate::doors::keys;
use crate::jsv::jv::{type_error, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// At most this many wait at once, and this many from one inviter (2943).
const MAX_HELD: usize = 30;
const MAX_HELD_PER_SENDER: usize = 10;
/// A held invitation whose day lies this long behind asks for nothing any more.
const STALE_AFTER_MS: f64 = 2.0 * 86_400_000.0;

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `calendarInviteDigest(facts)` (`facts` as JSON text).
    Digest { facts: String },
    /// TS `loadHeldCalendarInvites(now)`, as JSON text.
    Held { now: f64, answers: Option<Value> },
    /// TS `heldCalendarInvite(eventId)`: the entry as JSON text, or null.
    HeldOne { event: String, now: f64, answers: Option<Value> },
    /// TS `loadOutbox()`, as JSON text.
    Outbox,
    /// TS `loadInbox()`, as JSON text.
    Inbox,
    /// TS `loadVisibleSpaceIds()` (`selfDetermined` as card 4 answered).
    VisibleSpaces { self_determined: bool },
    /// TS `filterBySpaceFilter(items, filter)`: the positions kept.
    SpaceFilter { space_ids: Vec<Value>, filter: Option<Vec<String>> },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `holdCalendarInviteForGuardian` up to asking the guardians:
    /// `{result: "no"|"same"|"held", entry, undo}` — `undo` is what the web
    /// writes back (`restore`) when the question did not get into the queue.
    Hold { facts: String, name: String, group: Option<String>, record: Option<String>, now: f64, answers: Option<Value> },
    /// The held list put back (`save(prev ? list : rest)`).
    Restore { list: String },
    /// TS `releaseHeldCalendarInvite(eventId)`.
    Release { event: String, now: f64, answers: Option<Value> },
    /// TS `saveOutbox(items)` / `saveInbox(items)` (`items` as JSON text).
    SaveOutbox { items: String },
    SaveInbox { items: String },
    /// TS `addOutboxEntry(proposal)`: the entry as JSON text.
    AddOutbox { proposal: String },
    /// TS `setOutboxStatus(id, status, declineNote)` with the time the web drew.
    SetStatus { id: String, status: String, note: Option<String>, at: String },
    /// TS `addInboxEntry(proposal)` with the time the web drew.
    AddInbox { proposal: String, at: String },
    /// TS `removeInboxEntry(id)`.
    RemoveInbox { id: String },
    /// TS `saveVisibleSpaceIds(ids)`: `{written}` — the web sends its event then.
    SaveVisibleSpaces { ids: Option<Vec<String>> },
}

fn nums(m: &mut Members) -> Result<(f64, Option<Value>), String> {
    Ok((m.number("now")?, m.opt_value("answers")?))
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "child calendar question")?;
        let out = match q.as_str() {
            "digest" => Query::Digest { facts: m.string("facts")? },
            "held" => {
                let (now, answers) = nums(&mut m)?;
                Query::Held { now, answers }
            }
            "heldOne" => {
                let event = m.string("event")?;
                let (now, answers) = nums(&mut m)?;
                Query::HeldOne { event, now, answers }
            }
            "outbox" => Query::Outbox,
            "inbox" => Query::Inbox,
            "visibleSpaces" => Query::VisibleSpaces { self_determined: m.bool("selfDetermined")? },
            "spaceFilter" => {
                let space_ids = m.list("spaceIds")?;
                let filter = match m.opt_value("filter")? {
                    None | Some(Value::Null) => None,
                    Some(Value::Array(a)) => Some(a.into_iter().map(|x| match x {
                        Value::String(s) => Ok(s),
                        _ => Err("child calendar question: a filter entry is no text".to_string()),
                    }).collect::<Result<_, _>>()?),
                    Some(_) => return Err("child calendar question: `filter` is no list".into()),
                };
                Query::SpaceFilter { space_ids, filter }
            }
            other => return Err(format!("child calendar question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "child calendar action")?;
        let out = match op.as_str() {
            "hold" => Action::Hold {
                facts: m.string("facts")?,
                name: m.string("name")?,
                group: m.opt_string("group")?,
                record: m.opt_string("record")?,
                now: m.number("now")?,
                answers: m.opt_value("answers")?,
            },
            "restore" => Action::Restore { list: m.string("list")? },
            "release" => {
                let event = m.string("event")?;
                let (now, answers) = nums(&mut m)?;
                Action::Release { event, now, answers }
            }
            "saveOutbox" => Action::SaveOutbox { items: m.string("items")? },
            "saveInbox" => Action::SaveInbox { items: m.string("items")? },
            "addOutbox" => Action::AddOutbox { proposal: m.string("proposal")? },
            "setStatus" => Action::SetStatus { id: m.string("id")?, status: m.string("status")?, note: m.opt_string("note")?, at: m.string("at")? },
            "addInbox" => Action::AddInbox { proposal: m.string("proposal")?, at: m.string("at")? },
            "removeInbox" => Action::RemoveInbox { id: m.string("id")? },
            "saveVisibleSpaces" => Action::SaveVisibleSpaces {
                ids: match m.opt_value("ids")? {
                    None | Some(Value::Null) => None,
                    Some(Value::Array(a)) => Some(a.into_iter().map(|x| match x {
                        Value::String(s) => Ok(s),
                        _ => Err("child calendar action: an id is no text".to_string()),
                    }).collect::<Result<_, _>>()?),
                    Some(_) => return Err("child calendar action: `ids` is no list".into()),
                },
            },
            other => return Err(format!("child calendar action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

fn parse_text(t: &str) -> Result<Jv, CoreError> {
    Jv::parse(t).ok_or_else(|| CoreError::Format("child calendar: not JSON".into()))
}

// ── The held invitations (4175) ─────────────────────────────────────────────

/// `f.k ?? d`.
fn or<'a>(f: &'a Jv, k: &str, d: Jv) -> Jv {
    match f.get(k) {
        None | Some(Jv::Null) => d,
        Some(v) => v.clone(),
    }
}

/// TS `calendarInviteDigest`: SHA-256 over the canonical array, lower-case hex.
fn digest(f: &Jv) -> String {
    let canonical = Jv::Arr(vec![
        or(f, "eventId", Jv::Null),
        or(f, "title", Jv::Null),
        or(f, "date", Jv::Null),
        or(f, "startTime", Jv::s("")),
        or(f, "duration", Jv::s("")),
        or(f, "customDurationMinutes", Jv::Num(0.0)),
        or(f, "endDate", Jv::s("")),
        or(f, "address", Jv::s("")),
        or(f, "organizerDeviceId", Jv::Null),
    ]);
    // `undefined` members of an array are written `null`, as `JSON.stringify` does.
    hex(&sha256(&[canonical.text().as_bytes()]))
}

/// `String(v)` as a template literal writes it (`undefined` for a missing member).
fn template_text(v: Option<&Jv>) -> String {
    match v {
        None => "undefined".into(),
        Some(v) => crate::js::js_string(&v.to_value()),
    }
}

/// TS `isStale(h, now)`: the end of `endDate || date` (local time, the
/// platform's `Date.parse`) lies more than two days back.
fn is_stale(ask: &mut Ask, h: &Jv, now: f64) -> bool {
    let day = match h.get("endDate") {
        Some(e) if e.truthy() => Some(e),
        _ => h.get("date"),
    };
    let text = format!("{}T23:59:59", template_text(day));
    let last = ask.date_parse(&text.encode_utf16().collect::<Vec<u16>>()).unwrap_or(f64::NAN);
    last.is_finite() && now - last > STALE_AFTER_MS
}

/// TS `loadHeldCalendarInvites(now)` (the store with its shelf, as `readLocalList`).
fn held(cx: &Context, ask: &mut Ask, now: f64) -> Vec<Jv> {
    let raw = cx.store.get(&keys::AREGOLAND_CALENDAR_INVITES_HELD).ok().flatten().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default();
    let list = if raw.is_empty() { Vec::new() } else {
        match Jv::parse(&raw) {
            Some(Jv::Arr(a)) => a,
            _ => Vec::new(),
        }
    };
    list.into_iter()
        .filter(|h| h.truthy() && h.get("eventId").is_some_and(|e| e.as_str().is_some()) && h.get("digest").is_some_and(|d| d.as_str().is_some()))
        .filter(|h| !is_stale(ask, h, now))
        .collect()
}

/// TS `writeLocalList`: an empty list is dropped; `true` when stored.
fn save_held(cx: &Context, list: &[Jv]) -> bool {
    if list.is_empty() {
        let _ = cx.store.remove(&keys::AREGOLAND_CALENDAR_INVITES_HELD);
        return true;
    }
    cx.store.put(&keys::AREGOLAND_CALENDAR_INVITES_HELD, Jv::Arr(list.to_vec()).text().as_bytes()).is_ok()
}

fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    }
}

#[allow(clippy::too_many_arguments)]
fn hold(cx: &Context, ask: &mut Ask, facts: &Jv, name: &Jv, group: Option<&str>, record: Option<&Jv>, now: f64) -> Run<Value> {
    let no = json!({ "result": "no" });
    if !facts.get("eventId").is_some_and(Jv::truthy) || !facts.get("organizerDeviceId").is_some_and(Jv::truthy) || is_stale(ask, facts, now) {
        ask.check()?;
        return Ok(no);
    }
    let d = digest(facts);
    let list = held(cx, ask, now);
    ask.check()?;
    let prev = list.iter().find(|h| same(h.get("eventId"), facts.get("eventId"))).cloned();
    if let Some(p) = &prev {
        if !same(p.get("organizerDeviceId"), facts.get("organizerDeviceId")) {
            return Ok(no);
        }
        if p.get("digest").is_some_and(|x| x.is_str(&d)) {
            return Ok(json!({ "result": "same" }));
        }
    }
    let rest: Vec<Jv> = list.iter().filter(|h| !same(h.get("eventId"), facts.get("eventId"))).cloned().collect();
    if prev.is_none()
        && (rest.len() >= MAX_HELD || rest.iter().filter(|h| same(h.get("organizerDeviceId"), facts.get("organizerDeviceId"))).count() >= MAX_HELD_PER_SENDER)
    {
        return Ok(no);
    }
    let mut entry = facts.spread();
    entry.set("organizerName", name.clone());
    if let Some(g) = group.filter(|g| !g.is_empty()) {
        entry.set("groupName", Jv::s(g));
    }
    // `record: undefined` is left out when written.
    if let Some(r) = record {
        entry.set("record", r.clone());
    }
    entry.set("digest", Jv::s(&d));
    entry.set("heldAt", Jv::Num(now));
    let entry = Jv::Obj(entry);
    let mut next = rest.clone();
    next.push(entry.clone());
    if !save_held(cx, &next) {
        return Ok(no);
    }
    let undo = if prev.is_some() { list } else { rest };
    Ok(json!({ "result": "held", "entry": entry.text(), "undo": Jv::Arr(undo).text() }))
}

// ── The proposals (1083) ────────────────────────────────────────────────────

/// The stored list with a write the store refused (6912: past it, the next
/// save lost a shelved proposal), `[]` when it does not read.
fn raw_list(cx: &Context, key: &crate::doors::LocalKey) -> Jv {
    let raw = cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok());
    match raw {
        None => Jv::Arr(Vec::new()),
        Some(t) => Jv::parse(&t).unwrap_or(Jv::Arr(Vec::new())),
    }
}

/// `writeLocal(KEY, JSON.stringify(items))`.
fn write(cx: &Context, key: &crate::doors::LocalKey, v: &Jv) {
    let _ = cx.store.put(key, v.text().as_bytes());
}

/// `list.push(…)` / `list.findIndex(…)` on what the store held: anything but
/// a list throws, as it did.
fn as_list(v: Jv, what: &str) -> Result<Vec<Jv>, CoreError> {
    match v {
        Jv::Arr(a) => Ok(a),
        _ => Err(type_error(&format!("list.{what} is not a function"))),
    }
}

fn proposal_id_is(e: &Jv, id: &str) -> Result<bool, CoreError> {
    Ok(e.prop("proposalId")?.is_some_and(|p| p.is_str(id)))
}

fn add_outbox(cx: &Context, proposal: &Jv) -> Result<Value, CoreError> {
    let mut list = as_list(raw_list(cx, &keys::AREGOLAND_CALENDAR_PROPOSALS_OUTBOX), "push")?;
    let mut entry = proposal.spread();
    entry.set("status", Jv::s("pending"));
    let entry = Jv::Obj(entry);
    list.push(entry.clone());
    write(cx, &keys::AREGOLAND_CALENDAR_PROPOSALS_OUTBOX, &Jv::Arr(list));
    Ok(json!(entry.text()))
}

fn set_status(cx: &Context, id: &str, status: &str, note: Option<&str>, at: &str) -> Result<Value, CoreError> {
    let mut list = as_list(raw_list(cx, &keys::AREGOLAND_CALENDAR_PROPOSALS_OUTBOX), "findIndex")?;
    let mut idx = None;
    for (i, e) in list.iter().enumerate() {
        if proposal_id_is(e, id)? {
            idx = Some(i);
            break;
        }
    }
    let Some(i) = idx else { return Ok(Value::Null) };
    let mut next = list[i].spread();
    next.set("status", Jv::s(status));
    next.set("resolvedAt", Jv::s(at));
    // `declineNote: undefined` drops the member when written.
    match note {
        Some(n) => next.set("declineNote", Jv::s(n)),
        None => {
            next.remove("declineNote");
        }
    }
    list[i] = Jv::Obj(next);
    let entry = list[i].clone();
    write(cx, &keys::AREGOLAND_CALENDAR_PROPOSALS_OUTBOX, &Jv::Arr(list));
    Ok(json!(entry.text()))
}

fn add_inbox(cx: &Context, proposal: &Jv, at: &str) -> Result<Value, CoreError> {
    let mut list = as_list(raw_list(cx, &keys::AREGOLAND_CALENDAR_PROPOSALS_INBOX), "findIndex")?;
    let id = proposal.get("proposalId").cloned();
    let mut existing = None;
    for (i, e) in list.iter().enumerate() {
        if same(e.prop("proposalId")?, id.as_ref()) {
            existing = Some(i);
            break;
        }
    }
    let mut entry = proposal.spread();
    entry.set("receivedAt", Jv::s(at));
    entry.set("resolved", Jv::Bool(false));
    let entry = Jv::Obj(entry);
    match existing {
        Some(i) => list[i] = entry.clone(),
        None => list.push(entry.clone()),
    }
    write(cx, &keys::AREGOLAND_CALENDAR_PROPOSALS_INBOX, &Jv::Arr(list));
    Ok(json!(entry.text()))
}

fn remove_inbox(cx: &Context, id: &str) -> Result<Value, CoreError> {
    let list = as_list(raw_list(cx, &keys::AREGOLAND_CALENDAR_PROPOSALS_INBOX), "filter")?;
    let mut keep = Vec::new();
    for e in list {
        if !proposal_id_is(&e, id)? {
            keep.push(e);
        }
    }
    write(cx, &keys::AREGOLAND_CALENDAR_PROPOSALS_INBOX, &Jv::Arr(keep));
    Ok(Value::Null)
}

/// `JSON.parse(localStorage.getItem(CHILD_SETTINGS_KEY) ?? "{}")`; `None` when it does not read.
fn settings(cx: &Context) -> Option<Jv> {
    settings_of(cx.store.get_committed(&keys::AREGOLAND_CHILD_SETTINGS).ok().flatten())
}

/// What a save builds on, with a refused write waiting on the shelf (6916):
/// else it drops another setting the full store did not take.
fn settings_to_save(cx: &Context) -> Option<Jv> {
    settings_of(cx.store.get(&keys::AREGOLAND_CHILD_SETTINGS).ok().flatten())
}

fn settings_of(raw: Option<Vec<u8>>) -> Option<Jv> {
    match raw.and_then(|b| String::from_utf8(b).ok()) {
        None => Some(Jv::Obj(Jv::obj())),
        Some(t) => Jv::parse(&t),
    }
}

/// TS `loadVisibleSpaceIds`: none from 12 on; only a list, only its texts.
fn visible_spaces(cx: &Context, self_determined: bool) -> Value {
    if self_determined {
        return Value::Null;
    }
    let Some(s) = settings(cx) else { return Value::Null };
    // `settings.visibleSpaceIds` of `null` throws — caught: no list.
    if matches!(s, Jv::Null) {
        return Value::Null;
    }
    match s.get("visibleSpaceIds") {
        Some(Jv::Arr(a)) => Value::Array(a.iter().filter(|x| x.as_str().is_some()).map(Jv::to_value).collect()),
        _ => Value::Null,
    }
}

/// TS `saveVisibleSpaceIds` (strict mode): an object gets the member set or
/// taken; a list is written as it was (`JSON.stringify` writes no member
/// beside its items); `null` throws on either and a text, number or boolean
/// throws on a set — caught, nothing written.
fn save_visible_spaces(cx: &Context, ids: Option<&[String]>) -> Value {
    let Some(s) = settings_to_save(cx) else { return json!({ "written": false }) };
    let next = match s {
        Jv::Null => return json!({ "written": false }),
        Jv::Obj(mut o) => {
            match ids {
                None => {
                    o.remove("visibleSpaceIds");
                }
                Some(list) => o.set("visibleSpaceIds", Jv::Arr(list.iter().map(|x| Jv::s(x)).collect())),
            }
            Jv::Obj(o)
        }
        a @ Jv::Arr(_) => a,
        other => {
            if ids.is_some() {
                return json!({ "written": false });
            }
            other
        }
    };
    write(cx, &keys::AREGOLAND_CHILD_SETTINGS, &next);
    json!({ "written": true })
}

/// TS `filterBySpaceFilter`: `null` keeps all; else the items whose `spaceId` the filter names.
fn space_filter(space_ids: &[Value], filter: Option<&[String]>) -> Value {
    let keep: Vec<usize> = match filter {
        None => (0..space_ids.len()).collect(),
        Some(f) => space_ids.iter().enumerate().filter(|(_, s)| s.as_str().is_some_and(|s| f.iter().any(|x| x == s))).map(|(i, _)| i).collect(),
    };
    json!(keep)
}

fn halted<T>(ask: Ask, r: Run<T>, f: impl FnOnce(T) -> Value) -> Result<Value, CoreError> {
    ask.finish(r.map(f))
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Digest { facts } => json!(digest(&parse_text(&facts)?)),
        Query::Held { now, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let list = held(cx, &mut ask, now);
            return halted(ask, Ok(()), |_| json!(Jv::Arr(list).text()));
        }
        Query::HeldOne { event, now, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let one = held(cx, &mut ask, now).into_iter().find(|h| h.get("eventId").is_some_and(|e| e.is_str(&event)));
            return halted(ask, Ok(()), |_| one.map_or(Value::Null, |h| json!(h.text())));
        }
        Query::Outbox => json!(raw_list(cx, &keys::AREGOLAND_CALENDAR_PROPOSALS_OUTBOX).text()),
        Query::Inbox => json!(raw_list(cx, &keys::AREGOLAND_CALENDAR_PROPOSALS_INBOX).text()),
        Query::VisibleSpaces { self_determined } => visible_spaces(cx, self_determined),
        Query::SpaceFilter { space_ids, filter } => space_filter(&space_ids, filter.as_deref()),
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let answer = match a {
        Action::Hold { facts, name, group, record, now, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let (facts, name) = (parse_text(&facts)?, parse_text(&name)?);
            let record = record.as_deref().map(parse_text).transpose()?;
            let r = hold(cx, &mut ask, &facts, &name, group.as_deref(), record.as_ref(), now);
            ask.finish(r)?
        }
        Action::Restore { list } => {
            let list = match parse_text(&list)? {
                Jv::Arr(a) => a,
                _ => return Err(CoreError::Format("child calendar: `list` is no list".into())),
            };
            json!(save_held(cx, &list))
        }
        Action::Release { event, now, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let list = held(cx, &mut ask, now);
            let r: Run<Value> = (|| {
                ask.check()?;
                let rest: Vec<Jv> = list.iter().filter(|h| !h.get("eventId").is_some_and(|e| e.is_str(&event))).cloned().collect();
                if rest.len() != list.len() {
                    save_held(cx, &rest);
                }
                Ok(Value::Null)
            })();
            ask.finish(r)?
        }
        Action::SaveOutbox { items } => {
            write(cx, &keys::AREGOLAND_CALENDAR_PROPOSALS_OUTBOX, &parse_text(&items)?);
            Value::Null
        }
        Action::SaveInbox { items } => {
            write(cx, &keys::AREGOLAND_CALENDAR_PROPOSALS_INBOX, &parse_text(&items)?);
            Value::Null
        }
        // A proposal the store refused was neither made nor received (4477aeq).
        Action::AddOutbox { proposal } => {
            let before = cx.store.refusals();
            let entry = add_outbox(cx, &parse_text(&proposal)?)?;
            cx.kept(before, entry)?
        }
        Action::SetStatus { id, status, note, at } => set_status(cx, &id, &status, note.as_deref(), &at)?,
        Action::AddInbox { proposal, at } => {
            let before = cx.store.refusals();
            let entry = add_inbox(cx, &parse_text(&proposal)?, &at)?;
            cx.kept(before, entry)?
        }
        Action::RemoveInbox { id } => remove_inbox(cx, &id)?,
        Action::SaveVisibleSpaces { ids } => save_visible_spaces(cx, ids.as_deref()),
    };
    Ok((answer, false))
}
