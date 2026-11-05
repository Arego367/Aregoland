//! A house's room-task rewards (4013c, card 6 6.141 part 6c; the reward part
//! of `room-tasks.ts`, card 6 6.34d/6.41).
//!
//! THE LEDGER lies on the member entry in `aregoland_spaces`
//! (`rewardAwards`): one entry per booked occurrence `{id, points, day}`.
//! Points, stars (10 points = 1), the streak and the last day are DERIVED
//! from it and never kept as counters — two devices booking at the same time
//! would otherwise lose one; the union over the occurrence id (the house
//! sync's merge) is lossless and books a task ticked by child and parent once.
//! An entry counts only with finite points above 0; a day only as a text. A
//! legacy balance (`points`, `lastTaskDoneDay` from before the ledger) counts
//! until the next booking lifts it in as `legacy:<my device>`.
//!
//! THE STREAK is the unbroken chain of days that reaches today or yesterday;
//! a day in the future does not count. Days are LOCAL: today is the web's
//! (`todayDayString`), a day's start the web's `new Date(day + 'T00:00:00')`
//! (asked as `dayMs`) — the difference in days is rounded, so a day with a
//! changed clock counts as one.
//!
//! ON THIS DEVICE rewards are on in a family house, on a child's own device,
//! and on a guardian's device whose child is a member (`isMyChild`, asked of
//! the web — only the child and its guardian know it is a child, 3404).
//! Booking gives points only to whom this device knows as a child — its own
//! account, or a child of mine — once per occurrence, and only if the store
//! took it; the house version (`SpaceVersionStore`) and the spaces event stay
//! on the web, which raises it with the role this answers.

use serde_json::Value;

use super::js;
use super::roles::{Run, Stop, S};
use super::room_tasks::{key_of, read, space};
use super::sync::ask::arg_text;
use super::sync::members::{dot, elements, has_device, same, truthy};
use crate::cards::cooking::jsx::{self, Lit};
use crate::cards::people::js::{self as pjs, type_err};
use crate::doors::keys;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 5] = ["pointsToStars", "isRewardActiveForSpace", "getRewardBalance", "aggregateRewardBalanceForChild", "awardRoomTaskCompletion"];
pub const WRITERS: [&str; 1] = ["awardRoomTaskCompletion"];

/// 10 points = 1 star.
pub const POINTS_PER_STAR: f64 = 10.0;
const DAY_MS: f64 = 86_400_000.0;

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

/// `Math.round(x)`: halves toward +∞.
fn round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let f = x.floor();
    if x - f >= 0.5 { f + 1.0 } else { f }
}

/// `pointsToStars(points)`.
fn stars(points: Option<&Jv>) -> Jv {
    if !truthy(points) || super::room_tasks::le(points, Some(&Jv::Num(0.0))) {
        return Jv::Num(0.0);
    }
    let n = match points {
        Some(Jv::Obj(_)) | Some(Jv::Arr(_)) => pjs::number(Some(&Jv::Str(jsx::to_js_string(points)))),
        other => pjs::number(other),
    };
    Jv::Num((n / POINTS_PER_STAR).floor())
}

/// `isMyChild(id)` — the web's answer; `false` while it is missing.
fn my_child(r: &mut Run, id: Option<&Jv>) -> bool {
    matches!(r.ask.rule("isMyChild", vec![arg_text(id)]), Some(Value::Bool(true)))
}

/// `new Date(day + 'T00:00:00').getTime()` — the web's answer (`NaN` = `None`).
fn day_ms(r: &mut Run, day: &[u16]) -> Option<f64> {
    match r.ask.rule("dayMs", vec![arg_text(Some(&Jv::Str(day.to_vec())))])? {
        Value::Number(n) => n.as_f64(),
        _ => None,
    }
}

/// `dayDiff(from, to)`: whole days between two local dates (`NaN` = `None`).
fn day_diff(r: &mut Run, from: &[u16], to: &[u16]) -> Option<f64> {
    let (a, b) = (day_ms(r, from), day_ms(r, to));
    Some(round((b? - a?) / DAY_MS))
}

/// `deriveStreak(days, today)`.
fn streak(r: &mut Run, days: &[U16], today: &[u16]) -> f64 {
    let mut uniq: Vec<U16> = Vec::new();
    for d in days {
        if !uniq.contains(d) {
            uniq.push(d.clone());
        }
    }
    let mut sorted: Vec<U16> = uniq.into_iter().filter(|d| day_diff(r, d, today).is_some_and(|n| n >= 0.0)).collect();
    sorted.sort();
    let Some(last) = sorted.last().cloned() else { return 0.0 };
    if day_diff(r, &last, today).is_some_and(|n| n > 1.0) {
        return 0.0;
    }
    let mut n = 1.0;
    for i in (1..sorted.len()).rev() {
        if day_diff(r, &sorted[i - 1], &sorted[i]) != Some(1.0) {
            break;
        }
        n += 1.0;
    }
    n
}

/// `isSane(a)`: an entry with finite points above 0.
fn sane(a: &Jv) -> S<Option<f64>> {
    if !a.truthy() {
        return Ok(None);
    }
    Ok(match dot(Some(a), "points")? {
        Some(Jv::Num(n)) if n.is_finite() && n > 0.0 => Some(n),
        _ => None,
    })
}

/// `space.members ?? []` as `find` and `some` need it.
fn members_list(space: &Jv) -> S<Vec<Jv>> {
    match dot(Some(space), "members")? {
        None | Some(Jv::Null) => Ok(Vec::new()),
        other => Ok(elements(other.as_ref())?.clone()),
    }
}

/// `isRewardActiveForSpace(spaceId)`; `child` = `isChildAccount()` (the web's).
pub(super) fn active(r: &mut Run, space_id: Option<&Jv>, child: bool) -> S<bool> {
    let Some(space) = space(r, space_id)? else { return Ok(false) };
    if dot(Some(&space), "template")?.is_some_and(|t| t.is_str("family")) {
        return Ok(true);
    }
    if child {
        return Ok(true);
    }
    let mut any = false;
    for m in members_list(&space)? {
        if !m.truthy() {
            continue;
        }
        let id = dot(Some(&m), "deviceId")?;
        if matches!(id, Some(Jv::Str(_))) && my_child(r, id.as_ref()) {
            any = true;
            break;
        }
    }
    Ok(any)
}

/// `getRewardBalance(spaceId, memberId)` — `null` when the member is not in the house.
fn balance(r: &mut Run, space_id: Option<&Jv>, member_id: Option<&Jv>, today: &[u16]) -> S<Jv> {
    let Some(space) = space(r, space_id)? else { return Ok(Jv::Null) };
    let mut member = None;
    for m in members_list(&space)? {
        if has_device(&m, member_id)? {
            member = Some(m);
            break;
        }
    }
    let Some(member) = member else { return Ok(Jv::Null) };
    let awards = match dot(Some(&member), "rewardAwards")? {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    };
    let mut ledger = 0.0;
    let mut days: Vec<U16> = Vec::new();
    for a in &awards {
        if let Some(p) = sane(a)? {
            ledger += p;
            if let Some(Jv::Str(d)) = dot(Some(a), "day")? {
                days.push(d);
            }
        }
    }
    let legacy = match dot(Some(&member), "points")? {
        Some(Jv::Num(n)) if n.is_finite() && n > 0.0 => n,
        _ => 0.0,
    };
    let points = ledger + legacy;
    if let Some(Jv::Str(d)) = dot(Some(&member), "lastTaskDoneDay")? {
        days.push(d);
    }
    let last = days.iter().cloned().reduce(|a, b| if a > b { a } else { b });
    let mut o = Lit::new();
    o.set("points", Some(Jv::Num(points)))
        .set("stars", Some(stars(Some(&Jv::Num(points)))))
        .set("streak", Some(Jv::Num(streak(r, &days, today))))
        .set("lastTaskDoneDay", last.map(Jv::Str));
    Ok(o.done())
}

/// `aggregateRewardBalanceForChild(childId, spaceIds)`.
fn aggregate(r: &mut Run, child: Option<&Jv>, space_ids: Option<&Jv>, today: &[u16]) -> S<Jv> {
    let ids = match space_ids {
        Some(v) => js::iterate(v)?,
        None => return Err(type_err().into()),
    };
    let (mut total, mut max_streak, mut latest): (f64, f64, Option<U16>) = (0.0, 0.0, None);
    for id in &ids {
        let b = balance(r, Some(id), child, today)?;
        if !b.truthy() {
            continue;
        }
        total += match b.get("points") { Some(Jv::Num(n)) => *n, _ => 0.0 };
        let st = match b.get("streak") { Some(Jv::Num(n)) => *n, _ => 0.0 };
        if st > max_streak {
            max_streak = st;
        }
        if let Some(Jv::Str(d)) = b.get("lastTaskDoneDay") {
            if !d.is_empty() && latest.as_ref().is_none_or(|l| d > l) {
                latest = Some(d.clone());
            }
        }
    }
    let mut o = Lit::new();
    o.set("points", Some(Jv::Num(total)))
        .set("stars", Some(stars(Some(&Jv::Num(total)))))
        .set("streak", Some(Jv::Num(max_streak)))
        .set("lastTaskDoneDay", latest.map(Jv::Str));
    Ok(o.done())
}

/// `awardsPointsTo(member, assigneeId, myDeviceId)`.
fn awards_points_to(r: &mut Run, member: &Jv, assignee: &Jv, me: &Jv, child: bool) -> S<bool> {
    if child && (same(dot(Some(member), "deviceId")?.as_ref(), Some(me)) || has_device(member, Some(me))?) {
        return Ok(true);
    }
    let a = my_child(r, dot(Some(member), "deviceId")?.as_ref());
    let b = my_child(r, Some(assignee));
    Ok(a || b)
}

/// `liftLegacyBalance(member, myDeviceId)`: the ledger, with a legacy balance lifted in.
fn lift_legacy(member: &Jv, me: &Jv, today: &[u16]) -> S<Vec<Jv>> {
    let mut awards = match dot(Some(member), "rewardAwards")? {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    };
    let legacy = match dot(Some(member), "points")? {
        Some(Jv::Num(n)) => n,
        _ => 0.0,
    };
    if legacy <= 0.0 {
        return Ok(awards);
    }
    let id = s(&format!("legacy:{}", key_of(Some(me))));
    for a in &awards {
        if same(dot(Some(a), "id")?.as_ref(), Some(&id)) {
            return Ok(awards);
        }
    }
    let day = match dot(Some(member), "lastTaskDoneDay")? {
        Some(d @ Jv::Str(_)) => d,
        _ => Jv::Str(today.to_vec()),
    };
    let mut o = Jv::obj();
    o.set("id", id);
    o.set("points", Jv::Num(legacy));
    o.set("day", day);
    awards.push(Jv::Obj(o));
    Ok(awards)
}

fn nothing() -> Jv {
    let mut o = Jv::obj();
    o.set("awarded", Jv::Arr(Vec::new()));
    Jv::Obj(o)
}

/// `awardRoomTaskCompletion(spaceId, assigneeIds, rewardPoints, occurrenceId)`:
/// `{awarded, role}` — the role the web raises the house version with.
#[allow(clippy::too_many_arguments)]
fn award(r: &mut Run, space_id: Option<&Jv>, assignees: Option<&Jv>, points: Option<&Jv>, occurrence: Option<&Jv>, me: Option<&Jv>, child: bool, today: &[u16]) -> S<Jv> {
    let points = match points {
        Some(Jv::Num(n)) if n.is_finite() && *n > 0.0 => *n,
        _ => return Ok(nothing()),
    };
    if !truthy(dot(assignees, "length")?.as_ref()) || !truthy(occurrence) {
        return Ok(nothing());
    }
    if !active(r, space_id, child)? {
        return Ok(nothing());
    }
    let Some(me) = me.filter(|m| m.truthy()) else { return Ok(nothing()) };
    let Some(Jv::Arr(mut spaces)) = read(r, &keys::AREGOLAND_SPACES, "[]") else { return Ok(nothing()) };
    let mut idx = None;
    for (i, h) in spaces.iter().enumerate() {
        if h.truthy() && same(dot(Some(h), "id")?.as_ref(), space_id) {
            idx = Some(i);
            break;
        }
    }
    let Some(idx) = idx else { return Ok(nothing()) };
    let space = spaces[idx].clone();
    let mut members = match dot(Some(&space), "members")? {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    };
    let mut awarded: Vec<Jv> = Vec::new();
    for assignee in js::iterate(assignees.expect("has a length"))? {
        let mut at = None;
        for (i, m) in members.iter().enumerate() {
            if m.truthy() && same(dot(Some(m), "deviceId")?.as_ref(), Some(&assignee)) {
                at = Some(i);
                break;
            }
        }
        if at.is_none() {
            for (i, m) in members.iter().enumerate() {
                if m.truthy() && has_device(m, Some(&assignee))? {
                    at = Some(i);
                    break;
                }
            }
        }
        let Some(i) = at else { continue };
        let current = members[i].clone();
        if !awards_points_to(r, &current, &assignee, me, child)? {
            continue;
        }
        let mut awards = lift_legacy(&current, me, today)?;
        let mut booked = false;
        for a in &awards {
            if same(dot(Some(a), "id")?.as_ref(), occurrence) {
                booked = true;
                break;
            }
        }
        if booked {
            continue;
        }
        let mut entry = Jv::obj();
        entry.set("id", occurrence.cloned().unwrap_or(Jv::Null));
        entry.set("points", Jv::Num(points.floor()));
        entry.set("day", Jv::Str(today.to_vec()));
        awards.push(Jv::Obj(entry));
        let mut m = Lit::new();
        m.spread(Some(&current));
        m.set("rewardAwards", Some(Jv::Arr(awards))).set("points", None).set("streak", None).set("lastTaskDoneDay", None);
        members[i] = m.done();
        awarded.push(assignee);
    }
    if awarded.is_empty() || r.ask.needs() {
        return if r.ask.needs() { Err(Stop::Wait) } else { Ok(nothing()) };
    }
    let mut h = Lit::new();
    h.spread(Some(&space));
    h.set("members", Some(Jv::Arr(members.clone())));
    spaces[idx] = h.done();
    if r.write && !jsx::write(r.cx, &keys::AREGOLAND_SPACES, &Jv::Arr(spaces).text()) {
        return Ok(nothing());
    }
    let mut role = None;
    for m in &members {
        if has_device(m, Some(me))? {
            role = dot(Some(m), "role")?;
            break;
        }
    }
    let mut o = Jv::obj();
    o.set("awarded", Jv::Arr(awarded));
    o.set("role", js::or(role.as_ref(), s("member")));
    Ok(Jv::Obj(o))
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    match op {
        "pointsToStars" => Ok(Some(stars(a("points")?.as_ref()))),
        "isRewardActiveForSpace" => {
            let (sp, child) = (a("spaceId")?, a("child")?);
            Ok(Some(Jv::Bool(active(r, sp.as_ref(), truthy(child.as_ref()))?)))
        }
        "getRewardBalance" => {
            let (sp, id, today) = (a("spaceId")?, a("memberId")?, a("today")?);
            let today = today.and_then(|t| t.as_str().map(<[u16]>::to_vec)).unwrap_or_default();
            Ok(Some(balance(r, sp.as_ref(), id.as_ref(), &today)?))
        }
        "aggregateRewardBalanceForChild" => {
            let (child, ids, today) = (a("childId")?, a("spaceIds")?, a("today")?);
            let today = today.and_then(|t| t.as_str().map(<[u16]>::to_vec)).unwrap_or_default();
            Ok(Some(aggregate(r, child.as_ref(), ids.as_ref(), &today)?))
        }
        "awardRoomTaskCompletion" => {
            let (sp, who, pts, occ) = (a("spaceId")?, a("assigneeIds")?, a("rewardPoints")?, a("occurrenceId")?);
            let (me, child, today) = (a("me")?, a("child")?, a("today")?);
            let today = today.and_then(|t| t.as_str().map(<[u16]>::to_vec)).unwrap_or_default();
            Ok(Some(award(r, sp.as_ref(), who.as_ref(), pts.as_ref(), occ.as_ref(), me.as_ref(), truthy(child.as_ref()), &today)?))
        }
        _ => Err(super::unknown("roles", op).into()),
    }
}
