//! „Nur bei dir" — people, tags and albums on moments (1490bg, 11.8), moved
//! from `moment-labels.ts` (4000a): the record `aregoland_moments_labels` of
//! this phone, read whole and made clean on every read, and its writers.
//!
//! AN ALBUM IS A NAMED TAG: `albums` lists the names, and a moment belongs to
//! an album when it carries that name among its tags. Names compare without
//! case and outer space (`toLocaleLowerCase` of the app's locale = the root
//! lower case, [`jsx::to_lower`]); the first spelling stays.
//!
//! What stays on the web (`moment-labels.ts`): the event, and the readers
//! over a state the caller already holds (a moment's labels and album, the
//! plain tags, the tags in use, the marked people sorted by `localeCompare`,
//! the ids with a tag or a person, the search) — they read no record.
//! `Date.parse` of a capture time not in `toISOString`'s form is asked
//! (`ask.rs`).

use serde_json::{json, Value};

use super::ask::{Ask, Run};
use crate::cards::cooking::jsx;
use crate::doors::keys;
use crate::jsv::jv::{Jv, U16};
use crate::jsv::text;
use crate::jsv::wire::Members;
use crate::js::JsObject;
use crate::viewmodel::{Context, CoreError};

/// A name or a tag is cut to this many UTF-16 units.
const CLEAN_MAX: usize = 60;

#[derive(Debug, Clone)]
pub enum LabelsQuery {
    /// `loadMomentLabelsState()` (JSON text).
    State { answers: Option<Value> },
}

/// Every value from the web is JSON text (`None` = `undefined`).
#[derive(Debug, Clone)]
pub enum LabelsAction {
    /// `addMomentTag(ids, tag)`.
    AddTag { ids: Option<String>, tag: Option<String>, answers: Option<Value> },
    /// `removeMomentTag(momentId, tag)`.
    RemoveTag { moment_id: Option<String>, tag: Option<String>, answers: Option<Value> },
    /// `createMomentAlbum(name, ids, now)` — `now`: `now.toISOString()`, `None`
    /// where that threw (an invalid date).
    CreateAlbum { name: Option<String>, ids: Option<String>, now: Option<String>, answers: Option<Value> },
    /// `addMomentPerson(momentId, person)`.
    AddPerson { moment_id: Option<String>, person: Option<String>, answers: Option<Value> },
    /// `removeMomentPerson(momentId, person)`.
    RemovePerson { moment_id: Option<String>, person: Option<String>, answers: Option<Value> },
    /// `setNewMomentLabels(momentId, input)`.
    SetNew { moment_id: Option<String>, input: Option<String>, answers: Option<Value> },
}

impl LabelsQuery {
    pub fn parse(v: Value) -> Result<LabelsQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "moment labels question")?;
        let q = match q.as_str() {
            "state" => LabelsQuery::State { answers: m.value("answers") },
            other => return Err(format!("moment labels question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

impl LabelsAction {
    pub fn parse(v: Value) -> Result<LabelsAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "moment labels action")?;
        let a = match op.as_str() {
            "addTag" => LabelsAction::AddTag { ids: m.opt_string("ids")?, tag: m.opt_string("tag")?, answers: m.value("answers") },
            "removeTag" => LabelsAction::RemoveTag { moment_id: m.opt_string("momentId")?, tag: m.opt_string("tag")?, answers: m.value("answers") },
            "createAlbum" => LabelsAction::CreateAlbum { name: m.opt_string("name")?, ids: m.opt_string("ids")?, now: m.opt_string("now")?, answers: m.value("answers") },
            "addPerson" => LabelsAction::AddPerson { moment_id: m.opt_string("momentId")?, person: m.opt_string("person")?, answers: m.value("answers") },
            "removePerson" => LabelsAction::RemovePerson { moment_id: m.opt_string("momentId")?, person: m.opt_string("person")?, answers: m.value("answers") },
            "setNew" => LabelsAction::SetNew { moment_id: m.opt_string("momentId")?, input: m.opt_string("input")?, answers: m.value("answers") },
            other => return Err(format!("moment labels action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

/// The record while a writer works on it.
#[derive(Debug, Clone)]
struct State {
    moments: JsObject<Jv>,
    albums: Vec<Jv>,
    tags: Vec<Jv>,
}

impl State {
    fn empty() -> State {
        State { moments: JsObject::new(), albums: Vec::new(), tags: Vec::new() }
    }

    fn value(&self) -> Jv {
        let mut o = JsObject::new();
        o.set("v", Jv::Num(1.0));
        o.set("moments", Jv::Obj(self.moments.clone()));
        o.set("albums", Jv::Arr(self.albums.clone()));
        o.set("tags", Jv::Arr(self.tags.clone()));
        Jv::Obj(o)
    }
}

fn str_of(v: Option<&Jv>) -> Option<&[u16]> {
    jsx::as_str(v)
}

/// A string that is not empty once trimmed.
fn filled(v: Option<&Jv>) -> bool {
    str_of(v).is_some_and(|s| !jsx::trim(s).is_empty())
}

/// `isPlace(p)`: two finite numbers within the globe.
fn is_place(p: Option<&Jv>) -> bool {
    match (jsx::get(p, "lat"), jsx::get(p, "lon")) {
        (Some(Jv::Num(lat)), Some(Jv::Num(lon))) => p.is_some_and(Jv::truthy) && lat.is_finite() && lon.is_finite() && lat.abs() <= 90.0 && lon.abs() <= 180.0,
        _ => false,
    }
}

fn place_of(p: Option<&Jv>) -> Jv {
    let mut o = JsObject::new();
    o.set("lat", jsx::get(p, "lat").cloned().unwrap_or(Jv::Null));
    o.set("lon", jsx::get(p, "lon").cloned().unwrap_or(Jv::Null));
    Jv::Obj(o)
}

/// `hasAny(l)` over an entry.
fn has_any(l: &JsObject<Jv>) -> bool {
    let len = |k: &str| matches!(l.get(k), Some(Jv::Arr(a)) if !a.is_empty());
    len("tags") || len("people") || l.get("takenAt").is_some_and(Jv::truthy) || l.get("place").is_some_and(Jv::truthy)
}

/// `!Number.isNaN(Date.parse(v))` — `Date.parse` takes `String(v)`.
fn parses(ask: &mut Ask, v: Option<&Jv>) -> bool {
    ask.date_parse(&jsx::to_js_string(v)).is_some_and(|ms| !ms.is_nan())
}

/// `loadMomentLabelsState()`.
fn load(cx: &Context, ask: &mut Ask) -> State {
    let raw = match Jv::parse(&jsx::read(cx, &keys::AREGOLAND_MOMENTS_LABELS).unwrap_or_else(|| "null".into())) {
        Some(r @ (Jv::Obj(_) | Jv::Arr(_))) => r,
        _ => return State::empty(),
    };
    let mut moments = JsObject::new();
    // `Object.entries(raw.moments ?? {})`
    let src = match jsx::get(Some(&raw), "moments") {
        None | Some(Jv::Null) => JsObject::new(),
        Some(v) => v.spread(),
    };
    for (id, l) in src.iter() {
        let l = Some(l);
        let tags: Vec<Jv> = match jsx::get(l, "tags") {
            Some(Jv::Arr(a)) => a.iter().filter(|t| filled(Some(t))).cloned().collect(),
            _ => Vec::new(),
        };
        let people: Vec<Jv> = match jsx::get(l, "people") {
            Some(Jv::Arr(a)) => a
                .iter()
                .filter(|p| p.truthy() && filled(jsx::get(Some(p), "name")) && matches!(jsx::get(Some(p), "deviceId"), None | Some(Jv::Str(_))))
                .cloned()
                .collect(),
            _ => Vec::new(),
        };
        let taken = jsx::get(l, "takenAt");
        let taken = (str_of(taken).is_some() && parses(ask, taken)).then(|| taken.cloned()).flatten();
        let place = is_place(jsx::get(l, "place")).then(|| place_of(jsx::get(l, "place")));
        let mut entry = JsObject::new();
        if !tags.is_empty() {
            entry.set("tags", Jv::Arr(tags));
        }
        if !people.is_empty() {
            entry.set("people", Jv::Arr(people));
        }
        if let Some(t) = taken.filter(Jv::truthy) {
            entry.set("takenAt", t);
        }
        if let Some(p) = place {
            entry.set("place", p);
        }
        if has_any(&entry) {
            moments.set(id, Jv::Obj(entry));
        }
    }
    let albums = match jsx::get(Some(&raw), "albums") {
        Some(Jv::Arr(a)) => a.iter().filter(|x| x.truthy() && filled(jsx::get(Some(x), "name")) && str_of(jsx::get(Some(x), "createdAt")).is_some()).cloned().collect(),
        _ => Vec::new(),
    };
    let tags = match jsx::get(Some(&raw), "tags") {
        Some(Jv::Arr(a)) => a.iter().filter(|t| filled(Some(t))).cloned().collect(),
        _ => Vec::new(),
    };
    State { moments, albums, tags }
}

/// `sameLabel(a, b)` — both strings, or the `TypeError` of `trim`.
fn same_label(a: Option<&Jv>, b: Option<&Jv>) -> Result<bool, CoreError> {
    match (str_of(a), str_of(b)) {
        (Some(x), Some(y)) => Ok(jsx::to_lower(jsx::trim(x)) == jsx::to_lower(jsx::trim(y))),
        _ => Err(jsx::type_err()),
    }
}

/// `samePerson(a, b)`.
fn same_person(a: &Jv, b: Option<&Jv>) -> Result<bool, CoreError> {
    let ad = jsx::get(Some(a), "deviceId");
    let bd = jsx::prop(b, "deviceId")?;
    if jsx::truthy(ad) || jsx::truthy(bd) {
        return Ok(jsx::same(ad, bd));
    }
    same_label(jsx::get(Some(a), "name"), jsx::get(b, "name"))
}

/// `clean(text)`: runs of white space as one space, trimmed, cut to 60.
fn clean(v: Option<&Jv>) -> Result<U16, CoreError> {
    let s = str_of(v).ok_or_else(jsx::type_err)?;
    let mut out: U16 = Vec::with_capacity(s.len());
    let mut in_space = false;
    for &u in s {
        if text::js_space(u) {
            if !in_space {
                out.push(b' ' as u16);
            }
            in_space = true;
        } else {
            out.push(u);
            in_space = false;
        }
    }
    let t = jsx::trim(&out);
    Ok(t[..t.len().min(CLEAN_MAX)].to_vec())
}

/// A property key as JavaScript makes it of a value (`String(v)`).
fn key_of(v: Option<&Jv>) -> String {
    String::from_utf16_lossy(&jsx::to_js_string(v))
}

/// `withTag(state, ids, word)`.
fn with_tag(state: &mut State, ids: &[String], word: &[u16]) -> Result<(), CoreError> {
    let w = Jv::Str(word.to_vec());
    let mut tag: Option<Jv> = None;
    for t in &state.tags {
        if same_label(Some(t), Some(&w))? {
            tag = Some(t.clone());
            break;
        }
    }
    if tag.is_none() {
        for a in &state.albums {
            if same_label(jsx::get(Some(a), "name"), Some(&w))? {
                tag = jsx::get(Some(a), "name").cloned();
                break;
            }
        }
    }
    let tag = tag.unwrap_or(w);
    for k in ids {
        let cur = state.moments.get(k).cloned();
        let mut tags = match jsx::get(cur.as_ref(), "tags") {
            Some(Jv::Arr(a)) => a.clone(),
            _ => Vec::new(),
        };
        let mut known = false;
        for t in &tags {
            if same_label(Some(t), Some(&tag))? {
                known = true;
                break;
            }
        }
        if !known {
            tags.push(tag.clone());
            let mut next = cur.as_ref().map(Jv::spread).unwrap_or_default();
            next.set("tags", Jv::Arr(tags));
            state.moments.set(k, Jv::Obj(next));
        }
    }
    let mut order = vec![tag.clone()];
    for t in &state.tags {
        if !same_label(Some(t), Some(&tag))? {
            order.push(t.clone());
        }
    }
    state.tags = order;
    Ok(())
}

/// `store(state)`: placed (the shelf counts, 0.48) — then the event.
fn store(cx: &Context, ask: &Ask, state: &State) -> Run<bool> {
    ask.check()?;
    Ok(jsx::place(cx, &keys::AREGOLAND_MOMENTS_LABELS, &state.value().text()))
}

/// The ids a writer is given, as the property keys `for (const id of ids)`
/// makes of them; empty where `!ids.length` holds (`ids.length` of `null`
/// throws).
fn ids_of(v: Option<&Jv>) -> Result<Vec<String>, CoreError> {
    match v {
        None | Some(Jv::Null) => Err(jsx::type_err()),
        Some(Jv::Arr(a)) => Ok(a.iter().map(|x| key_of(Some(x))).collect()),
        Some(s @ Jv::Str(_)) => Ok(s.iterate()?.iter().map(|x| key_of(Some(x))).collect()),
        Some(_) => Ok(Vec::new()),
    }
}

fn done(ok: bool, told: bool) -> Value {
    json!({ "ok": ok, "told": told })
}

fn add_tag(cx: &Context, ask: &mut Ask, ids: Option<Jv>, tag: Option<Jv>) -> Run<Value> {
    let name = clean(tag.as_ref())?;
    // `!name || !ids.length`
    let ids = if name.is_empty() { Vec::new() } else { ids_of(ids.as_ref())? };
    if name.is_empty() || ids.is_empty() {
        return Ok(done(false, false));
    }
    let mut state = load(cx, ask);
    with_tag(&mut state, &ids, &name)?;
    let ok = store(cx, ask, &state)?;
    Ok(done(ok, ok))
}

fn remove_tag(cx: &Context, ask: &mut Ask, moment_id: Option<Jv>, tag: Option<Jv>) -> Run<Value> {
    let mut state = load(cx, ask);
    let k = key_of(moment_id.as_ref());
    let Some(cur) = state.moments.get(&k).cloned() else {
        ask.check()?;
        return Ok(done(true, false));
    };
    let Some(Jv::Arr(tags)) = cur.get("tags") else {
        ask.check()?;
        return Ok(done(true, false));
    };
    let mut kept = Vec::new();
    for t in tags {
        if !same_label(Some(t), tag.as_ref())? {
            kept.push(t.clone());
        }
    }
    let mut next = cur.spread();
    next.set("tags", Jv::Arr(kept));
    if has_any(&next) {
        state.moments.set(&k, Jv::Obj(next));
    } else {
        state.moments.remove(&k);
    }
    let ok = store(cx, ask, &state)?;
    Ok(done(ok, ok))
}

fn create_album(cx: &Context, ask: &mut Ask, name: Option<Jv>, ids: Option<Jv>, now: Option<Jv>) -> Run<Value> {
    let name = clean(name.as_ref())?;
    let ids = if name.is_empty() { Vec::new() } else { ids_of(ids.as_ref())? };
    if name.is_empty() || ids.is_empty() {
        return Ok(json!({ "album": null, "told": false }));
    }
    let mut state = load(cx, ask);
    let w = Jv::Str(name.clone());
    let mut existing = None;
    for a in &state.albums {
        if same_label(jsx::get(Some(a), "name"), Some(&w))? {
            existing = Some(a.clone());
            break;
        }
    }
    let album = match existing {
        Some(a) => a,
        None => {
            // `now.toISOString()` of an invalid date throws a RangeError.
            let Some(now) = now else { return Err(CoreError::Refused("moment-range-error").into()) };
            let mut o = JsObject::new();
            o.set("name", w);
            o.set("createdAt", now);
            let a = Jv::Obj(o);
            state.albums.insert(0, a.clone());
            a
        }
    };
    let album_name = jsx::get(Some(&album), "name").and_then(Jv::as_str).unwrap_or_default().to_vec();
    with_tag(&mut state, &ids, &album_name)?;
    let ok = store(cx, ask, &state)?;
    Ok(json!({ "album": if ok { Value::String(album.text()) } else { Value::Null }, "told": ok }))
}

fn add_person(cx: &Context, ask: &mut Ask, moment_id: Option<Jv>, person: Option<Jv>) -> Run<Value> {
    let name = clean(jsx::prop(person.as_ref(), "name")?)?;
    if name.is_empty() {
        return Ok(done(false, false));
    }
    let mut p = JsObject::new();
    if let Some(d) = jsx::get(person.as_ref(), "deviceId").filter(|d| d.truthy()) {
        p.set("deviceId", d.clone());
    }
    p.set("name", Jv::Str(name));
    let p = Jv::Obj(p);
    let mut state = load(cx, ask);
    let k = key_of(moment_id.as_ref());
    let cur = state.moments.get(&k).cloned();
    let mut people = match jsx::get(cur.as_ref(), "people") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    };
    for x in &people {
        if same_person(x, Some(&p))? {
            ask.check()?;
            return Ok(done(true, false));
        }
    }
    people.push(p);
    let mut next = cur.as_ref().map(Jv::spread).unwrap_or_default();
    next.set("people", Jv::Arr(people));
    state.moments.set(&k, Jv::Obj(next));
    let ok = store(cx, ask, &state)?;
    Ok(done(ok, ok))
}

fn remove_person(cx: &Context, ask: &mut Ask, moment_id: Option<Jv>, person: Option<Jv>) -> Run<Value> {
    let mut state = load(cx, ask);
    let k = key_of(moment_id.as_ref());
    let Some(cur) = state.moments.get(&k).cloned() else {
        ask.check()?;
        return Ok(done(true, false));
    };
    let Some(Jv::Arr(people)) = cur.get("people") else {
        ask.check()?;
        return Ok(done(true, false));
    };
    let mut kept = Vec::new();
    for x in people {
        if !same_person(x, person.as_ref())? {
            kept.push(x.clone());
        }
    }
    let mut next = cur.spread();
    next.set("people", Jv::Arr(kept));
    if has_any(&next) {
        state.moments.set(&k, Jv::Obj(next));
    } else {
        state.moments.remove(&k);
    }
    let ok = store(cx, ask, &state)?;
    Ok(done(ok, ok))
}

fn set_new(cx: &Context, ask: &mut Ask, moment_id: Option<Jv>, input: Option<Jv>) -> Run<Value> {
    let mut state = load(cx, ask);
    let k = key_of(moment_id.as_ref());
    let input = input.as_ref();
    let mut capture = state.moments.get(&k).map(Jv::spread).unwrap_or_default();
    let taken = jsx::prop(input, "takenAt")?;
    if jsx::truthy(taken) && parses(ask, taken) {
        capture.set("takenAt", taken.cloned().unwrap_or(Jv::Null));
    }
    let place = jsx::get(input, "place");
    if is_place(place) {
        capture.set("place", place_of(place));
    }
    if has_any(&capture) {
        state.moments.set(&k, Jv::Obj(capture));
    }
    // `for (const tag of input.tags ?? [])`
    let tags = match jsx::get(input, "tags") {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => v.iterate().map_err(|_| jsx::type_err())?,
    };
    let one = [k.clone()];
    for tag in &tags {
        let name = clean(Some(tag))?;
        if !name.is_empty() {
            with_tag(&mut state, &one, &name)?;
        }
    }
    let album = jsx::get(input, "album");
    let album_name = if jsx::truthy(album) { clean(album)? } else { Vec::new() };
    if !album_name.is_empty() {
        let w = Jv::Str(album_name.clone());
        let mut existing = None;
        for a in &state.albums {
            if same_label(jsx::get(Some(a), "name"), Some(&w))? {
                existing = jsx::get(Some(a), "name").cloned();
                break;
            }
        }
        if existing.is_none() {
            let mut o = JsObject::new();
            o.set("name", w.clone());
            o.set("createdAt", Jv::s(&crate::transport::sync::json::iso(cx.clock.now())));
            state.albums.insert(0, Jv::Obj(o));
        }
        let name = existing.as_ref().and_then(Jv::as_str).map(<[u16]>::to_vec).unwrap_or(album_name);
        with_tag(&mut state, &one, &name)?;
    }
    let ok = store(cx, ask, &state)?;
    Ok(done(ok, ok))
}

fn value(t: Option<String>) -> Result<Option<Jv>, CoreError> {
    jsx::parse_opt(t.as_deref())
}

pub fn query(cx: &Context, q: LabelsQuery) -> Result<Value, CoreError> {
    match q {
        LabelsQuery::State { answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let state = load(cx, &mut ask);
            ask.finish(Ok(Value::String(state.value().text())))
        }
    }
}

pub fn act(cx: &Context, a: LabelsAction) -> Result<Value, CoreError> {
    let (answers, run): (Option<Value>, Box<dyn FnOnce(&mut Ask) -> Run<Value>>) = match a {
        LabelsAction::AddTag { ids, tag, answers } => {
            let (ids, tag) = (value(ids)?, value(tag)?);
            (answers, Box::new(move |ask| add_tag(cx, ask, ids, tag)))
        }
        LabelsAction::RemoveTag { moment_id, tag, answers } => {
            let (id, tag) = (value(moment_id)?, value(tag)?);
            (answers, Box::new(move |ask| remove_tag(cx, ask, id, tag)))
        }
        LabelsAction::CreateAlbum { name, ids, now, answers } => {
            let (name, ids, now) = (value(name)?, value(ids)?, value(now)?);
            (answers, Box::new(move |ask| create_album(cx, ask, name, ids, now)))
        }
        LabelsAction::AddPerson { moment_id, person, answers } => {
            let (id, person) = (value(moment_id)?, value(person)?);
            (answers, Box::new(move |ask| add_person(cx, ask, id, person)))
        }
        LabelsAction::RemovePerson { moment_id, person, answers } => {
            let (id, person) = (value(moment_id)?, value(person)?);
            (answers, Box::new(move |ask| remove_person(cx, ask, id, person)))
        }
        LabelsAction::SetNew { moment_id, input, answers } => {
            let (id, input) = (value(moment_id)?, value(input)?);
            (answers, Box::new(move |ask| set_new(cx, ask, id, input)))
        }
    };
    let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
    let r = run(&mut ask);
    ask.finish(r)
}
