//! A house's version order (4929b), moved into the core from
//! `src/app/lib/gossip.ts`:
//!
//! * **the conflict rule** (`resolve`): the higher version wins; at the same
//!   version the higher role (founder 4 > admin 3 > member and custom roles 2
//!   > guest 1); at the same role the later change time;
//! * **an incoming meta** (`sanitize`): only an object whose `version` is a
//!   non-negative safe integer is a meta; its texts are cut (by, 200 units;
//!   role, 100; at, 40) and missing ones filled (`""`, `"member"`, `""`);
//! * **what an accepted sync stores** (`bounded`): the counter moves at most
//!   by the sender's jump (64 for founder, admin and own devices, 1 for any
//!   other member) and never backwards; by and role are the authenticated
//!   sender's (no role: `"guest"`); the change time is capped at now;
//! * **the store of versions** (`versionGet`/`versionIncrement`/`versionSet`/
//!   `versionAccept`) under `aregoland_space_versions`: one JSON object of
//!   house id → meta; read through the shelf door; an entry whose version is
//!   not a safe integer in 0..=1,000,000 is dropped on every read (and the
//!   repaired object written back), so a poisoned counter cannot keep every
//!   honest sync "stale" for good.
//!
//! Every meta crosses the border as its `JSON.stringify` text and is held as
//! a JavaScript value ([`Jv`]): a text cut by `slice` may end in half a
//! surrogate pair, which serde's strings cannot carry, and the store keeps the
//! members in JavaScript's order. The comparisons are JavaScript's (`<` on
//! texts by UTF-16 units, on anything else by number), so a stored entry of
//! another shape answers as it did on the web.
//!
//! What stays on the web: the thin adapter in `gossip.ts` (it parses the
//! answers).

use serde_json::{json, Value};

use crate::doors::keys::AREGOLAND_SPACE_VERSIONS;
use crate::js::{js_num, JsObject};
use crate::jsv::jv::{lossy, u16s, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// Largest counter step a founder/admin/own-device sync may store at once.
pub const MAX_PRIVILEGED_VERSION_JUMP: f64 = 64.0;
/// Largest counter step any other member's sync may store at once.
pub const MAX_MEMBER_VERSION_JUMP: f64 = 1.0;
/// A counter no honest house reaches (2945, 2943c).
pub const MAX_PLAUSIBLE_STORED_VERSION: f64 = 1_000_000.0;
/// The rank of a role that is not listed (custom roles) — the same as `member`.
pub const DEFAULT_ROLE_PRIORITY: f64 = 2.0;
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

/// The members of `Object.prototype`: `obj[name]` finds them on an object
/// literal that has no own member of that name.
const PROTO_NAMES: &[&str] = &[
    "constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__",
    "__lookupSetter__", "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString",
];

pub(crate) fn bad(why: String) -> CoreError {
    CoreError::Format(format!("gossip: {why}"))
}

// ── JavaScript's operators on a value (None = undefined) ────────────────────

/// `ToPrimitive(v)` with the number hint: an array joins, an object is
/// `"[object Object]"`, a primitive stays.
fn prim(v: Option<&Jv>) -> Option<Jv> {
    match v {
        Some(Jv::Arr(_)) | Some(Jv::Obj(_)) => Some(Jv::Str(to_str(v))),
        other => other.cloned(),
    }
}

/// `String(v)`.
pub fn to_str(v: Option<&Jv>) -> Vec<u16> {
    match v {
        None => u16s("undefined"),
        Some(Jv::Null) => u16s("null"),
        Some(Jv::Bool(b)) => u16s(if *b { "true" } else { "false" }),
        Some(Jv::Num(n)) => u16s(&js_num(*n)),
        Some(Jv::Str(s)) => s.clone(),
        Some(Jv::Arr(a)) => {
            let mut out = Vec::new();
            for (i, e) in a.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                if !matches!(e, Jv::Null) {
                    out.extend(to_str(Some(e)));
                }
            }
            out
        }
        Some(Jv::Obj(_)) => u16s("[object Object]"),
    }
}

/// `Number(v)`.
pub fn to_num(v: Option<&Jv>) -> f64 {
    match prim(v) {
        None => f64::NAN,
        Some(Jv::Null) => 0.0,
        Some(Jv::Bool(b)) => if b { 1.0 } else { 0.0 },
        Some(Jv::Num(n)) => n,
        Some(Jv::Str(s)) => crate::js::js_number(&Value::String(lossy(&s))),
        Some(_) => unreachable!("prim leaves no object"),
    }
}

/// `a < b`: `None` where JavaScript's answer is `undefined` (a NaN).
pub(crate) fn less(a: Option<&Jv>, b: Option<&Jv>) -> Option<bool> {
    let (pa, pb) = (prim(a), prim(b));
    if let (Some(Jv::Str(x)), Some(Jv::Str(y))) = (&pa, &pb) {
        return Some(x < y);
    }
    let (x, y) = (to_num(pa.as_ref()), to_num(pb.as_ref()));
    if x.is_nan() || y.is_nan() { None } else { Some(x < y) }
}

pub(crate) fn gt(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    less(b, a) == Some(true)
}

fn le(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    less(b, a) == Some(false)
}

/// `a + b` where `b` is a number.
pub(crate) fn plus(a: Option<&Jv>, b: f64) -> Jv {
    match prim(a) {
        Some(Jv::Str(mut s)) => {
            s.extend(u16s(&js_num(b)));
            Jv::Str(s)
        }
        p => Jv::Num(to_num(p.as_ref()) + b),
    }
}

fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == b {
        if a.is_sign_negative() { a } else { b }
    } else {
        a.min(b)
    }
}

fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == b {
        if a.is_sign_positive() { a } else { b }
    } else {
        a.max(b)
    }
}

fn is_safe_int(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) if n.is_finite() && n.fract() == 0.0 && n.abs() <= MAX_SAFE => Some(*n),
        _ => None,
    }
}

fn slice(s: &[u16], n: usize) -> Jv {
    Jv::Str(s[..s.len().min(n)].to_vec())
}

// ── The rules ───────────────────────────────────────────────────────────────

/// `ROLE_PRIORITY[role] ?? DEFAULT_ROLE_PRIORITY` — a name of
/// `Object.prototype` finds a function there, which compares as NaN.
pub fn role_priority(role: Option<&Jv>) -> f64 {
    let key = lossy(&to_str(role));
    match key.as_str() {
        "founder" => 4.0,
        "admin" => 3.0,
        "member" => 2.0,
        "guest" => 1.0,
        k if PROTO_NAMES.contains(&k) => f64::NAN,
        _ => DEFAULT_ROLE_PRIORITY,
    }
}

/// `resolveConflict(local, incoming)`: `true` = accept.
pub fn accept(local: &Jv, incoming: &Jv) -> bool {
    let (lv, iv) = (local.get("version"), incoming.get("version"));
    if gt(iv, lv) {
        return true;
    }
    if less(iv, lv) == Some(true) {
        return false;
    }
    let lp = role_priority(local.get("lastChangedRole"));
    let ip = role_priority(incoming.get("lastChangedRole"));
    if ip > lp {
        return true;
    }
    if ip < lp {
        return false;
    }
    gt(incoming.get("lastChangedAt"), local.get("lastChangedAt"))
}

/// `sanitizeIncomingVersionMeta(raw)`: `None` = malformed.
pub fn sanitize(raw: Option<&Jv>) -> Option<Jv> {
    let o = match raw {
        Some(v) if v.truthy() && matches!(v, Jv::Arr(_) | Jv::Obj(_)) => v,
        _ => return None,
    };
    let version = is_safe_int(o.get("version")).filter(|v| *v >= 0.0)?;
    let text = |k: &str, n: usize, or: &str| match o.get(k) {
        Some(Jv::Str(s)) => slice(s, n),
        _ => Jv::s(or),
    };
    let mut m = JsObject::new();
    m.set("version", Jv::Num(version));
    m.set("lastChangedBy", text("lastChangedBy", 200, ""));
    m.set("lastChangedRole", text("lastChangedRole", 100, "member"));
    m.set("lastChangedAt", text("lastChangedAt", 40, ""));
    Some(Jv::Obj(m))
}

/// `new Date(ms).toISOString()`; `None` where JavaScript throws (RangeError).
pub fn iso_of(ms: f64) -> Option<String> {
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return None;
    }
    let t = ms.trunc() as i64;
    let year_ok = (-62_167_219_200_000..253_402_300_800_000).contains(&t);
    if year_ok {
        return Some(crate::js::iso(t));
    }
    // Outside 0000–9999: the six-digit year with its sign.
    let (y, rest) = civil(t.div_euclid(86_400_000));
    let ms_of_day = t.rem_euclid(86_400_000);
    let sign = if y < 0 { '-' } else { '+' };
    Some(format!(
        "{sign}{:06}-{rest}T{:02}:{:02}:{:02}.{:03}Z",
        y.abs(),
        ms_of_day / 3_600_000,
        ms_of_day / 60_000 % 60,
        ms_of_day / 1000 % 60,
        ms_of_day % 1000
    ))
}

/// The proleptic Gregorian year and `MM-DD` of a day number (days since 1970).
fn civil(days: i64) -> (i64, String) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, format!("{m:02}-{d:02}"))
}

fn range_error() -> CoreError {
    CoreError::Format("RangeError: Invalid time value".into())
}

/// `boundedVersionMeta(local, incoming, sender, now)`.
pub fn bounded(local: &Jv, incoming: &Jv, sender: &Jv, now: f64) -> Result<Jv, CoreError> {
    let jump = if sender.get("privileged").is_some_and(Jv::truthy) { MAX_PRIVILEGED_VERSION_JUMP } else { MAX_MEMBER_VERSION_JUMP };
    let lv = local.get("version");
    let top = plus(lv, jump);
    let version = js_max(to_num(lv), js_min(to_num(incoming.get("version")), to_num(Some(&top))));
    let now_iso = Jv::s(&iso_of(now).ok_or_else(range_error)?);
    let at_in = incoming.get("lastChangedAt");
    let at = if at_in.is_some_and(Jv::truthy) && le(at_in, Some(&now_iso)) { at_in.cloned().expect("truthy") } else { now_iso };
    let mut m = JsObject::new();
    m.set("version", Jv::Num(version));
    if let Some(by) = sender.get("deviceId") {
        m.set("lastChangedBy", by.clone());
    }
    m.set("lastChangedRole", match sender.get("role") {
        Some(r) if r.truthy() => r.clone(),
        _ => Jv::s("guest"),
    });
    m.set("lastChangedAt", at);
    Ok(Jv::Obj(m))
}

// ── The store ───────────────────────────────────────────────────────────────

fn default_meta() -> Jv {
    let mut m = JsObject::new();
    m.set("version", Jv::Num(0.0));
    m.set("lastChangedBy", Jv::s(""));
    m.set("lastChangedRole", Jv::s("member"));
    m.set("lastChangedAt", Jv::s(""));
    Jv::Obj(m)
}

fn plausible(meta: &Jv) -> bool {
    is_safe_int(meta.get("version")).is_some_and(|v| (0.0..=MAX_PLAUSIBLE_STORED_VERSION).contains(&v))
}

fn save(cx: &Context, all: &JsObject<Jv>) {
    let _ = cx.store.put(&AREGOLAND_SPACE_VERSIONS, Jv::Obj(all.clone()).text().as_bytes());
}

/// `loadVersions()`: the stored object, its implausible entries dropped (and
/// the repaired object written back); anything else is `{}`.
fn load(cx: &Context) -> JsObject<Jv> {
    let text = cx.store.get(&AREGOLAND_SPACE_VERSIONS).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned());
    let mut all = match Jv::parse(text.as_deref().unwrap_or("{}")) {
        Some(Jv::Obj(o)) => o,
        _ => return JsObject::new(),
    };
    let broken: Vec<String> = all.iter().filter(|(_, m)| !plausible(m)).map(|(k, _)| k.to_string()).collect();
    for k in &broken {
        all.remove(k);
    }
    if !broken.is_empty() {
        save(cx, &all);
    }
    all
}

/// What `all[id]` finds.
enum Found {
    /// An own member — or the default meta when there is none (`?? default`).
    Meta(Jv),
    /// A function of `Object.prototype` (`constructor`, `toString`, …): it
    /// has none of the meta's members; `JSON.stringify` writes nothing for it.
    Function,
}

impl Found {
    /// The value as the rules read it: a function has no members.
    fn meta(self) -> Jv {
        match self {
            Found::Meta(m) => m,
            Found::Function => Jv::Obj(JsObject::new()),
        }
    }
}

/// `all[id] ?? default`: an own member, else what `Object.prototype` holds
/// under that name (`__proto__`: the prototype itself, an object without own
/// members), else the default.
fn current(all: &JsObject<Jv>, id: &str) -> Found {
    match all.get(id) {
        Some(Jv::Null) => Found::Meta(default_meta()),
        Some(v) => Found::Meta(v.clone()),
        None if id == "__proto__" => Found::Meta(Jv::Obj(JsObject::new())),
        None if PROTO_NAMES.contains(&id) => Found::Function,
        None => Found::Meta(default_meta()),
    }
}

/// `all[id] = v` — `undefined` leaves the member out of the text; `__proto__`
/// without an own member sets the prototype, which the text never shows.
fn assign(all: &mut JsObject<Jv>, id: &str, v: Option<Jv>) {
    if id == "__proto__" && !all.contains(id) {
        return;
    }
    match v {
        Some(v) => all.set(id, v),
        None => {
            all.remove(id);
        }
    }
}

/// `SpaceVersionStore.get(id)`: `None` = a function of `Object.prototype`.
pub fn get(cx: &Context, id: &str) -> Option<Jv> {
    match current(&load(cx), id) {
        Found::Meta(m) => Some(m),
        Found::Function => None,
    }
}

pub fn increment(cx: &Context, id: &str, by: Option<&Jv>, role: Option<&Jv>) -> Result<Jv, CoreError> {
    let mut all = load(cx);
    let cur = current(&all, id).meta();
    let mut m = JsObject::new();
    m.set("version", plus(cur.get("version"), 1.0));
    if let Some(by) = by {
        m.set("lastChangedBy", by.clone());
    }
    if let Some(role) = role {
        m.set("lastChangedRole", role.clone());
    }
    m.set("lastChangedAt", Jv::s(&iso_of(cx.clock.now() as f64).ok_or_else(range_error)?));
    let updated = Jv::Obj(m);
    assign(&mut all, id, Some(updated.clone()));
    save(cx, &all);
    Ok(updated)
}

pub fn set(cx: &Context, id: &str, meta: Option<Jv>) {
    let mut all = load(cx);
    assign(&mut all, id, meta);
    save(cx, &all);
}

// ── The face ────────────────────────────────────────────────────────────────

/// The argument text the adapter sent (`JSON.stringify` of an object).
fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

/// An answer the adapter parses: the value's text (`undefined` as null).
fn answer(v: Option<&Jv>) -> Value {
    match v {
        Some(v) => Value::String(v.text()),
        None => Value::Null,
    }
}

fn key(a: &Jv) -> String {
    lossy(&to_str(a.get("s")))
}

fn meta_of(a: &Jv, k: &str) -> Jv {
    a.get(k).cloned().unwrap_or(Jv::Obj(JsObject::new()))
}

pub fn query(cx: &Context, gates: &super::gossip_gates::Gates, v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "gossip question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    let out = match q.as_str() {
        "resolve" => json!(if accept(&meta_of(&a, "l"), &meta_of(&a, "i")) { "accept" } else { "reject" }),
        "sanitize" => answer(sanitize(a.get("raw")).as_ref()),
        "bounded" => {
            let now = match a.get("now") {
                Some(n) => to_num(Some(n)),
                None => cx.clock.now() as f64,
            };
            answer(Some(&bounded(&meta_of(&a, "l"), &meta_of(&a, "i"), &meta_of(&a, "s"), now)?))
        }
        other if super::gossip_gates::asks(other) => return gates.query(other, &a),
        other => return super::gossip_catchup::query(other, &a),
    };
    Ok(out)
}

pub fn act(cx: &Context, gates: &mut super::gossip_gates::Gates, v: &Value) -> Result<Value, CoreError> {
    let (op, mut m) = Members::tagged(v.clone(), "op", "gossip action").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    let out = match op.as_str() {
        "versionGet" => answer(get(cx, &key(&a)).as_ref()),
        "versionIncrement" => answer(Some(&increment(cx, &key(&a), a.get("by"), a.get("role"))?)),
        "versionSet" => {
            set(cx, &key(&a), a.get("m").cloned());
            Value::Null
        }
        "versionAccept" => json!(accept(&get(cx, &key(&a)).unwrap_or(Jv::Obj(JsObject::new())), &meta_of(&a, "i"))),
        other => return gates.act(other, &a),
    };
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_reads_as_javascript_writes() {
        assert_eq!(iso_of(0.0).unwrap(), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso_of(-1.0).unwrap(), "1969-12-31T23:59:59.999Z");
        assert_eq!(iso_of(8.64e15).unwrap(), "+275760-09-13T00:00:00.000Z");
        assert_eq!(iso_of(-8.64e15).unwrap(), "-271821-04-20T00:00:00.000Z");
        assert_eq!(iso_of(253_402_300_800_000.0).unwrap(), "+010000-01-01T00:00:00.000Z");
        assert!(iso_of(8.64e15 + 1.0).is_none());
        assert!(iso_of(f64::NAN).is_none());
    }

    #[test]
    fn roles_rank_as_the_web_listed_them() {
        assert_eq!(role_priority(Some(&Jv::s("founder"))), 4.0);
        assert_eq!(role_priority(Some(&Jv::s("Lehrer"))), 2.0);
        assert_eq!(role_priority(None), 2.0);
        assert!(role_priority(Some(&Jv::s("toString"))).is_nan());
    }
}
