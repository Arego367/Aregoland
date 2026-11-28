//! The call log's rules against the web app's vectors (call-log.json, 4932c;
//! writer `scripts/native-shared/vectors/call-log.ts`, written from
//! `calls.ts` before it ran on the core). Every step replays through card
//! App's part `calllog` as the adapter asks it, from the stored texts the
//! step starts with: which entries the list reads, what a new entry and a
//! removed contact write — the store refusing writes longer than the step's
//! limit, the trimmed log once more, the warning —, the chat line of a call
//! and the missed calls seen, byte for byte as the web wrote them. The random
//! part of a chat line's id and its displayed time are the platform's: the
//! replay takes them from the web's line.

use std::sync::Arc;

use aregoland_core::jsv::jv::{lossy, Jv};
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const LOG: &str = "aregoland_call_log";
const SEEN: &str = "aregoland_calls_seen";
/// `FIXED_NOW` of the writer's environment.
const NOW: f64 = 1_792_584_000_000.0;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/call-log.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Jv) -> Value {
    m.query(Card::App, json!({ "calllog": { "q": q, "a": a.text() } })).unwrap()
}

fn obj(members: Vec<(&str, Jv)>) -> Jv {
    let mut o = Jv::obj();
    for (k, v) in members {
        o.set(k, v);
    }
    Jv::Obj(o)
}

fn arg(s: &Value, k: &str) -> Option<Jv> {
    s["args"][k].as_str().map(|t| Jv::parse(t).unwrap())
}

fn raw(v: &Value) -> Jv {
    v.as_str().map_or(Jv::Null, Jv::s)
}

fn with(mut a: Vec<(&'static str, Jv)>, k: &'static str, v: Option<Jv>) -> Vec<(&'static str, Jv)> {
    if let Some(v) = v {
        a.push((k, v));
    }
    a
}

struct Store {
    limit: Option<usize>,
    calls: Vec<Value>,
}

impl Store {
    /// `writeLocal(key, text)`: refused when longer than the limit.
    fn write(&mut self, key: &str, text: &str) -> bool {
        if self.limit.is_some_and(|l| text.encode_utf16().count() > l) {
            self.calls.push(json!(["write", key, "refused"]));
            false
        } else {
            self.calls.push(json!(["write", key, text]));
            true
        }
    }

    /// `persistCallLog(text)`.
    fn persist(&mut self, m: &AppModel, text: &str) {
        if self.write(LOG, text) {
            return;
        }
        let trimmed = ask(m, "trim", obj(vec![("log", Jv::s(text))]));
        if !self.write(LOG, trimmed.as_str().unwrap()) {
            self.calls.push(json!(["warn", "[calls] Anrufliste nicht gespeichert (Speicher voll)"]));
        }
    }
}

/// `readLocalList(key)` as the web parses it.
fn list(text: &Value) -> Vec<Jv> {
    match text.as_str().filter(|t| !t.is_empty()).and_then(Jv::parse) {
        Some(Jv::Arr(l)) => l,
        _ => Vec::new(),
    }
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 200);
    let m = core();
    let mut seen = std::collections::BTreeMap::<String, usize>::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        let at = &s["at"];
        let mut st = Store { limit: at["limit"].as_u64().map(|l| l as usize), calls: Vec::new() };
        let ret: Option<String> = match f {
            "load" => {
                let l = list(&at["log"]);
                let idx = ask(&m, "valid", obj(vec![("raw", raw(&at["log"]))]));
                Some(Jv::Arr(idx.as_array().unwrap().iter().map(|i| l[i.as_u64().unwrap() as usize].clone()).collect()).text())
            }
            "save" => {
                let text = ask(&m, "add", obj(vec![("raw", raw(&at["log"])), ("entry", arg(s, "entry").unwrap())]));
                st.persist(&m, text.as_str().unwrap());
                None
            }
            "remove" => {
                let text = ask(&m, "remove", obj(with(vec![("raw", raw(&at["log"]))], "contactId", arg(s, "contactId"))));
                if let Some(t) = text.as_str() {
                    st.persist(&m, t);
                }
                None
            }
            "chatLine" => {
                let p = arg(s, "p").unwrap();
                let web = Jv::parse(s["ret"].as_str().unwrap()).unwrap();
                let rand = match p.get("rand") {
                    Some(r) if !matches!(r, Jv::Null) => r.clone(),
                    _ => {
                        // The drawn part: what the web's id carries after `call-<time>-`.
                        let id = lossy(web.get("id").unwrap().as_str().unwrap());
                        Jv::s(id.rsplit('-').next().unwrap())
                    }
                };
                let stamp = web.get("timestamp").cloned();
                let line = ask(&m, "chatLine", obj(with(vec![("p", p), ("rand", rand)], "stamp", stamp)));
                Some(line.as_str().unwrap().to_string())
            }
            "seenAt" => Some(ask(&m, "seenAt", obj(with(vec![("raw", raw(&at["seen"]))], "contactId", arg(s, "contactId")))).to_string()),
            "seenMark" => {
                let text = ask(&m, "seenMark", obj(with(vec![("raw", raw(&at["seen"])), ("now", Jv::Num(NOW))], "contactId", arg(s, "contactId"))));
                st.write(SEEN, text.as_str().unwrap());
                None
            }
            "seenClear" => {
                let text = ask(&m, "seenClear", obj(with(vec![("raw", raw(&at["seen"]))], "contactId", arg(s, "contactId"))));
                if let Some(t) = text.as_str() {
                    st.write(SEEN, t);
                }
                None
            }
            other => panic!("{name}: unknown fn {other}"),
        };
        assert_eq!(ret.as_deref(), s["ret"].as_str(), "{name}");
        let want: Value = serde_json::from_str(s["calls"].as_str().unwrap()).unwrap();
        assert_eq!(Value::Array(st.calls), want, "{name}: the store writes");
        *seen.entry(f.to_string()).or_default() += 1;
    }
    assert_eq!(seen.len(), 7, "{seen:?}");
    assert!(seen["save"] >= 30 && seen["seenAt"] >= 50 && seen["chatLine"] >= 15, "{seen:?}");
}
