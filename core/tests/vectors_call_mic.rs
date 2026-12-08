//! The microphone watch against the web app's vectors (call-mic.json, 4932r;
//! writer `scripts/native-shared/vectors/call-mic.ts`, written from
//! `call-manager.ts` before its microphone rules ran on the core). Each step
//! is one scenario; this test drives a stand-in of the two methods over the
//! writer's fakes — tracks, timers, the page's visibility, the senders and
//! transceivers — and asks card App's part `callmic` at every decision: the
//! grace, whether a look replaces, waits for the page or stops, whether
//! another fresh microphone may come, and which sender takes it. After every
//! operation the calls made must be the web's, byte for byte.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/call-mic.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

struct Track {
    id: String,
    muted: bool,
    live: bool,
    /// The watches listening on this track's `mute` and `ended` (their call token).
    watches: Vec<u64>,
}

/// A pending look: the track and the call token it watches for.
#[derive(Clone)]
struct Look {
    track: usize,
    gen: u64,
}

struct S<'a> {
    m: &'a AppModel,
    tracks: Vec<Track>,
    current: usize,
    gen: u64,
    state: String,
    hidden: bool,
    timers: Vec<Look>,
    page: Vec<Look>,
    tries: f64,
    fails: u64,
    gen_on_mic: bool,
    senders: Vec<Option<String>>,
    txs: Vec<(Value, Value)>,
    pc: bool,
    log: Vec<Value>,
}

impl<'a> S<'a> {
    fn ask(&self, q: &str, a: Value) -> Value {
        self.m.query(Card::App, json!({ "callmic": { "q": q, "a": a.to_string() } })).unwrap()
    }
    fn mk(&mut self) -> usize {
        let id = format!("m{}", self.tracks.len());
        self.tracks.push(Track { id, muted: false, live: true, watches: Vec::new() });
        self.tracks.len() - 1
    }
    fn watch(&mut self, t: usize, gen: u64) {
        let id = self.tracks[t].id.clone();
        self.log.push(json!(["listen", id.clone(), "mute"]));
        self.log.push(json!(["listen", id, "ended"]));
        self.tracks[t].watches.push(gen);
        if self.tracks[t].muted || !self.tracks[t].live {
            self.look(t, gen);
        }
    }
    fn look(&mut self, t: usize, gen: u64) {
        let ms = self.ask("graceMs", json!({}));
        self.log.push(json!(["timer", ms]));
        self.timers.push(Look { track: t, gen });
    }
    fn fire(&mut self, l: Look) {
        let tr = &self.tracks[l.track];
        let way = self.ask("look", json!({
            "sameCall": self.gen == l.gen, "state": self.state, "muted": tr.muted,
            "ready": if tr.live { "live" } else { "ended" }, "current": self.current == l.track, "hidden": self.hidden,
        }));
        match way.as_str().unwrap() {
            "stop" => {}
            "waitVisible" => {
                self.log.push(json!(["listenPage", "visibilitychange"]));
                self.page.push(l);
            }
            "take" => self.take(l),
            other => panic!("look {other}"),
        }
    }
    fn take(&mut self, l: Look) {
        if self.ask("again", json!({ "tries": self.tries })) != json!(true) {
            return;
        }
        self.tries += 1.0;
        self.log.push(json!(["micAgain"]));
        if self.gen_on_mic {
            self.gen = 99;
        }
        if self.fails > 0 {
            self.fails -= 1;
            self.log.push(json!(["trail", "Anruf Mikrofon neu geholt: nein", "NotReadableError"]));
            // 6062: a refused fresh microphone is looked at again after the grace.
            self.look(l.track, l.gen);
            return;
        }
        let t = self.mk();
        self.current = t;
        if self.gen != l.gen {
            return;
        }
        let muted = if self.tracks[t].muted { " noch-stumm" } else { "" };
        self.log.push(json!(["trail", "Anruf Mikrofon neu geholt", format!("versuch={}{muted}", self.tries)]));
        if self.pc {
            let old = self.tracks[l.track].id.clone();
            let at = self.senders.iter().position(|s| s.as_deref() == Some(old.as_str()));
            let kinds: Vec<Value> = self.txs.iter().map(|(s, r)| json!({ "sent": s, "recv": r })).collect();
            let pick = self.ask("sender", json!({ "oldSender": at, "kinds": kinds }));
            let new = self.tracks[t].id.clone();
            if let Some(i) = pick["sender"].as_u64() {
                self.log.push(json!(["replace", format!("sender{i}"), new]));
            } else if let Some(i) = pick["tx"].as_u64() {
                self.log.push(json!(["replace", format!("tx{i}"), new]));
            }
        }
        self.log.push(json!(["emitStreams"]));
        let g = l.gen;
        self.watch(t, g);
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
        let setup: Value = serde_json::from_str(st["setup"].as_str().unwrap()).unwrap();
        let trace: Vec<Value> = serde_json::from_str(st["trace"].as_str().unwrap()).unwrap();
        let senders: Vec<Option<String>> = setup["senders"].as_array().map_or(vec![Some("m0".into())], |l| l.iter().map(|x| x.as_str().map(str::to_string)).collect());
        let txs: Vec<(Value, Value)> = setup["txs"].as_array().map_or(Vec::new(), |l| l.iter().map(|x| (x[0].clone(), x[1].clone())).collect());
        let mut s = S {
            m: &m, tracks: Vec::new(), current: 0, gen: 1, state: "active".into(), hidden: false, timers: Vec::new(), page: Vec::new(),
            tries: 0.0, fails: setup["micFails"].as_u64().unwrap_or(0), gen_on_mic: setup["genOnMic"] == json!(true),
            senders, txs, pc: setup["pc"] != json!(false), log: Vec::new(),
        };
        let first = s.mk();
        s.current = first;
        for t in &trace {
            s.log.clear();
            let op = t["op"].as_array().unwrap();
            match op[0].as_str().unwrap() {
                "watch" => {
                    if setup["plain"] != json!(true) {
                        let g = op.get(1).and_then(Value::as_u64).unwrap_or(s.gen);
                        let c = s.current;
                        s.watch(c, g);
                    }
                }
                "watchNone" => {}
                "mute" | "unmute" => {
                    let i = match op.get(1).and_then(Value::as_str) {
                        Some(id) => s.tracks.iter().position(|x| x.id == id).unwrap(),
                        None => s.current,
                    };
                    let mute = op[0] == json!("mute");
                    s.tracks[i].muted = mute;
                    if mute {
                        for g in s.tracks[i].watches.clone() {
                            s.look(i, g);
                        }
                    }
                }
                "startMuted" => {
                    let c = s.current;
                    s.tracks[c].muted = true;
                }
                "end" => {
                    let c = s.current;
                    s.tracks[c].live = false;
                }
                "endEvent" => {
                    let c = s.current;
                    s.tracks[c].live = false;
                    for g in s.tracks[c].watches.clone() {
                        s.look(c, g);
                    }
                }
                "tick" => {
                    for l in std::mem::take(&mut s.timers) {
                        s.fire(l);
                    }
                }
                "state" => s.state = op[1].as_str().unwrap().into(),
                "gen" => s.gen = op[1].as_u64().unwrap(),
                "hide" => s.hidden = true,
                "show" => {
                    s.hidden = false;
                    for l in std::mem::take(&mut s.page) {
                        s.log.push(json!(["unlistenPage", "visibilitychange"]));
                        s.look(l.track, l.gen);
                    }
                }
                "swap" => {
                    let t = s.mk();
                    s.current = t;
                }
                "tries" => s.tries = op[1].as_f64().unwrap(),
                other => panic!("{name}: op {other}"),
            }
            assert_eq!(Value::Array(s.log.clone()), t["calls"], "{name}: {op:?}");
            assert_eq!(json!(s.tries), json!(t["tries"].as_f64().unwrap()), "{name}: {op:?} tries");
        }
    }
}
