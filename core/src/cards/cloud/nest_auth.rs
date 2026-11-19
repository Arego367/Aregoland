//! Signing in to the own Nest (2916f/j, 3005, 3361, 3396; TS
//! `src/app/lib/nest/nest-auth.ts`). The web does the `fetch`; the core
//! decides how a request is signed and whether it goes at all:
//!
//! * **Always the signature, never the token (5124).** Up to 5124 a readable
//!   200 without `sig: 1` on the open `/nest/health` made the app send the
//!   clear `Bearer` token — and that decision stood per ORIGIN: a new device,
//!   a new home address or a sister device's address had never seen the Nest
//!   sign, so whoever answered that plain-http health on the home network
//!   (ARP/DNS spoofing) got the account's Nest token. Now every request is
//!   signed, whatever the health says; a Nest from before 2916f (no `sig`)
//!   answers 401 and has to be updated. A Nest that said `sig: 1` is still
//!   remembered (`aregoland_nest_signed_origins`) — it is what lets a later
//!   `seal: 1` count. A readable „no" stands 10 minutes before health is
//!   asked again.
//! * **Sealed or plain (4308).** A Nest that ever said `seal: 1` on its
//!   health is remembered for good too (`aregoland_nest_sealed_origins`):
//!   every request to it goes inside one sealed envelope (`POST
//!   /nest/sealed`, `nest-auth.ts`), so a plain-http home network sees
//!   neither the path, the hashes in it nor any answer. A signing Nest not
//!   yet known to seal is asked its health again every 10 minutes (an
//!   update may have brought the door); its answer without `seal: 1` never
//!   undoes the signing.
//! * **The request signature** `Nest-Sig t=<ms>,s=hex(HMAC-SHA-256(token,
//!   "METHOD\n<path+query>\n<t>"))`, with `t` corrected by the Nest's clock
//!   offset, which a `401` with `X-Nest-Time` sets.
//! * **The unreachable backoff (3361):** a call that reached nothing holds
//!   the Nest back 30 s, doubling to 15 minutes; calls in flight do not grow
//!   the wait; any answer ends it, so does going online; a call the person
//!   started passes anyway. One diagnostics line when it goes down and one
//!   when it comes back, the Nest named `nest#<n>` (3396), never its host.
//!
//! The session state (offsets, the backoff, the „old Nest" marks, the
//! numbers) lives as long as the page; only the signed and the sealed
//! origins are stored.

use std::collections::HashMap;

use crate::crypto;
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::viewmodel::Context;

const UNSIGNED_RECHECK_MS: f64 = 10.0 * 60_000.0;
const UNREACHABLE_BASE_MS: f64 = 30_000.0;
const UNREACHABLE_MAX_MS: f64 = 15.0 * 60_000.0;

#[derive(Debug, Clone)]
struct Unreachable {
    since: f64,
    failures: u32,
    retry_at: f64,
    skipped: u32,
}

/// What the page remembers about its Nests.
#[derive(Debug, Default)]
pub struct Session {
    unsigned_seen: HashMap<String, f64>,
    /// 4308: signing Nests whose health said no `seal: 1` (asked again after 10 minutes).
    unsealed_seen: HashMap<String, f64>,
    clock_offset: HashMap<String, f64>,
    unreachable: HashMap<String, Unreachable>,
    numbers: Vec<String>,
}

/// One diagnostics line for the web's `logDiag("sync", event, detail)`.
pub type Diag = (&'static str, String);

/// `Math.round` of a non-negative number.
fn round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `String(n)` of a number.
fn num(n: f64) -> String {
    crate::js::js_num(n)
}

/// How the next request to a Nest is made.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Plan {
    /// Sign without asking health first (remembered as signing, or said
    /// „old Nest" less than 10 minutes ago — 5124: it is signed all the same).
    Signs,
    /// Ask `/nest/health` first.
    Ask,
}

/// What `/nest/health` answered.
pub enum Health {
    /// Nothing answered (network error, timeout).
    Unreachable,
    /// An answer that was not ok.
    NotOk,
    /// A 2xx; its body as text when it was JSON-readable.
    Ok(Option<String>),
}

/// ECMA-262 `Number(text)` for a header value (`null` = absent = 0).
pub fn to_number(text: Option<&str>) -> f64 {
    let Some(t) = text else { return 0.0 };
    let t = t.trim_matches(|c: char| crate::jsv::text::js_space(c as u32 as u16) || c.is_whitespace());
    if t.is_empty() {
        return 0.0;
    }
    match t {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    for (p, radix) in [("0x", 16), ("0X", 16), ("0o", 8), ("0O", 8), ("0b", 2), ("0B", 2)] {
        if let Some(d) = t.strip_prefix(p) {
            return u64::from_str_radix(d, radix).map(|v| v as f64).unwrap_or(f64::NAN);
        }
    }
    if !t.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'e' | b'E' | b'+' | b'-')) {
        return f64::NAN;
    }
    t.parse().unwrap_or(f64::NAN)
}

impl Session {
    /// The signed origins as stored (`readLocal`; anything but a list of
    /// texts counts as none).
    fn signed(cx: &Context) -> Vec<String> {
        Session::origins(cx, &keys::AREGOLAND_NEST_SIGNED_ORIGINS)
    }

    /// 4308: the sealed origins as stored (the same form).
    fn sealed(cx: &Context) -> Vec<String> {
        Session::origins(cx, &keys::AREGOLAND_NEST_SEALED_ORIGINS)
    }

    /// One stored origin list (`readLocal`; anything but a list of texts counts as none).
    fn origins(cx: &Context, key: &crate::doors::LocalKey) -> Vec<String> {
        let Some(b) = cx.store.get(key).ok().flatten() else { return Vec::new() };
        match Jv::parse(&String::from_utf8_lossy(&b)) {
            Some(Jv::Arr(a)) => {
                let mut out: Vec<String> = Vec::new();
                for v in a {
                    if let Jv::Str(s) = v {
                        let s = String::from_utf16_lossy(&s);
                        if !out.contains(&s) {
                            out.push(s);
                        }
                    }
                }
                out
            }
            _ => Vec::new(),
        }
    }

    /// `probeSigns` before the health call.
    pub fn plan(&self, cx: &Context, origin: &str, now: f64) -> Plan {
        if Session::signed(cx).iter().any(|o| o == origin) {
            // 4308: a signing Nest not known to seal is asked again now and then.
            let sealed = Session::sealed(cx).iter().any(|o| o == origin);
            let recent = self.unsealed_seen.get(origin).is_some_and(|seen| now - seen < UNSIGNED_RECHECK_MS);
            return if sealed || recent { Plan::Signs } else { Plan::Ask };
        }
        match self.unsigned_seen.get(origin) {
            Some(seen) if now - seen < UNSIGNED_RECHECK_MS => Plan::Signs,
            _ => Plan::Ask,
        }
    }

    /// `probeSigns` after the health call: (signs, health reached nothing).
    /// 5124: `signs` is always true — no answer gets the clear token out.
    pub fn health(&mut self, cx: &Context, origin: &str, now: f64, answer: Health) -> (bool, bool) {
        let body = match answer {
            Health::Unreachable => return (true, true),
            Health::NotOk => return (true, false),
            Health::Ok(body) => body,
        };
        let Some(body) = body.and_then(|t| Jv::parse(&t)) else { return (true, false) };
        if !matches!(body, Jv::Obj(_) | Jv::Arr(_)) {
            return (true, false);
        }
        let one = |field: &str| matches!(body.get(field), Some(Jv::Num(n)) if *n == 1.0);
        let was_signed = Session::signed(cx).iter().any(|o| o == origin);
        // 4308: `seal: 1` from a Nest that signs is remembered for good; a
        // signing Nest that says nothing of sealing is asked again after 10
        // minutes. (Sealing without signing is no Nest of ours.)
        if one("seal") && (was_signed || one("sig")) {
            let mut known = Session::sealed(cx);
            if !known.iter().any(|o| o == origin) {
                known.push(origin.to_string());
                let list = Jv::Arr(known.iter().map(|o| Jv::s(o)).collect());
                let _ = cx.store.put(&keys::AREGOLAND_NEST_SEALED_ORIGINS, list.text().as_bytes());
            }
            self.unsealed_seen.remove(origin);
        } else {
            self.unsealed_seen.insert(origin.to_string(), now);
        }
        // Once signed, never the token again — whatever a later health says.
        if was_signed {
            return (true, false);
        }
        if one("sig") {
            let mut known = Session::signed(cx);
            if !known.iter().any(|o| o == origin) {
                known.push(origin.to_string());
            }
            let list = Jv::Arr(known.iter().map(|o| Jv::s(o)).collect());
            let _ = cx.store.put(&keys::AREGOLAND_NEST_SIGNED_ORIGINS, list.text().as_bytes());
            self.unsigned_seen.remove(origin);
            return (true, false);
        }
        // 5124: an old Nest (or whoever answers in its place) still gets a signature.
        self.unsigned_seen.insert(origin.to_string(), now);
        (true, false)
    }

    /// 4308 `nestSeals`: does every request to this Nest go sealed?
    pub fn seals(&self, cx: &Context, origin: &str) -> bool {
        Session::sealed(cx).iter().any(|o| o == origin)
    }

    /// `nestSignature`: the `Authorization` line for ONE request; `target`
    /// is the URL's pathname and search.
    pub fn signature(&self, token: &str, method: &str, origin: &str, target: &str, now: f64) -> String {
        let t = num(now + self.clock_offset.get(origin).copied().unwrap_or(0.0));
        let mac = crypto::hmac_sha256(token.as_bytes(), &[method.as_bytes(), b"\n", target.as_bytes(), b"\n", t.as_bytes()]);
        format!("Nest-Sig t={t},s={}", crypto::hex(&mac))
    }

    /// A `401` on a signed request: with the Nest's time (`X-Nest-Time`) the
    /// offset is taken and the request signed once more (`true`).
    pub fn clock_skew(&mut self, origin: &str, nest_time: Option<&str>, now: f64) -> bool {
        let t = to_number(nest_time);
        if t.is_finite() && t > 0.0 {
            self.clock_offset.insert(origin.to_string(), t - now);
            return true;
        }
        false
    }

    /// Is the Nest waiting out its backoff? A held call counts as skipped
    /// unless the person started it (`force`). Answers the retry time.
    pub fn held(&mut self, origin: &str, now: f64, force: bool) -> Option<f64> {
        let held = self.unreachable.get_mut(origin)?;
        if force || now >= held.retry_at {
            return None;
        }
        held.skipped += 1;
        Some(held.retry_at)
    }

    /// `nestUnreachable`: is this Nest in its backoff right now?
    pub fn is_unreachable(&self, origin: &str, now: f64) -> bool {
        self.unreachable.get(origin).is_some_and(|u| now < u.retry_at)
    }

    fn label(&mut self, origin: &str) -> String {
        let n = match self.numbers.iter().position(|o| o == origin) {
            Some(i) => i + 1,
            None => {
                self.numbers.push(origin.to_string());
                self.numbers.len()
            }
        };
        format!("nest#{n}")
    }

    /// `markUnreachable`: the wait starts or grows (not for calls already in
    /// flight when the first one failed).
    pub fn unreachable(&mut self, origin: &str, now: f64) -> Option<Diag> {
        let prev = self.unreachable.get(origin).cloned();
        if prev.as_ref().is_some_and(|p| now < p.retry_at) {
            return None;
        }
        let failures = prev.as_ref().map_or(0, |p| p.failures) + 1;
        let wait = (UNREACHABLE_BASE_MS * 2f64.powi(failures as i32 - 1)).min(UNREACHABLE_MAX_MS);
        self.unreachable.insert(
            origin.to_string(),
            Unreachable { since: prev.as_ref().map_or(now, |p| p.since), failures, retry_at: now + wait, skipped: prev.as_ref().map_or(0, |p| p.skipped) },
        );
        if prev.is_some() {
            return None;
        }
        let label = self.label(origin);
        Some(("nest unreachable", format!("host={label} retry={}s", num(round(wait / 1000.0)))))
    }

    /// `markReachable`: the Nest answered (any status), the wait ends.
    pub fn reachable(&mut self, origin: &str, now: f64) -> Option<Diag> {
        let prev = self.unreachable.remove(origin)?;
        let label = self.label(origin);
        Some(("nest reachable", format!("host={label} down={}s tries={} held={}", num(round((now - prev.since) / 1000.0)), prev.failures, prev.skipped)))
    }

    /// `resetNestReachability`: back online, every Nest is asked again.
    pub fn reset(&mut self) {
        self.unreachable.clear();
    }
}
