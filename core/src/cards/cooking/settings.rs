//! Settings › Kochen (0.1.106), moved from `src/app/lib/cooking-settings.ts`
//! (3642aa): the person's own words for their recipes, one value
//! `aregoland_cooking_settings` that travels between their own devices
//! through the value pot `setting_cooking` (like the Alltag layout).
//!
//!  - `meals`     — Mahlzeiten with their times (factory four; rename, delete,
//!                  add, sort). „Alle" is no entry: it always stands, fixed.
//!  - `sorts`     — Sorten (factory seven; same editing).
//!  - `allergens` — which of the 14 EU allergens mark a recipe red.
//!  - `view`      — tiles or list, grouped by meal, favourites first.
//!  - `shops`     — Meine Läden, in the order recipe and shopping list follow.
//!  - `units`     — Meine Einheiten (5262): own units an ingredient's amount
//!                  may carry beside g, ml, TL and the others. Plain words,
//!                  unique case aside, in the person's order; none by default.
//!  - `kcal`      — calorie counting, off by default.
//!  - `filters`   — the saved filters. „Alle Rezepte" is no entry either: it
//!                  always stands (`ALL_RECIPES_FILTER_ID`).
//!  - `mealBlocks`— every meal with times stands as a block „Essen" in Alltag.
//!  - `sources`   — the open recipe collections „Im Netz suchen" asks.
//!
//! Factory entries keep their `factory` key and no `name` until the person
//! renames them, so they read in the app's language. A stored or received
//! value is made whole on every read and write ([`normalize`]): unknown parts
//! dropped, missing ones filled — so two devices with different versions
//! still agree on what a value means.
//!
//! What stays on the web: the change callback of `updateCookingSettings`
//! (the caller's function runs on the web, its result is normalised and
//! written here), the event `aregoland-cooking-settings-changed`, the sync
//! registration, the labels.

use serde_json::{json, Value};

use super::jsx;
use super::records::{self, Book};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::doors::keys;
use crate::js::JsObject;
use crate::viewmodel::{Context, CoreError};

/// The filter that always stands and is never stored — and so no meal,
/// sort or filter may take its id.
pub const ALL_RECIPES_FILTER_ID: &str = "all";

/// The 14 EU allergens (Regulation 1169/2011, Annex II), in the order of the
/// regulation — the order of the pills in the settings. The web's
/// `ALLERGEN_KEYS` (`allergens.ts`) is the same list; the vectors hold both.
pub const ALLERGEN_KEYS: [&str; 14] =
    ["gluten", "crustaceans", "egg", "fish", "peanuts", "soy", "milk", "nuts", "celery", "mustard", "sesame", "sulphites", "lupin", "molluscs"];

const FACTORY_MEALS: [(&str, &str, &str); 4] =
    [("breakfast", "07:00", "07:30"), ("snack", "10:00", "10:30"), ("lunch", "12:30", "13:00"), ("dinner", "18:30", "19:00")];
const FACTORY_SORT_KEYS: [&str; 7] = ["meat", "fish", "vegetarian", "vegan", "quick", "side", "sweet"];
const FACTORY_MEAL_KEYS: [&str; 4] = ["breakfast", "snack", "lunch", "dinner"];

/// A name is at most this many UTF-16 units (JavaScript's `slice`).
const NAME_MAX: usize = 60;

#[derive(Debug, Clone)]
pub enum SettingsAction {
    /// The write of `updateCookingSettings(change)` and of the value pot's
    /// `apply`: the value (JSON text; `None` = `undefined`) normalised and
    /// stored. Answers `{wrote: true, ok}`.
    Save { value: Option<String> },
}

#[derive(Debug, Clone)]
pub enum SettingsQuery {
    /// `loadCookingSettings()` (JSON text).
    Load,
    /// `defaultCookingSettings(recipes)` — `None` = no recipes (JSON text).
    Defaults { recipes: Option<String> },
    /// `normalizeCookingSettings(raw, recipes)` (JSON text).
    Normalize { raw: Option<String>, recipes: Option<String> },
    /// `emptyFilter(id)` — a new filter's shape (4460ci; JSON text).
    EmptyFilter { id: Option<String> },
}

fn s(text: &str) -> Jv {
    Jv::s(text)
}

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

/// `emptyFilter(id)`.
fn empty_filter(id: Jv) -> JsObject<Jv> {
    let mut o = JsObject::new();
    o.set("id", id);
    o.set("meals", Jv::Arr(Vec::new()));
    o.set("sorts", Jv::Arr(Vec::new()));
    o.set("favoritesOnly", Jv::Bool(false));
    o.set("withoutMyAllergens", Jv::Bool(false));
    o.set("origin", s("any"));
    o
}

/// `a.toLocaleLowerCase() === b.toLocaleLowerCase()`.
fn same_folded(a: &[u16], b: &[u16]) -> bool {
    jsx::to_lower(a) == jsx::to_lower(b)
}

/// The shops the existing recipes already name — so nobody's stores vanish
/// from the choice. Throws where the web code threw (a `null` recipe or
/// ingredient, ingredients that cannot be iterated, a store that is no
/// string).
fn shops_of_recipes(recipes: &[Jv]) -> Result<Vec<U16>, CoreError> {
    let mut out: Vec<U16> = Vec::new();
    for r in recipes {
        let ings = match jsx::prop(Some(r), "ingredients")? {
            None | Some(Jv::Null) => Vec::new(),
            Some(v) => v.iterate().map_err(|_| jsx::type_err())?,
        };
        for ing in &ings {
            let st = match jsx::prop(Some(ing), "store")? {
                None | Some(Jv::Null) => continue,
                Some(Jv::Str(x)) => jsx::trim(x).to_vec(),
                Some(_) => return Err(jsx::type_err()),
            };
            if !st.is_empty() && !out.iter().any(|o| same_folded(o, &st)) {
                out.push(st);
            }
        }
    }
    Ok(out)
}

/// `defaultCookingSettings(recipes)`.
pub fn defaults(recipes: &[Jv]) -> Result<JsObject<Jv>, CoreError> {
    let meals = FACTORY_MEALS.iter().map(|(k, from, to)| obj(vec![("id", s(k)), ("factory", s(k)), ("from", s(from)), ("to", s(to))])).collect();
    let sorts = FACTORY_SORT_KEYS.iter().map(|k| obj(vec![("id", s(k)), ("factory", s(k))])).collect();
    let mut favorites = empty_filter(s("favorites"));
    favorites.set("factory", s("favorites"));
    favorites.set("favoritesOnly", Jv::Bool(true));
    let mut o = JsObject::new();
    o.set("meals", Jv::Arr(meals));
    o.set("sorts", Jv::Arr(sorts));
    o.set("allergens", Jv::Arr(Vec::new()));
    o.set("view", obj(vec![("mode", s("tiles")), ("groupByMeal", Jv::Bool(true)), ("favoritesFirst", Jv::Bool(true))]));
    o.set("shops", Jv::Arr(shops_of_recipes(recipes)?.into_iter().map(Jv::Str).collect()));
    o.set("units", Jv::Arr(Vec::new()));
    o.set("kcal", Jv::Bool(false));
    o.set("filters", Jv::Arr(vec![Jv::Obj(favorites)]));
    o.set("mealBlocks", Jv::Bool(false));
    o.set("sources", obj(vec![("wikibooks", Jv::Bool(true))]));
    Ok(o)
}

/// `/^([01]\d|2[0-3]):[0-5]\d$/` — „HH:MM" from 00:00 to 23:59.
pub fn is_time(v: &[u16]) -> bool {
    let d = |u: u16| (b'0' as u16..=b'9' as u16).contains(&u);
    v.len() == 5
        && ((matches!(v[0], 0x30 | 0x31) && d(v[1])) || (v[0] == 0x32 && (0x30..=0x33).contains(&v[1])))
        && v[2] == b':' as u16
        && (0x30..=0x35).contains(&v[3])
        && d(v[4])
}

fn clean_name(v: Option<&Jv>) -> Option<U16> {
    let t = jsx::trim(jsx::as_str(v)?);
    let t = &t[..t.len().min(NAME_MAX)];
    (!t.is_empty()).then(|| t.to_vec())
}

fn clean_ids(v: Option<&Jv>) -> Jv {
    let mut out: Vec<Jv> = Vec::new();
    if let Some(Jv::Arr(items)) = v {
        for x in items {
            if let Jv::Str(t) = x {
                if !t.is_empty() && !out.iter().any(|o| o.as_str() == Some(t)) {
                    out.push(x.clone());
                }
            }
        }
    }
    Jv::Arr(out)
}

/// `!v || typeof v !== "object"` refuses; the id must be a non-empty string.
fn id_of(v: &Jv) -> Option<&[u16]> {
    if !matches!(v, Jv::Obj(_) | Jv::Arr(_)) {
        return None;
    }
    jsx::as_str(jsx::get(Some(v), "id")).filter(|t| !t.is_empty())
}

fn factory_of(v: &Jv, allowed: &[&str]) -> Option<Jv> {
    let f = jsx::as_str(jsx::get(Some(v), "factory"))?;
    allowed.iter().any(|a| u16s(a) == f).then(|| Jv::Str(f.to_vec()))
}

fn clean_meal(v: &Jv) -> Option<(U16, Jv)> {
    let id = id_of(v)?;
    if id == u16s(ALL_RECIPES_FILTER_ID).as_slice() {
        return None;
    }
    let factory = factory_of(v, &FACTORY_MEAL_KEYS);
    let name = clean_name(jsx::get(Some(v), "name"));
    if name.is_none() && factory.is_none() {
        return None;
    }
    let mut o = JsObject::new();
    o.set("id", Jv::Str(id.to_vec()));
    if let Some(n) = name {
        o.set("name", Jv::Str(n));
    }
    if let Some(f) = factory {
        o.set("factory", f);
    }
    for k in ["from", "to"] {
        if let Some(t) = jsx::as_str(jsx::get(Some(v), k)).filter(|t| is_time(t)) {
            o.set(k, Jv::Str(t.to_vec()));
        }
    }
    Some((id.to_vec(), Jv::Obj(o)))
}

fn clean_sort(v: &Jv) -> Option<(U16, Jv)> {
    let id = id_of(v)?;
    let factory = factory_of(v, &FACTORY_SORT_KEYS);
    let name = clean_name(jsx::get(Some(v), "name"));
    if name.is_none() && factory.is_none() {
        return None;
    }
    let mut o = JsObject::new();
    o.set("id", Jv::Str(id.to_vec()));
    if let Some(n) = name {
        o.set("name", Jv::Str(n));
    }
    if let Some(f) = factory {
        o.set("factory", f);
    }
    Some((id.to_vec(), Jv::Obj(o)))
}

fn clean_filter(v: &Jv) -> Option<(U16, Jv)> {
    let id = id_of(v)?;
    if id == u16s(ALL_RECIPES_FILTER_ID).as_slice() {
        return None;
    }
    let factory = factory_of(v, &["favorites"]);
    let name = clean_name(jsx::get(Some(v), "name"));
    if name.is_none() && factory.is_none() {
        return None;
    }
    let f = |k: &str| jsx::get(Some(v), k);
    let mut o = empty_filter(Jv::Str(id.to_vec()));
    o.set("meals", clean_ids(f("meals")));
    o.set("sorts", clean_ids(f("sorts")));
    o.set("favoritesOnly", Jv::Bool(matches!(f("favoritesOnly"), Some(Jv::Bool(true)))));
    o.set("withoutMyAllergens", Jv::Bool(matches!(f("withoutMyAllergens"), Some(Jv::Bool(true)))));
    let origin = match f("origin") {
        Some(x) if x.is_str("own") => "own",
        Some(x) if x.is_str("net") => "net",
        _ => "any",
    };
    o.set("origin", s(origin));
    if let Some(n) = name {
        o.set("name", Jv::Str(n));
    }
    if let Some(fa) = factory {
        o.set("factory", fa);
    }
    Some((id.to_vec(), Jv::Obj(o)))
}

/// `uniqueById(list.map(clean))`: the first entry of an id wins.
fn unique(items: &[Jv], clean: fn(&Jv) -> Option<(U16, Jv)>) -> Jv {
    let mut seen: Vec<U16> = Vec::new();
    let mut out = Vec::new();
    for x in items {
        if let Some((id, v)) = clean(x) {
            if !seen.contains(&id) {
                seen.push(id);
                out.push(v);
            }
        }
    }
    Jv::Arr(out)
}

/// `normalizeCookingSettings(raw, recipes)`: a stored or received value made
/// whole. Only the defaults read the recipes (for `shops` when the value
/// has no list of its own) — and throw where the web code threw.
pub fn normalize(raw: Option<&Jv>, recipes: &[Jv]) -> Result<Jv, CoreError> {
    let base = defaults(recipes)?;
    let Some(v) = raw.filter(|v| matches!(v, Jv::Obj(_) | Jv::Arr(_))) else { return Ok(Jv::Obj(base)) };
    let m = |k: &str| jsx::get(Some(v), k);
    let view = m("view").filter(|x| matches!(x, Jv::Obj(_) | Jv::Arr(_)));
    let vm = |k: &str| jsx::get(view, k);
    let base_view = base.get("view").cloned().expect("defaults have a view");
    let words = |key: &str| {
        let mut out: Vec<U16> = Vec::new();
        if let Some(Jv::Arr(items)) = m(key) {
            for x in items {
                if let Some(n) = clean_name(Some(x)) {
                    if !out.iter().any(|o| same_folded(o, &n)) {
                        out.push(n);
                    }
                }
            }
        }
        out
    };
    let shops = words("shops");
    let units = words("units");
    let mut allergens: Vec<Jv> = Vec::new();
    if let Some(Jv::Arr(items)) = m("allergens") {
        for x in items {
            if let Jv::Str(t) = x {
                if ALLERGEN_KEYS.iter().any(|a| u16s(a) == *t) && !allergens.iter().any(|o| o.as_str() == Some(t)) {
                    allergens.push(x.clone());
                }
            }
        }
    }
    let flag = |x: Option<&Jv>, fallback: &str| match x {
        Some(Jv::Bool(b)) => Jv::Bool(*b),
        _ => jsx::get(Some(&base_view), fallback).cloned().expect("default view flag"),
    };
    let mut out = JsObject::new();
    out.set("meals", match m("meals") { Some(Jv::Arr(items)) => unique(items, clean_meal), _ => base.get("meals").cloned().expect("meals") });
    out.set("sorts", match m("sorts") { Some(Jv::Arr(items)) => unique(items, clean_sort), _ => base.get("sorts").cloned().expect("sorts") });
    out.set("allergens", Jv::Arr(allergens));
    out.set(
        "view",
        obj(vec![
            ("mode", s(if vm("mode").is_some_and(|x| x.is_str("list")) { "list" } else { "tiles" })),
            ("groupByMeal", flag(vm("groupByMeal"), "groupByMeal")),
            ("favoritesFirst", flag(vm("favoritesFirst"), "favoritesFirst")),
        ]),
    );
    out.set("shops", match m("shops") { Some(Jv::Arr(_)) => Jv::Arr(shops.into_iter().map(Jv::Str).collect()), _ => base.get("shops").cloned().expect("shops") });
    out.set("units", Jv::Arr(units.into_iter().map(Jv::Str).collect()));
    out.set("kcal", Jv::Bool(matches!(m("kcal"), Some(Jv::Bool(true)))));
    out.set("filters", match m("filters") { Some(Jv::Arr(items)) => unique(items, clean_filter), _ => base.get("filters").cloned().expect("filters") });
    out.set("mealBlocks", Jv::Bool(matches!(m("mealBlocks"), Some(Jv::Bool(true)))));
    let wikibooks = match jsx::get(m("sources").filter(|x| matches!(x, Jv::Obj(_) | Jv::Arr(_))), "wikibooks") {
        Some(Jv::Bool(b)) => *b,
        _ => true,
    };
    out.set("sources", obj(vec![("wikibooks", Jv::Bool(wikibooks))]));
    Ok(Jv::Obj(out))
}

/// `loadCookingSettings()`: the stored value made whole; with nothing
/// stored the defaults name the shops of the recipes. Broken JSON (or a
/// throw while reading) falls back to the defaults — which may throw again.
pub fn load(cx: &Context) -> Result<Jv, CoreError> {
    let raw = jsx::read(cx, &keys::AREGOLAND_COOKING_SETTINGS).filter(|t| !t.is_empty());
    let first = match &raw {
        Some(t) => match Jv::parse(t) {
            Some(v) => normalize(Some(&v), &[]),
            None => Err(jsx::type_err()),
        },
        None => normalize(Some(&Jv::Null), &records::load(cx, Book::Recipes)),
    };
    match first {
        Ok(v) => Ok(v),
        Err(_) => Ok(Jv::Obj(defaults(&records::load(cx, Book::Recipes))?)),
    }
}

/// The recipes a caller hands in: `undefined` is the default `[]`; anything
/// else is iterated as `for…of` does (a string by code points) or throws.
fn recipes_of(text: Option<&str>) -> Result<Vec<Jv>, CoreError> {
    match jsx::parse_opt(text)? {
        None => Ok(Vec::new()),
        Some(v) => v.iterate().map_err(|_| jsx::type_err()),
    }
}

pub fn act(cx: &Context, a: SettingsAction) -> Result<Value, CoreError> {
    match a {
        SettingsAction::Save { value } => {
            let v = jsx::parse_opt(value.as_deref())?;
            let next = normalize(v.as_ref(), &[])?;
            let ok = jsx::write(cx, &keys::AREGOLAND_COOKING_SETTINGS, &next.text());
            Ok(json!({ "wrote": true, "ok": ok }))
        }
    }
}

pub fn query(cx: &Context, q: SettingsQuery) -> Result<Value, CoreError> {
    let v = match q {
        SettingsQuery::Load => load(cx)?,
        SettingsQuery::Defaults { recipes } => Jv::Obj(defaults(&recipes_of(recipes.as_deref())?)?),
        SettingsQuery::Normalize { raw, recipes } => normalize(jsx::parse_opt(raw.as_deref())?.as_ref(), &recipes_of(recipes.as_deref())?)?,
        // Every caller hands in a new id; a missing one stands as `null`.
        SettingsQuery::EmptyFilter { id } => Jv::Obj(empty_filter(jsx::parse_opt(id.as_deref())?.unwrap_or(Jv::Null))),
    };
    Ok(Value::String(v.text()))
}
