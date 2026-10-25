//! The 1:1 wire forms around an Olm message, as the web app sends them
//! (N1, 3640g; `src/app/lib/wire-frame.ts`, `olm/sessions.ts`,
//! `olm/one-to-one.ts`, `p2p-manager.ts`). Proven against the web app's own
//! output by `native/shared/generated/vectors/olm.json` (`tests/vectors_olm.rs`).
//!
//! * The data channel's binary frame: `[version 1][frame type][body]`; Olm
//!   travels as frame type `0x10 + olm type` (0x10 pre-key, 0x11 normal),
//!   apart from the Signal port's 1 and 3.
//! * The packed plaintext inside a frame: `u8 len | app type`, then segments
//!   `kind u8 | varint len | bytes` — 0 text (UTF-8), 1 a base64 run carried
//!   as its raw bytes, 2 UTF-16LE units (a JavaScript string with a lone
//!   surrogate). Since the web runs on this module (N2 P2P step) the packer
//!   takes the text as UTF-16 units and writes kind 2 as the web app did.
//! * The JSON envelopes: relay `{"t":"olm","type":N,"body":"<base64>"}`, inbox
//!   `{"olm_message":{"type":N,"body":"<base64>"}}`, and the app-type wrapper
//!   `{"_st":"<app type>","_sp":"<text>"}` a relay plaintext carries when the
//!   send is tagged. Keys in the order the web app writes them.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::Value;

pub type Result<T> = std::result::Result<T, String>;

pub const COMPACT_WIRE_VERSION: u8 = 1;
pub const OLM_FRAME_TYPE_PRE_KEY: u8 = 0x10;
pub const OLM_FRAME_TYPE_NORMAL: u8 = 0x11;
/// The shortest run of base64 alphabet the packer carries as raw bytes
/// (`BASE64_RUN_MIN` in wire-frame.ts).
pub const BASE64_RUN_MIN: usize = 64;
const MAX_APP_TYPE_BYTES: usize = 255;

const SEGMENT_TEXT: u8 = 0;
const SEGMENT_BASE64: u8 = 1;
const SEGMENT_UTF16: u8 = 2;

// ── The binary frame ────────────────────────────────────────────────────────

pub fn encode_frame(frame_type: u8, body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(2 + body.len());
    out.push(COMPACT_WIRE_VERSION);
    out.push(frame_type);
    out.extend_from_slice(body);
    out
}

/// `(frame type, body)`; refuses an unknown version and a frame of fewer than
/// three bytes, as the web app does.
pub fn decode_frame(bytes: &[u8]) -> Result<(u8, &[u8])> {
    if bytes.len() < 3 {
        return Err("compact frame: too short".into());
    }
    if bytes[0] != COMPACT_WIRE_VERSION {
        return Err(format!("compact frame: unknown version {}", bytes[0]));
    }
    Ok((bytes[1], &bytes[2..]))
}

pub fn olm_frame_type(olm_type: u32) -> Result<u8> {
    match olm_type {
        0 | 1 => Ok(OLM_FRAME_TYPE_PRE_KEY + olm_type as u8),
        t => Err(format!("compact frame: olm type {t}")),
    }
}

/// The Olm message type of a frame type, or `None` for a Signal frame.
pub fn olm_type_of_frame(frame_type: u8) -> Option<u32> {
    match frame_type {
        OLM_FRAME_TYPE_PRE_KEY | OLM_FRAME_TYPE_NORMAL => Some((frame_type - OLM_FRAME_TYPE_PRE_KEY) as u32),
        _ => None,
    }
}

/// `encodeFrame(type, body)` with the type as the JavaScript number it is:
/// only a whole number 0..=255 (the web adapter's form).
pub fn encode_frame_js(frame_type: f64, body: &[u8]) -> Result<Vec<u8>> {
    if frame_type.fract() != 0.0 || !(0.0..=255.0).contains(&frame_type) {
        return Err(format!("compact frame: signal type {}", js_num_text(frame_type)));
    }
    Ok(encode_frame(frame_type as u8, body))
}

/// `olmFrameType(olmType)` over a JavaScript number.
pub fn olm_frame_type_js(olm_type: f64) -> Result<u8> {
    if olm_type == 0.0 || olm_type == 1.0 {
        return olm_frame_type(olm_type as u32);
    }
    Err(format!("compact frame: olm type {}", js_num_text(olm_type)))
}

/// `olmTypeOfFrame(frameType)` over a JavaScript number.
pub fn olm_type_of_frame_js(frame_type: f64) -> Option<u32> {
    if frame_type.fract() != 0.0 || !(0.0..=255.0).contains(&frame_type) {
        return None;
    }
    olm_type_of_frame(frame_type as u8)
}

/// A number in an error text as JavaScript writes it (`${n}`), for the
/// values a frame type can be handed: whole numbers, fractions, NaN, ±Infinity.
fn js_num_text(n: f64) -> String {
    if n.is_nan() {
        "NaN".into()
    } else if n.is_infinite() {
        if n > 0.0 { "Infinity".into() } else { "-Infinity".into() }
    } else if n == 0.0 {
        "0".into()
    } else {
        format!("{n}")
    }
}

// ── The packed plaintext ────────────────────────────────────────────────────

/// An unpacked plaintext. The text is kept as UTF-16 units: a web device may
/// send a lone surrogate (segment kind 2), which a Rust string cannot hold.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plain {
    pub app_type: Option<String>,
    pub text: Vec<u16>,
}

impl Plain {
    /// The text as a string, if it is well-formed UTF-16.
    pub fn text_string(&self) -> Option<String> {
        String::from_utf16(&self.text).ok()
    }
}

fn varint(mut n: usize, out: &mut Vec<u8>) {
    while n >= 0x80 {
        out.push((n as u8 & 0x7f) | 0x80);
        n >>= 7;
    }
    out.push(n as u8);
}

fn read_varint(bytes: &[u8], mut pos: usize) -> Result<(u64, usize)> {
    // u64, not usize: five groups carry up to 35 bits, and on wasm32 a usize
    // would wrap — a length of 2^32 would read as 0 and pass, where the web
    // app's float sum stays 2^32 and refuses the segment as truncated.
    let mut value: u64 = 0;
    let mut factor: u64 = 1;
    for _ in 0..5 {
        let b = *bytes.get(pos).ok_or("compact plaintext: truncated length")?;
        pos += 1;
        value += (b & 0x7f) as u64 * factor;
        if b & 0x80 == 0 {
            return Ok((value, pos));
        }
        factor *= 128;
    }
    Err("compact plaintext: length too long".into())
}

fn is_base64_char(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'+' || c == b'/'
}

/// The base64 runs of a text (UTF-16 units, as the web app holds it), by the
/// web packer's rule: at least `BASE64_RUN_MIN` alphabet characters, then up
/// to two `=`; a run without `=` is cut to a multiple of four; a run is taken
/// only if it decodes and encodes back to exactly itself. Unit offsets (a run
/// is ASCII, so its ends never split a surrogate pair).
fn base64_runs(t: &[u16]) -> Vec<(usize, usize, Vec<u8>)> {
    let is_b64 = |c: u16| c < 0x80 && is_base64_char(c as u8);
    let n = t.len();
    let mut runs = Vec::new();
    let mut i = 0;
    while i < n {
        if !is_b64(t[i]) {
            i += 1;
            continue;
        }
        let start = i;
        while i < n && is_b64(t[i]) {
            i += 1;
        }
        let alphabet_end = i;
        while i < n && i - alphabet_end < 2 && t[i] == b'=' as u16 {
            i += 1;
        }
        if alphabet_end - start < BASE64_RUN_MIN {
            continue;
        }
        let end = if i > alphabet_end { i } else { alphabet_end - ((alphabet_end - start) % 4) };
        let run: String = t[start..end].iter().map(|&c| c as u8 as char).collect();
        if let Ok(bytes) = STANDARD.decode(&run) {
            if STANDARD.encode(&bytes) == run {
                runs.push((start, end, bytes));
            }
        }
    }
    runs
}

/// Packs a plaintext the way the web app does (`packPlaintext`), byte for
/// byte: app type, then text and base64 segments.
pub fn pack_plaintext(text: &str, app_type: Option<&str>) -> Result<Vec<u8>> {
    let units: Vec<u16> = text.encode_utf16().collect();
    pack_plaintext_units(&units, app_type)
}

/// [`pack_plaintext`] over the UTF-16 units of a JavaScript string: a piece of
/// text with a lone surrogate travels as segment kind 2 (UTF-16LE units),
/// because UTF-8 cannot carry it.
pub fn pack_plaintext_units(text: &[u16], app_type: Option<&str>) -> Result<Vec<u8>> {
    let type_bytes = app_type.unwrap_or("").as_bytes();
    if type_bytes.len() > MAX_APP_TYPE_BYTES {
        return Err("compact plaintext: app type too long".into());
    }
    let mut out = vec![type_bytes.len() as u8];
    out.extend_from_slice(type_bytes);
    let segment = |kind: u8, bytes: &[u8], out: &mut Vec<u8>| {
        out.push(kind);
        varint(bytes.len(), out);
        out.extend_from_slice(bytes);
    };
    let text_piece = |piece: &[u16], out: &mut Vec<u8>| match String::from_utf16(piece) {
        Ok(s) => segment(SEGMENT_TEXT, s.as_bytes(), out),
        Err(_) => {
            let units: Vec<u8> = piece.iter().flat_map(|u| u.to_le_bytes()).collect();
            segment(SEGMENT_UTF16, &units, out)
        }
    };
    let mut pos = 0;
    for (start, end, bytes) in base64_runs(text) {
        if start > pos {
            text_piece(&text[pos..start], &mut out);
        }
        segment(SEGMENT_BASE64, &bytes, &mut out);
        pos = end;
    }
    if pos < text.len() {
        text_piece(&text[pos..], &mut out);
    }
    Ok(out)
}

/// `packPlaintext(text, appType)` over a JavaScript string's units: the app
/// type is written as UTF-8 with every lone surrogate replaced (as
/// `TextEncoder` does); an empty one is none.
pub fn pack_plaintext_js(text: &[u16], app_type: &[u16]) -> Result<Vec<u8>> {
    let app = String::from_utf16_lossy(app_type);
    pack_plaintext_units(text, if app.is_empty() { None } else { Some(&app) })
}

/// `packPlaintextChecked`: the packed plaintext only if unpacking it gives
/// exactly `text` and `app_type` back (the proof on the whole, card 0.70),
/// else `None` and the caller sends the old text format. `app_type` comes as
/// UTF-16 units too: the packer writes it as UTF-8 with every lone surrogate
/// replaced (as `TextEncoder` does), so such a type never comes back equal.
pub fn pack_plaintext_checked(text: &[u16], app_type: &[u16]) -> Option<Vec<u8>> {
    let packed = pack_plaintext_js(text, app_type).ok()?;
    let back = unpack_plaintext(&packed).ok()?;
    let back_type: Vec<u16> = back.app_type.as_deref().unwrap_or("").encode_utf16().collect();
    (back.text == text && back_type == app_type).then_some(packed)
}

/// Reads a packed plaintext; refuses a truncated or unknown one.
pub fn unpack_plaintext(bytes: &[u8]) -> Result<Plain> {
    let type_len = *bytes.first().ok_or("compact plaintext: empty")? as usize;
    if 1 + type_len > bytes.len() {
        return Err("compact plaintext: truncated app type".into());
    }
    let app_type = if type_len == 0 {
        None
    } else {
        Some(String::from_utf8_lossy(&bytes[1..1 + type_len]).into_owned())
    };
    let mut text: Vec<u16> = Vec::new();
    let mut pos = 1 + type_len;
    while pos < bytes.len() {
        let kind = bytes[pos];
        let (len, next) = read_varint(bytes, pos + 1)?;
        let end = (next as u64).checked_add(len).filter(|&e| e <= bytes.len() as u64).ok_or("compact plaintext: truncated segment")? as usize;
        let seg = &bytes[next..end];
        pos = end;
        match kind {
            // Lossy like the web's TextDecoder; a leading U+FEFF stays (the
            // web decoder had `ignoreBOM: true`, else it swallowed one at the
            // start of every segment — a finding of the review).
            SEGMENT_TEXT => text.extend(String::from_utf8_lossy(seg).encode_utf16()),
            SEGMENT_BASE64 => text.extend(STANDARD.encode(seg).encode_utf16()),
            SEGMENT_UTF16 => {
                if seg.len() % 2 != 0 {
                    return Err("compact plaintext: odd UTF-16 segment".into());
                }
                text.extend(seg.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])));
            }
            k => return Err(format!("compact plaintext: unknown segment kind {k}")),
        }
    }
    Ok(Plain { app_type, text })
}

// ── The JSON envelopes ──────────────────────────────────────────────────────

/// `{"t":"olm","type":N,"body":"<base64>"}` — the relay envelope.
pub fn olm_relay_json(message_type: u32, body: &[u8]) -> String {
    format!(r#"{{"t":"olm","type":{},"body":"{}"}}"#, message_type, STANDARD.encode(body))
}

/// `{"olm_message":{"type":N,"body":"<base64>"}}` — the inbox envelope.
pub fn olm_inbox_json(message_type: u32, body: &[u8]) -> String {
    format!(r#"{{"olm_message":{{"type":{},"body":"{}"}}}}"#, message_type, STANDARD.encode(body))
}

fn type_and_body(v: &Value) -> Result<(u32, Vec<u8>)> {
    let t = v.get("type").and_then(Value::as_u64).filter(|&t| t <= 1).ok_or("olm envelope: no type 0 or 1")?;
    let b = v.get("body").and_then(Value::as_str).ok_or("olm envelope: no body")?;
    Ok((t as u32, STANDARD.decode(b).map_err(|e| format!("olm envelope: body {e}"))?))
}

/// Reads a relay envelope; anything without `t:"olm"` is refused.
pub fn parse_olm_relay(json_text: &str) -> Result<(u32, Vec<u8>)> {
    let v: Value = serde_json::from_str(json_text).map_err(|e| format!("olm envelope: {e}"))?;
    if v.get("t").and_then(Value::as_str) != Some("olm") {
        return Err("olm envelope: t is not olm".into());
    }
    type_and_body(&v)
}

/// Reads an inbox envelope's `olm_message`.
pub fn parse_olm_inbox(json_text: &str) -> Result<(u32, Vec<u8>)> {
    let v: Value = serde_json::from_str(json_text).map_err(|e| format!("olm envelope: {e}"))?;
    type_and_body(v.get("olm_message").ok_or("olm envelope: no olm_message")?)
}

/// The relay plaintext of a tagged send: `{"_st":…,"_sp":…}`; untagged, the
/// text itself.
pub fn wrap_app_type(app_type: Option<&str>, text: &str) -> String {
    match app_type {
        // Written by hand: serde_json's map sorts its keys, and the web app
        // writes `_st` first.
        Some(t) => format!(
            r#"{{"_st":{},"_sp":{}}}"#,
            serde_json::to_string(t).expect("a string serialises"),
            serde_json::to_string(text).expect("a string serialises")
        ),
        None => text.to_string(),
    }
}

/// The other way: `(Some(app type), text)` for a wrapped relay plaintext,
/// `(None, plaintext)` for anything else.
pub fn unwrap_app_type(plaintext: &str) -> (Option<String>, String) {
    if let Ok(Value::Object(m)) = serde_json::from_str::<Value>(plaintext) {
        if let (Some(Value::String(st)), Some(Value::String(sp))) = (m.get("_st"), m.get("_sp")) {
            return (Some(st.clone()), sp.clone());
        }
    }
    (None, plaintext.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_round_trip_and_refusals() {
        let f = encode_frame(olm_frame_type(1).unwrap(), b"abc");
        assert_eq!(f, [1, 0x11, b'a', b'b', b'c']);
        let (t, body) = decode_frame(&f).unwrap();
        assert_eq!((olm_type_of_frame(t), body), (Some(1), &b"abc"[..]));
        assert_eq!(olm_type_of_frame(3), None, "a Signal frame is not Olm");
        assert!(decode_frame(&[1, 0x10]).is_err());
        assert!(decode_frame(&[2, 0x10, 0]).is_err());
        assert!(olm_frame_type(2).is_err());
    }

    #[test]
    fn pack_round_trip() {
        let blob = STANDARD.encode([7u8; 90]);
        for (text, app) in [("", None), ("hallo äöü", Some("msg_ack")), (&*format!("x{blob}y"), Some("file"))] {
            let p = pack_plaintext(text, app).unwrap();
            let back = unpack_plaintext(&p).unwrap();
            assert_eq!(back.text_string().unwrap(), text);
            assert_eq!(back.app_type.as_deref(), app);
        }
        let p = pack_plaintext(&blob, None).unwrap();
        assert_eq!(p[1], SEGMENT_BASE64, "a long base64 run travels as bytes");
        assert!(p.len() < blob.len());
    }

    #[test]
    fn unpack_refuses_broken() {
        assert!(unpack_plaintext(&[]).is_err());
        assert!(unpack_plaintext(&[5, b'a']).is_err());
        assert!(unpack_plaintext(&[0, 0, 10, b'a']).is_err());
        assert!(unpack_plaintext(&[0, 9, 0]).is_err());
        assert!(unpack_plaintext(&[0, 2, 3, 0, 0, 0]).is_err(), "odd UTF-16");
        assert!(unpack_plaintext(&[0, 0, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01]).is_err());
    }

    #[test]
    fn envelopes() {
        let r = olm_relay_json(1, b"\x01\x02");
        assert_eq!(r, r#"{"t":"olm","type":1,"body":"AQI="}"#);
        assert_eq!(parse_olm_relay(&r).unwrap(), (1, vec![1, 2]));
        let i = olm_inbox_json(0, b"\x01");
        assert_eq!(i, r#"{"olm_message":{"type":0,"body":"AQ=="}}"#);
        assert_eq!(parse_olm_inbox(&i).unwrap(), (0, vec![1]));
        assert!(parse_olm_relay(r#"{"t":"sig","type":1,"body":"AQI="}"#).is_err());
        assert!(parse_olm_relay(r#"{"t":"olm","type":3,"body":"AQI="}"#).is_err());
        assert!(parse_olm_inbox(r#"{"signal_message":{"type":1,"body":"AQI="}}"#).is_err());
        let w = wrap_app_type(Some("msg_ack"), "[\"m\"]");
        assert_eq!(w, r#"{"_st":"msg_ack","_sp":"[\"m\"]"}"#);
        assert_eq!(unwrap_app_type(&w), (Some("msg_ack".into()), "[\"m\"]".into()));
        assert_eq!(unwrap_app_type("{\"_t\":\"msg\"}"), (None, "{\"_t\":\"msg\"}".into()));
    }
}
