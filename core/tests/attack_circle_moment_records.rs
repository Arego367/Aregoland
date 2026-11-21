//! Attacks on the moments' records of this device (card 11, `momentView`,
//! `momentLabels`, `momentKeep`, 4000a). No other person writes these
//! records — but a restored backup, a handover from another version or a
//! hand-edited store can put anything in them, and a backup item can try to
//! file a cold moment under another moment's id. Deeply nested or over-long
//! stored texts, members named like JavaScript's prototype, lone surrogates,
//! numbers at the edges and wrong types must give the defaults or a clean
//! record — never a panic, never a medium sent up that lies in the own cloud.
//!
//! Sender binding here is the backup item's name: a cold moment restores only
//! under the id its item is named after (`archiveRestore`).

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z
const HIDDEN: &str = "aregoland_moments_hidden";
const OTD_HIDDEN: &str = "aregoland_moments_on_this_day_hidden";
const LABELS: &str = "aregoland_moments_labels";
const RULE: &str = "aregoland_moments_keep_rule";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) };
    Rig { m: AppModel::new(cx), store }
}

impl Rig {
    fn run(&mut self, part: &str, act: bool, mut body: Value) -> Result<Value, CoreError> {
        let mut answers = Map::new();
        for _ in 0..50 {
            body["answers"] = Value::Object(answers.clone());
            let d = if act { self.m.act(Card::Circle, json!({ part: body.clone() }))? } else { self.m.query(Card::Circle, json!({ part: body.clone() }))? };
            match d.get("need") {
                Some(need) => {
                    for n in need.as_array().unwrap() {
                        let arg: Option<String> = n["args"][0].as_str().and_then(|t| serde_json::from_str(t).ok());
                        let v = arg.as_deref().and_then(parse_iso).map(|ms| json!(ms)).unwrap_or(Value::Null);
                        answers.insert(n["key"].as_str().unwrap().to_string(), v);
                    }
                }
                None => return Ok(d),
            }
        }
        panic!("the core never stopped asking");
    }
    fn read(&self, part: &str, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::Circle, json!({ part: q }))
    }
    fn put(&self, key: &str, text: &str) {
        self.store.put(&LocalKey::known(key).unwrap(), text.as_bytes()).unwrap();
    }
    fn stored(&self, key: &str) -> Option<String> {
        self.store.get_committed(&LocalKey::known(key).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn labels(&mut self) -> Value {
        let t = self.run("momentLabels", false, json!({ "q": "state" })).unwrap();
        serde_json::from_str(t.as_str().unwrap()).unwrap()
    }
    fn rule(&self) -> Value {
        serde_json::from_str(self.read("momentKeep", json!({ "q": "rule" })).unwrap().as_str().unwrap()).unwrap()
    }
}

fn deep(n: usize) -> String {
    format!("{}{}", "[".repeat(n), "]".repeat(n))
}

fn deep_obj(n: usize) -> String {
    format!("{}1{}", r#"{"a":"#.repeat(n), "}".repeat(n))
}

/// Stored texts nested far deeper than any record: every reader gives its
/// default, nothing panics, the stack holds.
#[test]
fn deeply_nested_stored_texts_read_as_nothing() {
    let mut r = rig();
    for text in [deep(100_000), deep_obj(100_000), format!(r#"{{"people":{},"periods":[]}}"#, deep(50_000))] {
        for key in [HIDDEN, OTD_HIDDEN, LABELS, RULE] {
            r.put(key, &text);
        }
        let hidden = r.read("momentView", json!({ "q": "hidden" })).unwrap();
        assert_eq!(hidden, json!(r#"{"people":[],"periods":[]}"#));
        assert_eq!(r.read("momentView", json!({ "q": "onThisDayHidden" })).unwrap(), json!("[]"));
        assert_eq!(r.labels(), json!({ "v": 1, "moments": {}, "albums": [], "tags": [] }));
        assert_eq!(r.rule()["mode"], "all");
    }
}

/// Over-long names and tags are cut to 60 UTF-16 units on the way in; an
/// over-long stored tag is read (it was written by this device) but never
/// grows the record further.
#[test]
fn over_long_labels_are_cut() {
    let mut r = rig();
    let long = "x".repeat(600_000);
    let d = r.run("momentLabels", true, json!({ "op": "addTag", "ids": "[\"m1\"]", "tag": Value::String(long.clone()).to_string() })).unwrap();
    assert_eq!(d["ok"], true);
    let st = r.labels();
    assert_eq!(st["moments"]["m1"]["tags"][0].as_str().unwrap().encode_utf16().count(), 60);
    let d = r.run("momentLabels", true, json!({ "op": "createAlbum", "name": Value::String("é".repeat(1000)).to_string(), "ids": "[\"m2\"]", "now": "\"2026-10-21T12:00:00.000Z\"" })).unwrap();
    let album: Value = serde_json::from_str(d["album"].as_str().unwrap()).unwrap();
    assert_eq!(album["name"].as_str().unwrap().encode_utf16().count(), 60);
    // A cut in the middle of a surrogate pair leaves no broken pair behind it.
    let d = r.run("momentLabels", true, json!({ "op": "addTag", "ids": "[\"m3\"]", "tag": Value::String("😀".repeat(100)).to_string() })).unwrap();
    assert_eq!(d["ok"], true);
    assert!(r.stored(LABELS).unwrap().len() < 2_000);
}

/// Members named like JavaScript's prototype are plain names: they neither
/// vanish nor change what other moments or groups read.
#[test]
fn prototype_names_are_plain_members() {
    let mut r = rig();
    r.put(LABELS, r#"{"moments":{"__proto__":{"tags":["Gift"]},"constructor":{"tags":["Bau"]},"m1":{"tags":["Echt"]}},"albums":[],"tags":[]}"#);
    let st = r.labels();
    assert_eq!(st["moments"]["m1"]["tags"], json!(["Echt"]));
    assert_eq!(st["moments"]["constructor"]["tags"], json!(["Bau"]));
    r.put(RULE, r#"{"mode":"age","freeGb":2,"age":"1y","groups":{"__proto__":"never","toString":"3m","g":"1y"}}"#);
    let rule = r.rule();
    assert_eq!(rule["groups"]["g"], "1y");
    assert_eq!(rule["groups"]["toString"], "3m");
    // A candidate in group `toString` follows that group's own choice, nothing inherited.
    let cands = json!([{ "mediaId": "a", "createdAt": "2026-06-01T12:00:00.000Z", "groupId": "toString", "bytes": 1 }]).to_string();
    let due = r.run("momentKeep", false, json!({ "q": "due", "candidates": cands, "rule": rule.to_string(), "now": NOW.to_string(), "free": null })).unwrap();
    assert_eq!(due, json!("[\"a\"]"));
}

/// Lone surrogates and other odd strings compare without a panic.
#[test]
fn lone_surrogates_do_not_break_the_compare() {
    let mut r = rig();
    for tag in [r#""\ud800""#, r#""\udfff x""#, r#""İ""#, r#""ß""#] {
        let d = r.run("momentLabels", true, json!({ "op": "addTag", "ids": "[\"m1\"]", "tag": tag })).unwrap();
        assert_eq!(d["ok"], true);
        let d = r.run("momentLabels", true, json!({ "op": "removeTag", "momentId": "\"m1\"", "tag": tag })).unwrap();
        assert_eq!(d["ok"], true);
    }
    let d = r.run("momentView", true, json!({ "op": "hideOnThisDay", "entry": r#"{"kind":"album","name":"\ud800"}"# })).unwrap();
    assert_eq!(d["ok"], true);
}

/// Numbers at the edges: the space rule never loops, never panics.
#[test]
fn edge_numbers_in_the_keep_rule() {
    let mut r = rig();
    let cands: Vec<Value> = (0..2_000).map(|i| json!({ "mediaId": format!("m{i}"), "createdAt": "2026-01-01T00:00:00.000Z", "bytes": -1e308 })).collect();
    for free in ["0", "-1e308", "1e308", "NaN", "Infinity", "-Infinity"] {
        for gb in ["1e308", "-5", "\"x\"", "null"] {
            let rule = format!(r#"{{"mode":"space","freeGb":{gb},"age":"1y","groups":{{}}}}"#);
            let due = r.run("momentKeep", false, json!({ "q": "due", "candidates": Value::Array(cands.clone()).to_string(), "rule": rule, "now": NOW.to_string(), "free": free })).unwrap();
            let list: Vec<Value> = serde_json::from_str(due.as_str().unwrap()).unwrap();
            assert!(list.len() <= cands.len());
        }
    }
    // A stored rule with freeGb outside the four choices falls back to 2.
    r.put(RULE, r#"{"mode":"space","freeGb":1e308,"age":"1y","groups":{}}"#);
    assert_eq!(r.rule()["freeGb"], 2);
}

/// A stored round with a flood of items or foreign years says nothing wrong
/// and keeps nothing it was not asked to.
#[test]
fn foreign_rounds() {
    let r = rig();
    let items: Vec<Value> = (0..50_000).map(|i| json!({ "mediaId": format!("m{i}"), "year": 2000 + (i % 30) })).collect();
    let flag = json!({ "day": "2026-11-01", "items": items, "kept": [2001] }).to_string();
    let round = r.read("momentKeep", json!({ "q": "round", "flag": flag })).unwrap();
    let notice: Value = serde_json::from_str(r.read("momentKeep", json!({ "q": "notice", "round": round })).unwrap().as_str().unwrap()).unwrap();
    let years = notice["years"].as_array().unwrap();
    assert_eq!(years.len(), 29);
    assert!(years.iter().all(|y| y["year"] != 2001));
    for flag in ["5", "\"x\"", "[]", r#"{"day":"2026-11-01"}"#, r#"{"items":[]}"#, &deep(100_000)] {
        assert_eq!(r.read("momentKeep", json!({ "q": "round", "flag": flag })).unwrap_or(Value::Null), Value::Null, "{flag}");
    }
}

/// Sender binding of the cold archive: a backup item restores a moment only
/// under the id its name carries.
#[test]
fn a_backup_item_cannot_file_another_moment() {
    let r = rig();
    let restore = |item: &str, body: &str| r.read("momentKeep", json!({ "q": "archiveRestore", "itemId": item, "parsed": body })).unwrap() == json!(true);
    assert!(restore("ma-m1", r#"{"id":"m1"}"#));
    assert!(!restore("ma-m1", r#"{"id":"m2"}"#));
    assert!(!restore("ma-m1", r#"{"id":"m1 "}"#));
    assert!(!restore("ma-m1", r#"{"id":["m1"]}"#));
    assert!(!restore("ma-", r#"{"id":""}"#));
    assert!(!restore("ma-m1", r#"["m1"]"#));
    assert!(!restore("ma-m1", r#""m1""#));
    assert!(!restore("ma-m1", "null"));
    assert!(!restore("", r#"{"id":""}"#));
}

/// A medium the cleanup moved to the own cloud never goes up again, whatever
/// its record says beside it; a restored medium is a video or an audio only by its head.
#[test]
fn media_records() {
    let r = rig();
    let up = |m: Option<&str>| r.read("momentKeep", json!({ "q": "mediaUpload", "media": m })).unwrap() == json!(true);
    assert!(up(Some(r#"{"inCloud":false,"hasData":true}"#)));
    assert!(!up(Some(r#"{"inCloud":true,"hasData":true}"#)));
    assert!(!up(Some(r#"{"inCloud":"false","hasData":true}"#)));
    assert!(!up(Some(r#"{"inCloud":1,"hasData":true}"#)));
    assert!(!up(Some(r#"{"inCloud":false,"hasData":false}"#)));
    assert!(!up(None));
    assert!(!up(Some("null")));
    let kind = |h: &str| r.read("momentKeep", json!({ "q": "mediaKind", "head": h })).unwrap();
    assert_eq!(kind("data:video"), "video");
    // 5195: an audio is known by its head too, and only by the exact head.
    assert_eq!(kind("data:audio"), "audio");
    assert_eq!(kind("DATA:AUDIO"), "photo");
    assert_eq!(kind("data:audi"), "photo");
    assert_eq!(kind("DATA:VIDEO"), "photo");
    assert_eq!(kind(" data:vide"), "photo");
    assert_eq!(kind(""), "photo");
}

/// A cold copy always gets a stamp that reads: a foreign moment's broken or
/// over-long `updatedAt` never lies in the archive.
#[test]
fn archive_stamps() {
    let mut r = rig();
    let long = Value::String("2".repeat(100_000)).to_string();
    for (u, c) in [("\"\"", "null"), (long.as_str(), "5"), ("{}", "\"kaputt\""), ("null", "null")] {
        let at = r.run("momentKeep", false, json!({ "q": "archiveStamp", "updatedAt": u, "createdAt": c })).unwrap();
        assert_eq!(at, json!("\"2026-10-21T12:00:00.000Z\""), "{u} {c}");
    }
    let at = r.run("momentKeep", false, json!({ "q": "archiveStamp", "updatedAt": "\"x\"", "createdAt": "\"2026-01-01T00:00:00.000Z\"" })).unwrap();
    assert_eq!(at, json!("\"2026-01-01T00:00:00.000Z\""));
}

/// Garbage handed to the writers refuses or answers `false` — the stored
/// records stay as they were.
#[test]
fn garbage_into_the_writers_changes_nothing() {
    let mut r = rig();
    r.put(HIDDEN, r#"{"people":[{"deviceId":"ben","name":"Ben"}],"periods":[]}"#);
    let before = r.stored(HIDDEN);
    for a in [
        json!({ "op": "hidePeriod", "a": "\"2025-1-01\"", "b": "\"2025-01-01\"" }),
        json!({ "op": "hidePeriod", "a": "20250101", "b": "\"2025-01-01\"" }),
        json!({ "op": "hidePeriod", "a": "\"2025-02-30x\"", "b": "\"2025-01-01\"" }),
        json!({ "op": "hidePeriod", "a": deep(10_000), "b": "\"2025-01-01\"" }),
    ] {
        let d = r.run("momentView", true, a.clone());
        assert!(d.is_err() || d.unwrap()["ok"] == false, "{a}");
    }
    assert_eq!(r.stored(HIDDEN), before);
    r.put(RULE, r#"{"mode":"age","freeGb":5,"age":"2y","groups":{}}"#);
    let before = r.stored(RULE);
    for rule in ["5", "\"all\"", "[]", "null", &deep(10_000)] {
        let _ = r.run("momentKeep", true, json!({ "op": "saveRule", "rule": rule }));
        assert_eq!(r.stored(RULE), before, "{rule}");
    }
}
