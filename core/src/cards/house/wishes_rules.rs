//! The house's Wünsche, slice a (card 6 6.141 part 9a, 4016a): the founder's
//! moderation rules — the decisions of `space-wishes-rules.ts` (2702an).
//!
//! * **Valid rules** (`wishRulesAreValid`): points per confirmed report (Spam,
//!   Beleidigung) 0..20, how long a point counts 1..3650 days, „Hausverbot
//!   erwägen" from 1..1000 points or never, 1..20 categories of 1..40 UTF-16
//!   units, untrimmed and different also in German lower case, and a ladder of
//!   at most 10 steps whose thresholds rise strictly and whose lock days never
//!   fall — a ladder where the smaller offence locks longer is refused, never
//!   repaired.
//! * **The same rules** (`sameWishRules`), for „Zurücksetzen" only when
//!   something differs.
//! * **Points, lock days, the ban suggestion** for a point total
//!   (`pointsFor`, `lockDaysFor`, `banSuggested`).
//!
//! Pure: nothing is stored, nothing asked. The functions run in the web's
//! order, so a malformed record throws where the web threw (`TypeError`).

use super::js;
use super::roles::S;
use super::room_tasks::ge;
use super::sync::members::{dot, same};
use crate::cards::people::js::type_err;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;

pub const OPS: [&str; 5] = ["wishRulesAreValid", "sameWishRules", "pointsFor", "lockDaysFor", "banSuggested"];

/// `WISH_RULE_LIMITS`.
pub const MAX_POINTS_PER_REPORT: f64 = 20.0;
pub const MAX_WINDOW_DAYS: f64 = 3650.0;
pub const MAX_LOCK_DAYS: f64 = 3650.0;
pub const MAX_STEPS: usize = 10;
pub const MAX_THRESHOLD: f64 = 1000.0;
pub const MAX_CATEGORIES: usize = 20;
pub const MAX_CATEGORY_LENGTH: usize = 40;

/// `typeof v === "number" && Number.isInteger(v) && v >= min && v <= max`.
fn int(v: Option<&Jv>, min: f64, max: f64) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) if n.is_finite() && n.fract() == 0.0 && *n >= min && *n <= max => Some(*n),
        _ => None,
    }
}

/// `String.prototype.toLocaleLowerCase("de")`: German has no special casing,
/// so it is the full Unicode mapping with the final sigma; a lone surrogate
/// stays as it is.
fn lower(s: &[u16]) -> U16 {
    let mut out = U16::with_capacity(s.len());
    let mut run = String::new();
    let flush = |run: &mut String, out: &mut U16| {
        out.extend(run.to_lowercase().encode_utf16());
        run.clear();
    };
    for c in char::decode_utf16(s.iter().copied()) {
        match c {
            Ok(c) => run.push(c),
            Err(e) => {
                flush(&mut run, &mut out);
                out.push(e.unpaired_surrogate());
            }
        }
    }
    flush(&mut run, &mut out);
    out
}

fn object(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Obj(_)) | Some(Jv::Arr(_)))
}

/// `wishRulesAreValid(v)`.
pub(super) fn valid(v: Option<&Jv>) -> bool {
    let Some(r) = v.filter(|r| r.truthy() && object(Some(r))) else { return false };
    let g = |k: &str| r.get(k);
    if int(g("spamPoints"), 0.0, MAX_POINTS_PER_REPORT).is_none() || int(g("insultPoints"), 0.0, MAX_POINTS_PER_REPORT).is_none() {
        return false;
    }
    if int(g("windowDays"), 1.0, MAX_WINDOW_DAYS).is_none() {
        return false;
    }
    if !(matches!(g("banSuggestAt"), Some(Jv::Null)) || int(g("banSuggestAt"), 1.0, MAX_THRESHOLD).is_some()) {
        return false;
    }
    let Some(Jv::Arr(cats)) = g("categories") else { return false };
    if cats.is_empty() || cats.len() > MAX_CATEGORIES {
        return false;
    }
    let mut seen: Vec<U16> = Vec::new();
    for c in cats {
        let Jv::Str(c) = c else { return false };
        if trim(c) != c.as_slice() || c.is_empty() || c.len() > MAX_CATEGORY_LENGTH {
            return false;
        }
        let key = lower(c);
        if seen.contains(&key) {
            return false;
        }
        seen.push(key);
    }
    let Some(Jv::Arr(ladder)) = g("ladder") else { return false };
    if ladder.len() > MAX_STEPS {
        return false;
    }
    let mut prev: Option<(f64, f64)> = None;
    for s in ladder {
        if !s.truthy() || !object(Some(s)) {
            return false;
        }
        let (Some(from), Some(days)) = (int(s.get("from"), 1.0, MAX_THRESHOLD), int(s.get("days"), 1.0, MAX_LOCK_DAYS)) else { return false };
        if let Some((pf, pd)) = prev {
            if from <= pf || days < pd {
                return false;
            }
        }
        prev = Some((from, days));
    }
    true
}

/// `list.every((x, i) => test(x, i))`: a list runs it, anything else throws.
fn every(list: Option<&Jv>, mut test: impl FnMut(&Jv, usize) -> S<bool>) -> S<bool> {
    let Some(Jv::Arr(items)) = list else { return Err(type_err().into()) };
    for (i, x) in items.iter().enumerate() {
        if !test(x, i)? {
            return Ok(false);
        }
    }
    Ok(true)
}

fn at(list: Option<&Jv>, i: usize) -> S<Option<Jv>> {
    Ok(dot(list, &i.to_string())?)
}

/// `sameWishRules(a, b)`.
pub(super) fn same_rules(a: Option<&Jv>, b: Option<&Jv>) -> S<bool> {
    for k in ["spamPoints", "insultPoints", "windowDays", "banSuggestAt"] {
        if !same(dot(a, k)?.as_ref(), dot(b, k)?.as_ref()) {
            return Ok(false);
        }
    }
    let (la, lb) = (dot(a, "ladder")?, dot(b, "ladder")?);
    if !same(dot(la.as_ref(), "length")?.as_ref(), dot(lb.as_ref(), "length")?.as_ref()) {
        return Ok(false);
    }
    let steps = every(la.as_ref(), |s, i| {
        let other = at(lb.as_ref(), i)?;
        if !same(dot(Some(s), "from")?.as_ref(), dot(other.as_ref(), "from")?.as_ref()) {
            return Ok(false);
        }
        Ok(same(dot(Some(s), "days")?.as_ref(), dot(other.as_ref(), "days")?.as_ref()))
    })?;
    if !steps {
        return Ok(false);
    }
    let (ca, cb) = (dot(a, "categories")?, dot(b, "categories")?);
    if !same(dot(ca.as_ref(), "length")?.as_ref(), dot(cb.as_ref(), "length")?.as_ref()) {
        return Ok(false);
    }
    every(ca.as_ref(), |c, i| Ok(same(Some(c), at(cb.as_ref(), i)?.as_ref())))
}

/// `pointsFor(offence, rules)`.
pub(super) fn points_for(offence: Option<&Jv>, rules: Option<&Jv>) -> S<Option<Jv>> {
    let spam = matches!(offence, Some(Jv::Str(o)) if *o == u16s("spam"));
    Ok(dot(rules, if spam { "spamPoints" } else { "insultPoints" })?)
}

/// `lockDaysFor(points, rules)`: the highest step reached, 0 = notice only.
pub(super) fn lock_days_for(points: Option<&Jv>, rules: Option<&Jv>) -> S<Option<Jv>> {
    let ladder = dot(rules, "ladder")?;
    let steps = match ladder {
        Some(l) => js::iterate(&l)?,
        None => return Err(type_err().into()),
    };
    let mut days = Some(Jv::Num(0.0));
    for s in steps {
        if ge(points, dot(Some(&s), "from")?.as_ref()) {
            days = dot(Some(&s), "days")?;
        }
    }
    Ok(days)
}

/// `banSuggested(points, rules)`.
pub(super) fn ban_suggested(points: Option<&Jv>, rules: Option<&Jv>) -> S<bool> {
    let at = dot(rules, "banSuggestAt")?;
    Ok(!matches!(at, Some(Jv::Null)) && ge(points, at.as_ref()))
}

pub(super) fn run(op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(match op {
        "wishRulesAreValid" => Some(Jv::Bool(valid(a("v")?.as_ref()))),
        "sameWishRules" => {
            let (x, y) = (a("a")?, a("b")?);
            Some(Jv::Bool(same_rules(x.as_ref(), y.as_ref())?))
        }
        "pointsFor" => {
            let (o, r) = (a("offence")?, a("rules")?);
            points_for(o.as_ref(), r.as_ref())?
        }
        "lockDaysFor" => {
            let (p, r) = (a("points")?, a("rules")?);
            lock_days_for(p.as_ref(), r.as_ref())?
        }
        "banSuggested" => {
            let (p, r) = (a("points")?, a("rules")?);
            Some(Jv::Bool(ban_suggested(p.as_ref(), r.as_ref())?))
        }
        _ => return Err(super::unknown("roles", op).into()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(t: &str) -> Jv {
        Jv::parse(t).unwrap()
    }

    const DEFAULTS: &str = r#"{"spamPoints":1,"insultPoints":2,"windowDays":90,"ladder":[{"from":2,"days":1},{"from":4,"days":7},{"from":6,"days":30}],"banSuggestAt":10,"categories":["Allgemein","Idee","Fehler","Sonstiges"]}"#;

    #[test]
    fn the_defaults_are_valid_and_a_falling_ladder_is_not() {
        assert!(valid(Some(&p(DEFAULTS))));
        let falling = DEFAULTS.replace(r#"{"from":6,"days":30}"#, r#"{"from":6,"days":5}"#);
        assert!(!valid(Some(&p(&falling))));
        let twice = DEFAULTS.replace(r#""Sonstiges""#, r#""IDEE""#);
        assert!(!valid(Some(&p(&twice))));
    }

    #[test]
    fn the_ladder_gives_the_highest_step_reached() {
        let r = p(DEFAULTS);
        let days = |n: f64| lock_days_for(Some(&Jv::Num(n)), Some(&r)).ok().unwrap().unwrap().text();
        assert_eq!(days(1.0), "0");
        assert_eq!(days(5.0), "7");
        assert_eq!(days(99.0), "30");
        assert!(ban_suggested(Some(&Jv::Num(10.0)), Some(&r)).ok().unwrap());
    }
}
