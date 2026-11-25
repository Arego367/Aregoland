//! Asking an author for a sender key, against the web app's vectors
//! (sender-key-ask.json, 4930f; writer `scripts/native-shared/vectors/sender-key-ask.ts`,
//! written from `sender-key-ask.ts` before it ran on the core). Every step
//! replays through card App's part `skask`: the shape check, the
//! discriminator and what a report mark carries; the pacer's steps on one
//! instance in order (and a fresh one filled past its cap); each scan on the
//! one module pacer (what was sent, what the nodes were asked, the next due);
//! each answer with the house as the web held it, its own key and the one
//! limiter; the limiter's own runs on fresh instances.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/sender-key-ask.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// A step's arguments as one JSON text (each member's own text kept, lone surrogates too).
fn arg_text(args: &Value, extra: &[(&str, Value)]) -> String {
    let mut parts: Vec<String> = args.as_object().unwrap().iter().map(|(k, v)| format!("{}:{}", json!(k), v.as_str().unwrap_or("null"))).collect();
    for (k, v) in extra {
        parts.push(format!("{}:{}", json!(k), v));
    }
    format!("{{{}}}", parts.join(","))
}

fn arg(args: &Value, k: &str) -> Value {
    serde_json::from_str(args[k].as_str().unwrap_or("null")).unwrap()
}

struct Core(AppModel);

impl Core {
    fn ask(&self, q: &str, a: String) -> Value {
        self.0.query(Card::App, json!({ "skask": { "q": q, "a": a } })).unwrap()
    }
    fn act(&mut self, op: &str, a: Value) -> Value {
        self.0.act(Card::App, json!({ "skask": { "op": op, "a": a.to_string() } })).unwrap()
    }
    fn act_text(&mut self, op: &str, a: String) -> Value {
        self.0.act(Card::App, json!({ "skask": { "op": op, "a": a } })).unwrap()
    }
}

/// The answer as the writer wrote it: JSON text, `null` for undefined.
fn text(v: &Value) -> Value {
    Value::String(Jv::from_value(v).text())
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 70);
    let mut c = Core(AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) }));
    let pacer = c.act("pacerNew", json!({}));
    let scan_pacer = c.act("pacerNew", json!({}));
    let limiter = c.act("limiterNew", json!({}));
    let mut wrong = Vec::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let a = &s["args"];
        let got = match s["fn"].as_str().unwrap() {
            "parse" => match c.ask("parse", arg_text(a, &[])) {
                Value::Null => json!("null"),
                t => t,
            },
            "isAsk" => text(&c.ask("isAsk", arg_text(a, &[]))),
            "markCarries" => {
                // The report's and the leave's own checks are the core's already; the vectors name them.
                let p = arg(a, "payload");
                let kind = p.get("kind").and_then(Value::as_str).unwrap_or("");
                let report = kind == "space-report" && p.get("reports").is_some();
                let leave = kind == "space-leave" && p.get("leave").is_some();
                text(&c.ask("carries", arg_text(a, &[("report", json!(report)), ("leave", json!(leave))])))
            }
            "pacerDue" => text(&c.act_text("pacerDue", arg_text(a, &[("g", pacer.clone())]))),
            "pacerNext" => text(&c.ask("pacerNext", arg_text(a, &[("g", pacer.clone())]))),
            "pacerForget" => {
                c.act_text("pacerForget", arg_text(a, &[("g", pacer.clone())]));
                Value::Null
            }
            "pacerFill" => {
                let g = c.act("pacerNew", json!({}));
                for i in 0..258 {
                    c.act("pacerDue", json!({ "g": g, "key": format!("k{i}"), "now": 1_000_000 }));
                }
                let next = |c: &Core, k: &str| c.ask("pacerNext", json!({ "g": g, "keys": [k] }).to_string());
                text(&json!([next(&c, "k0"), next(&c, "k1"), next(&c, "k2"), next(&c, "k257")]))
            }
            "pacerKey" => {
                let k = c.ask("pacerKey", json!({ "channel": arg(a, "channelId"), "author": arg(a, "author") }).to_string());
                text(&k)
            }
            "scan" => {
                let out = c.act_text("scan", arg_text(a, &[("g", scan_pacer.clone()), ("channel", json!(scan_channel(name))), ("spaceId", json!("space-1"))]));
                let sent = out["send"].clone();
                let nodes = if out["nodes"].is_null() { json!([]) } else { json!([out["nodes"]]) };
                if let Some(want) = s.get("sent") {
                    if text(&sent) != *want || text(&nodes) != s["nodes"] {
                        wrong.push(format!("{name}: sent {sent} nodes {nodes}, want {want} {}", s["nodes"]));
                    }
                }
                text(&out["next"])
            }
            "answer" => {
                let house = arg(a, "house");
                let envelope = arg(a, "envelope");
                let space = if envelope == json!("space-1") { house } else { Value::Null };
                let out = c.ask("answer", json!({ "payload": arg(a, "payload"), "envelope": envelope, "asker": arg(a, "asker"), "me": arg(a, "me"), "space": space }).to_string());
                let verdict = match out.get("verdict") {
                    Some(v) => v.clone(),
                    None if arg(a, "haveKey") != json!(true) => json!("no-own-key"),
                    None => {
                        let ok = c.act("limiterAllow", json!({ "g": limiter, "asker": arg(a, "asker"), "channel": out["key"], "now": arg(a, "now") }));
                        if ok == json!(true) { json!("answered") } else { json!("throttled") }
                    }
                };
                text(&verdict)
            }
            "limiterRun" => {
                let g = c.act("limiterNew", json!({}));
                let mut seq = Vec::new();
                for i in 0..32 {
                    seq.push(c.act("limiterAllow", json!({ "g": g, "asker": format!("AC-{i}"), "channel": "ch", "now": 1_000_000 + i })));
                }
                for (asker, at) in [("AC-0", 1_060_000), ("AC-40", 1_060_001), ("AC-41", 1_060_002)] {
                    seq.push(c.act("limiterAllow", json!({ "g": g, "asker": asker, "channel": "ch", "now": at })));
                }
                text(&Value::Array(seq))
            }
            "limiterPair" => {
                let g = c.act("limiterNew", json!({}));
                let seq: Vec<Value> = [("ch", 1_000_000), ("ch", 1_009_999), ("ch", 1_010_000), ("ch-2", 1_010_000)]
                    .iter()
                    .map(|(ch, at)| c.act("limiterAllow", json!({ "g": g, "asker": "AC-1", "channel": ch, "now": at })))
                    .collect();
                text(&Value::Array(seq))
            }
            other => panic!("unknown fn {other}"),
        };
        if got != s["ret"] {
            wrong.push(format!("{name}: got {got} want {}", s["ret"]));
        }
    }
    assert!(wrong.is_empty(), "{} steps differ:\n{}", wrong.len(), wrong.join("\n"));
}

/// The channel each scan of the writer named.
fn scan_channel(name: &str) -> &'static str {
    if name.contains("throws") { "ch-throw" } else { "ch-scan" }
}
