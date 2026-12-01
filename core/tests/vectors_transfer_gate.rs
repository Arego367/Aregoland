//! What the shared transfer gate decides, against the web app's vectors
//! (transfer-gate.json, 4933g; writer
//! `scripts/native-shared/vectors/transfer-gate.ts`, written from
//! `transfer-gate.ts` before it ran on the core). Every settings step replays
//! through card App part `transfergate` as the adapter asks it, with local
//! storage and the settings event played here in the adapter's order. Every
//! gate scenario replays on a small stand-in of the web's waiting (pieces that
//! nap, a wake list, a fake clock) that leaves every decision to the core —
//! the rank booked on entry, whether a more important class is busy, the
//! deadline, each nap, whom a finished transfer wakes — and must give the
//! web's naps, takes, wakes and counts in the web's order, byte for byte.

use std::collections::HashMap;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/transfer-gate.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "transfergate": { "q": q, "a": a.to_string() } })).unwrap()
}

fn parse(s: &Value) -> Value {
    s.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

/// Numbers as JavaScript holds them: one kind, so 2^53 written as a whole
/// number by `JSON.stringify` and as a float by serde are the same.
fn js(v: Value) -> Value {
    match v {
        Value::Number(x) => serde_json::Number::from_f64(x.as_f64().unwrap()).map_or(Value::Null, Value::Number),
        Value::Array(a) => Value::Array(a.into_iter().map(js).collect()),
        Value::Object(o) => Value::Object(o.into_iter().map(|(k, v)| (k, js(v))).collect()),
        other => other,
    }
}

fn arg(args: &Value, i: usize) -> Value {
    args.get(i).cloned().unwrap_or(Value::Null)
}

const EVENT: &str = "aregoland-transfer-settings-changed";

fn announce(calls: &mut Vec<Value>) {
    calls.push(json!(["refresh"]));
    calls.push(json!(["event", EVENT]));
}

fn store_or_drop(key: &str, write: &Value, calls: &mut Vec<Value>) {
    match write.as_str() {
        Some(t) => calls.push(json!(["write", key, t])),
        None => calls.push(json!(["drop", key])),
    }
}

/// A piece of a pass waiting in the gate.
struct Piece {
    label: String,
    pass: String,
    bytes: f64,
    until: f64,
    /// The sleep it races now; `None` once it went through.
    sleep: Option<u64>,
}

struct Pass {
    rank: Value,
    dir: String,
    finished: bool,
}

/// The web's waiting, played with the core's decisions.
struct Gate<'a> {
    m: &'a AppModel,
    t: f64,
    active: Value,
    passes: HashMap<String, Pass>,
    pieces: Vec<Piece>,
    waiters: Vec<usize>,
    sleeps: Vec<(u64, f64, usize)>,
    next_sleep: u64,
    calls: Vec<Value>,
    resolved: Vec<String>,
}

fn n(v: f64) -> Value {
    aregoland_core::jsv::jv::num_value(v)
}

impl Gate<'_> {
    fn higher(&self, rank: &Value) -> bool {
        ask(self.m, "higher", json!({ "rank": rank, "active": self.active })) == json!(true)
    }

    /// The `while (higher busy)` loop of one piece: nap again, or go.
    fn look(&mut self, i: usize) {
        let pass = &self.passes[&self.pieces[i].pass];
        let rank = pass.rank.clone();
        let dir = pass.dir.clone();
        if self.higher(&rank) {
            let nap = ask(self.m, "nap", json!({ "until": n(self.pieces[i].until), "now": n(self.t) }));
            if let Some(ms) = nap.as_f64() {
                self.waiters.push(i);
                let id = self.next_sleep;
                self.next_sleep += 1;
                self.calls.push(json!(["sleep", nap]));
                self.sleeps.push((id, self.t + ms, i));
                self.pieces[i].sleep = Some(id);
                return;
            }
        }
        self.pieces[i].sleep = None;
        self.calls.push(json!(["take", dir, n(self.pieces[i].bytes.max(0.0))]));
        self.resolved.push(self.pieces[i].label.clone());
    }

    fn bytes(&mut self, pass: &str, bytes: f64, label: String) {
        let i = self.pieces.len();
        self.pieces.push(Piece { label: label.clone(), pass: pass.into(), bytes, until: 0.0, sleep: None });
        let p = &self.passes[pass];
        if p.finished {
            self.resolved.push(label);
            return;
        }
        let rank = p.rank.clone();
        if self.higher(&rank) {
            self.pieces[i].until = ask(self.m, "deadline", json!({ "now": n(self.t) })).as_f64().unwrap();
        }
        self.look(i);
    }

    fn done(&mut self, pass: &str) {
        let p = self.passes.get_mut(pass).unwrap();
        if p.finished {
            return;
        }
        p.finished = true;
        let rank = p.rank.clone();
        let r = ask(self.m, "leave", json!({ "rank": rank, "active": self.active }));
        self.active = r["active"].clone();
        if r["wake"] == json!(true) {
            for i in std::mem::take(&mut self.waiters) {
                self.look(i);
            }
        }
    }

    fn advance(&mut self, ms: f64) {
        let target = self.t + ms;
        loop {
            let mut next: Option<usize> = None;
            for (k, s) in self.sleeps.iter().enumerate() {
                if s.1 <= target && next.is_none_or(|j| s.1 < self.sleeps[j].1) {
                    next = Some(k);
                }
            }
            let Some(k) = next else { break };
            let (id, at, i) = self.sleeps.remove(k);
            self.t = at;
            if self.pieces[i].sleep == Some(id) {
                // the nap won the race: its wake promise leaves the list.
                self.waiters.retain(|w| *w != i);
                self.look(i);
            }
        }
        self.t = target;
    }
}

fn scenario(m: &AppModel, w: &Value, name: &str) -> Value {
    let mut prio: HashMap<String, String> = [
        ("menschen", "sofort"),
        ("community", "sofort"),
        ("kreis", "normal"),
        ("cloud", "hintergrund"),
        ("sicherung", "hintergrund"),
        ("nest", "hintergrund"),
    ]
    .into_iter()
    .map(|(k, v)| (k.into(), v.into()))
    .collect();
    let mut rate = w["rate"].clone();
    let or0 = |r: &Value| if r.is_null() { json!(0) } else { r.clone() };
    let mut g = Gate {
        m,
        t: 1_000_000.0,
        active: json!([0, 0, 0]),
        passes: HashMap::new(),
        pieces: Vec::new(),
        waiters: Vec::new(),
        sleeps: Vec::new(),
        next_sleep: 0,
        calls: Vec::new(),
        resolved: Vec::new(),
    };
    let mut out = vec![json!(["start", [["bucket", "send", or0(&rate)], ["bucket", "receive", or0(&rate)]]])];
    let mut piece = 0;
    for op in w["ops"].as_array().unwrap() {
        g.calls.clear();
        g.resolved.clear();
        let kind = op[0].as_str().unwrap();
        match kind {
            "enter" => {
                let r = ask(m, "enter", json!({ "priority": prio[op[2].as_str().unwrap()], "active": g.active }));
                g.active = r["active"].clone();
                g.passes.insert(op[1].as_str().unwrap().into(), Pass { rank: r["rank"].clone(), dir: op[3].as_str().unwrap().into(), finished: false });
            }
            "bytes" => {
                let label = format!("{}#{piece}", op[1].as_str().unwrap());
                piece += 1;
                g.bytes(op[1].as_str().unwrap(), op[2].as_f64().unwrap(), label);
            }
            "done" => g.done(op[1].as_str().unwrap()),
            "advance" => g.advance(op[1].as_f64().unwrap()),
            "count" => {
                let counts: Vec<Value> = ["sofort", "normal", "hintergrund"]
                    .iter()
                    .map(|p| {
                        let r = ask(m, "rank", json!({ "priority": p })).as_u64().unwrap() as usize;
                        g.active[r].clone()
                    })
                    .collect();
                out.push(json!(["count", counts]));
            }
            "refresh" => {
                g.calls.push(json!(["setRate", "send", or0(&rate)]));
                g.calls.push(json!(["setRate", "receive", or0(&rate)]));
            }
            "choose" => {
                prio.insert(op[1].as_str().unwrap().into(), op[2].as_str().unwrap().into());
            }
            "rate" => rate = op[1].clone(),
            other => panic!("{name}: unknown op {other}"),
        }
        out.push(json!([kind, n(g.t), g.resolved, g.calls]));
    }
    Value::Array(out)
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 500);
    let m = core();
    let mut seen = std::collections::BTreeMap::<String, usize>::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        let args = parse(&s["args"]);
        let w = parse(&s["world"]);
        let want = parse(&s["ret"]);
        let want_calls = parse(&s["calls"]);
        let mut calls: Vec<Value> = Vec::new();
        let prio_raw = w["stored"]["prio"].clone();
        let rate_raw = w["stored"]["rate"].clone();
        let got = match f {
            "priority" => {
                calls.push(json!(["read", "prio"]));
                ask(&m, "priority", json!({ "raw": prio_raw, "kind": arg(&args, 0) }))
            }
            "priorities" => {
                calls.push(json!(["read", "prio"]));
                ask(&m, "priorities", json!({ "raw": prio_raw }))
            }
            "setPriority" => {
                calls.push(json!(["read", "prio"]));
                let r = ask(&m, "setPriority", json!({ "raw": prio_raw, "kind": arg(&args, 0), "priority": arg(&args, 1) }));
                store_or_drop("prio", &r["write"], &mut calls);
                announce(&mut calls);
                Value::Null
            }
            "rate" => {
                calls.push(json!(["read", "rate"]));
                ask(&m, "rate", json!({ "raw": rate_raw }))
            }
            "setRate" => {
                let r = ask(&m, "setRate", json!({ "bytesPerSec": arg(&args, 0) }));
                store_or_drop("rate", &r["write"], &mut calls);
                announce(&mut calls);
                Value::Null
            }
            "gate" => scenario(&m, &w, name),
            other => panic!("{name}: unknown fn {other}"),
        };
        assert_eq!(js(got), js(want), "{name}");
        assert_eq!(js(Value::Array(calls)), js(want_calls), "{name}: what was done around the gate");
        *seen.entry(f.to_string()).or_default() += 1;
    }
    assert_eq!(seen.len(), 6, "{seen:?}");
}
