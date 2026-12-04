//! Attacks on card 5's .ics import and export (cover 4022): an .ics file is
//! foreign input (Google, Outlook, any server, anyone who sends a file), and
//! the exported file leaves the device for a foreign calendar.
//!
//! 1. A hostile file never holds the reader: endless lines, events, nested
//!    blocks, exceptions and fields are cut at their limits (5 000 events and
//!    the cut reported, 2 000 exceptions, 1 000 / 20 000 signs), and a long
//!    line of quotes and colons is read in linear time.
//! 2. An alarm's (or any nested block's) fields never become the event's.
//! 3. Bytes that are no calendar are refused (`null`), never half read and
//!    never a crash — random text, lone surrogates, unclosed blocks.
//! 4. The export lets no foreign value inject a property: a line break in a
//!    title or a rule from an imported file, a UID with a newline.
//! 5. A shielded appointment leaves only busy blocks: no title, place, note,
//!    rule or exception — not its pattern either.
//! 6. A hostile record ends the export's day loops instead of never: a
//!    29 February birthday whose year is no number, an exception or a window
//!    end that is no date.
//! 7. Who stands in a block's window on a substitute day comes from the
//!    blocks themselves (4460ck): a `subs` handed in beside them — a forged
//!    name, a substitute that is gone — writes nothing.

mod people_rig;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, Rig};
use serde_json::{json, Value};

fn ask(r: &mut Rig, q: &str, args: Value) -> Result<Jv, String> {
    match r.m.query(Card::Day, json!({ "ics": { "q": q, "args": args.to_string() } })) {
        Ok(Value::String(t)) => Ok(Jv::parse(&t).unwrap().get("v").cloned().unwrap()),
        Ok(v) => panic!("an answer that is no text: {v}"),
        Err(CoreError::Format(m)) => Err(m),
        Err(e) => panic!("{e}"),
    }
}

fn file(r: &mut Rig, text: &str) -> Jv {
    ask(r, "file", json!({ "text": text, "zone": [] })).unwrap()
}

fn events(v: &Jv) -> Vec<Jv> {
    match v.get("events") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => panic!("no events: {}", v.text()),
    }
}

fn s(v: Option<&Jv>) -> String {
    String::from_utf16_lossy(v.and_then(Jv::as_str).unwrap_or(&[]))
}

fn export_text(r: &mut Rig, own: Value, extra: Value) -> String {
    let mut a = json!({
        "ownEvents": own, "spaceEvents": [], "birthdays": [], "blocks": [],
        "contentTypes": ["events", "birthdays", "blocks"], "selectedLayerIds": ["personal"],
        "rangeStart": "2026-10-01", "rangeEnd": "2026-12-31", "now": 1792584000000i64, "subs": [],
    });
    for (k, v) in extra.as_object().unwrap() {
        a[k] = v.clone();
    }
    s(Some(&ask(r, "export", a).unwrap()))
}

#[test]
fn a_hostile_file_is_cut_at_its_limits() {
    let mut r = rig();
    let mut text = String::from("BEGIN:VCALENDAR\r\n");
    for i in 0..5_003 {
        text.push_str(&format!("BEGIN:VEVENT\r\nUID:e{i}\r\nDTSTART:20260101\r\nEND:VEVENT\r\n"));
    }
    text.push_str("END:VCALENDAR\r\n");
    let v = file(&mut r, &text);
    assert_eq!(events(&v).len(), 5_000, "at most 5 000 events");
    assert_eq!(v.get("truncated"), Some(&Jv::Bool(true)), "the cut is reported");

    let ex: Vec<String> = (0..2_500).map(|i| format!("2026{:02}{:02}", 1 + i % 12, 1 + i % 28)).collect();
    let text = format!(
        "BEGIN:VEVENT\r\nDTSTART:20260101\r\nEXDATE;VALUE=DATE:{}\r\nEXDATE:20260102\r\nSUMMARY:{}\r\nDESCRIPTION:{}\r\nUID:{}\r\nEND:VEVENT",
        ex.join(","),
        "s".repeat(50_000),
        "d".repeat(50_000),
        "u".repeat(5_000)
    );
    let ev = &events(&file(&mut r, &text))[0];
    match ev.get("exdates") {
        Some(Jv::Arr(a)) => assert_eq!(a.len(), 2_000, "at most 2 000 exceptions"),
        _ => panic!("no exceptions"),
    }
    assert_eq!(s(ev.get("summary")).len(), 1_000);
    assert_eq!(s(ev.get("description")).len(), 20_000);
    assert!(ev.get("uid").is_none(), "an overlong UID is dropped, not cut");

    // Many lines past the limit: the rest is never read.
    let mut text = String::from("BEGIN:VCALENDAR\r\n");
    text.push_str(&"X:y\r\n".repeat(200_000));
    text.push_str("BEGIN:VEVENT\r\nDTSTART:20260101\r\nEND:VEVENT\r\n");
    assert!(events(&file(&mut r, &text)).is_empty(), "past 200 000 lines nothing is read");

    // A long line of quotes and colons stays linear.
    let line = format!("BEGIN:VEVENT\r\nX;{}:{}\r\nDTSTART:20260101\r\nEND:VEVENT", "a=\"b:c;\";".repeat(100_000), ":".repeat(100_000));
    let t = std::time::Instant::now();
    assert_eq!(events(&file(&mut r, &line)).len(), 1);
    assert!(t.elapsed().as_secs() < 20, "a long line is read in linear time");
}

#[test]
fn a_nested_block_never_writes_the_event() {
    let mut r = rig();
    let mut text = String::from("BEGIN:VEVENT\r\nUID:x\r\nDTSTART:20260101T100000\r\nDESCRIPTION:echt\r\n");
    for _ in 0..1_000 {
        text.push_str("BEGIN:VALARM\r\n");
    }
    text.push_str("DESCRIPTION:aus dem Wecker\r\nSUMMARY:aus dem Wecker\r\nDTSTART:20300101\r\nRRULE:FREQ=SECONDLY\r\n");
    for _ in 0..1_000 {
        text.push_str("END:VALARM\r\n");
    }
    text.push_str("END:VEVENT\r\n");
    let ev = &events(&file(&mut r, &text))[0];
    assert_eq!(s(ev.get("description")), "echt");
    assert!(ev.get("summary").is_none() && ev.get("rrule").is_none());
    assert_eq!(ev.get("start").and_then(|t| t.get("year")), Some(&Jv::Num(2026.0)));
}

#[test]
fn no_calendar_is_refused_never_half_read() {
    let mut r = rig();
    let mut seed: u64 = 0x9E37_79B9_7F4A_7C15;
    for _ in 0..200 {
        let mut text = String::new();
        for _ in 0..400 {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            let pick = [":", ";", "\"", "\r", "\n", " ", "\\", "BEGIN", "END", "VEVENT", "=", "Z", "T", "2026", "ü", "\u{1F600}"];
            text.push_str(pick[(seed % pick.len() as u64) as usize]);
        }
        // Random text: either refused or read — never a crash.
        let v = file(&mut r, &text);
        assert!(v == Jv::Null || v.get("events").is_some());
        let v = ask(&mut r, "import", json!({ "text": text, "zone": [], "untitled": "u" })).unwrap();
        assert!(v == Jv::Null || v.get("events").is_some());
    }
    assert_eq!(file(&mut r, "Hallo Welt"), Jv::Null);
    assert_eq!(file(&mut r, ""), Jv::Null);
    // A lone surrogate and an unclosed event: read what is closed.
    let text = "{\"text\":\"BEGIN:VEVENT\\nUID:\\ud800\\nDTSTART:20260101\\nEND:VEVENT\\nBEGIN:VEVENT\\nUID:open\",\"zone\":[]}";
    let v = match r.m.query(Card::Day, json!({ "ics": { "q": "file", "args": text } })) {
        Ok(Value::String(t)) => Jv::parse(&t).unwrap().get("v").cloned().unwrap(),
        x => panic!("{x:?}"),
    };
    assert_eq!(events(&v).len(), 1, "the unclosed event is not taken");
    assert_eq!(v.get("events").unwrap().text().contains("\\ud800"), true, "the lone surrogate is kept, not lost");
    // A text that is no text is a TypeError.
    assert!(ask(&mut r, "file", json!({ "text": 5, "zone": [] })).unwrap_err().contains("TypeError"));
}

#[test]
fn the_export_lets_no_value_inject_a_property() {
    let mut r = rig();
    let own = json!([
        { "id": "x\r\nATTENDEE:mailto:a@b", "title": "A\r\nATTENDEE:mailto:a@b\rB\nC", "note": "N\u{0}\u{7}", "address": "Ort;,\\",
          "date": "2026-10-22", "startTime": "10:00", "duration": "1h", "rrule": "FREQ=DAILY;COUNT=2\r\nATTENDEE:mailto:a@b", "exdates": ["2026-10-23"] },
        { "id": "ics:y\nORGANIZER:mailto:c@d", "title": "t", "date": "2026-10-22", "startTime": "10:00", "duration": "1h", "rrule": "RRULE:FREQ=WEEKLY" }
    ]);
    let text = export_text(&mut r, own, json!({}));
    for line in text.split("\r\n") {
        assert!(!line.starts_with("ATTENDEE") && !line.starts_with("ORGANIZER"), "an injected property: {line}");
        assert!(!line.contains('\r') && !line.contains('\n'), "a line break inside a line");
        assert!(!line.chars().any(|c| (c as u32) < 0x20 && c != '\t'), "a control character: {line:?}");
    }
    assert!(text.contains("SUMMARY:A\\nATTENDEE:mailto:a@b\\nB\\nC"));
    assert!(!text.contains("EXDATE"), "no exception without its rule");
    assert!(text.contains("RRULE:FREQ=WEEKLY\r\n"), "a rule's own prefix is dropped, the rule kept");
}

#[test]
fn a_shielded_appointment_leaves_only_busy_blocks() {
    let mut r = rig();
    let own = json!([
        { "id": "s1", "title": "Therapie", "note": "geheim", "address": "Praxis", "shielded": true, "date": "2026-10-05",
          "startTime": "18:00", "duration": "1h", "rrule": "FREQ=WEEKLY;BYDAY=MO", "exdates": ["2026-10-12"] }
    ]);
    let text = export_text(&mut r, own, json!({}));
    assert!(!text.contains("Therapie") && !text.contains("geheim") && !text.contains("Praxis"));
    assert!(!text.contains("RRULE") && !text.contains("EXDATE"), "no pattern leaves");
    let n = text.matches("BEGIN:VEVENT").count();
    assert_eq!(n, 12, "one busy block per occurrence in the window, the exception left out");
    assert!(!text.contains("20261012T"), "the cancelled day is no busy block");
    assert!(!text.contains("20270104"), "nothing past the window");
}

#[test]
fn a_hostile_record_ends_the_day_loops() {
    let mut r = rig();
    let t = std::time::Instant::now();
    // 29 February with a year that is no number: the web looped for ever.
    let text = export_text(&mut r, json!([]), json!({ "birthdays": [{ "id": "b", "name": "n", "date": "02-29", "year": "abc" }] }));
    assert!(!text.contains("BEGIN:VEVENT"));
    // An exception and a window up to 9999-12-31: past it a day is no plain
    // date and still sorts before the end — the web looped for ever.
    let block = json!({ "id": "k", "name": "k", "startTime": "08:00", "endTime": "09:00", "daysOfWeek": [0],
        "exceptions": [{ "id": "x", "startDate": "9999-12-01", "endDate": "9999-12-31", "substituteBlockId": "z" }] });
    let text = export_text(&mut r, json!([]), json!({ "blocks": [block], "rangeStart": "9999-12-01", "rangeEnd": "9999-12-31", "subs": [{}] }));
    assert!(text.contains("UID:block-k@aregoland"));
    assert!(text.contains("EXDATE:99991206T080000,99991213T080000,99991220T080000,99991227T080000\r\n"), "only the real days are left out");
    assert!(t.elapsed().as_secs() < 60, "the loops end");
}

#[test]
fn a_forged_substitute_day_writes_nothing() {
    let mut r = rig();
    // 26 October 2026 is a Monday (0 in the app's week).
    let block = json!({ "id": "k", "name": "Arbeit", "startTime": "08:00", "endTime": "09:00", "daysOfWeek": [0],
        "exceptions": [
            { "id": "x", "startDate": "2026-10-26", "endDate": "2026-10-26", "substituteBlockId": "z" },
            { "id": "y", "startDate": "2026-11-02", "endDate": "2026-11-02", "substituteBlockId": "weg" }
        ] });
    let sub = json!({ "id": "z", "name": "Echt", "startTime": "10:00", "endTime": "11:00", "daysOfWeek": [] });
    let forged = json!([{
        "2026-10-26": { "stand": { "name": "Gefälscht" }, "ex": "x" },
        "2026-11-02": { "stand": { "name": "Weg" }, "ex": "y" }
    }, {}]);
    let text = export_text(&mut r, json!([]), json!({ "blocks": [block, sub], "subs": forged }));
    assert!(text.contains("UID:blocksub-k-x-2026-10-26@aregoland"), "the real substitute stands: {text}");
    assert!(text.contains("SUMMARY:⏱ Echt"), "its own name");
    assert!(!text.contains("Gefälscht") && !text.contains("⏱ Weg"), "no forged name");
    assert!(!text.contains("blocksub-k-y-"), "a gone substitute writes nothing");
}
