//! Card 5's absence state (card 6 6.11) against the web app's vectors
//! (`day-absence.json`, cover 4026; writer
//! `scripts/native-shared/vectors/day-absence.ts`, written before the web
//! ran them on the core): every step replays through the JSON face as the
//! adapter calls it and gives the same answer and the same stored bytes —
//! the store read and written, what still goes out, a member's view, the
//! distribution and the answer to `request_sync`, the founder's half of a
//! report and a withdrawal, who a message speaks for and its outbox key; a
//! TypeError stays one. The attacks on it are `mod attack`.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::doors::LocalKey;
use aregoland_core::js::parse_iso;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

const KEYS: [&str; 1] = ["aregoland_absence_statuses"];

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-absence.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One call of part `absence`: its value, or the error text.
pub fn call(r: &mut Rig, k: &str, q: &str, a: &str) -> Result<Jv, String> {
    let c = json!({ "absence": { "q": q, "args": a } });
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
fn day_absence_vectors() {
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

/// Attacks on the absence state: a relay message comes from any peer of a
/// line, a sync from any device that names the founder, a record from any
/// member's form.
///
/// 1. A report under somebody else's id is refused and the store stays —
///    before 4026 it replaced the other's absence (the upsert goes by id).
/// 2. A report for another member, by a non-member, for another Haus, with
///    an unknown type or without a start is refused; nothing is stored.
/// 3. A withdrawal by anyone but the reporter, or for another Haus, is
///    refused; the record stays.
/// 4. A message speaks for its actor only when that is the line's peer: an
///    empty, missing or non-text actor never matches, nor a peer of `null`.
/// 5. A plain member's view holds only their own records — never another's
///    note — however the other records are shaped.
/// 6. Prototype names are plain ids: an absence `__proto__` or
///    `constructor` is found by its id and nothing else.
/// 7. Size: a founder's sync of 5,000 records with a 1 MB note is laid and
///    read back quickly.
mod attack {
    use super::*;
    use std::time::Instant;

    const FOUNDER: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
    const M1: &str = "b1b1b1b1b1b1b1b1b1b1b1b1";
    const M2: &str = "c1c1c1c1c1c1c1c1c1c1c1c1";
    const STRANGER: &str = "0909090909090909090909aa";

    fn a(id: &str, member: &str, by: &str) -> Value {
        json!({ "id": id, "memberId": member, "spaceId": "h1", "type": "sick", "startDate": "2026-10-20", "reportedAt": "2026-10-20T08:00:00.000Z", "reportedBy": by, "note": format!("note of {by}") })
    }

    fn space() -> Value {
        json!({ "id": "h1", "founderId": FOUNDER, "members": [{ "deviceId": FOUNDER, "role": "founder" }, { "deviceId": M1, "role": "member" }, { "deviceId": M2, "role": "member" }] })
    }

    fn seeded(list: Value) -> Rig {
        fresh(&json!({ "aregoland_absence_statuses": list.to_string() }))
    }

    fn act(r: &mut Rig, q: &str, args: Value) -> Jv {
        call(r, "a", q, &args.to_string()).unwrap()
    }

    #[test]
    fn a_report_under_another_id_is_refused() {
        let mut r = seeded(json!([a("theirs", M2, M2)]));
        let before = stored(&r, KEYS[0]);
        let mut elsewhere = a("theirs", M2, M2);
        elsewhere["spaceId"] = json!("h2");
        for forged in [a("theirs", M1, M1), elsewhere] {
            assert!(matches!(act(&mut r, "acceptReport", json!({ "space": space(), "absence": forged })), Jv::Null), "{forged}");
        }
        assert_eq!(stored(&r, KEYS[0]), before);
        // The reporter's own update under its id still goes in.
        assert!(matches!(act(&mut r, "acceptReport", json!({ "space": space(), "absence": a("theirs", M2, M2) })), Jv::Bool(true)));
    }

    #[test]
    fn reports_that_may_not_speak_store_nothing() {
        let mut r = seeded(json!([]));
        let mut other_house = a("x3", M1, M1);
        other_house["spaceId"] = json!("h2");
        let mut bad_type = a("x4", M1, M1);
        bad_type["type"] = json!("__proto__");
        let mut no_start = a("x5", M1, M1);
        no_start["startDate"] = json!("");
        let mut fake_child = a("x6", M2, M1);
        fake_child["childId"] = json!(STRANGER);
        for bad in [a("x1", M2, M1), a("x2", STRANGER, STRANGER), other_house, bad_type, no_start, fake_child, json!(5), json!("x"), json!([])] {
            assert!(matches!(act(&mut r, "acceptReport", json!({ "space": space(), "absence": bad })), Jv::Null), "{bad}");
        }
        assert_eq!(stored(&r, KEYS[0]), Value::String("[]".into()));
    }

    #[test]
    fn only_the_reporter_withdraws() {
        let mut r = seeded(json!([a("mine", M1, M1)]));
        let before = stored(&r, KEYS[0]);
        for msg in [
            json!({ "kind": "withdraw", "spaceId": "h1", "absenceId": "mine", "reportedBy": M2 }),
            json!({ "kind": "withdraw", "spaceId": "h2", "absenceId": "mine", "reportedBy": M1 }),
            json!({ "kind": "withdraw", "spaceId": "h1", "absenceId": "mine" }),
            json!({ "kind": "withdraw", "spaceId": "h1", "absenceId": "mine", "reportedBy": [M1] }),
        ] {
            assert!(matches!(act(&mut r, "withdraw", json!({ "msg": msg })), Jv::Null), "{msg}");
        }
        assert_eq!(stored(&r, KEYS[0]), before);
    }

    #[test]
    fn a_message_speaks_only_for_its_peer() {
        let mut r = rig();
        let from = |r: &mut Rig, msg: Value, peer: Value| call(r, "q", "fromPeer", &json!({ "msg": msg, "peerId": peer }).to_string()).unwrap();
        assert!(matches!(from(&mut r, json!({ "kind": "report", "absence": { "reportedBy": M1 } }), json!(M1)), Jv::Bool(true)));
        for (msg, peer) in [
            (json!({ "kind": "report", "absence": { "reportedBy": M1 } }), json!(M2)),
            (json!({ "kind": "withdraw", "reportedBy": "" }), json!("")),
            (json!({ "kind": "withdraw", "reportedBy": 5 }), json!(5)),
            (json!({ "kind": "sync" }), json!(null)),
            (json!({ "kind": "report", "absence": { "reportedBy": [M1] } }), json!(M1)),
            (json!({ "kind": "nope", "senderId": M1 }), json!(M1)),
            (json!({ "kind": "request_sync", "requesterId": M1 }), json!(null)),
        ] {
            assert!(matches!(from(&mut r, msg.clone(), peer.clone()), Jv::Bool(false)), "{msg} from {peer}");
        }
    }

    #[test]
    fn a_plain_members_view_is_their_own() {
        let mut kid = a("kid", "kid", M1);
        kid["childId"] = json!("kid");
        let mut r = seeded(Value::Array(vec![a("m1", M1, M1), a("m2", M2, M2), kid, json!({ "id": "odd", "spaceId": "h1", "memberId": [M1] })]));
        let all = call(&mut r, "q", "relevant", &json!({ "spaceId": "h1", "today": "2026-10-21" }).to_string()).unwrap();
        let all: Value = serde_json::from_str(&all.text()).unwrap();
        let v = call(&mut r, "q", "view", &json!({ "space": space(), "all": all, "memberId": M1 }).to_string()).unwrap();
        let v: Value = serde_json::from_str(&v.text()).unwrap();
        let ids: Vec<&str> = v.as_array().unwrap().iter().map(|x| x["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["m1", "kid"]);
        assert!(!v.to_string().contains(&format!("note of {M2}")));
    }

    #[test]
    fn prototype_names_are_plain_ids() {
        let mut r = seeded(json!([a("__proto__", M1, M1), a("constructor", M1, M1)]));
        for id in ["__proto__", "constructor"] {
            let v = call(&mut r, "q", "find", &json!({ "id": id }).to_string()).unwrap();
            assert_eq!(v.get("id").unwrap().as_str().map(String::from_utf16_lossy).as_deref(), Some(id));
        }
        let v = call(&mut r, "q", "find", &json!({ "id": "toString" }).to_string()).unwrap();
        assert!(v.is_obj() && v.get("\u{0}u").is_some(), "{}", v.text());
    }

    #[test]
    fn a_big_sync_is_laid_quickly() {
        let mut r = rig();
        let mut records: Vec<Value> = (0..5000).map(|i| a(&format!("r{i}"), M1, M1)).collect();
        records[0]["note"] = json!("x".repeat(1 << 20));
        let at = Instant::now();
        assert!(matches!(act(&mut r, "replace", json!({ "spaceId": "h1", "records": records })), Jv::Bool(true)));
        let v = call(&mut r, "q", "active", &json!({ "spaceId": "h1", "date": "2026-10-21" }).to_string()).unwrap();
        assert!(matches!(&v, Jv::Arr(x) if x.len() == 5000));
        assert!(at.elapsed().as_secs() < 5);
    }
}
