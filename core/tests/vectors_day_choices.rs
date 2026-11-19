//! Card 5's duration choices, the invitation gate and card 0's colour row
//! against the web app's vectors (`day-choices.json`, 4460b; writer
//! `scripts/native-shared/vectors/day-choices.ts`, written before
//! `duration-presets.ts`, `event-colors.ts` and `calendar-invite-gate.ts`
//! ran on the core). Every step replays as its adapter calls the core: the
//! same question with the same argument text gives the web's answer; a write
//! the core asks for is what the store held after the step (outside a full
//! store, whose shelf the writer's `cmp` proves); the gate's dialogue asks
//! the stood-in functions what the web asked them, in order.
//!
//! The store before a step is the one recorded after the step before (the
//! web reads `localStorage` for the durations, the shelf first for the row).

use std::sync::Arc;

use aregoland_core::js::JsObject;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

pub const DUR: &str = "aregoland_calendar_duration_presets";
pub const ROW: &str = "aregoland_calendar_color_row";
const UNDEF: &str = "\u{0}u";
const NUM: &str = "\u{0}n";

pub fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    AppModel::new(cx)
}

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/day-choices.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One question of a card 5 part with its argument text: the answer, or the error.
pub fn day(m: &AppModel, part: &str, q: &str, args: &str) -> Result<Jv, String> {
    match m.query(Card::Day, json!({ part: { "q": q, "args": args } })) {
        Ok(Value::String(t)) => Ok(Jv::parse(&t).unwrap().get("v").cloned().unwrap()),
        Ok(v) => panic!("an answer that is no text: {v}"),
        Err(e) => Err(e.to_string()),
    }
}

/// One question of card 0's settings.
pub fn settings(m: &AppModel, q: Value) -> Value {
    m.query(Card::App, json!({ "settings": q })).unwrap()
}

fn is_mark(v: &Jv, k: &str) -> bool {
    matches!(v, Jv::Obj(o) if o.len() == 1 && o.contains(k))
}

/// `dayText` of a value `JSON.parse` made: non-finite numbers marked.
fn marked(v: &Jv) -> Jv {
    match v {
        Jv::Num(n) if !n.is_finite() => {
            let mut o = JsObject::new();
            o.set(NUM, Jv::s(if n.is_nan() { "NaN" } else if *n > 0.0 { "Infinity" } else { "-Infinity" }));
            Jv::Obj(o)
        }
        Jv::Arr(a) => Jv::Arr(a.iter().map(marked).collect()),
        Jv::Obj(o) => {
            let mut out = JsObject::new();
            for (k, x) in o.iter() {
                out.set(k, marked(x));
            }
            Jv::Obj(out)
        }
        x => x.clone(),
    }
}

/// `JSON.stringify` of a value in the day border's form; `rep`: the writer's
/// replacer (`undefined` → "(undefined)"), else `undefined` members drop.
fn js(v: &Jv, rep: bool) -> Option<Jv> {
    if is_mark(v, UNDEF) {
        return rep.then(|| Jv::s("(undefined)"));
    }
    if is_mark(v, NUM) {
        return Some(Jv::Null);
    }
    Some(match v {
        Jv::Arr(a) => Jv::Arr(a.iter().map(|x| js(x, rep).unwrap_or(Jv::Null)).collect()),
        Jv::Obj(o) => {
            let mut out = JsObject::new();
            for (k, x) in o.iter() {
                if let Some(y) = js(x, rep) {
                    out.set(k, y);
                }
            }
            Jv::Obj(out)
        }
        x => x.clone(),
    })
}

fn text_of(v: &Jv) -> String {
    js(v, false).map_or("null".into(), |x| x.text())
}

/// `${n}`.
fn num_text(v: &Jv) -> String {
    match v {
        Jv::Num(n) if n.is_nan() => "NaN".into(),
        Jv::Num(n) if n.is_infinite() => (if *n > 0.0 { "Infinity" } else { "-Infinity" }).into(),
        Jv::Num(n) => aregoland_core::js::js_num(*n),
        Jv::Obj(o) if is_mark(v, NUM) => String::from_utf16_lossy(o.get(NUM).and_then(Jv::as_str).unwrap()),
        _ => panic!("no number: {v:?}"),
    }
}

/// An argument text of the step (`undefined` when absent).
fn arg<'a>(st: &'a Value, k: &str) -> Option<&'a str> {
    st.get(k).and_then(Value::as_str)
}

/// `{k: text, …}` from member texts (absent ones left out).
fn args(members: &[(&str, Option<&str>)]) -> String {
    let inner: Vec<String> = members.iter().filter_map(|(k, v)| v.map(|v| format!("{}:{v}", json!(k)))).collect();
    format!("{{{}}}", inner.join(","))
}

struct Store {
    store: Value,
    shelf: Value,
}

impl Store {
    fn get(&self, k: &str) -> Option<String> {
        self.store.get(k).and_then(Value::as_str).map(str::to_string)
    }
    fn read_local(&self, k: &str) -> Option<String> {
        self.shelf.get(k).and_then(Value::as_str).map(str::to_string).or_else(|| self.get(k))
    }
}

/// The durations' stored list as the adapter sends it: `JSON.parse` of the
/// text (`"[]"` when absent), `undefined` when it is no JSON.
fn dur_raw(s: &Store) -> Option<String> {
    Jv::parse(&s.get(DUR).unwrap_or_else(|| "[]".into())).map(|v| marked(&v).text())
}

/// `readColorRowSetting` through the adapter: the row's text, or `None` (`null`).
fn row_stored(m: &AppModel, s: &Store) -> Option<String> {
    let raw = s.read_local(ROW).filter(|r| !r.is_empty())?;
    let v = Jv::parse(&raw)?;
    settings(m, json!({ "q": "colorRow", "value": v.text() })).as_str().map(str::to_string)
}

fn jv(text: &str) -> Jv {
    Jv::parse(text).unwrap()
}

pub fn replay() -> usize {
    let d = doc();
    let m = model();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let mut s = Store { store: json!({}), shelf: json!({}) };
        let mut full = false;
        for st in sc["steps"].as_array().unwrap() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{} · {op}: {}", sc["name"], st);
            let want = &st["ret"];
            let after = Store { store: st["after"]["store"].clone(), shelf: st["after"]["shelf"].clone() };
            let ret = |v: &Jv| Value::String(text_of(v));
            let got: Value = match op {
                "put" => Value::Null,
                "full" => {
                    full = st["on"] == json!(true);
                    Value::Null
                }
                "valid" | "builtin" | "clock" | "builtins" => ret(&day(&m, "choices", op, &args(&[("mins", arg(st, "mins"))])).unwrap()),
                "user" | "all" | "taken" => {
                    let q = if op == "user" { "own" } else { op };
                    let raw = dur_raw(&s);
                    ret(&day(&m, "choices", q, &args(&[("raw", raw.as_deref()), ("mins", arg(st, "mins"))])).unwrap())
                }
                "add" | "remove" => {
                    let raw = dur_raw(&s);
                    let next = day(&m, "choices", op, &args(&[("raw", raw.as_deref()), ("mins", arg(st, "mins"))])).unwrap();
                    let written = (next != Jv::Null).then(|| next.text());
                    if !full {
                        assert_eq!(after.get(DUR), written.or_else(|| s.get(DUR)), "{at}: the store after");
                    }
                    Value::Null
                }
                "label" => ret(&day(&m, "choices", "label", &args(&[("mins", arg(st, "mins")), ("hour", arg(st, "h")), ("min", arg(st, "m"))])).unwrap()),
                "words" => {
                    let pieces = day(&m, "choices", "words", &args(&[("mins", arg(st, "mins"))])).unwrap();
                    let Jv::Arr(ps) = pieces else { panic!("{at}: pieces") };
                    let said: Vec<String> = ps
                        .iter()
                        .map(|p| {
                            let Jv::Arr(p) = p else { panic!("{at}: a piece") };
                            let w = if p[0] == Jv::s("h") { "H" } else { "M" };
                            format!("{w}({})", num_text(&p[1]))
                        })
                        .collect();
                    Value::String(json!(said.join(" ")).to_string())
                }
                "clean" => Value::String(settings(&m, json!({ "q": "colorRow", "value": arg(st, "raw") })).as_str().unwrap().to_string()),
                "stored" => Value::String(row_stored(&m, &s).unwrap_or_else(|| "null".into())),
                "load" => Value::String(row_stored(&m, &s).unwrap_or_else(|| r#"["amber","green","teal","cyan","blue","indigo","violet","pink"]"#.into())),
                "save" | "apply" => {
                    let row = if op == "save" {
                        Some(settings(&m, json!({ "q": "colorRow", "value": arg(st, "row") })).as_str().unwrap().to_string())
                    } else {
                        let current = row_stored(&m, &s).unwrap_or_else(|| "null".into());
                        settings(&m, json!({ "q": "colorRowApply", "value": arg(st, "value"), "current": current })).as_str().map(|t| {
                            settings(&m, json!({ "q": "colorRow", "value": t })).as_str().unwrap().to_string()
                        })
                    };
                    let event = st["events"].as_array().unwrap().iter().any(|e| e == "aregoland-calendar-color-row-changed");
                    match &row {
                        Some(r) if !full => {
                            assert_eq!(after.get(ROW).as_deref(), Some(r.as_str()), "{at}: the row written");
                            assert!(event, "{at}: the change event");
                        }
                        None => assert_eq!((after.get(ROW), event), (s.get(ROW), false), "{at}: nothing written"),
                        _ => {}
                    }
                    if op == "save" {
                        Value::String((!full || event).to_string())
                    } else {
                        Value::Null
                    }
                }
                "gate" => {
                    let (calls, r) = gate(&m, st);
                    assert_eq!(Value::Array(calls), st["calls"], "{at}: what it asked");
                    Value::String(r)
                }
                other => panic!("no op {other}"),
            };
            let want = if want.is_null() { Value::Null } else { want.clone() };
            if op == "save" && full {
                // The refusal: `false` exactly when nothing fired.
                assert_eq!(got, want, "{at}");
            } else {
                assert_eq!(got, want, "{at}");
            }
            s = after;
            n += 1;
        }
    }
    n
}

/// The gate's dialogue with the stood-in functions of the step.
fn gate(m: &AppModel, st: &Value) -> (Vec<Value>, String) {
    let invite = arg(st, "invite");
    let existing = arg(st, "existing");
    let mut facts: Vec<(String, String)> = Vec::new();
    let mut calls = Vec::new();
    let answer = |k: &str| arg(st, k).unwrap_or(r#"{"\u0000u":1}"#).to_string();
    let undef_or = |v: Option<&Jv>| -> Value {
        match v {
            Some(x) if !is_mark(x, UNDEF) => js(x, true).unwrap().to_value(),
            _ => json!("(undefined)"),
        }
    };
    for _ in 0..4 {
        let f = format!("{{{}}}", facts.iter().map(|(k, v)| format!("{}:{v}", json!(k))).collect::<Vec<_>>().join(","));
        let a = args(&[("invite", invite), ("peerId", arg(st, "peerId")), ("existing", existing), ("facts", Some(&f))]);
        let step = day(m, "invitations", "gate", &a).unwrap();
        if let Some(done) = step.get("done") {
            let fact = |k: &str| facts.iter().find(|(x, _)| x == k).map(|(_, v)| jv(v));
            let mut o = JsObject::new();
            o.set("gate", js(&fact("gate").unwrap(), true).unwrap());
            o.set("seriesInvite", fact("series").and_then(|v| js(&v, true)).unwrap_or(Jv::s("(undefined)")));
            o.set("toGuardian", js(done.get("toGuardian").unwrap(), true).unwrap());
            return (calls, js(&Jv::Obj(o), false).unwrap().text());
        }
        match step.get("ask").and_then(Jv::as_str).map(String::from_utf16_lossy).as_deref() {
            Some("series") => {
                calls.push(json!(["series", undef_or(step.get("splitFrom")), undef_or(step.get("peerId"))]));
                facts.push(("series".into(), answer("series")));
            }
            Some("share") => {
                let Some(Jv::Obj(share)) = step.get("share") else { panic!("a share") };
                let mut sent = JsObject::new();
                for (k, v) in share.iter() {
                    if k == "payload" {
                        let mut p = JsObject::new();
                        p.set("invite", arg(st, "record").map_or(Jv::Obj(mark_undef()), jv));
                        sent.set(k, Jv::Obj(p));
                    } else {
                        sent.set(k, v.clone());
                    }
                }
                calls.push(json!(["share", js(&Jv::Obj(sent), true).unwrap().text()]));
                facts.push(("gate".into(), answer("gate")));
            }
            Some("guardian") => {
                calls.push(json!(["guardian", step.get("kind").unwrap().to_value(), undef_or(step.get("objectId"))]));
                facts.push(("guardian".into(), answer("guardian")));
            }
            other => panic!("an ask {other:?}: {step:?}"),
        }
    }
    panic!("the gate did not end: {st}")
}

fn mark_undef() -> JsObject<Jv> {
    let mut o = JsObject::new();
    o.set(UNDEF, Jv::Num(1.0));
    o
}

#[test]
fn day_choices_vectors() {
    assert!(replay() >= 400);
}
