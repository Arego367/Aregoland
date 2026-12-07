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
//!
//! **The sealed copy's content (5931e).** `copy` builds what a device seals
//! into its recovery copy at our server (`recovery-copy-deposit.ts`), `copyRead`
//! reads an opened one back. Content 2 carries everything the join after
//! „Konto zurückholen" needs, as the Nest vault did:
//!
//! ```text
//! {v:2, account_secret, nest:[urls], profile:"main"|id,
//!  guardian_ids:[ids]          main only — a child account keeps its guardians (876)
//!  account_recovery_jwk:{…}    main only, when the device has one (5713)
//!  identities:[{id, profile_root, account_secret, recovery_jwk, nickname, created_at, hidden}]}
//!                              main: every separated profile (3301 F4);
//!                              a profile's own copy: its own entry
//! ```
//!
//! Keys come out sorted (serde_json), lists sorted by UTF-16 code units, the
//! JWKs cut to `kty crv x y d` — one state, one text, so the deposit memo only
//! changes when the state does. Content 1 (5356ax: secret, nest, profile)
//! still reads, with no guardians and no identities.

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
    /// The sealed copy's content as text, null without a secret (5931e).
    Copy {
        secret: Option<String>,
        nest: Vec<String>,
        /// None = the main profile.
        profile: Option<String>,
        guardians: Vec<String>,
        account_key: Option<Value>,
        identities: Vec<Value>,
    },
    /// An opened copy's content, read back: the text of content 2, or null.
    CopyRead { content: String },
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "recovery question")?;
        let out = match q.as_str() {
            "fingerprint" => Query::Fingerprint { vault: m.string("vault")? },
            "copy" => Query::Copy {
                secret: m.opt_string("secret")?,
                nest: m.opt_strings("nest")?.unwrap_or_default(),
                profile: m.opt_string("profile")?,
                guardians: m.opt_strings("guardians")?.unwrap_or_default(),
                account_key: m.opt_value("accountKey")?.filter(|v| !v.is_null()),
                identities: m.opt_list("identities")?.unwrap_or_default(),
            },
            "copyRead" => Query::CopyRead { content: m.string("content")? },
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

// ── the sealed copy's content (5931e) ───────────────────────────────────────

/// Strings sorted by UTF-16 code units (JavaScript's `sort()`), each once.
fn sorted_unique(items: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut v: Vec<String> = items.into_iter().filter(|s| !s.is_empty()).collect();
    v.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    v.dedup();
    v
}

fn non_empty(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string)
}

/// A private P-256 JWK cut to `kty crv x y d`, or None (`accountRecoveryJwkOf`).
fn private_jwk(v: &Value) -> Option<Value> {
    if v.get("kty")?.as_str()? != "EC" || v.get("crv")?.as_str()? != "P-256" {
        return None;
    }
    let (x, y, d) = (non_empty(v, "x")?, non_empty(v, "y")?, non_empty(v, "d")?);
    Some(json!({ "kty": "EC", "crv": "P-256", "x": x, "y": y, "d": d }))
}

/// One identity as the join needs it, or None when it cannot sign back in.
fn identity(v: &Value) -> Option<Value> {
    let id = non_empty(v, "id")?;
    let root = non_empty(v, "profile_root")?;
    let secret = non_empty(v, "account_secret")?;
    let jwk = private_jwk(v.get("recovery_jwk")?)?;
    let text = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    Some(json!({
        "id": id, "profile_root": root, "account_secret": secret, "recovery_jwk": jwk,
        "nickname": text("nickname"), "created_at": text("created_at"),
        "hidden": v.get("hidden") == Some(&Value::Bool(true)),
    }))
}

/// The identities that can sign back in, one per id, sorted by id.
fn identities(list: &[Value], only: Option<&str>) -> Vec<Value> {
    let mut out: Vec<Value> = list.iter().filter_map(identity).filter(|i| match only { None => true, Some(id) => i["id"] == id }).collect();
    out.sort_by(|a, b| a["id"].as_str().unwrap_or("").encode_utf16().cmp(b["id"].as_str().unwrap_or("").encode_utf16()));
    out.dedup_by(|a, b| a["id"] == b["id"]);
    out
}

fn copy_content(secret: Option<String>, nest: Vec<String>, profile: Option<String>, guardians: Vec<String>, account_key: Option<Value>, list: Vec<Value>) -> Value {
    let Some(secret) = secret.filter(|s| !s.is_empty()) else { return Value::Null };
    let mut o = serde_json::Map::new();
    o.insert("v".into(), json!(2));
    o.insert("account_secret".into(), json!(secret));
    o.insert("nest".into(), json!(sorted_unique(nest)));
    let profile = profile.filter(|p| !p.is_empty() && p != "main");
    match &profile {
        None => {
            // The account's own parts belong only to the main profile's copy.
            o.insert("profile".into(), json!("main"));
            o.insert("guardian_ids".into(), json!(sorted_unique(guardians)));
            if let Some(jwk) = account_key.as_ref().and_then(private_jwk) {
                o.insert("account_recovery_jwk".into(), jwk);
            }
        }
        Some(p) => {
            o.insert("profile".into(), json!(p));
        }
    }
    let ids = identities(&list, profile.as_deref());
    if !ids.is_empty() {
        o.insert("identities".into(), Value::Array(ids));
    }
    Value::String(Value::Object(o).to_string())
}

/// An opened copy read back as content 2, or null for one without a secret
/// or of an unknown content version.
fn copy_read(content: &str) -> Value {
    let Ok(v) = serde_json::from_str::<Value>(content) else { return Value::Null };
    if !matches!(v.get("v").and_then(Value::as_u64), Some(1 | 2)) {
        return Value::Null;
    }
    let strings = |k: &str| -> Vec<String> {
        v.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default()
    };
    let profile = v.get("profile").and_then(Value::as_str).map(str::to_string);
    copy_content(
        non_empty(&v, "account_secret"),
        strings("nest"),
        profile,
        strings("guardian_ids"),
        v.get("account_recovery_jwk").cloned(),
        v.get("identities").and_then(Value::as_array).cloned().unwrap_or_default(),
    )
}

pub fn query(_cx: &Context, q: Query) -> Result<Value, CoreError> {
    match q {
        Query::Fingerprint { vault } => Ok(Value::String(fingerprint(&vault)?)),
        Query::Copy { secret, nest, profile, guardians, account_key, identities } => {
            Ok(copy_content(secret, nest, profile, guardians, account_key, identities))
        }
        Query::CopyRead { content } => Ok(copy_read(&content)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn jwk(d: &str) -> Value {
        json!({ "kty": "EC", "crv": "P-256", "x": "xx", "y": "yy", "d": d, "ext": true, "key_ops": ["sign"] })
    }

    fn ident(id: &str) -> Value {
        json!({ "id": id, "profile_root": format!("root-{id}"), "account_secret": format!("sec-{id}"), "recovery_jwk": jwk(id),
                "nickname": "Nick", "created_at": "2026-12-06T00:00:00.000Z", "hidden": false })
    }

    fn parse(v: Value) -> Value {
        serde_json::from_str(v.as_str().unwrap()).unwrap()
    }

    #[test]
    fn the_main_copy_carries_guardians_account_key_and_every_profile() {
        let out = parse(copy_content(
            Some("S".into()),
            vec!["https://b".into(), "https://a".into(), "https://b".into()],
            None,
            vec!["g2".into(), "g1".into()],
            Some(jwk("acc")),
            vec![ident("p2"), ident("p1"), json!({ "id": "broken" })],
        ));
        assert_eq!(out["v"], 2);
        assert_eq!(out["profile"], "main");
        assert_eq!(out["nest"], json!(["https://a", "https://b"]));
        assert_eq!(out["guardian_ids"], json!(["g1", "g2"]));
        assert_eq!(out["account_recovery_jwk"], json!({ "kty": "EC", "crv": "P-256", "x": "xx", "y": "yy", "d": "acc" }));
        let ids = out["identities"].as_array().unwrap();
        assert_eq!(ids.len(), 2, "an identity that cannot sign back in stays out");
        assert_eq!(ids[0]["id"], "p1");
        assert_eq!(ids[0]["profile_root"], "root-p1");
        assert!(ids[0]["recovery_jwk"].get("key_ops").is_none(), "the key is cut to what signs");
    }

    #[test]
    fn a_profile_copy_carries_only_its_own_entry() {
        let out = parse(copy_content(Some("S".into()), vec![], Some("p2".into()), vec!["g1".into()], Some(jwk("acc")), vec![ident("p1"), ident("p2")]));
        assert_eq!(out["profile"], "p2");
        assert!(out.get("guardian_ids").is_none() && out.get("account_recovery_jwk").is_none(), "the account's parts stay in the main copy");
        let ids = out["identities"].as_array().unwrap();
        assert_eq!(ids.len(), 1);
        assert_eq!(ids[0]["id"], "p2");
    }

    #[test]
    fn nothing_without_a_secret_and_one_state_one_text() {
        assert_eq!(copy_content(None, vec![], None, vec![], None, vec![]), Value::Null);
        assert_eq!(copy_content(Some(String::new()), vec![], None, vec![], None, vec![]), Value::Null);
        let a = copy_content(Some("S".into()), vec!["b".into(), "a".into()], None, vec!["g".into()], None, vec![ident("p2"), ident("p1")]);
        let b = copy_content(Some("S".into()), vec!["a".into(), "b".into()], None, vec!["g".into()], None, vec![ident("p1"), ident("p2")]);
        assert_eq!(a, b);
        assert_eq!(parse(a).get("account_recovery_jwk"), None, "no key, no member");
    }

    #[test]
    fn an_opened_copy_reads_back() {
        let made = copy_content(Some("S".into()), vec!["n".into()], None, vec!["g".into()], Some(jwk("acc")), vec![ident("p1")]);
        assert_eq!(copy_read(made.as_str().unwrap()), made);
        // Content 1 (5356ax) still reads.
        let old = parse(copy_read(r#"{"v":1,"account_secret":"S","nest":["n"],"profile":"main"}"#));
        assert_eq!(old["guardian_ids"], json!([]));
        assert!(old.get("identities").is_none());
        for bad in ["", "{}", r#"{"v":3,"account_secret":"S"}"#, r#"{"v":2,"account_secret":""}"#, "[1]"] {
            assert_eq!(copy_read(bad), Value::Null, "{bad}");
        }
    }
}
