//! Card 10's secret hand-over (5200w, `core/src/cards/cloud/nest_handover.rs`)
//! against the web app's vectors (nest-handover-flow.json; writer
//! `scripts/native-shared/vectors/nest-handover-flow.ts`, written before
//! `nest-secret-handover.ts` asked the core). Every case's diagnosis line —
//! the verdict and its `why` — replays here from the scripted answers; the
//! keys, seals and signatures (fresh per run) are held byte for byte through
//! the web adapter, the rules asserted in `attack_nest_handover_flow.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn nest_handover_flow_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/nest-handover-flow.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ask = |q: Value| match m.query(Card::Cloud, json!({ "nestHandover": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    };
    let line = |v: &Value| -> Value {
        let why = v.get("why").cloned().unwrap_or(Value::Null);
        ask(json!({ "q": "silentLine", "result": v["result"], "why": why.to_string() }))
    };
    let info_ok = json!({ "deviceId": "N", "publicKeyJwk": { "kty": "EC" }, "mat": 1 });
    let mut n = 0;
    for c in doc["cases"].as_array().unwrap() {
        let name = c["name"].as_str().unwrap();
        let first = &c["runs"][0];
        let want = format!("{}", first["line"].as_str().unwrap());
        let v = match name {
            "GET 404: a Nest from before" => ask(json!({ "q": "handoverGet", "status": 404, "ok": false })),
            "GET 500" => ask(json!({ "q": "handoverGet", "status": 500, "ok": false })),
            "GET no answer" => ask(json!({ "q": "handoverNet", "stage": "get" })),
            "GET unreadable" => ask(json!({ "q": "handoverInfo", "info": "null" })),
            "GET without id" => ask(json!({ "q": "handoverInfo", "info": json!({ "publicKeyJwk": { "kty": "EC" }, "mat": 1 }).to_string() })),
            "GET without mat" => ask(json!({ "q": "handoverInfo", "info": json!({ "deviceId": "N", "publicKeyJwk": { "kty": "EC" } }).to_string() })),
            "GET mat as text" => ask(json!({ "q": "handoverInfo", "info": json!({ "deviceId": "N", "publicKeyJwk": { "kty": "EC" }, "mat": "1" }).to_string() })),
            "this device not listed" => ask(json!({ "q": "handoverCluster", "self": "missing", "listed": true, "storage": true })),
            "the device list down" | "no EUDI hash" => ask(json!({ "q": "handoverCluster", "self": "unanswered", "listed": false, "storage": false })),
            "the Nest not on the list" => ask(json!({ "q": "handoverCluster", "self": "listed", "listed": false, "storage": false })),
            "the Nest no storage device" => ask(json!({ "q": "handoverCluster", "self": "listed", "listed": true, "storage": false })),
            "handed" => ask(json!({ "q": "handoverPost", "ok": true, "status": 200, "error": "null" })),
            "POST 409" => ask(json!({ "q": "handoverPost", "ok": false, "status": 409, "error": "null" })),
            "POST 403 with error" => ask(json!({ "q": "handoverPost", "ok": false, "status": 403, "error": "\"not_member\"" })),
            "POST 403 error of another form" => ask(json!({ "q": "handoverPost", "ok": false, "status": 403, "error": "\"Not Member!\"" })),
            "POST 500" => ask(json!({ "q": "handoverPost", "ok": false, "status": 500, "error": "\"disk\"" })),
            "POST no answer" => ask(json!({ "q": "handoverNet", "stage": "post" })),
            "quiet window: twice within ten minutes" | "quiet window: again after ten minutes" => ask(json!({ "q": "handoverPost", "ok": false, "status": 403, "error": "\"x\"" })),
            "needs a touch" => json!({ "result": "needs_touch" }),
            // The self-certification is the web's (the key's check); its verdict line is the core's.
            "the key does not certify the id" => json!({ "result": "not_own", "why": "key_not_self_certifying" }),
            "a failed signature is forgotten" => json!({ "result": "cancelled" }),
            _ => {
                // „current": this or a newer secret is there — the why names both stamps.
                assert!(ask(json!({ "q": "handoverInfo", "info": info_ok.to_string() })).is_null());
                let parts: Vec<&str> = want.split(' ').collect();
                let nest = parts[1].trim_start_matches("nest=");
                let own = parts[2].trim_start_matches("own=");
                json!({ "result": "current", "why": ask(json!({ "q": "handoverCurrentWhy", "rotatedAt": json!(nest).to_string(), "own": own })) })
            }
        };
        assert_eq!(line(&v), json!(want), "{name}");
        assert_eq!(ask(json!({ "q": "handed", "result": v["result"] })), first["ret"], "{name}");
        // The quiet window and the forgotten prompt.
        if let Some(second) = c["runs"].get(1) {
            let skipped = second["line"].as_str().unwrap().starts_with("result=skipped");
            let gap = if name.contains("within") { 5.0 * 60_000.0 } else if name.contains("after ten") { 10.0 * 60_000.0 } else { 1000.0 };
            let forgotten = ask(json!({ "q": "silentForget", "result": v["result"] })) == true;
            let due = forgotten || ask(json!({ "q": "silentDue", "triedAt": "0", "now": gap })) == true;
            assert_eq!(due, !skipped, "{name}");
        }
        n += 1;
    }
    assert_eq!(n, 25);
}
