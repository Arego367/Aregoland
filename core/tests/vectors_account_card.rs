//! The account card's pairing guards and vault fingerprint, against the web
//! app's vectors (account-card.json, 3642o; writer
//! `scripts/native-shared/vectors/account-card.ts`, written before the web ran
//! them on the core): card 2 replays every step through the JSON face the
//! web's adapters use (`pairing-ack-proof.ts`, `pairing-code-gate.ts`,
//! `device-pairing.ts`, `eudi-recovery.ts`) and gives the same answers.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-card.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    AppModel::new(cx)
}

fn act(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::Account, json!({ "pairing": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
}

fn ask(m: &AppModel, q: Value) -> Result<Value, CoreError> {
    m.query(Card::Account, json!({ "pairing": q }))
}

/// A JSON text answer, read back as the adapter's `JSON.parse` does.
fn parsed(v: &Value) -> Value {
    match v {
        Value::String(t) => serde_json::from_str(t).unwrap(),
        Value::Null => Value::Null,
        other => panic!("not a text answer: {other}"),
    }
}

/// The step without the members the adapter does not send.
fn members(step: &Value, skip: &[&str]) -> Value {
    let mut m = step.as_object().unwrap().clone();
    for k in skip {
        m.remove(*k);
    }
    Value::Object(m)
}

#[test]
fn the_table_is_the_webs() {
    let v = vectors();
    let read = model().read(Card::Account).unwrap();
    assert_eq!(read["pairing"], v["table"]);
}

#[test]
fn nonces_and_verdicts_step_by_step() {
    let v = vectors();
    let mut m = model();
    for step in v["nonces"].as_array().unwrap() {
        let op = step["op"].as_str().unwrap();
        let got = match op {
            "remember" | "forget" => act(&mut m, members(step, &["ret"])),
            "judgeAck" | "judgeJoined" | "joinedKeyData" | "normalizedId" => {
                let mut q = members(step, &["ret", "op"]);
                q["q"] = json!(op);
                ask(&m, q).unwrap_or_else(|e| panic!("{step}: {e}"))
            }
            "ackProof" => {
                let mut q = members(step, &["ret", "op"]);
                q["q"] = json!(op);
                match ask(&m, q) {
                    Ok(p) => json!({ "ret": p }),
                    Err(CoreError::Refused(_)) => json!({ "error": true }),
                    Err(e) => panic!("{step}: {e}"),
                }
            }
            other => panic!("no op {other}"),
        };
        assert_eq!(got, step["ret"], "{step}");
    }
}

#[test]
fn the_typed_code() {
    let v = vectors();
    let m = model();
    for c in v["codes"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "normalizeCode", "input": c["input"] })).unwrap(), c["ret"], "{}", c["input"]);
    }
}

#[test]
fn the_anchor_inbox_step_by_step() {
    let v = vectors();
    let mut m = model();
    for sc in v["inbox"].as_array().unwrap() {
        // The adapter opens its inbox at the first add; before, it is inbox 0.
        let mut inbox = 0u64;
        for step in sc["steps"].as_array().unwrap() {
            let got = match step["op"].as_str().unwrap() {
                "add" => {
                    if inbox == 0 {
                        inbox = act(&mut m, json!({ "op": "inboxOpen" })).as_u64().unwrap();
                    }
                    act(&mut m, json!({ "op": "inboxAdd", "inbox": inbox, "anchor": step["anchor"].to_string() }))
                }
                "clear" => {
                    let r = if inbox == 0 { Value::Null } else { act(&mut m, json!({ "op": "inboxClear", "inbox": inbox })) };
                    inbox = 0;
                    r
                }
                "flags" => ask(&m, json!({ "q": "inbox", "inbox": inbox })).unwrap(),
                "pick" => {
                    let mut r = ask(&m, json!({ "q": "pick", "inbox": inbox, "typed": step["typed"] })).unwrap();
                    if let Some(a) = r.get("anchor").cloned() {
                        r["anchor"] = parsed(&a);
                    }
                    r
                }
                other => panic!("no op {other}"),
            };
            assert_eq!(got, step["ret"], "{}: {step}", sc["name"]);
        }
    }
}

#[test]
fn reading_an_opened_anchor() {
    let v = vectors();
    let m = model();
    for a in v["anchors"].as_array().unwrap() {
        let got = ask(&m, json!({ "q": "readAnchor", "plain": a["plain"] }));
        if a["error"] == json!(true) {
            assert!(matches!(got, Err(CoreError::Refused("device_pairing_bad_anchor"))), "{}: {got:?}", a["plain"]);
        } else {
            assert_eq!(parsed(&got.unwrap()), a["ret"], "{}", a["plain"]);
        }
    }
}

#[test]
fn the_compact_device_code() {
    let v = vectors();
    let m = model();
    for c in v["qr"].as_array().unwrap() {
        let got = parsed(&ask(&m, json!({ "q": "deviceCode", "body": c["body"] })).unwrap());
        assert_eq!(got, c["ret"], "{}", c["body"]);
        assert_eq!(got, c["adp1"], "{} (ADP1)", c["body"]);
    }
}

#[test]
fn the_vault_fingerprint() {
    let v = vectors();
    let m = model();
    for f in v["fingerprints"].as_array().unwrap() {
        let got = m.query(Card::Account, json!({ "recovery": { "q": "fingerprint", "vault": f["vault"].to_string() } })).unwrap();
        assert_eq!(got, f["ret"], "{}", f["vault"]);
    }
}
