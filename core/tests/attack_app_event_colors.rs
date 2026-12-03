//! Attacks on card 0's event colours (4460ax,
//! `core/src/cards/app/event_color.rs`): what is not a colour never counts
//! as a free one, any text gets readable lettering, a very long hex text is
//! read as JavaScript reads it, every free colour is named by a ready one.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    AppModel::new(cx)
}

fn ask(m: &AppModel, q: Value) -> Value {
    let mut args = q.as_object().unwrap().clone();
    let name = args.remove("q").unwrap();
    m.query(Card::App, json!({ "settings": { "q": "color", "ask": name, "args": Value::Object(args).to_string() } })).unwrap()
}

#[test]
fn not_a_colour_is_never_free() {
    let m = model();
    for stored in ["\"<script>\"", "\"#abcg\"", "\"abc\"", "\"#\"", "\"#ａｂｃ\"", "null", "{\"x\":\"#abc\"}", "[\"#abc\"]", "\"url(#abc)\""] {
        let got = ask(&m, json!({ "q": "colorOf", "stored": stored, "tone": "blue" }));
        assert_eq!(got["free"], json!(false), "{stored}");
        assert_eq!(got["value"], json!("blue"), "{stored} goes the palette way");
    }
}

#[test]
fn any_text_gets_lettering() {
    let m = model();
    let long = format!("#{}", "F".repeat(10_000));
    for hex in ["", "#", "#zzzzzz", "-1", "#0x", long.as_str(), "#\u{feff}FFF"] {
        let got = ask(&m, json!({ "q": "ink", "hex": hex }));
        assert!(got["ink"] == json!("#000000") || got["ink"] == json!("#FFFFFF"), "{hex}: {got}");
    }
    // 2^96 - 1 rounds to 2^96: its low 32 bits are 0, black — white lettering.
    let got = ask(&m, json!({ "q": "ink", "hex": format!("#{}", "F".repeat(24)) }));
    assert_eq!(got, json!({ "ink": "#FFFFFF", "outline": false }));
}

#[test]
fn every_free_colour_is_named_by_a_ready_one() {
    let m = model();
    let table = ask(&m, json!({ "q": "readyColors" }));
    let n = table.as_array().unwrap().len();
    assert_eq!(n, 41);
    for i in 0..512u32 {
        let hex = format!("#{:06X}", i.wrapping_mul(0x2F_1C_D3) & 0xFF_FF_FF);
        let f = ask(&m, json!({ "q": "colorFacts", "value": hex, "upper": hex }));
        let name = f["name"].as_u64().unwrap() as usize;
        assert!(name < n, "{hex}");
        if f["ready"].is_null() {
            assert_eq!(f["short"], json!("common.colors.near"), "{hex}");
        }
    }
}
