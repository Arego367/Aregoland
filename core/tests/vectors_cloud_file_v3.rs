//! `WCv3`, web path against core path (cloud-file-v3.json, 3835d card 10
//! 10.37; writer `scripts/native-shared/vectors/cloud-file-v3.ts`). The web
//! sealed each file with WebCrypto on the core's head, nonces and layout; the
//! core seals the same plaintext with the same file key, IVs and prefix
//! through its software AES and must get the same bytes, open them on the
//! uploading device and on another own device, whole and as a stream, and
//! refuse exactly the changes the web path refused.

use std::io::Cursor;

use aregoland_core::crypto::{self, hex, hex_decode};
use aregoland_core::formats::cloud;
use aregoland_core::formats::cloud_v3::{self, Head, Parsed, Sealer};
use serde_json::Value;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-file-v3.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn pattern(n: usize, salt: usize) -> Vec<u8> {
    (0..n).map(|i| ((i * 31 + salt) % 251) as u8).collect()
}

fn short(b: &[u8]) -> String {
    if b.len() <= 2048 { hex(b) } else { format!("sha256:{}", hex(&crypto::sha256(&[b]))) }
}

fn key32(h: &str) -> [u8; 32] {
    hex_decode(h).unwrap().try_into().unwrap()
}

/// The core's seal of a file with everything the web drew.
fn reseal(master: &[u8; 32], secret: &str, file_key: &str, head_hex: &str, plain: &[u8]) -> Vec<u8> {
    let Parsed::Head(h, _) = Head::parse(&hex_decode(head_hex).unwrap()).unwrap() else { panic!("head") };
    let sealer = Sealer::with(master, secret, &key32(file_key), &h.iv1, &h.iv3, &h.prefix, h.chunk).unwrap();
    assert_eq!(hex(sealer.head()), head_hex, "the core writes the web's head");
    cloud_v3::seal_all(sealer, plain).unwrap()
}

/// The changes of `cloud-file-v3.ts` (`mutate`), on a file of three chunks.
fn mutate(name: &str, blob: &[u8], head_len: usize, chunk: usize, other: &[u8]) -> Vec<u8> {
    let sealed = chunk + 16;
    let c = |i: usize| &blob[head_len + i * sealed..head_len + (i + 1) * sealed];
    let flip = |at: usize| {
        let mut out = blob.to_vec();
        out[at] ^= 1;
        out
    };
    let head = &blob[..head_len];
    match name {
        "intact" => blob.to_vec(),
        "cutAtBorder" => blob[..head_len + 2 * sealed].to_vec(),
        "cutInside" => blob[..blob.len() - 1].to_vec(),
        "byteAdded" => [blob, &[0u8][..]].concat(),
        "chunksSwapped" => [head, c(1), c(0), &blob[head_len + 2 * sealed..]].concat(),
        "chunkOfOtherFile" => [head, c(0), &other[head_len + sealed..head_len + 2 * sealed], &blob[head_len + 2 * sealed..]].concat(),
        "chunkBitFlipped" => flip(head_len + sealed + 100),
        "headBitFlipped" => flip(head_len - 5),
        "chunkSizeChanged" => flip(head_len - 2),
        "emptyChunkAdded" => [blob, &[0u8; 16][..]].concat(),
        other => panic!("no mutation {other}"),
    }
}

#[test]
fn the_core_seals_opens_and_refuses_like_the_web_path() {
    let v = vectors();
    let a = &v["account"];
    let secret = a["accountSecret"].as_str().unwrap();
    let master = key32(a["masterKey"].as_str().unwrap());
    let other_master = key32(a["otherMasterKey"].as_str().unwrap());
    let chunk = v["chunk"].as_u64().unwrap() as usize;
    let mut big = Vec::new();
    let mut head_len = 0;
    for f in v["files"].as_array().unwrap() {
        let size = f["size"].as_u64().unwrap() as usize;
        let plain = pattern(size, f["salt"].as_u64().unwrap() as usize);
        let blob = reseal(&master, secret, f["fileKey"].as_str().unwrap(), f["head"].as_str().unwrap(), &plain);
        assert_eq!(short(&blob), f["blob"].as_str().unwrap(), "file of {size} bytes: the same bytes");
        assert_eq!(blob.len() as u64, f["total"].as_u64().unwrap());
        assert_eq!(cloud_v3::plain_size(blob.len() as u64), size as u64, "the size shown");
        // The uploading device (device wrap) and another own device (account wrap).
        assert_eq!(&cloud::open_file(&[&master], secret, None, &blob).unwrap()[..], &plain[..]);
        assert_eq!(&cloud::open_file(&[&other_master], secret, None, &blob).unwrap()[..], &plain[..]);
        let mut out = Vec::new();
        assert_eq!(cloud_v3::open_stream(&[&master], secret, None, &mut Cursor::new(&blob), &mut out).unwrap(), size as u64);
        assert_eq!(out, plain, "file of {size} bytes as a stream");
        if size == 2 * chunk + 5 {
            head_len = f["head"].as_str().unwrap().len() / 2;
            big = blob;
        }
    }
    let o = &v["other"];
    let other = reseal(&master, secret, o["fileKey"].as_str().unwrap(), o["head"].as_str().unwrap(), &pattern(o["size"].as_u64().unwrap() as usize, 99));
    assert_eq!(short(&other), o["blob"].as_str().unwrap());
    for (name, web) in v["refusals"].as_object().unwrap() {
        let changed = mutate(name, &big, head_len, chunk, &other);
        let whole = cloud::open_file(&[&master], secret, None, &changed);
        let streamed = cloud_v3::open_stream(&[&master], secret, None, &mut Cursor::new(&changed), &mut Vec::new());
        let web_opens = web == "opens";
        assert_eq!(whole.is_ok(), web_opens, "{name}: the core {} what the web {}", if whole.is_ok() { "opened" } else { "refused" }, web);
        assert_eq!(streamed.is_ok(), web_opens, "{name} as a stream");
    }
    for k in v["kinds"].as_array().unwrap() {
        assert_eq!(cloud_v3::kind(k["first"].as_str().unwrap().as_bytes()), k["kind"].as_str().unwrap(), "kind {k}");
    }
}
