//! Card 11 (the Kreis) against the web app's vectors (circle.json, 3642x;
//! writer `scripts/native-shared/vectors/circle.ts`, written before the web
//! ran these rules on the core): „What is new", the Kreis tile's count and the
//! circle queues' liveness, replayed through the JSON face the web's adapters
//! use — the same answers, the same events, the same stored bytes.

use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    Rig { m: AppModel::new(cx), store }
}

const CHANGED: &str = "aregoland-kreis-news-changed";
const LIVE: &str = "aregoland-kreis-news-live";

/// What the adapter makes of the core's refusal: the TypeError the web code threw.
fn thrown(r: Result<Value, CoreError>) -> Result<Value, Value> {
    match r {
        Ok(v) => Ok(v),
        Err(CoreError::Refused("kreis-news-type-error" | "kreis-tile-type-error")) => Err(json!({ "throws": "TypeError" })),
        Err(e) => panic!("{e}"),
    }
}

impl Rig {
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Circle, json!({ "news": a }))
    }
    fn ask(&self, part: &str, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Circle, json!({ part: q }))
    }
    fn text(&self, key: &LocalKey) -> Value {
        self.store.get(key).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
    fn put(&self, key: &LocalKey, value: &Value) {
        match value.as_str() {
            Some(t) => self.store.put(key, t.as_bytes()).unwrap(),
            None => self.store.remove(key).unwrap(),
        }
    }
}

#[test]
fn the_area_set() {
    let v = vectors();
    let r = rig();
    for a in v["areas"].as_array().unwrap() {
        assert_eq!(r.ask("news", json!({ "q": "isArea", "value": a["v"] })).unwrap(), a["isArea"], "isArea {}", a["v"]);
    }
    assert_eq!(v["kids"], json!(aregoland_core::cards::circle::news::KIDS));
}

#[test]
fn every_news_step_as_the_web_did_it() {
    let v = vectors();
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{name} step {k} ({op})");
            let mut events: Vec<Value> = Vec::new();
            let ret = match op {
                "note" => {
                    let visible = st["visible"].as_bool() != Some(false);
                    let done = thrown(r.act(json!({ "op": "note", "key": st["key"], "area": st["area"], "now": st["now"], "visible": visible })));
                    match done {
                        Ok(d) => {
                            if d["live"] == json!(true) {
                                events.push(json!({ "type": LIVE, "detail": { "key": st["key"], "area": st["area"] } }));
                            }
                            if d["saved"] == json!(true) {
                                events.push(json!(CHANGED));
                            }
                            d["stored"].clone()
                        }
                        Err(t) => t,
                    }
                }
                "viewing" => r.act(json!({ "op": "viewing", "key": st["key"] })).unwrap(),
                "take" => {
                    let d = r.act(json!({ "op": "take", "key": st["key"] })).unwrap();
                    if d["saved"] == json!(true) {
                        events.push(json!(CHANGED));
                    }
                    d["areas"].clone()
                }
                "prune" => {
                    let d = r.act(json!({ "op": "prune", "keep": st["keep"] })).unwrap();
                    if d["saved"] == json!(true) {
                        events.push(json!(CHANGED));
                    }
                    Value::Null
                }
                "keys" => r.ask("news", json!({ "q": "keys" })).unwrap(),
                "raw" => {
                    r.put(&keys::AREGOLAND_KREIS_NEWS, &st["value"]);
                    Value::Null
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(ret, st["ret"], "{at}: answer");
            assert_eq!(Value::Array(events), st["events"], "{at}: events");
            let after = &st["after"];
            assert_eq!(r.text(&keys::AREGOLAND_KREIS_NEWS), after["stored"], "{at}: stored");
            assert_eq!(r.ask("news", json!({ "q": "load" })).unwrap(), after["loaded"], "{at}: loadKreisNews");
            assert_eq!(r.ask("news", json!({ "q": "keys" })).unwrap(), after["keys"], "{at}: kreisNewsKeys");
        }
    }
}

/// The answer as the adapter hands it on: `{ type, text }` of the JS value.
fn shown(answer: &Value) -> Value {
    if let Some(n) = answer.get("nonFinite") {
        return json!({ "type": "number", "text": n });
    }
    match &answer["sum"] {
        Value::String(s) => json!({ "type": "string", "text": s }),
        Value::Number(n) => {
            let f = n.as_f64().unwrap();
            let text = if f.fract() == 0.0 && f.abs() < 1e21 { format!("{}", f as i64) } else { format!("{f}") };
            json!({ "type": "number", "text": text })
        }
        other => panic!("no sum: {other}"),
    }
}

#[test]
fn the_tile_count_as_the_web_counted() {
    let v = vectors();
    for t in v["tile"].as_array().unwrap() {
        let name = t["name"].as_str().unwrap();
        let r = rig();
        r.put(&keys::AREGOLAND_CHATS, &t["chats"]);
        let got = match thrown(r.ask("tile", json!({ "q": "unread", "hiddenAt": t["hiddenAt"] }))) {
            Ok(a) => shown(&a),
            Err(t) => t,
        };
        assert_eq!(got, t["count"], "tile {name}");
    }
}

#[test]
fn the_circle_queues_liveness() {
    let v = vectors();
    for sc in v["queues"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let r = rig();
        for (k, val) in sc["put"].as_object().unwrap() {
            r.store.put(&LocalKey::known(k).unwrap(), val.as_str().unwrap().as_bytes()).unwrap();
        }
        for a in sc["asks"].as_array().unwrap() {
            let at = format!("{name} {} @{}", a["room"], a["now"]);
            assert_eq!(r.ask("queues", json!({ "q": "live", "roomId": a["room"], "now": a["now"] })).unwrap(), a["live"], "{at}: live");
            assert_eq!(r.ask("queues", json!({ "q": "liveRooms", "now": a["now"] })).unwrap(), a["rooms"], "{at}: rooms");
        }
    }
}

#[test]
fn unknown_shapes_are_refused() {
    let mut r = rig();
    for bad in [
        json!({ "news": { "op": "note", "key": "g", "area": "moments", "now": 1, "visible": true, "extra": 1 } }),
        json!({ "news": { "op": "explode" } }),
        json!({ "news": { "op": "take" } }),
        json!({ "tile": { "q": "unread", "hiddenAt": [] } }),
        json!({ "news": {}, "tile": {} }),
    ] {
        assert!(matches!(r.m.act(Card::Circle, bad.clone()), Err(CoreError::Format(_))), "act {bad}");
    }
    for bad in [
        json!({ "news": { "q": "keys", "extra": 1 } }),
        json!({ "tile": { "q": "unread" } }),
        json!({ "tile": { "q": "unread", "hiddenAt": [-1] } }),
        json!({ "queues": { "q": "live", "roomId": "r" } }),
        json!({ "queues": { "q": "nope" } }),
        json!({ "moments": { "q": "x" } }),
    ] {
        assert!(matches!(r.m.query(Card::Circle, bad.clone()), Err(CoreError::Format(_))), "query {bad}");
    }
}
