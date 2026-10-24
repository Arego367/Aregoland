//! The diagnostics probes, against the web app's vectors (diag.json, 3642bk;
//! writer `scripts/native-shared/vectors/diag.ts`, written before the web ran
//! them on the core): card 0's `diag` part replays every step through the JSON
//! face the web's adapters use — the switches, the ring of every probe and its
//! batched write, the native push mirror, the network probe's line, the
//! shareable text in device time, the daily and the manual send — and gives the
//! same answers and stores the same bytes.
//!
//! What the web keeps (the fetch wrapper, the timers, the POST) is played here
//! the way the adapters drive the core: a write timer per probe that a `flush`
//! step runs, the network line of every request, the send's outcome.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{families, keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/diag.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// `DEVELOPMENT_PHASE` of the build that wrote the vectors.
const PHASE: bool = true;
const APP: &str = "app.aregoland.eu";

/// `REPORT_TITLE_DE` of `support-diagnostics.ts` (the send's headings).
const TITLES: [(&str, &str); 11] = [
    ("connection", "Verbindung"),
    ("delivery", "Zustellung"),
    ("push", "Push-Zustellung"),
    ("sync", "Geräte-Abgleich"),
    ("day", "Alltag"),
    ("guardian", "Verwalter-Brücke"),
    ("chat", "Chat-Versand"),
    ("cloud", "Wolke-Sicherung"),
    ("discover", "Welt & Entdecken"),
    ("network", "Server- & Netz-Anfragen"),
    ("sensors", "Sensor-Zugriffe"),
];

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
    /// The probes whose 250 ms write is scheduled on the web.
    pending: BTreeSet<String>,
    zone: Value,
    header: Value,
}

fn rig(zone: &Value, header: &Value) -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now, pending: BTreeSet::new(), zone: zone.clone(), header: header.clone() }
}

impl Rig {
    fn act(&mut self, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::App, json!({ "diag": a }))
    }
    fn try_ask(&self, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::App, json!({ "diag": q }))
    }
    fn ask(&self, q: Value) -> Value {
        self.try_ask(q.clone()).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    /// An action that may schedule the probe's batched write.
    fn writes(&mut self, probe: &str, a: Value) -> Result<(), CoreError> {
        if self.act(a)?["write"] == json!(true) {
            self.pending.insert(probe.to_string());
        }
        Ok(())
    }
    fn log(&mut self, probe: &str, ev: &Value, detail: Option<&Value>) -> Result<(), CoreError> {
        let mut a = json!({ "op": "log", "phase": PHASE, "probe": probe, "ev": ev });
        if let Some(d) = detail {
            a["detail"] = d.clone();
        }
        self.writes(probe, a)
    }
    fn flush(&mut self) -> usize {
        let due = std::mem::take(&mut self.pending);
        for p in &due {
            self.act(json!({ "op": "flush", "probe": p })).unwrap();
        }
        due.len()
    }
    fn stored(&self) -> Value {
        let mut out = BTreeMap::new();
        let mut names: Vec<LocalKey> = self.store.members(&families::AREGOLAND_DIAG_).unwrap();
        names.push(keys::AREGOLAND_DIAG_NATIVE_PUSH_SEEN.clone());
        for k in names {
            if let Some(b) = self.store.get(&k).unwrap() {
                out.insert(k.name().to_string(), Value::String(String::from_utf8(b).unwrap()));
            }
        }
        json!(out)
    }
    fn count(&self, since: f64) -> f64 {
        TITLES.iter().map(|(p, _)| self.ask(json!({ "q": "count", "probe": p, "since": since })).as_f64().unwrap()).sum()
    }
    /// `post`: the text `buildSupportDiagnostics` sends, then the request
    /// through the network probe. Answers `(ok, error)`.
    fn post(&mut self, st: &Value, since: f64) -> (bool, Option<Value>) {
        let mut parts = Vec::new();
        for (p, title) in TITLES {
            if self.ask(json!({ "q": "count", "probe": p, "since": since })).as_f64().unwrap() > 0.0 {
                let t = self.ask(json!({ "q": "text", "probe": p, "title": title, "since": since, "header": self.header, "zone": self.zone }));
                parts.push(t.as_str().unwrap().to_string());
            }
        }
        let posted = &st["posted"][0];
        assert_eq!(Value::String(parts.join("\n\n")), posted["diagnostics"], "the posted text");
        let status = st["status"].as_f64().unwrap();
        let error = st.get("json").and_then(|j| j.get("error")).cloned();
        let mut req = json!({
            "op": "request", "phase": PHASE,
            "url": { "hostname": APP, "host": APP, "path": "/support/diagnostics", "app": APP },
            "method": "POST", "status": status, "sent": posted["size"], "ms": 0,
        });
        if let Some(e) = &error {
            req["refusal"] = e.clone();
        }
        self.writes("network", req).unwrap();
        ((200.0..300.0).contains(&status), error)
    }
}

/// JSON numbers as the TS writer's JSON has them: 12 and 12.0 are one.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(a, b)| same(a, b)),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same(v, w))),
        _ => a == b,
    }
}

fn header_of(v: &Value) -> Value {
    v["scenarios"].as_array().unwrap().iter().flat_map(|s| s["steps"].as_array().unwrap()).find_map(|st| st.get("header").cloned()).unwrap()
}

fn step(r: &mut Rig, st: &Value) -> Result<Value, CoreError> {
    let probe = st["probe"].as_str().unwrap_or("");
    Ok(match st["op"].as_str().unwrap() {
        "enabled" => r.try_ask(json!({ "q": "enabled", "phase": PHASE, "probe": probe }))?,
        "setEnabled" | "setProbe" => r.act(json!({ "op": "setEnabled", "probe": probe, "on": st["on"] }))?,
        "log" => {
            r.log(probe, &st["ev"], st.get("detail"))?;
            Value::Null
        }
        "burst" => {
            let start = st["now"].as_i64().unwrap();
            for i in 0..st["count"].as_i64().unwrap() {
                r.now.store(start + i * 1000, Ordering::SeqCst);
                r.log(probe, &json!(format!("line {i}")), Some(&json!(format!("n={i}"))))?;
            }
            Value::Null
        }
        "flush" => json!(r.flush()),
        "clear" => {
            r.pending.remove(probe);
            r.act(json!({ "op": "clear", "probe": probe }))?
        }
        "count" => r.try_ask(json!({ "q": "count", "probe": probe, "since": st["since"] }))?,
        "text" => r.try_ask(json!({ "q": "text", "probe": probe, "title": st["title"], "since": st["since"], "header": st["header"], "zone": r.zone }))?,
        "raw" => {
            let key = LocalKey::known(st["key"].as_str().unwrap()).unwrap();
            match st["value"].as_str() {
                Some(t) => r.store.put(&key, t.as_bytes()).unwrap(),
                None => r.store.remove(&key).unwrap(),
            }
            Value::Null
        }
        "native" => {
            let mut a = json!({ "op": "native", "phase": PHASE });
            if let Some(e) = st.get("entries") {
                a["entries"] = e.clone();
            }
            r.writes("push", a)?;
            Value::Null
        }
        "fetch" => {
            let parts = &st["parts"];
            let status = st.get("status").cloned().unwrap_or(Value::Null);
            // Tauri's IPC bridge never leaves the device: the web lets it through unrecorded.
            if parts["hostname"] == json!("ipc.localhost") {
                return Ok(status);
            }
            let url = json!({ "hostname": parts["hostname"], "host": parts["host"], "path": parts["path"], "app": APP });
            let method = st["method"].as_str().unwrap_or("GET").to_uppercase();
            if let Some(reject) = st["reject"].as_str() {
                let error = format!("Error: {reject}");
                r.writes("network", json!({ "op": "requestFailed", "phase": PHASE, "url": url, "method": method, "error": error }))?;
                return Ok(json!(format!("rejected: {error}")));
            }
            let sent = st["body"].as_str().map(|b| b.encode_utf16().count()).unwrap_or(0);
            let mut a = json!({ "op": "request", "phase": PHASE, "url": url, "method": method, "status": status, "sent": sent, "ms": 0 });
            if let Some(e) = st.get("json").and_then(|j| j.get("error")) {
                a["refusal"] = e.clone();
            }
            r.writes("network", a)?;
            status
        }
        "summary" => r.try_ask(json!({ "q": "summary", "phase": PHASE, "call": st["call"] }))?,
        "setAll" => {
            if r.act(json!({ "op": "setAll", "phase": PHASE, "on": st["on"] }))?["snapshot"] == json!(true) {
                r.log("push", &json!("Zustand beim Einschalten"), Some(&st["snapshotDetail"]))?;
            }
            Value::Null
        }
        "autoOn" => r.try_ask(json!({ "q": "autoOn", "phase": PHASE }))?,
        "autoSet" => r.act(json!({ "op": "autoSet", "on": st["on"] }))?,
        "autoLast" => r.try_ask(json!({ "q": "autoLast" }))?,
        "tick" => {
            let now = st["now"].as_f64().unwrap();
            let due = r.ask(json!({ "q": "autoDue", "phase": PHASE, "now": now }));
            if let Some(o) = due.get("outcome") {
                o.clone()
            } else if st["session"] != json!(true) {
                json!("no-session")
            } else {
                let since = due["since"].as_f64().unwrap();
                if r.count(since) == 0.0 {
                    json!("nothing-new")
                } else {
                    let (ok, error) = r.post(st, since);
                    let mut a = json!({ "op": "autoSent", "at": now, "ok": ok });
                    if let Some(e) = error {
                        a["error"] = e;
                    }
                    r.act(a)?
                }
            }
        }
        "sendNow" => {
            if r.count(0.0) == 0.0 {
                json!("nothing")
            } else if st["session"] != json!(true) {
                json!("no-session")
            } else {
                let (ok, error) = r.post(st, 0.0);
                let mut a = json!({ "op": "sentNow", "at": st["now"], "ok": ok });
                if let Some(e) = error {
                    a["error"] = e;
                }
                r.act(a)?
            }
        }
        other => panic!("no op {other}"),
    })
}

#[test]
fn every_step_as_the_web_did_it() {
    let v = vectors();
    let header = header_of(&v);
    for sc in v["scenarios"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig(&v["zone"], &header);
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            let at = format!("{name} step {k} ({})", st["op"]);
            let threw = st.get("threw") == Some(&json!(true));
            match step(&mut r, st) {
                Ok(ret) => {
                    assert!(!threw, "{at}: the web threw, the core answered {ret}");
                    assert!(same(&ret, &st["ret"]), "{at}: answer {ret} vs {}", st["ret"]);
                }
                Err(e) => assert!(threw, "{at}: the core failed ({e}), the web did not"),
            }
            assert_eq!(r.stored(), st["after"]["store"], "{at}: store");
            assert_eq!(json!(r.pending.len()), st["after"]["pendingWrites"], "{at}: scheduled writes");
        }
    }
}

#[test]
fn the_registry_and_its_limits() {
    let v = vectors();
    let r = rig(&v["zone"], &Value::Null);
    let c = r.ask(json!({ "q": "constants" }));
    for k in ["probes", "repeatWindowMs", "repeatLookback", "autoSendEveryMs"] {
        assert!(same(&c[k], &v["constants"][k]), "{k}: {} vs {}", c[k], v["constants"][k]);
    }
    assert_eq!(c["maxEntries"], json!(240));
    let read = r.m.read(Card::App).unwrap();
    assert_eq!(read["diag"]["probes"], v["constants"]["probes"]);
}

#[test]
fn lines_and_device_time() {
    let v = vectors();
    let r = rig(&v["zone"], &Value::Null);
    for c in v["lines"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "lines", "entries": c["entries"], "zone": v["zone"] })), c["lines"], "{}", c["entries"]);
    }
    for c in v["clock"].as_array().unwrap() {
        let got = r.ask(json!({ "q": "clock", "ms": c["ms"], "zone": v["zone"] }));
        for k in ["clockTime", "dayLabel", "dayMarker"] {
            assert_eq!(got[k], c[k], "{} {k}", c["ms"]);
        }
    }
}

#[test]
fn what_a_line_may_carry() {
    let v = vectors();
    let r = rig(&v["zone"], &Value::Null);
    for c in v["shortIds"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "shortId", "id": c["id"] })), c["short"], "{}", c["id"]);
    }
    for c in v["paths"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "maskPath", "path": c["path"] })), c["masked"], "{}", c["path"]);
    }
    for c in v["hosts"].as_array().unwrap() {
        let got = r.ask(json!({ "q": "hostLabel", "hostname": c["hostname"], "host": c["host"], "app": c["app"] }));
        assert_eq!(got, c["label"], "{}", c["url"]);
    }
    for c in v["refusals"].as_array().unwrap() {
        assert_eq!(r.ask(json!({ "q": "refusal", "error": c["error"] })), c["code"], "{}", c["error"]);
    }
}
