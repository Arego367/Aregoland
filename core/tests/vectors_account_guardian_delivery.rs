//! The account card's guardian delivery part, against the web app's vectors
//! (account-guardian-delivery.json, 3900l; writer
//! `scripts/native-shared/vectors/account-guardian-delivery.ts`, written
//! before the web ran them on the core): every server request and every held
//! package of a sending built by the core as the web sent it; the one time of
//! a sending; the final refusals; the marks, the waiting devices and
//! categories; the re-delivery run done as `child-settings-resend.ts` does it
//! over the core's answers — the same requests in the same order and the same
//! marks kept. Sealing, signing and the outbox are the web's.

use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_793_383_200_000; // 2026-10-30T18:00:00.000Z

const MIRROR: [&str; 12] = ["language", "start_screen", "notifications", "quiet_hours", "room_likes", "call_votes", "world", "allow_links", "space_search", "strangers", "fsk", "rewards"];

fn key_of(name: &str) -> Option<LocalKey> {
    Some(match name {
        "aregoland_child_resend_pending" => keys::AREGOLAND_CHILD_RESEND_PENDING,
        "aregoland_child_guardian_settings" => keys::AREGOLAND_CHILD_GUARDIAN_SETTINGS,
        "aregoland_child_visible_spaces" => keys::AREGOLAND_CHILD_VISIBLE_SPACES,
        "aregoland_child_profiles" => keys::AREGOLAND_CHILD_PROFILES,
        "aregoland_linked_children" => keys::AREGOLAND_LINKED_CHILDREN,
        _ => return None,
    })
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "guardianDelivery": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "guardianDelivery": a })).unwrap_or_else(|e| panic!("{a}: {e}"))["answer"].clone()
    }
    fn set(&self, name: &str, v: &Value) {
        let Some(k) = key_of(name) else { return };
        match v.as_str() {
            Some(t) => self.store.put(&k, t.as_bytes()).unwrap(),
            None => self.store.remove(&k).unwrap(),
        }
    }
    fn marks_raw(&self) -> Value {
        self.store.get(&keys::AREGOLAND_CHILD_RESEND_PENDING).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
    fn forms(&self, body: &Value, extra: Option<&Value>, head: &str, devices: &Value) -> (Value, Value) {
        let mut q = json!({
            "q": "forms", "guardianId": body["guardian_id"], "childId": body["child_id"], "kategorie": body["kategorie"],
            "aktion": body["aktion"], "payloadEncrypted": body["payload_encrypted"], "signature": body["signature"],
            "timestamp": body["timestamp"], "format": 1, "headSignature": head, "devices": devices,
        });
        if let Some(e) = extra.filter(|e| !e.is_null()) {
            q["extra"] = e.clone();
        }
        let out = self.ask(q);
        (serde_json::from_str(out["body"].as_str().unwrap()).unwrap(), serde_json::from_str(out["frame"].as_str().unwrap()).unwrap())
    }
}

/// The core's payloads with the weekly reward as the web read it: card 5
/// reads a held reward strictly on the web; whether it took it is what the
/// web did (`reward`), the core only places it.
fn payloads(r: &Rig, group: &str, reward: bool) -> Value {
    let held = r.ask(json!({ "q": "heldRewards", "group": group }));
    let mut q = json!({ "q": "payloads", "group": group, "aliases": [group], "mirrorKeys": MIRROR });
    if reward && !held.is_null() {
        q["rewards"] = json!("<card 5's payload>");
    }
    r.ask(q)
}

#[test]
fn every_sending_mark_and_run_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-guardian-delivery.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let group = v["group"].as_str().unwrap().to_string();
    let kids: Vec<String> = v["children"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap().to_string()).collect();
    let keyless = kids[1].clone();
    let rows: Vec<Value> = kids.iter().map(|id| json!({ "childId": id, "displayName": "Kim", "groupId": group })).collect();
    r.set("aregoland_linked_children", &json!(Value::Array(rows).to_string()));
    let mut answers = json!({});
    let mut checked = 0;
    for (i, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let at = format!("delivery step {i} {} {}", step["op"], step["label"]);
        let ret = match step["op"].as_str().unwrap() {
            "raw" => {
                r.set(step["key"].as_str().unwrap(), &step["value"]);
                continue;
            }
            "answers" => {
                answers = step["answers"].clone();
                continue;
            }
            "requests" => continue,
            "send" => {
                let ts = r.ask(match step["at"].as_str() {
                    Some(a) => json!({ "q": "stamp", "at": a }),
                    None => json!({ "q": "stamp" }),
                });
                let outbox: Vec<Value> = step["store"]["aregoland_pending_guardian_deliveries"].as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or_default();
                for req in step["requests"].as_array().unwrap() {
                    let body = &req["body"];
                    assert_eq!(body["timestamp"], ts, "{at}: the one time");
                    let child = body["child_id"].as_str().unwrap();
                    let held = outbox.iter().find(|e| e["childId"] == json!(child) && e["message"]["timestamp"] == ts && e["message"]["kategorie"] == body["kategorie"]);
                    let head = held.map_or("", |e| e["message"]["head_signature"].as_str().unwrap());
                    let (b, frame) = r.forms(body, step.get("extra"), head, &step["ids"]);
                    assert_eq!(&b, body, "{at}: request");
                    let ok = matches!(answers.get(child), None) || answers[child].as_array().is_some_and(|a| a[0].as_u64().is_some_and(|s| s < 300));
                    if ok {
                        assert_eq!(&frame, &held.unwrap()["message"], "{at}: held package");
                    }
                    checked += 1;
                }
                // Final refusals: the web's list of devices refused for good.
                for id in step["ret"]["refusedDevices"].as_array().unwrap() {
                    let code = &answers[id.as_str().unwrap()][1]["error"];
                    assert_eq!(r.ask(json!({ "q": "finalRefusal", "code": code })), json!(true), "{at}: {code}");
                }
                for id in step["ret"]["undeliveredDevices"].as_array().unwrap() {
                    if let Some(code) = answers.get(id.as_str().unwrap()).and_then(|a| a.get(1)).and_then(|b| b.get("error")).and_then(Value::as_str) {
                        assert_eq!(r.ask(json!({ "q": "finalRefusal", "code": code })), json!(false), "{at}: {code}");
                    }
                }
                // The web marks every device that can still get it (1979c), unless the flush asked not to.
                if step["hold"] != json!(false) {
                    for id in step["ret"]["undeliveredDevices"].as_array().unwrap() {
                        r.act(json!({ "op": "mark", "entry": format!("dev:{}", id.as_str().unwrap()) }));
                    }
                }
                step["ret"].clone()
            }
            "mark" => json!(r.act(json!({ "op": "mark", "entry": step_entry(step, &group) }))),
            "markDevice" => step_device_mark(&mut r, step),
            "has" => json!(!r.ask(json!({ "q": "marks" })).as_array().unwrap().is_empty()),
            "awaiting" => {
                let mut devices: Vec<Value> = kids.iter().map(|k| json!(k)).collect();
                if step_index_has_stranger(i, &v) {
                    devices.push(json!("stranger"));
                }
                let mut a: Vec<String> = r.ask(json!({ "q": "awaiting", "devices": devices })).as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
                a.sort();
                json!(a)
            }
            "waiting" => {
                let awaiting = r.ask(json!({ "q": "awaiting", "devices": kids }));
                let mut out: Vec<String> = Vec::new();
                if !awaiting.as_array().unwrap().is_empty() {
                    let built = payloads(&r, &group, false);
                    for k in built["payloads"].as_array().unwrap().iter().map(|p| p["kategorie"].clone()).chain(built["unbuilt"].as_array().unwrap().iter().cloned()) {
                        let k = k.as_str().unwrap().to_string();
                        if !out.contains(&k) {
                            out.push(k);
                        }
                    }
                }
                out.sort();
                json!(out)
            }
            "devicesWaiting" | "profile" => continue,
            "flush" => {
                let reward = step["requests"].as_array().unwrap().iter().any(|q| q["body"]["kategorie"] == json!("rewards"));
                let reqs = run(&mut r, &keyless, reward);
                let got: Vec<Value> = step["requests"].as_array().unwrap().iter().map(|q| json!([q["body"]["child_id"], q["body"]["kategorie"], q["body"]["timestamp"], q["body"].get("fsk_level")])).collect();
                assert_eq!(reqs, got, "{at}: requests");
                Value::Null
            }
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(ret, step["ret"], "{at}");
        assert_eq!(r.marks_raw(), step["store"]["aregoland_child_resend_pending"], "{at}: marks");
    }
    assert!(checked > 10, "{checked}");
}

fn step_entry(step: &Value, group: &str) -> Value {
    // The writer marks the child's group, then twice more: once again, once empty.
    match step.get("entry") {
        Some(e) => e.clone(),
        None => json!(if step["n"] == json!("empty") { "" } else { group }),
    }
}

fn step_device_mark(r: &mut Rig, step: &Value) -> Value {
    let id = step.get("device").and_then(Value::as_str).unwrap_or("");
    if id.is_empty() { json!(false) } else { json!(r.act(json!({ "op": "mark", "entry": format!("dev:{id}") }))) }
}

fn step_index_has_stranger(i: usize, v: &Value) -> bool {
    // Only the first `awaiting` asks with an unknown device beside the child's.
    v["steps"].as_array().unwrap().iter().position(|s| s["op"] == json!("awaiting")) == Some(i)
}

/// `runChildSettingsResend` over the core's answers: (device, category, time, level) in order.
fn run(r: &mut Rig, keyless: &str, reward: bool) -> Vec<Value> {
    let pending: Vec<String> = r.ask(json!({ "q": "marks" })).as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
    let mut remaining: Vec<String> = Vec::new();
    let mut keep = |e: String, rem: &mut Vec<String>| {
        if !rem.contains(&e) {
            rem.push(e);
        }
    };
    let mut out = Vec::new();
    for entry in &pending {
        let only = entry.strip_prefix("dev:");
        let group = match only {
            Some(d) => r.ask(json!({ "q": "groupOf", "device": d })).as_str().unwrap().to_string(),
            None => entry.clone(),
        };
        let devices: Vec<String> = match only {
            Some(d) => {
                let all = r.ask(json!({ "q": "devicesOf", "group": group }));
                let linked = all.as_array().unwrap().iter().any(|x| x == d);
                if linked { vec![d.to_string()] } else { Vec::new() }
            }
            None => r.ask(json!({ "q": "devicesOf", "group": entry })).as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect(),
        };
        if devices.is_empty() {
            continue;
        }
        if devices.iter().all(|d| d == keyless) {
            keep(entry.clone(), &mut remaining);
            continue;
        }
        let built = payloads(r, &group, reward);
        let mut missed: Vec<String> = devices.iter().filter(|d| *d == keyless).cloned().collect();
        for p in built["payloads"].as_array().unwrap() {
            let ts = r.ask(match p.get("at") {
                Some(a) => json!({ "q": "stamp", "at": a }),
                None => json!({ "q": "stamp" }),
            });
            // 4306c: a re-delivery stamped past the server's window (four
            // minutes in the web) goes into the outbox without a request.
            let past = ts.as_str().and_then(aregoland_core::js::parse_iso).is_some_and(|at| NOW - at > 4 * 60_000);
            if past {
                continue;
            }
            for d in devices.iter().filter(|d| *d != keyless) {
                out.push(json!([d, p["kategorie"], ts, p.get("extra").and_then(|e| e.get("fsk_level"))]));
            }
        }
        for d in &devices {
            if d == keyless && !missed.contains(d) {
                missed.push(d.clone());
            }
        }
        if built["incomplete"] == json!(true) {
            keep(entry.clone(), &mut remaining);
            continue;
        }
        for d in missed {
            keep(format!("dev:{d}"), &mut remaining);
        }
    }
    r.act(json!({ "op": "settle", "pending": pending, "remaining": remaining }));
    out
}
