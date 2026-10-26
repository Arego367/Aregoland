//! The circle assignment of contacts (card 4 4.3, the tabs' category filter): `aregoland_contact_categories`
//! (device id → categories) and its per-contact stamps
//! `aregoland_contact_categories_at`, moved into the core from
//! `src/app/lib/contact-categories.ts` (3882a).
//!
//! No entry means the display default „friends" (a contact counts as a
//! friend without doing anything); an explicitly EMPTY entry `[]` means „in
//! no circle on purpose" and does not fall back. The assignment travels
//! between the own devices as the pot `contact_category` (last write wins on
//! the stamp): an entry without a stamp counts as epoch and loses against any
//! stamped remote one — but where nothing lies locally, an unstamped remote
//! entry is taken (the full-state backfill of a fresh device). A write the
//! store refused is no take-over (1409f): the map not stored, nothing taken;
//! the stamp not stored, not taken either.
//!
//! What stays on the web: the distributor (registration, `syncRemove` of a
//! removal), the change event.

use serde_json::{json, Value};

use super::js;
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

/// A contact's category without an entry of its own.
pub const DEFAULT_CATEGORY: &str = "friends";

#[derive(Debug, Clone)]
pub enum CategoriesAction {
    /// The local removal (`removeLocal`); the adapter mirrors it or not.
    RemoveLocal { id: String },
    /// The distributor's upsert (`applyIncomingContactCategories`), JSON text.
    Apply { entry: String },
}

#[derive(Debug, Clone)]
pub enum CategoriesQuery {
    /// `loadContactCategories()` (JSON text).
    Map {},
    /// `knownContactCategoryIds(keep)` — `keep` as JSON text (absent = `[]`).
    Known { keep: Option<String> },
    /// The distributor's `readState` (JSON text).
    State {},
}

fn object_at(cx: &Context, key: &crate::doors::LocalKey) -> JsObject<Jv> {
    let raw = js::read(cx, key).unwrap_or_else(|| "{}".into());
    match js::parse_stored(&raw) {
        Some(Jv::Obj(o)) => o,
        _ => JsObject::new(),
    }
}

fn read_map(cx: &Context) -> JsObject<Jv> {
    object_at(cx, &keys::AREGOLAND_CONTACT_CATEGORIES)
}

fn read_stamps(cx: &Context) -> JsObject<Jv> {
    object_at(cx, &keys::AREGOLAND_CONTACT_CATEGORIES_AT)
}

fn write_map(cx: &Context, map: JsObject<Jv>) -> bool {
    js::write(cx, &keys::AREGOLAND_CONTACT_CATEGORIES, &Jv::Obj(map).text())
}

fn write_stamps(cx: &Context, stamps: JsObject<Jv>) -> bool {
    js::write(cx, &keys::AREGOLAND_CONTACT_CATEGORIES_AT, &Jv::Obj(stamps).text())
}

/// `id in obj` on the stored objects (the prototype's names answer too).
fn has(o: &JsObject<Jv>, id: &str) -> bool {
    js::has_in(&Jv::Obj(o.clone()), id).unwrap_or(false)
}

fn remove_local(cx: &Context, id: &str) -> bool {
    let mut map = read_map(cx);
    let mut stamps = read_stamps(cx);
    if !has(&map, id) && !has(&stamps, id) {
        return false;
    }
    map.remove(id);
    stamps.remove(id);
    // Not stored ⇒ the assignment still stands, so no removal note either.
    if !write_map(cx, map) {
        return false;
    }
    write_stamps(cx, stamps);
    true
}

fn apply(cx: &Context, entry: &Jv) -> Result<bool, CoreError> {
    if !entry.truthy() {
        return Ok(false);
    }
    let Some(id) = js::as_str(entry.get("deviceId")).filter(|s| !s.is_empty()).map(crate::jsv::jv::lossy) else { return Ok(false) };
    let Some(Jv::Arr(categories)) = entry.get("categories") else { return Ok(false) };
    let updated_at = js::as_str(entry.get("updatedAt")).map(<[u16]>::to_vec).unwrap_or_default();
    let mut map = read_map(cx);
    let mut stamps = read_stamps(cx);
    let has_local = has(&map, &id) || has(&stamps, &id);
    let local_at = js::date_ms(stamps.get(&id)).filter(|t| *t != 0.0).unwrap_or(0.0);
    let remote_at = js::date_ms(Some(&Jv::Str(updated_at.clone()))).filter(|t| *t != 0.0).unwrap_or(0.0);
    if has_local && local_at >= remote_at {
        return Ok(false);
    }
    map.set(&id, Jv::Arr(categories.iter().filter(|c| js::as_str(Some(c)).is_some_and(|s| !s.is_empty())).cloned().collect()));
    if !write_map(cx, map) {
        return Ok(false); // not stored ⇒ not taken
    }
    if !updated_at.is_empty() {
        stamps.set(&id, Jv::Str(updated_at));
        if !write_stamps(cx, stamps) {
            return Ok(false); // without its stamp it does not count as taken
        }
    }
    Ok(true)
}

pub fn act(cx: &Context, a: CategoriesAction) -> Result<Value, CoreError> {
    Ok(match a {
        CategoriesAction::RemoveLocal { id } => json!(remove_local(cx, &id)),
        CategoriesAction::Apply { entry } => json!(apply(cx, &js::parse(&entry)?)?),
    })
}

pub fn query(cx: &Context, q: CategoriesQuery) -> Result<Value, CoreError> {
    Ok(match q {
        CategoriesQuery::Map {} => json!(Jv::Obj(read_map(cx)).text()),
        CategoriesQuery::Known { keep } => {
            // „friends" (every contact without an entry), every category a
            // contact carries, and `keep` (a choice already made, so a stale
            // one can be deselected) — 2995.
            let keep = match keep.map(|t| js::parse(&t)).transpose()? {
                Some(Jv::Arr(k)) => k,
                _ => Vec::new(),
            };
            let mut set: Vec<Jv> = vec![Jv::s(DEFAULT_CATEGORY)];
            let mut add = |c: &Jv| {
                if js::as_str(Some(c)).is_some_and(|s| !s.is_empty()) && !set.iter().any(|x| x == c) {
                    set.push(c.clone());
                }
            };
            for (_, arr) in read_map(cx).iter() {
                if let Jv::Arr(items) = arr {
                    items.iter().for_each(&mut add);
                }
            }
            keep.iter().for_each(&mut add);
            json!(Jv::Arr(set).text())
        }
        CategoriesQuery::State {} => {
            let map = read_map(cx);
            let stamps = read_stamps(cx);
            let state: Vec<Jv> = map
                .iter()
                .map(|(id, cats)| {
                    let mut o = JsObject::new();
                    o.set("deviceId", Jv::s(id));
                    o.set("categories", if matches!(cats, Jv::Null) { Jv::Arr(Vec::new()) } else { cats.clone() });
                    o.set("updatedAt", stamps.get(id).filter(|s| !matches!(s, Jv::Null)).cloned().unwrap_or_else(|| Jv::s("")));
                    Jv::Obj(o)
                })
                .collect();
            json!(Jv::Arr(state).text())
        }
    })
}
