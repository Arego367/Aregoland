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
//! **Start module** (card 0.134.5): the pairing payload carries the record
//! and the suspension check reads it synchronously.
//!
//! What stays on the web: reading the proof itself and its normalisation
//! (`eudi-recovery.ts`, the readable-secret rules), the change event, the
//! device sync's pot.

use serde_json::{json, Value};

use crate::crypto::{hex, sha256};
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
            other => return Err(format!("proofFp action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

/// The record.
#[derive(Debug, Clone, PartialEq)]
struct Record {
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

/// `/^[0-9a-f]{64}$/`.
fn hex64(v: Option<&Jv>) -> Option<&[u16]> {
    match v {
        Some(Jv::Str(s)) if s.len() == 64 && s.iter().all(|&c| (b'0' as u16..=b'9' as u16).contains(&c) || (b'a' as u16..=b'f' as u16).contains(&c)) => Some(s),
        _ => None,
    }
}

/// TS `parseAccountProofRecord`: a text is read as JSON first.
fn parse(raw: Option<&Jv>) -> Option<Record> {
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
    let fp = hex64(obj.get("fp"))?.to_vec();
    let commit = hex64(obj.get("commit"))?.to_vec();
    let reveals: Vec<Vec<u16>> = match obj.get("reveals") {
        Some(Jv::Arr(list)) => {
            let all: Vec<Vec<u16>> = list.iter().filter_map(|x| hex64(Some(x)).map(<[u16]>::to_vec)).collect();
            all[all.len().saturating_sub(MAX_REVEALS)..].to_vec()
        }
        _ => Vec::new(),
    };
    Some(Record { fp, commit, reveals })
}

/// TS `getAccountProofRecord`: `readLocal` — a refused write on the shelf counts.
fn get(cx: &Context) -> Option<Record> {
    let raw = cx.store.get(&keys::AREGOLAND_ACCOUNT_PROOF_FP).ok().flatten().and_then(|b| String::from_utf8(b).ok())?;
    parse(Some(&Jv::s(&raw)))
}

fn store(cx: &Context, rec: &Record) -> bool {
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
fn may_replace(stored: Option<&Record>, incoming: Option<&Record>) -> bool {
    let Some(incoming) = incoming else { return false };
    let Some(stored) = stored else { return true };
    if incoming.fp == stored.fp {
        return incoming.commit == stored.commit;
    }
    incoming.reveals.iter().any(|r| commit_of(r) == stored.commit)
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
                Some(r) if fp.as_str() == Some(r.fp.as_slice()) => "match",
                Some(_) => "differs",
            };
            json!(v)
        }
        Query::Matches { proof } => {
            let matches = match get(cx) {
                None => true,
                Some(r) => match proof.filter(Jv::truthy) {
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
                if s.fp == incoming.fp && s.reveals.len() >= incoming.reveals.len() {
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
            let Some(stored) = get(cx) else {
                let wrote = store(cx, &Record { fp, commit, reveals: Vec::new() });
                return Ok((json!({ "ret": if wrote { "stored" } else { "kept" }, "wrote": wrote }), wrote));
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
            let wrote = store(cx, &Record { fp, commit, reveals });
            (json!({ "ret": if wrote { "stored" } else { "kept" }, "wrote": wrote }), wrote)
        }
    })
}
