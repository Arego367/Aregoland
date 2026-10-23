//! Writes `native/shared/generated/vectors/nest-core.json` (3642k): the Nest
//! byte material, a control message, a piece (also on the wire, and an empty
//! one), a request signature and a held proof, all written by the core, for
//! the web app (`nest-byte-crypto.ts`, `nest-piece-client.ts`, `nest-auth.ts`)
//! and the Nest (`daemon/nest/nest-byte-crypto.js`) to read — the other half
//! of `nest.json`.
//!
//! The IVs and the held nonce come from the system, so every run writes other
//! bytes: written once and committed, re-run only when the format changes.
//! The signature is made at the vector stand-in's fixed clock
//! (2026-10-21T12:00:00Z), so the app's own signature must be the same text.
//!
//!   cargo run --example nest_vectors   (in core/)

use aregoland_core::crypto::hex;
use aregoland_core::formats::nest;
use serde_json::json;

const OUT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/nest-core.json");
/// `FIXED_NOW` of `scripts/native-shared/vectors/env.ts`.
const FIXED_NOW: u64 = 1_792_584_000_000;

fn main() {
    let (eudi, secret) = ("ef".repeat(32), "core-account-secret-0001");
    let mat = nest::derive_material(&eudi, secret).unwrap();
    let control_text = r#"{"t":"want","hash":"cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd","from":"Gerät"}"#;
    let control = nest::seal_control(&mat.key, control_text).unwrap();
    let piece: Vec<u8> = (0..1500u32).map(|i| (i * 37 % 251) as u8).collect();
    let sealed = nest::seal_bytes(&mat.key, &piece).unwrap();
    let iv: [u8; 12] = aregoland_core::crypto::b64_decode(&sealed.iv).unwrap().try_into().unwrap();
    // The wire body from the same IV as `{iv, ct}`: the check proves both forms are one.
    let wire = nest::seal_piece_with(&mat.key, &piece, &iv).unwrap();
    let empty = nest::seal_piece(&mat.key, b"").unwrap();
    let url = "https://nest.example:8443/nest/upload/u-0001/3";
    let header = nest::sign_request(&mat.auth_token, "PUT", "/nest/upload/u-0001/3", FIXED_NOW);
    let hash = nest::sha256_hex(&piece);
    let nonce = nest::held_nonce().unwrap();
    let proof = nest::held_proof(&mat.auth_token, &hash, &nonce);
    let doc = json!({
        "format": "nest-core",
        "note": "Nest material, control message, piece ({iv, ct} and on the wire from the same IV), empty piece, request signature and held proof written by the core (core/src/formats/nest.rs) for the web app and the Nest to read. Written by `cargo run --example nest_vectors`.",
        "material": { "eudiHash": eudi, "accountSecret": secret, "channelId": mat.channel_id, "authToken": mat.auth_token.as_str(), "key": hex(&mat.key[..]) },
        "control": { "plaintext": control_text, "iv": control.iv, "ct": control.ct },
        "piece": { "plaintext": hex(&piece), "sha256": hash, "iv": sealed.iv, "ct": sealed.ct, "wireBody": hex(&wire) },
        "emptyPiece": { "wireBody": hex(&empty) },
        "signature": { "method": "PUT", "url": url, "now": FIXED_NOW, "header": header },
        "held": { "hash": hash, "nonceHex": nonce, "proof": proof },
    });
    std::fs::write(OUT, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    println!("written {OUT}");
}
