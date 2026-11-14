//! Card 0's part `delivery`, who is woken and how, part 1 (4454f), against
//! the web app's own run (`vectors/wake-knock.json`, writer
//! `scripts/native-shared/vectors/wake-knock.ts`): the keys of every chat, the
//! chat a tapped notice opens, and every server knock with the hold's end —
//! replayed through the JSON face as `wake-target-chat.ts` and `pair-knock.ts`
//! now drive it, with the platform's readings the web recorded — must give
//! the web's keys, chats, verdicts, line calls, timers and open rooms.

use std::collections::BTreeSet;
use std::sync::Arc;

use aregoland_core::cards::app::delivery_wake::{PAIR_KNOCK_HOLD_MS, PAIR_KNOCK_MAX_OPEN};
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/wake-knock.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::App, json!({ "delivery": q })).unwrap() {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other}"),
    }
}

/// `wakeKeysOfChat` as the adapter drives it: ask, and when the core names a peer, hand its rooms in.
fn keys_of(m: &AppModel, id: &Value, row: &Value, me: &Value, rooms: &Value) -> Value {
    let a = ask(m, json!({ "q": "wakeKeys", "id": id, "row": row, "me": me }));
    if a.get("needs").is_some() {
        assert!(rooms.is_array(), "the web had rooms for {id}");
        return ask(m, json!({ "q": "wakeKeys", "id": id, "row": row, "me": me, "peerRooms": rooms }))["keys"].clone();
    }
    a["keys"].clone()
}

#[test]
fn the_numbers_are_the_webs() {
    let v = vectors();
    assert_eq!((json!(PAIR_KNOCK_HOLD_MS), json!(PAIR_KNOCK_MAX_OPEN)), (v["holdMs"].clone(), v["maxOpen"].clone()));
    assert_eq!(ask(&model(), json!({ "q": "knockNames" })), json!({ "holdMs": v["holdMs"], "maxOpen": v["maxOpen"] }));
}

#[test]
fn every_chat_keyed_as_the_web_keyed_it() {
    let v = vectors();
    let m = model();
    for (i, c) in v["keys"].as_array().unwrap().iter().enumerate() {
        assert_eq!(keys_of(&m, &c["id"], &c["row"], &c["me"], &c["peerRooms"]), c["keys"], "key case {i}");
    }
}

#[test]
fn every_tap_opens_the_webs_chat() {
    let v = vectors();
    let m = model();
    let me = &v["me"];
    let tag = |k: &str| v["tagOf"][k].as_str().map(str::to_string);
    for (i, t) in v["tags"].as_array().unwrap().iter().enumerate() {
        let wanted: BTreeSet<String> = t["want"].as_array().unwrap().iter().filter_map(|k| tag(k.as_str().unwrap())).collect();
        let mut hits = vec![];
        for r in v["rows"].as_array().unwrap() {
            let keys = keys_of(&m, &r["id"], &r["row"], me, &r["peerRooms"]);
            if keys.as_array().unwrap().iter().any(|k| tag(k.as_str().unwrap()).is_some_and(|t| wanted.contains(&t))) {
                hits.push(r);
            }
        }
        let hidden: Vec<Value> = hits.iter().map(|r| r["hidden"].clone()).collect();
        let pick = ask(&m, json!({ "q": "wakePick", "hidden": hidden }));
        let result = pick.as_u64().map(|n| hits[n as usize]["id"].clone()).unwrap_or(Value::Null);
        assert_eq!(result, t["result"], "tag case {i}");
    }
}

#[test]
fn every_knock_as_the_web_answered_it() {
    let v = vectors();
    let m = model();
    let me = v["me"].as_str().unwrap();
    let kept = |f: &Value| ask(&m, json!({ "q": "knockKept", "chatRoom": f["chatRoom"], "unknown": f["unknown"], "vouched": f["vouched"] })) == json!(true);
    let mut opened: Vec<(String, String)> = vec![]; // room, peer — knock-only rooms
    let mut timers: Vec<String> = vec![]; // rooms, in timer order
    let mut conns: BTreeSet<String> = BTreeSet::new();
    for (i, step) in v["knocks"].as_array().unwrap().iter().enumerate() {
        let a: Value = serde_json::from_str(step["args"].as_str().unwrap()).unwrap();
        let mut calls: Vec<Value> = vec![];
        let mut knock = |peer: &Value, me: &str, f: &Value, calls: &mut Vec<Value>| -> Value {
            let room = ask(&m, json!({ "q": "knockRoom", "me": me, "peer": peer }));
            let Some(room) = room.as_str().map(str::to_string) else { return json!("ignored") };
            let held = opened.iter().any(|(r, _)| *r == room);
            let verdict = ask(&m, json!({ "q": "knockVerdict", "blocked": f["blocked"], "held": held, "connected": conns.contains(&room), "kept": kept(f), "open": opened.len() }));
            match verdict.as_str().unwrap() {
                "held" => {
                    timers.retain(|r| *r != room);
                    timers.push(room.clone());
                    calls.push(json!(["fresh", room]));
                    conns.insert(room);
                }
                "refreshed" => {
                    calls.push(json!(["fresh", room]));
                    conns.insert(room);
                }
                "opened" => {
                    opened.push((room.clone(), peer.as_str().unwrap().to_string()));
                    timers.push(room.clone());
                    calls.push(json!(["connect", room]));
                    conns.insert(room);
                }
                _ => {}
            }
            verdict
        };
        let result = match a["op"].as_str().unwrap() {
            "world" => {
                opened.clear();
                timers.clear();
                conns = a["open"].as_array().map(|o| o.iter().map(|r| r.as_str().unwrap().to_string()).collect()).unwrap_or_default();
                Value::Null
            }
            "chat" => Value::Null,
            "knock" => knock(&a["peer"], a["me"].as_str().unwrap_or(me), &step["facts"], &mut calls),
            "flood" => {
                let facts = step["facts"].as_array().unwrap();
                let mut out = vec![];
                for (n, f) in facts.iter().enumerate() {
                    let peer = json!(format!("{:024x}", 0x100 + n + 1));
                    out.push(knock(&peer, me, f, &mut calls));
                }
                json!(out)
            }
            "timers" => {
                let due = std::mem::take(&mut timers);
                for room in &due {
                    let peer = opened.iter().find(|(r, _)| r == room).unwrap().1.clone();
                    opened.retain(|(r, _)| r != room);
                    if !kept(&step["facts"][&peer]) {
                        calls.push(json!(["disconnect", room]));
                        conns.remove(room);
                    }
                }
                json!(due.len())
            }
            other => panic!("unknown op {other}"),
        };
        let at = format!("knock step {i} ({})", a["op"]);
        assert_eq!(result, step["result"], "{at}: result");
        assert_eq!(json!(calls), step["calls"], "{at}: line calls");
        assert_eq!(json!(timers.len()), step["timers"], "{at}: hold timers");
        assert_eq!(json!(conns.iter().collect::<Vec<_>>()), step["open"], "{at}: open rooms");
    }
}
