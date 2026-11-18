//! Attacks on the Menschen search (4458d). The search never reaches past the
//! list: a chat, a house room or a call of someone whose row the list does
//! not show stays unfound — a claimed device list cannot fold a stranger's
//! chat into a contact's row, a blocked contact's call and a hidden
//! identity's chat stay out, a picture is never found by its caption. A
//! broken record throws as the web threw, never answers half; the wire
//! refuses answers that do not line up.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

const ANNA: &str = "a1a1a1a1a1a1";
const BEN: &str = "b1b1b1b1b1b1";
const EVE: &str = "e1e1e1e1e1e1";

fn entries(list: &[(&str, &str, &str)]) -> String {
    Value::Array(list.iter().map(|(id, kind, name)| json!({ "id": id, "kind": kind, "name": name })).collect()).to_string()
}

fn search(r: &Rig, query: &str, ents: &str, rosters: Value, hidden_chats: Value, calls: Value, hidden_calls: Value) -> Result<Value, aregoland_core::viewmodel::CoreError> {
    let n = calls.as_array().map_or(0, |a| a.len());
    let when: Vec<String> = (0..n).map(|_| "18.11.2026 10:00".to_string()).collect();
    r.ask("search", json!({
        "q": "run", "query": json!(query).to_string(), "entries": ents, "rosters": rosters.to_string(), "verbund": "[]", "pairs": "[]",
        "hiddenChats": hidden_chats, "throwChats": [], "calls": calls.to_string(), "hiddenCalls": hidden_calls, "when": when,
    }))
}

fn messages(out: &Value) -> Vec<Value> {
    serde_json::from_str::<Value>(out["messages"].as_str().unwrap()).unwrap().as_array().unwrap().clone()
}

fn chat(id: &str, room: &str) -> Value {
    json!({ "id": id, "name": id, "avatarUrl": "", "isGroup": false, "roomId": room })
}

fn lay(r: &Rig) {
    r.raw("aregoland_chats", &json!(json!([chat(ANNA, "a:me"), chat(EVE, "e:me"), chat(BEN, "b:me")]).to_string()));
    r.raw("aregoland_msg_a:me", &json!(r#"[{"id":"1","text":"geheimes Treffen","timestamp":"2026-11-18T10:00:00.000Z"},{"id":"2","text":"geheim Foto","type":"image","timestamp":"2026-11-18T10:00:00.000Z"}]"#));
    r.raw("aregoland_msg_e:me", &json!(r#"[{"id":"9","text":"geheime Nachricht von Eve","timestamp":"2026-11-18T10:00:00.000Z"}]"#));
    r.raw("aregoland_msg_b:me", &json!(r#"[{"id":"5","text":"geheim von Ben","timestamp":"2026-11-18T10:00:00.000Z"}]"#));
}

#[test]
fn nothing_past_the_list() {
    let r = rig();
    lay(&r);
    let ents = entries(&[(ANNA, "person", "Anna")]);
    // Eve lists Anna's device as hers — a claim, not attested: her chat stays out of Anna's row.
    let claim = json!([{ "knownDeviceId": EVE, "devices": [{ "deviceId": EVE }, { "deviceId": ANNA }], "attestedIds": [EVE] }]);
    let out = search(&r, "geheim", &ents, claim, json!([]), json!([]), json!([])).unwrap();
    let ids: Vec<Value> = messages(&out).iter().map(|m| m["messageId"].clone()).collect();
    assert_eq!(ids, vec![json!("1")], "only Anna's own text message; never Eve's, never Ben's, never the picture");
    // Anna's chat of a hidden identity stays out.
    let out = search(&r, "geheim", &ents, json!([]), json!([0]), json!([]), json!([])).unwrap();
    assert!(messages(&out).is_empty());
    // A house not in the list leaks nothing.
    r.raw("aregoland_spaces", &json!(r#"[{"id":"S9","name":"Fremd","channels":[{"id":"c9"}]}]"#));
    r.raw("aregoland_space_chats", &json!(r#"{"c9":[{"id":"h","text":"geheim im Haus","timestamp":"2026-11-18T10:00:00.000Z"}]}"#));
    let out = search(&r, "geheim", &ents, json!([]), json!([]), json!([]), json!([])).unwrap();
    assert!(messages(&out).iter().all(|m| m["kind"] != json!("room")));
}

#[test]
fn a_call_only_for_a_visible_open_contact() {
    let r = rig();
    let ents = entries(&[(ANNA, "person", "Anna"), (BEN, "person", "Ben")]);
    let call = |id: &str| json!({ "id": format!("c-{id}"), "contactId": id, "contactName": "Geheim", "timestamp": 1, "callType": "audio", "direction": "missed" });
    let calls = json!([call(ANNA), call(BEN), call(EVE)]);
    r.raw("aregoland_blocked", &json!(json!([BEN]).to_string()));
    let out = search(&r, "verpasst", &ents, json!([]), json!([]), calls.clone(), json!([false, false, false])).unwrap();
    assert_eq!(out["calls"], json!([0]), "not the blocked Ben, not Eve who is not in the list");
    let out = search(&r, "verpasst", &ents, json!([]), json!([]), calls, json!([true, false, false])).unwrap();
    assert_eq!(out["calls"], json!([]), "a hidden identity's call stays out");
}

#[test]
fn a_broken_record_throws_and_the_wire_lines_up() {
    let r = rig();
    let ents = entries(&[(ANNA, "person", "Anna")]);
    r.raw("aregoland_chats", &json!(json!([chat(ANNA, "a:me")]).to_string()));
    r.raw("aregoland_msg_a:me", &json!(r#"[{"id":"1","text":5}]"#));
    assert!(search(&r, "x", &ents, json!([]), json!([]), json!([]), json!([])).is_err(), "a text that is no text throws, as toLocaleLowerCase did");
    r.raw("aregoland_msg_a:me", &json!(r#"[null]"#));
    assert!(search(&r, "x", &ents, json!([]), json!([]), json!([]), json!([])).is_err());
    r.raw("aregoland_chats", &json!(r#"{"not":"a list"}"#));
    assert!(search(&r, "x", &ents, json!([]), json!([]), json!([]), json!([])).is_err(), "an object is not iterable");
    r.raw("aregoland_chats", &json!("[]"));
    assert_eq!(search(&r, "   ", &ents, json!([]), json!([]), json!([]), json!([])).unwrap()["people"], json!([]), "an empty query finds nothing");
    let calls = json!([{ "id": "c", "contactId": ANNA, "contactName": "Anna", "timestamp": 1, "callType": "audio", "direction": "missed" }]);
    assert!(search(&r, "x", &ents, json!([]), json!([]), calls.clone(), json!([])).is_err(), "one hidden flag per call");
    assert!(r.ask("search", json!({ "q": "run" })).is_err());
    assert!(r.ask("search", json!({ "q": "everything" })).is_err());
    // A long query is just a query.
    let long = "ä".repeat(50_000);
    assert_eq!(search(&r, &long, &ents, json!([]), json!([]), json!([]), json!([])).unwrap()["people"], json!([]));
}
