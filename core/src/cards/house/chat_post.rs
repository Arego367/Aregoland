//! Who a post of a house chat goes to, and who takes it (7197, card 6 6.24).
//!
//! A post reaches the devices that sit in its channel live. Every device of
//! everybody who may READ the channel also gets it through the send box, and
//! that way asks here three times:
//!
//! * `chatPostTargets` — when it is written: the readers' devices, my own
//!   others among them. `null` when the channel is not here or I may not
//!   write in it.
//! * `chatPostStands` — before every (re)send (Vision#314): the author may
//!   still write and the target may still read. `null` for a house that is
//!   not here: nothing is known, so the order stays.
//! * `chatPostTake` — on arrival: `never` for somebody else's post under this
//!   sender's name, `early` while the roster or the roles here do not (yet)
//!   allow it — no receipt, so it comes again.

use super::js;
use super::roles::{Run, S};
use super::room_tasks::space;
use super::sync::members::{can_see_channel, can_write_channel, device_ids, dot, has_device, includes, opt, or_empty, role_list, same, truthy};
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;

pub const OPS: [&str; 3] = ["chatPostTargets", "chatPostStands", "chatPostTake"];

/// A channel of the house or of one of its rooms.
fn channel(house: &Jv, id: Option<&Jv>) -> S<Option<Jv>> {
    let mut all = or_empty(dot(Some(house), "channels")?.as_ref())?;
    for room in or_empty(dot(Some(house), "rooms")?.as_ref())? {
        all.extend(or_empty(opt(Some(&room), "channels")?.as_ref())?);
    }
    for c in all {
        if truthy(id) && same(opt(Some(&c), "id")?.as_ref(), id) {
            return Ok(Some(c));
        }
    }
    Ok(None)
}

pub(super) fn members(house: &Jv) -> S<Vec<Jv>> {
    let all = or_empty(dot(Some(house), "members")?.as_ref())?;
    Ok(all.into_iter().filter(|m| truthy(Some(m))).collect())
}

pub(super) fn member_of(all: &[Jv], device: Option<&Jv>) -> S<Option<Jv>> {
    for m in all {
        if has_device(m, device)? {
            return Ok(Some(m.clone()));
        }
    }
    Ok(None)
}

/// The readers' rule of the channel's list (`rights::restricted`).
fn reads(member: &Jv, channel: &Jv) -> S<bool> {
    if let Some(out) = opt(Some(channel), "excludedMemberIds")?.filter(|x| truthy(Some(x))) {
        if includes(&out, dot(Some(member), "deviceId")?.as_ref())? {
            return Ok(false);
        }
    }
    Ok(can_see_channel(Some(&role_list(member)?), channel)?)
}

pub(super) fn writes(member: &Jv, channel: &Jv) -> S<bool> {
    Ok(can_write_channel(Some(&role_list(member)?), channel)?)
}

fn targets(r: &Run, space_id: Option<&Jv>, channel_id: Option<&Jv>, me: Option<&Jv>) -> S<Option<Jv>> {
    let Some(house) = space(r, space_id)? else { return Ok(None) };
    let Some(ch) = channel(&house, channel_id)? else { return Ok(None) };
    let all = members(&house)?;
    match member_of(&all, me)? {
        Some(mine) if writes(&mine, &ch)? => {}
        _ => return Ok(None),
    }
    let mut out: Vec<Jv> = Vec::new();
    for m in &all {
        if !reads(m, &ch)? {
            continue;
        }
        for id in device_ids(m)?.into_iter().flatten() {
            if truthy(Some(&id)) && !same(Some(&id), me) && !out.iter().any(|x| same(Some(x), Some(&id))) {
                out.push(id);
            }
        }
    }
    Ok(Some(Jv::Arr(out)))
}

fn stands(r: &Run, space_id: Option<&Jv>, channel_id: Option<&Jv>, author: Option<&Jv>, target: Option<&Jv>) -> S<Option<bool>> {
    let Some(house) = space(r, space_id)? else { return Ok(None) };
    let Some(ch) = channel(&house, channel_id)? else { return Ok(Some(false)) };
    let all = members(&house)?;
    let (Some(from), Some(to)) = (member_of(&all, author)?, member_of(&all, target)?) else { return Ok(Some(false)) };
    Ok(Some(writes(&from, &ch)? && reads(&to, &ch)?))
}

fn take(r: &Run, space_id: Option<&Jv>, channel_id: Option<&Jv>, author: Option<&Jv>, sender: Option<&Jv>, me: Option<&Jv>) -> S<&'static str> {
    let Some(house) = space(r, space_id)? else { return Ok("early") };
    let all = members(&house)?;
    let Some(from) = member_of(&all, sender)? else { return Ok("early") };
    // Only the author's own devices hand a post in on this way.
    if !has_device(&from, author)? {
        return Ok("never");
    }
    let (Some(ch), Some(mine)) = (channel(&house, channel_id)?, member_of(&all, me)?) else { return Ok("early") };
    Ok(if writes(&from, &ch)? && reads(&mine, &ch)? { "take" } else { "early" })
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    let (sp, ch) = (a("spaceId")?, a("channelId")?);
    match op {
        "chatPostTargets" => {
            let me = a("me")?;
            targets(r, sp.as_ref(), ch.as_ref(), me.as_ref())
        }
        "chatPostStands" => {
            let (author, target) = (a("author")?, a("target")?);
            Ok(stands(r, sp.as_ref(), ch.as_ref(), author.as_ref(), target.as_ref())?.map(Jv::Bool))
        }
        "chatPostTake" => {
            let (author, sender, me) = (a("author")?, a("sender")?, a("me")?);
            Ok(Some(Jv::Str(u16s(take(r, sp.as_ref(), ch.as_ref(), author.as_ref(), sender.as_ref(), me.as_ref())?))))
        }
        _ => Err(super::unknown("roles", op).into()),
    }
}
