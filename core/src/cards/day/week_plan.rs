//! The Wochenplan helper's rules (card 5 5.63), moved from
//! `src/app/lib/week-plan.ts` (4460v). Part `weekPlan`.
//!
//! * **The week** (`weekStart`, `weekDays`, `previousWeekDays`): Monday-based,
//!   on local calendar days as calendar-grid's `parseDate`/`toDateStr` count
//!   them (a date that is no string throws; an unreadable one is
//!   „0NaN-NaN-NaN").
//! * **The handled-weeks marker** (`handled`, `isHandled`, `mark`): the
//!   stored list keeps only strings; marking adds the week's Monday, keeps the
//!   weeks from eight weeks before the CURRENT week on (counted from today,
//!   not from the marked week — else marking a far week threw out the
//!   current one and its banner came back) and sorts them.
//! * **The weekly impulse** (`impulseDue`): only for the current and the next
//!   week, and only while that week is not handled.
//! * **Last week as template** (`copyStep`): last week's meals onto the same
//!   weekdays of this week, a meal already standing on the target day with
//!   the same name (trimmed, case aside), the same time block and the same
//!   slot skipped. One meal per call: the adapter adds it and hands back the
//!   meal plan with what was really stored — a meal the full store refused is
//!   not there, and the next double check sees only what is.
//!
//! * **Handling a week on a device whose store the core holds** (`handle`,
//!   4477zl, the native app): `mark` over the stored list, written back.
//!
//! What stays on the web: the marker's store key (read through the catch-up
//! board, written through `writeLocal`), the change event, today's date, the
//! meal plan's read and its `addMeal`.

use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{type_error, Jv, U16};
use crate::jsv::text::trim;

use super::js::{def, get, same, string, truthy, undef, R};
use super::span::{date_str, parse_date};
use super::store;
use crate::viewmodel::Context;

/// How many weeks the marker keeps, back from the CURRENT week.
const HANDLED_KEEP_WEEKS: f64 = 8.0;

fn arg<'a>(a: &'a Jv, n: &str) -> Option<&'a Jv> {
    def(a.get(n))
}

/// `d.setDate(d.getDate() + n)` of a local day number.
fn shift(day: f64, n: f64) -> f64 {
    if day.is_nan() {
        return f64::NAN;
    }
    let (y, m0, d) = super::js::civil(day);
    super::js::clip_day(super::js::make_day(y, m0, d + n))
}

fn parse_text(s: &[u16]) -> R<f64> {
    parse_date(Some(&Jv::Str(s.to_vec())))
}

/// `weekStartIso(dayIso)`.
pub fn week_start(day: Option<&Jv>) -> R<U16> {
    let d = parse_date(day)?;
    let wd = if d.is_nan() { f64::NAN } else { (d + 3.0).rem_euclid(7.0) };
    Ok(date_str(shift(d, -wd)))
}

/// `shiftedWeekStart(dayIso, weeks)`.
fn shifted_week_start(day: Option<&Jv>, weeks: f64) -> R<U16> {
    let d = parse_text(&week_start(day)?)?;
    Ok(date_str(shift(d, weeks * 7.0)))
}

/// `sevenFrom(startIso)`.
fn seven_from(start: &[u16]) -> R<Vec<U16>> {
    let s = parse_text(start)?;
    Ok((0..7).map(|i| date_str(shift(s, i as f64))).collect())
}

/// `weekDayIsos(dayIso)`.
pub fn week_days(day: Option<&Jv>) -> R<Vec<U16>> {
    seven_from(&week_start(day)?)
}

/// `previousWeekDayIsos(dayIso)`.
pub fn previous_week_days(day: Option<&Jv>) -> R<Vec<U16>> {
    let s = parse_text(&week_start(day)?)?;
    seven_from(&date_str(shift(s, -7.0)))
}

/// `loadHandledWeeks()` over what the store's list held: its strings.
fn handled(list: Option<&Jv>) -> R<Vec<U16>> {
    match def(list) {
        Some(Jv::Arr(items)) => Ok(items.iter().filter_map(|w| w.as_str().map(<[u16]>::to_vec)).collect()),
        _ => Err(type_error("list.filter is not a function")),
    }
}

fn strs(v: Vec<U16>) -> Jv {
    Jv::Arr(v.into_iter().map(Jv::Str).collect())
}

/// `isWeekHandled(dayIso)`.
fn is_handled(list: Option<&Jv>, day: Option<&Jv>) -> R<bool> {
    let weeks = handled(list)?;
    let start = week_start(day)?;
    Ok(weeks.contains(&start))
}

/// `markWeekHandled(dayIso, todayIso)`: the list to store.
fn mark(list: Option<&Jv>, day: Option<&Jv>, today: Option<&Jv>) -> R<Vec<U16>> {
    let start = week_start(day)?;
    // `new Set(list)` and `.add(start)`: insertion order, no doubles.
    let mut set: Vec<U16> = Vec::new();
    for w in handled(list)?.into_iter().chain(std::iter::once(start)) {
        if !set.contains(&w) {
            set.push(w);
        }
    }
    let cutoff = shifted_week_start(today, -HANDLED_KEEP_WEEKS)?;
    let mut kept: Vec<U16> = set.into_iter().filter(|w| *w >= cutoff).collect();
    kept.sort();
    Ok(kept)
}

/// `isWeekPlanImpulseDue(dayIso, todayIso)`.
fn impulse_due(list: Option<&Jv>, day: Option<&Jv>, today: Option<&Jv>) -> R<bool> {
    let start = week_start(day)?;
    if start != week_start(today)? && start != shifted_week_start(today, 1.0)? {
        return Ok(false);
    }
    Ok(!is_handled(list, day)?)
}

// ── last week as template ────────────────────────────────────────────────────

/// `x.title.trim().toLowerCase()` — anything but a string throws.
fn name_key(m: &Jv) -> R<U16> {
    let t = string(get(Some(m), "title")?, "trim")?;
    Ok(crate::cards::cooking::jsx::to_lower(trim(t)))
}

/// `(a.k ?? "") === (b.k ?? "")` of two meals given by their place in the
/// plan (`None` = the target built from the source at that place): an object
/// member is the same object only when it is the same meal's.
fn same_member(a: (usize, &Jv), b: (usize, &Jv), k: &str) -> R<bool> {
    let empty = Jv::s("");
    let pick = |m: &Jv| -> R<Jv> {
        Ok(match get(Some(m), k)? {
            None | Some(Jv::Null) => empty.clone(),
            Some(v) => v.clone(),
        })
    };
    let (x, y) = (pick(a.1)?, pick(b.1)?);
    Ok(match (&x, &y) {
        (Jv::Obj(_) | Jv::Arr(_), Jv::Obj(_) | Jv::Arr(_)) => a.0 == b.0,
        _ => same(Some(&x), Some(&y)),
    })
}

/// `sameMeal(x, target)`: the name first (left before right), then the time
/// block and the slot.
fn same_meal(x: (usize, &Jv), src: (usize, &Jv)) -> R<bool> {
    let a = name_key(x.1)?;
    let b = name_key(src.1)?;
    Ok(a == b && same_member(x, src, "timeBlockId")? && same_member(x, src, "meal")?)
}

/// What `addMeal` is handed for a source meal: `{date, title, recipeId,
/// timeBlockId, ...(meal ? {meal} : {})}`.
fn add_input(date: &[u16], m: &Jv) -> R<Jv> {
    let mut o = JsObject::new();
    let or_u = |v: Option<&Jv>| v.cloned().unwrap_or_else(undef);
    o.set("date", Jv::Str(date.to_vec()));
    o.set("title", or_u(get(Some(m), "title")?));
    o.set("recipeId", or_u(get(Some(m), "recipeId")?));
    o.set("timeBlockId", or_u(get(Some(m), "timeBlockId")?));
    let meal = get(Some(m), "meal")?;
    if truthy(meal) {
        o.set("meal", or_u(meal));
    }
    Ok(Jv::Obj(o))
}

fn at_num(at: Option<&Jv>, i: usize) -> Option<usize> {
    match at? {
        Jv::Arr(a) => match a.get(i)? {
            Jv::Num(n) if *n >= 0.0 && n.fract() == 0.0 => Some(*n as usize),
            _ => None,
        },
        _ => None,
    }
}

/// One step of `copyPreviousWeekMeals(dayIso)`: from place `at` = `[day,
/// index, sources]` (absent: the start) the next meal to add with the place
/// after it, or `null` when the week is through. `sources` is how many meals
/// the source day held when the loop reached it (the web filtered once per
/// day; what is added later is not a source).
fn copy_step(meals: Option<&Jv>, day: Option<&Jv>, at: Option<&Jv>) -> R<Jv> {
    let prev = previous_week_days(day)?;
    let cur = week_days(day)?;
    let known: &[Jv] = match def(meals) {
        Some(Jv::Arr(a)) => a,
        _ => return Err(type_error("known.filter is not a function")),
    };
    let (mut i, mut k, mut fixed) = match def(at) {
        None => (0, 0, None),
        Some(_) => match (at_num(at, 0), at_num(at, 1), at_num(at, 2)) {
            (Some(i), Some(k), Some(n)) => (i, k, Some(n)),
            _ => return Err(type_error("at is no place")),
        },
    };
    while i < 7 {
        // `known.filter((m) => m.date === prev[i])`, its places in the plan.
        let mut source: Vec<usize> = Vec::new();
        let prev_day = Jv::Str(prev[i].clone());
        for (p, m) in known.iter().enumerate() {
            if same(get(Some(m), "date")?, Some(&prev_day)) {
                source.push(p);
            }
        }
        let n = fixed.unwrap_or(source.len()).min(source.len());
        let cur_day = Jv::Str(cur[i].clone());
        while k < n {
            let sp = source[k];
            let m = &known[sp];
            k += 1;
            let mut exists = false;
            for (xp, x) in known.iter().enumerate() {
                if same(get(Some(x), "date")?, Some(&cur_day)) && same_meal((xp, x), (sp, m))? {
                    exists = true;
                    break;
                }
            }
            if exists {
                continue;
            }
            let mut o = JsObject::new();
            o.set("add", add_input(&cur[i], m)?);
            o.set("at", Jv::Arr(vec![Jv::Num(i as f64), Jv::Num(k as f64), Jv::Num(n as f64)]));
            return Ok(Jv::Obj(o));
        }
        i += 1;
        k = 0;
        fixed = None;
    }
    Ok(Jv::Null)
}

/// `markWeekHandled` with the store: whether it took the marker.
pub fn handle(cx: &Context, day: Option<&Jv>, today: Option<&Jv>) -> R<Jv> {
    let text = store::read(cx, &keys::AREGOLAND_WEEK_PLAN_HANDLED).unwrap_or_else(|| "[]".into());
    let list = match super::events::parse_stored(&text) {
        Some(v @ Jv::Arr(_)) => v,
        _ => Jv::Arr(Vec::new()),
    };
    let kept = strs(mark(Some(&list), day, today)?);
    Ok(Jv::Bool(store::write(cx, &keys::AREGOLAND_WEEK_PLAN_HANDLED, &store::stringify(&kept).unwrap_or_default())))
}

pub fn query(q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(Some(match q {
        "weekStart" => Jv::Str(week_start(g("day"))?),
        "weekDays" => strs(week_days(g("day"))?),
        "previousWeekDays" => strs(previous_week_days(g("day"))?),
        "handled" => strs(handled(g("list"))?),
        "isHandled" => Jv::Bool(is_handled(g("list"), g("day"))?),
        "mark" => strs(mark(g("list"), g("day"), g("today"))?),
        "impulseDue" => Jv::Bool(impulse_due(g("list"), g("day"), g("today"))?),
        "copyStep" => copy_step(g("meals"), g("day"), g("at"))?,
        other => return Err(crate::viewmodel::CoreError::Format(format!("day weekPlan question: unknown variant `{other}`"))),
    }))
}
