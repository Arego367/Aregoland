//! The live line's send table against the web app's vectors (send-table.json,
//! 5984b; writer `scripts/native-shared/vectors/send-table.ts`, written from
//! `p2p-manager.ts` before its send table ran on the core, the methods on the
//! real manager with the line, the Nest hand-off, the block lookup and the
//! sealing played and real room tickets). Every step replays through card
//! App's part `sendtable` as the adapter asks it: the rows each way's ticket
//! takes, and for each plain way on each line the checks in the core's order —
//! the ticket, the Nest or nothing without a ready line, the block, the
//! fail-closed hold — the seal, the frame and the answer.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// The rows the writer issued tickets for, in its order.
const KINDS: &[&str] = &[
    "message", "file", "calendar", "calendar-revoke", "task", "task-list", "task-revoke", "task-list-revoke",
    "task-status", "task-list-item-status", "task-decline", "task-approval-report", "task-approval-decision",
    "family-reward", "calendar-rsvp", "calendar-proposal", "calendar-proposal-response", "calendar-counter",
    "call", "group-call", "space", "space-leave", "group-message", "group-file", "group-timeline", "group-area",
    "group-moment", "meal-suggestion", "group-area-switch", "message-edit", "message-delete", "chat-clear",
    "history-restore-ask", "history-restore-grant", "calendar-resync", "booking", "absence", "room-task",
    "room-task-revoke", "shopping-list", "pocket-money", "family-round", "nest-invite", "nest-invite-answer",
];

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/send-table.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, way: &str) -> Value {
    m.query(Card::App, json!({ "sendtable": { "q": q, "way": way } })).unwrap()
}

fn parse(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

/// The line a step met, as the writer played it.
struct Line {
    pair: bool,
    ready: bool,
    proven: bool,
    blocked: bool,
    seal_throws: bool,
    refused: bool,
}

fn line(name: &str) -> Line {
    let (pair, conn, blocked, seal_throws, refused) = match name {
        "no line" => (true, None, false, false, false),
        "a line not open" => (true, Some((false, true, true)), false, false, false),
        "an open line without keys" => (true, Some((true, false, false)), false, false, false),
        "the unproven ECDH line" => (true, Some((true, true, false)), false, false, false),
        "the proven line" => (true, Some((true, true, true)), false, false, false),
        "the proven line, the peer blocked" => (true, Some((true, true, true)), true, false, false),
        "the proven line, sealing fails" => (true, Some((true, true, true)), false, true, false),
        "a group room on its key" => (false, Some((true, true, false)), false, false, false),
        "a group room without a line" => (false, None, false, false, false),
        "a refused ticket" => (true, Some((true, true, true)), false, false, true),
        other => panic!("no line {other}"),
    };
    let ready = conn.is_some_and(|(open, key, session)| open && (key || session));
    let proven = conn.is_some_and(|(_, _, session)| session);
    Line { pair, ready, proven, blocked, seal_throws, refused }
}

/// The adapter's `sendPlain` (and the ticket before it) over one played line.
fn replay(m: &AppModel, way: &str, l: &Line, body: &str) -> (Value, Vec<Value>, Vec<String>) {
    let mut log = Vec::new();
    let mut frames = Vec::new();
    if !ask(m, "kinds", way).is_null() {
        log.push(json!(["ticket", way]));
        if l.refused {
            return (json!(false), log, frames);
        }
    }
    let row = ask(m, "row", way);
    let tag = row["tag"].as_str().unwrap();
    for step in row["steps"].as_array().unwrap() {
        match step.as_str().unwrap() {
            // `chatFailClosed`: a pair room off the proven line holds.
            "closed" => {
                if l.pair && !l.proven {
                    return (json!(false), log, frames);
                }
            }
            "block" => {
                log.push(json!(["blockAsk", true]));
                if l.blocked {
                    return (json!(false), log, frames);
                }
            }
            s @ ("nest" | "line") => {
                if !l.ready {
                    if s == "nest" {
                        log.push(json!(["nest", true, tag, body]));
                        return (json!("nest"), log, frames);
                    }
                    return (json!(false), log, frames);
                }
            }
            other => panic!("step {other}"),
        }
    }
    log.push(json!(["seal", tag, body]));
    if l.seal_throws {
        return (json!(false), log, frames);
    }
    frames.push(format!("S:{body}"));
    (json!(true), log, frames)
}

#[test]
fn every_send_way_as_the_web_sent_it() {
    let doc = vectors();
    let m = model();
    let steps = doc["steps"].as_array().unwrap();
    let (mut kinds, mut plain) = (0, 0);
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let way = s["way"].as_str().unwrap();
        match s["fn"].as_str().unwrap() {
            "kinds" => {
                let own = ask(&m, "kinds", way);
                let own: Vec<&str> = own.as_array().unwrap_or_else(|| panic!("{name}: no rows")).iter().map(|k| k.as_str().unwrap()).collect();
                let takes: Vec<&str> = KINDS.iter().copied().filter(|k| own.contains(k)).collect();
                assert_eq!(json!(takes), parse(&s["takes"]), "{name}");
                assert_eq!(own.len(), takes.len(), "{name}: a row outside the writer's list");
                kinds += 1;
            }
            "plain" => {
                let want_log = parse(&s["log"]);
                // The packet's body as the web built it (a group packet carries its proof).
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
                let (said, log, frames) = replay(&m, way, &line(s["line"].as_str().unwrap()), &body);
                assert_eq!(said, parse(&s["said"]), "{name}: the answer");
                assert_eq!(json!(log), want_log, "{name}: the log");
                assert_eq!(json!(frames), parse(&s["frames"]), "{name}: the wire");
                plain += 1;
            }
            other => panic!("{name}: no fn {other}"),
        }
    }
    assert_eq!(kinds, 47, "the ways with a ticket");
    assert!(plain >= 500, "only {plain} plain steps");
    // Every way of the table was asked.
    let ways = m.query(Card::App, json!({ "sendtable": { "q": "ways" } })).unwrap();
    assert_eq!(ways.as_array().unwrap().len(), kinds);
}
