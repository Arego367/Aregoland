//! House chat unread mark and the report that travels on its own, slice c
//! (card 6 6.141 part 7c, 4014c) — `space-chat-unread.ts` and
//! `space-report-send.ts`.
//!
//! * **The read marks** `aregoland_space_chat_read` (873u): until when this
//!   device has read a channel. Only forwards — an older mark never
//!   overwrites a newer one; a time from the author's clock counts at most
//!   ten minutes ahead, and a stored mark beyond that (written before the
//!   clamp) is overwritten, not kept.
//! * **Something unseen:** a known gap first (1646bg: „have I seen
//!   everything?" — a gap in the middle is a no as much as something new on
//!   top), then the time of the newest post this device has against the mark,
//!   then that of a newer one a member spoke of (`heardAt`) — unless its
//!   author may not write there any more: that post never comes (7197k). A
//!   channel without a mark is seeded with its first known time rather than
//!   lit; a channel time far ahead says nothing until a real one replaces it.
//! * **The gap marker** `aregoland_space_chat_gap`: set or cleared only with
//!   an answer that really came; both go when a channel or house goes.
//! * **The report message** (2961ax): one report per message, its
//!   `versionMeta` stale on purpose so an app without the kind rejects it —
//!   the sent form; and a received one taken into the house store: the sender
//!   and I in the roster, every report naming this house, a named reporter the
//!   sender's own account (an anonymous one names nobody), at most 20, only
//!   reports for my roles (the merge of `sync/merges.rs`).
//!
//! * **The answer and the resends** (5999): the server relays a report live
//!   only and says „taken" whether or not the recipient got it; a member
//!   with a soft block has no full sync to heal a missed frame. So every
//!   report sent is parked here (`aregoland_space_report_pending`) per
//!   recipient device until that device answers (`space-report-ack`, the ids
//!   it holds — sent by the recipient, counted only from a device the report
//!   is still waited on by), the house is gone here, or seven days passed.
//!   The resend gaps grow: 10 s, 20 s, 60 s, then 5 min doubling up to an
//!   hour. The receiver takes a report once (by id), so a resend changes
//!   nothing there but the answer.
//!
//! `Date.parse` of a time not in ISO form is asked of the web (`dateParse`);
//! the event after a taken report and the sending stay on the web.

use super::chat_post::{member_of, members, writes};
use super::js;
use super::roles::{Run, Stop, S};
use super::room_tasks::space;
use super::sync::ask::{iso_of, Halt};
use super::sync::members::{self as mb, dot, truthy};
use crate::cards::cooking::jsx::Lit;
use crate::cards::dashboard::{read_local, write_local};
use crate::cards::people::js::number;
use crate::cards::people::js as pjs;
use crate::doors::{keys, LocalKey};
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 16] = [
    "markChannelRead", "channelReadAt", "channelHasUnseen", "seedChannelRead", "countUnseenChannels", "noteChannelGap", "channelHasGap",
    "forgetChannelRead", "isSpaceReportMessage", "spaceReportMessage", "applyIncomingSpaceReportRecord",
    "isSpaceReportAckMessage", "spaceReportAck", "parkReportSend", "applyIncomingSpaceReportAck", "planReportResends",
];
pub const WRITERS: [&str; 8] = [
    "markChannelRead", "seedChannelRead", "noteChannelGap", "forgetChannelRead", "applyIncomingSpaceReportRecord",
    "parkReportSend", "applyIncomingSpaceReportAck", "planReportResends",
];

/// How far ahead of now a time may lie before it says nothing.
pub const MAX_FUTURE_SKEW_MS: f64 = 10.0 * 60.0 * 1000.0;
/// More reports in one message are not taken.
pub const SPACE_REPORT_MESSAGE_MAX: f64 = 20.0;

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

/// `JSON.parse(readLocal(key) ?? "{}")` as a plain object, `{}` for anything else.
fn read_map(r: &Run, key: &LocalKey) -> Jv {
    match read_local(r.cx, key).map(|t| Jv::parse(&t)) {
        None => Jv::Obj(Jv::obj()),
        Some(Some(v @ Jv::Obj(_))) => v,
        Some(_) => Jv::Obj(Jv::obj()),
    }
}

/// A write of an op that may still be waiting for an answer: only in the last round.
fn write(r: &Run, key: &LocalKey, v: &Jv) -> bool {
    if !r.write || r.ask.needs() {
        return true;
    }
    write_local(r.cx, key, &v.text())
}

/// `Date.parse(String(v))` — `NaN` as `None`.
fn parse(r: &mut Run, v: Option<&Jv>) -> Option<f64> {
    r.ask.date_parse(&js::string_of(v))
}

/// `clampToNow(ms)`.
fn clamp(ms: Option<f64>, now: f64) -> Option<f64> {
    ms.map(|m| m.min(now + MAX_FUTURE_SKEW_MS))
}

fn key(v: Option<&Jv>) -> String {
    crate::jsv::jv::lossy(&js::string_of(v))
}

fn mark(r: &mut Run, ch: Option<&Jv>, up_to: Option<&Jv>) -> S<()> {
    if !truthy(ch) {
        return Ok(());
    }
    let k = key(ch);
    let mut map = read_map(r, &keys::AREGOLAND_SPACE_CHAT_READ);
    let now = r.at;
    let parsed = if truthy(up_to) { parse(r, up_to) } else { None };
    let next_ms = clamp(parsed, now).unwrap_or(now);
    let prev = map.get(&k).cloned();
    let prev_ms = if truthy(prev.as_ref()) { parse(r, prev.as_ref()) } else { None };
    if prev_ms.is_some_and(|p| p <= now + MAX_FUTURE_SKEW_MS && p >= next_ms) {
        return Ok(());
    }
    js::assign(&mut map, &k, iso_of(next_ms))?;
    write(r, &keys::AREGOLAND_SPACE_CHAT_READ, &map);
    Ok(())
}

fn read_at(r: &mut Run, ch: Option<&Jv>) -> f64 {
    let raw = read_map(r, &keys::AREGOLAND_SPACE_CHAT_READ).get(&key(ch)).cloned();
    let ms = if truthy(raw.as_ref()) { parse(r, raw.as_ref()) } else { None };
    clamp(ms, r.at).unwrap_or(0.0)
}

fn has_gap(r: &Run, ch: Option<&Jv>) -> bool {
    truthy(ch) && truthy(read_map(r, &keys::AREGOLAND_SPACE_CHAT_GAP).get(&key(ch)))
}

fn unseen(r: &mut Run, channel: Option<&Jv>) -> S<bool> {
    let id = match channel {
        None | Some(Jv::Null) => None,
        c => dot(c, "id")?,
    };
    if !truthy(id.as_ref()) {
        return Ok(false);
    }
    if has_gap(r, id.as_ref()) {
        return Ok(true);
    }
    let read = read_at(r, id.as_ref());
    if read == 0.0 {
        return Ok(false);
    }
    let last = dot(channel, "lastMessageTime")?;
    if newer(r, last.as_ref(), read) {
        return Ok(true);
    }
    let heard = dot(channel, "heardAt")?;
    Ok(newer(r, heard.as_ref(), read) && may_come(r, channel.unwrap())?)
}

/// A time beyond the mark; one far ahead says nothing.
fn newer(r: &mut Run, at: Option<&Jv>, read: f64) -> bool {
    truthy(at) && parse(r, at).is_some_and(|t| t > read && t <= r.at + MAX_FUTURE_SKEW_MS)
}

/// Can the post a member spoke of still come here? Not from somebody who may
/// no longer write in the channel: no way takes it in then. Without its
/// author's name, or without the house, nothing speaks against it.
fn may_come(r: &Run, channel: &Jv) -> S<bool> {
    let by = dot(Some(channel), "heardBy")?;
    if !truthy(by.as_ref()) {
        return Ok(true);
    }
    let Some(house) = space(r, dot(Some(channel), "spaceId")?.as_ref())? else { return Ok(true) };
    Ok(match member_of(&members(&house)?, by.as_ref())? {
        Some(m) => writes(&m, channel)?,
        None => false,
    })
}

/// The channels of `seedChannelRead` / `countUnseenChannels`: `!channels?.length` is none.
fn channels_of(v: Option<&Jv>) -> S<Vec<Jv>> {
    let some = match v {
        None | Some(Jv::Null) => false,
        c => number(dot(c, "length")?.as_ref()) > 0.0,
    };
    if !some {
        return Ok(Vec::new());
    }
    Ok(js::iterate(v.unwrap())?)
}

fn seed(r: &mut Run, channels: Option<&Jv>) -> S<()> {
    let list = channels_of(channels)?;
    if list.is_empty() {
        return Ok(());
    }
    let mut map = read_map(r, &keys::AREGOLAND_SPACE_CHAT_READ);
    let mut changed = false;
    for ch in &list {
        let id = match ch {
            Jv::Null => None,
            c => dot(Some(c), "id")?,
        };
        if !truthy(id.as_ref()) || truthy(map.get(&key(id.as_ref()))) {
            continue;
        }
        let last = match ch {
            Jv::Null => None,
            c => mb::newest_post(c)?.0,
        };
        let at = if truthy(last.as_ref()) { clamp(parse(r, last.as_ref()), r.at) } else { None };
        js::assign(&mut map, &key(id.as_ref()), iso_of(at.unwrap_or(r.at)))?;
        changed = true;
    }
    if changed {
        write(r, &keys::AREGOLAND_SPACE_CHAT_READ, &map);
    }
    Ok(())
}

fn count(r: &mut Run, channels: Option<&Jv>) -> S<f64> {
    let mut n = 0.0;
    for ch in channels_of(channels)? {
        if unseen(r, Some(&ch))? {
            n += 1.0;
        }
    }
    Ok(n)
}

fn note_gap(r: &Run, ch: Option<&Jv>, gap: Option<&Jv>) -> S<()> {
    if !truthy(ch) {
        return Ok(());
    }
    let k = key(ch);
    let mut set = read_map(r, &keys::AREGOLAND_SPACE_CHAT_GAP);
    let held = truthy(set.get(&k));
    if matches!(gap, Some(Jv::Bool(b)) if *b == held) {
        return Ok(());
    }
    if truthy(gap) {
        js::assign(&mut set, &k, Jv::Bool(true))?;
    } else {
        js::delete(&mut set, &k)?;
    }
    write(r, &keys::AREGOLAND_SPACE_CHAT_GAP, &set);
    Ok(())
}

fn forget(r: &Run, ids: Option<&Jv>) -> S<()> {
    let ids = channels_of(ids)?;
    if ids.is_empty() {
        return Ok(());
    }
    for k in [&keys::AREGOLAND_SPACE_CHAT_READ, &keys::AREGOLAND_SPACE_CHAT_GAP] {
        let mut map = read_map(r, k);
        let mut changed = false;
        for id in &ids {
            let name = key(Some(id));
            if truthy(map.get(&name)) {
                js::delete(&mut map, &name)?;
                changed = true;
            }
        }
        if changed {
            write(r, k, &map);
        }
    }
    Ok(())
}

// ── the report ──────────────────────────────────────────────────────────────

fn is_report(p: Option<&Jv>) -> S<bool> {
    let Some(p) = p.filter(|v| v.truthy() && matches!(v, Jv::Obj(_) | Jv::Arr(_))) else { return Ok(false) };
    Ok(matches!(dot(Some(p), "kind")?, Some(Jv::Str(t)) if t == u16s("space-report")) && matches!(dot(Some(p), "reports")?, Some(Jv::Arr(_))))
}

/// `STALE_VERSION_META`: malformed on purpose.
fn stale_meta() -> Jv {
    let mut o = Lit::new();
    o.set("version", Some(Jv::Num(-1.0))).set("lastChangedBy", Some(s(""))).set("lastChangedRole", Some(s("guest"))).set("lastChangedAt", Some(s("")));
    o.done()
}

fn message(space: Option<Jv>, report: Option<Jv>) -> Jv {
    let mut o = Lit::new();
    o.set("kind", Some(s("space-report")))
        .set("space_id", space)
        .set("reports", Some(Jv::Arr(vec![report.unwrap_or(Jv::Null)])))
        .set("versionMeta", Some(stale_meta()));
    o.done()
}

fn halt(e: Halt) -> Stop {
    match e {
        Halt::Err(e) => Stop::Err(e),
    }
}

/// `applyIncomingSpaceReportRecord(message, envelopeSpaceId, senderId, myDeviceId)`: the reports taken.
fn apply(r: &Run, msg: Option<&Jv>, env: Option<&Jv>, sender: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let none = || Ok(Jv::Arr(Vec::new()));
    if !truthy(sender) || !truthy(me) {
        return none();
    }
    let same = |a: Option<&Jv>, b: Option<&Jv>| match (a, b) {
        (Some(a), Some(b)) => a.strict_eq(b),
        (None, None) => true,
        _ => false,
    };
    if !same(dot(msg, "space_id")?.as_ref(), env) {
        return none();
    }
    let reports = dot(msg, "reports")?;
    if number(dot(reports.as_ref(), "length")?.as_ref()) > SPACE_REPORT_MESSAGE_MAX {
        return none();
    }
    let mut spaces = match read_local(r.cx, &keys::AREGOLAND_SPACES).unwrap_or_else(|| "[]".into()).as_str() {
        t => match Jv::parse(t) {
            Some(Jv::Arr(a)) => a,
            Some(_) => Vec::new(),
            None => return none(),
        },
    };
    let mut idx = None;
    for (i, sp) in spaces.iter().enumerate() {
        let id = match sp {
            Jv::Null => None,
            v => dot(Some(v), "id")?,
        };
        if same(id.as_ref(), env) {
            idx = Some(i);
            break;
        }
    }
    let Some(idx) = idx else { return none() };
    let space = spaces[idx].clone();
    let members = match dot(Some(&space), "members")? {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        v => v.unwrap(),
    };
    let Some(from) = mb::find(Some(&members), sender)? else { return none() };
    if mb::find(Some(&members), me)?.is_none() {
        return none();
    }
    let from_id = dot(Some(&from), "deviceId")?;
    let mut own = Vec::new();
    for rep in mb::elements(reports.as_ref())? {
        if !rep.truthy() || !matches!(rep, Jv::Obj(_) | Jv::Arr(_)) {
            continue;
        }
        if !same(dot(Some(rep), "spaceId")?.as_ref(), env) {
            continue;
        }
        let reporter = dot(Some(rep), "reporterId")?;
        let ok = match reporter {
            None => true,
            Some(_) => match mb::find(Some(&members), reporter.as_ref())? {
                Some(m) => same(dot(Some(&m), "deviceId")?.as_ref(), from_id.as_ref()),
                None => false,
            },
        };
        if ok {
            own.push(rep.clone());
        }
    }
    let local = dot(Some(&space), "reports")?;
    let merged = super::sync::merges::reports(local.as_ref(), Some(&Jv::Arr(own)), me, dot(Some(&space), "members")?.as_ref()).map_err(halt)?;
    let added = merged.get("added").cloned().unwrap_or(Jv::Arr(Vec::new()));
    if matches!(&added, Jv::Arr(a) if a.is_empty()) {
        return none();
    }
    let mut next = Lit::new();
    next.spread(Some(&space));
    next.set("reports", merged.get("reports").cloned());
    spaces[idx] = next.done();
    if r.write && !r.ask.needs() && !write_local(r.cx, &keys::AREGOLAND_SPACES, &Jv::Arr(spaces).text()) {
        return none();
    }
    Ok(added)
}

// ── the answer and the resends (5999) ───────────────────────────────────────

/// How long a sent report is resent while no answer comes.
pub const REPORT_RESEND_KEEP_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;
/// More parked sends than this: the oldest goes (one sheet parks one).
pub const REPORT_PENDING_MAX: usize = 50;
const ACK_KIND: &str = "space-report-ack";

/// The gap before the resend after `tries` sends: 10 s, 20 s, 60 s, then
/// 5 min doubling up to an hour.
pub fn report_resend_gap(tries: f64) -> f64 {
    let t = if tries.is_finite() && tries > 0.0 { tries.floor() } else { 0.0 };
    match t as i64 {
        0 => 10_000.0,
        1 => 20_000.0,
        2 => 60_000.0,
        n => (300_000.0 * 2f64.powi(((n - 3).min(10)) as i32)).min(3_600_000.0),
    }
}

/// `isSpaceReportAckMessage(payload)`: kind, a house id, at most 20 report ids.
fn is_ack(p: Option<&Jv>) -> bool {
    let Some(p) = p.filter(|p| p.is_obj()) else { return false };
    p.get("kind").is_some_and(|k| k.is_str(ACK_KIND))
        && matches!(p.get("space_id"), Some(Jv::Str(t)) if !t.is_empty())
        && matches!(p.get("report_ids"), Some(Jv::Arr(a)) if !a.is_empty() && a.len() as f64 <= SPACE_REPORT_MESSAGE_MAX && a.iter().all(|x| matches!(x, Jv::Str(t) if !t.is_empty())))
}

/// The stored house of `env`, `None` when this device has none.
fn stored_space(r: &Run, env: Option<&Jv>) -> Option<Jv> {
    let Some(Jv::Arr(spaces)) = read_local(r.cx, &keys::AREGOLAND_SPACES).and_then(|t| Jv::parse(&t)) else { return None };
    let env = env?;
    spaces.into_iter().find(|sp| sp.get("id").is_some_and(|id| id.strict_eq(env)))
}

/// `spaceReportAck(message, envelopeSpaceId)`: the answer to a report message
/// — the ids of its reports this device holds in that house — or `null`.
fn ack_for(r: &Run, msg: Option<&Jv>, env: Option<&Jv>) -> S<Jv> {
    if !is_report(msg)? || !matches!(env, Some(Jv::Str(t)) if !t.is_empty()) {
        return Ok(Jv::Null);
    }
    if !msg.and_then(|m| m.get("space_id")).is_some_and(|s| s.strict_eq(env.unwrap())) {
        return Ok(Jv::Null);
    }
    let Some(space) = stored_space(r, env) else { return Ok(Jv::Null) };
    let held: Vec<Jv> = match space.get("reports") {
        Some(Jv::Arr(a)) => a.iter().filter_map(|x| x.get("id").cloned()).collect(),
        _ => Vec::new(),
    };
    let mut ids = Vec::new();
    if let Some(Jv::Arr(reports)) = msg.and_then(|m| m.get("reports")) {
        for rep in reports.iter().take(SPACE_REPORT_MESSAGE_MAX as usize) {
            if let Some(id @ Jv::Str(t)) = rep.get("id") {
                if !t.is_empty() && held.iter().any(|h| h.strict_eq(id)) && !ids.iter().any(|x: &Jv| x.strict_eq(id)) {
                    ids.push(id.clone());
                }
            }
        }
    }
    if ids.is_empty() {
        return Ok(Jv::Null);
    }
    let mut o = Lit::new();
    o.set("kind", Some(s(ACK_KIND))).set("space_id", env.cloned()).set("report_ids", Some(Jv::Arr(ids))).set("versionMeta", Some(stale_meta()));
    Ok(o.done())
}

/// The parked sends: entries with a house, a report id, a message and the
/// devices still waited on; `[]` for anything unreadable.
fn pending_sends(r: &Run) -> Vec<Jv> {
    let raw = pjs::read(r.cx, &keys::AREGOLAND_SPACE_REPORT_PENDING).unwrap_or_else(|| "[]".into());
    let Some(Jv::Arr(list)) = pjs::parse_stored(&raw) else { return Vec::new() };
    list.into_iter()
        .filter(|p| {
            matches!(p.get("spaceId"), Some(Jv::Str(_)))
                && matches!(p.get("reportId"), Some(Jv::Str(_)))
                && p.get("message").is_some_and(|m| m.is_obj())
                && matches!(p.get("waiting"), Some(Jv::Arr(_)))
        })
        .collect()
}

fn write_sends(r: &Run, list: Vec<Jv>) -> bool {
    if r.write && !r.ask.needs() {
        return pjs::write(r.cx, &keys::AREGOLAND_SPACE_REPORT_PENDING, &Jv::Arr(list).text());
    }
    true
}

fn num_of(v: Option<&Jv>) -> f64 {
    match v {
        Some(Jv::Num(n)) if n.is_finite() => *n,
        _ => 0.0,
    }
}

/// `parkReportSend(message, to)`: a report message just sent to `to` waits
/// for each device's answer. `true` = parked.
fn park(r: &Run, msg: Option<&Jv>, to: Option<&Jv>) -> S<bool> {
    if !is_report(msg)? {
        return Ok(false);
    }
    let msg = msg.unwrap();
    let (Some(space @ Jv::Str(_)), Some(Jv::Arr(reports))) = (msg.get("space_id"), msg.get("reports")) else { return Ok(false) };
    let Some(id @ Jv::Str(t)) = reports.first().and_then(|x| x.get("id")) else { return Ok(false) };
    if t.is_empty() {
        return Ok(false);
    }
    let mut waiting: Vec<Jv> = Vec::new();
    if let Some(Jv::Arr(a)) = to {
        for d in a {
            if matches!(d, Jv::Str(t) if !t.is_empty()) && !waiting.iter().any(|w| w.strict_eq(d)) {
                waiting.push(d.clone());
            }
        }
    }
    if waiting.is_empty() {
        return Ok(false);
    }
    let mut list = pending_sends(r);
    list.retain(|p| !p.get("reportId").is_some_and(|x| x.strict_eq(id)));
    let mut e = Jv::obj();
    e.set("spaceId", space.clone());
    e.set("reportId", id.clone());
    e.set("message", msg.clone());
    e.set("waiting", Jv::Arr(waiting));
    e.set("parkedAt", Jv::Num(r.at));
    e.set("tries", Jv::Num(0.0));
    e.set("nextAt", Jv::Num(r.at + report_resend_gap(0.0)));
    e.set("until", Jv::Num(r.at + REPORT_RESEND_KEEP_MS));
    list.push(Jv::Obj(e));
    while list.len() > REPORT_PENDING_MAX {
        list.remove(0);
    }
    Ok(write_sends(r, list))
}

/// `applyIncomingSpaceReportAck(msg, envelopeSpaceId, senderId)`: the
/// answering device is waited on no more for the ids it names, in that house
/// only. `true` = something changed.
fn apply_ack(r: &Run, msg: Option<&Jv>, env: Option<&Jv>, sender: Option<&Jv>) -> bool {
    if !is_ack(msg) || !matches!(sender, Some(Jv::Str(t)) if !t.is_empty()) {
        return false;
    }
    let (msg, sender) = (msg.unwrap(), sender.unwrap());
    let Some(env) = env.filter(|e| msg.get("space_id").is_some_and(|s| s.strict_eq(e))) else { return false };
    let Some(Jv::Arr(ids)) = msg.get("report_ids") else { return false };
    let mut changed = false;
    let mut list = pending_sends(r);
    for p in list.iter_mut() {
        if !p.get("spaceId").is_some_and(|x| x.strict_eq(env)) || !p.get("reportId").is_some_and(|x| ids.iter().any(|i| i.strict_eq(x))) {
            continue;
        }
        if let Jv::Obj(o) = p {
            if let Some(Jv::Arr(w)) = o.get_mut("waiting") {
                let before = w.len();
                w.retain(|d| !d.strict_eq(sender));
                changed |= w.len() != before;
            }
        }
    }
    if !changed {
        return false;
    }
    list.retain(|p| matches!(p.get("waiting"), Some(Jv::Arr(w)) if !w.is_empty()));
    write_sends(r, list)
}

/// `planReportResends()`: the sends due now (`{ message, to }` each, counted
/// as sent), the ended ones dropped (answered, house gone here, past seven
/// days), and `next` — when the next one is due, `null` when none waits.
fn plan_resends(r: &Run) -> Jv {
    let now = r.at;
    let list = pending_sends(r);
    let before = list.len();
    let mut keep = Vec::new();
    let mut due = Vec::new();
    let mut next: Option<f64> = None;
    let mut houses: Vec<(Jv, bool)> = Vec::new();
    let mut changed = false;
    for mut p in list {
        let ended = num_of(p.get("until")) <= now || !matches!(p.get("waiting"), Some(Jv::Arr(w)) if !w.is_empty());
        let space = p.get("spaceId").cloned().unwrap_or(Jv::Null);
        let have = match houses.iter().find(|(h, _)| h.strict_eq(&space)) {
            Some((_, b)) => *b,
            None => {
                let b = stored_space(r, Some(&space)).is_some();
                houses.push((space, b));
                b
            }
        };
        if ended || !have {
            continue;
        }
        let mut at = num_of(p.get("nextAt"));
        if at <= now {
            let tries = num_of(p.get("tries")) + 1.0;
            at = now + report_resend_gap(tries);
            let mut d = Lit::new();
            d.set("message", p.get("message").cloned()).set("to", p.get("waiting").cloned());
            due.push(d.done());
            if let Jv::Obj(o) = &mut p {
                o.set("tries", Jv::Num(tries));
                o.set("nextAt", Jv::Num(at));
            }
            changed = true;
        }
        next = Some(next.map_or(at, |n: f64| n.min(at)));
        keep.push(p);
    }
    if changed || keep.len() != before {
        write_sends(r, keep);
    }
    let mut o = Lit::new();
    o.set("due", Some(Jv::Arr(due))).set("next", Some(next.map_or(Jv::Null, Jv::Num)));
    o.done()
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "markChannelRead" => {
            let (ch, up) = (a("channelId")?, a("upTo")?);
            mark(r, ch.as_ref(), up.as_ref())?;
            return Ok(None);
        }
        "channelReadAt" => {
            let ch = a("channelId")?;
            Jv::Num(read_at(r, ch.as_ref()))
        }
        "channelHasUnseen" => {
            let ch = a("channel")?;
            Jv::Bool(unseen(r, ch.as_ref())?)
        }
        "seedChannelRead" => {
            let chs = a("channels")?;
            seed(r, chs.as_ref())?;
            return Ok(None);
        }
        "countUnseenChannels" => {
            let chs = a("channels")?;
            Jv::Num(count(r, chs.as_ref())?)
        }
        "noteChannelGap" => {
            let (ch, gap) = (a("channelId")?, a("hasGap")?);
            note_gap(r, ch.as_ref(), gap.as_ref())?;
            return Ok(None);
        }
        "channelHasGap" => Jv::Bool(has_gap(r, a("channelId")?.as_ref())),
        "forgetChannelRead" => {
            forget(r, a("channelIds")?.as_ref())?;
            return Ok(None);
        }
        "isSpaceReportMessage" => Jv::Bool(is_report(a("payload")?.as_ref())?),
        "spaceReportMessage" => {
            let (sp, rep) = (a("spaceId")?, a("report")?);
            message(sp, rep)
        }
        "applyIncomingSpaceReportRecord" => {
            let (msg, env, from, me) = (a("message")?, a("envelopeSpaceId")?, a("senderId")?, a("myDeviceId")?);
            apply(r, msg.as_ref(), env.as_ref(), from.as_ref(), me.as_ref())?
        }
        "isSpaceReportAckMessage" => Jv::Bool(is_ack(a("payload")?.as_ref())),
        "spaceReportAck" => {
            let (msg, env) = (a("message")?, a("envelopeSpaceId")?);
            ack_for(r, msg.as_ref(), env.as_ref())?
        }
        "parkReportSend" => {
            let (msg, to) = (a("message")?, a("to")?);
            Jv::Bool(park(r, msg.as_ref(), to.as_ref())?)
        }
        "applyIncomingSpaceReportAck" => {
            let (msg, env, from) = (a("message")?, a("envelopeSpaceId")?, a("senderId")?);
            Jv::Bool(apply_ack(r, msg.as_ref(), env.as_ref(), from.as_ref()))
        }
        "planReportResends" => plan_resends(r),
        _ => return Err(super::unknown("roles", op).into()),
    }))
}
