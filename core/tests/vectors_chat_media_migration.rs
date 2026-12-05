//! The migration of inline chat media against the web app's vectors
//! (chat-media-migration.json, 4933i part 3; writer
//! `scripts/native-shared/vectors/chat-media-migration.ts`, written from
//! `chat-media.ts` before it ran on the core). Every step replays
//! `migrateInlineChatMedia` through card App's part `chatmediamigration` as the
//! adapter asks it — the marker, each key, one `{f, id}` shape per message,
//! the moved ones laid onto the history read again, the house channels and
//! the notes that keep the marker down — with what the web read,
//! externalized, wrote and marked, in the same order. What `externalizeMedia`
//! gives back is the web's (part 1, `chatmediaform`) and taken as recorded.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const MARKER: &str = "aregoland_chat_media_migrated";
const HOUSE: &str = "aregoland_space_chats";
const NOW_ISO: &str = "2026-10-21T12:00:00.000Z";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/chat-media-migration.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "chatmediamigration": { "q": q, "a": a.to_string() } })).unwrap()
}

/// One message as the adapter sends it: `{f: !!m?.fileData, id}`.
fn shape(m: &Value) -> Value {
    let f = aregoland_core::js::truthy(m.as_object().and_then(|o| o.get("fileData")));
    let id = m.get("id").filter(|v| v.is_string()).cloned().unwrap_or(Value::Null);
    json!({ "f": f, "id": id })
}

fn shapes(v: &Value) -> Value {
    v.as_array().map(|a| Value::Array(a.iter().map(shape).collect())).unwrap_or(Value::Null)
}

/// `Object.entries` as JavaScript orders it: array indexes, then the
/// integer-like keys ascending, then the rest (the vectors write them in
/// sorted order). `None` where it throws (null).
fn entries(v: &Value) -> Option<Vec<(String, Value)>> {
    match v {
        Value::Null => None,
        Value::Array(a) => Some(a.iter().enumerate().map(|(i, x)| (i.to_string(), x.clone())).collect()),
        Value::String(s) => Some(s.chars().enumerate().map(|(i, c)| (i.to_string(), json!(c.to_string()))).collect()),
        Value::Object(o) => {
            let index = |k: &str| k.parse::<u32>().ok().filter(|n| n.to_string() == k);
            let mut ints: Vec<_> = o.iter().filter_map(|(k, v)| index(k).map(|n| (n, k.clone(), v.clone()))).collect();
            ints.sort_by_key(|(n, _, _)| *n);
            let mut out: Vec<_> = ints.into_iter().map(|(_, k, v)| (k, v)).collect();
            out.extend(o.iter().filter(|(k, _)| index(k).is_none()).map(|(k, v)| (k.clone(), v.clone())));
            Some(out)
        }
        _ => Some(Vec::new()),
    }
}

struct Run<'a> {
    m: &'a AppModel,
    w: Value,
    store: Map<String, Value>,
    reads: std::collections::BTreeMap<String, u32>,
    /// The recorded externalize calls, in order.
    ext: std::collections::VecDeque<Value>,
    calls: Vec<Value>,
}

impl Run<'_> {
    fn read(&mut self, key: &str) -> Option<String> {
        self.calls.push(json!(["read", key]));
        if key == MARKER {
            return self.w["marker"].as_str().map(str::to_string);
        }
        let n = self.reads.entry(key.to_string()).or_default();
        *n += 1;
        if *n == 2 {
            if let Some(b) = self.w.get("between").and_then(|b| b.get(key)) {
                self.store.insert(key.to_string(), b.clone());
            }
        }
        self.store.get(key).and_then(Value::as_str).map(str::to_string)
    }

    fn write(&mut self, key: &str, v: &Value) -> bool {
        let ok = !self.w.get("unwritable").and_then(Value::as_array).is_some_and(|u| u.contains(&json!(key)));
        self.calls.push(json!(["write", key, v, ok]));
        if ok {
            self.store.insert(key.to_string(), json!(v.to_string()));
        }
        ok
    }

    /// The web's `externalizeMedia`, as recorded: `Err` where it threw.
    fn externalize(&mut self, msg: &Value, origin: &str) -> Result<Value, ()> {
        let rec = self.ext.pop_front().expect("an externalize call the web did not make");
        assert_eq!(rec[1], *msg, "externalize: another message");
        assert_eq!(rec[2], json!(origin), "externalize: another origin");
        self.calls.push(rec.clone());
        match rec[3].get("ok") {
            Some(r) => Ok(r.clone()),
            None => Err(()),
        }
    }

    /// One `aregoland_msg_*` history; `Err` is a broken one.
    fn history(&mut self, key: &str, notes: &mut Vec<&'static str>) -> Result<(), ()> {
        let text = self.read(key).unwrap_or_else(|| "[]".into());
        let msgs: Value = serde_json::from_str(&text).map_err(|_| ())?;
        let pick = ask(self.m, "pick", json!({ "msgs": shapes(&msgs) }));
        let idx: Vec<usize> = pick.as_array().unwrap().iter().map(|i| i.as_u64().unwrap() as usize).collect();
        if idx.is_empty() {
            return Ok(());
        }
        let mut moved = Vec::new();
        let mut results = Vec::new();
        for i in idx {
            let m = &msgs[i];
            let r = self.externalize(m, "direct")?;
            moved.push(json!({ "id": shape(m)["id"], "kept": aregoland_core::js::truthy(r.get("fileData")) }));
            results.push(r);
        }
        let text = self.read(key).unwrap_or_else(|| "[]".into());
        let fresh: Value = serde_json::from_str(&text).map_err(|_| ())?;
        let lay = ask(self.m, "lay", json!({ "moved": moved, "fresh": shapes(&fresh) }));
        if lay["refused"] == json!(true) {
            notes.push("refused");
        }
        let Some(pairs) = lay["write"].as_array() else { return Ok(()) };
        let mut next = fresh.as_array().unwrap().clone();
        for p in pairs {
            next[p[0].as_u64().unwrap() as usize] = results[p[1].as_u64().unwrap() as usize].clone();
        }
        if !self.write(key, &Value::Array(next)) {
            notes.push("unwritten");
        }
        Ok(())
    }

    /// The house chats under their one key; `Err` is a broken one.
    fn house(&mut self, notes: &mut Vec<&'static str>) -> Result<(), ()> {
        let Some(raw) = self.read(HOUSE).filter(|r| !r.is_empty()) else { return Ok(()) };
        let mut all: Value = serde_json::from_str(&raw).map_err(|_| ())?;
        let list = entries(&all).ok_or(())?;
        let channels: Vec<Value> = list.iter().map(|(k, v)| json!([k, shapes(v)])).collect();
        let plan = ask(self.m, "house", json!({ "channels": channels }));
        for c in plan["move"].as_array().unwrap() {
            let c = c.as_str().unwrap();
            let msgs = list.iter().find(|(k, _)| k == c).unwrap().1.clone();
            let mut next = Vec::new();
            let mut kept = Vec::new();
            for m in msgs.as_array().unwrap() {
                let r = self.externalize(m, "space")?;
                kept.push(aregoland_core::js::truthy(r.get("fileData")));
                next.push(r);
            }
            if ask(self.m, "channel", json!({ "kept": kept })) == json!(true) {
                notes.push("refused");
            }
            match &mut all {
                Value::Object(o) => {
                    o.insert(c.to_string(), Value::Array(next));
                }
                Value::Array(a) => a[c.parse::<usize>().unwrap()] = Value::Array(next),
                _ => unreachable!("only a list or an object has moving channels"),
            }
        }
        if plan["write"] == json!(true) && !self.write(HOUSE, &all) {
            notes.push("unwritten");
        }
        Ok(())
    }

    fn migrate(&mut self) {
        let marker = self.read(MARKER);
        if ask(self.m, "due", json!({ "marker": marker })) != json!(true) {
            return;
        }
        let mut notes: Vec<&'static str> = Vec::new();
        let keys: Vec<String> = self.store.keys().cloned().collect();
        // `localStorageKeys()` in the web's order, as recorded.
        let order = self.w["keysOrder"].as_array().cloned().unwrap_or_else(|| keys.iter().map(|k| json!(k)).collect());
        self.calls.push(json!(["keys", order]));
        for key in order.iter().map(|k| k.as_str().unwrap().to_string()) {
            if ask(self.m, "history", json!({ "key": key })) != json!(true) {
                continue;
            }
            if self.history(&key, &mut notes).is_err() {
                notes.push("broken");
            }
        }
        if self.house(&mut notes).is_err() {
            notes.push("broken");
        }
        if ask(self.m, "end", json!({ "notes": notes })) == json!(true) {
            self.calls.push(json!(["marker", MARKER, NOW_ISO]));
        }
    }
}

#[test]
fn chat_media_migration_matches_the_web() {
    let v = vectors();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() >= 300, "only {} steps", steps.len());
    let m = core();
    let mut marked = 0;
    for step in steps {
        let name = step["name"].as_str().unwrap();
        let mut w: Value = serde_json::from_str(step["world"].as_str().unwrap()).unwrap();
        let recorded: Vec<Value> = serde_json::from_str(step["calls"].as_str().unwrap()).unwrap();
        // The keys in the web's order (the world's map here is sorted).
        if let Some(k) = recorded.iter().find(|c| c[0] == "keys") {
            w["keysOrder"] = k[1].clone();
        }
        let kept = |c: &&Value| matches!(c[0].as_str(), Some("keys" | "read" | "externalize" | "write" | "marker"));
        let mut run = Run {
            m: &m,
            store: w["store"].as_object().cloned().unwrap_or_default(),
            w,
            reads: Default::default(),
            ext: recorded.iter().filter(|c| c[0] == "externalize").cloned().collect(),
            calls: Vec::new(),
        };
        run.migrate();
        let want: Vec<Value> = recorded.iter().filter(kept).cloned().collect();
        assert_eq!(run.calls, want, "{name}");
        assert!(run.ext.is_empty(), "{name}: the web externalized more");
        assert_eq!(step["ret"], Value::Null, "{name}");
        marked += usize::from(want.iter().any(|c| c[0] == "marker"));
    }
    assert!(marked > 0 && marked < steps.len());
}
