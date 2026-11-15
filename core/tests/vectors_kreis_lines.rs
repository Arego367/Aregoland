//! Card 0's part `delivery`, the lines of the row above the group list
//! (4454bl), against the web app's own run (`vectors/kreis-lines.json`, writer
//! `scripts/native-shared/vectors/kreis-lines.ts`): what each entry is and
//! which lines stand with which names, through the JSON face, rendered with
//! the writer's stand-in words (the screen's table, repeated here), must be
//! the web's text.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: f64 = 1_792_584_000_000.0;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/kreis-lines.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other:?} for {q}"),
    }
}

/// The writer's stand-in `t`: the key, then its values as JSON.
fn t(key: &str, vars: Option<Value>) -> String {
    match vars {
        Some(v) => format!("{key}{}", serde_json::to_string(&v).unwrap()),
        None => key.to_string(),
    }
}

/// `dayMonth` for the stamps of the vectors (UTC noon, so any zone gives the same day).
fn day_month(stamp: &Value) -> Option<String> {
    let s = stamp.as_str()?;
    let (y, rest) = s.split_once('-')?;
    let (mo, rest) = rest.split_once('-')?;
    let d = rest.get(..2)?;
    (y.len() == 4 && d.bytes().all(|b| b.is_ascii_digit()) && rest.get(2..3) == Some("T")).then(|| format!("{d}.{mo}."))
}

/// The screen's words over the core's answer (`circleSendingWhat`).
fn render(queue: &str, w: &Value, days: &Value, boards: &Value) -> String {
    let with = |k: &str, bare: &str| match w["title"].as_str() {
        Some(title) => t(k, Some(json!({ "title": title }))),
        None => t(bare, None),
    };
    match queue {
        "moment" => {
            let day = day_month(&w["stamp"]).or_else(|| w["momentId"].as_str().and_then(|id| days[id].as_str().map(str::to_string)));
            match day {
                Some(d) => t("kreis.sendingLineMoment", Some(json!({ "date": d }))),
                None => t("kreis.sendingLineMomentBare", None),
            }
        }
        "pinboard" => with("kreis.sendingLinePinboard", "kreis.sendingLinePinboardBare"),
        "attachment" => match w["attachmentId"].as_str().and_then(|id| boards[id].as_str()) {
            Some(title) => t("kreis.sendingLinePinboard", Some(json!({ "title": title }))),
            None => t("kreis.sendingLinePinboardBare", None),
        },
        "bring" => with("kreis.sendingLineBring", "kreis.sendingLineBringBare"),
        "food" => with("kreis.sendingLineFood", "kreis.sendingLineFoodBare"),
        "meal" => with("kreis.sendingLineMeal", "kreis.sendingLineMealBare"),
        "poll" => with("kreis.sendingLinePoll", "kreis.sendingLinePollBare"),
        "timetable" => t("kreis.sendingLineTimetable", None),
        "cost" => with("kreis.sendingLineCost", "kreis.sendingLineCostBare"),
        "budget" => t("kreis.sendingLineBudget", None),
        "areas" => t("kreis.sendingLineAreas", None),
        "timeline" => t("kreis.sendingLineTimeline", None),
        other => panic!("queue {other}"),
    }
}

#[test]
fn every_line_as_the_web_wrote_it() {
    let v = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut lines_seen = 0;
    for (i, s) in v["steps"].as_array().unwrap().iter().enumerate() {
        let at = format!("step {i} {} {}", s["do"], s["queue"]);
        if s["do"] == "what" {
            let w = ask(&m, json!({ "q": "srRows", "part": "kreisWhat", "queue": s["queue"], "item": s["item"] }));
            assert_eq!(render(s["queue"].as_str().unwrap(), &w, &s["days"], &s["boards"]), s["ret"].as_str().unwrap(), "{at}");
            continue;
        }
        let inp = &s["inputs"];
        let entries: Vec<Value> = inp["entries"].as_array().unwrap().iter().map(|e| {
            let mut o = json!({ "key": e["key"], "target": e["target"] });
            if e["triesUntil"].is_number() { o["triesUntil"] = e["triesUntil"].clone(); }
            o
        }).collect();
        if entries.is_empty() {
            assert_eq!(s["ret"], json!([]), "{at}");
            continue;
        }
        let members: Vec<Value> = inp["members"].as_array().unwrap().iter().map(|x| json!({ "deviceId": x["deviceId"], "displayName": x["displayName"] })).collect();
        let lines = ask(&m, json!({ "q": "srRows", "part": "kreisLines", "entries": entries, "known": inp["known"], "members": members, "same": s["same"], "now": T0 + s["now"].as_f64().unwrap() }));
        let got: Vec<Value> = lines.as_array().unwrap().iter().map(|l| {
            let e = &inp["entries"][l["first"].as_u64().unwrap() as usize];
            let item: Value = serde_json::from_str(e["item"].as_str().unwrap()).unwrap();
            let w = ask(&m, json!({ "q": "srRows", "part": "kreisWhat", "queue": e["queue"], "item": e["item"] }));
            let _ = item;
            let mut names: Vec<String> = vec![];
            for n in l["names"].as_array().unwrap() {
                let n = n.as_str().map(str::to_string).unwrap_or_else(|| t("kreis.sendingNameMember", None));
                if !names.contains(&n) { names.push(n); }
            }
            json!({ "id": format!("g-lines|{}", l["key"].as_str().unwrap()), "names": names, "what": render(e["queue"].as_str().unwrap(), &w, &json!({}), &json!({})) })
        }).collect();
        lines_seen += got.len();
        assert_eq!(Value::Array(got), s["ret"], "{at}");
    }
    assert!(lines_seen > 3);
}
