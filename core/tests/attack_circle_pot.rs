//! Attacks on the circle queues' face (4454ai, card 0's part `delivery`): an
//! item that smuggles a receipt into the order, a mark that is no text, a
//! queue name that wants another family, a space's orders taken from another
//! space, shapes the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Result<Value, ()> {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

/// The marks never ride into the order: the slot carries them, the stored item does not.
#[test]
fn the_marks_never_ride_into_the_order() {
    let m = model();
    let item = r#"{"id":"a","_receipt":{"order":"c-x","attempts":"3","triesUntil":99,"note":"kept"}}"#;
    let slots = ask(&m, json!({ "q": "circleSlots", "queue": "pinboard", "kinds": ["group-area"], "items": format!("[{item}]"), "fresh": [null] })).unwrap();
    let s = &slots[0];
    assert_eq!((s["receipt"].clone(), s["fresh"].clone(), s["attempts"].clone(), s["triesUntil"].clone()), (json!("c-x"), json!(false), json!(3), json!(99)));
    assert_eq!(s["order"]["item"]["_receipt"], json!({ "note": "kept" }), "the receipt marks stay off the stored item");
}

/// A mark that is no text, or empty, is no mark: the item gets a fresh slot.
#[test]
fn a_mark_must_be_a_text() {
    let m = model();
    let marks = ask(&m, json!({ "q": "circleMarks", "items": r#"[{"_receipt":{"order":7}},{"_receipt":{"order":""}},{"_receipt":["order"]},null,"x",[1],{"_receipt":{"order":"ok"}}]"# })).unwrap();
    assert_eq!(marks, json!([{ "mark": null }, { "mark": null }, { "mark": null }, { "skip": true }, { "skip": true }, { "skip": true }, { "mark": "ok" }]));
}

/// A queue's family is fixed by its name; nothing unknown lands in chat or house,
/// and only the timeline and the moments refuse the shelf.
#[test]
fn a_queue_family_is_fixed() {
    let m = model();
    for (q, fam, shelf) in [("edit", "chat", true), ("booking", "house", true), ("pinboard", "circle", true), ("timeline", "circle", false), ("moment", "circle", false), ("Booking", "circle", true), ("house", "circle", true)] {
        assert_eq!(ask(&m, json!({ "q": "circlePot", "queue": q })).unwrap(), json!({ "family": fam, "shelfHolds": shelf }), "{q}");
    }
}

/// A space drops only its own orders, matched exactly.
#[test]
fn a_space_drops_only_its_own() {
    let m = model();
    let orders = r#"[{"target":"t1","receipt":"r1","order":{"item":{"spaceId":"s1"}}},{"target":"t1","receipt":"r2","order":{"item":{"spaceId":"s10"}}},{"target":"t2","receipt":"r3","order":{"item":{"msg":{"spaceId":"s1"}}}},{"target":"t2","receipt":"r4","order":{"item":{"spaceId":null,"msg":{"spaceId":"s1"}}}},{"target":"t3","receipt":"r5","order":{}}]"#;
    assert_eq!(ask(&m, json!({ "q": "circleSpace", "orders": orders, "spaceId": "s1" })).unwrap(), json!([["t1", ["r1"]], ["t2", ["r3", "r4"]]]));
}

/// Shapes the face does not know are refused, not guessed.
#[test]
fn the_face_refuses_what_it_does_not_know() {
    let m = model();
    for q in [
        json!({ "q": "circleSlots", "queue": "pinboard", "kinds": [], "items": "[{}]", "fresh": [null] }),
        json!({ "q": "circleSlots", "queue": "pinboard", "kinds": ["group-area"], "items": "[1]", "fresh": [null] }),
        json!({ "q": "circleItems", "orders": "{}" }),
        json!({ "q": "circleMarks", "items": "not json" }),
        json!({ "q": "circlePot", "queue": "pinboard", "x": 1 }),
    ] {
        assert!(ask(&m, q.clone()).is_err(), "{q}");
    }
}
