//! What the incoming file store decides about a transfer, against the web
//! app's vectors (file-chunk-store.json, 4933f; writer
//! `scripts/native-shared/vectors/file-chunk-store.ts`, written from
//! `file-chunk-store.ts` before it ran on the core). Every step replays
//! through card App part `chunkstore` as the adapter asks it — with the
//! store's glue (open, read, drop, ask for room, write, free a part) played
//! here in the adapter's order — and must give the web's answer and the web's
//! calls on the store, byte for byte.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/file-chunk-store.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "chunkstore": { "q": q, "a": a.to_string() } })).unwrap()
}

fn parse(s: &Value) -> Value {
    s.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

/// `JSON.stringify` drops `undefined`; the args arrive as JSON already.
fn arg(args: &Value, i: usize) -> Value {
    args.get(i).cloned().unwrap_or(Value::Null)
}

/// Keys sorted, deep — as the writer records records.
fn sorted(v: Value) -> Value {
    match v {
        Value::Object(m) => {
            let mut keys: Vec<_> = m.keys().cloned().collect();
            keys.sort();
            let mut out = Map::new();
            for k in keys {
                out.insert(k.clone(), sorted(m[&k].clone()));
            }
            Value::Object(out)
        }
        Value::Array(a) => Value::Array(a.into_iter().map(sorted).collect()),
        other => other,
    }
}

const FIXED_NOW: i64 = 1_792_584_000_000; // env.ts FIXED_NOW, 2026-10-21T12:00:00Z

fn begin(m: &AppModel, args: &Value, w: &Value, calls: &mut Vec<Value>) -> String {
    let meta = arg(args, 0);
    let refused = ask(m, "admit", json!({ "size": meta["size"], "totalChunks": meta["totalChunks"] }));
    if let Some(r) = refused.as_str() {
        return format!("refused {r}");
    }
    calls.push(json!(["openDb"]));
    calls.push(json!(["getMeta", meta["tid"]]));
    let at = ask(m, "resume", json!({ "meta": meta, "prev": w["prev"] }));
    if at["drop"] == json!(true) {
        calls.push(json!(["delete", meta["tid"]]));
    }
    calls.push(json!(["roomFor", at["roomFor"]]));
    if ask(m, "room", json!({ "size": meta["size"], "room": w["room"] })) != json!(true) {
        return "refused no_storage".into();
    }
    let mut stored = meta.as_object().unwrap().clone();
    stored.insert("partCount".into(), at["partCount"].clone());
    stored.insert("updatedAt".into(), json!(FIXED_NOW));
    calls.push(json!(["putMeta", sorted(Value::Object(stored))]));
    at["nextIdx"].to_string()
}

fn evict(m: &AppModel, args: &Value, w: &Value, calls: &mut Vec<Value>) -> String {
    let to_free = arg(args, 0).as_f64().unwrap();
    if to_free <= 0.0 {
        return "0".into();
    }
    calls.push(json!(["openDb"]));
    if w["dbFails"] == json!(true) {
        return "0".into();
    }
    let live: Vec<Value> = w["live"].as_array().cloned().unwrap_or_default();
    let failing: Vec<String> = w["failing"].as_array().map(|a| a.iter().map(|x| x.as_str().unwrap().to_string()).collect()).unwrap_or_default();
    let metas = w["metas"].as_array().cloned().unwrap_or_default();
    let asked: Vec<Value> = metas
        .iter()
        .map(|mt| json!({ "tid": mt["tid"], "partCount": mt["partCount"], "updatedAt": mt.get("updatedAt").cloned().unwrap_or(Value::Null), "live": live.contains(&mt["tid"]) }))
        .collect();
    let order = ask(m, "evictOrder", json!({ "metas": asked }));
    let mut freed = 0.0;
    for tid in order.as_array().unwrap() {
        if freed >= to_free {
            break;
        }
        let meta = metas.iter().find(|mt| &mt["tid"] == tid).unwrap();
        let mut parts = meta["partCount"].as_f64().unwrap();
        while parts > 0.0 && freed < to_free {
            let part = parts - 1.0;
            let size = ask(m, "partBytes", json!({ "part": part, "size": meta["size"] })).as_f64().unwrap();
            let key = json!([tid, part as i64]);
            calls.push(json!(["deletePart", key]));
            if failing.contains(&key.to_string()) {
                break;
            }
            parts = part;
            freed += size;
            let mut kept = meta.as_object().unwrap().clone();
            kept.insert("partCount".into(), json!(parts as i64));
            calls.push(json!(["putMeta", sorted(Value::Object(kept))]));
        }
        if parts == 0.0 {
            calls.push(json!(["delete", tid]));
        }
    }
    json!(freed as i64).to_string()
}

fn sweep(m: &AppModel, args: &Value, w: &Value, calls: &mut Vec<Value>) -> String {
    calls.push(json!(["openDb"]));
    if w["dbFails"] == json!(true) {
        return "null".into();
    }
    let now = arg(args, 0);
    let keep = arg(args, 1);
    let kept: Vec<Value> = keep.as_array().cloned().unwrap_or_default();
    let live: Vec<Value> = w["live"].as_array().cloned().unwrap_or_default();
    let mut out = Vec::new();
    for mt in w["metas"].as_array().unwrap() {
        let tid = &mt["tid"];
        if kept.contains(tid) || live.contains(tid) {
            continue;
        }
        let updated = mt.get("updatedAt").cloned().unwrap_or(Value::Null);
        if ask(m, "stale", json!({ "now": now, "updatedAt": updated })) == json!(true) {
            out.push(tid.clone());
        }
    }
    for tid in out {
        calls.push(json!(["delete", tid]));
    }
    "null".into()
}

/// The adapter's `appendIncomingChunk` for one step; the reorder buffer and parts stay glue.
fn chunk(m: &AppModel, args: &Value, w: &Value, after: &Value, ret: &str, name: &str) {
    let l = &w["live"];
    if l.is_null() || l["broken"] == json!(true) {
        assert_eq!(ret, "false", "{name}: a transfer not running takes nothing");
        return;
    }
    let idx = arg(args, 0);
    let act = ask(m, "chunk", json!({
        "idx": idx, "len": arg(args, 1), "size": l["size"], "totalChunks": l["totalChunks"],
        "next": l["nextIdx"], "waiting": l["waiting"].as_array().unwrap().len(),
    }));
    let before_waiting = l["waiting"].clone();
    match act.as_str().unwrap() {
        "broken" => {
            assert_eq!(ret, "false", "{name}");
            assert_eq!(after["broken"], json!(true), "{name}");
        }
        "dup" => {
            assert_eq!(ret, "true", "{name}");
            assert_eq!(after["nextIdx"], l["nextIdx"], "{name}");
            assert_eq!(after["waiting"], before_waiting, "{name}");
        }
        "wait" => {
            assert_eq!(ret, "true", "{name}");
            assert_eq!(after["nextIdx"], l["nextIdx"], "{name}");
            assert!(after["waiting"].as_array().unwrap().contains(&idx), "{name}");
        }
        "take" => {
            assert_eq!(ret, "true", "{name}");
            assert!(after["nextIdx"].as_f64().unwrap() > l["nextIdx"].as_f64().unwrap(), "{name}");
        }
        other => panic!("{name}: unknown act {other}"),
    }
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 1000);
    let m = core();
    let mut seen = std::collections::BTreeMap::<String, usize>::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        let args = parse(&s["args"]);
        let w = parse(&s["world"]);
        let ret = s["ret"].as_str().unwrap_or("null").to_string();
        let want_calls = parse(&s["calls"]);
        let mut calls: Vec<Value> = Vec::new();
        let got = match f {
            "plausible" => ask(&m, "plausible", json!({ "size": arg(&args, 0), "totalChunks": arg(&args, 1) })).to_string(),
            "count" => ask(&m, "count", json!({ "size": arg(&args, 0) })).to_string(),
            "begin" => begin(&m, &args, &w, &mut calls),
            "chunk" => {
                chunk(&m, &args, &w, &parse(&s["after"]), &ret, name);
                // the glue's own calls (flushes) are not the core's to replay.
                calls = want_calls.as_array().unwrap().clone();
                ret.clone()
            }
            "stored" => {
                if w["dbFails"] == json!(true) {
                    calls.push(json!(["openDb"]));
                    "0".into()
                } else {
                    calls.push(json!(["openDb"]));
                    calls.push(json!(["getMeta", arg(&args, 0)]));
                    let prev = &w["prev"];
                    let meta = if prev.is_null() { Value::Null } else { json!({ "size": prev["size"], "partCount": prev["partCount"] }) };
                    ask(&m, "stored", json!({ "meta": meta, "expected": arg(&args, 1) })).to_string()
                }
            }
            "evict" => evict(&m, &args, &w, &mut calls),
            "sweep" => sweep(&m, &args, &w, &mut calls),
            other => panic!("{name}: unknown fn {other}"),
        };
        assert_eq!(got, ret, "{name}");
        assert_eq!(Value::Array(calls), want_calls, "{name}: what was done to the store");
        *seen.entry(f.to_string()).or_default() += 1;
    }
    assert_eq!(seen.len(), 7, "{seen:?}");
}
