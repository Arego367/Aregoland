//! The Nest's sync store sealed at rest, a Nest's rest secret and the folder
//! rounds (4459h; card 10 „Nest — content sealed at rest", 4307j/4307p,
//! 4237/4238r), moved into the core from `nest-sync-seal.ts`,
//! `nest-rest-secret.ts` and `folder-sync-runner.ts`:
//!
//! * a change's sealed form (`sealed`: `{v: 2, s}`), which pot keeps its name
//!   (`potPlain`: the carrier's `delivery_order`), what is sealed (`sealInner`:
//!   since 5128 `v: 3` with pot, id, op and stamp, with origin and entry
//!   unless removed) and the entry the Nest
//!   keeps (`sealOut`: the tags, the stamps, the carrier's clear part);
//! * a change the Nest answered (`openPlan`: refused — a plain row too, 5128
//!   — or opened; `innerOk`; `openOut`: only the row of this entry, only
//!   with the op and stamps it sealed (5128; an inner from before only while
//!   `oldOk`, its removal never),
//!   the carrier's try counts merged slot by slot to the higher);
//! * a Nest's rest secret R (`wraps`: the wraps of the Nest's answer,
//!   `restTry`: which of them to open, `restDecide`: R from a wrap, the
//!   cache checked against the Nest's sealed objects, a fresh Nest's first R,
//!   or waiting — never a second R beside one that lies there; `sealedMetas`:
//!   up to five sealed objects to check; `cachedOk`; `memoFresh`: a found R
//!   holds 10 minutes);
//! * the folder rounds (`retry`: 1 minute after an unfinished round, doubling
//!   up to the 15-minute beat; `addCheck`: a picked folder already there or
//!   nested; `newFolder`: a new folder kept and switched on).
//!
//! What stays on the web: the requests to the Nest, the seals and tags
//! (`nest-rest-crypto.ts`), the stores, the shells, the timers and the
//! diagnostics lines.

use serde_json::Value;

use super::Obj;
use crate::jsv::jv::Jv;
use crate::viewmodel::CoreError;

/// The pot the Nest reads by name (its carrier).
pub const CARRIER_POT: &str = "delivery_order";
/// 5706: the one pot field of every row at a child's place on a guardian's
/// Nest — the rows cannot be grouped by pot there (the id tag binds the real
/// pot, which stays sealed inside).
pub const CHILD_POT: &str = "child";
/// 5706: a child's place keeps its clear stamps to the start of the hour
/// (as its file times, `daemon/nest/child-place.js`); the exact one is sealed.
pub const CHILD_STAMP_MS: i64 = 60 * 60 * 1000;
/// 5718: at a child's place a sealed entry's text is padded to one of these
/// sizes (bytes), larger ones to the next multiple of `PAD_STEP` — as the
/// Nest's kept mail (5672, `daemon/nest/nest-mail-seal.js` `padBucket`), so
/// a row's length no longer tells a contact from a calendar row.
pub const PAD_BUCKETS: [usize; 4] = [1024, 4096, 16384, 65536];
pub const PAD_STEP: usize = 65536;
/// `,"pad":""` — what the pad field adds besides its spaces.
const PAD_FIELD: usize = 9;
const CARRIER_FIELDS: [&str; 4] = ["target", "carry", "triesUntil", "attemptsBy"];
/// How long a found R holds before the Nest's wraps are read again.
pub const MEMO_MS: f64 = 10.0 * 60_000.0;
/// Sealed objects a cached R is checked against.
const CHECK_OBJECTS: usize = 5;
/// The folder rounds' beat.
pub const ROUND_EVERY_MS: f64 = 15.0 * 60_000.0;
/// The first wait after a round that did not finish.
pub const RETRY_FIRST_MS: f64 = 60_000.0;

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn arg(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    match m.opt_string(k).map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad(format!("cloud nestSeal: `{k}` is no JSON"))),
    }
}

/// A text that may not be JSON at all (a Nest's answer): `None` then.
fn loose(m: &mut Obj, k: &str) -> Result<Option<Jv>, CoreError> {
    Ok(m.opt_string(k).map_err(bad)?.and_then(|t| Jv::parse(&t)))
}

fn get<'a>(v: Option<&'a Jv>, k: &str) -> Option<&'a Jv> {
    v.and_then(|v| v.get(k))
}

fn str_of(v: Option<&Jv>) -> Option<&[u16]> {
    v.and_then(Jv::as_str)
}

fn is_hex64(s: &[u16]) -> bool {
    s.len() == 64 && s.iter().all(|&c| matches!(c, 0x30..=0x39 | 0x61..=0x66))
}

/// `typeof v === "object" && v !== null`.
fn is_object(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Obj(_) | Jv::Arr(_)))
}

/// 5706: a stamp floored to the child place's hour.
fn child_floor(ms: i64) -> i64 {
    ms.div_euclid(CHILD_STAMP_MS) * CHILD_STAMP_MS
}

/// 5706: an ISO stamp's milliseconds (`Date.parse` of the forms the app writes).
fn iso_ms(v: Option<&Jv>) -> Option<i64> {
    v.and_then(Jv::as_str).and_then(|t| crate::transport::sync::json::parse_iso(&String::from_utf16_lossy(t)))
}

/// 5706: is this the row form of a child's place?
fn child_row(c: Option<&Jv>) -> bool {
    get(c, "pot").is_some_and(|p| p.is_str(CHILD_POT))
}

fn answer(v: Jv) -> Value {
    Value::String(v.text())
}

/// `isSealedSyncItem`: `{v: 2, s: <text>}`.
fn sealed(item: Option<&Jv>) -> bool {
    is_object(item) && matches!(get(item, "v"), Some(Jv::Num(n)) if *n == 2.0) && str_of(get(item, "s")).is_some()
}

fn put(o: &mut crate::transport::sync::json::JsObject<Jv>, k: &str, v: Option<&Jv>) {
    if let Some(v) = v {
        o.set(k, v.clone());
    }
}

/// The inner form that binds op and stamp (5128): `v: 3`.
const INNER_BOUND: f64 = 3.0;

/// 5718: the size a sealed entry's text is padded to.
pub fn pad_bucket(n: usize) -> usize {
    for b in PAD_BUCKETS {
        if n <= b {
            return b;
        }
    }
    n.div_ceil(PAD_STEP) * PAD_STEP
}

/// 5718: the inner with a last field `pad` of spaces, so its JSON text
/// (`JSON.stringify`, UTF-8) is exactly `pad_bucket` bytes long. Opening
/// drops it: `open_out` takes only the fields it names.
fn padded(inner: Jv) -> Jv {
    let len = inner.text().len() + PAD_FIELD;
    match inner {
        Jv::Obj(mut o) => {
            o.set("pad", Jv::s(&" ".repeat(pad_bucket(len) - len)));
            Jv::Obj(o)
        }
        other => other,
    }
}

/// What a change seals: `{v: 3, pot, id, op, at}` — `at` the upsert's
/// `updatedAt` text, a removal's `deletedAt` ms (null without one) — and for
/// an upsert also origin and entry. Op and stamp stand clear beside the
/// sealed row on the Nest; inside, the host cannot change them (5128).
/// 5718: at a child's place (`child`) padded to its size bucket — but the
/// carrier's orders, whose clear part shows their size anyway.
fn seal_inner(c: Option<&Jv>, child: bool) -> Jv {
    let inner = seal_inner_plain(c);
    if child && !get(c, "pot").is_some_and(|p| p.is_str(CARRIER_POT)) {
        padded(inner)
    } else {
        inner
    }
}

fn seal_inner_plain(c: Option<&Jv>) -> Jv {
    let mut o = Jv::obj();
    o.set("v", Jv::Num(INNER_BOUND));
    put(&mut o, "pot", get(c, "pot"));
    put(&mut o, "id", get(c, "id"));
    let remove = get(c, "op").is_some_and(|v| v.is_str("remove"));
    o.set("op", Jv::s(if remove { "remove" } else { "upsert" }));
    if remove {
        let at = match get(c, "deletedAt") {
            Some(Jv::Num(n)) if n.is_finite() => Jv::Num(*n),
            _ => Jv::Null,
        };
        o.set("at", at);
    } else {
        o.set("at", get(c, "updatedAt").cloned().unwrap_or(Jv::Null));
        if let Some(origin) = get(c, "origin").filter(|v| v.truthy()) {
            o.set("origin", origin.clone());
        }
        put(&mut o, "item", get(c, "item"));
    }
    Jv::Obj(o)
}

/// Do the clear op and stamps fit what the entry sealed (5128)? `None` =
/// refused. An inner from before 5128 (no `v: 3`) binds nothing: its upsert
/// opens only while `old_ok` (until this device's rebind pass for this Nest
/// ran), its removal never (CEO 5128f) — save the carrier's pot. There the
/// Nest is the carrier (`nest-carrier.js`): it stamps an order anew when it
/// counts a try and removes it on a receipt with the order's own sealed
/// entry, so its stamps and a removal of any form stand.
fn bound_ok(c: Option<&Jv>, inner: Option<&Jv>, old_ok: bool) -> bool {
    let carrier = get(inner, "pot").is_some_and(|p| p.is_str(CARRIER_POT));
    let clear_remove = get(c, "op").is_some_and(|v| v.is_str("remove"));
    let bound = matches!(get(inner, "v"), Some(Jv::Num(n)) if *n == INNER_BOUND);
    if !bound {
        return if clear_remove { carrier } else { old_ok };
    }
    let inner_op = get(inner, "op");
    if clear_remove {
        if inner_op.is_some_and(|v| v.is_str("remove")) {
            // The Nest may lower a removal's stamp (to its own clock), never raise it.
            return match (get(c, "deletedAt"), get(inner, "at")) {
                (Some(Jv::Num(clear)), Some(Jv::Num(at))) => clear.is_finite() && clear <= at,
                _ => false,
            };
        }
        return carrier && inner_op.is_some_and(|v| v.is_str("upsert"));
    }
    if !inner_op.is_some_and(|v| v.is_str("upsert")) {
        return false;
    }
    if child_row(c) && !carrier {
        // 5706: the clear stamp is the sealed one floored to the hour.
        return match (iso_ms(get(c, "updatedAt")), iso_ms(get(inner, "at"))) {
            (Some(clear), Some(at)) => clear == child_floor(at),
            _ => false,
        };
    }
    carrier || matches!((get(c, "updatedAt"), get(inner, "at")), (Some(a), Some(b)) if a.as_str().is_some() && a.strict_eq(b))
}

/// The entry the Nest keeps.
fn seal_out(c: Option<&Jv>, pot_f: Jv, id_f: Jv, s: Jv) -> Jv {
    let mut item = Jv::obj();
    item.set("v", Jv::Num(2.0));
    item.set("s", s);
    let upsert = get(c, "op").is_some_and(|v| v.is_str("upsert"));
    if upsert && get(c, "pot").is_some_and(|p| p.is_str(CARRIER_POT)) && is_object(get(c, "item")) {
        let src = get(c, "item");
        let mut carrier = Jv::obj();
        for f in CARRIER_FIELDS {
            put(&mut carrier, f, get(src, f));
        }
        item.set("carrier", Jv::Obj(carrier));
    }
    let child = pot_f.is_str(CHILD_POT);
    let mut o = Jv::obj();
    o.set("pot", pot_f);
    o.set("id", id_f);
    put(&mut o, "op", get(c, "op"));
    if child {
        // 5706: a child's place keeps the hour only; the exact stamp is inside.
        let at = iso_ms(get(c, "updatedAt"));
        o.set("updatedAt", at.map(|ms| Jv::s(&crate::transport::sync::json::iso(child_floor(ms)))).unwrap_or(Jv::Null));
        if let Some(Jv::Num(n)) = get(c, "deletedAt") {
            if n.is_finite() {
                o.set("deletedAt", Jv::Num(child_floor(*n as i64) as f64));
            }
        }
    } else {
        put(&mut o, "updatedAt", get(c, "updatedAt"));
        put(&mut o, "deletedAt", get(c, "deletedAt"));
    }
    o.set("item", Jv::Obj(item));
    Jv::Obj(o)
}

/// Each slot's higher try count; `None` when no slot counts.
fn merge_attempts(a: Option<&Jv>, b: Option<&Jv>) -> Option<Jv> {
    let mut out = Jv::obj();
    for src in [a, b] {
        if !is_object(src) {
            continue;
        }
        for (k, v) in src.map(Jv::spread).unwrap_or_default().iter() {
            if let Jv::Num(n) = v {
                if n.is_finite() {
                    let had = match out.get(k) {
                        Some(Jv::Num(h)) => *h,
                        _ => 0.0,
                    };
                    out.set(k, Jv::Num(had.max(*n)));
                }
            }
        }
    }
    (!out.is_empty()).then_some(Jv::Obj(out))
}

/// The opened change, or `None` when the row is not this entry's or its
/// clear op and stamps are not the ones it sealed (5128). An upsert from
/// before 5128 says `old: true` (the rebind pass seals it again).
fn open_out(c: Option<&Jv>, inner: Option<&Jv>, pot_f: &Jv, id_f: &Jv, old_ok: bool) -> Option<Jv> {
    if !get(c, "pot").is_some_and(|p| p.strict_eq(pot_f)) || !get(c, "id").is_some_and(|i| i.strict_eq(id_f)) {
        return None;
    }
    if !bound_ok(c, inner, old_ok) {
        return None;
    }
    let mut o = Jv::obj();
    put(&mut o, "pot", get(inner, "pot"));
    put(&mut o, "id", get(inner, "id"));
    // 5706: a child's place keeps the hour only — the exact stamp is the sealed one.
    let child = child_row(c) && !get(inner, "pot").is_some_and(|p| p.is_str(CARRIER_POT));
    if get(c, "op").is_some_and(|v| v.is_str("remove")) {
        o.set("op", Jv::s("remove"));
        match (child, get(inner, "at")) {
            (true, Some(Jv::Num(at))) if at.is_finite() => {
                o.set("updatedAt", Jv::s(&crate::transport::sync::json::iso(*at as i64)));
                o.set("deletedAt", Jv::Num(*at));
            }
            _ => {
                put(&mut o, "updatedAt", get(c, "updatedAt"));
                put(&mut o, "deletedAt", get(c, "deletedAt"));
            }
        }
        return Some(Jv::Obj(o));
    }
    let mut item = get(inner, "item").cloned();
    let carrier = get(get(c, "item"), "carrier");
    if get(inner, "pot").is_some_and(|p| p.is_str(CARRIER_POT)) && item.as_ref().is_some_and(|i| i.truthy() && is_object(Some(i))) && carrier.is_some_and(Jv::truthy) {
        let i = item.as_ref().unwrap();
        if let Some(att) = merge_attempts(i.get("attemptsBy"), get(carrier, "attemptsBy")) {
            let mut next = i.spread();
            next.set("attemptsBy", att);
            item = Some(Jv::Obj(next));
        }
    }
    o.set("op", Jv::s("upsert"));
    put(&mut o, "updatedAt", if child { get(inner, "at") } else { get(c, "updatedAt") });
    if let Some(origin) = get(inner, "origin").filter(|v| v.truthy()) {
        o.set("origin", origin.clone());
    }
    put(&mut o, "item", item.as_ref());
    if !matches!(get(inner, "v"), Some(Jv::Num(n)) if *n == INNER_BOUND) {
        o.set("old", Jv::Bool(true));
    }
    Some(Jv::Obj(o))
}

/// The wraps of a Nest's answer: `{kid, wrapped}` texts only; `None` = no list.
fn wraps_of(body: Option<&Jv>) -> Option<Jv> {
    let list = match get(body, "wraps") {
        Some(Jv::Arr(a)) => a,
        _ => return None,
    };
    let kept = list.iter().filter(|w| w.truthy() && str_of(w.get("kid")).is_some() && str_of(w.get("wrapped")).is_some()).cloned().collect();
    Some(Jv::Arr(kept))
}

/// What a device does next on its way to R.
fn rest_decide(m: &mut Obj) -> Result<Jv, CoreError> {
    let count = match m.value("wraps") {
        Some(Jv::Num(n)) => n,
        _ => 0.0,
    };
    let r = arg(m, "r")?.filter(|r| r.as_str().is_some());
    let from_wrap = matches!(m.value("fromWrap"), Some(Jv::Bool(true)));
    let has_kid = matches!(m.value("hasKid"), Some(Jv::Bool(true)));
    let cached = arg(m, "cached")?.filter(|c| c.as_str().is_some_and(is_hex64));
    let opens = match m.value("cachedOpens") {
        Some(Jv::Bool(b)) => Some(b),
        _ => None,
    };
    let mut o = Jv::obj();
    let use_r = |o: &mut crate::transport::sync::json::JsObject<Jv>, r: &Jv, has_current: bool| {
        o.set("do", Jv::s("use"));
        o.set("r", r.clone());
        o.set("rewrap", Jv::Bool(!has_current));
        o.set("create", Jv::Bool(count == 0.0));
    };
    match (r, cached) {
        // 1./2. a wrap opened: R; the current secret's wrap is laid if missing.
        (Some(r), _) => use_r(&mut o, &r, has_kid && from_wrap),
        // 3. the cache — checked against the Nest's sealed objects first.
        (None, Some(c)) => match (count > 0.0, opens) {
            (true, None) => o.set("do", Jv::s("check")),
            (true, Some(false)) => o.set("do", Jv::s("mismatch")),
            _ => use_r(&mut o, &c, false),
        },
        // 4. a fresh Nest: this device makes R.
        (None, None) if count == 0.0 => o.set("do", Jv::s("create")),
        // 5. wraps lie there, none opens, nothing cached: wait.
        (None, None) => o.set("do", Jv::s("wait")),
    }
    Ok(Jv::Obj(o))
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    let s = |m: &mut Obj, k: &str| -> Result<String, CoreError> { m.string(k).map_err(bad) };
    let num = |m: &mut Obj, k: &str| -> Option<f64> {
        match m.value(k) {
            Some(Jv::Num(n)) => Some(n),
            _ => None,
        }
    };
    Ok(match q {
        "sealed" => Value::Bool(sealed(arg(m, "item")?.as_ref())),
        "potPlain" => Value::Bool(s(m, "pot")? == CARRIER_POT),
        // 5706: the pot field a row is kept under by name — the carrier's
        // pot, every other pot at a child's place `child`; null = its tag.
        "potField" => {
            let pot = s(m, "pot")?;
            let child = matches!(m.value("child"), Some(Jv::Bool(true)));
            if pot == CARRIER_POT {
                Value::String(CARRIER_POT.into())
            } else if child {
                Value::String(CHILD_POT.into())
            } else {
                Value::Null
            }
        }
        "sealInner" => {
            let c = arg(m, "c")?;
            let child = matches!(m.value("child"), Some(Jv::Bool(true)));
            answer(seal_inner(c.as_ref(), child))
        }
        "sealOut" => {
            let c = arg(m, "c")?;
            let (pot_f, id_f, sealed_text) = (s(m, "potF")?, s(m, "idF")?, s(m, "s")?);
            answer(seal_out(c.as_ref(), Jv::s(&pot_f), Jv::s(&id_f), Jv::s(&sealed_text)))
        }
        "openPlan" => {
            let c = arg(m, "c")?;
            let mut o = Jv::obj();
            let cr = c.as_ref().filter(|c| c.truthy());
            if cr.is_none() || str_of(get(cr, "pot")).is_none() || str_of(get(cr, "id")).is_none() {
                o.set("do", Jv::s("drop"));
            } else if !sealed(get(cr, "item")) {
                // 5128: a plain row is never taken from a pull — nothing in it
                // says an account device wrote it, so the host (or anyone with
                // the token) could plant contacts, appointments or carrier
                // orders on every device. The rows from before 4307j reach the
                // devices only through the one reseal (`nest-sync-bridge.ts`
                // `resealPlain`), sealed, like every other row.
                o.set("do", Jv::s("drop"));
            } else {
                o.set("do", Jv::s("open"));
            }
            answer(Jv::Obj(o))
        }
        "innerOk" => {
            let inner = arg(m, "inner")?;
            let i = inner.as_ref().filter(|i| i.truthy());
            Value::Bool(i.is_some() && str_of(get(i, "pot")).is_some() && str_of(get(i, "id")).is_some())
        }
        "openOut" => {
            let (c, inner) = (arg(m, "c")?, arg(m, "inner")?);
            let (pot_f, id_f) = (s(m, "potF")?, s(m, "idF")?);
            let old_ok = matches!(m.value("oldOk"), Some(Jv::Bool(true)));
            match open_out(c.as_ref(), inner.as_ref(), &Jv::s(&pot_f), &Jv::s(&id_f), old_ok) {
                Some(v) => answer(v),
                None => Value::Null,
            }
        }
        "wraps" => match wraps_of(loose(m, "body")?.as_ref()) {
            Some(w) => answer(w),
            None => Value::Null,
        },
        "restTry" => {
            // The wrapped texts to open, in the Nest's order, per account secret.
            let wraps = arg(m, "wraps")?;
            let kid = s(m, "kid")?;
            let prev = m.opt_string("prevKid").map_err(bad)?;
            let list = match &wraps {
                Some(Jv::Arr(a)) => a.as_slice(),
                _ => &[],
            };
            let of = |k: &str| Jv::Arr(list.iter().filter(|w| w.get("kid").is_some_and(|x| x.is_str(k))).filter_map(|w| w.get("wrapped").cloned()).collect());
            let mut o = Jv::obj();
            o.set("cur", of(&kid));
            o.set("prev", prev.as_deref().map(of).unwrap_or(Jv::Arr(Vec::new())));
            o.set("hasKid", Jv::Bool(list.iter().any(|w| w.get("kid").is_some_and(|x| x.is_str(&kid)))));
            answer(Jv::Obj(o))
        }
        "restDecide" => answer(rest_decide(m)?),
        "sealedMetas" => {
            // Up to five sealed objects' metas; `null` when the answer is no JSON.
            let body = loose(m, "body")?;
            match body.as_ref().filter(|b| b.truthy()) {
                None => Value::Null,
                Some(b) => {
                    let metas: Vec<Jv> = match b.get("objects") {
                        Some(Jv::Arr(a)) => a
                            .iter()
                            .filter(|o| o.truthy() && str_of(o.get("addr")).is_some() && str_of(o.get("meta")).is_some_and(|t| !t.is_empty()))
                            .take(CHECK_OBJECTS)
                            .filter_map(|o| o.get("meta").cloned())
                            .collect(),
                        _ => Vec::new(),
                    };
                    answer(Jv::Arr(metas))
                }
            }
        }
        "cachedOk" => Value::Bool(arg(m, "cached")?.as_ref().and_then(Jv::as_str).is_some_and(is_hex64)),
        "memoFresh" => {
            let (at, now) = (num(m, "at").unwrap_or(f64::NAN), num(m, "now").unwrap_or(f64::NAN));
            Value::Bool(now - at < MEMO_MS)
        }
        "retry" => {
            let ok = matches!(m.value("ok"), Some(Jv::Bool(true)));
            let prev = num(m, "prev");
            if ok {
                Value::Null
            } else {
                let wait = match prev {
                    None => RETRY_FIRST_MS,
                    Some(p) => (p * 2.0).min(ROUND_EVERY_MS),
                };
                crate::jsv::jv::num_value(wait)
            }
        }
        "addCheck" => {
            // `already` (the same root), `nested` (inside one, or holding one), else none.
            let picked = s(m, "root")?;
            let list = arg(m, "folders")?;
            let rows = match &list {
                Some(Jv::Arr(a)) => a.as_slice(),
                _ => &[],
            };
            let same = rows.iter().any(|f| f.get("root").is_some_and(|r| r.is_str(&picked)));
            let nested = rows.iter().any(|f| matches!(f.get("inside"), Some(Jv::Bool(true))) || matches!(f.get("holds"), Some(Jv::Bool(true))));
            if same {
                Value::String("already".into())
            } else if nested {
                Value::String("nested".into())
            } else {
                Value::Null
            }
        }
        "newFolder" => {
            let (id, name, root, nest) = (s(m, "id")?, s(m, "name")?, s(m, "root")?, s(m, "nestUrl")?);
            let mut o = Jv::obj();
            o.set("id", Jv::s(&id));
            o.set("name", Jv::s(&name));
            o.set("root", Jv::s(&root));
            o.set("mode", Jv::s("keep"));
            o.set("on", Jv::Bool(true));
            o.set("nestUrl", Jv::s(&nest));
            answer(Jv::Obj(o))
        }
        "limits" => serde_json::json!({ "memoMs": MEMO_MS, "roundMs": ROUND_EVERY_MS, "retryFirstMs": RETRY_FIRST_MS, "checkObjects": CHECK_OBJECTS }),
        other => return Err(bad(format!("cloud nestSeal: unknown question `{other}`"))),
    })
}

#[cfg(test)]
mod child_tests {
    use super::*;

    fn j(t: &str) -> Jv {
        Jv::parse(t).unwrap()
    }

    #[test]
    fn child_row_keeps_the_hour_and_opens_exact() {
        let c = j(r#"{"pot":"contacts","id":"a","op":"upsert","updatedAt":"2026-12-02T10:37:12.345Z","item":{"x":1}}"#);
        let out = seal_out(Some(&c), Jv::s(CHILD_POT), Jv::s("idtag"), Jv::s("S"));
        assert!(out.get("updatedAt").unwrap().is_str("2026-12-02T10:00:00.000Z"));
        let inner = seal_inner(Some(&c), true);
        let opened = open_out(Some(&out), Some(&inner), &Jv::s(CHILD_POT), &Jv::s("idtag"), false).unwrap();
        assert!(opened.get("updatedAt").unwrap().is_str("2026-12-02T10:37:12.345Z"));
        // a host that moves the clear hour is refused
        let mut moved = out.spread();
        moved.set("updatedAt", Jv::s("2026-12-02T09:00:00.000Z"));
        assert!(open_out(Some(&Jv::Obj(moved)), Some(&inner), &Jv::s(CHILD_POT), &Jv::s("idtag"), false).is_none());
    }

    #[test]
    fn child_removal_floors_and_opens_exact() {
        let c = j(r#"{"pot":"contacts","id":"a","op":"remove","updatedAt":"2026-12-02T10:37:12.345Z","deletedAt":1796207832345}"#);
        let out = seal_out(Some(&c), Jv::s(CHILD_POT), Jv::s("idtag"), Jv::s("S"));
        let floored = match out.get("deletedAt") { Some(Jv::Num(n)) => *n as i64, _ => panic!() };
        assert_eq!(floored % CHILD_STAMP_MS, 0);
        let inner = seal_inner(Some(&c), true);
        let opened = open_out(Some(&out), Some(&inner), &Jv::s(CHILD_POT), &Jv::s("idtag"), false).unwrap();
        assert!(matches!(opened.get("deletedAt"), Some(Jv::Num(n)) if *n == 1796207832345.0));
    }

    #[test]
    fn an_owner_row_keeps_its_exact_stamp() {
        let c = j(r#"{"pot":"contacts","id":"a","op":"upsert","updatedAt":"2026-12-02T10:37:12.345Z","item":{"x":1}}"#);
        let out = seal_out(Some(&c), Jv::s("tag"), Jv::s("idtag"), Jv::s("S"));
        assert!(out.get("updatedAt").unwrap().is_str("2026-12-02T10:37:12.345Z"));
    }

    #[test]
    fn child_entries_pad_to_their_bucket_and_open_without_it() {
        let small = j(r#"{"pot":"contacts","id":"a","op":"upsert","updatedAt":"2026-12-02T10:37:12.345Z","item":{"name":"Änne"}}"#);
        let big_item = format!(r#"{{"pot":"calendar","id":"b","op":"upsert","updatedAt":"2026-12-02T10:37:12.345Z","item":{{"t":"{}"}}}}"#, "x".repeat(2000));
        let big = j(&big_item);
        let huge_item = format!(r#"{{"pot":"calendar","id":"c","op":"upsert","updatedAt":"2026-12-02T10:37:12.345Z","item":{{"t":"{}"}}}}"#, "y".repeat(70000));
        let huge = j(&huge_item);
        assert_eq!(seal_inner(Some(&small), true).text().len(), 1024);
        assert_eq!(seal_inner(Some(&big), true).text().len(), 4096);
        assert_eq!(seal_inner(Some(&huge), true).text().len(), 131072);
        let removal = j(r#"{"pot":"contacts","id":"a","op":"remove","deletedAt":1796207832345}"#);
        assert_eq!(seal_inner(Some(&removal), true).text().len(), 1024);
        // opened: the pad is gone, the entry as it was
        let inner = seal_inner(Some(&small), true);
        let out = seal_out(Some(&small), Jv::s(CHILD_POT), Jv::s("idtag"), Jv::s("S"));
        let opened = open_out(Some(&out), Some(&inner), &Jv::s(CHILD_POT), &Jv::s("idtag"), false).unwrap();
        assert!(opened.get("pad").is_none());
        assert_eq!(opened.get("item").unwrap().text(), r#"{"name":"Änne"}"#);
    }

    #[test]
    fn owner_and_carrier_entries_stay_unpadded() {
        let c = j(r#"{"pot":"contacts","id":"a","op":"upsert","updatedAt":"2026-12-02T10:37:12.345Z","item":{"x":1}}"#);
        assert!(seal_inner(Some(&c), false).get("pad").is_none());
        let order = j(r#"{"pot":"delivery_order","id":"o","op":"upsert","updatedAt":"2026-12-02T10:37:12.345Z","item":{"target":"t"}}"#);
        assert!(seal_inner(Some(&order), true).get("pad").is_none());
    }

    #[test]
    fn buckets_follow_the_mail() {
        assert_eq!(pad_bucket(1), 1024);
        assert_eq!(pad_bucket(1025), 4096);
        assert_eq!(pad_bucket(65536), 65536);
        assert_eq!(pad_bucket(65537), 131072);
    }
}
