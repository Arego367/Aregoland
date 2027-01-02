//! The keys and the frame layout of a call's media (N2 P2P step; card 6.24,
//! task 529). Both media paths encrypt every audio/video frame end to end
//! with the SENDER's own call key — 32 bytes, distributed per sender over the
//! 1:1 lines (`sender-key-distribution.ts`, channel `call:<spaceId>`):
//!
//! ```text
//! mesh (RTCRtpScriptTransform, src/app/lib/e2ee-worker.ts)
//!   key     the 32 raw bytes AS the AES-256-GCM key
//!   frame   iv (12) ‖ AES-GCM(frame data) ‖ tag (16), no AAD
//!   iv      kind and frame counter (4 bytes, `mesh_iv`; from 0 at every new key) ‖ 8 random bytes
//!
//! SFU (LiveKit, src/app/lib/livekit-manager.ts PerParticipantKeyProvider)
//!   the 32 raw bytes are HKDF key material; LiveKit's e2ee worker derives
//!   the frame key HKDF-SHA-256(salt = "LKFrameEncryptionKey",
//!   info = 128 zero bytes) to 256 bits (`keySize: 256`, `ratchetWindowSize: 0`)
//! ```
//!
//! On the web both run inside the media engine's own workers (the browser's
//! transform worker, LiveKit's e2ee worker) — the core does not reach into a
//! media pipeline. What a native device must agree on, byte for byte, to sit
//! in the same call is here, the same as in the web's workers: change both
//! together.

use zeroize::Zeroizing;

use crate::crypto::{self, Result};

/// LiveKit's ratchet salt (`KEY_PROVIDER_DEFAULTS.ratchetSalt` in livekit-client).
pub const LIVEKIT_SALT: &[u8] = b"LKFrameEncryptionKey";
/// LiveKit's HKDF `info`: `new ArrayBuffer(128)`.
const LIVEKIT_INFO: [u8; 128] = [0; 128];
const IV: usize = 12;
const TAG: usize = 16;

/// The AES-256-GCM frame key LiveKit's e2ee worker derives from a sender's
/// raw call key (`deriveKeys` with `keySize: 256`).
pub fn livekit_frame_key(raw: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    crypto::hkdf_sha256(raw, LIVEKIT_SALT, &LIVEKIT_INFO, 32)
}

/// The mesh worker's IV: 4 bytes of kind and counter, then 8 random bytes.
/// 7300: the receiving engine reads a VP8 frame's kind from the first byte of
/// its packets, before the frame is opened, and that byte is the IV's: bit 0
/// clear is a key picture. So it carries the kind (`builds_on_earlier`: the
/// picture needs the one before; false for sound), the counter has the other 31
/// bits. Were every picture a key picture there, a lost packet would leave the
/// picture broken for good.
pub fn mesh_iv(counter: u32, builds_on_earlier: bool, random: &[u8; 8]) -> [u8; IV] {
    let mut iv = [0u8; IV];
    iv[..4].copy_from_slice(&(counter & 0x00ff_ffff).to_be_bytes());
    iv[0] = ((((counter >> 24) & 0x7f) << 1) as u8) | u8::from(builds_on_earlier);
    iv[4..].copy_from_slice(random);
    iv
}

/// `encryptFrame` of the mesh worker: iv ‖ ciphertext ‖ tag.
pub fn mesh_seal(key: &[u8], counter: u32, builds_on_earlier: bool, random: &[u8; 8], data: &[u8]) -> Result<Vec<u8>> {
    let iv = mesh_iv(counter, builds_on_earlier, random);
    let ct = crypto::aes_gcm_encrypt(key, &iv, b"", data)?;
    let mut out = Vec::with_capacity(IV + ct.len());
    out.extend_from_slice(&iv);
    out.extend_from_slice(&ct);
    Ok(out)
}

/// What the mesh worker's `decryptFrame` does with a received frame.
#[derive(Debug, PartialEq, Eq)]
pub enum MeshOpened {
    /// Handed on as it came: no key yet, or shorter than iv + tag (the worker
    /// takes such a frame for an unencrypted one — see the finding in the N2
    /// P2P report; the core keeps the web's behaviour).
    AsIs,
    /// Opened: the frame's media data.
    Opened(Zeroizing<Vec<u8>>),
    /// Dropped: it does not open under the key (tampered, or another key).
    Dropped,
}

/// `decryptFrame` of the mesh worker.
pub fn mesh_open(key: Option<&[u8]>, frame: &[u8]) -> MeshOpened {
    let Some(key) = key else { return MeshOpened::AsIs };
    if frame.len() < IV + TAG {
        return MeshOpened::AsIs;
    }
    match crypto::aes_gcm_decrypt(key, &frame[..IV], b"", &frame[IV..]) {
        Ok(data) => MeshOpened::Opened(data),
        Err(_) => MeshOpened::Dropped,
    }
}
