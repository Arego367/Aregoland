//! Attacks on the pairing send rules (4458y): what the server may read and
//! who may be asked. An unverified account must not reach strangers; a key
//! that does not fit the target must never seal; the server never sees a
//! name; my name reaches a recommendation's target only when it may see it;
//! the asked-for-key window does not stretch.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

fn ask(q: Value) -> Value {
    rig().ask("pairing", q).unwrap()
}

fn request(over: Value) -> Value {
    let mut q = json!({ "q": "request", "fromOutbox": false, "profile": false, "unverified": false, "approved": false, "touch": false,
        "learned": false, "handed": false, "saved": false, "space": null, "queuedSpace": null });
    for (k, v) in over.as_object().unwrap() {
        q[k] = v.clone();
    }
    ask(q)
}

#[test]
fn an_unverified_account_asks_only_whom_its_guardian_approved() {
    let r = request(json!({ "unverified": true, "learned": true }));
    assert_eq!(r["refuse"], json!(true));
    assert_eq!(r["ret"], json!({ "ok": false, "reason": "failed" }));
    assert_eq!(request(json!({ "unverified": true, "approved": true, "learned": true }))["refuse"], json!(false));
    // An approval alone never opens the wall for anyone but its contact: the flag is per target.
    assert_eq!(request(json!({ "unverified": true, "approved": false, "saved": true }))["refuse"], json!(true));
}

#[test]
fn only_a_fitting_key_seals_and_the_learned_one_wins() {
    // A handed or stored key that did not fit the target id arrives as false: no key, queued, nothing sealed.
    let r = request(json!({}));
    assert_eq!(r["key"], Value::Null);
    assert_eq!(r["queue"], json!(true));
    assert_eq!(request(json!({ "learned": true, "handed": true, "saved": true }))["key"], json!("learned"));
    assert_eq!(request(json!({ "handed": true, "saved": true }))["key"], json!("handed"));
    assert_eq!(request(json!({ "saved": true }))["key"], json!("saved"));
    // Only a profile keeps a handed key in its job; the page reads the learned key afresh.
    assert_eq!(request(json!({ "handed": true }))["keepHanded"], json!(false));
    assert_eq!(request(json!({ "handed": true, "profile": true }))["keepHanded"], json!(true));
}

#[test]
fn the_server_reads_no_name_and_no_al_id() {
    let full = json!({ "v": 1, "deviceId": "me", "displayName": "Anna Müller", "al_id": "AL-1", "publicKeyJwk": { "kty": "EC" }, "exp": 5, "n": "x" }).to_string();
    let stripped: Value = serde_json::from_str(ask(json!({ "q": "strip", "payload": full.clone() })).as_str().unwrap()).unwrap();
    assert_eq!(stripped["displayName"], json!(""));
    assert!(stripped.get("al_id").is_none());
    assert!(!stripped.to_string().contains("Anna"));
    let sealed = ask(json!({ "q": "sealName", "payload": full, "proof": null }));
    assert_eq!(sealed, json!("{\"displayName\":\"Anna Müller\",\"al_id\":\"AL-1\"}"));
}

#[test]
fn my_name_reaches_a_recommendations_target_only_when_it_may_see_it() {
    let s = |personal: bool| ask(json!({ "q": "shareSealed", "personal": personal, "name": "\"Anna\"", "recId": "r", "recName": "\"Ben\"", "recKey": "null", "recAlId": "   " }));
    assert_eq!(s(false), json!("{\"fromDisplayName\":\"\",\"recId\":\"r\",\"recName\":\"Ben\"}"));
    assert!(s(true).as_str().unwrap().contains("\"fromDisplayName\":\"Anna\""));
    assert_eq!(ask(json!({ "q": "share", "fromOutbox": true, "locked": true }))["refuse"], json!(true));
}

#[test]
fn the_asked_for_key_window_does_not_stretch() {
    let ms = ask(json!({ "q": "tables" }))["askedForKeyMs"].as_f64().unwrap();
    let w = |at: Value, now: f64, learned: bool| ask(json!({ "q": "askedForKey", "at": at, "now": now, "learned": learned }));
    assert_eq!(w(json!(0), ms, true), json!({ "take": false, "drop": true }));
    assert_eq!(w(json!(0), ms - 1.0, true), json!({ "take": true, "drop": true }));
    assert_eq!(w(json!(0), 1.0, false), json!({ "take": false, "drop": false }));
    assert_eq!(w(Value::Null, 1.0, true), json!({ "take": false, "drop": false }));
    // A touch account's own send only; never a profile's or the outbox's.
    assert_eq!(request(json!({ "touch": true }))["askMark"], json!(true));
    assert_eq!(request(json!({ "touch": true, "fromOutbox": true }))["askMark"], json!(false));
    assert_eq!(request(json!({ "touch": true, "profile": true }))["askMark"], json!(false));
}

#[test]
fn a_touch_account_is_not_resent_without_information_and_a_drained_pairing_never() {
    let after = |active: bool, delivered: Value, touch: bool| ask(json!({ "q": "symAfter", "active": active, "ok": true, "delivered": delivered, "touch": touch }))["retry"].clone();
    assert_eq!(after(true, Value::Null, true), json!(false));
    assert_eq!(after(true, json!(false), true), json!(true));
    assert_eq!(after(false, json!(false), false), json!(false));
    assert_eq!(after(true, json!(true), false), json!(false));
}
