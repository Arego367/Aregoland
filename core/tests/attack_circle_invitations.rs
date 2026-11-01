//! A circle invitation's records on this device under attack (4012a):
//! flooded, replayed, foreign and over-long input against the three stores,
//! through the JSON face. What a sender can send is a refused invitation —
//! one row per sender, never more than 20, never a word from the line; what a
//! stored record can hold is anything a broken device left there.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const U: &str = "aregoland_group_invites_uncheckable";
const R: &str = "aregoland_group_invite_result";
const D: &str = "aregoland_group_invitations_done";
const T0: i64 = 1_792_584_000_000;

/// One `roles` op; `pending` and `isOver` answered by the given rules. The
/// answer parsed (`null` = `undefined`); the questions asked come back too.
fn op(r: &mut Rig, name: &str, args: Value, write: bool, rule: &dyn Fn(&str, &Value) -> Value) -> (Result<Value, CoreError>, Vec<(String, Value)>) {
    let base: Map<String, Value> = args.as_object().unwrap().iter().map(|(k, v)| (k.clone(), json!(v.to_string()))).collect();
    let mut answers = Map::new();
    let mut asked = Vec::new();
    for _ in 0..20 {
        let mut q = base.clone();
        q.insert("clock".into(), json!(r.now.load(Ordering::SeqCst).to_string()));
        q.insert(if write { "op" } else { "q" }.into(), json!(name));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = match if write { r.m.act(Card::House, json!({ "roles": q })) } else { r.m.query(Card::House, json!({ "roles": q })) } {
            Ok(v) => v,
            Err(e) => return (Err(e), asked),
        };
        let Some(need) = done.get("need").filter(|_| done.is_object()).cloned() else {
            return (Ok(done.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)), asked);
        };
        for n in need.as_array().unwrap() {
            let f = n["fn"].as_str().unwrap().to_string();
            let arg: Value = n["args"][0].as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null);
            asked.push((f.clone(), arg.clone()));
            answers.insert(n["key"].as_str().unwrap().to_string(), rule(&f, &arg));
        }
    }
    panic!("{name}: still asking");
}

fn none(f: &str, _: &Value) -> Value {
    panic!("nothing should be asked, but {f} was")
}

fn ask(r: &mut Rig, name: &str, args: Value) -> Value {
    op(r, name, args, false, &none).0.unwrap()
}

fn act(r: &mut Rig, name: &str, args: Value) -> Value {
    op(r, name, args, true, &none).0.unwrap()
}

fn stored(r: &Rig, key: &str) -> Option<String> {
    r.store.get(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
}

fn at(r: &mut Rig, ms: i64) {
    r.now.store(ms, Ordering::SeqCst);
}

#[test]
fn a_flood_of_senders_leaves_the_twenty_freshest() {
    let mut r = rig();
    for i in 0..300 {
        at(&mut r, T0 + i);
        // Out of order: the cap is by time, not by arrival.
        let when = T0 + (i * 7919) % 300;
        assert_eq!(act(&mut r, "noteUncheckableInvitation", json!({ "senderDeviceId": format!("s{i}"), "now": when })), json!(true));
    }
    let list = ask(&mut r, "loadUncheckableInvitations", json!({}));
    let rows = list.as_array().unwrap();
    assert_eq!(rows.len(), 20, "the cap holds");
    let mut times: Vec<i64> = rows.iter().map(|x| x["at"].as_i64().unwrap()).collect();
    times.sort();
    assert_eq!(times, (T0 + 280..T0 + 300).collect::<Vec<_>>(), "the oldest went, the freshest stayed");
}

#[test]
fn a_replayed_refusal_replaces_its_row() {
    let mut r = rig();
    for i in 0..200 {
        at(&mut r, T0 + i);
        act(&mut r, "noteUncheckableInvitation", json!({ "senderDeviceId": "same", "now": T0 + i }));
    }
    let list = ask(&mut r, "loadUncheckableInvitations", json!({}));
    assert_eq!(list, json!([{ "senderDeviceId": "same", "at": T0 + 199 }]), "one row per sender, the latest");
}

#[test]
fn nothing_from_the_line_is_kept_or_shown() {
    let mut r = rig();
    // A broken or foreign store with names and group ids beside the sender.
    r.store.raw_put(
        &LocalKey::known(U).unwrap(),
        Some(r#"[{"senderDeviceId":"a","at":1,"displayName":"Mallory","groupName":"Fake","groupId":"g"},{"senderDeviceId":{"x":1}},{"senderDeviceId":["b"]},{"__proto__":{"senderDeviceId":"p"}}]"#),
    );
    let list = ask(&mut r, "loadUncheckableInvitations", json!({}));
    assert_eq!(list, json!([{ "senderDeviceId": "a", "at": 1 }]), "only a text sender id and a time");
    at(&mut r, T0);
    act(&mut r, "noteUncheckableInvitation", json!({ "senderDeviceId": "b", "now": T0 }));
    let text = stored(&r, U).unwrap();
    for word in ["Mallory", "Fake", "groupId", "displayName", "\"p\""] {
        assert!(!text.contains(word), "{word} must not be written back: {text}");
    }
}

#[test]
fn an_over_long_store_is_read_and_cut_on_the_next_write() {
    let mut r = rig();
    let rows: Vec<Value> = (0..5000).map(|i| json!({ "senderDeviceId": format!("x{i}"), "at": i })).collect();
    r.store.raw_put(&LocalKey::known(U).unwrap(), Some(&Value::Array(rows).to_string()));
    at(&mut r, T0);
    assert_eq!(act(&mut r, "noteUncheckableInvitation", json!({ "senderDeviceId": "new", "now": T0 })), json!(true));
    let list = ask(&mut r, "loadUncheckableInvitations", json!({}));
    assert_eq!(list.as_array().unwrap().len(), 20);
    assert_eq!(list.as_array().unwrap().last().unwrap()["senderDeviceId"], "new");
    // A long sender id is a sender id: stored once, removed once.
    let long = "z".repeat(64 * 1024);
    act(&mut r, "noteUncheckableInvitation", json!({ "senderDeviceId": long, "now": T0 + 1 }));
    let told = act(&mut r, "dropUncheckableInvitation", json!({ "senderDeviceId": long }));
    assert_eq!(told, json!({ "ret": true, "changed": true }));
    assert!(!stored(&r, U).unwrap().contains(&long));
}

#[test]
fn a_prototype_name_never_reads_as_delivered() {
    let mut r = rig();
    let delivered = |f: &str, _: &Value| -> Value {
        assert_eq!(f, "pending");
        json!("none")
    };
    for name in ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"] {
        let (got, asked) = op(&mut r, "groupInviteStatus", json!({ "groupId": name }), false, &delivered);
        assert_eq!(got.unwrap(), json!("lost"), "{name}: nothing went out for it, it cannot have arrived");
        assert!(asked.is_empty(), "{name}: the outbox is not asked");
    }
    // A forged store entry that only claims „supplied" still asks the outbox.
    r.store.raw_put(&LocalKey::known(R).unwrap(), Some(r#"{"g":{"supplied":"yes"}}"#));
    let stopped = |_: &str, _: &Value| json!("stopped");
    let (got, asked) = op(&mut r, "groupInviteStatus", json!({ "groupId": "g" }), false, &stopped);
    assert_eq!(got.unwrap(), json!("stopped"));
    assert_eq!(asked, vec![("pending".to_string(), json!("g"))], "the outbox is asked of this group and no other");
    // An answer the outbox never gives reads as delivered, never as a fault of the other side.
    let odd = |_: &str, _: &Value| json!({ "x": 1 });
    assert_eq!(op(&mut r, "groupInviteStatus", json!({ "groupId": "g" }), false, &odd).0.unwrap(), json!("arrived"));
}

#[test]
fn a_result_written_for_a_prototype_name_stays_out_of_the_store() {
    let mut r = rig();
    at(&mut r, T0);
    assert_eq!(act(&mut r, "noteGroupInviteResult", json!({ "groupId": "__proto__", "supplied": true })), json!(true));
    let text = stored(&r, R).unwrap();
    assert_eq!(text, "{}", "the prototype is not a group");
    act(&mut r, "noteGroupInviteResult", json!({ "groupId": "g", "supplied": false }));
    assert_eq!(ask(&mut r, "groupInviteStatus", json!({ "groupId": "g" })), json!("lost"));
}

#[test]
fn the_predicate_is_asked_only_of_the_stored_groups() {
    let mut r = rig();
    r.store.raw_put(&LocalKey::known(D).unwrap(), Some(r#"[{"groupId":"a","at":1},{"groupId":"b","at":2},{"groupId":"","at":3},{"groupId":7},null,"c",{"groupId":"a","at":4}]"#));
    let over = |f: &str, g: &Value| {
        assert_eq!(f, "isOver");
        json!(g == "b")
    };
    let (got, asked) = op(&mut r, "clearDoneGroupInvitationsWhere", json!({}), true, &over);
    assert_eq!(got.unwrap(), json!(true));
    assert_eq!(asked, vec![("isOver".to_string(), json!("a")), ("isOver".to_string(), json!("b"))], "each sound row's group, once");
    assert_eq!(stored(&r, D).unwrap(), r#"[{"groupId":"a","at":1},{"groupId":"a","at":4}]"#);
    // Nothing stored: nothing asked.
    r.store.raw_put(&LocalKey::known(D).unwrap(), None);
    let (got, asked) = op(&mut r, "clearDoneGroupInvitationsWhere", json!({}), true, &over);
    assert_eq!((got.unwrap(), asked.len()), (json!(false), 0));
}

#[test]
fn a_done_mark_is_kept_once_and_a_full_device_says_so() {
    let mut r = rig();
    at(&mut r, T0);
    for _ in 0..100 {
        act(&mut r, "noteDoneGroupInvitation", json!({ "groupId": "g" }));
    }
    assert_eq!(ask(&mut r, "loadDoneGroupInvitations", json!({})).as_array().unwrap().len(), 1, "replayed: one row");
    r.store.full.store(true, Ordering::SeqCst);
    assert_eq!(act(&mut r, "noteDoneGroupInvitation", json!({ "groupId": "h" })), json!({ "ret": false, "changed": false }), "a refused write is said");
    assert_eq!(act(&mut r, "noteUncheckableInvitation", json!({ "senderDeviceId": "s", "now": T0 })), json!(false));
    assert_eq!(act(&mut r, "dismissDoneGroupInvitation", json!({ "groupId": "g" })), json!({ "ret": false, "changed": false }));
}
