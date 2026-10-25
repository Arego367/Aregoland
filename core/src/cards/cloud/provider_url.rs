//! The URL rules for the storage providers a person types in (2949h; TS
//! `src/app/lib/cloud-provider-url.ts`): one place for what the NextCloud
//! form, the S3/WebDAV fields, the wallet and the native HTTP door agree on.
//!
//! * [`ensure_scheme`]: a bare host gets `https://`; any `scheme://` stays as
//!   typed (only http/https pass [`url_problem`]).
//! * [`nextcloud_root`]: the server root from whatever was pasted — the
//!   adapter appends `/remote.php/dav/files/<user>` itself.
//! * [`url_problem`]: password-carrying providers (WebDAV, NextCloud send HTTP
//!   Basic auth on every request) must not use plain http to the internet;
//!   plain http stays allowed in the own home network ([`is_local_host`]). S3
//!   signs each request, its secret never travels.
//!
//! **Parsing is the platform's.** The rules read a URL's parts (protocol,
//! host, hostname, pathname) as the WHATWG URL parser gives them — on the web
//! the browser's `new URL`, which the adapter calls and hands over ([`Parts`];
//! `None` where it threw). The parser is not compiled into the module: the
//! `url` crate with its IDNA tables measured +203 KB of WebAssembly (3835h),
//! and the browser's parser is the one the requests go through anyway.

use crate::jsv::jv::u16s;
use crate::jsv::text::trim;

pub const URL_BAD_SCHEME: &str = "url_bad_scheme";
pub const URL_INSECURE_HTTP: &str = "url_insecure_http";

/// A parsed URL's parts as `new URL(text)` gives them.
#[derive(Debug, Clone, Default)]
pub struct Parts {
    pub protocol: String,
    pub host: String,
    pub hostname: String,
    pub pathname: String,
}

/// `/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//`.
fn has_scheme(s: &[u16]) -> bool {
    let mut it = s.iter().copied().enumerate();
    match it.next() {
        Some((_, c)) if c < 0x80 && (c as u8).is_ascii_alphabetic() => {}
        _ => return false,
    }
    for (i, c) in it {
        if c < 0x80 && ((c as u8).is_ascii_alphanumeric() || matches!(c as u8, b'+' | b'.' | b'-')) {
            continue;
        }
        return c == u16::from(b':') && s.get(i + 1) == Some(&u16::from(b'/')) && s.get(i + 2) == Some(&u16::from(b'/'));
    }
    false
}

/// `ensureUrlScheme`: trimmed; a bare host gets `https://`.
pub fn ensure_scheme(value: &str) -> String {
    let u = u16s(value);
    let t = trim(&u);
    if t.is_empty() {
        return String::new();
    }
    let t = String::from_utf16_lossy(t);
    if has_scheme(&u16s(&t)) {
        t
    } else {
        format!("https://{t}")
    }
}

/// `s.replace(/\/+$/, '')`.
fn strip_trailing_slashes(s: &str) -> &str {
    s.trim_end_matches('/')
}

/// `path.search(/\/(index\.php|remote\.php|apps)(\/|$)/i)`.
fn cut_at(path: &str) -> Option<usize> {
    let b = path.as_bytes();
    for (i, _) in path.match_indices('/') {
        for word in ["index.php", "remote.php", "apps"] {
            let end = i + 1 + word.len();
            if end <= b.len() && b[i + 1..end].eq_ignore_ascii_case(word.as_bytes()) && (end == b.len() || b[end] == b'/') {
                return Some(i);
            }
        }
    }
    None
}

/// `normalizeNextcloudUrl`: scheme added, everything from `/index.php`,
/// `/remote.php` or `/apps/` on dropped, query and hash dropped, trailing
/// slashes dropped; a sub-path install keeps its path. `parts` are those of
/// `ensure_scheme(value)`.
pub fn nextcloud_root(value: &str, parts: Option<&Parts>) -> String {
    let with_scheme = ensure_scheme(value);
    if with_scheme.is_empty() {
        return with_scheme;
    }
    let Some(p) = parts else { return strip_trailing_slashes(&with_scheme).to_string() };
    let mut path = p.pathname.as_str();
    if let Some(i) = cut_at(path) {
        path = &path[..i];
    }
    format!("{}//{}{}", p.protocol, p.host, strip_trailing_slashes(path))
}

/// `isLocalNetworkHost`: the host lives in the own home network or on this
/// device. Hostnames come from the URL parser: ASCII, lower case (a name
/// with other letters arrives as punycode).
pub fn is_local_host(hostname: &str) -> bool {
    let lower = hostname.to_ascii_lowercase();
    let mut h = lower.as_str();
    h = h.strip_prefix('[').unwrap_or(h);
    h = h.strip_suffix(']').unwrap_or(h);
    if h.is_empty() {
        return false;
    }
    if h == "localhost" || h.ends_with(".localhost") {
        return true;
    }
    if [".local", ".lan", ".home.arpa", ".fritz.box"].iter().any(|s| h.ends_with(s)) {
        return true;
    }
    // Names only a home or private network resolves; `.ts.net` is a
    // Tailscale name, reached through the encrypted tunnel (2949aa).
    if [".home", ".internal", ".ts.net"].iter().any(|s| h.ends_with(s)) {
        return true;
    }
    if let Some([a, b]) = ipv4_head(h) {
        if a == 10 || a == 127 {
            return true;
        }
        if a == 192 && b == 168 {
            return true;
        }
        if a == 172 && (16..=31).contains(&b) {
            return true;
        }
        if a == 169 && b == 254 {
            return true;
        }
        // 3005g: 100.64.0.0/10 is NOT home network — also the carrier-grade
        // NAT of internet providers, which the app cannot tell apart.
        return false;
    }
    if h.contains(':') {
        // IPv6: loopback, unique local (fc00::/7), link local (fe80::/10).
        if h == "::1" {
            return true;
        }
        return ipv6_private(h);
    }
    // A single-label name (`nas`, `raspberrypi`) only resolves at home.
    !h.contains('.')
}

/// `/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/` → the first two numbers.
fn ipv4_head(h: &str) -> Option<[u32; 2]> {
    let parts: Vec<&str> = h.split('.').collect();
    if parts.len() != 4 || !parts.iter().all(|p| (1..=3).contains(&p.len()) && p.bytes().all(|c| c.is_ascii_digit())) {
        return None;
    }
    Some([parts[0].parse().ok()?, parts[1].parse().ok()?])
}

/// `/^f[cd][0-9a-f]{0,2}:/` or `/^fe[89ab][0-9a-f]?:/`.
fn ipv6_private(h: &str) -> bool {
    let b = h.as_bytes();
    let hex = |c: &u8| c.is_ascii_digit() || (b'a'..=b'f').contains(c);
    // `from` is followed by 0..=max hex digits and then a colon.
    let hex_then_colon = |from: usize, max: usize| (0..=max).any(|k| b.get(from + k) == Some(&b':') && b[from..from + k].iter().all(hex));
    if b.len() >= 2 && b[0] == b'f' && (b[1] == b'c' || b[1] == b'd') && hex_then_colon(2, 2) {
        return true;
    }
    b.len() >= 3 && b[0] == b'f' && b[1] == b'e' && matches!(b[2], b'8' | b'9' | b'a' | b'b') && hex_then_colon(3, 1)
}

/// Providers whose credential travels with every request (HTTP Basic auth).
fn sends_password_per_request(provider: &str) -> bool {
    provider == "webdav" || provider == "nextcloud"
}

/// `providerUrlProblem`: what is wrong with this provider URL, or none. A
/// value that is no text or blank is the form's „missing", not a problem
/// here. `parts` are those of `ensure_scheme(value)` (`None` = unparsable).
pub fn url_problem(provider: &str, value: Option<&str>, parts: Option<&Parts>) -> Option<&'static str> {
    let value = value?;
    if trim(&u16s(value)).is_empty() {
        return None;
    }
    let Some(p) = parts else { return Some(URL_BAD_SCHEME) };
    if p.protocol != "https:" && p.protocol != "http:" {
        return Some(URL_BAD_SCHEME);
    }
    if p.protocol == "http:" && sends_password_per_request(provider) && !is_local_host(&p.hostname) {
        return Some(URL_INSECURE_HTTP);
    }
    None
}

/// `providerUrlField`: the URL field of a provider config.
pub fn url_field(provider: &str) -> Option<&'static str> {
    match provider {
        "custom-s3" => Some("endpoint"),
        "webdav" | "nextcloud" => Some("url"),
        _ => None,
    }
}
