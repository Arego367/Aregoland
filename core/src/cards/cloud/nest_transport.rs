//! The Nest byte transport's queue (5200c; card 10 „Nest — byte transport",
//! 577h/2916c/2916g/939/940/2949f), moved into the core from
//! `nest-byte-transport.ts`:
//!
//! * the holder candidates (`candidates`: the account's known devices and
//!   every Nest whose id is bound to its address) and the targets an offer and
//!   the queue name (`nestTargets`: the Nests under their address, only those
//!   whose id is a holder; `queueTargets`: those, then every other own holder
//!   device as `mesh:<id>`);
//! * when a file waits for Wi-Fi (`waitsForWifi`: only what goes out by
//!   itself, only while mobile data is not allowed for it, 939);
//! * an offer's end (`offerEnd`): pushed away only after a holder confirmed,
//!   reduced to its preview then — unless it lay here before and this device
//!   never allowed that (940), then it stays whole; with no holder it stays;
//! * the queue's round for one entry (`queueSteps`: an address that is no
//!   holder any more leaves the entry, one skipped this round waits, an own
//!   device goes over the mesh, a Nest by upload; `afterUpload`: only a
//!   finished upload is asked for its proof, a full or broken one is not
//!   asked again this round; `queueDrop`: a file that reached a holder only
//!   now gives way here only with this device's consent);
//! * the incoming transfers cleared (`evict`: stale after five minutes
//!   without a piece, then the oldest while sixteen are open);
//! * the caps and beats these use (`limits`);
//! * (5200d) what a holder's reply to an offer means (`frame`: the piece
//!   count and the waits; `reply`: it has it, it refuses, or it needs all or
//!   the windows it lacks), a Nest's answer over the line (`lineAnswer`: only
//!   from the Nest asked, a status out of range is 502), refusals of an asked
//!   medium (`refusalCounts`, `allRefused`), which media ids are answered and
//!   from which store (`heldMedia`, `momentOriginal`, `momentMedia`,
//!   `attachmentMedia`, `chatMedia`), a media offer (`mediaOffer`: only from
//!   an asked device, only the first, only of the right form) and an offer of
//!   a file (`offerIn`: the form, the area held or the content asked back, a
//!   duplicate), the pieces taken (`chunkIn`, `windowIn`) and a transfer's end
//!   (`received`, `windowedEnd`: stored only when the fingerprint holds, a
//!   failed medium counts as its sender's refusal), and the safety chain
//!   before an original is reduced to its preview (`reduceChain`,
//!   `reduceFreed`).
//!
//! What stays on the web: the sends, uploads, held proofs, the stores, the
//! mesh's reach, the timers and the diagnostics lines.

use serde_json::Value;

use super::Obj;
use crate::jsv::jv::{num_value, Jv};
use crate::viewmodel::CoreError;

/// The queue's name for an own device reached over the mesh.
pub const MESH_TARGET: &str = "mesh:";
/// The queue is worked through this often in the background.
pub const QUEUE_EVERY_MS: f64 = 10.0 * 60_000.0;
/// The first round after the transport starts.
pub const QUEUE_START_MS: f64 = 15_000.0;
/// At most this many incoming transfers open at once (memory guard).
pub const MAX_INCOMING: usize = 16;
/// An incoming transfer without a piece for this long is dropped.
pub const INCOMING_STALE_MS: f64 = 5.0 * 60_000.0;

/// Raw piece size before sealing.
pub const CHUNK_RAW_BYTES: f64 = 24_000.0;
/// Pieces per window of a resumable transfer (`nest-partial-store.ts`).
pub const WINDOW_CHUNKS: f64 = 40.0;
/// How long an offer waits for its reply.
pub const OFFER_REPLY_MS: f64 = 20_000.0;
/// The final ack's base wait; it grows by a second per 10 MB.
pub const ACK_MS: f64 = 60_000.0;
/// From this size a fetched medium is taken in windows on the disk.
pub const MEDIA_WINDOWED_MIN: f64 = 8.0 * 1024.0 * 1024.0;
/// The order before an original is reduced to its preview (851/940): this
/// device's consent, the original here, previewable, made, laid, laid for
/// sure, and only then the original goes.
pub const REDUCE_CHAIN: [&str; 7] = ["consent", "local", "previewable", "make", "put", "verify", "delete"];

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

/// A JSON text the adapter hands in (the web's own values).
fn arg(m: &mut Obj, k: &str) -> Result<Jv, CoreError> {
    let t = m.string(k).map_err(bad)?;
    Jv::parse(&t).ok_or_else(|| bad(format!("cloud nestTransport: `{k}` is no JSON")))
}

fn list(v: &Jv) -> &[Jv] {
    match v {
        Jv::Arr(a) => a.as_slice(),
        _ => &[],
    }
}

fn answer(v: Jv) -> Value {
    Value::String(v.text())
}

/// `new Set(…).add` in insertion order (SameValueZero; parsed objects never meet).
fn add(set: &mut Vec<Jv>, v: &Jv) {
    if !set.iter().any(|x| x.strict_eq(v)) {
        set.push(v.clone());
    }
}

fn has(set: &[Jv], v: &Jv) -> bool {
    set.iter().any(|x| x.strict_eq(v))
}

/// The bound device id of an address (`ep.deviceId`), if truthy.
fn bound(ep: &Jv) -> Option<&Jv> {
    ep.get("deviceId").filter(|d| d.truthy())
}

/// The account's known devices, then every bound Nest id.
fn candidates(known: &Jv, eps: &Jv) -> Vec<Jv> {
    let mut ids = Vec::new();
    for id in list(known) {
        add(&mut ids, id);
    }
    for ep in list(eps) {
        if let Some(d) = bound(ep) {
            add(&mut ids, d);
        }
    }
    ids
}

/// The addresses of the Nests whose bound id is a holder, in the list's order.
fn nest_targets(targets: &Jv, eps: &Jv) -> Vec<Jv> {
    let mut set = Vec::new();
    for t in list(targets) {
        add(&mut set, t);
    }
    list(eps).iter().filter(|ep| bound(ep).is_some_and(|d| has(&set, d))).filter_map(|ep| ep.get("url").cloned()).collect()
}

fn queue_targets(targets: &Jv, eps: &Jv, own: &Jv) -> Result<Vec<Jv>, CoreError> {
    let mut nest_ids = Vec::new();
    for ep in list(eps) {
        if let Some(d) = bound(ep) {
            add(&mut nest_ids, d);
        }
    }
    let mut out = nest_targets(targets, eps);
    for id in list(targets) {
        if !id.truthy() || id.strict_eq(own) || has(&nest_ids, id) {
            continue;
        }
        // `${MESH_TARGET}${id}` — the holders are device ids (texts).
        let Some(s) = id.as_str() else { return Err(bad("cloud nestTransport: a holder that is no text".into())) };
        let mut t: Vec<u16> = MESH_TARGET.encode_utf16().collect();
        t.extend_from_slice(s);
        out.push(Jv::Str(t.into()));
    }
    Ok(out)
}

fn num(m: &mut Obj, k: &str) -> Result<f64, CoreError> {
    match m.value(k) {
        Some(Jv::Num(n)) => Ok(n),
        _ => Err(bad(format!("cloud nestTransport: `{k}` is no number"))),
    }
}

/// An offer's end: what happens to the file here.
fn offer_end(drop: bool, hold: bool, confirmed: f64, consent: bool, had: Option<bool>) -> Jv {
    let what = if !drop {
        "none"
    } else if confirmed > 0.0 && !consent {
        // 940: only a file that lay here before would be taken away.
        match had {
            None => "askHad",
            Some(true) => "keep",
            Some(false) => "preview",
        }
    } else if confirmed > 0.0 {
        "preview"
    } else {
        // No holder confirmed: it stays here, the queue offers it again.
        "store"
    };
    let dropped = what == "preview";
    let mut o = Jv::obj();
    o.set("do", Jv::s(what));
    o.set("droppedLocal", Jv::Bool(dropped));
    o.set("heldLocal", Jv::Bool((hold || what == "keep") && !dropped));
    Jv::Obj(o)
}

/// One entry's round: per address in the entry, what to do now.
fn queue_steps(targets: &Jv, due: &Jv, skip: &Jv) -> Vec<Jv> {
    let (due, skip) = (list(due), list(skip));
    list(targets)
        .iter()
        .map(|url| {
            let mut o = Jv::obj();
            o.set("url", url.clone());
            let what = if !has(due, url) {
                "drop"
            } else if has(skip, url) {
                "skip"
            } else if let Some(peer) = url.as_str().and_then(|s| {
                let p: Vec<u16> = MESH_TARGET.encode_utf16().collect();
                s.starts_with(&p).then(|| s[p.len()..].to_vec())
            }) {
                o.set("peer", Jv::Str(peer.into()));
                "mesh"
            } else {
                "nest"
            };
            o.set("do", Jv::s(what));
            Jv::Obj(o)
        })
        .collect()
}

/// The incoming transfers to clear (their places in the open list).
fn evict(now: f64, touched: &[f64]) -> Vec<usize> {
    let mut out: Vec<usize> = (0..touched.len()).filter(|&i| now - touched[i] > INCOMING_STALE_MS).collect();
    let mut left: Vec<usize> = (0..touched.len()).filter(|i| !out.contains(i)).collect();
    while left.len() >= MAX_INCOMING {
        out.push(left.remove(0));
    }
    out
}

// ── 5200d: the frames ────────────────────────────────────────────────────────

/// `Number(v)` for the values a JSON frame carries.
fn to_num(v: &Jv) -> f64 {
    match v {
        Jv::Num(n) => *n,
        Jv::Null => 0.0,
        Jv::Bool(b) => f64::from(u8::from(*b)),
        Jv::Str(s) => {
            let t = String::from_utf16_lossy(s);
            let t = t.trim();
            if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) }
        }
        Jv::Arr(_) | Jv::Obj(_) => f64::NAN,
    }
}

/// `Number.isInteger(v)`.
fn integer(v: &Jv) -> Option<f64> {
    match v {
        Jv::Num(n) if n.is_finite() && n.fract() == 0.0 => Some(*n),
        _ => None,
    }
}

fn pieces_of(size: f64) -> f64 {
    (size / CHUNK_RAW_BYTES).ceil().max(1.0)
}

/// `chunks === Math.max(1, Math.ceil(size / CHUNK_RAW_BYTES))` for a whole, non-negative size.
fn shape_ok(size: &Jv, chunks: &Jv) -> Option<f64> {
    let s = integer(size).filter(|s| *s >= 0.0)?;
    matches!(chunks, Jv::Num(c) if *c == pieces_of(s)).then_some(s)
}

fn hex64(v: &Jv) -> bool {
    v.as_str().is_some_and(|s| s.len() == 64 && s.iter().all(|&c| matches!(c, 0x30..=0x39 | 0x61..=0x66)))
}

/// `^<prefix><n chars of the class>$` over UTF-16 units.
fn id_form(s: &[u16], prefix: &str, min: usize, max: usize, ok: fn(u16) -> bool) -> bool {
    let p: Vec<u16> = prefix.encode_utf16().collect();
    s.starts_with(&p) && (min..=max).contains(&(s.len() - p.len())) && s[p.len()..].iter().all(|&c| ok(c))
}

fn lower_hex(c: u16) -> bool {
    matches!(c, 0x30..=0x39 | 0x61..=0x66)
}

fn moment_char(c: u16) -> bool {
    matches!(c, 0x30..=0x39 | 0x41..=0x5a | 0x61..=0x7a | 0x5f | 0x2d)
}

/// Which store answers a media id (`readHeldMedia`), `None` = not answered.
fn held_media(id: &Jv) -> Option<&'static str> {
    let s = id.as_str()?;
    if id_form(s, "mom:", 1, 128, moment_char) {
        Some("moment")
    } else if id_form(s, "att-", 20, 20, lower_hex) {
        Some("attachment")
    } else if id_form(s, "cm-", 16, 16, lower_hex) {
        Some("chat")
    } else {
        None
    }
}

fn windows_of(chunks: f64) -> f64 {
    (chunks / WINDOW_CHUNKS).ceil()
}

fn do_count(what: &str, count: Option<f64>) -> Value {
    let mut o = Jv::obj();
    o.set("do", Jv::s(what));
    if let Some(c) = count {
        o.set("count", Jv::Num(c));
    }
    answer(Jv::Obj(o))
}

fn opt_bool(m: &mut Obj, k: &str) -> Result<Option<bool>, CoreError> {
    match m.value(k) {
        None => Ok(None),
        Some(Jv::Bool(b)) => Ok(Some(b)),
        Some(_) => Err(bad(format!("cloud nestTransport: `{k}` is no boolean"))),
    }
}

/// A transfer's end: what the caller gets and whether the sender's medium failed.
fn ended(ok: bool, media: bool, wanted: bool, drop_windows: Option<bool>) -> Value {
    let mut o = Jv::obj();
    o.set("do", Jv::s("end"));
    o.set("ok", Jv::Bool(ok));
    o.set("give", if ok && media { Jv::s("media") } else if ok && wanted { Jv::s("wanted") } else { Jv::Null });
    o.set("failed", Jv::Bool(!ok && media));
    if let Some(d) = drop_windows {
        o.set("dropWindows", Jv::Bool(d));
    }
    answer(Jv::Obj(o))
}

fn frames_query(q: &str, m: &mut Obj) -> Result<Option<Value>, CoreError> {
    let flag = |m: &mut Obj, k: &str| m.bool(k).map_err(bad);
    Ok(Some(match q {
        "frame" => {
            let size = num(m, "size")?;
            let mut o = Jv::obj();
            o.set("chunks", Jv::Num(pieces_of(size)));
            o.set("pieceBytes", Jv::Num(CHUNK_RAW_BYTES));
            o.set("replyWaitMs", Jv::Num(OFFER_REPLY_MS));
            o.set("ackWaitMs", Jv::Num(ACK_MS + (size / 10_000_000.0).ceil() * 1000.0));
            answer(Jv::Obj(o))
        }
        "reply" => {
            let k = m.string("k").map_err(bad)?;
            let (have, win) = (arg(m, "have")?, arg(m, "win")?);
            let what = match k.as_str() {
                "have" => "done",
                "need" => "send",
                _ => "refused",
            };
            let mut o = Jv::obj();
            o.set("do", Jv::s(what));
            o.set("resume", Jv::Bool(what == "send" && have.truthy() && matches!(win, Jv::Num(w) if w == WINDOW_CHUNKS)));
            answer(Jv::Obj(o))
        }
        "lineAnswer" => {
            let (asked, by) = (arg(m, "asked")?, m.string("by").map_err(bad)?);
            let (status, headers, body) = (arg(m, "status")?, arg(m, "headers")?, arg(m, "body")?);
            let mut o = Jv::obj();
            o.set("take", Jv::Bool(asked.is_str(&by)));
            let st = integer(&status).filter(|s| (200.0..=599.0).contains(s)).unwrap_or(502.0);
            o.set("status", Jv::Num(st));
            o.set("noBody", Jv::Bool(st == 204.0 || st == 304.0));
            o.set("headers", Jv::Bool(headers.truthy() && matches!(headers, Jv::Obj(_) | Jv::Arr(_))));
            o.set("body", Jv::Bool(body.as_str().is_some_and(|b| !b.is_empty())));
            answer(Jv::Obj(o))
        }
        "refusalCounts" => {
            let via = m.string("via").map_err(bad)?;
            let (asked, is_from) = (flag(m, "asked")?, flag(m, "isFrom")?);
            // A plain refusal counts from an asked device; a failed delivery
            // only from the device it was taken from.
            Value::Bool(if via == "failed" { is_from } else { asked })
        }
        "allRefused" => {
            let (refused, of) = (num(m, "refused")?, num(m, "of")?);
            Value::Bool(refused >= of)
        }
        "heldMedia" => match held_media(&arg(m, "id")?) {
            Some(k) => Value::String(k.into()),
            None => Value::Null,
        },
        "momentOriginal" => {
            let (found, removed, has, small, id) = (flag(m, "found")?, flag(m, "removed")?, flag(m, "hasMedia")?, flag(m, "small")?, flag(m, "mediaId")?);
            // Only a moment's whole original here — never its small version.
            Value::Bool(found && !removed && has && !small && id)
        }
        "momentMedia" => {
            let (found, in_cloud) = (flag(m, "found")?, flag(m, "inCloud")?);
            let comma = num(m, "comma")?;
            let (head, kind) = (m.string("head").map_err(bad)?, arg(m, "kind")?);
            let mut o = Jv::obj();
            o.set("ok", Jv::Bool(found && !in_cloud && comma >= 0.0));
            o.set("mime", Jv::s(if !head.is_empty() { &head } else if kind.is_str("video") { "video/mp4" } else { "image/jpeg" }));
            answer(Jv::Obj(o))
        }
        "attachmentMedia" => {
            let found = flag(m, "found")?;
            let comma = num(m, "comma")?;
            let mime = arg(m, "mime")?;
            let mut o = Jv::obj();
            o.set("ok", Jv::Bool(found && comma >= 0.0));
            o.set("mime", if mime.truthy() { mime } else { Jv::s("application/octet-stream") });
            o.set("gate", Jv::s("kreis"));
            answer(Jv::Obj(o))
        }
        "chatMedia" => {
            let (found, blob) = (flag(m, "found")?, flag(m, "blob")?);
            let (mime, blob_type, origin) = (arg(m, "mime")?, arg(m, "blobType")?, arg(m, "origin")?);
            let mut o = Jv::obj();
            o.set("ok", Jv::Bool(found && blob));
            o.set("mime", if mime.truthy() { mime } else if blob_type.truthy() { blob_type } else { Jv::s("application/octet-stream") });
            o.set("gate", Jv::s(if origin.is_str("space") { "community" } else { "menschen" }));
            answer(Jv::Obj(o))
        }
        "mediaOffer" => {
            let (wanted, asked) = (flag(m, "wanted")?, flag(m, "asked")?);
            let (from, by) = (arg(m, "from")?, m.string("by").map_err(bad)?);
            let (size, chunks, hash) = (arg(m, "size")?, arg(m, "chunks")?, arg(m, "hash")?);
            let shape = shape_ok(&size, &chunks);
            let taken_by_other = !matches!(from, Jv::Null) && !from.is_str(&by);
            match shape {
                Some(s) if wanted && asked && !taken_by_other => {
                    let c = to_num(&chunks);
                    if s >= MEDIA_WINDOWED_MIN && hex64(&hash) { do_count("windows", Some(windows_of(c))) } else { do_count("whole", Some(c)) }
                }
                _ => do_count("skip", None),
            }
        }
        "offerIn" => {
            let (size, chunks, hash, area) = (arg(m, "size")?, arg(m, "chunks")?, arg(m, "hash")?, arg(m, "area")?);
            let (hold, wanted, have) = (opt_bool(m, "hold")?, opt_bool(m, "wanted")?, opt_bool(m, "have")?);
            let area_ok = area.is_str("photos") || area.is_str("videos") || area.is_str("documents");
            if !(hex64(&hash) && shape_ok(&size, &chunks).is_some() && area_ok) {
                do_count("skip", None)
            } else {
                match (hold, wanted, have) {
                    (Some(h), Some(w), _) if !h && !w => do_count("skip", None),
                    (Some(_), Some(_), None) => do_count("askHave", None),
                    (Some(_), Some(_), Some(true)) => do_count("have", None),
                    // Held: resumable in windows on the disk; only asked back: whole, passed on.
                    (Some(true), Some(_), Some(false)) => do_count("windows", Some(windows_of(to_num(&chunks)))),
                    (Some(false), Some(_), Some(false)) => do_count("whole", Some(to_num(&chunks))),
                    _ => do_count("askPlan", None),
                }
            }
        }
        "chunkIn" => {
            let idx = to_num(&arg(m, "idx")?);
            let parts = num(m, "parts")?;
            // `idx < 0 || idx >= parts` refuses; NaN passes both, as it did.
            Value::Bool(!(idx < 0.0 || idx >= parts))
        }
        "windowIn" => {
            let idx = arg(m, "idx")?;
            let chunks = num(m, "chunks")?;
            let stored = arg(m, "stored")?;
            let mut o = Jv::obj();
            match integer(&idx).filter(|i| *i >= 0.0 && *i < chunks) {
                None => o.set("take", Jv::Bool(false)),
                Some(i) => {
                    let win = (i / WINDOW_CHUNKS).floor();
                    let first = win * WINDOW_CHUNKS;
                    let held = list(&stored).iter().any(|w| matches!(w, Jv::Num(n) if *n == win));
                    o.set("take", Jv::Bool(!held));
                    o.set("win", Jv::Num(win));
                    o.set("at", Jv::Num(i - first));
                    o.set("size", Jv::Num(WINDOW_CHUNKS.min(chunks - first)));
                }
            }
            answer(Jv::Obj(o))
        }
        "received" => {
            let (hash_ok, persist, media, wanted) = (flag(m, "hashOk")?, flag(m, "persist")?, flag(m, "media")?, flag(m, "wanted")?);
            let stored = opt_bool(m, "stored")?;
            if hash_ok && persist && stored.is_none() {
                do_count("store", None)
            } else {
                // Stored only when this device holds the area; a failed store is no ack.
                let ok = hash_ok && (!persist || stored == Some(true));
                ended(ok, media, !media && wanted, None)
            }
        }
        "windowedEnd" => {
            let (parts, count, blob_size, size) = (num(m, "parts")?, num(m, "count")?, num(m, "blobSize")?, num(m, "size")?);
            let (media, wanted) = (flag(m, "media")?, flag(m, "wanted")?);
            let (hash_ok, stored) = (opt_bool(m, "hashOk")?, opt_bool(m, "stored")?);
            let whole = parts == count && blob_size == size;
            match (whole, hash_ok) {
                (true, None) => do_count("askHash", None),
                (true, Some(true)) if !media && stored.is_none() => do_count("store", None),
                _ => {
                    let ok = whole && hash_ok == Some(true) && (media || stored == Some(true));
                    // Done or spoilt, the windows go — a medium's stay until its caller filed it.
                    ended(ok, media, !media && wanted, Some(!(ok && media)))
                }
            }
        }
        "reduceChain" => answer(Jv::Arr(REDUCE_CHAIN.iter().map(|s| Jv::s(s)).collect())),
        "reduceFreed" => {
            let (size, preview) = (num(m, "size")?, num(m, "previewSize")?);
            Value::from((size - preview).max(0.0) as i64)
        }
        _ => return Ok(None),
    }))
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    if let Some(v) = frames_query(q, m)? {
        return Ok(v);
    }
    let flag = |m: &mut Obj, k: &str| m.bool(k).map_err(bad);
    Ok(match q {
        "limits" => {
            let mut o = Jv::obj();
            o.set("meshTarget", Jv::s(MESH_TARGET));
            o.set("queueEveryMs", Jv::Num(QUEUE_EVERY_MS));
            o.set("queueStartMs", Jv::Num(QUEUE_START_MS));
            o.set("maxIncoming", Jv::Num(MAX_INCOMING as f64));
            o.set("incomingStaleMs", Jv::Num(INCOMING_STALE_MS));
            answer(Jv::Obj(o))
        }
        "candidates" => {
            let (known, eps) = (arg(m, "known")?, arg(m, "eps")?);
            answer(Jv::Arr(candidates(&known, &eps)))
        }
        "nestTargets" => {
            let (targets, eps) = (arg(m, "targets")?, arg(m, "eps")?);
            answer(Jv::Arr(nest_targets(&targets, &eps)))
        }
        "queueTargets" => {
            let (targets, eps, own) = (arg(m, "targets")?, arg(m, "eps")?, arg(m, "own")?);
            answer(Jv::Arr(queue_targets(&targets, &eps, &own)?))
        }
        "waitsForWifi" => {
            let (auto, defer) = (flag(m, "auto")?, flag(m, "defer")?);
            Value::Bool(auto && defer)
        }
        "offerEnd" => {
            let (drop, hold, consent) = (flag(m, "drop")?, flag(m, "hold")?, flag(m, "consent")?);
            let confirmed = num(m, "confirmed")?;
            let had = match m.value("had") {
                None => None,
                Some(Jv::Bool(b)) => Some(b),
                Some(_) => return Err(bad("cloud nestTransport: `had` is no boolean".into())),
            };
            answer(offer_end(drop, hold, confirmed, consent, had))
        }
        "queueSteps" => {
            let (targets, due, skip) = (arg(m, "targets")?, arg(m, "due")?, arg(m, "skip")?);
            answer(Jv::Arr(queue_steps(&targets, &due, &skip)))
        }
        "afterUpload" => {
            let kind = m.string("kind").map_err(bad)?;
            let mut o = Jv::obj();
            o.set("prove", Jv::Bool(kind == "ok"));
            o.set("skip", Jv::Bool(kind == "full" || kind == "interrupted"));
            answer(Jv::Obj(o))
        }
        "queueDrop" => {
            let confirmed = num(m, "confirmed")?;
            let (drop, given, consent) = (flag(m, "drop")?, flag(m, "given")?, flag(m, "consent")?);
            Value::Bool(confirmed > 0.0 && drop && !given && consent)
        }
        "evict" => {
            let now = num(m, "now")?;
            let rows = arg(m, "touched")?;
            let touched: Vec<f64> = list(&rows).iter().map(|v| if let Jv::Num(n) = v { *n } else { f64::NAN }).collect();
            Value::Array(evict(now, &touched).into_iter().map(|i| num_value(i as f64)).collect())
        }
        other => return Err(bad(format!("cloud nestTransport question: unknown variant `{other}`"))),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evict_keeps_fifteen_newest_open() {
        let t: Vec<f64> = (0..16).map(|i| i as f64).collect();
        assert_eq!(evict(100.0, &t), vec![0]);
        assert_eq!(evict(INCOMING_STALE_MS + 1.0, &[0.0, 1.0]), vec![0]);
    }
}
