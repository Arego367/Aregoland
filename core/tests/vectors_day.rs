//! Card 5's occurrence model against the web app's vectors (day.json; writer
//! `scripts/native-shared/vectors/day.ts`, written before the web ran it on
//! the core): every case goes through the JSON face exactly as the adapter
//! (`src/app/lib/day-core.ts`) sends it, and the answer text is the web's
//! byte for byte — dates, rules, the split series records with their member
//! order and members holding `undefined`, the display changes.

use std::collections::BTreeMap;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    AppModel::new(cx)
}

/// Every case of `day.json`, its answer as the web gave it.
#[test]
fn every_case_as_the_web_answered_it() {
    let v = vectors();
    let m = model();
    let cases = v["cases"].as_array().unwrap();
    assert!(cases.len() > 3000, "day.json lost its cases");
    let mut wrong: Vec<String> = Vec::new();
    let mut per_q: BTreeMap<String, usize> = BTreeMap::new();
    for c in cases {
        let (p, q, a, r) = (c["p"].as_str().unwrap(), c["q"].as_str().unwrap(), c["a"].as_str().unwrap(), c["r"].as_str().unwrap());
        *per_q.entry(format!("{p}.{q}")).or_default() += 1;
        let got = m.query(Card::Day, json!({ p: { "q": q, "args": a } }));
        let want_throw = r.starts_with("{\"throws\":");
        match got {
            Ok(Value::String(text)) if !want_throw && text == r => {}
            Err(e) if want_throw && e.to_string().contains("TypeError") => {}
            other => wrong.push(format!("{p}.{q} {a}\n   want {r}\n   got  {other:?}")),
        }
    }
    assert!(wrong.is_empty(), "{} of {} cases differ:\n{}", wrong.len(), cases.len(), wrong.iter().take(25).cloned().collect::<Vec<_>>().join("\n"));
    // Every question the adapters ask is covered.
    for q in [
        "rrule.parse", "rrule.build", "rrule.editable", "rrule.truncate", "rrule.expand", "rrule.next", "rrule.label",
        "series.part", "series.withPart", "series.same", "series.before", "series.hasOccurrences", "series.shiftAnchors",
        "series.split", "series.truncate", "series.occurrenceStart",
        "span.toMinutes", "span.fromMinutes", "span.shift", "span.between", "span.durationMinutes", "span.durationFrom",
        "span.hasSpan", "span.resolve", "span.segments", "span.expand", "span.skipped", "span.shiftSkip", "span.occurrenceSkip",
        "span.withMoved", "span.starts", "span.dates", "span.occursOn", "span.displayOne", "span.display",
    ] {
        assert!(per_q.get(q).is_some_and(|n| *n > 0), "no case asks {q}");
    }
}

/// The border refuses what the adapter never sends.
#[test]
fn the_border_refuses_other_shapes() {
    let m = model();
    for q in [
        json!({ "rrule": { "q": "expand", "args": "{}", "extra": 1 } }),
        json!({ "rrule": { "q": "nope", "args": "{}" } }),
        json!({ "moon": { "q": "parse", "args": "{}" } }),
        json!({ "rrule": { "q": "parse", "args": "[1]" } }),
        json!({ "rrule": { "q": "parse", "args": "{" } }),
        json!({ "rrule": { "q": "parse" } }),
        json!({ "rrule": { "q": "parse", "args": "{}" }, "span": { "q": "shift", "args": "{}" } }),
    ] {
        assert!(m.query(Card::Day, q.clone()).is_err(), "{q} was taken");
    }
    assert!(m.read(Card::Day).unwrap().as_object().unwrap().is_empty());
}
