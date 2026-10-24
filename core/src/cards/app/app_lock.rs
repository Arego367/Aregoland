//! The app lock and the device-loss locks of card 0 / card 2 sections 2.8 and
//! 2.8.6, moved into the core from `src/app/auth/app-lock.ts`,
//! `auth/app-lock-recovery.ts` and `auth/security-lock.ts` (3642bj). The web's
//! files are adapters over this since; their comments keep the reasons that
//! belong to the web, this file keeps the rules.
//!
//! **The app lock** (1258c) is a local opt-in and a hurdle of THIS device, no
//! identity factor and nothing the server takes part in. Two factors stand on
//! their own: a PIN (PBKDF2-SHA-256 over a 16-byte random salt; the digits
//! never leave the check) and the platform's biometrics (WebAuthn on the web —
//! the prompt and the check of its answer stay on the web, the core keeps the
//! credential id the prompt gave).
//!
//! **The device-loss locks** (574) have nothing to unlock: they follow a
//! condition and lift themselves once it holds again — except the escalated
//! day lock (1011c), whose latch lies in the store and opens only with the
//! unlock secret.
//!
//! What stays on the web: the WebAuthn prompt and `biometricAssertionFits`,
//! the reachability ping (`fetch`), the DOM events (an action answers which to
//! fire, in order, in `events`), the React hooks with their timers, the screens.
//! The unlock secret's answers (card 2.7.7) come in with the recovery as inputs.
//!
//! Every read here goes past the store's shelf of refused writes
//! (`get_committed`): the web read `localStorage` directly — a lock, a brake
//! or a latch that the store did not take is not there.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::crypto;
use crate::doors::{keys, LocalKey};
use crate::formats::pins::{is_valid_pin, APP_LOCK_PIN_ITERATIONS};
use crate::js::{self, js_members, js_num, js_str, member, raw_elements, truthy, JsObject};
use crate::viewmodel::{Context, CoreError};

// ── constants (the TS exports keep their literals; the vectors compare) ─────

/// 2941: a NEW PIN has at least 6 digits (CEO, step T item 6) — 10^4
/// possibilities were too few even behind the brake.
pub const PIN_MIN_DIGITS: usize = 6;
/// What the lock screen still accepts: PINs set before 2941 may have 4 or 5
/// digits. They keep working, throttled as before, and the person is pointed
/// once to change it ([`AppLock::hint`]). No forced reset.
pub const PIN_LEGACY_MIN_DIGITS: usize = 4;
/// 2941j: the first failures are free, then each waits twice the one before.
pub const FREE_UNLOCK_ATTEMPTS: f64 = 5.0;
const UNLOCK_BASE_WAIT_MS: f64 = 30_000.0;
const UNLOCK_MAX_WAIT_MS: f64 = 15.0 * 60_000.0;
/// Smallest idle window of the auto-lock (1 minute).
pub const AUTO_LOCK_MIN_IDLE_MS: f64 = 60_000.0;
/// Largest sensible idle window (30 days) — also bounds broken values.
pub const AUTO_LOCK_MAX_IDLE_MS: f64 = 30.0 * 86_400_000.0;
const DEFAULT_IDLE_MS: f64 = 5.0 * 60_000.0;
/// Switch 2's window when nothing was chosen yet (1 day).
const DEFAULT_CONTACT_WINDOW_MS: f64 = 86_400_000.0;
/// How far the last contact may lie „in the future" before the clock counts
/// as set back (2941j).
const CLOCK_BACK_TOLERANCE_MS: f64 = 10.0 * 60_000.0;
/// `recordContact` writes at most every ~2 s (presence answers come often).
const CONTACT_THROTTLE_MS: i64 = 2000;

/// The events an action asks the web to fire, by their part of the name.
pub const EVENT_LOCK_STATE: &str = "lockState";
pub const EVENT_SECURITY_CHANGED: &str = "securityChanged";
pub const EVENT_SECURITY_CONTACT: &str = "securityContact";

// ── the part ────────────────────────────────────────────────────────────────

/// The app-lock part of card 0's module: what lives only while the app runs.
#[derive(Debug, Default)]
pub struct AppLock {
    /// Is the lock screen in front right now? The app shell mirrors its state
    /// here, so code that is no screen (opened bound content, S16) can ask.
    locked_now: bool,
    /// 2941j: the session's deadline on the monotonic clock. Who sets the
    /// device clock ahead shortens the wait only until this run ends.
    session_wait_until: f64,
    /// 3642bt: the failures this run counted while the store refused the
    /// counter (0 once a write lands). The brake takes the larger of this and
    /// the stored count, so a store that refuses the counter from the start
    /// still brakes from the sixth try in this run (before, the stored count
    /// never passed 1 and the brake never began).
    session_failures: f64,
    /// When `recordContact` last wrote (ms; the throttle).
    last_stamp_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum AppLockAction {
    /// `enablePin`: a new PIN (six digits or more). `salt` (base64, 16 bytes)
    /// is the platform's draw; without it the core draws.
    EnablePin {
        pin: String,
        #[serde(default)]
        salt: Option<String>,
        /// PBKDF2 output (base64, 32 bytes) the platform derived from `pin`
        /// and `salt` — the web derives with WebCrypto, off the main thread
        /// (200 000 rounds in WebAssembly froze the lock screen for ~0.65 s).
        /// Without it the core derives (native, fast there).
        #[serde(default)]
        derived: Option<String>,
    },
    /// `disablePin`. `ret` false = the lock still stands (store refused).
    DisablePin {},
    /// `enableBiometric` after the platform prompt gave a credential.
    #[serde(rename_all = "camelCase")]
    SetBiometric { credential_id_b64: String },
    /// `disableBiometric`. `ret` false = the lock still stands.
    DisableBiometric {},
    /// `verifyPin`. `mono`: the platform's monotonic clock (ms). `derived`:
    /// the platform's PBKDF2 of `pin` with the record's `pinParams` (base64);
    /// without it the core derives.
    VerifyPin {
        pin: String,
        mono: f64,
        #[serde(default)]
        derived: Option<String>,
    },
    /// `recordUnlockFailure(at?)`.
    RecordFailure {
        #[serde(default)]
        at: Option<f64>,
        mono: f64,
    },
    /// `clearUnlockFailures`.
    ClearFailures {},
    /// `resetAppLock` (316b, the recovery path).
    Reset {},
    /// `shortPinHintDue(pin)`: asking marks it shown.
    Hint { pin: String },
    /// `setAutoLockSettings` with the record the caller built (its JSON text).
    SetAuto { record: String },
    /// `setAppLockedNow`.
    SetLocked { locked: bool },
    /// `recoverAppLockByUnlockSecret` with the unlock secret's answers (card
    /// 2.7.7): is there no opening value at all, and does the input open.
    #[serde(rename_all = "camelCase")]
    Recover { no_value: bool, input_matches: bool, mono: f64 },
    /// `setSecurityLockSettings` with the record the caller built.
    SetSecurity { record: String },
    /// `recordContact`.
    Contact {},
    /// `isContactStale(windowMs)` — it may set the first stamp, so an action.
    #[serde(rename_all = "camelCase")]
    Stale { window_ms: f64 },
    /// `latchLastContactLock`.
    Latch {},
    /// `unlockLastContactByEudi`: the person proved the unlock secret.
    UnlockEudi {},
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "q", rename_all = "camelCase", deny_unknown_fields)]
pub enum AppLockQuery {
    /// `isAppLockActive`.
    Active {},
    /// `isPinEnabled`.
    PinEnabled {},
    /// `isBiometricEnabled`.
    BiometricEnabled {},
    /// What `verifyBiometric` reads: `{enabled, credentialIdB64}` (the stored
    /// member as it stands; `null` when absent).
    Biometric {},
    /// `unlockWaitMs(at?)`.
    WaitMs {
        #[serde(default)]
        at: Option<f64>,
        mono: f64,
    },
    /// `isAppLockedNow`.
    LockedNow {},
    /// `getAutoLockSettings`.
    AutoLock {},
    /// `getSecurityLockSettings`.
    Security {},
    /// `isLastContactLatched`.
    Latched {},
    /// `isValidPinFormat`.
    PinFormat { pin: String },
    /// What a PIN check derives with: the record's `saltB64` and `iters` as
    /// stored, or `null` when there is nothing to check (no PIN record, or a
    /// wait stands — then `verifyPin` answers false without counting).
    PinParams { mono: f64 },
    /// The constants the web exports, for the check against the TS literals.
    Constants {},
}

/// What an app-lock action answers: its return value, and the events the web
/// fires for it, in order ([`EVENT_LOCK_STATE`], …).
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct AppLockDone {
    pub ret: Value,
    pub events: Vec<&'static str>,
}

impl AppLockDone {
    fn quiet(ret: Value) -> AppLockDone {
        AppLockDone { ret, events: Vec::new() }
    }
}

/// Everything the app-lock part shows (the brake's wait needs the monotonic
/// clock and is a question, [`AppLockQuery::WaitMs`]).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppLockRead {
    pub active: bool,
    pub pin_enabled: bool,
    pub biometric_enabled: bool,
    pub locked_now: bool,
    pub auto_lock: Value,
    pub security: Value,
    pub latched: bool,
}

// ── reading the store ───────────────────────────────────────────────────────

fn raw(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get_committed(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// A number as JavaScript holds it, as a JSON value (integral ones without a
/// fraction).
fn num(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9.007_199_254_740_992e15 {
        Value::from(n as i64)
    } else {
        serde_json::Number::from_f64(n).map(Value::Number).unwrap_or(Value::Null)
    }
}

/// `JSON.parse(raw)` of a stored text; `null`, empty and broken are `None`.
fn parsed(cx: &Context, key: &LocalKey) -> Option<Value> {
    raw(cx, key).filter(|r| !r.is_empty()).and_then(|r| js::parse(&r))
}

/// The factor record as `readState` sees it: an object (an array passes
/// `typeof === "object"` too and holds no lock), else nothing.
struct LockState {
    text: String,
    value: Value,
}

fn read_state(cx: &Context) -> Option<LockState> {
    let text = raw(cx, &keys::AREGOLAND_APP_LOCK).filter(|r| !r.is_empty())?;
    let value = js::parse(&text)?;
    (value.is_object() || value.is_array()).then_some(LockState { text, value })
}

/// A parsed JSON text as `JSON.stringify(JSON.parse(text))` writes it again:
/// members in JavaScript's order (index keys first, a repeated name in its
/// first place with its last value), numbers and strings in JavaScript's form.
fn restringify(text: &str) -> String {
    let t = text.trim_matches(|c| matches!(c, ' ' | '\t' | '\n' | '\r'));
    if let Some(members) = js_members(t) {
        return members.to_json(|v| restringify(v));
    }
    if let Some(items) = raw_elements(t) {
        return format!("[{}]", items.iter().map(|v| restringify(v)).collect::<Vec<_>>().join(","));
    }
    match serde_json::from_str::<Value>(t) {
        Ok(Value::Number(n)) => n.as_f64().map(js_num).unwrap_or_else(|| n.to_string()),
        Ok(Value::String(s)) => js_str(&s),
        Ok(v) => v.to_string(),
        Err(_) => t.to_string(),
    }
}

/// `current.<k> = v` (v as JSON text) or `delete current.<k>`, then
/// `JSON.stringify(current)`. On an array a named member is no element and
/// `JSON.stringify` leaves it out — the array is written as it was.
fn state_with(state: &LockState, k: &str, v: Option<String>) -> String {
    if !state.value.is_object() {
        return restringify(&state.text);
    }
    let mut members: JsObject<String> = JsObject::new();
    for (name, text) in js_members(&state.text).map(|m| m.iter().map(|(n, t)| (n.to_string(), restringify(t))).collect::<Vec<_>>()).unwrap_or_default() {
        members.set(&name, text);
    }
    match v {
        Some(text) => members.set(k, text),
        None => {
            members.remove(k);
        }
    }
    members.to_json(|t| t.clone())
}

/// HTML's forgiving `atob` over `String(v)` (`undefined` for a missing
/// member): ASCII white space dropped, up to two `=` at a length of 4n
/// dropped, a length of 4n+1 or a stray character throws (`None`), the bits
/// past the last whole byte ignored.
fn atob(v: Option<&Value>) -> Option<Vec<u8>> {
    let s = v.map(js::js_string).unwrap_or_else(|| "undefined".into());
    let mut t: Vec<u8> = s.bytes().filter(|b| !matches!(b, b'\t' | b'\n' | 0x0c | b'\r' | b' ')).collect();
    if !s.is_ascii() {
        return None;
    }
    if t.len() % 4 == 0 {
        for _ in 0..2 {
            if t.last() == Some(&b'=') {
                t.pop();
            }
        }
    }
    if t.len() % 4 == 1 {
        return None;
    }
    let mut out = Vec::with_capacity(t.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in t {
        let d = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        acc = (acc << 6) | d as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

/// WebCrypto's `iterations` (`[EnforceRange] unsigned long`, required, and 0
/// refused by PBKDF2): a missing, non-finite, negative or too large count
/// throws (`None`), a fraction is cut off.
fn iterations(v: Option<&Value>) -> Option<u32> {
    let n = js::js_number(v?).trunc();
    if !n.is_finite() || !(0.0..=u32::MAX as f64).contains(&n) || n == 0.0 {
        return None;
    }
    Some(n as u32)
}

/// `parseInt(raw, 10)`: leading white space, a sign, the digits up to the
/// first other character; none is NaN.
fn parse_int(raw: &str) -> f64 {
    let t = raw.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let (sign, rest) = match t.as_bytes().first() {
        Some(b'-') => (-1.0, &t[1..]),
        Some(b'+') => (1.0, &t[1..]),
        _ => (1.0, t),
    };
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    if digits.is_empty() {
        return f64::NAN;
    }
    sign * digits.parse::<f64>().unwrap_or(f64::NAN)
}

/// Constant-time comparison (`timingSafeEqual`).
/// The platform's PBKDF2 output: base64 of exactly 32 bytes.
fn derived_bytes(b64: &str) -> Result<Vec<u8>, CoreError> {
    crypto::b64_decode(b64).ok().filter(|b| b.len() == 32).ok_or_else(|| CoreError::Format("app lock: derived must be 32 bytes".into()))
}

fn same_bytes(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

impl AppLock {
    // ── the factor record ───────────────────────────────────────────────────

    pub fn active(&self, cx: &Context) -> bool {
        read_state(cx).is_some_and(|s| truthy(member(Some(&s.value), "pin")) || truthy(member(Some(&s.value), "biometric")))
    }

    pub fn pin_enabled(&self, cx: &Context) -> bool {
        read_state(cx).is_some_and(|s| truthy(member(Some(&s.value), "pin")))
    }

    pub fn biometric_enabled(&self, cx: &Context) -> bool {
        read_state(cx).is_some_and(|s| truthy(member(Some(&s.value), "biometric")))
    }

    /// 1445: not stored = no lock. A green „PIN set" for a lock that lies
    /// nowhere would open the app at the next start (P16, S16).
    fn write_state(cx: &Context, text: &str) -> bool {
        cx.store.put(&keys::AREGOLAND_APP_LOCK, text.as_bytes()).is_ok()
    }

    /// Switching a factor off. If it is the last one the record goes; if the
    /// store refuses, the safe direction holds — the lock stays (`ret` false).
    fn disable(&self, cx: &Context, factor: &str) -> bool {
        let Some(s) = read_state(cx) else { return true };
        let other = if factor == "pin" { "biometric" } else { "pin" };
        // `delete s[factor]` — on an object; an array has neither member.
        if !truthy(member(Some(&s.value), other)) {
            let _ = cx.store.remove(&keys::AREGOLAND_APP_LOCK);
            return true;
        }
        Self::write_state(cx, &state_with(&s, factor, None))
    }

    fn enable_pin(&self, cx: &Context, pin: &str, salt: Option<&str>, derived: Option<&str>) -> Result<bool, CoreError> {
        if !is_valid_pin(pin) {
            return Err(CoreError::Refused("pin_format"));
        }
        let salt: [u8; 16] = match salt {
            Some(b64) => crypto::b64_decode(b64).ok().and_then(|b| b.try_into().ok()).ok_or_else(|| CoreError::Format("app lock: salt must be 16 bytes".into()))?,
            None => crypto::random::<16>().map_err(|e| CoreError::Format(e.to_string()))?,
        };
        let hash = match derived {
            Some(d) => derived_bytes(d)?,
            None => crypto::pbkdf2_sha256(pin.as_bytes(), &salt, APP_LOCK_PIN_ITERATIONS, 32).map_err(|e| CoreError::Format(e.to_string()))?.to_vec(),
        };
        let record = format!("{{\"saltB64\":{},\"hashB64\":{},\"iters\":{}}}", js_str(&crypto::b64(&salt)), js_str(&crypto::b64(&hash)), APP_LOCK_PIN_ITERATIONS);
        let text = match read_state(cx) {
            Some(s) => state_with(&s, "pin", Some(record)),
            None => format!("{{\"pin\":{record}}}"),
        };
        Ok(Self::write_state(cx, &text))
    }

    fn set_biometric(&self, cx: &Context, credential_id: &str) -> bool {
        let part = format!("{{\"credentialIdB64\":{}}}", js_str(credential_id));
        let text = match read_state(cx) {
            Some(s) => state_with(&s, "biometric", Some(part)),
            None => format!("{{\"biometric\":{part}}}"),
        };
        Self::write_state(cx, &text)
    }

    /// `verifyPin`. While a wait stands nothing is checked (`false`) and
    /// nothing counted. A record that cannot be read as WebCrypto would read
    /// it (bad base64, an unusable count) is refused like the web's rejection,
    /// and counts nothing either.
    fn verify_pin(&mut self, cx: &Context, pin: &str, mono: f64, derived: Option<&str>) -> Result<bool, CoreError> {
        let Some(s) = read_state(cx) else { return Ok(false) };
        let rec = member(Some(&s.value), "pin");
        if !truthy(rec) {
            return Ok(false);
        }
        let now = cx.clock.now() as f64;
        if self.wait_ms(cx, now, mono) > 0.0 {
            return Ok(false);
        }
        let salt = atob(member(rec, "saltB64")).ok_or(CoreError::Refused("pin_record"))?;
        let expected = atob(member(rec, "hashB64")).ok_or(CoreError::Refused("pin_record"))?;
        let iters = iterations(member(rec, "iters")).ok_or(CoreError::Refused("pin_record"))?;
        let candidate = match derived {
            Some(d) => derived_bytes(d)?,
            None => crypto::pbkdf2_sha256(pin.as_bytes(), &salt, iters, 32).map_err(|_| CoreError::Refused("pin_record"))?.to_vec(),
        };
        let ok = same_bytes(&candidate, &expected);
        if ok {
            self.clear_failures(cx);
        } else {
            self.record_failure(cx, now, mono);
        }
        Ok(ok)
    }

    // ── the brake (2941j) ───────────────────────────────────────────────────
    //
    // A PIN of 4 digits has 10 000 possibilities; without a brake they were
    // typed through at the lock screen in half an hour. The first
    // FREE_UNLOCK_ATTEMPTS failures are free, then each further one waits twice
    // as long as the one before (30 s, 1 min, 2 min … at most 15 min). For the
    // PIN AND the unlock value — ONE counter, or one would switch to the other
    // way. The count lies on the device (survives a restart); within a run the
    // monotonic clock counts. A hurdle at the screen, not against someone who
    // reads the store — he would have the hash anyway.

    /// `readFailures`: `{count, until}`; what is no positive number counts 0.
    fn failures(cx: &Context) -> (f64, f64) {
        let p = parsed(cx, &keys::AREGOLAND_APP_LOCK_FAILURES);
        let count = member(p.as_ref(), "count").and_then(Value::as_f64).filter(|c| *c > 0.0).map(f64::floor).unwrap_or(0.0);
        let until = member(p.as_ref(), "until").and_then(Value::as_f64).filter(|u| u.is_finite()).unwrap_or(0.0);
        (count, until)
    }

    /// `unlockWaitMs`: 2941bj — the stored deadline is capped, or a clock set
    /// back after a failed PIN would lock a PIN-only person out for as long as
    /// the jump.
    fn wait_ms(&self, cx: &Context, now: f64, mono: f64) -> f64 {
        let persisted = UNLOCK_MAX_WAIT_MS.min(0f64.max(Self::failures(cx).1 - now));
        let session = 0f64.max(self.session_wait_until - mono);
        persisted.max(session)
    }

    /// `recordUnlockFailure`: the wait now due. A counter the store refuses
    /// still holds for the session.
    fn record_failure(&mut self, cx: &Context, now: f64, mono: f64) -> f64 {
        let count = Self::failures(cx).0.max(self.session_failures) + 1.0;
        let over = count - FREE_UNLOCK_ATTEMPTS;
        let wait = if over > 0.0 { UNLOCK_MAX_WAIT_MS.min(UNLOCK_BASE_WAIT_MS * 2f64.powf(over - 1.0)) } else { 0.0 };
        let until = if wait != 0.0 { now + wait } else { 0.0 };
        let landed = cx.store.put(&keys::AREGOLAND_APP_LOCK_FAILURES, format!("{{\"count\":{},\"until\":{}}}", js_num(count), js_num(until)).as_bytes()).is_ok();
        // The store is the count while it takes the counter; only a refused
        // write leaves the run to count on (3642bt).
        self.session_failures = if landed { 0.0 } else { count };
        if wait != 0.0 {
            self.session_wait_until = mono + wait;
        }
        wait
    }

    /// `clearUnlockFailures`: after a successful unlock, count and deadline go.
    fn clear_failures(&mut self, cx: &Context) {
        self.session_wait_until = 0.0;
        self.session_failures = 0.0;
        let _ = cx.store.remove(&keys::AREGOLAND_APP_LOCK_FAILURES);
    }

    /// `resetAppLock` (316b): PIN and biometrics go at once; account and keys
    /// stay untouched (the lock is no identity factor).
    fn reset(&mut self, cx: &Context) {
        let _ = cx.store.remove(&keys::AREGOLAND_APP_LOCK);
        self.clear_failures(cx);
    }

    /// `shortPinHintDue` (2941): only after an unlock with a PIN shorter than
    /// a new one may be, and only once — asking marks it shown, whatever the
    /// person does with it (no forced reset, no nagging).
    fn hint(&self, cx: &Context, pin: &str) -> bool {
        if pin.encode_utf16().count() >= PIN_MIN_DIGITS {
            return false;
        }
        if raw(cx, &keys::AREGOLAND_APP_LOCK_SHORT_PIN_HINT).as_deref() == Some("shown") {
            return false;
        }
        let _ = cx.store.put(&keys::AREGOLAND_APP_LOCK_SHORT_PIN_HINT, b"shown");
        true
    }

    /// The outcome of the recovery with the unlock secret (316b, since 1077
    /// local only — no server answer decides). „No value" comes first: with
    /// nothing that could ever open, the person must not run against
    /// „mismatch" forever. Then the same brake as at the PIN (one counter);
    /// `wait` checks nothing and counts nothing.
    fn recover(&mut self, cx: &Context, no_value: bool, input_matches: bool, mono: f64) -> &'static str {
        if no_value {
            return "no_value";
        }
        let now = cx.clock.now() as f64;
        if self.wait_ms(cx, now, mono) > 0.0 {
            return "wait";
        }
        if !input_matches {
            self.record_failure(cx, now, mono);
            return "mismatch";
        }
        self.reset(cx);
        "ok"
    }

    // ── auto-lock (574d) ────────────────────────────────────────────────────

    /// `getAutoLockSettings`: works only where a lock is set up at all (the
    /// web's hook checks at run time).
    pub fn auto_lock(&self, cx: &Context) -> Value {
        let p = parsed(cx, &keys::AREGOLAND_APP_LOCK_AUTO);
        let idle = member(p.as_ref(), "idleMs").and_then(Value::as_f64).filter(|n| (AUTO_LOCK_MIN_IDLE_MS..=AUTO_LOCK_MAX_IDLE_MS).contains(n)).unwrap_or(DEFAULT_IDLE_MS);
        json!({
            "idleEnabled": truthy(member(p.as_ref(), "idleEnabled")),
            "idleMs": num(idle),
            "lockOnBackground": truthy(member(p.as_ref(), "lockOnBackground")),
        })
    }

    // ── the device-loss switches (574) ──────────────────────────────────────

    /// `getSecurityLockSettings`.
    pub fn security(&self, cx: &Context) -> Value {
        let p = parsed(cx, &keys::AREGOLAND_SECURITY_LOCK);
        let window = member(p.as_ref(), "lastContactWindowMs").map(js::js_number).unwrap_or(f64::NAN);
        json!({
            "offlineLockEnabled": truthy(member(p.as_ref(), "offlineLockEnabled")),
            "lastContactLockEnabled": truthy(member(p.as_ref(), "lastContactLockEnabled")),
            "lastContactWindowMs": num(if window.is_finite() && window > 0.0 { window } else { DEFAULT_CONTACT_WINDOW_MS }),
            "lastContactEudiEnabled": truthy(member(p.as_ref(), "lastContactEudiEnabled")),
        })
    }

    /// `setSecurityLockSettings`. Refused by the store: nothing else happens —
    /// no stamp, no latch released — and the caller leaves the switch as it
    /// was (2941j).
    fn set_security(&mut self, cx: &Context, record: &str) -> Result<AppLockDone, CoreError> {
        let next = js::parse(record).ok_or_else(|| CoreError::Format("security lock: record is no JSON".into()))?;
        if cx.store.put(&keys::AREGOLAND_SECURITY_LOCK, record.as_bytes()).is_err() {
            return Ok(AppLockDone::quiet(json!(false)));
        }
        let mut events = Vec::new();
        let on = truthy(member(Some(&next), "lastContactLockEnabled"));
        // Switching switch 2 on sets a stamp if there is none — „no contact
        // since the beginning" would lock at once (no reference point is no loss).
        if on && Self::stamp(cx) <= 0.0 {
            self.contact(cx, &mut events);
        }
        // Switching the day lock or its escalation off releases a resting
        // latch; otherwise a latch would stay for a lock that no longer exists.
        // Switching is only possible in the unlocked app (the latch stills the
        // whole app), so this opens no back door.
        if !on || !truthy(member(Some(&next), "lastContactEudiEnabled")) {
            let _ = cx.store.remove(&keys::AREGOLAND_LAST_CONTACT_LOCKED);
        }
        events.push(EVENT_SECURITY_CHANGED);
        Ok(AppLockDone { ret: json!(true), events })
    }

    /// `recordContact`: „now" as the last valid contact, at the success points
    /// that run anyway (no polling). Throttled to ~2 s — but only while the
    /// clock runs forward (2941j): after it was set back, the next real
    /// contact must heal the stamp.
    fn contact(&mut self, cx: &Context, events: &mut Vec<&'static str>) {
        let now = cx.clock.now();
        if now >= self.last_stamp_at && now - self.last_stamp_at < CONTACT_THROTTLE_MS {
            return;
        }
        self.last_stamp_at = now;
        let _ = cx.store.put(&keys::AREGOLAND_LAST_CONTACT, now.to_string().as_bytes());
        events.push(EVENT_SECURITY_CONTACT);
    }

    /// The last contact's stamp (ms), 0 when there is none.
    fn stamp(cx: &Context) -> f64 {
        let n = raw(cx, &keys::AREGOLAND_LAST_CONTACT).filter(|r| !r.is_empty()).map(|r| parse_int(&r)).unwrap_or(0.0);
        if n.is_finite() && n > 0.0 {
            n
        } else {
            0.0
        }
    }

    /// `isContactStale`: without a stamp one is set NOW and the answer is no —
    /// a missing reference point never locks. A stamp well in the future means
    /// the clock was set back past the last contact (2941j): that counts as
    /// stale, or setting the clock back would be the way through.
    fn stale(&mut self, cx: &Context, window_ms: f64, events: &mut Vec<&'static str>) -> bool {
        let last = Self::stamp(cx);
        if last <= 0.0 {
            self.contact(cx, events);
            return false;
        }
        let now = cx.clock.now() as f64;
        if last - now > CLOCK_BACK_TOLERANCE_MS {
            return true;
        }
        now - last >= window_ms
    }

    /// `isLastContactLatched` (1011c): the latch lies in the store — a restart
    /// must not be the way past it, nor bringing a stolen device online.
    pub fn latched(&self, cx: &Context) -> bool {
        raw(cx, &keys::AREGOLAND_LAST_CONTACT_LOCKED).is_some()
    }

    /// `latchLastContactLock`: idempotent, the first time stays.
    fn latch(&self, cx: &Context) {
        if !self.latched(cx) {
            let _ = cx.store.put(&keys::AREGOLAND_LAST_CONTACT_LOCKED, js::iso(cx.clock.now()).as_bytes());
        }
    }

    /// `unlockLastContactByEudi`: the latch goes AND a fresh stamp is written —
    /// past the throttle, which could swallow exactly this write; without it
    /// the latch would rest again at the next tick.
    fn unlock_eudi(&self, cx: &Context) {
        let _ = cx.store.remove(&keys::AREGOLAND_LAST_CONTACT_LOCKED);
        let _ = cx.store.put(&keys::AREGOLAND_LAST_CONTACT, cx.clock.now().to_string().as_bytes());
    }

    // ── the face ────────────────────────────────────────────────────────────

    pub fn read(&self, cx: &Context) -> AppLockRead {
        AppLockRead {
            active: self.active(cx),
            pin_enabled: self.pin_enabled(cx),
            biometric_enabled: self.biometric_enabled(cx),
            locked_now: self.locked_now,
            auto_lock: self.auto_lock(cx),
            security: self.security(cx),
            latched: self.latched(cx),
        }
    }

    pub fn query(&self, cx: &Context, q: AppLockQuery) -> Result<Value, CoreError> {
        Ok(match q {
            AppLockQuery::Active {} => json!(self.active(cx)),
            AppLockQuery::PinEnabled {} => json!(self.pin_enabled(cx)),
            AppLockQuery::BiometricEnabled {} => json!(self.biometric_enabled(cx)),
            AppLockQuery::Biometric {} => {
                let s = read_state(cx);
                let b = s.as_ref().and_then(|s| member(Some(&s.value), "biometric"));
                json!({ "enabled": truthy(b), "credentialIdB64": member(b, "credentialIdB64").cloned().unwrap_or(Value::Null) })
            }
            AppLockQuery::WaitMs { at, mono } => num(self.wait_ms(cx, at.unwrap_or(cx.clock.now() as f64), mono)),
            AppLockQuery::LockedNow {} => json!(self.locked_now),
            AppLockQuery::AutoLock {} => self.auto_lock(cx),
            AppLockQuery::Security {} => self.security(cx),
            AppLockQuery::Latched {} => json!(self.latched(cx)),
            AppLockQuery::PinFormat { pin } => json!(is_valid_pin(&pin)),
            AppLockQuery::PinParams { mono } => {
                let s = read_state(cx);
                let rec = s.as_ref().and_then(|s| member(Some(&s.value), "pin"));
                if !truthy(rec) || self.wait_ms(cx, cx.clock.now() as f64, mono) > 0.0 {
                    Value::Null
                } else {
                    json!({ "saltB64": member(rec, "saltB64").cloned().unwrap_or(Value::Null), "iters": member(rec, "iters").cloned().unwrap_or(Value::Null) })
                }
            }
            AppLockQuery::Constants {} => json!({
                "pinMinDigits": PIN_MIN_DIGITS,
                "pinLegacyMinDigits": PIN_LEGACY_MIN_DIGITS,
                "freeUnlockAttempts": num(FREE_UNLOCK_ATTEMPTS),
                "autoLockMinIdleMs": num(AUTO_LOCK_MIN_IDLE_MS),
                "autoLockMaxIdleMs": num(AUTO_LOCK_MAX_IDLE_MS),
            }),
        })
    }

    pub fn act(&mut self, cx: &Context, action: AppLockAction) -> Result<AppLockDone, CoreError> {
        let mut events = Vec::new();
        let ret = match action {
            AppLockAction::EnablePin { pin, salt, derived } => json!(self.enable_pin(cx, &pin, salt.as_deref(), derived.as_deref())?),
            AppLockAction::DisablePin {} => json!(self.disable(cx, "pin")),
            AppLockAction::SetBiometric { credential_id_b64 } => json!(self.set_biometric(cx, &credential_id_b64)),
            AppLockAction::DisableBiometric {} => json!(self.disable(cx, "biometric")),
            AppLockAction::VerifyPin { pin, mono, derived } => json!(self.verify_pin(cx, &pin, mono, derived.as_deref())?),
            AppLockAction::RecordFailure { at, mono } => num(self.record_failure(cx, at.unwrap_or(cx.clock.now() as f64), mono)),
            AppLockAction::ClearFailures {} => {
                self.clear_failures(cx);
                Value::Null
            }
            AppLockAction::Reset {} => {
                self.reset(cx);
                Value::Null
            }
            AppLockAction::Hint { pin } => json!(self.hint(cx, &pin)),
            AppLockAction::SetAuto { record } => json!(cx.store.put(&keys::AREGOLAND_APP_LOCK_AUTO, record.as_bytes()).is_ok()),
            AppLockAction::SetLocked { locked } => {
                if self.locked_now != locked {
                    self.locked_now = locked;
                    events.push(EVENT_LOCK_STATE);
                }
                Value::Null
            }
            AppLockAction::Recover { no_value, input_matches, mono } => json!(self.recover(cx, no_value, input_matches, mono)),
            AppLockAction::SetSecurity { record } => return self.set_security(cx, &record),
            AppLockAction::Contact {} => {
                self.contact(cx, &mut events);
                Value::Null
            }
            AppLockAction::Stale { window_ms } => json!(self.stale(cx, window_ms, &mut events)),
            AppLockAction::Latch {} => {
                self.latch(cx);
                Value::Null
            }
            AppLockAction::UnlockEudi {} => {
                self.unlock_eudi(cx);
                events.push(EVENT_SECURITY_CHANGED);
                Value::Null
            }
        };
        Ok(AppLockDone { ret, events })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atob_as_browsers_read_it() {
        assert_eq!(atob(Some(&json!("QUJD"))), Some(b"ABC".to_vec()));
        assert_eq!(atob(Some(&json!(" QU\nJD "))), Some(b"ABC".to_vec()));
        assert_eq!(atob(Some(&json!("QUI="))), Some(b"AB".to_vec()));
        assert_eq!(atob(Some(&json!("QUI"))), Some(b"AB".to_vec()));
        assert_eq!(atob(Some(&json!("QUJ"))), Some(b"AB".to_vec()), "spare bits are dropped");
        assert_eq!(atob(Some(&json!("null"))), Some(vec![0x9e, 0xe9, 0x65]));
        assert_eq!(atob(None), None, "\"undefined\" has 9 characters");
        assert_eq!(atob(Some(&json!("abcde"))), None);
        assert_eq!(atob(Some(&json!("@@@@"))), None);
        assert_eq!(atob(Some(&json!("QU=I"))), None);
    }

    #[test]
    fn iterations_as_webcrypto_takes_them() {
        assert_eq!(iterations(Some(&json!(1000))), Some(1000));
        assert_eq!(iterations(Some(&json!("1000"))), Some(1000));
        assert_eq!(iterations(Some(&json!(1000.75))), Some(1000));
        for v in [json!(0), json!(-1), json!(4_294_967_296u64), json!("x"), json!(null), json!({})] {
            assert_eq!(iterations(Some(&v)), None, "{v}");
        }
        assert_eq!(iterations(None), None);
    }

    #[test]
    fn parse_int_as_javascript() {
        assert_eq!(parse_int("  123abc"), 123.0);
        assert_eq!(parse_int("1e5"), 1.0);
        assert_eq!(parse_int("-5"), -5.0);
        assert!(parse_int("x").is_nan());
    }

    #[test]
    fn restringify_keeps_javascripts_order_and_forms() {
        assert_eq!(restringify(r#"{"x":1.50,"2":[1.0, {"b":1,"a":"ä"}],"x":2}"#), r#"{"2":[1,{"b":1,"a":"ä"}],"x":2}"#);
        assert_eq!(restringify("[1, {\"a\":2.50}]"), "[1,{\"a\":2.5}]");
    }
}
