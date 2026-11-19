//! Attacks on card 5's duration choices, the invitation gate and card 0's
//! colour row (4460b). The colour row arrives from the own devices' pot, an
//! invitation from any contact — both are foreign. What must hold:
//!
//! 1. Nothing panics: random values through every question answer, or (the
//!    gate on a missing invitation) throw a TypeError — the cards module is
//!    built with `panic = "abort"`, one panic takes every card down.
//! 2. A received colour row paints only palette tones and `#RRGGBB`: no CSS
//!    word, no injected text, no prototype name, never more than 64 colours,
//!    never an empty row.
//! 3. The gate cannot be talked past: a stored invitation is never a series
//!    piece (whatever its `splitFrom` says), a blocked one never shows its
//!    title to the consent question and never goes to the guardian, and an
//!    answer handed in early does not skip a question that was not asked.
//! 4. Durations: nothing outside 1..1440 is stored, and a stored list of a
//!    million entries is answered quickly.

use std::time::Instant;

use aregoland_core::jsv::jv::Jv;
use serde_json::{json, Value};

#[path = "vectors_day_choices.rs"]
#[allow(dead_code)]
mod vectors;
use vectors::{day, model, settings};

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

const VALUES: &[&str] = &[
    "null", "true", "0", "-1", "1", "90", "1440", "1441", "1e308", "-1e308", "2.5", "\"90\"", "\"\"", "\"\\ud800\"", "[]", "[90]", "{}",
    "{\"\\u0000u\":1}", "{\"\\u0000n\":\"NaN\"}", "{\"\\u0000n\":\"Infinity\"}", "{\"\\u0000n\":\"-Infinity\"}", "{\"\\u0000\\u0000u\":1}",
    "[1,2,3,90,90,1440,-0]", "[\"blue\",\"#fff\",null,[\"x\"]]", "{\"__proto__\":1}", "{\"splitFrom\":\"s\",\"blocked\":true}",
    "{\"eventId\":\"e\",\"title\":\"T\",\"organizerDeviceId\":\"o\"}", "{\"series\":1,\"gate\":\"dropped\",\"guardian\":true}",
];

fn rand_args(r: &mut Lcg, names: &[&str]) -> String {
    let mut members: Vec<String> = Vec::new();
    for k in names {
        if r.next() % 4 != 0 {
            members.push(format!("{}:{}", json!(k), r.pick(VALUES)));
        }
    }
    format!("{{{}}}", members.join(","))
}

#[test]
fn random_values_never_panic() {
    let m = model();
    let mut r = Lcg(4460);
    let qs = ["valid", "builtins", "builtin", "taken", "own", "all", "add", "remove", "label", "clock", "words"];
    for _ in 0..3000 {
        let q = qs[(r.next() as usize) % qs.len()];
        let a = rand_args(&mut r, &["mins", "raw", "hour", "min"]);
        assert!(day(&m, "choices", q, &a).is_ok(), "choices.{q} {a}");
        let a = rand_args(&mut r, &["invite", "peerId", "existing", "facts"]);
        match day(&m, "invitations", "gate", &a) {
            Ok(v) => assert!(v.get("ask").is_some() || v.get("done").is_some(), "gate {a}: {v:?}"),
            Err(e) => assert!(e.contains("TypeError: "), "gate {a}: {e}"),
        }
        let v = r.pick(VALUES);
        let row = settings(&m, json!({ "q": "colorRow", "value": v }));
        assert!(row.as_str().is_some_and(|t| t.starts_with('[')), "colorRow {v}");
        let c = r.pick(VALUES);
        let _ = settings(&m, json!({ "q": "colorRowApply", "value": v, "current": c }));
    }
}

fn row(m: &aregoland_core::viewmodel::AppModel, v: Value) -> Vec<String> {
    let t = settings(m, json!({ "q": "colorRow", "value": v.to_string() }));
    serde_json::from_str(t.as_str().unwrap()).unwrap()
}

#[test]
fn a_received_row_paints_only_colours() {
    let m = model();
    let hostile = json!([
        "red", "transparent", "inherit", "url(x)", "#fff;background:url(//e)", "#fff\"><script>", "expression(1)", "#ffff", "#fffffff",
        "toString", "__proto__", "constructor", "hasOwnProperty", "#ＦＦＦ", "#٠٠٠", "\u{1680}#abc\u{1680}", "#abc\u{180e}", "Blue", "AMBER",
    ]);
    let got = row(&m, hostile);
    assert_eq!(got, vec!["#AABBCC".to_string()], "only the one readable hex survives");
    for c in row(&m, json!((0..100_000).map(|i| format!("#{:06x}", i * 167)).collect::<Vec<_>>())) {
        assert!(c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|u| u.is_ascii_hexdigit() && !u.is_ascii_lowercase()), "{c}");
    }
    assert_eq!(row(&m, json!((0..100_000).map(|i| format!("#{:06x}", i)).collect::<Vec<_>>())).len(), 64);
    let empty = row(&m, json!([null, 5, "x"]));
    assert_eq!(empty.len(), 8, "never empty: the eight tones");
    // A pot value that is no list writes nothing; the same row writes nothing.
    for v in [json!("blue"), json!({ "0": "blue" }), json!(null), json!(5)] {
        assert_eq!(settings(&m, json!({ "q": "colorRowApply", "value": v.to_string(), "current": "null" })), Value::Null, "{v}");
    }
    assert_eq!(settings(&m, json!({ "q": "colorRowApply", "value": "[\"#fff\"]", "current": "[\"#FFFFFF\"]" })), Value::Null);
    let t = Instant::now();
    let big = json!((0..1_000_000).map(|_| "x").collect::<Vec<_>>()).to_string();
    let _ = settings(&m, json!({ "q": "colorRow", "value": big }));
    assert!(t.elapsed().as_secs() < 5, "{:?}", t.elapsed());
}

fn gate(m: &aregoland_core::viewmodel::AppModel, invite: Value, existing: Value, facts: Value) -> Jv {
    let a = json!({ "invite": invite, "peerId": "p", "existing": existing, "facts": facts }).to_string();
    day(m, "invitations", "gate", &a).unwrap()
}

fn ask(v: &Jv) -> Option<String> {
    v.get("ask").and_then(Jv::as_str).map(String::from_utf16_lossy)
}

#[test]
fn the_gate_cannot_be_talked_past() {
    let m = model();
    let inv = json!({ "eventId": "e", "organizerDeviceId": "o", "title": "Geheim", "splitFrom": "ser-1" });
    // A stored invitation: never a series piece, whatever it says.
    let v = gate(&m, inv.clone(), json!({ "eventId": "e" }), json!({}));
    assert_eq!(ask(&v).as_deref(), Some("share"));
    assert_eq!(v.get("share").and_then(|s| s.get("seriesPiece")), Some(&Jv::Bool(false)));
    let v = gate(&m, inv.clone(), json!({ "eventId": "e" }), json!({ "series": { "eventId": "ser-1" } }));
    assert_eq!(v.get("share").and_then(|s| s.get("seriesPiece")), Some(&Jv::Bool(false)), "a series answer handed in early counts not");
    // A new one asks the series first — an early gate answer does not skip it.
    let v = gate(&m, inv.clone(), json!(null), json!({ "gate": "accepted", "guardian": true }));
    assert_eq!(ask(&v).as_deref(), Some("series"));
    // Blocked: the consent question sees no title, the guardian is never asked.
    let mut blocked = inv.clone();
    blocked["blocked"] = json!(true);
    let v = gate(&m, blocked.clone(), json!(null), json!({ "series": null }));
    assert_eq!(v.get("share").and_then(|s| s.get("title")), Some(&Jv::s("")));
    let v = gate(&m, blocked, json!(null), json!({ "series": null, "gate": "dropped", "guardian": true }));
    assert_eq!(v.get("done").and_then(|d| d.get("toGuardian")), Some(&Jv::Bool(false)));
    // Only the exact word „dropped" sends it to the guardian.
    for g in [json!("Dropped"), json!(" dropped"), json!(["dropped"]), json!({ "dropped": 1 }), json!(true)] {
        let v = gate(&m, inv.clone(), json!(null), json!({ "series": null, "gate": g, "guardian": true }));
        assert_eq!(v.get("done").and_then(|d| d.get("toGuardian")), Some(&Jv::Bool(false)), "{g}");
    }
    // No invitation at all: a TypeError, never a panic.
    let a = json!({ "peerId": "p", "facts": {} }).to_string();
    assert!(day(&m, "invitations", "gate", &a).is_err_and(|e| e.contains("TypeError: ")));
}

#[test]
fn durations_stay_in_their_bounds() {
    let m = model();
    for mins in ["0", "1441", "-5", "1e308", "{\"\\u0000n\":\"NaN\"}", "{\"\\u0000n\":\"Infinity\"}", "\"90\"", "[90]", "true", "null", "0.999"] {
        let a = format!("{{\"raw\":[],\"mins\":{mins}}}");
        assert_eq!(day(&m, "choices", "add", &a).unwrap(), Jv::Null, "{mins}");
    }
    let huge: Vec<f64> = (0..1_000_000).map(|i| (i % 3000) as f64 - 500.0).collect();
    let a = json!({ "raw": huge, "mins": 77.5 }).to_string();
    let t = Instant::now();
    let Jv::Arr(next) = day(&m, "choices", "add", &a).unwrap() else { panic!("a list") };
    assert!(next.iter().all(|x| matches!(x, Jv::Num(n) if (1.0..=1440.0).contains(n))));
    let _ = day(&m, "choices", "all", &a).unwrap();
    assert!(t.elapsed().as_secs() < 10, "{:?}", t.elapsed());
}
