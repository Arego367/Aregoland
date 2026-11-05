//! A house's task templates and the room-task aggregator against the web
//! app's vectors (house-room-templates.json, 4013f; writer
//! `scripts/native-shared/vectors/house-room-templates.ts`, written before the
//! web ran them on the core). The scenarios replay through the JSON face the
//! way the adapters (`room-task-templates.ts`, `room-tasks-aggregator.ts`)
//! call it: the ids the web drew, a patch as its entries, the child flag and
//! the linked children handed in (a bundle names its child by place, the
//! adapter puts the child back), the web's answers from `asked`, a collation
//! from the file's ranks, and the change event after every save — the same
//! answer, the same events and the same stored texts.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const CHANGED: &str = "aregoland:room-task-templates-changed";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-room-templates.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn call(m: &mut AppModel, op: &str, args: &Map<String, Value>, clock: i64, write: bool, asked: &[Value], collation: &Map<String, Value>) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..50 {
        let mut q = args.clone();
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!(clock.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else { return Ok(v) };
        for n in need.as_array().unwrap() {
            let answer = if n["fn"] == "collate" {
                // Every text the core asks to collate carries its ICU rank in the file.
                let texts: Vec<String> = serde_json::from_str(n["args"][0].as_str().unwrap()).unwrap();
                Value::Array(texts.iter().map(|t| collation.get(t).cloned().unwrap_or_else(|| panic!("{op}: no rank for {t:?}"))).collect())
            } else {
                asked
                    .iter()
                    .find(|a| a["fn"] == n["fn"] && a["args"] == n["args"])
                    .unwrap_or_else(|| panic!("{op}: the core asks {}{}, the web never did", n["fn"], n["args"]))["answer"]
                    .clone()
            };
            answers.insert(n["key"].as_str().unwrap().into(), answer);
        }
    }
    panic!("{op}: still asking");
}

/// The patch the adapter sends: `withUndef(step, patch)` as its entries.
fn patch_wire(st: &Value) -> String {
    let patch = Jv::parse(st["patch"].as_str().unwrap_or("{}")).unwrap();
    let mut entries: Vec<(String, Option<Jv>)> = Vec::new();
    let mut put = |k: &str, v: Option<Jv>| match entries.iter_mut().find(|(n, _)| n == k) {
        Some(slot) => slot.1 = v,
        None => entries.push((k.to_string(), v)),
    };
    for k in st["undefFront"].as_array().into_iter().flatten() {
        put(k.as_str().unwrap(), None);
    }
    if let Jv::Obj(o) = &patch {
        for (k, v) in o.iter() {
            put(k, Some(v.clone()));
        }
    }
    for k in st["undefBack"].as_array().into_iter().flatten() {
        put(k.as_str().unwrap(), None);
    }
    let list: Vec<Value> = entries.iter().map(|(k, v)| json!([k, v.as_ref().map(Jv::text)])).collect();
    json!({ "entries": list }).to_string()
}

/// The adapter puts each bundle's child back (by its place), keeping the member order.
fn with_children(text: &str, children: &Value) -> String {
    let Some(Jv::Arr(bundles)) = Jv::parse(text) else { return text.to_string() };
    let kids = Jv::parse(&children.to_string()).unwrap();
    let out: Vec<Jv> = bundles
        .into_iter()
        .map(|b| {
            let mut o = Jv::obj();
            let i = match b.get("child") {
                Some(Jv::Num(n)) => *n as usize,
                _ => panic!("no child place"),
            };
            if let Jv::Arr(k) = &kids {
                o.set("child", k[i].clone());
            }
            o.set("items", b.get("items").cloned().unwrap());
            Jv::Obj(o)
        })
        .collect();
    Jv::Arr(out).text()
}

#[test]
fn house_room_templates_vectors() {
    let doc = doc();
    let collation = doc["collation"].as_object().unwrap().clone();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, step) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let now = step["now"].as_i64().unwrap();
            r.now.store(now, Ordering::SeqCst);
            if r.common(step) {
                r.check_after("house-room-templates", &name, i, step);
                continue;
            }
            let st = if step["op"] == "nth" { &step["resolved"] } else { step };
            let op = st["op"].as_str().unwrap();
            if op == "aFlat" || op == "load" {
                // Built on the web from the bundles / part 6b's reader.
                if op == "aFlat" {
                    continue;
                }
            }
            steps += 1;
            let (fun, write, names): (&str, bool, &[&str]) = match op {
                "tLoad" => ("loadTemplatesForSpace", false, &["spaceId"]),
                "tGet" => ("getTemplate", false, &["spaceId", "templateId"]),
                "tSave" => ("saveTemplates", true, &["spaceId", "templates"]),
                "tCreate" => ("createTemplate", true, &["spaceId", "input"]),
                "tUpdate" => ("updateTemplate", true, &["spaceId", "templateId"]),
                "tDelete" => ("deleteTemplate", true, &["spaceId", "templateId"]),
                "tReplace" => ("replaceTemplates", true, &["spaceId", "templates"]),
                "tApply" => ("instantiateTemplate", true, &["spaceId", "templateId", "options"]),
                "load" => ("loadRoomTasks", false, &["spaceId"]),
                "aMine" => ("loadMyAssignedRoomTasks", false, &["myId"]),
                "aKids" => ("loadChildrenAssignedRoomTasks", false, &["myId"]),
                other => panic!("house-room-templates: no op {other}"),
            };
            let mut args = Map::new();
            for k in names {
                if let Some(t) = st[*k].as_str() {
                    args.insert((*k).into(), json!(t));
                }
            }
            match op {
                "tCreate" => {
                    args.insert("id".into(), json!(json!(step["ids"][0].as_str().unwrap()).to_string()));
                }
                "tUpdate" => {
                    args.insert("patch".into(), json!(patch_wire(st)));
                }
                "tApply" => {
                    args.insert("child".into(), json!(step["in"]["child"].to_string()));
                }
                "aKids" => {
                    args.insert("children".into(), json!(step["in"]["children"].to_string()));
                }
                _ => {}
            }
            let asked = step["asked"].as_array().cloned().unwrap_or_default();
            let out = thrown(call(&mut r.m, fun, &args, now, write, &asked, &collation));
            let mut events: Vec<String> = Vec::new();
            // The adapter fires after every save (an update that found nothing saves nothing).
            let saved = matches!(op, "tSave" | "tCreate" | "tDelete" | "tReplace") || (op == "tUpdate" && matches!(&out, Ok(Value::String(_))));
            if saved && out.is_ok() {
                let space: String = serde_json::from_str(st["spaceId"].as_str().unwrap()).unwrap();
                events.push(format!("{CHANGED} {}", json!({ "spaceId": space })));
            }
            let got = match (&out, op) {
                (Ok(Value::String(t)), "aKids") => Value::String(with_children(t, &step["in"]["children"])),
                _ => ret_text(out),
            };
            assert_eq!(got, step["ret"], "house-room-templates {name} step {i} ({op}): answer");
            let want: Vec<String> = step["events"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(events, want, "house-room-templates {name} step {i} ({op}): events");
            r.check_after("house-room-templates", &name, i, step);
        }
    }
    assert!(steps >= 80, "house-room-templates: {steps} steps");
}
