//! Reports and support, against the web app's vectors (reports.json, 3642bi;
//! writer `scripts/native-shared/vectors/reports.ts`, written before the web
//! ran it on the core): card 0's reports part replays every step through the
//! JSON face the web's adapters use, and gives the same answers and stores
//! the same bytes.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::doors::{families, keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/reports.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

const SETTINGS_EVENT: &str = "aregoland-report-settings-changed";
const TICKETS_EVENT: &str = "aregoland-support-tickets-changed";
const PAGES_EVENT: &str = "aregoland-page-reports-changed";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
    now: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, now }
}

/// JSON text of a vector value, as the adapter's `JSON.stringify` hands it in.
fn t(v: &Value) -> String {
    serde_json::to_string(v).unwrap()
}

/// An optional argument: a member absent in the vector is `undefined`, which
/// the adapter sends as `null`; a present one goes as JSON text.
fn ot(st: &Value, k: &str) -> Value {
    st.get(k).map(|v| json!(t(v))).unwrap_or(Value::Null)
}

/// JSON text the core answered, as a value.
fn parsed(v: &Value) -> Value {
    match v {
        Value::String(s) => serde_json::from_str(s).unwrap_or_else(|e| panic!("{s}: {e}")),
        Value::Null => Value::Null,
        other => panic!("no JSON text: {other}"),
    }
}

impl Rig {
    fn at(&self, ms: &Value) {
        self.now.store(ms.as_i64().unwrap(), Ordering::SeqCst);
    }
    fn act(&mut self, a: Value) -> Result<(Value, bool), CoreError> {
        let d = self.m.act(Card::App, json!({ "reports": a }))?;
        Ok((d["ret"].clone(), d["event"].as_bool().unwrap()))
    }
    fn ask(&self, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::App, json!({ "reports": q }))
    }
    fn ok(&self, q: Value) -> Value {
        self.ask(q.clone()).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn text(&self, key: &LocalKey) -> Value {
        self.store.get(key).unwrap().map(|b| Value::String(String::from_utf8(b).unwrap())).unwrap_or(Value::Null)
    }
    fn put_raw(&self, key: &LocalKey, v: &Value) {
        match v.as_str() {
            Some(s) => self.store.put(key, s.as_bytes()).unwrap(),
            None => self.store.remove(key).unwrap(),
        }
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

fn events(fired: bool, name: &str) -> Value {
    if fired {
        json!([name])
    } else {
        json!([])
    }
}

fn threw() -> Value {
    json!({ "threw": true })
}

#[test]
fn settings_step_by_step() {
    let v = vectors();
    let mut r = rig();
    for st in v["settings"].as_array().unwrap() {
        r.at(&st["now"]);
        let (ret, ev) = match st["op"].as_str().unwrap() {
            "load" => (r.ok(json!({ "q": "settings" })), false),
            "save" => r.act(json!({ "op": "settingsSave", "patch": t(&st["patch"]) })).unwrap(),
            _ => {
                r.put_raw(&keys::AREGOLAND_REPORT_SETTINGS, &st["value"]);
                (Value::Null, false)
            }
        };
        assert!(same(&ret, &st["ret"]), "{st}: ret {ret}");
        assert_eq!(events(ev, SETTINGS_EVENT), st["events"], "{st}");
        assert_eq!(r.text(&keys::AREGOLAND_REPORT_SETTINGS), st["after"]["stored"], "{st}");
        assert!(same(&r.ok(json!({ "q": "settings" })), &st["after"]["settings"]), "{st}");
    }
}

/// The three views of a ticket, as the vectors write them (`attempt`).
fn view(r: &Rig, ticket: &str) -> Value {
    let ask = |q: &str| r.ask(json!({ "q": q, "ticket": ticket }));
    json!({
        "status": ask("status").unwrap_or_else(|_| threw()),
        "latest": ask("latest").map(|v| parsed(&v)).unwrap_or_else(|_| threw()),
        "waitingSince": ask("waitingSince").map(|v| parsed(&v)).unwrap_or_else(|_| threw()),
    })
}

/// The elements of a JSON text list as JSON texts, member order kept.
fn elements(list: &Value) -> Vec<String> {
    match Jv::parse(list.as_str().unwrap()).unwrap() {
        Jv::Arr(a) => a.iter().map(Jv::text).collect(),
        _ => panic!("no list"),
    }
}

#[test]
fn tickets_step_by_step() {
    let v = vectors();
    for sc in v["tickets"].as_array().unwrap() {
        let name = sc["name"].as_str().unwrap();
        let mut r = rig();
        for st in sc["steps"].as_array().unwrap() {
            r.at(&st["now"]);
            let ticket = &st["ticket"];
            let outcome = |res: Result<(Value, bool), CoreError>| match res {
                Ok((ret, ev)) => (ret, events(ev, TICKETS_EVENT)),
                Err(_) => (threw(), json!([])),
            };
            let (ret, ev) = match st["op"].as_str().unwrap() {
                "record" => outcome(r.act(json!({ "op": "ticketRecord", "ticket": ticket, "text": ot(st, "text"), "opts": ot(st, "opts") }))),
                "reportTicket" => outcome(r.act(json!({ "op": "ticketReport", "ticket": ticket, "name": ot(st, "name"), "issue": ot(st, "issue") }))),
                "followup" => outcome(r.act(json!({ "op": "ticketFollowup", "ticket": ticket, "text": ot(st, "text") }))),
                "followupAt" => outcome(r.act(json!({ "op": "ticketFollowup", "ticket": ticket, "text": ot(st, "text"), "at": ot(st, "at") }))),
                "read" => outcome(r.act(json!({ "op": "ticketRead", "ticket": ticket }))),
                "done" => outcome(r.act(json!({ "op": "ticketDone", "ticket": ticket }))),
                "doneAt" => outcome(r.act(json!({ "op": "ticketDone", "ticket": ticket, "at": ot(st, "at") }))),
                "hide" => outcome(r.act(json!({ "op": "ticketHide", "ticket": ticket }))),
                "merge" => {
                    // fetchSupportAnswers: what the server said, read and merged
                    // here; a throw changes nothing and confirms nothing.
                    match r.act(json!({ "op": "answers", "raw": t(&st["raw"]) })) {
                        Ok((ret, ev)) => {
                            let acked = if ret["tickets"].as_array().unwrap().is_empty() { Value::Null } else { json!({ "tickets": ret["tickets"] }) };
                            (json!({ "neu": ret["neu"], "acked": acked }), events(ev, TICKETS_EVENT))
                        }
                        Err(_) => (json!({ "neu": [], "acked": null }), json!([])),
                    }
                }
                "fill" => {
                    let mut n = 0;
                    for i in 0..st["count"].as_u64().unwrap() {
                        let (_, ev) = r.act(json!({ "op": "ticketRecord", "ticket": format!("{i:0>32}"), "text": t(&json!(format!("Frage {i}"))) })).unwrap();
                        n += ev as u64;
                    }
                    (Value::Null, json!(n))
                }
                "request" => {
                    r.act(json!({ "op": "threadRequest", "ticket": ticket })).unwrap();
                    (Value::Null, json!([]))
                }
                "peek" => (r.ok(json!({ "q": "thread" })), json!([])),
                "take" => (r.act(json!({ "op": "threadTake" })).unwrap().0, json!([])),
                "raw" => {
                    r.put_raw(&keys::AREGOLAND_SUPPORT_TICKETS, &st["value"]);
                    (Value::Null, json!([]))
                }
                op => panic!("no op {op}"),
            };
            let at = format!("{name} {} {}", st["op"], st["now"]);
            assert!(same(&ret, &st["ret"]), "{at}: ret {ret} vs {}", st["ret"]);
            assert_eq!(ev, st["events"], "{at}: events");
            let after = &st["after"];
            assert_eq!(r.text(&keys::AREGOLAND_SUPPORT_TICKETS), after["stored"], "{at}: stored");
            let support = r.ok(json!({ "q": "tickets" }));
            let reports = r.ok(json!({ "q": "reportTickets" }));
            assert!(same(&parsed(&support), &after["support"]), "{at}: support {support}");
            assert!(same(&parsed(&reports), &after["reports"]), "{at}: reports {reports}");
            assert!(same(&r.ok(json!({ "q": "unread" })), &after["unread"]), "{at}: unread");
            let views: Vec<Value> = elements(&support).iter().chain(elements(&reports).iter()).map(|t| view(&r, t)).collect();
            assert!(same(&json!(views), &after["views"]), "{at}: views {}", json!(views));
            assert_eq!(r.ok(json!({ "q": "thread" })), after["pending"], "{at}: pending");
            // The read model says the same.
            let read = r.m.read(Card::App).unwrap();
            assert_eq!(read["reports"]["tickets"], support, "{at}: read");
            assert_eq!(read["reports"]["thread"], after["pending"], "{at}: read thread");
        }
    }
}

#[test]
fn answers_statuses_and_counts() {
    let v = vectors();
    let r = rig();
    r.at(&json!(aregoland_core_now(&v)));
    for c in v["readAnswers"].as_array().unwrap() {
        let got = r.ask(json!({ "q": "readAnswers", "raw": t(&c["raw"]) })).map(|x| parsed(&x)).unwrap_or_else(|_| threw());
        assert!(same(&got, &c["answers"]), "{}: {got}", c["raw"]);
    }
    for c in v["statuses"].as_array().unwrap() {
        let mut want = c.clone();
        want.as_object_mut().unwrap().remove("ticket");
        assert!(same(&view(&r, &t(&c["ticket"])), &want), "{}", c["ticket"]);
    }
    for c in v["unreadOf"].as_array().unwrap() {
        assert!(same(&r.ok(json!({ "q": "unread", "list": t(&c["list"]) })), &c["count"]), "{}", c["list"]);
    }
}

/// The clock the vectors set for the answers table (`FIXED_NOW`): the first
/// ticket step's time.
fn aregoland_core_now(v: &Value) -> i64 {
    v["tickets"][0]["steps"][0]["now"].as_i64().unwrap()
}

#[test]
fn send_rules() {
    let v = vectors();
    let r = rig();
    for c in v["files"].as_array().unwrap() {
        assert_eq!(r.ok(json!({ "q": "checkFiles", "files": c["files"] })), c["refused"], "{}", c["files"]);
    }
    for c in v["responses"].as_array().unwrap() {
        let mut rest = c.clone();
        let o = rest.as_object_mut().unwrap();
        o.remove("status");
        o.remove("result");
        let got = r.ok(json!({ "q": "sendResult", "status": c["status"], "rest": t(&rest) }));
        assert!(same(&got, &c["result"]), "{c}: {got}");
    }
    for c in v["doneResults"].as_array().unwrap() {
        let error = if c.get("error").is_some() { json!(t(&c["error"])) } else { Value::Null };
        let got = r.ok(json!({ "q": "doneResult", "status": c["status"], "error": error }));
        assert!(same(&got, &c["result"]), "{c}: {got}");
    }
    assert!(same(&r.ok(json!({ "q": "limits" })), &v["limits"]));
}

#[test]
fn canonical_form_proof_and_media_names() {
    let v = vectors();
    let r = rig();
    for c in v["canonicals"].as_array().unwrap() {
        // What the adapter hands in: each item without its blob, with the
        // SHA-256 the platform computed over the blob when there is one.
        let items: Vec<Value> = c["items"]
            .as_array()
            .unwrap()
            .iter()
            .zip(c["digests"].as_array().unwrap())
            .map(|(it, d)| {
                let mut it = it.clone();
                let o = it.as_object_mut().unwrap();
                o.remove("blobHex");
                o.insert("media".into(), d.clone());
                it
            })
            .collect();
        let mut input = json!({ "target": c["target"], "reasons": c["reasons"], "note": c["note"], "items": items });
        if c.get("note").is_none() {
            input.as_object_mut().unwrap().remove("note");
        }
        let got = r.ok(json!({ "q": "canonical", "input": t(&input) }));
        assert_eq!(got["canonical"], c["canonical"], "{}", c["name"]);
        assert_eq!(got["fingerprint"], c["fingerprint"], "{}", c["name"]);
    }
    for c in v["proofStrings"].as_array().unwrap() {
        assert_eq!(r.ok(json!({ "q": "proofString", "deviceId": c["deviceId"], "fingerprint": c["fingerprint"] })), c["signed"]);
    }
    for c in v["mediaNames"].as_array().unwrap() {
        let mut args = c.clone();
        args.as_object_mut().unwrap().remove("name");
        assert_eq!(r.ok(json!({ "q": "mediaName", "args": t(&args) })), c["name"], "{c}");
    }
}

#[test]
fn founder_page_reports() {
    let v = vectors();
    let mut r = rig();
    for c in v["founder"].as_array().unwrap() {
        let got = parsed(&r.ok(json!({ "q": "founderReport", "space": "s1", "node": "node-1", "raw": t(&c["raw"]) })));
        assert!(same(&got, &c["report"]), "{}: {got}", c["raw"]);
    }
    for st in v["pageSteps"].as_array().unwrap() {
        r.at(&st["now"]);
        let space = st["space"].as_str().unwrap();
        let key = families::AREGOLAND_PAGE_REPORTS_.key(space);
        let read = |r: &Rig, raw: &Value| r.ok(json!({ "q": "founderReport", "space": space, "node": "node-1", "raw": t(raw) })).as_str().unwrap().to_string();
        let (ret, ev) = match st["op"].as_str().unwrap() {
            "store" => {
                let rep = read(&r, &st["raw"]);
                match r.act(json!({ "op": "pageStore", "report": rep })) {
                    Ok((ret, ev)) => (ret, events(ev, PAGES_EVENT)),
                    Err(_) => (threw(), json!([])),
                }
            }
            "fill" => {
                let mut n = 0;
                let base = st["now"].as_i64().unwrap() - 16 * 60_000;
                for i in 0..st["count"].as_i64().unwrap() {
                    let raw = json!({
                        "id": format!("{i:0>8}-0000-0000-0000-000000000000"),
                        "received_at": aregoland_core::js::iso(base + (i % 7) * 60_000),
                        "target": { "kind": "block", "id": "termine", "title": "Termine" },
                        "quote": "Fest am Samstag",
                        "reasons": ["spam", "copyright", "insult", "x"],
                        "note": format!("n{i}"),
                        "contact": "a@b.de",
                        "name": "Eva",
                        "good_faith": true,
                    });
                    let rep = read(&r, &raw);
                    n += r.act(json!({ "op": "pageStore", "report": rep })).unwrap().1 as u64;
                }
                (Value::Null, json!(n))
            }
            _ => {
                r.put_raw(&key, &st["value"]);
                (Value::Null, json!([]))
            }
        };
        let at = format!("{} {}", st["op"], st["now"]);
        assert!(same(&ret, &st["ret"]), "{at}: {ret}");
        assert_eq!(ev, st["events"], "{at}");
        assert_eq!(r.text(&key), st["after"]["stored"], "{at}: stored");
        assert!(same(&parsed(&r.ok(json!({ "q": "pageReports", "space": space }))), &st["after"]["list"]), "{at}: list");
    }
}

#[test]
fn the_page_ask_pauses_per_house() {
    let mut r = rig();
    let ask = |r: &mut Rig, s: &str| r.act(json!({ "op": "pageAsk", "space": s })).unwrap().0;
    r.at(&json!(1_000_000));
    assert_eq!(ask(&mut r, "s1"), json!(true));
    assert_eq!(ask(&mut r, "s1"), json!(false));
    assert_eq!(ask(&mut r, "s2"), json!(true));
    r.at(&json!(1_000_000 + 5 * 60_000));
    assert_eq!(ask(&mut r, "s1"), json!(false), "exactly the pause is not past it");
    r.at(&json!(1_000_000 + 5 * 60_000 + 1));
    assert_eq!(ask(&mut r, "s1"), json!(true));
    assert_eq!(ask(&mut r, "s1"), json!(false));
}
