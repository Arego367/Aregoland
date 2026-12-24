//! A house's school day (Spaces 6.40, 218c/219b/3404), moved into the core
//! from `src/app/lib/school-schedule.ts` (4459c): the children's care
//! configurations `aregoland_child_schedule_configs` (OGS, Hort, bus times
//! per child and house), the holidays and closing days
//! `aregoland_school_holidays`, their writers, the house sync's replacement
//! of ONE house's records, which care blocks count (`getScheduleSummary`)
//! and a child's day plan (`buildDayPlan`: lessons, the breaks between them,
//! the care blocks, sorted by time; nothing on a holiday).
//!
//! This part lives in the START module beside `timetable` (card 0.134.5):
//! `spaces-domain.ts` reads a house's configs and holidays synchronously
//! for the house's full sync (`buildSyncPayload`). The adapter calls it
//! through `circle-core.ts` (part `school`).
//!
//! Both records are read the way the web read them: `JSON.parse` of what
//! the store holds or refused (6912), `[]` where the parse throws or no text stands; any
//! other value comes back as it is, and the list methods on it throw a
//! `TypeError` (refused with `js::TYPE_ERROR`), as a `null` entry whose
//! member is read does.
//!
//! What stays on the web (`school-schedule.ts`): the ids
//! (`crypto.randomUUID`), the weekday of a date (`new Date(date +
//! "T00:00:00").getDay()` on the device's calendar; the weekend has no
//! lessons and reads none), the caller's `keepLocal` rule of the house sync
//! (asked first for the places it judges, `configsKeep`, then handed in as
//! answers), and `localeCompare` beyond printable ASCII (asked through the
//! circle's `collate`).

use std::collections::{HashMap, HashSet};

use serde_json::Value;

use super::ask::{Ask, Halt, Run};
use super::timetable;
use crate::cards::cooking::jsx;
use crate::cards::people::js::{self, Lit};
use crate::doors::keys;
use crate::js::js_number;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::text;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum SchoolQuery {
    /// `loadScheduleConfigs()`.
    LoadConfigs,
    /// `getConfigByChild(childId, spaceId)`.
    ConfigByChild { child: Option<String>, space: Option<String> },
    /// `getConfigsBySpace(spaceId)`.
    ConfigsBySpace { space: Option<String> },
    /// The places in the loaded configs that `replaceConfigsForSpace`
    /// hands to its `keepLocal` rule, after every check the web ran before.
    ConfigsKeep { space: Option<String>, remote: Option<String> },
    /// `loadHolidays()`.
    LoadHolidays,
    /// `getHolidaysBySpace(spaceId)`.
    HolidaysBySpace { space: Option<String> },
    /// `getHolidayForDate(spaceId, date)`.
    HolidayForDate { space: Option<String>, date: Option<String> },
    /// `getScheduleSummary(config)`.
    Summary { config: Option<String> },
    /// `buildDayPlan(childId, date, spaceId)` — `weekday` 1..5 as the
    /// device's calendar reads the date, absent on the weekend; `never` for
    /// a date the calendar cannot read (`NaN`: the lessons are read, none
    /// matches).
    DayPlan { child: Option<String>, date: Option<String>, space: Option<String>, weekday: Option<String>, never: bool, answers: Option<Value> },
}

#[derive(Debug, Clone)]
pub enum SchoolAction {
    /// `saveScheduleConfigs(configs)` — the text as written.
    SaveConfigs { text: String },
    /// `addScheduleConfig(config)` with its `Object.keys` and the drawn id.
    AddConfig { entry: String, keys: Option<Vec<String>>, id: String },
    /// `updateScheduleConfig(id, patch)`.
    UpdateConfig { id: Option<String>, patch: String, keys: Option<Vec<String>> },
    /// `replaceConfigsForSpace(spaceId, remote, keepLocal)` — `keep` = the
    /// rule's answers for the places of `configsKeep`, absent without a rule.
    ReplaceConfigs { space: Option<String>, remote: Option<String>, keep: Option<Vec<bool>> },
    /// `saveHolidays(holidays)`.
    SaveHolidays { text: String },
    /// `addHoliday(holiday)`.
    AddHoliday { entry: String, keys: Option<Vec<String>>, id: String },
    /// `updateHoliday(id, patch)`.
    UpdateHoliday { id: Option<String>, patch: String, keys: Option<Vec<String>> },
    /// `deleteHoliday(id)`.
    DeleteHoliday { id: Option<String> },
    /// `replaceHolidaysForSpace(spaceId, remote)`.
    ReplaceHolidays { space: Option<String>, remote: Option<String> },
}

fn opt_strings(m: &mut Members, k: &str) -> Result<Option<Vec<String>>, String> {
    match m.opt_list(k)? {
        None => Ok(None),
        Some(l) => Ok(Some(l.into_iter().map(|x| x.as_str().map(str::to_string).ok_or_else(|| format!("school: `{k}` holds a non-string"))).collect::<Result<_, _>>()?)),
    }
}

impl SchoolQuery {
    pub fn parse(v: Value) -> Result<Self, String> {
        let (q, mut m) = Members::tagged(v, "q", "school query")?;
        let out = match q.as_str() {
            "loadConfigs" => SchoolQuery::LoadConfigs,
            "configByChild" => SchoolQuery::ConfigByChild { child: m.opt_string("childId")?, space: m.opt_string("spaceId")? },
            "configsBySpace" => SchoolQuery::ConfigsBySpace { space: m.opt_string("spaceId")? },
            "configsKeep" => SchoolQuery::ConfigsKeep { space: m.opt_string("spaceId")?, remote: m.opt_string("remote")? },
            "loadHolidays" => SchoolQuery::LoadHolidays,
            "holidaysBySpace" => SchoolQuery::HolidaysBySpace { space: m.opt_string("spaceId")? },
            "holidayForDate" => SchoolQuery::HolidayForDate { space: m.opt_string("spaceId")?, date: m.opt_string("date")? },
            "summary" => SchoolQuery::Summary { config: m.opt_string("config")? },
            "dayPlan" => SchoolQuery::DayPlan {
                child: m.opt_string("childId")?,
                date: m.opt_string("date")?,
                space: m.opt_string("spaceId")?,
                weekday: m.opt_string("weekday")?,
                never: match m.value("never") {
                    None | Some(Value::Null) => false,
                    Some(Value::Bool(b)) => b,
                    Some(_) => return Err("school: `never` is no boolean".into()),
                },
                answers: m.value("answers"),
            },
            other => return Err(format!("school query: unknown q `{other}`")),
        };
        // `circleRead` hands no answers; a reader that takes none ignores them.
        let _ = m.value("answers");
        m.done()?;
        Ok(out)
    }
}

impl SchoolAction {
    pub fn parse(v: Value) -> Result<Self, String> {
        let (op, mut m) = Members::tagged(v, "op", "school action")?;
        // `circleAct` hands its (here always empty) answers along.
        let _ = m.value("answers");
        let a = match op.as_str() {
            "saveConfigs" => SchoolAction::SaveConfigs { text: m.string("text")? },
            "addConfig" => SchoolAction::AddConfig { entry: m.string("entry")?, keys: opt_strings(&mut m, "keys")?, id: m.string("id")? },
            "updateConfig" => SchoolAction::UpdateConfig { id: m.opt_string("id")?, patch: m.string("patch")?, keys: opt_strings(&mut m, "keys")? },
            "replaceConfigs" => SchoolAction::ReplaceConfigs {
                space: m.opt_string("spaceId")?,
                remote: m.opt_string("remote")?,
                keep: match m.opt_list("keep")? {
                    None => None,
                    Some(l) => Some(l.into_iter().map(|x| x.as_bool().ok_or_else(|| "school: `keep` holds a non-boolean".to_string())).collect::<Result<_, _>>()?),
                },
            },
            "saveHolidays" => SchoolAction::SaveHolidays { text: m.string("text")? },
            "addHoliday" => SchoolAction::AddHoliday { entry: m.string("entry")?, keys: opt_strings(&mut m, "keys")?, id: m.string("id")? },
            "updateHoliday" => SchoolAction::UpdateHoliday { id: m.opt_string("id")?, patch: m.string("patch")?, keys: opt_strings(&mut m, "keys")? },
            "deleteHoliday" => SchoolAction::DeleteHoliday { id: m.opt_string("id")? },
            "replaceHolidays" => SchoolAction::ReplaceHolidays { space: m.opt_string("spaceId")?, remote: m.opt_string("remote")? },
            other => return Err(format!("school action: unknown op `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

/// A value the web handed in as JSON text (`None` = `undefined`).
fn arg(text: &Option<String>) -> Result<Option<Jv>, CoreError> {
    text.as_deref().map(js::parse).transpose()
}

/// The two records of this part.
#[derive(Clone, Copy)]
enum Rec {
    Configs,
    Holidays,
}

impl Rec {
    fn key(self) -> crate::doors::LocalKey {
        match self {
            Rec::Configs => keys::AREGOLAND_CHILD_SCHEDULE_CONFIGS,
            Rec::Holidays => keys::AREGOLAND_SCHOOL_HOLIDAYS,
        }
    }
}

/// `JSON.parse(readLocal(KEY) ?? "[]")`, `[]` where it throws.
fn load(cx: &Context, r: Rec) -> Jv {
    let raw = js::read(cx, &r.key()).unwrap_or_else(|| "[]".into());
    js::parse_stored(&raw).unwrap_or(Jv::Arr(Vec::new()))
}

/// The loaded value as the array a list method needs: anything else throws.
fn list(v: Jv) -> Result<Vec<Jv>, CoreError> {
    match v {
        Jv::Arr(a) => Ok(a),
        _ => Err(js::type_err()),
    }
}

/// `writeLocal(KEY, JSON.stringify(all))`.
fn save(cx: &Context, r: Rec, all: &[Jv]) {
    js::write(cx, &r.key(), &Jv::Arr(all.to_vec()).text());
}

/// `e.<k> === v` (a `null` entry throws).
fn member_is(e: &Jv, k: &str, v: Option<&Jv>) -> Result<bool, CoreError> {
    Ok(js::same(js::prop(Some(e), k)?, v))
}

/// `all.filter((e) => e.spaceId === spaceId)` (`keep`) or `!==`.
fn of_space(all: &[Jv], space: Option<&Jv>, keep: bool) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for e in all {
        if member_is(e, "spaceId", space)? == keep {
            out.push(e.clone());
        }
    }
    Ok(out)
}

/// `{...entry, id, updatedAt?}` pushed and saved (the list read first, its
/// `push` after the record is built).
fn add(cx: &Context, r: Rec, entry: &str, keys: Option<&[String]>, id: &str) -> Result<Jv, CoreError> {
    let mut all = load(cx, r);
    let mut record: Lit = js::lit_of(entry, keys)?;
    record.set("id", Some(Jv::s(id)));
    if let Rec::Configs = r {
        record.set("updatedAt", Some(Jv::s(&crate::js::iso(cx.clock.now()))));
    }
    let made = js::lit_jv(&record);
    let Jv::Arr(items) = &mut all else { return Err(js::type_err()) };
    items.push(made.clone());
    save(cx, r, items);
    Ok(made)
}

/// `{...all[idx], ...patch, updatedAt?}` at the first entry with that id;
/// nothing written when none has it.
fn update(cx: &Context, r: Rec, id: Option<&Jv>, patch: &str, keys: Option<&[String]>) -> Result<bool, CoreError> {
    let mut all = list(load(cx, r))?;
    let mut idx = None;
    for (i, e) in all.iter().enumerate() {
        if member_is(e, "id", id)? {
            idx = Some(i);
            break;
        }
    }
    let Some(i) = idx else { return Ok(false) };
    let mut next = js::lit_from(&all[i], None);
    let patch = js::lit_of(patch, keys)?;
    js::lit_spread(&mut next, &patch);
    if let Rec::Configs = r {
        next.set("updatedAt", Some(Jv::s(&crate::js::iso(cx.clock.now()))));
    }
    all[i] = js::lit_jv(&next);
    save(cx, r, &all);
    Ok(true)
}

/// A `Map`/`Set` key as SameValueZero sees it; `None` for an object or
/// array (two of them are never the same here: they come from two lists).
#[derive(Debug, PartialEq, Eq, Hash)]
enum MapKey {
    Undefined,
    Null,
    Bool(bool),
    Num(u64),
    Str(Vec<u16>),
}

fn map_key(v: Option<&Jv>) -> Option<MapKey> {
    Some(match v {
        None => MapKey::Undefined,
        Some(Jv::Null) => MapKey::Null,
        Some(Jv::Bool(b)) => MapKey::Bool(*b),
        Some(Jv::Num(n)) => MapKey::Num(if *n == 0.0 { 0.0f64.to_bits() } else { n.to_bits() }),
        Some(Jv::Str(s)) => MapKey::Str(s.clone()),
        Some(Jv::Arr(_)) | Some(Jv::Obj(_)) => return None,
    })
}

// ── JavaScript's relational comparison ─────────────────────────────────────

enum Prim {
    Num(f64),
    Str(U16),
}

/// ToPrimitive for `<`: objects and arrays by their `String(…)`.
fn prim(v: Option<&Jv>) -> Prim {
    match v {
        None => Prim::Num(f64::NAN),
        Some(Jv::Null) => Prim::Num(0.0),
        Some(Jv::Bool(b)) => Prim::Num(*b as u8 as f64),
        Some(Jv::Num(n)) => Prim::Num(*n),
        Some(Jv::Str(s)) => Prim::Str(s.clone()),
        Some(other) => Prim::Str(jsx::to_js_string(Some(other))),
    }
}

fn prim_num(p: &Prim) -> f64 {
    match p {
        Prim::Num(n) => *n,
        Prim::Str(s) => js_number(&Value::String(lossy(s))),
    }
}

/// IsLessThan(a, b): two strings by UTF-16 code units, else as numbers
/// (`None` = undefined, a NaN met).
fn less(a: Option<&Jv>, b: Option<&Jv>) -> Option<bool> {
    let (pa, pb) = (prim(a), prim(b));
    if let (Prim::Str(x), Prim::Str(y)) = (&pa, &pb) {
        return Some(x < y);
    }
    let (x, y) = (prim_num(&pa), prim_num(&pb));
    if x.is_nan() || y.is_nan() {
        None
    } else {
        Some(x < y)
    }
}

/// `a < b`.
fn lt(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    less(a, b) == Some(true)
}

/// `a <= b`.
fn le(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    less(b, a) == Some(false)
}

/// `a >= b`.
fn ge(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    less(a, b) == Some(false)
}

/// `v ?? fallback`.
fn or_else(v: Option<&Jv>, fallback: Jv) -> Jv {
    match v {
        None | Some(Jv::Null) => fallback,
        Some(x) => x.clone(),
    }
}

// ── the configs' house sync ────────────────────────────────────────────────

/// The first part of `replaceConfigsForSpace` — every check the web made
/// before its `keepLocal` rule ran: the loaded list, `others`, the
/// incoming configs of the house and their `Map` by id. Answered: the
/// places in the loaded list the rule judges (the house's configs, in
/// order), and what the second part needs.
struct ConfigsSync {
    all: Vec<Jv>,
    others: Vec<Jv>,
    incoming: Vec<Jv>,
    by_id: HashMap<MapKey, usize>,
    judged: Vec<usize>,
}

fn configs_sync(cx: &Context, space: Option<&Jv>, remote: Option<&Jv>) -> Result<ConfigsSync, CoreError> {
    let all = list(load(cx, Rec::Configs))?;
    let others = of_space(&all, space, false)?;
    let remote = match remote {
        Some(Jv::Arr(a)) => a,
        _ => return Err(js::type_err()),
    };
    let incoming = of_space(remote, space, true)?;
    // `new Map(incoming.map((c) => [c.id, c]))`: the last one with an id wins.
    let mut by_id = HashMap::new();
    for (k, c) in incoming.iter().enumerate() {
        if let Some(key) = map_key(js::prop(Some(c), "id")?) {
            by_id.insert(key, k);
        }
    }
    let mut judged = Vec::new();
    for (i, c) in all.iter().enumerate() {
        if member_is(c, "spaceId", space)? {
            judged.push(i);
        }
    }
    Ok(ConfigsSync { all, others, incoming, by_id, judged })
}

/// `replaceConfigsForSpace(spaceId, remote, keepLocal)` (218c/3404): the
/// house's configs are the incoming ones of that house, the other houses'
/// stay in front; with a rule, a config of the house the rule keeps stays
/// unless the sync brings the same id at least as new (`updatedAt`, text
/// order, a missing one as `""`), and it stands after the incoming ones
/// (which lose their copy of a kept id).
fn replace_configs(cx: &Context, space: Option<&Jv>, remote: Option<&Jv>, keep: Option<&[bool]>) -> Result<(), CoreError> {
    let s = configs_sync(cx, space, remote)?;
    let mut kept = Vec::new();
    if let Some(keep) = keep {
        if keep.len() != s.judged.len() {
            return Err(CoreError::Format(format!("school: {} keep answers for {} configs", keep.len(), s.judged.len())));
        }
        for (k, &i) in s.judged.iter().enumerate() {
            let c = &s.all[i];
            if !keep[k] {
                continue;
            }
            // `incomingIsNewer(c)`.
            let inc = map_key(js::prop(Some(c), "id")?).and_then(|key| s.by_id.get(&key)).map(|&j| &s.incoming[j]);
            let newer = match inc {
                Some(inc) if inc.truthy() => {
                    let a = or_else(js::prop(Some(inc), "updatedAt")?, Jv::s(""));
                    let b = or_else(js::prop(Some(c), "updatedAt")?, Jv::s(""));
                    ge(Some(&a), Some(&b))
                }
                _ => false,
            };
            if !newer {
                kept.push(c.clone());
            }
        }
    }
    let mut kept_ids: HashSet<MapKey> = HashSet::new();
    for c in &kept {
        if let Some(key) = map_key(js::prop(Some(c), "id")?) {
            kept_ids.insert(key);
        }
    }
    let mut out = s.others;
    for c in s.incoming {
        let id = map_key(js::prop(Some(&c), "id")?);
        if !id.is_some_and(|k| kept_ids.contains(&k)) {
            out.push(c);
        }
    }
    out.extend(kept);
    save(cx, Rec::Configs, &out);
    Ok(())
}

/// `replaceHolidaysForSpace(spaceId, remote)` (218c): the house's holidays
/// are the incoming ones of that house; the other houses' stay in front.
fn replace_holidays(cx: &Context, space: Option<&Jv>, remote: Option<&Jv>) -> Result<(), CoreError> {
    let all = list(load(cx, Rec::Holidays))?;
    let mut out = of_space(&all, space, false)?;
    let remote = match remote {
        Some(Jv::Arr(a)) => a,
        _ => return Err(js::type_err()),
    };
    out.extend(of_space(remote, space, true)?);
    save(cx, Rec::Holidays, &out);
    Ok(())
}

// ── readers ────────────────────────────────────────────────────────────────

/// `getConfigByChild(childId, spaceId)`: the first config of that child in
/// that house (`&&`: the house is read only for the child's).
fn config_by_child(cx: &Context, child: Option<&Jv>, space: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    for c in list(load(cx, Rec::Configs))? {
        if member_is(&c, "childId", child)? && member_is(&c, "spaceId", space)? {
            return Ok(Some(c));
        }
    }
    Ok(None)
}

/// `getHolidayForDate(spaceId, date)`: the first holiday of the house with
/// `startDate <= date && endDate >= date`.
fn holiday_for_date(cx: &Context, space: Option<&Jv>, date: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    for h in of_space(&list(load(cx, Rec::Holidays))?, space, true)? {
        if le(js::prop(Some(&h), "startDate")?, date) && ge(js::prop(Some(&h), "endDate")?, date) {
            return Ok(Some(h));
        }
    }
    Ok(None)
}

/// `getScheduleSummary(config)` (219b): OGS and Hort need both their start
/// and end, the bus counts with its arrival or its departure.
fn summary(config: Option<&Jv>) -> Result<(bool, bool, bool), CoreError> {
    let t = |k: &str| -> Result<bool, CoreError> { Ok(js::truthy(js::prop(config, k)?)) };
    let ogs = t("ogsStart")? && t("ogsEnd")?;
    let hort = t("hortStart")? && t("hortEnd")?;
    let bus = t("busArrival")? || t("busDeparture")?;
    Ok((ogs, hort, bus))
}

fn summary_jv(s: (bool, bool, bool)) -> Jv {
    let mut o = Lit::new();
    o.set("ogs", Some(Jv::Bool(s.0)));
    o.set("hort", Some(Jv::Bool(s.1)));
    o.set("bus", Some(Jv::Bool(s.2)));
    js::lit_jv(&o)
}

// ── the day plan ───────────────────────────────────────────────────────────

/// `String(v)` the way a template literal writes it.
fn str_of(v: Option<&Jv>) -> U16 {
    jsx::to_js_string(v)
}

/// `list.sort((a, b) => a[k].localeCompare(b[k]))` as V8 sorts: `a[k]`
/// that is no string throws (it has no `localeCompare`), `b[k]` counts as
/// `String(b[k])`; the order of texts beyond printable ASCII is the web's.
fn sort_by_text(ask: &mut Ask, items: &mut [Jv], k: &str) -> Run<()> {
    let mut texts = Vec::new();
    for x in items.iter() {
        texts.push(str_of(js::prop(Some(x), k)?));
    }
    let ranks = ask.collation(&texts);
    let mut failed = false;
    jsx::v8_sort(items, &mut |a, b| {
        if failed {
            return false;
        }
        let ka = match js::prop(Some(a), k) {
            Ok(Some(Jv::Str(s))) => s.clone(),
            _ => {
                failed = true;
                return false;
            }
        };
        let kb = match js::prop(Some(b), k) {
            Ok(v) => str_of(v),
            Err(_) => {
                failed = true;
                return false;
            }
        };
        match &ranks {
            Some(r) => match (r.get(&ka), r.get(&kb)) {
                (Some(x), Some(y)) => x < y,
                _ => text::collate(&ka, &kb) == std::cmp::Ordering::Less,
            },
            None => text::collate(&ka, &kb) == std::cmp::Ordering::Less,
        }
    });
    if failed {
        return Err(Halt::Err(js::type_err()));
    }
    Ok(())
}

fn entry(time: Option<Jv>, end: Option<Jv>, kind: &str, label: Option<Jv>) -> Lit {
    let mut o = Lit::new();
    o.set("time", time);
    o.set("endTime", end);
    o.set("type", Some(Jv::s(kind)));
    o.set("label", label);
    o
}

/// `buildDayPlan(childId, date, spaceId)` (6.40, 219b): nothing on a
/// holiday of the house; else the lessons of the weekday sorted by their
/// start (detail: teacher and room, or the substitute and the room for a
/// substitution), a „Pause" in every gap between two lessons, the bus
/// arrival, OGS and Hort (both ends set) and the bus departure of the
/// child's config, all sorted by time.
fn day_plan(cx: &Context, ask: &mut Ask, child: Option<&Jv>, date: Option<&Jv>, space: Option<&Jv>, weekday: Option<&Jv>, never: bool) -> Run<Jv> {
    if holiday_for_date(cx, space, date)?.is_some_and(|h| h.truthy()) {
        return Ok(Jv::Arr(Vec::new()));
    }
    let mut lessons = match (weekday, never) {
        (_, true) => timetable::by_weekday(cx, space, None, true)?,
        (Some(w), false) => timetable::by_weekday(cx, space, Some(w), false)?,
        (None, false) => Vec::new(),
    };
    sort_by_text(ask, &mut lessons, "startTime")?;
    let mut entries: Vec<Jv> = Vec::new();
    for l in &lessons {
        let p = |k: &str| js::prop(Some(l), k).map(|v| v.cloned());
        let status = p("status")?;
        let detail = if js::is_text(status.as_ref(), "substitution") {
            let teacher = or_else(p("substituteTeacherName")?.as_ref(), Jv::s("?"));
            let room = match p("substituteRoom")? {
                None | Some(Jv::Null) => p("room")?,
                some => some,
            };
            let mut s = u16s("Vertretung: ");
            s.extend(str_of(Some(&teacher)));
            s.extend(u16s(" ("));
            s.extend(str_of(room.as_ref()));
            s.extend(u16s(")"));
            s
        } else {
            let mut s = str_of(p("teacherName")?.as_ref());
            s.extend(u16s(" — "));
            s.extend(str_of(p("room")?.as_ref()));
            s
        };
        let mut e = entry(p("startTime")?, p("endTime")?, "lesson", p("subject")?);
        e.set("detail", Some(Jv::Str(detail)));
        e.set("status", status);
        entries.push(js::lit_jv(&e));
    }
    for w in lessons.windows(2) {
        let gap_start = js::prop(Some(&w[0]), "endTime")?.cloned();
        let gap_end = js::prop(Some(&w[1]), "startTime")?.cloned();
        if lt(gap_start.as_ref(), gap_end.as_ref()) {
            entries.push(js::lit_jv(&entry(gap_start, gap_end, "break", Some(Jv::s("Pause")))));
        }
    }
    if let Some(c) = config_by_child(cx, child, space)?.filter(|c| c.truthy()) {
        let (ogs, hort, _) = summary(Some(&c))?;
        let p = |k: &str| js::prop(Some(&c), k).map(|v| v.cloned());
        let arrival = p("busArrival")?;
        if js::truthy(arrival.as_ref()) {
            entries.push(js::lit_jv(&entry(arrival.clone(), arrival, "bus", Some(Jv::s("Bus Ankunft")))));
        }
        if ogs {
            entries.push(js::lit_jv(&entry(p("ogsStart")?, p("ogsEnd")?, "ogs", Some(Jv::s("OGS")))));
        }
        if hort {
            entries.push(js::lit_jv(&entry(p("hortStart")?, p("hortEnd")?, "hort", Some(Jv::s("Hort")))));
        }
        let departure = p("busDeparture")?;
        if js::truthy(departure.as_ref()) {
            entries.push(js::lit_jv(&entry(departure.clone(), departure, "bus", Some(Jv::s("Bus Abfahrt")))));
        }
    }
    sort_by_text(ask, &mut entries, "time")?;
    ask.check()?;
    Ok(Jv::Arr(entries))
}

// ── the face ───────────────────────────────────────────────────────────────

fn text_of(v: Option<Jv>) -> Value {
    match v {
        Some(v) => Value::String(v.text()),
        None => Value::Null,
    }
}

pub fn query(cx: &Context, q: SchoolQuery) -> Result<Value, CoreError> {
    Ok(match q {
        SchoolQuery::LoadConfigs => Value::String(load(cx, Rec::Configs).text()),
        SchoolQuery::ConfigByChild { child, space } => text_of(config_by_child(cx, arg(&child)?.as_ref(), arg(&space)?.as_ref())?),
        SchoolQuery::ConfigsBySpace { space } => Value::String(Jv::Arr(of_space(&list(load(cx, Rec::Configs))?, arg(&space)?.as_ref(), true)?).text()),
        SchoolQuery::ConfigsKeep { space, remote } => {
            let s = configs_sync(cx, arg(&space)?.as_ref(), arg(&remote)?.as_ref())?;
            Value::from(s.judged)
        }
        SchoolQuery::LoadHolidays => Value::String(load(cx, Rec::Holidays).text()),
        SchoolQuery::HolidaysBySpace { space } => Value::String(Jv::Arr(of_space(&list(load(cx, Rec::Holidays))?, arg(&space)?.as_ref(), true)?).text()),
        SchoolQuery::HolidayForDate { space, date } => text_of(holiday_for_date(cx, arg(&space)?.as_ref(), arg(&date)?.as_ref())?),
        SchoolQuery::Summary { config } => Value::String(summary_jv(summary(arg(&config)?.as_ref())?).text()),
        SchoolQuery::DayPlan { child, date, space, weekday, never, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let (child, date, space, weekday) = (arg(&child)?, arg(&date)?, arg(&space)?, arg(&weekday)?);
            let run = day_plan(cx, &mut ask, child.as_ref(), date.as_ref(), space.as_ref(), weekday.as_ref(), never).map(|v| Value::String(v.text()));
            return ask.finish(run);
        }
    })
}

pub fn act(cx: &Context, a: SchoolAction) -> Result<Value, CoreError> {
    Ok(match a {
        SchoolAction::SaveConfigs { text } => {
            js::write(cx, &Rec::Configs.key(), &text);
            Value::Null
        }
        SchoolAction::AddConfig { entry, keys, id } => Value::String(add(cx, Rec::Configs, &entry, keys.as_deref(), &id)?.text()),
        SchoolAction::UpdateConfig { id, patch, keys } => Value::Bool(update(cx, Rec::Configs, arg(&id)?.as_ref(), &patch, keys.as_deref())?),
        SchoolAction::ReplaceConfigs { space, remote, keep } => {
            replace_configs(cx, arg(&space)?.as_ref(), arg(&remote)?.as_ref(), keep.as_deref())?;
            Value::Null
        }
        SchoolAction::SaveHolidays { text } => {
            js::write(cx, &Rec::Holidays.key(), &text);
            Value::Null
        }
        SchoolAction::AddHoliday { entry, keys, id } => Value::String(add(cx, Rec::Holidays, &entry, keys.as_deref(), &id)?.text()),
        SchoolAction::UpdateHoliday { id, patch, keys } => Value::Bool(update(cx, Rec::Holidays, arg(&id)?.as_ref(), &patch, keys.as_deref())?),
        SchoolAction::DeleteHoliday { id } => {
            let mut rest = Vec::new();
            for h in list(load(cx, Rec::Holidays))? {
                if !member_is(&h, "id", arg(&id)?.as_ref())? {
                    rest.push(h);
                }
            }
            save(cx, Rec::Holidays, &rest);
            Value::Null
        }
        SchoolAction::ReplaceHolidays { space, remote } => {
            replace_holidays(cx, arg(&space)?.as_ref(), arg(&remote)?.as_ref())?;
            Value::Null
        }
    })
}
