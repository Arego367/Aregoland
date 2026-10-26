//! The cross-owner outbox against the web app's vectors (cross-owner-outbox.json,
//! 3835cb card 10; writer `scripts/native-shared/vectors/cross-owner-outbox.ts`,
//! written before the web ran it on the core): every step of the writer is
//! played again on the core's store at the same clock, and after each the
//! answer and the three stored texts are the same; then the chunk checks, the
//! plan, the waits, the file limit and the messages.

use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn key(name: &str) -> LocalKey {
    match name {
        "aregoland_cross_owner_outbox" => keys::AREGOLAND_CROSS_OWNER_OUTBOX,
        "aregoland_cross_owner_quota" => keys::AREGOLAND_CROSS_OWNER_QUOTA,
        "aregoland_cross_owner_received" => keys::AREGOLAND_CROSS_OWNER_RECEIVED,
        other => panic!("no store {other}"),
    }
}

impl Rig {
    fn new(now: i64) -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(now) });
        Rig { m, store }
    }
    fn raw(&self, name: &str) -> Value {
        match self.store.get(&key(name)).unwrap() {
            Some(b) => Value::String(String::from_utf8(b).unwrap()),
            None => Value::Null,
        }
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "crossOwnerOutbox": q })).unwrap()
    }
    /// The call as the writer made it, its answer as the web wrote it.
    fn play(&mut self, call: &Value) -> Value {
        if let Some(k) = call["set"].as_str() {
            match call["text"].as_str() {
                Some(t) => self.store.put(&key(k), t.as_bytes()).unwrap(),
                None => self.store.remove(&key(k)).unwrap(),
            }
            return Value::Null;
        }
        if call.get("q").is_some() {
            let out = self.ask(call.clone());
            return match call["q"].as_str().unwrap() {
                "outbox" => out,
                _ => Value::String(out.to_string()),
            };
        }
        let out = match self.m.act(Card::Cloud, json!({ "crossOwnerOutbox": call })) {
            Ok(v) => v,
            Err(e) => {
                assert!(e.to_string().contains("TypeError"), "{call}: {e}");
                return Value::String(r#"{"throws":"TypeError"}"#.into());
            }
        };
        Value::String(match call["op"].as_str().unwrap() {
            "enqueue" => format!(r#"{{"ok":{},"expired":{}}}"#, out["ok"], out["expired"].as_str().unwrap()),
            "expire" => out.as_str().unwrap().to_string(),
            "remove" => out.as_str().unwrap_or("null").to_string(),
            "status" | "markReceived" => return Value::Null,
            _ => out.to_string(),
        })
    }
}

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cross-owner-outbox.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn every_step_of_the_outbox_the_received_list_and_the_offers() {
    let v = vectors();
    let mut r = Rig::new(v["now"].as_i64().unwrap());
    for s in v["steps"].as_array().unwrap() {
        let name = s["name"].as_str().unwrap();
        let ret = r.play(&s["call"]);
        assert_eq!(ret, s["ret"], "answer of {name}");
        assert_eq!(r.raw("aregoland_cross_owner_outbox"), s["outbox"], "outbox after {name}");
        assert_eq!(r.raw("aregoland_cross_owner_quota"), s["quota"], "quota after {name}");
        assert_eq!(r.raw("aregoland_cross_owner_received"), s["received"], "received after {name}");
    }
}

#[test]
fn chunks_plan_limits_and_messages() {
    let v = vectors();
    let r = Rig::new(v["now"].as_i64().unwrap());
    for c in v["chunks"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "chunk", "seq": c["seq"], "chars": c["chars"] })), c["ret"], "{c}");
    }
    for f in v["fits"].as_array().unwrap() {
        let a = &f["a"];
        assert_eq!(r.ask(json!({ "q": "fits", "received": a[0], "prev": a[1], "len": a[2], "total": a[3] })), f["ret"], "{f}");
    }
    for p in v["plans"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "plan", "bytes": p["bytes"] })), p["ret"], "{p}");
    }
    assert_eq!(r.ask(json!({ "q": "timing" })), v["timing"]);
    for f in v["fileFits"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "fileFits", "bytes": f["bytes"] })), f["ret"], "{f}");
    }
    let msg = &v["messages"];
    let item = |id: &str, extra: Value| {
        let mut o = json!({
            "deliveryId": id, "recipientDeviceId": "AC-DEV-B", "recipientName": "Bea", "spaceId": "sp-1", "sourceSpaceFileId": format!("f-{id}"),
            "encName": format!("enc:pw1:{id}"), "encSourceSpaceName": "enc:pw1:haus", "mimeType": "application/pdf", "plaintextSize": 10,
            "blobInIdb": true, "totalBytes": 107, "queuedAt": v["now"], "status": "pending",
        });
        for (k, x) in extra.as_object().unwrap() {
            o[k] = x.clone();
        }
        o
    };
    // serde_json keeps the members sorted; the core reads them by name and writes the message in its order.
    assert_eq!(r.ask(json!({ "q": "offerMessage", "item": item("m1", json!({ "encSourceSpaceName": "" })).to_string() })), msg["offer"]);
    assert_eq!(r.ask(json!({ "q": "offerMessage", "item": json!({ "deliveryId": "m2", "spaceId": "sp-2" }).to_string() })), msg["offerOdd"]);
    for p in msg["replies"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "reply", "spaceId": "sp-1", "deliveryId": "m1", "op": p["op"], "why": p["why"] })), p["ret"], "{p}");
    }
    assert_eq!(r.ask(json!({ "q": "chunkHead", "spaceId": "sp-1", "deliveryId": "m1", "seq": 3 })), msg["chunkHead"]);
}
