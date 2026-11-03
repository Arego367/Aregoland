//! The account card's guardian audit part (3900d) against the web app's
//! vectors (account-guardian-audit.json; writer
//! `scripts/native-shared/vectors/account-guardian-audit.ts`, written before
//! the web ran them on the core): every step through card 2's JSON face as
//! `guardian-audit-local.ts`, `child-guardian-audit.ts` and
//! `child-audit-labels.ts` call it — the web's notes and rebinds with their
//! real signatures checked by the core, who the sender is and the key the web
//! resolved as the writer answered them —, the same answers, the same
//! refusals, the same keys asked for and the same bytes in both logs.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "guardianAudit": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "guardianAudit": a })).map_err(|e| e.to_string())
    }
    fn get(&self, k: &LocalKey) -> Value {
        self.store.get(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
    fn set(&self, k: &LocalKey, v: &Value) {
        match v.as_str() {
            Some(t) => self.store.put(k, t.as_bytes()).unwrap(),
            None => self.store.remove(k).unwrap(),
        }
    }
    /// `loadIdentity()?.deviceId`.
    fn me(&self) -> String {
        self.store.get(&keys::AREGOLAND_IDENTITY).unwrap().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).and_then(|v| v["deviceId"].as_str().map(str::to_string)).unwrap_or_default()
    }
}

fn key(name: &str) -> LocalKey {
    match name {
        "aregoland_guardian_audit_detail" => keys::AREGOLAND_GUARDIAN_AUDIT_DETAIL,
        "aregoland_child_guardian_audit" => keys::AREGOLAND_CHILD_GUARDIAN_AUDIT,
        "aregoland_identity" => keys::AREGOLAND_IDENTITY,
        other => panic!("no key {other}"),
    }
}

fn text(v: Result<Value, String>) -> Result<Value, String> {
    v.map(|t| serde_json::from_str(t.as_str().unwrap()).unwrap())
}

/// The note's or rebind's way through the web: check, the sender, his key,
/// the core's verdict. `(answer, refusals, keys asked for)`.
fn through(r: &mut Rig, step: &Value, check: &str, accept: &str) -> (Value, Vec<Value>, usize) {
    let me = r.me();
    if me.is_empty() {
        return (json!(false), vec![], 0);
    }
    let payload = step["payload"].as_str().unwrap();
    let c = r.ask(json!({ "q": check, "me": me, "payload": payload })).unwrap();
    if let Some(reason) = c.get("refused") {
        return (json!(false), vec![reason.clone()], 0);
    }
    if step["guardian"] != json!(true) {
        return (json!(false), vec![json!("not-a-guardian")], 0);
    }
    let Some(jwk) = Some(&step["resolved"]).filter(|k| !k.is_null()) else { return (json!(false), vec![json!("no-key")], 1) };
    let out = r.act(json!({ "op": accept, "me": me, "payload": payload, "jwk": jwk.to_string() })).unwrap();
    match out.get("refused") {
        Some(reason) => (json!(false), vec![reason.clone()], 1),
        None => (json!(true), vec![], 1),
    }
}

#[test]
fn the_audit_logs_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-guardian-audit.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let (mut accepted, mut refused_kinds) = (0, std::collections::BTreeSet::new());
    for (i, step) in steps.iter().enumerate() {
        let at = format!("audit step {i} {} {}", step["op"], step["label"]);
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        let s = |k: &str| step[k].as_str().unwrap_or("").to_string();
        let res: Result<Value, String> = match step["op"].as_str().unwrap() {
            "raw" => {
                r.set(&key(step["key"].as_str().unwrap()), &step["value"]);
                Ok(Value::Null)
            }
            "clock" => Ok(Value::Null),
            "gload" => r.act(json!({ "op": "guardianLoad" })).map(|o| serde_json::from_str(o["entries"].as_str().unwrap()).unwrap()),
            "ginsert" => r.act(json!({ "op": "guardianInsert", "entry": step["entry"] })).map(|_| Value::Null),
            "gmany" => {
                for i in 0..205 {
                    let e = format!(r#"{{"id":"m{i}","childId":"A","guardianId":"G","kategorie":"konto","aktion":"account_anchor_read","detail":"","zeitstempel":"2026-11-01T08:01:00.000Z"}}"#);
                    r.act(json!({ "op": "guardianInsert", "entry": e })).unwrap();
                }
                r.act(json!({ "op": "guardianLoad" })).map(|o| json!(serde_json::from_str::<Vec<Value>>(o["entries"].as_str().unwrap()).unwrap().len()))
            }
            "clog" => text(r.ask(json!({ "q": "childLog" }))),
            "cnewest" => text(r.ask(json!({ "q": "childNewestFirst" }))),
            "own" => {
                let me = r.me();
                if me.is_empty() { Ok(Value::Null) } else { r.act(json!({ "op": "recordOwn", "me": me, "kategorie": s("kategorie"), "aktion": s("aktion") })).map(|_| Value::Null) }
            }
            "verified" => {
                if s("guardian").is_empty() || s("kategorie").is_empty() || s("aktion").is_empty() {
                    Ok(Value::Null)
                } else {
                    r.act(json!({ "op": "recordVerified", "guardian": s("guardian"), "kategorie": s("kategorie"), "aktion": s("aktion"), "timestamp": s("timestamp") })).map(|_| Value::Null)
                }
            }
            "data" => r.ask(json!({ "q": "noteData", "child": s("child"), "aktion": s("aktion"), "timestamp": s("timestamp") })),
            "note" => {
                let (ret, refused, asked) = through(&mut r, step, "noteCheck", "noteAccept");
                assert_eq!(Value::Array(refused.clone()), step["refused"], "{at}: refusals");
                assert_eq!(asked, step["asked"].as_array().unwrap().len(), "{at}: keys asked for");
                refused_kinds.extend(refused.iter().map(|x| x.to_string()));
                accepted += (ret == json!(true)) as usize;
                Ok(ret)
            }
            "rebind" => {
                let (ret, _, asked) = through(&mut r, step, "rebindCheck", "rebindAccept");
                assert_eq!(asked, step["asked"].as_array().unwrap().len(), "{at}: keys asked for");
                Ok(ret)
            }
            "label" => r.ask(json!({ "q": "labelKey", "kategorie": s("kategorie"), "aktion": s("aktion") })),
            other => panic!("{at}: no op {other}"),
        };
        match res {
            Ok(ret) => {
                assert_eq!(step["error"], Value::Null, "{at}: the web threw, the core did not");
                assert_eq!(ret, step["ret"], "{at}");
            }
            Err(e) => assert_eq!(step["error"], json!("threw"), "{at}: the core threw ({e})"),
        }
        assert_eq!(r.get(&keys::AREGOLAND_GUARDIAN_AUDIT_DETAIL), step["glog"], "{at}: guardian log");
        assert_eq!(r.get(&keys::AREGOLAND_CHILD_GUARDIAN_AUDIT), step["clog"], "{at}: child log");
    }
    assert!(accepted >= 4);
    assert_eq!(refused_kinds.len(), 7, "every refusal: {refused_kinds:?}");
}
