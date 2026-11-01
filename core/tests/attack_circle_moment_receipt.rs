//! Attacks on what other members send to the moments (card 11, `momentFeed`'s
//! receipt, 4000c). Every packet comes from another person's device: it may
//! name someone else as its author, carry the marks only I may set, bring
//! hearts and comments in a third person's name, be over-long or nested deep,
//! or try to remove a moment it has no right to. The door must refuse or strip
//! — never a panic, never a moment standing under a name it was not sent by.
//!
//! Binding: the author's account must be the line's (`accountProven`); a
//! heart, comment or removal binds the same way; a removal by the moderation
//! needs the author's list AND my mirror (11.27); a tombstone holds a late post
//! out.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z
const STAMP: &str = "2026-10-21T12:00:00.000Z";
const FEED: &str = "aregoland_moments";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    members: Value,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    Rig { m: AppModel::new(cx), store, members: json!({}) }
}

fn t(v: &Value) -> Value {
    Value::String(v.to_string())
}

impl Rig {
    fn answer(&self, n: &Value) -> Value {
        let args: Vec<Value> = n["args"].as_array().unwrap().iter().map(|a| a.as_str().map_or(Value::Null, |s| serde_json::from_str(s).unwrap())).collect();
        let s = |i: usize| args[i].as_str().unwrap_or("").to_string();
        match n["fn"].as_str().unwrap() {
            // One device per account here: proof is equality.
            "accountProven" => json!(!s(0).is_empty() && s(0) == s(1)),
            "ownDevice" => json!(s(0) == "me"),
            "knownSender" => json!(["ben", "cara", "dora"].contains(&s(0).as_str())),
            "groupMembers" => self.members.get(s(0)).cloned().unwrap_or(json!([])),
            "handedOver" => json!([]),
            "founderAnchor" => Value::Null,
            "founderActor" => json!(false),
            "dateParse" => Value::Null,
            other => panic!("no rule {other}"),
        }
    }
    fn run(&mut self, act: bool, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        for _ in 0..50 {
            body["answers"] = Value::Object(answers.clone());
            let d = if act { self.m.act(Card::Circle, json!({ "momentFeed": body.clone() }))? } else { self.m.query(Card::Circle, json!({ "momentFeed": body.clone() }))? };
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        answers.insert(n["key"].as_str().unwrap().to_string(), self.answer(n));
                    }
                }
                None => return Ok(d),
            }
        }
        panic!("the core never stopped asking");
    }
    fn put(&self, key: &str, text: &str) {
        self.store.put(&LocalKey::known(key).unwrap(), text.as_bytes()).unwrap();
    }
    fn feed(&self) -> Value {
        let raw = self.store.get_committed(&LocalKey::known(FEED).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
        serde_json::from_str(&raw.unwrap_or_else(|| "[]".into())).unwrap()
    }
    /// The door and, if it lets the packet in, the merge — as `applyReceivedMoment` without media.
    fn receive(&mut self, moment: &Value, peer: &str) -> bool {
        let d = self.run(true, json!({ "op": "door", "incoming": t(moment), "peer": t(&json!(peer)) })).unwrap();
        let Some(v) = d["vetted"].as_str() else { return false };
        let m = self.run(true, json!({ "op": "merge", "vetted": v, "brings": d["brings"], "small": false })).unwrap();
        m["taken"] == json!(true)
    }
}

fn moment(id: &str, author: &str) -> Value {
    json!({ "id": id, "authorDeviceId": author, "authorName": author, "text": "Hallo", "createdAt": STAMP, "updatedAt": STAMP, "recipients": [{ "deviceId": "me" }] })
}

fn with(mut m: Value, k: &str, v: Value) -> Value {
    m[k] = v;
    m
}

#[test]
fn nobody_posts_in_another_name() {
    let mut r = rig();
    assert!(!r.receive(&moment("m1", "ben"), "mallory"), "the line is not the author's");
    assert!(!r.receive(&moment("m1", "ben"), ""), "no line");
    assert!(r.receive(&moment("m1", "ben"), "ben"));
    // A newer state of Ben's moment from someone else is refused too.
    let later = with(with(moment("m1", "ben"), "updatedAt", json!("2026-10-21T13:00:00.000Z")), "text", json!("übernommen"));
    assert!(!r.receive(&later, "mallory"));
    assert_eq!(r.feed()[0]["text"], "Hallo");
}

#[test]
fn the_marks_only_i_set_never_come_from_a_packet() {
    let mut r = rig();
    let m = json!({
        "id": "m2", "authorDeviceId": "ben", "authorName": "Ben", "text": "x", "createdAt": STAMP, "updatedAt": STAMP,
        "recipients": [{ "deviceId": "me" }], "removedBy": { "name": "X" }, "groupIdVetted": true, "groupIdClaimed": "group-x",
        "mediaId": "mm-foreign", "mediaKind": "video", "mediaWaiting": { "asked": true }, "mediaSmall": true, "__proto__": { "a": 1 },
        "groupId": "group-a",
    });
    assert!(r.receive(&m, "ben"));
    let stored = &r.feed()[0];
    for k in ["removedBy", "groupIdVetted", "mediaId", "mediaKind", "mediaWaiting", "mediaSmall", "__proto__", "groupId"] {
        assert!(stored.get(k).is_none(), "{k} came through: {stored}");
    }
    assert_eq!(stored["groupIdClaimed"], "group-a", "the claim is kept for later vetting, not the sender's");
}

#[test]
fn a_packet_speaks_only_for_its_sender() {
    let mut r = rig();
    let m = with(
        with(moment("m3", "ben"), "hearts", json!([{ "deviceId": "ben", "at": STAMP }, { "deviceId": "cara", "at": STAMP }])),
        "comments",
        json!([{ "id": "c1", "authorDeviceId": "cara", "text": "von Cara?", "createdAt": STAMP }, { "id": "c2", "authorDeviceId": "ben", "text": "von Ben", "createdAt": STAMP }]),
    );
    assert!(r.receive(&m, "ben"));
    let stored = &r.feed()[0];
    assert_eq!(stored["hearts"].as_array().unwrap().len(), 1);
    assert_eq!(stored["hearts"][0]["deviceId"], "ben");
    assert_eq!(stored["comments"].as_array().unwrap().len(), 1);
    assert_eq!(stored["comments"][0]["authorDeviceId"], "ben");
}

#[test]
fn over_long_and_deep_packets_are_refused_without_a_panic() {
    let mut r = rig();
    for m in [
        with(moment("m4", "ben"), "text", json!("x".repeat(5_001))),
        with(moment("i".repeat(201).as_str(), "ben"), "id", json!("i".repeat(201))),
        with(moment("m4", "ben"), "authorName", json!("n".repeat(201))),
        with(moment("m4", "ben"), "recipients", Value::Array((0..501).map(|i| json!({ "deviceId": format!("d{i}") })).collect())),
        with(moment("m4", "ben"), "photo", json!("javascript:alert(1)")),
        with(moment("m4", "ben"), "createdAt", json!("x".repeat(41))),
        with(moment("m4", "ben"), "recipients", json!([{ "deviceId": "someone-else" }])),
    ] {
        assert!(!r.receive(&m, "ben"), "{}", &m.to_string()[..80.min(m.to_string().len())]);
    }
    // Nested 100,000 deep: the door reads it, never overflows.
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    let mut text = moment("m5", "ben").to_string();
    text.insert_str(text.len() - 1, &format!(",\"tags\":{deep}"));
    // Too deep for the reader: refused as malformed, nothing written (V8 cannot even stringify it).
    let before = r.feed();
    assert!(r.run(true, json!({ "op": "door", "incoming": text, "peer": t(&json!("ben")) })).is_err());
    assert_eq!(r.feed(), before);
    // A reaction list flood is cut at 1,000 (finding: a new moment keeps the
    // sender's doubles — only a later merge folds them per person).
    let hearts: Vec<Value> = (0..5_000).map(|_| json!({ "deviceId": "ben", "at": STAMP })).collect();
    assert!(r.receive(&with(moment("m6", "ben"), "hearts", Value::Array(hearts)), "ben"));
    assert_eq!(r.feed()[0]["hearts"].as_array().unwrap().len(), 1_000);
}

#[test]
fn reactions_bind_to_the_sender_and_the_moment() {
    let mut r = rig();
    r.put(FEED, &json!([moment("a1", "ben"), with(with(moment("a2", "ben"), "text", json!("")), "removedBy", json!({ "name": "Dora", "at": STAMP }))]).to_string());
    let react = |who: &str, id: &str| json!({ "_t": "moment_react", "momentId": id, "deviceId": who, "name": who, "on": true, "at": STAMP });
    let go = |r: &mut Rig, msg: Value, peer: &str| r.run(true, json!({ "op": "react", "msg": t(&msg), "peer": t(&json!(peer)), "comment": false })).unwrap()["taken"] == json!(true);
    assert!(!go(&mut r, react("cara", "a1"), "mallory"), "a heart in another name");
    assert!(!go(&mut r, react("mallory", "a1"), "mallory"), "someone who is no recipient, author or member");
    assert!(!go(&mut r, react("ben", "a2"), "ben"), "a removed moment takes nothing");
    assert!(go(&mut r, react("ben", "a1"), "ben"));
    let comment = |who: &str, text: &str| json!({ "_t": "moment_comment", "momentId": "a1", "comment": { "id": "k1", "authorDeviceId": who, "text": text, "createdAt": STAMP } });
    let say = |r: &mut Rig, msg: Value, peer: &str| r.run(true, json!({ "op": "react", "msg": t(&msg), "peer": t(&json!(peer)), "comment": true })).unwrap()["taken"] == json!(true);
    assert!(!say(&mut r, comment("ben", "Hallo"), "mallory"));
    assert!(!say(&mut r, comment("ben", &"x".repeat(2_001)), "ben"));
    assert!(!say(&mut r, comment("ben", "   "), "ben"));
    assert!(say(&mut r, comment("ben", "Hallo"), "ben"));
}

#[test]
fn removal_needs_the_author_or_the_moderation() {
    let mut r = rig();
    r.members = json!({ "group-a": [{ "deviceId": "dora", "displayName": "dora-not-a-device", "role": "owner" }, { "deviceId": "mallory", "displayName": "Mallory", "role": "member" }] });
    let vetted = |id: &str, author: &str, mods: Value| {
        let mut m = moment(id, author);
        m["groupId"] = json!("group-a");
        m["groupIdVetted"] = json!(true);
        m["moderators"] = mods;
        m
    };
    r.put(FEED, &json!([vetted("v1", "ben", json!(["dora"])), vetted("v2", "me", json!(["dora"])), vetted("v3", "ben", json!(["mallory"]))]).to_string());
    let revoke = |r: &mut Rig, id: &str, author: &str, by: Option<&str>, peer: &str| {
        let mut msg = json!({ "_t": "moment_revoke", "momentId": id, "authorDeviceId": author });
        if let Some(b) = by {
            msg["removedBy"] = json!({ "name": b });
        }
        r.run(true, json!({ "op": "revoke", "msg": t(&msg), "peer": t(&json!(peer)) })).unwrap()
    };
    assert_eq!(revoke(&mut r, "v1", "ben", None, "mallory")["taken"], json!(false), "only the author's line");
    assert_eq!(revoke(&mut r, "v1", "mallory", None, "mallory")["taken"], json!(false), "only the stored author");
    assert_eq!(revoke(&mut r, "v3", "ben", Some("Mallory"), "mallory")["taken"], json!(false), "named by the author, but no owner in my mirror");
    assert_eq!(revoke(&mut r, "v1", "ben", Some("Dora"), "mallory")["taken"], json!(false), "an owner the author did not name");
    // The founder at my own moment: the line, with a name that is never a device id.
    let d = revoke(&mut r, "v2", "me", Some("ab12cd34ef56"), "dora");
    assert_eq!(d["taken"], json!(true));
    assert_eq!(serde_json::from_str::<Value>(d["byName"].as_str().unwrap()).unwrap(), "dora-not-a-device");
    assert_eq!(revoke(&mut r, "v1", "ben", Some("Dora"), "dora")["taken"], json!(true));
    assert!(r.feed().as_array().unwrap().iter().all(|m| m["id"] != "v1"));
    // A late post of a removed moment stays out.
    assert!(!r.receive(&vetted("v1", "ben", json!([])), "ben"));
}

#[test]
fn odd_shapes_are_refused() {
    let mut r = rig();
    for a in [
        json!({ "momentFeed": { "op": "door", "incoming": 5 } }),
        json!({ "momentFeed": { "op": "merge", "vetted": "{}" } }),
        json!({ "momentFeed": { "op": "react", "msg": "{", "comment": false } }),
        json!({ "momentFeed": { "op": "ask", "id": "\"x\"" } }),
    ] {
        assert!(r.m.act(Card::Circle, a.clone()).is_err(), "{a}");
    }
    assert!(r.m.query(Card::Circle, json!({ "momentFeed": { "q": "cold", "comment": "no" } })).is_err());
    assert_eq!(r.run(false, json!({ "q": "covered", "incoming": "5" })).unwrap(), json!(false));
    assert_eq!(r.run(true, json!({ "op": "door" })).unwrap()["taken"], json!(false), "nothing came");
}

/// 4222f: every refusal of the door names its exit, so a report can tell a
/// moment deleted here (never comes in) from a sender not bound yet (may turn).
#[test]
fn every_refusal_names_its_exit() {
    let mut r = rig();
    let exit = |r: &mut Rig, m: &Value, peer: &str| -> Value {
        let d = r.run(true, json!({ "op": "door", "incoming": t(m), "peer": t(&json!(peer)) })).unwrap();
        assert_eq!(d["taken"], json!(false), "refused: {d}");
        d["exit"].clone()
    };
    assert_eq!(exit(&mut r, &with(moment("x1", "ben"), "text", json!(5)), "ben"), "malformed");
    assert_eq!(exit(&mut r, &moment("x1", "ben"), "mallory"), "unbound");
    assert_eq!(exit(&mut r, &with(moment("x1", "ben"), "recipients", json!([{ "deviceId": "someone-else" }])), "ben"), "notMine");
    assert_eq!(exit(&mut r, &moment("x1", "eve"), "eve"), "unknownSender", "a stranger outside a vetted group");
    // Removed here: its trace holds every later copy back.
    r.put("aregoland_moments_removed", &json!({ "x2": { "at": NOW as f64 } }).to_string());
    assert_eq!(exit(&mut r, &moment("x2", "ben"), "ben"), "tombstoned");
    // Already here in the same state: not new.
    assert!(r.receive(&moment("x3", "ben"), "ben"));
    assert_eq!(exit(&mut r, &moment("x3", "ben"), "ben"), "older");
    // A packet it takes carries no exit.
    let d = r.run(true, json!({ "op": "door", "incoming": t(&moment("x4", "ben")), "peer": t(&json!("ben")) })).unwrap();
    assert!(d.get("exit").is_none() && d["vetted"].is_string(), "{d}");
}
