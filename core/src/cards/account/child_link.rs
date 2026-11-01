//! The child-link code (card 2 „Kind hinzufügen", 2.5.x; 599i, 1357, 1357j),
//! moved into the core from `src/app/auth/identity.ts` and
//! `src/app/lib/child-link-pending.ts` (3642o, card 2 rest part 2, 3906b):
//! the code a guardian shows and a child scans or types —
//! `AG1k:<guardian device id>.<one-time part>` —, its reader, the one-time
//! part's shape, and the string the child signs for `/child-link` and the
//! guardian's inbox.
//!
//! **Start module** (card 0.134.5): the universal scanner classifies a code
//! synchronously (`scan-classify.ts`), and a typed code is read as it is
//! typed; in the cards module that would throw `CoreNotReady` while the
//! module is still on its way.
//!
//! What stays on the web: drawing the one-time part (randomness) and its
//! store on the guardian's device (`child-link-tickets.ts`, cover 3900c),
//! signing the string and checking a signature (crypto.ts), the other code
//! types' stamps (`arego-code.ts`), and the server's own copy of the signed
//! string (`signaling-server/server.js`, which must stay character for
//! character the same — the vectors pin this side).
//!
//! **JavaScript's rules kept.** The web trimmed with `String.prototype.trim`
//! (its white space, not Rust's: no U+0085, but U+FEFF), compared the stamp
//! ASCII-case-blind and mapped case with `toUpperCase`/`toLowerCase` — the
//! full Unicode mapping, so a typed `ﬀ` reads as `FF` (kept: it is the same
//! hex value a person meant).

use serde_json::{json, Value};

use crate::cards::account::identity::is_device_id;
use crate::jsv::jv::{lossy, u16s, Jv};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// Texts cross as JSON text both ways (`JSON.stringify` of the string): a
/// scanned or typed text may hold a lone surrogate, which a JSON string
/// member cannot carry into the core.
type Text = Vec<u16>;

#[derive(Debug, Clone)]
pub enum Query {
    /// `createChildLinkPayload`: the code a guardian shows (as JSON text).
    Payload { device_id: Text, ticket: Text },
    /// `decodeChildLinkPayload`: `{parentId, ticket}` or `null`.
    Read { scanned: Text },
    /// `isChildLinkTicket`.
    IsTicket { value: Value },
    /// `childLinkSignedData`: what the child signs (as JSON text).
    Signed { child_id: Text, parent_id: Text, timestamp: Text, ticket: Text },
}

/// A member that carries `JSON.stringify(text)`.
fn text(m: &mut Members, k: &str) -> Result<Text, String> {
    match Jv::parse(&m.string(k)?) {
        Some(Jv::Str(s)) => Ok(s),
        _ => Err(format!("child-link question: `{k}` is no JSON text")),
    }
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "child-link question")?;
        let out = match q.as_str() {
            "payload" => Query::Payload { device_id: text(&mut m, "deviceId")?, ticket: text(&mut m, "ticket")? },
            "read" => Query::Read { scanned: text(&mut m, "scanned")? },
            "isTicket" => Query::IsTicket { value: m.value("value").unwrap_or(Value::Null) },
            "signed" => Query::Signed {
                child_id: text(&mut m, "childId")?,
                parent_id: text(&mut m, "parentId")?,
                timestamp: text(&mut m, "timestamp")?,
                ticket: text(&mut m, "ticket")?,
            },
            other => return Err(format!("child-link question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

/// The stamp of a child-link code (`arego-code.ts`: scheme `AG1`, type `k`).
const STAMP: &str = "AG1k:";
/// Between the guardian's id and the one-time part (1357): neither half has a dot.
const SEP: u16 = b'.' as u16;

/// TS `CHILD_LINK_TICKET_RE` (`/^[0-9a-f]{12}$/`): 48 bits as lower-case hex.
fn is_ticket(s: &[u16]) -> bool {
    s.len() == 12 && s.iter().all(|&u| matches!(u, 0x30..=0x39 | 0x61..=0x66))
}

/// `/^<ascii>/i` over UTF-16 units.
fn starts_ascii_blind(s: &[u16], prefix: &str) -> bool {
    s.len() >= prefix.len() && s.iter().zip(prefix.bytes()).all(|(&u, b)| u < 0x80 && (u as u8).eq_ignore_ascii_case(&b))
}

/// `toUpperCase`/`toLowerCase` of a text; `None` with a lone surrogate (such
/// a text is never an id nor a one-time part, so the reader refuses it).
fn mapped(s: &[u16], upper: bool) -> Option<Vec<u16>> {
    let t = String::from_utf16(s).ok()?;
    Some(u16s(&if upper { t.to_uppercase() } else { t.to_lowercase() }))
}

/// 1357j: a typed id in the case it is made in — today's ids lower-case hex,
/// the old `AC-…` ids upper case with their prefix.
fn canonical_id(typed: &[u16]) -> Option<Vec<u16>> {
    let v = trim(typed);
    mapped(v, starts_ascii_blind(v, "ac-"))
}

/// TS `decodeChildLinkPayload`: `(parentId, ticket)` or nothing.
///
/// Old codes die here (1357): a stamped bare id and a typed bare id carry no
/// one-time part and are refused — no way back to the old path (S10). The
/// case of the stamp and of both halves does not matter (1357j, Support #84:
/// the way for children without a camera). Only the full 96-bit width is an
/// id the server certifies (2942d).
pub fn read(scanned: &[u16]) -> Option<(Vec<u16>, Vec<u16>)> {
    let s = trim(scanned);
    // `withCanonicalStamp`: only the head is rewritten, never the body.
    let stamped: Vec<u16> = if starts_ascii_blind(s, STAMP) { [u16s(STAMP), s[5..].to_vec()].concat() } else { s.to_vec() };
    // `parseAregoCode`: `AG1` + one type character + `:`; the type must be the child's.
    let s = trim(&stamped);
    if s.len() < 5 || s[..5] != u16s(STAMP)[..] {
        return None;
    }
    let body = trim(&s[5..]);
    let parts: Vec<&[u16]> = body.split(|&u| u == SEP).collect();
    let [id, ticket] = parts[..] else { return None };
    let parent = canonical_id(id)?;
    let ticket = mapped(trim(ticket), false)?;
    if !is_device_id(&parent) || !is_ticket(&ticket) {
        return None;
    }
    let bare = if starts_ascii_blind(&parent, "AC-") { &parent[3..] } else { &parent[..] };
    if bare.iter().filter(|&&u| u != b'-' as u16).count() != 24 {
        return None;
    }
    Some((parent, ticket))
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        // 599i/1357: the id stays in the open — the guardian anchor (834) lives
        // on the child taking it from the code, never from the server — and
        // beside it the one-time part only whoever saw the code knows (S12).
        Query::Payload { device_id, ticket } => json!(Jv::Str([u16s(STAMP), device_id, vec![SEP], ticket].concat()).text()),
        Query::Read { scanned } => match read(&scanned) {
            Some((parent, ticket)) => json!({ "parentId": lossy(&parent), "ticket": lossy(&ticket) }),
            None => Value::Null,
        },
        Query::IsTicket { value } => json!(value.as_str().is_some_and(|s| is_ticket(&u16s(s)))),
        // 1357: the one-time part goes last, after a dot behind the ISO time
        // (fixed length, ends with `Z`) — the three front fields stay where
        // they always stood. The server builds the same string (server.js).
        Query::Signed { child_id, parent_id, timestamp, ticket } => {
            json!(Jv::Str(signed_units(child_id, parent_id, timestamp, ticket)).text())
        }
    })
}

/// `<childId>child_link<parentId><timestamp>.<ticket>` in UTF-16 units (also asked by
/// the pending links, `childLinkPending`, 3900ae).
pub(crate) fn signed_units(child_id: Vec<u16>, parent_id: Vec<u16>, timestamp: Vec<u16>, ticket: Vec<u16>) -> Vec<u16> {
    [child_id, u16s("child_link"), parent_id, timestamp, vec![SEP], ticket].concat()
}

/// TS `isChildLinkTicket` (also asked by the pending links, 3900ae).
pub(crate) fn ticket_shape(s: &str) -> bool {
    is_ticket(&u16s(s))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_both_id_forms_in_any_case() {
        let id = "0123456789abcdef01234567";
        let (p, t) = read(&u16s(&format!("ag1K:{}.0A1B2C3D4E5F", id.to_uppercase()))).unwrap();
        assert_eq!((lossy(&p), lossy(&t)), (id.to_string(), "0a1b2c3d4e5f".to_string()));
        let (p, _) = read(&u16s("AG1k:ac-0123-4567-89ab-cdef-0123-4567.0a1b2c3d4e5f")).unwrap();
        assert_eq!(lossy(&p), "AC-0123-4567-89AB-CDEF-0123-4567");
        assert!(read(&u16s(&format!("AG1k:{id}"))).is_none());
        assert!(read(&u16s("AG1k:0123456789ab.0a1b2c3d4e5f")).is_none());
    }
}
