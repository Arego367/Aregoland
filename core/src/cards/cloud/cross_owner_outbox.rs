//! The delivery half of a copy sealed for one member (3835cb; TS
//! `src/app/lib/cross-owner-delivery.ts`, 548l/2949; card 10 10.51).
//!
//! A house sends a member a file (the patient cloud, 10.7): the copy is
//! sealed for the member's device (`cross_owner.rs`) and goes device to device
//! in chunks. This part holds the rules and the three stores of that way; the
//! device channel, the timers, the bytes, the IndexedDB blob store and the
//! cloud upload stay on the web.
//!
//! * **Outbox** (`aregoland_cross_owner_outbox`): what the sender holds until
//!   both are online. At most 50 — the new one is refused, never an old one
//!   dropped (2949 D6). After 30 days, or once the recipient is removed from
//!   the house (the web names those, the house roster is card 6's), a copy
//!   goes. Written with `placeLocal`: a refused write the web's shelf holds
//!   counts as placed.
//! * **Received** (`aregoland_cross_owner_received`): the last 500 deliveries
//!   stored here, so a lost `ack` is answered again without storing twice.
//! * **Quota** (`aregoland_cross_owner_quota`): per sender device 50 files
//!   and 500 MiB in a rolling 24 h, booked when an offer is taken (a sender
//!   that breaks off just before the end still spends it); at most 1000 rows.
//! * **Offer**: its shape and sizes, then — in this order — a sender that
//!   shares no house gets no answer at all, a replay is acknowledged, too
//!   large and no own cloud are refused, a transfer another device runs is
//!   not taken over, at most 2 transfers from one sender and 3 in all, and
//!   the quota.
//! * **Chunks**: the number and size of one, the overrun check, the plan
//!   (256 KiB each) and the waits; the messages' shapes.
//!
//! Lengths are JavaScript's (UTF-16 units). A `null` in the stored outbox
//! makes the web code throw a `TypeError`; so does this.

use crate::cards::dashboard::{place_local, Placed};
use crate::doors::keys;
use crate::jsv::jv::{type_error, Jv};
use crate::viewmodel::{Context, CoreError};

const OUTBOX_MAX: usize = 50;
const OUTBOX_TTL_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;
/// The largest file a member is sent (both sides hold to it).
pub const MAX_FILE_BYTES: f64 = 100.0 * 1024.0 * 1024.0;
/// A sealed copy: the file, the PWv1 head (81) and tag (16), with room.
const MAX_BLOB_BYTES: f64 = MAX_FILE_BYTES + 1024.0;
pub const CHUNK_SIZE: f64 = 256.0 * 1024.0;
/// More chunks than this a blob under the limit never has.
const MAX_CHUNKS: f64 = 402.0; // ceil(MAX_BLOB_BYTES / CHUNK_SIZE) + 1
/// The longest base64 text of one chunk.
const MAX_CHUNK_B64: f64 = 349_532.0; // ceil(CHUNK_SIZE / 3) * 4 + 4
const QUOTA_WINDOW_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
const QUOTA_BYTES_PER_SENDER: f64 = 500.0 * 1024.0 * 1024.0;
const QUOTA_FILES_PER_SENDER: usize = 50;
const QUOTA_MAX_ENTRIES: usize = 1000;
const MAX_CONCURRENT_PER_SENDER: f64 = 2.0;
const MAX_CONCURRENT_TOTAL: f64 = 3.0;
const RECEIVED_MAX: usize = 500;
/// The wait for the recipient's answer to an offer.
pub const OFFER_TIMEOUT_MS: f64 = 8000.0;
/// The wait for the `ack` after the last chunk, and a receiver's idle limit.
pub const ACK_TIMEOUT_MS: f64 = 30000.0;
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

fn list(text: Option<String>) -> Vec<Jv> {
    match text.filter(|t| !t.is_empty()).and_then(|t| Jv::parse(&t)) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

fn read(cx: &Context, key: &crate::doors::LocalKey) -> Option<String> {
    cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

fn committed(cx: &Context, key: &crate::doors::LocalKey) -> Option<String> {
    cx.store.get_committed(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// `loadOutbox`: through the shelf (a refused enqueue still counts as queued).
pub fn outbox(cx: &Context) -> Vec<Jv> {
    list(read(cx, &keys::AREGOLAND_CROSS_OWNER_OUTBOX))
}

/// `saveOutbox`: `false` = it lies nowhere.
fn save(cx: &Context, items: &[Jv]) -> bool {
    place_local(cx, &keys::AREGOLAND_CROSS_OWNER_OUTBOX, &Jv::Arr(items.to_vec()).text()) != Placed::Nowhere
}

/// `a.k === b.k` for two members that may both be missing.
fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    }
}

fn no_null(items: &[Jv]) -> Result<(), CoreError> {
    if items.iter().any(|i| matches!(i, Jv::Null)) {
        return Err(type_error("Cannot read properties of null (a stored cross-owner copy)"));
    }
    Ok(())
}

/// Copies that will never be delivered: older than 30 days (or without a
/// readable stamp), or for a recipient the house removed (`removed`, by
/// delivery id). They leave the outbox; the web drops their bytes.
pub fn expire(cx: &Context, removed: &[String], now: f64) -> Result<Vec<Jv>, CoreError> {
    let items = outbox(cx);
    no_null(&items)?;
    let gone = |i: &Jv| {
        let young = matches!(i.get("queuedAt"), Some(Jv::Num(q)) if now - q < OUTBOX_TTL_MS);
        !young || removed.iter().any(|r| i.get("deliveryId").is_some_and(|d| d.is_str(r)))
    };
    let (expired, kept): (Vec<Jv>, Vec<Jv>) = items.into_iter().partition(gone);
    if !expired.is_empty() {
        save(cx, &kept);
    }
    Ok(expired)
}

/// What `enqueue` did.
pub struct Enqueued {
    pub expired: Vec<Jv>,
    /// The outbox was full: nothing written.
    pub full: bool,
    /// The copy lies somewhere (store or shelf).
    pub ok: bool,
}

/// `upsertOutbox`: the expired go first; the same delivery again replaces
/// its entry (at the end); a full outbox refuses the new one.
pub fn enqueue(cx: &Context, item: Jv, removed: &[String], now: f64) -> Result<Enqueued, CoreError> {
    let expired = expire(cx, removed, now)?;
    let items = outbox(cx);
    no_null(&items)?;
    let mut items: Vec<Jv> = items.into_iter().filter(|i| !same(i.get("deliveryId"), item.get("deliveryId"))).collect();
    if items.len() >= OUTBOX_MAX {
        return Ok(Enqueued { expired, full: true, ok: false });
    }
    items.push(item);
    let ok = save(cx, &items);
    Ok(Enqueued { expired, full: false, ok })
}

/// `removeOutbox`: the entry taken out (the web drops its bytes); the
/// outbox is written either way.
pub fn remove(cx: &Context, id: &str) -> Result<Option<Jv>, CoreError> {
    let items = outbox(cx);
    no_null(&items)?;
    let found = items.iter().find(|i| i.get("deliveryId").is_some_and(|d| d.is_str(id))).cloned();
    let kept: Vec<Jv> = items.into_iter().filter(|i| !i.get("deliveryId").is_some_and(|d| d.is_str(id))).collect();
    save(cx, &kept);
    Ok(found)
}

/// `setOutboxStatus`: `true` when it changed and was written.
pub fn set_status(cx: &Context, id: &str, status: &str) -> Result<bool, CoreError> {
    let mut items = outbox(cx);
    let mut at = None;
    for (n, i) in items.iter().enumerate() {
        if matches!(i, Jv::Null) {
            return Err(type_error("Cannot read properties of null (a stored cross-owner copy)"));
        }
        if i.get("deliveryId").is_some_and(|d| d.is_str(id)) {
            at = Some(n);
            break;
        }
    }
    let Some(n) = at else { return Ok(false) };
    if items[n].get("status").is_some_and(|s| s.is_str(status)) {
        return Ok(false);
    }
    if let Jv::Obj(o) = &mut items[n] {
        o.set("status", Jv::s(status));
    }
    save(cx, &items);
    Ok(true)
}

/// `loadReceived`: past the shelf, as the web read it.
fn received(cx: &Context) -> Vec<Jv> {
    list(committed(cx, &keys::AREGOLAND_CROSS_OWNER_RECEIVED))
}

pub fn is_received(cx: &Context, id: &str) -> bool {
    received(cx).iter().any(|r| r.is_str(id))
}

/// `markReceived`: to the end; the oldest go past 500.
pub fn mark_received(cx: &Context, id: &str) {
    let mut l: Vec<Jv> = received(cx).into_iter().filter(|r| !r.is_str(id)).collect();
    l.push(Jv::s(id));
    if l.len() > RECEIVED_MAX {
        l.drain(..l.len() - RECEIVED_MAX);
    }
    let _ = cx.store.put(&keys::AREGOLAND_CROSS_OWNER_RECEIVED, Jv::Arr(l).text().as_bytes());
}

/// `loadQuota`: the rows of the last 24 h in their exact shape.
fn quota(cx: &Context, now: f64) -> Vec<Jv> {
    list(read(cx, &keys::AREGOLAND_CROSS_OWNER_QUOTA))
        .into_iter()
        .filter(|e| {
            let text = |k| matches!(e.get(k), Some(Jv::Str(_)));
            let b = matches!(e.get("b"), Some(Jv::Num(_)));
            let at = matches!(e.get("at"), Some(Jv::Num(a)) if *a <= now && now - a < QUOTA_WINDOW_MS);
            e.truthy() && text("s") && text("d") && b && at
        })
        .collect()
}

fn num(e: &Jv, k: &str) -> f64 {
    match e.get(k) {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    }
}

/// `reserveQuota`: a delivery booked already counts once; a row that cannot
/// be laid down takes nothing (P16: the safe state).
///
/// 3835cb: the same delivery offered again with MORE bytes than it booked
/// books the difference (its row grows, the file count stays) — before, a
/// sender booked 50 one-byte deliveries and sent each again at 100 MiB, ten
/// times its day's bytes.
fn reserve(cx: &Context, sender: &str, id: &str, bytes: f64, now: f64) -> bool {
    let mut l = quota(cx, now);
    let mine_at = |e: &Jv| e.get("s").is_some_and(|s| s.is_str(sender));
    let booked = l.iter().position(|e| mine_at(e) && e.get("d").is_some_and(|d| d.is_str(id)));
    if let Some(n) = booked {
        let had = num(&l[n], "b");
        if !(bytes > had) {
            return true;
        }
        let others = l.iter().enumerate().filter(|(k, e)| *k != n && mine_at(e)).fold(0.0, |sum, (_, e)| sum + num(e, "b"));
        if others + bytes > QUOTA_BYTES_PER_SENDER {
            return false;
        }
        if let Jv::Obj(o) = &mut l[n] {
            o.set("b", Jv::Num(bytes));
        }
        return place_local(cx, &keys::AREGOLAND_CROSS_OWNER_QUOTA, &Jv::Arr(l).text()) != Placed::Nowhere;
    }
    let mine: Vec<&Jv> = l.iter().filter(|e| mine_at(e)).collect();
    if mine.len() >= QUOTA_FILES_PER_SENDER {
        return false;
    }
    if mine.iter().fold(0.0, |sum, e| sum + num(e, "b")) + bytes > QUOTA_BYTES_PER_SENDER {
        return false;
    }
    let mut row = Jv::obj();
    row.set("s", Jv::s(sender));
    row.set("d", Jv::s(id));
    row.set("b", Jv::Num(bytes));
    row.set("at", Jv::Num(now));
    l.push(Jv::Obj(row));
    if l.len() > QUOTA_MAX_ENTRIES {
        l.drain(..l.len() - QUOTA_MAX_ENTRIES);
    }
    place_local(cx, &keys::AREGOLAND_CROSS_OWNER_QUOTA, &Jv::Arr(l).text()) != Placed::Nowhere
}

fn text_le(v: Option<&Jv>, max: usize) -> bool {
    matches!(v, Some(Jv::Str(s)) if s.len() <= max)
}

fn filled(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if !s.is_empty())
}

fn safe_int(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) if n.fract() == 0.0 && n.abs() <= MAX_SAFE => Some(*n),
        _ => None,
    }
}

/// `isValidOffer`.
pub fn valid_offer(m: &Jv) -> bool {
    text_le(m.get("space_id"), 200) && filled(m.get("space_id"))
        && filled(m.get("deliveryId")) && text_le(m.get("deliveryId"), 100)
        && text_le(m.get("sourceSpaceFileId"), 200) && filled(m.get("sourceSpaceFileId"))
        && text_le(m.get("encName"), 4096) && filled(m.get("encName"))
        && (m.get("encSourceSpaceName").is_none() || text_le(m.get("encSourceSpaceName"), 4096))
        && text_le(m.get("mimeType"), 255)
        && safe_int(m.get("totalBytes")).is_some_and(|n| n > 0.0)
}

/// What the web knows about an offer's sender and the running transfers.
pub struct OfferFacts {
    /// `senderSharesSpace`: both devices in the house, the sender not removed.
    pub shares: bool,
    /// This device has an own cloud to put the copy in.
    pub has_cloud: bool,
    /// The sender of a transfer already running under this delivery id.
    pub running: Option<String>,
    pub from_sender: f64,
    pub total: f64,
}

/// An offer's answer: `None` = no answer at all (a stranger, a broken
/// offer, a transfer another device runs); else `accept`, `ack` (stored
/// already) or a refusal's reason. Taking it books the quota.
pub fn offer(cx: &Context, m: &Jv, sender: &str, f: &OfferFacts, now: f64) -> Option<&'static str> {
    if !valid_offer(m) || !f.shares {
        return None;
    }
    let id = crate::jsv::jv::lossy(m.get("deliveryId").and_then(Jv::as_str).unwrap_or(&[]));
    if is_received(cx, &id) {
        return Some("ack");
    }
    let bytes = num(m, "totalBytes");
    if bytes > MAX_BLOB_BYTES {
        return Some("too_large");
    }
    if !f.has_cloud {
        return Some("no_cloud");
    }
    match &f.running {
        Some(r) if r != sender => return None,
        None if f.from_sender >= MAX_CONCURRENT_PER_SENDER || f.total >= MAX_CONCURRENT_TOTAL => return Some("quota"),
        _ => {}
    }
    if !reserve(cx, sender, &id, bytes, now) {
        return Some("quota");
    }
    Some("accept")
}

/// A chunk's number and the length of its base64 text (`None`: no text).
pub fn chunk(seq: Option<&Jv>, chars: Option<f64>) -> bool {
    safe_int(seq).is_some_and(|s| s >= 0.0 && s < MAX_CHUNKS) && chars.is_some_and(|c| c <= MAX_CHUNK_B64)
}

/// More than announced arrives → the transfer breaks off.
pub fn fits(received: f64, prev: f64, len: f64, total: f64) -> bool {
    !(received - prev + len > total)
}

/// The chunk count of a blob and the wait for its `ack`.
pub fn plan(bytes: f64) -> (f64, f64) {
    let chunks = (bytes / CHUNK_SIZE).ceil().max(1.0);
    (chunks, ACK_TIMEOUT_MS + chunks * 200.0)
}

pub fn file_fits(bytes: f64) -> bool {
    !(bytes > MAX_FILE_BYTES)
}

fn head(space: Option<Jv>, id: Option<Jv>, op: &str) -> crate::transport::sync::json::JsObject<Jv> {
    let mut o = Jv::obj();
    o.set("kind", Jv::s("cross-owner-delivery"));
    if let Some(s) = space {
        o.set("space_id", s);
    }
    if let Some(d) = id {
        o.set("deliveryId", d);
    }
    o.set("op", Jv::s(op));
    o
}

/// The offer for an outbox entry; a member it lacks is left out.
pub fn offer_message(item: &Jv) -> Jv {
    let mut o = head(item.get("spaceId").cloned(), item.get("deliveryId").cloned(), "offer");
    for k in ["sourceSpaceFileId", "encName", "encSourceSpaceName", "mimeType", "plaintextSize", "totalBytes"] {
        if let Some(v) = item.get(k) {
            o.set(k, v.clone());
        }
    }
    Jv::Obj(o)
}

/// An answer or the end of a transfer: `why` is a refusal's reason or a
/// failure's error (empty without one).
pub fn reply(space: &str, id: &str, op: &str, why: Option<&str>) -> Jv {
    let mut o = head(Some(Jv::s(space)), Some(Jv::s(id)), op);
    match op {
        "reject" => {
            if let Some(w) = why {
                o.set("reason", Jv::s(w));
            }
        }
        "fail" => o.set("error", Jv::s(why.unwrap_or(""))),
        _ => {}
    }
    Jv::Obj(o)
}

/// A chunk's members before its bytes.
pub fn chunk_head(space: &str, id: &str, seq: f64) -> Jv {
    let mut o = head(Some(Jv::s(space)), Some(Jv::s(id)), "chunk");
    o.set("seq", Jv::Num(seq));
    Jv::Obj(o)
}
