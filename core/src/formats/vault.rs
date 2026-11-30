//! The password vault's own formats (3642k): the device vault over
//! `localStorage` (card 0.88; TS `src/app/lib/vault/local-vault.ts`,
//! `header.ts`, `dense.ts`, `providers.ts`) and the password feed to the
//! vault devices (card 13.8; TS `src/app/lib/passwords/vault-material.ts`).
//! Vectors: `native/shared/generated/vectors/vault.json` (web → core) and
//! `vault-core.json` (core → web).
//!
//! The web app carries its own synchronous SHA-256 / HMAC / HKDF /
//! ChaCha20-Poly1305 (`vault/sync-crypto.ts`, because `setItem` cannot wait
//! for WebCrypto); the core uses `crypto.rs` for the same standards, and
//! `vault.json` → `primitives` holds both to the same bytes.
//!
//! ```text
//! subkey(label) = HKDF-SHA-256(dek, salt "aregoland/vault/v1",
//!                              info "aregoland/vault/v1/<label>", 32)
//!   label ∈ local-value | local-name | header | idb | idb-index
//!
//! dense(bytes) = [U+0800 + pad] ‖ [U+0800 + 15-bit group]…   (pad = 0..14 bits,
//!                big-endian bit order, the last group zero-filled on the right)
//!
//! header "aregoland_vault" = JSON {v:1, id, created, slots:[…], migrated:{local, idb:{name:true}}, mac}
//!   mac = base64(HMAC-SHA-256(subkey header,
//!           utf8(JSON.stringify([v, id, created, slots, migrated.local, sorted keys of idb]))))
//!   slot "none" = {kind:"none", dek: base64(dek)}
//!
//! entry name  = "av1." ‖ dense(HMAC-SHA-256(subkey local-name, utf16le(name))[0..16])
//! entry value = dense( format 1 (1) | flags (1) | nonce (12) | ChaCha20-Poly1305 ct ‖ tag (16) )
//!   aad       = format | flags | utf16le(entry name)
//!   plaintext = u32le(len utf16le(name)) | utf16le(name) | value
//!   value     = utf8(value), or utf16le(value) with flags bit 0 when the value is
//!               not well-formed UTF-16 (a lone surrogate)
//!
//! parts (5393): sealed bytes above 958 (a dense value above 512 units, which
//! Apple's WebKit reads from disk on every overwrite) lie as a head under the
//! entry name and the bytes cut into parts of 958, each dense on its own:
//!   head        = dense( format 2 (1) | tag (4) | u32le part count )
//!   part n      = "<entry name>.<tag as 8 lowercase hex>.<n decimal>" → dense(bytes[958n..958(n+1)])
//!   the parts joined are the format-1 bytes above; the AEAD over them decides
//!
//! feed: channel = base64url(HKDF-SHA-256(utf8(eudiHash), salt "aregoland-vault-feed-channel", info "v1", 32))[0..32]
//!       vault key = HKDF-SHA-256(utf8(accountSecret), salt "aregoland-vault-device-key", info "v1", 32)
//!       frames (JSON text): {v:1,t:"snap",iv:b64(12),ct:b64(AES-256-GCM(vault key, iv, utf8(snapshot JSON)))}
//!                           {v:1,t:"key",env:"enc:pw1:…"}   (cross_owner, the vault key as base64 text)
//!                           {v:1,t:"want"}
//! ```
//!
//! Names, values and stored strings of `localStorage` are JavaScript strings:
//! they may hold lone surrogates, so the core carries them as UTF-16 code
//! units (`&[u16]` / `Vec<u16>`), exactly as the browser's store holds them.
//! The header is JSON whose MAC covers `JSON.stringify` of the provider-owned
//! slots, so key order and JS number forms matter: the module keeps its own
//! small order-keeping JSON reader and writer ([`js`]) rather than serde_json
//! (which sorts keys and is not in the WebAssembly build).

use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError, P256Public, P256Secret};
use crate::formats::cross_owner;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VaultError {
    /// Authentication failed: wrong key, changed bytes, entry under another name.
    Open,
    /// Not the shape the format has (with what).
    Form(&'static str),
    /// The system's randomness failed.
    Random,
}

impl std::fmt::Display for VaultError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            VaultError::Open => write!(f, "does not open"),
            VaultError::Form(w) => write!(f, "not a vault form: {w}"),
            VaultError::Random => write!(f, "no randomness"),
        }
    }
}

impl std::error::Error for VaultError {}

impl From<CryptoError> for VaultError {
    fn from(e: CryptoError) -> Self {
        match e {
            CryptoError::Open => VaultError::Open,
            CryptoError::Input(w) => VaultError::Form(w),
            CryptoError::Random => VaultError::Random,
        }
    }
}

pub type Result<T> = std::result::Result<T, VaultError>;

// ── subkeys ─────────────────────────────────────────────────────────────────

/// One use of the data key (`VaultKeyLabel`); each gets its own HKDF subkey so
/// that a key leaked from one use opens nothing of another.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Subkey {
    LocalValue,
    LocalName,
    Header,
    Idb,
    IdbIndex,
}

impl Subkey {
    pub const ALL: [Subkey; 5] = [Subkey::LocalValue, Subkey::LocalName, Subkey::Header, Subkey::Idb, Subkey::IdbIndex];

    pub fn label(self) -> &'static str {
        match self {
            Subkey::LocalValue => "local-value",
            Subkey::LocalName => "local-name",
            Subkey::Header => "header",
            Subkey::Idb => "idb",
            Subkey::IdbIndex => "idb-index",
        }
    }
}

/// `vaultSubkey(dek, label)`.
pub fn subkey(dek: &[u8], which: Subkey) -> Zeroizing<Vec<u8>> {
    let info = format!("aregoland/vault/v1/{}", which.label());
    crypto::hkdf_sha256(dek, b"aregoland/vault/v1", info.as_bytes(), 32).expect("32 bytes is in HKDF's range")
}

// ── dense: bytes ↔ string at 15 bits per character ──────────────────────────

const DENSE_BASE: u16 = 0x0800;

/// `bytesToDense`: 15 bits per UTF-16 code unit in U+0800–U+87FF (no
/// surrogates, so the string survives any store that round-trips text), the
/// first unit the padding bit count. The store's quota counts characters, so
/// this keeps a sealed value near its plaintext's size (card 0.48).
pub fn bytes_to_dense(bytes: &[u8]) -> Vec<u16> {
    let groups = (bytes.len() * 8).div_ceil(15);
    let pad = groups * 15 - bytes.len() * 8;
    let mut out = Vec::with_capacity(groups + 1);
    out.push(DENSE_BASE + pad as u16);
    let (mut acc, mut bits) = (0u32, 0u32);
    for &b in bytes {
        acc = (acc << 8) | b as u32;
        bits += 8;
        if bits >= 15 {
            bits -= 15;
            out.push(DENSE_BASE + ((acc >> bits) & 0x7fff) as u16);
            acc &= (1 << bits) - 1;
        }
    }
    if bits > 0 {
        out.push(DENSE_BASE + ((acc << (15 - bits)) & 0x7fff) as u16);
    }
    out
}

/// `denseToBytes`: the inverse, `None` for any string [`bytes_to_dense`] did
/// not produce (wrong padding count, a unit outside the range, padding bits
/// that are not zero).
pub fn dense_to_bytes(text: &[u16]) -> Option<Vec<u8>> {
    let (&first, rest) = text.split_first()?;
    let pad = first.checked_sub(DENSE_BASE)? as usize;
    if pad > 14 {
        return None;
    }
    let total_bits = (rest.len() * 15).checked_sub(pad)?;
    if total_bits % 8 != 0 {
        return None;
    }
    let mut out = Vec::with_capacity(total_bits / 8);
    let (mut acc, mut bits) = (0u32, 0u32);
    for &c in rest {
        let v = c.checked_sub(DENSE_BASE)?;
        if v > 0x7fff {
            return None;
        }
        acc = (acc << 15) | v as u32;
        bits += 15;
        while bits >= 8 && out.len() < total_bits / 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
        acc &= (1 << bits) - 1;
    }
    (out.len() == total_bits / 8 && acc == 0).then_some(out)
}

/// `denseLength`: units [`bytes_to_dense`] writes for `byte_length` bytes.
pub fn dense_length(byte_length: usize) -> usize {
    (byte_length * 8).div_ceil(15) + 1
}

// ── UTF-16 as the browser holds it ──────────────────────────────────────────

/// UTF-16 code units of a Rust string (the JS string with the same text).
pub fn js_string(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

fn utf16le(units: &[u16]) -> Vec<u8> {
    units.iter().flat_map(|u| u.to_le_bytes()).collect()
}

fn from_utf16le(bytes: &[u8]) -> Option<Vec<u16>> {
    (bytes.len() % 2 == 0).then(|| bytes.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect())
}

// ── the header ──────────────────────────────────────────────────────────────

pub const HEADER_KEY: &str = "aregoland_vault";

/// The vault header (`VaultHeader`), kept as the parsed JSON object with its
/// key order and any field the core does not know: re-signing changes
/// `migrated.local` and `mac` in place, as the web's `{...h, migrated, mac}`
/// does, so the text written back is the text the web would write.
#[derive(Debug, Clone, PartialEq)]
pub struct VaultHeader {
    fields: Vec<(String, js::Json)>,
}

impl VaultHeader {
    /// A new vault with the `none` slot (the data key stands in the header —
    /// the state the app names, never presents as protection, card 0.88 S7):
    /// draws the data key and the id; `created_ms` is the caller's clock.
    pub fn create(created_ms: f64) -> Result<(Zeroizing<[u8; 32]>, VaultHeader)> {
        let dek = Zeroizing::new(crypto::random::<32>()?);
        let header = VaultHeader::create_with(&dek, &crypto::hex(&crypto::random::<16>()?), created_ms, false, &[])?;
        Ok((dek, header))
    }

    /// [`VaultHeader::create`] with every part given — for vectors only.
    pub fn create_with(dek: &[u8; 32], id: &str, created_ms: f64, migrated_local: bool, idb: &[&str]) -> Result<VaultHeader> {
        use js::Json::*;
        let slot = Obj(vec![("kind".into(), Str("none".into())), ("dek".into(), Str(crypto::b64(dek)))]);
        let migrated = Obj(vec![
            ("local".into(), Bool(migrated_local)),
            ("idb".into(), Obj(idb.iter().map(|n| (n.to_string(), Bool(true))).collect())),
        ]);
        let mut h = VaultHeader {
            fields: vec![
                ("v".into(), Num(1.0)),
                ("id".into(), Str(id.into())),
                ("created".into(), Num(created_ms)),
                ("slots".into(), Arr(vec![slot])),
                ("migrated".into(), migrated),
            ],
        };
        h.sign(dek)?;
        Ok(h)
    }

    /// `parseHeader`: the checks the web makes before it trusts the shape.
    /// Integrity is the MAC's ([`VaultHeader::mac_valid`]), checked once a
    /// slot has given the data key.
    pub fn parse(text: &str) -> Result<VaultHeader> {
        const BAD: VaultError = VaultError::Form("vault header");
        let js::Json::Obj(fields) = js::parse(text).ok_or(BAD)? else { return Err(BAD) };
        let h = VaultHeader { fields };
        let ok = h.get("v").and_then(js::Json::num) == Some(1.0)
            && h.get("id").and_then(js::Json::str).is_some()
            && h.get("created").and_then(js::Json::num).is_some()
            && h.get("mac").and_then(js::Json::str).is_some()
            && matches!(h.get("slots"), Some(js::Json::Arr(s)) if s.iter().all(|s| s.field("kind").and_then(js::Json::str).is_some()))
            && h.migrated_local().is_some()
            && h.idb_names().is_some();
        if ok {
            Ok(h)
        } else {
            Err(BAD)
        }
    }

    /// `serializeHeader`: `JSON.stringify(h)`.
    pub fn to_text(&self) -> String {
        js::stringify(&js::Json::Obj(self.fields.clone()))
    }

    fn get(&self, key: &str) -> Option<&js::Json> {
        self.fields.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    pub fn id(&self) -> &str {
        self.get("id").and_then(js::Json::str).unwrap_or("")
    }

    pub fn created(&self) -> f64 {
        self.get("created").and_then(js::Json::num).unwrap_or(0.0)
    }

    /// `migrated.local`: once true, a plaintext entry in the store was not
    /// written by the app and is not believed (S16).
    pub fn migrated_local(&self) -> Option<bool> {
        match self.get("migrated")?.field("local")? {
            js::Json::Bool(b) => Some(*b),
            _ => None,
        }
    }

    /// `Object.keys(migrated.idb).sort()` — the IndexedDB databases brought
    /// over, in JS sort order (UTF-16 code units). An array counts as the web
    /// counts it (`typeof [] === "object"`): its indices are the names.
    pub fn idb_names(&self) -> Option<Vec<String>> {
        let mut names: Vec<String> = match self.get("migrated")?.field("idb")? {
            js::Json::Obj(o) => {
                let mut seen: Vec<String> = Vec::new();
                for (k, _) in o {
                    if !seen.contains(k) {
                        seen.push(k.clone());
                    }
                }
                seen
            }
            js::Json::Arr(a) => (0..a.len()).map(|i| i.to_string()).collect(),
            _ => return None,
        };
        names.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
        Some(names)
    }

    /// What the MAC covers: every field but `mac`, in a fixed order.
    fn mac_input(&self) -> Result<Vec<u8>> {
        use js::Json::*;
        let missing = VaultError::Form("vault header");
        let v = self.get("v").ok_or(missing.clone())?.clone();
        let id = self.get("id").ok_or(missing.clone())?.clone();
        let created = self.get("created").ok_or(missing.clone())?.clone();
        let slots = self.get("slots").ok_or(missing.clone())?.clone();
        let local = Bool(self.migrated_local().ok_or(missing.clone())?);
        let idb = Arr(self.idb_names().ok_or(missing)?.into_iter().map(Str).collect());
        Ok(js::stringify(&Arr(vec![v, id, created, slots, local, idb])).into_bytes())
    }

    /// `signHeader`: sets `mac` (in place when there is one, else last).
    pub fn sign(&mut self, dek: &[u8]) -> Result<()> {
        let mac = js::Json::Str(crypto::b64(&crypto::hmac_sha256(&subkey(dek, Subkey::Header), &[&self.mac_input()?])));
        js::set(&mut self.fields, "mac", mac);
        Ok(())
    }

    /// `headerMacValid` (constant time). The core takes `mac` only in the
    /// canonical base64 the web writes.
    pub fn mac_valid(&self, dek: &[u8]) -> bool {
        let Some(mac) = self.get("mac").and_then(js::Json::str).and_then(|m| crypto::b64_decode(m).ok()) else { return false };
        let Ok(input) = self.mac_input() else { return false };
        mac.len() == 32 && crypto::hmac_sha256_verify(&subkey(dek, Subkey::Header), &[&input], &mac)
    }

    /// The data key from the first `none` slot that holds 32 bytes
    /// (`noneProvider.openSlot`). Opening is not trusting: check
    /// [`VaultHeader::mac_valid`] with it next.
    pub fn open_none_slot(&self) -> Option<Zeroizing<[u8; 32]>> {
        let js::Json::Arr(slots) = self.get("slots")? else { return None };
        slots.iter().find_map(|s| {
            if s.field("kind").and_then(js::Json::str) != Some("none") {
                return None;
            }
            let dek = Zeroizing::new(crypto::b64_decode(s.field("dek")?.str()?).ok()?);
            let mut out = Zeroizing::new([0u8; 32]);
            (dek.len() == 32).then(|| {
                out.copy_from_slice(&dek);
                out
            })
        })
    }

    /// The end of the plaintext migration: `migrated.local = true`, re-signed.
    pub fn mark_local_migrated(&mut self, dek: &[u8]) -> Result<()> {
        let Some((_, js::Json::Obj(m))) = self.fields.iter_mut().find(|(k, _)| k == "migrated") else {
            return Err(VaultError::Form("vault header"));
        };
        js::set(m, "local", js::Json::Bool(true));
        self.sign(dek)
    }
}

// ── sealed entries ──────────────────────────────────────────────────────────

pub const ENTRY_PREFIX: &str = "av1.";
const FORMAT: u8 = 1;
const FLAG_UTF16: u8 = 1;
const NONCE: usize = 12;
/// format + flags + nonce + tag + name length
const ENTRY_OVERHEAD: usize = 2 + NONCE + 16 + 4;
/// Units of an entry name: the prefix and 16 dense bytes.
const STORED_NAME_LENGTH: usize = 4 + (16usize * 8).div_ceil(15) + 1;

/// No raw value the vault writes is longer than this (`MAX_RAW_CHARS`, 5393).
pub const MAX_RAW_CHARS: usize = 512;
/// Sealed bytes one raw value holds: `dense_length(958)` is 512.
pub const PART_BYTES: usize = 958;
/// First byte of a head: the sealed entry lies in parts.
const PARTS_HEAD: u8 = 2;
pub const PARTS_TAG_BYTES: usize = 4;
/// format + tag + u32le part count
const HEAD_BYTES: usize = 1 + PARTS_TAG_BYTES + 4;

/// A head (`parseHead`): which tag the parts carry and how many there are.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PartsHead {
    pub tag: [u8; PARTS_TAG_BYTES],
    pub count: u32,
}

impl PartsHead {
    /// The head of a stored value, `None` when it is not one (a format-1 entry
    /// is never this short).
    pub fn parse(value: &[u16]) -> Option<PartsHead> {
        if value.len() > dense_length(HEAD_BYTES) {
            return None;
        }
        let b = dense_to_bytes(value)?;
        if b.len() != HEAD_BYTES || b[0] != PARTS_HEAD {
            return None;
        }
        let count = u32::from_le_bytes([b[5], b[6], b[7], b[8]]);
        (count >= 1).then(|| PartsHead { tag: [b[1], b[2], b[3], b[4]], count })
    }

    /// `headValue`: the dense value under the entry name.
    pub fn to_value(&self) -> Vec<u16> {
        let mut b = Vec::with_capacity(HEAD_BYTES);
        b.push(PARTS_HEAD);
        b.extend_from_slice(&self.tag);
        b.extend_from_slice(&self.count.to_le_bytes());
        bytes_to_dense(&b)
    }

    /// `partKey`: the raw name of part `n` of the entry under `stored_name`.
    pub fn part_name(&self, stored_name: &[u16], n: u32) -> Vec<u16> {
        let mut out = stored_name.to_vec();
        out.extend(js_string(&format!(".{}.{n}", crypto::hex(&self.tag))));
        out
    }
}

/// `isVaultPartKey`: is `raw_name` a part of a sealed entry (no dense unit is a dot)?
pub fn is_part_name(raw_name: &[u16]) -> bool {
    raw_name.len() > STORED_NAME_LENGTH && raw_name.starts_with(&js_string(ENTRY_PREFIX)) && raw_name[STORED_NAME_LENGTH] == u16::from(b'.')
}

/// The two subkeys of the sealed `localStorage`, from an opened data key.
pub struct LocalStore {
    value_key: Zeroizing<Vec<u8>>,
    name_key: Zeroizing<Vec<u8>>,
}

impl LocalStore {
    pub fn new(dek: &[u8]) -> LocalStore {
        LocalStore { value_key: subkey(dek, Subkey::LocalValue), name_key: subkey(dek, Subkey::LocalName) }
    }

    /// `storedKeyFor`: the name under which `name` lies — no key name is
    /// visible in the browser's store.
    pub fn stored_name(&self, name: &[u16]) -> Vec<u16> {
        let digest = crypto::hmac_sha256(&self.name_key, &[&utf16le(name)]);
        let mut out = js_string(ENTRY_PREFIX);
        out.extend(bytes_to_dense(&digest[..16]));
        out
    }

    /// `sealEntry` with a fresh nonce: (stored name, stored value).
    pub fn seal(&self, name: &[u16], value: &[u16]) -> Result<(Vec<u16>, Vec<u16>)> {
        self.seal_with(name, value, &crypto::random::<NONCE>()?)
    }

    /// [`LocalStore::seal`] with the nonce given — for vectors only.
    /// One piece at any length (format 1); what the web writes is [`LocalStore::seal_raw_with`].
    pub fn seal_with(&self, name: &[u16], value: &[u16], nonce: &[u8; NONCE]) -> Result<(Vec<u16>, Vec<u16>)> {
        let (stored, bytes) = self.seal_bytes(name, value, nonce)?;
        Ok((stored, bytes_to_dense(&bytes)))
    }

    /// The stored name and the format-1 bytes of an entry.
    fn seal_bytes(&self, name: &[u16], value: &[u16], nonce: &[u8; NONCE]) -> Result<(Vec<u16>, Vec<u8>)> {
        let stored = self.stored_name(name);
        // A value that is not well-formed UTF-16 has no UTF-8 form; it goes as
        // its code units, and the flag (inside the AAD) says so.
        let (flags, value_bytes) = match String::from_utf16(value) {
            Ok(s) => (0, s.into_bytes()),
            Err(_) => (FLAG_UTF16, utf16le(value)),
        };
        let name_bytes = utf16le(name);
        let mut plain = Zeroizing::new(Vec::with_capacity(4 + name_bytes.len() + value_bytes.len()));
        plain.extend_from_slice(&(name_bytes.len() as u32).to_le_bytes());
        plain.extend_from_slice(&name_bytes);
        plain.extend_from_slice(&value_bytes);
        let sealed = crypto::chacha20poly1305_seal(&self.value_key, nonce, &entry_aad(flags, &stored), &plain)?;
        let mut out = Vec::with_capacity(2 + NONCE + sealed.len());
        out.extend_from_slice(&[FORMAT, flags]);
        out.extend_from_slice(nonce);
        out.extend_from_slice(&sealed);
        Ok((stored, out))
    }

    /// `sealEntry` + `putSealed` with a fresh nonce and tag: the raw
    /// (name, value) pairs to write, in the order the web writes them — the
    /// parts first, the head last, so an interrupted write leaves parts no head
    /// names, never a head without parts. One pair when the sealed bytes fit
    /// one raw value. Any parts of the entry before are the caller's to remove
    /// after the head (their tag differs).
    pub fn seal_raw(&self, name: &[u16], value: &[u16]) -> Result<Vec<(Vec<u16>, Vec<u16>)>> {
        self.seal_raw_with(name, value, &crypto::random::<NONCE>()?, &crypto::random::<PARTS_TAG_BYTES>()?)
    }

    /// [`LocalStore::seal_raw`] with the nonce and tag given — for vectors only.
    pub fn seal_raw_with(&self, name: &[u16], value: &[u16], nonce: &[u8; NONCE], tag: &[u8; PARTS_TAG_BYTES]) -> Result<Vec<(Vec<u16>, Vec<u16>)>> {
        let (stored, bytes) = self.seal_bytes(name, value, nonce)?;
        if bytes.len() <= PART_BYTES {
            return Ok(vec![(stored, bytes_to_dense(&bytes))]);
        }
        let head = PartsHead { tag: *tag, count: bytes.len().div_ceil(PART_BYTES) as u32 };
        let mut out: Vec<(Vec<u16>, Vec<u16>)> =
            bytes.chunks(PART_BYTES).enumerate().map(|(n, c)| (head.part_name(&stored, n as u32), bytes_to_dense(c))).collect();
        out.push((stored, head.to_value()));
        Ok(out)
    }

    /// `readSealedBytes` + `openEntry`: (name, value) of the entry whose raw
    /// value under `stored_name` is `stored_value` — one piece or a head, whose
    /// parts `part` looks up by raw name. A missing or broken part refuses.
    pub fn open_raw(&self, stored_name: &[u16], stored_value: &[u16], part: impl Fn(&[u16]) -> Option<Vec<u16>>) -> Result<(Vec<u16>, Vec<u16>)> {
        let Some(head) = PartsHead::parse(stored_value) else {
            return self.open(stored_name, stored_value);
        };
        let mut bytes = Vec::new();
        for n in 0..head.count {
            let chunk = part(&head.part_name(stored_name, n)).and_then(|v| dense_to_bytes(&v)).ok_or(VaultError::Form("vault entry part"))?;
            bytes.extend_from_slice(&chunk);
        }
        self.open_bytes(stored_name, &bytes)
    }

    /// `openEntry`: (name, value) of a sealed entry. Refuses an entry whose
    /// inner name does not hash to the name it lies under — it was sealed for
    /// another place.
    ///
    /// One deliberate difference: the web decodes UTF-8 values with a
    /// `TextDecoder` that drops a leading U+FEFF; the core keeps it (the value
    /// that was written).
    ///
    /// One piece only; a head is [`LocalStore::open_raw`]'s.
    pub fn open(&self, stored_name: &[u16], stored_value: &[u16]) -> Result<(Vec<u16>, Vec<u16>)> {
        let bytes = dense_to_bytes(stored_value).ok_or(VaultError::Form("vault entry is not dense text"))?;
        self.open_bytes(stored_name, &bytes)
    }

    fn open_bytes(&self, stored_name: &[u16], bytes: &[u8]) -> Result<(Vec<u16>, Vec<u16>)> {
        if bytes.len() < ENTRY_OVERHEAD || bytes[0] != FORMAT {
            return Err(VaultError::Form("vault entry"));
        }
        let flags = bytes[1];
        if flags & !FLAG_UTF16 != 0 {
            return Err(VaultError::Form("vault entry flags"));
        }
        let plain = crypto::chacha20poly1305_open(&self.value_key, &bytes[2..2 + NONCE], &entry_aad(flags, stored_name), &bytes[2 + NONCE..])?;
        if plain.len() < 4 {
            return Err(VaultError::Form("vault entry"));
        }
        let name_len = u32::from_le_bytes([plain[0], plain[1], plain[2], plain[3]]) as usize;
        if name_len % 2 != 0 || name_len > plain.len() - 4 {
            return Err(VaultError::Form("vault entry name length"));
        }
        let name = from_utf16le(&plain[4..4 + name_len]).ok_or(VaultError::Form("vault entry name"))?;
        if self.stored_name(&name) != stored_name {
            return Err(VaultError::Open);
        }
        let value_bytes = &plain[4 + name_len..];
        let value = if flags & FLAG_UTF16 != 0 {
            from_utf16le(value_bytes).ok_or(VaultError::Form("vault entry UTF-16 value"))?
        } else {
            js_string(std::str::from_utf8(value_bytes).map_err(|_| VaultError::Form("vault entry UTF-8 value"))?)
        };
        Ok((name, value))
    }
}

fn entry_aad(flags: u8, stored_name: &[u16]) -> Vec<u8> {
    let mut aad = vec![FORMAT, flags];
    aad.extend(utf16le(stored_name));
    aad
}

// ── the password feed ───────────────────────────────────────────────────────

fn feed_hkdf(input: &str, salt: &str) -> Zeroizing<Vec<u8>> {
    crypto::hkdf_sha256(input.as_bytes(), salt.as_bytes(), b"v1", 32).expect("32 bytes is in HKDF's range")
}

/// `deriveVaultChannelId`: the meeting point of the `vtrtc:` pair rooms. The
/// EUDI hash itself never leaves the full devices (it is the recovery key).
pub fn channel_id(eudi_hash: &str) -> String {
    let mut id = crypto::b64url(&feed_hkdf(eudi_hash, "aregoland-vault-feed-channel"));
    id.truncate(32);
    id
}

/// `deriveVaultKeyBytes`: one way from the account secret; opens the
/// snapshots and nothing else.
pub fn vault_key(account_secret: &str) -> Zeroizing<[u8; 32]> {
    let mut k = Zeroizing::new([0u8; 32]);
    k.copy_from_slice(&feed_hkdf(account_secret, "aregoland-vault-device-key"));
    k
}

/// `keyToText`.
pub fn key_to_text(key: &[u8; 32]) -> Zeroizing<String> {
    Zeroizing::new(crypto::b64(key))
}

/// `keyFromText`: 32 bytes or nothing.
pub fn key_from_text(text: &str) -> Option<Zeroizing<[u8; 32]>> {
    let bytes = Zeroizing::new(crypto::b64_decode(text).ok()?);
    let mut k = Zeroizing::new([0u8; 32]);
    (bytes.len() == 32).then(|| {
        k.copy_from_slice(&bytes);
        k
    })
}

/// A frame on the feed (`VaultFrame`, `v: 1`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VaultFrame {
    /// The vault key, `enc:pw1:` for the vault device's key.
    Key { env: String },
    /// The snapshot: base64 IV and base64 AES-GCM ciphertext ‖ tag.
    Snap { iv: String, ct: String },
    /// „Send me key and snapshot" — the only thing a vault device may say.
    Want,
}

impl VaultFrame {
    /// `parseVaultFrame`.
    pub fn parse(text: &str) -> Option<VaultFrame> {
        let f = js::parse(text)?;
        if f.field("v").and_then(js::Json::num) != Some(1.0) {
            return None;
        }
        let s = |k| f.field(k).and_then(js::Json::str).map(str::to_string);
        match f.field("t").and_then(js::Json::str)? {
            "want" => Some(VaultFrame::Want),
            "key" => Some(VaultFrame::Key { env: s("env")? }),
            "snap" => Some(VaultFrame::Snap { iv: s("iv")?, ct: s("ct")? }),
            _ => None,
        }
    }

    /// The text the web sends: `JSON.stringify({v:1, t, …})`.
    pub fn to_text(&self) -> String {
        use js::Json::*;
        let mut o = vec![("v".to_string(), Num(1.0))];
        match self {
            VaultFrame::Want => o.push(("t".into(), Str("want".into()))),
            VaultFrame::Key { env } => o.extend([("t".into(), Str("key".into())), ("env".into(), Str(env.clone()))]),
            VaultFrame::Snap { iv, ct } => o.extend([
                ("t".into(), Str("snap".into())),
                ("iv".into(), Str(iv.clone())),
                ("ct".into(), Str(ct.clone())),
            ]),
        }
        js::stringify(&Obj(o))
    }

    /// `acceptFromVaultDevice`: everything a vault device says goes through
    /// this first — read-only by construction.
    pub fn accept_from_vault_device(text: &str) -> bool {
        VaultFrame::parse(text) == Some(VaultFrame::Want)
    }
}

/// `sealSnapshot`: the snapshot is the caller's JSON text (what
/// `JSON.stringify(snapshot)` writes); fresh IV.
pub fn seal_snapshot(key: &[u8; 32], snapshot_json: &str) -> Result<VaultFrame> {
    seal_snapshot_with(key, snapshot_json, &crypto::random::<12>()?)
}

/// [`seal_snapshot`] with the IV given — for vectors only.
pub fn seal_snapshot_with(key: &[u8; 32], snapshot_json: &str, iv: &[u8; 12]) -> Result<VaultFrame> {
    let ct = crypto::aes_gcm_encrypt(key, iv, b"", snapshot_json.as_bytes())?;
    Ok(VaultFrame::Snap { iv: crypto::b64(iv), ct: crypto::b64(&ct) })
}

/// `openSnapshot`: the snapshot's JSON text, only if it opens under `key`
/// and is a snapshot (`v: 1`, `items` an array). A rotated secret or a
/// foreign account gives `Open`.
pub fn open_snapshot(key: &[u8; 32], iv: &str, ct: &str) -> Result<String> {
    let iv = crypto::b64_decode(iv)?;
    let plain = crypto::aes_gcm_decrypt(key, &iv, b"", &crypto::b64_decode(ct)?)?;
    let text = String::from_utf8(plain.to_vec()).map_err(|_| VaultError::Form("snapshot is not UTF-8"))?;
    let snap = js::parse(&text).ok_or(VaultError::Form("snapshot JSON"))?;
    if snap.field("v").and_then(js::Json::num) != Some(1.0) || !matches!(snap.field("items"), Some(js::Json::Arr(_))) {
        return Err(VaultError::Form("snapshot"));
    }
    Ok(text)
}

/// The `key` frame for one vault device (`sendKeyAndSnapshot`): the vault
/// key as base64 text, sealed `enc:pw1:` to the device's key.
pub fn key_frame(device_id: &str, device_key: &P256Public, key: &[u8; 32]) -> Result<VaultFrame> {
    Ok(VaultFrame::Key { env: cross_owner::seal_text(device_id, device_key, &key_to_text(key))? })
}

/// The vault device's side of a `key` frame: the vault key, if the frame is
/// for this device and holds 32 bytes.
pub fn open_key_frame(my_key: &P256Secret, my_device_id: &str, env: &str) -> Result<Zeroizing<[u8; 32]>> {
    if !env.starts_with(cross_owner::NAME_PREFIX) {
        // A plain value would come back as it is (old names); a key never is one.
        return Err(VaultError::Form("key frame is not enc:pw1:"));
    }
    let text = Zeroizing::new(cross_owner::open_text(my_key, my_device_id, env)?);
    key_from_text(&text).ok_or(VaultError::Form("vault key"))
}

/// JSON as `JSON.parse` / `JSON.stringify` see it, with object key order kept
/// (the header MAC covers provider-owned slot objects as the web writes them).
///
/// Limits against the web: strings must be well-formed UTF-16 (a lone
/// surrogate escape is refused; the core carries JSON strings as Rust
/// strings), and nesting deeper than [`js::MAX_DEPTH`] is refused.
pub mod js {
    pub const MAX_DEPTH: usize = 64;

    #[derive(Debug, Clone, PartialEq)]
    pub enum Json {
        Null,
        Bool(bool),
        Num(f64),
        Str(String),
        Arr(Vec<Json>),
        /// Members in insertion order; a repeated key keeps its first place
        /// and takes the last value (as `JSON.parse` builds the object).
        Obj(Vec<(String, Json)>),
    }

    impl Json {
        pub fn num(&self) -> Option<f64> {
            match self {
                Json::Num(n) => Some(*n),
                _ => None,
            }
        }

        pub fn str(&self) -> Option<&str> {
            match self {
                Json::Str(s) => Some(s),
                _ => None,
            }
        }

        pub fn field(&self, key: &str) -> Option<&Json> {
            match self {
                Json::Obj(o) => o.iter().find(|(k, _)| k == key).map(|(_, v)| v),
                _ => None,
            }
        }
    }

    /// Set `key` in place, or append it (what an object spread does).
    pub fn set(o: &mut Vec<(String, Json)>, key: &str, value: Json) {
        match o.iter_mut().find(|(k, _)| k == key) {
            Some((_, v)) => *v = value,
            None => o.push((key.to_string(), value)),
        }
    }

    pub fn parse(text: &str) -> Option<Json> {
        let mut p = Parser { text, s: text.as_bytes(), i: 0 };
        let v = p.value(0)?;
        p.ws();
        (p.i == p.s.len()).then_some(v)
    }

    struct Parser<'a> {
        text: &'a str,
        s: &'a [u8],
        i: usize,
    }

    impl Parser<'_> {
        fn ws(&mut self) {
            while matches!(self.s.get(self.i), Some(b' ' | b'\t' | b'\n' | b'\r')) {
                self.i += 1;
            }
        }

        fn eat(&mut self, lit: &[u8]) -> Option<()> {
            self.s.get(self.i..self.i + lit.len()).filter(|s| *s == lit)?;
            self.i += lit.len();
            Some(())
        }

        fn value(&mut self, depth: usize) -> Option<Json> {
            if depth > MAX_DEPTH {
                return None;
            }
            self.ws();
            match *self.s.get(self.i)? {
                b'n' => self.eat(b"null").map(|_| Json::Null),
                b't' => self.eat(b"true").map(|_| Json::Bool(true)),
                b'f' => self.eat(b"false").map(|_| Json::Bool(false)),
                b'"' => self.string().map(Json::Str),
                b'[' => {
                    self.i += 1;
                    let mut a = Vec::new();
                    self.ws();
                    if self.eat(b"]").is_some() {
                        return Some(Json::Arr(a));
                    }
                    loop {
                        a.push(self.value(depth + 1)?);
                        self.ws();
                        match *self.s.get(self.i)? {
                            b',' => self.i += 1,
                            b']' => {
                                self.i += 1;
                                return Some(Json::Arr(a));
                            }
                            _ => return None,
                        }
                    }
                }
                b'{' => {
                    self.i += 1;
                    let mut o: Vec<(String, Json)> = Vec::new();
                    self.ws();
                    if self.eat(b"}").is_some() {
                        return Some(Json::Obj(o));
                    }
                    loop {
                        self.ws();
                        if self.s.get(self.i) != Some(&b'"') {
                            return None;
                        }
                        let k = self.string()?;
                        self.ws();
                        self.eat(b":")?;
                        let v = self.value(depth + 1)?;
                        set(&mut o, &k, v);
                        self.ws();
                        match *self.s.get(self.i)? {
                            b',' => self.i += 1,
                            b'}' => {
                                self.i += 1;
                                return Some(Json::Obj(o));
                            }
                            _ => return None,
                        }
                    }
                }
                b'-' | b'0'..=b'9' => self.number(),
                _ => None,
            }
        }

        fn digits(&mut self) -> usize {
            let start = self.i;
            while matches!(self.s.get(self.i), Some(b'0'..=b'9')) {
                self.i += 1;
            }
            self.i - start
        }

        fn number(&mut self) -> Option<Json> {
            let start = self.i;
            let _ = self.eat(b"-");
            if self.eat(b"0").is_none() && self.digits() == 0 {
                return None;
            }
            if self.eat(b".").is_some() && self.digits() == 0 {
                return None;
            }
            if matches!(self.s.get(self.i), Some(b'e' | b'E')) {
                self.i += 1;
                if matches!(self.s.get(self.i), Some(b'+' | b'-')) {
                    self.i += 1;
                }
                if self.digits() == 0 {
                    return None;
                }
            }
            // Rust's parse rounds correctly, as JS does; past f64 it gives ±inf, as JS does.
            std::str::from_utf8(&self.s[start..self.i]).ok()?.parse::<f64>().ok().map(Json::Num)
        }

        fn hex4(&mut self) -> Option<u16> {
            let h = std::str::from_utf8(self.s.get(self.i..self.i + 4)?).ok()?;
            if !h.bytes().all(|b| b.is_ascii_hexdigit()) {
                return None;
            }
            self.i += 4;
            u16::from_str_radix(h, 16).ok()
        }

        fn string(&mut self) -> Option<String> {
            self.i += 1; // the opening quote
            let mut units: Vec<u16> = Vec::new();
            loop {
                // `i` only ever moves by whole characters, so it is a char boundary.
                let c = self.text[self.i..].chars().next()?;
                self.i += c.len_utf8();
                match c {
                    '"' => return String::from_utf16(&units).ok(),
                    '\\' => {
                        let e = *self.s.get(self.i)?;
                        self.i += 1;
                        units.push(match e {
                            b'"' => 0x22,
                            b'\\' => 0x5c,
                            b'/' => 0x2f,
                            b'b' => 0x08,
                            b'f' => 0x0c,
                            b'n' => 0x0a,
                            b'r' => 0x0d,
                            b't' => 0x09,
                            b'u' => self.hex4()?,
                            _ => return None,
                        });
                    }
                    c if (c as u32) < 0x20 => return None,
                    c => {
                        let mut b = [0u16; 2];
                        units.extend_from_slice(c.encode_utf16(&mut b));
                    }
                }
            }
        }
    }

    /// `JSON.stringify`, compact. Object members go in JS property order:
    /// array-index keys ascending first, then the rest as inserted.
    pub fn stringify(v: &Json) -> String {
        let mut out = String::new();
        write(v, &mut out);
        out
    }

    fn array_index(k: &str) -> Option<u32> {
        let n: u32 = k.parse().ok()?;
        (n != u32::MAX && n.to_string() == k).then_some(n)
    }

    fn write(v: &Json, out: &mut String) {
        match v {
            Json::Null => out.push_str("null"),
            Json::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
            Json::Num(n) => out.push_str(&number(*n)),
            Json::Str(s) => string(s, out),
            Json::Arr(a) => {
                out.push('[');
                for (i, x) in a.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write(x, out);
                }
                out.push(']');
            }
            Json::Obj(o) => {
                let mut members: Vec<&(String, Json)> = o.iter().filter(|(k, _)| array_index(k).is_some()).collect();
                members.sort_by_key(|(k, _)| array_index(k));
                members.extend(o.iter().filter(|(k, _)| array_index(k).is_none()));
                out.push('{');
                for (i, (k, x)) in members.into_iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    string(k, out);
                    out.push(':');
                    write(x, out);
                }
                out.push('}');
            }
        }
    }

    fn string(s: &str, out: &mut String) {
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

    /// `Number.prototype.toString()` (ECMA-262 Number::toString, radix 10);
    /// a non-finite number is `null` in JSON.
    pub fn number(n: f64) -> String {
        if !n.is_finite() {
            return "null".into();
        }
        if n == 0.0 {
            return "0".into();
        }
        // `{:e}` gives the shortest digits that read back to `n`, as JS picks them.
        let e = format!("{:e}", n.abs());
        let (mant, exp) = e.split_once('e').expect("LowerExp has an exponent");
        let digits: String = mant.chars().filter(|c| *c != '.').collect();
        let k = digits.len() as i32;
        let n10 = exp.parse::<i32>().expect("LowerExp exponent") + 1;
        let body = if k <= n10 && n10 <= 21 {
            format!("{digits}{}", "0".repeat((n10 - k) as usize))
        } else if 0 < n10 && n10 <= 21 {
            format!("{}.{}", &digits[..n10 as usize], &digits[n10 as usize..])
        } else if -6 < n10 && n10 <= 0 {
            format!("0.{}{digits}", "0".repeat((-n10) as usize))
        } else {
            let sign = if n10 - 1 < 0 { '-' } else { '+' };
            let tail = if k == 1 { String::new() } else { format!(".{}", &digits[1..]) };
            format!("{}{tail}e{sign}{}", &digits[..1], (n10 - 1).abs())
        };
        if n < 0.0 {
            format!("-{body}")
        } else {
            body
        }
    }
}
