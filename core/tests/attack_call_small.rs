//! Attacks on the small call rules (4932b, `core/src/cards/app/call_small.rs`).
//! A peer's hangup that only resembles a decline (case, a space, another
//! reason, a non-text) never shows „declined" (forged); a decline copy that
//! already carries a nonce never starts a second echo, so copies cannot breed
//! (replayed); an offer always ends the echo, so a late copy never ends the
//! next call; a request to call back is closed only by a call line of the
//! right direction — a text or a forged line without `type: 'call'` keeps it
//! open, and a call line of the wrong direction never closes it; a long
//! history reads in bounded time; malformed questions are refused, never a
//! panic.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn try_ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "callsmall": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    try_ask(m, q, a).unwrap()
}

#[test]
fn a_forged_decline_is_no_decline() {
    let m = core();
    assert_eq!(ask(&m, "decline", json!({ "signal": { "action": "hangup", "reason": "rejected" } })), json!(true));
    for (action, reason) in [
        (json!("hangup"), json!("Rejected")),
        (json!("hangup "), json!("rejected")),
        (json!("HANGUP"), json!("rejected")),
        (json!("hangup"), json!("rejected ")),
        (json!("hangup"), json!(["rejected"])),
        (json!(["hangup"]), json!("rejected")),
        (json!("hangup"), json!(true)),
        (json!("offer"), json!("rejected")),
        (json!(null), json!("rejected")),
    ] {
        let s = json!({ "action": action, "reason": reason });
        assert_eq!(ask(&m, "decline", json!({ "signal": s })), json!(false), "{s}");
        assert_eq!(ask(&m, "declineOfRinging", json!({ "signal": s, "state": "ringing" })), json!(false), "{s}");
    }
    let d = json!({ "action": "hangup", "reason": "rejected" });
    for state in [json!("active"), json!("incoming"), json!("Ringing"), json!(null), json!(["ringing"])] {
        assert_eq!(ask(&m, "declineOfRinging", json!({ "signal": d, "state": state })), json!(false), "{state}: only while ringing");
    }
    assert_eq!(ask(&m, "declineOfRinging", json!({ "signal": d })), json!(false), "no state, no ringing");
}

#[test]
fn copies_never_breed_and_a_new_call_ends_them() {
    let m = core();
    let echo = |s: Value| ask(&m, "sendEcho", json!({ "signal": s }));
    assert_eq!(echo(json!({ "action": "hangup", "reason": "rejected" })), json!("start"));
    for nonce in [json!("n1"), json!(7), json!(true), json!({}), json!([])] {
        assert_eq!(echo(json!({ "action": "hangup", "reason": "rejected", "nonce": nonce })), json!("none"), "{nonce}: a copy starts none");
    }
    for nonce in [json!(""), json!(0), json!(false), json!(null)] {
        assert_eq!(echo(json!({ "action": "hangup", "reason": "rejected", "nonce": nonce })), json!("start"), "{nonce}: no nonce yet");
    }
    for s in [json!({ "action": "offer" }), json!({ "action": "offer", "nonce": "x" }), json!({ "action": "offer", "reason": "rejected" })] {
        assert_eq!(echo(s.clone()), json!("stop"), "{s}");
    }
    for a in ["answer", "ice", "reoffer", "hangup", "Offer"] {
        assert_eq!(echo(json!({ "action": a })), json!("none"), "{a}");
    }
    let ms = ask(&m, "echoMs", json!({}));
    let ms: Vec<u64> = serde_json::from_value(ms).unwrap();
    assert!(ms.len() >= 3 && ms.windows(2).all(|w| w[0] < w[1]), "{ms:?}");
    assert!(ms[0] <= 2_000 && *ms.last().unwrap() <= 30_000, "inside the caller's ring window: {ms:?}");
}

fn req(sender: &str, id: &str) -> Value {
    json!({ "id": id, "sender": sender, "callbackRequest": true })
}

fn call(dir: &str, id: &str) -> Value {
    json!({ "id": id, "type": "call", "sender": "me", "callDirection": dir })
}

#[test]
fn only_the_right_call_line_closes_a_request() {
    let m = core();
    let open = |rows: Value| ask(&m, "callbacks", json!({ "rows": rows }));
    assert_eq!(open(json!([req("me", "a"), req("them", "b")])), json!({ "mine": 0, "theirs": 1 }));
    // A forged line without the call type, a text or a wrong direction keeps both open.
    for (closer, why) in [
        (json!({ "id": "x", "callDirection": "incoming", "sender": "them" }), "no call type"),
        (json!({ "id": "x", "type": "Call", "callDirection": "incoming" }), "the type's case"),
        (json!({ "id": "x", "type": "call", "callDirection": "Incoming" }), "the direction's case"),
        (json!({ "id": "x", "type": "call", "callDirection": ["missed"] }), "a list"),
        (json!({ "id": "x", "type": "call" }), "no direction"),
        (json!({ "id": "x", "text": "ich rufe gleich an" }), "a text"),
    ] {
        assert_eq!(open(json!([req("me", "a"), req("them", "b"), closer])), json!({ "mine": 0, "theirs": 1 }), "{why}");
    }
    assert_eq!(open(json!([req("me", "a"), call("outgoing", "c")])), json!({ "mine": 0, "theirs": null }), "my own call does not close my request");
    assert_eq!(open(json!([req("them", "b"), call("incoming", "c"), call("missed", "d")])), json!({ "mine": null, "theirs": 0 }), "their call does not close theirs");
    // A request flag of another sender is nobody's.
    assert_eq!(open(json!([req("system", "a"), req("Me", "b"), req("", "c")])), json!({ "mine": null, "theirs": null }));
    // isOpen names only the two open ones.
    let rows = json!([req("me", "a"), req("me", "b"), req("them", "c"), call("missed", "d")]);
    assert_eq!(ask(&m, "isOpen", json!({ "rows": rows, "id": "b" })), json!(false), "closed by the missed call");
    assert_eq!(ask(&m, "isOpen", json!({ "rows": rows, "id": "c" })), json!(true));
    assert_eq!(ask(&m, "isOpen", json!({ "rows": rows, "id": "a" })), json!(false), "an older one is not the open one");
}

#[test]
fn a_long_history_reads_in_bounded_time() {
    let m = core();
    let mut rows: Vec<Value> = vec![req("me", "first"), req("them", "second")];
    rows.extend((0..50_000).map(|i| json!({ "id": format!("t{i}"), "sender": "them", "text": "x" })));
    let rows = Value::Array(rows);
    let t = Instant::now();
    assert_eq!(ask(&m, "callbacks", json!({ "rows": rows })), json!({ "mine": 0, "theirs": 1 }));
    assert_eq!(ask(&m, "unanswered", json!({ "rows": rows })), json!(null));
    assert!(t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());
}

#[test]
fn the_unanswered_call_is_only_the_latest_call() {
    let m = core();
    let un = |rows: Value| ask(&m, "unanswered", json!({ "rows": rows }));
    assert_eq!(un(json!([call("outgoing", "a"), { "id": "t", "text": "x" }])), json!(0));
    assert_eq!(un(json!([call("outgoing", "a"), call("incoming", "b")])), json!(null), "a later incoming call");
    assert_eq!(un(json!([{ "id": "a", "type": "call", "callDirection": "outgoing", "callDurationSeconds": 0 }])), json!(null), "answered for 0 s is answered");
    assert_eq!(un(json!([{ "id": "a", "type": "call", "callDirection": "outgoing", "callDurationSeconds": null }])), json!(0));
    assert_eq!(un(json!([{ "id": "a", "callDirection": "outgoing" }])), json!(null), "no call type, no call");
}

#[test]
fn malformed_questions_are_refused() {
    let m = core();
    for (q, a) in [
        ("decline", json!({})),
        ("decline", json!({ "signal": "hangup" })),
        ("decline", json!({ "signal": null })),
        ("sendEcho", json!({ "signal": [] })),
        ("callbacks", json!({})),
        ("callbacks", json!({ "rows": {} })),
        ("unanswered", json!({ "rows": "x" })),
        ("isOpen", json!({ "rows": null })),
        ("nope", json!({})),
    ] {
        assert!(try_ask(&m, q, a.clone()).is_err(), "{q} {a}");
    }
    assert!(m.query(Card::App, json!({ "callsmall": { "q": "decline", "a": "[]" } })).is_err(), "arguments no object");
    assert!(m.query(Card::App, json!({ "callsmall": { "q": "decline", "a": "{" } })).is_err(), "arguments no JSON");
    assert!(m.query(Card::App, json!({ "callsmall": { "q": "echoMs", "a": "{}", "x": 1 } })).is_err(), "an unknown member");
    assert!(m.query(Card::App, json!({ "callsmall": { "q": "echoMs" } })).is_err(), "no arguments");
}
