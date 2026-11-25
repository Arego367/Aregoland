//! The house chat's verdicts and the house images' load passes (5201h, card
//! 6) against the web app's vectors (house-chat-verdicts.json; writer
//! `scripts/native-shared/vectors/house-chat-verdicts.ts`, written before
//! `space-chats.ts` and `space-image-transfer.ts` asked these rules of the
//! core). The checks themselves (signatures, keys, sealing, downloads) stay
//! on the web: the rig feeds the core what each check saw and must reach the
//! web's verdict; the image steps are replayed on the core's clock rules.

mod people_rig;

use aregoland_core::viewmodel::{AppModel, Card};
use people_rig::*;
use serde_json::{json, Map, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-chat-verdicts.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// A question of part `roles`; `Date.parse` of a text the core does not read itself is `NaN`.
fn ask(m: &AppModel, op: &str, args: Value) -> Value {
    let mut answers = Map::new();
    for _ in 0..5 {
        let mut q = Map::new();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), Value::Object(answers.clone()));
        for (k, v) in args.as_object().unwrap() {
            q.insert(k.clone(), json!(v.to_string()));
        }
        let v = m.query(Card::House, json!({ "roles": q })).unwrap_or_else(|e| panic!("{op}: {e}"));
        if let Some(need) = v.get("need").filter(|_| v.is_object()) {
            for n in need.as_array().unwrap() {
                assert_eq!(n["fn"], "dateParse", "{op}");
                answers.insert(n["key"].as_str().unwrap().into(), Value::Null);
            }
            continue;
        }
        return match v {
            Value::String(t) => serde_json::from_str(&t).unwrap(),
            other => other,
        };
    }
    panic!("{op}: still asking");
}

fn row<'a>(v: &'a Value, list: &str, name: &str) -> &'a Value {
    v[list].as_array().unwrap().iter().find(|s| s["name"] == name).unwrap_or_else(|| panic!("no {list} {name}"))
}

/// A message with the fields `verifyNext` reads, rebuilt from the facts.
fn shaped(facts: &Value, name: &str, v: &Value) -> Value {
    let mut m = json!({ "id": "m", "channelId": "ch-v", "authorId": "a", "timestamp": "2026-10-05T10:00:00.000Z" });
    if facts["sig"] == true {
        m["sig"] = json!("c2ln");
    }
    if facts["key"] == true {
        m["senderPublicKeyJwk"] = json!({ "kty": "EC" });
    }
    match facts["sig2Check"].as_str() {
        Some("verify") => m["sig2"] = json!("c2ln"),
        Some("invalid") if name.contains("no text") => m["sig2"] = json!(5),
        Some("invalid") if name.contains("does not parse") => m["timestamp"] = json!("gestern"),
        Some("invalid") => m["timestamp"] = json!(chrono_iso(v["sig2From"].as_i64().unwrap() + 60_000)),
        _ => {}
    }
    m
}

fn chrono_iso(ms: i64) -> String {
    // The writer's "after the cut-over": 2026-10-20T00:00:00Z + 60 s.
    assert_eq!(ms, 1_792_454_460_000);
    "2026-10-20T00:01:00.000Z".into()
}

#[test]
fn the_rejected_marks() {
    let v = doc();
    let r = rig();
    let marked = row(&v, "rejected", "marked")["seen"].as_array().unwrap().clone();
    let fp = marked[1].as_str().unwrap().rsplit(':').next().unwrap().to_string();
    let marks = ask(&r.m, "rejectedMarks", json!({ "id": "m-r1", "fingerprint": fp }));
    assert_eq!(json!([marks["probe"], marks["exact"]]), json!(marked));
    assert_eq!(ask(&r.m, "rejectedMarks", json!({ "id": "m-r1", "fingerprint": null }))["exact"], Value::Null);
    assert_eq!(row(&v, "rejected", "the same copy again")["ret"], json!(true));
    // Another id is another probe: never known.
    assert_ne!(ask(&r.m, "rejectedMarks", json!({ "id": "m-r2" }))["probe"], marks["probe"]);
    assert_eq!(row(&v, "rejected", "a copy of another id")["ret"], json!(false));
    // A number id reads as JavaScript's template wrote it.
    let num = row(&v, "rejected", "a number id marked")["seen"].as_array().unwrap().clone();
    let fp7 = num[1].as_str().unwrap().rsplit(':').next().unwrap().to_string();
    let m7 = ask(&r.m, "rejectedMarks", json!({ "id": 7, "fingerprint": fp7 }));
    assert_eq!(json!([m7["probe"], m7["exact"]]), json!([num[0], num[1]]));
}

#[test]
fn the_signature_verdict_order() {
    let v = doc();
    let r = rig();
    for case in v["verify"].as_array().unwrap() {
        let (name, facts) = (case["name"].as_str().unwrap(), &case["facts"]);
        let msg = shaped(facts, name, &v);
        let mut passed: Vec<&str> = Vec::new();
        let mut failed = false;
        let verdict = loop {
            let next = ask(&r.m, "verifyNext", json!({ "msg": msg, "passed": passed, "failed": failed }));
            let next = next.as_str().unwrap().to_string();
            let held = match next.as_str() {
                "key" => facts["keyOk"].as_bool().unwrap(),
                "sig" => facts["sigOk"].as_bool().unwrap(),
                "sig2" => facts["sig2Ok"].as_bool().unwrap(),
                done => break done.to_string(),
            };
            if held {
                passed.push(match next.as_str() { "key" => "key", "sig" => "sig", _ => "sig2" });
            } else {
                failed = true;
            }
        };
        assert_eq!(json!(verdict), case["ret"], "{name}");
    }
}

#[test]
fn the_decrypt_classes() {
    let v = doc();
    let r = rig();
    for case in v["decrypt"].as_array().unwrap() {
        let (name, f) = (case["name"].as_str().unwrap(), &case["facts"]);
        let mut msg = json!({ "id": "m", "channelId": "ch", "authorId": "a" });
        if f["enc"] == true {
            msg["enc"] = json!({ "algo": "aes-gcm-v1", "iv": "aXY=", "ct": "Y3Q=" });
        }
        let key = ask(&r.m, "decryptKey", json!({ "msg": msg, "received": f["received"] == true, "own": f["own"] == true }));
        let got = match key.as_str().unwrap() {
            k @ ("not_encrypted" | "missing_key") => json!(k),
            k => ask(&r.m, "decryptOutcome", json!({ "key": k, "outcome": f["outcome"] })),
        };
        assert_eq!(got, case["ret"], "{name}");
    }
}

#[test]
fn the_image_load_passes() {
    let v = doc();
    let r = rig();
    // The transient failure's backoff on the core's clock: a try whenever `imgMayTry` lets it.
    let (mut failures, mut not_before) = (Value::Null, Value::Null);
    for s in v["images"].as_array().unwrap().iter().take(7) {
        let at = s["at"].as_i64().unwrap();
        let may = ask(&r.m, "imgMayTry", json!({ "notBefore": not_before, "now": at }));
        assert_eq!(may, json!(!s["downloads"].as_array().unwrap().is_empty()), "{}", s["name"]);
        if may == json!(true) {
            assert_eq!(ask(&r.m, "imgFailure", json!({ "kind": "transient" })), json!("backoff"));
            let b = ask(&r.m, "imgBackoff", json!({ "failures": failures, "now": at }));
            failures = b["failures"].clone();
            not_before = b["notBefore"].clone();
        }
    }
    assert_eq!(failures, json!(4));
    // A permanent failure is marked for good and not loaded again.
    assert_eq!(ask(&r.m, "imgFailure", json!({ "kind": "permanent" })), json!("markFailed"));
    let bad = row(&v, "images", "a key that does not open: marked for good");
    assert_eq!(bad["iconFailed"], bad["downloads"][0]);
    let emoji = row(&v, "images", "an emoji bundle that is no JSON: marked for good");
    assert_eq!(emoji["emojiFailed"], emoji["downloads"][0]);
    // Passes while superseded: at most four.
    let mut passes = 0;
    loop {
        passes += 1;
        if ask(&r.m, "imgPassAgain", json!({ "pass": passes - 1, "superseded": true, "rerun": false })) != json!(true) {
            break;
        }
    }
    assert_eq!(passes, row(&v, "images", "a ref that keeps changing under the download: four passes")["downloads"].as_array().unwrap().len());
    // A call during the download: one more pass, then calm.
    assert_eq!(ask(&r.m, "imgPassAgain", json!({ "pass": 0, "superseded": false, "rerun": true })), json!(true));
    assert_eq!(ask(&r.m, "imgPassAgain", json!({ "pass": 1, "superseded": false, "rerun": false })), json!(false));
    assert_eq!(row(&v, "images", "a newer ref during the download: loaded in the same run")["downloads"].as_array().unwrap().len(), 2);
}
