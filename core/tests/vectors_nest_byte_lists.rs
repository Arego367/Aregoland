//! Card 10's Nest byte lists (5200e, `core/src/cards/cloud/nest_transport.rs`)
//! against the web app's vectors (nest-byte-lists.json; writer
//! `scripts/native-shared/vectors/nest-byte-lists.ts`, written before
//! `nest-byte-transport.ts` ran on the core). The addresses as typed, the
//! settings state read, the folder list merged and the folder drops replay
//! here exactly; the object lists, folder entries and changes (sealed metas
//! with fresh keys against a stand-in Nest) are held byte for byte through
//! the web adapter, their rules asserted in `attack_nest_byte_lists.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// The URL parts the platform gives (`new URL`) for the typed addresses of the file.
fn parsed(raw: &str) -> Option<(String, String, String)> {
    let t = raw.trim();
    let (scheme, rest) = t.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    let rest = rest.rsplit_once('@').map(|(_, r)| r).unwrap_or(rest);
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let host = rest[..end].to_ascii_lowercase();
    if host.is_empty() {
        return None;
    }
    let host = match (scheme.as_str(), host.rsplit_once(':')) {
        ("http", Some((h, "80"))) | ("https", Some((h, "443"))) => h.to_string(),
        _ => host,
    };
    let tail = &rest[end..];
    let path_end = tail.find(['?', '#']).unwrap_or(tail.len());
    let path = if tail[..path_end].is_empty() { "/".to_string() } else { tail[..path_end].to_string() };
    Some((format!("{scheme}:"), format!("{scheme}://{host}"), path))
}

#[test]
fn nest_byte_lists_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/nest-byte-lists.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ask = |q: Value| match m.query(Card::Cloud, json!({ "nestTransport": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    };
    let arg = |st: &Value, k: &str| -> Value { st.get(k).map(|v| serde_json::from_str(v.as_str().unwrap()).unwrap()).unwrap_or(Value::Null) };
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let want: Value = match st["ret"].as_str() { Some(t) => serde_json::from_str(t).unwrap(), None => st["ret"].clone() };
            match st["op"].as_str().unwrap() {
                "url" => {
                    let raw = arg(st, "raw");
                    let raw = raw.as_str().unwrap();
                    let got = match parsed(raw) {
                        _ if raw.trim().is_empty() => Value::Null,
                        Some((protocol, origin, pathname)) => ask(json!({ "q": "endpointUrl", "protocol": protocol, "origin": origin, "pathname": pathname })),
                        // Not a URL with an authority: the platform's parse throws or names another scheme.
                        None if raw.contains("://") => Value::Null,
                        None => match raw.split_once(':') {
                            Some((s, _)) => ask(json!({ "q": "endpointUrl", "protocol": format!("{s}:"), "origin": "null", "pathname": "" })),
                            None => Value::Null,
                        },
                    };
                    assert_eq!(got, want, "{st}");
                }
                "settings" => {
                    let a = arg(st, "answer");
                    let status = a["status"].as_f64().unwrap();
                    let ok = (200.0..300.0).contains(&status);
                    let error = if status == 401.0 { a["body"].get("error").cloned().unwrap_or(Value::Null) } else { Value::Null };
                    let state = ask(json!({ "q": "settingsState", "status": status, "ok": ok, "error": error.to_string() }));
                    let kind = want["state"]["kind"].as_str().unwrap();
                    match state.as_str().unwrap() {
                        "unauthorized" => assert_eq!(kind, "unauthorized", "{st}"),
                        "unreachable" => assert_eq!(kind, "unreachable", "{st}"),
                        _ if a.get("text").is_some() => assert_eq!(kind, "refused", "{st}"), // no JSON: the platform's throw
                        _ => {
                            let r = ask(json!({ "q": "settingsRead", "s": a["body"].to_string() }));
                            assert_eq!(kind, if r["ok"] == true { "ok" } else { "unreachable" }, "{st}");
                            assert_eq!(want["endpoints"][0].get("deviceId").cloned().unwrap_or(Value::Null), r["bind"], "{st}");
                            let keys = st.get("noRest").is_none();
                            let kicked = want["kicked"].as_array().unwrap().iter().any(|k| k == "reseal n1");
                            assert_eq!(kicked, keys && r["reseal"] == true, "{st}");
                            let counted = want["calls"].as_array().unwrap().iter().any(|c| c.as_str().unwrap().ends_with("/nest/objects"));
                            assert_eq!(counted, keys && r["sealedAreas"] == true, "{st}");
                        }
                    }
                }
                "list" => {
                    if want["list"].is_null() {
                        continue; // not answering or no list: the platform's
                    }
                    // The rows as the adapter hands them: plain ones as they are, sealed ones opened.
                    let mut rows = Vec::new();
                    for f in arg(st, "folders").as_array().unwrap() {
                        // A sealed row on the wire: its HMAC id and its sealed meta (the writer's spec names what it opens to).
                        let (wire, opened) = match f.get("sealedOf") {
                            Some(of) => {
                                let mut w = f.clone();
                                w.as_object_mut().unwrap().remove("sealedOf");
                                w["id"] = json!("nest-id");
                                w["meta"] = json!("sealed");
                                (w, Some(of.clone()))
                            }
                            None => (f.clone(), None),
                        };
                        match ask(json!({ "q": "folderRow", "f": wire.to_string() })).as_str().unwrap() {
                            "legacy" => rows.push(json!({ "f": wire, "m": null, "idOk": false })),
                            "sealed" => rows.push(json!({ "f": wire, "m": opened, "idOk": f.get("moved").is_none() && opened.is_some() })),
                            _ => {}
                        }
                    }
                    assert_eq!(ask(json!({ "q": "folderList", "rows": Value::Array(rows).to_string() })), want["list"], "{st}");
                }
                "drop" => {
                    let sealed = st.get("sealedDown").is_none();
                    let legacy = st.get("legacyDown").is_none();
                    assert_eq!(ask(json!({ "q": "dropOk", "sealed": sealed, "legacy": legacy })), want["ok"], "{st}");
                }
                _ => continue,
            }
            n += 1;
        }
    }
    assert_eq!(n, 14 + 17 + 1 + 3);
}
