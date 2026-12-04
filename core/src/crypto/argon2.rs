//! Argon2id (RFC 9106), our own (5356b; Aras' yes 5148ah, CEO 5148ao,
//! assessment 5148am): the memory-hard stretch for anything a person types
//! or writes down — the recovery key's words first (card 10, Konto-Rettung).
//! No library; built on our BLAKE2b (`super::blake2b`).
//!
//! **Records.** Whatever is derived with it stores `{alg, v, m, t, p, salt}`
//! (`KdfRecord`) next to it, so a later fix or a stronger set is a new record
//! and never silently changes what an old one opens. Only the two named sets
//! are accepted from a record: `DEFAULT` m = 64 MiB, t = 3, p = 4 and
//! `FALLBACK` m = 32 MiB, t = 4, p = 4 (RFC 9106 §4's second recommendation
//! and its memory-poor neighbour) — a record that asks for less work is
//! refused, so a changed record cannot make guessing cheaper.
//!
//! **Checked** against RFC 9106 §5.3 and against values the C reference made
//! once at our two sets (`argon2id_vectors.json`, 5356c), byte for byte the
//! same on the web (WebAssembly) and native (`native/shared/generated/
//! vectors/kdf.json`); mutants (the index rule pinned, one pass fewer)
//! must turn the vectors red.
//!
//! **Memory.** The block memory and every scratch block are zeroed after use;
//! the lanes run one after the other (WebAssembly has no threads — the output
//! is the same, only the time differs). A device that cannot get the memory
//! gets `CryptoError::Input("argon2: memory")` instead of a crash, so the
//! caller can take `FALLBACK`.

use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing};

use super::blake2b::Blake2b;
use super::{b64url, b64url_decode, random, CryptoError, Result};

/// Argon2 version 1.3 (0x13), the only one we write or read.
pub const VERSION: u32 = 0x13;
/// The type number of Argon2id in H0 and the address blocks.
const TYPE_ID: u64 = 2;
/// The record's name of the algorithm.
pub const ALG: &str = "argon2id";

const WORDS: usize = 128; // one block = 1 KiB = 128 words
const SYNC_POINTS: usize = 4;
const ADDRESSES_IN_BLOCK: usize = 128;
/// The largest memory we ever allocate (1 GiB): a guard for the raw call,
/// so a wrong number can never ask the device for terabytes.
const M_MAX_KIB: u32 = 1 << 20;

type Block = [u64; WORDS];

/// A cost set: memory in KiB, passes, lanes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Params {
    pub m_kib: u32,
    pub t: u32,
    pub p: u32,
}

/// m = 64 MiB, t = 3, p = 4.
pub const DEFAULT: Params = Params { m_kib: 65536, t: 3, p: 4 };
/// m = 32 MiB, t = 4, p = 4 — for a device that cannot get 64 MiB.
pub const FALLBACK: Params = Params { m_kib: 32768, t: 4, p: 4 };

/// The bytes a fresh record's salt has.
pub const SALT_LEN: usize = 16;

/// What lies next to anything derived with Argon2id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KdfRecord {
    pub alg: String,
    pub v: u32,
    pub m: u32,
    pub t: u32,
    pub p: u32,
    /// base64url without padding.
    pub salt: String,
}

impl KdfRecord {
    /// A new record for `params` (`DEFAULT` or `FALLBACK`) with a fresh
    /// random salt.
    pub fn fresh(params: Params) -> Result<Self> {
        if params != DEFAULT && params != FALLBACK {
            return Err(CryptoError::Input("argon2: only the default or the fallback set"));
        }
        let salt = random::<SALT_LEN>()?;
        Ok(KdfRecord { alg: ALG.into(), v: VERSION, m: params.m_kib, t: params.t, p: params.p, salt: b64url(&salt) })
    }

    /// The record's set and salt — refused unless it is Argon2id 1.3 at one
    /// of the two named sets with a salt of 16–64 bytes.
    pub fn checked(&self) -> Result<(Params, Vec<u8>)> {
        if self.alg != ALG {
            return Err(CryptoError::Input("argon2: record names another algorithm"));
        }
        if self.v != VERSION {
            return Err(CryptoError::Input("argon2: record names another version"));
        }
        let params = Params { m_kib: self.m, t: self.t, p: self.p };
        if params != DEFAULT && params != FALLBACK {
            return Err(CryptoError::Input("argon2: record asks for an unknown cost set"));
        }
        let salt = b64url_decode(&self.salt).map_err(|_| CryptoError::Input("argon2: record salt is no base64url"))?;
        if salt.len() < SALT_LEN || salt.len() > 64 {
            return Err(CryptoError::Input("argon2: record salt length"));
        }
        Ok((params, salt))
    }

    /// `len` bytes stretched from `input` under this record (no secret, no
    /// associated data — those are for the raw call).
    pub fn derive(&self, input: &[u8], len: usize) -> Result<Zeroizing<Vec<u8>>> {
        let (params, salt) = self.checked()?;
        argon2id(input, &salt, &[], &[], params, len)
    }
}

/// Argon2id over `password` and `salt` (8+ bytes), with the optional
/// `secret` (K) and associated data (X) of RFC 9106; `tag_len` 4–1024 bytes.
pub fn argon2id(password: &[u8], salt: &[u8], secret: &[u8], ad: &[u8], params: Params, tag_len: usize) -> Result<Zeroizing<Vec<u8>>> {
    hash(password, salt, secret, ad, params, tag_len, Mutant::None)
}

/// Deliberate faults for the mutant tests (5356b): each must turn the
/// vectors red. Only `None` exists outside tests.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mutant {
    None,
    #[cfg(test)]
    IndexZero,
    #[cfg(test)]
    OnePassFewer,
}

fn passes_run(t: u32, _mutant: Mutant) -> u32 {
    #[cfg(test)]
    if _mutant == Mutant::OnePassFewer {
        return t - 1;
    }
    t
}

fn pseudo_rand(value: u64, _mutant: Mutant) -> u64 {
    #[cfg(test)]
    if _mutant == Mutant::IndexZero {
        return 0;
    }
    value
}

fn le32(n: usize) -> [u8; 4] {
    (n as u32).to_le_bytes()
}

fn hash(password: &[u8], salt: &[u8], secret: &[u8], ad: &[u8], params: Params, tag_len: usize, mutant: Mutant) -> Result<Zeroizing<Vec<u8>>> {
    let Params { m_kib, t, p } = params;
    if p == 0 || p > 0x00ff_ffff {
        return Err(CryptoError::Input("argon2: lanes 1 to 2^24-1"));
    }
    if t == 0 {
        return Err(CryptoError::Input("argon2: at least one pass"));
    }
    if m_kib < 8 * p || m_kib > M_MAX_KIB {
        return Err(CryptoError::Input("argon2: memory 8p KiB to 1 GiB"));
    }
    if salt.len() < 8 {
        return Err(CryptoError::Input("argon2: salt of at least 8 bytes"));
    }
    if !(4..=1024).contains(&tag_len) {
        return Err(CryptoError::Input("argon2: tag 4 to 1024 bytes"));
    }
    if password.len() > u32::MAX as usize || secret.len() > u32::MAX as usize || ad.len() > u32::MAX as usize {
        return Err(CryptoError::Input("argon2: input too long"));
    }

    let lanes = p as usize;
    // m' = 4p · floor(m / 4p); q columns per lane, 4 segments per lane.
    let blocks = 4 * lanes * (m_kib as usize / (4 * lanes));
    let q = blocks / lanes;
    let seg = q / SYNC_POINTS;

    // H0 (RFC 9106 §3.2 step 1).
    let mut h0 = Zeroizing::new([0u8; 72]);
    {
        let mut h = Blake2b::new(64)?;
        h.update(&p.to_le_bytes());
        h.update(&le32(tag_len));
        h.update(&m_kib.to_le_bytes());
        h.update(&t.to_le_bytes());
        h.update(&VERSION.to_le_bytes());
        h.update(&(TYPE_ID as u32).to_le_bytes());
        h.update(&le32(password.len()));
        h.update(password);
        h.update(&le32(salt.len()));
        h.update(salt);
        h.update(&le32(secret.len()));
        h.update(secret);
        h.update(&le32(ad.len()));
        h.update(ad);
        h.finalize_into(&mut h0[..64])?;
    }

    let mut mem: Zeroizing<Vec<Block>> = Zeroizing::new(Vec::new());
    mem.try_reserve_exact(blocks).map_err(|_| CryptoError::Input("argon2: memory"))?;
    mem.resize(blocks, [0u64; WORDS]);
    let mut scratch: Zeroizing<[Block; 2]> = Zeroizing::new([[0u64; WORDS]; 2]);
    let mut bytes = Zeroizing::new([0u8; 1024]);

    // The first two blocks of every lane.
    for lane in 0..lanes {
        for col in 0..2usize {
            h0[64..68].copy_from_slice(&le32(col));
            h0[68..72].copy_from_slice(&le32(lane));
            h_prime(&mut bytes[..], &[&h0[..]])?;
            load_block(&mut mem[lane * q + col], &bytes[..]);
        }
    }

    let passes = passes_run(t, mutant);
    for pass in 0..passes {
        for slice in 0..SYNC_POINTS {
            for lane in 0..lanes {
                fill_segment(&mut mem, &mut scratch, pass, slice, lane, lanes, q, seg, blocks, t, mutant);
            }
        }
    }

    // The final block: XOR of every lane's last column.
    let mut last: Zeroizing<Block> = Zeroizing::new(mem[q - 1]);
    for lane in 1..lanes {
        let b = &mem[lane * q + q - 1];
        for k in 0..WORDS {
            last[k] ^= b[k];
        }
    }
    store_block(&mut bytes[..], &last);
    let mut tag = Zeroizing::new(vec![0u8; tag_len]);
    h_prime(&mut tag[..], &[&bytes[..]])?;
    Ok(tag)
}

#[allow(clippy::too_many_arguments)]
fn fill_segment(
    mem: &mut [Block],
    scratch: &mut [Block; 2],
    pass: u32,
    slice: usize,
    lane: usize,
    lanes: usize,
    q: usize,
    seg: usize,
    blocks: usize,
    t: u32,
    mutant: Mutant,
) {
    // Argon2id: data-independent addresses in the first half of pass 0.
    let independent = pass == 0 && slice < SYNC_POINTS / 2;
    let mut input: Block = [0u64; WORDS];
    let mut address: Block = [0u64; WORDS];
    if independent {
        input[0] = pass as u64;
        input[1] = lane as u64;
        input[2] = slice as u64;
        input[3] = blocks as u64;
        input[4] = t as u64;
        input[5] = TYPE_ID;
    }
    let start = if pass == 0 && slice == 0 { 2 } else { 0 };
    if independent && start == 2 {
        next_addresses(&mut input, &mut address, scratch);
    }
    for index in start..seg {
        let col = slice * seg + index;
        let cur = lane * q + col;
        let prev = if col == 0 { lane * q + q - 1 } else { cur - 1 };
        let rand = if independent {
            if index % ADDRESSES_IN_BLOCK == 0 {
                next_addresses(&mut input, &mut address, scratch);
            }
            address[index % ADDRESSES_IN_BLOCK]
        } else {
            mem[prev][0]
        };
        let rand = pseudo_rand(rand, mutant);
        let ref_lane = if pass == 0 && slice == 0 { lane } else { ((rand >> 32) % lanes as u64) as usize };
        let ref_col = index_alpha(pass, slice, index, seg, q, rand as u32, ref_lane == lane);
        let refi = ref_lane * q + ref_col;
        {
            let (r, _) = scratch.split_at_mut(1);
            let a = &mem[prev];
            let b = &mem[refi];
            for k in 0..WORDS {
                r[0][k] = a[k] ^ b[k];
            }
        }
        // Version 1.3: from the second pass on, XOR into what stands there.
        compress_into(scratch, &mut mem[cur], pass > 0);
    }
}

/// The reference block's column within its lane (RFC 9106 §3.4.1.2).
fn index_alpha(pass: u32, slice: usize, index: usize, seg: usize, q: usize, j1: u32, same_lane: bool) -> usize {
    let area: u64 = if pass == 0 {
        if slice == 0 {
            (index - 1) as u64
        } else if same_lane {
            (slice * seg + index - 1) as u64
        } else if index == 0 {
            (slice * seg - 1) as u64
        } else {
            (slice * seg) as u64
        }
    } else if same_lane {
        (q - seg + index - 1) as u64
    } else if index == 0 {
        (q - seg - 1) as u64
    } else {
        (q - seg) as u64
    };
    let x = (j1 as u64 * j1 as u64) >> 32;
    let y = (area * x) >> 32;
    let rel = area - 1 - y;
    let start = if pass == 0 || slice == SYNC_POINTS - 1 { 0 } else { ((slice + 1) * seg) as u64 };
    ((start + rel) % q as u64) as usize
}

/// The next 128 addresses: G(0, G(0, input)) after counting `input[6]` up.
fn next_addresses(input: &mut Block, address: &mut Block, scratch: &mut [Block; 2]) {
    input[6] += 1;
    scratch[0] = *input;
    compress_into(scratch, address, false);
    scratch[0] = *address;
    compress_into(scratch, address, false);
}

/// `next = P(R) ^ R` (^ `next` when `with_xor`), with R in `scratch[0]`
/// (consumed); `scratch[1]` holds the copy.
fn compress_into(scratch: &mut [Block; 2], next: &mut Block, with_xor: bool) {
    let (r, tmp) = scratch.split_at_mut(1);
    let r = &mut r[0];
    let tmp = &mut tmp[0];
    *tmp = *r;
    if with_xor {
        for k in 0..WORDS {
            tmp[k] ^= next[k];
        }
    }
    for i in 0..8 {
        let b = 16 * i;
        permute(r, [b, b + 1, b + 2, b + 3, b + 4, b + 5, b + 6, b + 7, b + 8, b + 9, b + 10, b + 11, b + 12, b + 13, b + 14, b + 15]);
    }
    for j in 0..8 {
        let c = 2 * j;
        permute(r, [c, c + 1, c + 16, c + 17, c + 32, c + 33, c + 48, c + 49, c + 64, c + 65, c + 80, c + 81, c + 96, c + 97, c + 112, c + 113]);
    }
    for k in 0..WORDS {
        next[k] = tmp[k] ^ r[k];
    }
}

/// BLAKE2b's round without message words, with BlaMka's multiplication.
#[inline(always)]
fn permute(v: &mut Block, i: [usize; 16]) {
    gb(v, i[0], i[4], i[8], i[12]);
    gb(v, i[1], i[5], i[9], i[13]);
    gb(v, i[2], i[6], i[10], i[14]);
    gb(v, i[3], i[7], i[11], i[15]);
    gb(v, i[0], i[5], i[10], i[15]);
    gb(v, i[1], i[6], i[11], i[12]);
    gb(v, i[2], i[7], i[8], i[13]);
    gb(v, i[3], i[4], i[9], i[14]);
}

#[inline(always)]
fn bla(x: u64, y: u64) -> u64 {
    x.wrapping_add(y).wrapping_add(((x as u32 as u64) * (y as u32 as u64)).wrapping_mul(2))
}

#[inline(always)]
fn gb(v: &mut Block, a: usize, b: usize, c: usize, d: usize) {
    v[a] = bla(v[a], v[b]);
    v[d] = (v[d] ^ v[a]).rotate_right(32);
    v[c] = bla(v[c], v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(24);
    v[a] = bla(v[a], v[b]);
    v[d] = (v[d] ^ v[a]).rotate_right(16);
    v[c] = bla(v[c], v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(63);
}

/// H' (RFC 9106 §3.3): a hash of any length out of BLAKE2b.
fn h_prime(out: &mut [u8], parts: &[&[u8]]) -> Result<()> {
    let len = out.len();
    let mut first = Blake2b::new(len.min(64))?;
    first.update(&le32(len));
    for part in parts {
        first.update(part);
    }
    if len <= 64 {
        return first.finalize_into(out);
    }
    let r = len.div_ceil(32) - 2;
    let mut v = Zeroizing::new([0u8; 64]);
    first.finalize_into(&mut v[..])?;
    out[..32].copy_from_slice(&v[..32]);
    for i in 1..r {
        let mut h = Blake2b::new(64)?;
        h.update(&v[..]);
        let mut next = Zeroizing::new([0u8; 64]);
        h.finalize_into(&mut next[..])?;
        *v = *next;
        out[32 * i..32 * i + 32].copy_from_slice(&v[..32]);
    }
    let mut h = Blake2b::new(len - 32 * r)?;
    h.update(&v[..]);
    h.finalize_into(&mut out[32 * r..])
}

fn load_block(block: &mut Block, bytes: &[u8]) {
    for (k, w) in block.iter_mut().enumerate() {
        let mut b = [0u8; 8];
        b.copy_from_slice(&bytes[8 * k..8 * k + 8]);
        *w = u64::from_le_bytes(b);
        b.zeroize();
    }
}

fn store_block(bytes: &mut [u8], block: &Block) {
    for (k, w) in block.iter().enumerate() {
        bytes[8 * k..8 * k + 8].copy_from_slice(&w.to_le_bytes());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::{hex, hex_decode};

    fn rows() -> Vec<serde_json::Value> {
        let file: serde_json::Value = serde_json::from_str(include_str!("argon2id_vectors.json")).unwrap();
        file["vectors"].as_array().unwrap().clone()
    }

    fn run(row: &serde_json::Value, mutant: Mutant) -> String {
        let b = |k: &str| hex_decode(row[k].as_str().unwrap()).unwrap();
        let n = |k: &str| row[k].as_u64().unwrap() as u32;
        let params = Params { m_kib: n("m"), t: n("t"), p: n("p") };
        hex(&hash(&b("passwordHex"), &b("saltHex"), &b("secretHex"), &b("adHex"), params, n("tagLen") as usize, mutant).unwrap())
    }

    fn rfc() -> serde_json::Value {
        rows().into_iter().find(|r| r["set"] == "rfc9106-5.3").unwrap()
    }

    #[test]
    fn rfc9106_section_5_3() {
        let row = rfc();
        assert_eq!(run(&row, Mutant::None), "0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659");
        assert_eq!(row["tagHex"], "0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659");
    }

    /// The C reference's values at our two sets (5356c).
    #[test]
    fn reference_values_at_our_sets() {
        let ours: Vec<_> = rows().into_iter().filter(|r| r["set"] == "default" || r["set"] == "fallback").collect();
        assert_eq!(ours.len(), 6);
        for row in &ours {
            assert_eq!(run(row, Mutant::None), row["tagHex"].as_str().unwrap(), "{}", row["set"]);
        }
    }

    /// Each mutant turns the RFC vector red, and one set of ours too.
    #[test]
    fn mutants_turn_red() {
        let row = rfc();
        let ours = rows().into_iter().find(|r| r["set"] == "fallback").unwrap();
        for mutant in [Mutant::IndexZero, Mutant::OnePassFewer] {
            assert_ne!(run(&row, mutant), row["tagHex"].as_str().unwrap(), "{mutant:?}");
            assert_ne!(run(&ours, mutant), ours["tagHex"].as_str().unwrap(), "{mutant:?}");
        }
    }

    #[test]
    fn records() {
        let r = KdfRecord::fresh(DEFAULT).unwrap();
        assert_eq!((r.alg.as_str(), r.v, r.m, r.t, r.p), ("argon2id", 0x13, 65536, 3, 4));
        assert_eq!(b64url_decode(&r.salt).unwrap().len(), SALT_LEN);
        assert_ne!(KdfRecord::fresh(DEFAULT).unwrap().salt, r.salt);
        let f = KdfRecord::fresh(FALLBACK).unwrap();
        assert_eq!((f.m, f.t, f.p), (32768, 4, 4));
        assert!(KdfRecord::fresh(Params { m_kib: 1024, t: 1, p: 1 }).is_err());
        // The JSON form is exactly the six fields.
        let j = serde_json::to_value(&r).unwrap();
        let mut keys: Vec<_> = j.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(keys, ["alg", "m", "p", "salt", "t", "v"]);
        // A record derives what the raw call at its set gives.
        let row = rows().into_iter().find(|r| r["set"] == "fallback" && r["tagLen"] == 32 && r["secretHex"] == "").unwrap();
        let rec = KdfRecord { alg: ALG.into(), v: VERSION, m: 32768, t: 4, p: 4, salt: b64url(&hex_decode(row["saltHex"].as_str().unwrap()).unwrap()) };
        let pw = hex_decode(row["passwordHex"].as_str().unwrap()).unwrap();
        assert_eq!(hex(&rec.derive(&pw, 32).unwrap()), row["tagHex"].as_str().unwrap());
    }

    /// Attacks on a stored record: every weakened or foreign form is refused
    /// before any memory is touched.
    #[test]
    fn hostile_records_refused() {
        let good = KdfRecord::fresh(DEFAULT).unwrap();
        let bad = |f: &dyn Fn(&mut KdfRecord)| {
            let mut r = good.clone();
            f(&mut r);
            r
        };
        let cases = [
            bad(&|r| r.alg = "argon2i".into()),
            bad(&|r| r.alg = "Argon2id".into()),
            bad(&|r| r.v = 0x10),
            bad(&|r| r.m = 8),
            bad(&|r| r.m = 65535),
            bad(&|r| r.t = 1),
            bad(&|r| r.t = 2),
            bad(&|r| r.p = 1),
            bad(&|r| r.m = u32::MAX),
            bad(&|r| (r.m, r.t) = (32768, 3)),
            bad(&|r| r.salt = String::new()),
            bad(&|r| r.salt = b64url(&[7u8; 8])),
            bad(&|r| r.salt = b64url(&[7u8; 65])),
            bad(&|r| r.salt = "not base64!".into()),
        ];
        for r in &cases {
            assert!(r.checked().is_err(), "{r:?}");
            assert!(r.derive(b"x", 32).is_err(), "{r:?}");
        }
        assert!(good.checked().is_ok());
        // A record with a field missing does not parse.
        let mut j = serde_json::to_value(&good).unwrap();
        j.as_object_mut().unwrap().remove("salt");
        assert!(serde_json::from_value::<KdfRecord>(j).is_err());
    }

    #[test]
    fn raw_refusals() {
        let p = Params { m_kib: 32, t: 3, p: 4 };
        assert!(argon2id(b"", &[0u8; 7], &[], &[], p, 32).is_err());
        assert!(argon2id(b"", &[0u8; 8], &[], &[], p, 3).is_err());
        assert!(argon2id(b"", &[0u8; 8], &[], &[], p, 1025).is_err());
        assert!(argon2id(b"", &[0u8; 8], &[], &[], Params { m_kib: 31, t: 3, p: 4 }, 32).is_err());
        assert!(argon2id(b"", &[0u8; 8], &[], &[], Params { m_kib: 32, t: 0, p: 4 }, 32).is_err());
        assert!(argon2id(b"", &[0u8; 8], &[], &[], Params { m_kib: 32, t: 3, p: 0 }, 32).is_err());
        assert!(argon2id(b"", &[0u8; 8], &[], &[], Params { m_kib: M_MAX_KIB + 1, t: 1, p: 1 }, 32).is_err());
        assert!(argon2id(b"", &[0u8; 8], &[], &[], p, 4).is_ok());
    }

    /// Every input reaches the tag: one changed byte anywhere changes it.
    #[test]
    fn every_input_counts() {
        let p = Params { m_kib: 64, t: 1, p: 2 };
        let base = hex(&argon2id(b"pw", b"saltsalt", b"k", b"x", p, 32).unwrap());
        let others = [
            argon2id(b"pW", b"saltsalt", b"k", b"x", p, 32),
            argon2id(b"pw", b"saltsalT", b"k", b"x", p, 32),
            argon2id(b"pw", b"saltsalt", b"K", b"x", p, 32),
            argon2id(b"pw", b"saltsalt", b"k", b"X", p, 32),
            argon2id(b"pw", b"saltsalt", b"k", b"x", Params { m_kib: 72, t: 1, p: 2 }, 32),
            argon2id(b"pw", b"saltsalt", b"k", b"x", Params { m_kib: 64, t: 2, p: 2 }, 32),
            argon2id(b"pw", b"saltsalt", b"k", b"x", Params { m_kib: 64, t: 1, p: 1 }, 32),
        ];
        for o in others {
            assert_ne!(hex(&o.unwrap()), base);
        }
        // The tag length is part of H0, not a cut of a longer tag.
        let long = argon2id(b"pw", b"saltsalt", b"k", b"x", p, 64).unwrap();
        assert_ne!(hex(&long[..32]), base);
    }
}
