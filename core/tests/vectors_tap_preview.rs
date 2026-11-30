//! The tapped notice at a file's head and which media get a preview against
//! the web app's vectors (tap-preview.json, 4933c; writer
//! `scripts/native-shared/vectors/tap-preview.ts`, written from
//! `file-start-tap.ts` and `media-preview.ts` before they ran on the core).
//! Every step replays through card App's part `tappreview` as the adapters
//! ask it — the refusal the probe hears or the tap claimed, the preview way
//! and the canvas asked, sizes as `String(n)` — with the calls the web made,
//! byte for byte as the web wrote them.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/tap-preview.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "tappreview": { "q": q, "a": a.to_string() } })).unwrap()
}

/// The canvas stand-in's answer per way.
fn drawn(kind: &str) -> Value {
    json!(if kind == "image" { "data:image/jpeg;base64,AA==" } else { "data:image/jpeg;base64,AQ==" })
}

/// `makePreview(blob, mime, maxEdge?)`: the way asked of the core, the canvas
/// stand-in called with the blob's size and the edge (`None`: it threw).
fn make(m: &AppModel, mime: &Value, size: u64, edge: Option<&str>, fails: bool, calls: &mut Vec<Value>) -> Option<Value> {
    let kind = ask(m, "previewKind", json!({ "mime": mime }));
    let Some(kind) = kind.as_str() else { return Some(Value::Null) };
    let edge = match edge {
        Some(e) => e.to_string(),
        None => ask(m, "numbers", json!({}))["maxEdge"].to_string(),
    };
    calls.push(json!([kind, size, edge]));
    if fails {
        None
    } else {
        Some(drawn(kind))
    }
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 700);
    let m = core();
    let mut seen = std::collections::BTreeMap::<String, usize>::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        let w: Value = serde_json::from_str(s["world"].as_str().unwrap()).unwrap();
        let args: Value = serde_json::from_str(s["args"].as_str().unwrap()).unwrap();
        let fails = w["fails"].as_bool().unwrap_or(false);
        let mut calls: Vec<Value> = Vec::new();
        let got: Value = match f {
            "tap" => {
                let input = &args[0];
                let refusal = ask(&m, "tapGate", input.clone());
                if let Some(why) = refusal.as_str() {
                    calls.push(json!(["notRedeemed", why]));
                    json!(false)
                } else {
                    let chat = input["chatId"].as_str().unwrap();
                    calls.push(json!(["claim", chat]));
                    json!(w["tap"].as_str() == Some(chat))
                }
            }
            "category" => ask(&m, "category", json!({ "mime": args[0] })),
            "kind" => ask(&m, "previewKind", json!({ "mime": args[0] })),
            "should" => ask(&m, "shouldPreview", json!({ "mime": args[0], "size": args[1]["num"] })),
            "numbers" => {
                let n = ask(&m, "numbers", json!({}));
                json!({ "maxEdge": n["maxEdge"].to_string(), "quality": n["quality"].to_string(), "minOriginalBytes": n["minOriginalBytes"].to_string() })
            }
            "make" => {
                let size: u64 = args[1]["num"].as_str().unwrap().parse().unwrap();
                let edge = args.get(2).map(|e| e["num"].as_str().unwrap().to_string());
                match make(&m, &args[0], size, edge.as_deref(), fails, &mut calls) {
                    Some(v) => v,
                    None => json!("throws Error"),
                }
            }
            "fromDataUrl" => {
                let parsed = &args[1];
                if parsed.is_null() {
                    Value::Null
                } else if ask(&m, "shouldPreview", json!({ "mime": parsed["mime"], "size": parsed["size"] })) != json!(true) {
                    Value::Null
                } else {
                    let size: u64 = parsed["size"].as_str().unwrap().parse().unwrap();
                    make(&m, &parsed["mime"], size, None, fails, &mut calls).unwrap_or(Value::Null)
                }
            }
            other => panic!("{name}: unknown fn {other}"),
        };
        let want = match s["ret"].as_str() {
            None => Value::Null,
            Some(r) if r.starts_with("throws ") => json!(r),
            Some(r) => serde_json::from_str(r).unwrap(),
        };
        assert_eq!(got, want, "{name}");
        let want: Value = serde_json::from_str(s["calls"].as_str().unwrap()).unwrap();
        assert_eq!(Value::Array(calls), want, "{name}: what was asked");
        *seen.entry(f.to_string()).or_default() += 1;
    }
    assert_eq!(seen.len(), 7, "{seen:?}");
    assert!(seen["tap"] >= 1000 && seen["should"] >= 70 && seen["kind"] >= 30 && seen["fromDataUrl"] >= 28, "{seen:?}");
}
