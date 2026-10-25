//! The running 2FA code of a vault entry (card 13 13.3, card 0 0.1.99; web
//! `src/app/components/OneTimeCode.tsx` through `lib/passwords/otp-code.ts`):
//! HOTP (RFC 4226) and TOTP (RFC 6238) over the key as the vault stores it
//! (base32, RFC 4648), and the seconds until the code changes.
//!
//! The browser extension keeps its own pure TypeScript copy (`totp.ts`,
//! `base32.ts`; it must not load the core, cover 3724). `passwords.json` →
//! `otp` is written from that copy and `core/tests/vectors_passwords.rs` holds
//! this module to it, RFC vectors included.
//!
//! SHA-1 is written out here: the core carries no SHA-1 crate in the web
//! module, and HOTP needs nothing but the compression function and HMAC
//! (RFC 2104). SHA-256 and SHA-512 come from `sha2`.

use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Sha256, Sha512};

use crate::jsv::jv::Jv;
use crate::jsv::text::js_space;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// `{"q": "code", "secret": <JSON text of the stored key>, "at": ms,
/// "algorithm": "SHA1"|"SHA256"|"SHA512", "digits": n, "period": s}`.
#[derive(Debug, Clone)]
pub enum OtpQuery {
    Code { secret: String, at: f64, algorithm: Algorithm, digits: u32, period: f64 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Algorithm {
    Sha1,
    Sha256,
    Sha512,
}

impl OtpQuery {
    pub fn from_json(v: Value) -> Result<OtpQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "otp query")?;
        match q.as_str() {
            "code" => {
                let secret = m.string("secret")?;
                let at = m.number("at")?;
                let algorithm = match m.string("algorithm")?.as_str() {
                    "SHA1" => Algorithm::Sha1,
                    "SHA256" => Algorithm::Sha256,
                    "SHA512" => Algorithm::Sha512,
                    other => return Err(format!("otp query: no algorithm {other:?}")),
                };
                let digits = m.number("digits")?;
                // 10 ** digits stays exact and the code a whole number only for these.
                if digits.fract() != 0.0 || !(1.0..=10.0).contains(&digits) {
                    return Err(format!("otp query: digits {digits}"));
                }
                let period = m.number("period")?;
                if period.is_nan() || period <= 0.0 {
                    return Err(format!("otp query: period {period}"));
                }
                m.done()?;
                Ok(OtpQuery::Code { secret, at, algorithm, digits: digits as u32, period })
            }
            other => Err(format!("otp query: unknown variant `{other}`")),
        }
    }
}

/// The answer: `null` when the key is no base32 or holds no byte (the web
/// shows no code then), else `{"code", "left"}`.
pub fn query(q: OtpQuery) -> Result<Value, CoreError> {
    match q {
        OtpQuery::Code { secret, at, algorithm, digits, period } => {
            let secret = match Jv::parse(&secret) {
                Some(Jv::Str(s)) => s,
                _ => return Err(CoreError::Format("otp query: the key is no JSON string".into())),
            };
            let Some(key) = base32_decode(&secret).filter(|k| !k.is_empty()) else { return Ok(Value::Null) };
            let code = hotp(&key, totp_counter(at, period), digits, algorithm);
            Ok(json!({ "code": code, "left": crate::jsv::jv::num_value(seconds_left(at, period)) }))
        }
    }
}

// ── base32 (RFC 4648) ───────────────────────────────────────────────────────

const ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/// `normalizeBase32`: white space and hyphens out (a key typed off a screen
/// arrives in groups of four), the `=` padding off the end, upper case; any
/// other character outside the alphabet refuses the key (`None`) — a skipped
/// one would give another, silently wrong key.
pub fn normalize_base32(text: &[u16]) -> Option<String> {
    let kept: Vec<u16> = text.iter().copied().filter(|&u| !js_space(u) && u != u16::from(b'-')).collect();
    let end = kept.iter().rposition(|&u| u != u16::from(b'=')).map_or(0, |i| i + 1);
    let mut clean = String::with_capacity(end);
    for c in char::decode_utf16(kept[..end].iter().copied()) {
        clean.push_str(upper(c.ok()?)?);
    }
    (!clean.is_empty()).then_some(clean)
}

/// `ch.toUpperCase()` where it lands in the alphabet, `None` elsewhere (the
/// key is refused then either way). JavaScript's full mapping takes ten
/// characters outside ASCII into it — measured over every code point with
/// node: ß → SS, ı → I, ſ → S and the Latin ligatures ﬀ ﬁ ﬂ ﬃ ﬄ ﬅ ﬆ. Written
/// out instead of Rust's `to_uppercase`, whose tables would add some 20 KB of
/// WebAssembly for nothing else.
fn upper(c: char) -> Option<&'static str> {
    const UP: [&str; 32] = [
        "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z", "2", "3", "4", "5",
        "6", "7",
    ];
    let b = c.to_ascii_uppercase();
    if let Some(i) = ALPHABET.iter().position(|&a| char::from(a) == b) {
        return Some(UP[i]);
    }
    Some(match c {
        '\u{df}' => "SS",
        '\u{131}' => "I",
        '\u{17f}' => "S",
        '\u{fb00}' => "FF",
        '\u{fb01}' => "FI",
        '\u{fb02}' => "FL",
        '\u{fb03}' => "FFI",
        '\u{fb04}' => "FFL",
        '\u{fb05}' | '\u{fb06}' => "ST",
        _ => return None,
    })
}

/// `base32Decode`: the key's bytes, `None` when it is refused.
pub fn base32_decode(text: &[u16]) -> Option<Vec<u8>> {
    let clean = normalize_base32(text)?;
    let mut out = Vec::with_capacity(clean.len() * 5 / 8);
    let (mut acc, mut bits) = (0u32, 0u32);
    for b in clean.bytes() {
        let v = ALPHABET.iter().position(|&a| a == b).expect("checked above") as u32;
        acc = (acc << 5) | v;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

// ── HOTP / TOTP ─────────────────────────────────────────────────────────────

/// JavaScript's ToUint32 (`DataView.setUint32`, `>>> 0`).
fn to_uint32(n: f64) -> u32 {
    if !n.is_finite() {
        return 0;
    }
    n.trunc().rem_euclid(4_294_967_296.0) as u32
}

/// The 8-byte big-endian counter, split as the web splits it.
fn counter_bytes(counter: f64) -> [u8; 8] {
    let mut out = [0u8; 8];
    out[..4].copy_from_slice(&to_uint32((counter / 4_294_967_296.0).floor()).to_be_bytes());
    out[4..].copy_from_slice(&to_uint32(counter).to_be_bytes());
    out
}

/// RFC 4226 HOTP: the code for one counter value, zero-padded to `digits`.
pub fn hotp(secret: &[u8], counter: f64, digits: u32, algorithm: Algorithm) -> String {
    let msg = counter_bytes(counter);
    let mac: Vec<u8> = match algorithm {
        Algorithm::Sha1 => hmac_sha1(secret, &msg).to_vec(),
        Algorithm::Sha256 => {
            let mut m = <Hmac<Sha256> as Mac>::new_from_slice(secret).expect("HMAC takes any key length");
            m.update(&msg);
            m.finalize().into_bytes().to_vec()
        }
        Algorithm::Sha512 => {
            let mut m = <Hmac<Sha512> as Mac>::new_from_slice(secret).expect("HMAC takes any key length");
            m.update(&msg);
            m.finalize().into_bytes().to_vec()
        }
    };
    // Dynamic truncation (RFC 4226 5.3).
    let offset = (mac[mac.len() - 1] & 0x0f) as usize;
    let binary = (u32::from(mac[offset] & 0x7f) << 24) | (u32::from(mac[offset + 1]) << 16) | (u32::from(mac[offset + 2]) << 8) | u32::from(mac[offset + 3]);
    let code = u64::from(binary) % 10u64.pow(digits);
    format!("{code:0width$}", width = digits as usize)
}

/// The time step a moment falls into (`Math.floor(ms / 1000 / period)`).
pub fn totp_counter(at_ms: f64, period: f64) -> f64 {
    (at_ms / 1000.0 / period).floor()
}

/// Seconds until the code shown at `at_ms` changes (1…period).
pub fn seconds_left(at_ms: f64, period: f64) -> f64 {
    period - (at_ms / 1000.0).floor() % period
}

/// RFC 6238 TOTP: the code valid at `at_ms`.
pub fn totp(secret: &[u8], at_ms: f64, digits: u32, period: f64, algorithm: Algorithm) -> String {
    hotp(secret, totp_counter(at_ms, period), digits, algorithm)
}

// ── SHA-1 (FIPS 180-4) and HMAC-SHA-1 (RFC 2104) ────────────────────────────

pub fn sha1(parts: &[&[u8]]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x6745_2301, 0xEFCD_AB89, 0x98BA_DCFE, 0x1032_5476, 0xC3D2_E1F0];
    let len: usize = parts.iter().map(|p| p.len()).sum();
    let mut data = Vec::with_capacity(len + 72);
    for p in parts {
        data.extend_from_slice(p);
    }
    data.push(0x80);
    while data.len() % 64 != 56 {
        data.push(0);
    }
    data.extend_from_slice(&((len as u64) * 8).to_be_bytes());
    for block in data.chunks_exact(64) {
        let mut w = [0u32; 80];
        for (i, word) in block.chunks_exact(4).enumerate() {
            w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let [mut a, mut b, mut c, mut d, mut e] = h;
        for (i, wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | (!b & d), 0x5A82_7999),
                20..=39 => (b ^ c ^ d, 0x6ED9_EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1B_BCDC),
                _ => (b ^ c ^ d, 0xCA62_C1D6),
            };
            let t = a.rotate_left(5).wrapping_add(f).wrapping_add(e).wrapping_add(k).wrapping_add(*wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = t;
        }
        for (x, y) in h.iter_mut().zip([a, b, c, d, e]) {
            *x = x.wrapping_add(y);
        }
    }
    let mut out = [0u8; 20];
    for (i, x) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&x.to_be_bytes());
    }
    out
}

pub fn hmac_sha1(key: &[u8], msg: &[u8]) -> [u8; 20] {
    let mut k = [0u8; 64];
    if key.len() > 64 {
        k[..20].copy_from_slice(&sha1(&[key]));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    let opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    let inner = sha1(&[&ipad, msg]);
    sha1(&[&opad, &inner])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    #[test]
    fn sha1_fips_vectors() {
        assert_eq!(hex(&sha1(&[b"abc"])), "a9993e364706816aba3e25717850c26c9cd0d89d");
        assert_eq!(hex(&sha1(&[b""])), "da39a3ee5e6b4b0d3255bfef95601890afd80709");
        assert_eq!(
            hex(&sha1(&[b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"])),
            "84983e441c3bd26ebaae4aa1f95129e5e54670f1"
        );
        let million = vec![b'a'; 1_000_000];
        assert_eq!(hex(&sha1(&[&million])), "34aa973cd4c4daa4f61eeb2bdbad27316534016f");
    }

    #[test]
    fn hmac_sha1_rfc2202() {
        assert_eq!(hex(&hmac_sha1(&[0x0b; 20], b"Hi There")), "b617318655057264e28bc0b6fb378c8ef146be00");
        assert_eq!(hex(&hmac_sha1(b"Jefe", b"what do ya want for nothing?")), "effcdf6ae5eb2fa2d27416d5f184df9c259a7c79");
        // A key longer than the block is hashed first.
        assert_eq!(
            hex(&hmac_sha1(&[0xaa; 80], b"Test Using Larger Than Block-Size Key - Hash Key First")),
            "aa4ae5e15272d00e95705637ce8a3b55ed402112"
        );
    }
}
