//! The outgoing call-signal queue against the web app's vectors
//! (call-queue.json, 4932s; writer `scripts/native-shared/vectors/call-queue.ts`,
//! written from `call-manager.ts` before its queue rules ran on the core).
//! Each step is one scenario; this test drives a stand-in of the queue — its
//! signals, the sends that answer as the scenario says (a held send waits
//! for its answer), the retry timer — and asks card App's part `callqueue`
//! at every decision: whether a flush may start, whether a send counts as
//! taken, whether and when the flush comes again, which held signal and
//! candidates a resend queues, and which list keeps an own candidate. After
//! every operation the calls made and the queue must be the web's.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/call-queue.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

struct Q<'a> {
    m: &'a AppModel,
    out: Vec<Value>,
    flushing: bool,
    held: bool,
    timer: bool,
    can_send: bool,
    always: bool,
    answers: Vec<Value>,
    state: String,
    caller: bool,
    offer: Option<Value>,
    answer: Option<Value>,
    ringing: Vec<Value>,
    answer_ice: Vec<Value>,
    log: Vec<Value>,
}

impl<'a> Q<'a> {
    fn ask(&self, q: &str, a: Value) -> Value {
        self.m.query(Card::App, json!({ "callqueue": { "q": q, "a": a.to_string() } })).unwrap()
    }
    fn enqueue(&mut self, s: Value) {
        self.out.push(s);
        self.flush();
    }
    fn flush(&mut self) {
        if self.ask("flushGo", json!({ "flushing": self.flushing, "canSend": self.can_send })) != json!(true) {
            return;
        }
        self.flushing = true;
        self.run();
    }
    /// The flush loop from its head; stops at a held send.
    fn run(&mut self) {
        while let Some(head) = self.out.first().cloned() {
            self.log.push(json!(["send", head]));
            let a = if self.always || self.answers.is_empty() { json!(true) } else { self.answers.remove(0) };
            if a == json!("hold") {
                self.held = true;
                return;
            }
            if self.ask("sent", json!({ "ok": a })) != json!(true) {
                break;
            }
            self.out.remove(0);
        }
        self.end();
    }
    fn end(&mut self) {
        self.flushing = false;
        if self.timer {
            self.log.push(json!(["clearTimer"]));
            self.timer = false;
        }
        let again = self.ask("retry", json!({ "left": self.out.len(), "state": self.state }));
        if !again.is_null() {
            self.log.push(json!(["timer", again]));
            self.timer = true;
        }
    }
    fn resolve(&mut self, ok: Value) {
        if !self.held {
            return;
        }
        self.held = false;
        if self.ask("sent", json!({ "ok": ok })) == json!(true) {
            self.out.remove(0);
            self.run();
        } else {
            self.end();
        }
    }
    fn resend(&mut self, held: Option<Option<Value>>, ice: Vec<Value>) {
        let mut a = json!({ "iceQueued": [] });
        match &held {
            None => {}
            Some(h) => {
                a["held"] = json!(h.is_some());
                a["heldQueued"] = json!(h.as_ref().is_some_and(|h| self.out.contains(h)));
            }
        }
        if !matches!(held, Some(None)) {
            a["iceQueued"] = json!(ice.iter().map(|s| self.out.contains(s)).collect::<Vec<_>>());
        }
        let plan = self.ask("resend", a);
        self.flushing = true;
        if plan["held"] == json!(true) {
            if let Some(Some(h)) = &held {
                self.out.push(h.clone());
            }
        }
        for i in plan["ice"].as_array().unwrap() {
            let s = ice[i.as_u64().unwrap() as usize].clone();
            if !self.out.contains(&s) {
                self.out.push(s);
            }
        }
        self.flushing = false;
    }
}

#[test]
fn every_scenario_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 20);
    let m = core();
    for st in steps {
        let name = st["name"].as_str().unwrap();
        let trace: Vec<Value> = serde_json::from_str(st["trace"].as_str().unwrap()).unwrap();
        let mut q = Q {
            m: &m, out: Vec::new(), flushing: false, held: false, timer: false, can_send: true, always: false, answers: Vec::new(),
            state: "ringing".into(), caller: true, offer: None, answer: None, ringing: Vec::new(), answer_ice: Vec::new(), log: Vec::new(),
        };
        let ids = |l: &[&str]| l.iter().map(|x| json!(x)).collect::<Vec<_>>();
        for t in &trace {
            q.log.clear();
            let op = t["op"].as_array().unwrap();
            let arg = |i: usize| op.get(i).cloned().unwrap_or(Value::Null);
            let strs = |v: Value| v.as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect::<Vec<_>>();
            match op[0].as_str().unwrap() {
                "answers" => q.answers = arg(1).as_array().unwrap().clone(),
                "noSend" => q.can_send = false,
                "canSend" => {
                    q.can_send = true;
                    q.always = true;
                }
                "enqueue" => q.enqueue(arg(1)),
                "resolve" => q.resolve(arg(1)),
                "tick" => {
                    if q.timer {
                        q.timer = false;
                        q.flush();
                    }
                }
                "state" => q.state = arg(1).as_str().unwrap().into(),
                "callee" => q.caller = false,
                "clear" => {
                    q.out.clear();
                    if q.timer {
                        q.log.push(json!(["clearTimer"]));
                        q.timer = false;
                    }
                }
                "offer" => q.offer = arg(1).as_str().map(|s| json!(s)),
                "answer" => q.answer = arg(1).as_str().map(|s| json!(s)),
                "ringingIce" => q.ringing = ids(&strs(arg(1)).iter().map(String::as_str).collect::<Vec<_>>()),
                "answerIce" => q.answer_ice = ids(&strs(arg(1)).iter().map(String::as_str).collect::<Vec<_>>()),
                "queued" => q.out = ids(&strs(arg(1)).iter().map(String::as_str).collect::<Vec<_>>()),
                "resendOffer" => {
                    let (h, ice) = (q.offer.clone(), q.ringing.clone());
                    q.resend(Some(h), ice);
                }
                "resendAnswer" => {
                    let (h, ice) = (q.answer.clone(), q.answer_ice.clone());
                    q.resend(Some(h), ice);
                }
                "resendOwnIce" => {
                    let ice = q.ringing.clone();
                    q.resend(None, ice);
                }
                "pcUp" => {}
                "candidate" => {
                    let keep = q.ask("keepIce", json!({ "state": q.state, "caller": q.caller, "ringing": q.ringing.len(), "answer": q.answer_ice.len() }));
                    match keep.as_str().unwrap() {
                        "ringing" => q.ringing.push(Value::Null),
                        "answer" => q.answer_ice.push(Value::Null),
                        _ => {}
                    }
                    q.out.push(Value::Null);
                }
                "fill" => {
                    let list = arg(1).as_str().unwrap().to_string();
                    for i in 0..arg(2).as_u64().unwrap() {
                        let s = json!(format!("{list}{i}"));
                        if list == "ringingIce" { q.ringing.push(s) } else { q.answer_ice.push(s) }
                    }
                }
                other => panic!("{name}: op {other}"),
            }
            assert_eq!(Value::Array(q.log.clone()), t["calls"], "{name}: {op:?}");
            assert_eq!(Value::Array(q.out.clone()), t["queued"], "{name}: {op:?} queue");
            assert_eq!(json!(q.ringing.len()), t["ringingIce"], "{name}: {op:?} ringing list");
            assert_eq!(json!(q.answer_ice.len()), t["answerIce"], "{name}: {op:?} answer list");
        }
    }
}
