//! The direct way against the web app's vectors (call-direct.json, 4932u;
//! writer `scripts/native-shared/vectors/call-direct.ts`, written from
//! `call-manager.ts` before its direct-way rules ran on the core). Each step
//! is one scenario; this test drives a stand-in of the four methods over the
//! writer's fake connection, statistics and timers and asks card App's part
//! `calldirect` at every decision. The start policy and the route texts are
//! `call-path.ts`'s (its own task): the replay writes them as that file
//! does. After every operation the calls made, the answer and the fields
//! must be the web's.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/call-direct.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

/// `routeText(route)` of `call-path.ts` for the writer's two routes.
fn route_text(kind: Option<&str>) -> String {
    match kind {
        None => "kein gewähltes Paar".into(),
        Some("relay") => "Relay: lokal=relay/udp fern=srflx rtt=0.02s".into(),
        Some(_) => "direkt: lokal=host/udp fern=srflx rtt=0.02s".into(),
    }
}

struct D<'a> {
    m: &'a AppModel,
    c: Value,
    relay_start: bool,
    looked: bool,
    same_pc: bool,
    gen: u64,
    state: String,
    signaling: String,
    sdp: String,
    reads: u32,
    /// The direct-way restart waiting for a settled line: its call token.
    waiting: Vec<u64>,
    /// The report timers: (call token, the restart's own offer).
    reports: Vec<(u64, Option<String>)>,
    log: Vec<Value>,
}

impl<'a> D<'a> {
    fn ask(&self, q: &str, a: Value) -> Value {
        self.m.query(Card::App, json!({ "calldirect": { "q": q, "a": a.to_string() } })).unwrap()
    }
    fn case(&self, k: &str) -> Value {
        self.c.get(k).cloned().unwrap_or(Value::Null)
    }
    fn stats(&mut self) -> Option<String> {
        self.log.push(json!(["readStats"]));
        let k = if self.reads == 0 { self.case("stats").as_str().unwrap_or("relay").to_string() } else { self.case("statsAfter").as_str().unwrap_or("direct").to_string() };
        self.reads += 1;
        (k != "none").then_some(k)
    }
    fn open(&mut self) -> bool {
        if self.ask("open", json!({ "relayStart": self.relay_start })) == json!("already") {
            return true;
        }
        self.log.push(json!(["setConfiguration", "all"]));
        if self.case("setConfigFails") == json!(true) {
            self.log.push(json!(["trail", "Direktweg nicht freigegeben", "Error: refused"]));
            return false;
        }
        self.relay_start = false;
        true
    }
    fn restart(&mut self, gen: u64) {
        if self.ask("restartGo", json!({ "samePc": self.same_pc, "sameGen": self.gen == gen })) != json!(true) {
            return;
        }
        self.log.push(json!(["iceRestart"]));
        self.signaling = "have-local-offer".into();
        self.sdp = "restart".into();
        let ours = (self.ask("ours", json!({ "signaling": self.signaling })) == json!(true)).then(|| self.sdp.clone());
        let ms = self.ask("reportMs", json!({}));
        self.log.push(json!(["timer", ms]));
        self.reports.push((gen, ours));
    }
    fn look(&mut self, other: bool) {
        if self.ask("look", json!({ "samePc": self.same_pc && !other, "looked": self.looked })) != json!(true) {
            return;
        }
        self.looked = true;
        let opened = self.open();
        let caller = self.c.get("caller").cloned().unwrap_or(json!(true));
        if self.ask("afterOpen", json!({ "caller": caller, "opened": opened })) != json!(true) {
            return;
        }
        let gen = self.gen;
        let stats = self.stats();
        let route = stats.as_deref().filter(|k| *k != "empty").map(str::to_string);
        let way = self.ask("route", json!({
            "samePc": self.same_pc, "sameGen": self.gen == gen, "state": self.state, "stats": stats.is_some(),
            "route": route.as_ref().map_or(Value::Null, |k| json!({ "relayed": k == "relay" })),
        }));
        if way != json!("search") {
            return;
        }
        self.log.push(json!(["trail", "Direktweg wird im Gespräch gesucht", route_text(route.as_deref())]));
        if self.ask("restartWhen", json!({ "signaling": self.signaling })) == json!("now") {
            self.restart(gen);
            return;
        }
        self.log.push(json!(["listen", "signalingstatechange"]));
        self.waiting.push(gen);
    }
}

#[test]
fn every_scenario_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 25);
    let m = core();
    for st in steps {
        let name = st["name"].as_str().unwrap();
        let c: Value = serde_json::from_str(st["case"].as_str().unwrap()).unwrap();
        let trace: Vec<Value> = serde_json::from_str(st["trace"].as_str().unwrap()).unwrap();
        let mut d = D {
            m: &m, relay_start: c["relayStart"] == json!(true), looked: false, same_pc: true, gen: 1, state: "active".into(),
            signaling: c.get("signaling").and_then(Value::as_str).unwrap_or("stable").into(), sdp: "first".into(), reads: 0,
            waiting: Vec::new(), reports: Vec::new(), log: Vec::new(), c: c.clone(),
        };
        for t in &trace {
            d.log.clear();
            let op = t["op"].as_array().unwrap();
            let mut ret = Value::Null;
            match op[0].as_str().unwrap() {
                "config" => {
                    let callee = op[1] == json!(true);
                    let probe = c["probe"].as_str().unwrap_or("");
                    let direct = if probe == "none" {
                        false
                    } else {
                        d.log.push(json!(["probe"]));
                        let ms = d.ask("probeMs", json!({}));
                        d.log.push(json!(["timer", ms]));
                        probe == "direct"
                    };
                    let turn = c["turn"] != json!(false);
                    let servers = if turn { r#"[{"urls":"turn:x","username":"u","credential":"p"}]"# } else { r#"[{"urls":"stun:x"}]"# };
                    // `callStart` of `call-path.ts`.
                    let (policy, why) = if c["relaySetting"] == json!(false) {
                        ("all", "direkt (Relay-Start in den Einstellungen aus)")
                    } else if !turn {
                        ("all", "ohne Relay (keine TURN-Zugangsdaten)")
                    } else if direct {
                        ("all", "direkt (Chat-Leitung läuft direkt)")
                    } else {
                        ("relay", "über den Relay, Direktweg folgt im Gespräch")
                    };
                    let plan = d.ask("config", json!({ "policy": policy, "callee": callee }));
                    d.relay_start = plan["relayStart"] == json!(true);
                    d.log.push(json!(["trail", "Anruf-Weg beim Start", why]));
                    // the writer's text: members in the web's order
                    let pool = if plan["pool"].is_null() { String::new() } else { format!(",\"iceCandidatePoolSize\":{}", plan["pool"]) };
                    let text = format!("{{\"iceServers\":{servers},\"iceTransportPolicy\":\"{policy}\"{pool}}}");
                    ret = json!(text);
                }
                "open" => ret = json!(serde_json::to_string(&json!(d.open())).unwrap()),
                "look" => d.look(op.get(1) == Some(&json!("other"))),
                "swapPc" => d.same_pc = false,
                "gen" => d.gen = op[1].as_u64().unwrap(),
                "state" => d.state = op[1].as_str().unwrap().into(),
                "answered" => d.signaling = "stable".into(),
                "sdp" => d.sdp = op[1].as_str().unwrap().into(),
                "signaling" => {
                    d.signaling = op[1].as_str().unwrap().into();
                    // the fake keeps every listener; each one asks again
                    for g in d.waiting.clone() {
                        if d.ask("waitDone", json!({ "signaling": d.signaling, "samePc": d.same_pc })) == json!(true) {
                            d.log.push(json!(["unlisten", "signalingstatechange"]));
                            d.restart(g);
                        }
                    }
                }
                "tick" => {
                    for (g, ours) in std::mem::take(&mut d.reports) {
                        let next = d.ask("after", json!({
                            "samePc": d.same_pc, "sameGen": d.gen == g, "ours": ours.is_some(), "signaling": d.signaling,
                            "sameSdp": ours.as_deref() == Some(d.sdp.as_str()),
                        }));
                        match next.as_str().unwrap() {
                            "stop" => {}
                            "rollback" => {
                                d.log.push(json!(["trail", "Direktweg-Antwort kam nicht", "bleibt auf dem Relay"]));
                                d.log.push(json!(["local", "rollback"]));
                            }
                            _ => {
                                if let Some(k) = d.stats() {
                                    if d.same_pc {
                                        d.log.push(json!(["trail", "Medienweg nach Direktweg-Suche", route_text(Some(&k))]));
                                    }
                                }
                            }
                        }
                    }
                }
                other => panic!("{name}: op {other}"),
            }
            assert_eq!(Value::Array(d.log.clone()), t["calls"], "{name}: {op:?}");
            if op[0] == json!("config") || op[0] == json!("open") {
                assert_eq!(ret, t["ret"], "{name}: {op:?} answer");
            }
            assert_eq!(json!(d.relay_start), t["relayStart"], "{name}: {op:?} relay start");
            assert_eq!(json!(d.looked), t["looked"], "{name}: {op:?} looked");
        }
    }
}
