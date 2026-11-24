//! The house's public site, slice f (card 6 6.141 part 9f, 4016f): the
//! decisions of `space-site-store.ts`, `space-site-publish.ts` and
//! `space-site-node.ts` (3312, 3398, 3400cy).
//!
//! * **What a link may be** (`siteUrlIsHttps`, `siteLinkUrlGueltig`): https,
//!   a host, no name or password in it, at most 2,000 units; **whose invite
//!   it is** (`siteInviteIsOurs`): only `https://app.aregoland.eu/?invite=`
//!   with a six-letter code of our alphabet; **the invite link from what was
//!   typed** (`einladungsLinkNormal`): the bare code, or our own address with
//!   only that code, rewritten to the one form.
//! * **The building blocks** (`SITE_LIMITS`): each field cut to its length,
//!   a list cut to its count, a link row only with a title and an https
//!   address, a foreign invite emptied, „open" only on the blocks that open
//!   (`cleanSitePayload`); whether a block has content and needs it; the
//!   check before it is kept with each refusal (`checkSiteBlock`); whether a
//!   block stands open (`siteBlockOffen`).
//! * **The site pot** (`aregoland_house_site`, one entry per block and one
//!   for the page): read per house, an entry written in place or added
//!   (`keepSiteBlock`, `keepSitePage`).
//! * **Publishing a block** (`publishSiteBlock`): only with an identity for
//!   the house, only the founder's device, only a block that passes the
//!   check, refused when the store does not take it.
//! * **The packet for the house's node** (`buildSitePacket`): only the
//!   founder's device, only with something to show and a short name of the
//!   page's form; the switched-on blocks, the Impressum the old address
//!   request carried while no block of its own stands, the public events,
//!   the public files, whom the node reports to (the founder's devices);
//!   **the public events kept for it** (`noteSiteEvents`) and **the ask for
//!   the page's reports** (`sitePageReportAsk`).
//! * **What the page tab says about the node** (`pageNodeState`): none, a
//!   house-wide node without a domain, or the one that serves it (an online
//!   one first).
//!
//! `new URL` (`siteUrl`), this device's own linked devices (`siblings`), the
//! node roster's keys and names (`sealKey`, `memberName`) and the public
//! files' rows (`downloads`) are asked of the web; the identity, the node
//! list from the server, the sealing and sending, the pot's sync and the
//! change event stay web. The writers are the action of part `wishes`.

use serde_json::Value;

use super::js;
use super::member_records;
use super::roles::{Run, Stop, S};
use super::store;
use super::sync::ask::{arg_text, iso_of};
use super::sync::members::{dot, elements, opt, same, truthy};
use super::wishes::PROTOTYPE;
use super::wishes_messages;
use crate::cards::account::founder;
use crate::cards::cooking::jsx::{self, Lit};
use crate::cards::people::js::{self as pjs, type_err};
use crate::doors::{families, keys};
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::text::trim;
use crate::jsv::wire::Members;

pub const OPS: [&str; 21] = [
    "siteLimits", "siteUrlIsHttps", "siteLinkUrlGueltig", "siteInviteIsOurs", "einladungsLinkNormal", "siteBlockOffen", "siteBlockBrauchtInhalt",
    "siteBlockHatInhalt", "cleanSitePayload", "cleanBlockHasContent", "checkSiteBlock", "readSiteBlocks", "readSitePage", "fetchSiteBlocks",
    "buildSitePacket", "pageNodeState", "sitePageReportAsk", "keepSiteBlock", "keepSitePage", "publishSiteBlock", "noteSiteEvents",
];

/// The writers (the action of part `wishes`).
pub const WRITERS: [&str; 4] = ["keepSiteBlock", "keepSitePage", "publishSiteBlock", "noteSiteEvents"];

/// `PAGE_ENTRY`: the page's own entry beside the blocks.
const PAGE_ENTRY: &str = "#page";
/// The longest link the site takes, in UTF-16 units.
const MAX_URL: usize = 2_000;
const OUR_INVITE: &str = "https://app.aregoland.eu/?invite=";

/// One building block: its fields with their length, how many rows its list
/// holds (0 = no list), the fields beside the list (`kopf`).
struct Spec {
    id: &'static str,
    felder: &'static [(&'static str, usize)],
    max: usize,
    kopf: &'static [(&'static str, usize)],
}

/// `SITE_LIMITS` in the web's order (since 5202at the web reads it from here).
const LIMITS: [Spec; 14] = [
    Spec { id: "kopf", felder: &[], max: 0, kopf: &[] },
    // `ustid` carries the STATEMENT on VAT, not only a number: a small house
    // writes a sentence there (Kleinunternehmer nach § 19 UStG …), longer than 60.
    Spec { id: "impressum", felder: &[("name", 200), ("address", 400), ("contact", 300), ("vertretung", 200), ("register", 200), ("ustid", 200)], max: 0, kopf: &[] },
    Spec { id: "app", felder: &[], max: 0, kopf: &[] },
    Spec { id: "willkommen", felder: &[("heading", 120), ("text", 2_000)], max: 0, kopf: &[] },
    Spec { id: "links", felder: &[("title", 120), ("url", 2_000)], max: 12, kopf: &[] },
    Spec { id: "angebot", felder: &[("title", 120), ("text", 400)], max: 12, kopf: &[("heading", 120)] },
    Spec { id: "beitreten", felder: &[("heading", 120), ("text", 2_000), ("invite", 200)], max: 0, kopf: &[] },
    Spec { id: "kontakt", felder: &[("address", 400), ("phone", 60), ("email", 120), ("hours", 400)], max: 0, kopf: &[] },
    Spec { id: "news", felder: &[("title", 200), ("text", 2_000), ("date", 20)], max: 20, kopf: &[] },
    Spec { id: "termine", felder: &[], max: 0, kopf: &[] },
    Spec { id: "dateien", felder: &[], max: 0, kopf: &[] },
    Spec { id: "recht:datenschutz", felder: &[("text", 20_000)], max: 0, kopf: &[] },
    Spec { id: "recht:agb", felder: &[("text", 20_000)], max: 0, kopf: &[] },
    Spec { id: "recht:widerruf", felder: &[("text", 20_000)], max: 0, kopf: &[] },
];

/// `SITE_OFFEN_BAUSTEINE`: the blocks that may stand open on the page.
const OFFEN: [&str; 8] = ["willkommen", "links", "angebot", "beitreten", "kontakt", "news", "termine", "dateien"];

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn is(v: Option<&Jv>, t: &str) -> bool {
    matches!(v, Some(Jv::Str(x)) if *x == u16s(t))
}

/// `SITE_LIMITS[blockId]` as a plain object answers it: one of ours, a name
/// its prototype answers (`Some(None)`: no limits, its `felder` are
/// `undefined`), or nothing.
fn lookup(v: Option<&Jv>) -> Option<Option<&'static Spec>> {
    let key = pjs::key_of(v);
    if let Some(sp) = LIMITS.iter().find(|sp| sp.id == key) {
        return Some(Some(sp));
    }
    PROTOTYPE.contains(&key.as_str()).then_some(None)
}

/// The limits of a block a function reads without asking first: anything
/// but ours throws (`spec.felder` of `undefined`, `Object.entries(undefined)`).
fn spec_or_throw(v: Option<&Jv>) -> S<&'static Spec> {
    match lookup(v) {
        Some(Some(sp)) => Ok(sp),
        _ => Err(type_err().into()),
    }
}

/// `t.slice(0, max)` in UTF-16 units.
fn cut(t: &[u16], max: usize) -> U16 {
    t[..t.len().min(max)].to_vec()
}

/// `typeof v === "string" ? v.slice(0, max) : ""`.
fn field(v: Option<&Jv>, max: usize) -> Jv {
    match v {
        Some(Jv::Str(t)) => Jv::Str(cut(t, max)),
        _ => s(""),
    }
}

/// `toUpperCase()` / `toLowerCase()` over UTF-16: the cased runs as Unicode
/// maps them (ß → SS, ſ → S, K → k, a final sigma), a lone surrogate kept.
fn cased(t: &[u16], upper: bool) -> U16 {
    let mut out = Vec::with_capacity(t.len());
    let mut run = String::new();
    let flush = |run: &mut String, out: &mut U16| {
        if !run.is_empty() {
            let c = if upper { run.to_uppercase() } else { run.to_lowercase() };
            out.extend(c.encode_utf16());
            run.clear();
        }
    };
    for unit in char::decode_utf16(t.iter().copied()) {
        match unit {
            Ok(c) => run.push(c),
            Err(e) => {
                flush(&mut run, &mut out);
                out.push(e.unpaired_surrogate());
            }
        }
    }
    flush(&mut run, &mut out);
    out
}

/// `/^[A-HJ-NP-Z2-9]{6}$/.test(t)`.
fn is_code(t: &[u16]) -> bool {
    t.len() == 6 && t.iter().all(|&u| matches!(u, 0x41..=0x48 | 0x4A..=0x4E | 0x50..=0x5A | 0x32..=0x39))
}

// ── what a link may be ──────────────────────────────────────────────────────

/// `new URL(text)` with the parts the site reads; `Ok(None)` where it
/// throws, `Err(Wait)` while the web has not answered.
fn url_of(r: &mut Run, text: &[u16]) -> Option<Option<Jv>> {
    match r.ask.rule("siteUrl", vec![arg_text(Some(&Jv::Str(text.to_vec())))]) {
        None => None,
        Some(Value::String(t)) => Some(Jv::parse(&t).filter(|v| v.is_obj())),
        Some(_) => Some(None),
    }
}

/// https, a host, no name or password in it — `None` while unanswered.
fn https_parts(r: &mut Run, text: &[u16]) -> Option<bool> {
    let u = url_of(r, text)?;
    Some(match u {
        None => false,
        Some(u) => is(u.get("protocol"), "https:") && truthy(u.get("hostname")) && !truthy(u.get("username")) && !truthy(u.get("password")),
    })
}

/// `siteUrlIsHttps(url)`.
fn url_is_https(r: &mut Run, url: Option<&Jv>) -> Option<bool> {
    match url {
        Some(Jv::Str(t)) if t.len() <= MAX_URL => https_parts(r, t),
        _ => Some(false),
    }
}

fn wait<T>(v: Option<T>) -> S<T> {
    v.ok_or(Stop::Wait)
}

/// `siteLinkUrlGueltig(url)` (a text in the app; `url.length`, `new URL(url)` otherwise).
fn link_url(r: &mut Run, url: Option<&Jv>) -> S<bool> {
    if pjs::number(dot(url, "length")?.as_ref()) > MAX_URL as f64 {
        return Ok(false);
    }
    let text = js::string_of(url);
    wait(https_parts(r, &text))
}

/// `siteInviteIsOurs(url)`.
fn invite_is_ours(url: Option<&Jv>) -> bool {
    let p = u16s(OUR_INVITE);
    matches!(url, Some(Jv::Str(t)) if t.len() == p.len() + 6 && t.starts_with(&p) && is_code(&t[p.len()..]))
}

/// `einladungsLinkNormal(eingabe)`.
fn invite_link(r: &mut Run, eingabe: Option<&Jv>) -> S<Jv> {
    let Some(Jv::Str(raw)) = eingabe else { return Err(type_err().into()) };
    let wert = trim(raw).to_vec();
    let upper = cased(&wert, true);
    let link = |code: &[u16]| {
        let mut t = u16s(OUR_INVITE);
        t.extend_from_slice(code);
        Jv::Str(t)
    };
    if is_code(&upper) {
        return Ok(link(&upper));
    }
    let Some(u) = wait(url_of(r, &wert))? else { return Ok(Jv::Null) };
    if !is(u.get("protocol"), "https:") || truthy(u.get("username")) || truthy(u.get("password")) || truthy(u.get("hash")) {
        return Ok(Jv::Null);
    }
    let host = u.get("hostname").and_then(Jv::as_str).map(lossy).unwrap_or_default();
    let bare = host.strip_prefix("app.").unwrap_or(&host);
    if !matches!(bare, "aregoland.de" | "aregoland.eu" | "aregoland.com") {
        return Ok(Jv::Null);
    }
    if !is(u.get("pathname"), "/") && !is(u.get("pathname"), "") {
        return Ok(Jv::Null);
    }
    let one_key = matches!(u.get("keys"), Some(Jv::Arr(k)) if k.len() == 1);
    let code = match u.get("invite") {
        Some(Jv::Str(c)) => cased(c, true),
        _ => Vec::new(),
    };
    if !one_key || !is_code(&code) {
        return Ok(Jv::Null);
    }
    Ok(link(&code))
}

// ── the building blocks ─────────────────────────────────────────────────────

/// `siteBlockOffen(blockId, payload)`.
fn block_open(block: Option<&Jv>, payload: Option<&Jv>) -> S<bool> {
    if !OFFEN.iter().any(|o| is(block, o)) {
        return Ok(false);
    }
    Ok(match opt(payload, "open")? {
        Some(Jv::Bool(b)) => b,
        _ => is(block, "willkommen"),
    })
}

/// `siteBlockBrauchtInhalt(blockId)`.
fn needs_content(block: Option<&Jv>) -> bool {
    if is(block, "impressum") {
        return false;
    }
    matches!(lookup(block), Some(Some(sp)) if !sp.felder.is_empty())
}

/// `String(v ?? "").trim() !== ""`.
fn filled(v: Option<Jv>) -> bool {
    let t = match v {
        None | Some(Jv::Null) => Vec::new(),
        other => js::string_of(other.as_ref()),
    };
    !trim(&t).is_empty()
}

/// `siteBlockHatInhalt(blockId, payload)`.
fn has_content(block: Option<&Jv>, payload: Option<&Jv>) -> S<bool> {
    let Some(sp) = lookup(block) else { return Ok(false) };
    if !truthy(payload) {
        return Ok(false);
    }
    // A name the prototype answers has no `felder`: `Object.keys(undefined)`.
    let Some(sp) = sp else { return Err(type_err().into()) };
    if sp.max > 0 {
        let len = match opt(dot(payload, "items")?.as_ref(), "length")? {
            None | Some(Jv::Null) => 0.0,
            Some(n) => pjs::number(Some(&n)),
        };
        return Ok(len > 0.0);
    }
    for (f, _) in sp.felder {
        if filled(dot(payload, f)?) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `cleanBlockHasContent(blockId, clean)`.
fn clean_has_content(block: Option<&Jv>, clean: Option<&Jv>) -> S<bool> {
    let sp = spec_or_throw(block)?;
    if sp.max > 0 {
        return Ok(matches!(dot(clean, "items")?, Some(Jv::Arr(a)) if !a.is_empty()));
    }
    for (f, _) in sp.felder {
        if filled(dot(clean, f)?) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `cleanSitePayload(blockId, raw)`.
fn clean_payload(r: &mut Run, block: Option<&Jv>, raw: Option<&Jv>) -> S<Jv> {
    let sp = spec_or_throw(block)?;
    let empty = Jv::Obj(Jv::obj());
    let src = match raw {
        Some(v @ Jv::Obj(_)) => v,
        _ => &empty,
    };
    let open = match src.get("open") {
        Some(Jv::Bool(b)) if OFFEN.iter().any(|o| is(block, o)) => Some(Jv::Bool(*b)),
        _ => None,
    };
    if sp.max > 0 {
        let rows = match src.get("items") {
            Some(Jv::Arr(a)) => a.iter().take(sp.max).cloned().collect(),
            _ => Vec::new(),
        };
        let mut items = Vec::new();
        let mut open_asks = false;
        for row in rows {
            let Jv::Obj(_) = row else { continue };
            let mut clean = Jv::obj();
            let mut any = false;
            for (f, max) in sp.felder {
                let v = field(row.get(f), *max);
                any |= v.as_str().is_some_and(|t| !t.is_empty());
                clean.set(f, v);
            }
            if !any {
                continue;
            }
            if is(block, "links") {
                let url = trim(clean.get("url").and_then(Jv::as_str).unwrap_or(&[])).to_vec();
                clean.set("url", Jv::Str(url.clone()));
                let titled = !trim(clean.get("title").and_then(Jv::as_str).unwrap_or(&[])).is_empty();
                if !titled {
                    continue;
                }
                match url_is_https(r, Some(&Jv::Str(url))) {
                    None => {
                        open_asks = true;
                        continue;
                    }
                    Some(false) => continue,
                    Some(true) => {}
                }
            }
            items.push(Jv::Obj(clean));
        }
        if open_asks {
            return Err(Stop::Wait);
        }
        let mut out = Lit::new();
        out.set("items", Some(Jv::Arr(items))).set("open", open);
        for (f, max) in sp.kopf {
            out.set(f, Some(field(src.get(f), *max)));
        }
        return Ok(out.done());
    }
    let mut out = Lit::new();
    for (f, max) in sp.felder {
        out.set(f, Some(field(src.get(f), *max)));
    }
    if is(block, "beitreten") {
        let invite = out.0.get("invite").cloned().flatten();
        if !invite_is_ours(invite.as_ref()) {
            out.set("invite", Some(s("")));
        }
    }
    out.set("open", open);
    Ok(out.done())
}

/// `linksValid(payload)`: every row empty, or titled (≤ 120) with an https
/// address. Its asks go out together; one known refusal answers at once.
fn links_valid(r: &mut Run, payload: &Jv) -> S<bool> {
    let items = match dot(Some(payload), "items")? {
        None | Some(Jv::Null) => return Ok(true),
        Some(Jv::Arr(a)) => a,
        // `.every` of a text, a number, an object: no such method.
        Some(_) => return Err(type_err().into()),
    };
    let mut pending = false;
    for e in &items {
        if !matches!(e, Jv::Obj(_) | Jv::Arr(_)) {
            continue;
        }
        let text = |k: &str| match e.get(k) {
            Some(Jv::Str(t)) => trim(t).to_vec(),
            _ => Vec::new(),
        };
        let (title, url) = (text("title"), text("url"));
        if title.is_empty() && url.is_empty() {
            continue;
        }
        if title.is_empty() || title.len() > 120 {
            return Ok(false);
        }
        match url_is_https(r, Some(&Jv::Str(url))) {
            Some(true) => {}
            Some(false) => return Ok(false),
            None => pending = true,
        }
    }
    if pending {
        return Err(Stop::Wait);
    }
    Ok(true)
}

fn refused(code: &str) -> Jv {
    let mut o = Lit::new();
    o.set("ok", Some(Jv::Bool(false))).set("code", Some(s(code)));
    o.done()
}

/// `checkSiteBlock(blockId, enabled, raw)`.
fn check_block(r: &mut Run, block: Option<&Jv>, enabled: bool, raw: Option<&Jv>) -> S<Jv> {
    let Some(Some(sp)) = lookup(block) else { return Ok(refused("unknown_block")) };
    if is(block, "impressum") && !enabled {
        return Ok(refused("impressum_locked"));
    }
    let payload = match raw {
        Some(v @ (Jv::Obj(_) | Jv::Arr(_))) => v.clone(),
        _ => Jv::Obj(Jv::obj()),
    };
    if is(block, "links") && !links_valid(r, &payload)? {
        return Ok(refused("link_invalid"));
    }
    if is(block, "beitreten") {
        let invite = match dot(Some(&payload), "invite")? {
            Some(Jv::Str(t)) => t,
            _ => Vec::new(),
        };
        if !invite.is_empty() && !invite_is_ours(Some(&Jv::Str(invite.clone()))) {
            return Ok(refused("invite_invalid"));
        }
        let mut all = !invite.is_empty();
        for k in ["heading", "text"] {
            all &= matches!(dot(Some(&payload), k)?, Some(Jv::Str(t)) if !trim(&t).is_empty());
        }
        if enabled && !all {
            return Ok(refused("beitreten_incomplete"));
        }
    }
    let clean = clean_payload(r, block, Some(&payload))?;
    let may_be_empty = is(block, "impressum") || sp.felder.is_empty();
    if enabled && !may_be_empty && !clean_has_content(block, Some(&clean))? {
        return Ok(refused("block_empty"));
    }
    let mut o = Lit::new();
    o.set("ok", Some(Jv::Bool(true))).set("clean", Some(clean));
    Ok(o.done())
}

// ── the site pot ────────────────────────────────────────────────────────────

fn read_all(r: &Run) -> Vec<Jv> {
    jsx::read_list(r.cx, &keys::AREGOLAND_HOUSE_SITE)
}

/// `${spaceId}|${blockId}`.
fn entry_id(space: Option<&Jv>, block: Option<&Jv>) -> Jv {
    let mut t = js::string_of(space);
    t.push(u16::from(b'|'));
    t.extend(js::string_of(block));
    Jv::Str(t)
}

/// `readSiteBlocks(spaceId)`.
fn read_blocks(r: &Run, space: Option<&Jv>) -> S<Jv> {
    let mut out = Jv::obj();
    for e in read_all(r) {
        if !same(dot(Some(&e), "spaceId")?.as_ref(), space) || is(dot(Some(&e), "blockId")?.as_ref(), PAGE_ENTRY) {
            continue;
        }
        let key = pjs::key_of(dot(Some(&e), "blockId")?.as_ref());
        let mut st = Lit::new();
        st.set("enabled", Some(Jv::Bool(matches!(dot(Some(&e), "enabled")?, Some(Jv::Bool(true))))))
            .set("payload", Some(match dot(Some(&e), "payload")? {
                None | Some(Jv::Null) => Jv::Obj(Jv::obj()),
                Some(p) => p,
            }))
            .set("updatedAt", dot(Some(&e), "updatedAt")?);
        // `out.__proto__ = …` sets the prototype: no member of its own.
        if key != "__proto__" {
            out.set(&key, st.done());
        }
    }
    Ok(Jv::Obj(out))
}

/// `readSitePage(spaceId)`.
fn read_page(r: &Run, space: Option<&Jv>) -> S<Jv> {
    let id = entry_id(space, Some(&s(PAGE_ENTRY)));
    for e in read_all(r) {
        if same(dot(Some(&e), "id")?.as_ref(), Some(&id)) {
            return Ok(match dot(Some(&e), "page")? {
                None | Some(Jv::Null) => Jv::Obj(Jv::obj()),
                Some(p) => p,
            });
        }
    }
    Ok(Jv::Obj(Jv::obj()))
}

/// `put(entry)`: in place of the entry with its id, or added; `true` when
/// the store took it (or, in a round that only asks, when it would be tried).
fn put(r: &Run, entry: &Jv) -> S<bool> {
    let mut all = read_all(r);
    let id = dot(Some(entry), "id")?;
    let mut at = None;
    for (i, e) in all.iter().enumerate() {
        if same(dot(Some(e), "id")?.as_ref(), id.as_ref()) {
            at = Some(i);
            break;
        }
    }
    match at {
        Some(i) => all[i] = entry.clone(),
        None => all.push(entry.clone()),
    }
    if !r.write {
        return Ok(true);
    }
    Ok(jsx::write(r.cx, &keys::AREGOLAND_HOUSE_SITE, &Jv::Arr(all).text()))
}

/// What a writer hands the adapter: whether it was kept, the entry for the pot's sync.
fn kept(ok: bool, entry: Jv) -> Jv {
    let mut o = Lit::new();
    o.set("kept", Some(Jv::Bool(ok))).set("entry", ok.then_some(entry));
    o.done()
}

/// `keepSiteBlock(spaceId, blockId, enabled, clean)`.
fn keep_block(r: &Run, space: Option<&Jv>, block: Option<&Jv>, enabled: Option<Jv>, clean: Option<Jv>) -> S<Jv> {
    let mut e = Lit::new();
    e.set("id", Some(entry_id(space, block)))
        .set("spaceId", space.cloned())
        .set("blockId", block.cloned())
        .set("enabled", enabled)
        .set("payload", clean)
        .set("updatedAt", Some(iso_of(r.at)));
    let entry = e.done();
    let ok = put(r, &entry)?;
    Ok(kept(ok, entry))
}

/// `keepSitePage(spaceId, patch)`: the page as it stands with the patch over
/// it; a member the patch holds as `undefined` (`patchKeys` without a value)
/// is gone.
fn keep_page(r: &Run, space: Option<&Jv>, patch: Option<&Jv>, patch_keys: Option<&Jv>) -> S<Jv> {
    let mut page = Lit::new();
    page.spread(Some(&read_page(r, space)?));
    page.spread(patch);
    if let Some(Jv::Arr(keys)) = patch_keys {
        for k in keys {
            let k = pjs::key_of(Some(k));
            if patch.and_then(|p| p.get(&k)).is_none() {
                page.set(&k, None);
            }
        }
    }
    let mut e = Lit::new();
    e.set("id", Some(entry_id(space, Some(&s(PAGE_ENTRY)))))
        .set("spaceId", space.cloned())
        .set("blockId", Some(s(PAGE_ENTRY)))
        .set("page", Some(page.done()))
        .set("updatedAt", Some(iso_of(r.at)));
    let entry = e.done();
    let ok = put(r, &entry)?;
    Ok(kept(ok, entry))
}

// ── the founder's device ────────────────────────────────────────────────────

/// `loadSpaces().find((s) => s.id === spaceId)`.
fn house(r: &Run, space: Option<&Jv>) -> S<Option<Jv>> {
    for h in store::load(r.cx) {
        if same(dot(Some(&h), "id")?.as_ref(), space) {
            return Ok(Some(h));
        }
    }
    Ok(None)
}

/// `isFounderDevice(space, {deviceId: me})` with this device's linked devices.
fn founder_device(r: &mut Run, house: Option<&Jv>, me: &Jv) -> S<bool> {
    let siblings = match r.ask.rule("siblings", vec![]) {
        None => return Err(Stop::Wait),
        Some(v) => Jv::from_value(&v),
    };
    Ok(founder::is_device(house, Some(me), &siblings)?)
}

/// `founderOf(spaceId)`: the house when this device is its founder's.
fn founder_of(r: &mut Run, space: Option<&Jv>, me: Option<&Jv>) -> S<Option<Jv>> {
    let h = house(r, space)?;
    // `!me`: no identity for the house (the adapter hands its device id, absent without one).
    let (Some(h), Some(me)) = (h, me) else { return Ok(None) };
    Ok(founder_device(r, Some(&h), me)?.then_some(h))
}

/// `publishSiteBlock(spaceId, blockId, enabled, payload)` with the house
/// identity's device (`me`, absent without one).
fn publish(r: &mut Run, space: Option<&Jv>, block: Option<&Jv>, enabled: Option<Jv>, payload: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    let answer = |v: Jv, entry: Option<Jv>| {
        let mut o = Lit::new();
        o.set("answer", Some(v)).set("entry", entry);
        o.done()
    };
    let Some(me) = me else { return Ok(answer(refused("no_account"), None)) };
    let h = house(r, space)?;
    if !founder_device(r, h.as_ref(), me)? {
        return Ok(answer(refused("block_not_founder"), None));
    }
    let check = check_block(r, block, truthy(enabled.as_ref()), payload)?;
    if !matches!(check.get("ok"), Some(Jv::Bool(true))) {
        return Ok(answer(check, None));
    }
    let k = keep_block(r, space, block, enabled, check.get("clean").cloned())?;
    if !matches!(k.get("kept"), Some(Jv::Bool(true))) {
        return Ok(answer(refused("block_not_kept"), None));
    }
    let mut ok = Lit::new();
    ok.set("ok", Some(Jv::Bool(true)));
    Ok(answer(ok.done(), k.get("entry").cloned()))
}

/// `fetchSiteBlocks(spaceId)`.
fn fetch_blocks(r: &Run, space: Option<&Jv>) -> S<Jv> {
    let page = read_page(r, space)?;
    let mut o = Lit::new();
    o.set("blocks", Some(read_blocks(r, space)?)).set("impressumSnapshot", Some(match dot(Some(&page), "impressumSnapshot")? {
        None | Some(Jv::Null) => Jv::Obj(Jv::obj()),
        Some(v) => v,
    }));
    Ok(o.done())
}

/// `Object.keys(v).length === 0` for what the store holds (`null` is never asked).
fn no_keys(v: Option<&Jv>) -> bool {
    match v {
        Some(Jv::Obj(o)) => o.is_empty(),
        Some(Jv::Str(t)) => t.is_empty(),
        Some(Jv::Arr(a)) => a.is_empty(),
        _ => true,
    }
}

/// `extractSlug(path)`: lower case, of the page's form.
fn slug_of(v: &Jv) -> S<Option<U16>> {
    if !v.truthy() {
        return Ok(None);
    }
    let Jv::Str(t) = v else { return Err(type_err().into()) };
    let low = cased(t, false);
    let ok_char = |u: u16, edge: bool| matches!(u, 0x61..=0x7A | 0x30..=0x39) || (!edge && (u == u16::from(b'_') || u == u16::from(b'-')));
    let n = low.len();
    let fits = (3..=40).contains(&n) && low.iter().enumerate().all(|(i, &u)| ok_char(u, i == 0 || i == n - 1));
    Ok(fits.then_some(low))
}

/// `(lang || "de").slice(0, 2).toLowerCase()`.
fn language(lang: Option<&Jv>) -> Jv {
    let t = match lang {
        Some(Jv::Str(t)) if !t.is_empty() => t.clone(),
        _ => u16s("de"),
    };
    Jv::Str(cased(&cut(&t, 2), false))
}

/// `buildSitePacket(spaceId)` with the house identity's device and the page language.
fn packet(r: &mut Run, space_id: Option<&Jv>, me: Option<&Jv>, lang: Option<&Jv>) -> S<Jv> {
    let Some(h) = founder_of(r, space_id, me)? else { return Ok(Jv::Null) };
    let me = me.cloned().unwrap_or(Jv::Null);
    let st = fetch_blocks(r, space_id)?;
    let blocks_in = st.get("blocks").cloned().unwrap_or(Jv::Null);
    let snapshot = st.get("impressumSnapshot").cloned().unwrap_or(Jv::Null);
    if no_keys(Some(&blocks_in)) && no_keys(Some(&snapshot)) {
        return Ok(Jv::Null);
    }
    let named = match dot(Some(&read_page(r, space_id)?), "slug")? {
        None | Some(Jv::Null) => match member_records::for_display(r, Some(&h), Some(&me))? {
            Jv::Null => s(""),
            v => v,
        },
        Some(v) => v,
    };
    let Some(slug) = slug_of(&named)? else { return Ok(Jv::Null) };
    let mut blocks = Jv::obj();
    if let Jv::Obj(o) = &blocks_in {
        for (id, stand) in o.iter() {
            if matches!(stand.get("enabled"), Some(Jv::Bool(true))) {
                blocks.set(id, stand.get("payload").cloned().unwrap_or(Jv::Null));
            }
        }
    }
    if !blocks.get("impressum").is_some_and(Jv::truthy) {
        blocks.set("impressum", snapshot);
    }
    let roster = wishes_messages::roster(r, Some(&h))?;
    let mut report_to = None;
    for m in &roster {
        if truthy(m.get("founder")) {
            report_to = m.get("devices").cloned();
            break;
        }
    }
    let mut sp = Lit::new();
    sp.set("name", dot(Some(&h), "name")?)
        .set("description", Some(match dot(Some(&h), "description")? {
            None | Some(Jv::Null) => s(""),
            Some(v) => v,
        }))
        .set("language", Some(language(lang)))
        .set("tags", Some(match dot(Some(&h), "tags")? {
            None | Some(Jv::Null) => Jv::Arr(Vec::new()),
            Some(v) => v,
        }))
        .set("created_at", Some(dot(Some(&h), "createdAt")?.unwrap_or(Jv::Null)))
        .set("al_h_id", Some(member_records::for_display(r, Some(&h), Some(&me))?))
        .set("member_count", dot(dot(Some(&h), "members")?.as_ref(), "length")?);
    let events = Jv::Arr(jsx::read_list(r.cx, &families::AREGOLAND_SITE_NODE_EVENTS_.key(&pjs::key_of(space_id))));
    let downloads = match r.ask.rule("downloads", vec![arg_text(space_id)]) {
        None => return Err(Stop::Wait),
        Some(Value::String(t)) => Jv::parse(&t).unwrap_or(Jv::Null),
        Some(_) => Jv::Null,
    };
    let mut page = Lit::new();
    page.set("slug", Some(Jv::Str(slug)))
        .set("space", Some(sp.done()))
        .set("blocks", Some(Jv::Obj(blocks)))
        .set("events", Some(events))
        .set("downloads", Some(downloads));
    let mut o = Lit::new();
    o.set("kind", Some(s("public-site")))
        .set("op", Some(s("publish")))
        .set("space_id", space_id.cloned())
        .set("ts", Some(iso_of(r.at)))
        .set("page", Some(page.done()))
        .set("report_to", Some(report_to.filter(|d| !matches!(d, Jv::Null)).unwrap_or(Jv::Arr(Vec::new()))));
    Ok(o.done())
}

/// `askNodesForPageReports(spaceId)`'s ask: only the founder's device.
fn report_ask(r: &mut Run, space_id: Option<&Jv>, me: Option<&Jv>) -> S<Jv> {
    if founder_of(r, space_id, me)?.is_none() {
        return Ok(Jv::Null);
    }
    let mut o = Lit::new();
    o.set("kind", Some(s("public-site"))).set("op", Some(s("reports"))).set("space_id", space_id.cloned()).set("ts", Some(iso_of(r.at)));
    Ok(o.done())
}

/// `noteSiteEvents(spaceId, events)`: the public ones kept, none = the key gone.
fn note_events(r: &Run, space_id: Option<&Jv>, events: Option<&Jv>) -> S<Jv> {
    let mut public = Vec::new();
    for e in elements(events)? {
        if matches!(dot(Some(e), "public")?, Some(Jv::Bool(true))) {
            public.push(e.clone());
        }
    }
    if r.write {
        let key = families::AREGOLAND_SITE_NODE_EVENTS_.key(&pjs::key_of(space_id));
        if public.is_empty() {
            pjs::drop(r.cx, &key);
        } else {
            jsx::place(r.cx, &key, &Jv::Arr(public).text());
        }
    }
    Ok(Jv::Null)
}

/// `pageNodeState(spaceId)`'s answer over the house's node list.
fn node_state(nodes: Option<&Jv>) -> S<Jv> {
    let mut wide = Vec::new();
    for n in elements(nodes)? {
        if !is(dot(Some(n), "status")?.as_ref(), "active") {
            continue;
        }
        // `n.scoped_rooms.length === 0`: a number, strictly.
        if matches!(dot(dot(Some(n), "scoped_rooms")?.as_ref(), "length")?, Some(Jv::Num(l)) if l == 0.0) {
            wide.push(n.clone());
        }
    }
    if wide.is_empty() {
        let mut o = Lit::new();
        o.set("kind", Some(s("none")));
        return Ok(o.done());
    }
    let name = |n: &Jv| -> S<Jv> {
        let Some(Jv::Str(label)) = dot(Some(n), "label")? else { return Err(type_err().into()) };
        let t = trim(&label);
        Ok(if t.is_empty() { dot(Some(n), "id")?.unwrap_or(Jv::Null) } else { Jv::Str(t.to_vec()) })
    };
    let mut serving = Vec::new();
    for n in &wide {
        if matches!(dot(Some(n), "page_url")?, Some(Jv::Str(t)) if t.starts_with(&u16s("https://"))) {
            serving.push(n.clone());
        }
    }
    let best = serving.iter().find(|n| truthy(n.get("is_online"))).or(serving.first());
    let mut o = Lit::new();
    match best {
        Some(b) => {
            o.set("kind", Some(s("domain")))
                .set("name", Some(name(b)?))
                .set("url", b.get("page_url").cloned())
                .set("online", Some(Jv::Bool(truthy(b.get("is_online")))));
        }
        None => {
            o.set("kind", Some(s("no-domain"))).set("name", Some(name(&wide[0])?));
        }
    }
    Ok(o.done())
}

/// `SITE_LIMITS` with `SITE_OFFEN_BAUSTEINE`: the table the forms show its
/// lengths from (since 5202at the web's `SITE_LIMITS` and `siteOffenBausteine`
/// read this answer).
fn limits() -> Jv {
    let table = |fields: &[(&str, usize)]| {
        let mut o = Jv::obj();
        for (f, max) in fields {
            o.set(f, Jv::Num(*max as f64));
        }
        Jv::Obj(o)
    };
    let mut all = Jv::obj();
    for sp in &LIMITS {
        let mut o = Lit::new();
        o.set("felder", Some(table(sp.felder))).set("maxEintraege", Some(Jv::Num(sp.max as f64)));
        if !sp.kopf.is_empty() {
            o.set("kopf", Some(table(sp.kopf)));
        }
        all.set(sp.id, o.done());
    }
    let mut out = Lit::new();
    out.set("limits", Some(Jv::Obj(all))).set("open", Some(Jv::Arr(OFFEN.iter().map(|o| s(o)).collect())));
    out.done()
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    if op == "siteLimits" {
        return Ok(Some(limits()));
    }
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "siteUrlIsHttps" => Jv::Bool(wait(url_is_https(r, a("url")?.as_ref()))?),
        "siteLinkUrlGueltig" => Jv::Bool(link_url(r, a("url")?.as_ref())?),
        "siteInviteIsOurs" => Jv::Bool(invite_is_ours(a("url")?.as_ref())),
        "einladungsLinkNormal" => invite_link(r, a("eingabe")?.as_ref())?,
        "siteBlockOffen" => {
            let (b, p) = (a("blockId")?, a("payload")?);
            Jv::Bool(block_open(b.as_ref(), p.as_ref())?)
        }
        "siteBlockBrauchtInhalt" => Jv::Bool(needs_content(a("blockId")?.as_ref())),
        "siteBlockHatInhalt" => {
            let (b, p) = (a("blockId")?, a("payload")?);
            Jv::Bool(has_content(b.as_ref(), p.as_ref())?)
        }
        "cleanSitePayload" => {
            let (b, raw) = (a("blockId")?, a("raw")?);
            clean_payload(r, b.as_ref(), raw.as_ref())?
        }
        "cleanBlockHasContent" => {
            let (b, c) = (a("blockId")?, a("clean")?);
            Jv::Bool(clean_has_content(b.as_ref(), c.as_ref())?)
        }
        "checkSiteBlock" => {
            let (b, en, raw) = (a("blockId")?, a("enabled")?, a("raw")?);
            check_block(r, b.as_ref(), truthy(en.as_ref()), raw.as_ref())?
        }
        "readSiteBlocks" => read_blocks(r, a("spaceId")?.as_ref())?,
        "readSitePage" => read_page(r, a("spaceId")?.as_ref())?,
        "fetchSiteBlocks" => fetch_blocks(r, a("spaceId")?.as_ref())?,
        "buildSitePacket" => {
            let (sid, me, lang) = (a("spaceId")?, a("me")?, a("lang")?);
            packet(r, sid.as_ref(), me.as_ref(), lang.as_ref())?
        }
        "sitePageReportAsk" => {
            let (sid, me) = (a("spaceId")?, a("me")?);
            report_ask(r, sid.as_ref(), me.as_ref())?
        }
        "pageNodeState" => node_state(a("nodes")?.as_ref())?,
        "keepSiteBlock" => {
            let (sid, b, en, c) = (a("spaceId")?, a("blockId")?, a("enabled")?, a("clean")?);
            keep_block(r, sid.as_ref(), b.as_ref(), en, c)?
        }
        "keepSitePage" => {
            let (sid, p, pk) = (a("spaceId")?, a("patch")?, a("patchKeys")?);
            keep_page(r, sid.as_ref(), p.as_ref(), pk.as_ref())?
        }
        "publishSiteBlock" => {
            let (sid, b, en, p, me) = (a("spaceId")?, a("blockId")?, a("enabled")?, a("payload")?, a("me")?);
            publish(r, sid.as_ref(), b.as_ref(), en, p.as_ref(), me.as_ref())?
        }
        "noteSiteEvents" => {
            let (sid, ev) = (a("spaceId")?, a("events")?);
            note_events(r, sid.as_ref(), ev.as_ref())?
        }
        _ => return Err(Stop::Err(super::unknown("roles", op))),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_invite_code_has_our_alphabet() {
        assert!(is_code(&u16s("ABCDE2")));
        assert!(!is_code(&u16s("ABCDEI")) && !is_code(&u16s("ABCDE0")) && !is_code(&u16s("ABCDE1")) && !is_code(&u16s("ABCDEO")));
        assert!(!is_code(&u16s("ABCDE")) && !is_code(&u16s("ABCDEFG")) && !is_code(&u16s("abcdef")));
    }

    #[test]
    fn our_invite_is_exactly_our_address() {
        assert!(invite_is_ours(Some(&s("https://app.aregoland.eu/?invite=ABCDEF"))));
        assert!(!invite_is_ours(Some(&s("https://app.aregoland.eu/?invite=ABCDEF\n"))));
        assert!(!invite_is_ours(Some(&s("https://aregoland.eu/?invite=ABCDEF"))));
        assert!(!invite_is_ours(Some(&Jv::Num(7.0))));
    }

    #[test]
    fn case_maps_as_unicode_does() {
        assert_eq!(lossy(&cased(&u16s("ſſſſſſ"), true)), "SSSSSS");
        assert_eq!(lossy(&cased(&u16s("abcdﬀ"), true)), "ABCDFF");
        assert_eq!(lossy(&cased(&u16s("\u{212A}elvin"), false)), "kelvin");
        let lone = vec![0xD83D, u16::from(b'a')];
        assert_eq!(cased(&lone, true), vec![0xD83D, u16::from(b'A')]);
    }

    #[test]
    fn a_slug_has_the_page_s_form() {
        assert_eq!(slug_of(&s("VEREIN-Bach")).ok().flatten().map(|t| lossy(&t)), Some("verein-bach".into()));
        assert!(slug_of(&s("ab")).ok().flatten().is_none());
        assert!(slug_of(&s("-abc")).ok().flatten().is_none());
        assert!(slug_of(&s("abc-")).ok().flatten().is_none());
        assert!(slug_of(&s(&"a".repeat(41))).ok().flatten().is_none());
        assert!(slug_of(&s(&"a".repeat(40))).ok().flatten().is_some());
        assert!(slug_of(&s("Ä-haus")).ok().flatten().is_none());
        assert!(slug_of(&s("")).ok().flatten().is_none());
    }
}
