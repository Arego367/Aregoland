//! Card 5's wire guard against the web app's vectors (`day-wire.json`,
//! cover 4023; writer `scripts/native-shared/vectors/day-wire.ts`, written
//! before the web ran them on the core), and the attacks on it (`mod
//! attack`). Every case replays as the adapter calls the core: the same
//! question with the same argument text gives the web's answer — the field
//! checks, a span's days and limit, the recurrence fields, the five packets
//! accepted (member order, `undefined` places) or refused; a TypeError stays
//! one. A resync record's `myStatus` place is filled with the sender's own
//! value, as the adapter does.

mod people_rig;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

pub fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-wire.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One question of part `wire`: its value, or the TypeError.
pub fn ask(r: &mut Rig, q: &str, args: &str) -> Result<Jv, String> {
    match r.m.query(Card::Day, json!({ "wire": { "q": q, "args": args } })) {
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

pub fn replay() -> usize {
    let d = doc();
    let mut r = rig();
    let cases = d["cases"].as_array().unwrap();
    for (i, c) in cases.iter().enumerate() {
        let (q, a, want) = (s(&c["q"]), s(&c["a"]), s(&c["ret"]));
        let at = format!("case {i} ({q}): {}", &a.chars().take(160).collect::<String>());
        let got = ask(&mut r, &q, &a);
        if want == r#"{"throws":"TypeError"}"# {
            assert!(matches!(&got, Err(m) if m.contains("TypeError: ")), "{at}: {got:?}");
            continue;
        }
        let mut got = got.unwrap_or_else(|e| panic!("{at}: {e}"));
        if q == "resyncOwn" {
            if let Jv::Obj(o) = &mut got {
                assert!(o.contains("myStatus"), "{at}: the myStatus place");
                let theirs = Jv::parse(&want).unwrap().get("v").and_then(|v| v.get("myStatus")).cloned().unwrap();
                // A text status comes back as it came, without the adapter.
                if matches!(theirs, Jv::Str(_)) {
                    assert_eq!(o.get("myStatus"), Some(&theirs), "{at}: myStatus");
                }
                o.set("myStatus", theirs);
            }
        }
        assert_eq!(text_of(&got), want, "{at}");
    }
    cases.len()
}

#[test]
fn day_wire_vectors() {
    assert!(replay() >= 2000);
}

/// Attacks on the wire guard: everything here arrives from a peer (an
/// invitation, a child's wish, a guardian's answer, a counter-proposal, a
/// resync packet) or from an own device's store that once took one in.
///
/// 1. Structure is refused, never repaired: a packet without a date, time,
///    duration or id, with an id over 200 units or with a control character,
///    with a date that is no day (31 February, years 0–99) — `null`.
/// 2. Free text is cut, never refused, and the cut may end in half a
///    surrogate pair (as `slice` does) — never a crash.
/// 3. A span over its limit is refused (3660 days; 62 with a series), and
///    huge lists of exceptions are refused at 401 entries.
/// 4. The border's marks cannot be forged: a member `{"\u0000u":1}` from a
///    sender (escaped by the adapter) is an object, so a `blocked`, `title`
///    or minutes that is one is refused, not read as absent; a
///    `{"\u0000n":"30"}` is no number.
/// 5. Prototype names are plain members: `__proto__` carries no fields into
///    the packet, `constructor`/`toString` are ignored.
/// 6. Nothing the sender adds leaves the guard: unknown members, `_ob`, a
///    foreign `_t` — the record has exactly the known members.
/// 7. Size: a packet with 100 000 exceptions or a 1 MB title is answered
///    quickly (refused or cut), and junk nested to the parse depth inside a
///    member that is only type-checked never fails the question.
mod attack {
    use super::*;
    use std::time::Instant;

    fn call(r: &mut Rig, q: &str, args: Value) -> Jv {
        ask(r, q, &args.to_string()).unwrap()
    }

    fn base() -> Value {
        json!({ "eventId": "ev-1", "title": "T", "date": "2026-10-05", "startTime": "09:30", "duration": "1h", "organizerDeviceId": "org", "organizerName": "O" })
    }

    fn with(k: &str, v: Value) -> Value {
        let mut b = base();
        b[k] = v;
        b
    }

    fn invite(r: &mut Rig, raw: Value) -> Jv {
        call(r, "invite", json!({ "raw": raw }))
    }

    fn keys(v: &Jv) -> Vec<String> {
        match v {
            Jv::Obj(o) => o.keys().map(str::to_string).collect(),
            _ => panic!("no record: {}", v.text()),
        }
    }

    #[test]
    fn structure_is_refused() {
        let mut r = rig();
        assert_ne!(invite(&mut r, base()), Jv::Null);
        for k in ["eventId", "date", "startTime", "duration", "organizerDeviceId"] {
            let mut b = base();
            b.as_object_mut().unwrap().remove(k);
            assert_eq!(invite(&mut r, b), Jv::Null, "without {k}");
        }
        for (k, v) in [
            ("eventId", json!("x".repeat(201))), ("eventId", json!("a\u{1}b")), ("eventId", json!("a\u{7f}")), ("eventId", json!("")),
            ("date", json!("2026-02-31")), ("date", json!("0050-01-01")), ("date", json!("2026-10-05\n")), ("startTime", json!("24:00")),
            ("duration", json!("3h")), ("duration", json!(["1h"])), ("blocked", json!(null)), ("blocked", json!("true")), ("title", json!(5)),
            ("splitFrom", json!("")), ("rrule", json!("FREQ=DAILY\r\nATTENDEE:x")), ("customDurationMinutes", json!(10081)),
            ("customDurationMinutes", json!(1.5)), ("spanMode", json!("weird")),
        ] {
            assert_eq!(invite(&mut r, with(k, v.clone())), Jv::Null, "{k} = {v}");
        }
    }

    #[test]
    fn free_text_is_cut() {
        let mut r = rig();
        let long = format!("a{}", "😀".repeat(1500));
        let got = invite(&mut r, json!({ "eventId": "e", "date": "2026-10-05", "startTime": "09:30", "duration": "1h", "organizerDeviceId": "o",
            "title": long, "note": long, "address": long, "organizerName": long }));
        for (k, n) in [("title", 300), ("note", 2000), ("address", 300), ("organizerName", 200)] {
            let s = got.get(k).and_then(Jv::as_str).unwrap();
            assert_eq!(s.len(), n, "{k} cut to {n} units");
            assert!((0xd800..0xdc00).contains(&s[n - 1]), "{k}: the cut ends in half a pair, as slice does");
        }
        // The text round trip keeps the lone half.
        assert!(got.text().contains("\\ud83d\""));
    }

    #[test]
    fn spans_and_lists_have_limits() {
        let mut r = rig();
        assert_ne!(invite(&mut r, with("endDate", json!("2036-10-11"))), Jv::Null, "3660 days");
        assert_eq!(invite(&mut r, with("endDate", json!("2036-10-12"))), Jv::Null, "3661 days");
        let mut daily = with("rrule", json!("FREQ=DAILY"));
        daily["endDate"] = json!("2026-12-05");
        assert_ne!(invite(&mut r, daily.clone()), Jv::Null, "62 days with a series");
        daily["endDate"] = json!("2026-12-06");
        assert_eq!(invite(&mut r, daily), Jv::Null, "63 days with a series");
        let many: Vec<Value> = (0..401).map(|_| json!("2026-10-12")).collect();
        assert_eq!(invite(&mut r, with("exdates", json!(many))), Jv::Null);
        assert_eq!(invite(&mut r, with("skipDays", json!(many))), Jv::Null);
        assert_ne!(invite(&mut r, with("exdates", json!(many[..400]))), Jv::Null);
    }

    #[test]
    fn border_marks_cannot_be_forged() {
        let mut r = rig();
        // What the adapter makes of a sender's look-alike: one more U+0000.
        for (k, v) in [
            ("blocked", json!({ "\u{0}\u{0}u": 1 })), ("title", json!({ "\u{0}\u{0}u": 1 })), ("customDurationMinutes", json!({ "\u{0}\u{0}n": "30" })),
            ("splitFrom", json!({ "\u{0}\u{0}u": 1 })), ("rrule", json!({ "\u{0}\u{0}u": 1 })), ("endDate", json!({ "\u{0}\u{0}u": 1 })),
        ] {
            assert_eq!(invite(&mut r, with(k, v)), Jv::Null, "{k} as an escaped mark is an object");
        }
        assert_eq!(invite(&mut r, json!({ "\u{0}\u{0}u": 1 })), Jv::Null);
        // The border's own marks still mean what they mean.
        assert_ne!(invite(&mut r, with("blocked", json!({ "\u{0}u": 1 }))), Jv::Null, "undefined");
        assert_eq!(invite(&mut r, with("customDurationMinutes", json!({ "\u{0}n": "NaN" }))), Jv::Null, "NaN");
        assert_eq!(invite(&mut r, with("customDurationMinutes", json!({ "\u{0}n": "Infinity" }))), Jv::Null, "Infinity");
        let p = call(&mut r, "proposal", json!({ "raw": { "proposalId": "p", "childDeviceId": "k", "title": "x", "date": "2026-10-05", "startTime": "09:30",
            "duration": "1h", "customDurationMinutes": { "\u{0}\u{0}n": "30" } } }));
        assert_eq!(p, Jv::Null);
    }

    #[test]
    fn prototype_names_are_plain_members() {
        let mut r = rig();
        let raw = r#"{"raw":{"__proto__":{"eventId":"ev","date":"2026-10-05","startTime":"09:30","duration":"1h","organizerDeviceId":"o"}}}"#;
        assert_eq!(ask(&mut r, "invite", raw).unwrap(), Jv::Null, "fields under __proto__ are none");
        let raw = r#"{"raw":{"__proto__":{"blocked":true},"constructor":{"title":"x"},"toString":5,"eventId":"ev","date":"2026-10-05","startTime":"09:30","duration":"1h","organizerDeviceId":"o","title":"T"}}"#;
        let got = ask(&mut r, "invite", raw).unwrap();
        assert_eq!(got.get("title"), Some(&Jv::s("T")));
        assert_eq!(got.get("blocked"), None);
        assert!(!keys(&got).iter().any(|k| k == "__proto__" || k == "constructor" || k == "toString"));
    }

    #[test]
    fn nothing_foreign_leaves_the_guard() {
        let mut r = rig();
        let mut b = base();
        for (k, v) in [("_ob", json!("ob")), ("_t", json!("evil")), ("invitees", json!([{ "deviceId": "x" }])), ("myStatus", json!("accepted")), ("toDeviceId", json!("me"))] {
            b[k] = v;
        }
        let got = invite(&mut r, b);
        assert_eq!(keys(&got), ["_t", "eventId", "title", "date", "startTime", "duration", "organizerDeviceId", "organizerName"]);
        assert_eq!(got.get("_t"), Some(&Jv::s("calendar_invite")));
        let shielded = invite(&mut r, json!({ "eventId": "e", "date": "2026-10-05", "startTime": "09:30", "duration": "1h", "organizerDeviceId": "o",
            "blocked": true, "title": "secret", "note": "secret", "address": "secret" }));
        assert!(!shielded.text().contains("secret"), "a shielded invitation keeps no text: {}", shielded.text());
    }

    #[test]
    fn the_group_travels_only_with_the_whole_entry() {
        // 4699n: the Kreis group it was made in — an id is kept, anything
        // else dropped without refusing the invitation; never on a blocked one.
        let mut r = rig();
        let got = invite(&mut r, with("groupId", json!("grp-1")));
        assert_eq!(got.get("groupId"), Some(&Jv::s("grp-1")));
        for odd in [json!(5), json!(""), json!({ "x": 1 }), json!(true)] {
            let got = invite(&mut r, with("groupId", odd.clone()));
            assert_ne!(got, Jv::Null, "{odd} refused the invitation");
            assert_eq!(got.get("groupId"), None, "{odd} was kept");
        }
        let mut b = with("groupId", json!("grp-1"));
        b["blocked"] = json!(true);
        assert_eq!(invite(&mut r, b).get("groupId"), None);
    }

    #[test]
    fn size_and_depth_are_harmless() {
        let mut r = rig();
        let t = Instant::now();
        let many: Vec<Value> = (0..100_000).map(|_| json!("2026-10-12")).collect();
        assert_eq!(invite(&mut r, with("exdates", json!(many))), Jv::Null);
        let got = invite(&mut r, with("title", json!("x".repeat(1_000_000))));
        assert_eq!(got.get("title").and_then(Jv::as_str).map(<[u16]>::len), Some(300));
        assert!(t.elapsed().as_secs() < 10, "{:?}", t.elapsed());
        // Junk nested to just below the parse depth in members that are only
        // type-checked — the question answers.
        let mut deep = json!("x");
        for _ in 0..500 {
            deep = json!([deep]);
        }
        assert_ne!(invite(&mut r, with("note", deep.clone())), Jv::Null);
        let own = call(&mut r, "resyncOwn", json!({ "raw": { "eventId": "e", "date": "2026-10-05", "startTime": "08:00", "duration": "1h", "myStatus": deep } }));
        assert!(own.get("myStatus").is_some());
        // Every question with every odd value: never anything but an answer
        // (a TypeError only where the web threw one).
        let odd = [json!(null), json!(5), json!(""), json!([]), json!({}), json!("\u{0}"), json!({ "\u{0}u": 1 }), json!({ "\u{0}n": "NaN" }), json!(true)];
        for q in ["isYmd", "isHm", "isWireId", "isWireDuration", "nameCapped", "spanWithin", "invite", "proposal", "proposalResponse", "alternative", "resyncOwn"] {
            for v in &odd {
                ask(&mut r, q, &json!({ "v": v, "raw": v, "date": v, "endDate": v, "rrule": v }).to_string()).unwrap_or_else(|e| panic!("{q} {v}: {e}"));
            }
        }
    }

    #[test]
    fn dates_round_trip_like_date_utc() {
        let mut r = rig();
        for (v, ok) in [("0099-12-31", false), ("0100-01-01", true), ("2000-02-29", true), ("1900-02-29", false), ("2100-02-29", false), ("9999-12-31", true)] {
            assert_eq!(call(&mut r, "isYmd", json!({ "v": v })), Jv::Bool(ok), "{v}");
        }
        assert_eq!(call(&mut r, "spanDayCount", json!({ "date": "2026-10-25", "endDate": "2026-10-26" })), Jv::Num(2.0));
        assert_eq!(call(&mut r, "spanDayCount", json!({ "date": "0050-01-01", "endDate": "0051-01-01" })), Jv::Num(366.0), "1950 → 1951 as Date.UTC reads them");
        assert!(matches!(ask(&mut r, "spanDayCount", r#"{"date":5,"endDate":"2026-01-01"}"#), Err(m) if m.contains("TypeError")));
    }
}
