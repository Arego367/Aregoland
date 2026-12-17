//! House monitoring (card 6 6.73, 5528d, plan 4724p/x piece 6, Aras Q756):
//! what the founder is told about one node of his house.
//!
//! `nodeFindings(node)` reads a row of the node list (`GET /space-nodes`:
//! `status`, `is_online`, `last_seen_at` and the node's own `health`, 5528b/c)
//! at the call's clock and answers `{level, findings}`: every finding
//! `{key, level, values}` — `key` names what is wrong together with its likely
//! cause (the screen's text hangs on it), `level` is `ok`, `warn` or `bad`,
//! `values` what the text names (times as ISO text, counts). The worst level
//! comes first; nothing wrong is the one finding `ok`. A removed node has
//! none.
//!
//! The keys:
//! * `offline` (bad) — the node's line to us is down, `since` = last seen;
//!   `offline_cert_expired` when its last word was an expired certificate.
//! * `no_health` (warn) — online, but it never told its health (a daemon from
//!   before 5528b, or just connected).
//! * `unreachable_<reason>` (bad) — members cannot reach its house line from
//!   outside: `name_unknown`, `name_elsewhere` (the name points elsewhere —
//!   behind a router: not at its public address), `closed` (nothing answers at
//!   the port — forwarding or firewall), `no_tls`, `not_house_line` (another
//!   device answers), `unknown`.
//! * `cert_expired`, `cert_wrong_name`, `cert_untrusted`, `cert_unreadable`,
//!   `no_tls` (bad); `cert_renew_late` (warn, `notAfter`, `daysLeft`).
//! * `reach_unknown` (warn) — it has a house line but was never checked from
//!   outside; `reach_old` (warn) — the last check is older than three days.
//! * `line_unstable` (warn) — its own line to us broke 3 times or more in a
//!   day (`count`): wakes and finding the house suffer.
//! * `members_unreached` / `members_dropped` / `members_login` (warn; bad when
//!   3 or more devices) — member devices could not connect in the last day, by
//!   the word most of their tries ended with (`devices`, `unreached`,
//!   `loginFailed`, `dropped`, `lastAt`).

use super::js;
use super::roles::{Run, S};
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::transport::delivery::json::parse_iso;

pub const OPS: [&str; 1] = ["nodeFindings"];

const DAY_MS: f64 = 86_400_000.0;
/// The node checks itself daily; older than this, the check is called old.
const REACH_OLD_MS: f64 = 3.0 * DAY_MS;
/// Breaks of its own line a day from which it is called unstable.
const LINE_UNSTABLE: f64 = 3.0;
/// Member devices with trouble from which it is bad.
const MEMBERS_BAD: f64 = 3.0;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Level {
    Ok,
    Warn,
    Bad,
}

impl Level {
    fn word(self) -> &'static str {
        match self {
            Level::Ok => "ok",
            Level::Warn => "warn",
            Level::Bad => "bad",
        }
    }
}

struct Finding {
    key: String,
    level: Level,
    values: Vec<(&'static str, Jv)>,
}

fn text(v: Option<&Jv>) -> Option<String> {
    match v {
        Some(Jv::Str(s)) => Some(lossy(s)),
        _ => None,
    }
}

fn num(v: Option<&Jv>) -> f64 {
    match v {
        Some(Jv::Num(n)) if n.is_finite() && *n >= 0.0 => *n,
        _ => 0.0,
    }
}

fn is(v: Option<&Jv>, word: &str) -> bool {
    text(v).as_deref() == Some(word)
}

/// The findings of one node row at `now`.
fn findings(node: Option<&Jv>, now: f64) -> Vec<Finding> {
    let mut out: Vec<Finding> = Vec::new();
    let Some(node) = node else { return out };
    if !is(node.get("status"), "active") {
        return out;
    }
    let health = match node.get("health") {
        Some(h @ Jv::Obj(_)) => Some(h),
        _ => None,
    };
    let cert = health.and_then(|h| h.get("cert")).filter(|c| matches!(c, Jv::Obj(_)));
    let cert_state = cert.and_then(|c| text(c.get("state")));
    let not_after = cert.and_then(|c| text(c.get("notAfter")));

    if !matches!(node.get("is_online"), Some(Jv::Bool(true))) {
        let since = text(node.get("last_seen_at")).or_else(|| health.and_then(|h| text(h.get("reported_at"))));
        let key = if cert_state.as_deref() == Some("expired") { "offline_cert_expired" } else { "offline" };
        out.push(Finding { key: key.into(), level: Level::Bad, values: since.map(|s| vec![("since", Jv::s(&s))]).unwrap_or_default() });
        return out;
    }
    let Some(health) = health else {
        out.push(Finding { key: "no_health".into(), level: Level::Warn, values: vec![] });
        return out;
    };

    // The certificate as the node reads it, and as the outside saw it — said once.
    let mut said: Vec<&'static str> = Vec::new();
    let mut say = |out: &mut Vec<Finding>, key: &'static str, level: Level, values: Vec<(&'static str, Jv)>| {
        if !said.contains(&key) {
            said.push(key);
            out.push(Finding { key: key.into(), level, values });
        }
    };
    match cert_state.as_deref() {
        Some("expired") => say(&mut out, "cert_expired", Level::Bad, not_after.iter().map(|n| ("notAfter", Jv::s(n))).collect()),
        Some("unreadable") => say(&mut out, "cert_unreadable", Level::Bad, vec![]),
        Some("none") => say(&mut out, "no_tls", Level::Bad, vec![]),
        Some("renew_late") => {
            let mut values = Vec::new();
            if let Some(n) = &not_after {
                values.push(("notAfter", Jv::s(n)));
                if let Some(end) = parse_iso(n) {
                    values.push(("daysLeft", Jv::Num(((end - now) / DAY_MS).floor().max(0.0))));
                }
            }
            say(&mut out, "cert_renew_late", Level::Warn, values);
        }
        _ => {}
    }

    let reach = health.get("reach").filter(|r| matches!(r, Jv::Obj(_)));
    match reach {
        None => {
            if cert.is_some() {
                say(&mut out, "reach_unknown", Level::Warn, vec![]);
            }
        }
        Some(reach) => {
            let at = text(reach.get("at"));
            if matches!(reach.get("reachable"), Some(Jv::Bool(false))) {
                let reason = match text(reach.get("reason")).as_deref() {
                    Some(r @ ("name_unknown" | "name_elsewhere" | "closed" | "no_tls" | "not_house_line")) => r.to_string(),
                    _ => "unknown".to_string(),
                };
                out.push(Finding { key: format!("unreachable_{reason}"), level: Level::Bad, values: at.iter().map(|a| ("checkedAt", Jv::s(a))).collect() });
            } else {
                match text(reach.get("tls")).as_deref() {
                    Some("expired") => say(&mut out, "cert_expired", Level::Bad, vec![]),
                    Some("wrong_name") => say(&mut out, "cert_wrong_name", Level::Bad, vec![]),
                    Some("untrusted") => say(&mut out, "cert_untrusted", Level::Bad, vec![]),
                    Some("none") => say(&mut out, "no_tls", Level::Bad, vec![]),
                    _ => {}
                }
            }
            if let Some(a) = at.as_deref().and_then(parse_iso) {
                if now - a > REACH_OLD_MS {
                    say(&mut out, "reach_old", Level::Warn, vec![("checkedAt", Jv::s(at.as_deref().unwrap_or_default()))]);
                }
            }
        }
    }

    let drops = num(health.get("line").and_then(|l| l.get("drops_24h")));
    if drops >= LINE_UNSTABLE {
        out.push(Finding { key: "line_unstable".into(), level: Level::Warn, values: vec![("count", Jv::Num(drops))] });
    }

    if let Some(m @ Jv::Obj(_)) = health.get("members_24h") {
        let devices = num(m.get("devices"));
        if devices > 0.0 {
            let (unreached, login, dropped) = (num(m.get("unreached")), num(m.get("login_failed")), num(m.get("dropped")));
            let key = if unreached >= login && unreached >= dropped {
                "members_unreached"
            } else if dropped >= login {
                "members_dropped"
            } else {
                "members_login"
            };
            let level = if devices >= MEMBERS_BAD { Level::Bad } else { Level::Warn };
            let mut values = vec![("devices", Jv::Num(devices)), ("unreached", Jv::Num(unreached)), ("loginFailed", Jv::Num(login)), ("dropped", Jv::Num(dropped))];
            if let Some(l) = text(m.get("last_at")) {
                values.push(("lastAt", Jv::s(&l)));
            }
            out.push(Finding { key: key.into(), level, values });
        }
    }
    out
}

fn answer(list: Vec<Finding>, removed: bool) -> Jv {
    let mut list = list;
    if list.is_empty() && !removed {
        list.push(Finding { key: "ok".into(), level: Level::Ok, values: vec![] });
    }
    // Worst first; the order within a level stays as found.
    list.sort_by(|a, b| b.level.cmp(&a.level));
    let level = list.first().map(|f| f.level.word()).unwrap_or("ok");
    let items = list
        .into_iter()
        .map(|f| {
            let mut o = Jv::obj();
            o.set("key", Jv::s(&f.key));
            o.set("level", Jv::s(f.level.word()));
            let mut v = Jv::obj();
            for (k, x) in f.values {
                v.set(k, x);
            }
            o.set("values", Jv::Obj(v));
            Jv::Obj(o)
        })
        .collect();
    let mut o = Jv::obj();
    o.set("level", Jv::s(level));
    o.set("findings", Jv::Arr(items));
    Jv::Obj(o)
}

pub(super) fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    match op {
        "nodeFindings" => {
            let node = js::arg(m, "node")?;
            let removed = !node.as_ref().is_some_and(|n| is(n.get("status"), "active"));
            Ok(Some(answer(findings(node.as_ref(), r.at), removed)))
        }
        _ => Err(super::unknown("roles", op).into()),
    }
}
