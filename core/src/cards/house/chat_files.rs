//! House chat large files and the attachment transport's records, slice d
//! (card 6 6.141 part 7d, 4014d) — `space-chat-files.ts` (870) and
//! `space-attachment-transfer.ts` (536c/536d).
//!
//! * **The doors** for a file request (`space-chat-file-want`) and a file
//!   piece (`space-chat-file-chunk`) from outside: the frame's kind, the
//!   channel of the room it came from exactly, a piece only for me (the relay
//!   scatters it to everyone in the room), ids of 1–256 units, a safe whole
//!   index, a piece sealed under a sender key or MLS — never plain — whose
//!   sealed block is at most 64 KiB; nothing but the form is taken over.
//! * **The transfer id** `space:<channel>|<message>`, a chunked file (a
//!   signed fingerprint) and local bytes; which transfers this device still
//!   wants (in the history, bytes still missing) — the chunk store's sweep
//!   keeps exactly these.
//! * **The consent** `aregoland_space_file_consent`: the person's yes to a
//!   large file, one stamp per file, 30 days, the newest 200 kept — and
//!   whether to fetch by itself (under the device's limit, asked of the web as
//!   `mayAutoFetch`, or with a yes).
//! * **The attachment records:** the storage key
//!   `room-task-attachments/<house>/<id>`, the provider chain of a house's
//!   attachment folder as upload candidates (only providers that transfer
//!   directly — asked as `direct` — by position, no server URL), the folder
//!   to address (the one recorded at upload, else the house's), and what
//!   setting a folder writes (its direct providers by position; none, and
//!   nothing is set; written only when it differs).
//!
//! The transport (lines, timers, buffers, sealing), the media and chunk
//! stores, the cloud calls and the house store's loader stay on the web.

use super::js;
use super::roles::{Run, S};
use super::sync::ask::arg_text;
use super::sync::members::{dot, elements, truthy};
use crate::cards::cooking::jsx::{v8_sort, Lit};
use crate::cards::dashboard::{read_local, write_local};
use crate::cards::people::js::number;
use crate::doors::keys;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;

pub const OPS: [&str; 15] = [
    "acceptFileWant", "acceptFileChunk", "fileTransferId", "isChunkedFileMessage", "hasLocalBytes", "collectWantedFileTransfers", "rememberFileConsent",
    "hasFileConsent", "forgetFileConsent", "shouldAutoRequestFrom", "attachmentStorageKey", "attachmentChainFrom", "attachmentFolderIdIn",
    "attachmentFolderNext", "attachmentHasChain",
];
pub const WRITERS: [&str; 2] = ["rememberFileConsent", "forgetFileConsent"];

pub const FILE_WANT_TYPE: &str = "space-chat-file-want";
pub const FILE_CHUNK_TYPE: &str = "space-chat-file-chunk";
pub const MAX_CHUNK_SEALED_CHARS: usize = 64 * 1024;
const MAX_ID_CHARS: usize = 256;
pub const CONSENT_MAX: usize = 200;
pub const CONSENT_TTL_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;
pub const ATTACHMENT_STORAGE_PREFIX: &str = "room-task-attachments";
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn is_id(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(t)) if !t.is_empty() && t.len() <= MAX_ID_CHARS)
}

fn is_index(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Num(n)) if n.fract() == 0.0 && n.abs() <= MAX_SAFE && *n >= 0.0)
}

fn eq(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => a.strict_eq(b),
        (None, None) => true,
        _ => false,
    }
}

/// The frame as an object the doors read, or `None` (`!raw || typeof raw !== "object"`).
fn frame(raw: Option<&Jv>) -> Option<&Jv> {
    raw.filter(|v| v.truthy() && matches!(v, Jv::Obj(_) | Jv::Arr(_)))
}

fn bound(f: &Jv, channel: Option<&Jv>) -> bool {
    truthy(channel) && eq(f.get("channelId"), channel)
}

/// `acceptFileWant(raw, channelId)`.
fn accept_want(raw: Option<&Jv>, channel: Option<&Jv>) -> Jv {
    let Some(f) = frame(raw) else { return Jv::Null };
    if !matches!(f.get("type"), Some(Jv::Str(t)) if *t == u16s(FILE_WANT_TYPE)) || !bound(f, channel) {
        return Jv::Null;
    }
    if !is_id(f.get("msgId")) || !is_id(f.get("fileHash")) || !is_id(f.get("requesterId")) || !is_index(f.get("fromIdx")) {
        return Jv::Null;
    }
    let mut o = Lit::new();
    o.set("type", Some(s(FILE_WANT_TYPE)))
        .set("channelId", channel.cloned())
        .set("msgId", f.get("msgId").cloned())
        .set("fileHash", f.get("fileHash").cloned())
        .set("fromIdx", f.get("fromIdx").cloned())
        .set("requesterId", f.get("requesterId").cloned());
    o.done()
}

/// `acceptFileChunk(raw, channelId, myDeviceId)`.
fn accept_chunk(raw: Option<&Jv>, channel: Option<&Jv>, me: Option<&Jv>) -> Jv {
    let Some(f) = frame(raw) else { return Jv::Null };
    if !matches!(f.get("type"), Some(Jv::Str(t)) if *t == u16s(FILE_CHUNK_TYPE)) || !bound(f, channel) {
        return Jv::Null;
    }
    if !truthy(me) || !eq(f.get("targetId"), me) {
        return Jv::Null;
    }
    if !is_id(f.get("msgId")) || !is_id(f.get("senderId")) || !is_index(f.get("idx")) {
        return Jv::Null;
    }
    let mut o = Lit::new();
    o.set("type", Some(s(FILE_CHUNK_TYPE)))
        .set("channelId", channel.cloned())
        .set("msgId", f.get("msgId").cloned())
        .set("targetId", me.cloned())
        .set("senderId", f.get("senderId").cloned())
        .set("idx", f.get("idx").cloned());
    let obj = |k: &str| f.get(k).filter(|v| v.truthy() && matches!(v, Jv::Obj(_) | Jv::Arr(_)));
    let sealed;
    if let Some(enc) = obj("enc").filter(|e| matches!(e.get("iv"), Some(Jv::Str(_))) && matches!(e.get("ct"), Some(Jv::Str(_)))) {
        let mut e = Lit::new();
        e.set("algo", Some(s("aes-gcm-v1"))).set("iv", enc.get("iv").cloned()).set("ct", enc.get("ct").cloned());
        o.set("enc", Some(e.done()));
        sealed = enc.get("ct").and_then(Jv::as_str).map_or(0, <[u16]>::len);
    } else if let Some(mls) = obj("mls").filter(|m| matches!(m.get("msg"), Some(Jv::Str(_)))) {
        // `Number(mls.epoch) || 0`.
        let n = number(mls.get("epoch"));
        let mut m = Lit::new();
        m.set("algo", Some(s("mls-rfc9420-v1"))).set("msg", mls.get("msg").cloned()).set("epoch", Some(Jv::Num(if n.is_nan() || n == 0.0 { 0.0 } else { n })));
        o.set("mls", Some(m.done()));
        sealed = mls.get("msg").and_then(Jv::as_str).map_or(0, <[u16]>::len);
    } else {
        return Jv::Null; // never plain over the relay
    }
    if sealed > MAX_CHUNK_SEALED_CHARS {
        return Jv::Null;
    }
    o.done()
}

fn transfer_id(ch: Option<&Jv>, msg: Option<&Jv>) -> U16 {
    let mut t = u16s("space:");
    t.extend(js::string_of(ch));
    t.extend(u16s("|"));
    t.extend(js::string_of(msg));
    t
}

/// `isChunkedFileMessage(msg)`: a non-empty text fingerprint.
fn chunked(msg: Option<&Jv>) -> S<bool> {
    Ok(matches!(dot(msg, "fileHash")?, Some(Jv::Str(t)) if !t.is_empty()))
}

/// `hasLocalBytes(msg)`: `!!(msg.mediaId ?? msg.fileData)`.
fn local_bytes(msg: Option<&Jv>) -> S<bool> {
    Ok(match dot(msg, "mediaId")? {
        None | Some(Jv::Null) => truthy(dot(msg, "fileData")?.as_ref()),
        v => truthy(v.as_ref()),
    })
}

/// `collectWantedFileTransfers()`: the ids, in the order the history holds them.
fn wanted(r: &Run) -> S<Jv> {
    let all = match read_local(r.cx, &keys::AREGOLAND_SPACE_CHATS).map(|t| Jv::parse(&t)) {
        Some(Some(v @ Jv::Obj(_))) => v,
        _ => Jv::Obj(Jv::obj()),
    };
    let mut out: Vec<Jv> = Vec::new();
    for (ch, list) in all.spread().iter() {
        let items = match list {
            Jv::Null => Vec::new(),
            v => js::iterate(v)?,
        };
        for m in &items {
            if chunked(Some(m))? && !local_bytes(Some(m))? {
                let id = Jv::Str(transfer_id(Some(&s(ch)), dot(Some(m), "id")?.as_ref()));
                if !out.iter().any(|x| x.strict_eq(&id)) {
                    out.push(id);
                }
            }
        }
    }
    Ok(Jv::Arr(out))
}

// ── the consent ─────────────────────────────────────────────────────────────

fn consent_key(ch: Option<&Jv>, msg: Option<&Jv>) -> String {
    let mut t = js::string_of(ch);
    t.extend(u16s("|"));
    t.extend(js::string_of(msg));
    crate::jsv::jv::lossy(&t)
}

/// `readConsent()`: only finite numbers.
fn read_consent(r: &Run) -> Jv {
    let mut out = Jv::Obj(Jv::obj());
    let raw = read_local(r.cx, &keys::AREGOLAND_SPACE_FILE_CONSENT).filter(|t| !t.is_empty());
    if let Some(Some(Jv::Obj(parsed))) = raw.map(|t| Jv::parse(&t)) {
        for (k, v) in parsed.iter() {
            if matches!(v, Jv::Num(n) if n.is_finite()) {
                let _ = js::assign(&mut out, k, v.clone());
            }
        }
    }
    out
}

fn write_consent(r: &Run, all: &Jv) {
    if r.write {
        write_local(r.cx, &keys::AREGOLAND_SPACE_FILE_CONSENT, &all.text());
    }
}

fn remember(r: &Run, ch: Option<&Jv>, msg: Option<&Jv>) -> S<()> {
    let mut all = read_consent(r);
    let now = r.at;
    let old: Vec<String> = all.spread().iter().filter(|(_, v)| now - number(Some(v)) > CONSENT_TTL_MS).map(|(k, _)| k.to_string()).collect();
    for k in old {
        js::delete(&mut all, &k)?;
    }
    js::assign(&mut all, &consent_key(ch, msg), Jv::Num(now))?;
    let keys: Vec<String> = all.spread().iter().map(|(k, _)| k.to_string()).collect();
    if keys.len() > CONSENT_MAX {
        let at = |k: &Jv| number(all.get(&crate::jsv::jv::lossy(k.as_str().unwrap_or(&[]))));
        let mut order: Vec<Jv> = keys.iter().map(|k| s(k)).collect();
        v8_sort(&mut order, &mut |a, b| at(a) - at(b) < 0.0);
        let drop: Vec<String> = order[..keys.len() - CONSENT_MAX].iter().map(|k| crate::jsv::jv::lossy(k.as_str().unwrap_or(&[]))).collect();
        for k in drop {
            js::delete(&mut all, &k)?;
        }
    }
    write_consent(r, &all);
    Ok(())
}

fn has_consent(r: &Run, ch: Option<&Jv>, msg: Option<&Jv>) -> bool {
    matches!(read_consent(r).get(&consent_key(ch, msg)), Some(Jv::Num(at)) if r.at - at <= CONSENT_TTL_MS)
}

fn forget(r: &Run, ch: Option<&Jv>, msg: Option<&Jv>) -> S<()> {
    let mut all = read_consent(r);
    let k = consent_key(ch, msg);
    if all.get(&k).is_none() {
        return Ok(());
    }
    js::delete(&mut all, &k)?;
    write_consent(r, &all);
    Ok(())
}

/// `shouldAutoRequestFrom(channelId, msg)` — the device's limit asked as `mayAutoFetch`.
fn auto(r: &mut Run, ch: Option<&Jv>, msg: Option<&Jv>) -> S<bool> {
    if !chunked(msg)? || local_bytes(msg)? {
        return Ok(false);
    }
    let size = match dot(msg, "fileSize")? {
        None | Some(Jv::Null) => Jv::Num(0.0),
        Some(v) => v,
    };
    if r.check("mayAutoFetch", vec![arg_text(Some(&size))]) {
        return Ok(true);
    }
    Ok(has_consent(r, ch, dot(msg, "id")?.as_ref()))
}

// ── the attachment records ──────────────────────────────────────────────────

fn storage_key(space: Option<&Jv>, id: Option<&Jv>) -> U16 {
    let mut t = u16s(ATTACHMENT_STORAGE_PREFIX);
    t.extend(u16s("/"));
    t.extend(js::string_of(space));
    t.extend(u16s("/"));
    t.extend(js::string_of(id));
    t
}

/// The providers that transfer directly, sorted by position (`(a, b) => a.position - b.position`).
fn direct_sorted(r: &mut Run, list: Option<&Jv>, with: &dyn Fn(&Jv) -> S<Jv>) -> S<Vec<Jv>> {
    let mut out = Vec::new();
    for p in elements(list)? {
        let provider = dot(Some(p), "provider")?;
        if r.check("direct", vec![arg_text(provider.as_ref())]) {
            out.push(with(p)?);
        }
    }
    let pos = |v: &Jv| number(v.get("position"));
    v8_sort(&mut out, &mut |a, b| pos(a) - pos(b) < 0.0);
    Ok(out)
}

/// `attachmentChainFrom(folder, storageKey)`.
fn chain(r: &mut Run, folder: Option<&Jv>, key: Option<&Jv>) -> S<Jv> {
    if !truthy(folder) {
        return Ok(Jv::Null);
    }
    let providers = dot(folder, "providers")?;
    let key = key.cloned();
    let candidates = direct_sorted(r, providers.as_ref(), &|p| {
        let mut c = Lit::new();
        c.set("position", dot(Some(p), "position")?).set("provider", dot(Some(p), "provider")?).set("storage_key", key.clone()).set("upload_url", Some(s("")));
        Ok(c.done())
    })?;
    if candidates.is_empty() {
        return Ok(Jv::Null);
    }
    let mut o = Lit::new();
    o.set("folderId", dot(folder, "folderId")?).set("candidates", Some(Jv::Arr(candidates)));
    Ok(o.done())
}

/// `attachmentFolderIdIn(folder, recorded)`.
fn folder_id(folder: Option<&Jv>, recorded: Option<&Jv>) -> S<Jv> {
    if truthy(recorded) {
        return Ok(recorded.unwrap().clone());
    }
    Ok(match folder {
        None | Some(Jv::Null) => Jv::Null,
        f => match dot(f, "folderId")? {
            None | Some(Jv::Null) => Jv::Null,
            Some(v) => v,
        },
    })
}

/// `attachmentFolderNext(folderId, chain, cur)`.
fn folder_next(r: &mut Run, id: Option<&Jv>, list: Option<&Jv>, cur: Option<&Jv>) -> S<Jv> {
    let mut next = None;
    if truthy(id) {
        let providers = direct_sorted(r, list, &|p| {
            let mut c = Lit::new();
            c.set("position", dot(Some(p), "position")?).set("provider", dot(Some(p), "provider")?);
            Ok(c.done())
        })?;
        if providers.is_empty() {
            let mut o = Lit::new();
            o.set("changed", Some(Jv::Bool(false)));
            return Ok(o.done());
        }
        let mut n = Lit::new();
        n.set("folderId", id.cloned()).set("providers", Some(Jv::Arr(providers)));
        next = Some(n.done());
    }
    let text = |v: Option<&Jv>| match v {
        None | Some(Jv::Null) => "null".to_string(),
        Some(v) => v.text(),
    };
    let mut o = Lit::new();
    if text(cur) == text(next.as_ref()) {
        o.set("changed", Some(Jv::Bool(false)));
    } else {
        o.set("changed", Some(Jv::Bool(true))).set("next", next);
    }
    Ok(o.done())
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "acceptFileWant" => {
            let (raw, ch) = (a("raw")?, a("channelId")?);
            accept_want(raw.as_ref(), ch.as_ref())
        }
        "acceptFileChunk" => {
            let (raw, ch, me) = (a("raw")?, a("channelId")?, a("myDeviceId")?);
            accept_chunk(raw.as_ref(), ch.as_ref(), me.as_ref())
        }
        "fileTransferId" => {
            let (ch, msg) = (a("channelId")?, a("msgId")?);
            Jv::Str(transfer_id(ch.as_ref(), msg.as_ref()))
        }
        "isChunkedFileMessage" => Jv::Bool(chunked(a("msg")?.as_ref())?),
        "hasLocalBytes" => Jv::Bool(local_bytes(a("msg")?.as_ref())?),
        "collectWantedFileTransfers" => wanted(r)?,
        "rememberFileConsent" => {
            let (ch, msg) = (a("channelId")?, a("msgId")?);
            remember(r, ch.as_ref(), msg.as_ref())?;
            return Ok(None);
        }
        "hasFileConsent" => {
            let (ch, msg) = (a("channelId")?, a("msgId")?);
            Jv::Bool(has_consent(r, ch.as_ref(), msg.as_ref()))
        }
        "forgetFileConsent" => {
            let (ch, msg) = (a("channelId")?, a("msgId")?);
            forget(r, ch.as_ref(), msg.as_ref())?;
            return Ok(None);
        }
        "shouldAutoRequestFrom" => {
            let (ch, msg) = (a("channelId")?, a("msg")?);
            Jv::Bool(auto(r, ch.as_ref(), msg.as_ref())?)
        }
        "attachmentStorageKey" => {
            let (sp, id) = (a("spaceId")?, a("attachmentId")?);
            Jv::Str(storage_key(sp.as_ref(), id.as_ref()))
        }
        "attachmentChainFrom" => {
            let (f, k) = (a("folder")?, a("storageKey")?);
            chain(r, f.as_ref(), k.as_ref())?
        }
        "attachmentHasChain" => {
            let f = a("folder")?;
            Jv::Bool(!matches!(chain(r, f.as_ref(), Some(&s("")))?, Jv::Null))
        }
        "attachmentFolderIdIn" => {
            let (f, rec) = (a("folder")?, a("recorded")?);
            folder_id(f.as_ref(), rec.as_ref())?
        }
        "attachmentFolderNext" => {
            let (id, list, cur) = (a("folderId")?, a("chain")?, a("cur")?);
            folder_next(r, id.as_ref(), list.as_ref(), cur.as_ref())?
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

