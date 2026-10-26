//! The switch „Kontakt-Anfragen von Unbekannten" (card 4 4.30, 343c), its
//! stored side, moved into the core from `src/app/lib/contact-request-policy.ts`
//! (3882b).
//!
//! The server enforces it (at sending, the receiver may be offline); this
//! device keeps the last known value `aregoland_contact_request_policy` for
//! the switch's display and carries it to the own devices (pot
//! `setting_contact_request_policy`, 1685). The rules kept here:
//!
//! * **Default (2943bv, Aras):** strangers are off unless the person switched
//!   them on — from level 12; below 12 the switch is not the child's (a
//!   stranger's request goes to the guardian), so it reads „allow". Card 0's
//!   answer („self-determined") comes in with the question.
//! * **First sync wins for the block:** on this device's first sync (no stamp
//!   yet) a block on either side stays; afterwards the newest value counts.
//! * **The push mark (P16):** a value not yet at THIS device's server row is
//!   marked and sent again; while it stands, a fetched server value does not
//!   overwrite the local one, and neither does a freer server value overwrite
//!   a local block — then the local value goes to the server instead.
//! * **The mirrored default is no choice (2943bv):** a stored „allow" from
//!   before was the server's default mirrored here; once per device it is
//!   dropped unless a push of it is pending.
//!
//! What stays on the web: the signed requests and the network, the change
//! event, the distributor's value registration (`settings-sync.ts`).

use serde_json::{json, Value};

use super::js::{self, prop};
use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::viewmodel::{Context, CoreError};

#[derive(Debug, Clone)]
pub enum PolicyAction {
    /// The local value (`setLocal`): the adapter fires the change event.
    Set { p: String },
    /// A push to the server ended: `ok`, and whether a failure marks it
    /// (`pushContactRequestPolicyToServer` marks, `setContactRequestPolicy`
    /// does not).
    Pushed { ok: bool, mark: bool },
    /// The distributor's value (`internalApplyContactRequestPolicy`), JSON text.
    Apply { value: String },
    /// `dropMirroredRequestDefaultOnce()`.
    DropMirrored {},
    /// The server's answer to the fetch (its JSON body as text): which value
    /// holds, and whether the local one must be pushed instead.
    Fetched { data: String },
}

#[derive(Debug, Clone)]
pub enum PolicyQuery {
    /// `readContactRequestPolicySetting()` (`null` = never set here).
    Setting {},
    /// `loadContactRequestPolicy()` — `self_` is card 0's `isChildSelfDetermined`.
    Load { self_: bool },
    /// `defaultStrangerPolicy()`.
    Default { self_: bool },
    /// Is a push pending (the mark)?
    Pending {},
}

const ALLOW: &str = "allow";
const BLOCK: &str = "block";

fn setting(cx: &Context) -> Option<&'static str> {
    match js::read(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY).as_deref() {
        Some(BLOCK) => Some(BLOCK),
        Some(ALLOW) => Some(ALLOW),
        _ => None,
    }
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
        PolicyAction::Set { p } => {
            js::write(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY, &p);
            Ok(json!(true))
        }
        PolicyAction::Pushed { ok, mark } => {
            if ok {
                js::drop(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY_PUSH_PENDING);
            } else if mark {
                js::write(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY_PUSH_PENDING, "1");
            }
            Ok(Value::Null)
        }
        PolicyAction::Apply { value } => {
            let v = js::parse(&value)?;
            let value = if v.is_str(ALLOW) { ALLOW } else if v.is_str(BLOCK) { BLOCK } else { return Ok(json!(false)) };
            let ever_synced = marked(cx, &keys::AREGOLAND_APP_SETTING_AT_CONTACT_REQUEST_POLICY);
            let local = setting(cx);
            let next = if ever_synced || local != Some(BLOCK) { value } else { BLOCK };
            if Some(next) == local {
                return Ok(json!(false));
            }
            js::write(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY, next);
            Ok(json!(true))
        }
        PolicyAction::DropMirrored {} => {
            if marked(cx, &keys::AREGOLAND_CONTACT_REQUEST_DEFAULT_OFF_V1) {
                return Ok(Value::Null);
            }
            if setting(cx) == Some(ALLOW) && !marked(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY_PUSH_PENDING) {
                js::drop(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY);
            }
            js::write(cx, &keys::AREGOLAND_CONTACT_REQUEST_DEFAULT_OFF_V1, "1");
            Ok(Value::Null)
        }
        PolicyAction::Fetched { data } => {
            let data = js::parse(&data)?;
            // `data.accept === false` — reading it off `null` throws.
            let p = if matches!(prop(Some(&data), "accept")?, Some(Jv::Bool(false))) { BLOCK } else { ALLOW };
            let local = setting(cx);
            if let Some(l) = local {
                if l != p && (marked(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY_PUSH_PENDING) || l == BLOCK) {
                    return Ok(json!({ "value": l, "push": true, "changed": false }));
                }
            }
            let changed = Some(p) != local;
            if changed {
                js::write(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY, p);
            }
            Ok(json!({ "value": p, "push": false, "changed": changed }))
        }
    }
}

pub fn query(cx: &Context, q: PolicyQuery) -> Result<Value, CoreError> {
    Ok(match q {
        PolicyQuery::Setting {} => json!(setting(cx)),
        PolicyQuery::Load { self_ } => json!(setting(cx).unwrap_or(default(self_))),
        PolicyQuery::Default { self_ } => json!(default(self_)),
        PolicyQuery::Pending {} => json!(marked(cx, &keys::AREGOLAND_CONTACT_REQUEST_POLICY_PUSH_PENDING)),
    })
}
