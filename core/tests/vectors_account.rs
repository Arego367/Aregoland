//! Identity and proofs against the web app's vectors (account.json, 3642k):
//! the core derives the same ids, judges every case as the app does,
//! verifies the web's signatures (their nonce is the writer's: verify only)
//! and writes the same MACs, payloads and sealed bytes.

use aregoland_core::crypto::{b64_decode, hex, P256Public, P256Secret};
use aregoland_core::formats::account::{self, AccountProofRecord, LineProof, LinePurpose, PairingKind, SenderSealed, Succession, SuccessionKind};
use aregoland_core::formats::pins::{EudiProof, ProofSource};
use serde_json::Value;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap()
}

fn public(jwk: &Value) -> P256Public {
    P256Public::from_jwk(s(&jwk["x"]), s(&jwk["y"])).unwrap()
}

fn secret(jwk: &Value) -> P256Secret {
    P256Secret::from_jwk_d(s(&jwk["d"])).unwrap()
}

fn proof(v: &Value) -> EudiProof {
    EudiProof { source: ProofSource::from_stored(s(&v["source"])), value: s(&v["value"]).to_string() }
}

#[test]
fn device_id_and_its_tests() {
    let v = &vectors()["deviceId"];
    let key = public(&v["publicJwk"]);
    assert_eq!(hex(&key.raw()), s(&v["rawHex"]));
    assert_eq!(account::device_id(&key), s(&v["deviceId"]));
    assert!(s(&v["sha256Hex"]).starts_with(s(&v["deviceId"])));
    for c in v["isDeviceId"].as_array().unwrap() {
        assert_eq!(account::is_device_id(s(&c["value"])), c["ok"].as_bool().unwrap(), "isDeviceId({:?})", c["value"]);
    }
    for c in v["selfCertifies"].as_array().unwrap() {
        assert_eq!(account::device_id_self_certifies(s(&c["derived"]), s(&c["claimed"])), c["ok"].as_bool().unwrap(), "{c}");
    }
    assert!(account::key_self_certifies(s(&v["deviceId"]), &key));
    // A JWK with `d` is a private key: WebCrypto imports none for verify.
    assert!(account::public_from_jwk(&v["publicJwk"]).is_some());
    assert!(account::public_from_jwk(&vectors()["signature"]["privateJwk"]).is_none());
}

#[test]
fn identity_signatures_verify() {
    let doc = vectors();
    let v = &doc["signature"];
    let key = secret(&v["privateJwk"]).public();
    let data = s(&v["data"]);
    assert!(account::verify_data(&key, s(&v["software"]), data));
    assert!(account::verify_any_identity_signature(&key, s(&v["software"]), data));
    for w in [&v["webauthn"], &v["webauthnLocalhost"]] {
        assert!(account::verify_any_identity_signature(&key, s(&w["signature"]), data));
        assert!(!account::verify_data(&key, s(&w["signature"]), data), "verifyData refuses WA1");
        // The hull's parts are where the core puts them.
        let der = aregoland_core::crypto::hex_decode(s(&w["derHex"])).unwrap();
        let auth = aregoland_core::crypto::hex_decode(s(&w["authenticatorDataHex"])).unwrap();
        assert_eq!(account::encode_wa1(&der, &auth, s(&w["clientDataJSON"]).as_bytes()), s(&w["signature"]));
    }
    for c in doc["webauthnCases"]["cases"].as_array().unwrap() {
        assert_eq!(account::verify_any_identity_signature(&key, s(&c["signature"]), data), c["ok"].as_bool().unwrap(), "WA1 case {}", c["name"]);
    }
    let mine = account::sign_data(&secret(&v["privateJwk"]), data);
    assert!(account::verify_data(&key, &mine, data));
}

#[test]
fn account_key_cert_binding_derive_succession() {
    let v = &vectors()["accountKey"];
    let device = public(&v["device"]["publicJwk"]);
    let acct = public(&v["account"]["publicJwk"]);
    let id = s(&v["device"]["deviceId"]);
    assert_eq!(account::account_key_cert_payload(&acct), s(&v["certPayload"]));
    assert_eq!(account::account_device_binding_payload(id), s(&v["bindingPayload"]));
    assert!(account::verify_account_key_certificate(id, &device, &acct, s(&v["cert"])));
    assert!(account::verify_account_key_chain(id, &device, &acct, s(&v["cert"]), s(&v["bindingPayload"]), s(&v["binding"])));
    assert_eq!(account::account_key_fingerprint(&acct), s(&v["account"]["fingerprint"]));

    let d = s(&v["account"]["privateJwk"]["d"]);
    let derived = account::derive_from_account_key(d, s(&v["derive"]["info"]), v["derive"]["length"].as_u64().unwrap() as usize).unwrap();
    assert_eq!(hex(&derived), s(&v["derive"]["hex"]));

    let succ = Succession::from_value(&v["succession"]).unwrap();
    assert!(succ.verify());
    assert_eq!(succ.kind, SuccessionKind::Rotate);
    assert_eq!(succ.next, public(&v["next"]["publicJwk"]));
    let mine = Succession::create(SuccessionKind::Rotate, &secret(&v["account"]["privateJwk"]), &secret(&v["next"]["privateJwk"]), &succ.at).unwrap();
    assert!(mine.verify());
    // The same canonical form: the web's signature verifies over the core's record.
    let crossed = Succession { prev_sig: succ.prev_sig.clone(), ..mine };
    assert!(crossed.verify());
}

#[test]
fn proof_records_as_the_app_judges() {
    let r = &vectors()["proofRecord"];
    let (a, b) = (proof(&r["proofA"]), proof(&r["proofB"]));
    let parse = |v: &Value| AccountProofRecord::from_value(v).unwrap();
    let first = parse(&r["first"]);
    let renewed = parse(&r["renewed"]);
    assert_eq!(AccountProofRecord::adopt_own(None, &a, None), account::Adopted::Stored(first.clone()));
    assert_eq!(AccountProofRecord::adopt_own(Some(&first), &b, Some(&a)), account::Adopted::Stored(renewed.clone()));
    assert_eq!(AccountProofRecord::adopt_own(Some(&first), &a, None), account::Adopted::Same);
    assert_eq!(AccountProofRecord::adopt_own(Some(&first), &b, None), account::Adopted::Kept);
    assert_eq!(AccountProofRecord::adopt_own(Some(&first), &b, Some(&b)), account::Adopted::Kept);
    for c in r["replace"].as_array().unwrap() {
        let stored = (!c["stored"].is_null()).then(|| parse(&c["stored"]));
        assert_eq!(AccountProofRecord::may_replace(stored.as_ref(), &parse(&c["incoming"])), c["ok"].as_bool().unwrap(), "{}", c["name"]);
    }
    for c in r["parse"].as_array().unwrap() {
        let got = AccountProofRecord::parse(s(&c["input"]));
        match &c["record"] {
            Value::Null => assert!(got.is_none(), "{} parses", c["input"]),
            want => {
                let got = got.unwrap_or_else(|| panic!("{} does not parse", c["input"]));
                assert_eq!(got, parse(want));
                assert_eq!(serde_json::from_str::<Value>(&got.to_json()).unwrap(), *want);
            }
        }
    }
    assert_eq!(renewed.to_json(), s(&r["parse"][0]["input"]), "the app's field order");
}

#[test]
fn line_proofs_verify() {
    let l = &vectors()["line"];
    let now = 1_792_584_000_000.0;
    for (v, purpose) in [(&l["auth"], LinePurpose::Auth), (&l["join"], LinePurpose::Join), (&l["furtherIdentity"], LinePurpose::AuthIdentity)] {
        assert_eq!(s(&v["purpose"]), purpose.as_str());
        let p = LineProof::from_value(&v["proof"]).unwrap();
        assert!(p.verify(s(&v["nonce"]), purpose, s(&v["frameKey"]), now), "{purpose:?}");
        assert!(!p.verify(s(&v["nonce"]), purpose, s(&v["frameKey"]), now + 301_000.0), "{purpose:?} too old");
    }
    // The core's own, from the session key the writer drew.
    let session = secret(&l["sessionKey"]["privateJwk"]);
    let ident = secret(&l["identity"]["privateJwk"]);
    let id = s(&l["identity"]["deviceId"]);
    let p = LineProof::create(&ident, id, &session, 1_792_584_000_000, "n", LinePurpose::Auth, "");
    assert_eq!(p.session_key, public(&l["auth"]["proof"]["session_jwk"]));
    assert!(p.verify("n", LinePurpose::Auth, "", now));
    assert_eq!(LineProof::from_value(&p.to_value()).unwrap(), p);
}

#[test]
fn server_frames_as_the_app_splits_them() {
    let v = &vectors()["serverFrame"];
    let key = s(&v["frameKey"]);
    assert_eq!(account::attest_frame(key, s(&v["text"])), s(&v["attested"]));
    assert!(account::is_server_frame(s(&v["attested"]), key));
    let (body, mac) = account::split_server_frame(s(&v["attested"])).unwrap();
    assert_eq!((body.as_str(), mac.as_str()), (s(&v["split"]["body"]), s(&v["split"]["mac"])));
    for c in v["splitCases"].as_array().unwrap() {
        let got = account::split_server_frame(s(&c["raw"]));
        match &c["split"] {
            Value::Null => assert!(got.is_none(), "{} splits", c["raw"]),
            w => assert_eq!(got.unwrap(), (s(&w["body"]).to_string(), s(&w["mac"]).to_string())),
        }
        assert_eq!(account::is_server_frame(s(&c["raw"]), key), c["verifies"].as_bool().unwrap(), "{}", c["raw"]);
    }
    for c in v["attestCases"].as_array().unwrap() {
        assert_eq!(account::attest_frame(key, s(&c["text"])), s(&c["attested"]), "{}", c["text"]);
    }
}

#[test]
fn pairing_acks_as_the_app_writes_them() {
    let k = &vectors()["pairingAck"];
    let nonce = s(&k["nonce"]).to_string();
    let scanner = s(&k["scannerId"]);
    let (dev, nest, joined) = (s(&k["deviceTarget"]), s(&k["nestTarget"]), s(&k["joinedId"]));
    assert_eq!(account::ack_proof(account::DEVICE_ADD_ACK_DOMAIN, &nonce, scanner, dev).unwrap(), s(&k["device"]));
    assert_eq!(account::ack_proof(account::NEST_PAIR_ACK_DOMAIN, &nonce, scanner, nest).unwrap(), s(&k["nest"]));
    assert_eq!(account::ack_proof(account::DEVICE_ADD_JOINED_DOMAIN, &nonce, scanner, joined).unwrap(), s(&k["joined"]));
    let nonces = vec!["AAAA".to_string(), nonce];
    assert!(account::judge_ack(PairingKind::Device, &nonces, scanner, dev, s(&k["device"])));
    assert!(account::judge_ack(PairingKind::Nest, &nonces, scanner, nest, s(&k["nest"])));
    assert!(account::judge_joined_id(&nonces, scanner, joined, s(&k["joined"])));
    let jk = &k["joinedKey"];
    assert_eq!(account::joined_key_proof_data(scanner, nest, joined), s(&jk["data"]));
    assert!(account::verify_data(&public(&jk["publicJwk"]), s(&jk["signature"]), s(&jk["data"])));
}

#[test]
fn sender_key_opens_and_reproduces() {
    let v = &vectors()["senderKey"];
    let sealed = SenderSealed { iv: s(&v["sealed"]["iv"]).to_string(), ct: s(&v["sealed"]["ct"]).to_string() };
    assert_eq!(account::open_with_sender_key(s(&v["key"]), &sealed).unwrap(), s(&v["text"]));
    let iv: [u8; 12] = b64_decode(&sealed.iv).unwrap().try_into().unwrap();
    assert_eq!(account::seal_with_sender_key_with(s(&v["key"]), s(&v["text"]), &iv).unwrap(), sealed);
}
