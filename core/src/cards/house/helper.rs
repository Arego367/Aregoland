//! Whether this device helps a house's network (card 6 6.70, 2941h), the
//! stored half of `space-helper.ts` moved into the core (3901b): the record
//! `aregoland_network_helper`, house id → `{enabled, mobileData}`, strictly
//! on this device.
//!
//! What stays on the web: the helper's own connection to the server (its
//! socket, signing the sign-up, the retries), whether the device is on
//! cellular data now (`network-type.ts`), the change event; the helper list a
//! founder publishes is the ACL's (card 6, members and rights).

use serde_json::{json, Value};

use super::js::{self, R};
use crate::cards::people::js::{self as pjs};
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::Context;

/// `loadStore()`: an object or a list as stored, else `{}`; with a refused
/// write waiting on the shelf (6916), or the next house's switch dropped it.
fn load(cx: &Context) -> Jv {
    let raw = pjs::read(cx, &keys::AREGOLAND_NETWORK_HELPER).unwrap_or_else(|| "{}".into());
    match pjs::parse_stored(&raw) {
        Some(v @ (Jv::Obj(_) | Jv::Arr(_))) => v,
        _ => Jv::Obj(JsObject::new()),
    }
}

/// `{ ...DEFAULT_CONFIG, ...cfg }`, then the members set after.
fn config(cfg: Option<&Jv>, set: Option<(&str, bool)>) -> Jv {
    let mut o = JsObject::new();
    o.set("enabled", Jv::Bool(false));
    o.set("mobileData", Jv::Bool(false));
    if let Some(c) = cfg {
        for (k, v) in c.spread().iter() {
            o.set(k, v.clone());
        }
    }
    if let Some((k, v)) = set {
        o.set(k, Jv::Bool(v));
    }
    Jv::Obj(o)
}

fn entry(store: &Jv, id: &str) -> Option<Jv> {
    pjs::index(Some(store), id).ok().flatten()
}

pub fn query(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    Ok(match op {
        // `getHelperConfig(id)`.
        "config" => {
            let id = js::string(m, "id")?;
            let cfg = entry(&load(cx), &id);
            json!(config(cfg.as_ref().filter(|c| c.truthy()), None).text())
        }
        // `listEnabledHelperSpaces()`.
        "enabled" => {
            let store = load(cx);
            let ids: Vec<String> = store.spread().iter().filter(|(_, v)| pjs::truthy(js::opt(Some(v), "enabled").as_ref())).map(|(k, _)| k.to_string()).collect();
            json!(ids)
        }
        _ => return Err(super::unknown("helper", op)),
    })
}

pub fn act(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    let field = match op {
        "setEnabled" => "enabled",
        "setMobileData" => "mobileData",
        _ => return Err(super::unknown("helper", op)),
    };
    let id = js::string(m, "id")?;
    let on = js::boolean(m, "on")?;
    let mut store = load(cx);
    let next = config(entry(&store, &id).as_ref(), Some((field, on)));
    js::assign(&mut store, &id, next)?;
    pjs::write(cx, &keys::AREGOLAND_NETWORK_HELPER, &store.text());
    Ok(Value::Null)
}
