//! The live line's group fan-outs against the web app's vectors
//! (group-flow.json, 5984r; writer `scripts/native-shared/vectors/group-flow.ts`,
//! written from `p2p-manager.ts` before these ways ran on the core, the methods
//! on the real manager with the lines, the Nest hand-offs, the block and
//! refusal lookups, the sealing, the resume point and the stream played and
//! the timers caught). Every member of every step replays through card App's
//! part `sendtable` as the adapter asks it: the ticket, the checks in the
//! row's order (the refusal, the block, the Nest — one packet or frames —
//! without a line, the fail-closed hold), the seal, the frame, the file's
//! stream, the receipt timer and how long it runs, and the result list.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/group-flow.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, v: Value) -> Value {
    m.query(Card::App, json!({ "sendtable": v })).unwrap()
}

fn parse(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

/// The member's device and pair room, as the writer named them.
fn member(i: usize) -> (String, String) {
    let letter = char::from(b'a' + i as u8);
    let mut peer = format!("c{i}");
    while peer.len() < 24 {
        peer.push(letter);
    }
    let mut both = [ME.to_string(), peer.clone()];
    both.sort();
    (peer, both.join(":"))
}

/// The line a member met, as the writer played it.
#[derive(Default)]
struct Line {
    ready: bool,
    proven: bool,
    group_ack: bool,
    blocked: bool,
    file_refused: bool,
    seal_throws: bool,
    resume_refused: bool,
    stream_throws: bool,
    refused: bool,
}

fn line(name: &str) -> Line {
    let proven = Line { ready: true, proven: true, group_ack: true, ..Line::default() };
    match name {
        "no line" | "a line not open" | "an open line without keys" => Line::default(),
        "the unproven ECDH line" => Line { ready: true, group_ack: true, ..Line::default() },
        "the proven line" => proven,
        "the proven line, a member without group receipts" => Line { group_ack: false, ..proven },
        "the proven line, the member blocked" => Line { blocked: true, ..proven },
        "the proven line, the file refused for good" => Line { file_refused: true, ..proven },
        "the proven line, sealing fails" => Line { seal_throws: true, ..proven },
        "the proven line, the resume point refused" => Line { resume_refused: true, ..proven },
        "the proven line, the line breaks while streaming" => Line { stream_throws: true, ..proven },
        "no line, the member blocked" => Line { blocked: true, ..Line::default() },
        "no line, the file refused for good" => Line { file_refused: true, ..Line::default() },
        "a refused ticket" => Line { refused: true, ..proven },
        other => panic!("no line {other}"),
    }
}

#[derive(Default)]
struct Out {
    log: Vec<Value>,
    frames: Vec<String>,
    timers: Vec<Value>,
    armed: Vec<String>,
}

/// What the web played for this member (the Nest's frames, the resume point, the stream) — the core decides whether it happens.
fn played(want: &[Value], i: usize, kind: &str) -> Value {
    want.iter().find(|e| e[0] == json!(i) && e[1] == kind).cloned().unwrap_or_else(|| panic!("member {i}: the writer played no {kind}"))
}

/// The adapter's ticket and `sendPlain` for one member; the member's answer.
#[allow(clippy::too_many_arguments)]
fn replay(m: &AppModel, way: &str, i: usize, l: &Line, body: &str, msg_id: Option<&str>, want: &[Value], out: &mut Out) -> Value {
    let (_, room) = member(i);
    assert!(!ask(m, json!({ "q": "kinds", "way": way })).is_null(), "{way} takes a ticket");
    out.log.push(json!([i, "ticket", way]));
    if l.refused {
        return json!(false);
    }
    let row = ask(m, json!({ "q": "row", "way": way }));
    let tag = row["tag"].as_str().unwrap();
    for step in row["steps"].as_array().unwrap() {
        match step.as_str().unwrap() {
            "closed" => {
                if !l.proven {
                    return json!(false);
                }
            }
            "block" => {
                out.log.push(json!([i, "blockAsk"]));
                if l.blocked {
                    return json!(false);
                }
            }
            "refused" => {
                out.log.push(json!([i, "refusedAsk", msg_id.unwrap()]));
                if l.file_refused {
                    return json!(false);
                }
            }
            "nest" => {
                if !l.ready {
                    out.log.push(json!([i, "nest", tag, body]));
                    return json!("nest");
                }
            }
            "nestFrames" => {
                if !l.ready {
                    let e = played(want, i, "nestFrames");
                    assert_eq!(parse(&e[2]), json!({ "msgIds": [msg_id.unwrap()], "packetIds": [] }), "member {i}: the receipt the Nest clears");
                    for f in parse(&e[3]).as_array().unwrap() {
                        assert_eq!(f["tag"], tag, "member {i}: a Nest frame's tag");
                    }
                    assert_eq!(parse(&e[4])["first"]["tag"], tag, "member {i}: the body's tag");
                    out.log.push(e);
                    return json!("nestFrames");
                }
            }
            other => panic!("step {other}"),
        }
    }
    out.log.push(json!([i, "seal", tag, body]));
    if l.seal_throws {
        return json!(false);
    }
    out.frames.push(format!("{i}:S:{body}"));
    if way == "sendGroupFile" {
        out.log.push(played(want, i, "resume"));
        if l.resume_refused {
            return json!(false);
        }
        let s = played(want, i, "stream");
        assert_eq!(s[4], tag, "member {i}: the stream's tag");
        out.log.push(s);
        if l.stream_throws {
            return json!(false);
        }
    }
    if matches!(row["after"].as_str(), Some("groupAck" | "groupFileAck")) {
        let ms = ask(m, json!({ "q": "arm", "way": way, "id": msg_id.is_some(), "room": room, "groupAck": l.group_ack }));
        if let (Some(ms), Some(id)) = (ms.as_u64(), msg_id) {
            out.timers.push(json!(ms));
            out.armed.push(format!("{room}|{id}"));
        }
    }
    json!(true)
}

#[test]
fn every_group_fan_out_as_the_web_sent_it() {
    let doc = vectors();
    let m = model();
    let steps = doc["steps"].as_array().unwrap();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let way = s["way"].as_str().unwrap();
        let call = s["call"].as_str().unwrap();
        let want_log = parse(&s["log"]);
        let want = want_log.as_array().unwrap();
        let msg_id = match call {
            "a group text" | "a group text with its send time and members" => Some("gm1"),
            "a group reply" => Some("gm2"),
            "a group file as text" => Some("gf1"),
            "a group file as a blob with its send time" => Some("gf2"),
            "a group event" => None,
            other => panic!("no call {other}"),
        };
        let mut out = Out::default();
        let mut said = Vec::new();
        for (i, l) in parse(&s["members"]).as_array().unwrap().iter().enumerate() {
            let body = want
                .iter()
                .find_map(|e| match e[1].as_str() {
                    Some("nest") | Some("seal") => e[3].as_str().map(str::to_string),
                    _ => None,
                })
                .unwrap_or_default();
            let delivered = replay(&m, way, i, &line(l.as_str().unwrap()), &body, msg_id, want, &mut out);
            said.push(json!({ "deviceId": member(i).0, "delivered": delivered }));
        }
        assert_eq!(json!(said), parse(&s["said"]), "{name}: the result list");
        assert_eq!(json!(out.log), want_log, "{name}: the log");
        assert_eq!(json!(out.frames), parse(&s["frames"]), "{name}: the wire");
        assert_eq!(json!(out.timers), parse(&s["timers"]), "{name}: the receipt timer");
        assert_eq!(json!(out.armed), parse(&s["armed"]), "{name}: the timer kept");
    }
    assert!(steps.len() >= 90, "only {} steps", steps.len());
}
