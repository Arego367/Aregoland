//! The duration choices of an appointment (card 5 5.4, Support #73, 3693),
//! moved from `src/app/lib/duration-presets.ts` (4460b): the built-in
//! durations, the person's own ones, and how a duration is written.
//!
//! * A duration is valid from one minute to a whole day (1440), a finite
//!   number — nothing else.
//! * The built-in ones (15, 30, 45, 60, 120 minutes) are never stored and
//!   cannot be removed; the own ones are what the store holds that is valid,
//!   sorted (a stored list that is no list is none).
//! * Both together: without doubles, ascending. A duration is „taken" when
//!   it is valid and built-in or own — then there is nothing to add.
//! * Adding: an invalid, built-in or already own duration passes silently
//!   (`null`: nothing to write), else the own list with it, sorted. Removing:
//!   the own list without it — always written.
//! * Written out: „1 Std 30 Min" (the unit words come from the caller), like
//!   a clock „01:30", and as the pieces the caller puts into words
//!   (`[["h", 1], ["m", 30]]`).
//!
//! The rules are JavaScript's: `Math.floor(mins / 60)`, `mins % 60`, a
//! number written as `String()` writes it; a value that is no number is read
//! as `Number()` reads it.
//!
//! What stays on the web: the store key and its reads and writes
//! (`localStorage`, `writeLocal`), the JSON reading of the stored text, the
//! unit words (i18n).

use crate::jsv::jv::{u16s, Jv, U16};

use super::js::{def, num_string, to_num, to_str, R};

/// The built-in durations (minutes) — never removable.
pub const BUILTIN: [f64; 5] = [15.0, 30.0, 45.0, 60.0, 120.0];

fn arg<'a>(a: &'a Jv, n: &str) -> Option<&'a Jv> {
    def(a.get(n))
}

/// `isValidDurationMinutes`.
pub fn valid(mins: Option<&Jv>) -> bool {
    matches!(def(mins), Some(Jv::Num(n)) if n.is_finite() && *n >= 1.0 && *n <= 1440.0)
}

/// One of the built-in ones (`includes`: the same number).
fn builtin(mins: Option<&Jv>) -> bool {
    matches!(def(mins), Some(Jv::Num(n)) if BUILTIN.contains(n))
}

fn sorted(mut v: Vec<f64>) -> Vec<f64> {
    // `(a, b) => a - b` over finite numbers: a stable numeric sort.
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    v
}

fn nums(v: Vec<f64>) -> Jv {
    Jv::Arr(v.into_iter().map(Jv::Num).collect())
}

/// The own ones: the stored list's valid durations, sorted.
fn own(raw: Option<&Jv>) -> Vec<f64> {
    let Some(Jv::Arr(items)) = def(raw) else { return Vec::new() };
    sorted(items.iter().filter(|x| valid(Some(x))).map(|x| if let Jv::Num(n) = x { *n } else { 0.0 }).collect())
}

/// Built-in and own, without doubles, ascending.
fn all(raw: Option<&Jv>) -> Vec<f64> {
    // `new Set` then the numeric sort: equal numbers are one, so sorting
    // first and dropping neighbours gives the same list in n log n.
    let mut out = sorted(BUILTIN.into_iter().chain(own(raw)).collect());
    out.dedup();
    out
}

fn add(raw: Option<&Jv>, mins: Option<&Jv>) -> Jv {
    let Some(&Jv::Num(m)) = def(mins).filter(|_| valid(mins)) else { return Jv::Null };
    if BUILTIN.contains(&m) {
        return Jv::Null;
    }
    let mut list = own(raw);
    if list.contains(&m) {
        return Jv::Null;
    }
    list.push(m);
    nums(sorted(list))
}

fn remove(raw: Option<&Jv>, mins: Option<&Jv>) -> Jv {
    // `n !== mins`: only the same number goes (never NaN).
    let gone = match def(mins) {
        Some(Jv::Num(m)) => Some(*m),
        _ => None,
    };
    nums(own(raw).into_iter().filter(|n| Some(*n) != gone).collect())
}

/// Hours and minutes of a duration: `Math.floor(mins / 60)`, `mins % 60`.
fn split(mins: Option<&Jv>) -> (f64, f64) {
    let n = to_num(mins);
    ((n / 60.0).floor(), n % 60.0)
}

fn shown(h: f64, m: f64) -> (bool, bool) {
    (h > 0.0, m > 0.0 || h == 0.0)
}

/// `formatDurationMinutes`: „1 Std 30 Min".
fn label(mins: Option<&Jv>, hour: Option<&Jv>, min: Option<&Jv>) -> U16 {
    let (h, m) = split(mins);
    let (with_h, with_m) = shown(h, m);
    let mut parts: Vec<U16> = Vec::new();
    let piece = |n: f64, unit: Option<&Jv>| [u16s(&num_string(n)), u16s(" "), to_str(unit)].concat();
    if with_h {
        parts.push(piece(h, hour));
    }
    if with_m {
        parts.push(piece(m, min));
    }
    parts.join(&u16::from(b' '))
}

/// `String(n).padStart(2, "0")`.
fn pad2(n: f64) -> U16 {
    let s = u16s(&num_string(n));
    if s.len() < 2 {
        [u16s("0"), s].concat()
    } else {
        s
    }
}

/// `formatDurationClock`: „01:30".
fn clock(mins: Option<&Jv>) -> U16 {
    let (h, m) = split(mins);
    [pad2(h), u16s(":"), pad2(m)].concat()
}

/// `formatDurationWords`' pieces: `[["h", h], ["m", m]]`, each only where
/// the words show it.
fn words(mins: Option<&Jv>) -> Jv {
    let (h, m) = split(mins);
    let (with_h, with_m) = shown(h, m);
    let mut out = Vec::new();
    if with_h {
        out.push(Jv::Arr(vec![Jv::s("h"), Jv::Num(h)]));
    }
    if with_m {
        out.push(Jv::Arr(vec![Jv::s("m"), Jv::Num(m)]));
    }
    Jv::Arr(out)
}

pub fn query(q: &str, a: &Jv) -> R<Option<Jv>> {
    let g = |n: &str| arg(a, n);
    Ok(Some(match q {
        "valid" => Jv::Bool(valid(g("mins"))),
        "builtins" => nums(BUILTIN.to_vec()),
        "own" => nums(own(g("raw"))),
        "all" => nums(all(g("raw"))),
        "builtin" => Jv::Bool(builtin(g("mins"))),
        "taken" => Jv::Bool(valid(g("mins")) && (builtin(g("mins")) || own(g("raw")).iter().any(|n| Some(&Jv::Num(*n)) == g("mins")))),
        "add" => add(g("raw"), g("mins")),
        "remove" => remove(g("raw"), g("mins")),
        "label" => Jv::Str(label(g("mins"), g("hour"), g("min"))),
        "clock" => Jv::Str(clock(g("mins"))),
        "words" => words(g("mins")),
        other => return Err(crate::viewmodel::CoreError::Format(format!("day choices question: unknown variant `{other}`"))),
    }))
}
