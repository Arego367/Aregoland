//! The live line's small receive rules against the web app's vectors
//! (wire-small.json, 4931b; writer `scripts/native-shared/vectors/wire-small.ts`,
//! written from `internal-control-types.ts` and `reply-quote.ts` before they
//! ran on the core). Every step replays through card App's part `wire`:
//! which `_t` is an internal packet, which raw text carries its marker, and
//! the quote of a reply out, from the wire, labelled and for a resend — the
//! answers byte for byte as the web wrote them (texts keep half surrogate
//! pairs), a throw where the web threw. The history lookup by id and the name
//! lookups stay the web's; here they are played as the adapter makes them,
//! and the lookups the core asks for are exactly the ones the web made.

use std::sync::Arc;

use aregoland_core::jsv::jv::{lossy, Jv};
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/wire-small.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

/// The arguments as one JSON text, each member's recorded text as it is (an
/// absent one — `undefined` — left out, as `JSON.stringify` does).
fn args(members: &[(&str, Option<String>)]) -> String {
    let inner: Vec<String> = members.iter().filter_map(|(k, v)| v.as_ref().map(|v| format!("{}:{v}", json!(k)))).collect();
    format!("{{{}}}", inner.join(","))
}

fn ask(m: &AppModel, q: &str, a: String) -> Result<Value, String> {
    m.query(Card::App, json!({ "wire": { "q": q, "a": a } })).map_err(|e| e.to_string())
}

fn arg(s: &Value, k: &str) -> Option<String> {
    s["args"][k].as_str().map(str::to_string)
}

fn jv(text: &Option<String>) -> Jv {
    text.as_deref().and_then(Jv::parse).unwrap_or(Jv::Null)
}

/// `history.find((m) => m.id === id)` as its JSON text, or `null`.
fn find(history: &Jv, id: Option<&Jv>) -> String {
    let Some(id) = id else { return "null".into() };
    match history {
        Jv::Arr(l) => l.iter().find(|m| m.get("id").is_some_and(|x| x.strict_eq(id))).map_or("null".into(), Jv::text),
        _ => "null".into(),
    }
}

fn name_of(id: &str) -> &'static str {
    match id {
        "dev-carla" => "Carla",
        "dev-bert" => "Bert",
        _ => "?",
    }
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 150);
    let m = core();
    let mut seen = std::collections::BTreeMap::<String, usize>::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        let ret = s["ret"].as_str();
        let mut calls: Vec<Value> = Vec::new();
        let got: Result<Value, String> = match f {
            "internal" => ask(&m, "internal", args(&[("t", arg(s, "t"))])).map(|v| Value::String(v.to_string())),
            "looksInternal" => ask(&m, "looksInternal", args(&[("raw", arg(s, "raw"))])).map(|v| Value::String(v.to_string())),
            "forWire" => ask(&m, "forWire", args(&[("quoted", arg(s, "quoted")), ("author", arg(s, "author"))])),
            "read" => ask(&m, "read", args(&[("raw", arg(s, "raw"))])),
            "fromWire" => {
                let re = jv(&arg(s, "re"));
                let own = find(&jv(&arg(s, "history")), re.get("id"));
                let mine: Vec<String> = serde_json::from_str(&arg(s, "mine").unwrap()).unwrap();
                ask(&m, "fromWire", args(&[("re", arg(s, "re")), ("own", Some(own)), ("senderName", arg(s, "senderName"))])).map(|v| {
                    let answer = Jv::parse(v.as_str().unwrap()).unwrap();
                    let Jv::Obj(mut reply) = answer.get("reply").cloned().unwrap() else { panic!("{name}: no reply") };
                    let label = if let Some(Jv::Str(u)) = answer.get("isMe") {
                        let id = lossy(u);
                        let me = mine.contains(&id);
                        calls.push(json!(["isMe", id, me]));
                        if me {
                            Some("Du".to_string())
                        } else {
                            calls.push(json!(["nameOf", id, name_of(&id)]));
                            Some(name_of(&id).to_string())
                        }
                    } else if let Some(Jv::Str(u)) = answer.get("nameOf") {
                        let id = lossy(u);
                        calls.push(json!(["nameOf", id, name_of(&id)]));
                        Some(name_of(&id).to_string())
                    } else {
                        None
                    };
                    if let Some(l) = label {
                        reply.set("sender", Jv::s(&l));
                    }
                    Value::String(Jv::Obj(reply).text())
                })
            }
            "ofStored" => {
                let msg = jv(&arg(s, "msg"));
                let qid = msg.get("replyTo").and_then(|q| q.get("id")).filter(|i| i.truthy());
                let quoted = find(&jv(&arg(s, "history")), qid);
                let msg_text = format!("{{\"replyTo\":{}}}", msg.get("replyTo").map_or("null".into(), Jv::text));
                ask(&m, "ofStored", args(&[("msg", Some(msg_text)), ("quoted", Some(quoted)), ("author", arg(s, "author"))]))
            }
            other => panic!("{name}: unknown fn {other}"),
        };
        match (ret, got) {
            (Some(r), Err(e)) if r.starts_with("throws ") => assert!(e.contains(&format!("{}:", &r[7..])), "{name}: {e}"),
            (Some(r), Ok(Value::String(t))) => assert_eq!(t, r, "{name}"),
            // `undefined` on the web (no quote to resend): the adapter turns the core's `null` into it.
            (None, Ok(Value::String(t))) if f == "ofStored" => assert_eq!(t, "null", "{name}"),
            (r, g) => panic!("{name}: web {r:?}, core {g:?}"),
        }
        let want: Value = serde_json::from_str(s["calls"].as_str().unwrap()).unwrap();
        assert_eq!(Value::Array(calls), want, "{name}: the lookups");
        *seen.entry(f.to_string()).or_default() += 1;
    }
    assert_eq!(seen.len(), 6, "{seen:?}");
    assert!(seen["internal"] >= 80 && seen["looksInternal"] >= 30 && seen["fromWire"] >= 15, "{seen:?}");
}
