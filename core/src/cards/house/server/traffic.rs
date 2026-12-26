//! A house's own traffic (`spaces-api.ts`, `event-visibility.ts`; card 6
//! part 2d-3, 4009c): what leaves a house through `/space-sync` — the dead
//! house's bar (1097), the fan-out to the addressed member's further devices
//! (1221), the seal, the notice and report marks (2961an/ax), the soft
//! block's answer — the member's ask for the founder's state (2957cl), the
//! once-per-five-minutes ask on opening a house (3510gg), the founder's
//! reader lists of the restricted channels with their signed hash (182k,
//! 816), and the three answers to „Wer sieht den Termin?" (3399).
//!
//! The web keeps the 1:1 seal (`seal(recipient)` → the envelope or `null`:
//! the payload never enters the core), the house's identity and session token
//! (handed in as `myId` and `token`), the memory of the last open ask
//! (`last`), and the network; a fan-out post is `post(request)`, sent beside
//! the call and never waited for.

use serde_json::Value;

use super::directory::keyed;
use super::{got, ret, route, string_of, text, wire, Got, Run};
use crate::cards::house::js::{self, R};
use crate::cards::people::js::{self as pjs};
use crate::doors::keys;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use crate::transport::api::{self, Call};

pub const OPS: [&str; 6] = [
    "sendSpaceSync",
    "requestSpaceSyncFromFounder",
    "askHouseStateOnOpen",
    "publishSpaceChannelAcl",
    "eventVisibilityOf",
    "eventVisibilityFlags",
];

/// `OPEN_ASK_EVERY_MS`: at most one open ask per house in five minutes.
pub const OPEN_ASK_EVERY_MS: f64 = 5.0 * 60.0 * 1000.0;

pub fn run(r: &mut Run, op: &str, m: &mut Members) -> R<Value> {
    match op {
        "sendSpaceSync" => send(r, m),
        "requestSpaceSyncFromFounder" => {
            let (space, founder, requester) = (js::arg(m, "spaceId")?, js::arg(m, "founderId")?, js::arg(m, "requesterId")?);
            if !pjs::truthy(space.as_ref()) || !pjs::truthy(founder.as_ref()) {
                return ret(Some(Jv::Bool(false)));
            }
            let Some(dead) = r.dead(space.as_ref()) else { return Ok(Value::Null) };
            if dead {
                return ret(Some(Jv::Bool(false)));
            }
            let requester = requester.filter(Jv::truthy);
            let same = matches!((&requester, &founder), (Some(a), Some(b)) if a.strict_eq(b));
            if requester.is_none() || r.token.is_none() || same {
                return ret(Some(Jv::Bool(false)));
            }
            // Proven by the session token alone (`callerIsDevice`), no stamp, no signature.
            let call = Call::new(route("space-sync-request"), &string_of(requester.as_ref()))
                .field("founder_id", founder.as_ref().map(wire).unwrap_or(Value::Null))
                .field("requester_id", requester.as_ref().map(wire).unwrap_or(Value::Null))
                .field("space_id", space.as_ref().map(wire).unwrap_or(Value::Null));
            let Ok(req) = api::bare_request(&call, r.token.as_deref()) else { return ret(Some(Jv::Bool(false))) };
            let rp = got!(r.fetch(&req), return ret(Some(Jv::Bool(false))));
            ret(Some(Jv::Bool(rp.ok())))
        }
        "askHouseStateOnOpen" => {
            let (space, founder, now, last) = (js::arg(m, "spaceId")?, js::arg(m, "founderId")?, js::arg(m, "now")?, js::arg(m, "last")?);
            if !pjs::truthy(space.as_ref()) || !pjs::truthy(founder.as_ref()) {
                return ret(Some(Jv::Bool(false)));
            }
            // `last !== undefined && now - last < OPEN_ASK_EVERY_MS` (the web's memory holds numbers only).
            if let (Some(Jv::Num(now)), Some(Jv::Num(last))) = (&now, &last) {
                if now - last < OPEN_ASK_EVERY_MS {
                    return ret(Some(Jv::Bool(false)));
                }
            }
            ret(Some(Jv::Bool(true)))
        }
        "publishSpaceChannelAcl" => {
            let (space, founder, acls, version, key) =
                (js::arg(m, "spaceId")?, js::arg(m, "gruenderId")?, js::arg(m, "acls")?, js::arg(m, "version")?, js::arg(m, "key")?);
            // `space-channel-acl|space|founder|version|hash|timestamp`, the hash over
            // the normalized lists (`canonicalAclsHash`, the server's twin).
            let call = Call::new(route("space-channel-acl"), &string_of(founder.as_ref()))
                .field("space_id", space.as_ref().map(wire).unwrap_or(Value::Null))
                .field("gruender_id", founder.as_ref().map(wire).unwrap_or(Value::Null))
                .field("version", version.as_ref().map(wire).unwrap_or(Value::Null))
                .field("acls", acls.as_ref().map(wire).unwrap_or(Value::Null));
            let Ok(p) = api::prepare(&keyed(call, key.as_ref()), r.at as i64) else { return ret(Some(Jv::Bool(false))) };
            let canonical = p.canonical.clone().unwrap_or_default();
            let sig = match r.sign_who(&canonical, None) {
                Got::Ok(s) => s,
                Got::Wait => return Ok(Value::Null),
                Got::Threw => return ret(Some(Jv::Bool(false))),
            };
            // The token opens the server's large body limit (816).
            let req = p.finish(Some(&sig), r.token.as_deref());
            let rp = got!(r.fetch(&req), return ret(Some(Jv::Bool(false))));
            ret(Some(Jv::Bool(rp.ok())))
        }
        "eventVisibilityOf" => {
            let post = js::arg(m, "post")?;
            let get = |k: &str| post.as_ref().and_then(|p| p.get(k)).is_some_and(|v| matches!(v, Jv::Bool(true)));
            let v = if !get("public") {
                "members"
            } else if get("webPublic") {
                "web"
            } else {
                "guests"
            };
            ret(Some(js::s(v)))
        }
        "eventVisibilityFlags" => {
            let v = js::arg(m, "visibility")?;
            let is = |s: &str| v.as_ref().is_some_and(|x| x.is_str(s));
            let mut o = Jv::obj();
            o.set("public", Jv::Bool(!is("members")));
            o.set("webPublic", Jv::Bool(is("web")));
            ret(Some(Jv::Obj(o)))
        }
        _ => Err(super::super::unknown("server", op)),
    }
}

/// `opts?.<k>` truthy.
fn flag(opts: Option<&Jv>, k: &str) -> bool {
    opts.and_then(|o| o.get(k)).is_some_and(Jv::truthy)
}

/// `sendSpaceSync(target, payload, opts)`: the payload stays on the web, its
/// house (`payload.space_id`) comes in as `spaceId`.
fn send(r: &mut Run, m: &mut Members) -> R<Value> {
    let (space, target, opts, my) = (js::arg(m, "spaceId")?, js::arg(m, "targetUserId")?, js::arg(m, "opts")?, js::arg(m, "myId")?);
    let opts = opts.as_ref();
    // 1097: nothing leaves a dead house but its own death notice.
    if !flag(opts, "allowDead") {
        let Some(dead) = r.dead(space.as_ref()) else { return Ok(Value::Null) };
        if dead {
            return ret(Some(refused(None, None)));
        }
    }
    let marks = Marks { notice: flag(opts, "notice"), report: flag(opts, "report"), still: flag(opts, "still") };
    let my = my.filter(Jv::truthy);
    // 1221: the same packet to the addressed member's further devices, beside
    // the call — its answer still describes the addressed device alone.
    if let Some(me) = &my {
        if !flag(opts, "noFanout") {
            for sibling in siblings(r, space.as_ref(), target.as_ref(), me) {
                let Some(enc) = seal(r, &sibling) else { return Ok(Value::Null) };
                let Some(enc) = enc else { continue };
                let req = sync_request(r, &Jv::Str(sibling), space.as_ref(), &enc, marks);
                if r.web("post", vec![text(&req)]).is_none() {
                    return Ok(Value::Null);
                }
            }
            // Addressed to the own member id: the packet for itself is done.
            if target.as_ref().is_some_and(|t| t.strict_eq(me)) {
                return ret(Some(ok_true()));
            }
        }
    }
    let enc = match &my {
        None => None,
        Some(_) => {
            let Some(enc) = seal(r, &js::string_of(target.as_ref())) else { return Ok(Value::Null) };
            enc
        }
    };
    // No session to the target: skipped, never sent in the clear (366).
    let Some(enc) = enc else { return ret(Some(reason("no_session"))) };
    let call = sync_call(target.as_ref(), space.as_ref(), &enc, marks);
    let Ok(p) = api::prepare(&call, r.at as i64) else { return ret(Some(reason("network"))) };
    let req = p.finish(None, r.token.as_deref());
    let rp = got!(r.fetch(&req), return ret(Some(reason("network"))));
    if rp.ok() {
        return ret(Some(ok_true()));
    }
    if rp.status == 403.0 {
        if let Some(data) = rp.json() {
            if data.get("error").is_some_and(|e| e.is_str("soft_blocked")) {
                // `String(data.<k> ?? '')`.
                let field = |k: &str| match data.get(k).filter(|v| !matches!(v, Jv::Null)) {
                    None => Jv::Str(vec![]),
                    v => Jv::Str(js::string_of(v)),
                };
                let mut sb = Jv::obj();
                for k in ["scope", "scope_target", "expires_at", "reason"] {
                    sb.set(k, field(k));
                }
                return ret(Some(refused(Some(rp.status), Some(Jv::Obj(sb)))));
            }
        }
    }
    ret(Some(refused(Some(rp.status), None)))
}

/// The web's seal for one recipient: `None` = asked, `Some(None)` = no envelope.
fn seal(r: &mut Run, to: &[u16]) -> Option<Option<Value>> {
    match r.web("seal", vec![text(&String::from_utf16_lossy(to))])? {
        v @ Value::Object(_) => Some(Some(v)),
        _ => Some(None),
    }
}

/// The marks of one envelope: a notice (2961an), a report (2961ax), and
/// `still` (6575) — a repeat the server hands on without waking anyone.
#[derive(Clone, Copy)]
struct Marks {
    notice: bool,
    report: bool,
    still: bool,
}

/// `{target_user_id, space_id, enc, notice?, report?, still?: true}` to `/space-sync`.
fn sync_call(target: Option<&Jv>, space: Option<&Jv>, enc: &Value, marks: Marks) -> Call {
    let mut call = Call::new(route("space-sync"), "")
        .field("target_user_id", target.map(wire).unwrap_or(Value::Null))
        .field("space_id", space.map(wire).unwrap_or(Value::Null))
        .field("enc", enc.clone());
    if marks.notice {
        call = call.field("notice", true);
    }
    if marks.report {
        call = call.field("report", true);
    }
    if marks.still {
        call = call.field("still", true);
    }
    call
}

/// A fan-out request as `fetch` takes it (the `post` need's argument).
fn sync_request(r: &Run, target: &Jv, space: Option<&Jv>, enc: &Value, marks: Marks) -> String {
    let call = sync_call(Some(target), space, enc, marks);
    let Ok(p) = api::prepare(&call, r.at as i64) else { return String::new() };
    let req = p.finish(None, r.token.as_deref());
    let body = (!req.body.is_empty()).then(|| String::from_utf8_lossy(&req.body).into_owned());
    serde_json::json!({
        "method": req.method.as_str(),
        "path": req.path,
        "headers": req.headers.iter().map(|(k, v)| serde_json::json!([k, v])).collect::<Vec<_>>(),
        "body": body,
    })
    .to_string()
}

/// `siblingTargetsFor`: the addressed member's further devices from the
/// house store as it stands (a shelved house too), never the target or me.
fn siblings(r: &Run, space: Option<&Jv>, target: Option<&Jv>, me: &Jv) -> Vec<Vec<u16>> {
    let text = pjs::read(r.cx, &keys::AREGOLAND_SPACES).unwrap_or_else(|| "[]".into());
    let Some(Jv::Arr(houses)) = Jv::parse(&text) else { return vec![] };
    let id = |v: Option<&Jv>| v.cloned();
    let Some(house) = houses.iter().find(|h| matches!((h.get("id"), space), (Some(a), Some(b)) if a.strict_eq(b))) else { return vec![] };
    let Some(Jv::Arr(members)) = house.get("members") else { return vec![] };
    let devices = |m: &Jv| match m.get("memberDevices").and_then(|d| d.get("devices")) {
        Some(Jv::Arr(a)) => Some(a.clone()),
        _ => None,
    };
    let is_target = |v: Option<&Jv>| matches!((v, target), (Some(a), Some(b)) if a.strict_eq(b));
    let row = members
        .iter()
        .find(|m| is_target(m.get("deviceId")))
        .or_else(|| members.iter().find(|m| devices(m).is_some_and(|d| d.iter().any(|x| is_target(x.get("deviceId"))))));
    let Some(row) = row else { return vec![] };
    let mut all: Vec<Option<Jv>> = vec![id(row.get("deviceId"))];
    all.extend(devices(row).unwrap_or_default().iter().map(|d| id(d.get("deviceId"))));
    let mut seen: Vec<Vec<u16>> = vec![];
    if let Some(Jv::Str(t)) = target {
        seen.push(t.clone());
    }
    if let Jv::Str(s) = me {
        seen.push(s.clone());
    }
    let mut out = vec![];
    for v in all {
        let Some(Jv::Str(s)) = v else { continue };
        if s.is_empty() || seen.contains(&s) {
            continue;
        }
        seen.push(s.clone());
        out.push(s);
    }
    out
}

fn ok_true() -> Jv {
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(true));
    Jv::Obj(o)
}

fn reason(why: &str) -> Jv {
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(false));
    o.set("reason", Jv::Str(u16s(why)));
    Jv::Obj(o)
}

/// `{ok: false, reason: 'rejected', status?, softBlock?}`.
fn refused(status: Option<f64>, soft: Option<Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(false));
    o.set("reason", js::s("rejected"));
    if let Some(s) = status {
        o.set("status", Jv::Num(s));
    }
    if let Some(sb) = soft {
        o.set("softBlock", sb);
    }
    Jv::Obj(o)
}
