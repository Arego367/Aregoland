//! „Aus PDF eintragen" of a Kreis timetable (card 11 11.31, 5186): the text
//! of a school's PDF, as the web's PDF block hands it line by line, turned
//! into entries of „Ferien und Termine" by the core's question `fromText`.
//! The texts below are shaped like real school date lists: a running list
//! with weekdays and times, a table with „von" / „bis" columns, a heading
//! over bare dates, and what must not become an entry (a time, a „Stand:"
//! line, a page footer, a whole school year).

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00.000Z

fn model() -> AppModel {
    let store = Arc::new(MemoryStore::new());
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) })
}

/// `[(name, kind, from, to, present)]` of the core's answer.
fn read(text: &str, today: &str, taken: Value) -> Vec<(String, String, String, String, bool)> {
    let v = model()
        .query(Card::Circle, json!({ "groupTimetable": { "q": "fromText", "text": text, "today": today, "taken": taken.to_string() } }))
        .unwrap();
    v.as_array()
        .expect("an array of entries")
        .iter()
        .map(|e| {
            (
                e["name"].as_str().unwrap().to_string(),
                e["kind"].as_str().unwrap().to_string(),
                e["from"].as_str().unwrap().to_string(),
                e["to"].as_str().unwrap().to_string(),
                e["present"].as_bool().unwrap(),
            )
        })
        .collect()
}

fn row(name: &str, kind: &str, from: &str, to: &str, present: bool) -> (String, String, String, String, bool) {
    (name.into(), kind.into(), from.into(), to.into(), present)
}

const GYMNASIUM: &str = "Gymnasium am See – Terminplan Schuljahr 2026/27
Stand: 15.09.2026
Mo, 14.09.2026 Erster Schultag
Di, 22.09.2026 Elternabend 5. Klassen, 19:00 Uhr
Herbstferien 02.11. – 06.11.2026
Mi, 18.11.2026 Buß- und Bettag (unterrichtsfrei)
Do, 26.11.2026 Elternsprechtag 15.00 Uhr bis 18.30 Uhr
Weihnachtsferien 23.12.2026 – 08.01.2027
Fr, 12.02.2027 beweglicher Ferientag
Winterferien 15.02. bis 19.02.2027
Osterferien 29.03.–09.04.2027
Sommerferien 02.08. – 13.09.2027
Seite 1 von 1";

#[test]
fn a_running_list_with_weekdays_times_and_ranges() {
    let got = read(GYMNASIUM, "2026-10-21", json!([]));
    assert_eq!(
        got,
        vec![
            row("Erster Schultag", "event", "2026-09-14", "2026-09-14", false),
            row("Elternabend 5. Klassen", "event", "2026-09-22", "2026-09-22", false),
            row("Herbstferien", "holidays", "2026-11-02", "2026-11-06", false),
            row("Buß- und Bettag (unterrichtsfrei)", "holiday", "2026-11-18", "2026-11-18", false),
            row("Elternsprechtag", "event", "2026-11-26", "2026-11-26", false),
            row("Weihnachtsferien", "holidays", "2026-12-23", "2027-01-08", false),
            row("beweglicher Ferientag", "holiday", "2027-02-12", "2027-02-12", false),
            row("Winterferien", "holidays", "2027-02-15", "2027-02-19", false),
            row("Osterferien", "holidays", "2027-03-29", "2027-04-09", false),
            row("Sommerferien", "holidays", "2027-08-02", "2027-09-13", false),
        ],
    );
}

#[test]
fn what_stands_in_the_plan_counts_as_present() {
    // The state's school holidays (a day longer: up to the Saturday), a
    // public holiday, and an own Termin read from the same PDF before.
    let taken = json!([
        { "from": "2026-11-02", "to": "2026-11-07", "free": true },
        { "from": "2026-12-23", "to": "2027-01-08", "free": true },
        { "from": "2026-11-18", "to": "2026-11-18", "free": true },
        { "from": "2026-09-22", "to": "2026-09-22", "free": false },
        // A school-free stretch does not swallow a Termin with school on its day.
        { "from": "2026-09-14", "to": "2026-09-20", "free": true },
    ]);
    let got = read(GYMNASIUM, "2026-10-21", taken);
    let present: Vec<&str> = got.iter().filter(|r| r.4).map(|r| r.0.as_str()).collect();
    assert_eq!(present, vec!["Elternabend 5. Klassen", "Herbstferien", "Buß- und Bettag (unterrichtsfrei)", "Weihnachtsferien"]);
    assert!(!got.iter().find(|r| r.0 == "Erster Schultag").unwrap().4, "a Termin is present only on the same span");
    // Half the Winterferien free is not all of them.
    let half = read("Winterferien 15.02. bis 19.02.2027", "2026-10-21", json!([{ "from": "2027-02-15", "to": "2027-02-16", "free": true }]));
    assert!(!half[0].4);
}

#[test]
fn a_table_with_from_and_to_columns() {
    let text = "Ferienordnung Schuljahr 2026/2027
Ferien von bis
Herbstferien 12.10.2026 23.10.2026
Weihnachtsferien 21.12.2026 02.01.2027
Pädagogischer Tag | 13.11.2026 | schulfrei";
    assert_eq!(
        read(text, "2026-09-01", json!([])),
        vec![
            row("Herbstferien", "holidays", "2026-10-12", "2026-10-23", false),
            row("Pädagogischer Tag schulfrei", "holiday", "2026-11-13", "2026-11-13", false),
            row("Weihnachtsferien", "holidays", "2026-12-21", "2027-01-02", false),
        ],
    );
}

#[test]
fn the_school_year_decides_a_missing_year() {
    // No school year named: the one of `today` (2027-03-01 → 2026/27).
    let text = "Elternsprechtag 12.11. und 13.11.\nZeugnisausgabe 29.01.\nWeihnachtsferien 21.12. – 02.01.";
    assert_eq!(
        read(text, "2027-03-01", json!([])),
        vec![
            row("Elternsprechtag", "event", "2026-11-12", "2026-11-12", false),
            row("Elternsprechtag", "event", "2026-11-13", "2026-11-13", false),
            row("Weihnachtsferien", "holidays", "2026-12-21", "2027-01-02", false),
            row("Zeugnisausgabe", "event", "2027-01-29", "2027-01-29", false),
        ],
    );
    // The text's school year wins over today's.
    let named = read("Schuljahr 2027/28\nWandertag 24.09.", "2026-10-21", json!([]));
    assert_eq!(named, vec![row("Wandertag", "event", "2027-09-24", "2027-09-24", false)]);
}

#[test]
fn a_heading_names_bare_dates() {
    let text = "Bewegliche Ferientage
02.11.2026
Mo, 15.02.2027
Termine
Do, 10.12.2026";
    assert_eq!(
        read(text, "2026-10-21", json!([])),
        vec![
            row("Bewegliche Ferientage", "holiday", "2026-11-02", "2026-11-02", false),
            row("Termine", "event", "2026-12-10", "2026-12-10", false),
            row("Bewegliche Ferientage", "holiday", "2027-02-15", "2027-02-15", false),
        ],
    );
}

#[test]
fn what_is_no_entry() {
    // A bare date with no line before it to name it.
    let text = "05.10.2026
Stand: 01.09.2026
Schuljahr 01.08.2026 – 31.07.2027
Elternabend 19.30 Uhr
Ausflug 3.5 km, Version 1.2.3
31.02.2027 Unmöglicher Tag
Rückwärts 20.10.2026 – 10.10.2026";
    assert!(read(text, "2026-10-21", json!([])).is_empty());
    // No text, an unreadable today, a broken `taken`.
    assert!(read("", "2026-10-21", json!([])).is_empty());
    assert!(read(GYMNASIUM, "21.10.2026", json!([])).is_empty());
    let v = model()
        .query(Card::Circle, json!({ "groupTimetable": { "q": "fromText", "text": "Wandertag 24.09.2026", "today": "2026-10-21", "taken": "{nope" } }))
        .unwrap();
    assert_eq!(v[0]["present"], false);
}

#[test]
fn the_same_entry_once_and_a_long_name_cut() {
    let long = "A".repeat(200);
    let text = format!("Wandertag 24.09.2026\nWandertag 24.09.2026\nwandertag 24.09.2026\n{long} 25.09.2026");
    let got = read(&text, "2026-10-21", json!([]));
    assert_eq!(got.len(), 2);
    assert_eq!(got[1].0.chars().count(), 80);
}
