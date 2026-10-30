//! The founder hand-over on the server (`spaces-api.ts`, 1617/1103/3301):
//! the request's state for the two people it concerns
//! (`fetchFounderTransfer`, S11 — asked by session, not by founder), the
//! request with the future founder in the signed string, the continuation as
//! another of the founder's own identities (`continueFounderOnServer`, both
//! sign one string; 3510bh: inside the account only the new one), withdraw,
//! and the acceptance that alone moves the anchor (1521ag: a live signature).

use serde_json::Value;

use super::directory::keyed;
use super::{got, ret, route, string_of, wire, Got, Reply, Run};
use crate::cards::house::js::{self, R};
use crate::cards::people::js::{self as pjs};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::transport::api::{self, encode_uri_component, Call};

pub const OPS: [&str; 5] = ["fetchFounderTransfer", "submitFounderTransferRequest", "continueFounderOnServer", "withdrawFounderTransfer", "acceptFounderTransfer"];

pub fn run(r: &mut Run, op: &str, m: &mut Members) -> R<Value> {
    match op {
        "fetchFounderTransfer" => {
            let space = js::arg(m, "spaceId")?;
            // The query as the web wrote it: `encodeURIComponent`, not the form encoding.
            let Ok(p) = api::prepare(&Call::new(route("space-founder-transfer-list"), ""), r.at as i64) else { return ret(Some(Jv::Null)) };
            let mut req = p.finish(None, r.token.as_deref());
            req.path = format!("{}?space_id={}", req.path, encode_uri_component(&string_of(space.as_ref())));
            let rp = got!(r.fetch(&req), return ret(Some(Jv::Null)));
            let out = match rp.json() {
                Some(d) if rp.ok() && !matches!(d, Jv::Null) => js::or(d.get("request"), Jv::Null),
                _ => Jv::Null,
            };
            ret(Some(out))
        }
        "submitFounderTransferRequest" => {
            let (data, key) = (js::arg(m, "data")?, js::arg(m, "key")?);
            let mut call = Call::new(route("space-founder-transfer-request"), &string_of(js::opt(data.as_ref(), "gruender_id").as_ref()));
            for (k, v) in data.as_ref().map(Jv::spread).unwrap_or_else(Jv::obj).iter() {
                call = call.field(k, wire(v));
            }
            let rp = got!(r.signed(&keyed(call, key.as_ref()), None), return network_error());
            let Some(json) = caught_json(&rp) else { return network_error() };
            if !rp.ok() {
                let mut o = refusal(&rp, &json);
                for k in ["fields", "field"] {
                    if let Some(v) = js::opt(Some(&json), k) {
                        o.set(k, v);
                    }
                }
                return ret(Some(Jv::Obj(o)));
            }
            let mut o = Jv::obj();
            o.set("ok", Jv::Bool(true));
            if let Some(id) = js::opt(Some(&json), "request_id") {
                o.set("request_id", id);
            }
            ret(Some(Jv::Obj(o)))
        }
        "continueFounderOnServer" => {
            let (space, from, to) = (js::arg(m, "spaceId")?, js::arg(m, "from")?, js::arg(m, "to")?);
            let (old_key, new_key) = (js::arg(m, "oldKey")?, js::arg(m, "key")?);
            let old_id = js::opt(from.as_ref(), "deviceId");
            let new_id = js::opt(to.as_ref(), "deviceId");
            let base = Call::new(route("space-founder-continue"), &string_of(new_id.as_ref()))
                .field("space_id", space.as_ref().map(wire).unwrap_or(Value::Null))
                .field("old_id", old_id.as_ref().map(wire).unwrap_or(Value::Null))
                .field("new_id", new_id.as_ref().map(wire).unwrap_or(Value::Null));
            let mut call = base.clone();
            // 3510bh: inside the founder's account only the new identity signs.
            if pjs::truthy(js::opt(from.as_ref(), "signs").as_ref()) {
                let Ok(p) = api::prepare(&base, r.at as i64) else { return network_error() };
                let canonical = p.canonical.unwrap_or_default();
                let old = got!(r.sign_as(&canonical, "old"), return network_error());
                if !old.is_empty() {
                    call = call.field("old_signature", Value::String(old));
                    if let Some(k) = old_key.as_ref().filter(|k| !matches!(k, Jv::Null)) {
                        call = call.field("old_public_key_jwk", wire(k));
                    }
                }
            }
            let rp = got!(r.signed(&keyed(call, new_key.as_ref()), None), return network_error());
            let data = rp.json().unwrap_or_else(|| Jv::Obj(Jv::obj()));
            let approval = js::opt(Some(&data), "approval");
            if rp.ok() && pjs::truthy(js::opt(Some(&data), "ok").as_ref()) && approval.as_ref().is_some_and(|a| a.truthy() && js::is_object(Some(a))) {
                let mut o = Jv::obj();
                o.set("ok", Jv::Bool(true));
                o.set("approval", approval.unwrap());
                return ret(Some(Jv::Obj(o)));
            }
            let mut o = Jv::obj();
            o.set("ok", Jv::Bool(false));
            o.set("error", js::opt(Some(&data), "error").filter(|e| e.as_str().is_some()).unwrap_or_else(|| http(&rp)));
            ret(Some(Jv::Obj(o)))
        }
        "withdrawFounderTransfer" | "acceptFounderTransfer" => {
            let (space, request, who, key) = (js::arg(m, "spaceId")?, js::arg(m, "requestId")?, js::arg(m, if op == "withdrawFounderTransfer" { "gruenderId" } else { "deviceId" })?, js::arg(m, "key")?);
            let accept = op == "acceptFounderTransfer";
            let call = Call::new(route(if accept { "space-founder-transfer-accept" } else { "space-founder-transfer-withdraw" }), &string_of(who.as_ref()))
                .field("space_id", space.as_ref().map(wire).unwrap_or(Value::Null))
                .field("request_id", request.as_ref().map(wire).unwrap_or(Value::Null))
                .field(if accept { "device_id" } else { "gruender_id" }, who.as_ref().map(wire).unwrap_or(Value::Null));
            let rp = got!(r.signed(&keyed(call, key.as_ref()), None), return network_error());
            let Some(json) = caught_json(&rp) else { return network_error() };
            if !rp.ok() {
                return ret(Some(Jv::Obj(refusal(&rp, &json))));
            }
            let mut o = Jv::obj();
            o.set("ok", Jv::Bool(true));
            if accept {
                o.set("uebergabe", js::or(js::opt(Some(&json), "uebergabe").as_ref(), Jv::Null));
            }
            ret(Some(Jv::Obj(o)))
        }
        _ => Err(crate::cards::house::unknown("server", op)),
    }
}

fn network_error() -> R<Value> {
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(false));
    o.set("error", js::s("network_error"));
    ret(Some(Jv::Obj(o)))
}

fn http(rp: &Reply) -> Jv {
    js::s(&format!("http_{}", crate::js::js_num(rp.status)))
}

/// `await res.json().catch(() => ({}))`, then read: `None` when that read
/// throws (`null.error`), which the call's catch turns into `network_error`.
fn caught_json(rp: &Reply) -> Option<Jv> {
    match rp.json() {
        None => Some(Jv::Obj(Jv::obj())),
        Some(Jv::Null) => None,
        Some(j) => Some(j),
    }
}

/// `{ok: false, error: json.error || \`http_${status}\`}`.
fn refusal(rp: &Reply, json: &Jv) -> crate::js::JsObject<Jv> {
    let mut o = Jv::obj();
    o.set("ok", Jv::Bool(false));
    o.set("error", js::opt(Some(json), "error").filter(Jv::truthy).unwrap_or_else(|| http(rp)));
    o
}

impl Run<'_> {
    /// The string signed with the leaving identity's key.
    pub fn sign_as(&mut self, canonical: &str, who: &str) -> Got<String> {
        self.sign_who(canonical, Some(who))
    }
}
