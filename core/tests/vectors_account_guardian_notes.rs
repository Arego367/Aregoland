//! The account card's guardian notes part (3900t) against the web app's
//! vectors (account-guardian-notes.json; writer
//! `scripts/native-shared/vectors/account-guardian-notes.ts`, written before
//! the web ran them on the core): every step through card 2's JSON face as
//! the web's adapters call it — with the witnessed set, the anchored
//! guardian, the AL-IDs normalised and the answered requests the web handed
//! in —, the same answers, the same bytes in the note, the requests and the
//! relay store, the same diagnosis lines, and a write announced exactly when
//! the web announced one.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOTE_EVENT: &str = "aregoland-guardian-drop-note-changed";
const BITTEN_EVENT: &str = "aregoland-guardian-bitten-changed";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "guardianNotes": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "guardianNotes": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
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

/// The note's answer as the web takes it: `"clear"` = it takes the note out itself.
fn cleared(r: &Rig, a: &Value) -> bool {
    if *a == json!("clear") {
        r.store.remove(&keys::AREGOLAND_GUARDIAN_DROP_NOTE).unwrap();
        return true;
    }
    *a == json!(true)
}

/// `bittenSaved`: a write that lies somewhere answers true (in the tests always stored).
fn saved(r: &Value) -> (bool, bool) {
    match r.get("saved") {
        Some(Value::Bool(true)) => (true, r["stored"] == json!(true)),
        _ => (false, true),
    }
}

#[test]
fn the_notes_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-guardian-notes.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let (note, bit, rel) = (&keys::AREGOLAND_GUARDIAN_DROP_NOTE, &keys::AREGOLAND_CHILD_GUARDIAN_BITTEN, &keys::AREGOLAND_PENDING_GUARDIAN_RELAYS);
    let mut opened = 0;
    for (i, step) in steps.iter().enumerate() {
        let at = format!("notes step {i} {} {} {}", step["op"], step["label"], step["kind"]);
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        let norm = &step["norm"];
        let events: Vec<&str> = step["events"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        let mut probe: Vec<String> = Vec::new();
        let (mut note_changed, mut bitten_changed) = (false, false);
        let ret: Value = match step["op"].as_str().unwrap() {
            "raw" | "approve" => {
                r.set(note, &step["note"]);
                r.set(bit, &step["bitten"]);
                r.set(rel, &step["relays"]);
                Value::Null
            }
            "signed" => r.ask(json!({ "q": "signed", "kind": step["kind"], "args": step["args"] })),
            "rebindList" => r.ask(json!({ "q": "rebindList", "entries": step["entries"] })),
            "split" => r.ask(json!({ "q": "split", "known": step["known"], "server": step["server"] })),
            "dropped" => r.ask(json!({ "q": "dropped" })),
            "noteClaimed" => {
                // The anchored guardian of this world.
                let anchored: Vec<Value> = step["claimed"].as_array().unwrap().iter().filter(|g| **g == json!("G-ANKER")).cloned().collect();
                let a = r.act(json!({ "op": "noteClaimed", "claimed": step["claimed"], "anchored": anchored }));
                note_changed = cleared(&r, &a);
                Value::Null
            }
            "forgetDropped" => {
                let a = r.act(json!({ "op": "forgetDropped", "id": step["id"] }));
                note_changed = cleared(&r, &a);
                Value::Null
            }
            "clearDropped" => {
                let a = r.act(json!({ "op": "clearDropped" }));
                note_changed = cleared(&r, &a);
                Value::Null
            }
            "bitten" => serde_json::from_str(r.ask(json!({ "q": "bitten", "norm": norm })).as_str().unwrap()).unwrap(),
            "withdrawn" => r.ask(json!({ "q": "withdrawn", "id": step["id"], "norm": norm })),
            op @ ("add" | "reached" | "withdraw" | "dropBitten") => {
                if op == "dropBitten" && step["ids"].as_array().unwrap().is_empty() {
                    Value::Null
                } else {
                    let a = match op {
                        "add" => json!({ "op": "add", "bitte": step["bitteText"], "norm": norm }),
                        "reached" => json!({ "op": "reached", "relayId": step["relayId"], "norm": norm }),
                        "withdraw" => json!({ "op": "withdraw", "id": step["id"], "norm": norm }),
                        _ => json!({ "op": "dropBitten", "ids": step["ids"], "norm": norm }),
                    };
                    let (did, lies) = saved(&r.act(a));
                    bitten_changed = did;
                    if matches!(op, "add" | "withdraw") { json!(lies) } else { Value::Null }
                }
            }
            "open" => {
                let out = r.act(json!({ "op": "open", "answered": step["answered"], "norm": norm }));
                bitten_changed = saved(&out["saved"]).0;
                opened += 1;
                json!(out["open"].as_array().unwrap().iter().map(|o| json!({ "bitte": serde_json::from_str::<Value>(o["bitte"].as_str().unwrap()).unwrap(), "sign": o["sign"] })).collect::<Vec<_>>())
            }
            "relayKind" => r.ask(json!({ "q": "relayKind", "payload": step["payload"] })),
            "deliveryKind" => r.ask(json!({ "q": "deliveryKind", "message": step["message"] })),
            "lines" => {
                for (dir, result, extra) in [
                    ("out", "queued", json!({})), ("out", "acked", json!({ "detail": "2 Geräte" })), ("out", "x", json!({ "detail": "" })),
                    ("in", "arrived", json!({ "detail": "d" })), ("answerOut", "sent", json!({ "devices": 3 })), ("answerOut", "sent", json!({ "devices": 0.5 })),
                    ("answerOut", "sent", json!({})), ("answerIn", "filed", json!({ "detail": "x" })), ("answerIn", "filed", json!({})),
                ] {
                    let mut q = json!({ "q": "line", "dir": dir, "kind": "k", "result": result });
                    for (k, val) in extra.as_object().unwrap() {
                        q[k] = val.clone();
                    }
                    let l = r.ask(q);
                    probe.push(format!("{}  {}", l["title"].as_str().unwrap(), l["text"].as_str().unwrap()));
                }
                Value::Null
            }
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(ret, step["ret"], "{at}");
        assert_eq!(r.get(note), step["note"], "{at}: note");
        assert_eq!(r.get(bit), step["bitten"], "{at}: requests");
        assert_eq!(r.get(rel), step["relays"], "{at}: relays");
        if step["op"] == json!("lines") {
            assert_eq!(json!(probe), step["probe"], "{at}: lines");
        }
        assert_eq!(note_changed, events.contains(&NOTE_EVENT), "{at}: note event");
        assert_eq!(bitten_changed, events.contains(&BITTEN_EVENT), "{at}: requests event");
    }
    assert_eq!(opened, 2);
}
