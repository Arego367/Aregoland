//! The EUDI recovery vault's fingerprint (card 2, „Der Weg zurück", 685/3301),
//! moved into the core from `recoveryVaultFingerprint` in
//! `src/app/auth/eudi-recovery.ts` (3642o). With it the app tells whether the
//! vault lying at the Nest still matches today's state — important after a
//! rotation of the account secret (685): the old vault still opens then, but
//! yields a secret nothing new can be read with.
//!
//! **The sort (CEO 3642ag, finding 3642ae item 10).** The web sorted the
//! identities with `localeCompare` (locale-dependent) and the guardian ids
//! without it. Here both go by UTF-16 code units, the rule of
//! [`crate::formats::pins::recovery_vault_fingerprint`], which this part uses:
//! one order on every platform and in every locale. For the ids the app makes
//! (lower-case hex) both orders are the same, so no stored fingerprint
//! changes.
//!
//! The vault crosses as JSON TEXT and is read as JavaScript reads the object
//! (`${…}` of a member, `?? ""`, `?.length`).

use serde_json::{json, Value};

use crate::formats::pins::{recovery_vault_fingerprint, RecoveryVault, VaultIdentity};
use crate::js::js_num;
use crate::jsv::jv::{lossy, type_error, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `recoveryVaultFingerprint`; `vault` is `JSON.stringify(vault)`.
    Fingerprint { vault: String },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "recovery question")?;
        let out = match q.as_str() {
            "fingerprint" => Query::Fingerprint { vault: m.string("vault")? },
            other => return Err(format!("recovery question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

/// `${v}` — JavaScript's `String(v)`; `undefined` for a missing member.
fn text(v: Option<&Jv>) -> String {
    match v {
        None => "undefined".into(),
        Some(Jv::Null) => "null".into(),
        Some(Jv::Bool(b)) => b.to_string(),
        Some(Jv::Num(n)) => js_num(*n),
        Some(Jv::Str(s)) => lossy(s),
        Some(Jv::Arr(items)) => items.iter().map(|x| if matches!(x, Jv::Null) { String::new() } else { text(Some(x)) }).collect::<Vec<_>>().join(","),
        Some(Jv::Obj(_)) => "[object Object]".into(),
    }
}

fn fingerprint(vault: &str) -> Result<String, CoreError> {
    let v = Jv::parse(vault).ok_or_else(|| CoreError::Format("recovery: the vault is no JSON".into()))?;
    // `[...vault.guardian_ids].sort()`: a list, its members compared as text.
    let guardian_ids = match v.prop("guardian_ids")? {
        Some(Jv::Arr(items)) => items.iter().map(|g| if matches!(g, Jv::Null) { String::new() } else { text(Some(g)) }).collect(),
        Some(Jv::Str(s)) => crate::jsv::jv::code_points(s).iter().map(|c| lossy(c)).collect(),
        _ => return Err(type_error("vault.guardian_ids is not iterable")),
    };
    // 3301 (F4): the identities count only when there are any — a vault
    // without them keeps the fingerprint it always had (no needless deposit
    // after an update).
    let identities = match v.get("identities") {
        Some(Jv::Arr(items)) if !items.is_empty() => {
            let mut out = Vec::with_capacity(items.len());
            for i in items {
                let jwk = i.prop("recovery_jwk")?.unwrap_or(&Jv::Null);
                let d = match jwk.prop("d")? {
                    None | Some(Jv::Null) => String::new(),
                    some => text(some),
                };
                out.push(VaultIdentity {
                    id: text(i.get("id")),
                    profile_root: text(i.get("profile_root")),
                    account_secret: text(i.get("account_secret")),
                    recovery_jwk: json!({ "d": d }),
                    nickname: String::new(),
                    created_at: String::new(),
                    hidden: i.get("hidden").is_some_and(Jv::truthy),
                });
            }
            Some(out)
        }
        _ => None,
    };
    Ok(recovery_vault_fingerprint(&RecoveryVault {
        eudi_hash: text(v.get("eudi_hash")),
        account_secret: text(v.get("account_secret")),
        guardian_ids,
        created_at: String::new(),
        identities,
    }))
}

pub fn query(_cx: &Context, q: Query) -> Result<Value, CoreError> {
    match q {
        Query::Fingerprint { vault } => Ok(Value::String(fingerprint(&vault)?)),
    }
}
