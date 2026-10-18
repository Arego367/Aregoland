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
// Linux since 3406c (Aras 3406b/3406e): the Secret Service (the login keyring
// of GNOME/KDE) through libsecret, loaded at run time — no crate, and a system
// without libsecret or without a running keyring simply has no key store. The
// keyring holds ONE random 256-bit key (schema `eu.aregoland.mirror-seal`),
// created on first seal; the file is sealed with it by AES-256-GCM (`ring`,
// already in the build through rustls). Like DPAPI the key belongs to the
// user's login: the data folder copied to another machine or account opens
// nothing. Where there is no key store the commands answer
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

#[cfg(target_os = "linux")]
fn seal_bytes(plain: &[u8]) -> Result<Vec<u8>, String> {
    // Any keyring trouble at seal time reads as „no key store": the app then
    // writes no mirror and removes the old file — never the plaintext. The
    // state itself lives on in IndexedDB.
    let key = linux::key(true).map_err(|e| format!("mirror_seal_unavailable: {e}"))?;
    let key = key.ok_or_else(|| "mirror_seal_unavailable: no key".to_string())?;
    aead::seal(&key, plain)
}

#[cfg(target_os = "linux")]
fn open_bytes(blob: &[u8]) -> Result<Vec<u8>, String> {
    // A keyring that cannot be asked now is „not now" (the file stays); a
    // keyring that answers without our key never opens this file again.
    let key = linux::key(false).map_err(|e| format!("mirror_open_failed: {e}"))?;
    let key = key.ok_or_else(|| "mirror_key_gone".to_string())?;
    aead::open(&key, blob)
}

#[cfg(not(any(windows, target_os = "linux")))]
fn seal_bytes(_plain: &[u8]) -> Result<Vec<u8>, String> {
    Err("mirror_seal_unavailable".into())
}

#[cfg(not(any(windows, target_os = "linux")))]
fn open_bytes(_blob: &[u8]) -> Result<Vec<u8>, String> {
    Err("mirror_seal_unavailable".into())
}

/// AES-256-GCM with the keyring's key. Blob: `1 ‖ nonce(12) ‖ ciphertext+tag`.
/// Anything that does not open — other key, changed byte, other form — is
/// `mirror_key_gone`: it will never open here.
#[cfg(target_os = "linux")]
mod aead {
    use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};
    use ring::rand::{SecureRandom, SystemRandom};

    const FORM: u8 = 1;
    const AAD: &[u8] = b"aregoland/mirror-seal/v1";

    fn key_of(raw: &[u8]) -> Result<LessSafeKey, String> {
        UnboundKey::new(&AES_256_GCM, raw)
            .map(LessSafeKey::new)
            .map_err(|_| "mirror_seal_failed: key".to_string())
    }

    pub fn seal(raw: &[u8], plain: &[u8]) -> Result<Vec<u8>, String> {
        let key = key_of(raw)?;
        let mut nonce = [0u8; NONCE_LEN];
        SystemRandom::new().fill(&mut nonce).map_err(|_| "mirror_seal_failed: random".to_string())?;
        let mut body = plain.to_vec();
        key.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(AAD), &mut body)
            .map_err(|_| "mirror_seal_failed: seal".to_string())?;
        let mut out = Vec::with_capacity(1 + NONCE_LEN + body.len());
        out.push(FORM);
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&body);
        Ok(out)
    }

    pub fn open(raw: &[u8], blob: &[u8]) -> Result<Vec<u8>, String> {
        let gone = || "mirror_key_gone".to_string();
        if blob.len() < 1 + NONCE_LEN + AES_256_GCM.tag_len() || blob[0] != FORM {
            return Err(gone());
        }
        let key = key_of(raw).map_err(|_| gone())?;
        let nonce = Nonce::try_assume_unique_for_key(&blob[1..1 + NONCE_LEN]).map_err(|_| gone())?;
        let mut body = blob[1 + NONCE_LEN..].to_vec();
        let plain = key.open_in_place(nonce, Aad::from(AAD), &mut body).map_err(|_| gone())?;
        Ok(plain.to_vec())
    }

    pub fn new_key() -> Result<[u8; 32], String> {
        let mut k = [0u8; 32];
        SystemRandom::new().fill(&mut k).map_err(|_| "random".to_string())?;
        Ok(k)
    }
}

/// The key in the Secret Service, through libsecret loaded at run time.
#[cfg(target_os = "linux")]
mod linux {
    use super::{aead, b64_decode, b64_encode};
    use std::ffi::{c_char, c_int, c_void, CStr};
    use std::ptr::{null, null_mut};
    use std::sync::{Mutex, OnceLock};

    extern "C" {
        fn dlopen(filename: *const c_char, flag: c_int) -> *mut c_void;
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    }
    const RTLD_NOW: c_int = 2;

    #[repr(C)]
    struct SchemaAttribute {
        name: *const c_char,
        kind: c_int, // SECRET_SCHEMA_ATTRIBUTE_STRING = 0
    }

    /// `SecretSchema` as libsecret lays it out (32 attributes, then reserved).
    #[repr(C)]
    struct Schema {
        name: *const c_char,
        flags: c_int, // SECRET_SCHEMA_NONE
        attributes: [SchemaAttribute; 32],
        reserved: c_int,
        reserved_p: [*mut c_void; 7],
    }

    #[repr(C)]
    struct GError {
        domain: u32,
        code: c_int,
        message: *const c_char,
    }

    type LookupFn = unsafe extern "C" fn(*const Schema, *mut c_void, *mut *mut GError, ...) -> *mut c_char;
    type StoreFn = unsafe extern "C" fn(
        *const Schema, *const c_char, *const c_char, *const c_char, *mut c_void, *mut *mut GError, ...
    ) -> c_int;
    type FreeFn = unsafe extern "C" fn(*mut c_char);
    type ErrorFreeFn = unsafe extern "C" fn(*mut GError);

    struct Lib {
        lookup: LookupFn,
        store: StoreFn,
        free: FreeFn,
        error_free: ErrorFreeFn,
    }

    const SCHEMA_NAME: &CStr = c"eu.aregoland.mirror-seal";
    const ATTR: &CStr = c"purpose";
    const ATTR_VALUE: &CStr = c"mirror-seal-v1";
    /// What the keyring manager shows next to the entry (Seahorse, KWallet).
    const LABEL: &CStr = c"Aregoland: Geräteschlüssel für die Sicherungskopie der Chat-Schlüssel";

    fn lib() -> Option<&'static Lib> {
        static LIB: OnceLock<Option<Lib>> = OnceLock::new();
        LIB.get_or_init(|| {
            // SAFETY: dlopen/dlsym with NUL-terminated names; the symbols are
            // cast to the signatures libsecret documents. The handle is never
            // closed, so the pointers stay valid for the process.
            unsafe {
                let h = dlopen(c"libsecret-1.so.0".as_ptr(), RTLD_NOW);
                if h.is_null() {
                    return None;
                }
                let sym = |n: &CStr| {
                    let p = dlsym(h, n.as_ptr());
                    (!p.is_null()).then_some(p)
                };
                Some(Lib {
                    lookup: std::mem::transmute::<*mut c_void, LookupFn>(sym(c"secret_password_lookup_sync")?),
                    store: std::mem::transmute::<*mut c_void, StoreFn>(sym(c"secret_password_store_sync")?),
                    free: std::mem::transmute::<*mut c_void, FreeFn>(sym(c"secret_password_free")?),
                    // glib comes with libsecret; dlsym on the handle searches its dependencies.
                    error_free: std::mem::transmute::<*mut c_void, ErrorFreeFn>(sym(c"g_error_free")?),
                })
            }
        })
        .as_ref()
    }

    fn schema() -> Schema {
        // SAFETY: an all-zero Schema is a valid C value (null pointers, 0 flags).
        let mut s: Schema = unsafe { std::mem::zeroed() };
        s.name = SCHEMA_NAME.as_ptr();
        s.attributes[0] = SchemaAttribute { name: ATTR.as_ptr(), kind: 0 };
        s
    }

    /// Takes a GError out: its message, and frees it.
    unsafe fn take_error(lib: &Lib, err: *mut GError) -> String {
        let msg = if (*err).message.is_null() {
            "keyring error".to_string()
        } else {
            CStr::from_ptr((*err).message).to_string_lossy().into_owned()
        };
        (lib.error_free)(err);
        msg
    }

    fn lookup(lib: &Lib) -> Result<Option<Vec<u8>>, String> {
        let schema = schema();
        let mut err: *mut GError = null_mut();
        // SAFETY: variadic attribute list name/value, NULL-terminated.
        let out = unsafe {
            (lib.lookup)(&schema, null_mut(), &mut err, ATTR.as_ptr(), ATTR_VALUE.as_ptr(), null::<c_char>())
        };
        if !err.is_null() {
            return Err(unsafe { take_error(lib, err) });
        }
        if out.is_null() {
            return Ok(None);
        }
        // SAFETY: libsecret returned a NUL-terminated string we own.
        let text = unsafe { CStr::from_ptr(out).to_string_lossy().into_owned() };
        unsafe { (lib.free)(out) };
        // A value that is no 32-byte key is not ours to use — as if gone.
        Ok(b64_decode(&text).filter(|k| k.len() == 32))
    }

    fn store(lib: &Lib, key: &[u8]) -> Result<(), String> {
        let schema = schema();
        let value = std::ffi::CString::new(b64_encode(key)).map_err(|_| "key text".to_string())?;
        let mut err: *mut GError = null_mut();
        // SAFETY: collection NULL = the default (login) keyring; variadic
        // attribute list as in `lookup`.
        let ok = unsafe {
            (lib.store)(
                &schema, null(), LABEL.as_ptr(), value.as_ptr(), null_mut(), &mut err,
                ATTR.as_ptr(), ATTR_VALUE.as_ptr(), null::<c_char>(),
            )
        };
        if !err.is_null() {
            return Err(unsafe { take_error(lib, err) });
        }
        if ok == 0 {
            return Err("keyring refused".into());
        }
        Ok(())
    }

    /// The key from the keyring; with `create`, made on first use. `Ok(None)`:
    /// the keyring answers but holds no key of ours. Kept in memory once read,
    /// so a session asks the keyring once, not at every snapshot.
    pub fn key(create: bool) -> Result<Option<Vec<u8>>, String> {
        static CACHE: Mutex<Option<Vec<u8>>> = Mutex::new(None);
        let mut cache = CACHE.lock().map_err(|_| "key cache".to_string())?;
        if let Some(k) = cache.as_ref() {
            return Ok(Some(k.clone()));
        }
        let lib = lib().ok_or_else(|| "libsecret missing".to_string())?;
        let mut found = lookup(lib)?;
        if found.is_none() && create {
            store(lib, &aead::new_key()?)?;
            // Read back what the keyring holds — that one is the key.
            found = lookup(lib)?;
        }
        if let Some(k) = found.as_ref() {
            *cache = Some(k.clone());
        }
        Ok(found)
    }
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

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_aead_round_trip_and_tamper() {
        let key = aead::new_key().unwrap();
        let sealed = aead::seal(&key, b"session secret").expect("seal");
        assert!(!sealed.windows(14).any(|w| w == b"session secret"), "plaintext must not show");
        assert_eq!(aead::open(&key, &sealed).unwrap(), b"session secret");
        let mut changed = sealed.clone();
        let last = changed.len() - 1;
        changed[last] ^= 0xff;
        assert_eq!(aead::open(&key, &changed).unwrap_err(), "mirror_key_gone");
        let other = aead::new_key().unwrap();
        assert_eq!(aead::open(&other, &sealed).unwrap_err(), "mirror_key_gone");
        assert_eq!(aead::open(&key, &sealed[..10]).unwrap_err(), "mirror_key_gone");
        let mut form = sealed.clone();
        form[0] = 2;
        assert_eq!(aead::open(&key, &form).unwrap_err(), "mirror_key_gone");
        assert_ne!(aead::seal(&key, b"x").unwrap(), aead::seal(&key, b"x").unwrap(), "fresh nonce per seal");
    }

    #[cfg(not(any(windows, target_os = "linux")))]
    #[test]
    fn unavailable_without_windows() {
        assert_eq!(seal(&b64_encode(b"x")).unwrap_err(), "mirror_seal_unavailable");
        assert_eq!(open(&b64_encode(b"x")).unwrap_err(), "mirror_seal_unavailable");
    }
}
