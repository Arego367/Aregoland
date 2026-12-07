//! The account secret's rotation after a device's removal (card 2 2.7,
//! 685, 1531, 1843), moved into the core from
//! `src/app/auth/account-secret-rotation.ts` (3642o, card 2 rest part 6,
//! 3996a):
//!
//! * the remover's open delivery list
//!   `aregoland_account_secret_rotation_pending` (`{rotatedAt, targets}`):
//!   read with its drop rule, written, and what a receipt leaves of it;
//! * the rotation's start (`begin`: the targets without this device, empty
//!   ids and doubles; the time from the core's clock) and the offer's brake
//!   per target (one offer per 10 s, this run's memory);
//! * the handshake's four frames `_dsrot` offer/request/deliver/ack — their
//!   member order, the strings each side signs, the sealed inner record
//!   (`{v:1, secret, rotated_at, issuer, sig, account_key?}`) — and every
//!   check of a received one: addressed to this device and not from it, the
//!   issuer's and the target's signatures against the own roster's keys, a
//!   request only from a target of the open rotation, an inner record only
//!   for the frame it came in, a rotation taken only when it is newer than
//!   the guard.
//!
//! **Start module** (card 0.134.5): the device list shows the open targets
//! from the first screen, and the device sync hands every frame in.
//!
//! What stays on the web: signing (the device key may be in hardware), the
//! one-time ECDH key and the PWCv1 seal (WebCrypto), the registry question
//! „still linked?" (network) with its minute's cache, the account key's
//! hand-over (`account-key.ts`), the device sync's restart, the events.
//!
//! **JavaScript's rules kept.** Values cross as JSON text; a frame's member
//! is taken only when it is a non-empty text; `===` and `>=` of texts are
//! JavaScript's (UTF-16 code units); `String(sig ?? "")` is JavaScript's.

use std::collections::HashMap;

use serde_json::{json, Value};

use crate::doors::keys;
use crate::formats::account::{public_from_jwk, verify_any_identity_signature};
use crate::js::{iso, js_num};
use crate::jsv::jv::{lossy, u16s, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

use super::secret::{committed, put, remove, rotated_at};

/// One offer per target in this time (`onPeerReachable` may fire in bursts).
pub const OFFER_THROTTLE_MS: i64 = 10_000;

/// This run's memory: when each target was last offered the handshake.
#[derive(Debug, Default)]
pub struct Rotation {
    offer_sent_at: HashMap<Vec<u16>, i64>,
}

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `loadPending`: `{rotatedAt, targets}` as JSON text, or `null`.
    Pending,
    /// The start of `beginAccountSecretRotation`: `{rotatedAt, targets}`.
    Begin { me: Jv, targets: Jv },
    /// The canonical strings both sides sign (`offerData`, `requestData`, `secretData`).
    Signed { form: String, target: Jv, issuer: Jv, rotated_at: Jv, extra: Option<Jv> },
    /// A frame as it goes out, JSON text in the web's member order.
    Frame { kind: String, from: Jv, to: Jv, rotated_at: Jv, sig: Option<Jv>, key_fp: Option<Jv>, eph: Option<Jv>, sealed: Option<Jv> },
    /// The sealed inner record as JSON text (the account key only with a lineage).
    Inner { secret: Jv, rotated_at: Jv, issuer: Jv, sig: Jv, account_key: Option<Jv> },
    /// The head of a received frame: `{kind, from, to, rotatedAt}` as JSON
    /// text, or `null` when it is not for this device.
    Head { frame: Jv, me: Jv },
    /// `applied && applied >= rotatedAt`: this rotation (or a newer one) is taken.
    Held { rotated_at: Jv },
    /// An offer's signature by its issuer, against the issuer's roster key.
    OfferSigned { frame: Jv, me: Jv, issuer: Option<Jv> },
    /// A request: the target's one-time key (JSON text) when the request is
    /// for the open rotation, from one of its targets and signed by it.
    Request { frame: Jv, me: Jv, target: Option<Jv> },
    /// A deliver's inner record, opened by the web: `{secret, accountKey}`
    /// (JSON text) when it is the issuer's for this frame, else `null`.
    Deliver { frame: Jv, me: Jv, inner: String, issuer: Option<Jv> },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `savePending`: the list, or `null` to drop it.
    Save { pending: Option<Jv> },
    /// The brake of `nudgeRotationDelivery`: the open rotation's time (JSON
    /// text) when `peer` is still to be offered and the brake lets it.
    Nudge { peer: Jv },
    /// A receipt: `"none"` (not for the open rotation), `"rest"` (others
    /// still wait, the list is written) or `"last"` (the rotation is done).
    Ack { from: Jv, rotated_at: Jv },
    /// 6040: the open list brought to the account's device list — a target
    /// no longer in `allowed` (removed, split off, a Nest) can never take the
    /// handshake, so it leaves the list. Same answers as `Ack`: `"none"`
    /// (nothing open or nothing left out), `"rest"` (written) or `"last"`
    /// (no target left — the web ends the rotation).
    Keep { allowed: Jv },
}

fn opt_text(m: &mut Members, k: &str) -> Result<Option<Jv>, String> {
    match m.opt_string(k)? {
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| format!("rotation: `{k}` is no JSON text")),
        None => Ok(None),
    }
}

fn text(m: &mut Members, k: &str) -> Result<Jv, String> {
    opt_text(m, k)?.ok_or_else(|| format!("rotation: `{k}` is missing"))
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "rotation question")?;
        let out = match q.as_str() {
            "pending" => Query::Pending,
            "begin" => Query::Begin { me: text(&mut m, "me")?, targets: text(&mut m, "targets")? },
            "signed" => Query::Signed {
                form: m.string("form")?,
                target: text(&mut m, "target")?,
                issuer: text(&mut m, "issuer")?,
                rotated_at: text(&mut m, "rotatedAt")?,
                extra: opt_text(&mut m, "extra")?,
            },
            "frame" => Query::Frame {
                kind: m.string("kind")?,
                from: text(&mut m, "from")?,
                to: text(&mut m, "to")?,
                rotated_at: text(&mut m, "rotatedAt")?,
                sig: opt_text(&mut m, "sig")?,
                key_fp: opt_text(&mut m, "keyFp")?,
                eph: opt_text(&mut m, "eph")?,
                sealed: opt_text(&mut m, "sealed")?,
            },
            "inner" => Query::Inner {
                secret: text(&mut m, "secret")?,
                rotated_at: text(&mut m, "rotatedAt")?,
                issuer: text(&mut m, "issuer")?,
                sig: text(&mut m, "sig")?,
                account_key: opt_text(&mut m, "accountKey")?,
            },
            "head" => Query::Head { frame: text(&mut m, "frame")?, me: text(&mut m, "me")? },
            "held" => Query::Held { rotated_at: text(&mut m, "rotatedAt")? },
            "offerSigned" => Query::OfferSigned { frame: text(&mut m, "frame")?, me: text(&mut m, "me")?, issuer: opt_text(&mut m, "issuer")? },
            "request" => Query::Request { frame: text(&mut m, "frame")?, me: text(&mut m, "me")?, target: opt_text(&mut m, "target")? },
            "deliver" => Query::Deliver { frame: text(&mut m, "frame")?, me: text(&mut m, "me")?, inner: m.string("inner")?, issuer: opt_text(&mut m, "issuer")? },
            other => return Err(format!("rotation question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "rotation action")?;
        let out = match op.as_str() {
            "save" => Action::Save { pending: opt_text(&mut m, "pending")? },
            "nudge" => Action::Nudge { peer: text(&mut m, "peer")? },
            "ack" => Action::Ack { from: text(&mut m, "from")?, rotated_at: text(&mut m, "rotatedAt")? },
            "keep" => Action::Keep { allowed: text(&mut m, "allowed")? },
            other => return Err(format!("rotation action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── values as JavaScript reads them ─────────────────────────────────────────

/// `typeof v === "string" ? v : null`, and only when not empty (`!v` refuses "").
fn filled_str(v: Option<&Jv>) -> Option<&[u16]> {
    match v {
        Some(Jv::Str(s)) if !s.is_empty() => Some(s),
        _ => None,
    }
}

/// `String(v ?? "")` for what a signature member may hold.
fn js_string(v: Option<&Jv>) -> Vec<u16> {
    match v {
        None | Some(Jv::Null) => Vec::new(),
        Some(Jv::Str(s)) => s.clone(),
        Some(Jv::Bool(b)) => u16s(if *b { "true" } else { "false" }),
        Some(Jv::Num(n)) => u16s(&js_num(*n)),
        Some(Jv::Arr(items)) => {
            let mut out = Vec::new();
            for (i, x) in items.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                if !matches!(x, Jv::Null) {
                    out.extend(js_string(Some(x)));
                }
            }
            out
        }
        Some(Jv::Obj(_)) => u16s("[object Object]"),
    }
}

fn s(v: &[u16]) -> Jv {
    Jv::Str(v.to_vec())
}

fn cat(parts: &[&[u16]]) -> Vec<u16> {
    parts.concat()
}

fn offer_data(target: &[u16], issuer: &[u16], at: &[u16]) -> Vec<u16> {
    cat(&[target, &u16s("secret-rotate-offer"), issuer, at])
}
fn request_data(issuer: &[u16], target: &[u16], at: &[u16], eph: &[u16]) -> Vec<u16> {
    cat(&[issuer, &u16s("secret-rotate-request"), target, at, eph])
}
fn secret_data(target: &[u16], issuer: &[u16], at: &[u16], secret: &[u16]) -> Vec<u16> {
    cat(&[target, &u16s("secret-rotate-secret"), issuer, at, secret])
}

/// `verifyAnyIdentitySignature(key, sig, data)`: false for a key WebCrypto
/// would refuse and for any signature that does not hold.
fn verified(key: Option<&Jv>, sig: &[u16], data: &[u16]) -> bool {
    let Some(key) = key.filter(|k| k.is_obj()) else { return false };
    let Some(public) = public_from_jwk(&key.to_value()) else { return false };
    verify_any_identity_signature(&public, &lossy(sig), &lossy(data))
}

/// The open rotation: `{rotatedAt, targets}`.
struct Pending {
    rotated_at: Vec<u16>,
    targets: Vec<Vec<u16>>,
}

impl Pending {
    fn text(&self) -> String {
        let mut o = Jv::obj();
        o.set("rotatedAt", s(&self.rotated_at));
        o.set("targets", Jv::Arr(self.targets.iter().map(|t| s(t)).collect()));
        Jv::Obj(o).text()
    }
}

/// TS `loadPending`: a list with a text time and at least one non-empty
/// text target; everything else reads as none.
fn load_pending(cx: &Context) -> Option<Pending> {
    let raw = committed(cx, &keys::AREGOLAND_ACCOUNT_SECRET_ROTATION_PENDING).filter(|r| !r.is_empty())?;
    let parsed = Jv::parse(&raw)?;
    let Some(Jv::Str(at)) = parsed.get("rotatedAt") else { return None };
    let Some(Jv::Arr(list)) = parsed.get("targets") else { return None };
    let targets: Vec<Vec<u16>> = list.iter().filter_map(|t| filled_str(Some(t)).map(<[u16]>::to_vec)).collect();
    if targets.is_empty() {
        return None;
    }
    Some(Pending { rotated_at: at.clone(), targets })
}

fn save_pending(cx: &Context, p: Option<&Pending>) {
    match p {
        Some(p) => {
            put(cx, &keys::AREGOLAND_ACCOUNT_SECRET_ROTATION_PENDING, &p.text());
        }
        None => remove(cx, &keys::AREGOLAND_ACCOUNT_SECRET_ROTATION_PENDING),
    }
}

/// The head of a received frame: kind, from, to, time — or nothing when a
/// member is missing, the frame is for another device or from this one.
struct Head<'a> {
    kind: &'static str,
    from: &'a [u16],
    rotated_at: &'a [u16],
}

fn head<'a>(frame: &'a Jv, me: &Jv) -> Option<Head<'a>> {
    let from = filled_str(frame.get("from"))?;
    let to = filled_str(frame.get("to"))?;
    let rotated_at = filled_str(frame.get("rotated_at"))?;
    let me = me.as_str()?;
    if to != me || from == me {
        return None;
    }
    let kind = match frame.get("_dsrot") {
        Some(k) if k.is_str("offer") => "offer",
        Some(k) if k.is_str("request") => "request",
        Some(k) if k.is_str("deliver") => "deliver",
        Some(k) if k.is_str("ack") => "ack",
        _ => "other",
    };
    Some(Head { kind, from, rotated_at })
}

/// `a >= b` of two texts, as JavaScript compares them.
fn not_before(a: &[u16], b: &[u16]) -> bool {
    a >= b
}

/// `applied && applied >= rotatedAt` with the guard of this device.
fn held(cx: &Context, at: &[u16]) -> bool {
    rotated_at(cx).is_some_and(|applied| not_before(&u16s(&applied), at))
}

/// `(rec.lineage?.length ?? 0) > 0` of the account key record.
fn has_lineage(rec: &Jv) -> bool {
    match rec.get("lineage") {
        Some(Jv::Arr(a)) => !a.is_empty(),
        Some(Jv::Str(t)) => !t.is_empty(),
        _ => false,
    }
}

pub fn query(rot: &Rotation, cx: &Context, q: Query) -> Result<Value, CoreError> {
    let _ = rot;
    Ok(match q {
        Query::Pending => json!(load_pending(cx).map(|p| p.text())),
        Query::Begin { me, targets } => {
            let mut out: Vec<Vec<u16>> = Vec::new();
            for t in targets.iterate()? {
                if !t.truthy() || t.strict_eq(&me) {
                    continue;
                }
                if let Jv::Str(t) = t {
                    if !out.contains(&t) {
                        out.push(t);
                    }
                }
            }
            let p = Pending { rotated_at: u16s(&iso(cx.clock.now())), targets: out };
            json!(p.text())
        }
        Query::Signed { form, target, issuer, rotated_at, extra } => {
            let (t, i, at) = (js_string(Some(&target)), js_string(Some(&issuer)), js_string(Some(&rotated_at)));
            let x = js_string(extra.as_ref());
            let data = match form.as_str() {
                "offer" => offer_data(&t, &i, &at),
                "request" => request_data(&i, &t, &at, &x),
                "secret" => secret_data(&t, &i, &at, &x),
                other => return Err(CoreError::Format(format!("rotation: no signed form `{other}`"))),
            };
            json!(s(&data).text())
        }
        Query::Frame { kind, from, to, rotated_at, sig, key_fp, eph, sealed } => {
            let mut o = Jv::obj();
            o.set("_dsrot", Jv::s(&kind));
            o.set("from", from);
            o.set("to", to);
            o.set("rotated_at", rotated_at);
            match kind.as_str() {
                "offer" => {
                    o.set("sig", sig.unwrap_or(Jv::Null));
                    // Not signed and not needed: it decides only whether the
                    // target asks again (1843).
                    if let Some(fp) = key_fp.filter(Jv::truthy) {
                        o.set("key_fp", fp);
                    }
                }
                "request" => {
                    o.set("eph", eph.unwrap_or(Jv::Null));
                    o.set("sig", sig.unwrap_or(Jv::Null));
                }
                "deliver" => o.set("sealed", sealed.unwrap_or(Jv::Null)),
                "ack" => {}
                other => return Err(CoreError::Format(format!("rotation: no frame `{other}`"))),
            }
            json!(Jv::Obj(o).text())
        }
        Query::Inner { secret, rotated_at, issuer, sig, account_key } => {
            let mut o = Jv::obj();
            o.set("v", Jv::Num(1.0));
            o.set("secret", secret);
            o.set("rotated_at", rotated_at);
            o.set("issuer", issuer);
            o.set("sig", sig);
            if let Some(rec) = account_key.filter(|r| r.truthy() && has_lineage(r)) {
                o.set("account_key", rec);
            }
            json!(Jv::Obj(o).text())
        }
        Query::Head { frame, me } => match head(&frame, &me) {
            Some(h) => {
                let mut o = Jv::obj();
                o.set("kind", Jv::s(h.kind));
                o.set("from", s(h.from));
                o.set("rotatedAt", s(h.rotated_at));
                json!(Jv::Obj(o).text())
            }
            None => Value::Null,
        },
        Query::Held { rotated_at } => json!(rotated_at.as_str().is_some_and(|at| held(cx, at))),
        Query::OfferSigned { frame, me, issuer } => {
            let Some(h) = head(&frame, &me) else { return Ok(json!(false)) };
            let me = me.as_str().unwrap_or_default();
            json!(verified(issuer.as_ref(), &js_string(frame.get("sig")), &offer_data(me, h.from, h.rotated_at)))
        }
        Query::Request { frame, me, target } => {
            let Some(h) = head(&frame, &me) else { return Ok(Value::Null) };
            let Some(p) = load_pending(cx) else { return Ok(Value::Null) };
            if p.rotated_at != h.rotated_at || !p.targets.iter().any(|t| t == h.from) {
                return Ok(Value::Null);
            }
            let Some(eph) = filled_str(frame.get("eph")) else { return Ok(Value::Null) };
            let me = me.as_str().unwrap_or_default();
            // Nobody gets someone else's one-time key past this.
            if !verified(target.as_ref(), &js_string(frame.get("sig")), &request_data(me, h.from, h.rotated_at, eph)) {
                return Ok(Value::Null);
            }
            json!(s(eph).text())
        }
        Query::Deliver { frame, me, inner, issuer } => {
            let Some(h) = head(&frame, &me) else { return Ok(Value::Null) };
            let Some(inner) = Jv::parse(&inner) else { return Ok(Value::Null) };
            if !inner.truthy() || !matches!(inner.get("v"), Some(Jv::Num(n)) if *n == 1.0) {
                return Ok(Value::Null);
            }
            let Some(secret) = filled_str(inner.get("secret")) else { return Ok(Value::Null) };
            if !matches!(inner.get("rotated_at"), Some(Jv::Str(at)) if at.as_slice() == h.rotated_at) {
                return Ok(Value::Null);
            }
            if !matches!(inner.get("issuer"), Some(Jv::Str(i)) if i.as_slice() == h.from) {
                return Ok(Value::Null);
            }
            let me = me.as_str().unwrap_or_default();
            if !verified(issuer.as_ref(), &js_string(inner.get("sig")), &secret_data(me, h.from, h.rotated_at, secret)) {
                return Ok(Value::Null);
            }
            let mut o = Jv::obj();
            o.set("secret", s(secret));
            if let Some(k) = inner.get("account_key") {
                o.set("accountKey", k.clone());
            }
            json!(Jv::Obj(o).text())
        }
    })
}

pub fn act(rot: &mut Rotation, cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    Ok(match a {
        Action::Save { pending } => {
            let p = match pending.as_ref() {
                None | Some(Jv::Null) => None,
                Some(v) => {
                    let Some(Jv::Str(at)) = v.get("rotatedAt") else { return Err(CoreError::Format("rotation: `rotatedAt` is no text".into())) };
                    let Some(Jv::Arr(list)) = v.get("targets") else { return Err(CoreError::Format("rotation: `targets` is no list".into())) };
                    let targets = list.iter().map(|t| t.as_str().map(<[u16]>::to_vec)).collect::<Option<Vec<_>>>();
                    let Some(targets) = targets else { return Err(CoreError::Format("rotation: a target is no text".into())) };
                    Some(Pending { rotated_at: at.clone(), targets })
                }
            };
            save_pending(cx, p.as_ref());
            (Value::Null, true)
        }
        Action::Nudge { peer } => {
            let Some(peer) = peer.as_str() else { return Ok((Value::Null, false)) };
            let Some(p) = load_pending(cx) else { return Ok((Value::Null, false)) };
            if !p.targets.iter().any(|t| t.as_slice() == peer) {
                return Ok((Value::Null, false));
            }
            let now = cx.clock.now();
            if now - rot.offer_sent_at.get(peer).copied().unwrap_or(0) < OFFER_THROTTLE_MS {
                return Ok((Value::Null, false));
            }
            rot.offer_sent_at.insert(peer.to_vec(), now);
            (json!(s(&p.rotated_at).text()), false)
        }
        Action::Ack { from, rotated_at } => {
            let Some(p) = load_pending(cx) else { return Ok((json!("none"), false)) };
            if rotated_at.as_str() != Some(p.rotated_at.as_slice()) {
                return Ok((json!("none"), false));
            }
            let rest: Vec<Vec<u16>> = p.targets.iter().filter(|t| from.as_str() != Some(t.as_slice())).cloned().collect();
            if rest.is_empty() {
                // The last target took it: the web ends the rotation (the
                // list and the read grace go).
                return Ok((json!("last"), false));
            }
            save_pending(cx, Some(&Pending { rotated_at: p.rotated_at, targets: rest }));
            (json!("rest"), true)
        }
        Action::Keep { allowed } => {
            // Only a list of texts is a yardstick; anything else changes nothing.
            let Jv::Arr(list) = &allowed else { return Ok((json!("none"), false)) };
            let mut ids: Vec<&[u16]> = Vec::with_capacity(list.len());
            for v in list {
                let Jv::Str(id) = v else { return Ok((json!("none"), false)) };
                ids.push(id);
            }
            let Some(p) = load_pending(cx) else { return Ok((json!("none"), false)) };
            let rest: Vec<Vec<u16>> = p.targets.iter().filter(|t| ids.contains(&t.as_slice())).cloned().collect();
            if rest.len() == p.targets.len() {
                return Ok((json!("none"), false));
            }
            if rest.is_empty() {
                return Ok((json!("last"), false));
            }
            save_pending(cx, Some(&Pending { rotated_at: p.rotated_at, targets: rest }));
            (json!("rest"), true)
        }
    })
}
