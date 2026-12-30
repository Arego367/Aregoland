//! A house's room-task rewards (4013c, card 6 6.141 part 6c; the reward part
//! of `room-tasks.ts`, card 6 6.34d/6.41).
//!
//! WHAT IS LEFT OF THEM: the balance a child collected before the house had
//! points for everybody (6791g, card 6 6.142). Nothing new is written here and
//! nothing is moved over: a house may not learn from it who is a child (3404).
//!
//! THE LEDGER lies on the member entry in `aregoland_spaces`
//! (`rewardAwards`): one entry per booked occurrence `{id, points, day}`.
//! Points, stars (10 points = 1), the streak and the last day are DERIVED
//! from it and never kept as counters. An entry counts only with finite
//! points above 0; a day only as a text. A balance from before the ledger
//! (`points`, `lastTaskDoneDay`) counts beside it.
//!
//! THE STREAK is the unbroken chain of days that reaches today or yesterday;
//! a day in the future does not count. Days are LOCAL: today is the web's
//! (`todayDayString`), a day's start the web's `new Date(day + 'T00:00:00')`
//! (asked as `dayMs`) — the difference in days is rounded, so a day with a
//! changed clock counts as one.

use serde_json::Value;

use super::js;
use super::roles::{Run, S};
use super::room_tasks::space;
use super::sync::ask::arg_text;
use super::sync::members::{dot, elements, has_device, truthy};
use crate::cards::cooking::jsx::{self, Lit};
use crate::cards::people::js::{self as pjs, type_err};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 3] = ["pointsToStars", "getRewardBalance", "aggregateRewardBalanceForChild"];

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

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    match op {
        "pointsToStars" => Ok(Some(stars(a("points")?.as_ref()))),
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
        _ => Err(super::unknown("roles", op).into()),
    }
}
