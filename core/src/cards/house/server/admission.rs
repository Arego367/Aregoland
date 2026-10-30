//! The admission ticket for a house with a node (`space-admission.ts`, cover
//! 3299, card 6.71): a node hands out an SFU token only against a ticket
//! `space-admission|<space_id>|<device_id>|<exp>` the Aregoland server signed
//! after its ban check (`POST /space-admission`). The web keeps a ticket IN
//! MEMORY per house until shortly before it runs out — nothing is stored on
//! the device — and one request at a time; the core decides whether the held
//! one still serves (`spaceAdmissionHeld`), asks for a new one with the
//! house's session token and reads the answer (`spaceAdmissionTicket`).
//!
//! `null` means no ticket: no house, no session, a refusal (a ban, no
//! member), no line or an answer that is no ticket for this house. The SFU
//! request then goes without one and the node refuses it.

use serde_json::Value;

use super::{got, ret, route, Run};
use crate::cards::house::js::{self, R};
use crate::cards::people::js::{self as pjs};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::transport::api::Call;

pub const OPS: [&str; 2] = ["spaceAdmissionHeld", "spaceAdmissionTicket"];

/// `RENEW_BEFORE_MS`: renewed this long before its end, so a ticket never
/// runs out mid-request.
pub const RENEW_BEFORE_MS: f64 = 5.0 * 60.0 * 1000.0;

pub fn run(r: &mut Run, op: &str, m: &mut Members) -> R<Value> {
    let space = js::arg(m, "spaceId")?;
    match op {
        // `"none"` (no house: null), `"held"` (hand out the held one) or `"ask"`.
        "spaceAdmissionHeld" => {
            let held = js::arg(m, "held")?;
            let out = if !pjs::truthy(space.as_ref()) {
                "none"
            } else if held.as_ref().is_some_and(|h| h.truthy() && pjs::number(h.get("exp")) - RENEW_BEFORE_MS > r.now()) {
                "held"
            } else {
                "ask"
            };
            ret(Some(js::s(out)))
        }
        // `{ticket, memory}`: the ticket or `null`, and what the web's memory
        // does with the house: `keep` it, `drop` the held one, `set` this one.
        "spaceAdmissionTicket" => {
            let answer = |ticket: Jv, memory: &str| {
                let mut o = Jv::obj();
                o.set("ticket", ticket);
                o.set("memory", js::s(memory));
                ret(Some(Jv::Obj(o)))
            };
            if r.token.is_none() {
                return answer(Jv::Null, "keep");
            }
            let call = Call::new(route("space-admission"), "").field("space_id", space.as_ref().map(Jv::to_value).unwrap_or(Value::Null));
            let rp = got!(r.with_token(&call), return answer(Jv::Null, "keep"));
            if !rp.ok() {
                return answer(Jv::Null, "drop");
            }
            match rp.json().and_then(|d| js::opt(Some(&d), "ticket")) {
                Some(t) if is_ticket(&t, space.as_ref()) => answer(t, "set"),
                _ => answer(Jv::Null, "keep"),
            }
        }
        _ => Err(crate::cards::house::unknown("server", op)),
    }
}

/// `isTicket(x, spaceId)`: `v === 1`, this house, a device id, a finite
/// end and a signature.
pub fn is_ticket(x: &Jv, space: Option<&Jv>) -> bool {
    let Jv::Obj(t) = x else {
        // An array is an object to `typeof`, and has none of the members.
        return false;
    };
    matches!(t.get("v"), Some(Jv::Num(v)) if *v == 1.0)
        && pjs::same(t.get("space_id"), space)
        && matches!(t.get("device_id"), Some(Jv::Str(_)))
        && matches!(t.get("exp"), Some(Jv::Num(n)) if n.is_finite())
        && matches!(t.get("signature"), Some(Jv::Str(_)))
}
