//! Card 7, World (`Doku/7 World Module.md`), in the core (N2, 3642t) — in
//! the cards module (card 0.134.5). Three parts:
//!
//! * `store` — the person's world filters, lists, seen marks and settings
//!   (`world-storage.ts`): actions `{"store": {"op": …, "palette": {…}}}`,
//!   questions `{"store": {"q": …}}`;
//! * `content` — the age ceiling of the content and the catalogue tables
//!   (`world-content-source.ts`, `world-mock-data.ts`): questions
//!   `{"content": {"q": …}}` — since the second part also what the
//!   content view shows of the loaded items (`view`, `upTo`);
//! * `links` — link safety (`link-safety.ts`, `link-safety-lists.ts`): the
//!   switch, the list-line and host rules, the hash field, the tables in
//!   memory and the overview: actions `{"links": {"op": …}}` answering
//!   `{"ret": …, "events": [names]}`, questions `{"links": {"q": …}}`.
//!
//! A store action answers `{"ret": …, "events": [names]}` — the web fires
//! the window events in that order — or `{"needTones": [gradients]}` with
//! nothing done, when a stored or incoming record carries an old gradient
//! whose palette tone the adapter did not hand in (card 0's rule, 0.1.42).
//! Records cross as their JSON TEXT plus `keys` (the caller's
//! `Object.keys`, members with `undefined` included), so a stored record
//! keeps the caller's member order byte for byte; record answers are text.
//!
//! The actions and questions are read by hand (`crate::jsv::wire`): serde's
//! derived tagged-enum readers cost ~100 KB of WebAssembly per part (3642bi).

use serde::de::{Deserialize, Deserializer, Error as _};
use serde_json::{json, Map, Value};

use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::{Card, Context, CoreError, ViewModel};

pub mod content;
pub mod links;
pub mod rec;
pub mod store;

use rec::{get, list_text, rec_of, rec_text, Rec};
use store::{Palette, Pots};

/// The card; its runtime state is link safety's builders and tables.
#[derive(Debug, Default)]
pub struct World {
    links: links::Links,
}

/// A record as it crosses: its JSON text and the caller's member names.
#[derive(Debug, Clone)]
pub struct RecordIn {
    text: String,
    keys: Option<Vec<String>>,
}

impl RecordIn {
    /// The record (`None` when the text is no object).
    fn rec(&self) -> Result<Option<Rec>, CoreError> {
        let v = Jv::parse(&self.text).ok_or_else(|| CoreError::Format("world: a record is no JSON".into()))?;
        Ok(rec_of(&v, self.keys.as_deref()))
    }
}

#[derive(Debug, Clone)]
pub enum StoreOp {
    Filters,
    Lists,
    ForLater,
    Seed,
    SaveFilterIn(RecordIn),
    SaveListIn(RecordIn),
    SaveSeenIn(RecordIn),
    SaveSettingsIn(RecordIn),
    RemoveFilterIn { id: U16, deleted_at: Option<f64> },
    RemoveListIn { id: U16, deleted_at: Option<f64> },
    RemoveSeenIn { id: U16, deleted_at: Option<f64> },
    SaveFilter(RecordIn),
    SaveList(RecordIn),
    SaveSettings(RecordIn),
    AddItem { list: U16, item: U16 },
    RemoveItem { list: U16, item: U16 },
    MarkSeen { item: U16 },
}

#[derive(Debug, Clone)]
pub enum LinksOp {
    SetEnabled(bool),
    Apply(Value),
    WriteSummary(String),
    Trim(String),
    Build,
    Lines { build: u32, lines: Vec<U16> },
    Finish(u32),
    Keep { build: u32, source: String },
    Adopt(String),
    Load { source: String, table: String },
    Drop(u32),
    Clear,
}

#[derive(Debug, Clone)]
pub enum WorldAction {
    Store { op: StoreOp, palette: Palette },
    Links(LinksOp),
}

#[derive(Debug, Clone)]
pub enum StoreQ {
    Seen,
    Settings,
    NormalizeFilter(RecordIn),
    NormalizeList(RecordIn),
    Defaults,
}

#[derive(Debug, Clone)]
pub enum ContentQ {
    Cap { level: f64, mode: String },
    FilterCap { level: f64, mode: String, over: Option<Jv> },
    Shows { level: f64, mode: String, query: Option<U16> },
    VisibleShows { level: f64, mode: String, shows: Vec<Jv> },
    Feed { cap: Option<f64>, filter: content::FeedFilter, items: Vec<Jv> },
    Item { cap: Option<f64>, items: Vec<Jv>, id: Jv },
    Tables,
    View { cap: Option<f64>, entity: Jv, seen: Vec<U16>, items: Vec<Jv> },
    UpTo { cap: Option<f64>, items: Vec<Jv> },
}

#[derive(Debug, Clone)]
pub enum LinksQ {
    Enabled,
    Summary,
    Status,
    AgeDays,
    Stale,
    Normalize(U16),
    ParseLine(U16),
    Count(u32),
    Has { build: u32, host: U16 },
    Ready,
    Indexed,
    Listed(U16),
}

pub enum WorldQuery {
    Store(StoreQ),
    Content(ContentQ),
    Links(LinksQ),
}

impl std::fmt::Debug for content::FeedFilter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("FeedFilter")
    }
}

impl Clone for content::FeedFilter {
    fn clone(&self) -> Self {
        content::FeedFilter {
            broadcasters: self.broadcasters.clone(),
            categories: self.categories.clone(),
            shows: self.shows.clone(),
            content_types: self.content_types.clone(),
            hide_keywords: self.hide_keywords.clone(),
        }
    }
}

// ── reading the JSON by hand ────────────────────────────────────────────────

fn one_part(v: Value, what: &'static str) -> Result<(String, Value), String> {
    let Value::Object(m) = v else { return Err(format!("{what}: expected an object")) };
    let mut it = m.into_iter();
    match (it.next(), it.next()) {
        (Some((k, v)), None) => Ok((k, v)),
        _ => Err(format!("{what}: expected exactly one part")),
    }
}

fn record(m: &mut Members, k: &str) -> Result<RecordIn, String> {
    let text = m.string(k)?;
    let keys = match m.opt_list("keys")? {
        None => None,
        Some(list) => Some(list.into_iter().map(|v| v.as_str().map(str::to_string).ok_or("world: `keys` holds a non-string")).collect::<Result<Vec<_>, _>>()?),
    };
    Ok(RecordIn { text, keys })
}

fn id(m: &mut Members, k: &str) -> Result<U16, String> {
    m.string(k).map(|s| u16s(&s))
}

fn palette(v: Value) -> Result<Palette, String> {
    let mut m = Members::object(v, "world palette")?;
    let tones = m.list("tones")?.into_iter().map(|v| v.as_str().map(str::to_string).ok_or("world palette: a tone is no string")).collect::<Result<Vec<_>, _>>()?;
    let fallback = m.string("fallback")?;
    let legacy = match m.opt_value("legacy")? {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Object(o)) => o.into_iter().map(|(k, v)| v.as_str().map(|t| (k, t.to_string())).ok_or("world palette: a legacy tone is no string")).collect::<Result<Vec<_>, _>>()?,
        Some(_) => return Err("world palette: `legacy` is no object".into()),
    };
    m.done()?;
    Ok(Palette { tones, fallback, legacy })
}

fn store_op(v: Value) -> Result<(StoreOp, Palette), String> {
    let (op, mut m) = Members::tagged(v, "op", "world store action")?;
    let pal = palette(m.required("palette")?)?;
    let deleted = |m: &mut Members| -> Result<Option<f64>, String> { m.opt_number("deletedAtMs") };
    let op = match op.as_str() {
        "filters" => StoreOp::Filters,
        "lists" => StoreOp::Lists,
        "forLater" => StoreOp::ForLater,
        "seed" => StoreOp::Seed,
        "saveFilterIn" => StoreOp::SaveFilterIn(record(&mut m, "record")?),
        "saveListIn" => StoreOp::SaveListIn(record(&mut m, "record")?),
        "saveSeenIn" => StoreOp::SaveSeenIn(record(&mut m, "record")?),
        "saveSettingsIn" => StoreOp::SaveSettingsIn(record(&mut m, "record")?),
        "removeFilterIn" => StoreOp::RemoveFilterIn { id: id(&mut m, "id")?, deleted_at: deleted(&mut m)? },
        "removeListIn" => StoreOp::RemoveListIn { id: id(&mut m, "id")?, deleted_at: deleted(&mut m)? },
        "removeSeenIn" => StoreOp::RemoveSeenIn { id: id(&mut m, "id")?, deleted_at: deleted(&mut m)? },
        "saveFilter" => StoreOp::SaveFilter(record(&mut m, "record")?),
        "saveList" => StoreOp::SaveList(record(&mut m, "record")?),
        "saveSettings" => StoreOp::SaveSettings(record(&mut m, "patch")?),
        "addItem" => StoreOp::AddItem { list: id(&mut m, "listId")?, item: id(&mut m, "itemId")? },
        "removeItem" => StoreOp::RemoveItem { list: id(&mut m, "listId")?, item: id(&mut m, "itemId")? },
        "markSeen" => StoreOp::MarkSeen { item: id(&mut m, "itemId")? },
        other => return Err(format!("world store action: unknown variant `{other}`")),
    };
    m.done()?;
    Ok((op, pal))
}

fn store_q(v: Value) -> Result<StoreQ, String> {
    let (q, mut m) = Members::tagged(v, "q", "world store question")?;
    let q = match q.as_str() {
        "seen" => StoreQ::Seen,
        "settings" => StoreQ::Settings,
        "normalizeFilter" => StoreQ::NormalizeFilter(record(&mut m, "record")?),
        "normalizeList" => StoreQ::NormalizeList(record(&mut m, "record")?),
        "defaults" => StoreQ::Defaults,
        other => return Err(format!("world store question: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(q)
}

fn jvs(list: Vec<Value>) -> Vec<Jv> {
    list.iter().map(Jv::from_value).collect()
}

fn feed_filter(v: Value) -> Result<content::FeedFilter, String> {
    let mut m = Members::object(v, "world feed filter")?;
    let f = content::FeedFilter {
        broadcasters: jvs(m.list("broadcasters")?),
        categories: jvs(m.list("categories")?),
        shows: jvs(m.list("shows")?),
        content_types: jvs(m.list("contentTypes")?),
        hide_keywords: m.list("hideKeywords")?.into_iter().map(|v| v.as_str().map(u16s).ok_or("world feed filter: a keyword is no string")).collect::<Result<Vec<_>, _>>()?,
    };
    m.done()?;
    Ok(f)
}

fn content_q(v: Value) -> Result<ContentQ, String> {
    let (q, mut m) = Members::tagged(v, "q", "world content question")?;
    let q = match q.as_str() {
        "cap" => ContentQ::Cap { level: m.number("level")?, mode: m.string("mode")? },
        "filterCap" => ContentQ::FilterCap { level: m.number("level")?, mode: m.string("mode")?, over: m.opt_value("override")?.map(|v| Jv::from_value(&v)) },
        "shows" => ContentQ::Shows { level: m.number("level")?, mode: m.string("mode")?, query: m.opt_string("query")?.map(|s| u16s(&s)) },
        "visibleShows" => ContentQ::VisibleShows { level: m.number("level")?, mode: m.string("mode")?, shows: jvs(m.list("shows")?) },
        "feed" => ContentQ::Feed { cap: m.opt_number("cap")?, filter: feed_filter(m.required("filter")?)?, items: jvs(m.list("items")?) },
        "item" => ContentQ::Item { cap: m.opt_number("cap")?, items: jvs(m.list("items")?), id: Jv::from_value(&m.required("id")?) },
        "tables" => ContentQ::Tables,
        "view" => ContentQ::View {
            cap: m.opt_number("cap")?,
            entity: Jv::from_value(&m.required("entity")?),
            seen: m.strings("seen")?.iter().map(|s| u16s(s)).collect(),
            items: jvs(m.list("items")?),
        },
        "upTo" => ContentQ::UpTo { cap: m.opt_number("cap")?, items: jvs(m.list("items")?) },
        other => return Err(format!("world content question: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(q)
}

fn slot(m: &mut Members, k: &str) -> Result<u32, String> {
    let n = m.number(k)?;
    if n.fract() == 0.0 && (0.0..=f64::from(u32::MAX)).contains(&n) {
        Ok(n as u32)
    } else {
        Err(format!("world links: `{k}` is no builder number"))
    }
}

fn links_op(v: Value) -> Result<LinksOp, String> {
    let (op, mut m) = Members::tagged(v, "op", "world links action")?;
    let op = match op.as_str() {
        "setEnabled" => LinksOp::SetEnabled(m.bool("on")?),
        "apply" => LinksOp::Apply(m.opt_value("value")?.unwrap_or(Value::Null)),
        "writeSummary" => LinksOp::WriteSummary(m.string("sources")?),
        "trim" => LinksOp::Trim(m.string("sources")?),
        "build" => LinksOp::Build,
        "lines" => LinksOp::Lines { build: slot(&mut m, "build")?, lines: m.strings("lines")?.iter().map(|s| u16s(s)).collect() },
        "finish" => LinksOp::Finish(slot(&mut m, "build")?),
        "keep" => LinksOp::Keep { build: slot(&mut m, "build")?, source: m.string("source")? },
        "adopt" => LinksOp::Adopt(m.string("table")?),
        "load" => LinksOp::Load { source: m.string("source")?, table: m.string("table")? },
        "drop" => LinksOp::Drop(slot(&mut m, "build")?),
        "clear" => LinksOp::Clear,
        other => return Err(format!("world links action: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(op)
}

fn links_q(v: Value) -> Result<LinksQ, String> {
    let (q, mut m) = Members::tagged(v, "q", "world links question")?;
    let q = match q.as_str() {
        "enabled" => LinksQ::Enabled,
        "summary" => LinksQ::Summary,
        "status" => LinksQ::Status,
        "ageDays" => LinksQ::AgeDays,
        "stale" => LinksQ::Stale,
        "normalize" => LinksQ::Normalize(id(&mut m, "host")?),
        "parseLine" => LinksQ::ParseLine(id(&mut m, "line")?),
        "count" => LinksQ::Count(slot(&mut m, "build")?),
        "has" => LinksQ::Has { build: slot(&mut m, "build")?, host: id(&mut m, "host")? },
        "ready" => LinksQ::Ready,
        "indexed" => LinksQ::Indexed,
        "listed" => LinksQ::Listed(id(&mut m, "hostname")?),
        other => return Err(format!("world links question: unknown variant `{other}`")),
    };
    m.done()?;
    Ok(q)
}

impl<'de> Deserialize<'de> for WorldAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (part, v) = one_part(Value::deserialize(d)?, "world action").map_err(D::Error::custom)?;
        match part.as_str() {
            "store" => store_op(v).map(|(op, palette)| WorldAction::Store { op, palette }).map_err(D::Error::custom),
            "links" => links_op(v).map(WorldAction::Links).map_err(D::Error::custom),
            other => Err(D::Error::custom(format!("world action: unknown variant `{other}`"))),
        }
    }
}

impl<'de> Deserialize<'de> for WorldQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (part, v) = one_part(Value::deserialize(d)?, "world question").map_err(D::Error::custom)?;
        match part.as_str() {
            "store" => store_q(v).map(WorldQuery::Store).map_err(D::Error::custom),
            "content" => content_q(v).map(WorldQuery::Content).map_err(D::Error::custom),
            "links" => links_q(v).map(WorldQuery::Links).map_err(D::Error::custom),
            other => Err(D::Error::custom(format!("world question: unknown variant `{other}`"))),
        }
    }
}

// ── the view model ──────────────────────────────────────────────────────────

/// `null` for NaN (JSON has none; the adapter reads it back as NaN).
fn num(n: f64) -> Value {
    crate::jsv::jv::num_value(n)
}

fn text_or_null(r: Option<Rec>) -> Value {
    r.map(|r| Value::String(rec_text(&r))).unwrap_or(Value::Null)
}

fn indices(v: Vec<usize>) -> Value {
    Value::Array(v.into_iter().map(Value::from).collect())
}

fn cap_of(cap: Option<f64>) -> f64 {
    cap.unwrap_or(f64::NAN)
}

impl World {
    fn store_act(&mut self, cx: &Context, op: StoreOp, palette: Palette) -> Result<Value, CoreError> {
        let mut pots = Pots::new(cx, &palette);
        // The old gradients first: the action runs only when every tone it
        // will need is there (nothing done before that).
        let extra = match &op {
            StoreOp::SaveFilterIn(r) | StoreOp::SaveListIn(r) | StoreOp::SaveFilter(r) | StoreOp::SaveList(r) => vec![r.rec()?],
            _ => Vec::new(),
        };
        let need = pots.missing_tones(&extra);
        if !need.is_empty() {
            return Ok(json!({ "needTones": need }));
        }
        let ret = match op {
            StoreOp::Filters => Value::String(list_text(&pots.list_filters())),
            StoreOp::Lists => Value::String(list_text(&pots.list_lists())),
            StoreOp::ForLater => Value::String(rec_text(&pots.for_later())),
            StoreOp::Seed => {
                pots.seed();
                Value::Null
            }
            StoreOp::SaveFilterIn(r) => Value::Bool(pots.save_filter_in(r.rec()?.as_ref())),
            StoreOp::SaveListIn(r) => Value::Bool(pots.save_list_in(r.rec()?.as_ref())),
            StoreOp::SaveSeenIn(r) => Value::Bool(pots.save_seen_in(r.rec()?.as_ref())),
            StoreOp::SaveSettingsIn(r) => Value::Bool(pots.save_settings_in(r.rec()?.as_ref())),
            StoreOp::RemoveFilterIn { id, deleted_at } => Value::Bool(pots.remove_filter_in(&id, deleted_at.unwrap_or(cx.clock.now() as f64))?),
            StoreOp::RemoveListIn { id, deleted_at } => Value::Bool(pots.remove_list_in(&id, deleted_at.unwrap_or(cx.clock.now() as f64))),
            StoreOp::RemoveSeenIn { id, deleted_at } => Value::Bool(pots.remove_seen_in(&id, deleted_at.unwrap_or(cx.clock.now() as f64))?),
            StoreOp::SaveFilter(r) => text_or_null(pots.save_filter(&r.rec()?.ok_or(CoreError::Refused(store::RECORD_SHAPE))?)),
            StoreOp::SaveList(r) => text_or_null(pots.save_list(&r.rec()?.ok_or(CoreError::Refused(store::RECORD_SHAPE))?)?),
            StoreOp::SaveSettings(r) => text_or_null(pots.save_settings(&r.rec()?.ok_or(CoreError::Refused(store::RECORD_SHAPE))?)),
            StoreOp::AddItem { list, item } => text_or_null(pots.add_item(&list, &item)),
            StoreOp::RemoveItem { list, item } => text_or_null(pots.remove_item(&list, &item)),
            StoreOp::MarkSeen { item } => text_or_null(pots.mark_seen(&item)),
        };
        Ok(json!({ "ret": ret, "events": pots.out.events }))
    }
}

/// A list of overview members as the adapter hands it in (JSON text of an array).
fn sources_of(text: &str) -> Result<Vec<Jv>, CoreError> {
    match Jv::parse(text) {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(CoreError::Format("world links: `sources` is no JSON list".into())),
    }
}

fn table_in(text: &str) -> Result<Vec<u32>, CoreError> {
    links::table_of(text).ok_or_else(|| CoreError::Format("world links: a table is no base64 of u32s".into()))
}

fn events(e: Vec<&'static str>) -> Value {
    Value::Array(e.into_iter().map(Value::from).collect())
}

impl World {
    fn links_act(&mut self, cx: &Context, op: LinksOp) -> Result<Value, CoreError> {
        let l = &mut self.links;
        let (ret, ev) = match op {
            LinksOp::SetEnabled(on) => (Value::Null, links::set_enabled(cx, on)),
            // The device sync's apply: only exactly `true` switches on.
            LinksOp::Apply(v) => (Value::Null, links::set_enabled(cx, v == Value::Bool(true))),
            LinksOp::WriteSummary(t) => (Value::Null, links::write_summary(cx, &sources_of(&t)?)),
            LinksOp::Trim(t) => (Value::Null, links::trim_summary(cx, l, &sources_of(&t)?)),
            LinksOp::Build => (Value::from(l.build()), Vec::new()),
            LinksOp::Lines { build, lines } => (Value::from(l.lines(build, &lines)?), Vec::new()),
            LinksOp::Finish(build) => {
                let (table, count) = l.finish(build)?;
                (json!({ "count": count, "table": links::table_text(table) }), Vec::new())
            }
            LinksOp::Keep { build, source } => {
                l.keep(build, &source)?;
                (Value::Null, Vec::new())
            }
            LinksOp::Adopt(t) => (Value::from(l.adopt(table_in(&t)?)), Vec::new()),
            LinksOp::Load { source, table } => {
                l.load(&source, table_in(&table)?);
                (Value::Null, Vec::new())
            }
            LinksOp::Drop(build) => {
                l.drop_slot(build);
                (Value::Null, Vec::new())
            }
            LinksOp::Clear => {
                l.clear();
                (Value::Null, Vec::new())
            }
        };
        Ok(json!({ "ret": ret, "events": events(ev) }))
    }

    fn links_query(&self, cx: &Context, q: LinksQ) -> Result<Value, CoreError> {
        let l = &self.links;
        let text = |s: Option<U16>| s.map(|s| Value::String(crate::jsv::jv::lossy(&s))).unwrap_or(Value::Null);
        Ok(match q {
            LinksQ::Enabled => Value::Bool(links::enabled(cx)),
            LinksQ::Summary => Value::String(Jv::Arr(links::summary(cx)).text()),
            LinksQ::Status => links::status(cx),
            LinksQ::AgeDays => links::age_days(cx).map(num).unwrap_or(Value::Null),
            LinksQ::Stale => Value::Bool(links::stale(cx)),
            LinksQ::Normalize(h) => text(Some(links::normalize_host(&h))),
            LinksQ::ParseLine(line) => text(links::parse_host_line(&line)),
            LinksQ::Count(build) => Value::from(l.count(build)?),
            LinksQ::Has { build, host } => Value::Bool(l.has(build, &host)?),
            LinksQ::Ready => Value::Bool(l.ready()),
            LinksQ::Indexed => Value::Array(l.indexed().into_iter().map(Value::String).collect()),
            LinksQ::Listed(h) => Value::Bool(l.listed(&h)),
        })
    }
}

impl ViewModel for World {
    const CARD: Card = Card::World;
    /// Everything of the world comes through its questions and actions; the
    /// read model is empty (the pots may need a migration write on read).
    type Read = Map<String, Value>;
    type Action = WorldAction;
    type Query = WorldQuery;
    type Done = Value;

    fn read(&self, _cx: &Context) -> Result<Map<String, Value>, CoreError> {
        Ok(Map::new())
    }

    fn query(&self, cx: &Context, q: WorldQuery) -> Result<Value, CoreError> {
        Ok(match q {
            WorldQuery::Store(q) => {
                let palette = Palette::default();
                let pots = Pots::new(cx, &palette);
                match q {
                    StoreQ::Seen => Value::String(list_text(&pots.list_seen())),
                    StoreQ::Settings => Value::String(rec_text(&pots.load_settings())),
                    StoreQ::NormalizeFilter(r) => text_or_null(store::normalize_filter(r.rec()?.as_ref())),
                    StoreQ::NormalizeList(r) => text_or_null(store::normalize_list(r.rec()?.as_ref())),
                    StoreQ::Defaults => json!({
                        "forLater": rec_text(&store::for_later_list()),
                        "myHouses": rec_text(&store::my_houses_list()),
                        "examples": list_text(&store::example_filters()),
                        "settings": rec_text(&store::default_settings()),
                        "limits": [store::WORLD_NAME_MAX, store::WORLD_KEYWORD_MAX, store::WORLD_KEYWORDS_MAX],
                    }),
                }
            }
            WorldQuery::Content(q) => match q {
                ContentQ::Cap { level, mode } => num(content::account_cap(level, &mode)),
                ContentQ::FilterCap { level, mode, over } => num(content::filter_cap(content::account_cap(level, &mode), over.as_ref())),
                ContentQ::Shows { level, mode, query } => indices(content::shows(content::account_cap(level, &mode), query.as_deref())),
                ContentQ::VisibleShows { level, mode, shows } => indices(content::visible_shows(content::account_cap(level, &mode), &shows)),
                ContentQ::Feed { cap, filter, items } => indices(content::feed(cap_of(cap), &filter, &items)),
                ContentQ::Item { cap, items, id } => content::item(cap_of(cap), &items, &id).map(Value::from).unwrap_or(Value::Null),
                ContentQ::Tables => {
                    let (b, c, s) = content::tables();
                    json!({ "broadcasters": b, "categories": c, "shows": s })
                }
                ContentQ::View { cap, entity, seen, items } => indices(content::view(cap_of(cap), &entity, &seen, &items)?),
                ContentQ::UpTo { cap, items } => indices(content::up_to(cap_of(cap), &items)),
            },
            WorldQuery::Links(q) => self.links_query(cx, q)?,
        })
    }

    fn act(&mut self, cx: &Context, action: WorldAction) -> Result<Value, CoreError> {
        let done = match action {
            WorldAction::Store { op, palette } => self.store_act(cx, op, palette)?,
            WorldAction::Links(op) => self.links_act(cx, op)?,
        };
        if done.get("events").and_then(Value::as_array).is_some_and(|e| !e.is_empty()) {
            cx.changes.changed(Card::World);
        }
        Ok(done)
    }
}

/// A member of a record (tests).
pub fn member<'a>(r: &'a Rec, k: &str) -> Option<&'a Jv> {
    get(r, k)
}
