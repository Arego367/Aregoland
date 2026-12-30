//! Received appointment invitations and the calendar's send queue (card 5
//! 5.6, 5.32; 817h, 1179, 1389, 1645a, 1831, 1834, 1874, 1975, 2076, 2944c,
//! 3005, 3195f, 3300g, 3301, 3382cg, 3785), moved from
//! `src/app/lib/calendar-invitations.ts` (cover 4098).
//!
//! * The store `aregoland_calendar_invitations`, read with a write
//!   the full store refused (6912): `load` shows only an entry the
//!   calendar can draw (a wire id as event and organizer, a real day, a time,
//!   a text or nothing as title and organizer name, a span within its limit
//!   — the field checks of part `wire`); a broken entry stays stored until
//!   the next write takes only the whole ones. `save`, `add` (a merge keeps
//!   the own answer, the banner state and the organizer; a tombstone the web
//!   names blocks a NEW entry), `rsvp`, `remove`, `cancel` (the banner state;
//!   a blocked invitation is removed, 3785), `get`, `revoked`, `keep` (the
//!   own appointment „Behalten" makes, never written here).
//! * `series` — the series a split piece belongs to (3195f, 3005t): only a
//!   series stored under the line's proven person (asked of the web), taken
//!   up („accepted"/„maybe"), not withdrawn, and at most 30 pieces.
//! * `toEvents` — the calendar entries: the shield's „Geblockt HH:MM–HH:MM"
//!   (1179), a declined one only while its answer still travels (1834, asked
//!   of the web), the peer's label where the organizer held his name back.
//! * The queue's rules over the orders the web hands in (the delivery queue
//!   stays the web's store): an entry's key, row and ledger record, what a
//!   park drops (the same entry, and an un-invitation drops the waiting
//!   invitation of its appointment, 1834ac), the entry an order is, what a
//!   receipt clears, the kinds of before 3300g, the ask source, and the
//!   flush: what it does with an entry (`step` — dropped, ended, sent: which
//!   way, which receipt id towards this peer), what follows a send (`after`)
//!   and the cap (`capped`).
//! * The shield (1179, 1389, 3382cg): the stock case that withholds the
//!   delivery, the targets of a save, the persons no longer invited, and the wire form per recipient (full or the bare time window).
//! * The viewers of a group entry (4115r): they are targets too unless
//!   invited as well (as a person), their wire form says `viewer`, a stored
//!   viewer invitation (`add` keeps the mark) shows `viewOnly`.
//!
//! What only the web holds is asked with `{"need": [{k, t}]}` and comes back
//! as `ans`, one per need in its order: `proven` (card 4's line proof of an
//! organizer), `keep` (a declined answer still travelling), `label` (a peer's
//! label), `same` (two devices one person, the delivery index).
//!
//! What stays on the web: the change event, the distribution to the own
//! devices, the tombstones, the delivery queue's store and its brake, the
//! sending ledger, the resend door and its spacing, the P2P line, the own
//! name gate, ids and the receipt ids it mints.

use crate::doors::keys;
use crate::js::{iso, JsObject};
use crate::jsv::jv::{type_error, u16s, Jv, U16};
use crate::transport::delivery::rule::{known_kind, quiet_after_for, receipt_id_toward, trying_ended};
use crate::viewmodel::{Context, CoreError};

use super::js::{def, get, gt, num_string, or_undef, parse_int, same, split, to_str, truthy, undef, R};
use super::{store, wire};

/// Pieces of one series that go in without asking (3005t).
pub const MAX_SERIES_PIECES: usize = 30;

/// The kinds the appointment requests parked until 3300g; cleared, never sent.
const FORMER_SLOT_KINDS: [&str; 3] = ["slot_request", "slot_response", "slot_withdraw"];

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn s_of(parts: &[&[u16]]) -> Jv {
    Jv::Str(parts.concat())
}

fn arg<'a>(a: &'a Jv, n: &str) -> Option<&'a Jv> {
    def(a.get(n))
}

/// A stored member as the code reads it: the stored text carries no border
/// marks, so a member that looks like one is an object, never `undefined`.
fn raw<'a>(o: &'a JsObject<Jv>, k: &str) -> Option<&'a Jv> {
    o.get(k)
}

// ── the store ───────────────────────────────────────────────────────────────

/// `isRenderableInvitation`: an entry the calendar can draw.
pub fn renderable(i: &Jv) -> bool {
    let Jv::Obj(o) = i else { return false };
    wire::is_wire_id(raw(o, "eventId"))
        && wire::is_wire_id(raw(o, "organizerDeviceId"))
        && wire::is_ymd(raw(o, "date"))
        && wire::is_hm(raw(o, "startTime"))
        && matches!(raw(o, "title"), None | Some(Jv::Str(_)))
        && matches!(raw(o, "organizerName"), None | Some(Jv::Str(_)))
        && wire::is_span_within_limit(raw(o, "date"), raw(o, "endDate"), raw(o, "rrule"))
}

/// `loadInvitations()`: through the shelf; no JSON or no list is none.
pub fn load(cx: &Context) -> Vec<Jv> {
    let text = store::read(cx, &keys::AREGOLAND_CALENDAR_INVITATIONS).unwrap_or_else(|| "[]".into());
    match Jv::parse(&text) {
        Some(Jv::Arr(a)) => a.into_iter().filter(renderable).collect(),
        _ => Vec::new(),
    }
}

/// `saveInvitations(list)`.
pub fn save(cx: &Context, list: &Jv) -> R<()> {
    let text = store::stringify(list).ok_or_else(|| CoreError::Format("day invitations: nothing to save".into()))?;
    store::write(cx, &keys::AREGOLAND_CALENDAR_INVITATIONS, &text);
    Ok(())
}

fn now_iso(cx: &Context) -> Jv {
    Jv::s(&iso(cx.clock.now()))
}

fn position(list: &[Jv], event_id: Option<&Jv>) -> R<Option<usize>> {
    for (i, x) in list.iter().enumerate() {
        if same(get(Some(x), "eventId")?, event_id) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

/// `addInvitation(inv)` — `tombstoned`: the web's tombstone of this id.
pub fn add(cx: &Context, inv: Option<&Jv>, tombstoned: bool) -> R<Jv> {
    let mut list = load(cx);
    let event_id = get(inv, "eventId")?.cloned();
    let existing = position(&list, event_id.as_ref())?;
    let now = now_iso(cx);
    let mut rec = inv.map(Jv::spread).unwrap_or_default();
    rec.set("myStatus", Jv::s("pending"));
    rec.set("receivedAt", now.clone());
    rec.set("updatedAt", now);
    if existing.is_none() && tombstoned {
        return Ok(obj(vec![("record", Jv::Obj(rec)), ("saved", Jv::Bool(false))]));
    }
    match existing {
        Some(i) => {
            let old = list[i].clone();
            let keep = |k: &str| or_undef(get(Some(&old), k).ok().flatten().cloned());
            rec.set("myStatus", keep("myStatus"));
            rec.set("revoked", keep("revoked"));
            rec.set("organizerDeviceId", keep("organizerDeviceId"));
            // 7048: first received when, and from which day a series stands.
            let first = get(Some(&old), "enteredAt")?.or(get(Some(&old), "receivedAt")?).cloned();
            rec.set("enteredAt", or_undef(first));
            match super::past::cut_of(Some(&old)) {
                Some(cut) => rec.set("pastCut", cut),
                None => {
                    rec.remove("pastCut");
                }
            }
            list[i] = Jv::Obj(rec.clone());
        }
        None => {
            rec.set("enteredAt", now_iso(cx));
            rec.remove("pastCut");
            list.push(Jv::Obj(rec.clone()));
        }
    }
    save(cx, &Jv::Arr(list))?;
    Ok(obj(vec![("record", Jv::Obj(rec)), ("saved", Jv::Bool(true))]))
}

/// `updateRsvp(eventId, status)`: the stamp written, or `undefined`.
pub fn rsvp(cx: &Context, event_id: Option<&Jv>, status: Option<&Jv>) -> R<Option<Jv>> {
    let mut list = load(cx);
    let Some(i) = position(&list, event_id)? else { return Ok(None) };
    let now = now_iso(cx);
    if let Jv::Obj(o) = &mut list[i] {
        o.set("myStatus", or_undef(status.cloned()));
        o.set("updatedAt", now.clone());
    }
    save(cx, &Jv::Arr(list))?;
    Ok(Some(now))
}

/// `removeInvitation(eventId)`.
pub fn remove(cx: &Context, event_id: Option<&Jv>) -> R<()> {
    let list = load(cx);
    let mut kept = Vec::with_capacity(list.len());
    for x in list {
        if !same(get(Some(&x), "eventId")?, event_id) {
            kept.push(x);
        }
    }
    save(cx, &Jv::Arr(kept))
}

/// `applyRemoteCalendarCancel`'s store half: `none` (no such invitation),
/// `removed` (a blocked one, 3785), `same` (already so), or `{rec}` written.
pub fn cancel(cx: &Context, event_id: Option<&Jv>, origin: Option<&Jv>, at: Option<&Jv>) -> R<Jv> {
    let mut list = load(cx);
    let Some(i) = position(&list, event_id)? else { return Ok(Jv::s("none")) };
    let inv = list[i].clone();
    if truthy(get(Some(&inv), "blocked")?) {
        remove(cx, event_id)?;
        return Ok(Jv::s("removed"));
    }
    let revoked = get(Some(&inv), "revoked")?;
    if truthy(revoked) && same(get(revoked, "origin")?, origin) {
        return Ok(Jv::s("same"));
    }
    let mut next = inv.spread();
    next.set("revoked", obj(vec![("origin", or_undef(origin.cloned())), ("at", or_undef(at.cloned()))]));
    next.set("updatedAt", now_iso(cx));
    list[i] = Jv::Obj(next.clone());
    save(cx, &Jv::Arr(list))?;
    Ok(obj(vec![("rec", Jv::Obj(next))]))
}

fn find(cx: &Context, event_id: Option<&Jv>) -> R<Option<Jv>> {
    let list = load(cx);
    Ok(position(&list, event_id)?.map(|i| list[i].clone()))
}

/// „Behalten" (817h): `undefined` when the invitation is not withdrawn, else
/// `{own}` — the own, decoupled appointment (none for a blocked one).
pub fn keep(cx: &Context, event_id: Option<&Jv>, id: Option<&Jv>) -> R<Option<Jv>> {
    let Some(inv) = find(cx, event_id)? else { return Ok(None) };
    if !truthy(get(Some(&inv), "revoked")?) {
        return Ok(None);
    }
    if truthy(get(Some(&inv), "blocked")?) {
        return Ok(Some(obj(vec![("own", undef())])));
    }
    let m = |k: &str| or_undef(get(Some(&inv), k).ok().flatten().cloned());
    let own = obj(vec![
        ("id", or_undef(id.cloned())),
        ("title", m("title")),
        ("date", m("date")),
        ("startTime", m("startTime")),
        ("duration", m("duration")),
        ("reminder", Jv::s("none")),
        ("color", Jv::s("purple")),
        ("address", m("address")),
        ("note", m("note")),
        ("updatedAt", now_iso(cx)),
    ]);
    Ok(Some(obj(vec![("own", own)])))
}

// ── what only the web knows ─────────────────────────────────────────────────

/// The web's answers in need order, or the need itself.
enum Asked<'a> {
    Need(Vec<Jv>),
    Ans(&'a [Jv]),
}

fn asked<'a>(a: &'a Jv, need: Vec<Jv>) -> Asked<'a> {
    match arg(a, "ans") {
        Some(Jv::Arr(ans)) => Asked::Ans(ans),
        _ if need.is_empty() => Asked::Ans(&[]),
        _ => Asked::Need(need),
    }
}

fn need_of(k: &str, t: Jv) -> Jv {
    obj(vec![("k", Jv::s(k)), ("t", t)])
}

fn need_answer(need: Vec<Jv>) -> Jv {
    obj(vec![("need", Jv::Arr(need))])
}

fn yes(ans: &[Jv], i: usize) -> bool {
    matches!(ans.get(i), Some(Jv::Bool(true)))
}

/// `seriesInvitationOf(splitFrom, peerId)`.
pub fn series(cx: &Context, a: &Jv) -> R<Option<Jv>> {
    let (split_from, peer) = (arg(a, "splitFrom"), arg(a, "peerId"));
    if !truthy(split_from) || !truthy(peer) {
        return Ok(None);
    }
    let all = load(cx);
    let mut candidates = Vec::new();
    for x in &all {
        if same(get(Some(x), "eventId")?, split_from) {
            candidates.push(x);
        }
    }
    let need = candidates.iter().map(|x| need_of("proven", or_undef(get(Some(x), "organizerDeviceId").ok().flatten().cloned()))).collect();
    let ans = match asked(a, need) {
        Asked::Need(n) => return Ok(Some(need_answer(n))),
        Asked::Ans(ans) => ans,
    };
    let Some(series) = candidates.iter().enumerate().find(|(i, _)| yes(ans, *i)).map(|(_, x)| *x) else { return Ok(None) };
    if truthy(get(Some(series), "revoked")?) {
        return Ok(None);
    }
    let status = get(Some(series), "myStatus")?;
    if !(status.is_some_and(|s| s.is_str("accepted")) || status.is_some_and(|s| s.is_str("maybe"))) {
        return Ok(None);
    }
    let id = get(Some(series), "eventId")?;
    let mut pieces = 0;
    for x in &all {
        if same(get(Some(x), "splitFrom")?, id) {
            pieces += 1;
        }
    }
    Ok((pieces < MAX_SERIES_PIECES).then(|| series.clone()))
}

// ── the calendar entries ────────────────────────────────────────────────────

/// `x?.length` truthy: a text or a list with something in it, an object
/// whose `length` is truthy.
fn has_length(v: Option<&Jv>) -> bool {
    match def(v) {
        Some(Jv::Str(s)) => !s.is_empty(),
        Some(Jv::Arr(a)) => !a.is_empty(),
        Some(Jv::Obj(o)) => truthy(o.get("length")),
        _ => false,
    }
}

fn pad(n: f64) -> U16 {
    let s = num_string(n);
    let mut out = u16s(&"0".repeat(2usize.saturating_sub(s.encode_utf16().count())));
    out.extend(s.encode_utf16());
    out
}

/// `buildBlockedLabel`: „Geblockt HH:MM–HH:MM" (all-day: „Geblockt").
pub fn blocked_label(start: Option<&Jv>, duration: Option<&Jv>, custom: Option<&Jv>) -> R<U16> {
    if duration.is_some_and(|d| d.is_str("allday")) {
        return Ok(u16s("Geblockt"));
    }
    let minutes = match duration {
        Some(d) if d.is_str("15min") => 15.0,
        Some(d) if d.is_str("30min") => 30.0,
        Some(d) if d.is_str("1h") => 60.0,
        Some(d) if d.is_str("2h") => 120.0,
        _ => match def(custom) {
            Some(Jv::Num(n)) if *n > 0.0 => *n,
            _ => 60.0,
        },
    };
    let Some(Jv::Str(t)) = def(start) else { return Err(type_error("startTime.split is not a function")) };
    let parts = split(t, b':' as u16);
    let h = parse_int(&parts[0]);
    let m = parts.get(1).map_or(f64::NAN, |p| parse_int(p));
    if h.is_nan() || m.is_nan() {
        return Ok(u16s("Geblockt"));
    }
    let total = h * 60.0 + m + minutes;
    let end_h = ((total / 60.0) % 24.0).floor();
    let end_m = total % 60.0;
    Ok([u16s("Geblockt "), pad(h), u16s(":"), pad(m), u16s("–"), pad(end_h), u16s(":"), pad(end_m)].concat())
}

/// `invitationsToEvents(list, keepDeclined)`.
pub fn to_events(a: &Jv) -> R<Jv> {
    let list: Vec<Jv> = match arg(a, "list") {
        Some(Jv::Arr(l)) => l.clone(),
        _ => return Err(type_error("invitations.filter is not a function")),
    };
    let mut need = Vec::new();
    let mut declined = Vec::new();
    for x in &list {
        if get(Some(x), "myStatus")?.is_some_and(|s| s.is_str("declined")) {
            need.push(need_of("keep", or_undef(get(Some(x), "eventId")?.cloned())));
            declined.push(true);
        } else {
            declined.push(false);
        }
    }
    let keeps = need.len();
    let mut label_at = Vec::new();
    for x in &list {
        if !truthy(get(Some(x), "blocked")?) && !truthy(get(Some(x), "organizerName")?) {
            label_at.push(Some(need.len()));
            need.push(need_of("label", or_undef(get(Some(x), "organizerDeviceId")?.cloned())));
        } else {
            label_at.push(None);
        }
    }
    let ans = match asked(a, need) {
        Asked::Need(n) => return Ok(need_answer(n)),
        Asked::Ans(ans) => ans,
    };
    let mut out = Vec::new();
    let mut k = 0;
    for (i, inv) in list.iter().enumerate() {
        if declined[i] {
            let kept = yes(ans, k);
            k += 1;
            if !kept {
                continue;
            }
        }
        let g = |n: &str| get(Some(inv), n).map(|v| v.cloned());
        let mut e = JsObject::new();
        if truthy(g("rrule")?.as_ref()) {
            e.set("rrule", g("rrule")?.unwrap());
        }
        if has_length(g("exdates")?.as_ref()) {
            e.set("exdates", g("exdates")?.unwrap());
        }
        if has_length(g("skipDays")?.as_ref()) {
            e.set("skipDays", g("skipDays")?.unwrap());
        }
        for key in ["endDate", "spanMode", "customDurationMinutes", "pastCut"] {
            if truthy(g(key)?.as_ref()) {
                e.set(key, g(key)?.unwrap());
            }
        }
        let id = s_of(&[&u16s("invite-"), &to_str(g("eventId")?.as_ref())]);
        let u = |v: Option<Jv>| or_undef(v);
        if truthy(g("blocked")?.as_ref()) {
            e.set("id", id);
            let label = blocked_label(g("startTime")?.as_ref(), g("duration")?.as_ref(), g("customDurationMinutes")?.as_ref())?;
            e.set("title", Jv::Str(label));
            e.set("date", u(g("date")?));
            e.set("startTime", u(g("startTime")?));
            e.set("duration", u(g("duration")?));
            e.set("reminder", Jv::s("none"));
            e.set("color", Jv::s("gray"));
            e.set("organizerDeviceId", u(g("organizerDeviceId")?));
            e.set("shielded", Jv::Bool(true));
            e.set("revoked", u(g("revoked")?));
        } else {
            e.set("id", id);
            e.set("title", s_of(&[&u16s("📩 "), &to_str(g("title")?.as_ref())]));
            e.set("date", u(g("date")?));
            e.set("startTime", u(g("startTime")?));
            e.set("duration", u(g("duration")?));
            e.set("reminder", Jv::s("none"));
            e.set("color", Jv::s("purple"));
            e.set("address", u(g("address")?));
            let name = g("organizerName")?;
            let who = if truthy(name.as_ref()) {
                to_str(name.as_ref())
            } else {
                to_str(label_at[i].and_then(|at| ans.get(at)))
            };
            let note = g("note")?;
            let mut text = who;
            if truthy(note.as_ref()) {
                text.extend(u16s(" — "));
                text.extend(to_str(note.as_ref()));
            }
            e.set("note", Jv::Str(text));
            e.set("organizerDeviceId", u(g("organizerDeviceId")?));
            e.set("revoked", u(g("revoked")?));
            // 4115r: only to look at — the detail asks no answer.
            if matches!(g("viewer")?, Some(Jv::Bool(true))) {
                e.set("viewOnly", Jv::Bool(true));
            }
            // 4699n: kept on receipt only by a member of that group — the
            // group shows it, Alltag by the person's stage for it.
            if truthy(g("groupId")?.as_ref()) {
                e.set("groupId", g("groupId")?.unwrap());
            }
        }
        out.push(Jv::Obj(e));
    }
    let _ = keeps;
    Ok(Jv::Arr(out))
}

// ── the queue ───────────────────────────────────────────────────────────────

fn kind_of(item: Option<&Jv>) -> R<Option<Jv>> {
    Ok(get(item, "kind")?.cloned())
}

fn is_kind(k: Option<&Jv>, lit: &str) -> bool {
    k.is_some_and(|k| k.is_str(lit))
}

/// `pendingItemKey(item)`.
pub fn key(item: Option<&Jv>) -> R<Option<Jv>> {
    let k = kind_of(item)?;
    let by_event = ["invite", "rsvp", "invite_cancel"].iter().any(|l| is_kind(k.as_ref(), l));
    Ok(get(item, if by_event { "eventId" } else { "proposalId" })?.cloned())
}

/// `deliveryKindOfPendingCalendar(kind)`: the row, `undefined` for a kind it
/// does not know.
pub fn row(kind: Option<&Jv>) -> Option<&'static str> {
    const ROWS: [(&str, &str); 6] = [
        ("invite", "calendar"),
        ("invite_cancel", "calendar-revoke"),
        ("rsvp", "calendar-rsvp"),
        ("proposal", "calendar-proposal"),
        ("proposal_response", "calendar-proposal-response"),
        ("event_alternative_proposal", "calendar-counter"),
    ];
    ROWS.iter().find(|(k, _)| is_kind(kind, k)).map(|(_, r)| *r)
}

fn row_jv(kind: Option<&Jv>) -> Jv {
    row(kind).map_or_else(undef, Jv::s)
}

/// The history name of a kind in the send history (`histKindOf`).
pub fn hist(kind: Option<&Jv>) -> Jv {
    if is_kind(kind, "invite") {
        Jv::s("calendar_invite")
    } else {
        Jv::Null
    }
}

/// `sendingOfCalendarItem(item)`: the ledger record, or `null`.
pub fn sending(item: Option<&Jv>) -> R<Jv> {
    let id = get(item, "eventId")?;
    if !truthy(id) {
        return Ok(Jv::Null);
    }
    let k = kind_of(item)?;
    let prefix = if is_kind(k.as_ref(), "invite") {
        "invite:"
    } else if is_kind(k.as_ref(), "rsvp") {
        "answer:"
    } else if is_kind(k.as_ref(), "invite_cancel") {
        "withdraw:event:"
    } else {
        return Ok(Jv::Null);
    };
    Ok(s_of(&[&u16s(prefix), &to_str(id)]))
}

/// The stored entry of an order (`o.order`), `None` for a nullish one.
fn order_of(o: &Jv) -> R<Option<&Jv>> {
    Ok(get(Some(o), "order")?.filter(|q| !matches!(q, Jv::Null)))
}

fn receipt_of(o: &Jv) -> R<Jv> {
    Ok(or_undef(get(Some(o), "receipt")?.cloned()))
}

fn orders(a: &Jv) -> R<Vec<Jv>> {
    match arg(a, "orders") {
        Some(Jv::Arr(l)) => Ok(l.clone()),
        _ => Err(type_error("orders.filter is not a function")),
    }
}

/// `q?.kind === kind && pendingItemKey(q) === key`.
fn matches_entry(q: Option<&Jv>, kind: Option<&Jv>, k: Option<&Jv>) -> R<bool> {
    let qk = match q {
        Some(q) => get(Some(q), "kind")?,
        None => None,
    };
    if !same(qk, kind) {
        return Ok(false);
    }
    Ok(same(key(q)?.as_ref(), k))
}

/// `addCalendarPending`'s rules: what it drops, the order it parks, the row,
/// the receipt (`null`: the web mints a fresh one), the ledger records.
pub fn park(a: &Jv) -> R<Jv> {
    let item = arg(a, "item");
    let kind = kind_of(item)?;
    let k = key(item)?;
    let mut drops = Vec::new();
    for o in orders(a)? {
        let q = order_of(&o)?;
        let hit = matches_entry(q, kind.as_ref(), k.as_ref())?
            || (is_kind(kind.as_ref(), "invite_cancel")
                && is_kind(q.map(|q| get(Some(q), "kind")).transpose()?.flatten(), "invite")
                && same(get(q, "eventId")?, get(item, "eventId")?));
        if hit {
            drops.push(receipt_of(&o)?);
        }
    }
    let mut order = item.map(Jv::spread).unwrap_or_default();
    let attempts = order.remove("attempts").filter(|v| !matches!(def(Some(v)), None | Some(Jv::Null)));
    order.remove("triesUntil");
    let ack = get(item, "ackId")?;
    let receipt = match ack {
        Some(Jv::Str(s)) if !s.is_empty() => Jv::Str(s.clone()),
        _ => Jv::Null,
    };
    let first = if is_kind(kind.as_ref(), "invite") { s_of(&[&u16s("invite-first:"), &to_str(get(item, "eventId")?)]) } else { Jv::Null };
    Ok(obj(vec![
        ("drops", Jv::Arr(drops)),
        ("order", Jv::Obj(order)),
        ("attempts", attempts.unwrap_or(Jv::Num(0.0))),
        ("row", row(kind.as_ref()).map_or(Jv::Null, Jv::s)),
        ("receipt", receipt),
        ("sending", sending(item)?),
        ("first", first),
    ]))
}

/// `asPendingCalendar(order)`: the entry with the account-wide attempts and
/// its deadline.
pub fn item(o: Option<&Jv>) -> R<Jv> {
    let mut e = get(o, "order")?.map(Jv::spread).unwrap_or_default();
    let mut n = 0.0;
    if let Some(Jv::Obj(by)) = get(o, "attemptsBy")? {
        for (_, b) in by.iter() {
            if let Some(Jv::Num(x)) = def(Some(b)) {
                if *x != 0.0 && !x.is_nan() {
                    n += x;
                }
            }
        }
    }
    if n > 0.0 {
        e.set("attempts", Jv::Num(n));
    } else {
        e.remove("attempts");
    }
    match get(o, "triesUntil")? {
        Some(t) => e.set("triesUntil", t.clone()),
        None => {
            e.remove("triesUntil");
        }
    }
    Ok(Jv::Obj(e))
}

/// `removeCalendarPendingByAckIds`: the receipts a receipt clears and the
/// send history to forget.
pub fn by_ack(a: &Jv) -> R<Jv> {
    let ids: Vec<Jv> = match arg(a, "ackIds") {
        Some(Jv::Arr(l)) => l.clone(),
        _ => Vec::new(),
    };
    let mut receipts = Vec::new();
    let mut forget = Vec::new();
    for o in orders(a)? {
        let q = order_of(&o)?;
        let ack = match q {
            Some(q) => get(Some(q), "ackId")?,
            None => None,
        };
        if !matches!(ack, Some(Jv::Str(_))) || !ids.iter().any(|x| same(Some(x), ack)) {
            continue;
        }
        receipts.push(receipt_of(&o)?);
        let h = hist(kind_of(q)?.as_ref());
        if !matches!(h, Jv::Null) {
            forget.push(Jv::Arr(vec![h, or_undef(key(q)?)]));
        }
    }
    Ok(obj(vec![("receipts", Jv::Arr(receipts)), ("forget", Jv::Arr(forget))]))
}

/// The receipts of the orders of one entry (`kind` + `key`).
pub fn matching(a: &Jv) -> R<Jv> {
    let (kind, k) = (arg(a, "kind"), arg(a, "key"));
    let mut out = Vec::new();
    for o in orders(a)? {
        if matches_entry(order_of(&o)?, kind, k)? {
            out.push(receipt_of(&o)?);
        }
    }
    Ok(Jv::Arr(out))
}

/// The receipts of entries of a kind that no longer exists (3300g).
pub fn former(a: &Jv) -> R<Jv> {
    let mut out = Vec::new();
    for o in orders(a)? {
        let k = match order_of(&o)? {
            Some(q) => get(Some(q), "kind")?,
            None => None,
        };
        let name = to_str(k);
        if FORMER_SLOT_KINDS.iter().any(|f| u16s(f) == name) {
            out.push(receipt_of(&o)?);
        }
    }
    Ok(Jv::Arr(out))
}

/// The ask source (1816): every entry with a receipt id, as `{kind, id}`.
pub fn ask_items(a: &Jv) -> R<Jv> {
    let mut out = Vec::new();
    for o in orders(a)? {
        let e = item(Some(&o))?;
        if let Some(Jv::Str(id)) = get(Some(&e), "ackId")? {
            if !id.is_empty() {
                out.push(obj(vec![("kind", row_jv(get(Some(&e), "kind")?)), ("id", Jv::Str(id.clone()))]));
            }
        }
    }
    Ok(Jv::Arr(out))
}

/// `firstInvitationReachedBy`'s rule: the receipt to note, or `null`.
pub fn first_reached(a: &Jv) -> R<Jv> {
    let record = arg(a, "record");
    let target = to_str(arg(a, "target"));
    let t = String::from_utf16_lossy(&target);
    let receipt = match record {
        None | Some(Jv::Null) => None,
        Some(r) => get(get(Some(r), "parked")?, &t)?,
    };
    if !truthy(receipt) {
        return Ok(Jv::Null);
    }
    let reached = match record {
        Some(r) => get(get(Some(r), "reached")?, &t)?,
        None => None,
    };
    if same(reached, receipt) {
        return Ok(Jv::Null);
    }
    Ok(receipt.cloned().unwrap_or(Jv::Null))
}

/// The receipt id an entry goes out with towards this peer (`receiptIdToward`).
fn receipt_toward(row: &str, ack: Option<&Jv>, acks: bool) -> Jv {
    let Some(kind) = known_kind(Some(row)) else { return Jv::Null };
    match def(ack) {
        Some(Jv::Str(s)) if !s.is_empty() && receipt_id_toward(kind, Some("x"), acks).is_some() => Jv::Str(s.clone()),
        _ => Jv::Null,
    }
}

/// The send way of a kind and the member that holds its packet.
fn way(kind: Option<&Jv>) -> Option<(&'static str, &'static str)> {
    Some(match row(kind)? {
        "calendar" => ("invite", "invite"),
        "calendar-revoke" => ("cancel", "cancel"),
        "calendar-rsvp" => ("rsvp", "rsvp"),
        "calendar-proposal" => ("proposal", "proposal"),
        "calendar-proposal-response" => ("response", "response"),
        _ => ("alternative", "message"),
    })
}

/// What the flush does with one entry (before the line, the brake and the
/// spacing, which are the web's): `former` (cleared, 3300g), `ended` (its
/// trying is over — the entry stays; the history to forget), `stop` (a kind
/// this version does not know: the room's chain stops), or `send`.
pub fn step(cx: &Context, a: &Jv) -> R<Jv> {
    let item = arg(a, "item");
    let kind = kind_of(item)?;
    if FORMER_SLOT_KINDS.iter().any(|f| u16s(f) == to_str(kind.as_ref())) && matches!(kind, Some(Jv::Str(_))) {
        return Ok(obj(vec![("do", Jv::s("former"))]));
    }
    let k = or_undef(key(item)?);
    let until = match get(item, "triesUntil")? {
        Some(Jv::Num(t)) => Some(*t),
        _ => None,
    };
    if trying_ended(until, cx.clock.now()) {
        return Ok(obj(vec![("do", Jv::s("ended")), ("hist", hist(kind.as_ref())), ("key", k)]));
    }
    let (Some(r), Some((w, member))) = (row(kind.as_ref()), way(kind.as_ref())) else {
        return Ok(obj(vec![("do", Jv::s("stop"))]));
    };
    let acks = matches!(arg(a, "acks"), Some(Jv::Bool(true)));
    Ok(obj(vec![
        ("do", Jv::s("send")),
        ("way", Jv::s(w)),
        ("row", Jv::s(r)),
        ("key", k),
        ("msg", or_undef(get(item, member)?.cloned())),
        ("receipt", receipt_toward(r, get(item, "ackId")?, acks)),
    ]))
}

/// After a send the line took: `bump` (waits for this peer's receipt) or
/// `remove` (its own send success clears it, an older peer, 1975).
pub fn after(a: &Jv) -> R<Jv> {
    let item = arg(a, "item");
    let acks = matches!(arg(a, "acks"), Some(Jv::Bool(true)));
    let waits = row(kind_of(item)?.as_ref()).is_some_and(|r| !matches!(receipt_toward(r, get(item, "ackId").ok().flatten(), acks), Jv::Null));
    Ok(Jv::s(if waits { "bump" } else { "remove" }))
}

/// The cap (1831): at `n` unacknowledged runs the trying ends, the entry
/// stays; `{end, hist, key}`.
pub fn capped(a: &Jv) -> R<Jv> {
    let item = arg(a, "item");
    let kind = kind_of(item)?;
    let n = match arg(a, "n") {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    };
    let cap = row(kind.as_ref()).and_then(|r| known_kind(Some(r))).and_then(quiet_after_for);
    match cap {
        Some(c) if n >= c as f64 => Ok(obj(vec![("end", Jv::Bool(true)), ("hist", hist(kind.as_ref())), ("key", or_undef(key(item)?))])),
        _ => Ok(obj(vec![("end", Jv::Bool(false))])),
    }
}

// ── the shield ──────────────────────────────────────────────────────────────

/// `shieldWithheldDelivery(ev)`: shielded, but without a release list (1389).
pub fn withheld(ev: Option<&Jv>) -> R<bool> {
    Ok(matches!(get(ev, "shielded")?, Some(Jv::Bool(true))) && get(ev, "shieldedRecipients")?.is_none())
}

/// `inviteTargets(ev, me)` — the invitees and the viewers who are not invited.
pub fn targets(a: &Jv) -> R<Jv> {
    let (ev, me) = (arg(a, "ev"), arg(a, "me"));
    if withheld(ev)? {
        return Ok(Jv::Arr(Vec::new()));
    }
    let invitees = match get(ev, "invitees")? {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Arr(l)) => l.clone(),
        Some(_) => return Err(type_error("ev.invitees.map is not a function")),
    };
    let viewers = viewers_of(ev)?;
    let invited = invitee_ids(&invitees)?;
    // 4115r: the viewers of a group entry get it too (view-only, `message`);
    // a viewer who is invited as well stays an invitee — as a person, any of
    // their devices, which is the web's (`same`).
    let mut need = Vec::new();
    let open: Vec<&Jv> = viewers.iter().filter(|v| !invited.iter().any(|i| same(Some(i), Some(v)))).collect();
    for v in &open {
        for i in &invited {
            need.push(need_of("same", Jv::Arr(vec![i.clone(), (*v).clone()])));
        }
    }
    let ans = match asked(a, need) {
        Asked::Need(n) => return Ok(need_answer(n)),
        Asked::Ans(ans) => ans,
    };
    let mut out: Vec<Jv> = Vec::new();
    let push = |id: Option<&Jv>, out: &mut Vec<Jv>| {
        if truthy(id) && !same(id, me) && !out.iter().any(|o| same(Some(o), id)) {
            out.push(id.cloned().unwrap());
        }
    };
    for i in &invitees {
        push(get(Some(i), "deviceId")?, &mut out);
    }
    for (k, v) in open.iter().enumerate() {
        let at = k * invited.len();
        if !(0..invited.len()).any(|j| yes(ans, at + j)) {
            push(Some(v), &mut out);
        }
    }
    Ok(Jv::Arr(out))
}

/// The entry's `viewers` (4115r) — an absent or non-list field is none.
fn viewers_of(ev: Option<&Jv>) -> R<Vec<Jv>> {
    Ok(match get(ev, "viewers")? {
        Some(Jv::Arr(l)) => l.iter().filter(|v| matches!(v, Jv::Str(_))).cloned().collect(),
        _ => Vec::new(),
    })
}

/// The invitees' device ids that are set.
fn invitee_ids(invitees: &[Jv]) -> R<Vec<Jv>> {
    let mut out = Vec::new();
    for i in invitees {
        if let Some(id) = get(Some(i), "deviceId")? {
            if truthy(Some(id)) {
                out.push(id.clone());
            }
        }
    }
    Ok(out)
}

fn list_arg(a: &Jv, n: &str) -> R<Vec<Jv>> {
    match arg(a, n) {
        Some(Jv::Arr(l)) => Ok(l.clone()),
        _ => Err(type_error(&format!("{n}.filter is not a function"))),
    }
}

/// `uninvitedPersons(before, after, me)` — a person no longer invited under
/// any of their devices; whether two devices are one person is the web's.
pub fn uninvited(a: &Jv) -> R<Jv> {
    let (before, after) = (list_arg(a, "before")?, list_arg(a, "after")?);
    let me = arg(a, "me");
    let mut need = Vec::new();
    for id in before.iter().filter(|id| !same(Some(id), me)) {
        for keep in &after {
            need.push(need_of("same", Jv::Arr(vec![keep.clone(), id.clone()])));
        }
    }
    let ans = match asked(a, need) {
        Asked::Need(n) => return Ok(need_answer(n)),
        Asked::Ans(ans) => ans,
    };
    let mut out = Vec::new();
    let mut at = 0;
    for id in &before {
        if same(Some(id), me) {
            continue;
        }
        let kept = (0..after.len()).any(|j| yes(ans, at + j));
        at += after.len();
        if !kept {
            out.push(id.clone());
        }
    }
    Ok(Jv::Arr(out))
}

/// `buildCalendarInviteMessage(ev, to, name, me)` — `name` is what the own
/// name gate lets this recipient see (the web's).
pub fn message(a: &Jv) -> R<Jv> {
    let ev = arg(a, "ev");
    let to = arg(a, "to");
    let g = |n: &str| get(ev, n).map(|v| v.cloned());
    // The shield (1179): a recipient outside the release list — as a person,
    // any of their devices — gets the bare time window.
    let mut need = Vec::new();
    let mut open = true;
    if truthy(g("shielded")?.as_ref()) {
        if let Some(list) = g("shieldedRecipients")? {
            let ids = list.iterate()?;
            if !ids.iter().any(|x| same(Some(x), to)) {
                open = false;
                for id in ids {
                    need.push(need_of("same", Jv::Arr(vec![id, or_undef(to.cloned())])));
                }
            }
        }
    }
    // 4115r: a viewer — not invited, as a person, but one of the entry's
    // viewers — gets the whole entry marked `viewer` (no answer asked).
    let shield_n = if open { 0 } else { need.len() };
    let viewers = viewers_of(ev)?;
    let invitees = match g("invitees")? {
        Some(Jv::Arr(l)) if !viewers.is_empty() => invitee_ids(&l)?,
        _ => Vec::new(),
    };
    let direct_invitee = invitees.iter().any(|i| same(Some(i), to));
    let direct_viewer = viewers.iter().any(|v| same(Some(v), to));
    let (mut viewer_at, mut invitee_at) = (Vec::new(), Vec::new());
    if !viewers.is_empty() && !direct_invitee {
        if !direct_viewer {
            for v in &viewers {
                viewer_at.push(need.len());
                need.push(need_of("same", Jv::Arr(vec![v.clone(), or_undef(to.cloned())])));
            }
        }
        for i in &invitees {
            invitee_at.push(need.len());
            need.push(need_of("same", Jv::Arr(vec![i.clone(), or_undef(to.cloned())])));
        }
    }
    let ans = match asked(a, need) {
        Asked::Need(n) => return Ok(need_answer(n)),
        Asked::Ans(ans) => ans,
    };
    let blocked = !open && !(0..shield_n).any(|i| yes(ans, i));
    let viewer = !viewers.is_empty()
        && !direct_invitee
        && (direct_viewer || viewer_at.iter().any(|&i| yes(ans, i)))
        && !invitee_at.iter().any(|&i| yes(ans, i));
    let organizer = match g("organizerDeviceId")? {
        None | Some(Jv::Null) => or_undef(arg(a, "me").cloned()),
        Some(o) => o,
    };
    let mut m = JsObject::new();
    m.set("_t", Jv::s("calendar_invite"));
    m.set("eventId", or_undef(g("id")?));
    m.set("date", or_undef(g("date")?));
    m.set("startTime", or_undef(g("startTime")?));
    m.set("duration", or_undef(g("duration")?));
    m.set("organizerDeviceId", organizer);
    m.set("organizerName", or_undef(arg(a, "name").cloned()));
    let (date, end) = (g("date")?, g("endDate")?);
    let spans = truthy(end.as_ref()) && gt(end.as_ref(), date.as_ref());
    if truthy(g("rrule")?.as_ref()) {
        m.set("rrule", g("rrule")?.unwrap());
    }
    if truthy(g("rrule")?.as_ref()) && has_length(g("exdates")?.as_ref()) {
        m.set("exdates", g("exdates")?.unwrap());
    }
    if spans && has_length(g("skipDays")?.as_ref()) {
        m.set("skipDays", g("skipDays")?.unwrap());
    }
    if spans {
        m.set("endDate", end.clone().unwrap());
    }
    if spans && truthy(g("spanMode")?.as_ref()) {
        m.set("spanMode", g("spanMode")?.unwrap());
    }
    if g("duration")?.is_some_and(|d| d.is_str("custom")) && truthy(g("customDurationMinutes")?.as_ref()) {
        m.set("customDurationMinutes", g("customDurationMinutes")?.unwrap());
    }
    if truthy(g("splitFrom")?.as_ref()) {
        m.set("splitFrom", g("splitFrom")?.unwrap());
    }
    if blocked {
        m.set("title", Jv::s(""));
        m.set("blocked", Jv::Bool(true));
    } else {
        m.set("title", or_undef(g("title")?));
        m.set("note", or_undef(g("note")?));
        m.set("address", or_undef(g("address")?));
        // Never together with `blocked` — a viewer sees the whole entry.
        if viewer {
            m.set("viewer", Jv::Bool(true));
        }
        // 4699n: the Kreis group it was made in — the receiver keeps it only
        // where he is a member of that group (his app's check), so the group
        // shows it there by its group id. Not in the busy-only variant.
        if truthy(g("groupId")?.as_ref()) {
            m.set("groupId", g("groupId")?.unwrap());
        }
    }
    Ok(Jv::Obj(m))
}

// ── the answer, the cancellation, the deletion (4460cj) ────────────────────

/// `answerInvitation`'s way: `null` (no such invitation — nothing stored,
/// nothing sent), `{send: false}` (a viewer, 4115r: the organizer asked no
/// answer, it stays on my own devices) or `{send: true, organizer}`.
pub fn answer_way(cx: &Context, event_id: Option<&Jv>) -> R<Jv> {
    let Some(inv) = find(cx, event_id)? else { return Ok(Jv::Null) };
    if truthy(get(Some(&inv), "viewer")?) {
        return Ok(obj(vec![("send", Jv::Bool(false))]));
    }
    Ok(obj(vec![("send", Jv::Bool(true)), ("organizer", or_undef(get(Some(&inv), "organizerDeviceId")?.cloned()))]))
}

/// `handleCalendarInviteCancel`'s way (817h, 2076bf): `{do: "held"}` (no
/// invitation here — it may wait in the consent queue or on a guardian),
/// `{do: "refuse"}` (the line is not the organizer's account; asked as
/// `proven`), or `{do: "cancel", origin, at}` — the origin `deleted` unless
/// named, the time the sender's `deletedAt` (`parsed`, the platform's
/// `Date.parse`) when it is one, else now.
pub fn cancel_way(cx: &Context, a: &Jv) -> R<Jv> {
    let Some(inv) = find(cx, arg(a, "eventId"))? else { return Ok(obj(vec![("do", Jv::s("held"))])) };
    let need = vec![need_of("proven", or_undef(get(Some(&inv), "organizerDeviceId")?.cloned()))];
    let ans = match asked(a, need) {
        Asked::Need(n) => return Ok(need_answer(n)),
        Asked::Ans(ans) => ans,
    };
    if !yes(ans, 0) {
        return Ok(obj(vec![("do", Jv::s("refuse"))]));
    }
    let origin = match def(arg(a, "origin")) {
        None | Some(Jv::Null) => Jv::s("deleted"),
        Some(o) => o.clone(),
    };
    let parsed = arg(a, "parsed");
    let at = if truthy(arg(a, "deletedAt")) && truthy(parsed) { parsed.cloned().unwrap_or(Jv::Null) } else { Jv::Num(cx.clock.now() as f64) };
    Ok(obj(vec![("do", Jv::s("cancel")), ("origin", origin), ("at", at)]))
}

/// `deleteRevokedInvitations(eventIds)` (5373): only withdrawn ones go, in
/// one write; the rest stays as the loader shows it. The ids that went.
pub fn drop_revoked(cx: &Context, ids: Option<&Jv>) -> R<Jv> {
    // `new Set(null)` and `new Set(undefined)` are empty; anything else must iterate.
    let wanted = super::js::unique(super::js::iterate_or_empty(ids)?);
    if wanted.is_empty() {
        return Ok(Jv::Arr(Vec::new()));
    }
    let list = load(cx);
    let id_of = |i: &Jv| -> R<Jv> { Ok(get(Some(i), "eventId")?.cloned().unwrap_or_else(undef)) };
    let mut gone = Vec::new();
    for i in &list {
        let id = id_of(i)?;
        if wanted.iter().any(|w| super::js::same_value_zero(w, &id)) && truthy(get(Some(i), "revoked")?) {
            gone.push(id);
        }
    }
    if gone.is_empty() {
        return Ok(Jv::Arr(Vec::new()));
    }
    // Every entry under an id that went goes — a second one under the same
    // id with it, withdrawn or not (the web's filter by id).
    let mut kept = Vec::with_capacity(list.len());
    for i in list {
        if !gone.iter().any(|g| super::js::same_value_zero(g, &id_of(&i).unwrap_or_else(|_| undef()))) {
            kept.push(i);
        }
    }
    save(cx, &Jv::Arr(kept))?;
    Ok(Jv::Arr(gone))
}

// ── the old device-local queue (4460ct) ────────────────────────────────────

/// `migrateLegacyCalendarQueue` for one room's old text
/// (`aregoland_calendar_pending_<room>`, 1817, 1831t): the entries to park,
/// each as it stood (the park carries its counter), with the runs the move
/// notes on top (`notes`, the old loop's `n < (attempts ?? 0)` — at most
/// [`super::task_invitations::LEGACY_NOTES_MAX`]) and the deadline it pulls
/// down to (`until`, any number; else `null`). Only an object with a kind
/// moves; a text that is no list moves nothing (the web threw on `null`, an
/// object or a number, and threw again at every start).
pub fn legacy(a: &Jv) -> R<Jv> {
    let list = match arg(a, "text") {
        Some(Jv::Str(t)) => match Jv::parse(&String::from_utf16_lossy(t)) {
            Some(Jv::Arr(l)) => l,
            _ => Vec::new(),
        },
        _ => Vec::new(),
    };
    let mut out = Vec::new();
    for x in list {
        if !matches!(x, Jv::Obj(_)) || !truthy(get(Some(&x), "kind")?) {
            continue;
        }
        let tries = match def(get(Some(&x), "attempts")?) {
            None | Some(Jv::Null) => 0.0,
            v => super::js::to_num(v),
        };
        let notes = if tries > 0.0 { tries.ceil().min(super::task_invitations::LEGACY_NOTES_MAX) } else { 0.0 };
        let until = match def(get(Some(&x), "triesUntil")?) {
            Some(Jv::Num(t)) => Jv::Num(*t),
            _ => Jv::Null,
        };
        out.push(obj(vec![("item", x), ("notes", Jv::Num(notes)), ("until", until)]));
    }
    Ok(Jv::Arr(out))
}

// ── the questions and actions of the part ───────────────────────────────────

/// A question of part `invitations`.
pub fn query(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(match q {
        "load" => Some(Jv::Arr(load(cx))),
        "get" => find(cx, g("eventId"))?,
        "revoked" => Some(Jv::Bool(match find(cx, g("eventId"))? {
            Some(inv) => truthy(get(Some(&inv), "revoked")?),
            None => false,
        })),
        "series" => series(cx, a)?,
        "keep" => keep(cx, g("eventId"), g("id"))?,
        "toEvents" => Some(to_events(a)?),
        "key" => key(g("item"))?,
        "row" => row(g("kind")).map(Jv::s),
        "hist" => Some(hist(g("kind"))),
        "sending" => Some(sending(g("item"))?),
        "park" => Some(park(a)?),
        "item" => Some(item(g("order"))?),
        "byAck" => Some(by_ack(a)?),
        "match" => Some(matching(a)?),
        "former" => Some(former(a)?),
        "askItems" => Some(ask_items(a)?),
        "firstReached" => Some(first_reached(a)?),
        "step" => Some(step(cx, a)?),
        "after" => Some(after(a)?),
        "capped" => Some(capped(a)?),
        "withheld" => Some(Jv::Bool(withheld(g("ev"))?)),
        "targets" => Some(targets(a)?),
        "uninvited" => Some(uninvited(a)?),
        "message" => Some(message(a)?),
        "gate" => Some(gate(a)?),
        "answerWay" => Some(answer_way(cx, g("eventId"))?),
        "legacy" => Some(legacy(a)?),
        "cancelWay" => Some(cancel_way(cx, a)?),
        other => return Err(CoreError::Format(format!("day invitations question: unknown variant `{other}`"))),
    })
}

/// An action of part `invitations`.
pub fn act(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(match q {
        "save" => {
            save(cx, g("list").unwrap_or(&Jv::Null))?;
            None
        }
        "add" => Some(add(cx, g("inv"), matches!(g("tombstoned"), Some(Jv::Bool(true))))?),
        "rsvp" => rsvp(cx, g("eventId"), g("status"))?,
        "remove" => {
            remove(cx, g("eventId"))?;
            None
        }
        "cancel" => Some(cancel(cx, g("eventId"), g("origin"), g("at"))?),
        "dropRevoked" => Some(drop_revoked(cx, g("eventIds"))?),
        other => return Err(CoreError::Format(format!("day invitations action: unknown variant `{other}`"))),
    })
}

// ── the gate of an incoming invitation (4460b) ─────────────────────────────

/// `gate` — the consent decision for an incoming `calendar_invite` (3005u,
/// 3195f, 4175), moved from `src/app/lib/calendar-invite-gate.ts` (4460b).
/// The three things it asks live on the web (`seriesInvitationOf`, the
/// consent gate `gateIncomingShare`, `childInviteGoesToGuardian`), so the
/// call is a dialogue: each answer names the next thing to ask
/// (`{"ask": "series", splitFrom, peerId}`, `{"ask": "share", share}`,
/// `{"ask": "guardian", kind, objectId}`) until it ends with `{"done":
/// {toGuardian}}`. What was answered comes back in `facts` (`series`,
/// `gate`, `guardian` — the answers as they were).
///
/// * A split piece's series is looked up only for an invitation not stored
///   yet — a stored one is answered as it is, never as a series piece.
/// * The consent gate gets the invitation's event and organizer, the line's
///   peer, the title (blank for a blocked invitation, the shield's) and
///   whether a taken-up series carries it; `payload` is a place the adapter
///   fills with what would be stored.
/// * The guardian is asked only for an invitation the gate dropped that is
///   not blocked (4175); otherwise it does not go to the guardian.
fn gate(a: &Jv) -> R<Jv> {
    let invite = arg(a, "invite");
    let peer = || or_undef(arg(a, "peerId").cloned());
    let facts = arg(a, "facts");
    let fact = |k: &str| -> R<Option<&Jv>> {
        Ok(match def(facts) {
            Some(Jv::Obj(o)) if o.contains(k) => Some(o.get(k).unwrap_or(&Jv::Null)),
            _ => None,
        })
    };
    let series = if truthy(arg(a, "existing")) {
        false
    } else {
        match fact("series")? {
            Some(v) => truthy(Some(v)),
            None => {
                let split_from = or_undef(get(invite, "splitFrom")?.cloned());
                return Ok(obj(vec![("ask", Jv::s("series")), ("splitFrom", split_from), ("peerId", peer())]));
            }
        }
    };
    let blocked = truthy(get(invite, "blocked")?);
    let Some(gate) = fact("gate")? else {
        let title = if blocked { Jv::s("") } else { or_undef(get(invite, "title")?.cloned()) };
        let share = obj(vec![
            ("kind", Jv::s("calendar")),
            ("objectId", or_undef(get(invite, "eventId")?.cloned())),
            ("fromDeviceId", or_undef(get(invite, "organizerDeviceId")?.cloned())),
            ("peerId", peer()),
            ("title", title),
            ("payload", Jv::Null),
            ("seriesPiece", Jv::Bool(series)),
        ]);
        return Ok(obj(vec![("ask", Jv::s("share")), ("share", share)]));
    };
    let to_guardian = if !gate.is_str("dropped") || blocked {
        Jv::Bool(false)
    } else {
        match fact("guardian")? {
            Some(v) => v.clone(),
            None => {
                let object_id = or_undef(get(invite, "eventId")?.cloned());
                return Ok(obj(vec![("ask", Jv::s("guardian")), ("kind", Jv::s("calendar")), ("objectId", object_id)]));
            }
        }
    };
    Ok(obj(vec![("done", obj(vec![("toGuardian", to_guardian)]))]))
}
