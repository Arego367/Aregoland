//! The canonical form of a report and its fingerprint (3375bk), moved from
//! `src/app/lib/report-canonical.ts` (3642bi). Pure: no network, no identity.
//! The server builds the same text from what arrives (`reportCanonical` in
//! `signaling-server/report-intake.js`) and confirms „unchanged since" only
//! when both are byte for byte one — so this follows JavaScript to the code
//! unit: the cleaning works on UTF-16 units, a cut may leave half a surrogate
//! pair, and `JSON.stringify` writes that half as `\udxxx`.
//!
//! The SHA-256 of each medium's original is the platform's (hashing a blob is
//! I/O); it comes in as `media` per item. The report comes in as JSON text
//! (`JSON.stringify` writes a lone surrogate as `\udxxx`, which this part
//! reads back as the unit it was).

use crate::jsv::jv::{str_text, type_error, u16s, Jv, U16};
use crate::crypto;
use crate::viewmodel::CoreError;

pub const REPORT_PROOF_VERSION: i64 = 1;
const NAME_MAX: usize = 80;
const TEXT_MAX: usize = 4000;

pub use crate::jsv::text::{js_space, trim};

/// signaling's `clean`: line ends unified, control characters out, trimmed,
/// cut to `max` UTF-16 units. Anything but a string is "".
pub fn clean(value: Option<&[u16]>, max: usize) -> U16 {
    let Some(v) = value else { return Vec::new() };
    let mut out = Vec::with_capacity(v.len());
    let mut i = 0;
    while i < v.len() {
        match v[i] {
            // /\r\n?/g → "\n"
            0x0D => {
                out.push(0x0A);
                if v.get(i + 1) == Some(&0x0A) {
                    i += 1;
                }
            }
            // /[\u0000-\u0008\u000b-\u001f\u007f]/g → ""
            0x00..=0x08 | 0x0B..=0x1F | 0x7F => {}
            u => out.push(u),
        }
        i += 1;
    }
    let mut t = trim(&out).to_vec();
    t.truncate(max);
    t
}

/// signaling's `oneLine`: cleaned, every run of white space one space.
pub fn one_line(value: Option<&[u16]>, max: usize) -> U16 {
    let c = clean(value, max);
    let mut out = Vec::with_capacity(c.len());
    let mut in_space = false;
    for u in c {
        if js_space(u) {
            if !in_space {
                out.push(0x20);
            }
            in_space = true;
        } else {
            out.push(u);
            in_space = false;
        }
    }
    out
}

/// `/^AC-[0-9A-Fa-f-]{6,60}$/` — only a string can match.
fn device_id_of(v: Option<&Jv>) -> Option<U16> {
    let v = v?.as_str()?;
    let ok = v.len() >= 3 + 6
        && v.len() <= 3 + 60
        && v[..3] == u16s("AC-")[..]
        && v[3..].iter().all(|&u| u < 0x80 && ((u as u8).is_ascii_hexdigit() || u == b'-' as u16));
    ok.then(|| v.to_vec())
}

/// `typeof value !== "string" ? "" : value` as the cleaners take it.
fn s(v: Option<&Jv>) -> Option<&[u16]> {
    v.and_then(Jv::as_str)
}

/// A member: `Some(text)` for a present value, `None` for `undefined`
/// (`JSON.stringify` leaves it out).
fn member_text(v: Option<&Jv>) -> Option<String> {
    v.map(Jv::text)
}

/// The canonical form — the same JSON text signaling builds from what
/// arrives. `input` is the report as the web holds it, as JSON text:
/// `{target, reasons, note, items}`, each item with `media` — the SHA-256
/// (hex) of its medium's original, which the platform computes when the item
/// has one. Where the web code threw (a `null` target or item), this throws.
pub fn canonical(input: &Jv) -> Result<String, CoreError> {
    let mut messages = Vec::new();
    let items = match input.prop("items")? {
        Some(i) => i.iterate()?,
        None => return Err(type_error("input.items is not iterable")),
    };
    for it in &items {
        let mine = it.prop("mine")?.is_some_and(Jv::truthy);
        // `it.kind === "text" || !it.blob ? null : sha256(blob)`.
        let media = if it.get("kind").is_some_and(|k| k.is_str("text")) { None } else { it.get("media").and_then(Jv::as_str).map(<[u16]>::to_vec) };
        let m: Vec<(&str, Option<String>)> = vec![
            ("mine", member_text(it.get("mine"))),
            ("name", Some(str_text(&if mine { Vec::new() } else { one_line(s(it.get("name")), NAME_MAX) }))),
            ("deviceId", Some(match if mine { None } else { device_id_of(it.get("deviceId")) } {
                Some(d) => str_text(&d),
                None => "null".into(),
            })),
            ("at", member_text(it.get("at"))),
            ("kind", member_text(it.get("kind"))),
            ("text", Some(str_text(&clean(s(it.get("text")), TEXT_MAX)))),
            ("media", Some(media.map(|h| str_text(&h)).unwrap_or_else(|| "null".into()))),
            ("reported", member_text(it.get("reported"))),
        ];
        messages.push(object(&m));
    }
    // Once each, in their first order (`includes`).
    let mut reasons: Vec<Jv> = Vec::new();
    let given = match input.prop("reasons")? {
        Some(r) => r.iterate()?,
        None => return Err(type_error("input.reasons is not iterable")),
    };
    for r in given {
        if !reasons.iter().any(|x| x.strict_eq(&r)) {
            reasons.push(r);
        }
    }
    let t = match input.prop("target")? {
        Some(t) => t,
        None => return Err(type_error("Cannot read properties of undefined (reading 'kind')")),
    };
    let target = object(&[
        ("kind", member_text(t.prop("kind")?)),
        ("name", Some(str_text(&one_line(s(t.get("name")), NAME_MAX)))),
        ("deviceId", Some(device_id_of(t.get("deviceId")).map(|d| str_text(&d)).unwrap_or_else(|| "null".into()))),
    ]);
    Ok(object(&[
        ("v", Some(REPORT_PROOF_VERSION.to_string())),
        ("target", Some(target)),
        ("reasons", Some(Jv::Arr(reasons).text())),
        ("note", Some(str_text(&clean(s(input.get("note")), TEXT_MAX)))),
        ("messages", Some(format!("[{}]", messages.join(",")))),
    ]))
}

/// SHA-256 (hex) over the canonical form's UTF-8 (it has no lone surrogate:
/// `JSON.stringify` escaped them).
pub fn fingerprint_of(canonical: &str) -> String {
    crypto::hex(&crypto::sha256(&[canonical.as_bytes()]))
}

/// What the device signs — signaling's `reportProofSignedString`.
pub fn proof_signed_string(device_id: &str, fingerprint: &str) -> String {
    format!("aregoland/report-proof/v{REPORT_PROOF_VERSION}|{device_id}|{fingerprint}")
}

fn object(members: &[(&str, Option<String>)]) -> String {
    let body: Vec<String> = members.iter().filter_map(|(k, v)| v.as_ref().map(|v| format!("{}:{v}", str_text(&u16s(k))))).collect();
    format!("{{{}}}", body.join(","))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleaning_as_signaling() {
        assert_eq!(clean(Some(&u16s("  a\r\nb\rc\u{7}  ")), 99), u16s("a\nb\nc"));
        assert_eq!(one_line(Some(&u16s(" a \n\t b ")), 99), u16s("a b"));
        assert_eq!(trim(&u16s("\u{feff} x \u{3000}")), &u16s("x")[..]);
        // NEL is no JavaScript white space.
        assert_eq!(trim(&u16s("\u{85}x")), &u16s("\u{85}x")[..]);
        let cut = clean(Some(&u16s("ab😀")), 3);
        assert_eq!(str_text(&cut), "\"ab\\ud83d\"");
    }
}
