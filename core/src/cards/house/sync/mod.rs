//! The house sync (card 6 part 2b, 4007a; `Doku/6 Spaces Module.md` 6.141):
//! what a house's full state carries to whom, and how a received state is
//! taken in — moved into the core from `spaces-domain.ts` and
//! `space-sync-answer.ts`.
//!
//! * `members` — the member behind a device id, the role list, the sight
//!   rules for posts and channels.
//! * `audience` — the recipient filters (roster, posts, channels, rooms with
//!   the org tree's sight, reports, a child's data) and the authority of a
//!   received sync's sender.
//! * `payload` — the full state a sync carries (`buildSyncPayload`), cut to
//!   the guest list for a non-member of a listed house and to nothing for
//!   anyone else; the pre-key bundles per roster row; the reader of an
//!   incoming attachment-storage pointer.
//! * `merges` — the posts, reports, channels (and their activity), rooms,
//!   and which channels and rooms a received sync may delete here.
//! * `roster` — the reward ledgers, the roster merge with its removal
//!   tombstones.
//! * `roles` — a member's roles: read, given, taken, set, the founder
//!   handed over, a custom role renamed or removed across a house, who sees
//!   the settings tile or switches a feature (5327).
//! * `features` — a house's features and templates: the wake wish, the high
//!   role, an event on the web, the FSK levels, a feature set from keys,
//!   the templates with their features and roles, the global chat, whether
//!   a feature switched off hides content (5329).
//! * `small` — the house's small rules beside the sync (4459d): the list
//!   showing's ladder, the standing from the server, the library's expiry,
//!   shelf and sweep, the anchor recheck's plan.
//!
//! Every op is a question: the sync's rules write nothing themselves, the
//! web stores what they answer. An op's name is the web function's; its
//! arguments cross as JSON text (absent = `undefined`), its answer too
//! (`null` = `undefined`). `Date.now()` is the core's clock. What only the web
//! knows is asked in the batched way of [`ask`].

// 4478ar: native only until the web's inbox runs on it — no byte of the start module before.
#[cfg(not(target_arch = "wasm32"))]
pub mod apply;
pub mod ask;
pub mod audience;
pub mod features;
pub mod members;
pub mod merges;
pub mod mirror;
pub mod payload;
pub mod roles;
pub mod roster;
pub mod rooms;
pub mod small;

use serde_json::Value;

use super::js::{self, answer, R};
use crate::jsv::jv::Jv;
use crate::jsv::wire::Members;
use crate::viewmodel::Context;
use ask::{Ask, Run};

/// The JSON-text argument `k` (`None` = `undefined`).
pub fn arg(m: &mut Members, k: &str) -> R<Option<Jv>> {
    js::arg(m, k)
}

/// A plain string argument (`field` of `spaceSyncSenderMay`).
pub fn word(m: &mut Members, k: &str) -> R<String> {
    js::string(m, k)
}

/// A value's answer: its JSON text, `null` for `undefined`.
pub fn text(v: Jv) -> Value {
    answer(Some(v))
}

pub fn query(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    #[cfg(not(target_arch = "wasm32"))]
    if op == apply::OP {
        return apply::query(cx, m);
    }
    let answers = m.opt_value("answers").map_err(super::bad)?;
    let mut ask = Ask::new(answers).map_err(super::bad)?;
    let run = match audience_op(&mut ask, op, m) {
        Some(r) => r,
        None => match payload::run(cx, &mut ask, op, m) {
            Some(r) => r,
            None => match merges::run(cx, &mut ask, op, m) {
                Some(r) => r,
                None => match roster::run(cx, &mut ask, op, m) {
                    Some(r) => r,
                    None => match rooms::run(op, m).or_else(|| roles::run(op, m)) {
                        Some(r) => r,
                        None => match features::run(cx, &mut ask, op, m).or_else(|| small::run(&mut ask, op, m)) {
                            Some(r) => r,
                            None => match mirror::run(&mut ask, op, m) {
                                Some(r) => r,
                                None => return Err(super::unknown("sync", op)),
                            },
                        },
                    },
                },
            },
        },
    };
    ask.finish(run)
}

/// The one writer of this part: a received house state ([`apply`]).
#[cfg(not(target_arch = "wasm32"))]
pub fn act(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    if op == apply::OP {
        return apply::act(cx, m);
    }
    Err(super::unknown("sync", op))
}

/// The ops of [`audience`] (`None` = not one of them).
fn audience_op(ask: &mut Ask, op: &str, m: &mut Members) -> Option<Run<Value>> {
    let mut go = |f: &mut dyn FnMut(&mut Members) -> Run<Value>| Some(f(m));
    match op {
        "filterReportsForRecipient" => go(&mut |m| Ok(text(audience::reports(arg(m, "reports")?.as_ref(), arg(m, "recipientId")?.as_ref(), arg(m, "members")?.as_ref())?))),
        "filterPostsForRecipient" => go(&mut |m| Ok(text(audience::posts(arg(m, "posts")?.as_ref(), arg(m, "recipientId")?.as_ref(), arg(m, "members")?.as_ref())?))),
        "keepPostsForMe" => go(&mut |m| Ok(text(audience::posts_kept(arg(m, "posts")?.as_ref(), arg(m, "me")?.as_ref(), arg(m, "members")?.as_ref())?))),
        "filterChannelsForRecipient" => go(&mut |m| Ok(text(audience::channels(arg(m, "channels")?.as_ref(), arg(m, "recipientId")?.as_ref(), arg(m, "members")?.as_ref())?))),
        "filterMembersForRecipient" => go(&mut |m| Ok(text(audience::members(arg(m, "members")?.as_ref(), arg(m, "recipientId")?.as_ref())?))),
        "filterRoomsForRecipient" => go(&mut |m| {
            let (rooms, rec, members, founder) = (arg(m, "rooms")?, arg(m, "recipientId")?, arg(m, "members")?, arg(m, "founderId")?);
            Ok(text(audience::rooms(rooms.as_ref(), rec.as_ref(), members.as_ref(), founder.as_ref())?))
        }),
        "mayReceiveChildData" => {
            let r = (|| -> Run<Value> {
                let (child, rec, members, me) = (arg(m, "childId")?, arg(m, "recipientId")?, arg(m, "members")?, arg(m, "myDeviceId")?);
                Ok(Value::Bool(audience::may_receive_child_data(ask, child.as_ref(), rec.as_ref(), members.as_ref(), me.as_ref())?))
            })();
            Some(r)
        }
        "filterChildConfigsForRecipient" => {
            let r = (|| -> Run<Value> {
                let (configs, rec, members, me) = (arg(m, "configs")?, arg(m, "recipientId")?, arg(m, "members")?, arg(m, "myDeviceId")?);
                Ok(text(audience::child_configs(ask, configs.as_ref(), rec.as_ref(), members.as_ref(), me.as_ref())?))
            })();
            Some(r)
        }
        "spaceSyncSenderAuthority" => go(&mut |m| {
            let input = arg(m, "input")?.unwrap_or(Jv::Null);
            Ok(text(audience::sender_authority(&input)?))
        }),
        "spaceSyncSenderMay" => go(&mut |m| {
            let auth = arg(m, "auth")?.unwrap_or(Jv::Null);
            let field = word(m, "field")?;
            Ok(Value::Bool(audience::sender_may(&auth, &field)))
        }),
        _ => None,
    }
}
