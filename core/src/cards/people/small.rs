//! Small leftovers of card 4 (cover 4458, piece af), moved into the core from
//! `src/app/lib/contact-bans.ts`, `src/app/lib/contact-request-policy.ts` and
//! the constant copies beside the core's figures:
//!
//! * **A server ban** (EUDI level, 2943): never on myself (a lift has no such
//!   check — it lifts what stands); the signed form `contact-ban-<op>|me|
//!   target|ts` and its endpoint; only a 2xx is success; a success sends the
//!   other waiting wishes; a final answer settles the wish; the retry run stops
//!   at the first network error (the rest would fail the same way). When the
//!   run starts after boot is the web's start-up scheduling.
//! * **The request switches at the server** (343c, 6660w): the signed forms of
//!   the post (`contact-request-state|id|house|link|houses|ts`) and of the
//!   fetch (`contact-request-policy|id|ts`).
//! * **The figures** the web held twice: the declined window (`requests.rs`),
//!   the sweep's windows (`sweep.rs`).

use serde_json::{json, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

#[derive(Debug, Clone)]
pub enum Query {
    Tables,
    /// May this wish go out at all (`set`: never myself; both: an id and a target)?
    BanMay { op: String, me: Option<String>, target: String },
    /// The signed form and the endpoint of a ban wish.
    BanWire { op: String, me: String, target: String, ts: f64 },
    /// What a ban answer (status, `null` = no answer) means for the wish and the run.
    BanAfter { status: Option<f64> },
    /// The signed form of the switches' post (`state`) or fetch.
    PolicyWire { kind: String, id: String, policy: Option<String>, ts: f64 },
    /// `isDeviceId(id)`: whether a contact id is a real device's (a person's
    /// actions — remove, block, report — stand only for such a contact; the
    /// native detail asks it, 4477bh).
    IsDeviceId { id: String },
}

pub fn query_of(q: &str, m: &mut Members) -> Result<Query, String> {
    Ok(match q {
        "tables" => Query::Tables,
        "banMay" => Query::BanMay { op: m.string("op")?, me: m.opt_string("me")?, target: m.string("target")? },
        "banWire" => Query::BanWire { op: m.string("op")?, me: m.string("me")?, target: m.string("target")?, ts: m.number("ts")? },
        "banAfter" => Query::BanAfter { status: m.opt_number("status")? },
        "policyWire" => Query::PolicyWire { kind: m.string("kind")?, id: m.string("id")?, policy: m.opt_string("policy")?, ts: m.number("ts")? },
        "isDeviceId" => Query::IsDeviceId { id: m.string("id")? },
        other => return Err(format!("people query: unknown variant `small.{other}`")),
    })
}

pub fn query(q: Query) -> Result<Value, CoreError> {
    let js = crate::transport::sync::json::js_num;
    Ok(match q {
        Query::IsDeviceId { id } => json!(crate::formats::account::is_device_id(&id)),
        Query::Tables => json!({
            "declinedMs": super::requests::DECLINED_MS,
            "sweepIntervalMs": super::sweep::SWEEP_INTERVAL_MS, "heardRecentlyMs": super::sweep::HEARD_RECENTLY_MS,
        }),
        Query::BanMay { op, me, target } => {
            let me = me.filter(|m| !m.is_empty());
            json!(match me {
                None => false,
                Some(_) if target.is_empty() => false,
                Some(me) => op != "set" || target != me,
            })
        }
        Query::BanWire { op, me, target, ts } => json!({
            "canonical": format!("contact-ban-{op}|{me}|{target}|{}", js(ts)),
            "path": if op == "revoke" { "/contact-ban/revoke" } else { "/contact-ban" },
        }),
        Query::BanAfter { status } => {
            let ok = status.is_some_and(|s| (200.0..300.0).contains(&s));
            json!({ "ok": ok, "settle": !super::bans::retryable(status), "retryOthers": ok, "stop": status.is_none() })
        }
        // 6660w: `policy` is the state text of `policy` `state` (both switches and
        // the own choices for houses); without it, the fetch.
        Query::PolicyWire { kind, id, policy, ts } => match kind.as_str() {
            "state" => json!({ "canonical": format!("contact-request-state|{id}|{}|{}", policy.unwrap_or_default(), js(ts)) }),
            _ => json!({ "canonical": format!("contact-request-policy|{id}|{}", js(ts)) }),
        },
    })
}
