//! Card 2's forwarding to the guardians (cover 4456, piece 4456aa) against
//! the web app's vectors (parent-inbox-forwarding.json; writer
//! `scripts/native-shared/vectors/parent-inbox-forwarding.ts`, written before
//! `parent-inbox.ts` asked the core): every step through the part
//! `parentInbox` as the adapter asks it — the tier, the child status, the
//! level and the store failure as handed in. The queue and the sealing are
//! the web's: each payload the core builds is the one that landed in the
//! relay queue, the gate says `silent` exactly where the web did, and the
//! once-a-day mark refuses exactly where the queue stayed as it was.

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

fn text(v: &Value) -> Value {
    v.as_str().map_or(v.clone(), |t| serde_json::from_str(t).unwrap())
}

#[test]
fn the_forwarding_to_the_guardians_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/parent-inbox-forwarding.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 30, "too few steps");
    let now = Arc::new(AtomicI64::new(0));
    let n = now.clone();
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut m = AppModel::new(cx);
    let q = |m: &mut AppModel, b: Value| m.query(Card::Account, json!({ "parentInbox": b })).unwrap();
    let a = |m: &mut AppModel, b: Value| m.act(Card::Account, json!({ "parentInbox": b })).unwrap();
    let mut prev = json!([]);
    let (mut stubs, mut refusals, mut forgets) = (0, 0, 0);
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("forwarding step {i} {op} {}", step["label"]);
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let relays = &step["relays"];
        let tier = step["tier"].clone();
        match op {
            "clock" | "account" | "clear" => {}
            "waits" => assert_eq!(q(&mut m, json!({ "q": "waits", "sent": step["sent"] })), step["ret"], "{at}"),
            "reason" => assert_eq!(q(&mut m, json!({ "q": "reason", "sent": step["sent"], "failure": step["failure"] })), step["ret"], "{at}"),
            "stranger" => {
                let req = text(&step["req"]);
                let when = if step["at"].is_number() { step["at"].clone() } else { step["now"].clone() };
                let go = a(&mut m, json!({ "op": "mark", "from": req["fromDeviceId"], "kind": req["kind"], "now": when }))["go"] == json!(true);
                let changed = *relays != prev;
                if !go {
                    assert!(!changed, "{at}: the mark refused but the web queued");
                    refusals += 1;
                } else if changed {
                    let forms = q(&mut m, json!({ "q": "stranger", "req": step["req"] }));
                    let stub = text(&forms["stub"]);
                    let key = format!("stranger_request:{}", stub["from_device_id"].as_str().unwrap());
                    let got = relays.as_array().unwrap().iter().find(|i| i["key"] == key).unwrap_or_else(|| panic!("{at}: no {key}"));
                    assert_eq!(got["payload"], stub, "{at}: the stub");
                    stubs += 1;
                } else {
                    // Nothing new in the queue: the web's queue refused the full form
                    // (the mark goes again), or it took the same entry once more.
                    a(&mut m, json!({ "op": "forget", "from": req["fromDeviceId"], "kind": req["kind"], "at": when }));
                    forgets += 1;
                }
            }
            "scan" => {
                let payload = text(&q(&mut m, json!({ "q": "scan", "req": step["req"] })));
                let goes = q(&mut m, json!({ "q": "gate", "payload": payload.to_string(), "tier": tier })) == json!(true);
                assert_eq!(!goes, step["ret"] == "silent", "{at}: silent");
                if goes {
                    let key = format!("contact_scan_request:{}", payload["from_device_id"].as_str().unwrap());
                    let got = relays.as_array().unwrap().iter().find(|i| i["key"] == key).unwrap_or_else(|| panic!("{at}: no {key}"));
                    assert_eq!(got["payload"], payload, "{at}: the payload");
                }
            }
            "cloud" => {
                let out = q(&mut m, json!({ "q": "cloud", "provider": text(&step["provider"]), "label": text(&step["name"]), "child": step["child"], "fsk": step["fsk"] }));
                let goes = !out.is_null() && q(&mut m, json!({ "q": "gate", "payload": out, "tier": tier })) == json!(true);
                assert_eq!(!goes, step["ret"] == "silent", "{at}: silent");
                if goes {
                    let want = text(&out);
                    assert!(relays.as_array().unwrap().iter().any(|i| i["payload"] == want), "{at}: the payload {want} not queued");
                }
            }
            other => panic!("{at}: unknown op {other}"),
        }
        prev = relays.clone();
    }
    assert!(stubs >= 5 && refusals >= 2 && forgets >= 1, "{stubs} stubs, {refusals} refusals, {forgets} forgets");
}
