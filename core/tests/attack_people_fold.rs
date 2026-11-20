//! Attacks on the person fold and count (4458ae): a group or a room without a
//! pair never folds, my own id twice is no peer, the person's room keeps its
//! own copy of a message, and my devices never count as more than one person.

mod people_rig;

use people_rig::*;
use serde_json::json;

#[test]
fn only_a_pair_room_folds_and_never_into_myself() {
    let r = rig();
    let c = |g: bool, room: serde_json::Value| r.ask("fold", json!({ "q": "candidate", "isGroup": g, "room": room })).unwrap();
    assert_eq!(c(true, json!("a:b")), json!(false));
    assert_eq!(c(false, json!("group-x")), json!(false));
    assert_eq!(c(false, json!(null)), json!(false));
    assert_eq!(c(false, json!("a:b")), json!(true));
    let row = |to: &str, id: serde_json::Value| r.ask("fold", json!({ "q": "row", "to": to, "me": "me", "identity": id })).unwrap();
    assert_eq!(row("me:me", json!(null))["row"], json!(null));
    assert_eq!(row("me:p", json!(null))["row"], json!("p"));
    assert_eq!(row("me:p", json!("ID"))["row"], json!("p@ID"));
}

#[test]
fn the_persons_room_keeps_its_copy_and_i_am_one_person() {
    let r = rig();
    assert_eq!(r.ask("fold", json!({ "q": "pick", "order": ["a", "b"], "there": ["b"] })).unwrap(), json!(["old", "there"]));
    let n = r.ask("fold", json!({ "q": "count", "own": [true, true, true, false], "persons": ["m1", "m2", "m3", "P"] })).unwrap();
    assert_eq!(n, json!(2));
}
