//! Attacks on card 6's house page and emoji limits (5202at): a shortcode that
//! only looks like letters, one that sneaks past the length, a file type that
//! only starts like a picture, a table without its legal texts' room.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn emojis(m: &AppModel, q: Value) -> Value {
    m.query(Card::House, json!({ "emojis": q })).unwrap()
}

fn code(m: &AppModel, sc: &str) -> bool {
    emojis(m, json!({ "q": "shortcodeOk", "sc": json!(sc).to_string() })) == json!(true)
}

#[test]
fn a_shortcode_is_ascii_letters_digits_and_underscore_only() {
    let m = model();
    for bad in ["ａ", "а", "ǅ", "a\u{200b}", "a\u{0}", "a\tb", "x".repeat(33).as_str(), "", "\u{1F600}"] {
        assert!(!code(&m, bad), "{bad:?}");
    }
    assert!(code(&m, &"Z".repeat(32)));
    assert_eq!(emojis(&m, json!({ "q": "shortcodeOk" })), json!(true), "String(undefined) is `undefined`, as the pattern read it");
}

#[test]
fn a_file_type_is_exactly_png_or_webp() {
    let m = model();
    let ty = |t: &str| emojis(&m, json!({ "q": "fileType", "type": json!(t).to_string() })) == json!(true);
    for bad in ["image/png\n", "image/pngx", "image/svg+xml", "image/png;x", "text/html", "Image/png"] {
        assert!(!ty(bad), "{bad:?}");
    }
    assert!(ty("image/png") && ty("image/webp"));
}

#[test]
fn the_limits_stand_as_the_forms_read_them() {
    let m = model();
    let l: Value = serde_json::from_str(emojis(&m, json!({ "q": "limits" })).as_str().unwrap()).unwrap();
    assert_eq!(l["maxBytes"], json!(262144));
    assert_eq!(l["maxDim"], json!(128));
    assert_eq!(l["accept"], json!("image/png,image/webp"));
    assert_eq!(l["perSpace"], json!(200));
    let site: Value = match m.query(Card::House, json!({ "roles": { "q": "siteLimits", "clock": "0" } })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => v,
    };
    assert_eq!(site["limits"]["recht:datenschutz"]["felder"]["text"], json!(20000));
    assert_eq!(site["limits"]["links"]["maxEintraege"], json!(12));
    assert!(!site["open"].as_array().unwrap().contains(&json!("impressum")), "the imprint has its fixed place");
}
