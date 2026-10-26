//! The backup's byte transfer against the web app's vectors
//! (cloud-backup-transfer.json, 3835az card 10; writer
//! `scripts/native-shared/vectors/cloud-backup-transfer.ts`, written before
//! the web ran them on the core): every listing read the same, and every
//! request the web put on the wire — signed URL and headers, page after page —
//! is the one the core builds; the refusals come at the same place.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-backup-transfer.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn text(v: &Value) -> Value {
    v.as_str().map(|s| serde_json::from_str(s).unwrap()).unwrap_or(Value::Null)
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Cloud, json!({ "backupTransfer": q })).unwrap()
}

/// The WHATWG parts the web hands in (`providerUrlParts`), for the vectors'
/// plain `https://host[:port]/path` endpoints.
fn parts(url: &str) -> Value {
    let url = url.trim();
    let rest = url.strip_prefix("https://").unwrap();
    let (host, path) = rest.split_once('/').map(|(h, p)| (h, format!("/{p}"))).unwrap_or((rest, "/".into()));
    let host = host.strip_suffix(":443").unwrap_or(host);
    json!({ "protocol": "https:", "host": host, "hostname": host.split(':').next().unwrap(), "pathname": path })
}

#[test]
fn every_listing_and_request_as_the_web_did_it() {
    let v = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let now = v["now"].clone();

    for l in v["listings"].as_array().unwrap() {
        assert_eq!(text(&ask(&m, json!({ "q": "listing", "xml": l["xml"] }))), text(&l["ret"]), "listing {}", l["xml"]);
    }
    for r in v["reach"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "reach", "provider": r["provider"] })) == "s3", r["ret"].as_bool().unwrap(), "reach {}", r["provider"]);
    }
    for n in v["network"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "isNetwork", "message": n["message"] })), n["ret"], "network {}", n["message"]);
    }

    for r in v["requests"].as_array().unwrap() {
        let name = r["name"].as_str().unwrap();
        let access = text(&r["access"]);
        let thrown = r["ret"]["throws"].as_str();
        let reach = ask(&m, json!({ "q": "reach", "provider": access["provider"] }));
        if reach != "s3" {
            let want = if reach == "nativeRequired" { "native_required" } else { "unsupported" };
            assert!(thrown.unwrap().contains(&format!("backup_transfer_provider_{want}:")), "{name}");
            continue;
        }
        let endpoint = access["config"]["endpoint"].as_str().unwrap().to_string();
        let cfg = ask(&m, json!({ "q": "config", "config": access["config"].to_string(), "parts": parts(&endpoint) }));
        if let Some(code) = cfg.get("throws") {
            assert_eq!(thrown, Some(format!("BackupTransferError: {}", code.as_str().unwrap()).as_str()), "{name}");
            continue;
        }
        let ep = parts(cfg["endpoint"].as_str().unwrap());
        let calls: Vec<Value> = r["calls"].as_array().unwrap().iter().map(text).collect();
        let answers = r["answers"].as_array().unwrap();
        let (op, arg) = (r["op"].as_str().unwrap(), &r["arg"]);
        if op == "list" {
            let (mut token, mut listed) = (Value::Null, Vec::new());
            for (i, call) in calls.iter().enumerate() {
                let s = ask(&m, json!({ "q": "signList", "config": cfg.to_string(), "endpoint": ep, "prefix": arg, "token": token, "now": now }));
                assert_eq!(json!({ "url": call["url"], "headers": call["headers"] }), s, "{name}: page {i}");
                assert_eq!(call["method"], "GET");
                let a = &answers[i];
                if a["status"] != 200 {
                    let detail: String = a["body"].as_str().unwrap_or("").chars().take(200).collect();
                    assert_eq!(thrown, Some(format!("BackupTransferError: backup_transfer_s3_list_{}: {detail}", a["status"]).as_str()), "{name}");
                    break;
                }
                let page = text(&ask(&m, json!({ "q": "listing", "xml": a["body"].as_str().unwrap_or("") })));
                listed.extend(page["objects"].as_array().unwrap().iter().cloned());
                token = page["nextToken"].clone();
                if token.is_null() {
                    assert_eq!(i + 1, calls.len(), "{name}: pages");
                    assert_eq!(text(&r["ret"]["ok"]), json!(listed), "{name}");
                }
            }
            continue;
        }
        assert_eq!(calls.len(), 1, "{name}");
        let call = &calls[0];
        let method = match op { "put" => "PUT", "get" => "GET", _ => "DELETE" };
        let hash = match call["body"].as_str() {
            Some(hex) => Sha256::digest((0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect::<Vec<u8>>()).iter().map(|b| format!("{b:02x}")).collect::<String>(),
            None => "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855".to_string(),
        };
        let s = ask(&m, json!({ "q": "sign", "config": cfg.to_string(), "endpoint": ep, "method": method, "key": arg, "payloadHash": hash, "now": now }));
        let mut headers = s["headers"].clone();
        if op == "put" {
            headers["Content-Type"] = json!("application/octet-stream");
        }
        assert_eq!(json!({ "method": method, "url": call["url"], "headers": call["headers"] }), json!({ "method": call["method"], "url": s["url"], "headers": headers }), "{name}");
    }

    let signed = text(&v["signed"]);
    let cfg = json!({ "endpoint": "https://nbg1.your-objectstorage.com", "region": "eu-central", "bucket": "mein-bucket", "accessKey": "AKIDEXAMPLE", "secretKey": "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", "pathPrefix": "/p" });
    let s = ask(&m, json!({ "q": "sign", "config": cfg.to_string(), "endpoint": parts("https://nbg1.your-objectstorage.com"), "method": "PUT", "key": "a/b c", "payloadHash": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "now": now }));
    assert_eq!(s, signed, "one signature");
}
