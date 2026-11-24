//! Card 10's small Nest files (5200z, `core/src/cards/cloud/nest_pieces.rs`
//! questions `windowRows`, `carriedRest`, `captureMime`, `holderElsewhere`,
//! `transitUpload`, `contentHash`; the piece sizes `formats/nest_rest.rs`
//! `piece_fits` / `sealed_piece_fits`) against the web app's vectors
//! (nest-small-files.json; writer `scripts/native-shared/vectors/nest-small-files.ts`,
//! written before `nest-rest-crypto.ts`, `nest-partial-store.ts`,
//! `nest-capture-manager.ts` and `nest-transit.ts` asked the core). The seals,
//! the opened windows and bodies are held byte for byte through the web
//! adapter; the rules replay here from the recorded inputs and answers, and
//! are asserted on their own in `attack_nest_small_files.rs`.

use std::sync::Arc;

use aregoland_core::formats::nest_rest as rest;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::Cloud, json!({ "nestPieces": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

#[test]
fn nest_small_files_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/nest-small-files.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut n = 0;

    // The piece sizes: a seal is made exactly when the piece fits; an open
    // that the size refuses comes back empty.
    for s in doc["seals"].as_array().unwrap() {
        let fits = rest::piece_fits(s["len"].as_u64().unwrap(), s["last"].as_bool().unwrap());
        assert_eq!(fits, s["ret"].is_object(), "seal {s}");
        n += 1;
    }
    for o in doc["opens"].as_array().unwrap() {
        if !rest::sealed_piece_fits(o["len"].as_u64().unwrap()) {
            assert!(o["ret"].is_null(), "open {o}");
        }
        n += 1;
    }

    // The carried rest body: the writer's forms, rebuilt; a body opened only
    // where the form was taken, unchanged only where none was named.
    let key = "A".repeat(43) + "=";
    let sha = "ab".repeat(32);
    let form = |name: &str| -> Option<Value> {
        let r = |k: Value, size: Value, h: Value| Some(json!({ "key": k, "size": size, "sha": h }));
        match name {
            "none" => None,
            "null" => Some(Value::Null),
            "a text" => Some(json!("x")),
            "empty" => Some(json!({})),
            "right" | "another key" => r(json!(key), json!(5000), json!(sha)),
            "key with white space" => r(json!(format!(" {}\n{} ", &key[..20], &key[20..])), json!(5000), json!(sha)),
            "key without padding" => r(json!(key.trim_end_matches('=')), json!(5000), json!(sha)),
            "key url-safe" => r(json!("_".repeat(43) + "="), json!(5000), json!(sha)),
            "key a number" => r(json!(5), json!(5000), json!(sha)),
            "key not base64" => r(json!("***"), json!(5000), json!(sha)),
            "key of 31 bytes" => r(json!("A".repeat(42) + "=="), json!(5000), json!(sha)),
            "key of 33 bytes" => r(json!("A".repeat(44)), json!(5000), json!(sha)),
            "size not whole" => r(json!(key), json!(4999.5), json!(sha)),
            "size a text" => r(json!(key), json!("5000"), json!(sha)),
            "size too big" => r(json!(key), json!(9_007_199_254_740_992u64), json!(sha)),
            "size another" => r(json!(key), json!(4999), json!(sha)),
            "size negative" => r(json!(key), json!(-1), json!(sha)),
            "hash upper case" => r(json!(key), json!(5000), json!(sha.to_uppercase())),
            "hash short" => r(json!(key), json!(5000), json!(sha[1..])),
            "hash another" => r(json!(key), json!(5000), json!("cd".repeat(32))),
            "hash a number" => r(json!(key), json!(5000), json!(7)),
            other => panic!("unknown carried case {other}"),
        }
    };
    for c in doc["carried"].as_array().unwrap() {
        let name = c["name"].as_str().unwrap();
        let q = match form(name) {
            Some(r) => json!({ "q": "carriedRest", "rest": r }),
            None => json!({ "q": "carriedRest" }),
        };
        let got = ask(&m, q);
        if c["ret"] == "unchanged" {
            assert_eq!(got, json!("plain"), "{name}");
        } else if c["ret"].is_object() {
            assert!(got.is_object(), "{name}: opened, so the form was taken");
        }
        // Taken forms that still do not open: another key, size or hash.
        let taken = matches!(name, "right" | "key with white space" | "key without padding" | "another key" | "size another" | "size negative" | "hash another");
        assert_eq!(got.is_object(), taken, "{name}");
        n += 1;
    }

    // The windows: the rows the writer laid, sorted as the core sorts them.
    let w = &doc["windows"];
    let rows = json!([
        { "key": "h-windows:0", "win": 0, "sealed": 1, "blob": true },
        { "key": "h-windows:1", "win": 1, "blob": true },
        { "key": "h-windows:2", "win": 2, "sealed": 1, "blob": true },
        { "key": "h-windows:3", "win": 3, "sealed": 1, "blob": true },
        { "key": "h-windows:4", "win": 4, "sealed": "1", "blob": true },
        { "key": "h-windows:5", "win": 5, "sealed": 1, "blob": false },
        { "key": "h-windows:6", "win": 6, "sealed": 1, "blob": true },
        { "key": "h-windows:7", "win": 7, "sealed": true, "blob": true },
    ]);
    let sorted = ask(&m, json!({ "q": "windowRows", "rows": rows }));
    assert_eq!(sorted["held"], w["held"]);
    let left: Vec<String> = w["afterHeld"].as_array().unwrap().iter().map(|k| k.as_str().unwrap().to_string()).filter(|k| k.starts_with("h-windows")).collect();
    for k in sorted["legacy"].as_array().unwrap() {
        assert!(!left.contains(&k.as_str().unwrap().to_string()), "{k} is from before and goes");
    }
    assert_eq!(left.len() + sorted["legacy"].as_array().unwrap().len(), 8);
    let opened: Vec<String> = w["opened"].as_array().unwrap().iter().map(|p| format!("h-windows:{}", p[0])).collect();
    let open: Vec<String> = sorted["open"].as_array().unwrap().iter().map(|k| k.as_str().unwrap().to_string()).collect();
    for k in &opened {
        assert!(open.contains(k), "{k} opened, so it was asked to open");
    }
    let after_open: Vec<&str> = w["afterOpen"].as_array().unwrap().iter().map(|k| k.as_str().unwrap()).filter(|k| k.starts_with("h-windows")).collect();
    assert_eq!(after_open, opened.iter().map(String::as_str).collect::<Vec<_>>());
    n += 1;

    // The capture: the type each picture went with, whether it went at all.
    let items = [("a.png", json!("image/png"), "photo"), ("b", json!(""), "photo"), ("c", Value::Null, "video"), ("d", Value::Null, "video")];
    for c in doc["capture"].as_array().unwrap() {
        for line in c["offered"].as_array().unwrap() {
            let parts: Vec<&str> = line.as_str().unwrap().splitn(4, ' ').collect();
            let (mime, family) = items.iter().find(|i| i.0 == parts[1]).map(|i| (i.1.clone(), i.2)).unwrap();
            let mut q = json!({ "q": "captureMime", "family": family });
            if !mime.is_null() {
                q["mime"] = mime;
            }
            assert_eq!(json!(ask(&m, q).to_string()), json!(parts[2]), "{line}");
            n += 1;
        }
        let (eps, linked) = match c["name"].as_str().unwrap() {
            "a Nest entered" => (1, json!([])),
            "no Nest, no other device" => (0, json!([])),
            "no Nest, only this device known" => (0, json!(["dev-5200z", ""])),
            "no Nest, another own device" => (0, json!(["dev-5200z", "dev-5200z-other"])),
            other => panic!("unknown capture case {other}"),
        };
        let holder = ask(&m, json!({ "q": "holderElsewhere", "endpoints": eps, "linked": linked, "self": "dev-5200z" }));
        assert_eq!(holder, json!(c["skipped"] == 0), "{}", c["name"]);
        n += 1;
    }

    // The waiting files: the orders the writer laid, what each put up.
    let h = |b: u8| format!("{b:02x}").repeat(32);
    let orders = [
        ("o1", json!({ "mediaId": "m1", "hash": h(1), "fileMime": "image/jpeg" })),
        ("o2", json!({ "mediaId": "m2", "hash": h(2) })),
        ("o3", json!({ "mediaId": "m3", "hash": h(3), "fileMime": 5 })),
        ("o4", json!({ "mediaId": 4, "hash": h(4) })),
        ("o5", json!({ "hash": h(5) })),
        ("o8", json!({ "mediaId": "m8", "hash": h(8), "fileMime": "text/plain" })),
    ];
    let calls: Vec<&str> = doc["transit"][0]["calls"].as_array().unwrap().iter().map(|c| c.as_str().unwrap()).collect();
    for (id, order) in orders {
        let up = ask(&m, json!({ "q": "transitUpload", "order": order }));
        let call = calls.iter().find(|c| c.starts_with(&format!("upload {id} ")));
        match call {
            Some(c) => assert_eq!(c.split(' ').nth(3).unwrap(), up["mime"].as_str().unwrap(), "{id}"),
            None => assert!(up.is_null(), "{id} went nowhere, so its order named nothing"),
        }
        n += 1;
    }
    for f in doc["fetches"].as_array().unwrap() {
        let ok = ask(&m, json!({ "q": "contentHash", "hash": f["hash"] }));
        assert_eq!(ok, json!(!f["asked"].as_array().unwrap().is_empty()), "{}", f["hash"]);
        n += 1;
    }
    assert_eq!(n, 9 + 9 + 22 + 1 + (8 + 4) + 6 + 8);
}
