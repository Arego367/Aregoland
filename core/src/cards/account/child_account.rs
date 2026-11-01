//! The child account seen from the guardian side (card 2.5.8; 3642o
//! guardian side part 3c, 3900af), moved into the core from
//! `src/app/lib/child-notice-signing.ts` (a child's notice that matters is
//! signed: the kinds, the canonical form and its domain, the signed payload
//! with its fit, the check of an arriving notice — signed, unsigned or bad —
//! against the known key or a carried key that certifies the child's id),
//! `child-account-anchor.ts` (the request for a child's account anchor and how
//! the server's answer is read), `child-account-sync.ts` (the throttle of the
//! account check and whether the local state is looser than the server's)
//! and `child-profile-sync.ts` (the guard of a reported profile).
//!
//! **Start module** (card 0.134.5), beside the other guardian parts: the
//! relay, the inbox and the account check ask from the start.
//!
//! What stays on the web: signing, `requiresTouchToSign`, the calls to the
//! server, the account truth and the guardian slots (`account-truth.ts`),
//! the children's profiles and their sync pot (card 4, `guardian-children.ts`),
//! the in-flight promise, the events.

use serde_json::{json, Value};

use super::child_consent::certified_and_signed;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

/// The kinds of notice a child signs (`SIGNED_NOTICE_KINDS`).
const SIGNED_NOTICE_KINDS: [&str; 1] = ["child_cloud_service_added"];
const NOTICE_DOMAIN: &str = "aregoland-child-notice:v1:";
const SIG_FIELD: &str = "notice_sig";
const JWK_FIELD: &str = "notice_jwk";
/// `ACCOUNT_SYNC_MIN_GAP_MS` / `ACCOUNT_RECHECK_MIN_GAP_MS`.
pub const ACCOUNT_SYNC_MIN_GAP_MS: f64 = 60_000.0;
pub const ACCOUNT_RECHECK_MIN_GAP_MS: f64 = 5_000.0;

/// The account check's run memory (TS `lastSyncAt`).
#[derive(Debug, Default)]
pub struct Account {
    last_sync: f64,
}

#[derive(Debug, Clone)]
pub enum Query {
    /// TS `SIGNED_NOTICE_KINDS.has(t)`.
    NoticeKind { t: String },
    /// TS `childNoticeSignedData` (`payload` as JSON text).
    NoticeData { payload: String },
    /// The signed payload (`{...payload, notice_sig, notice_jwk}`) and whether it fits one envelope.
    NoticeSigned { payload: String, sig: String, jwk: String },
    /// TS `checkChildNotice`: `signed`, `unsigned` or `bad`; `known` = the key this device knows.
    NoticeCheck { child: String, inner: String, known: Value },
    /// The body of `/child-settings/account-anchor`.
    AnchorBody { guardian: String, child: String, signature: String, timestamp: String, jwk: String, proposed: Option<String> },
    /// How the server's answer is read: `{anchor}` or `{errorCode}`, and the audit word.
    AnchorAnswer { data: Option<String>, child: String },
    /// TS `localLooserThanServer`.
    Looser { server_level: Option<f64>, server_is_child: Option<bool>, local_level: Option<f64>, local_is_child: bool },
    /// TS `adoptReportedChildProfile`'s guard.
    ProfileGuard { child: String, store_key: String, updated_at: Value },
}

#[derive(Debug, Clone)]
pub enum Action {
    /// TS `syncAccountFromServer`'s throttle (the web checks a run in flight first): `true` = go.
    SyncGate { force: bool },
    /// TS `resetAccountSyncThrottle`.
    SyncReset,
}

impl Query {
    pub fn from_value(v: Value) -> Result<Query, String> {
        let (q, mut m) = Members::tagged(v, "q", "child account question")?;
        let out = match q.as_str() {
            "noticeKind" => Query::NoticeKind { t: m.string("t")? },
            "noticeData" => Query::NoticeData { payload: m.string("payload")? },
            "noticeSigned" => Query::NoticeSigned { payload: m.string("payload")?, sig: m.string("sig")?, jwk: m.string("jwk")? },
            "noticeCheck" => Query::NoticeCheck { child: m.string("child")?, inner: m.string("inner")?, known: m.opt_value("known")?.unwrap_or(Value::Null) },
            "anchorBody" => Query::AnchorBody { guardian: m.string("guardian")?, child: m.string("child")?, signature: m.string("signature")?, timestamp: m.string("timestamp")?, jwk: m.string("jwk")?, proposed: m.opt_string("proposed")? },
            "anchorAnswer" => Query::AnchorAnswer { data: m.opt_string("data")?, child: m.string("child")? },
            "looser" => Query::Looser {
                server_level: m.opt_number("serverLevel")?,
                server_is_child: match m.opt_value("serverIsChild")? {
                    None | Some(Value::Null) => None,
                    Some(Value::Bool(b)) => Some(b),
                    Some(_) => return Err("child account: `serverIsChild` is no boolean".into()),
                },
                local_level: m.opt_number("localLevel")?,
                local_is_child: m.bool("localIsChild")?,
            },
            "profileGuard" => Query::ProfileGuard { child: m.string("child")?, store_key: m.string("storeKey")?, updated_at: m.opt_value("updatedAt")?.unwrap_or(Value::Null) },
            other => return Err(format!("child account question: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

impl Action {
    pub fn from_value(v: Value) -> Result<Action, String> {
        let (op, mut m) = Members::tagged(v, "op", "child account action")?;
        let out = match op.as_str() {
            "syncGate" => Action::SyncGate { force: m.bool("force")? },
            "syncReset" => Action::SyncReset,
            other => return Err(format!("child account action: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(out)
    }
}

// ── The signed notice ───────────────────────────────────────────────────────

/// TS `canonical`: keys sorted as JavaScript sorts, the values as `JSON.stringify` writes them.
fn canonical(v: &Jv) -> String {
    match v {
        Jv::Arr(a) => format!("[{}]", a.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Jv::Obj(o) => {
            let mut keys: Vec<&str> = o.keys().collect();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            let parts: Vec<String> = keys.iter().map(|k| format!("{}:{}", Jv::s(k).text(), canonical(o.get(k).unwrap()))).collect();
            format!("{{{}}}", parts.join(","))
        }
        other => other.text(),
    }
}

/// TS `childNoticeSignedData`: the domain, then the payload without its signature fields.
fn notice_data(payload: &Jv) -> String {
    let rest = match payload {
        Jv::Obj(o) => {
            let mut r = o.clone();
            r.remove(SIG_FIELD);
            r.remove(JWK_FIELD);
            Jv::Obj(r)
        }
        Jv::Arr(_) | Jv::Str(_) => Jv::Obj(payload.spread()),
        _ => Jv::Obj(Jv::obj()),
    };
    format!("{NOTICE_DOMAIN}{}", canonical(&rest))
}

fn parse(text: &str, what: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| CoreError::Format(format!("child account: `{what}` is no JSON text")))
}

/// TS `checkChildNotice`.
fn check(child: &str, inner: &Jv, known: &Value) -> &'static str {
    let Some(sig) = inner.get(SIG_FIELD) else { return "unsigned" };
    let Jv::Str(sig) = sig else { return "bad" };
    if sig.is_empty() {
        return "bad";
    }
    let sig = lossy(sig);
    let carried = inner.get(JWK_FIELD).filter(|j| matches!(j, Jv::Obj(_) | Jv::Arr(_))).map(Jv::to_value);
    let data = notice_data(inner);
    // The key this device already knows wins; a carried one only if it certifies the child.
    if known.is_object() {
        let key = crate::formats::account::public_from_jwk(known);
        return if key.is_some_and(|k| crate::formats::account::verify_any_identity_signature(&k, &sig, &data)) { "signed" } else { "bad" };
    }
    match carried {
        Some(c) if certified_and_signed(child, &c, &sig, &data) => "signed",
        _ => "bad",
    }
}

// ── The account anchor ──────────────────────────────────────────────────────

pub fn query(_mem: &Account, cx: &Context, q: Query) -> Result<Value, CoreError> {
    let _ = cx;
    Ok(match q {
        Query::NoticeKind { t } => json!(SIGNED_NOTICE_KINDS.contains(&t.as_str())),
        Query::NoticeData { payload } => json!(notice_data(&parse(&payload, "payload")?)),
        Query::NoticeSigned { payload, sig, jwk } => {
            let mut signed = parse(&payload, "payload")?.spread();
            signed.set(SIG_FIELD, Jv::s(&sig));
            signed.set(JWK_FIELD, parse(&jwk, "jwk")?);
            let text = Jv::Obj(signed).text();
            let fits = super::guardian_relay::fits(Some(&text));
            json!({ "payload": text, "fits": fits })
        }
        Query::NoticeCheck { child, inner, known } => json!(check(&child, &parse(&inner, "inner")?, &known)),
        Query::AnchorBody { guardian, child, signature, timestamp, jwk, proposed } => {
            let mut o = Jv::obj();
            o.set("guardian_id", Jv::s(&guardian));
            o.set("child_id", Jv::s(&child));
            o.set("signature", Jv::s(&signature));
            o.set("timestamp", Jv::s(&timestamp));
            o.set("guardian_public_key_jwk", parse(&jwk, "jwk")?);
            if let Some(p) = proposed {
                o.set("proposed_anchor", Jv::s(&p));
            }
            json!(Jv::Obj(o).text())
        }
        Query::AnchorAnswer { data, child } => {
            let data: Value = data.as_deref().and_then(|d| serde_json::from_str(d).ok()).unwrap_or(Value::Null);
            let anchor = data.get("account_anchor").filter(|a| crate::jsv::jv::Jv::from_value(a).truthy());
            match anchor {
                None => json!({ "errorCode": "no_anchor" }),
                Some(a) => {
                    let fsk = match data.get("fsk_level") {
                        None => 0.0,
                        Some(v) => crate::js::js_number(v),
                    };
                    let fsk = if fsk.is_nan() || fsk == 0.0 { 0.0 } else { fsk };
                    let guardians: Vec<Value> = [data.get("guardian_1"), data.get("guardian_2")].into_iter().flatten().filter(|g| g.as_str().is_some_and(|s| !s.is_empty())).cloned().collect();
                    let minted = data.get("minted").is_some_and(|m| Jv::from_value(m).truthy());
                    json!({
                        "anchor": {
                            "childId": data.get("child_id").filter(|c| !c.is_null()).cloned().unwrap_or(json!(child)),
                            "anchor": a,
                            "fskLevel": crate::jsv::jv::num_value(fsk),
                            "alId": data.get("al_id").filter(|c| !c.is_null()).cloned().unwrap_or(Value::Null),
                            "minted": minted,
                            "serverGuardianIds": guardians,
                        },
                        "action": if minted { "account_anchor_created" } else { "account_anchor_read" },
                    })
                }
            }
        }
        Query::Looser { server_level, server_is_child, local_level, local_is_child } => {
            let (Some(level), Some(is_child)) = (server_level, server_is_child) else { return Ok(json!(true)) };
            let local = local_level.unwrap_or(0.0);
            json!(local > level || (is_child && !local_is_child))
        }
        Query::ProfileGuard { child, store_key, updated_at } => json!(!child.is_empty() && !store_key.is_empty() && Jv::from_value(&updated_at).truthy()),
    })
}

pub fn act(mem: &mut Account, cx: &Context, a: Action) -> Result<(Value, bool), CoreError> {
    let answer = match a {
        Action::SyncGate { force } => {
            let now = cx.clock.now() as f64;
            let gap = now - mem.last_sync;
            let go = if force { gap >= ACCOUNT_RECHECK_MIN_GAP_MS } else { gap >= ACCOUNT_SYNC_MIN_GAP_MS };
            if go {
                mem.last_sync = now;
            }
            json!(go)
        }
        Action::SyncReset => {
            mem.last_sync = 0.0;
            Value::Null
        }
    };
    Ok((answer, false))
}
