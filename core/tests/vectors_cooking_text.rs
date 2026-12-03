//! What Kochen reads out of plain text against the web app's vectors
//! (cooking-text.json, 4460g; writer `scripts/native-shared/vectors/cooking-text.ts`,
//! written before the web ran it on the core): card 14's part `text` gives
//! the allergens of an ingredient name and of a list, an ingredient line's
//! amount and name, and the recipe from a photo's text exactly as
//! `allergens.ts`, `splitIngredientLine` and `recipe-from-text.ts` did — and
//! refuses where the web threw. The letter table (`letters.rs`) is the one
//! JavaScript's `\p{L}` took when the file was written.

use std::sync::Arc;

use aregoland_core::cards::cooking::letters::LETTERS;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cooking-text.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Result<Value, CoreError> {
    m.query(Card::Cooking, json!({ "text": q }))
}

/// One step as the adapter runs it: the photo asks again with as many ids as
/// the core names (`id-<n>`, counted per step, as the writer drew them).
fn run(m: &AppModel, s: &Value) -> Value {
    let mut q = json!({ "q": s["op"] });
    for k in ["name", "names", "line", "result"] {
        if let Some(a) = s.get(k) {
            q[k] = a.clone();
        }
    }
    let photo = s["op"] == "photo";
    let mut ids: Vec<String> = Vec::new();
    loop {
        if photo {
            q["ids"] = json!(ids);
        }
        match ask(m, q.clone()) {
            Err(CoreError::Refused(r)) if r == "cooking-type-error" => return json!({ "throws": "TypeError" }),
            Err(e) => panic!("an error that is no TypeError: {e}"),
            Ok(v) if !photo => return v,
            Ok(v) => match v.get("need").and_then(Value::as_u64) {
                Some(n) => {
                    assert!(n as usize > ids.len(), "the core asks for more ids than it has");
                    while ids.len() < n as usize {
                        ids.push(format!("id-{}", ids.len() + 1));
                    }
                }
                None => return v["recipe"].clone(),
            },
        }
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
    assert!(n >= 180, "the steps were replayed ({n})");
}

#[test]
fn the_letters_are_javascripts() {
    let v = vectors();
    let want: Vec<(u32, u32)> = v["letters"].as_array().unwrap().iter().map(|p| (p[0].as_u64().unwrap() as u32, p[1].as_u64().unwrap() as u32)).collect();
    assert_eq!(LETTERS, want.as_slice());
}
