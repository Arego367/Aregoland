//! Which vault entries belong to the page or app asking (card 13 13.8, 597aw,
//! 597ax; 3005aa), moved from `src/app/lib/passwords/domain-match.ts` (4460f).
//! The same rules as the Android autofill's `AutofillMatch.kt`:
//!
//! * **A web page:** the registrable domain must be the same —
//!   `login.github.com` matches `github.com`, `github.com.evil.example` and
//!   `evilgithub.com` do not.
//! * **An app** (no web domain): the package name itself, or the package whose
//!   first labels are the entry's registrable domain reversed
//!   (`de.sparkasse.app` for `sparkasse.de`).
//! * Nothing known → nothing matches.
//!
//! The registrable domain comes from the public suffix list INCLUDING its
//! private section (`public_suffix_list.txt`, written by
//! `scripts/update-public-suffix-list.mjs`): `alice.github.io` and
//! `mallory.github.io` are two sites, and a host that IS a public suffix only
//! matches itself. A host holds only letters, digits, dots and dashes
//! (JavaScript's `\p{L}\p{N}`, as `host_chars.rs` records it).
//!
//! Texts cross as JSON text (a lone surrogate survives); a value that is no
//! text where the web called a string method on it is a `TypeError`.

use std::collections::HashSet;
use std::sync::OnceLock;

use serde_json::Value;

use super::host_chars::HOST_CHARS;
use crate::jsv::jv::{type_error, u16s, Jv, U16};
use crate::jsv::text::{to_lower, trim};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

const LIST: &str = include_str!("public_suffix_list.txt");

#[derive(Debug, Clone)]
pub enum DomainQuery {
    /// `hostOf(value)`: the host or `null`.
    Host { value: Option<String> },
    /// `registrableDomain(host)`.
    Registrable { host: Option<String> },
    /// `registrableDomainOrNull(host)`.
    RegistrableOrNull { host: Option<String> },
    /// `entryMatches(entryHint, webDomain, packageName)`.
    Matches { hint: Option<String>, web: Option<String>, pkg: Option<String> },
}

impl DomainQuery {
    pub fn from_json(v: Value) -> Result<DomainQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "domain query")?;
        let q = match q.as_str() {
            "host" => DomainQuery::Host { value: m.opt_string("value")? },
            "registrable" => DomainQuery::Registrable { host: m.opt_string("host")? },
            "registrableOrNull" => DomainQuery::RegistrableOrNull { host: m.opt_string("host")? },
            "matches" => DomainQuery::Matches { hint: m.opt_string("hint")?, web: m.opt_string("web")?, pkg: m.opt_string("pkg")? },
            other => return Err(format!("domain query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }

    /// The answer as JSON text.
    pub fn answer(self) -> Result<Value, CoreError> {
        let v = match self {
            DomainQuery::Host { value } => host_of(string(arg(value)?.as_ref(), "trim")?).map_or(Jv::Null, Jv::Str),
            DomainQuery::Registrable { host } => Jv::Str(registrable(string(arg(host)?.as_ref(), "toLowerCase")?)),
            DomainQuery::RegistrableOrNull { host } => registrable_or_null(string(arg(host)?.as_ref(), "toLowerCase")?).map_or(Jv::Null, Jv::Str),
            DomainQuery::Matches { hint, web, pkg } => Jv::Bool(entry_matches(arg(hint)?.as_ref(), arg(web)?.as_ref(), arg(pkg)?.as_ref())?),
        };
        Ok(Value::String(v.text()))
    }
}

/// A JSON text the adapter handed over (absent = `undefined`).
fn arg(t: Option<String>) -> Result<Option<Jv>, CoreError> {
    t.map(|t| Jv::parse(&t).ok_or_else(|| CoreError::Format("domain: an argument is no JSON text".into()))).transpose()
}

/// The text a string method runs on; anything else throws.
fn string<'a>(v: Option<&'a Jv>, method: &str) -> Result<&'a [u16], CoreError> {
    match v {
        Some(Jv::Str(s)) => Ok(s),
        None => Err(type_error(&format!("Cannot read properties of undefined (reading '{method}')"))),
        Some(Jv::Null) => Err(type_error(&format!("Cannot read properties of null (reading '{method}')"))),
        Some(_) => Err(type_error(&format!("value.{method} is not a function"))),
    }
}

/// `x ?? ""` then a string method on it.
fn or_empty<'a>(v: Option<&'a Jv>, method: &str) -> Result<&'a [u16], CoreError> {
    match v {
        None | Some(Jv::Null) => Ok(&[]),
        other => string(other, method),
    }
}

struct Rules {
    normal: HashSet<&'static str>,
    wildcard: HashSet<&'static str>,
    exception: HashSet<&'static str>,
}

/// The list, read once on first use.
fn rules() -> &'static Rules {
    static RULES: OnceLock<Rules> = OnceLock::new();
    RULES.get_or_init(|| {
        let mut r = Rules { normal: HashSet::new(), wildcard: HashSet::new(), exception: HashSet::new() };
        for rule in LIST.split('\n') {
            if rule.starts_with("//") {
                continue;
            }
            if let Some(x) = rule.strip_prefix('!') {
                r.exception.insert(x);
            } else if let Some(x) = rule.strip_prefix("*.") {
                r.wildcard.insert(x);
            } else if !rule.is_empty() {
                r.normal.insert(rule);
            }
        }
        r
    })
}

fn split(s: &[u16], sep: u16) -> Vec<&[u16]> {
    s.split(|&u| u == sep).collect()
}

fn join(parts: &[&[u16]], sep: u16) -> U16 {
    let mut out = Vec::new();
    for (i, p) in parts.iter().enumerate() {
        if i > 0 {
            out.push(sep);
        }
        out.extend_from_slice(p);
    }
    out
}

/// `host.toLowerCase().split(".").filter(Boolean)`.
fn labels(host: &[u16]) -> (U16, Vec<(usize, usize)>) {
    let low = to_lower(host);
    let mut spans = Vec::new();
    let mut start = 0;
    for i in 0..=low.len() {
        if i == low.len() || low[i] == b'.' as u16 {
            if i > start {
                spans.push((start, i));
            }
            start = i + 1;
        }
    }
    (low, spans)
}

/// Is the text a rule of the set? (A text with a lone surrogate is none.)
fn has(set: &HashSet<&'static str>, text: &[u16]) -> bool {
    String::from_utf16(text).is_ok_and(|s| set.contains(s.as_str()))
}

/// How many trailing labels form the public suffix (the list's algorithm;
/// default rule `*`).
fn suffix_count(labels: &[&[u16]]) -> usize {
    let r = rules();
    let n = labels.len();
    // An exception rule prevails: its public suffix is the rule minus its first label.
    for i in 0..n {
        if has(&r.exception, &join(&labels[i..], b'.' as u16)) {
            return n - i - 1;
        }
    }
    let mut best = 1;
    for i in 0..n {
        let candidate = join(&labels[i..], b'.' as u16);
        if has(&r.normal, &candidate) {
            best = best.max(n - i);
        }
        if i > 0 && has(&r.wildcard, &candidate) {
            best = best.max(n - i + 1);
        }
    }
    best
}

/// `registrableDomainOrNull(host)`.
pub fn registrable_or_null(host: &[u16]) -> Option<U16> {
    let (low, spans) = labels(host);
    let parts: Vec<&[u16]> = spans.iter().map(|&(a, b)| &low[a..b]).collect();
    let suffix = suffix_count(&parts);
    (parts.len() > suffix).then(|| join(&parts[parts.len() - (suffix + 1)..], b'.' as u16))
}

/// `registrableDomain(host)`: a host that is itself a public suffix stands
/// for itself.
pub fn registrable(host: &[u16]) -> U16 {
    registrable_or_null(host).unwrap_or_else(|| {
        let (low, spans) = labels(host);
        let parts: Vec<&[u16]> = spans.iter().map(|&(a, b)| &low[a..b]).collect();
        join(&parts, b'.' as u16)
    })
}

fn find(s: &[u16], pat: &[u16]) -> Option<usize> {
    s.windows(pat.len()).position(|w| w == pat)
}

/// Cut at the first `c`.
fn before(s: &[u16], c: u8) -> &[u16] {
    s.iter().position(|&u| u == c as u16).map_or(s, |i| &s[..i])
}

/// `/^[\p{L}\p{N}.-]+$/u` over a non-empty text.
fn host_chars_only(s: &[u16]) -> bool {
    !s.is_empty()
        && char::decode_utf16(s.iter().copied()).all(|c| match c {
            Ok(c) => {
                let cp = c as u32;
                HOST_CHARS.binary_search_by(|&(a, b)| if cp < a { std::cmp::Ordering::Greater } else if cp > b { std::cmp::Ordering::Less } else { std::cmp::Ordering::Equal }).is_ok()
            }
            Err(_) => false,
        })
}

/// `hostOf(value)`: `https://Login.GitHub.com:443/x` → `login.github.com`;
/// `None` when it is no host name.
pub fn host_of(value: &[u16]) -> Option<U16> {
    let v = to_lower(trim(value));
    if v.is_empty() {
        return None;
    }
    let mut v: &[u16] = &v;
    if let Some(i) = find(v, &u16s("://")) {
        v = &v[i + 3..];
    }
    v = before(before(before(v, b'/'), b'?'), b'#');
    if let Some(i) = v.iter().rposition(|&u| u == b'@' as u16) {
        v = &v[i + 1..];
    }
    v = before(v, b':');
    let end = v.iter().rposition(|&u| u != b'.' as u16).map_or(0, |i| i + 1);
    v = &v[..end];
    let www = u16s("www.");
    if v.starts_with(&www) {
        v = &v[4..];
    }
    if !v.contains(&(b'.' as u16)) || !host_chars_only(v) {
        return None;
    }
    Some(v.to_vec())
}

/// `entryMatches(entryHint, webDomain, packageName)`.
pub fn entry_matches(hint: Option<&Jv>, web: Option<&Jv>, pkg: Option<&Jv>) -> Result<bool, CoreError> {
    let hint = trim(or_empty(hint, "trim")?);
    if hint.is_empty() {
        return Ok(false);
    }
    // `webDomain && webDomain.trim()`.
    let web = match web {
        Some(w) if w.truthy() => Some(string(Some(w), "trim")?),
        _ => None,
    };
    if let Some(w) = web.filter(|w| !trim(w).is_empty()) {
        let (Some(page), Some(entry)) = (host_of(w), host_of(hint)) else { return Ok(false) };
        return Ok(registrable(&page) == registrable(&entry));
    }
    let pkg = trim(or_empty(pkg, "trim")?);
    if pkg.is_empty() {
        return Ok(false);
    }
    if hint == pkg {
        return Ok(true);
    }
    let Some(entry) = host_of(hint) else { return Ok(false) };
    let rd = registrable(&entry);
    let mut parts = split(&rd, b'.' as u16);
    parts.reverse();
    let reversed = join(&parts, b'.' as u16);
    let mut dotted = reversed.clone();
    dotted.push(b'.' as u16);
    Ok(pkg == reversed.as_slice() || pkg.starts_with(&dotted))
}
