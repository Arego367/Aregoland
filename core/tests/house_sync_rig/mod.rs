//! The rig of the house sync vectors (4007a): one model on an empty store
//! with a settable clock, and the web's answers to what the core asks while
//! a sync rule runs (`core/src/cards/house/sync/ask.rs`).

#![allow(dead_code)]

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::js::parse_iso;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

pub struct Rig {
    pub m: AppModel,
    pub now: Arc<AtomicI64>,
}

pub fn rig() -> Rig {
    let now = Arc::new(AtomicI64::new(0));
    let clock_now = now.clone();
    let cx = Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || clock_now.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), now }
}

pub fn vectors(name: &str) -> Value {
    let p = format!("{}/../native/shared/generated/vectors/{name}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// What V8's `Date.parse` gives for stamps not in the `toISOString` form:
/// the step's own `dates` (text → ms, `null` = NaN) first, then the forms
/// below (measured with node), then the ISO forms.
pub fn v8_date_parse(st: &Value, s: &str) -> Option<f64> {
    if let Some(v) = st.get("dates").and_then(|d| d.get(s)) {
        return v.as_f64();
    }
    match s {
        "Wed, 21 Oct 2026 11:30:00 GMT" => return Some(1_792_582_200_000.0),
        "2026-10-21" => return Some(1_792_540_800_000.0),
        "" | "z" | "kaputt" | "undefined" | "null" | "true" | "false" | "[object Object]" => return None,
        _ => {}
    }
    match parse_iso(s) {
        Some(ms) => Some(ms as f64),
        None => panic!("the rig knows no V8 answer for Date.parse({s:?}) — add it to the step's `dates`"),
    }
}

/// `normalizeAlId` beyond ASCII for the texts the vectors carry: trimmed,
/// Latin letters (U+00C0–U+024F without × and ÷), ASCII letters, digits,
/// hyphen-joined groups, at most 37 units. The step's `alIds` (text → answer)
/// first.
pub fn al_id(st: &Value, raw: &str) -> Value {
    if let Some(v) = st.get("alIds").and_then(|d| d.get(raw)) {
        return v.clone();
    }
    let t = raw.trim();
    let latin = |c: char| c.is_ascii_alphanumeric() || (('\u{c0}'..='\u{24f}').contains(&c) && c != '\u{d7}' && c != '\u{f7}');
    let units = t.encode_utf16().count();
    let ok = (1..=37).contains(&units) && t.chars().all(|c| latin(c) || c == '-') && t.split('-').all(|g| !g.is_empty());
    if ok { Value::String(t.to_string()) } else { Value::Null }
}

/// The web's answer to one need of the core.
pub fn answer(st: &Value, need: &Value) -> Value {
    let args: Vec<Option<Value>> = need["args"].as_array().unwrap().iter().map(|a| a.as_str().map(|t| serde_json::from_str(t).unwrap())).collect();
    let text = |i: usize| args[i].as_ref().and_then(Value::as_str).unwrap_or_else(|| panic!("no text argument: {need}")).to_string();
    match need["fn"].as_str().unwrap() {
        "dateParse" => v8_date_parse(st, &text(0)).map_or(Value::Null, |ms| json!(ms)),
        "alId" => al_id(st, &text(0)),
        "guardians" => {
            // The step's `guardians` (JSON text: child id → device ids).
            let map: Value = st.get("guardians").and_then(Value::as_str).map(|t| serde_json::from_str(t).unwrap()).unwrap_or(json!({}));
            map.get(text(0)).cloned().unwrap_or(json!([]))
        }
        "collate" => {
            // The vectors keep their sorted texts in printable ASCII; a rank
            // by code point stands in for anything else.
            // The list itself (`Ask::collation` sends it as JSON text, which
            // the web parses into the array), or older callers' text of it.
            let list: Vec<String> = match &args[0] {
                Some(Value::Array(_)) => serde_json::from_value(args[0].clone().unwrap()).unwrap(),
                _ => serde_json::from_str(&text(0)).unwrap(),
            };
            let mut sorted = list.clone();
            sorted.sort();
            sorted.dedup();
            json!(list.iter().map(|t| sorted.iter().position(|x| x == t).unwrap()).collect::<Vec<_>>())
        }
        other => match st.get("web").and_then(|w| w.get(other)) {
            // A rule a part answers from the step (`web`: fn → JSON text answer).
            Some(Value::String(t)) => serde_json::from_str(t).unwrap(),
            _ => panic!("no rule {other} in the rig"),
        },
    }
}

/// One sync question, asked again until every answer is there.
pub fn ask(r: &Rig, st: &Value, op: &str, args: Map<String, Value>) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..16 {
        let mut q = args.clone();
        q.insert("q".into(), json!(op));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let done = r.m.query(Card::House, json!({ "sync": q }))?;
        match done.get("need") {
            Some(need) if done.is_object() => {
                for n in need.as_array().unwrap() {
                    let k = n["key"].as_str().unwrap().to_string();
                    assert!(!answers.contains_key(&k), "asked twice: {k}");
                    answers.insert(k, answer(st, n));
                }
            }
            _ => return Ok(done),
        }
    }
    panic!("{op}: still asking after 16 rounds")
}

/// The adapter's error for a refusal: the TypeError JavaScript threw.
pub fn thrown(r: Result<Value, CoreError>) -> Value {
    match r {
        Ok(Value::Null) => Value::Null,
        Ok(Value::String(t)) => Value::String(t),
        Ok(v) => Value::String(v.to_string()),
        Err(CoreError::Refused("people-type-error")) => json!({ "throws": "TypeError" }),
        // A format error crosses as a plain `Error` (the adapter's fault).
        Err(CoreError::Format(_)) => json!({ "throws": "Error" }),
        Err(e) => panic!("{e}"),
    }
}

/// The step's members named in `keep` (JSON text each), as the adapter hands them.
pub fn args_of(st: &Value, keep: &[(&str, &str)]) -> Map<String, Value> {
    let mut out = Map::new();
    for (from, to) in keep {
        if let Some(v) = st.get(*from) {
            out.insert((*to).to_string(), v.clone());
        }
    }
    out
}
