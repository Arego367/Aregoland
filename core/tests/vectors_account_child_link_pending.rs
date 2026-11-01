//! The account card's child link pending part (3900ae) against the web
//! app's vectors (account-child-link-pending.json; writer
//! `scripts/native-shared/vectors/account-child-link-pending.ts`, written
//! before the web ran them on the core): every step through card 2's JSON
//! face as `child-link-pending.ts` and `child-link-requests.ts` call it — the
//! web's messages with their real keys and signatures checked by the core,
//! the tickets the web drew taken from what it stored, the server's answers
//! as the writer faked them —, the same answers, the same bytes in the
//! pending links, the incoming requests and the tickets, the same frames to
//! the same devices, and an event exactly where the web sent one.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const TTL: f64 = 24.0 * 60.0 * 60.0 * 1000.0;

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "childLinkPending": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "childLinkPending": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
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
    fn requests(&self) -> Vec<Value> {
        self.store.get(&keys::AREGOLAND_CHILD_LINK_REQUESTS).unwrap().map_or(Vec::new(), |b| serde_json::from_slice(&b).unwrap())
    }
}

/// Whether a write answered `{saved}` — the web sends its event then.
fn saved(v: &Value) -> bool {
    v.get("saved").is_some()
}

#[test]
fn the_pending_links_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-child-link-pending.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let me = v["ids"]["me"].as_str().unwrap();
    let kid = v["ids"]["kid"].as_str().unwrap();
    let steps = v["steps"].as_array().unwrap();
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    let (pk, rk, tk) = (&keys::AREGOLAND_CHILD_LINK_PENDING, &keys::AREGOLAND_CHILD_LINK_REQUESTS, &keys::AREGOLAND_CHILD_LINK_TICKETS);
    let (mut sent, mut taken) = (0, 0);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("pending step {i} {} {}", step["op"], step["label"]);
        let before = steps.get(i.wrapping_sub(1)).map_or(step["now"].as_i64().unwrap(), |p| p["now"].as_i64().unwrap());
        now.store(before, Ordering::SeqCst);
        let mut events: Vec<&str> = Vec::new();
        let mut relayed: Vec<Value> = Vec::new();
        let ret: Value = match step["op"].as_str().unwrap() {
            "raw" | "beKid" | "beMe" => {
                r.set(pk, &step["pending"]);
                r.set(rk, &step["requests"]);
                r.set(tk, &step["tickets"]);
                step["ret"].clone()
            }
            "clock" => {
                now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
                Value::Null
            }
            "issue" => {
                // The ticket the web drew (card 2, part `childConsent`, 3900c), from what it stored.
                let after: Vec<Value> = serde_json::from_str(step["tickets"].as_str().unwrap()).unwrap();
                let last = after.last().unwrap();
                r.m.act(Card::Account, json!({ "childConsent": { "op": "issue", "ticket": last["ticket"], "ttl": TTL } })).unwrap();
                json!(true)
            }
            "frames" => {
                let f: Vec<Value> = serde_json::from_str(r.ask(json!({ "q": "frames", "ttl": TTL })).as_str().unwrap()).unwrap();
                relayed = f;
                Value::Null
            }
            "save" => {
                let out = r.act(json!({ "op": "save", "entry": step["entry"] }));
                if saved(&out) { events.push("aregoland-child-link-pending-changed"); }
                json!(out["stored"] == json!(true))
            }
            op @ ("markDeclined" | "clear") => {
                let parent = match step["parent"].as_str().unwrap() {
                    "stranger" => v["ids"]["stranger"].as_str().unwrap(),
                    _ => "NOBODY",
                };
                let out = r.act(json!({ "op": op, "parent": parent }));
                if saved(&out) { events.push("aregoland-child-link-pending-changed"); }
                Value::Null
            }
            "clearAll" => {
                let out = r.act(json!({ "op": "clearAll" }));
                if saved(&out) { events.push("aregoland-child-link-pending-changed"); }
                Value::Null
            }
            "attach" => {
                let mut a = json!({ "op": "attach", "parent": step["parent"], "consent": step["consent"] });
                if let Some(ts) = step.get("childTs") { a["childTs"] = ts.clone(); }
                let out = r.act(a);
                if saved(&out) { events.push("aregoland-child-link-pending-changed"); }
                out["attached"].clone()
            }
            "consentDeclined" => {
                let ts = if step["label"] == json!("another request time") {
                    "x".to_string()
                } else {
                    let pending: Vec<Value> = serde_json::from_str(r.ask(json!({ "q": "pending" })).as_str().unwrap()).unwrap();
                    pending.iter().find(|e| e["parentId"] == json!(me)).unwrap()["timestamp"].as_str().unwrap().to_string()
                };
                let out = r.act(json!({ "op": "consentDeclined", "parent": me, "guardian": v["ids"]["eg"], "childTs": ts }));
                if saved(&out) { events.push("aregoland-child-link-pending-changed"); }
                Value::Null
            }
            "expired" => {
                let first = r.ask(json!({ "q": "pending" }));
                let Some(aregoland_core::jsv::jv::Jv::Arr(list)) = aregoland_core::jsv::jv::Jv::parse(first.as_str().unwrap()) else { panic!("{at}") };
                r.ask(json!({ "q": "expired", "entry": list[0].text(), "ttl": TTL }))
            }
            "release" => {
                // The web revokes the anchors of the due ones (card 4); the core books the release.
                let due = r.ask(json!({ "q": "dueAnchors", "ttl": TTL }));
                let out = r.act(json!({ "op": "anchorsReleased", "ttl": TTL }));
                if saved(&out) { events.push("aregoland-child-link-pending-changed"); }
                assert_eq!(due.as_array().unwrap().len() as u64, step["ret"].as_u64().unwrap(), "{at}: due");
                step["ret"].clone()
            }
            "accept" => {
                let out = r.act(json!({ "op": "acceptRequest", "message": step["msgText"], "me": me, "myChild": false, "ttl": TTL }));
                if out["accepted"] == json!(true) {
                    events.push("aregoland-child-link-requests-changed");
                    taken += 1;
                }
                json!(out["accepted"] == json!(true) && out["stored"] == json!(true))
            }
            "load" => {
                let out = r.act(json!({ "op": "loadRequests", "ttl": TTL }));
                if saved(&out["saved"]) { events.push("aregoland-child-link-requests-changed"); }
                json!(serde_json::from_str::<Vec<Value>>(out["live"].as_str().unwrap()).unwrap().len())
            }
            "confirm" => {
                let live = r.act(json!({ "op": "loadRequests", "ttl": TTL }));
                let reqs: Vec<Value> = serde_json::from_str(live["live"].as_str().unwrap()).unwrap();
                match reqs.first() {
                    None => json!("none"),
                    Some(req) => {
                        let status = step["status"].as_u64().unwrap();
                        let code = step["error_code"].as_str().unwrap_or_default();
                        let child = req["childId"].clone();
                        let drop = if status == 200 {
                            r.act(json!({ "op": "confirmed", "child": child, "timestamp": req["timestamp"] }));
                            true
                        } else {
                            r.ask(json!({ "q": "dropsRequest", "code": code })) == json!(true)
                        };
                        if drop {
                            let out = r.act(json!({ "op": "removeRequest", "child": child }));
                            if saved(&out) { events.push("aregoland-child-link-requests-changed"); }
                        }
                        json!(format!("{}:{status}:{code}", status == 200))
                    }
                }
            }
            "decline" => {
                let reqs = r.requests();
                match reqs.first() {
                    None => json!("none"),
                    Some(req) => {
                        let out = r.act(json!({ "op": "removeRequest", "child": req["childId"] }));
                        if saved(&out) { events.push("aregoland-child-link-requests-changed"); }
                        // The decline the web signed went to the child: its signed string is the core's.
                        let rec = &step["relayed"][0];
                        let data = r.ask(json!({ "q": "declineData", "guardian": me, "child": req["childId"], "timestamp": rec["message"]["timestamp"] }));
                        assert!(data.as_str().unwrap().contains("child_link_declined"), "{at}");
                        relayed = vec![json!({ "target": rec["target"], "message": rec["message"] })];
                        json!("declined")
                    }
                }
            }
            "remove" => {
                let out = r.act(json!({ "op": "removeRequest", "child": "NOBODY" }));
                if saved(&out) { events.push("aregoland-child-link-requests-changed"); }
                Value::Null
            }
            "verifyDecline" => {
                let out = r.ask(json!({ "q": "verifyDecline", "message": step["msg"], "me": kid, "ttl": TTL }));
                if out == json!(me) { json!("me") } else { out }
            }
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        assert_eq!(ret, step["ret"], "{at}");
        assert_eq!(r.get(pk), step["pending"], "{at}: pending");
        assert_eq!(r.get(rk), step["requests"], "{at}: requests");
        assert_eq!(r.get(tk), step["tickets"], "{at}: tickets");
        let want: Vec<&str> = step["events"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        assert_eq!(events, want, "{at}: events");
        sent += relayed.len();
        assert_eq!(json!(relayed), step["relayed"], "{at}: frames");
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
    }
    assert!(sent >= 8 && taken >= 5, "sent {sent}, taken {taken}");
}
