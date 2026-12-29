//! The switches for contact requests (card 4 4.30, 343c; two since 6660w,
//! rules 277-280), their stored side, moved into the core from
//! `src/app/lib/contact-request-policy.ts` (3882b).
//!
//! * **From houses** (`Which::House`, `aregoland_contact_request_policy`): off
//!   unless the person switched it on.
//! * **By recommendation or link** (`Which::Link`,
//!   `aregoland_contact_link_policy`): on unless switched off; from 12 to 17
//!   off unless switched on (6937).
//! * **One house** (`aregoland_contact_request_houses`, a list of
//!   `{id, v, updatedAt}`): `allow`/`block` where the person chose otherwise
//!   than for all houses; `general` = no own choice (kept, so that taking a
//!   choice back reaches the other devices too).
//!
//! The server enforces them (at sending, the receiver may be offline); this
//! device keeps the last known values for display and as second bolt, and
//! carries them to the own devices. The rules kept here:
//!
//! * **Below 12** (card 0's „self-determined" is false) the switches are not
//!   the child's: house requests are off whatever is stored, a request by
//!   recommendation or link goes to the guardian, and nothing that opens is
//!   sent to the server.
//! * **First sync wins for the block** (houses' switch): on this device's first
//!   sync (no stamp yet) a block on either side stays; afterwards the newest
//!   value counts. The link switch came later and only ever holds choices: the
//!   newest counts at once.
//! * **The push mark (P16):** a value not yet at THIS device's server row is
//!   marked and sent again; while it stands, a fetched server value does not
//!   overwrite the local one, and neither does a freer server value overwrite
//!   a local block — then the local value goes to the server instead.
//! * **A default is no choice (2943bv, 6660w):** the server says whether its
//!   value was chosen; a default is shown and not stored, or it would travel
//!   to the other devices and count there as the person's choice.
//! * **The old choice carries over** (6660w): the server copied it into the
//!   link switch; this device takes it from there with the first fetch.
//!
//! What stays on the web: the signed requests and the network, the change
//! event, the distributor's registration (`settings-sync.ts`).

use serde_json::{json, Value};

use super::js::{self, prop};
use crate::crypto;
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

/// Which of the two switches.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Which {
    House,
    Link,
}

impl Which {
    fn key(self) -> crate::doors::LocalKey {
        match self {
            Which::House => keys::AREGOLAND_CONTACT_REQUEST_POLICY,
            Which::Link => keys::AREGOLAND_CONTACT_LINK_POLICY,
        }
    }
}

#[derive(Debug, Clone)]
pub enum PolicyAction {
    /// The local value (`setLocal`): the adapter fires the change event. A tap
    /// on a switch stores it only after the server took it (4477ajq).
    Set { which: Which, p: String },
    /// The own choice for one house; equal to the switch for all houses = no
    /// own choice. `at` is the change time (ISO). Answers the entry to
    /// distribute, or `null` when nothing changed.
    SetHouse { space: String, p: String, self_: bool, at: String },
    /// A push to the server ended: `ok`, and whether a failure marks it
    /// (`pushContactRequestPolicyToServer` marks, `setContactRequestPolicy`
    /// does not).
    Pushed { ok: bool, mark: bool },
    /// The distributor's value (`internalApplyContactRequestPolicy`), JSON text.
    Apply { which: Which, value: String },
    /// `dropMirroredRequestDefaultOnce()`.
    DropMirrored {},
    /// The server's answer to the fetch (its JSON body as text): which values
    /// hold (`value`, `link`), and whether the local ones must be pushed instead.
    Fetched { data: String },
}

#[derive(Debug, Clone)]
pub enum PolicyQuery {
    /// `readContactRequestPolicySetting()` (`null` = never set here).
    Setting { which: Which },
    /// `loadContactRequestPolicy()` — `self_` is card 0's `isChildSelfDetermined`,
    /// `adult` its level at 18.
    Load { which: Which, self_: bool, adult: bool },
    /// `defaultStrangerPolicy()`.
    Default { self_: bool },
    /// What holds for one house: `{ value, own }`.
    House { space: String, self_: bool },
    /// What the server row of `id` should hold: `{ house, link, houses, text }`.
    /// `spaces` = the houses `id` is a member of; `None` = this app keeps no
    /// choices for houses, the row's stay as they are. `change` = one switch as
    /// the person just set it: asked of the server before it is stored here
    /// (4477ajq), so a refused change leaves this device as it was.
    State { id: String, self_: bool, spaces: Option<Vec<String>>, change: Option<(Which, String)> },
    /// Is a push pending (the mark)?
    Pending {},
}

const ALLOW: &str = "allow";
const BLOCK: &str = "block";

/// What the server takes in one post.
const MAX_HOUSES: usize = 1000;
const GENERAL: &str = "general";

fn setting(cx: &Context, which: Which) -> Option<&'static str> {
    match js::read(cx, &which.key()).as_deref() {
        Some(BLOCK) => Some(BLOCK),
        Some(ALLOW) => Some(ALLOW),
        _ => None,
    }
}

/// The value in force. Below 12 the houses' switch is off and the way over the
/// guardian is open, unless the link switch was set to off. From 12 to 17 the
/// link switch nobody touched is off (6937); the server holds the same rule
/// (`acceptsLinkRequests`).
fn load(cx: &Context, which: Which, self_: bool, adult: bool) -> &'static str {
    match which {
        Which::House if !self_ => BLOCK,
        Which::House => setting(cx, which).unwrap_or(BLOCK),
        Which::Link => setting(cx, which).unwrap_or(if self_ && !adult { BLOCK } else { ALLOW }),
    }
}

/// The switch for all houses: its default is the same at every age.
fn load_house(cx: &Context, self_: bool) -> &'static str {
    load(cx, Which::House, self_, false)
}

fn houses(cx: &Context) -> Vec<Jv> {
    match js::read(cx, &keys::AREGOLAND_CONTACT_REQUEST_HOUSES).as_deref().and_then(js::parse_stored) {
        Some(Jv::Arr(a)) => a,
        _ => Vec::new(),
    }
}

/// The own choice stored for one house.
fn house_own(list: &[Jv], space: &str) -> Option<&'static str> {
    let v = list.iter().find(|o| js::is_text(o.get("id"), space))?.get("v");
    if js::is_text(v, ALLOW) {
        Some(ALLOW)
    } else if js::is_text(v, BLOCK) {
        Some(BLOCK)
    } else {
        None
    }
}

/// The key a choice for one house stands under at the server: the server does
/// not learn the house from it, it only recognises it once a request names it
/// (`requestHouseKey` in `server.js`).
fn house_key(space: &str, id: &str) -> String {
    let text = format!("contact-request-house:v1|{space}|{id}");
    let mut hex = crypto::hex(&crypto::sha256(&[text.as_bytes()]));
    hex.truncate(32); // hex digits: every position is a character boundary
    hex
}

fn default(self_: bool) -> &'static str {
    if self_ { BLOCK } else { ALLOW }
}

/// `!!readLocal(key)`.
fn marked(cx: &Context, key: &crate::doors::LocalKey) -> bool {
    js::read(cx, key).is_some_and(|v| !v.is_empty())
}

pub fn act(cx: &Context, a: PolicyAction) -> Result<Value, CoreError> {
    match a {
        PolicyAction::Set { which, p } => {
            js::write(cx, &which.key(), &p);
            Ok(json!(true))
        }
        PolicyAction::SetHouse { space, p, self_, at } => {
            let v = if p == load_house(cx, self_) { GENERAL } else if p == ALLOW { ALLOW } else { BLOCK };
            let mut list = houses(cx);
            let before = list.iter().position(|o| js::is_text(o.get("id"), &space));
            let same = match before {
                Some(i) => js::is_text(list[i].get("v"), v),
                None => v == GENERAL,
            };
            if same || space.is_empty() {
                return Ok(Value::Null);
            }
            let mut e = Jv::obj();
            e.set("id", Jv::s(&space));
            e.set("v", Jv::s(v));
            e.set("updatedAt", Jv::s(&at));
            let e = Jv::Obj(e);
            match before {
                Some(i) => list[i] = e.clone(),
                None => list.push(e.clone()),
            }
            if !js::write(cx, &keys::AREGOLAND_CONTACT_REQUEST_HOUSES, &Jv::Arr(list).text()) {
                return Ok(Value::Null);
            }
            Ok(json!({ "id": space, "v": v, "updatedAt": at }))
        }
        PolicyAction::Pushed { ok, mark } => {
            if ok {
                js::drop(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY_PUSH_PENDING);
            } else if mark {
                js::write(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY_PUSH_PENDING, "1");
            }
            Ok(Value::Null)
        }
        PolicyAction::Apply { which, value } => {
            let v = js::parse(&value)?;
            let value = if v.is_str(ALLOW) { ALLOW } else if v.is_str(BLOCK) { BLOCK } else { return Ok(json!(false)) };
            let newest = which == Which::Link || marked(cx, &keys::AREGOLAND_APP_SETTING_AT_CONTACT_REQUEST_POLICY);
            let local = setting(cx, which);
            let next = if newest || local != Some(BLOCK) { value } else { BLOCK };
            if Some(next) == local {
                return Ok(json!(false));
            }
            js::write(cx, &which.key(), next);
            Ok(json!(true))
        }
        PolicyAction::DropMirrored {} => {
            if marked(cx, &keys::AREGOLAND_CONTACT_REQUEST_DEFAULT_OFF_V1) {
                return Ok(Value::Null);
            }
            if setting(cx, Which::House) == Some(ALLOW) && !marked(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY_PUSH_PENDING) {
                js::drop(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY);
            }
            js::write(cx, &keys::AREGOLAND_CONTACT_REQUEST_DEFAULT_OFF_V1, "1");
            Ok(Value::Null)
        }
        PolicyAction::Fetched { data } => {
            let data = js::parse(&data)?;
            // `data.accept === false` — reading it off `null` throws.
            let word = |k: &str| -> Result<&'static str, CoreError> {
                Ok(if matches!(prop(Some(&data), k)?, Some(Jv::Bool(false))) { BLOCK } else { ALLOW })
            };
            let house = fetched(cx, Which::House, word("accept")?, matches!(data.get("chosen"), Some(Jv::Bool(false))));
            // A server from before 6660w has one switch: nothing to learn for the second.
            let link = match data.get("link") {
                Some(Jv::Bool(_)) => fetched(cx, Which::Link, word("link")?, !matches!(data.get("link_chosen"), Some(Jv::Bool(true)))),
                _ => Fetched { value: load(cx, Which::Link, true, true), push: false, changed: false },
            };
            Ok(json!({ "value": house.value, "link": link.value, "push": house.push || link.push, "changed": house.changed || link.changed }))
        }
    }
}

struct Fetched {
    value: &'static str,
    push: bool,
    changed: bool,
}

/// One switch after the server's answer `p`; `default` = never chosen there.
fn fetched(cx: &Context, which: Which, p: &'static str, default: bool) -> Fetched {
    let local = setting(cx, which);
    if let Some(l) = local {
        if l != p && (marked(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY_PUSH_PENDING) || l == BLOCK) {
            return Fetched { value: l, push: true, changed: false };
        }
    }
    if local.is_none() && default {
        return Fetched { value: p, push: false, changed: false };
    }
    let changed = Some(p) != local;
    if changed {
        js::write(cx, &which.key(), p);
    }
    // The carried-over link choice stands at every own device's row by itself:
    // told as a change it would travel with today's stamp and beat a newer one.
    Fetched { value: p, push: false, changed: changed && !(which == Which::Link && local.is_none()) }
}

/// A switch as the server row should hold it; `-` = never chosen, or an opening
/// value below 12 the server would refuse.
fn wire(cx: &Context, which: Which, self_: bool, change: Option<&(Which, String)>) -> &'static str {
    let held = match change {
        Some((w, p)) if *w == which => Some(if p == ALLOW { ALLOW } else { BLOCK }),
        _ => setting(cx, which),
    };
    match held {
        Some(BLOCK) => "0",
        Some(_) if self_ => "1",
        _ => "-",
    }
}

pub fn query(cx: &Context, q: PolicyQuery) -> Result<Value, CoreError> {
    Ok(match q {
        PolicyQuery::Setting { which } => json!(setting(cx, which)),
        PolicyQuery::Load { which, self_, adult } => json!(load(cx, which, self_, adult)),
        PolicyQuery::Default { self_ } => json!(default(self_)),
        PolicyQuery::House { space, self_ } => {
            let own = if self_ { house_own(&houses(cx), &space) } else { None };
            json!({ "value": own.unwrap_or(load_house(cx, self_)), "own": own.is_some() })
        }
        PolicyQuery::State { id, self_, spaces, change } => {
            let (house, link) = (wire(cx, Which::House, self_, change.as_ref()), wire(cx, Which::Link, self_, change.as_ref()));
            let list = houses(cx);
            let houses = match spaces {
                None => "-".to_string(),
                Some(spaces) => {
                    let mut own: Vec<String> = spaces
                        .iter()
                        .filter_map(|s| house_own(&list, s).map(|v| format!("{}:{}", house_key(s, &id), u8::from(v == ALLOW))))
                        .collect();
                    own.sort();
                    own.dedup();
                    own.truncate(MAX_HOUSES);
                    own.join(",")
                }
            };
            json!({ "house": house, "link": link, "houses": houses, "text": format!("{house}|{link}|{houses}") })
        }
        PolicyQuery::Pending {} => json!(marked(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY_PUSH_PENDING)),
    })
}
