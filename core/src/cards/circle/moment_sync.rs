//! The moments on my own devices (11.37, 11.60, 1445, 1461, 2950d, 4000d),
//! moved from `moments.ts` — a child of the `momentFeed` part, on its feed,
//! its queues and its recipient table:
//!
//! * the own-device sync pot: the shape a state from an own device must have
//!   (`applySyncedMoment`, 1323u), LWW over `updatedAt` with the hearts' and
//!   comments' union, the group with its vetting, the removal line and the
//!   author's moderators kept (1323r), a medium filling a moment that has
//!   none, which bytes nothing points at afterwards; the full state without
//!   bytes; the first 30 of the one-time backfill;
//! * the mirror of an own change: plain, with the bytes the caller holds, or
//!   read from the media store — never a medium above the live budget (3892v);
//! * which media a sibling that just fetched the state has not had yet (2950d);
//! * the move of inline bytes (1461): only an entry still unchanged takes the
//!   moved copy, in the feed and in every line's queue;
//! * the daily sweep: every medium a moment points at (feed and queues, read
//!   strictly — an unreadable store throws, so nothing is swept), the
//!   recipient lists nothing points at (1490bi), the orphans' grace (30 days
//!   since first seen without a moment, never by the medium's age).
//!
//! What stays on the web: the bytes and the markers in IndexedDB (11.37 — the
//! core has no door there), the device sync's calls, the catch-up's throttle
//! and what it pushed in this session (memory only), the backfill's marker
//! (read straight from the store on purpose, 1409n), the events.

use serde_json::{json, Value};

use super::*;

/// 3892v: the most characters of media one live packet to an own device carries.
const SYNC_MEDIA_BUDGET: f64 = 6_000_000.0;
/// The first start after the sync came: this many moments, newest first.
const SYNC_BACKFILL_CAP: usize = 30;
/// How long a medium without a moment stays (30 days).
const MEDIA_ORPHAN_GRACE_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;

/// `JSON.parse` that threw: the web rethrows it as a `SyntaxError`.
pub const SYNTAX_ERROR: &str = "moment-syntax-error";

fn syntax_err() -> CoreError {
    CoreError::Refused(SYNTAX_ERROR)
}

/// `JSON.parse(text)`, throwing as JavaScript does.
fn parse_strict(text: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(syntax_err)
}

/// `withoutMedia(m)`.
fn without_media(m: &Jv) -> Jv {
    if !jsx::truthy(jsx::get(Some(m), "photo")) && !jsx::truthy(jsx::get(Some(m), "video")) && !jsx::truthy(jsx::get(Some(m), "audio")) {
        return m.clone();
    }
    with(m, &[("photo", None), ("video", None), ("audio", None)])
}

/// `momentMediaChars(m)`: the medium's size as a data URL, from `mediaBytes`.
fn media_chars(m: &Jv) -> f64 {
    match jsx::get(Some(m), "mediaBytes") {
        Some(Jv::Num(n)) if *n > 0.0 => (n * 4.0 / 3.0).ceil(),
        _ => 0.0,
    }
}

/// `sanitizeClaimedGroupId(v)`.
fn sanitize_claimed(v: Option<&Jv>) -> Option<Jv> {
    match v {
        Some(Jv::Str(x)) if x.len() <= 128 && is_group_room(x) => Some(Jv::Str(x.clone())),
        _ => None,
    }
}

/// `isGroupRoomId(v)` — the shape of a group's room id.
fn is_group_room(v: &[u16]) -> bool {
    receipt::is_group_room_id(v)
}

// ── the sync pot ────────────────────────────────────────────────────────────

/// The shaped state (`raw2`), or `None` where `applySyncedMoment` refuses it.
fn shape(raw: Option<Jv>) -> Option<Jv> {
    let raw = raw?;
    let raw2 = if matches!(raw, Jv::Obj(_) | Jv::Arr(_)) {
        let mut o = Lit::new();
        o.spread(Some(&raw));
        o.set("moderators", sanitize_moderators(raw.get("moderators")).map(|l| Jv::Arr(l.into_iter().map(Jv::Str).collect())));
        o.set("groupIdClaimed", sanitize_claimed(raw.get("groupIdClaimed")));
        o.done()
    } else {
        raw
    };
    let text_member = |k: &str| matches!(jsx::get(Some(&raw2), k), Some(Jv::Str(_)));
    if !raw2.truthy() || !matches!(jsx::get(Some(&raw2), "id"), Some(Jv::Str(x)) if !x.is_empty()) {
        return None;
    }
    if !text_member("authorDeviceId") || !text_member("text") || !text_member("createdAt") || !text_member("updatedAt") {
        return None;
    }
    if !matches!(jsx::get(Some(&raw2), "recipients"), Some(Jv::Arr(_))) {
        return None;
    }
    Some(raw2)
}

/// A truthy member, or nothing.
fn truthy_member(m: &Jv, k: &str) -> Option<Jv> {
    m.get(k).filter(|v| v.truthy()).cloned()
}

/// What `applySyncedMoment` does with the state after its bytes lie (the
/// media ids nothing points at any more go back to the web to drop).
fn sync_merge(cx: &Context, incoming: Jv) -> Result<Value, CoreError> {
    let mut all = load(cx);
    let mut idx = None;
    for (i, m) in all.iter().enumerate() {
        if jsx::same(id_of(m)?, incoming.get("id")) {
            idx = Some(i);
            break;
        }
    }
    let inc_media = incoming.get("mediaId").cloned();
    let Some(i) = idx else {
        let fresh = receipt::settle_media_waiting(receipt::keep_removed_empty(incoming.clone()));
        let mut next = vec![fresh.clone()];
        next.extend(all);
        let w = write_moments(cx, &next)?;
        if !w.ok {
            return Ok(json!({ "taken": false, "drop": ids(inc_media.into_iter().filter(Jv::truthy)) }));
        }
        let drop = inc_media.filter(|m| m.truthy() && !jsx::same(fresh.get("mediaId"), Some(m)));
        return Ok(json!({ "taken": true, "drop": ids(drop), "drain": w.drain }));
    };
    let local = all[i].clone();
    let newer = jsx::lt(Some(&or_empty(local.get("updatedAt"))), Some(&or_empty(incoming.get("updatedAt"))));
    let hearts = union_hearts(local.get("hearts"), incoming.get("hearts"))?;
    let comments = union_comments(local.get("comments"), incoming.get("comments"))?;
    let mut o = Lit::new();
    if newer {
        o.spread(Some(&incoming));
        o.set("hearts", hearts);
        o.set("comments", comments);
        for (k, v) in receipt::group_of_merge(&incoming, &local, &local).iter() {
            o.set(k, Some(v.clone()));
        }
        if let Some(r) = truthy_member(&local, "removedBy") {
            o.set("removedBy", Some(r));
        }
        if let Some(m) = truthy_member(&local, "moderators") {
            o.set("moderators", Some(m));
        }
    } else {
        o.spread(Some(&local));
        o.set("hearts", hearts);
        o.set("comments", comments);
        let no_media = !jsx::truthy(local.get("mediaId"));
        if no_media {
            if let Some(id) = truthy_member(&incoming, "mediaId") {
                o.set("mediaId", Some(id));
                if let Some(k) = truthy_member(&incoming, "mediaKind") {
                    o.set("mediaKind", Some(k));
                }
            }
            for kind in ["photo", "video", "audio"] {
                if !jsx::truthy(local.get(kind)) {
                    if let Some(b) = truthy_member(&incoming, kind) {
                        o.set(kind, Some(b));
                    }
                }
            }
        }
        for (k, v) in receipt::group_of_merge(&local, &incoming, &local).iter() {
            o.set(k, Some(v.clone()));
        }
        if !jsx::truthy(local.get("removedBy")) {
            if let Some(r) = truthy_member(&incoming, "removedBy") {
                o.set("removedBy", Some(r));
            }
        }
        if !jsx::truthy(local.get("moderators")) && jsx::truthy(incoming.get("moderators")) {
            let clean = sanitize_moderators(incoming.get("moderators")).map(|l| Jv::Arr(l.into_iter().map(Jv::Str).collect()));
            o.set("moderators", clean);
        }
    }
    let merged = receipt::settle_media_waiting(receipt::keep_removed_empty(o.done()));
    if merged.text() == local.text() {
        return Ok(json!({ "taken": false, "drop": ids(None) }));
    }
    all[i] = merged.clone();
    let w = write_moments(cx, &all)?;
    if !w.ok {
        let drop = inc_media.filter(|m| m.truthy() && !jsx::same(local.get("mediaId"), Some(m)));
        return Ok(json!({ "taken": false, "drop": ids(drop) }));
    }
    let gone = [local.get("mediaId").cloned(), inc_media].into_iter().flatten().filter(|g| g.truthy() && !jsx::same(merged.get("mediaId"), Some(g)));
    Ok(json!({ "taken": true, "drop": ids(gone), "drain": w.drain }))
}

/// Media ids for the web to drop, as JSON text.
fn ids(list: impl IntoIterator<Item = Jv>) -> String {
    Jv::Arr(list.into_iter().collect()).text()
}

/// `v ?? ""`.
fn or_empty(v: Option<&Jv>) -> Jv {
    match v {
        None | Some(Jv::Null) => s(""),
        Some(x) => x.clone(),
    }
}

/// How `mirrorMoment(moment, withMedia, bytesFrom)` hands a state on:
/// `plain` (without bytes), `bytes` (with the bytes the caller holds, or as it
/// is where it names no medium), `inline` (read from the media store).
fn mirror(moment: &Jv, with_media: bool, bytes: f64) -> &'static str {
    if !with_media {
        return "plain";
    }
    let too_big = bytes > SYNC_MEDIA_BUDGET || (bytes <= 0.0 && media_chars(moment) > SYNC_MEDIA_BUDGET);
    if too_big {
        return "plain";
    }
    if !jsx::truthy(jsx::get(Some(moment), "mediaId")) || bytes > 0.0 {
        return "bytes";
    }
    "inline"
}

/// `${m.id}|${m.mediaId ?? ""}`.
fn push_mark(m: &Jv) -> U16 {
    let mut out = jsx::to_js_string(jsx::get(Some(m), "id"));
    out.push(u16::from(b'|'));
    match jsx::get(Some(m), "mediaId") {
        None | Some(Jv::Null) => {}
        v => out.extend(jsx::to_js_string(v)),
    }
    out
}

/// The catch-up's candidates, newest first: a medium, not yet pushed to this
/// sibling, not above the budget by the size on the entry.
fn catchup(cx: &Context, pushed: Vec<Jv>) -> Vec<Jv> {
    let mut out = Vec::new();
    for m in load(cx) {
        if !receipt::has_media(&m) {
            continue;
        }
        let mark = push_mark(&m);
        if pushed.iter().any(|p| matches!(p, Jv::Str(x) if *x == mark)) {
            continue;
        }
        let chars = media_chars(&m);
        if chars > SYNC_MEDIA_BUDGET {
            continue;
        }
        let mut o = JsObject::new();
        o.set("moment", m);
        o.set("mark", Jv::Str(mark));
        o.set("chars", Jv::Num(chars));
        out.push(Jv::Obj(o));
    }
    out
}

// ── the move of inline bytes ────────────────────────────────────────────────

/// `fold(fresh, moved, stampOf)`: only an entry still unchanged (same stamp,
/// still carrying its bytes) takes the moved copy. `moved`: `[id, copy, stamp]`.
fn fold_one(m: &Jv, moved: &[Jv]) -> Option<Jv> {
    let id = jsx::get(Some(m), "id").filter(|id| id.truthy())?;
    let hit = moved.iter().find(|e| matches!(e, Jv::Arr(a) if a.len() == 3 && jsx::same(Some(&a[0]), Some(id))))?;
    let Jv::Arr(a) = hit else { return None };
    let carries = jsx::truthy(m.get("photo")) || jsx::truthy(m.get("video")) || jsx::truthy(m.get("audio"));
    if !carries || !jsx::same(Some(&or_empty(m.get("updatedAt"))), Some(&a[2])) {
        return None;
    }
    Some(a[1].clone())
}

/// The feed (`room: None`) or one line's queue after the bytes were laid down.
fn migrate_fold(cx: &Context, queue: Option<String>, moved: Vec<Jv>) -> Result<Value, CoreError> {
    let carries = |m: Option<&Jv>| jsx::truthy(jsx::get(m, "photo")) || jsx::truthy(jsx::get(m, "video")) || jsx::truthy(jsx::get(m, "audio"));
    match queue {
        None => {
            let merged: Vec<Jv> = load(cx).into_iter().map(|m| fold_one(&m, &moved).unwrap_or(m)).collect();
            let w = write_moments(cx, &merged)?;
            let rest = merged.iter().any(|m| carries(Some(m)));
            Ok(json!({ "ok": w.ok, "drain": w.drain, "rest": rest }))
        }
        // 4348c: a line's queue lies in the travelling pot — the web hands it in
        // (`queue`) and lays the list answered (`items`).
        Some(queue) => {
            let fresh = list(val(&Some(queue))?)?;
            if fresh.is_empty() {
                return Ok(json!({ "skip": true }));
            }
            let rewritten: Vec<Jv> = fresh
                .into_iter()
                .map(|x| {
                    if !jsx::get(Some(&x), "kind").is_some_and(|k| k.is_str("post")) {
                        return x;
                    }
                    // `x.moment ?? {}`: a post without its moment gets the empty one.
                    let missing = matches!(x.get("moment"), None | Some(Jv::Null));
                    let m = if missing { Jv::Obj(JsObject::new()) } else { x.get("moment").cloned().unwrap_or(Jv::Null) };
                    match fold_one(&m, &moved) {
                        Some(r) => with(&x, &[("moment", Some(r))]),
                        None if missing => with(&x, &[("moment", Some(m))]),
                        None => x,
                    }
                })
                .collect();
            let rest = rewritten.iter().any(|x| jsx::get(Some(x), "kind").is_some_and(|k| k.is_str("post")) && carries(x.get("moment")));
            Ok(json!({ "ok": true, "rest": rest, "items": Jv::Arr(rewritten).text() }))
        }
    }
}

// ── the daily sweep ─────────────────────────────────────────────────────────

/// `collectReferencedMomentMediaIds()`: throws on a store that cannot be read.
/// 4348c: the waiting posts lie in the travelling pot — the web hands their
/// moments in (`pending`).
fn refs(cx: &Context, pending: Vec<Jv>) -> Result<Value, CoreError> {
    let mut ids: Vec<Jv> = Vec::new();
    let mut take = |list: &[Jv]| {
        for m in list {
            if let Some(id) = jsx::get(Some(m), "mediaId").filter(|id| id.truthy()) {
                if !ids.iter().any(|x| jsx::same(Some(x), Some(id))) {
                    ids.push(id.clone());
                }
            }
        }
    };
    let raw_feed = committed(cx, &keys::AREGOLAND_MOMENTS);
    if let Some(t) = raw_feed.as_ref().filter(|t| !t.is_empty()) {
        if let Jv::Arr(list) = parse_strict(t)? {
            take(&list);
        }
    }
    take(&pending);
    Ok(json!({ "ids": Jv::Arr(ids).text(), "hasSource": raw_feed.is_some() }))
}

/// `sweepRecipientLists()`: the lists nothing points at go.
fn sweep_lists(cx: &Context) -> Result<(), CoreError> {
    let mut table = read_table(cx);
    if table.iter().next().is_none() {
        return Ok(());
    }
    let mut used: Vec<U16> = Vec::new();
    let mut take = |list: &Jv| {
        let Jv::Arr(items) = list else { return };
        for m in items {
            if let Some(Jv::Str(r)) = jsx::get(Some(m), "recipientsRef") {
                used.push(r.clone());
            }
        }
    };
    // 4348c: the waiting posts in the travelling pot carry no reference into
    // this table (their lists are filled from the feed), so only the feed counts.
    take(&parse_strict(committed(cx, &keys::AREGOLAND_MOMENTS).as_deref().unwrap_or("[]"))?);
    let unused: Vec<String> = table.iter().map(|(k, _)| k.to_string()).filter(|k| !used.iter().any(|u| *u == u16s(k))).collect();
    if unused.is_empty() {
        return Ok(());
    }
    for k in &unused {
        table.remove(k);
    }
    jsx::write(cx, &keys::AREGOLAND_MOMENTS_RECIPIENTS, &Jv::Obj(table).text());
    Ok(())
}

/// The orphans of one sweep: which media go now (`doomed`), and since when
/// every other one has stood without a moment (`next`).
fn orphans(refs: &[Jv], meta: &[Jv], seen: Option<&Jv>, now: f64) -> Value {
    let has = |id: &Jv| refs.iter().any(|r| jsx::same(Some(r), Some(id)));
    let mut doomed = Vec::new();
    let mut next = JsObject::new();
    for id in meta {
        if has(id) {
            continue;
        }
        if let Jv::Str(x) = id {
            let tail = u16s(".s");
            if x.len() >= 2 && x[x.len() - 2..] == tail[..] && has(&Jv::Str(x[..x.len() - 2].to_vec())) {
                continue;
            }
        }
        let key = lossy(&jsx::to_js_string(Some(id)));
        let since = match jsx::get(seen, &key) {
            None | Some(Jv::Null) => Jv::Num(now),
            Some(v) => v.clone(),
        };
        // `now - since`: JavaScript's `Number(since)` (a text mark coerces, anything else is NaN).
        let gone = now - crate::cards::circle::credit::to_number(Some(&since)) >= MEDIA_ORPHAN_GRACE_MS;
        if gone {
            doomed.push(id.clone());
        } else {
            next.set(&key, since);
        }
    }
    json!({ "doomed": Jv::Arr(doomed).text(), "next": Jv::Obj(next).text() })
}

// ── the faces ───────────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
pub enum SyncQuery {
    /// `momentSyncState()`.
    State,
    /// The shaped state of `applySyncedMoment`, `null` where it is refused.
    Shape { raw: Option<String> },
    /// How an own change is mirrored (`bytes`: the length of the bytes the caller holds).
    Mirror { moment: Option<String>, with_media: bool, bytes: f64 },
    /// The catch-up's budget and its candidates (JSON text).
    Catchup { pushed: Option<String> },
    /// What the one-time backfill hands on (JSON text).
    Backfill,
    /// Every medium a moment points at (throws on an unreadable store);
    /// `pending` = the moments of the waiting posts (the pot's, 4348c).
    Refs { pending: Option<String> },
    /// The orphans of one sweep.
    Orphans { refs: Option<String>, meta: Option<String>, seen: Option<String>, now: f64 },
}

#[derive(Debug, Clone)]
pub enum SyncAction {
    /// `applySyncedMoment` after its bytes lie.
    Merge { incoming: Option<String> },
    /// The move of inline bytes folded into the feed (`queue: null`) or into
    /// one line's queue the web hands in (4348c: the pot's; answered as `items`).
    MigrateFold { queue: Option<String>, moved: Option<String> },
    /// `sweepRecipientLists()`.
    SweepLists,
}

impl SyncQuery {
    pub fn parse(q: &str, m: &mut Members) -> Result<Option<SyncQuery>, String> {
        Ok(Some(match q {
            "syncState" => SyncQuery::State,
            "syncShape" => SyncQuery::Shape { raw: m.opt_string("raw")? },
            "mirror" => SyncQuery::Mirror { moment: m.opt_string("moment")?, with_media: m.bool("withMedia")?, bytes: m.number("bytes")? },
            "catchup" => SyncQuery::Catchup { pushed: m.opt_string("pushed")? },
            "backfill" => SyncQuery::Backfill,
            "refs" => SyncQuery::Refs { pending: m.opt_string("pending")? },
            "orphans" => SyncQuery::Orphans { refs: m.opt_string("refs")?, meta: m.opt_string("meta")?, seen: m.opt_string("seen")?, now: m.number("now")? },
            _ => return Ok(None),
        }))
    }
}

impl SyncAction {
    pub fn parse(op: &str, m: &mut Members) -> Result<Option<SyncAction>, String> {
        Ok(Some(match op {
            "syncMerge" => SyncAction::Merge { incoming: m.opt_string("incoming")? },
            "migrateFold" => SyncAction::MigrateFold { queue: m.opt_string("queue")?, moved: m.opt_string("moved")? },
            "sweepLists" => SyncAction::SweepLists,
            _ => return Ok(None),
        }))
    }
}

pub fn query(cx: &Context, q: SyncQuery) -> Result<Value, CoreError> {
    Ok(match q {
        SyncQuery::State => Value::String(Jv::Arr(load(cx).iter().map(without_media).collect()).text()),
        SyncQuery::Shape { raw } => match shape(val(&raw)?) {
            Some(m) => Value::String(m.text()),
            None => Value::Null,
        },
        SyncQuery::Mirror { moment, with_media, bytes } => {
            let m = val(&moment)?.unwrap_or(Jv::Null);
            Value::String(mirror(&m, with_media, bytes).into())
        }
        SyncQuery::Catchup { pushed } => {
            let pushed = match val(&pushed)? {
                Some(Jv::Arr(a)) => a,
                _ => Vec::new(),
            };
            json!({ "budget": SYNC_MEDIA_BUDGET, "list": Jv::Arr(catchup(cx, pushed)).text() })
        }
        SyncQuery::Backfill => Value::String(Jv::Arr(load(cx).into_iter().take(SYNC_BACKFILL_CAP).collect()).text()),
        SyncQuery::Refs { pending } => refs(cx, match val(&pending)? { Some(Jv::Arr(a)) => a, _ => Vec::new() })?,
        SyncQuery::Orphans { refs, meta, seen, now } => {
            let refs = list(val(&refs)?)?;
            let meta = list(val(&meta)?)?;
            let seen = val(&seen)?;
            orphans(&refs, &meta, seen.as_ref(), now)
        }
    })
}

pub fn act(cx: &Context, a: SyncAction) -> Result<Value, CoreError> {
    Ok(match a {
        SyncAction::Merge { incoming } => sync_merge(cx, val(&incoming)?.unwrap_or(Jv::Null))?,
        SyncAction::MigrateFold { queue, moved } => migrate_fold(cx, queue, list(val(&moved)?)?)?,
        SyncAction::SweepLists => {
            sweep_lists(cx)?;
            Value::Null
        }
    })
}
