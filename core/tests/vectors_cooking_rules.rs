//! Kochen's list, recipe page and filter rules against the web app's vectors
//! (cooking-rules.json, 4460h; writer `scripts/native-shared/vectors/cooking-rules.ts`,
//! written before the web ran it on the core): card 14's part `rules` gives
//! servings, a recipe's allergens, a saved filter, the search, the list as
//! shown (with the names' places in the locale's order the web hands in), the
//! meal sections, amounts scaled, split and joined, ingredients by shop, kcal
//! per serving, a day shifted and what planning does to the shopping list
//! exactly as `cooking.ts` did — and refuses where the web threw.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cooking-rules.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

/// One step as the adapter asks it: every argument as its JSON text, the
/// ranks as numbers, the factor as the text of the number.
fn run(m: &AppModel, s: &Value) -> Value {
    let mut q = json!({ "q": s["op"] });
    for (k, a) in s.as_object().unwrap() {
        match k.as_str() {
            "op" | "ret" | "locale" => {}
            "ranks" => q[k] = serde_json::from_str(a.as_str().unwrap()).unwrap(),
            _ => q[k] = a.clone(),
        }
    }
    match m.query(Card::Cooking, json!({ "rules": q })) {
        Ok(v) => v,
        Err(CoreError::Refused(r)) if r == "cooking-type-error" => json!({ "throws": "TypeError" }),
        Err(e) => panic!("an error that is no TypeError: {e}"),
    }
}

#[test]
fn every_step_as_the_web_answered() {
    let v = vectors();
    let m = model();
    let mut n = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        for s in sc["steps"].as_array().unwrap() {
            assert_eq!(run(&m, s), s["ret"], "{}: {s}", sc["name"]);
            n += 1;
        }
    }
    assert!(n >= 650, "the steps were replayed ({n})");
}
