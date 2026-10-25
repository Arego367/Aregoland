//! The backup engine's paths and versions (3835ax; TS
//! `src/app/lib/cloud-backup-engine.ts`; card 10 10.40). Pure rules — the
//! listing, the downloads and the run stay on the web.
//!
//! * **Paths.** A category's package: `Aregoland/<tile>/<category>.<device>.bkv1`;
//!   a single element: `Aregoland-Dateien/<tile>/<category>/[<kind>/]<id>.<ms>.<device>.bbv1`
//!   (`.bcv1` for a chunked element's marker); ids and devices base64url, the
//!   change time in milliseconds (it decides which version wins), the media
//!   kind a segment of its own (an element from before kinds has none). Paths
//!   are read back the way the web did (JavaScript's `Number`, a forgiving
//!   `atob`, broken UTF-8 as U+FFFD); a broken one reads as nothing.
//! * **Windows** (1629x, 1753): only the provider's stamp from the listing
//!   says whether an object was laid before a cutoff — a package without the
//!   sealed note before 2026-09-06T19:17:07Z, an unsealed element before
//!   2026-09-16T18:56Z.
//! * **The sealed note** (1629j): inside the encryption, `{v: 1, writtenAt,
//!   deviceId, category}`. A package is refused without it (after the
//!   rollout), when it belongs to another path, and when its stand is
//!   strictly older than one already seen from this path (`<`, not `<=` —
//!   the same stand again is the rescue, 1629am).
//! * **Ranking**: per category newest first; element candidates by path
//!   time, sealed before unsealed, then by path — all of them, so a worthless
//!   newest one cannot hide every honest version.

use base64::engine::general_purpose::{GeneralPurpose, GeneralPurposeConfig, URL_SAFE_NO_PAD};
use base64::engine::DecodePaddingMode;
use base64::{alphabet, Engine};

use crate::formats::cloud::{is_legacy_eudi_window, part_key};
use crate::jsv::jv::Jv;
use crate::transport::sync::json::{civil_from_days, parse_iso};

pub const ROOT_FOLDER_NAME: &str = "Aregoland";
pub const BINARY_ROOT_FOLDER_NAME: &str = "Aregoland-Dateien";
const PACKAGE_SUFFIX: &str = ".bkv1";
const ELEMENT_SUFFIX: &str = ".bbv1";
const MARKER_SUFFIX: &str = ".bcv1";
/// 1629x: the sealed note went live (18c87b22).
const PACKET_META_CUTOFF_MS: i64 = 1_788_722_227_000;
/// 1753: elements are sealed since.
const ELEMENT_BINDING_CUTOFF_MS: i64 = 1_789_584_960_000;
pub const PACKET_META_KEY: &str = "__aregoland_backup_meta";
const KINDS: [&str; 3] = ["photo", "voice", "file"];

/// `Date.parse` for the forms the app writes; anything else NaN.
fn date_parse(s: &str) -> f64 {
    parse_iso(s).map_or(f64::NAN, |m| m as f64)
}

/// `new Date(ms).toISOString()`, or none where JavaScript throws (beyond
/// ±8.64e15 ms); years outside 0..=9999 in the expanded form.
pub fn js_iso(ms: f64) -> Option<String> {
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return None;
    }
    let ms = ms.trunc() as i64;
    let days = ms.div_euclid(86_400_000);
    let rest = ms.rem_euclid(86_400_000);
    let (y, m, d) = civil_from_days(days);
    let year = if (0..=9999).contains(&y) { format!("{y:04}") } else { format!("{}{:06}", if y < 0 { '-' } else { '+' }, y.abs()) };
    Some(format!("{year}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rest / 3_600_000, rest / 60_000 % 60, rest / 1000 % 60, rest % 1000))
}

/// JavaScript's `Number(text)` for decimal text (white space trimmed, empty
/// is 0); the hex/octal/binary and `Infinity` forms are no path's.
pub fn js_number(s: &str) -> f64 {
    let t = s.trim_matches(|c: char| c.is_whitespace() || c == '\u{FEFF}');
    if t.is_empty() {
        return 0.0;
    }
    let body = t.strip_prefix(['+', '-']).unwrap_or(t);
    let (mant, exp) = match body.find(['e', 'E']) {
        Some(i) => (&body[..i], Some(&body[i + 1..])),
        None => (body, None),
    };
    let digits_ok = {
        let mut parts = mant.splitn(2, '.');
        let a = parts.next().unwrap_or("");
        let b = parts.next();
        a.bytes().all(|c| c.is_ascii_digit()) && b.is_none_or(|b| b.bytes().all(|c| c.is_ascii_digit())) && (!a.is_empty() || b.is_some_and(|b| !b.is_empty()))
    };
    let exp_ok = exp.is_none_or(|e| {
        let e = e.strip_prefix(['+', '-']).unwrap_or(e);
        !e.is_empty() && e.bytes().all(|c| c.is_ascii_digit())
    });
    if !(digits_ok && exp_ok) {
        return f64::NAN;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

/// `b64urlEncode`: UTF-8 bytes, base64url without padding.
pub fn b64url_encode(s: &str) -> String {
    URL_SAFE_NO_PAD.encode(s.as_bytes())
}

/// `b64urlDecode`: the url alphabet mapped back, padded, then read as `atob`
/// reads (forgiving base64), the bytes as UTF-8 with U+FFFD for broken ones.
pub fn b64url_decode(s: &str) -> Option<String> {
    let mut t: String = s.replace('-', "+").replace('_', "/");
    let pad = (s.encode_utf16().count() + 3) % 4;
    t.push_str(&"==="[pad..]);
    // forgiving-base64: ASCII white space out, then up to two `=` when the
    // length is a multiple of 4; a length of 4n+1 or anything else fails.
    let mut u: String = t.chars().filter(|c| !matches!(c, '\t' | '\n' | '\x0c' | '\r' | ' ')).collect();
    if u.len() % 4 == 0 {
        for _ in 0..2 {
            if u.ends_with('=') {
                u.pop();
            }
        }
    }
    if u.len() % 4 == 1 || !u.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'+' || c == b'/') {
        return None;
    }
    let engine = GeneralPurpose::new(&alphabet::STANDARD, GeneralPurposeConfig::new().with_decode_allow_trailing_bits(true).with_decode_padding_mode(DecodePaddingMode::RequireNone));
    engine.decode(u.as_bytes()).ok().map(|b| String::from_utf8_lossy(&b).into_owned())
}

/// The part after the last `/`.
fn file_of(key: &str) -> &str {
    key.rsplit('/').next().unwrap_or(key)
}

// ── paths ───────────────────────────────────────────────────────────────────

/// `backupObjectKey`.
pub fn package_key(folder: &str, category: &str, device: &str) -> String {
    format!("{ROOT_FOLDER_NAME}/{folder}/{category}.{}{PACKAGE_SUFFIX}", b64url_encode(device))
}

/// `parseBackupObjectKey`: `{category, deviceId}`.
pub fn parse_package_key(key: &str) -> Option<Jv> {
    let core = file_of(key).strip_suffix(PACKAGE_SUFFIX)?;
    let dot = core.find('.').filter(|&d| d > 0)?;
    let device = b64url_decode(&core[dot + 1..])?;
    let mut o = Jv::obj();
    o.set("category", Jv::s(&core[..dot]));
    o.set("deviceId", Jv::s(&device));
    Some(Jv::Obj(o))
}

/// `binaryObjectKey`; refuses a change time that is no date.
pub fn element_key(folder: &str, category: &str, item: &str, updated_at: &str, device: &str, kind: Option<&str>) -> Result<String, String> {
    let ms = date_parse(updated_at);
    if ms.is_nan() {
        return Err(format!("binary_item_bad_updatedAt: {item}"));
    }
    let kind_seg = kind.filter(|k| !k.is_empty()).map(|k| format!("{k}/")).unwrap_or_default();
    Ok(format!("{BINARY_ROOT_FOLDER_NAME}/{folder}/{category}/{kind_seg}{}.{}.{}{ELEMENT_SUFFIX}", b64url_encode(item), ms as i64, b64url_encode(device)))
}

/// `chunkedBinaryObjectKey`: the element path with the marker's ending.
pub fn marker_key(folder: &str, category: &str, item: &str, updated_at: &str, device: &str, kind: Option<&str>) -> Result<String, String> {
    let whole = element_key(folder, category, item, updated_at, device, kind)?;
    Ok(format!("{}{MARKER_SUFFIX}", &whole[..whole.len() - ELEMENT_SUFFIX.len()]))
}

/// `binaryObjectPrefix`: a category's elements, without the kind segment.
pub fn element_prefix(folder: &str, category: &str) -> String {
    format!("{BINARY_ROOT_FOLDER_NAME}/{folder}/{category}/")
}

/// `parseBinaryObjectKey`: `{itemId, updatedAt, deviceId, kind?, chunked?}`.
pub fn parse_element_key(key: &str) -> Option<Jv> {
    let file = file_of(key);
    let chunked = file.ends_with(MARKER_SUFFIX);
    if !chunked && !file.ends_with(ELEMENT_SUFFIX) {
        return None;
    }
    let stem = &file[..file.len() - 5];
    let parts: Vec<&str> = stem.split('.').collect();
    if parts.len() != 3 {
        return None;
    }
    let ms = js_number(parts[1]);
    if !ms.is_finite() {
        return None;
    }
    // The segment before the file carries the kind, if it is a known one.
    // (`key.slice(0, lastIndexOf('/'))`: without a slash, the key minus its last unit.)
    let dir: String = match key.rfind('/') {
        Some(i) => key[..i].to_string(),
        None => {
            let mut u: Vec<u16> = key.encode_utf16().collect();
            u.pop();
            String::from_utf16_lossy(&u)
        }
    };
    let last_seg = dir.rsplit('/').next().unwrap_or("");
    let kind = KINDS.iter().find(|k| **k == last_seg);
    let item = b64url_decode(parts[0])?;
    let at = js_iso(ms)?;
    let device = b64url_decode(parts[2])?;
    let mut o = Jv::obj();
    o.set("itemId", Jv::s(&item));
    o.set("updatedAt", Jv::s(&at));
    o.set("deviceId", Jv::s(&device));
    if let Some(k) = kind {
        o.set("kind", Jv::s(k));
    }
    if chunked {
        o.set("chunked", Jv::Bool(true));
    }
    Some(Jv::Obj(o))
}

/// `objectKeysOf`: a version's objects — its marker first, then its parts.
pub fn object_keys(key: &str, parts: Option<f64>) -> Result<Vec<String>, String> {
    let n = parts.filter(|p| *p > 0.0).map_or(0, |p| p.ceil() as u64);
    let mut out = vec![key.to_string()];
    for i in 0..n {
        out.push(part_key(key, i).map_err(|e| e.to_string())?);
    }
    Ok(out)
}

// ── windows and the listing ─────────────────────────────────────────────────

fn before(stamp: Option<&str>, cutoff: i64) -> bool {
    stamp.filter(|s| !s.is_empty()).and_then(parse_iso).is_some_and(|ms| ms < cutoff)
}

/// `isPreZettelWindow`: laid (by the provider's stamp) before the sealed note existed.
pub fn pre_note(stamp: Option<&str>) -> bool {
    before(stamp, PACKET_META_CUTOFF_MS)
}

/// `isPreElementBindingWindow`: laid before elements were sealed.
pub fn pre_binding(stamp: Option<&str>) -> bool {
    before(stamp, ELEMENT_BINDING_CUTOFF_MS)
}

/// `backupObjectMetaFromListing`.
pub fn listing_meta(key: &str, last_modified: &str, size: Jv) -> Option<Jv> {
    let parsed = parse_package_key(key)?;
    let mut o = Jv::obj();
    o.set("storageKey", Jv::s(key));
    o.set("category", parsed.get("category").cloned().unwrap_or(Jv::Null));
    o.set("deviceId", parsed.get("deviceId").cloned().unwrap_or(Jv::Null));
    o.set("updatedAt", Jv::s(last_modified));
    o.set("sizeBytes", size);
    o.set("legacyEudiEligible", Jv::Bool(is_legacy_eudi_window(Some(last_modified).filter(|s| !s.is_empty()))));
    o.set("preZettelEligible", Jv::Bool(pre_note(Some(last_modified))));
    Some(Jv::Obj(o))
}

// ── the sealed note ─────────────────────────────────────────────────────────

/// `readPacketMeta`: the note inside a package, or none (from before it).
pub fn read_note(payload: &Jv) -> Option<Jv> {
    let raw = payload.get(PACKET_META_KEY).filter(|v| v.truthy())?;
    if !matches!(raw, Jv::Obj(_) | Jv::Arr(_)) {
        return None;
    }
    if !matches!(raw.get("v"), Some(Jv::Num(n)) if *n == 1.0) {
        return None;
    }
    let text = |k: &str| match raw.get(k) {
        Some(s @ Jv::Str(_)) => Some(s.clone()),
        _ => None,
    };
    let written = text("writtenAt").filter(|w| w.as_str().is_some_and(|u| !date_parse(&String::from_utf16_lossy(u)).is_nan()))?;
    let (device, category) = (text("deviceId")?, text("category")?);
    let mut o = Jv::obj();
    o.set("v", Jv::Num(1.0));
    o.set("writtenAt", written);
    o.set("deviceId", device);
    o.set("category", category);
    Some(Jv::Obj(o))
}

/// `packetVerdict`: none = take it; else `{reason, cause?}`.
pub fn verdict(note: Option<&Jv>, device: &str, pre_note_eligible: bool, category: &str, seen: Option<&str>) -> Option<Jv> {
    let refuse = |reason: &str, cause: Option<&str>| {
        let mut o = Jv::obj();
        o.set("reason", Jv::s(reason));
        if let Some(c) = cause {
            o.set("cause", Jv::s(c));
        }
        Some(Jv::Obj(o))
    };
    let Some(note) = note else {
        return if pre_note_eligible { None } else { refuse("paket_ohne_beipackzettel", Some("unsealed")) };
    };
    if !note.get("deviceId").is_some_and(|d| d.is_str(device)) || !note.get("category").is_some_and(|c| c.is_str(category)) {
        return refuse("paket_gehoert_nicht_hierher", None);
    }
    if let Some(seen) = seen.filter(|s| !s.is_empty()) {
        let written = note.get("writtenAt").and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default();
        if date_parse(&written) < date_parse(seen) {
            return refuse("stand_schon_dagewesen", Some("older"));
        }
    }
    None
}

// ── ranking ─────────────────────────────────────────────────────────────────

/// `Date.parse(x) || 0`.
fn date0(v: Option<&Jv>) -> f64 {
    let d = v.and_then(Jv::as_str).map_or(f64::NAN, |s| date_parse(&String::from_utf16_lossy(s)));
    if d.is_nan() { 0.0 } else { d }
}

/// `rankPerContentType`: per category (in order met), newest first.
pub fn rank_packages(metas: &[Jv]) -> Vec<(String, Vec<Jv>)> {
    let mut out: Vec<(String, Vec<Jv>)> = Vec::new();
    for m in metas {
        let c = m.get("category").and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default();
        match out.iter_mut().find(|(k, _)| *k == c) {
            Some((_, l)) => l.push(m.clone()),
            None => out.push((c, vec![m.clone()])),
        }
    }
    for (_, l) in &mut out {
        l.sort_by(|a, b| (date0(b.get("updatedAt")) - date0(a.get("updatedAt"))).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal));
    }
    out
}

/// `rankBinaryCandidates`' grouping and order over the accepted candidates
/// (`{storageKey, lastModified, itemId, updatedAt, deviceId, kind?, chunked?}`).
pub fn rank_elements(cands: &[Jv]) -> Vec<(String, Vec<Jv>)> {
    let mut out: Vec<(String, Vec<Jv>)> = Vec::new();
    for c in cands {
        let item = c.get("itemId").and_then(Jv::as_str).map(String::from_utf16_lossy).unwrap_or_default();
        let mut o = Jv::obj();
        for k in ["storageKey", "updatedAt", "deviceId", "lastModified"] {
            o.set(k, c.get(k).cloned().unwrap_or(Jv::Null));
        }
        if let Some(k) = c.get("kind").filter(|k| k.truthy()) {
            o.set("kind", k.clone());
        }
        if c.get("chunked").is_some_and(Jv::truthy) {
            o.set("chunked", Jv::Bool(true));
        }
        match out.iter_mut().find(|(k, _)| *k == item) {
            Some((_, l)) => l.push(Jv::Obj(o)),
            None => out.push((item, vec![Jv::Obj(o)])),
        }
    }
    let at = |c: &Jv| c.get("updatedAt").and_then(Jv::as_str).map_or(f64::NAN, |s| date_parse(&String::from_utf16_lossy(s)));
    let chunked = |c: &Jv| f64::from(u8::from(c.get("chunked").is_some_and(Jv::truthy)));
    let key = |c: &Jv| c.get("storageKey").and_then(Jv::as_str).map(<[u16]>::to_vec).unwrap_or_default();
    for (_, l) in &mut out {
        l.sort_by(|a, b| {
            let d = at(b) - at(a);
            if d != 0.0 && !d.is_nan() {
                return d.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal);
            }
            let c = chunked(b) - chunked(a);
            if c != 0.0 {
                return c.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal);
            }
            key(a).cmp(&key(b))
        });
    }
    out
}
