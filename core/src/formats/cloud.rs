//! The personal cloud's formats (card 10, „Cloud"; TS
//! `src/app/lib/cloud-crypto.ts` and `src/app/lib/cloud-backup-chunks.ts`;
//! vectors `cloud.json`, the other way `cloud-core.json`).
//!
//! # Keys
//!
//! Three keys come from the account secret — every own device has it (it
//! travels only over the end-to-end device pairing), so every own device
//! derives the same ones; the salts keep them apart:
//!
//! ```text
//! backup key      = HKDF-SHA-256(utf8(accountSecret), salt "aregoland-cloud-backup-key",     info "v1", 32)
//! file wrap key   = HKDF-SHA-256(utf8(accountSecret), salt "aregoland-cloud-file-wrap",      info "v1", 32)
//! master wrap key = HKDF-SHA-256(utf8(accountSecret), salt "aregoland-cloud-masterkey-wrap", info "v1", 32)
//! legacy key      = HKDF-SHA-256(utf8(eudiHash),      salt "aregoland-cloud-backup-key",     info "v1", 32)
//! ```
//!
//! The legacy key (662) is READ ONLY: the server knows the eudi hash, so the
//! app never seals with it again; it opens `enc:bk1:` names and backup
//! packages the provider stored before 2026-08-01 ([`is_legacy_eudi_window`]).
//!
//! The device master key is 32 random bytes per device. The browser keeps it
//! as a non-extractable CryptoKey; here it is raw bytes, and its locked copy
//! (`ck/master-<deviceId>`, the shell's app-private file store) is
//! [`lock_master_copy`] / [`unlock_master_copy`]:
//!
//! ```text
//! iv (12) | AES-256-GCM(master wrap key, iv, raw master key (32)) ‖ tag      = 60 bytes
//! ```
//!
//! # Backup package `BKv1` (486a)
//!
//! ```text
//! "BKv1" | iv (12) | AES-256-GCM(backup key, iv, plaintext) ‖ tag
//! ```
//!
//! # File `WCv2` (2949; `WCv1` is still read)
//!
//! ```text
//! "WCv2" | iv1 (12) | u16be lenD | wrapD | iv3 (12) | u16be lenA | wrapA | iv2 (12) | content ‖ tag
//! wrapD   = AES-GCM(master key,    iv1, fileKey (32))   — opens on the uploading device
//! wrapA   = AES-GCM(file wrap key, iv3, fileKey (32))   — opens on every own device
//! content = AES-GCM(fileKey, iv2, AAD = every byte before it, plaintext)
//!
//! "WCv1" | iv1 (12) | u16be len | wrapD | iv2 (12) | AES-GCM(fileKey, iv2, plaintext) ‖ tag
//! ```
//!
//! `WCv2` is ONE AES-GCM over the whole file, as WebCrypto seals it: a file
//! goes in and out whole. Since 3835d the app writes the chunked `WCv3`
//! (`cloud_v3.rs`), which streams; `WCv2` and `WCv1` stay readable. Large
//! backup items do not use either — they go in parts (below), and those
//! stream.
//!
//! # Names `enc:wn1:` (366e), addresses `enc:wu1:` (366o), old `enc:bk1:`
//!
//! ```text
//! "enc:wn1:" + base64(iv (12) | AES-256-GCM(master key, iv, utf8(name)) ‖ tag)
//! ```
//!
//! `enc:wu1:` is the same under the master key; `enc:bk1:` the same under the
//! legacy key (read only, no writer since 585y). A value without a prefix is
//! old plain text and is returned as it is.
//!
//! # Large backup items in parts (`.bcv1` / `.bpv1`, cloud-backup-chunks.ts)
//!
//! An item is cut into parts of [`chunk_size_for`] bytes; each part is its own
//! `BKv1` object whose plaintext starts with a header sealed with it:
//!
//! ```text
//! part plaintext = "ABP1" | objectId (16) | u32be index | u32be total | payload
//! objectId       = SHA-256(utf8(manifestKey))[0..16]
//! part object    = "Aregoland-Teile/<manifestKey without its root folder and ".bcv1">/<index, 9 digits>.bpv1"
//! manifest       = BKv1(JSON {"v":1,"itemId","updatedAt","deviceId","size","chunkSize","parts"}) at manifestKey
//! ```
//!
//! The manifest is written LAST: only then does the item count as in the
//! cloud. A part cannot be swapped, dropped or brought in from another item:
//! its header is under the seal and bound to the manifest's path, and the
//! manifest is held against the item id, device and time in that path.
//! [`ChunkSealer`] and [`ChunkOpener`] take one part at a time, so a file of
//! any size passes through with one part in memory (Native-Umbau parity 9).

use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError, Result};

pub const BACKUP_MAGIC: &[u8; 4] = b"BKv1";
pub const FILE_MAGIC_V1: &[u8; 4] = b"WCv1";
pub const FILE_MAGIC_V2: &[u8; 4] = b"WCv2";
pub const NAME_PREFIX: &str = "enc:wn1:";
pub const URL_PREFIX: &str = "enc:wu1:";
pub const BACKUP_NAME_PREFIX: &str = "enc:bk1:";

const IV: usize = 12;
const TAG: usize = 16;
const KEY: usize = 32;
const LEN: usize = 2;
/// The smallest blob `decryptDownload` reads: a `WCv1` head with an empty wrap.
const FILE_MIN: usize = 4 + IV + LEN + IV + TAG;

const INFO: &[u8] = b"v1";
const SALT_BACKUP: &[u8] = b"aregoland-cloud-backup-key";
const SALT_FILE_WRAP: &[u8] = b"aregoland-cloud-file-wrap";
const SALT_MASTER_WRAP: &[u8] = b"aregoland-cloud-masterkey-wrap";

// ── keys ────────────────────────────────────────────────────────────────────

fn derive(ikm: &str, salt: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    crypto::hkdf_sha256(ikm.as_bytes(), salt, INFO, KEY)
}

/// The account-wide key of `BKv1` packages (486a).
pub fn backup_key(account_secret: &str) -> Result<Zeroizing<Vec<u8>>> {
    derive(account_secret, SALT_BACKUP)
}

/// The read-only key of the 662 transition: packages and `enc:bk1:` names
/// from before the account secret.
pub fn legacy_eudi_backup_key(eudi_hash: &str) -> Result<Zeroizing<Vec<u8>>> {
    derive(eudi_hash, SALT_BACKUP)
}

/// The key of a `WCv2` file's account wrap (2949 H7).
pub fn file_wrap_key(account_secret: &str) -> Result<Zeroizing<Vec<u8>>> {
    derive(account_secret, SALT_FILE_WRAP)
}

/// The key that locks the master key's copy.
pub fn master_wrap_key(account_secret: &str) -> Result<Zeroizing<Vec<u8>>> {
    derive(account_secret, SALT_MASTER_WRAP)
}

/// The file in the shell's app-private store that holds the locked copy.
pub fn master_copy_file(device_id: &str) -> String {
    format!("ck/master-{device_id}")
}

/// A fresh device master key.
pub fn new_master_key() -> Result<Zeroizing<[u8; KEY]>> {
    Ok(Zeroizing::new(crypto::random::<KEY>()?))
}

// ── the master key's locked copy ────────────────────────────────────────────

pub const MASTER_COPY_LEN: usize = IV + KEY + TAG;

/// Locks the raw master key under the account secret.
pub fn lock_master_copy(account_secret: &str, master: &[u8; KEY]) -> Result<Vec<u8>> {
    lock_master_copy_with(account_secret, master, &crypto::random::<IV>()?)
}

/// [`lock_master_copy`] with the IV given — for vectors only.
pub fn lock_master_copy_with(account_secret: &str, master: &[u8; KEY], iv: &[u8; IV]) -> Result<Vec<u8>> {
    let ct = crypto::aes_gcm_encrypt(&master_wrap_key(account_secret)?, iv, b"", master)?;
    Ok([&iv[..], &ct].concat())
}

/// What [`unlock_master_copy`] found.
pub struct UnlockedCopy {
    pub master: Zeroizing<[u8; KEY]>,
    /// Opened only with the previous secret (the grace period after a
    /// rotation): lock it again under the current one, as the app does.
    pub with_previous: bool,
}

/// Opens the locked copy with the current account secret, then — during the
/// grace period after a rotation — with the previous one. Only a 32-byte key
/// counts (`readMasterCopy`).
pub fn unlock_master_copy(current: &str, previous: Option<&str>, copy: &[u8]) -> Result<UnlockedCopy> {
    if copy.len() < MASTER_COPY_LEN {
        return Err(CryptoError::Input("master copy too short"));
    }
    let (iv, ct) = copy.split_at(IV);
    for (secret, with_previous) in [(Some(current), false), (previous, true)] {
        let Some(secret) = secret else { continue };
        if let Ok(raw) = crypto::aes_gcm_decrypt(&master_wrap_key(secret)?, iv, b"", ct) {
            if raw.len() == KEY {
                let mut master = Zeroizing::new([0u8; KEY]);
                master.copy_from_slice(&raw);
                return Ok(UnlockedCopy { master, with_previous });
            }
        }
    }
    Err(CryptoError::Open)
}

// ── BKv1 ────────────────────────────────────────────────────────────────────

const BACKUP_HEAD: usize = 4 + IV;

/// Seals a backup package under the [`backup_key`].
pub fn seal_backup(key: &[u8], plaintext: &[u8]) -> Result<Vec<u8>> {
    seal_backup_with(key, plaintext, &crypto::random::<IV>()?)
}

/// [`seal_backup`] with the IV given — for vectors only.
pub fn seal_backup_with(key: &[u8], plaintext: &[u8], iv: &[u8; IV]) -> Result<Vec<u8>> {
    let ct = crypto::aes_gcm_encrypt(key, iv, b"", plaintext)?;
    Ok([&BACKUP_MAGIC[..], iv, &ct].concat())
}

/// Opens a backup package with one key.
pub fn open_backup(key: &[u8], blob: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if blob.len() < BACKUP_HEAD + TAG {
        return Err(CryptoError::Input("BKv1 too short"));
    }
    if !blob.starts_with(BACKUP_MAGIC) {
        return Err(CryptoError::Input("BKv1 magic"));
    }
    crypto::aes_gcm_decrypt(key, &blob[4..BACKUP_HEAD], b"", &blob[BACKUP_HEAD..])
}

/// `decryptBackupBlob`: the account's backup key; the legacy eudi key only
/// when the caller passes it, which it may only for an object the PROVIDER
/// dated before the cutoff ([`is_legacy_eudi_window`]).
pub fn open_backup_package(account_secret: &str, legacy_eudi_hash: Option<&str>, blob: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    match open_backup(&backup_key(account_secret)?, blob) {
        Err(CryptoError::Open) => match legacy_eudi_hash {
            Some(eudi) => open_backup(&legacy_eudi_backup_key(eudi)?, blob),
            None => Err(CryptoError::Open),
        },
        other => other,
    }
}

/// 2026-08-01T00:00:00Z: one month after 662 was fixed (1629b).
pub const LEGACY_EUDI_CUTOFF_MS: i64 = 1_785_542_400_000;

/// May the legacy key be tried for an object with this provider timestamp
/// (the `LastModified` of the cloud listing — never a time a writer chose)?
/// Unknown or unreadable → no.
pub fn is_legacy_eudi_window(provider_last_modified: Option<&str>) -> bool {
    provider_last_modified.and_then(parse_iso_ms).is_some_and(|ms| ms < LEGACY_EUDI_CUTOFF_MS)
}

// ── WCv2 / WCv1 ─────────────────────────────────────────────────────────────

/// Seals a file for upload with a fresh file key and IVs.
pub fn seal_file(master: &[u8; KEY], account_secret: &str, plaintext: &[u8]) -> Result<Vec<u8>> {
    let file_key = Zeroizing::new(crypto::random::<KEY>()?);
    seal_file_with(master, account_secret, plaintext, &file_key, &crypto::random()?, &crypto::random()?, &crypto::random()?)
}

/// [`seal_file`] with the file key and IVs given — for vectors only.
pub fn seal_file_with(
    master: &[u8; KEY],
    account_secret: &str,
    plaintext: &[u8],
    file_key: &[u8; KEY],
    iv1: &[u8; IV],
    iv3: &[u8; IV],
    iv2: &[u8; IV],
) -> Result<Vec<u8>> {
    let wrap_d = crypto::aes_gcm_encrypt(master, iv1, b"", file_key)?;
    let wrap_a = crypto::aes_gcm_encrypt(&file_wrap_key(account_secret)?, iv3, b"", file_key)?;
    let mut head = Vec::with_capacity(4 + 3 * IV + 2 * LEN + wrap_d.len() + wrap_a.len());
    head.extend_from_slice(FILE_MAGIC_V2);
    head.extend_from_slice(iv1);
    head.extend_from_slice(&(wrap_d.len() as u16).to_be_bytes());
    head.extend_from_slice(&wrap_d);
    head.extend_from_slice(iv3);
    head.extend_from_slice(&(wrap_a.len() as u16).to_be_bytes());
    head.extend_from_slice(&wrap_a);
    head.extend_from_slice(iv2);
    let ct = crypto::aes_gcm_encrypt(file_key, iv2, &head, plaintext)?;
    head.extend_from_slice(&ct);
    Ok(head)
}

/// Reads `n` bytes at `*at` or refuses (`cloud_crypto_bad_header`).
fn take<'a>(buf: &'a [u8], at: &mut usize, n: usize) -> Result<&'a [u8]> {
    let end = at.checked_add(n).filter(|&e| e <= buf.len()).ok_or(CryptoError::Input("cloud file header"))?;
    let out = &buf[*at..end];
    *at = end;
    Ok(out)
}

fn take_wrap<'a>(buf: &'a [u8], at: &mut usize) -> Result<&'a [u8]> {
    let len = take(buf, at, LEN)?;
    take(buf, at, u16::from_be_bytes([len[0], len[1]]) as usize)
}

/// A file key from its wrap: only a 32-byte key counts. The app only ever
/// wraps AES-256 file keys; WebCrypto's `unwrapKey` would also take a 16-byte
/// key (as AES-128, the `length: 256` is ignored on import), the core does not.
fn unwrap(key: &[u8], iv: &[u8], wrapped: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let k = crypto::aes_gcm_decrypt(key, iv, b"", wrapped)?;
    if k.len() != KEY {
        return Err(CryptoError::Open);
    }
    Ok(k)
}

/// `decryptDownload`: the device wrap with each of this device's master keys
/// (current first, then the retired ones), then — `WCv2` only — the account
/// wrap with the current secret and the previous one in its grace period.
pub fn open_file(masters: &[&[u8; KEY]], current: &str, previous: Option<&str>, blob: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if blob.len() < FILE_MIN {
        return Err(CryptoError::Input("cloud file too short"));
    }
    match super::cloud_v3::kind(blob) {
        // 3835d: the chunked format.
        "v3" => return super::cloud_v3::open_file(masters, current, previous, blob),
        // A `WCv` of a newer app: not broken, only not readable here yet.
        "newer" => return Err(CryptoError::Input("cloud file newer format")),
        _ => {}
    }
    let mut at = 4;
    if blob.starts_with(FILE_MAGIC_V2) {
        let iv1 = take(blob, &mut at, IV)?;
        let wrap_d = take_wrap(blob, &mut at)?;
        let iv3 = take(blob, &mut at, IV)?;
        let wrap_a = take_wrap(blob, &mut at)?;
        let iv2 = take(blob, &mut at, IV)?;
        if at + TAG > blob.len() {
            return Err(CryptoError::Input("cloud file header"));
        }
        let (head, ct) = blob.split_at(at);
        let open = |key: &[u8], iv: &[u8], wrapped: &[u8]| crypto::aes_gcm_decrypt(&unwrap(key, iv, wrapped)?, iv2, head, ct);
        for m in masters {
            if let Ok(p) = open(&m[..], iv1, wrap_d) {
                return Ok(p);
            }
        }
        for secret in std::iter::once(current).chain(previous) {
            if let Ok(p) = open(&file_wrap_key(secret)?, iv3, wrap_a) {
                return Ok(p);
            }
        }
        return Err(CryptoError::Open);
    }
    if !blob.starts_with(FILE_MAGIC_V1) {
        return Err(CryptoError::Input("cloud file magic"));
    }
    let iv1 = take(blob, &mut at, IV)?;
    let wrap_d = take_wrap(blob, &mut at)?;
    let iv2 = take(blob, &mut at, IV)?;
    if at + TAG > blob.len() {
        return Err(CryptoError::Input("cloud file header"));
    }
    for m in masters {
        if let Ok(p) = unwrap(&m[..], iv1, wrap_d).and_then(|k| crypto::aes_gcm_decrypt(&k, iv2, b"", &blob[at..])) {
            return Ok(p);
        }
    }
    Err(CryptoError::Open)
}

/// The first day the app wrote `WCv2` (2949, 2026-10-05).
pub const WCV2_SINCE_MS: i64 = 1_791_158_400_000;

/// Plaintext size shown for a stored file of `encrypted` bytes. The size does
/// not tell the layout, the upload time does (`plaintextSizeFromEncrypted`);
/// an unknown time counts as `WCv1`. Display only.
pub fn plaintext_size(encrypted: u64, uploaded_at_ms: Option<i64>) -> u64 {
    let v1 = (4 + IV + LEN + (KEY + TAG) + IV + TAG) as u64;
    let v2 = if uploaded_at_ms.is_some_and(|t| t >= WCV2_SINCE_MS) { (IV + LEN + KEY + TAG) as u64 } else { 0 };
    encrypted.saturating_sub(v1 + v2)
}

// ── names ───────────────────────────────────────────────────────────────────

/// `prefix` + base64(iv | AES-GCM(key, iv, utf8(text))). The app writes only
/// [`NAME_PREFIX`] under the master key ([`seal_name`]).
pub fn seal_text_with(key: &[u8], prefix: &str, text: &str, iv: &[u8; IV]) -> Result<String> {
    let ct = crypto::aes_gcm_encrypt(key, iv, b"", text.as_bytes())?;
    Ok(format!("{prefix}{}", crypto::b64(&[&iv[..], &ct].concat())))
}

/// A file or folder name sealed under the device master key (`encryptCloudName`).
pub fn seal_name(master: &[u8; KEY], name: &str) -> Result<String> {
    seal_text_with(master, NAME_PREFIX, name, &crypto::random()?)
}

/// The text after `prefix`, tried with each key in order. Text that is not
/// UTF-8 comes back with U+FFFD, as `TextDecoder` gives it.
fn open_text(keys: &[&[u8]], prefix: &str, stored: &str) -> Result<String> {
    let raw = crypto::b64_decode(&stored[prefix.len()..])?;
    if raw.len() < IV + TAG {
        return Err(CryptoError::Input("sealed name too short"));
    }
    let (iv, ct) = raw.split_at(IV);
    for k in keys {
        if let Ok(p) = crypto::aes_gcm_decrypt(k, iv, b"", ct) {
            return Ok(String::from_utf8_lossy(&p).into_owned());
        }
    }
    Err(CryptoError::Open)
}

/// `decryptCloudName`: `enc:bk1:` with the legacy key, `enc:wn1:` with the
/// master keys (current first), anything else is old plain text.
pub fn open_name(masters: &[&[u8; KEY]], eudi_hash: Option<&str>, stored: &str) -> Result<String> {
    if stored.starts_with(BACKUP_NAME_PREFIX) {
        let eudi = eudi_hash.ok_or(CryptoError::Input("no eudi hash for enc:bk1:"))?;
        return open_text(&[&legacy_eudi_backup_key(eudi)?], BACKUP_NAME_PREFIX, stored);
    }
    if !stored.starts_with(NAME_PREFIX) {
        return Ok(stored.to_string());
    }
    open_text(&masters.iter().map(|m| &m[..]).collect::<Vec<_>>(), NAME_PREFIX, stored)
}

/// `decryptCloudUrl`: a bookmark's address, `enc:wu1:` under the master keys.
pub fn open_url(masters: &[&[u8; KEY]], stored: &str) -> Result<String> {
    if !stored.starts_with(URL_PREFIX) {
        return Ok(stored.to_string());
    }
    open_text(&masters.iter().map(|m| &m[..]).collect::<Vec<_>>(), URL_PREFIX, stored)
}

// ── large items in parts ────────────────────────────────────────────────────

/// A part or manifest that is not the one the path asks for (TS
/// `ChunkedBinaryError`), or one that does not open.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ChunkError {
    Crypto(CryptoError),
    /// The named check failed (the TS error code without its details).
    Refused(&'static str),
}

impl From<CryptoError> for ChunkError {
    fn from(e: CryptoError) -> ChunkError {
        ChunkError::Crypto(e)
    }
}

impl std::fmt::Display for ChunkError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ChunkError::Crypto(e) => write!(f, "chunk: {e}"),
            ChunkError::Refused(w) => write!(f, "{w}"),
        }
    }
}

impl std::error::Error for ChunkError {}

pub const BINARY_CHUNK_SIZE: u64 = 8 * 1024 * 1024;
const MAX_CHUNK_SIZE: u64 = 64 * 1024 * 1024;
const SOFT_MAX_PARTS: u64 = 200_000;
pub const PARTS_ROOT_FOLDER: &str = "Aregoland-Teile";
pub const MANIFEST_SUFFIX: &str = ".bcv1";
pub const PART_SUFFIX: &str = ".bpv1";
pub const PART_MAGIC: &[u8; 4] = b"ABP1";
pub const OBJECT_ID: usize = 16;
pub const PART_HEADER_LEN: usize = 4 + OBJECT_ID + 4 + 4;

/// 8 MiB; doubled (up to 64 MiB) only where a file would need more than
/// 200 000 parts — a phone never holds more than one part.
pub fn chunk_size_for(size: u64) -> u64 {
    let mut cs = BINARY_CHUNK_SIZE;
    while cs < MAX_CHUNK_SIZE && size.div_ceil(cs) > SOFT_MAX_PARTS {
        cs *= 2;
    }
    cs
}

/// Parts of an item: at least one, also for 0 bytes.
pub fn part_count(size: u64, chunk_size: u64) -> u64 {
    size.div_ceil(chunk_size.max(1)).max(1)
}

/// The first 16 bytes of SHA-256 of the manifest's path: derived, so a
/// resumed upload makes the same parts.
pub fn object_id(manifest_key: &str) -> [u8; OBJECT_ID] {
    let mut id = [0u8; OBJECT_ID];
    id.copy_from_slice(&crypto::sha256(&[manifest_key.as_bytes()])[..OBJECT_ID]);
    id
}

/// The object of part `index`: the manifest's path under the parts' own root
/// folder (so listing the items never wades through parts).
pub fn part_key(manifest_key: &str, index: u64) -> std::result::Result<String, ChunkError> {
    let refused = ChunkError::Refused("chunk_manifest_key_expected");
    let stem = manifest_key.strip_suffix(MANIFEST_SUFFIX).ok_or(refused.clone())?;
    let slash = manifest_key.find('/').filter(|&s| s > 0).ok_or(refused)?;
    // A key like "a/.bcv1"[..] leaves an empty rest, as the TS slice does.
    let rest = stem.get(slash + 1..).unwrap_or("");
    Ok(format!("{PARTS_ROOT_FOLDER}/{rest}/{index:09}{PART_SUFFIX}"))
}

/// A part's plaintext: header (sealed with it) and payload.
pub fn encode_part(object_id: &[u8; OBJECT_ID], index: u32, total: u32, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(PART_HEADER_LEN + payload.len());
    out.extend_from_slice(PART_MAGIC);
    out.extend_from_slice(object_id);
    out.extend_from_slice(&index.to_be_bytes());
    out.extend_from_slice(&total.to_be_bytes());
    out.extend_from_slice(payload);
    out
}

/// The payload of a part's plaintext, if it is exactly part `index` of
/// `total` of this object.
pub fn decode_part<'a>(object_id: &[u8; OBJECT_ID], index: u32, total: u32, plain: &'a [u8]) -> std::result::Result<&'a [u8], ChunkError> {
    if plain.len() < PART_HEADER_LEN {
        return Err(ChunkError::Refused("chunk_part_too_small"));
    }
    if &plain[..4] != PART_MAGIC {
        return Err(ChunkError::Refused("chunk_part_bad_magic"));
    }
    if &plain[4..4 + OBJECT_ID] != object_id {
        return Err(ChunkError::Refused("chunk_part_wrong_object"));
    }
    let n = |at: usize| u32::from_be_bytes(plain[at..at + 4].try_into().unwrap());
    if n(4 + OBJECT_ID) != index {
        return Err(ChunkError::Refused("chunk_part_wrong_index"));
    }
    if n(8 + OBJECT_ID) != total {
        return Err(ChunkError::Refused("chunk_part_wrong_total"));
    }
    Ok(&plain[PART_HEADER_LEN..])
}

/// What the item's path says about it (`parseBinaryObjectKey`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemMeta {
    pub item_id: String,
    /// ISO-8601 time of the last change.
    pub updated_at: String,
    pub device_id: String,
}

/// The manifest of an item in parts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChunkManifest {
    pub meta: ItemMeta,
    pub size: u64,
    /// Written as the app writes it; the app's reader never checks it.
    pub chunk_size: u64,
    pub parts: u64,
}

impl ChunkManifest {
    /// `JSON.stringify` of the app's manifest, keys in its order.
    pub fn to_json(&self) -> String {
        let s = |v: &str| serde_json::to_string(v).expect("a string serialises");
        format!(
            r#"{{"v":1,"itemId":{},"updatedAt":{},"deviceId":{},"size":{},"chunkSize":{},"parts":{}}}"#,
            s(&self.meta.item_id),
            s(&self.meta.updated_at),
            s(&self.meta.device_id),
            self.size,
            self.chunk_size,
            self.parts
        )
    }

    /// `readChunkManifest`'s checks: version 1, whole numbers, and the item,
    /// device and time the PATH names — a manifest moved under another path
    /// or claiming another version of the item is refused.
    pub fn parse(json: &[u8], expected: &ItemMeta) -> std::result::Result<ChunkManifest, ChunkError> {
        use serde_json::Value;
        let v: Value = serde_json::from_slice(json).map_err(|_| ChunkError::Refused("chunk_manifest_unreadable"))?;
        if v.get("v").and_then(Value::as_f64) != Some(1.0) {
            return Err(ChunkError::Refused("chunk_manifest_version"));
        }
        // JavaScript's Number.isInteger: a whole number, written as 3 or 3.0.
        let whole = |k: &str| v.get(k).and_then(Value::as_f64).filter(|f| f.fract() == 0.0 && *f >= 0.0 && *f <= u64::MAX as f64).map(|f| f as u64);
        let parts = whole("parts").filter(|&p| p >= 1).ok_or(ChunkError::Refused("chunk_manifest_bad_parts"))?;
        let size = whole("size").ok_or(ChunkError::Refused("chunk_manifest_bad_size"))?;
        let text = |k: &str| v.get(k).and_then(Value::as_str);
        if text("itemId") != Some(&expected.item_id) || text("deviceId") != Some(&expected.device_id) {
            return Err(ChunkError::Refused("chunk_manifest_wrong_item"));
        }
        let updated_at = text("updatedAt").unwrap_or("");
        match (parse_iso_ms(updated_at), parse_iso_ms(&expected.updated_at)) {
            (Some(a), Some(b)) if a == b => {}
            _ => return Err(ChunkError::Refused("chunk_manifest_wrong_version")),
        }
        Ok(ChunkManifest {
            meta: ItemMeta { item_id: expected.item_id.clone(), updated_at: updated_at.to_string(), device_id: expected.device_id.clone() },
            size,
            chunk_size: whole("chunkSize").unwrap_or(0),
            parts,
        })
    }
}

/// Seals a large item part by part (`uploadChunkedBinary`). Each call takes
/// one part's bytes, so the item is never whole in memory, and any part can
/// be sealed again — an upload resumes where it stopped. The key is fixed at
/// the start: all parts and the manifest are under ONE account secret, which
/// the app has to assert between parts (2949 E F2).
pub struct ChunkSealer {
    key: Zeroizing<Vec<u8>>,
    manifest_key: String,
    object_id: [u8; OBJECT_ID],
    manifest: ChunkManifest,
}

impl ChunkSealer {
    /// For an item of `size` bytes, in parts of [`chunk_size_for`].
    pub fn new(backup_key: &[u8], manifest_key: &str, meta: ItemMeta, size: u64) -> std::result::Result<ChunkSealer, ChunkError> {
        ChunkSealer::with_chunk_size(backup_key, manifest_key, meta, size, chunk_size_for(size))
    }

    /// Any part size the reader takes (it reads the parts the manifest
    /// counts); the app's own choice is [`chunk_size_for`].
    pub fn with_chunk_size(backup_key: &[u8], manifest_key: &str, meta: ItemMeta, size: u64, chunk_size: u64) -> std::result::Result<ChunkSealer, ChunkError> {
        if chunk_size == 0 {
            return Err(ChunkError::Refused("chunk_size_zero"));
        }
        let parts = part_count(size, chunk_size);
        if parts > u32::MAX as u64 {
            return Err(ChunkError::Refused("chunk_too_many_parts"));
        }
        part_key(manifest_key, 0)?;
        Ok(ChunkSealer {
            key: Zeroizing::new(backup_key.to_vec()),
            manifest_key: manifest_key.to_string(),
            object_id: object_id(manifest_key),
            manifest: ChunkManifest { meta, size, chunk_size, parts },
        })
    }

    pub fn manifest(&self) -> &ChunkManifest {
        &self.manifest
    }

    /// The plaintext byte range of part `index`.
    pub fn range(&self, index: u64) -> std::ops::Range<u64> {
        let start = (index * self.manifest.chunk_size).min(self.manifest.size);
        start..(start + self.manifest.chunk_size).min(self.manifest.size)
    }

    /// Part `index` sealed, with the object it goes to. `payload` must be
    /// exactly that part's [`range`](Self::range).
    pub fn seal_part(&self, index: u64, payload: &[u8]) -> std::result::Result<(String, Vec<u8>), ChunkError> {
        self.seal_part_with(index, payload, &crypto::random()?)
    }

    /// [`seal_part`](Self::seal_part) with the IV given — for vectors only.
    pub fn seal_part_with(&self, index: u64, payload: &[u8], iv: &[u8; IV]) -> std::result::Result<(String, Vec<u8>), ChunkError> {
        let r = self.range(index);
        if index >= self.manifest.parts || payload.len() as u64 != r.end - r.start {
            return Err(ChunkError::Refused("chunk_part_out_of_place"));
        }
        let plain = Zeroizing::new(encode_part(&self.object_id, index as u32, self.manifest.parts as u32, payload));
        Ok((part_key(&self.manifest_key, index)?, seal_backup_with(&self.key, &plain, iv)?))
    }

    /// The manifest, sealed — upload it only after every part is up.
    pub fn seal_manifest(&self) -> Result<Vec<u8>> {
        seal_backup(&self.key, self.manifest.to_json().as_bytes())
    }

    /// [`seal_manifest`](Self::seal_manifest) with the IV given — for vectors only.
    pub fn seal_manifest_with(&self, iv: &[u8; IV]) -> Result<Vec<u8>> {
        seal_backup_with(&self.key, self.manifest.to_json().as_bytes(), iv)
    }
}

/// Opens a large item part by part (`downloadChunkedBinary`): in order, one
/// part in memory at a time; [`finish`](Self::finish) says whether the parts
/// made exactly the item the manifest describes.
pub struct ChunkOpener {
    key: Zeroizing<Vec<u8>>,
    manifest_key: String,
    object_id: [u8; OBJECT_ID],
    manifest: ChunkManifest,
    next: u64,
    assembled: u64,
}

impl ChunkOpener {
    /// Opens and checks the manifest stored at `manifest_key`; `expected` is
    /// what the path says.
    pub fn open(backup_key: &[u8], manifest_key: &str, sealed_manifest: &[u8], expected: &ItemMeta) -> std::result::Result<ChunkOpener, ChunkError> {
        let json = open_backup(backup_key, sealed_manifest)?;
        let manifest = ChunkManifest::parse(&json, expected)?;
        part_key(manifest_key, 0)?;
        Ok(ChunkOpener {
            key: Zeroizing::new(backup_key.to_vec()),
            manifest_key: manifest_key.to_string(),
            object_id: object_id(manifest_key),
            manifest,
            next: 0,
            assembled: 0,
        })
    }

    pub fn manifest(&self) -> &ChunkManifest {
        &self.manifest
    }

    /// The object of the part [`open_next`](Self::open_next) wants, or
    /// `None` once all are read.
    pub fn next_part_key(&self) -> Option<String> {
        (self.next < self.manifest.parts).then(|| part_key(&self.manifest_key, self.next).ok()).flatten()
    }

    /// The payload of the next part.
    pub fn open_next(&mut self, sealed_part: &[u8]) -> std::result::Result<Zeroizing<Vec<u8>>, ChunkError> {
        if self.next >= self.manifest.parts {
            return Err(ChunkError::Refused("chunk_part_beyond_manifest"));
        }
        let total = u32::try_from(self.manifest.parts).map_err(|_| ChunkError::Refused("chunk_part_wrong_total"))?;
        let plain = open_backup(&self.key, sealed_part)?;
        let payload = Zeroizing::new(decode_part(&self.object_id, self.next as u32, total, &plain)?.to_vec());
        self.next += 1;
        self.assembled += payload.len() as u64;
        Ok(payload)
    }

    /// All parts read and their bytes add up to the manifest's size.
    pub fn finish(self) -> std::result::Result<(), ChunkError> {
        if self.next != self.manifest.parts || self.assembled != self.manifest.size {
            return Err(ChunkError::Refused("chunk_size_mismatch"));
        }
        Ok(())
    }
}

// ── time ────────────────────────────────────────────────────────────────────

/// Milliseconds since 1970 of an ISO-8601 time as JavaScript's `Date.parse`
/// reads the forms the app writes: `YYYY-MM-DD` (UTC) or
/// `YYYY-MM-DDTHH:MM[:SS[.fff…]]` with `Z` or `±HH:MM`. A time without an
/// offset is local time in JavaScript — a device-dependent answer — and is
/// refused here, as is anything else.
pub fn parse_iso_ms(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    let num = |r: std::ops::Range<usize>| -> Option<i64> {
        let d = b.get(r)?;
        d.iter().all(u8::is_ascii_digit).then(|| d.iter().fold(0i64, |n, c| n * 10 + (c - b'0') as i64))
    };
    let sep = |i: usize, c: u8| b.get(i) == Some(&c);
    let (y, mo, d) = (num(0..4)?, num(5..7)?, num(8..10)?);
    if !(sep(4, b'-') && sep(7, b'-') && (1..=12).contains(&mo)) {
        return None;
    }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let days_in = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo as usize - 1];
    if !(1..=days_in).contains(&d) {
        return None;
    }
    // Days from 1970-01-01 (H. Hinnant's days_from_civil).
    let (yy, mm) = if mo <= 2 { (y - 1, mo + 9) } else { (y, mo - 3) };
    let era = yy.div_euclid(400);
    let yoe = yy - era * 400;
    let doy = (153 * mm + 2) / 5 + d - 1;
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
    if b.len() == 10 {
        return Some(days * 86_400_000);
    }
    if !sep(10, b'T') || !sep(13, b':') {
        return None;
    }
    let (h, mi) = (num(11..13)?, num(14..16)?);
    let mut at = 16;
    let (mut sec, mut ms) = (0, 0);
    if sep(at, b':') {
        sec = num(at + 1..at + 3)?;
        at += 3;
        if sep(at, b'.') {
            let start = at + 1;
            at = start;
            while b.get(at).is_some_and(u8::is_ascii_digit) {
                at += 1;
            }
            if at == start {
                return None;
            }
            // Milliseconds: the first three digits, the rest cut (as V8 does).
            let frac = &s[start..at];
            ms = format!("{:0<3}", &frac[..frac.len().min(3)]).parse().ok()?;
        }
    }
    if h > 23 || mi > 59 || sec > 59 {
        return None;
    }
    let offset_min = match b.get(at) {
        Some(b'Z') if b.len() == at + 1 => 0,
        Some(&c @ (b'+' | b'-')) if b.len() == at + 6 && sep(at + 3, b':') => {
            let (oh, om) = (num(at + 1..at + 3)?, num(at + 4..at + 6)?);
            if oh > 23 || om > 59 {
                return None;
            }
            (oh * 60 + om) * if c == b'+' { 1 } else { -1 }
        }
        _ => return None,
    };
    Some(((days * 24 + h) * 60 + mi - offset_min) * 60_000 + sec * 1000 + ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_times_as_date_parse_reads_them() {
        assert_eq!(parse_iso_ms("1970-01-01T00:00:00.000Z"), Some(0));
        assert_eq!(parse_iso_ms("2026-08-01T00:00:00.000Z"), Some(LEGACY_EUDI_CUTOFF_MS));
        assert_eq!(parse_iso_ms("2026-10-05"), Some(WCV2_SINCE_MS));
        assert_eq!(parse_iso_ms("2026-10-21T12:00:00Z"), Some(1_792_584_000_000));
        assert_eq!(parse_iso_ms("2026-10-21T14:00:00.0009+02:00"), Some(1_792_584_000_000));
        assert_eq!(parse_iso_ms("2026-10-21T12:00:00.5Z"), Some(1_792_584_000_500));
        assert_eq!(parse_iso_ms("2026-10-21T12:00Z"), Some(1_792_584_000_000));
        assert_eq!(parse_iso_ms("1969-12-31T23:59:59.999Z"), Some(-1));
        for bad in ["", "2026-02-29", "2026-13-01", "2026-10-21T12:00:00", "2026-10-21T25:00Z", "2026-10-21T12:00:00.Z", "x026-10-21", "2026-10-21Z"] {
            assert_eq!(parse_iso_ms(bad), None, "{bad}");
        }
        assert_eq!(parse_iso_ms("2024-02-29"), Some(1_709_164_800_000));
    }

    #[test]
    fn part_sizes_and_paths() {
        assert_eq!(chunk_size_for(0), BINARY_CHUNK_SIZE);
        assert_eq!(chunk_size_for(BINARY_CHUNK_SIZE * SOFT_MAX_PARTS), BINARY_CHUNK_SIZE);
        assert_eq!(chunk_size_for(BINARY_CHUNK_SIZE * SOFT_MAX_PARTS + 1), 2 * BINARY_CHUNK_SIZE);
        assert_eq!(chunk_size_for(u64::MAX / 2), MAX_CHUNK_SIZE);
        assert_eq!(part_count(0, 10), 1);
        assert_eq!(part_count(10, 10), 1);
        assert_eq!(part_count(11, 10), 2);
        assert_eq!(part_key("A/b/c.bcv1", 7).unwrap(), "Aregoland-Teile/b/c/000000007.bpv1");
        assert!(part_key("A/b/c.bbv1", 0).is_err());
        assert!(part_key("/c.bcv1", 0).is_err());
        assert!(part_key("c.bcv1", 0).is_err());
    }

    #[test]
    fn display_size() {
        assert_eq!(plaintext_size(500 + 94, None), 500);
        assert_eq!(plaintext_size(500 + 156, Some(WCV2_SINCE_MS)), 500);
        assert_eq!(plaintext_size(10, None), 0);
    }
}
