//! Embedded metadata out of pictures, videos and audio before they leave the
//! device (3405, 3405b, 5228), moved into the core from
//! `src/app/lib/media-metadata.ts` (5988bv).
//!
//! A camera writes more into a file than the picture: the place, the time it
//! was taken, the device. What goes, by the format's own structure (no image
//! library):
//!
//! * **JPEG**: APP1 (EXIF, XMP), APP13 (IPTC), comments, everything after the
//!   end of image. The orientation is the one EXIF value the picture needs to
//!   stand upright — it is written back as a fresh block with that entry only.
//! * **PNG**: the tEXt/iTXt/zTXt/eXIf/tIME chunks.
//! * **WebP**: the EXIF and XMP chunks (the VP8X flags follow).
//! * **MP4/MOV**: every `udta` and `meta` box in `moov` and its tracks and a
//!   top-level XMP `uuid` become zeroed `free` boxes of the same size, so no
//!   offset moves; the times in `mvhd`, `tkhd` and `mdhd` are zeroed.
//! * **HEIF/HEIC/AVIF** (3405b): the picture itself lives in `meta` — only the
//!   bytes of the Exif and XMP items are zeroed in place.
//! * **Audio** (5228): the tags at both ends of MP3 and AAC (ID3v2, ID3v1,
//!   APEv2, Lyrics3), WAV's wordy chunks, FLAC's comment, picture, application
//!   and padding blocks; Ogg Opus and Vorbis get an empty comment header, the
//!   later pages are renumbered and get a fresh checksum.
//!
//! Anything else is answered as it is. A file that claims to be one of these
//! but is broken is refused (`jpeg_broken`, `video_broken`, …) — it is not
//! sent with its metadata instead.
//!
//! **The file never crosses whole unless its format needs it.** A video may be
//! of any size, so [`MediaCleaner`] asks for the byte ranges it wants to see
//! ([`Step::Read`]) and answers with what to put together ([`Step::Done`]):
//! ranges of the original and pieces made here. The platform reads and joins.
//!
//! A file from outside is never trusted: every read is bounded (a byte past
//! the end counts as 0), positions are 64-bit, boxes nest at most
//! [`MAX_DEPTH`] deep — a crafted file is refused, it cannot stop the core.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::future::Future;
use std::pin::Pin;
use std::rc::Rc;
use std::task::{Context, Poll, Waker};

/// How deep `moov`/`trak`/`mdia` may nest; real files stand at three.
const MAX_DEPTH: u32 = 32;
/// The most one read may ask for (a picture, an Ogg file, a `moov` is read
/// whole): beyond it the memory would not hold it.
const MAX_READ: u64 = 1 << 30;

type Refused = &'static str;
type Outcome = Result<Option<Vec<Part>>, Refused>;

/// One piece of the cleaned file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Part {
    /// These bytes of the original, `[from, to)`.
    Range(u64, u64),
    /// Bytes made here.
    Made(Vec<u8>),
    /// So many zero bytes.
    Zeros(u64),
}

/// What the platform does next.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Step {
    /// Read these bytes of the file, `[from, to)`, and hand them to `next`.
    Read(u64, u64),
    /// The file may leave as it is: a format without a rule here.
    AsIs,
    /// The cleaned file is these pieces in this order.
    Done(Vec<Part>),
    /// It claims to be a known format and is broken: it does not leave.
    Refused(Refused),
}

#[derive(Default)]
struct Slot {
    want: Option<(u64, u64)>,
    given: Option<Vec<u8>>,
}

/// The file as the walk below sees it: its size, and bytes on request.
#[derive(Clone)]
struct Source {
    size: u64,
    slot: Rc<RefCell<Slot>>,
}

impl Source {
    /// `[from, to)` within the file, as `Blob.slice` clamps it.
    async fn read(&self, from: u64, to: u64) -> Result<Vec<u8>, Refused> {
        let to = to.min(self.size);
        if from >= to {
            return Ok(Vec::new());
        }
        if to - from > MAX_READ {
            return Err("too_large");
        }
        self.slot.borrow_mut().want = Some((from, to));
        let bytes = std::future::poll_fn(|_| match self.slot.borrow_mut().given.take() {
            Some(b) => Poll::Ready(b),
            None => Poll::Pending,
        })
        .await;
        if bytes.len() as u64 == to - from { Ok(bytes) } else { Err("read_short") }
    }
}

/// One file on its way through the cleaning.
pub struct MediaCleaner {
    slot: Rc<RefCell<Slot>>,
    /// `None` once it has answered.
    walk: Option<Pin<Box<dyn Future<Output = Outcome>>>>,
}

impl MediaCleaner {
    pub fn new(size: u64) -> MediaCleaner {
        let slot = Rc::new(RefCell::new(Slot::default()));
        let source = Source { size, slot: slot.clone() };
        MediaCleaner { slot, walk: Some(Box::pin(clean(source))) }
    }

    /// The first call takes no bytes, every later one those just asked for.
    pub fn next(&mut self, bytes: Option<Vec<u8>>) -> Step {
        let Some(walk) = self.walk.as_mut() else { return Step::Refused("spent") };
        self.slot.borrow_mut().given = bytes;
        let done = match walk.as_mut().poll(&mut Context::from_waker(Waker::noop())) {
            Poll::Ready(done) => done,
            Poll::Pending => {
                let want = self.slot.borrow_mut().want.take();
                // Pending without a wish: `next` was called without the bytes.
                return want.map_or(Step::Refused("read_missing"), |(from, to)| Step::Read(from, to));
            }
        };
        self.walk = None;
        match done {
            Ok(None) => Step::AsIs,
            Ok(Some(parts)) => Step::Done(parts),
            Err(why) => Step::Refused(why),
        }
    }
}

/// The one door: picture, HEIF picture, video, audio, else as it is.
async fn clean(file: Source) -> Outcome {
    let head = file.read(0, 16).await?;
    if let Some(kind) = image_kind(&head) {
        let b = file.read(0, file.size).await?;
        return match kind {
            Image::Jpeg => jpeg(&b),
            Image::Png => png(&b),
            Image::Webp => webp(&b),
        }
        .map(Some);
    }
    if is_heif(&file).await? {
        return heif(&file).await.map(Some);
    }
    if let Some(parts) = video(&file).await? {
        return Ok(Some(parts));
    }
    audio(&file).await
}

// ── bytes ──────────────────────────────────────────────────────────────────

fn at(b: &[u8], i: u64) -> u8 {
    usize::try_from(i).ok().and_then(|i| b.get(i)).copied().unwrap_or(0)
}
/// `[from, to)` of `b`, cut to what is there.
fn sub(b: &[u8], from: u64, to: u64) -> &[u8] {
    let len = b.len() as u64;
    let (from, to) = (from.min(len) as usize, to.min(len) as usize);
    b.get(from..to).unwrap_or(&[])
}
fn be(b: &[u8], i: u64, n: u64) -> u64 {
    (0..n).fold(0, |v, k| (v << 8) | u64::from(at(b, i + k)))
}
fn le(b: &[u8], i: u64, n: u64) -> u64 {
    (0..n).rev().fold(0, |v, k| (v << 8) | u64::from(at(b, i + k)))
}
/// Four 7-bit bytes, as ID3v2 writes a size.
fn synchsafe(b: &[u8], i: u64) -> Result<u64, Refused> {
    let raw = sub(b, i, i + 4);
    if raw.iter().any(|x| x & 0x80 != 0) {
        return Err("audio_broken");
    }
    Ok(raw.iter().fold(0, |v, x| (v << 7) | u64::from(*x)))
}
fn put(b: &mut [u8], i: usize, what: &[u8]) {
    if let Some(to) = b.get_mut(i..i + what.len()) {
        to.copy_from_slice(what);
    }
}
fn zero(b: &mut [u8], from: u64, to: u64) {
    let len = b.len() as u64;
    if let Some(s) = b.get_mut(from.min(len) as usize..to.min(len) as usize) {
        s.fill(0);
    }
}

/// The cleaned file as it grows; neighbours are joined.
#[derive(Default)]
struct Out(Vec<Part>);

impl Out {
    fn range(&mut self, from: u64, to: u64) {
        if from >= to {
            return;
        }
        match self.0.last_mut() {
            Some(Part::Range(_, end)) if *end == from => *end = to,
            _ => self.0.push(Part::Range(from, to)),
        }
    }
    fn made(&mut self, bytes: &[u8]) {
        match self.0.last_mut() {
            Some(Part::Made(m)) => m.extend_from_slice(bytes),
            _ => self.0.push(Part::Made(bytes.to_vec())),
        }
    }
    fn len(&self) -> u64 {
        self.0.iter().map(|p| match p { Part::Range(a, b) => b - a, Part::Made(m) => m.len() as u64, Part::Zeros(n) => *n }).sum()
    }
}

// ── pictures ───────────────────────────────────────────────────────────────

enum Image {
    Jpeg,
    Png,
    Webp,
}

fn image_kind(b: &[u8]) -> Option<Image> {
    if b.len() < 12 {
        return None;
    }
    if b.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some(Image::Jpeg);
    }
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some(Image::Png);
    }
    (b.starts_with(b"RIFF") && sub(b, 8, 12) == b"WEBP").then_some(Image::Webp)
}

/// The EXIF orientation (1–8) inside one APP1 segment's payload.
fn exif_orientation(seg: &[u8]) -> Option<u8> {
    if seg.len() < 14 || !seg.starts_with(b"Exif\0\0") {
        return None;
    }
    let t = sub(seg, 6, seg.len() as u64);
    let little = t.starts_with(b"II");
    if !little && !t.starts_with(b"MM") {
        return None;
    }
    let num = |i: u64, n: u64| if little { le(t, i, n) } else { be(t, i, n) };
    let len = t.len() as u64;
    let ifd = num(4, 4);
    if ifd + 2 > len {
        return None;
    }
    for k in 0..num(ifd, 2) {
        let e = ifd + 2 + k * 12;
        if e + 12 > len {
            return None;
        }
        if num(e, 2) == 0x0112 {
            return u8::try_from(num(e + 8, 2)).ok().filter(|v| (1..=8).contains(v));
        }
    }
    None
}

/// A fresh APP1 segment carrying nothing but the orientation.
fn orientation_app1(orientation: u8) -> [u8; 36] {
    let mut s = *b"\xff\xe1\x00\x22Exif\0\0MM\x00\x2a\x00\x00\x00\x08\x00\x01\x01\x12\x00\x03\x00\x00\x00\x01\x00\x00\x00\x00\x00\x00\x00\x00";
    s[29] = orientation;
    s
}

fn jpeg(b: &[u8]) -> Result<Vec<Part>, Refused> {
    const BROKEN: Refused = "jpeg_broken";
    let len = b.len() as u64;
    let mut kept: Vec<(u64, u64)> = Vec::new();
    let mut orientation = None;
    let mut i = 2;
    while i < len {
        if at(b, i) != 0xff {
            return Err(BROKEN);
        }
        let marker = at(b, i + 1);
        match marker {
            0xff if i + 1 < len => {
                i += 1;
                continue;
            }
            0xd9 => {
                kept.push((i, i + 2));
                break;
            }
            0xd0..=0xd7 | 0x01 => {
                kept.push((i, i + 2));
                i += 2;
                continue;
            }
            _ => {}
        }
        let size = be(b, i + 2, 2);
        let end = i + 2 + size;
        if i + 4 > len || size < 2 || end > len {
            return Err(BROKEN);
        }
        match marker {
            0xda => {
                // The picture's own data runs to the next real marker.
                let mut j = end;
                while j < len {
                    if at(b, j) == 0xff && j + 1 < len {
                        let next = at(b, j + 1);
                        if next != 0 && !(0xd0..=0xd7).contains(&next) {
                            break;
                        }
                        j += 2;
                    } else {
                        j += 1;
                    }
                }
                kept.push((i, j));
                i = j;
                continue;
            }
            0xe1 => orientation = orientation.or_else(|| exif_orientation(sub(b, i + 4, end))),
            0xed | 0xfe => {}
            _ => kept.push((i, end)),
        }
        i = end;
    }
    let mut out = Out::default();
    out.range(0, 2);
    // Right behind SOI (before APP0 is fine for every reader we serve).
    if let Some(o) = orientation.filter(|o| *o != 1) {
        out.made(&orientation_app1(o));
    }
    for (from, to) in kept {
        out.range(from, to.min(len));
    }
    Ok(out.0)
}

fn png(b: &[u8]) -> Result<Vec<Part>, Refused> {
    let len = b.len() as u64;
    let mut out = Out::default();
    out.range(0, 8);
    let mut i = 8;
    while i + 12 <= len {
        let kind = sub(b, i + 4, i + 8);
        let end = i + 12 + be(b, i, 4);
        if end > len {
            return Err("png_broken");
        }
        if ![&b"tEXt"[..], b"iTXt", b"zTXt", b"eXIf", b"tIME"].contains(&kind) {
            out.range(i, end);
        }
        i = end;
        if kind == b"IEND" {
            break;
        }
    }
    Ok(out.0)
}

fn webp(b: &[u8]) -> Result<Vec<Part>, Refused> {
    let len = b.len() as u64;
    let mut body = Out::default();
    let mut i = 12;
    while i + 8 <= len {
        let kind = sub(b, i, i + 4);
        let size = le(b, i + 4, 4);
        if i + 8 + size > len {
            return Err("webp_broken");
        }
        let end = i + 8 + size + size % 2;
        if kind == b"VP8X" && size > 0 {
            let mut piece = sub(b, i, end).to_vec();
            piece[8] &= !0x0c; // no EXIF, no XMP in here any more
            body.made(&piece);
        } else if kind != b"EXIF" && kind != b"XMP " {
            body.range(i, end.min(len));
        }
        i = end;
    }
    Ok(riff(b"WEBP", body))
}

/// A RIFF head around `body`.
fn riff(form: &[u8; 4], body: Out) -> Vec<Part> {
    let mut out = Out::default();
    out.made(b"RIFF");
    out.made(&((body.len() + 4) as u32).to_le_bytes());
    out.made(form);
    for part in body.0 {
        match part {
            Part::Range(a, b) => out.range(a, b),
            Part::Made(m) => out.made(&m),
            zeros => out.0.push(zeros),
        }
    }
    out.0
}

// ── videos (ISO base media: MP4, MOV, M4V, 3GP) ────────────────────────────

/// Sony/Adobe XMP inside a top-level `uuid` box.
const XMP_UUID: [u8; 16] = [0xbe, 0x7a, 0xcf, 0xcb, 0x97, 0xa9, 0x42, 0xe8, 0x9c, 0x71, 0x99, 0x94, 0x91, 0xe3, 0xaf, 0xac];

/// A box's size and head length; `room` = what is left from its start.
/// `None`: it does not fit.
fn box_size(b: &[u8], i: u64, room: u64) -> Option<(u64, u64)> {
    let (size, head) = match be(b, i, 4) {
        1 if room < 16 => return None,
        1 => (be(b, i + 8, 8), 16),
        0 => (room, 8),
        n => (n, 8),
    };
    (size >= head && size <= room).then_some((size, head))
}

/// Turns the box at `start` into a zeroed `free` box of the same size.
fn blank_box(b: &mut [u8], start: u64, head: u64, end: u64) {
    put(b, start as usize + 4, b"free");
    zero(b, start + head, end);
}

/// Walks the boxes in `b[from, to)`, blanking metadata and zeroing times.
fn clean_boxes(b: &mut [u8], from: u64, to: u64, depth: u32) -> Result<(), Refused> {
    if depth > MAX_DEPTH {
        return Err("video_broken");
    }
    let mut i = from;
    while i + 8 <= to {
        let (size, head) = box_size(b, i, to - i).ok_or("video_broken")?;
        let end = i + size;
        match sub(b, i + 4, i + 8) {
            b"udta" | b"meta" => blank_box(b, i, head, end),
            b"mvhd" | b"tkhd" | b"mdhd" => {
                let times = if size > head && at(b, i + head) == 1 { 16 } else { 8 };
                if i + head + 4 + times <= end {
                    zero(b, i + head + 4, i + head + 4 + times);
                }
            }
            b"moov" | b"trak" | b"mdia" => clean_boxes(b, i + head, end, depth + 1)?,
            _ => {}
        }
        i = end;
    }
    Ok(())
}

/// `None` when it is no ISO base media file. Only `moov` and the small
/// top-level metadata boxes are read — the video data stays where it is.
async fn video(file: &Source) -> Outcome {
    if file.size < 8 {
        return Ok(None);
    }
    let first = file.read(0, 8).await?;
    if !matches!(sub(&first, 4, 8), b"ftyp" | b"moov" | b"mdat" | b"wide" | b"free" | b"skip") {
        return Ok(None);
    }
    let mut out = Out::default();
    let mut i = 0;
    while i < file.size {
        let h = file.read(i, i + 32).await?;
        if h.len() < 8 {
            return Err("video_broken");
        }
        let (size, head) = box_size(&h, 0, file.size - i).ok_or("video_broken")?;
        let end = i + size;
        let kind = sub(&h, 4, 8);
        let blank = matches!(kind, b"udta" | b"meta") || (kind == b"uuid" && size >= head + 16 && sub(&h, head, head + 16) == XMP_UUID);
        if kind == b"moov" {
            let mut b = file.read(i, end).await?;
            clean_boxes(&mut b, head, size, 0)?;
            out.made(&b);
        } else if blank {
            let mut b = file.read(i, end).await?;
            blank_box(&mut b, 0, head, size);
            out.made(&b);
        } else {
            out.range(i, end);
        }
        i = end;
    }
    Ok(Some(out.0))
}

// ── HEIF/HEIC/AVIF pictures ────────────────────────────────────────────────
//
// The same container, but the picture is described by the top-level `meta` —
// blanking that box would destroy it. Only the bytes of the `Exif` items and
// the XMP items (`mime`, application/rdf+xml) are zeroed where `iloc` says
// they lie. Orientation lives in `irot`/`imir`, not in EXIF.

const HEIF_BRANDS: [&[u8]; 11] = [b"heic", b"heix", b"heim", b"heis", b"hevc", b"hevx", b"mif1", b"msf1", b"avif", b"avis", b"mif2"];

/// An `ftyp` naming a HEIF brand stands first.
async fn is_heif(file: &Source) -> Result<bool, Refused> {
    if file.size < 16 {
        return Ok(false);
    }
    let h = file.read(0, 64).await?;
    if sub(&h, 4, 8) != b"ftyp" {
        return Ok(false);
    }
    let end = be(&h, 0, 4).min(h.len() as u64);
    let brand = |i: u64| HEIF_BRANDS.contains(&sub(&h, i, i + 4));
    Ok(brand(8) || (16..end.saturating_sub(3)).step_by(4).any(brand))
}

struct Child {
    kind: [u8; 4],
    /// Where its content starts.
    at: u64,
    end: u64,
}

fn child_boxes(b: &[u8], from: u64, to: u64) -> Result<Vec<Child>, Refused> {
    let mut out = Vec::new();
    let mut i = from;
    while i + 8 <= to {
        let (size, head) = box_size(b, i, to - i).ok_or("heif_broken")?;
        let mut kind = [0; 4];
        put(&mut kind, 0, sub(b, i + 4, i + 8));
        out.push(Child { kind, at: i + head, end: i + size });
        i += size;
    }
    Ok(out)
}

/// The file ranges of the Exif and XMP items of the `meta` box lying at `meta_at`.
fn heif_ranges(meta: &[u8], meta_at: u64) -> Result<Vec<(u64, u64)>, Refused> {
    const BROKEN: Refused = "heif_broken";
    let boxes = child_boxes(meta, 0, meta.len() as u64)?;
    let top = boxes.first().ok_or(BROKEN)?;
    // `meta` is a FullBox: 4 bytes version/flags before its children.
    let kids = child_boxes(meta, top.at + 4, top.end)?;
    let find = |kind: &[u8; 4]| kids.iter().find(|k| &k.kind == kind);
    let (Some(iinf), Some(iloc)) = (find(b"iinf"), find(b"iloc")) else { return Ok(Vec::new()) };

    // Which item ids are metadata.
    let mut wanted = Vec::new();
    let entries = iinf.at + 4 + if at(meta, iinf.at) == 0 { 2 } else { 4 };
    for e in child_boxes(meta, entries, iinf.end)? {
        let v = at(meta, e.at);
        if &e.kind != b"infe" || v < 2 {
            continue;
        }
        let wide = if v == 2 { 2 } else { 4 };
        let id = be(meta, e.at + 4, wide);
        let q = e.at + 4 + wide + 2; // item_protection_index in between
        let metadata = match sub(meta, q, q + 4) {
            b"Exif" => true,
            b"mime" => {
                let rest = sub(meta, q + 4, e.end);
                let name = rest.split(|x| *x == 0).next().unwrap_or(&[]).to_ascii_lowercase();
                name.windows(7).any(|w| w == b"rdf+xml")
            }
            _ => false,
        };
        if metadata {
            wanted.push(id);
        }
    }
    if wanted.is_empty() {
        return Ok(Vec::new());
    }

    let idat = find(b"idat").map(|k| k.at);
    let mut ranges = Vec::new();
    let v = at(meta, iloc.at);
    let mut q = iloc.at + 4;
    let sizes = [at(meta, q) >> 4, at(meta, q) & 15, at(meta, q + 1) >> 4].map(u64::from);
    let [off_size, len_size, base_size] = sizes;
    let idx_size = if v >= 1 { u64::from(at(meta, q + 1) & 15) } else { 0 };
    q += 2;
    let wide = if v < 2 { 2 } else { 4 };
    let count = be(meta, q, wide);
    q += wide;
    let known = |n: u64| if matches!(n, 0 | 4 | 8) { Ok(()) } else { Err(BROKEN) };
    for _ in 0..count {
        if q >= meta.len() as u64 {
            break; // more items than lie here: nothing further can be named
        }
        let id = be(meta, q, wide);
        q += wide;
        let method = if v >= 1 { be(meta, q, 2) & 15 } else { 0 };
        q += if v >= 1 { 4 } else { 2 }; // construction method, data_reference_index
        known(base_size)?;
        let base = be(meta, q, base_size);
        q += base_size;
        let extents = be(meta, q, 2);
        q += 2;
        let mine = wanted.contains(&id);
        if extents > 0 {
            known(off_size)?;
            known(len_size)?;
        }
        for _ in 0..extents {
            q += idx_size;
            let off = be(meta, q, off_size);
            q += off_size;
            let len = be(meta, q, len_size);
            q += len_size;
            if q > iloc.end || (mine && len == 0) {
                return Err(BROKEN);
            }
            if !mine {
                if idx_size + off_size + len_size == 0 {
                    break; // every further extent reads the same nothing
                }
                continue;
            }
            let start = match (method, idat) {
                (0, _) => base.saturating_add(off),
                (1, Some(idat)) => (meta_at + idat).saturating_add(base).saturating_add(off),
                _ => return Err(BROKEN),
            };
            ranges.push((start, start.saturating_add(len)));
        }
    }
    Ok(ranges)
}

async fn heif(file: &Source) -> Result<Vec<Part>, Refused> {
    const BROKEN: Refused = "heif_broken";
    let mut ranges = Vec::new();
    let mut i = 0;
    while i + 8 <= file.size {
        let h = file.read(i, i + 16).await?;
        let kind = sub(&h, 4, 8);
        if be(&h, 0, 4) == 1 && h.len() < 16 && kind != b"meta" {
            break; // a cut-off box at the very end names nothing
        }
        let room = file.size - i;
        let size = match be(&h, 0, 4) {
            1 => be(&h, 8, 8),
            0 => room,
            n => n,
        };
        if size < 8 || size > room {
            return Err(BROKEN);
        }
        if kind == b"meta" {
            ranges.extend(heif_ranges(&file.read(i, i + size).await?, i)?);
        }
        i += size;
    }
    ranges.sort_by_key(|r| r.0);
    let mut out = Out::default();
    let mut done = 0;
    for (from, to) in ranges {
        if from < done || to > file.size {
            return Err(BROKEN);
        }
        out.range(done, from);
        out.0.push(Part::Zeros(to - from));
        done = to;
    }
    out.range(done, file.size);
    Ok(out.0)
}

// ── audio: MP3, AAC, WAV, FLAC, Ogg Opus, Ogg Vorbis ───────────────────────

const AUDIO_BROKEN: Refused = "audio_broken";

/// Length of the ID3v2 tag starting at `b[0]` (header, body, footer), 0 for none.
fn id3v2_length(b: &[u8]) -> Result<u64, Refused> {
    if b.len() < 10 || !b.starts_with(b"ID3") {
        return Ok(0);
    }
    if !(2..=4).contains(&b[3]) {
        return Err(AUDIO_BROKEN);
    }
    Ok(10 + synchsafe(b, 6)? + if b[5] & 0x10 != 0 { 10 } else { 0 })
}

/// Where the audio ends once the tags at the end of the file are cut off:
/// ID3v1 (with an enhanced „TAG+“ block), APEv2, Lyrics3v2 and an ID3v2 tag
/// written behind the audio (its footer „3DI“), in any order.
async fn audio_tail_end(file: &Source, from: u64) -> Result<u64, Refused> {
    let mut end = file.size;
    loop {
        let tail = file.read(from.max(end.saturating_sub(256)), end).await?;
        let len = tail.len() as u64;
        // The last `n` bytes, `None` when there are fewer.
        let last = |n: u64| len.checked_sub(n).map(|i| sub(&tail, i, len));
        let gone = if last(128).is_some_and(|t| t.starts_with(b"TAG")) {
            let v1 = end - 128;
            match v1.checked_sub(227).filter(|p| *p >= from) {
                Some(p) if file.read(p, p + 4).await? == b"TAG+" => 128 + 227,
                _ => 128,
            }
        } else if let Some(t) = last(32).filter(|t| t.starts_with(b"APETAGEX")) {
            let size = le(t, 12, 4);
            if size < 32 {
                return Err(AUDIO_BROKEN);
            }
            size + if t[23] & 0x80 != 0 { 32 } else { 0 }
        } else if let Some(t) = last(15).filter(|t| t.ends_with(b"LYRICS200")) {
            let digits: String = t[..6].iter().map(|x| char::from(*x)).collect();
            let size = crate::js::string_to_number(&digits);
            if size.fract() != 0.0 || !(0.0..1e9).contains(&size) {
                return Err(AUDIO_BROKEN);
            }
            15 + size as u64
        } else if let Some(t) = last(10).filter(|t| t.starts_with(b"3DI")) {
            20 + synchsafe(t, 6)?
        } else {
            return Ok(end);
        };
        end = end.checked_sub(gone).filter(|e| *e >= from).ok_or(AUDIO_BROKEN)?;
    }
}

async fn wav(file: &Source, from: u64) -> Result<Vec<Part>, Refused> {
    let mut body = Out::default();
    let mut i = from + 12;
    while i + 8 <= file.size {
        let h = file.read(i, i + 8).await?;
        let len = le(&h, 4, 4);
        // A recorder that never finished writing leaves a too long last chunk — it runs to the end.
        let end = file.size.min(i + 8 + len + len % 2);
        // The chunks that carry words, not sound.
        if !matches!(sub(&h, 0, 4), b"LIST" | b"id3 " | b"ID3 " | b"bext" | b"iXML" | b"_PMX") {
            body.range(i, end);
        }
        i = end;
    }
    Ok(riff(b"WAVE", body))
}

async fn flac(file: &Source, from: u64) -> Result<Vec<Part>, Refused> {
    let mut kept: Vec<(u8, u64, u64)> = Vec::new();
    let mut i = from + 4;
    loop {
        let h = file.read(i, i + 4).await?;
        let kind = at(&h, 0) & 0x7f;
        let end = i + 4 + be(&h, 1, 3);
        if h.len() < 4 || kind == 127 || end > file.size || (kept.is_empty() && kind != 0) {
            return Err(AUDIO_BROKEN);
        }
        // PADDING, APPLICATION (any program's own data), VORBIS_COMMENT and PICTURE go.
        if !matches!(kind, 1 | 2 | 4 | 6) {
            kept.push((kind, i + 4, end));
        }
        i = end;
        if h[0] & 0x80 != 0 {
            break;
        }
    }
    let end = audio_tail_end(file, i).await?;
    let mut out = Out::default();
    out.made(b"fLaC");
    let count = kept.len();
    for (k, (kind, a, b)) in kept.into_iter().enumerate() {
        let size = ((b - a) as u32).to_be_bytes();
        out.made(&[if k + 1 == count { 0x80 | kind } else { kind }, size[1], size[2], size[3]]);
        out.range(a, b);
    }
    out.range(i, end);
    Ok(out.0)
}

// Ogg: pages of up to 255 segments; a segment shorter than 255 ends a packet.

const OGG_CRC: [u32; 256] = {
    let mut t = [0u32; 256];
    let mut n = 0;
    while n < 256 {
        let mut c = (n as u32) << 24;
        let mut k = 0;
        while k < 8 {
            c = if c & 0x8000_0000 != 0 { (c << 1) ^ 0x04c1_1db7 } else { c << 1 };
            k += 1;
        }
        t[n] = c;
        n += 1;
    }
    t
};

/// The page's checksum (CRC-32, polynomial 0x04c11db7, no reflection) set
/// into it, taken with its own field zeroed.
fn set_ogg_crc(page: &mut [u8]) {
    put(page, 22, &[0; 4]);
    let c = page.iter().fold(0u32, |c, x| (c << 8) ^ OGG_CRC[usize::from((c >> 24) as u8 ^ x)]);
    put(page, 22, &c.to_le_bytes());
}

/// One fresh page carrying the given segments of packet data.
fn ogg_page(flags: u8, ends_packet: bool, serial: u32, seq: u32, segs: &[u8], body: &[u8]) -> Vec<u8> {
    let mut page = Vec::with_capacity(27 + segs.len() + body.len());
    page.extend_from_slice(b"OggS\0");
    page.push(flags);
    // No packet ends here: granule −1.
    page.extend_from_slice(&[if ends_packet { 0 } else { 0xff }; 8]);
    page.extend_from_slice(&serial.to_le_bytes());
    page.extend_from_slice(&seq.to_le_bytes());
    page.extend_from_slice(&[0; 4]);
    page.push(segs.len() as u8);
    page.extend_from_slice(segs);
    page.extend_from_slice(body);
    set_ogg_crc(&mut page);
    page
}

fn lace(packet: &[u8]) -> Vec<u8> {
    let mut l = vec![255; packet.len() / 255];
    l.push((packet.len() % 255) as u8);
    l
}

/// The header packets laid on pages: the first alone on page 0, the rest
/// together from page 1. How many pages, and their bytes.
fn ogg_header_pages(packets: &[Vec<u8>], serial: u32, eos: bool) -> (u32, Vec<u8>) {
    let Some((first, rest)) = packets.split_first() else { return (0, Vec::new()) };
    let mut out = ogg_page(0x02, true, serial, 0, &lace(first), first);
    let segs: Vec<u8> = rest.iter().flat_map(|p| lace(p)).collect();
    let body = rest.concat();
    let (mut pages, mut from, mut continued) = (1, 0, false);
    let mut chunks = segs.chunks(255).peekable();
    while let Some(chunk) = chunks.next() {
        let to = from + chunk.iter().map(|x| usize::from(*x)).sum::<usize>();
        let last = chunks.peek().is_none();
        let flags = u8::from(continued) | if last && eos { 0x04 } else { 0 };
        let ends = chunk.iter().any(|x| *x < 255);
        out.extend_from_slice(&ogg_page(flags, ends, serial, pages, chunk, body.get(from..to).unwrap_or(&[])));
        continued = chunk.last() == Some(&255);
        pages += 1;
        from = to;
    }
    (pages, out)
}

struct OggStream {
    /// Header packets still to come; 0 = done.
    need: usize,
    packets: Vec<Vec<u8>>,
    partial: Vec<u8>,
    old_pages: u32,
    eos: bool,
    /// How far the later pages' numbers move.
    delta: u32,
    opus: bool,
}

/// `b` is the file from `base` on.
fn ogg(b: &[u8], base: u64) -> Result<Vec<Part>, Refused> {
    let len = b.len() as u64;
    // `None` = a stream passed through (Skeleton, Theora …).
    let mut streams: BTreeMap<u32, Option<OggStream>> = BTreeMap::new();
    let mut out = Out::default();
    let mut i = 0;
    while i < len {
        let segs_at = i + 27;
        let body_at = segs_at + u64::from(at(b, i + 26));
        if body_at > len || sub(b, i, i + 5) != b"OggS\0" {
            return Err(AUDIO_BROKEN);
        }
        let segs = sub(b, segs_at, body_at);
        let end = body_at + segs.iter().map(|x| u64::from(*x)).sum::<u64>();
        if end > len {
            return Err(AUDIO_BROKEN);
        }
        let flags = at(b, i + 5);
        let serial = le(b, i + 14, 4) as u32;
        if flags & 0x02 != 0 {
            let head = sub(b, body_at, end);
            let opus = head.starts_with(b"OpusHead");
            streams.insert(serial, (opus || head.starts_with(b"\x01vorbis")).then(|| OggStream {
                need: if opus { 2 } else { 3 },
                packets: Vec::new(),
                partial: Vec::new(),
                old_pages: 0,
                eos: false,
                delta: 0,
                opus,
            }));
        }
        match streams.get_mut(&serial).ok_or(AUDIO_BROKEN)? {
            Some(st) if st.need > 0 => {
                st.old_pages += 1;
                st.eos |= flags & 0x04 != 0;
                let mut from = body_at;
                for size in segs {
                    if st.need == 0 {
                        return Err(AUDIO_BROKEN); // sound on a header page
                    }
                    st.partial.extend_from_slice(sub(b, from, from + u64::from(*size)));
                    from += u64::from(*size);
                    if *size < 255 {
                        st.packets.push(std::mem::take(&mut st.partial));
                        st.need -= 1;
                    }
                }
                if st.need == 0 {
                    // The empty comment header: no vendor string, no entries.
                    let (head, empty): (&[u8], &[u8]) = if st.opus {
                        (b"OpusTags", b"OpusTags\0\0\0\0\0\0\0\0")
                    } else {
                        (b"\x03vorbis", b"\x03vorbis\0\0\0\0\0\0\0\0\x01")
                    };
                    let comment = st.packets.get_mut(1).filter(|c| c.starts_with(head)).ok_or(AUDIO_BROKEN)?;
                    *comment = empty.to_vec();
                    let (pages, bytes) = ogg_header_pages(&st.packets, serial, st.eos);
                    st.delta = pages.wrapping_sub(st.old_pages);
                    st.packets = Vec::new();
                    out.made(&bytes);
                }
            }
            Some(st) if st.delta != 0 => {
                let mut page = sub(b, i, end).to_vec();
                put(&mut page, 18, &(le(b, i + 18, 4) as u32).wrapping_add(st.delta).to_le_bytes());
                set_ogg_crc(&mut page);
                out.made(&page);
            }
            _ => out.range(base + i, base + end),
        }
        i = end;
    }
    if streams.values().flatten().any(|st| st.need > 0) {
        return Err(AUDIO_BROKEN);
    }
    Ok(out.0)
}

/// `None` when it is no MP3, AAC, WAV, FLAC or Ogg file, or carries no tags.
/// Only WAV chunk heads, FLAC metadata and the tails are read for the first
/// four; an Ogg file is read whole.
async fn audio(file: &Source) -> Outcome {
    let mut from = 0;
    loop {
        let len = id3v2_length(&file.read(from, from + 10).await?)?;
        if len == 0 {
            break;
        }
        from += len;
        if from > file.size {
            return Err(AUDIO_BROKEN);
        }
    }
    let head = file.read(from, from + 12).await?;
    if head.starts_with(b"RIFF") && sub(&head, 8, 12) == b"WAVE" {
        return wav(file, from).await.map(Some);
    }
    if head.starts_with(b"fLaC") {
        return flac(file, from).await.map(Some);
    }
    if head.starts_with(b"OggS") {
        return ogg(&file.read(from, file.size).await?, from).map(Some);
    }
    // An MPEG audio frame (MP3) or an ADTS frame (AAC).
    let frame = at(&head, 0) == 0xff && at(&head, 1) & 0xe0 == 0xe0;
    if from == 0 && !frame {
        return Ok(None);
    }
    let end = audio_tail_end(file, from).await?;
    if from == 0 && end == file.size {
        return Ok(None);
    }
    let mut out = Out::default();
    out.range(from, end);
    Ok(Some(out.0))
}
