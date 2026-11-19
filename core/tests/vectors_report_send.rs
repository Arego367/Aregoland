//! A chat report sent (4457ae) against the web app's vectors (report-send.json;
//! writer `scripts/native-shared/vectors/report-send.ts`, written before the
//! web ran its rules on the core): a message's kind and time, the items, the
//! checks, the media's names in the zip, the body around its media and what
//! the server's answer means — through the reports part's `send` questions —
//! are what the web did. The bytes (blobs, zip, base64) are the web's; the
//! byte-identical proof through the adapter covers them.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn ask(m: &AppModel, op: &str, input: &Jv) -> Value {
    m.query(Card::App, json!({ "reports": { "q": "send", "op": op, "input": input.text() } })).unwrap_or_else(|e| panic!("{op}: {e}"))
}

fn jv(t: &str) -> Jv {
    Jv::parse(t).unwrap()
}

/// card 4's `chatMediaKindOf(type, fileMime)`, handed in by the web.
fn media_kind(m: &Jv) -> &'static str {
    let s = |k: &str| m.get(k).and_then(Jv::as_str).map(String::from_utf16_lossy);
    let (ty, mime) = (s("type"), s("fileMime").unwrap_or_default());
    match ty.as_deref() {
        Some("audio") => "voice",
        Some("image") => "photo",
        _ if mime.starts_with("image/") || mime.starts_with("video/") => "photo",
        _ => "file",
    }
}

fn with_kind(m: &Jv) -> Jv {
    let Jv::Obj(mut o) = m.clone() else { panic!() };
    o.set("mediaKind", Jv::s(media_kind(m)));
    Jv::Obj(o)
}

/// The recorded items without their bytes, the core's without `from`.
fn strip(v: &Jv, key: &str) -> Jv {
    match v {
        Jv::Arr(a) => Jv::Arr(a.iter().map(|x| strip(x, key)).collect()),
        Jv::Obj(o) => {
            let mut o = o.clone();
            o.remove(key);
            Jv::Obj(o)
        }
        other => other.clone(),
    }
}

#[test]
fn a_chat_report_sent_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/report-send.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = rig();
    let limits = m.query(Card::App, json!({ "reports": { "q": "limits" } })).unwrap();
    let mut checked = 0;
    for (n, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let at = format!("report-send step {n} {} {}", step["op"], step["label"]);
        assert!(step["error"].is_null(), "{at}");
        let input = jv(step["input"].as_str().unwrap());
        let ret = jv(step["ret"].as_str().unwrap());
        let sent: Vec<Value> = serde_json::from_str(step["sent"].as_str().unwrap()).unwrap();
        let answer: Value = serde_json::from_str(step["answer"].as_str().unwrap()).unwrap();
        match step["op"].as_str().unwrap() {
            "tables" => {
                assert_eq!(ret.get("reasons").unwrap().to_value(), limits["reportReasons"], "{at}");
                assert_eq!(ret.get("note").unwrap().to_value(), limits["reportNoteMax"], "{at}");
                assert_eq!(ret.get("media").unwrap().to_value(), limits["reportMediaMax"], "{at}");
            }
            "kind" => assert_eq!(Jv::from_value(&ask(&m, "kind", &with_kind(&input))).text(), ret.text(), "{at}"),
            "time" => assert_eq!(Jv::from_value(&ask(&m, "time", &input)).text(), ret.text(), "{at}"),
            "items" => {
                let Jv::Arr(chosen) = input else { panic!() };
                let chosen: Vec<Jv> = chosen.iter().map(|c| {
                    let Jv::Obj(mut o) = c.clone() else { panic!() };
                    let msg = with_kind(o.get("msg").unwrap());
                    o.set("msg", msg);
                    Jv::Obj(o)
                }).collect();
                let mut i = Jv::obj();
                i.set("chosen", Jv::Arr(chosen));
                let got = jv(ask(&m, "items", &Jv::Obj(i)).as_str().unwrap());
                assert_eq!(strip(&got, "from").text(), strip(&ret, "blob").text(), "{at}");
            }
            "post" if step["label"] == json!("no session") => assert!(sent.is_empty(), "{at}: the session check is the web's"),
            "post" => {
                let Jv::Obj(mut i) = input.clone() else { panic!() };
                let Some(Jv::Arr(items)) = i.get("items").cloned() else { panic!() };
                let items: Vec<Jv> = items.iter().map(|it| {
                    let Jv::Obj(mut o) = it.clone() else { panic!() };
                    if let Some(Jv::Obj(b)) = o.remove("blob") {
                        o.set("blobType", b.get("type").cloned().unwrap());
                        o.set("size", b.get("size").cloned().unwrap());
                    }
                    Jv::Obj(o)
                }).collect();
                i.set("items", Jv::Arr(items));
                i.set("now", Jv::Num(step["now"].as_f64().unwrap()));
                i.set("git", Jv::s(""));
                i.set("edition", Jv::Null);
                let plan = ask(&m, "post", &Jv::Obj(i));
                if let Some(r) = plan.get("refuse") {
                    assert!(sent.is_empty(), "{at}: refused before sending");
                    assert_eq!(ret.get("reason").map(Jv::text), Some(r.to_string()), "{at}");
                    checked += 1;
                    continue;
                }
                let [req] = &sent[..] else { panic!("{at}: one request") };
                for k in ["head", "tail", "whole"] {
                    assert_eq!(plan.get(k), req.get(k), "{at}: {k}");
                }
                let names: Vec<(Value, Value)> = plan["entries"].as_array().unwrap().iter().map(|e| {
                    let size = &input.get("items").and_then(|x| if let Jv::Arr(a) = x { a.get(e["index"].as_u64().unwrap() as usize).cloned() } else { None }).unwrap();
                    (e["name"].clone(), size.get("blob").unwrap().get("size").unwrap().to_value())
                }).collect();
                let want: Vec<(Value, Value)> = req.get("entries").map(|es| es.as_array().unwrap().iter().map(|e| (e["name"].clone(), e["size"].clone())).collect()).unwrap_or_default();
                assert_eq!(names, want, "{at}: the zip's entries");
                let mut a = Jv::obj();
                a.set("status", Jv::from_value(&answer["status"]));
                if let Some(e) = answer["body"].get("error") {
                    a.set("error", Jv::from_value(e));
                }
                let meaning = ask(&m, "answer", &Jv::Obj(a));
                if meaning == json!("too-large") {
                    assert!(ret.get("reason").is_some_and(|r| r.is_str("too-large")), "{at}");
                } else if ret.get("ok").is_some_and(|o| matches!(o, Jv::Bool(true))) {
                    let extra = answer["body"]["attachmentsMissing"].as_f64().unwrap_or(0.0);
                    assert_eq!(ret.get("mediaMissing").unwrap().to_value().as_f64(), Some(plan["mediaMissing"].as_f64().unwrap() + extra), "{at}");
                }
            }
            "amend" => {
                let Jv::Obj(mut i) = input.clone() else { panic!() };
                i.set("git", Jv::s(""));
                i.set("edition", Jv::Null);
                let plan = ask(&m, "amend", &Jv::Obj(i));
                if let Some(r) = plan.get("refuse") {
                    assert!(sent.is_empty(), "{at}");
                    assert_eq!(ret.get("reason").map(Jv::text), Some(r.to_string()), "{at}");
                    checked += 1;
                    continue;
                }
                let [req] = &sent[..] else { panic!("{at}: one request") };
                assert_eq!(plan.get("whole"), req.get("whole"), "{at}");
                let status = answer["status"].as_f64().unwrap();
                let meaning = ask(&m, "answer", &Jv::from_value(&json!({ "amend": true, "status": status, "ok": (200.0..300.0).contains(&status) })));
                match meaning.as_str() {
                    Some("ok") => assert_eq!(ret.text(), r#"{"ok":true}"#, "{at}"),
                    Some("unknown") => assert!(ret.get("reason").is_some_and(|r| r.is_str("unknown")), "{at}"),
                    _ => assert!(ret.get("ok").is_some_and(|o| matches!(o, Jv::Bool(false))), "{at}"),
                }
            }
            other => panic!("{at}: no op {other}"),
        }
        checked += 1;
    }
    assert_eq!(checked, v["steps"].as_array().unwrap().len());
}
