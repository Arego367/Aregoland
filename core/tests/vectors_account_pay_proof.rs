//! The account card's pay and proof state parts (4455d) against the web app's
//! vectors (account-pay-proof.json; writer
//! `scripts/native-shared/vectors/account-pay-proof.ts`, written before the
//! web ran them on the core): every step through card 2's JSON face as the
//! adapters (`pay-status.ts`, `identity-proof-state.ts`) call it — the answers,
//! how many change events fire, the one timer the web holds and the state
//! after every step.

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};
use std::sync::Arc;

struct Rig {
    m: AppModel,
    /// The web's one timer: `(ms, then)`.
    timer: Option<(Value, String)>,
}

impl Rig {
    fn ask(&self, part: &str, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ part: q })).map_err(|e| e.to_string())
    }
    /// An action of the proof state, its timer applied as the adapter does: the events it fires.
    fn act(&mut self, a: Value) -> Result<(Value, Vec<String>), String> {
        let out = self.m.act(Card::Account, json!({ "proofState": a })).map_err(|e| e.to_string())?;
        let t = &out["timer"];
        if t != &json!("keep") {
            self.timer = None;
            if let Some(ms) = t.get("set") {
                self.timer = Some((ms.clone(), t["then"].as_str().unwrap().to_string()));
            }
        }
        let n = out["notify"].as_u64().unwrap() as usize;
        Ok((out, vec!["aregoland-identity-proof-changed".to_string(); n]))
    }
}

fn opt(step: &Value, k: &str, q: &mut Value, to: &str) {
    if !step[k].is_null() {
        q[to] = step[k].clone();
    }
}

#[test]
fn pay_and_proof_state_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-pay-proof.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    let mut r = Rig { m: AppModel::new(cx), timer: None };
    let mut checked = 0;
    for (i, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let at = format!("pay/proof step {i} {} {}", step["op"], step["label"]);
        let now = step["now"].clone();
        let mut events: Vec<String> = Vec::new();
        let nan = |v: Value| if v.is_null() { json!("NaN") } else { v };
        let res: Result<Value, String> = (|| -> Result<Value, String> {
            Ok(match step["op"].as_str().unwrap() {
                "clock" => Value::Null,
                "payConstants" => r.ask("pay", json!({ "q": "constants" }))?,
                "payStatus" => {
                    let mut q = json!({ "q": "status", "now": now });
                    opt(step, "current", &mut q, "current");
                    opt(step, "expiry", &mut q, "expiry");
                    r.ask("pay", q)?
                }
                op @ ("graceDays" | "deleteDays") => {
                    let mut q = json!({ "q": op, "now": now });
                    opt(step, "expiry", &mut q, "expiry");
                    nan(r.ask("pay", q)?)
                }
                "daysUntil" => {
                    let mut q = json!({ "q": "daysUntil", "now": now });
                    opt(step, "iso", &mut q, "iso");
                    nan(r.ask("pay", q)?)
                }
                "extend" => {
                    let mut q = json!({ "q": "extend", "now": now });
                    opt(step, "current", &mut q, "current");
                    r.ask("pay", q)?
                }
                "trial" => r.ask("pay", json!({ "q": "trial", "now": now }))?,
                "payIs" => r.ask("pay", json!({ "q": "is", "status": step["status"], "what": step["what"] }))?,
                "note" => {
                    let mut a = json!({ "op": "note", "proven": step["proven"], "now": now });
                    opt(step, "cause", &mut a, "cause");
                    events = r.act(a)?.1;
                    Value::Null
                }
                "request" => {
                    let (out, ev) = r.act(json!({ "op": "request", "now": now }))?;
                    events = ev;
                    if out["started"] == json!(true) {
                        events.push("aregoland-identity-reprove".into());
                    }
                    Value::Null
                }
                "reset" => {
                    events = r.act(json!({ "op": "reset" }))?.1;
                    Value::Null
                }
                "fire" => {
                    let (ms, then) = r.timer.take().ok_or("no timer")?;
                    events = r.act(json!({ "op": "timer", "then": then, "now": now }))?.1;
                    ms
                }
                "retryDue" => r.ask("proofState", json!({ "q": "retryDue" }))?,
                "delays" => r.ask("proofState", json!({ "q": "delays" }))?,
                "relogin" => r.ask("proofState", json!({ "q": "reloginDelay", "proven": step["proven"], "sentProof": step["sentProof"], "needsTouch": step["needsTouch"], "attempt": step["attempt"] }))?,
                other => panic!("{at}: no op {other}"),
            })
        })();
        match res {
            Ok(ret) => {
                assert_eq!(step["error"], Value::Null, "{at}: the web threw, the core did not");
                assert_eq!(ret, step["ret"], "{at}");
            }
            Err(e) => assert_eq!(step["error"], json!("threw"), "{at}: the core threw ({e})"),
        }
        assert_eq!(json!(events), step["events"], "{at}: events");
        let timers = r.timer.as_ref().map_or(json!([]), |(ms, _)| json!([ms]));
        assert_eq!(timers, step["timers"], "{at}: timers");
        assert_eq!(r.ask("proofState", json!({ "q": "state" })).unwrap(), step["state"], "{at}: state");
        checked += 1;
    }
    assert!(checked >= 140, "{checked} steps");
}
