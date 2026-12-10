//! The diagnostics probes of card 0 (card 2.3.6, 564b/571/2166), moved into
//! the core from `src/app/lib/diagnostics.ts`, `lib/diag-time.ts` and the
//! rules of `lib/diagnostics-auto-send.ts` (3642bk). The web's files are
//! adapters over this since; their comments keep the history, this file keeps
//! the rules.
//!
//! **The iron rule** (cover 564, for every probe, also future ones): the
//! recordings stay on this device; a probe records nothing until it is switched
//! on (in the development phase it is on where the person never chose, 2166 —
//! a stored "false" always wins); sharing is the person's own act (the daily
//! send exists only in the development phase); no content — only technical
//! phases and states, opaque ids shortened ([`short_id`]), paths masked
//! ([`mask_diag_path`]), foreign hosts named only by their kind
//! ([`diag_host_label`]).
//!
//! What stays on the web: the window listeners of the push probe, the fetch
//! wrapper of the network probe (URL parsing, the Tauri IPC bridge, the body
//! size, the timing, reading a refusal's body), the shell's device log
//! mirror, the push snapshot's reads (`Notification.permission`, the wake
//! channel), the 250 ms write timer, the send itself (session, POST, edition,
//! language), the heap line and the other header pieces of the text, and the
//! zone offsets of the device clock — all inputs here.
//!
//! The development phase (`DEVELOPMENT_PHASE`) is a build constant of each
//! platform: it comes in as `phase` wherever a rule reads it.
//!
//! Known limits against the web (no app writer produces such data; they are
//! listed so nobody mistakes them for rules): a stored ring with a lone
//! surrogate escape or nested deeper than 64 reads as empty here (JavaScript
//! reads it); a time stored as a string is read with the ISO forms only
//! (`Date.parse` reads more); an error text cut at 60 UTF-16 units drops a
//! split surrogate pair's first half (JavaScript keeps it); sorting a ring
//! whose times are not numbers may order the unordered ones differently from
//! V8's TimSort.

use std::collections::BTreeMap;
use std::sync::Mutex;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Value};

use crate::doors::{families, keys, LocalKey};
use crate::formats::vault::js::{self as jsn, Json};
use crate::js;
use crate::viewmodel::{Context, CoreError};

// ── the registry and its limits ─────────────────────────────────────────────

/// The probes, in registry order (the Diagnose page sets its own display
/// order). A new probe is a row here, its i18n strings and its `logDiag`
/// calls; the network probe needs no hooks (it listens on `window.fetch`).
pub const DIAG_PROBES: [&str; 12] = ["connection", "delivery", "push", "sync", "day", "guardian", "chat", "cloud", "discover", "network", "sensors", "speed"];

/// Lines a probe keeps (a ring in the store that survives the WebView's cold start).
pub const MAX_ENTRIES: usize = 240;

/// 3630j — a line that comes again within this window and among the last
/// [`REPEAT_LOOKBACK`] entries is counted on its earlier entry instead of
/// taking a new one. The 240 entries of a probe were spent on noise: 30×
/// „reminder scheduled kind=event count=0" in one millisecond, eight identical
/// „ICE relay" lines per setup, `identity/list` + `revocation-check` +
/// `suspension-check` every minute (#132: 233 entries were one hour), and the
/// useful older lines were cut. Three steps back, so a pair or trio that takes
/// turns collapses too; identical means identical — a changed detail is a new
/// line, only a request's trailing duration (` +885ms`) does not count.
pub const REPEAT_WINDOW_MS: f64 = 10.0 * 60_000.0;
pub const REPEAT_LOOKBACK: usize = 3;

/// Once a day (Aras 3329aj: „kein Stündlich"). The server's brake is one
/// automatic report per device in 20 hours.
pub const AUTO_SEND_EVERY_MS: f64 = 24.0 * 60.0 * 60_000.0;

/// 3360: the push lines the native shell recorded while the WebView was dead.
const NATIVE_PUSH_LINE: &str = "［nativ］ Push angekommen";
const RULE: &str = "──────────────────────────────";

// ── the part ────────────────────────────────────────────────────────────────

/// The diagnostics part of card 0: the ring of every probe, loaded lazily from
/// the store and kept in memory — memory wins over a store written behind its
/// back, and the store gets the ring when the web's write timer flushes it.
/// A question may load a ring too, hence the lock.
#[derive(Debug, Default)]
pub struct Diag {
    rings: Mutex<BTreeMap<String, Vec<Json>>>,
}

/// The pieces of a request's address the web's `URL` parsed (the query is
/// never among them — it carries tokens, signatures and device ids).
#[derive(Debug, Clone)]
pub struct UrlParts {
    /// `url.hostname`.
    pub hostname: String,
    /// `url.host` (with the port).
    pub host: String,
    /// `url.pathname`.
    pub path: String,
    /// The hostname the app itself is loaded from (`window.location.hostname`).
    pub app: String,
}

/// An action, `{"op": "<camelCase name>", …members}` (unknown members are
/// refused; see `Members`).
#[derive(Debug, Clone)]
pub enum DiagAction {
    /// `setProbeEnabled`: only WHETHER a probe records — sharing stays the
    /// person's own act. 569a: every account switches for itself, a child too.
    SetEnabled { probe: String, on: bool },
    /// `logDiag`: nothing while the probe is off. Answers whether the web
    /// must schedule its batched write.
    Log {
        phase: bool,
        probe: String,
        ev: Option<Value>,
        detail: Option<Value>,
    },
    /// The batched write fires: the ring goes to the store.
    Flush { probe: String },
    /// `clearProbe` („Diagnose leeren").
    Clear { probe: String },
    /// The shell's persistent call-diagnostics ring at a wake (3360).
    Native {
        phase: bool,
        entries: Option<Value>,
    },
    /// 637 — the master switch over every probe (the call diagnostics are the
    /// web's own module and switched there).
    SetAll { phase: bool, on: bool },
    /// A request of the network probe came back.
    Request {
        phase: bool,
        url: Option<UrlParts>,
        method: String,
        status: f64,
        sent: f64,
        ms: f64,
        /// The refusal body's raw `error` (4xx only; checked here).
        refusal: Option<Value>,
    },
    /// A request of the network probe failed (`String(err)`).
    RequestFailed {
        phase: bool,
        url: Option<UrlParts>,
        method: String,
        error: String,
    },
    /// „Automatisch senden" switched.
    AutoSet { on: bool },
    /// The daily send's POST answered; `at` is the tick's own time.
    AutoSent {
        at: f64,
        ok: bool,
        error: Option<Value>,
    },
    /// „Jetzt senden"'s POST answered.
    SentNow {
        at: f64,
        ok: bool,
        error: Option<Value>,
    },
    /// The call diagnostics' switch for the native app (6097ax; the web's
    /// `setCallDiagnosticsEnabled`): switching ON sets the cut-off „from now"
    /// (`at`), switching on what is on keeps it (2941i).
    CallSet { phase: bool, on: bool, at: f64 },
    /// A native call of the route table came back (6097ay): the network
    /// probe's line as [`DiagAction::Request`] writes it, the path and the
    /// method from the route table, the host the app's own server.
    RouteRequest {
        phase: bool,
        route: String,
        host: String,
        status: f64,
        sent: f64,
        ms: f64,
        refusal: Option<Value>,
    },
    /// A native call of the route table failed on the way (6097ay).
    RouteFailed { phase: bool, route: String, host: String, error: String },
    /// The call diagnostics' „Diagnose leeren" for the native app (the web's
    /// `clearCallDiagnostics`): the recording goes, the cut-off is `at`.
    CallClear { at: f64 },
}

/// What the text's header carries from the platform (freshness line, app
/// state, shell, heap, test browser) — other modules' answers.
#[derive(Debug, Clone)]
pub struct TextHeader {
    pub freshness: String,
    pub app_state: String,
    pub shell: Option<Value>,
    pub native_shell: bool,
    /// 3832b: the PC shell's edition („Windows v0.0.59"); it has no ShellInfo.
    pub pc_shell: Option<String>,
    pub heap: Option<String>,
    pub driven: bool,
}

/// The device's zone: `[instant ms, getTimezoneOffset() minutes]` for the
/// instants a text shows (see [`DiagQuery::Times`]). An instant missing here
/// takes the offset of the nearest one given.
pub type Zone = Vec<(f64, f64)>;

/// A question, `{"q": "<camelCase name>", …members}` (unknown members are
/// refused; see `Members`).
#[derive(Debug, Clone)]
pub enum DiagQuery {
    /// The registry and the limits.
    Constants,
    /// `isProbeEnabled`.
    Enabled { phase: bool, probe: String },
    /// 637 — `{on, total}` over the probes plus the call diagnostics (`call`).
    Summary { phase: bool, call: bool },
    /// The call diagnostics record (the web's `isCallDiagnosticsEnabled`; 6097ax, native).
    CallOn { phase: bool },
    /// `probeCount`; with `since` only the lines that stood after it.
    Count { probe: String, since: Option<f64> },
    /// The instants a text of the probe shows, for the zone of [`DiagQuery::Text`].
    Times { probe: String, since: Option<f64> },
    /// `getProbeText`.
    Text {
        probe: String,
        title: String,
        since: Option<f64>,
        header: TextHeader,
        zone: Zone,
    },
    /// `entryLines` of entries the caller holds (the call diagnostics).
    Lines { entries: Value, zone: Zone },
    /// `clockTime` / `dayLabel` / `dayMarker`.
    Clock {
        ms: Option<Value>,
        zone: Zone,
    },
    ShortId {
        id: Option<Value>,
    },
    MaskPath { path: String },
    HostLabel { hostname: String, host: String, app: String },
    /// `refusalCode`'s shape check of a refusal body's `error`.
    Refusal {
        error: Option<Value>,
    },
    AutoOn { phase: bool },
    AutoLast,
    /// The daily send's first checks: `{outcome: "off" | "not-due"}` or
    /// `{since}` (the last send, 0 for none) when it is due.
    AutoDue { phase: bool, now: f64 },
}

/// Everything the diagnostics part shows without a question.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagRead {
    pub probes: Vec<&'static str>,
    pub auto_last: Value,
}

// ── reading an action or a question ─────────────────────────────────────────
//
// Read by hand from the JSON value, not by serde's derive: an internally
// tagged enum of this many shapes cost the WebAssembly module about 120 KB of
// generated deserialisers (measured 3642bk). The shape rules are the same —
// the tag names the variant in camelCase, every member has its type, an
// unknown member or variant is refused (`deny_unknown_fields`), never ignored.
// An `Option<Value>` member keeps `null` apart from absent (`undefined`).

/// The members of one action or question, taken one by one; [`Members::done`]
/// refuses what is left.
struct Members {
    what: String,
    m: serde_json::Map<String, Value>,
}

type Read<T> = Result<T, String>;

impl Members {
    fn of(v: Value, tag: &str) -> Read<(String, Members)> {
        let Value::Object(mut m) = v else { return Err(format!("diag: an object with \"{tag}\" expected")) };
        let Some(Value::String(name)) = m.remove(tag) else { return Err(format!("diag: missing \"{tag}\"")) };
        Ok((name.clone(), Members { what: name, m }))
    }

    fn bad(&self, k: &str, want: &str) -> String {
        format!("diag {}: \"{k}\" must be {want}", self.what)
    }

    /// Present as sent (`null` included); `None` when absent.
    fn value(&mut self, k: &str) -> Option<Value> {
        self.m.remove(k)
    }

    fn need(&mut self, k: &str) -> Read<Value> {
        self.m.remove(k).ok_or_else(|| format!("diag {}: missing \"{k}\"", self.what))
    }

    fn string(&mut self, k: &str) -> Read<String> {
        match self.need(k)? {
            Value::String(s) => Ok(s),
            _ => Err(self.bad(k, "a string")),
        }
    }

    fn boolean(&mut self, k: &str) -> Read<bool> {
        match self.need(k)? {
            Value::Bool(b) => Ok(b),
            _ => Err(self.bad(k, "a boolean")),
        }
    }

    fn number(&mut self, k: &str) -> Read<f64> {
        match self.need(k)? {
            Value::Number(n) => Ok(n.as_f64().unwrap_or(f64::NAN)),
            _ => Err(self.bad(k, "a number")),
        }
    }

    /// Absent or `null` is `None`.
    fn maybe_number(&mut self, k: &str) -> Read<Option<f64>> {
        match self.value(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Number(n)) => Ok(Some(n.as_f64().unwrap_or(f64::NAN))),
            Some(_) => Err(self.bad(k, "a number")),
        }
    }

    fn url(&mut self, k: &str) -> Read<Option<UrlParts>> {
        match self.value(k) {
            None | Some(Value::Null) => Ok(None),
            Some(v) => {
                let mut u = Members { what: format!("{}.{k}", self.what), m: object(v, k)? };
                let parts = UrlParts {
                    hostname: u.string("hostname")?,
                    host: u.string("host")?,
                    path: u.string("path")?,
                    app: if u.m.contains_key("app") { u.string("app")? } else { String::new() },
                };
                u.done()?;
                Ok(Some(parts))
            }
        }
    }

    fn header(&mut self, k: &str) -> Read<TextHeader> {
        let mut h = Members { what: format!("{}.{k}", self.what), m: object(self.need(k)?, k)? };
        let header = TextHeader {
            freshness: h.string("freshness")?,
            app_state: h.string("appState")?,
            shell: h.value("shell").filter(|v| !v.is_null()),
            native_shell: h.boolean("nativeShell")?,
            pc_shell: match h.value("pcShell") {
                None | Some(Value::Null) => None,
                Some(Value::String(s)) => Some(s),
                Some(_) => return Err(h.bad("pcShell", "a string")),
            },
            heap: match h.value("heap") {
                None | Some(Value::Null) => None,
                Some(Value::String(s)) => Some(s),
                Some(_) => return Err(h.bad("heap", "a string")),
            },
            driven: h.boolean("driven")?,
        };
        h.done()?;
        Ok(header)
    }

    fn zone(&mut self, k: &str) -> Read<Zone> {
        let Value::Array(a) = self.need(k)? else { return Err(self.bad(k, "a list")) };
        a.into_iter()
            .map(|p| match p.as_array().map(Vec::as_slice) {
                Some([Value::Number(t), Value::Number(o)]) => Ok((t.as_f64().unwrap_or(f64::NAN), o.as_f64().unwrap_or(f64::NAN))),
                _ => Err(self.bad(k, "a list of [ms, offset]")),
            })
            .collect()
    }

    fn done(self) -> Read<()> {
        match self.m.keys().next() {
            None => Ok(()),
            Some(k) => Err(format!("diag {}: unknown member \"{k}\"", self.what)),
        }
    }
}

fn object(v: Value, k: &str) -> Read<serde_json::Map<String, Value>> {
    match v {
        Value::Object(m) => Ok(m),
        _ => Err(format!("diag: \"{k}\" must be an object")),
    }
}

impl DiagAction {
    fn read(v: Value) -> Read<DiagAction> {
        let (op, mut m) = Members::of(v, "op")?;
        let a = match op.as_str() {
            "setEnabled" => DiagAction::SetEnabled { probe: m.string("probe")?, on: m.boolean("on")? },
            "log" => DiagAction::Log { phase: m.boolean("phase")?, probe: m.string("probe")?, ev: m.value("ev"), detail: m.value("detail") },
            "flush" => DiagAction::Flush { probe: m.string("probe")? },
            "clear" => DiagAction::Clear { probe: m.string("probe")? },
            "native" => DiagAction::Native { phase: m.boolean("phase")?, entries: m.value("entries") },
            "setAll" => DiagAction::SetAll { phase: m.boolean("phase")?, on: m.boolean("on")? },
            "request" => DiagAction::Request {
                phase: m.boolean("phase")?,
                url: m.url("url")?,
                method: m.string("method")?,
                status: m.number("status")?,
                sent: m.number("sent")?,
                ms: m.number("ms")?,
                refusal: m.value("refusal"),
            },
            "requestFailed" => DiagAction::RequestFailed { phase: m.boolean("phase")?, url: m.url("url")?, method: m.string("method")?, error: m.string("error")? },
            "autoSet" => DiagAction::AutoSet { on: m.boolean("on")? },
            "autoSent" => DiagAction::AutoSent { at: m.number("at")?, ok: m.boolean("ok")?, error: m.value("error") },
            "sentNow" => DiagAction::SentNow { at: m.number("at")?, ok: m.boolean("ok")?, error: m.value("error") },
            "callSet" => DiagAction::CallSet { phase: m.boolean("phase")?, on: m.boolean("on")?, at: m.number("at")? },
            "callClear" => DiagAction::CallClear { at: m.number("at")? },
            "routeRequest" => DiagAction::RouteRequest {
                phase: m.boolean("phase")?,
                route: m.string("route")?,
                host: m.string("host")?,
                status: m.number("status")?,
                sent: m.number("sent")?,
                ms: m.number("ms")?,
                refusal: m.value("refusal"),
            },
            "routeFailed" => DiagAction::RouteFailed { phase: m.boolean("phase")?, route: m.string("route")?, host: m.string("host")?, error: m.string("error")? },
            other => return Err(format!("diag: unknown action \"{other}\"")),
        };
        m.done()?;
        Ok(a)
    }
}

impl DiagQuery {
    fn read(v: Value) -> Read<DiagQuery> {
        let (q, mut m) = Members::of(v, "q")?;
        let a = match q.as_str() {
            "constants" => DiagQuery::Constants,
            "enabled" => DiagQuery::Enabled { phase: m.boolean("phase")?, probe: m.string("probe")? },
            "summary" => DiagQuery::Summary { phase: m.boolean("phase")?, call: m.boolean("call")? },
            "count" => DiagQuery::Count { probe: m.string("probe")?, since: m.maybe_number("since")? },
            "times" => DiagQuery::Times { probe: m.string("probe")?, since: m.maybe_number("since")? },
            "text" => DiagQuery::Text {
                probe: m.string("probe")?,
                title: m.string("title")?,
                since: m.maybe_number("since")?,
                header: m.header("header")?,
                zone: m.zone("zone")?,
            },
            "lines" => DiagQuery::Lines { entries: m.need("entries")?, zone: m.zone("zone")? },
            "clock" => DiagQuery::Clock { ms: m.value("ms"), zone: m.zone("zone")? },
            "shortId" => DiagQuery::ShortId { id: m.value("id") },
            "maskPath" => DiagQuery::MaskPath { path: m.string("path")? },
            "hostLabel" => DiagQuery::HostLabel { hostname: m.string("hostname")?, host: m.string("host")?, app: m.string("app")? },
            "refusal" => DiagQuery::Refusal { error: m.value("error") },
            "autoOn" => DiagQuery::AutoOn { phase: m.boolean("phase")? },
            "autoLast" => DiagQuery::AutoLast,
            "autoDue" => DiagQuery::AutoDue { phase: m.boolean("phase")?, now: m.number("now")? },
            "callOn" => DiagQuery::CallOn { phase: m.boolean("phase")? },
            other => return Err(format!("diag: unknown question \"{other}\"")),
        };
        m.done()?;
        Ok(a)
    }
}

impl<'de> Deserialize<'de> for DiagAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        DiagAction::read(Value::deserialize(d)?).map_err(serde::de::Error::custom)
    }
}

impl<'de> Deserialize<'de> for DiagQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        DiagQuery::read(Value::deserialize(d)?).map_err(serde::de::Error::custom)
    }
}

/// What JavaScript throws where the web code threw (a stored ring with `null`
/// lines, a detail that is not a string): the action fails as it failed there.
fn thrown(what: &str) -> CoreError {
    CoreError::Format(format!("diag: TypeError: {what}"))
}

// ── JavaScript's view of a stored line ──────────────────────────────────────

fn to_json(v: &Value) -> Json {
    match v {
        Value::Null => Json::Null,
        Value::Bool(b) => Json::Bool(*b),
        Value::Number(n) => Json::Num(n.as_f64().unwrap_or(f64::NAN)),
        Value::String(s) => Json::Str(s.clone()),
        Value::Array(a) => Json::Arr(a.iter().map(to_json).collect()),
        Value::Object(o) => Json::Obj(o.iter().map(|(k, v)| (k.clone(), to_json(v))).collect()),
    }
}

fn to_value(j: &Json) -> Value {
    match j {
        Json::Null => Value::Null,
        Json::Bool(b) => Value::Bool(*b),
        Json::Num(n) => num_value(*n),
        Json::Str(s) => Value::String(s.clone()),
        Json::Arr(a) => Value::Array(a.iter().map(to_value).collect()),
        Json::Obj(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), to_value(v))).collect()),
    }
}

/// A number as `JSON.stringify` writes it, as a value.
fn num_value(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9.007_199_254_740_992e15 {
        Value::from(n as i64)
    } else {
        serde_json::Number::from_f64(n).map(Value::Number).unwrap_or(Value::Null)
    }
}

/// `x.k` — `undefined` on a primitive, a TypeError on `null`.
fn field<'a>(e: &'a Json, k: &str) -> Result<Option<&'a Json>, CoreError> {
    match e {
        Json::Null => Err(thrown(&format!("Cannot read properties of null (reading '{k}')"))),
        Json::Obj(_) => Ok(e.field(k)),
        _ => Ok(None),
    }
}

/// `x?.k` — `undefined` on `null` too.
fn soft_field<'a>(e: &'a Json, k: &str) -> Option<&'a Json> {
    e.field(k)
}

/// `ToNumber(x)` (`undefined` is NaN).
fn num(v: Option<&Json>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Json::Num(n)) => *n,
        Some(other) => js::js_number(&to_value(other)),
    }
}

/// `String(x)` / a template literal's `${x}` (`undefined` is "undefined").
fn jstr(v: Option<&Json>) -> String {
    match v {
        None => "undefined".into(),
        Some(Json::Null) => "null".into(),
        Some(Json::Bool(b)) => b.to_string(),
        Some(Json::Num(n)) => jsn::number(*n),
        Some(Json::Str(s)) => s.clone(),
        Some(Json::Arr(a)) => a.iter().map(|x| if matches!(x, Json::Null) { String::new() } else { jstr(Some(x)) }).collect::<Vec<_>>().join(","),
        Some(Json::Obj(_)) => "[object Object]".into(),
    }
}

fn truthy(v: Option<&Json>) -> bool {
    match v {
        None | Some(Json::Null) => false,
        Some(Json::Bool(b)) => *b,
        Some(Json::Num(n)) => *n != 0.0 && !n.is_nan(),
        Some(Json::Str(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `a === b` (objects and arrays by identity, which two lines never share).
fn strict_eq(a: Option<&Json>, b: Option<&Json>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(Json::Num(x)), Some(Json::Num(y))) => x == y,
        (Some(Json::Arr(_) | Json::Obj(_)), _) | (_, Some(Json::Arr(_) | Json::Obj(_))) => false,
        (Some(x), Some(y)) => x == y,
        _ => false,
    }
}

/// `Math.round`: halves go up.
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// `(x ?? 1) + 1` — a number adds, anything else concatenates („3" → „31").
fn plus_one(n: Option<&Json>) -> Json {
    match n {
        None | Some(Json::Null) => Json::Num(2.0),
        Some(Json::Num(x)) => Json::Num(x + 1.0),
        Some(Json::Bool(b)) => Json::Num(*b as u8 as f64 + 1.0),
        Some(other) => Json::Str(format!("{}1", jstr(Some(other)))),
    }
}

/// The time a line last stood — what „since" filters compare (`e.tl ?? e.t`).
fn last_at(e: &Json) -> Result<Option<&Json>, CoreError> {
    match field(e, "tl")? {
        None | Some(Json::Null) => field(e, "t"),
        tl => Ok(tl),
    }
}

/// ` +885ms` at the end — a request's duration is no new content.
fn without_duration(s: &str) -> &str {
    let Some(rest) = s.strip_suffix("ms") else { return s };
    let digits = rest.trim_end_matches(|c: char| c.is_ascii_digit());
    if digits.len() == rest.len() {
        return s;
    }
    digits.strip_suffix(" +").unwrap_or(s)
}

/// `sameDetail`: identical, or identical but for the trailing duration. A
/// detail that is not a string throws where `.replace` is called on it.
fn same_detail(a: Option<&Json>, b: Option<&Json>) -> Result<bool, CoreError> {
    if strict_eq(a, b) {
        return Ok(true);
    }
    let (Some(a), Some(b)) = (a, b) else { return Ok(false) };
    match (a, b) {
        (Json::Str(a), Json::Str(b)) => Ok(without_duration(a) == without_duration(b)),
        _ => Err(thrown("d.replace is not a function")),
    }
}

/// 3630j `countRepeat`: count a repeat on its earlier entry; false = a new line.
fn count_repeat(b: &mut [Json], ev: Option<&Json>, d: Option<&Json>, now: f64) -> Result<bool, CoreError> {
    let len = b.len();
    for i in (len.saturating_sub(REPEAT_LOOKBACK)..len).rev() {
        let e = &b[i];
        if !strict_eq(field(e, "ev")?, ev) || !same_detail(field(e, "d")?, d)? {
            continue;
        }
        if now - num(last_at(e)?) > REPEAT_WINDOW_MS {
            return Ok(false);
        }
        let n = plus_one(field(e, "n")?);
        match &mut b[i] {
            Json::Obj(o) => {
                jsn::set(o, "n", n);
                jsn::set(o, "tl", Json::Num(now));
            }
            // A module is strict: a member on a primitive throws.
            _ => return Err(thrown("Cannot create property 'n' on a primitive")),
        }
        return Ok(true);
    }
    Ok(false)
}

/// A line as `logDiag` builds it: `{t, ev, d}`, an undefined member left out.
fn line(t: f64, ev: Option<Json>, d: Option<Json>) -> Json {
    let mut o = vec![("t".to_string(), Json::Num(t))];
    if let Some(ev) = ev {
        o.push(("ev".into(), ev));
    }
    if let Some(d) = d {
        o.push(("d".into(), d));
    }
    Json::Obj(o)
}

fn cap(b: &mut Vec<Json>) {
    if b.len() > MAX_ENTRIES {
        b.drain(..b.len() - MAX_ENTRIES);
    }
}

/// `b.sort((a, b2) => a.t - b2.t)` — stable; a comparison that is NaN is
/// „equal"; a `null` line throws as soon as it is compared.
fn sort_by_time(b: &mut [Json]) -> Result<(), CoreError> {
    for i in 1..b.len() {
        let mut j = i;
        while j > 0 {
            let d = num(field(&b[j - 1], "t")?) - num(field(&b[j], "t")?);
            if d > 0.0 {
                b.swap(j - 1, j);
                j -= 1;
            } else {
                break;
            }
        }
    }
    Ok(())
}

/// The first `n` UTF-16 units of `s` (`String.prototype.slice(0, n)`).
fn utf16_prefix(s: &str, n: usize) -> &str {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        units += c.len_utf16();
        if units > n {
            return &s[..i];
        }
    }
    s
}

fn utf16_len(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

// ── device time ─────────────────────────────────────────────────────────────

/// `new Date(v)`'s time value: a number as it is, `null` 0, a string parsed,
/// `undefined` and objects invalid; TimeClip keeps whole milliseconds within
/// ±8.64e15.
fn date_ms(v: Option<&Json>) -> Option<i64> {
    let n = match v? {
        Json::Null => 0.0,
        Json::Bool(b) => *b as u8 as f64,
        Json::Num(n) => *n,
        Json::Str(s) => js::parse_iso(s)? as f64,
        a @ Json::Arr(_) => js::parse_iso(&jstr(Some(a)))? as f64,
        Json::Obj(_) => return None,
    };
    (n.is_finite() && n.abs() <= 8.64e15).then(|| n.trunc() as i64)
}

fn offset_at(zone: &Zone, ms: i64) -> f64 {
    let at = ms as f64;
    zone.iter()
        .min_by(|a, b| (a.0 - at).abs().total_cmp(&(b.0 - at).abs()))
        .map(|z| z.1)
        .unwrap_or(0.0)
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// The device's calendar and clock fields of an instant.
struct Local {
    year: i64,
    month: i64,
    day: i64,
    ms_of_day: i64,
}

fn local(zone: &Zone, ms: i64) -> Local {
    let at = (ms as f64 - offset_at(zone, ms) * 60_000.0).round() as i64;
    let (year, month, day) = civil_from_days(at.div_euclid(86_400_000));
    Local { year, month, day, ms_of_day: at.rem_euclid(86_400_000) }
}

fn two(n: i64) -> String {
    format!("{n:02}")
}

/// `HH:MM:SS.mmm` in device time.
fn clock_time(zone: &Zone, v: Option<&Json>) -> String {
    let Some(ms) = date_ms(v) else { return "NaN:NaN:NaN.NaN".into() };
    let r = local(zone, ms).ms_of_day;
    format!("{}:{}:{}.{:03}", two(r / 3_600_000), two(r / 60_000 % 60), two(r / 1000 % 60), r % 1000)
}

/// The calendar day in device time, `TT.MM.JJJJ`.
fn day_label(zone: &Zone, v: Option<&Json>) -> String {
    let Some(ms) = date_ms(v) else { return "NaN.NaN.NaN".into() };
    let l = local(zone, ms);
    format!("{}.{}.{}", two(l.day), two(l.month), l.year)
}

/// The day marker in front of a day's lines (3360: a recording that runs over
/// midnight or several days read out of order without it).
fn day_marker(zone: &Zone, v: Option<&Json>) -> String {
    format!("── {} ──", day_label(zone, v))
}

/// `entryLines`: time, gap to the line before, event — with a day marker
/// before the first line and at every change of date.
fn entry_lines(zone: &Zone, entries: &[Json]) -> Result<Vec<String>, CoreError> {
    let mut lines = Vec::new();
    let mut prev: Option<Json> = match entries.first() {
        Some(e) => field(e, "t")?.cloned(),
        None => Some(Json::Num(0.0)),
    };
    let mut day = String::new();
    for e in entries {
        let t = field(e, "t")?;
        let label = day_label(zone, t);
        if label != day {
            day = label;
            lines.push(day_marker(zone, t));
        }
        // 3390: whole milliseconds — a test run's controlled clock hands out
        // fractions, and the line read „+10767.02587890625ms" (#42).
        let since_prev = js_round(num(t) - num(prev.as_ref()));
        prev = t.cloned();
        let delta = if since_prev > 0.0 { format!("+{}ms", jsn::number(since_prev)) } else { "+0ms".into() };
        let d = field(e, "d")?;
        let detail = if truthy(d) { format!("  {}", jstr(d)) } else { String::new() };
        // 3630j: a line counted on its first entry says how often and until when.
        let n = field(e, "n")?;
        let tl = field(e, "tl")?;
        let times = if truthy(n) && num(n) > 1.0 {
            let until = if truthy(tl) && !strict_eq(tl, t) { format!(", zuletzt {}", clock_time(zone, tl)) } else { String::new() };
            format!("  ×{}{until}", jstr(n))
        } else {
            String::new()
        };
        lines.push(format!("{}  {delta:>8}  {}{detail}{times}", clock_time(zone, t), jstr(field(e, "ev")?)));
    }
    Ok(lines)
}

// ── what a line may carry ───────────────────────────────────────────────────

/// Shortens an opaque room/device id to a readable start (no content).
pub fn short_id(id: Option<&Value>) -> Result<Value, CoreError> {
    let Some(id) = id.filter(|v| js::truthy(Some(v))) else { return Ok(json!("—")) };
    let long = |len: f64| len > 12.0;
    match id {
        Value::String(s) if long(utf16_len(s) as f64) => Ok(json!(format!("{}…", utf16_prefix(s, 12)))),
        Value::Array(a) if long(a.len() as f64) => Ok(json!(format!("{}…", jstr(Some(&to_json(&Value::Array(a[..12].to_vec()))))))),
        Value::Object(o) if o.get("length").is_some_and(|l| long(js::js_number(l))) => Err(thrown("id.slice is not a function")),
        other => Ok(other.clone()),
    }
}

fn is_route_word(part: &str) -> bool {
    // /^[a-z]+(?:[-_][a-z]+)*$/
    !part.is_empty()
        && part.split(['-', '_']).all(|w| !w.is_empty() && w.bytes().all(|b| b.is_ascii_lowercase()))
}

/// 2941i — the path as it may stand in the shareable recording: the shape of
/// the way without the ids in it. The recording is built to be passed on
/// (support, chat), and the path carried exactly the values the probe keeps
/// out of the query: the short code (`/code/K7M2XQ` — for five minutes the key
/// to the person's own contact), invitation codes, AL-IDs (`/whoami/AC-…`),
/// house and file ids. A segment stays only when it looks like a route name —
/// lower-case words joined by `-`/`_`, no digit (`spaces`, `space-sync`,
/// `push`, `mine`); everything else becomes `…`. A route name with a digit
/// (`v1`) is lost with it — it says nothing about the fault anyway.
pub fn mask_diag_path(path: &str) -> String {
    path.split('/').map(|part| if part.is_empty() || (part.len() <= 40 && is_route_word(part)) { part } else { "…" }).collect::<Vec<_>>().join("/")
}

/// 3396 — which host may stand in the recording. In the development phase the
/// recording goes to us once a day with the AL-ID, and the statement (§11)
/// promises shortened ids. A foreign host is often exactly such an id: a
/// person's own S3/WebDAV server (bucket names stand in the host or the path),
/// their home IP, their DynDNS name. So a host stands in clear only for
/// Aregoland's own servers (and the place the app itself is loaded from);
/// every other one only as its kind: `google`, `lan` (home network, localhost,
/// `.local`), `ip` (another IP address), `public` (the few public services the
/// app asks by itself — weather, block lists) and else `own-storage`. The path
/// of anything not ours is `…` as a whole (`own: false`).
const OWN_DOMAINS: [&str; 3] = ["aregoland.eu", "aregoland.de", "aregoland.com"];
const GOOGLE_DOMAINS: [&str; 4] = ["google.com", "googleapis.com", "gstatic.com", "googleusercontent.com"];
const PUBLIC_DOMAINS: [&str; 4] = ["open-meteo.com", "gitlab.io", "githubusercontent.com", "github.com"];

fn under_domain(h: &str, domains: &[&str]) -> bool {
    domains.iter().any(|d| h == *d || h.strip_suffix(d).is_some_and(|rest| rest.ends_with('.')))
}

/// `^\d{1,3}(\.\d{1,3}){3}$` — the four parts, when it is that shape.
fn dotted_quad(h: &str) -> Option<[u32; 4]> {
    let parts: Vec<&str> = h.split('.').collect();
    if parts.len() != 4 || !parts.iter().all(|p| (1..=3).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit())) {
        return None;
    }
    let mut out = [0; 4];
    for (o, p) in out.iter_mut().zip(&parts) {
        *o = p.parse().ok()?;
    }
    Some(out)
}

fn is_private_ipv4(h: &str) -> bool {
    let Some([a, b, ..]) = dotted_quad(h) else { return false };
    a == 10 || a == 127 || (a == 172 && (16..=31).contains(&b)) || (a == 192 && b == 168) || (a == 169 && b == 254) || (a == 100 && (64..=127).contains(&b))
}

fn is_hex(b: u8) -> bool {
    b.is_ascii_digit() || (b'a'..=b'f').contains(&b)
}

/// `{host, own}` of a request's hostname.
pub fn diag_host_label(hostname: &str, host: &str, app: &str) -> (String, bool) {
    let h = hostname.to_lowercase();
    if under_domain(&h, &OWN_DOMAINS) || (!app.is_empty() && h == app.to_lowercase()) {
        return (host.to_string(), true);
    }
    if under_domain(&h, &GOOGLE_DOMAINS) {
        return ("google".into(), false);
    }
    let bare = h.strip_prefix('[').unwrap_or(&h);
    let bare = bare.strip_suffix(']').unwrap_or(bare);
    let ula = {
        let b = bare.as_bytes();
        b.len() >= 5 && b[0] == b'f' && (b[1] == b'c' || b[1] == b'd') && is_hex(b[2]) && is_hex(b[3]) && b[4] == b':'
    };
    if bare == "localhost" || h.ends_with(".local") || is_private_ipv4(&h) || bare == "::1" || ula || bare.starts_with("fe80:") {
        return ("lan".into(), false);
    }
    if dotted_quad(&h).is_some() || bare.contains(':') {
        return ("ip".into(), false);
    }
    if under_domain(&h, &PUBLIC_DOMAINS) {
        return ("public".into(), false);
    }
    ("own-storage".into(), false)
}

/// 3359: only a plain code (`invalid_signature`, `fsk_zu_niedrig`) is taken
/// from a refusal — never a message text, which could carry a name or an id.
pub fn refusal_code(error: Option<&Value>) -> Option<String> {
    let s = error?.as_str()?;
    let b = s.as_bytes();
    (!b.is_empty() && b.len() <= 48 && b[0].is_ascii_lowercase() && b[1..].iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')).then(|| s.to_string())
}

// ── the store ───────────────────────────────────────────────────────────────

fn text(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

fn ring_key(probe: &str) -> LocalKey {
    families::AREGOLAND_DIAG_.key(probe)
}

fn switch_key(probe: &str) -> LocalKey {
    families::AREGOLAND_DIAG_.key(&format!("{probe}_enabled"))
}

/// A route of the table as the URL parts the network probe reads: the app's
/// own server (`host` with its port), the route's path and method (6097ay).
fn route_url(route: &str, host: &str) -> Result<(UrlParts, String), CoreError> {
    let r = crate::transport::api::route(route).ok_or(CoreError::Refused("diag: no such route"))?;
    let hostname = host.rsplit_once(':').map(|(h, _)| h).unwrap_or(host).to_string();
    Ok((UrlParts { hostname: hostname.clone(), host: host.to_string(), path: r.path.to_string(), app: hostname }, r.method.as_str().to_string()))
}

/// The call diagnostics' switch: unset → the phase (2166), else `"true"`.
fn call_on(cx: &Context, phase: bool) -> bool {
    match text(cx, &keys::AREGOLAND_CALL_DIAG_ENABLED) {
        None => phase,
        Some(s) => s == "true",
    }
}

/// „Automatisch senden"'s switch.
fn auto_switch_key() -> LocalKey {
    families::AREGOLAND_DIAG_.key("auto_send")
}

/// When the last send arrived (epoch ms), automatic or „Jetzt senden" — the
/// next automatic one carries only what came after.
fn auto_sent_key() -> LocalKey {
    families::AREGOLAND_DIAG_.key("auto_sent_at")
}

/// A stored ring: unreadable or not a list is empty, a longer one keeps its newest lines.
fn load(cx: &Context, probe: &str) -> Vec<Json> {
    match text(cx, &ring_key(probe)).filter(|r| !r.is_empty()).and_then(|r| jsn::parse(&r)) {
        Some(Json::Arr(mut a)) => {
            cap(&mut a);
            a
        }
        _ => Vec::new(),
    }
}

impl Diag {
    fn with_ring<R>(&self, cx: &Context, probe: &str, f: impl FnOnce(&mut Vec<Json>) -> R) -> R {
        let mut rings = self.rings.lock().unwrap_or_else(|e| e.into_inner());
        f(rings.entry(probe.to_string()).or_insert_with(|| load(cx, probe)))
    }

    /// The lines a text or a count looks at: with `since`, those that stood after it.
    fn since(&self, cx: &Context, probe: &str, since: Option<f64>) -> Result<Vec<Json>, CoreError> {
        let since = since.unwrap_or(0.0);
        self.with_ring(cx, probe, |b| {
            if since > 0.0 {
                let mut out = Vec::new();
                for e in b.iter() {
                    if num(last_at(e)?) > since {
                        out.push(e.clone());
                    }
                }
                Ok(out)
            } else {
                Ok(b.clone())
            }
        })
    }

    /// Standard: OFF — in the development phase ON (2166); a stored „false" always counts.
    pub fn enabled(&self, cx: &Context, phase: bool, probe: &str) -> bool {
        match text(cx, &switch_key(probe)) {
            None => phase,
            Some(s) => s == "true",
        }
    }

    fn set_enabled(&self, cx: &Context, probe: &str, on: bool) {
        let _ = cx.store.put(&switch_key(probe), if on { b"true" } else { b"false" });
    }

    /// `logDiag`: cheap — a push and the web's batched write; nothing while off.
    fn log(&self, cx: &Context, phase: bool, probe: &str, ev: Option<Json>, detail: Option<Json>) -> Result<bool, CoreError> {
        if !self.enabled(cx, phase, probe) {
            return Ok(false);
        }
        let now = js_round(cx.clock.now() as f64); // 3390: whole ms
        self.with_ring(cx, probe, |b| {
            if !count_repeat(b, ev.as_ref(), detail.as_ref(), now)? {
                b.push(line(now, ev, detail));
            }
            cap(b);
            Ok(true)
        })
    }

    /// 3360 — the `fcm:push` lines of the shell's persistent ring go into the
    /// push probe. The shell hands on the WHOLE ring at every wake; a watermark
    /// (newest line taken, in the store so it outlives a WebView restart)
    /// keeps out doubles. Each line keeps the time the shell got the push and
    /// is sorted in at its place — with the time of the takeover a backlog of
    /// up to 120 pushes stood in one millisecond (support #15/#21: „25–90 gleiche
    /// Zeilen auf einmal"), as if a storm had come. And the watermark moves with
    /// the probe off too: else switching it on loaded the whole native ring at
    /// once — pushes from before the switch. Content-free: the native line
    /// carries only kind, shortened room and whether the app was visible.
    fn native(&self, cx: &Context, phase: bool, entries: Option<&Value>) -> Result<bool, CoreError> {
        let list = match entries {
            Some(Value::String(s)) => match jsn::parse(s) {
                Some(Json::Arr(a)) => a,
                _ => return Ok(false),
            },
            Some(v @ Value::Array(_)) => match to_json(v) {
                Json::Arr(a) => a,
                _ => unreachable!(),
            },
            _ => return Ok(false),
        };
        let enabled = self.enabled(cx, phase, "push");
        let seen = text(cx, &keys::AREGOLAND_DIAG_NATIVE_PUSH_SEEN).map(|s| js::js_number(&Value::String(s))).unwrap_or(0.0);
        let seen = if seen.is_nan() { 0.0 } else { seen };
        let mut newest = seen;
        let mut taken = Vec::new();
        for e in &list {
            let (Some(Json::Num(t)), Some(Json::Str(ev))) = (soft_field(e, "t"), soft_field(e, "ev")) else { continue };
            if *t <= seen || ev != "fcm:push" {
                continue; // only the arrivals, not the rest of the call ring
            }
            if *t > newest {
                newest = *t;
            }
            if !enabled {
                continue;
            }
            let d = match soft_field(e, "d") {
                Some(Json::Str(d)) => Some(Json::Str(d.clone())),
                _ => None,
            };
            taken.push(line(*t, Some(Json::Str(NATIVE_PUSH_LINE.into())), d));
        }
        let added = !taken.is_empty();
        if added {
            self.with_ring(cx, "push", |b| {
                b.extend(taken);
                sort_by_time(b)?;
                cap(b);
                Ok::<(), CoreError>(())
            })?;
        }
        if newest > seen {
            let _ = cx.store.put(&keys::AREGOLAND_DIAG_NATIVE_PUSH_SEEN, jsn::number(newest).as_bytes());
        }
        Ok(added)
    }

    fn request_place(url: Option<&UrlParts>) -> (String, String) {
        match url {
            // No query ever; a foreign host only as its kind, its path not at all.
            Some(u) => {
                let (host, own) = diag_host_label(&u.hostname, &u.host, &u.app);
                (host, if own { mask_diag_path(&u.path) } else { "…".into() })
            }
            None => ("?".into(), "?".into()),
        }
    }

    fn auto_on(&self, cx: &Context, phase: bool) -> bool {
        phase && text(cx, &auto_switch_key()).as_deref() != Some("false")
    }

    fn auto_last(&self, cx: &Context) -> Option<f64> {
        let n = js::js_number(&text(cx, &auto_sent_key()).map(Value::String).unwrap_or(Value::Null));
        (n.is_finite() && n > 0.0).then_some(n)
    }

    pub fn read(&self, cx: &Context) -> DiagRead {
        DiagRead { probes: DIAG_PROBES.to_vec(), auto_last: self.auto_last(cx).map(num_value).unwrap_or(Value::Null) }
    }

    pub fn query(&self, cx: &Context, q: DiagQuery) -> Result<Value, CoreError> {
        Ok(match q {
            DiagQuery::Constants => json!({
                "probes": DIAG_PROBES,
                "maxEntries": MAX_ENTRIES,
                "repeatWindowMs": REPEAT_WINDOW_MS as i64,
                "repeatLookback": REPEAT_LOOKBACK,
                "autoSendEveryMs": AUTO_SEND_EVERY_MS as i64,
            }),
            DiagQuery::Enabled { phase, probe } => json!(self.enabled(cx, phase, &probe)),
            DiagQuery::Summary { phase, call } => {
                let on = DIAG_PROBES.iter().filter(|p| self.enabled(cx, phase, p)).count() + call as usize;
                json!({ "on": on, "total": DIAG_PROBES.len() + 1 })
            }
            DiagQuery::Count { probe, since } => json!(self.since(cx, &probe, since)?.len()),
            DiagQuery::Times { probe, since } => {
                let mut times: Vec<i64> = vec![cx.clock.now()];
                for e in self.since(cx, &probe, since)? {
                    times.extend(["t", "tl"].iter().filter_map(|k| soft_field(&e, k)).filter_map(|v| date_ms(Some(v))));
                }
                times.sort_unstable();
                times.dedup();
                json!(times)
            }
            DiagQuery::Text { probe, title, since, header, zone } => json!(self.text(cx, &probe, &title, since, &header, &zone)?),
            DiagQuery::Lines { entries, zone } => match to_json(&entries) {
                Json::Arr(a) => json!(entry_lines(&zone, &a)?),
                _ => return Err(thrown("entries is not iterable")),
            },
            DiagQuery::Clock { ms, zone } => {
                let v = ms.as_ref().map(to_json);
                json!({ "clockTime": clock_time(&zone, v.as_ref()), "dayLabel": day_label(&zone, v.as_ref()), "dayMarker": day_marker(&zone, v.as_ref()) })
            }
            DiagQuery::ShortId { id } => short_id(id.as_ref())?,
            DiagQuery::MaskPath { path } => json!(mask_diag_path(&path)),
            DiagQuery::HostLabel { hostname, host, app } => {
                let (host, own) = diag_host_label(&hostname, &host, &app);
                json!({ "host": host, "own": own })
            }
            DiagQuery::Refusal { error } => refusal_code(error.as_ref()).map(Value::String).unwrap_or(Value::Null),
            DiagQuery::AutoOn { phase } => json!(self.auto_on(cx, phase)),
            DiagQuery::AutoLast => self.auto_last(cx).map(num_value).unwrap_or(Value::Null),
            DiagQuery::CallOn { phase } => json!(call_on(cx, phase)),
            DiagQuery::AutoDue { phase, now } => {
                if !self.auto_on(cx, phase) {
                    json!({ "outcome": "off" })
                } else {
                    let last = self.auto_last(cx).unwrap_or(0.0);
                    if now - last < AUTO_SEND_EVERY_MS {
                        json!({ "outcome": "not-due" })
                    } else {
                        json!({ "since": num_value(last) })
                    }
                }
            }
        })
    }

    /// `getProbeText`: the recording as shareable text, with a head that says
    /// which app version and which shell the device runs — the same layout as
    /// the call diagnostics, with the probe's title.
    fn text(&self, cx: &Context, probe: &str, title: &str, since: Option<f64>, header: &TextHeader, zone: &Zone) -> Result<String, CoreError> {
        let entries = self.since(cx, probe, since)?;
        let shell = header.shell.as_ref().filter(|s| js::truthy(Some(s))).map(to_json);
        let platform = match &shell {
            Some(info) => format!(
                "{} {} (Build {})",
                if soft_field(info, "platform") == Some(&Json::Str("ios".into())) { "iPhone-App" } else { "Android-Hülle" },
                jstr(soft_field(info, "versionName")),
                jstr(soft_field(info, "versionCode"))
            ),
            None if header.native_shell => "native Hülle".into(),
            // 3832b: the Windows app's head read „Browser/PWA" (#141).
            None => match header.pc_shell.as_ref().filter(|p| !p.is_empty()) {
                Some(pc) => format!("PC-Hülle {pc}"),
                None => "Browser/PWA".into(),
            },
        };
        let mut lines = vec![
            // 658b: the top line = the native shell's freshness (current / OUTDATED).
            header.freshness.clone(),
            format!("Aregoland — {title}"),
            format!("Stand der App: {}", header.app_state),
            format!("Plattform: {platform}"),
        ];
        if let Some(model) = shell.as_ref().and_then(|s| soft_field(s, "deviceModel")).filter(|m| truthy(Some(m))) {
            lines.push(format!("Gerät: {}", jstr(Some(model))));
        }
        if let Some(heap) = header.heap.as_ref().filter(|h| !h.is_empty()) {
            lines.push(heap.clone());
        }
        // 3390d: a browser driven by a test run says so — the CEO's daily round
        // puts such reports behind the real ones as „Testlauf".
        if header.driven {
            lines.push("Gesteuert: ja (automatisierter Browser)".into());
        }
        let now = cx.clock.now();
        lines.push(format!("Erstellt: {}  ({})", clock_time(zone, Some(&Json::Num(now as f64))), js::iso(now)));
        lines.push(format!("Einträge: {}", entries.len()));
        lines.push(RULE.into());
        if entries.is_empty() {
            lines.push("(noch keine Ereignisse aufgezeichnet)".into());
        } else {
            lines.extend(entry_lines(zone, &entries)?);
        }
        Ok(lines.join("\n"))
    }

    pub fn act(&mut self, cx: &Context, action: DiagAction) -> Result<Value, CoreError> {
        Ok(match action {
            DiagAction::SetEnabled { probe, on } => {
                self.set_enabled(cx, &probe, on);
                Value::Null
            }
            DiagAction::Log { phase, probe, ev, detail } => {
                json!({ "write": self.log(cx, phase, &probe, ev.as_ref().map(to_json), detail.as_ref().map(to_json))? })
            }
            DiagAction::Flush { probe } => {
                let body = self.rings.lock().unwrap_or_else(|e| e.into_inner()).get(&probe).map(|b| jsn::stringify(&Json::Arr(b.clone()))).unwrap_or_else(|| "[]".into());
                let _ = cx.store.put(&ring_key(&probe), body.as_bytes());
                Value::Null
            }
            DiagAction::Clear { probe } => {
                self.rings.lock().unwrap_or_else(|e| e.into_inner()).insert(probe.clone(), Vec::new());
                let _ = cx.store.remove(&ring_key(&probe));
                Value::Null
            }
            DiagAction::Native { phase, entries } => json!({ "write": self.native(cx, phase, entries.as_ref())? }),
            DiagAction::SetAll { phase, on } => {
                // Like the single switches only the opt-in flag: nothing is
                // deleted, nothing is sent by itself. Switching the push probe
                // ON notes the push state once, as its own switch does.
                let mut snapshot = false;
                for probe in DIAG_PROBES {
                    let was = self.enabled(cx, phase, probe);
                    self.set_enabled(cx, probe, on);
                    snapshot |= on && !was && probe == "push";
                }
                json!({ "snapshot": snapshot })
            }
            DiagAction::Request { phase, url, method, status, sent, ms, refusal } => {
                let (host, path) = Self::request_place(url.as_ref());
                let sent_note = if sent > 0.0 { format!(" sent={}B", jsn::number(sent)) } else { String::new() };
                let mut detail = format!("host={host} path={path}{sent_note} +{}ms", jsn::number(js_round(ms)));
                // 3359: a refusal names its reason code — a bare „403" left the
                // cause to guessing (#15 /push/reminders).
                if (400.0..500.0).contains(&status) {
                    if let Some(code) = refusal_code(refusal.as_ref()) {
                        detail = format!("{detail} err={code}");
                    }
                }
                let ev = format!("{method} {}", jsn::number(status));
                json!({ "write": self.log(cx, phase, "network", Some(Json::Str(ev)), Some(Json::Str(detail)))? })
            }
            DiagAction::RequestFailed { phase, url, method, error } => {
                let (host, path) = Self::request_place(url.as_ref());
                let detail = format!("host={host} path={path} {}", utf16_prefix(&error, 60));
                json!({ "write": self.log(cx, phase, "network", Some(Json::Str(format!("{method} FAILED"))), Some(Json::Str(detail)))? })
            }
            DiagAction::CallSet { phase, on, at } => {
                let was = call_on(cx, phase);
                let _ = cx.store.put(&keys::AREGOLAND_CALL_DIAG_ENABLED, if on { b"true" } else { b"false" });
                if on && !was {
                    let _ = cx.store.put(&keys::AREGOLAND_CALL_DIAG_CLEARED_AT, jsn::number(at).as_bytes());
                }
                Value::Null
            }
            DiagAction::RouteRequest { phase, route, host, status, sent, ms, refusal } => {
                let (url, method) = route_url(&route, &host)?;
                return self.act(cx, DiagAction::Request { phase, url: Some(url), method, status, sent, ms, refusal });
            }
            DiagAction::RouteFailed { phase, route, host, error } => {
                let (url, method) = route_url(&route, &host)?;
                return self.act(cx, DiagAction::RequestFailed { phase, url: Some(url), method, error });
            }
            DiagAction::CallClear { at } => {
                let _ = cx.store.remove(&keys::AREGOLAND_CALL_DIAG);
                let _ = cx.store.put(&keys::AREGOLAND_CALL_DIAG_CLEARED_AT, jsn::number(at).as_bytes());
                Value::Null
            }
            DiagAction::AutoSet { on } => {
                let _ = cx.store.put(&auto_switch_key(), if on { b"true" } else { b"false" });
                Value::Null
            }
            DiagAction::AutoSent { at, ok, error } => {
                // `daily_done`: this device already sent today (a second tab, a
                // cleared storage) — counted as sent, so the app does not ask
                // again every hour.
                if ok || error.as_ref().and_then(Value::as_str) == Some("daily_done") {
                    let _ = cx.store.put(&auto_sent_key(), jsn::number(at).as_bytes());
                    json!("sent")
                } else {
                    json!("failed")
                }
            }
            DiagAction::SentNow { at, ok, error } => {
                // A success also counts for the automatic send, so the next one
                // does not send the same lines again.
                if ok {
                    let _ = cx.store.put(&auto_sent_key(), jsn::number(at).as_bytes());
                    json!("sent")
                } else if error.as_ref().and_then(Value::as_str) == Some("manual_rate_limited") {
                    json!("too-often")
                } else {
                    json!("failed")
                }
            }
        })
    }
}
