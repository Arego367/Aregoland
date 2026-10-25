//! The storage adapters' rules against the web app's vectors
//! (cloud-storage.json, 3835j card 10; writer
//! `scripts/native-shared/vectors/cloud-storage.ts`, written before the web
//! ran them on the core). The encodings, the signature, the config and
//! endpoint rules and the desktop binding are compared answer by answer; for
//! the adapters' calls, every request the web sent (the server saw it in the
//! vectors) is rebuilt from the core's rules — URL, signature headers,
//! Basic auth line, the parents a PUT creates first — and the answers' rules
//! (upload id, embedded error, NextCloud's MD5) are read off the servers'
//! stand-in answers.

use aregoland_core::crypto;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use aregoland_core::store::MemoryStore;
use serde_json::{json, Value};
use std::sync::Arc;

/// The S3 config of the vector writer (`S3`).
fn s3() -> Value {
    json!({ "endpoint": "https://nbg1.your-objectstorage.com/", "bucket": "mein-bucket", "accessKey": "AKIDEXAMPLE", "secretKey": "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", "region": "eu-central" })
}

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-storage.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    AppModel::new(cx)
}

fn ask(m: &AppModel, q: Value) -> Result<Value, String> {
    m.query(Card::Cloud, json!({ "storage": q })).map_err(|e| e.to_string())
}

/// A text that is JSON compared as a value.
fn as_value(v: &Value) -> Value {
    v.as_str().and_then(|s| serde_json::from_str(s).ok()).unwrap_or_else(|| v.clone())
}

fn pairs(o: &Value) -> Value {
    Value::Array(o.as_object().unwrap().iter().map(|(k, v)| json!([k, v])).collect())
}

fn call(c: &Value) -> Value {
    serde_json::from_str(c.as_str().unwrap()).unwrap()
}

#[test]
fn every_storage_step_as_the_web_did_it() {
    let v = vectors();
    let m = model();
    let mut checked = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        for (k, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let op = st["op"].as_str().unwrap();
            let at = format!("{} step {k} ({op} {})", sc["name"], st["call"]);
            let now = st["now"].as_i64().unwrap();
            match op {
                "encodeKey" => {
                    let got: Vec<Value> = st["values"].as_array().unwrap().iter().map(|x| ask(&m, json!({ "q": "encodeKey", "key": x })).unwrap()).collect();
                    assert_eq!(Value::Array(got), st["ret"], "{at}");
                }
                "canonicalQuery" => {
                    let got: Vec<Value> = st["values"].as_array().unwrap().iter().map(|x| ask(&m, json!({ "q": "canonicalQuery", "params": pairs(x) })).unwrap()).collect();
                    assert_eq!(Value::Array(got), st["ret"], "{at}");
                }
                "sign" => {
                    let mut q = json!({ "q": "sign", "config": st["cfg"].to_string(), "endpoint": st["parsed"], "method": st["method"], "key": st["key"], "payloadHash": st["payloadHash"], "now": now });
                    if let Some(query) = st.get("query") {
                        q["query"] = pairs(query);
                    }
                    assert_eq!(ask(&m, q).unwrap(), as_value(&st["ret"]), "{at}");
                }
                "readConfig" => {
                    for ((c, parts), want) in st["configs"].as_array().unwrap().iter().zip(st["parsed"].as_array().unwrap()).zip(st["ret"].as_array().unwrap()) {
                        match ask(&m, json!({ "q": "readS3", "config": c.to_string(), "parts": parts })) {
                            Ok(got) => assert_eq!(got, as_value(want), "{at}: {c}"),
                            Err(e) => {
                                let code = want["message"].as_str().unwrap();
                                assert!(e.ends_with(code), "{at}: {c}: core said {e}, web threw {want}");
                            }
                        }
                    }
                }
                "inspect" => {
                    for ((p, parts), want) in st["pairs"].as_array().unwrap().iter().zip(st["parsed"].as_array().unwrap()).zip(st["ret"].as_array().unwrap()) {
                        let info = ask(&m, json!({ "q": "inspect", "bucket": p[1], "parts": parts })).unwrap();
                        let problem = ask(&m, json!({ "q": "endpointProblem", "bucket": p[1], "parts": parts })).unwrap();
                        assert_eq!(json!({ "info": info, "problem": problem }), *want, "{at}: {p}");
                    }
                }
                "s3" => {
                    let cfg = ask(&m, json!({ "q": "readS3", "config": s3().to_string(), "parts": null })).unwrap();
                    let sent = call(&st["calls"][0]);
                    let headers = &sent["headers"];
                    let hash = headers["x-amz-content-sha256"].as_str().unwrap();
                    // The web hashed the body it sent; an empty body has the empty hash.
                    if let Some(body) = sent["body"].as_str() {
                        assert_eq!(hash, crypto::hex(&crypto::sha256(&[body.as_bytes()])), "{at}: payload hash");
                    }
                    let path = sent["url"].as_str().unwrap().strip_prefix("https://nbg1.your-objectstorage.com/mein-bucket/").unwrap();
                    let (key_enc, query) = path.split_once('?').map_or((path, None), |(a, b)| (a, Some(b)));
                    let key = st["key"].as_str().unwrap();
                    assert_eq!(ask(&m, json!({ "q": "encodeKey", "key": key })).unwrap(), json!(key_enc), "{at}: key");
                    let query_pairs: Option<Vec<Value>> = query.map(|q| q.split('&').map(|kv| {
                        let (a, b) = kv.split_once('=').unwrap();
                        let dec = |s: &str| String::from_utf8(s.split('%').enumerate().fold(Vec::new(), |mut out, (i, part)| {
                            if i == 0 { out.extend_from_slice(part.as_bytes()); } else { out.push(u8::from_str_radix(&part[..2], 16).unwrap()); out.extend_from_slice(part[2..].as_bytes()); }
                            out
                        })).unwrap();
                        json!([dec(a), dec(b)])
                    }).collect());
                    let mut q = json!({ "q": "sign", "config": cfg.to_string(), "endpoint": st["parsed"], "method": sent["method"], "key": key, "payloadHash": hash, "now": now });
                    if let Some(p) = query_pairs {
                        q["query"] = Value::Array(p);
                    }
                    let signed = ask(&m, q).unwrap();
                    assert_eq!(signed["url"], sent["url"], "{at}: url");
                    for h in ["Authorization", "x-amz-content-sha256", "x-amz-date"] {
                        assert_eq!(signed["headers"][h], headers[h], "{at}: {h}");
                    }
                    assert!(!sent.to_string().contains("wJalrXUtnFEMI"), "{at}: the secret went out");
                    let answer = &st["answer"];
                    match st["call"].as_str().unwrap() {
                        "createMultipart" => {
                            let id = ask(&m, json!({ "q": "xmlTag", "xml": answer["body"], "tag": "UploadId" })).unwrap();
                            assert_eq!(id.is_null(), st["ret"].get("throws").is_some(), "{at}: upload id");
                        }
                        "completeMultipart" => {
                            let body = ask(&m, json!({ "q": "completeBody", "parts": st["parts"] })).unwrap();
                            assert_eq!(body, sent["body"], "{at}: completion body");
                            let err = ask(&m, json!({ "q": "hasError", "text": answer["body"] })).unwrap();
                            assert_eq!(err.as_bool().unwrap(), st["ret"].get("throws").is_some(), "{at}: embedded error");
                        }
                        _ => {}
                    }
                }
                "dav" => {
                    let c = &st["config"];
                    let nextcloud = st["provider"] == "nextcloud";
                    let url = if nextcloud {
                        ask(&m, json!({ "q": "nextcloudDav", "url": c["url"], "user": c["username"] })).unwrap()
                    } else {
                        c["url"].clone()
                    };
                    let dav = ask(&m, json!({ "q": "webdav", "url": url, "username": c["username"], "password": c["password"] }));
                    let calls: Vec<Value> = st["calls"].as_array().unwrap().iter().map(call).collect();
                    let Ok(dav) = dav else {
                        assert!(st["ret"]["message"] == "storage_adapter_webdav_config_incomplete", "{at}: refused");
                        continue;
                    };
                    let (base, auth) = (dav["base"].as_str().unwrap(), dav["auth"].as_str().unwrap());
                    let key = st["key"].as_str().unwrap();
                    let mut want_urls: Vec<String> = Vec::new();
                    if st["call"] == "putWhole" {
                        want_urls.extend(ask(&m, json!({ "q": "webdavParents", "base": base, "key": key })).unwrap().as_array().unwrap().iter().map(|u| u.as_str().unwrap().to_string()));
                    }
                    want_urls.push(ask(&m, json!({ "q": "webdavUrl", "base": base, "key": key })).unwrap().as_str().unwrap().to_string());
                    // The web stops at the first refused MKCOL.
                    for (got, want) in calls.iter().zip(want_urls.iter()) {
                        assert_eq!(got["url"].as_str().unwrap(), want, "{at}: url");
                        assert_eq!(got["headers"]["Authorization"].as_str().unwrap(), auth, "{at}: auth");
                    }
                    if st["call"] == "head" && st["ret"].is_string() {
                        let oc = st["answers"][0]["headers"]["OC-Checksum"].clone();
                        let md5 = ask(&m, json!({ "q": "ocMd5", "header": oc })).unwrap();
                        assert_eq!(md5, as_value(&st["ret"])["md5"], "{at}: md5");
                    }
                }
                "slotDevice" => {
                    let got: Vec<Value> = st["configs"].as_array().unwrap().iter().map(|c| {
                        let mut q = json!({ "q": "slotDevice" });
                        if !c.is_null() { q["config"] = json!(c.to_string()); }
                        ask(&m, q).unwrap()
                    }).collect();
                    assert_eq!(Value::Array(got), st["ret"], "{at}");
                }
                "slotFor" => {
                    let got: Vec<Value> = st["pairs"].as_array().unwrap().iter().map(|p| {
                        let mut q = json!({ "q": "slotFor", "me": p[1] });
                        if !p[0].is_null() { q["config"] = json!(p[0].to_string()); }
                        ask(&m, q).unwrap()
                    }).collect();
                    assert_eq!(Value::Array(got), st["ret"], "{at}");
                }
                "resolveBinding" => {
                    let got: Vec<Value> = st["cases"].as_array().unwrap().iter().map(|c| ask(&m, json!({ "q": "resolveBinding", "incoming": c["incoming"], "existing": c["existing"], "me": c["myDeviceId"], "desktopShell": c["isDesktopShell"] })).unwrap()).collect();
                    assert_eq!(Value::Array(got), st["ret"], "{at}");
                }
                other => panic!("no op {other}"),
            }
            checked += 1;
        }
    }
    assert!(checked > 30, "the vectors hold {checked} steps");
}
