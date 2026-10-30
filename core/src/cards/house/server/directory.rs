//! The house in the search (`spaces-api.ts`): its directory entry
//! (`registerPublicSpace`, 193d/359/1140) and the heartbeat that renews it
//! every three days or at once when the listing changed (`maybeHeartbeat`,
//! 2955fb), leaving the search (`unregisterPublicSpace`), the teardown of a
//! closed house (`purgeSpaceOnServer`, 1153/2096), the search and its tags
//! (1057c, 2945ag: the server answers only a proven app session), and the
//! founder-gone choice mirrored to the server (`pushFounderGoneAction`,
//! `maybeMirrorFounderGoneAction`, 2912w).

use serde_json::Value;

use super::{got, ret, route, stored_map, string_of, text, time_of, wire, Got, Reply, Run};
use crate::cards::app::fsk::normalize_fsk_levels;
use crate::cards::house::js::{self, assign, nullish, or, R};
use crate::cards::people::js::{self as pjs};
use crate::doors::keys;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use crate::transport::api::Call;

pub const OPS: [&str; 9] = [
    "registerPublicSpace",
    "unregisterPublicSpace",
    "purgeSpaceOnServer",
    "searchPublicSpaces",
    "fetchPublicTags",
    "pushFounderGoneAction",
    "maybeMirrorFounderGoneAction",
    "heartbeatListingDigest",
    "maybeHeartbeat",
];

/// `HEARTBEAT_INTERVAL_MS`: three days.
pub const HEARTBEAT_INTERVAL_MS: f64 = 3.0 * 24.0 * 60.0 * 60.0 * 1000.0;

pub fn run(r: &mut Run, op: &str, m: &mut Members) -> R<Value> {
    let key = js::arg(m, "key")?;
    match op {
        "registerPublicSpace" => {
            let data = js::arg(m, "data")?;
            Ok(match register(r, data.as_ref(), key.as_ref())? {
                None => Value::Null,
                Some(Registered { ok, al_id, levels }) => {
                    let mut o = Jv::obj();
                    o.set("ok", Jv::Bool(ok));
                    o.set("al_id", al_id);
                    o.set("fskLevels", levels);
                    js::answer(Some(Jv::Obj(o)))
                }
            })
        }
        "unregisterPublicSpace" | "purgeSpaceOnServer" => {
            let (space, founder) = (js::arg(m, "spaceId")?, js::arg(m, "gruenderId")?);
            let purge = op == "purgeSpaceOnServer";
            let call = Call::new(route(if purge { "space-purge" } else { "delete-space" }), &string_of(founder.as_ref()))
                .path(&string_of(space.as_ref()))
                .field("gruender_id", founder.as_ref().map(wire).unwrap_or(Value::Null));
            let reply = got!(r.signed(&keyed(call, key.as_ref()), None).ok(), None);
            let out = match (purge, reply) {
                // 404: not listed (any more) — the goal holds.
                (false, Some(rp)) => Jv::Bool(rp.ok() || rp.status == 404.0),
                (false, None) => Jv::Bool(false),
                (true, Some(rp)) if rp.ok() || rp.status == 404.0 => js::s("done"),
                (true, Some(rp)) if rp.status == 403.0 => js::s("refused"),
                (true, _) => js::s("retry"),
            };
            ret(Some(out))
        }
        "searchPublicSpaces" => {
            let params = js::arg(m, "params")?;
            search(r, params.as_ref())
        }
        "fetchPublicTags" => {
            let call = Call::new(route("spaces-tags"), "");
            let list = match got!(r.with_token(&call).ok(), None) {
                Some(rp) if rp.ok() => match rp.json() {
                    // `data.tags ?? []`: `null.tags` throws, caught: [].
                    Some(Jv::Null) | None => Jv::Arr(vec![]),
                    Some(data) => or(data.get("tags"), Jv::Arr(vec![])),
                },
                _ => Jv::Arr(vec![]),
            };
            ret(Some(list))
        }
        "pushFounderGoneAction" => {
            let (space, device, action) = (js::arg(m, "spaceId")?, js::arg(m, "deviceId")?, js::arg(m, "action")?);
            match gone_action(r, space.as_ref(), device.as_ref(), action.as_ref(), key.as_ref()) {
                Got::Ok(b) => ret(Some(Jv::Bool(b))),
                _ => Ok(Value::Null),
            }
        }
        "maybeMirrorFounderGoneAction" => {
            let (space, device, action) = (js::arg(m, "spaceId")?, js::arg(m, "deviceId")?, js::arg(m, "action")?);
            let id = pjs::key_of(space.as_ref());
            let map = stored_map(r.cx, &keys::AREGOLAND_SPACE_GONE_ACTION_MIRROR);
            let was = pjs::index(Some(&map), &id)?;
            if pjs::same(was.as_ref(), action.as_ref()) {
                return ret(None);
            }
            match gone_action(r, space.as_ref(), device.as_ref(), action.as_ref(), key.as_ref()) {
                Got::Ok(true) => {}
                Got::Ok(false) => return ret(None),
                _ => return Ok(Value::Null),
            }
            // 2912w: read again — another house's entry written meanwhile stays.
            let mut fresh = stored_map(r.cx, &keys::AREGOLAND_SPACE_GONE_ACTION_MIRROR);
            assign(&mut fresh, &id, action.clone().unwrap_or(Jv::Null))?;
            if r.write {
                pjs::write(r.cx, &keys::AREGOLAND_SPACE_GONE_ACTION_MIRROR, &fresh.text());
            }
            ret(None)
        }
        "heartbeatListingDigest" => {
            let data = js::arg(m, "data")?;
            ret(Some(Jv::Str(u16s(&digest(data.as_ref())?))))
        }
        "maybeHeartbeat" => {
            let data = js::arg(m, "data")?;
            heartbeat(r, data.as_ref(), key.as_ref())
        }
        _ => Err(crate::cards::house::unknown("server", op)),
    }
}

/// The call with the caller's public key in it (`auth.publicKeyJwk`).
pub fn keyed(call: Call, key: Option<&Jv>) -> Call {
    match key {
        Some(k) if !matches!(k, Jv::Null) => call.key(wire(k)),
        _ => call,
    }
}

/// A reply, or `None` when the step threw; a step still asked stays asked.
trait OrThrew {
    fn ok(self) -> Got<Option<Reply>>;
}

impl OrThrew for Got<Reply> {
    fn ok(self) -> Got<Option<Reply>> {
        match self {
            Got::Ok(r) => Got::Ok(Some(r)),
            Got::Threw => Got::Ok(None),
            Got::Wait => Got::Wait,
        }
    }
}

pub struct Registered {
    pub ok: bool,
    pub al_id: Jv,
    pub levels: Jv,
}

fn levels_jv(v: Option<&Jv>) -> Option<Jv> {
    normalize_fsk_levels(&v.map(Jv::to_value).unwrap_or(Value::Null)).map(|l| Jv::Arr(l.into_iter().map(|x| Jv::Num(x as f64)).collect()))
}

/// `registerPublicSpace(data, auth)`; `None` while the web is asked.
pub fn register(r: &mut Run, data: Option<&Jv>, key: Option<&Jv>) -> R<Option<Registered>> {
    let failed = || Registered { ok: false, al_id: Jv::Null, levels: Jv::Null };
    let field = |k: &str| -> R<Option<Jv>> { pjs::index(data, k) };
    let space = field("space_id")?;
    // 1097: a closed house does not come back into the directory.
    match r.dead(space.as_ref()) {
        None => return Ok(None),
        Some(true) => return Ok(Some(failed())),
        Some(false) => {}
    }
    let founder = field("gruender_id")?;
    let mut call = Call::new(route("register-space"), &string_of(founder.as_ref()));
    // `{...data, signature, timestamp, gruender_public_key_jwk}`.
    for (k, v) in data.map(Jv::spread).unwrap_or_else(Jv::obj).iter() {
        call = call.field(k, wire(v));
    }
    let reply = match r.signed(&keyed(call, key), None) {
        Got::Wait => return Ok(None),
        Got::Threw => return Ok(Some(failed())),
        Got::Ok(rp) => rp,
    };
    if !reply.ok() {
        return Ok(Some(failed()));
    }
    let Some(json) = reply.json() else {
        // `res.json()` threw inside its own try: ok, nothing read.
        return Ok(Some(Registered { ok: true, al_id: Jv::Null, levels: Jv::Null }));
    };
    let get = |k: &str| json.get(k).cloned();
    let al_id = or(get("al_id").as_ref(), Jv::Null);
    let levels = levels_jv(get("fsk_levels").as_ref()).or_else(|| levels_jv(get("fsk").as_ref())).unwrap_or(Jv::Null);
    // 1099d: a forced swap of the AL-H id travels in this answer.
    if let Some(forced @ Jv::Obj(_)) = get("al_id_forced") {
        if js::text(space.as_ref()).is_some_and(|s| !s.is_empty()) {
            let name = field("name")?;
            let args = vec![js::answer(space.clone()), js::answer(name), js::answer(Some(forced)), js::answer(Some(al_id.clone()))];
            if !r.notice("alIdForced", args) {
                return Ok(None);
            }
        }
    }
    Ok(Some(Registered { ok: true, al_id, levels }))
}

fn search(r: &mut Run, params: Option<&Jv>) -> R<Value> {
    let p = |k: &str| js::opt(params, k);
    let mut call = Call::new(route("spaces-search"), "");
    for (name, k) in [("sprache", "sprache"), ("sort", "sort"), ("tag", "tag"), ("q", "q")] {
        let v = p(k);
        if pjs::truthy(v.as_ref()) {
            call = call.query(name, &string_of(v.as_ref()));
        }
    }
    if let Some(max) = p("maxFsk") {
        call = call.query("max_fsk", &string_of(Some(&max)));
    }
    let spaces = match got!(r.with_token(&call).ok(), None) {
        Some(rp) if rp.ok() => match rp.json() {
            Some(Jv::Null) | None => None,
            Some(data) => Some(or(data.get("spaces"), Jv::Arr(vec![]))),
        },
        _ => None,
    };
    let Some(spaces) = spaces else { return ret(Some(Jv::Arr(vec![]))) };
    // 571: hit count and whether a filter was on — never the search words.
    let count = string_of(pjs::index(Some(&spaces), "length")?.as_ref());
    let filter = if pjs::truthy(p("q").as_ref()) { "text" } else if pjs::truthy(p("tag").as_ref()) { "tag" } else { "none" };
    let line = format!("results={count} filter={filter}");
    let args = vec![text("discover"), text("public house search"), text(&line)];
    if !r.notice("diag", args) {
        return Ok(Value::Null);
    }
    ret(Some(spaces))
}

/// `pushFounderGoneAction`: `true` when the server took it or does not know
/// the house (404: nothing to decide there).
fn gone_action(r: &mut Run, space: Option<&Jv>, device: Option<&Jv>, action: Option<&Jv>, key: Option<&Jv>) -> Got<bool> {
    let call = Call::new(route("space-founder-gone-action"), &string_of(device))
        .path(&string_of(space))
        .field("device_id", device.map(wire).unwrap_or(Value::Null))
        .field("action", action.map(wire).unwrap_or(Value::Null));
    match r.signed(&keyed(call, key), None) {
        Got::Wait => Got::Wait,
        Got::Threw => Got::Ok(false),
        Got::Ok(rp) => Got::Ok(rp.ok() || rp.status == 404.0),
    }
}

/// `heartbeatListingDigest(data)` (2955fb): a short, stable digest of the
/// listed fields — djb2 with xor over the UTF-16 units of their JSON.
pub fn digest(data: Option<&Jv>) -> R<String> {
    let f = |k: &str| pjs::index(data, k);
    let tags = f("tags")?.ok_or_else(pjs::type_err)?;
    let mut sorted = js::iterate(&tags)?;
    // `[...tags].sort()`: by `String(x)`, unit by unit, stable.
    sorted.sort_by(|a, b| js::string_of(Some(a)).cmp(&js::string_of(Some(b))));
    let join = f("join_identity")?;
    let list = Jv::Arr(vec![
        f("name")?.unwrap_or(Jv::Null),
        f("beschreibung")?.unwrap_or(Jv::Null),
        f("sprache")?.unwrap_or(Jv::Null),
        Jv::Arr(sorted),
        f("fsk")?.unwrap_or(Jv::Null),
        if nullish(join.as_ref()) { js::s("") } else { join.unwrap() },
    ]);
    let text: Vec<u16> = list.text().encode_utf16().collect();
    let mut h: u32 = 5381;
    for &c in &text {
        h = h.wrapping_mul(33) ^ c as u32;
    }
    Ok(format!("{}:{}", radix36(h as u64), radix36(text.len() as u64)))
}

fn radix36(mut n: u64) -> String {
    const D: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut out = vec![];
    loop {
        out.push(D[(n % 36) as usize]);
        n /= 36;
        if n == 0 {
            break;
        }
    }
    out.reverse();
    String::from_utf8(out).expect("ascii")
}

/// `maybeHeartbeat(data, auth)`: the directory entry renewed when due.
fn heartbeat(r: &mut Run, data: Option<&Jv>, key: Option<&Jv>) -> R<Value> {
    let none = || {
        let mut o = Jv::obj();
        o.set("alId", Jv::Null);
        o.set("fskLevels", Jv::Null);
        Jv::Obj(o)
    };
    let id = pjs::key_of(pjs::index(data, "space_id")?.as_ref());
    let map = stored_map(r.cx, &keys::AREGOLAND_SPACE_HEARTBEATS);
    let last = pjs::index(Some(&map), &id)?;
    let sum = digest(data)?;
    let listing = stored_map(r.cx, &keys::AREGOLAND_SPACE_HEARTBEAT_LISTING);
    let unchanged = pjs::index(Some(&listing), &id)?.is_some_and(|d| d.is_str(&sum));
    if unchanged && pjs::truthy(last.as_ref()) {
        let then = time_of(r.ask, last.as_ref());
        if r.ask.needs() {
            return Ok(Value::Null);
        }
        if then.is_some_and(|t| r.now() - t < HEARTBEAT_INTERVAL_MS) {
            return ret(Some(none()));
        }
    }
    let Some(reg) = register(r, data, key)? else { return Ok(Value::Null) };
    if !reg.ok {
        return ret(Some(none()));
    }
    // 2912w: read again after the call — parallel houses keep their entries.
    let mut fresh = stored_map(r.cx, &keys::AREGOLAND_SPACE_HEARTBEATS);
    assign(&mut fresh, &id, js::s(&crate::transport::sync::json::iso(r.now() as i64)))?;
    let mut digests = stored_map(r.cx, &keys::AREGOLAND_SPACE_HEARTBEAT_LISTING);
    assign(&mut digests, &id, js::s(&sum))?;
    if r.write {
        pjs::write(r.cx, &keys::AREGOLAND_SPACE_HEARTBEATS, &fresh.text());
        pjs::write(r.cx, &keys::AREGOLAND_SPACE_HEARTBEAT_LISTING, &digests.text());
    }
    let mut o = Jv::obj();
    o.set("alId", reg.al_id);
    o.set("fskLevels", reg.levels);
    ret(Some(Jv::Obj(o)))
}
