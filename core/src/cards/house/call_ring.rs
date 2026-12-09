//! House chat and calls, slice a (card 6 6.141 part 7a, 4014a; the screen
//! share's level gate since 5202au): the ring and
//! key rules beside the call machine (`crate::calls::house`, 3851k) — the
//! decisions of `group-call-ring-gate.ts`, `group-ring-give-up.ts`,
//! `group-call.ts` and `house-call-guest.ts`.
//!
//! * **Is a circle group really mine** (3509g/3509s): it stands here, I did
//!   not remove it, my membership has not ended, I am in its list — and a
//!   contact brought me in, or I or a contact founded it. A stranger who knew
//!   my Arego-ID can found a real, signed group and write me in; his group
//!   fails here.
//! * **Does a ring pass**: never from a blocked person, only for a group that
//!   is really mine, only from a member of exactly that group (the device
//!   itself or proven to be the member's account).
//! * **When a ring gives up** (3207, 3004z/3004ac): every device's retries
//!   ran out on an unverified line → the ring failed; ran out with at least
//!   one device without a line → only the push rang; once a device rang over
//!   a verified line, never.
//! * **A group call's ids**: `group:<24 hex>` from twelve random bytes the web
//!   draws, its channel `call:<id>`; to whom the own key goes (never to
//!   nobody or to myself) and what each `group_call_key` carries, with which
//!   name (`as` — this device is a profile; `own` — the peer may see my
//!   „Persönliche Daten"; `none`), the sent form; where a received key goes
//!   (`call:group:…` a group call, any other text the house call's guest
//!   line, anything else nowhere) and the record it is filed as.
//! * **The house call's guest line** (2956, 0.1.93): a key for the house
//!   call's channel is filed only for the call running here and only along the
//!   guest line (on the guest's device from anyone in the call, on a member's
//!   device from a guest); one for the running call from a sender the roster
//!   does not yet name a guest waits 30 seconds; when the call changes, a
//!   waiting key whose moment passed is dropped, one whose sender is now a
//!   guest is filed, the rest keep waiting.
//!
//! * **A running group call told to the members not in it** (5042, 11.12):
//!   a `group_call_live` notice is read into its record or refused (fresh
//!   within the ring's 45 s, a `group:` call, a known kind, ids only, at most
//!   eight in the call, this device on the call's allowlist, the sender among
//!   those in it unless it says the call ended); one participant tells — the
//!   one with the lowest device id; it tells the allowlisted devices that are
//!   not in the call and are not this one; every 20 s, a record nobody
//!   repeated for 60 s is gone; eight in the call is full; and which sentence
//!   names who is in it (one, two, or two and how many more).
//!
//! What other cards answer is asked of the web the way the house sync asks
//! ([`super::sync::ask`]): `blocked(id)` (card 4), `removed(groupId)` (the
//! removal tombstone), `ended(groupId, me)` (my membership ended,
//! `group_end.rs`), `unknown(id, me)` (card 4's contact rule),
//! `accountProven(memberId, peerId)` (the person index), `further(me)` and
//! `mayCarry(peerId)` (card 2's profiles, card 4's profile rule). The group's
//! meta and members and this account's own devices are handed in. The
//! randomness, the call's state in memory, the timers, the sending and the
//! stores stay on the web.

use super::js;
use super::roles::{Run, S};
use super::sync::ask::arg_text;
use super::sync::members::{dot, elements, opt, truthy};
use crate::cards::cooking::jsx::Lit;
use crate::cards::people::js::{includes, number, type_err};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;
use serde_json::Value;

/// The level from which a house call's screen may be shared (5202au; card 6
/// 6.25: „Nur ab FSK ≥ 16").
pub const SCREEN_SHARE_MIN_LEVEL: f64 = 16.0;

pub const OPS: [&str; 24] = [
    "houseCallScreenShareAllowed", "groupNotMineReason", "groupRingRefusal", "ringGiveUpStep", "groupCallSpaceIdOf", "isGroupCallSpaceId", "groupCallChannelId", "groupCallKeyPlan",
    "groupCallKeyRoute", "receivedGroupCallKey", "houseCallChannelId", "mayFileHouseCallKeyIn", "houseCallKeyRouteIn", "parkedKeyFates",
    "groupCallLiveOf", "groupCallLiveTeller", "groupCallLiveSendTo", "groupCallLiveFull", "groupCallLiveStale", "groupCallLiveWho",
    "groupCallLiveTimes", "groupCallLiveSweepMs", "groupCallLiveFile", "groupCallLiveShown",
];

/// How long a house call key waits for the roster to name its sender a guest.
pub const PARK_MS: f64 = 30_000.0;
/// The virtual space id of a group call.
pub const GROUP_CALL_PREFIX: &str = "group:";
/// A group call's channel.
pub const GROUP_CALL_CHANNEL_PREFIX: &str = "call:group:";
/// How many random bytes a group call id carries.
pub const GROUP_CALL_ID_BYTES: usize = 12;
/// 5042: the people a group call holds (the mesh cap, the server's `call_full`).
pub const GROUP_CALL_MAX: usize = 8;
/// 5042: how far a live notice's stamp may lie from now — the ring's 45 s.
pub const LIVE_FRESH_MS: f64 = 45_000.0;
/// 5042: how often the teller repeats the live notice while the call runs.
pub const LIVE_REPEAT_MS: f64 = 20_000.0;
/// 5042: a live record nobody repeated for this long is gone (three repeats).
pub const LIVE_STALE_MS: f64 = 60_000.0;
/// 5042: the most devices a notice's allowlist may name (eight people's devices).
pub const LIVE_MEMBERS_MAX: usize = 64;

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

fn reason(t: Option<&str>) -> Jv {
    t.map_or(Jv::Null, s)
}

/// `new Set(own)` with me added — the own devices as values.
fn own_set(own: Option<&Jv>, me: &Jv) -> S<Vec<Jv>> {
    // `new Set(undefined)` and `new Set(null)` are empty.
    let mut set = match own {
        None | Some(Jv::Null) => Vec::new(),
        Some(v) => js::iterate(v)?,
    };
    set.push(me.clone());
    Ok(set)
}

fn has(set: &[Jv], v: Option<&Jv>) -> bool {
    v.is_some_and(|v| set.iter().any(|x| x.strict_eq(v)))
}

/// `groupNotMineReason(groupId, myDeviceId)` over the facts handed in.
fn not_mine(r: &mut Run, group: Option<&Jv>, me: Option<&Jv>, meta: Option<&Jv>, members: Option<&Jv>, own: Option<&Jv>) -> S<Option<&'static str>> {
    if !truthy(group) || !truthy(me) || !super::ids::is_group_room(group)? {
        return Ok(Some("keine-gruppen-kennung"));
    }
    if !truthy(meta) {
        return Ok(Some("gruppe-nicht-hier"));
    }
    if r.check("removed", vec![arg_text(group)]) {
        return Ok(Some("gruppe-entfernt"));
    }
    if r.check("ended", vec![arg_text(group), arg_text(me)]) {
        return Ok(Some("mitgliedschaft-beendet"));
    }
    let set = own_set(own, me.unwrap())?;
    let list = elements(members)?.clone();
    let mut listed = false;
    for m in &list {
        if has(&set, dot(Some(m), "deviceId")?.as_ref()) {
            listed = true;
            break;
        }
    }
    if !listed {
        return Ok(Some("ich-nicht-in-liste"));
    }
    // 3509s: a contact brought me in — kept across an owner handover.
    let arrival = dot(meta, "arrival")?;
    if matches!(opt(arrival.as_ref(), "byContact")?, Some(Jv::Bool(true))) {
        return Ok(None);
    }
    let mut owners = Vec::new();
    for m in &list {
        if matches!(dot(Some(m), "role")?, Some(Jv::Str(ref t)) if *t == u16s("owner")) {
            owners.push(m.clone());
        }
    }
    // Every owner is asked in one batch: a missing answer reads „unknown", so
    // the walk goes on to the next owner instead of asking one per round.
    for o in &owners {
        let id = dot(Some(o), "deviceId")?;
        if has(&set, id.as_ref()) || matches!(r.ask.rule("unknown", vec![arg_text(id.as_ref()), arg_text(me)]), Some(Value::Bool(false))) {
            return Ok(None);
        }
    }
    Ok(Some(if owners.is_empty() { "kein-gruender-in-liste" } else { "gruender-kein-kontakt" }))
}

/// `groupRingRefusal(groupId, peerId, myDeviceId)` over the facts handed in.
fn refusal(r: &mut Run, group: Option<&Jv>, peer: Option<&Jv>, me: Option<&Jv>, meta: Option<&Jv>, members: Option<&Jv>, own: Option<&Jv>) -> S<Option<&'static str>> {
    if !matches!(group, Some(Jv::Str(t)) if !t.is_empty()) {
        return Ok(Some("ohne-gruppe"));
    }
    if !truthy(peer) {
        return Ok(Some("ohne-absender"));
    }
    if r.check("blocked", vec![arg_text(peer)]) {
        return Ok(Some("blockiert"));
    }
    if let Some(why) = not_mine(r, group, me, meta, members, own)? {
        return Ok(Some(why));
    }
    for m in elements(members)?.clone() {
        let id = dot(Some(&m), "deviceId")?;
        let same = matches!((id.as_ref(), peer), (Some(a), Some(b)) if a.strict_eq(b));
        if same || r.check("accountProven", vec![arg_text(id.as_ref()), arg_text(peer)]) {
            return Ok(None);
        }
    }
    Ok(Some("absender-nicht-in-liste"))
}

/// One event of `createRingGiveUp`: the state after it and what fires.
fn give_up_step(state: Option<&Jv>, targets: Option<&Jv>, event: Option<&Jv>, security: Option<&Jv>) -> Result<Jv, CoreError> {
    let flag = |k: &str| matches!(state.and_then(|st| st.get(k)), Some(Jv::Bool(true)));
    let count = |k: &str| match state.and_then(|st| st.get(k)) {
        Some(Jv::Num(n)) => *n,
        _ => 0.0,
    };
    let (mut rang, mut done) = (flag("rang"), flag("done"));
    let (mut failed, mut out) = (count("failed"), count("outOfTries"));
    let targets = number(targets);
    let mut fire = None;
    match event.and_then(Jv::as_str).map(crate::jsv::jv::lossy).as_deref() {
        Some("rang") => rang = true,
        Some("gaveUp") => {
            out += 1.0;
            if matches!(security, Some(Jv::Str(t)) if *t == u16s("ecdh")) {
                failed += 1.0;
            }
            if !(rang || done) {
                if failed >= targets {
                    done = true;
                    fire = Some("allFailed");
                } else if out >= targets {
                    done = true;
                    fire = Some("pushOnly");
                }
            }
        }
        _ => return Err(super::bad("ringGiveUpStep: `event` is neither `rang` nor `gaveUp`".into())),
    }
    let mut st = Lit::new();
    st.set("rang", Some(Jv::Bool(rang))).set("failed", Some(Jv::Num(failed))).set("outOfTries", Some(Jv::Num(out))).set("done", Some(Jv::Bool(done)));
    let mut o = Lit::new();
    o.set("state", Some(st.done())).set("fire", Some(reason(fire)));
    Ok(o.done())
}

/// `group:` + the twelve bytes in lower hex.
fn space_id_of(random: Option<&Jv>) -> Result<Jv, CoreError> {
    let bytes = match random {
        Some(Jv::Arr(a)) if a.len() == GROUP_CALL_ID_BYTES => a,
        _ => return Err(super::bad(format!("groupCallSpaceIdOf: `random` is not {GROUP_CALL_ID_BYTES} bytes"))),
    };
    let mut out = String::from(GROUP_CALL_PREFIX);
    for b in bytes {
        match b {
            Jv::Num(n) if n.fract() == 0.0 && (0.0..=255.0).contains(n) => out.push_str(&format!("{:02x}", *n as u8)),
            _ => return Err(super::bad("groupCallSpaceIdOf: a byte out of range".into())),
        }
    }
    Ok(s(&out))
}

/// `id.startsWith(prefix)`: only a string has it.
fn starts(id: Option<&Jv>, prefix: &str) -> S<bool> {
    match id {
        Some(Jv::Str(t)) => Ok(t.starts_with(&u16s(prefix))),
        _ => Err(type_err().into()),
    }
}

/// `` `call:${x}` ``.
fn channel_of(x: Option<&Jv>) -> U16 {
    let mut t = u16s("call:");
    t.extend(js::string_of(x));
    t
}

/// To whom the own key goes and what each message carries besides the name.
fn key_plan(r: &mut Run, channel: Option<&Jv>, me: Option<&Jv>, peers: Option<&Jv>, own: Option<&Jv>) -> S<Jv> {
    let list = match peers {
        Some(v) => js::iterate(v)?,
        None => return Err(type_err().into()),
    };
    let mut out = Vec::new();
    for peer in list {
        if !peer.truthy() || me.is_some_and(|me| peer.strict_eq(me)) {
            continue;
        }
        let name = if r.check("further", vec![arg_text(me)]) {
            "as"
        } else if r.check("mayCarry", vec![arg_text(Some(&peer))]) {
            "own"
        } else {
            "none"
        };
        let mut msg = Lit::new();
        msg.set("_t", Some(s("group_call_key")))
            .set("channelId", channel.cloned())
            .set("senderDeviceId", me.cloned())
            .set("keyBase64", dot(own, "keyBase64")?)
            .set("generatedAt", dot(own, "generatedAt")?);
        let mut o = Lit::new();
        o.set("to", Some(peer)).set("name", Some(s(name))).set("msg", Some(msg.done()));
        out.push(o.done());
    }
    Ok(Jv::Arr(out))
}

/// Where a received key goes.
fn key_route(msg: Option<&Jv>) -> S<Jv> {
    Ok(s(match dot(msg, "channelId")? {
        Some(Jv::Str(t)) if t.starts_with(&u16s(GROUP_CALL_CHANNEL_PREFIX)) => "group",
        Some(Jv::Str(_)) => "house",
        _ => "drop",
    }))
}

/// The record a received key is filed as.
fn received(msg: Option<&Jv>, at: Option<&Jv>) -> S<Jv> {
    let mut o = Lit::new();
    o.set("senderDeviceId", dot(msg, "senderDeviceId")?)
        .set("channelId", dot(msg, "channelId")?)
        .set("keyBase64", dot(msg, "keyBase64")?)
        .set("receivedAt", at.cloned());
    Ok(o.done())
}

/// `!call || channelId !== houseCallChannelId(call.spaceId)`: not this call's channel.
fn other_call(call: Option<&Jv>, channel: Option<&Jv>) -> S<bool> {
    if !truthy(call) {
        return Ok(true);
    }
    let own = channel_of(dot(call, "spaceId")?.as_ref());
    Ok(!matches!(channel, Some(Jv::Str(t)) if *t == own))
}

/// `mayFileHouseCallKeyIn(call, channelId, senderDeviceId)` — `call.asGuest ||
/// call.guestIds.includes(sender)`, the value JavaScript's `||` gives.
fn may_file(call: Option<&Jv>, channel: Option<&Jv>, sender: Option<&Jv>) -> S<Jv> {
    if other_call(call, channel)? {
        return Ok(Jv::Bool(false));
    }
    let guest = dot(call, "asGuest")?;
    if truthy(guest.as_ref()) {
        return Ok(guest.unwrap());
    }
    let ids = dot(call, "guestIds")?.ok_or_else(type_err)?;
    Ok(Jv::Bool(includes(&ids, sender)?))
}

fn route(call: Option<&Jv>, channel: Option<&Jv>, sender: Option<&Jv>, now: Option<&Jv>) -> S<Jv> {
    let mut o = Lit::new();
    if may_file(call, channel, sender)?.truthy() {
        o.set("route", Some(s("file")));
    } else if other_call(call, channel)? {
        o.set("route", Some(s("drop")));
    } else {
        let Some(Jv::Num(now)) = now else { return Err(super::bad("houseCallKeyRouteIn: `now` is no number".into()).into()) };
        o.set("route", Some(s("park"))).set("until", Some(Jv::Num(now + PARK_MS)));
    }
    Ok(o.done())
}

/// For each parked key, in order: dropped, filed or kept waiting.
fn fates(call: Option<&Jv>, parked: Option<&Jv>, now: Option<&Jv>) -> S<Jv> {
    let Some(Jv::Arr(list)) = parked else { return Err(super::bad("parkedKeyFates: `parked` is no list".into()).into()) };
    let now = number(now);
    let mut out = Vec::new();
    for e in list {
        let (sender, p) = match e {
            Jv::Arr(pair) if pair.len() == 2 => (&pair[0], &pair[1]),
            _ => return Err(super::bad("parkedKeyFates: an entry is no [sender, key]".into()).into()),
        };
        let fate = if number(dot(Some(p), "until")?.as_ref()) < now {
            "drop"
        } else if may_file(call, dot(Some(p), "channelId")?.as_ref(), Some(sender))?.truthy() {
            "file"
        } else {
            "keep"
        };
        out.push(Jv::Arr(vec![sender.clone(), s(fate)]));
    }
    Ok(Jv::Arr(out))
}

/// A list of non-empty device ids, each once, or `None` when it is no list,
/// holds anything else or more than `max`.
fn id_list(v: Option<&Jv>, max: usize) -> Option<Vec<Jv>> {
    let list = js::arr(v)?;
    let mut out: Vec<Jv> = Vec::new();
    for x in list {
        match x {
            Jv::Str(t) if !t.is_empty() => {
                if !out.iter().any(|o| o.strict_eq(x)) {
                    out.push(x.clone());
                }
            }
            _ => return None,
        }
    }
    if out.len() > max {
        return None;
    }
    Some(out)
}

fn non_empty_text(v: Option<&Jv>) -> bool {
    matches!(js::text(v), Some(t) if !t.is_empty())
}

/// 5042: a received `group_call_live` as its record, or `null`. `ageMs` is
/// now minus the notice's stamp (the web parses the date), `now` the time
/// the record is filed at.
fn live_of(msg: Option<&Jv>, age: Option<&Jv>, now: Option<&Jv>, me: Option<&Jv>) -> Jv {
    let field = |k: &str| js::opt(msg, k);
    if !js::is_object(msg) || !matches!(js::text(field("_t").as_ref()), Some(t) if t == u16s("group_call_live").as_slice()) {
        return Jv::Null;
    }
    let age = number(age);
    if !age.is_finite() || age.abs() > LIVE_FRESH_MS {
        return Jv::Null;
    }
    let (group, call, kind, sender) = (field("groupId"), field("callSpaceId"), field("callType"), field("senderDeviceId"));
    if !non_empty_text(group.as_ref()) || !non_empty_text(sender.as_ref()) || !non_empty_text(me) {
        return Jv::Null;
    }
    if !matches!(js::text(call.as_ref()), Some(t) if t.starts_with(&u16s(GROUP_CALL_PREFIX)) && t.len() > GROUP_CALL_PREFIX.len()) {
        return Jv::Null;
    }
    if !matches!(js::text(kind.as_ref()), Some(t) if t == u16s("audio").as_slice() || t == u16s("video").as_slice()) {
        return Jv::Null;
    }
    let Some(inside) = id_list(field("participantDeviceIds").as_ref(), GROUP_CALL_MAX) else { return Jv::Null };
    let Some(allowed) = id_list(field("memberDeviceIds").as_ref(), LIVE_MEMBERS_MAX) else { return Jv::Null };
    let ended = matches!(field("ended"), Some(Jv::Bool(true)));
    if !has(&allowed, me) {
        return Jv::Null;
    }
    if !ended && !has(&inside, sender.as_ref()) {
        return Jv::Null;
    }
    let mut o = Lit::new();
    o.set("groupId", group)
        .set("callSpaceId", call)
        .set("callType", kind)
        .set("senderDeviceId", sender)
        .set("participantDeviceIds", Some(Jv::Arr(inside)))
        .set("memberDeviceIds", Some(Jv::Arr(allowed)))
        .set("ended", Some(Jv::Bool(ended)))
        .set("at", Some(Jv::Num(number(now))));
    o.done()
}

/// 5042: this device tells — it has the lowest id of those in the call and itself.
fn live_teller(me: Option<&Jv>, inside: Option<&Jv>) -> bool {
    let Some(mine) = js::text(me) else { return false };
    if mine.is_empty() {
        return false;
    }
    js::arr(inside).map_or(true, |list| list.iter().all(|x| match x {
        Jv::Str(t) if !t.is_empty() => mine <= t.as_slice(),
        _ => true,
    }))
}

/// 5042: the devices the notice goes to — on the allowlist, not in the call, not me.
fn live_send_to(targets: Option<&Jv>, allowed: Option<&Jv>, inside: Option<&Jv>, me: Option<&Jv>) -> Jv {
    let allowed = js::arr(allowed).cloned().unwrap_or_default();
    let inside = js::arr(inside).cloned().unwrap_or_default();
    let mut out: Vec<Jv> = Vec::new();
    for t in js::arr(targets).cloned().unwrap_or_default() {
        if !matches!(&t, Jv::Str(x) if !x.is_empty()) {
            continue;
        }
        if !has(&allowed, Some(&t)) || has(&inside, Some(&t)) || me.is_some_and(|m| t.strict_eq(m)) {
            continue;
        }
        if !out.iter().any(|o| o.strict_eq(&t)) {
            out.push(t);
        }
    }
    Jv::Arr(out)
}

/// 5042: the sentence naming who is in the call, from the names of the
/// people in it (each person once, in order): `none`, `one` {a}, `two` {a, b},
/// `more` {a, b, count} — `count` the people beyond the two named.
fn live_who(names: Option<&Jv>) -> Jv {
    let list: Vec<Jv> = js::arr(names).cloned().unwrap_or_default();
    let mut o = Lit::new();
    match list.len() {
        0 => {
            o.set("key", Some(s("none")));
        }
        1 => {
            o.set("key", Some(s("one"))).set("a", Some(list[0].clone()));
        }
        2 => {
            o.set("key", Some(s("two"))).set("a", Some(list[0].clone())).set("b", Some(list[1].clone()));
        }
        n => {
            o.set("key", Some(s("more")))
                .set("a", Some(list[0].clone()))
                .set("b", Some(list[1].clone()))
                .set("count", Some(Jv::Num((n - 2) as f64)));
        }
    }
    o.done()
}

fn live_times() -> Jv {
    let mut o = Lit::new();
    o.set("repeatMs", Some(Jv::Num(LIVE_REPEAT_MS)))
        .set("staleMs", Some(Jv::Num(LIVE_STALE_MS)))
        .set("max", Some(Jv::Num(GROUP_CALL_MAX as f64)));
    o.done()
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "groupNotMineReason" => {
            let (g, me, meta, list, own) = (a("groupId")?, a("myDeviceId")?, a("meta")?, a("members")?, a("own")?);
            reason(not_mine(r, g.as_ref(), me.as_ref(), meta.as_ref(), list.as_ref(), own.as_ref())?)
        }
        "groupRingRefusal" => {
            let (g, peer, me, meta, list, own) = (a("groupId")?, a("peerId")?, a("myDeviceId")?, a("meta")?, a("members")?, a("own")?);
            reason(refusal(r, g.as_ref(), peer.as_ref(), me.as_ref(), meta.as_ref(), list.as_ref(), own.as_ref())?)
        }
        "ringGiveUpStep" => {
            let (st, t, e, sec) = (a("state")?, a("targets")?, a("event")?, a("security")?);
            give_up_step(st.as_ref(), t.as_ref(), e.as_ref(), sec.as_ref())?
        }
        "groupCallSpaceIdOf" => space_id_of(a("random")?.as_ref())?,
        "isGroupCallSpaceId" => Jv::Bool(starts(a("id")?.as_ref(), GROUP_CALL_PREFIX)?),
        "groupCallChannelId" => Jv::Str(channel_of(a("callSpaceId")?.as_ref())),
        "houseCallChannelId" => Jv::Str(channel_of(a("spaceId")?.as_ref())),
        // 5202au: a house call's screen share opens only from FSK 16, at the
        // level the caller read (`loadFskLevel` in the call, the stored one in
        // its overlay); anything not a number of at least 16 is refused.
        "houseCallScreenShareAllowed" => Jv::Bool(crate::cards::people::js::number(a("level")?.as_ref()) >= SCREEN_SHARE_MIN_LEVEL),
        "groupCallKeyPlan" => {
            let (c, me, peers, own) = (a("channelId")?, a("myDeviceId")?, a("peerIds")?, a("own")?);
            key_plan(r, c.as_ref(), me.as_ref(), peers.as_ref(), own.as_ref())?
        }
        "groupCallKeyRoute" => key_route(a("msg")?.as_ref())?,
        "receivedGroupCallKey" => {
            let (msg, at) = (a("msg")?, a("receivedAt")?);
            received(msg.as_ref(), at.as_ref())?
        }
        "mayFileHouseCallKeyIn" => {
            let (call, c, sender) = (a("call")?, a("channelId")?, a("senderDeviceId")?);
            may_file(call.as_ref(), c.as_ref(), sender.as_ref())?
        }
        "houseCallKeyRouteIn" => {
            let (call, c, sender, now) = (a("call")?, a("channelId")?, a("senderDeviceId")?, a("now")?);
            route(call.as_ref(), c.as_ref(), sender.as_ref(), now.as_ref())?
        }
        "parkedKeyFates" => {
            let (call, parked, now) = (a("call")?, a("parked")?, a("now")?);
            fates(call.as_ref(), parked.as_ref(), now.as_ref())?
        }
        "groupCallLiveOf" => {
            let (msg, age, now, me) = (a("msg")?, a("ageMs")?, a("now")?, a("myDeviceId")?);
            live_of(msg.as_ref(), age.as_ref(), now.as_ref(), me.as_ref())
        }
        "groupCallLiveTeller" => {
            let (me, inside) = (a("myDeviceId")?, a("participantDeviceIds")?);
            Jv::Bool(live_teller(me.as_ref(), inside.as_ref()))
        }
        "groupCallLiveSendTo" => {
            let (t, allowed, inside, me) = (a("targets")?, a("memberDeviceIds")?, a("participantDeviceIds")?, a("myDeviceId")?);
            live_send_to(t.as_ref(), allowed.as_ref(), inside.as_ref(), me.as_ref())
        }
        "groupCallLiveFull" => Jv::Bool(number(a("count")?.as_ref()) >= GROUP_CALL_MAX as f64),
        "groupCallLiveStale" => {
            let (at, now) = (a("at")?, a("now")?);
            let gap = number(now.as_ref()) - number(at.as_ref());
            Jv::Bool(!gap.is_finite() || gap > LIVE_STALE_MS)
        }
        "groupCallLiveWho" => live_who(a("names")?.as_ref()),
        "groupCallLiveTimes" => live_times(),
        // 5984i: the records' own rules — when the sweep looks next (just
        // after the oldest record goes stale, never sooner than a second),
        // what a filed notice does, whether a record stands as a card.
        "groupCallLiveSweepMs" => {
            let (ats, now) = (a("ats")?, a("now")?);
            let mut next = f64::INFINITY;
            for at in elements(ats.as_ref())? {
                let v = number(Some(at)) + LIVE_STALE_MS + 1.0;
                next = if v.is_nan() || next.is_nan() { f64::NAN } else { next.min(v) };
            }
            let d = next - number(now.as_ref());
            Jv::Num(if d.is_nan() { f64::NAN } else { d.max(1000.0) })
        }
        "groupCallLiveFile" => {
            let st = a("s")?;
            let (cur, call) = (dot(st.as_ref(), "current")?, dot(st.as_ref(), "call")?);
            s(if !truthy(dot(st.as_ref(), "ended")?.as_ref()) {
                "set"
            } else if cur == call {
                "drop"
            } else {
                "ignore"
            })
        }
        "groupCallLiveShown" => {
            let st = a("s")?;
            let mut shown = true;
            for k in ["ended", "stale", "own", "mine"] {
                shown &= !truthy(dot(st.as_ref(), k)?.as_ref());
            }
            Jv::Bool(shown)
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_ring_that_rang_never_gives_up() {
        let step = |st: Option<&Jv>, e: &str, sec: &str| give_up_step(st, Some(&Jv::Num(1.0)), Some(&s(e)), Some(&s(sec))).unwrap();
        let rang = step(None, "rang", "");
        let after = step(rang.get("state"), "gaveUp", "ecdh");
        assert_eq!(after.get("fire"), Some(&Jv::Null));
        let alone = step(None, "gaveUp", "ecdh");
        assert_eq!(alone.get("fire"), Some(&s("allFailed")));
        let push = step(None, "gaveUp", "none");
        assert_eq!(push.get("fire"), Some(&s("pushOnly")));
    }

    fn ids(v: &[&str]) -> Jv {
        Jv::Arr(v.iter().map(|t| s(t)).collect())
    }

    fn notice(ended: bool, inside: &[&str], allowed: &[&str]) -> Jv {
        let mut o = Lit::new();
        o.set("_t", Some(s("group_call_live")))
            .set("groupId", Some(s("g1")))
            .set("callSpaceId", Some(s("group:00ff")))
            .set("callType", Some(s("video")))
            .set("senderDeviceId", Some(s("bb")))
            .set("participantDeviceIds", Some(ids(inside)))
            .set("memberDeviceIds", Some(ids(allowed)));
        if ended {
            o.set("ended", Some(Jv::Bool(true)));
        }
        o.done()
    }

    #[test]
    fn a_live_notice_is_read_or_refused() {
        let me = s("cc");
        let now = Jv::Num(1000.0);
        let fresh = Jv::Num(10.0);
        let ok = live_of(Some(&notice(false, &["bb", "dd"], &["bb", "cc", "dd"])), Some(&fresh), Some(&now), Some(&me));
        assert_eq!(ok.get("groupId"), Some(&s("g1")));
        assert_eq!(ok.get("ended"), Some(&Jv::Bool(false)));
        assert_eq!(ok.get("participantDeviceIds"), Some(&ids(&["bb", "dd"])));
        // too old, me not allowed, sender not inside, too many inside
        assert_eq!(live_of(Some(&notice(false, &["bb"], &["cc"])), Some(&Jv::Num(46_000.0)), Some(&now), Some(&me)), Jv::Null);
        assert_eq!(live_of(Some(&notice(false, &["bb"], &["bb"])), Some(&fresh), Some(&now), Some(&me)), Jv::Null);
        assert_eq!(live_of(Some(&notice(false, &["dd"], &["cc"])), Some(&fresh), Some(&now), Some(&me)), Jv::Null);
        let nine = ["a", "b", "c", "d", "e", "f", "g", "h", "bb"];
        assert_eq!(live_of(Some(&notice(false, &nine, &["cc"])), Some(&fresh), Some(&now), Some(&me)), Jv::Null);
        // the end may come from one who already left
        let end = live_of(Some(&notice(true, &[], &["cc"])), Some(&fresh), Some(&now), Some(&me));
        assert_eq!(end.get("ended"), Some(&Jv::Bool(true)));
    }

    #[test]
    fn the_lowest_id_tells_the_others() {
        assert!(live_teller(Some(&s("aa")), Some(&ids(&["bb", "cc"]))));
        assert!(!live_teller(Some(&s("cc")), Some(&ids(&["bb", "cc"]))));
        assert!(live_teller(Some(&s("cc")), Some(&ids(&[]))));
        let to = live_send_to(Some(&ids(&["bb", "dd", "ee", "aa"])), Some(&ids(&["aa", "bb", "dd"])), Some(&ids(&["bb"])), Some(&s("aa")));
        assert_eq!(to, ids(&["dd"]));
    }

    #[test]
    fn who_is_in_the_call_reads_one_two_or_more() {
        assert_eq!(live_who(Some(&ids(&["Karin"]))).get("key"), Some(&s("one")));
        assert_eq!(live_who(Some(&ids(&["Emma", "Karin"]))).get("b"), Some(&s("Karin")));
        let more = live_who(Some(&ids(&["Emma", "Karin", "Jan", "Ole"])));
        assert_eq!(more.get("key"), Some(&s("more")));
        assert_eq!(more.get("count"), Some(&Jv::Num(2.0)));
    }

    #[test]
    fn a_group_call_id_is_lower_hex() {
        let bytes = Jv::Arr((0..12).map(|i| Jv::Num((i * 23) as f64)).collect());
        assert_eq!(space_id_of(Some(&bytes)).unwrap(), s("group:00172e455c738aa1b8cfe6fd"));
        assert!(space_id_of(Some(&Jv::Arr(vec![Jv::Num(256.0); 12]))).is_err());
        assert!(space_id_of(Some(&Jv::Arr(vec![Jv::Num(1.0); 11]))).is_err());
    }
}
