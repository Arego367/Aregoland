//! The P2P line's frames and the media keys against the web app's own answers
//! (`p2p-frames.json`, N2 step "P2P and calls"): every packing, reading and
//! frame case the web adapter now hands to the core, the ECDH layer's `ek`
//! rule and text reading, LiveKit's frame key and the mesh worker's frames.

use aregoland_core::crypto::{self, hex, hex_decode, P256Secret};
use aregoland_core::formats::media_frame::{self, MeshOpened};
use aregoland_core::formats::p2p::{self, SessionKey};
use aregoland_core::wire;
use serde_json::Value;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/p2p-frames.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn s(v: &Value) -> &str {
    v.as_str().unwrap_or_else(|| panic!("not a string: {v}"))
}

fn units(h: &str) -> Vec<u16> {
    hex_decode(h).unwrap().chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect()
}

fn units_hex(u: &[u16]) -> String {
    hex(&u.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<u8>>())
}

/// The web's answer: `Ok(value)` or `Err(message)` for `{threw}`.
fn answer(v: &Value) -> Result<&Value, String> {
    match v.get("threw") {
        Some(Value::String(m)) => Err(m.clone()),
        Some(_) => Err(String::new()),
        None => Ok(v),
    }
}

fn unpacked_json(p: &wire::Plain) -> Value {
    let app = p.app_type.as_deref().map(|t| units_hex(&t.encode_utf16().collect::<Vec<u16>>()));
    serde_json::json!({ "textUtf16le": units_hex(&p.text), "appType": app })
}

#[test]
fn packs_as_the_web_packed() {
    let v = vectors();
    for c in v["compact"]["pack"].as_array().unwrap() {
        let label = s(&c["label"]);
        let text = units(s(&c["textUtf16le"]));
        let app = c["appTypeUtf16le"].as_str().map(units).unwrap_or_default();
        match (answer(&c["packed"]), wire::pack_plaintext_js(&text, &app)) {
            (Ok(want), Ok(got)) => assert_eq!(hex(&got), s(want), "{label}: packed"),
            (Err(want), Err(got)) => assert_eq!(got, want, "{label}: refusal"),
            (want, got) => panic!("{label}: web {want:?}, core {got:?}"),
        }
        let checked = wire::pack_plaintext_checked(&text, &app).map(|p| hex(&p));
        assert_eq!(checked.as_deref(), c["checked"].as_str(), "{label}: the proof on the whole");
        if let Some(back) = c["back"].as_object() {
            let packed = hex_decode(s(&c["packed"])).unwrap();
            assert_eq!(unpacked_json(&wire::unpack_plaintext(&packed).unwrap()), Value::Object(back.clone()), "{label}: unpacked");
        }
    }
}

#[test]
fn reads_as_the_web_read() {
    let v = vectors();
    for c in v["compact"]["unpack"].as_array().unwrap() {
        let label = s(&c["label"]);
        let got = wire::unpack_plaintext(&hex_decode(s(&c["packed"])).unwrap());
        match (answer(&c["got"]), got) {
            (Ok(want), Ok(p)) => assert_eq!(&unpacked_json(&p), want, "{label}"),
            (Err(want), Err(e)) => assert_eq!(e, want, "{label}: refusal"),
            (want, got) => panic!("{label}: web {want:?}, core {got:?}"),
        }
    }
}

fn js_number(t: &str) -> f64 {
    if t == "NaN" { f64::NAN } else { t.parse().unwrap() }
}

#[test]
fn frames_and_olm_types_as_the_web() {
    let v = vectors();
    let c = &v["compact"];
    for e in c["encode"].as_array().unwrap() {
        let t = s(&e["type"]);
        match (answer(&e["got"]), wire::encode_frame_js(js_number(t), &[0xaa, 0xbb])) {
            (Ok(want), Ok(got)) => assert_eq!(hex(&got), s(want), "type {t}"),
            (Err(want), Err(got)) => assert_eq!(got, want, "type {t}"),
            (want, got) => panic!("type {t}: web {want:?}, core {got:?}"),
        }
    }
    for d in c["decode"].as_array().unwrap() {
        let label = s(&d["label"]);
        let frame = hex_decode(s(&d["frame"])).unwrap();
        match (answer(&d["got"]), wire::decode_frame(&frame)) {
            (Ok(want), Ok((t, body))) => {
                assert_eq!(want["type"].as_u64(), Some(t as u64), "{label}");
                assert_eq!(hex(body), s(&want["body"]), "{label}");
            }
            (Err(want), Err(got)) => assert_eq!(got, want, "{label}"),
            (want, got) => panic!("{label}: web {want:?}, core {got:?}"),
        }
    }
    for o in c["olmFrameType"].as_array().unwrap() {
        let t = s(&o["olmType"]);
        match (answer(&o["got"]), wire::olm_frame_type_js(js_number(t))) {
            (Ok(want), Ok(got)) => assert_eq!(want.as_u64(), Some(got as u64), "olm type {t}"),
            (Err(want), Err(got)) => assert_eq!(got, want, "olm type {t}"),
            (want, got) => panic!("olm type {t}: web {want:?}, core {got:?}"),
        }
    }
    for o in c["olmTypeOfFrame"].as_array().unwrap() {
        let t = s(&o["frameType"]);
        assert_eq!(wire::olm_type_of_frame_js(js_number(t)).map(u64::from), o["got"].as_u64(), "frame type {t}");
    }
}

fn line(v: &Value) -> (SessionKey, SessionKey) {
    let e = &v["ecdh"];
    let own = P256Secret::from_jwk_d(s(&e["ownPrivateJwk"]["d"])).unwrap();
    let peer = P256Secret::from_jwk_d(s(&e["peerPrivateJwk"]["d"])).unwrap();
    (SessionKey::derive(&own, &peer.public()), SessionKey::derive(&peer, &own.public()))
}

#[test]
fn ecdh_layer_as_the_web() {
    let v = vectors();
    let e = &v["ecdh"];
    let (own, peer) = line(&v);
    assert_eq!(hex(own.raw()), s(&e["sessionKeyHex"]));
    assert_eq!(hex(peer.raw()), s(&e["sessionKeyHex"]));
    for c in e["ek"].as_array().unwrap() {
        let taken = p2p::parse_ek_text(s(&c["jwk"])).is_ok();
        assert_eq!(if taken { "taken" } else { "refused" }, s(&c["got"]), "ek {}", s(&c["label"]));
    }
    assert_eq!(p2p::decrypt_text(&peer, s(&e["encrypted"]["hello"])).unwrap(), "hallo \u{1F600}");
    for c in e["decrypt"].as_array().unwrap() {
        let label = s(&c["label"]);
        let got = p2p::decrypt_text(&peer, s(&c["encoded"]));
        match (c["got"].as_str(), got) {
            (Some(want), Ok(text)) => assert_eq!(units_hex(&text.encode_utf16().collect::<Vec<u16>>()), want, "{label}"),
            (None, Err(_)) => {}
            (want, got) => panic!("{label}: web {want:?}, core {got:?}"),
        }
    }
}

#[test]
fn livekit_frame_key_as_livekit_derives_it() {
    let v = vectors();
    for c in v["livekit"].as_array().unwrap() {
        assert_eq!(s(&c["options"]["ratchetSalt"]).as_bytes(), media_frame::LIVEKIT_SALT);
        assert_eq!(c["options"]["keySize"].as_u64(), Some(256));
        let key = media_frame::livekit_frame_key(&hex_decode(s(&c["rawHex"])).unwrap()).unwrap();
        let ct = crypto::aes_gcm_encrypt(&key, &hex_decode(s(&c["ivHex"])).unwrap(), b"", &hex_decode(s(&c["plainHex"])).unwrap()).unwrap();
        assert_eq!(hex(&ct), s(&c["ctHex"]), "{}", s(&c["label"]));
    }
}

#[test]
fn mesh_frames_as_the_worker_seals_and_reads_them() {
    let v = vectors();
    let mut key: Option<Vec<u8>> = None;
    let mut counter: u32 = 0;
    let mut sealed_some = false;
    for step in v["mesh"].as_array().unwrap() {
        let label = s(&step["label"]);
        if let Some(k) = step["setKey"].as_str() {
            key = Some(hex_decode(k).unwrap());
            counter = 0;
            continue;
        }
        let inputs: Vec<Vec<u8>> = step["in"].as_array().unwrap().iter().map(|h| hex_decode(s(h)).unwrap()).collect();
        let outs: Vec<&str> = step["out"].as_array().unwrap().iter().map(s).collect();
        match s(&step["operation"]) {
            "encrypt" => {
                let Some(k) = &key else {
                    assert!(outs.is_empty(), "{label}: without a key nothing leaves");
                    continue;
                };
                assert_eq!(outs.len(), inputs.len(), "{label}");
                for (data, out) in inputs.iter().zip(&outs) {
                    let frame = hex_decode(out).unwrap();
                    assert_eq!(frame[..4], counter.to_be_bytes(), "{label}: the counter");
                    let random: [u8; 8] = frame[4..12].try_into().unwrap();
                    assert_eq!(&hex(&media_frame::mesh_seal(k, counter, &random, data).unwrap()), out, "{label}");
                    counter += 1;
                    sealed_some = true;
                }
            }
            _ => {
                let mut got = Vec::new();
                for f in &inputs {
                    match media_frame::mesh_open(key.as_deref(), f) {
                        MeshOpened::AsIs => got.push(hex(f)),
                        MeshOpened::Opened(d) => got.push(hex(&d)),
                        MeshOpened::Dropped => {}
                    }
                }
                assert_eq!(got, outs, "{label}");
            }
        }
    }
    assert!(sealed_some);
}
