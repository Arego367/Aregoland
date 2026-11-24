//! Nest content sealed at rest (4307, Aras 4307d; card 10 „Nest — content
//! sealed at rest"). A Nest may run on a server the owner rents or keep its
//! bytes in S3; whoever hosts it must learn nothing about the files. So the
//! account's devices seal every object, its metadata and its folder entry
//! with keys the Nest never gets. The Nest keeps ciphertext under an address
//! it cannot turn back into a file.
//!
//! **The rest secret R (4307p).** The keys do NOT come from the account
//! secret: that one rotates whenever a device is removed (685), and every
//! sealed object would then stop opening. Each Nest has its own rest secret
//! R — 32 random bytes made once by the first account device that meets it —
//! which never changes. The Nest keeps R only wrapped under keys from the
//! account secret (one wrap per account secret it has seen, never deleted);
//! a device opens the wrap of its current secret, or of the one before
//! during the rotation's read grace, or uses R it cached itself, and adds the
//! wrap of its current secret when it is missing. So a device that joins
//! later opens R from the Nest, and a rotation carries R over unchanged.
//!
//! ```text
//! R         = 32 random bytes, as 64 lowercase hex (`restSecret`)
//! restKey   = HKDF-SHA-256(R, salt utf8("aregoland-nest-rest-content"), info "v1", 32)
//! metaKey   = HKDF-SHA-256(R, salt utf8("aregoland-nest-rest-meta"),    info "v1", 32)
//! addrKey   = HKDF-SHA-256(R, salt utf8("aregoland-nest-rest-addr"),    info "v1", 32)
//! wrapKey   = HKDF-SHA-256(utf8(accountSecret), salt utf8("aregoland-nest-rest-wrap"), info "v1", 32)
//! kid       = hex(HMAC-SHA-256(wrapKey, "nest-rest-wrap-kid"))[0..32]
//! wrapped   = base64(iv (12) ‖ AES-256-GCM(wrapKey, iv, "nest-rest-wrap\nv1\n" ‖ kid, R) ‖ tag (16))
//!
//! address        addr = hex(HMAC-SHA-256(addrKey, "nest-addr\n" ‖ plainSha256Hex))
//! object key     objKey = HKDF-SHA-256(restKey, salt utf8("aregoland-nest-rest-object"), info utf8(plainSha256Hex), 32)
//! piece i        plain[i·P, min((i+1)·P, n))   P = 1 MiB; an empty file is ONE empty piece
//! piece nonce    00 00 00 00 ‖ u64 BE i
//! piece AAD      "nest-rest\nv1\n" ‖ u64 BE i ‖ u8 last (1 on the final piece, else 0)
//! sealed piece   AES-256-GCM(objKey, nonce, AAD, piece) ‖ tag (16)   — P + 16 bytes, the last shorter
//! object         sealed piece 0 ‖ sealed piece 1 ‖ …     (no header: everything follows from n)
//! ctHash         hex(SHA-256(object))
//! sealed meta    base64(iv (12) ‖ AES-256-GCM(metaKey, iv, "nest-meta\nv1", utf8 JSON) ‖ tag (16))
//! folder id      hex(HMAC-SHA-256(addrKey, "nest-folder\n" ‖ folder))
//! entry id       hex(HMAC-SHA-256(addrKey, "nest-folder-entry\n" ‖ folder ‖ "\n" ‖ path))
//! held proof v2  hex(HMAC-SHA-256(utf8(authToken), "nest-held\nv2\n" ‖ addr ‖ "\n" ‖ ctHash ‖ "\n" ‖ nonceHex))
//!
//! sync store (4307j — the pots the devices share through the Nest):
//! syncKey   = HKDF-SHA-256(R, salt utf8("aregoland-nest-rest-sync"),     info "v1", 32)
//! tagKey    = HKDF-SHA-256(R, salt utf8("aregoland-nest-rest-sync-tag"), info "v1", 32)
//! pot tag   = hex(HMAC-SHA-256(tagKey, "nest-sync-pot\n" ‖ pot))
//! id tag    = hex(HMAC-SHA-256(tagKey, "nest-sync-id\n" ‖ u32 BE len(pot) ‖ pot ‖ id))
//! sealed    = base64(iv (12) ‖ AES-256-GCM(syncKey, iv, "nest-sync\nv1\n" ‖ u32 BE len(potField) ‖ potField ‖ idField, utf8 JSON) ‖ tag (16))
//!             potField/idField = what the row says on the Nest (the tags, or a
//!             pot the Nest must read by name) — a payload moved to another row
//!             does not open
//! ```
//!
//! **Why deterministic.** The key belongs to one content (from its hash), the
//! nonce to one piece of it, so the same file seals to the same bytes on every
//! device: two devices that offer one photo meet at one address (dedupe), and
//! the Nest can prove it holds exactly the bytes a device expects (`ctHash`)
//! without ever seeing the photo. A (key, nonce) pair is only ever used again
//! for the very same piece of the very same content — the same ciphertext, no
//! leak. What a host still sees: how many objects, their sizes (to 16 bytes a
//! MiB), when they came and went.
//!
//! **Why an address under a key.** The plain SHA-256 of a well-known file is
//! public; a host holding it could confirm „this account keeps that file".
//! Under `addrKey` the address says nothing to anyone without the secret.
//!
//! **Why the AAD carries the index and the last mark.** A piece moved to
//! another place, or an object cut after a whole piece, does not open.
//!
//! Bulk AES on the web stays WebCrypto on these parameters (CEO 3835w): the
//! core hands out the keys, the nonce and AAD of each piece and the size
//! arithmetic; `cloud-nest-rest.json` holds web and core byte-identical.

use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError, Result};

const SALT_REST: &[u8] = b"aregoland-nest-rest-content";
const SALT_META: &[u8] = b"aregoland-nest-rest-meta";
const SALT_ADDR: &[u8] = b"aregoland-nest-rest-addr";
const SALT_OBJECT: &[u8] = b"aregoland-nest-rest-object";
const SALT_WRAP: &[u8] = b"aregoland-nest-rest-wrap";
const SALT_SYNC: &[u8] = b"aregoland-nest-rest-sync";
const SALT_SYNC_TAG: &[u8] = b"aregoland-nest-rest-sync-tag";
const AAD_SYNC: &[u8] = b"nest-sync\nv1\n";
/// The longest pot entry (JSON) a device seals for the Nest's sync store.
pub const SYNC_MAX: usize = 4 * 1024 * 1024;
const AAD_WRAP: &[u8] = b"nest-rest-wrap\nv1\n";
const INFO: &[u8] = b"v1";
const AAD_PIECE: &[u8] = b"nest-rest\nv1\n";
const AAD_META: &[u8] = b"nest-meta\nv1";

/// Plain bytes per piece.
pub const REST_PIECE: u64 = 1024 * 1024;
/// The AES-GCM tag each sealed piece carries.
pub const REST_TAG: u64 = 16;
/// Nonce length of a piece and of a sealed meta.
pub const REST_IV: usize = 12;
/// The longest metadata JSON a device seals (names, paths, a few fields).
pub const META_MAX: usize = 16 * 1024;

/// The three at-rest keys of one Nest (from its rest secret R). Held only by
/// the account's devices; the Nest never gets them, nor anything they follow
/// from (it holds R only wrapped).
pub struct RestKeys {
    pub rest: Zeroizing<[u8; 32]>,
    pub meta: Zeroizing<[u8; 32]>,
    pub addr: Zeroizing<[u8; 32]>,
    /// 4307j: the sync store's payload key and its tag key.
    pub sync: Zeroizing<[u8; 32]>,
    pub tag: Zeroizing<[u8; 32]>,
}

impl std::fmt::Debug for RestKeys {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("RestKeys { .. }")
    }
}

fn key_of(bits: &[u8]) -> Zeroizing<[u8; 32]> {
    let mut k = Zeroizing::new([0u8; 32]);
    k.copy_from_slice(&bits[..32]);
    k
}

/// The at-rest keys from a Nest's rest secret R (64 lowercase hex).
pub fn rest_keys(rest_secret: &str) -> Result<RestKeys> {
    if !is_lower_hex(rest_secret, 64) {
        return Err(CryptoError::Input("a rest secret is 64 lowercase hex characters"));
    }
    let r = Zeroizing::new(crypto::hex_decode(rest_secret)?);
    Ok(RestKeys {
        rest: key_of(&crypto::hkdf_sha256(&r, SALT_REST, INFO, 32)?),
        meta: key_of(&crypto::hkdf_sha256(&r, SALT_META, INFO, 32)?),
        addr: key_of(&crypto::hkdf_sha256(&r, SALT_ADDR, INFO, 32)?),
        sync: key_of(&crypto::hkdf_sha256(&r, SALT_SYNC, INFO, 32)?),
        tag: key_of(&crypto::hkdf_sha256(&r, SALT_SYNC_TAG, INFO, 32)?),
    })
}

// ── 4307j: the sync store ───────────────────────────────────────────────────

/// The tag the Nest keeps for a pot's name.
pub fn sync_pot_tag(tag_key: &[u8; 32], pot: &str) -> String {
    crypto::hex(&crypto::hmac_sha256(tag_key, &[b"nest-sync-pot\n", pot.as_bytes()]))
}

/// The tag the Nest keeps for an entry's id inside its pot.
pub fn sync_id_tag(tag_key: &[u8; 32], pot: &str, id: &str) -> String {
    // The pot's length first: no pot/id pair runs into another.
    let len = (pot.len() as u32).to_be_bytes();
    crypto::hex(&crypto::hmac_sha256(tag_key, &[b"nest-sync-id\n", &len, pot.as_bytes(), id.as_bytes()]))
}

fn sync_aad(pot_field: &str, id_field: &str) -> Vec<u8> {
    [AAD_SYNC, &(pot_field.len() as u32).to_be_bytes(), pot_field.as_bytes(), id_field.as_bytes()].concat()
}

/// Seals one sync entry (JSON) for the row `(pot_field, id_field)` on the Nest.
pub fn seal_sync(sync_key: &[u8; 32], pot_field: &str, id_field: &str, json: &str) -> Result<String> {
    seal_sync_with(sync_key, pot_field, id_field, json, &crypto::random::<REST_IV>()?)
}

/// [`seal_sync`] with the nonce given — for vectors only.
pub fn seal_sync_with(sync_key: &[u8; 32], pot_field: &str, id_field: &str, json: &str, iv: &[u8; REST_IV]) -> Result<String> {
    if json.len() > SYNC_MAX || serde_json::from_str::<serde_json::Value>(json).is_err() {
        return Err(CryptoError::Input("a sync entry is one JSON value up to 4 MiB"));
    }
    let ct = crypto::aes_gcm_encrypt(&sync_key[..], iv, &sync_aad(pot_field, id_field), json.as_bytes())?;
    let mut out = Vec::with_capacity(REST_IV + ct.len());
    out.extend_from_slice(iv);
    out.extend_from_slice(&ct);
    Ok(crypto::b64(&out))
}

/// Opens a sealed sync entry of the row `(pot_field, id_field)`; refuses one
/// moved from another row.
pub fn open_sync(sync_key: &[u8; 32], pot_field: &str, id_field: &str, sealed: &str) -> Result<String> {
    let raw = crypto::b64_decode(sealed)?;
    if raw.len() < REST_IV + REST_TAG as usize {
        return Err(CryptoError::Input("a sealed sync entry is at least 28 bytes"));
    }
    let plain = crypto::aes_gcm_decrypt(&sync_key[..], &raw[..REST_IV], &sync_aad(pot_field, id_field), &raw[REST_IV..])?;
    String::from_utf8(plain.to_vec()).map_err(|_| CryptoError::Input("a sync entry is UTF-8"))
}

/// A fresh rest secret R for a Nest that holds none yet.
pub fn new_rest_secret() -> Result<String> {
    Ok(crypto::hex(&*Zeroizing::new(crypto::random::<32>()?)))
}

fn wrap_key(account_secret: &str) -> Result<Zeroizing<[u8; 32]>> {
    if account_secret.is_empty() {
        return Err(CryptoError::Input("an account secret is needed"));
    }
    Ok(key_of(&crypto::hkdf_sha256(account_secret.as_bytes(), SALT_WRAP, INFO, 32)?))
}

fn kid_of(wrap: &[u8; 32]) -> String {
    let mut k = crypto::hex(&crypto::hmac_sha256(wrap, &[b"nest-rest-wrap-kid"]));
    k.truncate(32);
    k
}

fn wrap_aad(kid: &str) -> Vec<u8> {
    [AAD_WRAP, kid.as_bytes()].concat()
}

/// Which account secret a wrap is under (32 lowercase hex) — says nothing of the secret.
pub fn wrap_kid(account_secret: &str) -> Result<String> {
    Ok(kid_of(&*wrap_key(account_secret)?))
}

/// R wrapped under an account secret: `(kid, wrapped)`.
pub fn wrap_rest_secret(account_secret: &str, rest_secret: &str) -> Result<(String, String)> {
    wrap_rest_secret_with(account_secret, rest_secret, &crypto::random::<REST_IV>()?)
}

/// [`wrap_rest_secret`] with the nonce given — for vectors only.
pub fn wrap_rest_secret_with(account_secret: &str, rest_secret: &str, iv: &[u8; REST_IV]) -> Result<(String, String)> {
    if !is_lower_hex(rest_secret, 64) {
        return Err(CryptoError::Input("a rest secret is 64 lowercase hex characters"));
    }
    let w = wrap_key(account_secret)?;
    let kid = kid_of(&w);
    let r = Zeroizing::new(crypto::hex_decode(rest_secret)?);
    let ct = crypto::aes_gcm_encrypt(&w[..], iv, &wrap_aad(&kid), &r)?;
    let mut out = Vec::with_capacity(REST_IV + ct.len());
    out.extend_from_slice(iv);
    out.extend_from_slice(&ct);
    Ok((kid, crypto::b64(&out)))
}

/// Opens a wrap with an account secret: R, or an error when the wrap is under
/// another secret, was changed, or was moved to another kid.
pub fn unwrap_rest_secret(account_secret: &str, kid: &str, wrapped: &str) -> Result<String> {
    let w = wrap_key(account_secret)?;
    if kid != kid_of(&w) {
        return Err(CryptoError::Input("the wrap is under another account secret"));
    }
    let raw = crypto::b64_decode(wrapped)?;
    if raw.len() != REST_IV + 32 + REST_TAG as usize {
        return Err(CryptoError::Input("a wrap is 60 bytes"));
    }
    let r = crypto::aes_gcm_decrypt(&w[..], &raw[..REST_IV], &wrap_aad(kid), &raw[REST_IV..])?;
    Ok(crypto::hex(&r))
}

fn is_lower_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn need_hash(plain_hash: &str) -> Result<()> {
    if is_lower_hex(plain_hash, 64) {
        Ok(())
    } else {
        Err(CryptoError::Input("a content hash is 64 lowercase hex characters"))
    }
}

/// The Nest address of a content (its plain SHA-256 as lowercase hex).
pub fn address(addr_key: &[u8; 32], plain_hash: &str) -> Result<String> {
    need_hash(plain_hash)?;
    Ok(crypto::hex(&crypto::hmac_sha256(addr_key, &[b"nest-addr\n", plain_hash.as_bytes()])))
}

/// The key of one content's pieces.
pub fn object_key(rest_key: &[u8; 32], plain_hash: &str) -> Result<Zeroizing<[u8; 32]>> {
    need_hash(plain_hash)?;
    Ok(key_of(&crypto::hkdf_sha256(rest_key, SALT_OBJECT, plain_hash.as_bytes(), 32)?))
}

/// How many pieces a content of `plain_len` bytes has (an empty one: 1).
pub fn piece_count(plain_len: u64) -> u64 {
    if plain_len == 0 { 1 } else { plain_len.div_ceil(REST_PIECE) }
}

/// The sealed size of a content of `plain_len` bytes.
pub fn sealed_len(plain_len: u64) -> u64 {
    plain_len + REST_TAG * piece_count(plain_len)
}

/// The plain size behind a sealed object of `sealed_len` bytes, or `None`
/// when no content seals to that size.
pub fn plain_len_of(sealed: u64) -> Option<u64> {
    if sealed < REST_TAG {
        return None;
    }
    let full = REST_PIECE + REST_TAG;
    let whole = sealed / full;
    let rest = sealed % full;
    let plain = if rest == 0 {
        if whole == 0 { return None; }
        whole * REST_PIECE
    } else {
        if rest < REST_TAG || (rest == REST_TAG && whole > 0) { return None; }
        whole * REST_PIECE + (rest - REST_TAG)
    };
    (sealed_len(plain) == sealed).then_some(plain)
}

/// The nonce of piece `index`.
pub fn piece_nonce(index: u64) -> [u8; REST_IV] {
    let mut n = [0u8; REST_IV];
    n[4..].copy_from_slice(&index.to_be_bytes());
    n
}

/// The AAD of piece `index`; `last` on the final piece of the content.
pub fn piece_aad(index: u64, last: bool) -> Vec<u8> {
    let mut a = Vec::with_capacity(AAD_PIECE.len() + 9);
    a.extend_from_slice(AAD_PIECE);
    a.extend_from_slice(&index.to_be_bytes());
    a.push(u8::from(last));
    a
}

/// Where piece `index` of a content of `plain_len` bytes lies:
/// `(plain_offset, plain_len, sealed_offset, sealed_len, last)`.
/// `None` past the end.
pub fn piece_at(plain_len: u64, index: u64) -> Option<(u64, u64, u64, u64, bool)> {
    let count = piece_count(plain_len);
    if index >= count {
        return None;
    }
    let p_off = index * REST_PIECE;
    let p_len = (plain_len - p_off).min(REST_PIECE);
    Some((p_off, p_len, index * (REST_PIECE + REST_TAG), p_len + REST_TAG, index + 1 == count))
}

/// Which pieces cover the plain range `[offset, offset + len)` of a content
/// of `plain_len` bytes: `(first, last)` inclusive. `None` for an empty range
/// or one starting past the end.
pub fn pieces_for_range(plain_len: u64, offset: u64, len: u64) -> Option<(u64, u64)> {
    if len == 0 || offset >= plain_len {
        return None;
    }
    let end = offset.saturating_add(len).min(plain_len);
    Some((offset / REST_PIECE, (end - 1) / REST_PIECE))
}

/// Does a plain piece of `len` bytes fit its place? A piece is 1 MiB; only
/// the last may be shorter (5200z: the web's WebCrypto seal asks this too).
pub fn piece_fits(len: u64, last: bool) -> bool {
    len <= REST_PIECE && (last || len == REST_PIECE)
}

/// Can `len` sealed bytes be one piece (its tag up to 1 MiB + its tag)?
pub fn sealed_piece_fits(len: u64) -> bool {
    (REST_TAG..=REST_PIECE + REST_TAG).contains(&len)
}

/// Seals one piece (the core's software AES — native apps and vectors; the
/// web seals bulk with WebCrypto on [`piece_nonce`] / [`piece_aad`]).
pub fn seal_piece(obj_key: &[u8; 32], index: u64, last: bool, plain: &[u8]) -> Result<Vec<u8>> {
    if !piece_fits(plain.len() as u64, last) {
        return Err(CryptoError::Input("a piece is 1 MiB, only the last may be shorter"));
    }
    crypto::aes_gcm_encrypt(obj_key, &piece_nonce(index), &piece_aad(index, last), plain)
}

/// Opens one sealed piece; refuses a piece from another place or content.
pub fn open_piece(obj_key: &[u8; 32], index: u64, last: bool, sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if !sealed_piece_fits(sealed.len() as u64) {
        return Err(CryptoError::Input("a sealed piece is 16 bytes to 1 MiB + 16"));
    }
    crypto::aes_gcm_decrypt(obj_key, &piece_nonce(index), &piece_aad(index, last), sealed)
}

/// A whole content sealed at once (small contents, vectors, native apps).
pub fn seal_object(rest_key: &[u8; 32], plain_hash: &str, plain: &[u8]) -> Result<Vec<u8>> {
    if crypto::hex(&crypto::sha256(&[plain])) != plain_hash {
        return Err(CryptoError::Input("the content does not have this hash"));
    }
    let k = object_key(rest_key, plain_hash)?;
    let n = plain.len() as u64;
    let mut out = Vec::with_capacity(sealed_len(n) as usize);
    for i in 0..piece_count(n) {
        let (off, len, _, _, last) = piece_at(n, i).expect("in range");
        out.extend_from_slice(&seal_piece(&k, i, last, &plain[off as usize..(off + len) as usize])?);
    }
    Ok(out)
}

/// Opens a whole sealed content and checks it is the content of `plain_hash`.
pub fn open_object(rest_key: &[u8; 32], plain_hash: &str, sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let n = plain_len_of(sealed.len() as u64).ok_or_else(|| CryptoError::Input("no content seals to this size"))?;
    let k = object_key(rest_key, plain_hash)?;
    let mut out = Zeroizing::new(Vec::with_capacity(n as usize));
    for i in 0..piece_count(n) {
        let (_, _, s_off, s_len, last) = piece_at(n, i).expect("in range");
        out.extend_from_slice(&open_piece(&k, i, last, &sealed[s_off as usize..(s_off + s_len) as usize])?);
    }
    if crypto::hex(&crypto::sha256(&[&out])) != plain_hash {
        return Err(CryptoError::Input("the opened content does not have this hash"));
    }
    Ok(out)
}

/// `ctHash`: lowercase hex SHA-256 of the sealed object.
pub fn sealed_hash(sealed: &[u8]) -> String {
    crypto::hex(&crypto::sha256(&[sealed]))
}

/// Seals a metadata JSON with a fresh nonce.
pub fn seal_meta(meta_key: &[u8; 32], json: &str) -> Result<String> {
    seal_meta_with(meta_key, json, &crypto::random::<REST_IV>()?)
}

/// [`seal_meta`] with the nonce given — for vectors only.
pub fn seal_meta_with(meta_key: &[u8; 32], json: &str, iv: &[u8; REST_IV]) -> Result<String> {
    if json.len() > META_MAX || serde_json::from_str::<serde_json::Value>(json).is_err() {
        return Err(CryptoError::Input("meta is one JSON value up to 16 KiB"));
    }
    let ct = crypto::aes_gcm_encrypt(meta_key, iv, AAD_META, json.as_bytes())?;
    let mut out = Vec::with_capacity(REST_IV + ct.len());
    out.extend_from_slice(iv);
    out.extend_from_slice(&ct);
    Ok(crypto::b64(&out))
}

/// Opens a sealed meta back to its JSON text.
pub fn open_meta(meta_key: &[u8; 32], sealed: &str) -> Result<String> {
    let raw = crypto::b64_decode(sealed)?;
    if raw.len() < REST_IV + REST_TAG as usize {
        return Err(CryptoError::Input("a sealed meta is at least 28 bytes"));
    }
    let plain = crypto::aes_gcm_decrypt(meta_key, &raw[..REST_IV], AAD_META, &raw[REST_IV..])?;
    String::from_utf8(plain.to_vec()).map_err(|_| CryptoError::Input("meta is UTF-8"))
}

/// The folder id the Nest keeps for a folder.
pub fn folder_id(addr_key: &[u8; 32], folder: &str) -> String {
    crypto::hex(&crypto::hmac_sha256(addr_key, &[b"nest-folder\n", folder.as_bytes()]))
}

/// The entry id the Nest keeps for a file path inside a folder.
pub fn entry_id(addr_key: &[u8; 32], folder: &str, path: &str) -> String {
    crypto::hex(&crypto::hmac_sha256(addr_key, &[b"nest-folder-entry\n", folder.as_bytes(), b"\n", path.as_bytes()]))
}

fn held_parts<'a>(addr: &'a str, ct_hash: &'a str, nonce: &'a str) -> [&'a [u8]; 6] {
    [b"nest-held\nv2\n", addr.as_bytes(), b"\n", ct_hash.as_bytes(), b"\n", nonce.as_bytes()]
}

/// The Nest's proof that it holds the sealed object `addr` with `ct_hash`.
pub fn held_proof(auth_token: &str, addr: &str, ct_hash: &str, nonce: &str) -> String {
    crypto::hex(&crypto::hmac_sha256(auth_token.as_bytes(), &held_parts(addr, ct_hash, nonce)))
}

/// Does `proof` prove the Nest holds exactly these sealed bytes? Only the
/// exact lowercase hex counts; constant-time.
pub fn held_proof_matches(auth_token: &str, addr: &str, ct_hash: &str, nonce: &str, proof: &str) -> bool {
    if !is_lower_hex(proof, 64) || !is_lower_hex(addr, 64) || !is_lower_hex(ct_hash, 64) {
        return false;
    }
    let Ok(tag) = crypto::hex_decode(proof) else { return false };
    crypto::hmac_sha256_verify(auth_token.as_bytes(), &held_parts(addr, ct_hash, nonce), &tag)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pattern(n: usize, salt: u8) -> Vec<u8> {
        (0..n).map(|i| (i as u8).wrapping_mul(31).wrapping_add(salt)).collect()
    }

    #[test]
    fn sizes_round_trip() {
        for n in [0, 1, 15, REST_PIECE - 1, REST_PIECE, REST_PIECE + 1, 3 * REST_PIECE, 3 * REST_PIECE + 7] {
            assert_eq!(plain_len_of(sealed_len(n)), Some(n), "n = {n}");
        }
        assert_eq!(sealed_len(0), 16);
        assert_eq!(plain_len_of(0), None);
        assert_eq!(plain_len_of(15), None);
        // A whole piece plus a bare tag would be an empty last piece — never written.
        assert_eq!(plain_len_of(REST_PIECE + REST_TAG + REST_TAG), None);
    }

    #[test]
    fn ranges_map_to_pieces() {
        let n = 3 * REST_PIECE + 10;
        assert_eq!(pieces_for_range(n, 0, 1), Some((0, 0)));
        assert_eq!(pieces_for_range(n, REST_PIECE - 1, 2), Some((0, 1)));
        assert_eq!(pieces_for_range(n, n - 1, 100), Some((3, 3)));
        assert_eq!(pieces_for_range(n, n, 1), None);
        assert_eq!(pieces_for_range(n, 0, 0), None);
        assert_eq!(piece_at(n, 3), Some((3 * REST_PIECE, 10, 3 * (REST_PIECE + 16), 26, true)));
        assert_eq!(piece_at(n, 4), None);
    }

    #[test]
    fn seals_deterministically_and_opens() {
        let k = rest_keys(&"a1".repeat(32)).unwrap();
        let plain = pattern(REST_PIECE as usize + 5, 3);
        let h = crypto::hex(&crypto::sha256(&[&plain]));
        let a = seal_object(&k.rest, &h, &plain).unwrap();
        let b = seal_object(&k.rest, &h, &plain).unwrap();
        assert_eq!(a, b);
        assert_eq!(a.len() as u64, sealed_len(plain.len() as u64));
        assert_eq!(&open_object(&k.rest, &h, &a).unwrap()[..], &plain[..]);
        // Cut after the first whole piece: the first piece is not marked last.
        let cut = &a[..(REST_PIECE + REST_TAG) as usize];
        assert!(open_object(&k.rest, &h, cut).is_err());
        // Another account's key opens nothing.
        let other = rest_keys(&"b2".repeat(32)).unwrap();
        assert!(open_object(&other.rest, &h, &a).is_err());
        // A wrong hash is refused before sealing.
        assert!(seal_object(&k.rest, &"0".repeat(64), &plain).is_err());
    }

    #[test]
    fn swapped_pieces_do_not_open() {
        let k = rest_keys(&"a1".repeat(32)).unwrap();
        let ok = object_key(&k.rest, &"a".repeat(64)).unwrap();
        let p0 = seal_piece(&ok, 0, false, &pattern(REST_PIECE as usize, 1)).unwrap();
        assert!(open_piece(&ok, 1, false, &p0).is_err());
        assert!(open_piece(&ok, 0, true, &p0).is_err());
        assert!(open_piece(&ok, 0, false, &p0).is_ok());
        assert!(seal_piece(&ok, 0, false, &[1, 2, 3]).is_err());
    }

    #[test]
    fn addresses_and_ids_hide_the_plain_hash() {
        let k = rest_keys(&"a1".repeat(32)).unwrap();
        let h = "b".repeat(64);
        let a = address(&k.addr, &h).unwrap();
        assert_eq!(a.len(), 64);
        assert_ne!(a, h);
        assert_ne!(a, address(&rest_keys(&"c3".repeat(32)).unwrap().addr, &h).unwrap());
        assert!(address(&k.addr, "B").is_err());
        assert_ne!(entry_id(&k.addr, "f", "a/b"), entry_id(&k.addr, "f\na", "b"));
        assert_ne!(folder_id(&k.addr, "f"), entry_id(&k.addr, "f", ""));
    }

    #[test]
    fn meta_round_trip() {
        let k = rest_keys(&"a1".repeat(32)).unwrap();
        let s = seal_meta(&k.meta, r#"{"name":"Urlaub.jpg"}"#).unwrap();
        assert_eq!(open_meta(&k.meta, &s).unwrap(), r#"{"name":"Urlaub.jpg"}"#);
        assert!(open_meta(&rest_keys(&"d4".repeat(32)).unwrap().meta, &s).is_err());
        assert!(seal_meta(&k.meta, "not json").is_err());
    }

    #[test]
    fn rest_secret_wraps_survive_rotation() {
        let r = new_rest_secret().unwrap();
        assert!(is_lower_hex(&r, 64));
        assert!(rest_keys("not hex").is_err());
        let (kid_old, w_old) = wrap_rest_secret("old-secret", &r).unwrap();
        assert_eq!(unwrap_rest_secret("old-secret", &kid_old, &w_old).unwrap(), r);
        // The new secret opens nothing of the old wrap — a device holding R re-wraps it.
        assert!(unwrap_rest_secret("new-secret", &kid_old, &w_old).is_err());
        let (kid_new, w_new) = wrap_rest_secret("new-secret", &r).unwrap();
        assert_ne!(kid_new, kid_old);
        assert_eq!(unwrap_rest_secret("new-secret", &kid_new, &w_new).unwrap(), r);
        // Moved to another kid, or changed: refused.
        assert!(unwrap_rest_secret("old-secret", &kid_new, &w_old).is_err());
        let mut raw = crypto::b64_decode(&w_old).unwrap();
        raw[20] ^= 1;
        assert!(unwrap_rest_secret("old-secret", &kid_old, &crypto::b64(&raw)).is_err());
        // The keys follow R, not the account secret: the same before and after.
        assert_eq!(*rest_keys(&r).unwrap().addr, *rest_keys(&unwrap_rest_secret("new-secret", &kid_new, &w_new).unwrap()).unwrap().addr);
    }

    #[test]
    fn sync_entries_bind_their_row() {
        let k = rest_keys(&"a1".repeat(32)).unwrap();
        let p = sync_pot_tag(&k.tag, "calendar");
        let i = sync_id_tag(&k.tag, "calendar", "ev-1");
        assert_eq!(p.len(), 64);
        assert_ne!(i, sync_id_tag(&k.tag, "calendarev", "-1"));
        assert_ne!(sync_id_tag(&k.tag, "a\nb", "c"), sync_id_tag(&k.tag, "a", "b\nc"));
        let s = seal_sync(&k.sync, &p, &i, r#"{"title":"Zahnarzt"}"#).unwrap();
        assert_eq!(open_sync(&k.sync, &p, &i, &s).unwrap(), r#"{"title":"Zahnarzt"}"#);
        // Another row, another Nest's keys, a changed byte: refused.
        assert!(open_sync(&k.sync, &p, &sync_id_tag(&k.tag, "calendar", "ev-2"), &s).is_err());
        assert!(open_sync(&rest_keys(&"b2".repeat(32)).unwrap().sync, &p, &i, &s).is_err());
        assert!(seal_sync(&k.sync, &p, &i, "not json").is_err());
        assert_ne!(*k.sync, *k.meta);
        assert_ne!(*k.tag, *k.addr);
    }

    #[test]
    fn held_proof_binds_address_and_bytes() {
        let p = held_proof("tok", &"1".repeat(64), &"2".repeat(64), "n");
        assert!(held_proof_matches("tok", &"1".repeat(64), &"2".repeat(64), "n", &p));
        assert!(!held_proof_matches("tok", &"1".repeat(64), &"3".repeat(64), "n", &p));
        assert!(!held_proof_matches("tok2", &"1".repeat(64), &"2".repeat(64), "n", &p));
    }
}
