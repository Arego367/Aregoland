//! Writes `native/shared/generated/vectors/cross-owner-core.json` (3642k): a
//! `PWv1` blob and an `enc:pw1:` name sealed by the core, for the web app to
//! open with its own `decryptFromSender` / `decryptStringFromSender` — the
//! other half of `cloud.json` → `pwcv1`/`pw1Name`.
//!
//! The ephemeral key and IV come from the system, so every run writes other
//! bytes: written once and committed, re-run only when the format changes.
//!
//!   cargo run --example cross_owner_vectors   (in core/)

use aregoland_core::crypto::{hex, P256Secret};
use aregoland_core::formats::cross_owner;
use serde_json::json;

const OUT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/cross-owner-core.json");

fn main() {
    let recipient = P256Secret::generate().unwrap();
    let id = "AL-CORE-RECIPIENT-0001";
    let (x, y) = recipient.public().jwk_xy();
    let plaintext: Vec<u8> = (0..300u32).map(|i| (i * 31 % 251) as u8).collect();
    let blob = cross_owner::seal(id, &recipient.public(), &plaintext).unwrap();
    let name = "Befund März.pdf";
    let stored = cross_owner::seal_text(id, &recipient.public(), name).unwrap();
    let doc = json!({
        "format": "cross-owner-core",
        "note": "PWv1 and enc:pw1: sealed by the core (core/src/formats/cross_owner.rs) for the web app to open. Written by `cargo run --example cross_owner_vectors`.",
        "recipient": { "deviceId": id, "privateJwk": { "kty": "EC", "crv": "P-256", "x": x, "y": y, "d": recipient.jwk_d().as_str(), "ext": true } },
        "blob": { "plaintext": hex(&plaintext), "blob": hex(&blob) },
        "name": { "plaintext": name, "stored": stored },
    });
    std::fs::write(OUT, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    println!("written {OUT}");
}
