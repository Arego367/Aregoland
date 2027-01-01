//! The house cloud's member→bridge relay (N2, 3835dg, card 10 10.56) — part
//! `houseRelay`, from the web app's `space-cloud-relay.ts`.
//!
//! A member without the storage secret moves its (folder-key encrypted)
//! bytes over an online BRIDGE device: member ↔ bridge ↔ storage. The core
//! holds the relay's rules: which storage keys a member may upload into, the
//! limits (1 GiB an upload, 3 open transfers a sender, 12 in all), the
//! offer's and the chunk's checks, the chunk plan, the assembly check, which
//! folders and download rooms a storage key really belongs to (from the house
//! index, part `houseIndex` — never the folder the member names), the
//! bridge's slots of the chain folder (from the secret store, part
//! `houseSecrets`), which other bridges a member asks, and the message
//! shapes. The streams, timers, transfer gate, storage adapters and the
//! room gates (card 6) stay on the web.

use super::house_index::HouseIndex;
use super::house_keys::load_policy;
use super::house_secrets::{bridges, Secrets};
use super::index::same;
use crate::cards::world::rec::js_string;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};

/// Raw bytes a chunk; coupled to the body limit of `POST /space-sync`.
pub const CHUNK_SIZE: f64 = 256.0 * 1024.0;
/// One relayed upload at most (the bridge holds the whole file in memory).
pub const MAX_UPLOAD_BYTES: f64 = 1024.0 * 1024.0 * 1024.0;
pub const MAX_TRANSFERS_PER_SENDER: f64 = 3.0;
pub const MAX_TRANSFERS_TOTAL: f64 = 12.0;
/// The key spaces a member may relay an upload into: the house's own objects.
const UPLOAD_KEY_PREFIXES: [&str; 4] = ["space-cloud", "room-task-attachments", "space-downloads", "space-images"];

fn units(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// `RELAY_KEY_TAIL`: segments of `[A-Za-z0-9_-][A-Za-z0-9._-]*` joined by `/`.
fn key_tail(tail: &[u16]) -> bool {
    let first = |c: u16| c < 128 && ((c as u8).is_ascii_alphanumeric() || c == b'_' as u16 || c == b'-' as u16);
    let rest = |c: u16| first(c) || c == b'.' as u16;
    tail.split(|&c| c == b'/' as u16).all(|seg| !seg.is_empty() && first(seg[0]) && seg[1..].iter().all(|&c| rest(c)))
}

/// `isRelayUploadKeyForSpace`: `<prefix>/<house>/<id>[/…]`, nothing else.
pub fn upload_key(space: Option<&Jv>, key: Option<&Jv>) -> bool {
    let (Some(Jv::Str(space)), Some(Jv::Str(key))) = (space, key) else { return false };
    if space.is_empty() || key.len() > 512 {
        return false;
    }
    for prefix in UPLOAD_KEY_PREFIXES {
        let mut head = units(prefix);
        head.push(b'/' as u16);
        head.extend_from_slice(space);
        head.push(b'/' as u16);
        if !key.starts_with(&head) {
            continue;
        }
        let tail = &key[head.len()..];
        let dot = units(".");
        let dots = units("..");
        return key_tail(tail) && !tail.split(|&c| c == b'/' as u16).any(|seg| seg == dot.as_slice() || seg == dots.as_slice());
    }
    false
}

/// A new transfer is admitted under both limits.
pub fn admit(open_of_sender: f64, open_total: f64) -> bool {
    !(open_of_sender >= MAX_TRANSFERS_PER_SENDER || open_total >= MAX_TRANSFERS_TOTAL)
}

fn whole(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) if n.is_finite() && n.fract() == 0.0 => Some(*n),
        _ => None,
    }
}

/// An upload offer's size, key and folder, before anything is looked up.
pub fn offer(space: Option<&Jv>, total: Option<&Jv>, key: Option<&Jv>, folder: Option<&Jv>, held: bool) -> bool {
    let size_ok = whole(total).is_some_and(|n| (0.0..=MAX_UPLOAD_BYTES).contains(&n));
    let folder_ok = matches!(folder, Some(Jv::Str(f)) if !f.is_empty());
    size_ok && upload_key(space, key) && folder_ok && !held
}

/// The highest chunk number an offer of `total` bytes allows (an empty file: one empty piece).
fn max_seq(total: f64) -> f64 {
    (total / CHUNK_SIZE).ceil().max(1.0) - 1.0
}

/// An arriving chunk's number and data type.
pub fn chunk_seq(total: f64, seq: Option<&Jv>, data_is_string: bool) -> bool {
    whole(seq).is_some_and(|s| s >= 0.0 && s <= max_seq(total)) && data_is_string
}

/// The bytes held after this piece, or none when it breaks the offer.
pub fn piece(total: f64, received: f64, before: f64, length: f64) -> Option<f64> {
    let now = received - before + length;
    if length > CHUNK_SIZE || now > total {
        None
    } else {
        Some(now)
    }
}

/// How a stream of `total` bytes is cut: (offset, length, last) for each frame.
pub fn plan(total: f64) -> Vec<(f64, f64, bool)> {
    let mut out = Vec::new();
    let mut off = 0.0;
    loop {
        let end = (off + CHUNK_SIZE).min(total);
        let last = off + CHUNK_SIZE >= total;
        out.push((off, (end - off).max(0.0), last));
        if last {
            return out;
        }
        off += CHUNK_SIZE;
    }
}

/// The bridge's check before it uploads: every piece there, the size the offer named.
pub fn assemble(lengths: &[Option<f64>], total: f64) -> Option<&'static str> {
    let mut sum = 0.0;
    for l in lengths {
        match l {
            None => return Some("incomplete"),
            Some(n) => sum += n,
        }
    }
    if sum != total {
        Some("size_mismatch")
    } else {
        None
    }
}

/// A storage that is full: the next candidate is tried.
pub fn full(status: f64) -> bool {
    status == 507.0 || status == 413.0
}

fn add(set: &mut Vec<Jv>, v: Option<&Jv>) {
    let v = v.cloned().unwrap_or(Jv::Null);
    if !set.iter().any(|x| x.strict_eq(&v)) {
        set.push(v);
    }
}

/// The real folders of a storage key from the house index — current files and
/// archived versions (a version lies in its file's folder), all hits, with or
/// without the provider (`resolveFoldersForStorageKey[Any]`).
pub fn folders(ix: &HouseIndex, space: &str, key: Option<&Jv>, provider: Option<Option<&Jv>>) -> Result<Vec<Jv>, CoreError> {
    let files = ix.read("file", space)?;
    let hit = |r: &Jv| same(r.get("storageKey"), key) && provider.map_or(true, |p| same(r.get("storageProvider"), p));
    let mut out = Vec::new();
    for r in &files {
        if hit(r) {
            add(&mut out, r.get("folderId"));
        }
    }
    for v in ix.read("fileVersion", space)? {
        if !hit(&v) {
            continue;
        }
        if let Some(parent) = files.iter().find(|f| same(f.get("id"), v.get("fileId"))) {
            add(&mut out, parent.get("folderId"));
        }
    }
    Ok(out)
}

fn digits(s: &[u16]) -> bool {
    !s.is_empty() && s.iter().all(|&c| (b'0' as u16..=b'9' as u16).contains(&c))
}

/// The rooms of download entries whose bytes lie under this key — the key or
/// one of its pieces (`<key>.c0`, `.c1`, …).
pub fn download_rooms(ix: &HouseIndex, space: &str, key: &[u16]) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for r in ix.read("download", space)? {
        let Some(k) = r.get("storageKey").filter(|k| k.truthy()) else { continue };
        let mut head = js_string(Some(k));
        head.extend(units(".c"));
        // `key.slice(r.storageKey.length + 2)`: a length only strings and lists have.
        let len = match k {
            Jv::Str(s) => s.len() + 2,
            Jv::Arr(a) => a.len() + 2,
            _ => 0,
        };
        let piece = key.starts_with(&head) && digits(key.get(len.min(key.len())..).unwrap_or(&[]));
        if matches!(k, Jv::Str(s) if s.as_slice() == key) || piece {
            add(&mut out, r.get("roomId"));
        }
    }
    Ok(out)
}

/// The secret slots of a folder's chain on this device (the top folder's
/// chain, 3764j), in store order or by position; with a provider, only its.
pub fn slots(cx: &Context, space: &str, folder: &str, provider: Option<Option<&Jv>>, sorted: bool) -> Result<Vec<Jv>, CoreError> {
    let chain = HouseIndex::new(cx).chain_folder(space, folder)?;
    let prefix = format!("{space}:{chain}:");
    let mut out: Vec<Jv> = Secrets::new(cx)
        .all()
        .into_iter()
        .filter(|r| r.get("id").and_then(Jv::as_str).is_some_and(|id| lossy(id).starts_with(&prefix)))
        .filter(|r| provider.map_or(true, |p| same(r.get("provider"), p)))
        .map(|r| {
            let mut o = Jv::obj();
            o.set("position", r.get("position").cloned().unwrap_or(Jv::Null));
            o.set("provider", r.get("provider").cloned().unwrap_or(Jv::Null));
            Jv::Obj(o)
        })
        .collect();
    if sorted {
        let pos = |r: &Jv| match r.get("position") {
            Some(Jv::Num(n)) => *n,
            _ => f64::NAN,
        };
        out.sort_by(|a, b| pos(a).partial_cmp(&pos(b)).unwrap_or(std::cmp::Ordering::Equal));
    }
    Ok(out)
}

/// The bridges a member asks: the house's bridges without this device.
pub fn other_bridges(cx: &Context, space_id: &str, space: Option<&Jv>, me: &str, now: f64) -> Vec<String> {
    let policy = load_policy(cx, space_id);
    bridges(space, policy.as_ref(), now).into_iter().filter(|d| !d.is_empty() && d != me).collect()
}

/// The fields of each message, in the order they go out.
fn fields_of(op: &str) -> Option<&'static [&'static str]> {
    Some(match op {
        "upload-offer" => &["folderId", "storageKey", "contentType", "totalBytes", "flow"],
        "upload-chunk" | "download-chunk" => &["seq", "data", "last"],
        "upload-result" => &["ok", "provider", "storage_key", "error"],
        "download-request" => &["folderId", "provider", "storageKey", "mimeType", "size"],
        "download-result" => &["ok", "error"],
        "reject" => &["reason"],
        // 5530mp: `flow` — this side counts the pieces it gets and says so.
        "download-go" | "accept" => &["flow"],
        // From whoever takes the pieces: the first one still missing; `again` — send from there once more.
        "progress" => &["next", "again"],
        // From the bridge while it loads from or writes to the storage.
        "busy" | "cancel" => &[],
        _ => return None,
    })
}

/// A relay message: `{ kind, space_id, requestId, op, …its fields }`.
pub fn message(op: &str, space: &Jv, request: &Jv, fields: Option<&Jv>) -> Option<Jv> {
    let names = fields_of(op)?;
    let mut o = Jv::obj();
    o.set("kind", Jv::s("space-cloud-relay"));
    o.set("space_id", space.clone());
    o.set("requestId", request.clone());
    o.set("op", Jv::s(op));
    for n in names {
        if let Some(v) = fields.and_then(|f| f.get(n)) {
            o.set(*n, v.clone());
        }
    }
    Some(Jv::Obj(o))
}

// ── the view-model interface ────────────────────────────────────────────────

use super::Obj;
use serde_json::{json, Value};

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn jv(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud houseRelay: `{k}` is no JSON"))),
    }
}

fn s(m: &mut Obj, k: &str) -> Result<String, CoreError> {
    m.string(k).map_err(bad)
}

fn n(m: &mut Obj, k: &str) -> Result<f64, CoreError> {
    match m.value(k) {
        Some(Jv::Num(x)) => Ok(x),
        _ => Err(bad(format!("cloud houseRelay: `{k}` is no number"))),
    }
}

fn b(m: &mut Obj, k: &str) -> Result<bool, CoreError> {
    m.bool(k).map_err(bad)
}

fn num(x: f64) -> Value {
    crate::jsv::jv::num_value(x)
}

fn list_text(v: Vec<Jv>) -> Value {
    Value::String(Jv::Arr(v).text())
}

/// `provider` with `anyProvider`: none = every provider; else the given value (absent = `undefined`).
fn provider(m: &mut Obj) -> Result<Option<Option<Jv>>, CoreError> {
    let p = jv(m, "provider")?;
    Ok(if b(m, "anyProvider")? { None } else { Some(p) })
}

pub(super) fn query(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let now = cx.clock.now() as f64;
    Ok(match q {
        "uploadKey" => {
            let (space, key) = (jv(m, "spaceId")?, jv(m, "storageKey")?);
            Value::Bool(upload_key(space.as_ref(), key.as_ref()))
        }
        "admit" => {
            let (a, t) = (n(m, "openOfSender")?, n(m, "openTotal")?);
            Value::Bool(admit(a, t))
        }
        "offer" => {
            let (space, total, key, folder) = (jv(m, "spaceId")?, jv(m, "totalBytes")?, jv(m, "storageKey")?, jv(m, "folderId")?);
            Value::Bool(offer(space.as_ref(), total.as_ref(), key.as_ref(), folder.as_ref(), b(m, "held")?))
        }
        "chunkSeq" => {
            let (total, seq) = (n(m, "totalBytes")?, jv(m, "seq")?);
            Value::Bool(chunk_seq(total, seq.as_ref(), b(m, "dataIsString")?))
        }
        "piece" => {
            let (t, r, bf, l) = (n(m, "totalBytes")?, n(m, "receivedBytes")?, n(m, "before")?, n(m, "length")?);
            piece(t, r, bf, l).map(num).unwrap_or(Value::Null)
        }
        "plan" => Value::Array(plan(n(m, "total")?).into_iter().map(|(o, l, last)| json!([num(o), num(l), last])).collect()),
        "assemble" => {
            let lengths: Vec<Option<f64>> = match jv(m, "lengths")? {
                Some(Jv::Arr(a)) => a.iter().map(|v| if let Jv::Num(x) = v { Some(*x) } else { None }).collect(),
                _ => Vec::new(),
            };
            assemble(&lengths, n(m, "totalBytes")?).map(|e| Value::String(e.into())).unwrap_or(Value::Null)
        }
        "full" => Value::Bool(full(n(m, "status")?)),
        "folders" => {
            let (space, key) = (s(m, "spaceId")?, jv(m, "storageKey")?);
            let p = provider(m)?;
            list_text(folders(&HouseIndex::new(cx), &space, key.as_ref(), p.as_ref().map(|p| p.as_ref()))?)
        }
        "downloadRooms" => {
            let space = s(m, "spaceId")?;
            let key = match jv(m, "storageKey")? {
                Some(Jv::Str(k)) => k,
                _ => return Err(bad("cloud houseRelay: `storageKey` is no string".into())),
            };
            list_text(download_rooms(&HouseIndex::new(cx), &space, &key)?)
        }
        "slots" => {
            let (space, folder) = (s(m, "spaceId")?, s(m, "folderId")?);
            let p = provider(m)?;
            let sorted = b(m, "sorted")?;
            list_text(slots(cx, &space, &folder, p.as_ref().map(|p| p.as_ref()), sorted)?)
        }
        "otherBridges" => {
            let space_id = s(m, "spaceId")?;
            let space = jv(m, "space")?.filter(|s| s.is_obj());
            json!(other_bridges(cx, &space_id, space.as_ref(), &s(m, "me")?, now))
        }
        "message" => {
            let (op, space, request) = (s(m, "op")?, jv(m, "spaceId")?.unwrap_or(Jv::Null), jv(m, "requestId")?.unwrap_or(Jv::Null));
            let fields = jv(m, "fields")?;
            match message(&op, &space, &request, fields.as_ref()) {
                Some(msg) => Value::String(msg.text()),
                None => return Err(bad(format!("cloud houseRelay: unknown message `{op}`"))),
            }
        }
        // 5201d: the relay's flow rules.
        other => return super::house_relay_flow::query(cx, other, m),
    })
}
