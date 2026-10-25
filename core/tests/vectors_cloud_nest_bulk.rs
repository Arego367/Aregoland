//! The Nest's bulk seals, web path against core path (cloud-nest-bulk.json,
//! 3835k card 10, CEO 3835w). The web seals pieces and mesh chunks with
//! WebCrypto on the core's parameters; the core's software AES must seal the
//! same inputs with the same nonces to the same bytes, give the plaintext
//! back, and refuse to open exactly what the web path refused.

use aregoland_core::crypto;
use aregoland_core::formats::nest::{self, Sealed};
use serde_json::Value;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-nest-bulk.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// `pattern(length, salt)` of the vector writer.
fn pattern(len: usize, salt: usize) -> Vec<u8> {
    (0..len).map(|i| ((i * 31 + salt) % 251) as u8).collect()
}

/// Bytes as the file shows them: hex up to 64 bytes, else `sha256:<hex>`.
fn short(b: &[u8]) -> String {
    if b.len() <= 64 { crypto::hex(b) } else { format!("sha256:{}", crypto::hex(&crypto::sha256(&[b]))) }
}

fn iv12(h: &str) -> [u8; 12] {
    crypto::hex_decode(h).unwrap().try_into().unwrap()
}

#[test]
fn the_core_seals_like_the_web_path_and_refuses_the_same() {
    let v = vectors();
    let m = &v["material"];
    let mat = nest::derive_material(m["eudiHash"].as_str().unwrap(), m["accountSecret"].as_str().unwrap()).unwrap();
    let other = nest::derive_material(m["eudiHash"].as_str().unwrap(), &format!("{}-other", m["accountSecret"].as_str().unwrap())).unwrap();
    for p in v["pieces"].as_array().unwrap() {
        let plain = pattern(p["size"].as_u64().unwrap() as usize, p["salt"].as_u64().unwrap() as usize);
        let wire = nest::seal_piece_with(&mat.key, &plain, &iv12(p["iv"].as_str().unwrap())).unwrap();
        assert_eq!(short(&wire), p["wire"].as_str().unwrap(), "piece of {} bytes", p["size"]);
        assert_eq!(short(&nest::open_piece(&mat.key, &wire).unwrap()), p["back"].as_str().unwrap());
    }
    for c in v["mesh"].as_array().unwrap() {
        let plain = pattern(c["size"].as_u64().unwrap() as usize, c["salt"].as_u64().unwrap() as usize);
        let iv: [u8; 12] = crypto::b64_decode(c["iv"].as_str().unwrap()).unwrap().try_into().unwrap();
        let sealed = nest::seal_bytes_with(&mat.key, &plain, &iv).unwrap();
        let want = c["ct"].as_str().unwrap();
        let got = if want.starts_with("sha256:") { format!("sha256:{}", crypto::hex(&crypto::sha256(&[sealed.ct.as_bytes()]))) } else { sealed.ct.clone() };
        assert_eq!(got, want, "mesh chunk of {} bytes", c["size"]);
        assert!(c["opens"].as_bool().unwrap());
    }
    // The piece cases, rebuilt from the intact wire as the writer made them.
    let r = &v["refusals"]["piece"];
    let p = crypto::hex_decode(r["wire"].as_str().unwrap()).unwrap();
    let flip = |at: usize| { let mut c = p.clone(); c[at] ^= 1; c };
    let mut swapped = p.clone();
    swapped[..12].copy_from_slice(&crypto::hex_decode(r["otherIv"].as_str().unwrap()).unwrap());
    let cases: Vec<(&str, Vec<u8>, &[u8; 32])> = vec![
        ("intact", p.clone(), &mat.key),
        ("tagFlipped", flip(p.len() - 1), &mat.key),
        ("ctFlipped", flip(12), &mat.key),
        ("ivFlipped", flip(0), &mat.key),
        ("otherPiecesIv", swapped, &mat.key),
        ("cut27", p[..27].to_vec(), &mat.key),
        ("cutTag", p[..p.len() - 1].to_vec(), &mat.key),
        ("empty", Vec::new(), &mat.key),
        ("otherKey", p.clone(), &other.key),
    ];
    for (name, wire, key) in cases {
        let core = nest::open_piece(key, &wire).ok().map(|b| crypto::hex(&b));
        assert_eq!(core.map(Value::String).unwrap_or(Value::Null), r["opens"][name], "piece case {name}");
    }
    let mr = &v["refusals"]["mesh"];
    for (name, iv_ct) in mr["cases"].as_object().unwrap() {
        let s = Sealed { iv: iv_ct[0].as_str().unwrap().to_string(), ct: iv_ct[1].as_str().unwrap().to_string() };
        let core = nest::open_bytes(&mat.key, &s).ok().map(|b| crypto::hex(&b));
        assert_eq!(core.map(Value::String).unwrap_or(Value::Null), mr["opens"][name], "mesh case {name}");
    }
}
