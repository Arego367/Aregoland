//! Card 8 Discover under attack (3642u). The card holds one permission-like
//! answer — the screen's gate: below `tile:discover` (FSK 18) Entdecken shows
//! nothing, whatever the stored choice says (card 8 head, 2947d; catalogue
//! rule 1) — and one stored value that must stay on this device (385i).
//!
//! * A blocked screen answers `null` for any list, however it was crafted.
//! * A stored text, however hostile (deep nesting, huge lists, look-alike ids,
//!   `__proto__`), never yields an id outside the six, never a repeat, and
//!   never fewer than six rows.
//! * A save, whatever device id it is handed, writes only into the per-device
//!   family, whose reach is „stays on this device".

use std::sync::Arc;

use aregoland_core::doors::{families, Reach, StayReason};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const IDS: [&str; 6] = ["dating", "friends", "travel", "events", "networking", "politik"];

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    (AppModel::new(cx), store)
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Discover, json!({ "categories": q })).unwrap()
}

/// Six rows, each a known id once, `visible` a boolean.
fn assert_clean(prefs: &Value, what: &str) {
    let rows = prefs.as_array().unwrap_or_else(|| panic!("{what}: no list"));
    assert_eq!(rows.len(), 6, "{what}: six rows");
    let mut ids: Vec<&str> = rows.iter().map(|r| r["id"].as_str().unwrap()).collect();
    assert!(rows.iter().all(|r| r["visible"].is_boolean() && r.as_object().unwrap().len() == 2), "{what}: only id and visible");
    ids.sort();
    let mut want = IDS.to_vec();
    want.sort();
    assert_eq!(ids, want, "{what}: the six, each once");
}

#[test]
fn a_blocked_screen_shows_nothing_whatever_the_list() {
    let (m, _) = rig();
    let all_on = json!(IDS.iter().map(|id| json!({ "id": id, "visible": true })).collect::<Vec<_>>()).to_string();
    for prefs in [all_on.as_str(), "[]", "[{\"id\":\"politik\",\"visible\":true}]", "[null]", "{", "\"x\""] {
        assert_eq!(ask(&m, json!({ "q": "shown", "prefs": prefs, "screenBlocked": true })), Value::Null, "{prefs}");
    }
    // The same list behind an open gate does show — the gate is what held it.
    assert_eq!(ask(&m, json!({ "q": "shown", "prefs": all_on, "screenBlocked": false })).as_array().unwrap().len(), 6);
}

#[test]
fn a_hostile_stored_text_never_yields_a_foreign_or_missing_row() {
    let (m, store) = rig();
    let key = families::AREGOLAND_DISCOVER_CATEGORIES_V1_.key("dev");
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    let big = format!("[{}]", vec![r#"{"id":"politik","visible":false}"#; 50_000].join(","));
    let hostile = [
        deep.as_str(),
        big.as_str(),
        r#"[{"id":"__proto__","visible":true},{"id":"constructor"},{"id":"politik ","visible":true},{"id":"POLITIK"},{"id":["politik"]},{"id":{"toString":"politik"}}]"#,
        r#"[{"id":"dating\u0000","visible":true},{"id":"dating","visible":false},{"id":"dating","visible":true}]"#,
        r#"[{"id":"\ud800politik"},{"id":"politik\udfff"}]"#,
        "\u{feff}[]",
        "[1e999999,-0,NaN]",
    ];
    for text in hostile {
        store.put(&key, text.as_bytes()).unwrap();
        let got = ask(&m, json!({ "q": "load", "deviceId": "dev" }));
        assert_clean(&got, &text.chars().take(40).collect::<String>());
    }
    // An escaped id IS the id (JSON.parse reads `i` as `i`), its first entry wins.
    store.put(&key, br#"[{"id":"dating","visible":false},{"id":"dating","visible":true}]"#).unwrap();
    assert_eq!(ask(&m, json!({ "q": "load", "deviceId": "dev" }))[0], json!({ "id": "dating", "visible": false }));
}

#[test]
fn a_save_stays_in_the_per_device_family() {
    let (mut m, store) = rig();
    let fam = families::AREGOLAND_DISCOVER_CATEGORIES_V1_;
    assert_eq!(fam.key("x").reach(), Reach::Stays(StayReason::Device), "the choice never travels");
    for device in ["../aregoland_fsk", "aregoland_fsk", "\u{0}", "dev\nB", "dev"] {
        let done = m.act(Card::Discover, json!({ "categories": { "op": "save", "deviceId": device, "prefs": "[]" } })).unwrap();
        assert_eq!(done, json!(true), "{device:?}");
    }
    let names: Vec<String> = store.members(&fam).unwrap().iter().map(|k| k.name().to_string()).collect();
    assert_eq!(names.len(), 5);
    assert!(names.iter().all(|n| n.starts_with(fam.prefix())), "{names:?}");
    assert_eq!(store.get(&aregoland_core::doors::keys::AREGOLAND_FSK).unwrap(), None, "no other key was touched");
}
