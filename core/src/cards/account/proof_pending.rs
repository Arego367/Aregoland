//! A new recovery key made WITHOUT the old one (5356ag, CEO 5356x option A):
//! the pending successor of the account record (`proof_fp`, form v:2).
//!
//! * The record `aregoland_account_proof_pending` (pot
//!   `account_proof_pending`): `{v:1, fp, pub, kdf, base, by, sig, stop?:
//!   {by, sig}, withdrawn?: {sig}}`. `pub`/`fp`/`kdf` are the new key's public
//!   half as in a v:2 record; `base` is the account fingerprint it was made
//!   against; `by` the device that made it and `sig` that device's signature
//!   over `message("pending", fp, base)`. A stop is an own device's „Nein"
//!   (`message("stop", …)`), a withdrawal the maker's own taking back
//!   (`message("withdraw", …)`).
//! * **The signatures are checked on the web** against the own device roster
//!   (`verifyAnyIdentitySignature`, as the suspension's); the core gets only
//!   records the web let through and keeps the rules.
//! * **Its own 7 days on every device.** `aregoland_account_proof_pending_seen`
//!   (`{fp, at}`, never travels) is set when THIS device first takes or makes
//!   the pending key. It comes into force (`promote`) only when 7 days have
//!   passed since then without a stop or a withdrawal; a backdated record
//!   gains nothing.
//! * **One at a time, and a stop holds.** While a pending key stands, another
//!   one is refused; after a withdrawal a new one may come; after a stop none,
//!   until the account record changes by a signed renewal. A pending key
//!   whose `base` is no longer the account's fingerprint (a signed renewal,
//!   or the key came into force) is stale: it counts as none, its stop with it.
//! * From v:1 the same way (5356x): a device that does not hold the written
//!   proof makes a pending key against the v:1 fingerprint.
//!
//! **Cards module**: nothing at the start asks it; it writes the account
//! record through `proof_fp` when a key comes into force.

use serde_json::{json, Value};

use crate::cards::account::proof_fp::{self, hex64, pub_fp, str_of, RecordV2, Stored};
use crate::crypto::argon2::KdfRecord;
use crate::doors::keys;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// How long a key made without the old one waits on every device.
pub const WAIT_MS: i64 = 7 * 24 * 60 * 60 * 1000;

#[derive(Debug, Clone)]
pub enum Query {
    /// The signed text of a pending key, its stop or its withdrawal.
    Message { kind: String, fp: String, base: String },
    /// The stored record as JSON text, stale or not (what the pot sends).
    Get,
    /// May `incoming` (JSON text) stand in place of the stored one?
    May { incoming: Option<Jv> },
    /// What this device shows: `{state: none|waiting|stopped, …}`.
    State { self_id: String },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// A record from another device: `{ok, wrote}`.
    Take { raw: Option<Jv> },
    /// This device makes a pending key (`pub`, `kdf` as JSON texts): `{ok, wrote, base}`.
    Make { public: Jv, kdf: Jv, base: String, by: String, sig: String },
    /// An own device's „Nein": `{ok, wrote}`.
    Stop { by: String, sig: String },
    /// The maker takes it back: `{ok, wrote}`.
    Withdraw { sig: String },
    /// Comes the pending key into force on this device now? `{promoted, fp}`.
    Promote,
}

fn opt_text(m: &mut Members, k: &str) -> Result<Option<Jv>, String> {
    match m.opt_string(k)? {
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| format!("proofPending: `{k}` is no JSON text")),
        None => Ok(None),
    }
}

fn text(m: &mut Members, k: &str) -> Result<Jv, String> {
    opt_text(m, k)?.ok_or_else(|| format!("proofPending: `{k}` is missing"))
}

fn string(m: &mut Members, k: &str) -> Result<String, String> {
    m.opt_string(k)?.ok_or_else(|| format!("proofPending: `{k}` is missing"))
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "proofPending question")?;
        let out = match q.as_str() {
            "message" => Query::Message { kind: string(&mut m, "kind")?, fp: string(&mut m, "fp")?, base: string(&mut m, "base")? },
            "get" => Query::Get,
            "may" => Query::May { incoming: opt_text(&mut m, "incoming")? },
            "state" => Query::State { self_id: string(&mut m, "selfId")? },
            other => return Err(format!("proofPending question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "proofPending action")?;
        let out = match op.as_str() {
            "take" => Action::Take { raw: opt_text(&mut m, "raw")? },
            "make" => Action::Make {
                public: text(&mut m, "pub")?,
                kdf: text(&mut m, "kdf")?,
                base: string(&mut m, "base")?,
                by: string(&mut m, "by")?,
                sig: string(&mut m, "sig")?,
            },
            "stop" => Action::Stop { by: string(&mut m, "by")?, sig: string(&mut m, "sig")? },
            "withdraw" => Action::Withdraw { sig: string(&mut m, "sig")? },
            "promote" => Action::Promote,
            other => return Err(format!("proofPending action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

/// The signed text: `aregoland/recovery-<kind>/v1|<fp>|<base>`.
pub fn message(kind: &str, fp: &str, base: &str) -> Option<String> {
    matches!(kind, "pending" | "stop" | "withdraw").then(|| format!("aregoland/recovery-{kind}/v1|{fp}|{base}"))
}

#[derive(Debug, Clone, PartialEq)]
struct Pending {
    fp: String,
    public: String,
    kdf: KdfRecord,
    base: String,
    by: String,
    sig: String,
    /// `(by, sig)`
    stop: Option<(String, String)>,
    withdrawn: Option<String>,
}

impl Pending {
    fn text(&self) -> String {
        let mut o = Jv::obj();
        o.set("v", Jv::Num(1.0));
        o.set("fp", Jv::s(&self.fp));
        o.set("pub", Jv::s(&self.public));
        o.set("kdf", Jv::from_value(&serde_json::to_value(&self.kdf).unwrap_or(Value::Null)));
        o.set("base", Jv::s(&self.base));
        o.set("by", Jv::s(&self.by));
        o.set("sig", Jv::s(&self.sig));
        if let Some((by, sig)) = &self.stop {
            let mut s = Jv::obj();
            s.set("by", Jv::s(by));
            s.set("sig", Jv::s(sig));
            o.set("stop", Jv::Obj(s));
        }
        if let Some(sig) = &self.withdrawn {
            let mut w = Jv::obj();
            w.set("sig", Jv::s(sig));
            o.set("withdrawn", Jv::Obj(w));
        }
        Jv::Obj(o).text()
    }

    /// The same key, made the same way (stop and withdrawal aside).
    fn same_key(&self, o: &Pending) -> bool {
        self.fp == o.fp && self.public == o.public && self.kdf == o.kdf && self.base == o.base && self.by == o.by && self.sig == o.sig
    }

    /// Holds `self` all that `o` holds?
    fn covers(&self, o: &Pending) -> bool {
        self.same_key(o) && (o.stop.is_none() || self.stop.is_some()) && (o.withdrawn.is_none() || self.withdrawn.is_some())
    }
}

fn nonempty(v: Option<&Jv>) -> Option<String> {
    str_of(v).filter(|s| !s.is_empty())
}

/// A record as read; a text is read as JSON first.
fn parse(raw: Option<&Jv>) -> Option<Pending> {
    let parsed;
    let obj = match raw {
        Some(Jv::Str(t)) => {
            parsed = Jv::parse(&lossy(t))?;
            &parsed
        }
        Some(v) => v,
        None => return None,
    };
    if !matches!(obj.get("v"), Some(Jv::Num(n)) if *n == 1.0) {
        return None;
    }
    let fp = lossy(hex64(obj.get("fp"))?);
    let public = str_of(obj.get("pub"))?;
    if pub_fp(&public)? != fp {
        return None;
    }
    let kdf: KdfRecord = serde_json::from_value(obj.get("kdf")?.to_value()).ok()?;
    kdf.checked().ok()?;
    let base = lossy(hex64(obj.get("base"))?);
    let by = nonempty(obj.get("by"))?;
    let sig = nonempty(obj.get("sig"))?;
    let stop = match obj.get("stop") {
        None | Some(Jv::Null) => None,
        Some(s) => Some((nonempty(s.get("by"))?, nonempty(s.get("sig"))?)),
    };
    let withdrawn = match obj.get("withdrawn") {
        None | Some(Jv::Null) => None,
        Some(w) => Some(nonempty(w.get("sig"))?),
    };
    Some(Pending { fp, public, kdf, base, by, sig, stop, withdrawn })
}

fn read_key(cx: &Context, key: &crate::doors::LocalKey) -> Option<Jv> {
    let raw = cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())?;
    Jv::parse(&raw)
}

fn stored(cx: &Context) -> Option<Pending> {
    parse(read_key(cx, &keys::AREGOLAND_ACCOUNT_PROOF_PENDING).as_ref())
}

fn save(cx: &Context, p: &Pending) -> bool {
    cx.store.put(&keys::AREGOLAND_ACCOUNT_PROOF_PENDING, p.text().as_bytes()).is_ok()
}

/// `(fp, at)` — when this device first saw a pending key.
fn seen(cx: &Context) -> Option<(String, i64)> {
    let v = read_key(cx, &keys::AREGOLAND_ACCOUNT_PROOF_PENDING_SEEN)?;
    let fp = str_of(v.get("fp"))?;
    match v.get("at") {
        Some(Jv::Num(n)) if n.is_finite() => Some((fp, *n as i64)),
        _ => None,
    }
}

/// Starts this device's 7 days for `fp` unless they already run.
fn mark_seen(cx: &Context, fp: &str) {
    if seen(cx).is_some_and(|(f, _)| f == fp) {
        return;
    }
    let text = json!({ "fp": fp, "at": cx.clock.now() }).to_string();
    let _ = cx.store.put(&keys::AREGOLAND_ACCOUNT_PROOF_PENDING_SEEN, text.as_bytes());
}

/// The account's fingerprint now.
fn account_fp(cx: &Context) -> Option<String> {
    proof_fp::get(cx).map(|s| s.fp())
}

/// The stored pending key if it still belongs to the account record.
fn active(cx: &Context) -> Option<Pending> {
    let base = account_fp(cx)?;
    stored(cx).filter(|p| p.base == base)
}

fn may(cx: &Context, incoming: Option<&Pending>) -> bool {
    let Some(i) = incoming else { return false };
    let Some(base) = account_fp(cx) else { return false };
    if i.base != base || i.fp == base {
        return false;
    }
    match active(cx) {
        None => true,
        Some(s) if s.same_key(i) => i.covers(&s) && !s.covers(i),
        Some(s) => s.stop.is_none() && s.withdrawn.is_some(),
    }
}

fn until(cx: &Context, p: &Pending) -> i64 {
    match seen(cx) {
        Some((f, at)) if f == p.fp => at + WAIT_MS,
        _ => cx.clock.now() + WAIT_MS,
    }
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Message { kind, fp, base } => json!(message(&kind, &fp, &base)),
        Query::Get => json!(stored(cx).map(|p| p.text())),
        Query::May { incoming } => json!(may(cx, parse(incoming.as_ref()).as_ref())),
        Query::State { self_id } => match active(cx) {
            None => json!({ "state": "none" }),
            Some(p) if p.withdrawn.is_some() => json!({ "state": "none" }),
            Some(p) if p.stop.is_some() => json!({ "state": "stopped", "fp": p.fp, "mine": p.by == self_id }),
            Some(p) => json!({ "state": "waiting", "fp": p.fp, "base": p.base, "until": until(cx, &p), "mine": p.by == self_id }),
        },
    })
}

fn done(ok: bool, wrote: bool) -> (Value, bool) {
    (json!({ "ok": ok, "wrote": wrote }), wrote)
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    Ok(match a {
        Action::Take { raw } => {
            let Some(i) = parse(raw.as_ref()) else { return Ok(done(false, false)) };
            if active(cx).is_some_and(|s| s.covers(&i)) {
                return Ok(done(true, false));
            }
            if !may(cx, Some(&i)) {
                return Ok(done(false, false));
            }
            let wrote = save(cx, &i);
            if wrote {
                mark_seen(cx, &i.fp);
            }
            done(wrote, wrote)
        }
        Action::Make { public, kdf, base, by, sig } => {
            let mut rec = Jv::obj();
            rec.set("v", Jv::Num(1.0));
            if let Some(f) = public.as_str().and_then(|p| pub_fp(&lossy(p))) {
                rec.set("fp", Jv::s(&f));
            }
            rec.set("pub", public);
            rec.set("kdf", kdf);
            rec.set("base", Jv::s(&base));
            rec.set("by", Jv::s(&by));
            rec.set("sig", Jv::s(&sig));
            let Some(p) = parse(Some(&Jv::Obj(rec))) else { return Ok(done(false, false)) };
            if !may(cx, Some(&p)) {
                return Ok(done(false, false));
            }
            let wrote = save(cx, &p);
            if wrote {
                mark_seen(cx, &p.fp);
            }
            done(wrote, wrote)
        }
        Action::Stop { by, sig } => {
            let Some(mut p) = active(cx) else { return Ok(done(false, false)) };
            if p.withdrawn.is_some() || by.is_empty() || sig.is_empty() {
                return Ok(done(false, false));
            }
            if p.stop.is_some() {
                return Ok(done(true, false));
            }
            p.stop = Some((by, sig));
            let wrote = save(cx, &p);
            done(wrote, wrote)
        }
        Action::Withdraw { sig } => {
            let Some(mut p) = active(cx) else { return Ok(done(false, false)) };
            if p.stop.is_some() || sig.is_empty() {
                return Ok(done(false, false));
            }
            if p.withdrawn.is_some() {
                return Ok(done(true, false));
            }
            p.withdrawn = Some(sig);
            let wrote = save(cx, &p);
            done(wrote, wrote)
        }
        Action::Promote => {
            let no = (json!({ "promoted": false }), false);
            let Some(p) = active(cx) else { return Ok(no) };
            if p.stop.is_some() || p.withdrawn.is_some() {
                return Ok(no);
            }
            match seen(cx) {
                Some((f, at)) if f == p.fp && cx.clock.now() >= at + WAIT_MS => {}
                _ => return Ok(no),
            }
            let rec = Stored::V2(RecordV2 { fp: p.fp.clone(), public: p.public, kdf: p.kdf, v1: None, links: Vec::new() });
            let wrote = proof_fp::store(cx, &rec);
            (json!({ "promoted": wrote, "fp": p.fp }), wrote)
        }
    })
}
