//! Attacks on Kochen's list rules (4460h): „ohne meine Allergene" never lets
//! a recipe through that holds one of mine, whatever else the filter or the
//! recipe says; a list the web hands in with places that do not fit is
//! refused, never cut; a day out of the calendar's range is no day; and
//! nothing an amount, a recipe or a list hands in breaks the core (no panic,
//! the card's TypeError at most) — also long amounts and long lists in time.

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
    m.query(Card::Cooking, json!({ "rules": q }))
}

fn t(v: &Value) -> String {
    v.to_string()
}

#[test]
fn without_my_allergens_never_lets_one_through() {
    let m = model();
    let filter = json!({ "id": "f", "meals": [], "sorts": [], "favoritesOnly": false, "withoutMyAllergens": true, "origin": "all" });
    for name in ["Milch", "  MILCH  ", "Vollmilch-Joghurt", "Sahne\u{1F95B}", "x-Butter-y", "Käse"] {
        for extra in [json!({}), json!({ "favorite": true }), json!({ "source": { "kind": "link" } }), json!({ "meals": ["lunch"] })] {
            let mut recipe = json!({ "id": "r", "name": "Kuchen", "ingredients": [{ "id": "a", "name": "Mehl" }, { "id": "b", "name": name }] });
            for (k, v) in extra.as_object().unwrap() {
                recipe[k] = v.clone();
            }
            let fits = ask(&m, json!({ "q": "fits", "recipe": t(&recipe), "filter": t(&filter), "mine": t(&json!(["nuts", "milk"])) })).unwrap();
            assert_eq!(fits, json!("false"), "{name} {extra}");
            let list = ask(&m, json!({ "q": "visible", "recipes": t(&json!([recipe])), "filter": t(&filter), "settings": t(&json!({ "allergens": ["milk"], "view": { "favoritesFirst": true } })), "query": "\"\"", "ranks": [0] })).unwrap();
            assert_eq!(list, json!("[]"), "{name} {extra} in the list");
        }
    }
}

#[test]
fn places_that_do_not_fit_are_refused() {
    let m = model();
    let recipes = t(&json!([{ "name": "a" }, { "name": "b" }, { "name": "c" }]));
    let settings = t(&json!({ "allergens": [], "view": { "favoritesFirst": false } }));
    for ranks in [json!([]), json!([0, 1]), json!([0, 1, 2, 3])] {
        let r = ask(&m, json!({ "q": "visible", "recipes": recipes, "filter": "null", "settings": settings, "query": "\"\"", "ranks": ranks }));
        assert!(matches!(r, Err(CoreError::Format(_))), "{ranks}: {r:?}");
    }
    assert!(ask(&m, json!({ "q": "visible", "recipes": recipes, "filter": "null", "settings": settings, "query": "\"\"" })).is_err());
    let r = ask(&m, json!({ "q": "visible", "recipes": recipes, "filter": "null", "settings": settings, "query": "\"\"", "ranks": [2, 0, 1] })).unwrap();
    assert_eq!(r, json!("[{\"name\":\"b\"},{\"name\":\"c\"},{\"name\":\"a\"}]"));
}

#[test]
fn a_day_out_of_range_is_no_day() {
    let m = model();
    for (iso, days) in [("275760-09-13", "1"), ("275761-01-01", "0"), ("999999999999-01-01", "0"), ("1-1-1", "1e300"), ("2026-12-03", "-1e9"), ("2026-12-03", "1e8")] {
        let r = ask(&m, json!({ "q": "addDays", "iso": t(&json!(iso)), "days": days })).unwrap();
        assert_eq!(r, json!("\"NaN-NaN-NaN\""), "{iso} {days}");
    }
    let r = ask(&m, json!({ "q": "addDays", "iso": "\"275760-09-12\"", "days": "1" })).unwrap();
    assert_eq!(r, json!("\"275760-09-13\""), "the last day a Date holds");
}

#[test]
fn odd_input_never_breaks_the_core() {
    let m = model();
    let long = "1".repeat(50_000) + " g Mehl";
    let mut odd: Vec<String> = [json!(long), json!("½ Prise"), json!("1/0 g"), json!("1.5.5 ml"), json!("2 \u{1D400}x"), json!(""), json!([]), json!({}), json!(null), json!(1e308), json!(true), json!([[[]]]), json!(["1 g"])]
        .iter()
        .map(t)
        .collect();
    // Half a surrogate pair, which only JSON text can carry.
    odd.extend([r#""\ud8001 g""#.to_string(), r#""1 \ud800g""#.to_string(), r#""2 Prise\udc00""#.to_string()]);
    let start = Instant::now();
    for x in &odd {
        for factor in ["2", "0", "-1", "NaN", "Infinity", "1e308", "x"] {
            let _ = ask(&m, json!({ "q": "scale", "amount": x, "factor": factor }));
        }
        for (q, ks) in [
            ("servings", &["recipe"][..]), ("mine", &["recipe", "mine"]), ("fits", &["recipe", "filter", "mine"]), ("count", &["recipes", "filter", "mine"]),
            ("matches", &["recipe", "query"]), ("sections", &["list", "meals"]), ("split", &["amount"]), ("join", &["number", "unit"]),
            ("shops", &["ingredients", "shops"]), ("kcal", &["recipe"]), ("addDays", &["iso", "days"]), ("effect", &["recipes", "stocked"]),
        ] {
            let mut ask_q = json!({ "q": q });
            for k in ks {
                ask_q[*k] = json!(x);
            }
            match ask(&m, ask_q) {
                Ok(_) => {}
                Err(CoreError::Refused(r)) => assert_eq!(r, "cooking-type-error", "{q}({x})"),
                Err(e) => panic!("{q}({x}): {e}"),
            }
        }
    }
    let many: Vec<Value> = (0..5_000).map(|i| json!({ "name": format!("R{i}"), "ingredients": [{ "name": format!("Z{}", i % 50), "store": format!("S{}", i % 7), "kcal": i }], "meals": [format!("m{}", i % 3)] })).collect();
    let ranks: Vec<usize> = (0..5_000).rev().collect();
    let list = t(&json!(many));
    let r = ask(&m, json!({ "q": "visible", "recipes": list, "filter": "null", "settings": t(&json!({ "allergens": ["milk"], "view": { "favoritesFirst": true } })), "query": "\"z1\"", "ranks": ranks }));
    assert!(r.is_ok());
    assert!(ask(&m, json!({ "q": "sections", "list": list, "meals": t(&json!([{ "id": "m0" }, { "id": "m1" }])) })).is_ok());
    assert!(ask(&m, json!({ "q": "effect", "recipes": list, "stocked": "[\"z1\"]" })).is_ok());
    let ings: Vec<Value> = many.iter().map(|r| r["ingredients"][0].clone()).collect();
    assert!(ask(&m, json!({ "q": "shops", "ingredients": t(&json!(ings)), "shops": "[\"s1\",\"S2\"]" })).is_ok());
    assert!(start.elapsed().as_secs() < 60, "long amounts and lists in time");
    // An argument that is no JSON text, or an unknown question, is refused.
    assert!(ask(&m, json!({ "q": "split", "amount": "{" })).is_err());
    assert!(ask(&m, json!({ "q": "nope" })).is_err());
    assert!(ask(&m, json!({ "q": "scale", "amount": "\"1 g\"" })).is_err(), "a scale without its factor");
}
