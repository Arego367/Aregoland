//! Attacks on card 4's contact requests and pairing evidence (3882b). A
//! pairing makes the receiver store the sender as a mutual contact at once,
//! so the evidence decides who gets into my list: a pairing proof made for
//! another sender, another target or a code I never issued proves nothing, a
//! code's secret proves its first prover only, an ask made by a further own
//! identity never counts for the page and the other way round, evidence past
//! its days counts for nothing, and a flood of codes or asks stays capped. The
//! sender outbox never lets a later queueing push its deadline out, a „no"
//! ends the trying at once, a final rejection ends the job, and the cap never
//! pushes a running job out while an ended one lies there. A declined request
//! stays declined for the sender's 30 days and not longer; the request switch
//! never lets a server answer overwrite a local block or a pending push.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_792_584_000_000;
const DAY: i64 = 86_400_000;
const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";
const C1: &str = "c3c3c3c3c3c3";
const C2: &str = "d4d4d4d4d4d4d4d4d4d4d4d4";
const S1: &str = "1111111111111111111111111111111111111111111111111111111111111111";

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::default());
    let now = Arc::new(AtomicI64::new(T0));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store }
}

impl Rig {
    fn act(&mut self, part: &str, a: Value) -> Result<Value, CoreError> {
        self.m.act(Card::People, json!({ part: a }))
    }
    fn ask(&self, part: &str, q: Value) -> Result<Value, CoreError> {
        self.m.query(Card::People, json!({ part: q }))
    }
    fn stored(&self, key: &aregoland_core::doors::LocalKey) -> Option<String> {
        self.store.get(key).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn judge(&mut self, sender: &str, my: &str, proof: &str, further: bool, now: i64) -> Value {
        self.act("offers", json!({ "op": "judge", "sender": sender, "my": my, "proof": json!(proof).to_string(), "further": further, "now": now })).unwrap()
    }
    fn proof(&self, k: &str, sender: &str, target: &str) -> String {
        self.ask("offers", json!({ "q": "proof", "k": k, "sender": sender, "target": target })).unwrap().as_str().unwrap().to_string()
    }
    fn outbox(&self) -> Vec<Value> {
        serde_json::from_str(self.ask("outbox", json!({ "q": "list" })).unwrap().as_str().unwrap()).unwrap()
    }
}

#[test]
fn a_pairing_proof_binds_sender_target_and_my_code() {
    let mut r = rig();
    r.act("offers", json!({ "op": "mint", "secret": S1, "now": T0 })).unwrap();
    let wrong_sender = r.proof(S1, C2, ME);
    let wrong_target = r.proof(S1, C1, C2);
    let foreign = r.proof(&"2".repeat(64), C1, ME);
    for p in [&wrong_sender, &wrong_target, &foreign] {
        assert_eq!(r.judge(C1, ME, p, false, T0), json!("none"), "{p}");
    }
    let good = r.proof(S1, C1, ME);
    assert_eq!(r.judge(C1, ME, &good.to_uppercase(), false, T0), json!("none"), "upper-case hex is no proof");
    assert_eq!(r.judge(C1, ME, &good, false, T0), json!("code"));
    // The secret now proves C1 only.
    assert_eq!(r.judge(C2, ME, &r.proof(S1, C2, ME), false, T0), json!("none"));
    assert_eq!(r.judge(C1, ME, &good, false, T0), json!("code"));
    // Past its days the code proves nothing.
    assert_eq!(r.judge(C1, ME, &good, false, T0 + 8 * DAY), json!("none"));
}

#[test]
fn an_ask_counts_only_for_the_identity_that_asked() {
    let mut r = rig();
    r.act("offers", json!({ "op": "asked", "target": C1, "now": T0 })).unwrap();
    r.act("offers", json!({ "op": "asked", "target": C2, "by": "p1", "now": T0 })).unwrap();
    assert_eq!(r.judge(C1, ME, "", false, T0), json!("asked"));
    assert_eq!(r.judge(C1, "p1", "", true, T0), json!("none"), "the page's ask never counts for a profile");
    assert_eq!(r.judge(C2, "p1", "", true, T0), json!("asked"));
    assert_eq!(r.judge(C2, ME, "", false, T0), json!("none"), "a profile's ask never counts for the page");
    assert_eq!(r.judge(C1, ME, "", false, T0 + 8 * DAY), json!("none"));
    // A forged store entry with a non-string target or a bad secret is never evidence.
    r.store.put(&keys::AREGOLAND_PAIRING_OFFERS, json!({ "issued": [{ "k": "x", "at": T0 }], "redeemed": [], "asked": [{ "target": 5, "at": T0 }, { "target": C1, "at": "now" }] }).to_string().as_bytes()).unwrap();
    assert_eq!(r.judge(C1, ME, "", false, T0), json!("none"));
}

#[test]
fn evidence_stays_capped() {
    let mut r = rig();
    for i in 0..600 {
        r.act("offers", json!({ "op": "mint", "secret": format!("{:064x}", i), "now": T0 })).unwrap();
    }
    for i in 0..300 {
        r.act("offers", json!({ "op": "asked", "target": format!("t{i}"), "now": T0 })).unwrap();
    }
    let s: Value = serde_json::from_str(&r.stored(&keys::AREGOLAND_PAIRING_OFFERS).unwrap()).unwrap();
    assert_eq!((s["issued"].as_array().unwrap().len(), s["asked"].as_array().unwrap().len()), (500, 200));
    assert_eq!(s["asked"][0]["target"], json!("t100"));
}

#[test]
fn an_outbox_deadline_is_never_pushed_out() {
    let mut r = rig();
    let job = |q: i64| json!({ "kind": "contact-request", "targetDeviceId": C1, "queuedAt": q }).to_string();
    r.act("outbox", json!({ "op": "add", "item": job(T0), "now": T0 })).unwrap();
    for k in 1..20 {
        r.act("outbox", json!({ "op": "add", "item": job(T0 + k * DAY), "now": T0 + k * DAY })).unwrap();
        r.act("outbox", json!({ "op": "reconcile", "ok": true, "status": 202, "delivered": null, "item": job(T0 + k * DAY), "now": T0 + k * DAY })).unwrap();
    }
    let o = r.outbox();
    assert_eq!(o.len(), 1);
    assert_eq!((o[0]["queuedAt"].clone(), o[0]["triesUntil"].clone()), (json!(T0), json!(T0 + 7 * DAY)));
    // A „no" pulls it in at once; a later „set" never pushes it out again.
    r.act("outbox", json!({ "op": "deadlines", "target": C1, "until": T0 + DAY, "now": T0 })).unwrap();
    r.act("outbox", json!({ "op": "deadlines", "target": C1, "until": T0 + 5 * DAY, "now": T0 })).unwrap();
    assert_eq!(r.outbox()[0]["triesUntil"], json!(T0 + DAY));
    // Ended: never sent at a connect, never woken, told once.
    let drain: Vec<Value> = serde_json::from_str(r.ask("outbox", json!({ "q": "drain", "now": T0 + 2 * DAY, "touch": false })).unwrap().as_str().unwrap()).unwrap();
    assert!(drain.is_empty());
    assert_eq!(r.act("outbox", json!({ "op": "wake", "kind": "contact-request", "target": C1, "now": T0 + 2 * DAY })).unwrap()["wake"], json!(false));
    assert_eq!(r.act("outbox", json!({ "op": "ended", "now": T0 + 2 * DAY })).unwrap()["changed"], json!(true));
    assert_eq!(r.act("outbox", json!({ "op": "ended", "now": T0 + 3 * DAY })).unwrap()["changed"], json!(false));
    assert_eq!(r.outbox().len(), 1, "the entry stays");
}

#[test]
fn a_final_answer_ends_the_job_and_later_is_no_no() {
    let mut r = rig();
    let job = json!({ "kind": "sym-pairing", "targetDeviceId": C1, "queuedAt": T0 }).to_string();
    for (status, ok, queued) in [(429, false, true), (408, false, true), (0, false, true), (503, false, false), (403, false, false)] {
        let mut r2 = rig();
        r2.act("outbox", json!({ "op": "reconcile", "ok": ok, "status": status, "delivered": null, "item": job, "now": T0 })).unwrap();
        assert_eq!(!r2.outbox().is_empty(), queued, "status {status}");
    }
    r.act("outbox", json!({ "op": "add", "item": job, "now": T0 })).unwrap();
    r.act("outbox", json!({ "op": "reconcile", "ok": false, "status": 404, "delivered": null, "item": job, "now": T0 })).unwrap();
    assert!(r.outbox().is_empty(), "a final 4xx ends it");
    r.act("outbox", json!({ "op": "add", "item": job, "now": T0 })).unwrap();
    r.act("outbox", json!({ "op": "reconcile", "ok": true, "status": 202, "delivered": true, "item": job, "now": T0 })).unwrap();
    assert!(r.outbox().is_empty(), "delivered ends it");
}

#[test]
fn the_cap_pushes_ended_jobs_out_before_running_ones() {
    let mut r = rig();
    let jobs: Vec<Value> = (0..50).map(|i| json!({ "kind": "contact-share", "targetDeviceId": format!("t{i}"), "queuedAt": T0, "triesUntil": if i == 30 { T0 - 1 } else { T0 + DAY } })).collect();
    r.store.put(&keys::AREGOLAND_CONTACT_OUTBOX, Value::Array(jobs).to_string().as_bytes()).unwrap();
    let a = r.act("outbox", json!({ "op": "add", "item": json!({ "kind": "sym-pairing", "targetDeviceId": "neu", "queuedAt": T0 }).to_string(), "now": T0 })).unwrap();
    let dropped: Vec<Value> = serde_json::from_str(a["dropped"].as_str().unwrap()).unwrap();
    assert_eq!(dropped.len(), 1);
    assert_eq!(dropped[0]["targetDeviceId"], json!("t30"), "the ended one goes, not the oldest running one");
    assert_eq!(r.outbox().len(), 50);
}

#[test]
fn a_decline_holds_thirty_days_and_no_longer() {
    let mut r = rig();
    r.act("requests", json!({ "op": "decline", "id": C1, "now": T0 })).unwrap();
    for (at, held) in [(T0, true), (T0 + 30 * DAY, true), (T0 + 30 * DAY + 1, false)] {
        assert_eq!(r.ask("requests", json!({ "q": "declined", "id": C1, "now": at })).unwrap(), json!(held), "{at}");
    }
    // A forged mark (text, future) is no decline, and old marks are swept.
    r.store.put(&keys::AREGOLAND_CONTACT_REQUESTS_DECLINED, json!({ C2: "1792584000000", "old": T0 - 40 * DAY }).to_string().as_bytes()).unwrap();
    assert_eq!(r.ask("requests", json!({ "q": "declined", "id": C2, "now": T0 })).unwrap(), json!(false));
    r.act("requests", json!({ "op": "decline", "id": C1, "now": T0 })).unwrap();
    assert!(!r.stored(&keys::AREGOLAND_CONTACT_REQUESTS_DECLINED).unwrap().contains("old"));
    // A request to a profile is its own entry; the page's is untouched by its removal.
    let req = |idt: Option<&str>| json!({ "deviceId": C1, "displayName": "x", "receivedAt": T0, "identityId": idt }).to_string();
    r.act("requests", json!({ "op": "add", "req": req(None) })).unwrap();
    r.act("requests", json!({ "op": "add", "req": req(Some("p1")) })).unwrap();
    r.act("requests", json!({ "op": "remove", "id": C1, "identityId": "p1" })).unwrap();
    assert!(!r.ask("requests", json!({ "q": "get", "id": C1 })).unwrap().is_null());
    assert!(r.ask("requests", json!({ "q": "get", "id": format!("{C1}@p1") })).unwrap().is_null());
}

#[test]
fn a_server_answer_never_overwrites_a_local_block_or_a_pending_push() {
    let mut r = rig();
    r.act("policy", json!({ "op": "set", "p": "block" })).unwrap();
    let d = r.act("policy", json!({ "op": "fetched", "data": "{\"accept\":true}" })).unwrap();
    assert_eq!((d["value"].clone(), d["push"].clone()), (json!("block"), json!(true)));
    r.act("policy", json!({ "op": "set", "p": "allow" })).unwrap();
    r.act("policy", json!({ "op": "pushed", "ok": false, "mark": true })).unwrap();
    let d = r.act("policy", json!({ "op": "fetched", "data": "{\"accept\":false}" })).unwrap();
    assert_eq!((d["value"].clone(), d["push"].clone()), (json!("allow"), json!(true)));
    // A broken answer is the TypeError the web caught (`null`), and changes nothing.
    assert!(matches!(r.act("policy", json!({ "op": "fetched", "data": "null" })), Err(CoreError::Refused("people-type-error"))));
    assert_eq!(r.ask("policy", json!({ "q": "setting" })).unwrap(), json!("allow"));
    // The first sync keeps a block; a value that is no choice is ignored.
    let mut r = rig();
    r.act("policy", json!({ "op": "set", "p": "block" })).unwrap();
    r.act("policy", json!({ "op": "apply", "value": "\"allow\"" })).unwrap();
    assert_eq!(r.ask("policy", json!({ "q": "setting" })).unwrap(), json!("block"));
    r.act("policy", json!({ "op": "apply", "value": "\"open\"" })).unwrap();
    assert_eq!(r.ask("policy", json!({ "q": "setting" })).unwrap(), json!("block"));
}
