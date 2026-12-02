//! Attacks on „Erneut senden" / „Nicht mehr senden" (4454aa, card 0's part
//! `delivery`): a sending into a group I left, a left text that is not mine or
//! not plain, a tap on a group I left, an invitation give-up that tries to take
//! other entries, a task order to somebody no longer (or again) a member,
//! shapes the face does not know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Result<Value, ()> {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

/// Nothing of mine goes again into a group I left — not a text, not a file, not a circle entry.
#[test]
fn nothing_goes_into_a_group_i_left() {
    let m = model();
    let r = ask(&m, json!({ "q": "sa", "part": "chat", "msg": "m", "ended": ["g"],
        "orders": [{ "msg": "m", "group": "g" }, { "msg": "m", "group": null }, { "msg": "x", "group": null }],
        "files": [{ "msg": "m", "group": "g" }, { "msg": "m", "group": "" }] })).unwrap();
    assert_eq!(r, json!({ "orders": [1], "files": [1] }));
    assert_eq!(ask(&m, json!({ "q": "sa", "part": "circleOpen", "pick": { "how": "group", "group": "g" }, "ended": ["g"] })).unwrap(), false);
    let obj = json!({ "how": "object", "object": "poll", "id": "p" });
    let e = |g: Value| json!({ "q": "sa", "part": "circlePick", "pick": obj, "entry": { "group": g, "key": "circle:poll:p", "evtAction": null, "evtGroup": null }, "ended": ["g"] });
    assert_eq!(ask(&m, e(json!("g"))).unwrap(), false);
    assert_eq!(ask(&m, e(json!("h"))).unwrap(), true);
}

/// A left text is parked anew only when it is my own plain text, not into a group I left.
#[test]
fn only_my_own_plain_text_is_parked_anew() {
    let m = model();
    let rec = json!(json!({ "id": "chat:m", "parked": { "b": "m" }, "reached": {}, "ended": { "b": "m" } }).to_string());
    let left = |found: Value| ask(&m, json!({ "q": "sa", "part": "leftText", "record": rec, "found": found, "ended": ["g"] })).unwrap();
    assert_eq!(left(json!({ "mine": true, "plainText": true, "group": null })), json!(["b"]));
    assert_eq!(left(json!({ "mine": false, "plainText": true, "group": null })), json!([]), "theirs");
    assert_eq!(left(json!({ "mine": true, "plainText": false, "group": null })), json!([]), "a file or a medium");
    assert_eq!(left(json!({ "mine": true, "plainText": true, "group": "g" })), json!([]), "a group I left");
    assert_eq!(left(Value::Null), json!([]), "not in any history");
    // 5743: my own file whose bytes are still here is parked anew; theirs, or into a group I left, not
    assert_eq!(left(json!({ "mine": true, "plainText": false, "file": true, "group": null })), json!(["b"]), "my file, bytes here");
    assert_eq!(left(json!({ "mine": false, "plainText": false, "file": true, "group": null })), json!([]), "their file");
    assert_eq!(left(json!({ "mine": true, "plainText": false, "file": true, "group": "g" })), json!([]), "a file into a group I left");
    assert_eq!(left(json!({ "mine": true, "plainText": false, "file": false, "group": null })), json!([]), "a file whose bytes are gone");
    assert!(ask(&m, json!({ "q": "sa", "part": "leftText", "record": rec, "found": { "mine": true, "plainText": false, "file": "yes", "group": null }, "ended": [] })).is_err(), "a file flag that is no flag");
}

/// The invitation give-up takes only the group's own invitation.
#[test]
fn the_invitation_give_up_takes_only_the_invitation() {
    let m = model();
    let p = |entry: Value| ask(&m, json!({ "q": "sa", "part": "circlePick", "pick": { "how": "giveUpInvite", "group": "g" }, "entry": entry, "ended": [] })).unwrap();
    assert_eq!(p(json!({ "group": "g", "key": "k", "evtAction": "group_announce", "evtGroup": "g" })), true);
    assert_eq!(p(json!({ "group": null, "key": "k", "evtAction": "group_announce", "evtGroup": "g" })), true, "an entry that names no group");
    assert_eq!(p(json!({ "group": "h", "key": "k", "evtAction": "group_announce", "evtGroup": "g" })), false);
    assert_eq!(p(json!({ "group": "g", "key": "k", "evtAction": "group_leave", "evtGroup": "g" })), false);
    assert_eq!(p(json!({ "group": "g", "key": "k", "evtAction": null, "evtGroup": null })), false, "a pinboard entry of the group");
}

/// A task's line reopens only its own kinds, and only what still fits the members.
#[test]
fn a_task_line_reopens_only_what_fits() {
    let m = model();
    let orders = json!([
        { "target": "b", "kind": "task_invite", "taskId": "t", "listId": null },
        { "target": "c", "kind": "task_invite", "taskId": "t", "listId": null },
        { "target": "c", "kind": "task_invite_revoke", "taskId": "t", "listId": null },
        { "target": "b", "kind": "task_invite_revoke", "taskId": "t", "listId": null },
        { "target": "b", "kind": "task_list_invite", "taskId": "t", "listId": "t" },
        { "target": "b", "kind": "task_invite", "taskId": "u", "listId": null },
        { "target": "b2", "kind": "task_status_update", "taskId": "t", "listId": null },
    ]);
    let r = ask(&m, json!({ "q": "sa", "part": "task", "object": "task", "id": "t", "orders": orders, "members": ["me", "b"], "same": [["b", "b2"]] })).unwrap();
    assert_eq!(r, json!([0, 2, 6]));
    assert_eq!(ask(&m, json!({ "q": "sa", "part": "task", "object": "task", "id": "", "orders": orders, "members": ["b"], "same": [] })).unwrap(), json!([]));
}

/// Unknown shapes are refused.
#[test]
fn unknown_shapes_are_refused() {
    let m = model();
    assert!(ask(&m, json!({ "q": "sa", "part": "everything" })).is_err());
    assert!(ask(&m, json!({ "q": "sa", "part": "circleOpen", "pick": { "how": "all" }, "ended": [] })).is_err());
    assert!(ask(&m, json!({ "q": "sa", "part": "task", "object": "event", "id": "t", "orders": [], "members": [], "same": [] })).is_err());
    assert!(ask(&m, json!({ "q": "sa", "part": "chat", "msg": "m", "orders": [{ "msg": "m" , "group": 5 }], "files": [], "ended": [] })).is_err());
}
