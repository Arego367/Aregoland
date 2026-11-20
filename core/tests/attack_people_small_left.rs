//! Attacks on the small leftovers (4458af): nobody bans himself, only a 2xx
//! counts as done, a final refusal is never retried while a network error
//! stops the run, and the switch posts `accept` only for `allow`.

mod people_rig;

use people_rig::*;
use serde_json::json;

#[test]
fn no_self_ban_and_only_a_2xx_is_done() {
    let r = rig();
    let may = |op: &str, me: serde_json::Value, t: &str| r.ask("small", json!({ "q": "banMay", "op": op, "me": me, "target": t })).unwrap();
    assert_eq!(may("set", json!("me"), "me"), json!(false));
    assert_eq!(may("set", json!(null), "x"), json!(false));
    assert_eq!(may("set", json!("me"), ""), json!(false));
    assert_eq!(may("revoke", json!("me"), "me"), json!(true));
    let after = |s: serde_json::Value| r.ask("small", json!({ "q": "banAfter", "status": s })).unwrap();
    assert_eq!(after(json!(302))["ok"], json!(false));
    assert_eq!(after(json!(204))["ok"], json!(true));
    assert_eq!(after(json!(400))["settle"], json!(true));
    assert_eq!(after(json!(503))["settle"], json!(false));
    assert_eq!(after(json!(null))["stop"], json!(true));
    assert_eq!(after(json!(503))["stop"], json!(false));
}

#[test]
fn the_switch_says_accept_only_for_allow_and_signs_what_it_says() {
    let r = rig();
    let w = |p: serde_json::Value| r.ask("small", json!({ "q": "policyWire", "kind": "post", "id": "me", "policy": p, "ts": 5 })).unwrap();
    assert_eq!(w(json!("allow")), json!({ "accept": true, "canonical": "contact-request-policy|me|1|5" }));
    assert_eq!(w(json!("block"))["canonical"], json!("contact-request-policy|me|0|5"));
    assert_eq!(w(json!(null))["accept"], json!(false));
    let b = r.ask("small", json!({ "q": "banWire", "op": "set", "me": "me", "target": "t", "ts": 7 })).unwrap();
    assert_eq!(b, json!({ "canonical": "contact-ban-set|me|t|7", "path": "/contact-ban" }));
}
