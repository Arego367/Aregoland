//! Card 5's occurrence model against hostile input (cards module). The part
//! holds no secret and no permission — what it must hold is the MODULE: the
//! cards module is built with `panic = "abort"`, so one panic in a rule
//! takes every card of the module down until the page reloads, and a rule
//! that does not end freezes the page. A synced or imported appointment can
//! carry anything; the web code answered (or threw a TypeError) on all of
//! it, and so must the core:
//!
//! * random rules, dates and records through every question: an answer or
//!   a TypeError, never a panic;
//! * absurd rules (huge INTERVAL / COUNT, impossible days, a start far in
//!   the past, the far end of the calendar) end and stay small;
//! * a span never gives more pieces than its cap per occurrence;
//! * the border takes only its own shape.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    AppModel::new(cx)
}

/// The answer text of one question, or the error's text.
fn ask(m: &AppModel, part: &str, q: &str, args: &str) -> Result<String, String> {
    match m.query(Card::Day, json!({ part: { "q": q, "args": args } })) {
        Ok(Value::String(s)) => Ok(s),
        Ok(other) => panic!("{part}.{q}: an answer that is no text: {other}"),
        Err(e) => Err(e.to_string()),
    }
}

/// A small deterministic random source (no new crate).
struct Lcg(u64);

impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        self.0 >> 33
    }
    fn pick<'a>(&mut self, xs: &[&'a str]) -> &'a str {
        xs[(self.next() as usize) % xs.len()]
    }
}

const DATES: &[&str] = &[
    "\"2026-10-05\"", "\"2026-02-29\"", "\"2024-02-29\"", "\"0000-01-01\"", "\"999999-12-31\"", "\"275760-09-13\"", "\"2026-13-40\"",
    "\"-2026-01-01\"", "\"2026-1-5\"", "\"\"", "\"x\"", "\"\\ud800\"", "null", "5", "1e308", "true", "[\"2026-10-05\"]", "{}", "{\"\\u0000u\":1}",
    "{\"\\u0000n\":\"NaN\"}", "{\"\\u0000n\":\"-Infinity\"}", "\"2026-10-05T10:00\"", "\" 2026-10-05\"", "\"0x7E6-0x1-0x1\"", "\"1e3-1-1\"",
];
const RULES: &[&str] = &[
    "\"FREQ=DAILY\"", "\"FREQ=YEARLY;INTERVAL=99999999999999999999\"", "\"FREQ=DAILY;COUNT=99999999999999999999\"",
    "\"FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30\"", "\"FREQ=MONTHLY;BYDAY=5FR;BYSETPOS=-1,1,366\"", "\"FREQ=WEEKLY;INTERVAL=0;BYDAY=,,\"",
    "\"FREQ=MONTHLY;INTERVAL=4294967296;BYMONTHDAY=-31\"", "\"FREQ=YEARLY;BYDAY=-53MO\"", "\"FREQ=DAILY;UNTIL=99991231\"",
    "\"FREQ=WEEKLY;WKST=SA;BYDAY=SU,SA,MO;BYMONTH=1,12;BYMONTHDAY=1,-1\"", "\"RRULE:\"", "\";;;=;==\"", "\"FREQ=DAILY;\\ud800=\\udc00\"",
    "\"\"", "null", "7", "[]", "{}", "{\"\\u0000u\":1}", "\"FREQ=DAILY;UNTIL=0000-01-01\"", "\"FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29;COUNT=1000\"",
];
const LISTS: &[&str] = &["[]", "[\"2026-10-06\",\"2026-10-06\",null,5,[1]]", "\"2026-10-06\"", "7", "{}", "null", "{\"\\u0000u\":1}", "[\"\\ud800\"]"];
const TIMES: &[&str] = &["\"09:30\"", "\"23:59\"", "\"-5:-5\"", "\"1e9:00\"", "\"x\"", "7", "null", "[\"8:00\"]", "{\"\\u0000u\":1}"];
const DURATIONS: &[&str] = &["\"15min\"", "\"1h\"", "\"allday\"", "\"custom\"", "\"weird\"", "null", "1", "{\"\\u0000u\":1}"];
const MINUTES: &[&str] = &["0", "-1", "1e308", "{\"\\u0000n\":\"NaN\"}", "{\"\\u0000n\":\"Infinity\"}", "\"90\"", "null", "999999"];

fn record(r: &mut Lcg) -> String {
    format!(
        "{{\"id\":\"e\",\"date\":{},\"endDate\":{},\"startTime\":{},\"duration\":{},\"customDurationMinutes\":{},\"spanMode\":{},\"rrule\":{},\"exdates\":{},\"skipDays\":{}}}",
        r.pick(DATES), r.pick(DATES), r.pick(TIMES), r.pick(DURATIONS), r.pick(MINUTES),
        r.pick(&["\"continuous\"", "\"daily\"", "null", "{\"\\u0000u\":1}"]), r.pick(RULES), r.pick(LISTS), r.pick(LISTS),
    )
}

/// Every question with random arguments: an answer or a TypeError (an Err),
/// never a panic — and every answer is the `{"v": …}` text.
#[test]
fn random_values_never_panic() {
    let m = model();
    let mut r = Lcg(0x5eed_3642);
    let started = Instant::now();
    for i in 0..200 {
        let ev = record(&mut r);
        let seg = format!(
            "{{\"date\":{},\"instanceDate\":{},\"startMin\":{},\"endMin\":{},\"allDay\":{},\"startsHere\":true,\"endsHere\":{}}}",
            r.pick(DATES), r.pick(DATES), r.pick(MINUTES), r.pick(MINUTES), r.pick(&["true", "false", "null"]), r.pick(&["true", "false"]),
        );
        let (d1, d2, d3) = (r.pick(DATES), r.pick(DATES), r.pick(DATES));
        let rule = r.pick(RULES);
        let calls: Vec<(&str, &str, String)> = vec![
            ("rrule", "parse", format!("{{\"rrule\":{rule}}}")),
            ("rrule", "editable", format!("{{\"rrule\":{rule}}}")),
            ("rrule", "label", format!("{{\"rrule\":{rule}}}")),
            ("rrule", "build", format!("{{\"opts\":{{\"freq\":{rule},\"interval\":{},\"count\":{},\"until\":{d1},\"byday\":{}}}}}", r.pick(MINUTES), r.pick(MINUTES), r.pick(LISTS))),
            ("rrule", "expand", format!("{{\"startDate\":{d1},\"rrule\":{rule},\"rangeStart\":{d2},\"rangeEnd\":{d3},\"exdates\":{}}}", r.pick(LISTS))),
            ("rrule", "next", format!("{{\"startDate\":{d1},\"rrule\":{rule},\"afterDate\":{d2}}}")),
            ("rrule", "truncate", format!("{{\"rrule\":{rule},\"instanceDate\":{d1},\"startDate\":{d2}}}")),
            ("series", "part", format!("{{\"rrule\":{rule},\"key\":\"COUNT\"}}")),
            ("series", "withPart", format!("{{\"rrule\":{rule},\"key\":\"UNTIL\",\"value\":{d1}}}")),
            ("series", "same", format!("{{\"a\":{rule},\"b\":{}}}", r.pick(RULES))),
            ("series", "before", format!("{{\"start\":{d1},\"rrule\":{rule},\"date\":{d2}}}")),
            ("series", "hasOccurrences", format!("{{\"ev\":{ev}}}")),
            ("series", "shiftAnchors", format!("{{\"rrule\":{rule},\"fromDate\":{d1},\"toDate\":{d2}}}")),
            ("series", "split", format!("{{\"master\":{ev},\"instanceDate\":{d1},\"edited\":{},\"newId\":\"n\"}}", record(&mut r))),
            ("series", "truncate", format!("{{\"master\":{ev},\"instanceDate\":{d1}}}")),
            ("series", "occurrenceStart", format!("{{\"ev\":{ev},\"pieceDate\":{d1}}}")),
            ("span", "toMinutes", format!("{{\"time\":{}}}", r.pick(TIMES))),
            ("span", "fromMinutes", format!("{{\"min\":{}}}", r.pick(MINUTES))),
            ("span", "shift", format!("{{\"date\":{d1},\"offset\":{}}}", r.pick(MINUTES))),
            ("span", "between", format!("{{\"from\":{d1},\"to\":{d2}}}")),
            ("span", "durationMinutes", format!("{{\"duration\":{},\"customMinutes\":{}}}", r.pick(DURATIONS), r.pick(MINUTES))),
            ("span", "durationFrom", format!("{{\"mins\":{}}}", r.pick(MINUTES))),
            ("span", "hasSpan", format!("{{\"ev\":{ev}}}")),
            ("span", "resolve", format!("{{\"ev\":{ev},\"instanceDate\":{d1}}}")),
            ("span", "segments", format!("{{\"ev\":{ev},\"instanceDate\":{d1}}}")),
            ("span", "expand", format!("{{\"ev\":{ev},\"rangeStart\":\"2026-10-01\",\"rangeEnd\":\"2026-11-30\"}}")),
            ("span", "skipped", format!("{{\"ev\":{ev}}}")),
            ("span", "shiftSkip", format!("{{\"skipDays\":{},\"delta\":{}}}", r.pick(LISTS), r.pick(MINUTES))),
            ("span", "occurrenceSkip", format!("{{\"master\":{ev},\"instanceDate\":{d1},\"newDate\":{d2}}}")),
            ("span", "withMoved", format!("{{\"before\":{ev},\"after\":{}}}", record(&mut r))),
            ("span", "starts", format!("{{\"ev\":{ev},\"rangeStart\":{d1},\"rangeEnd\":{d2}}}")),
            ("span", "dates", format!("{{\"ev\":{ev},\"rangeStart\":\"2026-10-01\",\"rangeEnd\":\"2026-10-31\"}}")),
            ("span", "occursOn", format!("{{\"ev\":{ev},\"date\":{d1}}}")),
            ("span", "displayOne", format!("{{\"ev\":{ev},\"seg\":{seg}}}")),
            ("span", "display", format!("{{\"ev\":{ev},\"rangeStart\":\"2026-10-01\",\"rangeEnd\":\"2026-10-15\"}}")),
        ];
        for (p, q, a) in calls {
            let t = Instant::now();
            let got = ask(&m, p, q, &a);
            if t.elapsed() > Duration::from_millis(500) { eprintln!("SLOW {:?} {p}.{q} {a}", t.elapsed()); }
            match got {
                Ok(text) => assert!(text.starts_with("{\"v\":"), "{p}.{q} {a}: {text}"),
                Err(e) => assert!(e.contains("TypeError"), "round {i}: {p}.{q} {a}: refused with {e}"),
            }
        }
    }
    assert!(started.elapsed() < Duration::from_secs(120), "the random rounds took {:?}", started.elapsed());
}

/// Absurd rules end, fast, with a bounded answer.
#[test]
fn absurd_rules_end_and_stay_small() {
    let m = model();
    for (rule, start, from, to) in [
        ("FREQ=YEARLY;INTERVAL=99999999999999999999", "2026-10-05", "0001-01-01", "200000-12-31"),
        ("FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30", "2026-01-01", "2026-01-01", "200000-12-31"),
        ("FREQ=DAILY;COUNT=99999999999999999999", "0001-01-01", "199999-12-30", "200000-12-31"),
        ("FREQ=DAILY", "0001-01-01", "0001-01-01", "200000-12-31"),
        ("FREQ=DAILY", "0001-01-01", "199999-12-01", "200000-12-31"),
        ("FREQ=MONTHLY;INTERVAL=4294967296", "2026-10-05", "2026-01-01", "200000-12-31"),
        ("FREQ=WEEKLY;BYDAY=MO;BYMONTH=13", "2026-10-05", "2026-01-01", "200000-12-31"),
        ("FREQ=YEARLY;BYDAY=-53MO,53SU;BYSETPOS=366", "2026-10-05", "2026-01-01", "200000-12-31"),
    ] {
        let t = Instant::now();
        let a = format!("{{\"startDate\":\"{start}\",\"rrule\":\"{rule}\",\"rangeStart\":\"{from}\",\"rangeEnd\":\"{to}\"}}");
        let text = ask(&m, "rrule", "expand", &a).unwrap();
        // The backstop: never more than the step cap's worth of days.
        let n = text.matches("\",\"").count();
        assert!(n < 100_001, "{rule}: {n} days");
        assert!(t.elapsed() < Duration::from_secs(20), "{rule} took {:?}", t.elapsed());
        let next = ask(&m, "rrule", "next", &format!("{{\"startDate\":\"{start}\",\"rrule\":\"{rule}\",\"afterDate\":\"{start}\"}}")).unwrap();
        assert!(next.len() < 64, "{rule}: {next}");
    }
}

/// One occurrence never gives more pieces than the cap (3660 days), however
/// far its end date lies — or however long its stored duration is.
#[test]
fn a_span_stays_within_its_cap() {
    let m = model();
    for (end, mode, dur) in [("2100-01-01", "daily", "1h"), ("9999-12-31", "continuous", "1h"), ("9999-12-31", "daily", "allday"), ("9999-12-31", "daily", "2h")] {
        let a = format!("{{\"ev\":{{\"date\":\"2026-10-05\",\"endDate\":\"{end}\",\"startTime\":\"20:00\",\"duration\":\"{dur}\",\"spanMode\":\"{mode}\"}}}}");
        let text = ask(&m, "span", "segments", &a).unwrap();
        let pieces = text.matches("\"instanceDate\"").count();
        assert!(pieces > 0 && pieces <= 2 * 3660, "{end} {mode}: {pieces} pieces");
        let span = ask(&m, "span", "resolve", &a).unwrap();
        assert!(span.contains("\"dayCount\":3660") || span.contains("\"dayCount\":3659"), "{span}");
    }
    // A stored record of the old .ics import (no end date, the length in the
    // duration): a duration of 1e15 minutes or Infinity gave the web code a
    // day count without end — its piece loop never ended. The pieces stop at
    // the cap.
    for minutes in ["1e15", "{\"\\u0000n\":\"Infinity\"}", "99999999"] {
        for start in ["\"20:00\"", "\"x\""] {
            let a = format!("{{\"ev\":{{\"date\":\"2026-10-05\",\"startTime\":{start},\"duration\":\"custom\",\"customDurationMinutes\":{minutes}}}}}");
            let t = Instant::now();
            let text = ask(&m, "span", "segments", &a).unwrap();
            let pieces = text.matches("\"instanceDate\"").count();
            assert!(pieces > 0 && pieces <= 3660, "{minutes} {start}: {pieces} pieces");
            assert!(t.elapsed() < Duration::from_secs(10), "{minutes} {start} took {:?}", t.elapsed());
            let shown = ask(&m, "span", "display", &format!("{{\"ev\":{{\"date\":\"2026-10-05\",\"startTime\":{start},\"duration\":\"custom\",\"customDurationMinutes\":{minutes}}},\"rangeStart\":\"2026-10-01\",\"rangeEnd\":\"2026-10-31\"}}")).unwrap();
            assert!(shown.matches("\"instanceDate\"").count() <= 31, "{minutes} {start}: {shown}");
        }
    }
}

/// Nothing but the adapter's own shape is taken.
#[test]
fn the_border_takes_only_its_shape() {
    let m = model();
    for q in [
        json!({ "span": { "q": "shift", "args": "{}", "more": "x" } }),
        json!({ "span": { "q": "shift", "args": 5 } }),
        json!({ "span": { "q": 5, "args": "{}" } }),
        json!({ "span": "shift" }),
        json!({ "span": { "q": "shift", "args": "\"text\"" } }),
        json!({ "span": { "q": "shift", "args": "[[[[" } }),
        json!({ "span": { "q": "__proto__", "args": "{}" } }),
        json!([]),
        json!(null),
    ] {
        assert!(m.query(Card::Day, q.clone()).is_err(), "{q} was taken");
    }
    // Deep nesting is refused, not a stack overflow.
    let deep = format!("{{\"ev\":{}{}}}", "[".repeat(100_000), "]".repeat(100_000));
    assert!(m.query(Card::Day, json!({ "span": { "q": "hasSpan", "args": deep } })).is_err());
    // No actions: card 5's first part only answers.
    let mut m = model();
    assert!(m.act(Card::Day, json!({ "rrule": { "op": "parse" } })).is_err());
}
