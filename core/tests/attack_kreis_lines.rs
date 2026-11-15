//! Attacks on the lines of the row above the group list (4454bl, card 0's
//! part `delivery`): an AL-ID that tries to show as a name, a person half
//! acknowledged, a title that tries to run long or hide in whitespace, a
//! person counted twice, shapes the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: f64 = 1_800_000_000_000.0;
const PAST: f64 = NOW - 1.0;
const LATER: f64 = NOW + 1_000.0;

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Result<Value, ()> {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

fn lines(m: &AppModel, entries: Value, known: Value, members: Value, same: Value) -> Value {
    ask(m, json!({ "q": "srRows", "part": "kreisLines", "entries": entries, "known": known, "members": members, "same": same, "now": NOW })).unwrap()
}

/// An AL-ID is never a name — not as a contact, not as a member.
#[test]
fn an_al_id_never_shows() {
    let m = model();
    let e = json!([{ "key": "k", "target": "d", "triesUntil": PAST }]);
    for id in ["AL-7F3A-99", "al-abc", " AL-X "] {
        let l = lines(&m, e.clone(), json!({ "d": id }), json!([{ "deviceId": "d", "displayName": id }]), json!([]));
        assert_eq!(l[0]["names"], json!([null]), "{id}");
    }
    let l = lines(&m, e, json!({ "d": "AL-" }), json!([]), json!([]));
    assert_eq!(l[0]["names"], json!(["AL-"]), "no id after the dash is a word");
}

/// A person counts only once all of its devices' trying ended — and once.
#[test]
fn a_person_counts_whole_and_once() {
    let m = model();
    let same = json!([["a1", "a2"], ["a2", "a1"]]);
    let known = json!({ "a1": "Anna Muster", "a2": "Anna Muster" });
    let half = lines(&m, json!([{ "key": "k", "target": "a1", "triesUntil": PAST }, { "key": "k", "target": "a2", "triesUntil": LATER }, { "key": "k", "target": "b", "triesUntil": PAST }]), known.clone(), json!([]), same.clone());
    assert_eq!(half[0]["names"], json!([null]), "Anna's second device still tries; b has no name");
    let whole = lines(&m, json!([{ "key": "k", "target": "a1", "triesUntil": PAST }, { "key": "k", "target": "a2", "triesUntil": PAST }]), known, json!([]), same);
    assert_eq!(whole[0]["names"], json!(["Anna"]), "one person, one name");
}

/// A Sendung that still tries everywhere has no line.
#[test]
fn only_a_not_delivered_sendung_stands() {
    let m = model();
    assert_eq!(lines(&m, json!([{ "key": "k", "target": "b", "triesUntil": LATER }]), json!({}), json!([]), json!([])), json!([]));
}

/// Titles fold their whitespace, never run past forty units, never come from a non-text.
#[test]
fn titles_stay_short_and_real() {
    let m = model();
    let what = |queue: &str, item: Value| ask(&m, json!({ "q": "srRows", "part": "kreisWhat", "queue": queue, "item": item.to_string() })).unwrap();
    assert_eq!(what("poll", json!({ "question": "\t\n " }))["title"], Value::Null);
    assert_eq!(what("poll", json!({ "question": ["Grillen?"] }))["title"], Value::Null);
    let long = what("poll", json!({ "question": "😀".repeat(30) }))["title"].as_str().unwrap().to_string();
    assert!(long.encode_utf16().count() <= 40 && long.ends_with('…'), "{long}");
    assert_eq!(what("pinboard", json!({ "text": "a  \n\n  b" }))["title"], "a b");
    assert_eq!(what("timeline", json!({ "title": "x" }))["title"], Value::Null, "a queue without a title has none");
    assert_eq!(ask(&m, json!({ "q": "srRows", "part": "kreisTitle", "entry": json!({ "text": " ", "link": "l" }).to_string() })).unwrap(), "l");
}

/// Unknown shapes are refused.
#[test]
fn unknown_shapes_are_refused() {
    let m = model();
    assert!(ask(&m, json!({ "q": "srRows", "part": "kreisWhat", "queue": "poll", "item": { "question": "x" } })).is_err(), "the item is its text");
    assert!(ask(&m, json!({ "q": "srRows", "part": "kreisLines", "entries": [{ "key": "k" }], "known": {}, "members": [], "same": [], "now": NOW })).is_err());
    assert!(ask(&m, json!({ "q": "srRows", "part": "kreisLines", "entries": [], "known": [], "members": [], "same": [], "now": NOW })).is_err());
}
