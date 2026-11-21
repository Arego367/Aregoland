//! Attacks on the moments' own-device sync and sweep (card 11, `momentFeed`'s
//! sync, 4000d). The device sync is sealed with the account's secret, so its
//! sender is one of my devices — but a sibling on an old or broken app, or a
//! store left half written, must never widen a right, wipe a removal, or make
//! the sweep throw away a medium something still points at. Never a panic.
//!
//! Binding: a state from an own device never brings moderators where some
//! stand (the author's list only comes from the author, 11.27), never
//! replaces the claim or drops the removal line (1323r/u); the sweep reads
//! strictly — an unreadable feed or queue sweeps nothing; an orphan goes only
//! after 30 days WITHOUT a moment, never by the medium's age; the move of
//! inline bytes folds only an entry that is still unchanged.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z
const STAMP: &str = "2026-10-21T12:00:00.000Z";
const LATER: &str = "2026-10-21T13:00:00.000Z";
const EARLIER: &str = "2026-10-21T11:00:00.000Z";
const FEED: &str = "aregoland_moments";
const DAY: f64 = 24.0 * 60.0 * 60.0 * 1000.0;

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    Rig { m: AppModel::new(cx), store }
}

fn t(v: &Value) -> Value {
    Value::String(v.to_string())
}

impl Rig {
    fn query(&self, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Circle, json!({ "momentFeed": q }))
    }
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Circle, json!({ "momentFeed": a }))
    }
    fn put(&self, key: &str, text: &str) {
        self.store.put(&LocalKey::known(key).unwrap(), text.as_bytes()).unwrap();
    }
    fn feed(&self) -> Value {
        let raw = self.store.get_committed(&LocalKey::known(FEED).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap());
        serde_json::from_str(&raw.unwrap_or_else(|| "[]".into())).unwrap()
    }
    /// `applySyncedMoment` without bytes: the shape, then the merge.
    fn apply(&mut self, m: &Value) -> bool {
        let shaped = self.query(json!({ "q": "syncShape", "raw": t(m) })).unwrap();
        let Some(s) = shaped.as_str() else { return false };
        self.act(json!({ "op": "syncMerge", "incoming": s })).unwrap()["taken"] == json!(true)
    }
}

fn moment(id: &str, stamp: &str) -> Value {
    json!({ "id": id, "authorDeviceId": "ben", "authorName": "Ben", "text": "Hallo", "createdAt": STAMP, "updatedAt": stamp, "recipients": [{ "deviceId": "me" }] })
}

fn with(mut m: Value, k: &str, v: Value) -> Value {
    m[k] = v;
    m
}

#[test]
fn a_sibling_never_widens_the_moderation() {
    let mut r = rig();
    r.put(FEED, &json!([with(moment("m1", STAMP), "moderators", json!(["dora"]))]).to_string());
    // Newer, older: the list that stands stays — never replaced, never widened.
    assert!(r.apply(&with(with(moment("m1", LATER), "moderators", json!(["mallory", "dora"])), "text", json!("neu"))));
    assert_eq!(r.feed()[0]["moderators"], json!(["dora"]));
    assert_eq!(r.feed()[0]["text"], "neu");
    let older = with(with(moment("m1", EARLIER), "moderators", json!(["mallory"])), "hearts", json!([{ "deviceId": "ben", "at": STAMP }]));
    assert!(r.apply(&older));
    assert_eq!(r.feed()[0]["moderators"], json!(["dora"]));
    // Where none stand, the sibling's list comes — cleaned, deduplicated, capped.
    r.put(FEED, &json!([moment("m2", STAMP)]).to_string());
    let many: Vec<Value> = (0..100).map(|i| json!(format!("d{i}"))).chain([json!(5), json!(" "), json!("d1")]).collect();
    assert!(r.apply(&with(moment("m2", EARLIER), "moderators", json!(many))));
    let got = r.feed()[0]["moderators"].as_array().unwrap().clone();
    assert_eq!(got.len(), 32, "capped at 32");
    assert!(got.iter().all(Value::is_string));
}

#[test]
fn a_removal_line_and_a_claim_survive_every_later_state() {
    let mut r = rig();
    let removed = json!({ "id": "m1", "authorDeviceId": "ben", "authorName": "Ben", "text": "", "createdAt": STAMP, "updatedAt": STAMP, "recipients": [], "removedBy": { "name": "Dora", "at": STAMP } });
    r.put(FEED, &json!([removed, with(moment("m2", STAMP), "groupIdClaimed", json!("group-alpha"))]).to_string());
    let back = with(with(with(moment("m1", LATER), "text", json!("wieder da")), "mediaId", json!("mm-x")), "hearts", json!([{ "deviceId": "ben", "at": STAMP }]));
    r.apply(&back);
    let m1 = r.feed()[0].clone();
    assert_eq!(m1["text"], "", "the removal line keeps the content out");
    assert!(m1.get("mediaId").is_none() && m1.get("hearts").is_none());
    assert_eq!(m1["removedBy"]["name"], "Dora");
    // The claim that stands is not replaced by a sibling's.
    r.apply(&with(moment("m2", EARLIER), "groupIdClaimed", json!("group-zeta")));
    r.apply(&with(moment("m2", LATER), "groupIdClaimed", json!("group-zeta")));
    let m2 = r.feed().as_array().unwrap().iter().find(|m| m["id"] == "m2").unwrap().clone();
    assert_eq!(m2["groupIdClaimed"], "group-alpha");
}

#[test]
fn odd_and_over_long_states_are_refused_without_a_panic() {
    let r = rig();
    for raw in [json!(null), json!(5), json!("m1"), json!([]), json!({}), json!({ "id": "" }), with(moment("m1", STAMP), "recipients", json!("me")), with(moment("m1", STAMP), "text", json!(5)), with(moment("m1", STAMP), "updatedAt", json!(null)), with(moment("m1", STAMP), "authorDeviceId", json!({ "x": 1 }))] {
        assert_eq!(r.query(json!({ "q": "syncShape", "raw": t(&raw) })).unwrap(), Value::Null, "{raw}");
    }
    // A claim of any length or shape does not stay.
    let shaped = r.query(json!({ "q": "syncShape", "raw": t(&with(moment("m1", STAMP), "groupIdClaimed", json!("g".repeat(100_000)))) })).unwrap();
    let shaped: Value = serde_json::from_str(shaped.as_str().unwrap()).unwrap();
    assert!(shaped.get("groupIdClaimed").is_none());
    // Deep nesting is refused at the face or read as a value — never a panic.
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    let _ = r.query(json!({ "q": "syncShape", "raw": deep }));
    let _ = r.query(json!({ "q": "orphans", "refs": "[]", "meta": "[]", "seen": deep, "now": NOW }));
}

#[test]
fn an_unreadable_store_sweeps_nothing() {
    let mut r = rig();
    r.put(FEED, "{kaputt");
    assert!(matches!(r.query(json!({ "q": "refs" })), Err(CoreError::Refused("moment-syntax-error"))));
    // 4348c: the waiting posts are handed in by the web (the pot's) — what is
    // no list there references nothing; the old key per line is not read.
    r.put(FEED, "[]");
    r.put("aregoland_moments_pending_room-a", "{kaputt");
    assert!(r.query(json!({ "q": "refs", "pending": "{}" })).is_ok());
    // The recipient lists are not swept on an unreadable feed.
    r.put(FEED, "{kaputt");
    r.put("aregoland_moments_recipients", r#"{"rl-a":[{"deviceId":"me"}]}"#);
    assert!(r.act(json!({ "op": "sweepLists" })).is_err());
    let lists = r.store.get_committed(&LocalKey::known("aregoland_moments_recipients").unwrap()).unwrap().unwrap();
    assert_eq!(String::from_utf8(lists).unwrap(), r#"{"rl-a":[{"deviceId":"me"}]}"#);
    // No feed at all: nothing to tell „nothing read" from „nothing referenced".
    r.store.remove(&LocalKey::known(FEED).unwrap()).unwrap();
    r.store.remove(&LocalKey::known("aregoland_moments_pending_room-a").unwrap()).unwrap();
    assert_eq!(r.query(json!({ "q": "refs" })).unwrap()["hasSource"], json!(false));
}

#[test]
fn an_orphan_goes_only_after_thirty_days_without_a_moment() {
    let r = rig();
    let now = NOW as f64;
    let ask = |refs: Value, meta: Value, seen: Value| {
        let d = r.query(json!({ "q": "orphans", "refs": refs.to_string(), "meta": meta.to_string(), "seen": seen.to_string(), "now": now })).unwrap();
        (serde_json::from_str::<Value>(d["doomed"].as_str().unwrap()).unwrap(), serde_json::from_str::<Value>(d["next"].as_str().unwrap()).unwrap())
    };
    // First seen now: kept, marked — however old the medium itself is.
    let (doomed, next) = ask(json!(["mm-a"]), json!(["mm-a", "mm-a.s", "mm-b", "mm-b.s"]), json!({}));
    assert_eq!(doomed, json!([]));
    assert_eq!(next, json!({ "mm-b": NOW, "mm-b.s": NOW }));
    // A referenced one and its small version never go, whatever the marks say.
    let (doomed, _) = ask(json!(["mm-a"]), json!(["mm-a", "mm-a.s"]), json!({ "mm-a": 0, "mm-a.s": 0 }));
    assert_eq!(doomed, json!([]));
    // 29 days without a moment: still kept; 30: gone.
    let (doomed, _) = ask(json!([]), json!(["mm-b"]), json!({ "mm-b": now - 29.0 * DAY }));
    assert_eq!(doomed, json!([]));
    let (doomed, next) = ask(json!([]), json!(["mm-b"]), json!({ "mm-b": now - 30.0 * DAY }));
    assert_eq!(doomed, json!(["mm-b"]));
    assert_eq!(next, json!({}));
    // A mark that is no time keeps the medium; a number written as text counts as the web read it.
    let (doomed, _) = ask(json!([]), json!(["mm-c"]), json!({ "mm-c": "gestern" }));
    assert_eq!(doomed, json!([]));
    let (doomed, _) = ask(json!([]), json!(["mm-c"]), json!({ "mm-c": "0" }));
    assert_eq!(doomed, json!(["mm-c"]));
}

#[test]
fn the_move_folds_only_an_unchanged_entry() {
    let mut r = rig();
    let inline = with(moment("i1", STAMP), "photo", json!("data:image/jpeg;base64,AAAA"));
    r.put(FEED, &json!([inline, with(moment("i2", LATER), "photo", json!("data:image/jpeg;base64,BBBB"))]).to_string());
    let moved_i1 = with(moment("i1", STAMP), "mediaId", json!("mm-1"));
    // i2 changed meanwhile (its stamp is not the one the move started from).
    let moved_i2 = with(moment("i2", STAMP), "mediaId", json!("mm-2"));
    let moved = json!([["i1", moved_i1, STAMP], ["i2", moved_i2, STAMP]]);
    let d = r.act(json!({ "op": "migrateFold", "queue": null, "moved": moved.to_string() })).unwrap();
    assert_eq!(d["ok"], json!(true));
    assert_eq!(d["rest"], json!(true), "the changed entry still carries its bytes");
    let feed = r.feed();
    assert_eq!(feed[0]["mediaId"], "mm-1");
    assert!(feed[0].get("photo").is_none());
    assert_eq!(feed[1]["photo"], "data:image/jpeg;base64,BBBB");
    assert!(feed[1].get("mediaId").is_none());
}

/// 5195: an audio carries bytes like a photo or a video — the move folds it,
/// and an entry still holding its audio counts as rest.
#[test]
fn the_move_folds_an_audio_too() {
    let mut r = rig();
    let a1 = with(moment("a1", STAMP), "audio", json!("data:audio/ogg;base64,AAAA"));
    let a2 = with(moment("a2", LATER), "audio", json!("data:audio/ogg;base64,BBBB"));
    r.put(FEED, &json!([a1, a2]).to_string());
    let moved_a1 = with(with(moment("a1", STAMP), "mediaId", json!("mm-a1")), "mediaKind", json!("audio"));
    let moved = json!([["a1", moved_a1, STAMP]]);
    let d = r.act(json!({ "op": "migrateFold", "queue": null, "moved": moved.to_string() })).unwrap();
    assert_eq!(d["ok"], json!(true));
    assert_eq!(d["rest"], json!(true), "a2 still carries its audio");
    let feed = r.feed();
    assert_eq!(feed[0]["mediaId"], "mm-a1");
    assert_eq!(feed[0]["mediaKind"], "audio");
    assert!(feed[0].get("audio").is_none());
    assert_eq!(feed[1]["audio"], "data:audio/ogg;base64,BBBB");
}
