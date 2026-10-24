//! Attacks on card 7 (3642t): the world's age ceiling is the gate of what a
//! child's device shows (card 7 7.19/7.22, the guardian's world lever 694),
//! and the world's pots take records from the other devices.
//!
//! * A filter's override, in any form JavaScript coerces (`"18"`, `true`,
//!   `null`), never lifts the ceiling above the account's; with the lever
//!   „limited" or „off" the ceiling is 0 whatever the level.
//! * An item above the ceiling never comes out of the feed or by its id —
//!   also when it lies among the loaded items (a wrong level file, a piece
//!   from an earlier, looser ceiling still in memory).
//! * A synced record that is not newer than its deletion note does not
//!   come back; a built-in list can neither be deleted nor renamed from
//!   outside; a foreign record is cut to the limits.
//! * A store that refuses never gets a write reported as taken.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00Z

#[derive(Default)]
struct Refusing {
    inner: MemoryStore,
    full: AtomicBool,
}

impl Store for Refusing {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<Refusing>,
    clock: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(Refusing::default());
    let clock = Arc::new(AtomicI64::new(T0));
    let c = clock.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || c.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, clock }
}

const TONES: &[&str] = &["amber", "green", "teal", "cyan", "blue", "indigo", "violet", "pink"];

impl Rig {
    fn act(&mut self, mut a: Value) -> Value {
        a["palette"] = json!({ "tones": TONES, "fallback": "blue", "legacy": {} });
        self.m.act(Card::World, json!({ "store": a })).unwrap()
    }
    fn content(&self, q: Value) -> Value {
        self.m.query(Card::World, json!({ "content": q })).unwrap()
    }
    fn filters(&mut self) -> Vec<Value> {
        serde_json::from_str(self.act(json!({ "op": "filters" }))["ret"].as_str().unwrap()).unwrap()
    }
    fn lists(&mut self) -> Vec<Value> {
        serde_json::from_str(self.act(json!({ "op": "lists" }))["ret"].as_str().unwrap()).unwrap()
    }
}

fn iso(ms: i64) -> String {
    aregoland_core::js::iso(ms)
}

/// Items of every level, the higher ones first — as if a wrong file had put them in.
fn all_items() -> Value {
    json!([
        { "id": "x18", "broadcaster": "zdf", "category": "movies", "contentType": "video", "title": "Ab 18", "keywords": [], "fsk": 18 },
        { "id": "x16", "broadcaster": "zdf", "category": "movies", "contentType": "video", "title": "Ab 16", "keywords": [], "fsk": 16 },
        { "id": "x12", "broadcaster": "zdf", "category": "news", "contentType": "video", "title": "Ab 12", "keywords": [], "fsk": 12 },
        { "id": "x12s", "broadcaster": "zdf", "category": "news", "contentType": "video", "title": "Zwölf als Text", "keywords": [], "fsk": "12" },
        { "id": "x6", "broadcaster": "kika", "category": "children", "contentType": "video", "title": "Ab 6", "keywords": [], "fsk": 6 },
        { "id": "x0", "broadcaster": "wdr", "category": "children", "contentType": "video", "title": "Ab 0", "keywords": [], "fsk": 0 },
        { "id": "xnone", "broadcaster": "wdr", "category": "children", "contentType": "video", "title": "Ohne Stufe", "keywords": [] },
    ])
}

fn empty_filter() -> Value {
    json!({ "broadcasters": [], "categories": [], "shows": [], "contentTypes": [], "hideKeywords": [] })
}

#[test]
fn an_override_never_lifts_the_ceiling() {
    let r = rig();
    for level in [0, 6, 12, 16] {
        for mode in ["on", "limited", "off"] {
            let account = r.content(json!({ "q": "cap", "level": level, "mode": mode })).as_f64().unwrap();
            assert_eq!(account, if mode == "on" { level as f64 } else { 0.0 }, "level {level} {mode}");
            for over in [json!(18), json!("18"), json!(true), json!(null), json!(16), json!("99"), json!([18]), json!(1e300)] {
                let cap = r.content(json!({ "q": "filterCap", "level": level, "mode": mode, "override": over }));
                if let Some(c) = cap.as_f64() {
                    assert!(c <= account, "level {level} {mode}: override {over} lifted the ceiling to {c}");
                }
            }
        }
    }
}

#[test]
fn nothing_above_the_ceiling_comes_out() {
    let r = rig();
    let items = all_items();
    for (cap, allowed) in [(Some(0.0), vec!["x0"]), (Some(6.0), vec!["x6", "x0"]), (Some(12.0), vec!["x12", "x12s", "x6", "x0"]), (None, vec![])] {
        let mut q = json!({ "q": "feed", "filter": empty_filter(), "items": items });
        if let Some(c) = cap {
            q["cap"] = json!(c);
        }
        let kept: Vec<&str> = r.content(q).as_array().unwrap().iter().map(|i| items[i.as_u64().unwrap() as usize]["id"].as_str().unwrap()).collect();
        assert_eq!(kept, allowed, "feed at cap {cap:?}");
        for id in ["x18", "x16", "x12", "x6", "x0"] {
            let mut q = json!({ "q": "item", "items": items, "id": id });
            if let Some(c) = cap {
                q["cap"] = json!(c);
            }
            let got = r.content(q);
            let fsk = items.as_array().unwrap().iter().find(|i| i["id"] == id).unwrap()["fsk"].as_f64().unwrap();
            if cap.is_some_and(|c| fsk > c) {
                assert!(got.is_null(), "item {id} above cap {cap:?} came out");
            }
        }
    }
    // The show search of a child at 0 offers only what is FSK 0.
    let shows = r.content(json!({ "q": "shows", "level": 12, "mode": "limited", "query": "" }));
    assert_eq!(shows, json!([3]), "only the Maus at 0");
    let visible = r.content(json!({ "q": "visibleShows", "level": 6, "mode": "off", "shows": ["tatort", "maus", "logo"] }));
    assert_eq!(visible, json!([1]));
}

#[test]
fn a_deleted_record_does_not_come_back() {
    let mut r = rig();
    let rec = |name: &str, at: i64| json!({ "id": "f1", "kind": "filter", "name": name, "tone": "blue", "updatedAt": iso(at) }).to_string();
    assert_eq!(r.act(json!({ "op": "saveFilterIn", "record": rec("eins", T0) }))["ret"], json!(true));
    r.clock.store(T0 + 60_000, Ordering::SeqCst);
    assert_eq!(r.act(json!({ "op": "removeFilterIn", "id": "f1" }))["ret"], json!(true));
    // Same time as the deletion, and older: a revival, refused.
    for at in [T0 + 60_000, T0 + 30_000, T0] {
        assert_eq!(r.act(json!({ "op": "saveFilterIn", "record": rec("zurück", at) }))["ret"], json!(false), "revival at {at}");
    }
    assert!(r.filters().iter().all(|f| f["id"] != "f1"));
    // A seen mark beyond 180 days is refused on arrival.
    let old = json!({ "itemId": "s", "updatedAt": iso(T0 - 181 * 86_400_000) }).to_string();
    assert_eq!(r.act(json!({ "op": "saveSeenIn", "record": old }))["ret"], json!(false));
}

#[test]
fn built_in_lists_hold_and_foreign_records_are_cut() {
    let mut r = rig();
    r.lists();
    let rename = json!({ "id": "world-list-for-later", "name": "Gekapert", "builtin": "myHouses", "itemIds": ["a"], "updatedAt": iso(T0 + 1) }).to_string();
    assert_eq!(r.act(json!({ "op": "saveListIn", "record": rename }))["ret"], json!(true));
    for id in ["world-list-for-later", "world-list-my-houses"] {
        assert_eq!(r.act(json!({ "op": "removeListIn", "id": id }))["ret"], json!(false), "{id} deleted");
    }
    let lists = r.lists();
    let fl = lists.iter().find(|l| l["id"] == "world-list-for-later").unwrap();
    assert_eq!(fl["name"], "", "the built-in name stays");
    assert_eq!(fl["builtin"], "forLater", "the built-in kind stays");
    assert!(lists.iter().any(|l| l["id"] == "world-list-my-houses"));
    // A built-in list leaves no deletion note behind either.
    let notes = r.store.inner.get(&keys::AREGOLAND_SYNC_TOMBSTONES).unwrap().map(|b| String::from_utf8(b).unwrap()).unwrap_or_default();
    assert!(!notes.contains("world-list-for-later") && !notes.contains("world-list-my-houses"), "{notes}");

    let wide = json!({
        "id": "f-wide", "name": "n".repeat(5000), "icon": "i".repeat(500),
        "broadcasters": (0..2000).map(|i| format!("b{i}")).collect::<Vec<_>>(),
        "hideKeywords": (0..100).map(|i| format!("{i}-{}", "k".repeat(100))).collect::<Vec<_>>(),
        "updatedAt": iso(T0),
    })
    .to_string();
    assert_eq!(r.act(json!({ "op": "saveFilterIn", "record": wide }))["ret"], json!(true));
    let f = r.filters().into_iter().find(|f| f["id"] == "f-wide").unwrap();
    assert_eq!(f["name"].as_str().unwrap().len(), 60);
    assert_eq!(f["icon"].as_str().unwrap().len(), 40);
    assert_eq!(f["broadcasters"].as_array().unwrap().len(), 500);
    assert_eq!(f["hideKeywords"].as_array().unwrap().len(), 30);
    assert!(f["hideKeywords"].as_array().unwrap().iter().all(|k| k.as_str().unwrap().len() <= 40));
}

#[test]
fn a_refusing_store_never_hears_taken() {
    let mut r = rig();
    let list = json!({ "id": "l", "kind": "list", "name": "L", "tone": "blue", "itemIds": ["x"] }).to_string();
    assert!(r.act(json!({ "op": "saveList", "record": list }))["ret"].is_string());
    r.act(json!({ "op": "removeFilterIn", "id": "gone" }));
    r.store.full.store(true, Ordering::SeqCst);
    r.clock.store(T0 + 1000, Ordering::SeqCst);
    let filter = json!({ "id": "f", "kind": "filter", "name": "F", "tone": "blue" }).to_string();
    let revived = json!({ "id": "gone", "kind": "filter", "name": "G", "tone": "blue", "updatedAt": iso(T0 + 5000) }).to_string();
    for (a, want) in [
        (json!({ "op": "saveFilter", "record": filter }), Value::Null),
        (json!({ "op": "saveFilterIn", "record": revived }), json!(false)),
        (json!({ "op": "addItem", "listId": "l", "itemId": "y" }), Value::Null),
        (json!({ "op": "removeItem", "listId": "l", "itemId": "x" }), Value::Null),
        (json!({ "op": "markSeen", "itemId": "s" }), Value::Null),
        (json!({ "op": "saveSettings", "patch": "{\"displayMode\":\"rows\"}" }), Value::Null),
        (json!({ "op": "removeListIn", "id": "l" }), json!(false)),
    ] {
        let done = r.act(a.clone());
        assert_eq!(done["ret"], want, "{a}");
        assert_eq!(done["events"], json!([]), "{a}: no change announced");
    }
    // The note of the refused revival still stands.
    let notes = String::from_utf8(r.store.inner.get(&keys::AREGOLAND_SYNC_TOMBSTONES).unwrap().unwrap()).unwrap();
    assert!(notes.contains("\"gone\""), "{notes}");
}
