//! Nest content sealed at rest, web path against core path
//! (cloud-nest-rest.json, 4307 card 10, CEO 3835w). The web seals objects
//! with WebCrypto on the core's piece nonce and AAD; the core's software AES
//! must seal the same contents to the same bytes, find the same addresses and
//! ids, open the web's meta, write the Nest's held proof, map ranges the same,
//! and refuse what the web refused.

use aregoland_core::crypto;
use aregoland_core::formats::nest_rest as rest;
use serde_json::Value;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-nest-rest.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// `pattern(length, salt)` of the vector writer.
fn pattern(len: usize, salt: usize) -> Vec<u8> {
    (0..len).map(|i| ((i * 31 + salt) % 251) as u8).collect()
}

fn short(b: &[u8]) -> String {
    if b.len() <= 64 { crypto::hex(b) } else { format!("sha256:{}", crypto::hex(&crypto::sha256(&[b]))) }
}

#[test]
fn the_core_seals_like_the_web_path() {
    let v = vectors();
    let keys = rest::rest_keys(v["restSecret"].as_str().unwrap()).unwrap();
    assert_eq!(crypto::hex(keys.rest.as_ref()), v["keys"]["rest"].as_str().unwrap());
    assert_eq!(crypto::hex(keys.meta.as_ref()), v["keys"]["meta"].as_str().unwrap());
    assert_eq!(crypto::hex(keys.addr.as_ref()), v["keys"]["addr"].as_str().unwrap());
    for o in v["objects"].as_array().unwrap() {
        let size = o["size"].as_u64().unwrap();
        let plain = pattern(size as usize, o["salt"].as_u64().unwrap() as usize);
        let h = crypto::hex(&crypto::sha256(&[&plain]));
        assert_eq!(h, o["plainHash"].as_str().unwrap());
        assert_eq!(rest::address(&keys.addr, &h).unwrap(), o["addr"].as_str().unwrap(), "address of {size}");
        let sealed = rest::seal_object(&keys.rest, &h, &plain).unwrap();
        assert_eq!(sealed.len() as u64, o["sealedLen"].as_u64().unwrap());
        assert_eq!(rest::sealed_len(size), sealed.len() as u64);
        assert_eq!(short(&sealed), o["sealed"].as_str().unwrap(), "object of {size} bytes");
        assert_eq!(rest::sealed_hash(&sealed), o["ctHash"].as_str().unwrap());
        assert_eq!(&rest::open_object(&keys.rest, &h, &sealed).unwrap()[..], &plain[..]);
    }
}

#[test]
fn the_core_refuses_what_the_web_refused() {
    let v = vectors();
    let keys = rest::rest_keys(v["restSecret"].as_str().unwrap()).unwrap();
    let r = &v["refusals"];
    let plain = pattern(r["size"].as_u64().unwrap() as usize, r["salt"].as_u64().unwrap() as usize);
    let h = r["plainHash"].as_str().unwrap();
    let sealed = rest::seal_object(&keys.rest, h, &plain).unwrap();
    let cut = (rest::REST_PIECE + rest::REST_TAG) as usize;
    let flip = |at: usize| { let mut c = sealed.clone(); c[at] ^= 1; c };
    let mut swapped = sealed[cut..].to_vec();
    swapped.extend_from_slice(&sealed[..cut]);
    let cases: Vec<(&str, Vec<u8>, String)> = vec![
        ("intact", sealed.clone(), h.to_string()),
        ("cutAfterFirst", sealed[..cut].to_vec(), h.to_string()),
        ("byteFlipped", flip(100), h.to_string()),
        ("tagFlipped", flip(sealed.len() - 1), h.to_string()),
        ("swapped", swapped, h.to_string()),
        ("wrongHash", sealed.clone(), crypto::hex(&crypto::sha256(&[&pattern(plain.len(), 10)]))),
    ];
    for (name, bytes, hash) in cases {
        let want = r["opens"][name].as_bool().unwrap();
        assert_eq!(rest::open_object(&keys.rest, &hash, &bytes).is_ok(), want, "case {name}");
    }
}

#[test]
fn ids_meta_held_and_ranges_agree() {
    let v = vectors();
    let keys = rest::rest_keys(v["restSecret"].as_str().unwrap()).unwrap();
    for i in v["ids"].as_array().unwrap() {
        let (f, p) = (i["folder"].as_str().unwrap(), i["path"].as_str().unwrap());
        assert_eq!(rest::folder_id(&keys.addr, f), i["folderId"].as_str().unwrap());
        assert_eq!(rest::entry_id(&keys.addr, f, p), i["entryId"].as_str().unwrap());
    }
    let opened: Value = serde_json::from_str(&rest::open_meta(&keys.meta, v["meta"]["sealed"].as_str().unwrap()).unwrap()).unwrap();
    assert_eq!(opened, v["meta"]["json"]);
    let other = rest::rest_keys(v["otherRestSecret"].as_str().unwrap()).unwrap();
    assert!(rest::open_meta(&other.meta, v["meta"]["sealed"].as_str().unwrap()).is_err());
    let hd = &v["held"];
    let s = |k: &str| hd[k].as_str().unwrap();
    assert_eq!(rest::held_proof(s("token"), s("addr"), s("ctHash"), s("nonce")), s("proof"));
    assert!(rest::held_proof_matches(s("token"), s("addr"), s("ctHash"), s("nonce"), s("proof")));
    for g in v["ranges"].as_array().unwrap() {
        let got = rest::pieces_for_range(g["plainLen"].as_u64().unwrap(), g["offset"].as_u64().unwrap(), g["len"].as_u64().unwrap());
        let want = g["pieces"].as_array().map(|a| (a[0].as_u64().unwrap(), a[1].as_u64().unwrap()));
        assert_eq!(got, want);
    }
}

#[test]
fn the_rest_secret_survives_a_rotation() {
    // 4307p: the web wrote R wrapped under the old and the new account secret.
    let v = vectors();
    let w = &v["wrap"];
    let s = |a: &Value, k: &str| a[k].as_str().unwrap().to_string();
    let r = v["restSecret"].as_str().unwrap();
    assert_eq!(rest::wrap_kid(&s(w, "accountSecret")).unwrap(), s(&w["old"], "kid"));
    assert_eq!(rest::unwrap_rest_secret(&s(w, "accountSecret"), &s(&w["old"], "kid"), &s(&w["old"], "wrapped")).unwrap(), r);
    assert_eq!(rest::unwrap_rest_secret(&s(w, "newAccountSecret"), &s(&w["new"], "kid"), &s(&w["new"], "wrapped")).unwrap(), r);
    assert!(rest::unwrap_rest_secret(&s(w, "newAccountSecret"), &s(&w["old"], "kid"), &s(&w["old"], "wrapped")).is_err());
    // The core's own wrap opens on the web's side the same way (any nonce).
    let (kid, wrapped) = rest::wrap_rest_secret(&s(w, "newAccountSecret"), r).unwrap();
    assert_eq!(kid, s(&w["new"], "kid"));
    assert_eq!(rest::unwrap_rest_secret(&s(w, "newAccountSecret"), &kid, &wrapped).unwrap(), r);
}

#[test]
fn the_sync_store_seals_like_the_web() {
    // 4307j: the tags and a sealed sync entry the web wrote.
    let v = vectors();
    let keys = rest::rest_keys(v["restSecret"].as_str().unwrap()).unwrap();
    let s = &v["sync"];
    let e = &s["entry"];
    let (pot, id) = (e["pot"].as_str().unwrap(), e["id"].as_str().unwrap());
    let pot_tag = rest::sync_pot_tag(&keys.tag, pot);
    let id_tag = rest::sync_id_tag(&keys.tag, pot, id);
    assert_eq!(pot_tag, s["potTag"].as_str().unwrap());
    assert_eq!(id_tag, s["idTag"].as_str().unwrap());
    assert_eq!(rest::sync_id_tag(&keys.tag, "delivery_order", "order-1"), s["carrierIdTag"].as_str().unwrap());
    let opened: Value = serde_json::from_str(&rest::open_sync(&keys.sync, &pot_tag, &id_tag, s["sealed"].as_str().unwrap()).unwrap()).unwrap();
    assert_eq!(&opened, e);
    assert!(rest::open_sync(&keys.sync, &pot_tag, &rest::sync_id_tag(&keys.tag, pot, "ev-2"), s["sealed"].as_str().unwrap()).is_err());
    // The core's own seal opens the same way.
    let mine = rest::seal_sync(&keys.sync, &pot_tag, &id_tag, &e.to_string()).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&rest::open_sync(&keys.sync, &pot_tag, &id_tag, &mine).unwrap()).unwrap(), *e);
}
