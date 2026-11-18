//! Attacks on crisis help, profile visibility and contact link (4458i).
//! Every crisis term of every language leads to the help offers, a
//! whole-word term never fires inside a harmless word; the first sync never
//! shows more than before, an unknown level shows nothing, a value from
//! elsewhere cannot smuggle a non-text category in; a linked contact's chat
//! is never made for myself, never twice, never for a blocked or removed
//! contact. The wire refuses what it does not know.

mod people_rig;

use aregoland_core::cards::people::crisis_terms::{SUBSTRINGS, TOKENS};
use people_rig::*;
use serde_json::{json, Value};

fn crisis(r: &Rig, text: &str) -> bool {
    r.ask("crisis", json!({ "q": "hit", "text": json!(text).to_string() })).unwrap() == json!(true)
}

#[test]
fn every_term_helps_and_a_whole_word_stays_whole() {
    let r = rig();
    for t in SUBSTRINGS {
        let words = t.trim_end_matches('|');
        assert!(crisis(&r, words), "{t}");
        assert!(crisis(&r, &format!("ich {words} heute")), "{t} in a sentence");
    }
    for t in TOKENS {
        assert!(crisis(&r, t), "{t}");
        assert!(!crisis(&r, &format!("{t}x")) || SUBSTRINGS.iter().any(|s| format!("{t}x").contains(s.trim_end_matches('|'))), "{t} glued to a word");
    }
    for harmless in ["", "drogenmissbrauch", "grape", "violon", "jeg vil dokumentere", "kochrezept"] {
        assert!(!crisis(&r, harmless), "{harmless}");
    }
    assert!(!crisis(&r, &"a ".repeat(100_000)), "a long harmless text");
    assert_eq!(r.ask("crisis", json!({ "q": "hit", "text": "5" })).unwrap(), json!(false));
}

#[test]
fn the_first_sync_never_shows_more() {
    let mut r = rig();
    let levels = ["none", "custom", "all"];
    for a in levels {
        for b in levels {
            let va = json!({ "personal": a, "personalCats": ["A", "B"], "address": "all", "contact": "all", "social": "all" });
            let vb = json!({ "personal": b, "personalCats": ["B", "C"], "address": "all", "contact": "all", "social": "all" });
            let m: Value = serde_json::from_str(r.ask("visibility", json!({ "q": "merge", "a": va.to_string(), "b": vb.to_string() })).unwrap().as_str().unwrap()).unwrap();
            let rank = |l: &str| levels.iter().position(|x| *x == l).unwrap();
            assert_eq!(rank(m["personal"].as_str().unwrap()), rank(a).min(rank(b)), "{a} + {b}");
            if a == "custom" && b == "custom" {
                assert_eq!(m["personalCats"], json!(["B"]), "only who is on both lists");
            }
        }
    }
    // An unknown level shows nothing; a level that is no text neither.
    for vis in [json!({ "personal": "weird" }), json!({ "personal": 2 }), json!({})] {
        assert_eq!(r.ask("visibility", json!({ "q": "visible", "field": "personal", "categories": "[\"friends\"]", "vis": vis.to_string() })).unwrap(), json!(false), "{vis}");
    }
    // A value from an own device: its non-text categories are dropped, its unknown levels ignored.
    r.act("visibility", json!({ "op": "apply", "value": json!({ "personal": "custom", "personalCats": ["A", 5, { "x": 1 }], "address": "everyone" }).to_string() })).unwrap();
    let stored: Value = serde_json::from_str(&r.seen("aregoland_privacy_visibility").unwrap()).unwrap();
    assert_eq!(stored["personalCats"], json!(["A"]));
    assert_eq!(stored["address"], json!("all"));
    assert!(r.ask("visibility", json!({ "q": "merge", "a": "null", "b": "{}" })).is_err(), "a null choice throws as the web did");
}

#[test]
fn a_chat_only_for_a_real_other_contact() {
    let mut r = rig();
    let ensure = |r: &Rig, me: &str, c: Value| r.ask("link", json!({ "q": "ensure", "me": me, "contact": c.to_string(), "stamp": "10:00", "now": 1 })).unwrap();
    assert_eq!(ensure(&r, "ME", json!({ "deviceId": "ME" }))["room"], Value::Null);
    assert_eq!(ensure(&r, "", json!({ "deviceId": "A" }))["room"], Value::Null);
    assert_eq!(ensure(&r, "ME", json!({ "deviceId": 5 }))["room"], Value::Null);
    assert_eq!(ensure(&r, "b", json!({ "deviceId": "a" }))["room"], json!("a:b"));
    r.raw("aregoland_chats", &json!(json!([{ "id": "a", "roomId": "a:b" }]).to_string()));
    assert_eq!(ensure(&r, "b", json!({ "deviceId": "a" }))["chat"], Value::Null, "never a second chat");
    r.raw("aregoland_blocked", &json!(json!(["X"]).to_string()));
    r.act("chats", json!({ "op": "setStatus", "id": "R", "status": "removed" })).unwrap();
    let contacts = json!([{ "deviceId": "X" }, { "deviceId": "R" }, { "deviceId": "ME" }, { "deviceId": "a" }, { "deviceId": "N" }, {}]);
    assert_eq!(r.ask("link", json!({ "q": "backfill", "me": "ME", "contacts": contacts.to_string() })).unwrap(), json!([4]), "only N: not blocked, not removed, not me, no chat yet");
    assert!(r.ask("link", json!({ "q": "backfill", "me": "ME", "contacts": "{}" })).is_err());
    assert!(r.ask("link", json!({ "q": "everything" })).is_err());
}
