//! A wallet file (`.pkpass`, and a bundle `.pkpasses`) into the vault (card 13
//! 13.10, 597bg; web `src/app/lib/passwords/pkpass.ts`): what one `pass.json`
//! fills the card or ticket form with, and how a bundle's passes become one
//! ticket.
//!
//! What is taken from a pass:
//!   - the code: `barcodes[]` (or the old single `barcode`), the first one that
//!     can be shown — QR, or Code 128 the encoder can draw. A pass with only
//!     PDF417 or Aztec is refused as a whole: nothing half saved.
//!   - `eventTicket` → a ticket: what (the event's name, else a field that is
//!     no date, else the description), day and time, place (the venue, else a
//!     field named like one), seat (the semantics' seats, else seat/row/section
//!     fields).
//!   - `storeCard` → a customer card: name (organisation or description) and the code.
//!   - other kinds → a ticket when they carry a date, else a card — the person
//!     checks the form before saving.
//! The pass's signature is not checked: nothing in it is trusted beyond being
//! shown.
//!
//! What stays with the platform: the zip container (the web's `zip-reader.ts`
//! with the platform's inflater, shared with the data export) and the day and
//! time a W3C date text is on this device (`new Date(…)` in the device's
//! zone). The web asks which date texts a pass carries (`dates`), turns each
//! into the local day and time, and hands them in (`when`).

use serde_json::{json, Value};

use super::cards::code_fits;
use super::passkeys::to_lower;
use super::rows;
use crate::js::{js_num, JsObject};
use crate::jsv::jv::{type_error, u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// A wallet file bigger than this is not a pass (passes are a few hundred KB with their images).
pub const MAX_PKPASS_BYTES: u32 = 10 * 1024 * 1024;

#[derive(Debug, Clone)]
pub enum PkpassQuery {
    /// The date texts the pass carries, in the order they are asked for.
    Dates { pass: Option<String> },
    /// `readPassJson(pass)` with the local day and time of each date text.
    Read { pass: Option<String>, when: Option<String> },
    /// A bundle's passes (each `readPassJson`'s answer, as text) into one result.
    Bundle { results: Vec<String> },
    Constants {},
}

impl PkpassQuery {
    pub fn from_json(v: Value) -> Result<PkpassQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "pkpass query")?;
        let q = match q.as_str() {
            "dates" => PkpassQuery::Dates { pass: m.opt_string("pass")? },
            "read" => PkpassQuery::Read { pass: m.opt_string("pass")?, when: m.opt_string("when")? },
            "bundle" => PkpassQuery::Bundle { results: m.strings("results")? },
            "constants" => PkpassQuery::Constants {},
            other => return Err(format!("pkpass query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

/// `obj(v)`: an object that is no array.
fn obj(v: Option<&Jv>) -> Option<&Jv> {
    v.filter(|v| matches!(v, Jv::Obj(_)))
}

/// `str(v)`: a text trimmed when anything is left, a number as text.
fn str_of(v: Option<&Jv>) -> Option<U16> {
    match v {
        Some(Jv::Str(s)) => {
            let t = trim(s);
            (!t.is_empty()).then(|| t.to_vec())
        }
        Some(Jv::Num(n)) => Some(u16s(&js_num(*n))),
        _ => None,
    }
}

struct Field {
    key: U16,
    label: Option<U16>,
    value: Option<U16>,
}

fn fields_of(style: Option<&Jv>) -> Vec<Field> {
    let Some(style) = style else { return Vec::new() };
    let mut out = Vec::new();
    for group in ["primaryFields", "secondaryFields", "auxiliaryFields", "headerFields"] {
        let Some(Jv::Arr(list)) = style.get(group) else { continue };
        for f in list {
            let Some(o) = obj(Some(f)) else { continue };
            let Some(key) = str_of(o.get("key")) else { continue };
            out.push(Field { key: to_lower(&key), label: str_of(o.get("label")), value: str_of(o.get("value")) });
        }
    }
    out
}

fn contains(hay: &[u16], needle: &str) -> bool {
    let n = u16s(needle);
    hay.windows(n.len()).any(|w| w == n.as_slice())
}

fn code(value: &[u16], format: &str) -> Jv {
    let mut o = JsObject::new();
    o.set("value", Jv::Str(value.to_vec()));
    o.set("format", Jv::s(format));
    Jv::Obj(o)
}

/// `pickCode`: the first code that can be shown, or why not.
fn pick_code(pass: &Jv) -> Result<Jv, &'static str> {
    let list: Vec<Jv> = match pass.get("barcodes") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => match pass.get("barcode") {
            Some(b) if b.truthy() => vec![b.clone()],
            _ => Vec::new(),
        },
    };
    let mut any = false;
    for b in &list {
        let Some(o) = obj(Some(b)) else { continue };
        let Some(Jv::Str(message)) = o.get("message") else { continue };
        if message.is_empty() {
            continue;
        }
        any = true;
        let format = o.get("format");
        if format.is_some_and(|f| f.is_str("PKBarcodeFormatQR")) {
            return Ok(code(message, "qr"));
        }
        if format.is_some_and(|f| f.is_str("PKBarcodeFormatCode128")) && code_fits(message, "code128") {
            return Ok(code(message, "code128"));
        }
    }
    Err(if any { "code_not_shown" } else { "no_code" })
}

/// The local day and time the platform gave for one date text.
type When = Option<(Jv, Jv)>;

fn local(v: Option<&Jv>, when: &Jv) -> Result<When, CoreError> {
    let Some(s) = str_of(v) else { return Ok(None) };
    let key = String::from_utf16_lossy(&s);
    match when.get(&key) {
        None => Err(CoreError::Format("pkpass: a date text came without its local day".into())),
        Some(Jv::Obj(o)) => Ok(Some((o.get("date").cloned().unwrap_or(Jv::Null), o.get("time").cloned().unwrap_or(Jv::Null)))),
        Some(_) => Ok(None),
    }
}

fn seat_text(semantics: Option<&Jv>, fields: &[Field]) -> Option<U16> {
    let first = match semantics.and_then(|s| s.get("seats")) {
        Some(Jv::Arr(seats)) => seats.iter().find(|s| obj(Some(s)).is_some()),
        _ => None,
    };
    let dot = u16s(" · ");
    let join = |parts: Vec<U16>| {
        let mut out = U16::new();
        for (i, p) in parts.into_iter().enumerate() {
            if i > 0 {
                out.extend(&dot);
            }
            out.extend(p);
        }
        out
    };
    if let Some(first) = first {
        let parts: Vec<U16> = ["seatSection", "seatRow", "seatNumber"].iter().filter_map(|k| str_of(first.get(k))).collect();
        if !parts.is_empty() {
            return Some(join(parts));
        }
        if let Some(d) = str_of(first.get("seatDescription")) {
            return Some(d);
        }
    }
    let wanted = ["section", "block", "row", "reihe", "seat", "platz"];
    let parts: Vec<U16> = fields
        .iter()
        .filter(|f| f.value.is_some() && wanted.iter().any(|w| contains(&f.key, w)))
        .map(|f| {
            let v = f.value.clone().expect("a value");
            match &f.label {
                Some(l) => {
                    let mut t = l.clone();
                    t.push(u16::from(b' '));
                    t.extend(v);
                    t
                }
                None => v,
            }
        })
        .collect();
    (!parts.is_empty()).then(|| join(parts))
}

fn place_text(semantics: Option<&Jv>, fields: &[Field]) -> Option<U16> {
    if let Some(v) = semantics.and_then(|s| str_of(s.get("venueName"))) {
        return Some(v);
    }
    fields
        .iter()
        .find(|f| f.value.is_some() && ["venue", "location", "ort", "place", "stadium", "arena"].iter().any(|w| contains(&f.key, w)))
        .and_then(|f| f.value.clone())
}

fn refused(reason: &str) -> Jv {
    let mut o = JsObject::new();
    o.set("ok", Jv::Bool(false));
    o.set("reason", Jv::s(reason));
    Jv::Obj(o)
}

/// The date texts `readPassJson` reads, as the web must turn them into a local day.
pub fn dates(pass: &Jv) -> Vec<String> {
    let semantics = obj(pass.get("semantics"));
    let mut out: Vec<String> = Vec::new();
    for v in [semantics.and_then(|s| s.get("eventStartDate")), pass.get("relevantDate")] {
        if let Some(s) = str_of(v) {
            let s = String::from_utf16_lossy(&s);
            if !out.contains(&s) {
                out.push(s);
            }
        }
    }
    out
}

/// `readPassJson`: what the card or ticket form is filled with.
pub fn read(pass: &Jv, when: &Jv) -> Result<Jv, CoreError> {
    if matches!(pass, Jv::Null) {
        return Err(type_error("Cannot read properties of null (reading 'barcodes')"));
    }
    let code = match pick_code(pass) {
        Ok(c) => c,
        Err(reason) => return Ok(refused(reason)),
    };
    let semantics = obj(pass.get("semantics"));
    let style = ["eventTicket", "storeCard", "boardingPass", "coupon", "generic"].iter().find_map(|k| obj(pass.get(k)));
    let fields = fields_of(style);
    let at = match local(semantics.and_then(|s| s.get("eventStartDate")), when)? {
        Some(w) => Some(w),
        None => local(pass.get("relevantDate"), when)?,
    };
    let description = str_of(pass.get("description"));
    let org = str_of(pass.get("organizationName")).or_else(|| str_of(pass.get("logoText")));

    let mut out = JsObject::new();
    out.set("ok", Jv::Bool(true));
    if obj(pass.get("storeCard")).is_some() || (obj(pass.get("eventTicket")).is_none() && at.is_none()) {
        let mut card = JsObject::new();
        card.set("name", Jv::Str(org.or(description).unwrap_or_default()));
        card.set("code", code);
        out.set("kind", Jv::s("card"));
        out.set("card", Jv::Obj(card));
        return Ok(Jv::Obj(out));
    }
    let not_a_day = |k: &[u16]| ["date", "time", "datum", "uhrzeit"].iter().any(|w| contains(k, w));
    let name = semantics
        .and_then(|s| str_of(s.get("eventName")))
        .or_else(|| fields.iter().find(|f| f.value.is_some() && !not_a_day(&f.key)).and_then(|f| f.value.clone()))
        .or(description)
        .or(org);
    let seat = seat_text(semantics, &fields);
    let mut ticket = JsObject::new();
    if let Some(n) = name {
        ticket.set("name", Jv::Str(n));
    }
    if let Some((date, time)) = at {
        ticket.set("date", date);
        ticket.set("time", time);
    }
    if let Some(p) = place_text(semantics, &fields) {
        ticket.set("place", Jv::Str(p));
    }
    let mut s = JsObject::new();
    s.set("code", code);
    if let Some(seat) = seat {
        s.set("seat", Jv::Str(seat));
    }
    ticket.set("seats", Jv::Arr(vec![Jv::Obj(s)]));
    out.set("kind", Jv::s("ticket"));
    out.set("ticket", Jv::Obj(ticket));
    Ok(Jv::Obj(out))
}

/// A bundle: one refused pass refuses it (nothing half saved); several
/// tickets for the same thing and day become one ticket with a code per seat;
/// anything else is a mixed bundle.
pub fn bundle(results: &[Jv]) -> Jv {
    if let Some(r) = results.iter().find(|r| !r.get("ok").is_some_and(Jv::truthy)) {
        return r.clone();
    }
    if results.len() == 1 {
        return results[0].clone();
    }
    let tickets: Vec<&Jv> = results.iter().filter(|r| r.get("kind").is_some_and(|k| k.is_str("ticket"))).collect();
    let first = tickets.first().and_then(|r| r.get("ticket"));
    let same_member = |a: Option<&Jv>, b: Option<&Jv>| match (a, b) {
        (Some(x), Some(y)) => x.strict_eq(y),
        (None, None) => true,
        _ => false,
    };
    let same = first.is_some_and(|f| {
        tickets.len() == results.len()
            && tickets.iter().all(|r| {
                let t = r.get("ticket");
                same_member(t.and_then(|t| t.get("name")), f.get("name")) && same_member(t.and_then(|t| t.get("date")), f.get("date"))
            })
    });
    if !same {
        return refused("mixed_bundle");
    }
    let mut seats = Vec::new();
    for r in &tickets {
        if let Some(Jv::Arr(s)) = r.get("ticket").and_then(|t| t.get("seats")) {
            seats.extend(s.iter().cloned());
        }
    }
    let mut ticket = first.expect("a first ticket").spread();
    ticket.set("seats", Jv::Arr(seats));
    let mut out = JsObject::new();
    out.set("ok", Jv::Bool(true));
    out.set("kind", Jv::s("ticket"));
    out.set("ticket", Jv::Obj(ticket));
    Jv::Obj(out)
}

fn parsed(t: &Option<String>, what: &str) -> Result<Jv, CoreError> {
    rows::value(t, "pkpass")?.ok_or_else(|| type_error(&format!("Cannot read properties of undefined (reading '{what}')")))
}

impl PkpassQuery {
    pub fn answer(self) -> Result<Value, CoreError> {
        Ok(match self {
            PkpassQuery::Dates { pass } => json!(dates(&parsed(&pass, "semantics")?)),
            // As JSON text: a pass may hold a lone surrogate.
            PkpassQuery::Read { pass, when } => {
                let when = rows::value(&when, "pkpass")?.unwrap_or(Jv::Obj(JsObject::new()));
                Value::String(read(&parsed(&pass, "barcodes")?, &when)?.text())
            }
            PkpassQuery::Bundle { results } => {
                let results = results
                    .iter()
                    .map(|t| Jv::parse(t).ok_or_else(|| CoreError::Format("pkpass: a result is no JSON".into())))
                    .collect::<Result<Vec<_>, _>>()?;
                Value::String(bundle(&results).text())
            }
            PkpassQuery::Constants {} => json!({ "maxPkpassBytes": MAX_PKPASS_BYTES }),
        })
    }
}
