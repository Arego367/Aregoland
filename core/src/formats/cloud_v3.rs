//! The personal cloud's chunked file format `WCv3` (3835d, card 10 10.37,
//! card 0.133). `WCv2` is one AES-GCM over the whole file: nothing of it can
//! be read before all of it is there. `WCv3` seals the file in chunks, so a
//! reader opens chunk by chunk — a video plays from its first chunk, a file of
//! any size passes with one or two chunks in memory — and a chunk can be
//! opened on its own (a jump in a video).
//!
//! ```text
//! "WCv3" | iv1 (12) | u16be lenD | wrapD | iv3 (12) | u16be lenA | wrapA | prefix (7) | u32be chunkSize
//!        | chunk_0 | … | chunk_{n-1}
//! wrapD   = AES-GCM(master key,    iv1, fileKey (32))   — as WCv2
//! wrapA   = AES-GCM(file wrap key, iv3, fileKey (32))   — as WCv2
//! chunk_i = AES-256-GCM(fileKey, nonce_i, AAD = head, plain_i) ‖ tag
//! nonce_i = prefix (7) | u32be i | 0x01 for the last chunk, else 0x00
//! head    = every byte before chunk_0
//! ```
//!
//! Every chunk but the last holds exactly `chunkSize` plaintext bytes, the
//! last 1..=`chunkSize` (an empty file is one empty last chunk); the writer
//! uses [`CHUNK`]. Where each chunk lies follows from the file's size alone
//! ([`Layout`]). The index and the last-chunk flag are in the nonce (the
//! STREAM construction), the head is every chunk's associated data: a chunk
//! moved, swapped in from elsewhere in the file, a file cut at a chunk border
//! (its new last chunk was sealed as „not last"), bytes added at the end, a
//! changed head or a flipped bit — each fails a tag. A chunk from another
//! file fails as well: every file has its own key.
//!
//! **Who does the AES (CEO 3835w).** The format is the core's: the head, the
//! nonces, the layout, what may be opened. On the web the bulk AES-GCM of the
//! chunks is WebCrypto's on these parameters (`cloud-crypto.ts`); native apps
//! seal and open here ([`Sealer`], [`Opener`], [`open_stream`]).
//! `cloud-file-v3.json` / `cloud-file-v3-core.json` hold both paths to the
//! same bytes.

use std::io::{Read, Write};

use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError, Result};

use super::cloud::file_wrap_key;

pub const MAGIC: &[u8; 4] = b"WCv3";
/// The chunk size the writers use: 64 KiB of plaintext.
pub const CHUNK: u32 = 64 * 1024;
/// The largest chunk size a reader takes (16 MiB) — a head may not make a
/// reader hold more than this.
pub const MAX_CHUNK: u32 = 16 * 1024 * 1024;
pub const PREFIX: usize = 7;

const IV: usize = 12;
const TAG: u64 = 16;
const KEY: usize = 32;
const LEN: usize = 2;

/// The head's parts (the wraps as stored).
#[derive(Debug, Clone, PartialEq)]
pub struct Head {
    pub iv1: [u8; IV],
    pub wrap_d: Vec<u8>,
    pub iv3: [u8; IV],
    pub wrap_a: Vec<u8>,
    pub prefix: [u8; PREFIX],
    pub chunk: u32,
}

/// What [`Head::parse`] found in the first bytes of a file.
#[derive(Debug, Clone, PartialEq)]
pub enum Parsed {
    /// The head is longer: read at least this many bytes and ask again.
    More(usize),
    /// The head and its length in bytes.
    Head(Head, usize),
}

impl Head {
    pub fn encode(&self) -> Result<Vec<u8>> {
        if self.wrap_d.len() > u16::MAX as usize || self.wrap_a.len() > u16::MAX as usize {
            return Err(CryptoError::Input("cloud file wrap too large"));
        }
        if self.chunk == 0 || self.chunk > MAX_CHUNK {
            return Err(CryptoError::Input("cloud file chunk size"));
        }
        let mut out = Vec::with_capacity(4 + 2 * IV + 2 * LEN + self.wrap_d.len() + self.wrap_a.len() + PREFIX + 4);
        out.extend_from_slice(MAGIC);
        out.extend_from_slice(&self.iv1);
        out.extend_from_slice(&(self.wrap_d.len() as u16).to_be_bytes());
        out.extend_from_slice(&self.wrap_d);
        out.extend_from_slice(&self.iv3);
        out.extend_from_slice(&(self.wrap_a.len() as u16).to_be_bytes());
        out.extend_from_slice(&self.wrap_a);
        out.extend_from_slice(&self.prefix);
        out.extend_from_slice(&self.chunk.to_be_bytes());
        Ok(out)
    }

    /// Reads the head from a file's first bytes.
    pub fn parse(buf: &[u8]) -> Result<Parsed> {
        if buf.len() >= 4 && &buf[..4] != MAGIC {
            return Err(CryptoError::Input("cloud file magic"));
        }
        let mut at = 4;
        let need = |at: usize, n: usize| at + n;
        // magic | iv1 | lenD
        if buf.len() < need(at, IV + LEN) {
            return Ok(Parsed::More(need(at, IV + LEN)));
        }
        let iv1: [u8; IV] = buf[at..at + IV].try_into().expect("12");
        at += IV;
        let len_d = u16::from_be_bytes([buf[at], buf[at + 1]]) as usize;
        at += LEN;
        if buf.len() < need(at, len_d + IV + LEN) {
            return Ok(Parsed::More(need(at, len_d + IV + LEN)));
        }
        let wrap_d = buf[at..at + len_d].to_vec();
        at += len_d;
        let iv3: [u8; IV] = buf[at..at + IV].try_into().expect("12");
        at += IV;
        let len_a = u16::from_be_bytes([buf[at], buf[at + 1]]) as usize;
        at += LEN;
        if buf.len() < need(at, len_a + PREFIX + 4) {
            return Ok(Parsed::More(need(at, len_a + PREFIX + 4)));
        }
        let wrap_a = buf[at..at + len_a].to_vec();
        at += len_a;
        let prefix: [u8; PREFIX] = buf[at..at + PREFIX].try_into().expect("7");
        at += PREFIX;
        let chunk = u32::from_be_bytes(buf[at..at + 4].try_into().expect("4"));
        at += 4;
        if chunk == 0 || chunk > MAX_CHUNK {
            return Err(CryptoError::Input("cloud file chunk size"));
        }
        Ok(Parsed::Head(Head { iv1, wrap_d, iv3, wrap_a, prefix, chunk }, at))
    }
}

/// The nonce of chunk `index`: prefix | u32be index | last flag.
pub fn nonce(prefix: &[u8; PREFIX], index: u32, last: bool) -> [u8; IV] {
    let mut n = [0u8; IV];
    n[..PREFIX].copy_from_slice(prefix);
    n[PREFIX..PREFIX + 4].copy_from_slice(&index.to_be_bytes());
    n[IV - 1] = u8::from(last);
    n
}

/// Where the chunks of a stored file lie — from its size alone.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Layout {
    pub head_len: u64,
    pub chunk: u64,
    /// How many chunks (≥ 1).
    pub chunks: u64,
    /// The plaintext size.
    pub plain: u64,
}

impl Layout {
    /// The layout of a file of `total` bytes, or a refusal when no writer
    /// makes such a file (too short, an empty chunk after full ones, more
    /// than 2^32 chunks).
    pub fn of(total: u64, head_len: u64, chunk: u32) -> Result<Layout> {
        let chunk = chunk as u64;
        if chunk == 0 || chunk > MAX_CHUNK as u64 {
            return Err(CryptoError::Input("cloud file chunk size"));
        }
        let body = total.checked_sub(head_len).filter(|&b| b >= TAG).ok_or(CryptoError::Input("cloud file too short"))?;
        let sealed = chunk + TAG;
        let chunks = body.div_ceil(sealed);
        let last = body - (chunks - 1) * sealed;
        if last < TAG || (chunks > 1 && last == TAG) || chunks > u32::MAX as u64 + 1 {
            return Err(CryptoError::Input("cloud file layout"));
        }
        Ok(Layout { head_len, chunk, chunks, plain: body - chunks * TAG })
    }

    /// The layout a writer makes for `plain` bytes.
    pub fn for_plain(plain: u64, head_len: u64, chunk: u32) -> Layout {
        let chunks = plain.div_ceil(chunk as u64).max(1);
        Layout { head_len, chunk: chunk as u64, chunks, plain }
    }

    pub fn total(&self) -> u64 {
        self.head_len + self.plain + self.chunks * TAG
    }

    pub fn is_last(&self, index: u64) -> bool {
        index + 1 == self.chunks
    }

    /// The sealed bytes of chunk `index` in the stored file.
    pub fn sealed_range(&self, index: u64) -> std::ops::Range<u64> {
        let start = self.head_len + index * (self.chunk + TAG);
        let end = if self.is_last(index) { self.total() } else { start + self.chunk + TAG };
        start..end
    }

    /// The plaintext bytes of chunk `index` in the file.
    pub fn plain_range(&self, index: u64) -> std::ops::Range<u64> {
        let start = index * self.chunk;
        start..(start + self.chunk).min(self.plain)
    }
}

/// Plaintext size of a stored `WCv3` file whose wraps are the app's
/// (48 bytes each), for the size shown before it is opened. Display only.
pub fn plain_size(total: u64) -> u64 {
    let head = (4 + 2 * IV + 2 * LEN + 2 * (KEY + TAG as usize) + PREFIX + 4) as u64;
    Layout::of(total, head, CHUNK).map_or(0, |l| l.plain)
}

// ── native: seal and open with the core's AES ───────────────────────────────

/// Seals a file chunk by chunk.
pub struct Sealer {
    key: Zeroizing<[u8; KEY]>,
    head: Vec<u8>,
    prefix: [u8; PREFIX],
    chunk: u32,
    next: u32,
    done: bool,
}

impl Sealer {
    /// A fresh file key, IVs and nonce prefix; chunks of [`CHUNK`].
    pub fn new(master: &[u8; KEY], account_secret: &str) -> Result<Sealer> {
        let key = Zeroizing::new(crypto::random::<KEY>()?);
        Sealer::with(master, account_secret, &key, &crypto::random()?, &crypto::random()?, &crypto::random()?, CHUNK)
    }

    /// [`Sealer::new`] with everything given — for vectors only.
    pub fn with(master: &[u8; KEY], account_secret: &str, file_key: &[u8; KEY], iv1: &[u8; IV], iv3: &[u8; IV], prefix: &[u8; PREFIX], chunk: u32) -> Result<Sealer> {
        let wrap_d = crypto::aes_gcm_encrypt(master, iv1, b"", file_key)?;
        let wrap_a = crypto::aes_gcm_encrypt(&file_wrap_key(account_secret)?, iv3, b"", file_key)?;
        let head = Head { iv1: *iv1, wrap_d, iv3: *iv3, wrap_a, prefix: *prefix, chunk }.encode()?;
        Ok(Sealer { key: Zeroizing::new(*file_key), head, prefix: *prefix, chunk, next: 0, done: false })
    }

    pub fn head(&self) -> &[u8] {
        &self.head
    }

    /// The next chunk: exactly `chunkSize` bytes, or the last with 0..=chunkSize
    /// (empty only when it is the first).
    pub fn seal_chunk(&mut self, plain: &[u8], last: bool) -> Result<Vec<u8>> {
        let size_ok = if last { plain.len() <= self.chunk as usize && (self.next == 0 || !plain.is_empty()) } else { plain.len() == self.chunk as usize };
        if self.done || !size_ok {
            return Err(CryptoError::Input("cloud file chunk"));
        }
        let index = self.next;
        self.next = self.next.checked_add(1).ok_or(CryptoError::Input("cloud file too large"))?;
        self.done = last;
        crypto::aes_gcm_encrypt(&self.key[..], &nonce(&self.prefix, index, last), &self.head, plain)
    }
}

/// Seals a whole file in one call (native).
pub fn seal_file(master: &[u8; KEY], account_secret: &str, plaintext: &[u8]) -> Result<Vec<u8>> {
    seal_all(Sealer::new(master, account_secret)?, plaintext)
}

/// Every chunk of `plaintext` through `sealer`.
pub fn seal_all(mut sealer: Sealer, plaintext: &[u8]) -> Result<Vec<u8>> {
    let mut out = sealer.head().to_vec();
    let parts: Vec<&[u8]> = if plaintext.is_empty() { vec![&[][..]] } else { plaintext.chunks(sealer.chunk as usize).collect() };
    let n = parts.len();
    for (i, p) in parts.into_iter().enumerate() {
        out.extend_from_slice(&sealer.seal_chunk(p, i + 1 == n)?);
    }
    Ok(out)
}

/// Opens a file's chunks once its head and size are known.
pub struct Opener {
    key: Zeroizing<Vec<u8>>,
    head: Vec<u8>,
    prefix: [u8; PREFIX],
    pub layout: Layout,
}

/// A file key from its wrap: only a 32-byte key counts (as `WCv2`).
fn unwrap(key: &[u8], iv: &[u8], wrapped: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let k = crypto::aes_gcm_decrypt(key, iv, b"", wrapped)?;
    if k.len() != KEY {
        return Err(CryptoError::Open);
    }
    Ok(k)
}

impl Opener {
    /// The file key from the device wrap (each master key, current first) or
    /// the account wrap (the current secret, then the previous one); the
    /// first chunk decides which key is the file's.
    pub fn open(masters: &[&[u8; KEY]], current: &str, previous: Option<&str>, head_bytes: &[u8], total: u64) -> Result<Opener> {
        let Parsed::Head(head, head_len) = Head::parse(head_bytes)? else { return Err(CryptoError::Input("cloud file header")) };
        let layout = Layout::of(total, head_len as u64, head.chunk)?;
        let head_bytes = head_bytes[..head_len].to_vec();
        let mut keys: Vec<Zeroizing<Vec<u8>>> = Vec::new();
        for m in masters {
            if let Ok(k) = unwrap(&m[..], &head.iv1, &head.wrap_d) {
                keys.push(k);
            }
        }
        for secret in std::iter::once(current).chain(previous) {
            if let Ok(k) = unwrap(&file_wrap_key(secret)?, &head.iv3, &head.wrap_a) {
                keys.push(k);
            }
        }
        let key = keys.into_iter().next().ok_or(CryptoError::Open)?;
        Ok(Opener { key, head: head_bytes, prefix: head.prefix, layout })
    }

    /// Opens chunk `index` from its sealed bytes.
    pub fn open_chunk(&self, index: u64, sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
        let range = self.layout.sealed_range(index);
        if index >= self.layout.chunks || sealed.len() as u64 != range.end - range.start {
            return Err(CryptoError::Input("cloud file chunk"));
        }
        crypto::aes_gcm_decrypt(&self.key, &nonce(&self.prefix, index as u32, self.layout.is_last(index)), &self.head, sealed)
    }
}

/// Opens a whole stored file (native; `cloud::open_file` hands `WCv3` here).
pub fn open_file(masters: &[&[u8; KEY]], current: &str, previous: Option<&str>, blob: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let opener = Opener::open(masters, current, previous, blob, blob.len() as u64)?;
    let mut out = Zeroizing::new(Vec::with_capacity(opener.layout.plain as usize));
    for i in 0..opener.layout.chunks {
        let r = opener.layout.sealed_range(i);
        out.extend_from_slice(&opener.open_chunk(i, &blob[r.start as usize..r.end as usize])?);
    }
    Ok(out)
}

fn read_up_to<R: Read>(r: &mut R, buf: &mut Vec<u8>, want: usize) -> Result<()> {
    while buf.len() < want {
        let mut tmp = vec![0u8; want - buf.len()];
        let n = r.read(&mut tmp).map_err(|_| CryptoError::Input("cloud file read"))?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&tmp[..n]);
    }
    Ok(())
}

/// Streams a stored file from `reader` to `writer` without its size known in
/// advance and with at most two sealed chunks in memory: a chunk is opened as
/// the last one only when nothing follows it. Answers the plaintext size.
pub fn open_stream<R: Read, W: Write>(masters: &[&[u8; KEY]], current: &str, previous: Option<&str>, reader: &mut R, writer: &mut W) -> Result<u64> {
    let mut head = Vec::new();
    let head_len = loop {
        match Head::parse(&head)? {
            Parsed::Head(_, len) => break len,
            Parsed::More(n) => {
                let before = head.len();
                read_up_to(reader, &mut head, n.max(4))?;
                if head.len() == before {
                    return Err(CryptoError::Input("cloud file too short"));
                }
            }
        }
    };
    let Parsed::Head(h, _) = Head::parse(&head)? else { unreachable!("parsed above") };
    let sealed_size = h.chunk as usize + TAG as usize;
    // The head's bytes may have run into the first chunk.
    let mut pending = head.split_off(head_len);
    // The file key (from the head alone: a one-chunk layout is enough for it).
    let keys = Opener::open(masters, current, previous, &head, head_len as u64 + TAG)?;
    let mut index: u64 = 0;
    let mut written: u64 = 0;
    loop {
        read_up_to(reader, &mut pending, sealed_size)?;
        let mut next = Vec::new();
        if pending.len() == sealed_size {
            read_up_to(reader, &mut next, 1)?;
        }
        // The last chunk is the one nothing follows; an empty one only alone.
        let last = next.is_empty();
        if pending.len() < TAG as usize || (last && index > 0 && pending.len() == TAG as usize) || index > u32::MAX as u64 {
            return Err(CryptoError::Input("cloud file layout"));
        }
        let n = crypto::aes_gcm_decrypt(&keys.key, &nonce(&keys.prefix, index as u32, last), &keys.head, &pending)?;
        writer.write_all(&n).map_err(|_| CryptoError::Input("cloud file write"))?;
        written += n.len() as u64;
        if last {
            return Ok(written);
        }
        index += 1;
        pending = next;
    }
}

/// What a stored file's first four bytes say (`decryptDownload` dispatches on
/// it): `v1`, `v2`, `v3`, `newer` (`WCv4` to `WCv9`: written by a newer app)
/// or `bad`.
pub fn kind(first: &[u8]) -> &'static str {
    match first.get(..4) {
        Some(b"WCv1") => "v1",
        Some(b"WCv2") => "v2",
        Some(b"WCv3") => "v3",
        Some(m) if &m[..3] == b"WCv" && (b'4'..=b'9').contains(&m[3]) => "newer",
        _ => "bad",
    }
}
