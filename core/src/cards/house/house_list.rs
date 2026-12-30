//! The house list's two rules (card 6 6.18, 6.125; 4478a), one for the web
//! and the native apps, moved here from `SpacesScreen.tsx`:
//!
//! * `houseListRows` — what the list shows and in which order: the houses by
//!   the chosen sorting, narrowed by the search and the tag, and between them
//!   the rows of a house waiting for its server (5527q) and of a house being
//!   closed (2096). Which houses may be shown at all (level, membership) is
//!   settled before.
//! * `houseTileState` — the one state a house's tile names. The order is the
//!   precedence of 0.1.27: closed, being deleted, waiting for its founder,
//!   not anchored at our server. Paying is not switched on; the web asks it
//!   after this.

use super::js::{self, arr, opt};
use super::roles::{Run, S};
use super::sync::ask::Ask;
use super::sync::members::{self as mb, truthy};
use crate::jsv::jv::{Jv, U16};
use crate::jsv::text::{to_lower, trim};
use crate::jsv::wire::Members;

pub const OPS: [&str; 2] = ["houseListRows", "houseTileState"];

/// The first tag of a house without one stands last.
const NO_TAG: &str = "zzz";

fn text_of(v: Option<&Jv>, k: &str) -> U16 {
    opt(v, k).and_then(|x| x.as_str().map(<[u16]>::to_vec)).unwrap_or_default()
}

fn tags(house: &Jv) -> Vec<U16> {
    let list = opt(Some(house), "tags");
    arr(list.as_ref()).into_iter().flatten().filter_map(|t| t.as_str().map(<[u16]>::to_vec)).collect()
}

/// `text.toLowerCase().includes(q)`; an empty `q` is in every text.
fn holds(text: &[u16], q: &[u16]) -> bool {
    q.is_empty() || to_lower(text).windows(q.len()).any(|w| w == q)
}

fn number(v: Option<&Jv>, k: &str) -> Option<f64> {
    match opt(v, k) {
        Some(Jv::Num(n)) if n.is_finite() => Some(n),
        _ => None,
    }
}

/// Newest first; what has no readable time stands last.
fn newest(a: Option<f64>, b: Option<f64>) -> std::cmp::Ordering {
    let of = |v: Option<f64>| v.filter(|n| !n.is_nan()).unwrap_or(f64::NEG_INFINITY);
    of(b).total_cmp(&of(a))
}

fn row(kind: &str, at: usize) -> Jv {
    Jv::Arr(vec![js::s(kind), Jv::Num(at as f64)])
}

/// The houses' positions as the sorting wants them.
fn sorted(r: &mut Run, houses: &[Jv], mut shown: Vec<usize>, sort: Option<&Jv>) -> Vec<usize> {
    let is = |s: &str| sort.is_some_and(|v| v.is_str(s));
    if is("name") || is("tags") {
        let keys: Vec<U16> = houses
            .iter()
            .map(|h| if is("name") { text_of(Some(h), "name") } else { tags(h).into_iter().next().unwrap_or_else(|| NO_TAG.encode_utf16().collect()) })
            .collect();
        let asked: Vec<U16> = shown.iter().map(|&i| keys[i].clone()).collect();
        let ranks = r.ask.collation(&asked);
        shown.sort_by(|&a, &b| Ask::compare(ranks.as_ref(), &keys[a], &keys[b]).cmp(&0));
    } else if is("joined") {
        let since: Vec<Option<f64>> = houses.iter().map(|h| opt(Some(h), "since").filter(Jv::truthy).and_then(|t| r.ask.parse_of(Some(&t)))).collect();
        shown.sort_by(|&a, &b| newest(since[a], since[b]));
    }
    shown
}

fn rows(r: &mut Run, m: &mut Members) -> S<Jv> {
    let (houses, waiting, closing) = (js::arg(m, "houses")?, js::arg(m, "waiting")?, js::arg(m, "closing")?);
    let (search, tag, sort) = (js::arg(m, "search")?, js::arg(m, "tag")?, js::arg(m, "sort")?);
    let none = Vec::new();
    let (houses, waiting, closing) = (arr(houses.as_ref()).unwrap_or(&none), arr(waiting.as_ref()).unwrap_or(&none), arr(closing.as_ref()).unwrap_or(&none));
    let lower = to_lower(search.as_ref().and_then(Jv::as_str).unwrap_or_default());
    let q = trim(&lower);
    let tag = tag.as_ref().and_then(Jv::as_str).filter(|t| !t.is_empty());
    let shown: Vec<usize> = (0..houses.len())
        .filter(|&i| tag.is_none_or(|t| tags(&houses[i]).iter().any(|x| x == t)))
        .filter(|&i| holds(&text_of(Some(&houses[i]), "name"), q) || tags(&houses[i]).iter().any(|t| holds(t, q)))
        .collect();
    let mut out: Vec<Jv> = sorted(r, houses, shown, sort.as_ref()).into_iter().map(|i| row("house", i)).collect();
    // Neither of the other rows carries a tag.
    if tag.is_some() {
        return Ok(Jv::Arr(out));
    }
    // The person's own order: only there a row has a place of its own.
    let own_order = q.is_empty() && !["name", "tags", "joined"].iter().any(|s| sort.as_ref().is_some_and(|v| v.is_str(s)));
    let mut wait: Vec<usize> = (0..waiting.len()).filter(|&i| holds(&text_of(Some(&waiting[i]), "name"), q)).collect();
    wait.sort_by(|&a, &b| newest(number(Some(&waiting[a]), "startedAt"), number(Some(&waiting[b]), "startedAt")));
    let wait: Vec<Jv> = wait.into_iter().map(|i| row("waiting", i)).collect();
    if own_order {
        out.splice(0..0, wait);
    } else {
        out.extend(wait);
    }
    let mut shut: Vec<usize> = (0..closing.len()).filter(|&i| holds(&text_of(Some(&closing[i]), "name"), q)).collect();
    let place = |i: usize| number(Some(&closing[i]), "listIndex").filter(|n| *n >= 0.0);
    shut.sort_by(|&a, &b| place(a).unwrap_or(f64::MAX).total_cmp(&place(b).unwrap_or(f64::MAX)));
    for i in shut {
        let at = place(i).filter(|_| own_order).map_or(out.len(), |n| (n as usize).min(out.len()));
        out.insert(at, row("closing", i));
    }
    Ok(Jv::Arr(out))
}

/// `space` holds `founderId` and `members`; `founder` = this device is
/// one of the founder's (card 2 `founder` `isDevice`): only they learn of a
/// failed anchor, a successor would read about a house no longer theirs.
fn state(r: &Run, m: &mut Members) -> S<Jv> {
    let (id, space, me, founder) = (js::arg(m, "spaceId")?, js::arg(m, "space")?, js::arg(m, "myDeviceId")?, js::arg(m, "founder")?);
    Ok(if super::death::is_dead_in(r.cx, id.as_ref()) {
        js::s("dead")
    } else if truthy(super::founder_end::gone_for(r, id.as_ref())?.as_ref()) {
        js::s("founderGone")
    } else if mb::awaits_founder(space.as_ref(), me.as_ref())? {
        js::s("awaitingFounder")
    } else if truthy(founder.as_ref()) {
        match super::founder_end::failure(r, id.as_ref())? {
            Jv::Null => Jv::Null,
            f if opt(Some(&f), "reason").is_some_and(|x| x.is_str("fremd")) => js::s("anchorForeign"),
            _ => js::s("anchorPending"),
        }
    } else {
        Jv::Null
    })
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    Ok(Some(match op {
        "houseListRows" => rows(r, m)?,
        "houseTileState" => state(r, m)?,
        _ => return Err(super::unknown("roles", op).into()),
    }))
}
