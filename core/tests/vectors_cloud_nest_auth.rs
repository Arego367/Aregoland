//! Signing in to the own Nest against the web app's vectors
//! (cloud-nest-auth.json, 3835k card 10; writer
//! `scripts/native-shared/vectors/cloud-nest-auth.ts`, written before the web
//! ran it on the core). Every call is replayed as the adapter
//! (`nest/nest-auth.ts`) makes it — the health call, the request, its repeats
//! — against the vectors' stand-in Nests, with one page session for the
//! whole file as on the web; the requests (with their Authorization line),
//! the diagnostics lines, the answers and the stored signed origins must be
//! the web's. 5130: every request but the open health goes inside the
//! envelope; the stand-in records it as it went inside (`sealed: true`).

use std::cell::RefCell;
use std::collections::VecDeque;
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const TOKEN: &str = "tok-AbC_123";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-nest-auth.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The URL's origin and request target (pathname + search) as the browser
/// gives them — for the vectors' plain URLs (non-ASCII in the query
/// percent-encoded, the fragment dropped).
fn split(url: &str) -> (String, String) {
    let (scheme, rest) = url.split_once("://").unwrap();
    let (host, tail) = rest.find('/').map_or((rest, "/"), |i| (&rest[..i], &rest[i..]));
    let tail = tail.split('#').next().unwrap();
    let mut target = String::new();
    for b in tail.bytes() {
        if b.is_ascii() {
            target.push(b as char);
        } else {
            target.push_str(&format!("%{b:02X}"));
        }
    }
    (format!("{scheme}://{host}"), target)
}

struct Page {
    m: RefCell<AppModel>,
    store: Arc<MemoryStore>,
    calls: RefCell<Vec<Value>>,
    diag: RefCell<Vec<String>>,
    answers: RefCell<VecDeque<Value>>,
}

enum Fetched {
    Answer { status: i64, nest_time: Option<String>, body: Option<String> },
    Failed,
}

impl Page {
    fn ask(&self, q: Value) -> Value {
        self.m.borrow().query(Card::Cloud, json!({ "nestAuth": q })).unwrap()
    }
    fn act(&self, a: Value) -> Value {
        self.m.borrow_mut().act(Card::Cloud, json!({ "nestAuth": a })).unwrap()
    }
    fn log(&self, d: Value) {
        if !d.is_null() {
            self.diag.borrow_mut().push(format!("{}  {}", d["event"].as_str().unwrap(), d["detail"].as_str().unwrap()));
        }
    }
    /// One `fetch` against the stand-in: recorded, then its answer.
    fn fetch(&self, url: &str, method: &str, authorization: Option<String>) -> Fetched {
        self.calls.borrow_mut().push(json!({ "url": url, "method": method, "authorization": authorization }));
        self.answer()
    }
    /// 5130: one request inside the envelope — recorded as it went inside.
    fn sealed(&self, url: &str, method: &str, authorization: String) -> Fetched {
        self.calls.borrow_mut().push(json!({ "url": url, "method": method, "authorization": authorization, "sealed": true }));
        self.answer()
    }
    fn answer(&self) -> Fetched {
        let a = self.answers.borrow_mut().pop_front().unwrap_or(json!({ "fail": true }));
        if a.get("fail").is_some() {
            return Fetched::Failed;
        }
        Fetched::Answer {
            status: a["status"].as_i64().unwrap_or(200),
            nest_time: a["headers"]["X-Nest-Time"].as_str().map(str::to_string),
            body: a["body"].as_str().map(str::to_string),
        }
    }
    /// `probeSigns`.
    fn probe(&self, origin: &str, now: i64) -> (bool, bool) {
        match self.ask(json!({ "q": "plan", "origin": origin, "now": now })).as_str().unwrap() {
            "signs" => return (true, false),
            _ => {}
        }
        let (outcome, body) = match self.fetch(&format!("{origin}/nest/health"), "GET", None) {
            Fetched::Failed => ("unreachable", None),
            Fetched::Answer { status, body, .. } if (200..300).contains(&status) => ("ok", Some(body.unwrap_or_default())),
            Fetched::Answer { .. } => ("notOk", None),
        };
        let d = self.act(json!({ "op": "health", "origin": origin, "now": now, "outcome": outcome, "body": body }));
        (d["signs"].as_bool().unwrap(), d["healthDown"].as_bool().unwrap())
    }
    /// `nestFetch` → the answer's status, or the thrown error as the vectors hold it.
    fn nest_fetch(&self, url: &str, method: Option<&str>, force: bool, now: i64) -> Value {
        let (origin, target) = split(url);
        let held = self.act(json!({ "op": "held", "origin": origin, "now": now, "force": force }));
        if !held.is_null() {
            return json!({ "throws": "NestUnreachableError", "message": format!("nest unreachable: {origin}"), "retryAt": held });
        }
        let upper = method.unwrap_or("GET").to_uppercase();
        let (signs, health_down) = self.probe(&origin, now);
        // 5130: always sealed — the harness never builds a plain request.
        assert_eq!(self.ask(json!({ "q": "seals", "origin": origin, "now": now })), json!(true), "the core said: plain");
        let once = || {
            // 5124: always signed — the harness never builds a clear token line.
            assert!(signs, "the core said: do not sign");
            let auth = self.ask(json!({ "q": "signature", "origin": origin, "token": TOKEN, "method": upper, "target": target, "now": now })).as_str().unwrap().to_string();
            self.sealed(&format!("{origin}{target}"), &upper, auth)
        };
        let failed = || {
            let d = self.act(json!({ "op": "unreachable", "origin": origin, "now": now }));
            self.log(d);
            json!({ "throws": "TypeError", "message": "Failed to fetch", "retryAt": null })
        };
        let mut res = match once() {
            Fetched::Failed if health_down => return failed(),
            Fetched::Failed => match once() {
                Fetched::Failed => return failed(),
                ok => ok,
            },
            ok => ok,
        };
        if let Fetched::Answer { status: 401, nest_time, .. } = &res {
            if signs && self.act(json!({ "op": "clockSkew", "origin": origin, "nestTime": nest_time, "now": now })).as_bool().unwrap() {
                res = once();
                if let Fetched::Failed = res {
                    return failed();
                }
            }
        }
        let Fetched::Answer { status, .. } = res else { unreachable!() };
        let d = self.act(json!({ "op": "reachable", "origin": origin, "now": now }));
        self.log(d);
        json!({ "status": status })
    }
}

#[test]
fn every_nest_sign_in_step_as_the_web_did_it() {
    let v = vectors();
    let store = Arc::new(MemoryStore::default());
    let clock = Arc::new(std::sync::atomic::AtomicI64::new(0));
    let c = clock.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || c.load(std::sync::atomic::Ordering::SeqCst)) };
    let page = Page { m: RefCell::new(AppModel::new(cx)), store, calls: RefCell::new(Vec::new()), diag: RefCell::new(Vec::new()), answers: RefCell::new(VecDeque::new()) };
    let mut steps = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let _ = page.store.remove(&keys::AREGOLAND_NEST_SIGNED_ORIGINS);
        let _ = page.store.remove(&keys::AREGOLAND_NEST_SEALED_ORIGINS);
        page.act(json!({ "op": "reset" }));
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let at = format!("{} step {k} ({op})", sc["name"]);
            let now = st["now"].as_i64().unwrap();
            page.calls.borrow_mut().clear();
            page.diag.borrow_mut().clear();
            *page.answers.borrow_mut() = st["answers"].as_array().map(|a| a.iter().cloned().collect()).unwrap_or_default();
            let url = st["url"].as_str().unwrap_or("");
            let got = match op {
                "fetch" => page.nest_fetch(url, st["method"].as_str(), st["force"].as_bool().unwrap_or(false), now),
                "signs" => {
                    let (origin, _) = split(url);
                    json!(page.probe(&origin, now).0)
                }
                "signature" => {
                    let (origin, target) = split(url);
                    page.ask(json!({ "q": "signature", "origin": origin, "token": TOKEN, "method": st["method"], "target": target, "now": now }))
                }
                "seals" => page.ask(json!({ "q": "seals", "origin": split(url).0, "now": now })),
                "unreachable" => page.ask(json!({ "q": "isUnreachable", "origin": split(url).0, "now": now })),
                "reset" => {
                    page.act(json!({ "op": "reset" }));
                    Value::Null
                }
                "raw" => {
                    let key = if st["key"] == "aregoland_nest_sealed_origins" { &keys::AREGOLAND_NEST_SEALED_ORIGINS } else { &keys::AREGOLAND_NEST_SIGNED_ORIGINS };
                    page.store.put(key, st["value"].as_str().unwrap().as_bytes()).unwrap();
                    Value::Null
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(got, st["ret"], "{at}: answer");
            let want_calls: Vec<Value> = st["calls"].as_array().unwrap().iter().map(|c| serde_json::from_str(c.as_str().unwrap()).unwrap()).collect();
            assert_eq!(*page.calls.borrow(), want_calls, "{at}: requests");
            let want_diag: Vec<String> = st["diag"].as_array().unwrap().iter().map(|d| d.as_str().unwrap().to_string()).collect();
            assert_eq!(*page.diag.borrow(), want_diag, "{at}: diagnostics");
            let stored = page.store.get(&keys::AREGOLAND_NEST_SIGNED_ORIGINS).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null);
            assert_eq!(stored, st["after"], "{at}: signed origins");
        }
    }
    assert!(steps > 40, "the vectors hold {steps} steps");
}
