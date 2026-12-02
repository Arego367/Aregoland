//! Attacks on the support window's checks (4457ai): what a text must never
//! get past.
//!
//! * The text's limit holds — any whitespace around it changes nothing, past
//!   it nothing goes.
//! * A request's title is never longer than 120 units, never blank when the
//!   text has a word, and never reaches into a later line.
//! * Without an edition the platform is „web"; an edition's version and the
//!   build's hash are joined, blanks left out.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn send(m: &AppModel, op: &str, input: Value) -> Value {
    m.query(Card::App, json!({ "reports": { "q": "send", "op": op, "input": input.to_string() } })).unwrap()
}

#[test]
fn the_text_limit_holds() {
    let m = rig();
    let pad = " \u{a0}\u{3000}\n\t\u{feff}".repeat(100);
    assert_eq!(send(&m, "supportText", json!({ "text": format!("{pad}{}{pad}", "x".repeat(4000)) })), json!(false));
    assert_eq!(send(&m, "supportText", json!({ "text": format!("{pad}{}{pad}", "x".repeat(4001)) })), json!(true));
    assert_eq!(send(&m, "supportText", json!({ "text": "x ".repeat(2001) })), json!(true));
}

#[test]
fn a_title_stays_one_short_line() {
    let m = rig();
    let title = |t: &str| -> Value { serde_json::from_str(send(&m, "ticketTitle", json!({ "text": t })).as_str().unwrap()).unwrap() };
    assert_eq!(title("\n\n  Wort  \nzweite"), json!("Wort"));
    assert_eq!(title(&"ab".repeat(200)).as_str().unwrap().encode_utf16().count(), 120);
    assert!(!title("erste\nzweite").as_str().unwrap().contains('\n'));
    assert_eq!(send(&m, "ticketTitle", json!({ "text": null })), json!("null"));
}

#[test]
fn version_and_platform() {
    let m = rig();
    let ed = |e: Value, git: &str| -> Value { serde_json::from_str(send(&m, "edition", json!({ "edition": e, "git": git })).as_str().unwrap()).unwrap() };
    assert_eq!(ed(Value::Null, ""), json!({ "version": "", "platform": "web" }));
    assert_eq!(ed(json!({ "system": "Android", "version": "0.0.48" }), "abc1234"), json!({ "version": "0.0.48+abc1234", "platform": "Android" }));
    assert_eq!(ed(json!({ "version": "" }), "abc"), json!({ "version": "abc", "platform": "" }));
}
