//! The Nest card, the Nest addresses and the byte areas (4459g; card 10,
//! cover 4220 stage 1 part 4, 4353b, 4237t, 577a), moved into the core from
//! `nest-card.ts`, `nest-endpoints-sync.ts` and `nest-types.ts`:
//!
//! * a file's byte area by its type (`area`: `image/*` photos, `video/*`
//!   videos, else documents) and which areas hold bytes (`byteArea`);
//! * the signed strings of a card and its line part (`cardSigned`,
//!   `lineSigned`);
//! * a contact's card before its signature is checked (`cardForm`: version
//!   1, a time, a signature, a Nest id or the removal's empty one, a P-256 key
//!   unless removed; the line part's form with it) and what it changes
//!   (`absorbPlan`: newest `at` wins, the same card may bring a newer line,
//!   a removal clears only an older card);
//! * my own card read back (`ownRead`), the fields it is signed over
//!   (`ownFields`), the card itself (`ownBuild`), and its line part
//!   (`linePlan`: only for the Nest the card names, with a key of the line's
//!   form, nothing new when it already carries it; `lineBuild`);
//! * another device's address list, cleaned (`clean`: http(s) only — the
//!   protocol as the platform's `new URL` reads it is handed in — each once,
//!   at most 300 characters, a device id up to 100, at most 20; a guest
//!   place's marker `guest` + `placeId` + `ownerName` kept together, 5738).
//! * a Nest's pairing code pasted into „Gerät verbinden“ (`pasteCode`,
//!   5927m) and the name a Nest's device row shows (`shownName`, 5927n).
//!
//! What stays on the web: WebCrypto (the signatures and their checks, the
//! device id of a key), the account key, the stores, the sync pot.

use serde_json::Value;

use super::nest_carry::same_device;
use super::Obj;
use crate::jsv::jv::{lossy, u16s, Jv};
use crate::viewmodel::CoreError;

/// At most this many Nests in a list from another device.
pub const MAX_ENDPOINTS: usize = 20;
const MAX_URL: usize = 300;
const MAX_DEVICE_ID: usize = 100;
/// 5738: the owner's name on a guest place's entry (as the invitation's, 200 characters).
const MAX_OWNER_NAME: usize = 200;

/// 5738: a place id on a Nest — 1 to 64 of `A-Z a-z 0-9 _ -` (as the invitation's).
fn place_token(p: &[u16]) -> bool {
    (1..=64).contains(&p.len()) && p.iter().all(|&c| c < 128 && ((c as u8).is_ascii_alphanumeric() || c == b'_' as u16 || c == b'-' as u16))
}

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn arg(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud nestCard: `{k}` is no JSON"))),
    }
}

fn get<'a>(v: Option<&'a Jv>, k: &str) -> Option<&'a Jv> {
    v.and_then(|v| v.get(k))
}

fn str_of(v: Option<&Jv>) -> Option<&[u16]> {
    v.and_then(Jv::as_str)
}

fn is(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|v| v.is_str(s))
}

fn answer(v: Jv) -> Value {
    Value::String(v.text())
}

/// 32 bytes in b64url without padding (`NEST_LINE_KEY_RE`).
fn line_key_ok(k: &[u16]) -> bool {
    k.len() == 43 && k.iter().all(|&c| matches!(c, 0x41..=0x5A | 0x61..=0x7A | 0x30..=0x39 | 0x5F | 0x2D))
}

fn card_signed(nest: &str, x: &str, y: &str, at: &str) -> String {
    format!("aregoland/nest-card/v1|{nest}|{x}|{y}|{at}")
}

fn line_signed(nest: &str, key: &str, at: &str) -> String {
    format!("aregoland/nest-line/v1|{nest}|{key}|{at}")
}

/// `areaForMime`: `image/*` photos, `video/*` videos, else documents.
pub fn area_for_mime(mime: &str) -> &'static str {
    let m = mime.to_lowercase();
    if m.starts_with("image/") {
        "photos"
    } else if m.starts_with("video/") {
        "videos"
    } else {
        "documents"
    }
}

/// A line part's form: `{key, at, sig, signed}` or `None`.
fn line_form(part: Option<&Jv>, nest: &str) -> Option<Jv> {
    let p = part.filter(|p| p.is_obj())?;
    let key = str_of(p.get("key")).filter(|k| line_key_ok(k))?;
    let at = str_of(p.get("at")).filter(|a| !a.is_empty())?;
    let sig = str_of(p.get("sig"))?;
    let mut o = Jv::obj();
    o.set("key", Jv::Str(key.to_vec()));
    o.set("at", Jv::Str(at.to_vec()));
    o.set("sig", Jv::Str(sig.to_vec()));
    o.set("signed", Jv::s(&line_signed(nest, &lossy(key), &lossy(at))));
    Some(Jv::Obj(o))
}

/// `absorbContactNestCard`'s form checks: `None` = nothing is taken.
fn card_form(contact: &str, key: bool, card: Option<&Jv>) -> Option<Jv> {
    if contact.is_empty() || !key {
        return None;
    }
    let c = card.filter(|c| c.is_obj())?;
    if !matches!(c.get("v"), Some(Jv::Num(n)) if *n == 1.0) {
        return None;
    }
    let at = str_of(c.get("at")).filter(|a| !a.is_empty())?;
    let sig = str_of(c.get("sig"))?;
    let nest = str_of(c.get("nestId"))?;
    let gone = nest.is_empty();
    let (x, y): (Vec<u16>, Vec<u16>) = if gone {
        (Vec::new(), Vec::new())
    } else {
        let jwk = c.get("jwk");
        let x = str_of(get(jwk, "x")).filter(|s| !s.is_empty())?;
        let y = str_of(get(jwk, "y")).filter(|s| !s.is_empty())?;
        if !is(get(jwk, "kty"), "EC") || !is(get(jwk, "crv"), "P-256") {
            return None;
        }
        (x.to_vec(), y.to_vec())
    };
    let (nest_s, x_s, y_s, at_s) = (lossy(nest), lossy(&x), lossy(&y), lossy(at));
    let mut o = Jv::obj();
    o.set("gone", Jv::Bool(gone));
    o.set("nestId", Jv::Str(nest.to_vec()));
    o.set("x", Jv::Str(x));
    o.set("y", Jv::Str(y));
    o.set("at", Jv::Str(at.to_vec()));
    o.set("sig", Jv::Str(sig.to_vec()));
    o.set("signed", Jv::s(&card_signed(&nest_s, &x_s, &y_s, &at_s)));
    o.set("line", if gone { Jv::Null } else { line_form(c.get("line"), &nest_s).unwrap_or(Jv::Null) });
    Some(Jv::Obj(o))
}

fn jwk_of(x: &Jv, y: &Jv) -> Jv {
    let mut j = Jv::obj();
    j.set("kty", Jv::s("EC"));
    j.set("crv", Jv::s("P-256"));
    j.set("x", x.clone());
    j.set("y", y.clone());
    Jv::Obj(j)
}

/// What a checked card changes: `None` nothing, `Some(None)` the contact's
/// Nest removed, `Some(Some(next))` the contact's Nest as kept now.
fn absorb_plan(had: Option<&Jv>, form: &Jv, line: Option<&Jv>) -> Option<Option<Jv>> {
    let had = had.filter(|h| h.truthy());
    let at = str_of(form.get("at")).unwrap_or_default();
    let had_at = str_of(get(had, "at"));
    if matches!(form.get("gone"), Some(Jv::Bool(true))) {
        // An older card than the removal goes; none, or a newer one, stays
        // (a stored `at` that is no text never compares `>=`, so it goes).
        return match (had, had_at) {
            (Some(_), Some(h)) if h >= at => None,
            (Some(_), _) => Some(None),
            (None, _) => None,
        };
    }
    let nest = form.get("nestId").cloned().unwrap_or(Jv::Null);
    let same_card = had.is_some() && had_at == Some(at) && get(had, "nestId").is_some_and(|n| n.strict_eq(&nest));
    // `had.at >= c.at`: a stored `at` that is no text never compares `>=`.
    if let (Some(_), Some(h)) = (had, had_at) {
        if h >= at && !same_card {
            return None;
        }
    }
    let mut next = if same_card {
        match had {
            Some(Jv::Obj(o)) => o.clone(),
            _ => Jv::obj(),
        }
    } else {
        let mut o = Jv::obj();
        o.set("nestId", nest);
        o.set("jwk", jwk_of(form.get("x").unwrap_or(&Jv::Null), form.get("y").unwrap_or(&Jv::Null)));
        o.set("at", Jv::Str(at.to_vec()));
        o
    };
    let mut changed = !same_card;
    if let Some(l) = line.filter(|l| l.is_obj()) {
        let la = str_of(l.get("at")).unwrap_or_default();
        let newer = match str_of(get(next.get("line"), "at")) {
            None => next.get("line").is_none_or(|v| !v.truthy()),
            Some(old) => old < la,
        };
        if newer {
            let mut kept = Jv::obj();
            kept.set("key", l.get("key").cloned().unwrap_or(Jv::Null));
            kept.set("at", Jv::Str(la.to_vec()));
            next.set("line", Jv::Obj(kept));
            changed = true;
        }
    }
    if changed {
        Some(Some(Jv::Obj(next)))
    } else {
        None
    }
}

/// `getOwnNestCard`'s read: version 1 with a signature, else none.
fn own_read(stored: Option<&str>) -> Option<Jv> {
    let c = Jv::parse(stored.unwrap_or("null"))?;
    (matches!(c.get("v"), Some(Jv::Num(n)) if *n == 1.0) && str_of(c.get("sig")).is_some()).then_some(c)
}

/// `String(v ?? "")` for a key coordinate.
fn coord(v: Option<&Jv>) -> Vec<u16> {
    match v {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Str(s)) => s.clone(),
        Some(Jv::Obj(_)) => u16s("[object Object]"),
        Some(Jv::Arr(_)) => u16s(""),
        Some(other) => u16s(&other.text()),
    }
}

/// The list from another device, cleaned; `None` when it is no list.
fn clean(value: Option<&Jv>, protos: Option<&Jv>) -> Option<Jv> {
    let list = match value {
        Some(Jv::Null) => return Some(Jv::Arr(Vec::new())),
        Some(Jv::Arr(a)) => a,
        _ => return None,
    };
    let protos = match protos {
        Some(Jv::Arr(p)) => p.as_slice(),
        _ => &[],
    };
    let mut out = Vec::new();
    let mut seen: Vec<&[u16]> = Vec::new();
    for (i, e) in list.iter().enumerate() {
        if !e.truthy() || !matches!(e, Jv::Obj(_) | Jv::Arr(_)) {
            continue;
        }
        let Some(url) = str_of(e.get("url")).filter(|u| u.len() <= MAX_URL) else { continue };
        let proto = protos.get(i);
        if !(is(proto, "http:") || is(proto, "https:")) {
            continue;
        }
        if seen.contains(&url) {
            continue;
        }
        seen.push(url);
        let mut o = Jv::obj();
        o.set("url", Jv::Str(url.to_vec()));
        if let Some(d) = str_of(e.get("deviceId")).filter(|d| d.len() <= MAX_DEVICE_ID) {
            o.set("deviceId", Jv::Str(d.to_vec()));
        }
        // 5738: a place on someone else's Nest keeps its marker — `guest`, the
        // place's id there and the owner's name — so every own device tells it
        // from an own Nest (5740f). Only all three together, else none.
        if let (Some(Jv::Bool(true)), Some(p), Some(n)) = (
            e.get("guest"),
            str_of(e.get("placeId")).filter(|p| place_token(p)),
            str_of(e.get("ownerName")).filter(|n| n.len() <= MAX_OWNER_NAME),
        ) {
            o.set("guest", Jv::Bool(true));
            o.set("placeId", Jv::Str(p.to_vec()));
            o.set("ownerName", Jv::Str(n.to_vec()));
        }
        // 6264p: an own Nest's address on the internet, set on its page
        // („Adresse im Internet“) — beside its home address, never on a
        // guest place; http(s) only, as long as an address may be.
        if o.get("guest").is_none() {
            if let Some(n) = str_of(e.get("netUrl")).filter(|n| n.len() <= MAX_URL && web_address(n)) {
                o.set("netUrl", Jv::Str(n.to_vec()));
            }
        }
        out.push(Jv::Obj(o));
        if out.len() >= MAX_ENDPOINTS {
            break;
        }
    }
    Some(Jv::Arr(out))
}

/// 6264p: starts with `https://` or `http://` and has something after it.
fn web_address(u: &[u16]) -> bool {
    let text = String::from_utf16_lossy(u);
    ["https://", "http://"].iter().any(|p| text.len() > p.len() && text.starts_with(p))
}

/// JS `\s` / `trim()`: Unicode white space and line ends, U+FEFF too, NEL not.
fn js_space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

/// 5927m: a Nest's pairing code pasted into „Gerät verbinden“ — spaces and
/// dashes (`-`, `–`, `—`) dropped, upper case, exactly 12 of `A-Z 2-9`; else
/// `None`. The terminal prints it as `K 7 P 2 Q X – 9 D M R 4 T`.
pub fn paste_code(raw: &str) -> Option<String> {
    let code: String = raw.to_uppercase().chars().filter(|&c| !js_space(c) && !matches!(c, '-' | '\u{2013}' | '\u{2014}')).collect();
    (code.chars().count() == 12 && code.chars().all(|c| c.is_ascii_uppercase() || ('2'..='9').contains(&c))).then_some(code)
}

/// 5927n: the name a Nest's row shows — its default „Nest (aregohome)“ as
/// „aregohome“, a name the person gave as it is (trimmed), else the host;
/// `None` when nothing is usable (the row then says „Nest“).
pub fn shown_name(name: Option<&str>, host: Option<&str>) -> Option<String> {
    let name = name.unwrap_or("").trim_matches(js_space);
    if !name.is_empty() {
        let inner = name.strip_prefix("Nest (").and_then(|r| r.strip_suffix(')'))
            .filter(|i| !i.is_empty() && !i.contains(['\n', '\r', '\u{2028}', '\u{2029}']));
        let out = match inner {
            Some(i) => i.trim_matches(js_space),
            None => name,
        };
        return (!out.is_empty()).then(|| out.to_string());
    }
    let host = host.unwrap_or("").trim_matches(js_space);
    (!host.is_empty()).then(|| host.to_string())
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let s = |m: &mut Obj, k: &str| -> Result<String, CoreError> { m.string(k).map_err(bad) };
    let flag = |m: &mut Obj, k: &str| matches!(m.value(k), Some(Jv::Bool(true)));
    Ok(match q {
        "area" => Value::String(area_for_mime(&s(m, "mime")?).into()),
        "byteArea" => Value::Bool(matches!(s(m, "area")?.as_str(), "photos" | "videos" | "documents")),
        "cardSigned" => Value::String(card_signed(&s(m, "nestId")?, &s(m, "x")?, &s(m, "y")?, &s(m, "at")?)),
        "lineSigned" => Value::String(line_signed(&s(m, "nestId")?, &s(m, "key")?, &s(m, "at")?)),
        "lineKey" => Value::Bool(line_key_ok(&u16s(&s(m, "key")?))),
        "cardForm" => {
            let (contact, key, card) = (s(m, "contact")?, flag(m, "key"), arg(m, "card")?);
            match card_form(&contact, key, card.as_ref()) {
                Some(f) => answer(f),
                None => Value::Null,
            }
        }
        "absorbPlan" => {
            let (had, form, line) = (arg(m, "had")?, arg(m, "form")?, arg(m, "line")?);
            let form = form.ok_or_else(|| bad("cloud nestCard: `form` missing".into()))?;
            match absorb_plan(had.as_ref(), &form, line.as_ref()) {
                None => Value::Bool(false),
                Some(next) => {
                    let mut o = Jv::obj();
                    o.set("next", next.unwrap_or(Jv::Null));
                    answer(Jv::Obj(o))
                }
            }
        }
        "ownRead" => {
            let stored = m.opt_string("stored").map_err(bad)?;
            match own_read(stored.as_deref()) {
                Some(c) => answer(c),
                None => Value::Null,
            }
        }
        "ownFields" => {
            // `null` = refused (a Nest without both coordinates).
            let (nest, at) = (arg(m, "nest")?, s(m, "at")?);
            let n = nest.as_ref().filter(|n| n.truthy());
            let (id, x, y) = match n {
                Some(n) => (coord(n.get("nestId")), coord(get(n.get("jwk"), "x")), coord(get(n.get("jwk"), "y"))),
                None => (Vec::new(), Vec::new(), Vec::new()),
            };
            if n.is_some() && (x.is_empty() || y.is_empty()) {
                Value::Null
            } else {
                let mut o = Jv::obj();
                o.set("signed", Jv::s(&card_signed(&lossy(&id), &lossy(&x), &lossy(&y), &at)));
                answer(Jv::Obj(o))
            }
        }
        "ownBuild" => {
            let nest = arg(m, "nest")?;
            let (at, sig) = (s(m, "at")?, s(m, "sig")?);
            let mut o = Jv::obj();
            o.set("v", Jv::Num(1.0));
            match nest.as_ref().filter(|n| n.truthy()) {
                Some(n) => {
                    o.set("nestId", Jv::Str(coord(n.get("nestId"))));
                    o.set("jwk", jwk_of(&Jv::Str(coord(get(n.get("jwk"), "x"))), &Jv::Str(coord(get(n.get("jwk"), "y")))));
                }
                None => o.set("nestId", Jv::s("")),
            }
            o.set("at", Jv::s(&at));
            o.set("sig", Jv::s(&sig));
            answer(Jv::Obj(o))
        }
        "linePlan" => {
            // `none`, `same` (the card already carries this key) or `sign`
            // with the string to sign.
            let card = arg(m, "card")?;
            let (nest, key, at) = (s(m, "nestId")?, s(m, "key")?, s(m, "at")?);
            let named = str_of(get(card.as_ref(), "nestId")).filter(|n| !n.is_empty()).map(lossy);
            let mut o = Jv::obj();
            match named {
                Some(own) if same_device(Some(&own), Some(&nest)) && line_key_ok(&u16s(&key)) => {
                    if is(get(get(card.as_ref(), "line"), "key"), &key) {
                        o.set("do", Jv::s("same"));
                    } else {
                        o.set("do", Jv::s("sign"));
                        o.set("signed", Jv::s(&line_signed(&own, &key, &at)));
                    }
                }
                _ => o.set("do", Jv::s("none")),
            }
            answer(Jv::Obj(o))
        }
        "lineBuild" => {
            let card = arg(m, "card")?;
            let (key, at, sig) = (s(m, "key")?, s(m, "at")?, s(m, "sig")?);
            let mut next = match card {
                Some(Jv::Obj(o)) => o,
                _ => return Err(bad("cloud nestCard: `card` is no card".into())),
            };
            let mut l = Jv::obj();
            l.set("key", Jv::s(&key));
            l.set("at", Jv::s(&at));
            l.set("sig", Jv::s(&sig));
            next.set("line", Jv::Obj(l));
            answer(Jv::Obj(next))
        }
        "clean" => {
            let (value, protos) = (arg(m, "value")?, arg(m, "protos")?);
            match clean(value.as_ref(), protos.as_ref()) {
                Some(v) => answer(v),
                None => Value::Null,
            }
        }
        "pasteCode" => match paste_code(&s(m, "raw")?) {
            Some(c) => Value::String(c),
            None => Value::Null,
        },
        "shownName" => {
            let (name, host) = (m.opt_string("name").map_err(bad)?, m.opt_string("host").map_err(bad)?);
            match shown_name(name.as_deref(), host.as_deref()) {
                Some(n) => Value::String(n),
                None => Value::Null,
            }
        }
        "limits" => serde_json::json!({ "endpoints": MAX_ENDPOINTS, "url": MAX_URL, "deviceId": MAX_DEVICE_ID }),
        other => return Err(bad(format!("cloud nestCard: unknown question `{other}`"))),
    })
}

// ── absorbing a contact's card (6147de) ─────────────────────────────────────

/// `verifyWith(jwk, sig, data)`: ECDSA P-256 / SHA-256 over the text, the
/// signature raw `r‖s` in base64, the key from the JWK's point alone.
fn verify_with(jwk: &Jv, sig: &Jv, data: &Jv) -> bool {
    let (Some(x), Some(y)) = (str_of(jwk.get("x")), str_of(jwk.get("y"))) else { return false };
    let (Some(sig), Some(data)) = (str_of(Some(sig)), str_of(Some(data))) else { return false };
    let Ok(key) = crate::crypto::P256Public::from_jwk(&lossy(x), &lossy(y)) else { return false };
    crate::js::atob(&lossy(sig)).is_some_and(|raw| key.verify(lossy(data).as_bytes(), &raw))
}

/// TS `absorbContactNestCard(contact, card, accountKeyJwk)` whole (6147de):
/// the card's form, its signature and the Nest id's self-certification, the
/// line part only when its own signature holds, then the plan written into
/// `aregoland_contact_nests`. `true` when the stored state changed.
pub(super) fn absorb(cx: &crate::viewmodel::Context, contact: &str, card: Option<&Jv>, key: Option<&Jv>) -> bool {
    let key = key.filter(|k| k.truthy());
    let Some(form) = card_form(contact, key.is_some(), card) else { return false };
    let Some(key) = key else { return false };
    if !verify_with(key, form.get("sig").unwrap_or(&Jv::Null), form.get("signed").unwrap_or(&Jv::Null)) {
        return false;
    }
    if !matches!(form.get("gone"), Some(Jv::Bool(true))) {
        let derived = match (str_of(form.get("x")), str_of(form.get("y"))) {
            (Some(x), Some(y)) => crate::crypto::P256Public::from_jwk(&lossy(x), &lossy(y)).map(|k| crate::formats::account::device_id(&k)).unwrap_or_default(),
            _ => String::new(),
        };
        let nest = str_of(form.get("nestId")).map(lossy).unwrap_or_default();
        if !same_device(Some(&derived), Some(&nest)) {
            return false;
        }
    }
    let line = form.get("line").filter(|l| l.is_obj()).and_then(|l| {
        verify_with(key, l.get("sig").unwrap_or(&Jv::Null), l.get("signed").unwrap_or(&Jv::Null)).then(|| {
            let mut o = Jv::obj();
            o.set("key", l.get("key").cloned().unwrap_or(Jv::Null));
            o.set("at", l.get("at").cloned().unwrap_or(Jv::Null));
            Jv::Obj(o)
        })
    });
    let raw = cx.store.get(&crate::doors::keys::AREGOLAND_CONTACT_NESTS).ok().flatten().and_then(|b| String::from_utf8(b).ok());
    let mut all = match raw.as_deref().and_then(Jv::parse) {
        Some(Jv::Obj(o)) => o,
        _ => Jv::obj(),
    };
    let Some(next) = absorb_plan(all.get(contact), &form, line.as_ref()) else { return false };
    match next {
        None => {
            all.remove(contact);
        }
        Some(n) => all.set(contact, n),
    }
    let _ = cx.store.put(&crate::doors::keys::AREGOLAND_CONTACT_NESTS, Jv::Obj(all).text().as_bytes());
    true
}
