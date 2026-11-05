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
//!   top), then the channel's synced `lastMessageTime` against the mark; a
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
//! `Date.parse` of a time not in ISO form is asked of the web (`dateParse`);
//! the event after a taken report and the sending stay on the web.

use super::js;
use super::roles::{Run, Stop, S};
use super::sync::ask::{iso_of, Halt};
use super::sync::members::{self as mb, dot, truthy};
use crate::cards::cooking::jsx::Lit;
use crate::cards::dashboard::{read_local, write_local};
use crate::cards::people::js::number;
use crate::doors::{keys, LocalKey};
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 11] = [
    "markChannelRead", "channelReadAt", "channelHasUnseen", "seedChannelRead", "countUnseenChannels", "noteChannelGap", "channelHasGap",
    "forgetChannelRead", "isSpaceReportMessage", "spaceReportMessage", "applyIncomingSpaceReportRecord",
];
pub const WRITERS: [&str; 5] = ["markChannelRead", "seedChannelRead", "noteChannelGap", "forgetChannelRead", "applyIncomingSpaceReportRecord"];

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
    let last = dot(channel, "lastMessageTime")?;
    if !truthy(last.as_ref()) {
        return Ok(false);
    }
    let Some(last) = parse(r, last.as_ref()) else { return Ok(false) };
    if last > r.at + MAX_FUTURE_SKEW_MS {
        return Ok(false);
    }
    let read = read_at(r, id.as_ref());
    Ok(read != 0.0 && last > read)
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
        let last = dot(Some(ch), "lastMessageTime")?;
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
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_report_message_is_stale_on_purpose() {
        let m = message(Some(s("space-1")), None);
        assert_eq!(m.text(), r#"{"kind":"space-report","space_id":"space-1","reports":[null],"versionMeta":{"version":-1,"lastChangedBy":"","lastChangedRole":"guest","lastChangedAt":""}}"#);
    }
}
