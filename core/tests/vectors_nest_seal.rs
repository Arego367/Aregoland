//! Card 10's Nest seal (4459h, `core/src/cards/cloud/nest_seal.rs`) against
//! the web app's vectors (nest-seal.json; writer
//! `scripts/native-shared/vectors/nest-seal.ts`, written before
//! `nest-sync-seal.ts`, `nest-rest-secret.ts` and `folder-sync-runner.ts` ran
//! on the core). What a change seals and the entry the Nest keeps (the tags
//! as the file holds them), the sealed form, the rows from before, the retry
//! waits and the added folders replay here exactly; the opened rows and the
//! rest secret (fresh keys, a stand-in Nest) are held byte for byte through
//! the web adapter, their rules asserted in `attack_nest_seal.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// `folderInside` for the plain paths of the file (the adapter hands the platform's answer in).
fn inside(a: &str, b: &str) -> bool {
    let sep = if b.ends_with('/') || b.ends_with('\\') { b.to_string() } else if b.contains('\\') { format!("{b}\\") } else { format!("{b}/") };
    a.starts_with(&sep)
}

#[test]
fn nest_seal_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/nest-seal.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ask = |q: Value| match m.query(Card::Cloud, json!({ "nestSeal": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    };
    let arg = |st: &Value, k: &str| -> Value { serde_json::from_str(st[k].as_str().unwrap()).unwrap() };
    let mut waits: std::collections::HashMap<String, f64> = Default::default();
    let mut folders: Vec<Value> = Vec::new();
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let want: Value = serde_json::from_str(st["ret"].as_str().unwrap_or("null")).unwrap();
            match st["op"].as_str().unwrap() {
                "seal" => {
                    let inner = ask(json!({ "q": "sealInner", "c": st["c"] }));
                    assert_eq!(inner, want["item"]["s"], "inner: {st}");
                    let mut out = ask(json!({ "q": "sealOut", "c": st["c"], "potF": want["pot"], "idF": want["id"], "s": "S" }));
                    out["item"]["s"] = want["item"]["s"].clone();
                    assert_eq!(out, want, "{st}");
                }
                "isSealed" => assert_eq!(ask(json!({ "q": "sealed", "item": st["item"] })), want, "{st}"),
                "open" if arg(st, "kind") == json!("plain") => {
                    let plan = ask(json!({ "q": "openPlan", "c": st["c"] }));
                    let got = if plan["do"] == "legacy" { plan["out"].clone() } else { assert_eq!(plan["do"], "drop"); Value::Null };
                    assert_eq!(got, want, "{st}");
                }
                "round" => {
                    let id = arg(st, "id").as_str().unwrap().to_string();
                    let ok = arg(st, "ok").as_bool().unwrap();
                    let mut q = json!({ "q": "retry", "ok": ok });
                    if let Some(p) = waits.get(&id) {
                        q["prev"] = json!(p);
                    }
                    let w = ask(q);
                    match w.as_f64() {
                        Some(x) => { waits.insert(id, x); }
                        None => { waits.remove(&id); }
                    }
                    assert_eq!(w, want["wait"], "{st}");
                }
                "add" => {
                    if st.get("pick").is_none() {
                        continue; // a pick that threw: the platform's, before any rule
                    }
                    let pick = arg(st, "pick");
                    let Some(root) = pick["root"].as_str() else { continue };
                    let rows: Vec<Value> = folders.iter().map(|f| { let r = f["root"].as_str().unwrap(); json!({ "root": r, "inside": inside(root, r), "holds": inside(r, root) }) }).collect();
                    let kind = ask(json!({ "q": "addCheck", "root": root, "folders": Value::Array(rows).to_string() }));
                    let got = if kind.is_null() {
                        let f = ask(json!({ "q": "newFolder", "id": "id", "name": pick["name"], "root": root, "nestUrl": "http://nest.example:8765" }));
                        folders.push(f.clone());
                        json!({ "kind": "added", "folder": f })
                    } else {
                        json!({ "kind": kind })
                    };
                    assert_eq!(got, want["result"], "{st}");
                    assert_eq!(Value::Array(folders.clone()), want["folders"], "{st}");
                }
                _ => continue,
            }
            n += 1;
        }
    }
    assert_eq!(n, 38);
}
