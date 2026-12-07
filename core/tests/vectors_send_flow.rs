//! The live line's send ways with gates of their own against the web app's
//! vectors (send-flow.json, 5984l; writer
//! `scripts/native-shared/vectors/send-flow.ts`, written from `p2p-manager.ts`
//! before these ways ran on the core, the methods on the real manager with the
//! line, the Nest hand-offs, the block lookup and the sealing played, the
//! timers caught and the Welcome order in the real delivery queue). Every step
//! replays through card App's part `sendtable` as the adapter asks it: the
//! ticket, the checks in the row's order (the Nest or nothing without a line,
//! my Nest for a Welcome, nothing to say, the have-ask peer, the block, the
//! fail-closed hold), the seal, the frame, the receipt timer and how long it
//! runs, the Welcome's Nest order, and the answer.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const PAIR: &str = "a1a1a1a1a1a1a1a1a1a1a1a1:c1c1c1c1c1c1c1c1c1c1c1c1";
const GROUP: &str = "group-abc";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/send-flow.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, v: Value) -> Value {
    m.query(Card::App, json!({ "sendtable": v })).unwrap()
}

/// A field as the writer wrote it: JSON text, or `null` where the way answered nothing (a void way).
fn parse(v: &Value) -> Value {
    match v {
        Value::Null => Value::Null,
        v => serde_json::from_str(v.as_str().unwrap()).unwrap(),
    }
}

/// The line a step met, as the writer played it.
struct Line {
    pair: bool,
    ready: bool,
    proven: bool,
    have_ask: bool,
    blocked: bool,
    seal_throws: bool,
    refused: bool,
}

fn line(name: &str) -> Line {
    // (pair, open, key, session, delivery, have, blocked, seal throws, refused); None = no line
    let p = |open, key, session, delivery, have| Some((open, key, session, delivery, have));
    let (pair, conn, blocked, seal_throws, refused) = match name {
        "no line" => (true, None, false, false, false),
        "a line not open" => (true, p(false, true, true, true, true), false, false, false),
        "an open line without keys" => (true, p(true, false, false, true, true), false, false, false),
        "the unproven ECDH line" => (true, p(true, true, false, true, true), false, false, false),
        "the proven line" => (true, p(true, true, true, true, true), false, false, false),
        "the proven line, a peer without receipts" => (true, p(true, true, true, false, true), false, false, false),
        "the proven line, a peer without the have-ask" => (true, p(true, true, true, true, false), false, false, false),
        "the proven line, an older receipt shape" => (true, p(true, true, true, true, true), false, false, false),
        "the proven line, the peer blocked" => (true, p(true, true, true, true, true), true, false, false),
        "the proven line, sealing fails" => (true, p(true, true, true, true, true), false, true, false),
        "a group room on its key" => (false, p(true, true, false, true, true), false, false, false),
        "a group room without a line" => (false, None, false, false, false),
        "a refused ticket" => (true, p(true, true, true, true, true), false, false, true),
        other => panic!("no line {other}"),
    };
    Line {
        pair,
        ready: conn.is_some_and(|(open, key, session, _, _)| open && (key || session)),
        proven: conn.is_some_and(|(_, _, session, _, _)| session),
        have_ask: conn.is_some_and(|(_, _, _, delivery, have)| delivery && have),
        blocked,
        seal_throws,
        refused,
    }
}

struct Out {
    said: Value,
    log: Vec<Value>,
    frames: Vec<String>,
    timers: Vec<Value>,
    armed: Vec<String>,
    sent: bool,
}

/// The adapter's `sendPlain` (and the ticket before it) over one played line.
fn replay(m: &AppModel, way: &str, l: &Line, body: &str, items: usize, msg_id: Option<&str>, welcome: &str) -> Out {
    let room = if l.pair { PAIR } else { GROUP };
    let void = matches!(way, "sendDeliveryHave" | "sendPacketAck" | "sendDeliveryAck");
    let no = |log, frames| Out { said: if void { Value::Null } else { json!(false) }, log, frames, timers: vec![], armed: vec![], sent: false };
    let mut log = Vec::new();
    let frames = Vec::new();
    if !ask(m, json!({ "q": "kinds", "way": way })).is_null() {
        log.push(json!(["ticket", way]));
        if l.refused {
            return no(log, frames);
        }
    }
    let row = ask(m, json!({ "q": "row", "way": way }));
    let tag = row["tag"].as_str().unwrap();
    for step in row["steps"].as_array().unwrap() {
        match step.as_str().unwrap() {
            "closed" => {
                if l.pair && !l.proven {
                    return no(log, frames);
                }
            }
            "block" => {
                log.push(json!(["blockAsk", true]));
                if l.blocked {
                    return no(log, frames);
                }
            }
            "items" => {
                if items == 0 {
                    return no(log, frames);
                }
            }
            "haveAsk" => {
                if !l.have_ask {
                    return no(log, frames);
                }
            }
            s @ ("nest" | "line" | "ownNest") => {
                if !l.ready {
                    match s {
                        "nest" => {
                            log.push(json!(["nest", true, tag, body]));
                            return Out { said: json!("nest"), log, frames, timers: vec![], armed: vec![], sent: false };
                        }
                        "ownNest" => log.push(json!(["ownNest", true, welcome])),
                        _ => {}
                    }
                    return no(log, frames);
                }
            }
            other => panic!("step {other}"),
        }
    }
    log.push(json!(["seal", tag, body]));
    if l.seal_throws {
        return no(log, frames);
    }
    let mut out = Out { said: if void { Value::Null } else { json!(true) }, log, frames: vec![format!("S:{body}")], timers: vec![], armed: vec![], sent: true };
    if row["after"] == "ack" {
        let ms = ask(m, json!({ "q": "arm", "way": way, "id": msg_id.is_some(), "room": room }));
        if let (Some(ms), Some(id)) = (ms.as_u64(), msg_id) {
            out.timers.push(json!(ms));
            out.armed.push(format!("{room}|{id}"));
        }
    }
    out
}

#[test]
fn every_gated_send_way_as_the_web_sent_it() {
    let doc = vectors();
    let m = model();
    let steps = doc["steps"].as_array().unwrap();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let way = s["way"].as_str().unwrap();
        let call = s["call"].as_str().unwrap();
        let want_log = parse(&s["log"]);
        let body = want_log
            .as_array()
            .unwrap()
            .iter()
            .find_map(|e| match e[0].as_str() {
                Some("nest") => e[3].as_str().map(str::to_string),
                Some("seal") => e[2].as_str().map(str::to_string),
                _ => None,
            })
            .unwrap_or_default();
        let items = if call.starts_with("an empty") { 0 } else { 1 };
        let msg_id = (way == "send" && call != "a bare text").then_some("m1");
        let welcome = r#"{"spaceId":"s1","epoch":3,"welcome":"w"}"#;
        let l = line(s["line"].as_str().unwrap());
        let out = replay(&m, way, &l, &body, items, msg_id, welcome);
        assert_eq!(out.said, parse(&s["said"]), "{name}: the answer");
        assert_eq!(json!(out.log), want_log, "{name}: the log");
        assert_eq!(json!(out.frames), parse(&s["frames"]), "{name}: the wire");
        assert_eq!(json!(out.timers), parse(&s["timers"]), "{name}: the receipt timer");
        assert_eq!(json!(out.armed), parse(&s["armed"]), "{name}: the timer kept");
        // A Welcome sent directly to a pair room's peer drops its Nest order.
        let order = if way == "sendMlsWelcome" { json!(!(out.sent && l.pair)) } else { Value::Null };
        assert_eq!(order, parse(&s["order"]), "{name}: the Welcome's Nest order");
    }
    assert!(steps.len() >= 180, "only {} steps", steps.len());
}
