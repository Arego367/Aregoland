//! The profile birthday (cover 4458, piece 4458c) against the web app's
//! vectors (people-birthday.json; writer
//! `scripts/native-shared/vectors/people-birthday.ts`, written before the web
//! ran it on the core): every step through card 4's part `birthday` as
//! `birthday.ts` asks it — values as JSON text, `undefined` as `null`, the
//! age with the local calendar fields the writer recorded (`local`). What
//! stays on the web is checked only where the core decides it: a date's
//! `Date` exists exactly when the core says the date does, and the
//! formatters print nothing exactly where the core refuses the date.

use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::store::MemoryStore;
use aregoland_core::world::World;
use serde_json::{json, Value};
use std::sync::Arc;

fn t(v: &Value) -> String {
    v.to_string()
}

struct Rig(AppModel);

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.0.query(Card::People, json!({ "birthday": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    /// An answer that crosses as JSON text.
    fn text(&self, q: Value) -> Value {
        let a = self.ask(q);
        serde_json::from_str(a.as_str().unwrap_or_else(|| panic!("no text: {a}"))).unwrap()
    }
    fn valid(&self, y: &Value, m: &Value, d: &Value) -> bool {
        self.ask(json!({ "q": "valid", "year": t(y), "month": t(m), "day": t(d) })) == json!(true)
    }
}

/// `x ?? fallback` for a member that may be absent.
fn or(sb: &Value, k: &str, fallback: i64) -> Value {
    match sb.get(k) {
        None | Some(Value::Null) => json!(fallback),
        Some(v) => v.clone(),
    }
}

fn present(sb: &Value, k: &str) -> bool {
    !matches!(sb.get(k), None | Some(Value::Null))
}

#[test]
fn the_profile_birthday_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/people-birthday.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 300, "too few steps");
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    let r = Rig(AppModel::new(cx));
    for (i, step) in steps.iter().enumerate() {
        let at = format!("birthday step {i} {} {}", step["op"], step);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let field = |k: &str| t(step.get(k).unwrap_or(&Value::Null));
        let profile = step.get("profile").cloned().unwrap_or(Value::Null);
        let member = |k: &str| t(profile.get(k).unwrap_or(&Value::Null));
        let ret = &step["ret"];
        match step["op"].as_str().unwrap() {
            "consts" => assert_eq!(&r.text(json!({ "q": "consts" })), ret, "{at}"),
            "parts" => assert_eq!(&r.ask(json!({ "q": "parts", "parts": member("birthdayParts"), "precision": member("birthdayPrecision") })), ret, "{at}"),
            "legacy" => assert_eq!(&r.ask(json!({ "q": "legacy", "parts": field("parts") })), ret, "{at}"),
            "units" => assert_eq!(&r.ask(json!({ "q": "units", "raw": if step["absent"] == json!(true) { "null".into() } else { field("raw") } })), ret, "{at}"),
            "parse" => assert_eq!(&r.text(json!({ "q": "parse", "iso": field("iso") })), ret, "{at}"),
            "reduce" => assert_eq!(&r.text(json!({ "q": "reduce", "iso": field("iso"), "parts": field("parts"), "units": field("units") })), ret, "{at}"),
            "allowAge" => assert_eq!(&r.ask(json!({ "q": "allowAge", "parts": field("parts") })), ret, "{at}"),
            "sanitize" => assert_eq!(&r.text(json!({ "q": "sanitize", "value": field("value") })), ret, "{at}"),
            "visible" => assert_eq!(&r.ask(json!({ "q": "visible", "sb": field("sb") })), ret, "{at}"),
            "hasAge" => assert_eq!(&r.ask(json!({ "q": "hasAge", "sb": field("sb") })), ret, "{at}"),
            "date" => {
                let sb = &step["sb"];
                let has = r.ask(json!({ "q": "hasAge", "sb": t(sb) })) == json!(true);
                let ok = has && r.valid(&sb["year"], &sb["month"], &sb["day"]);
                assert_eq!(!ret.is_null(), ok, "{at}: whether the date exists");
                if ok {
                    assert_eq!(ret["y"], sb["year"], "{at}");
                    assert_eq!(ret["m"].as_i64().unwrap() + 1, sb["month"].as_i64().unwrap(), "{at}");
                    assert_eq!(ret["d"], sb["day"], "{at}");
                }
            }
            "full" => {
                let sb = &step["sb"];
                let has = r.ask(json!({ "q": "hasAge", "sb": t(sb) })) == json!(true);
                let ok = has && r.valid(&sb["year"], &sb["month"], &sb["day"]);
                assert_eq!(ret != &json!(""), ok, "{at}: printed exactly for a date that exists");
            }
            "fragment" => {
                let sb = &step["sb"];
                let (hy, hm, hd) = (present(sb, "year"), present(sb, "month"), present(sb, "day"));
                let want_text = if !hy && !hm && !hd {
                    false
                } else if hd && !hm && !hy {
                    true
                } else {
                    r.valid(&or(sb, "year", 2000), &or(sb, "month", 1), &or(sb, "day", 1))
                };
                assert_eq!(ret != &json!(""), want_text, "{at}: printed exactly for a date that exists");
            }
            "age" => {
                let l = &step["local"];
                let f = |k: &str| json!([l[k]["y"], l[k]["m"], l[k]["d"]]);
                assert_eq!(&r.text(json!({ "q": "age", "diff": l["diff"], "birth": f("birth"), "now": f("now") })), ret, "{at}");
            }
            other => panic!("{at}: unknown op {other}"),
        }
    }
}
