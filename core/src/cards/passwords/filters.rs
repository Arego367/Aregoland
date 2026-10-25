//! The vault's filters (597cl, block 0.1.108; web
//! `src/app/lib/passwords/vault-filters.ts`).
//!
//! Built-in filters: Alle, Passwörter, 2FA-Codes, Passkeys, Karten, Tickets —
//! each but „Alle" can be taken out of the menu (`aregoland_vault_filter_menu`,
//! value pot `setting_vault_filter_menu`). Own filters: a name and the ids of
//! the entries picked by hand (`aregoland_vault_filters`, pot `vault_filter`).
//! Deleting a filter keeps its entries. Every writer writes first and answers
//! only what was written (P16); the web adapter mirrors and fires the events.
//!
//! Which entries a built-in filter shows over the entries and the cards is the
//! entries' and the cards' own rule (`entries` count, `cards` sections); the
//! search over names stays on the web (ICU, card 13 13.12).

use serde::Serialize;
use serde_json::{json, Value};

use super::rows::{self, is_str, same_id};
use crate::doors::keys;
use crate::js::{iso, JsObject};
use crate::jsv::jv::{type_error, Jv};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// 597cu: „Passkeys" after „2FA-Codes", as the template draws it.
pub const BUILTIN_FILTERS: [&str; 6] = ["all", "passwords", "codes", "passkeys", "cards", "tickets"];
pub const MAX_NAME: usize = 60;
pub const MAX_ENTRIES: usize = 5000;

#[derive(Debug, Default)]
pub struct Filters;

#[derive(Debug, Clone)]
pub enum FiltersAction {
    Add { input: Option<String>, id: Option<String> },
    Update { id: Option<String>, input: Option<String> },
    Remove { id: Option<String> },
    /// `setBuiltinInMenu(filter, shown)`.
    Menu { filter: Option<String>, shown: bool },
    /// The menu as another device sent it (the value pot's `apply`).
    MenuApply { value: Option<String> },
}

#[derive(Debug, Clone)]
pub enum FiltersQuery {
    List {},
    Menu {},
    Usable { input: Option<String> },
    IsFilter { value: Option<String> },
    IsBuiltin { value: Option<String> },
    Live { entry_ids: Option<String>, existing: Option<String> },
    Constants {},
}

impl FiltersAction {
    pub fn from_json(v: Value) -> Result<FiltersAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "filters action")?;
        let a = match op.as_str() {
            "add" => FiltersAction::Add { input: m.opt_string("input")?, id: m.opt_string("id")? },
            "update" => FiltersAction::Update { id: m.opt_string("id")?, input: m.opt_string("input")? },
            "remove" => FiltersAction::Remove { id: m.opt_string("id")? },
            "menu" => FiltersAction::Menu { filter: m.opt_string("filter")?, shown: m.bool("shown")? },
            "menuApply" => FiltersAction::MenuApply { value: m.opt_string("value")? },
            other => return Err(format!("filters action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl FiltersQuery {
    pub fn from_json(v: Value) -> Result<FiltersQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "filters query")?;
        let q = match q.as_str() {
            "list" => FiltersQuery::List {},
            "menu" => FiltersQuery::Menu {},
            "usable" => FiltersQuery::Usable { input: m.opt_string("input")? },
            "isFilter" => FiltersQuery::IsFilter { value: m.opt_string("value")? },
            "isBuiltin" => FiltersQuery::IsBuiltin { value: m.opt_string("value")? },
            "live" => FiltersQuery::Live { entry_ids: m.opt_string("entryIds")?, existing: m.opt_string("existing")? },
            "constants" => FiltersQuery::Constants {},
            other => return Err(format!("filters query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct MenuWritten {
    /// `writeMenu`'s answer: the store took it.
    pub ok: bool,
    /// The menu was written (its event goes out then, landed or not).
    pub wrote: bool,
}

fn value(t: &Option<String>) -> Result<Option<Jv>, CoreError> {
    rows::value(t, "filters")
}

/// `isBuiltinFilter`.
pub fn is_builtin(v: Option<&Jv>) -> bool {
    v.is_some_and(|v| BUILTIN_FILTERS.iter().any(|f| v.is_str(f)))
}

/// `isVaultFilter`.
pub fn is_filter(v: Option<&Jv>) -> bool {
    let Some(Jv::Obj(f)) = v else { return false };
    is_str(f.get("id"))
        && matches!(f.get("name"), Some(Jv::Str(n)) if !trim(n).is_empty())
        && matches!(f.get("entryIds"), Some(Jv::Arr(ids)) if ids.len() <= MAX_ENTRIES && ids.iter().all(|x| matches!(x, Jv::Str(_))))
        && is_str(f.get("createdAt"))
        && is_str(f.get("updatedAt"))
}

/// SameValueZero, as a `Set` keeps one of each: objects and arrays are never
/// the same (two parsed values never share one), NaN is NaN.
fn same_value_zero(a: &Jv, b: &Jv) -> bool {
    match (a, b) {
        (Jv::Num(x), Jv::Num(y)) => x == y || (x.is_nan() && y.is_nan()),
        (Jv::Arr(_) | Jv::Obj(_), _) => false,
        _ => a == b,
    }
}

/// `[...new Set(items)]`.
fn unique(items: Vec<Jv>) -> Vec<Jv> {
    let mut out: Vec<Jv> = Vec::with_capacity(items.len());
    for v in items {
        if !out.iter().any(|o| same_value_zero(o, &v)) {
            out.push(v);
        }
    }
    out
}

/// `new Set(v)`: nothing for `undefined`/`null`, an array's elements, a
/// string's code points; anything else is not iterable.
fn set_source(v: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(Vec::new()),
        Some(v) => v.iterate().map_err(|_| type_error("object is not iterable (cannot read property Symbol(Symbol.iterator))")),
    }
}

/// `clean`: the name trimmed and cut to 60 units, the picked ids once each, at most 5000.
fn clean(input: Option<&Jv>) -> Result<Option<JsObject<Jv>>, CoreError> {
    let Some(input) = input else { return Err(type_error("Cannot read properties of undefined (reading 'name')")) };
    let name = match input.prop("name")? {
        Some(Jv::Str(s)) => {
            let t = trim(s);
            t[..t.len().min(MAX_NAME)].to_vec()
        }
        None => return Err(type_error("Cannot read properties of undefined (reading 'trim')")),
        Some(Jv::Null) => return Err(type_error("Cannot read properties of null (reading 'trim')")),
        Some(_) => return Err(type_error("input.name.trim is not a function")),
    };
    if name.is_empty() {
        return Ok(None);
    }
    let mut ids = unique(set_source(input.prop("entryIds")?)?);
    ids.truncate(MAX_ENTRIES);
    let mut out = JsObject::new();
    out.set("name", Jv::Str(name));
    out.set("entryIds", Jv::Arr(ids));
    Ok(Some(out))
}

/// `loadVaultFilters`.
pub fn load(cx: &Context) -> Result<Vec<Jv>, CoreError> {
    rows::load(cx, &keys::AREGOLAND_VAULT_FILTERS, |f| is_filter(Some(f)))
}

fn save(cx: &Context, all: &[Jv]) -> bool {
    rows::save(cx, &keys::AREGOLAND_VAULT_FILTERS, &Jv::Arr(all.to_vec()))
}

// ── the menu ────────────────────────────────────────────────────────────────

/// `normalizeMenu`: the hidden built-in filters, once each, „Alle" never.
fn normalize_menu(v: Option<&Jv>) -> Vec<Jv> {
    let hidden = match v {
        Some(Jv::Obj(o)) => match o.get("hidden") {
            Some(Jv::Arr(h)) => h.clone(),
            _ => Vec::new(),
        },
        _ => Vec::new(),
    };
    unique(hidden.into_iter().filter(|h| is_builtin(Some(h)) && !h.is_str("all")).collect())
}

fn menu_of(hidden: Vec<Jv>) -> Jv {
    let mut o = JsObject::new();
    o.set("hidden", Jv::Arr(hidden));
    Jv::Obj(o)
}

/// `loadFilterMenu`: broken or missing text reads as nothing hidden.
pub fn load_menu(cx: &Context) -> Result<Vec<Jv>, CoreError> {
    let raw = rows::raw(cx, &keys::AREGOLAND_VAULT_FILTER_MENU)?;
    Ok(match Jv::parse(raw.as_deref().unwrap_or("null")) {
        Some(v) => normalize_menu(Some(&v)),
        None => Vec::new(),
    })
}

fn write_menu(cx: &Context, hidden: Vec<Jv>) -> (Value, bool) {
    let ok = rows::save(cx, &keys::AREGOLAND_VAULT_FILTER_MENU, &menu_of(hidden));
    (rows::done(MenuWritten { ok, wrote: true }), true)
}

impl Filters {
    pub fn read(&self, cx: &Context) -> Result<String, CoreError> {
        Ok(Jv::Arr(load(cx)?).text())
    }

    pub fn query(&self, cx: &Context, q: FiltersQuery) -> Result<Value, CoreError> {
        Ok(match q {
            FiltersQuery::List {} => json!({ "text": self.read(cx)? }),
            FiltersQuery::Menu {} => json!({ "text": menu_of(load_menu(cx)?).text() }),
            FiltersQuery::Usable { input } => json!(clean(value(&input)?.as_ref())?.is_some()),
            FiltersQuery::IsFilter { value: v } => json!(is_filter(value(&v)?.as_ref())),
            FiltersQuery::IsBuiltin { value: v } => json!(is_builtin(value(&v)?.as_ref())),
            FiltersQuery::Live { entry_ids, existing } => {
                let ids = rows::list(&entry_ids, "filters")?;
                let existing = rows::list(&existing, "filters")?;
                json!(ids.iter().filter(|id| existing.iter().any(|e| same_value_zero(e, id))).count())
            }
            FiltersQuery::Constants {} => json!({ "builtin": BUILTIN_FILTERS }),
        })
    }

    /// Runs one writer; `true` in the second place when the store was written.
    pub fn act(&mut self, cx: &Context, a: FiltersAction) -> Result<(Value, bool), CoreError> {
        match a {
            FiltersAction::Add { input, id } => {
                let Some(fields) = clean(value(&input)?.as_ref())? else { return Ok(rows::saved(None, false)) };
                let id = value(&id)?.ok_or_else(|| CoreError::Format("filters add: no id".into()))?;
                let mut all = load(cx)?;
                let now = Jv::s(&iso(cx.clock.now()));
                let mut f = fields;
                f.set("id", id);
                f.set("createdAt", now.clone());
                f.set("updatedAt", now);
                let filter = Jv::Obj(f);
                all.push(filter.clone());
                let ok = save(cx, &all);
                Ok(rows::saved(ok.then_some(&filter), true))
            }
            FiltersAction::Update { id, input } => {
                let Some(fields) = clean(value(&input)?.as_ref())? else { return Ok(rows::saved(None, false)) };
                let id = value(&id)?;
                let mut all = load(cx)?;
                let Some(idx) = all.iter().position(|f| same_id(f, id.as_ref())) else { return Ok(rows::saved(None, false)) };
                let mut f = fields;
                f.set("id", id.clone().unwrap_or(Jv::Null));
                f.set("createdAt", all[idx].get("createdAt").cloned().unwrap_or(Jv::Null));
                f.set("updatedAt", Jv::s(&iso(cx.clock.now())));
                let next = Jv::Obj(f);
                all[idx] = next.clone();
                let ok = save(cx, &all);
                Ok(rows::saved(ok.then_some(&next), true))
            }
            FiltersAction::Remove { id } => {
                let id = value(&id)?;
                let before = load(cx)?;
                let n = before.len();
                let all: Vec<Jv> = before.into_iter().filter(|f| !same_id(f, id.as_ref())).collect();
                if all.len() == n {
                    return Ok(rows::removed(false, false));
                }
                let ok = save(cx, &all);
                Ok(rows::removed(ok, true))
            }
            FiltersAction::Menu { filter, shown } => {
                let filter = value(&filter)?.unwrap_or(Jv::Null);
                if filter.is_str("all") {
                    return Ok((rows::done(MenuWritten { ok: true, wrote: false }), false));
                }
                let hidden = load_menu(cx)?;
                let hidden = if shown {
                    hidden.into_iter().filter(|h| !h.strict_eq(&filter)).collect()
                } else {
                    let mut h = hidden;
                    h.push(filter);
                    unique(h)
                };
                Ok(write_menu(cx, hidden))
            }
            FiltersAction::MenuApply { value: v } => {
                let v = value(&v)?;
                // Like every writer: a menu that does not open is not written over.
                rows::raw(cx, &keys::AREGOLAND_VAULT_FILTER_MENU)?;
                Ok(write_menu(cx, normalize_menu(v.as_ref())))
            }
        }
    }
}

