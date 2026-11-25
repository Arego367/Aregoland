//! The house chat's file transfer (5201g, card 6) against the web app's
//! vectors (house-chat-transfer.json; writer
//! `scripts/native-shared/vectors/house-chat-transfer.ts`, written before
//! `SpaceFileTransport` asked these rules of the core). Each step's frames and
//! callbacks must follow from the core's answer to the rule the step turns on.

mod people_rig;

use aregoland_core::viewmodel::{AppModel, Card};
use people_rig::*;
use serde_json::{json, Map, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-chat-transfer.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, op: &str, args: Value) -> Value {
    let mut q = Map::new();
    q.insert("q".into(), json!(op));
    q.insert("clock".into(), json!("0"));
    q.insert("answers".into(), json!({}));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), json!(v.to_string()));
    }
    match m.query(Card::House, json!({ "roles": q })).unwrap_or_else(|e| panic!("{op}: {e}")) {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        other => other,
    }
}

fn log<'a>(v: &'a Value, name: &str) -> &'a Vec<Value> {
    v["steps"].as_array().unwrap().iter().find(|s| s["name"] == name).unwrap_or_else(|| panic!("no step {name}"))["log"].as_array().unwrap()
}

fn kinds(l: &[Value]) -> Vec<String> {
    l.iter().map(|x| x[0].as_str().unwrap().to_string()).collect()
}

#[test]
fn one_transfer_at_a_time_and_the_progress() {
    let v = doc();
    let r = rig();
    let place = |busy: bool, known: bool| ask(&r.m, "transferPlace", json!({ "busy": busy, "known": known }));
    assert_eq!(place(false, false), json!("start"));
    assert_eq!(kinds(log(&v, "request a file")), ["progress", "want"]);
    assert_eq!(place(true, false), json!("queue"));
    assert!(log(&v, "request a second while one runs: it waits").is_empty());
    assert_eq!(place(true, true), json!("skip"));
    assert!(log(&v, "the same second again: still one").is_empty());
    // The second starts once the first completed: its forced report at 0.
    let started = log(&v, "the rest from the good peer: complete, the second starts");
    assert_eq!(started[2], json!(["complete", "f-a"]));
    assert_eq!(&started[3..], [json!(["progress", "f-b", 0, 3]), json!(["want", "f-b", 0])]);
    let rep = |received: i64, last: i64, force: bool| ask(&r.m, "transferReport", json!({ "received": received, "total": 3, "lastPct": last, "force": force }));
    assert_eq!(rep(0, -1, true), json!({ "report": true, "done": 0, "pct": 0 }));
    assert_eq!(rep(1, 0, false), json!({ "report": true, "done": 1, "pct": 33 }));
    assert_eq!(log(&v, "the good peer's first chunk: pinned"), &vec![json!(["progress", "f-a", 1, 3])]);
    assert_eq!(rep(3, 66, false)["pct"], json!(100));
    assert_eq!(rep(1, 33, false)["report"], json!(false), "the same percent is not reported again");
    let p = ask(&r.m, "transferPolicy", json!({}));
    assert_eq!(p, json!({ "idleRetryMs": 8000, "maxRetries": 3, "serveCooldownMs": 2000, "sendHigh": 4194304, "sendLow": 1048576 }));
}

#[test]
fn who_may_deliver() {
    let v = doc();
    let r = rig();
    let gate = |excluded: bool, pinned: Value, sender: &Value, outsider: bool| {
        ask(&r.m, "transferChunkGate", json!({ "excluded": excluded, "pinned": pinned, "sender": sender, "outsider": outsider }))
    };
    let (good, bad, other, out, junk) = (&v["good"], &v["bad"], &v["other"], &v["outsider"], &v["junk"]);
    // Garbage passes the gate but never opens: nobody is pinned by it.
    assert_eq!(gate(false, Value::Null, junk, false), json!(true));
    assert!(log(&v, "a chunk that does not open: nobody pinned").is_empty());
    let body = |len: i64| ask(&r.m, "transferChunkBody", json!({ "length": len, "max": 14000 }));
    assert_eq!(body(14004), json!(false));
    assert_eq!(body(14000), json!(true));
    assert!(log(&v, "a body larger than a chunk: dropped, nobody pinned").is_empty());
    assert_eq!(gate(false, Value::Null, out, true), json!(false));
    assert!(log(&v, "an outsider's chunk").is_empty());
    // The good peer's chunk opens: it is pinned and counted.
    let pin = ask(&r.m, "transferPin", json!({ "pinned": null, "sender": good }));
    assert_eq!(pin, json!({ "take": true, "pin": good }));
    assert_eq!(gate(false, good.clone(), other, false), json!(false));
    assert!(log(&v, "another peer's chunk: not heard").is_empty());
    assert_eq!(ask(&r.m, "transferPin", json!({ "pinned": good, "sender": other })), json!({ "take": false, "pin": good }));
    // A wrong fingerprint: started again without the bad peer, which is not heard again.
    assert_eq!(ask(&r.m, "transferFingerprint", json!({ "failures": 1, "max": 3, "disposed": false })), json!("restart"));
    let again = log(&v, "the bad peer delivers other bytes: asked again without it");
    assert_eq!(&again[3..], [json!(["progress", "f-b", 0, 3]), json!(["want", "f-b", 0])]);
    assert_eq!(gate(true, Value::Null, bad, false), json!(false));
    assert!(log(&v, "the bad peer again: not heard").is_empty());
    assert_eq!(kinds(log(&v, "the good peer completes it")).last().unwrap(), "complete");
    assert_eq!(ask(&r.m, "transferFingerprint", json!({ "failures": 4, "max": 3, "disposed": false })), json!("fail"));
    assert_eq!(ask(&r.m, "transferFingerprint", json!({ "failures": 1, "max": 3, "disposed": true })), json!("fail"));
}

#[test]
fn the_idle_retry_and_a_broken_transfer() {
    let v = doc();
    let r = rig();
    // maxRetries 2: the first ask, two more, then given up — the clock moved past the idle time each time.
    let mut tries = 0.0;
    let mut want = vec!["progress".to_string(), "want".into()];
    loop {
        let got = ask(&r.m, "transferIdle", json!({ "sinceChunk": 1000, "idleMs": 15, "tries": tries, "max": 2 }));
        tries = got["tries"].as_f64().unwrap();
        match got["action"].as_str().unwrap() {
            "ask" => want.push("want".into()),
            "fail" => {
                want.push("failed".into());
                break;
            }
            a => panic!("{a}"),
        }
    }
    assert_eq!(kinds(log(&v, "nobody answers: asked again twice, then given up")), want);
    assert_eq!(ask(&r.m, "transferIdle", json!({ "sinceChunk": 14, "idleMs": 15, "tries": 0, "max": 2 })), json!({ "action": "rearm", "tries": 0 }));
    // A broken append (outside the file, wrong length): started again while tries are left.
    for (name, tries, want) in [("a chunk outside the file: started again", 1, "restart"), ("a chunk of the wrong length: started again", 2, "restart"), ("once more: given up", 3, "fail")] {
        assert_eq!(ask(&r.m, "transferGap", json!({ "tries": tries, "max": 2 })), json!(want), "{name}");
        let k = kinds(log(&v, name));
        assert_eq!(k, if want == "fail" { vec!["failed".to_string()] } else { vec!["progress".into(), "want".into()] }, "{name}");
    }
    let crossed = |b: i64, a: i64| ask(&r.m, "transferPartCrossed", json!({ "before": b, "after": a, "part": v["partChunks"] }));
    assert_eq!((crossed(399, 400), crossed(400, 401), crossed(398, 399)), (json!(true), json!(false), json!(false)));
}

#[test]
fn who_is_served_and_in_turns() {
    let v = doc();
    let r = rig();
    let me = &v["me"];
    let gate = |requester: &Value, outsider: bool| ask(&r.m, "transferWantGate", json!({ "requester": requester, "me": me, "outsider": outsider }));
    assert_eq!(gate(me, false), json!(false));
    assert!(log(&v, "my own want").is_empty());
    assert_eq!(gate(&v["outsider"], true), json!(false));
    assert!(log(&v, "an outsider's want").is_empty());
    let hash = "a".repeat(64);
    let serve = |msg: Value, h: &str| ask(&r.m, "transferServe", json!({ "msg": msg, "fileHash": h }));
    assert_eq!(serve(json!({ "fileHash": hash, "mediaId": "cm-1" }), &"f".repeat(64)), json!(false));
    assert!(log(&v, "a want with another fingerprint").is_empty());
    assert_eq!(serve(json!({ "fileHash": hash }), &hash), json!(false));
    assert!(log(&v, "a want for a file not kept here").is_empty());
    assert_eq!(serve(json!({ "fileHash": hash, "mediaId": "cm-1" }), &hash), json!(true));
    assert_eq!(serve(Value::Null, &hash), json!(false));
    assert!(log(&v, "a want past the end").is_empty());
    // Served whole when nobody waits.
    let ends = |idx: i64, from: i64, waiting: bool| ask(&r.m, "transferTurnEnds", json!({ "idx": idx, "from": from, "slice": v["partChunks"], "waiting": waiting }));
    assert_eq!(gate(&v["other"], false), json!(true));
    assert_eq!(ends(2, 0, false), json!(false));
    assert_eq!(log(&v, "a member's want: served"), &vec![json!(["run", "f-own", v["other"], 0, 2])]);
    // The cooldown: 50 ms in the writer.
    let cool = |last: i64, now: i64| ask(&r.m, "transferCooldown", json!({ "last": last, "now": now, "cooldown": 50, "size": 1, "known": true }))["serve"].clone();
    assert_eq!((cool(0, 0), cool(0, 49), cool(0, 50)), (json!(false), json!(false), json!(true)));
    assert!(log(&v, "the same want at once: cooldown").is_empty() && log(&v, "49 ms later: still cooldown").is_empty());
    assert_eq!(log(&v, "50 ms later: served again from a later chunk"), &vec![json!(["run", "f-own", v["other"], 2, 2])]);
    // In turns: a part, then the waiting ones in order, then the rest as our continuation at the end.
    assert_eq!(ends(400, 0, true), json!(true));
    assert_eq!(ends(399, 0, true), json!(false));
    let place = |queue: Value, requester: &Value, cont: bool| ask(&r.m, "transferWantPlace", json!({ "queue": queue, "requester": requester, "msgId": "f-own", "continuation": cont }));
    assert_eq!(place(json!([]), &v["other"], false), json!({ "replace": null, "push": true, "dropOldest": false }));
    let turns = log(&v, "a big file while others wait: served in turns");
    assert_eq!(turns, &vec![
        json!(["run", "f-big", v["good"], 0, 399]),
        json!(["run", "f-own", v["other"], 1, 2]),
        json!(["run", "f-own", v["bad"], 0, 2]),
        json!(["run", "f-big", v["good"], 400, 401]),
    ]);
    // The bad peer's second ask of the same file came inside its cooldown: one turn for it.
    assert_eq!(ask(&r.m, "transferCooldown", json!({ "last": 7, "now": 7, "cooldown": 50, "size": 3, "known": true }))["serve"], json!(false));
}
