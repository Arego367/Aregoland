//! Writes `native/shared/generated/vectors/vault-core.json` (3642k): the
//! vault's formats written by the core — primitives, dense text, a signed
//! header, a whole sealed `localStorage` and the password feed — in the
//! layout of `vault.json`, for the web app to open and recompute with its own
//! functions (`scripts/native-shared/vectors/vault.ts` → `core`).
//!
//! Keys, nonces and ids come from the system, so every run writes other
//! bytes: written once and committed, re-run only when the format changes.
//!
//!   cargo run --example vault_vectors   (in core/)

use aregoland_core::crypto::{self, hex, P256Secret};
use aregoland_core::formats::vault::{self, js_string, LocalStore, Subkey, VaultFrame, VaultHeader};
use serde_json::{json, Value};

const OUT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/vault-core.json");
/// 2026-10-23T12:00:00Z — any clock; the web keeps whatever `created` says.
const CREATED: u64 = 1_792_756_800_000;

fn utf16hex(units: &[u16]) -> String {
    hex(&units.iter().flat_map(|u| u.to_le_bytes()).collect::<Vec<u8>>())
}

fn random_vec(len: usize) -> Vec<u8> {
    let mut v = vec![0u8; len];
    crypto::fill_random(&mut v).unwrap();
    v
}

fn primitives() -> Value {
    let key = random_vec(32);
    let nonce = random_vec(12);
    let aad = b"aregoland core vector aad".to_vec();
    let chacha: Vec<Value> = [(vec![], vec![]), (b"vault entry from the core".to_vec(), aad.clone()), (random_vec(333), aad)]
        .into_iter()
        .map(|(plain, a)| {
            json!({ "key": hex(&key), "nonce": hex(&nonce), "aad": hex(&a), "plaintext": hex(&plain),
                    "sealed": hex(&crypto::chacha20poly1305_seal(&key, &nonce, &a, &plain).unwrap()) })
        })
        .collect();
    let sha: Vec<Value> = [vec![], b"abc".to_vec(), random_vec(64), random_vec(201)]
        .iter()
        .map(|i| json!({ "input": hex(i), "digest": hex(&crypto::sha256(&[i])) }))
        .collect();
    // Keys shorter, equal to and longer than the block (the long one is hashed first).
    let hmac: Vec<Value> = [16usize, 64, 100]
        .into_iter()
        .map(|n| {
            let (k, m) = (random_vec(n), random_vec(77));
            json!({ "key": hex(&k), "message": hex(&m), "mac": hex(&crypto::hmac_sha256(&k, &[&m])) })
        })
        .collect();
    // An empty salt (zeros, as both sides do), and a length past one block.
    let hkdf: Vec<Value> = [(b"salt".to_vec(), 42usize), (vec![], 32), (random_vec(20), 100)]
        .into_iter()
        .map(|(salt, len)| {
            let ikm = random_vec(32);
            json!({ "ikm": hex(&ikm), "salt": hex(&salt), "info": hex(b"info"), "length": len,
                    "okm": hex(&crypto::hkdf_sha256(&ikm, &salt, b"info", len).unwrap()) })
        })
        .collect();
    json!({ "sha256": sha, "hmacSha256": hmac, "hkdfSha256": hkdf, "chacha20Poly1305": chacha })
}

fn dense() -> Value {
    [0usize, 1, 2, 14, 15, 16, 31, 64, 301]
        .into_iter()
        .map(|n| {
            let b = random_vec(n);
            json!({ "bytes": hex(&b), "denseUtf16le": utf16hex(&vault::bytes_to_dense(&b)) })
        })
        .collect()
}

fn header() -> Value {
    let dek: [u8; 32] = crypto::random().unwrap();
    let subkeys: serde_json::Map<String, Value> = Subkey::ALL.iter().map(|k| (k.label().to_string(), json!(hex(&vault::subkey(&dek, *k))))).collect();
    let id = hex(&crypto::random::<16>().unwrap());
    let h = VaultHeader::create_with(&dek, &id, CREATED as f64, true, &["aregoland-z", "aregoland-a", "Ärger"]).unwrap();
    json!({ "dek": hex(&dek), "subkeys": subkeys, "headerJson": h.to_text() })
}

fn local_store() -> Value {
    let (dek, mut header) = VaultHeader::create(CREATED as f64).unwrap();
    // A store with nothing in plaintext ends its migration at once.
    header.mark_local_migrated(&dek[..]).unwrap();
    let store = LocalStore::new(&dek[..]);
    let lone_name: Vec<u16> = [js_string("aregoland_core_"), vec![0xdc00], js_string("_name")].concat();
    let values: Vec<(Vec<u16>, Vec<u16>)> = vec![
        (js_string("aregoland_core_ascii"), js_string(r#"{"from":"core","n":2}"#)),
        (js_string("aregoland_core_unicode"), js_string("Grüße · مرحبا · 😀 · 日本")),
        (js_string("aregoland_core_empty"), vec![]),
        (js_string("aregoland_core_lone_surrogate"), [js_string("x"), vec![0xd83d], js_string("y")].concat()),
        (lone_name, js_string("value under a name with a lone surrogate")),
        (js_string("aregoland_core_long"), js_string(&"lang ".repeat(400))),
    ];
    // The long value's sealed bytes lie in parts under a head (5393/5394).
    let mut entries: Vec<(Vec<u16>, Vec<u16>)> = values.iter().flat_map(|(n, v)| store.seal_raw(n, v).unwrap()).collect();
    entries.sort();
    json!({
        "note": "Written by the core (core/src/formats/vault.rs): a new vault with the `none` slot, migrated.local set, and the values sealed with fresh nonces and tags (the long one in parts under a head, 5393). Layout as in vault.json.",
        "dek": crypto::b64(&dek[..]),
        "headerJson": header.to_text(),
        "values": values.iter().map(|(n, v)| json!({ "name": String::from_utf16_lossy(n), "nameUtf16le": utf16hex(n), "valueUtf16le": utf16hex(v) })).collect::<Vec<_>>(),
        "entries": entries.iter().map(|(n, v)| json!({
            "storedKeyUtf16le": utf16hex(n),
            "storedValueUtf16le": utf16hex(v),
            "storedValueBytes": hex(&vault::dense_to_bytes(v).unwrap()),
        })).collect::<Vec<_>>(),
    })
}

fn feed() -> Value {
    let eudi_hash = hex(&crypto::random::<32>().unwrap());
    let account_secret = format!("core-account-secret-{}", hex(&crypto::random::<8>().unwrap()));
    let key = vault::vault_key(&account_secret);
    // JSON.stringify's form, as the web compares it.
    let snapshot = r#"{"v":1,"at":1792756800000,"items":[{"id":"c1","title":"Kern","username":"ana","password":"p\"w\\ö😀","url":"https://example.org/a?b=1"}],"filters":[{"id":"f1","name":"Privat","entryIds":["c1"]}],"hiddenFilters":["cards"]}"#;
    let frame = vault::seal_snapshot(&key, snapshot).unwrap();
    let VaultFrame::Snap { iv, ct } = &frame else { unreachable!() };
    let device = P256Secret::generate().unwrap();
    let device_id = "AL-CORE-VAULT-DEVICE-0001";
    let (x, y) = device.public().jwk_xy();
    let key_frame = vault::key_frame(device_id, &device.public(), &key).unwrap();
    json!({
        "eudiHash": eudi_hash,
        "accountSecret": account_secret,
        "channelId": vault::channel_id(&eudi_hash),
        "vaultKey": hex(&key[..]),
        "snapshotJson": snapshot,
        "frame": { "v": 1, "t": "snap", "iv": iv, "ct": ct },
        "frameText": frame.to_text(),
        "keyFrame": {
            "deviceId": device_id,
            "privateJwk": { "kty": "EC", "crv": "P-256", "x": x, "y": y, "d": device.jwk_d().as_str(), "ext": true },
            "frameText": key_frame.to_text(),
        },
    })
}

fn main() {
    let doc = json!({
        "format": "vault-core",
        "note": "The vault's formats written by the core (core/src/formats/vault.rs) for the web app to open and recompute: `cargo run --example vault_vectors`. Layout as vault.json; feed.frameText and feed.keyFrame are the frames as sent.",
        "sources": ["core/src/formats/vault.rs"],
        "primitives": primitives(),
        "dense": dense(),
        "header": header(),
        "localStore": local_store(),
        "feed": feed(),
    });
    std::fs::write(OUT, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    println!("written {OUT}");
}
