//! Attacks on the tapped notice at a file's head and the preview choice
//! (4933c, card App part `tappreview`): screens that look like the allowed
//! ones, names of object members, an empty chat id, a hidden or silent file,
//! sizes that try to get a preview under 512 KB, types that look like images,
//! and broken questions — the core refuses the tap, makes no preview or
//! refuses the question, and never panics.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "tappreview": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

fn gate(m: &AppModel, chat: Value, group: bool, hidden: bool, notify: bool, screen: &str) -> Value {
    ask(m, "tapGate", json!({ "chatId": chat, "isGroup": group, "hidden": hidden, "wouldNotify": notify, "screen": screen })).unwrap()
}

#[test]
fn only_the_named_screens_redeem() {
    let m = core();
    for screen in ["Menschen", "KREIS", " kreis", "menschen ", "menschen\u{0}", "__proto__", "constructor", "includes", "length", "", "chat", "messages"] {
        for group in [false, true] {
            assert_eq!(gate(&m, json!("c"), group, false, true, screen), json!(format!("screen-{screen}")), "{screen:?} group {group}");
        }
    }
    // a 1:1 file never redeems from the Kreis.
    assert_eq!(gate(&m, json!("c"), false, false, true, "kreis"), json!("screen-kreis"));
    assert_eq!(gate(&m, json!("c"), true, false, true, "kreis"), Value::Null);
    assert_eq!(gate(&m, json!("c"), false, false, true, "menschen"), Value::Null);
}

#[test]
fn hidden_silent_or_unknown_chats_never_open() {
    let m = core();
    for screen in ["menschen", "dashboard", "kreis"] {
        assert_eq!(gate(&m, Value::Null, true, false, true, screen), json!("no-chat"));
        assert_eq!(gate(&m, json!(""), true, false, true, screen), json!("no-chat"));
        assert_eq!(gate(&m, json!("c"), true, true, true, screen), json!("hidden"));
        assert_eq!(gate(&m, json!("c"), true, false, false, screen), json!("silent"));
        // the first refusal wins, as the probe heard it.
        assert_eq!(gate(&m, json!("c"), true, true, false, screen), json!("hidden"));
    }
}

#[test]
fn no_preview_below_512_kb_or_for_look_alikes() {
    let m = core();
    let should = |mime: &str, size: &str| ask(&m, "shouldPreview", json!({ "mime": mime, "size": size })).unwrap();
    for size in ["524287", "524287.9", "0", "-1", "NaN", "-Infinity", "junk", "", "0x7ffff"] {
        assert_eq!(should("image/png", size), json!(false), "{size:?}");
    }
    assert_eq!(should("image/png", "524288"), json!(true));
    assert_eq!(should("image/png", "0x80000"), json!(true));
    for mime in ["imagex/png", "x-image/png", " image/png", "İmage/png", "ımage/png", "audio/ogg", "application/pdf", "image", "\u{0}image/png"] {
        assert_eq!(should(mime, "99999999"), json!(false), "{mime:?}");
        assert_eq!(ask(&m, "previewKind", json!({ "mime": mime })).unwrap(), Value::Null, "{mime:?}");
    }
    assert_eq!(ask(&m, "previewKind", json!({ "mime": "VIDEO/mp4" })).unwrap(), json!("video"));
    assert_eq!(ask(&m, "category", json!({ "mime": "IMAGE/png" })).unwrap(), json!("files"));
    assert_eq!(ask(&m, "category", json!({ "mime": "audio/ogg" })).unwrap(), json!("messages"));
}

#[test]
fn broken_questions_are_refused() {
    let m = core();
    let refused = |v: Value| m.query(Card::App, v).is_err();
    assert!(refused(json!({ "tappreview": { "q": "nope", "a": "{}" } })));
    assert!(refused(json!({ "tappreview": { "q": "category", "a": "[]" } })));
    assert!(refused(json!({ "tappreview": { "q": "category", "a": "{" } })));
    assert!(refused(json!({ "tappreview": { "q": "category", "a": "{\"mime\":5}" } })));
    assert!(refused(json!({ "tappreview": { "q": "shouldPreview", "a": "{\"mime\":\"image/png\",\"size\":600000}" } })));
    assert!(refused(json!({ "tappreview": { "q": "tapGate", "a": "{\"chatId\":\"c\",\"isGroup\":1,\"hidden\":false,\"wouldNotify\":true,\"screen\":\"kreis\"}" } })));
    assert!(refused(json!({ "tappreview": { "q": "tapGate", "a": "{\"chatId\":\"c\",\"isGroup\":true,\"hidden\":false,\"wouldNotify\":true}" } })));
    assert!(refused(json!({ "tappreview": { "q": "tapGate", "a": "{\"chatId\":7,\"isGroup\":true,\"hidden\":false,\"wouldNotify\":true,\"screen\":\"kreis\"}" } })));
    assert!(refused(json!({ "tappreview": { "q": "category", "a": "{}", "x": 1 } })));
}
