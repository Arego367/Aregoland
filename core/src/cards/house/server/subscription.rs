//! The house's server row (`spaces-api.ts`): the founder's anchor
//! (`initSpaceSubscription`, 1101c/1273/2942bb/3278e) and the reason a failed
//! one is shown with (`anchorReason`, P14/A17: `fremd` only when the server
//! says it holds another founder), the members' read
//! (`fetchSpaceSubscription`, 1273 D: with the session token), pay and
//! auto-renew (338a: founder-signed), and the row read checked instead of
//! cast (`parseSpaceSubscriptionState`).

use serde_json::Value;

use super::directory::keyed;
use super::{got, ret, route, string_of, wire, Got, Run};
use crate::cards::house::js::{self, R};
use crate::cards::people::js::{self as pjs};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::transport::api::Call;

pub const OPS: [&str; 5] = ["parseSpaceSubscriptionState", "initSpaceSubscription", "fetchSpaceSubscription", "paySpaceSubscription", "setSpaceAutoRenew"];

const PAY_STATUSES: [&str; 5] = ["trial", "active", "grace", "suspended", "deleted_pending"];

pub fn run(r: &mut Run, op: &str, m: &mut Members) -> R<Value> {
    match op {
        "parseSpaceSubscriptionState" => {
            let (raw, expected) = (js::arg(m, "raw")?, js::arg(m, "expectedSpaceId")?);
            ret(Some(parse(raw.as_ref(), expected.as_ref()).unwrap_or(Jv::Null)))
        }
        "initSpaceSubscription" => {
            let (space, founder, name, opts, key) = (js::arg(m, "spaceId")?, js::arg(m, "gruenderId")?, js::arg(m, "spaceName")?, js::arg(m, "opts")?, js::arg(m, "key")?);
            anchor(r, space.as_ref(), founder.as_ref(), name.as_ref(), opts.as_ref(), key.as_ref())
        }
        "fetchSpaceSubscription" => {
            let space = js::arg(m, "spaceId")?;
            let call = Call::new(route("space-sub-get"), "").path(&string_of(space.as_ref()));
            let state = match got!(r.with_token(&call), return ret(Some(Jv::Null))) {
                rp if rp.ok() => rp.json().and_then(|j| parse(Some(&j), space.as_ref())),
                _ => None,
            };
            ret(Some(state.unwrap_or(Jv::Null)))
        }
        "paySpaceSubscription" | "setSpaceAutoRenew" => {
            let (space, founder, key) = (js::arg(m, "spaceId")?, js::arg(m, "gruenderId")?, js::arg(m, "key")?);
            let pay = op == "paySpaceSubscription";
            let mut call = Call::new(route(if pay { "space-pay" } else { "space-autorenew" }), &string_of(founder.as_ref()))
                .path(&string_of(space.as_ref()))
                .field("gruender_id", founder.as_ref().map(wire).unwrap_or(Value::Null));
            if !pay {
                call = call.field("auto_renew", js::arg(m, "autoRenew")?.as_ref().map(wire).unwrap_or(Value::Null));
            }
            let state = match got!(r.signed(&keyed(call, key.as_ref()), None), return ret(Some(Jv::Null))) {
                rp if rp.ok() => rp.json().and_then(|j| parse(Some(&j), space.as_ref())),
                _ => None,
            };
            ret(Some(state.unwrap_or(Jv::Null)))
        }
        _ => Err(crate::cards::house::unknown("server", op)),
    }
}

/// `parseSpaceSubscriptionState(raw, expectedSpaceId)`: the row, or `None`
/// (not an object, an unknown `pay_status`, a row of another house).
/// Optional fields of the wrong type are dropped, never passed on.
pub fn parse(raw: Option<&Jv>, expected: Option<&Jv>) -> Option<Jv> {
    let Some(Jv::Obj(o)) = raw else { return None };
    let status = o.get("pay_status").filter(|s| PAY_STATUSES.iter().any(|p| s.is_str(p)))?.clone();
    let space = o.get("space_id").filter(|s| s.as_str().is_some());
    if let Some(s) = space {
        if pjs::truthy(expected) && !pjs::same(Some(s), expected) {
            return None;
        }
    }
    let str_or_null = |v: Option<&Jv>| v.filter(|x| x.as_str().is_some()).cloned().unwrap_or(Jv::Null);
    let levels = |v: Option<&Jv>| match v {
        Some(Jv::Arr(a)) => Some(Jv::Arr(a.iter().filter(|x| matches!(x, Jv::Num(n) if n.is_finite())).cloned().collect())),
        _ => None,
    };
    let mut out = Jv::obj();
    out.set("space_id", match space {
        Some(s) => s.clone(),
        None => js::or(expected, js::s("")),
    });
    out.set("gruender_id", o.get("gruender_id").filter(|x| x.as_str().is_some()).cloned().unwrap_or_else(|| js::s("")));
    out.set("paid_until", str_or_null(o.get("paid_until")));
    out.set("auto_renew", Jv::Bool(matches!(o.get("auto_renew"), Some(Jv::Bool(true)))));
    out.set("pay_status", status);
    for k in ["founder_gone_at", "grace_ends_at", "al_id"] {
        if o.contains(k) {
            out.set(k, str_or_null(o.get(k)));
        }
    }
    if let Some(l) = levels(o.get("fsk_levels")) {
        out.set("fsk_levels", l);
    }
    if let Some(f @ Jv::Num(n)) = o.get("fsk") {
        if n.is_finite() {
            out.set("fsk", f.clone());
        }
    }
    if let Some(b @ Jv::Bool(_)) = o.get("fsk_approved") {
        out.set("fsk_approved", b.clone());
    }
    if let Some(l) = levels(o.get("fsk_requestable")) {
        out.set("fsk_requestable", l);
    }
    Some(Jv::Obj(out))
}

/// `anchorReason(status, code)`: who can resolve it (P14) — never a guess
/// at `fremd` (A17).
fn reason(status: f64, code: Option<&str>) -> &'static str {
    if status == 403.0 {
        if code == Some("fsk_zu_niedrig") {
            return "zu_jung";
        }
        return if code == Some("nicht der Gründer") { "fremd" } else { "abgelehnt" };
    }
    if status == 401.0 {
        return if code == Some("timestamp_skew") { "uhr_falsch" } else { "abgelehnt" };
    }
    if status == 400.0 {
        return "abgelehnt";
    }
    "nicht_erreichbar"
}

fn failure(reason: &str, status: Option<f64>, code: Option<&str>) -> Jv {
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(false));
    o.set("reason", js::s(reason));
    if let Some(s) = status {
        o.set("status", Jv::Num(s));
    }
    if let Some(c) = code.filter(|c| !c.is_empty()) {
        o.set("code", js::s(c));
    }
    Jv::Obj(o)
}

/// `initSpaceSubscription`: the anchor, or why not — the failure noted
/// (`noteSpaceAnchorFailure`), a success clearing it, both at this one place.
fn anchor(r: &mut Run, space: Option<&Jv>, founder: Option<&Jv>, name: Option<&Jv>, opts: Option<&Jv>, key: Option<&Jv>) -> R<Value> {
    // The notice, then the answer; while the notice has not run, the run stops.
    macro_rules! noted {
        ($reason:expr, $status:expr, $code:expr, $out:expr) => {{
            let args = vec![
                js::answer(space.cloned()),
                js::answer(name.cloned()),
                Value::String(Jv::s($reason).text()),
                js::answer($status.map(Jv::Num)),
                js::answer($code.map(|c: &str| js::s(c))),
            ];
            if !r.notice("anchorFailed", args) {
                return Ok(Value::Null);
            }
            return ret(Some($out));
        }};
    }
    let call = Call::new(route("space-sub-init"), &string_of(founder))
        .path(&string_of(space))
        .field("gruender_id", founder.map(wire).unwrap_or(Value::Null));
    let rp = match r.signed(&keyed(call, key), None) {
        Got::Wait => return Ok(Value::Null),
        Got::Threw => noted!("nicht_erreichbar", None::<f64>, None::<&str>, failure("nicht_erreichbar", None, None)),
        Got::Ok(rp) => rp,
    };
    let status = rp.status;
    if !rp.ok() {
        let code = match rp.json() {
            Some(Jv::Obj(o)) => o.get("error").and_then(Jv::as_str).map(crate::jsv::jv::lossy),
            _ => None,
        };
        let mut why = reason(status, code.as_deref());
        // 2942bb: an anchored house is renewed at any level — „too young" there is a refusal.
        if why == "zu_jung" && pjs::truthy(js::opt(opts, "anchoredBefore").as_ref()) {
            why = "abgelehnt";
        }
        // `code ?? undefined` to the notice; `...(code ? {code} : {})` to the caller.
        noted!(why, Some(status), code.as_deref(), failure(why, Some(status), code.as_deref()));
    }
    let Some(json) = rp.json() else {
        noted!("nicht_erreichbar", None::<f64>, None::<&str>, failure("nicht_erreichbar", None, None))
    };
    // A reply that is no object is no anchor (P16).
    if !js::is_object(Some(&json)) {
        noted!("nicht_erreichbar", Some(status), None::<&str>, failure("nicht_erreichbar", Some(status), None));
    }
    // 1099d: the reply names the founder the server holds — read, not trusted.
    if let Some(held @ Jv::Str(_)) = json.get("gruender_id") {
        let foreign = !pjs::same(Some(held), founder);
        let sibling = js::opt(opts, "founderOf").filter(|f| f.truthy()).is_some_and(|f| pjs::same(Some(held), Some(&f)));
        if foreign && !sibling {
            noted!("fremd", Some(status), None::<&str>, failure("fremd", Some(status), None));
        }
    }
    if let Some(forced @ Jv::Obj(_)) = json.get("al_id_forced") {
        let al = js::or(json.get("al_id"), Jv::Null);
        let args = vec![js::answer(space.cloned()), js::answer(name.cloned()), js::answer(Some(forced.clone())), js::answer(Some(al))];
        if !r.notice("alIdForced", args) {
            return Ok(Value::Null);
        }
    }
    // The anchor stands: an old notice is done with.
    if !r.notice("anchorOk", vec![js::answer(space.cloned())]) {
        return Ok(Value::Null);
    }
    match parse(Some(&json), space) {
        None => noted!("nicht_erreichbar", Some(status), None::<&str>, failure("nicht_erreichbar", Some(status), None)),
        Some(state) => {
            let mut o = Jv::obj();
            o.set("ok", Jv::Bool(true));
            o.set("state", state);
            ret(Some(Jv::Obj(o)))
        }
    }
}
