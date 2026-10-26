//! Attacks on link safety (card 7 part `links`, 3642t second part). The part
//! decides whether an address a person taps is warned about: a hostile list
//! line, a look-alike host, a Unicode trick, an oversized list, a broken
//! stored overview or a malformed call must never make an unlisted host
//! listed, a listed host's neighbours listed, the switch on, or the core
//! hang — and an unknown member or a wrong type is refused, not guessed.

use std::sync::Arc;

use aregoland_core::cards::world::links::{normalize_host, parse_host_line, table_has, table_text, Builder};
use aregoland_core::doors::LocalKey;
use aregoland_core::jsv::jv::u16s;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_800_000_000_000) };
    (AppModel::new(cx), store)
}

fn act(m: &mut AppModel, a: Value) -> Result<Value, CoreError> {
    m.act(Card::World, json!({ "links": a })).map(|d| d["ret"].clone())
}

fn ask(m: &AppModel, q: Value) -> Result<Value, CoreError> {
    m.query(Card::World, json!({ "links": q }))
}

/// A model whose memory holds one list (as a download would leave it).
fn with_list(lines: &[&str]) -> AppModel {
    let (mut m, _) = rig();
    let b = act(&mut m, json!({ "op": "build" })).unwrap();
    act(&mut m, json!({ "op": "lines", "build": b, "lines": lines })).unwrap();
    act(&mut m, json!({ "op": "finish", "build": b })).unwrap();
    act(&mut m, json!({ "op": "keep", "build": b, "source": "phishing-database" })).unwrap();
    m
}

fn listed(m: &AppModel, hostname: &str) -> bool {
    ask(m, json!({ "q": "listed", "hostname": hostname })).unwrap().as_bool().unwrap()
}

#[test]
fn look_alikes_and_neighbours_are_never_listed() {
    let m = with_list(&["sites.google.com", "paypal.example", "kk.example", "101.126.11.168"]);
    assert!(listed(&m, "sites.google.com"));
    assert!(listed(&m, "WWW.Sites.Google.Com."), "the same host in another case, with www. and a root dot");
    for h in [
        "google.com",                         // the parent
        "docs.google.com",                    // a sibling
        "a.sites.google.com",                 // a child
        "sites.google.com.evil.example",      // the listed name as a prefix
        "evilsites.google.com",               // as a suffix
        "p\u{0430}ypal.example",              // Cyrillic а
        "xn--pypal-4ve.example",              // its punycode
        "paypal.example.evil",                // another TLD
        "paypa1.example",                     // a digit for a letter
        "101.126.11.169",                     // the next address
        "www.",                               // nothing left after www.
        "",
    ] {
        assert!(!listed(&m, h), "{h:?} must not be listed");
    }
    // The Kelvin sign lower-cases to `k` in JavaScript as here: the same host.
    assert!(listed(&m, "K\u{212A}.example"));
}

#[test]
fn hostile_list_lines_never_enter_the_field() {
    for line in [
        "boese.example/login", "http://boese.example", "boese.example boese2.example", "*.boese.example", "||boese.example^",
        "boese.example\t#", "p\u{0430}ypal.example", "B\u{00d6}SE.example", "\u{0130}.example", "a.b", "localhost", "# boese.example",
        "! boese.example", "", "   ", "\u{0}.example", "boese.example\u{200b}", "boese.example;rm",
    ] {
        assert_eq!(parse_host_line(&u16s(line)), None, "{line:?} must be refused");
    }
    let too_long = format!("{}.com", "a".repeat(250));
    assert_eq!(parse_host_line(&u16s(&too_long)), None);
    let mut b = Builder::default();
    assert!(!b.add_line(&u16s("boese.example/login")));
    let (t, n) = b.finish();
    assert_eq!(n, 0);
    assert!(!table_has(&t, &u16s("boese.example")), "a refused line is nowhere");
    assert_eq!(normalize_host(&u16s("[x")), u16s("[x"), "half a bracket stays");
}

#[test]
fn an_oversized_list_finds_all_and_nothing_else() {
    let n = 200_000;
    let mut b = Builder::default();
    for i in 0..n {
        assert!(b.add_line(&u16s(&format!("host-{i}.gefahr-{}.example", i % 977))));
    }
    let (t, count) = b.finish();
    assert_eq!(count, n);
    assert!(t.len().is_power_of_two() && t.len() >= 2 * n, "load at most one half");
    for i in (0..n).step_by(7) {
        assert!(table_has(&t, &u16s(&format!("host-{i}.gefahr-{}.example", i % 977))));
    }
    let false_hits = (0..n).filter(|i| table_has(&t, &u16s(&format!("sauber-{i}.harmlos-{}.example", i % 977)))).count();
    assert_eq!(false_hits, 0);
}

#[test]
fn a_field_without_a_free_slot_or_too_small_answers_no_and_ends() {
    assert!(!table_has(&[7; 1 << 12], &u16s("boese.example")), "a full field: no, after one round");
    assert!(!table_has(&[], &u16s("boese.example")));
    assert!(!table_has(&[123], &u16s("boese.example")));
    let (mut m, _) = rig();
    let b = act(&mut m, json!({ "op": "adopt", "table": table_text(&[9; 64]) })).unwrap();
    assert_eq!(ask(&m, json!({ "q": "has", "build": b, "host": "boese.example" })).unwrap(), json!(false));
}

#[test]
fn malformed_calls_are_refused_and_change_nothing() {
    let mut m = with_list(&["boese.example"]);
    for a in [
        json!({ "op": "setEnabled", "on": true, "extra": 1 }),
        json!({ "op": "setEnabled", "on": "true" }),
        json!({ "op": "setEnabled" }),
        json!({ "op": "turnOn" }),
        json!({ "op": "lines", "build": 1.5, "lines": [] }),
        json!({ "op": "lines", "build": -1, "lines": [] }),
        json!({ "op": "lines", "build": 1e12, "lines": [] }),
        json!({ "op": "lines", "build": 4242, "lines": ["x.example"] }),
        json!({ "op": "lines", "build": 1, "lines": [5] }),
        json!({ "op": "keep", "build": 4242, "source": "urlhaus" }),
        json!({ "op": "load", "source": "urlhaus", "table": "not base64!" }),
        json!({ "op": "load", "source": "urlhaus", "table": "AAA=" }),
        json!({ "op": "writeSummary", "sources": "{\"id\":\"x\"}" }),
        json!({ "op": "trim", "sources": "kaputt" }),
    ] {
        assert!(act(&mut m, a.clone()).is_err(), "{a} must be refused");
    }
    // An unfinished builder can be neither kept nor asked.
    let b = act(&mut m, json!({ "op": "build" })).unwrap();
    assert!(act(&mut m, json!({ "op": "keep", "build": b, "source": "urlhaus" })).is_err());
    assert!(ask(&m, json!({ "q": "has", "build": b, "host": "boese.example" })).is_err());
    assert!(ask(&m, json!({ "q": "listed", "hostname": "boese.example", "more": 1 })).is_err());
    assert!(ask(&m, json!({ "q": "listed" })).is_err());
    assert_eq!(ask(&m, json!({ "q": "indexed" })).unwrap(), json!(["phishing-database"]), "no table came in");
    assert!(listed(&m, "boese.example"), "the list still checks");
    assert_eq!(ask(&m, json!({ "q": "enabled" })).unwrap(), json!(false), "the switch stayed off");
}

#[test]
fn only_exactly_true_or_a_stored_one_switches_on() {
    let (mut m, store) = rig();
    for v in [json!("true"), json!(1), json!({}), json!([true]), Value::Null] {
        act(&mut m, json!({ "op": "apply", "value": v })).unwrap();
        assert_eq!(ask(&m, json!({ "q": "enabled" })).unwrap(), json!(false), "apply({v})");
    }
    let key = LocalKey::known("aregoland_link_safety").unwrap();
    for raw in ["true", "1 ", " 1", "01", "on", "\"1\""] {
        store.put(&key, raw.as_bytes()).unwrap();
        assert_eq!(ask(&m, json!({ "q": "enabled" })).unwrap(), json!(false), "stored {raw:?}");
    }
    act(&mut m, json!({ "op": "apply", "value": true })).unwrap();
    assert_eq!(ask(&m, json!({ "q": "enabled" })).unwrap(), json!(true));
}

#[test]
fn an_overview_never_fakes_protection() {
    let (mut m, store) = rig();
    let key = LocalKey::known("aregoland_link_safety_lists").unwrap();
    // An overview that claims a list, with nothing in memory: nothing is listed,
    // and loading trims it to what is there — nothing.
    let claim = r#"[{"id":"phishing-database","entryCount":391000,"transferBytes":1,"storedBytes":4194304,"fetchedAt":1800000000000},5,null,{"id":7,"fetchedAt":1},{"fetchedAt":1}]"#;
    store.put(&key, claim.as_bytes()).unwrap();
    assert!(!listed(&m, "boese.example"));
    let s = ask(&m, json!({ "q": "summary" })).unwrap();
    assert_eq!(serde_json::from_str::<Value>(s.as_str().unwrap()).unwrap().as_array().unwrap().len(), 1, "only the one well-formed member");
    act(&mut m, json!({ "op": "trim", "sources": s })).unwrap();
    assert_eq!(store.get(&key).unwrap(), None, "the claim is gone");
    assert_eq!(ask(&m, json!({ "q": "status" })).unwrap()["loaded"], json!(false));
    // Broken stored values read as nothing loaded.
    for raw in ["kaputt", "{}", "[[]]", "\"x\"", "[{\"id\":\"a\",\"fetchedAt\":\"1\"}]"] {
        store.put(&key, raw.as_bytes()).unwrap();
        assert_eq!(ask(&m, json!({ "q": "status" })).unwrap()["loaded"], json!(false), "{raw}");
        assert_eq!(ask(&m, json!({ "q": "stale" })).unwrap(), json!(false));
        assert_eq!(ask(&m, json!({ "q": "ageDays" })).unwrap(), Value::Null);
    }
}

#[test]
fn builders_do_not_mix() {
    let (mut m, _) = rig();
    let a = act(&mut m, json!({ "op": "build" })).unwrap();
    let b = act(&mut m, json!({ "op": "build" })).unwrap();
    act(&mut m, json!({ "op": "lines", "build": a, "lines": ["only-a.example"] })).unwrap();
    act(&mut m, json!({ "op": "lines", "build": b, "lines": ["only-b.example"] })).unwrap();
    act(&mut m, json!({ "op": "finish", "build": a })).unwrap();
    act(&mut m, json!({ "op": "finish", "build": b })).unwrap();
    assert_eq!(ask(&m, json!({ "q": "has", "build": a, "host": "only-b.example" })).unwrap(), json!(false));
    act(&mut m, json!({ "op": "drop", "build": a })).unwrap();
    assert!(ask(&m, json!({ "q": "has", "build": a, "host": "only-a.example" })).is_err(), "a dropped builder is gone");
    act(&mut m, json!({ "op": "keep", "build": b, "source": "urlhaus" })).unwrap();
    assert!(listed(&m, "only-b.example") && !listed(&m, "only-a.example"));
    act(&mut m, json!({ "op": "clear" })).unwrap();
    assert!(!listed(&m, "only-b.example"), "after deleting, nothing checks");
}
