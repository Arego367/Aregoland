//! Attacks on Nest content sealed at rest (4307, card 10). The attacker is
//! whoever hosts the Nest: it holds what a Nest holds — the byte-transport
//! key and the account token (`formats::nest::derive_material`), the sealed
//! objects, their addresses, sizes and `ctHash`, the sealed metas and ids,
//! and (4307p) the rest secret R wrapped under the account secret — and must
//! learn no file, name or path, nor confirm a file it knows.

use aregoland_core::crypto;
use aregoland_core::formats::{nest, nest_rest as rest};

const SECRET: &str = "attack-4307-account-secret";
/// 4307p: the Nest's rest secret R — the keys come from it, not from SECRET.
const REST: &str = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0";

fn photo() -> Vec<u8> {
    (0..(rest::REST_PIECE as usize + 900)).map(|i| (i % 253) as u8).collect()
}

#[test]
fn the_nests_own_keys_open_no_content_or_meta() {
    let keys = rest::rest_keys(REST).unwrap();
    let nest_mat = nest::derive_material("eudi", SECRET).unwrap();
    let plain = photo();
    let h = crypto::hex(&crypto::sha256(&[&plain]));
    let sealed = rest::seal_object(&keys.rest, &h, &plain).unwrap();
    let meta = rest::seal_meta(&keys.meta, r#"{"name":"Kind am Strand.jpg"}"#).unwrap();
    // Every key the Nest holds or can derive from what it holds.
    let token_bits = crypto::hmac_sha256(nest_mat.auth_token.as_bytes(), &[b"x"]);
    let envelope = nest::sealed_key(&nest_mat.auth_token);
    for k in [&*nest_mat.key, &*envelope, &token_bits] {
        assert!(rest::open_object(k, &h, &sealed).is_err());
        assert!(rest::open_meta(k, &meta).is_err());
        // Nor as a stand-in object key under the plain hash.
        let ok = rest::object_key(k, &h).unwrap();
        assert!(rest::open_piece(&ok, 0, false, &sealed[..(rest::REST_PIECE + 16) as usize]).is_err());
    }
}

#[test]
fn the_host_cannot_confirm_a_known_file() {
    // The host knows the plain photo (it is public) and sees the address.
    let keys = rest::rest_keys(REST).unwrap();
    let plain = photo();
    let h = crypto::hex(&crypto::sha256(&[&plain]));
    let addr = rest::address(&keys.addr, &h).unwrap();
    assert_ne!(addr, h);
    // Without the secret, its own guesses of the address miss.
    let nest_hex = |b: &[u8]| crypto::hex(b);
    for guess in ["".to_string(), "eudi".into(), "attack".into(), nest_hex(&nest::derive_material("eudi", SECRET).unwrap().key[..])] {
        if let Ok(k) = rest::rest_keys(&guess) {
            assert_ne!(rest::address(&k.addr, &h).unwrap(), addr);
        }
    }
    let nest_mat = nest::derive_material("eudi", SECRET).unwrap();
    assert_ne!(rest::address(&nest_mat.key, &h).unwrap(), addr);
    // And sealing the known photo with any key it holds gives other bytes.
    let sealed = rest::seal_object(&keys.rest, &h, &plain).unwrap();
    assert_ne!(rest::seal_object(&nest_mat.key, &h, &plain).unwrap(), sealed);
}

#[test]
fn a_held_proof_cannot_be_moved_to_other_bytes() {
    let tok = "tok";
    let (a, c1, c2) = ("1".repeat(64), "2".repeat(64), "3".repeat(64));
    let p = rest::held_proof(tok, &a, &c1, "n1");
    assert!(!rest::held_proof_matches(tok, &a, &c2, "n1", &p));
    assert!(!rest::held_proof_matches(tok, &a, &c1, "n2", &p));
    assert!(!rest::held_proof_matches(tok, &a, &c1, "n1", &p.to_uppercase()));
}

#[test]
fn the_nest_cannot_open_the_wrapped_rest_secret() {
    // 4307p: the host holds the wrap and everything it derives from what it
    // holds; none of that is the account secret, so R stays shut.
    let (kid, wrapped) = rest::wrap_rest_secret(SECRET, REST).unwrap();
    let m = nest::derive_material("eudi", SECRET).unwrap();
    for stand_in in [m.auth_token.to_string(), crypto::hex(&m.key[..]), crypto::hex(&nest::sealed_key(&m.auth_token)[..]), kid.clone()] {
        assert!(rest::unwrap_rest_secret(&stand_in, &kid, &wrapped).is_err());
    }
    assert_eq!(rest::unwrap_rest_secret(SECRET, &kid, &wrapped).unwrap(), REST);
}
