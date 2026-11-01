//! The account card's guardian relay part, its receipt half (3900v), against
//! the web app's vectors (account-guardian-relay-ack.json; writer
//! `scripts/native-shared/vectors/account-guardian-relay-ack.ts`, written
//! before the web ran them on the core): every receipt through card 2's JSON
//! face as `guardian-relay-outbox.ts` calls it — `ack`, the fresh ids where
//! the old check read the list, then `settle` — with the same answers, the
//! same stored packages, the same stored account sizes and the same
//! diagnosis lines. The receipts are the web's (signed with the guardian
//! devices' keys); the core checks them.

use std::sync::atomic::{AtomicI64, Ordering};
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

impl Rig {
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "guardianRelay": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
    fn get(&self, k: &LocalKey) -> Value {
        self.store.get(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
    fn set(&self, k: &LocalKey, v: &Value) {
        match v.as_str() {
            Some(t) => self.store.put(k, t.as_bytes()).unwrap(),
            None => self.store.remove(k).unwrap(),
        }
    }
}

/// TS `relayKind`.
fn kind(payload: &Value) -> String {
    match payload.get("t").and_then(Value::as_str) {
        None | Some("") => "?".into(),
        Some(t) if t.len() <= 48 && t.starts_with(|c: char| c.is_ascii_lowercase()) && t.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_') => t.into(),
        Some(_) => "(ungültige Sorte)".into(),
    }
}

fn list(store: &Value) -> Vec<Value> {
    store.as_str().map_or(Vec::new(), |t| serde_json::from_str(t).unwrap())
}

#[test]
fn every_receipt_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-guardian-relay-ack.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let (relays, sizes) = (&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS, &keys::AREGOLAND_GUARDIAN_ACCOUNT_SIZES);
    let (mut taken, mut done, mut held) = (0, 0, 0);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("ack step {i} {} {}", step["op"], step["label"]);
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        if step["op"] != json!("ack") {
            // Queueing and the raw shapes are the relay vectors' (3900r): the state as the web left it.
            r.set(relays, &step["store"]);
            r.set(sizes, &step["sizes"]);
            continue;
        }
        let before = list(&r.get(relays));
        let (recipients, guardians) = (&step["recipients"], &step["guardians"]);
        let ask = |r: &mut Rig| r.act(json!({ "op": "ack", "message": step["message"], "child": step["child"], "recipients": recipients, "guardians": guardians }));
        let mut out = ask(&mut r);
        if out["verdict"] == json!("ids") {
            // The ids the web drew, read from what it stored.
            let after = list(&step["store"]);
            let ids: Vec<Value> = before.iter().zip(&after).filter(|(b, _)| !b["relayId"].as_str().is_some_and(|s| !s.is_empty())).map(|(_, a)| a["relayId"].clone()).collect();
            assert_eq!(ids.len() as u64, out["missing"].as_u64().unwrap(), "{at}");
            r.act(json!({ "op": "migrate", "ids": ids }));
            out = ask(&mut r);
        }
        let relay_id = step["message"]["relay_id"].as_str().unwrap_or_default();
        let kind_now = || kind(&list(&r.get(relays)).iter().find(|e| e["relayId"] == json!(relay_id)).map_or(Value::Null, |e| e["payload"].clone()));
        let mut probe: Vec<String> = Vec::new();
        let ret = match out["verdict"].as_str().unwrap() {
            "refused" => false,
            "noSize" => {
                probe.push(format!("{}  ack_without_size", kind_now()));
                false
            }
            "marked" => {
                assert_eq!(out["stored"], json!(true), "{at}");
                let k = kind_now();
                if let Some(n) = out["acked"].as_u64() {
                    probe.push(format!("{k}  acked · {n} Geräte"));
                }
                let live: Vec<Value> = recipients.as_array().unwrap().iter().map(|x| x["deviceId"].clone()).collect();
                let mut current: Vec<String> = Vec::new();
                for g in guardians.as_array().unwrap() {
                    let id = g["id"].as_str().unwrap();
                    if id.is_empty() {
                        continue;
                    }
                    current.push(id.into());
                    current.extend(g["devices"].as_array().unwrap().iter().filter_map(Value::as_str).filter(|d| !d.is_empty()).map(str::to_string));
                }
                let s = r.act(json!({ "op": "settle", "relayId": relay_id, "live": live, "current": current, "guardians": guardians }));
                if let Some(n) = s["done"].as_u64() {
                    probe.push(format!("{k}  done · {n} Geräte"));
                    done += 1;
                } else if let Some(h) = s["held"].as_str() {
                    probe.push(format!("{k}  {h} · {} bekannt", s["known"]));
                    held += 1;
                }
                taken += 1;
                true
            }
            other => panic!("{at}: verdict {other}"),
        };
        assert_eq!(json!(ret), step["ret"], "{at}");
        assert_eq!(json!(probe), step["probe"], "{at}: probe");
        assert_eq!(r.get(relays), step["store"], "{at}: stored packages");
        assert_eq!(r.get(sizes), step["sizes"], "{at}: stored sizes");
    }
    assert!(taken > 10 && done >= 3 && held >= 2, "taken {taken}, done {done}, held {held}");
}
