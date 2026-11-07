//! The shared signaling line's policy against the web app's vectors
//! (mux-policy.json, 4454c card 0 part `line`; writer
//! `scripts/native-shared/vectors/mux-policy.ts`, written from the web's
//! `SignalingMux` before it asked the core): every case's fields go in as
//! the question, and the core's answer gives what the class did — the timer
//! and its delay, the joins sent, the probe's lines, the fields after.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/mux-policy.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::App, json!({ "line": q })).unwrap() {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("not a text: {other}"),
    }
}

fn has(list: &Value, x: &str) -> bool {
    list.as_array().unwrap().iter().any(|v| v == x || v.get(0).is_some_and(|k| k == x))
}

/// The attempts of an entry `[room, attempts, …]` in a list, if any.
fn entry(list: &Value, room: &str) -> Option<f64> {
    list.as_array().unwrap().iter().find(|e| e[0] == room).and_then(|e| e[1].as_f64())
}

fn reason_of(before: &Value, room: &str) -> Value {
    before["rejections"].as_array().unwrap().iter().find(|e| e[0] == room).map_or(Value::Null, |e| e[1].clone())
}

fn n(v: &Value) -> f64 {
    v.as_f64().unwrap()
}

#[test]
fn the_reconnect_wait_as_the_mux_planned_it() {
    let (v, m) = (vectors(), model());
    for c in v["reconnect"].as_array().unwrap() {
        let b = &c["before"];
        if b["rooms"].as_array().unwrap().is_empty() {
            assert_eq!(c["timers"], json!([]), "no room, no plan");
            continue;
        }
        let got = ask(&m, json!({ "q": "muxReconnect", "attempts": b["reconnectAttempts"], "random": c["random"] }));
        assert_eq!(n(&got["attempts"]), n(&c["reconnectAttempts"]), "{c}");
        assert_eq!(n(&got["delayMs"]), n(&c["timers"][0]), "{c}");
    }
}

#[test]
fn the_join_answer_wait_as_the_mux_set_it() {
    let (v, m) = (vectors(), model());
    let room = v["rooms"]["ROOM"].as_str().unwrap();
    for c in v["joinRetry"].as_array().unwrap() {
        let attempts = entry(&c["before"]["pending"], room).unwrap_or(0.0);
        let got = ask(&m, json!({ "q": "muxJoinWait", "attempts": attempts, "random": c["random"] }));
        assert_eq!(n(&got), n(&c["timers"][0]), "{c}");
    }
}

#[test]
fn the_follow_up_after_full_and_its_end() {
    let (v, m) = (vectors(), model());
    let room = v["rooms"]["ROOM"].as_str().unwrap();
    for c in v["fullRetry"].as_array().unwrap() {
        let b = &c["before"];
        if b["readyState"].is_null() {
            assert_eq!(c["ret"], json!(false), "no line, no follow-up");
            continue;
        }
        let attempts = entry(&b["retries"], room).unwrap_or(0.0);
        let got = ask(&m, json!({ "q": "muxFullRetry", "attempts": attempts, "delays": b["fullRetryDelaysMs"], "random": c["random"] }));
        if got.is_null() {
            assert_eq!((c["ret"].clone(), c["timers"].clone()), (json!(false), json!([])), "{c}");
        } else {
            assert_eq!(c["ret"], json!(true), "{c}");
            assert_eq!(n(&got["delayMs"]), n(&c["timers"][0]), "{c}");
            assert_eq!(n(&got["attempts"]), n(&c["retries"][room]), "{c}");
        }
    }
}

#[test]
fn a_join_rejected_as_the_mux_took_it() {
    let (v, m) = (vectors(), model());
    let room = v["rooms"]["ROOM"].as_str().unwrap();
    for c in v["rejected"].as_array().unwrap() {
        let b = &c["before"];
        let with_room = c["state"] != "no room field";
        let reason = match &c["reason"] {
            Value::String(s) if s == "(absent)" => Value::Null,
            Value::Null => Value::Null,
            Value::String(s) => json!(s),
            other => json!(other.to_string()),
        };
        let got = ask(&m, json!({ "q": "muxRejected", "reason": reason, "room": with_room,
            "registered": with_room && has(&b["rooms"], room), "reproved": with_room && has(&b["reproved"], room) }));
        let at = format!("{} / {}", c["reason"], c["state"]);
        let want_joins = if got["reprove"] == true { json!([room]) } else { json!([]) };
        assert_eq!(c["joins"], want_joins, "{at}");
        let kept = c["rejections"].get(room).cloned().unwrap_or(Value::Null);
        assert_eq!(kept, if got["keep"] == true { got["reason"].clone() } else { Value::Null }, "{at}");
        assert_eq!(c["timers"].as_array().unwrap().is_empty(), got["followUp"] != true, "{at}");
        if got["reprove"] != true {
            let shown = format!("mux join rejected  room={} {}", if with_room { room } else { "?" }, got["reason"].as_str().unwrap());
            assert_eq!(c["lines"][0].as_str().unwrap().trim_end(), shown.trim_end(), "{at}");
        }
    }
}

#[test]
fn an_occasion_retries_a_refused_room_as_the_mux_did() {
    let (v, m) = (vectors(), model());
    let room = v["rooms"]["ROOM"].as_str().unwrap();
    for c in v["retryRejected"].as_array().unwrap() {
        let b = &c["before"];
        let retrying = b["retries"].as_array().unwrap().iter().any(|e| e[0] == room && e[2] == true);
        let got = ask(&m, json!({ "q": "muxRetryRejected", "destroyed": b["destroyed"], "registered": has(&b["rooms"], room),
            "joined": has(&b["joined"], room), "reason": reason_of(b, room), "pending": entry(&b["pending"], room).is_some(),
            "retrying": retrying, "lineOpen": b["readyState"] == 1 }));
        assert_eq!(got == true, c["joins"] == json!([room]), "{}", c["label"]);
    }
}

#[test]
fn an_occasion_joins_the_unproven_and_stuck_rooms_as_the_mux_did() {
    let (v, m) = (vectors(), model());
    for c in v["unproven"].as_array().unwrap() {
        let b = &c["before"];
        let rooms: Vec<Value> = b["rooms"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| {
                let r = r.as_str().unwrap();
                let signing = b["signing"].as_array().unwrap().iter().find(|e| e[0] == r).map_or(Value::Null, |e| e[1].clone());
                json!({ "room": r, "joined": has(&b["joined"], r), "pending": entry(&b["pending"], r).is_some(), "signingAt": signing,
                        "reason": reason_of(b, r), "mayJoin": b["mayJoin"][r] })
            })
            .collect();
        let plan = ask(&m, json!({ "q": "muxUnproven", "destroyed": b["destroyed"], "lineOpen": b["readyState"] == 1, "now": c["now"],
            "occasion": "Netz zurück", "rooms": rooms }));
        let plan = plan.as_array().unwrap();
        let joins: Vec<Value> = plan.iter().map(|s| s["room"].clone()).collect();
        assert_eq!(json!(joins), c["joins"], "{}", c["label"]);
        let lines: Vec<String> = plan.iter().map(|s| format!("{}  {}", s["ev"].as_str().unwrap(), s["detail"].as_str().unwrap())).collect();
        assert_eq!(json!(lines), c["lines"], "{}", c["label"]);
    }
}

#[test]
fn the_occasion_line_as_the_mux_wrote_it() {
    let (v, m) = (vectors(), model());
    for c in v["occasion"].as_array().unwrap() {
        let b = &c["before"];
        let rooms: Vec<Value> = b["rooms"].as_array().unwrap().iter().map(|r| {
            let r = r.as_str().unwrap();
            json!({ "joined": has(&b["joined"], r), "reason": reason_of(b, r) })
        }).collect();
        // The writer ran with the listen latch open (no line says `zuhören=wartet`).
        let got = ask(&m, json!({ "q": "muxOccasionNote", "occasion": "Entsperrt", "suspended": b["suspended"], "readyState": b["readyState"],
            "reconnectPlanned": b["reconnectPlanned"], "rooms": rooms, "pending": b["pending"].as_array().unwrap().len(),
            "signing": b["signing"].as_array().unwrap().len(), "lock": b["lock"], "listening": true }));
        let want: Vec<String> = if got.is_null() { vec![] } else { vec![format!("mux Anlass  {}", got.as_str().unwrap())] };
        assert_eq!(json!(want), c["lines"], "{}", c["label"]);
    }
}

#[test]
fn the_join_state_and_the_frames_room_as_the_mux_read_them() {
    let (v, m) = (vectors(), model());
    let room = v["rooms"]["ROOM"].as_str().unwrap();
    for c in v["joinState"].as_array().unwrap() {
        let b = &c["before"];
        let got = ask(&m, json!({ "q": "muxJoinState", "joined": has(&b["joined"], room), "reason": reason_of(b, room),
            "pending": entry(&b["pending"], room).is_some(), "registered": has(&b["rooms"], room) }));
        assert_eq!(got, c["ret"], "{}", c["label"]);
    }
    for c in v["route"].as_array().unwrap() {
        let rooms = c["before"]["rooms"].as_array().unwrap();
        let r = if c["room"].is_string() && c["room"] != "(absent)" { c["room"].clone() } else { Value::Null };
        let by = ask(&m, json!({ "q": "muxRoute", "room": r, "count": rooms.len() }));
        let want = match by.as_str().unwrap() {
            "name" => if rooms.contains(&r) { r.clone() } else { Value::Null },
            "only" => rooms[0].clone(),
            _ => Value::Null,
        };
        assert_eq!(want, c["ret"], "{c}");
    }
}
