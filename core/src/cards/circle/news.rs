//! „What is new" in the Kreis (card 11 11.51, 3454), moved into the core
//! from `src/app/lib/kreis-news.ts` (3642x). The web file is an adapter over
//! this since; it keeps the events, the notice text and the receivers.
//!
//! Aras got „Neues im Kreis", tapped it, and found a Kreis in which nothing
//! said what was new or where. The wake-up is content-free — it cannot carry
//! the group (iron rule, `notification-target.ts`). So the device itself
//! notes, the moment a member's content is filed here, WHICH group got WHAT,
//! and the Kreis shows it until the person has looked: a „Neu" on the
//! group's row, and inside the group window on each area that changed.
//!
//! A place is a group id, or `kids` for the children window (pocket money,
//! family points). Only what another person did counts — the receivers note
//! only a stand that is really new on this device.
//!
//! The record `aregoland_kreis_news` (stays on the device: every device
//! receives the content itself and the person looks on each device
//! separately) is `{ <place>: { at, areas } }`, written the way
//! `JSON.stringify` writes the object the web code held — JavaScript's member
//! order, and its quirks for names `Object.prototype` already has (see
//! [`Slot`]).

use std::cmp::Ordering;

use serde::Serialize;
use serde_json::{json, Value};

use crate::doors::keys;
use crate::js::{js_num, JsObject};
use crate::jsv::jv::{u16s, write_str, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The children window — not a group, but a place in the Kreis of its own.
pub const KIDS: &str = "kids";

/// The areas a „Neu" can stand on; the group ones are the area keys of 11.17.
pub const AREAS: [&str; 12] = [
    "moments", "pinboard", "bring", "food", "polls", "timetable", "costs", "budget", "points", "areas", "pocketMoney", "rewards",
];

/// The rule a JavaScript `TypeError` of the web code is refused under.
pub const TYPE_ERROR: &str = "kreis-news-type-error";

fn area_of(v: &Value) -> Option<&'static str> {
    let s = v.as_str()?;
    AREAS.iter().copied().find(|a| *a == s)
}

fn area_of_jv(v: &Jv) -> Option<&'static str> {
    AREAS.iter().copied().find(|a| v.is_str(a))
}

/// One place's news: when the newest of it arrived here (this device's
/// clock, as the caller gave it) and what is new, in arrival order, each once.
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub at: f64,
    pub areas: Vec<&'static str>,
}

impl Entry {
    fn write(&self, out: &mut String) {
        out.push_str("{\"at\":");
        out.push_str(&js_num(self.at));
        out.push_str(",\"areas\":[");
        for (i, a) in self.areas.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            write_str(&u16s(a), out);
        }
        out.push_str("]}");
    }
}

/// The names every JavaScript object answers through `Object.prototype`.
/// Looking one up in the loaded record finds a function, never an entry.
const OBJECT_PROTO_NAMES: [&str; 12] = [
    "constructor",
    "__defineGetter__",
    "__defineSetter__",
    "hasOwnProperty",
    "__lookupGetter__",
    "__lookupSetter__",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toString",
    "valueOf",
    "__proto__",
    "toLocaleString",
];

/// The record as `loadKreisNews` builds it: the places as own members, in
/// JavaScript's member order. A stored place named `__proto__` is no member:
/// `out["__proto__"] = entry` sets the object's prototype instead — it is
/// never written back, but a later lookup of `__proto__`, `at` or `areas`
/// finds it (or what it carries).
#[derive(Debug, Default)]
pub struct Loaded {
    pub own: JsObject<Entry>,
    proto: Option<Entry>,
}

/// What `all[key]` finds in the loaded record.
enum Slot {
    Missing,
    /// An entry: an own place, or the prototype set by a stored `__proto__`.
    Entry(Entry, bool),
    /// Something truthy that is no entry (a function of `Object.prototype`,
    /// or the prototype entry's `at` / `areas`): `.areas` is `undefined`.
    Other,
}

impl Loaded {
    fn slot(&self, key: &str) -> Slot {
        if let Some(e) = self.own.get(key) {
            return Slot::Entry(e.clone(), true);
        }
        if key == "__proto__" {
            return match &self.proto {
                Some(e) => Slot::Entry(e.clone(), false),
                None => Slot::Other,
            };
        }
        if self.proto.is_some() && (key == "at" || key == "areas") {
            return Slot::Other;
        }
        if OBJECT_PROTO_NAMES.contains(&key) {
            return Slot::Other;
        }
        Slot::Missing
    }

    /// `all[key] = entry`.
    fn assign(&mut self, key: &str, e: Entry) {
        if key == "__proto__" {
            self.proto = Some(e);
        } else {
            self.own.set(key, e);
        }
    }

    /// `JSON.stringify(all)` — the own members only.
    pub fn text(&self) -> String {
        let mut out = String::from("{");
        for (i, (k, e)) in self.own.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            write_str(&u16s(k), &mut out);
            out.push(':');
            e.write(&mut out);
        }
        out.push('}');
        out
    }

    /// The places, newest first; equal times keep their member order (a
    /// stable sort, as `Array.prototype.sort`).
    pub fn keys(&self) -> Vec<String> {
        let mut list: Vec<(&str, f64)> = self.own.iter().map(|(k, e)| (k, e.at)).collect();
        list.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal));
        list.into_iter().map(|(k, _)| k.to_string()).collect()
    }
}

/// `loadKreisNews`: whatever lies there, read the way the web code read it —
/// broken JSON, JSON that is no plain object, places without a numeric `at`
/// or an `areas` list, unknown areas: all dropped; areas once each.
pub fn load(cx: &Context) -> Loaded {
    let mut out = Loaded::default();
    let raw = cx.store.get(&keys::AREGOLAND_KREIS_NEWS).ok().flatten();
    let Some(raw) = raw.filter(|r| !r.is_empty()) else { return out };
    let Some(Jv::Obj(parsed)) = std::str::from_utf8(&raw).ok().and_then(Jv::parse) else { return out };
    for (key, value) in parsed.iter() {
        if key.is_empty() {
            continue;
        }
        // `!v`, `typeof v.at !== "number"`, `!Array.isArray(v.areas)`: only an
        // object passes (a string's `at` is a function, a number has none).
        let Jv::Obj(v) = value else { continue };
        let (Some(Jv::Num(at)), Some(Jv::Arr(list))) = (v.get("at"), v.get("areas")) else { continue };
        let mut areas: Vec<&'static str> = Vec::new();
        for a in list.iter().filter_map(area_of_jv) {
            if !areas.contains(&a) {
                areas.push(a);
            }
        }
        if !areas.is_empty() {
            out.assign(key, Entry { at: *at, areas });
        }
    }
    out
}

fn save(cx: &Context, all: &Loaded) {
    // The write's answer is not read (as before): a refused write lies on
    // the store's shelf, which the next read sees.
    let _ = cx.store.put(&keys::AREGOLAND_KREIS_NEWS, all.text().as_bytes());
}

/// The news part: what lives only while the app runs.
#[derive(Debug, Default)]
pub struct News {
    /// The place the person has open right now (a group id, [`KIDS`] or
    /// none). Set by the Kreis while a window stands; news for it is shown
    /// live and not stored.
    viewing: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsRead {
    pub keys: Vec<String>,
    pub viewing: Option<String>,
}

#[derive(Debug, Clone)]
pub enum NewsAction {
    /// `noteKreisNews(key, area, now)`; `visible` is the page's
    /// `document.visibilityState === "visible"`.
    Note { key: String, area: Value, now: f64, visible: bool },
    /// `setKreisNewsViewing(key)`.
    Viewing { key: Option<String> },
    /// `takeKreisNews(key)`.
    Take { key: String },
    /// `pruneKreisNews(existing)`.
    Prune { keep: Vec<String> },
}

#[derive(Debug, Clone)]
pub enum NewsQuery {
    /// `loadKreisNews()` as its JSON text (the member order is the answer).
    Load,
    /// `kreisNewsKeys()`.
    Keys,
    /// `isKreisNewsArea(value)`.
    IsArea { value: Value },
}

fn strings(list: Vec<Value>, what: &str) -> Result<Vec<String>, String> {
    list.into_iter().map(|v| v.as_str().map(str::to_string).ok_or_else(|| format!("{what}: no string"))).collect()
}

impl NewsAction {
    pub fn parse(v: Value) -> Result<NewsAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "news action")?;
        let a = match op.as_str() {
            "note" => {
                let key = m.string("key")?;
                let area = m.value("area").unwrap_or(Value::Null);
                let now = m.number("now")?;
                let visible = m.bool("visible")?;
                NewsAction::Note { key, area, now, visible }
            }
            "viewing" => NewsAction::Viewing { key: m.opt_string("key")? },
            "take" => NewsAction::Take { key: m.string("key")? },
            "prune" => NewsAction::Prune { keep: strings(m.list("keep")?, "news prune: keep")? },
            other => return Err(format!("news action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl NewsQuery {
    pub fn parse(v: Value) -> Result<NewsQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "news question")?;
        let q = match q.as_str() {
            "load" => NewsQuery::Load,
            "keys" => NewsQuery::Keys,
            "isArea" => NewsQuery::IsArea { value: m.value("value").unwrap_or(Value::Null) },
            other => return Err(format!("news question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

impl News {
    pub fn read(&self, cx: &Context) -> Result<NewsRead, CoreError> {
        Ok(NewsRead { keys: load(cx).keys(), viewing: self.viewing.clone() })
    }

    pub fn query(&self, cx: &Context, q: NewsQuery) -> Result<Value, CoreError> {
        Ok(match q {
            NewsQuery::Load => Value::String(load(cx).text()),
            NewsQuery::Keys => json!(load(cx).keys()),
            NewsQuery::IsArea { value } => Value::Bool(area_of(&value).is_some()),
        })
    }

    /// Every answer says whether the record was written (`saved`): the web
    /// fires its change event exactly then, as `save` did.
    pub fn act(&mut self, cx: &Context, a: NewsAction) -> Result<Value, CoreError> {
        match a {
            NewsAction::Note { key, area, now, visible } => self.note(cx, &key, &area, now, visible),
            NewsAction::Viewing { key } => {
                self.viewing = key;
                Ok(Value::Null)
            }
            NewsAction::Take { key } => Ok(take(cx, &key)),
            NewsAction::Prune { keep } => Ok(prune(cx, &keep)),
        }
    }

    /// Note that a member's content for `key` arrived. `stored` when it was
    /// stored as unseen; `live` when the person is looking at that place
    /// already (the web announces it to the open window instead).
    fn note(&self, cx: &Context, key: &str, area: &Value, now: f64, visible: bool) -> Result<Value, CoreError> {
        let Some(area) = area_of(area).filter(|_| !key.is_empty()) else {
            return Ok(json!({ "stored": false, "live": false, "saved": false }));
        };
        // Looking means the window stands AND the app is in front; news that
        // comes while the phone lies in the pocket is stored like any other.
        if self.viewing.as_deref() == Some(key) && visible {
            return Ok(json!({ "stored": false, "live": true, "saved": false }));
        }
        let mut all = load(cx);
        let mut areas: Vec<&'static str> = match all.slot(key) {
            Slot::Missing => Vec::new(),
            Slot::Entry(e, _) => e.areas.into_iter().filter(|a| *a != area).collect(),
            // `before.areas.filter` on `undefined`.
            Slot::Other => return Err(CoreError::Refused(TYPE_ERROR)),
        };
        areas.push(area);
        all.assign(key, Entry { at: now, areas });
        save(cx, &all);
        Ok(json!({ "stored": true, "live": false, "saved": true }))
    }
}

/// The person opened `key`: hand over what was new there and clear it.
/// `areas` is `null` where the web code handed over `undefined` (a name of
/// `Object.prototype`, see [`Slot`]).
fn take(cx: &Context, key: &str) -> Value {
    let mut all = load(cx);
    match all.slot(key) {
        Slot::Missing => json!({ "areas": [], "saved": false }),
        Slot::Entry(e, own) => {
            if own {
                all.own.remove(key);
            }
            save(cx, &all);
            json!({ "areas": e.areas, "saved": true })
        }
        Slot::Other => {
            save(cx, &all);
            json!({ "areas": null, "saved": true })
        }
    }
}

/// Drop the news of places that no longer exist here (group removed, left).
fn prune(cx: &Context, keep: &[String]) -> Value {
    let mut all = load(cx);
    let before = all.own.len();
    all.own.retain(|k, _| keep.iter().any(|x| x == k));
    let changed = all.own.len() != before;
    if changed {
        save(cx, &all);
    }
    json!({ "saved": changed })
}
