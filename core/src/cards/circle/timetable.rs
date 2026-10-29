//! The house timetable (Stundenplan, Spaces 6.40, 214b), moved into the core
//! from `src/app/lib/timetable.ts` (4003, part of 3642x): the lessons of
//! every house in one record `aregoland_timetable_entries`, the own writers
//! (add, patch, remove, save as handed in), the house sync's full
//! replacement of ONE house's lessons with the lessons that newly turned
//! cancelled or substitution, and the readers by house and weekday.
//!
//! This part lives in the START module (card 0.134.5), beside the groups:
//! `spaces-domain.ts` reads `getEntriesBySpace` synchronously from the start
//! on — `buildSyncPayload` (the house's full sync) and `featureHasContent`
//! (whether a house feature still holds content) — so it cannot wait for the
//! cards module. The adapter calls it through `circle-core.ts`
//! (`circleRead`/`circleAct`); `queryCard`/`actCard` route by the part name
//! (`START_MODULE_CIRCLE_PARTS` in `app-core.ts`).
//!
//! The record is read the way the web read it: `JSON.parse` of what the
//! store really holds (`localStorage.getItem`, past the shelf of refused
//! writes — [`js::committed`]), `[]` only where the parse throws and when no
//! text stands. Any other value comes back as it is (an object, a number,
//! `null`); every writer and reader then calls `.filter` / `.push` /
//! `.findIndex` on it, which throws a `TypeError` on anything but an array —
//! the core refuses with [`js::TYPE_ERROR`] there, as it does where a lesson
//! of the list is `null` and its member is read. Written with `writeLocal`
//! (a refused write lies on the shelf, which the next read does not see).
//!
//! What stays on the web (`timetable.ts`): the ids (`crypto.randomUUID`,
//! drawn for every add), the weekday of a date (`new Date(date +
//! "T00:00:00").getDay()` reads the device's local calendar; the weekend
//! answers `[]` without reading the store), and the lessons the house sync
//! reports as disrupted (the core names them by their place in the incoming
//! list, the web hands back its own objects).
//!
//! Values the web hands in that JavaScript compares with `===` (a house id,
//! a lesson id, a weekday) cross as JSON text, `null` for `undefined` — the
//! web code never checked their type, so `undefined` matches every lesson
//! without the member and a number matches only a number — except the house
//! sync, which since 4003c takes only a non-empty string as the house.

use std::collections::HashMap;

use serde_json::Value;

use crate::cards::people::js::{self, Lit};
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

// Bounds of the house sync (4003c, CEO), in UTF-16 units: an incoming lesson
// with a longer text member is dropped; more lessons than [`LESSONS_MAX`] for
// one house refuse the whole sync (the local lessons stay).
/// A lesson's id — `area::ID_MAX` (the area module is not in the START
/// module this part lives in).
const ID_MAX: usize = 128;
/// The status note.
const NOTE_MAX: usize = 500;
/// Start and end time.
const TIME_MAX: usize = 16;
/// The subject and every other text member.
const TEXT_MAX: usize = 200;
/// Lessons of one house in one sync.
const LESSONS_MAX: usize = 500;

/// Every string member of an incoming lesson within its bound (4003c).
fn lesson_fits(e: &Jv) -> bool {
    let Jv::Obj(o) = e else { return true };
    o.iter().all(|(k, v)| match v {
        Jv::Str(s) => s.len()
            <= match k {
                "id" => ID_MAX,
                "statusNote" => NOTE_MAX,
                "startTime" | "endTime" => TIME_MAX,
                _ => TEXT_MAX,
            },
        _ => true,
    })
}

#[derive(Debug, Clone)]
pub enum TimetableQuery {
    /// `loadTimetableEntries()` (JSON text of whatever was parsed).
    Load,
    /// `getEntriesBySpace(spaceId)`.
    BySpace { space: Option<String> },
    /// `getEntriesBySpaceAndWeekday(spaceId, weekday)` — `never` for a
    /// weekday JSON cannot carry (NaN, ±Infinity), which no lesson matches.
    ByWeekday { space: Option<String>, weekday: Option<String>, never: bool },
}

#[derive(Debug, Clone)]
pub enum TimetableAction {
    /// `saveTimetableEntries(entries)` — `JSON.stringify(entries)` as written.
    Save { text: String },
    /// `addTimetableEntry(entry)` — the entry with its `Object.keys` and the
    /// id the web drew.
    Add { entry: String, keys: Option<Vec<String>>, id: String },
    /// `updateTimetableEntry(id, patch)` — the patch with its `Object.keys`.
    Update { id: Option<String>, patch: String, keys: Option<Vec<String>> },
    /// `deleteTimetableEntry(id)`.
    Delete { id: Option<String> },
    /// `replaceTimetableForSpace(spaceId, remote)`.
    Replace { space: Option<String>, remote: Option<String> },
}

fn opt_strings(m: &mut Members, k: &str) -> Result<Option<Vec<String>>, String> {
    match m.opt_list(k)? {
        None => Ok(None),
        Some(l) => Ok(Some(l.into_iter().map(|x| x.as_str().map(str::to_string).ok_or_else(|| format!("timetable: `{k}` holds a non-string"))).collect::<Result<_, _>>()?)),
    }
}

impl TimetableQuery {
    pub fn parse(v: Value) -> Result<Self, String> {
        let (q, mut m) = Members::tagged(v, "q", "timetable query")?;
        let out = match q.as_str() {
            "load" => TimetableQuery::Load,
            "bySpace" => TimetableQuery::BySpace { space: m.opt_string("spaceId")? },
            "byWeekday" => TimetableQuery::ByWeekday {
                space: m.opt_string("spaceId")?,
                weekday: m.opt_string("weekday")?,
                never: match m.value("never") {
                    None | Some(Value::Null) => false,
                    Some(Value::Bool(b)) => b,
                    Some(_) => return Err("timetable: `never` is no boolean".into()),
                },
            },
            other => return Err(format!("timetable query: unknown q `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl TimetableAction {
    pub fn parse(v: Value) -> Result<Self, String> {
        let (op, mut m) = Members::tagged(v, "op", "timetable action")?;
        // `circleAct` hands its (here always empty) answers along.
        let _ = m.value("answers");
        let a = match op.as_str() {
            "save" => TimetableAction::Save { text: m.string("text")? },
            "add" => TimetableAction::Add { entry: m.string("entry")?, keys: opt_strings(&mut m, "keys")?, id: m.string("id")? },
            "update" => TimetableAction::Update { id: m.opt_string("id")?, patch: m.string("patch")?, keys: opt_strings(&mut m, "keys")? },
            "delete" => TimetableAction::Delete { id: m.opt_string("id")? },
            "replace" => TimetableAction::Replace { space: m.opt_string("spaceId")?, remote: m.opt_string("remote")? },
            other => return Err(format!("timetable action: unknown op `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

/// A value the web handed in as JSON text (`None` = `undefined`).
fn arg(text: &Option<String>) -> Result<Option<Jv>, CoreError> {
    text.as_deref().map(js::parse).transpose()
}

/// `loadTimetableEntries()`: `JSON.parse(localStorage.getItem(KEY) ?? "[]")`,
/// `[]` where it throws.
pub fn load(cx: &Context) -> Jv {
    let raw = js::committed(cx, &keys::AREGOLAND_TIMETABLE_ENTRIES).unwrap_or_else(|| "[]".into());
    js::parse_stored(&raw).unwrap_or(Jv::Arr(Vec::new()))
}

/// The loaded value as the array `.filter` / `.push` / `.findIndex` need:
/// anything else has none of them and throws.
fn list(v: Jv) -> Result<Vec<Jv>, CoreError> {
    match v {
        Jv::Arr(a) => Ok(a),
        _ => Err(js::type_err()),
    }
}

/// `saveTimetableEntries(entries)`.
fn save(cx: &Context, all: &[Jv]) {
    js::write(cx, &keys::AREGOLAND_TIMETABLE_ENTRIES, &Jv::Arr(all.to_vec()).text());
}

/// `e.<k> === v` of one lesson (a `null` lesson throws).
fn member_is(e: &Jv, k: &str, v: Option<&Jv>) -> Result<bool, CoreError> {
    Ok(js::same(js::prop(Some(e), k)?, v))
}

/// `all.filter((e) => e.spaceId === spaceId)`, kept (`true`) or left out.
fn of_space(all: &[Jv], space: Option<&Jv>, keep: bool) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for e in all {
        if member_is(e, "spaceId", space)? == keep {
            out.push(e.clone());
        }
    }
    Ok(out)
}

/// `getEntriesBySpace(spaceId)`.
pub fn by_space(cx: &Context, space: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    of_space(&list(load(cx))?, space, true)
}

/// `getEntriesBySpaceAndWeekday(spaceId, weekday)` — `e.weekday` is read
/// only for a lesson of the house (`&&`).
pub fn by_weekday(cx: &Context, space: Option<&Jv>, weekday: Option<&Jv>, never: bool) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for e in list(load(cx))? {
        if member_is(&e, "spaceId", space)? && !never && member_is(&e, "weekday", weekday)? {
            out.push(e);
        }
    }
    Ok(out)
}

/// `addTimetableEntry(entry)`: `{...entry, id, updatedAt}` pushed and saved;
/// the record as the caller gets it back (members set to `undefined` left out).
fn add(cx: &Context, entry: &str, keys: Option<&[String]>, id: &str) -> Result<Jv, CoreError> {
    let mut all = load(cx);
    let mut record: Lit = js::lit_of(entry, keys)?;
    record.set("id", Some(Jv::s(id)));
    record.set("updatedAt", Some(Jv::s(&crate::js::iso(cx.clock.now()))));
    let made = js::lit_jv(&record);
    // `all.push(record)` — after the record was built (its id drawn).
    let Jv::Arr(items) = &mut all else { return Err(js::type_err()) };
    items.push(made.clone());
    save(cx, items);
    Ok(made)
}

/// `updateTimetableEntry(id, patch)`: `{...all[idx], ...patch, updatedAt}`
/// at the first lesson with that id; nothing written when none has it.
fn update(cx: &Context, id: Option<&Jv>, patch: &str, keys: Option<&[String]>) -> Result<bool, CoreError> {
    let mut all = list(load(cx))?;
    let mut idx = None;
    for (i, e) in all.iter().enumerate() {
        if member_is(e, "id", id)? {
            idx = Some(i);
            break;
        }
    }
    let Some(i) = idx else { return Ok(false) };
    let mut next = js::lit_from(&all[i], None);
    // A lesson never moves house nor changes its id (4003c): the patch's
    // `id` and `spaceId` are left out.
    let mut patch = js::lit_of(patch, keys)?;
    patch.remove("id");
    patch.remove("spaceId");
    js::lit_spread(&mut next, &patch);
    next.set("updatedAt", Some(Jv::s(&crate::js::iso(cx.clock.now()))));
    all[i] = js::lit_jv(&next);
    save(cx, &all);
    Ok(true)
}

/// `deleteTimetableEntry(id)`: every lesson with that id goes; written always.
fn delete(cx: &Context, id: Option<&Jv>) -> Result<(), CoreError> {
    let all = list(load(cx))?;
    let mut rest = Vec::new();
    for e in all {
        if !member_is(&e, "id", id)? {
            rest.push(e);
        }
    }
    save(cx, &rest);
    Ok(())
}

/// A `Map` key as SameValueZero sees it (`-0` is `0`; JSON holds no NaN);
/// `None` for an object or array, which no other value ever meets.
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

/// `replaceTimetableForSpace(spaceId, remote)`: the house's lessons are the
/// incoming ones of that house (incoming lessons of another house are
/// dropped, the other houses' lessons stay in front); answered are the
/// places in `remote` of the lessons whose status newly turned `cancelled`
/// or `substitution` against a lesson already here with that id (`new
/// Map(...)`: the last one with an id counts; ids compare with `===`, so
/// `undefined` meets `undefined` and an object never matches).
///
/// 4003c: the house id must be a non-empty string (else nothing changes and
/// nothing is told); an incoming lesson out of the bounds is dropped; more
/// than [`LESSONS_MAX`] incoming lessons of the house refuse the whole sync.
fn replace(cx: &Context, space: Option<&Jv>, remote: Option<&Jv>) -> Result<Vec<usize>, CoreError> {
    if !matches!(space, Some(Jv::Str(s)) if !s.is_empty()) {
        return Ok(Vec::new());
    }
    let all = list(load(cx))?;
    let prev = of_space(&all, space, true)?;
    // `new Map(prev.map((e) => [e.id, e]))`: a later lesson with the same id wins.
    let mut by_id: HashMap<MapKey, usize> = HashMap::with_capacity(prev.len());
    for (k, e) in prev.iter().enumerate() {
        if let Some(key) = map_key(js::prop(Some(e), "id")?) {
            by_id.insert(key, k);
        }
    }
    let others = of_space(&all, space, false)?;
    let remote = match remote {
        Some(Jv::Arr(a)) => a,
        _ => return Err(js::type_err()),
    };
    let mut incoming = Vec::new();
    for (i, r) in remote.iter().enumerate() {
        if member_is(r, "spaceId", space)? {
            incoming.push(i);
        }
    }
    if incoming.len() > LESSONS_MAX {
        return Ok(Vec::new());
    }
    incoming.retain(|&i| lesson_fits(&remote[i]));
    let mut next = others;
    next.extend(incoming.iter().map(|&i| remote[i].clone()));
    save(cx, &next);

    let mut disrupted = Vec::new();
    for &i in &incoming {
        let r = &remote[i];
        let rid = js::prop(Some(r), "id")?;
        let Some(&k) = map_key(rid).and_then(|key| by_id.get(&key)) else { continue };
        let p = &prev[k];
        if !p.truthy() {
            continue;
        }
        let status = js::prop(Some(r), "status")?;
        if !js::same(js::prop(Some(p), "status")?, status) && (js::is_text(status, "cancelled") || js::is_text(status, "substitution")) {
            disrupted.push(i);
        }
    }
    Ok(disrupted)
}

pub fn query(cx: &Context, q: TimetableQuery) -> Result<Value, CoreError> {
    let text = match q {
        TimetableQuery::Load => load(cx).text(),
        TimetableQuery::BySpace { space } => Jv::Arr(by_space(cx, arg(&space)?.as_ref())?).text(),
        TimetableQuery::ByWeekday { space, weekday, never } => Jv::Arr(by_weekday(cx, arg(&space)?.as_ref(), arg(&weekday)?.as_ref(), never)?).text(),
    };
    Ok(Value::String(text))
}

pub fn act(cx: &Context, a: TimetableAction) -> Result<Value, CoreError> {
    Ok(match a {
        TimetableAction::Save { text } => {
            js::write(cx, &keys::AREGOLAND_TIMETABLE_ENTRIES, &text);
            Value::Null
        }
        TimetableAction::Add { entry, keys, id } => Value::String(add(cx, &entry, keys.as_deref(), &id)?.text()),
        TimetableAction::Update { id, patch, keys } => Value::Bool(update(cx, arg(&id)?.as_ref(), &patch, keys.as_deref())?),
        TimetableAction::Delete { id } => {
            delete(cx, arg(&id)?.as_ref())?;
            Value::Null
        }
        TimetableAction::Replace { space, remote } => Value::from(replace(cx, arg(&space)?.as_ref(), arg(&remote)?.as_ref())?),
    })
}
