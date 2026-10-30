//! Card 5's room tasks in the calendar against the web app's vectors
//! (`day-rooms.json`, cover 4024; writer
//! `scripts/native-shared/vectors/day-rooms.ts`, written before the web ran
//! them on the core), and the attacks on them (`mod attack`). Every case
//! replays as the adapter calls the core: the same question with the same
//! argument text gives the web's answer — the colour, an own and a child's
//! entry (member order, `undefined` places), the ids built, recognised and
//! taken apart; a TypeError stays one.

mod people_rig;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

pub fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-rooms.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One question of part `rooms`: its value, or the TypeError.
pub fn ask(r: &mut Rig, q: &str, args: &str) -> Result<Jv, String> {
    match r.m.query(Card::Day, json!({ "rooms": { "q": q, "args": args } })) {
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
        let got = got.unwrap_or_else(|e| panic!("{at}: {e}"));
        assert_eq!(text_of(&got), want, "{at}");
    }
    cases.len()
}

#[test]
fn day_rooms_vectors() {
    assert!(replay() >= 500);
}

/// Attacks on the room-task entry: a room task record arrives through the
/// house sync from any member, so everything the rules read is foreign.
///
/// 1. Prototype names are no colours: `from-constructor-1` (the web got
///    `Object` itself back, a function as the colour), `toString`,
///    `__proto__` — all `teal`.
/// 2. A colour that is no text throws a TypeError (the calendar's reader
///    stops), never a crash; a falsy one is `teal`.
/// 3. The border's marks cannot be forged: a title or due date
///    `{"\u0000u":1}` escaped by the adapter is an object — a truthy due
///    date — not read as absent.
/// 4. Ids cannot be pushed into the other kind: a house id that holds
///    `room-task-child:` still builds an own entry's id, and an own id is
///    never read as a child's (and back).
/// 5. Size: a 1 MB gradient without a match, a 1 MB id and a 1 MB title
///    are answered quickly.
mod attack {
    use super::*;
    use std::time::Instant;

    fn call(r: &mut Rig, q: &str, args: Value) -> Jv {
        ask(r, q, &args.to_string()).unwrap()
    }

    fn color(r: &mut Rig, g: Value) -> Jv {
        call(r, "color", json!({ "gradient": g }))
    }

    fn entry(due: Value, title: Value, color: Value) -> Value {
        json!({ "entry": { "task": { "id": "t", "title": title, "dueDate": due }, "space": { "id": "s", "color": color } } })
    }

    #[test]
    fn prototype_names_are_no_colours() {
        let mut r = rig();
        for b in ["constructor", "tostring", "valueof", "proto", "hasownproperty", "isprototypeof"] {
            assert_eq!(color(&mut r, json!(format!("from-{b}-1"))), Jv::s("teal"), "{b}");
        }
        assert_eq!(color(&mut r, json!("__proto__")), Jv::s("teal"));
        let e = call(&mut r, "event", entry(json!("2026-10-30"), json!("T"), json!("from-constructor-500 to-x-1")));
        assert_eq!(e.get("color"), Some(&Jv::s("teal")));
    }

    #[test]
    fn a_colour_that_is_no_text() {
        let mut r = rig();
        for g in [json!(5), json!(true), json!([]), json!({}), json!(["from-blue-1"]), json!({ "startsWith": 1 })] {
            assert!(matches!(ask(&mut r, "color", &json!({ "gradient": g }).to_string()), Err(m) if m.contains("TypeError: ")), "{g}");
        }
        for g in [json!(null), json!(0), json!(""), json!(false)] {
            assert_eq!(color(&mut r, g.clone()), Jv::s("teal"), "{g}");
        }
        assert_eq!(color(&mut r, json!("#<script>")), Jv::s("#<script>"));
    }

    #[test]
    fn marks_cannot_be_forged() {
        let mut r = rig();
        let forged = json!({ "\u{0}\u{0}u": 1 });
        let e = call(&mut r, "event", entry(forged.clone(), forged.clone(), json!("")));
        assert!(e.is_obj(), "an escaped mark is an object, a truthy due date");
        assert!(e.get("date").is_some_and(Jv::is_obj) && e.get("title").is_some_and(Jv::is_obj));
        // The real mark is `undefined`: no due date.
        assert_eq!(call(&mut r, "event", entry(json!({ "\u{0}u": 1 }), json!("T"), json!(""))), Jv::Null);
        assert_eq!(call(&mut r, "id", json!({ "spaceId": forged, "taskId": { "\u{0}u": 1 } })), Jv::s("room-task:[object Object]:undefined"));
    }

    #[test]
    fn ids_keep_their_kind() {
        let mut r = rig();
        let own = call(&mut r, "id", json!({ "spaceId": "-child:c:s", "taskId": "t" }));
        assert_eq!(own, Jv::s("room-task:-child:c:s:t"));
        let ownc = call(&mut r, "isChildId", json!({ "id": own.to_value() }));
        assert_eq!(ownc, Jv::Bool(false));
        let p = call(&mut r, "parse", json!({ "id": own.to_value() }));
        assert_eq!(p.get("spaceId"), Some(&Jv::s("-child")));
        assert_eq!(p.get("taskId"), Some(&Jv::s("c:s:t")));
        let child = call(&mut r, "childId", json!({ "childId": "c", "spaceId": "s", "taskId": "t:u" }));
        assert_eq!(call(&mut r, "isId", json!({ "id": child.to_value() })), Jv::Bool(false));
        assert_eq!(call(&mut r, "parse", json!({ "id": child.to_value() })), Jv::Null);
        let pc = call(&mut r, "parseChild", json!({ "id": child.to_value() }));
        assert_eq!(pc.get("taskId"), Some(&Jv::s("t:u")));
        // A house id with a `:` moves the cut — the id's form is the rule.
        let p = call(&mut r, "parse", json!({ "id": "room-task:h:1:t" }));
        assert_eq!((p.get("spaceId"), p.get("taskId")), (Some(&Jv::s("h")), Some(&Jv::s("1:t"))));
    }

    #[test]
    fn size() {
        let mut r = rig();
        let big = "from-".repeat(200_000);
        let t = Instant::now();
        assert_eq!(color(&mut r, json!(big)), Jv::s("teal"));
        let long = "a".repeat(1_000_000);
        assert_eq!(color(&mut r, json!(format!("from-{long}-1"))), Jv::s("teal"));
        let id = format!("room-task:{long}");
        assert_eq!(call(&mut r, "parse", json!({ "id": id })), Jv::Null);
        let e = call(&mut r, "event", entry(json!("2026-10-30"), json!(long), json!("from-blue-1")));
        assert!(e.is_obj());
        assert!(t.elapsed().as_secs() < 5, "{:?}", t.elapsed());
    }
}
