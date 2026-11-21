//! „Momente aufbewahren" (1490bq, 11.8, Q209/Q210/Q217) and the record rules
//! of the moments database, moved from `moment-keep.ts`, `moment-archive.ts`
//! and `moment-media.ts` (4000a):
//!
//! * the rule `aregoland_moments_keep_rule` of this device — read clean
//!   (unknown values fall back to „Alles behalten", 2 GB, „Älter als 1
//!   Jahr"), written with „Wie oben" left out, whether it ever acts;
//! * which originals are due under it (age, free space with the oldest first,
//!   „Beides", a group's own choice);
//! * the announced round as the database's flag holds it: when a stored flag
//!   is a round, what „Alle Momente" says of it, a year kept with „Behalten";
//! * the cold archive's stamp (a moment from the wire may bring an unusable
//!   `updatedAt` — the cold copy gets one that stands and reads), which
//!   backup item restores a cold moment (the item's name is the truth), which
//!   kind a restored medium is and whether a medium may go up at all (never
//!   an original the cleanup moved to the own cloud).
//!
//! What stays on the web, with its reason: the bytes, the cold archive and the
//! flags themselves — they lie in IndexedDB (`aregoland-moment-media`), which
//! takes them while the key store is full (11.37, 1445b); the core has no door
//! there. Also the own cloud's proofs, the free space estimate, the local
//! calendar day of the round and the year of a moment (the device's zone),
//! and running the round.

use serde_json::{json, Value};

use super::ask::{Ask, Run};
use crate::cards::cooking::jsx;
use crate::doors::keys;
use crate::js::{js_number, JsObject};
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::text;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

const MODES: [&str; 4] = ["all", "space", "age", "both"];
const AGES: [&str; 4] = ["3m", "1y", "2y", "5y"];
const FREE_GB: [f64; 4] = [1.0, 2.0, 5.0, 10.0];
const GROUP_CHOICES: [&str; 4] = ["same", "never", "3m", "1y"];
const DAY_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
const GB: f64 = 1024.0 * 1024.0 * 1024.0;
/// Backup items of the cold archive carry this before the moment's id.
const ARCHIVE_ITEM_PREFIX: &str = "ma-";

#[derive(Debug, Clone)]
pub enum KeepQuery {
    /// `loadMomentKeepRule()` (JSON text).
    Rule,
    /// `momentKeepRuleActs(rule)`.
    Acts { rule: Option<String> },
    /// `dueMomentMedia(candidates, rule, now, freeBytes)` (JSON text) —
    /// `now` and `free` as `String(n)`, `free` `None` for `null`.
    Due { candidates: Option<String>, rule: Option<String>, now: String, free: Option<String>, answers: Option<Value> },
    /// `readRound()` over the stored flag (JSON text; `null` = no round).
    Round { flag: Option<String> },
    /// `noticeOf(round)` (JSON text; `null` = nothing to say).
    Notice { round: Option<String> },
    /// `keepMomentKeepYear(year)`'s next round, and whether it still says
    /// anything (`{next, ends}`).
    KeepYear { round: Option<String>, year: Option<String> },
    /// `stamped(moment)` of the cold archive: the `updatedAt` to set, or
    /// `null` when the moment's own one stands.
    ArchiveStamp { updated_at: Option<String>, created_at: Option<String>, answers: Option<Value> },
    /// The archive's backup `write(item, blob)`: whether the parsed item is
    /// taken as the cold moment `item.id` names.
    ArchiveRestore { item_id: String, parsed: Option<String> },
    /// The media backup's `write`: the kind of a restored medium, by the head
    /// of its data URL.
    MediaKind { head: String },
    /// The media backup's `read`: whether a stored medium goes up
    /// (`media` = `{inCloud, hasData}` of the record, `None` = none here).
    MediaUpload { media: Option<String> },
}

#[derive(Debug, Clone)]
pub enum KeepAction {
    /// `saveMomentKeepRule(rule)`.
    SaveRule { rule: Option<String> },
}

impl KeepQuery {
    pub fn parse(v: Value) -> Result<KeepQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "moment keep question")?;
        let q = match q.as_str() {
            "rule" => KeepQuery::Rule,
            "acts" => KeepQuery::Acts { rule: m.opt_string("rule")? },
            "due" => KeepQuery::Due {
                candidates: m.opt_string("candidates")?,
                rule: m.opt_string("rule")?,
                now: m.string("now")?,
                free: m.opt_string("free")?,
                answers: m.value("answers"),
            },
            "round" => KeepQuery::Round { flag: m.opt_string("flag")? },
            "notice" => KeepQuery::Notice { round: m.opt_string("round")? },
            "keepYear" => KeepQuery::KeepYear { round: m.opt_string("round")?, year: m.opt_string("year")? },
            "archiveStamp" => KeepQuery::ArchiveStamp { updated_at: m.opt_string("updatedAt")?, created_at: m.opt_string("createdAt")?, answers: m.value("answers") },
            "archiveRestore" => KeepQuery::ArchiveRestore { item_id: m.string("itemId")?, parsed: m.opt_string("parsed")? },
            "mediaKind" => KeepQuery::MediaKind { head: m.string("head")? },
            "mediaUpload" => KeepQuery::MediaUpload { media: m.opt_string("media")? },
            other => return Err(format!("moment keep question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

impl KeepAction {
    pub fn parse(v: Value) -> Result<KeepAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "moment keep action")?;
        // The adapter's `circleAct` hands answers on; this part asks none.
        let _ = m.value("answers");
        let a = match op.as_str() {
            "saveRule" => KeepAction::SaveRule { rule: m.opt_string("rule")? },
            other => return Err(format!("moment keep action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

fn value(t: Option<String>) -> Result<Option<Jv>, CoreError> {
    jsx::parse_opt(t.as_deref())
}

/// `ToNumber(v)` of a parsed value.
fn number(v: Option<&Jv>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Jv::Null) => 0.0,
        Some(Jv::Bool(b)) => *b as u8 as f64,
        Some(Jv::Num(n)) => *n,
        Some(Jv::Str(s)) => js_number(&Value::String(String::from_utf16_lossy(s))),
        Some(o) => js_number(&Value::String(String::from_utf16_lossy(&jsx::to_js_string(Some(o))))),
    }
}

fn str_is(v: Option<&Jv>, list: &[&str]) -> bool {
    v.is_some_and(|v| list.iter().any(|x| v.is_str(x)))
}

/// `Object.entries(v)` — `undefined` and `null` throw.
fn entries(v: Option<&Jv>) -> Result<JsObject<Jv>, CoreError> {
    match v {
        None | Some(Jv::Null) => Err(jsx::type_err()),
        Some(v) => Ok(v.spread()),
    }
}

// ── The rule ─────────────────────────────────────────────────────────────────

fn default_rule() -> Jv {
    let mut o = JsObject::new();
    o.set("mode", Jv::s("all"));
    o.set("freeGb", Jv::Num(2.0));
    o.set("age", Jv::s("1y"));
    o.set("groups", Jv::Obj(JsObject::new()));
    Jv::Obj(o)
}

/// `loadMomentKeepRule()`.
fn load_rule(cx: &Context) -> Jv {
    let raw = match Jv::parse(&jsx::read(cx, &keys::AREGOLAND_MOMENTS_KEEP_RULE).unwrap_or_else(|| "null".into())) {
        Some(r @ (Jv::Obj(_) | Jv::Arr(_))) => r,
        _ => return default_rule(),
    };
    let f = |k: &str| jsx::get(Some(&raw), k);
    let mode = MODES.iter().find(|m| f("mode").is_some_and(|v| v.is_str(m))).copied().unwrap_or("all");
    let free = FREE_GB.iter().find(|g| matches!(f("freeGb"), Some(Jv::Num(n)) if n == *g)).copied().unwrap_or(2.0);
    let age = if str_is(f("age"), &AGES) { f("age").cloned().unwrap_or(Jv::Null) } else { Jv::s("1y") };
    let mut groups = JsObject::new();
    let src = match f("groups") {
        None | Some(Jv::Null) => JsObject::new(),
        Some(v) => v.spread(),
    };
    for (id, v) in src.iter() {
        if !v.is_str("same") && str_is(Some(v), &GROUP_CHOICES) {
            groups.set(id, v.clone());
        }
    }
    let mut o = JsObject::new();
    o.set("mode", Jv::s(mode));
    o.set("freeGb", Jv::Num(free));
    o.set("age", age);
    o.set("groups", Jv::Obj(groups));
    Jv::Obj(o)
}

/// `saveMomentKeepRule(rule)`: „Wie oben" left out, placed (the shelf counts).
fn save_rule(cx: &Context, rule: Option<Jv>) -> Result<bool, CoreError> {
    let mut groups = JsObject::new();
    for (id, v) in entries(jsx::prop(rule.as_ref(), "groups")?)?.iter() {
        if !v.is_str("same") {
            groups.set(id, v.clone());
        }
    }
    let mut o = rule.as_ref().map(Jv::spread).unwrap_or_default();
    o.set("groups", Jv::Obj(groups));
    Ok(jsx::place(cx, &keys::AREGOLAND_MOMENTS_KEEP_RULE, &Jv::Obj(o).text()))
}

/// `momentKeepRuleActs(rule)`.
fn acts(rule: Option<&Jv>) -> Result<bool, CoreError> {
    if !jsx::prop(rule, "mode")?.is_some_and(|m| m.is_str("all")) {
        return Ok(true);
    }
    Ok(entries(jsx::get(rule, "groups"))?.iter().any(|(_, v)| v.is_str("3m") || v.is_str("1y")))
}

/// `ageMs(age)`; `None` (`undefined`) for anything else.
fn age_ms(v: Option<&Jv>) -> Option<f64> {
    let days = match v.and_then(Jv::as_str).map(String::from_utf16_lossy).as_deref() {
        Some("3m") => 91.0,
        Some("1y") => 365.0,
        Some("2y") => 2.0 * 365.0,
        Some("5y") => 5.0 * 365.0,
        _ => return None,
    };
    Some(days * DAY_MS)
}

/// `x > ageMs(age)`: never true against `undefined`.
fn older(x: f64, age: Option<f64>) -> bool {
    age.is_some_and(|a| x > a)
}

/// `Set.prototype.add` (SameValueZero).
fn add(set: &mut Vec<Jv>, v: Option<&Jv>) {
    let v = v.cloned().unwrap_or(Jv::Null);
    let same = |x: &Jv| match (x, &v) {
        (Jv::Num(a), Jv::Num(b)) => a == b || (a.is_nan() && b.is_nan()),
        _ => x.strict_eq(&v),
    };
    if !set.iter().any(same) {
        set.push(v);
    }
}

/// `dueMomentMedia(candidates, rule, now, freeBytes)`. `undefined` in the
/// set stands as `null` (`JSON.stringify` of the array).
fn due(ask: &mut Ask, candidates: Option<&Jv>, rule: Option<&Jv>, now: f64, free: Option<f64>) -> Run<Vec<Jv>> {
    let mut due: Vec<Jv> = Vec::new();
    let mut for_space: Vec<Jv> = Vec::new();
    let list = match candidates {
        Some(v) => v.iterate().map_err(|_| jsx::type_err())?,
        None => return Err(jsx::type_err().into()),
    };
    for c in &list {
        let created = jsx::prop(Some(c), "createdAt")?;
        let created = ask.date_parse(&jsx::to_js_string(created)).unwrap_or(f64::NAN);
        if created.is_nan() {
            continue;
        }
        let group = jsx::get(Some(c), "groupId");
        let own = if jsx::truthy(group) {
            let groups = jsx::prop(rule, "groups")?;
            jsx::prop(groups, &String::from_utf16_lossy(&jsx::to_js_string(group)))?.cloned()
        } else {
            None
        };
        if own.as_ref().is_some_and(|o| o.is_str("never")) {
            continue;
        }
        if own.as_ref().is_some_and(|o| o.is_str("3m") || o.is_str("1y")) {
            if older(now - created, age_ms(own.as_ref())) {
                add(&mut due, jsx::get(Some(c), "mediaId"));
            }
            continue;
        }
        let mode = jsx::prop(rule, "mode")?;
        if str_is(mode, &["age", "both"]) && older(now - created, age_ms(jsx::get(rule, "age"))) {
            add(&mut due, jsx::get(Some(c), "mediaId"));
        }
        if str_is(mode, &["space", "both"]) {
            for_space.push(c.clone());
        }
    }
    if let (false, Some(free)) = (for_space.is_empty(), free) {
        let mut gap = number(jsx::get(rule, "freeGb")) * GB - free;
        // `[...forSpace].sort((a, b) => a.createdAt.localeCompare(b.createdAt))`
        let mut failed = false;
        jsx::v8_sort(&mut for_space, &mut |a, b| match (jsx::get(Some(a), "createdAt"), jsx::get(Some(b), "createdAt")) {
            (Some(Jv::Str(x)), y) => text::collate(x, &jsx::to_js_string(y)) == std::cmp::Ordering::Less,
            _ => {
                failed = true;
                false
            }
        });
        if failed {
            return Err(jsx::type_err().into());
        }
        for c in &for_space {
            if gap <= 0.0 {
                break;
            }
            add(&mut due, jsx::get(Some(c), "mediaId"));
            // `Math.max(c.bytes, 1)`
            let b = number(jsx::get(Some(c), "bytes"));
            gap -= if b.is_nan() { f64::NAN } else { b.max(1.0) };
        }
    }
    Ok(due)
}

// ── The announced round (a flag in the moments database) ────────────────────

/// `readRound()`: a round only with a day and a list of items; `kept`
/// becomes a list.
fn round(flag: Option<&Jv>) -> Option<Jv> {
    let r = flag.filter(|r| r.truthy())?;
    if !matches!(jsx::get(Some(r), "day"), Some(Jv::Str(_))) || !matches!(jsx::get(Some(r), "items"), Some(Jv::Arr(_))) {
        return None;
    }
    let mut o = r.spread();
    if !matches!(jsx::get(Some(r), "kept"), Some(Jv::Arr(_))) {
        o.set("kept", Jv::Arr(Vec::new()));
    }
    Some(Jv::Obj(o))
}

/// `round.kept.includes(v)` (SameValueZero).
fn includes(list: Option<&Jv>, v: Option<&Jv>) -> Result<bool, CoreError> {
    let items = match list {
        Some(Jv::Arr(a)) => a,
        None | Some(Jv::Null) => return Err(jsx::type_err()),
        // `includes` of a string looks for the text.
        Some(Jv::Str(s)) => {
            let needle = jsx::to_js_string(v);
            return Ok(needle.is_empty() || s.windows(needle.len()).any(|w| w == needle.as_slice()));
        }
        Some(_) => return Err(jsx::type_err()),
    };
    Ok(items.iter().any(|x| match (x, v) {
        (Jv::Num(a), Some(Jv::Num(b))) => a == b || (a.is_nan() && b.is_nan()),
        (x, Some(v)) => x.strict_eq(v),
        (_, None) => false,
    }))
}

/// `noticeOf(round)`: the day and the years with their count, newest first.
fn notice(round: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    let items = jsx::prop(round, "items")?;
    let items = match items {
        Some(v) => v.iterate().map_err(|_| jsx::type_err())?,
        None => return Err(jsx::type_err()),
    };
    let mut counts: Vec<(Jv, f64)> = Vec::new();
    for it in &items {
        let year = jsx::prop(Some(it), "year")?;
        if includes(jsx::get(round, "kept"), year)? {
            continue;
        }
        let year = year.cloned().unwrap_or(Jv::Null);
        match counts.iter_mut().find(|(y, _)| match (y, &year) {
            (Jv::Num(a), Jv::Num(b)) => a == b || (a.is_nan() && b.is_nan()),
            (y, v) => y.strict_eq(v),
        }) {
            Some((_, n)) => *n += 1.0,
            None => counts.push((year, 1.0)),
        }
    }
    if counts.is_empty() {
        return Ok(None);
    }
    // `.sort((a, b) => b[0] - a[0])`
    let mut pairs: Vec<Jv> = counts.into_iter().map(|(y, n)| Jv::Arr(vec![y, Jv::Num(n)])).collect();
    let first = |p: &Jv| match p {
        Jv::Arr(a) => number(a.first()),
        _ => f64::NAN,
    };
    jsx::v8_sort(&mut pairs, &mut |a, b| first(b) - first(a) < 0.0);
    let years = pairs
        .into_iter()
        .map(|p| {
            let Jv::Arr(a) = p else { unreachable!() };
            let mut o = JsObject::new();
            o.set("year", a[0].clone());
            o.set("count", a[1].clone());
            Jv::Obj(o)
        })
        .collect();
    let mut o = JsObject::new();
    if let Some(day) = jsx::get(round, "day") {
        o.set("day", day.clone());
    }
    o.set("years", Jv::Arr(years));
    Ok(Some(Jv::Obj(o)))
}

/// `{ ...round, kept: [...new Set([...round.kept, year])] }`.
fn keep_year(round: Option<&Jv>, year: Option<&Jv>) -> Result<Jv, CoreError> {
    let mut kept: Vec<Jv> = Vec::new();
    for k in jsx::prop(round, "kept")?.ok_or_else(jsx::type_err)?.iterate().map_err(|_| jsx::type_err())? {
        add(&mut kept, Some(&k));
    }
    add(&mut kept, year);
    let mut o = round.map(Jv::spread).unwrap_or_default();
    o.set("kept", Jv::Arr(kept));
    Ok(Jv::Obj(o))
}

// ── The cold archive and the media records ──────────────────────────────────

/// `usableStamp(v)`: a non-empty string `Date.parse` reads.
fn usable(ask: &mut Ask, v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if !s.is_empty() && ask.date_parse(s).is_some_and(|ms| !ms.is_nan()))
}

/// The `updatedAt` `stamped(moment)` sets, `None` when the moment's own stands.
fn archive_stamp(cx: &Context, ask: &mut Ask, updated: Option<&Jv>, created: Option<&Jv>) -> Option<Jv> {
    if usable(ask, updated) {
        return None;
    }
    Some(if usable(ask, created) { created.cloned().unwrap_or(Jv::Null) } else { Jv::s(&crate::transport::sync::json::iso(cx.clock.now())) })
}

/// The archive's backup `write`: the id comes from the item's name (the path
/// is the truth, a packet cannot file itself under another id).
fn archive_restore(item_id: &str, parsed: Option<&Jv>) -> bool {
    let units = u16s(item_id);
    let id = &units[units.len().min(ARCHIVE_ITEM_PREFIX.len())..];
    if id.is_empty() || !parsed.is_some_and(|p| p.truthy() && matches!(p, Jv::Obj(_) | Jv::Arr(_))) {
        return false;
    }
    matches!(jsx::get(parsed, "id"), Some(Jv::Str(s)) if s.as_slice() == id)
}

pub fn query(cx: &Context, q: KeepQuery) -> Result<Value, CoreError> {
    Ok(match q {
        KeepQuery::Rule => Value::String(load_rule(cx).text()),
        KeepQuery::Acts { rule } => Value::Bool(acts(value(rule)?.as_ref())?),
        KeepQuery::Due { candidates, rule, now, free, answers } => {
            let (candidates, rule) = (value(candidates)?, value(rule)?);
            let now = js_number(&Value::String(now));
            let free = free.map(|f| js_number(&Value::String(f)));
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = due(&mut ask, candidates.as_ref(), rule.as_ref(), now, free).map(|d| Value::String(Jv::Arr(d).text()));
            return ask.finish(r);
        }
        KeepQuery::Round { flag } => round(value(flag)?.as_ref()).map_or(Value::Null, |r| Value::String(r.text())),
        KeepQuery::Notice { round } => notice(value(round)?.as_ref())?.map_or(Value::Null, |n| Value::String(n.text())),
        KeepQuery::KeepYear { round, year } => {
            let next = keep_year(value(round)?.as_ref(), value(year)?.as_ref())?;
            let ends = notice(Some(&next))?.is_none();
            json!({ "next": next.text(), "ends": ends })
        }
        KeepQuery::ArchiveStamp { updated_at, created_at, answers } => {
            let (u, c) = (value(updated_at)?, value(created_at)?);
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = archive_stamp(cx, &mut ask, u.as_ref(), c.as_ref());
            return ask.finish(Ok(r.map_or(Value::Null, |s| Value::String(s.text()))));
        }
        KeepQuery::ArchiveRestore { item_id, parsed } => Value::Bool(archive_restore(&item_id, value(parsed)?.as_ref())),
        // `data:video` → video, `data:audio` → audio (5195), else photo.
        KeepQuery::MediaKind { head } => Value::String(
            if head.starts_with("data:video") {
                "video"
            } else if head.starts_with("data:audio") {
                "audio"
            } else {
                "photo"
            }
            .into(),
        ),
        // `!media || media.inCloud` → nothing; an empty data URL neither.
        KeepQuery::MediaUpload { media } => {
            let m = value(media)?;
            Value::Bool(m.as_ref().is_some_and(Jv::truthy) && !jsx::truthy(jsx::get(m.as_ref(), "inCloud")) && jsx::truthy(jsx::get(m.as_ref(), "hasData")))
        }
    })
}

pub fn act(cx: &Context, a: KeepAction) -> Result<Value, CoreError> {
    match a {
        KeepAction::SaveRule { rule } => Ok(Value::Bool(save_rule(cx, value(rule)?)?)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restore_takes_the_name() {
        let m = Jv::parse(r#"{"id":"m1"}"#).unwrap();
        assert!(archive_restore("ma-m1", Some(&m)));
        assert!(!archive_restore("ma-m2", Some(&m)));
        assert!(!archive_restore("ma-", Some(&m)));
        assert!(archive_restore("xx-m1", Some(&m)));
        assert!(!archive_restore("ma-m1", Some(&Jv::s("m1"))));
    }
}
