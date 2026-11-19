//! Attacks on the pairing's retry and drain rules (4458z): a refusal is
//! never retried, a full minute never gets one more post, a touch account is
//! never woken by a timer or by the other side, and a recommendation is never
//! ended by the peer merely being there.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

fn ask(q: Value) -> Value {
    rig().ask("pairing", q).unwrap()
}

fn answer(attempt: u32, status: Value) -> Value {
    ask(json!({ "q": "postAnswer", "attempt": attempt, "status": status, "delivered": null, "error": null, "last": 0 }))
}

#[test]
fn a_refusal_ends_the_post_and_only_three_tries_ever() {
    for s in [400, 403, 404, 429, 408, 499] {
        assert!(answer(0, json!(s)).get("result").is_some(), "{s} must not be retried");
    }
    assert_eq!(answer(0, json!(500))["wait"], json!(500.0));
    assert_eq!(answer(1, Value::Null)["wait"], json!(1500.0));
    assert_eq!(answer(2, json!(503))["result"]["status"], json!(503.0));
    // `delivered` counts only as a boolean.
    let r = ask(json!({ "q": "postAnswer", "attempt": 0, "status": 202, "delivered": "true", "error": null, "last": 0 }));
    assert_eq!(r["result"]["delivered"], Value::Null);
}

#[test]
fn the_background_resend_stops_at_a_refusal_and_at_the_rate() {
    assert_eq!(ask(json!({ "q": "symRetry", "delivered": null, "status": 404 })), json!("remove"));
    assert_eq!(ask(json!({ "q": "symRetry", "delivered": null, "status": 429 })), json!("stop"));
    assert_eq!(ask(json!({ "q": "symRetry", "delivered": null, "status": 408 })), json!("stop"));
    assert_eq!(ask(json!({ "q": "symRetry", "delivered": true, "status": 202 })), json!("remove"));
    assert_eq!(ask(json!({ "q": "symRetry", "delivered": false, "status": 202 })), json!("again"));
}

#[test]
fn the_minute_counts_every_post_and_forgets_only_the_old() {
    let kept = ask(json!({ "q": "count", "posts": [0.0, 59_999.0, 70_000.0], "now": 120_000.0 }));
    assert_eq!(kept, json!([70_000.0, 120_000.0]));
    let kept = ask(json!({ "q": "count", "posts": [], "now": 5.0 }));
    assert_eq!(kept, json!([5.0]));
}

#[test]
fn a_touch_account_is_never_woken_by_a_timer_or_by_the_other_side() {
    assert_eq!(ask(json!({ "q": "resends", "touch": true })), json!(false));
    let held = ask(json!({ "q": "drainHeld", "touch": true, "held": ["sym-pairing"], "frees": [10.0], "now": 0.0 }));
    assert_eq!(held["delayMs"], Value::Null);
    assert_eq!(ask(json!({ "q": "present", "touch": true, "kinds": ["contact-share"] }))["resend"], json!([]));
    assert_eq!(ask(json!({ "q": "online", "touch": true, "taken": false })), json!(false));
    assert_eq!(ask(json!({ "q": "online", "touch": true, "taken": true })), json!(true));
}

#[test]
fn a_held_request_waits_for_the_timed_resend_and_no_timer_runs_early() {
    let held = ask(json!({ "q": "drainHeld", "touch": false, "held": ["contact-request", "sym-pairing", "contact-share"], "frees": [5.0, 400.0, 90_000.0], "now": 0.0 }));
    assert_eq!(held["rest"], json!([1, 2]));
    assert_eq!(held["delayMs"], json!(1000.0));
    let none = ask(json!({ "q": "drainHeld", "touch": false, "held": ["contact-request"], "frees": [5.0], "now": 0.0 }));
    assert_eq!(none["delayMs"], Value::Null);
}

#[test]
fn a_peer_being_there_never_ends_a_recommendation() {
    let p = ask(json!({ "q": "present", "touch": false, "kinds": ["contact-share", "sym-pairing", "contact-request"] }));
    assert_eq!(p["end"], json!(["sym-pairing", "contact-request"]));
    assert_eq!(p["resend"], json!([0]));
    assert!(!ask(json!({ "q": "tables" }))["answerEnds"].as_array().unwrap().contains(&json!("contact-share")));
    // A server error the job was never kept for: the one parked for it goes again.
    assert_eq!(ask(json!({ "q": "settle", "ok": false, "status": 500, "delivered": null, "parked": true })), json!({ "outcome": "none", "remove": true }));
    assert_eq!(ask(json!({ "q": "settle", "ok": false, "status": 500, "delivered": null, "parked": false }))["remove"], json!(false));
}
