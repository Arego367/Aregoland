//! Attacks on `WCv3` (3835d, card 10 10.37): whoever holds the stored file —
//! the provider, someone on the way — can cut it, reorder or swap its chunks,
//! bring in chunks of another file, change a bit, or seal chunks with the
//! last-chunk flag where it does not belong. Every such file is refused,
//! whole and as a stream; the intact one opens, even from a reader that
//! hands out one byte at a time.

use std::io::{Cursor, Read};

use aregoland_core::crypto;
use aregoland_core::formats::cloud;
use aregoland_core::formats::cloud_v3::{self, Sealer};

const SECRET: &str = "attack-account-secret-3835d";
const CHUNK: u32 = 16;

fn pattern(n: usize, salt: usize) -> Vec<u8> {
    (0..n).map(|i| ((i * 31 + salt) % 251) as u8).collect()
}

struct File {
    master: [u8; 32],
    key: [u8; 32],
    prefix: [u8; 7],
    head: Vec<u8>,
    blob: Vec<u8>,
}

/// A file of `size` bytes in chunks of 16.
fn file(size: usize, salt: usize) -> File {
    let master = [7u8; 32];
    let key: [u8; 32] = crypto::random().unwrap();
    let prefix: [u8; 7] = crypto::random().unwrap();
    let sealer = Sealer::with(&master, SECRET, &key, &crypto::random().unwrap(), &crypto::random().unwrap(), &prefix, CHUNK).unwrap();
    let head = sealer.head().to_vec();
    let blob = cloud_v3::seal_all(sealer, &pattern(size, salt)).unwrap();
    File { master, key, prefix, head, blob }
}

impl File {
    fn chunk(&self, i: usize) -> &[u8] {
        let s = CHUNK as usize + 16;
        let start = self.head.len() + i * s;
        &self.blob[start..(start + s).min(self.blob.len())]
    }
    fn chunks(&self) -> usize {
        (self.blob.len() - self.head.len()).div_ceil(CHUNK as usize + 16)
    }
    /// The file again, each chunk sealed with the flag `flag(i)` says.
    fn sealed_with(&self, size: usize, salt: usize, flag: impl Fn(usize, usize) -> bool) -> Vec<u8> {
        let plain = pattern(size, salt);
        let parts: Vec<&[u8]> = plain.chunks(CHUNK as usize).collect();
        let n = parts.len();
        let mut out = self.head.clone();
        for (i, p) in parts.iter().enumerate() {
            out.extend_from_slice(&crypto::aes_gcm_encrypt(&self.key, &cloud_v3::nonce(&self.prefix, i as u32, flag(i, n)), &self.head, p).unwrap());
        }
        out
    }
}

fn refused(f: &File, blob: &[u8], what: &str) {
    assert!(cloud::open_file(&[&f.master], SECRET, None, blob).is_err(), "{what}: the file opened");
    let streamed = cloud_v3::open_stream(&[&f.master], SECRET, None, &mut Cursor::new(blob), &mut Vec::new());
    assert!(streamed.is_err(), "{what}: the stream opened");
}

/// A reader that hands out one byte per call.
struct Trickle<'a>(&'a [u8]);
impl Read for Trickle<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.0.is_empty() || buf.is_empty() {
            return Ok(0);
        }
        buf[0] = self.0[0];
        self.0 = &self.0[1..];
        Ok(1)
    }
}

#[test]
fn the_intact_file_opens_even_one_byte_at_a_time() {
    let f = file(100, 1);
    assert_eq!(&cloud::open_file(&[&f.master], SECRET, None, &f.blob).unwrap()[..], &pattern(100, 1)[..]);
    let mut out = Vec::new();
    cloud_v3::open_stream(&[&f.master], SECRET, None, &mut Trickle(&f.blob), &mut out).unwrap();
    assert_eq!(out, pattern(100, 1));
}

#[test]
fn a_cut_file_is_refused_at_every_place() {
    let f = file(100, 2);
    for len in f.head.len()..f.blob.len() {
        refused(&f, &f.blob[..len], &format!("cut to {len} bytes"));
    }
}

#[test]
fn moved_dropped_doubled_or_foreign_chunks_are_refused() {
    let f = file(100, 3);
    let g = file(100, 4);
    let n = f.chunks();
    let head = f.head.clone();
    for i in 0..n {
        for j in 0..n {
            if i != j {
                let mut order: Vec<usize> = (0..n).collect();
                order.swap(i, j);
                let blob: Vec<u8> = head.iter().copied().chain(order.iter().flat_map(|&k| f.chunk(k).to_vec())).collect();
                refused(&f, &blob, &format!("chunks {i} and {j} swapped"));
            }
        }
        let dropped: Vec<u8> = head.iter().copied().chain((0..n).filter(|&k| k != i).flat_map(|k| f.chunk(k).to_vec())).collect();
        refused(&f, &dropped, &format!("chunk {i} dropped"));
        let doubled: Vec<u8> = head.iter().copied().chain((0..n).flat_map(|k| if k == i { [f.chunk(k), f.chunk(k)].concat() } else { f.chunk(k).to_vec() })).collect();
        refused(&f, &doubled, &format!("chunk {i} doubled"));
        let foreign: Vec<u8> = head.iter().copied().chain((0..n).flat_map(|k| if k == i { g.chunk(k).to_vec() } else { f.chunk(k).to_vec() })).collect();
        refused(&f, &foreign, &format!("chunk {i} of another file"));
    }
}

#[test]
fn every_flipped_bit_is_refused() {
    let f = file(40, 5);
    for at in 0..f.blob.len() {
        for bit in [0x01u8, 0x80] {
            let mut b = f.blob.clone();
            b[at] ^= bit;
            refused(&f, &b, &format!("bit {bit:#x} of byte {at} flipped"));
        }
    }
}

#[test]
fn the_last_chunk_flag_must_sit_on_the_last_chunk_only() {
    let f = file(100, 6);
    // The writer's own flags open (the check of this helper).
    let own = f.sealed_with(100, 6, |i, n| i + 1 == n);
    assert_eq!(own, f.blob);
    refused(&f, &f.sealed_with(100, 6, |_, _| false), "no chunk sealed as the last");
    refused(&f, &f.sealed_with(100, 6, |i, _| i == 2), "a middle chunk sealed as the last");
    refused(&f, &f.sealed_with(100, 6, |_, _| true), "every chunk sealed as the last");
    // An empty last chunk after full ones, correctly flagged: no writer makes it.
    let full = file(32, 7);
    let mut extra = full.head.clone();
    let plain = pattern(32, 7);
    extra.extend_from_slice(&crypto::aes_gcm_encrypt(&full.key, &cloud_v3::nonce(&full.prefix, 0, false), &full.head, &plain[..16]).unwrap());
    extra.extend_from_slice(&crypto::aes_gcm_encrypt(&full.key, &cloud_v3::nonce(&full.prefix, 1, false), &full.head, &plain[16..]).unwrap());
    extra.extend_from_slice(&crypto::aes_gcm_encrypt(&full.key, &cloud_v3::nonce(&full.prefix, 2, true), &full.head, b"").unwrap());
    refused(&full, &extra, "an empty last chunk after full ones");
}
