//! The live line's call gate against the web app's vectors (call-gate.json,
//! 4931g; writer `scripts/native-shared/vectors/call-gate.ts`, written from
//! `p2p-manager.ts` before its call gate ran on the core, the methods on the
//! real manager with the calls rule, clock and timers played). Every step
//! replays through card App's part `callgate` as the adapter asks it, with
//! the maps the adapter keeps played here: what each incoming signal became
//! (delivered, twin, dropped, unproven — the nonces kept), which frames were
//! kept and which lost copies were said, each outgoing signal's result and
//! the reason it did not take the relay, and the send-held notes.

use std::collections::{BTreeSet, VecDeque};
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const ROOM: &str = "a1a1a1a1a1a1a1a1a1a1a1a1:c1c1c1c1c1c1c1c1c1c1c1c1";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/call-gate.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "callgate": { "q": q, "a": a.to_string() } })).unwrap()
}

fn parse(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

/// The adapter's `dispatchCallSignal` over one room's nonce list.
fn dispatch(m: &AppModel, room: &str, signal: &Value, session: bool, drop: &Value, seen: &mut Vec<String>, log: &mut Vec<Value>) {
    let mut f = serde_json::Map::new();
    loop {
        let a = json!({ "room": room, "me": ME, "action": signal["action"], "session": session, "nonce": signal.get("nonce").cloned().unwrap_or(Value::Null), "restart": signal.get("restart").is_some_and(|r| r == true), "f": f });
        let plan = ask(m, "inbound", a);
        if let Some(v) = plan["v"].as_str() {
            if v == "deliver" {
                if plan["add"] == true {
                    seen.push(signal["nonce"].as_str().unwrap().to_string());
                    if plan["evict"] == true {
                        seen.remove(0);
                    }
                }
                if plan["stopEcho"] == true {
                    log.push(json!(["echoStop", room == ROOM]));
                }
                log.push(json!(["delivered", room == ROOM, signal["action"], signal.get("nonce").cloned().unwrap_or(Value::Null)]));
            }
            return;
        }
        for n in plan["need"].as_array().unwrap() {
            match n.as_str().unwrap() {
                "dropFrom" => {
                    if drop == "throw" {
                        f.insert("threw".into(), json!(true));
                    } else {
                        f.insert("dropFrom".into(), json!(drop == true));
                    }
                }
                "seen" => {
                    f.insert("seen".into(), json!(seen.iter().any(|s| Some(s.as_str()) == signal["nonce"].as_str())));
                }
                "size" => {
                    f.insert("size".into(), json!(seen.len()));
                }
                other => panic!("need {other}"),
            }
        }
    }
}

#[test]
fn every_call_signal_as_the_web_handled_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let steps = doc["steps"].as_array().unwrap();
    let mut kinds = BTreeSet::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        kinds.insert(f.to_string());
        match f {
            "inbound" => {
                let (mut seen, mut log) = (Vec::new(), Vec::new());
                for item in parse(&s["script"]).as_array().unwrap() {
                    dispatch(&m, ROOM, &item[0], item[1] == true, item.get(2).unwrap_or(&Value::Null), &mut seen, &mut log);
                }
                assert_eq!(Value::Array(log), parse(&s["log"]), "{name}");
                let n = seen.len();
                let want = json!([n, seen.iter().take(3).collect::<Vec<_>>(), seen.iter().skip(n.saturating_sub(3)).collect::<Vec<_>>()]);
                assert_eq!(want, parse(&s["seen"]), "{name}: the nonces kept");
            }
            "inboundRoom" => {
                let (mut seen, mut log) = (Vec::new(), Vec::new());
                dispatch(&m, s["room"].as_str().unwrap(), &json!({ "action": "offer", "nonce": "n1" }), true, &json!(true), &mut seen, &mut log);
                assert_eq!(Value::Array(log), parse(&s["log"]), "{name}");
            }
            "frames" => {
                let mut opened: VecDeque<String> = VecDeque::new();
                let mut any_opened = false;
                let mut unopened = 0u32;
                let mut trail: Vec<String> = Vec::new();
                let mut pending: Vec<(String, String)> = Vec::new();
                let long = format!("{}{}", "A".repeat(30), "B".repeat(48));
                let op = |raw: Value, opened: &mut VecDeque<String>, any: &mut bool| {
                    let k = ask(&m, "opened", json!({ "raw": raw, "count": opened.len() }));
                    if k.is_null() {
                        return;
                    }
                    *any = true;
                    opened.push_back(parse(&k["tail"]).as_str().unwrap().to_string());
                    if k["shift"] == true {
                        opened.pop_front();
                    }
                };
                let un = |raw: &str, err: Value| -> (String, String) {
                    let u = ask(&m, "unopened", json!({ "raw": raw, "isError": err["isError"], "name": err["name"], "message": err["message"], "text": err["text"] }));
                    assert_eq!(u["waitMs"], json!(3000));
                    (parse(&u["tail"]).as_str().unwrap().to_string(), parse(&u["why"]).as_str().unwrap().to_string())
                };
                let e = |name: &str, msg: &str| json!({ "isError": true, "name": name, "message": msg, "text": null });
                let t = |text: &str| json!({ "isError": false, "name": null, "message": null, "text": text });
                match name {
                    "a frame opened" => op(json!(long), &mut opened, &mut any_opened),
                    "a short frame" => op(json!("kurz"), &mut opened, &mut any_opened),
                    "no text" => {
                        op(json!(5), &mut opened, &mut any_opened);
                        op(Value::Null, &mut opened, &mut any_opened);
                    }
                    "65 frames" => {
                        for i in 0..65 {
                            op(json!(format!("f{i}-{}", "z".repeat(50))), &mut opened, &mut any_opened);
                        }
                    }
                    "a copy whose twin opened" => {
                        pending.push(un(&long, e("Error", "bad mac")));
                        op(json!(long), &mut opened, &mut any_opened);
                    }
                    "a copy that never opened" => pending.push(un(&long, e("Error", "bad mac"))),
                    "a named error" => pending.push(un(&long, e("TypeError", "x"))),
                    "a long message" => pending.push(un(&long, e("Error", &"m".repeat(100)))),
                    "no error object" => pending.push(un(&long, t("kaputt"))),
                    "an object thrown" => pending.push(un(&long, t("[object Object]"))),
                    "25 copies lost" => {
                        for i in 0..25 {
                            pending.push(un(&format!("{i}-{long}"), e("Error", "lost")));
                        }
                    }
                    other => panic!("{other}"),
                }
                let waits = pending.len();
                for (tail, why) in pending {
                    if opened.contains(&tail) {
                        continue;
                    }
                    unopened += 1;
                    if ask(&m, "unopenedLog", json!({ "n": unopened })) == true {
                        trail.push(format!("Anruf-Signal nicht entsiegelt (Notweg): {why} von=c1c1c1c1c1c1… ×{unopened}"));
                    }
                }
                assert_eq!(parse(&s["waits"]).as_array().unwrap().len(), waits, "{name}");
                assert_eq!(parse(&s["opened"]), if any_opened { json!(opened) } else { Value::Null }, "{name}");
                assert_eq!(parse(&s["unopened"]), if unopened == 0 { Value::Null } else { json!(unopened) }, "{name}");
                assert_eq!(parse(&s["trail"]), json!(trail), "{name}");
            }
            "send" => {
                let conn = parse(&s["conn"]);
                let ways = parse(&s["ways"]);
                let trail = parse(&s["trail"]);
                let ret = parse(&s["ret"]);
                if conn.is_null() {
                    assert_eq!(ret, json!(false));
                    continue;
                }
                let session = conn["session"] == true;
                let way = ask(&m, "sendWay", json!({ "session": session, "key": conn["key"] }));
                if way != "signal" {
                    assert_eq!(ret, json!(false), "{name}");
                    let why = if way == "ecdh" { "ungeprüfte Leitung" } else { "keine Sitzung" };
                    assert!(trail[0].as_str().unwrap().contains(why), "{name}");
                    continue;
                }
                if ways["sealThrows"] == true {
                    assert_eq!(ret, json!(false));
                    continue;
                }
                let relayed = ways["joined"] == true && ways["relayOk"] == true;
                let direct = ways["ready"] == true && ways["directThrows"] != true;
                let done = ask(&m, "sendDone", json!({ "relayed": relayed, "direct": direct }));
                assert_eq!(done["ok"], ret, "{name}");
                match done["held"].as_str() {
                    None => assert_eq!(trail, json!([]), "{name}"),
                    Some(h) => assert!(trail[0].as_str().unwrap().contains(h), "{name}: {h}"),
                }
            }
            "held" => {
                let mut notes: Vec<(String, f64)> = Vec::new();
                let mut said = 0;
                let mut clock = 1_800_000_000_000.0_f64;
                let mut marks = Vec::new();
                let held = |action: &str, why: &str, clock: f64, notes: &mut Vec<(String, f64)>, said: &mut i32| {
                    let key = parse(&ask(&m, "heldKey", json!({ "room": ROOM, "action": action, "why": why }))).as_str().unwrap().to_string();
                    let at = notes.iter().position(|(k, _)| *k == key);
                    let h = ask(&m, "held", json!({ "now": clock, "last": at.map(|i| notes[i].1), "size": notes.len(), "known": at.is_some() }));
                    if h["note"] != true {
                        return;
                    }
                    match at {
                        Some(i) => notes[i].1 = clock,
                        None => notes.push((key, clock)),
                    }
                    if h["evict"] == true {
                        notes.remove(0);
                    }
                    *said += 1;
                };
                held("offer", "kein Weg offen", clock, &mut notes, &mut said);
                marks.push(json!(["first", said, notes.len()]));
                held("offer", "kein Weg offen", clock, &mut notes, &mut said);
                marks.push(json!(["again at once", said, notes.len()]));
                clock += 9_999.0;
                held("offer", "kein Weg offen", clock, &mut notes, &mut said);
                marks.push(json!(["9.999 s", said, notes.len()]));
                clock += 1.0;
                held("offer", "kein Weg offen", clock, &mut notes, &mut said);
                marks.push(json!(["10 s", said, notes.len()]));
                held("ice", "kein Weg offen", clock, &mut notes, &mut said);
                marks.push(json!(["another action", said, notes.len()]));
                held("offer", "keine Sitzung", clock, &mut notes, &mut said);
                marks.push(json!(["another reason", said, notes.len()]));
                for i in 0..70 {
                    held(&format!("a{i}"), "x", clock, &mut notes, &mut said);
                }
                marks.push(json!(["70 more", said, notes.len()]));
                held("offer", "keine Sitzung", clock, &mut notes, &mut said);
                marks.push(json!(["the first again", said, notes.len()]));
                held("a0", "x", clock, &mut notes, &mut said);
                marks.push(json!(["the oldest given way", said, notes.len()]));
                assert_eq!(Value::Array(marks), parse(&s["marks"]), "{name}");
                let keys: Vec<&str> = notes.iter().take(3).map(|(k, _)| k.as_str()).collect();
                assert_eq!(json!(keys), parse(&s["keys"]), "{name}");
            }
            other => panic!("{name}: {other}"),
        }
    }
    assert_eq!(kinds.len(), 5, "{kinds:?}");
}
