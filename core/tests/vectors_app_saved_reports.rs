//! Card 0's saved reports (4457d) against the web app's vectors
//! (app-saved-reports.json; writer `scripts/native-shared/vectors/app-saved-reports.ts`,
//! written before the web ran its rules on the core): every step's records
//! built through the reports part's JSON face as `saved-reports.ts` asks it —
//! the web's own halves (IndexedDB, sealing, signing, the network) taken from
//! what the web left — and they are the very texts the web kept: each kept
//! report as opened, each medium's key and type, the list's order, the items
//! a report gives back, the check's verdict.

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};
use std::sync::Arc;

fn rig() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    AppModel::new(cx)
}

fn ask(m: &AppModel, op: &str, input: Value) -> Value {
    m.query(Card::App, json!({ "reports": { "q": "saved", "op": op, "input": input.to_string() } })).unwrap_or_else(|e| panic!("saved {op}: {e}"))
}

/// A question whose input is JSON text already (members in the web's order).
fn ask_text(m: &AppModel, op: &str, input: String) -> Value {
    m.query(Card::App, json!({ "reports": { "q": "saved", "op": op, "input": input } })).unwrap_or_else(|e| panic!("saved {op}: {e}"))
}

/// `{...text, k: v}` for a JSON text, keeping its order.
fn with(text: &str, set: &[(&str, Jv)]) -> String {
    let Some(Jv::Obj(mut o)) = Jv::parse(text) else { panic!("no object: {text}") };
    for (k, v) in set {
        o.set(k, v.clone());
    }
    Jv::Obj(o).text()
}

fn jv(text: &str) -> Jv {
    Jv::parse(text).unwrap()
}

fn parse(v: &Value) -> Value {
    serde_json::from_str(v.as_str().unwrap()).unwrap()
}

/// Numbers compared as numbers.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| same(p, q)),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same(v, w))),
        _ => a == b,
    }
}

/// The kept media a step added, as `{key: mime}`.
fn new_media(before: &Value, after: &Value) -> Vec<(String, Value)> {
    after.as_object().unwrap().iter().filter(|(k, _)| before.get(*k).is_none()).map(|(k, v)| (k.clone(), v["mime"].clone())).collect()
}

fn media_of(plan: &Value) -> Vec<(String, Value)> {
    plan.as_array().unwrap().iter().map(|r| (r["key"].as_str().unwrap().to_string(), r["mime"].clone())).collect()
}

/// The web's proof steps on a report: signed (taken from what it kept) and confirmed if it was.
fn prove(m: &AppModel, rep: &str, kept: &Value) -> String {
    let mut text = rep.to_string();
    if ask(m, "needsProof", json!({ "report": parse(&json!(rep)) })) == json!(true) {
        let p = &kept["proof"];
        // `signReportProof`'s object, in its order.
        let signed = jv(&with("{}", &[("fingerprint", Jv::from_value(&p["fingerprint"])), ("deviceId", Jv::from_value(&p["deviceId"])), ("signature", Jv::from_value(&p["signature"]))]));
        text = ask_text(m, "proofFresh", with("{}", &[("report", jv(&text)), ("signed", signed)])).as_str().unwrap().to_string();
    }
    let now: Value = serde_json::from_str(&text).unwrap();
    if ask(m, "needsConfirm", json!({ "proof": now["proof"] })) == json!(true) && !kept["proof"]["confirmedAt"].is_null() {
        let c = json!({ "confirmedAt": kept["proof"]["confirmedAt"], "alId": kept["proof"]["confirmedAlId"] });
        let r = jv(&text);
        let proof = r.get("proof").cloned().unwrap();
        text = ask_text(m, "proofConfirm", with("{}", &[("report", r), ("proof", proof), ("confirmation", Jv::from_value(&c))])).as_str().unwrap().to_string();
    }
    text
}

#[test]
fn the_saved_reports_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/app-saved-reports.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 40);
    let m = rig();
    let empty = json!({});
    let mut evidence = Value::Null;
    let mut checked = 0;
    for (i, step) in steps.iter().enumerate() {
        let at = format!("saved step {i} {} {}", step["op"], step["label"]);
        let prev = if i == 0 { (&empty, &empty) } else { (&steps[i - 1]["reports"], &steps[i - 1]["media"]) };
        let (reports, media) = (&step["reports"], &step["media"]);
        let id_at = |w: &Value| step["ids"][w.as_u64().unwrap() as usize].as_str().unwrap().to_string();
        let now = if i == 0 { step["now"].as_f64().unwrap() } else { steps[i - 1]["now"].as_f64().unwrap() };
        match step["op"].as_str().unwrap() {
            "save" | "savePage" => {
                let ret = &step["ret"];
                let id = ret["id"].as_str().unwrap();
                let input = with(step["input"].as_str().unwrap(), &[("id", Jv::s(id)), ("now", Jv::Num(ret["savedAt"].as_f64().unwrap()))]);
                if step["op"] == "save" {
                    let out = ask_text(&m, "new", input);
                    assert_eq!(out["report"], reports[id], "{at}: the kept record");
                    assert_eq!(media_of(&out["media"]), new_media(prev.1, media), "{at}: the media");
                } else {
                    assert_eq!(ask_text(&m, "page", input), reports[id], "{at}: the kept page record");
                }
                checked += 1;
            }
            "list" => {
                // In the order the store hands the rows over (the vector world's store: as put).
                let list: Vec<Jv> = step["ids"].as_array().unwrap().iter().filter_map(|id| prev.0[id.as_str().unwrap()].as_str()).map(jv).collect();
                let sorted = parse(&ask_text(&m, "sort", with("{}", &[("list", Jv::Arr(list))])));
                assert!(same(&sorted, &step["ret"]), "{at}: the order\n core {sorted}\n web  {}", step["ret"]);
                checked += 1;
            }
            "items" => {
                let id = id_at(&step["which"]);
                let shells = ask(&m, "items", json!({ "report": parse(&reports[id.as_str()]) }));
                for (s, want) in shells.as_array().unwrap().iter().zip(step["ret"].as_array().unwrap()) {
                    let mut got = parse(&s["item"]);
                    if s["media"] == json!(true) {
                        got["blob"] = match want["blob"].clone() {
                            Value::Null => Value::Null,
                            b => {
                                assert!(!s["n"].is_null(), "{at}: an original is named");
                                b
                            }
                        };
                    }
                    assert!(same(&got, want), "{at}: item\n core {got}\n web  {want}");
                }
                checked += 1;
            }
            "sent" | "amendSent" => {
                if step["label"] == json!("unknown") {
                    continue;
                }
                let id = id_at(&step["which"]);
                let before = jv(prev.0[id.as_str()].as_str().unwrap());
                let out = if step["op"] == "sent" {
                    let when = step.get("at").and_then(Value::as_f64).unwrap_or(now);
                    ask_text(&m, "sent", with("{}", &[("report", before), ("ticket", Jv::from_value(&step["ticket"])), ("at", Jv::Num(when))]))
                } else {
                    ask_text(&m, "amendSent", with("{}", &[("report", before), ("at", Jv::Num(now))]))
                };
                assert_eq!(out, reports[id.as_str()], "{at}");
                checked += 1;
            }
            "prove" => {
                let id = id_at(&step["which"]);
                let kept = parse(&reports[id.as_str()]);
                let got = prove(&m, prev.0[id.as_str()].as_str().unwrap(), &kept);
                assert_eq!(json!(got), reports[id.as_str()], "{at}");
                checked += 1;
            }
            "evidence" => {
                evidence = match &step["value"] {
                    Value::Null => Value::Null,
                    e => json!({ "proof": e["proof"].as_object().map(|p| json!({ "confirmedAt": p["confirmed_at"], "alId": p["al_id"] })) }),
                };
            }
            "check" => {
                let id = id_at(&step["which"]);
                let rep = parse(&reports[id.as_str()]);
                let got = ask(&m, "check", json!({ "hasProof": !rep["proof"].is_null(), "same": true, "evidence": evidence }));
                assert!(same(&got, &step["ret"]), "{at}: {got} vs {}", step["ret"]);
                checked += 1;
            }
            "amend" => {
                if step["label"] == json!("unknown") {
                    continue;
                }
                let id = id_at(&step["which"]);
                let before = prev.0[id.as_str()].as_str().unwrap();
                let ch = jv(step["change"].as_str().unwrap());
                let mut plan_in = vec![("id", Jv::s(&id)), ("before", jv(before)), ("add", ch.get("add").cloned().unwrap_or(Jv::Null)), ("alIds", ch.get("alIds").cloned().unwrap_or(Jv::Null))];
                if let Some(r) = ch.get("reporterAlId") {
                    plan_in.push(("reporterAlId", r.clone()));
                }
                let plan = ask_text(&m, "amendPlan", with("{}", &plan_in));
                assert_eq!(media_of(&plan["media"]), new_media(prev.1, media), "{at}: the added media");
                let apply_in = with("{}", &[
                    ("report", jv(before)),
                    ("added", jv(plan["added"].as_str().unwrap())),
                    ("keep", ch.get("keep").cloned().unwrap_or(Jv::Null)),
                    ("reasons", ch.get("reasons").cloned().unwrap_or(Jv::Null)),
                    ("note", ch.get("note").cloned().unwrap_or(Jv::Null)),
                    ("now", Jv::Num(now)),
                ]);
                let next = ask_text(&m, "amendApply", apply_in);
                for d in next["dropped"].as_array().unwrap() {
                    let key = format!("{id}/{d}");
                    assert!(media.get(&key).is_none(), "{at}: {key} dropped");
                }
                let kept = parse(&reports[id.as_str()]);
                let got = prove(&m, next["next"].as_str().unwrap(), &kept);
                assert_eq!(json!(got), reports[id.as_str()], "{at}: the amended record");
                checked += 1;
            }
            "clock" | "has" | "get" | "media" | "token" | "confirmWith" => {}
            other => panic!("{at}: no op {other}"),
        }
    }
    assert!(checked > 20, "checked {checked}");
}
