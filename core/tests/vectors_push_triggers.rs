//! Card 0's push triggers against the web app's vectors (`push-triggers.json`,
//! 4460c; writer `scripts/native-shared/vectors/push-triggers.ts`, written
//! before `push-triggers.ts` ran on the core). Every step replays as the
//! adapter drives the core: the table, the stored switches over the
//! defaults, the fire dialogue with the stood-in answers (the questions asked
//! in the web's order, what the shell and the notification got), what a
//! notification shows by the preview level, the Alltag wake notice's words.
//! The store before a step is the one recorded after the step before.

use std::sync::Arc;

use aregoland_core::js::JsObject;
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

pub const KEY: &str = "aregoland_push_triggers";
const UNDEF: &str = "\u{0}u";

pub fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    AppModel::new(cx)
}

pub fn notif(m: &AppModel, q: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "notif": q })).map_err(|e| e.to_string())
}

/// One question of card 5's part `triggers` with its argument object: the value.
pub fn day(m: &AppModel, q: &str, args: &Jv) -> Result<Jv, String> {
    match m.query(Card::Day, json!({ "triggers": { "q": q, "args": args.text() } })) {
        Ok(Value::String(t)) => Ok(Jv::parse(&t).unwrap().get("v").cloned().unwrap()),
        Ok(v) => panic!("an answer that is no text: {v}"),
        Err(e) => Err(e.to_string()),
    }
}

fn args(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

/// `loadPushTriggerSettings`' text over the stored text.
pub fn settings(m: &AppModel, stored: Option<&str>) -> String {
    let raw = stored.map_or_else(undef, Jv::s);
    let v = day(m, "settings", &args(vec![("raw", raw)])).unwrap();
    String::from_utf16_lossy(v.as_str().unwrap())
}

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/push-triggers.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn is_undef(v: &Jv) -> bool {
    matches!(v, Jv::Obj(o) if o.len() == 1 && o.contains(UNDEF))
}

fn undef() -> Jv {
    let mut o = JsObject::new();
    o.set(UNDEF, Jv::Num(1.0));
    Jv::Obj(o)
}

/// A step argument as the border's value (absent: the `undefined` mark).
fn arg(st: &Value, k: &str) -> Jv {
    st.get(k).and_then(Value::as_str).map_or_else(undef, |t| Jv::parse(t).unwrap())
}

/// `JSON.stringify(v, (k, x) => x === undefined ? "(undefined)" : x)`.
fn rep(v: &Jv) -> Jv {
    if is_undef(v) {
        return Jv::s("(undefined)");
    }
    match v {
        Jv::Arr(a) => Jv::Arr(a.iter().map(rep).collect()),
        Jv::Obj(o) => {
            let mut out = JsObject::new();
            for (k, x) in o.iter() {
                out.set(k, rep(x));
            }
            Jv::Obj(out)
        }
        x => x.clone(),
    }
}

fn u(v: &Jv) -> Value {
    rep(v).to_value()
}

fn get(v: &Jv, k: &str) -> Jv {
    v.get(k).cloned().unwrap_or_else(undef)
}

fn t(key: &Jv) -> Jv {
    let k = if is_undef(key) { "undefined".to_string() } else { String::from_utf16_lossy(key.as_str().unwrap()) };
    Jv::s(&format!("T({k})"))
}

/// `pushTriggerShownText` through the core: its `{title, body}`.
fn shown(m: &AppModel, key: &Jv, level: &Jv, opts: &Jv) -> Jv {
    let c = day(m, "shown", &args(vec![("key", key.clone()), ("level", level.clone())])).unwrap().to_value();
    let mut o = JsObject::new();
    if c.is_null() {
        o.set("title", get(opts, "title"));
        o.set("body", get(opts, "body"));
    } else {
        o.set("title", t(&Jv::from_value(&c["title"])));
        o.set("body", if c["body"].is_null() { get(opts, "body") } else { t(&Jv::from_value(&c["body"])) });
    }
    Jv::Obj(o)
}

/// `JSON.stringify` of an answer: `undefined` members left out.
fn text(v: &Jv) -> String {
    fn drop(v: &Jv) -> Jv {
        match v {
            Jv::Obj(o) => {
                let mut out = JsObject::new();
                for (k, x) in o.iter() {
                    if !is_undef(x) {
                        out.set(k, drop(x));
                    }
                }
                Jv::Obj(out)
            }
            Jv::Arr(a) => Jv::Arr(a.iter().map(|x| if is_undef(x) { Jv::Null } else { drop(x) }).collect()),
            x => x.clone(),
        }
    }
    drop(v).text()
}


/// `firePushTrigger` through the core, the step's stood-in answers given.
fn fire(m: &AppModel, st: &Value, stored: Option<&str>) -> Vec<Value> {
    let mut calls = Vec::new();
    let settings = Jv::parse(&settings(m, stored)).unwrap();
    let key = arg(st, "key");
    let opts = arg(st, "opts");
    let mut o = JsObject::new();
    for k in ["title", "body", "tag", "target", "senderDeviceId"] {
        o.set(k, get(&opts, k));
    }
    let mut facts = JsObject::new();
    for _ in 0..4 {
        let mut a = JsObject::new();
        a.set("key", key.clone());
        a.set("settings", settings.clone());
        a.set("opts", Jv::Obj(o.clone()));
        a.set("facts", Jv::Obj(facts.clone()));
        let r = day(m, "fire", &Jv::Obj(a)).unwrap();
        if r.get("stop").is_some() {
            return calls;
        }
        if let Some(ask) = r.get("ask") {
            if ask.is_str("child") {
                calls.push(json!(["child"]));
                facts.set("child", arg(st, "child"));
            } else {
                let mut g = JsObject::new();
                g.set("senderDeviceId", get(&r, "sender"));
                calls.push(json!(["gate", u(&get(&r, "category")), rep(&Jv::Obj(g)).text()]));
                facts.set("decision", arg(st, "decision"));
            }
            continue;
        }
        let go = r.get("go").unwrap();
        calls.push(json!(["level"]));
        let sh = shown(m, &key, &arg(st, "level"), &opts);
        calls.push(json!(["visible"]));
        if !arg(st, "visible").truthy() || is_undef(&arg(st, "visible")) {
            calls.push(json!(["wake", u(&get(go, "wake")), u(&get(&sh, "title")), u(&get(&sh, "body")), get(go, "target").text()]));
        }
        let perm = arg(st, "perm");
        if is_undef(&perm) || !perm.is_str("granted") {
            return calls;
        }
        let mut p = JsObject::new();
        p.set("body", get(&sh, "body"));
        p.set("icon", get(go, "icon"));
        p.set("tag", get(go, "tag"));
        p.set("silent", get(go, "silent"));
        calls.push(json!(["post", u(&get(&sh, "title")), rep(&Jv::Obj(p)).text(), rep(&get(go, "target")).text()]));
        return calls;
    }
    panic!("the fire did not end: {st}")
}

fn wake(m: &AppModel, st: &Value) -> Result<String, String> {
    let what = arg(st, "what");
    let opts = arg(st, "opts");
    let mut o = JsObject::new();
    for k in ["senderName", "objectTitle", "level", "named"] {
        o.set(k, get(&opts, k));
    }
    let mut a = JsObject::new();
    a.set("what", what);
    a.set("opts", Jv::Obj(o));
    let f = day(m, "wake", &Jv::Obj(a))?;
    let kind = t(&get(&f, "what"));
    let mut out = JsObject::new();
    let form = get(&f, "form");
    if form.is_str("kind") {
        out.set("title", kind);
    } else if form.is_str("withTitle") {
        out.set("title", get(&opts, "senderName"));
        let mut vars = JsObject::new();
        vars.set("what", kind);
        vars.set("title", get(&f, "title"));
        let w = String::from_utf16_lossy(get(&f, "withTitle").as_str().unwrap());
        out.set("body", Jv::s(&format!("T({w}|{})", Jv::Obj(vars).text())));
    } else {
        out.set("title", get(&opts, "senderName"));
        out.set("body", kind);
    }
    Ok(text(&Jv::Obj(out)))
}

pub fn replay() -> usize {
    let d = doc();
    let m = model();
    let mut n = 0;
    for sc in d["scenarios"].as_array().unwrap() {
        let mut stored: Option<String> = None;
        for st in sc["steps"].as_array().unwrap() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{} · {op}: {}", sc["name"], st);
            let want = st["ret"].clone();
            match op {
                "put" | "full" | "save" => {}
                "table" => {
                    let tb = notif(&m, json!({ "q": "triggerTable" })).unwrap();
                    let mut o = JsObject::new();
                    o.set("keys", Jv::from_value(&tb["keys"]));
                    o.set("childAllowed", Jv::from_value(&tb["childAllowed"]));
                    o.set("defaults", Jv::parse(tb["defaults"].as_str().unwrap()).unwrap());
                    o.set("key", Jv::s(KEY));
                    assert_eq!(Value::String(Jv::Obj(o).text()), want, "{at}");
                }
                "load" => {
                    assert_eq!(Value::String(settings(&m, stored.as_deref())), want, "{at}");
                }
                "fire" => {
                    let calls = fire(&m, st, stored.as_deref());
                    assert_eq!(Value::Array(calls), st["calls"], "{at}");
                    assert_eq!(want, json!("\"(undefined)\""), "{at}");
                }
                "shown" => {
                    let sh = shown(&m, &arg(st, "key"), &arg(st, "level"), &arg(st, "opts"));
                    assert_eq!(Value::String(text(&sh)), want, "{at}");
                    assert_eq!(st["calls"], json!([["level"]]), "{at}");
                }
                "wake" => {
                    let got = wake(&m, st);
                    match got {
                        Ok(t) => assert_eq!(Value::String(t), want, "{at}"),
                        Err(e) => assert!(e.contains("TypeError") && want.get("throws").is_some(), "{at}: {e}"),
                    }
                }
                other => panic!("no op {other}"),
            }
            stored = st["after"]["store"][KEY].as_str().map(str::to_string);
            n += 1;
        }
    }
    n
}

#[test]
fn push_triggers_vectors() {
    assert!(replay() >= 200);
}
