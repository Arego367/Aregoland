//! The pairing's retry and drain rules (cover 4458, piece 4458z) against the
//! web app's vectors (people-pairing-retry.json; writer
//! `scripts/native-shared/vectors/people-pairing-retry.ts`, written before the
//! web asked the core): card 4's part `pairing` replays every post (its tries
//! and waits), the pairing's background resend (its gaps and what ends it),
//! the drain (what goes, what is held and when it goes again), the timed
//! resend's waits, and which jobs an answer or a present peer ends — the very
//! waits, posts and stores the web had.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

const OUTBOX: &str = "aregoland_contact_outbox";

struct Sim<'a> {
    r: &'a people_rig::Rig,
    answers: Vec<Value>,
    timers: Vec<f64>,
    http: usize,
    deliveries: Vec<f64>,
    now: f64,
}

impl Sim<'_> {
    fn ask(&self, q: Value) -> Value {
        self.r.ask("pairing", q).unwrap()
    }

    /// `postWithRetry` over the stub's answers, through `postAnswer`.
    fn post(&mut self) -> Value {
        self.deliveries = serde_json::from_value(self.ask(json!({ "q": "count", "posts": self.deliveries, "now": self.now }))).unwrap();
        let mut last = 0.0;
        for attempt in 0.. {
            let a = if self.answers.is_empty() { Value::Null } else { self.answers.remove(0) };
            self.http += 1;
            let (status, delivered, error) = if a.is_object() {
                let s = a["status"].as_f64().unwrap();
                (json!(if s == 299.0 { 200.0 } else { s }), a["json"]["delivered"].clone(), a["json"]["error"].clone())
            } else {
                (Value::Null, Value::Null, Value::Null)
            };
            let step = self.ask(json!({ "q": "postAnswer", "attempt": attempt, "status": status, "delivered": delivered, "error": error, "last": last }));
            if step.get("result").is_some() {
                return step["result"].clone();
            }
            self.timers.push(step["wait"].as_f64().unwrap());
            last = step["last"].as_f64().unwrap();
        }
        unreachable!()
    }
}

fn kinds_of(store: &Value) -> Vec<(String, String)> {
    let t = store.get(OUTBOX).and_then(|v| v.as_str()).unwrap_or("[]");
    serde_json::from_str::<Vec<Value>>(t).unwrap_or_default().iter().map(|i| (i["kind"].as_str().unwrap().to_string(), i["targetDeviceId"].as_str().unwrap().to_string())).collect()
}

#[test]
fn the_pairing_retry_and_drain_step_by_step() {
    let v = vectors("pairing-retry");
    let r = rig();
    let tables = r.ask("pairing", json!({ "q": "tables" })).unwrap();
    let gaps: Vec<f64> = serde_json::from_value(tables["symGapsMs"].clone()).unwrap();
    let mut checked = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let mut before = json!({});
        let mut touch = false;
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("pairing-retry {} step {i} {}", sc["name"], st["op"]);
            let posts = st["posts"].as_array().cloned().unwrap_or_default();
            let timers: Vec<f64> = st["timers"].as_array().map(|t| t.iter().map(|x| x.as_f64().unwrap()).collect()).unwrap_or_default();
            let now = st["now"].as_f64().unwrap();
            let mut sim = Sim { r: &r, answers: st["answers"].as_array().cloned().unwrap_or_default(), timers: Vec::new(), http: 0, deliveries: Vec::new(), now };
            match st["op"].as_str().unwrap() {
                "touch" => touch = true,
                "sym" => {
                    let first = sim.post();
                    let again = sim.ask(json!({ "q": "symAfter", "active": st["retry"], "ok": first["ok"], "delivered": first["delivered"], "touch": false }));
                    if again["retry"] == json!(true) {
                        for gap in &gaps {
                            sim.timers.push(*gap);
                            if st["drop"] == json!(true) {
                                break;
                            }
                            let budget = r.ask("resend", json!({ "q": "budget", "recent": sim.deliveries, "now": now })).unwrap();
                            if budget["budget"] == json!(0) {
                                break;
                            }
                            let res = sim.post();
                            if sim.ask(json!({ "q": "symRetry", "delivered": res["delivered"], "status": res["status"] })) != json!("again") {
                                break;
                            }
                        }
                    }
                    assert_eq!(sim.timers, timers, "{at}: the waits");
                    assert_eq!(sim.http, posts.len(), "{at}: the posts");
                    assert_eq!(st["ret"], json!(first["ok"].to_string()), "{at}");
                }
                "flush" => {
                    // The drain over the store as the previous step left it.
                    r.raw(OUTBOX, before.get(OUTBOX).unwrap_or(&Value::Null));
                    let items: Vec<Value> = serde_json::from_str(r.ask("outbox", json!({ "q": "drain", "now": now, "touch": touch })).unwrap().as_str().unwrap()).unwrap();
                    let mut per: std::collections::HashMap<String, Vec<f64>> = Default::default();
                    let mut sent = Vec::new();
                    let mut held = Vec::new();
                    for it in &items {
                        let k = it["kind"].as_str().unwrap().to_string();
                        let recent = per.entry(k.clone()).or_default();
                        let b = r.ask("resend", json!({ "q": "budget", "recent": recent, "now": now })).unwrap();
                        if b["budget"] == json!(0) || touch {
                            // A touch account's posts never get signed in the rig, so they count nothing either.
                            if !touch {
                                held.push((k, b["freesAt"].clone()));
                            }
                            continue;
                        }
                        recent.push(now);
                        sent.push(k);
                    }
                    let plan = r
                        .ask("pairing", json!({ "q": "drainHeld", "touch": touch, "held": held.iter().map(|h| h.0.clone()).collect::<Vec<_>>(), "frees": held.iter().map(|h| h.1.clone()).collect::<Vec<_>>(), "now": now }))
                        .unwrap();
                    let want_timers: Vec<f64> = plan["delayMs"].as_f64().into_iter().collect();
                    assert_eq!(want_timers, timers, "{at}: the held rest's timer");
                    let mut got: Vec<String> = posts.iter().map(|p| p["path"].as_str().unwrap().split('/').nth(1).unwrap().to_string()).filter(|k| k != "push").collect();
                    got.sort();
                    sent.sort();
                    assert_eq!(got, sent, "{at}: what the drain sent");
                }
                "resends" => {
                    let runs = r.ask("pairing", json!({ "q": "resends", "touch": touch })).unwrap();
                    if runs == json!(false) {
                        assert!(timers.is_empty() && posts.is_empty(), "{at}: a touch account got a timer");
                    } else {
                        let floor = tables["timerFloorMs"].as_f64().unwrap();
                        assert!(timers.iter().all(|t| *t >= floor), "{at}: below the floor");
                        if sc["steps"].as_array().unwrap()[..i].iter().any(|s| s["op"] == json!("offline")) {
                            assert!(timers.iter().all(|t| *t == tables["offlineLookMs"].as_f64().unwrap()), "{at}: offline wait");
                        }
                    }
                }
                "answered" | "present" => {
                    let was = kinds_of(&before);
                    let is = kinds_of(&st["after"]["store"]);
                    let target = format!("@{}", st["target"].as_str().unwrap());
                    let gone: Vec<String> = was.iter().filter(|w| !is.contains(w)).map(|w| w.0.clone()).collect();
                    if st["op"] == json!("answered") {
                        let ends: Vec<String> = serde_json::from_value(tables["answerEnds"].clone()).unwrap();
                        assert!(gone.iter().all(|k| ends.contains(k)), "{at}: {gone:?}");
                        if target == "@" {
                            assert!(gone.is_empty(), "{at}");
                        }
                    } else {
                        let mine: Vec<String> = was.iter().filter(|w| w.1 == target).map(|w| w.0.clone()).collect();
                        let plan = r.ask("pairing", json!({ "q": "present", "touch": touch, "kinds": mine })).unwrap();
                        let ends: Vec<String> = serde_json::from_value(plan["end"].clone()).unwrap();
                        let mut g = gone.clone();
                        g.sort();
                        let mut w: Vec<String> = mine.iter().filter(|k| ends.contains(k)).cloned().collect();
                        w.sort();
                        // A recommendation that was handed live ends too.
                        g.retain(|k| k != "contact-share");
                        assert_eq!(g, w, "{at}: what ended");
                        assert_eq!(posts.len(), plan["resend"].as_array().unwrap().len(), "{at}: the recommendations sent again");
                    }
                }
                _ => {}
            }
            before = st["after"]["store"].clone();
            checked += 1;
        }
    }
    assert!(checked > 30, "too few steps: {checked}");
}
