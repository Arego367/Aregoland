//! What a device takes back from its Nest against the web app's vectors
//! (nest-in.json, 4931z; writer `scripts/native-shared/vectors/nest-in.ts`,
//! written from `p2p-manager.ts` before these rules ran on the core, the real
//! manager's `ingestFromNest` and `ingestFromNestBody` with the line's handler
//! standing in). Every mail is asked of card App's part `nestin` as the
//! adapter asks it: refused mails hand no frame, taken ones hand exactly the
//! frames the core names (a body: its first frame and one frame per cut,
//! each with its index and the cut's data), and filed is what the web said.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/nest-in.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "nestin": { "q": q, "a": a.to_string() } })).unwrap()
}

fn b64(bytes: &[u8]) -> String {
    const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() { A[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

#[test]
fn every_nest_mail_as_the_web_took_it() {
    let doc = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 50);
    let (mut took, mut refused) = (0, 0);
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let handed: Value = serde_json::from_str(s["handed"].as_str().unwrap()).unwrap();
        let handed = handed.as_array().unwrap();
        let verdicts: Value = serde_json::from_str(s["verdicts"].as_str().unwrap()).unwrap();
        let ret = s["ret"].as_bool().unwrap();
        if s["peer"] == json!(false) {
            assert!(!ret && handed.is_empty(), "{name}: no peer, nothing taken");
            continue;
        }
        let count = if s["kind"] == json!("mail") {
            let p = ask(&m, "mail", json!({ "tag": s["tag"], "payload": s["payload"] }));
            if p["take"] != json!(true) {
                refused += 1;
                assert!(!ret && handed.is_empty(), "{name}: refused, yet {handed:?}");
                continue;
            }
            let frames: Value = serde_json::from_str(p["frames"].as_str().unwrap()).unwrap();
            frames.as_array().unwrap().len()
        } else {
            let form: Value = serde_json::from_str(s["form"].as_str().unwrap()).unwrap();
            let bytes = s["bytes"].as_str().unwrap().as_bytes();
            let p = ask(&m, "body", json!({ "form": form, "size": bytes.len() }));
            if p["take"] != json!(true) {
                refused += 1;
                assert!(!ret && handed.is_empty(), "{name}: refused, yet {handed:?}");
                continue;
            }
            let unit = p["unit"].as_f64().unwrap() as usize;
            let total = p["total"].as_f64().unwrap() as usize;
            for (i, cut) in bytes.chunks(unit.max(1)).enumerate().take(total) {
                let frame: Value = serde_json::from_str(handed[i + 1][1].as_str().unwrap()).unwrap();
                assert_eq!(frame["idx"], json!(i), "{name}: the index");
                let data = if p["cut"] == json!("b64") { b64(cut) } else { String::from_utf8_lossy(cut).into_owned() };
                assert_eq!(frame["data"], json!(data), "{name}: the data of chunk {i}");
            }
            total + 1
        };
        took += 1;
        assert_eq!(handed.len(), count, "{name}: the frames handed");
        let answered: Vec<Value> = (0..count).map(|i| verdicts.get(i).cloned().unwrap_or(json!(true))).filter(|v| v != &json!("none")).collect();
        assert_eq!(ask(&m, "filed", json!({ "verdicts": answered })), json!(ret), "{name}: filed");
    }
    assert!(took > 10 && refused > 10, "{took} {refused}");
}
