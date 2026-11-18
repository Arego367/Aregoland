//! Attacks on card 4's profile birthday (4458c). A part switched off never
//! travels — not through the shared form, not through the old level an
//! older own device gets, not through a level named after a prototype
//! member; what a stranger sends passes the receive check only as whole
//! numbers in range, with the six known units at most and only beside a
//! full date; a date that does not exist is never a date; an age is never
//! given before the birth. The wire refuses what it does not know.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

fn b(r: &Rig, q: Value) -> Value {
    let text = matches!(q["q"].as_str(), Some("reduce" | "sanitize" | "age" | "parse" | "consts"));
    let a = r.ask("birthday", q).unwrap();
    if text { serde_json::from_str(a.as_str().unwrap()).unwrap() } else { a }
}

fn t(v: Value) -> String {
    v.to_string()
}

#[test]
fn a_part_switched_off_never_travels() {
    let r = rig();
    for d in [true, false] {
        for m in [true, false] {
            for y in [true, false] {
                let parts = json!({ "day": d, "month": m, "year": y });
                let out = b(&r, json!({ "q": "reduce", "iso": t(json!("1985-03-15")), "parts": t(parts.clone()), "units": t(json!(["years", "seconds"])) }));
                if !d && !m && !y {
                    assert_eq!(out, Value::Null);
                    continue;
                }
                assert_eq!(out.get("day").is_some(), d);
                assert_eq!(out.get("month").is_some(), m);
                assert_eq!(out.get("year").is_some(), y, "{parts}");
                assert_eq!(out.get("ageUnits").is_some(), d && m && y, "no age without the full date");
                // The old level never shows more than the choice.
                let lvl = b(&r, json!({ "q": "legacy", "parts": t(parts.clone()) }));
                let shown = b(&r, json!({ "q": "parts", "parts": "null", "precision": t(lvl.clone()) }));
                for k in ["day", "month", "year"] {
                    assert!(!(shown[k] == json!(true) && parts[k] == json!(false)), "{lvl} shows {k} switched off in {parts}");
                }
            }
        }
    }
    for name in ["toString", "constructor", "__proto__", "valueOf", "hasOwnProperty"] {
        let shown = b(&r, json!({ "q": "parts", "parts": "null", "precision": t(json!(name)) }));
        assert_eq!(shown, json!({}), "{name}");
        assert_eq!(b(&r, json!({ "q": "legacy", "parts": t(shown) })), json!("none"), "a prototype level shares nothing");
    }
    // An only-truthy part is no `true`: the free choice counts `true` alone.
    let shown = b(&r, json!({ "q": "parts", "parts": t(json!({ "day": 1, "month": "yes", "year": {} })), "precision": "null" }));
    assert_eq!(shown, json!({ "day": false, "month": false, "year": false }));
}

#[test]
fn a_strangers_birthday_passes_only_in_range() {
    let r = rig();
    let san = |v: Value| b(&r, json!({ "q": "sanitize", "value": t(v) }));
    for bad in [json!({ "month": 99 }), json!({ "day": 32 }), json!({ "year": 10000 }), json!({ "year": 0 }), json!({ "day": 1.5 }), json!({ "month": "3" }), json!({ "day": 1e300 }),
        json!({ "month": -1 }), json!({ "year": [1985] }), json!({ "day": { "valueOf": 3 } }), json!("1985-03-15"), json!(15), json!(true), json!([])] {
        assert_eq!(san(bad.clone()), Value::Null, "{bad}");
    }
    let out = san(json!({ "year": 1985, "month": 3, "day": 15, "ageUnits": ["__proto__", "years", "<script>", "years", "seconds"], "name": "evil" }));
    assert_eq!(out, json!({ "year": 1985, "month": 3, "day": 15, "ageUnits": ["years", "seconds"] }), "only the known units, once, in order; nothing else kept");
    assert_eq!(san(json!({ "month": 3, "day": 15, "ageUnits": ["years"] })), json!({ "month": 3, "day": 15 }), "no units without the year");
    assert_eq!(san(json!({ "year": 1985, "month": 3, "day": 15, "ageUnits": "years" })), json!({ "year": 1985, "month": 3, "day": 15 }));
    // A stored state with odd units never breaks the units shown.
    for odd in [json!(5), json!("years"), json!({ "0": "years" }), Value::Null] {
        assert_eq!(b(&r, json!({ "q": "visible", "sb": t(json!({ "ageUnits": odd })) })), json!(["years", "months", "days", "hours", "minutes", "seconds"]));
    }
}

#[test]
fn a_date_that_does_not_exist_is_no_date_and_no_age_before_birth() {
    let r = rig();
    let valid = |y: Value, m: Value, d: Value| b(&r, json!({ "q": "valid", "year": t(y), "month": t(m), "day": t(d) })) == json!(true);
    assert!(!valid(json!(1985), json!(2), json!(31)));
    assert!(!valid(json!(1900), json!(2), json!(29)), "1900 is no leap year");
    assert!(valid(json!(2000), json!(2), json!(29)));
    assert!(valid(json!(-4), json!(2), json!(29)), "proleptic: −4 is a leap year");
    assert!(valid(json!(50), json!(6), json!(1)), "an early year stays itself");
    for (y, m, d) in [(json!(1985), json!(13), json!(1)), (json!(1985), json!(0), json!(1)), (json!(1985), json!(1), json!(0)), (json!(1985), json!(4), json!(31)),
        (json!(1985.5), json!(1), json!(1)), (json!("1985"), json!(1), json!(1)), (json!(1e300), json!(1), json!(1)), (json!(300000), json!(1), json!(1)), (Value::Null, json!(1), json!(1))] {
        assert!(!valid(y.clone(), m.clone(), d.clone()), "{y}-{m}-{d}");
    }
    assert_eq!(b(&r, json!({ "q": "age", "diff": -1, "birth": [1985, 2, 15], "now": [1985, 2, 14] })), Value::Null);
    assert_eq!(b(&r, json!({ "q": "age", "diff": 0, "birth": [1985, 2, 15], "now": [1985, 2, 15] }))["years"], json!(0));
    let a = b(&r, json!({ "q": "age", "diff": 1.0e12, "birth": [2000, 1, 29], "now": [2031, 8, 10] }));
    assert_eq!(a["years"], json!(31));
    assert_eq!(a["totalSeconds"], json!(1_000_000_000));
}

#[test]
fn the_wire_refuses_what_it_does_not_know() {
    let r = rig();
    assert!(r.ask("birthday", json!({ "q": "everything" })).is_err());
    assert!(r.ask("birthday", json!({ "q": "parse", "iso": "\"1985-03-15\"", "extra": 1 })).is_err());
    assert!(r.ask("birthday", json!({ "q": "parse", "iso": "1985-03-15" })).is_err(), "not JSON text");
    assert!(r.ask("birthday", json!({ "q": "age", "diff": 1, "birth": [1985, 2], "now": [1985, 2, 1] })).is_err());
    assert!(r.ask("birthday", json!({ "q": "age", "diff": "1", "birth": [1985, 2, 1], "now": [1985, 2, 1] })).is_err());
    // A null where the code read a member throws, as JavaScript did.
    assert!(r.ask("birthday", json!({ "q": "legacy", "parts": "null" })).is_err());
    assert!(r.ask("birthday", json!({ "q": "reduce", "iso": "\"1985-03-15\"", "parts": "null", "units": "[]" })).is_err());
}
