//! The handover reader against the web app's vector (handover.json, 3642k):
//! the core reads the opened files the web app's encoders produced and gets
//! back exactly what the TS reader does — every value described the way
//! `describe()` in `scripts/native-shared/vectors/handover.ts` describes the
//! ORIGINAL values. The core only reads handovers, so there is no other
//! direction to reproduce.

use std::collections::HashMap;

use aregoland_core::crypto::{b64_decode, hex, sha256};
use aregoland_core::formats::handover::{self, Form, HandoverSource, JsString, KeyPath, Unopened, Value};
use serde_json::{json, Value as J};

fn vectors() -> J {
    let p = format!("{}/../native/shared/generated/vectors/handover.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Files(HashMap<String, Vec<u8>>);

impl HandoverSource for Files {
    fn open(&mut self, path: &str) -> Result<Option<Vec<u8>>, Unopened> {
        Ok(self.0.get(path).cloned())
    }
}

fn files(v: &J) -> Files {
    Files(v["filesBase64"].as_object().unwrap().iter().map(|(k, b)| (k.clone(), b64_decode(b.as_str().unwrap()).unwrap())).collect())
}

// ── describe(), as the TS writer of the vector does it ──────────────────────

const DESCRIBE_INLINE: usize = 256;

fn num(n: f64) -> J {
    if n.is_nan() {
        json!({ "num": "NaN" })
    } else if n == f64::INFINITY {
        json!({ "num": "Infinity" })
    } else if n == f64::NEG_INFINITY {
        json!({ "num": "-Infinity" })
    } else if n == 0.0 && n.is_sign_negative() {
        json!({ "num": "-0" })
    } else {
        json!(n)
    }
}

fn utf16le(s: &JsString) -> Vec<u8> {
    s.units().iter().flat_map(|u| u.to_le_bytes()).collect()
}

fn string(s: &JsString) -> J {
    match s.as_string() {
        Some(t) if s.units().len() <= DESCRIBE_INLINE => json!(t),
        _ if s.units().len() <= DESCRIBE_INLINE => json!({ "utf16le": hex(&utf16le(s)) }),
        _ => json!({ "utf16leSha256": hex(&sha256(&[&utf16le(s)])), "units": s.units().len() }),
    }
}

fn raw(s: &JsString) -> J {
    json!(s.as_string().unwrap())
}

fn bytes(b: &[u8], mut into: serde_json::Map<String, J>) -> J {
    if b.len() <= DESCRIBE_INLINE {
        into.insert("hex".into(), json!(hex(b)));
    } else {
        into.insert("sha256".into(), json!(hex(&sha256(&[b]))));
        into.insert("size".into(), json!(b.len()));
    }
    J::Object(into)
}

fn describe(v: &Value) -> J {
    match v {
        Value::Undefined => json!({ "undef": true }),
        Value::Null => J::Null,
        Value::Bool(b) => json!(b),
        Value::Number(n) => num(*n),
        Value::BigInt(s) => json!({ "big": s }),
        Value::String(s) => string(s),
        Value::Date(n) => json!({ "date": num(*n) }),
        Value::Binary { kind, bytes: b } => {
            let mut m = serde_json::Map::new();
            m.insert("t".into(), json!(kind.name()));
            json!({ "bin": bytes(b, m) })
        }
        Value::Blob { mime, bytes: b, file } => {
            let mut m = serde_json::Map::new();
            m.insert("type".into(), raw(mime));
            if let Some(f) = file {
                m.insert("file".into(), json!({ "name": raw(&f.name), "lastModified": f.last_modified }));
            }
            json!({ "blob": bytes(b, m) })
        }
        // readHandover gives a CryptoKey back as the plain object {type, algorithm, usages, extractable, jwk}.
        Value::Key(k) => json!({ "obj": [
            ["type", string(&k.key_type)],
            ["algorithm", describe(&k.algorithm)],
            ["usages", k.usages.iter().map(string).collect::<Vec<_>>()],
            ["extractable", k.extractable],
            ["jwk", k.jwk.as_deref().map(describe).unwrap_or(json!({ "undef": true }))],
        ] }),
        Value::Map(m) => json!({ "map": m.iter().map(|(k, x)| json!([describe(k), describe(x)])).collect::<Vec<_>>() }),
        Value::Set(s) => json!({ "set": s.iter().map(describe).collect::<Vec<_>>() }),
        Value::RegExp { source, flags } => json!({ "re": [string(source), raw(flags)] }),
        Value::Boxed(b) => json!({ "box": describe(b) }),
        Value::Error { name, message } => json!({ "err": { "name": raw(name), "message": string(message) } }),
        Value::Array(a) => J::Array(a.iter().map(describe).collect()),
        Value::Object(e) => json!({ "obj": e.iter().map(|(k, x)| json!([string(k), describe(x)])).collect::<Vec<_>>() }),
    }
}

fn key_path(k: &KeyPath) -> J {
    match k {
        KeyPath::One(s) => json!(s),
        KeyPath::Many(v) => json!(v),
    }
}

fn describe_content(h: &handover::Handover) -> J {
    json!({
        "databases": h.databases.iter().map(|db| json!({
            "name": db.name, "version": db.version,
            "stores": db.stores.iter().map(|s| json!({
                "name": s.name,
                "keyPath": s.key_path.as_ref().map(key_path).unwrap_or(J::Null),
                "autoIncrement": s.auto_increment,
                "indexes": s.indexes.iter().map(|i| json!({
                    "name": i.name, "keyPath": key_path(&i.key_path), "unique": i.unique, "multiEntry": i.multi_entry,
                })).collect::<Vec<_>>(),
                "form": match s.form { Form::Stored => "stored", Form::Opened => "opened" },
                "count": s.records.len(), "unopened": s.unopened, "keysWithoutMaterial": s.keys_without_material,
                "records": s.records.iter().map(|r| json!({ "k": describe(&r.key), "v": describe(&r.value) })).collect::<Vec<_>>(),
            })).collect::<Vec<_>>(),
        })).collect::<Vec<_>>(),
        "localStore": h.local_store.iter().map(|e| json!({ "k": string(&e.key), "v": string(&e.value) })).collect::<Vec<_>>(),
    })
}

/// The path of the first difference (numbers compared as doubles, object key order aside).
fn first_difference(a: &J, b: &J, path: String) -> Option<String> {
    match (a, b) {
        (J::Number(x), J::Number(y)) => (x.as_f64() != y.as_f64()).then_some(path),
        (J::Array(x), J::Array(y)) => {
            if x.len() != y.len() {
                return Some(format!("{path} (length {} vs {})", x.len(), y.len()));
            }
            x.iter().zip(y).enumerate().find_map(|(i, (p, q))| first_difference(p, q, format!("{path}[{i}]")))
        }
        (J::Object(x), J::Object(y)) => {
            if x.keys().collect::<Vec<_>>() != y.keys().collect::<Vec<_>>() {
                return Some(format!("{path} (keys)"));
            }
            x.iter().find_map(|(k, p)| first_difference(p, &y[k], format!("{path}.{k}")))
        }
        _ => (a != b).then(|| format!("{path}: {a} vs {b}")),
    }
}

#[test]
fn reads_the_web_handover_losslessly() {
    let v = vectors();
    let h = handover::read(&mut files(&v)).unwrap().expect("an index");
    assert_eq!(h.written_at, 1_792_584_000_000.0);
    let got = describe_content(&h);
    if let Some(d) = first_difference(&got, &v["expect"], "expect".into()) {
        panic!("differs from the web's reading at {d}");
    }
}

/// The vector holds what the task promises: one database with two stores,
/// several segments, every tag, a long string with lone surrogates from
/// UTF-16LE parts, binaries and blobs from parts, localStore.
#[test]
fn the_vector_covers_every_tag_and_layout() {
    let v = vectors();
    let index = String::from_utf8(b64_decode(v["filesBase64"][handover::INDEX_FILE].as_str().unwrap()).unwrap()).unwrap();
    let segments: String = v["filesBase64"]
        .as_object()
        .unwrap()
        .iter()
        .filter(|(k, _)| k.starts_with("handover/s/"))
        .map(|(_, b)| String::from_utf8(b64_decode(b.as_str().unwrap()).unwrap()).unwrap())
        .collect();
    for tag in ["$undef", "$num", "$big", "$date", "$str", "$bin", "$blob", "$key", "$map", "$set", "$re", "$box", "$err", "$obj"] {
        assert!(segments.contains(&format!("{{\"{tag}\":")), "no {tag} in the segments");
    }
    assert!(segments.contains("\"jwk\":") && segments.contains("\"extractable\":false"), "both kinds of $key");
    assert!(segments.contains("\"file\":{"), "a File");
    assert!(segments.contains("\"ref\":{") && segments.contains("\"b64\":"), "inline and part forms");
    assert!(segments.contains("\\ud800") || segments.contains("\\udbff"), "a lone surrogate inline");

    let h = handover::read(&mut files(&v)).unwrap().unwrap();
    assert_eq!(h.databases.len(), 1);
    assert_eq!(h.databases[0].stores.len(), 2);
    let parsed: J = serde_json::from_str(&index).unwrap();
    assert!(parsed["databases"][0]["stores"][0]["segments"].as_array().unwrap().len() > 1, "a store of several segments");
    assert!(!h.local_store.is_empty());
    let long_lone = h.databases[0].stores[0].records.iter().any(|r| match &r.value {
        Value::Object(e) => e.iter().any(|(_, x)| matches!(x, Value::String(s) if s.units().len() > 16_384 && s.as_string().is_none())),
        _ => false,
    });
    assert!(long_lone, "a $str over the inline limit with a lone surrogate");
    let big_bin = h.databases[0].stores[0].records.iter().any(|r| match &r.value {
        Value::Object(e) => e.iter().any(|(_, x)| matches!(x, Value::Binary { bytes, .. } if bytes.len() > 16_384)),
        _ => false,
    });
    assert!(big_bin, "a binary over the inline limit from parts");
}

#[test]
fn no_index_is_no_handover() {
    assert_eq!(handover::read(&mut Files(HashMap::new())), Ok(None));
}
