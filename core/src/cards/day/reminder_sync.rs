//! The reminder sync's rules as the web still decided them until 4460br
//! (cover 4460; card 5 5.7, 1243, 2944d #4/#10/#21, 2944ab), questions of
//! part `reminders`:
//!
//! * `immediateSync` — when the not-debounced sync (on hiding the page) may
//!   run: now when the last one lies the minimum gap back, else once at the
//!   gap's end, nothing when that trailing run is already booked;
//! * `quietDeferrals` — what is due and fell into a quiet period still
//!   running moves to that period's end, grouped by end: the candidates
//!   (a number `fireAt` not ahead and not older than the catch-up) are asked
//!   back as `{need: [fireAt…]}`, the quiet ends (`reminder-quiet.ts`, shared
//!   with the service worker, which has no core) handed in as `ends`;
//! * `retryStep` — what a server answer to a set leads to: done, read the
//!   plan again (409), the remembered stamp reset to the clock once (400
//!   `timestamp_expired` with the stamp far ahead), the nearer half (413),
//!   else refused; at most five sends;
//! * `passPlan` — the empty plans: a locked device mirrors nothing and sends
//!   nothing, push switched off empties the shell and the server; the push
//!   switch read from the stored settings text as the web did;
//! * `serverWay` — whether the server gets the times or an empty set, and
//!   the diagnosis note;
//! * `lastStamp` — the remembered stamp, `0` unless a finite number above 0.

use crate::js::JsObject;
use crate::jsv::jv::Jv;

use super::js::{def, get, gt, iterate, or_undef, same_value_zero, text, to_num, truthy, R};

/// 1243: the least gap between two not-debounced syncs.
pub const MIN_IMMEDIATE_SYNC_INTERVAL_MS: f64 = 5_000.0;
/// What is older than this has long been handled (`PRUNE_AFTER_MS`).
const CATCH_UP_MS: f64 = 24.0 * 60.0 * 60_000.0;
/// At most this many sends of one set.
const MAX_ATTEMPTS: f64 = 5.0;
/// A remembered stamp this far ahead of the clock is reset once.
const STAMP_AHEAD_MS: f64 = 60_000.0;

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn arg<'a>(a: &'a Jv, n: &str) -> Option<&'a Jv> {
    def(a.get(n))
}

/// `planImmediateSync`: `0` now, `> 0` that many ms later, `null` booked.
pub fn immediate_sync(a: &Jv) -> Jv {
    let since = to_num(arg(a, "now")) - to_num(arg(a, "lastSyncAt"));
    if since >= MIN_IMMEDIATE_SYNC_INTERVAL_MS {
        return Jv::Num(0.0);
    }
    if truthy(arg(a, "trailingPending")) {
        return Jv::Null;
    }
    // A clock jump backwards (`since` negative) never waits past the gap.
    Jv::Num(super::js::min(MIN_IMMEDIATE_SYNC_INTERVAL_MS - since, MIN_IMMEDIATE_SYNC_INTERVAL_MS))
}

/// `r?.fireAt` when it is a number.
fn fire_at(r: &Jv) -> Option<f64> {
    match r {
        Jv::Obj(o) => match def(o.get("fireAt")) {
            Some(Jv::Num(n)) => Some(*n),
            _ => None,
        },
        _ => None,
    }
}

/// `selectQuietDeferrals` and the grouping by end of `applyQuietDeferrals`.
pub fn quiet_deferrals(a: &Jv) -> R<Jv> {
    let empty = || obj(vec![("picks", Jv::Arr(Vec::new())), ("groups", Jv::Arr(Vec::new()))]);
    if to_num(arg(a, "windowCount")) == 0.0 {
        return Ok(empty());
    }
    let now = or_undef(arg(a, "now").cloned());
    let catch_up = match arg(a, "catchUp") {
        None => CATCH_UP_MS,
        some => to_num(some),
    };
    let oldest = Jv::Num(to_num(Some(&now)) - catch_up);
    let mut candidates: Vec<(Jv, f64)> = Vec::new();
    for r in iterate(arg(a, "all"))? {
        let Some(at) = fire_at(&r) else { continue };
        let at_v = Jv::Num(at);
        if gt(Some(&at_v), Some(&now)) || gt(Some(&oldest), Some(&at_v)) {
            continue;
        }
        candidates.push((r, at));
    }
    if candidates.is_empty() {
        return Ok(empty());
    }
    let Some(ends) = arg(a, "ends") else {
        return Ok(obj(vec![("need", Jv::Arr(candidates.iter().map(|(_, at)| Jv::Num(*at)).collect()))]));
    };
    let ends = iterate(Some(ends))?;
    let mut picks: Vec<Jv> = Vec::new();
    let mut groups: Vec<(Jv, Vec<Jv>)> = Vec::new();
    for (i, (r, _)) in candidates.into_iter().enumerate() {
        let end = ends.get(i).cloned().unwrap_or_else(super::js::undef);
        if matches!(end, Jv::Null) || !gt(Some(&end), Some(&now)) {
            continue;
        }
        picks.push(obj(vec![("entry", r.clone()), ("until", end.clone())]));
        match groups.iter_mut().find(|(k, _)| same_value_zero(k, &end)) {
            Some((_, list)) => list.push(r),
            None => groups.push((end, vec![r])),
        }
    }
    let groups = groups.into_iter().map(|(until, entries)| obj(vec![("until", until), ("entries", Jv::Arr(entries))])).collect();
    Ok(obj(vec![("picks", Jv::Arr(picks)), ("groups", Jv::Arr(groups))]))
}

/// `[...list].sort((a, b) => a.fireAt - b.fireAt).slice(0, ceil(n / 2))`.
fn nearer_half(list: Vec<Jv>) -> R<Vec<Jv>> {
    let n = list.len();
    // `undefined` elements go last without the comparator, as `sort` does.
    let (mut items, holes): (Vec<Jv>, Vec<Jv>) = list.into_iter().partition(|x| !super::js::is_undef(x));
    let mut keyed: Vec<(f64, Jv)> = Vec::with_capacity(items.len());
    for x in items.drain(..) {
        let k = to_num(get(Some(&x), "fireAt")?);
        keyed.push((k, x));
    }
    // A NaN difference counts as equal (ECMA-262 SortCompare).
    keyed.sort_by(|(x, _), (y, _)| {
        let d = x - y;
        if d < 0.0 {
            std::cmp::Ordering::Less
        } else if d > 0.0 {
            std::cmp::Ordering::Greater
        } else {
            std::cmp::Ordering::Equal
        }
    });
    let mut sorted: Vec<Jv> = keyed.into_iter().map(|(_, x)| x).collect();
    sorted.extend(holes);
    sorted.truncate(n.div_ceil(2));
    Ok(sorted)
}

/// What one server answer leads to (`postWithRetry`).
pub fn retry_step(a: &Jv) -> R<Jv> {
    let outcome = arg(a, "outcome");
    let is = |lit: &str| matches!(outcome, Some(Jv::Str(s)) if super::js::eq_str(s, lit));
    if is("ok") {
        return Ok(obj(vec![("do", Jv::s("ok"))]));
    }
    if is("stale") {
        return Ok(obj(vec![("do", Jv::s("stale"))]));
    }
    let again = Jv::Bool(to_num(arg(a, "attempt")) + 1.0 < MAX_ATTEMPTS);
    let now = to_num(arg(a, "now"));
    if is("expired") && !truthy(arg(a, "expiredRetried")) && gt(arg(a, "ts"), Some(&Jv::Num(now + STAMP_AHEAD_MS))) {
        return Ok(obj(vec![("do", Jv::s("reset")), ("stampTo", Jv::Num(now - 1.0)), ("again", again)]));
    }
    if is("tooLarge") {
        let list = iterate(arg(a, "list"))?;
        if list.len() > 1 {
            return Ok(obj(vec![("do", Jv::s("halve")), ("list", Jv::Arr(nearer_half(list)?)), ("again", again)]));
        }
    }
    Ok(obj(vec![("do", Jv::s("refused")), ("reason", or_undef(outcome.cloned()))]))
}

/// The push switch as `isMasterPushOn` read it from the stored text.
fn push_on(a: &Jv) -> bool {
    let fallback = arg(a, "pushDefault");
    let stored = match arg(a, "notif") {
        None | Some(Jv::Null) => "{}".to_string(),
        Some(Jv::Str(s)) => text(s),
        Some(other) => text(&super::js::to_str(Some(other))),
    };
    let push = match Jv::parse(&stored) {
        // `null.push` throws: the default.
        None | Some(Jv::Null) => return truthy(fallback),
        Some(Jv::Obj(o)) => o.get("push").cloned(),
        Some(_) => None,
    };
    match push {
        None | Some(Jv::Null) => truthy(fallback),
        some => truthy(some.as_ref()),
    }
}

/// The empty plans (`syncPass`): `locked`, `pushOff` with its note, `plan`.
pub fn pass_plan(a: &Jv) -> Jv {
    if truthy(arg(a, "locked")) {
        return obj(vec![("do", Jv::s("locked"))]);
    }
    if !push_on(a) {
        return obj(vec![("do", Jv::s("pushOff")), ("note", Jv::s("push=off"))]);
    }
    obj(vec![("do", Jv::s("plan"))])
}

/// The times to the server, or an empty set where the device wakes itself
/// or cannot be woken.
pub fn server_way(a: &Jv) -> Jv {
    if super::reminders::server_needed(a) {
        return obj(vec![("server", Jv::Bool(true)), ("note", Jv::s(""))]);
    }
    let note = if truthy(a.get("nativeLocal")) { "lokal=huelle" } else { "lokal=geraet" };
    obj(vec![("server", Jv::Bool(false)), ("note", Jv::s(note))])
}

/// `loadLastStamp`: `Number(text)` when finite and above 0, else 0.
pub fn last_stamp(a: &Jv) -> Jv {
    let n = to_num(arg(a, "text").or(Some(&Jv::Null)));
    Jv::Num(if n.is_finite() && n > 0.0 { n } else { 0.0 })
}
