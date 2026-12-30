//! What a contact's Nest carries for its owner, and what this device hands
//! its own Nest to carry (4459e; card 10, „the Nest sends for its owner",
//! 4220ch/4332d/4353f/4354f/4895/4896), moved into the core from
//! `nest-carry-receive.ts` and `nest-carry-send.ts`.
//!
//! The receiving side, step by step as the web runs it:
//!
//! * `frame` — a `nest_carry` frame's shape: version 1, an id
//!   (`[A-Za-z0-9_-]{8,80}`), the author and its carrier (`[A-Za-z0-9-]{8,80}`),
//!   the carrier is the Nest whose line brought it (when one did), a sealed
//!   text of at most `NEST_MAIL_MAX_SEALED_CHARS`, a P-256 key;
//! * `opened` — what the seal held: the packet text, a signature, and this
//!   device as its recipient;
//! * `route` — the packet's way: a house leave (no body), a house file copy
//!   (with a body; not for a further identity), a body packet (exactly with
//!   a body), else the mail sink; through a door only the house copy of a
//!   door's author;
//! * `copyForm` / `bodyForm` — the signed form against the body that came
//!   (its size and hash);
//! * `doorFrame` / `doorOpened` — a knock's door (4896): its shape, and what
//!   its seal names (this device, exactly the knocking Nest and its key, a
//!   line key of 43 characters, a house);
//! * the signed strings of a carry, its receipt and a door (`carrySigned`,
//!   `ackSigned`, `doorSigned`), the device ids in them bare upper-case hex.
//!
//! The sending side: whether a packet is carried at all (`carryMay`: an
//! identity that signs without a touch, a target that is not me, a line of
//! my own identity, my Nest's card, the target's key), whether the target's
//! Nest gets its own seal (`nestSealFor`), the packet's id (`carryId`:
//! base64url of SHA-256 of `<room>|<inner>`, 32 characters — the same as the
//! direct hand-over's), the inline cap (`carryFits`, 256 Ki characters for
//! all seals together) and the order's carry as it travels (`carryForm`),
//! and when a door can be built (`doorMay`).
//!
//! What stays on the web: WebCrypto (the seal to a device key, the ECDSA
//! signature and its check, a key's fingerprint), the opening key, the
//! receipt's sending, the sinks and the house modules that file a packet.

use base64::Engine;
use serde_json::Value;

use super::Obj;
use crate::crypto;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::CoreError;

/// The largest sealed packet an order carries inline (base64 characters,
/// every seal together).
pub const CARRY_INLINE_MAX_CHARS: f64 = 256.0 * 1024.0;

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn arg(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud nestCarry: `{k}` is no JSON"))),
    }
}

fn get<'a>(v: Option<&'a Jv>, k: &str) -> Option<&'a Jv> {
    match v {
        Some(Jv::Obj(o)) => o.get(k),
        _ => None,
    }
}

fn text<'a>(v: Option<&'a Jv>) -> Option<String> {
    match v {
        Some(Jv::Str(s)) => Some(lossy(s)),
        _ => None,
    }
}

fn units(v: Option<&Jv>) -> Option<usize> {
    match v {
        Some(Jv::Str(s)) => Some(s.len()),
        _ => None,
    }
}

/// A device id as signed strings carry it: without `AC-`, without hyphens,
/// upper case.
pub fn id_hex(id: &str) -> String {
    // 5285av: `get`, not a byte slice — an id with a multi-byte letter in
    // front would panic and leave the core borrowed.
    let s = match id.get(..3) {
        Some(p) if p.eq_ignore_ascii_case("AC-") => &id[3..],
        _ => id,
    };
    s.replace('-', "").to_uppercase()
}

/// `sameDeviceId(a, b)`: both given and the same bare hex.
pub fn same_device(a: Option<&str>, b: Option<&str>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) if !a.is_empty() && !b.is_empty() => id_hex(a) == id_hex(b),
        _ => false,
    }
}

fn re_ok(s: &str, extra: &[char], min: usize, max: usize) -> bool {
    let n = s.chars().count();
    (min..=max).contains(&n) && s.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(&c))
}

/// `ID_RE = /^[A-Za-z0-9_-]{8,80}$/`.
fn id_ok(v: Option<&Jv>) -> bool {
    text(v).is_some_and(|s| re_ok(&s, &['_', '-'], 8, 80))
}

/// `DEVICE_RE = /^[A-Za-z0-9-]{8,80}$/`.
pub(super) fn device_ok(v: Option<&Jv>) -> bool {
    text(v).is_some_and(|s| re_ok(&s, &['-'], 8, 80))
}

/// A check's „no" (its „yes" is `true`), and a way's name, as plain values.
fn refused() -> Value {
    Value::String("refused".into())
}

fn answer(v: Jv) -> Value {
    Value::String(v.text())
}

/// `frame`: the shape of one `nest_carry` frame (`sealedMax` = the web's
/// `NEST_MAIL_MAX_SEALED_CHARS`). `{ok:true}` or `"refused"`.
fn frame(msg: Option<&Jv>, via: Option<&Jv>, sealed_max: f64) -> Value {
    let ok = (|| {
        if !matches!(get(msg, "type"), Some(Jv::Str(s)) if lossy(s) == "nest_carry") || !matches!(get(msg, "v"), Some(Jv::Num(n)) if *n == 1.0) {
            return false;
        }
        if !id_ok(get(msg, "id")) || !device_ok(get(msg, "from")) || !device_ok(get(msg, "carrier")) {
            return false;
        }
        if let Some(via) = via {
            if !same_device(text(Some(via)).as_deref(), text(get(msg, "carrier")).as_deref()) {
                return false;
            }
        }
        match units(get(msg, "sealed")) {
            Some(n) if n > 0 && (n as f64) <= sealed_max => {}
            _ => return false,
        }
        let jwk = get(msg, "jwk");
        text(get(jwk, "kty")).as_deref() == Some("EC") && text(get(jwk, "crv")).as_deref() == Some("P-256") && text(get(jwk, "x")).is_some() && text(get(jwk, "y")).is_some()
    })();
    if ok { Value::Bool(true) } else { refused() }
}

/// `opened`: the seal's content names a packet text, a signature and this
/// device (`me`).
fn opened(o: Option<&Jv>, me: &str) -> Value {
    let ok = text(get(o, "inner")).is_some() && text(get(o, "sig")).is_some() && same_device(text(get(o, "to")).as_deref(), Some(me));
    if ok { Value::Bool(true) } else { refused() }
}

/// `route`: which way a checked packet goes (`leave`, `copy`, `body`, `mail`)
/// or `refused`. `door` = the authors a door allows (absent: no door).
fn route(packet: Option<&Jv>, from: &str, further: bool, has_body: bool, door: Option<&Jv>) -> Value {
    const LEAVE: &str = "space_leave";
    const COPY: &str = "space_file_copy";
    const BODY: &str = "nest:body";
    let (Some(tag), Some(_)) = (text(get(packet, "tag")), text(get(packet, "payload"))) else { return refused() };
    if let Some(door) = door {
        let author = matches!(door, Jv::Arr(a) if a.iter().any(|x| same_device(text(Some(x)).as_deref(), Some(from))));
        if tag != COPY || !author {
            return refused();
        }
    }
    let way = if tag == LEAVE {
        if has_body { return refused() }
        "leave"
    } else if further {
        return refused();
    } else if tag == COPY {
        if !has_body { return refused() }
        "copy"
    } else if tag == BODY || has_body {
        if tag != BODY || !has_body { return refused() }
        "body"
    } else {
        "mail"
    };
    Value::String(way.into())
}

/// The body's size and hash as the signed form names them, against the
/// body that came.
fn body_matches(form: Option<&Jv>, size: Option<&Jv>, sha: Option<&Jv>) -> bool {
    let b = get(form, "body");
    let same = |a: Option<&Jv>, b: Option<&Jv>| match (a, b) {
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    };
    same(get(b, "size"), size) && same(get(b, "sha"), sha)
}

fn present(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

/// `doorFrame`: a door's shape before its seal is opened, and not mine.
fn door_frame(d: Option<&Jv>, me: &str) -> Value {
    let ok = device_ok(get(d, "from"))
        && matches!(units(get(d, "sealed")), Some(n) if n > 0 && n <= 16 * 1024)
        && text(get(get(d, "jwk"), "x")).is_some()
        && text(get(get(d, "jwk"), "y")).is_some()
        && !same_device(text(get(d, "from")).as_deref(), Some(me));
    if ok { Value::Bool(true) } else { refused() }
}

/// `doorOpened`: the door's seal names this device, exactly the knocking
/// Nest and its key, a line key of 43 base64url characters and a house.
fn door_opened(f: Option<&Jv>, knock: Option<&Jv>, me: &str) -> Value {
    let s = |k: &str| text(get(f, k));
    let ok = (|| {
        let (Some(nest), Some(x), Some(y), Some(line), Some(space), Some(to), Some(_), Some(_)) = (s("nest"), s("x"), s("y"), s("line"), s("space"), s("to"), s("at"), s("sig")) else { return false };
        if !re_ok(&line, &['_', '-'], 43, 43) || space.is_empty() {
            return false;
        }
        same_device(Some(&to), Some(me))
            && same_device(Some(&nest), text(get(knock, "from")).as_deref())
            && Some(&x) == text(get(get(knock, "jwk"), "x")).as_ref()
            && Some(&y) == text(get(get(knock, "jwk"), "y")).as_ref()
    })();
    if ok { Value::Bool(true) } else { refused() }
}

/// `carryId(roomId, inner)`: base64url of SHA-256 of `<room>|<inner>`, the
/// first 32 characters.
pub(super) fn carry_id(room: &str, inner: &str) -> String {
    let digest = crypto::sha256(&[format!("{room}|{inner}").as_bytes()]);
    let s = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(digest);
    s[..32].to_string()
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let s = |m: &mut Obj, k: &str| -> Result<String, CoreError> { m.string(k).map_err(bad) };
    Ok(match q {
        "carrySigned" => {
            let (to, from, id, sha) = (s(m, "to")?, s(m, "from")?, s(m, "id")?, s(m, "sha")?);
            Value::String(format!("aregoland/nest-carry/v1|{}|{}|{id}|{sha}", id_hex(&to), id_hex(&from)))
        }
        "ackSigned" => {
            let (id, from, to, at) = (s(m, "id")?, s(m, "from")?, s(m, "to")?, s(m, "at")?);
            Value::String(format!("aregoland/nest-carry-ack/v1|{id}|{}|{}|{at}", id_hex(&from), id_hex(&to)))
        }
        "doorSigned" => {
            let d = arg(m, "door")?;
            let f = |k: &str| text(get(d.as_ref(), k)).unwrap_or_default();
            Value::String(format!(
                "aregoland/nest-door/v1|{}|{}|{}|{}|{}|{}|{}|{}",
                id_hex(&f("to")), id_hex(&f("from")), id_hex(&f("nest")), f("x"), f("y"), f("line"), f("space"), f("at")
            ))
        }
        "sameDevice" => {
            let (a, b) = (arg(m, "a")?, arg(m, "b")?);
            Value::Bool(same_device(text(a.as_ref()).as_deref(), text(b.as_ref()).as_deref()))
        }
        "frame" => {
            let (msg, via) = (arg(m, "msg")?, arg(m, "viaNest")?);
            let max = match m.value("sealedMax") {
                Some(Jv::Num(n)) => n,
                _ => return Err(bad("cloud nestCarry: `sealedMax` is no number".into())),
            };
            frame(msg.as_ref(), via.as_ref(), max)
        }
        "opened" => {
            let o = arg(m, "opened")?;
            opened(o.as_ref(), &s(m, "me")?)
        }
        "route" => {
            let (packet, door) = (arg(m, "packet")?, arg(m, "door")?);
            let from = s(m, "from")?;
            let further = matches!(m.value("further"), Some(Jv::Bool(true)));
            let has_body = matches!(m.value("hasBody"), Some(Jv::Bool(true)));
            route(packet.as_ref(), &from, further, has_body, door.as_ref())
        }
        "copyForm" => {
            let (form, size, sha) = (arg(m, "form")?, arg(m, "size")?, arg(m, "sha")?);
            let ok = present(get(form.as_ref(), "offer")) && body_matches(form.as_ref(), size.as_ref(), sha.as_ref()) && get(form.as_ref(), "rest").is_some();
            Value::Bool(ok)
        }
        "bodyForm" => {
            let (form, size, sha) = (arg(m, "form")?, arg(m, "size")?, arg(m, "sha")?);
            let ok = present(get(form.as_ref(), "first")) && present(get(form.as_ref(), "chunks")) && body_matches(form.as_ref(), size.as_ref(), sha.as_ref());
            Value::Bool(ok)
        }
        "doorFrame" => {
            let d = arg(m, "door")?;
            door_frame(d.as_ref(), &s(m, "me")?)
        }
        "doorOpened" => {
            let (f, knock) = (arg(m, "opened")?, arg(m, "knock")?);
            door_opened(f.as_ref(), knock.as_ref(), &s(m, "me")?)
        }
        "carryMay" => {
            // `buildCarry`'s reasons not to carry, in its order.
            let me = arg(m, "me")?;
            let target = arg(m, "target")?;
            let room = s(m, "roomId")?;
            let flag = |m: &mut Obj, k: &str| matches!(m.value(k), Some(Jv::Bool(true)));
            let (touch, card, key) = (flag(m, "touch"), flag(m, "nestCard"), flag(m, "targetKey"));
            let me = text(me.as_ref());
            let target = text(target.as_ref());
            let ok = match (&me, &target) {
                (Some(me), Some(t)) if !touch && !me.is_empty() && !t.is_empty() && !same_device(Some(t), Some(me)) => {
                    room.split(':').any(|p| p == me) && card && key
                }
                _ => false,
            };
            Value::Bool(ok)
        }
        "nestSealFor" => {
            let (nest, me) = (arg(m, "targetNest")?, s(m, "me")?);
            Value::Bool(present(nest.as_ref()) && !same_device(text(get(nest.as_ref(), "nestId")).as_deref(), Some(&me)))
        }
        "carryId" => Value::String(carry_id(&s(m, "roomId")?, &s(m, "inner")?)),
        "carryFits" => {
            let n = |m: &mut Obj, k: &str| match m.value(k) {
                Some(Jv::Num(x)) => x,
                _ => 0.0,
            };
            let total = n(m, "sealed") + n(m, "nest") + n(m, "door");
            Value::Bool(total <= CARRY_INLINE_MAX_CHARS)
        }
        "carryForm" => {
            // The order's `carry` as it travels: the nest seal's contact-line key
            // and the door only with a body.
            let c = arg(m, "carry")?;
            let c = c.as_ref();
            let body = get(c, "body").filter(|b| b.truthy()).cloned();
            let mut o = Jv::obj();
            o.set("v", Jv::Num(1.0));
            for k in ["id", "from"] {
                o.set(k, get(c, k).cloned().unwrap_or(Jv::Null));
            }
            let jwk = get(c, "jwk");
            let mut j = Jv::obj();
            j.set("kty", get(jwk, "kty").filter(|v| !matches!(v, Jv::Null)).cloned().unwrap_or(Jv::s("EC")));
            j.set("crv", get(jwk, "crv").filter(|v| !matches!(v, Jv::Null)).cloned().unwrap_or(Jv::s("P-256")));
            j.set("x", get(jwk, "x").cloned().unwrap_or(Jv::Null));
            j.set("y", get(jwk, "y").cloned().unwrap_or(Jv::Null));
            o.set("jwk", Jv::Obj(j));
            o.set("sealed", get(c, "sealed").cloned().unwrap_or(Jv::Null));
            if let Some(nest) = get(c, "nest").filter(|n| n.truthy()) {
                let mut n = Jv::obj();
                n.set("id", get(Some(nest), "id").cloned().unwrap_or(Jv::Null));
                n.set("sealed", get(Some(nest), "sealed").cloned().unwrap_or(Jv::Null));
                // 5975 C4: the packet's hash — my Nest asks the target's Nest with it
                // what became of a held mail (`nest_mail_ask`).
                if let Some(Jv::Str(p)) = get(Some(nest), "proof") {
                    let p = lossy(p);
                    if p.len() == 64 && p.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
                        n.set("proof", Jv::s(&p));
                    }
                }
                // 7218: takes the mail back from the target's Nest when I delete the message.
                if let Some(Jv::Str(w)) = get(Some(nest), "withdraw") {
                    n.set("withdraw", Jv::s(&lossy(w)));
                }
                if body.is_some() {
                    if let Some(line) = get(Some(nest), "line").filter(|l| l.truthy()) {
                        n.set("line", line.clone());
                    }
                }
                o.set("nest", Jv::Obj(n));
            }
            if let Some(b) = &body {
                o.set("body", b.clone());
                if let Some(door) = get(c, "door").filter(|d| d.truthy()) {
                    o.set("door", door.clone());
                }
            }
            answer(Jv::Obj(o))
        }
        "doorMay" => {
            // `buildNestDoor`'s reasons not to build one.
            let card = arg(m, "card")?;
            let card = card.as_ref();
            let me = arg(m, "me")?;
            let touch = matches!(m.value("touch"), Some(Jv::Bool(true)));
            let space = arg(m, "space")?;
            let ok = present(me.as_ref())
                && !touch
                && present(get(card, "nestId"))
                && present(get(get(card, "jwk"), "x"))
                && present(get(get(card, "jwk"), "y"))
                && present(get(get(card, "line"), "key"))
                && present(space.as_ref());
            Value::Bool(ok)
        }
        "inlineMax" => answer(Jv::Num(CARRY_INLINE_MAX_CHARS)),
        other => return Err(bad(format!("cloud nestCarry: unknown question `{other}`"))),
    })
}
