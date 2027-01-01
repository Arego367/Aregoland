//! The catalogue: every route of `signaling-server/server.js` (and
//! `testgeraete.js`) that asks who calls — method, path, auth kind and the
//! exact signed string, as data. Read from the server on 2026-10-23; the
//! comment on each entry names the handler's first line there.
//!
//! Not in here: the open routes (health, version, public pages, the
//! anonymous account routes /eudi/recover, /identity/id-taken's bare form,
//! /whoami GET), the admin routes (their own
//! `checkAdminAuth` bearer, not a device proof) and the WS frames (the
//! `signal` machine).

use super::Part::*;
use super::*;

const fn body(canon: Canon, signer: &'static str, key: Option<&'static str>, stamp: Stamp, window_ms: i64) -> Sig {
    Sig {
        canon,
        accepted: &[],
        signer: Signer::Body(signer),
        stamp,
        window_ms,
        carrier: Carrier::Body { sig: "signature", ts: "timestamp", key },
        key: if key.is_some() { KeySource::LiveOrSupplied } else { KeySource::LiveOnly },
        echo: None,
    }
}
/// Pipe, ms stamp, 5 min, `signature`/`timestamp`, signer and key in the body.
const fn pipe(tag: &'static str, parts: &'static [Part], signer: &'static str, key: &'static str) -> Sig {
    body(Canon::Pipe(tag, parts), signer, Some(key), Stamp::Ms, WINDOW_5M)
}
/// Concat, ISO stamp, 5 min.
const fn cat(parts: &'static [Part], signer: &'static str, key: Option<&'static str>) -> Sig {
    body(Canon::Concat(parts), signer, key, Stamp::Iso, WINDOW_5M)
}
/// The x-aregoland-id header names the signer; 60 s.
const fn hdr(tag: &'static str, parts: &'static [Part], key: &'static str) -> Sig {
    Sig {
        canon: Canon::Pipe(tag, parts),
        accepted: &[],
        signer: Signer::Header,
        stamp: Stamp::Ms,
        window_ms: WINDOW_60S,
        carrier: Carrier::Body { sig: "signature", ts: "timestamp", key: Some(key) },
        key: KeySource::LiveOrSupplied,
        echo: None,
    }
}
/// Signed GET, proof in the headers.
const fn get(tag: &'static str, parts: &'static [Part], signer: Signer, window_ms: i64) -> Sig {
    Sig { canon: Canon::Pipe(tag, parts), accepted: &[], signer, stamp: Stamp::Ms, window_ms, carrier: Carrier::Headers, key: KeySource::LiveOrSupplied, echo: None }
}
const fn get_cat(parts: &'static [Part], signer: Signer, key: KeySource) -> Sig {
    Sig { canon: Canon::Concat(parts), accepted: &[], signer, stamp: Stamp::Ms, window_ms: WINDOW_5M, carrier: Carrier::Headers, key, echo: None }
}
/// Push v2: `aregoland/<route>/v2|…`, ISO stamp, `device_id`, `public_key_jwk`.
const fn push(route: &'static str, parts: &'static [Part]) -> Sig {
    body(Canon::PushV2(route, parts), "device_id", Some("public_key_jwk"), Stamp::Iso, WINDOW_5M)
}
const fn node(canon: Canon, signer: Signer) -> Sig {
    Sig { canon, accepted: &[], signer, stamp: Stamp::Ms, window_ms: WINDOW_60S, carrier: Carrier::Body { sig: "signature", ts: "timestamp", key: None }, key: KeySource::Node, echo: None }
}
const fn live_hdr(tag: &'static str, parts: &'static [Part]) -> Sig {
    Sig { canon: Canon::Pipe(tag, parts), accepted: &[], signer: Signer::Header, stamp: Stamp::Ms, window_ms: WINDOW_60S, carrier: Carrier::Body { sig: "signature", ts: "timestamp", key: None }, key: KeySource::LiveOnly, echo: None }
}

const fn r(name: &'static str, method: Method, path: &'static str, auth: Auth) -> Route {
    Route { name, method, path, auth, request_id: false, header: None, presence: false }
}
/// A route that reads a contact QR's presence proof (1349e, `x-arego-presence`).
const fn rpr(name: &'static str, method: Method, path: &'static str, auth: Auth) -> Route {
    Route { name, method, path, auth, request_id: false, header: None, presence: true }
}
/// A route that reads the `x-support-request` id (6095): a retry with the
/// same id finds the ticket already standing instead of making a second one.
const fn rid(name: &'static str, method: Method, path: &'static str, auth: Auth) -> Route {
    Route { name, method, path, auth, request_id: true, header: None, presence: false }
}
/// A route with one fixed header (6097aw).
const fn rh(name: &'static str, method: Method, path: &'static str, auth: Auth, header: (&'static str, &'static str)) -> Route {
    Route { name, method, path, auth, request_id: false, header: Some(header), presence: false }
}

use Auth::*;
use Method::*;

const PAYLOAD_KEY: Sig = Sig {
    canon: Canon::Pipe("", &[]),
    accepted: &[],
    signer: Signer::Payload,
    stamp: Stamp::Ms,
    window_ms: WINDOW_5M,
    carrier: Carrier::Body { sig: "signature", ts: "timestamp", key: None },
    key: KeySource::LiveOrSupplied,
    echo: None,
};
const fn payload(tag: &'static str) -> Sig {
    Sig { canon: Canon::Pipe(tag, &[Id, P(0), Ts]), ..PAYLOAD_KEY }
}

pub static ROUTES: &[Route] = &[
    // ── contacts (18544–19052) ─────────────────────────────────────────────
    // senderId and key come from the base64 JSON `payload` {deviceId, publicKeyJwk}.
    r("sym-pairing", Post, "/sym-pairing/{}", Signed(payload("sym-pairing"))),
    r("contact-request", Post, "/contact-request/{}", Signed(payload("contact-request"))),
    r("contact-share", Post, "/contact-share/{}", Signed(payload("contact-share"))),
    r("sym-removal", Post, "/sym-removal/{}", Signed(body(Canon::Pipe("sym-removal", &[Id, P(0), Ts]), "deviceId", Some("publicKeyJwk"), Stamp::Ms, WINDOW_5M))),
    r("contact-request-policy-get", Get, "/contact-request-policy/{}", Signed(get("contact-request-policy", &[P(0), Ts], Signer::Path(0), WINDOW_5M))),
    r("contact-request-policy", Post, "/contact-request-policy", Signed(body(Canon::Pipe("contact-request-policy", &[Id, B("accept"), Ts]), "deviceId", Some("publicKeyJwk"), Stamp::Ms, WINDOW_5M))),
    r("contact-request-state", Post, "/contact-request-policy/state", Signed(body(Canon::Pipe("contact-request-state", &[Id, F("house"), F("link"), F("houses"), Ts]), "deviceId", Some("publicKeyJwk"), Stamp::Ms, WINDOW_5M))),
    r("contact-ban-set", Post, "/contact-ban", Signed(hdr("contact-ban-set", &[Id, F("target_id"), Ts], "blocker_public_key_jwk"))),
    r("contact-ban-revoke", Post, "/contact-ban/revoke", Signed(hdr("contact-ban-revoke", &[Id, F("target_id"), Ts], "blocker_public_key_jwk"))),
    r("is-child-lookup", Post, "/is-child/lookup", Signed(live_hdr("is-child-lookup", &[Id, Ts]))),
    // ── one-time codes, TURN (18322–18458) ─────────────────────────────────
    r("turn-credentials", Get, "/turn-credentials", Session),
    r("code-create", Post, "/code", Session),
    rpr("code-redeem", Get, "/code/{}", Session),
    // ── house register, subscription, founder (20145–20736) ────────────────
    r("register-space", Post, "/spaces", Signed(pipe("register-space", &[F("space_id"), Id, Ts], "gruender_id", "gruender_public_key_jwk"))),
    r("space-sub-init", Post, "/spaces/{}/subscription", Signed(pipe("space-sub-init", &[P(0), Id, Ts], "gruender_id", "gruender_public_key_jwk"))),
    r("space-sub-get", Get, "/spaces/{}/subscription", Session),
    r("space-pay", Post, "/spaces/{}/pay", Signed(pipe("space-pay", &[P(0), Id, Ts], "gruender_id", "gruender_public_key_jwk"))),
    r("space-founder-gone-action", Post, "/spaces/{}/founder-gone-action", Signed(pipe("space-founder-gone-action", &[P(0), Id, F("action"), Ts], "device_id", "public_key_jwk"))),
    r("space-autorenew", Post, "/spaces/{}/auto-renew", Signed(pipe("space-autorenew", &[P(0), Id, Ts], "gruender_id", "gruender_public_key_jwk"))),
    r("desktop-update", Get, "/api/desktop-update", Session),
    r("spaces-tags", Get, "/spaces/tags", Session),
    r("spaces-search", Get, "/spaces", Session),
    r("space-join-identity", Get, "/spaces/join-identity/{}", Session),
    r("delete-space", Delete, "/spaces/{}", Signed(pipe("delete-space", &[P(0), Id, Ts], "gruender_id", "gruender_public_key_jwk"))),
    r("space-purge", Post, "/spaces/{}/purge", Signed(pipe("space-purge", &[P(0), Id, Ts], "gruender_id", "gruender_public_key_jwk"))),
    r("space-alive", Post, "/spaces/{}/alive", Signed(body(Canon::Pipe("space-alive", &[P(0), Id, Ts]), "by", None, Stamp::Ms, WINDOW_5M))),
    // ── joining (21077–21548) ──────────────────────────────────────────────
    r("join-request", Post, "/join-request", Signed(pipe("join-request", &[Id, F("space_id"), F("gruender_id"), Ts], "user_id", "user_public_key_jwk"))),
    r("join-requests-mine", Get, "/join-requests/mine/{}", Signed(get("join-requests-mine", &[P(0), Ts], Signer::Path(0), WINDOW_5M))),
    r("join-request-ack", Post, "/join-request/ack", Signed(pipe("join-request-ack", &[Id, F("space_id"), Ts], "user_id", "user_public_key_jwk"))),
    r("join-requests", Get, "/join-requests/{}", Signed(get("join-requests", &[P(0), Ts], Signer::Path(0), WINDOW_5M))),
    r("join-respond", Post, "/join-request/respond", Signed(pipe("join-respond", &[Id, F("user_id"), F("space_id"), F("action"), Ts], "gruender_id", "gruender_public_key_jwk"))),
    // ── house traffic. 5530a: our server refuses `space-sync`, `space-node-send`,
    // `space-sender-key-share`, `space-sync-request` and `space-node-olm`; the
    // names stay as the requests the house line carries to the node
    // (`house-sync-line.ts`, `ffi_house_node.rs`).
    r("space-sync", Post, "/space-sync", Session),
    r("space-admission", Post, "/space-admission", Session),
    r("space-ban-closed", Post, "/space-ban/closed", Session),
    r("space-node-send", Post, "/space-node-send", Session),
    r("space-sender-key-share", Post, "/space-sender-key-share", SessionOrSigned(Sig {
        canon: Canon::Pipe("space-sender-key-share", &[D(&["payload", "space_id"]), Id, F("target_user_id"), Ts]),
        // the signer is the envelope's named sender (server 23987), not a top-level field.
        signer: Signer::BodyPath(&["payload", "sender_device_id"]),
        ..body(Canon::Concat(&[]), "sender_id", Some("sender_public_key_jwk"), Stamp::Ms, WINDOW_5M)
    })),
    r("space-channel-acl", Post, "/space-channel-acl", SignedWithToken(pipe("space-channel-acl", &[F("space_id"), Id, F("version"), AclsHash("acls"), Ts], "gruender_id", "gruender_public_key_jwk"))),
    r("space-sync-request", Post, "/space-sync-request", SessionOrSigned(pipe("space-sync-request", &[F("space_id"), Id, Ts], "requester_id", "requester_public_key_jwk"))),
    // ── moderation (21990–22814), 60 s ─────────────────────────────────────
    r("soft-block-set", Post, "/soft-block", Signed(Sig {
        accepted: &[
            Canon::Pipe("soft-block-set:v2", &[Id, F("device_id"), F("scope"), F("scope_target"), F("duration_days"), E("reason"), Ts]),
            Canon::Pipe("soft-block-set", &[Id, F("device_id"), F("scope"), F("scope_target"), Ts]),
        ],
        echo: Some("set_by"),
        ..hdr("soft-block-set:v3", &[Id, F("device_id"), F("scope"), F("scope_target"), F("duration_days"), F("reason_sealed"), Ts], "set_by_public_key_jwk")
    })),
    r("soft-blocks-list", Get, "/soft-blocks", Signed(get("soft-blocks-list", &[Id, Q("device_id"), Ts], Signer::Header, WINDOW_60S))),
    r("soft-block-revoke", Post, "/soft-block/{}/revoke", Signed(Sig { echo: Some("revoked_by"), ..hdr("soft-block-revoke", &[Id, P(0), Ts], "revoked_by_public_key_jwk") })),
    r("space-ban-set", Post, "/space-ban", Signed(Sig {
        accepted: &[
            Canon::Pipe("space-ban-set:v2", &[Id, F("space_id"), F("device_id"), E("reason"), Ts]),
            Canon::Pipe("space-ban-set", &[Id, F("space_id"), F("device_id"), Ts]),
        ],
        echo: Some("set_by"),
        ..hdr("space-ban-set:v3", &[Id, F("space_id"), F("device_id"), F("until"), E("objection_contact"), Ts], "set_by_public_key_jwk")
    })),
    r("space-bans-for-user", Get, "/space-bans-for-user", Signed(get("space-bans-for-user", &[Id, Q("device_id"), Ts], Signer::Header, WINDOW_60S))),
    r("space-bans-list", Get, "/space-bans", Signed(get("space-bans-list", &[Id, Q("space_id"), Ts], Signer::Header, WINDOW_60S))),
    r("space-ban-revoke", Post, "/space-ban/{}/revoke", Signed(Sig { echo: Some("revoked_by"), ..hdr("space-ban-revoke", &[Id, P(0), Ts], "revoked_by_public_key_jwk") })),
    // ── house nodes (22913–23763), 60 s ────────────────────────────────────
    r("space-node-announce", Post, "/space-node/announce", NodeKey(node(Canon::Pipe("announce", &[F("token"), Ts]), Signer::Body("token")))),
    r("space-node-claim", Post, "/space-node/claim", Signed(Sig { echo: Some("claimed_by"), ..live_hdr("claim", &[F("token"), F("space_id"), Id, Ts]) })),
    r("space-node-confirm", Post, "/space-node/confirm", NodeKey(node(Canon::Pipe("confirm", &[F("token"), F("space_id"), Ts]), Signer::Body("token")))),
    r("space-node-grant", Post, "/space-node/grant", Signed(Sig {
        echo: Some("granted_by"),
        ..live_hdr("space-node-grant", &[F("space_id"), F("node_id"), Id, D(&["grant", "issued_at"]), B2("grant", "active"), Ts])
    })),
    r("list-nodes", Get, "/space-nodes", Signed(get("list-nodes", &[Q("space_id"), Id, Ts], Signer::Header, WINDOW_60S))),
    r("space-node-olm", Post, "/space-node/olm", SessionOrSigned(Sig {
        canon: Canon::Pipe("space-node-olm", &[F("space_id"), Id, F("node_id"), Ts]),
        window_ms: WINDOW_5M,
        ..body(Canon::Concat(&[]), "sender", Some("sender_public_key_jwk"), Stamp::Ms, WINDOW_5M)
    })),
    r("space-node-revoke", Delete, "/space-node/{}", Signed(Sig { echo: Some("revoked_by"), ..live_hdr("revoke", &[P(0), Id, Ts]) })),
    r("space-node-relabel", Post, "/space-node-label", Signed(Sig { echo: Some("renamed_by"), ..live_hdr("relabel", &[F("node_id"), F("label"), Id, Ts]) })),
    // ── invitations (24315–24668) ──────────────────────────────────────────
    r("invite-create", Post, "/invite", Signed(pipe("invite-create", &[F("spaceId"), Id, Ts], "founderId", "founder_public_key_jwk"))),
    r("invite-lookup", Get, "/invite/{}", Session),
    r("invite-delete", Delete, "/invite/{}", Signed(pipe("invite-delete", &[PUp(0), Id, Ts], "founderId", "founder_public_key_jwk"))),
    r("invite-heartbeat", Post, "/invite/heartbeat", Signed(pipe("invite-heartbeat", &[Id, Ts], "founderId", "founder_public_key_jwk"))),
    // 4007ag: the founder's current „Beitritts-Angaben" on every open code of the house.
    r("invite-join-identity", Post, "/invite/join-identity", Signed(pipe("invite-join-identity", &[F("spaceId"), F("joinIdentity"), Id, Ts], "founderId", "founder_public_key_jwk"))),
    // ── support (24737–25480) ──────────────────────────────────────────────
    // `rid`: the handler reads `readSupportRequestId(req.headers['x-support-request'])`
    // (message, report, followup; 2786d).
    rid("support-message", Post, "/support/message", Session),
    r("support-report-proof", Post, "/support/report-proof", SessionAndSigned(Sig {
        canon: Canon::Concat(&[L("aregoland/report-proof/v1|"), Id, L("|"), F("fingerprint")]),
        // 24737: the caller is the token's device; the string has no stamp.
        ..body(Canon::Concat(&[]), "device_id", Some("public_key_jwk"), Stamp::None, WINDOW_5M)
    })),
    rid("support-report", Post, "/support/report", Session),
    r("support-diagnostics", Post, "/support/diagnostics", Session),
    // „Jetzt senden" (3329af): the same door, the kind as a header so the
    // server's manual brake (six an hour) bites before the body is read.
    rh("support-diagnostics-manual", Post, "/support/diagnostics", Session, ("x-diagnostics-kind", "manual")),
    rid("support-followup", Post, "/support/followup", Session),
    r("support-done", Post, "/support/done", Session),
    r("support-found", Post, "/support/found", Session),
    r("support-answers", Get, "/support/answers", Session),
    r("support-answers-ack", Post, "/support/answers/ack", Session),
    // The wishes for Aregoland and the word list (7240, signaling-server/public-wishes.js).
    r("public-wishes-state", Get, "/public-wishes/state", Session),
    r("public-wishes-list", Get, "/public-wishes/list", Session),
    r("public-wishes-wish", Get, "/public-wishes/wish/{}", Session),
    r("public-wishes-picture", Get, "/public-wishes/picture/{}", Session),
    r("public-wishes-vote", Post, "/public-wishes/vote", Session),
    r("public-wishes-pick", Post, "/public-wishes/pick", Session),
    r("public-wishes-bell", Post, "/public-wishes/bell", Session),
    r("public-wishes-seen", Post, "/public-wishes/seen", Session),
    r("public-wishes-write", Post, "/public-wishes/write", Session),
    r("public-wishes-report", Post, "/public-wishes/report", Session),
    r("word-list", Get, "/word-list", Session),
    r("word-list-suggest", Post, "/word-list/suggest", Session),
    r("admin-haus-stats", Get, "/admin/haus-stats", Session),
    // ── house address, founder hand-over (25496–26534) ─────────────────────
    r("space-protection-request", Post, "/space-protection-request", Session),
    r("space-founder-transfer-list", Get, "/space-founder-transfer", Session),
    r("space-founder-transfer-request", Post, "/space-founder-transfer-request", Signed(pipe("space-founder-transfer-request", &[F("space_id"), Id, F("neuer_gruender_id"), Ts], "gruender_id", "gruender_public_key_jwk"))),
    r("space-founder-transfer-withdraw", Post, "/space-founder-transfer-withdraw", Signed(pipe("space-founder-transfer-withdraw", &[F("space_id"), F("request_id"), Id, Ts], "gruender_id", "gruender_public_key_jwk"))),
    r("space-founder-transfer-accept", Post, "/space-founder-transfer-accept", Signed(pipe("space-founder-transfer-accept", &[F("space_id"), F("request_id"), Id, Ts], "device_id", "public_key_jwk"))),
    // Two signatures over one string: old_signature (old_id) and new_signature (new_id); the core signs as new_id.
    r("space-founder-continue", Post, "/space-founder-continue", Signed(Sig {
        carrier: Carrier::Body { sig: "new_signature", ts: "timestamp", key: Some("new_public_key_jwk") },
        ..pipe("space-founder-continue", &[F("space_id"), F("old_id"), Id, Ts], "new_id", "new_public_key_jwk")
    })),
    r("space-member-continue-verify", Post, "/space-member-continue/verify", Signed(pipe("space-member-continue-verify", &[Id, D(&["statement", "space_id"]), D(&["statement", "old", "device_id"]), D(&["statement", "next", "device_id"]), D(&["statement", "at"]), Ts], "caller_id", "public_key_jwk"))),
    // ── who am I (28093) ───────────────────────────────────────────────────
    r("whoami-proof", Post, "/whoami/{}", Signed(Sig {
        canon: Canon::Concat(&[P(0), L("whoami"), Ts]),
        accepted: &[],
        signer: Signer::Path(0),
        stamp: Stamp::Ms,
        window_ms: WINDOW_5M,
        carrier: Carrier::Body { sig: "sig", ts: "ts", key: Some("pubkey") },
        key: KeySource::LiveOrSupplied,
        echo: None,
    })),
    // ── children, guardians (28402–30690) ──────────────────────────────────
    r("child-link", Post, "/child-link", Signed(Sig {
        canon: Canon::Concat(&[Id, L("child_link"), F("parent_id"), Ts, L("."), F("link_ticket")]),
        ..cat(&[], "child_id", Some("child_public_key_jwk"))
    })),
    // The same door as the guardian calls it (1353d, 4478b): the body carries
    // three proofs of its own — the child's request, the guardian's yes and,
    // where one sits already, the other guardian's consent (card 2
    // `childLinkPending` `confirmBody`) —, so nothing is signed on the way.
    r("child-link-confirm", Post, "/child-link", Open),
    r("child-remove-device", Post, "/child-remove-device", Signed(cat(&[F("child_id"), L("child_remove_device"), Ts], "guardian_id", Some("guardian_public_key_jwk")))),
    r("child-unlink", Post, "/child-unlink", Signed(cat(&[F("child_id"), L("child_unlink"), Ts], "guardian_id", Some("guardian_public_key_jwk")))),
    r("child-remove-co-guardian", Post, "/child-remove-co-guardian", Signed(cat(&[F("child_id"), L("child_remove_co_guardian"), F("target_guardian_id"), Ts], "guardian_id", Some("guardian_public_key_jwk")))),
    r("fsk-self-set", Post, "/fsk/self-set", Signed(cat(&[Id, L("fsk_self_set"), F("fsk_level"), Ts], "device_id", Some("public_key_jwk")))),
    r("child-settings-update", Post, "/child-settings/update", Signed(Sig {
        accepted: &[Canon::Concat(&[F("child_id"), F("kategorie"), Ts])],
        ..cat(&[F("child_id"), L("guardian_setting"), F("kategorie"), L("|"), Ts, L("|"), F("fsk_level"), L("|"), F("payload_encrypted")], "guardian_id", None)
    })),
    r("child-account-anchor", Post, "/child-settings/account-anchor", Signed(cat(&[F("child_id"), L("child_account_anchor"), Ts], "guardian_id", Some("guardian_public_key_jwk")))),
    r("child-approve-contact", Post, "/child-settings/approve-contact", Signed(cat(&[F("child_id"), L("approve_contact"), F("contact_device_id"), Ts, F("display_name_encrypted")], "parent_id", None))),
    r("child-approve-space-join", Post, "/child-settings/approve-space-join", Signed(cat(&[F("child_id"), L("approve_space_join"), F("space_id"), F("gruender_id"), Ts, F("sealed"), F("space_name_encrypted")], "parent_id", Some("parent_public_key_jwk")))),
    r("child-remove-guardian", Post, "/child-settings/remove-guardian", Signed(cat(&[Id, L("remove_guardian"), F("guardian_id"), Ts], "child_id", Some("public_key_jwk")))),
    r("child-settings-export", Get, "/child-settings/export/{}", Signed(get_cat(&[P(0), L("export"), Ts], Signer::Query("requester_id"), KeySource::LiveOnly))),
    r("account-export", Get, "/account/export/{}", Signed(get_cat(&[P(0), L("account_export"), Ts], Signer::Query("requester_id"), KeySource::LiveOrSupplied))),
    r("child-settings-get", Get, "/child-settings/{}", Signed(get_cat(&[P(0), L("child_settings"), Ts], Signer::Query("requester_id"), KeySource::LiveOnly))),
    r("child-settings", Post, "/child-settings", Signed(cat(&[F("child_id"), L("child_settings"), Switches, Ts], "parent_id", None))),
    r("child-device-holds", Post, "/child-settings/device-holds", Signed(cat(&[Id, L("child_device_holds"), Ts], "guardian_id", Some("guardian_public_key_jwk")))),
    r("child-device-hold-answer", Post, "/child-settings/device-holds", Signed(cat(&[Id, L("child_device_hold_answer"), F("child_id"), F("target_id"), YesNo("approve"), Ts], "guardian_id", Some("guardian_public_key_jwk")))),
    // ── account, identity (30845–33635) ────────────────────────────────────
    // 589e: the attestation nonce a new device key bakes in, before any key
    // exists — no proof (4476x).
    r("attestation-challenge", Post, "/attestation/challenge", Open),
    // The account behind an anchor, for a device about to join it: asked before
    // the device belongs to anything — no proof (4476bu).
    r("eudi-recover", Post, "/eudi/recover", Open),
    r("eudi-sandbox-start", Post, "/eudi/sandbox/start", Signed(cat(&[Id, L("eudi_sandbox_start"), Ts], "device_id", Some("public_key_jwk")))),
    r("eudi-register", Post, "/eudi/register", Signed(cat(&[Id, L("eudi_register"), F("eudi_hash"), Ts], "device_id", Some("public_key_jwk")))),
    // 31390: the token of any proven caller; the signature only without one.
    r("identity-list", Post, "/identity/list", SessionElseSigned(cat(&[Id, L("identity_list"), F("eudi_hash"), Ts], "device_id", Some("public_key_jwk")))),
    r("identity-link", Post, "/identity/link", SessionOrSigned(cat(&[Id, L("identity_link"), F("eudi_hash"), Ts], "device_id", Some("public_key_jwk")))),
    r("identity-link-vault", Post, "/identity/link-vault", Signed(cat(&[Id, L("identity_link_vault"), F("eudi_hash"), F("target_device_id"), Ts], "device_id", Some("public_key_jwk")))),
    r("identity-unlink-vault", Post, "/identity/unlink-vault", Signed(cat(&[Id, L("identity_unlink_vault"), F("eudi_hash"), F("target_device_id"), Ts], "device_id", Some("public_key_jwk")))),
    // ms stamp (server `Number(timestamp)`; the extension sends `String(Date.now())`, engine.ts 186).
    r("identity-vault-peers", Post, "/identity/vault-peers", Signed(body(Canon::Concat(&[Id, L("vault_peers"), Ts]), "device_id", Some("public_key_jwk"), Stamp::Ms, WINDOW_5M))),
    r("identity-unlink", Post, "/identity/unlink", Signed(cat(&[Id, L("identity_unlink"), F("eudi_hash"), F("target_device_id"), Ts], "device_id", Some("public_key_jwk")))),
    r("identity-revoke", Post, "/identity/revoke", Signed(Sig {
        carrier: Carrier::Body { sig: "signature", ts: "issued_at", key: Some("public_key_jwk") },
        ..cat(&[F("target_device_id"), L("device-revoke"), Id, Ts], "issuer_device_id", Some("public_key_jwk"))
    })),
    r("identity-revocation-check", Post, "/identity/revocation-check", SessionOrSigned(cat(&[Id, L("device-revocation-check"), Ts], "device_id", Some("public_key_jwk")))),
    r("identity-revocation-clear", Post, "/identity/revocation-clear", SessionOrSigned(cat(&[Id, L("device-revoke-clear"), Ts], "device_id", Some("public_key_jwk")))),
    r("identity-suspend", Post, "/identity/suspend", Signed(Sig {
        carrier: Carrier::Body { sig: "signature", ts: "issued_at", key: Some("public_key_jwk") },
        ..cat(&[F("target_device_id"), L("device-suspend"), Id, Ts, F("proof_fingerprint")], "issuer_device_id", Some("public_key_jwk"))
    })),
    r("identity-suspension-check", Post, "/identity/suspension-check", SessionOrSigned(cat(&[Id, L("device-suspension-check"), Ts], "device_id", Some("public_key_jwk")))),
    r("identity-suspension-clear", Post, "/identity/suspension-clear", Signed(Sig {
        carrier: Carrier::Body { sig: "signature", ts: "issued_at", key: Some("public_key_jwk") },
        ..cat(&[Id, L("device-suspend-clear"), Ts], "device_id", Some("public_key_jwk"))
    })),
    r("identity-cloud-device-mode", Post, "/identity/cloud-device-mode", Signed(cat(&[Id, L("identity_cloud_mode"), F("eudi_hash"), F("target_device_id"), F("mode"), Ts], "device_id", Some("public_key_jwk")))),
    r("identity-separate", Post, "/identity/separate", Signed(cat(&[Id, L("identity_separate"), F("eudi_hash"), F("target_device_id"), Ts], "device_id", Some("public_key_jwk")))),
    r("identity-change-al-id", Post, "/identity/change-al-id", Signed(cat(&[Id, L("al_id_change"), Ts], "device_id", Some("public_key_jwk")))),
    r("identity-wish-al-id", Post, "/identity/wish-al-id", Signed(cat(&[Id, L("al_id_wish"), F("al_id"), Ts], "device_id", Some("public_key_jwk")))),
    r("identity-redeem-al-id-voucher", Post, "/identity/redeem-al-id-voucher", Signed(cat(&[Id, L("al_id_voucher"), F("code"), F("wish"), Ts], "device_id", Some("public_key_jwk")))),
    r("identity-al-id-available", Post, "/identity/al-id-available", Session),
    r("identity-confirm-device", Post, "/identity/confirm-device", Signed(cat(&[Id, L("device_confirm"), F("eudi_hash"), Ts], "device_id", Some("public_key_jwk")))),
    r("identity-device-hold", Post, "/identity/device-hold", Signed(cat(&[Id, L("device_hold_"), F("action"), F("new_device_id"), Ts], "device_id", Some("public_key_jwk")))),
    r("account-delete", Post, "/account/delete", Signed(cat(&[Id, L("delete-account"), Ts], "device_id", Some("public_key_jwk")))),
    // ── age levels (33785–34063) ───────────────────────────────────────────
    r("fsk-heartbeat", Post, "/fsk/heartbeat", Signed(pipe("fsk-heartbeat", &[F("space_id"), Id, Ts], "gruender_id", "gruender_public_key_jwk"))),
    // The signed string carries normalizeFskLevels(fsk_stufen) — the set, not
    // the order a caller sent (3642at); the core normalises when it signs.
    r("space-fsk-set", Post, "/fsk/space-set", Signed(pipe("space-fsk-set", &[F("space_id"), Id, Ts, FskSet("fsk_stufen")], "gruender_id", "gruender_public_key_jwk"))),
    r("fsk-status", Get, "/fsk/status/{}", Signed(Sig {
        canon: Canon::Pipe("fsk-status", &[P(0), Q("gruender_id"), Ts]),
        accepted: &[],
        signer: Signer::Query("gruender_id"),
        stamp: Stamp::Ms,
        window_ms: WINDOW_5M,
        // 3642at: headers; the old query form is refused since 3999a.
        carrier: Carrier::Headers,
        key: KeySource::LiveOrSupplied,
        echo: None,
    })),
    // ── push and call (34321–35529): v2 strings, ISO stamps ────────────────
    r("push-register", Post, "/push/register", Signed(push("push-register", &[Id, F("provider"), Ts, F("token"), Opt("wake_key")]))),
    r("push-deregister", Delete, "/push/register", Signed(push("push-deregister", &[Id, Ts, F("token")]))),
    r("push-wakeup", Post, "/push/wakeup", Signed(push("push-wakeup", &[Id, F("target_device_id"), Ts, F("kind"), True("test"), Int("delay_ms")]))),
    r("push-sync-wakeup", Post, "/push/sync-wakeup", Signed(push("push-sync-wakeup", &[Id, F("target_device_id"), Ts, OptTrue("seen", "seen")]))),
    r("push-call", Post, "/push/call", Signed(push("push-call", &[Id, F("target_device_id"), F("room"), IsStr("callType", "video", "video", "audio"), Ts, OptEq("kind", "group")]))),
    r("call-guardian-targets", Post, "/call/guardian-targets", SessionOrSigned(push("call-guardian-targets", &[Id, F("target_device_id"), Ts]))),
    r("push-cancel", Post, "/push/cancel", Signed(push("push-cancel", &[Id, F("target_device_id"), F("room"), Ts]))),
    r("push-reject", Post, "/push/reject", Signed(push("push-reject", &[Id, F("target_device_id"), F("room"), Ts]))),
    r("push-accept", Post, "/push/accept", Signed(push("push-accept", &[Id, F("target_device_id"), F("room"), Ts]))),
    r("push-reminders", Post, "/push/reminders", Signed(push("push-reminders", &[Id, Ts, F("reminders")]))),
    // ── house call (35660) ─────────────────────────────────────────────────
    r("space-call-info", Get, "/space-call/{}/info", Session),
];

/// The test devices' routes (`testgeraete.js` 506–555), dev only. Compiled
/// only with `test-module` (card 0.130, 3653c), so their paths never reach a
/// store build, whichever module links this catalogue (the start module will
/// with card 6's own server calls, 4009); `scripts/check-store-bundle.mjs`
/// refuses `/testgeraete/` in a store bundle.
#[cfg(feature = "test-module")]
pub static TEST_ROUTES: &[Route] = &[
    r("testgeraete-rolle", Post, "/testgeraete/rolle", Session),
    r("testgeraete-partner", Get, "/testgeraete/partner", Session),
    r("testgeraete-ergebnis", Post, "/testgeraete/ergebnis", Session),
];
