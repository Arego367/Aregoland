//! Getting recipes in against the web app's vectors (recipe-import.json,
//! 4460i; writer `scripts/native-shared/vectors/recipe-import.ts`, written
//! before the web ran it on the core): card 14's part `import` reads a page's
//! schema.org recipe, a Wikibooks-Kochbuch page, its markup and address, the
//! search word and the search's hits exactly as `recipe-import.ts` did — and
//! refuses where the web threw. The steps are replayed as the adapter asks:
//! the ids drawn when the core names how many (`id-<n>`, per step), the
//! search's and the load's addresses built as `URLSearchParams` does.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/recipe-import.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn thrown(r: &str) -> Value {
    let name = match r {
        "cooking-type-error" => "TypeError",
        "cooking-range-error" => "RangeError",
        "cooking-uri-error" => "URIError",
        other => panic!("a refusal the adapter does not throw: {other}"),
    };
    json!({ "throws": name })
}

/// The core's answer, or the error the adapter throws.
fn ask(m: &AppModel, q: Value) -> Result<Value, Value> {
    match m.query(Card::Cooking, json!({ "import": q })) {
        Ok(v) => Ok(v),
        Err(CoreError::Refused(r)) => Err(thrown(r)),
        Err(e) => panic!("an error the web never threw: {e}"),
    }
}

/// A recipe question, asked again with as many ids as the core names.
fn recipe(m: &AppModel, mut q: Value) -> Result<String, Value> {
    let mut ids: Vec<String> = Vec::new();
    loop {
        q["ids"] = json!(ids);
        let v = ask(m, q.clone())?;
        match v.get("need").and_then(Value::as_u64) {
            Some(n) => {
                assert!(n as usize > ids.len(), "the core asks for more ids than it has");
                while ids.len() < n as usize {
                    ids.push(format!("id-{}", ids.len() + 1));
                }
            }
            None => return Ok(v["recipe"].as_str().unwrap().to_string()),
        }
    }
}

/// `URLSearchParams`' form encoding of one value.
fn form(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b' ' => out.push('+'),
            b'*' | b'-' | b'.' | b'_' => out.push(b as char),
            _ if b.is_ascii_alphanumeric() => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn text(v: &Value) -> String {
    serde_json::to_string(v).unwrap()
}

fn run(m: &AppModel, s: &Value) -> Result<String, Value> {
    let arg = |k: &str| s.get(k).cloned().unwrap_or(Value::Null);
    match s["op"].as_str().unwrap() {
        "html" => {
            let mut q = json!({ "q": "html" });
            for k in ["html", "url", "hostname"] {
                if let Some(a) = s.get(k) {
                    q[k] = a.clone();
                }
            }
            recipe(m, q)
        }
        "wikitext" => recipe(m, json!({ "q": "wikitext", "title": arg("title"), "wikitext": arg("wikitext") })),
        "plain" => Ok(ask(m, json!({ "q": "plain", "text": arg("text") }))?.as_str().unwrap().to_string()),
        "url" => Ok(ask(m, json!({ "q": "url", "title": arg("title") }))?.as_str().unwrap().to_string()),
        "search" => {
            let word: Value = serde_json::from_str(ask(m, json!({ "q": "searchWord", "query": arg("query") }))?.as_str().unwrap()).unwrap();
            let Some(word) = word.as_str() else { return Ok("{\"url\":\"\",\"hits\":[]}".into()) };
            let url = format!(
                "https://de.wikibooks.org/w/api.php?action=query&list=search&srsearch={}&srnamespace=0&srlimit=20&format=json&formatversion=2&origin=*",
                form(word)
            );
            let hits = ask(m, json!({ "q": "hits", "search": arg("search") }))?;
            Ok(format!("{{\"url\":{},\"hits\":{}}}", text(&json!(url)), hits.as_str().unwrap()))
        }
        "load" => {
            let title: Value = serde_json::from_str(s["title"].as_str().unwrap()).unwrap();
            let body: Value = serde_json::from_str(s["body"].as_str().unwrap()).unwrap();
            let url = format!(
                "https://de.wikibooks.org/w/api.php?action=parse&page={}&prop=wikitext&format=json&formatversion=2&origin=*",
                form(title.as_str().unwrap())
            );
            let Some(wikitext) = body["parse"]["wikitext"].as_str() else { return Err(json!({ "throws": "Error" })) };
            let r = recipe(m, json!({ "q": "wikitext", "title": s["title"], "wikitext": text(&json!(wikitext)) }))?;
            Ok(format!("{{\"url\":{},\"recipe\":{r}}}", text(&json!(url))))
        }
        op => panic!("no op {op}"),
    }
}

#[test]
fn every_step_as_the_web_answered() {
    let v = vectors();
    let m = model();
    let mut n = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        for s in sc["steps"].as_array().unwrap() {
            let got = match run(&m, s) {
                Ok(t) => Value::String(t),
                Err(e) => e,
            };
            assert_eq!(got, s["ret"], "{}: {s}", sc["name"]);
            n += 1;
        }
    }
    assert!(n >= 70, "the steps were replayed ({n})");
}
