//! The support window's tickets on this device (2729x, 3295m/n, 3375bi),
//! moved from `src/app/lib/support-tickets.ts` (3642bi). The reasons stand in
//! the web file's head; in short:
//!
//! * the server's frame is only a knock — what stands here is what this
//!   device fetched with its own session (`GET /support/answers`);
//! * the receipt deletes on the server, so the answer lands on the device
//!   that fetched it first;
//! * one request, one thread: waiting, answered, done, an unread mark;
//!   „Aus der Liste entfernen" hides (a late answer stays out), it does not
//!   delete;
//! * a report's ticket (3375bi) never stands in the support list and its
//!   answer opens no support thread.
//!
//! The list is stored as the web wrote it — every member a ticket carries
//! stays, in its order (`Jv`). The rules keep JavaScript's behaviour on
//! broken records too, including where the web code threw (a `TypeError`
//! comes back as `CoreError::Format`).

use crate::jsv::jv::{type_error, u16s, Jv, U16};
use crate::js::JsObject;
use crate::viewmodel::CoreError;

/// Kept on the device: the newest this many, the older ones fall off.
pub const TICKETS_MAX: usize = 50;

/// `isTicket`.
pub fn is_ticket(v: &Jv) -> bool {
    v.truthy()
        && v.get("ticket").is_some_and(|t| t.as_str().is_some())
        && v.get("text").is_some_and(|t| matches!(t, Jv::Null | Jv::Str(_)))
        && matches!(v.get("sentAt"), Some(Jv::Num(_)))
}

/// The stored text as the list (`loadAllSupportTickets`): anything but an
/// array of tickets is an empty list.
pub fn read_list(raw: Option<&str>) -> Vec<Jv> {
    match Jv::parse(raw.unwrap_or("[]")) {
        Some(Jv::Arr(a)) => a.into_iter().filter(is_ticket).collect(),
        _ => Vec::new(),
    }
}

/// `JSON.stringify(list.slice(-TICKETS_MAX))`.
pub fn list_text(list: &[Jv]) -> String {
    let from = list.len().saturating_sub(TICKETS_MAX);
    Jv::Arr(list[from..].to_vec()).text()
}

/// The follow-up still waiting for its answer (`pendingFollowup`): the last
/// element of `followups` when it is truthy and has no truthy `answer`. The
/// index names the element (an object is `===` only to itself).
pub struct Pending {
    pub index: Option<usize>,
    pub value: Jv,
}

pub fn pending_followup(t: &Jv) -> Result<Option<Pending>, CoreError> {
    // `t.followups?.at(-1)`
    let (index, last) = match t.prop("followups")? {
        None | Some(Jv::Null) => return Ok(None),
        Some(Jv::Arr(a)) => match a.last() {
            Some(l) => (Some(a.len() - 1), l.clone()),
            None => return Ok(None),
        },
        Some(Jv::Str(s)) => match s.last() {
            Some(u) => (None, Jv::Str(vec![*u])),
            None => return Ok(None),
        },
        Some(_) => return Err(type_error("t.followups?.at is not a function")),
    };
    let answered = last.get("answer").is_some_and(Jv::truthy);
    Ok((last.truthy() && !answered).then_some(Pending { index, value: last }))
}

/// `latestSupportAnswer`: the newest answer of the request (the first one,
/// or a follow-up's).
pub fn latest_answer(t: &Jv) -> Result<Jv, CoreError> {
    let followups = match t.prop("followups")? {
        None | Some(Jv::Null) => Vec::new(),
        Some(f) => f.iterate()?,
    };
    for f in followups.iter().rev() {
        if let Some(a) = f.prop("answer")?.filter(|a| a.truthy()) {
            return Ok(a.clone());
        }
    }
    Ok(match t.prop("answer")? {
        None | Some(Jv::Null) => Jv::Null,
        Some(a) => a.clone(),
    })
}

/// `supportWaitingSince`: the waiting follow-up's sending time, else the
/// request's own — only a number counts as a time. With neither it is `None`
/// (`null` on the web: the row says it waits, without a time; CEO 3642bt
/// item 2, card 0.134.4).
pub fn waiting_since(t: &Jv) -> Result<Option<Jv>, CoreError> {
    let pending = pending_followup(t)?;
    let time = |v: Option<&Jv>| v.filter(|v| matches!(v, Jv::Num(n) if n.is_finite())).cloned();
    Ok(time(pending.as_ref().and_then(|p| p.value.get("sentAt"))).or(time(t.prop("sentAt")?)))
}

/// `supportTicketStatus`.
pub fn status(t: &Jv) -> Result<&'static str, CoreError> {
    if t.prop("doneAt")?.is_some_and(Jv::truthy) {
        return Ok("done");
    }
    if pending_followup(t)?.is_some() {
        return Ok("waiting");
    }
    // Any answer counts (7237): a request finished without one, then asked on,
    // has its only answer at the follow-up.
    Ok(if latest_answer(t)?.truthy() { "answered" } else { "waiting" })
}

/// `unreadSupportCount(list)`.
pub fn unread_count(list: &[Jv]) -> Result<usize, CoreError> {
    let mut n = 0;
    for t in list {
        if t.prop("unread")?.is_some_and(Jv::truthy) {
            n += 1;
        }
    }
    Ok(n)
}

fn is_hidden(t: &Jv) -> bool {
    t.get("hidden").is_some_and(Jv::truthy)
}

fn is_report(t: &Jv) -> bool {
    t.get("report").is_some_and(Jv::truthy)
}

/// `loadSupportTickets`: removed ones and reports left out.
pub fn support_list(all: &[Jv]) -> Vec<Jv> {
    all.iter().filter(|t| !is_hidden(t) && !is_report(t)).cloned().collect()
}

/// `loadReportTickets`.
pub fn report_list(all: &[Jv]) -> Vec<Jv> {
    all.iter().filter(|t| !is_hidden(t) && is_report(t)).cloned().collect()
}

fn same_ticket(t: &Jv, ticket: &[u16]) -> bool {
    t.get("ticket").and_then(Jv::as_str) == Some(ticket)
}

/// `recordSupportTicket`'s options as the web passes them; a member left out
/// is `undefined` (its default), `null` is `null`.
pub struct RecordOpts {
    pub files: Option<Jv>,
    pub diag: Option<Jv>,
    pub files_missing: Option<Jv>,
    pub issue: Option<Jv>,
}

/// `recordSupportTicket`: the new list (the same ticket again replaces it).
pub fn record(all: Vec<Jv>, ticket: &str, text: Option<Jv>, opts: RecordOpts, now: f64) -> Result<Vec<Jv>, CoreError> {
    let ticket16 = u16s(ticket);
    let files = opts.files.unwrap_or(Jv::Arr(Vec::new()));
    let diag = opts.diag.unwrap_or(Jv::Bool(false));
    let files_missing = opts.files_missing.unwrap_or(Jv::Num(0.0));
    let issue = opts.issue.unwrap_or(Jv::Null);
    // `files.length`: null throws, a value without a length has none.
    let files_given = match &files {
        Jv::Null => return Err(type_error("Cannot read properties of null (reading 'length')")),
        Jv::Arr(a) => !a.is_empty(),
        Jv::Str(s) => !s.is_empty(),
        _ => false,
    };
    let mut rest: Vec<Jv> = all.into_iter().filter(|t| !same_ticket(t, &ticket16)).collect();
    let mut t = JsObject::new();
    t.set("ticket", Jv::Str(ticket16));
    // `text: undefined` is left out of the stored text.
    if let Some(text) = text {
        t.set("text", text);
    }
    t.set("sentAt", Jv::Num(now));
    if files_given {
        t.set("files", files);
    }
    if diag.truthy() {
        t.set("diag", diag);
    }
    if files_missing.truthy() {
        t.set("filesMissing", files_missing);
    }
    if issue.truthy() {
        t.set("issue", issue);
    }
    rest.push(Jv::Obj(t));
    Ok(rest)
}

/// `recordReportTicket`.
pub fn record_report(all: Vec<Jv>, ticket: &str, name: Option<Jv>, issue: Option<Jv>, now: f64) -> Vec<Jv> {
    let ticket16 = u16s(ticket);
    let issue = issue.unwrap_or(Jv::Null);
    let mut rest: Vec<Jv> = all.into_iter().filter(|t| !same_ticket(t, &ticket16)).collect();
    let mut t = JsObject::new();
    t.set("ticket", Jv::Str(ticket16));
    t.set("text", Jv::Null);
    t.set("sentAt", Jv::Num(now));
    let mut report = JsObject::new();
    if let Some(name) = name {
        report.set("name", name);
    }
    t.set("report", Jv::Obj(report));
    if issue.truthy() {
        t.set("issue", issue);
    }
    rest.push(Jv::Obj(t));
    rest
}

/// `change`: every ticket of that id edited; `None` when there is none (the
/// web then saves nothing and fires nothing).
pub fn change(all: Vec<Jv>, ticket: &str, edit: impl Fn(&Jv) -> Result<Jv, CoreError>) -> Result<Option<Vec<Jv>>, CoreError> {
    let ticket16 = u16s(ticket);
    if !all.iter().any(|t| same_ticket(t, &ticket16)) {
        return Ok(None);
    }
    let mut out = Vec::with_capacity(all.len());
    for t in all {
        out.push(if same_ticket(&t, &ticket16) { edit(&t)? } else { t });
    }
    Ok(Some(out))
}

/// `recordSupportFollowup`'s edit: it waits again.
pub fn followup_edit(t: &Jv, text: Option<&Jv>, at: &Jv) -> Result<Jv, CoreError> {
    let mut list = match t.get("followups") {
        None | Some(Jv::Null) => Vec::new(),
        Some(f) => f.iterate()?,
    };
    let mut f = JsObject::new();
    if let Some(text) = text {
        f.set("text", text.clone());
    }
    f.set("sentAt", at.clone());
    list.push(Jv::Obj(f));
    let mut o = t.spread();
    o.set("followups", Jv::Arr(list));
    o.set("unread", Jv::Bool(false));
    // 7237: finished meanwhile without an answer — the new question opens it again.
    o.remove("doneAt");
    Ok(Jv::Obj(o))
}

/// `markSupportTicketRead`: the first ticket of that id decides whether
/// anything changes; then every one of that id loses its mark.
pub fn mark_read(all: Vec<Jv>, ticket: &str) -> Result<Option<Vec<Jv>>, CoreError> {
    let ticket16 = u16s(ticket);
    let unread = all.iter().find(|t| same_ticket(t, &ticket16)).is_some_and(|t| t.get("unread").is_some_and(Jv::truthy));
    if !unread {
        return Ok(None);
    }
    change(all, ticket, |t| {
        let mut o = t.spread();
        o.remove("unread");
        Ok(Jv::Obj(o))
    })
}

/// `markSupportTicketDone`'s edit.
pub fn done_edit(t: &Jv, at: &Jv) -> Jv {
    let mut o = t.spread();
    o.set("doneAt", at.clone());
    o.set("unread", Jv::Bool(false));
    Jv::Obj(o)
}

/// `hideSupportTicket`'s edit: only what keeps a late answer out.
pub fn hide_edit(t: &Jv) -> Jv {
    let mut o = JsObject::new();
    o.set("ticket", t.get("ticket").cloned().unwrap_or(Jv::Null));
    o.set("text", Jv::Null);
    if let Some(s) = t.get("sentAt") {
        o.set("sentAt", s.clone());
    }
    o.set("hidden", Jv::Bool(true));
    Jv::Obj(o)
}

// ── the server's answers ────────────────────────────────────────────────────

fn is_ticket_id(s: &[u16]) -> bool {
    // /^[0-9a-f]{32}$/
    s.len() == 32 && s.iter().all(|&u| matches!(u, 0x30..=0x39 | 0x61..=0x66))
}

/// `/^[\p{L}\p{N} _-]{1,80}\.md$/u` — letters as Rust's `is_alphabetic`
/// (Unicode Alphabetic: the letters and a few marks more), numbers as
/// `is_numeric` (Nd, Nl, No — `\p{N}` exactly).
fn is_manual_file(s: &[u16]) -> bool {
    let chars: Vec<Option<char>> = char::decode_utf16(s.iter().copied()).map(Result::ok).collect();
    let tail = [Some('.'), Some('m'), Some('d')];
    if chars.len() < 4 || chars[chars.len() - 3..] != tail {
        return false;
    }
    let head = &chars[..chars.len() - 3];
    head.len() <= 80 && head.iter().all(|c| c.is_some_and(|c| c.is_alphabetic() || c.is_numeric() || c == ' ' || c == '_' || c == '-'))
}

/// `readAnswers`: the server's answer entries as answers. A `null` entry
/// throws, as it did on the web (the fetch then changes nothing).
pub fn read_answers(raw: &Jv, now: f64) -> Result<Vec<Jv>, CoreError> {
    let Some(Jv::Arr(list)) = raw.get("answers") else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for x in list {
        let ticket = match x.prop("ticket")? {
            Some(Jv::Str(t)) if is_ticket_id(t) => t.clone(),
            _ => continue,
        };
        let text = match x.get("text") {
            Some(Jv::Str(t)) if !super::canonical::trim(t).is_empty() => t.clone(),
            _ => continue,
        };
        let video = match x.get("video") {
            Some(Jv::Str(v)) if v.starts_with(&u16s("https://")) => Jv::Str(v.clone()),
            _ => Jv::Null,
        };
        let section = match x.get("section").filter(|s| s.truthy()) {
            Some(s) => match (s.get("file"), s.get("heading")) {
                (Some(Jv::Str(file)), Some(Jv::Str(heading))) if is_manual_file(file) && !super::canonical::trim(heading).is_empty() && heading.len() <= 160 => {
                    let mut o = JsObject::new();
                    o.set("file", Jv::Str(file.clone()));
                    o.set("heading", Jv::Str(super::canonical::trim(heading).to_vec()));
                    Jv::Obj(o)
                }
                _ => Jv::Null,
            },
            None => Jv::Null,
        };
        let answered_at = match x.get("answered_at") {
            Some(Jv::Num(n)) => Jv::Num(*n),
            _ => Jv::Num(now),
        };
        let mut a = JsObject::new();
        a.set("ticket", Jv::Str(ticket));
        a.set("text", Jv::Str(text));
        a.set("video", video);
        a.set("section", section);
        a.set("answeredAt", answered_at);
        // 7237: a person wrote it; every other one came from the support AI.
        if matches!(x.get("by"), Some(Jv::Str(b)) if *b == u16s("person")) {
            a.set("by", Jv::Str(u16s("person")));
        }
        out.push(Jv::Obj(a));
    }
    Ok(out)
}

/// `a === b` where `undefined` is `None`.
fn eq_opt(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    }
}

/// `mergeAnswers`: the list with the answers in, and the requests whose
/// answer is new (a report's leaves that list: it opens no support thread).
pub fn merge(list: &[Jv], answers: &[Jv]) -> Result<(Vec<Jv>, Vec<Jv>), CoreError> {
    let mut next: Vec<Jv> = list.iter().map(|t| Jv::Obj(t.spread())).collect();
    let mut neu: Vec<Jv> = Vec::new();
    for a in answers {
        let a_ticket = a.prop("ticket")?.cloned();
        let mut answer = JsObject::new();
        for (k, v) in [("text", a.get("text")), ("video", a.get("video"))] {
            if let Some(v) = v {
                answer.set(k, v.clone());
            }
        }
        answer.set("section", match a.get("section") {
            None | Some(Jv::Null) => Jv::Null,
            Some(s) => s.clone(),
        });
        if let Some(at) = a.get("answeredAt") {
            answer.set("answeredAt", at.clone());
        }
        if let Some(by) = a.get("by") {
            answer.set("by", by.clone());
        }
        let answer = Jv::Obj(answer);
        // Every request of that id takes the answer (CEO 3642bt item 2): two
        // rows of one ticket — a double write, two devices' lists merged —
        // both show it, and this answer names the ticket once among the new ones.
        let hits: Vec<usize> = next.iter().enumerate().filter(|(_, t)| eq_opt(t.get("ticket"), a_ticket.as_ref())).map(|(i, _)| i).collect();
        if hits.is_empty() {
            let mut t = JsObject::new();
            t.set("ticket", a_ticket.clone().unwrap_or(Jv::Null));
            t.set("text", Jv::Null);
            if let Some(at) = a.get("answeredAt") {
                t.set("sentAt", at.clone());
            }
            t.set("answer", answer);
            t.set("unread", Jv::Bool(true));
            // `undefined` is written as `null` in the ticket list of new ones —
            // it never is: readAnswers gives every answer its ticket.
            next.push(Jv::Obj(t));
            neu.push(a_ticket.unwrap_or(Jv::Null));
            continue;
        }
        let mut is_new = false;
        for h in hits {
            if is_hidden(&next[h]) {
                continue;
            }
            // 3295n — an answer already stored (fetched twice before its receipt)
            // changes nothing.
            let mut seen: Vec<Option<Jv>> = vec![next[h].get("answer").cloned()];
            match next[h].get("followups") {
                None | Some(Jv::Null) => {}
                Some(Jv::Arr(fs)) => {
                    for f in fs {
                        seen.push(f.prop("answer")?.cloned());
                    }
                }
                Some(_) => return Err(type_error("followups.map is not a function")),
            }
            let known = seen.iter().flatten().any(|x| {
                x.truthy() && eq_opt(x.get("answeredAt"), answer.get("answeredAt")) && eq_opt(x.get("text"), answer.get("text"))
            });
            if known {
                continue;
            }
            let pending = pending_followup(&next[h])?;
            let Jv::Obj(hit) = &mut next[h] else { unreachable!("every entry of next is a spread object") };
            if !hit.get("answer").is_some_and(Jv::truthy) || pending.is_some() {
                hit.set("unread", Jv::Bool(true));
                // 3375bi: a report's answer stays unread for „Weitere Anliegen", but it
                // opens no support thread.
                if !hit.get("report").is_some_and(Jv::truthy) {
                    is_new = true;
                }
            }
            if let Some(p) = pending {
                // `f === pending ? {...f, answer} : f` — an object is only itself,
                // a primitive equals every element of its value.
                let Some(Jv::Arr(fs)) = hit.get("followups") else { unreachable!("a pending follow-up stands in an array here") };
                let fs: Vec<Jv> = fs
                    .iter()
                    .enumerate()
                    .map(|(i, f)| {
                        let same = match &p.value {
                            Jv::Obj(_) | Jv::Arr(_) => p.index == Some(i),
                            v => f.strict_eq(v),
                        };
                        if same {
                            let mut o = f.spread();
                            o.set("answer", answer.clone());
                            Jv::Obj(o)
                        } else {
                            f.clone()
                        }
                    })
                    .collect();
                hit.set("followups", Jv::Arr(fs));
            } else {
                hit.set("answer", answer.clone());
            }
        }
        if is_new {
            neu.push(a_ticket.unwrap_or(Jv::Null));
        }
    }
    Ok((next, neu))
}

/// The requests the server names as finished without an answer (`closed`,
/// 7237), each with when; a broken entry is left out.
pub fn read_closed(raw: &Jv, now: f64) -> Vec<(U16, f64)> {
    let Some(Jv::Arr(list)) = raw.get("closed") else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|x| match x.get("ticket") {
            Some(Jv::Str(t)) if is_ticket_id(t) => {
                let at = match x.get("closed_at") {
                    Some(Jv::Num(n)) if n.is_finite() && *n > 0.0 => *n,
                    _ => now,
                };
                Some((t.clone(), at))
            }
            _ => None,
        })
        .collect()
}

/// The list with those requests done, and the ones this device holds — only
/// they are confirmed: a request asked on another device keeps waiting there
/// until that device has heard of it. One already done or removed stays as it is.
pub fn close(list: Vec<Jv>, closed: &[(U16, f64)]) -> (Vec<Jv>, Vec<Jv>) {
    let mut held = Vec::new();
    for (ticket, _) in closed {
        if list.iter().any(|t| same_ticket(t, ticket)) {
            held.push(Jv::Str(ticket.clone()));
        }
    }
    let next = list
        .into_iter()
        .map(|t| match closed.iter().find(|(ticket, _)| same_ticket(&t, ticket)) {
            Some((_, at)) if !is_hidden(&t) && !t.get("doneAt").is_some_and(Jv::truthy) => done_edit(&t, &Jv::Num(*at)),
            _ => t,
        })
        .collect();
    (next, held)
}

/// The ticket ids of answers, for the receipt.
pub fn answer_tickets(answers: &[Jv]) -> Vec<Jv> {
    answers.iter().map(|a| a.get("ticket").cloned().unwrap_or(Jv::Null)).collect()
}

/// A ticket id as units (for callers holding a `&str`).
pub fn id(s: &str) -> U16 {
    u16s(s)
}
