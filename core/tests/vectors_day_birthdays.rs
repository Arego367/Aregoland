//! Card 5's birthdays and the end of the in-app calendar subscriptions
//! against the web app's vectors (`day-birthdays.json`, cover 4027; writer
//! `scripts/native-shared/vectors/day-birthdays.ts`, written before the web
//! ran them on the core): every step replays through the JSON face as the
//! adapter calls it and gives the same answer and the same stored bytes —
//! the date rules, a reminder rule's day on the zone, the hand-entered
//! birthdays, the contacts' and what the Alltag shows, the subscriptions'
//! end and its notice; a TypeError stays one. The attacks on it are
//! `mod attack`.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

const KEYS: [&str; 6] = [
    "aregoland_calendar_birthdays",
    "aregoland_calendar_subscriptions",
    "aregoland_calendar_subscribed_events",
    "aregoland_parent_calendar_inbox",
    "aregoland_guardian_child_calendar_subs",
    "aregoland_calendar_subs_ended",
];

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-birthdays.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One call of a part: its value, or the error text.
pub fn call(r: &mut Rig, part: &str, k: &str, q: &str, a: &str) -> Result<Jv, String> {
    let c = json!({ part: { "q": q, "args": a } });
    let out = if k == "q" { r.m.query(Card::Day, c) } else { r.m.act(Card::Day, c) };
    match out {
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

fn stored(r: &Rig, k: &str) -> Value {
    r.store.inner.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
}

fn fresh(seed: &Value) -> Rig {
    let r = rig();
    r.now.store(parse_iso("2026-10-21T12:00:00.000Z").unwrap(), Ordering::SeqCst);
    for (k, v) in seed.as_object().unwrap() {
        r.store.raw_put(&LocalKey::known(k).unwrap(), Some(v.as_str().unwrap()));
    }
    r
}

#[test]
fn day_birthdays_vectors() {
    let d = doc();
    let mut n = 0;
    for sc in d["cases"].as_array().unwrap() {
        let mut r = fresh(&sc["seed"]);
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let (p, k, q, a, want) = (s(&st["p"]), s(&st["k"]), s(&st["q"]), s(&st["a"]), s(&st["ret"]));
            let at = format!("{name} step {i} ({p} {q}): {}", a.chars().take(160).collect::<String>());
            match call(&mut r, &p, &k, &q, &a) {
                Err(m) => assert!(want == r#"{"throws":"TypeError"}"# && m.contains("TypeError: "), "{at}: {m}"),
                Ok(v) => assert_eq!(text_of(&v), want, "{at}"),
            }
            for key in KEYS {
                assert_eq!(stored(&r, key), st["after"]["store"][key], "{at}: stored {key}");
            }
            n += 1;
        }
    }
    assert!(n >= 400, "{n} steps");
}

/// Attacks on the birthdays: what a contact shares comes from any contact
/// and may lie stored from before the receive check; the own store comes
/// from the own devices' sync.
///
/// 1. A shared birthday that is no whole number in range gives no birthday
///    — before 4027 an object became the date „1,2-[object Object]" and the
///    year an object that went on into the ages, reminders and .ics export.
/// 2. Prototype names and lone surrogates are plain data: a contact named
///    `__proto__` gives an entry like any other, no member of a record.
/// 3. A 5,000-contact roster with a 1 MB note and huge shared values gives
///    only the valid ones, in order.
/// 4. Switched off shows nothing, whatever the contacts carry.
/// 5. An own copy only stands back for the contact it names.
/// 6. The end of the subscriptions drops nothing but its four old stores.
mod attack {
    use super::*;

    fn ask(r: &mut Rig, q: &str, args: Value) -> Result<Jv, String> {
        call(r, "birthdays", "q", q, &args.to_string())
    }

    fn ids(v: &Jv) -> Vec<String> {
        let Jv::Arr(a) = v else { panic!("no list: {}", v.text()) };
        a.iter().map(|b| String::from_utf16_lossy(b.get("id").and_then(Jv::as_str).unwrap())).collect()
    }

    #[test]
    fn shared_values_out_of_range_give_no_birthday() {
        let mut r = fresh(&json!({}));
        for shared in [
            json!({ "day": { "a": 1 }, "month": [1, 2], "year": { "y": 1 } }),
            json!({ "day": "5", "month": "6" }),
            json!({ "day": 32, "month": 1 }),
            json!({ "day": 1, "month": 13 }),
            json!({ "day": 1.5, "month": 2 }),
            json!({ "day": 1e21, "month": 1 }),
            json!({ "day": true, "month": true }),
            json!([1, 2]),
            json!("01.01."),
            json!(null),
        ] {
            let v = ask(&mut r, "contacts", json!({ "contacts": [{ "deviceId": "c1", "name": "A", "shared": shared }] })).unwrap();
            assert_eq!(v.text(), "[]", "{shared}");
        }
        // A year out of range is left out, the day stays.
        let v = ask(&mut r, "contacts", json!({ "contacts": [{ "deviceId": "c1", "name": "A", "shared": { "day": 3, "month": 4, "year": { "y": 1 } } }] })).unwrap();
        assert_eq!(v.text(), r#"[{"id":"contact-c1","name":"A","date":"04-03","contactId":"c1","reminders":[]}]"#);
    }

    #[test]
    fn prototype_names_are_plain_data() {
        let mut r = fresh(&json!({}));
        let v = ask(&mut r, "contacts", json!({ "contacts": [{ "deviceId": "__proto__", "name": "constructor", "note": "01.02.", "shared": { "__proto__": { "day": 1 } } }, { "deviceId": "x\u{fffd}", "name": "\u{fffd}", "shared": { "day": 2, "month": 3 } }] })).unwrap();
        assert_eq!(ids(&v), ["contact-__proto__", "contact-x\u{fffd}"]);
        let Jv::Arr(a) = &v else { panic!() };
        assert_eq!(a[0].get("contactId").and_then(Jv::as_str).map(String::from_utf16_lossy).as_deref(), Some("__proto__"));
    }

    #[test]
    fn a_large_roster_gives_only_the_valid_ones() {
        let mut r = fresh(&json!({}));
        let mut contacts = Vec::new();
        for i in 0..5000 {
            let shared = if i % 2 == 0 { json!({ "day": (i % 28) + 1, "month": (i % 12) + 1 }) } else { json!({ "day": "x".repeat(100), "month": 1e300 }) };
            contacts.push(json!({ "deviceId": format!("d{i}"), "name": format!("N{i}"), "shared": shared }));
        }
        contacts.push(json!({ "deviceId": "big", "name": "Big", "note": format!("{}.03.", "1".repeat(1 << 20)) }));
        let v = ask(&mut r, "contacts", json!({ "contacts": contacts })).unwrap();
        let got = ids(&v);
        assert_eq!(got.len(), 2500);
        assert_eq!(got[0], "contact-d0");
        assert_eq!(got[2499], "contact-d4998");
    }

    #[test]
    fn switched_off_shows_nothing() {
        let mut r = fresh(&json!({
            "aregoland_day_layout": "{\"birthdays\":{\"show\":false,\"reminders\":[]}}",
            "aregoland_calendar_birthdays": "[{\"id\":\"bd-1\",\"name\":\"O\",\"date\":\"01-01\",\"reminders\":[]}]",
        }));
        let v = ask(&mut r, "shown", json!({ "contacts": [{ "deviceId": "c1", "name": "A", "note": 5 }] })).unwrap();
        assert_eq!(v.text(), "[]");
    }

    #[test]
    fn an_own_copy_stands_back_only_for_its_contact() {
        let mut r = fresh(&json!({
            "aregoland_calendar_birthdays": "[{\"id\":\"bd-1\",\"name\":\"A alt\",\"date\":\"01-01\",\"contactId\":\"c1\"},{\"id\":\"bd-2\",\"name\":\"B alt\",\"date\":\"02-02\",\"contactId\":\"c2\"},{\"id\":\"bd-3\",\"name\":\"Hand\",\"date\":\"03-03\"}]",
        }));
        let v = ask(&mut r, "shown", json!({ "contacts": [{ "deviceId": "c1", "name": "A", "shared": { "day": 1, "month": 1 } }, { "deviceId": "c2", "name": "B", "shared": { "day": 0, "month": 2 } }] })).unwrap();
        assert_eq!(ids(&v), ["contact-c1", "bd-2", "bd-3"]);
    }

    #[test]
    fn the_end_drops_only_the_old_stores() {
        let mut r = fresh(&json!({
            "aregoland_calendar_subscriptions": "[{\"spaceId\":\"s1\"}]",
            "aregoland_calendar_birthdays": "[]",
            "aregoland_calendar_events": "[]",
        }));
        let v = call(&mut r, "subs", "a", "end", "{}").unwrap();
        assert_eq!(v, Jv::Bool(true));
        assert_eq!(stored(&r, "aregoland_calendar_subscriptions"), Value::Null);
        assert_eq!(stored(&r, "aregoland_calendar_birthdays"), json!("[]"));
        assert_eq!(stored(&r, "aregoland_calendar_events"), json!("[]"));
        assert_eq!(stored(&r, "aregoland_calendar_subs_ended"), json!("pending"));
        // Once more: nothing ended, no second notice.
        assert_eq!(call(&mut r, "subs", "a", "end", "{}").unwrap(), Jv::Bool(false));
    }
}
