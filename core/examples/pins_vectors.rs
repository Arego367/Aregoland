//! Writes `native/shared/generated/vectors/pins-core.json` (3642k): short-code
//! values, EUDI recovery vaults, PIN records and Nest key halves made by the
//! core, for the web app to open and check with its own functions — the
//! other half of `pins.json`.
//!
//! IVs, salts and the Nest key come from the system, so every run writes
//! other bytes: written once and committed, re-run only when a format changes.
//!
//!   cargo run --example pins_vectors   (in core/)

use aregoland_core::crypto::P256Secret;
use aregoland_core::formats::pins::{self, AppLockState, EudiProof, PinRecord, ProofSource, RecoveryVault, VaultIdentity};
use serde_json::{json, Value};

const OUT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/pins-core.json");

fn private_jwk(k: &P256Secret) -> Value {
    let (x, y) = k.public().jwk_xy();
    json!({ "kty": "EC", "crv": "P-256", "x": x, "y": y, "d": k.jwk_d().as_str(), "ext": true })
}

fn main() {
    let short: Vec<Value> = [("K7QX2M", "Lisa Müller 🌻"), (" ab cd ef ", "Kurzname"), ("ß9", "")]
        .iter()
        .map(|(code, text)| json!({ "code": code, "plaintext": text, "sealed": pins::short_code_seal(code, text).unwrap() }))
        .collect();

    let plain = RecoveryVault {
        eudi_hash: "eh-core-0001".into(),
        account_secret: "a2Vybi1rb250by1nZWhlaW1uaXM".into(),
        guardian_ids: vec!["g-zwei".into(), "g-eins".into()],
        created_at: "2026-10-23T08:00:00.000Z".into(),
        identities: None,
    };
    let with_ids = RecoveryVault {
        identities: Some(vec![
            VaultIdentity {
                id: "p-b".into(), profile_root: "root-b".into(), account_secret: "as-b".into(),
                recovery_jwk: private_jwk(&P256Secret::generate().unwrap()), nickname: "Bä \"Zwei\"".into(),
                created_at: "2026-10-23T08:00:00.000Z".into(), hidden: true,
            },
            VaultIdentity {
                id: "p-a".into(), profile_root: "root-a".into(), account_secret: "as-a".into(),
                recovery_jwk: private_jwk(&P256Secret::generate().unwrap()), nickname: "Eins\n".into(),
                created_at: "2026-10-23T08:00:00.000Z".into(), hidden: false,
            },
        ]),
        ..plain.clone()
    };
    let cases = [
        (EudiProof { source: ProofSource::SelfDeclared, value: "wxyz-2345 6789-abcd-efgh-jkmn".into() }, &plain),
        (EudiProof { source: ProofSource::Wallet, value: " Wallet:Ünïcode-Nachweis ".into() }, &with_ids),
    ];
    let eudi: Vec<Value> = cases
        .iter()
        .map(|(proof, vault)| {
            let mat = pins::derive_recovery_material(proof).unwrap();
            let text = vault.to_json();
            json!({
                "proof": { "source": proof.source.as_str(), "value": proof.value },
                "recoveryId": mat.recovery_id,
                "fingerprint": pins::eudi_proof_fingerprint(proof),
                "vaultJson": text,
                "sealed": pins::seal_recovery_vault(&mat, &text).unwrap(),
                "vaultFingerprint": pins::recovery_vault_fingerprint(vault),
            })
        })
        .collect();

    let lock = AppLockState { pin: Some(PinRecord::new("735190", pins::APP_LOCK_PIN_ITERATIONS).unwrap()), biometric_credential_id: None };
    let reports = PinRecord::new("24681357", pins::REPORTS_PIN_ITERATIONS).unwrap();

    let nest: Vec<Value> = ["k2m9qp", "ZZZZZZ"]
        .iter()
        .map(|s1| {
            let key = P256Secret::generate().unwrap().public();
            let (x, y) = key.jwk_xy();
            json!({ "publicJwk": { "kty": "EC", "crv": "P-256", "x": x, "y": y }, "codeS1": s1, "half": pins::nest_key_half(&key, s1).unwrap() })
        })
        .collect();

    let doc = json!({
        "format": "pins-core",
        "note": "Short-code values, EUDI recovery vaults, PIN records and Nest key halves made by the core (core/src/formats/pins.rs) for the web app to open. Written by `cargo run --example pins_vectors`.",
        "shortCode": short,
        "eudi": eudi,
        "appLock": { "pin": "735190", "stored": serde_json::from_str::<Value>(&lock.to_json()).unwrap() },
        "reportsPin": { "pin": "24681357", "stored": serde_json::from_str::<Value>(&reports.to_json()).unwrap() },
        "nestKeyHalf": nest,
    });
    std::fs::write(OUT, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    println!("written {OUT}");
}
