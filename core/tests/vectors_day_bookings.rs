//! Card 5's bookings (card 6 6.12) against the web app's vectors
//! (`day-bookings.json`, cover 4025; writer
//! `scripts/native-shared/vectors/day-bookings.ts`, written before the web
//! ran them on the core): every step replays through the JSON face as the
//! adapter calls it and gives the same answer and the same stored bytes —
//! the stores read and written, the slot windows, the writers, the member's
//! view, the distribution, the moderator's half and a moderator's sync, who
//! a message speaks for and its outbox key; a TypeError stays one.
//! The attacks on it are `mod attack`.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

const KEYS: [&str; 2] = ["aregoland_booking_templates", "aregoland_booking_requests"];

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-bookings.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One call of part `bookings`: its value, or the error text.
pub fn call(r: &mut Rig, k: &str, q: &str, a: &str) -> Result<Jv, String> {
    let c = json!({ "bookings": { "q": q, "args": a } });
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
fn day_bookings_vectors() {
    let d = doc();
    let mut n = 0;
    for sc in d["cases"].as_array().unwrap() {
        let mut r = fresh(&sc["seed"]);
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let (k, q, a, want) = (s(&st["k"]), s(&st["q"]), s(&st["a"]), s(&st["ret"]));
            let at = format!("{name} step {i} ({q}): {}", a.chars().take(160).collect::<String>());
            match call(&mut r, &k, &q, &a) {
                Err(m) => assert!(want == r#"{"throws":"TypeError"}"# && m.contains("TypeError: "), "{at}: {m}"),
                Ok(v) => assert_eq!(text_of(&v), want, "{at}"),
            }
            for key in KEYS {
                assert_eq!(stored(&r, key), st["after"]["store"][key], "{at}: stored {key}");
            }
            n += 1;
        }
    }
    assert!(n >= 300, "{n} steps");
}

/// Attacks on the bookings: a relay message comes from any peer of a line,
/// a moderator's sync from any member, a template from a moderator's form.
///
/// 1. A sync lays only the sender's own templates of that Haus: a template
///    in another moderator's name or of another Haus is dropped, and so is a
///    request that is not mine or not for one of those templates; my other
///    templates and requests stay.
/// 2. Slot windows that never move on end: a start like `-1:00`, a length
///    and break of 0 or less, a tiny step — at most `MAX_SLOTS`, quickly.
/// 3. An action on a template I do not moderate applies nothing (`false`,
///    the store untouched); a cancel of another member's booking is refused.
/// 4. A message speaks for its actor only when that is the line's peer: an
///    empty, missing or non-text actor never matches, nor a peer of `null`.
/// 5. Prototype names are plain ids: a template `__proto__` or
///    `constructor` is found by its id and nothing else.
/// 6. Size: a sync with a 1 MB title and 2,000 slots is answered quickly.
mod attack {
    use super::*;
    use std::time::Instant;

    const MOD: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
    const M1: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";
    const OTHER: &str = "d1d1d1d1d1d1d1d1d1d1d1d1";

    fn t(id: &str, space: &str, by: &str) -> Value {
        json!({ "id": id, "spaceId": space, "createdBy": by, "date": "2026-11-05", "maxBookingsPerMember": 1,
            "slots": [{ "id": "s1", "templateId": id, "startTime": "14:00", "endTime": "14:20", "status": "free" },
                      { "id": "s2", "templateId": id, "startTime": "14:20", "endTime": "14:40", "status": "booked", "bookedBy": OTHER }] })
    }

    fn seeded(templates: Value, requests: Value) -> Rig {
        fresh(&json!({ "aregoland_booking_templates": templates.to_string(), "aregoland_booking_requests": requests.to_string() }))
    }

    fn act(r: &mut Rig, q: &str, args: Value) -> Jv {
        call(r, "a", q, &args.to_string()).unwrap()
    }

    fn templates(r: &Rig) -> Value {
        serde_json::from_str(stored(r, KEYS[0]).as_str().unwrap()).unwrap()
    }

    fn requests(r: &Rig) -> Value {
        serde_json::from_str(stored(r, KEYS[1]).as_str().unwrap()).unwrap()
    }

    #[test]
    fn a_sync_lays_only_the_senders_own_templates() {
        let mut r = seeded(json!([t("mine", "h1", MOD), t("other-house", "h2", MOD), t("theirs", "h1", OTHER)]), json!([
            { "id": "q1", "templateId": "theirs", "requestedBy": M1 }, { "id": "q2", "templateId": "mine", "requestedBy": "x" }
        ]));
        act(&mut r, "incoming", json!({ "spaceId": "h1", "senderId": MOD, "myId": M1,
            "templates": [t("forged", "h1", OTHER), t("elsewhere", "h9", MOD), t("mine", "h1", MOD)],
            "requests": [{ "id": "f1", "templateId": "theirs", "requestedBy": M1 }, { "id": "f2", "templateId": "mine", "requestedBy": "x" },
                         { "id": "ok", "templateId": "mine", "requestedBy": M1 }] }));
        let ts = templates(&r);
        let ids: Vec<&str> = ts.as_array().unwrap().iter().map(|x| x["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["other-house", "theirs", "mine"]);
        let rs = requests(&r);
        let reqs: Vec<&str> = rs.as_array().unwrap().iter().map(|x| x["id"].as_str().unwrap()).collect();
        assert_eq!(reqs, ["q1", "q2", "ok"]);
    }

    #[test]
    fn slot_windows_that_never_move_end() {
        let mut r = rig();
        for (start, end, d, b) in [("-1:00", "01:00", 30.0, 0.0), ("08:00", "09:00", 0.0, 0.0), ("08:00", "09:00", 10.0, -10.0), ("08:00", "09:00", 10.0, -20.0), ("00:00", "24:00", 1e-9, 0.0)] {
            let at = Instant::now();
            let v = call(&mut r, "q", "slots", &json!({ "windowStart": start, "windowEnd": end, "durationMin": d, "breakMin": b }).to_string()).unwrap();
            let Jv::Arr(a) = v else { panic!() };
            assert!(a.len() <= aregoland_core::cards::day::bookings::MAX_SLOTS, "{start} {d} {b}: {}", a.len());
            assert!(at.elapsed().as_secs() < 2, "{start} {d} {b}");
        }
    }

    #[test]
    fn actions_on_a_template_i_do_not_moderate_apply_nothing() {
        let mut r = seeded(json!([t("theirs", "h1", OTHER), t("mine", "h1", MOD)]), json!([]));
        let before = stored(&r, KEYS[0]);
        for msg in [
            json!({ "kind": "book_slot", "spaceId": "h1", "templateId": "theirs", "slotId": "s1", "memberId": M1 }),
            json!({ "kind": "book_slot", "spaceId": "h2", "templateId": "mine", "slotId": "s1", "memberId": M1 }),
            json!({ "kind": "submit_request", "spaceId": "h1", "request": { "id": "r", "templateId": "theirs", "requestedBy": M1 } }),
        ] {
            assert!(matches!(act(&mut r, "relay", json!({ "msg": msg, "myId": MOD })), Jv::Bool(false)), "{msg}");
        }
        assert_eq!(stored(&r, KEYS[0]), before);
        assert_eq!(stored(&r, KEYS[1]), Value::String("[]".into()));
        let v = act(&mut r, "cancel", json!({ "templateId": "mine", "slotId": "s2", "memberId": M1 }));
        assert_eq!(v.text(), r#"{"ok":false,"reason":"taken"}"#);
        assert_eq!(stored(&r, KEYS[0]), before);
    }

    #[test]
    fn a_message_speaks_only_for_its_peer() {
        let mut r = rig();
        let from = |r: &mut Rig, msg: Value, peer: Value| call(r, "q", "fromPeer", &json!({ "msg": msg, "peerId": peer }).to_string()).unwrap();
        assert!(matches!(from(&mut r, json!({ "kind": "book_slot", "memberId": M1 }), json!(M1)), Jv::Bool(true)));
        for (msg, peer) in [
            (json!({ "kind": "book_slot", "memberId": M1 }), json!(OTHER)),
            (json!({ "kind": "book_slot", "memberId": "" }), json!("")),
            (json!({ "kind": "book_slot", "memberId": 5 }), json!(5)),
            (json!({ "kind": "book_slot" }), json!(null)),
            (json!({ "kind": "submit_request", "request": { "requestedBy": [M1] } }), json!(M1)),
            (json!({ "kind": "nope", "memberId": M1 }), json!(M1)),
            (json!({ "kind": "sync", "senderId": M1 }), json!(null)),
        ] {
            assert!(matches!(from(&mut r, msg.clone(), peer.clone()), Jv::Bool(false)), "{msg} from {peer}");
        }
    }

    #[test]
    fn prototype_names_are_plain_ids() {
        let mut r = seeded(json!([t("__proto__", "h1", MOD), t("constructor", "h1", MOD)]), json!([]));
        for id in ["__proto__", "constructor"] {
            let v = call(&mut r, "q", "template", &json!({ "id": id }).to_string()).unwrap();
            assert_eq!(v.get("id").unwrap().as_str().map(String::from_utf16_lossy).as_deref(), Some(id));
        }
        let v = call(&mut r, "q", "template", &json!({ "id": "toString" }).to_string()).unwrap();
        assert!(v.is_obj() && v.get("\u{0}u").is_some(), "{}", v.text());
    }

    #[test]
    fn a_big_sync_is_answered_quickly() {
        let mut r = rig();
        let mut big = t("big", "h1", MOD);
        big["title"] = json!("x".repeat(1 << 20));
        big["slots"] = Value::Array((0..2000).map(|i| json!({ "id": format!("s{i}"), "status": "booked", "bookedBy": OTHER })).collect());
        let at = Instant::now();
        act(&mut r, "incoming", json!({ "spaceId": "h1", "senderId": MOD, "myId": M1, "templates": [big], "requests": [] }));
        let v = call(&mut r, "q", "bySpace", &json!({ "spaceId": "h1" }).to_string()).unwrap();
        assert!(matches!(&v, Jv::Arr(a) if a.len() == 1));
        assert!(at.elapsed().as_secs() < 5);
    }
}
