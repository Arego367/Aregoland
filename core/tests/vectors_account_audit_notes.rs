//! The account card's audit notes part (3900al) against the web app's
//! vectors (account-audit-notes.json; writer
//! `scripts/native-shared/vectors/account-audit-notes.ts`, written before the
//! web ran them on the core): every step through card 2's JSON face as
//! `guardian-audit-notify.ts` calls it. The outbox's ways out (send, clear,
//! remove) are the web's: before each step the outbox stands as the web left
//! it, and the packages the core plans are the ones the web queued, with the
//! signature the web drew. After each step the three rebind stores and the
//! guardian's own log hold the same bytes.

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
        self.m.query(Card::Account, json!({ "auditNotes": q })).map_err(|e| e.to_string())
    }
    fn act(&mut self, a: Value) -> Result<Value, String> {
        self.m.act(Card::Account, json!({ "auditNotes": a })).map_err(|e| e.to_string())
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
}

fn key(name: &str) -> LocalKey {
    match name {
        "aregoland_audit_rebind_pending" => keys::AREGOLAND_AUDIT_REBIND_PENDING,
        "aregoland_audit_rebind_done" => keys::AREGOLAND_AUDIT_REBIND_DONE,
        "aregoland_audit_rebind_orphans" => keys::AREGOLAND_AUDIT_REBIND_ORPHANS,
        "aregoland_pending_guardian_deliveries" => keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES,
        "aregoland_guardian_audit_detail" => keys::AREGOLAND_GUARDIAN_AUDIT_DETAIL,
        "aregoland_linked_children" => keys::AREGOLAND_LINKED_CHILDREN,
        other => panic!("no key {other}"),
    }
}

fn outbox(step: &Value) -> Vec<Value> {
    step["outbox"].as_str().map_or(Vec::new(), |t| serde_json::from_str(t).unwrap())
}

/// Every planned package stands in the outbox the web left, with its message.
fn queued(plan: &[Value], step: &Value, at: &str) -> usize {
    let after = outbox(step);
    for p in plan {
        let item = after.iter().find(|i| i["childId"] == p["child"] && i["key"] == p["key"]).unwrap_or_else(|| panic!("{at}: {p} not queued"));
        let m: Value = serde_json::from_str(p["message"].as_str().unwrap()).unwrap();
        assert_eq!(item["message"], m, "{at}: the package");
    }
    plan.len()
}

/// The signature the web drew for a rebind to `child`.
fn drawn(step: &Value, child: &str) -> Option<String> {
    outbox(step).iter().find(|i| i["key"] == json!(format!("audit-rebind:{child}"))).and_then(|i| i["message"]["signature"].as_str().map(str::to_string))
}

#[test]
fn the_audit_notes_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-audit-notes.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let guardian = v["ids"]["guardian"].as_str().unwrap().to_string();
    let steps = v["steps"].as_array().unwrap();
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let jwk = steps.iter().find(|s| s["op"] == json!("note") && !s["jwk"].is_null()).map(|s| s["jwk"].clone()).unwrap();
    let (mut packages, mut prev_outbox) = (0, Value::Null);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("notes step {i} {} {}", step["op"], step["label"]);
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        r.set(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES, &prev_outbox);
        let s = |k: &str| step[k].as_str().unwrap_or("").to_string();
        let res: Result<Value, String> = (|| -> Result<Value, String> {
            match step["op"].as_str().unwrap() {
                "raw" => {
                    r.set(&key(step["key"].as_str().unwrap()), &step["value"]);
                    Ok(Value::Null)
                }
                "clock" | "clear" | "setting" => Ok(step["ret"].clone()),
                "note" => {
                    if s("child").is_empty() || s("kategorie").is_empty() || s("aktion").is_empty() {
                        return Ok(Value::Null);
                    }
                    let opts: Value = serde_json::from_str(step["opts"].as_str().unwrap()).unwrap();
                    let mut a = json!({ "op": "notePlan", "guardian": step["guardian"], "child": step["child"], "kategorie": step["kategorie"], "aktion": step["aktion"] });
                    for (to, from) in [("jwk", None), ("detail", Some("detail")), ("signature", Some("signature")), ("signedTimestamp", Some("signedTimestamp")), ("devices", Some("childDeviceIds"))] {
                        let val = match from { None => step["jwk"].clone(), Some(f) => opts[f].clone() };
                        if !val.is_null() {
                            a[to] = val;
                        }
                    }
                    let plan = r.act(a)?;
                    r.m.act(Card::Account, json!({ "guardianAudit": { "op": "guardianInsert", "entry": plan["entry"] } })).map_err(|e| e.to_string())?;
                    packages += queued(plan["deliveries"].as_array().unwrap(), step, &at);
                    Ok(Value::Null)
                }
                "key" => r.ask(json!({ "q": "deliveryKey", "aktion": s("aktion"), "timestamp": s("timestamp") })),
                "has" => r.ask(json!({ "q": "hasPending" })),
                "rescue" => {
                    if !s("device").is_empty() {
                        r.act(json!({ "op": "rescue", "device": s("device") }))?;
                    }
                    Ok(Value::Null)
                }
                "mark" => {
                    if !s("device").is_empty() {
                        r.act(json!({ "op": "mark", "device": s("device") }))?;
                    }
                    Ok(Value::Null)
                }
                "sync" => r.act(json!({ "op": "syncFromState" })).map(|_| Value::Null),
                "drop" => r.act(json!({ "op": "dropOrphans", "serverChildren": step["count"] })).map(|_| Value::Null),
                "flush" => {
                    let pending: Vec<String> = serde_json::from_str(r.ask(json!({ "q": "pending" }))?.as_str().unwrap()).unwrap();
                    let mut gone: Vec<String> = Vec::new();
                    for child in pending {
                        let next = r.ask(json!({ "q": "rebindNext", "child": child, "guardian": guardian }))?;
                        if next["entries"].is_null() {
                            if next["anyOpen"] != json!(true) {
                                gone.push(child);
                            }
                        } else if next.get("data").is_none() {
                            r.act(json!({ "op": "rebindNothing", "child": child }))?;
                            gone.push(child);
                        } else if step["failing"] != json!(true) {
                            let sig = drawn(step, &child).unwrap_or_else(|| panic!("{at}: no rebind queued for {child}"));
                            let plan = r.act(json!({ "op": "rebindMessages", "targets": [child], "guardian": guardian, "entries": next["entries"], "signature": sig, "jwk": jwk }))?;
                            packages += queued(plan.as_array().unwrap(), step, &at);
                            r.act(json!({ "op": "rebindServed", "child": child }))?;
                            gone.push(child);
                        }
                    }
                    if !gone.is_empty() {
                        r.act(json!({ "op": "pendingDrop", "ids": gone }))?;
                    }
                    Ok(Value::Null)
                }
                "farewell" => {
                    if s("device").is_empty() {
                        return Ok(Value::Null);
                    }
                    let c = r.act(json!({ "op": "farewellCollect", "device": s("device"), "guardian": guardian }))?;
                    let drop = |r: &mut Rig| r.act(json!({ "op": "dropOrphansFor", "affected": c["affected"] }));
                    if step["touch"] == json!(true) || c["data"].is_null() {
                        drop(&mut r)?;
                    } else if step["failing"] != json!(true) {
                        drop(&mut r)?;
                        let targets: Vec<String> = serde_json::from_value(c["targets"].clone()).unwrap();
                        let sig = drawn(step, &targets[0]).unwrap_or_else(|| panic!("{at}: no farewell queued"));
                        let plan = r.act(json!({ "op": "rebindMessages", "targets": targets, "guardian": guardian, "entries": c["entries"], "signature": sig, "jwk": jwk }))?;
                        packages += queued(plan.as_array().unwrap(), step, &at);
                    }
                    Ok(Value::Null)
                }
                other => panic!("{at}: no op {other}"),
            }
        })();
        match res {
            Ok(ret) => {
                assert_eq!(step["error"], Value::Null, "{at}: the web threw, the core did not");
                assert_eq!(ret, step["ret"], "{at}");
            }
            Err(e) => assert_eq!(step["error"], json!("threw"), "{at}: the core threw ({e})"),
        }
        for (name, k) in [("pending", keys::AREGOLAND_AUDIT_REBIND_PENDING), ("done", keys::AREGOLAND_AUDIT_REBIND_DONE), ("orphans", keys::AREGOLAND_AUDIT_REBIND_ORPHANS), ("glog", keys::AREGOLAND_GUARDIAN_AUDIT_DETAIL)] {
            assert_eq!(r.get(&k), step[name], "{at}: {name}");
        }
        prev_outbox = step["outbox"].clone();
    }
    assert!(packages >= 12, "{packages} packages checked");
}
