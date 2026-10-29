//! Attacks on the group attachments (card 11, `attachments` and
//! `attachmentHead`, 4006). The head of an attachment comes from another
//! member's device over the line — any JSON, any length — and the line lays a
//! buffer only for a head this reader passes. The queues and the orphan
//! record lie in the store, where a restored backup, a handover from another
//! version or a hand-edited store can put anything. They must give a clean
//! answer or JavaScript's own `TypeError` — never a panic, never a buffer for
//! a head that names more than it may.
//!
//! Binding: an attachment is admitted only from the line's peer (by
//! account), and only when that sender is a member of the container — the
//! group's member list, or a shared task's invited members and author. A
//! member of one group gets nothing into another; a stranger who names a
//! member's device as sender is not that member.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z
const DAY: i64 = 24 * 60 * 60 * 1000;
const ORPHANS: &str = "aregoland_attachment_orphans";
const QUEUE: &str = "aregoland_attachment_pending_me1:a1";
const ID: &str = "att-00000000000000000001";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    /// The web's answers: whose devices are one account, a task's allowed ids.
    same: Vec<(&'static str, &'static str)>,
    tasks: Value,
    asked: usize,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    Rig { m: AppModel::new(cx), store, same: Vec::new(), tasks: json!({}), asked: 0 }
}

fn head(over: Value) -> Value {
    let mut h = json!({ "_t": "attachment_start", "senderDeviceId": "a1", "attachmentId": ID, "mime": "image/jpeg", "groupId": "g1", "totalChunks": 3 });
    for (k, v) in over.as_object().unwrap() {
        if v.is_null() {
            h.as_object_mut().unwrap().remove(k);
        } else {
            h[k] = v.clone();
        }
    }
    h
}

impl Rig {
    fn answer(&mut self, n: &Value) -> Value {
        self.asked += 1;
        let args: Vec<Value> = n["args"].as_array().unwrap().iter().map(|a| a.as_str().map_or(Value::Null, |s| serde_json::from_str(s).unwrap())).collect();
        match n["fn"].as_str().unwrap() {
            "accountProven" => {
                let (a, b) = (args[0].as_str().unwrap_or(""), args[1].as_str().unwrap_or(""));
                json!(!a.is_empty() && (a == b || self.same.iter().any(|(x, y)| (*x == a && *y == b) || (*x == b && *y == a))))
            }
            "taskAllowed" => self.tasks.get(args[0].as_str().unwrap_or("")).cloned().unwrap_or(Value::Null),
            other => panic!("no rule {other}"),
        }
    }
    fn head_q(&mut self, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        for _ in 0..50 {
            body["answers"] = Value::Object(answers.clone());
            let d = self.m.query(Card::Circle, json!({ "attachmentHead": body.clone() }))?;
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        let a = self.answer(n);
                        answers.insert(n["key"].as_str().unwrap().to_string(), a);
                    }
                }
                None => return Ok(d),
            }
        }
        panic!("the core never stopped asking");
    }
    fn read(&mut self, text: &str) -> Value {
        let d = self.head_q(json!({ "q": "read", "head": text })).unwrap();
        serde_json::from_str(d.as_str().unwrap()).unwrap()
    }
    fn admit(&mut self, info: &Value, peer: Option<&str>) -> Result<bool, CoreError> {
        let d = self.head_q(json!({ "q": "admit", "info": info.to_string(), "peer": peer }))?;
        Ok(d.as_bool().unwrap())
    }
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Circle, json!({ "attachments": a }))
    }
    fn put(&self, key: &str, text: &str) {
        self.store.put(&LocalKey::known(key).unwrap(), text.as_bytes()).unwrap();
    }
    fn stored(&self, key: &str) -> Option<String> {
        self.store.get_committed(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn pending(&self) -> Value {
        let d = self.m.query(Card::Circle, json!({ "attachments": { "q": "pending", "room": "me1:a1" } })).unwrap();
        serde_json::from_str(d.as_str().unwrap()).unwrap()
    }
}

// ── the head: foreign and over-long input ──────────────────────────────────

#[test]
fn a_head_reads_only_in_its_form() {
    let mut r = rig();
    assert_eq!(r.read(&head(json!({})).to_string())["totalChunks"], json!(3));
    for bad in [
        json!({ "totalChunks": 4e9 }),
        json!({ "totalChunks": 601 }),
        json!({ "totalChunks": 0 }),
        json!({ "totalChunks": 2.5 }),
        json!({ "totalChunks": "3" }),
        json!({ "attachmentId": "att-0000000000000000000G" }),
        json!({ "attachmentId": "../../etc/passwd" }),
        json!({ "mime": "text/html; charset=utf-8" }),
        json!({ "mime": "image/svg+xml\u{0}" }),
        json!({ "scope": "house" }),
        json!({ "groupId": "" }),
        json!({ "senderDeviceId": "a1\u{1b}[2J" }),
    ] {
        assert_eq!(r.read(&head(bad.clone()).to_string()), Value::Null, "{bad}");
    }
    // Not an object at all.
    for text in ["null", "[]", "3", "\"attachment_start\"", "true", "{}", "[{\"_t\":\"attachment_start\"}]"] {
        assert_eq!(r.read(text), Value::Null, "{text}");
    }
}

#[test]
fn an_over_long_head_names_nothing_over_long() {
    let mut r = rig();
    let long = "x".repeat(201);
    for k in ["senderDeviceId", "groupId"] {
        assert_eq!(r.read(&head(json!({ k: long })).to_string()), Value::Null, "{k}");
    }
    assert_eq!(r.read(&head(json!({ "mime": format!("{}/b", "a".repeat(65)) })).to_string()), Value::Null);
    // A long receipt id is dropped, not the attachment: it goes unacknowledged.
    let h = r.read(&head(json!({ "_ob": long })).to_string());
    assert_eq!(h["attachmentId"], json!(ID));
    assert!(h.get("ob").is_none());
    // A megabyte of padding beside the fields is read past and not carried on.
    let h = r.read(&head(json!({ "pad": "z".repeat(1 << 20), "nested": [[[[[[[[[[[]]]]]]]]]]] })).to_string());
    let mut names: Vec<String> = h.as_object().unwrap().keys().cloned().collect();
    names.sort();
    assert_eq!(names, vec!["attachmentId", "groupId", "mime", "senderDeviceId", "totalChunks"]);
}

#[test]
fn a_head_never_takes_a_member_from_the_prototype() {
    let mut r = rig();
    let text = head(json!({})).to_string();
    let text = format!("{},\"__proto__\":{{\"scope\":\"task\",\"_ob\":\"ob\"}}}}", &text[..text.len() - 1]);
    let h = r.read(&text);
    assert!(h.get("scope").is_none() && h.get("ob").is_none(), "{h}");
    // A repeated member: the last one counts, as in JSON.parse.
    let text = head(json!({})).to_string();
    let text = format!("{},\"totalChunks\":9000}}", &text[..text.len() - 1]);
    assert_eq!(r.read(&text), Value::Null);
    // Deep nesting is no crash.
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    assert_eq!(r.read(&deep), Value::Null);
}

// ── the sender binding ──────────────────────────────────────────────────────

fn with_members(r: &Rig) {
    r.put("aregoland_group_members", &json!({ "g1": [{ "deviceId": "a1", "name": "A" }], "g2": [{ "deviceId": "b1", "name": "B" }] }).to_string());
}

#[test]
fn a_sender_must_be_the_lines_peer() {
    let mut r = rig();
    with_members(&r);
    let h = head(json!({}));
    assert!(r.admit(&h, Some("a1")).unwrap());
    // b1's line claims a1's device: not a1.
    assert!(!r.admit(&h, Some("b1")).unwrap());
    // No peer: nothing asked, nothing admitted.
    let before = r.asked;
    assert!(!r.admit(&h, None).unwrap());
    assert!(!r.admit(&h, Some("")).unwrap());
    assert_eq!(r.asked, before);
}

#[test]
fn a_member_of_one_group_gets_nothing_into_another() {
    let mut r = rig();
    with_members(&r);
    assert!(!r.admit(&head(json!({ "senderDeviceId": "b1" })), Some("b1")).unwrap());
    assert!(!r.admit(&head(json!({ "groupId": "g2" })), Some("a1")).unwrap());
    assert!(!r.admit(&head(json!({ "groupId": "nirgends" })), Some("a1")).unwrap());
    // A member's second device is admitted only when proven one account with it.
    assert!(!r.admit(&head(json!({ "senderDeviceId": "a2" })), Some("a2")).unwrap());
    r.same.push(("a1", "a2"));
    assert!(r.admit(&head(json!({ "senderDeviceId": "a2" })), Some("a2")).unwrap());
}

#[test]
fn a_task_proof_comes_only_from_its_people() {
    let mut r = rig();
    with_members(&r);
    r.tasks = json!({ "t1": ["b1", null, "c1"] });
    let task = |s: &str| head(json!({ "scope": "task", "groupId": "t1", "senderDeviceId": s }));
    assert!(r.admit(&task("b1"), Some("b1")).unwrap());
    assert!(r.admit(&task("c1"), Some("c1")).unwrap());
    // a1 is a member of g1, not of the task.
    assert!(!r.admit(&task("a1"), Some("a1")).unwrap());
    // A group's id under the task kind: the task store, not the group, answers.
    assert!(!r.admit(&head(json!({ "scope": "task", "groupId": "g1" })), Some("a1")).unwrap());
    // A task that is not here admits nobody.
    assert!(!r.admit(&head(json!({ "scope": "task", "groupId": "t9", "senderDeviceId": "b1" })), Some("b1")).unwrap());
}

#[test]
fn a_broken_member_list_is_javascripts_type_error() {
    let mut r = rig();
    r.put("aregoland_group_members", r#"{"g1":"kaputt"}"#);
    match r.admit(&head(json!({})), Some("a1")) {
        Err(CoreError::Refused(rule)) => assert!(rule.ends_with("type-error"), "{rule}"),
        other => panic!("{other:?}"),
    }
    // A broken store as a whole reads as no groups.
    r.put("aregoland_group_members", "kaputt");
    assert!(!r.admit(&head(json!({})), Some("a1")).unwrap());
    // The info itself: no object, no sender.
    match r.admit(&Value::Null, Some("a1")) {
        Err(CoreError::Refused(rule)) => assert!(rule.ends_with("type-error"), "{rule}"),
        other => panic!("{other:?}"),
    }
}

// ── the queue and the orphan record ─────────────────────────────────────────

#[test]
fn a_queue_holds_nothing_without_a_string_id() {
    let r = rig();
    r.put(QUEUE, &json!([ID, { "attachmentId": 5 }, null, [ID], { "attachmentId": { "x": 1 } }, { "__proto__": { "attachmentId": "att" } }, { "attachmentId": "\u{0}" }]).to_string());
    assert_eq!(r.pending(), json!([{ "attachmentId": ID }, { "attachmentId": "\u{0}" }]));
    for text in ["kaputt", "", "{\"attachmentId\":\"x\"}", "1e999", &"[".repeat(100_000)] {
        r.put(QUEUE, text);
        assert_eq!(r.pending(), json!([]), "{}", &text[..text.len().min(20)]);
    }
}

#[test]
fn a_full_queue_refuses_the_new_entry_not_the_oldest() {
    let mut r = rig();
    let all: Vec<Value> = (0..200).map(|k| json!({ "attachmentId": format!("att-{:020x}", 1000 + k) })).collect();
    r.put(QUEUE, &Value::Array(all.clone()).to_string());
    let item = json!({ "attachmentId": ID, "groupId": "g1" }).to_string();
    let d = r.act(json!({ "op": "add", "room": "me1:a1", "item": item, "stamped": item })).unwrap();
    assert_eq!(d, json!({ "ok": false, "told": false }));
    assert_eq!(r.pending(), Value::Array(all));
    // A missing item is the web's TypeError, nothing written.
    let before = r.stored(QUEUE);
    assert!(matches!(r.act(json!({ "op": "add", "room": "me1:a1", "item": "null", "stamped": "null" })), Err(CoreError::Refused(_))));
    assert_eq!(r.stored(QUEUE), before);
}

#[test]
fn an_orphan_falls_only_after_its_grace() {
    let mut r = rig();
    let orphan = |id: &str| json!([{ "id": id, "live": false }]).to_string();
    let run = |r: &mut Rig, listing: String, now: i64| -> Value {
        let d = r.act(json!({ "op": "orphans", "listing": listing, "now": now })).unwrap();
        serde_json::from_str(d.as_str().unwrap()).unwrap()
    };
    assert_eq!(run(&mut r, orphan(ID), NOW), json!([]));
    assert_eq!(run(&mut r, orphan(ID), NOW + 14 * DAY - 1), json!([]));
    assert_eq!(run(&mut r, orphan(ID), NOW + 14 * DAY), json!([ID]));
    // A stored stamp that is no number restarts the grace — it never dooms at once.
    for stamp in ["\"0\"", "null", "true", "[0]", "{\"a\":0}"] {
        r.put(ORPHANS, &format!("{{\"{ID}\":{stamp}}}"));
        assert_eq!(run(&mut r, orphan(ID), NOW), json!([]), "{stamp}");
    }
    // A living blob is never doomed, whatever the record says.
    r.put(ORPHANS, &format!("{{\"{ID}\":0}}"));
    assert_eq!(run(&mut r, json!([{ "id": ID, "live": true }]).to_string(), NOW), json!([]));
    // `__proto__` is never written as a member of the record.
    run(&mut r, orphan("__proto__"), NOW);
    assert_eq!(r.stored(ORPHANS).as_deref(), Some("{}"));
    // A listing that is no list is the web's TypeError.
    assert!(matches!(r.act(json!({ "op": "orphans", "listing": "{}", "now": NOW })), Err(CoreError::Refused(_))));
    assert!(matches!(r.act(json!({ "op": "orphans", "listing": "[null]", "now": NOW })), Err(CoreError::Refused(_))));
}
