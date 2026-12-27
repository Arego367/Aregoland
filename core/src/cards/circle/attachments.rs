//! The group attachments' records (11.20, 2944e/2950d/2950q, 4006), moved
//! from `group-attachments.ts` — the record half of an attachment on a
//! Pinnwand entry, a cost receipt, a timetable or a task's proof photo:
//!
//! * the queue of every line `aregoland_attachment_pending_<room>`: one entry
//!   per attachment still to go to that member (the id, its container and
//!   kind; the bytes lie in IndexedDB) — read through the shelf (a room whose
//!   enqueuing was refused stays found), a bare id from before 2950q read as
//!   an entry without marks, anything without a string id left out; added
//!   once per id, 200 per line refusing the NEW entry (2944e #19); removed
//!   and written whole (the receipt operations); taken out of every queue
//!   when the bytes are gone, and a task's out of one line when the task is
//!   withdrawn from that member (6929);
//! * the orphan run's record `aregoland_attachment_orphans` (2950d): when the
//!   run first saw a blob without a living container, so it falls only after
//!   14 days orphaned.
//!
//! What stays on the web, with its reason: the bytes and their store
//! (IndexedDB — the core has no door there, 11.37), which blob's container
//! lives (the group store and the task store answer; the run hands the
//! verdict in), the receipt marks a queued entry gets (`circle-receipts.ts`,
//! the entry comes stamped), the events, a fresh id (randomness) and the
//! holder notices of the retrieval way (10.14a).
//!
//! The head of an attachment on the line and its sender binding are
//! `attachment_head.rs` — the start module's (the line reads heads before
//! this module stands).

use serde_json::{json, Value};

use crate::cards::cooking::jsx;
use crate::doors::{families, keys, LocalKey};
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use crate::js::JsObject;
use crate::viewmodel::{Context, CoreError};

/// Entries per line's queue (2944e #19) — one entry is only an id.
pub const PENDING_CAP_PER_ROOM: usize = 200;
/// How long a blob must be orphaned before it falls — covers a move or a rejoin.
pub const ORPHAN_GRACE_MS: f64 = 14.0 * 24.0 * 60.0 * 60.0 * 1000.0;

#[derive(Debug, Clone)]
pub enum AttachmentsQuery {
    /// `loadAttachmentPending(room)` (JSON text).
    Pending { room: String },
    /// `listAttachmentPendingRooms()`, in code-unit order.
    Rooms,
}

/// Every value from the web is JSON text (`None` = `undefined`).
#[derive(Debug, Clone)]
pub enum AttachmentsAction {
    /// `addAttachmentPending(room, item, ack)` — `stamped` is the entry with
    /// the web's receipt marks.
    Add { room: String, item: Option<String>, stamped: Option<String> },
    /// `removeAttachmentPending(room, id)`.
    Remove { room: String, id: Option<String> },
    /// `writeAttachmentPending(room, items)` — the store part.
    Write { room: String, items: Option<String> },
    /// `dropAttachmentsFromPending(ids)`.
    Drop { ids: Option<String> },
    /// `withdrawTaskAttachments(room, task)` (6929): the task was withdrawn
    /// from that member.
    Withdraw { room: String, task: String },
    /// `noteOrphanedAttachments(listing, now)`.
    Orphans { listing: Option<String>, now: f64 },
}

impl AttachmentsQuery {
    pub fn parse(v: Value) -> Result<AttachmentsQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "attachments question")?;
        let q = match q.as_str() {
            "pending" => AttachmentsQuery::Pending { room: m.string("room")? },
            "rooms" => AttachmentsQuery::Rooms,
            other => return Err(format!("attachments question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

impl AttachmentsAction {
    pub fn parse(v: Value) -> Result<AttachmentsAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "attachments action")?;
        // The adapter's `circleAct` hands answers on; this part asks none.
        let _ = m.value("answers");
        let a = match op.as_str() {
            "add" => AttachmentsAction::Add { room: m.string("room")?, item: m.opt_string("item")?, stamped: m.opt_string("stamped")? },
            "remove" => AttachmentsAction::Remove { room: m.string("room")?, id: m.opt_string("id")? },
            "write" => AttachmentsAction::Write { room: m.string("room")?, items: m.opt_string("items")? },
            "drop" => AttachmentsAction::Drop { ids: m.opt_string("ids")? },
            "withdraw" => AttachmentsAction::Withdraw { room: m.string("room")?, task: m.string("task")? },
            "orphans" => AttachmentsAction::Orphans { listing: m.opt_string("listing")?, now: m.number("now")? },
            other => return Err(format!("attachments action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

/// A JSON text from the web (`None` = `undefined`).
fn val(text: &Option<String>) -> Result<Option<Jv>, CoreError> {
    jsx::parse_opt(text.as_deref())
}

fn pending_key(room: &str) -> LocalKey {
    families::AREGOLAND_ATTACHMENT_PENDING_.key(room)
}

// ── the queue of every line ─────────────────────────────────────────────────

/// `loadAttachmentPending(room)`: a bare id (before 2950q) is an entry
/// without marks — its own send clears it; an object needs a string id.
pub fn load_pending(cx: &Context, room: &str) -> Vec<Jv> {
    jsx::read_list(cx, &pending_key(room))
        .into_iter()
        .filter_map(|x| match x {
            Jv::Str(_) => {
                let mut o = JsObject::new();
                o.set("attachmentId", x);
                Some(Jv::Obj(o))
            }
            Jv::Obj(ref o) if matches!(o.get("attachmentId"), Some(Jv::Str(_))) => Some(x),
            _ => None,
        })
        .collect()
}

/// `writeLocalList(key, items)`: an empty queue goes away (`true`, that
/// frees room even in a full store); otherwise `true` only when the store
/// took it — a refused write lies on the shelf and says `false`.
fn write_pending(cx: &Context, room: &str, items: &[Jv]) -> bool {
    let key = pending_key(room);
    if items.is_empty() {
        let _ = cx.store.remove(&key);
        return true;
    }
    jsx::write(cx, &key, &Jv::Arr(items.to_vec()).text())
}

/// `listAttachmentPendingRooms()`: every room with a queue, the shelf's too.
pub fn pending_rooms(cx: &Context) -> Vec<String> {
    let prefix = families::AREGOLAND_ATTACHMENT_PENDING_.prefix();
    let mut rooms: Vec<String> = cx
        .store
        .members(&families::AREGOLAND_ATTACHMENT_PENDING_)
        .unwrap_or_default()
        .iter()
        .map(|k| k.name()[prefix.len()..].to_string())
        .collect();
    rooms.sort_by_key(|a| u16s(a));
    rooms.dedup();
    rooms
}

fn id_of(x: &Jv) -> Option<&Jv> {
    x.get("attachmentId")
}

/// A writer's answer: what it returns, and whether the web tells the state
/// lines (`announceCirclePending`, after every write it tried).
fn done(ok: bool, told: bool) -> Value {
    json!({ "ok": ok, "told": told })
}

/// `addAttachmentPending`: once per id; at the cap the NEW entry is refused.
fn add(cx: &Context, room: &str, item: Option<Jv>, stamped: Option<Jv>) -> Result<Value, CoreError> {
    let all = load_pending(cx, room);
    // `item.attachmentId` — a missing item throws, as the web's did.
    let id = match &item {
        None => return Err(jsx::type_err()),
        Some(it) => it.prop("attachmentId").map_err(|_| jsx::type_err())?.cloned(),
    };
    if let Some(id) = &id {
        if all.iter().any(|x| id_of(x).is_some_and(|y| y.strict_eq(id))) {
            return Ok(done(true, false));
        }
    }
    if all.len() >= PENDING_CAP_PER_ROOM {
        return Ok(done(false, false));
    }
    let mut next = all;
    next.push(stamped.unwrap_or(Jv::Null));
    Ok(done(write_pending(cx, room, &next), true))
}

/// `removeAttachmentPending`: the loaded queue without that id, always
/// written back (a bare id becomes an entry, junk falls away).
fn remove(cx: &Context, room: &str, id: Option<Jv>) -> Value {
    let kept: Vec<Jv> = load_pending(cx, room)
        .into_iter()
        .filter(|x| !matches!((id_of(x), &id), (Some(a), Some(b)) if a.strict_eq(b)))
        .collect();
    done(write_pending(cx, room, &kept), true)
}

/// `dropAttachmentsFromPending(ids)`: every queue without these ids; a queue
/// that changes is written. Answers how many were written (one event each).
fn drop_ids(cx: &Context, ids: &[Jv]) -> usize {
    let mut told = 0;
    for room in pending_rooms(cx) {
        let items = load_pending(cx, &room);
        let keep: Vec<Jv> = items
            .iter()
            .filter(|x| !id_of(x).is_some_and(|a| ids.iter().any(|b| a.strict_eq(b))))
            .cloned()
            .collect();
        if keep.len() != items.len() {
            write_pending(cx, &room, &keep);
            told += 1;
        }
    }
    told
}

/// `withdrawTaskAttachments` (6929): what still waits of this task's photos on
/// one line goes with the task's withdrawal — that member gets none of them
/// any more. A group's attachment never matches; written only when one went.
fn withdraw(cx: &Context, room: &str, task: &str) -> Value {
    let items = load_pending(cx, room);
    let of_task = |x: &Jv| x.get("scope").is_some_and(|s| s.is_str("task")) && x.get("groupId").is_some_and(|g| g.is_str(task));
    let keep: Vec<Jv> = items.iter().filter(|x| !of_task(x)).cloned().collect();
    if keep.len() == items.len() {
        return done(true, false);
    }
    done(write_pending(cx, room, &keep), true)
}

// ── the orphan run's record ─────────────────────────────────────────────────

/// `readLocalRecord(ORPHANS_KEY)`: an object, `{}` for anything else.
fn orphans_seen(cx: &Context) -> JsObject<Jv> {
    match jsx::read(cx, &keys::AREGOLAND_ATTACHMENT_ORPHANS).as_deref().map_or(Some(Jv::Obj(JsObject::new())), Jv::parse) {
        Some(Jv::Obj(o)) => o,
        _ => JsObject::new(),
    }
}

/// `noteOrphanedAttachments(listing, now)`: the ids orphaned past the grace;
/// the record keeps the orphans still in it, with when they were first seen.
fn orphans(cx: &Context, listing: Option<Jv>, now: f64) -> Result<Vec<Jv>, CoreError> {
    let before = orphans_seen(cx);
    let mut seen = JsObject::new();
    let mut doomed = Vec::new();
    let entries = match listing {
        Some(Jv::Arr(a)) => a,
        _ => return Err(jsx::type_err()),
    };
    for e in &entries {
        if jsx::truthy(e.prop("live").map_err(|_| jsx::type_err())?) {
            continue;
        }
        let id = jsx::to_js_string(e.get("id"));
        let name = String::from_utf16_lossy(&id);
        // `typeof seenBefore[id] === "number"`: own members only — a JSON
        // object's `__proto__` member is its own; a prototype's function is
        // no number.
        let first = match before.get(&name) {
            Some(Jv::Num(n)) => *n,
            _ => now,
        };
        if now - first >= ORPHAN_GRACE_MS {
            doomed.push(Jv::Str(id));
        } else if name != "__proto__" {
            // `seen[id] = first` on a fresh object: `__proto__` sets no member.
            seen.set(&name, Jv::Num(first));
        }
    }
    let _ = jsx::write(cx, &keys::AREGOLAND_ATTACHMENT_ORPHANS, &Jv::Obj(seen).text());
    Ok(doomed)
}

// ── the faces ───────────────────────────────────────────────────────────────

pub fn query(cx: &Context, q: AttachmentsQuery) -> Result<Value, CoreError> {
    Ok(match q {
        AttachmentsQuery::Pending { room } => Value::String(Jv::Arr(load_pending(cx, &room)).text()),
        AttachmentsQuery::Rooms => json!(pending_rooms(cx)),
    })
}

pub fn act(cx: &Context, a: AttachmentsAction) -> Result<Value, CoreError> {
    Ok(match a {
        AttachmentsAction::Add { room, item, stamped } => add(cx, &room, val(&item)?, val(&stamped)?)?,
        AttachmentsAction::Remove { room, id } => remove(cx, &room, val(&id)?),
        AttachmentsAction::Write { room, items } => {
            let items = match val(&items)? {
                Some(Jv::Arr(a)) => a,
                _ => return Err(jsx::type_err()),
            };
            done(write_pending(cx, &room, &items), true)
        }
        AttachmentsAction::Drop { ids } => {
            let ids = match val(&ids)? {
                Some(Jv::Arr(a)) => a,
                _ => return Err(jsx::type_err()),
            };
            json!({ "told": drop_ids(cx, &ids) })
        }
        AttachmentsAction::Withdraw { room, task } => withdraw(cx, &room, &task),
        AttachmentsAction::Orphans { listing, now } => Value::String(Jv::Arr(orphans(cx, val(&listing)?, now)?).text()),
    })
}
