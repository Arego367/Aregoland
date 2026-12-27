//! The Google Drive login of the user cloud by RFC 7636 (PKCE) — its local
//! rules (524a A4, 2949h; TS `src/app/lib/cloud-oauth-pkce.ts`). The device
//! talks to Google itself: no client secret, no server; the tokens live in the
//! cloud index (`providerAccountRef`, id `account:<uuid>`, `config.pkce`) and
//! travel only to the own devices.
//!
//! ```text
//! code_verifier  = 64 characters of [A-Za-z0-9-._~] (random byte mod 66)
//! code_challenge = base64url(SHA-256(utf8(code_verifier)))         (S256)
//! state          = base64url(16 random bytes)
//! aregoland.cloudOAuthPkce.pending.v1 = JSON { state, provider, label, owner, redirectUri,
//!                                              clientId, codeVerifier, createdAt }   (15 minutes, single use)
//! ```
//!
//! The pending login carries the secret verifier: it is taken only by its own
//! `state` (another tab's return leaves it), once, and an older one than 15
//! minutes is dropped, never returned. The token exchange, the refresh and
//! the revocation at Google are the web's network work; the core keeps the
//! account records, and says when a token must be refreshed (5 minutes
//! before it expires). The redirect address is checked on the platform's URL
//! parse (as `provider_url.rs`).

use crate::crypto;
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::transport::sync::json::iso;
use crate::viewmodel::{Context, CoreError};

use super::index::Pots;
use super::provider_url::Parts;

const VERIFIER_UNRESERVED: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
const AUTHORIZE_BASE: &str = "https://accounts.google.com/o/oauth2/v2/auth";
/// How long a started Google login may take (2949h).
pub const PENDING_TTL_MS: f64 = 15.0 * 60.0 * 1000.0;
/// A token is refreshed this long before it expires.
const SKEW_MS: f64 = 5.0 * 60.0 * 1000.0;
const KIND: &str = "providerAccountRef";
const PREFIX: &str = "account:";

fn rand_err(e: crypto::CryptoError) -> CoreError {
    CoreError::Format(format!("cloud pkce: no randomness ({e})"))
}

/// `generateCodeVerifier`.
pub fn verifier() -> Result<String, CoreError> {
    let raw: [u8; 64] = crypto::random().map_err(rand_err)?;
    Ok(raw.iter().map(|b| VERIFIER_UNRESERVED[usize::from(*b) % VERIFIER_UNRESERVED.len()] as char).collect())
}

/// `deriveCodeChallenge` (S256).
pub fn challenge(verifier: &str) -> String {
    crypto::b64url(&crypto::sha256(&[verifier.as_bytes()]))
}

/// `generateState`.
pub fn state() -> Result<String, CoreError> {
    let raw: [u8; 16] = crypto::random().map_err(rand_err)?;
    Ok(crypto::b64url(&raw))
}

/// `URLSearchParams.toString()` for one name or value.
fn form(s: &str, out: &mut String) {
    for b in s.bytes() {
        match b {
            b' ' => out.push('+'),
            b'*' | b'-' | b'.' | b'_' => out.push(b as char),
            _ if b.is_ascii_alphanumeric() => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
}

/// `buildGoogleAuthorizeUrl` (response_type=code, S256, offline, consent).
pub fn authorize_url(client_id: &str, redirect_uri: &str, state: &str, challenge: &str, scope: &str) -> String {
    let pairs = [
        ("client_id", client_id),
        ("response_type", "code"),
        ("redirect_uri", redirect_uri),
        ("scope", scope),
        ("code_challenge", challenge),
        ("code_challenge_method", "S256"),
        ("access_type", "offline"),
        ("prompt", "consent"),
        ("state", state),
    ];
    let mut out = format!("{AUTHORIZE_BASE}?");
    for (i, (k, v)) in pairs.iter().enumerate() {
        if i > 0 {
            out.push('&');
        }
        form(k, &mut out);
        out.push('=');
        form(v, &mut out);
    }
    out
}

/// `isGoogleRedirectOriginUsable`: Google sends the login back only to https
/// (plain http only to localhost while developing).
pub fn redirect_usable(parts: Option<&Parts>) -> bool {
    let Some(p) = parts else { return false };
    p.protocol == "https:" || (p.protocol == "http:" && (p.hostname == "localhost" || p.hostname == "127.0.0.1"))
}

// ── the pending login ───────────────────────────────────────────────────────

/// `rememberPendingPkce` (a refused write is the web's shelf).
pub fn remember(cx: &Context, pending_text: &str) {
    let _ = cx.store.put(&keys::AREGOLAND_CLOUDOAUTHPKCE_PENDING_V1, pending_text.as_bytes());
}

/// The pending login, with a refused write waiting on the shelf (6916: past
/// it, a sign-in begun on a full store found nothing when it came back).
fn raw(cx: &Context) -> Option<Vec<u8>> {
    cx.store.get(&keys::AREGOLAND_CLOUDOAUTHPKCE_PENDING_V1).ok().flatten()
}

/// `readPendingPkce`: nothing or no JSON = none.
pub fn read(cx: &Context) -> Option<Jv> {
    let b = raw(cx)?;
    if b.is_empty() {
        return None;
    }
    Jv::parse(&String::from_utf8_lossy(&b))
}

/// `clearPendingPkce`.
pub fn clear(cx: &Context) {
    let _ = cx.store.remove(&keys::AREGOLAND_CLOUDOAUTHPKCE_PENDING_V1);
}

/// `consumePendingPkce`: the pending login of this `state`, once; a wrong
/// state leaves it, an expired or unreadable one is removed and not given.
pub fn consume(cx: &Context, state: &str, now: f64) -> Option<Jv> {
    let parsed = read(cx).filter(Jv::truthy);
    let Some(parsed) = parsed else {
        if raw(cx).is_some() {
            clear(cx);
        }
        return None;
    };
    if !parsed.get("state").is_some_and(|s| s.is_str(state)) {
        return None;
    }
    clear(cx);
    match parsed.get("createdAt") {
        Some(Jv::Num(at)) if now - at <= PENDING_TTL_MS => Some(parsed),
        _ => None,
    }
}

/// Is the pending login the one of this `state`? (Read, nothing changed.)
pub fn pending_is(cx: &Context, state: &str) -> bool {
    read(cx).filter(Jv::truthy).is_some_and(|p| p.get("state").is_some_and(|s| s.is_str(state)))
}

// ── the PKCE accounts in the index ──────────────────────────────────────────

fn find(cx: &Context, id: &str) -> Result<Option<Jv>, CoreError> {
    Pots::new(cx).record(KIND, Some(&Jv::s(id)))
}

fn spread_set(rec: &Jv, members: Vec<(&str, Jv)>) -> Jv {
    let mut out = rec.spread();
    for (k, v) in members {
        out.set(k, v);
    }
    Jv::Obj(out)
}

/// A saved index record and the window events of the save.
pub struct Saved {
    pub record: Jv,
    pub events: Vec<&'static str>,
}

fn save(cx: &Context, rec: Jv) -> Result<Saved, CoreError> {
    let mut pots = Pots::new(cx);
    pots.save(KIND, &rec)?;
    Ok(Saved { record: rec, events: pots.events })
}

/// `saveLocalPkceAccount`: a new Google account after a working exchange
/// (that is a passed test). `tokens` = `{refresh_token, access_token, expires_at}`.
pub fn add(cx: &Context, uuid: &str, label: &Jv, tokens: &Jv, client_id: &str, scope: &str) -> Result<Saved, CoreError> {
    let now = cx.clock.now();
    let at = iso(now);
    let mut config = Jv::obj();
    config.set("pkce", Jv::Bool(true));
    config.set("clientId", Jv::s(client_id));
    for k in ["refresh_token", "access_token", "expires_at"] {
        if let Some(v) = tokens.get(k) {
            config.set(k, v.clone());
        }
    }
    config.set("scope", Jv::s(scope));
    let mut rec = Jv::obj();
    rec.set("id", Jv::s(&format!("{PREFIX}{uuid}")));
    rec.set("updatedAt", Jv::s(&at));
    rec.set("provider", Jv::s("google-drive"));
    rec.set("label", label.clone());
    rec.set("config", Jv::Obj(config));
    rec.set("lastTestAt", Jv::s(&at));
    rec.set("lastTestOk", Jv::Bool(true));
    rec.set("createdAt", Jv::Num(now as f64));
    save(cx, Jv::Obj(rec))
}

/// `updateLocalPkceTokens`: none when there is no such account.
pub fn update_tokens(cx: &Context, id: &str, access: &Jv, expires: &Jv, refresh: Option<&Jv>) -> Result<Option<Saved>, CoreError> {
    let Some(rec) = find(cx, id)? else { return Ok(None) };
    let mut cfg = rec.prop("config")?.map(Jv::spread).unwrap_or_default();
    cfg.set("access_token", access.clone());
    cfg.set("expires_at", expires.clone());
    if let Some(r) = refresh.filter(|r| r.truthy()) {
        cfg.set("refresh_token", r.clone());
    }
    let next = spread_set(&rec, vec![("config", Jv::Obj(cfg)), ("updatedAt", Jv::s(&iso(cx.clock.now())))]);
    save(cx, next).map(Some)
}

/// `markPkceTest`: the test's time, and the stamped record when there is one.
pub fn mark_test(cx: &Context, id: &str, ok: bool) -> Result<(String, Option<Saved>), CoreError> {
    let at = iso(cx.clock.now());
    let Some(rec) = find(cx, id)? else { return Ok((at, None)) };
    let next = spread_set(&rec, vec![("lastTestAt", Jv::s(&at)), ("lastTestOk", Jv::Bool(ok)), ("updatedAt", Jv::s(&at))]);
    Ok((at.clone(), Some(save(cx, next)?)))
}

/// What a refresh at Google needs: `{clientId, refreshToken}` of a PKCE
/// account with both, else none (`testLocalPkceAccount`'s „account_not_found").
pub fn refresh_input(cx: &Context, id: &str) -> Result<Option<(Jv, Jv)>, CoreError> {
    let Some(rec) = find(cx, id)? else { return Ok(None) };
    let Some(cfg) = rec.prop("config")? else { return Ok(None) };
    let (pkce, client, refresh) = (cfg.get("pkce"), cfg.get("clientId"), cfg.get("refresh_token"));
    if pkce.is_some_and(Jv::truthy) && client.is_some_and(Jv::truthy) && refresh.is_some_and(Jv::truthy) {
        return Ok(Some((client.unwrap().clone(), refresh.unwrap().clone())));
    }
    Ok(None)
}

/// The refresh token a revocation sends (any account), if there is one.
pub fn refresh_token(cx: &Context, id: &str) -> Result<Option<Jv>, CoreError> {
    let Some(rec) = find(cx, id)? else { return Ok(None) };
    Ok(rec.prop("config")?.and_then(|c| c.get("refresh_token")).filter(|t| t.truthy()).cloned())
}

/// `getValidPkceAccessToken`'s rule: the stored token while it is valid for
/// five more minutes, else what a refresh needs; none for no PKCE account.
pub enum Token {
    Valid(Jv),
    Refresh { client_id: Jv, refresh_token: Jv },
}

pub fn token(cx: &Context, id: &str) -> Result<Option<Token>, CoreError> {
    let Some(rec) = find(cx, id)? else { return Ok(None) };
    let Some(cfg) = rec.prop("config")?.filter(|c| c.truthy()) else { return Ok(None) };
    if !cfg.get("pkce").is_some_and(Jv::truthy) {
        return Ok(None);
    }
    let expires = match cfg.get("expires_at") {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    };
    if (cx.clock.now() as f64) < expires - SKEW_MS {
        return Ok(Some(Token::Valid(cfg.get("access_token").cloned().unwrap_or(Jv::Null))));
    }
    Ok(Some(Token::Refresh {
        client_id: cfg.get("clientId").cloned().unwrap_or(Jv::Null),
        refresh_token: cfg.get("refresh_token").cloned().unwrap_or(Jv::Null),
    }))
}

/// `listLocalPkceAccounts`: the accounts as the wallet shows them — never
/// with a token.
pub fn list(cx: &Context) -> Result<Jv, CoreError> {
    let mut out = Vec::new();
    for rec in Pots::new(cx).records(KIND, "map")? {
        let id = match rec.prop("id")? {
            Some(Jv::Str(s)) => String::from_utf16_lossy(s),
            _ => return Err(crate::jsv::jv::type_error("rec.id.startsWith is not a function")),
        };
        if !id.starts_with(PREFIX) {
            continue;
        }
        if !rec.prop("config")?.and_then(|c| c.get("pkce")).is_some_and(Jv::truthy) {
            continue;
        }
        let mut a = Jv::obj();
        a.set("id", Jv::s(&id));
        a.set("provider", Jv::s("google-drive"));
        a.set("label", rec.prop("label")?.filter(|l| l.truthy()).cloned().unwrap_or_else(|| Jv::s("Google Drive")));
        a.set("quota_bytes", Jv::Null);
        a.set("used_bytes", Jv::Num(0.0));
        let created = match rec.prop("createdAt")? {
            Some(c) if c.truthy() => Some(Jv::s(&date_iso(c)?)),
            _ => rec.prop("updatedAt")?.cloned(),
        };
        if let Some(c) = created {
            a.set("created_at", c);
        }
        if let Some(u) = rec.prop("updatedAt")? {
            a.set("updated_at", u.clone());
        }
        a.set("last_test_at", rec.prop("lastTestAt")?.filter(|t| t.truthy()).cloned().unwrap_or_else(|| Jv::s("")));
        a.set("last_test_ok", Jv::Bool(rec.prop("lastTestOk")?.is_some_and(Jv::truthy)));
        out.push(Jv::Obj(a));
    }
    Ok(Jv::Arr(out))
}

/// `new Date(v).toISOString()`.
fn date_iso(v: &Jv) -> Result<String, CoreError> {
    let range = || CoreError::Format("RangeError: Invalid time value".into());
    let ms = match v {
        Jv::Num(n) => *n,
        Jv::Bool(b) => f64::from(u8::from(*b)),
        Jv::Str(s) => crate::transport::sync::json::parse_iso(&String::from_utf16_lossy(s)).map(|m| m as f64).ok_or_else(range)?,
        _ => return Err(range()),
    };
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return Err(range());
    }
    Ok(iso(ms.trunc() as i64))
}
