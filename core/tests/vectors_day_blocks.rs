//! Card 5's time blocks (5.10) against the web app's vectors
//! (`day-blocks.json`, cover 4025; writer
//! `scripts/native-shared/vectors/day-blocks.ts`, written before the web ran
//! them on the core): every case replays on its stored state as the adapter
//! calls the core — the block on a day and its substitute, the pause that
//! follows its appointment, the block types, the stored blocks, the window,
//! the block at a minute, do-not-disturb and its whitelist — with the same
//! answer and the same stored bytes; a TypeError stays one. The attacks on it
//! are `mod attack`.

mod people_rig;

use aregoland_core::doors::LocalKey;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

const KEYS: [&str; 3] = ["aregoland_calendar_block_types", "aregoland_calendar_time_blocks", "aregoland_contact_categories"];

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-blocks.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One call of part `blocks`: its value, or the error text.
pub fn call(r: &mut Rig, k: &str, q: &str, a: &str) -> Result<Jv, String> {
    let c = json!({ "blocks": { "q": q, "args": a } });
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

fn seeded(seed: &Value) -> Rig {
    let r = rig();
    for (k, v) in seed.as_object().unwrap() {
        r.store.raw_put(&LocalKey::known(k).unwrap(), Some(v.as_str().unwrap()));
    }
    r
}

#[test]
fn day_blocks_vectors() {
    let d = doc();
    let cases = d["cases"].as_array().unwrap();
    for (i, c) in cases.iter().enumerate() {
        let mut r = seeded(&c["seed"]);
        let (k, q, a, want) = (s(&c["k"]), s(&c["q"]), s(&c["a"]), s(&c["ret"]));
        let at = format!("case {i} ({q}): {}", a.chars().take(160).collect::<String>());
        match call(&mut r, &k, &q, &a) {
            Err(m) => assert!(want == r#"{"throws":"TypeError"}"# && m.contains("TypeError: "), "{at}: {m}"),
            Ok(v) => assert_eq!(text_of(&v), want, "{at}"),
        }
        for key in KEYS {
            assert_eq!(stored(&r, key), c["after"][key], "{at}: stored {key}");
        }
    }
    assert!(cases.len() >= 600, "{}", cases.len());
}

/// Attacks on the time blocks: the blocks and the type catalogue sync from
/// the own devices, the contact categories from the contacts screen — a
/// broken or hostile record must not hang the day or wake a muted device.
///
/// 1. A substitute is never a chain and never itself: a substitute that
///    names a substitute, or the block itself, gives the substitute or a hole
///    — the substitute's own pauses do not apply.
/// 2. A pause over years is looked at for 366 days only, quickly.
/// 3. A whitelist list `list:__proto__` / `list:constructor` matches nobody
///    through a prototype name; a category list that is no array counts
///    nothing.
/// 4. A block whose window ends before it starts is never running, so its
///    do-not-disturb never applies.
/// 5. Type ids that are prototype names (`toString`, `__proto__`) are own
///    types or the neutral default, never a built-in.
mod attack {
    use super::*;
    use std::time::Instant;

    fn q(r: &mut Rig, name: &str, args: Value) -> Jv {
        call(r, "q", name, &args.to_string()).unwrap()
    }

    fn blk(id: &str, extra: Value) -> Value {
        let mut b = json!({ "id": id, "name": id, "daysOfWeek": [0, 1, 2, 3, 4, 5, 6], "startTime": "09:00", "endTime": "12:00", "priority": 0 });
        for (k, v) in extra.as_object().unwrap() {
            b[k] = v.clone();
        }
        b
    }

    #[test]
    fn a_substitute_is_never_a_chain() {
        let mut r = rig();
        let a = blk("a", json!({ "exceptions": [{ "id": "e", "startDate": "2026-10-26", "endDate": "2026-10-26", "substituteBlockId": "b" }] }));
        let b = blk("b", json!({ "exceptions": [{ "id": "f", "startDate": "2026-10-26", "endDate": "2026-10-26", "substituteBlockId": "c" }] }));
        let c = blk("c", json!({}));
        let self_ref = blk("s", json!({ "exceptions": [{ "id": "e", "startDate": "2026-10-26", "endDate": "2026-10-26", "substituteBlockId": "s" }] }));
        let all = json!([a, b, c, self_ref]);
        let v = q(&mut r, "resolve", json!({ "block": a, "date": "2026-10-26", "all": all }));
        assert_eq!(v.get("id").and_then(Jv::as_str).map(String::from_utf16_lossy).as_deref(), Some("b"));
        assert!(v.get("exceptions").is_some_and(|x| x.get("\u{0}u").is_some()), "the substitute's own pauses are gone");
        assert!(matches!(q(&mut r, "resolve", json!({ "block": self_ref, "date": "2026-10-26", "all": all })), Jv::Null));
    }

    #[test]
    fn a_pause_over_years_is_cut() {
        let mut r = rig();
        let block = blk("p", json!({ "exceptions": [{ "id": "x", "startDate": "2000-01-01", "endDate": "2999-12-31", "eventId": "e1" }] }));
        let ev = json!({ "id": "e1", "date": "2000-01-03", "startTime": "10:00", "duration": "1h" });
        let at = Instant::now();
        let v = q(&mut r, "reconcile", json!({ "blocks": [block], "prev": [ev], "next": [], "same": [] }));
        assert!(matches!(v, Jv::Arr(_)), "the pause goes: {}", v.text());
        assert!(at.elapsed().as_secs() < 2);
    }

    #[test]
    fn whitelist_lists_have_no_prototype() {
        let mut r = seeded(&json!({ "aregoland_contact_categories": r#"{"c1":"fam","__proto__":["fam"],"c2":{"0":"fam","length":1}}"# }));
        for (dev, list) in [("c1", "list:fam"), ("c2", "list:fam"), ("toString", "list:__proto__"), ("c1", "list:constructor"), ("constructor", "list:toString")] {
            assert!(matches!(q(&mut r, "whitelisted", json!({ "deviceId": dev, "whitelist": [list] })), Jv::Bool(false)), "{dev} {list}");
        }
    }

    #[test]
    fn a_backwards_window_never_runs() {
        let mut r = seeded(&json!({ "aregoland_calendar_time_blocks":
            json!([blk("n", json!({ "startTime": "22:00", "endTime": "06:00", "doNotDisturb": { "enabled": true, "notificationMode": "silent" } }))]).to_string() }));
        for m in [0, 120, 1320, 1400] {
            assert!(matches!(q(&mut r, "active", json!({ "date": "2026-10-26", "weekday": 0, "minutes": m })), Jv::Null), "{m}");
        }
    }

    #[test]
    fn prototype_type_ids_are_no_builtins() {
        let mut r = rig();
        for id in ["toString", "__proto__", "constructor", "hasOwnProperty"] {
            let v = q(&mut r, "type", json!({ "id": id, "stored": [] }));
            assert_eq!(v.get("i18nKey").and_then(Jv::as_str).map(String::from_utf16_lossy).as_deref(), Some("calendar.blockTypeBuffer"), "{id}");
            assert_eq!(v.get("id").and_then(Jv::as_str).map(String::from_utf16_lossy).as_deref(), Some(id));
        }
    }
}
