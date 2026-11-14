//! Card 0's part `delivery`, the wake-back (4454aw), against the web app's own
//! run (`vectors/wake-back.json`, writer `scripts/native-shared/vectors/wake-back.ts`):
//! every step replayed through the JSON face as `delivery-wake.ts` now drives
//! it — the same clock, the module's timers run in the same order, the
//! wake-up's answers applied once the step's turn is over, „gedrosselt" where
//! the web's wake-up made no server call — must make the web's server calls,
//! write the web's diagnostic lines, arm the web's timers and name the web's
//! rooms.

use std::collections::BTreeMap;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/wake-back.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// A number as JavaScript writes it: whole ones without a fraction.
fn n(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() < 9e15 { json!(x as i64) } else { json!(x) }
}

fn parse(v: Value) -> Value {
    match v {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other}"),
    }
}

#[derive(Clone)]
enum Fire {
    Drain,
    Send(String, u64),
}

struct Timer {
    id: u64,
    at: f64,
    fire: Fire,
}

/// What a step leaves behind for the comparison.
#[derive(Default)]
struct Seen {
    calls: Vec<Value>,
    lines: Vec<String>,
    armed: Vec<Value>,
}

struct Page {
    m: AppModel,
    me: String,
    blocked: Vec<String>,
    clock: f64,
    identity: bool,
    timers: Vec<Timer>,
    next_timer: u64,
    drain_timer: Option<u64>,
    reached: BTreeMap<u64, String>,
    flags: BTreeMap<String, bool>,
    answers: BTreeMap<String, Vec<Value>>,
    /// The server calls the web made in this step, in order (consumed per send).
    web_calls: Vec<(String, f64)>,
    /// Answers that come back once the turn is over: (peer, id, attempt, result).
    owed: Vec<(String, u64, u64, String)>,
    seen: Seen,
}

impl Page {
    fn ask(&self, q: Value) -> Value {
        parse(self.m.query(Card::App, json!({ "delivery": q })).unwrap())
    }
    fn act(&mut self, a: Value) -> Value {
        parse(self.m.act(Card::App, json!({ "delivery": a })).unwrap())
    }
    fn short(&self, id: &str) -> String {
        match self.m.query(Card::App, json!({ "diag": { "q": "shortId", "id": id } })).unwrap() {
            Value::String(s) => serde_json::from_str::<String>(&s).unwrap_or(s),
            other => panic!("{other}"),
        }
    }
    fn timer(&mut self, ms: f64, fire: Fire) -> u64 {
        let id = self.next_timer;
        self.next_timer += 1;
        self.timers.push(Timer { id, at: self.clock + ms, fire });
        self.seen.armed.push(n(ms));
        id
    }
    fn arm(&mut self, arm: &Value) {
        let Some(ms) = arm.get("ms").and_then(Value::as_f64) else { return };
        if let Some(old) = self.drain_timer.take() {
            self.timers.retain(|t| t.id != old);
        }
        self.drain_timer = Some(self.timer(ms, Fire::Drain));
    }
    fn line(&mut self, ev: &str, detail: String) {
        self.seen.lines.push(format!("{ev} | {detail}"));
    }

    fn request(&mut self, room: &str, delay: f64, flag: Option<String>) {
        if room.is_empty() || !room.contains(':') || !self.identity {
            return;
        }
        let peer = self.ask(json!({ "q": "wakePeerOf", "room": room, "me": self.me }));
        let Some(peer) = peer.as_str().map(str::to_string) else { return };
        if peer == self.me {
            return;
        }
        let blocked = self.blocked.contains(&peer);
        let go = self.act(json!({ "op": "wbRequest", "peer": peer, "room": room, "blocked": blocked, "now": self.clock, "delayMs": delay }));
        let Some(id) = go["id"].as_u64() else { return };
        if let Some(f) = flag {
            self.reached.insert(id, f);
        }
        if go["go"] == "later" {
            self.timer(go["ms"].as_f64().unwrap(), Fire::Send(peer, id));
        } else {
            self.send(&peer, id);
        }
    }

    fn send(&mut self, peer: &str, id: u64) {
        let reached = self.reached.get(&id).map(|f| self.flags.get(f).copied().unwrap_or(false)).unwrap_or(false);
        let step = self.act(json!({ "op": "wbSend", "peer": peer, "id": id, "now": self.clock, "me": self.identity, "reached": reached }));
        let room = step["room"].as_str().unwrap_or("").to_string();
        match step["do"].as_str().unwrap() {
            "none" => return,
            "drop" => {
                let d = format!("room={} ergebnis={} versuche={}", self.short(&room), step["why"].as_str().unwrap(), step["attempts"]);
                self.line("Rück-Weckruf aufgegeben", d);
                self.arm(&step["arm"]);
                return;
            }
            "reached" => {
                let d = format!("room={}", self.short(&room));
                self.line("Rück-Weckruf entfällt (Leitung steht)", d);
                self.arm(&step["arm"]);
                return;
            }
            _ => {}
        }
        if let Some(n) = step["unanswered"].as_u64() {
            let d = format!("room={} versuch={n}", self.short(&room));
            self.line("Rück-Weckruf ohne Antwort", d);
        }
        let attempt = step["attempt"].as_u64().unwrap();
        let d = format!("room={} versuch={attempt}", self.short(&room));
        self.line("Rück-Weckruf (ich bin wach)", d);
        // The wake-up call: a server call when the web made one now, else its own block.
        let result = match self.web_calls.iter().position(|(t, at)| t == peer && *at == self.clock) {
            Some(i) => {
                self.web_calls.remove(i);
                self.seen.calls.push(json!({ "target": peer, "kind": "deliver", "at": n(self.clock) }));
                let a = self.answers.get_mut(peer).and_then(|q| (!q.is_empty()).then(|| q.remove(0))).unwrap_or(json!(200));
                match a {
                    Value::String(s) if s == "throw" => Some("Netzfehler".to_string()),
                    Value::String(s) if s == "hang" => None,
                    n => Some(n.to_string()),
                }
            }
            None => Some("gedrosselt".to_string()),
        };
        if let Some(r) = result {
            self.owed.push((peer.to_string(), id, attempt, r));
        }
        let arm = self.act(json!({ "op": "wbArm", "now": self.clock }));
        self.arm(&arm["arm"]);
    }

    fn result(&mut self, peer: &str, id: u64, attempt: u64, result: &str) {
        let step = self.act(json!({ "op": "wbResult", "peer": peer, "id": id, "attempt": attempt, "result": result, "now": self.clock }));
        let room = step["room"].as_str().unwrap_or("").to_string();
        match step["do"].as_str().unwrap() {
            "none" => return,
            "drop" => {
                let d = format!("room={} ergebnis={result} versuche={}", self.short(&room), step["attempts"]);
                self.line("Rück-Weckruf aufgegeben", d);
            }
            "retry" => {
                let d = format!("room={} ergebnis={result} versuch={}", self.short(&room), step["attempts"]);
                self.line("Rück-Weckruf abgewiesen, wird wiederholt", d);
            }
            _ => {}
        }
        self.arm(&step["arm"]);
    }

    /// The turn is over: the wake-up calls answer (in the order they were made).
    fn settle(&mut self) {
        while !self.owed.is_empty() {
            let (peer, id, attempt, r) = self.owed.remove(0);
            self.result(&peer, id, attempt, &r);
        }
    }

    fn fire(&mut self, t: Timer) {
        match t.fire {
            Fire::Drain => {
                self.drain_timer = None;
                let due = self.act(json!({ "op": "wbDrain", "now": self.clock }));
                match (due["peer"].as_str(), due["id"].as_u64()) {
                    (Some(peer), Some(id)) => {
                        let peer = peer.to_string();
                        self.send(&peer, id);
                        let arm = self.act(json!({ "op": "wbArm", "now": self.clock }));
                        self.arm(&arm["arm"]);
                    }
                    _ => self.arm(&due["arm"]),
                }
            }
            Fire::Send(peer, id) => self.send(&peer, id),
        }
        self.settle();
    }

    fn advance(&mut self, by: f64) {
        let until = self.clock + by;
        loop {
            let next = self.timers.iter().enumerate().filter(|(_, t)| t.at <= until).min_by(|a, b| a.1.at.partial_cmp(&b.1.at).unwrap().then(a.1.id.cmp(&b.1.id))).map(|(i, _)| i);
            let Some(i) = next else { break };
            let t = self.timers.remove(i);
            if self.drain_timer == Some(t.id) {
                self.drain_timer = None;
            }
            self.clock = t.at;
            self.fire(t);
        }
        self.clock = until;
    }

    fn candidates(&self, named: Option<&str>, chat_rooms: &[Value]) -> Value {
        let mut rooms = vec![];
        for r in chat_rooms {
            match r.as_str() {
                Some(room) => {
                    let peer = if room.contains(':') { self.ask(json!({ "q": "wakePeerOf", "room": room, "me": self.me })) } else { Value::Null };
                    let blocked = peer.as_str().is_some_and(|p| self.blocked.iter().any(|b| b == p));
                    rooms.push(json!({ "room": room, "blocked": blocked }));
                }
                None => rooms.push(json!({ "room": null, "blocked": false })),
            }
        }
        self.ask(json!({ "q": "wakeCandidates", "rooms": rooms, "named": named }))
    }

    /// `resolveWakeupRoom` as the adapter drives it (`blind`: the room the token names).
    fn resolve(&mut self, routing: &Value, blind: Option<&str>, chat_rooms: &[Value]) -> String {
        if !routing.is_object() || !self.identity {
            return String::new();
        }
        let nonce = routing["rn"].as_str();
        if let Some(n) = nonce {
            if self.act(json!({ "op": "wbNonce", "nonce": n })) == json!(true) {
                return String::new();
            }
        }
        let named = routing["room"].as_str().filter(|r| !r.is_empty());
        let c = self.candidates(named, chat_rooms);
        let room = if named.is_some() {
            c["room"].as_str().unwrap().to_string()
        } else if nonce.is_some() && routing["rt"].is_string() {
            blind.filter(|b| c["candidates"].as_array().unwrap().iter().any(|x| x == b)).unwrap_or("").to_string()
        } else {
            String::new()
        };
        if let (false, Some(n)) = (room.is_empty(), nonce) {
            self.act(json!({ "op": "wbNonceDone", "nonce": n }));
        }
        room
    }
}

#[test]
fn every_step_as_the_web_woke_back() {
    let v = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let blocked: Vec<String> = v["world"]["blocked"].as_array().unwrap().iter().map(|b| b.as_str().unwrap().to_string()).collect();
    let chat_rooms = v["world"]["chatRooms"].as_array().unwrap().clone();
    let first = v["steps"][0]["now"].as_f64().unwrap();
    let mut p = Page {
        m,
        me: v["me"].as_str().unwrap().to_string(),
        blocked,
        clock: first,
        identity: true,
        timers: vec![],
        next_timer: 1,
        drain_timer: None,
        reached: BTreeMap::new(),
        flags: BTreeMap::new(),
        answers: BTreeMap::new(),
        web_calls: vec![],
        owed: vec![],
        seen: Seen::default(),
    };
    for (i, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let a: Value = serde_json::from_str(step["args"].as_str().unwrap()).unwrap();
        let op = a["op"].as_str().unwrap();
        p.seen = Seen::default();
        p.web_calls = step["calls"].as_array().unwrap().iter().map(|c| (c["target"].as_str().unwrap().to_string(), c["at"].as_f64().unwrap())).collect();
        let mut result = Value::Null;
        match op {
            "answers" => {
                for (peer, list) in a["set"].as_object().unwrap() {
                    p.answers.insert(peer.clone(), list.as_array().unwrap().clone());
                }
            }
            "req" => {
                p.request(a["room"].as_str().unwrap(), a["delayMs"].as_f64().unwrap_or(0.0), a["reached"].as_str().map(str::to_string));
                p.settle();
            }
            "reach" => {
                p.flags.insert(a["flag"].as_str().unwrap().to_string(), a["value"].as_bool().unwrap());
            }
            "advance" => p.advance(a["by"].as_f64().unwrap()),
            "pace" => {
                p.act(json!({ "op": "wbPace", "spacing": a["spacing"], "perPeer": a["perPeer"], "block": a.get("block"), "grace": a.get("grace") }));
            }
            "reset" => {
                p.act(json!({ "op": "wbReset" }));
                p.timers.clear();
                p.drain_timer = None;
                p.reached.clear();
            }
            "identity" => p.identity = a["on"].as_bool().unwrap(),
            "should" => {
                let r = &a["routing"];
                result = p.ask(json!({ "q": "wakeRouting", "kind": r.get("kind").filter(|k| k.is_string()), "replayed": r.get("replayed").is_some_and(|x| x == true) }));
            }
            "resolve" => {
                let routing = a["routing"].clone();
                let blind = a["blind"].as_str();
                if a["twice"] == true {
                    let x = p.resolve(&routing, blind, &chat_rooms);
                    // The second copy waits for the first: handled when it named a room, else tried again.
                    let y = if x.is_empty() { p.resolve(&routing, blind, &chat_rooms) } else { String::new() };
                    result = json!([x, y]);
                } else {
                    result = json!(p.resolve(&routing, blind, &chat_rooms));
                }
            }
            other => panic!("unknown op {other}"),
        }
        let at = format!("step {i} ({op})");
        assert_eq!(n(p.clock), step["now"], "{at}: clock");
        assert_eq!(result, step["result"], "{at}: result");
        assert_eq!(json!(p.seen.calls), step["calls"], "{at}: server calls");
        assert_eq!(json!(p.seen.lines), step["lines"], "{at}: diagnostic lines");
        assert_eq!(json!(p.seen.armed), step["armed"], "{at}: timers armed");
        assert_eq!(json!(p.timers.len()), step["timers"], "{at}: timers waiting");
    }
}
