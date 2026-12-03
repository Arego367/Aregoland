//! Attacks on the shopping list's rules that moved in 4460ay
//! (`core/src/cards/day/shopping_flow.rs`): an announcement never goes to me,
//! to an empty id or from a profile without its keys; the „egal" bucket
//! stays last and no place is guessed; a send clears only exactly what went
//! out; the old waiting list never moves onto a line this account cannot
//! name; a profile's entry never leaves untagged; a long list is grouped in
//! one go.

mod people_rig;

use aregoland_core::doors::LocalKey;
use aregoland_core::viewmodel::Card;
use people_rig::rig;
use serde_json::{json, Value};

const ME: &str = "a2a2a2a2a2a2a2a2a2a2a2a2";
const PEER: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";

fn ask(r: &people_rig::Rig, q: &str, mut args: Value, orders: Value) -> Value {
    args["clock"] = json!({ "walls": {}, "days": {}, "parses": {}, "provens": {}, "orders": orders });
    let c = json!({ "tasks": { "q": q, "args": args.to_string() } });
    let t = r.m.query(Card::Day, c).expect("an answer");
    serde_json::from_str::<Value>(t.as_str().unwrap()).unwrap()["v"].clone()
}

/// The argument text as written, member order kept (`serde_json`'s map sorts).
fn ask_text(r: &people_rig::Rig, q: &str, args: &str) -> Value {
    let args = format!("{},\"clock\":{{\"walls\":{{}},\"days\":{{}},\"parses\":{{}},\"provens\":{{}},\"orders\":{{}}}}}}", args.trim_end().strip_suffix('}').expect("an object"));
    let c = json!({ "tasks": { "q": q, "args": args } });
    let t = r.m.query(Card::Day, c).expect("an answer");
    serde_json::from_str::<Value>(t.as_str().unwrap()).unwrap()["v"].clone()
}

fn put(r: &people_rig::Rig, key: &str, v: Value) {
    r.store.raw_put(&LocalKey::known(key).unwrap(), Some(v.to_string().as_str()));
}

#[test]
fn an_announcement_never_goes_to_me_or_nobody() {
    let r = rig();
    put(&r, "aregoland_shopping_members", json!([{ "deviceId": PEER, "name": "P" }, { "deviceId": ME, "name": "A" }]));
    let a = ask(&r, "shopAudience", json!({ "scope": null, "me": ME, "recipients": [ME, "", null, 0, PEER, PEER] }), json!({}));
    assert_eq!(a["ret"]["to"], json!([PEER, PEER]), "me, empty ids out; the list as handed in otherwise");
    assert_eq!(a["ret"]["gate"], json!([PEER, PEER, PEER, ME]), "the gate holds every active member");
    let none = ask(&r, "shopAudience", json!({ "scope": null, "me": ME, "recipients": [ME, ""] }), json!({}));
    assert_eq!(none["ret"], json!(null));
    put(&r, "aregoland_shopping_members_id_p1", json!([{ "deviceId": PEER, "name": "P" }]));
    let keyless = ask(&r, "shopAudience", json!({ "scope": "p1", "me": "", "recipients": [PEER] }), json!({}));
    assert_eq!(keyless["ret"], json!(null), "a profile's list without its keys goes nowhere");
}

#[test]
fn the_egal_bucket_stays_last_and_no_place_is_guessed() {
    let r = rig();
    let items = json!([{ "store": "" }, { "store": "B" }, { "store": "  " }, { "store": "A" }]);
    // A place handed in for "" changes nothing: it is never asked.
    let g = ask(&r, "shopGroups", json!({ "items": items }), json!({ "": -5, "A": 1, "B": 0 }));
    let stores: Vec<Value> = g["ret"].as_array().unwrap().iter().map(|x| x["store"].clone()).collect();
    assert_eq!(stores, vec![json!("B"), json!("A"), json!("")]);
    // Without a usable place the core asks again instead of guessing an order.
    let asked = ask(&r, "shopGroups", json!({ "items": items }), json!({ "A": "x", "B": 0 }));
    assert_eq!(asked["need"], json!([{ "k": "order", "t": "A" }]));
}

#[test]
fn a_send_clears_only_exactly_what_went_out() {
    let r = rig();
    let list = |n: &str| json!({ "items": [{ "id": n, "name": n }], "members": [] });
    let waiting = json!([{ "msg": { "payload": list("Neu") } }]);
    assert_eq!(ask(&r, "shopAfterSend", json!({ "items": waiting, "sent": list("Alt") }), json!({}))["ret"], json!(null), "a newer version stays");
    let waiting_text = r#"{"items":[{"msg":{"payload":{"items":[{"id":"Neu","name":"Neu"}],"members":[]}}}],"sent":{"members":[],"items":[{"id":"Neu","name":"Neu"}]}}"#;
    assert_eq!(ask_text(&r, "shopAfterSend", waiting_text)["ret"], json!(null), "byte-exact only");
    let same_text = r#"{"items":[{"msg":{"payload":{"items":[{"id":"Neu","name":"Neu"}],"members":[]}}}],"sent":{"items":[{"id":"Neu","name":"Neu"}],"members":[]}}"#;
    assert_eq!(ask_text(&r, "shopAfterSend", same_text)["ret"], json!([]), "the same text clears");
    assert_eq!(ask(&r, "shopAfterSend", json!({ "items": waiting, "sent": list("Neu") }), json!({}))["ret"], json!([]));
}

#[test]
fn the_old_list_never_moves_onto_a_line_without_a_name() {
    let r = rig();
    let old = json!([{ "items": [] }]);
    for (me, target) in [(json!(null), json!(PEER)), (json!(""), json!(PEER)), (json!(ME), json!(null)), (json!(ME), json!(""))] {
        let step = ask(&r, "shopLegacy", json!({ "me": me, "target": target, "old": old, "queued": 0 }), json!({}));
        assert_eq!(step["ret"], json!({ "skip": true }), "{me} {target}");
    }
    let step = ask(&r, "shopLegacy", json!({ "me": ME, "target": PEER, "old": [{ "items": [] }, "x", 5, null], "queued": 0 }), json!({}));
    assert_eq!(step["ret"]["msg"]["senderDeviceId"], json!(ME), "my device is the sender");
    assert_eq!(step["ret"]["msg"]["payload"], json!({ "items": [] }), "only an object goes in");
}

#[test]
fn a_profiles_entry_never_leaves_untagged() {
    let r = rig();
    put(&r, "aregoland_shopping_items", json!([{ "id": "page" }]));
    put(&r, "aregoland_shopping_items_id_p1", json!([{ "id": "a|b" }, { "id": "" }]));
    let state = ask(&r, "shopIdState", json!({ "kind": "item" }), json!({}));
    for w in state["ret"].as_array().unwrap() {
        assert!(w["key"].as_str().unwrap().starts_with("p1|"), "{w}");
        assert_eq!(w["identityId"], json!("p1"));
        assert_ne!(w["entry"]["id"], json!("page"), "the page's list stays out");
    }
    assert_eq!(state["ret"].as_array().unwrap().len(), 2);
}

#[test]
fn a_long_list_is_grouped_in_one_go() {
    let r = rig();
    let items: Vec<Value> = (0..20_000).map(|i| json!({ "id": format!("m{i}"), "store": format!("S{}", i % 4_000) })).collect();
    let started = std::time::Instant::now();
    let asked = ask(&r, "shopGroups", json!({ "items": items }), json!({}));
    let need = asked["need"].as_array().unwrap();
    assert_eq!(need.len(), 4_000, "every store asked once, in one round");
    let orders: serde_json::Map<String, Value> = need.iter().enumerate().map(|(i, n)| (n["t"].as_str().unwrap().to_string(), json!(4_000 - i))).collect();
    let g = ask(&r, "shopGroups", json!({ "items": items }), Value::Object(orders));
    let groups = g["ret"].as_array().unwrap();
    assert_eq!(groups.len(), 4_000);
    assert_eq!(groups[0]["store"], json!("S3999"));
    assert_eq!(groups[0]["items"].as_array().unwrap().len(), 5);
    assert!(started.elapsed().as_secs() < 20, "{:?}", started.elapsed());
}
