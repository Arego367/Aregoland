//! Attacks on the account card's guardian apply part (3900f): a guardian's
//! setting on the child device must not be bent by forged, replayed or
//! foreign input — an envelope for another device or changed on the way, a
//! category that is none, a value from 12, a level the guardian may not set,
//! a stale order, quiet windows out of bounds, a screen behind an age tile.

use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const ME: &str = "0123456789abcdef01234567";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    Rig { m: AppModel::new(cx), store }
}

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-guardian-apply.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn child() -> Value {
    json!({ "self": false, "languages": ["de", "en"], "blockedScreens": ["discover"], "quiet": "{\"enabled\":false,\"windows\":[]}", "fsk": { "level": 6, "method": "parent", "verified": false, "verifiedAt": null } })
}

impl Rig {
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "guardianApply": a })).map_err(|e| e.to_string())
    }
    fn apply(&mut self, k: &str, payload: &str, facts: Value) -> Value {
        self.act(json!({ "op": "apply", "kategorie": k, "payload": payload, "facts": facts })).unwrap()
    }
    fn written(&self) -> Vec<String> {
        let all: [(&str, LocalKey); 9] = [
            ("language", keys::AREGOLAND_LANGUAGE),
            ("start", keys::AREGOLAND_START_SCREEN),
            ("settings", keys::AREGOLAND_CHILD_SETTINGS),
            ("likes", keys::AREGOLAND_CHILD_ROOM_LIKES),
            ("votes", keys::AREGOLAND_CHILD_CALL_VOTES),
            ("links", keys::AREGOLAND_CHILD_ALLOW_LINKS),
            ("world", keys::AREGOLAND_CHILD_WORLD_MODE),
            ("search", keys::AREGOLAND_CHILD_SPACE_SEARCH),
            ("fsk", keys::AREGOLAND_GUARDIAN_FSK_LAST),
        ];
        all.iter().filter(|(_, k)| self.store.get(k).unwrap().is_some()).map(|(n, _)| n.to_string()).collect()
    }
}

fn unknown(plan: &Value) -> bool {
    plan["result"] == json!({ "applied": false, "changed": false, "unknown": true }) && plan["effect"].is_null()
}

fn acked(plan: &Value) -> bool {
    plan["result"] == json!({ "applied": true, "changed": false, "ignored": true }) && plan["effect"].is_null()
}

#[test]
fn an_envelope_for_another_device_or_changed_on_the_way_does_not_open() {
    let v = vectors();
    let mut r = rig();
    let mine = v["keys"]["mine"].to_string();
    for s in v["steps"].as_array().unwrap().iter().filter(|s| s["op"] == json!("sealed")) {
        let opened = r.act(json!({ "op": "open", "deviceId": ME, "jwk": mine, "payload": s["sealed"] }));
        let clean = s["to"] == json!("me") && s.get("mangle").is_none();
        assert_eq!(opened.is_ok(), clean, "{}", s["kategorie"]);
    }
    // The right key under another device id: the envelope is bound to the id.
    let one = v["steps"].as_array().unwrap().iter().find(|s| s["op"] == json!("sealed") && s["to"] == json!("me")).unwrap();
    assert!(r.act(json!({ "op": "open", "deviceId": "ffffffffffffffffffffffff", "jwk": mine, "payload": one["sealed"] })).is_err());
    // A key without its private half cannot open anything sealed.
    let public = json!({ "kty": "EC", "crv": "P-256", "x": v["keys"]["mine"]["x"], "y": v["keys"]["mine"]["y"] }).to_string();
    assert!(r.act(json!({ "op": "open", "deviceId": ME, "jwk": public, "payload": one["sealed"] })).is_err());
}

#[test]
fn a_forged_category_writes_nothing() {
    let mut r = rig();
    for k in ["__proto__", "constructor", "toString", "hasOwnProperty", "", "Language", "language ", "diagnostics", "call_diagnostics"] {
        assert!(unknown(&r.apply(k, "true", child())), "{k}");
    }
    assert!(r.written().is_empty(), "{:?}", r.written());
}

#[test]
fn from_twelve_nothing_is_taken_over_but_rewards() {
    let mut r = rig();
    let mut twelve = child();
    twelve["self"] = json!(true);
    twelve["fsk"] = json!({ "level": 12, "method": "eudi", "verified": true });
    for (k, p) in [("allow_links", "true"), ("world", "on"), ("calls", "true"), ("fsk", "6"), ("language", "en"), ("visible_spaces", "null"), ("strangers", "true"), ("nope", "x")] {
        assert!(acked(&r.apply(k, p, twelve.clone())), "{k}");
    }
    assert!(r.written().is_empty(), "{:?}", r.written());
    assert_eq!(r.apply("rewards", "{}", twelve)["effect"], json!({ "rewards": true }));
}

#[test]
fn a_guardian_sets_no_level_but_zero_and_six() {
    let mut r = rig();
    for p in ["12", "16", "18", "7", "-6", "{\"level\":18,\"ts\":\"2026-10-30T13:00:00.000Z\"}", "{\"level\":\"16\"}", "[18]", "6e0x"] {
        // Nothing above 6 ever comes out; what JavaScript reads as no level
        // (an array has no `level`, `Number("")` is 0) is the strict end.
        let plan = r.apply("fsk", p, child());
        assert!(plan["effect"].is_null() || plan["effect"] == json!({ "fsk": 0 }), "{p}: {plan}");
    }
    r.store.remove(&keys::AREGOLAND_GUARDIAN_FSK_LAST).unwrap();
    // An old order to 12 is acknowledged so it ends, never applied.
    assert!(acked(&r.apply("fsk", "12", child())));
    assert!(r.written().is_empty(), "{:?}", r.written());
    // A twelve-year-old is not lowered by any order, fresh or old.
    let mut twelve = child();
    twelve["fsk"] = json!({ "level": 12, "method": "eudi", "verified": true });
    assert!(acked(&r.apply("fsk", "{\"level\":0,\"ts\":\"2099-01-01T00:00:00.000Z\"}", twelve)));
}

#[test]
fn a_stale_order_does_not_lower_the_level() {
    let mut r = rig();
    let mut now = child();
    now["fsk"] = json!({ "level": 6, "method": "parent", "verified": false, "verifiedAt": "2026-10-30T13:30:00.000Z" });
    assert!(acked(&r.apply("fsk", "{\"level\":0,\"ts\":\"2026-10-30T13:00:00.000Z\"}", now.clone())));
    assert_eq!(r.apply("fsk", "{\"level\":0,\"ts\":\"2026-10-30T13:45:00.000Z\"}", now)["effect"], json!({ "fsk": 0 }));
}

#[test]
fn quiet_windows_out_of_bounds_are_not_taken() {
    let mut r = rig();
    let w = |o: Value| {
        let mut b = json!({ "id": "w", "label": "x", "start": "08:00", "end": "09:00", "days": [1] });
        for (k, v) in o.as_object().unwrap() {
            b[k] = v.clone();
        }
        b
    };
    let bad = [
        json!({ "windows": (0..21).map(|_| w(json!({}))).collect::<Vec<_>>() }),
        json!({ "windows": [w(json!({ "start": "24:00" }))] }),
        json!({ "windows": [w(json!({ "end": "9:00" }))] }),
        json!({ "windows": [w(json!({ "start": "08:00 " }))] }),
        json!({ "windows": [w(json!({ "days": [7] }))] }),
        json!({ "windows": [w(json!({ "days": [-1] }))] }),
        json!({ "windows": [w(json!({ "days": [0, 1, 2, 3, 4, 5, 6, 0] }))] }),
        json!({ "windows": [w(json!({ "days": ["1"] }))] }),
        json!({ "windows": [w(json!({ "days": 1 }))] }),
        json!({ "windows": [5] }),
        json!({ "windows": "08:00-09:00" }),
    ];
    for b in bad {
        assert!(unknown(&r.apply("quiet_hours", &b.to_string(), child())), "{b}");
    }
    // Long texts are cut, never stored as they came.
    let long = json!({ "enabled": true, "windows": [w(json!({ "id": "i".repeat(200), "label": "l".repeat(200) }))] });
    let plan = r.apply("quiet_hours", &long.to_string(), child());
    let settings: Value = serde_json::from_str(plan["effect"]["quietHours"].as_str().unwrap()).unwrap();
    assert_eq!(settings["windows"][0]["id"].as_str().unwrap().len(), 64);
    assert_eq!(settings["windows"][0]["label"].as_str().unwrap().len(), 60);
}

#[test]
fn a_screen_behind_an_age_tile_is_not_the_start_screen() {
    let mut r = rig();
    assert!(acked(&r.apply("start_screen", "discover", child())));
    assert!(unknown(&r.apply("start_screen", "settings", child())));
    assert!(unknown(&r.apply("start_screen", "javascript:alert(1)", child())));
    assert!(r.written().is_empty(), "{:?}", r.written());
}

#[test]
fn only_texts_reach_the_house_list() {
    let mut r = rig();
    r.apply("visible_spaces", r#"["h1",5,{"id":"h2"},null,["h3"],"h4"]"#, child());
    let stored = String::from_utf8(r.store.get(&keys::AREGOLAND_CHILD_SETTINGS).unwrap().unwrap()).unwrap();
    assert_eq!(stored, r#"{"visibleSpaceIds":["h1","h4"]}"#);
    assert!(unknown(&r.apply("visible_spaces", r#"{"0":"h1"}"#, child())));
}

#[test]
fn malformed_calls_are_refused_at_the_border() {
    let mut r = rig();
    assert!(r.act(json!({ "op": "apply", "kategorie": "world", "payload": "off" })).is_err());
    assert!(r.act(json!({ "op": "apply", "kategorie": "world", "payload": 5, "facts": child() })).is_err());
    assert!(r.act(json!({ "op": "apply", "kategorie": "world", "payload": "off", "facts": { "self": "no" } })).is_err());
    assert!(r.act(json!({ "op": "apply", "kategorie": "world", "payload": "off", "facts": child(), "x": 1 })).is_err());
    assert!(r.act(json!({ "op": "seal", "deviceId": ME, "jwk": "{}", "plaintext": "x" })).is_err(), "no sealing here");
    assert!(r.act(json!({ "op": "open", "deviceId": ME, "jwk": "{not json", "payload": "x" })).is_err());
    assert!(r.written().is_empty());
}
