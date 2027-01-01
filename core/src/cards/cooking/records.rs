//! The cookbook (`aregoland_recipes`) and the meal plan
//! (`aregoland_meal_plan`) — Alltag's 5.61 stores, which the tile Kochen
//! (card 14) reads and writes — moved from `src/app/lib/recipes.ts` and
//! `src/app/lib/meal-plan.ts` (3642aa).
//!
//! Both are one flat JSON array of records in the store; each record carries
//! what the person wrote plus `id`, `createdAt` and `updatedAt` (the
//! last-write-wins anchor for the own-devices sync). A cookbook is optional:
//! a meal can be free text, a recipe is only the base for the shopping list.
//!
//! Every writer first stores, then the web mirrors the record to the other
//! devices (`syncUpsert`/`syncRemove`, 1409e): a write the store swallowed on
//! a full disk must not travel, and the caller gets `undefined`/`false`. The
//! change event fires on every save, stored or not — the listeners read again
//! and see the true state (`wrote` in the answers).
//!
//! What stays on the web: the ids (`crypto.randomUUID()`, handed in), the
//! change events, the sync registration (`registerJsonArrayPot`) and the
//! mirroring. The distributor writes received records into the same key
//! itself; nothing here is cached, so every call reads the store anew.
//!
//! **Bytes.** A record keeps the members a caller gave it, in their order
//! (`{...input, id, createdAt, updatedAt}`); the stored text is
//! `JSON.stringify` of the list as JavaScript holds it after `JSON.parse`.
//! A caller's object crosses as its own enumerable members, each value as
//! JSON text (`None` = `undefined`, which keeps a place but is not stored).
//! A `null` in the stored list makes the code that reads `r.id` throw — as
//! it did ([`TYPE_ERROR`](super::jsx::TYPE_ERROR)).

use serde_json::{json, Value};

use super::jsx::{self, Lit};
use crate::jsv::jv::Jv;
use crate::doors::{keys, LocalKey};
use crate::js::iso;
use crate::viewmodel::{Context, CoreError};

/// Which of the two lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Book {
    Recipes,
    MealPlan,
}

impl Book {
    fn key(self) -> LocalKey {
        match self {
            Book::Recipes => keys::AREGOLAND_RECIPES,
            Book::MealPlan => keys::AREGOLAND_MEAL_PLAN,
        }
    }
}

/// A writer of either list. Ids, entries and texts as the adapter hands them.
#[derive(Debug, Clone)]
pub enum RecordAction {
    /// `saveRecipes(list)` / `saveMealPlan(list)` — the list as JSON text.
    Save { list: String },
    /// `addRecipe(input)` / `addMeal(input)`: `{...input, id, createdAt,
    /// updatedAt}` appended. `id` is the adapter's `crypto.randomUUID()`.
    Add { entries: Vec<(String, Option<Jv>)>, id: String },
    /// `updateRecipe(id, patch)` / `updateMeal(id, patch)`:
    /// `{...record, ...patch, updatedAt}` in its place.
    Update { id: Option<Jv>, entries: Vec<(String, Option<Jv>)> },
    /// A record of an own device as JSON text, for the native apps (4476hv;
    /// the web's distributor writes it itself): newer `updatedAt` wins, a tie
    /// keeps what lies here.
    Take { record: String },
    /// `removeRecipe(id)` / `removeMeal(id)`.
    Remove { id: Option<Jv> },
}

/// A question to either list.
#[derive(Debug, Clone)]
pub enum RecordQuery {
    /// `loadRecipes()` / `loadMealPlan()` (JSON text).
    List,
    /// `[{id, name}, …]` of the records that carry both: what a view needs to
    /// suggest and to link, without the photos of a cookbook crossing with
    /// every read (4477zi).
    Names,
    /// Each recipe as `{id, name, ingredients}` (JSON text): what the shopping
    /// list reckons with, without the photos (4477zj).
    Ingredients,
    /// `getRecipe(id)`: the record (JSON text) or `null`.
    Get { id: Option<Jv> },
    /// `findRecipeByName(recipes, name)`: the index of the match in the
    /// caller's list, `-1` for none. The adapter sends only the names
    /// (`{name}` per recipe, `null` for a missing one).
    ByName { recipes: Option<Jv>, name: Option<Jv> },
    /// `getMealsForDay(day)` (JSON text).
    Day { day: Option<Jv> },
    /// `mealDisplayName(meal, recipes)`: the index of the recipe whose LIVE
    /// name shows, `-1` for the meal's own `title` snapshot. The adapter
    /// sends `{recipeId}` of the meal and `{id}` per recipe.
    DisplayIndex { meal: Option<Jv>, recipes: Option<Jv> },
}

/// `loadRecipes()`: the stored array, `[]` for anything else (no store, not
/// JSON, not an array).
pub fn load(cx: &Context, book: Book) -> Vec<Jv> {
    match jsx::read(cx, &book.key()).filter(|t| !t.is_empty()).and_then(|t| Jv::parse(&t)) {
        Some(Jv::Arr(items)) => items,
        _ => Vec::new(),
    }
}

/// `save…(list)`: `false` = the list does NOT lie there like that (1409e).
fn save(cx: &Context, book: Book, list: Vec<Jv>) -> bool {
    jsx::write(cx, &book.key(), &Jv::Arr(list).text())
}

/// `list.findIndex((r) => r.id === id)` — a `null` before the match throws.
fn find_index(list: &[Jv], id: Option<&Jv>) -> Result<Option<usize>, CoreError> {
    for (i, r) in list.iter().enumerate() {
        if jsx::same(jsx::prop(Some(r), "id")?, id) {
            return Ok(Some(i));
        }
    }
    Ok(None)
}

fn now_iso(cx: &Context) -> Jv {
    Jv::s(&iso(cx.clock.now()))
}

/// The answer of a writer: `wrote` = the save ran (the web fires the change
/// event), `ok` = it was stored, `record` = the stored record (JSON text)
/// for `add`/`update` when stored.
fn done(wrote: bool, ok: bool, record: Option<&Jv>) -> Value {
    json!({ "wrote": wrote, "ok": ok, "record": record.filter(|_| ok).map(Jv::text) })
}

pub fn act(cx: &Context, book: Book, a: RecordAction) -> Result<Value, CoreError> {
    match a {
        RecordAction::Save { list } => {
            let list = match jsx::parse(&list)? {
                Jv::Arr(items) => items,
                // `JSON.stringify` of a non-array: stored as it came.
                other => {
                    let ok = jsx::write(cx, &book.key(), &other.text());
                    return Ok(done(true, ok, None));
                }
            };
            let ok = save(cx, book, list);
            Ok(done(true, ok, None))
        }
        RecordAction::Add { entries, id } => {
            let mut all = load(cx, book);
            let now = now_iso(cx);
            let mut rec = Lit::new();
            rec.spread_entries(&entries);
            rec.set("id", Some(Jv::s(&id))).set("createdAt", Some(now.clone())).set("updatedAt", Some(now));
            let record = rec.done();
            all.push(record.clone());
            // First stored, then mirrored (1409e) — the web mirrors only `record`.
            let ok = save(cx, book, all);
            Ok(done(true, ok, Some(&record)))
        }
        RecordAction::Update { id, entries } => {
            let mut all = load(cx, book);
            let Some(idx) = find_index(&all, id.as_ref())? else { return Ok(done(false, false, None)) };
            let mut rec = Lit::new();
            rec.spread(Some(&all[idx]));
            rec.spread_entries(&entries);
            rec.set("updatedAt", Some(now_iso(cx)));
            let record = rec.done();
            all[idx] = record.clone();
            let ok = save(cx, book, all);
            Ok(done(true, ok, Some(&record)))
        }
        RecordAction::Take { record } => {
            let rec = jsx::parse(&record)?;
            let text = |r: &Jv, k: &str| jsx::as_str(jsx::prop(Some(r), k).ok().flatten()).map(String::from_utf16_lossy).filter(|t| !t.is_empty());
            let (Jv::Obj(_), Some(id)) = (&rec, text(&rec, "id")) else { return Ok(done(false, false, None)) };
            let mut all = load(cx, book);
            match all.iter().position(|r| text(r, "id").as_ref() == Some(&id)) {
                // ISO times of one form: their text sorts like the instants.
                Some(i) if text(&all[i], "updatedAt") >= text(&rec, "updatedAt") => return Ok(done(false, false, None)),
                Some(i) => all[i] = rec,
                None => all.push(rec),
            }
            let ok = save(cx, book, all);
            Ok(done(true, ok, None))
        }
        RecordAction::Remove { id } => {
            let before = load(cx, book);
            let mut all = Vec::with_capacity(before.len());
            for r in &before {
                if !jsx::same(jsx::prop(Some(r), "id")?, id.as_ref()) {
                    all.push(r.clone());
                }
            }
            if all.len() == before.len() {
                return Ok(done(false, false, None));
            }
            let ok = save(cx, book, all);
            Ok(done(true, ok, None))
        }
    }
}

pub fn query(cx: &Context, book: Book, q: RecordQuery) -> Result<Value, CoreError> {
    match q {
        RecordQuery::List => Ok(Value::String(Jv::Arr(load(cx, book)).text())),
        RecordQuery::Names => {
            let text = |r: &Jv, k: &str| jsx::as_str(jsx::prop(Some(r), k).ok().flatten()).map(String::from_utf16_lossy);
            Ok(load(cx, book).iter().filter_map(|r| Some(json!({ "id": text(r, "id")?, "name": text(r, "name")? }))).collect())
        }
        RecordQuery::Ingredients => {
            let all = load(cx, book);
            let rows = all.iter().filter(|r| matches!(r, Jv::Obj(_))).map(|r| {
                let of = |k: &str| r.get(k).map_or(Value::Null, Jv::to_value);
                json!({ "id": of("id"), "name": of("name"), "ingredients": of("ingredients") })
            });
            Ok(Value::String(Value::Array(rows.collect()).to_string()))
        }
        RecordQuery::Get { id } => {
            let all = load(cx, book);
            Ok(match find_index(&all, id.as_ref())? {
                Some(i) => Value::String(all[i].text()),
                None => Value::Null,
            })
        }
        RecordQuery::ByName { recipes, name } => by_name(recipes.as_ref(), name.as_ref()),
        RecordQuery::Day { day } => {
            let mut out = Vec::new();
            for m in load(cx, book) {
                if jsx::same(jsx::prop(Some(&m), "date")?, day.as_ref()) {
                    out.push(m);
                }
            }
            Ok(Value::String(Jv::Arr(out).text()))
        }
        RecordQuery::DisplayIndex { meal, recipes } => display_index(meal.as_ref(), recipes.as_ref()),
    }
}

/// `findRecipeByName`: an exact name (trimmed, case aside) links the recipe —
/// the free-text link of the meal plan: a person who types the name of a
/// recipe they have gets that recipe. An empty name matches nothing.
fn by_name(recipes: Option<&Jv>, name: Option<&Jv>) -> Result<Value, CoreError> {
    // `name.trim()` on anything but a string throws.
    let needle = jsx::to_lower(jsx::trim(jsx::as_str(name).ok_or_else(jsx::type_err)?));
    if needle.is_empty() {
        return Ok(json!(-1));
    }
    for (i, r) in iterate(recipes)?.iter().enumerate() {
        let n = jsx::as_str(jsx::prop(Some(r), "name")?).ok_or_else(jsx::type_err)?;
        if jsx::to_lower(jsx::trim(n)) == needle {
            return Ok(json!(i));
        }
    }
    Ok(json!(-1))
}

/// `mealDisplayName`: the LIVE recipe name while `recipeId` resolves (it
/// follows renames in the cookbook), else the `title` snapshot — which
/// outlives a deleted recipe.
fn display_index(meal: Option<&Jv>, recipes: Option<&Jv>) -> Result<Value, CoreError> {
    let rid = jsx::prop(meal, "recipeId")?;
    if jsx::truthy(rid) {
        for (i, x) in iterate(recipes)?.iter().enumerate() {
            if jsx::same(jsx::prop(Some(x), "id")?, rid) {
                return Ok(json!(i));
            }
        }
    }
    Ok(json!(-1))
}

/// A caller's array; `.find` on anything else throws.
fn iterate(v: Option<&Jv>) -> Result<&[Jv], CoreError> {
    match v {
        Some(Jv::Arr(items)) => Ok(items),
        _ => Err(jsx::type_err()),
    }
}
