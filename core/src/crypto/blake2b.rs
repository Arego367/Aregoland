//! BLAKE2b (RFC 7693), our own (5356b; CEO 5148ao, assessment 5148am): the
//! hash Argon2id is built on (`super::argon2`). No library — the core had no
//! BLAKE2 before, and the algorithm is small and frozen.
//!
//! Unkeyed and keyed, any output length 1–64. Checked against RFC 7693
//! Appendix A („abc") and the reference implementation's values over many
//! lengths (`blake2b_vectors.json`, written by CPython's `hashlib.blake2b`,
//! which is the BLAKE2 reference code — test time only, nothing of it ships).

use zeroize::Zeroize;

use super::{CryptoError, Result};

/// The longest digest and the longest key BLAKE2b takes.
pub const OUT_MAX: usize = 64;
pub const KEY_MAX: usize = 64;

const BLOCK: usize = 128;

const IV: [u64; 8] = [
    0x6a09e667f3bcc908,
    0xbb67ae8584caa73b,
    0x3c6ef372fe94f82b,
    0xa54ff53a5f1d36f1,
    0x510e527fade682d1,
    0x9b05688c2b3e6c1f,
    0x1f83d9abfb41bd6b,
    0x5be0cd19137e2179,
];

const SIGMA: [[usize; 16]; 10] = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
    [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
    [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
    [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
    [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
    [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
    [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
    [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
    [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

/// One BLAKE2b run: `new`/`keyed`, `update` as often as wanted, `finalize`.
/// The state and the buffered input are zeroed when it is dropped.
pub struct Blake2b {
    h: [u64; 8],
    /// Bytes compressed so far (the counter `t`, 128 bits).
    t: u128,
    buf: [u8; BLOCK],
    /// Bytes waiting in `buf`; a full buffer is compressed only when more
    /// input comes, because the last block carries the final flag.
    len: usize,
    out_len: usize,
}

impl Blake2b {
    /// An unkeyed hash with `out_len` bytes of output (1–64).
    pub fn new(out_len: usize) -> Result<Self> {
        Self::keyed(out_len, &[])
    }

    /// A keyed hash (MAC form, key 0–64 bytes; empty = unkeyed).
    pub fn keyed(out_len: usize, key: &[u8]) -> Result<Self> {
        if out_len == 0 || out_len > OUT_MAX {
            return Err(CryptoError::Input("blake2b: output length 1-64"));
        }
        if key.len() > KEY_MAX {
            return Err(CryptoError::Input("blake2b: key up to 64 bytes"));
        }
        let mut h = IV;
        h[0] ^= 0x0101_0000 ^ ((key.len() as u64) << 8) ^ out_len as u64;
        let mut s = Blake2b { h, t: 0, buf: [0u8; BLOCK], len: 0, out_len };
        if !key.is_empty() {
            // The key, zero-padded to a whole block, is the first block.
            s.buf[..key.len()].copy_from_slice(key);
            s.len = BLOCK;
        }
        Ok(s)
    }

    pub fn update(&mut self, mut data: &[u8]) {
        while !data.is_empty() {
            if self.len == BLOCK {
                self.t += BLOCK as u128;
                compress(&mut self.h, &self.buf, self.t, false);
                self.len = 0;
            }
            let take = (BLOCK - self.len).min(data.len());
            self.buf[self.len..self.len + take].copy_from_slice(&data[..take]);
            self.len += take;
            data = &data[take..];
        }
    }

    /// Writes the digest into `out`, which must be exactly `out_len` long.
    pub fn finalize_into(mut self, out: &mut [u8]) -> Result<()> {
        if out.len() != self.out_len {
            return Err(CryptoError::Input("blake2b: output buffer length"));
        }
        self.t += self.len as u128;
        self.buf[self.len..].fill(0);
        compress(&mut self.h, &self.buf, self.t, true);
        let mut full = [0u8; OUT_MAX];
        for (i, w) in self.h.iter().enumerate() {
            full[8 * i..8 * i + 8].copy_from_slice(&w.to_le_bytes());
        }
        out.copy_from_slice(&full[..self.out_len]);
        full.zeroize();
        Ok(())
    }
}

impl Drop for Blake2b {
    fn drop(&mut self) {
        self.h.zeroize();
        self.buf.zeroize();
    }
}

/// The whole hash in one call.
pub fn blake2b(out_len: usize, key: &[u8], data: &[u8]) -> Result<Vec<u8>> {
    let mut s = Blake2b::keyed(out_len, key)?;
    s.update(data);
    let mut out = vec![0u8; out_len];
    s.finalize_into(&mut out)?;
    Ok(out)
}

#[inline(always)]
fn g(v: &mut [u64; 16], a: usize, b: usize, c: usize, d: usize, x: u64, y: u64) {
    v[a] = v[a].wrapping_add(v[b]).wrapping_add(x);
    v[d] = (v[d] ^ v[a]).rotate_right(32);
    v[c] = v[c].wrapping_add(v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(24);
    v[a] = v[a].wrapping_add(v[b]).wrapping_add(y);
    v[d] = (v[d] ^ v[a]).rotate_right(16);
    v[c] = v[c].wrapping_add(v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(63);
}

/// The compression function F (RFC 7693 §3.2), 12 rounds.
fn compress(h: &mut [u64; 8], block: &[u8; BLOCK], t: u128, last: bool) {
    let mut m = [0u64; 16];
    for (i, w) in m.iter_mut().enumerate() {
        let mut b = [0u8; 8];
        b.copy_from_slice(&block[8 * i..8 * i + 8]);
        *w = u64::from_le_bytes(b);
    }
    let mut v = [0u64; 16];
    v[..8].copy_from_slice(h);
    v[8..].copy_from_slice(&IV);
    v[12] ^= t as u64;
    v[13] ^= (t >> 64) as u64;
    if last {
        v[14] = !v[14];
    }
    for r in 0..12 {
        let s = &SIGMA[r % 10];
        g(&mut v, 0, 4, 8, 12, m[s[0]], m[s[1]]);
        g(&mut v, 1, 5, 9, 13, m[s[2]], m[s[3]]);
        g(&mut v, 2, 6, 10, 14, m[s[4]], m[s[5]]);
        g(&mut v, 3, 7, 11, 15, m[s[6]], m[s[7]]);
        g(&mut v, 0, 5, 10, 15, m[s[8]], m[s[9]]);
        g(&mut v, 1, 6, 11, 12, m[s[10]], m[s[11]]);
        g(&mut v, 2, 7, 8, 13, m[s[12]], m[s[13]]);
        g(&mut v, 3, 4, 9, 14, m[s[14]], m[s[15]]);
    }
    for i in 0..8 {
        h[i] ^= v[i] ^ v[i + 8];
    }
    m.zeroize();
    v.zeroize();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::hex;

    #[test]
    fn rfc7693_appendix_a_abc() {
        let out = blake2b(64, &[], b"abc").unwrap();
        assert_eq!(
            hex(&out),
            "ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923"
        );
    }

    #[test]
    fn empty_input_unkeyed() {
        let out = blake2b(64, &[], b"").unwrap();
        assert_eq!(
            hex(&out),
            "786a02f742015903c6c6fd852552d272912f4740e15847618a86e217f71f5419d25e1031afee585313896444934eb04b903a685b1448b755d56f701afe9be2ce"
        );
    }

    /// The reference values over input lengths around the block edge, key
    /// lengths 0/1/32/64 and output lengths 1–64.
    #[test]
    fn reference_values() {
        let file: serde_json::Value = serde_json::from_str(include_str!("blake2b_vectors.json")).unwrap();
        let rows = file["vectors"].as_array().unwrap();
        assert!(rows.len() > 100);
        for row in rows {
            let data: Vec<u8> = (0..row["inLen"].as_u64().unwrap() as usize).map(|i| ((i * 7 + 3) & 255) as u8).collect();
            let key: Vec<u8> = (0..row["keyLen"].as_u64().unwrap() as usize).map(|i| i as u8).collect();
            let n = row["outLen"].as_u64().unwrap() as usize;
            assert_eq!(hex(&blake2b(n, &key, &data).unwrap()), row["outHex"].as_str().unwrap(), "{row}");
        }
    }

    /// Feeding in pieces of any size gives the one-call digest.
    #[test]
    fn pieces_equal_one_call() {
        let data: Vec<u8> = (0..1000u32).map(|i| (i * 31 + 7) as u8).collect();
        let whole = blake2b(64, b"key", &data).unwrap();
        for step in [1usize, 7, 127, 128, 129, 500] {
            let mut s = Blake2b::keyed(64, b"key").unwrap();
            for part in data.chunks(step) {
                s.update(part);
            }
            let mut out = [0u8; 64];
            s.finalize_into(&mut out).unwrap();
            assert_eq!(out.to_vec(), whole, "step {step}");
        }
    }

    #[test]
    fn refusals() {
        assert!(Blake2b::new(0).is_err());
        assert!(Blake2b::new(65).is_err());
        assert!(Blake2b::keyed(32, &[0u8; 65]).is_err());
        let s = Blake2b::new(32).unwrap();
        assert!(s.finalize_into(&mut [0u8; 31]).is_err());
    }
}
