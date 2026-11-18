//! Crisis help, profile visibility and contact link (cover 4458, piece
//! 4458i) against the web app's vectors (people-privacy.json; writer
//! `scripts/native-shared/vectors/people-privacy.ts`, written before the web
//! ran them on the core): through card 4's parts `crisis` (the match text
//! from the step's `facts`), `visibility` and `link` (the clock stamp from
//! `facts`; the chat written as the web's chat writer writes it) — the same
//! answers and stores.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

fn text(v: Value) -> Value {
    serde_json::from_str(v.as_str().unwrap_or_else(|| panic!("no text: {v}"))).unwrap()
}

/// `Object.keys(chat)` in the order the row was built.
fn keys_of(chat: &Value) -> Vec<String> {
    let order = ["id", "name", "avatarUrl", "isGroup", "lastMessage", "time", "sortKey", "unreadCount", "roomId"];
    let row = text(chat.clone());
    order.iter().filter(|k| row.get(**k).is_some()).map(|k| k.to_string()).collect()
}

fn parse(t: Option<&str>) -> Option<Value> {
    t.map(|t| serde_json::from_str::<Value>(t).unwrap_or(json!(t)))
}

#[test]
fn crisis_visibility_link_step_by_step() {
    let v = vectors("privacy");
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 100, "too few steps");
    let mut r = rig();
    for (i, step) in steps.iter().enumerate() {
        let at = format!("privacy step {i} {} {}", step["op"], step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let f = &step["facts"];
        let t = |k: &str| step.get(k).unwrap_or(&Value::Null).to_string();
        let ret: Value = match step["op"].as_str().unwrap() {
            "raw" => {
                r.raw(step["key"].as_str().unwrap(), &step["value"]);
                Value::Null
            }
            // The chat status, as `setContactStatus` sets it in the chat part (3882c).
            "status" => {
                r.act("chats", json!({ "op": "setStatus", "id": step["id"], "status": "pending" })).unwrap();
                Value::Null
            }
            "statusRemoved" => {
                r.act("chats", json!({ "op": "setStatus", "id": step["id"], "status": "removed" })).unwrap();
                Value::Null
            }
            "crisis" => {
                let hit = r.ask("crisis", json!({ "q": "hit", "text": f["match"].to_string() })).unwrap();
                assert_eq!(hit, step["ret"]["hit"], "{at}: hit");
                step["ret"].clone()
            }
            "visConsts" => text(r.ask("visibility", json!({ "q": "consts" })).unwrap()),
            "visLoad" => text(r.ask("visibility", json!({ "q": "load" })).unwrap()),
            "visible" => r.ask("visibility", json!({ "q": "visible", "field": step["field"], "categories": t("cats"), "vis": t("vis") })).unwrap(),
            "merge" => text(r.ask("visibility", json!({ "q": "merge", "a": t("a"), "b": t("b") })).unwrap()),
            "visSave" => {
                let ok = r.act("visibility", json!({ "op": "save", "next": t("v") })).unwrap();
                ok["ok"].clone()
            }
            "visApply" => {
                let out = r.act("visibility", json!({ "op": "apply", "value": t("value") })).unwrap();
                let ev = step["events"].as_array().unwrap().iter().any(|e| e == "aregoland-privacy-visibility-changed");
                assert_eq!(out["changed"] == json!(true), ev, "{at}: the event");
                Value::Null
            }
            "ensure" => {
                let plan = r.ask("link", json!({ "q": "ensure", "me": step["me"], "contact": t("contact"), "stamp": f["stamp"], "now": f["now"] })).unwrap();
                if !plan["chat"].is_null() {
                    r.act("chats", json!({ "op": "save", "chat": plan["chat"], "keys": keys_of(&plan["chat"]), "moved": false, "removed": false, "tag": null })).unwrap();
                }
                plan["room"].clone()
            }
            "backfill" => {
                let me = step["me"].as_str().unwrap();
                if me.is_empty() {
                    json!(0)
                } else {
                    let list = text(r.ask("contacts", json!({ "q": "list", "me": null })).unwrap()["list"].clone());
                    let plan = r.ask("link", json!({ "q": "backfill", "me": me, "contacts": list.to_string() })).unwrap();
                    let mut added = 0;
                    for i in plan.as_array().unwrap() {
                        let c = &list[i.as_u64().unwrap() as usize];
                        let p = r.ask("link", json!({ "q": "ensure", "me": me, "contact": c.to_string(), "stamp": f["stamp"], "now": f["now"] })).unwrap();
                        if !p["chat"].is_null() {
                            r.act("chats", json!({ "op": "save", "chat": p["chat"], "keys": keys_of(&p["chat"]), "moved": false, "removed": false, "tag": null })).unwrap();
                        }
                        if !p["room"].is_null() {
                            added += 1;
                        }
                    }
                    json!(added)
                }
            }
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(ret, step["ret"], "{at}: answer");
        for (name, key) in [("vis", "aregoland_privacy_visibility"), ("chats", "aregoland_chats")] {
            assert_eq!(parse(r.seen(key).as_deref()), parse(step["stores"][name].as_str()), "{at}: store {name}");
        }
    }
}
