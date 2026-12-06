//! The age level, against the web app's vectors (fsk.json, 3642bf; writer
//! `scripts/native-shared/vectors/fsk.ts`, written before the web ran it on the
//! core): card 0's FSK part replays every step through the JSON face the web's
//! adapters use, and gives the same answers and stores the same bytes.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/fsk.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

impl Rig {
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::App, json!({ "fsk": a })).unwrap_or_else(|e| panic!("{a}: {e}"))["ret"].clone()
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::App, json!({ "fsk": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn text(&self, key: &LocalKey) -> Value {
        self.store.get(key).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
}

/// JSON numbers as the TS writer's JSON has them: 12 and 12.0 are one.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(a, b)| same(a, b)),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same(v, w))),
        _ => a == b,
    }
}

#[test]
fn level_sets_as_the_web_reads_them() {
    let v = vectors();
    let r = rig();
    for c in v["levelSets"].as_array().unwrap() {
        let set = r.ask(json!({ "q": "levels", "value": c["input"] }));
        assert!(same(&set, &c["set"]), "{}: {set} vs {}", c["input"], c["set"]);
        let levels = if set.is_null() { Value::Null } else { set.clone() };
        assert!(same(&r.ask(json!({ "q": "levelsFloor", "levels": levels })), &c["floor"]), "{} floor", c["input"]);
        for (l, want) in c["allowed"].as_object().unwrap() {
            let got = r.ask(json!({ "q": "levelAllowed", "levels": levels, "level": l.parse::<f64>().unwrap() }));
            assert_eq!(&got, want, "{} allowed {l}", c["input"]);
        }
    }
    for c in v["fromFloor"].as_array().unwrap() {
        assert!(same(&r.ask(json!({ "q": "levelsFromFloor", "level": c["level"] })), &c["set"]));
    }
}

#[test]
fn every_writer_step_by_step() {
    let v = vectors();
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let op = st["op"].as_str().unwrap();
            let ret = match op {
                "init" => r.act(json!({ "op": "init" })),
                "save" => r.act(json!({ "op": "save", "record": st["record"] })),
                "self" => r.act(json!({ "op": "self", "level": st["level"] })),
                "account" => r.act(json!({ "op": "account", "level": st["level"], "askedAt": st.get("askedAt") })),
                "guardian" => r.act(json!({ "op": "guardian", "level": st["level"] })),
                "wallet" => r.act(json!({ "op": "wallet", "level": st["level"] })),
                "synced" => r.act(json!({ "op": "synced", "level": st["level"], "selfSet": st["selfSet"] })),
                "provenAge" => r.act(json!({ "op": "provenAge", "age": st["age"] })),
                "relock" => r.act(json!({ "op": "relock" })),
                "stale" => r.ask(json!({ "q": "stale", "current": r.ask(json!({ "q": "load" })), "orderLevel": st["orderLevel"], "orderTs": st["orderTs"] })),
                "locked" => r.ask(json!({ "q": "locked", "current": r.ask(json!({ "q": "load" })) })),
                "raisedSince" => r.ask(json!({ "q": "raisedSince", "since": st["since"] })),
                "onboarding" => {
                    let before = r.ask(json!({ "q": "onboardingDone" }));
                    r.act(json!({ "op": "markOnboarding" }));
                    json!([before, r.ask(json!({ "q": "onboardingDone" }))])
                }
                "server" => r.act(json!({ "op": "serverAccount", "level": st.get("level"), "isChild": st.get("isChild") })),
                "raw" => {
                    let key = LocalKey::known(st["key"].as_str().unwrap()).unwrap();
                    match st["value"].as_str() {
                        Some(t) => r.store.put(&key, t.as_bytes()).unwrap(),
                        None => r.store.remove(&key).unwrap(),
                    }
                    Value::Null
                }
                "floorSeen" => r.ask(json!({ "q": "floorSeen", "space": st["space"], "setAt": st["setAt"] })),
                "floorMark" => r.act(json!({ "op": "floorMark", "space": st["space"], "setAt": st["setAt"] })),
                other => panic!("no op {other}"),
            };
            let at = format!("{name} step {k} ({op})");
            assert!(same(&ret, &st["ret"]), "{at}: answer {ret} vs {}", st["ret"]);
            let after = &st["after"];
            let store = &after["store"];
            assert_eq!(r.text(&keys::AREGOLAND_FSK), store["aregoland_fsk"], "{at}: stored record");
            assert_eq!(r.text(&keys::AREGOLAND_PROVEN_AGE), store["aregoland_proven_age"], "{at}: proven age");
            assert_eq!(r.text(&keys::AREGOLAND_ONBOARDING_DONE), store["aregoland_onboarding_done"], "{at}: onboarding");
            assert_eq!(r.text(&keys::AREGOLAND_FSK_FLOOR_SEEN), store["aregoland_fsk_floor_seen"], "{at}: floor seen");
            assert!(same(&r.ask(json!({ "q": "load" })), &after["fsk"]), "{at}: loadFsk");
            assert!(same(&r.ask(json!({ "q": "localLevel" })), &after["localLevel"]), "{at}: localFskLevel");
            assert!(same(&r.ask(json!({ "q": "level" })), &after["level"]), "{at}: loadFskLevel");
            assert!(same(&r.ask(json!({ "q": "provenAge" })), &after["provenAge"]), "{at}: proven age");
            assert_eq!(r.ask(json!({ "q": "unverified" })), after["unverified"], "{at}: isAccountUnverified");
            assert_eq!(r.ask(json!({ "q": "eudiAge" })), after["eudiAge"], "{at}: isEudiVerifiedAge");
            assert_eq!(r.ask(json!({ "q": "selfDetermined" })), after["selfDetermined"], "{at}: isChildSelfDetermined");
        }
    }
}

#[test]
fn the_catalogue_and_its_gates() {
    let v = vectors();
    let mut r = rig();
    let cat = r.ask(json!({ "q": "catalogue" }));
    assert!(same(&cat["required"], &v["catalogue"]["required"]), "FSK_REQUIRED");
    assert_eq!(cat["clientOnly"], v["catalogue"]["clientOnly"]);
    for g in v["gates"].as_array().unwrap() {
        let level = g["level"].as_i64().unwrap();
        let rec = json!({ "level": level, "verified": level > 0, "verifiedAt": null, "method": if level > 0 { json!("self") } else { Value::Null } });
        r.store.remove(&keys::AREGOLAND_FSK).unwrap();
        r.act(json!({ "op": "save", "record": rec.to_string() }));
        for (f, want) in g["features"].as_object().unwrap() {
            assert_eq!(&r.ask(json!({ "q": "has", "feature": f })), want, "level {level}: {f}");
        }
        for (s, want) in g["screensBlocked"].as_object().unwrap() {
            assert_eq!(&r.ask(json!({ "q": "screenBlocked", "screen": s })), want, "level {level}: screen {s}");
        }
        for (b, want) in g["bedienung"].as_object().unwrap() {
            assert_eq!(&r.ask(json!({ "q": "mayReadBedienung", "file": b })), want, "level {level}: {b}");
        }
    }
    for (screen, tile) in v["tiles"].as_object().unwrap() {
        assert_eq!(&r.ask(json!({ "q": "tileForScreen", "screen": screen })), tile, "{screen}");
    }
}

/// The tile gate's inputs from other cards and the platform (they come with
/// the question until those cards run in the core).
#[test]
fn the_tile_gate_takes_the_other_cards_inputs() {
    let mut r = rig();
    r.act(json!({ "op": "self", "level": 18 }));
    let shown = |r: &Rig, id: &str, inputs: Value| r.ask(json!({ "q": "tileShown", "id": id, "inputs": inputs })) == json!(true);
    assert!(shown(&r, "world", json!({})));
    assert!(!shown(&r, "world", json!({ "childWorldOff": true })));
    assert!(!shown(&r, "community", json!({ "spacesTileHidden": true })));
    assert!(!shown(&r, "money", json!({ "appleApp": true })));
    assert!(shown(&r, "money", json!({ "childWorldOff": true, "spacesTileHidden": true })));
    assert!(r.ask(json!({ "q": "tileReachable", "screen": "settings", "inputs": { "appleApp": true } })) == json!(true));
    assert!(r.ask(json!({ "q": "tileReachable", "screen": "money", "inputs": { "appleApp": true } })) == json!(false));
    r.act(json!({ "op": "self", "level": 0 }));
    assert!(!shown(&r, "discover", json!({})));
    // An input name the gate does not know is refused, never ignored.
    assert!(r.m.query(Card::App, json!({ "fsk": { "q": "tileShown", "id": "world", "inputs": { "childWorldOf": true } } })).is_err());
}

/// A question or action without members still refuses members it does not
/// have (3642bg finding: serde lets them through on a unit variant).
#[test]
fn memberless_questions_refuse_unknown_members() {
    let mut r = rig();
    for q in ["load", "localLevel", "level", "unverified", "eudiAge", "selfDetermined", "provenAge", "onboardingDone", "consent", "serverAccount", "catalogue"] {
        assert!(r.m.query(Card::App, json!({ "fsk": { "q": q, "extra": 1 } })).is_err(), "{q}");
        assert!(r.m.query(Card::App, json!({ "fsk": { "q": q } })).is_ok(), "{q} plain");
    }
    for op in ["init", "relock", "markOnboarding", "recordConsent", "resetServerAccount"] {
        assert!(r.m.act(Card::App, json!({ "fsk": { "op": op, "extra": 1 } })).is_err(), "{op}");
    }
}
