//! A report about a house's public page (card 0.1.104 „Public pages and
//! houses", 3400; cover 4457 piece 6), moved into the core from
//! `src/app/lib/page-report.ts`:
//!
//! * the seven reasons and the limits;
//! * cleaning a text, an e-mail and the reasons — the same on every side (the
//!   node and our server clean the same way);
//! * the node's canonical form of its page (`canonicalValue` of
//!   daemon/wishes-crypto.js, `pageProofCanonical` of daemon/public-page.js) and
//!   whether its ECDSA P-256 signature holds — `null` for a page without one
//!   (unsigned is not forged, 3400bz);
//! * the words of the reported part, „So sah es aus";
//! * the canonical form of a report and its fingerprint (SHA-256) — the only
//!   thing that ever reaches us for a proof;
//! * the body to the node (never the reporter's identity) and the page part
//!   of a report to us;
//! * the handover into the app: what is packed, what is read back;
//! * the readable lines for the PDF and `meldung.txt`, as parts: which line
//!   stands where. The words are the web's (6785, `src/report-file/words.json`),
//!   in the language of whoever saves the file.
//!
//! What stays on the web: gzip and base64url of the handover fragment, the
//! clock (handed in), the network. It answers through [`query`]: on the web
//! from its own small module, so the public page loads no card (card 0.134.5).

use crate::crypto::{hex, sha256, P256Public};
use crate::js::{atob, js_number, JsObject};
use crate::jsv::jv::{lossy, type_error, u16s, write_str, Jv, U16};
use crate::transport::sync::json::iso;
use crate::viewmodel::CoreError;

/// The seven reasons — the node's `REPORT_REASONS` in the same order.
pub const REASONS: [&str; 7] = ["insult", "spam", "inappropriate", "threat", "mobbing", "copyright", "other"];

pub const NOTE_MAX: usize = 4000;
pub const NAME_MAX: usize = 200;
pub const CONTACT_MAX: usize = 200;
pub const PROOF_VERSION: f64 = 1.0;
pub const HANDOVER_PREFIX: &str = "melden=";

fn bad(what: &str) -> CoreError {
    CoreError::Format(format!("page report: {what}"))
}

fn range_error(what: &str) -> CoreError {
    CoreError::Format(format!("RangeError: {what}"))
}

// ── JavaScript reads ────────────────────────────────────────────────────────

/// What `Object.prototype` answers for a name no object holds itself: its
/// methods (`canonicalValue` writes a function as `null`) and `__proto__`
/// (the prototype itself, an object without own members).
fn proto_member(k: &str) -> Option<Jv> {
    match k {
        "__proto__" => Some(Jv::Obj(JsObject::new())),
        "constructor" | "__defineGetter__" | "__defineSetter__" | "hasOwnProperty" | "__lookupGetter__" | "__lookupSetter__" | "isPrototypeOf"
        | "propertyIsEnumerable" | "toString" | "valueOf" | "toLocaleString" => Some(Jv::Null),
        _ => None,
    }
}

/// `v?.[k]`: an object's member (else what its prototype answers), an array's
/// or a string's index and `length`; nothing of `null`/`undefined`.
fn member(v: Option<&Jv>, k: &str) -> Option<Jv> {
    let idx = || k.parse::<usize>().ok().filter(|i| i.to_string() == k);
    match v? {
        Jv::Null => None,
        Jv::Obj(o) => o.get(k).cloned().or_else(|| proto_member(k)),
        Jv::Arr(a) => match k {
            "length" => Some(Jv::Num(a.len() as f64)),
            _ => idx().and_then(|i| a.get(i).cloned()),
        },
        Jv::Str(s) => match k {
            "length" => Some(Jv::Num(s.len() as f64)),
            _ => idx().and_then(|i| s.get(i).map(|u| Jv::Str(vec![*u]))),
        },
        _ => proto_member(k),
    }
}

/// `v.k` where `v` must be there: reading a member of `null` or `undefined` throws.
fn need(v: Option<&Jv>, k: &str) -> Result<Option<Jv>, CoreError> {
    match v {
        None => Err(type_error(&format!("Cannot read properties of undefined (reading '{k}')"))),
        Some(Jv::Null) => Err(type_error(&format!("Cannot read properties of null (reading '{k}')"))),
        some => Ok(member(some, k)),
    }
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

/// `typeof v === "string" ? v : ""`.
fn str_of(v: Option<&Jv>) -> U16 {
    match v {
        Some(Jv::Str(s)) => s.clone(),
        _ => Vec::new(),
    }
}

/// A template literal's `${v}` (`undefined` for `None`).
fn tpl(v: Option<&Jv>) -> U16 {
    match v {
        None => u16s("undefined"),
        Some(Jv::Null) => u16s("null"),
        Some(Jv::Bool(b)) => u16s(if *b { "true" } else { "false" }),
        Some(Jv::Num(n)) => u16s(&crate::js::js_num(*n)),
        Some(Jv::Str(s)) => s.clone(),
        Some(Jv::Arr(a)) => {
            let mut out = Vec::new();
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                if !matches!(x, Jv::Null) {
                    out.extend(tpl(Some(x)));
                }
            }
            out
        }
        Some(Jv::Obj(_)) => u16s("[object Object]"),
    }
}

/// `Number(v)`.
fn to_number(v: Option<&Jv>) -> f64 {
    match v {
        None => f64::NAN,
        Some(v) => js_number(&v.to_value()),
    }
}

/// A number as `JSON.stringify` writes it: not finite is `null`.
fn num(n: f64) -> Jv {
    if n.is_finite() { Jv::Num(if n == 0.0 { 0.0 } else { n }) } else { Jv::Null }
}

/// `Math.floor(ms / 1000) * 1000`.
fn to_second(v: Option<&Jv>) -> Jv {
    num((to_number(v) / 1000.0).floor() * 1000.0)
}

fn join(parts: Vec<U16>, sep: &str) -> U16 {
    let sep = u16s(sep);
    let mut out = Vec::new();
    for (i, p) in parts.into_iter().enumerate() {
        if i > 0 {
            out.extend_from_slice(&sep);
        }
        out.extend(p);
    }
    out
}

fn is_ws(u: u16) -> bool {
    matches!(u, 0x09..=0x0D | 0x20 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF)
}

fn trim(s: &[u16]) -> &[u16] {
    let start = s.iter().position(|u| !is_ws(*u)).unwrap_or(s.len());
    let end = s.iter().rposition(|u| !is_ws(*u)).map_or(start, |i| i + 1);
    &s[start..end]
}

// ── Cleaning, the same way on every side ────────────────────────────────────

/// `cleanText`: a text with its line ends as `\n`, without control
/// characters (tab and line feed stay), trimmed, cut to `max` units.
pub fn clean_text(v: Option<&Jv>, max: usize) -> U16 {
    let Some(Jv::Str(s)) = v else { return Vec::new() };
    let mut out = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        let u = s[i];
        if u == 0x0D {
            out.push(0x0A);
            if s.get(i + 1) == Some(&0x0A) {
                i += 1;
            }
        } else if !matches!(u, 0x00..=0x08 | 0x0B..=0x1F | 0x7F) {
            out.push(u);
        }
        i += 1;
    }
    let t = trim(&out);
    t[..t.len().min(max)].to_vec()
}

/// `^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$`.
fn email_form(c: &[u16]) -> bool {
    if c.iter().any(|u| is_ws(*u)) {
        return false;
    }
    let ats: Vec<usize> = c.iter().enumerate().filter(|(_, u)| **u == b'@' as u16).map(|(i, _)| i).collect();
    let [at] = ats[..] else { return false };
    if !(1..=64).contains(&at) {
        return false;
    }
    let rest = &c[at + 1..];
    rest.iter().enumerate().any(|(p, u)| *u == b'.' as u16 && (1..=190).contains(&p) && rest.len() - p - 1 >= 2)
}

/// `cleanContact`: an e-mail as the node and our server take it, or "".
pub fn clean_contact(v: Option<&Jv>) -> U16 {
    let c = clean_text(v, CONTACT_MAX);
    if email_form(&c) { c } else { Vec::new() }
}

/// `list.includes(x)` — an array's element, a text's piece; anything else throws.
fn includes(list: Option<&Jv>, x: &str) -> Result<bool, CoreError> {
    match list {
        Some(Jv::Arr(a)) => Ok(a.iter().any(|e| e.is_str(x))),
        Some(Jv::Str(s)) => {
            let x = u16s(x);
            Ok(x.is_empty() || s.windows(x.len()).any(|w| w == x.as_slice()))
        }
        None | Some(Jv::Null) => Err(type_error("Cannot read properties of undefined (reading 'includes')")),
        _ => Err(type_error("list.includes is not a function")),
    }
}

/// `cleanReasons`: the known reasons named, in the node's order, each once.
pub fn clean_reasons(list: Option<&Jv>) -> Result<Vec<&'static str>, CoreError> {
    let mut out = Vec::new();
    for r in REASONS {
        if includes(list, r)? {
            out.push(r);
        }
    }
    Ok(out)
}

fn reasons_jv(list: Option<&Jv>) -> Result<Jv, CoreError> {
    Ok(Jv::Arr(clean_reasons(list)?.into_iter().map(Jv::s).collect()))
}

// ── The node's signature over its page ──────────────────────────────────────

/// `canonicalValue` of daemon/wishes-crypto.js — keys sorted by their
/// UTF-16 units, `writeProof` left out.
pub fn canonical(v: &Jv) -> String {
    let mut out = String::new();
    write_canonical(v, &mut out);
    out
}

fn write_canonical(v: &Jv, out: &mut String) {
    match v {
        Jv::Arr(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_canonical(x, out);
            }
            out.push(']');
        }
        Jv::Obj(o) => {
            let mut keys: Vec<(U16, &Jv)> = o.iter().filter(|(k, _)| *k != "writeProof").map(|(k, v)| (u16s(k), v)).collect();
            keys.sort_by(|a, b| a.0.cmp(&b.0));
            out.push('{');
            for (i, (k, x)) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_str(k, out);
                out.push(':');
                write_canonical(x, out);
            }
            out.push('}');
        }
        Jv::Num(n) if !n.is_finite() => out.push_str("null"),
        other => out.push_str(&other.text()),
    }
}

/// `pageProofCanonical` of daemon/public-page.js: the page without its
/// `node_proof`, behind the node's id.
pub fn proof_canonical(node_id: &[u16], data: &Jv) -> String {
    let mut rest = data.spread();
    rest.remove("node_proof");
    format!("aregoland/public-page/v1|{}|{}", lossy(node_id), canonical(&Jv::Obj(rest)))
}

/// Does the node's signature over this page hold? `None` when the page
/// carries no signature at all — unsigned, not forged (3400bz).
pub fn verify(data: &Jv) -> Option<bool> {
    let p = member(Some(data), "node_proof");
    if !truthy(p.as_ref()) {
        return None;
    }
    let p = p.as_ref();
    let (Some(Jv::Num(v)), Some(Jv::Str(node_id)), Some(Jv::Str(sig)), key) =
        (member(p, "v"), member(p, "node_id"), member(p, "signature"), member(p, "key_jwk"))
    else {
        return Some(false);
    };
    if v != 1.0 || !truthy(key.as_ref()) {
        return Some(false);
    }
    let key = key.as_ref();
    let (kty, crv, x, y) = (member(key, "kty"), member(key, "crv"), member(key, "x"), member(key, "y"));
    if !kty.as_ref().is_some_and(|k| k.is_str("EC")) || !crv.as_ref().is_some_and(|c| c.is_str("P-256")) || !truthy(x.as_ref()) || !truthy(y.as_ref()) {
        return Some(false);
    }
    let (Some(Jv::Str(x)), Some(Jv::Str(y))) = (x, y) else { return Some(false) };
    let Ok(key) = P256Public::from_jwk(&lossy(&x), &lossy(&y)) else { return Some(false) };
    let Some(sig) = atob(&lossy(&sig)) else { return Some(false) };
    Some(key.verify(proof_canonical(&node_id, data).as_bytes(), &sig))
}

// ── What was seen ───────────────────────────────────────────────────────────

/// `lines(...xs)`: the texts that are not blank, one per line.
fn lines(xs: &[Option<Jv>]) -> U16 {
    join(xs.iter().map(|x| str_of(x.as_ref())).filter(|x| !trim(x).is_empty()).collect(), "\n")
}

/// `items(b, ...fields)`: per item its fields joined by „ · ", one per line.
fn items(b: Option<&Jv>, fields: &[&str]) -> Result<U16, CoreError> {
    let Some(Jv::Arr(list)) = member(b, "items") else { return Ok(Vec::new()) };
    let mut out = Vec::new();
    for it in &list {
        if matches!(it, Jv::Null) {
            return Err(type_error("Cannot read properties of null"));
        }
        let line = join(fields.iter().map(|f| str_of(member(Some(it), f).as_ref())).filter(|x| !x.is_empty()).collect(), " · ");
        if !line.is_empty() {
            out.push(line);
        }
    }
    Ok(join(out, "\n"))
}

/// `(list ?? []).map(e => fields.filter(Boolean).join(" · ")).join("\n")`.
fn rows(list: Option<Jv>, fields: &[&str]) -> Result<U16, CoreError> {
    let list = match list {
        None | Some(Jv::Null) => return Ok(Vec::new()),
        Some(Jv::Arr(a)) => a,
        Some(_) => return Err(type_error("list.map is not a function")),
    };
    let mut out = Vec::new();
    for e in &list {
        if matches!(e, Jv::Null) {
            return Err(type_error("Cannot read properties of null"));
        }
        out.push(join(fields.iter().map(|f| str_of(member(Some(e), f).as_ref())).filter(|x| !x.is_empty()).collect(), " · "));
    }
    Ok(join(out, "\n"))
}

/// `pageQuote`: the words of the reported part as the page showed them.
pub fn quote(data: &Jv, target: &Jv) -> Result<U16, CoreError> {
    let d = Some(data);
    let blocks = match member(member(d, "site").as_ref(), "blocks") {
        None | Some(Jv::Null) => Jv::Obj(JsObject::new()),
        Some(b) => b,
    };
    let space = member(d, "space");
    if member(Some(target), "kind").is_some_and(|k| k.is_str("house")) {
        return Ok(lines(&[member(space.as_ref(), "name"), member(space.as_ref(), "description")]));
    }
    let id = member(Some(target), "id");
    let key = id.as_ref().filter(|i| i.truthy()).map(|i| lossy(&tpl(Some(i))));
    let b = key.as_deref().and_then(|k| member(Some(&blocks), k));
    let bm = |k: &str| member(b.as_ref(), k);
    let id_is = |s: &str| id.as_ref().is_some_and(|i| i.is_str(s));
    Ok(if id_is("willkommen") || id_is("beitreten") {
        lines(&[bm("heading"), bm("text")])
    } else if id_is("links") {
        items(b.as_ref(), &["title", "url"])?
    } else if id_is("angebot") {
        lines(&[bm("heading"), Some(Jv::Str(items(b.as_ref(), &["title", "text"])?))])
    } else if id_is("news") {
        items(b.as_ref(), &["date", "title", "text"])?
    } else if id_is("kontakt") {
        lines(&[bm("address"), bm("phone"), bm("email"), bm("hours")])
    } else if id_is("termine") {
        rows(member(d, "events"), &["event_date", "event_time", "title", "event_location", "description"])?
    } else if id_is("dateien") {
        rows(member(d, "downloads"), &["title", "file_name"])?
    } else if id_is("recht") {
        let imp = match member(d, "impressum") {
            None | Some(Jv::Null) => Jv::Obj(JsObject::new()),
            Some(i) => i,
        };
        let im = |k: &str| member(Some(&imp), k);
        let text_of = |k: &str| Some(Jv::Str(str_of(member(member(Some(&blocks), k).as_ref(), "text").as_ref())));
        lines(&[im("name"), im("address"), im("contact"), im("vertretung"), im("register"), im("ustid"), text_of("recht:datenschutz"), text_of("recht:agb"), text_of("recht:widerruf")])
    } else if truthy(b.as_ref()) {
        u16s(&canonical(b.as_ref().unwrap()))
    } else if key.as_deref().is_some_and(|k| k != "__proto__" && proto_member(k).is_some() && !matches!(&blocks, Jv::Obj(o) if o.contains(k))) {
        // A method of the prototype: truthy, and `canonicalValue` writes a function as `null`.
        u16s("null")
    } else {
        Vec::new()
    })
}

// ── The fingerprint ─────────────────────────────────────────────────────────

fn sha256_hex(text: &str) -> String {
    hex(&sha256(&[text.as_bytes()]))
}

/// The target as `{kind, id, title}` — members that are there.
fn target_jv(t: &Option<Jv>) -> Result<Jv, CoreError> {
    let t = t.as_ref();
    let mut o = JsObject::new();
    for k in ["kind", "id", "title"] {
        if let Some(v) = need(t, k)? {
            o.set(k, v);
        }
    }
    Ok(Jv::Obj(o))
}

fn s(v: U16) -> Jv {
    Jv::Str(v)
}

/// `pageReportCanonical`: what a report's fingerprint is taken over.
pub fn report_canonical(r: &Jv) -> Result<String, CoreError> {
    let r = Some(r);
    let snap = need(r, "snapshot")?;
    let sn = snap.as_ref();
    let data = need(sn, "data")?;
    let target = need(r, "target")?;
    let mut o = JsObject::new();
    o.set("v", Jv::Num(PROOF_VERSION));
    o.set("kind", Jv::s("page"));
    o.set("url", s(clean_text(need(sn, "url")?.as_ref(), 2000)));
    o.set("host", s(clean_text(need(sn, "host")?.as_ref(), 255)));
    o.set("slug", s(clean_text(need(sn, "slug")?.as_ref(), 40)));
    o.set("house", s(clean_text(need(sn, "house")?.as_ref(), 120)));
    o.set("seenAt", to_second(need(sn, "seenAt")?.as_ref()));
    o.set("target", target_jv(&target)?);
    let q = quote(data.as_ref().unwrap_or(&Jv::Null), target.as_ref().unwrap_or(&Jv::Null))?;
    o.set("quote", s(clean_text(Some(&Jv::Str(q)), 40_000)));
    o.set("page", Jv::s(&sha256_hex(&match &data {
        Some(d) => canonical(d),
        None => "null".into(),
    })));
    let np = member(data.as_ref(), "node_proof");
    let (id, sig) = (member(np.as_ref(), "node_id"), member(np.as_ref(), "signature"));
    o.set("node", if truthy(id.as_ref()) && truthy(sig.as_ref()) {
        let mut n = JsObject::new();
        n.set("id", id.unwrap());
        n.set("signature", sig.unwrap());
        Jv::Obj(n)
    } else {
        Jv::Null
    });
    o.set("reasons", reasons_jv(need(r, "reasons")?.as_ref())?);
    o.set("note", s(clean_text(need(r, "note")?.as_ref(), NOTE_MAX)));
    o.set("name", s(clean_text(need(r, "name")?.as_ref(), NAME_MAX)));
    o.set("goodFaith", Jv::Bool(matches!(need(r, "goodFaith")?, Some(Jv::Bool(true)))));
    o.set("contact", s(clean_contact(need(r, "contact")?.as_ref())));
    Ok(Jv::Obj(o).text())
}

// ── Where it goes ───────────────────────────────────────────────────────────

/// `nodeReportBody`: what the founder gets — never the reporter's identity.
pub fn node_body(r: &Jv) -> Result<Jv, CoreError> {
    let r = Some(r);
    let t = need(r, "target")?;
    let mut target = JsObject::new();
    if need(t.as_ref(), "kind")?.is_some_and(|k| k.is_str("house")) {
        target.set("kind", Jv::s("house"));
    } else {
        target.set("kind", Jv::s("block"));
        if let Some(id) = need(t.as_ref(), "id")? {
            target.set("id", id);
        }
        // 6785di: the name the section had on the page — without it the founder reads the id.
        let title = clean_text(need(t.as_ref(), "title")?.as_ref(), 120);
        if !title.is_empty() {
            target.set("title", s(title));
        }
    }
    let mut o = JsObject::new();
    o.set("target", Jv::Obj(target));
    let raw = need(r, "reasons")?;
    o.set("reasons", reasons_jv(raw.as_ref())?);
    o.set("note", s(clean_text(need(r, "note")?.as_ref(), NOTE_MAX)));
    let contact = clean_contact(need(r, "contact")?.as_ref());
    if !contact.is_empty() {
        o.set("contact", s(contact));
    }
    let copyright = includes(raw.as_ref(), "copyright")?;
    if copyright {
        let name = clean_text(need(r, "name")?.as_ref(), NAME_MAX);
        if !name.is_empty() {
            o.set("name", s(name));
        }
    }
    o.set("good_faith", Jv::Bool(copyright && matches!(need(r, "goodFaith")?, Some(Jv::Bool(true)))));
    Ok(Jv::Obj(o))
}

/// `str(v).slice(0, n) || null`.
fn cut_or_null(v: Option<Jv>, n: usize) -> Jv {
    let t = str_of(v.as_ref());
    if t.is_empty() { Jv::Null } else { Jv::Str(t[..t.len().min(n)].to_vec()) }
}

/// `platformPagePart`: the page part of a report to us.
pub fn platform_part(r: &Jv) -> Result<Jv, CoreError> {
    let r = Some(r);
    let snap = need(r, "snapshot")?;
    let sn = snap.as_ref();
    let data = need(sn, "data")?;
    let target = need(r, "target")?;
    let space = member(data.as_ref(), "space");
    let mut o = JsObject::new();
    o.set("url", s(clean_text(need(sn, "url")?.as_ref(), 2000)));
    o.set("host", s(clean_text(need(sn, "host")?.as_ref(), 255)));
    o.set("slug", s(clean_text(need(sn, "slug")?.as_ref(), 40)));
    o.set("house", s(clean_text(need(sn, "house")?.as_ref(), 120)));
    o.set("space_id", cut_or_null(member(space.as_ref(), "id"), 128));
    o.set("al_h_id", cut_or_null(member(space.as_ref(), "al_h_id"), 32));
    o.set("seen_at", to_second(need(sn, "seenAt")?.as_ref()));
    o.set("target", target_jv(&target)?);
    let q = quote(data.as_ref().unwrap_or(&Jv::Null), target.as_ref().unwrap_or(&Jv::Null))?;
    o.set("quote", s(clean_text(Some(&Jv::Str(q)), 4000)));
    o.set("node_id", cut_or_null(member(member(data.as_ref(), "node_proof").as_ref(), "node_id"), 128));
    Ok(Jv::Obj(o))
}

// ── Into the app (3400ab) ───────────────────────────────────────────────────

/// What goes into the `#melden=` fragment before the web packs it:
/// `JSON.stringify({ v: 1, ...report })`.
pub fn handover_text(r: &Jv) -> String {
    let mut o = JsObject::new();
    o.set("v", Jv::Num(1.0));
    for (k, v) in r.spread().iter() {
        o.set(k, v.clone());
    }
    Jv::Obj(o).text()
}

/// The report from an unpacked fragment — `None` when it is none.
pub fn handover_read(o: &Jv, now: f64) -> Option<Jv> {
    let Jv::Obj(_) = o else { return None };
    if !matches!(member(Some(o), "v"), Some(Jv::Num(v)) if v == 1.0) {
        return None;
    }
    let (sn, t) = (member(Some(o), "snapshot"), member(Some(o), "target"));
    if !truthy(sn.as_ref()) || !truthy(t.as_ref()) {
        return None;
    }
    let data = member(sn.as_ref(), "data");
    if !matches!(data, Some(Jv::Obj(_) | Jv::Arr(_))) {
        return None;
    }
    let f = |k: &str| member(sn.as_ref(), k);
    let mut snap = JsObject::new();
    snap.set("url", s(clean_text(f("url").as_ref(), 2000)));
    snap.set("host", s(clean_text(f("host").as_ref(), 255)));
    snap.set("slug", s(clean_text(f("slug").as_ref(), 40)));
    snap.set("house", s(clean_text(f("house").as_ref(), 120)));
    snap.set("seenAt", match f("seenAt") {
        Some(Jv::Num(n)) if n.is_finite() => Jv::Num(n),
        _ => Jv::Num(now),
    });
    snap.set("data", data.unwrap());
    let mut target = JsObject::new();
    match (member(t.as_ref(), "kind"), member(t.as_ref(), "id")) {
        (Some(k), Some(Jv::Str(id))) if k.is_str("block") => {
            target.set("kind", Jv::s("block"));
            target.set("id", Jv::Str(id[..id.len().min(40)].to_vec()));
            let title = clean_text(member(t.as_ref(), "title").as_ref(), 120);
            target.set("title", if title.is_empty() { Jv::Null } else { Jv::Str(title) });
        }
        _ => {
            target.set("kind", Jv::s("house"));
            target.set("id", Jv::Null);
            target.set("title", Jv::Null);
        }
    }
    let reasons = match member(Some(o), "reasons") {
        Some(a @ Jv::Arr(_)) => a,
        _ => Jv::Arr(Vec::new()),
    };
    let mut out = JsObject::new();
    out.set("snapshot", Jv::Obj(snap));
    out.set("target", Jv::Obj(target));
    out.set("reasons", reasons_jv(Some(&reasons)).ok()?);
    out.set("note", s(clean_text(member(Some(o), "note").as_ref(), NOTE_MAX)));
    out.set("name", s(clean_text(member(Some(o), "name").as_ref(), NAME_MAX)));
    out.set("goodFaith", Jv::Bool(matches!(member(Some(o), "goodFaith"), Some(Jv::Bool(true)))));
    out.set("contact", s(clean_contact(member(Some(o), "contact").as_ref())));
    Some(Jv::Obj(out))
}

// ── The readable lines ──────────────────────────────────────────────────────

/// `new Date(ms).toISOString().replace("T", " ").slice(0, 19) + " UTC"`.
fn when(v: Option<&Jv>) -> Result<String, CoreError> {
    let ms = match v {
        Some(Jv::Null) => 0.0,
        Some(Jv::Num(n)) => *n,
        Some(Jv::Bool(b)) => f64::from(u8::from(*b)),
        _ => f64::NAN,
    };
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return Err(range_error("Invalid time value"));
    }
    let t = iso(ms.trunc() as i64).replacen('T', " ", 1);
    Ok(format!("{} UTC", &t[..19]))
}

/// A part of a line that stands as it is.
fn text_part(text: U16) -> Jv {
    let mut o = JsObject::new();
    o.set("s", Jv::Str(text));
    Jv::Obj(o)
}

/// A word by its key.
fn word_part(key: &str) -> Jv {
    let mut o = JsObject::new();
    o.set("t", Jv::s(key));
    Jv::Obj(o)
}

/// A word by its key with one argument.
fn word_with(key: &str, name: &str, value: Jv) -> Jv {
    let mut args = JsObject::new();
    args.set(name, Jv::Arr(vec![value]));
    let mut o = JsObject::new();
    o.set("t", Jv::s(key));
    o.set("args", Jv::Obj(args));
    Jv::Obj(o)
}

/// `<word>: <value>`.
fn fact(key: &str, value: Vec<Jv>) -> Vec<Jv> {
    let mut out = vec![word_part(key), text_part(u16s(": "))];
    out.extend(value);
    out
}

/// `pageReportLines`: the readable lines of a page report as parts — a text
/// (`{"s"}`), a word by its key with its arguments (`{"t", "args"}`), as in
/// `cards/app/reports/share.rs`. The reported part's title carries its id
/// (`{"s", "part"}`): under it the web knows our own names of the parts.
pub fn report_lines(r: &Jv, extra: &Jv) -> Result<Vec<Vec<Jv>>, CoreError> {
    let rr = Some(r);
    let snap = need(rr, "snapshot")?;
    let sn = snap.as_ref();
    let data = need(sn, "data")?;
    let target = need(rr, "target")?;
    let reasons = need(rr, "reasons")?;
    let ex = |k: &str| member(Some(extra), k);
    let quote = quote(data.as_ref().unwrap_or(&Jv::Null), target.as_ref().unwrap_or(&Jv::Null))?;
    let plain = |text: &str| text_part(u16s(text));
    let mut out: Vec<Vec<Jv>> = vec![vec![word_part("title")], Vec::new()];
    out.push(fact("house", vec![text_part(tpl(need(sn, "house")?.as_ref()))]));
    out.push(fact("address", vec![text_part(tpl(need(sn, "url")?.as_ref()))]));
    out.push(fact("seen", vec![plain(&when(need(sn, "seenAt")?.as_ref())?)]));
    out.push(fact(
        "reported",
        vec![if need(target.as_ref(), "kind")?.is_some_and(|k| k.is_str("house")) {
            word_part("whole")
        } else {
            let id = need(target.as_ref(), "id")?;
            let title = match need(target.as_ref(), "title")? {
                None | Some(Jv::Null) => id.clone(),
                t => t,
            };
            let mut part = JsObject::new();
            part.set("s", Jv::Str(tpl(title.as_ref())));
            part.set("part", Jv::Str(tpl(id.as_ref())));
            word_with("block", "title", Jv::Obj(part))
        }],
    ));
    let mut node = vec![word_with("node", "host", text_part(tpl(need(sn, "host")?.as_ref())))];
    let nid = member(member(data.as_ref(), "node_proof").as_ref(), "node_id");
    if truthy(nid.as_ref()) {
        node.extend([plain(" ("), text_part(tpl(nid.as_ref())), plain(")")]);
    }
    out.push(fact("servedBy", node));
    out.push(fact(
        "signature",
        vec![word_part(match &ex("nodeOk") {
            Some(Jv::Null) => "sigNone",
            o if truthy(o.as_ref()) => "sigOk",
            _ => "sigBad",
        })],
    ));
    let words = match &reasons {
        None | Some(Jv::Null) => return Err(type_error("Cannot read properties of undefined (reading 'length')")),
        Some(Jv::Arr(a)) if !a.is_empty() => {
            let mut ws = Vec::new();
            for r in REASONS.iter().filter(|r| a.iter().any(|x| x.is_str(r))) {
                if !ws.is_empty() {
                    ws.push(plain(", "));
                }
                ws.push(word_part(&format!("reason_{r}")));
            }
            ws
        }
        Some(Jv::Str(t)) if !t.is_empty() => return Err(type_error("r.reasons.map is not a function")),
        _ => vec![plain("—")],
    };
    out.push(fact("reasons", words));
    let or_dash = |v: Option<Jv>| vec![if truthy(v.as_ref()) { text_part(tpl(v.as_ref())) } else { plain("—") }];
    out.push(fact("note", or_dash(need(rr, "note")?)));
    if includes(reasons.as_ref(), "copyright")? {
        out.push(fact("person", or_dash(need(rr, "name")?)));
        out.push(fact("honest", vec![word_part(if truthy(need(rr, "goodFaith")?.as_ref()) { "yes" } else { "no" })]));
    }
    let contact = need(rr, "contact")?;
    if truthy(contact.as_ref()) {
        out.push(fact("answerTo", vec![text_part(tpl(contact.as_ref()))]));
    }
    out.push(Vec::new());
    out.push(vec![word_part("looked"), plain(":")]);
    if quote.is_empty() {
        out.push(vec![plain("—")]);
    } else {
        out.extend(quote.split(|u| *u == 0x0A).map(|l| if l.is_empty() { Vec::new() } else { vec![text_part(l.to_vec())] }));
    }
    out.push(Vec::new());
    out.push(vec![word_part("proof")]);
    let al = ex("alId");
    out.push(vec![if truthy(al.as_ref()) { word_with("inApp", "id", text_part(tpl(al.as_ref()))) } else { word_part("asFile") }]);
    out.push(vec![match &ex("stampedAt") {
        Some(Jv::Null) => word_part("stampNo"),
        other => word_with("stampYes", "when", plain(&when(other.as_ref())?)),
    }]);
    out.push(fact("checkValue", vec![text_part(tpl(ex("fingerprint").as_ref()))]));
    out.push(vec![word_part("anyone")]);
    Ok(out)
}

// ── The face ────────────────────────────────────────────────────────────────

/// One question as JSON text: `q` and its `input` (JSON text); the answer as
/// JSON text. Errors JavaScript throws come back as `TypeError: …` /
/// `RangeError: …`.
pub fn query(q: &str, input: &str) -> Result<String, CoreError> {
    let i = Jv::parse(input).ok_or_else(|| bad("`input` is no JSON text"))?;
    let get = |k: &str| i.get(k).cloned().unwrap_or(Jv::Null);
    let report = || i.get("report").cloned().unwrap_or(Jv::Null);
    Ok(match q {
        "tables" => {
            let mut o = JsObject::new();
            o.set("reasons", Jv::Arr(REASONS.iter().map(|r| Jv::s(r)).collect()));
            o.set("note", Jv::Num(NOTE_MAX as f64));
            o.set("name", Jv::Num(NAME_MAX as f64));
            o.set("contact", Jv::Num(CONTACT_MAX as f64));
            o.set("version", Jv::Num(PROOF_VERSION));
            o.set("prefix", Jv::s(HANDOVER_PREFIX));
            Jv::Obj(o).text()
        }
        "cleanText" => {
            let max = match i.get("max") {
                Some(Jv::Num(n)) if *n >= 0.0 => *n as usize,
                _ => return Err(bad("`max` is no number")),
            };
            Jv::Str(clean_text(i.get("value"), max)).text()
        }
        "cleanContact" => Jv::Str(clean_contact(i.get("value"))).text(),
        "cleanReasons" => reasons_jv(i.get("list"))?.text(),
        "canonical" => Jv::Str(u16s(&canonical(&get("value")))).text(),
        "proofCanonical" => Jv::Str(u16s(&proof_canonical(&str_of(i.get("nodeId")), &get("data")))).text(),
        "verify" => verify(&get("data")).map_or(Jv::Null, Jv::Bool).text(),
        "quote" => Jv::Str(quote(&get("data"), &get("target"))?).text(),
        "reportCanonical" => Jv::Str(u16s(&report_canonical(&report())?)).text(),
        "fingerprint" => Jv::s(&sha256_hex(&report_canonical(&report())?)).text(),
        "nodeBody" => node_body(&report())?.text(),
        "platformPart" => platform_part(&report())?.text(),
        "handoverText" => Jv::Str(u16s(&handover_text(&report()))).text(),
        "handoverRead" => {
            let now = match i.get("now") {
                Some(Jv::Num(n)) => *n,
                _ => return Err(bad("`now` is no number")),
            };
            handover_read(&get("value"), now).unwrap_or(Jv::Null).text()
        }
        "mailtoHref" => crate::page_mailto::mailto_href(i.get("raw"))?.map_or(Jv::Null, Jv::Str).text(),
        "lines" => Jv::Arr(report_lines(&report(), &get("extra"))?.into_iter().map(Jv::Arr).collect()).text(),
        other => return Err(bad(&format!("unknown question `{other}`"))),
    })
}
