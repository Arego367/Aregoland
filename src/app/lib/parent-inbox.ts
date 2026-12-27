/**
 * Verwalter-Inbox für fremde Anfragen an FSK 6/12 Kinder-Konten (Aufgabe 1021k).
 *
 * Storage-Modell:
 * - Auf dem Verwalter-Gerät: localStorage `aregoland_parent_inbox` enthält offene
 *   Anfragen für alle vom Verwalter betreuten Kinder.
 * - Auf dem Kind-Gerät: keine Inbox — fremde Anfragen werden nicht angezeigt,
 *   sondern direkt an die Verwalter-Geräte weitergeleitet (Bridge, 302).
 *
 * Workflow (302):
 * 1. Fremde Anfrage trifft am Kind-Gerät ein → `forwardStrangerRequestToGuardians`
 *    verschließt sie für jedes bekannte Verwalter-Gerät und schickt den Umschlag
 *    über die bereits authentifizierte Inbox-WebSocket zum Server; lokal wird
 *    nichts gepuffert.
 * 2. Server (`guardian_relay`-Handler) fächert den Umschlag via
 *    `pushToGuardianDevicesLive` an ALLE Verwalter-Geräte auf (372: reine
 *    Live-Zustellung + Weck-Ruf an offline Geräte, KEIN 24-h-Puffer — das
 *    Kind-Gerät wiederholt beim nächsten Versuch). Er kann ihn nicht öffnen.
 * 3. Verwalter-Gerät empfängt `child_guardian_relay`, öffnet den Umschlag
 *    (`openGuardianRelay`), prüft `isMyChild` und legt den Eintrag via
 *    `addPendingChildRequest` in die lokale Inbox.
 * 4. Verwalter-Inbox zeigt Anfrage in FamilyTab → Verwalter wählt Annehmen/Ablehnen.
 * 5. Annehmen: Kontakt landet als vom Verwalter genehmigt am Kind (markVerwalterApproved
 *    + signierter Push via /child-settings/approve-contact, 4.9/297).
 * 6. Ablehnen: Anfrage wird rein lokal verworfen, Absender erfährt nichts.
 *
 * 812: ALLE Kind→Verwalter-Meldungen dieser Datei laufen über denselben
 * verschlossenen Umschlag (`sendGuardianRelay`) — der Server sieht weder ihren
 * Inhalt noch, um welche der Meldungen es sich handelt.
 *
 * Fail-closed: ohne den signierten Verwalter-Freigabe-Pfad kommt nie ein Kontakt
 * beim Kind durch — der Bridge-Weg stellt nur die Sichtbarkeit beim Verwalter her.
 *
 * Since cover 4456 (pieces i, aa–ae) every rule of it is the core's (card 2's
 * part `parentInbox`, `core/src/cards/account/parent_inbox.rs`), asked in the
 * adapters `parent-inbox-requests.ts`, `-forwarding.ts`, `-space-joins.ts`,
 * `-group-joins.ts`, `-group-creates.ts` and `-calendar-invites.ts`. This file
 * is glue: the types, the keys declared at the door, the two bounds other
 * files name (`MAX_ID_LEN`, `MAX_GROUP_CREATE_MEMBERS` — the core enforces
 * both), and the re-exports.
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import { localKey } from "@/app/lib/local-store";

/** Declared at the door; the core reads and writes it (4456i). */
export const INBOX_KEY = localKey("aregoland_parent_inbox", {
  travels: "sender",
  how: "Das Kind-Gerät schickt jede Anfrage an JEDES Verwalter-Gerät.",
});

/** Längen-Grenzen der Bridge-Felder. Bis 812 kürzte der Server sie — er sieht sie jetzt nicht mehr. */
export const MAX_ID_LEN = 64;
// 4456i–ae: every other bound of the bridge fields (names 80, group names 200
// — 2950ah, the roster digest is signed over the full name —, titles and places
// 120, the sealed blob 4096, blob and bundle 5000) is the core's, `parent_inbox.rs`.

// 4456aa: what goes to the guardians — the tier's gate, each report's payload,
// the once-a-day mark, whether a report waits and the reason the child reads —
// is the core's (card 2's part `parentInbox`), asked in `parent-inbox-forwarding.ts`.
import {
  guardianRelayWaits, guardianAskReasonKey, forwardStrangerRequestToGuardians,
  requestContactApproval, notifyGuardiansIfChildCloudService, askedFromGroup, type GuardianRelaySent,
} from "@/app/lib/parent-inbox-forwarding";
export {
  guardianRelayWaits, guardianAskReasonKey, forwardStrangerRequestToGuardians,
  requestContactApproval, notifyGuardiansIfChildCloudService, askedFromGroup,
};
export type { GuardianRelaySent };

export interface PendingChildRequest {
  /** Eindeutige ID der Anfrage (Server-generiert oder lokal Random). */
  id: string;
  /** Aregoland-ID des Kindes für das die Anfrage gilt. */
  childId: string;
  /** Aregoland-ID des Anfragenden. */
  fromDeviceId: string;
  /** Anzeigename des Anfragenden (kann unverifiziert sein). */
  fromDisplayName: ShareableName;
  /** The AL-ID that came with the ask (the person's own word), shown when there is no name. */
  fromAlId?: string;
  /** Public-Key des Anfragenden — wird beim Annehmen als Kontakt am Kind gespeichert. */
  fromPublicKeyJwk?: JsonWebKey;
  /** Art der Anfrage: Nachricht, Anruf oder Kontakt-Verbindung (437). */
  kind: "message" | "call" | "connect";
  /** Bei kind="message": kurzer Vorschau-Text (optional). */
  preview?: string;
  /**
   * 1349e: true, wenn das KIND diese Bitte ausgelöst hat — es hat den Code des
   * anderen vor Ort gescannt. Die Gegenrichtung (jemand von draußen will an
   * das Kind heran) ist der Normalfall dieser Inbox und lässt das Feld weg.
   *
   * Der Unterschied gehört dem Verwalter, nicht der Mechanik: dieselbe Zeile
   * bedeutet einmal „ein Fremder klopft an" und einmal „dein Kind hat jemanden
   * getroffen und möchte ihn behalten". Wer beides gleich beschriftet, sagt
   * dem Verwalter in der Hälfte der Fälle etwas Falsches.
   */
  initiatedByChild?: boolean;
  /** 6660: with `initiatedByChild` — the child asked from a group chat, it scanned nothing. */
  fromGroup?: boolean;
  /** With `fromGroup`: that group's name; missing from an older app or an unnamed group. */
  groupName?: string;
  /** Empfangs-Zeitpunkt (Unix-ms). */
  receivedAt: number;
  /** 2943 D13: the child's relay_id — remembered once the request is answered. */
  relayId?: string;
  /**
   * 2958lw (0.1.88): accepted here, the yes waits in the delivery queue. The
   * card stays with „Antwort in Zustellung" instead of the two buttons and goes
   * with the child's receipt ({@link dropAnsweredChildRequests}).
   */
  answeredAt?: number;
}

/**
 * 2943 D13: The relay_ids of requests this device already answered (accepted
 * or rejected). The child re-sends a request until an ack arrives, and a copy
 * of the frame may come again; without this set an answered request would come
 * back into the inbox. Bounded (FIFO), so it never grows past a few KB.
 * Declared at the door; the core reads and writes it (4456i).
 */
export const ANSWERED_RELAY_KEY = localKey("aregoland_parent_inbox_answered", {
  stays: "transport",
  why: "Dedupe of relay_ids this guardian device already answered; every device keeps its own.",
});

// ── 2958ly: an answer on one guardian device clears the card on the others ──

/**
 * The child sends every request to EVERY guardian device, but the answer was
 * only known where it was given: the second device kept „Annehmen" /
 * „Ablehnen" for a request long decided. What travels now is only „this
 * request was answered, then" — never the answer itself (the grant travels in
 * its own pot, `call_grant`) — over the account's own sealed device sync.
 */
export interface ChildRequestAnswer {
  /** `${childId}|${fromDeviceId}` */
  id: string;
  childId: string;
  fromDeviceId: string;
  /** The child's relay_id of the answered request, when it had one. */
  relayId?: string;
  /** When it was answered (ISO) — the sync's comparison stamp. */
  answeredAt: string;
}

/** Declared at the door; the core reads and writes it (4456i). */
export const REQUEST_ANSWERS_KEY = localKey("aregoland_parent_inbox_answers", {
  travels: "pot",
  pot: "child_request_answer",
});

// 4456i: the contact inbox, the answered relay ids and the answers are the
// core's (card 2's part `parentInbox`) — asked in `parent-inbox-requests.ts`.
import {
  POT_CHILD_REQUEST_ANSWER, isChildRequestAnswered, loadPendingChildRequests, addPendingChildRequest,
  acceptPendingChildRequest, rejectPendingChildRequest, dropRequestsAnsweredElsewhere, initChildRequestAnswerSync,
} from "@/app/lib/parent-inbox-requests";
export {
  POT_CHILD_REQUEST_ANSWER, isChildRequestAnswered, loadPendingChildRequests, addPendingChildRequest,
  acceptPendingChildRequest, rejectPendingChildRequest, dropRequestsAnsweredElsewhere, initChildRequestAnswerSync,
};


// 2943 D13: the inboxes' caps (50 per child, 300 in all) and the held yes that
// answers a repeat are the core's (`cap_inbox`, `held` in `parent_inbox.rs`).

// ── Haus-Beitritts-Bitten eines FSK-<12-Kindes (Aufgabe 1129a) ───────────────

/** Declared at the door; the core reads and writes it (4456ab). */
export const SPACE_JOIN_INBOX_KEY = localKey("aregoland_parent_space_join_inbox", {
  travels: "sender",
  how: "Die Haus-Beitrittsbitte des Kindes geht an jedes Verwalter-Gerät.",
});

/**
 * 1129a — FSK-Treppe (FSK 0/6): Ein Kind unter 12 tritt keinem Haus allein bei
 * (Aras 1104t). Es darf den Knopf drücken; daraus wird eine Bitte an seine
 * Verwalter. Diese Bitten sammelt das Verwalter-Gerät hier; der Verwalter stimmt
 * in FamilyTab zu oder verwirft. Erst nach signierter Zustimmung entsteht die Beitrittsanfrage — und
 * zwar am Server (`POST /child-settings/approve-space-join`), nicht hier.
 */
export interface PendingChildSpaceJoinRequest {
  /** Eindeutige ID der Bitte. */
  id: string;
  /** Aregoland-ID des Kindes, das beitreten möchte. */
  childId: string;
  /** Haus, dem das Kind beitreten möchte. */
  spaceId: string;
  /** Anzeigename des Hauses (kann leer sein). */
  spaceName: string;
  /** Gründer des Hauses — an ihn geht die Beitrittsanfrage. */
  gruenderId: string;
  /**
   * Der vom KIND für den Gründer verschlossene Namens-/Kennungs-Blob. Der
   * Verwalter reicht ihn beim Zustimmen unverändert weiter — lesen kann ihn nur
   * der Gründer, und die Verwalter-Signatur deckt ihn mit ab (811e).
   */
  sealed: string;
  /**
   * 1291: Das Pre-Key-Bündel des KINDES, für den Gründer. Es reist unverschlossen
   * (öffentliches, selbst-beweisendes Material) und steht bewusst AUSSERHALB der
   * Verwalter-Signatur: wer es austauscht, erreicht nichts — der Gründer prüft es
   * gegen die Kind-Kennung und verwirft alles andere. Wer es WEGLÄSST, drückt das
   * Kind auf den alten Weg zurück (Erstkontakt erst über die Meta-Leitung), und
   * genau das konnte er vorher auch.
   */
  bundle?: unknown;
  /**
   * 2945ao: the house lies above the child's level — the card says so. Comes
   * from the child's device (it learned it from the server's `needsGuardian`);
   * a display only, the server decides the level itself.
   */
  aboveLevel?: boolean;
  /** Empfangs-Zeitpunkt (Unix-ms). */
  requestedAt: number;
  /**
   * 1979e (0.1.88): Wann der Verwalter diese Bitte beantwortet hat — sein Ja
   * liegt seitdem in der Zustell-Warteschlange und wartet auf die Quittung des
   * Kindes.
   *
   * Die Bitte fliegt beim Tippen NICHT mehr aus dem Postfach: 0.1.68 —
   * „verschwindet die Einladung im Moment des Tippens, ist das genau der Fall,
   * von dem nie jemand erfährt." Sie bleibt stehen, wo sie stand, die zwei
   * Knöpfe weichen der Zustands-Zeile, und sie geht, wenn die Quittung kommt.
   * Als OFFEN zählt sie dann nicht mehr — das Abzeichen zählt, was noch eine
   * Antwort will, und eine beantwortete Bitte will keine.
   */
  answeredAt?: number;
}

// 4456ab: the house join inbox and the child's ask are the core's (card 2's
// part `parentInbox`), asked in `parent-inbox-space-joins.ts`.
import {
  loadPendingChildSpaceJoinRequests, addPendingChildSpaceJoinRequest, markPendingChildSpaceJoinRequestAnswered,
  removePendingChildSpaceJoinRequest, requestSpaceJoinApproval,
} from "@/app/lib/parent-inbox-space-joins";
export {
  loadPendingChildSpaceJoinRequests, addPendingChildSpaceJoinRequest, markPendingChildSpaceJoinRequestAnswered,
  removePendingChildSpaceJoinRequest, requestSpaceJoinApproval,
};


// ── 1730: A child under 12 is invited into a group ──────────────────────────
//
// Aras (1703x): „Natürlich soll es aufnehmen. […] Natürlich wenn es ein
// Verwalter hat, muss die Anfrage erst an Verwalter gehen." The invitation
// stays on the child device (`group-guardian-admission.ts`); what travels here
// is only what the guardian needs to decide: which group, who invites, who is in
// it. Same shape as the Haus join request (1129a).

/** Declared at the door; the core reads and writes it (4456ac). */
export const GROUP_JOIN_INBOX_KEY = localKey("aregoland_parent_group_join_inbox", {
  travels: "sender",
  how: "Das Kind-Gerät schickt die Gruppen-Einladung an jedes Verwalter-Gerät.",
});

// 4456ac/ad: how many members travel by name (16), their bounds (ids 64, names
// 40) and the names that fall to fit the envelope (2025) — the core's,
// `parent_inbox.rs`.

export interface PendingChildGroupJoinMember {
  deviceId: string;
  /** Snapshot as the invitation carried it; the inbox resolves when rendering (0.1.60). */
  displayName: ShareableName;
}

export interface PendingChildGroupJoinRequest {
  /** Unique id of the request. */
  id: string;
  /** Aregoland-ID of the invited child device — the approval goes back to it. */
  childId: string;
  /** The group. */
  groupId: string;
  /** Group name as the invitation carried it (may be empty). */
  groupName: string;
  /** Who invited. */
  inviterId: string;
  inviterName: ShareableName;
  /** The other members, without the child, at most 16. */
  members: PendingChildGroupJoinMember[];
  /** All members without the child, even those not listed by name. */
  memberCount: number;
  /**
   * 2950e: digest of the roster the child holds (`groupJoinRosterDigest`) —
   * the guardian's yes is signed over it, so it never takes in another list.
   * Absent on a request from an app before 2950.
   */
  rosterDigest?: string;
  /** Arrival time (Unix ms). */
  requestedAt: number;
  /**
   * 1979e (0.1.88): Wann der Verwalter diese Bitte beantwortet hat — sein Ja
   * liegt seitdem in der Zustell-Warteschlange und wartet auf die Quittung des
   * Kindes.
   *
   * Die Bitte fliegt beim Tippen NICHT mehr aus dem Postfach: 0.1.68 —
   * „verschwindet die Einladung im Moment des Tippens, ist das genau der Fall,
   * von dem nie jemand erfährt." Sie bleibt stehen, wo sie stand, die zwei
   * Knöpfe weichen der Zustands-Zeile, und sie geht, wenn die Quittung kommt.
   * Als OFFEN zählt sie dann nicht mehr — das Abzeichen zählt, was noch eine
   * Antwort will, und eine beantwortete Bitte will keine.
   */
  answeredAt?: number;
}

// 4456ac: the group invitation inbox and the child's ask are the core's (card
// 2's part `parentInbox`), asked in `parent-inbox-group-joins.ts`.
import {
  loadPendingChildGroupJoinRequests, addPendingChildGroupJoinRequest, markPendingChildGroupJoinRequestAnswered,
  removePendingChildGroupJoinRequest, requestGroupJoinApproval,
} from "@/app/lib/parent-inbox-group-joins";
export {
  loadPendingChildGroupJoinRequests, addPendingChildGroupJoinRequest, markPendingChildGroupJoinRequestAnswered,
  removePendingChildGroupJoinRequest, requestGroupJoinApproval,
};


// ── 1730o: A child under 12 wants to CREATE a group ─────────────────────────
//
// Aras (1730n): „Unter 12 durch Verwalter, über 12 selber" — for creating as
// for everything. The wish waits on the child device
// (`group-guardian-admission.ts`, `HeldGroupCreation`); what travels is what the
// guardian decides about: the name and who would be in it.

/** Declared at the door; the core reads and writes it (4456ad). */
export const GROUP_CREATE_INBOX_KEY = localKey("aregoland_parent_group_create_inbox", {
  travels: "sender",
  how: "Das Kind-Gerät schickt den Wunsch, eine Gruppe anzulegen, an jedes Verwalter-Gerät.",
});

/**
 * The outer cap on how many members a wish to create may carry. ALL of them
 * travel — the guardian's yes is bound to exactly this list
 * (`groupCreationDigest`), so he has to see every one, not a shortened list.
 *
 * 2025: THIS NUMBER IS NOT THE LIMIT, only a bound on the list a person builds.
 * Whether a wish fits is asked of the envelope ({@link groupCreateWishFits}) —
 * thirty members do NOT „stay well below" it, as the sentence here used to
 * claim against the server's 8192: from nineteen on they burst it.
 */
export const MAX_GROUP_CREATE_MEMBERS = 30;

export interface PendingChildGroupCreateRequest {
  /** Unique id of the inbox entry. */
  id: string;
  /** Aregoland-ID of the child device that asked — the yes goes back to it. */
  childId: string;
  /** The wish on the child device (`HeldGroupCreation.requestId`). */
  requestId: string;
  groupName: string;
  /** Every member the child chose, the child itself not included. */
  members: PendingChildGroupJoinMember[];
  requestedAt: number;
  /**
   * 1979e (0.1.88): Wann der Verwalter diese Bitte beantwortet hat — sein Ja
   * liegt seitdem in der Zustell-Warteschlange und wartet auf die Quittung des
   * Kindes.
   *
   * Die Bitte fliegt beim Tippen NICHT mehr aus dem Postfach: 0.1.68 —
   * „verschwindet die Einladung im Moment des Tippens, ist das genau der Fall,
   * von dem nie jemand erfährt." Sie bleibt stehen, wo sie stand, die zwei
   * Knöpfe weichen der Zustands-Zeile, und sie geht, wenn die Quittung kommt.
   * Als OFFEN zählt sie dann nicht mehr — das Abzeichen zählt, was noch eine
   * Antwort will, und eine beantwortete Bitte will keine.
   */
  answeredAt?: number;
}

// 4456ad: the group creation inbox, the child's wish and its withdrawal, and
// the sweep of the answered cards over all five inboxes are the core's (card
// 2's part `parentInbox`), asked in `parent-inbox-group-creates.ts`.
import {
  loadPendingChildGroupCreateRequests, addPendingChildGroupCreateRequest, markPendingChildGroupCreateRequestAnswered,
  removePendingChildGroupCreateRequest, withdrawPendingChildGroupCreateRequest, requestGroupCreateApproval,
  sendGroupCreateWithdrawal, groupCreateWishFits, dropAnsweredChildRequests,
} from "@/app/lib/parent-inbox-group-creates";
export {
  loadPendingChildGroupCreateRequests, addPendingChildGroupCreateRequest, markPendingChildGroupCreateRequestAnswered,
  removePendingChildGroupCreateRequest, withdrawPendingChildGroupCreateRequest, requestGroupCreateApproval,
  sendGroupCreateWithdrawal, groupCreateWishFits, dropAnsweredChildRequests,
};

// ── 4175: an appointment invitation for a child under 12 ────────────────────
//
// Aras (4175e): „Beim Kinder unter 12 soll die Einladung an Elternteil gehen".
// The invitation waits on the child device (`calendar-guardian-hold.ts`); what
// travels is what the guardian decides about: the appointment, who invites,
// from which group. His yes is signed over the digest the child computed and
// comes back through the delivery queue; a no stays here — the child keeps
// nothing shown, and the inviter learns nothing (P9).

/** Declared at the door; the core reads and writes it (4456ae). */
export const CALENDAR_INVITE_INBOX_KEY = localKey("aregoland_parent_calendar_invite_inbox", {
  travels: "sender",
  how: "Das Kind-Gerät schickt die Termin-Einladung an jedes Verwalter-Gerät.",
});

export interface PendingChildCalendarInviteRequest {
  id: string;
  childId: string;
  eventId: string;
  title: string;
  date: string;
  startTime?: string;
  duration?: string;
  customDurationMinutes?: number;
  endDate?: string;
  address?: string;
  inviterId: string;
  inviterName: ShareableName;
  /** The child's one group the inviter is in, when it knows it (Q517). */
  groupName?: string;
  /** What the yes is signed over (`calendarInviteDigest`, computed on the child). */
  inviteDigest: string;
  requestedAt: number;
  /** 0.1.88: answered here — the yes waits in the delivery queue. */
  answeredAt?: number;
}

// 4456ae: the calendar invitation inbox, the child's ask and the withdrawal
// are the core's (card 2's part `parentInbox`), asked in
// `parent-inbox-calendar-invites.ts`.
import {
  loadPendingChildCalendarInviteRequests, addPendingChildCalendarInviteRequest, markPendingChildCalendarInviteRequestAnswered,
  removePendingChildCalendarInviteRequest, withdrawPendingChildCalendarInviteRequest, requestCalendarInviteApproval,
  sendCalendarInviteWithdrawal,
} from "@/app/lib/parent-inbox-calendar-invites";
export {
  loadPendingChildCalendarInviteRequests, addPendingChildCalendarInviteRequest, markPendingChildCalendarInviteRequestAnswered,
  removePendingChildCalendarInviteRequest, withdrawPendingChildCalendarInviteRequest, requestCalendarInviteApproval,
  sendCalendarInviteWithdrawal,
};
