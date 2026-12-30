//! The signed server API (N2, 3642l): every HTTP route of the signaling
//! server that asks *who* is calling, as data, and the sans-IO request
//! builder and response reader around it.
//!
//! Counterparts: `src/app/lib/server-base.ts` (where a request goes — here
//! the driver's base), `src/app/auth/crypto.ts` `signData` (the signature),
//! `src/app/lib/proof-headers.ts` (signed GETs), `src/app/auth/session-token.ts`
//! and `src/app/lib/identities/haus-identity.ts` `keepSessionTokenOf` (the
//! bearer token), `src/app/lib/signal/push-wakeup.ts` `pushSignedStringV2`,
//! and on the server `signaling-server/server.js`: `verifyIdentityOwnership`,
//! `verifyEcdsaSignature(WithJwk)`, `verifyWebAuthnAssertion`,
//! `deviceIdSelfCertifies`, `suppliedKeyAnchorError`, `callerIsDevice`,
//! `provenCallerFromSession`, `issueSessionToken`, `proofField`,
//! `verifyPushRequest`, `isTimestampFresh`. The web side is documented on
//! card 2 (§2.9 transport) and card 6 (house routes); the forms below are
//! the server's, read line by line (2026-10-23).
//!
//! ```text
//! ── who signs, how ────────────────────────────────────────────────────────
//! signature  software / Android keystore: base64( ECDSA-P256-SHA256(utf8(canonical)) r ‖ s )
//!            WebAuthn: "WA1:" + b64url(JSON {s, a, c})   (formats::account)
//! key        1. the key the device proved on its live WS login (server memory,
//!               onlineIdentityKeys) — or, for a granted house node, its node key
//!            2. a self-certifying public JWK in the request: its device id
//!               (SHA-256(raw point)[0..12], hex) must equal the claimed 24-hex id
//!            3. node routes: the node's own key (announce: in the body;
//!               confirm: the stored node row)
//! stamp      ms digits (pipe routes) or `toISOString()` (concat and push routes);
//!            fresh = |server now − stamp| ≤ window (5 min; 60 s for the
//!            moderation and node routes). No nonce: inside the window the
//!            same request is accepted again; the window and the route tag in
//!            the canonical string are the replay guard.
//!
//! ── the canonical strings (Canon) ─────────────────────────────────────────
//! Pipe     "<tag>|<f1>|<f2>|…|<stamp>"                    e.g. contact-request|<sender>|<target>|<ts>
//! PushV2   "aregoland/<route>/v2|<f1>|…"  + body sig_v: 2   (legacy push strings refused since 2955br)
//! Concat   "<f1><literal><f2>…<stamp>"                    e.g. <id>device_hold_<action><target><iso>
//!
//! ── where the proof travels (Carrier) ─────────────────────────────────────
//! Body     JSON {…, signature, timestamp, <key field>: JWK}      (field names per route)
//! Headers  x-aregoland-signature, x-aregoland-timestamp, x-aregoland-pubkey (JSON JWK)
//!          (GET; the old query form is refused since 2955br)
//! Query    ?sig=&ts=&pubkey=   (no route writes it since 3642at; /fsk/status still reads it as legacy)
//! the signer's id: a body field, the x-aregoland-id header, a path segment,
//! a query value, or `payload` (base64 JSON {deviceId, publicKeyJwk}).
//!
//! ── the session token ─────────────────────────────────────────────────────
//! issued:   WS `auth_identity_ok` / `auth_ok` {session_token} — only to a
//!           proven login (authOwner), one token per device for all its lines,
//!           12 h absolute, stored by SHA-256 on the server (3471k)
//! sent:     header x-session-token
//! proves:   the device it was issued to — nothing else. `callerIsDevice`
//!           routes take it in place of a signature when it belongs to the id
//!           the body names; session routes take nothing else.
//! refused:  401 — the token is dropped (only if it is still the current one)
//!           and the line logs in again (TS dropRefusedSessionToken, 3359).
//! ```
//!
//! The machine: [`Call`] → [`ApiCall::start`] → [`Step::Sign`] (the
//! canonical string; any signer — the core's software key or the shell's
//! WebAuthn/keystore) → [`ApiCall::signed`] → [`Step::Send`] → the driver's
//! [`HttpResponse`] → [`ApiCall::on_response`] → [`Step::Done`], or one
//! fresh-stamp retry after `timestamp_skew`, or the signed way after a
//! refused token. The routes are in [`routes::ROUTES`]; [`verify`] is the
//! server's check mirrored (for the attack tests and for a node that checks
//! a peer's signed request).

pub mod routes;
pub mod verify;

use serde_json::{Map, Value};

use super::{HttpRequest, HttpResponse, Method, Millis};
use crate::crypto::P256Secret;
use crate::formats::account;
use crate::formats::cloud::parse_iso_ms;

// ── the catalogue's types ───────────────────────────────────────────────────

/// One route of the server: signed, session-bound, or open (no proof).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Route {
    /// A stable name — the route tag where the canonical string has one.
    pub name: &'static str,
    pub method: Method,
    /// `/spaces/{}/pay`: each `{}` is one path segment (encodeURIComponent).
    /// No query part; queries are [`Call::query`].
    pub path: &'static str,
    pub auth: Auth,
    /// The route reads an `x-support-request` id ([`Call::request_id`]; 6095):
    /// the server derives the ticket from it, so a retry after a timeout gets
    /// the ticket that already stands instead of a second issue.
    pub request_id: bool,
    /// One fixed header the route always carries (6097aw: the server tells
    /// „Jetzt senden" from the daily diagnostics send by
    /// `x-diagnostics-kind: manual`, before it reads the body).
    pub header: Option<(&'static str, &'static str)>,
    /// The route reads a presence proof ([`Call::presence`], 1349e): the
    /// 28 characters a contact QR carries beside its short code, sent as
    /// [`PRESENCE_HEADER`] so the server knows the code was scanned in
    /// person and not typed (the scan's lower level gate).
    pub presence: bool,
}

/// The header that names one support request (server `readSupportRequestId`).
pub const REQUEST_ID_HEADER: &str = "x-support-request";

/// The header that carries a contact QR's presence proof (share.ts
/// `redeemShortCode`): a header, never the address — an address lands in
/// every access log on the way, and the proof is the code's key for five
/// minutes.
pub const PRESENCE_HEADER: &str = "x-arego-presence";

/// The presence proof's form (share.ts `PRESENCE_PROOF_RE`): 28 of A–Z and 2–9.
pub fn presence_ok(p: &str) -> bool {
    p.len() == 28 && p.bytes().all(|b| b.is_ascii_uppercase() || (b'2'..=b'9').contains(&b))
}

/// The server's form of a request id: 32 lowercase hex digits (anything
/// else is answered 400 `invalid_request_id`).
pub fn request_id_ok(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// How the server learns who calls.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Auth {
    /// `x-session-token` only (`provenCallerFromSession`).
    Session,
    /// A signature (`verifyIdentityOwnership` / `verifyEcdsaSignature`).
    Signed(Sig),
    /// `callerIsDevice`: the session token of the id the request names, or
    /// else the signature.
    SessionOrSigned(Sig),
    /// Any proven caller's token stands alone (`/identity/list`:
    /// `provenCallerFromSession` first, the signature only without one) — the
    /// body need not name the caller.
    SessionElseSigned(Sig),
    /// Both: a signature for the act, the token for the caller.
    SessionAndSigned(Sig),
    /// The signature proves; the token rides along when one is held and only
    /// lifts a limit (`/space-channel-acl`: 1 MiB body instead of 8 KiB).
    SignedWithToken(Sig),
    /// A house node's own key (`verifySignatureWithJwk` / stored node key).
    NodeKey(Sig),
    /// No proof at all: the server answers anyone (`/attestation/challenge`,
    /// 589e — a nonce that is worthless without the hardware that bakes it
    /// into a key). Never signed, never a token (4476x).
    Open,
}

impl Auth {
    pub fn sig(&self) -> Option<&Sig> {
        match self {
            Auth::Session | Auth::Open => None,
            Auth::Signed(s) | Auth::SessionOrSigned(s) | Auth::SessionElseSigned(s) | Auth::SessionAndSigned(s) | Auth::SignedWithToken(s) | Auth::NodeKey(s) => Some(s),
        }
    }
    pub fn takes_session(&self) -> bool {
        matches!(self, Auth::Session | Auth::SessionOrSigned(_) | Auth::SessionElseSigned(_) | Auth::SessionAndSigned(_) | Auth::SignedWithToken(_))
    }
    pub fn needs_session(&self) -> bool {
        matches!(self, Auth::Session | Auth::SessionAndSigned(_))
    }
}

/// One signature scheme of one route.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Sig {
    pub canon: Canon,
    /// Older canonical forms the server still accepts (soft-block v2/bare,
    /// space-ban v2/bare, guardian setting without fsk). The builder never
    /// writes them; [`verify`] reads them as the server does.
    pub accepted: &'static [Canon],
    pub signer: Signer,
    pub stamp: Stamp,
    pub window_ms: i64,
    pub carrier: Carrier,
    /// Which keys the server tries.
    pub key: KeySource,
    /// A body field that must carry the signer's id as well (the header-named
    /// routes: `x-aregoland-id` == `set_by` / `revoked_by` / `claimed_by` /
    /// `granted_by` / `renamed_by`, else 401 `*_mismatch`).
    pub echo: Option<&'static str>,
}

/// The parts of a canonical string.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Canon {
    /// `tag|p1|p2|…` — the stamp is one of the parts (`Part::Ts`).
    Pipe(&'static str, &'static [Part]),
    /// `aregoland/<route>/v2|p1|…` (`pushSignedStringV2`).
    PushV2(&'static str, &'static [Part]),
    /// The parts back to back.
    Concat(&'static [Part]),
}

/// One part of a canonical string, read from the request itself — so the
/// builder and the server's check derive the same string from the same
/// bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    /// A literal.
    L(&'static str),
    /// The stamp text as sent.
    Ts,
    /// The signer's id.
    Id,
    /// Path segment i (decoded).
    P(usize),
    /// `String(body[name])` (JS), '' when absent.
    F(&'static str),
    /// `body[name] ? 1 : 0`.
    B(&'static str),
    /// `JSON.stringify(body[name])`.
    J(&'static str),
    /// `JSON.stringify(normalizeFskLevels(body[name]))` — an age-level set as
    /// the server reads it: the known levels in their order, each once; a
    /// single number means „from this level up" (3642at, `space-fsk-set`).
    /// The signed string is over the SET, so the order and repeats a caller
    /// sends cannot break the signature.
    FskSet(&'static str),
    /// `encodeURIComponent(String(body[name] ?? ''))`.
    E(&'static str),
    /// A query value, '' when absent.
    Q(&'static str),
    /// `String(body[a][b]…)` — down a path (`payload.space_id`, `statement.old.device_id`).
    D(&'static [&'static str]),
    /// `body[a][b] ? 1 : 0`.
    B2(&'static str, &'static str),
    /// `body[name] ? 'yes' : 'no'`.
    YesNo(&'static str),
    /// `body[name] === value ? then : else` (push-call `callType`: video, else audio).
    IsStr(&'static str, &'static str, &'static str, &'static str),
    /// `text` only when `body[name] === true` (push-sync-wakeup `seen`).
    OptTrue(&'static str, &'static str),
    /// Path segment i, raw and upper-cased (`/invite/<code>`: `toUpperCase().trim()`).
    PUp(usize),
    /// server `canonicalAclsHash(body[name])`: hex SHA-256 of
    /// JSON.stringify([{c: channel_id, r: sorted reader_ids}] sorted by c, empty c dropped).
    AclsHash(&'static str),
    /// Only when `body[name]` is a non-empty string (else nothing): optional
    /// trailing fields of the push routes (`wake_key`, the group `kind`).
    Opt(&'static str),
    /// Only when `body[name] === value`: `kind: 'seen'` of sync-wakeup.
    OptEq(&'static str, &'static str),
    /// `test === true ? '1' : '0'`.
    True(&'static str),
    /// `String(Math.floor(Number(v)) || 0)`.
    Int(&'static str),
    /// childSwitchesSignedValues (POST /child-settings).
    Switches,
}

/// Where the signer's id stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Signer {
    Body(&'static str),
    Header,
    Path(usize),
    Query(&'static str),
    /// base64 JSON in `body.payload`: `deviceId` (key `publicKeyJwk` inside).
    Payload,
    /// Down a path in the body: `payload.sender_device_id` (space-sender-key-share).
    BodyPath(&'static [&'static str]),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stamp {
    /// `Date.now()` — a JSON number in a body, digits in a header.
    Ms,
    /// `new Date().toISOString()`.
    Iso,
    /// No stamp at all (`/support/report-proof`: the token names the caller,
    /// the signature binds only id and fingerprint).
    None,
}

/// Where signature, stamp and public key travel.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Carrier {
    Body { sig: &'static str, ts: &'static str, key: Option<&'static str> },
    Headers,
    Query { sig: &'static str, ts: &'static str, key: Option<&'static str> },
}

/// The body form the ~60 routes share.
pub const BODY: Carrier = Carrier::Body { sig: "signature", ts: "timestamp", key: Some("public_key_jwk") };

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeySource {
    /// Live key, else the self-certifying JWK in the request.
    LiveOrSupplied,
    /// Live key only (`verifyEcdsaSignature`).
    LiveOnly,
    /// The node's key: from the body field (announce) or the server's row.
    Node,
}

pub const WINDOW_5M: i64 = 5 * 60 * 1000;
pub const WINDOW_60S: i64 = 60 * 1000;
/// Server `SESSION_TOKEN_TTL_MS`.
pub const SESSION_TTL_MS: i64 = 12 * 60 * 60 * 1000;

pub fn route(name: &str) -> Option<&'static Route> {
    let found = routes::ROUTES.iter().find(|r| r.name == name);
    #[cfg(feature = "test-module")]
    let found = found.or_else(|| routes::TEST_ROUTES.iter().find(|r| r.name == name));
    found
}

// ── one call ────────────────────────────────────────────────────────────────

/// What a caller wants sent. The builder adds the proof.
#[derive(Debug, Clone, PartialEq)]
pub struct Call {
    pub route: &'static Route,
    /// Who signs / whose token: the own device (or the further identity).
    pub signer_id: String,
    pub path: Vec<String>,
    /// Non-proof query values, in order.
    pub query: Vec<(String, String)>,
    /// Body fields in the order the app writes them, without the proof
    /// fields (the builder adds signature, stamp, key, `sig_v`).
    pub body: Vec<(String, Value)>,
    /// The self-certifying public JWK to send (None: rely on the live key).
    pub public_jwk: Option<Value>,
    /// The support request id, sent as [`REQUEST_ID_HEADER`] where the route
    /// reads one ([`Route::request_id`]); the same id on every retry of the
    /// same request. Ignored on any other route.
    pub request_id: Option<String>,
    /// The presence proof, sent as [`PRESENCE_HEADER`] where the route reads
    /// one ([`Route::presence`]) and only of its form ([`presence_ok`]).
    pub presence: Option<String>,
}

impl Call {
    pub fn new(route: &'static Route, signer_id: &str) -> Call {
        Call { route, signer_id: signer_id.into(), path: vec![], query: vec![], body: vec![], public_jwk: None, request_id: None, presence: None }
    }
    pub fn path(mut self, seg: &str) -> Self {
        self.path.push(seg.into());
        self
    }
    pub fn query(mut self, k: &str, v: &str) -> Self {
        self.query.push((k.into(), v.into()));
        self
    }
    pub fn field(mut self, k: &str, v: impl Into<Value>) -> Self {
        self.body.push((k.into(), v.into()));
        self
    }
    pub fn request(mut self, id: &str) -> Self {
        self.request_id = Some(id.into());
        self
    }
    pub fn key(mut self, jwk: Value) -> Self {
        self.public_jwk = Some(jwk);
        self
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BuildError {
    /// The route has `{}` segments the call did not fill (or too many).
    PathArity { want: usize, got: usize },
    /// A session-only route without a token of this device.
    NoSession,
}

/// A request with every field but the signature in place.
#[derive(Debug, Clone, PartialEq)]
pub struct Prepared {
    pub route: &'static Route,
    pub signer_id: String,
    pub path: String,
    pub path_segments: Vec<String>,
    pub query: Vec<(String, String)>,
    pub body: Vec<(String, Value)>,
    pub headers: Vec<(String, String)>,
    pub stamp: Option<String>,
    /// The string to sign (None for a token-only request).
    pub canonical: Option<String>,
    public_jwk: Option<Value>,
}

/// The ordered view of a request a canonical string is read from — the
/// builder's [`Prepared`] and the verifier's parsed request both give one.
pub(crate) struct View<'a> {
    pub path: &'a [String],
    pub query: &'a [(String, String)],
    pub body: &'a Map<String, Value>,
    pub signer_id: &'a str,
    pub stamp: &'a str,
}

/// `toISOString()` of a time in ms (UTC, millisecond precision).
pub fn iso_from_ms(ms: Millis) -> String {
    let days = ms.div_euclid(86_400_000);
    let rem = ms.rem_euclid(86_400_000);
    // H. Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z",
        rem / 3_600_000,
        rem / 60_000 % 60,
        rem / 1000 % 60,
        rem % 1000
    )
}

/// Server `isTimestampFresh`: ms digits or a date `Date` parses, within the window.
pub fn stamp_ms(text: &str) -> Option<Millis> {
    let t = text.trim();
    if !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit()) {
        return t.parse().ok();
    }
    parse_iso_ms(t)
}

/// JS `encodeURIComponent`.
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// JS `String(v)` for the JSON values a body carries.
pub fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        // `String(n)`: JavaScript's own form, the exponent of 1e21 and up too (4009c).
        Value::Number(n) => match (n.as_i64(), n.as_f64()) {
            (Some(i), _) => i.to_string(),
            (None, Some(f)) => crate::transport::sync::json::js_num(f),
            _ => n.to_string(),
        },
        // `String([1,2])` = "1,2", `String({})` = "[object Object]".
        Value::Array(a) => a.iter().map(|x| if x.is_null() { String::new() } else { js_string(x) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// JS `JSON.stringify` of one value as the app writes it: keys in insertion
/// order where the core built the object, sorted for parsed ones (serde).
/// The levels of a house's set as the server reads them (`SPACE_FSK_LEVELS`).
pub const FSK_LEVELS: [i64; 5] = crate::cards::app::fsk::SPACE_FSK_LEVELS;

/// The server's `normalizeFskLevels` — the same rule as the client's, kept in
/// one place (`cards::app::fsk`, 3642bf): a number → that level and all above
/// (when it is a level); a list → the known levels JavaScript's `Number()`
/// finds in it, ascending, once; anything else or nothing known → `None`.
pub fn fsk_levels(v: &Value) -> Option<Vec<i64>> {
    crate::cards::app::fsk::normalize_fsk_levels(v)
}

pub fn js_json(v: &Value) -> String {
    serde_json::to_string(v).unwrap_or_default()
}

fn part_text(p: &Part, v: &View) -> Option<String> {
    let body = |k: &str| v.body.get(k);
    Some(match p {
        Part::L(s) => (*s).into(),
        Part::Ts => v.stamp.into(),
        Part::Id => v.signer_id.into(),
        Part::P(i) => v.path.get(*i).cloned().unwrap_or_default(),
        Part::F(k) => body(k).map(js_string).unwrap_or_default(),
        Part::B(k) => if body(k).is_some_and(truthy) { "1".into() } else { "0".into() },
        Part::J(k) => body(k).map(js_json).unwrap_or_else(|| "undefined".into()),
        Part::FskSet(k) => body(k).and_then(fsk_levels).map(|l| js_json(&Value::from(l))).unwrap_or_else(|| "null".into()),
        Part::E(k) => encode_uri_component(&body(k).filter(|x| !x.is_null()).map(js_string).unwrap_or_default()),
        Part::Q(k) => v.query.iter().find(|(n, _)| n == k).map(|(_, x)| x.clone()).unwrap_or_default(),
        Part::D(path) => {
            let mut at = path.first().and_then(|k| body(k));
            for k in path.iter().skip(1) {
                at = at.and_then(|o| o.get(*k));
            }
            at.map(js_string).unwrap_or_default()
        }
        Part::B2(a, b) => if body(a).and_then(|o| o.get(*b)).is_some_and(truthy) { "1".into() } else { "0".into() },
        Part::YesNo(k) => if body(k).is_some_and(truthy) { "yes".into() } else { "no".into() },
        Part::IsStr(k, want, t, e) => if body(k).and_then(Value::as_str) == Some(*want) { (*t).into() } else { (*e).into() },
        Part::OptTrue(k, t) => if body(k) == Some(&Value::Bool(true)) { (*t).into() } else { return None },
        Part::PUp(i) => v.path.get(*i).map(|x| encode_uri_component(x).to_uppercase().trim().to_string()).unwrap_or_default(),
        Part::AclsHash(k) => acls_hash(body(k)),
        Part::Opt(k) => match body(k) {
            Some(Value::String(s)) if !s.is_empty() => s.clone(),
            _ => return None,
        },
        Part::OptEq(k, want) => match body(k) {
            Some(Value::String(s)) if s == want => s.clone(),
            _ => return None,
        },
        Part::True(k) => if body(k) == Some(&Value::Bool(true)) { "1".into() } else { "0".into() },
        Part::Int(k) => {
            let n = body(k).and_then(js_number).map(f64::floor).unwrap_or(0.0);
            if n == 0.0 || !n.is_finite() { "0".into() } else { format!("{}", n as i64) }
        }
        Part::Switches => {
            let flag = |k: &str| match body(k) { None => "-".to_string(), Some(x) => if truthy(x) { "1".into() } else { "0".into() } };
            let num = |k: &str| match body(k) { None => "-".to_string(), Some(x) => js_string(x) };
            format!("nickname_self_edit={}|calls_enabled={}|max_call_participants={}", flag("nickname_self_edit"), flag("calls_enabled"), num("max_call_participants"))
        }
    })
}

/// server.js `canonicalAclsHash`.
pub fn acls_hash(acls: Option<&Value>) -> String {
    let mut norm: Vec<(String, Vec<String>)> = acls
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .map(|e| {
                    let c = e.get("channel_id").filter(|x| !x.is_null()).map(js_string).unwrap_or_default();
                    let mut r: Vec<String> = e.get("reader_ids").and_then(Value::as_array).map(|x| x.iter().map(js_string).collect()).unwrap_or_default();
                    // JS default sort: by UTF-16 code units; ids are ASCII.
                    r.sort();
                    (c, r)
                })
                .filter(|(c, _)| !c.is_empty())
                .collect()
        })
        .unwrap_or_default();
    norm.sort_by(|a, b| a.0.cmp(&b.0));
    let text = format!(
        "[{}]",
        norm.iter()
            .map(|(c, r)| format!("{{\"c\":{},\"r\":{}}}", js_json(&Value::String(c.clone())), js_json(&Value::from(r.clone()))))
            .collect::<Vec<_>>()
            .join(",")
    );
    crate::crypto::hex(&crate::crypto::sha256(&[text.as_bytes()]))
}

fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

fn js_number(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        Value::Bool(b) => Some(*b as u8 as f64),
        _ => None,
    }
}

/// The canonical string of one scheme over one request view.
pub(crate) fn canonical_of(canon: &Canon, v: &View) -> String {
    let texts = |parts: &[Part]| parts.iter().filter_map(|p| part_text(p, v)).collect::<Vec<_>>();
    match canon {
        Canon::Pipe(tag, parts) => {
            let mut all = vec![(*tag).to_string()];
            all.extend(texts(parts));
            all.join("|")
        }
        Canon::PushV2(route, parts) => format!("aregoland/{route}/v2|{}", texts(parts).join("|")),
        Canon::Concat(parts) => texts(parts).concat(),
    }
}

fn fill_path(pattern: &str, segs: &[String]) -> Result<String, BuildError> {
    let want = pattern.matches("{}").count();
    if want != segs.len() {
        return Err(BuildError::PathArity { want, got: segs.len() });
    }
    let mut out = String::new();
    let mut it = segs.iter();
    let mut rest = pattern;
    while let Some(i) = rest.find("{}") {
        out.push_str(&rest[..i]);
        out.push_str(&encode_uri_component(it.next().expect("counted")));
        rest = &rest[i + 2..];
    }
    out.push_str(rest);
    Ok(out)
}

fn query_string(q: &[(String, String)]) -> String {
    // URLSearchParams form: application/x-www-form-urlencoded.
    let enc = |s: &str| {
        let mut o = String::new();
        for b in s.bytes() {
            match b {
                b' ' => o.push('+'),
                b if b.is_ascii_alphanumeric() || b"*-._".contains(&b) => o.push(b as char),
                b => o.push_str(&format!("%{b:02X}")),
            }
        }
        o
    };
    q.iter().map(|(k, v)| format!("{}={}", enc(k), enc(v))).collect::<Vec<_>>().join("&")
}

fn body_map(body: &[(String, Value)]) -> Map<String, Value> {
    body.iter().cloned().collect()
}

/// JSON text of an ordered body (JSON.stringify of an object literal).
pub fn body_json(body: &[(String, Value)]) -> String {
    let parts: Vec<String> = body.iter().map(|(k, v)| format!("{}:{}", js_json(&Value::String(k.clone())), js_json(v))).collect();
    format!("{{{}}}", parts.join(","))
}

/// Put the signer's id where the route reads it (unless the caller did).
fn place_signer(sig: &Sig, call: &mut Call, headers: &mut Vec<(String, String)>) {
    if let Some(f) = sig.echo {
        if !call.body.iter().any(|(k, _)| k == f) {
            call.body.insert(0, (f.into(), Value::String(call.signer_id.clone())));
        }
    }
    match sig.signer {
        Signer::Body(f) => {
            if !call.body.iter().any(|(k, _)| k == f) {
                call.body.insert(0, (f.into(), Value::String(call.signer_id.clone())));
            }
        }
        Signer::Header => headers.push(("x-aregoland-id".into(), call.signer_id.clone())),
        Signer::Query(q) => {
            if !call.query.iter().any(|(k, _)| k == q) {
                call.query.push((q.into(), call.signer_id.clone()));
            }
        }
        Signer::BodyPath(path) => {
            // Into the (made if absent) nested object, unless the caller set it.
            let Some((first, rest)) = path.split_first() else { return };
            let Some((last, mid)) = rest.split_last() else {
                if !call.body.iter().any(|(k, _)| k == first) {
                    call.body.insert(0, ((*first).into(), Value::String(call.signer_id.clone())));
                }
                return;
            };
            if !call.body.iter().any(|(k, _)| k == first) {
                call.body.push(((*first).into(), Value::Object(Map::new())));
            }
            let Some((_, top)) = call.body.iter_mut().find(|(k, _)| k == first) else { return };
            let mut at = top;
            for k in mid {
                let Value::Object(o) = at else { return };
                at = o.entry((*k).to_string()).or_insert_with(|| Value::Object(Map::new()));
            }
            if let Value::Object(o) = at {
                o.entry((*last).to_string()).or_insert_with(|| Value::String(call.signer_id.clone()));
            }
        }
        Signer::Path(_) | Signer::Payload => {}
    }
}

/// The request id goes where the route reads one, and nowhere else; the
/// route's fixed header with it, and the presence proof where it is read.
fn place_request_id(call: &Call, headers: &mut Vec<(String, String)>) {
    if let (true, Some(id)) = (call.route.request_id, call.request_id.as_ref()) {
        headers.push((REQUEST_ID_HEADER.into(), id.clone()));
    }
    if let Some((k, v)) = call.route.header {
        headers.push((k.into(), v.into()));
    }
    if let (true, Some(p)) = (call.route.presence, call.presence.as_ref()) {
        if presence_ok(p) {
            headers.push((PRESENCE_HEADER.into(), p.clone()));
        }
    }
}

/// The time the caller wrote into the body itself: only an ISO text within
/// the route's window; anything else is none and the core's own time counts.
fn own_stamp(sig: &Sig, body: &[(String, Value)], now: Millis) -> Option<String> {
    let Carrier::Body { ts, .. } = sig.carrier else { return None };
    let text = body.iter().find(|(k, _)| k == ts)?.1.as_str()?;
    let at = stamp_ms(text)?;
    ((now - at).abs() <= sig.window_ms && iso_from_ms(at) == text).then(|| text.to_string())
}

/// Step 1: everything but the signature. `now` gives the stamp.
pub fn prepare(call: &Call, now: Millis) -> Result<Prepared, BuildError> {
    let mut call = call.clone();
    let route = call.route;
    let mut headers: Vec<(String, String)> = vec![];
    place_request_id(&call, &mut headers);
    let (stamp, canonical) = match route.auth.sig() {
        None => (None, None),
        Some(sig) => {
            place_signer(sig, &mut call, &mut headers);
            let stamp = match sig.stamp {
                Stamp::Ms => now.to_string(),
                // 4476bu: a caller whose body signs over the same time (the
                // `hold_claim` of `/identity/link`) names it; it stands once.
                Stamp::Iso => match (&sig.carrier, own_stamp(sig, &call.body, now)) {
                    (Carrier::Body { ts, .. }, Some(own)) => {
                        call.body.retain(|(k, _)| k != ts);
                        own
                    }
                    _ => iso_from_ms(now),
                },
                Stamp::None => String::new(),
            };
            // The stamp (and sig_v) stand in the body before the canonical
            // string is read, as on the server.
            if let Carrier::Body { ts, .. } = sig.carrier {
                match sig.stamp {
                    Stamp::Ms => call.body.push((ts.into(), Value::from(now))),
                    Stamp::Iso => call.body.push((ts.into(), Value::String(stamp.clone()))),
                    Stamp::None => {}
                }
            }
            if matches!(sig.canon, Canon::PushV2(..)) {
                call.body.push(("sig_v".into(), Value::from(2)));
            }
            let map = body_map(&call.body);
            let signer = signer_in(&sig.signer, &call.signer_id, &call.path, &call.query, &map);
            let view = View { path: &call.path, query: &call.query, body: &map, signer_id: &signer, stamp: &stamp };
            let c = canonical_of(&sig.canon, &view);
            (Some(stamp), Some(c))
        }
    };
    let path = fill_path(route.path, &call.path)?;
    Ok(Prepared {
        route,
        signer_id: call.signer_id.clone(),
        path,
        path_segments: call.path.clone(),
        query: call.query.clone(),
        body: call.body.clone(),
        headers,
        stamp,
        canonical,
        public_jwk: call.public_jwk.clone(),
    })
}

/// The signer id as the server reads it from the request.
pub(crate) fn signer_in(s: &Signer, fallback: &str, path: &[String], query: &[(String, String)], body: &Map<String, Value>) -> String {
    match s {
        Signer::Body(f) => body.get(*f).map(js_string).unwrap_or_default(),
        Signer::Header => fallback.into(),
        Signer::Path(i) => path.get(*i).cloned().unwrap_or_default(),
        Signer::Query(q) => query.iter().find(|(k, _)| k == q).map(|(_, v)| v.clone()).unwrap_or_default(),
        Signer::Payload => payload_of(body).and_then(|p| p.get("deviceId").and_then(Value::as_str).map(String::from)).unwrap_or_default(),
        // server: `typeof payload?.sender_device_id === 'string'`, else no signer.
        Signer::BodyPath(path) => {
            let mut at = path.first().and_then(|k| body.get(*k));
            for k in path.iter().skip(1) {
                at = at.and_then(|o| o.get(*k));
            }
            at.and_then(Value::as_str).map(String::from).unwrap_or_default()
        }
    }
}

/// `JSON.parse(Buffer.from(body.payload, 'base64'))`.
pub(crate) fn payload_of(body: &Map<String, Value>) -> Option<Value> {
    let p = body.get("payload")?.as_str()?;
    let bytes = crate::crypto::b64_decode(p).ok()?;
    serde_json::from_slice(&bytes).ok()
}

impl Prepared {
    /// Step 2: the signature in, the request out. `token` is sent where the
    /// route takes one (pass `SessionTokens::token_for(signer)`).
    pub fn finish(self, signature: Option<&str>, token: Option<&str>) -> HttpRequest {
        let Prepared { route, path, mut query, mut body, mut headers, stamp, public_jwk, .. } = self;
        if let (Some(sig), Some(signature), Some(stamp)) = (route.auth.sig(), signature, stamp.as_ref()) {
            match sig.carrier {
                Carrier::Body { sig: sf, key, .. } => {
                    // The signature goes where the app writes it: before the stamp.
                    let at = body.iter().position(|(k, _)| matches!(sig.carrier, Carrier::Body { ts, .. } if k == ts)).unwrap_or(body.len());
                    body.insert(at, (sf.into(), Value::String(signature.into())));
                    if let (Some(k), Some(j)) = (key, public_jwk.as_ref()) {
                        let at = body.iter().position(|(k, _)| k == "sig_v").unwrap_or(body.len());
                        body.insert(at, (k.into(), j.clone()));
                    }
                }
                Carrier::Headers => {
                    headers.push(("x-aregoland-signature".into(), signature.into()));
                    headers.push(("x-aregoland-timestamp".into(), stamp.clone()));
                    if let Some(j) = public_jwk.as_ref() {
                        headers.push(("x-aregoland-pubkey".into(), js_json(j)));
                    }
                }
                Carrier::Query { sig: sf, ts, key } => {
                    query.push((sf.into(), signature.into()));
                    query.push((ts.into(), stamp.clone()));
                    if let (Some(k), Some(j)) = (key, public_jwk.as_ref()) {
                        query.push((k.into(), js_json(j)));
                    }
                }
            }
        }
        if let Some(t) = token.filter(|_| route.auth.takes_session()) {
            headers.push(("x-session-token".into(), t.into()));
        }
        let has_body = !matches!(route.method, Method::Get);
        if has_body {
            headers.insert(0, ("content-type".into(), "application/json".into()));
        }
        let full = if query.is_empty() { path } else { format!("{path}?{}", query_string(&query)) };
        HttpRequest { method: route.method, path: full, headers, body: if has_body { body_json(&body).into_bytes() } else { vec![] } }
    }

    /// Both steps with the core's software key (`signData`, keyType jwk).
    pub fn sign_with(self, key: &P256Secret, token: Option<&str>) -> HttpRequest {
        let sig = self.canonical.as_deref().map(|c| account::sign_data(key, c));
        self.finish(sig.as_deref(), token)
    }
}

// ── the session token ───────────────────────────────────────────────────────

/// The tokens this run holds, one per own identity (the page's and every
/// further identity, TS `keepSessionTokenOf`). A token is handed out only
/// for the device it was issued to, and only until its end: the lifetime
/// the server sent with it (`session_token_ttl_ms`, 3961c — the server hands
/// back a token with as little as 30 min left) less
/// [`SESSION_TOKEN_END_MARGIN_MS`], or 12 h after it came when the server
/// named none.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SessionTokens {
    held: Vec<(String, String, Millis)>, // (normalized device id, token, ends at)
}

/// session-token.ts `SESSION_TOKEN_END_MARGIN_MS`: a token this close to its
/// end is no longer sent — the call would arrive after it ran out.
pub const SESSION_TOKEN_END_MARGIN_MS: Millis = 60_000;

impl SessionTokens {
    pub fn new() -> Self {
        Self::default()
    }

    /// The reply to this line's own `auth` (`auth_identity_ok` / `auth_ok`)
    /// on the line opened for `device_id`. Only a reply to one's own auth
    /// carries a token (a relayed auth_ok is refused by the line machine).
    pub fn adopt(&mut self, device_id: &str, reply: &Value, now: Millis) -> bool {
        let ty = reply.get("type").and_then(Value::as_str);
        if !matches!(ty, Some("auth_ok") | Some("auth_identity_ok")) {
            return false;
        }
        let Some(token) = reply.get("session_token").and_then(Value::as_str).filter(|t| !t.is_empty() && t.len() <= 256) else {
            return false;
        };
        let id = account::normalized_id(device_id);
        if id.is_empty() {
            return false;
        }
        // session-token.ts `sessionTokenEndsAt`: a finite number ≥ 0, else none.
        let ttl = reply.get("session_token_ttl_ms").and_then(Value::as_f64).filter(|t| t.is_finite() && *t >= 0.0);
        let ends = match ttl {
            Some(t) => now + (t.min(SESSION_TTL_MS as f64) as Millis) - SESSION_TOKEN_END_MARGIN_MS,
            None => now + SESSION_TTL_MS,
        };
        self.held.retain(|(d, _, _)| *d != id);
        self.held.push((id, token.into(), ends));
        true
    }

    /// The token of exactly this device, if fresh.
    pub fn token_for(&self, device_id: &str, now: Millis) -> Option<&str> {
        let id = account::normalized_id(device_id);
        self.held
            .iter()
            .find(|(d, _, ends)| *d == id && now < *ends)
            .map(|(_, t, _)| t.as_str())
    }

    /// A call that carried `token` came back 401: drop it if it is still the
    /// current one (a fresh login may have replaced it meanwhile). Returns
    /// whether the line should log in again.
    pub fn refused(&mut self, token: &str) -> bool {
        let before = self.held.len();
        self.held.retain(|(_, t, _)| t != token);
        before != self.held.len()
    }

    /// Account reset / identity removed.
    pub fn forget(&mut self, device_id: &str) {
        let id = account::normalized_id(device_id);
        self.held.retain(|(d, _, _)| *d != id);
    }
}

// ── the answer ──────────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq)]
pub enum Answer {
    /// 2xx with its JSON (Null when the body is empty or not JSON).
    Ok { status: u16, body: Value },
    Refused(Refusal),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    /// No or a refused session token (`session_token_required`, a 401 on a
    /// token route).
    NoSession,
    /// The stamp is outside the window (`timestamp_skew`, `timestamp_expired`,
    /// `stale_timestamp`): the device clock is off, or the request was held back.
    Stale,
    /// `invalid_signature`, `signature_required`, `auth_required`.
    BadSignature(String),
    /// The supplied key does not hash to the claimed id (`key_id_mismatch`).
    KeyMismatch,
    /// 429; `retry-after` seconds when the server sent it.
    RateLimited { retry_after_s: Option<u64> },
    Forbidden(String),
    NotFound,
    Gone(String),
    Invalid(String),
    Server(u16),
    Other(u16, String),
}

/// Read one response of `route`.
pub fn read(route: &Route, resp: &HttpResponse) -> Answer {
    let body: Value = serde_json::from_slice(&resp.body).unwrap_or(Value::Null);
    if (200..300).contains(&resp.status) {
        return Answer::Ok { status: resp.status, body };
    }
    let code = body.get("error").and_then(Value::as_str).unwrap_or("").to_string();
    let r = match (resp.status, code.as_str()) {
        (_, "session_token_required" | "session_required") => Refusal::NoSession,
        (_, "timestamp_skew" | "timestamp_expired" | "stale_timestamp") => Refusal::Stale,
        (_, "key_id_mismatch") => Refusal::KeyMismatch,
        (401 | 403, "invalid_signature" | "signature_required" | "auth_required") => Refusal::BadSignature(code),
        (401, _) if route.auth.needs_session() => Refusal::NoSession,
        (401, _) => Refusal::BadSignature(code),
        (429, _) => Refusal::RateLimited { retry_after_s: resp.header("retry-after").and_then(|v| v.trim().parse().ok()) },
        (403, _) => Refusal::Forbidden(code),
        (404, _) => Refusal::NotFound,
        (410, _) => Refusal::Gone(code),
        (400, _) => Refusal::Invalid(code),
        (s, _) if s >= 500 => Refusal::Server(s),
        (s, _) => Refusal::Other(s, code),
    };
    Answer::Refused(r)
}

// ── the machine ─────────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq)]
pub enum Step {
    /// Sign this string with the signer's identity key, then [`ApiCall::signed`].
    Sign { canonical: String },
    /// Send this, then [`ApiCall::on_response`].
    Send(HttpRequest),
    Done(Answer),
}

/// What the line should do after a call (the token store changed).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Effects {
    /// A token was refused and dropped: log the line in again.
    pub relogin: bool,
}

#[derive(Debug, Clone, PartialEq)]
enum Phase {
    Idle,
    Signing(Prepared),
    Sent { token: Option<String>, signed: bool },
    Done,
}

/// One call through its whole life: build, sign, send, read — with one
/// fresh-stamp retry after a stale refusal (TS: the caller signs anew on its
/// next try; here the machine does it once) and, on a `callerIsDevice` route,
/// the token first and the signature after a refused token.
#[derive(Debug, Clone, PartialEq)]
pub struct ApiCall {
    call: Call,
    phase: Phase,
    stale_retries: u8,
    pub effects: Effects,
}

pub const STALE_RETRIES: u8 = 1;

impl ApiCall {
    pub fn new(call: Call) -> Self {
        ApiCall { call, phase: Phase::Idle, stale_retries: 0, effects: Effects::default() }
    }

    pub fn start(&mut self, now: Millis, tokens: &SessionTokens) -> Step {
        let auth = self.call.route.auth;
        let token = tokens.token_for(&self.call.signer_id, now).map(String::from);
        // A token stands in for the signature on a callerIsDevice route.
        let token_only = matches!(auth, Auth::Session | Auth::Open) || (matches!(auth, Auth::SessionOrSigned(_) | Auth::SessionElseSigned(_)) && token.is_some());
        if auth.needs_session() && token.is_none() {
            self.phase = Phase::Done;
            return Step::Done(Answer::Refused(Refusal::NoSession));
        }
        let prepared = match prepare(&self.call, now) {
            Ok(p) => p,
            Err(_) => {
                self.phase = Phase::Done;
                return Step::Done(Answer::Refused(Refusal::Invalid("build".into())));
            }
        };
        if token_only {
            let Ok(req) = bare_request(&self.call, token.as_deref()) else {
                self.phase = Phase::Done;
                return Step::Done(Answer::Refused(Refusal::Invalid("build".into())));
            };
            self.phase = Phase::Sent { token, signed: false };
            return Step::Send(req);
        }
        let canonical = prepared.canonical.clone().unwrap_or_default();
        self.phase = Phase::Signing(prepared);
        Step::Sign { canonical }
    }

    pub fn signed(&mut self, signature: &str, now: Millis, tokens: &SessionTokens) -> Step {
        let Phase::Signing(p) = std::mem::replace(&mut self.phase, Phase::Idle) else {
            self.phase = Phase::Done;
            return Step::Done(Answer::Refused(Refusal::Invalid("not_signing".into())));
        };
        let token = if self.call.route.auth.needs_session() || matches!(self.call.route.auth, Auth::SignedWithToken(_)) { tokens.token_for(&self.call.signer_id, now).map(String::from) } else { None };
        let req = p.finish(Some(signature), token.as_deref());
        self.phase = Phase::Sent { token, signed: true };
        Step::Send(req)
    }

    pub fn on_response(&mut self, resp: &HttpResponse, now: Millis, tokens: &mut SessionTokens) -> Step {
        let Phase::Sent { token, signed } = std::mem::replace(&mut self.phase, Phase::Done) else {
            return Step::Done(Answer::Refused(Refusal::Invalid("not_sent".into())));
        };
        let answer = read(self.call.route, resp);
        match &answer {
            Answer::Refused(Refusal::NoSession) | Answer::Refused(Refusal::BadSignature(_)) if token.is_some() && !signed => {
                if let Some(t) = &token {
                    if tokens.refused(t) {
                        self.effects.relogin = true;
                    }
                }
                if matches!(self.call.route.auth, Auth::SessionOrSigned(_) | Auth::SessionElseSigned(_)) {
                    // The signed way, without the refused token.
                    return self.restart_signed(now);
                }
                Step::Done(Answer::Refused(Refusal::NoSession))
            }
            Answer::Refused(Refusal::NoSession) => {
                if let Some(t) = &token {
                    if tokens.refused(t) {
                        self.effects.relogin = true;
                    }
                }
                Step::Done(answer)
            }
            Answer::Refused(Refusal::Stale) if signed && self.stale_retries < STALE_RETRIES => {
                self.stale_retries += 1;
                self.restart_signed(now)
            }
            _ => Step::Done(answer),
        }
    }

    /// The driver could not reach the server (no answer at all).
    pub fn on_unreachable(&mut self) -> Step {
        self.phase = Phase::Done;
        Step::Done(Answer::Refused(Refusal::Server(0)))
    }

    fn restart_signed(&mut self, now: Millis) -> Step {
        match prepare(&self.call, now) {
            Ok(p) if p.canonical.is_some() => {
                let canonical = p.canonical.clone().unwrap_or_default();
                self.phase = Phase::Signing(p);
                Step::Sign { canonical }
            }
            _ => {
                self.phase = Phase::Done;
                Step::Done(Answer::Refused(Refusal::NoSession))
            }
        }
    }
}

/// A token-only request: the call's own fields, the signer's id where the
/// route reads it, the token — no stamp, no signature (TS
/// `requestSpaceSyncFromFounder`, `listVaultDevices`).
pub fn bare_request(call: &Call, token: Option<&str>) -> Result<HttpRequest, BuildError> {
    let mut call = call.clone();
    let mut headers = vec![];
    place_request_id(&call, &mut headers);
    // A callerIsDevice route matches the token against the id the request
    // names; a SessionElseSigned one takes the token alone.
    if let (Some(sig), false) = (call.route.auth.sig(), matches!(call.route.auth, Auth::SessionElseSigned(_))) {
        place_signer(sig, &mut call, &mut headers);
    }
    let path = fill_path(call.route.path, &call.path)?;
    let p = Prepared {
        route: call.route,
        signer_id: call.signer_id.clone(),
        path,
        path_segments: call.path.clone(),
        query: call.query.clone(),
        body: call.body.clone(),
        headers,
        stamp: None,
        canonical: None,
        public_jwk: None,
    };
    Ok(p.finish(None, token))
}
