//! The files of a kept report (4457af) against the web app's vectors
//! (report-files.json; writer `scripts/native-shared/vectors/report-files.ts`,
//! written before the web ran its rules on the core): the readable lines,
//! `echtheit.txt`, the files' names, `pruefwert.json` / `meldung.json` and the
//! media in the zip, through the reports part's `share` questions, are what
//! the web wrote. The web's half is played here as the writer had it: its
//! stand-in `t` (key and arguments) and the device's date (de, Berlin time,
//! every moment of the vectors in November: UTC+1). The PDF's bytes and the
//! page report's own lines are proven by the adapter run and `page-report.json`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

/// `input` as JSON text — the report exactly as recorded, its members in their order.
fn ask(m: &AppModel, op: &str, input: String) -> Value {
    m.query(Card::App, json!({ "reports": { "q": "share", "op": op, "input": input } })).unwrap_or_else(|e| panic!("{op}: {e}"))
}

/// `toLocaleString("de", { dateStyle: "medium", timeStyle: "medium" })` in Berlin in November.
fn when(ms: f64) -> String {
    let t = ms as i64 + 3_600_000;
    let days = t.div_euclid(86_400_000);
    let rest = t.rem_euclid(86_400_000);
    let iso = aregoland_core::js::iso(days * 86_400_000);
    let (y, mo, d) = (&iso[0..4], &iso[5..7], &iso[8..10]);
    format!("{d}.{mo}.{y}, {:02}:{:02}:{:02}", rest / 3_600_000, rest / 60_000 % 60, rest / 1000 % 60)
}

/// The writer's stand-in `t`: `⟨key⟩`, or `⟨key {args as JSON}⟩`.
fn render(line: &Value) -> String {
    line.as_array().unwrap().iter().map(|p| {
        if let Some(s) = p.get("s") {
            s.as_str().unwrap().to_string()
        } else if let Some(d) = p.get("date") {
            when(d.as_f64().unwrap())
        } else {
            let key = p["t"].as_str().unwrap();
            match p.get("args") {
                Some(Value::Object(a)) => {
                    let mut o = serde_json::Map::new();
                    for (k, v) in a {
                        o.insert(k.clone(), Value::String(render(v)));
                    }
                    format!("⟨{key} {}⟩", Value::Object(o))
                }
                _ => format!("⟨{key}⟩"),
            }
        }
    }).collect()
}

fn text_lines(plan: &Value) -> Vec<String> {
    let mut out: Vec<String> = plan["head"].as_array().unwrap().iter().map(render).collect();
    for m in plan["messages"].as_array().unwrap() {
        out.push(String::new());
        out.push(render(&m["header"]));
        if !m["media"].is_null() {
            out.push(render(&m["media"]));
        }
        out.extend(m["text"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()));
    }
    out.push(String::new());
    out.push(render(&plan["proofTitle"]));
    out.extend(plan["proof"].as_array().unwrap().iter().map(render));
    out
}

#[test]
fn the_report_files_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/report-files.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = rig();
    let mut checked = 0;
    for (n, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let at = format!("report-files step {n} {}", step["label"]);
        assert!(step["linesError"].is_null() && step["filesError"].is_null(), "{at}");
        let raw = step["report"].as_str().unwrap();
        let rep: Value = serde_json::from_str(raw).unwrap();
        let want_lines: Vec<String> = serde_json::from_str(step["lines"].as_str().unwrap()).unwrap();
        let plan = ask(&m, "lines", format!(r#"{{"report":{raw}}}"#));
        assert_eq!(text_lines(&plan), want_lines, "{at}: lines");

        let files: Value = serde_json::from_str(step["files"].as_str().unwrap()).unwrap();
        let entries = files["entries"].as_array().unwrap();
        let entry = |name: &str| entries.iter().find(|e| e["name"] == json!(name)).unwrap_or_else(|| panic!("{at}: no {name}"));
        let is_page = rep.get("page").is_some_and(|p| !p.is_null());
        // The inputs other parts compute (the canonical form, the page's fingerprint), as the files carry them.
        let json_name = if is_page { "meldung.json" } else { "pruefwert.json" };
        let carried: Value = serde_json::from_str(entry(json_name)["text"].as_str().unwrap()).unwrap();
        let input = if is_page { format!(r#"{{"report":{raw},"fingerprint":{}}}"#, carried["fingerprint"]) } else { format!(r#"{{"report":{raw},"canonical":{}}}"#, carried["canonical"]) };
        let plan = ask(&m, "files", input);
        assert_eq!(plan["names"]["pdf"], files["pdf"]["name"], "{at}: pdf name");
        assert_eq!(plan["names"]["zip"], files["zip"]["name"], "{at}: zip name");
        assert_eq!(entries[0]["name"], files["pdf"]["name"], "{at}: the PDF first in the zip");
        assert_eq!(plan["json"]["name"], json!(json_name), "{at}");
        assert_eq!(plan["json"]["text"], entry(json_name)["text"], "{at}: {json_name}");
        if !is_page {
            assert_eq!(plan["proofText"], entry("echtheit.txt")["text"], "{at}: echtheit.txt");
            let mut txt = want_lines.join("\n");
            txt.push('\n');
            assert_eq!(entry("meldung.txt")["text"], json!(txt), "{at}: meldung.txt");
            let media: Vec<Value> = plan["media"].as_array().unwrap().iter().map(|x| x["name"].clone()).collect();
            let zipped: Vec<Value> = entries.iter().filter(|e| e["name"].as_str().unwrap().starts_with("medien/")).map(|e| e["name"].clone()).collect();
            assert_eq!(media, zipped, "{at}: the media and their names");
        }
        checked += 1;
    }
    assert_eq!(checked, v["steps"].as_array().unwrap().len());
}
