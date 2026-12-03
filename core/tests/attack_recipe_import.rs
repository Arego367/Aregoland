//! Attacks on getting recipes in (4460i): a page's recipe never takes an id
//! it was not given and never comes from a block that is no schema.org data;
//! a code point is taken up to U+10FFFF and refused past it; and nothing a
//! page, a wiki page or a search answer hands in breaks the core (no panic,
//! the card's refusals at most) — also large and nested input in time.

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
    m.query(Card::Cooking, json!({ "import": q }))
}

fn t(s: &str) -> String {
    serde_json::to_string(s).unwrap()
}

const PAGE: &str = r#"<script type="application/ld+json">{"@type":"Recipe","name":"Kuchen","recipeIngredient":["1 Ei","2 g Salz","3 Äpfel"]}</script>"#;

#[test]
fn a_page_takes_only_the_ids_it_was_given() {
    let m = model();
    let q = |ids: Value| json!({ "q": "html", "html": t(PAGE), "url": t("https://x.example/"), "hostname": t("x.example"), "ids": ids });
    assert_eq!(ask(&m, q(json!([]))).unwrap(), json!({ "need": 3 }));
    assert_eq!(ask(&m, q(json!(["a", "b"]))).unwrap(), json!({ "need": 3 }), "two ids short of three are asked again, never made up");
    let done = ask(&m, q(json!(["a", "b", "c", "d"]))).unwrap();
    let r: Value = serde_json::from_str(done["recipe"].as_str().unwrap()).unwrap();
    let ids: Vec<&str> = r["ingredients"].as_array().unwrap().iter().map(|i| i["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["a", "b", "c"]);
}

#[test]
fn only_schema_org_blocks_count() {
    let m = model();
    for html in [
        PAGE.replace("application/ld+json", "text/javascript"),
        PAGE.replace("\"Recipe\"", "\"Rezept\""),
        format!("<!-- {} -->", PAGE.replace("</script>", "")),
        PAGE.replace("type=\"application/ld+json\"", "data-type=application/ld+json"),
    ] {
        let r = ask(&m, json!({ "q": "html", "html": t(&html), "url": "\"u\"", "hostname": "null", "ids": ["a", "b", "c"] })).unwrap();
        assert_eq!(r, json!({ "recipe": "null" }), "{html}");
    }
}

#[test]
fn a_code_point_past_the_last_is_refused() {
    let m = model();
    let page = |e: &str| PAGE.replace("Kuchen", e);
    let ok = ask(&m, json!({ "q": "html", "html": t(&page("&#1114111;")), "url": "\"u\"", "hostname": "null", "ids": ["a", "b", "c"] })).unwrap();
    let r: Value = serde_json::from_str(ok["recipe"].as_str().unwrap()).unwrap();
    assert_eq!(r["name"], json!("\u{10FFFF}"), "the last code point is taken");
    for e in ["&#1114112;", "&#99999999999999999999999;"] {
        let r = ask(&m, json!({ "q": "html", "html": t(&page(e)), "url": "\"u\"", "hostname": "null", "ids": ["a", "b", "c"] }));
        assert!(matches!(r, Err(CoreError::Refused("cooking-range-error"))), "{e}: {r:?}");
    }
}

#[test]
fn odd_input_never_breaks_the_core() {
    let m = model();
    let start = Instant::now();
    let deep = "[".repeat(5_000) + &"]".repeat(5_000);
    let odd: Vec<String> = vec![
        "<".repeat(100_000),
        "<script".repeat(20_000),
        format!("<script type='application/ld+json'>{deep}</script>"),
        "<!--".repeat(30_000),
        "[[".repeat(30_000) + "|",
        "{{".repeat(30_000),
        "[https://".repeat(20_000),
        "<ref".repeat(20_000),
        "''".repeat(40_001),
        "&#".repeat(30_000) + "1",
        format!("=={}x", " ".repeat(3_000)) + &"=".repeat(3_000),
        ("=".repeat(500) + "\n").repeat(100),
        "== Zutaten ==\n".to_string() + &"* 1 Ei\n".repeat(3_000),
        "{{:Kochbuch/".repeat(10_000),
        String::new(),
    ];
    let mut texts: Vec<String> = odd.iter().map(|s| t(s)).collect();
    texts.extend(["5", "null", "{}", "[]", "\"\\ud800\""].map(String::from));
    let ids: Vec<String> = (0..3_000).map(|i| i.to_string()).collect();
    for x in &texts {
        for q in [
            json!({ "q": "html", "html": x, "url": x, "hostname": x, "ids": ids }),
            json!({ "q": "wikitext", "title": x, "wikitext": x, "ids": ids }),
            json!({ "q": "plain", "text": x }),
            json!({ "q": "url", "title": x }),
            json!({ "q": "searchWord", "query": x }),
            json!({ "q": "hits", "search": x }),
        ] {
            match ask(&m, q.clone()) {
                Ok(_) | Err(CoreError::Refused("cooking-type-error" | "cooking-range-error" | "cooking-uri-error")) => {}
                Err(e) => panic!("{}: {e}", q["q"]),
            }
        }
    }
    assert!(start.elapsed().as_secs() < 60, "large input in time");
    // An argument that is no JSON text, or an unknown question, is refused.
    assert!(ask(&m, json!({ "q": "plain", "text": "{" })).is_err());
    assert!(ask(&m, json!({ "q": "nope" })).is_err());
    assert!(ask(&m, json!({ "q": "html", "ids": [5] })).is_err());
}
