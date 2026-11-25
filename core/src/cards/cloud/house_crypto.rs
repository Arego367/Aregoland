//! The house cloud's crypto rules (N2, 3835dp, card 10 10.58) — part
//! `houseCrypto`, from the web app's `space-cloud-crypto.ts`. Vectors:
//! `house-crypto.json`.
//!
//! The bodies and names of the house cloud are sealed with AES-GCM —
//! WebCrypto's on the web (CEO 3835w), over a key from the house's MLS
//! exporter (card 6's, `deriveAesKey` stays on the web) or a folder key. The
//! core holds the decisions around the bytes: the binding every new
//! ciphertext carries as its additional data, which form a body has (SCv1 /
//! SCv2 under MLS, SFv1 / SFv2 under a folder key) and how it opens, the path
//! a file opens on from its record's markers, a body without markers that
//! still carries a cipher magic, the plaintext size, the stored name forms
//! (`enc:sn1:` / `enc:sn2:<epoch>:`, `enc:fn1:` / `enc:fn2:<keyId>:`) read and
//! written, and a folder's chain of ancestors in the house index.

use super::house_index::HouseIndex;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};

const AAD_LABEL: &str = "aregoland/space-cloud/aad/v2";
const MAGIC: [u8; 4] = *b"SCv1";
const MAGIC_V2: [u8; 4] = *b"SCv2";
const FOLDER_MAGIC: [u8; 4] = *b"SFv1";
const FOLDER_MAGIC_V2: [u8; 4] = *b"SFv2";
/// magic(4) + IV(12), and the GCM tag(16): nothing shorter is a sealed body.
const SEALED_MIN: f64 = 4.0 + 12.0 + 16.0;
const SN1: &str = "enc:sn1:";
const SN2: &str = "enc:sn2:";
const FN1: &str = "enc:fn1:";
const FN2: &str = "enc:fn2:";

fn units(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

fn starts(v: Option<&Jv>, prefix: &str) -> bool {
    matches!(v, Some(Jv::Str(s)) if s.starts_with(&units(prefix)))
}

/// The AAD's text: `[label, kind, house, folder, record]` as JSON; none when
/// the house or the record is missing.
pub fn aad(space: Option<&Jv>, kind: Option<&Jv>, folder: Option<&Jv>, record: Option<&Jv>) -> Option<String> {
    if !space.is_some_and(Jv::truthy) || !record.is_some_and(Jv::truthy) {
        return None;
    }
    let v = |x: Option<&Jv>| x.cloned().unwrap_or(Jv::Null);
    Some(Jv::Arr(vec![Jv::s(AAD_LABEL), v(kind), v(space), v(folder), v(record)]).text())
}

/// `startsWithMagic` over the body's first bytes (a missing byte matches nothing).
fn magic(head: &[f64], m: [u8; 4]) -> bool {
    (0..4).all(|i| head.get(i).is_some_and(|b| *b == m[i] as f64))
}

/// How an MLS body opens: SCv2 bound, SCv1 unbound; too small or neither refused.
pub fn mls_body_form(head: &[f64], length: f64) -> Result<bool, &'static str> {
    if length < SEALED_MIN {
        return Err("space_cloud_crypto_blob_too_small");
    }
    if magic(head, MAGIC_V2) {
        return Ok(true);
    }
    if magic(head, MAGIC) {
        return Ok(false);
    }
    Err("space_cloud_crypto_bad_magic")
}

/// A folder-key body in the bound form SFv2.
pub fn folder_body_bound(head: &[f64], length: f64) -> bool {
    length >= SEALED_MIN && magic(head, FOLDER_MAGIC_V2)
}

/// A body without markers that carries a cipher magic is no legacy plaintext.
pub fn legacy_carries_cipher(head: &[f64], length: f64) -> bool {
    length >= SEALED_MIN && [MAGIC, MAGIC_V2, FOLDER_MAGIC, FOLDER_MAGIC_V2].iter().any(|m| magic(head, *m))
}

/// The path a file opens on: its folder key id wins, then its MLS epoch, else legacy plaintext.
pub fn open_path(folder_key: Option<&Jv>, epoch: Option<&Jv>) -> &'static str {
    if folder_key.is_some_and(Jv::truthy) {
        "folderKey"
    } else if epoch.is_some_and(|e| !matches!(e, Jv::Null)) {
        "mls"
    } else {
        "legacy"
    }
}

/// `plaintextSizeFromEncrypted`: the encrypted size less magic, IV and tag, never below 0.
pub fn plain_size(size: f64) -> f64 {
    if size.is_nan() {
        return f64::NAN;
    }
    (size - SEALED_MIN).max(0.0)
}

/// `isEncryptedSpaceCloudName`: an MLS-sealed name.
pub fn is_encrypted_name(stored: Option<&Jv>) -> bool {
    starts(stored, SN1) || starts(stored, SN2)
}

/// What a stored name is (`parseStoredName`).
pub fn parse_name(stored: Option<&Jv>) -> Jv {
    let mut o = Jv::obj();
    let error = |e: &str| {
        let mut o = Jv::obj();
        o.set("form", Jv::s("error"));
        o.set("error", Jv::s(e));
        Jv::Obj(o)
    };
    let colon = b':' as u16;
    if let (true, Some(Jv::Str(s))) = (starts(stored, FN2), stored) {
        let rest = &s[FN2.len()..];
        let Some(sep) = rest.iter().position(|&c| c == colon).filter(|&i| i > 0) else { return error("space_cloud_crypto_name_bad_key_id") };
        o.set("form", Jv::s("fn2"));
        o.set("keyId", Jv::Str(rest[..sep].to_vec()));
        o.set("payload", Jv::Str(rest[sep + 1..].to_vec()));
        return Jv::Obj(o);
    }
    if let (true, Some(Jv::Str(s))) = (starts(stored, FN1), stored) {
        let rest = &s[FN1.len()..];
        let Some(sep) = rest.iter().position(|&c| c == colon).filter(|&i| i > 0) else { return error("space_cloud_crypto_name_bad_key_id") };
        o.set("form", Jv::s("fn1"));
        o.set("keyId", Jv::Str(rest[..sep].to_vec()));
        return Jv::Obj(o);
    }
    let Some(Jv::Str(s)) = stored.filter(|_| is_encrypted_name(stored)) else {
        o.set("form", Jv::s("plain"));
        return Jv::Obj(o);
    };
    let bound = starts(stored, SN2);
    let rest = &s[SN1.len()..];
    let Some(sep) = rest.iter().position(|&c| c == colon) else { return error("space_cloud_crypto_name_malformed") };
    let epoch = &rest[..sep];
    // Digits only, 1 to 15 of them: `parseInt` once took "12abc" and "-3".
    if epoch.is_empty() || epoch.len() > 15 || !epoch.iter().all(|&c| (b'0' as u16..=b'9' as u16).contains(&c)) {
        return error("space_cloud_crypto_name_bad_epoch");
    }
    o.set("form", Jv::s(if bound { "sn2" } else { "sn1" }));
    o.set("epoch", Jv::Num(lossy(epoch).parse::<f64>().unwrap_or(f64::NAN)));
    o.set("payload", Jv::Str(rest[sep + 1..].to_vec()));
    Jv::Obj(o)
}

/// A bound stored name: `enc:fn2:<keyId>:` or `enc:sn2:<epoch>:` before the payload.
pub fn compose_name(fn2: bool, id: &[u16], payload: &[u16]) -> Vec<u16> {
    let mut out = units(if fn2 { FN2 } else { SN2 });
    out.extend_from_slice(id);
    out.push(b':' as u16);
    out.extend_from_slice(payload);
    out
}

/// A key id travels in a name only without a colon.
pub fn name_key_id_usable(id: &[u16]) -> bool {
    !id.contains(&(b':' as u16))
}

/// `spaceFolderChain`: the folder and its ancestors in the house index, nearest first (cycle-safe).
pub fn chain(ix: &HouseIndex, space: &str, folder: &Jv) -> Result<Vec<Jv>, CoreError> {
    // `new Map` of id → parent: a later record of an id wins.
    let mut parent_of: Vec<(Jv, Jv)> = Vec::new();
    for f in ix.read("folder", space)? {
        let id = f.get("id").cloned().unwrap_or(Jv::Null);
        let parent = match f.get("parentFolderId") {
            None | Some(Jv::Null) => Jv::Null,
            Some(p) => p.clone(),
        };
        match parent_of.iter_mut().find(|(k, _)| k.strict_eq(&id)) {
            Some(e) => e.1 = parent,
            None => parent_of.push((id, parent)),
        }
    }
    let get = |k: &Jv| parent_of.iter().find(|(x, _)| x.strict_eq(k)).map(|(_, p)| p.clone()).unwrap_or(Jv::Null);
    let mut out = vec![folder.clone()];
    let mut cur = get(folder);
    while cur.truthy() && !out.iter().any(|x| x.strict_eq(&cur)) {
        out.push(cur.clone());
        cur = get(&cur);
    }
    Ok(out)
}

// ── the view-model interface ────────────────────────────────────────────────

use super::Obj;
use serde_json::Value;

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn jv(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud houseCrypto: `{k}` is no JSON"))),
    }
}

fn n(m: &mut Obj, k: &str) -> Result<f64, CoreError> {
    match m.value(k) {
        Some(Jv::Num(x)) => Ok(x),
        _ => Err(bad(format!("cloud houseCrypto: `{k}` is no number"))),
    }
}

fn head(m: &mut Obj) -> Result<Vec<f64>, CoreError> {
    Ok(m.list("head").map_err(bad)?.iter().map(|b| if let Jv::Num(x) = b { *x } else { f64::NAN }).collect())
}

fn text_of(v: Option<Jv>) -> Vec<u16> {
    match v {
        Some(Jv::Str(s)) => s,
        _ => Vec::new(),
    }
}

fn txt(v: Jv) -> Value {
    Value::String(v.text())
}

pub(super) fn query(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    Ok(match q {
        "aad" => {
            let (space, kind, folder, record) = (jv(m, "spaceId")?, jv(m, "kind")?, jv(m, "folderId")?, jv(m, "recordId")?);
            aad(space.as_ref(), kind.as_ref(), folder.as_ref(), record.as_ref()).map(Value::String).unwrap_or(Value::Null)
        }
        "mlsBodyForm" => {
            let (h, len) = (head(m)?, n(m, "length")?);
            let mut o = Jv::obj();
            match mls_body_form(&h, len) {
                Ok(bound) => o.set("bound", Jv::Bool(bound)),
                Err(e) => o.set("error", Jv::s(e)),
            }
            txt(Jv::Obj(o))
        }
        "folderBodyBound" => {
            let (h, len) = (head(m)?, n(m, "length")?);
            Value::Bool(folder_body_bound(&h, len))
        }
        "legacyCarriesCipher" => {
            let (h, len) = (head(m)?, n(m, "length")?);
            Value::Bool(legacy_carries_cipher(&h, len))
        }
        "openPath" => {
            let (fk, epoch) = (jv(m, "folderKeyId")?, jv(m, "mlsEpoch")?);
            Value::String(open_path(fk.as_ref(), epoch.as_ref()).into())
        }
        "plainSize" => crate::jsv::jv::num_value(plain_size(n(m, "size")?)),
        "isEncryptedName" => Value::Bool(is_encrypted_name(jv(m, "stored")?.as_ref())),
        "parseName" => txt(parse_name(jv(m, "stored")?.as_ref())),
        "composeName" => {
            let fn2 = m.string("form").map_err(bad)? == "fn2";
            let (id, payload) = (text_of(jv(m, "id")?), text_of(jv(m, "payload")?));
            txt(Jv::Str(compose_name(fn2, &id, &payload)))
        }
        "nameKeyIdUsable" => Value::Bool(name_key_id_usable(&text_of(jv(m, "keyId")?))),
        "chain" => {
            let space = m.string("spaceId").map_err(bad)?;
            let folder = jv(m, "folderId")?.unwrap_or(Jv::Null);
            txt(Jv::Arr(chain(&HouseIndex::new(cx), &space, &folder)?))
        }
        // 5201f: the key and rights rules around the parts.
        other => match super::house_rights::query(cx, other, m)? {
            Some(v) => v,
            None => return Err(bad(format!("cloud houseCrypto question: unknown variant `{other}`"))),
        },
    })
}
