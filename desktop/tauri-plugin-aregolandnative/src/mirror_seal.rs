// Sealed native mirror on the desktop (2949bi, Aras 2949bh/2949bo).
//
// The Android half seals the IndexedDB mirror files (Signal identity/sessions,
// MLS state) with an AndroidKeyStore key (`MirrorSealKey.kt`). Here the same for
// Windows: DPAPI (`CryptProtectData`, user scope). The key behind it belongs to
// the Windows user profile — a copy of the app's data folder on another PC, or
// under another Windows account, opens nothing. No prompt (no Windows Hello):
// the mirror is opened at app start, also when the app starts in the background,
// and a question there could not be answered.
//
// Linux has no key store without a further library — there the commands answer
// `mirror_seal_unavailable` and the app keeps NO mirror at all (3406, card
// 0.13): never the plaintext, and a file from before is removed.
//
// Error texts the app reads (`storage-mirror-boot.ts`, `idb-mirror.ts`):
//   `mirror_key_gone`         — this blob will never open here (other user,
//                                profile reset): the app drops the file.
//   `mirror_seal_unavailable` — no key store on this system.
//   anything else             — not now; the app keeps the file.

/// Fixed extra input to DPAPI: another program of the same Windows user needs
/// this value too, it cannot just hand any blob to DPAPI and read ours.
#[cfg(windows)]
const ENTROPY: &[u8] = b"aregoland/mirror-seal/v1";

pub fn seal(data_b64: &str) -> Result<String, String> {
    let plain = b64_decode(data_b64).ok_or_else(|| "mirror_seal_bad_input".to_string())?;
    seal_bytes(&plain).map(|b| b64_encode(&b))
}

pub fn open(data_b64: &str) -> Result<String, String> {
    let blob = b64_decode(data_b64).ok_or_else(|| "mirror_key_gone".to_string())?;
    open_bytes(&blob).map(|b| b64_encode(&b))
}

#[cfg(windows)]
fn seal_bytes(plain: &[u8]) -> Result<Vec<u8>, String> {
    win::protect(plain).map_err(|code| format!("mirror_seal_failed: {code:#x}"))
}

#[cfg(windows)]
fn open_bytes(blob: &[u8]) -> Result<Vec<u8>, String> {
    win::unprotect(blob).map_err(|code| {
        // Bad data / a key of another user or profile: it never opens here.
        // NTE_BAD_DATA 0x80090005, NTE_BAD_KEY_STATE 0x8009000B, ERROR_INVALID_DATA 13.
        if matches!(code, 0x8009_0005 | 0x8009_000B | 13) {
            "mirror_key_gone".to_string()
        } else {
            format!("mirror_open_failed: {code:#x}")
        }
    })
}

#[cfg(not(windows))]
fn seal_bytes(_plain: &[u8]) -> Result<Vec<u8>, String> {
    Err("mirror_seal_unavailable".into())
}

#[cfg(not(windows))]
fn open_bytes(_blob: &[u8]) -> Result<Vec<u8>, String> {
    Err("mirror_seal_unavailable".into())
}

#[cfg(windows)]
mod win {
    use super::ENTROPY;
    use windows_sys::Win32::Foundation::{GetLastError, LocalFree};
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    fn blob_of(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB { cbData: bytes.len() as u32, pbData: bytes.as_ptr() as *mut u8 }
    }

    /// Copies DPAPI's output and frees it (it is allocated with LocalAlloc).
    unsafe fn take(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData as _);
        v
    }

    pub fn protect(plain: &[u8]) -> Result<Vec<u8>, u32> {
        let input = blob_of(plain);
        let entropy = blob_of(ENTROPY);
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        // SAFETY: input/entropy point at live slices for the call; `out` is
        // filled by DPAPI and freed in `take`.
        let ok = unsafe {
            CryptProtectData(
                &input, std::ptr::null(), &entropy, std::ptr::null(), std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN, &mut out,
            )
        };
        if ok == 0 {
            return Err(unsafe { GetLastError() });
        }
        Ok(unsafe { take(out) })
    }

    pub fn unprotect(blob: &[u8]) -> Result<Vec<u8>, u32> {
        let input = blob_of(blob);
        let entropy = blob_of(ENTROPY);
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        // SAFETY: as in `protect`.
        let ok = unsafe {
            CryptUnprotectData(
                &input, std::ptr::null_mut(), &entropy, std::ptr::null(), std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN, &mut out,
            )
        };
        if ok == 0 {
            return Err(unsafe { GetLastError() });
        }
        Ok(unsafe { take(out) })
    }
}

// ── Base64 (standard alphabet, padded) — a few lines instead of a crate ──────

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn b64_encode(data: &[u8]) -> String {
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(B64[(n >> 18) as usize & 63] as char);
        out.push(B64[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { B64[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { B64[n as usize & 63] as char } else { '=' });
    }
    out
}

pub fn b64_decode(s: &str) -> Option<Vec<u8>> {
    fn val(c: u8) -> Option<u32> {
        match c {
            b'A'..=b'Z' => Some((c - b'A') as u32),
            b'a'..=b'z' => Some((c - b'a' + 26) as u32),
            b'0'..=b'9' => Some((c - b'0' + 52) as u32),
            b'+' | b'-' => Some(62),
            b'/' | b'_' => Some(63),
            _ => None,
        }
    }
    let clean: Vec<u8> = s.bytes().filter(|c| !c.is_ascii_whitespace() && *c != b'=').collect();
    if clean.len() % 4 == 1 {
        return None;
    }
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    for chunk in clean.chunks(4) {
        let mut n: u32 = 0;
        for (i, &c) in chunk.iter().enumerate() {
            n |= val(c)? << (18 - 6 * i as u32);
        }
        out.push((n >> 16) as u8);
        if chunk.len() > 2 {
            out.push((n >> 8) as u8);
        }
        if chunk.len() > 3 {
            out.push(n as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_round_trip() {
        for len in 0..40usize {
            let data: Vec<u8> = (0..len as u8).map(|i| i.wrapping_mul(37).wrapping_add(11)).collect();
            assert_eq!(b64_decode(&b64_encode(&data)).as_deref(), Some(&data[..]));
        }
        assert_eq!(b64_encode(b"Man"), "TWFu");
        assert_eq!(b64_encode(b"Ma"), "TWE=");
        assert_eq!(b64_decode("TWE="), Some(b"Ma".to_vec()));
        assert_eq!(b64_decode("T"), None);
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_round_trip_and_tamper() {
        let sealed = seal(&b64_encode(b"session secret")).expect("seal");
        assert!(!sealed.contains("c2Vzc2lvbiBzZWNyZXQ"), "plaintext must not show");
        assert_eq!(b64_decode(&open(&sealed).expect("open")).unwrap(), b"session secret");
        let mut raw = b64_decode(&sealed).unwrap();
        let last = raw.len() - 1;
        raw[last] ^= 0xff;
        assert_eq!(open(&b64_encode(&raw)).unwrap_err(), "mirror_key_gone");
    }

    #[cfg(not(windows))]
    #[test]
    fn unavailable_without_windows() {
        assert_eq!(seal(&b64_encode(b"x")).unwrap_err(), "mirror_seal_unavailable");
        assert_eq!(open(&b64_encode(b"x")).unwrap_err(), "mirror_seal_unavailable");
    }
}
