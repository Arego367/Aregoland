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
//!   `reduceFreed`);
//! * (5200e) a Nest address's form (`endpointUrl`: http or https, no slash at
//!   the end — the platform parses it), a Nest's settings state
//!   (`settingsState`, `settingsRead`: let in, refused, not answering; the id
//!   bound; the sealed areas counted; a reseal round when plain content is
//!   left), the object list (`objectKind`, `objectRow`: a sealed row only by
//!   its opened meta and the area asked, a plain row by its hash, the areas
//!   coerced; `objectsMerge`: the first copy of a content wins, newest first),
//!   a folder's entries (`folderRawOk`, `folderMetaOk`, `folderEntries`: its
//!   plain list from before, then its sealed entries, by path), the folder
//!   list (`folderRow`, `folderList`: plain and sealed rows of one folder
//!   merged), a folder change (`entryWaits`, `changeMeta`, `legacyOut`,
//!   `changeResult`) and a drop or upload's success (`dropOk`, `folderArrived`);
//! * (5200o) the reseal round of a Nest that holds plain content from
//!   before 4307h (`resealLimits`, `resealGate`: one at a time, at most every
//!   two minutes; `resealAgain`: the next round when this one moved something
//!   and more is left; `resealDevice`: the lease's name; `plainFolders`,
//!   `resealWant`: what lies there in plain, a content kept on its own over
//!   its folder-file row; `resealNext`, `resealAfter`: the round's 40 contents
//!   and 512 MiB, the lease renewed with the work; `resealUpload`: the sealed
//!   upload's area, name, type and pin; `resealChain`: read → seal → prove →
//!   move → delete, nothing goes before its sealed copy is proven;
//!   `resealSealed`, `resealMoved`; `resealDropFolders`: the empty plain lists
//!   go when nothing is left).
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

// ── 5200e: the listings ───────────────────────────────────────────────────────

/// `Number(v) || 0`.
fn num_or0(v: Option<&Jv>) -> f64 {
    let n = v.map(to_num).unwrap_or(f64::NAN);
    if n.is_nan() { 0.0 } else { n }
}

fn text_or(v: Option<&Jv>, or: Jv) -> Jv {
    match v {
        Some(Jv::Str(s)) => Jv::Str(s.clone()),
        _ => or,
    }
}

fn is_text(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(_)))
}

/// An area a row names, coerced: the three of the Nest's object list, else documents.
fn listed_area(a: Option<&Jv>) -> Jv {
    match a {
        Some(v) if v.is_str("photos") || v.is_str("videos") || v.is_str("documents") => v.clone(),
        _ => Jv::s("documents"),
    }
}

/// `left.rows ?? left.objects`, `files`, `folders`: something plain is left
/// (a count the Nest could not read, `null`, counts as left).
fn plain_left(left: Option<&Jv>) -> bool {
    let Some(l) = left.filter(|l| l.truthy()) else { return false };
    let some = |v: Option<&Jv>| match v {
        Some(Jv::Null) => true,
        None => false,
        Some(x) => to_num(x) > 0.0,
    };
    let rows = match l.get("rows") {
        None | Some(Jv::Null) => l.get("objects"),
        r => r,
    };
    some(rows) || some(l.get("files")) || some(l.get("folders"))
}

/// One row of a Nest's object list as the list shows it (`source`/`local` the web's).
fn object_row(o: &Jv, sealed: bool, m: &Jv, area: &Jv) -> Jv {
    let mut r = Jv::obj();
    if sealed {
        if !m.truthy() || (area.truthy() && !m.get("area").is_some_and(|a| a.strict_eq(area))) {
            return Jv::Null;
        }
        r.set("hash", m.get("hash").cloned().unwrap_or(Jv::Null));
        r.set("area", listed_area(m.get("area")));
        r.set("name", text_or(m.get("name"), Jv::s("")));
        r.set("mime", text_or(m.get("mime"), Jv::s("")));
        r.set("sizeBytes", Jv::Num(num_or0(m.get("size"))));
    } else {
        let hash = o.get("hash").filter(|h| hex64(h));
        let Some(h) = hash else { return Jv::Null };
        r.set("hash", h.clone());
        r.set("area", listed_area(o.get("area")));
        r.set("name", text_or(o.get("name"), Jv::s("")));
        r.set("mime", text_or(o.get("mime"), Jv::s("")));
        r.set("sizeBytes", Jv::Num(num_or0(o.get("sizeBytes"))));
    }
    r.set("storedAt", text_or(o.get("storedAt"), Jv::s("")));
    Jv::Obj(r)
}

fn u16_of(v: Option<&Jv>) -> Vec<u16> {
    v.and_then(Jv::as_str).map(<[u16]>::to_vec).unwrap_or_default()
}

/// Rows merged over the Nests: the first copy of a content wins, newest first (stable).
fn objects_merge(lists: &Jv) -> Vec<Jv> {
    let mut out: Vec<Jv> = Vec::new();
    for list in list(lists) {
        for o in self::list(list) {
            let h = o.get("hash").cloned().unwrap_or(Jv::Null);
            if !out.iter().any(|x| x.get("hash").is_some_and(|y| y.strict_eq(&h))) {
                out.push(o.clone());
            }
        }
    }
    out.sort_by(|a, b| u16_of(b.get("storedAt")).cmp(&u16_of(a.get("storedAt"))));
    out
}

fn entry(path: &Jv, hash: &Jv, size: Option<&Jv>, mtime: Option<&Jv>) -> Jv {
    let mut e = Jv::obj();
    e.set("path", path.clone());
    e.set("hash", hash.clone());
    e.set("size", Jv::Num(num_or0(size)));
    e.set("mtime", Jv::Num(num_or0(mtime)));
    Jv::Obj(e)
}

/// A folder's entries: its plain list from before, then the sealed ones (by path), sorted.
fn folder_entries(legacy: &Jv, sealed: &Jv) -> Jv {
    let mut out: Vec<(Vec<u16>, Jv)> = Vec::new();
    let put = |path: &Jv, e: Jv, out: &mut Vec<(Vec<u16>, Jv)>| {
        let k = u16_of(Some(path));
        match out.iter_mut().find(|(p, _)| *p == k) {
            Some(slot) => slot.1 = e,
            None => out.push((k, e)),
        }
    };
    let mut legacy_paths: Vec<Jv> = Vec::new();
    for e in list(legacy) {
        let (Some(p), Some(h)) = (e.get("path").filter(|p| p.as_str().is_some()), e.get("hash").filter(|h| h.as_str().is_some())) else { continue };
        if !legacy_paths.iter().any(|x| x.strict_eq(p)) {
            legacy_paths.push(p.clone());
        }
        put(p, entry(p, h, e.get("size"), e.get("mtime")), &mut out);
    }
    let mut ct = Vec::new();
    for m in list(sealed) {
        let (Some(p), Some(h)) = (m.get("path"), m.get("hash")) else { continue };
        if let Some(c) = m.get("ctHash").filter(|c| hex64(c)) {
            let mut o = Jv::obj();
            o.set("hash", h.clone());
            o.set("ctHash", c.clone());
            ct.push(Jv::Obj(o));
        }
        put(p, entry(p, h, m.get("size"), m.get("mtime")), &mut out);
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    let mut o = Jv::obj();
    o.set("entries", Jv::Arr(out.into_iter().map(|(_, e)| e).collect()));
    o.set("legacyPaths", Jv::Arr(legacy_paths));
    o.set("ct", Jv::Arr(ct));
    Jv::Obj(o)
}

/// The folder list: plain rows as they are, sealed rows by their opened meta, one folder merged.
fn folder_list(rows: &Jv) -> Jv {
    let mut by: Vec<JsObjectRow> = Vec::new();
    for r in list(rows) {
        let f = r.get("f").cloned().unwrap_or(Jv::Null);
        let m = r.get("m").cloned().unwrap_or(Jv::Null);
        let legacy = matches!(f.get("legacy"), Some(Jv::Num(n)) if *n == 1.0);
        let (id, name, device) = if legacy {
            (f.get("id").cloned().unwrap_or(Jv::Null), f.get("name"), f.get("device"))
        } else {
            if !matches!(r.get("idOk"), Some(Jv::Bool(true))) {
                continue;
            }
            (m.get("id").cloned().unwrap_or(Jv::Null), m.get("name"), m.get("device"))
        };
        let row = JsObjectRow {
            id,
            name: text_or(name, Jv::Null),
            device: text_or(device, Jv::Null),
            count: num_or0(f.get("count")),
            bytes: num_or0(f.get("bytes")),
            updated: text_or(f.get("updatedAt"), Jv::s("")),
        };
        match by.iter_mut().find(|h| h.id.strict_eq(&row.id)) {
            None => by.push(row),
            Some(had) => {
                had.count += row.count;
                had.bytes += row.bytes;
                if matches!(had.name, Jv::Null) {
                    had.name = row.name;
                }
                if matches!(had.device, Jv::Null) {
                    had.device = row.device;
                }
                if u16_of(Some(&row.updated)) > u16_of(Some(&had.updated)) {
                    had.updated = row.updated;
                }
            }
        }
    }
    Jv::Arr(by.into_iter().map(|r| {
        let mut o = Jv::obj();
        o.set("id", r.id);
        o.set("name", r.name);
        o.set("device", r.device);
        o.set("count", Jv::Num(r.count));
        o.set("bytes", Jv::Num(r.bytes));
        o.set("updatedAt", r.updated);
        Jv::Obj(o)
    }).collect())
}

struct JsObjectRow {
    id: Jv,
    name: Jv,
    device: Jv,
    count: f64,
    bytes: f64,
    updated: Jv,
}

fn lists_query(q: &str, m: &mut Obj) -> Result<Option<Value>, CoreError> {
    let flag = |m: &mut Obj, k: &str| m.bool(k).map_err(bad);
    Ok(Some(match q {
        "endpointUrl" => {
            let (protocol, origin, path) = (m.string("protocol").map_err(bad)?, m.string("origin").map_err(bad)?, m.string("pathname").map_err(bad)?);
            if protocol != "http:" && protocol != "https:" {
                Value::Null
            } else {
                Value::String(format!("{origin}{}", path.trim_end_matches('/')))
            }
        }
        "settingsState" => {
            let (status, ok) = (num(m, "status")?, flag(m, "ok")?);
            let error = arg(m, "error")?;
            Value::String(if status == 401.0 && error.is_str("unauthorized") { "unauthorized" } else if !ok { "unreachable" } else { "read" }.into())
        }
        "settingsRead" => {
            let s = arg(m, "s")?;
            let mut o = Jv::obj();
            o.set("ok", Jv::Bool(s.truthy()));
            o.set("bind", s.get("deviceId").filter(|d| d.as_str().is_some_and(|x| !x.is_empty())).cloned().unwrap_or(Jv::Null));
            let rest = s.truthy() && matches!(s.get("rest"), Some(Jv::Num(n)) if *n == 1.0);
            o.set("rest", Jv::Bool(rest));
            let count = match s.get("sealed").and_then(|x| x.get("count")) {
                None | Some(Jv::Null) => 0.0,
                Some(c) => to_num(c),
            };
            o.set("sealedAreas", Jv::Bool(rest && count > 0.0));
            o.set("reseal", Jv::Bool(rest && plain_left(s.get("legacyLeft"))));
            answer(Jv::Obj(o))
        }
        "objectKind" => {
            let o = arg(m, "o")?;
            Value::String(if o.truthy() && is_text(o.get("addr")) && is_text(o.get("meta")) { "sealed" } else { "plain" }.into())
        }
        "objectRow" => {
            let (o, sealed, mm, area) = (arg(m, "o")?, flag(m, "sealed")?, arg(m, "m")?, arg(m, "area")?);
            answer(object_row(&o, sealed, &mm, &area))
        }
        "objectsMerge" => answer(Jv::Arr(objects_merge(&arg(m, "lists")?))),
        "objectArea" => answer(match arg(m, "area")? {
            a if a.is_str("photos") || a.is_str("videos") || a.is_str("documents") || a.is_str("folders") => a,
            _ => Jv::s("documents"),
        }),
        "folderRawOk" => {
            let r = arg(m, "raw")?;
            Value::Bool(r.truthy() && is_text(r.get("id")) && is_text(r.get("addr")) && is_text(r.get("meta")))
        }
        "folderMetaOk" => {
            let mm = arg(m, "m")?;
            Value::Bool(mm.truthy() && is_text(mm.get("path")) && mm.get("hash").is_some_and(hex64))
        }
        "folderEntries" => {
            let (legacy, sealed) = (arg(m, "legacy")?, arg(m, "sealed")?);
            answer(folder_entries(&legacy, &sealed))
        }
        "folderRow" => {
            let f = arg(m, "f")?;
            Value::String(if !f.truthy() || !is_text(f.get("id")) {
                "skip"
            } else if matches!(f.get("legacy"), Some(Jv::Num(n)) if *n == 1.0) {
                "legacy"
            } else if f.get("meta").and_then(Jv::as_str).is_some_and(|x| !x.is_empty()) {
                "sealed"
            } else {
                "skip"
            }.into())
        }
        "folderList" => answer(folder_list(&arg(m, "rows")?)),
        "entryWaits" => Value::Bool(!flag(m, "known")?),
        "changeMeta" => {
            let (name, device) = (flag(m, "name")?, flag(m, "device")?);
            Value::Bool(name || device)
        }
        "legacyOut" => {
            let (remove, known) = (arg(m, "remove")?, arg(m, "known")?);
            answer(Jv::Arr(list(&remove).iter().filter(|p| list(&known).iter().any(|k| k.strict_eq(p))).cloned().collect()))
        }
        "changeResult" => {
            let (out, missing, path_of) = (arg(m, "out")?, arg(m, "missing")?, arg(m, "pathOf")?);
            let removed = num(m, "removed")?;
            let named = |ids: Option<&Jv>| -> Vec<Jv> {
                ids.map(|v| list(v).iter().map(|id| id.as_str().and_then(|s| path_of.get(&String::from_utf16_lossy(s))).cloned().unwrap_or_else(|| id.clone())).collect()).unwrap_or_default()
            };
            let put = match out.get("put") {
                None | Some(Jv::Null) => 0.0,
                Some(p) => to_num(p),
            };
            let mut o = Jv::obj();
            o.set("put", Jv::Num(put));
            o.set("removed", Jv::Num(removed));
            let mut miss: Vec<Jv> = list(&missing).to_vec();
            miss.extend(named(out.get("missing")));
            o.set("missing", Jv::Arr(miss));
            o.set("refused", Jv::Arr(named(out.get("refused"))));
            answer(Jv::Obj(o))
        }
        "dropOk" => {
            let (sealed, legacy) = (flag(m, "sealed")?, flag(m, "legacy")?);
            Value::Bool(sealed && legacy)
        }
        "folderArrived" => {
            let kind = m.string("kind").map_err(bad)?;
            let ct = arg(m, "ctHash")?;
            Value::Bool(kind == "ok" && ct.truthy())
        }
        _ => return Ok(None),
    }))
}

// ── 5200o: the reseal round ───────────────────────────────────────────────────

/// A round at most this often per Nest.
pub const RESEAL_GAP_MS: f64 = 2.0 * 60_000.0;
/// The lease a round takes on the Nest (one device at a time).
pub const RESEAL_LEASE_MS: f64 = 10.0 * 60_000.0;
/// At most this many contents per round …
pub const RESEAL_ROUND_ITEMS: f64 = 40.0;
/// … and this many bytes.
pub const RESEAL_ROUND_BYTES: f64 = 512.0 * 1024.0 * 1024.0;
/// The order of one content's move: nothing goes before its sealed copy is proven.
pub const RESEAL_CHAIN: [&str; 5] = ["read", "seal", "prove", "move", "delete"];

/// `String(v)` for the values a Nest's plain row carries.
fn js_string(v: &Jv) -> Vec<u16> {
    match v {
        Jv::Str(s) => s.clone(),
        Jv::Num(_) | Jv::Bool(_) | Jv::Null => v.text().encode_utf16().collect(),
        Jv::Arr(a) => {
            let parts: Vec<String> = a.iter().map(|x| if matches!(x, Jv::Null) { String::new() } else { String::from_utf16_lossy(&js_string(x)) }).collect();
            parts.join(",").encode_utf16().collect()
        }
        Jv::Obj(_) => "[object Object]".encode_utf16().collect(),
    }
}

fn plain_row_obj(o: &Jv) -> Jv {
    let or = |k: &str, d: &str| match o.get(k) {
        None | Some(Jv::Null) => Jv::s(d),
        Some(v) => Jv::Str(js_string(v)),
    };
    let mut r = Jv::obj();
    r.set("area", or("area", "documents"));
    r.set("name", or("name", ""));
    r.set("mime", or("mime", ""));
    Jv::Obj(r)
}

/// What lies there in plain: per content its own row (it wins over a folder file's) and its folder entries.
fn reseal_want(objects: &Jv, folders: &Jv) -> Jv {
    let mut want: Vec<(Jv, Jv, Vec<Jv>)> = Vec::new();
    let slot = |want: &mut Vec<(Jv, Jv, Vec<Jv>)>, h: &Jv| -> usize {
        match want.iter().position(|(k, _, _)| k.strict_eq(h)) {
            Some(i) => i,
            None => {
                want.push((h.clone(), Jv::Null, Vec::new()));
                want.len() - 1
            }
        }
    };
    for o in list(objects) {
        let legacy = matches!(o.get("legacy"), Some(Jv::Num(n)) if *n == 1.0);
        let Some(h) = o.get("hash").filter(|h| legacy && hex64(h)) else { continue };
        let i = slot(&mut want, h);
        let had = &want[i].1;
        if matches!(had, Jv::Null) || had.get("area").is_some_and(|a| a.is_str("folders")) {
            want[i].1 = plain_row_obj(o);
        }
    }
    for fe in list(folders) {
        let (f, entries) = (fe.get("f").cloned().unwrap_or(Jv::Null), fe.get("entries").cloned().unwrap_or(Jv::Null));
        for e in list(&entries) {
            let (Some(p), Some(h)) = (e.get("path").filter(|p| p.as_str().is_some()), e.get("hash").filter(|h| hex64(h))) else { continue };
            let mut row = Jv::obj();
            row.set("folder", f.get("id").cloned().unwrap_or(Jv::Null));
            row.set("name", text_or(f.get("name"), Jv::Null));
            row.set("device", text_or(f.get("device"), Jv::Null));
            row.set("path", p.clone());
            row.set("size", Jv::Num(num_or0(e.get("size"))));
            row.set("mtime", Jv::Num(num_or0(e.get("mtime"))));
            let i = slot(&mut want, h);
            want[i].2.push(Jv::Obj(row));
        }
    }
    Jv::Arr(want.into_iter().map(|(h, obj, entries)| {
        let mut o = Jv::obj();
        o.set("hash", h);
        o.set("obj", obj);
        o.set("entries", Jv::Arr(entries));
        Jv::Obj(o)
    }).collect())
}

fn reseal_query(q: &str, m: &mut Obj) -> Result<Option<Value>, CoreError> {
    let flag = |m: &mut Obj, k: &str| m.bool(k).map_err(bad);
    Ok(Some(match q {
        "resealLimits" => {
            let mut o = Jv::obj();
            o.set("gapMs", Jv::Num(RESEAL_GAP_MS));
            o.set("leaseMs", Jv::Num(RESEAL_LEASE_MS));
            o.set("items", Jv::Num(RESEAL_ROUND_ITEMS));
            o.set("bytes", Jv::Num(RESEAL_ROUND_BYTES));
            o.set("againMs", Jv::Num(RESEAL_GAP_MS + 1000.0));
            answer(Jv::Obj(o))
        }
        "resealGate" => {
            let resealing = flag(m, "resealing")?;
            let at = arg(m, "at")?;
            let now = num(m, "now")?;
            let last = if let Jv::Num(a) = at { a } else { 0.0 };
            Value::Bool(!resealing && !(now - last < RESEAL_GAP_MS))
        }
        "resealAgain" => {
            let (moved, left) = (num(m, "moved")?, num(m, "left")?);
            let stopped = flag(m, "stopped")?;
            Value::Bool(moved > 0.0 && left > 0.0 && !stopped)
        }
        "resealDevice" => {
            let id = arg(m, "id")?;
            let raw: Vec<u16> = match &id {
                Jv::Null => "device".encode_utf16().collect(),
                v => js_string(v),
            };
            let kept: Vec<u16> = raw.into_iter().filter(|&c| matches!(c, 0x30..=0x39 | 0x41..=0x5a | 0x61..=0x7a | 0x5f | 0x2d)).take(80).collect();
            Value::String(if kept.is_empty() { "device".into() } else { String::from_utf16_lossy(&kept) })
        }
        "plainFolders" => {
            let folders = arg(m, "folders")?;
            answer(Jv::Arr(list(&folders).iter().filter(|f| f.truthy() && matches!(f.get("legacy"), Some(Jv::Num(n)) if *n == 1.0) && f.get("id").is_some_and(|i| i.as_str().is_some())).cloned().collect()))
        }
        "resealWant" => {
            let (objects, folders) = (arg(m, "objects")?, arg(m, "folders")?);
            answer(reseal_want(&objects, &folders))
        }
        "resealNext" => {
            let (stopped, defer) = (flag(m, "stopped")?, flag(m, "defer")?);
            let (count, budget) = (num(m, "count")?, num(m, "budget")?);
            let mut o = Jv::obj();
            let left = stopped || count >= RESEAL_ROUND_ITEMS || budget <= 0.0 || defer;
            o.set("do", Jv::s(if left { "left" } else { "go" }));
            // The lease runs on with the work; a refusal means another device took over.
            o.set("lease", Jv::Bool(!left && count > 0.0));
            answer(Jv::Obj(o))
        }
        "resealAfter" => {
            let done = flag(m, "done")?;
            let (size, budget) = (num(m, "size")?, num(m, "budget")?);
            let mut o = Jv::obj();
            o.set("budget", Jv::Num(if size != 0.0 && !size.is_nan() { budget - size } else { budget }));
            o.set("moved", Jv::Bool(done));
            answer(Jv::Obj(o))
        }
        "resealDropFolders" => Value::Bool(num(m, "left")? == 0.0),
        "resealUpload" => {
            let (obj, first) = (arg(m, "obj")?, arg(m, "firstPath")?);
            let blob_type = m.string("blobType").map_err(bad)?;
            let has = obj.truthy();
            let area = obj.get("area");
            let area_out = match area {
                Some(a) if a.is_str("photos") || a.is_str("videos") || a.is_str("documents") => a.clone(),
                _ if has => Jv::s("documents"),
                _ => Jv::s("folders"),
            };
            let name = match obj.get("name") {
                Some(n) if n.truthy() => n.clone(),
                _ => match first.as_str() {
                    Some(p) => {
                        let last: Vec<u16> = p.rsplit(|&c| c == 0x2f).next().unwrap_or(&[]).to_vec();
                        if last.is_empty() { Jv::s("") } else { Jv::Str(last) }
                    }
                    None => Jv::s(""),
                },
            };
            let mime = match obj.get("mime") {
                Some(t) if t.truthy() => t.clone(),
                _ if !blob_type.is_empty() => Jv::s(&blob_type),
                _ => Jv::s("application/octet-stream"),
            };
            let mut o = Jv::obj();
            o.set("area", area_out);
            o.set("name", name);
            o.set("mime", mime);
            o.set("pin", Jv::Bool(has && !area.is_some_and(|a| a.is_str("folders"))));
            answer(Jv::Obj(o))
        }
        "resealChain" => answer(Jv::Arr(RESEAL_CHAIN.iter().map(|s| Jv::s(s)).collect())),
        "resealSealed" => {
            let kind = m.string("kind").map_err(bad)?;
            let ct = arg(m, "ctHash")?;
            Value::Bool(kind == "ok" && ct.truthy())
        }
        "resealMoved" => {
            let put = arg(m, "put")?;
            // `!put || put.put < 1`: a count that is not there (NaN) is no refusal.
            let n = put.get("put").map(to_num).unwrap_or(f64::NAN);
            Value::Bool(put.truthy() && !(n < 1.0))
        }
        _ => return Ok(None),
    }))
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    if let Some(v) = reseal_query(q, m)? {
        return Ok(v);
    }
    if let Some(v) = lists_query(q, m)? {
        return Ok(v);
    }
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
