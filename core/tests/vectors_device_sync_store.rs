//! What the own-device sync engine stores, against the web app's vectors
//! (device-sync-store.json, 3642l; writer
//! `scripts/native-shared/vectors/device-sync-store.ts`): the core's outbox,
//! deletion notes and future clamp replay the web's steps and write the same
//! bytes after every one.

use std::sync::Arc;

use aregoland_core::crypto::{hex, sha256};
use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::transport::sync::outbox::Outbox;
use aregoland_core::transport::sync::tombstones::{bundle_json, Tombstones};
use aregoland_core::transport::sync::clock;
use serde_json::Value;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/device-sync-store.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn text(store: &dyn Store, key: &aregoland_core::doors::LocalKey) -> Option<String> {
    store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap())
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap_or_else(|| panic!("not a string: {v}"))
}

fn opt(v: &Value) -> Option<String> {
    v.as_str().map(str::to_string)
}

fn run_outbox_steps(store: &Arc<MemoryStore>, outbox: &mut Outbox, steps: &Value) {
    for (k, st) in steps.as_array().unwrap().iter().enumerate() {
        match s(&st["op"]) {
            "enqueue" => {
                let (ret, r) = outbox.enqueue(s(&st["eventJson"]), s(&st["id"]), st["queuedAt"].as_f64().unwrap());
                r.unwrap();
                assert_eq!(ret, opt(&st["returns"]), "step {k}: return");
            }
            "remove" => {
                outbox.remove(s(&st["id"])).unwrap();
            }
            op => panic!("unknown op {op}"),
        }
        assert_eq!(text(store.as_ref(), &keys::AREGOLAND_DEVICE_SYNC_OUTBOX), opt(&st["stored"]), "step {k} ({} {})", st["op"], st["id"]);
    }
}

#[test]
fn outbox_writes_the_webs_bytes() {
    let v = vectors();
    let o = &v["outbox"];
    let store = Arc::new(MemoryStore::new());
    let mut outbox = Outbox::load(store.clone()).unwrap();
    run_outbox_steps(&store, &mut outbox, &o["steps"]);

    // A foreign list: the same filter, and the entries kept as they came.
    let store = Arc::new(MemoryStore::new());
    store.put(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX, s(&o["foreign"]["text"]).as_bytes()).unwrap();
    let mut outbox = Outbox::load(store.clone()).unwrap();
    let ids: Vec<&str> = outbox.items().iter().map(|i| i.id.as_str()).collect();
    let want: Vec<&str> = o["foreign"]["loadedIds"].as_array().unwrap().iter().map(s).collect();
    assert_eq!(ids, want);
    run_outbox_steps(&store, &mut outbox, &o["foreign"]["steps"]);

    // Unreadable text is an empty outbox.
    let store = Arc::new(MemoryStore::new());
    store.put(&keys::AREGOLAND_DEVICE_SYNC_OUTBOX, s(&o["unreadable"]["text"]).as_bytes()).unwrap();
    assert_eq!(Outbox::load(store).unwrap().items().len() as u64, o["unreadable"]["loaded"].as_u64().unwrap());

    // The cap.
    let store = Arc::new(MemoryStore::new());
    let mut outbox = Outbox::load(store.clone()).unwrap();
    for k in 0..205 {
        let ev = format!("{{\"type\":\"sync_change\",\"pot\":\"p\",\"op\":\"upsert\",\"id\":\"e{k}\",\"ts\":\"2026-10-21T12:00:00.000Z\"}}");
        outbox.enqueue(&ev, &format!("cap-{k}"), (1_792_584_000_000_i64 + k) as f64).1.unwrap();
    }
    let cap = &o["cap"];
    assert_eq!(outbox.items().len() as u64, cap["count"].as_u64().unwrap());
    assert_eq!(outbox.items()[0].id, s(&cap["firstId"]));
    assert_eq!(outbox.items().last().unwrap().id, s(&cap["lastId"]));
    let stored = text(store.as_ref(), &keys::AREGOLAND_DEVICE_SYNC_OUTBOX).unwrap();
    assert_eq!(hex(&sha256(&[stored.as_bytes()])), s(&cap["storedSha256"]));
}

#[test]
fn tombstones_write_the_webs_bytes() {
    let v = vectors();
    let t = &v["tombstones"];
    let now = t["now"].as_i64().unwrap();
    let store = Arc::new(MemoryStore::new());
    let dyn_store: Arc<dyn Store> = store.clone();
    let tb = Tombstones::new(dyn_store);
    for (k, st) in t["steps"].as_array().unwrap().iter().enumerate() {
        match s(&st["op"]) {
            "mark" => {
                let at = match &st["deletedAtMs"] {
                    Value::String(x) if x == "NaN" => f64::NAN,
                    x => x.as_f64().unwrap(),
                };
                tb.mark(s(&st["pot"]), s(&st["id"]), at, now).unwrap();
            }
            "merge" => {
                let allowed: Option<Vec<&str>> = st["allowed"].as_array().map(|a| a.iter().map(s).collect());
                let eff = tb.merge(s(&st["incomingJson"]), allowed.as_deref(), now).unwrap();
                assert_eq!(bundle_json(&eff), s(&st["effective"]), "step {k}: effective");
            }
            "clear" => tb.clear(s(&st["pot"]), s(&st["id"])).unwrap(),
            op => panic!("unknown op {op}"),
        }
        assert_eq!(text(store.as_ref(), &keys::AREGOLAND_SYNC_TOMBSTONES), opt(&st["stored"]), "step {k} ({} {} {})", st["op"], st["pot"], st["id"]);
    }
    let pots: Vec<&str> = t["exportPots"].as_array().unwrap().iter().map(s).collect();
    assert_eq!(bundle_json(&tb.export(&pots)), s(&t["exported"]));
    for q in t["queries"].as_array().unwrap() {
        let (pot, id, ts) = (s(&q["pot"]), s(&q["id"]), q["recordTsMs"].as_f64().unwrap());
        assert_eq!(tb.tombstoned_at(pot, id), q["tombstonedAt"].as_f64().unwrap(), "{q}");
        assert_eq!(tb.is_resurrection(pot, id, ts), q["isResurrection"].as_bool().unwrap(), "{q}");
    }

    // The delivery cap: the newest 1500 stay.
    let cap = &t["cap"];
    let store = Arc::new(MemoryStore::new());
    store.put(&keys::AREGOLAND_SYNC_TOMBSTONES, s(&cap["start"]).as_bytes()).unwrap();
    let dyn_store: Arc<dyn Store> = store.clone();
    Tombstones::new(dyn_store).mark("contacts", "cx", now as f64, now).unwrap();
    let stored = text(store.as_ref(), &keys::AREGOLAND_SYNC_TOMBSTONES).unwrap();
    assert_eq!(hex(&sha256(&[stored.as_bytes()])), s(&cap["storedSha256"]));
}

#[test]
fn clamp_matches_the_web() {
    let v = vectors();
    let c = &v["clamp"];
    let now = c["now"].as_i64().unwrap();
    for e in c["events"].as_array().unwrap() {
        let mut ev: Value = serde_json::from_str(s(&e["before"])).unwrap();
        clock::clamp_future_timestamps(&mut ev, now);
        let want: Value = serde_json::from_str(s(&e["after"])).unwrap();
        assert_eq!(ev, want, "{}", s(&e["before"]));
    }
    for m in c["ms"].as_array().unwrap() {
        assert_eq!(clock::clamp_future_ms(m["ms"].as_f64().unwrap(), now), m["clamped"].as_f64().unwrap());
    }
}
