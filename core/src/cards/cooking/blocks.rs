//! „Als Zeitblöcke in Alltag" (0.1.106), moved from
//! `src/app/lib/cooking-blocks.ts` (3642aa): the meals of Settings › Kochen
//! stand as time blocks of the type „Essen" in Alltag › Tage, one per meal
//! with times, every day.
//!
//! Kochen owns these blocks: their id is `cooking-meal-<meal id>`, and they
//! are rebuilt from the meals whenever the meals or the switch change — on
//! the device where the change was made; the blocks travel to the other
//! devices like every block (`cal_block`). A changed time is changed at the
//! meal („Stift an der Mahlzeit"), which is what the Tage-Ansicht says next
//! to them.
//!
//! The block list is Alltag's (card 5): the adapter reads it, hands it in,
//! and stores what [`plan`] gives (`syncMealTimeBlocks`, only when it
//! changed). A block's name is the meal's name in the app's language — the
//! web's `nameOf(meal)`: the plan answers `{need: [meal indices]}` and is
//! asked again with `names` (each the JSON text of `nameOf(settings.meals[i])`).

use serde_json::{json, Value};

use super::jsx::{self, Lit};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::viewmodel::CoreError;

const PREFIX: &str = "cooking-meal-";

#[derive(Debug, Clone)]
pub enum BlocksQuery {
    /// `mealBlocksPlan(current, settings, nameOf)` — `current` and `settings`
    /// as JSON text, `names` the answers of `nameOf` so far, by meal index
    /// (JSON text; `None` = `undefined`).
    Plan { current: Option<String>, settings: Option<String>, names: Vec<(usize, Option<String>)> },
    /// `isCookingMealBlock(block)` with `block.id` as JSON text (4460ci):
    /// whether Kochen keeps the block; an id that is no text throws.
    IsMeal { id: Option<String> },
}

/// `mealBlockId(m.id)` — `"cooking-meal-" + id` as JavaScript joins it.
fn block_id(id: Option<&Jv>) -> U16 {
    let mut out = u16s(PREFIX);
    out.extend(jsx::to_js_string(id));
    out
}

/// The block list as it should stand: other blocks untouched and in place,
/// Kochen's blocks updated where they stand, new ones appended, gone ones
/// dropped.
fn plan(current: Option<&Jv>, settings: Option<&Jv>, names: &[(usize, Option<String>)]) -> Result<Result<Jv, Vec<usize>>, CoreError> {
    // The wanted blocks by id, in first-set order; a later meal of the same
    // id takes the place of the earlier one (a `Map`).
    let mut wanted: Vec<(U16, usize, Jv)> = Vec::new();
    if jsx::truthy(jsx::prop(settings, "mealBlocks")?) {
        let meals = jsx::get(settings, "meals").ok_or_else(jsx::type_err)?.iterate().map_err(|_| jsx::type_err())?;
        for (i, m) in meals.iter().enumerate() {
            let (from, to) = (jsx::prop(Some(m), "from")?, jsx::get(Some(m), "to"));
            if jsx::truthy(from) && jsx::truthy(to) && jsx::lt(from, to) {
                let id = block_id(jsx::get(Some(m), "id"));
                match wanted.iter_mut().find(|(k, _, _)| *k == id) {
                    Some(slot) => *slot = (id, i, m.clone()),
                    None => wanted.push((id, i, m.clone())),
                }
            }
        }
    }
    let Some(Jv::Arr(current)) = current else { return Err(jsx::type_err()) };
    let mut missing: Vec<usize> = Vec::new();
    let mut name = |i: usize| -> Option<Jv> {
        match names.iter().find(|(n, _)| *n == i).map(|(_, t)| t) {
            Some(t) => t.as_deref().and_then(Jv::parse),
            None => {
                if !missing.contains(&i) {
                    missing.push(i);
                }
                None
            }
        }
    };
    let mut shape = |m: &Jv, i: usize, base: Option<&Jv>, id: &U16| -> Jv {
        let mut b = Lit::new();
        match base {
            Some(base) => b.spread(Some(base)),
            None => {
                b.set("id", Some(Jv::Str(id.clone()))).set("isInterruptible", Some(Jv::Bool(true))).set("priority", Some(Jv::Num(0.0)));
            }
        }
        b.set("name", name(i))
            .set("daysOfWeek", Some(Jv::Arr((0..7).map(|d| Jv::Num(d as f64)).collect())))
            .set("startTime", jsx::get(Some(m), "from").cloned())
            .set("endTime", jsx::get(Some(m), "to").cloned())
            .set("blockType", Some(Jv::s("meal")));
        b.done()
    };
    let mut out = Vec::new();
    for b in current {
        let bid = jsx::as_str(jsx::prop(Some(b), "id")?).ok_or_else(jsx::type_err)?;
        if !bid.starts_with(&u16s(PREFIX)) {
            out.push(b.clone());
            continue;
        }
        let Some(pos) = wanted.iter().position(|(k, _, _)| k.as_slice() == bid) else { continue };
        let (id, i, m) = wanted.remove(pos);
        out.push(shape(&m, i, Some(b), &id));
    }
    for (id, i, m) in &wanted {
        out.push(shape(m, *i, None, id));
    }
    drop(shape);
    if !missing.is_empty() {
        return Ok(Err(missing));
    }
    Ok(Ok(Jv::Arr(out)))
}

pub fn query(q: BlocksQuery) -> Result<Value, CoreError> {
    match q {
        BlocksQuery::Plan { current, settings, names } => {
            let current = jsx::parse_opt(current.as_deref())?;
            let settings = jsx::parse_opt(settings.as_deref())?;
            Ok(match plan(current.as_ref(), settings.as_ref(), &names)? {
                Ok(list) => json!({ "plan": list.text() }),
                Err(need) => json!({ "need": need }),
            })
        }
        BlocksQuery::IsMeal { id } => match jsx::parse_opt(id.as_deref())? {
            Some(Jv::Str(s)) => Ok(Value::Bool(s.starts_with(&u16s(PREFIX)))),
            _ => Err(jsx::type_err()),
        },
    }
}
