//! Card 0's data export (4457e) against the web app's vectors
//! (app-data-export.json; writer `scripts/native-shared/vectors/app-data-export.ts`,
//! written before the web ran its rules on the core): each export built
//! through the `dataExport` part's JSON face as `gdpr-export.ts` asks it —
//! the keys the core's plan names read from what the part held, the server
//! part's verdict and its cleaned data — is the very `daten.json` content the
//! web built, byte for byte.

use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn ask(m: &AppModel, q: &str, input: Option<String>) -> Value {
    let mut body = json!({ "q": q });
    if let Some(i) = input {
        body["input"] = json!(i);
    }
    m.query(Card::App, json!({ "dataExport": body })).unwrap_or_else(|e| panic!("dataExport {q}: {e}"))
}

/// The input `collect` reads, from what the part held (in the store's order).
fn collect_input(m: &AppModel, held: &[Jv], date: &Jv, version: &Jv) -> String {
    let plan = ask(m, "plan", None);
    let get = |k: &str| held.iter().find_map(|p| match p {
        Jv::Arr(kv) if kv.first().is_some_and(|x| x.is_str(k)) => kv.get(1).cloned(),
        _ => None,
    });
    let raws: Vec<Jv> = plan["keys"].as_array().unwrap().iter().map(|k| {
        let k = k.as_str().unwrap();
        Jv::Arr(vec![Jv::s(k), get(k).unwrap_or(Jv::Null)])
    }).collect();
    let prefixes: Vec<&str> = plan["prefixes"].as_array().unwrap().iter().map(|p| p.as_str().unwrap()).collect();
    let prefixed: Vec<Jv> = held.iter().filter(|p| match p {
        Jv::Arr(kv) => kv.first().and_then(Jv::as_str).is_some_and(|k| prefixes.iter().any(|pre| String::from_utf16_lossy(k).starts_with(pre))) && matches!(kv.get(1), Some(Jv::Str(_))),
        _ => false,
    }).cloned().collect();
    let mut o = Jv::obj();
    o.set("raws", Jv::Arr(raws));
    o.set("prefixed", Jv::Arr(prefixed));
    o.set("exportDate", date.clone());
    o.set("appVersion", version.clone());
    Jv::Obj(o).text()
}

#[test]
fn the_data_export_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/app-data-export.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = rig();
    let mut server = Value::Null;
    let mut server_text = String::from("null");
    let mut checked = 0;
    for (i, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let at = format!("export step {i} {} {}", step["op"], step["label"]);
        match step["op"].as_str().unwrap() {
            "server" => {
                server_text = step["value"].as_str().unwrap().to_string();
                server = serde_json::from_str(&server_text).unwrap();
            }
            op @ ("collect" | "full") => {
                let want = Jv::parse(step["ret"].as_str().unwrap()).unwrap();
                let Jv::Arr(held) = Jv::parse(step["held"].as_str().unwrap()).unwrap() else { panic!("{at}: no part") };
                let base = ask(&m, "collect", Some(collect_input(&m, &held, want.get("exportDate").unwrap(), want.get("appVersion").unwrap())));
                let mut got = Jv::parse(base.as_str().unwrap()).unwrap();
                if op == "full" {
                    // The web's half: signing, the network and reading the archive, as the step ran them;
                    // the assembly is the core's (`full`, 4457ah).
                    let server = if step["label"] == json!("no identity") {
                        Jv::Null
                    } else {
                        let stage = if step["label"] == json!("signature failed") { json!({ "stage": "signFailed" }) } else if server == json!("throw") { json!({ "stage": "thrown" }) } else {
                            json!({ "stage": "answered", "ok": server["status"].as_u64().unwrap() < 300, "status": server["status"], "hasExport": server["body"]["export"].is_object() })
                        };
                        let gap = ask(&m, "serverGap", Some(stage.to_string()));
                        let mut part = Jv::obj();
                        if gap.is_null() {
                            // The server's answer as it came (its members in their order).
                            part.set("data", Jv::parse(&server_text).unwrap().get("body").and_then(|b| b.get("export")).cloned().unwrap());
                            part.set("gap", Jv::Null);
                        } else {
                            let mut g = Jv::obj();
                            for k in ["category", "reason", "status"] {
                                if let Some(x) = gap.get(k) {
                                    g.set(k, Jv::from_value(x));
                                }
                            }
                            part.set("data", Jv::Null);
                            part.set("gap", Jv::Obj(g));
                        }
                        Jv::Obj(part)
                    };
                    // The active part reads the moment archive (empty in the vector world); a sleeping one does not.
                    let archive = if step["label"].as_str().unwrap_or("").starts_with("active") { Jv::parse(r#"{"list":[]}"#).unwrap() } else { Jv::Null };
                    let mut input = Jv::obj();
                    input.set("base", got.clone());
                    input.set("archive", archive);
                    input.set("server", server);
                    got = Jv::parse(ask(&m, "full", Some(Jv::Obj(input).text())).as_str().unwrap()).unwrap();
                }
                assert_eq!(got.text(), want.text(), "{at}");
                checked += 1;
            }
            _ => {}
        }
    }
    assert!(checked >= 10, "checked {checked}");
}
