//! Card 5's home screen widget against the web app's vectors
//! (`day-widget.json`, cover 4027; writer
//! `scripts/native-shared/vectors/day-widget.ts`, written before the web ran
//! it on the core): every scenario's snapshot question replays through the
//! JSON face with the clock answers the adapter's task session hands in and
//! gives the same days and month grids — the rolling days and their
//! sections, the month grids of this month and the next, the filter, names
//! or the neutral words; a TypeError stays one, and the core asks the
//! platform for nothing more. The attacks on it are `mod attack`.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-widget.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The argument text with the clock answers in it (as `tasksCall` hands them in).
fn with_clock(a: &str, inn: &Value) -> String {
    let mut o = match Jv::parse(a).unwrap() {
        Jv::Obj(o) => o,
        _ => panic!("args no object"),
    };
    let clock = json!({ "walls": inn["localMs"], "days": inn["localDays"], "parses": inn["parses"] });
    o.set("clock", Jv::parse(&clock.to_string()).unwrap());
    Jv::Obj(o).text()
}

/// The snapshot question: its value (`{ret}` or `{need}`), or the error text.
pub fn ask(r: &mut Rig, a: &str) -> Result<Jv, String> {
    let c = json!({ "widget": { "q": "snapshot", "args": a } });
    match r.m.query(Card::Day, c) {
        Ok(Value::String(t)) => Ok(Jv::parse(&t).unwrap().get("v").cloned().unwrap()),
        Ok(v) => panic!("an answer that is no text: {v}"),
        Err(CoreError::Format(m)) => Err(m),
        Err(e) => panic!("{e}"),
    }
}

fn text_of(v: &Jv) -> String {
    let mut o = aregoland_core::js::JsObject::new();
    o.set("v", v.clone());
    Jv::Obj(o).text()
}

fn fresh(seed: &Value, now: i64) -> Rig {
    let r = rig();
    r.now.store(now, Ordering::SeqCst);
    for (k, v) in seed.as_object().unwrap() {
        r.store.raw_put(&LocalKey::known(k).unwrap(), Some(v.as_str().unwrap()));
    }
    r
}

/// The snapshot's value, the core asking nothing.
fn ret_of(v: Jv, at: &str) -> Jv {
    assert!(v.get("need").is_none(), "{at}: the core asks for {}", v.text());
    v.get("ret").cloned().unwrap()
}

#[test]
fn day_widget_vectors() {
    let d = doc();
    let mut n = 0;
    for sc in d["cases"].as_array().unwrap() {
        let mut r = fresh(&sc["seed"], sc["nowMs"].as_i64().unwrap());
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let (a, want) = (s(&st["a"]), s(&st["ret"]));
            let at = format!("{name} step {i}");
            match ask(&mut r, &with_clock(&a, &st["in"])) {
                Err(m) => assert!(want == r#"{"throws":"TypeError"}"# && m.contains("TypeError: "), "{at}: {m}"),
                Ok(v) => assert_eq!(text_of(&ret_of(v, &at)), want, "{at}"),
            }
            n += 1;
        }
    }
    assert!(n >= 50, "{n} scenarios");
}

/// Attacks on the widget: its stores come from the own devices' sync, and
/// what it computes lies open on the home screen.
///
/// 1. Without names no title leaves: every row carries the neutral word,
///    every month cell an empty title — whatever the records are called.
/// 2. A stored day count far beyond the widget's (10,000, -5, NaN-like)
///    gives at most seven days shown, one more carried.
/// 3. A 2,000-appointment daily series from years back and 2,000 tasks give
///    the month grids' 42-cell bound and one row per piece of the day.
/// 4. Prototype names are plain ids and titles.
mod attack {
    use super::*;

    fn args(named: bool) -> String {
        json!({
            "today": "2026-10-21", "nowMin": 600, "year": 2026, "month": 9, "named": named,
            "texts": { "events": "T", "tasks": "A", "lists": "L", "neutralEvent": "Termin", "neutralBirthday": "Geburtstag", "neutralTask": "Aufgabe", "neutralList": "Liste" },
            "birthdays": [{ "id": "b", "name": "Geheim B", "date": "10-21" }],
        })
        .to_string()
    }

    fn world() -> Value {
        json!({
            "aregoland_calendar_events": json!([{ "id": "e1", "title": "Geheim E", "date": "2026-10-21", "startTime": "12:00", "duration": "1h" }]).to_string(),
            "aregoland_tasks": json!([{ "id": "t1", "title": "Geheim T", "status": "open" }, { "id": "t2", "title": "Geheim L", "status": "open", "listId": "l1", "dueDate": "2026-10-21" }]).to_string(),
            "aregoland_task_lists": json!([{ "id": "l1", "title": "Geheim Liste" }]).to_string(),
        })
    }

    fn snapshot(r: &mut Rig, a: &str) -> Jv {
        ret_of(ask(r, a).unwrap(), "attack")
    }

    #[test]
    fn without_names_no_title_leaves() {
        let mut r = fresh(&world(), 1_792_576_800_000);
        let t = snapshot(&mut r, &args(false)).text();
        assert!(!t.contains("Geheim"), "{t}");
        assert!(t.contains("\"Termin\"") && t.contains("\"Aufgabe\"") && t.contains("\"Liste\"") && t.contains("\"Geburtstag\""), "{t}");
        let named = snapshot(&mut r, &args(true)).text();
        assert!(named.contains("Geheim E") && named.contains("Geheim Liste"), "{named}");
    }

    #[test]
    fn a_huge_day_count_is_cut() {
        for count in [json!(10000), json!(-5), json!("NaN"), json!(1e300), json!([[9]])] {
            let mut seed = world();
            seed["aregoland_calendar_days_config"] = json!(json!({ "count": count }).to_string());
            let mut r = fresh(&seed, 1_792_576_800_000);
            let v = snapshot(&mut r, &args(true));
            let shown = v.get("showDays").cloned().unwrap();
            let days = match v.get("days") {
                Some(Jv::Arr(a)) => a.len(),
                _ => panic!(),
            };
            match shown {
                Jv::Num(n) => assert!((1.0..=7.0).contains(&n) && days as f64 == n + 1.0, "{count}: {n} {days}"),
                // NaN as JSON writes it: the rolling view then shows one day.
                Jv::Null => assert_eq!(days, 1, "{count}"),
                x => panic!("{count}: {}", x.text()),
            }
        }
    }

    #[test]
    fn a_large_store_stays_bounded() {
        let mut events = vec![json!({ "id": "s", "title": "Serie", "date": "2016-01-01", "startTime": "06:00", "duration": "15min", "rrule": "FREQ=DAILY" })];
        for i in 0..2000 {
            events.push(json!({ "id": format!("e{i}"), "title": format!("E{i}"), "date": "2026-10-22", "startTime": "08:00", "duration": "1h" }));
        }
        let tasks: Vec<Value> = (0..2000).map(|i| json!({ "id": format!("t{i}"), "title": format!("T{i}"), "status": "open", "dueDate": "2026-11-05" })).collect();
        let seed = json!({ "aregoland_calendar_events": Value::Array(events).to_string(), "aregoland_tasks": Value::Array(tasks).to_string() });
        let mut r = fresh(&seed, 1_792_576_800_000);
        let v = snapshot(&mut r, &args(true));
        for m in ["month", "nextMonth"] {
            let Some(Jv::Arr(cells)) = v.get(m).and_then(|x| x.get("cells")) else { panic!() };
            assert!(cells.len() <= 42 && cells.len() % 7 == 0, "{m}: {}", cells.len());
        }
        let Some(Jv::Arr(days)) = v.get("days") else { panic!() };
        let Some(Jv::Arr(items)) = days[1].get("items") else { panic!() };
        // The header, the series' piece, the 2,000 of that day.
        assert_eq!(items.iter().filter(|i| i.get("kind").and_then(Jv::as_str) == Some(&"event".encode_utf16().collect::<Vec<_>>()[..])).count(), 2001);
    }

    #[test]
    fn prototype_names_are_plain() {
        let seed = json!({
            "aregoland_calendar_events": json!([{ "id": "__proto__", "title": "__proto__", "date": "2026-10-21", "startTime": "12:00", "duration": "1h" }]).to_string(),
            "aregoland_tasks": json!([{ "id": "constructor", "title": "toString", "status": "open", "listId": "__proto__" }]).to_string(),
            "aregoland_task_lists": json!([{ "id": "__proto__", "title": "hasOwnProperty" }]).to_string(),
        });
        let mut r = fresh(&seed, 1_792_576_800_000);
        let t = snapshot(&mut r, &args(true)).text();
        assert!(t.contains(r#"{"kind":"event","lead":"12:00","title":"__proto__"}"#), "{t}");
        assert!(t.contains(r#"{"kind":"header","title":"hasOwnProperty","role":"list"},{"kind":"list","title":"toString"}"#), "{t}");
    }
}
