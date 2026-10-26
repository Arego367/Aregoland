//! Incoming contact requests (card 4 4.28, 343a) `aregoland_contact_requests`
//! and the declined marks `aregoland_contact_requests_declined` (1377f),
//! moved into the core from `src/app/lib/contact-requests.ts` (3882b).
//!
//! A request from someone outside the list is kept here until the person
//! answers it: yes (a mutual contact as after a QR scan), no (dropped, the
//! sender learns nothing), block. Several requests of the same sender are
//! merged (the newest wins); a request to a further own identity (a profile
//! in a Haus, 3301 H4d) is its own entry `<peer>@<identity>`. Per device, no
//! sync, read past the web's shelf (`localStorage.getItem`, as the web did).
//!
//! **Declined (1377f).** Without a reason for the pair the server never tells
//! a sender whether his request arrived, so his app keeps it up to 30 days
//! and sends it again once a day. A „no" is purely local (P9): this device
//! remembers it and passes the same request over silently for as long as the
//! sender can still send it; marks older than that are swept on the next
//! mark.
//!
//! What stays on the web: the change event, the inbox branch that decides
//! whether an incoming request is stored at all.

use serde_json::{json, Value};

use super::js::{self, prop};
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

/// As long as a sender keeps an unanswered request at most.
pub const DECLINED_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;

#[derive(Debug, Clone)]
pub enum RequestsAction {
    /// `addContactRequest(req)` — JSON text.
    Add { req: String },
    /// `removeContactRequest(id, identityId)`.
    Remove { id: String, identity: Option<String> },
    /// `markContactRequestDeclined(id, now)`.
    Decline { id: String, now: f64 },
}

#[derive(Debug, Clone)]
pub enum RequestsQuery {
    /// `loadContactRequests()` (JSON text).
    List {},
    /// `getContactRequest(idOrEntryId)` (JSON text or `null`).
    Get { id: String },
    /// `contactRequestEntryId(req)` (JSON text of the id).
    EntryId { req: String },
    /// `isContactRequestDeclined(id, now)`.
    Declined { id: String, now: f64 },
}

fn load(cx: &Context) -> Vec<Jv> {
    let Some(raw) = js::committed(cx, &keys::AREGOLAND_CONTACT_REQUESTS).filter(|r| !r.is_empty()) else { return Vec::new() };
    match js::parse_stored(&raw) {
        Some(Jv::Arr(items)) => items,
        _ => Vec::new(),
    }
}

/// `(v ?? "")` of an identity id.
fn or_empty(v: Option<&Jv>) -> Jv {
    match v {
        None | Some(Jv::Null) => Jv::s(""),
        Some(x) => x.clone(),
    }
}

/// `sameRequest`: the sender and the identity it asks (absent = the page);
/// a `null` entry throws.
fn same(r: &Jv, device: Option<&Jv>, identity: Option<&Jv>) -> Result<bool, CoreError> {
    let dev = prop(Some(r), "deviceId")?;
    Ok(js::same(dev, device) && or_empty(prop(Some(r), "identityId")?).strict_eq(&or_empty(identity)))
}

fn declined(cx: &Context) -> JsObject<Jv> {
    let raw = js::committed(cx, &keys::AREGOLAND_CONTACT_REQUESTS_DECLINED);
    match raw.as_deref().map(js::parse_stored) {
        None => JsObject::new(),
        Some(Some(Jv::Obj(o))) => o,
        Some(_) => JsObject::new(),
    }
}

pub fn act(cx: &Context, a: RequestsAction) -> Result<Value, CoreError> {
    match a {
        RequestsAction::Add { req } => {
            let req = js::parse(&req)?;
            let mut kept = Vec::new();
            for r in load(cx) {
                if !same(&r, prop(Some(&req), "deviceId")?, prop(Some(&req), "identityId")?)? {
                    kept.push(r);
                }
            }
            kept.push(req);
            js::write(cx, &keys::AREGOLAND_CONTACT_REQUESTS, &Jv::Arr(kept).text());
            Ok(json!(true))
        }
        RequestsAction::Remove { id, identity } => {
            let before = load(cx);
            let dev = Jv::s(&id);
            let idt = identity.map(|i| Jv::s(&i));
            let mut after = Vec::with_capacity(before.len());
            for r in &before {
                if !same(r, Some(&dev), idt.as_ref())? {
                    after.push(r.clone());
                }
            }
            if after.len() == before.len() {
                return Ok(json!(false));
            }
            js::write(cx, &keys::AREGOLAND_CONTACT_REQUESTS, &Jv::Arr(after).text());
            Ok(json!(true))
        }
        RequestsAction::Decline { id, now } => {
            if id.is_empty() {
                return Ok(Value::Null);
            }
            let mut map = declined(cx);
            // Marks past the sender's 30 days go (`now - t` coerces the stored value).
            map.retain(|_, t| !(now - js::number(Some(t)) > DECLINED_MS));
            map.set(&id, Jv::Num(now));
            js::write(cx, &keys::AREGOLAND_CONTACT_REQUESTS_DECLINED, &Jv::Obj(map).text());
            Ok(Value::Null)
        }
    }
}

pub fn query(cx: &Context, q: RequestsQuery) -> Result<Value, CoreError> {
    Ok(match q {
        RequestsQuery::List {} => json!(Jv::Arr(load(cx)).text()),
        RequestsQuery::Get { id } => {
            // The page's request by the peer, a profile's by `<peer>@<identity>`.
            let (dev, idt) = match id.find('@') {
                None => (id.as_str(), None),
                Some(at) => (&id[..at], Some(&id[at + 1..])),
            };
            let dev = Jv::s(dev);
            let idt = idt.map(Jv::s);
            for r in load(cx) {
                if same(&r, Some(&dev), idt.as_ref())? {
                    return Ok(json!(r.text()));
                }
            }
            Value::Null
        }
        RequestsQuery::EntryId { req } => {
            let req = js::parse(&req)?;
            let dev = prop(Some(&req), "deviceId")?;
            let idt = prop(Some(&req), "identityId")?;
            if js::truthy(idt) {
                json!(Jv::s(&format!("{}@{}", js::key_of(dev), js::key_of(idt))).text())
            } else {
                // The peer as it stands (any value; `undefined` has no JSON).
                match dev {
                    None => Value::Null,
                    Some(d) => json!(d.text()),
                }
            }
        }
        RequestsQuery::Declined { id, now } => {
            let map = declined(cx);
            json!(matches!(map.get(&id), Some(Jv::Num(t)) if now - t <= DECLINED_MS))
        }
    })
}
