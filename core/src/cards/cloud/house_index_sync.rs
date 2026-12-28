//! The house cloud index sync's rules around the index (N2, 5201c, card 10
//! 10.53) — questions of part `houseIndex`, from the web app's
//! `space-cloud-index-sync.ts`.
//!
//! The index itself is [`super::house_index`]. Here: who gets an index push
//! and who counts as a member on receive (the house record comes in as JSON
//! and is read with card 6's `memberHasDevice`); the sends held for want of a
//! line (3764v: which answers hold one, one per recipient and record, the
//! newer stays, at most 500, six hours, gone with the recipient); the
//! backfill's kinds and portions (1051e) and the healing of own open delete
//! requests made under the page's id (3835ed); a folder deletion refused
//! while its subtree holds a file here (4896k, card 10.16 — the subtree is
//! `house_api`'s, the one `deleteSpaceFolder` walks); the writes put back
//! until their folder is known (one per record, the newer wins, at most 500,
//! ten minutes, eight rounds) and the order of a snapshot's kinds.
//!
//! The web keeps the held map, the put-back list and the timers of this
//! session, the sends, the proofs (WebCrypto) and card 6's rights questions;
//! it asks each decision here.

use super::house_api::subtree;
use super::house_index::{stamp, HouseIndex, KINDS};
use super::house_secrets::member_has;
use super::index::{js_string, ts};
use super::Obj;
use crate::jsv::jv::{lossy, num_value, Jv};
use crate::transport::sync::json::parse_iso;
use crate::viewmodel::{Context, CoreError};
use serde_json::{json, Value};

/// Sends held for the line at most (the oldest goes).
pub const MAX_HELD_SENDS: usize = 500;
/// How long a held send is tried again.
pub const HELD_SEND_TTL_MS: f64 = 6.0 * 60.0 * 60.0 * 1000.0;
/// The beat of the retry while something is held.
pub const HELD_RETRY_MS: f64 = 30_000.0;
/// Writes put back for their folder at most (the oldest goes).
pub const MAX_DEFERRED: usize = 500;
/// How long a put-back write waits for its folder.
pub const DEFERRED_TTL_MS: f64 = 10.0 * 60.0 * 1000.0;
/// Rounds of the put-back list per message (a folder frees its subfolder).
pub const DEFERRED_ROUNDS: u32 = 8;
/// The kinds with a creator in the record — the backfill signs only these.
pub const AUTHORED_KINDS: [&str; 4] = ["folder", "file", "fileVersion", "fileDeleteRequest"];
/// Records signed before the backfill yields to the page.
pub const BACKFILL_CHUNK: u32 = 25;
/// Records signed per house opening at most.
pub const BACKFILL_MAX_PER_RUN: u32 = 500;

fn str_of(v: Option<&Jv>) -> Option<String> {
    v.and_then(Jv::as_str).map(lossy)
}

fn members(space: &Jv) -> Vec<Jv> {
    match space.get("members") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => Vec::new(),
    }
}

/// JavaScript's `String.prototype.trim` (white space, line ends and the BOM).
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `spaceRecipients`: the members' devices and the founder, in roster order,
/// each once, without this device and without `aregoland`; last, one of this
/// person's own further devices (6575: until then the device a person joined
/// with told its own siblings nothing — the send fans out to the rest of
/// them). No house: no one.
pub fn recipients(space: Option<&Jv>, me: &str) -> Vec<String> {
    let Some(space) = space else { return Vec::new() };
    let mut ids: Vec<String> = Vec::new();
    let mut add = |v: Option<&Jv>| {
        if let Some(v) = v.filter(|v| v.truthy()) {
            let id = js_string(Some(v));
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
    };
    for m in members(space) {
        add(m.get("deviceId"));
    }
    add(space.get("founderId"));
    ids.retain(|i| i != me && i != "aregoland");
    if let Some(own) = own_sibling(space, me).filter(|d| !ids.contains(d)) {
        ids.push(own);
    }
    ids
}

/// The first device beside `me` on the roster entry `me` stands on.
fn own_sibling(space: &Jv, me: &str) -> Option<String> {
    let row = members(space).into_iter().find(|m| member_has(m, me))?;
    let further = match row.get("memberDevices").and_then(|d| d.get("devices")) {
        Some(Jv::Arr(a)) => a.iter().filter_map(|d| str_of(d.get("deviceId"))).collect(),
        _ => Vec::new(),
    };
    str_of(row.get("deviceId")).into_iter().chain(further).find(|d| !d.is_empty() && d != me)
}

/// `isSpaceMember` (1051a): the founder or a device of a member of this
/// house; an unknown house or an empty id is no member (fail-closed).
pub fn is_member(space: Option<&Jv>, space_id: &str, device: &str) -> bool {
    let who = js_trim(device);
    if space_id.is_empty() || who.is_empty() {
        return false;
    }
    let Some(space) = space else { return false };
    if str_of(space.get("founderId")).is_some_and(|f| !f.is_empty() && f == who) {
        return true;
    }
    members(space).iter().any(|m| member_has(m, who))
}

/// `heldKey`: one held send per recipient, house, kind and record; a
/// removal and a write of the same record share it. Requests and snapshots
/// are not held (`None`) — they are asked again on their own.
pub fn held_key(recipient: &str, message: &Jv) -> Option<String> {
    let op = str_of(message.get("op"));
    let part = |k: &str| js_string(message.get(k));
    match op.as_deref() {
        Some("remove") => Some(format!("{recipient}|{}|{}|{}", part("space_id"), part("record_kind"), part("record_id"))),
        Some("add") | Some("update") => {
            let id = match message.get("record") {
                Some(r @ Jv::Obj(_)) => match r.get("id") {
                    None | Some(Jv::Null) => String::new(),
                    Some(v) => js_string(Some(v)),
                },
                _ => String::new(),
            };
            Some(format!("{recipient}|{}|{}|{id}", part("space_id"), part("record_kind")))
        }
        _ => None,
    }
}

/// JavaScript's `Number(x)` for the status field (`?? 0` first).
fn status_num(v: Option<&Jv>) -> f64 {
    match v {
        None | Some(Jv::Null) => 0.0,
        Some(Jv::Num(n)) => *n,
        Some(Jv::Bool(b)) => f64::from(u8::from(*b)),
        Some(Jv::Str(s)) => {
            let t = lossy(s);
            let t = js_trim(&t);
            if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) }
        }
        _ => f64::NAN,
    }
}

/// `lineFailed`: a send that failed for want of a line — no line, no seal,
/// a server error (5xx). An answer that went through, or an active refusal
/// (4xx), is not tried again.
pub fn line_failed(result: Option<&Jv>) -> bool {
    let Some(r) = result.filter(|r| r.truthy()) else { return false };
    if r.get("ok").is_some_and(Jv::truthy) {
        return false;
    }
    if r.get("reason").is_some_and(|x| x.is_str("rejected")) {
        return status_num(r.get("status")) >= 500.0;
    }
    true
}

/// `Date.parse` of a message's stamp (`?? ''`): `None` = NaN.
fn stamp_ms(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Str(s)) => parse_iso(&lossy(s)).map(|ms| ms as f64),
        _ => None,
    }
}

/// Where a new entry goes in a list kept in arrival order: `skip` = the
/// entry is not taken; else the one at `remove` goes, the entry is added at
/// the end, and the first `trim` go.
pub struct Place {
    pub skip: bool,
    pub remove: Option<usize>,
    pub trim: usize,
}

impl Place {
    fn value(&self) -> Value {
        json!({ "skip": self.skip, "remove": self.remove, "trim": self.trim })
    }
}

fn place(len: usize, found: Option<usize>, keeps_old: bool, max: usize) -> Place {
    if found.is_some() && keeps_old {
        return Place { skip: true, remove: None, trim: 0 };
    }
    let size = len - usize::from(found.is_some()) + 1;
    Place { skip: false, remove: found, trim: size.saturating_sub(max) }
}

/// `holdSend`: the held sends as `[key, ts]` in arrival order. A newer send
/// of the same record held already stays (the older does not replace it).
pub fn hold_place(held: &[Jv], key: &str, ts_in: Option<&Jv>) -> Place {
    let found = held.iter().position(|h| matches!(h, Jv::Arr(a) if a.first().is_some_and(|k| k.is_str(key))));
    let keeps_old = found.is_some_and(|i| {
        let had = match &held[i] {
            Jv::Arr(a) => stamp_ms(a.get(1)),
            _ => None,
        };
        matches!((had, stamp_ms(ts_in)), (Some(a), Some(b)) if a > b)
    });
    place(held.len(), found, keeps_old, MAX_HELD_SENDS)
}

/// `flushHeldSends`: a held send goes again only within its lifetime and
/// while its recipient — a member's device — still belongs to the house.
pub fn held_goes(since: f64, now: f64, recipient: &str, space: Option<&Jv>, me: &str) -> bool {
    let there = space.is_some_and(|s| is_member(Some(s), "held", recipient));
    !(now - since > HELD_SEND_TTL_MS) && there && recipient != me && recipient != "aregoland"
}

/// `deferWrite`: the put-back writes as `[kind, spaceId, id, at]` in arrival
/// order; one per kind, house and record — the held one stays when it is at
/// least as new (`at`, the record's own stamp).
pub fn defer_place(held: &[Jv], entry: &[Jv]) -> Place {
    let same = |h: &Jv| matches!(h, Jv::Arr(a) if a.len() >= 3 && entry.len() >= 3 && a[0] == entry[0] && a[1] == entry[1] && a[2] == entry[2]);
    let found = held.iter().position(same);
    let num = |v: Option<&Jv>| match v {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    };
    let keeps_old = found.is_some_and(|i| match &held[i] {
        Jv::Arr(a) => num(a.get(3)) >= num(entry.get(3)),
        _ => false,
    });
    place(held.len(), found, keeps_old, MAX_DEFERRED)
}

/// `drainDeferredWrites`: a put-back write is tried within ten minutes.
pub fn defer_goes(since: f64, now: f64) -> bool {
    !(now - since > DEFERRED_TTL_MS)
}

/// `healOwnDeleteRequests` (3835ed): this device's open delete requests that
/// name the page's id while the house knows it under its own, rewritten to
/// the house id with a new stamp (it wins over the stuck copy). A decided
/// request stays as it is; with the page's id the house's, nothing.
pub fn heal_requests(ix: &HouseIndex, space: &str, me: &str, page: &str, now: f64) -> Result<Vec<Jv>, CoreError> {
    if page.is_empty() || page == me {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for req in ix.read("fileDeleteRequest", space)? {
        if !req.get("requestedByDeviceId").is_some_and(|x| x.is_str(page)) || !req.get("status").is_some_and(|x| x.is_str("pending")) {
            continue;
        }
        let mut o = req.spread();
        o.set("requestedByDeviceId", Jv::s(me));
        out.push(stamp(&Jv::Obj(o), now));
    }
    Ok(out)
}

/// JavaScript's `Math.min` of two numbers (NaN wins).
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { f64::NAN } else { a.min(b) }
}

/// What a kept folder deletion asks of the web.
pub struct Kept {
    /// The folder signed anew (`stampUpdatedAt`), for a device that may write there.
    pub renewed: Option<Jv>,
    /// Its time anchor for the rights question.
    pub renewed_at: f64,
    /// Whom the snapshot goes to once the renewed folder went out.
    pub snapshot_to: Option<String>,
}

/// `keepFolderHoldingFiles` (4896k): a folder deletion is not taken while
/// the folder — still of this house and not newer than the deletion — holds
/// a file record anywhere in its subtree here. `None` = not this rule.
pub fn folder_kept(ix: &HouseIndex, proof: &Jv, at: f64, now: f64, space: &str, me: &str, clock: f64) -> Result<Option<Kept>, CoreError> {
    if !proof.get("record_kind").is_some_and(|k| k.is_str("folder")) {
        return Ok(None);
    }
    let Some(folder) = ix.read_one("folder", proof.get("record_id"))? else { return Ok(None) };
    if !folder.get("spaceId").is_some_and(|s| s.is_str(space)) || ts(folder.get("updatedAt")) > js_min(at, now) {
        return Ok(None);
    }
    let id: Vec<u16> = js_string(folder.get("id")).encode_utf16().collect();
    let sub = subtree(ix, space, &id)?;
    let holds = ix.read("file", space)?.iter().any(|f| matches!(f.get("folderId"), Some(Jv::Str(s)) if sub.contains(s)));
    if !holds {
        return Ok(None);
    }
    if me.is_empty() {
        return Ok(Some(Kept { renewed: None, renewed_at: now, snapshot_to: None }));
    }
    let renewed = stamp(&folder, clock);
    let renewed_at = match ts(renewed.get("updatedAt")) {
        x if x != 0.0 => x,
        _ => now,
    };
    let deleter = proof.get("signer_id").filter(|s| s.truthy()).map(|s| js_string(Some(s))).filter(|d| d != me);
    Ok(Some(Kept { renewed: Some(renewed), renewed_at, snapshot_to: deleter }))
}

// ── the questions (`{ houseIndex: … }`) ─────────────────────────────────────

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn jv(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud houseIndex: `{k}` is no JSON"))),
    }
}

fn text(m: &mut Obj, k: &str) -> Result<String, CoreError> {
    m.string(k).map_err(bad)
}

fn num(m: &mut Obj, k: &str) -> f64 {
    match m.value(k) {
        Some(Jv::Num(n)) => n,
        _ => f64::NAN,
    }
}

fn house(m: &mut Obj) -> Result<Option<Jv>, CoreError> {
    Ok(jv(m, "space")?.filter(Jv::is_obj))
}

fn list(v: Option<Jv>) -> Vec<Jv> {
    match v {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

pub(super) fn query(cx: &Context, q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let ix = HouseIndex::new(cx);
    Ok(match q {
        "syncPolicy" => json!({
            "heldRetryMs": num_value(HELD_RETRY_MS),
            "deferredRounds": DEFERRED_ROUNDS,
            "backfillKinds": AUTHORED_KINDS,
            "backfillChunk": BACKFILL_CHUNK,
            "backfillMax": BACKFILL_MAX_PER_RUN,
            "snapshotKinds": KINDS,
        }),
        "recipients" => {
            let (space, me) = (house(m)?, text(m, "me")?);
            json!(recipients(space.as_ref(), &me))
        }
        "isMember" => {
            let space = house(m)?;
            let (space_id, device) = (text(m, "spaceId")?, text(m, "deviceId")?);
            Value::Bool(is_member(space.as_ref(), &space_id, &device))
        }
        "heldKey" => {
            let (recipient, message) = (text(m, "recipient")?, jv(m, "message")?.unwrap_or(Jv::Null));
            held_key(&recipient, &message).map(Value::String).unwrap_or(Value::Null)
        }
        "lineFailed" => Value::Bool(line_failed(jv(m, "result")?.as_ref())),
        "holdPlace" => {
            let (held, key, ts_in) = (list(jv(m, "held")?), text(m, "key")?, jv(m, "ts")?);
            hold_place(&held, &key, ts_in.as_ref()).value()
        }
        "heldGoes" => {
            let (since, now) = (num(m, "since"), num(m, "now"));
            let (recipient, space, me) = (text(m, "recipient")?, house(m)?, text(m, "me")?);
            Value::Bool(held_goes(since, now, &recipient, space.as_ref(), &me))
        }
        "deferPlace" => {
            let (held, entry) = (list(jv(m, "held")?), list(jv(m, "entry")?));
            defer_place(&held, &entry).value()
        }
        "deferGoes" => {
            let (since, now) = (num(m, "since"), num(m, "now"));
            Value::Bool(defer_goes(since, now))
        }
        "healRequests" => {
            let (space, me, page) = (text(m, "spaceId")?, text(m, "me")?, text(m, "page")?);
            Value::String(Jv::Arr(heal_requests(&ix, &space, &me, &page, cx.clock.now() as f64)?).text())
        }
        "folderKept" => {
            let proof = jv(m, "proof")?.unwrap_or(Jv::Null);
            let (at, now, space, me) = (num(m, "at"), num(m, "now"), text(m, "spaceId")?, text(m, "me")?);
            match folder_kept(&ix, &proof, at, now, &space, &me, cx.clock.now() as f64)? {
                None => Value::Null,
                Some(k) => json!({
                    "renewed": k.renewed.map(|r| r.text()),
                    "renewedAt": num_value(k.renewed_at),
                    "snapshotTo": k.snapshot_to,
                }),
            }
        }
        other => return Err(bad(format!("cloud houseIndex question: unknown variant `{other}`"))),
    })
}
