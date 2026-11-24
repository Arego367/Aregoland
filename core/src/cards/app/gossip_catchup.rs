//! How a house channel catches up (4929c), moved into the core from
//! `src/app/lib/gossip.ts` — the questions of card App's part `gossip` that
//! [`super::gossip::query`] does not answer itself:
//!
//! * **the fingerprint** (`fp`) of a message id: two FNV-1a runs (bases
//!   `0x811c9dc5` and `0x9e3779b9`) over its UTF-16 units, 32 + 16 bits as 12
//!   hex characters — no crypto hash and none needed: a missing message is
//!   taken for held with a chance of 1000 / 2⁴⁸;
//! * **the sketch** (`sketch`) of what a device holds — history and waiting
//!   buffer, newest first, at most [`DIGEST_HAVE_MAX`] distinct
//!   fingerprints — and **reading a foreign one** (`parseHave`): only a
//!   lowercase hex text of whole fingerprints up to the cap is a sketch; the
//!   empty text says „I have nothing", anything else is none (the caller
//!   falls back to the high-water mark);
//! * **the lower bound** a device wants (`want`: the user's floor, or its
//!   oldest held message once it is at the keep limit) and **reading a
//!   foreign one** (`parseWant`: a text of 1–40 units);
//! * **the digest** (`digest`): the last message, the count, and with the
//!   gap half the sketch and the bound;
//! * **the answers** — the old high-water one (`backfill`: the newest
//!   [`BACKFILL_MAX`] without a mark, else the first after it) and the gap
//!   one (`gap`/`answer`: what the sketch lacks, newest picked first and
//!   sent oldest first, stopped at the bound; one more counted to tell
//!   whether there is more beyond the batch);
//! * **the round's bookkeeping** — the held ids (`held`), whether something
//!   arrived since asking (`arrived`), the merged „more" report (`merge`: a
//!   yes wins and stays, a no clears only while no yes came, anything else is
//!   no report), whether the asker still misses something (`still`: more
//!   beyond, or skipped by the sending path) — and the spread of an answer
//!   (`delay`: 100–500 ms over the platform's random draw).
//!
//! Lists are the callers' items reduced to `id`/`timestamp`; a subset comes
//! back as positions, so the adapter hands back the caller's own items. The
//! comparisons are JavaScript's (see `gossip.rs`), the sorts stable as
//! JavaScript's. Every answer is the text `{"v":…}` (no `v`: undefined).

use std::collections::HashSet;

use serde_json::{json, Value};

use super::gossip::{bad, gt, less, plus, to_num};
use crate::jsv::jv::{type_error, Jv};
use crate::viewmodel::CoreError;

pub const BACKFILL_MAX: usize = 50;
pub const BACKFILL_DELAY_MIN: f64 = 100.0;
pub const BACKFILL_DELAY_MAX: f64 = 500.0;
pub const HAVE_FP_CHARS: usize = 12;
pub const DIGEST_HAVE_MAX: usize = 1000;
/// Longest foreign bound read as a time (an ISO time is shorter).
pub const WANT_FROM_MAX: usize = 40;

fn envelope(v: Option<Jv>) -> Value {
    let mut o = crate::js::JsObject::new();
    if let Some(v) = v {
        o.set("v", v);
    }
    Value::String(Jv::Obj(o).text())
}

fn list<'a>(a: &'a Jv, k: &str) -> Result<&'a [Jv], CoreError> {
    match a.get(k) {
        Some(Jv::Arr(x)) => Ok(x),
        _ => Err(bad(format!("`{k}` is no list"))),
    }
}

/// `m.k` of an item (a null item throws as JavaScript did).
fn at<'a>(m: &'a Jv, k: &str) -> Result<Option<&'a Jv>, CoreError> {
    m.prop(k)
}

// ── The fingerprint ─────────────────────────────────────────────────────────

fn fnv1a32(input: &[u16], basis: u32) -> u32 {
    let mut h = basis;
    for &u in input {
        h ^= u as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    h
}

/// The units `fnv1a32` walks over `id`: a text's own; a value without a
/// length none; `null`/undefined and a value with a length but no
/// `charCodeAt` throw.
fn units(id: Option<&Jv>) -> Result<Vec<u16>, CoreError> {
    let no_char_code = || type_error("input.charCodeAt is not a function");
    match id {
        None => Err(type_error("Cannot read properties of undefined (reading 'length')")),
        Some(Jv::Null) => Err(type_error("Cannot read properties of null (reading 'length')")),
        Some(Jv::Str(s)) => Ok(s.clone()),
        Some(Jv::Arr(a)) => if a.is_empty() { Ok(vec![]) } else { Err(no_char_code()) },
        Some(Jv::Obj(o)) => if less(Some(&Jv::Num(0.0)), o.get("length")) == Some(true) { Err(no_char_code()) } else { Ok(vec![]) },
        Some(_) => Ok(vec![]),
    }
}

/// `haveFingerprint(id)`.
pub fn fingerprint(id: Option<&Jv>) -> Result<String, CoreError> {
    let u = units(id)?;
    let a = fnv1a32(&u, 0x811c_9dc5);
    let b = fnv1a32(&u, 0x9e37_79b9);
    Ok(format!("{a:08x}{:04x}", b & 0xffff))
}

// ── Sorting as JavaScript does ──────────────────────────────────────────────

/// A stable merge sort over a comparator that may not be a total order
/// (Rust's own sorts may panic on one).
fn stable_sort<T: Clone>(v: &mut Vec<T>, cmp: &mut dyn FnMut(&T, &T) -> Result<i8, CoreError>) -> Result<(), CoreError> {
    if v.len() < 2 {
        return Ok(());
    }
    let mut right = v.split_off(v.len() / 2);
    stable_sort(v, cmp)?;
    stable_sort(&mut right, cmp)?;
    let left = std::mem::take(v);
    let (mut i, mut j) = (0, 0);
    while i < left.len() && j < right.len() {
        if cmp(&left[i], &right[j])? > 0 {
            v.push(right[j].clone());
            j += 1;
        } else {
            v.push(left[i].clone());
            i += 1;
        }
    }
    v.extend_from_slice(&left[i..]);
    v.extend_from_slice(&right[j..]);
    Ok(())
}

/// Positions of `items` by `timestamp`, oldest first (`desc`: newest first).
fn by_time(items: &[Jv], desc: bool) -> Result<Vec<usize>, CoreError> {
    let mut idx: Vec<usize> = (0..items.len()).collect();
    stable_sort(&mut idx, &mut |&x, &y| {
        let (a, b) = (at(&items[x], "timestamp")?, at(&items[y], "timestamp")?);
        let r = if less(a, b) == Some(true) { -1 } else if less(b, a) == Some(true) { 1 } else { 0 };
        Ok(if desc { -r } else { r })
    })?;
    Ok(idx)
}

// ── The sketch ──────────────────────────────────────────────────────────────

/// `buildHaveSketch(held)`.
pub fn sketch(held: &[Jv]) -> Result<String, CoreError> {
    let mut seen: Vec<String> = Vec::new();
    let mut set: HashSet<String> = HashSet::new();
    for i in by_time(held, true)? {
        if seen.len() >= DIGEST_HAVE_MAX {
            break;
        }
        let fp = fingerprint(at(&held[i], "id")?)?;
        if set.insert(fp.clone()) {
            seen.push(fp);
        }
    }
    Ok(seen.concat())
}

/// The adapter's carrier for a foreign text: `{s}` when it is a text within
/// the cap, `{len}` when it is a longer text (not copied), `{}` otherwise.
fn carried<'a>(raw: Option<&'a Jv>) -> Option<&'a [u16]> {
    raw.and_then(|r| r.get("s")).and_then(Jv::as_str)
}

/// `parseHaveSketch(raw)`: the fingerprints, or `None` (no sketch).
pub fn parse_have(text: Option<&[u16]>) -> Option<Vec<String>> {
    let t = text?;
    if t.len() > DIGEST_HAVE_MAX * HAVE_FP_CHARS || t.len() % HAVE_FP_CHARS != 0 {
        return None;
    }
    if !t.iter().all(|&u| (b'0' as u16..=b'9' as u16).contains(&u) || (b'a' as u16..=b'f' as u16).contains(&u)) {
        return None;
    }
    let mut out: Vec<String> = Vec::new();
    for c in t.chunks(HAVE_FP_CHARS) {
        let s = String::from_utf16_lossy(c);
        if !out.contains(&s) {
            out.push(s);
        }
    }
    Some(out)
}

/// `parseWantFrom(raw)`.
pub fn parse_want(text: Option<&[u16]>) -> Option<Jv> {
    text.filter(|t| !t.is_empty() && t.len() <= WANT_FROM_MAX).map(|t| Jv::Str(t.to_vec()))
}

/// `gapWantFrom(held, floor, keepLimit)`; `None` = undefined.
pub fn want(held: &[Jv], floor: Option<&Jv>, keep: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    let mut from: Option<Jv> = Some(Jv::Null);
    let n = Jv::Num(held.len() as f64);
    if less(Some(&n), keep) == Some(false) {
        for m in held {
            let t = at(m, "timestamp")?;
            if matches!(from, Some(Jv::Null)) || less(t, from.as_ref()) == Some(true) {
                from = t.cloned();
            }
        }
    }
    if let Some(f) = floor.filter(|f| f.truthy()) {
        if matches!(from, Some(Jv::Null)) || gt(Some(f), from.as_ref()) {
            from = Some(f.clone());
        }
    }
    Ok(from)
}

// ── The digest and the answers ──────────────────────────────────────────────

/// `buildDigest(channelId, messages, requesterId, gap)` with the messages
/// as their count and last one.
pub fn digest(a: &Jv) -> Result<Jv, CoreError> {
    let last = a.get("last").filter(|l| !matches!(l, Jv::Null));
    let member = |k: &str| match last.and_then(|l| l.get(k)) {
        Some(v) => v.clone(),
        None => Jv::Null,
    };
    let mut o = crate::js::JsObject::new();
    let put = |o: &mut crate::js::JsObject<Jv>, k: &str, v: Option<&Jv>| {
        if let Some(v) = v {
            o.set(k, v.clone());
        }
    };
    put(&mut o, "channelId", a.get("channel"));
    o.set("lastMessageId", member("id"));
    o.set("lastMessageTimestamp", member("timestamp"));
    put(&mut o, "messageCount", a.get("count"));
    put(&mut o, "requesterId", a.get("requester"));
    if let Some(gap) = a.get("gap").filter(|g| g.truthy()) {
        let held = match gap.get("held") {
            Some(Jv::Arr(h)) => h.as_slice(),
            _ => return Err(type_error("gap.held is not iterable")),
        };
        o.set("have", Jv::s(&sketch(held)?));
        put(&mut o, "wantFrom", gap.get("wantFrom"));
    }
    Ok(Jv::Obj(o))
}

/// `computeBackfill(mine, after)` as positions.
pub fn backfill(mine: &[Jv], after: Option<&Jv>) -> Result<Vec<usize>, CoreError> {
    if !after.is_some_and(Jv::truthy) {
        return Ok((mine.len().saturating_sub(BACKFILL_MAX)..mine.len()).collect());
    }
    let mut out = Vec::new();
    for (i, m) in mine.iter().enumerate() {
        if gt(at(m, "timestamp")?, after) {
            out.push(i);
        }
    }
    out.truncate(BACKFILL_MAX);
    Ok(out)
}

/// `computeGapBackfill(mine, have, wantFrom, max)` as positions.
pub fn gap(mine: &[Jv], have: &HashSet<String>, want_from: Option<&Jv>, max: Option<&Jv>) -> Result<Vec<usize>, CoreError> {
    let sorted = by_time(mine, false)?;
    let mut picked = Vec::new();
    for &i in sorted.iter().rev() {
        if less(Some(&Jv::Num(picked.len() as f64)), max) != Some(true) {
            break;
        }
        let m = &mine[i];
        if !matches!(want_from, Some(Jv::Null)) && less(at(m, "timestamp")?, want_from) == Some(true) {
            break;
        }
        if have.contains(&fingerprint(at(m, "id")?)?) {
            continue;
        }
        picked.push(i);
    }
    picked.reverse();
    Ok(picked)
}

/// `computeGapAnswer(...)`: the positions to send and whether more lies beyond.
pub fn answer(mine: &[Jv], have: &HashSet<String>, want_from: Option<&Jv>, max: Option<&Jv>) -> Result<(Vec<usize>, bool), CoreError> {
    let one_more = plus(max, 1.0);
    let picked = gap(mine, have, want_from, Some(&one_more))?;
    let beyond = gt(Some(&Jv::Num(picked.len() as f64)), max);
    Ok((if beyond { picked[1..].to_vec() } else { picked }, beyond))
}

/// SameValueZero of two values that are not the same object.
fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(Jv::Num(x)), Some(Jv::Num(y))) => x == y || (x.is_nan() && y.is_nan()),
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    }
}

/// `heldIdSet(held)`: the ids once each, in order.
pub fn held_ids(held: &[Jv]) -> Result<Vec<Option<Jv>>, CoreError> {
    let mut out: Vec<Option<Jv>> = Vec::new();
    for m in held {
        let id = at(m, "id")?.cloned();
        if !out.iter().any(|o| same(o.as_ref(), id.as_ref())) {
            out.push(id);
        }
    }
    Ok(out)
}

/// `somethingArrivedSince(before, now)`.
pub fn arrived(before: &[Jv], now: &[Jv]) -> Result<bool, CoreError> {
    for m in now {
        let id = at(m, "id")?;
        if !before.iter().any(|b| same(Some(b), id)) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `mergeGapReport(current, reported)`.
pub fn merge(current: Option<&Jv>, reported: Option<&Jv>) -> Option<Jv> {
    match reported {
        Some(Jv::Bool(true)) => Some(Jv::Bool(true)),
        Some(Jv::Bool(false)) if !matches!(current, Some(Jv::Bool(true))) => Some(Jv::Bool(false)),
        _ => current.cloned(),
    }
}

/// `gapStillMissing(beyond, skipped)`.
pub fn still(beyond: Option<&Jv>, skipped: Option<&Jv>) -> Jv {
    match beyond {
        Some(b) if b.truthy() => b.clone(),
        _ => Jv::Bool(gt(skipped, Some(&Jv::Num(0.0)))),
    }
}

fn positions(p: Vec<usize>) -> Jv {
    Jv::Arr(p.into_iter().map(|i| Jv::Num(i as f64)).collect())
}

fn have_set(a: &Jv) -> Result<HashSet<String>, CoreError> {
    Ok(list(a, "have")?.iter().filter_map(Jv::as_str).map(String::from_utf16_lossy).collect())
}

/// The catch-up questions of part `gossip` (`q` other than its own).
pub fn query(q: &str, a: &Jv) -> Result<Value, CoreError> {
    let v = match q {
        "caps" => return Ok(json!({ "have": DIGEST_HAVE_MAX * HAVE_FP_CHARS, "want": WANT_FROM_MAX, "origin": super::gossip_gates::ORIGIN_MAX })),
        "fp" => Some(Jv::s(&fingerprint(a.get("id"))?)),
        "sketch" => Some(Jv::s(&sketch(list(a, "held")?)?)),
        "parseHave" => Some(match parse_have(carried(a.get("raw"))) {
            Some(fps) => Jv::Arr(fps.iter().map(|f| Jv::s(f)).collect()),
            None => Jv::Null,
        }),
        "parseWant" => Some(parse_want(carried(a.get("raw"))).unwrap_or(Jv::Null)),
        "want" => want(list(a, "held")?, a.get("floor"), a.get("keep"))?,
        "digest" => Some(digest(a)?),
        "backfill" => Some(positions(backfill(list(a, "mine")?, a.get("after"))?)),
        "gap" => Some(positions(gap(list(a, "mine")?, &have_set(a)?, a.get("wantFrom"), a.get("max"))?)),
        "answer" => {
            let (send, beyond) = answer(list(a, "mine")?, &have_set(a)?, a.get("wantFrom"), a.get("max"))?;
            let mut o = crate::js::JsObject::new();
            o.set("send", positions(send));
            o.set("beyond", Jv::Bool(beyond));
            Some(Jv::Obj(o))
        }
        "held" => Some(Jv::Arr(held_ids(list(a, "held")?)?.into_iter().map(|i| i.unwrap_or(Jv::Null)).collect())),
        "arrived" => Some(Jv::Bool(arrived(list(a, "before")?, list(a, "now")?)?)),
        "merge" => merge(a.get("current"), a.get("reported")),
        "still" => Some(still(a.get("beyond"), a.get("skipped"))),
        "delay" => Some(Jv::Num(BACKFILL_DELAY_MIN + to_num(a.get("r")) * (BACKFILL_DELAY_MAX - BACKFILL_DELAY_MIN))),
        other => return Err(bad(format!("unknown question `{other}`"))),
    };
    Ok(envelope(v))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_fingerprint_of_nothing_is_the_two_bases() {
        assert_eq!(fingerprint(Some(&Jv::s(""))).unwrap(), "811c9dc579b9");
        assert_eq!(fingerprint(Some(&Jv::Num(5.0))).unwrap(), "811c9dc579b9");
        assert!(fingerprint(Some(&Jv::Null)).is_err());
    }
}
