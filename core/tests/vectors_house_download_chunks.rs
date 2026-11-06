//! House cloud, slice e, against the web app's vectors
//! (house-download-chunks.json, 4015e; writer
//! `scripts/native-shared/vectors/house-download-chunks.ts`, written before the
//! web ran them on the core). The plan's cases go straight through the JSON
//! face. A built piece must start with the head the core makes of its number,
//! count, length and checksum (an open piece then carries its plain bytes). A
//! piece read back runs the core's head check, then — where the web could open
//! the body — the core's body check on what opening gave (`opened`); the AES
//! of a bound piece is the web's, so a body that would not open must have
//! thrown on the web.

use std::sync::Arc;

use aregoland_core::cards::house::download_chunks as dc;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use base64::Engine;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-download-chunks.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn op(m: &AppModel, name: &str, args: &[(&str, String)]) -> Value {
    let mut q: Map<String, Value> = args.iter().map(|(k, v)| ((*k).to_string(), json!(v))).collect();
    q.insert("q".into(), json!(name));
    q.insert("clock".into(), json!("0"));
    q.insert("answers".into(), json!({}));
    let out = m.query(Card::House, json!({ "roles": q })).unwrap();
    serde_json::from_str(out.as_str().unwrap()).unwrap()
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn unb64(t: &str) -> Vec<u8> {
    base64::engine::general_purpose::STANDARD.decode(t).unwrap()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[test]
fn house_download_chunks_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 100, "house-download-chunks.json: {} cases", cases.len());
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        let raw: Vec<(&str, String)> = c["args"].as_object().unwrap().iter().map(|(k, v)| (k.as_str(), v.as_str().unwrap().to_string())).collect();
        let arg = |k: &str| -> Value { raw.iter().find(|(n, _)| *n == k).map(|(_, v)| serde_json::from_str(v).unwrap()).unwrap_or(Value::Null) };
        let ret = c["ret"].as_str().unwrap_or("null");
        match fun {
            "chunkBytesFor" | "chunkCountFor" | "storedSizeFor" | "chunkStorageKey" => {
                let got = op(&m, fun, &raw);
                assert_eq!(got, serde_json::from_str::<Value>(ret).unwrap(), "{name}");
            }
            "constant" => {
                let want: f64 = ret.parse().unwrap();
                let got = match arg("name").as_str().unwrap() {
                    "DOWNLOAD_CHUNK_BYTES" => dc::DOWNLOAD_CHUNK_BYTES,
                    "OPEN_SINGLE_MAX_BYTES" => dc::OPEN_SINGLE_MAX_BYTES,
                    "OPEN_SINGLE_WARN_BYTES" => 256.0 * 1024.0 * 1024.0,
                    "CHUNK_HEADER_BYTES" => dc::CHUNK_HEADER_BYTES as f64,
                    "CHUNK_OVERHEAD_BYTES" => dc::CHUNK_OVERHEAD_BYTES,
                    other => panic!("{other}"),
                };
                assert_eq!(got, want, "{name}");
            }
            "buildChunkFrame" => {
                let frame = unb64(&serde_json::from_str::<String>(ret).unwrap());
                let plain = unb64(arg("plainB64").as_str().unwrap());
                let head = op(&m, "chunkHeader", &[("index", arg("index").to_string()), ("count", arg("count").to_string()), ("length", plain.len().to_string()), ("hash", json!(c["plainSha"]).to_string())]);
                assert_eq!(head.as_str().unwrap(), b64(&frame[..48]), "{name}: head");
                if arg("entryKey").is_null() {
                    assert_eq!(&frame[48..], plain.as_slice(), "{name}: open body");
                }
            }
            "readChunkFrame" => {
                let frame = unb64(arg("frameB64").as_str().unwrap());
                let head = b64(&frame[..frame.len().min(48)]);
                let mut a = vec![("head", json!(head).to_string()), ("frameLength", frame.len().to_string()), ("index", arg("index").to_string()), ("count", arg("count").to_string())];
                if let Some((_, v)) = raw.iter().find(|(n, _)| *n == "expectedLength") {
                    a.push(("expectedLength", v.clone()));
                }
                // A frame shorter than the head: the core sees only what is there and says too small.
                if frame.len() < 48 {
                    a[0].1 = json!(b64(&[frame.clone(), vec![0; 48 - frame.len()]].concat())).to_string();
                }
                let checked = op(&m, "chunkHeaderCheck", &a);
                if let Some(r) = checked.get("reason") {
                    assert_eq!(ret, format!("throws SpaceDownloadChunkError: space_download_chunk_{}", r.as_str().unwrap()), "{name}: head");
                    continue;
                }
                let opened = &c["opened"];
                if opened.get("error").is_some() {
                    assert!(ret.starts_with("throws") && !ret.contains("SpaceDownloadChunkError"), "{name}: the web could not open it: {ret}");
                    continue;
                }
                let body = op(&m, "chunkBodyCheck", &[("length", checked["length"].to_string()), ("plainLength", opened["length"].to_string()), ("want", json!(hex(&frame[16..48])).to_string()), ("got", opened["sha"].to_string())]);
                match body.get("reason") {
                    Some(r) => assert_eq!(ret, format!("throws SpaceDownloadChunkError: space_download_chunk_{}", r.as_str().unwrap()), "{name}: body"),
                    None => assert!(!ret.starts_with("throws"), "{name}: the core took a piece the web refused: {ret}"),
                }
            }
            other => panic!("{name}: unknown fn {other}"),
        }
    }
}
