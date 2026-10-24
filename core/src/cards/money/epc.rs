//! EPC-QR / GiroCode — the transfer code banking apps read (1349g, card 9.3).
//!
//! One of two own codes that stand **on purpose** outside the Aregoland type
//! stamp system (`arego-code.ts`): a GiroCode must have the form a foreign bank
//! app expects, or it cannot read it. An `AG1` prefix would be the opposite of
//! **A13** — adopt standards, do not reinvent them. **So the format stays
//! untouched; the scanner learns it, not the other way round.** Building and
//! reading live in one place — whoever touches the wire format sees both sides.
//!
//! Layout (version 002, SCT): eleven lines joined with `\n`, fixed order.
//!
//! ```text
//!  1  BCD          service tag (fixed)
//!  2  002          version
//!  3  1            character set (1 = UTF-8)
//!  4  SCT          SEPA credit transfer
//!  5  <BIC>        optional, empty for us
//!  6  <recipient>  name of the account holder
//!  7  <IBAN>       without spaces
//!  8  <amount>     e.g. `EUR12.34`, empty for us (the donor sets it)
//!  9  <purpose code> optional, empty for us
//! 10  <reference>  optional, empty for us
//! 11  <purpose>    payment reference in plain text
//! ```
//!
//! Line 12 (a note) is allowed by the standard; we never write it, the reader
//! takes it — a foreign code may have more lines than ours.
//!
//! The web's strings are UTF-16 and may hold half a surrogate pair; they cross
//! as JSON text and are worked on as UTF-16 units here, with JavaScript's
//! whitespace set (`\s`, `trim`) and `toUpperCase`, so the core answers what
//! the web code answered byte for byte (`vectors/money.json`).

use serde_json::Value;

use crate::js::js_num;
use crate::jsv::jv::{str_text, type_error, u16s, Jv, U16};
use crate::jsv::text::{js_space, trim};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// The eleven lines we write. Line 12 is allowed by the standard.
const EPC_MIN_LINES: usize = 11;

/// The transfer kinds the reader takes in line 4. 2948b: `INST` (SEPA instant
/// transfer) is a valid head of the same standard — a foreign GiroCode may
/// carry it. We read both.
const EPC_TRANSFER_KINDS: [&str; 2] = ["SCT", "INST"];

/// `{"q": …}` of the `epc` part. Every string crosses as its JSON text
/// (`null`: the argument was `undefined`).
#[derive(Debug, Clone)]
pub enum EpcQuery {
    /// `buildEpcPayload(recipient, iban, purpose)` → the code's JSON text.
    Build { recipient: Option<String>, iban: Option<String>, purpose: Option<String> },
    /// `parseEpcPayload(raw)` → JSON text of the transfer or `null`. `raw` is
    /// `null` when the caller handed in no string.
    Parse { raw: Option<String> },
    /// `isOwnDonationIban(iban, donationIban)` → bool.
    OwnIban { iban: Option<String>, donation_iban: Option<String> },
}

impl EpcQuery {
    pub(super) fn read(q: &str, mut m: Members) -> Result<EpcQuery, String> {
        let out = match q {
            "build" => EpcQuery::Build { recipient: m.opt_string("recipient")?, iban: m.opt_string("iban")?, purpose: m.opt_string("purpose")? },
            "parse" => EpcQuery::Parse { raw: m.opt_string("raw")? },
            "ownIban" => EpcQuery::OwnIban { iban: m.opt_string("iban")?, donation_iban: m.opt_string("donationIban")? },
            other => return Err(format!("epc query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

pub(super) fn query(q: EpcQuery) -> Result<Value, CoreError> {
    match q {
        EpcQuery::Build { recipient, iban, purpose } => {
            let recipient = arg(recipient)?;
            let iban = arg(iban)?;
            let purpose = arg(purpose)?;
            let Jv::Str(iban) = iban else { return Err(type_error("iban.replace is not a function")) };
            Ok(Value::String(str_text(&build(&joined(&recipient), &iban, &joined(&purpose)))))
        }
        EpcQuery::Parse { raw } => {
            let raw = match raw.as_deref().map(Jv::parse) {
                Some(Some(Jv::Str(s))) => Some(s),
                Some(None) => return Err(CoreError::Format("epc parse: raw is no JSON".into())),
                _ => None,
            };
            Ok(Value::String(raw.and_then(|r| parse(&r)).map(|t| t.text()).unwrap_or_else(|| "null".into())))
        }
        EpcQuery::OwnIban { iban, donation_iban } => {
            let (Jv::Str(a), Jv::Str(b)) = (arg(iban)?, arg(donation_iban)?) else {
                return Err(type_error("iban.replace is not a function"));
            };
            Ok(Value::Bool(is_own_donation_iban(&a, &b)))
        }
    }
}

/// An argument from its JSON text; absent is `undefined`, which the code
/// treats as `null` (the join writes both as nothing).
fn arg(text: Option<String>) -> Result<Jv, CoreError> {
    match text {
        None => Ok(Jv::Null),
        Some(t) => Jv::parse(&t).ok_or_else(|| CoreError::Format("epc: an argument is no JSON".into())),
    }
}

// ── JavaScript's string rules on UTF-16 units ───────────────────────────────

/// `s.replace(/\s+/g, "")` (JavaScript's `\s`, [`js_space`]).
pub fn strip_spaces(s: &[u16]) -> U16 {
    s.iter().copied().filter(|&u| !js_space(u)).collect()
}

/// `s.toUpperCase()`: full mapping (`ß` → `SS`), half a surrogate pair stays.
pub fn to_upper(s: &[u16]) -> U16 {
    let mut out = Vec::with_capacity(s.len());
    for c in char::decode_utf16(s.iter().copied()) {
        match c {
            Ok(c) => {
                for up in c.to_uppercase() {
                    let mut buf = [0u16; 2];
                    out.extend_from_slice(up.encode_utf16(&mut buf));
                }
            }
            Err(e) => out.push(e.unpaired_surrogate()),
        }
    }
    out
}

/// `String(v)` as `Array.prototype.join` writes a member: `null` (and
/// `undefined`) is nothing, the rest is `String(v)`.
fn joined(v: &Jv) -> U16 {
    match v {
        Jv::Null => U16::new(),
        other => js_string(other),
    }
}

fn js_string(v: &Jv) -> U16 {
    match v {
        Jv::Null => u16s("null"),
        Jv::Bool(b) => u16s(if *b { "true" } else { "false" }),
        Jv::Num(n) => u16s(&js_num(*n)),
        Jv::Str(s) => s.clone(),
        Jv::Arr(items) => {
            let mut out = U16::new();
            for (i, x) in items.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                out.extend(joined(x));
            }
            out
        }
        Jv::Obj(_) => u16s("[object Object]"),
    }
}

// ── building ────────────────────────────────────────────────────────────────

/// `buildEpcPayload`: the transfer text. The amount stays empty: the donor
/// sets what they want to give. The payment reference is a fixed, neutral
/// text without any personal identifier (card 9.4: no AL-ID).
pub fn build(recipient: &[u16], iban: &[u16], purpose: &[u16]) -> U16 {
    let lines: [U16; 11] = [
        u16s("BCD"),         // service tag
        u16s("002"),         // version
        u16s("1"),           // character set UTF-8
        u16s("SCT"),         // SEPA credit transfer
        U16::new(),          // BIC (optional, empty)
        recipient.to_vec(),  // recipient name
        strip_spaces(iban),  // IBAN without spaces
        U16::new(),          // amount (voluntary → empty)
        U16::new(),          // purpose code
        U16::new(),          // reference
        purpose.to_vec(),    // payment reference (neutral, nothing personal)
    ];
    lines.join(&(b'\n' as u16))
}

// ── reading ─────────────────────────────────────────────────────────────────

/// What a read GiroCode carries. Everything but the IBAN may be empty.
#[derive(Debug, Clone, PartialEq)]
pub struct EpcTransfer {
    /// Name of the account holder (mandatory in EPC, may be empty in practice).
    pub recipient: U16,
    /// IBAN without spaces, always upper case.
    pub iban: U16,
    /// BIC, or empty.
    pub bic: U16,
    /// The amount as raw text as it stands on the code (`EUR12.34`), or empty.
    /// Deliberately NOT turned into a number: we only show it, and a
    /// calculation of our own could be off on a foreign code.
    pub amount: U16,
    /// Payment reference in plain text, or empty.
    pub purpose: U16,
}

impl EpcTransfer {
    /// `JSON.stringify` of the object the web code returned (its member order).
    pub fn text(&self) -> String {
        format!(
            "{{\"recipient\":{},\"iban\":{},\"bic\":{},\"amount\":{},\"purpose\":{}}}",
            str_text(&self.recipient),
            str_text(&self.iban),
            str_text(&self.bic),
            str_text(&self.amount),
            str_text(&self.purpose)
        )
    }
}

/// `/^[A-Z]{2}\d{2}[A-Z0-9]{1,30}$/` — the IBAN's FORM only (two letters, two
/// digits, then up to 30 characters; `\d` is ASCII in JavaScript).
fn iban_shaped(s: &[u16]) -> bool {
    let upper = |u: u16| (b'A' as u16..=b'Z' as u16).contains(&u);
    let digit = |u: u16| (b'0' as u16..=b'9' as u16).contains(&u);
    (5..=34).contains(&s.len())
        && s[..2].iter().all(|&u| upper(u))
        && s[2..4].iter().all(|&u| digit(u))
        && s[4..].iter().all(|&u| upper(u) || digit(u))
}

/// `parseEpcPayload`: the transfer a text carries, or `None` when it is none.
///
/// **Strict at the head, lenient in the rest.** Recognised is only what carries
/// `BCD` in line 1, `SCT` or `INST` in line 4 and an IBAN-shaped line 7 —
/// whether a transfer card opens hangs on that, and a false alarm would be
/// especially unpleasant here. Everything after that is taken as it comes: a
/// foreign code may carry an amount, a reference and a twelfth line ours never
/// has.
///
/// The IBAN is checked for its **form** only — the check digits are NOT
/// recomputed. On purpose: we trigger no transfer, we show what is on the
/// code. A calculation of our own could be wrong and reject a valid code; the
/// person's bank app checks it anyway.
pub fn parse(raw: &[u16]) -> Option<EpcTransfer> {
    // Unify line ends: a foreign writer may send CRLF (or a lone CR).
    let mut text = U16::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == 0x0D {
            text.push(0x0A);
            if raw.get(i + 1) == Some(&0x0A) {
                i += 1;
            }
        } else {
            text.push(raw[i]);
        }
        i += 1;
    }
    let lines: Vec<&[u16]> = text.split(|&u| u == 0x0A).collect();
    if lines.len() < EPC_MIN_LINES {
        return None;
    }
    if to_upper(trim(lines[0])) != u16s("BCD") {
        return None;
    }
    let kind = to_upper(trim(lines[3]));
    if !EPC_TRANSFER_KINDS.iter().any(|k| u16s(k) == kind) {
        return None;
    }
    let iban = to_upper(&strip_spaces(lines[6]));
    if !iban_shaped(&iban) {
        return None;
    }
    Some(EpcTransfer {
        recipient: trim(lines[5]).to_vec(),
        iban,
        bic: to_upper(trim(lines[4])),
        amount: trim(lines[7]).to_vec(),
        purpose: trim(lines[10]).to_vec(),
    })
}

/// `isOwnDonationIban`: is this our own donation account? The scanner then
/// says „this is our donation code" instead of „some transfer" — it knows, so
/// it says so. The IBAN is compared, not the name: the name may change, the
/// account stays.
pub fn is_own_donation_iban(iban: &[u16], donation_iban: &[u16]) -> bool {
    to_upper(&strip_spaces(iban)) == to_upper(&strip_spaces(donation_iban))
}
