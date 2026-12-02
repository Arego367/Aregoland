//! The support window's and the history restore's limits (4457ai) against
//! the web app's vectors (support-limits.json; writer
//! `scripts/native-shared/vectors/support-limits.ts`, written before the web
//! read them from the core): the limits, a request's title, and what a
//! support message and a follow-up check and send are what the web did —
//! through the reports part's `limits` and `send` questions and card 4's
//! `historyRestore` `limits`.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn send(m: &AppModel, op: &str, input: &str) -> Value {
    m.query(Card::App, json!({ "reports": { "q": "send", "op": op, "input": input } })).unwrap_or_else(|e| panic!("{op}: {e}"))
}

#[test]
fn the_support_limits_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/support-limits.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = rig();
    let limits = m.query(Card::App, json!({ "reports": { "q": "limits" } })).unwrap();
    let restore = m.query(Card::People, json!({ "historyRestore": { "q": "limits" } })).unwrap();
    let mut checked = 0;
    for (n, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let at = format!("support-limits step {n} {} {}", step["op"], step["label"]);
        assert!(step["error"].is_null(), "{at}");
        let input = step["input"].as_str().unwrap();
        // `ret` read with serde only where it holds no lone surrogate (a title cut mid-pair does).
        let ret = || -> Value { serde_json::from_str(step["ret"].as_str().unwrap()).unwrap() };
        let sent: Vec<Value> = serde_json::from_str(step["sent"].as_str().unwrap()).unwrap();
        match step["op"].as_str().unwrap() {
            "tables" => {
                let ret = ret();
                assert_eq!(ret["text"], limits["supportTextMax"], "{at}");
                assert_eq!(ret["types"], limits["supportFileTypes"], "{at}");
                assert_eq!(ret["fileMax"], limits["supportFileMax"], "{at}");
                assert_eq!(ret["filesSumMax"], limits["supportFilesSumMax"], "{at}");
                assert_eq!(ret["filesMax"], limits["supportFilesMax"], "{at}");
                assert_eq!(ret["maxMessages"], restore["maxMessages"], "{at}");
                assert_eq!(ret["ttlMs"], restore["ttlMs"], "{at}");
            }
            "title" => {
                let got = Jv::parse(send(&m, "ticketTitle", input).as_str().unwrap()).unwrap();
                assert_eq!(got.text(), Jv::parse(step["ret"].as_str().unwrap()).unwrap().text(), "{at}");
            }
            op @ ("message" | "followup") => {
                let long = send(&m, "supportText", input) == json!(true);
                if long {
                    assert_eq!(ret(), json!({ "ok": false, "reason": "too-long" }), "{at}");
                    assert!(sent.is_empty(), "{at}: nothing went out");
                } else {
                    let [req] = &sent[..] else { panic!("{at}: one request") };
                    if op == "message" {
                        // The body: the text, then version and platform as the core says (no edition, no hash here), the locale.
                        let ed: Value = serde_json::from_str(send(&m, "edition", r#"{"edition":null,"git":""}"#).as_str().unwrap()).unwrap();
                        let text: Value = serde_json::from_str::<Value>(input).unwrap()["text"].clone();
                        let want = format!(r#"{{"text":{},"version":{},"platform":{},"locale":"de"}}"#, text, ed["version"], ed["platform"]);
                        assert_eq!(req["body"].as_str().unwrap(), want, "{at}: body");
                    }
                }
            }
            other => panic!("{at}: no op {other}"),
        }
        checked += 1;
    }
    assert_eq!(checked, v["steps"].as_array().unwrap().len());
}
