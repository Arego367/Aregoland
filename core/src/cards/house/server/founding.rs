//! A house founded and closed (`house-actions.ts`, card 6 part 2d-4, 4009z):
//! the new house with its founder as the only member (`newHouseRecord`), and
//! the founder closing it for everyone (`closeHouse`, 1097, 2096, 3305).
//!
//! What other files do is asked of the web one call at a time, by the web
//! function's name and in the order the web code ran them: the house id
//! (`createSpaceId`, already the core's `ids` part with the web's randomness),
//! the trial (`makeInitialSpacePayState`), the founder's shared name
//! (`ownShareableNameAs`); and for a close the death proof
//! (`createSpaceDeath`, signed by the web's account key; the proof stays on
//! the web, the core learns whether there is one), the death book
//! (`recordSpaceDeath`, `isSpaceDead`), the closing row
//! (`rememberClosedSpace`), the broadcast (`broadcastSpaceDeath`), whether
//! the identity can sign (`canSign`, `tryOwnerAuth`: the key stays on the
//! web), the held purge (`setPurgePending`, `flushSpacePurges` with the
//! directory fallback the web runs once its outcome is in) and the local
//! purge (`purgeSpaceData`). The broadcast, the flush and the local purge run
//! beside the close; the core decides who may close, what happens in which
//! order and where it stops.

use serde_json::Value;

use super::{ret, Run};
use crate::cards::house::js::{self, R};
use crate::cards::people::js::{self as pjs};
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::text;
use crate::jsv::wire::Members;

pub const OPS: [&str; 2] = ["newHouseRecord", "closeHouse"];

/// `DEFAULT_FOUNDER_GONE_ACTION` (`space-founder-gone.ts`): a new house stays
/// when its founder is gone, and can get a new one by request.
pub const DEFAULT_FOUNDER_GONE_ACTION: &str = "transfer";

pub fn run(r: &mut Run, op: &str, m: &mut Members) -> R<Value> {
    match op {
        "newHouseRecord" => found(r, m),
        "closeHouse" => close(r, m),
        _ => Err(crate::cards::house::unknown("server", op)),
    }
}

/// A question to the web; `None` = asked (the run ends with its question).
fn ask(r: &mut Run, f: &str, args: Vec<Jv>) -> Option<Option<Jv>> {
    let a = args.into_iter().map(|v| js::answer(Some(v))).collect();
    let v = r.web(f, a)?;
    Some(if v.is_null() { None } else { Some(Jv::from_value(&v)) })
}

fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

/// `String.prototype.trim` of a member that must be a string (else the web threw).
fn trimmed(o: &Jv, k: &str) -> R<Jv> {
    match o.get(k) {
        Some(Jv::Str(t)) => Ok(Jv::Str(text::trim(t).to_vec())),
        _ => Err(super::type_error()),
    }
}

fn found(r: &mut Run, m: &mut Members) -> R<Value> {
    let o = js::arg(m, "o")?.unwrap_or(Jv::Null);
    let founder = o.get("founderId").cloned().unwrap_or(Jv::Null);
    // The id carries its founder (`space-id.ts`, 1267).
    let Some(id) = ask(r, "createSpaceId", vec![founder.clone()]) else { return Ok(Value::Null) };
    let id = id.unwrap_or(Jv::Null);
    // 1168 Sub c: the 7-day trial at creation (the server's anchor follows).
    let Some(pay) = ask(r, "makeInitialSpacePayState", vec![]) else { return Ok(Value::Null) };
    let pay = pay.unwrap_or(Jv::Null);
    let now = s(&crate::transport::sync::json::iso(r.at as i64));
    let (name, description) = (trimmed(&o, "name")?, trimmed(&o, "description")?);
    // 3301: the founding identity's own shared name.
    let Some(own) = ask(r, "ownShareableNameAs", vec![founder.clone()]) else { return Ok(Value::Null) };

    let mut member = Jv::obj();
    member.set("deviceId", founder.clone());
    member.set("displayName", own.unwrap_or(Jv::Null));
    member.set("role", s("founder"));
    member.set("joinedAt", now.clone());

    // `createGlobalChannel(spaceId)` — 1171a: the global chat is the welcome view.
    let mut channel = Jv::obj();
    channel.set("id", Jv::Str([u16s("ch-global-"), js::string_of(Some(&id))].concat()));
    channel.set("spaceId", id.clone());
    channel.set("name", s("Global"));
    channel.set("isGlobal", Jv::Bool(true));
    channel.set("readRoles", Jv::Arr(vec![s("founder"), s("admin"), s("guest")]));
    channel.set("writeRoles", Jv::Arr(vec![s("founder"), s("admin")]));
    channel.set("public", Jv::Bool(true));
    channel.set("createdAt", now.clone());
    channel.set("unreadCount", Jv::Num(0.0));

    let field = |k: &str| o.get(k).cloned();
    let mut h = Jv::obj();
    h.set("id", id);
    h.set("name", name);
    h.set("description", description);
    for k in ["template", "color"] {
        if let Some(v) = field(k) {
            h.set(k, v);
        }
    }
    h.set("founderId", founder);
    h.set("members", Jv::Arr(vec![Jv::Obj(member)]));
    h.set("posts", Jv::Arr(vec![]));
    h.set("channels", Jv::Arr(vec![Jv::Obj(channel)]));
    h.set("rooms", Jv::Arr(vec![]));
    // 4680b: the roles the template promises, built by the web (`templateCustomRoles`,
    // names in the founder's language); none when it sends none.
    h.set("customRoles", match field("customRoles") {
        Some(Jv::Arr(a)) => Jv::Arr(a),
        _ => Jv::Arr(vec![]),
    });
    if let Some(v) = field("tags") {
        h.set("tags", v);
    }
    h.set("createdAt", now.clone());
    h.set("visibility", s("private"));
    // 1258d: every new house is FSK 18; lowering goes only through the request (6.49).
    h.set("fsk", Jv::Num(18.0));
    for k in ["paidUntil", "autoRenew", "payStatus"] {
        if let Some(v) = pay.get(k) {
            h.set(k, v.clone());
        }
    }
    if let Some(v) = field("features") {
        h.set("features", v);
    }
    h.set("founderLastSeen", now);
    h.set("founderGoneAction", s(DEFAULT_FOUNDER_GONE_ACTION));
    ret(Some(Jv::Obj(h)))
}

/// `memberHasDevice(member, deviceId)`.
fn has_device(member: &Jv, device: &Jv) -> bool {
    if !pjs::truthy(Some(device)) {
        return false;
    }
    if member.get("deviceId").is_some_and(|d| d.strict_eq(device)) {
        return true;
    }
    match member.get("memberDevices").and_then(|d| d.get("devices")) {
        Some(Jv::Arr(a)) => a.iter().any(|d| d.get("deviceId").is_some_and(|x| x.strict_eq(device))),
        _ => false,
    }
}

fn close(r: &mut Run, m: &mut Members) -> R<Value> {
    let (me, space, index) = (js::arg(m, "deviceId")?.unwrap_or(Jv::Null), js::arg(m, "space")?.unwrap_or(Jv::Null), js::arg(m, "listIndex")?.unwrap_or(Jv::Null));
    let id = space.get("id").cloned().unwrap_or(Jv::Null);
    let founder_id = space.get("founderId").cloned().unwrap_or(Jv::Null);
    let members = match space.get("members") {
        Some(Jv::Arr(a)) => a.clone(),
        _ => return Err(super::type_error()),
    };
    // 3305: the founder is the person — the founder's other device closes too.
    let founder_member = members.iter().find(|x| x.get("deviceId").is_some_and(|d| d.strict_eq(&founder_id))).cloned();
    let on_founder_device = founder_id.strict_eq(&me);
    if !on_founder_device && !founder_member.as_ref().is_some_and(|f| has_device(f, &me)) {
        return ret(Some(s("not-founder")));
    }
    // 1. Sign. Without a proof nothing is deleted.
    let mut args = Jv::obj();
    args.set("spaceId", id.clone());
    args.set("allowTouch", Jv::Bool(true));
    args.set("founderId", founder_id.clone());
    if let Some(d) = founder_member.as_ref().and_then(|f| f.get("memberDevices")) {
        args.set("founderDevices", d.clone());
    }
    // The proof itself stays on the web, byte for byte as signed; the core
    // learns whether there is one.
    let Some(death) = ask(r, "createSpaceDeath", vec![Jv::Obj(args)]) else { return Ok(Value::Null) };
    if !death.as_ref().is_some_and(Jv::truthy) {
        return ret(Some(s("sign-failed")));
    }
    // 2. Into the death book; from here every bar holds.
    if ask(r, "recordSpaceDeath", vec![]).is_none() {
        return Ok(Value::Null);
    }
    // The proof must be on this device before anything goes out.
    let Some(dead) = ask(r, "isSpaceDead", vec![id.clone()]) else { return Ok(Value::Null) };
    if !matches!(dead, Some(Jv::Bool(true))) {
        return ret(Some(s("store-failed")));
    }
    // 2096: the row stays in the founder's list at its place until the close is over.
    let name = space.get("name").cloned().unwrap_or(Jv::Null);
    if ask(r, "rememberClosedSpace", vec![id.clone(), name, index]).is_none() {
        return Ok(Value::Null);
    }
    // 3. Tell everyone, with the member list from before the clearing.
    let mut b = Jv::obj();
    b.set("members", Jv::Arr(members));
    b.set("myDeviceId", me);
    if ask(r, "broadcastSpaceDeath", vec![Jv::Obj(b)]).is_none() {
        return Ok(Value::Null);
    }
    // 4. The server's teardown, held until it is confirmed (2096); the
    // directory entry is the fallback when it is not, for a public house and
    // a key that can sign (2945).
    let Some(can_sign) = ask(r, "canSign", vec![]) else { return Ok(Value::Null) };
    if ask(r, "setPurgePending", vec![id.clone()]).is_none() {
        return Ok(Value::Null);
    }
    let fallback = space.get("visibility").is_some_and(|v| v.is_str("public")) && matches!(can_sign, Some(Jv::Bool(true)));
    let mut f = Jv::obj();
    f.set("onlySpaceId", id.clone());
    f.set("interactive", Jv::Bool(true));
    if ask(r, "flushSpacePurges", vec![Jv::Obj(f), Jv::Bool(fallback)]).is_none() {
        return Ok(Value::Null);
    }
    // 1097 / 6.98: the local holdings cleared.
    if ask(r, "purgeSpaceData", vec![id]).is_none() {
        return Ok(Value::Null);
    }
    ret(Some(s("closed")))
}
