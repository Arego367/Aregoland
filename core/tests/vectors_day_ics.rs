//! Card 5's .ics import and export against the web app's vectors
//! (`day-ics.json`, cover 4022; writer `scripts/native-shared/vectors/day-ics.ts`,
//! written before the web ran them on the core). Every case replays as the
//! adapter calls the core: the same question with the same argument text
//! gives the web's answer — the reader's times, durations and events, the
//! import's records (a fresh id set where the core names its place, as the
//! adapter sets it), the merge, the exported text byte for byte, the presets;
//! a TypeError stays one, a text that is no calendar is answered `null` (the
//! adapter throws the web's Error).

mod people_rig;

use aregoland_core::jsv::jv::{u16s, Jv};
use aregoland_core::viewmodel::{Card, CoreError};
use people_rig::{rig, s, Rig};
use serde_json::{json, Value};

pub fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-ics.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One question of part `ics`: its value, or the TypeError.
pub fn ask(r: &mut Rig, q: &str, args: &str) -> Result<Jv, &'static str> {
    match r.m.query(Card::Day, json!({ "ics": { "q": q, "args": args } })) {
        Ok(Value::String(t)) => Ok(Jv::parse(&t).unwrap().get("v").cloned().unwrap()),
        Ok(v) => panic!("an answer that is no text: {v}"),
        Err(CoreError::Format(m)) if m.contains("TypeError: ") => Err("TypeError"),
        Err(e) => panic!("{e}"),
    }
}

fn text_of(v: &Jv) -> String {
    let mut o = aregoland_core::js::JsObject::new();
    o.set("v", v.clone());
    Jv::Obj(o).text()
}

/// The import's answer as the adapter hands it on: the fresh ids set, the
/// places dropped.
fn as_adapter(v: Jv, fresh: &str) -> Jv {
    let Jv::Obj(mut o) = v else { return v };
    let places = match o.remove("fresh") {
        Some(Jv::Arr(a)) => a,
        x => panic!("no fresh list: {x:?}"),
    };
    if let Some(Jv::Arr(events)) = o.get_mut("events") {
        for p in places {
            let Jv::Num(i) = p else { panic!("a place that is no number") };
            let Jv::Obj(ev) = &mut events[i as usize] else { panic!("no record at {i}") };
            assert!(ev.get("id").is_some_and(|x| x.is_str("ics:")), "a fresh place whose id is set");
            ev.set("id", Jv::Str(u16s(&format!("ics:{fresh}"))));
        }
    }
    Jv::Obj(o)
}

pub fn replay() -> usize {
    let d = doc();
    let fresh = s(&d["fresh"]);
    let mut r = rig();
    let cases = d["cases"].as_array().unwrap();
    for (i, c) in cases.iter().enumerate() {
        let (q, a, want) = (s(&c["q"]), s(&c["a"]), s(&c["ret"]));
        let at = format!("case {i} ({q}): {}", &a.chars().take(120).collect::<String>());
        let got = ask(&mut r, &q, &a);
        if want == r#"{"throws":"TypeError"}"# {
            assert_eq!(got, Err("TypeError"), "{at}");
            continue;
        }
        let got = got.unwrap_or_else(|e| panic!("{at}: {e}"));
        if want == r#"{"throws":"Error"}"# {
            assert_eq!(got, Jv::Null, "{at}: no calendar is null");
            continue;
        }
        let got = if q == "import" && got != Jv::Null { as_adapter(got, &fresh) } else { got };
        assert_eq!(text_of(&got), want, "{at}");
    }
    cases.len()
}

#[test]
fn day_ics_vectors() {
    assert!(replay() >= 90);
}
