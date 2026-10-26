//! The storage adapters' rules of the user cloud (524ay, 2941j, 2996m, 577e;
//! TS `src/app/lib/cloud-storage-adapter.ts`, `src/app/lib/s3-endpoint.ts`).
//! The HTTP itself is the web's (fetch or the native door); the core builds
//! what goes out and reads what comes back:
//!
//! * **S3 (AWS Signature V4, path style):** the config read from a provider
//!   config (endpoint without trailing slashes, region `us-east-1` when none,
//!   bucket, keys; incomplete = `storage_adapter_s3_config_incomplete`), the
//!   endpoint's rules (plain http only in the home network; a path in the
//!   address is a prefix before `/{bucket}` — used only for configs marked
//!   `endpointPrefixSeen`, the bucket name as path not doubled), and the
//!   signature over `host;x-amz-content-sha256;x-amz-date`:
//!
//!   ```text
//!   canonical request = METHOD \n prefix/enc(bucket)[/enc(key segments)] \n sorted enc(k)=enc(v)&… \n
//!                       host:<host>\n x-amz-content-sha256:<payload hash>\n x-amz-date:<amz date>\n \n
//!                       host;x-amz-content-sha256;x-amz-date \n <payload hash>
//!   string to sign    = AWS4-HMAC-SHA256 \n <amz date> \n <date>/<region>/s3/aws4_request \n hex(SHA-256(canonical request))
//!   signing key       = HMAC(HMAC(HMAC(HMAC("AWS4"+secret, date), region), "s3"), "aws4_request")
//!   enc               = RFC 3986 (only A-Z a-z 0-9 - _ . ~ stay)
//!   ```
//!
//!   The secret key enters only the signing key, never a header. The
//!   payload hash is the web's (SHA-256 of the body it sends).
//! * **S3 answers:** the multipart upload's id (`<UploadId>`), the completion
//!   body (parts sorted by number), an embedded `<Error>` in a 200.
//! * **WebDAV / NextCloud:** the base URL without trailing slashes, the Basic
//!   auth line (UTF-8 of `user:password`, base64), a key's URL (segments
//!   encoded as `encodeURIComponent`), the parent folders a PUT creates
//!   first (MKCOL), NextCloud's DAV address, the MD5 of `OC-Checksum`.
//! * **The desktop slot binding** (`desktop_device_id`): which PC a „eigener
//!   PC" chain entry belongs to, and which binding a saved entry gets.
//!
//! The endpoint is parsed by the platform (`new URL`), as the provider URL
//! rules (`provider_url.rs`).

use crate::crypto;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::CoreError;

use super::index::js_string;
use super::provider_url::{is_local_host, Parts};

pub const EMPTY_SHA256: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
pub const DESKTOP_SLOT_DEVICE_FIELD: &str = "desktop_device_id";

fn fail(code: &str) -> CoreError {
    CoreError::Format(format!("storage: {code}"))
}

/// `String(v ?? '')`.
fn text_of(v: Option<&Jv>) -> String {
    match v {
        None | Some(Jv::Null) => String::new(),
        other => js_string(other),
    }
}

/// `encodeURIComponent`, then `!*'()` too when `strict` (RFC 3986).
fn uri_component(s: &str, strict: bool) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        let keep = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') || (!strict && matches!(b, b'!' | b'*' | b'\'' | b'(' | b')'));
        if keep {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `encodeRfc3986`.
pub fn rfc3986(s: &str) -> String {
    uri_component(s, true)
}

/// `encodeS3Key`: segment by segment, `/` kept.
pub fn s3_key(key: &str) -> String {
    key.split('/').map(rfc3986).collect::<Vec<_>>().join("/")
}

/// `canonicalQuery`: sorted names (code-unit order), RFC 3986 both sides.
pub fn canonical_query(params: &[(String, String)]) -> String {
    let mut p: Vec<&(String, String)> = params.iter().collect();
    p.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
    p.iter().map(|(k, v)| format!("{}={}", rfc3986(k), rfc3986(v))).collect::<Vec<_>>().join("&")
}

/// `decodeURIComponent` (`None` where it throws a URIError).
fn decode_component(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let h = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(h, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

// ── the S3 endpoint (s3-endpoint.ts) ────────────────────────────────────────

/// `inspectS3Endpoint`; `parts` are `new URL(endpoint.trim())`'s.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct EndpointInfo {
    pub valid: bool,
    pub scheme: String,
    pub plain_http_allowed: bool,
    pub plain_http_refused: bool,
    pub detected_prefix: String,
    pub prefix_is_bucket: bool,
    pub effective_prefix: String,
}

pub fn inspect_endpoint(bucket: &str, parts: Option<&Parts>) -> EndpointInfo {
    let Some(p) = parts else { return EndpointInfo::default() };
    if p.protocol != "http:" && p.protocol != "https:" {
        return EndpointInfo::default();
    }
    let plain = p.protocol == "http:";
    let private = is_local_host(&p.hostname);
    let detected = p.pathname.trim_end_matches('/').to_string();
    let is_bucket = !detected.is_empty() && !bucket.is_empty() && detected == format!("/{bucket}");
    EndpointInfo {
        valid: true,
        scheme: p.protocol.clone(),
        plain_http_allowed: plain && private,
        plain_http_refused: plain && !private,
        effective_prefix: if is_bucket { String::new() } else { detected.clone() },
        detected_prefix: detected,
        prefix_is_bucket: is_bucket,
    }
}

/// `s3EndpointProblem`: the refusal text's key, or none.
pub fn endpoint_problem(info: &EndpointInfo) -> Option<&'static str> {
    (info.valid && info.plain_http_refused).then_some("cloud.providers.setup.s3.httpRefused")
}

/// `s3PathPrefixFor`: the encoded prefix that goes into the request path —
/// only for configs marked `endpointPrefixSeen` (else '' as before).
pub fn path_prefix(config: &Jv, parts: Option<&Parts>) -> Result<String, CoreError> {
    if !matches!(config.get("endpointPrefixSeen"), Some(Jv::Bool(true))) {
        return Ok(String::new());
    }
    let info = inspect_endpoint(&text_of(config.get("bucket")), parts);
    let mut out = String::new();
    for seg in info.effective_prefix.split('/').filter(|s| !s.is_empty()) {
        let decoded = decode_component(seg).ok_or_else(|| CoreError::Format("URIError: URI malformed".into()))?;
        out.push('/');
        out.push_str(&rfc3986(&decoded));
    }
    Ok(out)
}

// ── S3 ──────────────────────────────────────────────────────────────────────

/// `S3Config`.
#[derive(Debug, Clone)]
pub struct S3Config {
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub access_key: String,
    pub secret_key: String,
    pub path_prefix: String,
}

/// `readS3Config`; `parts` are those of the endpoint (for the prefix).
pub fn read_s3_config(config: &Jv, parts: Option<&Parts>) -> Result<S3Config, CoreError> {
    let endpoint = text_of(config.get("endpoint")).trim_end_matches('/').to_string();
    let bucket = text_of(config.get("bucket"));
    let access_key = text_of(config.get("accessKey"));
    let secret_key = text_of(config.get("secretKey"));
    let region = match text_of(config.get("region")) {
        r if r.is_empty() => "us-east-1".to_string(),
        r => r,
    };
    if endpoint.is_empty() || bucket.is_empty() || access_key.is_empty() || secret_key.is_empty() {
        return Err(fail("storage_adapter_s3_config_incomplete"));
    }
    Ok(S3Config { endpoint, region, bucket, access_key, secret_key, path_prefix: path_prefix(config, parts)? })
}

/// A signed request: the URL and the three headers.
pub struct Signed {
    pub url: String,
    pub authorization: String,
    pub content_sha256: String,
    pub amz_date: String,
}

/// `amzDateStamp`: `20261021T120000Z` and `20261021`.
fn amz_date(now_ms: i64) -> (String, String) {
    let iso = crate::transport::sync::json::iso(now_ms);
    let amz: String = iso.chars().filter(|c| *c != ':' && *c != '-').collect();
    let amz = match amz.find('.') {
        Some(i) => format!("{}{}", &amz[..i], &amz[i + 4..]),
        None => amz,
    };
    let stamp = amz[..8].to_string();
    (amz, stamp)
}

/// `signS3`: `endpoint` = the parse of `cfg.endpoint` (host, and the origin
/// as `protocol//host`).
pub fn sign_s3(cfg: &S3Config, endpoint: &Parts, method: &str, object_key: &str, query: Option<&[(String, String)]>, payload_hash: &str, now_ms: i64) -> Signed {
    let uri = if object_key.is_empty() {
        format!("{}/{}", cfg.path_prefix, rfc3986(&cfg.bucket))
    } else {
        format!("{}/{}/{}", cfg.path_prefix, rfc3986(&cfg.bucket), s3_key(object_key))
    };
    sign_uri(cfg, endpoint, method, &uri, query, payload_hash, now_ms)
}

/// [`sign_s3`] on a canonical path the caller built (the backup transfer
/// signs `/{bucket}/` for an empty object key, 3835az).
pub fn sign_uri(cfg: &S3Config, endpoint: &Parts, method: &str, uri: &str, query: Option<&[(String, String)]>, payload_hash: &str, now_ms: i64) -> Signed {
    let query = query.map(canonical_query).unwrap_or_default();
    let (amz, stamp) = amz_date(now_ms);
    let headers = format!("host:{}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz}\n", endpoint.host);
    let signed_headers = "host;x-amz-content-sha256;x-amz-date";
    let canonical = [method, uri, &query, &headers, signed_headers, payload_hash].join("\n");
    let scope = format!("{stamp}/{}/s3/aws4_request", cfg.region);
    let to_sign = format!("AWS4-HMAC-SHA256\n{amz}\n{scope}\n{}", crypto::hex(&crypto::sha256(&[canonical.as_bytes()])));
    let k_date = crypto::hmac_sha256(format!("AWS4{}", cfg.secret_key).as_bytes(), &[stamp.as_bytes()]);
    let k_region = crypto::hmac_sha256(&k_date, &[cfg.region.as_bytes()]);
    let k_service = crypto::hmac_sha256(&k_region, &[b"s3"]);
    let k_signing = crypto::hmac_sha256(&k_service, &[b"aws4_request"]);
    let signature = crypto::hex(&crypto::hmac_sha256(&k_signing, &[to_sign.as_bytes()]));
    let origin = format!("{}//{}", endpoint.protocol, endpoint.host);
    Signed {
        url: format!("{origin}{uri}{}", if query.is_empty() { String::new() } else { format!("?{query}") }),
        authorization: format!("AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed_headers}, Signature={signature}", cfg.access_key),
        content_sha256: payload_hash.to_string(),
        amz_date: amz,
    }
}

/// `xmlTag`: the first `<tag>…</tag>`'s content.
pub fn xml_tag(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&close)? + start;
    Some(xml[start..end].to_string())
}

/// The completion body of a multipart upload, parts sorted by number.
pub fn complete_body(parts: &mut [(f64, String)]) -> String {
    parts.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut out = String::from("<CompleteMultipartUpload>");
    for (n, etag) in parts.iter() {
        out.push_str(&format!("<Part><PartNumber>{}</PartNumber><ETag>{etag}</ETag></Part>", crate::js::js_num(*n)));
    }
    out.push_str("</CompleteMultipartUpload>");
    out
}

/// A 200 that still carries `<Error>`.
pub fn has_error(text: &str) -> bool {
    text.contains("<Error>")
}

// ── WebDAV / NextCloud ──────────────────────────────────────────────────────

/// The base URL and the Basic auth line of a WebDAV config.
pub fn webdav(url: &str, username: &str, password: &str) -> Result<(String, String), CoreError> {
    if url.is_empty() || username.is_empty() {
        return Err(fail("storage_adapter_webdav_config_incomplete"));
    }
    let base = url.trim_end_matches('/').to_string();
    let auth = format!("Basic {}", crypto::b64(format!("{username}:{password}").as_bytes()));
    Ok((base, auth))
}

/// A key's URL under the base (segments as `encodeURIComponent`).
pub fn webdav_url(base: &str, key: &str) -> String {
    format!("{base}/{}", key.split('/').map(|s| uri_component(s, false)).collect::<Vec<_>>().join("/"))
}

/// The parent folders a PUT of `key` creates first, outermost first.
pub fn webdav_parents(base: &str, key: &str) -> Vec<String> {
    let segs: Vec<&str> = key.split('/').filter(|s| !s.is_empty()).collect();
    let mut cur = String::new();
    let mut out = Vec::new();
    for seg in segs.iter().take(segs.len().saturating_sub(1)) {
        if !cur.is_empty() {
            cur.push('/');
        }
        cur.push_str(&uri_component(seg, false));
        out.push(format!("{base}/{cur}"));
    }
    out
}

/// NextCloud's DAV address of a user (`resolveStorageAdapter`).
pub fn nextcloud_dav(url: &str, user: &str) -> String {
    format!("{}/remote.php/dav/files/{}", url.trim_end_matches('/'), uri_component(user, false))
}

/// The MD5 in NextCloud's `OC-Checksum: MD5:<hex> SHA1:<hex>`.
pub fn oc_md5(header: &str) -> Option<String> {
    // `/MD5:([0-9a-fA-F]{32})/`: the first place where 32 hex digits follow.
    header.match_indices("MD5:").find_map(|(i, _)| {
        let hex = header.get(i + 4..i + 36)?;
        hex.bytes().all(|c| c.is_ascii_hexdigit()).then(|| hex.to_string())
    })
}

// ── the desktop slot binding ────────────────────────────────────────────────

/// `desktopSlotDeviceId`: the PC a chain entry is bound to (`None` = old stock).
pub fn slot_device(config: Option<&Jv>) -> Option<String> {
    match config.filter(|c| c.truthy() && matches!(c, Jv::Obj(_) | Jv::Arr(_)))?.get(DESKTOP_SLOT_DEVICE_FIELD) {
        Some(Jv::Str(s)) if !s.is_empty() => Some(lossy(s)),
        _ => None,
    }
}

/// `isDesktopSlotForDevice`: unbound entries count as this device's.
pub fn slot_for(config: Option<&Jv>, me: &str) -> bool {
    match slot_device(config) {
        None => true,
        Some(d) => d == me,
    }
}

/// `resolveDesktopSlotBinding`: a binding that came along stays, else the
/// one stored, else — only in the desktop shell — this device.
pub fn resolve_binding(incoming: Option<&str>, existing: Option<&str>, me: &str, desktop_shell: bool) -> Option<String> {
    if let Some(i) = incoming.filter(|s| !s.is_empty()) {
        return Some(i.to_string());
    }
    if let Some(e) = existing.filter(|s| !s.is_empty()) {
        return Some(e.to_string());
    }
    (desktop_shell && !me.is_empty()).then(|| me.to_string())
}
