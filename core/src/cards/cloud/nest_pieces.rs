//! The Nest pieces' rules (3835l; TS `src/app/lib/nest/nest-piece-client.ts`,
//! `nest-partial-store.ts`, `nest-secret-handover.ts`, `nest-recovery.ts`).
//! The network, IndexedDB and the other cards' crypto stay on the web; the
//! core reads what comes back and decides:
//!
//! * **Upload state and „voll"** (2916b/d): a Nest's upload state (`id`,
//!   `state`, `pieceBytes`, `pieces`, the `have` bitmap of the pieces it holds
//!   — a broken bitmap counts as none held), and its numbers when it says
//!   „voll" (`quota_exceeded` unless it says `disk_full`; only finite numbers).
//! * **The held proof** (2949f): a fresh 16-byte nonce; the answer counts only
//!   as `{held: true, proof}` with the exact HMAC under the account token.
//! * **Partial windows** (2916g): which windows the bitmap names (bit w = byte
//!   w>>3, mask 1<<(w&7), base64), and which stored windows are stale: per
//!   content its newest window counts; seven days without one go.
//! * **The secret handover** (2949f, 3004t/x, 3005q): the stamp to hand over
//!   with (none when the Nest holds this or a newer rotation; a Nest stamp
//!   from the future is answered 1 ms after it; only the remover, right after
//!   its rotation, may hand over past a stamp in the forgeable band), the
//!   signed string, and the refusal line's language key.
//! * **The small files** (5200z): which stored windows of a content count
//!   (sealed `1` held, others from before 4889 go, only a sealed blob is
//!   opened); a carried rest body's form (`nest-rest-crypto.ts`, 4354f); the
//!   type an auto-captured picture goes with and whether anyone besides this
//!   device could hold it (`nest-capture-manager.ts`, 2949an); a waiting
//!   file's order and the hash a byte fetch takes (`nest-transit.ts`, 4352d).
//! * **The recovery deposit** (867, 876, 3301): the vault from this device's
//!   state, the deposit memo (`aregoland_eudi_recovery_deposited`) and the
//!   health from what each Nest answered.

use crate::crypto;
use crate::doors::keys;
use crate::formats::nest;
use crate::jsv::jv::{lossy, Jv};
use crate::transport::sync::json::parse_iso;
use crate::viewmodel::Context;

/// `num`: a finite number, else none.
fn num(v: Option<&Jv>) -> Jv {
    match v {
        Some(Jv::Num(n)) if n.is_finite() => Jv::Num(*n),
        _ => Jv::Null,
    }
}

// ── the piece client ────────────────────────────────────────────────────────

/// `fullInfo`: the Nest's numbers when it says „voll".
pub fn full_info(body: Option<&Jv>) -> Jv {
    let b = body.filter(|b| b.truthy());
    let disk = b.and_then(|b| b.get("error")).is_some_and(|e| e.is_str("disk_full"));
    let mut o = Jv::obj();
    o.set("reason", Jv::s(if disk { "disk_full" } else { "quota_exceeded" }));
    for k in ["neededBytes", "usedBytes", "limitBytes", "freeBytes"] {
        o.set(k, num(b.and_then(|b| b.get(k))));
    }
    Jv::Obj(o)
}

/// `parseState`: the upload state, the `have` bitmap normalized to
/// `ceil(pieces / 8)` bytes (base64), or none.
pub fn parse_state(body: Option<&Jv>) -> Option<Jv> {
    let b = body.filter(|b| b.truthy())?;
    let id = match b.get("id") {
        Some(Jv::Str(s)) => Jv::Str(s.clone()),
        _ => return None,
    };
    let (Jv::Num(piece_bytes), Jv::Num(pieces)) = (num(b.get("pieceBytes")), num(b.get("pieces"))) else { return None };
    let len = (pieces / 8.0).ceil().max(0.0) as usize;
    let mut have = vec![0u8; len];
    if let Some(Jv::Str(h)) = b.get("have") {
        match atob(&lossy(h)) {
            Some(raw) => {
                let n = raw.len().min(len);
                have[..n].copy_from_slice(&raw[..n]);
            }
            None => have = vec![0u8; len],
        }
    }
    let mut o = Jv::obj();
    o.set("id", id);
    o.set("state", match b.get("state") {
        Some(s @ Jv::Str(_)) => s.clone(),
        _ => Jv::s(""),
    });
    o.set("pieceBytes", Jv::Num(piece_bytes));
    o.set("pieces", Jv::Num(pieces));
    o.set("have", Jv::s(&crypto::b64(&have)));
    Some(Jv::Obj(o))
}

/// `atob` as bytes: forgiving padding and ASCII white space, as the browser.
fn atob(s: &str) -> Option<Vec<u8>> {
    let cleaned: String = s.chars().filter(|c| !matches!(c, ' ' | '\t' | '\n' | '\x0c' | '\r')).collect();
    let trimmed = cleaned.trim_end_matches('=');
    if cleaned.len() - trimmed.len() > 2 || trimmed.len() % 4 == 1 || !trimmed.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/') {
        return None;
    }
    if cleaned.len() % 4 != 0 && cleaned.len() != trimmed.len() {
        return None;
    }
    let mut padded = trimmed.to_string();
    while padded.len() % 4 != 0 {
        padded.push('=');
    }
    crypto::b64_decode(&padded).ok()
}

/// A fresh nonce for `GET /nest/held/<hash>?n=<nonce>`.
pub fn held_nonce() -> Option<String> {
    nest::held_nonce().ok()
}

/// Does the Nest's answer prove it holds `hash` for this nonce?
pub fn held_answer(token: &str, hash: &str, nonce: &str, body: Option<&Jv>) -> bool {
    let Some(b) = body.filter(|b| b.truthy()) else { return false };
    if !matches!(b.get("held"), Some(Jv::Bool(true))) {
        return false;
    }
    let Some(Jv::Str(proof)) = b.get("proof") else { return false };
    nest::held_proof_matches(token, hash, nonce, &lossy(proof))
}

// ── the partial windows ─────────────────────────────────────────────────────

const PARTIAL_EXPIRE_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;

/// `windowBitmap`: base64 of the bits of the windows held.
pub fn window_bitmap(wins: &[f64], windows: f64) -> String {
    let len = (windows / 8.0).ceil().max(0.0) as usize;
    let mut bits = vec![0u8; len];
    for &w in wins {
        if w >= 0.0 && w < windows {
            // `w >> 3` / `w & 7` as JavaScript's 32-bit integer coercion.
            let w = w.trunc() as usize;
            if let Some(b) = bits.get_mut(w >> 3) {
                *b |= 1 << (w & 7);
            }
        }
    }
    crypto::b64(&bits)
}

/// `windowsFromBitmap`: which windows the other side holds.
pub fn windows_from_bitmap(b64: &str, windows: f64) -> Vec<u32> {
    let Some(raw) = atob(b64) else { return Vec::new() };
    let mut out = Vec::new();
    let mut w = 0u32;
    while (w as f64) < windows {
        let byte = raw.get((w >> 3) as usize).copied().unwrap_or(0);
        if byte & (1 << (w & 7)) != 0 {
            out.push(w);
        }
        w += 1;
    }
    out
}

/// `sweepNestWindows`' choice: the keys of the windows whose content saw no
/// window for seven days (its newest one counts).
pub fn stale_windows(rows: &[(String, String, f64)], now: f64) -> Vec<String> {
    let mut newest: Vec<(&str, f64)> = Vec::new();
    for (_, hash, at) in rows {
        match newest.iter_mut().find(|(h, _)| h == hash) {
            Some((_, n)) => *n = n.max(*at),
            None => newest.push((hash, at.max(0.0))),
        }
    }
    rows.iter()
        .filter(|(_, hash, _)| now - newest.iter().find(|(h, _)| h == hash).map_or(0.0, |(_, n)| *n) > PARTIAL_EXPIRE_MS)
        .map(|(key, _, _)| key.clone())
        .collect()
}

// ── the secret handover ─────────────────────────────────────────────────────

const FUTURE_STAMP_SLACK_MS: f64 = 60_000.0;
const NEST_FUTURE_SLACK_MS: f64 = 10.0 * 60_000.0;
const REMOVER_WINDOW_MS: f64 = 2.0 * 60_000.0;

fn parse(s: &str) -> f64 {
    parse_iso(s).map_or(f64::NAN, |m| m as f64)
}

/// `handoverStamp`.
pub fn handover_stamp(nest_rotated_at: Option<&Jv>, own: &str, now: f64, own_removal: bool) -> Option<String> {
    let nest_at = match nest_rotated_at {
        Some(Jv::Str(s)) => parse(&lossy(s)),
        _ => f64::NAN,
    };
    let own_at = parse(own);
    if !nest_at.is_finite() || nest_at < own_at {
        return Some(own.to_string());
    }
    let after = |t: f64| crate::transport::sync::json::iso((t + 1.0) as i64);
    if nest_at > now + FUTURE_STAMP_SLACK_MS {
        return Some(after(nest_at));
    }
    let remover = own_removal && now - own_at <= REMOVER_WINDOW_MS;
    let forgeable = remover && nest_at > own_at && nest_at <= own_at + NEST_FUTURE_SLACK_MS;
    forgeable.then(|| after(nest_at))
}

/// `handoverSignedData` (the Nest's `nest-rotation.js` checks the same).
pub fn handover_signed_data(nest_id: &str, issuer: &str, rotated_at: &str, sealed: &str) -> String {
    format!("{nest_id}nest-secret-handover{issuer}{rotated_at}{sealed}")
}

/// `handoverRefusalKey`.
pub fn refusal_key(result: &str) -> Option<&'static str> {
    match result {
        "refused" | "nothing" => Some("settings.nestKeyRefused"),
        "unreachable" => Some("settings.nestKeyUnreachable"),
        "unsupported" => Some("settings.nestKeyUnsupported"),
        _ => None,
    }
}

// ── the recovery deposit ────────────────────────────────────────────────────

/// `buildRecoveryVault` from this device's state (handed in by the web):
/// none with a separated profile active, or without account anchor or secret.
pub fn vault(main_identity: bool, eudi_hash: Option<&str>, secret: Option<&str>, child: bool, guardians: &Jv, created_at: &str, identities: &Jv) -> Option<Jv> {
    if !main_identity {
        return None;
    }
    let eudi = eudi_hash.filter(|s| !s.is_empty())?;
    let secret = secret.filter(|s| !s.is_empty())?;
    let mut o = Jv::obj();
    o.set("v", Jv::Num(1.0));
    o.set("eudi_hash", Jv::s(eudi));
    o.set("account_secret", Jv::s(secret));
    o.set("guardian_ids", if child { guardians.clone() } else { Jv::Arr(Vec::new()) });
    o.set("created_at", Jv::s(created_at));
    if matches!(identities, Jv::Arr(a) if !a.is_empty()) {
        o.set("identities", identities.clone());
    }
    Some(Jv::Obj(o))
}

/// `getDepositState`: the memo, or none (no or broken memo, no fingerprint).
pub fn deposit_state(cx: &Context) -> Option<Jv> {
    let raw = cx.store.get_committed(&keys::AREGOLAND_EUDI_RECOVERY_DEPOSITED).ok().flatten()?;
    if raw.is_empty() {
        return None;
    }
    let obj = Jv::parse(&String::from_utf8_lossy(&raw))?;
    let text = |k: &str| match obj.get(k) {
        Some(s @ Jv::Str(_)) => s.clone(),
        _ => Jv::s(""),
    };
    match obj.get("fingerprint") {
        Some(Jv::Str(f)) if !f.is_empty() => {}
        _ => return None,
    }
    let urls = match obj.get("urls") {
        Some(Jv::Arr(a)) => Jv::Arr(a.iter().filter(|u| matches!(u, Jv::Str(_))).cloned().collect()),
        _ => Jv::Arr(Vec::new()),
    };
    let mut o = Jv::obj();
    o.set("fingerprint", text("fingerprint"));
    o.set("proofFingerprint", text("proofFingerprint"));
    o.set("recoveryId", text("recoveryId"));
    o.set("urls", urls);
    o.set("at", text("at"));
    Some(Jv::Obj(o))
}

/// `saveDepositState` (a refused write is the web's shelf).
pub fn save_deposit_state(cx: &Context, state_text: &str) {
    let _ = cx.store.put(&keys::AREGOLAND_EUDI_RECOVERY_DEPOSITED, state_text.as_bytes());
}

/// `clearDepositState`.
pub fn clear_deposit_state(cx: &Context) {
    let _ = cx.store.remove(&keys::AREGOLAND_EUDI_RECOVERY_DEPOSITED);
}

/// `checkRecoveryHealth`'s verdict from each Nest's answer (`None` =
/// unreachable, else `{hasVault, recoveryId}`), against the memo's mark.
pub fn health(recovery_id: &str, answers: &[(String, Option<Jv>)]) -> (&'static str, Vec<String>, Vec<String>) {
    if answers.is_empty() {
        return ("missing", Vec::new(), Vec::new());
    }
    let (mut good, mut bad) = (Vec::new(), Vec::new());
    let mut reachable = 0;
    for (url, a) in answers {
        let Some(a) = a else { continue };
        reachable += 1;
        let matches = if !recovery_id.is_empty() {
            a.get("recoveryId").is_some_and(|r| r.is_str(recovery_id))
        } else {
            a.get("hasVault").is_some_and(Jv::truthy)
        };
        if matches { good.push(url.clone()) } else { bad.push(url.clone()) }
    }
    let verdict = if reachable == 0 {
        "unknown"
    } else if good.is_empty() {
        "missing"
    } else if bad.is_empty() {
        "ok"
    } else {
        "partial"
    };
    (verdict, good, bad)
}

// ── the small files (5200z) ─────────────────────────────────────────────────

fn is_hex64(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(s)) if s.len() == 64 && s.iter().all(|c| matches!(c, 0x30..=0x39 | 0x61..=0x66)))
}

/// `windowRows`: the stored windows of one content (`{key, win, sealed,
/// blob}`, `blob` = it is a Blob). Held are the windows of the rows sealed
/// `1`; the others are from before 4889 (`legacy`, deleted); only a sealed
/// row with a blob is opened (`open`), every other row goes when opening.
pub fn window_rows(rows: Option<&Jv>) -> Jv {
    let (mut held, mut legacy, mut open) = (Vec::new(), Vec::new(), Vec::new());
    if let Some(Jv::Arr(a)) = rows {
        for r in a {
            let key = r.get("key").cloned().unwrap_or(Jv::Null);
            if matches!(r.get("sealed"), Some(Jv::Num(n)) if *n == 1.0) {
                held.push(r.get("win").cloned().unwrap_or(Jv::Null));
                if matches!(r.get("blob"), Some(Jv::Bool(true))) {
                    open.push(key);
                }
            } else {
                legacy.push(key);
            }
        }
    }
    let mut o = Jv::obj();
    o.set("held", Jv::Arr(held));
    o.set("legacy", Jv::Arr(legacy));
    o.set("open", Jv::Arr(open));
    Jv::Obj(o)
}

/// `carriedRest`: the form a carried `nest:body` names its rest seal in
/// (4354f). None given = the body is the contact's own (`"plain"`); else
/// `{size, sha}` when the key is base64 of 32 bytes, the size a safe integer
/// and the hash 64 lower hex; null for any other form.
pub fn carried_rest(rest: Option<&Jv>) -> Jv {
    let Some(r) = rest else { return Jv::s("plain") };
    if !r.is_obj() {
        return Jv::Null;
    }
    let Some(Jv::Str(key)) = r.get("key") else { return Jv::Null };
    let size = match r.get("size") {
        Some(Jv::Num(n)) if n.is_finite() && n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 => *n,
        _ => return Jv::Null,
    };
    if !is_hex64(r.get("sha")) {
        return Jv::Null;
    }
    if crate::js::atob(&lossy(key)).is_none_or(|k| k.len() != 32) {
        return Jv::Null;
    }
    let mut o = Jv::obj();
    o.set("size", Jv::Num(size));
    o.set("sha", r.get("sha").cloned().unwrap_or(Jv::Null));
    Jv::Obj(o)
}

/// `captureMime`: the type an auto-captured picture goes with — its own
/// when it names one, else a video's `video/mp4`, a photo's `image/jpeg`.
pub fn capture_mime(mime: Option<&Jv>, family: Option<&Jv>) -> Jv {
    match mime {
        Some(m) if m.truthy() => m.clone(),
        _ if family.is_some_and(|f| f.is_str("video")) => Jv::s("video/mp4"),
        _ => Jv::s("image/jpeg"),
    }
}

/// `holderElsewhere` (2949an): could anyone besides this device hold a
/// capture — an entered Nest, or another own device it knows?
pub fn holder_elsewhere(endpoints: f64, linked: Option<&Jv>, own: &str) -> bool {
    if endpoints > 0.0 {
        return true;
    }
    matches!(linked, Some(Jv::Arr(a)) if a.iter().any(|id| id.truthy() && !id.is_str(own)))
}

/// `transitUpload`: what a waiting file's order puts up — its medium and
/// hash as text, else nothing; its type, else `application/octet-stream`.
pub fn transit_upload(order: Option<&Jv>) -> Jv {
    let Some(o) = order.filter(|o| o.truthy()) else { return Jv::Null };
    let (Some(m @ Jv::Str(_)), Some(h @ Jv::Str(_))) = (o.get("mediaId"), o.get("hash")) else { return Jv::Null };
    let mime = match o.get("fileMime") {
        Some(t @ Jv::Str(_)) => t.clone(),
        _ => Jv::s("application/octet-stream"),
    };
    let mut out = Jv::obj();
    out.set("mediaId", m.clone());
    out.set("hash", h.clone());
    out.set("mime", mime);
    Jv::Obj(out)
}

/// `contentHash`: a content hash a byte fetch takes — 64 lower hex.
pub fn content_hash(hash: Option<&Jv>) -> bool {
    is_hex64(hash)
}
