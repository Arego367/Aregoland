//! What other members send to the moments (11.8, 11.27, 2950d, 4000c), moved
//! from `moments.ts` — a child of the `momentFeed` part, on its feed, its
//! tombstones and its asking loop:
//!
//! * the door of a received moment (`applyReceivedMoment`): its shape and the
//!   caps, the sender bound to the author's account, addressed to me, the
//!   tombstone, the positive list (`momentFromWire`: what a packet may carry
//!   at all), the claimed group vetted against my mirror or kept as a claim,
//!   a known sender, the author's moderators, only the sender's own hearts and
//!   comments (1382), a held medium and the small version (1490af/be);
//! * the merge into the feed (LWW, the hearts' and comments' union, the group
//!   kept, the removal line surviving every later state, a medium filling a
//!   waiting moment);
//! * a reaction and a comment from a peer, warm and in the cold archive (who
//!   may react on a moment: author, a recipient, a member of its vetted group);
//! * a removal from a peer: the author's own and the moderation's (the
//!   verdict, the line at the author with the remover's name from my mirror,
//!   the tombstone; the same for an archived copy);
//! * the covered and asked questions (`isMomentCovered`, `askMomentMedia`,
//!   `autoAskMomentMedia`, `isMomentMediaAsked`, `momentsWaitingOn`).
//!
//! What stays on the web: the bytes and the cold archive in IndexedDB and the
//! work queue around them (the web reads an archived copy, hands it in and
//! lays down what the core answers), the medium's fresh id, the device mirror,
//! the events. Its answers: account proof, whether a device is one of my own
//! account's (identity, further identities), whether a sender is known (a
//! contact, or vouched for by a group owner I know, 2950e), a group's members.

use serde_json::{json, Value};

use super::super::ask::{Ask, Run};
use super::*;

/// The door's caps (2912w, 2950d).
const MAX_REMOTE_COMMENT_CHARS: usize = 4000;
const MAX_REMOTE_NAME_CHARS: usize = 200;
const MAX_COMMENTS_PER_MOMENT: usize = 500;
const MAX_HEARTS_PER_MOMENT: usize = 1000;
const MAX_REMOTE_MOMENT_CHARS: usize = 20000;
const MAX_REMOTE_RECIPIENTS: usize = 2000;
const MOMENT_TEXT_MAX: usize = 5_000;
const MOMENT_COMMENT_MAX: usize = 2_000;
const MOMENT_RECIPIENTS_MAX: usize = 500;
const MOMENT_REACTIONS_MAX: usize = 1_000;
const MOMENT_WIRE_ID_MAX: usize = 200;

fn units(v: Option<&Jv>) -> Option<usize> {
    v.and_then(Jv::as_str).map(<[u16]>::len)
}

/// `isWireName(v)`.
fn is_wire_name(v: Option<&Jv>) -> bool {
    units(v).is_some_and(|n| n <= MAX_REMOTE_NAME_CHARS)
}

/// `isWireId(v)`.
fn is_wire_id(v: Option<&Jv>) -> bool {
    units(v).is_some_and(|n| n > 0 && n <= MOMENT_WIRE_ID_MAX)
}

/// `isWireStamp(v)` / `isWireIso(v)` (`Date.parse` never gives an infinity).
fn is_wire_stamp(ask: &mut Ask, v: Option<&Jv>) -> bool {
    match v {
        Some(Jv::Str(s)) if s.len() <= 40 => ask.date_parse(s).is_some(),
        _ => false,
    }
}

/// `isWireMedia(v, kind)`.
fn is_wire_media(v: Option<&Jv>, kind: &str) -> bool {
    v.and_then(Jv::as_str).is_some_and(|s| s.starts_with(&u16s(&format!("data:{kind}/"))))
}

/// `wireName(v)`: a text, or `""`.
fn wire_name(v: Option<&Jv>) -> Jv {
    match v {
        Some(t @ Jv::Str(_)) => t.clone(),
        _ => s(""),
    }
}

/// `isGroupRoomId(v)` of a text: `group-` (also the bound `group-g`), `fg-`, `gb-`.
pub(super) fn is_group_room_id(v: &[u16]) -> bool {
    ["group-", "fg-", "gb-"].iter().any(|p| v.starts_with(&u16s(p)))
}

/// `isDeviceId(v)` (device-id.ts): 12 or 24 hex digits, or `AC-` groups of 2–4 — trimmed.
fn is_device_id(value: &[u16]) -> bool {
    let v = text::trim(value);
    let hex = |s: &[u16]| s.iter().all(|&u| u < 0x80 && (u as u8).is_ascii_hexdigit());
    if (v.len() == 12 || v.len() == 24) && hex(v) {
        return true;
    }
    let Some(rest) = v.strip_prefix(&u16s("AC-")[..]) else { return false };
    let groups: Vec<&[u16]> = rest.split(|&u| u == b'-' as u16).collect();
    groups.len() >= 2 && groups.iter().all(|g| (2..=4).contains(&g.len()) && hex(g))
}

/// `typeof v === "string"`.
fn is_text(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(_)))
}

/// A value as `Number(v)` (ToPrimitive with the number hint, then ToNumber).
fn num(v: Option<&Jv>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Jv::Null) => 0.0,
        Some(Jv::Bool(b)) => *b as u8 as f64,
        Some(Jv::Num(n)) => *n,
        Some(other) => crate::js::js_number(&Value::String(lossy(&jsx::to_js_string(Some(other))))),
    }
}

/// `a >= b`.
fn ge(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    let prim = |v: Option<&Jv>| -> Option<U16> {
        match v {
            Some(Jv::Str(s)) => Some(s.clone()),
            Some(o @ (Jv::Arr(_) | Jv::Obj(_))) => Some(jsx::to_js_string(Some(o))),
            _ => None,
        }
    };
    match (prim(a), prim(b)) {
        (Some(x), Some(y)) => x >= y,
        _ => num(a) >= num(b),
    }
}

/// `v ?? ""`.
fn or_empty(v: Option<&Jv>) -> Jv {
    match v {
        None | Some(Jv::Null) => s(""),
        Some(x) => x.clone(),
    }
}

/// `momentHasMedia(m)`.
pub(super) fn has_media(m: &Jv) -> bool {
    jsx::truthy(m.get("mediaId")) || jsx::truthy(m.get("photo")) || jsx::truthy(m.get("video")) || jsx::truthy(m.get("audio"))
}

/// `stampAfter(previous)`: a stamp that is newer than `previous` for sure.
fn stamp_after(cx: &Context, ask: &mut Ask, previous: Option<&Jv>) -> Jv {
    let now = iso_now(cx);
    if !jsx::truthy(previous) || jsx::gt(Some(&now), previous) {
        return now;
    }
    let ms = match previous {
        Some(Jv::Str(p)) => ask.date_parse(p),
        Some(other) => ask.date_parse(&jsx::to_js_string(Some(other))),
        None => None,
    };
    match ms {
        Some(ms) if ms.is_finite() => s(&iso(ms as i64 + 1)),
        _ => now,
    }
}

/// `keepRemovedEmpty(m)`: a removal line never carries content again.
pub(super) fn keep_removed_empty(m: Jv) -> Jv {
    if !jsx::truthy(m.get("removedBy")) {
        return m;
    }
    let mut o = Lit::new();
    o.spread(Some(&m));
    for k in ["photo", "video", "audio", "mediaId", "mediaKind", "mediaWaiting", "hearts", "comments"] {
        o.0.remove(k);
    }
    o.set("text", Some(s("")));
    o.done()
}

/// `settleMediaWaiting(m)`: a medium that lies here waits for nothing any more.
pub(super) fn settle_media_waiting(m: Jv) -> Jv {
    if !jsx::truthy(m.get("mediaWaiting")) || !has_media(&m) || jsx::truthy(m.get("mediaSmall")) {
        return m;
    }
    without(&m, "mediaWaiting")
}

/// `groupOf(source)`.
fn group_of(m: &Jv) -> JsObject<Jv> {
    let mut o = JsObject::new();
    if let Some(g) = m.get("groupId").filter(|g| g.truthy()) {
        o.set("groupId", g.clone());
        if jsx::truthy(m.get("groupIdVetted")) {
            o.set("groupIdVetted", Jv::Bool(true));
        }
    }
    o
}

/// `groupOfMerge(primary, other, stored)`: id, vetting and an open claim, only together.
pub(super) fn group_of_merge(primary: &Jv, other: &Jv, stored: &Jv) -> JsObject<Jv> {
    let base = if jsx::truthy(primary.get("groupId")) { group_of(primary) } else { group_of(other) };
    let id = base.get("groupId").cloned();
    let vetted = base.contains("groupIdVetted")
        || (jsx::truthy(id.as_ref()) && jsx::same(other.get("groupId"), id.as_ref()) && jsx::truthy(other.get("groupIdVetted")))
        || (jsx::truthy(id.as_ref()) && jsx::same(primary.get("groupId"), id.as_ref()) && jsx::truthy(primary.get("groupIdVetted")));
    let mut with_mark = base.clone();
    if vetted && jsx::truthy(id.as_ref()) {
        with_mark = JsObject::new();
        with_mark.set("groupId", id.clone().unwrap_or(Jv::Null));
        with_mark.set("groupIdVetted", Jv::Bool(true));
    }
    if with_mark.contains("groupIdVetted") {
        return with_mark;
    }
    let pick = |m: &Jv| match m.get("groupIdClaimed") {
        None | Some(Jv::Null) => None,
        Some(x) => Some(x.clone()),
    };
    let claimed = pick(stored).or_else(|| pick(primary)).or_else(|| pick(other));
    if let Some(c) = claimed.filter(Jv::truthy) {
        with_mark.set("groupIdClaimed", c);
    }
    with_mark
}

// ── the door ────────────────────────────────────────────────────────────────

/// `cleanHeart(raw)`.
fn clean_heart(ask: &mut Ask, h: &Jv) -> Option<Jv> {
    if !h.truthy() || !matches!(h, Jv::Obj(_) | Jv::Arr(_)) || !is_wire_id(h.get("deviceId")) || !is_wire_stamp(ask, h.get("at")) {
        return None;
    }
    let on = h.get("on");
    if on.is_some() && !matches!(on, Some(Jv::Bool(_))) {
        return None;
    }
    let mut o = JsObject::new();
    o.set("deviceId", h.get("deviceId").cloned()?);
    o.set("name", wire_name(h.get("name")));
    o.set("at", h.get("at").cloned()?);
    if matches!(on, Some(Jv::Bool(false))) {
        o.set("on", Jv::Bool(false));
    }
    Some(Jv::Obj(o))
}

/// `cleanComment(raw)`.
fn clean_comment(ask: &mut Ask, c: &Jv) -> Option<Jv> {
    if !c.truthy() || !matches!(c, Jv::Obj(_) | Jv::Arr(_)) || !is_wire_id(c.get("id")) || !is_wire_id(c.get("authorDeviceId")) {
        return None;
    }
    let Some(Jv::Str(t)) = c.get("text") else { return None };
    if text::trim(t).is_empty() || t.len() > MOMENT_COMMENT_MAX || !is_wire_stamp(ask, c.get("createdAt")) {
        return None;
    }
    let mut o = JsObject::new();
    o.set("id", c.get("id").cloned()?);
    o.set("authorDeviceId", c.get("authorDeviceId").cloned()?);
    o.set("authorName", wire_name(c.get("authorName")));
    o.set("text", Jv::Str(t.clone()));
    o.set("createdAt", c.get("createdAt").cloned()?);
    Some(Jv::Obj(o))
}

/// `cleanList(raw, clean)`: `undefined` for no list.
fn clean_list(ask: &mut Ask, raw: Option<&Jv>, clean: fn(&mut Ask, &Jv) -> Option<Jv>) -> Option<Jv> {
    let Some(Jv::Arr(items)) = raw else { return None };
    Some(Jv::Arr(items.iter().take(MOMENT_REACTIONS_MAX).filter_map(|x| clean(ask, x)).collect()))
}

/// `wirePlace(p)`: two finite degrees in range, rounded to 5 places.
fn wire_place(p: Option<&Jv>) -> Option<Jv> {
    let (Some(Jv::Num(lat)), Some(Jv::Num(lon))) = (jsx::get(p, "lat"), jsx::get(p, "lon")) else { return None };
    if !lat.is_finite() || !lon.is_finite() || lat.abs() > 90.0 || lon.abs() > 180.0 {
        return None;
    }
    let mut o = JsObject::new();
    o.set("lat", Jv::Num(js_round(lat * 1e5) / 1e5));
    o.set("lon", Jv::Num(js_round(lon * 1e5) / 1e5));
    Some(Jv::Obj(o))
}

/// `momentFromWire(incoming)`: what a packet may carry at all — a positive list.
fn from_wire(cx: &Context, ask: &mut Ask, m: &Jv) -> Result<Jv, CoreError> {
    let mut o = Lit::new();
    for k in ["id", "authorDeviceId", "authorName", "text", "createdAt", "updatedAt", "recipients"] {
        o.set(k, m.get(k).cloned());
    }
    for k in ["groupId", "moderators", "family"] {
        if let Some(v) = m.get(k) {
            o.set(k, Some(v.clone()));
        }
    }
    if matches!(m.get("keepsSmall"), Some(Jv::Bool(true))) {
        o.set("keepsSmall", Some(Jv::Bool(true)));
    }
    if let Some(p) = wire_place(m.get("place")) {
        o.set("place", Some(p));
    }
    let take = crate::cards::circle::moment_view::query(cx, crate::cards::circle::moment_view::ViewQuery::Switch { name: "takeTags".into() })? == Value::Bool(true);
    if let Some(t) = if take { wire_tags(m.get("tags")) } else { None } {
        o.set("tags", Some(t));
    }
    for k in ["photo", "video", "audio"] {
        if let Some(v) = m.get(k) {
            o.set(k, Some(v.clone()));
        }
    }
    if let Some(h) = clean_list(ask, m.get("hearts"), clean_heart) {
        o.set("hearts", Some(h));
    }
    if let Some(c) = clean_list(ask, m.get("comments"), clean_comment) {
        o.set("comments", Some(c));
    }
    Ok(o.done())
}

/// `loadGroupMembers(g).some((m) => m.deviceId === d || isSenderAccountProven(m.deviceId, d))`.
fn in_group(ask: &mut Ask, group: Option<&Jv>, device: Option<&Jv>) -> Run<bool> {
    for m in ask.group_members(group)? {
        let d = m.get("deviceId");
        if jsx::same(d, device) || ask.account_proven(d, device) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `vetClaimedGroupId(incoming)`.
fn vet_claimed(ask: &mut Ask, m: Jv) -> Run<Jv> {
    let Some(Jv::Str(claimed)) = m.get("groupId").cloned().filter(Jv::truthy) else { return Ok(m) };
    if in_group(ask, Some(&Jv::Str(claimed.clone())), m.get("authorDeviceId"))? {
        return Ok(with(&m, &[("groupIdVetted", Some(Jv::Bool(true)))]));
    }
    let rest = without(&m, "groupId");
    if claimed.len() <= 128 && is_group_room_id(&claimed) {
        return Ok(with(&rest, &[("groupIdClaimed", Some(Jv::Str(claimed)))]));
    }
    Ok(rest)
}

/// `keepSenderOwnReactions(m, peer)`: only the sender's own hearts and comments (1382).
fn keep_sender_own(ask: &mut Ask, m: Jv, peer: Option<&Jv>) -> Run<Jv> {
    let mut o = Lit::new();
    o.spread(Some(&m));
    match m.get("hearts") {
        Some(Jv::Arr(hs)) => {
            let mut out = Vec::new();
            for h in hs {
                if is_text(h.get("deviceId")) && is_wire_name(h.get("name")) && is_wire_stamp(ask, h.get("at")) && ask.account_proven(h.get("deviceId"), peer) {
                    out.push(h.clone());
                }
            }
            out.truncate(MAX_HEARTS_PER_MOMENT);
            o.set("hearts", Some(Jv::Arr(out)));
        }
        _ => {
            o.0.remove("hearts");
        }
    }
    match m.get("comments") {
        Some(Jv::Arr(cs)) => {
            let mut out = Vec::new();
            for c in cs {
                let ok = units(c.get("id")).is_some_and(|n| n <= 200)
                    && units(c.get("text")).is_some_and(|n| n <= MAX_REMOTE_COMMENT_CHARS)
                    && is_wire_name(c.get("authorName"))
                    && is_wire_stamp(ask, c.get("createdAt"))
                    && is_text(c.get("authorDeviceId"))
                    && ask.account_proven(c.get("authorDeviceId"), peer);
                if ok {
                    out.push(c.clone());
                }
            }
            out.truncate(MAX_COMMENTS_PER_MOMENT);
            o.set("comments", Some(Jv::Arr(out)));
        }
        _ => {
            o.0.remove("comments");
        }
    }
    Ok(o.done())
}

/// `fills(stored)`: bytes with the same stamp fill a waiting medium.
fn fills(brings: bool, small: bool, stored: Option<&Jv>, vetted: &Jv) -> bool {
    let Some(st) = stored else { return false };
    brings && !small && jsx::truthy(st.get("mediaWaiting")) && (!has_media(st) || jsx::truthy(st.get("mediaSmall"))) && or_empty(st.get("updatedAt")).strict_eq(&or_empty(vetted.get("updatedAt")))
}

/// The door of `applyReceivedMoment`, up to the bytes (which the web lays down).
fn door(cx: &Context, ask: &mut Ask, inc: Option<Jv>, peer: Option<Jv>, held: Option<Jv>, small: Option<Jv>) -> Run<Value> {
    // 4222f: every refusal names its exit — a closed set of words, no
    // identifier (`MomentDoorExit` in moments.ts). Before, a dozen exits all
    // said `{taken:false}`, and the report could not tell a moment deleted
    // here from a sender not bound yet (#159-#162).
    let no = |exit: &str| json!({ "taken": false, "exit": exit });
    let Some(inc) = inc.filter(Jv::truthy) else { return Ok(no("malformed")) };
    let peer = peer.filter(|p| !matches!(p, Jv::Null));
    if !matches!(inc.get("id"), Some(Jv::Str(i)) if !i.is_empty()) || !is_text(inc.get("authorDeviceId")) || !is_text(inc.get("text")) {
        return Ok(no("malformed"));
    }
    let Some(Jv::Arr(recipients)) = inc.get("recipients") else { return Ok(no("malformed")) };
    let text_len = units(inc.get("text")).unwrap_or(0);
    if text_len > MAX_REMOTE_MOMENT_CHARS || recipients.len() > MAX_REMOTE_RECIPIENTS {
        return Ok(no("malformed"));
    }
    if inc.get("authorName").is_some() && !is_wire_name(inc.get("authorName")) {
        return Ok(no("malformed"));
    }
    let author = inc.get("authorDeviceId").cloned();
    if !ask.account_proven(author.as_ref(), peer.as_ref()) {
        return Ok(no("unbound"));
    }
    if !is_wire_id(inc.get("id")) || !is_wire_id(author.as_ref()) || text_len > MOMENT_TEXT_MAX {
        return Ok(no("malformed"));
    }
    if !is_wire_stamp(ask, inc.get("createdAt")) || !is_wire_stamp(ask, inc.get("updatedAt")) || recipients.len() > MOMENT_RECIPIENTS_MAX {
        return Ok(no("malformed"));
    }
    if !recipients.iter().all(|r| r.truthy() && matches!(r, Jv::Obj(_) | Jv::Arr(_)) && is_wire_id(r.get("deviceId"))) {
        return Ok(no("malformed"));
    }
    if (inc.get("photo").is_some() && !is_wire_media(inc.get("photo"), "image")) || (inc.get("video").is_some() && !is_wire_media(inc.get("video"), "video"))
        || (inc.get("audio").is_some() && !is_wire_media(inc.get("audio"), "audio"))
    {
        return Ok(no("malformed"));
    }
    let mut mine = false;
    for r in recipients {
        if ask.own_device(r.get("deviceId")) {
            mine = true;
            break;
        }
    }
    if !mine {
        return Ok(no("notMine"));
    }
    if tombstoned(cx, ask, inc.get("id").cloned(), author.clone())? {
        return Ok(no("tombstoned"));
    }
    let fresh = from_wire(cx, ask, &inc)?;
    let mut v = vet_claimed(ask, fresh)?;
    if !jsx::truthy(v.get("groupIdVetted")) && !ask.known_sender(v.get("authorDeviceId")) {
        return Ok(no("unknownSender"));
    }
    v = match sanitize_moderators(v.get("moderators")) {
        Some(list) => with(&v, &[("moderators", Some(Jv::Arr(list.into_iter().map(Jv::Str).collect())))]),
        None => without(&v, "moderators"),
    };
    v = keep_sender_own(ask, v, peer.as_ref())?;
    let photo_or_video = |v: &Jv| jsx::truthy(v.get("photo")) || jsx::truthy(v.get("video")) || jsx::truthy(v.get("audio"));
    if let (Some(h), false, Some(p)) = (held.as_ref().filter(|h| h.truthy()), photo_or_video(&v), peer.as_ref().filter(|p| p.truthy())) {
        let mut w = Lit::new();
        w.set("kind", jsx::prop(Some(h), "kind")?.cloned()).set("bytes", jsx::prop(Some(h), "bytes")?.cloned()).set("cause", jsx::prop(Some(h), "cause")?.cloned()).set("peer", Some(p.clone()));
        v = with(&v, &[("mediaWaiting", Some(w.done()))]);
    }
    let brings = photo_or_video(&v);
    let small = small.filter(Jv::truthy);
    if let (Some(sm), true) = (small.as_ref(), brings) {
        v = with(&v, &[("mediaSmall", Some(Jv::Bool(true)))]);
        if let (false, Some(p)) = (jsx::truthy(v.get("keepsSmall")), peer.as_ref().filter(|p| p.truthy())) {
            let mut w = Lit::new();
            w.set("kind", jsx::prop(Some(sm), "kind")?.cloned()).set("bytes", jsx::prop(Some(sm), "originalBytes")?.cloned()).set("cause", Some(s("small"))).set("peer", Some(p.clone()));
            v = with(&v, &[("mediaWaiting", Some(w.done()))]);
        }
    }
    // Is the packet new at all — before the bytes are laid down (1461)?
    let feed = load(cx);
    let mut seen = None;
    for m in &feed {
        if jsx::same(id_of(m)?, v.get("id")) {
            seen = Some(m.clone());
            break;
        }
    }
    ask.check()?;
    let mut mirror = Value::Null;
    if let Some(st) = seen.as_ref() {
        // „Original immer holen" was held after all: the ask goes back to the person.
        let auto = jsx::get(st.get("mediaWaiting"), "autoAsk");
        if held.as_ref().is_some_and(Jv::truthy) && jsx::truthy(st.get("mediaSmall")) && jsx::truthy(auto) {
            let rest = without(st.get("mediaWaiting").unwrap_or(&Jv::Null), "autoAsk");
            if let Mutated::Done { moment, drain } = mutate(cx, st.get("id"), |m| Ok(with(m, &[("mediaWaiting", Some(rest.clone()))])))? {
                mirror = json!({ "moment": moment.text(), "drain": drain });
            }
        }
        if ge(Some(&or_empty(st.get("updatedAt"))), Some(&or_empty(v.get("updatedAt")))) && !fills(brings, small.is_some(), Some(st), &v) {
            return Ok(json!({ "taken": false, "exit": "older", "mirror": mirror }));
        }
    }
    let kept_small = seen
        .as_ref()
        .filter(|st| fills(brings, small.is_some(), Some(st), &v) && jsx::truthy(st.get("mediaSmall")) && jsx::truthy(st.get("mediaId")))
        .and_then(|st| st.get("mediaId").map(Jv::text));
    Ok(json!({ "vetted": v.text(), "brings": brings, "keptSmallFrom": kept_small, "mirror": mirror }))
}

/// The merge of `applyReceivedMoment`, after the bytes lie.
fn merge(cx: &Context, vetted: Jv, brings: bool, small: bool) -> Result<Value, CoreError> {
    let mine = vetted.get("mediaId").map(Jv::text);
    let mut all = load(cx);
    let mut idx = None;
    for (i, m) in all.iter().enumerate() {
        if jsx::same(id_of(m)?, vetted.get("id")) {
            idx = Some(i);
            break;
        }
    }
    let mut replaced: Option<Jv> = None;
    let stored = match idx {
        Some(i) => {
            let old = all[i].clone();
            if ge(Some(&or_empty(old.get("updatedAt"))), Some(&or_empty(vetted.get("updatedAt")))) && !fills(brings, small, Some(&old), &vetted) {
                return Ok(json!({ "taken": false, "drop": mine }));
            }
            replaced = old.get("mediaId").cloned();
            let mut o = Lit::new();
            o.spread(Some(&vetted));
            o.set("hearts", union_hearts(old.get("hearts"), vetted.get("hearts"))?);
            o.set("comments", union_comments(old.get("comments"), vetted.get("comments"))?);
            for (k, v) in group_of_merge(&vetted, &old, &old).iter() {
                o.set(k, Some(v.clone()));
            }
            if let Some(r) = old.get("removedBy").filter(|r| r.truthy()) {
                o.set("removedBy", Some(r.clone()));
            }
            let mut st = o.done();
            if jsx::truthy(st.get("mediaWaiting")) && !jsx::truthy(st.get("mediaId")) && jsx::truthy(old.get("mediaId")) {
                let mut keep = vec![("mediaId", old.get("mediaId").cloned())];
                if let Some(k) = old.get("mediaKind").filter(|k| k.truthy()) {
                    keep.push(("mediaKind", Some(k.clone())));
                }
                st = with(&st, &keep);
                replaced = None;
            }
            let st = settle_media_waiting(keep_removed_empty(st));
            all[i] = st.clone();
            st
        }
        None => {
            let st = keep_removed_empty(vetted.clone());
            all.insert(0, st.clone());
            st
        }
    };
    let w = write_moments(cx, &all)?;
    if !w.ok {
        return Ok(json!({ "taken": false, "drop": mine }));
    }
    let now_media = stored.get("mediaId");
    let drop_mine = vetted.get("mediaId").filter(|m| m.truthy() && !jsx::same(now_media, Some(m))).map(Jv::text);
    let drop_old = replaced.filter(|r| r.truthy() && !jsx::same(now_media, Some(r))).map(|r| r.text());
    Ok(json!({ "taken": true, "stored": stored.text(), "dropMine": drop_mine, "dropOld": drop_old, "drain": w.drain }))
}

// ── reactions and comments from a peer ──────────────────────────────────────

/// `mayReactOn(moment, deviceId)`: the author, a recipient, a member of its vetted group.
fn may_react_on(ask: &mut Ask, m: &Jv, device: Option<&Jv>) -> Run<bool> {
    let same = |ask: &mut Ask, id: Option<&Jv>| is_text(id) && (jsx::same(id, device) || ask.account_proven(id, device));
    if same(ask, m.get("authorDeviceId")) || ask.own_device(device) {
        return Ok(true);
    }
    let rs = match m.get("recipients") {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Arr(a)) => a.clone(),
        Some(_) => return Err(jsx::type_err().into()),
    };
    for r in &rs {
        if same(ask, r.get("deviceId")) {
            return Ok(true);
        }
    }
    if jsx::truthy(m.get("groupId")) && jsx::truthy(m.get("groupIdVetted")) {
        for mem in ask.group_members(m.get("groupId"))? {
            if same(ask, mem.get("deviceId")) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// The heart a reaction message carries, when it has its form and its sender.
fn reaction_heart(ask: &mut Ask, msg: Option<&Jv>, peer: Option<&Jv>) -> Run<Option<Jv>> {
    let Some(msg) = msg.filter(|m| m.truthy()) else { return Ok(None) };
    if !is_text(msg.get("momentId")) || !is_text(msg.get("deviceId")) {
        return Ok(None);
    }
    let mut probe = Lit::new();
    probe.set("deviceId", msg.get("deviceId").cloned()).set("name", msg.get("name").cloned()).set("at", msg.get("at").cloned()).set("on", msg.get("on").cloned());
    let Some(h) = clean_heart(ask, &probe.done()) else { return Ok(None) };
    if !matches!(msg.get("on"), Some(Jv::Bool(_))) || !ask.account_proven(msg.get("deviceId"), peer) {
        return Ok(None);
    }
    Ok(Some(with(&h, &[("on", msg.get("on").cloned())])))
}

/// The comment a comment message carries, when it has its form and its sender.
fn message_comment(ask: &mut Ask, msg: Option<&Jv>, peer: Option<&Jv>) -> Run<Option<Jv>> {
    let Some(msg) = msg else { return Ok(None) };
    if !jsx::truthy(jsx::get(Some(msg), "comment")) || !is_text(msg.get("momentId")) {
        return Ok(None);
    }
    let Some(c) = clean_comment(ask, msg.get("comment").unwrap_or(&Jv::Null)) else { return Ok(None) };
    if !ask.account_proven(c.get("authorDeviceId"), peer) {
        return Ok(None);
    }
    Ok(Some(c))
}

/// The stored moment of an id (`null` entries throw).
fn find(cx: &Context, id: Option<&Jv>) -> Result<Option<Jv>, CoreError> {
    for m in load(cx) {
        if jsx::same(id_of(&m)?, id) {
            return Ok(Some(m));
        }
    }
    Ok(None)
}

fn applied(r: Mutated) -> Value {
    match r {
        Mutated::Blocked(_) => json!({ "taken": false }),
        Mutated::Done { moment, drain } => json!({ "taken": true, "moment": moment.text(), "drain": drain }),
    }
}

/// `applyMomentReaction(msg, peer)`.
fn react(cx: &Context, ask: &mut Ask, msg: Option<Jv>, peer: Option<Jv>) -> Run<Value> {
    let no = json!({ "taken": false });
    let Some(h) = reaction_heart(ask, msg.as_ref(), peer.as_ref())? else { return Ok(no) };
    let msg = msg.unwrap_or(Jv::Null);
    if let Some(st) = find(cx, msg.get("momentId"))? {
        if !may_react_on(ask, &st, msg.get("deviceId"))? {
            return Ok(no);
        }
    }
    ask.check()?;
    let r = mutate(cx, msg.get("momentId"), |m| {
        let hearts = union_hearts(m.get("hearts"), Some(&Jv::Arr(vec![h.clone()])))?;
        Ok(with_lit(m, "hearts", hearts))
    })?;
    Ok(applied(r))
}

/// `applyMomentComment(msg, peer)`.
fn comment_in(cx: &Context, ask: &mut Ask, msg: Option<Jv>, peer: Option<Jv>) -> Run<Value> {
    let no = json!({ "taken": false });
    let Some(c) = message_comment(ask, msg.as_ref(), peer.as_ref())? else { return Ok(no) };
    let msg = msg.unwrap_or(Jv::Null);
    if let Some(st) = find(cx, msg.get("momentId"))? {
        if !may_react_on(ask, &st, c.get("authorDeviceId"))? {
            return Ok(no);
        }
    }
    ask.check()?;
    let r = mutate(cx, msg.get("momentId"), |m| {
        if has_comment(m, c.get("id"))? {
            return Ok(m.clone());
        }
        let comments = union_comments(m.get("comments"), Some(&Jv::Arr(vec![c.clone()])))?;
        Ok(with_lit(m, "comments", comments))
    })?;
    Ok(applied(r))
}

/// `(m.comments ?? []).some((c) => c.id === id)`.
fn has_comment(m: &Jv, id: Option<&Jv>) -> Result<bool, CoreError> {
    let cs = match m.get("comments") {
        None | Some(Jv::Null) => return Ok(false),
        Some(Jv::Arr(a)) => a,
        Some(_) => return Err(jsx::type_err()),
    };
    for c in cs {
        if jsx::same(jsx::prop(Some(c), "id")?, id) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// A reaction or comment on a copy in the cold archive: the next copy (with a
/// stamp after the old one), `done` for no change, or nothing.
fn cold(cx: &Context, ask: &mut Ask, stored: Option<Jv>, msg: Option<Jv>, peer: Option<Jv>, is_comment: bool) -> Run<Value> {
    let no = json!({ "taken": false });
    let (actor, change): (Option<Jv>, Jv) = if is_comment {
        let Some(c) = message_comment(ask, msg.as_ref(), peer.as_ref())? else { return Ok(no) };
        (c.get("authorDeviceId").cloned(), c)
    } else {
        // The archived path checks `on` first, then the heart.
        if !matches!(jsx::get(msg.as_ref(), "on"), Some(Jv::Bool(_))) {
            return Ok(no);
        }
        let Some(h) = reaction_heart(ask, msg.as_ref(), peer.as_ref())? else { return Ok(no) };
        (msg.as_ref().and_then(|m| m.get("deviceId")).cloned(), h)
    };
    cold_apply(cx, ask, stored, actor, change, is_comment, true)
}

/// The change on an archived copy (`mutateArchivedMoment`): the copy that may
/// take it, its next form with a stamp after the old one, or `done` unchanged.
/// `check`: a comment already there by id is no change (a peer's packet).
fn cold_apply(cx: &Context, ask: &mut Ask, stored: Option<Jv>, actor: Option<Jv>, change: Jv, is_comment: bool, check: bool) -> Run<Value> {
    let no = json!({ "taken": false });
    let Some(st) = stored.filter(Jv::truthy) else { return Ok(no) };
    if jsx::truthy(st.get("removedBy")) || !may_react_on(ask, &st, actor.as_ref())? {
        return Ok(no);
    }
    let next = if is_comment {
        if check && has_comment(&st, change.get("id"))? {
            st.clone()
        } else {
            with_lit(&st, "comments", union_comments(st.get("comments"), Some(&Jv::Arr(vec![change])))?)
        }
    } else {
        with_lit(&st, "hearts", union_hearts(st.get("hearts"), Some(&Jv::Arr(vec![change])))?)
    };
    let txt = |v: Option<&Jv>| v.map(Jv::text);
    if txt(next.get("hearts")) == txt(st.get("hearts")) && txt(next.get("comments")) == txt(st.get("comments")) {
        return Ok(json!({ "taken": true }));
    }
    let at = stamp_after(cx, ask, st.get("updatedAt"));
    ask.check()?;
    Ok(json!({ "taken": true, "next": with(&next, &[("updatedAt", Some(at))]).text() }))
}

// ── removals from a peer ────────────────────────────────────────────────────

enum Verdict {
    No,
    Drop,
    Mark(Jv),
}

/// `removerDisplayName(groupId, peer, claimed)`: my mirror's name, never a device id.
fn remover_name(ask: &mut Ask, group: &[u16], peer: &Jv, claimed: Option<&Jv>) -> Run<Jv> {
    let mut mirrored = None;
    for m in ask.group_members(Some(&Jv::Str(group.to_vec())))? {
        let d = m.get("deviceId");
        if jsx::same(d, Some(peer)) || ask.account_proven(d, Some(peer)) {
            mirrored = m.get("displayName").cloned();
            break;
        }
    }
    let usable = |n: Option<&Jv>| -> Result<U16, CoreError> {
        let t = match n {
            None | Some(Jv::Null) => return Ok(Vec::new()),
            Some(Jv::Str(t)) => text::trim(t).to_vec(),
            Some(_) => return Err(jsx::type_err()),
        };
        Ok(if !t.is_empty() && !is_device_id(&t) { t } else { Vec::new() })
    };
    let first = usable(mirrored.as_ref())?;
    let name = if first.is_empty() { usable(claimed)? } else { first };
    Ok(Jv::Str(name))
}

/// `revokeVerdict(stored, msg, peer)` — one decision for the warm feed and the cold archive.
fn verdict(ask: &mut Ask, stored: &Jv, msg: &Jv, peer: Option<&Jv>) -> Run<Verdict> {
    if jsx::truthy(msg.get("removedBy")) {
        let Some(peer) = peer.filter(|p| p.truthy()) else { return Ok(Verdict::No) };
        if jsx::truthy(stored.get("removedBy")) {
            return Ok(Verdict::No);
        }
        let group = moderation_group(Some(stored));
        if !may_moderate(ask, Some(stored), Some(peer))? {
            return Ok(Verdict::No);
        }
        if ask.own_device(stored.get("authorDeviceId")) {
            let claimed = jsx::get(msg.get("removedBy"), "name").cloned();
            return Ok(Verdict::Mark(remover_name(ask, &group, peer, claimed.as_ref())?));
        }
        return Ok(Verdict::Drop);
    }
    if !jsx::same(stored.get("authorDeviceId"), msg.get("authorDeviceId")) || !ask.account_proven(msg.get("authorDeviceId"), peer) {
        return Ok(Verdict::No);
    }
    Ok(Verdict::Drop)
}

/// The removal line on a moment: content gone, the line stays (11.27).
fn removal_line(cx: &Context, ask: &mut Ask, m: &Jv, by: Jv) -> Jv {
    let at = stamp_after(cx, ask, m.get("updatedAt"));
    let mut r = JsObject::new();
    r.set("name", by);
    r.set("at", at.clone());
    keep_removed_empty(with(m, &[("updatedAt", Some(at)), ("removedBy", Some(Jv::Obj(r)))]))
}

/// `applyRemoteMomentRevoke(msg, peer)`, the warm feed's part.
fn revoke(cx: &Context, ask: &mut Ask, msg: Option<Jv>, peer: Option<Jv>) -> Run<Value> {
    let no = json!({ "taken": false });
    let Some(msg) = msg.filter(|m| m.truthy()) else { return Ok(no) };
    if !matches!(msg.get("momentId"), Some(Jv::Str(i)) if !i.is_empty()) {
        return Ok(no);
    }
    let peer = peer.filter(|p| !matches!(p, Jv::Null));
    let id = msg.get("momentId").cloned();
    let Some(stored) = find(cx, id.as_ref())? else {
        // The author's revoke may overtake the post: a tombstone with the author.
        let author = msg.get("authorDeviceId");
        if !jsx::truthy(msg.get("removedBy")) && is_text(author) && ask.account_proven(author, peer.as_ref()) {
            ask.check()?;
            tombstone(cx, id.clone(), author.cloned());
        }
        ask.check()?;
        return Ok(json!({ "taken": false, "cold": true }));
    };
    let v = verdict(ask, &stored, &msg, peer.as_ref())?;
    ask.check()?;
    if matches!(v, Verdict::No) {
        return Ok(no);
    }
    // 4348c: a moderator's removal takes the moment's waiting entries out of
    // every line's queue — the queue lies in the travelling pot, so the web
    // does it (`dropPending`, the moment's id).
    let drop = jsx::truthy(msg.get("removedBy")).then(|| stored.get("id").map(Jv::to_value).unwrap_or(Value::Null));
    let mut out = match v {
        Verdict::Mark(by) => {
            let mut all = load(cx);
            let Some(i) = all.iter().position(|m| jsx::same(m.get("id"), stored.get("id"))) else { return Ok(no) };
            let media = all[i].get("mediaId").map(Jv::text);
            all[i] = removal_line(cx, ask, &all[i], by.clone());
            ask.check()?;
            let w = write_moments(cx, &all)?;
            if !w.ok {
                no.clone()
            } else {
                json!({ "taken": true, "marked": all[i].text(), "byName": by.text(), "media": media, "drain": w.drain })
            }
        }
        _ => {
            let d = remove(cx, stored.get("id").cloned())?;
            if d["removed"] == Value::Bool(true) {
                tombstone(cx, stored.get("id").cloned(), None);
            }
            json!({ "taken": d["removed"], "removed": d })
        }
    };
    if let Some(id) = drop {
        out["dropPending"] = id;
    }
    Ok(out)
}

/// The removal for a copy that lies only in the cold archive — the same verdict.
fn revoke_cold(_cx: &Context, ask: &mut Ask, stored: Option<Jv>, msg: Option<Jv>, peer: Option<Jv>) -> Run<Value> {
    let (Some(stored), Some(msg)) = (stored.filter(Jv::truthy), msg.filter(Jv::truthy)) else { return Ok(json!({ "verdict": "no" })) };
    let peer = peer.filter(|p| !matches!(p, Jv::Null));
    let v = verdict(ask, &stored, &msg, peer.as_ref())?;
    ask.check()?;
    let mut out = match v {
        Verdict::No => json!({ "verdict": "no" }),
        Verdict::Mark(ref by) => json!({ "verdict": "mark", "byName": by.text() }),
        // The tombstone follows once the archive let the copy go (`tombstone`).
        Verdict::Drop => json!({ "verdict": "drop", "media": stored.get("mediaId").map(Jv::text) }),
    };
    // 4348c: the moment's waiting entries go — the web drops them from the pot.
    if !matches!(v, Verdict::No) && jsx::truthy(msg.get("removedBy")) {
        out["dropPending"] = stored.get("id").map(Jv::to_value).unwrap_or(Value::Null);
    }
    Ok(out)
}

/// `applyRemovalToArchived(stored, byName)`: the line on a cold copy (`null`: already there).
fn removal_cold(cx: &Context, ask: &mut Ask, stored: Option<Jv>, by: Option<Jv>) -> Run<Value> {
    let st = stored.unwrap_or(Jv::Null);
    if jsx::truthy(jsx::prop(Some(&st), "removedBy")?) {
        return Ok(Value::Null);
    }
    let next = removal_line(cx, ask, &st, by.unwrap_or(Jv::Null));
    ask.check()?;
    Ok(Value::String(next.text()))
}

// ── covered and asked ───────────────────────────────────────────────────────

/// `isMomentCovered(incoming)`.
fn covered(cx: &Context, inc: Option<Jv>) -> Result<bool, CoreError> {
    let at = match jsx::get(inc.as_ref(), "updatedAt") {
        Some(t @ Jv::Str(_)) => t.clone(),
        _ => s(""),
    };
    let id = jsx::get(inc.as_ref(), "id");
    for m in load(cx) {
        if jsx::same(id_of(&m)?, id) && ge(Some(&or_empty(m.get("updatedAt"))), Some(&at)) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `askMomentMedia(id)` (`auto`: `autoAskMomentMedia`): the mark, and whether it lies.
fn ask_media(cx: &Context, id: Option<Jv>, auto: bool) -> Result<Value, CoreError> {
    let mut all = load(cx);
    let mut idx = None;
    for (i, m) in all.iter().enumerate() {
        if jsx::same(id_of(m)?, id.as_ref()) {
            idx = Some(i);
            break;
        }
    }
    let waiting = idx.and_then(|i| all[i].get("mediaWaiting").cloned());
    let Some(w) = waiting.filter(Jv::truthy) else { return Ok(json!({ "ok": false })) };
    if auto && !jsx::get(Some(&w), "cause").is_some_and(|c| c.is_str("small")) {
        return Ok(json!({ "ok": false }));
    }
    if jsx::truthy(jsx::get(Some(&w), "asked")) || (auto && jsx::truthy(jsx::get(Some(&w), "autoAsk"))) {
        return Ok(json!({ "ok": true }));
    }
    let mut nw = Lit::new();
    nw.spread(Some(&w));
    nw.set(if auto { "autoAsk" } else { "asked" }, Some(Jv::Bool(true)));
    let i = idx.unwrap_or(0);
    all[i] = with(&all[i], &[("mediaWaiting", Some(nw.done()))]);
    let wr = write_moments(cx, &all)?;
    Ok(json!({ "ok": wr.ok, "told": wr.ok, "drain": wr.drain }))
}

/// `isMomentMediaAsked(id)`.
fn asked(cx: &Context, id: Option<Jv>) -> Result<bool, CoreError> {
    Ok(find(cx, id.as_ref())?.is_some_and(|m| jsx::truthy(jsx::get(m.get("mediaWaiting"), "asked"))))
}

/// `momentsWaitingOn(peer)`.
fn waiting_on(cx: &Context, peer: Option<Jv>) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for m in load(cx) {
        let w = jsx::prop(Some(&m), "mediaWaiting")?;
        if jsx::same(jsx::get(w, "peer"), peer.as_ref()) && (!has_media(&m) || jsx::truthy(m.get("mediaSmall"))) {
            out.push(m);
        }
    }
    Ok(out)
}

// ── the faces ───────────────────────────────────────────────────────────────

pub(super) fn query(cx: &Context, q: ReceiptQuery) -> Result<Value, CoreError> {
    Ok(match q {
        ReceiptQuery::Cold { stored, msg, peer, comment, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = cold(cx, &mut ask, val(&stored)?, val(&msg)?, val(&peer)?, comment);
            return ask.finish(r);
        }
        ReceiptQuery::ColdOwn { stored, actor, change, comment, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = cold_apply(cx, &mut ask, val(&stored)?, val(&actor)?, val(&change)?.unwrap_or(Jv::Null), comment, false);
            return ask.finish(r);
        }
        ReceiptQuery::RemovalCold { stored, by, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = removal_cold(cx, &mut ask, val(&stored)?, val(&by)?);
            return ask.finish(r);
        }
        ReceiptQuery::Covered { incoming } => Value::Bool(covered(cx, val(&incoming)?)?),
        ReceiptQuery::Asked { id } => Value::Bool(asked(cx, val(&id)?)?),
        ReceiptQuery::Waiting { peer } => Value::String(Jv::Arr(waiting_on(cx, val(&peer)?)?).text()),
    })
}

pub(super) fn act(cx: &Context, a: ReceiptAction) -> Result<Value, CoreError> {
    Ok(match a {
        ReceiptAction::Door { incoming, peer, held, small, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = door(cx, &mut ask, val(&incoming)?, val(&peer)?, val(&held)?, val(&small)?);
            return ask.finish(r);
        }
        ReceiptAction::Merge { vetted, brings, small } => merge(cx, val(&vetted)?.unwrap_or(Jv::Null), brings, small)?,
        ReceiptAction::React { msg, peer, comment, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let (msg, peer) = (val(&msg)?, val(&peer)?);
            let r = if comment { comment_in(cx, &mut ask, msg, peer) } else { react(cx, &mut ask, msg, peer) };
            return ask.finish(r);
        }
        ReceiptAction::Revoke { msg, peer, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = revoke(cx, &mut ask, val(&msg)?, val(&peer)?);
            return ask.finish(r);
        }
        ReceiptAction::RevokeCold { stored, msg, peer, answers } => {
            let mut ask = Ask::new(answers).map_err(CoreError::Format)?;
            let r = revoke_cold(cx, &mut ask, val(&stored)?, val(&msg)?, val(&peer)?);
            return ask.finish(r);
        }
        ReceiptAction::Ask { id, auto } => ask_media(cx, val(&id)?, auto)?,
    })
}

#[derive(Debug, Clone)]
pub enum ReceiptQuery {
    /// A reaction (`comment: false`) or comment on an archived copy.
    Cold { stored: Option<String>, msg: Option<String>, peer: Option<String>, comment: bool, answers: Option<Value> },
    /// An own heart or comment (`change`) on an archived copy by `actor`.
    ColdOwn { stored: Option<String>, actor: Option<String>, change: Option<String>, comment: bool, answers: Option<Value> },
    /// The removal line on an archived copy.
    RemovalCold { stored: Option<String>, by: Option<String>, answers: Option<Value> },
    Covered { incoming: Option<String> },
    Asked { id: Option<String> },
    Waiting { peer: Option<String> },
}

#[derive(Debug, Clone)]
pub enum ReceiptAction {
    Door { incoming: Option<String>, peer: Option<String>, held: Option<String>, small: Option<String>, answers: Option<Value> },
    Merge { vetted: Option<String>, brings: bool, small: bool },
    /// A reaction (`comment: false`) or comment from a peer.
    React { msg: Option<String>, peer: Option<String>, comment: bool, answers: Option<Value> },
    Revoke { msg: Option<String>, peer: Option<String>, answers: Option<Value> },
    RevokeCold { stored: Option<String>, msg: Option<String>, peer: Option<String>, answers: Option<Value> },
    /// `askMomentMedia` (`auto: false`) / `autoAskMomentMedia`.
    Ask { id: Option<String>, auto: bool },
}

impl ReceiptQuery {
    pub fn parse(q: &str, m: &mut Members) -> Result<Option<ReceiptQuery>, String> {
        Ok(Some(match q {
            "cold" => ReceiptQuery::Cold { stored: m.opt_string("stored")?, msg: m.opt_string("msg")?, peer: m.opt_string("peer")?, comment: m.bool("comment")?, answers: m.value("answers") },
            "coldOwn" => ReceiptQuery::ColdOwn { stored: m.opt_string("stored")?, actor: m.opt_string("actor")?, change: m.opt_string("change")?, comment: m.bool("comment")?, answers: m.value("answers") },
            "removalCold" => ReceiptQuery::RemovalCold { stored: m.opt_string("stored")?, by: m.opt_string("by")?, answers: m.value("answers") },
            "covered" => ReceiptQuery::Covered { incoming: m.opt_string("incoming")? },
            "asked" => ReceiptQuery::Asked { id: m.opt_string("id")? },
            "waiting" => ReceiptQuery::Waiting { peer: m.opt_string("peer")? },
            _ => return Ok(None),
        }))
    }
}

impl ReceiptAction {
    pub fn parse(op: &str, m: &mut Members) -> Result<Option<ReceiptAction>, String> {
        Ok(Some(match op {
            "door" => ReceiptAction::Door { incoming: m.opt_string("incoming")?, peer: m.opt_string("peer")?, held: m.opt_string("held")?, small: m.opt_string("small")?, answers: m.value("answers") },
            "merge" => ReceiptAction::Merge { vetted: m.opt_string("vetted")?, brings: m.bool("brings")?, small: m.bool("small")? },
            "react" => ReceiptAction::React { msg: m.opt_string("msg")?, peer: m.opt_string("peer")?, comment: m.bool("comment")?, answers: m.value("answers") },
            "revoke" => ReceiptAction::Revoke { msg: m.opt_string("msg")?, peer: m.opt_string("peer")?, answers: m.value("answers") },
            "revokeCold" => ReceiptAction::RevokeCold { stored: m.opt_string("stored")?, msg: m.opt_string("msg")?, peer: m.opt_string("peer")?, answers: m.value("answers") },
            "ask" => ReceiptAction::Ask { id: m.opt_string("id")?, auto: m.bool("auto")? },
            _ => return Ok(None),
        }))
    }
}
