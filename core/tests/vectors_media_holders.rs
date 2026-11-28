//! The media holder pot against the web app's vectors (media-holders.json,
//! 3835bm card 10; writer `scripts/native-shared/vectors/media-holders.ts`,
//! written before the web ran it on the core): the writer's steps are played
//! again on the core's store at the same clock, and after each the stored
//! text, every answer and the plan are the same.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00Z, the vectors' fixed clock

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn new() -> Rig {
        let store = Arc::new(MemoryStore::default());
        let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) });
        Rig { m, store }
    }
    fn raw(&self) -> Value {
        match self.store.get(&keys::AREGOLAND_MEDIA_HOLDERS).unwrap() {
            Some(b) if !b.is_empty() => Value::String(String::from_utf8(b).unwrap()),
            _ => Value::Null,
        }
    }
    fn set(&self, text: Option<&str>) {
        self.store.put(&keys::AREGOLAND_MEDIA_HOLDERS, text.unwrap_or("").as_bytes()).unwrap();
    }
    fn note(&mut self, me: Option<&str>, id: &str, held: bool) -> Value {
        self.m.act(Card::Cloud, json!({ "holders": { "op": "note", "me": me, "id": id, "held": held } })).unwrap()
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Cloud, json!({ "holders": q })).unwrap()
    }
}

#[test]
fn every_step_of_the_pot_as_the_web_did_it() {
    let p = format!("{}/../native/shared/generated/vectors/media-holders.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let mut r = Rig::new();
    let me = Some("DEV-ME");
    let twin = v["twin"].as_str().unwrap();

    for b in v["buckets"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "bucketOf", "id": b["id"] })), b["bucket"], "{b}");
    }

    let a64 = "a".repeat(64);
    let a65 = "a".repeat(65);
    let b2 = r.ask(json!({ "q": "bucketOf", "id": "cm-2" }));
    let steps = v["steps"].as_array().unwrap();
    let mut i = 0;
    let mut check = |name: &str, r: &Rig| {
        assert_eq!(steps[i]["name"], name);
        assert_eq!(r.raw(), steps[i]["store"], "store after {name}");
        i += 1;
    };
    r.note(me, "cm-1", true); check("note cm-1", &r);
    r.note(me, "cm-1", true); check("note cm-1 again", &r);
    r.note(me, twin, true); check("note twin", &r);
    r.note(me, "cm-2", true); check("note cm-2", &r);
    r.note(me, "cm-1", false); check("drop cm-1", &r);
    r.note(me, "cm-1", false); check("drop cm-1 again", &r);
    r.note(me, "", true); check("note empty", &r);
    r.note(me, &a64, true); check("note 64", &r);
    r.note(me, &a65, true); check("note 65", &r);
    r.note(me, "cm-😀", true); check("note emoji", &r);
    r.set(Some(&json!({ format!("DEV-ME|{b2}"): { "deviceId": "DEV-ME", "bucket": b2, "ids": ["cm-2"], "updatedAt": "2030-01-01T00:00:00.000Z" } }).to_string()));
    // The writer's step: `cm-3` falls elsewhere, so it lets `cm-2` go instead.
    r.note(me, "cm-3", false);
    r.note(me, "cm-2", false); check("stamp after a future one", &r);
    r.set(Some(&json!({ format!("DEV-ME|{b2}"): { "deviceId": "DEV-ME", "bucket": b2, "ids": ["cm-2"], "updatedAt": "kaputt" } }).to_string()));
    r.note(me, "cm-2", false); check("stamp after a broken one", &r);
    r.set(Some("kaputt"));
    r.note(me, "cm-4", true); check("note on a broken store", &r);
    r.set(Some("null"));
    r.note(me, "cm-5", true); check("note on null", &r);
    r.set(None);
    r.note(None, "cm-6", true); check("note without identity", &r);
    r.note(me, "cm-6", true); check("note cm-6", &r);

    for it in v["remote"].as_array().unwrap() {
        let name = it["name"].as_str().unwrap();
        let item: Value = if name == "too many ids" {
            json!({ "deviceId": "DEV-C", "bucket": r.ask(json!({ "q": "bucketOf", "id": "cm-1" })), "ids": vec!["cm-1"; 20_001], "updatedAt": "2026-10-21T12:00:00.000Z" })
        } else {
            serde_json::from_str(it["item"].as_str().unwrap()).unwrap()
        };
        let text = if item.is_null() { Value::Null } else { json!(item.to_string()) };
        assert_eq!(r.ask(json!({ "q": "accept", "item": text })), it["accepted"], "accept {name}");
        let applied = r.m.act(Card::Cloud, json!({ "holders": { "op": "upsert", "me": "DEV-ME", "item": text } })).unwrap();
        assert_eq!(applied, it["applied"], "apply {name}");
        if !it["idOf"].is_null() {
            assert_eq!(r.ask(json!({ "q": "idOf", "item": text })), it["idOf"], "idOf {name}");
        }
        assert_eq!(r.raw(), it["store"], "store after {name}");
    }
    for rm in v["removes"].as_array().unwrap() {
        let got = r.m.act(Card::Cloud, json!({ "holders": { "op": "remove", "id": rm["id"] } })).unwrap();
        assert_eq!(got, rm["ret"], "remove {}", rm["id"]);
        assert_eq!(r.raw(), rm["store"], "store after remove {}", rm["id"]);
    }
    let roster = json!(["DEV-A", "DEV-B", "DEV-ME"]);
    for h in v["holders"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "holdersOf", "me": "DEV-ME", "id": h["id"], "roster": roster })), h["ret"], "holders {}", h["id"]);
    }
    assert_eq!(serde_json::from_str::<Value>(r.ask(json!({ "q": "state" })).as_str().unwrap()).unwrap(), serde_json::from_str::<Value>(v["state"].as_str().unwrap()).unwrap());
    let plan = r.ask(json!({ "q": "reconcilePlan", "me": "DEV-ME", "present": ["cm-6", "att-x", "cm-9", "cm-😀"], "attachments": ["att-x"] }));
    assert_eq!(plan, serde_json::from_str::<Value>(v["plan"].as_str().unwrap()).unwrap());
}

/// 5441: the start reconcile notes hundreds of media — `noteMany` leaves the
/// same stored text as the same notes one by one, names each changed bucket
/// once, and a note that changes nothing names none.
#[test]
fn note_many_is_the_same_as_its_notes_one_by_one() {
    let notes: Vec<(String, bool)> = (0..300).map(|i| (format!("cm-{i}"), true)).chain([("cm-7".to_owned(), false), ("cm-7".to_owned(), true), ("cm-x".to_owned(), false)]).collect();
    let mut one = Rig::new();
    let mut expected: Vec<Value> = Vec::new();
    for (id, held) in &notes {
        let b = one.note(Some("ME"), id, *held)["bucket"].clone();
        if !b.is_null() && !expected.contains(&b) {
            expected.push(b);
        }
    }
    let mut many = Rig::new();
    let list: Vec<Value> = notes.iter().map(|(id, held)| json!({ "id": id, "held": held })).collect();
    let back = many.m.act(Card::Cloud, json!({ "holders": { "op": "noteMany", "me": "ME", "notes": list } })).unwrap();
    assert_eq!(back["buckets"], Value::Array(expected), "changed buckets differ");
    assert_eq!(many.raw(), one.raw(), "stored text differs");
    let again = many.m.act(Card::Cloud, json!({ "holders": { "op": "noteMany", "me": "ME", "notes": [{ "id": "cm-1", "held": true }] } })).unwrap();
    assert_eq!(again["buckets"], json!([]), "a note that changes nothing named a bucket");
    let nobody = many.m.act(Card::Cloud, json!({ "holders": { "op": "noteMany", "me": null, "notes": [{ "id": "cm-new", "held": true }] } })).unwrap();
    assert_eq!(nobody["buckets"], json!([]), "a note without a device id was taken");
}
