//! The call fan-out against the web app's vectors (fan-out.json, 4932f;
//! writer `scripts/native-shared/vectors/fan-out.ts`, written from
//! `call-orchestrator.ts` before it ran on the core). Each step is one
//! scenario of operations; this test drives a stand-in of the adapter — the
//! orchestrator's managers, callbacks and order of steps, with the writer's
//! fake managers (their state callbacks fire at once, so a hang-up inside a
//! promotion re-enters) — and asks card App's part `fanout` for every
//! decision. After every operation the callbacks heard, the manager calls
//! made and the orchestrator's face must be the web's, byte for byte. The
//! peer id of a manager made for an incoming room is card App's `names`
//! answer; the replay takes it from the web's trace.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/fan-out.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

struct Fake {
    room: String,
    state: String,
    typ: String,
    ringing: bool,
    lost: Option<Value>,
    attached: bool,
}

struct O<'a> {
    m: &'a AppModel,
    managers: Vec<Fake>,
    primary: Option<String>,
    provisional: Option<String>,
    local: Option<String>,
    peer: Option<String>,
    typ: String,
    last: String,
    lost: Option<Value>,
    last_ringing: bool,
    gen: u32,
    cbs: bool,
    log: Vec<Value>,
    targets: Vec<(String, String)>,
    /// A start waiting for its shared microphone: its generation, type and own rooms.
    pending: Option<(u32, String, Vec<String>)>,
}

fn opt(v: &Option<String>) -> Value {
    v.as_ref().map_or(Value::Null, |s| json!(s))
}

impl<'a> O<'a> {
    fn ask(&self, q: &str, a: Value) -> Value {
        self.m.query(Card::App, json!({ "fanout": { "q": q, "a": a.to_string() } })).unwrap()
    }
    fn idx(&self, room: &str) -> Option<usize> {
        self.managers.iter().position(|f| f.room == room)
    }
    fn keys(&self) -> Vec<String> {
        self.managers.iter().map(|f| f.room.clone()).collect()
    }
    fn effective(&self) -> Option<String> {
        self.ask("effective", json!({ "primary": opt(&self.primary), "provisional": opt(&self.provisional) })).as_str().map(str::to_string)
    }
    fn heard(&mut self, v: Value) {
        if self.cbs {
            self.log.push(v);
        }
    }
    fn emit_rooms(&mut self) {
        let r = self.ask("rooms", json!({ "primary": opt(&self.primary), "rooms": self.keys() }));
        self.log.push(json!(["rooms", r]));
    }
    fn emit_ringing(&mut self) {
        let flags: Vec<bool> = self.managers.iter().map(|f| f.ringing).collect();
        let r = self.ask("ringing", json!({ "flags": flags, "last": self.last_ringing }));
        if r["emit"] == json!(true) {
            self.last_ringing = r["ringing"] == json!(true);
            let b = self.last_ringing;
            self.heard(json!(["peerRinging", b]));
        }
    }
    fn surface(&mut self, state: &str, typ: &str) {
        self.typ = typ.to_string();
        let how = self.ask("surface", json!({ "state": state, "last": self.last }));
        if how["emit"] != json!(true) {
            return;
        }
        self.last = state.to_string();
        self.heard(json!(["state", state, typ]));
        if how["clear"] == json!(true) {
            self.heard(json!(["streams", null, null]));
            self.heard(json!(["screen", null, null]));
        }
    }
    fn destroy_at(&mut self, i: usize) {
        self.managers[i].attached = false;
        let r = self.managers[i].room.clone();
        self.log.push(json!(["destroy", r]));
    }
    fn cleanup_all(&mut self) {
        for i in 0..self.managers.len() {
            self.destroy_at(i);
        }
        self.managers.clear();
        self.primary = None;
        self.provisional = None;
        self.emit_rooms();
        self.emit_ringing();
    }
    /// A fake's `set(state)`: its state callback fires at once.
    fn set(&mut self, room: &str, state: &str) {
        let Some(i) = self.idx(room) else { return };
        self.managers[i].state = state.to_string();
        if self.managers[i].attached {
            self.recompute();
        }
    }
    fn fake_hangup(&mut self, room: &str) {
        self.log.push(json!(["hangup", room]));
        if self.idx(room).is_some_and(|i| self.managers[i].state != "idle") {
            self.set(room, "idle");
        }
    }
    fn promote(&mut self, winner: &str) {
        self.primary = Some(winner.to_string());
        let others: Vec<String> = serde_json::from_value(self.ask("others", json!({ "winner": winner, "rooms": self.keys() }))).unwrap();
        for room in self.keys() {
            if !others.contains(&room) {
                continue;
            }
            self.fake_hangup(&room);
            // `detachAndDestroy(m)` and `managers.delete(room)`, whatever a re-entrant step left.
            self.log.push(json!(["destroy", room]));
            if let Some(i) = self.idx(&room) {
                self.managers[i].attached = false;
                self.managers.remove(i);
            }
        }
        self.emit_rooms();
        if self.idx(winner).is_some() {
            self.heard(json!(["streams", format!("L:{winner}"), format!("R:{winner}")]));
        }
    }
    fn recompute(&mut self) {
        let rows: Vec<Value> = self.managers.iter().map(|f| json!({ "room": f.room, "state": f.state })).collect();
        let plan = self.ask("recompute", json!({ "primary": opt(&self.primary), "rows": rows, "last": self.last }));
        let typ = self.typ.clone();
        match plan["v"].as_str().unwrap() {
            "empty" => {
                if plan["endFirst"] == json!(true) {
                    self.surface("ended", &typ);
                    self.surface("idle", &typ);
                }
                self.primary = None;
                self.provisional = None;
            }
            "primary" => {
                let p = self.primary.clone().and_then(|r| self.idx(&r));
                let idle = plan["idle"] == json!(true);
                if idle {
                    self.lost = p.and_then(|i| self.managers[i].lost.clone());
                }
                let t = match p {
                    Some(i) if plan["own"] != json!(true) => self.managers[i].typ.clone(),
                    _ => typ,
                };
                self.surface(plan["state"].as_str().unwrap(), &t);
                if idle {
                    self.cleanup_all();
                }
            }
            "promote" => {
                let room = plan["room"].as_str().unwrap().to_string();
                self.promote(&room);
                if let Some(i) = self.idx(&room) {
                    let (s, t) = (self.managers[i].state.clone(), self.managers[i].typ.clone());
                    self.surface(&s, &t);
                }
            }
            "incoming" => {
                let room = plan["room"].as_str().unwrap().to_string();
                self.primary = Some(room.clone());
                self.provisional = Some(room.clone());
                let t = self.managers[self.idx(&room).unwrap()].typ.clone();
                self.surface("incoming", &t);
            }
            "ringing" => self.surface("ringing", &typ),
            "over" => {
                if plan["endFirst"] == json!(true) {
                    self.surface("ended", &typ);
                    self.surface("idle", &typ);
                }
                self.cleanup_all();
            }
            "wait" => {}
            other => panic!("plan {other}"),
        }
    }
    fn create(&mut self, room: &str, peer: &str) {
        if self.local.is_some() {
            self.log.push(json!(["manager", peer]));
        }
        let f = Fake { room: room.into(), state: "idle".into(), typ: "audio".into(), ringing: false, lost: None, attached: true };
        match self.idx(room) {
            Some(i) => self.managers[i] = f,
            None => self.managers.push(f),
        }
    }
    fn own_end(&mut self, why: &str) {
        if self.ask("ownEnd", json!({ "last": self.last, "count": self.managers.len() })) == json!(true) {
            let line = format!("{why} (state={})", self.last);
            self.log.push(json!(["trail", "Anruf hier beendet", line]));
        }
    }
    fn start(&mut self, typ: &str) {
        let g = self.ask("start", json!({ "count": self.managers.len(), "local": opt(&self.local), "peer": opt(&self.peer), "rooms": [] }));
        if g["v"] != json!("go") {
            return;
        }
        self.typ = typ.to_string();
        self.gen += 1;
        let gen = self.gen;
        let rooms: Vec<String> = self.targets.iter().map(|t| t.0.clone()).collect();
        self.log.push(json!(["connect", rooms]));
        let plan = self.ask("start", json!({ "count": 0, "local": opt(&self.local), "peer": opt(&self.peer), "rooms": rooms }));
        self.provisional = plan["shown"].as_str().map(str::to_string);
        for (room, dev) in self.targets.clone() {
            self.create(&room, &dev);
        }
        self.emit_rooms();
        if plan["share"] == json!(true) {
            self.log.push(json!(["route", true]));
            self.log.push(json!(["acquire", typ]));
            self.pending = Some((gen, typ.to_string(), rooms));
        } else {
            self.go_on(gen, typ, &rooms, false);
        }
    }
    fn go_on(&mut self, gen: u32, typ: &str, rooms: &[String], shared: bool) {
        if self.gen != gen {
            if shared {
                self.log.push(json!(["stopTrack", "shared"]));
            }
            for r in rooms {
                if let Some(i) = self.idx(r) {
                    if self.managers[i].attached {
                        self.destroy_at(i);
                        self.managers.remove(i);
                    }
                }
            }
            if self.ask("cancelLeft", json!({ "count": self.managers.len() }))["routeOff"] == json!(true) {
                self.log.push(json!(["route", false]));
                self.recompute();
            }
            return;
        }
        for (i, r) in rooms.iter().enumerate() {
            if self.idx(r).is_none() {
                if self.ask("media", json!({ "index": i, "present": false, "shared": shared })) == json!("stopOriginal") {
                    self.log.push(json!(["stopTrack", "shared"]));
                }
                continue;
            }
            let way = self.ask("media", json!({ "index": i, "present": true, "shared": shared }));
            let tag = match way.as_str().unwrap() {
                "original" if shared => json!("shared"),
                "clone" if shared => json!("clone"),
                _ => Value::Null,
            };
            self.log.push(json!(["startCall", r, typ, tag]));
            let k = self.idx(r).unwrap();
            self.managers[k].typ = typ.to_string();
            self.set(r, "ringing");
        }
        self.recompute();
    }
    fn after(&self) -> Value {
        json!({ "state": self.last, "type": self.typ, "room": opt(&self.effective()), "ringing": self.last_ringing, "lost": self.lost })
    }
}

#[test]
fn every_scenario_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 18);
    let m = core();
    for st in steps {
        let name = st["name"].as_str().unwrap();
        let targets: Vec<(String, String)> = serde_json::from_str(st["targets"].as_str().unwrap()).unwrap();
        let trace: Vec<Value> = serde_json::from_str(st["trace"].as_str().unwrap()).unwrap();
        let mut o = O {
            m: &m, managers: Vec::new(), primary: None, provisional: None, local: None, peer: None, typ: "audio".into(), last: "idle".into(),
            lost: None, last_ringing: false, gen: 0, cbs: true, log: Vec::new(), targets, pending: None,
        };
        for t in &trace {
            o.log.clear();
            let op = t["op"].as_array().unwrap();
            let s = |i: usize| op.get(i).and_then(Value::as_str).unwrap_or("").to_string();
            match op[0].as_str().unwrap() {
                "ids" => {
                    o.local = Some(s(1));
                    o.peer = Some(s(2));
                }
                "start" => o.start(&s(1)),
                "grant" | "deny" | "settle" => {
                    if let Some((gen, typ, rooms)) = o.pending.take() {
                        let shared = op[0] == json!("grant");
                        o.go_on(gen, &typ, &rooms, shared);
                    }
                }
                "state" => o.set(&s(1), &s(2)),
                "lost" => {
                    if let Some(i) = o.idx(&s(1)) {
                        o.managers[i].lost = Some(op[2].clone());
                    }
                }
                "ring" => {
                    if let Some(i) = o.idx(&s(1)) {
                        o.managers[i].ringing = op[2] == json!(true);
                        if o.managers[i].attached {
                            o.emit_ringing();
                        }
                    }
                }
                "streams" => {
                    let r = s(1);
                    if o.idx(&r).is_some_and(|i| o.managers[i].attached) && Some(r.clone()) == o.effective() {
                        o.heard(json!(["streams", format!("L:{r}"), format!("R:{r}")]));
                    }
                }
                "accepted" => {
                    let r = s(1);
                    if o.idx(&r).is_some_and(|i| o.managers[i].attached) {
                        o.heard(json!(["accepted", r]));
                    }
                }
                "signal" => {
                    let (room, action) = (s(1), s(2));
                    if o.idx(&room).is_none() {
                        if o.ask("opens", json!({ "action": action })) != json!(true) {
                            assert_eq!(Value::Array(o.log.clone()), t["heard"], "{name}: {op:?}");
                            assert_eq!(o.after(), t["after"], "{name}: {op:?} after");
                            continue;
                        }
                        // The peer id is card App's `names` answer: as the web's trace has it.
                        let peer = t["heard"].as_array().unwrap().iter().find(|h| h[0] == json!("manager")).map(|h| h[1].as_str().unwrap().to_string()).unwrap_or(room.clone());
                        o.create(&room, &peer);
                        let keep = o.ask("keepOr", json!({ "current": opt(&o.provisional), "room": room }));
                        o.provisional = keep.as_str().map(str::to_string);
                        o.emit_rooms();
                    }
                    o.log.push(json!(["signal", room, action]));
                    if action == "offer" {
                        let i = o.idx(&room).unwrap();
                        o.managers[i].typ = op.get(3).and_then(Value::as_str).unwrap_or("audio").to_string();
                        o.set(&room, "incoming");
                    }
                    if action == "hangup" {
                        o.set(&room, "idle");
                    }
                    o.recompute();
                }
                "accept" => {
                    if let Some(r) = o.effective().filter(|r| o.idx(r).is_some()) {
                        o.log.push(json!(["accept", r]));
                        o.set(&r, "connecting");
                    }
                    o.recompute();
                }
                "hangup" => {
                    let why = if op.len() > 1 { s(1) } else { "Auflegen".into() };
                    o.own_end(&why);
                    o.gen += 1;
                    let mut visited: Vec<String> = Vec::new();
                    while let Some(r) = o.keys().into_iter().find(|r| !visited.contains(r)) {
                        visited.push(r.clone());
                        o.fake_hangup(&r);
                    }
                    o.recompute();
                }
                "reject" => {
                    if let Some(r) = o.effective().filter(|r| o.idx(r).is_some()) {
                        o.log.push(json!(["reject", r]));
                        o.set(&r, "idle");
                    }
                    o.recompute();
                }
                "pending" => {
                    let mut a = json!({ "rooms": o.keys() });
                    if op.len() > 1 {
                        a["room"] = op[1].clone();
                    }
                    for r in o.ask("pendingRooms", a).as_array().unwrap().clone() {
                        if o.idx(r.as_str().unwrap()).is_some() {
                            o.log.push(json!(["pending", r]));
                        }
                    }
                }
                "destroy" => {
                    o.own_end("Chat geschlossen");
                    o.gen += 1;
                    for i in 0..o.managers.len() {
                        o.destroy_at(i);
                    }
                    o.managers.clear();
                    o.primary = None;
                    o.provisional = None;
                    o.emit_rooms();
                    o.emit_ringing();
                    o.cbs = false;
                }
                other => panic!("{name}: op {other}"),
            }
            assert_eq!(Value::Array(o.log.clone()), t["heard"], "{name}: {op:?}");
            assert_eq!(o.after(), t["after"], "{name}: {op:?} after");
        }
    }
}
