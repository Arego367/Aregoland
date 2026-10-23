//! Attacks on identity and proofs (3642k): every field changed, the wrong
//! key, id, nonce, purpose or binding, cut short, empty, garbage — nothing
//! verifies, nothing panics. Starts from the web app's own vectors
//! (account.json), so what is attacked is what the app really writes.

use aregoland_core::crypto::{self, b64_decode, b64url, P256Public, P256Secret};
use aregoland_core::formats::account::{self, AccountProofRecord, LineProof, LinePurpose, PairingKind, SenderSealed, Succession};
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

/// Every one-character change of an ASCII text (each position, one bit).
fn ascii_flips(text: &str) -> impl Iterator<Item = (usize, String)> + '_ {
    (0..text.len()).filter_map(move |i| {
        let mut b = text.as_bytes().to_vec();
        b[i] ^= 0x01;
        String::from_utf8(b).ok().filter(|t| t != text).map(|t| (i, t))
    })
}

fn garbage(n: usize) -> Vec<u8> {
    let mut len = [0u8; 1];
    crypto::fill_random(&mut len).unwrap();
    let mut b = vec![0u8; (len[0] as usize) % n];
    crypto::fill_random(&mut b).unwrap();
    b
}

fn garbage_text(n: usize) -> String {
    String::from_utf8_lossy(&garbage(n)).into_owned()
}

#[test]
fn attack_software_signature() {
    let v = &vectors()["signature"];
    let key = secret(&v["privateJwk"]).public();
    let (sig, data) = (s(&v["software"]), s(&v["data"]));
    let raw = b64_decode(sig).unwrap();
    for i in 0..raw.len() {
        let mut b = raw.clone();
        b[i] ^= 0x01;
        assert!(!account::verify_any_identity_signature(&key, &crypto::b64(&b), data), "byte {i} changed still verifies");
    }
    assert!(!account::verify_data(&P256Secret::generate().unwrap().public(), sig, data), "another key");
    assert!(!account::verify_data(&key, sig, &format!("{data} ")), "other data");
    assert!(!account::verify_data(&key, &crypto::b64(&raw[..63]), data), "cut short");
    assert!(!account::verify_data(&key, "", data));
    for _ in 0..300 {
        let g = garbage_text(120);
        assert!(!account::verify_any_identity_signature(&key, &g, data));
        assert!(!account::verify_any_identity_signature(&key, &format!("WA1:{g}"), data));
        assert!(!account::verify_any_identity_signature(&key, &format!("WA1:{}", b64url(&garbage(400))), data));
    }
}

#[test]
fn attack_webauthn_hull() {
    let doc = vectors();
    let v = &doc["signature"];
    let key = secret(&v["privateJwk"]).public();
    let data = s(&v["data"]);
    let w = &v["webauthn"];
    let der = crypto::hex_decode(s(&w["derHex"])).unwrap();
    let auth = crypto::hex_decode(s(&w["authenticatorDataHex"])).unwrap();
    let cdj = s(&w["clientDataJSON"]).as_bytes().to_vec();
    assert!(account::verify_any_identity_signature(&key, &account::encode_wa1(&der, &auth, &cdj), data), "setup");
    for i in 0..der.len() {
        let mut b = der.clone();
        b[i] ^= 0x01;
        let verifies = account::verify_any_identity_signature(&key, &account::encode_wa1(&b, &auth, &cdj), data);
        // Strict DER (3642ag): no other spelling of the signature reads,
        // the sequence length (byte 1) included.
        assert!(!verifies, "DER byte {i}");
    }
    let mut longer = der.clone();
    longer.push(0);
    assert!(!account::verify_any_identity_signature(&key, &account::encode_wa1(&longer, &auth, &cdj), data), "bytes after s are refused");
    // The same, with the sequence length grown to cover it: only the byte
    // after `s` is wrong.
    longer[1] += 1;
    assert!(!account::verify_any_identity_signature(&key, &account::encode_wa1(&longer, &auth, &cdj), data), "a byte after s inside the sequence is refused");
    let mut padded = der.clone();
    // r with a needless leading zero: the same number, not minimal → refused.
    padded.splice(4..4, [0u8]);
    padded[3] += 1;
    padded[1] += 1;
    assert!(!account::verify_any_identity_signature(&key, &account::encode_wa1(&padded, &auth, &cdj), data), "a non-minimal integer is refused");
    for i in 0..auth.len() {
        let mut b = auth.clone();
        b[i] ^= 0x01;
        assert!(!account::verify_any_identity_signature(&key, &account::encode_wa1(&der, &b, &cdj), data), "authData byte {i}");
    }
    for i in 0..cdj.len() {
        let mut b = cdj.clone();
        b[i] ^= 0x01;
        assert!(!account::verify_any_identity_signature(&key, &account::encode_wa1(&der, &auth, &b), data), "clientData byte {i}");
    }
    let sig = s(&w["signature"]);
    for (i, t) in ascii_flips(sig) {
        assert!(!account::verify_any_identity_signature(&key, &t, data), "WA1 text char {i}");
    }
    assert!(!account::verify_any_identity_signature(&P256Secret::generate().unwrap().public(), sig, data), "another key");
    assert!(!account::verify_any_identity_signature(&key, sig, "other data"), "other data");
    assert!(!account::verify_any_identity_signature(&key, &account::encode_wa1(&der, &auth[..36], &cdj), data), "authData cut to 36");
    assert!(!account::verify_any_identity_signature(&key, &sig[..sig.len() - 4], data), "WA1 cut short");
    assert!(!account::verify_any_identity_signature(&key, "WA1:", data));
    for _ in 0..2000 {
        let _ = account::der_to_raw_p256(&garbage(80));
    }
    for o in ["https://evil.example", "https://app.aregoland.eu.evil.example", "http://app.aregoland.eu", "https://localhost.evil.example",
              "http://localhost@evil.example", "https://evil.example/localhost", "javascript://localhost", "", &"x".repeat(300)] {
        assert_ne!(account::webauthn_origin_host(o).as_deref(), Some("localhost"), "{o}");
        assert!(account::webauthn_origin_host(o).is_none(), "{o}");
    }
}

#[test]
fn attack_account_key_chain() {
    let v = &vectors()["accountKey"];
    let device = public(&v["device"]["publicJwk"]);
    let acct = public(&v["account"]["publicJwk"]);
    let id = s(&v["device"]["deviceId"]);
    let (cert, payload, binding) = (s(&v["cert"]), s(&v["bindingPayload"]), s(&v["binding"]));
    let other = P256Secret::generate().unwrap();
    let other_id = account::device_id(&other.public());
    assert!(account::verify_account_key_chain(id, &device, &acct, cert, payload, binding), "setup");
    assert!(!account::verify_account_key_chain(&other_id, &device, &acct, cert, payload, binding), "another device id");
    assert!(!account::verify_account_key_chain(&id[..12], &device, &acct, cert, payload, binding), "a 48-bit id");
    assert!(!account::verify_account_key_chain(id, &other.public(), &acct, cert, payload, binding), "another device key");
    assert!(!account::verify_account_key_chain(id, &device, &other.public(), cert, payload, binding), "another account key");
    let forged_cert = account::sign_account_key_cert(&other, &acct);
    assert!(!account::verify_account_key_chain(id, &device, &acct, &forged_cert, payload, binding), "cert by another key");
    let cert_for_other = account::sign_account_key_cert(&secret(&v["device"]["privateJwk"]), &other.public());
    assert!(!account::verify_account_key_chain(id, &device, &acct, &cert_for_other, payload, binding), "cert for another account key");
    assert!(!account::verify_account_key_chain(id, &device, &acct, binding, payload, binding), "binding as cert");
    assert!(!account::verify_account_key_chain(id, &device, &acct, cert, &account::account_device_binding_payload(&other_id), binding), "binding of another device");
    assert!(!account::verify_account_key_chain(id, &device, &acct, cert, payload, cert), "cert as binding");
    for (i, t) in ascii_flips(cert) {
        assert!(!account::verify_account_key_certificate(id, &device, &acct, &t), "cert char {i}");
    }
    for (i, t) in ascii_flips(binding) {
        assert!(!account::verify_account_key_chain(id, &device, &acct, cert, payload, &t), "binding char {i}");
    }
    assert!(!account::verify_account_key_chain(id, &device, &acct, "", payload, binding));
    assert!(!account::verify_account_key_chain(id, &device, &acct, cert, payload, ""));
    assert!(!account::verify_account_key_chain("", &device, &acct, cert, payload, binding));
    let d = s(&v["account"]["privateJwk"]["d"]);
    assert!(account::derive_from_account_key("", "x", 32).is_err());
    assert!(account::derive_from_account_key(d, "", 32).is_err());
    assert!(account::derive_from_account_key(d, "x", 0).is_err());
    assert!(account::derive_from_account_key(d, "x", 65).is_err());
    assert_ne!(*account::derive_from_account_key(d, "a", 32).unwrap(), *account::derive_from_account_key(d, "b", 32).unwrap(), "info separates");
}

#[test]
fn attack_succession() {
    let v = &vectors()["accountKey"];
    let good = Succession::from_value(&v["succession"]).unwrap();
    assert!(good.verify(), "setup");
    let swapped = Succession { prev: good.next.clone(), next: good.prev.clone(), prev_sig: good.next_sig.clone(), next_sig: good.prev_sig.clone(), ..good.clone() };
    assert!(!swapped.verify(), "prev and next swapped");
    assert!(!Succession { kind: aregoland_core::formats::account::SuccessionKind::Merge, ..good.clone() }.verify(), "other kind");
    assert!(!Succession { at: "2030-01-01T00:00:00.000Z".into(), ..good.clone() }.verify(), "other date");
    assert!(!Succession { next_sig: good.prev_sig.clone(), ..good.clone() }.verify(), "one signature twice");
    assert!(!Succession { next: P256Secret::generate().unwrap().public(), ..good.clone() }.verify(), "another successor");
    assert!(!Succession { next: good.prev.clone(), ..good.clone() }.verify(), "a key succeeds itself");
    for (i, t) in ascii_flips(&good.prev_sig) {
        assert!(!Succession { prev_sig: t, ..good.clone() }.verify(), "prevSig char {i}");
    }
    for (i, t) in ascii_flips(&good.next_sig) {
        assert!(!Succession { next_sig: t, ..good.clone() }.verify(), "nextSig char {i}");
    }
    let mut wa1 = v["succession"].clone();
    wa1["prevSig"] = Value::String(format!("WA1:{}", good.prev_sig));
    assert!(!Succession::from_value(&wa1).unwrap().verify(), "WA1 form");
    for field in ["v", "kind", "prev", "next", "at", "prevSig", "nextSig"] {
        let mut x = v["succession"].clone();
        x.as_object_mut().unwrap().remove(field);
        assert!(Succession::from_value(&x).is_none(), "without {field}");
    }
    let me = P256Secret::generate().unwrap();
    assert!(Succession::create(account::SuccessionKind::Rotate, &me, &me, "x").is_err());
}

#[test]
fn attack_proof_record() {
    let r = &vectors()["proofRecord"];
    let first = AccountProofRecord::from_value(&r["first"]).unwrap();
    let renewed = AccountProofRecord::from_value(&r["renewed"]).unwrap();
    assert!(AccountProofRecord::may_replace(Some(&first), &renewed), "setup");
    for (i, t) in ascii_flips(&renewed.reveals[0]) {
        let forged = AccountProofRecord { reveals: vec![t], ..renewed.clone() };
        assert!(!AccountProofRecord::may_replace(Some(&first), &forged), "reveal char {i}");
    }
    for (i, t) in ascii_flips(&first.commit) {
        let forged = AccountProofRecord { commit: t, ..first.clone() };
        assert!(!AccountProofRecord::may_replace(Some(&first), &forged), "same fp, commit char {i}");
    }
    assert!(!AccountProofRecord::may_replace(Some(&renewed), &first), "back to the older");
    assert_eq!(AccountProofRecord::judge_incoming(Some(&first), &AccountProofRecord { reveals: vec![], ..renewed.clone() }), account::Incoming::Refuse);
    assert_eq!(AccountProofRecord::judge_incoming(Some(&first), &renewed), account::Incoming::Store);
    assert_eq!(AccountProofRecord::judge_incoming(Some(&renewed), &renewed), account::Incoming::Keep);
    for _ in 0..2000 {
        let _ = AccountProofRecord::parse(&garbage_text(200));
    }
    for t in ["", "null", "[]", "{", "{\"v\":1}", "{\"v\":true,\"fp\":\"\",\"commit\":\"\"}"] {
        assert!(AccountProofRecord::parse(t).is_none(), "{t}");
    }
}

#[test]
fn attack_line_proof() {
    let l = &vectors()["line"];
    let now = 1_792_584_000_000.0;
    let v = &l["auth"];
    let (nonce, fk) = (s(&v["nonce"]), s(&v["frameKey"]));
    let p = LineProof::from_value(&v["proof"]).unwrap();
    assert!(p.verify(nonce, LinePurpose::Auth, fk, now), "setup");
    assert!(!p.verify("other-nonce", LinePurpose::Auth, fk, now), "another line's nonce");
    assert!(!p.verify(nonce, LinePurpose::Join, fk, now), "another purpose");
    assert!(!p.verify(nonce, LinePurpose::Auth, "", now), "frame key dropped");
    assert!(!p.verify(nonce, LinePurpose::Auth, &"0".repeat(64), now), "another frame key");
    assert!(!p.verify("", LinePurpose::Auth, fk, now), "no nonce");
    assert!(!p.verify(nonce, LinePurpose::Auth, fk, now - 301_000.0), "from the future");
    let other = P256Secret::generate().unwrap();
    assert!(!LineProof { device_id: account::device_id(&other.public()), ..p.clone() }.verify(nonce, LinePurpose::Auth, fk, now), "another device id");
    assert!(!LineProof { public_key: other.public(), ..p.clone() }.verify(nonce, LinePurpose::Auth, fk, now), "another identity key");
    assert!(!LineProof { session_key: other.public(), ..p.clone() }.verify(nonce, LinePurpose::Auth, fk, now), "another session key");
    assert!(!LineProof { timestamp: "1792584000001".into(), ..p.clone() }.verify(nonce, LinePurpose::Auth, fk, now), "timestamp edited");
    assert!(!LineProof { binding: format!("WA1:{}", p.binding), ..p.clone() }.verify(nonce, LinePurpose::Auth, fk, now), "binding in WA1 form");
    assert!(!LineProof { binding: p.signature.clone(), ..p.clone() }.verify(nonce, LinePurpose::Auth, fk, now), "signature as binding");
    for (i, t) in ascii_flips(&p.signature) {
        assert!(!LineProof { signature: t, ..p.clone() }.verify(nonce, LinePurpose::Auth, fk, now), "signature char {i}");
    }
    for (i, t) in ascii_flips(&p.binding) {
        assert!(!LineProof { binding: t, ..p.clone() }.verify(nonce, LinePurpose::Auth, fk, now), "binding char {i}");
    }
    for _ in 0..500 {
        let _ = LineProof::from_value(&serde_json::from_str::<Value>(&garbage_text(100)).unwrap_or(Value::Null));
    }
}

#[test]
fn attack_server_frame() {
    let v = &vectors()["serverFrame"];
    let key = s(&v["frameKey"]);
    let att = s(&v["attested"]);
    assert!(account::is_server_frame(att, key), "setup");
    for i in 0..att.len() {
        let mut b = att.as_bytes().to_vec();
        b[i] ^= 0x01;
        if let Ok(t) = String::from_utf8(b) {
            assert!(!account::is_server_frame(&t, key), "byte {i} changed still verifies");
        }
    }
    let mut other = key.as_bytes().to_vec();
    other[0] ^= 0x01;
    assert!(!account::is_server_frame(att, std::str::from_utf8(&other).unwrap()), "another key");
    assert!(!account::is_server_frame(att, &key.to_uppercase()), "the key in another spelling");
    assert!(!account::is_server_frame(att, ""), "no key");
    for n in [1, 2, 10, 74, 75, att.len()] {
        assert!(!account::is_server_frame(&att[..att.len() - n], key), "cut by {n}");
    }
    assert!(!account::is_server_frame(&format!("{att}\n"), key), "a newline after");
    // Moving the field into a nested object does not carry the proof along.
    let (body, mac) = account::split_server_frame(att).unwrap();
    assert!(!account::is_server_frame(&format!("{{\"a\":{body},\"srv\":\"{mac}\"}}"), key), "wrapped");
    for _ in 0..1000 {
        let g = garbage_text(200);
        assert!(!account::is_server_frame(&g, key));
        assert!(!account::is_server_frame(&format!("{g},\"srv\":\"{mac}\"}}"), key));
        let _ = account::attest_frame(key, &g);
    }
}

#[test]
fn attack_pairing_ack() {
    let k = &vectors()["pairingAck"];
    let nonces = vec![s(&k["nonce"]).to_string()];
    let scanner = s(&k["scannerId"]);
    let (dev, nest, joined) = (s(&k["deviceTarget"]), s(&k["nestTarget"]), s(&k["joinedId"]));
    let proof = s(&k["device"]);
    assert!(account::judge_ack(PairingKind::Device, &nonces, scanner, dev, proof), "setup");
    for (i, t) in ascii_flips(proof) {
        assert!(!account::judge_ack(PairingKind::Device, &nonces, scanner, dev, &t), "proof char {i}");
    }
    assert!(!account::judge_ack(PairingKind::Nest, &nonces, scanner, dev, proof), "device proof for a Nest");
    assert!(!account::judge_ack(PairingKind::Device, &nonces, scanner, nest, s(&k["nest"])), "nest proof for a device");
    assert!(!account::judge_joined_id(&nonces, scanner, joined, proof), "ack proof for the joined id");
    assert!(!account::judge_ack(PairingKind::Device, &nonces, &account::device_id(&P256Secret::generate().unwrap().public()), dev, proof), "another scanner");
    assert!(!account::judge_ack(PairingKind::Device, &nonces, scanner, "aaaaaaaaaaaaaaaaaaaaaaaa", proof), "another target");
    assert!(!account::judge_ack(PairingKind::Device, &[account::new_ack_nonce().unwrap()], scanner, dev, proof), "another nonce");
    assert!(!account::judge_ack(PairingKind::Device, &[], scanner, dev, proof), "no nonce remembered");
    assert!(!account::judge_ack(PairingKind::Device, &nonces, "", dev, proof), "no scanner");
    assert!(!account::judge_ack(PairingKind::Device, &nonces, scanner, dev, ""), "no proof");
    assert!(!account::judge_ack(PairingKind::Device, &nonces, scanner, dev, &proof[..proof.len() - 1]), "proof cut short");
    assert!(!account::judge_joined_id(&nonces, scanner, "", s(&k["joined"])), "no joined id");
    assert!(account::ack_proof(account::DEVICE_ADD_ACK_DOMAIN, "", scanner, dev).is_err(), "empty nonce");
    // Five tries at one target: the oldest nonce no longer counts.
    let mut five = nonces.clone();
    for _ in 0..4 {
        five.push(account::new_ack_nonce().unwrap());
    }
    assert!(!account::judge_ack(PairingKind::Device, &five, scanner, dev, proof), "fifth-oldest nonce");
    for _ in 0..300 {
        let g = garbage_text(60);
        assert!(!account::judge_ack(PairingKind::Device, std::slice::from_ref(&g), scanner, dev, proof));
        assert!(!account::judge_ack(PairingKind::Device, &nonces, scanner, dev, &g));
    }
}

#[test]
fn attack_sender_key() {
    let v = &vectors()["senderKey"];
    let key = s(&v["key"]);
    let good = SenderSealed { iv: s(&v["sealed"]["iv"]).into(), ct: s(&v["sealed"]["ct"]).into() };
    assert!(account::open_with_sender_key(key, &good).is_ok(), "setup");
    let iv = b64_decode(&good.iv).unwrap();
    let ct = b64_decode(&good.ct).unwrap();
    for i in 0..iv.len() {
        let mut b = iv.clone();
        b[i] ^= 0x01;
        assert!(account::open_with_sender_key(key, &SenderSealed { iv: crypto::b64(&b), ..good.clone() }).is_err(), "iv byte {i}");
    }
    for i in 0..ct.len() {
        let mut b = ct.clone();
        b[i] ^= 0x01;
        assert!(account::open_with_sender_key(key, &SenderSealed { ct: crypto::b64(&b), ..good.clone() }).is_err(), "ct byte {i}");
    }
    assert!(account::open_with_sender_key(&account::generate_sender_key().unwrap(), &good).is_err(), "another key");
    assert!(account::open_with_sender_key(&crypto::b64(&[7u8; 16]), &good).is_err(), "a 16-byte key");
    assert!(account::open_with_sender_key(key, &SenderSealed { ct: crypto::b64(&ct[..ct.len() - 1]), ..good.clone() }).is_err(), "cut short");
    assert!(account::open_with_sender_key(key, &SenderSealed { ct: String::new(), ..good.clone() }).is_err(), "empty");
    assert!(account::open_with_sender_key(key, &SenderSealed { iv: String::new(), ..good.clone() }).is_err(), "no iv");
    for _ in 0..500 {
        let g = SenderSealed { iv: garbage_text(30), ct: crypto::b64(&garbage(120)) };
        assert!(account::open_with_sender_key(key, &g).is_err());
    }
}
