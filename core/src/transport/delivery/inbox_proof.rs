//! Which proof of its sender each received message type needs before its
//! branch may run — the inbox bolt (1298/1301, 4454bh; card 0's part
//! `delivery`, card 0 0.134.8). TS counterpart: `src/app/lib/inbox-sender-proof.ts`.
//!
//! Every message type the inbox handles stands in [`TABLE`] exactly once,
//! with its kind of proof; a type that is not in it never runs. The bolt:
//!
//! * not in the table (including every name JavaScript objects carry by
//!   themselves — `toString`, `__proto__`, … — which the web's object table
//!   let through, 4454bh) → refused, „no-entry";
//! * `never` → refused, it never comes from the wire;
//! * `server-attested` → only in a frame the server built for this line;
//! * `attested` → only with a sender the envelope attests;
//! * every other kind (`none`, `branch-verifies`, `local-anchor`, `open`) → the
//!   branch runs and checks itself (or needs nothing).
//!
//! Why each type needs what it needs is said beside each row on the web
//! (`INBOX_PROOF_WHY`) — the sentences, not the rule.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    None,
    BranchVerifies,
    LocalAnchor,
    Attested,
    ServerAttested,
    Never,
    Open,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::None => "none",
            Kind::BranchVerifies => "branch-verifies",
            Kind::LocalAnchor => "local-anchor",
            Kind::Attested => "attested",
            Kind::ServerAttested => "server-attested",
            Kind::Never => "never",
            Kind::Open => "open",
        }
    }

    pub fn parse(s: &str) -> Option<Kind> {
        [Kind::None, Kind::BranchVerifies, Kind::LocalAnchor, Kind::Attested, Kind::ServerAttested, Kind::Never, Kind::Open].into_iter().find(|k| k.as_str() == s)
    }
}

/// Every message type the inbox handles, with the proof its sender needs.
pub const TABLE: &[(&str, Kind)] = &[
    ("space_sync", Kind::BranchVerifies),
    ("space_sync_enc", Kind::BranchVerifies),
    ("join_response", Kind::None),
    ("auth_ok", Kind::BranchVerifies),
    ("auth_identity_ok", Kind::BranchVerifies),
    ("auth_identity_error", Kind::BranchVerifies),
    ("auth_error", Kind::BranchVerifies),
    ("account_deleted", Kind::BranchVerifies),
    ("account_fsk_synced", Kind::BranchVerifies),
    ("child_detached", Kind::BranchVerifies),
    ("space_grace_expired", Kind::BranchVerifies),
    ("space_founder_gone", Kind::BranchVerifies),
    ("space_founder_transfer", Kind::None),
    ("sym_pairing", Kind::ServerAttested),
    ("contact_reverse", Kind::ServerAttested),
    ("presence_update", Kind::None),
    ("child_profile_sync", Kind::ServerAttested),
    ("child_profile_self_edit", Kind::ServerAttested),
    ("child_settings_update", Kind::BranchVerifies),
    ("al_id_changed", Kind::BranchVerifies),
    ("pair_knock", Kind::ServerAttested),
    ("support_reply", Kind::None),
    ("public_wish_news", Kind::None),
    ("cloud_device_mode_changed", Kind::None),
    ("device_add_anchor_ack", Kind::BranchVerifies),
    ("nest_pair_anchor_ack", Kind::BranchVerifies),
    ("child_fsk_upgraded", Kind::LocalAnchor),
    ("child_unlinked", Kind::ServerAttested),
    ("child_linked", Kind::BranchVerifies),
    ("contact_share", Kind::ServerAttested),
    ("join_request", Kind::ServerAttested),
    ("space_node_registered", Kind::None),
    ("space_node_revoked", Kind::None),
    ("node_report", Kind::ServerAttested),
    ("node_olm_from", Kind::ServerAttested),
    ("node_wishes", Kind::ServerAttested),
    ("device_revoked", Kind::None),
    ("device_suspended", Kind::None),
    ("device_hold_notice", Kind::BranchVerifies),
    ("device_hold_changed", Kind::None),
    ("child_device_hold_changed", Kind::None),
    ("device_add_anchor", Kind::BranchVerifies),
    ("space_sender_key_share", Kind::BranchVerifies),
    ("space_sync_request", Kind::BranchVerifies),
    ("child_link_request", Kind::BranchVerifies),
    ("child_link_name_ask", Kind::BranchVerifies),
    ("child_link_declined", Kind::BranchVerifies),
    ("child_link_consent_request", Kind::BranchVerifies),
    ("child_link_consent", Kind::BranchVerifies),
    ("child_link_consent_declined", Kind::BranchVerifies),
    ("child_contact_approved", Kind::BranchVerifies),
    ("child_contact_revoked", Kind::BranchVerifies),
    ("child_contact_revoked_ack", Kind::BranchVerifies),
    ("child_pull_contact_revokes", Kind::None),
    ("child_pull_guardian_settings", Kind::None),
    ("guardian_delivery_ack", Kind::BranchVerifies),
    ("guardian_delivery_refused", Kind::BranchVerifies),
    ("child_calendar_sub_approved", Kind::LocalAnchor),
    ("child_calendar_sub_revoked", Kind::LocalAnchor),
    ("child_space_join_approved", Kind::BranchVerifies),
    ("child_group_create_approved", Kind::BranchVerifies),
    ("child_calendar_invite_approved", Kind::BranchVerifies),
    ("child_group_join_approved", Kind::BranchVerifies),
    ("child_guardian_state", Kind::BranchVerifies),
    ("guardian_pull_child_state", Kind::None),
    ("child_guardian_relay", Kind::ServerAttested),
    ("guardian_relay_ack", Kind::BranchVerifies),
    ("guardian_audit_note", Kind::BranchVerifies),
    ("guardian_audit_rebind", Kind::LocalAnchor),
    ("contact_request", Kind::ServerAttested),
    // 5725: a wake-up only — the house screen asks its own blocks again with
    // the signed list (`/soft-blocks`); nothing of the frame is taken.
    ("soft_block_set", Kind::None),
    ("soft_block_revoked", Kind::None),
    // 7197x: a wake-up only — whom the house bans is asked of the server.
    ("house_doors_changed", Kind::None),
    // 5356bf: a content-free nudge — the branch reads the requests from the
    // server itself („warst du das?"); nothing of the frame is taken.
    ("recovery_copy_requested", Kind::None),
    // 6314: a contact's Nest — knocking for the direct line, and carrying a
    // packet its owner's device sealed and signed. Both came from 4353c/4220cl
    // without a row here, so the bolt refused every one ("no-entry") before
    // its branch ran. Each branch checks for itself: the knock opens only for
    // a Nest whose card I hold (or a door signed by a house member), the carry
    // only when the seal opens with my key, names me and the author's
    // signature holds (nest-carry-receive.ts).
    ("nest_line_knock", Kind::BranchVerifies),
    ("nest_carry", Kind::BranchVerifies),
];

/// The kind a message type needs, if the inbox handles it.
pub fn kind_of(message_type: &str) -> Option<Kind> {
    TABLE.iter().find(|(t, _)| *t == message_type).map(|(_, k)| *k)
}

/// `admitByProof`: may a branch of this kind run with what the line attests?
pub fn admit(kind: Option<Kind>, sender: Option<&str>, server_frame: bool) -> (bool, &'static str) {
    match kind {
        None => (false, "no-entry"),
        Some(Kind::Never) => (false, "never-from-wire"),
        Some(Kind::ServerAttested) if !server_frame => (false, "not-a-server-frame"),
        Some(Kind::Attested) if sender.is_none_or(str::is_empty) => (false, "no-attested-sender"),
        Some(_) => (true, "ok"),
    }
}
