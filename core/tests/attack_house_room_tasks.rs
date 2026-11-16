//! Attacks on a house's room tasks (4013b, `core/src/cards/house/room_tasks.rs`):
//! the tasks, removals and comments arrive from other members' devices, so a
//! forged one may come from a plain member or a stranger, name another house,
//! be replayed, reach for fields its sender may not change, carry a time far
//! in the future to win every later edit, or be thousands of entries long.
//! None of them may change what the sender may not change, bring back a
//! deleted task, or hang the device.

mod people_rig;

use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const S: &str = "space-a";
const F: &str = "f1f1f1f1f1f1f1f1f1f1f1f1";
const A: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const L: &str = "c3c3c3c3c3c3c3c3c3c3c3c3";
const K: &str = "e5e5e5e5e5e5e5e5e5e5e5e5";
const X: &str = "9a9a9a9a9a9a9a9a9a9a9a9a";
const T0: i64 = 1_793_000_000_000;

fn iso(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let millis = ms.rem_euclid(1000);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // civil from days (Howard Hinnant)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{millis:03}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

fn house(r: &Rig) {
    let h = json!([{ "id": S, "founderId": F, "members": [
        { "deviceId": F, "role": "founder" }, { "deviceId": A, "role": "admin" },
        { "deviceId": L, "role": "Lehrer" }, { "deviceId": K, "role": "guest" },
    ] }, { "id": "space-b", "founderId": X, "members": [{ "deviceId": X, "role": "founder" }] }]);
    r.raw("aregoland_spaces", &json!(h.to_string()));
}

fn task(o: Value) -> Value {
    let mut t = json!({ "id": "t-1", "spaceId": S, "title": "Müll", "assignedTo": [K], "status": "open",
        "proofVisibility": "requester_and_assignee", "tags": [], "createdBy": F, "createdAt": iso(T0), "updatedAt": iso(T0 + 1000) });
    for (k, v) in o.as_object().unwrap() {
        t[k] = v.clone();
    }
    t
}

/// One op; the web's parts answer: `Date.parse` of a non-ISO text is `NaN`.
fn call(m: &mut AppModel, op: &str, args: Value, clock: i64, write: bool) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..20 {
        let mut q = Map::new();
        for (k, v) in args.as_object().unwrap() {
            q.insert(k.clone(), json!(v.to_string()));
        }
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!(clock.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else {
            return Ok(match v {
                Value::String(t) => serde_json::from_str(&t).unwrap(),
                other => other,
            });
        };
        for n in need.as_array().unwrap() {
            let a = match n["fn"].as_str().unwrap() {
                "dateParse" => Value::Null,
                "nextOccurrence" => Value::Null,
                other => panic!("asked {other}"),
            };
            answers.insert(n["key"].as_str().unwrap().into(), a);
        }
    }
    panic!("{op}: still asking");
}

fn apply(r: &mut Rig, raw: Value, sender: &str, clock: i64) -> bool {
    call(&mut r.m, "applyIncomingRoomTask", json!({ "spaceId": S, "raw": raw, "senderId": sender }), clock, true).unwrap() == json!(true)
}

fn tasks(r: &mut Rig) -> Vec<Value> {
    call(&mut r.m, "loadRoomTasks", json!({ "spaceId": S }), T0, false).unwrap().as_array().unwrap().clone()
}

fn setup() -> Rig {
    let r = rig();
    r.now.store(T0, Ordering::SeqCst);
    house(&r);
    r
}

/// A new task only from the founder or an admin of THIS house.
#[test]
fn a_forged_creator_is_refused() {
    let mut r = setup();
    for (sender, id) in [(L, "by-member"), (K, "by-guest"), (X, "by-stranger"), ("", "by-nobody")] {
        assert!(!apply(&mut r, task(json!({ "id": id, "createdBy": sender })), sender, T0), "{id}");
    }
    // The founder of another house is a stranger here.
    assert!(!apply(&mut r, task(json!({ "id": "by-other-founder", "createdBy": X })), X, T0));
    // A task that names another house, sent into this one.
    assert!(!apply(&mut r, task(json!({ "spaceId": "space-b" })), F, T0));
    assert!(tasks(&mut r).is_empty());
    assert!(apply(&mut r, task(json!({})), F, T0));
    assert_eq!(tasks(&mut r).len(), 1);
}

/// An assignee may complete, not rewrite; a creator not touch the reward.
#[test]
fn an_assignee_cannot_escalate() {
    let mut r = setup();
    assert!(apply(&mut r, task(json!({ "rewardPoints": 5, "recurrence": "FREQ=DAILY", "dueDate": "2026-11-10" })), F, T0));
    let base = json!({ "rewardPoints": 5, "recurrence": "FREQ=DAILY", "dueDate": "2026-11-10" });
    let with = |extra: Value| {
        let mut t = task(base.clone());
        for (k, v) in extra.as_object().unwrap() {
            t[k] = v.clone();
        }
        t
    };
    for (n, forged) in [
        ("title", json!({ "title": "gehackt" })),
        ("assignees", json!({ "assignedTo": [K, L] })),
        ("reward", json!({ "rewardPoints": 10000 })),
        ("back in time", json!({ "dueDate": "2026-11-01" })),
        ("public", json!({ "public": true })),
        ("creator", json!({ "createdBy": K })),
    ] {
        let mut t = with(forged);
        t["updatedAt"] = json!(iso(T0 + 60_000));
        assert!(!apply(&mut r, t, K, T0 + 60_000), "{n}");
    }
    let mut done = with(json!({ "status": "done", "dueDate": "2026-11-11" }));
    done["updatedAt"] = json!(iso(T0 + 60_000));
    assert!(apply(&mut r, done, K, T0 + 60_000));
    let t = &tasks(&mut r)[0];
    assert_eq!((t["title"].clone(), t["rewardPoints"].clone(), t["assignedTo"].clone()), (json!("Müll"), json!(5), json!([K])));
}

/// 4698 („Verschieben"): an assignee moves a one-off task to later — never
/// back and never off the calendar; a task without a date may get one.
#[test]
fn an_assignee_moves_a_task_only_later() {
    let mut r = setup();
    assert!(apply(&mut r, task(json!({ "dueDate": "2026-11-10" })), F, T0));
    let at = |due: Value, n: i64| {
        let mut t = task(json!({ "dueDate": due }));
        t["updatedAt"] = json!(iso(T0 + n * 60_000));
        t
    };
    assert!(!apply(&mut r, at(json!("2026-11-09"), 1), K, T0 + 60_000), "back in time");
    assert!(!apply(&mut r, at(json!(null), 2), K, T0 + 120_000), "cleared");
    assert!(apply(&mut r, at(json!("2026-11-12"), 3), K, T0 + 180_000), "later");
    assert_eq!(tasks(&mut r)[0]["dueDate"], json!("2026-11-12"));
    // Somebody neither creator nor assignee moves nothing.
    assert!(!apply(&mut r, at(json!("2026-11-20"), 4), L, T0 + 240_000), "a stranger");
}

/// The same packet again changes nothing; an older one never wins.
#[test]
fn a_replay_changes_nothing() {
    let mut r = setup();
    let first = task(json!({}));
    assert!(apply(&mut r, first.clone(), F, T0));
    let newer = task(json!({ "title": "neu", "updatedAt": iso(T0 + 60_000) }));
    assert!(apply(&mut r, newer.clone(), F, T0 + 60_000));
    for _ in 0..100 {
        assert!(!apply(&mut r, newer.clone(), F, T0 + 60_000));
        assert!(!apply(&mut r, first.clone(), F, T0 + 60_000));
    }
    assert_eq!(tasks(&mut r), vec![newer]);
    // A comment replayed 200 times is held once.
    let c = json!({ "id": "c-1", "roomTaskId": "t-1", "authorId": L, "text": "hallo", "createdAt": iso(T0) });
    for _ in 0..200 {
        assert_eq!(call(&mut r.m, "applyIncomingRoomTaskComment", json!({ "spaceId": S, "raw": c, "senderId": L }), T0, true).unwrap(), json!(true));
    }
    let comments = call(&mut r.m, "loadRoomTaskComments", json!({ "spaceId": S }), T0, false).unwrap();
    assert_eq!(comments.as_array().unwrap().len(), 1);
    // Somebody else's comment under the author's name is refused.
    let forged = json!({ "id": "c-2", "roomTaskId": "t-1", "authorId": L, "text": "nicht von mir", "createdAt": iso(T0) });
    assert_eq!(call(&mut r.m, "applyIncomingRoomTaskComment", json!({ "spaceId": S, "raw": forged, "senderId": K }), T0, true).unwrap(), json!(false));
}

/// Deletion wins over any later edit, and a member cannot delete what it did not make.
#[test]
fn deletion_wins_and_is_guarded() {
    let mut r = setup();
    assert!(apply(&mut r, task(json!({})), F, T0));
    let rm = |r: &mut Rig, sender: &str| call(&mut r.m, "applyIncomingRoomTaskRemove", json!({ "spaceId": S, "taskId": "t-1", "removedAt": iso(T0), "senderId": sender }), T0, true).unwrap();
    assert_eq!(rm(&mut r, L), json!(false));
    assert_eq!(rm(&mut r, X), json!(false));
    assert_eq!(tasks(&mut r).len(), 1);
    assert_eq!(rm(&mut r, A), json!(true));
    let later = task(json!({ "title": "zurück", "updatedAt": iso(T0 + 3_600_000) }));
    assert!(!apply(&mut r, later, F, T0 + 3_600_000));
    assert!(tasks(&mut r).is_empty());
}

/// A time far in the future is clamped to now + 5 minutes: it cannot win
/// every later edit.
#[test]
fn a_future_stamp_does_not_win_forever() {
    let mut r = setup();
    assert!(apply(&mut r, task(json!({ "title": "aus der Zukunft", "updatedAt": "2999-01-01T00:00:00.000Z" })), F, T0));
    assert_eq!(tasks(&mut r)[0]["updatedAt"], json!(iso(T0 + 300_000)));
    let honest = task(json!({ "title": "später ehrlich", "updatedAt": iso(T0 + 600_000) }));
    assert!(apply(&mut r, honest, A, T0 + 600_000));
    assert_eq!(tasks(&mut r)[0]["title"], json!("später ehrlich"));
}

/// Over-long input is refused; a full store and a flood of marks stay bounded.
#[test]
fn over_long_input_is_bounded() {
    let mut r = setup();
    let big = "T".repeat(64 * 1024);
    assert!(!apply(&mut r, task(json!({ "title": big })), F, T0));
    let many: Vec<String> = (0..100_000).map(|i| format!("m{i}")).collect();
    assert!(!apply(&mut r, task(json!({ "assignedTo": many })), F, T0));
    assert!(!apply(&mut r, task(json!({ "id": "x".repeat(201) })), F, T0));
    let long_text = "c".repeat(20_001);
    assert!(apply(&mut r, task(json!({})), F, T0));
    let c = json!({ "id": "c-1", "roomTaskId": "t-1", "authorId": L, "text": long_text, "createdAt": iso(T0) });
    assert_eq!(call(&mut r.m, "applyIncomingRoomTaskComment", json!({ "spaceId": S, "raw": c, "senderId": L }), T0, true).unwrap(), json!(false));
    // 5 000 tasks in the store: a packet is judged in bounded time.
    let stored: Vec<Value> = (0..5000).map(|i| task(json!({ "id": format!("s-{i}") }))).collect();
    r.raw(&format!("aregoland_room_tasks_{S}"), &json!(Value::Array(stored).to_string()));
    let t = Instant::now();
    assert!(apply(&mut r, task(json!({ "id": "s-4999", "title": "neu", "updatedAt": iso(T0 + 60_000) })), F, T0 + 60_000));
    assert!(t.elapsed() < Duration::from_secs(10), "took {:?}", t.elapsed());
}

/// A flood of removals of unknown tasks leaves 1 000 marks, the newest, in bounded time.
#[test]
fn a_flood_of_marks_stays_capped() {
    let mut r = setup();
    let t = Instant::now();
    for i in 0..1100 {
        call(&mut r.m, "applyIncomingRoomTaskRemove", json!({ "spaceId": S, "taskId": format!("gone-{i:04}"), "removedAt": iso(T0 + i), "senderId": F }), T0 + 2000, true).unwrap();
    }
    let marks: Value = serde_json::from_str(&r.committed(&format!("aregoland_room_task_tombstones_{S}")).unwrap()).unwrap();
    assert_eq!(marks.as_object().unwrap().len(), 1000);
    assert!(marks.get("gone-1099").is_some() && marks.get("gone-0000").is_none());
    assert!(t.elapsed() < Duration::from_secs(60), "took {:?}", t.elapsed());
}

/// A stored list the web could not read throws as the web threw; a store
/// that is no list reads as empty.
#[test]
fn a_broken_store_is_refused_not_half_read() {
    let mut r = setup();
    r.raw(&format!("aregoland_room_tasks_{S}"), &json!("[null]"));
    let e = call(&mut r.m, "applyIncomingRoomTask", json!({ "spaceId": S, "raw": task(json!({})), "senderId": F }), T0, true);
    assert!(matches!(e, Err(CoreError::Refused("people-type-error"))), "{e:?}");
    r.raw(&format!("aregoland_room_tasks_{S}"), &json!("kaputt"));
    assert!(tasks(&mut r).is_empty());
}

fn apply_as(r: &mut Rig, raw: Value, sender: &str, me: &str, clock: i64) -> bool {
    call(&mut r.m, "applyIncomingRoomTask", json!({ "spaceId": S, "raw": raw, "senderId": sender, "me": me }), clock, true).unwrap() == json!(true)
}

/// 4894 („Für alle im Haus sichtbar" off): a hidden task stays with its
/// creator and its people — another member's device neither keeps a new one
/// nor an older copy, and gets it back when it is made visible again.
#[test]
fn a_hidden_task_stays_with_its_people() {
    let mut r = setup();
    assert!(!apply_as(&mut r, task(json!({ "visibleToAll": false })), F, L, T0), "a member who is not its person");
    assert!(tasks(&mut r).is_empty());
    assert!(apply_as(&mut r, task(json!({ "visibleToAll": false })), F, K, T0), "its person");
    assert_eq!(tasks(&mut r).len(), 1);

    let mut r = setup();
    assert!(apply_as(&mut r, task(json!({})), F, L, T0));
    let mut shut = task(json!({ "visibleToAll": false, "title": "" }));
    shut["updatedAt"] = json!(iso(T0 + 60_000));
    assert!(apply_as(&mut r, shut, F, L, T0 + 60_000), "made hidden: the copy goes");
    assert!(tasks(&mut r).is_empty());
    let mut open = task(json!({ "visibleToAll": true }));
    open["updatedAt"] = json!(iso(T0 + 120_000));
    assert!(apply_as(&mut r, open, F, L, T0 + 120_000), "visible again: no deletion mark holds it off");
    assert_eq!(tasks(&mut r).len(), 1);
}

/// 4894: an assignee may not switch the visibility; broken new fields are refused whole.
#[test]
fn the_new_fields_are_checked() {
    let mut r = setup();
    assert!(apply(&mut r, task(json!({})), F, T0));
    let mut t = task(json!({ "visibleToAll": false }));
    t["updatedAt"] = json!(iso(T0 + 60_000));
    assert!(!apply(&mut r, t, K, T0 + 60_000), "an assignee hides it");
    for (n, bad) in [
        ("visibility", json!({ "visibleToAll": "nein" })),
        ("priority", json!({ "priority": 11 })),
        ("colour", json!({ "color": "x".repeat(65) })),
        ("reminders", json!({ "reminders": { "atMinutes": 540 } })),
        ("reminder time", json!({ "reminders": [{ "atMinutes": 5000 }] })),
        ("reminder lead", json!({ "reminders": [{ "leadDays": -1 }] })),
        ("many reminders", json!({ "reminders": vec![json!({ "atMinutes": 540 }); 21] })),
    ] {
        let mut t = task(json!({ "id": format!("bad-{n}") }));
        for (k, v) in bad.as_object().unwrap() {
            t[k] = v.clone();
        }
        assert!(!apply(&mut r, t, F, T0), "{n}");
    }
    let ok = task(json!({ "id": "good", "priority": 7, "color": "#2563EB", "visibleToAll": true,
        "reminders": [{ "atMinutes": 540, "channel": "push" }, { "atMinutes": 600, "leadDays": 1 }, { "atMinutes": 660, "onDate": "2026-12-24" }] }));
    assert!(apply(&mut r, ok, F, T0));
}

/// 4894: a hidden task goes whole to its creator and its people, the others get a stub.
#[test]
fn a_hidden_task_goes_only_to_its_people() {
    let mut r = setup();
    let out = call(&mut r.m, "roomTaskFanOut", json!({ "spaceId": S, "task": task(json!({ "visibleToAll": false })) }), T0, false).unwrap();
    assert_eq!(out, json!([{ "to": [F, K], "strip": false }, { "to": [A, L], "strip": true, "hide": true }]));
    let open = call(&mut r.m, "roomTaskFanOut", json!({ "spaceId": S, "task": task(json!({})) }), T0, false).unwrap();
    assert_eq!(open, json!([{ "to": [F, A, L, K], "strip": false }]));
}

/// 4894 („Erledigung muss ich bestätigen"): an assignee only reports; the
/// creator sets it done. A forged done or a series moved on is refused.
#[test]
fn an_assignee_only_reports_where_the_creator_confirms() {
    let mut r = setup();
    assert!(apply(&mut r, task(json!({ "requiresApproval": true, "status": "in_progress" })), F, T0));
    let at = |extra: Value, n: i64| {
        let mut t = task(json!({ "requiresApproval": true, "status": "in_progress" }));
        for (k, v) in extra.as_object().unwrap() {
            t[k] = v.clone();
        }
        t["updatedAt"] = json!(iso(T0 + n * 60_000));
        t
    };
    assert!(!apply(&mut r, at(json!({ "status": "done" }), 1), K, T0 + 60_000), "the assignee sets it done");
    assert!(!apply(&mut r, at(json!({ "requiresApproval": false }), 2), K, T0 + 120_000), "the assignee drops the confirmation");
    assert!(apply(&mut r, at(json!({ "reportedAt": iso(T0 + 180_000) }), 3), K, T0 + 180_000), "the assignee reports");
    assert_eq!(tasks(&mut r)[0]["reportedAt"], json!(iso(T0 + 180_000)));
    assert!(apply(&mut r, at(json!({ "status": "done" }), 4), F, T0 + 240_000), "the creator confirms");
    assert!(!apply(&mut r, task(json!({ "id": "bad", "reportedAt": 5 })), F, T0), "a report that is no time text");
}

/// 4894: the house tasks that remind me — mine to do, with reminder rows.
#[test]
fn the_reminder_items_are_the_ones_i_do() {
    let mut r = setup();
    let rows = json!([{ "atMinutes": 540 }]);
    assert!(apply(&mut r, task(json!({ "id": "mine", "reminders": rows, "dueDate": "2026-11-20" })), F, T0));
    assert!(apply(&mut r, task(json!({ "id": "plain", "dueDate": "2026-11-20" })), F, T0));
    assert!(apply(&mut r, task(json!({ "id": "theirs", "assignedTo": [L], "reminders": rows })), F, T0));
    let items = |r: &mut Rig, me: &str| call(&mut r.m, "roomTaskReminderItems", json!({ "spaceId": S, "me": me }), T0, false).unwrap();
    let k = items(&mut r, K);
    assert_eq!(k.as_array().unwrap().len(), 1, "{k}");
    assert_eq!((k[0]["id"].clone(), k[0]["status"].clone(), k[0]["dueDate"].clone()), (json!("room~space-a~mine"), json!("open"), json!("2026-11-20")));
    assert_eq!(items(&mut r, L).as_array().unwrap().len(), 1);
    assert!(items(&mut r, A).as_array().unwrap().is_empty(), "an admin who is nobody's person");
}

/// 4894: photo references and a sub-task's parent are checked whole.
#[test]
fn photos_and_sub_tasks_are_checked() {
    let mut r = setup();
    for (n, bad) in [
        ("photos no list", json!({ "photos": { "attachmentId": "p1", "mime": "image/jpeg" } })),
        ("photo without id", json!({ "photos": [{ "mime": "image/jpeg" }] })),
        ("photo mime", json!({ "photos": [{ "attachmentId": "p1", "mime": "x".repeat(101) }] })),
        ("many photos", json!({ "photos": vec![json!({ "attachmentId": "p1", "mime": "image/jpeg" }); 21] })),
        ("parent", json!({ "parentTaskId": 7 })),
    ] {
        let mut t = task(json!({ "id": format!("bad-{n}") }));
        for (k, v) in bad.as_object().unwrap() {
            t[k] = v.clone();
        }
        assert!(!apply(&mut r, t, F, T0), "{n}");
    }
    assert!(apply(&mut r, task(json!({ "id": "p", "photos": [{ "attachmentId": "p1", "mime": "image/jpeg" }] })), F, T0));
    assert!(apply(&mut r, task(json!({ "id": "c", "parentTaskId": "p" })), F, T0));
    let mut forged = task(json!({ "id": "c", "parentTaskId": "other" }));
    forged["updatedAt"] = json!(iso(T0 + 60_000));
    assert!(!apply(&mut r, forged, K, T0 + 60_000), "an assignee moves a sub-task");
}

/// 4699z (card 0.1.121): the house appointments that remind me — I made it or
/// am one of its people, with reminder rows —, each as the plan's appointment
/// (`space-<house>-<post>`); every other appointment and every deleted one is
/// named to cancel.
#[test]
fn the_event_reminders_are_the_ones_i_attend() {
    let mut r = setup();
    let rows = json!([{ "preset": "1h" }]);
    let post = |id: &str, extra: Value| {
        let mut p = json!({ "id": id, "badge": "event", "authorId": F, "title": id, "eventDate": "2026-12-24", "eventTime": "18:00" });
        for (k, v) in extra.as_object().unwrap() {
            p[k] = v.clone();
        }
        p
    };
    let h = json!([{ "id": S, "founderId": F, "members": [
        { "deviceId": F, "role": "founder" }, { "deviceId": L, "role": "Lehrer" }, { "deviceId": K, "role": "guest" },
    ], "posts": [
        post("fest", json!({ "people": [F, L], "reminders": rows })),
        post("ohne", json!({ "people": [F, L] })),
        post("fremd", json!({ "people": [F], "reminders": rows })),
        { "id": "news", "badge": "news", "title": "x" },
    ], "listDeletedIds": ["weg"] }]);
    r.raw("aregoland_spaces", &json!(h.to_string()));
    let items = |r: &mut Rig, me: &str| call(&mut r.m, "roomEventReminderItems", json!({ "spaceId": S, "me": me }), T0, false).unwrap();
    let l = items(&mut r, L);
    let ids = |v: &Value, k: &str| v[k].as_array().unwrap().iter().map(|x| if x.is_string() { x.as_str().unwrap().to_string() } else { x["id"].as_str().unwrap().to_string() }).collect::<Vec<_>>();
    assert_eq!(ids(&l, "remind"), vec!["space-space-a-fest"], "{l}");
    assert_eq!((l["remind"][0]["startTime"].clone(), l["remind"][0]["duration"].clone()), (json!("18:00"), json!("1h")));
    assert_eq!(ids(&l, "cancel"), vec!["space-space-a-ohne", "space-space-a-fremd", "space-space-a-weg"]);
    // The author is reminded of his own; a guest who is nobody's person is not.
    assert_eq!(ids(&items(&mut r, F), "remind"), vec!["space-space-a-fest", "space-space-a-fremd"]);
    assert!(items(&mut r, K)["remind"].as_array().unwrap().is_empty());
}
