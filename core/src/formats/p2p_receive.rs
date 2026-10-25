//! The 1:1 line's receive rules (N2 step "P2P and calls", third part; card
//! 0.134.6; TS `src/app/lib/p2p-receive.ts`, used by `decryptForConn` in
//! `src/app/lib/p2p-manager.ts`): which way a frame that came over the data
//! channel or a blind relay is opened, whether an ECDH frame may be opened at
//! all on a line, and what the opened text says. The sessions that open the
//! frames stay with their stores (Olm: `olm.rs`; the old Signal port on the
//! web); the ECDH layer is `formats::p2p`. Vectors: `p2p-receive.json` (the
//! web's answers), `p2p-receive-core.json` (the other way).
//!
//! ```text
//! binary  [1][type][body]   Olm types 0x10/0x11 → Olm, packed; any other → Signal, packed
//! text    {"t":"olm","type":0|1,"body":b64}   → Olm, the opened text read
//!         {"t":"sig","type","body"}           → Signal; without a cipher → as ECDH
//!         anything else                       → ECDH {"t"?,"ct"}
//! ```
//!
//! What the ECDH layer does not guard, and the rules here take as they stand
//! (card 0.134.6, findings): the layer has no counter, so a frame replayed on
//! the same line opens again; its tag `t` is outside the seal, so whoever
//! relays a frame can change or drop it; on a line without a session every
//! tag is taken. A frame sealed on another line, or changed in one byte, does
//! not open.

use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::wire;

/// The rule's own refusals, worded as the web app words them.
pub const MALFORMED_OLM: &str = "malformed olm envelope";
pub const AFTER_SIGNAL: &str = "ECDH frame after Signal on this channel";
pub const NO_SESSION_KEY: &str = "No session key";
pub const FAIL_CLOSED: &str = "ECDH frame on a Signal line dropped (fail-closed)";

/// What the rule asks of a line.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct LineState {
    /// 2943 (G MED 8): a Signal or Olm frame came on this channel.
    pub signal_proven: bool,
    /// The ECDH layer's key stands.
    pub session_key: bool,
    /// A Signal or Olm session stands for the line.
    pub signal_session: bool,
}

/// Which way a frame is opened.
#[derive(Debug, Clone, PartialEq)]
pub enum LineFrame {
    /// Olm; `packed` = a binary frame (its plaintext is packed), else the text
    /// envelope (its plaintext is text).
    Olm { olm_type: u32, body: Vec<u8>, packed: bool },
    /// The old Signal port's binary frame.
    Signal { frame_type: u8, body: Vec<u8> },
    /// The old Signal port's text envelope.
    SignalText { outer: Jv },
    /// Everything else: an ECDH frame, if the line takes it.
    Ecdh { outer: Jv },
}

impl LineFrame {
    pub fn kind(&self) -> &'static str {
        match self {
            LineFrame::Olm { .. } => "olm",
            LineFrame::Signal { .. } => "signal",
            LineFrame::SignalText { .. } => "signal-text",
            LineFrame::Ecdh { .. } => "ecdh",
        }
    }
}

/// A binary frame read: Olm or the old Signal port, both packed.
pub fn read_binary(bytes: &[u8]) -> Result<LineFrame, String> {
    let (frame_type, body) = wire::decode_frame(bytes)?;
    Ok(match wire::olm_type_of_frame(frame_type) {
        Some(olm_type) => LineFrame::Olm { olm_type, body: body.to_vec(), packed: true },
        None => LineFrame::Signal { frame_type, body: body.to_vec() },
    })
}

/// A text frame read. Refuses what JavaScript could not parse or read a `t`
/// of, and an Olm envelope that is not one (3534e: type 0 or 1, a base64
/// body, read with the forgiving `atob`).
pub fn read_text(text: &str) -> Result<LineFrame, String> {
    let msg = Jv::parse(text).ok_or("frame is no JSON")?;
    let t = msg.prop("t").map_err(|_| "frame is null".to_string())?;
    if t.is_some_and(|t| t.is_str("olm")) {
        let olm_type = match msg.get("type") {
            Some(Jv::Num(n)) if *n == 0.0 || *n == 1.0 => *n as u32,
            _ => return Err(MALFORMED_OLM.into()),
        };
        let Some(Jv::Str(body)) = msg.get("body") else { return Err(MALFORMED_OLM.into()) };
        let body = crate::js::atob(&crate::jsv::jv::lossy(body)).ok_or("olm body is not base64")?;
        return Ok(LineFrame::Olm { olm_type, body, packed: false });
    }
    if t.is_some_and(|t| t.is_str("sig")) {
        return Ok(LineFrame::SignalText { outer: msg });
    }
    Ok(LineFrame::Ecdh { outer: msg })
}

/// Whether an ECDH frame may be opened on this line: its ciphertext as
/// `String(outer.ct)` gives it, else the refusal.
///
/// 2943 (G MED 8): once the channel carried a Signal or Olm frame, an ECDH
/// frame on it is a downgrade. 2912w: on a line with a session only the
/// introduction is taken on the ECDH layer (the peer may not have converged);
/// an honest peer seals everything else with the session, or holds it back.
pub fn ecdh_ciphertext(line: LineState, outer: &Jv) -> Result<String, &'static str> {
    if line.signal_proven {
        return Err(AFTER_SIGNAL);
    }
    if !line.session_key {
        return Err(NO_SESSION_KEY);
    }
    if line.signal_session && !outer.get("t").is_some_and(|t| t.is_str("id")) {
        return Err(FAIL_CLOSED);
    }
    Ok(match outer.get("ct") {
        None => "undefined".into(),
        Some(ct) => crate::js::js_string(&ct.to_value()),
    })
}

/// An opened frame as the receive branches take it: its text (`None` where an
/// embedded `_sp` is missing) and the envelope they dispatch on.
#[derive(Debug, Clone, PartialEq)]
pub struct Opened {
    pub text: Option<Jv>,
    pub inner: Jv,
}

impl Opened {
    /// `{"text":…,"innerMsg":…}` (no `text` where it is missing).
    pub fn json(&self) -> String {
        let mut o = Jv::obj();
        if let Some(t) = &self.text {
            o.set("text", t.clone());
        }
        o.set("innerMsg", self.inner.clone());
        Jv::Obj(o).text()
    }
}

fn tagged(t: Jv) -> Jv {
    let mut o: JsObject<Jv> = Jv::obj();
    o.set("t", t);
    Jv::Obj(o)
}

/// A packed plaintext opened: without an app type it is the chat envelope `sig`.
pub fn opened_packed(plain: &[u8]) -> Result<Opened, String> {
    let p = wire::unpack_plaintext(plain)?;
    Ok(Opened { text: Some(Jv::Str(p.text)), inner: tagged(Jv::s(p.app_type.as_deref().unwrap_or("sig"))) })
}

/// An opened text: an embedded app type (`_st` truthy, `_sp` the text) is
/// taken; else the text stands under `fallback`.
fn opened_text(decrypted: &str, fallback: Jv) -> Opened {
    if let Some(parsed @ Jv::Obj(_)) = Jv::parse(decrypted) {
        if let Some(st) = parsed.get("_st").filter(|st| st.truthy()) {
            return Opened { text: parsed.get("_sp").cloned(), inner: tagged(st.clone()) };
        }
    }
    Opened { text: Some(Jv::s(decrypted)), inner: fallback }
}

/// An Olm text envelope's opened bytes, read as `TextDecoder` reads them.
pub fn opened_olm_text(plain: &[u8]) -> Opened {
    opened_text(&crate::formats::pins::text_decode(plain), tagged(Jv::s("sig")))
}

/// A Signal text envelope's opened text; without an app type the envelope itself.
pub fn opened_signal_text(decrypted: &str, outer: Jv) -> Opened {
    opened_text(decrypted, outer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sig_envelope_is_not_read_as_olm() {
        assert_eq!(read_text(r#"{"t":"sig","type":1,"body":"AQID"}"#).unwrap().kind(), "signal-text");
        assert_eq!(read_text(r#"{"t":"olm","type":1,"body":"AQID"}"#).unwrap().kind(), "olm");
    }
}
