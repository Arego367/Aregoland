//! The purge's follow-ups and the room tasks' small rules (card 6 6.98, 6.111,
//! 6.121; moved by 5202g) — `space-purge.ts`, `room-tasks.ts`,
//! `room-task-templates.ts`, `room-tasks-aggregator.ts`,
//! `room-task-attachments.ts`:
//!
//! * **What a purge clears beside its plan** (`purgeAfter`,
//!   `purgeMlsRecords`): the house's emojis, image refs, forced AL-ID notice,
//!   anchor failure, child's join wish, founder-gone mark, held house orders,
//!   the unreadable-chats note, its MLS records, folder keys and vault
//!   entries, in that order; the deleted marker is left unless asked not to.
//! * **Who gets a room task** (`roomTaskPhotoSenders`,
//!   `roomTaskFullRecipients`, `roomTaskSentCopy`): a task's photos may come
//!   from its creator and every member who may create tasks; the full task
//!   goes to everyone not given the stub; the others get the task without its
//!   proof, or — when the house may not see it — a stub with nothing of it.
//! * **The photo container** (`roomTaskPhotoContainer`,
//!   `parseRoomTaskPhotoContainer`): `room~<house>~<task>`, read back only
//!   with both parts present and no further `~`.
//! * **A template's due date** (`roomTaskDueDate`): the anchor day read as
//!   the browser's date reads `<anchor>T00:00:00` (a 4- or ±6-digit year, an
//!   optional month, an optional day 01–31 that rolls over), plus the whole
//!   days; past the date range `NaN-NaN-NaN`, as the browser formats it.
//! * **Which own id a house sees** (`houseOwnId`): a profile bound to the
//!   house (not the active identity) with its keys here, else the page's id.
//! * **The attachment size cap** (`roomTaskAttachmentCap`): 100 MiB.
//!
//! The web keeps the stores and their wipes, the identities, the sends and
//! the encryption.

use super::js;
use super::roles::{tpl, Run, S};
use super::room_tasks;
use super::sync::members::{self, dot, opt, same, truthy};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 10] = [
    "purgeAfter", "purgeMlsRecords", "roomTaskPhotoSenders", "roomTaskFullRecipients", "roomTaskSentCopy", "roomTaskPhotoContainer",
    "parseRoomTaskPhotoContainer", "roomTaskDueDate", "houseOwnId", "roomTaskAttachmentCap",
];

/// What a purge clears beside its plan, in order.
pub const PURGE_AFTER: [&str; 11] = [
    "customEmojis", "imageRefs", "forcedAlIdNotice", "anchorFailure", "joinWish", "founderGone", "houseOrders", "chatsUnreadable", "mlsRecords", "folderKeys", "vault",
];
/// The largest attachment a room task takes, before encryption.
pub const ATTACHMENT_CAP: f64 = 100.0 * 1024.0 * 1024.0;
/// The largest time a date holds (ms from the epoch, either side).
const MAX_TIME_MS: f64 = 8.64e15;
const DAY_MS: f64 = 86_400_000.0;

fn obj(pairs: Vec<(&str, Jv)>) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in pairs {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn purge_after(keep: Option<&Jv>) -> Jv {
    let mark = !matches!(keep, Some(Jv::Bool(false)));
    obj(vec![("markDeleted", Jv::Bool(mark)), ("after", Jv::Arr(PURGE_AFTER.iter().map(|s| js::s(s)).collect()))])
}

fn mls_records(records: Option<&Jv>, space: Option<&Jv>) -> S<Jv> {
    let mut out = Vec::new();
    for r in members::or_empty(records)? {
        if same(opt(Some(&r), "spaceId")?.as_ref(), space) {
            out.push(r);
        }
    }
    Ok(Jv::Arr(out))
}

fn push_once(list: &mut Vec<Jv>, v: Jv) {
    if !list.iter().any(|x| x.strict_eq(&v)) {
        list.push(v);
    }
}

fn photo_senders(r: &Run, space: Option<&Jv>, task: Option<&Jv>) -> S<Jv> {
    let mut out = Vec::new();
    push_once(&mut out, dot(task, "createdBy")?.unwrap_or(Jv::Null));
    for id in room_tasks::member_ids(r, space)? {
        if room_tasks::create_allowed(r, space, Some(&id), false)? {
            push_once(&mut out, id);
        }
    }
    Ok(Jv::Arr(out))
}

fn full_recipients(r: &Run, space: Option<&Jv>, task: Option<&Jv>) -> S<Jv> {
    let mut out = Vec::new();
    if let Jv::Arr(sends) = room_tasks::fan_out(r, space, task)? {
        for s in sends {
            if truthy(s.get("hide")) {
                continue;
            }
            if let Some(Jv::Arr(to)) = s.get("to") {
                out.extend(to.iter().cloned());
            }
        }
    }
    Ok(Jv::Arr(out))
}

/// What one send carries: the stub (`hide`), the task without its proof
/// (`strip`), else the task.
fn sent_copy(task: Option<&Jv>, hide: bool, strip: bool) -> S<Jv> {
    let Some(Jv::Obj(t)) = task else { return Ok(task.cloned().unwrap_or(Jv::Null)) };
    let mut o = t.clone();
    if hide {
        o.set("title", js::s(""));
        for k in ["description", "reminders", "priority", "color", "proofAttachment"] {
            o.remove(k);
        }
    } else if strip {
        o.remove("proofAttachment");
    }
    Ok(Jv::Obj(o))
}

fn container(space: Option<&Jv>, task: Option<&Jv>) -> Jv {
    let mut c = u16s("room~");
    c.extend(tpl(space));
    c.push(u16::from(b'~'));
    c.extend(tpl(task));
    Jv::Str(c)
}

/// `/^room~([^~]+)~([^~]+)$/` on the id.
fn parse_container(id: Option<&Jv>) -> Jv {
    let Some(Jv::Str(s)) = id else { return Jv::Null };
    let p = u16s("room~");
    if !s.starts_with(&p) {
        return Jv::Null;
    }
    let rest = &s[p.len()..];
    let tilde = u16::from(b'~');
    let parts: Vec<&[u16]> = rest.split(|&u| u == tilde).collect();
    if parts.len() != 2 || parts.iter().any(|x| x.is_empty()) {
        return Jv::Null;
    }
    obj(vec![("spaceId", Jv::Str(parts[0].to_vec())), ("taskId", Jv::Str(parts[1].to_vec()))])
}

/// Days from 1970-01-01 of a civil date (proleptic Gregorian).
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
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

fn digits(s: &[u16]) -> Option<i64> {
    if s.is_empty() || !s.iter().all(|&u| (u16::from(b'0')..=u16::from(b'9')).contains(&u)) {
        return None;
    }
    String::from_utf16(s).ok()?.parse().ok()
}

/// The date the browser reads from `<anchor>T00:00:00`, as days from the epoch.
fn anchor_days(a: &[u16]) -> Option<i64> {
    let (year, rest): (i64, &[u16]) = match a.first() {
        Some(&c) if c == u16::from(b'+') || c == u16::from(b'-') => {
            let y = digits(a.get(1..7)?)?;
            if c == u16::from(b'-') && y == 0 {
                return None;
            }
            (if c == u16::from(b'-') { -y } else { y }, &a[7..])
        }
        _ => (digits(a.get(0..4)?)?, &a[4..]),
    };
    let dash = u16::from(b'-');
    let (month, rest) = match rest.split_first() {
        None => (1, rest),
        Some((&c, r)) if c == dash => (digits(r.get(0..2)?)?, &r[2..]),
        _ => return None,
    };
    let (day, rest) = match rest.split_first() {
        None => (1, rest),
        Some((&c, r)) if c == dash => (digits(r.get(0..2)?)?, &r[2..]),
        _ => return None,
    };
    if !rest.is_empty() || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let days = days_from_civil(year, month, 1) + day - 1;
    ((days as f64 * DAY_MS).abs() <= MAX_TIME_MS).then_some(days)
}

/// `computeDueDate(anchor, relativeDays)`: `undefined` for no number, no
/// anchor or an anchor the date cannot read.
fn due_date(anchor: Option<&Jv>, days: Option<&Jv>) -> Jv {
    let Some(Jv::Num(n)) = days else { return Jv::Null };
    if !n.is_finite() || !truthy(anchor) {
        return Jv::Null;
    }
    let text: U16 = js::string_of(anchor);
    let Some(start) = anchor_days(&text) else { return Jv::Null };
    let total = start as f64 + n.floor();
    if !((total * DAY_MS).abs() <= MAX_TIME_MS) {
        return js::s("NaN-NaN-NaN");
    }
    let (y, m, d) = civil_from_days(total as i64);
    Jv::Str(u16s(&format!("{y}-{m:02}-{d:02}")))
}

/// The own id a house sees: a bound profile's device (not the active
/// identity, its keys here), else the page's id.
fn own_id(bound: Option<&Jv>, active: Option<&Jv>, bound_device: Option<&Jv>, page: Option<&Jv>) -> Jv {
    if truthy(bound) && !same(bound, active) && truthy(bound_device) {
        return bound_device.cloned().unwrap();
    }
    page.cloned().unwrap_or(Jv::Null)
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "purgeAfter" => purge_after(a("keepDeletedMarker")?.as_ref()),
        "purgeMlsRecords" => {
            let (rec, s) = (a("records")?, a("spaceId")?);
            mls_records(rec.as_ref(), s.as_ref())?
        }
        "roomTaskPhotoSenders" => {
            let (s, t) = (a("spaceId")?, a("task")?);
            photo_senders(r, s.as_ref(), t.as_ref())?
        }
        "roomTaskFullRecipients" => {
            let (s, t) = (a("spaceId")?, a("task")?);
            full_recipients(r, s.as_ref(), t.as_ref())?
        }
        "roomTaskSentCopy" => {
            let (t, h, st) = (a("task")?, a("hide")?, a("strip")?);
            sent_copy(t.as_ref(), truthy(h.as_ref()), truthy(st.as_ref()))?
        }
        "roomTaskPhotoContainer" => {
            let (s, t) = (a("spaceId")?, a("taskId")?);
            container(s.as_ref(), t.as_ref())
        }
        "parseRoomTaskPhotoContainer" => parse_container(a("id")?.as_ref()),
        "roomTaskDueDate" => {
            let (an, d) = (a("anchor")?, a("days")?);
            due_date(an.as_ref(), d.as_ref())
        }
        "houseOwnId" => {
            let (b, act, dev, page) = (a("bound")?, a("active")?, a("boundDevice")?, a("pageId")?);
            own_id(b.as_ref(), act.as_ref(), dev.as_ref(), page.as_ref())
        }
        "roomTaskAttachmentCap" => Jv::Num(ATTACHMENT_CAP),
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_read_and_roll_as_the_browser() {
        let d = |a: &str, n: f64| due_date(Some(&js::s(a)), Some(&Jv::Num(n)));
        assert_eq!(d("2026-02-30", 0.0), js::s("2026-03-02"));
        assert_eq!(d("0000-03-01", -1.0), js::s("0-02-29"));
        assert_eq!(d("-000001-01-01", 0.0), js::s("-1-01-01"));
        assert_eq!(d("+275760-09-13", 1.0), js::s("NaN-NaN-NaN"));
        assert_eq!(d("2026-1-5", 1.0), Jv::Null);
    }
}
