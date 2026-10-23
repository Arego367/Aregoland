//! Writes `native/shared/generated/vectors/account-core.json` (3642k): device
//! ids, signatures, the account-key certificate, binding, derivation and
//! succession, proof records, line proofs, a server frame, pairing acks and a
//! sender-key message made by the core, for the web app to check with its own
//! functions — the other half of `account.json`.
//!
//! Keys, nonces and IVs come from the system, so every run writes other
//! bytes: written once and committed, re-run only when a format changes.
//! The `WA1:` hull is built around a SOFTWARE key here (as in the web's
//! vectors): a platform authenticator does not run in a vector writer.
//!
//!   cargo run --example account_vectors   (in core/)

use aregoland_core::crypto::{self, P256Secret};
use aregoland_core::formats::account::{self, AccountProofRecord, Adopted, LineProof, LinePurpose, SenderSealed, Succession, SuccessionKind};
use aregoland_core::formats::pins::{EudiProof, ProofSource};
use serde_json::{json, Value};

const OUT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../native/shared/generated/vectors/account-core.json");
const NOW_MS: u64 = 1_792_584_000_000;

fn jwk_pair(k: &P256Secret) -> (Value, Value) {
    let (x, y) = k.public().jwk_xy();
    (json!({ "kty": "EC", "crv": "P-256", "x": x, "y": y }), json!({ "kty": "EC", "crv": "P-256", "x": x, "y": y, "d": k.jwk_d().as_str() }))
}

/// r ‖ s → DER, as an authenticator hands a signature back.
fn der(rs: &[u8; 64]) -> Vec<u8> {
    let int = |b: &[u8]| {
        let b = &b[b.iter().position(|x| *x != 0).unwrap_or(31)..];
        let mut v = vec![0x02];
        if b[0] & 0x80 != 0 {
            v.extend([b.len() as u8 + 1, 0]);
        } else {
            v.push(b.len() as u8);
        }
        v.extend_from_slice(b);
        v
    };
    let body = [int(&rs[..32]), int(&rs[32..])].concat();
    [vec![0x30, body.len() as u8], body].concat()
}

/// A `WA1:` hull from a software key, origin https://app.aregoland.eu.
fn wa1(key: &P256Secret, data: &str) -> String {
    let client = format!(
        "{{\"type\":\"webauthn.get\",\"challenge\":\"{}\",\"origin\":\"https://app.aregoland.eu\",\"crossOrigin\":false}}",
        crypto::b64url(&account::webauthn_challenge(data))
    );
    let mut auth = crypto::sha256(&[b"app.aregoland.eu"]).to_vec();
    auth.extend([0x05, 0, 0, 0, 0]);
    let mut signed = auth.clone();
    signed.extend_from_slice(&crypto::sha256(&[client.as_bytes()]));
    account::encode_wa1(&der(&key.sign(&signed)), &auth, client.as_bytes())
}

fn record(a: Adopted) -> AccountProofRecord {
    match a {
        Adopted::Stored(r) => r,
        other => panic!("not stored: {other:?}"),
    }
}

fn main() {
    let device = P256Secret::generate().unwrap();
    let acct = P256Secret::generate().unwrap();
    let next = P256Secret::generate().unwrap();
    let joined = P256Secret::generate().unwrap();
    let further = P256Secret::generate().unwrap();
    let session = P256Secret::generate().unwrap();
    let device_id = account::device_id(&device.public());
    let joined_id = account::device_id(&joined.public());
    let further_id = account::device_id(&further.public());
    let (device_pub, _) = jwk_pair(&device);
    let (acct_pub, acct_priv) = jwk_pair(&acct);
    let (joined_pub, _) = jwk_pair(&joined);

    let data = "aregoland-core|Grüße vom Kern|1792584000000";

    let proof_a = EudiProof { source: ProofSource::SelfDeclared, value: "wxyz-2345 6789-abcd-efgh-jkmn".into() };
    let proof_b = EudiProof { source: ProofSource::Wallet, value: " Wallet:Kern ".into() };
    let first = record(AccountProofRecord::adopt_own(None, &proof_a, None));
    let renewed = record(AccountProofRecord::adopt_own(Some(&first), &proof_b, Some(&proof_a)));

    let frame_key = account::create_frame_key().unwrap();
    let line = |purpose: LinePurpose, nonce: &str, fk: &str, ident: &P256Secret, id: &str| {
        let p = LineProof::create(ident, id, &session, NOW_MS, nonce, purpose, fk);
        json!({ "purpose": purpose.as_str(), "nonce": nonce, "frameKey": fk, "proof": p.to_value() })
    };

    let frame_text = r#"{"type":"inbox_msg","id":"core-1","payload":"Grüße \"vom\" Kern"}"#;
    let ack_nonce = account::new_ack_nonce().unwrap();
    let nest_target = format!("AC-{}", joined_id.to_uppercase().as_bytes().chunks(4).map(|c| std::str::from_utf8(c).unwrap()).collect::<Vec<_>>().join("-"));
    let joined_data = account::joined_key_proof_data(&device_id, &nest_target, &joined_id);

    let sender_key = account::generate_sender_key().unwrap();
    let sender_text = "Raum-Nachricht vom Kern – äöüß ✓";
    let SenderSealed { iv, ct } = account::seal_with_sender_key(&sender_key, sender_text).unwrap();
    let derive_info = "aregoland/group-move/v1|haus-kern";

    let device_ids: Vec<Value> = [&device_pub, &acct_pub, &joined_pub]
        .iter()
        .map(|j| json!({ "publicJwk": j, "deviceId": account::device_id(&account::public_from_jwk(j).unwrap()) }))
        .collect();

    let doc = json!({
        "format": "account-core",
        "note": "Device ids, identity signatures (software and a WA1 hull around a software key), the account-key certificate, binding, derivation and succession, proof records, line proofs, a server frame, pairing acks and a sender-key message made by the core (core/src/formats/account.rs) for the web app to check. Written by `cargo run --example account_vectors`.",
        "deviceIds": device_ids,
        "device": { "publicJwk": device_pub, "deviceId": device_id },
        "account": { "publicJwk": acct_pub, "privateJwk": acct_priv },
        "signature": { "data": data, "software": account::sign_data(&device, data), "webauthn": wa1(&device, data) },
        "certPayload": account::account_key_cert_payload(&acct.public()),
        "cert": account::sign_account_key_cert(&device, &acct.public()),
        "bindingPayload": account::account_device_binding_payload(&device_id),
        "binding": account::sign_account_device_binding(&acct, &device_id),
        "derive": { "info": derive_info, "length": 32, "hex": crypto::hex(&account::derive_from_account_key(&acct.jwk_d(), derive_info, 32).unwrap()) },
        "succession": Succession::create(SuccessionKind::Merge, &acct, &next, "2026-10-23T08:00:00.000Z").unwrap().to_value(),
        "proofRecord": {
            "proofA": { "source": proof_a.source.as_str(), "value": proof_a.value },
            "proofB": { "source": proof_b.source.as_str(), "value": proof_b.value },
            "first": serde_json::from_str::<Value>(&first.to_json()).unwrap(),
            "renewed": serde_json::from_str::<Value>(&renewed.to_json()).unwrap(),
        },
        "lines": [
            line(LinePurpose::Auth, "core-nonce-1", &frame_key, &device, &device_id),
            line(LinePurpose::Join, "core-nonce-2", "", &device, &device_id),
            line(LinePurpose::AuthIdentity, "core-nonce-3", "", &further, &further_id),
        ],
        "serverFrame": { "frameKey": frame_key, "text": frame_text, "attested": account::attest_frame(&frame_key, frame_text) },
        "pairingAck": {
            "nonce": ack_nonce, "scannerId": device_id, "deviceTarget": joined_id, "nestTarget": nest_target, "joinedId": joined_id,
            "device": account::ack_proof(account::DEVICE_ADD_ACK_DOMAIN, &ack_nonce, &device_id, &joined_id).unwrap(),
            "nest": account::ack_proof(account::NEST_PAIR_ACK_DOMAIN, &ack_nonce, &device_id, &nest_target).unwrap(),
            "joined": account::ack_proof(account::DEVICE_ADD_JOINED_DOMAIN, &ack_nonce, &device_id, &joined_id).unwrap(),
            "joinedData": joined_data, "joinedPublicJwk": joined_pub, "joinedSignature": account::sign_data(&joined, &joined_data),
        },
        "senderKey": { "key": sender_key, "text": sender_text, "sealed": { "iv": iv, "ct": ct } },
    });
    std::fs::write(OUT, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    println!("written {OUT}");
}
