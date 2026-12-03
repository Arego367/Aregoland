//! Attacks on what Kochen reads out of plain text (4460g): an allergen the
//! list knows is never hidden by what stands around it, a list reports each
//! allergen once and in the regulation's order, a photo's recipe never takes
//! an id it was not given, and nothing a photo or a name hands in breaks the
//! core (no panic, the card's TypeError at most) — also large texts in time.

use std::sync::Arc;
use std::time::Instant;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Result<Value, CoreError> {
    m.query(Card::Cooking, json!({ "text": q }))
}

fn allergens(m: &AppModel, name: &str) -> Vec<String> {
    let t = ask(m, json!({ "q": "allergens", "name": serde_json::to_string(name).unwrap() })).unwrap();
    serde_json::from_str(t.as_str().unwrap()).unwrap()
}

#[test]
fn a_listed_allergen_is_never_hidden() {
    let m = model();
    for (name, key) in [
        ("Milch", "milk"), ("  MILCH  ", "milk"), ("Vollmilch-Joghurt", "milk"), ("Kokosmilch und Sahne", "milk"), ("Erdnüsse", "peanuts"),
        ("1 Ei", "egg"), ("Ei, Salz", "egg"), ("EIER", "egg"), ("Weizen\u{301}mehl", "gluten"), ("Lachs\u{1F41F}", "fish"), ("Sesam\u{0}", "sesame"),
        ("Senf\u{2028}", "mustard"), ("x-Sellerie-y", "celery"),
    ] {
        assert!(allergens(&m, name).iter().any(|a| a == key), "{name} without {key}");
    }
}

#[test]
fn a_list_reports_each_allergen_once_in_order() {
    let m = model();
    let names: Vec<String> = (0..300).map(|i| ["Milch", "Mehl", "Ei", "Senf", "Wasser"][i % 5].to_string()).collect();
    let t = ask(&m, json!({ "q": "allergensAll", "names": serde_json::to_string(&names).unwrap() })).unwrap();
    assert_eq!(t, json!("[\"gluten\",\"egg\",\"milk\",\"mustard\"]"));
}

#[test]
fn a_photo_takes_only_the_ids_it_was_given() {
    let m = model();
    let result = json!({ "lines": [{ "text": "Kuchen", "words": [] }, { "text": "2 Eier", "words": [] }, { "text": "3 g Salz", "words": [] }] }).to_string();
    let need = ask(&m, json!({ "q": "photo", "result": result, "ids": [] })).unwrap();
    assert_eq!(need, json!({ "need": 2 }));
    let one = ask(&m, json!({ "q": "photo", "result": result, "ids": ["a"] })).unwrap();
    assert_eq!(one, json!({ "need": 2 }), "one id short is asked again, never made up");
    let done = ask(&m, json!({ "q": "photo", "result": result, "ids": ["a", "b", "c"] })).unwrap();
    let r: Value = serde_json::from_str(done["recipe"].as_str().unwrap()).unwrap();
    let ids: Vec<&str> = r["ingredients"].as_array().unwrap().iter().map(|i| i["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["a", "b"]);
}

#[test]
fn odd_input_never_breaks_the_core() {
    let m = model();
    let long = "Milch ".repeat(20_000);
    let line = "1".repeat(50_000) + " g Mehl";
    let odd = [json!(long), json!(line), json!(""), json!("\u{d7ff}"), json!([]), json!({}), json!(null), json!(1e308), json!(true), json!([[[]]])];
    let t = Instant::now();
    for x in &odd {
        for (q, k) in [("allergens", "name"), ("allergensAll", "names"), ("split", "line"), ("photo", "result")] {
            let mut ask_q = json!({ "q": q, k: x.to_string() });
            if q == "photo" {
                ask_q["ids"] = json!(["i"]);
            }
            match ask(&m, ask_q) {
                Ok(_) => {}
                Err(CoreError::Refused(r)) => assert_eq!(r, "cooking-type-error", "{q}({x})"),
                Err(e) => panic!("{q}({x}): {e}"),
            }
        }
    }
    let many: Vec<Value> = (0..5_000).map(|i| json!({ "text": format!("{i} g Zutat. Weiter! Ende"), "words": [{ "confidence": i % 100 }] })).collect();
    let r = ask(&m, json!({ "q": "photo", "result": json!({ "lines": many }).to_string(), "ids": (0..5_000).map(|i| i.to_string()).collect::<Vec<_>>() }));
    assert!(r.is_ok());
    assert!(t.elapsed().as_secs() < 60, "large texts in time");
    // An argument that is no JSON text, or an unknown question, is refused.
    assert!(ask(&m, json!({ "q": "split", "line": "{" })).is_err());
    assert!(ask(&m, json!({ "q": "nope" })).is_err());
    assert!(ask(&m, json!({ "q": "photo", "ids": [5] })).is_err());
}
