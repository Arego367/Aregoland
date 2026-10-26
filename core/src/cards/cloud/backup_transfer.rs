//! The backup's byte transfer to the user's own cloud (3835az; TS
//! `src/app/lib/cloud-backup-transfer.ts`; card 10 10.42).
//!
//! The device signs every request itself with the access it holds and talks
//! to the provider directly — the server never sees bytes, access or a list
//! of the packages (486k, 486t). What moved here are the rules; the request
//! itself, its time limit and the transfer gate stay the web's:
//!
//! * **Which provider** the transfer reaches: an S3-compatible one; WebDAV
//!   needs the native path that is not wired yet; anything else is refused.
//! * **The access** read into an S3 config — the same reader as the storage
//!   adapters (3835j), with the backup's own refusal.
//! * **Signing** (AWS SigV4, path style) on the storage adapters' signer: an
//!   object request (`/{bucket}/{key}`, also for an empty key) and the
//!   bucket-level listing with its canonical query.
//! * **The listing** (ListObjectsV2): each `<Contents>` block's key, change
//!   time and size, and the next page's token — read the way the web read it
//!   (a regular expression, not an XML parser: the first `<Key>…</Key>` in a
//!   block, `parseInt` for the size, `<IsTruncated>` without regard to ASCII
//!   case, the five entities in their order).
//! * **A network error**: the request never reached the provider (in a
//!   browser almost always a missing CORS rule) — the code stays in the
//!   message text, so it survives being reduced to a string.

use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

use super::provider_url::Parts;
use super::storage::{self, rfc3986, s3_key, S3Config, Signed};

pub const NETWORK_CODE: &str = "backup_transfer_network";
pub const NO_ACCESS: &str = "backup_transfer_no_cloud_access";
pub const CONFIG_INCOMPLETE: &str = "backup_transfer_s3_config_incomplete";

/// How a provider is reached (`ensureSupported`, `isBackupTransferAvailable`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Reach {
    S3,
    /// WebDAV: no direct way from a browser (CORS), the native one not yet wired.
    NativeRequired,
    Unsupported,
}

impl Reach {
    pub fn name(self) -> &'static str {
        match self {
            Reach::S3 => "s3",
            Reach::NativeRequired => "nativeRequired",
            Reach::Unsupported => "unsupported",
        }
    }
}

pub fn reach(provider: &str) -> Reach {
    match provider {
        "custom-s3" | "s3" => Reach::S3,
        "webdav" => Reach::NativeRequired,
        _ => Reach::Unsupported,
    }
}

/// `isBackupTransferNetworkError` on the message text.
pub fn is_network(message: &str) -> bool {
    message.contains(NETWORK_CODE)
}

/// `readS3Config`; `None` where the access misses a field.
pub fn config(access_config: &Jv, parts: Option<&Parts>) -> Result<Option<S3Config>, CoreError> {
    match storage::read_s3_config(access_config, parts) {
        Ok(c) => Ok(Some(c)),
        Err(CoreError::Format(m)) if m == "storage: storage_adapter_s3_config_incomplete" => Ok(None),
        Err(e) => Err(e),
    }
}

/// `signS3Request`: an object request; the key's segments each encoded.
pub fn sign_object(cfg: &S3Config, endpoint: &Parts, method: &str, key: &str, payload_hash: &str, now_ms: i64) -> Signed {
    let uri = format!("{}/{}/{}", cfg.path_prefix, rfc3986(&cfg.bucket), s3_key(key));
    storage::sign_uri(cfg, endpoint, method, &uri, None, payload_hash, now_ms)
}

/// `signS3Query`: the bucket-level GET of a listing page.
pub fn sign_list(cfg: &S3Config, endpoint: &Parts, prefix: &str, token: Option<&str>, now_ms: i64) -> Signed {
    let mut params = vec![("list-type".to_string(), "2".to_string()), ("prefix".to_string(), prefix.to_string())];
    if let Some(t) = token.filter(|t| !t.is_empty()) {
        params.push(("continuation-token".to_string(), t.to_string()));
    }
    let uri = format!("{}/{}", cfg.path_prefix, rfc3986(&cfg.bucket));
    storage::sign_uri(cfg, endpoint, "GET", &uri, Some(&params), storage::EMPTY_SHA256, now_ms)
}

/// One object of a listing.
#[derive(Debug, Clone, PartialEq)]
pub struct Listed {
    pub storage_key: String,
    pub last_modified: String,
    pub size_bytes: f64,
}

/// `parseListObjectsXml`: the objects and the next page's token.
pub fn parse_listing(xml: &str) -> (Vec<Listed>, Option<String>) {
    let mut objects = Vec::new();
    let mut at = 0;
    // `/<Contents>[\s\S]*?<\/Contents>/g`: each block up to its first close.
    while let Some(block) = between(&xml[at..], "<Contents>", "</Contents>", true) {
        let (start, end) = (at + block.0, at + block.1);
        let text = &xml[start..end];
        at = end;
        let Some(key) = inner(text, "Key").filter(|k| !k.is_empty()) else { continue };
        objects.push(Listed {
            storage_key: decode_entities(key),
            last_modified: inner(text, "LastModified").unwrap_or("").to_string(),
            size_bytes: inner(text, "Size").and_then(parse_int).filter(|n| *n != 0.0).unwrap_or(0.0),
        });
    }
    let token = if truncated(xml) { inner(xml, "NextContinuationToken").filter(|t| !t.is_empty()).map(decode_entities) } else { None };
    (objects, token)
}

/// The byte range of the first `open … close` (with both tags when `whole`).
fn between(s: &str, open: &str, close: &str, whole: bool) -> Option<(usize, usize)> {
    let o = s.find(open)?;
    let c = o + open.len() + s[o + open.len()..].find(close)?;
    Some(if whole { (o, c + close.len()) } else { (o + open.len(), c) })
}

/// `/<tag>([\s\S]*?)<\/tag>/`'s group.
fn inner<'a>(s: &'a str, tag: &str) -> Option<&'a str> {
    between(s, &format!("<{tag}>"), &format!("</{tag}>"), false).map(|(a, b)| &s[a..b])
}

/// `decodeXmlEntities`: each entity replaced through the whole text, in order.
fn decode_entities(s: &str) -> String {
    s.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'")
}

/// JavaScript's `\s`.
fn js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

/// `/<IsTruncated>\s*true\s*<\/IsTruncated>/i` — only ASCII letters fold (a
/// non-unicode JavaScript pattern never folds a non-ASCII character to ASCII).
fn truncated(xml: &str) -> bool {
    let starts = |s: &str, p: &str| s.len() >= p.len() && s.as_bytes()[..p.len()].eq_ignore_ascii_case(p.as_bytes());
    xml.char_indices().any(|(i, _)| {
        let mut s = &xml[i..];
        if !starts(s, "<IsTruncated>") {
            return false;
        }
        s = s["<IsTruncated>".len()..].trim_start_matches(js_space);
        if !starts(s, "true") {
            return false;
        }
        s = s[4..].trim_start_matches(js_space);
        starts(s, "</IsTruncated>")
    })
}

/// `parseInt(s, 10)`; `None` for NaN.
fn parse_int(s: &str) -> Option<f64> {
    let s = s.trim_start_matches(|c: char| js_space(c) || c == '\u{2028}' || c == '\u{2029}');
    let (neg, rest) = match s.as_bytes().first() {
        Some(b'-') => (true, &s[1..]),
        Some(b'+') => (false, &s[1..]),
        _ => (false, s),
    };
    let digits: &str = &rest[..rest.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest.len())];
    if digits.is_empty() {
        return None;
    }
    let n: f64 = digits.parse().ok()?;
    Some(if neg { -n } else { n })
}
