//! Attacks on the wake-back (4454aw, card 0's part `delivery`): a blocked or
//! already waiting peer, an old entry's timer, a late answer to an earlier
//! try, results that only look like an arrival or a reason to retry, a peer
//! that never answers, a flood of nonces, rooms a wake-up must not name,
//! shapes the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn act(m: &mut AppModel, a: Value) -> Result<Value, ()> {
    match m.act(Card::App, json!({ "delivery": a })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

fn ask(m: &AppModel, q: Value) -> Result<Value, ()> {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

fn request(m: &mut AppModel, peer: &str, blocked: bool, now: i64) -> Value {
    act(m, json!({ "op": "wbRequest", "peer": peer, "room": format!("me:{peer}"), "blocked": blocked, "now": now })).unwrap()
}

fn send(m: &mut AppModel, peer: &str, id: &Value, now: i64) -> Value {
    act(m, json!({ "op": "wbSend", "peer": peer, "id": id, "now": now, "me": true, "reached": false })).unwrap()
}

fn result(m: &mut AppModel, peer: &str, id: &Value, attempt: u64, r: &str, now: i64) -> Value {
    act(m, json!({ "op": "wbResult", "peer": peer, "id": id, "attempt": attempt, "result": r, "now": now })).unwrap()
}

/// A blocked peer is never woken; a waiting one gets no second entry; a woken one is blocked a minute.
#[test]
fn one_entry_per_peer_and_none_for_the_blocked() {
    let mut m = model();
    assert_eq!(request(&mut m, "p", true, 1_000_000)["go"], "none");
    let first = request(&mut m, "p", false, 1_000_000);
    assert_eq!(first["go"], "now");
    assert_eq!(request(&mut m, "p", false, 1_000_001)["go"], "none", "waiting already");
    send(&mut m, "p", &first["id"], 1_000_001);
    assert_eq!(result(&mut m, "p", &first["id"], 1, "200", 1_000_002)["do"], "arrived");
    assert_eq!(request(&mut m, "p", false, 1_059_999)["go"], "none", "inside the minute");
    assert_eq!(request(&mut m, "p", false, 1_060_002)["go"], "now");
}

/// An old entry's timer and a late answer to an earlier try change nothing.
#[test]
fn stale_ids_and_late_answers_are_ignored() {
    let mut m = model();
    let a = request(&mut m, "p", false, 1_000_000);
    assert_eq!(send(&mut m, "p", &json!(a["id"].as_u64().unwrap() + 7), 1_000_000)["do"], "none");
    assert_eq!(send(&mut m, "p", &a["id"], 1_000_000)["attempt"], 1);
    assert_eq!(result(&mut m, "p", &a["id"], 1, "500", 1_000_001)["do"], "retry");
    assert_eq!(send(&mut m, "p", &a["id"], 1_030_000)["attempt"], 2);
    assert_eq!(result(&mut m, "p", &a["id"], 1, "200", 1_030_001)["do"], "none", "the answer to try 1 is late");
    assert_eq!(result(&mut m, "q", &a["id"], 2, "200", 1_030_001)["do"], "none", "another peer's answer");
}

/// Only 2xx arrives; only „gedrosselt", „Netzfehler", 429 and 5xx retry — the rest gives up.
#[test]
fn only_true_answers_count() {
    for (r, wanted) in [("200", "arrived"), (" 204 ", "arrived"), ("2e2", "arrived"), ("299", "arrived"), ("300", "drop"), ("", "drop"), ("404", "drop"), ("403", "drop"), ("pausiert", "drop"), ("Haus-Kontingent", "drop"), ("429", "retry"), ("500", "retry"), ("599", "retry"), ("gedrosselt", "retry"), ("Netzfehler", "retry"), ("netzfehler", "drop")] {
        let mut m = model();
        let a = request(&mut m, "p", false, 1_000_000);
        send(&mut m, "p", &a["id"], 1_000_000);
        assert_eq!(result(&mut m, "p", &a["id"], 1, r, 1_000_001)["do"], wanted, "{r:?}");
    }
}

/// Six tries at most; an unanswered try is noted and the seventh is a give-up „ohne Antwort".
#[test]
fn a_silent_peer_is_given_up() {
    let mut m = model();
    let a = request(&mut m, "p", false, 1_000_000);
    let mut now = 1_000_000;
    for n in 1..=6 {
        let s = send(&mut m, "p", &a["id"], now);
        assert_eq!(s["attempt"], n);
        assert_eq!(s["unanswered"], if n == 1 { Value::Null } else { json!(n - 1) });
        now += 30_000;
    }
    let s = send(&mut m, "p", &a["id"], now);
    assert_eq!((s["do"].clone(), s["why"].clone(), s["attempts"].clone()), (json!("drop"), json!("ohne Antwort"), json!(6)));
    // A retry past the 15 minutes is a give-up too.
    let b = request(&mut m, "q", false, 2_000_000);
    send(&mut m, "q", &b["id"], 2_000_000);
    assert_eq!(result(&mut m, "q", &b["id"], 1, "503", 2_000_000 + 15 * 60_000)["do"], "drop");
}

/// One send at a time: the drain timer never comes sooner than the spacing after the last send.
#[test]
fn sends_keep_their_spacing() {
    let mut m = model();
    let a = request(&mut m, "p", false, 1_000_000);
    send(&mut m, "p", &a["id"], 1_000_000);
    let r = result(&mut m, "p", &a["id"], 1, "500", 1_000_000);
    assert_eq!(r["arm"], json!({ "at": 1_020_500, "ms": 20_500 }));
    let b = request(&mut m, "q", false, 1_000_000);
    send(&mut m, "q", &b["id"], 1_000_000);
    result(&mut m, "q", &b["id"], 1, "500", 1_000_000);
    let due = act(&mut m, json!({ "op": "wbDrain", "now": 1_020_500 })).unwrap();
    assert_eq!(due["peer"], "p");
    send(&mut m, "p", &a["id"], 1_020_500);
    let arm = act(&mut m, json!({ "op": "wbArm", "now": 1_020_500 })).unwrap();
    assert_eq!(arm["arm"]["at"], 1_033_000, "q waits for the spacing, though due since 1_020_500");
}

/// The nonce memory keeps the newest: past 64 the oldest go down to 32.
#[test]
fn a_nonce_flood_forgets_the_oldest() {
    let mut m = model();
    for i in 0..65 {
        act(&mut m, json!({ "op": "wbNonceDone", "nonce": format!("n{i}") })).unwrap();
    }
    assert_eq!(act(&mut m, json!({ "op": "wbNonce", "nonce": "n32" })).unwrap(), json!(false));
    assert_eq!(act(&mut m, json!({ "op": "wbNonce", "nonce": "n33" })).unwrap(), json!(true));
    assert_eq!(act(&mut m, json!({ "op": "wbNonce", "nonce": "n64" })).unwrap(), json!(true));
}

/// A wake-up names only a kept pair room of no blocked peer; only the silent kinds wake nobody back.
#[test]
fn a_wake_up_names_only_a_kept_room() {
    let m = model();
    let rooms = json!([{ "room": "a:b", "blocked": false }, { "room": "a:c", "blocked": true }, { "room": "group-x", "blocked": false }, { "room": "", "blocked": false }, { "room": null, "blocked": false }, { "room": "a:b", "blocked": false }]);
    for (named, room) in [("a:b", "a:b"), ("a:c", ""), ("group-x", ""), ("a:z", "")] {
        let c = ask(&m, json!({ "q": "wakeCandidates", "rooms": rooms, "named": named })).unwrap();
        assert_eq!(c, json!({ "candidates": ["a:b"], "room": room }), "{named}");
    }
    for (kind, back) in [(json!("deliver"), false), (json!("revoke"), false), (json!("sync"), false), (json!("seen"), false), (json!("Deliver"), true), (json!(null), true), (json!("message"), true)] {
        assert_eq!(ask(&m, json!({ "q": "wakeRouting", "kind": kind, "replayed": false })).unwrap()["wakeBack"], json!(back), "{kind}");
    }
}

/// Shapes the face does not know are refused, not guessed.
#[test]
fn the_face_refuses_what_it_does_not_know() {
    let mut m = model();
    for a in [
        json!({ "op": "wbRequest", "peer": "p", "room": "me:p", "blocked": "no", "now": 1 }),
        json!({ "op": "wbRequest", "peer": "p", "room": "me:p", "blocked": false, "now": "1" }),
        json!({ "op": "wbSend", "peer": "p", "id": -1, "now": 1, "me": true, "reached": false }),
        json!({ "op": "wbSend", "peer": "p", "id": 1, "now": 1, "me": true }),
        json!({ "op": "wbResult", "peer": "p", "id": 1, "attempt": 1, "result": 200, "now": 1 }),
        json!({ "op": "wbPace", "spacing": 1 }),
        json!({ "op": "wbReset", "all": true }),
        json!({ "op": "wbNonce" }),
        json!({ "op": "wbForget" }),
    ] {
        assert!(act(&mut m, a.clone()).is_err(), "{a}");
    }
    for q in [json!({ "q": "wakeRouting", "kind": 1, "replayed": false }), json!({ "q": "wakeCandidates", "rooms": [{ "room": "a:b" }] }), json!({ "q": "wakePeerOf", "room": "a:b" })] {
        assert!(ask(&m, q.clone()).is_err(), "{q}");
    }
}
