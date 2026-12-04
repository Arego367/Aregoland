//! The recovery key, form v:2 (5356n; CEO 5356e on 5148w): ONE secret of 7
//! words from our own German list of 2048 (`recovery_words_de.txt`), 77 bits.
//! The QR code carries the same 7 numbers, so „Lieber als Wörter“ / „Lieber
//! als QR-Code“ only changes the display.
//!
//! * **Packed form**: the 7 numbers of 11 bits, big-endian, in 10 bytes (the
//!   last 3 bits zero). Everything else is made from these 10 bytes, so the
//!   words' language never matters to the key.
//! * **QR text**: `ARK1` + base32 (RFC 4648, no padding) of the packed form
//!   and a 2-byte checksum `SHA-256("aregoland/recovery-qr/v1" ‖ packed)` —
//!   24 characters, all in the QR alphanumeric set. A misread code is refused,
//!   never turned into another key.
//! * **Words typed back**: any separators, any case; a word is known by its
//!   first 4 letters (every word of the list differs in them), a word of 3
//!   letters must be whole. Exactly 7.
//! * **Key pair**: `seed = Argon2id(record, "aregoland/recovery-words/v1" ‖
//!   packed)` (the record `{alg, v, m, t, p, salt}` lies with the account), the
//!   P-256 private key = the first valid `SHA-256("aregoland/recovery-key/v1"
//!   ‖ i ‖ seed)`, i = 0, 1, …. Devices and our server keep only the public
//!   half.
//! * **Fingerprint v:2**: `SHA-256("aregoland/recovery-pub/v1" ‖ public key
//!   raw 65 bytes)`, hex — what stands where the unstretched proof
//!   fingerprint stood (5148w b). Guessing it costs one Argon2id per guess.

use std::sync::OnceLock;

use zeroize::{Zeroize, Zeroizing};

use crate::crypto::argon2::KdfRecord;
use crate::crypto::{hex, random, sha256, CryptoError, P256Public, P256Secret, Result};

/// The words of the list, sorted; line i is number i.
const LIST: &str = include_str!("recovery_words_de.txt");
pub const WORD_COUNT: usize = 7;
const PACKED_LEN: usize = 10;
const QR_PREFIX: &str = "ARK1";
const B32: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/// The 2048 words.
pub fn word_list() -> &'static [&'static str] {
    static WORDS: OnceLock<Vec<&'static str>> = OnceLock::new();
    WORDS.get_or_init(|| LIST.lines().filter(|l| !l.is_empty()).collect())
}

/// The secret: 7 numbers below 2048, held packed and zeroed on drop.
pub struct RecoveryWords {
    packed: Zeroizing<[u8; PACKED_LEN]>,
}

impl std::fmt::Debug for RecoveryWords {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("RecoveryWords(…)")
    }
}

fn pack(numbers: &[u16; WORD_COUNT]) -> Zeroizing<[u8; PACKED_LEN]> {
    let mut acc: u128 = 0;
    for &n in numbers {
        acc = (acc << 11) | (n as u128 & 0x7ff);
    }
    acc <<= 3;
    let all = acc.to_be_bytes();
    let mut out = Zeroizing::new([0u8; PACKED_LEN]);
    out.copy_from_slice(&all[16 - PACKED_LEN..]);
    acc.zeroize();
    out
}

fn checksum(packed: &[u8]) -> [u8; 2] {
    let h = sha256(&[b"aregoland/recovery-qr/v1", packed]);
    [h[0], h[1]]
}

impl RecoveryWords {
    /// 77 fresh random bits.
    pub fn generate() -> Result<Self> {
        let mut bytes = Zeroizing::new(random::<PACKED_LEN>()?);
        bytes[PACKED_LEN - 1] &= 0xf8;
        Ok(RecoveryWords { packed: bytes })
    }

    pub fn from_numbers(numbers: [u16; WORD_COUNT]) -> Result<Self> {
        if numbers.iter().any(|&n| n as usize >= word_list().len()) {
            return Err(CryptoError::Input("recovery: word number"));
        }
        Ok(RecoveryWords { packed: pack(&numbers) })
    }

    fn from_packed(bytes: &[u8]) -> Result<Self> {
        if bytes.len() != PACKED_LEN || bytes[PACKED_LEN - 1] & 0x07 != 0 {
            return Err(CryptoError::Input("recovery: packed form"));
        }
        let mut p = Zeroizing::new([0u8; PACKED_LEN]);
        p.copy_from_slice(bytes);
        Ok(RecoveryWords { packed: p })
    }

    pub fn numbers(&self) -> [u16; WORD_COUNT] {
        let mut all = [0u8; 16];
        all[16 - PACKED_LEN..].copy_from_slice(&self.packed[..]);
        let mut acc = u128::from_be_bytes(all) >> 3;
        all.zeroize();
        let mut out = [0u16; WORD_COUNT];
        for i in (0..WORD_COUNT).rev() {
            out[i] = (acc & 0x7ff) as u16;
            acc >>= 11;
        }
        out
    }

    pub fn words(&self) -> [&'static str; WORD_COUNT] {
        let list = word_list();
        self.numbers().map(|n| list[n as usize])
    }

    /// The QR code's text.
    pub fn qr_text(&self) -> String {
        let mut bytes = Zeroizing::new([0u8; PACKED_LEN + 2]);
        bytes[..PACKED_LEN].copy_from_slice(&self.packed[..]);
        bytes[PACKED_LEN..].copy_from_slice(&checksum(&self.packed[..]));
        format!("{QR_PREFIX}{}", base32(&bytes[..]))
    }

    /// A QR code's text read back; a wrong prefix, letter, length or checksum
    /// is refused.
    pub fn parse_qr(text: &str) -> Result<Self> {
        let body = text.trim().strip_prefix(QR_PREFIX).ok_or(CryptoError::Input("recovery: not a recovery code"))?;
        let bytes = Zeroizing::new(base32_decode(body)?);
        if bytes.len() != PACKED_LEN + 2 {
            return Err(CryptoError::Input("recovery: code length"));
        }
        if checksum(&bytes[..PACKED_LEN]) != bytes[PACKED_LEN..] {
            return Err(CryptoError::Input("recovery: code checksum"));
        }
        Self::from_packed(&bytes[..PACKED_LEN])
    }

    /// The 7 words as typed: any separators and case; 4 letters name a word.
    pub fn parse_words(text: &str) -> Result<Self> {
        let list = word_list();
        let mut numbers = [0u16; WORD_COUNT];
        let mut count = 0;
        for token in text.split(|c: char| !c.is_alphabetic()).filter(|t| !t.is_empty()) {
            if count == WORD_COUNT {
                return Err(CryptoError::Input("recovery: more than 7 words"));
            }
            let t = token.to_lowercase();
            let found = if t.chars().count() >= 4 {
                let head: String = t.chars().take(4).collect();
                list.iter().position(|w| w.starts_with(head.as_str()))
            } else {
                list.iter().position(|w| *w == t)
            };
            numbers[count] = found.ok_or(CryptoError::Input("recovery: unknown word"))? as u16;
            count += 1;
        }
        if count != WORD_COUNT {
            return Err(CryptoError::Input("recovery: fewer than 7 words"));
        }
        let out = Self::from_numbers(numbers);
        numbers.zeroize();
        out
    }

    /// Either form: a text starting with `ARK` is a QR code, else words.
    pub fn parse(text: &str) -> Result<Self> {
        if text.trim().to_ascii_uppercase().starts_with("ARK") {
            Self::parse_qr(&text.trim().to_ascii_uppercase())
        } else {
            Self::parse_words(text)
        }
    }

    /// The private key under the account's record (Argon2id at its set).
    pub fn key(&self, record: &KdfRecord) -> Result<P256Secret> {
        let mut input = Zeroizing::new(Vec::with_capacity(40));
        input.extend_from_slice(b"aregoland/recovery-words/v1");
        input.extend_from_slice(&self.packed[..]);
        let seed = record.derive(&input, 32)?;
        for i in 0u8..=255 {
            let mut d = sha256(&[b"aregoland/recovery-key/v1", &[i], &seed[..]]);
            let key = P256Secret::from_bytes(&d);
            d.zeroize();
            if let Ok(k) = key {
                return Ok(k);
            }
        }
        Err(CryptoError::Input("recovery: no key"))
    }
}

/// Fingerprint v:2 of a recovery public key.
pub fn fingerprint_v2(public: &P256Public) -> String {
    hex(&sha256(&[b"aregoland/recovery-pub/v1", &public.raw()]))
}

/// What an old recovery key signs for its successor (5356o): the
/// successor's fingerprint v:2 under its own domain.
pub fn renew_message(next_fp: &str) -> Vec<u8> {
    format!("aregoland/recovery-renew/v2|{next_fp}").into_bytes()
}

fn base32(bytes: &[u8]) -> String {
    let mut out = String::new();
    let (mut acc, mut bits) = (0u32, 0u32);
    for &b in bytes {
        acc = (acc << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(B32[((acc >> bits) & 31) as usize] as char);
        }
        acc &= (1 << bits) - 1;
    }
    if bits > 0 {
        out.push(B32[((acc << (5 - bits)) & 31) as usize] as char);
    }
    out
}

fn base32_decode(text: &str) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in text.bytes() {
        let v = B32.iter().position(|&x| x == c).ok_or(CryptoError::Input("recovery: code letter"))? as u32;
        acc = (acc << 5) | v;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
        acc &= (1 << bits) - 1;
    }
    if acc != 0 {
        return Err(CryptoError::Input("recovery: code padding"));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::argon2::{ALG, VERSION};
    use crate::crypto::b64url;

    #[test]
    fn the_list() {
        let list = word_list();
        assert_eq!(list.len(), 2048);
        let mut heads = std::collections::BTreeSet::new();
        for w in list {
            assert!((3..=8).contains(&w.len()) && w.bytes().all(|b| b.is_ascii_lowercase()), "{w}");
            assert!(heads.insert(&w[..w.len().min(4)]), "first letters twice: {w}");
        }
        assert!(list.windows(2).all(|p| p[0] < p[1]), "sorted and unique");
    }

    #[test]
    fn numbers_words_qr_round_trip() {
        for nums in [[0u16; 7], [2047; 7], [1, 2, 3, 4, 5, 6, 7], [2047, 0, 1024, 513, 77, 1999, 8]] {
            let w = RecoveryWords::from_numbers(nums).unwrap();
            assert_eq!(w.numbers(), nums);
            let qr = w.qr_text();
            assert_eq!(qr.len(), 24);
            assert!(qr.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit()));
            assert_eq!(RecoveryWords::parse_qr(&qr).unwrap().numbers(), nums);
            assert_eq!(RecoveryWords::parse(&qr.to_lowercase()).unwrap().numbers(), nums);
            let text = w.words().join(" ");
            assert_eq!(RecoveryWords::parse_words(&text).unwrap().numbers(), nums);
            assert_eq!(RecoveryWords::parse(&text).unwrap().numbers(), nums);
        }
        assert!(RecoveryWords::from_numbers([2048, 0, 0, 0, 0, 0, 0]).is_err());
        let g = RecoveryWords::generate().unwrap();
        assert!(g.numbers().iter().all(|&n| n < 2048));
        assert_ne!(RecoveryWords::generate().unwrap().numbers(), g.numbers());
    }

    #[test]
    fn typing_is_forgiving_but_exact() {
        let w = RecoveryWords::from_numbers([1, 2, 3, 4, 5, 6, 7]).unwrap();
        let words = w.words();
        let heads: Vec<String> = words.iter().map(|x| if x.len() >= 4 { x[..4].to_uppercase() } else { x.to_string() }).collect();
        let typed = format!("1. {}, 2. {} - {}\n{}; {} {}  {}", heads[0], heads[1], heads[2], heads[3], heads[4], heads[5], heads[6]);
        assert_eq!(RecoveryWords::parse_words(&typed).unwrap().numbers(), w.numbers());
        assert!(RecoveryWords::parse_words(&words[..6].join(" ")).is_err());
        assert!(RecoveryWords::parse_words(&format!("{} {}", words.join(" "), words[0])).is_err());
        assert!(RecoveryWords::parse_words("xqzw xqzw xqzw xqzw xqzw xqzw xqzw").is_err());
    }

    #[test]
    fn a_misread_code_is_refused() {
        let qr = RecoveryWords::from_numbers([5, 900, 33, 1500, 2, 2047, 64]).unwrap().qr_text();
        for i in 4..qr.len() {
            let mut b = qr.clone().into_bytes();
            b[i] = if b[i] == b'A' { b'B' } else { b'A' };
            let bad = String::from_utf8(b).unwrap();
            assert!(RecoveryWords::parse_qr(&bad).is_err(), "{bad}");
        }
        assert!(RecoveryWords::parse_qr(&qr[..23]).is_err());
        assert!(RecoveryWords::parse_qr(&format!("{qr}A")).is_err());
        assert!(RecoveryWords::parse_qr(&qr.replace("ARK1", "ARK2")).is_err());
        assert!(RecoveryWords::parse_qr("ARK1!!!!").is_err());
    }

    #[test]
    fn key_pair_and_fingerprint() {
        let rec = KdfRecord { alg: ALG.into(), v: VERSION, m: 32768, t: 4, p: 4, salt: b64url(&[9u8; 16]) };
        let w = RecoveryWords::from_numbers([10, 20, 30, 40, 50, 60, 70]).unwrap();
        let k1 = w.key(&rec).unwrap().public();
        let k2 = RecoveryWords::parse(&w.qr_text()).unwrap().key(&rec).unwrap().public();
        assert_eq!(k1, k2);
        let fp = fingerprint_v2(&k1);
        assert_eq!(fp.len(), 64);
        let other = RecoveryWords::from_numbers([10, 20, 30, 40, 50, 60, 71]).unwrap().key(&rec).unwrap().public();
        assert_ne!(fingerprint_v2(&other), fp);
        let rec2 = KdfRecord { salt: b64url(&[8u8; 16]), ..rec.clone() };
        assert_ne!(w.key(&rec2).unwrap().public(), k1);
        let weak = KdfRecord { m: 8, t: 1, p: 1, ..rec };
        assert!(w.key(&weak).is_err());
    }
}
