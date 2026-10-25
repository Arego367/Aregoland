//! Customer cards and tickets in the vault (card 13 13.10, 597ay; web
//! `src/app/lib/passwords/cards.ts`): a card is a name and one code shown as
//! barcode or QR, a ticket is what, when, where and one code per seat.
//!
//! Stored under `aregoland_vault_cards` as one JSON array beside the password
//! entries, travelling over their own pot `vault_card` (the web adapter does
//! the mirroring with what this part answers). Every writer writes first and
//! answers only what was written, as the entries do (1409e, P16).
//!
//! Whether a code can be shown is the rule of the web's own encoders
//! (`barcode-encode.ts`, `qr-encode.ts`): this part checks only that a value
//! FITS its format — the drawing stays with the screen. Records cross as JSON
//! text both ways (member order, lone surrogates); the ids are drawn by the
//! platform and handed in.
//!
//! The list: which tickets are coming and which are past on a given day, in
//! their order, and what the filter pills count. The day is the device's
//! (`localToday`, its own time zone) and comes in. The search and the cards'
//! order by name stay on the web: they lower-case and sort in the app
//! language (ICU), which the core does not carry.

use serde_json::{json, Value};

use super::entries::PALETTE_TONES;
use super::rows::{self, is_object, is_str, opt_str, same_id, text_of};
use crate::doors::keys;
use crate::js::{iso, JsObject};
use crate::jsv::jv::{type_error, u16s, Jv};
use crate::jsv::text::{collate, js_space, trim};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// A QR code holds at most this many UTF-16 units here.
pub const MAX_CODE_LENGTH: usize = 2000;
pub const MAX_SEATS: usize = 20;
pub const MAX_TEXT: usize = 200;
/// What a QR code of version 40 at level M holds in byte mode:
/// (3706 data codewords · 8 − 4 − 16) / 8 (`qrFits`, `qr-encode.ts`).
pub const QR_M_MAX_BYTES: usize = 2331;

pub const BARCODE_FORMATS: [&str; 6] = ["ean13", "ean8", "upca", "code128", "code39", "itf"];

#[derive(Debug, Default)]
pub struct Cards;

/// Every value from the web crosses as `JSON.stringify(value)`.
#[derive(Debug, Clone)]
pub enum CardsAction {
    AddCard { input: Option<String>, id: Option<String> },
    UpdateCard { id: Option<String>, input: Option<String> },
    AddTicket { input: Option<String>, id: Option<String> },
    UpdateTicket { id: Option<String>, input: Option<String> },
    Remove { id: Option<String> },
}

#[derive(Debug, Clone)]
pub enum CardsQuery {
    List {},
    Get { id: Option<String> },
    /// Would `addCard` / `addTicket` take this input? The web draws an id only then.
    UsableCard { input: Option<String> },
    UsableTicket { input: Option<String> },
    IsItem { value: Option<String> },
    IsFormat { value: Option<String> },
    Showable { code: Option<String> },
    Normalize { value: Option<String>, format: Option<String> },
    IsDate { value: Option<String> },
    IsTime { value: Option<String> },
    /// The list split on `today` (the items as the web's search left them).
    Sections { items: Option<String>, today: Option<String> },
    Count { items: Option<String>, today: Option<String> },
    IsPast { ticket: Option<String>, today: Option<String> },
}

impl CardsAction {
    pub fn from_json(v: Value) -> Result<CardsAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "cards action")?;
        let a = match op.as_str() {
            "addCard" => CardsAction::AddCard { input: m.opt_string("input")?, id: m.opt_string("id")? },
            "updateCard" => CardsAction::UpdateCard { id: m.opt_string("id")?, input: m.opt_string("input")? },
            "addTicket" => CardsAction::AddTicket { input: m.opt_string("input")?, id: m.opt_string("id")? },
            "updateTicket" => CardsAction::UpdateTicket { id: m.opt_string("id")?, input: m.opt_string("input")? },
            "remove" => CardsAction::Remove { id: m.opt_string("id")? },
            other => return Err(format!("cards action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl CardsQuery {
    pub fn from_json(v: Value) -> Result<CardsQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "cards query")?;
        let q = match q.as_str() {
            "list" => CardsQuery::List {},
            "get" => CardsQuery::Get { id: m.opt_string("id")? },
            "usableCard" => CardsQuery::UsableCard { input: m.opt_string("input")? },
            "usableTicket" => CardsQuery::UsableTicket { input: m.opt_string("input")? },
            "isItem" => CardsQuery::IsItem { value: m.opt_string("value")? },
            "isFormat" => CardsQuery::IsFormat { value: m.opt_string("value")? },
            "showable" => CardsQuery::Showable { code: m.opt_string("code")? },
            "normalize" => CardsQuery::Normalize { value: m.opt_string("value")?, format: m.opt_string("format")? },
            "isDate" => CardsQuery::IsDate { value: m.opt_string("value")? },
            "isTime" => CardsQuery::IsTime { value: m.opt_string("value")? },
            "sections" => CardsQuery::Sections { items: m.opt_string("items")?, today: m.opt_string("today")? },
            "count" => CardsQuery::Count { items: m.opt_string("items")?, today: m.opt_string("today")? },
            "isPast" => CardsQuery::IsPast { ticket: m.opt_string("ticket")?, today: m.opt_string("today")? },
            other => return Err(format!("cards query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

fn value(t: &Option<String>) -> Result<Option<Jv>, CoreError> {
    rows::value(t, "cards")
}

// ── codes ───────────────────────────────────────────────────────────────────

/// `isVaultCodeFormat`: `"qr"` or one of the barcode formats.
pub fn is_code_format(v: Option<&Jv>) -> bool {
    v.is_some_and(|v| v.is_str("qr") || BARCODE_FORMATS.iter().any(|f| v.is_str(f)))
}

/// The number of UTF-8 bytes `TextEncoder` writes (a lone surrogate as U+FFFD).
fn utf8_len(s: &[u16]) -> usize {
    char::decode_utf16(s.iter().copied())
        .map(|c| match c {
            Ok(c) => c.len_utf8(),
            Err(_) => 3,
        })
        .sum()
}

/// `qrFits(text, "M")`.
pub fn qr_fits(s: &[u16]) -> bool {
    utf8_len(s) <= QR_M_MAX_BYTES
}

/// The check digit of an EAN/UPC body (`eanCheckDigit`).
fn ean_check(body: &[u16]) -> u32 {
    let mut sum = 0u32;
    for (i, &u) in body.iter().rev().enumerate() {
        let d = u32::from(u) - 48;
        sum += if i % 2 == 0 { d * 3 } else { d };
    }
    (10 - sum % 10) % 10
}

fn ean_ok(s: &[u16], len: usize) -> bool {
    s.len() == len && rows::all_digits(s) && ean_check(&s[..len - 1]) == u32::from(s[len - 1]) - 48
}

/// Code 39's characters (`CODE39_PATTERNS`), the start/stop `*` excluded.
fn code39_char(u: u16) -> bool {
    matches!(u, 0x30..=0x39 | 0x41..=0x5A) || b"-. $/+%".iter().any(|&c| u == u16::from(c))
}

/// `encodeBarcode(value, format) !== null` — whether the value fits the
/// format. A format the encoder does not know falls out of its `switch`
/// without an answer, which is `!== null` too: such a code counts as showable
/// (the shape check refuses its format before this is asked).
fn barcode_fits(s: &[u16], format: &Jv) -> bool {
    let Some(f) = format.as_str() else { return true };
    match String::from_utf16_lossy(f).as_str() {
        "ean13" => ean_ok(s, 13),
        "upca" => ean_ok(s, 12),
        "ean8" => ean_ok(s, 8),
        "code128" => !s.is_empty() && s.iter().all(|&u| (32..=126).contains(&u)),
        "code39" => !s.is_empty() && s.iter().all(|&u| code39_char(u)),
        "itf" => rows::all_digits(s) && s.len() % 2 == 0,
        _ => true,
    }
}

/// Whether `value` fits the barcode `format` (`encodeBarcode(…) !== null`).
pub fn code_fits(value: &[u16], format: &str) -> bool {
    barcode_fits(value, &Jv::s(format))
}

/// `isShowableCode`: a barcode format the value fits, or a QR text level M holds.
pub fn is_showable(code: &Jv) -> Result<bool, CoreError> {
    let value = code.prop("value")?;
    let Some(Jv::Str(s)) = value else {
        // The web reaches this only through the shape check, which wants text.
        return Ok(false);
    };
    if s.is_empty() || s.len() > MAX_CODE_LENGTH {
        return Ok(false);
    }
    let format = code.prop("format")?.cloned().unwrap_or(Jv::Null);
    Ok(if format.is_str("qr") { qr_fits(s) } else { barcode_fits(s, &format) })
}

/// `isVaultCode`: an object with a value of 1–2000 units and a known format.
fn is_code(v: Option<&Jv>) -> bool {
    let Some(Jv::Obj(c)) = v else { return false };
    matches!(c.get("value"), Some(Jv::Str(s)) if !s.is_empty() && s.len() <= MAX_CODE_LENGTH) && is_code_format(c.get("format"))
}

/// `pickBarcodeFormat`: a valid EAN-13 / UPC-A / EAN-8 stays that, the rest is Code 128.
pub fn pick_format(s: &[u16]) -> &'static str {
    if ean_ok(s, 13) {
        "ean13"
    } else if ean_ok(s, 12) {
        "upca"
    } else if ean_ok(s, 8) {
        "ean8"
    } else {
        "code128"
    }
}

fn code_of(value: Vec<u16>, format: Jv) -> Jv {
    let mut o = JsObject::new();
    o.set("value", Jv::Str(value));
    o.set("format", format);
    Jv::Obj(o)
}

/// `normalizeCode(value, format)`: a QR text trimmed, a barcode number
/// without its spaces and „Strichcode" resolved to the format that fits;
/// `None` when it cannot be shown.
pub fn normalize(value: Option<&Jv>, format: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    let Some(Jv::Str(s)) = value else {
        return Err(type_error(if format.is_some_and(|f| f.is_str("qr")) { "value.trim is not a function" } else { "value.replace is not a function" }));
    };
    let format = format.cloned().unwrap_or(Jv::Null);
    if format.is_str("qr") {
        let v = trim(s);
        return Ok((!v.is_empty() && v.len() <= MAX_CODE_LENGTH && qr_fits(v)).then(|| code_of(v.to_vec(), Jv::s("qr"))));
    }
    let v: Vec<u16> = s.iter().copied().filter(|&u| !js_space(u)).collect();
    if v.is_empty() {
        return Ok(None);
    }
    let resolved = if format.is_str("barcode") { Jv::s(pick_format(&v)) } else { format };
    let code = code_of(v, resolved);
    Ok(is_showable(&code)?.then_some(code))
}

// ── days and times ──────────────────────────────────────────────────────────

fn digits_at(s: &[u16], at: usize, n: usize) -> Option<u32> {
    let part = s.get(at..at + n)?;
    rows::all_digits(part).then(|| part.iter().fold(0, |a, &u| a * 10 + (u32::from(u) - 48)))
}

/// `isIsoDate`: `YYYY-MM-DD` and a real calendar day. JavaScript's `Date.UTC`
/// reads the years 0–99 as 1900–1999, so `0000`–`0099` never come back as
/// themselves and are refused.
pub fn is_iso_date(v: Option<&Jv>) -> bool {
    let Some(Jv::Str(s)) = v else { return false };
    if s.len() != 10 || s[4] != u16::from(b'-') || s[7] != u16::from(b'-') {
        return false;
    }
    let (Some(y), Some(m), Some(d)) = (digits_at(s, 0, 4), digits_at(s, 5, 2), digits_at(s, 8, 2)) else { return false };
    if y < 100 || !(1..=12).contains(&m) || d < 1 {
        return false;
    }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let days = match m {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    d <= days
}

/// `isClockTime`: `HH:MM`, 00:00–23:59.
pub fn is_clock_time(v: Option<&Jv>) -> bool {
    let Some(Jv::Str(s)) = v else { return false };
    s.len() == 5 && s[2] == u16::from(b':') && matches!((digits_at(s, 0, 2), digits_at(s, 3, 2)), (Some(h), Some(m)) if h <= 23 && m <= 59)
}

// ── shapes ──────────────────────────────────────────────────────────────────

/// `isVaultCardItem`: the shape check for what is read back or arrives from
/// another device. Foreign members are allowed and kept.
pub fn is_item(v: Option<&Jv>) -> bool {
    let Some(Jv::Obj(e)) = v else { return false };
    if !is_str(e.get("id")) || !matches!(e.get("name"), Some(Jv::Str(n)) if !n.is_empty()) {
        return false;
    }
    if !e.get("tone").is_some_and(|t| PALETTE_TONES.iter().any(|p| t.is_str(p))) || !is_str(e.get("createdAt")) || !is_str(e.get("updatedAt")) {
        return false;
    }
    let kind = e.get("kind");
    if kind.is_some_and(|k| k.is_str("card")) {
        return is_code(e.get("code"));
    }
    if !kind.is_some_and(|k| k.is_str("ticket")) {
        return false;
    }
    let time_ok = |k: &str| e.get(k).is_none() || is_clock_time(e.get(k));
    is_iso_date(e.get("date"))
        && time_ok("time")
        && time_ok("doors")
        && opt_str(e.get("place"))
        && matches!(e.get("seats"), Some(Jv::Arr(seats)) if !seats.is_empty() && seats.len() <= MAX_SEATS && seats.iter().all(|s| {
            is_object(Some(s)) && is_code(s.get("code")) && opt_str(s.get("seat"))
        }))
}

// ── cleaning what a form hands in ───────────────────────────────────────────

/// `clip`: `(s ?? "").trim().slice(0, 200) || undefined`.
fn clip(s: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    match s {
        None | Some(Jv::Null) => Ok(None),
        Some(Jv::Str(s)) => {
            let t = trim(s);
            let cut = &t[..t.len().min(MAX_TEXT)];
            Ok((!cut.is_empty()).then(|| Jv::Str(cut.to_vec())))
        }
        Some(_) => Err(type_error("s.trim is not a function")),
    }
}

fn input_of(input: Option<&Jv>, first: &str) -> Result<Jv, CoreError> {
    match input {
        None => Err(type_error(&format!("Cannot read properties of undefined (reading '{first}')"))),
        Some(v) => {
            v.prop(first)?;
            Ok(v.clone())
        }
    }
}

/// `cleanCard`: `{name, code}` — the code as it was handed in.
fn clean_card(input: Option<&Jv>) -> Result<Option<JsObject<Jv>>, CoreError> {
    let input = input_of(input, "name")?;
    let Some(name) = clip(input.prop("name")?)? else { return Ok(None) };
    let code = input.prop("code")?;
    if !is_code(code) || !is_showable(code.expect("a code"))? {
        return Ok(None);
    }
    let mut out = JsObject::new();
    out.set("name", name);
    out.set("code", code.expect("a code").clone());
    Ok(Some(out))
}

/// `x.length` as `!x.length || x.length > 20` reads it, then `for (… of x)`.
fn seats_of(seats: Option<&Jv>) -> Result<Option<Vec<Jv>>, CoreError> {
    let len = match seats {
        None => return Err(type_error("Cannot read properties of undefined (reading 'length')")),
        Some(Jv::Null) => return Err(type_error("Cannot read properties of null (reading 'length')")),
        Some(Jv::Arr(a)) => a.len() as f64,
        Some(Jv::Str(s)) => s.len() as f64,
        Some(Jv::Obj(o)) => match o.get("length") {
            Some(Jv::Num(n)) => *n,
            Some(v) if v.truthy() => return Err(type_error("input.seats is not iterable")),
            _ => 0.0,
        },
        Some(_) => 0.0,
    };
    if len == 0.0 || len.is_nan() || len > MAX_SEATS as f64 {
        return Ok(None);
    }
    seats.expect("seats").iterate().map(Some)
}

/// `cleanTicket`: `{name, date, seats, time?, doors?, place?}` in this order.
fn clean_ticket(input: Option<&Jv>) -> Result<Option<JsObject<Jv>>, CoreError> {
    let input = input_of(input, "name")?;
    let Some(name) = clip(input.prop("name")?)? else { return Ok(None) };
    let date = input.prop("date")?;
    if !is_iso_date(date) {
        return Ok(None);
    }
    for k in ["time", "doors"] {
        let v = input.prop(k)?;
        if v.is_some() && !is_clock_time(v) {
            return Ok(None);
        }
    }
    let Some(list) = seats_of(input.prop("seats")?)? else { return Ok(None) };
    let mut seats = Vec::with_capacity(list.len());
    for s in &list {
        let code = s.prop("code")?;
        if !is_code(code) || !is_showable(code.expect("a code"))? {
            return Ok(None);
        }
        let mut seat = JsObject::new();
        seat.set("code", code.expect("a code").clone());
        if let Some(text) = clip(s.prop("seat")?)? {
            seat.set("seat", text);
        }
        seats.push(Jv::Obj(seat));
    }
    let mut out = JsObject::new();
    out.set("name", name);
    out.set("date", date.expect("a date").clone());
    out.set("seats", Jv::Arr(seats));
    for k in ["time", "doors"] {
        if let Some(v) = input.prop(k)?.filter(|v| v.truthy()) {
            out.set(k, v.clone());
        }
    }
    if let Some(place) = clip(input.prop("place")?)? {
        out.set("place", place);
    }
    Ok(Some(out))
}

// ── the store ───────────────────────────────────────────────────────────────

/// `loadVaultCards`.
pub fn load(cx: &Context) -> Result<Vec<Jv>, CoreError> {
    rows::load(cx, &keys::AREGOLAND_VAULT_CARDS, |e| is_item(Some(e)))
}

fn save(cx: &Context, all: &[Jv]) -> bool {
    rows::save(cx, &keys::AREGOLAND_VAULT_CARDS, &Jv::Arr(all.to_vec()))
}

/// `{...fields, kind, id, tone, createdAt, updatedAt}`.
fn record(fields: JsObject<Jv>, kind: &str, id: Jv, tone: Jv, created: Jv, updated: Jv) -> Jv {
    let mut out = fields;
    out.set("kind", Jv::s(kind));
    out.set("id", id);
    out.set("tone", tone);
    out.set("createdAt", created);
    out.set("updatedAt", updated);
    Jv::Obj(out)
}

/// `t.date < today`: a ticket is past from the day after its date.
fn is_past(t: &Jv, today: &[u16]) -> bool {
    matches!(t.get("date"), Some(Jv::Str(d)) if d.as_slice() < today)
}

/// `ticketKey`: `` `${date} ${time ?? "99:99"}` `` (a stored ticket holds
/// text in both, the shape check saw to it).
fn ticket_key(t: &Jv) -> Vec<u16> {
    let part = |v: Option<&Jv>, or: &str| match v {
        None | Some(Jv::Null) => u16s(or),
        Some(Jv::Str(s)) => s.clone(),
        Some(other) => u16s(&other.text()),
    };
    let mut k = part(t.get("date"), "undefined");
    k.push(u16::from(b' '));
    k.extend(part(t.get("time"), "99:99"));
    k
}

fn kind_is(e: &Jv, kind: &str) -> bool {
    e.get("kind").is_some_and(|k| k.is_str(kind))
}

fn today_of(t: &Option<String>) -> Result<Vec<u16>, CoreError> {
    match value(t)? {
        Some(Jv::Str(s)) => Ok(s),
        _ => Err(CoreError::Format("cards: today is no text".into())),
    }
}

impl Cards {
    pub fn read(&self, cx: &Context) -> Result<String, CoreError> {
        Ok(Jv::Arr(load(cx)?).text())
    }

    pub fn query(&self, cx: &Context, q: CardsQuery) -> Result<Value, CoreError> {
        Ok(match q {
            CardsQuery::List {} => json!({ "text": self.read(cx)? }),
            CardsQuery::Get { id } => {
                let id = value(&id)?;
                text_of(load(cx)?.iter().find(|e| same_id(e, id.as_ref())))
            }
            CardsQuery::UsableCard { input } => json!(clean_card(value(&input)?.as_ref())?.is_some()),
            CardsQuery::UsableTicket { input } => json!(clean_ticket(value(&input)?.as_ref())?.is_some()),
            CardsQuery::IsItem { value: v } => json!(is_item(value(&v)?.as_ref())),
            CardsQuery::IsFormat { value: v } => json!(is_code_format(value(&v)?.as_ref())),
            CardsQuery::Showable { code } => match value(&code)? {
                None => return Err(type_error("Cannot read properties of undefined (reading 'value')")),
                Some(c) => json!(is_showable(&c)?),
            },
            CardsQuery::Normalize { value: v, format } => text_of(normalize(value(&v)?.as_ref(), value(&format)?.as_ref())?.as_ref()),
            CardsQuery::IsDate { value: v } => json!(is_iso_date(value(&v)?.as_ref())),
            CardsQuery::IsTime { value: v } => json!(is_clock_time(value(&v)?.as_ref())),
            CardsQuery::Sections { items, today } => {
                let items = rows::list(&items, "cards")?;
                let today = today_of(&today)?;
                let tickets: Vec<usize> = (0..items.len()).filter(|&i| kind_is(&items[i], "ticket")).collect();
                let mut coming: Vec<usize> = tickets.iter().copied().filter(|&i| !is_past(&items[i], &today)).collect();
                let mut past: Vec<usize> = tickets.iter().copied().filter(|&i| is_past(&items[i], &today)).collect();
                coming.sort_by(|&a, &b| collate(&ticket_key(&items[a]), &ticket_key(&items[b])));
                past.sort_by(|&a, &b| collate(&ticket_key(&items[b]), &ticket_key(&items[a])));
                let cards: Vec<usize> = (0..items.len()).filter(|&i| kind_is(&items[i], "card")).collect();
                json!({ "tickets": coming, "cards": cards, "past": past })
            }
            CardsQuery::Count { items, today } => {
                let items = rows::list(&items, "cards")?;
                let today = today_of(&today)?;
                let cards = items.iter().filter(|e| kind_is(e, "card")).count();
                let tickets = items.iter().filter(|e| kind_is(e, "ticket") && !is_past(e, &today)).count();
                json!({ "cards": cards, "tickets": tickets })
            }
            CardsQuery::IsPast { ticket, today } => match value(&ticket)? {
                None | Some(Jv::Null) => return Err(type_error("Cannot read properties of undefined (reading 'date')")),
                Some(t) => json!(is_past(&t, &today_of(&today)?)),
            },
        })
    }

    /// Runs one writer; `true` in the second place when the store was written.
    pub fn act(&mut self, cx: &Context, a: CardsAction) -> Result<(Value, bool), CoreError> {
        match a {
            CardsAction::AddCard { input, id } => add(cx, clean_card(value(&input)?.as_ref())?, "card", id),
            CardsAction::AddTicket { input, id } => add(cx, clean_ticket(value(&input)?.as_ref())?, "ticket", id),
            CardsAction::UpdateCard { id, input } => update(cx, clean_card(value(&input)?.as_ref())?, "card", id),
            CardsAction::UpdateTicket { id, input } => update(cx, clean_ticket(value(&input)?.as_ref())?, "ticket", id),
            CardsAction::Remove { id } => {
                let id = value(&id)?;
                let before = load(cx)?;
                let n = before.len();
                let all: Vec<Jv> = before.into_iter().filter(|e| !same_id(e, id.as_ref())).collect();
                if all.len() == n {
                    return Ok(rows::removed(false, false));
                }
                let ok = save(cx, &all);
                Ok(rows::removed(ok, true))
            }
        }
    }
}

fn add(cx: &Context, fields: Option<JsObject<Jv>>, kind: &str, id: Option<String>) -> Result<(Value, bool), CoreError> {
    let Some(fields) = fields else { return Ok(rows::saved(None, false)) };
    let id = value(&id)?.ok_or_else(|| CoreError::Format("cards add: no id".into()))?;
    let mut all = load(cx)?;
    let now = Jv::s(&iso(cx.clock.now()));
    let tone = Jv::s(PALETTE_TONES[all.len() % PALETTE_TONES.len()]);
    let item = record(fields, kind, id, tone, now.clone(), now);
    all.push(item.clone());
    let ok = save(cx, &all);
    Ok(rows::saved(ok.then_some(&item), true))
}

fn update(cx: &Context, fields: Option<JsObject<Jv>>, kind: &str, id: Option<String>) -> Result<(Value, bool), CoreError> {
    let Some(fields) = fields else { return Ok(rows::saved(None, false)) };
    let id = value(&id)?;
    let mut all = load(cx)?;
    let Some(idx) = all.iter().position(|e| same_id(e, id.as_ref())) else { return Ok(rows::saved(None, false)) };
    let old = &all[idx];
    if !kind_is(old, kind) {
        return Ok(rows::saved(None, false));
    }
    let keep = |k: &str| old.get(k).cloned().unwrap_or(Jv::Null);
    let next = record(fields, kind, keep("id"), keep("tone"), keep("createdAt"), Jv::s(&iso(cx.clock.now())));
    all[idx] = next.clone();
    let ok = save(cx, &all);
    Ok(rows::saved(ok.then_some(&next), true))
}
