//! House chat records, slice b (card 6 6.141 part 7b, 4014b) — the record and
//! wire rules of `space-chats.ts`.
//!
//! * **The history** `aregoland_space_chats` — one blob for every channel. A
//!   blob that is no JSON object is read as empty; before a write starts a
//!   fresh one, the unreadable blob is moved aside to
//!   `aregoland_space_chats_unreadable` — and if that copy does not fit,
//!   nothing is written. A message is the same message by its signature bytes
//!   when it carries a checked signature (`sig` with its key), else by its id
//!   (1175a replay bar): what stands is not stored twice. A channel keeps its
//!   newest 500; a full store keeps the largest newest rest of THIS channel
//!   that still fits (halving), never another channel's. A finished chunked
//!   file attaches its media id by message id (the own history).
//! * **The wire** (the channel invariant, both ways): the wire form is the
//!   allowlist `WIRE_FIELDS`, in its order — nothing else travels, nothing
//!   else comes in; a message from outside needs a text id, the channel of the
//!   room it came from exactly, `sig2` a text or absent, a sealed block of at
//!   most 90 MB and everything else at most 64 KB. Outgoing, `text` and
//!   `authorName` are emptied (they travel sealed); what is sealed is the
//!   payload `extractPayload` names (the sent form). The two canonical forms
//!   the signatures cover and the signature payload are built here; hashing
//!   and signing stay on the web.
//! * **A long text** (7344) goes out as several posts, each small enough for
//!   every receiver, also one with an older app.
//! * **The history** stands in the order written, whichever way and however
//!   late a post came (7197aw); each save puts it right.
//! * **The decrypted payload** is checked field by field — rejected, never
//!   coerced (a coerced field changes the hash the signature is judged by) —
//!   and fills the message; the sentence of a refusal is the web's.
//! * **The second signature's rule** (2957g): absent only on a message
//!   written before 20.10.2026 (its time asked of the web as `dateParse` when
//!   it is not in ISO form).
//! * **The back-fill plan**: another channel's entry is left out; media
//!   bytes are fetched back except for a chunked file; sealed for the house's
//!   MLS group, with my own key for my message, else with its author's.
//! * **The pending buffer** `aregoland_space_chat_pending_decrypt` (829): who
//!   may be parked before the key check (no outsider, a role among the
//!   channel's writers; a signed message then has its key checked on the
//!   web); one entry per id with its local time; three days; 512 KiB over all
//!   channels, the oldest out first — one alone over the budget is never
//!   taken in and pushes nothing out; removed with its count (the claim of a
//!   retry run).
//!
//! Signing, hashing, sealing and opening, the media store, the events and the
//! storage notices stay on the web.

use super::js;
use super::roles::{Run, S};
use super::sync::members::{dot, truthy};
use crate::cards::cooking::jsx::{v8_sort, Lit};
use crate::cards::dashboard::{place_local, read_local, write_local, Placed};
use crate::cards::people::js::{includes, number, type_err};
use crate::doors::keys;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 29] = [
    "splitPostText", "toWireForm", "acceptIncomingWire", "fitsStoredBudget", "stripPlaintextContent", "spaceChatMessageKey", "isUnsignedMessage",
    "applyDecryptedContent", "canonicalContentV1", "canonicalContentV2", "extractPayload", "signaturePayload", "sig2Check",
    "backfillPlan", "pendingAdmissionFrom", "loadSpaceChatMessages", "loadAllSpaceChatMessages", "isSpaceChatMessageStored",
    "findSpaceChatMessage", "loadPendingDecrypt", "saveSpaceChatRecord", "attachSpaceChatMediaRecord", "addPendingDecryptRecord",
    "purgeExpiredPendingDecrypt", "removePendingDecrypt",
    // 5201h: the rejected marks, the signature's verdict order, the decrypt classes.
    "rejectedMarks", "verifyNext", "decryptKey", "decryptOutcome",
];
pub const WRITERS: [&str; 5] = ["saveSpaceChatRecord", "attachSpaceChatMediaRecord", "addPendingDecryptRecord", "purgeExpiredPendingDecrypt", "removePendingDecrypt"];

/// The only fields a house chat message carries over the relay, in this order.
pub const WIRE_FIELDS: [&str; 11] = ["id", "channelId", "authorId", "timestamp", "text", "authorName", "sig", "sig2", "senderPublicKeyJwk", "enc", "mls"];
/// The newest messages a channel keeps.
pub const HISTORY_KEEP: usize = 500;
/// Everything of a message but its sealed block.
pub const MAX_STORED_CHARS: usize = 64 * 1024;
/// The text of one post, as JSON units: what a receiver takes
/// (`MAX_STORED_CHARS`) less the keys, the names and a full list of mentions.
/// A longer text goes out as several posts (7344).
pub const POST_TEXT_CHARS: usize = 30_000;
/// The sealed block.
pub const MAX_SEALED_CHARS: usize = 90 * 1024 * 1024;
/// A decrypted short field, and the mentions.
const PAYLOAD_SHORT_MAX: usize = 1024;
const PAYLOAD_MENTIONS_MAX: usize = 500;
const PAYLOAD_TYPES: [&str; 4] = ["text", "image", "audio", "file"];
/// `Date.parse("2026-10-20T00:00:00.000Z")`: from then on `sig2` is required.
pub const SIG2_REQUIRED_FROM: f64 = 1_792_454_400_000.0;
/// The pending buffer over all channels, and how long an entry waits.
pub const PENDING_MAX_BYTES: usize = 512 * 1024;
pub const PENDING_MAX_AGE_MS: f64 = 3.0 * 24.0 * 60.0 * 60.0 * 1000.0;
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

/// `JSON.stringify(v).length`.
fn units(v: &Jv) -> usize {
    v.text().encode_utf16().count()
}

fn get(v: &Jv, k: &str) -> S<Option<Jv>> {
    Ok(dot(Some(v), k)?)
}

fn is_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(_)))
}

// ── the wire ────────────────────────────────────────────────────────────────

/// `toWireForm(msg)`: the wire fields, in the list's order.
fn wire_form(msg: &Jv) -> S<Jv> {
    let mut o = Lit::new();
    for f in WIRE_FIELDS {
        if let Some(v) = get(msg, f)? {
            o.set(f, Some(v));
        }
    }
    Ok(o.done())
}

/// `withoutSealedBlock(part, key)`.
fn without_sealed(part: &Jv, key: &str) -> Jv {
    match part {
        Jv::Obj(_) if is_str(part.get(key)) => {
            let mut o = Lit::new();
            o.spread(Some(part));
            o.set(key, Some(s("")));
            o.done()
        }
        _ => part.clone(),
    }
}

/// `storedChars(msg)`: everything but the sealed block.
fn stored_chars(msg: &Jv) -> S<usize> {
    let rest = Jv::Obj(js::rest(msg, &["enc", "mls", "fileData"]));
    let mut chars = units(&rest);
    if let Some(enc) = get(msg, "enc")?.filter(|v| v.truthy()) {
        chars += units(&without_sealed(&enc, "ct"));
    }
    if let Some(mls) = get(msg, "mls")?.filter(|v| v.truthy()) {
        chars += units(&without_sealed(&mls, "msg"));
    }
    Ok(chars)
}

/// `sealedChars(msg)`: `msg.enc?.ct` and `msg.mls?.msg` when they are texts.
fn sealed_chars(msg: &Jv) -> S<usize> {
    let part = |k: &str, inner: &str| -> S<usize> {
        match get(msg, k)? {
            None | Some(Jv::Null) => Ok(0),
            Some(p) => Ok(match dot(Some(&p), inner)? {
                Some(Jv::Str(t)) => t.len(),
                _ => 0,
            }),
        }
    };
    Ok(part("enc", "ct")? + part("mls", "msg")?)
}

/// What `JSON.stringify` writes for the UTF-16 unit `u` (a lone surrogate counts as escaped).
fn json_units(t: &[u16], i: usize) -> usize {
    match t[i] {
        0x22 | 0x5c | 0x08 | 0x09 | 0x0a | 0x0c | 0x0d => 2,
        0..=0x1f => 6,
        0xd800..=0xdbff if t.get(i + 1).is_some_and(|n| (0xdc00..=0xdfff).contains(n)) => 1,
        0xdc00..=0xdfff if i > 0 && (0xd800..=0xdbff).contains(&t[i - 1]) => 1,
        0xd800..=0xdfff => 6,
        _ => 1,
    }
}

/// Whether a text may be cut before unit `i` without tearing one sign apart:
/// not inside a surrogate pair, not before a mark that belongs to the sign in
/// front of it, not around a joiner.
fn whole_sign(t: &[u16], i: usize) -> bool {
    let u = t[i];
    let mark = matches!(u, 0xdc00..=0xdfff | 0x0300..=0x036f | 0x200d | 0x20d0..=0x20ff | 0xfe00..=0xfe0f)
        // A skin tone: U+1F3FB to U+1F3FF.
        || (u == 0xd83c && matches!(t.get(i + 1), Some(0xdffb..=0xdfff)));
    !mark && t[i - 1] != 0x200d
}

/// `splitPostText(text)`: the text in the pieces that go out as one post each,
/// nothing lost: put together they are the text again. Cut behind the last
/// blank line, else line end, else word in the last quarter of a piece, else
/// between two signs.
fn split_text(t: &[u16]) -> Vec<U16> {
    let mut out = Vec::new();
    let mut from = 0;
    loop {
        let (mut end, mut room) = (from, POST_TEXT_CHARS);
        while end < t.len() {
            let n = json_units(t, end);
            if n > room {
                break;
            }
            room -= n;
            end += 1;
        }
        if end == t.len() {
            out.push(t[from..].to_vec());
            return out;
        }
        let low = from + (end - from) * 3 / 4;
        let last = |ok: &dyn Fn(usize) -> bool| (low + 1..=end).rev().find(|&i| ok(i));
        let cut = last(&|i| t[i - 1] == 0x0a && t[i - 2] == 0x0a)
            .or_else(|| last(&|i| t[i - 1] == 0x0a))
            .or_else(|| last(&|i| matches!(t[i - 1], 0x20 | 0x09 | 0x3000..=0x3002 | 0xff01 | 0xff1f)))
            .or_else(|| last(&|i| whole_sign(t, i)))
            .unwrap_or(end);
        out.push(t[from..cut].to_vec());
        from = cut;
    }
}

fn fits(msg: &Jv) -> S<bool> {
    Ok(stored_chars(msg)? <= MAX_STORED_CHARS)
}

/// `acceptIncomingWire(raw, channelId)`.
fn accept(raw: Option<&Jv>, channel: Option<&Jv>) -> S<Option<Jv>> {
    let Some(raw) = raw.filter(|v| v.truthy() && matches!(v, Jv::Obj(_) | Jv::Arr(_))) else { return Ok(Some(Jv::Null)) };
    let wire = wire_form(raw)?;
    if !is_str(wire.get("id")) {
        return Ok(Some(Jv::Null));
    }
    let bound = matches!((channel, wire.get("channelId")), (Some(c), Some(w)) if c.truthy() && c.strict_eq(w));
    if !bound {
        return Ok(Some(Jv::Null));
    }
    if wire.get("sig2").is_some_and(|v| !matches!(v, Jv::Str(_))) {
        return Ok(Some(Jv::Null));
    }
    if sealed_chars(&wire)? > MAX_SEALED_CHARS || !fits(&wire)? {
        return Ok(Some(Jv::Null));
    }
    Ok(Some(wire))
}

/// `stripPlaintextContent(msg)`: the wire form, `text` and `authorName` emptied.
fn strip(msg: &Jv) -> S<Jv> {
    let mut o = Lit::new();
    o.spread(Some(&wire_form(msg)?));
    o.set("text", Some(s(""))).set("authorName", Some(s("")));
    Ok(o.done())
}

/// `isUnsignedMessage(msg)`.
fn unsigned(msg: &Jv) -> S<bool> {
    Ok(!truthy(get(msg, "sig")?.as_ref()) || !truthy(get(msg, "senderPublicKeyJwk")?.as_ref()))
}

/// `spaceChatMessageKey(msg)`: the signature bytes of a checked signature, else the id.
fn message_key(msg: &Jv) -> S<U16> {
    if !unsigned(msg)? {
        if let Some(Jv::Str(sig)) = get(msg, "sig")? {
            let mut k = u16s("s:");
            k.extend(sig);
            return Ok(k);
        }
    }
    let mut k = u16s("i:");
    k.extend(js::string_of(get(msg, "id")?.as_ref()));
    Ok(k)
}

/// `containsMessage(list, msg)`.
fn contains(list: &[Jv], msg: &Jv) -> S<bool> {
    let key = message_key(msg)?;
    for m in list {
        if message_key(m)? == key {
            return Ok(true);
        }
    }
    Ok(false)
}

// ── the canonical forms and the payload ─────────────────────────────────────

fn or_text(v: Option<Jv>, d: &str) -> Jv {
    match v {
        None | Some(Jv::Null) => s(d),
        Some(v) => v,
    }
}

/// `canonicalContentFields(msg)`.
fn content(msg: &Jv) -> S<Lit> {
    let mut c = Lit::new();
    c.set("text", Some(or_text(get(msg, "text")?, "")))
        .set("type", Some(or_text(get(msg, "type")?, "text")))
        .set("fileData", Some(or_text(get(msg, "fileData")?, "")))
        .set("fileName", Some(or_text(get(msg, "fileName")?, "")))
        .set("fileMime", Some(or_text(get(msg, "fileMime")?, "")));
    let mentions = get(msg, "mentions")?;
    if truthy(mentions.as_ref()) && number(dot(mentions.as_ref(), "length")?.as_ref()) > 0.0 {
        c.set("mentions", mentions);
    }
    for k in ["relatedTaskId", "relatedTaskTitle"] {
        let v = get(msg, k)?;
        if truthy(v.as_ref()) {
            c.set(k, v);
        }
    }
    let hash = get(msg, "fileHash")?;
    if truthy(hash.as_ref()) {
        c.set("fileHash", hash);
        c.set("fileSize", Some(match get(msg, "fileSize")? {
            None | Some(Jv::Null) => Jv::Num(0.0),
            Some(v) => v,
        }));
    }
    Ok(c)
}

fn canonical_v1(msg: &Jv) -> S<Jv> {
    Ok(Jv::Str(u16s(&content(msg)?.done().text())))
}

fn canonical_v2(msg: &Jv) -> S<Jv> {
    let mut o = Lit::new();
    o.set("v", Some(Jv::Num(2.0)));
    o.spread(Some(&content(msg)?.done()));
    o.set("authorName", Some(or_text(get(msg, "authorName")?, "")));
    Ok(Jv::Str(u16s(&o.done().text())))
}

fn signature_payload(args: Option<&Jv>) -> S<Jv> {
    let mut o = Lit::new();
    for k in ["senderDeviceId", "channelId", "timestamp", "contentHash"] {
        o.set(k, dot(args, k)?);
    }
    Ok(Jv::Str(u16s(&o.done().text())))
}

/// `extractPayload(msg)`: what is sealed under the sender key.
fn extract(msg: &Jv) -> S<Jv> {
    let mut o = Lit::new();
    o.set("text", Some(or_text(get(msg, "text")?, "")));
    for k in ["authorName", "type", "fileData", "fileName", "fileMime", "fileHash", "fileSize", "mentions", "relatedTaskId", "relatedTaskTitle"] {
        o.set(k, get(msg, k)?);
    }
    Ok(o.done())
}

/// A refused payload: its sentence, as `SpaceChatPayloadInvalidError` reads it.
struct Invalid(String);

fn nullish(v: &Option<Jv>) -> bool {
    matches!(v, None | Some(Jv::Null))
}

/// `optString(value, max, field)`.
fn opt_string(v: Option<Jv>, max: usize, field: &str) -> Result<Option<Jv>, Invalid> {
    match v {
        None | Some(Jv::Null) => Ok(None),
        Some(Jv::Str(t)) if t.len() > max => Err(Invalid(format!("{field} too long"))),
        Some(Jv::Str(t)) => Ok(Some(Jv::Str(t))),
        Some(_) => Err(Invalid(format!("{field} is not a string"))),
    }
}

/// `validatePayload(raw)`: the payload's fields, or why not.
fn validate(raw: Option<&Jv>) -> Result<Lit, Invalid> {
    let Some(p @ Jv::Obj(_)) = raw else { return Err(Invalid("payload is not an object".into())) };
    let f = |k: &str| p.get(k).cloned();
    let ty = f("type");
    if !nullish(&ty) && !PAYLOAD_TYPES.iter().any(|t| matches!(&ty, Some(Jv::Str(x)) if *x == u16s(t))) {
        return Err(Invalid("unknown type".into()));
    }
    let size = f("fileSize");
    let byte_count = matches!(size, Some(Jv::Num(n)) if n.fract() == 0.0 && n.abs() <= MAX_SAFE && n >= 0.0);
    if !nullish(&size) && !byte_count {
        return Err(Invalid("fileSize is not a byte count".into()));
    }
    let mut mentions = None;
    let m = f("mentions");
    if !nullish(&m) {
        let Some(Jv::Arr(list)) = m else { return Err(Invalid("mentions is not a bounded list".into())) };
        if list.len() > PAYLOAD_MENTIONS_MAX {
            return Err(Invalid("mentions is not a bounded list".into()));
        }
        let mut out = Vec::with_capacity(list.len());
        for x in list {
            out.push(opt_string(Some(x), PAYLOAD_SHORT_MAX, "mention")?.unwrap_or_else(|| s("")));
        }
        mentions = Some(Jv::Arr(out));
    }
    let hash = opt_string(f("fileHash"), 256, "fileHash")?;
    if truthy(hash.as_ref()) && !matches!(size, Some(Jv::Num(_))) {
        return Err(Invalid("fileHash without fileSize".into()));
    }
    let mut o = Lit::new();
    o.set("text", Some(opt_string(f("text"), usize::MAX, "text")?.unwrap_or_else(|| s(""))));
    o.set("authorName", opt_string(f("authorName"), PAYLOAD_SHORT_MAX, "authorName")?);
    o.set("type", ty.filter(|v| !matches!(v, Jv::Null)));
    o.set("fileData", opt_string(f("fileData"), usize::MAX, "fileData")?);
    o.set("fileName", opt_string(f("fileName"), PAYLOAD_SHORT_MAX, "fileName")?);
    o.set("fileMime", opt_string(f("fileMime"), PAYLOAD_SHORT_MAX, "fileMime")?);
    o.set("fileHash", hash);
    o.set("fileSize", size.filter(|v| matches!(v, Jv::Num(_))));
    o.set("mentions", mentions);
    o.set("relatedTaskId", opt_string(f("relatedTaskId"), PAYLOAD_SHORT_MAX, "relatedTaskId")?);
    o.set("relatedTaskTitle", opt_string(f("relatedTaskTitle"), PAYLOAD_SHORT_MAX, "relatedTaskTitle")?);
    Ok(o)
}

/// `applyDecryptedContent(msg, payload)`: `{msg}`, or `{invalid: reason}` for the web to throw.
fn apply(msg: Option<&Jv>, raw: Option<&Jv>) -> S<Jv> {
    let p = match validate(raw) {
        Ok(p) => p.done(),
        Err(Invalid(why)) => {
            let mut o = Lit::new();
            // The reason only: `SpaceChatPayloadInvalidError` writes its sentence around it.
            o.set("invalid", Some(s(&why)));
            return Ok(o.done());
        }
    };
    let f = |k: &str| p.get(k).cloned();
    let mut o = Lit::new();
    o.spread(msg);
    o.set("text", Some(or_text(f("text"), "")));
    let name = match f("authorName") {
        None | Some(Jv::Null) => dot(msg, "authorName")?,
        v => v,
    };
    o.set("authorName", Some(if is_str(name.as_ref()) { name.unwrap() } else { s("") }));
    let ty = match f("type") {
        None | Some(Jv::Null) => dot(msg, "type")?,
        v => v,
    };
    o.set("type", ty);
    for k in ["fileData", "fileName", "fileMime", "fileHash", "fileSize", "mentions", "relatedTaskId", "relatedTaskTitle"] {
        o.set(k, f(k));
    }
    let mut out = Lit::new();
    out.set("msg", Some(o.done()));
    Ok(out.done())
}

/// `sig2Check(msg)`.
fn sig2_check(r: &mut Run, msg: &Jv) -> S<Jv> {
    Ok(s(match get(msg, "sig2")? {
        None => {
            let ts = js::string_of(get(msg, "timestamp")?.as_ref());
            match r.ask.date_parse(&ts) {
                Some(at) if at.is_finite() && at < SIG2_REQUIRED_FROM => "ok",
                _ => "invalid",
            }
        }
        Some(Jv::Str(_)) => "verify",
        Some(_) => "invalid",
    }))
}

/// `backfillPlan(msg, channelId, ownDeviceId, mls)`.
fn backfill(msg: &Jv, channel: Option<&Jv>, own: Option<&Jv>, mls: Option<&Jv>) -> S<Jv> {
    let ch = get(msg, "channelId")?;
    let same = match (ch.as_ref(), channel) {
        (None, None) => true,
        (Some(a), Some(b)) => a.strict_eq(b),
        _ => false,
    };
    if !same {
        return Ok(Jv::Null);
    }
    let key = if truthy(mls) {
        "mls"
    } else if truthy(own) && matches!((get(msg, "authorId")?, own), (Some(a), Some(b)) if a.strict_eq(b)) {
        "own"
    } else {
        "received"
    };
    let mut o = Lit::new();
    o.set("inline", Some(Jv::Bool(!truthy(get(msg, "fileHash")?.as_ref())))).set("key", Some(s(key)));
    Ok(o.done())
}

/// `pendingAdmissionFrom(msg, outsider, authorRoles, channel)`.
fn admission(msg: &Jv, outsider: Option<&Jv>, roles: Option<&Jv>, channel: Option<&Jv>) -> S<Jv> {
    if truthy(outsider) {
        return Ok(s("not-member"));
    }
    let write = match dot(channel, "writeRoles")? {
        None | Some(Jv::Null) => Jv::Arr(Vec::new()),
        Some(v) => v,
    };
    let roles = roles.ok_or_else(type_err)?;
    let mut may = number(dot(Some(roles), "length")?.as_ref()) > 0.0 && number(dot(Some(&write), "length")?.as_ref()) > 0.0;
    if may {
        may = false;
        for r in super::sync::members::elements(Some(roles))? {
            if includes(&write, Some(r))? {
                may = true;
                break;
            }
        }
    }
    if !may {
        return Ok(s("not-writer"));
    }
    let signed = truthy(get(msg, "sig")?.as_ref()) && truthy(get(msg, "senderPublicKeyJwk")?.as_ref());
    Ok(s(if signed { "check-key" } else { "admit" }))
}

// ── the history ─────────────────────────────────────────────────────────────

/// `readAllChecked()`: the blob, and its text when it is unreadable.
fn read_all(r: &Run) -> (Jv, Option<String>) {
    let Some(raw) = read_local(r.cx, &keys::AREGOLAND_SPACE_CHATS) else { return (Jv::Obj(Jv::obj()), None) };
    match Jv::parse(&raw) {
        Some(v @ Jv::Obj(_)) => (v, None),
        _ => (Jv::Obj(Jv::obj()), Some(raw)),
    }
}

/// `readAllForWrite()`: an unreadable blob moved aside first, or `None`.
fn read_for_write(r: &Run) -> Option<Jv> {
    let (all, unreadable) = read_all(r);
    match unreadable {
        None => Some(all),
        Some(raw) => (place_local(r.cx, &keys::AREGOLAND_SPACE_CHATS_UNREADABLE, &raw) == Placed::Stored).then_some(all),
    }
}

/// `all[channelId]` as a list, `[]` for anything else.
fn channel_list(all: &Jv, ch: &str) -> Vec<Jv> {
    match all.get(ch) {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

fn key_text(v: Option<&Jv>) -> String {
    crate::jsv::jv::lossy(&js::string_of(v))
}

fn write_chats(r: &Run, all: &Jv) -> bool {
    write_local(r.cx, &keys::AREGOLAND_SPACE_CHATS, &all.text())
}

/// A stamp this far ahead of this device's clock is one the author's clock set wrong.
const AHEAD_MS: f64 = 120_000.0;

/// The history in the order written, not the order it came in: one post is held
/// back, another comes over the relay at once, so everybody read another order
/// (7197aw). A post without a readable time, or with one from the future, stays
/// behind the one it stands behind now: it holds no newer one above it. Of two
/// with the same time the one here first stays first.
fn in_order(msgs: Vec<Jv>, now: f64) -> S<Vec<Jv>> {
    let mut behind = f64::NEG_INFINITY;
    let mut keyed: Vec<(f64, Jv)> = Vec::with_capacity(msgs.len());
    for m in msgs {
        let at = match get(&m, "timestamp")? {
            Some(Jv::Str(t)) => crate::js::parse_iso(&crate::jsv::jv::lossy(&t)).map(|x| x as f64),
            _ => None,
        };
        if let Some(at) = at.filter(|at| *at <= now + AHEAD_MS) {
            behind = at;
        }
        keyed.push((behind, m));
    }
    keyed.sort_by(|a, b| a.0.total_cmp(&b.0));
    Ok(keyed.into_iter().map(|(_, m)| m).collect())
}

/// `saveSpaceChatRecord(channelId, stored)`.
fn save(r: &Run, ch: &str, stored: &Jv) -> S<Jv> {
    let Some(mut all) = read_for_write(r) else { return Ok(s("unsaved")) };
    let mut msgs = channel_list(&all, ch);
    if contains(&msgs, stored)? {
        return Ok(s("duplicate"));
    }
    msgs.push(stored.clone());
    let msgs = in_order(msgs, r.at)?;
    let capped: Vec<Jv> = msgs[msgs.len().saturating_sub(HISTORY_KEEP)..].to_vec();
    js::assign(&mut all, ch, Jv::Arr(capped.clone()))?;
    if write_chats(r, &all) {
        return Ok(s("stored"));
    }
    // The largest newest rest of this channel that still fits.
    let (mut lo, mut hi, mut kept) = (1i64, capped.len() as i64 - 1, 0i64);
    while lo <= hi {
        let mid = (lo + hi) / 2;
        js::assign(&mut all, ch, Jv::Arr(capped[capped.len() - mid as usize..].to_vec()))?;
        if write_chats(r, &all) {
            kept = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    Ok(s(if kept > 0 { "trimmed" } else { "unsaved" }))
}

/// `attachSpaceChatMediaRecord(channelId, msgId, mediaId)`.
fn attach(r: &Run, ch: &str, id: Option<&Jv>, media: Option<Jv>) -> S<Jv> {
    let Some(mut all) = read_for_write(r) else { return Ok(Jv::Bool(false)) };
    let Some(Jv::Arr(mut msgs)) = all.get(ch).cloned() else { return Ok(Jv::Bool(false)) };
    let mut at = None;
    for (i, m) in msgs.iter().enumerate() {
        if matches!((get(m, "id")?, id), (Some(a), Some(b)) if a.strict_eq(b)) || (get(m, "id")?.is_none() && id.is_none()) {
            at = Some(i);
            break;
        }
    }
    let Some(i) = at else { return Ok(Jv::Bool(false)) };
    let mut o = Lit::new();
    o.spread(Some(&msgs[i]));
    o.set("mediaId", media);
    msgs[i] = o.done();
    js::assign(&mut all, ch, Jv::Arr(msgs))?;
    Ok(Jv::Bool(write_chats(r, &all)))
}

/// `findSpaceChatMessage(channelId, msgId)`.
fn find(r: &Run, ch: &str, id: Option<&Jv>) -> S<Jv> {
    for m in channel_list(&read_all(r).0, ch) {
        let mid = get(&m, "id")?;
        let hit = match (mid.as_ref(), id) {
            (Some(a), Some(b)) => a.strict_eq(b),
            (None, None) => true,
            _ => false,
        };
        if hit {
            return Ok(m);
        }
    }
    Ok(Jv::Null)
}

// ── the pending buffer ──────────────────────────────────────────────────────

/// `readPendingDecrypt()`: lists of objects per channel, `{}` for anything else.
fn read_pending(r: &Run) -> Jv {
    let text = read_local(r.cx, &keys::AREGOLAND_SPACE_CHAT_PENDING_DECRYPT).unwrap_or_else(|| "{}".into());
    let mut out = Jv::Obj(Jv::obj());
    if let Some(Jv::Obj(parsed)) = Jv::parse(&text) {
        for (cid, list) in parsed.iter() {
            if let Jv::Arr(items) = list {
                let kept: Vec<Jv> = items.iter().filter(|m| m.truthy() && matches!(m, Jv::Obj(_) | Jv::Arr(_))).cloned().collect();
                let _ = js::assign(&mut out, cid, Jv::Arr(kept));
            }
        }
    }
    out
}

fn write_pending(r: &Run, all: &Jv) -> bool {
    write_local(r.cx, &keys::AREGOLAND_SPACE_CHAT_PENDING_DECRYPT, &all.text())
}

fn set_or_delete(all: &mut Jv, cid: &str, kept: Vec<Jv>) -> S<()> {
    if kept.is_empty() {
        js::delete(all, cid)?;
    } else {
        js::assign(all, cid, Jv::Arr(kept))?;
    }
    Ok(())
}

/// `prunePendingExpired(all, now)`: an entry without a time takes now. In
/// place — the buffer is up to 512 KiB, and every add reads it whole.
fn prune(all: &mut Jv, now: f64) {
    let Jv::Obj(o) = all else { return };
    let ids: Vec<String> = o.keys().map(String::from).collect();
    for cid in ids {
        let Some(Jv::Arr(list)) = o.get_mut(&cid) else { continue };
        list.retain_mut(|m| match m.get("_pendingAt") {
            None | Some(Jv::Null) => {
                // An array takes the member too, but JSON never shows it.
                if let Jv::Obj(e) = m {
                    e.set("_pendingAt", Jv::Num(now));
                }
                true
            }
            at => number(at) > now - PENDING_MAX_AGE_MS,
        });
        if list.is_empty() {
            o.remove(&cid);
        }
    }
}

/// `enforcePendingByteBudget(all)`: the oldest out first, until it fits.
fn enforce(all: &mut Jv, now: f64) {
    let Jv::Obj(o) = all else { return };
    // (channel's place, entry's place, `m._pendingAt ?? 0`, its bytes)
    let mut refs: Vec<(usize, usize, f64, usize)> = Vec::new();
    let mut total = 0usize;
    let ids: Vec<String> = o.keys().map(String::from).collect();
    for (c, cid) in ids.iter().enumerate() {
        let Some(Jv::Arr(list)) = o.get(cid) else { continue };
        for (idx, m) in list.iter().enumerate() {
            let bytes = units(m);
            total += bytes;
            // An array took `now` in the prune just before.
            let at = match m {
                Jv::Arr(_) => now,
                _ => match m.get("_pendingAt") {
                    None | Some(Jv::Null) => 0.0,
                    v => number(v),
                },
            };
            refs.push((c, idx, at, bytes));
        }
    }
    if total <= PENDING_MAX_BYTES {
        return;
    }
    // V8's sort over `(a, b) => a.at - b.at`, so equal times keep its order.
    let mut order: Vec<Jv> = (0..refs.len()).map(|i| Jv::Num(i as f64)).collect();
    let at = |v: &Jv| refs[number(Some(v)) as usize].2;
    v8_sort(&mut order, &mut |a, b| at(a) - at(b) < 0.0);
    let mut drop = std::collections::HashSet::new();
    for i in order {
        if total <= PENDING_MAX_BYTES {
            break;
        }
        let (c, idx, _, bytes) = refs[number(Some(&i)) as usize];
        drop.insert((c, idx));
        total -= bytes;
    }
    for (c, cid) in ids.iter().enumerate() {
        let Some(Jv::Arr(list)) = o.get_mut(cid) else { continue };
        let mut idx = 0;
        list.retain(|_| {
            let keep = !drop.contains(&(c, idx));
            idx += 1;
            keep
        });
        if list.is_empty() {
            o.remove(cid);
        }
    }
}

fn same_id(m: &Jv, id: &Option<Jv>) -> bool {
    match (m.get("id"), id) {
        (Some(a), Some(b)) => a.strict_eq(b),
        (None, None) => true,
        _ => false,
    }
}

/// `addPendingDecryptRecord(channelId, msg)`.
fn add_pending(r: &Run, ch: &str, msg: &Jv) -> S<Jv> {
    let answer = |held: bool, unsaved: bool| {
        let mut o = Lit::new();
        o.set("held", Some(Jv::Bool(held))).set("unsaved", Some(Jv::Bool(unsaved)));
        o.done()
    };
    let now = r.at;
    let mut all = read_pending(r);
    prune(&mut all, now);
    let mut c = Lit::new();
    c.spread(Some(msg));
    c.set("_pendingAt", Some(Jv::Num(now)));
    let candidate = c.done();
    if units(&candidate) > PENDING_MAX_BYTES {
        return Ok(answer(false, false));
    }
    let id = get(msg, "id")?;
    let mut list: Vec<Jv> = channel_list(&all, ch).into_iter().filter(|m| !same_id(m, &id)).collect();
    list.push(candidate);
    js::assign(&mut all, ch, Jv::Arr(list))?;
    // The entries' JSON sums to less than the blob's (it adds the keys and
    // commas): a blob inside the budget needs no walk over its entries.
    let mut text = all.text();
    if text.encode_utf16().count() > PENDING_MAX_BYTES {
        enforce(&mut all, now);
        text = all.text();
    }
    let held = channel_list(&all, ch).iter().any(|m| same_id(m, &id));
    if !write_local(r.cx, &keys::AREGOLAND_SPACE_CHAT_PENDING_DECRYPT, &text) {
        return Ok(answer(false, true));
    }
    Ok(answer(held, false))
}

/// `purgeExpiredPendingDecrypt()`: writes only when something changed.
fn purge(r: &Run) -> S<()> {
    let mut all = read_pending(r);
    let before = all.text();
    prune(&mut all, r.at);
    if all.text() != before {
        write_pending(r, &all);
    }
    Ok(())
}

/// `removePendingDecrypt(channelId, ids)`: how many it really took out.
fn remove_pending(r: &Run, ch: &str, ids: Option<&Jv>) -> S<Jv> {
    let set = match ids {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => js::iterate(v)?,
    };
    let mut all = read_pending(r);
    let list = channel_list(&all, ch);
    let before = list.len();
    let remaining: Vec<Jv> = list.into_iter().filter(|m| !m.get("id").is_some_and(|id| set.iter().any(|x| x.strict_eq(id)))).collect();
    let n = before - remaining.len();
    set_or_delete(&mut all, ch, remaining)?;
    write_pending(r, &all);
    Ok(Jv::Num(n as f64))
}


// ── 5201h: rejected copies, the verdict order, the decrypt classes ──────────

/// The seen set's mark of a rejected copy: `rejected:<id>` says a copy of
/// this id was rejected, `rejected:<id>:<fingerprint>` which one.
pub const REJECTED_MARK: &str = "rejected:";

fn rejected_marks(id: Option<&Jv>, fp: Option<&Jv>) -> Jv {
    let mut probe = u16s(REJECTED_MARK);
    probe.extend(js::string_of(id));
    let exact = match fp {
        None | Some(Jv::Null) => Jv::Null,
        Some(f) => {
            let mut e = probe.clone();
            e.extend(u16s(":"));
            e.extend(js::string_of(Some(f)));
            Jv::Str(e)
        }
    };
    let mut o = Lit::new();
    o.set("probe", Some(Jv::Str(probe)));
    o.set("exact", Some(exact));
    o.done()
}

/// `verifySpaceChatMessage`'s order: without `sig` or key unsigned; then the
/// key must certify the author id, then `sig` hold over the v1 form, then the
/// second signature as `sig2Check` says. `passed` — the checks that held so
/// far, `failed` — the last one asked did not.
fn verify_next(r: &mut Run, msg: &Jv, passed: Option<&Jv>, failed: bool) -> S<Jv> {
    if !truthy(get(msg, "sig")?.as_ref()) || !truthy(get(msg, "senderPublicKeyJwk")?.as_ref()) {
        return Ok(s("unsigned"));
    }
    if failed {
        return Ok(s("invalid"));
    }
    let done = |k: &str| matches!(passed, Some(Jv::Arr(a)) if a.iter().any(|x| x.is_str(k)));
    if !done("key") {
        return Ok(s("key"));
    }
    if !done("sig") {
        return Ok(s("sig"));
    }
    if done("sig2") {
        return Ok(s("valid"));
    }
    let second = sig2_check(r, msg)?;
    Ok(s(if second.is_str("invalid") {
        "invalid"
    } else if second.is_str("verify") {
        "sig2"
    } else {
        "valid"
    }))
}

/// Which key opens a sealed message: none sealed, the author's received key,
/// else this channel's own key (the back-fill returns own messages), else missing.
fn decrypt_key(msg: &Jv, received: bool, own: bool) -> S<Jv> {
    Ok(s(if !truthy(get(msg, "enc")?.as_ref()) {
        "not_encrypted"
    } else if received {
        "received"
    } else if own {
        "own"
    } else {
        "missing_key"
    }))
}

/// The class of an opening: opened; with the author's key any failure is a
/// failure; with the own key only a malformed payload is, else the key is missing (kept waiting).
fn decrypt_outcome(key: &str, outcome: &str) -> Jv {
    s(match (key, outcome) {
        (_, "ok") => "decrypted",
        ("own", "payload") => "failed",
        ("own", _) => "missing_key",
        _ => "failed",
    })
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let need = |v: Option<Jv>| -> S<Jv> { v.ok_or_else(|| type_err().into()) };
    Ok(Some(match op {
        "splitPostText" => {
            let Some(Jv::Str(t)) = a("text")? else { return Err(type_err().into()) };
            Jv::Arr(split_text(&t).into_iter().map(Jv::Str).collect())
        }
        "toWireForm" => wire_form(&need(a("msg")?)?)?,
        "acceptIncomingWire" => {
            let (raw, ch) = (a("raw")?, a("channelId")?);
            return accept(raw.as_ref(), ch.as_ref());
        }
        "fitsStoredBudget" => Jv::Bool(fits(&need(a("msg")?)?)?),
        "stripPlaintextContent" => strip(&need(a("msg")?)?)?,
        "spaceChatMessageKey" => Jv::Str(message_key(&need(a("msg")?)?)?),
        "isUnsignedMessage" => Jv::Bool(unsigned(&need(a("msg")?)?)?),
        "applyDecryptedContent" => {
            let (msg, p) = (a("msg")?, a("payload")?);
            apply(msg.as_ref(), p.as_ref())?
        }
        "canonicalContentV1" => canonical_v1(&need(a("msg")?)?)?,
        "canonicalContentV2" => canonical_v2(&need(a("msg")?)?)?,
        "extractPayload" => extract(&need(a("msg")?)?)?,
        "signaturePayload" => signature_payload(a("args")?.as_ref())?,
        "sig2Check" => {
            let msg = need(a("msg")?)?;
            sig2_check(r, &msg)?
        }
        "backfillPlan" => {
            let (msg, ch, own, mls) = (need(a("msg")?)?, a("channelId")?, a("ownDeviceId")?, a("mls")?);
            backfill(&msg, ch.as_ref(), own.as_ref(), mls.as_ref())?
        }
        "rejectedMarks" => {
            let (id, fp) = (a("id")?, a("fingerprint")?);
            rejected_marks(id.as_ref(), fp.as_ref())
        }
        "verifyNext" => {
            let (msg, passed, failed) = (need(a("msg")?)?, a("passed")?, a("failed")?);
            verify_next(r, &msg, passed.as_ref(), truthy(failed.as_ref()))?
        }
        "decryptKey" => {
            let (msg, rec, own) = (need(a("msg")?)?, a("received")?, a("own")?);
            decrypt_key(&msg, truthy(rec.as_ref()), truthy(own.as_ref()))?
        }
        "decryptOutcome" => {
            let (key, out) = (a("key")?, a("outcome")?);
            decrypt_outcome(&String::from_utf16_lossy(&js::string_of(key.as_ref())), &String::from_utf16_lossy(&js::string_of(out.as_ref())))
        }
        "pendingAdmissionFrom" => {
            let (msg, out, roles, ch) = (need(a("msg")?)?, a("outsider")?, a("authorRoles")?, a("channel")?);
            admission(&msg, out.as_ref(), roles.as_ref(), ch.as_ref())?
        }
        "loadSpaceChatMessages" => Jv::Arr(channel_list(&read_all(r).0, &key_text(a("channelId")?.as_ref()))),
        "loadAllSpaceChatMessages" => read_all(r).0,
        "isSpaceChatMessageStored" => {
            let (ch, msg) = (a("channelId")?, need(a("msg")?)?);
            Jv::Bool(contains(&channel_list(&read_all(r).0, &key_text(ch.as_ref())), &msg)?)
        }
        "findSpaceChatMessage" => {
            let (ch, id) = (a("channelId")?, a("msgId")?);
            find(r, &key_text(ch.as_ref()), id.as_ref())?
        }
        "loadPendingDecrypt" => Jv::Arr(channel_list(&read_pending(r), &key_text(a("channelId")?.as_ref()))),
        "saveSpaceChatRecord" => {
            let (ch, msg) = (a("channelId")?, need(a("msg")?)?);
            save(r, &key_text(ch.as_ref()), &msg)?
        }
        "attachSpaceChatMediaRecord" => {
            let (ch, id, media) = (a("channelId")?, a("msgId")?, a("mediaId")?);
            attach(r, &key_text(ch.as_ref()), id.as_ref(), media)?
        }
        "addPendingDecryptRecord" => {
            let (ch, msg) = (a("channelId")?, need(a("msg")?)?);
            add_pending(r, &key_text(ch.as_ref()), &msg)?
        }
        "purgeExpiredPendingDecrypt" => {
            purge(r)?;
            return Ok(None);
        }
        "removePendingDecrypt" => {
            let (ch, ids) = (a("channelId")?, a("ids")?);
            remove_pending(r, &key_text(ch.as_ref()), ids.as_ref())?
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}
