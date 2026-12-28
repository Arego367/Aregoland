//! The absence state of a Haus (card 6 6.11 „Status / Abwesenheit", 189f,
//! 379d), moved from `src/app/lib/member-absence.ts`, `absence-sync.ts` and
//! `absence-pending.ts` (cover 4026, card 5 part 9).
//!
//! A member reports themselves (or, as a guardian, their child) sick, on
//! holiday, working from home or away otherwise, from a day and maybe until
//! one. The Haus's founder holds the truth: the full list. A member's device
//! sends its report or withdrawal to the founder's devices; the acting
//! founder device takes it, then hands every member a view filtered for
//! them — a moderator (founder, admin, or a role with `viewAbsenceDetails`)
//! everything with the notes, everybody else only their own.
//!
//! This part holds the store `aregoland_absence_statuses` (read past the
//! shelf as the web read it, anything unparsable is `[]`, written as
//! `JSON.stringify` writes it), its readers and writers, which absences still
//! go out, a member's view, the distribution and the answer to a member's
//! `request_sync`, the founder's half of a report and of a withdrawal, who a
//! relay message speaks for and its outbox key.
//!
//! What stays on the web: the random id and the report's time (the adapter
//! makes them), the local day (`todayLocal`, handed in as `today`), the P2P
//! sending and the outbox queue (transport), the change event and the
//! „storage full" error the screen shows, which identity answers in a Haus,
//! which devices are the founder's and whether a sync came from one (card 6,
//! `founder-acting.ts`), and the Haus record itself (card 6's store — the
//! adapter hands it in).
//!
//! A fix against the web code (4026): the founder took a report under the id
//! of somebody else's absence — the upsert replaces by id, so a member who
//! knew an id (a moderator sees them all) wiped another's absence and laid
//! their own in its place. A report whose id stands for another reporter or
//! another Haus is refused now; the web got the fix in the same cover.

use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{type_error, Jv};
use crate::viewmodel::{Context, CoreError};

use super::bookings::{filter, is, list, load as load_key, position};
use super::js::{self, def, ge, get, gt, lt, same, same_value_zero, to_str, truthy, R};
use super::{arg, store};

/// The types a report may carry (`AbsenceStatusType`).
const TYPES: [&str; 4] = ["sick", "vacation", "homeoffice", "other"];

fn unknown(q: &str) -> CoreError {
    CoreError::Format(format!("day absence question: unknown variant `{q}`"))
}

// ── the store ──────────────────────────────────────────────────────────────

/// `loadAbsenceStatuses`: `JSON.parse(getItem ?? "[]")`, `[]` where it throws.
pub fn load(cx: &Context) -> Jv {
    load_key(cx, &keys::AREGOLAND_ABSENCE_STATUSES)
}

/// `writeAbsenceStatuses`: `true` when the store took it.
fn write(cx: &Context, v: &Jv) -> bool {
    store::stringify(v).is_some_and(|text| store::write(cx, &keys::AREGOLAND_ABSENCE_STATUSES, &text))
}

/// `findAbsenceStatus(id)`.
fn find(cx: &Context, id: Option<&Jv>) -> R<Option<Jv>> {
    let all = load(cx);
    let a = list(&all, "find")?;
    Ok(position(a, |s| is(s, "id", id))?.map(|i| a[i].clone()))
}

/// `getAbsencesBySpace(spaceId)`.
fn by_space(cx: &Context, space_id: Option<&Jv>) -> R<Vec<Jv>> {
    filter(list(&load(cx), "filter")?, |s| is(s, "spaceId", space_id))
}

/// `getActiveAbsences(spaceId, date)`: begun by that day and not ended before it.
fn active(cx: &Context, space_id: Option<&Jv>, date: Option<&Jv>) -> R<Vec<Jv>> {
    filter(&by_space(cx, space_id)?, |s| {
        if gt(get(Some(s), "startDate")?, date) {
            return Ok(false);
        }
        let end = get(Some(s), "endDate")?;
        Ok(!(truthy(end) && lt(end, date)))
    })
}

/// `relevantAbsences(spaceId, today)`: what still goes out — everything but
/// what ended before today (a future one stays, the replace must not lose it).
fn relevant(cx: &Context, space_id: Option<&Jv>, today: Option<&Jv>) -> R<Vec<Jv>> {
    filter(&by_space(cx, space_id)?, |s| {
        let end = get(Some(s), "endDate")?;
        Ok(!truthy(end) || ge(end, today))
    })
}

/// `putAbsenceStatus(record)`: in by id, a record with that id replaced.
fn put(cx: &Context, record: Option<&Jv>) -> R<bool> {
    let all = load(cx);
    // `record.id` is read per element, as the filter's callback reads it.
    let mut kept = filter(list(&all, "filter")?, |s| Ok(!same(get(Some(s), "id")?, get(record, "id")?)))?;
    kept.push(js::or_undef(record.cloned()));
    Ok(write(cx, &Jv::Arr(kept)))
}

/// `dropAbsenceStatus(id)`.
fn drop_one(cx: &Context, id: Option<&Jv>) -> R<bool> {
    let kept = filter(list(&load(cx), "filter")?, |s| Ok(!is(s, "id", id)?))?;
    Ok(write(cx, &Jv::Arr(kept)))
}

/// `placeAbsencesForSpace(spaceId, records)`: one Haus's set replaced, the
/// other Häuser kept.
fn replace(cx: &Context, space_id: Option<&Jv>, records: Option<&Jv>) -> R<bool> {
    let mut kept = filter(list(&load(cx), "filter")?, |s| Ok(!is(s, "spaceId", space_id)?))?;
    let records = def(records).ok_or_else(|| type_error("Cannot read properties of undefined (reading 'filter')"))?;
    kept.extend(filter(list(records, "filter")?, |r| is(r, "spaceId", space_id))?);
    Ok(write(cx, &Jv::Arr(kept)))
}

// ── members and roles ──────────────────────────────────────────────────────

/// `a?.k` — `undefined` and `null` give `undefined`.
fn opt<'a>(a: Option<&'a Jv>, k: &str) -> R<Option<&'a Jv>> {
    match def(a) {
        None | Some(Jv::Null) => Ok(None),
        some => get(some, k),
    }
}

/// `x.some(...)` on a value read with `?.`: `undefined`/`null` stay out.
fn some_of(v: Option<&Jv>, f: impl FnMut(&Jv) -> R<bool>) -> R<Option<bool>> {
    match def(v) {
        None | Some(Jv::Null) => Ok(None),
        Some(x) => Ok(Some(position(list_of(x, "some")?, f)?.is_some())),
    }
}

/// The array an array method runs on; a text or anything else has none.
fn list_of<'a>(v: &'a Jv, method: &str) -> R<&'a Vec<Jv>> {
    match v {
        Jv::Arr(a) => Ok(a),
        _ => Err(type_error(&format!("value.{method} is not a function"))),
    }
}

/// `space.members ?? []`.
fn members(space: Option<&Jv>) -> R<Vec<Jv>> {
    Ok(match def(get(space, "members")?) {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Arr(a)) => a.clone(),
        Some(_) => return Err(type_error("space.members.some is not a function")),
    })
}

/// `memberHasDevice(member, deviceId)` (card 6, `spaces-domain.ts`): the
/// member's own device id or one of its sibling devices.
fn has_device(m: &Jv, device: Option<&Jv>) -> R<bool> {
    if !truthy(device) {
        return Ok(false);
    }
    if same(get(Some(m), "deviceId")?, device) {
        return Ok(true);
    }
    let devices = opt(get(Some(m), "memberDevices")?, "devices")?;
    Ok(some_of(devices, |d| Ok(same(opt(Some(d), "deviceId")?, device)))? == Some(true))
}

/// `(space.members ?? []).some(m => memberHasDevice(m, deviceId))`.
fn is_member(space: Option<&Jv>, device: Option<&Jv>) -> R<bool> {
    let ms = members(space)?;
    Ok(position(&ms, |m| has_device(m, device))?.is_some())
}

/// `memberRoleList(member)`: `roles` when it has a length, else `[role]` or `[]`.
fn roles(m: &Jv) -> R<Jv> {
    let r = get(Some(m), "roles")?;
    if truthy(r) {
        let r = r.unwrap();
        let len = match r {
            Jv::Arr(a) => a.len() as f64,
            Jv::Str(s) => s.len() as f64,
            Jv::Obj(_) => js::to_num(get(Some(r), "length")?),
            _ => f64::NAN,
        };
        if len > 0.0 {
            return Ok(r.clone());
        }
    }
    let role = get(Some(m), "role")?;
    Ok(Jv::Arr(if truthy(role) { vec![role.unwrap().clone()] } else { Vec::new() }))
}

/// `roles.includes(x)`: an array by SameValueZero, a text by its substrings.
fn includes(roles: &Jv, x: Option<&Jv>) -> R<bool> {
    match roles {
        Jv::Arr(a) => {
            let x = js::or_undef(def(x).cloned());
            Ok(a.iter().any(|r| same_value_zero(r, &x)))
        }
        Jv::Str(s) => {
            let n = to_str(x);
            Ok(n.is_empty() || s.windows(n.len()).any(|w| w == n.as_slice()))
        }
        _ => Err(type_error("roles.includes is not a function")),
    }
}

/// `isModerator(space, member)`: founder, admin, or a custom role of the
/// member that may see the details.
fn is_moderator(space: Option<&Jv>, member: Option<&Jv>) -> R<bool> {
    let Some(m) = def(member).filter(|m| m.truthy()) else { return Ok(false) };
    let roles = roles(m)?;
    if includes(&roles, Some(&Jv::s("founder")))? || includes(&roles, Some(&Jv::s("admin")))? {
        return Ok(true);
    }
    let custom = match def(get(space, "customRoles")?) {
        None | Some(Jv::Null) => return Ok(false),
        Some(c) => list_of(c, "some")?,
    };
    Ok(position(custom, |cr| Ok(includes(&roles, get(Some(cr), "name")?)? && truthy(get(get(Some(cr), "permissions")?, "viewAbsenceDetails")?)))?.is_some())
}

// ── the views ──────────────────────────────────────────────────────────────

/// `absenceViewForMember(space, all, memberId)`: a moderator everything,
/// everybody else what they reported or what is about them.
fn view(space: Option<&Jv>, all: Option<&Jv>, member_id: Option<&Jv>) -> R<Jv> {
    let ms = members(space)?;
    let member = position(&ms, |m| has_device(m, member_id))?.map(|i| &ms[i]);
    if is_moderator(space, member)? {
        return Ok(js::or_undef(all.cloned()));
    }
    let all = def(all).ok_or_else(|| type_error("Cannot read properties of undefined (reading 'filter')"))?;
    // 7170: „mine" is the member's, reported on whichever of their devices.
    let own = |id: Option<&Jv>| -> R<bool> { Ok(same(id, member_id) || member.map_or(Ok(false), |m| has_device(m, id))?) };
    Ok(Jv::Arr(filter(list(all, "filter")?, |a| Ok(own(get(Some(a), "memberId")?)? || own(get(Some(a), "reportedBy")?)?))?))
}

/// `{kind: "sync", spaceId, senderId, absences}`.
fn sync_message(space_id: Option<&Jv>, sender: Option<&Jv>, absences: Jv) -> Jv {
    let mut o = JsObject::new();
    o.set("kind", Jv::s("sync"));
    o.set("spaceId", js::or_undef(space_id.cloned()));
    o.set("senderId", js::or_undef(sender.cloned()));
    o.set("absences", absences);
    Jv::Obj(o)
}

/// `absenceDistribution(spaceId, space, senderId, today)`: one view per
/// device of each member with a device id, in member order (7170: until then
/// only the device that joined) — `{to, message}`.
fn distribute(cx: &Context, space_id: Option<&Jv>, space: Option<&Jv>, sender: Option<&Jv>, today: Option<&Jv>) -> R<Vec<Jv>> {
    let all = Jv::Arr(relevant(cx, space_id, today)?);
    let mut ids: Vec<Jv> = Vec::new();
    let mut add = |id: Option<&Jv>| {
        if let Some(Jv::Str(s)) = id {
            if !s.is_empty() && !ids.iter().any(|x| same(Some(x), id)) {
                ids.push(Jv::Str(s.clone()));
            }
        }
    };
    for m in members(space)? {
        let first = get(Some(&m), "deviceId")?;
        add(first);
        if !truthy(first) {
            continue;
        }
        if let Some(Jv::Arr(devices)) = opt(get(Some(&m), "memberDevices")?, "devices")? {
            for d in devices {
                add(opt(Some(d), "deviceId")?);
            }
        }
    }
    let mut out = Vec::new();
    for to in ids {
        let message = sync_message(space_id, sender, view(space, Some(&all), Some(&to))?);
        let mut o = JsObject::new();
        o.set("to", to);
        o.set("message", message);
        out.push(Jv::Obj(o));
    }
    Ok(out)
}

/// `answerAbsenceSync`: the requester's view, or `null` for a non-member.
fn answer_sync(cx: &Context, space_id: Option<&Jv>, space: Option<&Jv>, requester: Option<&Jv>, me: Option<&Jv>, today: Option<&Jv>) -> R<Jv> {
    if !is_member(space, requester)? {
        return Ok(Jv::Null);
    }
    let all = Jv::Arr(relevant(cx, space_id, today)?);
    Ok(sync_message(space_id, me, view(space, Some(&all), requester)?))
}

// ── the founder's half ─────────────────────────────────────────────────────

/// `isAcceptableReport`: this Haus, a known type, a start day, a member
/// reporting for themselves or their child — and an id that is not another's.
fn acceptable(cx: &Context, space: Option<&Jv>, a: &Jv) -> R<bool> {
    let g = |k: &str| get(Some(a), k);
    if !same(g("spaceId")?, get(space, "id")?) {
        return Ok(false);
    }
    if !def(g("type")?).is_some_and(|t| TYPES.iter().any(|x| t.is_str(x))) {
        return Ok(false);
    }
    if !truthy(g("startDate")?) {
        return Ok(false);
    }
    if !is_member(space, g("reportedBy")?)? {
        return Ok(false);
    }
    let own = same(g("memberId")?, g("reportedBy")?);
    let child = truthy(g("childId")?) && same(g("memberId")?, g("childId")?);
    if !own && !child {
        return Ok(false);
    }
    let all = load(cx);
    let taken = position(list(&all, "some")?, |s| {
        Ok(is(s, "id", g("id")?)? && (!is(s, "reportedBy", g("reportedBy")?)? || !is(s, "spaceId", g("spaceId")?)?))
    })?;
    Ok(taken.is_none())
}

/// `acceptAbsenceReport`: `null` refused, `true` stored, `false` the store refused.
fn accept_report(cx: &Context, space: Option<&Jv>, absence: Option<&Jv>) -> R<Jv> {
    let Some(a) = def(absence).filter(|a| a.truthy()) else { return Ok(Jv::Null) };
    if !acceptable(cx, space, a)? {
        return Ok(Jv::Null);
    }
    Ok(Jv::Bool(put(cx, Some(a))?))
}

/// `applyAbsenceWithdraw`: only the reporter takes it back, in its Haus —
/// `null` refused, `true` removed, `false` the store refused.
fn withdraw(cx: &Context, msg: Option<&Jv>) -> R<Jv> {
    let all = load(cx);
    let a = list(&all, "find")?;
    let Some(i) = position(a, |s| Ok(same(get(Some(s), "id")?, get(msg, "absenceId")?)))? else { return Ok(Jv::Null) };
    let existing = &a[i];
    if !existing.truthy() || !is(existing, "spaceId", get(msg, "spaceId")?)? || !is(existing, "reportedBy", get(msg, "reportedBy")?)? {
        return Ok(Jv::Null);
    }
    let kept = filter(list(&load(cx), "filter")?, |s| Ok(!same(get(Some(s), "id")?, get(msg, "absenceId")?)))?;
    Ok(Jv::Bool(write(cx, &Jv::Arr(kept))))
}

// ── who speaks, the outbox key ─────────────────────────────────────────────

fn kind(msg: Option<&Jv>) -> Option<String> {
    def(msg).and_then(|m| m.get("kind")).and_then(Jv::as_str).map(js::text)
}

/// `typeof v === "string" ? v : ""`.
fn text_or_empty(v: Option<&Jv>) -> Jv {
    match def(v) {
        Some(s @ Jv::Str(_)) => s.clone(),
        _ => Jv::s(""),
    }
}

/// `absenceRelayActor` (2943 C10): the device id a message speaks for.
pub fn actor(msg: Option<&Jv>) -> Jv {
    // `msg?.kind`: `null` and a primitive have no `kind`.
    let m = def(msg).filter(|m| !matches!(m, Jv::Null));
    let g = |k: &str| m.and_then(|m| def(m.get(k)));
    match kind(m).as_deref() {
        Some("sync") => text_or_empty(g("senderId")),
        Some("request_sync") => text_or_empty(g("requesterId")),
        Some("report") => text_or_empty(g("absence").filter(|a| !matches!(a, Jv::Null)).and_then(|a| def(a.get("reportedBy")))),
        Some("withdraw") => text_or_empty(g("reportedBy")),
        _ => Jv::s(""),
    }
}

/// `absenceRelayFromPeer` (3005q): the message speaks for the line's peer.
pub fn from_peer(msg: Option<&Jv>, peer: Option<&Jv>) -> bool {
    let a = actor(msg);
    a.truthy() && truthy(peer) && same(Some(&a), peer)
}

/// `absencePendingKey`: one outbox place per action (a newer one replaces it).
pub fn pending_key(msg: Option<&Jv>) -> R<Option<Jv>> {
    let k = get(msg, "kind")?;
    let g = |k: &str| get(msg, k);
    let parts: Vec<Option<&Jv>> = match kind(msg).as_deref() {
        Some("sync") => vec![g("spaceId")?, g("senderId")?],
        Some("report") => vec![get(g("absence")?, "id")?],
        Some("withdraw") => vec![g("absenceId")?],
        Some("request_sync") => vec![g("spaceId")?],
        // The switch has no default: `undefined`.
        _ => return Ok(None),
    };
    let mut out = k.and_then(Jv::as_str).unwrap().to_vec();
    for p in parts {
        out.push(u16::from(b':'));
        out.extend(to_str(p));
    }
    Ok(Some(Jv::Str(out)))
}

// ── the questions and actions ──────────────────────────────────────────────

pub fn query(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(match q {
        "load" => Some(load(cx)),
        "find" => find(cx, g("id"))?,
        "bySpace" => Some(Jv::Arr(by_space(cx, g("spaceId"))?)),
        "active" => Some(Jv::Arr(active(cx, g("spaceId"), g("date"))?)),
        "relevant" => Some(Jv::Arr(relevant(cx, g("spaceId"), g("today"))?)),
        "view" => Some(view(g("space"), g("all"), g("memberId"))?),
        "distribute" => Some(Jv::Arr(distribute(cx, g("spaceId"), g("space"), g("senderId"), g("today"))?)),
        "answerSync" => Some(answer_sync(cx, g("spaceId"), g("space"), g("requesterId"), g("myId"), g("today"))?),
        "actor" => Some(actor(g("msg"))),
        "fromPeer" => Some(Jv::Bool(from_peer(g("msg"), g("peerId")))),
        "pendingKey" => pending_key(g("msg"))?,
        "pendingRest" => Some(super::relay_queue::rest(a)?),
        "pendingDrop" => Some(super::relay_queue::drop(a)?),
        // 4460bg: the flow absence-sync.ts and member-absence.ts kept.
        "relayTo" => Some(Jv::Bool(super::absence_flow::relay_to(g("target")))),
        "pullTargets" => Some(super::absence_flow::pull_targets(a)?),
        "sickConsented" => Some(Jv::Bool(super::absence_flow::sick_consented(g("record"))?)),
        "route" => Some(super::absence_flow::route(a)?),
        "relayPlan" => Some(super::absence_flow::relay_plan(a)?),
        "shownType" => Some(super::absence_flow::shown_type(g("absence"))?),
        "labelKey" => Some(super::absence_flow::label_key(g("type"))?),
        other => return Err(unknown(other)),
    })
}

pub fn act(cx: &Context, q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(match q {
        "save" => Some(Jv::Bool(write(cx, &js::or_undef(g("statuses").cloned())))),
        "put" => Some(Jv::Bool(put(cx, g("record"))?)),
        "drop" => Some(Jv::Bool(drop_one(cx, g("id"))?)),
        "replace" => Some(Jv::Bool(replace(cx, g("spaceId"), g("records"))?)),
        "acceptReport" => Some(accept_report(cx, g("space"), g("absence"))?),
        "withdraw" => Some(withdraw(cx, g("msg"))?),
        other => return Err(unknown(other)),
    })
}
