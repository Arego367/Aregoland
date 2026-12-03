//! Attacks on card 5's Wochenplan helper (4460v). The marker is a local list
//! anyone with the device's storage can edit, the meal plan travels between
//! the own devices (pot `meal_plan`) and may hold anything. What must hold:
//!
//! 1. A week always starts on a Monday and holds seven following days, the
//!    week before ends the day before it starts — for every day of years far
//!    apart, never a panic for a date that cannot be read.
//! 2. Marking keeps the marker small: sorted, without doubles, never a week
//!    more than eight before the current one, the current week always kept
//!    when it is marked — whatever the stored list held.
//! 3. The impulse is never due for a handled week, nor beyond the next one.
//! 4. Copying never doubles: replayed until done, a plan copied twice adds
//!    nothing the second time; a place `at` from outside (negative, broken,
//!    far past the week) never panics and never loops; a large plan (5,000
//!    meals) is through in time.
//! 5. Random values never panic.

use std::sync::Arc;
use std::time::Instant;

use aregoland_core::jsv::jv::Jv;
use serde_json::json;

#[path = "vectors_week_plan.rs"]
#[allow(dead_code)]
mod vectors;
use vectors::{ask, model, obj, Browser};

fn m() -> aregoland_core::viewmodel::AppModel {
    model(Arc::new(Browser::default()), 0)
}

fn s(t: &str) -> Jv {
    Jv::s(t)
}

fn text(v: &Jv) -> String {
    match v {
        Jv::Str(u) => String::from_utf16_lossy(u),
        other => panic!("no text: {other:?}"),
    }
}

fn texts(v: &Jv) -> Vec<String> {
    match v {
        Jv::Arr(a) => a.iter().map(text).collect(),
        other => panic!("no list: {other:?}"),
    }
}

/// Day number of `YYYY-MM-DD` (proleptic Gregorian).
fn day_no(t: &str) -> i64 {
    let p: Vec<i64> = t.split('-').map(|x| x.parse().unwrap()).collect();
    let (y, mo, d) = (p[0], p[1], p[2]);
    let y = if mo <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (mo + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn ymd(n: i64) -> String {
    let z = n + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(mo <= 2);
    format!("{y:04}-{mo:02}-{d:02}")
}

#[test]
fn weeks_start_on_monday() {
    let m = m();
    for start in [day_no("1900-01-01"), day_no("1970-01-01"), day_no("2026-03-25"), day_no("2026-10-20"), day_no("9999-12-01")] {
        for n in start..start + 40 {
            let d = ymd(n);
            let ws = text(&ask(&m, "weekStart", &obj(vec![("day", s(&d))])).unwrap());
            let w = day_no(&ws);
            assert_eq!((w + 3).rem_euclid(7), 0, "{d}: {ws} is no Monday");
            assert!(w <= n && n - w < 7, "{d}: {ws}");
            let days = texts(&ask(&m, "weekDays", &obj(vec![("day", s(&d))])).unwrap());
            let prev = texts(&ask(&m, "previousWeekDays", &obj(vec![("day", s(&d))])).unwrap());
            assert_eq!(days.len(), 7);
            for (i, x) in days.iter().enumerate() {
                assert_eq!(day_no(x), w + i as i64, "{d}");
                assert_eq!(day_no(&prev[i]), w - 7 + i as i64, "{d}");
            }
        }
    }
    for bad in ["", "x", "--", "2026-99-99-99", "\u{0}", "NaN-NaN-NaN"] {
        assert!(ask(&m, "weekDays", &obj(vec![("day", s(bad))])).is_ok(), "{bad}");
    }
    for bad in [Jv::Null, Jv::Num(5.0), Jv::Bool(true), Jv::Arr(vec![]), obj(vec![])] {
        let e = ask(&m, "weekStart", &obj(vec![("day", bad.clone())])).unwrap_err();
        assert!(e.contains("TypeError"), "{bad:?}: {e}");
    }
}

#[test]
fn the_marker_stays_small() {
    let m = m();
    let today = "2026-07-15";
    let current = "2026-07-13";
    let cutoff = "2026-05-18";
    let lists = [
        json!([]),
        json!(["x", "", "A", "\u{ffff}", "2026-05-11", "2026-05-18", 5, null, {"a": 1}, [1], "2026-05-18", "2030-01-07"]),
        json!((0..400).map(|i| ymd(day_no("2020-01-06") + 7 * i)).collect::<Vec<_>>()),
    ];
    for l in &lists {
        for day in ["2026-07-15", "2026-07-13", "2000-01-01", "2099-12-31", "x"] {
            let kept = texts(&ask(&m, "mark", &obj(vec![("list", Jv::from_value(l)), ("day", s(day)), ("today", s(today))])).unwrap());
            let mut sorted = kept.clone();
            sorted.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            sorted.dedup();
            assert_eq!(kept, sorted, "{day}: sorted, no doubles");
            assert!(kept.iter().all(|w| w.encode_utf16().cmp(cutoff.encode_utf16()) != std::cmp::Ordering::Less), "{day}: {kept:?}");
            if day.starts_with("2026-07-1") {
                assert!(kept.iter().any(|w| w == current), "{day}: the current week kept");
            }
        }
    }
    // The list is no list: refused as the web's `.filter` would.
    assert!(ask(&m, "mark", &obj(vec![("list", s("x")), ("day", s(today)), ("today", s(today))])).unwrap_err().contains("TypeError"));
}

#[test]
fn no_impulse_for_handled_or_far_weeks() {
    let m = m();
    let today = "2026-07-15";
    let handled = Jv::from_value(&json!(["2026-07-13"]));
    for n in day_no("2026-06-01")..day_no("2026-09-01") {
        let d = ymd(n);
        let due = ask(&m, "impulseDue", &obj(vec![("list", handled.clone()), ("day", s(&d)), ("today", s(today))])).unwrap();
        let ok = (day_no("2026-07-20")..day_no("2026-07-27")).contains(&n);
        assert_eq!(due, Jv::Bool(ok), "{d}");
    }
}

fn meal(date: &str, title: &str, extra: serde_json::Value) -> serde_json::Value {
    let mut o = json!({ "id": format!("{date}-{title}"), "date": date, "title": title });
    if let serde_json::Value::Object(e) = extra {
        o.as_object_mut().unwrap().extend(e);
    }
    o
}

/// The adapter's loop over `copyStep`, every add stored: (added, steps).
fn run_copy(m: &aregoland_core::viewmodel::AppModel, plan: &mut Vec<Jv>, day: &str) -> usize {
    let mut at: Option<Jv> = None;
    let mut added = 0;
    for _ in 0..100_000 {
        let mut args = vec![("meals", Jv::Arr(plan.clone())), ("day", s(day))];
        if let Some(p) = &at {
            args.push(("at", p.clone()));
        }
        let next = ask(m, "copyStep", &obj(args)).unwrap();
        if matches!(next, Jv::Null) {
            return added;
        }
        at = next.get("at").cloned();
        plan.push(next.get("add").cloned().unwrap());
        added += 1;
    }
    panic!("copyStep never ends");
}

#[test]
fn copying_never_doubles() {
    let m = m();
    let mut plan: Vec<Jv> = [
        meal("2026-07-06", "Spaghetti", json!({"meal": "lunch"})),
        meal("2026-07-06", " SPAGHETTI ", json!({"meal": "lunch"})),
        meal("2026-07-06", "Spaghetti", json!({"meal": "lunch", "timeBlockId": "t"})),
        meal("2026-07-07", "Reis", json!({})),
        meal("2026-07-07", "Reis", json!({})),
        meal("2026-07-14", "reis", json!({"timeBlockId": null})),
    ]
    .iter()
    .map(Jv::from_value)
    .collect();
    assert_eq!(run_copy(&m, &mut plan, "2026-07-15"), 2);
    assert_eq!(run_copy(&m, &mut plan, "2026-07-15"), 0, "a second copy adds nothing");
    assert_eq!(run_copy(&m, &mut plan, "2026-07-19"), 0);
}

#[test]
fn a_place_from_outside() {
    let m = m();
    let plan = Jv::from_value(&json!([meal("2026-07-06", "A", json!({})), meal("2026-07-06", "B", json!({}))]));
    for at in [json!([7, 0, 0]), json!([1e9, 0, 0]), json!([0, 5, 2]), json!([0, 0, 1e15])] {
        let got = ask(&m, "copyStep", &obj(vec![("meals", plan.clone()), ("day", s("2026-07-15")), ("at", Jv::from_value(&at))])).unwrap();
        assert!(matches!(got, Jv::Null) || got.get("add").is_some(), "{at}");
    }
    for at in [json!([-1, 0, 0]), json!([0.5, 0, 0]), json!([0, 0]), json!("x"), json!(5), json!({})] {
        let e = ask(&m, "copyStep", &obj(vec![("meals", plan.clone()), ("day", s("2026-07-15")), ("at", Jv::from_value(&at))])).unwrap_err();
        assert!(e.contains("TypeError"), "{at}: {e}");
    }
    assert!(ask(&m, "copyStep", &obj(vec![("meals", s("x")), ("day", s("2026-07-15"))])).unwrap_err().contains("TypeError"));
    assert!(ask(&m, "nope", &obj(vec![])).is_err());
}

#[test]
fn a_large_plan_in_time() {
    let m = m();
    let mut plan: Vec<Jv> = (0..5000).map(|i| Jv::from_value(&meal(&ymd(day_no("2026-07-06") + i % 7), &format!("M{}", i % 300), json!({})))).collect();
    let t = Instant::now();
    let added = run_copy(&m, &mut plan, "2026-07-15");
    assert!(added > 0 && added <= 2100, "{added}");
    assert!(t.elapsed().as_secs() < 60, "took {:?}", t.elapsed());
}

#[test]
fn random_values_never_panic() {
    let m = m();
    let mut seed: u64 = 0x4460_0076;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    let pool = [json!(null), json!(5), json!(-1.5), json!("x"), json!(""), json!("2026-07-15"), json!("0NaN-NaN-NaN"), json!([]), json!(["2026-07-13", 1]), json!({"date": "2026-07-06", "title": 5}), json!([{"date": "2026-07-06", "title": "A", "meal": {"x": 1}}, null]), json!(true)];
    for _ in 0..3000 {
        let q = ["weekStart", "weekDays", "previousWeekDays", "handled", "isHandled", "mark", "impulseDue", "copyStep"][(next() % 8) as usize];
        let mut args = Vec::new();
        for k in ["day", "today", "list", "meals", "at"] {
            if next() % 3 > 0 {
                args.push((k, Jv::from_value(&pool[(next() % pool.len() as u64) as usize])));
            }
        }
        let _ = ask(&m, q, &obj(args));
    }
}
