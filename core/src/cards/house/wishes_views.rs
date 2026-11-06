//! The house's Wünsche, slice e (card 6 6.141 part 9e, 4016e): what the
//! screens show — the decisions of `space-wishes-list.ts` and
//! `space-wishes-moderation.ts` (2702, 2702e, 2702an).
//!
//! * **The views**: each wish of the house with its sub-points and comments
//!   oldest first, the counts of Ja/Egal/Nein over every ballot, my own vote,
//!   the status of the house's answer („neu" without one) and a hide in force.
//! * **The order and the cut**: the vote total, the „umstritten" score (the
//!   smaller of Ja and Nein), the four sorts (newest; most votes; category; most
//!   disputed — each falling back to newest, then the id), the rejected ones
//!   filtered, the pages of ten, the similar wishes for what is typed (words of
//!   three letters or more, hidden ones never, most matching words first, then
//!   most votes, then newest). These answer POSITIONS in the list the screen
//!   handed in, so the screen keeps its own objects.
//! * **Moderation**: a person's points counting now (a violation, not taken
//!   back, before its expiry), the preview of a decision (points now, what it
//!   adds, the ladder's lock and its end, „Hausverbot erwägen"), the report
//!   queue (per item, distinct reporters, the offences most named first, open
//!   when reported after the last decision — open ones first, oldest first),
//!   the people with points or a running lock (locked first, most points
//!   first) and the suggested lock (the ladder's, at least one day).
//!
//! `localeCompare` is asked of the web where a text is not plain ASCII
//! (`collate`, as the house sync asks it), and so is the search's folding —
//! German lower case, the decomposition without its accents, „ß" as „ss",
//! the words of letters and digits (`foldText`, `searchWords`): the core holds
//! no Unicode normalisation of its own.

use std::collections::HashMap;

use super::js;
use super::roles::{Run, Stop, S};
use super::room_tasks::ge;
use super::sync::ask::{arg_text, iso_of, Ask};
use super::sync::members::{dot, opt, same, truthy};
use super::wishes;
use crate::cards::cooking::jsx::{self, Lit};
use crate::cards::people::js::{number, plus, type_err};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 13] = [
    "buildWishViews", "wishVoteTotal", "disputedScore", "sortWishes", "isActiveWish", "filterWishes", "wishPage", "similarWishes",
    "personWishPoints", "previewWishDecision", "wishReportQueue", "wishSanctionPeople", "suggestedLockDays",
];

pub const WISH_PAGE_SIZE: f64 = 10.0;
const DAY_MS: f64 = 86_400_000.0;

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn is(v: Option<&Jv>, t: &str) -> bool {
    matches!(v, Some(Jv::Str(x)) if *x == u16s(t))
}

fn text_of(v: Option<&Jv>) -> S<U16> {
    match v {
        Some(Jv::Str(t)) => Ok(t.clone()),
        // `x.localeCompare(…)` on anything but a text: no such method.
        _ => Err(type_err().into()),
    }
}

fn list(v: Option<&Jv>) -> S<Vec<Jv>> {
    match v {
        Some(Jv::Arr(a)) => Ok(a.clone()),
        Some(other) => Ok(js::iterate(other)?),
        None => Err(type_err().into()),
    }
}

/// `a > b` (two texts by their units, anything else as numbers).
fn gt(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    ge(a, b) && !ge(b, a)
}

/// `x || y` of two comparator numbers: `0` and `NaN` fall through.
fn or(x: f64, y: impl FnOnce() -> f64) -> f64 {
    if x != 0.0 && !x.is_nan() {
        x
    } else {
        y()
    }
}

/// `Array.prototype.sort(cmp)` over positions: the order of `0..n`.
fn order(n: usize, cmp: &mut dyn FnMut(usize, usize) -> f64) -> Vec<usize> {
    let mut idx: Vec<Jv> = (0..n).map(|i| Jv::Num(i as f64)).collect();
    let pos = |v: &Jv| match v {
        Jv::Num(i) => *i as usize,
        _ => unreachable!(),
    };
    jsx::v8_sort(&mut idx, &mut |a, b| cmp(pos(a), pos(b)) < 0.0);
    idx.iter().map(pos).collect()
}

fn positions(p: Vec<usize>) -> Jv {
    Jv::Arr(p.into_iter().map(|i| Jv::Num(i as f64)).collect())
}

/// `a.localeCompare(b)` of texts the web ranked.
fn lc(ranks: Option<&HashMap<U16, f64>>, a: &[u16], b: &[u16]) -> f64 {
    f64::from(Ask::compare(ranks, a, b))
}

// ── the views ───────────────────────────────────────────────────────────────

/// One ballot, read once for many items: `ballotVote(b, itemId)` by lookup.
/// A ballot whose `votes` is no plain object is asked the slow way.
enum BallotIndex {
    Fast { votes: HashMap<U16, Jv>, egal: Option<Vec<Jv>>, egal_text: std::collections::HashSet<U16> },
    Slow(Jv),
}

impl BallotIndex {
    fn of(b: &Jv) -> S<BallotIndex> {
        let Some(Jv::Obj(votes)) = dot(Some(b), "votes")? else { return Ok(BallotIndex::Slow(b.clone())) };
        let map: HashMap<U16, Jv> = votes.iter().map(|(k, v)| (u16s(k), v.clone())).collect();
        let egal = dot(Some(b), "egal")?;
        let has_len = truthy(opt(egal.as_ref(), "length")?.as_ref());
        let (list, texts) = if has_len {
            let l = js::iterate(egal.as_ref().unwrap())?;
            let t = l.iter().filter_map(|x| if let Jv::Str(t) = x { Some(t.clone()) } else { None }).collect();
            (Some(l), t)
        } else {
            (None, Default::default())
        };
        Ok(BallotIndex::Fast { votes: map, egal: list, egal_text: texts })
    }

    fn vote(&self, item: Option<&Jv>) -> S<Jv> {
        match self {
            BallotIndex::Slow(b) => wishes::ballot_vote(Some(b), item),
            BallotIndex::Fast { votes, egal, egal_text } => {
                let key = js::string_of(item);
                if let Some(v) = votes.get(&key).filter(|v| v.truthy()) {
                    return Ok(v.clone());
                }
                let Some(list) = egal else { return Ok(Jv::Null) };
                let hit = match item {
                    Some(Jv::Str(t)) => egal_text.contains(t),
                    Some(i) => list.iter().any(|x| match (x, i) {
                        (Jv::Num(a), Jv::Num(b)) => a == b || (a.is_nan() && b.is_nan()),
                        (x, i) => x.strict_eq(i),
                    }),
                    None => false,
                };
                Ok(if hit { s("egal") } else { Jv::Null })
            }
        }
    }
}

fn counts(item: Option<&Jv>, ballots: &[BallotIndex]) -> S<Jv> {
    let (mut ja, mut egal, mut nein) = (0.0, 0.0, 0.0);
    for b in ballots {
        let v = b.vote(item)?;
        if is(Some(&v), "ja") {
            ja += 1.0;
        } else if is(Some(&v), "egal") {
            egal += 1.0;
        } else if is(Some(&v), "nein") {
            nein += 1.0;
        }
    }
    let mut o = Lit::new();
    o.set("ja", Some(Jv::Num(ja))).set("egal", Some(Jv::Num(egal))).set("nein", Some(Jv::Num(nein)));
    Ok(o.done())
}

/// `new Map(list.map((x) => [x[key], x]))`: the last one per key wins.
fn by_key(list: Vec<Jv>, key: &str) -> S<Vec<(Jv, Jv)>> {
    let mut out: Vec<(Jv, Jv)> = Vec::new();
    for x in list {
        let k = dot(Some(&x), key)?.unwrap_or(Jv::Null);
        match out.iter_mut().find(|(o, _)| o.strict_eq(&k)) {
            Some(slot) => slot.1 = x,
            None => out.push((k, x)),
        }
    }
    Ok(out)
}

fn get<'a>(map: &'a [(Jv, Jv)], k: Option<&Jv>) -> Option<&'a Jv> {
    let k = k?;
    map.iter().find(|(o, _)| o.strict_eq(k)).map(|(_, v)| v)
}

/// `buildWishViews(spaceId, meId)`.
fn views(r: &mut Run, space: Option<&Jv>, me: Option<&Jv>) -> S<Vec<Jv>> {
    let rec = |r: &mut Run, k: &str| wishes::records(r, Some(&s(k)), space);
    let wishes_list = rec(r, "wish")?;
    let points = rec(r, "point")?;
    let comments = rec(r, "comment")?;
    let ballots = rec(r, "ballot")?;
    let index: Vec<BallotIndex> = ballots.iter().map(BallotIndex::of).collect::<S<_>>()?;
    let verdicts = by_key(rec(r, "verdict")?, "itemId")?;
    let mut shown = Vec::new();
    for h in rec(r, "hide")? {
        if truthy(dot(Some(&h), "hidden")?.as_ref()) {
            shown.push(h);
        }
    }
    let hides = by_key(shown, "targetId")?;
    let own = if truthy(me) {
        let mut found = None;
        for b in &ballots {
            if same(dot(Some(b), "voterId")?.as_ref(), me) {
                found = Some(b.clone());
                break;
            }
        }
        found
    } else {
        None
    };
    let item = |_r: &mut Run, x: &Jv| -> S<Lit> {
        let id = dot(Some(x), "id")?;
        let verdict = get(&verdicts, id.as_ref()).cloned();
        let status = match opt(verdict.as_ref(), "status")? {
            None | Some(Jv::Null) => s("neu"),
            Some(v) => v,
        };
        let mut o = Lit::new();
        o.set("id", id.clone()).set("text", dot(Some(x), "text")?).set("authorId", dot(Some(x), "authorId")?).set("createdAt", dot(Some(x), "createdAt")?)
            .set("counts", Some(counts(id.as_ref(), &index)?))
            .set("mine", Some(wishes::ballot_vote(own.as_ref(), id.as_ref())?))
            .set("status", Some(status))
            .set("verdict", Some(verdict.unwrap_or(Jv::Null)))
            .set("hidden", Some(get(&hides, id.as_ref()).cloned().unwrap_or(Jv::Null)));
        Ok(o)
    };
    // `a.createdAt.localeCompare(b.createdAt)`, a stable sort.
    let mut stamps: Vec<U16> = Vec::new();
    for x in points.iter().chain(comments.iter()) {
        stamps.push(text_of(dot(Some(x), "createdAt")?.as_ref())?);
    }
    let ranks = r.ask.collation(&stamps);
    let by_time = |r: &mut Run, mut xs: Vec<Jv>| -> S<Vec<Jv>> {
        let _ = r;
        let t: Vec<U16> = xs.iter().map(|x| x.get("createdAt").and_then(|v| if let Jv::Str(t) = v { Some(t.clone()) } else { None }).unwrap_or_default()).collect();
        let ord = order(xs.len(), &mut |a, b| lc(ranks.as_ref(), &t[a], &t[b]));
        let mut out = Vec::with_capacity(xs.len());
        for i in ord {
            out.push(std::mem::replace(&mut xs[i], Jv::Null));
        }
        Ok(out)
    };
    let mut out = Vec::new();
    for w in &wishes_list {
        let wid = dot(Some(w), "id")?;
        let mut o = item(r, w)?;
        o.set("category", dot(Some(w), "category")?);
        let mut ps = Vec::new();
        for p in &points {
            if same(dot(Some(p), "wishId")?.as_ref(), wid.as_ref()) {
                ps.push(p.clone());
            }
        }
        let mut pv = Vec::new();
        for p in by_time(r, ps)? {
            pv.push(item(r, &p)?.done());
        }
        let mut cs = Vec::new();
        for c in &comments {
            if same(dot(Some(c), "wishId")?.as_ref(), wid.as_ref()) {
                cs.push(c.clone());
            }
        }
        let mut cv = Vec::new();
        for c in by_time(r, cs)? {
            let id = dot(Some(&c), "id")?;
            let mut v = Lit::new();
            v.set("id", id.clone()).set("text", dot(Some(&c), "text")?).set("authorId", dot(Some(&c), "authorId")?).set("createdAt", dot(Some(&c), "createdAt")?)
                .set("hidden", Some(get(&hides, id.as_ref()).cloned().unwrap_or(Jv::Null)));
            cv.push(v.done());
        }
        o.set("points", Some(Jv::Arr(pv))).set("comments", Some(Jv::Arr(cv)));
        out.push(o.done());
    }
    Ok(out)
}

fn count(c: Option<&Jv>, k: &str) -> S<Jv> {
    Ok(dot(c, k)?.unwrap_or(Jv::Null))
}

/// `wishVoteTotal(c)`: `c.ja + c.egal + c.nein`.
fn total(c: Option<&Jv>) -> S<Jv> {
    let sum = plus(&count(c, "ja")?, Some(&count(c, "egal")?));
    Ok(plus(&sum, Some(&count(c, "nein")?)))
}

/// `disputedScore(c)`: `Math.min(c.ja, c.nein)`.
fn disputed(c: Option<&Jv>) -> S<f64> {
    let (a, b) = (number(Some(&count(c, "ja")?)), number(Some(&count(c, "nein")?)));
    Ok(if a.is_nan() || b.is_nan() { f64::NAN } else { a.min(b) })
}

/// `sortWishes(list, sort)`: the new order of positions.
fn sort(r: &mut Run, items: &[Jv], how: Option<&Jv>) -> S<Vec<usize>> {
    let field = |k: &str| -> S<Vec<U16>> { items.iter().map(|v| text_of(dot(Some(v), k)?.as_ref())).collect() };
    let n = items.len();
    let kind = how.and_then(|h| if let Jv::Str(t) = h { Some(crate::jsv::jv::lossy(t)) } else { None }).unwrap_or_default();
    if !["neu", "stimmen", "kategorie", "umstritten"].contains(&kind.as_str()) {
        // `cmp[sort]` is `undefined`: every element is "[object Object]", the order stays.
        return Ok((0..n).collect());
    }
    let (created, ids) = (field("createdAt")?, field("id")?);
    let cats = if kind == "kategorie" { field("category")? } else { Vec::new() };
    let mut texts = created.clone();
    texts.extend(ids.iter().cloned());
    texts.extend(cats.iter().cloned());
    let ranks = r.ask.collation(&texts);
    let mut totals = Vec::with_capacity(n);
    let mut dis = Vec::with_capacity(n);
    let mut yes_no = Vec::with_capacity(n);
    for v in items {
        let c = dot(Some(v), "counts")?;
        totals.push(number(Some(&total(c.as_ref())?)));
        dis.push(disputed(c.as_ref())?);
        yes_no.push(number(Some(&plus(&count(c.as_ref(), "ja")?, Some(&count(c.as_ref(), "nein")?)))));
    }
    let rk = ranks.as_ref();
    let newest = |a: usize, b: usize| or(lc(rk, &created[b], &created[a]), || lc(rk, &ids[a], &ids[b]));
    Ok(order(n, &mut |a, b| match kind.as_str() {
        "neu" => newest(a, b),
        "stimmen" => or(totals[b] - totals[a], || newest(a, b)),
        "kategorie" => or(lc(rk, &cats[a], &cats[b]), || newest(a, b)),
        _ => or(dis[b] - dis[a], || or(yes_no[b] - yes_no[a], || newest(a, b))),
    }))
}

/// `String.prototype.slice(0, end)`'s end over `len` items.
fn slice_end(end: f64, len: usize) -> usize {
    let len_f = len as f64;
    let e = if end.is_nan() { 0.0 } else { end.trunc() };
    let e = if e < 0.0 { (len_f + e).max(0.0) } else { e.min(len_f) };
    e as usize
}

/// `similarWishes(list, typed, limit)`: positions of the most similar.
fn similar(r: &mut Run, items: &[Jv], typed: Option<&Jv>, limit: Option<&Jv>) -> S<Vec<usize>> {
    let q = match r.ask.rule("searchWords", vec![arg_text(typed)]) {
        Some(v) => match Jv::parse(&v.to_string()) {
            Some(Jv::Arr(w)) => w,
            _ => Vec::new(),
        },
        None => return Err(Stop::Wait),
    };
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let mut scored: Vec<(usize, f64)> = Vec::new();
    for (i, v) in items.iter().enumerate() {
        if truthy(dot(Some(v), "hidden")?.as_ref()) {
            continue;
        }
        let text = dot(Some(v), "text")?;
        let folded = match r.ask.rule("foldText", vec![arg_text(text.as_ref())]) {
            Some(serde_json::Value::String(t)) => t.encode_utf16().collect::<U16>(),
            Some(_) => Vec::new(),
            None => continue,
        };
        let score = q.iter().filter(|w| matches!(w, Jv::Str(w) if contains(&folded, w))).count() as f64;
        if score > 0.0 {
            scored.push((i, score));
        }
    }
    if r.ask.needs() {
        return Err(Stop::Wait);
    }
    let created: Vec<U16> = scored.iter().map(|(i, _)| text_of(dot(Some(&items[*i]), "createdAt")?.as_ref())).collect::<S<_>>()?;
    let mut totals = Vec::new();
    for (i, _) in &scored {
        totals.push(number(Some(&total(dot(Some(&items[*i]), "counts")?.as_ref())?)));
    }
    let ranks = r.ask.collation(&created);
    let rk = ranks.as_ref();
    let ord = order(scored.len(), &mut |a, b| or(scored[b].1 - scored[a].1, || or(totals[b] - totals[a], || lc(rk, &created[b], &created[a]))));
    let lim = match limit {
        None => 5.0,
        other => number(other),
    };
    let end = slice_end(lim, ord.len());
    Ok(ord.into_iter().take(end).map(|k| scored[k].0).collect())
}

/// `text.includes(word)` over UTF-16 units.
fn contains(hay: &[u16], needle: &[u16]) -> bool {
    needle.is_empty() || hay.windows(needle.len()).any(|w| w == needle)
}

// ── moderation ──────────────────────────────────────────────────────────────

/// `personWishPoints(spaceId, personId, now)`.
fn person_points(r: &mut Run, space: Option<&Jv>, person: Option<&Jv>, now: f64) -> S<(Jv, Vec<Jv>)> {
    let mut entries: Vec<Jv> = Vec::new();
    for d in wishes::records(r, Some(&s("decision")), space)? {
        let g = |k: &str| d.get(k);
        if !same(g("personId"), person) || !is(g("outcome"), "violation") || truthy(g("revoked")) || !truthy(g("expiresAt")) {
            continue;
        }
        let until = super::roles::parse_stamp(r, g("expiresAt"))?.unwrap_or(f64::NAN);
        if !(until > now) {
            continue;
        }
        let mut o = Lit::new();
        o.set("targetId", g("targetId").cloned()).set("offence", g("offence").cloned()).set("points", g("points").cloned())
            .set("decidedAt", g("decidedAt").cloned()).set("expiresAt", g("expiresAt").cloned());
        entries.push(o.done());
    }
    let stamps: Vec<U16> = entries.iter().map(|e| text_of(e.get("decidedAt"))).collect::<S<_>>()?;
    let ranks = r.ask.collation(&stamps);
    let ord = order(entries.len(), &mut |a, b| lc(ranks.as_ref(), &stamps[a], &stamps[b]));
    let entries: Vec<Jv> = ord.into_iter().map(|i| entries[i].clone()).collect();
    let mut sum = Jv::Num(0.0);
    for e in &entries {
        sum = plus(&sum, e.get("points"));
    }
    Ok((sum, entries))
}

fn points_obj(total: Jv, entries: Vec<Jv>) -> Jv {
    let mut o = Lit::new();
    o.set("total", Some(total)).set("entries", Some(Jv::Arr(entries)));
    o.done()
}

fn now_of(r: &Run, v: Option<&Jv>) -> f64 {
    match v {
        None => r.at,
        other => number(other),
    }
}

/// `previewWishDecision(spaceId, personId, offence, now)`.
fn preview(r: &mut Run, space: Option<&Jv>, person: Option<&Jv>, offence: Option<&Jv>, now: f64) -> S<Jv> {
    let rules = super::wishes_writes::rules_of(r, space)?;
    let (current, _) = person_points(r, space, person, now)?;
    let add = super::wishes_rules::points_for(offence, Some(&rules))?.unwrap_or(Jv::Null);
    let total = plus(&current, Some(&add));
    let days = super::wishes_rules::lock_days_for(Some(&total), Some(&rules))?.unwrap_or(Jv::Null);
    let d = number(Some(&days));
    let until = if d > 0.0 { iso_of(now + d * DAY_MS) } else { Jv::Null };
    let ban = super::wishes_rules::ban_suggested(Some(&total), Some(&rules))?;
    let mut o = Lit::new();
    o.set("current", Some(current)).set("add", Some(add)).set("total", Some(total)).set("lockDays", Some(days)).set("until", Some(until)).set("banSuggest", Some(Jv::Bool(ban)));
    Ok(o.done())
}

/// `wishReportQueue(spaceId)`.
fn queue(r: &mut Run, space: Option<&Jv>) -> S<Vec<Jv>> {
    let decisions = by_key(wishes::records(r, Some(&s("decision")), space)?, "targetId")?;
    let mut groups: Vec<(Jv, Vec<Jv>)> = Vec::new();
    for rep in wishes::records(r, Some(&s("report")), space)? {
        let t = dot(Some(&rep), "targetId")?.unwrap_or(Jv::Null);
        match groups.iter_mut().find(|(k, _)| k.strict_eq(&t)) {
            Some(g) => g.1.push(rep),
            None => groups.push((t, vec![rep])),
        }
    }
    let mut out: Vec<(bool, U16, Jv)> = Vec::new();
    for (target, reports) in groups {
        let decision = get(&decisions, Some(&target)).cloned();
        let mut tally: Vec<(Jv, f64)> = Vec::new();
        for rep in &reports {
            let o = dot(Some(rep), "offence")?.unwrap_or(Jv::Null);
            match tally.iter_mut().find(|(k, _)| k.strict_eq(&o)) {
                Some(t) => t.1 += 1.0,
                None => tally.push((o, 1.0)),
            }
        }
        let mut latest = s("");
        for rep in &reports {
            let c = dot(Some(rep), "createdAt")?.unwrap_or(Jv::Null);
            if gt(Some(&c), Some(&latest)) {
                latest = c;
            }
        }
        let mut reporters: Vec<Jv> = Vec::new();
        for rep in &reports {
            let who = dot(Some(rep), "reporterId")?.unwrap_or(Jv::Null);
            if !reporters.iter().any(|x| x.strict_eq(&who)) {
                reporters.push(who);
            }
        }
        let ord = order(tally.len(), &mut |a, b| tally[b].1 - tally[a].1);
        let offences: Vec<Jv> = ord.into_iter().map(|i| tally[i].0.clone()).collect();
        let mut first = dot(Some(&reports[0]), "createdAt")?.unwrap_or(Jv::Null);
        for rep in &reports {
            let c = dot(Some(rep), "createdAt")?.unwrap_or(Jv::Null);
            if gt(Some(&first), Some(&c)) {
                first = c;
            }
        }
        let open = match &decision {
            None => true,
            Some(d) => gt(Some(&latest), d.get("decidedAt")),
        };
        let mut o = Lit::new();
        o.set("targetId", Some(target)).set("targetKind", dot(Some(&reports[0]), "targetKind")?).set("count", Some(Jv::Num(reporters.len() as f64)))
            .set("offences", Some(Jv::Arr(offences))).set("firstAt", Some(first.clone())).set("decision", Some(decision.unwrap_or(Jv::Null))).set("open", Some(Jv::Bool(open)));
        out.push((open, text_of(Some(&first))?, o.done()));
    }
    let texts: Vec<U16> = out.iter().map(|(_, t, _)| t.clone()).collect();
    let ranks = r.ask.collation(&texts);
    let ord = order(out.len(), &mut |a, b| or(f64::from(u8::from(out[b].0)) - f64::from(u8::from(out[a].0)), || lc(ranks.as_ref(), &out[a].1, &out[b].1)));
    Ok(ord.into_iter().map(|i| out[i].2.clone()).collect())
}

/// `wishSanctionPeople(spaceId, now)`.
fn people(r: &mut Run, space: Option<&Jv>, now: f64) -> S<Vec<Jv>> {
    let mut ids: Vec<Jv> = Vec::new();
    for kind in ["decision", "lock"] {
        for x in wishes::records(r, Some(&s(kind)), space)? {
            let p = dot(Some(&x), "personId")?.unwrap_or(Jv::Null);
            if !ids.iter().any(|i| i.strict_eq(&p)) {
                ids.push(p);
            }
        }
    }
    let mut out: Vec<(bool, f64, Jv)> = Vec::new();
    for person in ids {
        let (sum, entries) = person_points(r, space, Some(&person), now)?;
        let lock = wishes::active_lock(r, space, Some(&person), now)?;
        if matches!(sum, Jv::Num(n) if n == 0.0) && !lock.truthy() {
            continue;
        }
        let until = if lock.truthy() { opt(Some(&lock), "until")?.unwrap_or(Jv::Null) } else { Jv::Null };
        let mut o = Lit::new();
        o.set("personId", Some(person)).set("points", Some(sum.clone())).set("entries", Some(Jv::Arr(entries))).set("lockedUntil", Some(until.clone()));
        out.push((until.truthy(), number(Some(&sum)), o.done()));
    }
    let ord = order(out.len(), &mut |a, b| or(f64::from(u8::from(out[b].0)) - f64::from(u8::from(out[a].0)), || out[b].1 - out[a].1));
    Ok(ord.into_iter().map(|i| out[i].2.clone()).collect())
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "buildWishViews" => {
            let (sid, me) = (a("spaceId")?, a("meId")?);
            Jv::Arr(views(r, sid.as_ref(), me.as_ref())?)
        }
        "wishVoteTotal" => total(a("c")?.as_ref())?,
        "disputedScore" => Jv::Num(disputed(a("c")?.as_ref())?),
        "sortWishes" => {
            let (l, how) = (a("list")?, a("sort")?);
            positions(sort(r, &list(l.as_ref())?, how.as_ref())?)
        }
        "isActiveWish" => Jv::Bool(!is(dot(a("v")?.as_ref(), "status")?.as_ref(), "abgelehnt")),
        "filterWishes" => {
            let (l, show) = (a("list")?, a("showRejected")?);
            let items = list(l.as_ref())?;
            let mut keep = Vec::new();
            for (i, v) in items.iter().enumerate() {
                if truthy(show.as_ref()) || !is(dot(Some(v), "status")?.as_ref(), "abgelehnt") {
                    keep.push(i);
                }
            }
            positions(keep)
        }
        "wishPage" => {
            // `list.slice(0, Math.max(1, Math.floor(pages)) * WISH_PAGE_SIZE)`: how many stay.
            let (len, pages) = (a("length")?, a("pages")?);
            let p = number(pages.as_ref()).floor();
            let end = if p.is_nan() { f64::NAN } else { p.max(1.0) * WISH_PAGE_SIZE };
            Jv::Num(slice_end(end, number(len.as_ref()) as usize) as f64)
        }
        "similarWishes" => {
            let (l, typed, limit) = (a("list")?, a("typed")?, a("limit")?);
            positions(similar(r, &list(l.as_ref())?, typed.as_ref(), limit.as_ref())?)
        }
        "personWishPoints" => {
            let (sid, person, now) = (a("spaceId")?, a("personId")?, a("now")?);
            let now = now_of(r, now.as_ref());
            let (t, e) = person_points(r, sid.as_ref(), person.as_ref(), now)?;
            points_obj(t, e)
        }
        "previewWishDecision" => {
            let (sid, person, offence, now) = (a("spaceId")?, a("personId")?, a("offence")?, a("now")?);
            let now = now_of(r, now.as_ref());
            preview(r, sid.as_ref(), person.as_ref(), offence.as_ref(), now)?
        }
        "wishReportQueue" => Jv::Arr(queue(r, a("spaceId")?.as_ref())?),
        "wishSanctionPeople" => {
            let (sid, now) = (a("spaceId")?, a("now")?);
            let now = now_of(r, now.as_ref());
            Jv::Arr(people(r, sid.as_ref(), now)?)
        }
        "suggestedLockDays" => {
            let (sid, person, now) = (a("spaceId")?, a("personId")?, a("now")?);
            let now = now_of(r, now.as_ref());
            let (t, _) = person_points(r, sid.as_ref(), person.as_ref(), now)?;
            let rules = super::wishes_writes::rules_of(r, sid.as_ref())?;
            let d = number(super::wishes_rules::lock_days_for(Some(&t), Some(&rules))?.as_ref());
            Jv::Num(if d.is_nan() { f64::NAN } else { d.max(1.0) })
        }
        _ => return Err(Stop::Err(super::unknown("roles", op))),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slice_ends_as_javascript_cuts() {
        assert_eq!(slice_end(10.0, 25), 10);
        assert_eq!(slice_end(30.0, 25), 25);
        assert_eq!(slice_end(f64::NAN, 25), 0);
        assert_eq!(slice_end(-3.0, 25), 22);
        assert_eq!(slice_end(f64::INFINITY, 25), 25);
    }

    #[test]
    fn a_comparator_s_zero_or_nan_falls_through() {
        assert_eq!(or(0.0, || 2.0), 2.0);
        assert_eq!(or(f64::NAN, || 3.0), 3.0);
        assert_eq!(or(-1.0, || 3.0), -1.0);
        assert!(contains(&u16s("eine bank"), &u16s("bank")) && !contains(&u16s("bach"), &u16s("bank")));
    }
}
