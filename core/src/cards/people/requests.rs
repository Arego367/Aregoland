//! Incoming contact requests (card 4 4.28, 343a) `aregoland_contact_requests`
//! and the declined marks `aregoland_contact_requests_declined` (1377f),
//! moved into the core from `src/app/lib/contact-requests.ts` (3882b).
//!
//! A request from someone outside the list is kept here until the person
//! answers it: yes (a mutual contact as after a QR scan), no (dropped, the
//! sender learns nothing), block. Several requests of the same sender are
//! merged (the newest wins); a request to a further own identity (a profile
//! in a Haus, 3301 H4d) is its own entry `<peer>@<identity>`. Per device, no
//! sync, read with a write the full store refused (6912).
//!
//! **Declined (1377f).** Without a reason for the pair the server never tells
//! a sender whether his request arrived, so his app keeps it up to 30 days
//! and sends it again once a day. A „no" is purely local (P9): this device
//! remembers it and passes the same request over silently for as long as the
//! sender can still send it; marks older than that are swept on the next
//! mark.
//!
//! **One person, one request (7091).** A waiting request travels to the
//! sender's own devices and each of them sends it as itself (`outbox.rs`,
//! 4351d), so one tap reached this device once per device of the sender. Two
//! senders are one person when the proven person index says so (`persons.rs`)
//! or when both carry the same PROVEN account key (`keys`: the caller checks
//! the chain with card 2 `cert` `proven`; before the contact no device list is
//! known here, so the key is what tells). `kin` answers whether that person is
//! a contact already and which of its requests wait; `settle` clears what is
//! answered: every request of a held person, and a second one of the same
//! person. A „no" is remembered for the person's key too, else the sister's
//! copy brought the declined request back.
//!
//! What stays on the web: the change event, the inbox branch that decides
//! whether an incoming request is stored at all.

use serde_json::{json, Value};

use super::js::{self, prop};
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{lossy, Jv};
use crate::viewmodel::{Context, CoreError};

/// As long as a sender keeps an unanswered request at most.
pub const DECLINED_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;

#[derive(Debug, Clone)]
pub enum RequestsAction {
    /// `addContactRequest(req)` — JSON text.
    Add { req: String },
    /// `removeContactRequest(id, identityId)`.
    Remove { id: String, identity: Option<String> },
    /// `markContactRequestDeclined(id, now, key)`: `key` = the sender's proven account key (JSON text).
    Decline { id: String, now: f64, key: Option<String> },
    /// `settleContactRequests()` for one own identity (absent = the page): the entry ids that went.
    Settle { identity: Option<String>, kin: KinIn },
}

/// What tells two senders to be one person, and whom this identity holds.
#[derive(Debug, Clone)]
pub struct KinIn {
    /// `[[deviceId, account key as JSON text], …]` — only proven keys.
    pub keys: Vec<(String, String)>,
    /// The contacts held as this identity (JSON text of the list).
    pub held: String,
    pub persons: super::persons::FoldIn,
}

#[derive(Debug, Clone)]
pub enum RequestsQuery {
    /// `loadContactRequests()` (JSON text).
    List {},
    /// `getContactRequest(idOrEntryId)` (JSON text or `null`).
    Get { id: String },
    /// `contactRequestEntryId(req)` (JSON text of the id).
    EntryId { req: String },
    /// `isContactRequestDeclined(id, now, key)`.
    Declined { id: String, now: f64, key: Option<String> },
    /// `contactRequestKin(sender)`: `{"held": contact id or null, "waiting": [entry ids]}`,
    /// the waiting ones from the person's OTHER devices.
    Kin { id: String, identity: Option<String>, kin: KinIn },
}

fn load(cx: &Context) -> Vec<Jv> {
    let Some(raw) = js::read(cx, &keys::AREGOLAND_CONTACT_REQUESTS).filter(|r| !r.is_empty()) else { return Vec::new() };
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
    let raw = js::read(cx, &keys::AREGOLAND_CONTACT_REQUESTS_DECLINED);
    match raw.as_deref().map(js::parse_stored) {
        None => JsObject::new(),
        Some(Some(Jv::Obj(o))) => o,
        Some(_) => JsObject::new(),
    }
}

/// The point of an account key, or none when it is no such key.
fn point(jwk: Option<&Jv>) -> Option<String> {
    let k = jwk?;
    match (js::as_str(k.get("x")), js::as_str(k.get("y"))) {
        (Some(x), Some(y)) if !x.is_empty() && !y.is_empty() => Some(format!("{}.{}", lossy(x), lossy(y))),
        _ => None,
    }
}

/// The decline mark of a person's key, for the same own identity as the entry id.
fn key_mark(id: &str, key: Option<&String>) -> Option<String> {
    let at = id.find('@').map_or("", |i| &id[i..]);
    let p = point(Some(&Jv::parse(key?)?))?;
    Some(format!("key:{p}{at}"))
}

/// The senders folded into persons.
struct Kin {
    ix: super::persons::Index,
    keys: Vec<(String, String)>,
    held: Vec<(String, Option<String>)>,
}

impl Kin {
    fn new(cx: &Context, k: &KinIn) -> Result<Kin, CoreError> {
        let super::persons::Folded::Index(ix) = super::persons::fold(cx, true, &k.persons)? else { unreachable!("the proven mode needs no heads") };
        let keys = k.keys.iter().filter_map(|(id, t)| Some((id.clone(), point(Some(&Jv::parse(t)?))?))).collect();
        let held = match js::parse(&k.held)? {
            Jv::Arr(a) => a
                .iter()
                .filter_map(|c| {
                    let id = js::as_str(c.get("deviceId")).map(lossy)?;
                    // A stored key counts only with its certificate (1559).
                    let key = if js::truthy(c.get("accountKeyCert")) { point(c.get("accountKeyJwk")) } else { None };
                    Some((id, key))
                })
                .collect(),
            _ => return Err(CoreError::Format("requests: the held contacts are no list".into())),
        };
        Ok(Kin { ix, keys, held })
    }

    fn key(&self, id: &str) -> Option<&String> {
        self.keys.iter().find(|(d, _)| d == id).map(|(_, k)| k)
    }

    fn same(&self, a: &str, b: &str) -> bool {
        a == b || self.key(a).is_some_and(|k| self.key(b) == Some(k)) || self.ix.devices_of(a).iter().any(|d| d == b)
    }

    /// The contact that is this sender's person: the sender itself first.
    fn held(&self, id: &str) -> Option<&String> {
        let own = self.held.iter().find(|(c, _)| c == id);
        own.or_else(|| self.held.iter().find(|(c, k)| self.same(id, c) || (k.is_some() && k.as_ref() == self.key(id)))).map(|(c, _)| c)
    }
}

/// The waiting requests asked of one own identity: `(sender, entry)`.
fn asked_of(cx: &Context, identity: Option<&String>) -> Vec<(String, Jv)> {
    let idt = or_empty(identity.map(|i| Jv::s(i)).as_ref());
    load(cx)
        .into_iter()
        .filter(|r| or_empty(r.get("identityId")).strict_eq(&idt))
        .filter_map(|r| Some((js::as_str(r.get("deviceId")).map(lossy)?, r)))
        .collect()
}

fn entry_id(id: &str, identity: Option<&String>) -> String {
    identity.filter(|i| !i.is_empty()).map_or_else(|| id.to_string(), |i| format!("{id}@{i}"))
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
        RequestsAction::Settle { identity, kin } => {
            let k = Kin::new(cx, &kin)?;
            let mut kept: Vec<String> = Vec::new();
            let mut gone: Vec<String> = Vec::new();
            for (id, _) in asked_of(cx, identity.as_ref()) {
                if k.held(&id).is_some() || kept.iter().any(|o| k.same(o, &id)) {
                    gone.push(id);
                } else {
                    kept.push(id);
                }
            }
            for id in &gone {
                act(cx, RequestsAction::Remove { id: id.clone(), identity: identity.clone() })?;
            }
            Ok(json!(gone.iter().map(|id| entry_id(id, identity.as_ref())).collect::<Vec<_>>()))
        }
        RequestsAction::Decline { id, now, key } => {
            if id.is_empty() {
                return Ok(Value::Null);
            }
            let mut map = declined(cx);
            // Marks past the sender's 30 days go (`now - t` coerces the stored value).
            map.retain(|_, t| !(now - js::number(Some(t)) > DECLINED_MS));
            map.set(&id, Jv::Num(now));
            if let Some(mark) = key_mark(&id, key.as_ref()) {
                map.set(&mark, Jv::Num(now));
            }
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
        RequestsQuery::Declined { id, now, key } => {
            let map = declined(cx);
            let fresh = |m: &str| matches!(map.get(m), Some(Jv::Num(t)) if now - t <= DECLINED_MS);
            json!(fresh(&id) || key_mark(&id, key.as_ref()).is_some_and(|m| fresh(&m)))
        }
        RequestsQuery::Kin { id, identity, kin } => {
            let k = Kin::new(cx, &kin)?;
            let waiting: Vec<String> = asked_of(cx, identity.as_ref())
                .into_iter()
                .filter(|(d, _)| *d != id && k.same(d, &id))
                .map(|(d, _)| entry_id(&d, identity.as_ref()))
                .collect();
            json!({ "held": k.held(&id), "waiting": waiting })
        }
    })
}
