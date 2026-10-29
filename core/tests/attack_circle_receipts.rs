//! Attacks on card 11's receipt queues (part `receipts`, 4001): what a
//! member's device sends reaches these rules as receipt ids (`pkt_ack`), as
//! the words of a group's history and as the ids its messages name — any
//! JSON, any length. None of it may clear, reopen or drop an entry it does
//! not name exactly, and a broken list is refused, never half-read.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use std::time::Instant;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: f64 = 1_792_584_000_000.0;
const DAY: f64 = 86_400_000.0;

fn model() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::default());
    let now = Arc::new(AtomicI64::new(NOW as i64));
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || now.load(Ordering::SeqCst)) };
    (AppModel::new(cx), store)
}

fn ask(m: &AppModel, q: Value) -> Result<Value, CoreError> {
    m.query(Card::Circle, json!({ "receipts": q }))
}

/// Asked again until every answer is there; `rule(fn, args)` answers.
fn asking(m: &AppModel, mut q: Value, rule: &dyn Fn(&str, &[Value]) -> Value) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..8 {
        q["answers"] = Value::Object(answers.clone());
        let d = ask(m, q.clone())?;
        let Some(need) = d.get("need") else { return Ok(d) };
        for n in need.as_array().unwrap() {
            let args: Vec<Value> = n["args"].as_array().unwrap().iter().map(|a| a.as_str().map_or(Value::Null, |t| serde_json::from_str(t).unwrap())).collect();
            answers.insert(n["key"].as_str().unwrap().into(), rule(n["fn"].as_str().unwrap(), &args));
        }
    }
    panic!("the core kept asking");
}

fn list(v: Value) -> String {
    v.to_string()
}

fn entries() -> String {
    list(json!([
        { "id": "p1", "groupId": "group-1", "_receipt": { "ackId": "ob-1", "sending": "circle:pinboard:p1", "triesUntil": NOW + DAY } },
        { "id": "p2", "groupId": "group-1", "_receipt": { "sending": "circle:pinboard:p2", "triesUntil": NOW - 1.0 } },
        { "id": "p3", "_receipt": { "ackId": "", "sending": "circle:pinboard:p3" } },
    ]))
}

#[test]
fn foreign_receipt_ids_clear_only_their_own_entry() {
    let (m, _) = model();
    // Every JSON shape a member could send — none names `ob-1` by `===`.
    let foreign = json!([null, true, 1, -0.0, "", " ob-1", "OB-1", "ob-1 ", ["ob-1"], { "ackId": "ob-1" }, "ob-1\u{0000}", "ob\u{2010}1"]);
    let d = ask(&m, json!({ "q": "remove", "items": entries(), "ackIds": foreign.to_string() })).unwrap();
    assert_eq!(d, json!({ "items": null, "n": 0 }));
    // The empty id an entry without a receipt holds is never matched.
    let d = ask(&m, json!({ "q": "remove", "items": entries(), "ackIds": json!(["", null]).to_string() })).unwrap();
    assert_eq!(d["n"], 0);
    let d = ask(&m, json!({ "q": "answered", "items": entries(), "ackIds": foreign.to_string() })).unwrap();
    assert_eq!(d, json!([]));
    // The real one clears exactly its entry and names exactly its record.
    let d = ask(&m, json!({ "q": "answered", "items": entries(), "ackIds": json!(["ob-1", "ob-1"]).to_string() })).unwrap();
    assert_eq!(d, json!([{ "sending": "circle:pinboard:p1", "receipt": "ob-1" }]));
    let d = ask(&m, json!({ "q": "remove", "items": entries(), "ackIds": json!(["ob-1"]).to_string() })).unwrap();
    assert_eq!(d["n"], 1);
    assert!(!d["items"].as_str().unwrap().contains("\"p1\""));
}

#[test]
fn over_long_receipt_lists_and_ids() {
    let (m, _) = model();
    let mut ids: Vec<Value> = (0..200_000).map(|i| json!(format!("ob-x{i}"))).collect();
    ids.push(json!("x".repeat(1 << 20)));
    ids.push(json!("ob-1"));
    let t = Instant::now();
    let d = ask(&m, json!({ "q": "remove", "items": entries(), "ackIds": Value::Array(ids).to_string() })).unwrap();
    assert_eq!(d["n"], 1);
    assert!(t.elapsed().as_secs() < 10, "200k receipt ids took {:?}", t.elapsed());
    // A megabyte-long entry goes through stamp and wire unchanged.
    let big = json!({ "id": "p", "text": "y".repeat(1 << 20) });
    let s = ask(&m, json!({ "q": "stamp", "item": big.to_string(), "kind": "group-area", "ack": "\"ob-9\"", "now": NOW })).unwrap();
    let w = ask(&m, json!({ "q": "wire", "item": s })).unwrap();
    assert_eq!(serde_json::from_str::<Value>(w.as_str().unwrap()).unwrap(), big);
}

#[test]
fn the_sent_form_never_carries_the_marks() {
    let (m, _) = model();
    for item in [json!({ "_receipt": { "ackId": "ob" }, "a": 1 }), json!([{ "_receipt": 1 }]), json!({ "_receipt": null }), json!("ab")] {
        let w = ask(&m, json!({ "q": "wire", "item": item.to_string() })).unwrap();
        let v: Value = serde_json::from_str(w.as_str().unwrap()).unwrap();
        assert!(v.get("_receipt").is_none(), "{item}");
    }
}

#[test]
fn broken_lists_and_foreign_rows_are_refused() {
    let (m, _) = model();
    for items in ["", "{", "{}", "\"x\"", "null", "1", "[1,]"] {
        assert!(ask(&m, json!({ "q": "remove", "items": items, "ackIds": "[\"ob-1\"]" })).is_err(), "{items:?}");
        assert!(ask(&m, json!({ "q": "deadlines", "items": items, "kind": "group-area", "now": NOW })).is_err(), "{items:?}");
    }
    assert!(ask(&m, json!({ "q": "remove", "items": "[]", "ackIds": "{\"0\":\"ob\"}" })).is_err());
    // Only the four circle rows have these queues.
    for kind in ["chat", "group-message", "", "group-area "] {
        assert!(ask(&m, json!({ "q": "deadlines", "items": "[]", "kind": kind, "now": NOW })).is_err(), "{kind:?}");
    }
    assert!(ask(&m, json!({ "q": "scan", "queue": "chat", "items": "[]" })).is_err());
    // A member of `null` read where the web code threw: refused as a TypeError.
    let r = ask(&m, json!({ "q": "scan", "queue": "pinboard", "items": "[null]" }));
    assert!(matches!(r, Err(CoreError::Refused("cooking-type-error"))), "{r:?}");
}

#[test]
fn a_foreign_counter_never_reopens_or_ends_more_than_it_names() {
    let (m, _) = model();
    // A counter stored as text or object is joined, not counted — and the cap test reads it as JavaScript does.
    let items = list(json!([{ "_receipt": { "ackId": "ob", "attempts": "1e9" } }, { "_receipt": { "ackId": "other", "attempts": 0 } }]));
    let d = ask(&m, json!({ "q": "bump", "items": items, "ackId": "ob", "kind": "group-area" })).unwrap();
    assert_eq!(d["attempts"], "1e91");
    assert_eq!(d["ends"], true);
    assert!(d["items"].as_str().unwrap().contains("\"other\",\"attempts\":0"));
    // Reopen asks only for entries whose trying ended, never for the others.
    let asked = std::cell::RefCell::new(Vec::new());
    let d = asking(&m, json!({ "q": "reopen", "items": entries(), "kind": "group-area", "now": NOW }), &|f, a| {
        asked.borrow_mut().push((f.to_string(), a.to_vec()));
        Value::Bool(true)
    })
    .unwrap();
    assert_eq!(d["n"], 1);
    assert_eq!(*asked.borrow(), vec![("pickItem".to_string(), vec![json!(1)])]);
}

fn world(store: &MemoryStore) {
    let put = |k: &str, v: Value| store.put(&LocalKey::known(k).unwrap(), v.to_string().as_bytes()).unwrap();
    put("aregoland_group_members", json!({ "group-1": [{ "deviceId": "me1", "role": "owner" }, { "deviceId": "a1", "role": "member" }] }));
    put("aregoland_group_meta", json!({ "group-1": { "id": "group-1", "name": "Eins" } }));
}

#[test]
fn the_sweep_binds_the_sender_of_a_word() {
    let (m, store) = model();
    world(&store);
    let invite = list(json!([{ "key": "inv", "evt": { "action": "group_announce", "groupId": "group-1", "ts": "2026-10-21T11:00:00.000Z" } }]));
    let sweep = |words: Value, same: bool| {
        let q = json!({ "q": "sweep", "queue": "timeline", "items": invite, "target": "a1", "now": NOW });
        asking(&m, q, &|f, _| match f {
            "groupWords" => words.clone(),
            "deliverySameAccount" => Value::Bool(same),
            "dateParse" => Value::Null,
            other => panic!("{other}"),
        })
        .unwrap()
    };
    // A word after the invitation from another device, from me, without a time, with a time as text: the invitation stays.
    let late = NOW;
    for words in [
        json!([{ "sender": "them", "senderDeviceId": "x9", "at": late }]),
        json!([{ "sender": "me", "senderDeviceId": "a1", "at": late }]),
        json!([{ "sender": "them", "senderDeviceId": "a1" }]),
        json!([{ "sender": "them", "senderDeviceId": "a1", "at": "9999999999999" }]),
        json!([{ "sender": "them", "senderDeviceId": ["a1"], "at": late }]),
        json!([]),
    ] {
        assert_eq!(sweep(words.clone(), false)["removed"], 0, "{words}");
    }
    // Only a word of a1 itself (or of its proven account) after the invitation settles it.
    assert_eq!(sweep(json!([{ "sender": "them", "senderDeviceId": "a1", "at": late }]), false)["removed"], 1);
    assert_eq!(sweep(json!([{ "sender": "them", "senderDeviceId": "a2", "at": late }]), true)["removed"], 1);
    // A word before it does not.
    assert_eq!(sweep(json!([{ "sender": "them", "senderDeviceId": "a1", "at": 1.0 }]), false)["removed"], 0);
    // A `null` word is a member of `null` read: refused, nothing dropped.
    let q = json!({ "q": "sweep", "queue": "timeline", "items": invite, "target": "a1", "now": NOW });
    let r = asking(&m, q, &|f, _| match f {
        "groupWords" => json!([null]),
        _ => Value::Bool(false),
    });
    assert!(matches!(r, Err(CoreError::Refused("cooking-type-error"))), "{r:?}");
}

#[test]
fn the_sweep_reads_the_device_before_an_identity_mark() {
    let (m, store) = model();
    world(&store);
    let items = list(json!([{ "id": "p", "groupId": "group-1", "_receipt": { "triesUntil": NOW + DAY } }]));
    let run = |target: &str| {
        asking(&m, json!({ "q": "sweep", "queue": "pinboard", "items": items, "target": target, "now": NOW }), &|_, _| Value::Bool(false)).unwrap()
    };
    assert_eq!(run("a1")["removed"], 0);
    assert_eq!(run("a1@me2")["removed"], 0);
    assert_eq!(run("me2@a1")["removed"], 1);
    assert_eq!(run("a1x")["removed"], 1);
    // A group id that is no text never reaches the member list as one.
    let odd = list(json!([{ "id": "p", "groupId": 5 }]));
    assert!(asking(&m, json!({ "q": "sweep", "queue": "pinboard", "items": odd, "target": "a1", "now": NOW }), &|_, _| Value::Bool(false)).is_err());
}

#[test]
fn a_message_settles_only_my_invitation_into_its_group() {
    let (m, _) = model();
    let items = list(json!([
        { "key": "1", "evt": { "action": "group_announce", "groupId": "group-1" } },
        { "key": "2", "evt": { "action": "group_announce", "groupId": 5 } },
        { "key": "3", "evt": { "action": "group_announce", "groupId": "group-1 " } },
        { "key": "4", "evt": { "action": "meta", "groupId": "group-1" } },
        { "key": "5", "evt": null },
    ]));
    let d = ask(&m, json!({ "q": "dropInvites", "items": items, "groupId": "group-1" })).unwrap();
    assert_eq!(d["n"], 1);
    let d = ask(&m, json!({ "q": "dropInvites", "items": items, "groupId": "5" })).unwrap();
    assert_eq!(d["n"], 0);
    assert!(d["items"].is_null());
}
