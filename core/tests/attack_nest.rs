//! ATTACK: the Nest byte transport (3642k). Someone on the line to the Nest
//! (an `http://` address in the home network) or a stranger's Nest changes,
//! cuts, swaps or forges what goes between an account device and its Nest.
//!
//! 1. A piece on the wire: every byte changed, every cut, an added byte, an
//!    empty body, another account's key, random garbage — nothing opens.
//! 2. A control message `{iv, ct}`: every byte of both halves, a short or
//!    long IV, bad base64, another key — nothing opens, nothing panics.
//! 3. The request signature: another token, method, path, time, a changed
//!    hex digit, capitals, a cut tag, any extra text — never `Valid`; an old
//!    signature is `Stale`, never `Valid`.
//! 4. The held proof: another token, hash or nonce, a changed or cut proof,
//!    capitals — never accepted.
//! 5. The material: the key and the token come from the account secret only
//!    (662) — the public `eudi_hash` does not move them.
//!
//! Runs as: cargo test --test attack_nest   (in core/)

use aregoland_core::crypto::{b64, b64_decode, hex_decode};
use aregoland_core::formats::nest::{self, Sealed, SignatureCheck};

fn vectors() -> serde_json::Value {
    let p = format!("{}/../native/shared/generated/vectors/nest.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn s(v: &serde_json::Value) -> String {
    v.as_str().unwrap().to_string()
}

fn material(v: &serde_json::Value) -> nest::NestMaterial {
    nest::derive_material(&s(&v["material"]["eudiHash"]), &s(&v["material"]["accountSecret"])).unwrap()
}

/// A small deterministic stream for the garbage loops (xorshift).
fn garbage(seed: &mut u64, n: usize) -> Vec<u8> {
    (0..n)
        .map(|_| {
            *seed ^= *seed << 13;
            *seed ^= *seed >> 7;
            *seed ^= *seed << 17;
            *seed as u8
        })
        .collect()
}

#[test]
fn attack_piece_on_the_wire() {
    let v = vectors();
    let mat = material(&v);
    let wire = hex_decode(&s(&v["piece"]["wireBody"])).unwrap();
    assert!(nest::open_piece(&mat.key, &wire).is_ok(), "the true piece opens");
    for i in 0..wire.len() {
        let mut b = wire.clone();
        b[i] ^= 0x80;
        assert!(nest::open_piece(&mat.key, &b).is_err(), "byte {i} changed still opens");
    }
    for n in 0..wire.len() {
        assert!(nest::open_piece(&mat.key, &wire[..n]).is_err(), "cut to {n} bytes opens");
    }
    let mut longer = wire.clone();
    longer.push(0);
    assert!(nest::open_piece(&mat.key, &longer).is_err(), "a byte added opens");
    let other = nest::derive_material(&s(&v["material"]["eudiHash"]), "another-account-secret").unwrap();
    assert!(nest::open_piece(&other.key, &wire).is_err(), "another account's key opens it");
    let empty = hex_decode(&s(&v["emptyPiece"]["wireBody"])).unwrap();
    assert!(nest::open_piece(&other.key, &empty).is_err(), "another key opens the empty piece");
    let mut seed = 0x9e37_79b9_7f4a_7c15;
    for round in 0..2000 {
        let n = round % 120;
        assert!(nest::open_piece(&mat.key, &garbage(&mut seed, n)).is_err(), "garbage of {n} bytes opens");
    }
}

#[test]
fn attack_control_message() {
    let v = vectors();
    let mat = material(&v);
    let c = &v["control"];
    let iv = b64_decode(&s(&c["iv"])).unwrap();
    let ct = b64_decode(&s(&c["ct"])).unwrap();
    let sealed = |iv: &[u8], ct: &[u8]| Sealed { iv: b64(iv), ct: b64(ct) };
    assert!(nest::open_control(&mat.key, &sealed(&iv, &ct)).is_ok(), "the true message opens");
    for i in 0..iv.len() {
        let mut b = iv.clone();
        b[i] ^= 1;
        assert!(nest::open_control(&mat.key, &sealed(&b, &ct)).is_err(), "iv byte {i} changed still opens");
    }
    for i in 0..ct.len() {
        let mut b = ct.clone();
        b[i] ^= 1;
        assert!(nest::open_control(&mat.key, &sealed(&iv, &b)).is_err(), "ct byte {i} changed still opens");
    }
    for n in 0..ct.len() {
        assert!(nest::open_control(&mat.key, &sealed(&iv, &ct[..n])).is_err(), "ct cut to {n} opens");
    }
    assert!(nest::open_control(&mat.key, &sealed(&iv[..11], &ct)).is_err(), "an 11-byte IV opens");
    assert!(nest::open_control(&mat.key, &sealed(&[&iv[..], &[0]].concat(), &ct)).is_err(), "a 13-byte IV opens");
    assert!(nest::open_control(&mat.key, &sealed(&[], &[])).is_err(), "empty opens");
    for bad in ["", "%%%%", "AAA", "Uyr5RluR03KOWFIM="] {
        assert!(nest::open_control(&mat.key, &Sealed { iv: bad.into(), ct: s(&c["ct"]) }).is_err(), "iv {bad:?} opens");
        assert!(nest::open_control(&mat.key, &Sealed { iv: s(&c["iv"]), ct: bad.into() }).is_err(), "ct {bad:?} opens");
    }
    let other = nest::derive_material(&s(&v["material"]["eudiHash"]), "another-account-secret").unwrap();
    assert!(nest::open_control(&other.key, &sealed(&iv, &ct)).is_err(), "another account's key opens it");
    let mut seed = 0x1234_5678_9abc_def1;
    for round in 0..1000 {
        let g = sealed(&garbage(&mut seed, 12), &garbage(&mut seed, round % 90));
        assert!(nest::open_control(&mat.key, &g).is_err(), "garbage opens");
    }
}

#[test]
fn attack_request_signature() {
    let v = vectors();
    let mat = material(&v);
    let sig = &v["signature"];
    let (method, header, now) = (s(&sig["method"]), s(&sig["header"]), sig["now"].as_u64().unwrap());
    let path = "/bytes/photos/abc?part=2";
    let token = mat.auth_token.as_str();
    let check = |token: &str, header: &str, method: &str, path: &str, now: u64| nest::check_request(token, header, method, path, now);
    assert_eq!(check(token, &header, &method, path, now), SignatureCheck::Valid, "the true signature counts");

    assert_eq!(check("another-token", &header, &method, path, now), SignatureCheck::Invalid, "another token");
    assert_eq!(check(token, &header, "GET", path, now), SignatureCheck::Invalid, "another method");
    assert_eq!(check(token, &header, "put", path, now), SignatureCheck::Invalid, "the method in small letters");
    assert_eq!(check(token, &header, &method, "/bytes/photos/abc?part=3", now), SignatureCheck::Invalid, "another query");
    assert_eq!(check(token, &header, &method, "/bytes/photos/abc", now), SignatureCheck::Invalid, "the query dropped");
    assert_eq!(check(token, &header, &method, "/bytes/photos/xyz?part=2", now), SignatureCheck::Invalid, "another path");
    let other_t = header.replacen(&format!("t={now}"), &format!("t={}", now + 1), 1);
    assert_eq!(check(token, &other_t, &method, path, now), SignatureCheck::Invalid, "another time under the same tag");

    let tag_at = header.find(",s=").unwrap() + 3;
    for i in tag_at..header.len() {
        let mut b = header.clone().into_bytes();
        b[i] = if b[i] == b'0' { b'1' } else { b'0' };
        let changed = String::from_utf8(b).unwrap();
        assert_eq!(check(token, &changed, &method, path, now), SignatureCheck::Invalid, "tag digit {i} changed counts");
    }
    assert_eq!(check(token, &header.to_uppercase().replace("NEST-SIG T=", "Nest-Sig t=").replace(",S=", ",s="), &method, path, now), SignatureCheck::Invalid, "capital hex");
    assert_eq!(check(token, &header[..header.len() - 2], &method, path, now), SignatureCheck::Invalid, "a cut tag");
    for bad in [format!("{header} "), format!(" {header}"), format!("{header},x=1"), header.replace("Nest-Sig", "Bearer"), header.replace(",s=", ", s="), String::new(), "Nest-Sig t=,s=".into(), format!("Nest-Sig t=12345678901234567,{}", &header[header.find("s=").unwrap()..])] {
        assert_eq!(check(token, &bad, &method, path, now), SignatureCheck::Invalid, "header {bad:?} counts");
    }
    // A true signature from long ago (or far ahead) is replay, never Valid.
    assert_eq!(check(token, &header, &method, path, now + 3_600_000), SignatureCheck::Stale);
    assert_eq!(check(token, &header, &method, path, now - 3_600_000), SignatureCheck::Stale);
    assert_eq!(check(token, &header, &method, path, 0), SignatureCheck::Stale);
    assert_eq!(check(token, &header, &method, path, u64::MAX), SignatureCheck::Stale);

    let mut seed = 0xdead_beef_cafe_f00d;
    for _ in 0..2000 {
        let g = String::from_utf8_lossy(&garbage(&mut seed, 90)).into_owned();
        assert_ne!(check(token, &g, &method, path, now), SignatureCheck::Valid);
        let g = format!("Nest-Sig t={now},s={}", aregoland_core::crypto::hex(&garbage(&mut seed, 32)));
        assert_eq!(check(token, &g, &method, path, now), SignatureCheck::Invalid, "a random tag counts");
    }
}

#[test]
fn attack_held_proof() {
    let v = vectors();
    let mat = material(&v);
    let h = &v["held"];
    let (hash, nonce, proof) = (s(&h["hash"]), s(&h["nonceHex"]), s(&h["proof"]));
    let token = mat.auth_token.as_str();
    assert!(nest::held_proof_matches(token, &hash, &nonce, &proof), "the true proof counts");
    assert!(!nest::held_proof_matches("another-token", &hash, &nonce, &proof), "another token");
    assert!(!nest::held_proof_matches(token, &"ab".repeat(32), &nonce, &proof), "another hash");
    assert!(!nest::held_proof_matches(token, &hash, &"00".repeat(16), &proof), "another nonce (replay of an old answer)");
    for i in 0..proof.len() {
        let mut b = proof.clone().into_bytes();
        b[i] = if b[i] == b'0' { b'1' } else { b'0' };
        assert!(!nest::held_proof_matches(token, &hash, &nonce, &String::from_utf8(b).unwrap()), "proof digit {i} changed counts");
    }
    for n in [0, 1, 32, 40, 62, 63] {
        assert!(!nest::held_proof_matches(token, &hash, &nonce, &proof[..n]), "proof cut to {n} counts");
    }
    assert!(!nest::held_proof_matches(token, &hash, &nonce, &proof.to_uppercase()), "capital hex counts");
    assert!(!nest::held_proof_matches(token, &hash, &nonce, &format!("{proof}0")), "a longer proof counts");
    assert!(!nest::held_proof_matches(token, &hash, &nonce, "true"), "a word counts");
    let mut seed = 0x0bad_5eed_1234_5678;
    for _ in 0..2000 {
        let g = aregoland_core::crypto::hex(&garbage(&mut seed, 32));
        assert!(!nest::held_proof_matches(token, &hash, &nonce, &g), "a random proof counts");
    }
}

#[test]
fn attack_material_separation() {
    let v = vectors();
    let (eudi, secret) = (s(&v["material"]["eudiHash"]), s(&v["material"]["accountSecret"]));
    let mat = nest::derive_material(&eudi, &secret).unwrap();
    // The server knows the eudi_hash: from it alone nothing secret follows.
    let from_public = nest::derive_material(&eudi, &eudi).unwrap();
    assert_ne!(from_public.key[..], mat.key[..], "the key follows from the eudi_hash");
    assert_ne!(from_public.auth_token.as_str(), mat.auth_token.as_str(), "the token follows from the eudi_hash");
    let other_eudi = nest::derive_material(&"ef".repeat(32), &secret).unwrap();
    assert_eq!(other_eudi.key[..], mat.key[..], "the key depends on the eudi_hash");
    assert_eq!(other_eudi.auth_token.as_str(), mat.auth_token.as_str(), "the token depends on the eudi_hash");
    assert_ne!(other_eudi.channel_id, mat.channel_id, "the channel id ignores the eudi_hash");
    let other_secret = nest::derive_material(&eudi, "another-account-secret").unwrap();
    assert_eq!(other_secret.channel_id, mat.channel_id, "the channel id depends on the secret");
    assert_ne!(other_secret.key[..], mat.key[..]);
    assert_ne!(mat.auth_token.as_bytes(), aregoland_core::crypto::b64url(&mat.key[..]).as_bytes(), "the token is the key");
}
