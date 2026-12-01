//! Card 0's part `delivery`, the resend wake (4454ax), against the web app's
//! own run (`vectors/resend-wake.json`, writer
//! `scripts/native-shared/vectors/resend-wake.ts`): every step replayed through
//! the JSON face as `resend-wake.ts` now drives it — the same clock and timers,
//! the same scripted readings and knock answers — must knock the web's targets
//! at the web's times, set and clear the web's timers and store the web's
//! counts, byte for byte.

use std::collections::BTreeMap;
use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::transport::delivery::json::{js, Json};
use aregoland_core::transport::delivery::resend_wake::{RESEND_BACKOFF_FIRST_MS, RESEND_BACKOFF_MAX_MS, RESEND_COUNT_KEEP_MS, RESEND_KNOCKS_PER_ABSENCE, RESEND_SWEEP_MS, RESEND_WAKE_PER_MINUTE};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/resend-wake.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn n(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() < 9e15 { json!(x as i64) } else { json!(x) }
}

/// The answer as the core wrote it (texts kept: the stored counts' member order matters).
fn act_text(m: &mut AppModel, a: Value) -> Json {
    match m.act(Card::App, json!({ "delivery": a })).unwrap() {
        Value::String(s) => js::parse(&s).unwrap(),
        other => panic!("{other}"),
    }
}

enum Fire {
    Look(String, String),
    Sweep,
}

struct Timer {
    id: u64,
    at: f64,
    fire: Fire,
}

#[derive(Default)]
struct Seen {
    knocks: Vec<Value>,
    set: Vec<Value>,
    cleared: u64,
    saved: Vec<String>,
}

#[derive(Default)]
struct World_ {
    absent: BTreeMap<String, bool>,
    connected: BTreeMap<String, bool>,
    live: BTreeMap<String, bool>,
    due: BTreeMap<String, f64>,
    answers: BTreeMap<String, Vec<String>>,
    waiting: Vec<String>,
}

struct Page {
    m: AppModel,
    id: u64,
    clock: f64,
    timers: Vec<Timer>,
    next: u64,
    targets: BTreeMap<String, u64>,
    sweep: Option<u64>,
    stopped: bool,
    gap: f64,
    first: f64,
    w: World_,
    seen: Seen,
}

fn target_of(room: &str) -> Option<String> {
    room.strip_prefix("me:").map(str::to_string)
}

impl Page {
    fn act(&mut self, a: Value) -> Json {
        act_text(&mut self.m, a)
    }
    fn set_timer(&mut self, ms: f64, fire: Fire) -> u64 {
        let id = self.next;
        self.next += 1;
        self.timers.push(Timer { id, at: self.clock + ms, fire });
        self.seen.set.push(n(ms));
        id
    }
    fn clear_timer(&mut self, id: u64) {
        let k = self.timers.len();
        self.timers.retain(|t| t.id != id);
        if self.timers.len() != k {
            self.seen.cleared += 1;
        }
    }
    fn saves(&mut self, j: &Json) {
        if let Some(Json::Arr(list)) = j.field("saves") {
            for s in list {
                self.seen.saved.push(js::stringify(s));
            }
        }
    }
    fn absent(&self, room: &str) -> bool {
        self.w.absent.get(room).copied().unwrap_or(false)
    }
    fn connected(&self, room: &str) -> bool {
        self.w.connected.get(room).copied().unwrap_or(false)
    }
    fn due(&self, target: &str, now: f64) -> f64 {
        now + self.w.due.get(target).copied().unwrap_or(0.0)
    }
    fn schedule(&mut self, target: &str, room: &str, ms: f64) {
        if self.stopped {
            return;
        }
        if let Some(old) = self.targets.remove(target) {
            self.clear_timer(old);
        }
        let id = self.set_timer(ms.max(0.0), Fire::Look(target.to_string(), room.to_string()));
        self.targets.insert(target.to_string(), id);
    }
    fn consider(&mut self, rooms: &[String]) {
        if self.stopped {
            return;
        }
        let rows: Vec<Value> = rooms
            .iter()
            .map(|r| {
                let t = target_of(r);
                let busy = t.as_ref().is_some_and(|t| self.targets.contains_key(t));
                let absent = t.is_some() && self.absent(r);
                json!({ "room": r, "target": t, "busy": busy, "absent": absent })
            })
            .collect();
        let looks = self.act(json!({ "op": "rwConsider", "id": self.id, "rooms": rows }));
        let Json::Arr(list) = looks else { panic!() };
        for l in list {
            let Json::Arr(p) = l else { panic!() };
            let first = self.first;
            self.schedule(p[0].str().unwrap(), p[1].str().unwrap(), first);
        }
    }
    fn look(&mut self, target: &str, room: &str) {
        self.targets.remove(target);
        if self.stopped {
            return;
        }
        let now = self.clock;
        let (connected, absent) = (self.connected(room), self.absent(room));
        let t = self.act(json!({ "op": "rwTick", "id": self.id, "target": target, "now": now, "connected": connected, "absent": absent }));
        self.saves(&t);
        if t.field("do").and_then(Json::str) != Some("live") {
            return;
        }
        let live = self.w.live.get(target).copied().unwrap_or(false);
        let next_due = if live { self.due(target, now) } else { now };
        let s = self.act(json!({ "op": "rwLive", "id": self.id, "target": target, "room": room, "now": now, "live": live, "nextDue": next_due }));
        self.saves(&s);
        match s.field("do").and_then(Json::str) {
            Some("again") => {
                let ms = s.field("ms").and_then(Json::num).unwrap();
                self.schedule(target, room, ms);
                return;
            }
            Some("knock") => {}
            _ => return,
        }
        let nth = s.field("nth").and_then(Json::num).unwrap();
        self.seen.knocks.push(json!({ "target": target, "nth": n(nth), "at": n(self.clock) }));
        let answer = self.w.answers.get_mut(target).and_then(|q| (!q.is_empty()).then(|| q.remove(0))).unwrap_or_else(|| "200".to_string());
        let after = self.clock;
        let next_due = self.due(target, after);
        let k = self.act(json!({ "op": "rwKnocked", "id": self.id, "target": target, "nth": nth, "answer": answer, "after": after, "gap": self.gap, "nextDue": next_due }));
        self.saves(&k);
        self.schedule(target, room, k.field("ms").and_then(Json::num).unwrap());
    }
    fn sweep(&mut self) {
        self.sweep = None;
        if self.stopped {
            return;
        }
        let rooms = self.act(json!({ "op": "rwSweepRooms", "id": self.id, "now": self.clock }));
        let Json::Arr(rooms) = rooms else { panic!() };
        let connected: Vec<bool> = rooms.iter().map(|r| self.connected(r.str().unwrap())).collect();
        let done = self.act(json!({ "op": "rwSweepDone", "id": self.id, "connected": connected }));
        if let Some(s) = done.field("save").filter(|s| !matches!(s, Json::Null)) {
            self.seen.saved.push(js::stringify(s));
        }
        let waiting = self.w.waiting.clone();
        self.consider(&waiting);
        if !self.stopped {
            self.sweep = Some(self.set_timer(RESEND_SWEEP_MS, Fire::Sweep));
        }
    }
    fn advance(&mut self, by: f64) {
        let until = self.clock + by;
        loop {
            let i = self.timers.iter().enumerate().filter(|(_, t)| t.at <= until).min_by(|a, b| a.1.at.partial_cmp(&b.1.at).unwrap().then(a.1.id.cmp(&b.1.id))).map(|(i, _)| i);
            let Some(i) = i else { break };
            let t = self.timers.remove(i);
            self.clock = t.at;
            match t.fire {
                Fire::Look(target, room) => self.look(&target, &room),
                Fire::Sweep => self.sweep(),
            }
        }
        self.clock = until;
    }
}

#[test]
fn the_numbers_are_the_webs() {
    let v = vectors();
    assert_eq!((json!(RESEND_WAKE_PER_MINUTE), n(RESEND_KNOCKS_PER_ABSENCE), n(RESEND_COUNT_KEEP_MS), n(RESEND_SWEEP_MS)), (v["perMinute"].clone(), v["perAbsence"].clone(), v["keepMs"].clone(), v["sweepMs"].clone()));
    // 5579: the gaps between a target's knocks
    assert_eq!((n(RESEND_BACKOFF_FIRST_MS), n(RESEND_BACKOFF_MAX_MS)), (v["backoffFirstMs"].clone(), v["backoffMaxMs"].clone()));
}

#[test]
fn every_step_as_the_web_knocked() {
    let v = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut p = Page { m, id: 0, clock: v["steps"][0]["now"].as_f64().unwrap(), timers: vec![], next: 1, targets: BTreeMap::new(), sweep: None, stopped: false, gap: 30_000.0, first: 2000.0, w: World_::default(), seen: Seen::default() };
    for (i, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let text = step["args"].as_str().unwrap();
        let a: Value = serde_json::from_str(text).unwrap();
        let aj = js::parse(text).unwrap();
        let op = a["op"].as_str().unwrap();
        p.seen = Seen::default();
        match op {
            "new" => {
                p.timers.clear();
                p.targets.clear();
                p.sweep = None;
                p.stopped = false;
                p.gap = a["gap"].as_f64().unwrap_or(30_000.0);
                p.first = a["first"].as_f64().unwrap_or(2000.0);
                let kept = if a["throws"] == true { Value::Null } else { json!(aj.field("kept").map(js::stringify).unwrap_or_else(|| "{}".to_string())) };
                let r = p.act(json!({ "op": "rwNew", "kept": kept, "now": p.clock }));
                p.id = r.field("id").and_then(Json::num).unwrap() as u64;
            }
            "set" => {
                for (k, map) in [("absent", &mut p.w.absent), ("connected", &mut p.w.connected), ("live", &mut p.w.live)] {
                    for (r, b) in a[k].as_object().into_iter().flatten() {
                        map.insert(r.clone(), b.as_bool().unwrap());
                    }
                }
                for (t, d) in a["due"].as_object().into_iter().flatten() {
                    p.w.due.insert(t.clone(), d.as_f64().unwrap());
                }
                for (t, l) in a["answers"].as_object().into_iter().flatten() {
                    p.w.answers.insert(t.clone(), l.as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect());
                }
                if let Some(w) = a["waiting"].as_array() {
                    p.w.waiting = w.iter().map(|x| x.as_str().unwrap().to_string()).collect();
                }
            }
            "consider" => {
                let rooms: Vec<String> = a["rooms"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
                p.consider(&rooms);
            }
            "start" => {
                if !p.stopped && p.sweep.is_none() {
                    p.sweep = Some(p.set_timer(RESEND_SWEEP_MS, Fire::Sweep));
                }
            }
            "stop" => {
                p.stopped = true;
                if let Some(s) = p.sweep.take() {
                    p.clear_timer(s);
                }
                let ids: Vec<u64> = p.targets.values().copied().collect();
                for t in ids {
                    p.clear_timer(t);
                }
                p.targets.clear();
                p.act(json!({ "op": "rwDrop", "id": p.id }));
            }
            "advance" => p.advance(a["by"].as_f64().unwrap()),
            other => panic!("unknown op {other}"),
        }
        let at = format!("step {i} ({op})");
        assert_eq!(n(p.clock), step["now"], "{at}: clock");
        assert_eq!(json!(p.seen.knocks), step["knocks"], "{at}: knocks");
        assert_eq!(json!(p.seen.set), step["set"], "{at}: timers set");
        assert_eq!(json!(p.seen.cleared), step["cleared"], "{at}: timers cleared");
        assert_eq!(json!(p.seen.saved), step["saved"], "{at}: stored counts");
        assert_eq!(json!(p.timers.len()), step["timers"], "{at}: timers waiting");
    }
}
