//! The account card's child account part (3900af) against the web app's
//! vectors (account-child-account.json; writer
//! `scripts/native-shared/vectors/account-child-account.ts`, written before
//! the web ran them on the core): every step through card 2's JSON face as
//! `child-notice-signing.ts`, `child-account-anchor.ts`,
//! `child-account-sync.ts` and `child-profile-sync.ts` call it — the web's
//! notices with their real keys and signatures checked by the core, the
//! server's answers as the writer faked them —, the same answers, the same
//! request bodies and the same calls let through by the throttle.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::jsv::jv::Jv;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "childAccount": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "childAccount": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
}

#[test]
fn the_child_account_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-child-account.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let (me, kid) = (v["ids"]["me"].as_str().unwrap(), v["ids"]["kid"].as_str().unwrap());
    let steps = v["steps"].as_array().unwrap();
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx) };
    let mut signed = 0;
    for (i, step) in steps.iter().enumerate() {
        let at = format!("account step {i} {} {}", step["op"], step["label"]);
        let before = steps.get(i.wrapping_sub(1)).map_or(step["now"].as_i64().unwrap(), |p| p["now"].as_i64().unwrap());
        now.store(before, Ordering::SeqCst);
        let mut calls = 0;
        let ret: Value = match step["op"].as_str().unwrap() {
            "clock" => {
                now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
                Value::Null
            }
            "kind" => r.ask(json!({ "q": "noticeKind", "t": step["t"] })),
            "data" => r.ask(json!({ "q": "noticeData", "payload": step["payload"] })),
            "sign" => {
                // The web signed; the core built the signed payload (its signature fields last).
                let out: Value = serde_json::from_str(step["outText"].as_str().unwrap()).unwrap();
                if step["ret"] == json!("signed") {
                    let Some(Jv::Obj(o)) = Jv::parse(step["outText"].as_str().unwrap()) else { panic!("{at}") };
                    let jwk = o.get("notice_jwk").unwrap().text();
                    let built = r.ask(json!({ "q": "noticeSigned", "payload": step["payload"], "sig": out["notice_sig"], "jwk": jwk }));
                    assert_eq!(built["payload"].as_str().unwrap(), step["outText"].as_str().unwrap(), "{at}: payload");
                    assert_eq!(built["fits"], json!(true), "{at}: fits");
                }
                step["ret"].clone()
            }
            "check" => {
                let out = r.ask(json!({ "q": "noticeCheck", "child": kid, "inner": step["inner"], "known": step["knownKey"] }));
                if out == json!("signed") {
                    signed += 1;
                }
                out
            }
            "anchor" => {
                calls = 1;
                // The body the web posted.
                let posted: Value = serde_json::from_str(step["calls"][0]["body"].as_str().unwrap()).unwrap();
                let mut q = json!({ "q": "anchorBody", "guardian": me, "child": kid, "signature": posted["signature"], "timestamp": posted["timestamp"], "jwk": posted["guardian_public_key_jwk"].to_string() });
                if let Some(p) = posted.get("proposed_anchor") {
                    q["proposed"] = p.clone();
                }
                let body: Value = serde_json::from_str(r.ask(q).as_str().unwrap()).unwrap();
                assert_eq!(body, posted, "{at}: body");
                let status = step["status"].as_u64().unwrap();
                if status != 200 {
                    let code = serde_json::from_str::<Value>(step["answer"].as_str().unwrap()).ok().and_then(|a| a["error"].as_str().map(str::to_string)).unwrap_or_default();
                    json!({ "ok": false, "errorCode": code, "status": status })
                } else {
                    let read = r.ask(json!({ "q": "anchorAnswer", "data": step["answer"], "child": kid }));
                    match read.get("anchor") {
                        Some(a) => json!({ "ok": true, "anchor": a }),
                        None => json!({ "ok": false, "errorCode": read["errorCode"], "status": status }),
                    }
                }
            }
            "reset" => {
                r.act(json!({ "op": "syncReset" }));
                Value::Null
            }
            "sync" => {
                // Each check that goes asks the server twice (the account truth, the guardian slots).
                if r.act(json!({ "op": "syncGate", "force": step["force"] })) == json!(true) {
                    calls = 2;
                }
                Value::Null
            }
            "looser" => {
                let mut q = json!({ "q": "looser", "localIsChild": step["localIsChild"] });
                for (k, f) in [("serverLevel", "serverLevel"), ("serverIsChild", "serverIsChild"), ("localLevel", "localLevel")] {
                    if !step[f].is_null() {
                        q[k] = step[f].clone();
                    }
                }
                r.ask(q)
            }
            "profile" => r.ask(json!({ "q": "profileGuard", "child": step["child"], "storeKey": step["key"], "updatedAt": step["profile"].get("updatedAt").cloned().unwrap_or(Value::Null) })),
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        assert_eq!(ret, step["ret"], "{at}");
        assert_eq!(calls, step["calls"].as_array().unwrap().len(), "{at}: calls");
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
    }
    assert_eq!(signed, 2);
}
