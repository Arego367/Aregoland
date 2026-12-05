//! The signed roles of a house (card 6 part 3c, 4010c; `Doku/6 Spaces
//! Module.md` 6.141): `space-role-signature.ts` and
//! `space-role-matrix-signature.ts` on the core.
//!
//! * the founder's **delegation** of the role power (`RoleDelegation`, 863f/898:
//!   `assign-roles`, `assign-room-rights`; an empty list is a withdrawal), the
//!   point-in-time rights it gives, the merge of local and incoming ones (capped
//!   before any check, withdrawals kept first, a new one signed with a retired
//!   account key refused — 3510ce) and the founder's planner;
//! * the **role grant** of one member (`RoleGrant`, 834/863: founder-signed, or
//!   delegate-signed with the delegation riding along — a new delegate grant
//!   needs the delegation also NOW, never into a founder-only role, 3005d), the
//!   best grant per member and the roster roles after a merge;
//! * the founder **hand-over** (`FounderTransfer`, 1617s: signed by the leaving
//!   founder, with our approval) and its chain (2957: capped, deduplicated,
//!   walked from the local founder, strictly newer than the local floor, 2945);
//! * the signed **role matrix** (`RoleMatrixGrant`, 925: the whole matrix in one
//!   canonical string, the admin switches 2912am, the founder-only rights 3005)
//!   and the receive gate that lets only a newer signed matrix in.
//!
//! Every check is the web code's, in its order. What this card does not hold
//! is asked of the web, the way the house sync asks ([`super::sync::ask`]):
//!
//! * `chain(sender, identity, account, cert, payload, sig)` — card 2's stored
//!   account key chain (`verifyStoredAccountKeyChain`), `retired(record)` —
//!   whether the record was signed with a retired account key
//!   (`signedWithRetiredKey`), `approval(approval, urkunde, keys)` — our
//!   approval of a hand-over (`verifyFounderTransferApproval`). These are
//!   pure, so they are asked in batches; a missing one reads `false`.
//! * for the records this device signs, one thing at a time and never ahead of
//!   an open question: `signer(spaceId)` (the house identity with its account
//!   key), `founder(spaceId)` (the founder this device knows), `sibling(spaceId,
//!   founderId)` (the founder-sibling persona, 3510aw), `cert(allowTouch,
//!   deviceId)` (the account key certificate) and `sign(canonical, deviceId)`;
//!   the identity and the persona come as JSON text, so their keys keep the
//!   member order the stored records carry.
//!
//! A `Map` crosses as `{"$map": [[key, value], …]}`.

use serde_json::Value;

use super::js::{self, R};
use super::sync::ask::{arg_text, Ask, Halt};
use super::sync::members::{self, dot, opt, same, truthy};
use crate::cards::people::js::{self as pjs, type_err};
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::{Context, CoreError};

pub const DAY_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
/// `FUTURE_TOLERANCE_MS`: a signed stamp further ahead is refused.
pub const FUTURE_TOLERANCE_MS: f64 = 5.0 * 60.0 * 1000.0;
pub const CAP_ASSIGN_ROLES: &str = "assign-roles";
pub const CAP_ASSIGN_ROOM_RIGHTS: &str = "assign-room-rights";
pub const DELEGATION_TTL_DAYS: f64 = 30.0;
pub const DELEGATION_RENEW_BEFORE_MS: f64 = 7.0 * DAY_MS;
pub const MAX_ROLE_DELEGATIONS: usize = 200;
pub const MAX_FOUNDER_TRANSFER_CHAIN: usize = 32;
pub const MAX_ROLE_MATRIX_ENTRIES: usize = 200;
/// The flags of a role in their fixed order (`CustomRole["permissions"]`).
pub const ROLE_MATRIX_PERMISSION_FLAGS: [&str; 15] = [
    "inviteMembers", "removeMembers", "manageChats", "postNews", "createEvents", "reactNews", "viewSettings", "manageSchedule",
    "reportAbsence", "viewAbsenceDetails", "manageBookingSlots", "moderateCalls", "manageRoles", "moderateBlocks", "moderateWishes",
];
/// How many flags are always written; the later ones only up to the last set (2912am).
pub const ROLE_MATRIX_FIXED_FLAG_COUNT: usize = 13;
pub const ROLE_MATRIX_ADMIN_FLAGS: [&str; 1] = ["moderateBlocks"];
pub const ROLE_MATRIX_FOUNDER_ONLY_FLAGS: [&str; 2] = ["moderateBlocks", "moderateWishes"];
const BUILTIN_ROLE_NAMES: [&str; 3] = ["founder", "admin", "guest"];

// ── the run and its questions ───────────────────────────────────────────────

pub(super) enum Stop {
    Wait,
    Err(CoreError),
}

impl From<CoreError> for Stop {
    fn from(e: CoreError) -> Stop {
        Stop::Err(e)
    }
}

pub(super) type S<T> = Result<T, Stop>;

pub(super) struct Run<'a> {
    pub(super) ask: &'a mut Ask,
    /// `Date.now()` of the call.
    pub(super) at: f64,
    /// Keep the op's records (the last round, an action), or only answer.
    pub(super) write: bool,
    pub(super) cx: &'a Context,
}

impl Run<'_> {
    /// A pure check the web answers: asked in a batch, `false` while missing.
    pub(super) fn check(&mut self, f: &str, args: Vec<Value>) -> bool {
        matches!(self.ask.rule(f, args), Some(Value::Bool(true)))
    }

    /// One step of signing: asked only when nothing else is open.
    pub(super) fn step(&mut self, f: &str, args: Vec<Value>) -> S<Jv> {
        if self.ask.needs() {
            return Err(Stop::Wait);
        }
        match self.ask.rule(f, args) {
            None => Err(Stop::Wait),
            Some(v) => Ok(Jv::parse(&v.to_string()).unwrap_or(Jv::Null)),
        }
    }

    /// A step whose answer the web gives as JSON text (a record with keys:
    /// their member order stays as the web holds it); `null` = none.
    pub(super) fn step_text(&mut self, f: &str, args: Vec<Value>) -> S<Jv> {
        if self.ask.needs() {
            return Err(Stop::Wait);
        }
        match self.ask.rule(f, args) {
            None => Err(Stop::Wait),
            Some(Value::String(t)) => Ok(Jv::parse(&t).unwrap_or(Jv::Null)),
            Some(_) => Ok(Jv::Null),
        }
    }

    /// `verifyStoredAccountKeyChain({...})`.
    pub(super) fn chain(&mut self, sender: Option<&Jv>, identity: Option<Jv>, account: Option<Jv>, cert: Option<Jv>, payload: &[u16], sig: Option<Jv>) -> bool {
        let args = vec![arg_text(sender), arg_text(identity.as_ref()), arg_text(account.as_ref()), arg_text(cert.as_ref()), arg_text(Some(&Jv::Str(payload.to_vec()))), arg_text(sig.as_ref())];
        self.check("chain", args)
    }

    /// `signedWithRetiredKey(record)`.
    pub(super) fn retired(&mut self, record: &Jv) -> bool {
        self.check("retired", vec![arg_text(Some(record))])
    }
}

pub fn query(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    entry(cx, op, m, false)
}

/// The ops that keep records run their last round as an action, which writes.
pub fn act(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    if !super::room_rights::WRITERS.contains(&op) && !super::member_devices::WRITERS.contains(&op) && !super::member_continue::WRITERS.contains(&op) && !super::group_actor::WRITERS.contains(&op) && !super::group_admission::WRITERS.contains(&op) && !super::member_records::WRITERS.contains(&op) && !super::member_records::PLAIN_WRITERS.contains(&op) && !super::founder_end::WRITERS.contains(&op) && !super::invitations::WRITERS.contains(&op) && !super::join_approve::WRITERS.contains(&op) && !super::join_guardian::WRITERS.contains(&op) && !super::removal::WRITERS.contains(&op) && !super::leave::WRITERS.contains(&op) && !super::move_books::WRITERS.contains(&op) && !super::rollback_notices::WRITERS.contains(&op) && !super::death::WRITERS.contains(&op) && !super::death_sync::WRITERS.contains(&op) && !super::purge::WRITERS.contains(&op) && !super::room_tasks::WRITERS.contains(&op) && !super::room_rewards::WRITERS.contains(&op) && !super::room_pending::WRITERS.contains(&op) && !super::room_templates::WRITERS.contains(&op) && !super::space_chats::WRITERS.contains(&op) && !super::chat_unread::WRITERS.contains(&op) && !super::download_grants::WRITERS.contains(&op) && !super::chat_files::WRITERS.contains(&op) {
        return Err(super::unknown("roles", op));
    }
    entry(cx, op, m, true)
}

pub(super) fn entry(cx: &Context, op: &str, m: &mut Members, write: bool) -> R<Value> {
    let answers = m.opt_value("answers").map_err(super::bad)?;
    let mut ask = Ask::new(answers).map_err(super::bad)?;
    // The moment of the call (`Date.now()`); `at` is an argument of its own here.
    let at = match js::arg(m, "clock")? {
        Some(Jv::Num(n)) => n,
        _ => return Err(super::bad("house roles: `clock` is no number".into())),
    };
    let out = {
        let mut r = Run { ask: &mut ask, at, write, cx };
        if super::mls_group::OPS.contains(&op) {
            super::mls_group::run(op, m)
        } else if super::node_state::OPS.contains(&op) {
            super::node_state::run(&mut r, op, m)
        } else if super::node_line::OPS.contains(&op) {
            super::node_line::run(&mut r, op, m)
        } else if super::node_list::OPS.contains(&op) || super::node_list::OPS_PAIR.contains(&op) {
            super::node_list::run(op, m)
        } else if super::node_grants::OPS.contains(&op) {
            super::node_grants::run(&mut r, op, m)
        } else if super::wishes_proof::OPS.contains(&op) {
            super::wishes_proof::run(&mut r, op, m)
        } else if super::wishes_rules::OPS.contains(&op) {
            super::wishes_rules::run(op, m)
        } else if super::room_flow::OPS.contains(&op) {
            super::room_flow::run(&mut r, op, m)
        } else if super::node_duty::OPS.contains(&op) {
            super::node_duty::run(&mut r, op, m)
        } else if super::node_mls::OPS.contains(&op) {
            super::node_mls::run(&mut r, op, m)
        } else if super::few_rules::OPS.contains(&op) {
            super::few_rules::run(&mut r, op, m)
        } else if super::rigged_rules::OPS.contains(&op) {
            super::rigged_rules::run(&mut r, op, m)
        } else if super::syncs_small::OPS.contains(&op) {
            super::syncs_small::run(&mut r, op, m)
        } else if super::wishes_flow::OPS.contains(&op) {
            super::wishes_flow::run(&mut r, op, m)
        } else if super::wishes::OPS.contains(&op) {
            super::wishes::run(&mut r, op, m)
        } else if super::wishes_messages::OPS.contains(&op) {
            super::wishes_messages::run(&mut r, op, m)
        } else if super::wishes_writes::OPS.contains(&op) {
            super::wishes_writes::run(&mut r, op, m)
        } else if super::wishes_views::OPS.contains(&op) {
            super::wishes_views::run(&mut r, op, m)
        } else if super::site::OPS.contains(&op) {
            super::site::run(&mut r, op, m)
        } else if super::space_fsk::OPS.contains(&op) {
            super::space_fsk::run(&mut r, op, m)
        } else if super::room_rights::OPS.contains(&op) {
            super::room_rights::run(&mut r, op, m)
        } else if super::founder_binding::OPS.contains(&op) || super::founder_binding::OPS_NEW.contains(&op) {
            super::founder_binding::run(&mut r, op, m)
        } else if super::member_devices::OPS.contains(&op) {
            super::member_devices::run(&mut r, op, m)
        } else if super::continue_flow::OPS.contains(&op) {
            super::continue_flow::run(&mut r, op, m)
        } else if super::member_continue::OPS.contains(&op) {
            super::member_continue::run(&mut r, op, m)
        } else if super::group_actor::OPS.contains(&op) {
            super::group_actor::run(&mut r, op, m)
        } else if super::group_admission::OPS.contains(&op) || super::group_admission::OPS_DIGEST.contains(&op) {
            super::group_admission::run(&mut r, op, m)
        } else if super::member_records::OPS.contains(&op) {
            super::member_records::run(&mut r, op, m)
        } else if super::founder_end::OPS.contains(&op) {
            super::founder_end::run(&mut r, op, m)
        } else if super::invitations::OPS.contains(&op) {
            super::invitations::run(&mut r, op, m)
        } else if super::join_approve::OPS.contains(&op) {
            super::join_approve::run(&mut r, op, m)
        } else if super::join_guardian::OPS.contains(&op) {
            super::join_guardian::run(&mut r, op, m)
        } else if super::join_request::OPS.contains(&op) {
            super::join_request::run(op, m)
        } else if super::invitation_apply::OPS.contains(&op) {
            super::invitation_apply::run(&mut r, op, m)
        } else if super::group_move::OPS.contains(&op) {
            super::group_move::run(&mut r, op, m)
        } else if super::move_books::OPS.contains(&op) {
            super::move_books::run(&mut r, op, m)
        } else if super::rollback_notices::OPS.contains(&op) {
            super::rollback_notices::run(&mut r, op, m)
        } else if super::owner_handover::OPS.contains(&op) {
            super::owner_handover::run(&mut r, op, m)
        } else if super::group_ownership::OPS.contains(&op) {
            super::group_ownership::run(&mut r, op, m)
        } else if super::removal::OPS.contains(&op) || super::removal::OPS_TARGETS.contains(&op) {
            super::removal::run(&mut r, op, m)
        } else if super::leave::OPS.contains(&op) || super::leave::OPS_APPLY.contains(&op) {
            super::leave::run(&mut r, op, m)
        } else if super::leave_sync::OPS.contains(&op) {
            super::leave_sync::run(&mut r, op, m)
        } else if super::death::OPS.contains(&op) {
            super::death::run(&mut r, op, m)
        } else if super::death_sync::OPS.contains(&op) {
            super::death_sync::run(&mut r, op, m)
        } else if super::purge::OPS.contains(&op) {
            super::purge::run(&mut r, op, m)
        } else if super::group_end::OPS.contains(&op) {
            super::group_end::run(&mut r, op, m)
        } else if super::room_tasks::OPS.contains(&op) {
            super::room_tasks::run(&mut r, op, m)
        } else if super::room_rewards::OPS.contains(&op) {
            super::room_rewards::run(&mut r, op, m)
        } else if super::room_attachments::OPS.contains(&op) {
            super::room_attachments::run(&mut r, op, m)
        } else if super::room_pending::OPS.contains(&op) {
            super::room_pending::run(&mut r, op, m)
        } else if super::room_templates::OPS.contains(&op) {
            super::room_templates::run(&mut r, op, m)
        } else if super::call_ring::OPS.contains(&op) {
            super::call_ring::run(&mut r, op, m)
        } else if super::space_chats::OPS.contains(&op) {
            super::space_chats::run(&mut r, op, m)
        } else if super::chat_unread::OPS.contains(&op) {
            super::chat_unread::run(&mut r, op, m)
        } else if super::chat_files::OPS.contains(&op) {
            super::chat_files::run(&mut r, op, m)
        } else if super::group_fanout::OPS.contains(&op) {
            super::group_fanout::run(&mut r, op, m)
        } else if super::call_signals::OPS.contains(&op) {
            super::call_signals::run(&mut r, op, m)
        } else if super::call_questions::OPS.contains(&op) {
            super::call_questions::run(&mut r, op, m)
        } else if super::room_cloud::OPS.contains(&op) {
            super::room_cloud::run(&mut r, op, m)
        } else if super::download_seals::OPS.contains(&op) {
            super::download_seals::run(&mut r, op, m)
        } else if super::download_grants::OPS.contains(&op) {
            super::download_grants::run(&mut r, op, m)
        } else if super::download_records::OPS.contains(&op) || super::download_records::OPS_WIRE.contains(&op) {
            super::download_records::run(&mut r, op, m)
        } else if super::download_chunks::OPS.contains(&op) {
            super::download_chunks::run(&mut r, op, m)
        } else if super::download_vault::OPS.contains(&op) {
            super::download_vault::run(&mut r, op, m)
        } else if super::download_open::OPS.contains(&op) {
            super::download_open::run(&mut r, op, m)
        } else if super::house_images::OPS.contains(&op) {
            super::house_images::run(&mut r, op, m)
        } else {
            run(&mut r, op, m)
        }
    };
    match out {
        Ok(v) => ask.finish(Ok(js::answer(v))),
        Err(Stop::Wait) => ask.finish(Ok(Value::Null)),
        Err(Stop::Err(e)) => ask.finish(Err(Halt::Err(e))),
    }
}

/// The op's answer; `None` = `undefined`.
fn run(r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "roleDelegationCanonical" => Jv::Str(delegation_canonical(a("d")?.as_ref())?),
        "roleGrantCanonical" => Jv::Str(grant_canonical(a("g")?.as_ref())?),
        "founderTransferCanonical" => Jv::Str(transfer_canonical(a("t")?.as_ref())?),
        "roleMatrixCanonical" => Jv::Str(matrix_canonical(a("g")?.as_ref())?),
        "canonicalRoleMatrix" => {
            let (cr, opts) = (a("customRoles")?, a("opts")?);
            let admin = opt(opts.as_ref(), "admin")?;
            canonical_role_matrix(cr.as_ref(), admin.as_ref())?.map_or(Jv::Null, Jv::Str)
        }
        "roleMatrixAdminFlags" => texts(admin_flags(a("matrix")?.as_ref())),
        "roleMatrixAdminAllows" => {
            let (space, flag) = (a("space")?, a("flag")?);
            Jv::Bool(admin_allows(space.as_ref(), flag.as_ref())?)
        }
        "roleMatrixAddsFounderOnly" => {
            let (inc, base) = (a("incoming")?, a("base")?);
            Jv::Bool(adds_founder_only(inc.as_ref(), base.as_ref())?)
        }
        "founderOnlyRoleNames" => texts(founder_only_names(a("space")?.as_ref())?),
        "roleMatrixIsCurrent" => Jv::Bool(matrix_is_current(a("space")?.as_ref())?),
        "roleGrantCarriesFounderOnly" => {
            let (roles, fo) = (a("roles")?, a("founderOnlyRoles")?);
            Jv::Bool(carries_founder_only(roles.as_ref(), fo.as_ref())?)
        }
        "entitledRoleManagers" => texts(entitled(a("args")?.as_ref())?),
        "planDelegationChanges" => plan(a("args")?.as_ref())?,
        "delegationAllowsAt" | "delegationCapsAt" => {
            let (ds, who, at, cap) = (a("delegations")?, a("delegateDeviceId")?, a("at")?, a("capability")?);
            let caps = caps_at(ds.as_ref(), who.as_ref(), at.as_ref())?;
            if op == "delegationCapsAt" {
                Jv::Arr(caps)
            } else {
                let cap = cap.unwrap_or_else(|| js::s(CAP_ASSIGN_ROLES));
                Jv::Bool(caps.iter().any(|c| c.strict_eq(&cap)))
            }
        }
        "transferIsNewer" => {
            let (inc, loc, space) = (a("incoming")?, a("localTransfer")?, a("spaceId")?);
            Jv::Bool(transfer_is_newer(inc.as_ref(), loc.as_ref(), space.as_ref())?)
        }
        "appendFounderTransferChain" => {
            let (chain, links, space) = (a("chain")?, a("links")?, a("spaceId")?);
            let links = match links {
                Some(Jv::Arr(l)) => l,
                Some(v) => members::iterate(&v)?,
                None => return Err(Stop::Err(type_err())),
            };
            Jv::Arr(append_chain(chain.as_ref(), &links.into_iter().map(Some).collect::<Vec<_>>(), space.as_ref())?)
        }
        "monotonicFounderLastSeen" => {
            let (l, i) = (a("local")?, a("incoming")?);
            return last_seen(r, l, i);
        }
        "applyRosterRoles" => {
            let (mm, args) = (a("members")?, a("args")?);
            roster_roles(mm.as_ref(), args.as_ref())?
        }
        "verifyRoleDelegation" => {
            let (d, ex) = (a("delegation")?, a("expected")?);
            let g = |k: &str| opt(ex.as_ref(), k);
            Jv::Bool(verify_delegation(r, d.as_ref(), g("spaceId")?.as_ref(), g("founderId")?.as_ref(), g("delegateDeviceId")?.as_ref())?)
        }
        "verifyRoleGrant" => {
            let (gr, ex) = (a("grant")?, a("expected")?);
            Jv::Bool(verify_grant(r, gr.as_ref(), &Expected::of(r, ex.as_ref())?)?)
        }
        "verifyFounderTransfer" => {
            let (t, ex, keys) = (a("transfer")?, a("expected")?, a("approvalKeys")?);
            let g = |k: &str| opt(ex.as_ref(), k);
            Jv::Bool(verify_transfer(r, t.as_ref(), g("spaceId")?.as_ref(), g("currentFounderId")?.as_ref(), g("newFounderId")?.as_ref(), keys.as_ref())?)
        }
        "verifyRoleMatrixGrant" => {
            let (gr, ex) = (a("grant")?, a("expected")?);
            let e = Expected::of(r, ex.as_ref())?;
            let g = |k: &str| opt(ex.as_ref(), k);
            Jv::Bool(verify_matrix(r, gr.as_ref(), &e, g("customRoles")?.as_ref(), g("founderOnlyBase")?.as_ref())?)
        }
        "mergeRoleDelegations" => {
            let (s, f, l, i) = (a("spaceId")?, a("founderId")?, a("local")?, a("incoming")?);
            Jv::Arr(merge_delegations(r, s.as_ref(), f.as_ref(), l.as_ref(), i.as_ref())?)
        }
        "computeBestGrants" => {
            let (s, f, lm, im, kd, now, fo) = (a("spaceId")?, a("founderId")?, a("localMembers")?, a("incomingMembers")?, a("knownDelegations")?, a("now")?, a("founderOnlyRoles")?);
            let at = match now {
                Some(Jv::Num(n)) => n,
                _ => r.at,
            };
            map_of(best_grants(r, s.as_ref(), f.as_ref(), lm.as_ref(), im.as_ref(), kd.as_ref(), at, fo.as_ref())?)
        }
        "resolveIncomingFounderId" => resolve_founder(r, a("args")?.as_ref())?,
        "resolveIncomingRoleMatrix" => resolve_matrix(r, a("args")?.as_ref())?,
        "resolveRoleMatrixSigner" => {
            let args = a("args")?;
            let g = |k: &str| dot(args.as_ref(), k);
            let now = match g("now")? {
                Some(Jv::Num(n)) => n,
                _ => r.at,
            };
            let (allowed, d) = matrix_signer(r, g("spaceId")?.as_ref(), g("founderId")?.as_ref(), g("roleDelegations")?.as_ref(), g("myDeviceId")?.as_ref(), now)?;
            let mut o = Jv::obj();
            o.set("allowed", Jv::Bool(allowed));
            o.set("delegation", d.unwrap_or(Jv::Null));
            Jv::Obj(o)
        }
        "roomRightsGrantCanonical" => Jv::Str(room_canonical(a("g")?.as_ref())?),
        "createRoomRightsGrant" => create_room_grant(r, a("args")?.as_ref())?,
        "verifyRoomRightsGrant" => {
            let (gr, ex) = (a("grant")?, a("expected")?);
            Jv::Bool(verify_room_grant(r, gr.as_ref(), ex.as_ref())?)
        }
        "resolveRoomRightsSigner" => {
            let args = a("args")?;
            let g = |k: &str| dot(args.as_ref(), k);
            let now = match g("now")? {
                Some(Jv::Num(n)) => n,
                _ => r.at,
            };
            let (allowed, d) = signer_with(r, g("spaceId")?.as_ref(), g("founderId")?.as_ref(), g("roleDelegations")?.as_ref(), g("myDeviceId")?.as_ref(), now, CAP_ASSIGN_ROOM_RIGHTS)?;
            let mut o = Jv::obj();
            o.set("allowed", Jv::Bool(allowed));
            o.set("delegation", d.unwrap_or(Jv::Null));
            Jv::Obj(o)
        }
        "createRoleDelegation" => create_delegation(r, a("args")?.as_ref())?,
        "createRoleGrant" => create_grant(r, a("args")?.as_ref())?,
        "createFounderTransfer" => create_transfer(r, a("args")?.as_ref())?,
        "createRoleMatrixGrant" => create_matrix(r, a("args")?.as_ref())?,
        "signSpaceRoleMatrix" => {
            let (space, opts) = (a("space")?, a("opts")?);
            sign_space_matrix(r, space.as_ref(), opts.as_ref())?
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

// ── small JavaScript ────────────────────────────────────────────────────────

pub(super) fn texts(v: Vec<U16>) -> Jv {
    Jv::Arr(v.into_iter().map(Jv::Str).collect())
}

/// `typeof v === "number" && Number.isFinite(v)`.
fn finite(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) if n.is_finite() => Some(*n),
        _ => None,
    }
}

/// `typeof v === "string" && v` → the text.
pub(super) fn nonempty(v: Option<&Jv>) -> Option<U16> {
    match v {
        Some(Jv::Str(s)) if !s.is_empty() => Some(s.clone()),
        _ => None,
    }
}

/// `${v}` in a template.
pub(super) fn tpl(v: Option<&Jv>) -> U16 {
    js::string_of(v)
}

pub(super) fn join(parts: Vec<U16>) -> U16 {
    let mut out = Vec::new();
    for (i, p) in parts.into_iter().enumerate() {
        if i > 0 {
            out.push(u16::from(b'|'));
        }
        out.extend(p);
    }
    out
}

/// `[...v].sort().join(",")`: the elements as strings in code-unit order.
fn sorted_csv(v: Option<&Jv>) -> S<U16> {
    let Some(v) = v else { return Err(Stop::Err(type_err())) };
    let mut items: Vec<U16> = members::iterate(v)?.iter().map(|x| tpl(Some(x))).collect();
    items.sort();
    let mut out = Vec::new();
    for (i, x) in items.into_iter().enumerate() {
        if i > 0 {
            out.push(u16::from(b','));
        }
        out.extend(x);
    }
    Ok(out)
}

/// `[...new Set(list)]` of strings.
fn uniq(list: Vec<U16>) -> Vec<U16> {
    let mut out: Vec<U16> = Vec::new();
    for x in list {
        if !out.contains(&x) {
            out.push(x);
        }
    }
    out
}

fn map_of(entries: Vec<(Jv, Jv)>) -> Jv {
    let mut o = Jv::obj();
    o.set("$map", Jv::Arr(entries.into_iter().map(|(k, v)| Jv::Arr(vec![k, v])).collect()));
    Jv::Obj(o)
}

/// The entries of a `{"$map": […]}` the adapter sent.
fn entries_of(v: Option<&Jv>) -> S<Vec<(Jv, Jv)>> {
    let list = match opt(v, "$map")? {
        Some(Jv::Arr(a)) => a,
        _ => return Ok(Vec::new()),
    };
    Ok(list
        .into_iter()
        .filter_map(|e| match e {
            Jv::Arr(mut kv) if kv.len() == 2 => {
                let v = kv.pop().unwrap();
                Some((kv.pop().unwrap(), v))
            }
            _ => None,
        })
        .collect())
}

fn map_get<'a>(m: &'a [(Jv, Jv)], k: Option<&Jv>) -> Option<&'a Jv> {
    let k = k?;
    m.iter().find(|(x, _)| x.strict_eq(k)).map(|(_, v)| v)
}

// ── canonical forms ─────────────────────────────────────────────────────────

fn delegation_canonical(d: Option<&Jv>) -> S<U16> {
    let g = |k: &str| dot(d, k);
    let caps = sorted_csv(g("capabilities")?.as_ref())?;
    let mut out = u16s("space-role-delegation|");
    out.extend(join(vec![tpl(g("space_id")?.as_ref()), tpl(g("delegate_device_id")?.as_ref()), tpl(g("founder_id")?.as_ref()), caps, tpl(g("issued_at")?.as_ref()), tpl(g("expires_at")?.as_ref())]));
    Ok(out)
}

fn grant_canonical(gr: Option<&Jv>) -> S<U16> {
    let g = |k: &str| dot(gr, k);
    let roles = sorted_csv(g("roles")?.as_ref())?;
    let issuer = g("issuer_id")?;
    let (s, t, f, at) = (tpl(g("space_id")?.as_ref()), tpl(g("target_device_id")?.as_ref()), tpl(g("founder_id")?.as_ref()), tpl(g("granted_at")?.as_ref()));
    Ok(if truthy(issuer.as_ref()) {
        let mut out = u16s("space-role-grant-d|");
        out.extend(join(vec![s, t, f, tpl(issuer.as_ref()), roles, at]));
        out
    } else {
        let mut out = u16s("space-role-grant|");
        out.extend(join(vec![s, t, f, roles, at]));
        out
    })
}

fn transfer_canonical(t: Option<&Jv>) -> S<U16> {
    let g = |k: &str| dot(t, k);
    let mut out = u16s("space-founder-transfer|");
    out.extend(join(vec![tpl(g("space_id")?.as_ref()), tpl(g("old_founder_id")?.as_ref()), tpl(g("new_founder_id")?.as_ref()), tpl(g("transferred_at")?.as_ref())]));
    Ok(out)
}

fn matrix_canonical(gr: Option<&Jv>) -> S<U16> {
    let g = |k: &str| dot(gr, k);
    let issuer = g("issuer_id")?;
    let (s, f, at, mx) = (tpl(g("space_id")?.as_ref()), tpl(g("founder_id")?.as_ref()), tpl(g("updated_at")?.as_ref()), tpl(g("matrix")?.as_ref()));
    Ok(if truthy(issuer.as_ref()) {
        let mut out = u16s("space-role-matrix-d|");
        out.extend(join(vec![s, f, tpl(issuer.as_ref()), at, mx]));
        out
    } else {
        let mut out = u16s("space-role-matrix|");
        out.extend(join(vec![s, f, at, mx]));
        out
    })
}

/// `normalizeAdminFlags(admin)`: the known admin rights in fixed order.
fn normalize_admin(admin: Option<&Jv>) -> Vec<U16> {
    match admin {
        Some(Jv::Arr(a)) => ROLE_MATRIX_ADMIN_FLAGS.iter().filter(|f| a.iter().any(|x| x.is_str(f))).map(|f| u16s(f)).collect(),
        _ => Vec::new(),
    }
}

/// `roleMatrixAdminFlags(matrix)`: what a canonical `{roles, admin}` string carries.
fn admin_flags(matrix: Option<&Jv>) -> Vec<U16> {
    let Some(Jv::Str(s)) = matrix else { return Vec::new() };
    if s.first() != Some(&u16::from(b'{')) || s.len() > 2_000_000 {
        return Vec::new();
    }
    match Jv::parse(&crate::jsv::jv::lossy(s)) {
        Some(p @ Jv::Obj(_)) => normalize_admin(p.get("admin")),
        _ => Vec::new(),
    }
}

/// `canonicalRoleMatrix(customRoles, {admin})`: `None` = no matrix.
fn canonical_role_matrix(custom: Option<&Jv>, admin: Option<&Jv>) -> S<Option<U16>> {
    let admin = normalize_admin(admin);
    let frame = |rows: Jv| -> U16 {
        if admin.is_empty() {
            u16s(&rows.text())
        } else {
            let mut o = Jv::obj();
            o.set("roles", rows);
            o.set("admin", texts(admin.clone()));
            u16s(&Jv::Obj(o).text())
        }
    };
    let list = match custom {
        None | Some(Jv::Null) => return Ok(Some(frame(Jv::Arr(vec![])))),
        Some(Jv::Arr(a)) => a,
        Some(_) => return Ok(None),
    };
    if list.len() > MAX_ROLE_MATRIX_ENTRIES {
        return Ok(None);
    }
    let mut rows: Vec<(U16, U16, U16, U16, Vec<U16>)> = Vec::new();
    for raw in list {
        if !raw.truthy() || !matches!(raw, Jv::Obj(_) | Jv::Arr(_)) {
            return Ok(None);
        }
        let perms = js::or(raw.get("permissions"), Jv::Obj(Jv::obj()));
        let bit = |k: &str| -> Result<char, CoreError> { Ok(if same(pjs::index(Some(&perms), k)?.as_ref(), Some(&Jv::Bool(true))) { '1' } else { '0' }) };
        let mut bits = String::new();
        for k in ROLE_MATRIX_PERMISSION_FLAGS {
            bits.push(bit(k)?);
        }
        let (fixed, more) = bits.split_at(ROLE_MATRIX_FIXED_FLAG_COUNT);
        let flags = format!("{fixed}{}", more.trim_end_matches('0'));
        let sections = match pjs::index(Some(&perms), "visibleSettingsSections")? {
            Some(Jv::Arr(s)) => {
                let mut v = uniq(s.iter().filter_map(|x| x.as_str().map(<[u16]>::to_vec)).collect());
                v.sort();
                v
            }
            _ => Vec::new(),
        };
        let field = |k: &str| match raw.get(k) {
            Some(Jv::Str(s)) => s.clone(),
            _ => Vec::new(),
        };
        rows.push((field("id"), field("name"), field("color"), u16s(&flags), sections));
    }
    rows.sort_by(|a, b| {
        let key = |r: &(U16, U16, U16, U16, Vec<U16>)| {
            let mut k = r.0.clone();
            k.push(0);
            k.extend(&r.1);
            k
        };
        key(a).cmp(&key(b))
    });
    let rows = Jv::Arr(rows.into_iter().map(|(i, n, c, f, s)| Jv::Arr(vec![Jv::Str(i), Jv::Str(n), Jv::Str(c), Jv::Str(f), texts(s)])).collect());
    Ok(Some(frame(rows)))
}

/// `canonicalLike(customRoles, matrix)`.
fn canonical_like(custom: Option<&Jv>, matrix: Option<&Jv>) -> S<Option<U16>> {
    canonical_role_matrix(custom, Some(&texts(admin_flags(matrix))))
}

/// `roleMatrixAdminAllows(space, flag)`: from the CURRENT founder's matrix only.
fn admin_allows(space: Option<&Jv>, flag: Option<&Jv>) -> S<bool> {
    let g = opt(space, "roleMatrix")?;
    if !truthy(g.as_ref()) || !truthy(dot(space, "founderId")?.as_ref()) || !same(dot(g.as_ref(), "founder_id")?.as_ref(), dot(space, "founderId")?.as_ref()) {
        return Ok(false);
    }
    let flags = admin_flags(dot(g.as_ref(), "matrix")?.as_ref());
    Ok(flag.and_then(Jv::as_str).is_some_and(|f| flags.iter().any(|x| x.as_slice() == f)))
}

/// `founderOnlyRights(customRoles, matrix)` as `role:<name>:<flag>`, `admin:<flag>`.
fn founder_only_rights(custom: Option<&Jv>, matrix: Option<&Jv>) -> S<Vec<U16>> {
    let mut out: Vec<U16> = Vec::new();
    if let Some(Jv::Arr(list)) = custom {
        for raw in list.iter().take(MAX_ROLE_MATRIX_ENTRIES) {
            if !raw.truthy() || !matches!(raw, Jv::Obj(_) | Jv::Arr(_)) {
                continue;
            }
            let Some(Jv::Str(name)) = raw.get("name") else { continue };
            let perms = js::or(raw.get("permissions"), Jv::Obj(Jv::obj()));
            for f in ROLE_MATRIX_FOUNDER_ONLY_FLAGS {
                if same(pjs::index(Some(&perms), f)?.as_ref(), Some(&Jv::Bool(true))) {
                    let mut k = u16s("role:");
                    k.extend(name);
                    k.extend(u16s(&format!(":{f}")));
                    if !out.contains(&k) {
                        out.push(k);
                    }
                }
            }
        }
    }
    for f in admin_flags(matrix) {
        let mut k = u16s("admin:");
        k.extend(f);
        if !out.contains(&k) {
            out.push(k);
        }
    }
    Ok(out)
}

/// `roleMatrixAddsFounderOnly(incoming, base)`.
fn adds_founder_only(incoming: Option<&Jv>, base: Option<&Jv>) -> S<bool> {
    let have = if truthy(base) { founder_only_rights(dot(base, "customRoles")?.as_ref(), dot(base, "matrix")?.as_ref())? } else { Vec::new() };
    let inc = founder_only_rights(dot(incoming, "customRoles")?.as_ref(), dot(incoming, "matrix")?.as_ref())?;
    Ok(inc.iter().any(|r| !have.contains(r)))
}

/// `founderOnlyRoleNames(space)`, sorted.
fn founder_only_names(space: Option<&Jv>) -> S<Vec<U16>> {
    let mut out: Vec<U16> = Vec::new();
    if let Some(Jv::Arr(list)) = opt(space, "customRoles")? {
        for raw in list.iter().take(MAX_ROLE_MATRIX_ENTRIES) {
            if !raw.truthy() || !matches!(raw, Jv::Obj(_) | Jv::Arr(_)) {
                continue;
            }
            let Some(Jv::Str(name)) = raw.get("name") else { continue };
            if name.is_empty() || BUILTIN_ROLE_NAMES.iter().any(|b| name.as_slice() == u16s(b).as_slice()) {
                continue;
            }
            let perms = js::or(raw.get("permissions"), Jv::Obj(Jv::obj()));
            let mut hit = false;
            for f in ROLE_MATRIX_FOUNDER_ONLY_FLAGS {
                hit |= same(pjs::index(Some(&perms), f)?.as_ref(), Some(&Jv::Bool(true)));
            }
            if hit && !out.contains(name) {
                out.push(name.clone());
            }
        }
    }
    if truthy(space) {
        let mut any = false;
        for f in ROLE_MATRIX_ADMIN_FLAGS {
            any |= admin_allows(space, Some(&js::s(f)))?;
        }
        if any && !out.contains(&u16s("admin")) {
            out.push(u16s("admin"));
        }
    }
    out.sort();
    Ok(out)
}

/// `roleMatrixIsCurrent(space)`: no crypto — does the stored grant fit?
fn matrix_is_current(space: Option<&Jv>) -> S<bool> {
    let g = opt(space, "roleMatrix")?;
    if !truthy(g.as_ref()) || !matches!(dot(g.as_ref(), "matrix")?, Some(Jv::Str(_))) {
        return Ok(false);
    }
    if !truthy(dot(space, "founderId")?.as_ref()) || !same(dot(g.as_ref(), "founder_id")?.as_ref(), dot(space, "founderId")?.as_ref()) {
        return Ok(false);
    }
    let mx = dot(g.as_ref(), "matrix")?;
    let custom = dot(space, "customRoles")?;
    match canonical_like(custom.as_ref(), mx.as_ref())? {
        Some(c) if mx.as_ref().and_then(Jv::as_str) == Some(c.as_slice()) => {}
        _ => return Ok(false),
    }
    if truthy(dot(g.as_ref(), "issuer_id")?.as_ref()) {
        let mut inc = Jv::obj();
        inc.set("customRoles", custom.unwrap_or(Jv::Null));
        inc.set("matrix", mx.unwrap_or(Jv::Null));
        if adds_founder_only(Some(&Jv::Obj(inc)), None)? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// `roleGrantCarriesFounderOnly(roles, founderOnlyRoles)`.
fn carries_founder_only(roles: Option<&Jv>, founder_only: Option<&Jv>) -> S<bool> {
    let Some(Jv::Arr(roles)) = roles else { return Ok(false) };
    if !truthy(opt(founder_only, "length")?.as_ref()) {
        return Ok(false);
    }
    let fo = founder_only.unwrap();
    for r in roles {
        if matches!(r, Jv::Str(_)) && members::includes(fo, Some(r))? {
            return Ok(true);
        }
    }
    Ok(false)
}

// ── delegations ─────────────────────────────────────────────────────────────

/// `delegationCapsAt(delegations, id, at)`: the newest issued by `at`, if not expired.
pub(super) fn caps_at(list: Option<&Jv>, who: Option<&Jv>, at: Option<&Jv>) -> S<Vec<Jv>> {
    let Some(list) = list else { return Err(Stop::Err(type_err())) };
    let at_n = pjs::number(at);
    let mut best: Option<Jv> = None;
    for d in members::iterate(list)? {
        if !same(dot(Some(&d), "delegate_device_id")?.as_ref(), who) {
            continue;
        }
        let issued = pjs::number(dot(Some(&d), "issued_at")?.as_ref());
        if issued > at_n {
            continue;
        }
        let better = match &best {
            None => true,
            Some(b) => issued > pjs::number(dot(Some(b), "issued_at")?.as_ref()),
        };
        if better {
            best = Some(d);
        }
    }
    let Some(best) = best else { return Ok(Vec::new()) };
    if at_n >= pjs::number(dot(Some(&best), "expires_at")?.as_ref()) {
        return Ok(Vec::new());
    }
    match dot(Some(&best), "capabilities")? {
        Some(Jv::Arr(c)) => Ok(c),
        _ => Ok(Vec::new()),
    }
}

fn allows_at(list: &[Jv], who: Option<&Jv>, at: f64, cap: &str) -> S<bool> {
    let caps = caps_at(Some(&Jv::Arr(list.to_vec())), who, Some(&Jv::Num(at)))?;
    Ok(caps.iter().any(|c| c.is_str(cap)))
}

/// `verifyRoleDelegation(delegation, expected)`: form, then the chain.
fn verify_delegation(r: &mut Run, d: Option<&Jv>, space: Option<&Jv>, founder: Option<&Jv>, delegate: Option<&Jv>) -> S<bool> {
    let Some(d) = d.filter(|d| d.truthy()) else { return Ok(false) };
    let g = |k: &str| dot(Some(d), k);
    if !same(g("v")?.as_ref(), Some(&Jv::Num(1.0))) || !same(g("space_id")?.as_ref(), space) || !same(g("founder_id")?.as_ref(), founder) {
        return Ok(false);
    }
    let Some(who) = nonempty(g("delegate_device_id")?.as_ref()) else { return Ok(false) };
    if truthy(delegate) && !same(Some(&Jv::Str(who.clone())), delegate) {
        return Ok(false);
    }
    if same(Some(&Jv::Str(who)), g("founder_id")?.as_ref()) {
        return Ok(false);
    }
    if !matches!(g("capabilities")?, Some(Jv::Arr(_))) || finite(g("issued_at")?.as_ref()).is_none() || finite(g("expires_at")?.as_ref()).is_none() {
        return Ok(false);
    }
    let payload = delegation_canonical(Some(d))?;
    Ok(r.chain(g("founder_id")?.as_ref(), g("founder_identity_public_key_jwk")?, g("founder_account_key_jwk")?, g("founder_account_key_cert")?, &payload, g("account_signature")?))
}

/// `mergeRoleDelegations(spaceId, founderId, local, incoming)`.
fn merge_delegations(r: &mut Run, space: Option<&Jv>, founder: Option<&Jv>, local: Option<&Jv>, incoming: Option<&Jv>) -> S<Vec<Jv>> {
    // Step 1, no crypto: the newest well-formed candidate per delegate.
    let mut cand: Vec<(U16, Jv)> = Vec::new();
    let mut collect = |raw: Option<&Jv>| -> S<()> {
        let Some(Jv::Arr(list)) = raw else { return Ok(()) };
        for d in list {
            if !d.truthy() || !matches!(d, Jv::Obj(_) | Jv::Arr(_)) {
                continue;
            }
            let Some(who) = nonempty(d.get("delegate_device_id")) else { continue };
            let Some(at) = finite(d.get("issued_at")) else { continue };
            match cand.iter_mut().find(|(k, _)| *k == who) {
                None => cand.push((who, d.clone())),
                Some((_, prev)) => {
                    if at > pjs::number(prev.get("issued_at")) {
                        *prev = d.clone();
                    }
                }
            }
        }
        Ok(())
    };
    collect(local)?;
    // 3510ce: what we already keep (same delegate, same issue time) is not new.
    let mut kept: Vec<U16> = Vec::new();
    if let Some(Jv::Arr(list)) = local {
        for d in list.iter().filter(|d| d.truthy() && matches!(d, Jv::Obj(_) | Jv::Arr(_))) {
            kept.push(kept_key(d)?);
        }
    }
    collect(incoming)?;
    let revoked = |d: &Jv| matches!(d.get("capabilities"), Some(Jv::Arr(a)) if a.is_empty());
    let mut capped: Vec<Jv> = cand.into_iter().map(|(_, d)| d).collect();
    capped.sort_by(|a, b| {
        let (ar, br) = (if revoked(a) { 0 } else { 1 }, if revoked(b) { 0 } else { 1 });
        ar.cmp(&br).then_with(|| pjs::number(b.get("issued_at")).partial_cmp(&pjs::number(a.get("issued_at"))).unwrap_or(std::cmp::Ordering::Equal))
    });
    capped.truncate(MAX_ROLE_DELEGATIONS);
    // Step 2: the capped set, checked.
    let mut verified = Vec::new();
    for d in capped {
        let is_new = !kept.contains(&kept_key(&d)?);
        if is_new && !revoked(&d) && r.retired(&d) {
            continue;
        }
        if verify_delegation(r, Some(&d), space, founder, None)? {
            verified.push(d);
        }
    }
    verified.sort_by(|a, b| pjs::number(b.get("issued_at")).partial_cmp(&pjs::number(a.get("issued_at"))).unwrap_or(std::cmp::Ordering::Equal));
    Ok(verified)
}

/// `${d.delegate_device_id}|${d.issued_at}`.
fn kept_key(d: &Jv) -> S<U16> {
    Ok(join(vec![tpl(dot(Some(d), "delegate_device_id")?.as_ref()), tpl(dot(Some(d), "issued_at")?.as_ref())]))
}

/// `entitledRoleManagers(args)`: admins, founders and holders of a custom
/// role with `manageRoles` (never one named like a built-in role, 863f).
fn entitled(args: Option<&Jv>) -> S<Vec<U16>> {
    let g = |k: &str| dot(args, k);
    let custom = members::or_empty(g("customRoles")?.as_ref())?;
    let mut safe = Vec::new();
    for cr in custom {
        if let Some(Jv::Str(n)) = opt(Some(&cr), "name")? {
            if !BUILTIN_ROLE_NAMES.iter().any(|b| n.as_slice() == u16s(b).as_slice()) {
                safe.push(cr);
            }
        }
    }
    let founder = g("founderId")?;
    let mut out: Vec<U16> = Vec::new();
    for m in members::or_empty(g("members")?.as_ref())? {
        let id = opt(Some(&m), "deviceId")?;
        if !truthy(id.as_ref()) || same(id.as_ref(), founder.as_ref()) {
            continue;
        }
        let mut roles: Vec<Jv> = vec![];
        if let Some(r) = dot(Some(&m), "role")? {
            roles.push(r);
        }
        if let Some(rs) = opt(Some(&m), "roles")?.filter(|v| !matches!(v, Jv::Null)) {
            roles.extend(members::iterate(&rs)?);
        }
        let roles: Vec<Jv> = roles.into_iter().filter(Jv::truthy).collect();
        let id_text = tpl(id.as_ref());
        if roles.iter().any(|r| r.is_str("admin") || r.is_str("founder")) {
            out.push(id_text);
            continue;
        }
        let mut via = false;
        for r in &roles {
            for cr in &safe {
                if same(opt(Some(cr), "name")?.as_ref(), Some(r)) && same(opt(opt(Some(cr), "permissions")?.as_ref(), "manageRoles")?.as_ref(), Some(&Jv::Bool(true))) {
                    via = true;
                }
            }
        }
        if via {
            out.push(id_text);
        }
    }
    let mut out = uniq(out);
    out.sort();
    Ok(out)
}

/// `planDelegationChanges(args)`: whom to issue (or renew) and whom to revoke.
fn plan(args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let dels = g("delegations")?.unwrap_or(Jv::Arr(vec![]));
    let now = g("now")?;
    let now_n = pjs::number(now.as_ref());
    let mut desired: Vec<(Jv, Vec<U16>)> = Vec::new();
    let mut want = |ids: Option<Jv>, cap: &str| -> S<()> {
        for id in members::or_empty(ids.as_ref())? {
            if !id.truthy() {
                continue;
            }
            let entry = match desired.iter_mut().position(|(k, _)| k.strict_eq(&id)) {
                Some(i) => &mut desired[i].1,
                None => {
                    desired.push((id, Vec::new()));
                    &mut desired.last_mut().unwrap().1
                }
            };
            if !entry.contains(&u16s(cap)) {
                entry.push(u16s(cap));
            }
        }
        Ok(())
    };
    want(g("entitledDeviceIds")?, CAP_ASSIGN_ROLES)?;
    want(g("roomRightsDeviceIds")?, CAP_ASSIGN_ROOM_RIGHTS)?;
    let sorted_texts = |v: &[Jv]| {
        let mut t: Vec<U16> = v.iter().map(|x| tpl(Some(x))).collect();
        t.sort();
        t
    };
    let mut issue: Vec<Jv> = Vec::new();
    let mut caps_out = Jv::obj();
    let list = members::iterate(&dels)?;
    for (id, caps) in &desired {
        let mut wanted = caps.clone();
        wanted.sort();
        caps_out.set(&crate::jsv::jv::lossy(&tpl(Some(id))), texts(wanted.clone()));
        let current = caps_at(Some(&dels), Some(id), now.as_ref())?;
        if !(current.len() == wanted.len() && sorted_texts(&current) == wanted) {
            issue.push(id.clone());
            continue;
        }
        let mut newest: Option<&Jv> = None;
        for d in &list {
            if !same(dot(Some(d), "delegate_device_id")?.as_ref(), Some(id)) {
                continue;
            }
            if newest.is_none_or(|n| pjs::number(n.get("issued_at")) < pjs::number(d.get("issued_at"))) {
                newest = Some(d);
            }
        }
        if let Some(n) = newest {
            if pjs::number(n.get("expires_at")) - now_n <= DELEGATION_RENEW_BEFORE_MS {
                issue.push(id.clone());
            }
        }
    }
    let mut revoke: Vec<Jv> = Vec::new();
    let mut seen: Vec<Jv> = Vec::new();
    for d in &list {
        let id = dot(Some(d), "delegate_device_id")?.unwrap_or(Jv::Null);
        if seen.iter().any(|s| s.strict_eq(&id)) || desired.iter().any(|(k, _)| k.strict_eq(&id)) {
            continue;
        }
        seen.push(id.clone());
        if !caps_at(Some(&dels), Some(&id), now.as_ref())?.is_empty() {
            revoke.push(id);
        }
    }
    let sort_ids = |mut v: Vec<Jv>| {
        v.sort_by_key(|x| tpl(Some(x)));
        Jv::Arr(v)
    };
    let mut o = Jv::obj();
    o.set("issue", sort_ids(issue));
    o.set("revoke", sort_ids(revoke));
    o.set("capabilities", Jv::Obj(caps_out));
    Ok(Jv::Obj(o))
}

// ── role grants ─────────────────────────────────────────────────────────────

/// What a grant or matrix check expects.
struct Expected {
    space: Option<Jv>,
    founder: Option<Jv>,
    target: Option<Jv>,
    known: Vec<Jv>,
    now: f64,
    grandfathered: bool,
    founder_only: Option<Jv>,
}

impl Expected {
    fn of(r: &Run, ex: Option<&Jv>) -> S<Expected> {
        let g = |k: &str| dot(ex, k);
        Ok(Expected {
            space: g("spaceId")?,
            founder: g("founderId")?,
            target: g("targetDeviceId")?,
            known: members::or_empty(g("knownDelegations")?.as_ref())?,
            now: match g("now")? {
                Some(Jv::Num(n)) => n,
                _ => r.at,
            },
            grandfathered: truthy(g("grandfathered")?.as_ref()),
            founder_only: g("founderOnlyRoles")?,
        })
    }
}

/// The delegate path shared by the grant and the matrix check: the inline
/// delegation from the expected founder for this issuer, its rights at the
/// record's stamp and — for a new record — also now.
fn delegate_path(r: &mut Run, rec: &Jv, issuer: &Jv, stamp: f64, e: &Expected) -> S<bool> {
    delegate_path_for(r, rec, issuer, stamp, e, CAP_ASSIGN_ROLES)
}

/// The delegate path for another part's signed record (the download seal and
/// entitlement, 4015b): `ex` gives the house, the founder, the known
/// delegations and whether the record is kept already; `now` the moment.
pub(super) fn delegate_holds(r: &mut Run, rec: &Jv, issuer: &Jv, stamp: f64, ex: Option<&Jv>, now: f64, cap: &str) -> S<bool> {
    let g = |k: &str| dot(ex, k);
    let e = Expected {
        space: g("spaceId")?,
        founder: g("founderId")?,
        target: None,
        known: members::or_empty(g("knownDelegations")?.as_ref())?,
        now,
        grandfathered: truthy(g("grandfathered")?.as_ref()),
        founder_only: None,
    };
    delegate_path_for(r, rec, issuer, stamp, &e, cap)
}

fn delegate_path_for(r: &mut Run, rec: &Jv, issuer: &Jv, stamp: f64, e: &Expected, cap: &str) -> S<bool> {
    let inline = dot(Some(rec), "delegation")?;
    if !verify_delegation(r, inline.as_ref(), e.space.as_ref(), e.founder.as_ref(), Some(issuer))? {
        return Ok(false);
    }
    let mut pool = vec![inline.unwrap_or(Jv::Null)];
    pool.extend(e.known.iter().cloned());
    if !allows_at(&pool, Some(issuer), stamp, cap)? {
        return Ok(false);
    }
    if !e.grandfathered && !allows_at(&pool, Some(issuer), e.now, cap)? {
        return Ok(false);
    }
    Ok(true)
}

/// `verifyRoleGrant(grant, {spaceId, founderId, targetDeviceId, now})` for
/// another part's check (the house removal, 4011c).
pub(super) fn verify_grant_for(r: &mut Run, gr: Option<&Jv>, space: Option<Jv>, founder: Option<Jv>, target: Option<Jv>, now: f64) -> S<bool> {
    let e = Expected { space, founder, target, known: Vec::new(), now, grandfathered: false, founder_only: None };
    verify_grant(r, gr, &e)
}

/// `verifyRoleGrant(grant, expected)`.
fn verify_grant(r: &mut Run, gr: Option<&Jv>, e: &Expected) -> S<bool> {
    let Some(gr) = gr.filter(|g| g.truthy()) else { return Ok(false) };
    let g = |k: &str| dot(Some(gr), k);
    if !same(g("v")?.as_ref(), Some(&Jv::Num(1.0))) || !same(g("space_id")?.as_ref(), e.space.as_ref()) || !same(g("founder_id")?.as_ref(), e.founder.as_ref()) {
        return Ok(false);
    }
    if truthy(e.target.as_ref()) && !same(g("target_device_id")?.as_ref(), e.target.as_ref()) {
        return Ok(false);
    }
    if nonempty(g("target_device_id")?.as_ref()).is_none() || !matches!(g("roles")?, Some(Jv::Arr(_))) {
        return Ok(false);
    }
    let Some(at) = finite(g("granted_at")?.as_ref()) else { return Ok(false) };
    if at > e.now + FUTURE_TOLERANCE_MS {
        return Ok(false);
    }
    let issuer = nonempty(g("issuer_id")?.as_ref()).map(Jv::Str);
    if let Some(issuer) = &issuer {
        if same(Some(issuer), g("founder_id")?.as_ref()) {
            return Ok(false);
        }
        if !delegate_path(r, gr, issuer, at, e)? {
            return Ok(false);
        }
        if !e.grandfathered && carries_founder_only(g("roles")?.as_ref(), e.founder_only.as_ref())? {
            return Ok(false);
        }
    }
    let payload = grant_canonical(Some(gr))?;
    let sender = issuer.or(g("founder_id")?);
    Ok(r.chain(sender.as_ref(), g("founder_identity_public_key_jwk")?, g("founder_account_key_jwk")?, g("founder_account_key_cert")?, &payload, g("account_signature")?))
}

/// `sanitizeGrantRoles(roles)`: deduplicated, no empty, no `founder`.
fn sanitize_roles(roles: Option<&Jv>) -> S<Vec<Jv>> {
    let mut out: Vec<Jv> = Vec::new();
    for r in members::or_empty(roles)? {
        if !r.truthy() || r.is_str("founder") || out.iter().any(|x| x.strict_eq(&r)) {
            continue;
        }
        out.push(r);
    }
    Ok(out)
}

/// `computeBestGrants(...)`: the newest valid grant per device id.
#[allow(clippy::too_many_arguments)]
fn best_grants(r: &mut Run, space: Option<&Jv>, founder: Option<&Jv>, local: Option<&Jv>, incoming: Option<&Jv>, known: Option<&Jv>, at: f64, fo: Option<&Jv>) -> S<Vec<(Jv, Jv)>> {
    let mut best: Vec<(Jv, Jv)> = Vec::new();
    let known = members::or_empty(known)?;
    for (list, grandfathered) in [(local, true), (incoming, false)] {
        for m in members::or_empty(list)? {
            let id = dot(Some(&m), "deviceId")?.unwrap_or(Jv::Null);
            let Some(grant) = dot(Some(&m), "roleGrant")?.filter(|g| g.truthy()) else { continue };
            if let Some((_, cur)) = best.iter().find(|(k, _)| k.strict_eq(&id)) {
                let newer = matches!(grant.get("granted_at"), Some(Jv::Num(n)) if *n > pjs::number(cur.get("granted_at")));
                if !newer {
                    continue;
                }
            }
            if !grandfathered && r.retired(&grant) {
                continue;
            }
            let e = Expected { space: space.cloned(), founder: founder.cloned(), target: Some(id.clone()), known: known.clone(), now: at, grandfathered, founder_only: fo.cloned() };
            if !verify_grant(r, Some(&grant), &e)? {
                continue;
            }
            match best.iter_mut().find(|(k, _)| k.strict_eq(&id)) {
                Some(slot) => slot.1 = grant,
                None => best.push((id, grant)),
            }
        }
    }
    Ok(best)
}

/// `{...m, role, roles, roleGrant}` — `roleGrant: undefined` leaves the member.
fn with_roles(m: &Jv, role: Jv, roles: Jv, grant: Option<Jv>) -> Jv {
    let mut o = m.spread();
    o.set("role", role);
    o.set("roles", roles);
    match grant {
        Some(g) => o.set("roleGrant", g),
        None => {
            o.remove("roleGrant");
        }
    }
    Jv::Obj(o)
}

/// `applyRosterRoles(mergedMembers, args)` (runs after the roster merge).
fn roster_roles(list: Option<&Jv>, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let founder = g("founderId")?;
    let old = g("oldFounderId")?;
    let best = entries_of(g("bestGrants")?.as_ref())?;
    let local = entries_of(g("localById")?.as_ref())?;
    let between: Vec<Jv> = members::or_empty(g("formerFounderIds")?.as_ref())?;
    let mut out = Vec::new();
    for m in members::elements(list)?.clone() {
        let id = dot(Some(&m), "deviceId")?;
        if same(id.as_ref(), founder.as_ref()) {
            // 5957: the founder keeps `founder` first, plus the roles of a
            // grant the founder signed for itself (a role added in the role
            // manager, e.g. „Helfer"); without it every receiver pinned the
            // founder to `founder` alone, and a report to that role never
            // went to the founder. A delegate's grant never touches the founder.
            let own = map_get(&best, id.as_ref()).filter(|g| {
                let issuer = g.get("issuer_id");
                !truthy(issuer) || same(issuer, founder.as_ref())
            });
            let mut eff = vec![js::s("founder")];
            if let Some(grant) = own {
                eff.extend(sanitize_roles(dot(Some(grant), "roles")?.as_ref())?.into_iter().filter(|r| !r.is_str("guest")));
            }
            // The grant stays on the member even when it names no further
            // role: a later removal travels only on it (the newest grant wins).
            out.push(with_roles(&m, js::s("founder"), Jv::Arr(eff), own.cloned()));
            continue;
        }
        let passed = id.as_ref().is_some_and(|i| between.iter().any(|b| b.strict_eq(i))) && map_get(&best, id.as_ref()).is_none();
        if (truthy(old.as_ref()) && same(id.as_ref(), old.as_ref())) || passed {
            out.push(with_roles(&m, js::s("admin"), Jv::Arr(vec![js::s("admin")]), None));
            continue;
        }
        if let Some(grant) = map_get(&best, id.as_ref()) {
            let roles = sanitize_roles(dot(Some(grant), "roles")?.as_ref())?;
            let eff = if roles.is_empty() { vec![js::s("guest")] } else { roles };
            let primary = super::store::primary_role(&eff);
            out.push(with_roles(&m, primary, Jv::Arr(eff), Some(grant.clone())));
            continue;
        }
        let local_roles: Vec<Jv> = match map_get(&local, id.as_ref()) {
            // `.filter` of what `memberRoleList` gave: only a list has one.
            Some(l) => members::elements(Some(&members::role_list(l)?))?.iter().filter(|r| !r.is_str("founder")).cloned().collect(),
            None => Vec::new(),
        };
        let eff = if local_roles.is_empty() { vec![js::s("guest")] } else { local_roles };
        let primary = super::store::primary_role(&eff);
        out.push(with_roles(&m, primary, Jv::Arr(eff), None));
    }
    Ok(Jv::Arr(out))
}

/// `monotonicFounderLastSeen(local, incoming)`: the later stamp wins.
fn last_seen(r: &mut Run, local: Option<Jv>, incoming: Option<Jv>) -> S<Option<Jv>> {
    if !truthy(incoming.as_ref()) {
        return Ok(local);
    }
    if !truthy(local.as_ref()) {
        return Ok(incoming);
    }
    let ti = r.ask.parse_of(incoming.as_ref());
    let tl = r.ask.parse_of(local.as_ref());
    if r.ask.needs() {
        return Err(Stop::Wait);
    }
    Ok(match (ti, tl) {
        (None, _) => local,
        (_, None) => incoming,
        (Some(i), Some(l)) => {
            if i >= l {
                incoming
            } else {
                local
            }
        }
    })
}

// ── hand-overs ──────────────────────────────────────────────────────────────

/// `verifyFounderTransfer(transfer, expected, approvalKeys)`: our approval
/// first, then the leaving founder's chain.
fn verify_transfer(r: &mut Run, t: Option<&Jv>, space: Option<&Jv>, current: Option<&Jv>, next: Option<&Jv>, keys: Option<&Jv>) -> S<bool> {
    let Some(t) = t.filter(|t| t.truthy()) else { return Ok(false) };
    let g = |k: &str| dot(Some(t), k);
    if !same(g("v")?.as_ref(), Some(&Jv::Num(1.0))) || !same(g("space_id")?.as_ref(), space) || !same(g("old_founder_id")?.as_ref(), current) || !same(g("new_founder_id")?.as_ref(), next) {
        return Ok(false);
    }
    if finite(g("transferred_at")?.as_ref()).is_none() {
        return Ok(false);
    }
    let approval = g("approval")?;
    if !approval.as_ref().is_some_and(|a| a.truthy() && matches!(a, Jv::Obj(_) | Jv::Arr(_))) {
        return Ok(false);
    }
    if !r.check("approval", vec![arg_text(approval.as_ref()), arg_text(Some(t)), arg_text(keys)]) {
        return Ok(false);
    }
    let payload = transfer_canonical(Some(t))?;
    Ok(r.chain(g("old_founder_id")?.as_ref(), g("old_founder_identity_public_key_jwk")?, g("old_founder_account_key_jwk")?, g("old_founder_account_key_cert")?, &payload, g("account_signature")?))
}

/// `transferIsNewer(incoming, localTransfer, spaceId)`.
fn transfer_is_newer(inc: Option<&Jv>, loc: Option<&Jv>, space: Option<&Jv>) -> S<bool> {
    if !truthy(inc) {
        return Ok(true);
    }
    if !truthy(loc) || !same(dot(loc, "space_id")?.as_ref(), space) {
        return Ok(true);
    }
    let Some(floor) = finite(dot(loc, "transferred_at")?.as_ref()) else { return Ok(true) };
    Ok(matches!(dot(inc, "transferred_at")?, Some(Jv::Num(n)) if n > floor))
}

/// `isWellFormedTransfer(t, spaceId)`.
fn well_formed(t: &Jv, space: Option<&Jv>) -> bool {
    t.truthy()
        && matches!(t, Jv::Obj(_) | Jv::Arr(_))
        && same(t.get("v"), Some(&Jv::Num(1.0)))
        && same(t.get("space_id"), space)
        && nonempty(t.get("old_founder_id")).is_some()
        && nonempty(t.get("new_founder_id")).is_some()
        && finite(t.get("transferred_at")).is_some()
        && nonempty(t.get("account_signature")).is_some()
}

/// `appendFounderTransferChain(chain, links, spaceId)`: once each, oldest first,
/// the newest [`MAX_FOUNDER_TRANSFER_CHAIN`].
pub(super) fn append_chain(chain: Option<&Jv>, links: &[Option<Jv>], space: Option<&Jv>) -> S<Vec<Jv>> {
    let mut seen: Vec<U16> = Vec::new();
    let mut out: Vec<Jv> = Vec::new();
    let mut add = |t: &Jv| -> S<()> {
        if !well_formed(t, space) {
            return Ok(());
        }
        let mut k = transfer_canonical(Some(t))?;
        k.push(u16::from(b'|'));
        k.extend(tpl(t.get("account_signature")));
        if seen.contains(&k) {
            return Ok(());
        }
        seen.push(k);
        out.push(t.clone());
        Ok(())
    };
    if let Some(Jv::Arr(c)) = chain {
        for t in c {
            add(t)?;
        }
    }
    for t in links.iter().flatten() {
        add(t)?;
    }
    out.sort_by(|a, b| pjs::number(a.get("transferred_at")).partial_cmp(&pjs::number(b.get("transferred_at"))).unwrap_or(std::cmp::Ordering::Equal));
    let skip = out.len().saturating_sub(MAX_FOUNDER_TRANSFER_CHAIN);
    Ok(out.split_off(skip))
}

/// `walkFounderTransferChain(...)`: the last founder reached with verified links.
fn walk(r: &mut Run, space: Option<&Jv>, start: Jv, links: &[Jv], floor: Option<Jv>, keys: Option<&Jv>) -> S<(Jv, Vec<Jv>)> {
    let mut cur = start;
    let mut last = floor;
    let mut taken = Vec::new();
    for link in links {
        if !transfer_is_newer(Some(link), last.as_ref(), space)? {
            continue;
        }
        if !same(link.get("old_founder_id"), Some(&cur)) {
            if !taken.is_empty() {
                break;
            }
            continue;
        }
        let next = link.get("new_founder_id").cloned();
        if !verify_transfer(r, Some(link), space, Some(&cur), next.as_ref(), keys)? {
            break;
        }
        taken.push(link.clone());
        cur = next.unwrap_or(Jv::Null);
        last = Some(link.clone());
    }
    Ok((cur, taken))
}

/// `newestLocalTransfer(spaceId, localTransfer, localChain)`.
fn newest_local(space: Option<&Jv>, local: Option<&Jv>, chain: Option<&Jv>) -> Option<Jv> {
    let mut best = local.filter(|t| well_formed(t, space)).cloned();
    if let Some(Jv::Arr(c)) = chain {
        for t in c {
            if !well_formed(t, space) {
                continue;
            }
            if best.as_ref().is_none_or(|b| pjs::number(t.get("transferred_at")) > pjs::number(b.get("transferred_at"))) {
                best = Some(t.clone());
            }
        }
    }
    best
}

/// `resolveIncomingFounderId(args)`.
fn resolve_founder(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let space = g("spaceId")?;
    let local = g("localFounderId")?;
    let incoming = g("incomingFounderId")?;
    let keys = g("approvalKeys")?;
    let inc_t = g("incomingTransfer")?;
    let raw: Vec<Jv> = match g("incomingChain")? {
        Some(Jv::Arr(c)) => {
            let skip = c.len().saturating_sub(MAX_FOUNDER_TRANSFER_CHAIN);
            c[skip..].to_vec()
        }
        _ => Vec::new(),
    };
    let chain = append_chain(Some(&Jv::Arr(raw)), &[inc_t.clone()], space.as_ref())?;
    let answer = |founder: Jv, changed: bool, old: Option<Jv>, via: &str, transfers: Option<Vec<Jv>>, former: Option<Vec<Jv>>| {
        let mut o = Jv::obj();
        o.set("founderId", founder);
        o.set("changed", Jv::Bool(changed));
        if let Some(old) = old {
            o.set("oldFounderId", old);
        }
        o.set("via", js::s(via));
        if let Some(t) = transfers {
            o.set("transfers", Jv::Arr(t));
        }
        if let Some(f) = former {
            o.set("formerFounderIds", Jv::Arr(f));
        }
        Jv::Obj(o)
    };
    if !truthy(local.as_ref()) {
        if truthy(incoming.as_ref()) && !chain.is_empty() {
            let start = chain[0].get("old_founder_id").cloned().unwrap_or(Jv::Null);
            let (reached, taken) = walk(r, space.as_ref(), start, &chain, None, keys.as_ref())?;
            if !taken.is_empty() && same(Some(&reached), incoming.as_ref()) {
                return Ok(answer(incoming.unwrap(), true, None, "first-sync", Some(taken), None));
            }
        }
        let changed = truthy(incoming.as_ref());
        return Ok(answer(js::or(incoming.as_ref(), js::s("")), changed, None, "first-sync", None, None));
    }
    let local = local.unwrap();
    if !truthy(incoming.as_ref()) || same(incoming.as_ref(), Some(&local)) {
        return Ok(answer(local, false, None, "unchanged", None, None));
    }
    let floor = newest_local(space.as_ref(), g("localTransfer")?.as_ref(), g("localChain")?.as_ref());
    if !chain.is_empty() {
        let (reached, taken) = walk(r, space.as_ref(), local.clone(), &chain, floor.clone(), keys.as_ref())?;
        if !taken.is_empty() && !same(Some(&reached), Some(&local)) {
            let mut former: Vec<Jv> = Vec::new();
            for f in std::iter::once(local.clone()).chain(taken.iter().skip(1).filter_map(|t| t.get("old_founder_id").cloned())) {
                if !f.strict_eq(&reached) && !former.iter().any(|x| x.strict_eq(&f)) {
                    former.push(f);
                }
            }
            return Ok(answer(reached, true, Some(local), "transfer", Some(taken), Some(former)));
        }
    }
    if !transfer_is_newer(inc_t.as_ref(), floor.as_ref(), space.as_ref())? {
        return Ok(answer(local, false, None, "rejected", None, None));
    }
    if truthy(inc_t.as_ref()) && verify_transfer(r, inc_t.as_ref(), space.as_ref(), Some(&local), incoming.as_ref(), keys.as_ref())? {
        return Ok(answer(incoming.unwrap(), true, Some(local.clone()), "transfer", Some(vec![inc_t.unwrap()]), Some(vec![local])));
    }
    Ok(answer(local, false, None, "rejected", None, None))
}

// ── the role matrix ─────────────────────────────────────────────────────────

/// `verifyRoleMatrixGrant(grant, expected)`.
fn verify_matrix(r: &mut Run, gr: Option<&Jv>, e: &Expected, custom: Option<&Jv>, base: Option<&Jv>) -> S<bool> {
    let Some(gr) = gr.filter(|g| g.truthy()) else { return Ok(false) };
    let g = |k: &str| dot(Some(gr), k);
    if !same(g("v")?.as_ref(), Some(&Jv::Num(1.0))) || !same(g("space_id")?.as_ref(), e.space.as_ref()) {
        return Ok(false);
    }
    if !truthy(e.founder.as_ref()) || !same(g("founder_id")?.as_ref(), e.founder.as_ref()) {
        return Ok(false);
    }
    let mx = g("matrix")?;
    if nonempty(mx.as_ref()).is_none() {
        return Ok(false);
    }
    let Some(at) = finite(g("updated_at")?.as_ref()) else { return Ok(false) };
    match canonical_like(custom, mx.as_ref())? {
        Some(c) if mx.as_ref().and_then(Jv::as_str) == Some(c.as_slice()) => {}
        _ => return Ok(false),
    }
    if at > e.now + FUTURE_TOLERANCE_MS {
        return Ok(false);
    }
    let issuer = nonempty(g("issuer_id")?.as_ref()).map(Jv::Str);
    if let Some(issuer) = &issuer {
        if same(Some(issuer), g("founder_id")?.as_ref()) {
            return Ok(false);
        }
        let mut inc = Jv::obj();
        inc.set("customRoles", custom.cloned().unwrap_or(Jv::Null));
        inc.set("matrix", mx.clone().unwrap_or(Jv::Null));
        if adds_founder_only(Some(&Jv::Obj(inc)), base)? {
            return Ok(false);
        }
        if !delegate_path(r, gr, issuer, at, e)? {
            return Ok(false);
        }
    }
    let payload = matrix_canonical(Some(gr))?;
    let sender = issuer.or(g("founder_id")?);
    Ok(r.chain(sender.as_ref(), g("founder_identity_public_key_jwk")?, g("founder_account_key_jwk")?, g("founder_account_key_cert")?, &payload, g("account_signature")?))
}

/// `resolveRoleMatrixSigner(...)`: the founder signs as himself, a delegate
/// with his delegation valid now, anyone else not.
fn matrix_signer(r: &mut Run, space: Option<&Jv>, founder: Option<&Jv>, dels: Option<&Jv>, me: Option<&Jv>, now: f64) -> S<(bool, Option<Jv>)> {
    signer_with(r, space, founder, dels, me, now, CAP_ASSIGN_ROLES)
}

/// Who may sign with `cap`: the founder as himself, a delegate whose
/// delegation carries it now, anyone else not.
pub(super) fn signer_with(r: &mut Run, space: Option<&Jv>, founder: Option<&Jv>, dels: Option<&Jv>, me: Option<&Jv>, now: f64, cap: &str) -> S<(bool, Option<Jv>)> {
    if !truthy(space) || !truthy(founder) || !truthy(me) {
        return Ok((false, None));
    }
    if same(me, founder) {
        return Ok((true, None));
    }
    let valid = merge_delegations(r, space, founder, dels, Some(&Jv::Arr(vec![])))?;
    if !allows_at(&valid, me, now, cap)? {
        return Ok((false, None));
    }
    match valid.into_iter().find(|d| same(d.get("delegate_device_id"), me)) {
        Some(d) => Ok((true, Some(d))),
        None => Ok((false, None)),
    }
}

/// `resolveIncomingRoleMatrix(args)`: only a newer, valid signed matrix replaces the local one.
fn resolve_matrix(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let space = g("spaceId")?;
    let founder = g("founderId")?;
    let now = match g("now")? {
        Some(Jv::Num(n)) => n,
        _ => r.at,
    };
    let known = members::or_empty(g("knownDelegations")?.as_ref())?;
    let local_list = match g("localCustomRoles")? {
        Some(a @ Jv::Arr(_)) => a,
        _ => Jv::Arr(vec![]),
    };
    let local_grant = g("localGrant")?;
    let exp = |grandfathered: bool| Expected { space: space.clone(), founder: founder.clone(), target: None, known: known.clone(), now, grandfathered, founder_only: None };
    let keep_local = |r: &mut Run| -> S<Jv> {
        let mut base = Jv::obj();
        base.set("customRoles", local_list.clone());
        if let Some(m) = opt(local_grant.as_ref(), "matrix")? {
            base.set("matrix", m);
        }
        let ok = verify_matrix(r, local_grant.as_ref(), &exp(true), Some(&local_list), Some(&Jv::Obj(base)))?;
        let keep_floor = !ok
            && local_grant.as_ref().is_some_and(|f| f.truthy() && same(f.get("v"), Some(&Jv::Num(1.0))) && same(f.get("space_id"), space.as_ref()) && finite(f.get("updated_at")).is_some());
        let mut o = Jv::obj();
        o.set("customRoles", local_list.clone());
        if ok || keep_floor {
            if let Some(lg) = local_grant.clone() {
                o.set("roleMatrix", lg);
            }
        }
        o.set("via", js::s("local"));
        Ok(Jv::Obj(o))
    };
    let incoming = g("incomingGrant")?;
    let inc_at = match incoming.as_ref().filter(|i| i.truthy()).map(|i| dot(Some(i), "updated_at")) {
        Some(Ok(Some(Jv::Num(n)))) => n,
        Some(Err(e)) => return Err(e.into()),
        _ => return keep_local(r),
    };
    let incoming = incoming.unwrap();
    let local_fits = match local_grant.as_ref().filter(|l| l.truthy()) {
        Some(l) => {
            same(l.get("founder_id"), founder.as_ref())
                && matches!(l.get("updated_at"), Some(Jv::Num(_)))
                && canonical_like(Some(&local_list), l.get("matrix"))?.is_some_and(|c| l.get("matrix").and_then(Jv::as_str) == Some(c.as_slice()))
        }
        None => false,
    };
    if local_fits && inc_at <= pjs::number(local_grant.as_ref().unwrap().get("updated_at")) {
        return keep_local(r);
    }
    if let Some(f) = local_grant.as_ref().filter(|f| f.truthy()) {
        if same(f.get("space_id"), space.as_ref()) {
            if let Some(floor) = finite(f.get("updated_at")) {
                if inc_at <= floor {
                    return keep_local(r);
                }
            }
        }
    }
    let inc_list = match g("incomingCustomRoles")? {
        Some(a @ Jv::Arr(_)) => a,
        _ => Jv::Arr(vec![]),
    };
    let local_admin = local_grant.as_ref().filter(|l| l.truthy() && same(l.get("founder_id"), founder.as_ref())).and_then(|l| l.get("matrix").cloned());
    let mut base = Jv::obj();
    base.set("customRoles", local_list.clone());
    if let Some(m) = local_admin {
        base.set("matrix", m);
    }
    if !verify_matrix(r, Some(&incoming), &exp(false), Some(&inc_list), Some(&Jv::Obj(base)))? {
        return keep_local(r);
    }
    if r.retired(&incoming) {
        return keep_local(r);
    }
    let mut o = Jv::obj();
    o.set("customRoles", inc_list);
    o.set("roleMatrix", incoming);
    o.set("via", js::s("incoming"));
    Ok(Jv::Obj(o))
}

// ── the records this device signs ───────────────────────────────────────────

/// `hausIdentity(spaceId)` with `getAccountPublicKeyJwk(identity?.deviceId)`:
/// `None` when either is missing (the functions' first guard).
pub(super) fn signer(r: &mut Run, space: Option<&Jv>) -> S<Option<(Jv, Jv, Jv)>> {
    let s = r.step_text("signer", vec![arg_text(space)])?;
    let (id, pub_key, acct) = (s.get("deviceId").cloned(), s.get("publicKeyJwk").cloned(), s.get("accountKeyJwk").cloned());
    if !s.truthy() || !truthy(acct.as_ref()) || !truthy(pub_key.as_ref()) || !truthy(id.as_ref()) {
        return Ok(None);
    }
    Ok(Some((id.unwrap(), pub_key.unwrap(), acct.unwrap())))
}

/// The certificate the record carries: the sibling persona's, or ensured.
pub(super) fn cert_of(r: &mut Run, sibling: Option<&Jv>, allow_touch: bool, me: &Jv) -> S<Option<Jv>> {
    let c = match sibling {
        Some(p) => p.get("accountKeyCert").cloned().unwrap_or(Jv::Null),
        None => r.step("cert", vec![arg_text(Some(&Jv::Bool(allow_touch))), arg_text(Some(me))])?,
    };
    Ok(c.truthy().then_some(c))
}

pub(super) fn sign(r: &mut Run, canonical: &[u16], me: &Jv) -> S<Option<Jv>> {
    let s = r.step("sign", vec![arg_text(Some(&Jv::Str(canonical.to_vec()))), arg_text(Some(me))])?;
    Ok(s.truthy().then_some(s))
}

pub(super) fn sibling_of(r: &mut Run, space: Option<&Jv>, founder: &Jv) -> S<Option<Jv>> {
    let p = r.step_text("sibling", vec![arg_text(space), arg_text(Some(founder))])?;
    Ok(p.truthy().then_some(p))
}

fn stamp(v: Option<Jv>, at: f64) -> Jv {
    match v {
        Some(n @ Jv::Num(_)) => n,
        _ => Jv::Num(at),
    }
}

/// The record's keys: `v: 1`, the base, the signer's key material, the signature, the extras.
pub(super) fn record(base: Jv, key_prefix: &str, identity: Jv, account: Jv, cert: Jv, sig: Jv, extra: Option<(&str, Jv)>) -> Jv {
    let mut o = Jv::obj();
    o.set("v", Jv::Num(1.0));
    if let Jv::Obj(b) = base {
        for (k, v) in b.iter() {
            o.set(k, v.clone());
        }
    }
    o.set(&format!("{key_prefix}_identity_public_key_jwk"), identity);
    o.set(&format!("{key_prefix}_account_key_jwk"), account);
    o.set(&format!("{key_prefix}_account_key_cert"), cert);
    o.set("account_signature", sig);
    if let Some((k, v)) = extra {
        o.set(k, v);
    }
    Jv::Obj(o)
}

/// `createRoleDelegation(args)` (the founder path, 863f).
fn create_delegation(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let space = g("spaceId")?;
    let Some((me, my_key, acct)) = signer(r, space.as_ref())? else { return Ok(Jv::Null) };
    let delegate = g("delegateDeviceId")?;
    if !truthy(delegate.as_ref()) || same(delegate.as_ref(), Some(&me)) {
        return Ok(Jv::Null);
    }
    let local = r.step("founder", vec![arg_text(space.as_ref())])?;
    let founder = if local.truthy() { local } else { me.clone() };
    let sibling = if !founder.strict_eq(&me) { sibling_of(r, space.as_ref(), &founder)? } else { None };
    if !founder.strict_eq(&me) && sibling.is_none() {
        return Ok(Jv::Null);
    }
    let Some(cert) = cert_of(r, sibling.as_ref(), truthy(g("allowTouch")?.as_ref()), &me)? else { return Ok(Jv::Null) };
    let issued = stamp(g("now")?, r.at);
    let ttl = match g("ttlDays")? {
        Some(Jv::Num(n)) if n > 0.0 => n,
        _ => DELEGATION_TTL_DAYS,
    };
    let caps = match g("capabilities")? {
        Some(c) if c.truthy() => Jv::Arr(members::iterate(&c)?),
        _ => Jv::Arr(vec![js::s(CAP_ASSIGN_ROLES)]),
    };
    let mut base = Jv::obj();
    base.set("space_id", space.unwrap_or(Jv::Null));
    base.set("delegate_device_id", delegate.unwrap());
    base.set("capabilities", caps);
    base.set("issued_at", issued.clone());
    base.set("expires_at", Jv::Num(pjs::number(Some(&issued)) + ttl * DAY_MS));
    base.set("founder_id", founder);
    let base = Jv::Obj(base);
    let canon = delegation_canonical(Some(&base))?;
    let Some(sig) = sign(r, &canon, &me)? else { return Ok(Jv::Null) };
    let identity = sibling.as_ref().and_then(|p| p.get("identityPublicKeyJwk").cloned()).unwrap_or(my_key);
    Ok(record(base, "founder", identity, acct, cert, sig, None))
}

/// `createRoleGrant(args)`: as the founder, or as a delegate with his delegation.
fn create_grant(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let space = g("spaceId")?;
    let Some((me, my_key, acct)) = signer(r, space.as_ref())? else { return Ok(Jv::Null) };
    let del = g("delegation")?.filter(|d| d.truthy());
    if let Some(d) = &del {
        if !same(d.get("delegate_device_id"), Some(&me)) {
            return Ok(Jv::Null);
        }
    }
    let founder = match &del {
        Some(d) => d.get("founder_id").cloned().unwrap_or(Jv::Null),
        None => {
            let local = r.step("founder", vec![arg_text(space.as_ref())])?;
            if local.truthy() { local } else { me.clone() }
        }
    };
    let sibling = if del.is_none() && !founder.strict_eq(&me) { sibling_of(r, space.as_ref(), &founder)? } else { None };
    if del.is_none() && !founder.strict_eq(&me) && sibling.is_none() {
        return Ok(Jv::Null);
    }
    let Some(cert) = cert_of(r, sibling.as_ref(), truthy(g("allowTouch")?.as_ref()), &me)? else { return Ok(Jv::Null) };
    let granted = stamp(g("now")?, r.at);
    let roles = Jv::Arr(sanitize_roles(g("roles")?.as_ref())?);
    let mut base = Jv::obj();
    base.set("space_id", space.unwrap_or(Jv::Null));
    base.set("target_device_id", g("targetDeviceId")?.unwrap_or(Jv::Null));
    base.set("roles", roles);
    base.set("granted_at", granted);
    base.set("founder_id", founder);
    if del.is_some() {
        base.set("issuer_id", me.clone());
    }
    let base = Jv::Obj(base);
    let canon = grant_canonical(Some(&base))?;
    let Some(sig) = sign(r, &canon, &me)? else { return Ok(Jv::Null) };
    let identity = sibling.as_ref().and_then(|p| p.get("identityPublicKeyJwk").cloned()).unwrap_or(my_key);
    Ok(record(base, "founder", identity, acct, cert, sig, del.map(|d| ("delegation", d))))
}

/// `createFounderTransfer(args)`: the current founder signs the hand-over.
fn create_transfer(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let space = g("spaceId")?;
    let Some((me, my_key, acct)) = signer(r, space.as_ref())? else { return Ok(Jv::Null) };
    let local = r.step("founder", vec![arg_text(space.as_ref())])?;
    let old = if local.truthy() { local } else { me.clone() };
    let sibling = if !old.strict_eq(&me) { sibling_of(r, space.as_ref(), &old)? } else { None };
    if !old.strict_eq(&me) && sibling.is_none() {
        return Ok(Jv::Null);
    }
    let Some(cert) = cert_of(r, sibling.as_ref(), truthy(g("allowTouch")?.as_ref()), &me)? else { return Ok(Jv::Null) };
    let mut base = Jv::obj();
    base.set("space_id", space.unwrap_or(Jv::Null));
    base.set("old_founder_id", old);
    base.set("new_founder_id", g("newFounderId")?.unwrap_or(Jv::Null));
    base.set("transferred_at", stamp(g("now")?, r.at));
    let base = Jv::Obj(base);
    let canon = transfer_canonical(Some(&base))?;
    let Some(sig) = sign(r, &canon, &me)? else { return Ok(Jv::Null) };
    let identity = sibling.as_ref().and_then(|p| p.get("identityPublicKeyJwk").cloned()).unwrap_or(my_key);
    Ok(record(base, "old_founder", identity, acct, cert, sig, None))
}

/// `createRoleMatrixGrant(args)`.
fn create_matrix(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let space = g("spaceId")?;
    let Some((me, my_key, acct)) = signer(r, space.as_ref())? else { return Ok(Jv::Null) };
    let founder = g("founderId")?;
    if !truthy(space.as_ref()) || !truthy(founder.as_ref()) {
        return Ok(Jv::Null);
    }
    let Some(mx) = canonical_role_matrix(g("customRoles")?.as_ref(), g("admin")?.as_ref())? else { return Ok(Jv::Null) };
    let del = g("delegation")?.filter(|d| d.truthy());
    if let Some(d) = &del {
        if !same(d.get("delegate_device_id"), Some(&me)) {
            return Ok(Jv::Null);
        }
    }
    let founder = founder.unwrap();
    let sibling = if del.is_none() && !me.strict_eq(&founder) { sibling_of(r, space.as_ref(), &founder)? } else { None };
    if del.is_none() && !me.strict_eq(&founder) && sibling.is_none() {
        return Ok(Jv::Null);
    }
    let Some(cert) = cert_of(r, sibling.as_ref(), truthy(g("allowTouch")?.as_ref()), &me)? else { return Ok(Jv::Null) };
    let updated = match g("updatedAt")? {
        Some(n @ Jv::Num(_)) => n,
        _ => Jv::Num(r.at),
    };
    let mut base = Jv::obj();
    base.set("space_id", space.unwrap_or(Jv::Null));
    base.set("matrix", Jv::Str(mx));
    base.set("updated_at", updated);
    base.set("founder_id", match &del {
        Some(d) => d.get("founder_id").cloned().unwrap_or(Jv::Null),
        None => founder,
    });
    if del.is_some() {
        base.set("issuer_id", me.clone());
    }
    let base = Jv::Obj(base);
    let canon = matrix_canonical(Some(&base))?;
    let Some(sig) = sign(r, &canon, &me)? else { return Ok(Jv::Null) };
    let identity = sibling.as_ref().and_then(|p| p.get("identityPublicKeyJwk").cloned()).unwrap_or(my_key);
    Ok(record(base, "founder", identity, acct, cert, sig, del.map(|d| ("delegation", d))))
}

/// `signSpaceRoleMatrix(space, opts)`: the founder or delegate path, chosen.
fn sign_space_matrix(r: &mut Run, space: Option<&Jv>, opts: Option<&Jv>) -> S<Jv> {
    let id = opt(space, "id")?;
    let me = r.step_text("signer", vec![arg_text(id.as_ref())])?.get("deviceId").cloned().unwrap_or_else(|| js::s(""));
    let founder = opt(space, "founderId")?;
    if !truthy(id.as_ref()) || !truthy(founder.as_ref()) || !me.truthy() {
        return Ok(Jv::Null);
    }
    let now = match opt(opts, "now")? {
        Some(Jv::Num(n)) => n,
        _ => r.at,
    };
    let (allowed, del) = matrix_signer(r, id.as_ref(), founder.as_ref(), dot(space, "roleDelegations")?.as_ref(), Some(&me), now)?;
    if !allowed {
        return Ok(Jv::Null);
    }
    let admin = match opt(opts, "admin")? {
        Some(a) if !matches!(a, Jv::Null) => a,
        _ => texts(admin_flags(opt(opt(space, "roleMatrix")?.as_ref(), "matrix")?.as_ref())),
    };
    let mut a = Jv::obj();
    a.set("spaceId", id.unwrap());
    a.set("customRoles", dot(space, "customRoles")?.unwrap_or(Jv::Null));
    a.set("founderId", founder.unwrap());
    a.set("updatedAt", Jv::Num(now));
    a.set("delegation", del.unwrap_or(Jv::Null));
    a.set("allowTouch", Jv::Bool(truthy(opt(opts, "allowTouch")?.as_ref())));
    a.set("admin", admin);
    create_matrix(r, Some(&Jv::Obj(a)))
}

// ── the rights of one member in one room (898) ──────────────────────────────

/// `roomRightsGrantCanonical(g)`: house, room, member, founder, the three
/// flags, the withdrawal mark and the stamp; the delegate path its own prefix.
pub(super) fn room_canonical(gr: Option<&Jv>) -> S<U16> {
    let g = |k: &str| dot(gr, k);
    let bit = |v: Option<Jv>| u16s(if truthy(v.as_ref()) { "1" } else { "0" });
    let mut flags = bit(g("can_see")?);
    flags.extend(bit(g("can_upload")?));
    flags.extend(bit(g("can_delete")?));
    let rev = bit(g("revoked")?);
    let issuer = g("issuer_id")?;
    let (s, room, t, f, at) = (tpl(g("space_id")?.as_ref()), tpl(g("room_id")?.as_ref()), tpl(g("target_device_id")?.as_ref()), tpl(g("founder_id")?.as_ref()), tpl(g("updated_at")?.as_ref()));
    Ok(if truthy(issuer.as_ref()) {
        let mut out = u16s("space-room-rights-d|");
        out.extend(join(vec![s, room, t, f, tpl(issuer.as_ref()), flags, rev, at]));
        out
    } else {
        let mut out = u16s("space-room-rights|");
        out.extend(join(vec![s, room, t, f, flags, rev, at]));
        out
    })
}

/// `Date.parse` of a stamp: `None` = NaN; `Wait` while the web is asked.
pub(super) fn parse_stamp(r: &mut Run, v: Option<&Jv>) -> S<Option<f64>> {
    let out = r.ask.parse_of(v);
    // Only this stamp's own open question stops the run (an ISO stamp is read
    // here and never waits on the other checks of the round).
    if out.is_none() && r.ask.needs() {
        return Err(Stop::Wait);
    }
    Ok(out.filter(|n| n.is_finite()))
}

/// `verifyRoomRightsGrant(grant, expected)`.
pub(super) fn verify_room_grant(r: &mut Run, gr: Option<&Jv>, ex: Option<&Jv>) -> S<bool> {
    let Some(gr) = gr.filter(|g| g.truthy()) else { return Ok(false) };
    let g = |k: &str| dot(Some(gr), k);
    let e = |k: &str| dot(ex, k);
    if !same(g("v")?.as_ref(), Some(&Jv::Num(1.0))) || !same(g("space_id")?.as_ref(), e("spaceId")?.as_ref()) || !same(g("founder_id")?.as_ref(), e("founderId")?.as_ref()) {
        return Ok(false);
    }
    if nonempty(g("room_id")?.as_ref()).is_none() || nonempty(g("target_device_id")?.as_ref()).is_none() {
        return Ok(false);
    }
    if truthy(e("roomId")?.as_ref()) && !same(g("room_id")?.as_ref(), e("roomId")?.as_ref()) {
        return Ok(false);
    }
    if truthy(e("targetDeviceId")?.as_ref()) && !same(g("target_device_id")?.as_ref(), e("targetDeviceId")?.as_ref()) {
        return Ok(false);
    }
    for k in ["can_see", "can_upload", "can_delete"] {
        if !matches!(g(k)?, Some(Jv::Bool(_))) {
            return Ok(false);
        }
    }
    if truthy(g("revoked")?.as_ref()) != truthy(e("revoked")?.as_ref()) {
        return Ok(false);
    }
    let stamp = g("updated_at")?;
    if !matches!(stamp, Some(Jv::Str(_))) {
        return Ok(false);
    }
    let Some(at) = parse_stamp(r, stamp.as_ref())? else { return Ok(false) };
    if let Some(want) = e("updatedAt")? {
        if !same(stamp.as_ref(), Some(&want)) {
            return Ok(false);
        }
    }
    let now = match e("now")? {
        Some(Jv::Num(n)) => n,
        _ => r.at,
    };
    if at > now + FUTURE_TOLERANCE_MS {
        return Ok(false);
    }
    let issuer = nonempty(g("issuer_id")?.as_ref()).map(Jv::Str);
    if let Some(issuer) = &issuer {
        if same(Some(issuer), g("founder_id")?.as_ref()) {
            return Ok(false);
        }
        let x = Expected {
            space: e("spaceId")?,
            founder: e("founderId")?,
            target: None,
            known: members::or_empty(e("knownDelegations")?.as_ref())?,
            now,
            grandfathered: truthy(e("grandfathered")?.as_ref()),
            founder_only: None,
        };
        if !delegate_path_for(r, gr, issuer, at, &x, CAP_ASSIGN_ROOM_RIGHTS)? {
            return Ok(false);
        }
    }
    let payload = room_canonical(Some(gr))?;
    let sender = issuer.or(g("founder_id")?);
    Ok(r.chain(sender.as_ref(), g("founder_identity_public_key_jwk")?, g("founder_account_key_jwk")?, g("founder_account_key_cert")?, &payload, g("account_signature")?))
}

/// `createRoomRightsGrant(args)`: as the founder, or as a delegate with his delegation.
pub(super) fn create_room_grant(r: &mut Run, args: Option<&Jv>) -> S<Jv> {
    let g = |k: &str| dot(args, k);
    let space = g("spaceId")?;
    let Some((me, my_key, acct)) = signer(r, space.as_ref())? else { return Ok(Jv::Null) };
    let (room, target, founder, stamp) = (g("roomId")?, g("targetDeviceId")?, g("founderId")?, g("updatedAt")?);
    if !truthy(space.as_ref()) || !truthy(room.as_ref()) || !truthy(target.as_ref()) || !truthy(founder.as_ref()) {
        return Ok(Jv::Null);
    }
    if !truthy(stamp.as_ref()) || parse_stamp(r, stamp.as_ref())?.is_none() {
        return Ok(Jv::Null);
    }
    let del = g("delegation")?.filter(|d| d.truthy());
    if let Some(d) = &del {
        if !same(d.get("delegate_device_id"), Some(&me)) {
            return Ok(Jv::Null);
        }
    }
    let founder = founder.unwrap();
    let sibling = if del.is_none() && !me.strict_eq(&founder) { sibling_of(r, space.as_ref(), &founder)? } else { None };
    if del.is_none() && !me.strict_eq(&founder) && sibling.is_none() {
        return Ok(Jv::Null);
    }
    let Some(cert) = cert_of(r, sibling.as_ref(), truthy(g("allowTouch")?.as_ref()), &me)? else { return Ok(Jv::Null) };
    let rights = g("rights")?;
    let flag = |k: &str| -> S<Jv> { Ok(Jv::Bool(truthy(dot(rights.as_ref(), k)?.as_ref()))) };
    let mut base = Jv::obj();
    base.set("space_id", space.unwrap());
    base.set("room_id", room.unwrap());
    base.set("target_device_id", target.unwrap());
    base.set("can_see", flag("canSee")?);
    base.set("can_upload", flag("canUpload")?);
    base.set("can_delete", flag("canDelete")?);
    if truthy(g("revoked")?.as_ref()) {
        base.set("revoked", Jv::Bool(true));
    }
    base.set("updated_at", stamp.unwrap());
    base.set("founder_id", match &del {
        Some(d) => d.get("founder_id").cloned().unwrap_or(Jv::Null),
        None => founder,
    });
    if del.is_some() {
        base.set("issuer_id", me.clone());
    }
    let base = Jv::Obj(base);
    let canon = room_canonical(Some(&base))?;
    let Some(sig) = sign(r, &canon, &me)? else { return Ok(Jv::Null) };
    let identity = sibling.as_ref().and_then(|p| p.get("identityPublicKeyJwk").cloned()).unwrap_or(my_key);
    Ok(record(base, "founder", identity, acct, cert, sig, del.map(|d| ("delegation", d))))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matrix_canonical_old_form_without_admin() {
        let roles = Jv::parse(r#"[{"id":"b","name":"x","permissions":{"moderateWishes":true}},{"id":"a"}]"#).unwrap();
        let c = canonical_role_matrix(Some(&roles), None).ok().flatten().unwrap();
        assert_eq!(crate::jsv::jv::lossy(&c), r#"[["a","","","0000000000000",[]],["b","x","","000000000000001",[]]]"#);
    }

    #[test]
    fn admin_flags_only_from_the_object_form() {
        assert_eq!(admin_flags(Some(&js::s(r#"{"admin":["moderateBlocks","x"]}"#))), vec![u16s("moderateBlocks")]);
        assert!(admin_flags(Some(&js::s(r#"[["a"]]"#))).is_empty());
    }
}
