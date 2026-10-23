//! The house (space) cloud's folder-key formats (card 6.74 / 10.7; TS
//! `src/app/lib/space-cloud-folder-key.ts` and the folder-key half of
//! `src/app/lib/space-cloud-crypto.ts`). Vectors: `space.json`, the other way
//! `space-core.json`.
//!
//! A folder key is a random AES-256 key with a random label. The founder wraps
//! it for every member device that may read the folder; rotating it („Recht
//! entziehen") is a new key with a new label, wrapped only for those who stay.
//!
//! ```text
//! key id        = "fk-" + base64url(12 random bytes)          (16 + 3 chars)
//! wrap payload  = u8(len(utf8(keyId))) | utf8(keyId) | key (32)
//! wrapped       = base64(PWv1(payload))       — cross_owner.rs, per member device
//!
//! SFv1          = "SFv1" | iv (12) | AES-256-GCM(key, aad?) ct ‖ tag (16)
//!                 aad: optional extra bytes the caller binds (1215a), not in the blob
//! enc:fn1:      = "enc:fn1:" + keyId + ":" + base64(iv (12) | AES-256-GCM(key, utf8(name)))
//!
//! binding aad   = utf8(JSON.stringify(["aregoland/space-cloud/aad/v2",
//!                                      kind, spaceId, folderId, recordId]))
//!                 kind ∈ "file" | "file-name" | "folder-name"   (2957 D2)
//! SFv2          = "SFv2" | iv (12) | AES-256-GCM(key, binding aad) ct ‖ tag
//! enc:fn2:      = "enc:fn2:" + keyId + ":" + base64(iv (12) | AES-256-GCM(key, binding aad, utf8(name)))
//! ```
//!
//! The key id inside the payload is why the wrap carries it at all: the server
//! stores the wrapped blob opaquely next to a `key_id` label, and cannot pair
//! that label with other key material. The binding AAD (a JSON array, so no id
//! can move a field boundary) makes a body or name copied onto another record,
//! folder or house refuse to open there.
//!
//! The house's MLS forms — `SCv1`/`SCv2` bodies and `enc:sn1:`/`enc:sn2:`
//! names, keyed from the MLS exporter — are not here: they belong to the house
//! group module.

use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError, P256Public, P256Secret, Result};
use crate::formats::cross_owner;

pub const FILE_MAGIC_V1: &[u8; 4] = b"SFv1";
pub const FILE_MAGIC_V2: &[u8; 4] = b"SFv2";
pub const NAME_PREFIX_FN1: &str = "enc:fn1:";
pub const NAME_PREFIX_FN2: &str = "enc:fn2:";
/// The folder id under which a small house keeps its one name key (418m).
pub const SPACE_NAME_FOLDER_ID: &str = "__space-names__";

const KEY_LEN: usize = 32;
const KEY_ID_RANDOM: usize = 12;
const IV: usize = 12;
const TAG: usize = 16;
pub const FILE_HEADER_LEN: usize = 4 + IV;
const AAD_LABEL: &str = "aregoland/space-cloud/aad/v2";

/// One generation of a folder's key.
#[derive(Clone)]
pub struct FolderKey {
    pub key_id: String,
    pub key: Zeroizing<[u8; KEY_LEN]>,
}

impl std::fmt::Debug for FolderKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "FolderKey({}, …)", self.key_id)
    }
}

impl FolderKey {
    /// A fresh generation: 32 random key bytes, a label from 12 random bytes.
    pub fn generate() -> Result<FolderKey> {
        let key = Zeroizing::new(crypto::random::<KEY_LEN>()?);
        let id = crypto::random::<KEY_ID_RANDOM>()?;
        Ok(FolderKey { key_id: format!("fk-{}", crypto::b64url(&id)), key })
    }

    /// A key the caller already holds (from its cache), checked for length.
    pub fn from_parts(key_id: &str, key: &[u8]) -> Result<FolderKey> {
        let key: [u8; KEY_LEN] = key.try_into().map_err(|_| CryptoError::Input("folder key must be 32 bytes"))?;
        Ok(FolderKey { key_id: key_id.to_string(), key: Zeroizing::new(key) })
    }
}

// ── the wrap per member ─────────────────────────────────────────────────────

fn pack(fk: &FolderKey) -> Result<Zeroizing<Vec<u8>>> {
    let id = fk.key_id.as_bytes();
    if id.len() > 255 {
        return Err(CryptoError::Input("folder key id longer than 255 bytes"));
    }
    let mut out = Zeroizing::new(Vec::with_capacity(1 + id.len() + KEY_LEN));
    out.push(id.len() as u8);
    out.extend_from_slice(id);
    out.extend_from_slice(&fk.key[..]);
    Ok(out)
}

fn unpack(bytes: &[u8]) -> Result<FolderKey> {
    let Some((&len, rest)) = bytes.split_first() else { return Err(CryptoError::Input("folder key payload empty")) };
    if rest.len() != len as usize + KEY_LEN {
        return Err(CryptoError::Input("folder key payload malformed"));
    }
    let (id, key) = rest.split_at(len as usize);
    let id = std::str::from_utf8(id).map_err(|_| CryptoError::Input("folder key id is not UTF-8"))?;
    FolderKey::from_parts(id, key)
}

/// Wraps the folder key for one member device (`wrapFolderKeyForRecipient`):
/// base64 of a `PWv1` blob, as the server stores it in `wrapped_blob`.
pub fn wrap(fk: &FolderKey, recipient_device_id: &str, recipient: &P256Public) -> Result<String> {
    wrap_with(fk, recipient_device_id, recipient, &P256Secret::generate()?, &crypto::random::<IV>()?)
}

/// [`wrap`] with the ephemeral key and IV given — for vectors only.
pub fn wrap_with(fk: &FolderKey, recipient_device_id: &str, recipient: &P256Public, ephemeral: &P256Secret, iv: &[u8; IV]) -> Result<String> {
    let payload = pack(fk)?;
    Ok(crypto::b64(&cross_owner::seal_with(recipient_device_id, recipient, &payload, ephemeral, iv)?))
}

/// Opens a wrapped folder key with this device's key (`unwrapFolderKey`).
pub fn unwrap(wrapped_b64: &str, my_key: &P256Secret, my_device_id: &str) -> Result<FolderKey> {
    let blob = crypto::b64_decode(wrapped_b64)?;
    unpack(&cross_owner::open(my_key, my_device_id, &blob)?)
}

// ── bodies ──────────────────────────────────────────────────────────────────

fn seal_raw(fk: &FolderKey, iv: &[u8; IV], aad: &[u8], plaintext: &[u8]) -> Result<Vec<u8>> {
    let ct = crypto::aes_gcm_encrypt(&fk.key[..], iv, aad, plaintext)?;
    let mut out = Vec::with_capacity(IV + ct.len());
    out.extend_from_slice(iv);
    out.extend_from_slice(&ct);
    Ok(out)
}

fn open_raw(fk: &FolderKey, iv_ct: &[u8], aad: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if iv_ct.len() < IV + TAG {
        return Err(CryptoError::Input("too short"));
    }
    crypto::aes_gcm_decrypt(&fk.key[..], &iv_ct[..IV], aad, &iv_ct[IV..])
}

fn with_magic(magic: &[u8; 4], body: Vec<u8>) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + body.len());
    out.extend_from_slice(magic);
    out.extend_from_slice(&body);
    out
}

/// `SFv1` (`encryptFileWithFolderKey`). An empty `aad` is the form without
/// AAD — AES-GCM gives the same bytes for none and empty.
pub fn seal_file_v1(fk: &FolderKey, plaintext: &[u8], aad: &[u8]) -> Result<Vec<u8>> {
    seal_file_v1_with(fk, plaintext, aad, &crypto::random::<IV>()?)
}

/// [`seal_file_v1`] with the IV given — for vectors only.
pub fn seal_file_v1_with(fk: &FolderKey, plaintext: &[u8], aad: &[u8], iv: &[u8; IV]) -> Result<Vec<u8>> {
    Ok(with_magic(FILE_MAGIC_V1, seal_raw(fk, iv, aad, plaintext)?))
}

/// Opens `SFv1` (`decryptFolderKeyBytes`); `aad` as it was sealed with.
pub fn open_file_v1(fk: &FolderKey, blob: &[u8], aad: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if blob.len() < FILE_HEADER_LEN + TAG || !blob.starts_with(FILE_MAGIC_V1) {
        return Err(CryptoError::Input("SFv1 blob"));
    }
    open_raw(fk, &blob[4..], aad)
}

/// What a house ciphertext is, bound into its AAD (2957 D2).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    File,
    FileName,
    FolderName,
}

impl Kind {
    fn label(self) -> &'static str {
        match self {
            Kind::File => "file",
            Kind::FileName => "file-name",
            Kind::FolderName => "folder-name",
        }
    }
}

/// Where a house ciphertext belongs (`SpaceCloudBinding`): the folder the
/// record lives in (`""` for a folder name) and the record's id (file id, or
/// the folder's own id for a folder name).
#[derive(Debug, Clone, Copy)]
pub struct Binding<'a> {
    pub kind: Kind,
    pub folder_id: &'a str,
    pub record_id: &'a str,
}

/// A JSON string literal exactly as JavaScript's `JSON.stringify` writes it
/// (ECMA-262 QuoteJSONString): only `"`, `\` and the C0 controls are escaped,
/// everything else stays as it is.
fn js_json_string(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

/// The binding AAD (`bindingAad`). Refuses an empty space or record id, as
/// the web does — such a binding would bind to nothing.
pub fn binding_aad(space_id: &str, bind: &Binding) -> Result<Vec<u8>> {
    if space_id.is_empty() || bind.record_id.is_empty() {
        return Err(CryptoError::Input("space cloud binding incomplete"));
    }
    let mut s = String::from("[");
    for (i, part) in [AAD_LABEL, bind.kind.label(), space_id, bind.folder_id, bind.record_id].iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        js_json_string(part, &mut s);
    }
    s.push(']');
    Ok(s.into_bytes())
}

/// `SFv2`, the bound body every folder-key upload writes
/// (`encryptFileWithFolderKeyBound`).
pub fn seal_file_v2(fk: &FolderKey, space_id: &str, bind: &Binding, plaintext: &[u8]) -> Result<Vec<u8>> {
    seal_file_v2_with(fk, space_id, bind, plaintext, &crypto::random::<IV>()?)
}

/// [`seal_file_v2`] with the IV given — for vectors only.
pub fn seal_file_v2_with(fk: &FolderKey, space_id: &str, bind: &Binding, plaintext: &[u8], iv: &[u8; IV]) -> Result<Vec<u8>> {
    let aad = binding_aad(space_id, bind)?;
    Ok(with_magic(FILE_MAGIC_V2, seal_raw(fk, iv, &aad, plaintext)?))
}

/// Opens a folder-key body at its place (`decryptFolderKeyBody`): `SFv2` only
/// with its binding; an `SFv1` body (written before 2957) opens without AAD,
/// as on the web — those bodies carry no binding to check.
pub fn open_file_body(fk: &FolderKey, space_id: &str, bind: &Binding, blob: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if blob.starts_with(FILE_MAGIC_V2) {
        if blob.len() < FILE_HEADER_LEN + TAG {
            return Err(CryptoError::Input("SFv2 blob"));
        }
        return open_raw(fk, &blob[4..], &binding_aad(space_id, bind)?);
    }
    open_file_v1(fk, blob, b"")
}

/// The plain content's hash a house file record carries (3642af,
/// `spaceContentHash`): SHA-256, lowercase hex.
pub fn content_hash(plain: &[u8]) -> String {
    crypto::hex(&crypto::sha256(&[plain]))
}

/// The reading rule of a house file body (3642af, `decryptSpaceFileBlob`):
/// [`open_file_body`], then — when the signed record names a content hash —
/// the plain content must hash to it, whatever form the body has. That binds an
/// old `SFv1` body (no AAD) to its record and refuses an older version served
/// as the current one. `None` = a record from before 3642af, where the first
/// device with write rights records the hash on reading.
pub fn open_file_checked(fk: &FolderKey, space_id: &str, bind: &Binding, blob: &[u8], content_hash_hex: Option<&str>) -> Result<Zeroizing<Vec<u8>>> {
    let plain = open_file_body(fk, space_id, bind, blob)?;
    match content_hash_hex {
        Some(want) if content_hash(&plain) != want => Err(CryptoError::Open),
        _ => Ok(plain),
    }
}

/// Plaintext size of an `SFv1`/`SFv2` body of `encrypted` bytes.
pub fn plaintext_size(encrypted: usize) -> usize {
    encrypted.saturating_sub(FILE_HEADER_LEN + TAG)
}

// ── names ───────────────────────────────────────────────────────────────────

fn name_with(prefix: &str, fk: &FolderKey, sealed: &[u8]) -> Result<String> {
    // The key id ends at the first ':' — one inside it would cut it short.
    if fk.key_id.contains(':') {
        return Err(CryptoError::Input("folder key id has a colon"));
    }
    Ok(format!("{prefix}{}:{}", fk.key_id, crypto::b64(sealed)))
}

/// The key id a stored `enc:fn1:` / `enc:fn2:` name was sealed under — the
/// reader loads that key from its cache (`folderKeyIdFromName`). `None` for
/// any other value or an empty id.
pub fn name_key_id(stored: &str) -> Option<&str> {
    let rest = stored.strip_prefix(NAME_PREFIX_FN1).or_else(|| stored.strip_prefix(NAME_PREFIX_FN2))?;
    let sep = rest.find(':')?;
    (sep > 0).then(|| &rest[..sep])
}

fn name_body(prefix: &str, stored: &str) -> Result<Vec<u8>> {
    let rest = stored.strip_prefix(prefix).ok_or(CryptoError::Input("not this name form"))?;
    match rest.find(':') {
        Some(sep) if sep > 0 => crypto::b64_decode(&rest[sep + 1..]),
        _ => Err(CryptoError::Input("name without key id")),
    }
}

fn utf8(plain: Zeroizing<Vec<u8>>) -> Result<String> {
    String::from_utf8(plain.to_vec()).map_err(|_| CryptoError::Input("name is not UTF-8"))
}

/// `enc:fn1:` (`encryptNameWithFolderKey`).
pub fn seal_name_fn1(fk: &FolderKey, name: &str) -> Result<String> {
    seal_name_fn1_with(fk, name, &crypto::random::<IV>()?)
}

/// [`seal_name_fn1`] with the IV given — for vectors only.
pub fn seal_name_fn1_with(fk: &FolderKey, name: &str, iv: &[u8; IV]) -> Result<String> {
    name_with(NAME_PREFIX_FN1, fk, &seal_raw(fk, iv, b"", name.as_bytes())?)
}

/// Opens an `enc:fn1:` name (`decryptNameWithFolderKey`).
pub fn open_name_fn1(fk: &FolderKey, stored: &str) -> Result<String> {
    utf8(open_raw(fk, &name_body(NAME_PREFIX_FN1, stored)?, b"")?)
}

/// `enc:fn2:`, the bound name a small house writes with its name key
/// (`encryptSpaceCloudName` without an MLS group, 2957 D2).
pub fn seal_name_fn2(fk: &FolderKey, space_id: &str, bind: &Binding, name: &str) -> Result<String> {
    seal_name_fn2_with(fk, space_id, bind, name, &crypto::random::<IV>()?)
}

/// [`seal_name_fn2`] with the IV given — for vectors only.
pub fn seal_name_fn2_with(fk: &FolderKey, space_id: &str, bind: &Binding, name: &str, iv: &[u8; IV]) -> Result<String> {
    let aad = binding_aad(space_id, bind)?;
    name_with(NAME_PREFIX_FN2, fk, &seal_raw(fk, iv, &aad, name.as_bytes())?)
}

/// Opens an `enc:fn2:` name at its place (`decryptSpaceCloudName`).
pub fn open_name_fn2(fk: &FolderKey, space_id: &str, bind: &Binding, stored: &str) -> Result<String> {
    let aad = binding_aad(space_id, bind)?;
    utf8(open_raw(fk, &name_body(NAME_PREFIX_FN2, stored)?, &aad)?)
}
