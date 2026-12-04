//! The account's proof fingerprint on every device (card 2, 2941cq, decision
//! B of 2941cj), moved into the core from `src/app/auth/account-proof-fp.ts`
//! (3642o, card 2 rest part 6, 3996a):
//!
//! * the record `aregoland_account_proof_fp` (`{v:1, fp, commit, reveals}`,
//!   64 lower-case hex digits each, the last 8 reveals) — read from every
//!   shape (the store, the device sync's pot, a pairing anchor), written;
//! * who may replace it: the same fingerprint with the same commit, or a
//!   successor whose reveal opens the stored commit
//!   (`commit = H("aregoland/proof-commit/v1|" + reveal)`,
//!   `reveal = H("aregoland/proof-renew/v1|" + source + "|" + value)`);
//! * this device's own proof adopted (`stored` / `same` / `kept`), a
//!   received record taken, the suspension's verdict and whether the own
//!   proof matches the account's.
//!
//! * form v:2 (5356o, plan 5148w): the recovery key's PUBLIC half `pub`, its
//!   fingerprint `fp = SHA-256("aregoland/recovery-pub/v1" ‖ pub)`, the
//!   Argon2id record `kdf` the key is derived under, the predecessors as
//!   `links` (`{pub, sig}`: each signs its successor's fingerprint with its
//!   private half, `"aregoland/recovery-renew/v2|" + fp`) and `v1`, the
//!   reveal that opened the v:1 commit it replaced. No device holds the key
//!   itself; a successor is taken only when the chain from the stored
//!   fingerprint verifies (or, from v:1, when `v1` opens the stored commit).
//!   A v:1 record never replaces a v:2 one.
//!
//! **Start module** (card 0.134.5): the pairing payload carries the record
//! and the suspension check reads it synchronously.
//!
//! What stays on the web: reading the proof itself and its normalisation
//! (`eudi-recovery.ts`, the readable-secret rules), the change event, the
//! device sync's pot.

use serde_json::{json, Value};

use crate::crypto::argon2::KdfRecord;
use crate::crypto::{b64url_decode, hex, sha256, P256Public};
use crate::formats::recovery_key::renew_message;
use crate::doors::keys;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// How many predecessor reveals a record keeps.
pub const MAX_REVEALS: usize = 8;

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `parseAccountProofRecord(raw)`: the record as JSON text, or `null`.
    Parse { raw: Option<Jv> },
    /// TS `getAccountProofRecord`.
    Get,
    /// TS `mayReplaceAccountProof(stored, incoming)`.
    May { stored: Option<Jv>, incoming: Option<Jv> },
    /// TS `suspensionFingerprintVerdict(fp)`.
    Verdict { fp: Jv },
    /// TS `ownProofMatchesAccount(proof)` — the proof as `{source, value}`, normalised.
    Matches { proof: Option<Jv> },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `storeAccountProofRecord`'s write: `false` when the store refused.
    Store { rec: Jv },
    /// TS `takeIncomingAccountProof(raw)`: `{ok, wrote}`.
    Take { raw: Option<Jv> },
    /// TS `adoptOwnProof(proof, prev)` — both normalised: `{ret, wrote}`.
    Adopt { proof: Jv, prev: Option<Jv> },
    /// TS `adoptRecoveryKey(key, link, prev)` (5356o): a new recovery key's
    /// public half (`pub`, `kdf` as JSON text), the old key's signature over
    /// its fingerprint (`link` `{pub, sig}`, JSON text) and this device's
    /// v:1 proof (normalised) for the step from v:1: `{ret, wrote}`.
    AdoptKey { public: Jv, kdf: Jv, link: Option<Jv>, prev: Option<Jv> },
}

fn opt_text(m: &mut Members, k: &str) -> Result<Option<Jv>, String> {
    match m.opt_string(k)? {
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| format!("proofFp: `{k}` is no JSON text")),
        None => Ok(None),
    }
}

fn text(m: &mut Members, k: &str) -> Result<Jv, String> {
    opt_text(m, k)?.ok_or_else(|| format!("proofFp: `{k}` is missing"))
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "proofFp question")?;
        let out = match q.as_str() {
            "parse" => Query::Parse { raw: opt_text(&mut m, "raw")? },
            "get" => Query::Get,
            "may" => Query::May { stored: opt_text(&mut m, "stored")?, incoming: opt_text(&mut m, "incoming")? },
            "verdict" => Query::Verdict { fp: text(&mut m, "fp")? },
            "matches" => Query::Matches { proof: opt_text(&mut m, "proof")? },
            other => return Err(format!("proofFp question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "proofFp action")?;
        let out = match op.as_str() {
            "store" => Action::Store { rec: text(&mut m, "rec")? },
            "take" => Action::Take { raw: opt_text(&mut m, "raw")? },
            "adopt" => Action::Adopt { proof: text(&mut m, "proof")?, prev: opt_text(&mut m, "prev")? },
            "adoptKey" => Action::AdoptKey {
                public: text(&mut m, "pub")?,
                kdf: text(&mut m, "kdf")?,
                link: opt_text(&mut m, "link")?,
                prev: opt_text(&mut m, "prev")?,
            },
            other => return Err(format!("proofFp action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

/// The record.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Record {
    fp: Vec<u16>,
    commit: Vec<u16>,
    reveals: Vec<Vec<u16>>,
}

impl Record {
    fn text(&self) -> String {
        let mut o = Jv::obj();
        o.set("v", Jv::Num(1.0));
        o.set("fp", Jv::Str(self.fp.clone()));
        o.set("commit", Jv::Str(self.commit.clone()));
        o.set("reveals", Jv::Arr(self.reveals.iter().map(|r| Jv::Str(r.clone())).collect()));
        Jv::Obj(o).text()
    }
}

/// A predecessor key of a v:2 record: its public half and its signature
/// over the next fingerprint.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Link {
    pub(crate) public: String,
    pub(crate) sig: String,
}

/// Form v:2 (5356o).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct RecordV2 {
    pub(crate) fp: String,
    pub(crate) public: String,
    pub(crate) kdf: KdfRecord,
    pub(crate) v1: Option<String>,
    pub(crate) links: Vec<Link>,
}

impl RecordV2 {
    fn text(&self) -> String {
        let mut o = Jv::obj();
        o.set("v", Jv::Num(2.0));
        o.set("fp", Jv::s(&self.fp));
        o.set("pub", Jv::s(&self.public));
        o.set("kdf", Jv::from_value(&serde_json::to_value(&self.kdf).unwrap_or(Value::Null)));
        if let Some(r) = &self.v1 {
            o.set("v1", Jv::s(r));
        }
        let links = self.links.iter().map(|l| {
            let mut x = Jv::obj();
            x.set("pub", Jv::s(&l.public));
            x.set("sig", Jv::s(&l.sig));
            Jv::Obj(x)
        });
        o.set("links", Jv::Arr(links.collect()));
        Jv::Obj(o).text()
    }
}

/// What the store holds: either form.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Stored {
    V1(Record),
    V2(RecordV2),
}

impl Stored {
    pub(crate) fn fp(&self) -> String {
        match self {
            Stored::V1(r) => lossy(&r.fp),
            Stored::V2(r) => r.fp.clone(),
        }
    }

    pub(crate) fn text(&self) -> String {
        match self {
            Stored::V1(r) => r.text(),
            Stored::V2(r) => r.text(),
        }
    }
}

/// The v:2 fingerprint of a raw P-256 public key (base64url), or `None`
/// when it is no point.
pub(crate) fn pub_fp(public: &str) -> Option<String> {
    let raw = b64url_decode(public).ok()?;
    let key = P256Public::from_raw(&raw).ok()?;
    Some(crate::formats::recovery_key::fingerprint_v2(&key))
}

/// Does the chain of `rec` lead from `from_fp` to `rec.fp`, every step
/// signed by the key before it?
fn chain_reaches(rec: &RecordV2, from_fp: &str) -> bool {
    let n = rec.links.len();
    let Some(start) = rec.links.iter().rposition(|l| pub_fp(&l.public).as_deref() == Some(from_fp)) else { return false };
    for j in start..n {
        let link = &rec.links[j];
        let next = if j + 1 < n {
            match pub_fp(&rec.links[j + 1].public) {
                Some(f) => f,
                None => return false,
            }
        } else {
            rec.fp.clone()
        };
        let Ok(raw) = b64url_decode(&link.public) else { return false };
        let Ok(key) = P256Public::from_raw(&raw) else { return false };
        let Ok(sig) = b64url_decode(&link.sig) else { return false };
        if !key.verify(&renew_message(&next), &sig) {
            return false;
        }
    }
    true
}

/// A plain string member.
pub(crate) fn str_of(v: Option<&Jv>) -> Option<String> {
    match v {
        Some(Jv::Str(s)) => Some(lossy(s)),
        _ => None,
    }
}

/// A v:2 record as read: `fp` must be the fingerprint of `pub`, `kdf` one of
/// the two Argon2id sets.
fn parse_v2(obj: &Jv) -> Option<RecordV2> {
    let fp = lossy(hex64(obj.get("fp"))?);
    let public = str_of(obj.get("pub"))?;
    if pub_fp(&public)? != fp {
        return None;
    }
    let kdf: KdfRecord = serde_json::from_value(obj.get("kdf")?.to_value()).ok()?;
    kdf.checked().ok()?;
    let v1 = hex64(obj.get("v1")).map(lossy);
    let links: Vec<Link> = match obj.get("links") {
        Some(Jv::Arr(list)) => list
            .iter()
            .filter_map(|x| Some(Link { public: str_of(x.get("pub"))?, sig: str_of(x.get("sig"))? }))
            .collect(),
        _ => Vec::new(),
    };
    let links = links[links.len().saturating_sub(MAX_REVEALS)..].to_vec();
    Some(RecordV2 { fp, public, kdf, v1, links })
}

/// `/^[0-9a-f]{64}$/`.
pub(crate) fn hex64(v: Option<&Jv>) -> Option<&[u16]> {
    match v {
        Some(Jv::Str(s)) if s.len() == 64 && s.iter().all(|&c| (b'0' as u16..=b'9' as u16).contains(&c) || (b'a' as u16..=b'f' as u16).contains(&c)) => Some(s),
        _ => None,
    }
}

/// TS `parseAccountProofRecord`: a text is read as JSON first; v:1 or v:2.
fn parse(raw: Option<&Jv>) -> Option<Stored> {
    let parsed;
    let obj = match raw {
        Some(Jv::Str(t)) => {
            parsed = Jv::parse(&lossy(t))?;
            &parsed
        }
        Some(v) => v,
        None => return None,
    };
    if matches!(obj.get("v"), Some(Jv::Num(n)) if *n == 2.0) {
        return parse_v2(obj).map(Stored::V2);
    }
    if !matches!(obj.get("v"), Some(Jv::Num(n)) if *n == 1.0) {
        return None;
    }
    let fp = hex64(obj.get("fp"))?.to_vec();
    let commit = hex64(obj.get("commit"))?.to_vec();
    let reveals: Vec<Vec<u16>> = match obj.get("reveals") {
        Some(Jv::Arr(list)) => {
            let all: Vec<Vec<u16>> = list.iter().filter_map(|x| hex64(Some(x)).map(<[u16]>::to_vec)).collect();
            all[all.len().saturating_sub(MAX_REVEALS)..].to_vec()
        }
        _ => Vec::new(),
    };
    Some(Stored::V1(Record { fp, commit, reveals }))
}

/// TS `getAccountProofRecord`: `readLocal` — a refused write on the shelf counts.
pub(crate) fn get(cx: &Context) -> Option<Stored> {
    let raw = cx.store.get(&keys::AREGOLAND_ACCOUNT_PROOF_FP).ok().flatten().and_then(|b| String::from_utf8(b).ok())?;
    parse(Some(&Jv::s(&raw)))
}

pub(crate) fn store(cx: &Context, rec: &Stored) -> bool {
    cx.store.put(&keys::AREGOLAND_ACCOUNT_PROOF_FP, rec.text().as_bytes()).is_ok()
}

fn sha256_hex(text: &str) -> Vec<u16> {
    hex(&sha256(&[text.as_bytes()])).encode_utf16().collect()
}

/// `{source, value}` of a proof (the value already normalised by the web).
fn proof_parts(p: &Jv) -> (String, String) {
    let part = |k: &str| match p.get(k) {
        Some(Jv::Str(s)) => lossy(s),
        Some(Jv::Num(n)) => crate::js::js_num(*n),
        Some(Jv::Bool(b)) => b.to_string(),
        Some(Jv::Null) => "null".into(),
        None => "undefined".into(),
        Some(_) => "[object Object]".into(),
    };
    (part("source"), part("value"))
}

/// TS `eudiProofFingerprint`: H(source | value).
fn fingerprint(p: &Jv) -> Vec<u16> {
    let (source, value) = proof_parts(p);
    sha256_hex(&format!("{source}|{value}"))
}

/// The inner value a successor reveals. Own domain, never the fingerprint.
fn reveal(p: &Jv) -> Vec<u16> {
    let (source, value) = proof_parts(p);
    sha256_hex(&format!("aregoland/proof-renew/v1|{source}|{value}"))
}

fn commit_of(reveal: &[u16]) -> Vec<u16> {
    sha256_hex(&format!("aregoland/proof-commit/v1|{}", lossy(reveal)))
}

/// TS `mayReplaceAccountProof`.
fn may_replace(stored: Option<&Stored>, incoming: Option<&Stored>) -> bool {
    let Some(incoming) = incoming else { return false };
    let Some(stored) = stored else { return true };
    match (stored, incoming) {
        (Stored::V1(stored), Stored::V1(incoming)) => {
            if incoming.fp == stored.fp {
                return incoming.commit == stored.commit;
            }
            incoming.reveals.iter().any(|r| commit_of(r) == stored.commit)
        }
        // Never back from the key to the written-down proof.
        (Stored::V2(_), Stored::V1(_)) => false,
        (Stored::V1(stored), Stored::V2(incoming)) => {
            incoming.v1.as_ref().is_some_and(|r| commit_of(&r.encode_utf16().collect::<Vec<u16>>()) == stored.commit)
        }
        (Stored::V2(stored), Stored::V2(incoming)) => {
            if incoming.fp == stored.fp {
                return incoming.kdf == stored.kdf;
            }
            chain_reaches(incoming, &stored.fp)
        }
    }
}

/// Holds `stored` the same record as `incoming`, or more of its history?
fn holds_as_much(stored: &Stored, incoming: &Stored) -> bool {
    match (stored, incoming) {
        (Stored::V1(s), Stored::V1(i)) => s.fp == i.fp && s.reveals.len() >= i.reveals.len(),
        (Stored::V2(s), Stored::V2(i)) => s.fp == i.fp && s.kdf == i.kdf && s.links.len() >= i.links.len(),
        _ => false,
    }
}

/// `${v}` of a value the record reader let through.
fn template(v: &Jv) -> String {
    match v {
        Jv::Str(s) => lossy(s),
        Jv::Num(n) => crate::js::js_num(*n),
        Jv::Bool(b) => b.to_string(),
        Jv::Null => "null".into(),
        Jv::Arr(items) => items.iter().map(|x| if matches!(x, Jv::Null) { String::new() } else { template(x) }).collect::<Vec<_>>().join(","),
        Jv::Obj(_) => "[object Object]".into(),
    }
}

/// TS `mayReplaceAccountProof` over the values as handed in (records the
/// web read before; their members are compared with `===`).
fn may_replace_values(stored: Option<&Jv>, incoming: Option<&Jv>) -> Result<bool, CoreError> {
    let Some(incoming) = incoming.filter(|v| v.truthy()) else { return Ok(false) };
    let Some(stored) = stored.filter(|v| v.truthy()) else { return Ok(true) };
    let v2 = |v: &Jv| matches!(v.get("v"), Some(Jv::Num(n)) if *n == 2.0);
    if v2(incoming) || v2(stored) {
        // 5356o: the key form is read in full (its chain is checked).
        return Ok(may_replace(parse(Some(stored)).as_ref(), parse(Some(incoming)).as_ref()));
    }
    let same = |a: Option<&Jv>, b: Option<&Jv>| match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.strict_eq(y),
        _ => false,
    };
    if same(incoming.get("fp"), stored.get("fp")) {
        return Ok(same(incoming.get("commit"), stored.get("commit")));
    }
    let reveals = match incoming.get("reveals") {
        Some(r) => r.iterate()?,
        None => return Err(crate::jsv::jv::type_error("incoming.reveals is not iterable")),
    };
    let commit = stored.get("commit");
    Ok(reveals.iter().any(|r| matches!(commit, Some(Jv::Str(c)) if *c == commit_of(&template(r).encode_utf16().collect::<Vec<u16>>()))))
}

pub fn query(cx: &Context, q: Query) -> Result<Value, CoreError> {
    Ok(match q {
        Query::Parse { raw } => json!(parse(raw.as_ref()).map(|r| r.text())),
        Query::Get => json!(get(cx).map(|r| r.text())),
        Query::May { stored, incoming } => json!(may_replace_values(stored.as_ref(), incoming.as_ref())?),
        Query::Verdict { fp } => {
            let v = match get(cx) {
                None => "missing",
                Some(r) if fp.as_str().map(lossy) == Some(r.fp()) => "match",
                Some(_) => "differs",
            };
            json!(v)
        }
        Query::Matches { proof } => {
            let matches = match get(cx) {
                None => true,
                // A written-down proof is never the key's (5356o).
                Some(Stored::V2(_)) => false,
                Some(Stored::V1(r)) => match proof.filter(Jv::truthy) {
                    None => false,
                    Some(p) => fingerprint(&p) == r.fp,
                },
            };
            json!(matches)
        }
    })
}

pub fn act(cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    Ok(match a {
        Action::Store { rec } => {
            let wrote = cx.store.put(&keys::AREGOLAND_ACCOUNT_PROOF_FP, rec.text().as_bytes()).is_ok();
            (json!(wrote), wrote)
        }
        Action::Take { raw } => {
            let Some(incoming) = parse(raw.as_ref()) else { return Ok((json!({ "ok": false, "wrote": false }), false)) };
            let stored = get(cx);
            if let Some(s) = &stored {
                if holds_as_much(s, &incoming) {
                    return Ok((json!({ "ok": true, "wrote": false }), false));
                }
            }
            if !may_replace(stored.as_ref(), Some(&incoming)) {
                return Ok((json!({ "ok": false, "wrote": false }), false));
            }
            let wrote = store(cx, &incoming);
            (json!({ "ok": wrote, "wrote": wrote }), wrote)
        }
        Action::Adopt { proof, prev } => {
            let (_, value) = proof_parts(&proof);
            let kept = (json!({ "ret": "kept", "wrote": false }), false);
            if value.is_empty() || !matches!(proof.get("value"), Some(Jv::Str(_))) {
                return Ok(kept);
            }
            let fp = fingerprint(&proof);
            let commit = commit_of(&reveal(&proof));
            let stored = match get(cx) {
                None => {
                    let wrote = store(cx, &Stored::V1(Record { fp, commit, reveals: Vec::new() }));
                    return Ok((json!({ "ret": if wrote { "stored" } else { "kept" }, "wrote": wrote }), wrote));
                }
                // The account has a recovery key: a written-down proof stays aside.
                Some(Stored::V2(_)) => return Ok(kept),
                Some(Stored::V1(r)) => r,
            };
            if stored.fp == fp {
                return Ok((json!({ "ret": "same", "wrote": false }), false));
            }
            let Some(prev) = prev.filter(Jv::truthy) else { return Ok(kept) };
            let prev_reveal = reveal(&prev);
            if commit_of(&prev_reveal) != stored.commit {
                return Ok(kept);
            }
            let mut reveals = stored.reveals;
            reveals.push(prev_reveal);
            let reveals = reveals[reveals.len().saturating_sub(MAX_REVEALS)..].to_vec();
            let wrote = store(cx, &Stored::V1(Record { fp, commit, reveals }));
            (json!({ "ret": if wrote { "stored" } else { "kept" }, "wrote": wrote }), wrote)
        }
        Action::AdoptKey { public, kdf, link, prev } => {
            let kept = (json!({ "ret": "kept", "wrote": false }), false);
            let mut rec = Jv::obj();
            rec.set("v", Jv::Num(2.0));
            rec.set("pub", public.clone());
            rec.set("kdf", kdf);
            if let Some(f) = public.as_str().and_then(|p| pub_fp(&lossy(p))) {
                rec.set("fp", Jv::s(&f));
            }
            let Some(mut rec) = parse_v2(&Jv::Obj(rec)) else { return Ok(kept) };
            let stored = get(cx);
            match &stored {
                None => {}
                Some(Stored::V2(s)) => {
                    if s.fp == rec.fp {
                        let same = s.kdf == rec.kdf;
                        return Ok((json!({ "ret": if same { "same" } else { "kept" }, "wrote": false }), false));
                    }
                    rec.v1 = s.v1.clone();
                    rec.links = s.links.clone();
                    let link = link.as_ref().and_then(|l| Some(Link { public: str_of(l.get("pub"))?, sig: str_of(l.get("sig"))? }));
                    let Some(link) = link else { return Ok(kept) };
                    rec.links.push(link);
                    rec.links = rec.links[rec.links.len().saturating_sub(MAX_REVEALS)..].to_vec();
                }
                Some(Stored::V1(s)) => {
                    if let Some(p) = prev.filter(Jv::truthy) {
                        let r = reveal(&p);
                        if commit_of(&r) == s.commit {
                            rec.v1 = Some(lossy(&r));
                        }
                    }
                }
            }
            let rec = Stored::V2(rec);
            if !may_replace(stored.as_ref(), Some(&rec)) {
                return Ok(kept);
            }
            let wrote = store(cx, &rec);
            (json!({ "ret": if wrote { "stored" } else { "kept" }, "wrote": wrote }), wrote)
        }
    })
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::crypto::argon2::{KdfRecord, DEFAULT, FALLBACK};
    use crate::crypto::{b64url, P256Secret};
    use crate::formats::recovery_key::fingerprint_v2;
    use crate::store::MemoryStore;
    use crate::viewmodel::{Changes, Clock};
    use crate::world::World;

    fn cx() -> Context {
        Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) }
    }

    fn ask(cx: &Context, q: Value) -> Value {
        query(cx, Query::from_value(q).unwrap()).unwrap()
    }

    fn act_on(cx: &Context, a: Value) -> Value {
        act(cx, Action::from_value(a).unwrap()).unwrap().0
    }

    struct Key {
        secret: P256Secret,
        kdf: KdfRecord,
    }

    impl Key {
        fn new() -> Key {
            Key { secret: P256Secret::generate().unwrap(), kdf: KdfRecord::fresh(DEFAULT).unwrap() }
        }
        fn public(&self) -> String {
            b64url(&self.secret.public().raw())
        }
        fn fp(&self) -> String {
            fingerprint_v2(&self.secret.public())
        }
        /// This key signing `next` as its successor.
        fn link_to(&self, next: &Key) -> Value {
            json!({ "pub": self.public(), "sig": b64url(&self.secret.sign(&renew_message(&next.fp()))) })
        }
    }

    fn adopt_key(cx: &Context, key: &Key, link: Option<Value>, prev: Option<Value>) -> String {
        let mut a = json!({
            "op": "adoptKey",
            "pub": json!(key.public()).to_string(),
            "kdf": serde_json::to_string(&key.kdf).unwrap(),
        });
        if let Some(l) = link {
            a["link"] = json!(l.to_string());
        }
        if let Some(p) = prev {
            a["prev"] = json!(p.to_string());
        }
        act_on(cx, a)["ret"].as_str().unwrap().to_string()
    }

    fn stored(cx: &Context) -> Value {
        serde_json::from_str(ask(cx, json!({ "q": "get" })).as_str().unwrap()).unwrap()
    }

    fn take(cx: &Context, rec: &Value) -> bool {
        act_on(cx, json!({ "op": "take", "raw": json!(rec.to_string()).to_string() }))["ok"].as_bool().unwrap()
    }

    const PROOF: &str = r#"{"source":"self","value":"ABCDEFGHJKMNPQRSTVWXYZ23"}"#;

    #[test]
    fn a_first_key_is_stored_and_read_back() {
        let cx = cx();
        let k = Key::new();
        assert_eq!(adopt_key(&cx, &k, None, None), "stored");
        let rec = stored(&cx);
        assert_eq!(rec["v"], 2);
        assert_eq!(rec["fp"], k.fp());
        assert_eq!(rec["pub"], k.public());
        assert_eq!(rec["links"], json!([]));
        assert_eq!(ask(&cx, json!({ "q": "verdict", "fp": json!(k.fp()).to_string() })), "match");
        assert_eq!(ask(&cx, json!({ "q": "verdict", "fp": json!("0".repeat(64)).to_string() })), "differs");
        assert_eq!(adopt_key(&cx, &k, None, None), "same");
        // The written-down proof is never the key's.
        assert_eq!(ask(&cx, json!({ "q": "matches", "proof": PROOF })), false);
    }

    #[test]
    fn a_record_must_hold_together() {
        let k = Key::new();
        let good = json!({ "v": 2, "fp": k.fp(), "pub": k.public(), "kdf": k.kdf, "links": [] });
        let parse_ok = |v: &Value| !ask(&cx(), json!({ "q": "parse", "raw": json!(v.to_string()).to_string() })).is_null();
        assert!(parse_ok(&good));
        let mut wrong_fp = good.clone();
        wrong_fp["fp"] = json!("ab".repeat(32));
        assert!(!parse_ok(&wrong_fp));
        let mut weak = good.clone();
        weak["kdf"]["m"] = json!(1024);
        assert!(!parse_ok(&weak));
        let mut no_point = good.clone();
        no_point["pub"] = json!(b64url(&[4u8; 65]));
        assert!(!parse_ok(&no_point));
    }

    #[test]
    fn a_new_key_needs_the_old_ones_signature() {
        let cx = cx();
        let (a, b, c) = (Key::new(), Key::new(), Key::new());
        assert_eq!(adopt_key(&cx, &a, None, None), "stored");
        // No signature, or one by a key that is not the account's: kept.
        assert_eq!(adopt_key(&cx, &b, None, None), "kept");
        assert_eq!(adopt_key(&cx, &b, Some(c.link_to(&b)), None), "kept");
        // A signature over another successor: kept.
        assert_eq!(adopt_key(&cx, &b, Some(a.link_to(&c)), None), "kept");
        assert_eq!(stored(&cx)["fp"], a.fp());
        assert_eq!(adopt_key(&cx, &b, Some(a.link_to(&b)), None), "stored");
        assert_eq!(stored(&cx)["fp"], b.fp());
        assert_eq!(stored(&cx)["links"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn a_device_that_slept_follows_the_chain() {
        let (a, b, c) = (Key::new(), Key::new(), Key::new());
        let issuer = cx();
        adopt_key(&issuer, &a, None, None);
        adopt_key(&issuer, &b, Some(a.link_to(&b)), None);
        adopt_key(&issuer, &c, Some(b.link_to(&c)), None);
        let rec = stored(&issuer);
        let sleeper = cx();
        adopt_key(&sleeper, &a, None, None);
        assert!(take(&sleeper, &rec));
        assert_eq!(stored(&sleeper)["fp"], c.fp());
        // A record whose chain does not start at the stored key is refused.
        let other = cx();
        let x = Key::new();
        adopt_key(&other, &x, None, None);
        assert!(!take(&other, &rec));
        // A forged last step (signature of another key) is refused.
        let mut forged = rec.clone();
        forged["links"][1]["sig"] = a.link_to(&c)["sig"].clone();
        let sleeper2 = cx();
        adopt_key(&sleeper2, &a, None, None);
        assert!(!take(&sleeper2, &forged));
        // The same record again changes nothing.
        assert!(take(&sleeper, &rec));
    }

    #[test]
    fn same_fingerprint_with_another_record_is_refused() {
        let cx = cx();
        let k = Key::new();
        adopt_key(&cx, &k, None, None);
        let other = json!({ "v": 2, "fp": k.fp(), "pub": k.public(), "kdf": KdfRecord::fresh(FALLBACK).unwrap(), "links": [] });
        assert!(!take(&cx, &other));
    }

    #[test]
    fn the_step_from_v1_reveals_the_old_commit() {
        // The device that holds the written-down proof.
        let holder = cx();
        assert_eq!(act_on(&holder, json!({ "op": "adopt", "proof": PROOF }))["ret"], "stored");
        let v1 = stored(&holder);
        // Another device that only holds the v:1 record.
        let other = cx();
        assert!(take(&other, &v1));
        let k = Key::new();
        // Without the proof the key does not replace the record.
        assert_eq!(adopt_key(&holder, &k, None, None), "kept");
        let wrong = serde_json::from_str::<Value>(PROOF).map(|mut p| {
            p["value"] = json!("ZZZZZZZZZZZZZZZZZZZZZZZZ");
            p
        });
        assert_eq!(adopt_key(&holder, &k, None, Some(wrong.unwrap())), "kept");
        assert_eq!(adopt_key(&holder, &k, None, Some(serde_json::from_str(PROOF).unwrap())), "stored");
        let v2 = stored(&holder);
        assert_eq!(v2["v"], 2);
        assert!(v2["v1"].is_string());
        assert!(take(&other, &v2));
        assert_eq!(stored(&other)["fp"], k.fp());
        // Without `v1` the step is refused.
        let mut bare = v2.clone();
        bare.as_object_mut().unwrap().remove("v1");
        let third = cx();
        assert!(take(&third, &v1));
        assert!(!take(&third, &bare));
        // The `v1` reveal rides along a later renewal.
        let k2 = Key::new();
        assert_eq!(adopt_key(&holder, &k2, Some(k.link_to(&k2)), None), "stored");
        assert!(take(&third, &stored(&holder)));
    }

    #[test]
    fn never_back_to_v1() {
        let cx = cx();
        let k = Key::new();
        adopt_key(&cx, &k, None, None);
        assert_eq!(act_on(&cx, json!({ "op": "adopt", "proof": PROOF }))["ret"], "kept");
        let v1 = {
            let c = super::tests::cx();
            act_on(&c, json!({ "op": "adopt", "proof": PROOF }));
            stored(&c)
        };
        assert!(!take(&cx, &v1));
        assert_eq!(stored(&cx)["fp"], k.fp());
        let may = ask(&cx, json!({ "q": "may", "stored": stored(&cx).to_string(), "incoming": v1.to_string() }));
        assert_eq!(may, false);
    }

    #[test]
    fn may_reads_v2_in_full() {
        let (a, b) = (Key::new(), Key::new());
        let c = cx();
        adopt_key(&c, &a, None, None);
        let ra = stored(&c);
        adopt_key(&c, &b, Some(a.link_to(&b)), None);
        let rb = stored(&c);
        let may = |s: &Value, i: &Value| ask(&cx(), json!({ "q": "may", "stored": s.to_string(), "incoming": i.to_string() }));
        assert_eq!(may(&ra, &rb), true);
        assert_eq!(may(&rb, &ra), false);
    }
}
