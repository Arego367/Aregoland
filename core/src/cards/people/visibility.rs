//! The profile visibility per field (card 4 Menschen-Einstellungen, 367a,
//! 1685, 2943, 4936q, 4988; 4458i), moved into the core from
//! `src/app/lib/privacy-visibility.ts`: which contact categories see the
//! personal data, the address, the contact details, the social links.
//!
//! * **Defaults (4936q):** every field „Alle Kontakte"; a stored choice is
//!   read over them, member by member.
//! * **The first sync (1685):** per field the stricter level wins
//!   (`none` < `custom` < `all`); two custom lists meet (only who is on both);
//!   never more shown than before. After a sync — or with nothing set here —
//!   the incoming value is taken; a field it says nothing about keeps the
//!   local one; a value equal to the stored one writes nothing.
//! * **Per recipient (2943):** `all` yes, `custom` only on a shared category,
//!   anything else no (unreadable = no — rather too little than too much).
//!
//! What stays on the web: the change event, the key declarations, the lists
//! of fields and the new-contact categories (declarations equal to
//! the core's: change both together).

use serde_json::{json, Value};

use super::js;
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

const FIELDS: [&str; 4] = ["personal", "address", "contact", "social"];
pub const SENT: [&str; 1] = ["personal"];
pub const NEW_CONTACT_CATEGORIES: [&str; 1] = ["friends"];

#[derive(Debug, Clone)]
pub enum Query {
    Consts {},
    /// `loadPrivacyVisibility()` and `readPrivacyVisibilitySetting()`.
    Load {},
    Merge { a: String, b: String },
    /// `isFieldVisibleTo(field, categories, vis?)` — `vis` JSON text, `null` = the stored one.
    Visible { field: String, categories: String, vis: String },
}

#[derive(Debug, Clone)]
pub enum Action {
    Save { next: String },
    /// `internalApplyPrivacyVisibility(value)`: `{changed}` — the web sends the event.
    Apply { value: String },
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    Ok(match q {
        "consts" => Query::Consts {},
        "load" => Query::Load {},
        "merge" => Query::Merge { a: m.string("a")?, b: m.string("b")? },
        "visible" => Query::Visible { field: m.string("field")?, categories: m.string("categories")?, vis: m.string("vis")? },
        other => return Err(format!("people query: unknown variant `visibility.{other}`")),
    })
}

pub fn action_of(op: &str, m: &mut Members) -> Result<Action, String> {
    Ok(match op {
        "save" => Action::Save { next: m.string("next")? },
        "apply" => Action::Apply { value: m.string("value")? },
        other => return Err(format!("people action: unknown variant `visibility.{other}`")),
    })
}

fn defaults() -> JsObject<Jv> {
    let mut o = Jv::obj();
    for f in FIELDS {
        o.set(f, Jv::s("all"));
    }
    o
}

/// `{...DEFAULTS, ...JSON.parse(readLocal(key) ?? "{}")}`, the defaults where it throws.
pub fn load(cx: &Context) -> Jv {
    let raw = js::read(cx, &keys::AREGOLAND_PRIVACY_VISIBILITY).unwrap_or_else(|| "{}".into());
    let Some(parsed) = js::parse_stored(&raw) else { return Jv::Obj(defaults()) };
    let mut o = defaults();
    for (k, v) in parsed.spread().iter() {
        o.set(k, v.clone());
    }
    Jv::Obj(o)
}

fn setting(cx: &Context) -> Jv {
    if js::read(cx, &keys::AREGOLAND_PRIVACY_VISIBILITY).is_none() {
        Jv::Null
    } else {
        load(cx)
    }
}

fn rank(v: Option<&Jv>) -> Option<u8> {
    match v {
        Some(x) if x.is_str("none") => Some(0),
        Some(x) if x.is_str("custom") => Some(1),
        Some(x) if x.is_str("all") => Some(2),
        _ => None,
    }
}

/// `(x ?? [])` as a list to filter: `null`/`undefined` none, a list its items; anything else has no `filter`.
fn cats_list(v: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(Jv::Arr(a)) => Ok(a.clone()),
        Some(_) => Err(js::type_err()),
    }
}

/// `new Set(x ?? [])`: a list's items, a text's characters; a number or object is not iterable.
fn cats_set(v: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(x @ (Jv::Arr(_) | Jv::Str(_))) => x.iterate(),
        Some(_) => Err(js::type_err()),
    }
}

/// `{k: undefined}` keeps its place but JSON leaves it out: here, a member set to `None` goes.
fn put(o: &mut JsObject<Jv>, k: &str, v: Option<&Jv>) {
    match v {
        Some(x) => o.set(k, x.clone()),
        None => {
            o.remove(k);
        }
    }
}

pub fn merge(a: &Jv, b: &Jv) -> Result<Jv, CoreError> {
    let mut out = a.spread();
    for f in FIELDS {
        let cats = format!("{f}Cats");
        let (la, lb) = (js::prop(Some(a), f)?, js::prop(Some(b), f)?);
        if la.is_some_and(|x| x.is_str("custom")) && lb.is_some_and(|x| x.is_str("custom")) {
            let in_b = cats_set(b.get(&cats))?;
            out.set(f, Jv::s("custom"));
            let kept: Vec<Jv> = cats_list(a.get(&cats))?.into_iter().filter(|c| in_b.iter().any(|x| js::same(Some(x), Some(c)))).collect();
            out.set(&cats, Jv::Arr(kept));
        } else if matches!((rank(la), rank(lb)), (Some(x), Some(y)) if x <= y) {
            put(&mut out, f, la);
            put(&mut out, &cats, a.get(&cats));
        } else {
            put(&mut out, f, lb);
            put(&mut out, &cats, b.get(&cats));
        }
    }
    Ok(Jv::Obj(out))
}

fn read_incoming(value: &Jv, local: &Jv) -> Option<Jv> {
    if !value.truthy() || !matches!(value, Jv::Obj(_) | Jv::Arr(_)) {
        return None;
    }
    let mut out = local.spread();
    for f in FIELDS {
        if let Some(l) = value.get(f).filter(|l| rank(Some(l)).is_some()) {
            out.set(f, l.clone());
        }
        let cats = format!("{f}Cats");
        if let Some(Jv::Arr(c)) = value.get(&cats) {
            out.set(&cats, Jv::Arr(c.iter().filter(|x| matches!(x, Jv::Str(_))).cloned().collect()));
        }
    }
    Some(Jv::Obj(out))
}

pub fn visible(vis: &Jv, field: &str, categories: &[Jv]) -> Result<bool, CoreError> {
    let level = js::prop(Some(vis), field)?;
    if level.is_some_and(|l| l.is_str("all")) {
        return Ok(true);
    }
    if !level.is_some_and(|l| l.is_str("custom")) {
        return Ok(false);
    }
    let allowed = match vis.get(&format!("{field}Cats")) {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(x) => x.clone(),
    };
    for c in categories {
        if js::includes(&allowed, Some(c))? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn strs(v: &[&str]) -> Jv {
    Jv::Arr(v.iter().map(|s| Jv::s(s)).collect())
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Consts {} => {
            let mut o = Jv::obj();
            o.set("fields", strs(&FIELDS));
            o.set("sent", strs(&SENT));
            o.set("newCats", strs(&NEW_CONTACT_CATEGORIES));
            json!(Jv::Obj(o).text())
        }
        Query::Load {} => {
            let mut o = Jv::obj();
            o.set("vis", load(cx));
            o.set("setting", setting(cx));
            json!(Jv::Obj(o).text())
        }
        Query::Merge { a, b } => json!(merge(&js::parse(&a)?, &js::parse(&b)?)?.text()),
        Query::Visible { field, categories, vis } => {
            let v = match js::parse(&vis)? {
                Jv::Null => load(cx),
                v => v,
            };
            let Jv::Arr(cats) = js::parse(&categories)? else { return Err(CoreError::Format("visibility: the categories are no list".into())) };
            json!(visible(&v, &field, &cats)?)
        }
    })
}

pub fn act(cx: &Context, a: Action) -> Result<Value, CoreError> {
    Ok(match a {
        Action::Save { next } => json!({ "ok": js::write(cx, &keys::AREGOLAND_PRIVACY_VISIBILITY, &js::parse(&next)?.text()) }),
        Action::Apply { value } => {
            let local = load(cx);
            let Some(incoming) = read_incoming(&js::parse(&value)?, &local) else { return Ok(json!({ "changed": false })) };
            let ever = js::read(cx, &keys::AREGOLAND_APP_SETTING_AT_PRIVACY_VISIBILITY).is_some_and(|v| !v.is_empty());
            let next = if ever || matches!(setting(cx), Jv::Null) { incoming } else { merge(&local, &incoming)? };
            if next.text() == setting(cx).text() {
                return Ok(json!({ "changed": false }));
            }
            js::write(cx, &keys::AREGOLAND_PRIVACY_VISIBILITY, &next.text());
            json!({ "changed": true })
        }
    })
}
