//! The account card's guardian relay part, its driver half (3900z), against
//! the web app's vectors (account-guardian-relay-driver.json; writer
//! `scripts/native-shared/vectors/account-guardian-relay-driver.ts`, written
//! before the driver ran on the core). The replay drives card 2's JSON face
//! the way `guardian-relay-outbox.ts` drives it — presence, sign-ons and their
//! gap, the flush (prunes, the plan per entry, the seal outcome the web had,
//! the send, whom to wake, the settle), the receipt waits and the trailing run
//! as timers, the wake marks, the pulls, the live profile edit, the end —, with
//! the recipients, today's devices, the rosters and the lost objects the web
//! handed in, and compares after every step the stored packages, the frames
//! sent, the wake calls, the pulls and the diagnosis lines. Device ids are
//! the writer's names (`<phone>`, `<pc>`, `<child>`).

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

enum Timer {
    Ack { relay: String, devices: Vec<String>, sent_at: Value },
    Back,
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    timers: Vec<Timer>,
    frames: Vec<String>,
    wakes: Vec<String>,
    probe: Vec<String>,
}

fn kind(payload: &Value) -> String {
    match payload.get("t").and_then(Value::as_str) {
        None | Some("") => "?".into(),
        Some(t) => t.into(),
    }
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "guardianRelay": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "guardianRelay": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
    fn stored(&self) -> String {
        self.store.get(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS).unwrap().map_or("null".into(), |b| String::from_utf8(b).unwrap())
    }
    fn set(&self, text: &str) {
        if text == "null" {
            self.store.remove(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS).unwrap();
        } else {
            self.store.put(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS, text.as_bytes()).unwrap();
        }
    }
    fn items(&self) -> Vec<Value> {
        serde_json::from_str(self.ask(json!({ "q": "items" })).as_str().unwrap()).unwrap()
    }
    fn log(&mut self, kind: &str, line: String) {
        self.probe.push(format!("{kind}  {line}"));
    }
    /// `wakeGuardianDevices` (the tier is „wake" in this world; every call answers 200).
    fn wake(&mut self, ids: &[String]) {
        for id in ids {
            let open = self.ask(json!({ "q": "unwoken", "device": id }));
            if open.as_array().unwrap().is_empty() {
                continue;
            }
            self.wakes.push(format!("/push/wakeup → {id}"));
            self.act(json!({ "op": "markWoken", "relayIds": open, "device": id }));
        }
    }
    /// `runFlush`.
    fn flush(&mut self, step: &Value, any_back: bool) {
        let items = self.items();
        if items.is_empty() {
            return;
        }
        let gone: Vec<usize> = step["gone"].as_array().unwrap().iter().enumerate().filter(|(_, g)| **g == json!(true)).map(|(n, _)| n).collect();
        for n in &gone {
            let k = kind(&items[*n]["payload"]);
            self.log(&k, "dropped_object_gone".into());
        }
        if !gone.is_empty() {
            self.act(json!({ "op": "pruneGone", "at": gone, "count": items.len() }));
        }
        let before = self.items();
        if !before.is_empty() {
            let r = self.act(json!({ "op": "pruneEnded", "current": step["current"], "guardiansAny": !step["guardians"].as_array().unwrap().is_empty() }));
            for id in r["gone"].as_array().cloned().unwrap_or_default() {
                let k = kind(&before.iter().find(|i| i["relayId"] == id).unwrap()["payload"]);
                self.log(&k, "dropped_recipients_gone".into());
            }
        }
        let recipients: Vec<String> = step["recipients"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()).collect();
        let broken: Vec<String> = step["broken"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()).collect();
        let items = self.items();
        if recipients.is_empty() && !items.iter().any(|i| i.get("sealed").is_some()) {
            return;
        }
        let mut to_wake: Vec<String> = Vec::new();
        for item in &items {
            let relay = item["relayId"].as_str().unwrap().to_string();
            let k = kind(&item["payload"]);
            let plan = self.ask(json!({ "q": "plan", "item": item.to_string(), "anyBack": any_back, "live": recipients, "current": step["current"], "guardians": step["guardians"] }));
            let reachable = plan["reachable"].as_array().unwrap().clone();
            if !reachable.is_empty() {
                let (count, expected) = match item.get("sealed").and_then(Value::as_array) {
                    Some(s) => (s.len(), s.len()),
                    None => {
                        let failed: Vec<&String> = recipients.iter().filter(|r| broken.contains(r)).collect();
                        self.act(json!({ "op": "unsealed", "relayId": relay, "failed": failed }));
                        (recipients.len() - failed.len(), recipients.len())
                    }
                };
                if count != expected {
                    self.log(&k, format!("seal_failed · {count}/{expected}"));
                }
                if count == expected && count > 0 && step["open"] == json!(true) {
                    self.frames.push(format!("guardian_relay:{count}"));
                    self.log(&k, format!("sent · {} von {} Geräten", reachable.len(), plan["deviceIds"].as_array().unwrap().len()));
                    let sent_at = self.act(json!({ "op": "sent", "relayId": relay, "devices": reachable }));
                    self.timers.push(Timer::Ack { relay: relay.clone(), devices: reachable.iter().map(|d| d.as_str().unwrap().to_string()).collect(), sent_at });
                }
            }
            for id in self.act(json!({ "op": "itemWake", "relayId": relay, "missing": plan["missing"] })).as_array().unwrap() {
                let id = id.as_str().unwrap().to_string();
                if !to_wake.contains(&id) {
                    to_wake.push(id);
                }
            }
            let s = self.act(json!({ "op": "settle", "relayId": relay, "live": recipients, "current": step["current"], "guardians": step["guardians"] }));
            if let Some(n) = s["done"].as_u64() {
                self.log(&k, format!("done · {n} Geräte"));
            } else if let Some(h) = s["held"].as_str() {
                self.log(&k, format!("{h} · {} bekannt", s["known"]));
            }
        }
        self.wake(&to_wake);
    }
}

#[test]
fn the_driver_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-guardian-relay-driver.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store, timers: Vec::new(), frames: Vec::new(), wakes: Vec::new(), probe: Vec::new() };
    let (mut sent, mut woken) = (0, 0);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("driver step {i} {} {}", step["op"], step["label"]);
        let start = steps.get(i.wrapping_sub(1)).map_or(step["now"].as_i64().unwrap(), |p| p["now"].as_i64().unwrap());
        now.store(if step["op"] == json!("clock") { step["now"].as_i64().unwrap() } else { start }, Ordering::SeqCst);
        let mut ret = Value::Null;
        let mut emulated = true;
        match step["op"].as_str().unwrap() {
            "flush" => {
                let any = step["anyBack"] == json!(true);
                r.flush(step, any);
            }
            "presence" => {
                r.act(json!({ "op": "presence", "online": step["online"].as_array().unwrap().iter().map(|d| d.clone()).collect::<Vec<_>>(), "reconnected": step["reconnected"] }));
                r.flush(step, false);
            }
            "returned" => {
                let label = step["label"].as_str().unwrap();
                let (child, pull) = match label {
                    "sign-on" | "same sign-on again" => ("<child>", json!("p1")),
                    "another child" => ("X", json!("p2")),
                    "second device within the gap" => ("<child>", json!("p3")),
                    _ => ("<child>", Value::Null),
                };
                let mut msg = json!({ "child_id": child });
                if !pull.is_null() {
                    msg["pull_id"] = pull;
                }
                let plan = r.act(json!({ "op": "returned", "message": msg, "child": "<child>" }));
                if plan["run"] == json!(true) {
                    r.flush(step, true);
                } else if plan.get("timer").is_some() {
                    r.timers.push(Timer::Back);
                }
            }
            "timers" => {
                for t in std::mem::take(&mut r.timers) {
                    match t {
                        Timer::Ack { relay, devices, sent_at } => {
                            let expired = r.act(json!({ "op": "ackExpired", "relayId": relay, "devices": devices, "sentAt": sent_at }));
                            let ids: Vec<String> = expired.as_array().unwrap().iter().map(|d| d.as_str().unwrap().to_string()).collect();
                            r.wake(&ids);
                        }
                        Timer::Back => {
                            r.act(json!({ "op": "backFire" }));
                            r.flush(step, true);
                        }
                    }
                }
            }
            "pulls" => {
                let child = if step["label"] == json!("no child") { "" } else { "<child>" };
                let targets: Vec<String> = if child.is_empty() { Vec::new() } else { step["current"].as_array().unwrap().iter().map(|d| d.as_str().unwrap().to_string()).collect() };
                ret = json!(targets.iter().map(|t| t.trim_matches(['<', '>']).to_string()).collect::<Vec<_>>());
                emulated = false;
                let frames = r.ask(json!({ "q": "pullFrames", "child": child }));
                let mut pulls = Vec::new();
                for t in &targets {
                    for f in frames.as_array().unwrap() {
                        pulls.push(format!("{} {}", t.trim_matches(['<', '>']), f["type"].as_str().unwrap()));
                    }
                }
                assert_eq!(json!(pulls), step["pulls"], "{at}: pulls");
            }
            "proven" => {
                let detail = match step["label"].as_str().unwrap() {
                    "the guardian's roster" => json!({ "contactDeviceId": "<phone>", "added": ["<pc>", "", 5, "<child>", "NEW"] }),
                    "a stranger's roster" => json!({ "contactDeviceId": "STRANGER", "added": ["NEW"] }),
                    _ => Value::Null,
                };
                let guardians: Vec<Value> = step["guardians"].as_array().unwrap().iter().map(|g| g["id"].clone()).collect();
                let targets = r.ask(json!({ "q": "provenTargets", "child": "<child>", "isChild": true, "guardians": guardians, "detail": detail }));
                let frames = r.ask(json!({ "q": "pullFrames", "child": "<child>" }));
                let mut pulls = Vec::new();
                for t in targets.as_array().unwrap() {
                    for f in frames.as_array().unwrap() {
                        pulls.push(format!("{} {}", t.as_str().unwrap().trim_matches(['<', '>']), f["type"].as_str().unwrap()));
                    }
                }
                ret = json!(targets.as_array().unwrap().iter().map(|t| json!(t.as_str().unwrap().trim_matches(['<', '>']))).collect::<Vec<_>>());
                emulated = false;
                assert_eq!(json!(pulls), step["pulls"], "{at}: pulls");
            }
            "profileEdit" => {
                let name = if step["label"] == json!("long") { format!("{}{}", "😀".repeat(40), "x".repeat(30)) } else { "Emma".to_string() };
                let edit = r.ask(json!({ "q": "profileEdit", "child": "<child>", "nickname": name }));
                let payload: Value = serde_json::from_str(edit["payload"].as_str().unwrap()).unwrap();
                assert_eq!(payload["nickname"].as_str().unwrap().encode_utf16().count().min(64), payload["nickname"].as_str().unwrap().encode_utf16().count(), "{at}: 64 units at most");
                let recipients = step["recipients"].as_array().unwrap().len();
                let ok = step["open"] == json!(true) && recipients > 0 && edit["fits"] == json!(true);
                if ok {
                    r.frames.push(format!("guardian_relay:{recipients}"));
                }
                ret = json!(ok);
            }
            "ended" => {
                let items = r.items();
                if let Some(g) = r.act(json!({ "op": "drop" })).get("gone").and_then(Value::as_array).cloned() {
                    for p in g {
                        let k = kind(&serde_json::from_str(p.as_str().unwrap()).unwrap());
                        r.log(&k, "dropped_guardianship_ended".into());
                    }
                }
                let _ = items;
            }
            _ => {
                // Queueing, rosters, the line and the clock: the state as the web left it.
                r.set(step["store"].as_str().unwrap());
                emulated = false;
            }
        }
        if emulated || matches!(step["op"].as_str(), Some("pulls" | "proven")) {
            if emulated {
                assert_eq!(r.stored(), step["store"].as_str().unwrap(), "{at}: stored");
                assert_eq!(json!(std::mem::take(&mut r.probe)), step["probe"], "{at}: lines");
            }
            if !ret.is_null() || matches!(step["op"].as_str(), Some("pulls" | "proven" | "profileEdit")) {
                assert_eq!(ret, step["ret"], "{at}: answer");
            }
        }
        r.probe.clear();
        sent += r.frames.len();
        woken += r.wakes.len();
        assert_eq!(json!(std::mem::take(&mut r.frames)), step["frames"], "{at}: frames");
        assert_eq!(json!(std::mem::take(&mut r.wakes)), step["wakes"], "{at}: wake calls");
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
    }
    assert!(sent >= 8 && woken >= 3, "sent {sent}, woken {woken}");
}
