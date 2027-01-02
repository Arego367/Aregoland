//! A house's death (card 6.87, 1213, 2096, 3305; 6.141 part 4e, 4011e) —
//! `space-death.ts`. The founder signs „house S is closed"; every device
//! checks it alone against the founder it knows; the death book keeps it with
//! what is still owed.
//!
//! * The sentence `space-death|<house>|<founder>|<at>`, its own prefix.
//! * Signing: on the founder device with its own certificate; on the founder's
//!   other device in the founder's name, with the founder device's key and
//!   certificate from the founder member's account-signed device list (asked as
//!   `sibling` with the list), checked before it goes out. No delegation path.
//! * The receiver's check: the expected house, the locally known founder, a
//!   finite stamp, card 2's chain against the founder.
//! * The book `aregoland_space_deaths` (house → record), read as `readLocal`
//!   reads: rows that give no valid record stay as they are and their house
//!   counts as dead; an unreadable book is kept under `__damaged` and every
//!   house its text names counts as dead (fail closed). A record carries its
//!   death and only the fields it may: the forward mark, the delivery outbox
//!   (1213), the owed server teardown (2096), the name and place of a close
//!   made here, the mark that it was made here (3305) and the hidden row.
//! * A death is recorded once and never replaced; the book has no cap.
//! * 7387 — the outbox has the two ends of the common send box (card 0.80):
//!   the devices it waits for stand in the same stall check (`deathWaiting`),
//!   and one whose account is gone or that was given up after 30 days leaves
//!   every outbox (`endDeathDeliveries`). The death itself stays: whoever
//!   comes back later still gets it as the answer.
//! * A record's fields: in the order they stand when the book is the text
//!   last written here (the web's read cache hands back the record as it
//!   wrote it), else in the fixed order the web rebuilds a record read anew.
//!
//! The events, the read cache and everything the death sets off stay on the
//! web.

use std::collections::HashSet;

use super::js;
use super::roles::{self, Run, S};
use super::sync::ask::{arg_text, iso_of};
use super::sync::members::{dot, opt, same, truthy};
use crate::cards::people::js as pjs;
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 24] = [
    "spaceDeathCanonical", "createSpaceDeath", "verifySpaceDeath", "isSpaceDead", "listSpaceDeaths", "getSpaceDeath",
    "recordSpaceDeath", "needsDeathForward", "markDeathForwarded", "setDeathPending", "getDeathPending", "clearDeathPending",
    "pendingDeathDeliveries", "hasPendingSpaceDeaths", "setPurgePending", "clearPurgePending", "pendingSpacePurges",
    "hasPendingSpacePurges", "rememberClosedSpace", "isClosedHere", "hideClosingSpace", "closingSpaces",
    "deathWaiting", "endDeathDeliveries",
];
/// The ops that change the book: their last round is an action. Each answers
/// `{ret, saved, died}` — whether the book was written (the web fires the
/// change event) and whether a house died now (the death event).
pub const WRITERS: [&str; 9] = [
    "recordSpaceDeath", "markDeathForwarded", "setDeathPending", "clearDeathPending", "setPurgePending", "clearPurgePending",
    "rememberClosedSpace", "hideClosingSpace", "endDeathDeliveries",
];

/// The reserved key of unreadable earlier books (no house id).
const DAMAGED_FIELD: &str = "__damaged";
/// A record's fields in the order `parseBook` rebuilds them.
const FIELDS: [&str; 8] = ["death", "forwardedAt", "pending", "purgePending", "closedName", "listIndex", "closedHere", "hidden"];

thread_local! {
    /// The book text this core last wrote — the web's read cache (`cacheRaw`):
    /// a book read back as written keeps its records' field order, any other
    /// text is rebuilt in [`FIELDS`] order, as the web does.
    static LAST_WRITTEN: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

/// `spaceDeathCanonical(d)`.
fn canonical(d: Option<&Jv>) -> S<U16> {
    let mut out = u16s("space-death");
    for k in ["space_id", "founder_id", "died_at"] {
        out.push(b'|' as u16);
        out.extend(js::string_of(dot(d, k)?.as_ref()));
    }
    Ok(out)
}

/// `createSpaceDeath(args)`.
fn create(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let space = g("spaceId")?;
    let Some((me, my_key, acct)) = roles::signer(r, space.as_ref())? else { return Ok(Jv::Null) };
    if !truthy(space.as_ref()) {
        return Ok(Jv::Null);
    }
    let founder = match g("founderId")? {
        None | Some(Jv::Null) => me.clone(),
        Some(f) => f,
    };
    let on_founder = founder.strict_eq(&me);
    let sibling = if on_founder {
        None
    } else {
        let p = r.step_text("sibling", vec![arg_text(space.as_ref()), arg_text(Some(&founder)), arg_text(g("founderDevices")?.as_ref())])?;
        match p.truthy() {
            true => Some(p),
            false => return Ok(Jv::Null),
        }
    };
    let allow_touch = match g("allowTouch")? {
        None | Some(Jv::Null) => true,
        Some(v) => v.truthy(),
    };
    let Some(cert) = roles::cert_of(r, sibling.as_ref(), allow_touch, &me)? else { return Ok(Jv::Null) };
    let mut base = Jv::obj();
    base.set("space_id", space.clone().unwrap());
    base.set("founder_id", founder.clone());
    base.set("died_at", match g("now")? {
        Some(n @ Jv::Num(_)) => n,
        _ => Jv::Num(r.at),
    });
    let base = Jv::Obj(base);
    let Some(sig) = roles::sign(r, &canonical(Some(&base))?, &me)? else { return Ok(Jv::Null) };
    let mut out = Jv::obj();
    out.set("v", Jv::Num(1.0));
    for (k, v) in base.spread().iter() {
        out.set(k, v.clone());
    }
    let identity = match &sibling {
        Some(p) => p.get("identityPublicKeyJwk").cloned().unwrap_or(Jv::Null),
        None => my_key,
    };
    out.set("founder_identity_public_key_jwk", identity);
    out.set("founder_account_key_jwk", acct);
    out.set("founder_account_key_cert", cert);
    out.set("account_signature", sig);
    let death = Jv::Obj(out);
    // From the other device the parts come from two places: checked before anything goes out.
    if !on_founder {
        let mut ex = Jv::obj();
        ex.set("spaceId", space.unwrap());
        ex.set("founderId", founder);
        if !verify(r, Some(&death), Some(&Jv::Obj(ex)))? {
            return Ok(Jv::Null);
        }
    }
    Ok(death)
}

/// `verifySpaceDeath(death, expected)`.
pub(super) fn verify(r: &mut Run, death: Option<&Jv>, expected: Option<&Jv>) -> S<bool> {
    let Some(d) = death.filter(|x| x.truthy()) else { return Ok(false) };
    let f = |k: &str| opt(Some(d), k);
    if !same(f("v")?.as_ref(), Some(&Jv::Num(1.0))) {
        return Ok(false);
    }
    let (space, founder) = (dot(expected, "spaceId")?, dot(expected, "founderId")?);
    if !truthy(space.as_ref()) || !truthy(founder.as_ref()) {
        return Ok(false);
    }
    if !same(f("space_id")?.as_ref(), space.as_ref()) || !same(f("founder_id")?.as_ref(), founder.as_ref()) {
        return Ok(false);
    }
    if !matches!(f("died_at")?, Some(Jv::Num(n)) if n.is_finite()) {
        return Ok(false);
    }
    let payload = canonical(Some(d))?;
    Ok(r.chain(f("founder_id")?.as_ref(), f("founder_identity_public_key_jwk")?, f("founder_account_key_jwk")?, f("founder_account_key_cert")?, &payload, f("account_signature")?))
}

// ── the book ────────────────────────────────────────────────────────────────

/// The book as read: the whole records, the rows that gave none, the unreadable books.
pub(super) struct Book {
    pub(super) records: JsObject<Jv>,
    broken: JsObject<Jv>,
    damaged: Vec<Jv>,
}

fn nonempty_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if !s.is_empty())
}

/// `isDeathShape(value)`.
fn is_shape(v: Option<&Jv>) -> bool {
    let Some(d @ Jv::Obj(_)) = v else { return false };
    d.get("v").is_some_and(|x| x.strict_eq(&Jv::Num(1.0)))
        && nonempty_str(d.get("space_id"))
        && nonempty_str(d.get("founder_id"))
        && matches!(d.get("died_at"), Some(Jv::Num(n)) if n.is_finite())
        && nonempty_str(d.get("account_signature"))
}

/// `parseBook(raw)`: a record rebuilt from the fields it may carry.
fn parse(raw: Option<String>) -> Book {
    let mut book = Book { records: JsObject::new(), broken: JsObject::new(), damaged: Vec::new() };
    let Some(raw) = raw.filter(|r| !r.is_empty()) else { return book };
    let own = LAST_WRITTEN.with(|l| l.borrow().as_deref() == Some(raw.as_str()));
    let Some(Jv::Obj(all)) = pjs::parse_stored(&raw) else {
        book.damaged.push(Jv::Str(u16s(&raw)));
        return book;
    };
    for (space, rec) in all.iter() {
        if space.is_empty() {
            continue;
        }
        if space == DAMAGED_FIELD {
            if let Jv::Arr(list) = rec {
                for d in list {
                    if nonempty_str(Some(d)) {
                        book.damaged.push(d.clone());
                    }
                }
            }
            continue;
        }
        let death = match rec {
            Jv::Obj(_) | Jv::Arr(_) => rec.get("death"),
            _ => None,
        };
        if !is_shape(death) || !death.and_then(|d| d.get("space_id")).is_some_and(|s| s.is_str(space)) {
            book.broken.set(space, rec.clone());
            continue;
        }
        // The fields it may carry: in the order they stand when this is the
        // text last written here (the web's read cache), else in the fixed
        // order the web rebuilds a record it reads anew.
        let mut o = Jv::obj();
        let Jv::Obj(stored) = rec else { unreachable!("a record with a death is an object") };
        let mut fields: Vec<(&str, &Jv)> = stored.iter().collect();
        if !own {
            let rank = |k: &str| FIELDS.iter().position(|f| *f == k).unwrap_or(FIELDS.len());
            fields.sort_by_key(|(k, _)| rank(k));
        }
        for (k, v) in fields {
            match (k, v) {
                ("death", d) => o.set("death", d.clone()),
                ("forwardedAt", f @ Jv::Str(_)) => o.set("forwardedAt", f.clone()),
                ("pending", Jv::Arr(p)) => {
                    let mut ids: Vec<Jv> = Vec::new();
                    let mut seen = HashSet::new();
                    for id in p {
                        if nonempty_str(Some(id)) && seen.insert(id.text()) {
                            ids.push(id.clone());
                        }
                    }
                    if !ids.is_empty() {
                        o.set("pending", Jv::Arr(ids));
                    }
                }
                ("purgePending" | "closedHere" | "hidden", Jv::Bool(true)) => o.set(k, Jv::Bool(true)),
                ("closedName", Jv::Str(n)) => {
                    let t = pjs::trim(n);
                    if !t.is_empty() {
                        o.set("closedName", Jv::Str(t.into_iter().take(200).collect()));
                    }
                }
                ("listIndex", Jv::Num(i)) if i.is_finite() && i.fract() == 0.0 && *i >= 0.0 => o.set("listIndex", Jv::Num(*i)),
                _ => {}
            }
        }
        book.records.set(space, Jv::Obj(o));
    }
    book
}

pub(super) fn load(r: &Run) -> Book {
    parse(pjs::read(r.cx, &keys::AREGOLAND_SPACE_DEATHS))
}

/// The book's answer to the house sync and the leave: is this house dead here?
pub(super) fn is_dead_in(cx: &crate::viewmodel::Context, space: Option<&Jv>) -> bool {
    dead(&parse(pjs::read(cx, &keys::AREGOLAND_SPACE_DEATHS)), space)
}

/// `isSpaceDead(spaceId)`.
pub(super) fn dead(book: &Book, space: Option<&Jv>) -> bool {
    if !truthy(space) {
        return false;
    }
    let key = pjs::key_of(space);
    if book.records.contains(&key) || book.broken.contains(&key) || proto(space) {
        return true;
    }
    if book.damaged.is_empty() {
        return false;
    }
    let needle: Vec<u16> = u16s(&space.unwrap().text());
    book.damaged.iter().any(|d| d.as_str().is_some_and(|t| t.windows(needle.len().max(1)).any(|w| w == needle.as_slice())))
}

/// What a writer did: whether the book was written, whether a house died now.
#[derive(Default)]
pub(super) struct Wrote {
    pub(super) saved: bool,
    pub(super) died: bool,
}

/// `saveRecords(records)`: the broken rows not replaced first, then the
/// records, then the unreadable books. `false` = it lies nowhere.
fn save(r: &Run, book: &Book, records: JsObject<Jv>, w: &mut Wrote) -> bool {
    w.saved = true;
    let mut out = JsObject::new();
    for (id, rec) in book.broken.iter() {
        if !records.contains(id) {
            out.set(id, rec.clone());
        }
    }
    for (id, rec) in records.iter() {
        out.set(id, rec.clone());
    }
    if !book.damaged.is_empty() {
        out.set(DAMAGED_FIELD, Jv::Arr(book.damaged.clone()));
    }
    if r.write && !r.ask.needs() {
        let text = Jv::Obj(out).text();
        let ok = pjs::write(r.cx, &keys::AREGOLAND_SPACE_DEATHS, &text);
        if ok {
            LAST_WRITTEN.with(|l| *l.borrow_mut() = Some(text));
        }
        return ok;
    }
    true
}

/// A house id that names a member of `Object.prototype` (`constructor`,
/// `toString`, …): the web looks the id up in a plain object, finds the
/// prototype's member and reads it as a record — the house counts as dead, a
/// death of it is never recorded and its forward is still owed. The core
/// answers those questions the same; a writer does nothing for such an id
/// (the web would write a row that reads back broken, i.e. dead as well).
fn proto(space: Option<&Jv>) -> bool {
    truthy(space) && pjs::has_in(&Jv::Obj(JsObject::new()), &pjs::key_of(space)).unwrap_or(false)
}

pub(super) fn rec_of(book: &Book, space: Option<&Jv>) -> Option<Jv> {
    if !truthy(space) {
        return None;
    }
    book.records.get(&pjs::key_of(space)).cloned()
}

fn with(book: &Book, space: Option<&Jv>, rec: Jv) -> JsObject<Jv> {
    let mut all = book.records.clone();
    all.set(&pjs::key_of(space), rec);
    all
}

pub(super) fn list_of(v: Option<&Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

/// `recipients.length` truthy.
fn has_length(v: Option<&Jv>) -> S<bool> {
    Ok(truthy(dot(v, "length")?.as_ref()))
}

/// `recordSpaceDeath(death)`.
pub(super) fn record(r: &Run, death: Option<&Jv>, w: &mut Wrote) -> bool {
    if !is_shape(death) {
        return false;
    }
    let death = death.unwrap();
    let space = death.get("space_id").cloned();
    let book = load(r);
    if rec_of(&book, space.as_ref()).is_some() || proto(space.as_ref()) {
        return false;
    }
    let mut rec = Jv::obj();
    rec.set("death", death.clone());
    let all = with(&book, space.as_ref(), Jv::Obj(rec));
    if !save(r, &book, all, w) {
        return false;
    }
    w.died = true;
    true
}

/// `markDeathForwarded(spaceId, nowIso)`.
pub(super) fn mark_forwarded(r: &Run, space: Option<&Jv>, now_iso: Option<Jv>, w: &mut Wrote) {
    let book = load(r);
    let Some(rec) = rec_of(&book, space) else { return };
    if truthy(rec.get("forwardedAt")) {
        return;
    }
    let mut o = rec.spread();
    o.set("forwardedAt", match now_iso {
        None | Some(Jv::Null) => iso_of(r.at),
        Some(v) => v,
    });
    save(r, &book, with(&book, space, Jv::Obj(o)), w);
}

/// `setDeathPending(spaceId, recipients)`: the union, never me-less junk or `aregoland`.
pub(super) fn set_pending(r: &Run, space: Option<&Jv>, recipients: Option<&Jv>, w: &mut Wrote) -> S<()> {
    if !truthy(space) || !has_length(recipients)? {
        return Ok(());
    }
    let book = load(r);
    let Some(rec) = rec_of(&book, space) else { return Ok(()) };
    let before = list_of(rec.get("pending"));
    let mut next = before.clone();
    // `new Set(...)`: a set, not a scan per id.
    let mut seen: HashSet<String> = next.iter().map(Jv::text).collect();
    for id in super::sync::members::iterate(recipients.unwrap())? {
        if !nonempty_str(Some(&id)) || id.is_str("aregoland") {
            continue;
        }
        if seen.insert(id.text()) {
            next.push(id);
        }
    }
    if next.len() == before.len() {
        return Ok(());
    }
    let mut o = rec.spread();
    o.set("pending", Jv::Arr(next));
    save(r, &book, with(&book, space, Jv::Obj(o)), w);
    Ok(())
}

/// `clearDeathPending(spaceId, recipients)`: only with a received acknowledgement.
pub(super) fn clear_pending(r: &Run, space: Option<&Jv>, recipients: Option<&Jv>, w: &mut Wrote) -> S<()> {
    if !truthy(space) || !has_length(recipients)? {
        return Ok(());
    }
    let book = load(r);
    let Some(rec) = rec_of(&book, space) else { return Ok(()) };
    let pending = list_of(rec.get("pending"));
    if pending.is_empty() {
        return Ok(());
    }
    let gone: HashSet<String> = super::sync::members::iterate(recipients.unwrap())?.iter().filter(|g| matches!(g, Jv::Str(_))).map(Jv::text).collect();
    let left: Vec<Jv> = pending.iter().filter(|id| !gone.contains(&id.text())).cloned().collect();
    if left.len() == pending.len() {
        return Ok(());
    }
    let mut o = rec.spread();
    o.remove("pending");
    if !left.is_empty() {
        o.set("pending", Jv::Arr(left));
    }
    save(r, &book, with(&book, space, Jv::Obj(o)), w);
    Ok(())
}

/// `deathWaiting()` (7387): every device some outbox waits for, in the book's
/// order, with the earliest moment it went into one (`forwardedAt`, ms).
fn waiting(book: &Book) -> Vec<(Jv, Option<f64>)> {
    let mut out: Vec<(Jv, Option<f64>)> = Vec::new();
    let mut at_of: std::collections::HashMap<String, usize> = Default::default();
    for (_, rec) in book.records.iter() {
        let since = match rec.get("forwardedAt") {
            Some(Jv::Str(t)) => crate::transport::delivery::json::parse_iso(&String::from_utf16_lossy(t)),
            _ => None,
        };
        for id in list_of(rec.get("pending")) {
            match at_of.get(&id.text()) {
                Some(&i) => {
                    let held = &mut out[i].1;
                    *held = match (*held, since) {
                        (Some(a), Some(b)) => Some(a.min(b)),
                        (a, b) => a.or(b),
                    };
                }
                None => {
                    at_of.insert(id.text(), out.len());
                    out.push((id, since));
                }
            }
        }
    }
    out
}

/// `endDeathDeliveries(devices)` (7387): these devices leave every outbox.
/// Answers how many deliveries ended.
fn end_deliveries(r: &Run, devices: Option<&Jv>, w: &mut Wrote) -> f64 {
    let gone: HashSet<String> = list_of(devices).iter().filter(|d| nonempty_str(Some(d))).map(Jv::text).collect();
    let book = load(r);
    let (mut all, mut ended) = (book.records.clone(), 0usize);
    for (space, rec) in book.records.iter() {
        let pending = list_of(rec.get("pending"));
        let left: Vec<Jv> = pending.iter().filter(|id| !gone.contains(&id.text())).cloned().collect();
        if left.len() == pending.len() {
            continue;
        }
        ended += pending.len() - left.len();
        let mut o = rec.spread();
        o.remove("pending");
        if !left.is_empty() {
            o.set("pending", Jv::Arr(left));
        }
        all.set(space, Jv::Obj(o));
    }
    if ended == 0 || !save(r, &book, all, w) {
        return 0.0;
    }
    ended as f64
}

/// A flag of a record set (`setPurgePending`, `hideClosingSpace`) or dropped (`clearPurgePending`).
fn flag(r: &Run, space: Option<&Jv>, name: &str, on: bool, w: &mut Wrote) {
    let book = load(r);
    let Some(rec) = rec_of(&book, space) else { return };
    let set = truthy(rec.get(name));
    if set == on {
        return;
    }
    let mut o = rec.spread();
    if on {
        o.set(name, Jv::Bool(true));
    } else {
        o.remove(name);
    }
    save(r, &book, with(&book, space, Jv::Obj(o)), w);
}

/// `rememberClosedSpace(spaceId, name, listIndex)`.
fn remember_closed(r: &Run, space: Option<&Jv>, name: Option<&Jv>, index: Option<&Jv>, w: &mut Wrote) -> S<()> {
    let book = load(r);
    let Some(rec) = rec_of(&book, space) else { return Ok(()) };
    let mut o = rec.spread();
    o.set("closedHere", Jv::Bool(true));
    let Some(Jv::Str(n)) = name else { return Err(pjs::type_err().into()) };
    let t = pjs::trim(n);
    if !t.is_empty() {
        o.set("closedName", Jv::Str(t.into_iter().take(200).collect()));
    }
    if let Some(Jv::Num(i)) = index {
        if i.is_finite() && i.fract() == 0.0 && *i >= 0.0 {
            o.set("listIndex", Jv::Num(*i));
        }
    }
    save(r, &book, with(&book, space, Jv::Obj(o)), w);
    Ok(())
}

/// `closingSpaces(myDeviceId)`: the closes made here that are not over yet.
fn closing(r: &mut Run, me: Option<&Jv>) -> Jv {
    if !truthy(me) {
        return Jv::Arr(Vec::new());
    }
    let book = load(r);
    let mut out = Vec::new();
    for (space, rec) in book.records.iter() {
        let id = Jv::Str(u16s(space));
        let mine = match r.ask.rule("hausDeviceId", vec![arg_text(Some(&id))]) {
            Some(serde_json::Value::String(s)) => Jv::Str(u16s(&s)),
            _ => me.unwrap().clone(),
        };
        let founder = rec.get("death").and_then(|d| d.get("founder_id"));
        let here = rec.get("closedHere").is_some_and(|x| x.strict_eq(&Jv::Bool(true)));
        if (!founder.is_some_and(|f| f.strict_eq(&mine)) && !here) || truthy(rec.get("hidden")) {
            continue;
        }
        let delivering = !list_of(rec.get("pending")).is_empty();
        let owed = rec.get("purgePending").is_some_and(|x| x.strict_eq(&Jv::Bool(true)));
        if !delivering && !owed {
            continue;
        }
        let mut o = Jv::obj();
        o.set("spaceId", id);
        o.set("name", rec.get("closedName").cloned().unwrap_or(Jv::Null));
        o.set("listIndex", rec.get("listIndex").cloned().unwrap_or(Jv::Null));
        o.set("delivering", Jv::Bool(delivering));
        o.set("teardownOwed", Jv::Bool(owed));
        out.push(Jv::Obj(o));
    }
    Jv::Arr(out)
}

fn wrote(ret: Jv, w: Wrote) -> Jv {
    let mut o = Jv::obj();
    o.set("ret", ret);
    o.set("saved", Jv::Bool(w.saved));
    o.set("died", Jv::Bool(w.died));
    Jv::Obj(o)
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let mut w = Wrote::default();
    Ok(Some(match op {
        "spaceDeathCanonical" => Jv::Str(canonical(a("d")?.as_ref())?),
        "createSpaceDeath" => create(r, a("args")?.as_ref())?,
        "verifySpaceDeath" => {
            let (d, e) = (a("death")?, a("expected")?);
            Jv::Bool(verify(r, d.as_ref(), e.as_ref())?)
        }
        "isSpaceDead" => Jv::Bool(dead(&load(r), a("spaceId")?.as_ref())),
        "listSpaceDeaths" => Jv::Arr(load(r).records.iter().filter_map(|(_, rec)| rec.get("death").filter(|d| d.truthy()).cloned()).collect()),
        "getSpaceDeath" => rec_of(&load(r), a("spaceId")?.as_ref()).and_then(|rec| rec.get("death").cloned()).unwrap_or(Jv::Null),
        "needsDeathForward" => {
            let s = a("spaceId")?;
            let book = load(r);
            Jv::Bool(match rec_of(&book, s.as_ref()) {
                Some(rec) => !truthy(rec.get("forwardedAt")),
                None => proto(s.as_ref()),
            })
        }
        "getDeathPending" => Jv::Arr(rec_of(&load(r), a("spaceId")?.as_ref()).map(|rec| list_of(rec.get("pending"))).unwrap_or_default()),
        "pendingDeathDeliveries" => Jv::Arr(
            load(r)
                .records
                .iter()
                .filter_map(|(space, rec)| {
                    let p = list_of(rec.get("pending"));
                    (!p.is_empty()).then(|| {
                        let mut o = Jv::obj();
                        o.set("spaceId", Jv::Str(u16s(space)));
                        o.set("death", rec.get("death").cloned().unwrap_or(Jv::Null));
                        o.set("pending", Jv::Arr(p));
                        Jv::Obj(o)
                    })
                })
                .collect(),
        ),
        "hasPendingSpaceDeaths" => Jv::Bool(load(r).records.iter().any(|(_, rec)| !list_of(rec.get("pending")).is_empty())),
        "pendingSpacePurges" => Jv::Arr(
            load(r).records.iter().filter(|(_, rec)| rec.get("purgePending").is_some_and(|x| x.strict_eq(&Jv::Bool(true)))).map(|(s, _)| Jv::Str(u16s(s))).collect(),
        ),
        "hasPendingSpacePurges" => Jv::Bool(load(r).records.iter().any(|(_, rec)| rec.get("purgePending").is_some_and(|x| x.strict_eq(&Jv::Bool(true))))),
        "isClosedHere" => Jv::Bool(rec_of(&load(r), a("spaceId")?.as_ref()).is_some_and(|rec| rec.get("closedHere").is_some_and(|x| x.strict_eq(&Jv::Bool(true))))),
        "closingSpaces" => {
            let me = a("myDeviceId")?;
            closing(r, me.as_ref())
        }
        "deathWaiting" => Jv::Arr(
            waiting(&load(r))
                .into_iter()
                .map(|(peer, since)| {
                    let mut o = Jv::obj();
                    o.set("peer", peer);
                    o.set("waited", since.map_or(Jv::Null, Jv::Num));
                    Jv::Obj(o)
                })
                .collect(),
        ),
        "endDeathDeliveries" => {
            let d = a("devices")?;
            let n = end_deliveries(r, d.as_ref(), &mut w);
            wrote(Jv::Num(n), w)
        }
        "recordSpaceDeath" => {
            let d = a("death")?;
            let ok = record(r, d.as_ref(), &mut w);
            wrote(Jv::Bool(ok), w)
        }
        "markDeathForwarded" => {
            let (s, t) = (a("spaceId")?, a("nowIso")?);
            mark_forwarded(r, s.as_ref(), t, &mut w);
            wrote(Jv::Null, w)
        }
        "setDeathPending" => {
            let (s, l) = (a("spaceId")?, a("recipients")?);
            set_pending(r, s.as_ref(), l.as_ref(), &mut w)?;
            wrote(Jv::Null, w)
        }
        "clearDeathPending" => {
            let (s, l) = (a("spaceId")?, a("recipients")?);
            clear_pending(r, s.as_ref(), l.as_ref(), &mut w)?;
            wrote(Jv::Null, w)
        }
        "setPurgePending" => {
            flag(r, a("spaceId")?.as_ref(), "purgePending", true, &mut w);
            wrote(Jv::Null, w)
        }
        "clearPurgePending" => {
            flag(r, a("spaceId")?.as_ref(), "purgePending", false, &mut w);
            wrote(Jv::Null, w)
        }
        "hideClosingSpace" => {
            flag(r, a("spaceId")?.as_ref(), "hidden", true, &mut w);
            wrote(Jv::Null, w)
        }
        "rememberClosedSpace" => {
            let (s, n, i) = (a("spaceId")?, a("name")?, a("listIndex")?);
            remember_closed(r, s.as_ref(), n.as_ref(), i.as_ref(), &mut w)?;
            wrote(Jv::Null, w)
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}
