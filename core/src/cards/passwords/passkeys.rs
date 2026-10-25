//! Passkeys in the vault (card 13 13.11, 597cu; web
//! `src/app/lib/passwords/passkeys.ts`).
//!
//! A passkey belongs to a vault entry and is kept beside the entries under
//! `aregoland_vault_passkeys` (pot `vault_passkey`), each record naming its
//! entry: the site (`rpId`), the account, the credential id, the P-256 private
//! key (JWK) and when and on which device it was made. It travels end-to-end
//! to the own devices and the vault device and lies in the backup with the
//! vault; the web adapter mirrors with what this part answers.
//!
//! A private key is a secret: no answer but the record itself and the list
//! carries it, and no error text names a member's value.

use serde::Serialize;
use serde_json::{json, Value};

use super::rows::{self, is_str, same_id, text_of};
use crate::doors::keys;
use crate::js::iso;
use crate::jsv::jv::{type_error, Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Default)]
pub struct Passkeys;

#[derive(Debug, Clone)]
pub enum PasskeysAction {
    /// `addPasskey(p)`: a passkey made on this device (the Android provider).
    Add { input: Option<String> },
    Remove { id: Option<String> },
    /// `removePasskeysOf(entryId)`: deleting an entry takes its passkeys along.
    RemoveOf { entry_id: Option<String> },
}

#[derive(Debug, Clone)]
pub enum PasskeysQuery {
    List {},
    /// `passkeysOf(entryId, list)` — the stored list when `list` is left out.
    Of { entry_id: Option<String>, list: Option<String> },
    IsPasskey { value: Option<String> },
}

impl PasskeysAction {
    pub fn from_json(v: Value) -> Result<PasskeysAction, String> {
        let (op, mut m) = Members::tagged(v, "op", "passkeys action")?;
        let a = match op.as_str() {
            "add" => PasskeysAction::Add { input: m.opt_string("input")? },
            "remove" => PasskeysAction::Remove { id: m.opt_string("id")? },
            "removeOf" => PasskeysAction::RemoveOf { entry_id: m.opt_string("entryId")? },
            other => return Err(format!("passkeys action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(a)
    }
}

impl PasskeysQuery {
    pub fn from_json(v: Value) -> Result<PasskeysQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "passkeys query")?;
        let q = match q.as_str() {
            "list" => PasskeysQuery::List {},
            "of" => PasskeysQuery::Of { entry_id: m.opt_string("entryId")?, list: m.opt_string("list")? },
            "isPasskey" => PasskeysQuery::IsPasskey { value: m.opt_string("value")? },
            other => return Err(format!("passkeys query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemovedOf {
    /// `removePasskeysOf`'s answer.
    pub ok: bool,
    pub wrote: bool,
    /// The passkeys that are gone (their ids, as JSON text) — the web mirrors
    /// their removal; empty when the store did not take it.
    pub removed_ids: Vec<String>,
}

fn value(t: &Option<String>) -> Result<Option<Jv>, CoreError> {
    rows::value(t, "passkeys")
}

/// `/^[A-Za-z0-9_-]+$/`.
fn b64url(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if !s.is_empty() && s.iter().all(|&u| u < 0x80 && { let c = u as u8; c.is_ascii_alphanumeric() || c == b'_' || c == b'-' }))
}

/// `isVaultPasskey`.
pub fn is_passkey(v: Option<&Jv>) -> bool {
    let Some(Jv::Obj(p)) = v else { return false };
    let key_ok = match p.get("privateKey") {
        Some(k @ Jv::Obj(_)) => {
            k.get("kty").is_some_and(|x| x.is_str("EC"))
                && k.get("crv").is_some_and(|x| x.is_str("P-256"))
                && ["d", "x", "y"].iter().all(|m| is_str(k.get(m)))
        }
        _ => false,
    };
    b64url(p.get("id"))
        && matches!(p.get("entryId"), Some(Jv::Str(s)) if !s.is_empty())
        && matches!(p.get("rpId"), Some(Jv::Str(s)) if s.contains(&u16::from(b'.')))
        && is_str(p.get("userName"))
        && b64url(p.get("userHandle"))
        && key_ok
        && is_str(p.get("createdAt"))
        && is_str(p.get("createdOn"))
        && is_str(p.get("updatedAt"))
}

/// `String.prototype.toLowerCase` (Unicode's full mapping, final sigma
/// included); a lone surrogate stays as it is.
pub fn to_lower(s: &[u16]) -> U16 {
    let mut out = U16::with_capacity(s.len());
    let mut run = String::new();
    let flush = |run: &mut String, out: &mut U16| {
        out.extend(run.to_lowercase().encode_utf16());
        run.clear();
    };
    for c in char::decode_utf16(s.iter().copied()) {
        match c {
            Ok(c) => run.push(c),
            Err(e) => {
                flush(&mut run, &mut out);
                out.push(e.unpaired_surrogate());
            }
        }
    }
    flush(&mut run, &mut out);
    out
}

/// `loadPasskeys`.
pub fn load(cx: &Context) -> Result<Vec<Jv>, CoreError> {
    rows::load(cx, &keys::AREGOLAND_VAULT_PASSKEYS, |p| is_passkey(Some(p)))
}

fn save(cx: &Context, all: &[Jv]) -> bool {
    rows::save(cx, &keys::AREGOLAND_VAULT_PASSKEYS, &Jv::Arr(all.to_vec()))
}

/// `p.entryId === entryId` over any list (`null` in it throws, as `.filter` did).
fn of(list: &[Jv], entry_id: Option<&Jv>) -> Result<Vec<Jv>, CoreError> {
    let mut out = Vec::new();
    for p in list {
        let mine = match (p.prop("entryId")?, entry_id) {
            (Some(a), Some(b)) => a.strict_eq(b),
            (None, None) => true,
            _ => false,
        };
        if mine {
            out.push(p.clone());
        }
    }
    Ok(out)
}

/// `{...p, rpId: p.rpId.toLowerCase(), updatedAt}`: the members as handed in,
/// the site in lower case at its place, the stamp last unless it stood there.
fn record(input: Option<&Jv>, now: Jv) -> Result<Jv, CoreError> {
    let Some(input) = input else { return Err(type_error("Cannot read properties of undefined (reading 'rpId')")) };
    let rp = match input.prop("rpId")? {
        Some(Jv::Str(s)) => to_lower(s),
        None => return Err(type_error("Cannot read properties of undefined (reading 'toLowerCase')")),
        Some(Jv::Null) => return Err(type_error("Cannot read properties of null (reading 'toLowerCase')")),
        Some(_) => return Err(type_error("p.rpId.toLowerCase is not a function")),
    };
    let mut out = input.spread();
    out.set("rpId", Jv::Str(rp));
    out.set("updatedAt", now);
    Ok(Jv::Obj(out))
}

impl Passkeys {
    pub fn read(&self, cx: &Context) -> Result<String, CoreError> {
        Ok(Jv::Arr(load(cx)?).text())
    }

    pub fn query(&self, cx: &Context, q: PasskeysQuery) -> Result<Value, CoreError> {
        Ok(match q {
            PasskeysQuery::List {} => json!({ "text": self.read(cx)? }),
            PasskeysQuery::Of { entry_id, list } => {
                let all = match list {
                    None => load(cx)?,
                    some => rows::list(&some, "passkeys")?,
                };
                json!({ "text": Jv::Arr(of(&all, value(&entry_id)?.as_ref())?).text() })
            }
            PasskeysQuery::IsPasskey { value: v } => json!(is_passkey(value(&v)?.as_ref())),
        })
    }

    /// Runs one writer; `true` in the second place when the store was written.
    pub fn act(&mut self, cx: &Context, a: PasskeysAction) -> Result<(Value, bool), CoreError> {
        match a {
            PasskeysAction::Add { input } => {
                let rec = record(value(&input)?.as_ref(), Jv::s(&iso(cx.clock.now())))?;
                if !is_passkey(Some(&rec)) {
                    return Ok(rows::saved(None, false));
                }
                let id = rec.get("id").cloned();
                let mut all: Vec<Jv> = load(cx)?.into_iter().filter(|x| !same_id(x, id.as_ref())).collect();
                all.push(rec.clone());
                let ok = save(cx, &all);
                Ok(rows::saved(ok.then_some(&rec), true))
            }
            PasskeysAction::Remove { id } => {
                let id = value(&id)?;
                let before = load(cx)?;
                let n = before.len();
                let all: Vec<Jv> = before.into_iter().filter(|p| !same_id(p, id.as_ref())).collect();
                if all.len() == n {
                    return Ok(rows::removed(false, false));
                }
                let ok = save(cx, &all);
                Ok(rows::removed(ok, true))
            }
            PasskeysAction::RemoveOf { entry_id } => {
                let entry_id = value(&entry_id)?;
                let all = load(cx)?;
                let mine = of(&all, entry_id.as_ref())?;
                if mine.is_empty() {
                    return Ok((rows::done(RemovedOf { ok: true, wrote: false, removed_ids: Vec::new() }), false));
                }
                let theirs = |p: &Jv| !matches!((p.get("entryId"), entry_id.as_ref()), (Some(a), Some(b)) if a.strict_eq(b));
                let rest: Vec<Jv> = all.into_iter().filter(|p| theirs(p)).collect();
                let ok = save(cx, &rest);
                let removed_ids = if ok { mine.iter().map(|p| text_of(p.get("id")).as_str().unwrap_or("null").to_string()).collect() } else { Vec::new() };
                Ok((rows::done(RemovedOf { ok, wrote: true, removed_ids }), true))
            }
        }
    }
}
