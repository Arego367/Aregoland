//! Link safety against the web app's vectors (link-safety.json, 3642t second
//! part; writer `scripts/native-shared/vectors/link-safety.ts`, written
//! before the web ran it on the core): card 7's `links` part answers every
//! step as `link-safety.ts` / `link-safety-lists.ts` did — the switch, the
//! line and host rules, the hash field byte for byte, the overview with
//! JavaScript's sums, and the download/load/delete flow, replayed here the
//! way the adapter drives the core (its download, IndexedDB and URL parser
//! are the platform's: this test plays them from the vectors).

use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::cards::world::links::{table_of, table_text};
use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/link-safety.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The browser's store with the web's shelf (see vectors_world.rs).
#[derive(Default)]
struct Browser {
    inner: MemoryStore,
    full: AtomicBool,
    shelf: Mutex<HashMap<String, Vec<u8>>>,
}

impl Store for Browser {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some(v) = self.shelf.lock().unwrap().get(key.name()) {
            return Ok(Some(v.clone()));
        }
        self.inner.get(key)
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            self.shelf.lock().unwrap().insert(key.name().to_string(), value.to_vec());
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.shelf.lock().unwrap().remove(key.name());
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.lock().unwrap().remove(key.name());
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

const SOURCES: [(&str, &str); 2] = [("phishing-database", "Phishing.Database"), ("urlhaus", "URLhaus (abuse.ch)")];

struct Rig {
    m: AppModel,
    store: Arc<Browser>,
    clock: Arc<AtomicI64>,
    events: Vec<String>,
    /// The platform's IndexedDB: source → (field, hosts).
    idb: BTreeMap<String, (Vec<u32>, u64)>,
    /// The adapter's load-once glue (`indexLoaded`, and the promise that
    /// stays behind when the loading finished without waiting).
    index_loaded: bool,
    stuck: Option<bool>,
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let clock = Arc::new(AtomicI64::new(0));
    let c = clock.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || c.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, clock, events: Vec::new(), idb: BTreeMap::new(), index_loaded: false, stuck: None }
}

impl Rig {
    fn act(&mut self, a: Value) -> Value {
        let done = self.m.act(Card::World, json!({ "links": a.clone() })).unwrap_or_else(|e| panic!("{a}: {e}"));
        self.events.extend(done["events"].as_array().unwrap().iter().map(|e| e.as_str().unwrap().to_string()));
        done["ret"].clone()
    }
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::World, json!({ "links": q.clone() })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn committed(&self, name: &str) -> Value {
        let key = LocalKey::known(name).unwrap();
        self.store.inner.get(&key).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
    fn raw(&self, name: &str, value: Option<&str>) {
        let key = LocalKey::known(name).unwrap();
        match value {
            Some(t) => self.store.inner.put(&key, t.as_bytes()).unwrap(),
            None => self.store.inner.remove(&key).unwrap(),
        }
    }
    /// `getLinkSafetyStatus()` as the adapter builds it, then `JSON.stringify`.
    fn status_text(&self) -> String {
        let s = self.ask(json!({ "q": "status" }));
        let num = |v: &Value| match v.get("$num").and_then(Value::as_str) {
            Some(_) => Jv::Null, // JSON.stringify(NaN / Infinity) is null
            None => Jv::from_value(v),
        };
        let mut o = Jv::obj();
        o.set("loaded", Jv::from_value(&s["loaded"]));
        o.set("fetchedAt", Jv::from_value(&s["fetchedAt"]));
        o.set("entryCount", num(&s["entryCount"]));
        o.set("transferBytes", num(&s["transferBytes"]));
        o.set("storedBytes", num(&s["storedBytes"]));
        o.set("sources", Jv::parse(s["sources"].as_str().unwrap()).unwrap());
        Jv::Obj(o).text()
    }
    fn summary(&self) -> Vec<Jv> {
        match Jv::parse(self.ask(json!({ "q": "summary" })).as_str().unwrap()).unwrap() {
            Jv::Arr(a) => a,
            _ => panic!("summary is no list"),
        }
    }
    fn ready(&self) -> bool {
        self.ask(json!({ "q": "ready" })).as_bool().unwrap()
    }

    /// `ensureLinkSafetyIndexLoaded`, the adapter's glue around the core.
    fn ensure(&mut self) -> bool {
        if self.index_loaded {
            return self.ready();
        }
        if let Some(v) = self.stuck {
            return v;
        }
        let summary = self.summary();
        let indexed: Vec<String> = serde_json::from_value(self.ask(json!({ "q": "indexed" }))).unwrap();
        let mut waited = false;
        for e in &summary {
            let id = match e.get("id") {
                Some(Jv::Str(s)) => String::from_utf16(s).unwrap(),
                _ => unreachable!(),
            };
            if indexed.contains(&id) {
                continue;
            }
            waited = true;
            if let Some((t, _)) = self.idb.get(&id).cloned() {
                if !t.is_empty() {
                    self.act(json!({ "op": "load", "source": id, "table": table_text(&t) }));
                }
            }
        }
        self.act(json!({ "op": "trim", "sources": Jv::Arr(summary).text() }));
        self.index_loaded = true;
        let ready = self.ready();
        if ready {
            self.events.push("aregoland-link-safety-lists-changed".into());
        }
        if !waited {
            self.stuck = Some(ready);
        }
        ready
    }

    fn delete(&mut self) {
        self.act(json!({ "op": "clear" }));
        self.index_loaded = false;
        self.idb.clear();
        self.act(json!({ "op": "writeSummary", "sources": "[]" }));
    }

    /// `downloadLinkSafetyLists` with the vectors' answers playing `fetch`.
    fn download(&mut self, answers: &Value, now: i64) -> String {
        const MAX: f64 = 64.0 * 1024.0 * 1024.0;
        let previous = self.summary();
        let mut next: Vec<Jv> = Vec::new();
        let mut failed: Vec<&str> = Vec::new();
        for (id, name) in SOURCES {
            let a = &answers[id];
            let status = a.get("status").and_then(Value::as_i64).unwrap_or(200);
            let chunks: Vec<String> = a.get("chunks").map(|c| serde_json::from_value(c.clone()).unwrap()).unwrap_or_default();
            let text: String = chunks.concat();
            // Number(headers.get("content-length") ?? "")
            let declared = match a.get("length").and_then(Value::as_str) {
                None => 0.0,
                Some(s) => {
                    let t = s.trim();
                    if t.is_empty() {
                        0.0
                    } else {
                        t.parse::<f64>().unwrap_or(f64::NAN)
                    }
                }
            };
            let outcome: Option<(Vec<u32>, u64, f64)> = (|| {
                if a.is_null() || status == 0 || !(200..300).contains(&status) {
                    return None;
                }
                let decoded;
                if a.get("noBody").and_then(Value::as_bool) == Some(true) {
                    if declared.is_finite() && declared > MAX {
                        return None;
                    }
                    decoded = text.encode_utf16().count() as f64;
                } else {
                    if a.get("big").and_then(Value::as_bool) == Some(true) {
                        return None;
                    }
                    decoded = text.len() as f64;
                }
                let b = self.act(json!({ "op": "build" }));
                let lines: Vec<&str> = text.split('\n').collect();
                self.act(json!({ "op": "lines", "build": b, "lines": lines }));
                let f = self.act(json!({ "op": "finish", "build": b }));
                let count = f["count"].as_u64().unwrap();
                if count == 0 {
                    self.act(json!({ "op": "drop", "build": b }));
                    return None;
                }
                let table = table_of(f["table"].as_str().unwrap()).unwrap();
                self.act(json!({ "op": "keep", "build": b, "source": id }));
                let transfer = if declared.is_finite() && declared > 0.0 { declared } else { decoded };
                Some((table, count, transfer))
            })();
            match outcome {
                Some((table, count, transfer)) => {
                    let mut r = Jv::obj();
                    r.set("id", Jv::s(id));
                    r.set("entryCount", Jv::Num(count as f64));
                    r.set("transferBytes", Jv::Num(transfer));
                    r.set("storedBytes", Jv::Num((table.len() * 4) as f64));
                    r.set("fetchedAt", Jv::Num(now as f64));
                    self.idb.insert(id.to_string(), (table, count));
                    next.push(Jv::Obj(r));
                }
                None => {
                    failed.push(name);
                    if let Some(old) = previous.iter().find(|p| p.get("id").is_some_and(|x| x.is_str(id))) {
                        next.push(old.clone());
                    }
                }
            }
        }
        self.act(json!({ "op": "writeSummary", "sources": Jv::Arr(next).text() }));
        format!("{{\"status\":{},\"failed\":{}}}", self.status_text(), serde_json::to_string(&failed).unwrap())
    }
}

fn sha(t: &[u32]) -> String {
    let mut h = Sha256::new();
    for v in t {
        h.update(v.to_le_bytes());
    }
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

#[test]
fn the_switch_as_the_web_kept_it() {
    let v = vectors();
    let mut r = rig();
    for (k, st) in v["switch"].as_array().unwrap().iter().enumerate() {
        let op = st["op"].as_str().unwrap();
        let arg: Value = st["arg"].as_str().map(|a| serde_json::from_str(a).unwrap()).unwrap_or(Value::Null);
        r.events.clear();
        let got = match op {
            "enabled" => r.ask(json!({ "q": "enabled" })),
            "raw" => {
                r.raw("aregoland_link_safety", arg.as_str());
                Value::Null
            }
            "write" => r.act(json!({ "op": "setEnabled", "on": arg })),
            "apply" => r.act(json!({ "op": "apply", "value": arg })),
            "full" => {
                let on = arg.as_bool().unwrap();
                r.store.full.store(on, Ordering::SeqCst);
                if !on {
                    r.store.shelf.lock().unwrap().clear();
                }
                Value::Null
            }
            other => panic!("no op {other}"),
        };
        let at = format!("switch step {k} ({op} {arg})");
        assert_eq!(got, st["ret"], "{at}: answer");
        assert_eq!(json!(r.events), st["events"], "{at}: events");
        assert_eq!(r.committed("aregoland_link_safety"), st["stored"], "{at}: stored");
        assert_eq!(r.ask(json!({ "q": "enabled" })), st["enabled"], "{at}: enabled");
    }
}

#[test]
fn hosts_lines_and_addresses() {
    let v = vectors();
    let r = rig();
    for h in v["hosts"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "normalize", "host": h["in"] })), h["out"], "normalizeHost({})", h["in"]);
    }
    for l in v["lines"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "parseLine", "line": l["in"] })), l["out"], "parseHostLine({})", l["in"]);
    }
    // hostOfUrl: the platform's URL parser gives the hostname, the core the rest.
    for u in v["urls"].as_array().unwrap() {
        let got = match u["hostname"].as_str() {
            None => Value::Null,
            Some(h) => match r.ask(json!({ "q": "normalize", "host": h })) {
                Value::String(s) if s.is_empty() => Value::Null,
                other => other,
            },
        };
        assert_eq!(got, u["host"], "hostOfUrl({})", u["url"]);
    }
}

#[test]
fn the_hash_field_byte_for_byte() {
    let v = vectors();
    let mut r = rig();
    for t in v["tables"].as_array().unwrap() {
        let name = t["name"].as_str().unwrap();
        let b = r.act(json!({ "op": "build" }));
        let lines: Vec<String> = match t["lines"].as_array() {
            Some(l) => l.iter().map(|x| x.as_str().unwrap().to_string()).collect(),
            // The big set, as the writer makes it.
            None => (0..3000).map(|i| if i % 11 == 0 { format!("www.host-{i}.example") } else { format!("host-{i}.gefahr-{}.example", i % 97) }).collect(),
        };
        let took: Vec<Value> = lines.iter().map(|l| json!(r.act(json!({ "op": "lines", "build": b, "lines": [l] })) == json!(1))).collect();
        match t["took"].as_array() {
            Some(want) => assert_eq!(&took, want, "{name}: addLine"),
            None => assert_eq!(json!(took.iter().filter(|x| **x == json!(true)).count()), t["took"], "{name}: taken"),
        }
        assert_eq!(r.ask(json!({ "q": "count", "build": b })), t["countBefore"], "{name}: count");
        let f = r.act(json!({ "op": "finish", "build": b }));
        let table = table_of(f["table"].as_str().unwrap()).unwrap();
        assert_eq!(f["count"], t["count"], "{name}: hosts");
        assert_eq!(json!(table.len()), t["size"], "{name}: size");
        match t["table"].as_str() {
            Some(h) => assert_eq!(sha(&table), h, "{name}: field"),
            None => assert_eq!(json!(table), t["table"], "{name}: field"),
        }
        for p in t["probes"].as_array().unwrap() {
            assert_eq!(r.ask(json!({ "q": "has", "build": b, "host": p["host"] })), p["has"], "{name}: has {}", p["host"]);
        }
        r.act(json!({ "op": "drop", "build": b }));
    }
    for o in v["odd"].as_array().unwrap() {
        let table: Vec<u32> = serde_json::from_value(o["table"].clone()).unwrap();
        let b = r.act(json!({ "op": "adopt", "table": table_text(&table) }));
        for (p, want) in o["probes"].as_array().unwrap().iter().zip(o["has"].as_array().unwrap()) {
            assert_eq!(&r.ask(json!({ "q": "has", "build": b, "host": p })), want, "{}: has {p}", o["name"]);
        }
    }
}

#[test]
fn the_overview_with_javascript_sums() {
    let v = vectors();
    let r = rig();
    for s in v["summaries"].as_array().unwrap() {
        r.raw("aregoland_link_safety_lists", s["raw"].as_str());
        for at in s["at"].as_array().unwrap() {
            r.clock.store(at["now"].as_i64().unwrap(), Ordering::SeqCst);
            let w = format!("{} at {}", s["raw"], at["now"]);
            assert_eq!(r.status_text(), at["status"].as_str().unwrap(), "{w}: status");
            assert_eq!(r.ask(json!({ "q": "ageDays" })), at["ageDays"], "{w}: age");
            assert_eq!(r.ask(json!({ "q": "stale" })), at["stale"], "{w}: stale");
        }
    }
}

#[test]
fn download_load_and_delete_as_the_web_did() {
    let v = vectors();
    let hostnames: Vec<Value> = v["urls"].as_array().unwrap().iter().map(|u| u["hostname"].clone()).collect();
    let mut r = rig();
    for (k, st) in v["download"].as_array().unwrap().iter().enumerate() {
        let op = st["op"].as_str().unwrap();
        let now = st["now"].as_i64().unwrap();
        r.clock.store(now, Ordering::SeqCst);
        r.events.clear();
        let got = match op {
            "status" => json!(r.status_text()),
            "ensure" => json!(r.ensure()),
            "download" => {
                let answers: Value = serde_json::from_str(st["answers"].as_str().unwrap()).unwrap();
                json!(r.download(&answers, now))
            }
            // The run is cancelled while the first source hangs: nothing written.
            "cancelled" => json!(format!("{{\"status\":{},\"failed\":[],\"cancelled\":true}}", r.status_text())),
            "delete" => {
                r.delete();
                Value::Null
            }
            "raw" => {
                r.raw(st["key"].as_str().unwrap(), st["value"].as_str());
                Value::Null
            }
            other => panic!("no op {other}"),
        };
        let at = format!("download step {k} ({op})");
        assert_eq!(got, st["ret"], "{at}: answer");
        assert_eq!(json!(r.events), st["events"], "{at}: events");
        let after = &st["after"];
        assert_eq!(r.committed("aregoland_link_safety_lists"), after["stored"], "{at}: stored");
        assert_eq!(r.status_text(), after["status"].as_str().unwrap(), "{at}: status");
        assert_eq!(json!(r.ready()), after["ready"], "{at}: ready");
        let listed: Vec<Value> = hostnames
            .iter()
            .map(|h| match h.as_str() {
                None => json!(false),
                Some(h) => r.ask(json!({ "q": "listed", "hostname": h })),
            })
            .collect();
        assert_eq!(json!(listed), after["listed"], "{at}: listed");
        let idb: Vec<Value> = r
            .idb
            .iter()
            .map(|(id, (t, n))| json!({ "count": n, "id": id, "size": t.len(), "table": if t.len() <= 64 { json!(t) } else { json!(sha(t)) } }))
            .collect();
        assert_eq!(json!(idb), after["idb"], "{at}: IndexedDB");
    }
}
