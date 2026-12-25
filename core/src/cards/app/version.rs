//! How far this app is behind the live one (4928i), moved into the core from
//! `src/app/lib/version-sync.ts`:
//!
//! * **the web part's drift** (`drift`): no server commit or an own commit
//!   that is unknown — ok; the same commit — ok, and every drift mark and
//!   reload attempt goes; another commit — soft from the first sight on, hard
//!   once the hard-after time has run since it. The first sight is kept per
//!   own bundle (`version-drift-since:<own>`, read as the store holds it; 5216:
//!   per pair `<own>:<live>` every new live release started the clock again,
//!   so a phone app whose process is only ever thawed stayed on its bundle for
//!   days without the block ever coming), a later live release keeps it; a
//!   missing, unreadable or future one is taken as now and written, and then
//!   every other mark goes (the old pair marks too);
//! * **the hard-after time**: 24 h, or the stored override when it reads
//!   (`parseInt`) as at least a minute;
//! * **the native shell's state** (`native`, Android only): behind the
//!   latest build soft; hard once the deadline has passed and the build is
//!   below the deadline's build (an older server without it: the latest);
//! * **the freshness line** (`line`, `webPart`) of the diagnostics and the
//!   status block — the web part warns only when it runs behind live: by the
//!   commits' own times when both are known (5317), else on any other commit.
//!
//! What stays on the web: the fetch of `/version`, `Date.parse` of the
//! deadline, the service worker, the shell's update, the polling, the hook,
//! and the removal of the marks by their prefixes (the reload attempts are
//! declared nowhere).

use serde_json::{json, Value};

use crate::doors::families;
use crate::jsv::jv::num_value;
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

pub const DEFAULT_HARD_AFTER_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
/// An override below a minute is no override.
pub const MIN_HARD_AFTER_MS: f64 = 60_000.0;
const DRIFT_PREFIX: &str = "version-drift-since:";
const RELOAD_ATTEMPT_PREFIX: &str = "version-reload-attempt:";

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("version: {why}"))
}

/// JavaScript's `parseInt(text, 10)`: leading white space, a sign, the decimal
/// digits as far as they go; none — NaN.
pub fn parse_int(text: &str) -> f64 {
    let t = text.trim_start_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}');
    let (neg, rest) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return f64::NAN;
    }
    let n: f64 = digits.parse().unwrap_or(f64::NAN);
    if neg { -n } else { n }
}

/// `readHardAfterMs`: the stored override as the platform read it.
pub fn hard_after_ms(raw: Option<&str>) -> f64 {
    match raw {
        None | Some("") => DEFAULT_HARD_AFTER_MS,
        Some(r) => {
            let p = parse_int(r);
            if !p.is_finite() || p < MIN_HARD_AFTER_MS { DEFAULT_HARD_AFTER_MS } else { p }
        }
    }
}

/// `nativeDriftState`: `latest` behind `local` or none — ok; no deadline —
/// soft; past the deadline and below its build — hard.
pub fn native_state(local: f64, latest: Option<f64>, hard_at: Option<f64>, hard_code: Option<f64>, now: f64) -> &'static str {
    let Some(latest) = latest else { return "ok" };
    if latest <= local {
        return "ok";
    }
    let Some(hard_at) = hard_at.filter(|h| h.is_finite()) else { return "soft" };
    if local >= hard_code.unwrap_or(latest) {
        return "soft";
    }
    if now >= hard_at { "hard" } else { "soft" }
}

fn opt_num(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64)
}

/// The shell's state as the platform holds it: Android with a number build only.
fn shell_native(shell: Option<&Value>, latest: Option<f64>, hard_at: Option<f64>, hard_code: Option<f64>, now: f64) -> Value {
    match shell {
        Some(s) if s.get("platform").and_then(Value::as_str) == Some("android") && s.get("versionCode").is_some_and(Value::is_number) => {
            let local = s["versionCode"].as_f64().unwrap_or(f64::NAN);
            json!({ "state": native_state(local, latest, hard_at, hard_code, now), "localCode": num_value(local) })
        }
        _ => json!({ "state": "ok", "localCode": null }),
    }
}

/// `shellFreshnessLine`.
fn shell_line(shell: Option<&Value>, pc: Option<&str>, apple: bool, latest: Option<f64>) -> String {
    let code = shell.and_then(|s| s.get("versionCode")).and_then(Value::as_f64);
    let (Some(s), Some(local)) = (shell, code) else {
        if shell.is_none() {
            if let Some(pc) = pc {
                return format!("App-Stand: PC-Hülle {pc} (Web-Teil aktualisiert sich selbst)");
            }
            if apple {
                return "App-Stand: Mac-App (Web-Teil im App-Bündel)".into();
            }
        }
        return "App-Stand: Web-App (aktualisiert sich selbst)".into();
    };
    let n = crate::js::js_num(local);
    if s.get("platform").and_then(Value::as_str) != Some("android") {
        return format!("App-Stand: iPhone-App Build {n} (Updates über den App Store)");
    }
    if s.get("applicationId").and_then(Value::as_str) == Some("eu.aregoland.app.kotlin") {
        return format!("App-Stand: Kotlin-Testhülle Build {n} (nicht im Play Store, kein Vergleich)");
    }
    let Some(latest) = latest else {
        return format!("App-Stand: native Hülle Build {n} (neueste Version gerade nicht prüfbar)");
    };
    if local >= latest {
        return format!("App-Stand: aktuell (native Hülle Build {n})");
    }
    format!("⚠ VERALTET: native Hülle Build {n} installiert, aktuell ist Build {} — bitte App aktualisieren", crate::js::js_num(latest))
}

/// The first nine UTF-16 units (`slice(0, 9)`).
fn short(c: &str) -> String {
    String::from_utf16_lossy(&c.encode_utf16().take(9).collect::<Vec<u16>>())
}

/// `withWebPartFreshness`: the web part's half before the shell's, when it runs behind.
///
/// 5317: another commit alone is not „behind" — a Mac on a build landed after
/// live read „VERALTET" although it ran newer. With both commits' own times
/// known (`localAt`/`serverAt`, ms), a running commit as old as live or newer
/// keeps the shell line; either time unknown — as before, any other commit warns.
///
/// 6578: a seat's check build serves its embedded web part for good, so
/// „noch nicht bereitgelegt" sent the reader looking for a failed download.
/// `check` names the build instead.
pub fn web_part(shell_line: &str, local: &str, server: Option<&str>, ready: bool, local_at: Option<f64>, server_at: Option<f64>, check: bool) -> String {
    let Some(server) = server.filter(|s| !s.is_empty()) else { return shell_line.into() };
    if local == "unknown" || server == local {
        return shell_line.into();
    }
    if let (Some(l), Some(s)) = (local_at.filter(|n| n.is_finite() && *n > 0.0), server_at.filter(|n| n.is_finite() && *n > 0.0)) {
        if l >= s {
            return shell_line.into();
        }
    }
    let state = if check {
        "Prüf-Build, nimmt nie eine neue Version von live"
    } else if ready {
        "neue Version liegt bereit, wirkt erst nach Neustart der App"
    } else {
        "neue Version noch nicht bereitgelegt"
    };
    let web = format!("⚠ Web-Teil VERALTET: läuft {}, live ist {} — {state}", short(local), short(server));
    // `/^App-Stand: aktuell \((.*)\)$/` → "$1 aktuell", then `/^App-Stand: /` away (`.` takes no line end).
    let line_end = |s: &str| s.contains(['\n', '\r', '\u{2028}', '\u{2029}']);
    let mut half = shell_line.to_string();
    if let Some(inner) = half.strip_prefix("App-Stand: aktuell (").and_then(|r| r.strip_suffix(')')) {
        if !line_end(inner) {
            half = format!("{inner} aktuell");
        }
    }
    if let Some(rest) = half.strip_prefix("App-Stand: ") {
        half = rest.to_string();
    }
    format!("{web} · {half}")
}

pub fn query(cx: &Context, v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "version question").map_err(bad)?;
    let out = match q.as_str() {
        "native" => {
            let local = m.number("local").map_err(bad)?;
            let latest = opt_num(m.opt_value("latest").map_err(bad)?.as_ref());
            let hard_at = opt_num(m.opt_value("hardAt").map_err(bad)?.as_ref());
            let hard_code = opt_num(m.opt_value("hardCode").map_err(bad)?.as_ref());
            let now = m.number("now").map_err(bad)?;
            json!(native_state(local, latest, hard_at, hard_code, now))
        }
        "shellNative" => {
            let shell = m.opt_value("shell").map_err(bad)?.filter(|s| !s.is_null());
            let latest = opt_num(m.opt_value("latest").map_err(bad)?.as_ref());
            let hard_at = opt_num(m.opt_value("hardAt").map_err(bad)?.as_ref());
            let hard_code = opt_num(m.opt_value("hardCode").map_err(bad)?.as_ref());
            shell_native(shell.as_ref(), latest, hard_at, hard_code, cx.clock.now() as f64)
        }
        "line" => {
            let shell = m.opt_value("shell").map_err(bad)?.filter(|s| !s.is_null());
            let pc = m.opt_string("pc").map_err(bad)?;
            let apple = m.bool("apple").map_err(bad)?;
            let latest = opt_num(m.opt_value("latest").map_err(bad)?.as_ref());
            let local = m.string("local").map_err(bad)?;
            let server = m.opt_string("server").map_err(bad)?;
            let ready = m.bool("ready").map_err(bad)?;
            let local_at = opt_num(m.opt_value("localAt").map_err(bad)?.as_ref());
            let server_at = opt_num(m.opt_value("serverAt").map_err(bad)?.as_ref());
            let check = m.opt_value("checkBuild").map_err(bad)?.and_then(|v| v.as_bool()).unwrap_or(false);
            json!(web_part(&shell_line(shell.as_ref(), pc.as_deref(), apple, latest), &local, server.as_deref(), ready, local_at, server_at, check))
        }
        "webPart" => {
            let line = m.string("shellLine").map_err(bad)?;
            let local = m.string("local").map_err(bad)?;
            let server = m.opt_string("server").map_err(bad)?;
            let ready = m.bool("ready").map_err(bad)?;
            let local_at = opt_num(m.opt_value("localAt").map_err(bad)?.as_ref());
            let server_at = opt_num(m.opt_value("serverAt").map_err(bad)?.as_ref());
            json!(web_part(&line, &local, server.as_deref(), ready, local_at, server_at, false))
        }
        other => return Err(bad(format!("unknown question `{other}`"))),
    };
    m.done().map_err(bad)?;
    Ok(out)
}

pub fn act(cx: &Context, v: &Value) -> Result<Value, CoreError> {
    let (op, mut m) = Members::tagged(v.clone(), "op", "version action").map_err(bad)?;
    let out = match op.as_str() {
        "drift" => {
            let local = m.string("local").map_err(bad)?;
            let server = m.opt_string("server").map_err(bad)?.filter(|s| !s.is_empty());
            let over = m.opt_string("override").map_err(bad)?;
            m.done().map_err(bad)?;
            drift(cx, &local, server.as_deref(), over.as_deref())
        }
        other => return Err(bad(format!("unknown action `{other}`"))),
    };
    Ok(out)
}

/// `fetchVersionInfo` after the answer: the state, the first sight, the
/// times — and which marks the platform removes (`clear`: their prefixes,
/// `keep`: the one mark that stays).
fn drift(cx: &Context, local: &str, server: Option<&str>, over: Option<&str>) -> Value {
    let hard_after = hard_after_ms(over);
    let ok = |clear: bool| {
        let mut o = json!({ "state": "ok", "driftSince": null, "hardAfterMs": num_value(hard_after), "hardRemainingMs": null });
        if clear {
            o["clear"] = json!({ "prefixes": [DRIFT_PREFIX, RELOAD_ATTEMPT_PREFIX], "keep": null });
        }
        o
    };
    let Some(server) = server else { return ok(false) };
    if local == "unknown" {
        return ok(false);
    }
    if server == local {
        return ok(true);
    }
    let now = cx.clock.now() as f64;
    // 5216: per own bundle — since when THIS bundle is behind, whatever live is now.
    let key = families::VERSION_DRIFT_SINCE_.key(local);
    let stored = cx.store.get_committed(&key).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned());
    let read = stored.filter(|s| !s.is_empty()).map(|s| parse_int(&s)).filter(|n| n.is_finite());
    let mut out = json!({});
    let since = match read {
        Some(s) if s <= now => s,
        _ => {
            let _ = cx.store.put(&key, crate::js::js_num(now).as_bytes());
            out["clear"] = json!({ "prefixes": [DRIFT_PREFIX, RELOAD_ATTEMPT_PREFIX], "keep": key.name() });
            now
        }
    };
    let elapsed = now - since;
    out["state"] = json!(if elapsed >= hard_after { "hard" } else { "soft" });
    out["driftSince"] = num_value(since);
    out["hardAfterMs"] = num_value(hard_after);
    out["hardRemainingMs"] = num_value((hard_after - elapsed).max(0.0));
    out
}
