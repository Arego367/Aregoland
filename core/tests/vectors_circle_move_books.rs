//! A circle group's move book and its refused moves against the web app's
//! vectors (circle-move-books.json, 4012g; writer
//! `scripts/native-shared/vectors/circle-move-books.ts`, written before the
//! web ran them on the core). The scenarios replay through the JSON face the
//! way the adapters (`group-move-log.ts`, `group-move-refused.ts`) call it:
//! the same answer, the same change events and the same stored texts.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const REFUSED_EVENT: &str = "aregoland:group-move-refused";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-move-books.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn call(m: &mut AppModel, op: &str, args: &Map<String, Value>, clock: i64, write: bool) -> Result<Value, CoreError> {
    let mut q = args.clone();
    q.insert(if write { "op" } else { "q" }.into(), json!(op));
    q.insert("clock".into(), json!(clock.to_string()));
    q.insert("answers".into(), json!({}));
    if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }
}

#[test]
fn circle_move_books_vectors() {
    let doc = doc();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let now = st["now"].as_i64().unwrap();
            r.now.store(now, Ordering::SeqCst);
            if r.common(st) {
                r.check_after("circle-move-books", &name, i, st);
                continue;
            }
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let mut args = Map::new();
            for k in ["from", "to", "id", "held", "announced", "args"] {
                if let Some(t) = st[k].as_str() {
                    args.insert(k.into(), json!(t));
                }
            }
            // (function, writes, answers {changed})
            let (fun, write, told) = match op {
                "begin" => ("beginGroupMove", true, false),
                "finish" => ("finishGroupMove", true, false),
                "announced" => ("finishGroupMoveAnnounce", true, false),
                "unannounced" => ("unannouncedGroupMoves", false, false),
                "movedTo" => ("groupMovedTo", false, false),
                "movedAway" => ("isMovedAwayGroupId", false, false),
                "open" => ("openGroupMoves", false, false),
                "all" => ("allGroupMoves", false, false),
                "note" => ("noteRefusedGroupMove", true, true),
                "refusedFor" => ("refusedGroupMoveFor", false, false),
                "clear" => ("clearRefusedGroupMove", true, true),
                "clearByAnnounced" => ("clearRefusedGroupMoveByAnnounced", true, true),
                "refusedAll" => ("allRefusedGroupMoves", false, false),
                "line" => ("refusedGroupMoveLine", false, false),
                other => panic!("circle-move-books: no op {other}"),
            };
            let out = thrown(call(&mut r.m, fun, &args, now, write));
            let mut events: Vec<String> = Vec::new();
            let got = if told {
                let t: Value = match &out {
                    Ok(Value::String(t)) => serde_json::from_str(t).unwrap(),
                    other => panic!("{name} step {i} ({op}): writer answered {other:?}"),
                };
                if t["changed"] == json!(true) {
                    events.push(REFUSED_EVENT.into());
                }
                Value::Null
            } else {
                ret_text(out)
            };
            assert_eq!(got, st["ret"], "circle-move-books {name} step {i} ({op}): answer");
            let want: Vec<String> = st["events"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(events, want, "circle-move-books {name} step {i} ({op}): events");
            r.check_after("circle-move-books", &name, i, st);
        }
    }
    assert!(steps >= 250, "circle-move-books: {steps} steps");
}
