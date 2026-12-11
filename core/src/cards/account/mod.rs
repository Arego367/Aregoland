//! Card 2, the account (`Doku/2 Account Module.md`), in the core (N2, 3642o).
//! One view model with one part per area: the device pairing guards
//! (`pairing`) and the recovery vault's fingerprint (`recovery`, both 3642o),
//! the stored identity with the main-device election (`identity`, 3642 part 2),
//! the child-link code (`childLink`, 3906b), the own account's device roster
//! (`roster`, 3906c), the roster shared with contacts (`rosters`, 3906p) and
//! what such a roster proves (`rosterTrust`, 6147cq), the
//! account key's record and rules (`accountKey`, 3906e), the account key's
//! succession graph (`lineage`, 3906ae), the account key's certificate and
//! device binding (`cert`, 3995a), the founder key rules (`founder`, 3995b),
//! the account secret with its read grace (`secret`), its rotation after a
//! removal (`rotation`), the account's proof fingerprint (`proofFp`) with its pending successor
//! (`proofPending`, 5356ag, cards module) and the
//! readers of the server's own-account answer (`truth`, all four 3996a), the
//! own-device sync's records beside its outbox (`sync`, 3996b), what a child
//! device keeps about what its guardian set (`guardianLock`, 3900a), a
//! guardian's setting taken over on it (`guardianApply`, 3900f) and the door
//! it passes before (`guardianAdmission`, 3900g), its sending and re-delivery
//! (`guardianDelivery`, 3900l), the guardian's hold-and-pull outbox
//! (`guardianOutbox`, 3900q), what a child holds for its guardians and how it
//! seals it (`guardianRelay`, 3900r) with the guardian's receipt (3900v), and
//! the guardian's mirror of what he set at a child with the calendar scope
//! (`guardianMirror`, 3900s), and the guardian side's notes and strings — the
//! signed strings, the witness split, the dropped-guardian note, the child's
//! own requests and the diagnosis lines (`guardianNotes`, 3900t), and the child
//! link's consent, errors and tickets (`childConsent`, 3900c), and its pending
//! requests on both sides (`childLinkPending`, 3900ae), and the child account
//! seen from the guardian side — signed notices, the anchor's answer, the
//! account check's throttle (`childAccount`, 3900af), and the ids a child is
//! known under with the remembered rows and the child's cloud log
//! (`childAliases`, 3900ag), and the two audit logs — the guardian's own and
//! the child's with its signed notes — with their labels (`guardianAudit`,
//! 3900d), and the guardian's audit notes to the child with their rebind onto
//! a replacement device (`auditNotes`, 3900al), and what a child device holds
//! of its guardians and reports back to them (`guardianState`, 3900am), and
//! what an account's devices note about each other — removed and suspended
//! devices, this device unlisted, the device directory, the cert hint
//! (`deviceNotes`, 4455b), and the device's seal key with its certificate and
//! the learned identity keys of others (`sealKeys`, 4455c), and which own
//! identity speaks for a place, an item, a Kreis group or a conversation, what
//! hidden identities conceal, the one view's start, the profile contacts and
//! the unused question (`identityPlaces`, 5456), and the identity list and
//! its bindings, me in a Haus, the join profile, the identity account key and
//! the recovery keys (`identityRegistry`, 5457), and the identity join —
//! the pending key pairs, who is asked for, a request granted, the answer
//! completed — with the own identities' list (`identityJoin`, 5458), the profile
//! merge — the key classes of a put-away stand, the structural union, the
//! plan of a stand, its relations and shared items converted (`profileMerge`,
//! 5459), the profiles — the list as read, the start, the registry and key
//! store following a separated profile, the stands and orphans, a switch's
//! moves, a profile joined, created, followed, hidden, forgotten, deleted
//! (`profiles`, 5460), and the restore
//! question of a newly connected device — groups, phase, choice, the way
//! back, the floor, the offers (`restore`, 4457b); the forced AL-ID change's
//! notices as this device keeps them (`alIdForced`, 4458h); the one-time
//! renames and clean-ups at the app's start (`legacy`, 4928h).
//!
//! **Two modules (card 0.134.5).** The identity is read at boot and by the
//! first screen, so `identity` is in the START module; the pairing guards and
//! the vault fingerprint are in the cards module; the child-link code (the
//! scanner reads it synchronously) and the device roster (every gate on an
//! own device's frame asks it) and the account key (every pairing payload
//! signs with it) and its succession graph (the person index and every
//! received device list ask it) and its certificate (every received device
//! list, house proof and group proof checks the chain) are in the start
//! module beside the identity.
//! Card 2 is registered in both WebAssembly builds, each with its own parts
//! (as card 0); native builds carry one `Account` with all of them. The web
//! routes a payload that names a start part to the start module (`app-core.ts`).
//!
//! Across the border an action, a question and an answer name their part:
//! `{"pairing": {"op": "remember", …}}`, `{"recovery": {"q": "fingerprint",
//! …}}`. The readers are written by hand (`jsv::wire`): serde's derived
//! tagged-enum readers cost ~100 kB of WebAssembly per part (3642bi).

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::viewmodel::{Card, Context, CoreError, ViewModel};

#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod child_link;
#[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
pub mod identity;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod account_key;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod lineage;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod cert;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod founder;
// Also in the cards module (5356ag): `proofPending` writes the record when a
// pending key comes into force. Its own part is answered in the start module.
#[cfg(any(not(target_arch = "wasm32"), not(feature = "test-module")))]
pub mod proof_fp;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod rotation;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod secret;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod sync;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod truth;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod guardian_lock;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod guardian_apply;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod guardian_admission;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod guardian_delivery;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod guardian_outbox;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod guardian_relay;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod guardian_mirror;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod guardian_notes;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod child_consent;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod child_calendar;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod device_hold;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod family_round;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod contact_grants;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod parent_inbox;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod child_aliases;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod guardian_audit;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod audit_notes;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod guardian_state;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod restore;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod al_id_forced;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod legacy;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod device_notes;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod seal_keys;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod identity_places;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod identity_registry;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod identity_join;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod profile_merge;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod profiles;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod pay;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod proof_state;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod soft_blocks;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod child_link_pending;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod child_account;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod roster;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod rosters;
#[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
pub mod roster_trust;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod pairing;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod recovery;
#[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
pub mod proof_pending;

#[derive(Debug, Default)]
pub struct Account {
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    pub pairing: pairing::Pairing,
    /// The session's lineage graph (3906ae): what this run proved and counted.
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    pub lineage: lineage::Lineage,
    /// The rotation's offer brake (3996a): this run's memory.
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    pub rotation: rotation::Rotation,
    /// The own-device sync's run memory (3996b).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    pub sync: sync::Sync,
    /// The guardian outbox's run memory (3900q): pull resends, timed rounds, refusals sent.
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    pub guardian_outbox: guardian_outbox::Outbox,
    /// The guardian relay's run memory (3900v): the account sizes heard this run.
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    pub guardian_relay: guardian_relay::Relay,
    /// The child link requests confirmed in this run (3900ae).
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    pub child_link_pending: child_link_pending::Pending,
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    pub child_account: child_account::Account,
    /// The line's identity proof state (4455d): this run's memory.
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    pub proof_state: proof_state::ProofState,
    /// The parent inbox's forwarding memory (4456aa): the once-a-day marks.
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    pub parent_inbox: parent_inbox::Forwards,
}

/// The read model: the pairing screens' state. The identity has none — its
/// record carries the device key and is answered only to `load`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountRead {
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    pub pairing: pairing::PairingRead,
}

#[derive(Debug, Clone)]
pub enum AccountAction {
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Identity(identity::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    AccountKey(account_key::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Lineage(lineage::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Cert(cert::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Roster(roster::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Rosters(rosters::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    RosterTrust(roster_trust::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Secret(secret::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Rotation(rotation::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ProofFp(proof_fp::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Sync(sync::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianLock(guardian_lock::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianApply(guardian_apply::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianAdmission(guardian_admission::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianDelivery(guardian_delivery::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianOutbox(guardian_outbox::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianRelay(guardian_relay::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianMirror(guardian_mirror::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianNotes(guardian_notes::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ChildConsent(child_consent::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ChildCalendar(child_calendar::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    DeviceHold(device_hold::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    FamilyRound(family_round::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ContactGrants(contact_grants::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ParentInbox(parent_inbox::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ChildAliases(child_aliases::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianAudit(guardian_audit::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    AuditNotes(audit_notes::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianState(guardian_state::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Restore(restore::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    AlIdForced(al_id_forced::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Legacy(legacy::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ChildLinkPending(child_link_pending::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ChildAccount(child_account::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    DeviceNotes(device_notes::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    SealKeys(seal_keys::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ProofState(proof_state::Action),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    SoftBlocks(soft_blocks::Action),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Pairing(pairing::Action),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    ProofPending(proof_pending::Action),
}

#[derive(Debug, Clone)]
pub enum AccountQuery {
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    Identity(identity::Query),
    #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
    ChildLink(child_link::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    AccountKey(account_key::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Lineage(lineage::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Cert(cert::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Founder(founder::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Roster(roster::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Rosters(rosters::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    RosterTrust(roster_trust::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Secret(secret::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Rotation(rotation::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ProofFp(proof_fp::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Truth(truth::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Sync(sync::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianLock(guardian_lock::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianApply(guardian_apply::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianAdmission(guardian_admission::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianDelivery(guardian_delivery::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianOutbox(guardian_outbox::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianRelay(guardian_relay::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianMirror(guardian_mirror::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianNotes(guardian_notes::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ChildConsent(child_consent::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ChildCalendar(child_calendar::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    DeviceHold(device_hold::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    FamilyRound(family_round::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ContactGrants(contact_grants::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ParentInbox(parent_inbox::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ChildAliases(child_aliases::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianAudit(guardian_audit::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    AuditNotes(audit_notes::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    GuardianState(guardian_state::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Restore(restore::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    AlIdForced(al_id_forced::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Legacy(legacy::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ChildLinkPending(child_link_pending::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ChildAccount(child_account::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    DeviceNotes(device_notes::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    SealKeys(seal_keys::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    IdentityPlaces(identity_places::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    IdentityRegistry(identity_registry::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    IdentityJoin(identity_join::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ProfileMerge(profile_merge::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Profiles(profiles::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    Pay(pay::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    ProofState(proof_state::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    SoftBlocks(soft_blocks::Query),
    #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
    FskActions(soft_blocks::FskQuery),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Pairing(pairing::Query),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    Recovery(recovery::Query),
    #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
    ProofPending(proof_pending::Query),
}

/// `{"<part>": <inner>}` — exactly one member.
fn part(v: Value, what: &str) -> Result<(String, Value), String> {
    let Value::Object(m) = v else { return Err(format!("{what}: expected an object")) };
    let mut it = m.into_iter();
    match (it.next(), it.next()) {
        (Some((k, inner)), None) => Ok((k, inner)),
        _ => Err(format!("{what}: expected exactly one part")),
    }
}

impl<'de> Deserialize<'de> for AccountAction {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (k, inner) = part(Value::deserialize(d)?, "account action").map_err(serde::de::Error::custom)?;
        match k.as_str() {
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "identity" => identity::Action::from_value(inner).map(AccountAction::Identity),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "accountKey" => account_key::Action::from_value(inner).map(AccountAction::AccountKey),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "lineage" => lineage::Action::from_value(inner).map(AccountAction::Lineage),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "cert" => cert::Action::from_value(inner).map(AccountAction::Cert),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "roster" => roster::Action::from_value(inner).map(AccountAction::Roster),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "rosters" => rosters::Action::from_value(inner).map(AccountAction::Rosters),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "rosterTrust" => roster_trust::Action::from_value(inner).map(AccountAction::RosterTrust),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "secret" => secret::Action::from_value(inner).map(AccountAction::Secret),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "rotation" => rotation::Action::from_value(inner).map(AccountAction::Rotation),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "proofFp" => proof_fp::Action::from_value(inner).map(AccountAction::ProofFp),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "sync" => sync::Action::from_value(inner).map(AccountAction::Sync),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianLock" => guardian_lock::Action::from_value(inner).map(AccountAction::GuardianLock),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianApply" => guardian_apply::Action::from_value(inner).map(AccountAction::GuardianApply),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianAdmission" => guardian_admission::Action::from_value(inner).map(AccountAction::GuardianAdmission),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianDelivery" => guardian_delivery::Action::from_value(inner).map(AccountAction::GuardianDelivery),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianOutbox" => guardian_outbox::Action::from_value(inner).map(AccountAction::GuardianOutbox),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianRelay" => guardian_relay::Action::from_value(inner).map(AccountAction::GuardianRelay),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianMirror" => guardian_mirror::Action::from_value(inner).map(AccountAction::GuardianMirror),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianNotes" => guardian_notes::Action::from_value(inner).map(AccountAction::GuardianNotes),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "childConsent" => child_consent::Action::from_value(inner).map(AccountAction::ChildConsent),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "childCalendar" => child_calendar::Action::from_value(inner).map(AccountAction::ChildCalendar),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "deviceHold" => device_hold::Action::from_value(inner).map(AccountAction::DeviceHold),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "familyRound" => family_round::Action::from_value(inner).map(AccountAction::FamilyRound),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "contactGrants" => contact_grants::Action::from_value(inner).map(AccountAction::ContactGrants),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "parentInbox" => parent_inbox::Action::from_value(inner).map(AccountAction::ParentInbox),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "childAliases" => child_aliases::Action::from_value(inner).map(AccountAction::ChildAliases),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianAudit" => guardian_audit::Action::from_value(inner).map(AccountAction::GuardianAudit),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "auditNotes" => audit_notes::Action::from_value(inner).map(AccountAction::AuditNotes),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianState" => guardian_state::Action::from_value(inner).map(AccountAction::GuardianState),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "restore" => restore::Action::from_value(inner).map(AccountAction::Restore),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "alIdForced" => al_id_forced::Action::from_value(inner).map(AccountAction::AlIdForced),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "legacy" => legacy::Action::from_value(inner).map(AccountAction::Legacy),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "childLinkPending" => child_link_pending::Action::from_value(inner).map(AccountAction::ChildLinkPending),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "childAccount" => child_account::Action::from_value(inner).map(AccountAction::ChildAccount),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "deviceNotes" => device_notes::Action::from_value(inner).map(AccountAction::DeviceNotes),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "sealKeys" => seal_keys::Action::from_value(inner).map(AccountAction::SealKeys),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "proofState" => proof_state::Action::from_value(inner).map(AccountAction::ProofState),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "softBlocks" => soft_blocks::Action::from_value(inner).map(AccountAction::SoftBlocks),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "pairing" => pairing::Action::from_value(inner).map(AccountAction::Pairing),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "proofPending" => proof_pending::Action::from_value(inner).map(AccountAction::ProofPending),
            other => Err(format!("account action: unknown part `{other}`")),
        }
        .map_err(serde::de::Error::custom)
    }
}

impl<'de> Deserialize<'de> for AccountQuery {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let (k, inner) = part(Value::deserialize(d)?, "account question").map_err(serde::de::Error::custom)?;
        match k.as_str() {
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "identity" => identity::Query::from_value(inner).map(AccountQuery::Identity),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            "childLink" => child_link::Query::from_value(inner).map(AccountQuery::ChildLink),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "accountKey" => account_key::Query::from_value(inner).map(AccountQuery::AccountKey),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "lineage" => lineage::Query::from_value(inner).map(AccountQuery::Lineage),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "cert" => cert::Query::from_value(inner).map(AccountQuery::Cert),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "founder" => founder::Query::from_value(inner).map(AccountQuery::Founder),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "roster" => roster::Query::from_value(inner).map(AccountQuery::Roster),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "rosters" => rosters::Query::from_value(inner).map(AccountQuery::Rosters),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "rosterTrust" => roster_trust::Query::from_value(inner).map(AccountQuery::RosterTrust),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "secret" => secret::Query::from_value(inner).map(AccountQuery::Secret),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "rotation" => rotation::Query::from_value(inner).map(AccountQuery::Rotation),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "proofFp" => proof_fp::Query::from_value(inner).map(AccountQuery::ProofFp),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "truth" => truth::Query::from_value(inner).map(AccountQuery::Truth),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "sync" => sync::Query::from_value(inner).map(AccountQuery::Sync),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianLock" => guardian_lock::Query::from_value(inner).map(AccountQuery::GuardianLock),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianApply" => guardian_apply::Query::from_value(inner).map(AccountQuery::GuardianApply),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianAdmission" => guardian_admission::Query::from_value(inner).map(AccountQuery::GuardianAdmission),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianDelivery" => guardian_delivery::Query::from_value(inner).map(AccountQuery::GuardianDelivery),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianOutbox" => guardian_outbox::Query::from_value(inner).map(AccountQuery::GuardianOutbox),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianRelay" => guardian_relay::Query::from_value(inner).map(AccountQuery::GuardianRelay),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianMirror" => guardian_mirror::Query::from_value(inner).map(AccountQuery::GuardianMirror),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianNotes" => guardian_notes::Query::from_value(inner).map(AccountQuery::GuardianNotes),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "childConsent" => child_consent::Query::from_value(inner).map(AccountQuery::ChildConsent),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "childCalendar" => child_calendar::Query::from_value(inner).map(AccountQuery::ChildCalendar),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "deviceHold" => device_hold::Query::from_value(inner).map(AccountQuery::DeviceHold),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "familyRound" => family_round::Query::from_value(inner).map(AccountQuery::FamilyRound),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "contactGrants" => contact_grants::Query::from_value(inner).map(AccountQuery::ContactGrants),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "parentInbox" => parent_inbox::Query::from_value(inner).map(AccountQuery::ParentInbox),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "childAliases" => child_aliases::Query::from_value(inner).map(AccountQuery::ChildAliases),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianAudit" => guardian_audit::Query::from_value(inner).map(AccountQuery::GuardianAudit),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "auditNotes" => audit_notes::Query::from_value(inner).map(AccountQuery::AuditNotes),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "guardianState" => guardian_state::Query::from_value(inner).map(AccountQuery::GuardianState),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "restore" => restore::Query::from_value(inner).map(AccountQuery::Restore),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "alIdForced" => al_id_forced::Query::from_value(inner).map(AccountQuery::AlIdForced),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "legacy" => legacy::Query::from_value(inner).map(AccountQuery::Legacy),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "childLinkPending" => child_link_pending::Query::from_value(inner).map(AccountQuery::ChildLinkPending),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "childAccount" => child_account::Query::from_value(inner).map(AccountQuery::ChildAccount),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "deviceNotes" => device_notes::Query::from_value(inner).map(AccountQuery::DeviceNotes),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "sealKeys" => seal_keys::Query::from_value(inner).map(AccountQuery::SealKeys),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "identityPlaces" => identity_places::Query::from_value(inner).map(AccountQuery::IdentityPlaces),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "identityRegistry" => identity_registry::Query::from_value(inner).map(AccountQuery::IdentityRegistry),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "identityJoin" => identity_join::Query::from_value(inner).map(AccountQuery::IdentityJoin),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "profileMerge" => profile_merge::Query::from_value(inner).map(AccountQuery::ProfileMerge),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "profiles" => profiles::Query::from_value(inner).map(AccountQuery::Profiles),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "pay" => pay::Query::from_value(inner).map(AccountQuery::Pay),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "proofState" => proof_state::Query::from_value(inner).map(AccountQuery::ProofState),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "softBlocks" => soft_blocks::Query::from_value(inner).map(AccountQuery::SoftBlocks),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            "fskActions" => soft_blocks::FskQuery::from_value(inner).map(AccountQuery::FskActions),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "pairing" => pairing::Query::from_value(inner).map(AccountQuery::Pairing),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "recovery" => recovery::Query::from_value(inner).map(AccountQuery::Recovery),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            "proofPending" => proof_pending::Query::from_value(inner).map(AccountQuery::ProofPending),
            other => Err(format!("account question: unknown part `{other}`")),
        }
        .map_err(serde::de::Error::custom)
    }
}

impl ViewModel for Account {
    const CARD: Card = Card::Account;
    type Read = AccountRead;
    type Action = AccountAction;
    type Query = AccountQuery;
    type Done = Value;

    #[allow(unused_variables)]
    fn read(&self, cx: &Context) -> Result<AccountRead, CoreError> {
        Ok(AccountRead {
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            pairing: self.pairing.read(cx),
        })
    }

    fn query(&self, cx: &Context, q: AccountQuery) -> Result<Value, CoreError> {
        match q {
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AccountQuery::Identity(q) => identity::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AccountQuery::ChildLink(q) => child_link::query(q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::AccountKey(q) => account_key::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::Lineage(q) => self.lineage.query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::Cert(q) => cert::query(&self.lineage, cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::Founder(q) => founder::query(&self.lineage, cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::Roster(q) => roster::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::Rosters(q) => rosters::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::RosterTrust(q) => roster_trust::query(&self.lineage, cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::Secret(q) => secret::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::Rotation(q) => rotation::query(&self.rotation, cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::ProofFp(q) => proof_fp::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::Truth(q) => truth::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::Sync(q) => sync::query(&self.sync, cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::GuardianLock(q) => guardian_lock::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::GuardianApply(q) => guardian_apply::query(q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::GuardianAdmission(q) => guardian_admission::query(q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::GuardianDelivery(q) => guardian_delivery::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::GuardianOutbox(q) => guardian_outbox::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::GuardianRelay(q) => guardian_relay::query(&self.guardian_relay, cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::GuardianMirror(q) => guardian_mirror::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::GuardianNotes(q) => guardian_notes::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::ChildConsent(q) => child_consent::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::ChildCalendar(q) => child_calendar::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::DeviceHold(q) => device_hold::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::FamilyRound(q) => family_round::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::ContactGrants(q) => contact_grants::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::ParentInbox(q) => parent_inbox::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::ChildAliases(q) => child_aliases::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::GuardianAudit(q) => guardian_audit::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::AuditNotes(q) => audit_notes::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::GuardianState(q) => guardian_state::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::Restore(q) => restore::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::AlIdForced(q) => al_id_forced::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::Legacy(q) => legacy::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::ChildLinkPending(q) => child_link_pending::query(&self.child_link_pending, cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::ChildAccount(q) => child_account::query(&self.child_account, cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::DeviceNotes(q) => device_notes::query(cx, || cert::query(&self.lineage, cx, cert::Query::Sig), q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::SealKeys(q) => seal_keys::query(&self.lineage, cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::IdentityPlaces(q) => identity_places::query(q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::IdentityRegistry(q) => identity_registry::query(q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::IdentityJoin(q) => identity_join::query(q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::ProfileMerge(q) => profile_merge::query(q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::Profiles(q) => profiles::query(q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::Pay(q) => pay::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::ProofState(q) => proof_state::query(&self.proof_state, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::SoftBlocks(q) => soft_blocks::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountQuery::FskActions(q) => soft_blocks::fsk_query(q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            AccountQuery::Pairing(q) => self.pairing.query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            AccountQuery::Recovery(q) => recovery::query(cx, q),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            AccountQuery::ProofPending(q) => proof_pending::query(cx, q),
        }
    }

    fn act(&mut self, cx: &Context, action: AccountAction) -> Result<Value, CoreError> {
        let (done, changed) = match action {
            // `load` runs from every render: the notice goes out only when
            // something was written.
            #[cfg(any(not(target_arch = "wasm32"), not(feature = "cards-module")))]
            AccountAction::Identity(a) => identity::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::AccountKey(a) => account_key::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::Lineage(a) => self.lineage.act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::Cert(a) => cert::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::Roster(a) => roster::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::Rosters(a) => rosters::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::RosterTrust(a) => roster_trust::act(&self.lineage, cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::Secret(a) => secret::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::Rotation(a) => rotation::act(&mut self.rotation, cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::ProofFp(a) => proof_fp::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::Sync(a) => sync::act(&mut self.sync, cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::GuardianLock(a) => guardian_lock::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::GuardianApply(a) => guardian_apply::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::GuardianAdmission(a) => guardian_admission::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::GuardianDelivery(a) => guardian_delivery::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::GuardianOutbox(a) => guardian_outbox::act(&mut self.guardian_outbox, cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::GuardianRelay(a) => guardian_relay::act(&mut self.guardian_relay, cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::GuardianMirror(a) => guardian_mirror::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::GuardianNotes(a) => guardian_notes::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::ChildConsent(a) => child_consent::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::ChildCalendar(a) => child_calendar::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::DeviceHold(a) => device_hold::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::FamilyRound(a) => family_round::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::ContactGrants(a) => contact_grants::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::ParentInbox(a) => parent_inbox::act(&mut self.parent_inbox, cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::ChildAliases(a) => child_aliases::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::GuardianAudit(a) => guardian_audit::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::AuditNotes(a) => audit_notes::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::GuardianState(a) => guardian_state::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::Restore(a) => restore::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::AlIdForced(a) => al_id_forced::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::Legacy(a) => legacy::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::ChildLinkPending(a) => child_link_pending::act(&mut self.child_link_pending, cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::ChildAccount(a) => child_account::act(&mut self.child_account, cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::DeviceNotes(a) => device_notes::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::SealKeys(a) => seal_keys::act(&self.lineage, cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::ProofState(a) => proof_state::act(&mut self.proof_state, a)?,
            #[cfg(any(not(target_arch = "wasm32"), all(not(feature = "cards-module"), not(feature = "test-module"))))]
            AccountAction::SoftBlocks(a) => soft_blocks::act(cx, a)?,
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            AccountAction::Pairing(a) => (self.pairing.act(cx, a)?, true),
            #[cfg(any(not(target_arch = "wasm32"), feature = "cards-module"))]
            AccountAction::ProofPending(a) => proof_pending::act(cx, a)?,
        };
        if changed {
            cx.changes.changed(Card::Account);
        }
        Ok(done)
    }
}
