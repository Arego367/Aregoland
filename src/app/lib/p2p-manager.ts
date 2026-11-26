/**
 * P2PManager — Imperativer WebRTC-Verbindungsmanager
 *
 * Verwaltet MEHRERE gleichzeitige P2P-Verbindungen (eine pro Kontakt).
 * Lebt in App.tsx (als useRef) → bleibt aktiv wenn ChatScreen unmountet.
 *
 * Ablauf pro Verbindung:
 *  1. WebSocket → Signaling Server → Room beitreten → warten
 *  2. peer_joined → neue ECDH-Keys → RTCPeerConnection → Offer/Answer
 *  3. DataChannel offen → E2E verschlüsselte Nachrichten
 *  4. peer_left → PC abreißen, WS offen lassen, auf nächsten Peer warten
 */

import { clockStamp } from "@/app/lib/clock-format";
import { readSentAt } from "@/app/lib/message-time";
import { readWireReply, type WireReply } from "@/app/lib/reply-quote";
import { NO_NAME, type ShareableName } from "@/app/lib/shareable-name";
import type { FoodOffer } from "@/app/lib/food-offers";
import type { MealSuggestion } from "@/app/lib/meal-suggestions";
import {
  generateEphemeralKeyPair,
  exportECDHPublicKey,
  deriveSessionKey,
  decryptMessage,
  sealEcdhFrame,
  type P2pSessionKey,
} from '@/app/lib/p2p-crypto';
import {
  callSignalText,
  iceFrame,
  idPayload,
  readCallSignal,
  readIdCaps,
  readRoomSignal,
  reofferFrame,
  relayFrame,
  sdpFrame,
  type SdpSignal,
} from '@/app/lib/p2p-signal';
import { ecdhCiphertext, openedOlmText, openedPacked, readLineFrame, type OpenedLineFrame } from '@/app/lib/p2p-receive';
import type { SignalStore } from '@/app/lib/signal/signal-store';
import type { LocalSignalBundle } from '@/app/lib/signal/key-manager';
import type {
  Task,
  TaskList,
  RevokeOrigin,
  TaskInvitedMember,
  TaskStatus,
  RoomTask,
  RoomTaskComment,
  BookingRelayMessage,
  AbsenceRelayMessage,
  ShoppingListPayload,
} from '@/app/types';
import { isBlocked } from '@/app/auth/contacts';
import { logDiag, shortId as diagShortId } from '@/app/lib/diagnostics';
import { logCallDiag, pairTallyText } from '@/app/lib/call-diagnostics';
import { noteDeliveryReceipts, noteReceiptWithheld, registerDeliveryLineLookup } from '@/app/lib/delivery-diag';
import type { PeerPresence } from '@/app/lib/delivery-diag';
import {
  answerHaveItems,
  applyHaveAnswer,
  forgetFreshSendsOfClosedLine,
  parseHaveItems,
  recordIssuedAcks,
  shouldAnswerHaveRequest,
  type HaveItem,
} from '@/app/lib/contact-delivery';
import { CHAT_SIGNAL_MALFORMED_WHY, neverFiled, receiptIsDue, settleReceipt, settleStoredReceipt, vouchedIdOf, VOUCHED_ELSEWHERE_WHY, type ReceiptVerdict } from '@/app/lib/receipt-verdict';

/** Why a slot packet of an older client is receipted without being kept (3300g). */
const SLOT_REQUEST_GONE_WHY = 'Terminanfragen gibt es nicht mehr (3300g) — ein Nachsenden änderte nichts.';
import { findContactByDevice } from '@/app/lib/contact-device-rosters';
import type { HistoryVerdict } from '@/app/lib/chats';
import { getSignalingMux, type SignalingMux, type MuxRoomHandlers } from '@/app/lib/signaling-mux';
import { isUnknownSender, shouldDropFromUnknown, shouldDropIncomingFrom } from '@/app/lib/menschen-unknown';
import { isVouchedGroupCoMember, isGroupTraffic } from '@/app/lib/menschen-group-members';
import { isHouseCoMember } from '@/app/lib/house-co-member';
import { CoreCard, queryCard } from '@/app/lib/core/app-core';
import { absorbGroupActorProof, groupPacketJson, isProvenKinship } from '@/app/lib/group-actor-proof';
import { loadIdentity } from '@/app/auth/identity';
import { ownIdentityForRoom } from '@/app/lib/identities/haus-identity';
import { IDENTITY_MLS_POOL_PREFIX, furtherIdentityOfDevice } from '@/app/lib/identities/keys';
import { loadLocalSignalBundle } from '@/app/lib/signal/local-bundle-mirror';
import { buildIceServers } from '@/app/lib/turn-credentials';
import { readLocal } from '@/app/lib/local-store';
import { admitSendRoom, sendRoomKind, type SendRoom } from '@/app/lib/send-room';
// Nur der Typ — ein Wert-Import waere ein Kreis (die Tuer fuehrt ueber die Sonde
// hierher zurueck).
import type { DeliveryKind } from '@/app/lib/delivery-pipeline';

/**
 * WELCHE ZEILEN EIN SENDE-WEG TRAEGT — die Zuordnung, ohne die ein Ausweis nur
 * sagt „von irgendeiner Tuer" (Deckblatt 1825, Schritt AI).
 *
 * DER ANLASS: Ein Nachsende-Weg konnte einen Live-Fanout der erlaubten Sorte
 * `group-call` aufmachen und dessen Ausweise fuer etwas ganz anderes benutzen —
 * es ging hinaus, das Gate blieb gruen, und in der Karte stand „Kreis-Klingeln"
 * ueber einer Sendung, die keine war (Befund des Pruefers, 1825ag). Sichtbar
 * unter falschem Namen ist fuer die Diagnose dasselbe wie unsichtbar (**P16**).
 *
 * ABGELEITET AUS DEN AUFRUFSTELLEN, nicht aus dem Kopf geschrieben: je Weg die
 * Zeile(n), unter denen ihn Tuer, Nachsende-Tuer oder Live-Fanout wirklich
 * rufen. Eine falsche Zeile hier wiese eine rechtmaessige Sendung ab, und das
 * waere schlimmer als das Loch — darum faehrt `send-room-ausweis.smoke.mjs`
 * jeden Weg mit seiner eigenen und mit einer fremden Sorte.
 */
export const SEND_WAY_KINDS = {
  send: ['message'],
  sendTaskDiscussion: ['message'],
  sendFile: ['file'],
  sendCalendarInvite: ['calendar'],
  sendCalendarInviteCancel: ['calendar-revoke'],
  sendTaskInvite: ['task'],
  sendTaskInviteRevoke: ['task-revoke'],
  sendTaskListInvite: ['task-list'],
  sendTaskListInviteRevoke: ['task-list-revoke'],
  sendMoment: ['group-moment'],
  sendMomentRevoke: ['group-moment'],
  sendMomentReact: ['group-moment'],
  sendMomentComment: ['group-moment'],
  sendPinboard: ['group-area'],
  sendBringList: ['group-area'],
  sendFoodOffer: ['group-area'],
  sendMealSuggestion: ['meal-suggestion'],
  sendPoll: ['group-area'],
  sendTimetablePlan: ['group-area'],
  sendCostItem: ['group-area'],
  sendBudgetItem: ['group-area'],
  sendGroupAreaConfig: ['group-area-switch'],
  sendEdit: ['message-edit'],
  sendDelete: ['message-delete'],
  sendChatClear: ['chat-clear'],
  sendHistoryRestoreRequest: ['history-restore-ask'],
  sendHistoryRestoreChunk: ['history-restore-grant'],
  sendCalendarResyncOffer: ['calendar-resync'],
  sendBookingRelay: ['booking'],
  sendRoomTaskUpsert: ['room-task'],
  sendRoomTaskComment: ['room-task'],
  sendRoomTaskRemove: ['room-task-revoke'],
  sendShoppingList: ['shopping-list'],
  sendPocketMoneyConfig: ['pocket-money'],
  sendPocketMoneyEntry: ['pocket-money'],
  sendPocketMoneyRequest: ['pocket-money'],
  sendFamilyRound: ['family-round'],
  sendAbsenceRelay: ['absence'],
  sendGroupCallRing: ['group-call'],
  sendGroupCallCancel: ['group-call'],
  sendGroupCallLive: ['group-call'],
  // 2943 (G MED 8): the attachment blob (11.20, group and task scope) belongs to
  // the group-area row; the outbox resends it through the resend door, the
  // first live send takes a one-shot `before-door` pass.
  sendAttachment: ['group-area'],
  sendGroupText: ['group-message'],
  sendGroupFile: ['group-file'],
  sendGroupEvent: ['group-timeline'],
} as const satisfies Record<string, readonly DeliveryKind[]>;

/** Ein Sende-Weg, der einen Ausweis verlangt. */
type SendWay = keyof typeof SEND_WAY_KINDS;
import type { AvatarChunk } from '@/app/lib/shared-contact-profiles';
import { wireAppType, type OutboundKey } from '@/app/lib/wire-tags';
import type { NestMailRoute } from '@/app/lib/nest/nest-mail-send';
import type { NestCard } from '@/app/lib/nest/nest-card';
import { setNestMailSink, setNestBodySink, type NestBodySink } from '@/app/lib/nest/nest-mail-sink';
import type { TimetablePlan } from '@/app/lib/group-timetable';
import type { SharedBirthday } from '@/app/lib/birthday';
import type { AccountDevice } from '@/app/lib/account-devices';
import { absorbAccountKeySuccessions, type AccountKeySuccession } from '@/app/lib/account-key-lineage';
import type { MlsWelcomeInner } from '@/app/lib/mls/welcome';
import { isInternalControlType, looksLikeInternalControlText } from '@/app/lib/internal-control-types';
import {
  RESUME_MIN_BYTES,
  base64StringToBlob,
  base64ToBytes,
  beginIncoming,
  appendIncomingChunk,
  chunkCountForSize,
  dropIncoming,
  finishIncoming,
  isIncomingComplete,
  readChunkBase64,
  bytesToBase64,
  WIRE_CHUNK_RAW,
  IncomingRefusedError,
  type IncomingRefusal,
} from '@/app/lib/file-chunk-store';
import { enterTransferGate, type TransferKind } from '@/app/lib/transfer-gate';
import {
  COMPACT_WIRE_VERSION,
  encodeFrame,
  olmFrameType,
  packPlaintextChecked,
  type WireFrame,
} from '@/app/lib/wire-frame';
import {
  RENEGOTIATE_BUILD_FRESH_MS,
  RENEGOTIATE_BUILD_HANG_MS,
  RENEGOTIATE_CLEANUP_MS,
  buildHangNote,
  renegotiateAfterCleanup,
  renegotiateDelayMs,
  renegotiateLateNote,
  renegotiateNextStep,
  renegotiatePauseNote,
  renegotiateReset,
  renegotiateRoomPauseNote,
} from '@/app/lib/renegotiate-ladder';
import { MOMENT_CHUNK_CHARS, momentHeadBytes } from '@/app/lib/moment-media-receive';
import { DeclineEcho, isDeclineSignal } from '@/app/lib/call-decline';
import { unreadableLogDue, type UnreadableLogState } from '@/app/lib/olm/unreadable-log';
import type { MomentMediaHoldCause, MomentMediaKind } from '@/app/lib/moment-media';

/* 4931u: the attachment buffers' bounds (8 per line, 5 minutes idle, the chunk length) and the head reader are the core's (`attach_rx.rs`). */
/* 4931i: the moment buffers' bounds (8 per line, 5 minutes idle, the chunk length) are the core's (`moment_rx.rs`). */

export type P2PStatus =
  | 'connecting'
  | 'waiting'
  | 'handshake'
  | 'connected'
  | 'disconnected'
  | 'error';

/**
 * Transport-Schicht, auf der die Signale einer Pair-Room tatsächlich laufen —
 * Rückgabe von `getCallChannelSecurity`:
 *  - 'signal' = geprüfte, ID-gebundene Olm-Sitzung (der Normalweg; der Name
 *    blieb vom alten Signal-Port, 3534g)
 *  - 'ecdh'   = nur server-vermittelter Schlüssel, ungeprüft
 *  - null     = noch keine Sitzung ausgehandelt
 */
export type CallTransport = 'signal' | 'ecdh' | null;

export interface P2PIdentityInfo {
  deviceId: string;
  displayName: ShareableName;
  /** 2943 (K MED 2): the sender withholds its name from this recipient. */
  nameWithheld?: boolean;
  publicKeyJwk: JsonWebKey;
  /** Signal-Fähigkeit der Gegenseite (379e: Capability, nicht Session-Zustand). */
  signalCapable?: boolean;
  /** 379e: signiertes Live-Pre-Key-Bundle der Gegenseite (id-Handshake). */
  signalBundle?: LocalSignalBundle;
  /** 379e: öffentliches MLS-KeyPackage der Gegenseite (Wire-Form, Base64).
   *  Vor 381: Einzelwert; ab 381 nur noch für Rückwärtskompat gesetzt. */
  mlsKeyPackage?: string;
  /** 381: Pool öffentlicher MLS-KeyPackages der Gegenseite (Wire-Form, Base64).
   *  Je MLS-Add wird eines konsumiert, damit ein Gerät mehreren Gruppen
   *  nacheinander beitreten kann. */
  mlsKeyPackages?: string[];
  /** 802 (4.77): Die Gegenseite versteht die Empfangs-Bestätigungs-Steuerpakete
   *  (`delivery_state_request`/`delivery_state`, Datei-Quittung). */
  deliveryCapable?: boolean;
  /** 1816 (Card 0.69): Die Gegenseite versteht die Nachfrage vor dem
   *  Nachsenden (`delivery_have_request`/`delivery_have`). */
  haveCapable?: boolean;
  /** 1758: Die Gegenseite quittiert KREIS-Inhalte (`group_msg`, Kreis-Datei) über
   *  denselben `msg_ack`-Kanal wie 1:1. Ein EIGENES Merkmal und nicht
   *  {@link deliveryCapable}: eine Fassung zwischen 802 und 1758 kennt die
   *  1:1-Quittung und echot im Kreis-Zweig trotzdem nichts. */
  groupAckCapable?: boolean;
  /** 1758l: circle areas and moments are acknowledged (`pkt_ack` on `_ob`). */
  groupAreaAckCapable?: boolean;
  /** 1758m: circle timeline events are acknowledged (`pkt_ack` on `_ob`). */
  groupTimelineAckCapable?: boolean;
  /** Card 0.70: die höchste Fassung des schlanken Umschlags am Datenkanal, die
   *  die Gegenseite liest (`wire-frame.ts`). Fehlt sie, bekommt sie das alte Format. */
  compactWire?: number;
  /** 1975: Die Gegenseite quittiert die acht Termin-, Freigabe- und Familien-Sorten
   *  (`pkt_ack` auf `_ob`) — Termin-Wunsch und Antwort, Terminanfrage und Antwort,
   *  Gegenvorschlag, Familien-Punkt, Erledigungs-Meldung und Urheber-Entscheidung.
   *  Ein EIGENES Merkmal und nicht {@link groupAreaAckCapable}: eine Fassung mit
   *  den Kreis-Quittungen (1758l/m) echot bei diesen acht noch nichts — ihr Eintrag
   *  läge sonst bis zum Deckel. */
  planAckCapable?: boolean;
  /** 1818 (Card 0.81): Die Gegenseite liest eine Empfangs-Quittung, die NEBEN den
   *  Kennungen eine Aussage trägt („und von hier geht es an meine eigenen
   *  Geräte weiter"). Wer sie nicht ansagt, bekommt die Quittung unverändert als
   *  blanke Kennungs-Liste — er würde eine andere Gestalt still verwerfen und
   *  danach seinen Warteschlangen-Eintrag nie räumen (**P16**). */
  spreadAckCapable?: boolean;
  /** 2950q: Die Gegenseite quittiert einen Kreis-Anhang (`_ob` am
   *  `attachment_start`), sobald seine Bytes in ihrem Speicher liegen. Ein
   *  EIGENES Merkmal und nicht {@link groupAreaAckCapable}: eine Fassung davor
   *  quittiert Bereiche, aber keinen Anhang — auf ihre Quittung zu warten
   *  hiesse, jeden Anhang bis zum Deckel neu zu schicken. */
  attachmentAckCapable?: boolean;
  /** 1490be: Die Gegenseite liest die kleine Fassung eines Moment-Mediums
   *  (`mediaForm: 'small'` am Kopf) und fragt das Original nach. Wer es nicht
   *  ansagt, bekommt das Original wie bisher. */
  momentSmallCapable?: boolean;
  /** 0.1.106: Die Gegenseite kennt „Mahlzeiten teilen" (`meal_suggestion_post`) und
   *  quittiert es (`pkt_ack` auf `_ob`). Wer es nicht ansagt, kennt das Paket nicht —
   *  sein Eintrag räumt nach dem Senden, eine Quittung käme nie. */
  mealSuggestionCapable?: boolean;
  /** 4348d: Die Gegenseite quittiert den Bereichs-Schalter (`group_areas`, `pkt_ack` auf `_ob`).
   *  Wer es nicht ansagt, bekommt ihn wie bisher — sein Eintrag räumt nach dem Senden. */
  groupAreaSwitchAckCapable?: boolean;
  /** 4349: Die Gegenseite quittiert Bearbeiten, Löschen einer Nachricht und „Für beide löschen"
   *  (`msg_edit`/`msg_delete`/`chat_clear`, `pkt_ack` auf `_ob`). Wer es nicht ansagt, bekommt sie
   *  wie bisher — sein Eintrag räumt nach dem Senden. */
  chatSignalAckCapable?: boolean;
  /** 4349b: Die Gegenseite quittiert die Frage nach dem Verlauf und den vollständig angekommenen Verlauf
   *  (`history_restore_request`/`history_restore_chunk`, `pkt_ack` auf `_ob`). */
  restoreAckCapable?: boolean;
  /** 4349c: Die Gegenseite quittiert die gemeinsamen Termine zurück (`calendar_resync_offer`, `pkt_ack` auf `_ob`). */
  calendarResyncAckCapable?: boolean;
  /** 4350a: Die Gegenseite quittiert Buchung und Abwesenheit eines Hauses (`booking_relay`/`absence_relay`, `pkt_ack` auf `_ob`). */
  houseRelayAckCapable?: boolean;
  /** 4350b: Die Gegenseite quittiert Raum-Aufgaben (`room_task_upsert`/`_remove`/`_comment`, `pkt_ack` auf `_ob`). */
  roomTaskAckCapable?: boolean;
  /** 4350c: Die Gegenseite quittiert die Einkaufsliste (`shopping_list_post`, `pkt_ack` auf `_ob`). */
  shoppingAckCapable?: boolean;
  /** 4350d: Die Gegenseite quittiert Taschengeld (`pocket_money_*`, `pkt_ack` auf `_ob`). */
  pocketMoneyAckCapable?: boolean;
  /** 4350e: Die Gegenseite quittiert die Familien-Runde (`family_round`, `pkt_ack` auf `_ob`). */
  familyRoundAckCapable?: boolean;
}

/**
 * 802 (4.77): Ein quittungs-fähiges Paket. Seit 1645a auch der Termin (Einladung
 * und Absage) und der Listen-Rückzug — WELCHE Sorte quittiert, steht nicht hier,
 * sondern in ihrer Zeile der Zustell-Tür (`clearedBy: "ack"`).
 *
 * `_ob` ist eine
 * Sende-Ack-ID, die vor dem Senden an den Warteschlangen-Eintrag gebunden wird; der
 * Empfänger echot sie im generischen `pkt_ack` zurück, der Absender räumt daraufhin
 * den Eintrag (`removeTaskPendingByAckIds`). Alte Clients ignorieren das Feld — dann
 * greift der Deckel der Frist-Spalte (`expiry.quietAfter`) statt der Quittung:
 * er beendet dann das Versuchen, er wirft den Eintrag nicht weg (1831).
 */
export interface AckablePacket {
  _ob?: string;
}

export interface P2PIncomingMessage {
  text: string;
  timestamp: string;
  /** Nur bei Datei-Nachrichten / Diskussions-Markern */
  type?: 'text' | 'image' | 'audio' | 'file' | 'task_discussion_marker';
  fileData?: string;
  /**
   * 879: Die Bytes einer GROSSEN Datei — roh als Blob statt als DataURL-
   * Zeichenkette. So kommt jede Datei an, die gestückelt und wiederaufnehmbar
   * übertragen wurde; eine Zeichenkette wäre bei rund 512 MB am Ende.
   * Der Empfangs-Pfad legt sie über `externalizeMedia` im Medien-Speicher ab.
   */
  fileBlob?: Blob;
  fileName?: string;
  fileMime?: string;
  /** Die Nachrichten-ID des Senders — für Lesebestätigungen */
  senderMsgId?: string;
  /**
   * Container-Bubble-Diskussions-Marker (1155d). Gesetzt, wenn die Nachricht
   * ein Kommentar zu einer Aufgabe/Liste ist; Empfänger speichert sie mit
   * diesen Feldern, rendert sie als Pille im normalen Chat und listet sie
   * im Mini-Chat der referenzierten Container-Bubble.
   */
  relatedTaskId?: string;
  relatedTaskTitle?: string;
  /**
   * The sender's send time (ms epoch, `at` of the `msg`/`group_msg` packet or
   * of the file head `file_start`/`group_file_start`), already read through
   * `readSentAt` — unclamped; the receive handler clamps it
   * (`message-time.ts`). Missing from older clients.
   */
  sentAt?: number;
  /** 3382y: the quote of a reply (`re` of `msg`/`group_msg`), read through `readWireReply`. */
  reply?: WireReply;
  /** 1827: a request to call back (`cb: 1` on `msg`, `callback-request.ts`). */
  callback?: boolean;
}

/**
 * Gruppen-Stammdaten am Draht — dieselbe Form für Einladung (`group_event`),
 * Nachricht (`group_msg`) und Datei (`group_file_start`).
 *
 * Der Gründer-Nachweis (1380) reist hier mit, weil er an JEDEM dieser Pakete
 * hängen muss: ein Empfänger, der die Gruppe noch nicht kennt, entscheidet
 * allein an ihm, ob und mit welchem Eigentümer sein Spiegel entsteht. Läge er
 * nur an der Einladung, stünde neben der verschlossenen Tür eine offene (S12).
 * Der Typ ist bewusst EINER: ein neuer Gruppen-Weg zieht ihn und trägt den
 * Nachweis damit von selbst.
 *
 * `founderProof` ist ungeprüfter Absender-Text, bis
 * `verifyGroupFounderProof` ihn gegen den Anker in der Kennung hält — darum
 * `unknown` und kein fertiger Typ (S13/S17).
 */
export interface GroupWireMeta {
  name: string;
  avatar?: string;
  founderProof?: unknown;
  /**
   * 3382ap: the group's switched-on areas (sender text until
   * `applyGroupAreasFromWire` takes it — only from the owner, LWW).
   */
  areas?: unknown;
}

/**
 * Gruppen-Fanout-Nachricht (1188). Vom Sender pro Mitglied über die jeweilige
 * 1:1-Pair-Room verschlüsselt verschickt; Empfänger erkennt die Gruppen-ID
 * im Wrapper und schreibt die Nachricht in den lokalen Gruppen-Verlauf statt
 * in den 1:1-Verlauf. `groupMeta` + `members` reichen der Empfänger-Seite, um
 * fehlende Gruppen-Stammdaten beim ersten Empfang lokal nachzulegen.
 */
export interface P2PIncomingGroupMessage extends P2PIncomingMessage {
  groupId: string;
  groupMeta?: GroupWireMeta;
  members?: Array<{ deviceId: string; displayName: ShareableName; avatar?: string; role?: 'owner' | 'member' }>;
  senderDeviceId: string;
  senderName: ShareableName;
}

/**
 * Gruppen-Lifecycle-Event (1188) — angekündigte Änderungen an der
 * Gruppen-Komposition. Wird vom Sender pro Mitglied über die jeweilige
 * 1:1-Pair-Room verschickt. Empfänger merged in den lokalen Spiegel.
 */
export interface P2PGroupEvent {
  _t: 'group_event';
  /** 1758m: the door's receipt id (`pkt_ack`), set when the row waits for a receipt from this peer. */
  _ob?: string;
  groupId: string;
  /**
   * 5192: `catch_up` — a member who just took the group in asks the others
   * for what the group already holds (`group-catch-up.ts`). It carries
   * nothing but the group id.
   */
  action: 'member_added' | 'member_removed' | 'left' | 'meta_updated' | 'group_announce' | 'catch_up';
  /** Bei `meta_updated` und `group_announce` */
  groupMeta?: GroupWireMeta;
  /** Bei `member_added` */
  member?: { deviceId: string; displayName: ShareableName; avatar?: string; role?: 'owner' | 'member' };
  /**
   * Bei `group_announce` (541a): die vollständige Mitgliederliste, damit ein
   * frisch eingeladenes Mitglied seinen lokalen Gruppen-Spiegel bootstrappen
   * kann — wie beim ersten `group_msg`, aber ohne Inhalts-Nachricht.
   */
  members?: Array<{ deviceId: string; displayName: ShareableName; avatar?: string; role?: 'owner' | 'member' }>;
  /** Bei `member_removed` / `left` */
  memberDeviceId?: string;
  /**
   * 2950n: on the `left` of the OWNER — the signed owner handover chain
   * (`group-owner-handover.ts`). Unchecked sender text until
   * `adoptOwnerHandover` holds it against the anchor (bound id) or the owner in
   * the receiver's own mirror (old kind); hence `unknown`. An app version
   * without it ignores the field and the group stays without an owner there,
   * as before.
   */
  ownerHandover?: unknown;
  /**
   * Bei `group_announce` (1414): die Kennung, unter der DIESE Gruppe vorher
   * lief — die Einladung ist dann ein UMZUG, kein neuer Kreis. Der Empfänger
   * zieht daraufhin seinen eigenen Bestand (Verlauf, Momente, Pinnwand, Kosten)
   * auf die neue Kennung und baut die alte Karte ab.
   *
   * Das Feld ERTEILT nichts. Ob der Absender diese Gruppe umziehen darf, liest
   * der Empfänger in seinem EIGENEN Spiegel nach (ist er dort die Gründerin der
   * alten Gruppe?) — nicht hier (**S17**). Und bewegt wird ausschließlich, was
   * beim Empfänger schon liegt; es kommt nichts mit dem Paket.
   *
   * Eine App-Fassung ohne dieses Feld ignoriert es und behandelt die Einladung
   * wie jede andere: sie bekommt die Gruppe unter der neuen Kennung mit
   * denselben Leuten, ihre alte Karte bleibt daneben stehen.
   */
  movedFrom?: string;
  /**
   * Bei einem Umzug: die BERECHTIGUNG dazu — die Antwort auf genau eine Frage,
   * und zwar auf die vollständige (1414ay):
   *
   *   **„Darf DIESER Absender MIR sagen, dass Gruppe X nach Gruppe Y umgezogen
   *   ist?"**
   *
   * Sie hat zwei Glieder, und beide hängen am Konto-Schlüssel, dessen
   * Fingerabdruck in der Kennung der NEUEN Gruppe steckt:
   *
   *  * `signature` — dieses Konto unterschreibt **diesen einen Umzug samt
   *    Ankündiger**: neue Kennung, alte Kennung, Absender. Erzeugen kann das nur
   *    ein Gerät des Kontos; weiterreichen bringt nichts, weil der Absender
   *    darin steht; umbiegen auch nicht, weil die alte Kennung darin steht.
   *  * `owner` — die Konto-Beglaubigung des Geräts, das die ALTE Gruppe
   *    gegründet hat (`account-key-cert`, Bauform aus 1221k). Sie beantwortet
   *    die zweite Hälfte: gehört die Gründerin der alten Gruppe überhaupt zu
   *    diesem Konto? Unterschreiben kann sie nur jenes Gerät selbst.
   *
   * **Warum beide.** Die Unterschrift allein sagte nur „Konto A behauptet, X sei
   * nach Y gezogen" — jedes Konto kann das über eine fremde Gruppe behaupten.
   * Die Beglaubigung allein sagt nur „das Gründer-Gerät gehört zu A" und
   * schweigt zum Absender; genau daran ist die erste Fassung gescheitert (ein
   * Mitglied leitete eine echte Ankündigung auf eine ANDERE alte Gruppe um und
   * räumte damit bei einem Dritten eine Gruppe ab).
   *
   * Sie ERTEILT nichts: Wessen Gerät im Spiegel des Empfängers nicht als
   * Gründer der alten Gruppe steht, kommt auch hiermit nicht durch (**S17**).
   */
  movedFromProof?: {
    /** Die alte Kennung — muss zu `movedFrom` passen. */
    movedFrom: string;
    /** Wer ankündigt — muss zu `senderDeviceId` passen. */
    announcer: string;
    /** Konto-Unterschrift über die kanonische Form der drei Angaben. */
    signature: string;
    /** Das Gründer-Gerät der ALTEN Gruppe und sein Beleg fürs Konto. */
    owner: { deviceId: string; publicKeyJwk: JsonWebKey; accountKeyCert: string };
  };
  senderDeviceId: string;
  senderName: ShareableName;
  /** ISO-Timestamp — Empfänger nutzt für LWW. */
  ts: string;
}

// ── TURN Credential-Beschaffung ─────────────────────────────────────────────
// 3724: lives in `turn-credentials.ts` — the extension's mesh needs only this,
// not the manager. Re-exported here for the callers that always took it from here.
export { buildIceServers, initTurnPrefetch } from '@/app/lib/turn-credentials';

// ── Konfiguration ─────────────────────────────────────────────────────────────
// 740: Die Signaling-URL + der WS-Aufbau leben jetzt in `signaling-mux.ts` (der
// P2PManager öffnet keine eigenen Sockets mehr, sondern nutzt die gemeinsame
// Leitung über getSignalingMux()).

// 740: Reconnect-Backoff, Auftau-Staffelung, Jitter und der Liveness-Heartbeat
// (RECONNECT_DELAYS_MS, SWEEP_STAGGER_*, jitteredDelay, HEARTBEAT_INTERVAL_MS,
// PONG_TIMEOUT_MS) leben jetzt EINMAL in `signaling-mux.ts` (eine Leitung für
// alle Rooms) — der P2PManager steuert nur noch die WebRTC-Schicht pro Room.

// 680: Wiederbelebungs-Treppe für die WebRTC-Schicht bei LEBENDEM Signaling-
// Socket. Bricht der DataChannel/die RTCPeerConnection weg (Netz-Blip,
// Pfadwechsel), während BEIDE Signaling-Sockets still im Room verbunden
// bleiben, sendet der Server nie wieder ein `peer_joined` — ohne eigenen
// Anstoß bliebe der Room dauerhaft in 'waiting' und jede Nachricht hinge in
// der Pending-Queue, beidseitig, obwohl beide online sind (Forgejo #49). Die
// Treppe stößt gestaffelt einen frischen Handshake an.
// 740: Die Treppe läuft NUR, solange die Gegenseite im Room ist (peersInRoom,
// aus joined/peer_joined/peer_left) — ein Stups/Offer in einen leeren Room
// verpufft (der Server puffert nichts) und öffnet dabei sinnlos TURN-
// Allokationen; peer_joined übernimmt den Aufbau, wenn die Gegenseite kommt.
// 896: Nach der letzten schnellen Stufe hörte die Treppe GANZ auf. Auf echten
// Geräten ist genau das der Dauerzustand: die Anruf-Diagnose eines Testgeräts
// zeigt reihenweise `renegotiate try=1..5`, danach `data channel close` — und
// dann stundenlang nichts mehr, obwohl Leitung offen und Gegenseite im Room
// blieb. In dieser Zeit klingelt kein Anruf und keine Nachricht kommt an; nur
// ein zufälliger Leitungs-Neuaufbau oder eine Nutzer-Aktion holte die
// Verbindung zurück. Darum gibt die Treppe nicht mehr auf, sondern geht in eine
// langsame Dauerschleife. Der Takt selbst (Stufen, Dauerschleife, Aufräum-Frist)
// liegt in `renegotiate-ladder.ts` — reine Rechenlogik, dort mit Smoke-Test.

// 448ag: Zustell-Quittung. Nach dem Senden einer 1:1-Nachricht über den
// (scheinbar offenen) DataChannel wartet der Absender so lange auf die
// automatische Empfangs-Quittung des Empfängers. Bleibt sie aus, gilt der Kanal
// als tot/eingefroren — der Empfänger wird per Push geweckt und die Nachricht
// zum Nachsenden vorgemerkt. Großzügig genug, dass eine lebende Gegenseite (RTT
// im Millisekunden-Bereich) IMMER vorher quittiert; kurz genug, dass ein totes
// Gerät zügig erkannt wird.
const DELIVERY_ACK_TIMEOUT_MS = 6_000;

// 1852: So lange wartet ein Olm-Rahmen, der vor dem Identitäts-Store ankommt, auf
// den Store. Kommt der Store in dieser Zeit nicht, ist der Rahmen nicht zu lesen
// und geht verloren — kommt der Store später doch, baut er die Leitung neu auf
// (`rebuildForLostIntroduction`), damit sich die Gegenseite neu vorstellt.
const SIGNAL_STORE_WAIT_MS = 30_000;
/**
 * 4703g/4703p: how often a line on Olm introduces itself once more over the
 * ECDH layer to a peer that has no Olm keys of ours (`reintroduceOverOlmWedge`).
 */

// 802 (4.77): Datei-Quittungen brauchen mehr Luft als Text — das Reassembly großer
// Dateien beim Empfänger dauert, ein 6-s-Timeout mitten in erfolgreicher Übertragung
// würde grundlos wecken.
const FILE_DELIVERY_ACK_TIMEOUT_MS = 30_000;

// 879: So lange wartet der Absender einer großen Datei auf den Wiederaufnahme-
// Punkt des Empfängers (`file_resume`). Läuft die Frist ab — etwa weil die
// Gegenseite eine Fassung ohne Wiederaufnahme hat —, fängt die Übertragung wie
// bisher bei Stück 0 an. Kurz gehalten: es kostet einmal Hin und Zurück.
const FILE_RESUME_TIMEOUT_MS = 5_000;
/**
 * 3522ay: how long a send waits for a full send buffer to drain at all. The
 * wait had no end: a channel that stays „open" but stops taking bytes (a dead
 * path not yet noticed, a receiver that stopped reading) held the send for
 * good — on the test devices a 6 MB picture stood at „Angehalten bei 3,7 MB"
 * ten minutes later, and nothing ever sent it again. After this long without
 * the buffer going down the channel is closed: its own close path builds the
 * line anew (`scheduleRenegotiate`), and a queued file is sent again from
 * where the receiver stands (`file_resume`).
 */
export const SEND_DRAIN_STALL_MS = 30_000;

// 1816 (Card 0.69): So lange wartet die Nachfrage vor dem Nachsenden auf einer
// frischen Leitung darauf, dass die Gegenseite sich vorstellt. Danach wird
// ungefragt nachgesendet wie vorher; eine ältere Gegenseite ohne die Fähigkeit
// meldet sich mit ihrer Vorstellung sofort ab.
const HAVE_CAPABILITY_WAIT_MS = 3_000;

// 666: Kurze Pong-Frist NUR für die Anruf-Weck-Pfade (ensureFreshConnection
// mit urgent=true — eingehender Anruf-Push / Annehmen am gesperrten Gerät).
// Beim Annehmen am gesperrten Gerät ist die WebView gerade aufgetaut und ihre
// Sockets sind fast sicher Zombies — die volle 10-s-Frist frisst das 30-s-
// Klingelfenster des Anrufers auf, bevor der Reconnect überhaupt startet.
// Ein wirklich lebender Socket beantwortet ein Ping in deutlich unter 2 s;
// schlimmstenfalls kostet ein Fehlurteil hier nur einen unnötigen (schnellen)
// Reconnect, während 8 s Warten den Anruf real sterben lassen.
const CALL_WAKE_PONG_TIMEOUT_MS = 2_000;

// ── Interner Verbindungstyp ──────────────────────────────────────────────────

/* 4931v: the upper bound of a buffered (legacy) file's chunk count, 10,000, is the core's (`file_rx.rs`). */

/** 2943 (G MED 1): upper bound for one frame handler before the next frame is taken. */
const RX_STEP_MAX_MS = 15_000;

/*
 * 4931d: the sender gate — who sends (blocked, a stranger, a co-member of a
 * vouched group or of a Haus) and what of a frame goes on (a stranger's call
 * frame to the call gate, the rest acknowledged and dropped; of a co-member
 * only group traffic, its receipts and asks, the Termin frames, the group
 * areas' and the Haus packets) — is the core's (card App part `rxgate`,
 * `core/src/cards/app/rx_gate.rs`, card 0 0.134.8). Here stay the lookups
 * the gate asks for.
 */
function rxGate<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { rxgate: { q, a: JSON.stringify(a) } });
}

/* 4931e: the outbound receipts' rules (card App part `rxack`, `rx_ack.rs`, card 0 0.134.8). */
function rxAck<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { rxack: { q, a: JSON.stringify(a) } });
}

/* 4931f: the inbound receipts' rules (card App part `rxin`, `rx_in.rs`, card 0 0.134.8). */
function rxIn<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { rxin: { q, a: JSON.stringify(a) } });
}

/* 4931g: the call gate and its dedupe (card App part `callgate`, `call_gate.rs`, card 0 0.134.8). */
function callGate<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { callgate: { q, a: JSON.stringify(a) } });
}

/* 4931h: the id frame's rules (card App part `idframe`, `id_frame.rs`, card 0 0.134.8). */
function idFrame<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { idframe: { q, a: JSON.stringify(a) } });
}

/* 4931i: the moment buffers' rules (card App part `momentrx`, `moment_rx.rs`, card 0 0.134.8). */
function momentRx<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { momentrx: { q, a: JSON.stringify(a) } });
}
/** 4931v: the file transfer rules on the core (card App part `filerx`, `file_rx.rs`). */
function fileRx<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { filerx: { q, a: JSON.stringify(a) } });
}
/** 4931v: the message a whole file becomes (`filerx` `filed`); a mime that is no text throws, as before. */
function fileFiled(a: { fileName: unknown; fileMime: unknown; room: string; stream: boolean; groupId?: unknown }): { text: string; type: 'image' | 'audio' | 'file'; dataPrefix: string; ack: boolean; group: boolean } {
  const r = fileRx<{ throws?: boolean; text: string; type: 'image' | 'audio' | 'file'; dataPrefix: string; ack: boolean; group: boolean }>('filed', a);
  if (r.throws) throw new TypeError('fileMime is no text');
  return { ...r, text: JSON.parse(r.text) as string, dataPrefix: JSON.parse(r.dataPrefix) as string };
}
/** 4931u: the attachment buffers' rules on the core (card App part `attachrx`). */
function attachRx<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { attachrx: { q, a: JSON.stringify(a) } });
}

/** 1758: the key of one send to one target — the alarm, the spread waiter and the receipt share it. */
function receiptKey(roomId: string, msgId: string): string {
  return JSON.parse(rxIn<string>('key', { room: roomId, id: msgId })) as string;
}

/** 4136: the group-area envelope types, for the test mode's `group.areas-noncontact`. */
export function groupAreaFrameTypes(): readonly string[] {
  return rxGate<string[]>('areaTypes', {});
}

/**
 * What the frame filter lets through from a co-member who is no contact
 * (`dropUnknownNonGroup`). One function, so the test mode asks exactly the
 * filter's rule.
 */
export function coMemberFramePasses(envelopeType: unknown, text: string): boolean {
  return rxGate<boolean>('coMemberPasses', { t: envelopeType, text });
}

type SenderVerdict = 'pass' | 'blocked' | 'coMember' | 'stranger';

/**
 * Who sends on this line — the core's verdict over the facts it asks for.
 * A lookup that throws lets the frame pass (never blocked by mistake).
 */
function senderVerdict(roomId: string, me: string | null | undefined): SenderVerdict {
  const f: Record<string, unknown> = {};
  for (let round = 0; round < 6; round++) {
    const out = rxGate<{ v?: SenderVerdict; need?: string[]; peer?: string }>('sender', { room: roomId, me: me ?? null, f });
    if (out.v) return out.v;
    const peer = out.peer ?? '';
    try {
      for (const name of out.need ?? []) {
        if (name === 'blocked') f.blocked = isBlocked(peer);
        else if (name === 'unknownDrop') f.unknownDrop = shouldDropFromUnknown(peer, me);
        // 2950e: only a roster vouched by a group owner I know myself — not any list a member put into my mirror.
        else if (name === 'vouched') f.vouched = isVouchedGroupCoMember(peer, {
          isMine: (id) => isProvenKinship(id, me ?? ''),
          isKnown: (id) => !isUnknownSender(id, me),
        });
        else if (name === 'house') f.house = isHouseCoMember(peer, me);
      }
    } catch {
      f.threw = true;
    }
  }
  return 'pass';
}

/**
 * 1490l: a chunk count for a SPARSE buffer — nothing is allocated from it, so
 * it needs a form but no ceiling (moment media has no size limit).
 */
function isChunkCount(n: unknown, allowZero = false): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && (allowZero ? n >= 0 : n > 0);
}

/* 4931v: a peer-announced buffered chunk count (1…10,000) is the core's (`file_rx.rs`). */

interface Conn {
  roomId: string;
  /** 2943 (G MED 1): tail of this connection's in-order frame queue. */
  rxChain?: Promise<void>;
  /** 2943 (G MED 1): frame steps released by RX_STEP_MAX_MS that still run. */
  rxOverrun?: Set<Promise<void>>;
  /** 2943 (G MED 8): this channel already delivered a checked (Olm) frame — no ECDH after it. */
  signalProven?: boolean;
  pc: RTCPeerConnection | null;
  channel: RTCDataChannel | null;
  /** The ECDH line key, held by the core (`p2p-crypto.ts`, N2 P2P step). */
  sessionKey: P2pSessionKey | null;
  /**
   * The checked 1:1 line (null → ECDH fallback): since 3534g always an Olm
   * line — the Signal port is gone. The name stayed („signal" in
   * `getCallChannelSecurity` too): it means „the checked line", not the
   * protocol, and every reader only asks whether there is one.
   */
  signalSession: OlmLine | null;
  status: P2PStatus;
  error: string | null;
  identityPayload?: string;
  /**
   * 3301 (H4b): this side of the pair room is a FURTHER own identity (a profile
   * talking 1:1 under its Haus identity) — its own payload, Signal store and
   * bundle. Absent = the page's identity, as always.
   */
  own?: OwnSide;
  destroyed: boolean;
  /** 680: geplanter Wiederaufbau der WebRTC-Schicht bei lebendem Signaling —
   *  siehe RENEGOTIATE_DELAYS_MS und scheduleRenegotiate(). */
  renegotiateTimer?: ReturnType<typeof setTimeout>;
  /** 3630c: when the planned try is due (performance.now) — a late fire slept with the app. */
  renegotiateDueAt?: number;
  renegotiateAttempts: number;
  /** 1852: Ein Olm-Rahmen der Gegenseite kam vor dem Identitäts-Store und ging nach
   *  Ablauf der Wartezeit verloren. Beim Eintreffen des Stores wird die Leitung
   *  darum einmal neu aufgebaut (`loadSessionsForOpenConns`). */
  signalFrameLostBeforeStore?: boolean;
  /** 4703g/4703p: when this line last introduced itself over ECDH because the
   *  peer wrote that while this side sends Olm (`reintroduceOverOlmWedge`). */
  olmReintroAt?: number;
  /** 4703s: when this line last said its id on Olm because the peer sent on a
   *  session we lack (the receiving half of `reintroduceOverOlmWedge`). */
  olmRestartAt?: number;
  /** 4703s: Olm frames of the peer no session of ours opened (diagnostics
   *  count); 4887c: with when the trail last named them (`unreadableLogDue`). */
  olmUnreadable?: UnreadableLogState;
  /** 3207: Die eigene Vorstellung ging über die ECDH-Schicht und darum ohne
   *  Namen hinaus. Bei der Konvergenz auf Signal geht sie einmal neu — mit dem
   *  Namen, soweit `idNameVisibleTo` ihn erlaubt (`flushAfterSignalConverged`). */
  idNameOwed?: boolean;
  /** 896: Die schnelle Treppe ist durch — ab hier läuft die langsame
   *  Dauerschleife (RENEGOTIATE_IDLE_RETRY_MS). Ein echter neuer Anstoß
   *  (Erfolg, peer_joined, ensureFreshConnection) setzt sie zurück. */
  renegotiateSlow?: boolean;
  /**
   * 1831: Der Server hat beim Beitritt gesagt, dass dieser Paar-Raum durch eine
   * SPERRE getrennt ist — über diese Leitung kommt nichts hinüber.
   *
   * Solange das steht, wird gar nicht mehr aufgebaut: keine Treppe, kein
   * Stups, keine TURN-Zuteilung. Aras, 1831h: „wir wollen das die Sende box
   * diese Nachricht sofort aufhört zu senden und nicht 7 Tage weiter versucht,
   * wenn die Versuche nicht klappt, wird er es auch durch TURN versuchen.
   * Nichts davon wollen wir."
   *
   * Es hebt sich von selbst auf: der nächste Beitritt meldet nichts mehr,
   * sobald die Sperre weg ist, und setzt das Feld zurück.
   */
  pairRefused?: boolean;
  /** 740: Wie viele FREMDE Sockets im Signaling-Room sind. Kein lokales
   *  Mitzählen, sondern absoluter Abgleich: `joined`, `peer_joined` und
   *  `peer_left` tragen die Live-Room-Größe (`peers`) vom Server — jeder
   *  Event-Empfang setzt den Stand neu (drift-frei, auch über den
   *  Eviction-Pfad 654, der ein Mitglied ohne peer_left entfernt); eingehende
   *  offer/answer/ice/reoffer heben 0/unbekannt auf mindestens 1 (kommen nur
   *  aus dem Room). `0` = Room sicher leer → Renegotiate-Treppe zwecklos;
   *  `undefined` = unbekannt (vor dem ersten `joined`, nach onclose) → Treppe
   *  erlaubt (fail-open, damit die Forgejo-#49-Heilung nie an einem
   *  Wissens-Loch scheitert). */
  peersInRoom?: number;
  /**
   * 2076: Is the OTHER identity among the lines in this pair room? Set from the
   * server's `gegenseite` on joined/peer_joined — `peersInRoom` alone cannot say
   * it, because an own second line (tab, zombie) counts there too. A signal
   * frame from the room proves it; a peer_left that empties the room disproves
   * it. `undefined` = nobody said (before the first join, after the line fell,
   * a server without the field) — read as unknown, never as absent.
   */
  otherSideOnLine?: boolean;
  /** Mess-Stempel (performance.now): WebRTC-Handshake-Start. */
  handshakeAt?: number;
  /**
   * 2912w: generation of the running `startWebRTC`. Every await in there
   * re-checks it, and the pc/channel handlers compare their own object with
   * `c.pc`/`c.channel` — a superseded start neither assigns nor tears down.
   */
  webrtcGen?: number;
  /**
   * 4138: the step the running `startWebRTC` (or the answer it waits for)
   * stands at — read only by `pairLineNote`. elternteil (iPhone) and kind2
   * (Linux) held each other in 'handshake' for hours (26.–30.10); the red
   * could not say whether a build hung before its pc or ICE never met.
   */
  buildStep?: string;
  /** Ephemeres ECDH-Schluesselpaar — transient, lebt nur bis answer eintrifft. */
  _ephKP?: CryptoKeyPair | null;
  /** 538: Trickle-ICE-Puffer. Über das Signaling getrickelte ICE-Kandidaten der
   *  Gegenseite treffen oft ein, BEVOR die lokale RTCPeerConnection existiert oder
   *  ihre Remote-Description gesetzt ist (der Aufbau wartet u.a. auf den
   *  /turn-credentials-Fetch). addIceCandidate würde dann werfen und der Kandidat
   *  wäre verloren — auf Loopback unkritisch (nur Host-Kandidaten, sofort da),
   *  cross-Netz fatal: die spät getrickelten TURN-Relay-Kandidaten sind die
   *  EINZIGEN, die durch beide NATs kommen. Gehen sie verloren, findet ICE nie
   *  einen Pfad → 20s-Timeout → „Empfänger konnte nicht erreicht werden". Daher
   *  hier zwischenpuffern und nach setRemoteDescription nachschieben. */
  pendingIce?: RTCIceCandidateInit[];
  /** 3309: `id_relay` frames that arrived before the ECDH `sessionKey` stood.
   *  The responder sends its introduction right after its answer, on the same
   *  socket — it reaches the initiator while the answer handler is still
   *  deriving the key. Dropped there, the initiator never learned the
   *  responder's bundle and, without a DataChannel, no line ever converged.
   *  Replayed by flushPendingIdRelay once the key is set; bounded. */
  pendingIdRelay?: string[];
  /** WebRTC-Rolle dieses Handshakes (wer den Offer schickt). */
  isInitiator?: boolean;
  /** Anruf-Schnellstart: laufendes Frühwählen der Olm-Leitung
   *  (ensureSignalSessionLoaded) — In-flight-Dedup, damit parallele Aufrufer
   *  (boot, call_relay, sendCallSignal) nur EINE Store-Abfrage auslösen. */
  sessionLoad?: Promise<void>;
  /** Anruf-Schnellstart: Zeitstempel des letzten Store-Lookups OHNE Treffer.
   *  Kurzer Negativ-Cache — der 400-ms-Flush-Retry des CallManagers würde für
   *  ein session-loses Fan-out-Ziel sonst die ganze Klingelphase lang IndexedDB
   *  abfragen. Eine WÄHREND der Conn frisch etablierte Session setzt
   *  c.signalSession direkt (id-Handshake/decryptForConn) — der Cache bremst
   *  nur den Store-Lookup, nie die Konvergenz. */
  sessionLoadMissAt?: number;
  /** 802 (4.77): Die Gegenseite hat im id-Handshake die Empfangs-Bestätigungs-
   *  Fähigkeit gemeldet (`deliveryCapable`) — erst NACH der 454ax-Selbst-
   *  zertifizierung gesetzt. Nur dann gehen die neuen Steuerpakete
   *  (`delivery_state_request`/`delivery_state`, Datei-Quittungs-Timer) raus;
   *  ein alter Client bekäme sie sonst als Chat-Text zu sehen bzw. quittierte
   *  Dateien nie. `pkt_ack`/`_ob` brauchen kein Gate (alte Clients ignorieren `_ob`). */
  peerDeliveryCapable?: boolean;
  /** 1816 (Card 0.69): Die Gegenseite hat gemeldet, dass sie die Nachfrage vor
   *  dem Nachsenden versteht (`haveCapable`) — gesetzt an derselben Stelle wie
   *  {@link peerDeliveryCapable}. Ein EIGENES Merkmal und nicht dasselbe: ein
   *  Client, der die Quittungen kennt, aber die Frage nicht, bekäme sie sonst als
   *  Chat-Text zu sehen. */
  peerHaveCapable?: boolean;
  /** 1758: Die Gegenseite hat gemeldet, dass sie Kreis-Inhalte quittiert
   *  (`groupAckCapable`) — gesetzt und vergessen an derselben Stelle wie
   *  {@link peerHaveCapable}. Wer sie NICHT meldet, bekommt die Kreis-Datei wie
   *  bisher „gesendet = raus": vorab vorgemerkt ginge das Foto bei jedem
   *  Wiederverbinden noch einmal komplett hinaus, bis der Deckel greift. */
  peerGroupAckCapable?: boolean;
  /** 1758l: Die Gegenseite quittiert Kreis-Bereiche und Momente
   *  (`groupAreaAckCapable`, `pkt_ack` auf `_ob`). Ein EIGENES Merkmal und nicht
   *  {@link peerGroupAckCapable}: eine Fassung zwischen 1758e und 1758l quittiert
   *  Kreis-Text und -Datei, echot bei den Bereichen aber nichts — sie hielte den
   *  Eintrag sonst bis zum Deckel. Gesetzt und vergessen an derselben Stelle. */
  peerGroupAreaAckCapable?: boolean;
  /** 1758m: Die Gegenseite quittiert Kreis-Lebenslauf-Ereignisse
   *  (`groupTimelineAckCapable`). Ein EIGENES Merkmal: eine Fassung mit
   *  Bereichs-Quittung (1758l) echot beim Lebenslauf noch nichts. */
  peerGroupTimelineAckCapable?: boolean;
  /** Card 0.70: Fassung des schlanken Umschlags, die die Gegenseite in ihrer
   *  Vorstellung angesagt hat (`compactWire`) — gesetzt an derselben Stelle wie
   *  {@link peerHaveCapable} und wie sie beim Abriss vergessen. Ohne Ansage geht
   *  alles im alten Text-Format hinaus: ein älteres Gerät läse einen Binär-Rahmen
   *  nicht und verwürfe ihn still. */
  peerCompactWire?: number;
  /** 1975: Die Gegenseite quittiert die acht Termin-, Freigabe- und Familien-Sorten
   *  (`planAckCapable`) — gesetzt und vergessen an derselben Stelle wie
   *  {@link peerGroupAreaAckCapable}. Wer sie NICHT meldet, bekommt diese acht wie
   *  bisher „gesendet = raus": auf ihre Quittung zu warten hiesse, jede von ihnen
   *  achtmal umsonst zu wiederholen und den Eintrag bis zum Deckel zu halten. */
  peerPlanAckCapable?: boolean;
  /** 1818 (Card 0.81): Die Gegenseite liest eine Quittung MIT Weitergabe-Aussage
   *  (`spreadAckCapable`) — gesetzt und vergessen an derselben Stelle wie
   *  {@link peerHaveCapable}. Ohne Ansage geht die blanke Kennungs-Liste hinaus,
   *  und ohne Aussage hält dieser Absender nichts zurück. */
  peerSpreadAckCapable?: boolean;
  /** 2950q: Die Gegenseite quittiert Kreis-Anhänge (`attachmentAckCapable`) —
   *  gesetzt und vergessen an derselben Stelle wie {@link peerGroupAreaAckCapable}.
   *  Ohne Ansage räumt der eigene Sende-Erfolg den Eintrag, wie vor 2950q. */
  peerAttachmentAckCapable?: boolean;
  /** 1490be: die Gegenseite liest die kleine Fassung eines Moments (`momentSmallCapable`). */
  peerMomentSmallCapable?: boolean;
  /** 0.1.106: die Gegenseite kennt und quittiert „Mahlzeiten teilen" (`mealSuggestionCapable`). */
  peerMealSuggestionCapable?: boolean;
  /** 4348d: die Gegenseite quittiert den Bereichs-Schalter (`groupAreaSwitchAckCapable`). */
  peerGroupAreaSwitchAckCapable?: boolean;
  /** 4349: die Gegenseite quittiert die Chat-Signale (`chatSignalAckCapable`). */
  peerChatSignalAckCapable?: boolean;
  /** 4349b: die Gegenseite quittiert die Verlauf-Rückholung (`restoreAckCapable`). */
  peerRestoreAckCapable?: boolean;
  /** 4349c: die Gegenseite quittiert die gemeinsamen Termine (`calendarResyncAckCapable`). */
  peerCalendarResyncAckCapable?: boolean;
  /** 4350a: die Gegenseite quittiert Buchung und Abwesenheit (`houseRelayAckCapable`). */
  peerHouseRelayAckCapable?: boolean;
  /** 4350b: die Gegenseite quittiert Raum-Aufgaben (`roomTaskAckCapable`). */
  peerRoomTaskAckCapable?: boolean;
  /** 4350c: die Gegenseite quittiert die Einkaufsliste (`shoppingAckCapable`). */
  peerShoppingAckCapable?: boolean;
  /** 4350d: die Gegenseite quittiert Taschengeld (`pocketMoneyAckCapable`). */
  peerPocketMoneyAckCapable?: boolean;
  /** 4350e: die Gegenseite quittiert die Familien-Runde (`familyRoundAckCapable`). */
  peerFamilyRoundAckCapable?: boolean;
}

// ── Manager ──────────────────────────────────────────────────────────────────

/** Anruf-Signaling über den DataChannel */
export interface CallSignal {
  _t: 'call';
  // 'ringing': callee → caller, „my device shows the incoming ring now"
  // (call-ring-confirm.ts). Older versions ignore the unknown action.
  // 'accepted' (3426aa): callee → caller, „the person pressed Accept" — sent
  // before the camera/microphone opens, so the caller knows at once.
  action: 'offer' | 'answer' | 'ice' | 'hangup' | 'ringing' | 'accepted' | 'record-request' | 'record-accept' | 'record-reject' | 'record-stop';
  callType: 'audio' | 'video';
  sdp?: string;
  candidate?: RTCIceCandidateInit;
  /**
   * 448bs: Dedup-Kennung. Ein Anruf-Signal geht über ZWEI Wege raus — den
   * direkten DataChannel UND den versiegelten Notweg-Relay über den Server. Beide
   * tragen denselben Nonce; der Empfänger verarbeitet nur den ersten und verwirft
   * jeden Doppelgänger (auch die 400-ms-Wiederholungen der Sende-Warteschlange).
   */
  nonce?: string;
  /**
   * 2958: set on the caller's ICE-restart offer (call-manager `attemptIceRestart`).
   * It renegotiates a running call and must never ring as a new one where that
   * call is gone. Older versions ignore the field.
   */
  restart?: boolean;
  /**
   * 3483: on a `hangup` — the callee declined (call-decline.ts), so the caller
   * shows „Anruf abgelehnt“ without waiting for the server's push. Older
   * versions ignore the field.
   */
  reason?: 'rejected';
}

/** 448bs: eindeutige Dedup-Kennung pro Anruf-Signal (1490af: auch je Moment-Übertragung). */
function genCallSignalNonce(): string {
  try { return crypto.randomUUID(); }
  catch { return `${Date.now()}-${Math.random().toString(36).slice(2)}`; }
}

// Darf ein Versprechen zurückgeben: das Quittungs-Gedächtnis (1816) wartet,
// bis der Empfangs-Handler fertig ist.
/**
 * Ein Empfangs-Handler, an dessen Zweig eine Quittung hängt, sagt beim
 * Zurückkommen, ob das Paket abgelegt ist (Deckblatt 1844). Der Rückgabetyp ist
 * Pflicht: ein Zweig, der die Frage nicht beantwortet, übersetzt nicht
 * (**S12**). Wer die Antworten bedeutet, steht in `receipt-verdict.ts`.
 */
type ReceiptResult = ReceiptVerdict | Promise<ReceiptVerdict>;
/**
 * 2013: Wessen Paket im Chat-Verlauf landet, dessen `yes` stellt nur der
 * Verlauf aus (`chats.ts` → `HistoryVerdict`). Ein `return FILED` hinter einem
 * Schreibvorgang, dessen Antwort niemand ansah, übersetzt hier nicht.
 */
type HistoryReceiptResult = HistoryVerdict | Promise<HistoryVerdict>;

/**
 * 2013o: Ist `room` der Verlauf, in dem ein 1:1-Paket von der Leitung
 * `transportRoomId` landen darf? Die Leitung selbst, oder — bei einem Kontakt
 * mit mehreren Geräten — sein kanonischer Raum (`resolveCanonicalRoomId`,
 * `app-helpers.ts`): ich und das bekannte Gerät des Kontakts, zu dem das
 * sendende Gerät laut seiner Geräte-Liste gehört.
 */
/** 3301 (H4b): the further own identity on one side of a connection. */
/**
 * 3534e: the line runs on Olm (vodozemac, `src/app/lib/olm`) — the peer's
 * bundle carries Olm keys, or it sent us an Olm frame. The sessions live in
 * the Olm store per peer; this only names the peer and the own identity.
 */
interface OlmLine {
  olm: true;
  peer: string;
  /** The own identity whose Olm account talks (`undefined` = the page's). */
  identityId: string | null | undefined;
}

function isOlmLine(s: OlmLine | null | undefined): s is OlmLine {
  return !!s && (s as OlmLine).olm === true;
}

interface OwnSide {
  identityId: string;
  deviceId: string;
  /** Its Signal store — null until loaded (`ready`). */
  store: SignalStore | null;
  bundle: LocalSignalBundle | null;
  ready: Promise<void>;
}

function isPairHistoryRoomOf(transportRoomId: string, room: string): boolean {
  if (room === transportRoomId) return true;
  const me = ownIdentityForRoom(transportRoomId)?.deviceId;
  if (!me) return false;
  const peer = transportRoomId.split(':').find((p) => p !== me);
  const contact = peer ? findContactByDevice(peer) : null;
  if (!contact) return false;
  const parts = room.split(':');
  return parts.length === 2 && parts.includes(me) && parts.includes(contact);
}
type MessageCb = (roomId: string, msg: P2PIncomingMessage) => HistoryReceiptResult;
type StatusCb  = (roomId: string, status: P2PStatus, error: string | null) => void;
/** 3301 (H4b): with the room it came in — its own side says whose contact it is. */
type ContactCb = (info: P2PIdentityInfo, roomId?: string) => void;
type CallSignalCb = (roomId: string, signal: CallSignal) => void;
type GroupMessageCb = (roomId: string, msg: P2PIncomingGroupMessage) => HistoryReceiptResult;
/**
 * 3522: a file's head arrived — its bytes are still on the way. Only what the
 * head says: the line it came on and, for a circle file, the circle and the
 * member who claims to send it. Nothing is stored yet.
 */
export interface IncomingFileStart {
  /** = the message id the finished file will carry. */
  chunkId: string;
  groupId?: string;
  senderDeviceId?: string;
  fileName?: string;
  fileMime?: string;
  /** Bytes, when the sender said (streaming mode, 879); else unknown. */
  size?: number;
  totalChunks: number;
}
type FileStartCb = (roomId: string, head: IncomingFileStart) => void;
/** 3522: `received` of the head's `totalChunks` pieces are there. */
type FileProgressCb = (roomId: string, chunkId: string, received: number) => void;
/** 3522: the file was handed to the receive handler and it settled, or it was refused for good. */
type FileEndCb = (roomId: string, chunkId: string) => void;
type GroupEventCb = (roomId: string, evt: P2PGroupEvent) => ReceiptResult;
type ProfileShareCb = (roomId: string, msg: ProfileShareMessage) => void;
type DeviceRosterCb = (roomId: string, msg: DeviceRosterMessage) => void;
/** 380a: direkt P2P empfangenes MLS-Welcome (RFC 9420 §12.4). */
/** 4354m: may answer whether it was taken — a welcome from the Nest is receipted only then. */
type MlsWelcomeCb = (roomId: string, inner: MlsWelcomeInner) => void | Promise<boolean>;

// ── Calendar Invitation Messages ──────────────────────────────────────────────

export interface CalendarInviteMessage extends AckablePacket {
  _t: 'calendar_invite';
  eventId: string;
  /** Bei `blocked === true` Platzhalter (Sender lässt leer / setzt lokalisierten Geblockt-Text). */
  title: string;
  date: string;         // YYYY-MM-DD
  startTime: string;    // HH:mm
  duration: string;
  organizerDeviceId: string;
  organizerName: ShareableName;
  note?: string;
  /** Privacy-Shield Voll (1179) — Ort. Nur in Voll-Invite, bei blocked-only weggelassen. */
  address?: string;
  /** Privacy-Shield Voll (1179) — Markiert „Geblockt"-Variante (kein Title/Ort/Note, nur Zeitfenster). */
  blocked?: boolean;
  /**
   * 4115r: the recipient is a group member who may only LOOK at the entry —
   * not invited, so no answer is asked of them (Aras 4115m). Never together
   * with `blocked`.
   */
  viewer?: boolean;
  /**
   * 4699n: the Kreis group the entry was made in — kept by the receiver only
   * where he and the sender are members of it (`receivedGroupId`). Never with
   * `blocked`.
   */
  groupId?: string;
  /**
   * 2944c #9: das Zeitfenster vollständig — Wiederholung, Spanne und
   * freie Dauer. Ohne sie sah der Eingeladene einer Serie nur den ersten Tag,
   * einer Spanne nur den ersten Tag und eine freie Dauer als 60 Minuten. Sie
   * gehören zum Zeitfenster und reisen darum auch in der Geblockt-Variante.
   * Fehlen sie (Absender von vor 2944), bleibt es beim Einzeltermin wie bisher.
   */
  rrule?: string;
  exdates?: string[];
  /** 3196: ausgefallene Tage einer Spanne — nur der Tag, nicht das Vorkommen. */
  skipDays?: string[];
  endDate?: string;
  spanMode?: 'daily' | 'continuous';
  customDurationMinutes?: number;
  /**
   * 3195f: die Serie, von der dieser Termin abgetrennt wurde (`CalendarEvent.splitFrom`).
   * Ein Empfänger von vor 3195f kennt das Feld nicht und fragt wie bisher.
   */
  splitFrom?: string;
}

export interface CalendarRsvpMessage extends AckablePacket {
  _t: 'calendar_rsvp';
  eventId: string;
  responderDeviceId: string;
  responderName: ShareableName;
  status: 'accepted' | 'declined' | 'maybe';
}

// 142b — Einladungs-Absage (Organizer → Eingeladener) bei Löschen/Entfernen.
export interface CalendarInviteCancelMessage extends AckablePacket {
  _t: 'calendar_invite_cancel';
  eventId: string;
  /** Der Organizer-Absender (817h) — konto-gebunden gegen den lokal gespeicherten
   *  `organizerDeviceId` geprüft. Optional für Alt-Sender (dann greift die Prüfung
   *  über den gespeicherten Organizer + Transport-Peer allein). */
  senderDeviceId?: string;
  /** Gelöscht (ganzer Termin) vs. entfernt (nur dieses Mitglied). Fehlt → `deleted`. */
  origin?: RevokeOrigin;
  /** ISO-Zeitpunkt des Rückzugs. */
  deletedAt?: string;
}

// ── Calendar Proposal Messages (Kinder-Modus, Aufgabe 1083) ──────────────────

export interface CalendarProposalMessage extends AckablePacket {
  _t: 'calendar_proposal';
  proposalId: string;
  childDeviceId: string;
  childName: ShareableName;
  title: string;
  date: string;        // YYYY-MM-DD
  startTime: string;   // HH:mm
  duration: '15min' | '30min' | '1h' | '2h' | 'allday' | 'custom';
  customDurationMinutes?: number;
  note?: string;
}

export interface CalendarProposalResponseMessage extends AckablePacket {
  _t: 'calendar_proposal_response';
  proposalId: string;
  parentDeviceId: string;
  parentName: ShareableName;
  approved: boolean;
  declineNote?: string;
  /**
   * 2944c #6: bei Annahme die Kennung des Termins, den der Verwalter angelegt
   * hat. Das Kind legt ihn unter DIESER Kennung ab (als Einladung des
   * Verwalters) — vorher entstanden zwei Termine ohne Bezug, und spätere
   * Änderungen oder Absagen des Verwalters trafen beim Kind nichts.
   */
  eventId?: string;
}

// ── Konflikt-Management (Welle D / 1080b) ───────────────────────────────────
// Gegenvorschlag bei Termin-Konflikt: Empfänger schlägt eine alternative Zeit
// vor (kind='counter') oder lehnt mit Grund ab (kind='decline').

export interface EventAlternativeProposalMessage extends AckablePacket {
  _t: 'event_alternative_proposal';
  eventId: string;             // Bezug auf bestehenden Termin (Original-Event-ID)
  proposalId: string;          // Eigene ID des Gegenvorschlags
  fromDeviceId: string;
  fromName: ShareableName;
  kind: 'counter' | 'decline';
  counterDate?: string;        // YYYY-MM-DD — bei kind='counter'
  counterStartTime?: string;   // HH:mm — bei kind='counter'
  counterDurationMinutes?: number;
  /**
   * YYYY-MM-DD — bei einer Serie das Vorkommen, um das es geht (Audit P6-3).
   * Ohne es weiß der Organizer nicht, welches Vorkommen er verschieben soll,
   * und „Übernehmen" bleibt bei einer Serie aus.
   */
  occurrenceDate?: string;
  note?: string;
}

// ── Task Invite & Status Messages (Tag-Modul Sub d, 1108d) ──────────────────

/**
 * Eine Aufgabe wird einer Liste von Mitgliedern als kollaboratives Objekt
 * geteilt. Das vollständige Task-Objekt wandert mit (inklusive Datum, Farbe,
 * Reminder, Recurrence) — der Empfänger speichert es in seinem lokalen
 * `aregoland_tasks`-Topf und legt einen eigenen `invitedMembers`-Eintrag an.
 */
export interface TaskInviteMessage extends AckablePacket {
  _t: 'task_invite';
  taskId: string;
  senderDeviceId: string;
  senderName: ShareableName;
  task: Task;
  members: TaskInvitedMember[];
  /**
   * 4115t: the recipient is a group member who may only LOOK at the task —
   * not invited, so nothing is asked of them (no tick, no report). Set per
   * recipient by `taskInviteFor`.
   */
  viewer?: boolean;
}

/**
 * Status-Wechsel eines einzelnen Mitglieds zu einer eingeladenen Aufgabe.
 * Wird vom Sender des Wechsels an alle weiteren Eingeladenen + Original-Sender
 * geschickt; der Empfänger merged via LWW (`updatedAt`) in den eigenen
 * `invitedMembers`-Eintrag.
 */
export interface TaskStatusUpdateMessage extends AckablePacket {
  _t: 'task_status_update';
  taskId: string;
  deviceId: string;
  name: ShareableName;
  status: TaskStatus;
  updatedAt: string;
  /**
   * 2944 (e6): the state is about ONE occurrence (YYYY-MM-DD) of a recurring
   * task — the receiver keeps it per occurrence. Missing (older sender) = the
   * state is task-wide, as before.
   */
  date?: string;
  /** With `status: 'snoozed'` on an occurrence: until when (YYYY-MM-DD). */
  snoozedUntil?: string;
  /**
   * 3300n: „Absagen" on a shared task ends it for everyone — `set` calls it
   * (or, with `date`, that occurrence) off, `lift` takes that back. `cancelAt`
   * is the stamp the call-off is ordered by. With `cancel` the `status` is the
   * sender's unchanged own state: an older receiver ignores the field and
   * changes nothing, a newer one applies only the call-off.
   */
  cancel?: 'set' | 'lift';
  cancelAt?: string;
}

/**
 * Eine Liste wird einem Mitglied als kollaboratives Objekt geteilt. `list.items`
 * trägt die Bestands-Items mit — der Empfänger materialisiert sie (siehe
 * `applyReceivedListInvite`). Nach dem Teilen neu angelegte Items kommen
 * zusätzlich als separates `task_invite`; beides merged via LWW pro Item.
 */
export interface TaskListInviteMessage extends AckablePacket {
  _t: 'task_list_invite';
  listId: string;
  senderDeviceId: string;
  senderName: ShareableName;
  list: TaskList;
  /** 4115t: as at {@link TaskInviteMessage.viewer} — the list only to look at. */
  viewer?: boolean;
}

/**
 * Status-Wechsel eines Mitglieds an einem Listen-Item. Der Empfänger merged
 * via LWW in den passenden `Task.invitedMembers`-Eintrag des Items.
 */
export interface TaskListItemStatusMessage extends AckablePacket {
  _t: 'task_list_item_status';
  listId: string;
  taskId: string;
  deviceId: string;
  name: ShareableName;
  status: TaskStatus;
  updatedAt: string;
  /**
   * 2944 (e6): the state is about ONE occurrence (YYYY-MM-DD) of a recurring
   * task — the receiver keeps it per occurrence. Missing (older sender) = the
   * state is task-wide, as before.
   */
  date?: string;
  /** With `status: 'snoozed'` on an occurrence: until when (YYYY-MM-DD). */
  snoozedUntil?: string;
}

/**
 * Der Ersteller einer geteilten Liste hat sie gelöscht (`origin: 'deleted'`)
 * oder ein Mitglied aus ihr entfernt (`origin: 'removed'`) — 817b. Anders als
 * der harte `task_invite_revoke` löscht der Empfänger NICHTS still: er markiert
 * die Liste als entscheidungs-offen (`TaskList.revoked`) und zeigt einen
 * Behalten/Löschen-Banner. Bei `removed` geht das Paket nur an das entfernte
 * Mitglied, bei `deleted` an alle Mitglieder.
 */
export interface TaskListInviteRevokeMessage extends AckablePacket {
  _t: 'task_list_invite_revoke';
  listId: string;
  /** Der Listen-Eigentümer (`list.invitedBy`) — konto-gebunden geprüft. */
  senderDeviceId: string;
  /** Gelöscht (ganze Liste) vs. entfernt (nur dieses Mitglied). */
  origin: RevokeOrigin;
  /** ISO-Zeitpunkt des Rückzugs. */
  deletedAt: string;
}

/**
 * Der Ersteller einer geteilten Aufgabe hat sie gelöscht (`origin: 'deleted'`)
 * oder ein Mitglied aus ihr entfernt (`origin: 'removed'`) — 817g. Der Empfänger
 * löscht NICHT mehr still, sondern markiert die Aufgabe als entscheidungs-offen
 * (`Task.revoked`) und zeigt den Behalten/Löschen-Banner (wie bei Listen, 817b).
 * `origin` fehlt bei Alt-Sendern → als `deleted` behandelt.
 */
export interface TaskInviteRevokeMessage extends AckablePacket {
  _t: 'task_invite_revoke';
  taskId: string;
  /** Muss der Einlade-Sender (`task.invitedBy`) sein — sonst wird ignoriert. */
  senderDeviceId: string;
  /** Gelöscht (ganze Aufgabe) vs. entfernt (nur dieses Mitglied). Default `deleted`. */
  origin?: RevokeOrigin;
  /** ISO-Zeitpunkt der Löschung — Anker für die Lösch-Notiz beim Empfänger. */
  deletedAt: string;
}

/**
 * Ein eingeladenes Mitglied hat die geteilte Aufgabe lokal gelöscht und trägt
 * sich aus. Sender + übrige Mitglieder entfernen den Mitglieder-Eintrag, damit
 * spätere Edits die Aufgabe nicht erneut an das ausgetragene Gerät schicken.
 */
export interface TaskInviteDeclineMessage extends AckablePacket {
  _t: 'task_invite_decline';
  taskId: string;
  /** Das austretende Mitglied. */
  deviceId: string;
  name: ShareableName;
  updatedAt: string;
}

/**
 * Erledigungs-Meldung eines Mitglieds auf einer Freigabe-Aufgabe (5.60,
 * `Task.requiresApproval`): „ich habe es erledigt — bitte bestätigen". Geht an
 * alle Eingeladenen + den Urheber; der Status des Mitglieds bleibt `open`, bis
 * der Urheber per `task_approval_decision` entscheidet. Optionaler Foto-Beweis
 * reist getrennt über den chunked Anhang-Transport (`attachment_start`/`_chunk`
 * mit `scope: 'task'`); hier hängt nur der Verweis.
 */
export interface TaskApprovalReportMessage extends AckablePacket {
  _t: 'task_approval_report';
  taskId: string;
  /** Das meldende Mitglied (Konto-Vertreter-Eintrag in `invitedMembers`). */
  deviceId: string;
  name: ShareableName;
  reportedAt: string;
  attachmentId?: string;
  attachmentMime?: string;
  /** LWW-Anker für den Mitglieder-Eintrag. */
  updatedAt: string;
  /** Vorkommens-Tag `YYYY-MM-DD` bei WIEDERKEHRENDEN Freigabe-Aufgaben (11.24) —
   *  fehlt bei einmaligen (Einzel-Slot). */
  date?: string;
}

/**
 * Entscheidung des Urhebers über eine gemeldete Erledigung (5.60). Geht an
 * alle Eingeladenen; `approved` setzt den Status des gemeldeten Mitglieds auf
 * `done`, `rejected` lässt die Aufgabe wieder offen. Der optionale
 * Ablehnungs-Text reist NICHT hier, sondern als normale 1:1-Chat-Nachricht
 * mit Aufgaben-Verweis (`task_discussion`-Mechanik, 5.51).
 */
export interface TaskApprovalDecisionMessage extends AckablePacket {
  _t: 'task_approval_decision';
  taskId: string;
  /** Muss der Urheber (`task.invitedBy`) sein — sonst wird ignoriert. */
  senderDeviceId: string;
  /** Wessen Meldung entschieden wird. */
  memberDeviceId: string;
  decision: 'approved' | 'rejected';
  updatedAt: string;
  /** Vorkommens-Tag `YYYY-MM-DD` bei WIEDERKEHRENDEN Freigabe-Aufgaben (11.24). */
  date?: string;
}

/** Kreis-Moment (privater Feed) — Wire-Form; Foto reist getrennt in Chunks. */
export interface MomentWire {
  id: string;
  authorDeviceId: string;
  authorName: ShareableName;
  text: string;
  createdAt: string;
  updatedAt: string;
  recipients: { deviceId: string; name: ShareableName }[];
  /**
   * Die Gruppe, in der der Moment gepostet wurde — wie bei Pinnwand (11.18),
   * Abstimmung (11.21) und Anhang (11.20). Sie sagt nur, WO der Moment
   * angezeigt wird; wer ihn bekommt, entscheidet weiter allein `recipients`
   * (11.8 bleibt unangetastet: nur P2P an die Empfänger, nie am Server).
   * Optional, weil Bestands-Momente sie noch nicht tragen.
   */
  groupId?: string;
  /**
   * Wen der AUTOR als Moderation seiner Gruppe anerkennt (11.27) — die
   * Geräte-Kennungen von Gründer und Admins, wie sie sein Spiegel beim Posten
   * ausweist. Nur wer hier steht, darf diesen Moment entfernen.
   *
   * Das ist die zweite, unabhängige Quelle neben dem Spiegel des EMPFÄNGERS: der
   * Empfänger-Spiegel allein ist erschleichbar (wer eine Gruppen-Kennung kennt und
   * sie ankündigt, bevor der Empfänger die Gruppe hat, bestimmt dessen Rollen —
   * Bootstrap in `onGroupAnnounce`). Diese Liste ist es nicht: sie reist im Paket
   * des Autors, und das ist an ihn gebunden (`isSenderAccountBound` gegen den
   * Transport-Peer). Sie gilt NUR für diesen einen Moment — ein Autor bestimmt
   * damit über seinen eigenen Beitrag, nie über fremde.
   *
   * Punkt in der Zeit: wer erst NACH dem Posten zum Admin ernannt wird, steht
   * nicht drin und entfernt diesen Moment nicht. Fail-closed, und der Autor kann
   * jederzeit selbst zurückziehen.
   */
  moderators?: string[];
  /**
   * Familien-Moment-Markierung (11.15): vom Autor (immer ein Kind) beim Verfassen
   * gesetzt. Trennt Familien-Momente sauber von Kreis-Gruppen-Momenten, ohne dass
   * jeder Empfänger das volle (aus mehreren Gruppen vereinigte) Publikum kennen
   * muss — die Klassifizierung liest schlicht diese Fahne statt Empfänger-Mengen
   * zu vergleichen.
   */
  family?: boolean;
  /** 1490be: the author's „Bleibt klein" — there is no original, only the small version. */
  keepsSmall?: true;
  /**
   * 1490bu: where the photo was taken (WGS84, 5 places) — ONLY when the author
   * switched „Ort mitschicken" on for this moment (off by default). The photo
   * itself never carries it: the metadata is stripped before it goes (3405).
   */
  place?: { lat: number; lon: number };
  /**
   * 1490bv: the author's own tags of this moment (album name included) — ONLY
   * when the author has „Meine mitgeben" on and left it on for this moment.
   * A receiver takes them in only with „Von anderen annehmen", as a suggestion.
   * Names of people never travel.
   */
  tags?: string[];
}

/** 5195: what a moment's bytes are, for the head (`photo` where it carries none). */
function wireMomentKind(moment: { photo?: string; video?: string; audio?: string }): MomentMediaKind {
  return moment.photo ? 'photo' : moment.video ? 'video' : moment.audio ? 'audio' : 'photo';
}

/** Moment-Kopf: Metadaten + Medien-Chunk-Zahl (0 = ohne Medien, Paket komplett). */
export interface MomentStartMessage {
  _t: 'moment_start';
  /** 1758l: the door's receipt id (`pkt_ack`), set when the row waits for a receipt from this peer. */
  _ob?: string;
  momentId: string;
  moment: MomentWire;
  totalChunks: number;
  /** Was die Chunks tragen — fehlend = Foto (Teil-1-Pakete); `audio` since 5195. */
  mediaKind?: MomentMediaKind;
  /**
   * 1490af: the medium's size in bytes, so the receiver can show it and decide
   * before a chunk arrives. Trusted only where `totalChunks` agrees
   * (`momentHeadBytes`). Absent from senders before 1490af.
   */
  mediaBytes?: number;
  /** 1490af: this transfer's id — a `moment_media_hold` names it to stop the chunks. */
  sendId?: string;
  /**
   * 1490be: the chunks carry the SMALL version (a JPEG, for a video its still
   * frame) of a medium of kind `mediaKind`; the original stays at the sender.
   * Only towards a peer that announced `momentSmallCapable`.
   */
  mediaForm?: 'small';
  /** 1490be: how big the original is — 0 = there is none („Bleibt klein"). */
  originalBytes?: number;
}

/**
 * 1490af: the receiver did not take the medium in (above its value, or a video
 * on mobile data). The sender stops sending chunks of THIS transfer; the
 * moment itself was filed and acknowledged without its medium.
 */
export interface MomentMediaHoldMessage {
  _t: 'moment_media_hold';
  momentId: string;
  sendId: string;
}

/**
 * 1490af: the person said „laden" — whoever holds the medium sends the moment
 * once more with its bytes. Answered only towards someone the moment was
 * addressed to.
 */
export interface MomentMediaRequestMessage {
  _t: 'moment_media_request';
  momentId: string;
  /**
   * 4220i: the chunk the asker still lacks first — the chunks before it lie
   * there from a transfer the line broke off. The holder starts there instead
   * of at 0; an older holder ignores it and sends all (the asker drops what it
   * has). Absent = from the start.
   */
  from?: number;
}

/** 1490af: what the receive bound decided about a moment head. */
export interface MomentMediaHeld {
  kind: MomentMediaKind;
  bytes: number;
  cause: MomentMediaHoldCause;
}

/** Herz-Reaktion einer Person auf einen Moment (on=false nimmt sie zurück). */
export interface MomentReactMessage {
  _t: 'moment_react';
  /** 1758l: the door's receipt id (`pkt_ack`), set when the row waits for a receipt from this peer. */
  _ob?: string;
  momentId: string;
  deviceId: string;
  name: ShareableName;
  on: boolean;
  at: string;
}

/** Kommentar zu einem Moment (Insert-only, Union per Kommentar-Id). */
export interface MomentCommentMessage {
  _t: 'moment_comment';
  /** 1758l: the door's receipt id (`pkt_ack`), set when the row waits for a receipt from this peer. */
  _ob?: string;
  momentId: string;
  comment: { id: string; authorDeviceId: string; authorName: ShareableName; text: string; createdAt: string };
}

/**
 * Gruppen-Anruf-Klingeln (11.12) über die 1:1-Leitung. Live-only — wird nie
 * gequeut (ein Klingeln Stunden später wäre sinnlos). `callSpaceId` ist die
 * virtuelle Space-Id `group:<callId>` des Call-Raums; `memberDeviceIds` ist
 * die volle Runde (für Beitritts-Allowlist + E2EE-Schlüssel-Verteilung).
 */
export interface GroupCallRingMessage {
  _t: 'group_call_ring';
  callSpaceId: string;
  callType: 'audio' | 'video';
  senderDeviceId: string;
  senderName: ShareableName;
  /** Anzeige-Name der Runde (Gruppen-/Kreis-Name). */
  contextName: string;
  memberDeviceIds: string[];
  ts: string;
  /**
   * 2956 (0.1.93): the ring invites into a running HOUSE call as a guest —
   * `callSpaceId` is then the house's id and `contextName` its name (the
   * guest's only source for it). The server lets the device in only on the
   * seat the inviter asked for; the house never comes to the guest's device.
   */
  houseGuest?: true;
  /**
   * 3509g: the group this call rings for. With it a co-member who is not my
   * contact rings too — for a group that is really mine
   * (`group-call-ring-gate.ts`); without it only the contact gate counts.
   */
  groupId?: string;
}

/**
 * 5042 (11.12): a group call runs — told by one of its participants to the
 * group's members who are not in it, over the sealed 1:1 line, so the group
 * shows „Anruf läuft" with „Beitreten". Live only like the ring (row
 * `group-call`): repeated while the call runs, never queued; the receiver
 * keeps it in memory only and drops it when no repeat comes. It carries ids,
 * never a name — the receiver names the participants from its own member
 * list. `ended` = the last one hung up.
 */
export interface GroupCallLiveMessage {
  _t: 'group_call_live';
  groupId: string;
  callSpaceId: string;
  callType: 'audio' | 'video';
  senderDeviceId: string;
  /** The devices in the call now (the sender among them). */
  participantDeviceIds: string[];
  /** The call's allowlist as the caller set it — what a late joiner hands over. */
  memberDeviceIds: string[];
  ended?: true;
  ts: string;
}

/** Der Rufende hat aufgelegt, bevor angenommen wurde — Klingeln beenden. */
export interface GroupCallCancelMessage {
  _t: 'group_call_cancel';
  callSpaceId: string;
  senderDeviceId: string;
}

/**
 * E2EE-Sender-Key für einen Gruppen-Anruf — rein P2P über die versiegelte
 * 1:1-Leitung verteilt (KEIN Server-Briefkasten wie beim Haus-Call; der
 * Schlüssel ist flüchtig und lebt nur für die Call-Dauer).
 */
export interface GroupCallKeyMessage {
  _t: 'group_call_key';
  channelId: string;
  senderDeviceId: string;
  keyBase64: string;
  generatedAt: string;
  /**
   * 2956 (0.1.93): the sender's own name (`ownShareableName`) — in a call with
   * people one does not know (a guest in a house call) the only source of a
   * name. Optional: older senders do not carry it.
   */
  senderName?: ShareableName;
}

/**
 * Taschengeld-Einstellung (11.14) Kind ↔ Verwalter über die 1:1-Leitung.
 * Buchungen reisen NICHT mit — Gutschriften errechnet jede Seite selbst
 * deterministisch aus dieser Einstellung.
 */
/**
 * Familien-Runde (11.14): das Kind teilt seinen Verwaltern seine Verwalter-Liste
 * mit — reine Geräte-Kennungen. `siblingIds` ist immer leer und wird nirgends
 * gelesen; es bleibt nur, weil ein Empfänger auf älterem Stand eine Runde ohne
 * das Feld verwirft (`family-round.ts`).
 */
export interface FamilyRoundMessage {
  _t: 'family_round';
  senderDeviceId: string;
  round: {
    childId: string;
    guardianIds: string[];
    /** Immer leer — warum es noch reist und wann es weg kann: `family-round.ts`, `FamilyRound.siblingIds`. */
    siblingIds?: string[];
    sentBy: string;
    updatedAt: string;
  };
}

/**
 * Taschengeld-Buchung (Ausgabe/Auszahlungs-Quittung/Richtigstellung) Kind ↔
 * Verwalter. `correction` trägt in `amountCents` den RICHTIGEN Betrag der in
 * `refId` genannten Buchung (0 = gestrichen) — wer die Art hier vergisst, kann
 * eine Richtigstellung zwar anlegen, aber nie zur Gegenseite schicken.
 */
export interface PocketMoneyEntryMessage {
  _t: 'pocket_money_entry';
  senderDeviceId: string;
  entry: {
    id: string;
    childId: string;
    // `carried` nur, weil das Kassenbuch die Art kennt — gesendet wird er nie,
    // und `applyPocketMoneyEntryFromPeer` verwirft ihn (11.14).
    kind: 'credit' | 'expense' | 'payout' | 'correction' | 'carried';
    amountCents: number;
    date: string;
    note?: string;
    createdBy: string;
    createdAt: string;
    payoutStatus?: 'pending_child' | 'confirmed';
    updatedAt?: string;
    refId?: string;
  };
}

/** Familien-Belohnung (11.24): ein vom Verwalter geprägter Punkt für eine
 *  bestätigte, dem Kind zugewiesene Aufgabe. Append-only, Union-Merge per id. */
export interface FamilyRewardMessage extends AckablePacket {
  _t: 'family_reward';
  senderDeviceId: string;
  award: {
    id: string;
    childDeviceId: string;
    points: number;
    day: string;
    awardedBy: string;
    taskTitle?: string;
    updatedAt: string;
  };
}

/** Wunsch/Bargeld-Anfrage des Kindes bzw. deren Auflösung durch den Verwalter. */
export interface PocketMoneyRequestMessage {
  _t: 'pocket_money_request';
  senderDeviceId: string;
  request: {
    id: string;
    childId: string;
    kind: 'wish' | 'cash';
    text?: string;
    amountCents?: number;
    status: 'open' | 'done' | 'declined';
    createdBy: string;
    createdAt: string;
    updatedAt: string;
    resolvedBy?: string;
  };
}

export interface PocketMoneyConfigMessage {
  _t: 'pocket_money_config';
  senderDeviceId: string;
  config: {
    childId: string;
    amountCents: number;
    rhythm: 'weekly' | 'monthly';
    weekday?: number;
    dayOfMonth?: number;
    startDate: string;
    active: boolean;
    configuredBy: string;
    updatedAt: string;
  };
}

/** 4349: the corrected text of a 1:1 message (`msg_edit`). */
export interface ChatEditMessage {
  msgId: string;
  text: string;
  /** The door's receipt id (`pkt_ack`), set when the peer acknowledges chat signals. */
  _ob?: string;
}

/** 4349: „delete" of one 1:1 message for both (`msg_delete`). */
export interface ChatDeleteMessage {
  msgId: string;
  _ob?: string;
}

/** 4349: „delete for both" of a whole 1:1 chat (`chat_clear`). The room the sender names is not read. */
export interface ChatClearMessage {
  roomId?: string;
  _ob?: string;
}

/** Geteilter Einschalt-Stand der Gruppen-Bereiche (11.17) — LWW über updatedAt. */
export interface GroupAreaConfigMessage {
  _t: 'group_areas';
  /** 4348d: the door's receipt id (`pkt_ack`), set when the peer acknowledges the switch. */
  _ob?: string;
  senderDeviceId: string;
  config: {
    groupId: string;
    enabled: string[];
    updatedAt: string;
    setBy: string;
  };
}

/** Ein Pinnwand-Eintrag (11.18) — Text/Link, LWW über updatedAt (Löschen = deleted). */
export interface PinboardMessage {
  _t: 'pinboard_post';
  /** 1758l: the door's receipt id (`pkt_ack`), set when the row waits for a receipt from this peer. */
  _ob?: string;
  senderDeviceId: string;
  entry: {
    id: string;
    groupId: string;
    authorDeviceId: string;
    authorName: ShareableName;
    text?: string;
    link?: string;
    photoId?: string;
    photoMime?: string;
    order: number;
    createdAt: string;
    updatedAt: string;
    deleted?: boolean;
  };
}

/** „Mahlzeiten teilen" (0.1.106): my meals with their times, as a suggestion for the receiver's Alltag (`meal-suggestions.ts`). */
export interface MealSuggestionMessage {
  _t: 'meal_suggestion_post';
  /** The door's receipt id (`pkt_ack`), set when the peer announces `mealSuggestionCapable`. */
  _ob?: string;
  senderDeviceId: string;
  suggestion: MealSuggestion;
}

/** An offer of the group area „Essen" (0.1.107) — per field and per person LWW (`food-offers.ts`). */
export interface FoodOfferMessage {
  _t: 'food_offer_post';
  /** The door's receipt id (`pkt_ack`), set when the row waits for a receipt from this peer. */
  _ob?: string;
  senderDeviceId: string;
  offer: FoodOffer;
}

/** Eine „Wer bringt was"-Liste (11.19) — pro Feld + pro Posten LWW. */
export interface BringListMessage {
  _t: 'bring_list_post';
  /** 1758l: the door's receipt id (`pkt_ack`), set when the row waits for a receipt from this peer. */
  _ob?: string;
  senderDeviceId: string;
  list: {
    id: string;
    groupId: string;
    title: string;
    titleUpdatedAt: string;
    items: { id: string; label: string; claimedByDeviceId?: string; claimedByName?: ShareableName; updatedAt: string; removed?: boolean }[];
    createdBy: string;
    createdAt: string;
    deleted?: boolean;
    deletedAt?: string;
  };
}

/**
 * Die gemeinsame Einkaufsliste (5.62) — kontakt-basiert an die Haushalts-Mitglieder
 * (11.19-Weg). EIN Paket trägt den ganzen Stand (`payload` = alle Einträge inkl.
 * Grabsteine + der ganze Roster); der Empfänger merged pro Eintrag/Feld per LWW +
 * `boughtBy`-Vereinigung. Rein P2P, kein Server.
 */
export interface ShoppingListMessage {
  _t: 'shopping_list_post';
  senderDeviceId: string;
  payload: ShoppingListPayload;
}

/** Eine Abstimmung (11.21) — Meta per LWW, Stimmen pro Wähler per LWW (Union). */
export interface PollMessage {
  _t: 'poll_post';
  /** 1758l: the door's receipt id (`pkt_ack`), set when the row waits for a receipt from this peer. */
  _ob?: string;
  senderDeviceId: string;
  poll: {
    id: string;
    groupId: string;
    question: string;
    options: { id: string; label: string }[];
    multi: boolean;
    deadline?: string;
    votes: { voterDeviceId: string; voterName: ShareableName; optionIds: string[]; updatedAt: string }[];
    createdBy: string;
    createdAt: string;
    updatedAt: string;
    deleted?: boolean;
    deletedAt?: string;
  };
}

/**
 * Ein Stundenplan (11.28) — EIN Paket traegt den ganzen Plan: Zeitraster und
 * Eintraege. Der Empfaenger merged pro Feld, pro Raster-Zeile und pro Eintrag
 * per LWW.
 *
 * Die Form kommt als `import type` direkt aus der Lib statt hier abgeschrieben
 * zu werden: eine Kopie liefe beim naechsten Feld auseinander, und die Netz-
 * Form MUSS dieselbe sein wie die gespeicherte — der Merge liest genau diese
 * Felder. Reiner Typ-Import, zur Laufzeit bleibt nichts davon uebrig (kein
 * Import-Ring mit `menschen-group-members`).
 */
export interface TimetablePlanMessage {
  _t: 'timetable_plan';
  /** 1758l: the door's receipt id (`pkt_ack`), set when the row waits for a receipt from this peer. */
  _ob?: string;
  senderDeviceId: string;
  plan: TimetablePlan;
}

/** Ein Kosten-Item (11.22) — Ausgabe ODER Ausgleich; Union-nach-Id + LWW. */
export interface CostItemMessage {
  _t: 'cost_item';
  /** 1758l: the door's receipt id (`pkt_ack`), set when the row waits for a receipt from this peer. */
  _ob?: string;
  senderDeviceId: string;
  kind: 'expense' | 'settlement';
  item: {
    id: string;
    groupId: string;
    createdBy: string;
    createdAt: string;
    updatedAt: string;
    deleted?: boolean;
    // Ausgabe
    note?: string;
    amountCents?: number;
    payerDeviceId?: string;
    payerName?: ShareableName;
    participants?: { deviceId: string; name: ShareableName; shares?: number }[];
    splitMode?: string;
    receiptId?: string;
    receiptMime?: string;
    // Ausgleich
    fromDeviceId?: string;
    fromName?: ShareableName;
    toDeviceId?: string;
    toName?: ShareableName;
    status?: string;
  };
}

/**
 * Ein Budget-Item (11.23) — EINSTELLUNG oder AUSGABE eines persönlichen
 * Frei-Betrags. GUTSCHRIFTEN reisen bewusst NICHT über die Leitung: jedes Gerät
 * rechnet sie selbst aus der Einstellung (Schutz gegen Doppel-Gutschrift).
 */
export interface BudgetItemMessage {
  _t: 'budget_item';
  /** 1758l: the door's receipt id (`pkt_ack`), set when the row waits for a receipt from this peer. */
  _ob?: string;
  senderDeviceId: string;
  kind: 'config' | 'entry';
  item: {
    groupId: string;
    /** Wessen Budget — muss zum Absender konto-gebunden sein. */
    memberDeviceId: string;
    updatedAt?: string;
    // Einstellung
    amountCents?: number;
    rhythm?: string;
    weekday?: number;
    dayOfMonth?: number;
    startDate?: string;
    active?: boolean;
    // Ausgabe
    id?: string;
    kind?: string;
    date?: string;
    note?: string;
    createdAt?: string;
    deleted?: boolean;
  };
}

/** Anhang-Kopf (11.20) — Metadaten + Chunk-Zahl; der Blob folgt in `attachment_chunk`. */
export interface AttachmentStartMessage {
  _t: 'attachment_start';
  senderDeviceId: string;
  attachmentId: string;
  mime: string;
  /** Container-Schlüssel für die Empfangs-Bindung: Gruppen-ID — bzw. bei
   *  `scope: 'task'` die Task-ID der Freigabe-Aufgabe (5.60). */
  groupId: string;
  /** Woran der Anhang hängt (Default fehlend = `group`, Bestand 11.20).
   *  `task` = Foto-Beweis einer Freigabe-Aufgabe; der Empfänger prüft die
   *  Mitgliedschaft dann gegen `task.invitedMembers`/`invitedBy`. */
  scope?: 'group' | 'task';
  totalChunks: number;
  /** 2950q: Quittungs-Kennung — der Empfänger quittiert sie erst, wenn der
   *  ganze Anhang in seinem Speicher liegt (`putReceivedAttachment`). */
  _ob?: string;
}

/** Ein Anhang-Chunk (11.20) — 14-KB-DataURL-Ausschnitt. */
export interface AttachmentChunkMessage {
  _t: 'attachment_chunk';
  attachmentId: string;
  idx: number;
  data: string;
}

/** Ein Foto-Chunk eines Moments (Base64-DataURL-Ausschnitt, 14 KB). */
export interface MomentChunkMessage {
  _t: 'moment_chunk';
  momentId: string;
  idx: number;
  data: string;
}

/** Autor zieht einen Moment zurück — Empfänger räumt lokal. */
export interface MomentRevokeMessage {
  _t: 'moment_revoke';
  /** 1758l: the door's receipt id (`pkt_ack`), set when the row waits for a receipt from this peer. */
  _ob?: string;
  momentId: string;
  authorDeviceId: string;
  deletedAt: string;
  /**
   * Moderation (11.8): Gründer/Admin der Gruppe entfernt einen FREMDEN Moment,
   * statt dass der Autor seinen eigenen zurückzieht. Gesetzt = Moderations-Paket.
   *
   * Der Inhalt ist reine ANZEIGE-Hilfe für die Zeile beim Verfasser. WER
   * entfernen darf, liest der Empfänger ausschließlich in seinem EIGENEN Spiegel
   * nach — Rolle in der Gruppe des GESPEICHERTEN Moments, gebunden an den
   * Transport-Peer. Nichts an diesem Feld erteilt ein Recht (S17).
   */
  removedBy?: { name: ShareableName };
}

// ── Absence & Booking Messages über P2P DataChannel ─────────────────────────

// 379c: Buchungs-Sync (Modul 6.12) läuft seit dem Server-Teardown rein P2P über
// den DataChannel — kein Server-Relay (`/booking-relay`) mehr. Der Inhalt ist
// der bestehende moderator-autoritative `BookingRelayMessage`; der DataChannel
// verschlüsselt ihn E2E (Olm), eine zusätzliche Envelope-Schicht entfällt.
// 4350a: `_ob` — the order's receipt id; the receiver echoes it once the Haus handler took the message in.
export type BookingRelayP2PMessage = BookingRelayMessage & { _t: 'booking_relay'; _ob?: string };

// 379d: Abwesenheits-Sync (Modul 6.11) läuft seit dem Server-Teardown rein P2P
// über den DataChannel — kein Server-Relay (`/absence-relay`) mehr. Der Inhalt
// ist der bestehende gründer-autoritative `AbsenceRelayMessage`; der DataChannel
// verschlüsselt ihn E2E (Olm), eine zusätzliche Envelope-Schicht entfällt.
export type AbsenceRelayP2PMessage = AbsenceRelayMessage & { _t: 'absence_relay'; _ob?: string };

// ── Room Task Messages (Räume-Aufgaben-Layer Foundation, 1158a) ─────────────

/**
 * Eine RoomTask wurde im Raum angelegt oder verändert. Das vollständige
 * Objekt (inkl. `updatedAt`) wandert mit; der Empfänger merged per LWW in
 * den raum-lokalen Topf `aregoland_room_tasks_<spaceId>`.
 *
 * Fan-Out im App-Layer: pro Raum-Mitglied (außer sich selbst) einmal über
 * die jeweilige 1:1-Pair-Room — die Raum-Schlüssel-basierte Verteilung
 * (Sender Keys < 1000 / MLS analog darüber) folgt demselben Pfad wie
 * Raum-Messages und wird im Sender ausgewählt.
 */
export interface RoomTaskUpsertMessage {
  _t: 'room_task_upsert';
  spaceId: string;
  task: RoomTask;
}

/** Eine RoomTask wurde im Raum gelöscht. Idempotent beim Empfänger. */
export interface RoomTaskRemoveMessage {
  _t: 'room_task_remove';
  spaceId: string;
  taskId: string;
  removedAt: string;
}

/**
 * Kommentar an einer RoomTask — typischerweise Akzeptanz- oder Zurückweisungs-
 * Kommentar bei der Nachweis-Prüfung (1158e). Append-only, dedupe per `id`.
 */
export interface RoomTaskCommentMessage {
  _t: 'room_task_comment';
  spaceId: string;
  comment: RoomTaskComment;
}

/**
 * Profil-Teilen (Aufgabe 63a). Ein Nutzer verteilt seine eigenen, aktuell
 * geteilten Profildaten (Name/Bild/Status) an seine Kontakte — verschlüsselt
 * über die jeweilige 1:1-Pair-Room wie der restliche P2P-Verkehr, also kein
 * Klartext über Knoten/Helfer/Server. Der Empfänger legt sie in einen
 * getrennten „vom-Kontakt-geteilt"-Speicher und entschärft damit den
 * eingefrorenen Namens-Schnappschuss. LWW über `updatedAt`.
 */
export interface ProfileShareMessage {
  _t: 'profile_share';
  senderDeviceId: string;
  // Bei `deleted: true` (Profil-Löschung, Aufgabe 69a) entfällt `profile` — der
  // Empfänger entfernt dann den kompletten geteilten Eintrag (Name/Bild/Status).
  profile?: {
    displayName?: string;
    firstName?: string;
    lastName?: string;
    nickname?: string;
    status?: string;
    // Support #74: reduzierter Geburtstag — nur die freigegebenen Teile, dazu
    // die gewählten Alters-Einheiten. Welche Teile freigegeben sind, sagt das
    // Objekt selbst: was fehlt, ist nicht geteilt.
    birthday?: SharedBirthday;
    avatarBase64?: string | null;
    // 1187f: die öffentliche AL-ID des Absenders. Sie war nur beim Hinzufügen
    // bekannt; kam sie dort nicht mit, blieb sie leer und die Namens-Kaskade
    // endete bei „Unbekannt". Den Server fragen wir dazu nicht (S2, Card 1101a)
    // — sie reist P2P mit, wie im Haus-Roster (6.88). Ungeprüft von außen: der
    // Empfang prüft Form und Absender-Berechtigung.
    alId?: string;
    // 2943 (Audit K MED 2): Feld-Gruppen, die der Absender diesem Empfänger
    // nicht (mehr) zeigt — der Empfänger räumt sie aktiv (Name/Bild).
    withheld?: ('personal' | 'address' | 'contact' | 'social')[];
  };
  deleted?: boolean;
  // 74: Grund der Löschung. `account_deleted` = das ganze Konto wurde gelöscht
  // (Person dauerhaft weg → Empfänger zeigt „Gelöschtes Konto"). Fehlt der Grund
  // bei `deleted: true`, ist es die reine Profil-Löschung (69a): geteilter
  // Schnappschuss weg, gespeicherter Name bleibt, Person weiter erreichbar.
  reason?: 'account_deleted';
  // 69b: Ist das Avatar-Bild zu groß für eine einzelne Nachricht
  // (> AVATAR_SHARE_MAX), wird es stückweise über mehrere profile_share-
  // Nachrichten mit je einem `avatarChunk` übertragen und beim Empfänger wieder
  // zusammengesetzt. Solche Nachrichten tragen weder `profile` noch `deleted`.
  avatarChunk?: {
    id: string;
    index: number;
    total: number;
    totalBytes: number;
    data: string;
  };
  updatedAt: string;
}

/**
 * Geräte-Liste teilen — Multi-Device Phase 2 (Aufgabe 506). Ein Nutzer teilt die
 * Liste ALLER seiner Konto-Geräte (deviceId + Public-Key + Hauptgerät-Marker) mit
 * einem Kontakt, verschlüsselt über dieselbe 1:1-Pair-Room wie der restliche
 * P2P-Verkehr. Damit kennt der Kontakt jedes Gerät und kann Anruf/Chat an alle
 * richten (Phase 3/4). Empfänger speichert getrennt pro Kontakt
 * (`contact-device-rosters.ts`). LWW über `updatedAt`.
 *
 * `signature` ist über die kanonische Liste + `updatedAt` vom sendenden Gerät
 * signiert (leer, wenn das Konto nur mit Hardware-Touch signieren könnte — dann
 * trägt allein der bereits authentifizierte 1:1-Kanal + die Selbst-Zertifizierung
 * jedes Eintrags die Echtheit, wie beim ungesignten `profile_share`).
 */
export interface DeviceRosterMessage {
  _t: 'device_roster';
  senderDeviceId: string;
  devices: AccountDevice[];
  updatedAt: string;
  signature: string;
  /**
   * 4220az: the account's Nest card (`nest/nest-card.ts`) — which device takes
   * deliveries while none of the account's devices is online. Signed with the
   * account key on its own; the signatures above do not cover it, older devices
   * skip it.
   */
  nest?: NestCard;
  /**
   * 1817: DIE QUITTUNG SAGT, WAS ANGEKOMMEN IST — nicht nur DASS.
   *
   * Zwei Kennungen, und der Empfänger echot GENAU EINE zurück: `_ob`, wenn er
   * die Liste als BEHAUPTUNG abgelegt hat, `_obAttested`, wenn sie BEGLAUBIGT
   * bei ihm liegt. Eine Quittung, die das nicht unterscheidet, wäre in der
   * Richtung falsch, die weh tut — der Absender hielte eine Behauptung für
   * einen Beweis (**S17**).
   *
   * Woran das hängt: die Vorstell-Notiz (`delivery-queue.ts`) öffnet das Tor
   * für die Schwestergeräte, und sie heißt „der Empfänger hat unsere
   * BEGLAUBIGTE Liste". Ohne Echo gilt sie nicht — „die Leitung nahm die Bytes"
   * ist nicht „der Empfänger hat sie übernommen" (**P16**).
   *
   * Ein Alt-Client überliest beide Felder und echot nichts: dann bleibt das Tor
   * zu und nur das anlegende Gerät stellt zu, also genau das Verhalten von
   * vorher. Kein Stichtag.
   */
  _ob?: string;
  _obAttested?: string;
  /**
   * 635 (Schicht 2): öffentlicher KONTO-Schlüssel des Senders (ECDSA-P-256 JWK) und
   * dessen Signatur über DIESELBE kanonische Liste + `updatedAt` wie `signature`.
   * Der Empfänger prüft sie gegen den beim Kontakt gespeicherten Konto-Schlüssel
   * (Trust-on-first-use) — so bleibt die Geräte-Liste auch dann vertrauenswürdig,
   * wenn das ursprünglich bekannte Gerät längst tot ist (der Kontakt friert nie
   * wieder ein). Optional: fehlt der Konto-Schlüssel (Alt-Client / noch nicht
   * erzeugt), trägt wie bisher der bereits authentifizierte 1:1-Kanal.
   */
  accountKeyJwk?: JsonWebKey;
  accountSignature?: string;
  /**
   * 941: Signatur ÜBER DIE STECKBRIEF-FELDER (Name, Art, App-Version je Gerät),
   * getrennt von `signature`/`accountSignature`. Bewusst als eigenes Feld, damit
   * die kanonische Form der Liste unverändert bleibt: ein Gerät mit älterem
   * Stand prüft weiter nur die alten Signaturen und überliest den Steckbrief,
   * statt die ganze Liste zu verwerfen. Der Empfänger nimmt Steckbriefe nur an,
   * wenn diese Signatur gegen denselben Schlüssel aufgeht, der auch die Liste
   * trägt ({@link device-roster-share}).
   */
  profileSignature?: string;
  /**
   * 941 (Schritt C): Namen, die der ABSENDER für Geräte des EMPFÄNGERS vergeben
   * hat — der Weg, auf dem ein Verwalter das Gerät seines Kindes umbenennt.
   * Bewusst als Abschnitt auf dieser ohnehin bei jedem Verbinden verschickten
   * Nachricht statt als eigener Nachrichten-Typ: kein zweiter Versand-Weg, kein
   * zweites Nachreichen, keine zweite Empfangs-Schleuse.
   *
   * Der Empfänger übernimmt sie NUR von seinen Verwaltern und NUR für seine
   * eigenen Geräte, und nur wenn `peerProfileSignature` aufgeht. Für alle
   * anderen Absender wird der Abschnitt verworfen — ein normaler Kontakt kann
   * fremde Geräte nicht benennen.
   */
  peerProfiles?: Array<{ deviceId: string; name: string; profileAt: string }>;
  peerProfileSignature?: string;
  /**
   * 834 (Weg a): Beglaubigung, dass der Geräte-Schlüssel des Absenders (self-
   * zertifizierend zur `senderDeviceId`) genau diesen `accountKeyJwk` hält —
   * Signatur des Geräte-Schlüssels über den Konto-Schlüssel ({@link account-key-cert}).
   * Erst damit bindet die Verwalter-Linie die Liste an die verankerte Verwalter-ID
   * (834o), statt zirkulär gegen den mitgelieferten Schlüssel zu prüfen. Optional:
   * fehlt sie (Alt-Client / Touch-Konto vor dem Einrichtungs-Tipp), gilt der bisherige
   * nicht-beglaubigte Weg.
   */
  accountKeyCert?: string;
  /**
   * 1843: Die Nachfolge-Kette des Konto-Schlüssels, jüngste Aussage zuletzt
   * ({@link account-key-lineage}). Jede Aussage trägt ihre zwei Unterschriften
   * selbst, darum steht die Kette AUSSERHALB jeder signierten Form, und darum
   * nimmt der Empfänger sie auch von einem Absender auf, dessen Liste er sonst
   * nicht annimmt. Ein Alt-Client überliest das Feld.
   */
  accountKeyLineage?: AccountKeySuccession[];
  /**
   * 1500: DER HERKUNFTS- UND GERÄTE-BEWEIS der Liste — eine EIGENE Signatur des
   * Konto-Schlüssels über eine EIGENE kanonische Form, die zwei Dinge deckt, die
   * `signature`/`accountSignature` nicht decken:
   *
   *  1. **WESSEN Liste das ist.** Die Absender-Kennung steckt MIT in der
   *     signierten Form. `canonicalRoster` deckt sie nicht — darum blieb eine
   *     ECHTE, unveränderte Liste echt, wenn ein Dritter sie über die eigene
   *     Leitung weiterreichte (gemessen 1477x/1501d).
   *  2. **WER die aufgeführten Geräte sind.** Je Gerät reist seine
   *     Konto-Beglaubigung mit (`AccountDevice.accountKeyCert`, seit 1221k), und
   *     sie steckt ebenfalls in der signierten Form. Ohne das war die Liste über
   *     die übrigen Geräte reiner Absender-Text (gemessen 1414bn).
   *
   * Bewusst ein EIGENES Feld statt einer Erweiterung von `canonicalRoster` —
   * dieselbe Bauform wie 941: ein Gerät mit älterem Stand prüft weiter nur die
   * alten Signaturen, überliest dieses Feld und nimmt die Liste unverändert an.
   * Kein Stichtag, kein Formatwechsel (**S15**).
   *
   * Fehlt es, ist die Liste eine BEHAUPTUNG statt eines Beweises — sie wird
   * trotzdem angenommen und gespeichert wie bisher. Verworfen wird nichts: eine
   * verworfene Liste wäre genau die Lage, in der die Behauptung durchkommt
   * (1501d, Weg 1).
   */
  rosterAttestation?: string;
}

/**
 * Chat-Rückholung (901) — „mein Gerät hat den Verlauf verloren, gibst du mir
 * unseren gemeinsamen?". Trägt bewusst KEINEN Inhalt: die Frage stellt der
 * Empfänger seinem Menschen im laufenden Chat, und ohne dessen ausdrückliches
 * „Ja" passiert nichts. Ein „Nein" geht NICHT zurück — der Fragende soll keinen
 * Druck erzeugen können.
 */
export interface HistoryRestoreRequestMessage {
  _t: 'history_restore_request';
  requestId: string;
  fromDeviceId: string;
  fromName: ShareableName;
  ts: string;
  /** 4349b: the door's receipt id (`pkt_ack`), set when the peer acknowledges the restore. */
  _ob?: string;
}

/**
 * Chat-Rückholung (901) — ein Stück des gemeinsamen Verlaufs, NACH dem Ja.
 * Aus Sicht des Sendenden gespeichert (`sender: 'me'` = er selbst); die
 * Empfangsseite dreht die Seiten (`history-restore.ts`).
 */
export interface HistoryRestoreChunkMessage {
  _t: 'history_restore_chunk';
  requestId: string;
  /** 0-basiert. */
  idx: number;
  /** Gesamtzahl der Pakete; 0 heißt „Ja erteilt, aber nichts zu geben". */
  total: number;
  messages: unknown[];
  /** 4349b: the grant's receipt id — the same on every packet; the asker acknowledges it once the history is complete. */
  _ob?: string;
}

/**
 * Gemeinsame Termine zurück (901c) — Antwort auf dieselbe Anfrage, aber ohne
 * eigene Zustimmungs-Frage: zurück geht nur, woran der Fragende ohnehin schon
 * beteiligt ist (siehe `calendar-resync.ts`).
 */
export interface CalendarResyncOfferMessage {
  _t: 'calendar_resync_offer';
  requestId: string;
  idx: number;
  total: number;
  /** Termine, die der SENDER organisiert und zu denen der Fragende eingeladen ist. */
  invites: unknown[];
  /** Termine, die der FRAGENDE organisiert hat (aus der Einladungs-Kopie). */
  own: unknown[];
  /** 4349c: the order's receipt id — the same on every packet; the asker acknowledges it with the last one. */
  _ob?: string;
}

/**
 * 1377f — Die Gegenseite sitzt in diesem Paar-Raum. Dort sitzt sie nur, wenn
 * IHRE App mich als Chat hat; der Server lässt nur die zwei im Namen genannten,
 * nachgewiesenen Geräte hinein (1378). Für die Kontakt-Warteschlange ist das
 * der Abschluss durch das Ziel selbst: der Server sagt einem Absender ohne
 * Grund nicht mehr, ob seine Kopplung ankam (`onPairPeerPresent` in
 * `contact-pairing.ts`, verdrahtet in `use-inbox-listener.ts`). Ein Ereignis
 * statt eines Imports, damit hier kein Kreis zur Warteschlange entsteht.
 */
export const PAIR_PEER_PRESENT_EVENT = 'aregoland-pair-peer-present';
function emitPairPeerPresent(roomId: string): void {
  try {
    window.dispatchEvent(new CustomEvent(PAIR_PEER_PRESENT_EVENT, { detail: { roomId } }));
  } catch {
    /* kein window (Test) */
  }
}

/**
 * 1831 — Über diesen Paar-Raum kommt nichts hinüber: die Gegenseite hat den
 * Absender gesperrt (oder umgekehrt). Der Server sagt es beim Beitritt, und
 * zwar nur der nachgewiesenen Kennung selbst (**S17**).
 *
 * Wer es hört, beendet das Versuchen seiner wartenden Sendungen — sie bleiben
 * beim Absender als „nicht zugestellt" liegen (**P16**, **S2**). Ein Ereignis
 * statt eines Imports, aus demselben Grund wie oben: sonst entstünde hier ein
 * Kreis zu den Warteschlangen.
 *
 * Das Ereignis trägt KEINEN Grund. Es sagt, was das Gerät weiß — dass nichts
 * ankommt —, nicht, warum.
 */
export const PAIR_REFUSED_EVENT = 'aregoland-pair-refused';

/**
 * 2943 (I MED 4): the receiver refused a file of mine for good (too large, no
 * storage, size and chunk count do not fit). `detail: { roomId, msgId, reason }`.
 * The manager stops sending that file to that room (`sendFile` /
 * `sendGroupFile` return false at once); whoever shows the message marks it
 * failed from this event.
 */
export const FILE_REFUSED_EVENT = 'aregoland-file-refused';
/* 4931v: the refusal memory's bound (500, the oldest goes first) and the three reasons are the core's (`file_rx.rs`). */
function emitPairRefused(roomId: string): void {
  try {
    window.dispatchEvent(new CustomEvent(PAIR_REFUSED_EVENT, { detail: { roomId } }));
  } catch {
    /* kein window (Test) */
  }
}

/**
 * 4220ba: the send tags whose packets a sender hands to the recipient's Nest
 * (`P2PManager.offerNest` — each one-frame kind of the delivery door) and that
 * a device takes back from its Nest. Nothing else is run from a Nest's mail.
 */
const NEST_INGEST_TAGS: ReadonlySet<OutboundKey> = new Set<OutboundKey>([
  'untagged:message', 'untagged:group-message', 'group_event',
  'calendar_invite', 'calendar_invite_cancel', 'calendar_rsvp', 'calendar_proposal', 'calendar_proposal_response', 'event_alternative_proposal',
  'task_invite', 'task_invite_revoke', 'task_list_invite', 'task_list_invite_revoke', 'task_status_update', 'task_list_item_status',
  'task_invite_decline', 'task_approval_report', 'task_approval_decision', 'family_reward',
  'moment_revoke', 'moment_react', 'moment_comment',
  'pinboard_post', 'bring_list_post', 'food_offer_post', 'meal_suggestion_post', 'poll_post', 'timetable_plan', 'cost_item', 'budget_item',
  'group_areas', // 4348d
  'msg_edit', 'msg_delete', 'chat_clear', // 4349
  'history_restore_request', 'history_restore_chunk', // 4349b
  'calendar_resync_offer', // 4349c
  'booking_relay', 'absence_relay', // 4350a
  'room_task_upsert', 'room_task_remove', 'room_task_comment', // 4350b
  'shopping_list_post', // 4350c
  'pocket_money_config', 'pocket_money_entry', 'pocket_money_request', // 4350d
  'family_round', // 4350e
  'mls_welcome', // 4354m
]);

/**
 * 4220bo: a packet that goes in several frames — a file, a moment with its
 * medium, a Kreis attachment — reaches a Nest as ONE mail of this pseudo tag,
 * its payload the frames in order (`{tag, payload}[]`). Only these frame tags
 * may stand in it, and only up to {@link NEST_MEDIA_MAX_BYTES} of medium: what
 * is larger waits for the recipient's own devices as before (CEO 4220ca, way 1
 * — nothing of it passes our server in pieces).
 */
export const NEST_FRAMES_TAG = 'nest:frames';
const NEST_FRAME_TAGS: ReadonlySet<OutboundKey> = new Set<OutboundKey>([
  'file', 'file:group', 'moment_start', 'moment_chunk', 'attachment_start', 'attachment_chunk',
]);
/** The largest medium handed to a Nest (raw bytes; sealed it is ~16/9 of it, under the server's frame cap). */
export const NEST_MEDIA_MAX_BYTES = 8 * 1024 * 1024;
type NestFrame = { tag: OutboundKey; payload: string };
/** 4353d: a packet as its first frame + a body the other frames are cut from (`NestBodyForm`). */
type NestBodyBuild = {
  first: NestFrame;
  chunks: { tag: OutboundKey; base: Record<string, unknown>; cut: 'b64' | 'text'; unit: number };
  blob: Blob;
};

export class P2PManager {
  private conns = new Map<string, Conn>();

  /**
   * DER AUSWEIS-RIEGEL JEDES SENDE-WEGS mit Zeile — und die Meldung, wenn er
   * greift.
   *
   * Ohne gueltigen Ausweis geht nichts hinaus ({@link admitSendRoom}, Card
   * 0.57). Bis 1825z sah man das nur in der Konsole, und die faellt im
   * Produktions-Bau ganz weg (`drop: ['console']` in `vite.config.ts`, gemessen
   * am ausgelieferten Buendel: Befund des Pruefers, 1825ac). Draussen blieb also
   * gar keine Spur, und in der Karte stand die Abweisung wie ein gewoehnlicher
   * Fehlversuch da. Darum schreibt sie der Riegel selbst in die Zustell-Karte —
   * ohne Kennungen, nur der Weg und was fuer ein Wert ankam.
   */
  private ausweis(room: SendRoom, weg: SendWay): string | null {
    const erlaubt = SEND_WAY_KINDS[weg];
    const roomId = admitSendRoom(room, weg, erlaubt);
    // 2958il (P64): over a refused pair room nothing gets across. The no at
    // join (`onRefused`) ended what waited THEN; whatever is parked later for
    // the same room hears it here, at the one door every send with a row
    // passes — the park is awaited before the send (`deliver`), so the fresh
    // entry is already there. `endTryingForRoom` is idempotent.
    if (roomId !== null && this.conns.get(roomId)?.pairRefused) emitPairRefused(roomId);
    if (roomId === null) {
      const sorte = sendRoomKind(room);
      logDiag(
        'delivery',
        'Sendung abgewiesen — kein gültiger Sende-Ausweis',
        `weg=${weg} · wert=${typeof room}${sorte ? ` · Ausweis für ${sorte}` : ''} · dieser Weg trägt ${erlaubt.join(', ')}`,
      );
    }
    return roomId;
  }

  constructor() {
    // Die Zustell-Sonde (Card 0.68) sieht über diesen Griff nach, welchen Weg die
    // Leitung zu einem Ziel wirklich nimmt (`getStats`, gewähltes Kandidatenpaar).
    // Nur lesend, und nur, wenn die Sonde eingeschaltet ist.
    registerDeliveryLineLookup((roomId) => this.conns.get(roomId)?.pc ?? null);
    // 4220ba: what my Nest took for me while I was away comes in here.
    setNestMailSink((roomId, tag, payload) => this.ingestFromNest(roomId, tag, payload));
    // 4353e: and what came with a body (a file of any size) — frames cut from it.
    setNestBodySink((roomId, form, body) => this.ingestFromNestBody(roomId, form, body));
  }
  private fileBuffers: Map<string, { fileName: string; fileMime: string; totalChunks: number; chunks: (string | null)[]; received: number; roomId: string; sentAt?: number }> | null = null;
  /** Gruppen-File-Transfer-Buffer (1188). Key = `${roomId}|${chunkId}`. */
  private groupFileBuffers: Map<string, {
    fileName: string; fileMime: string; totalChunks: number;
    chunks: (string | null)[]; received: number; roomId: string;
    groupId: string; senderDeviceId: string; senderName: ShareableName;
    groupMeta?: GroupWireMeta;
    members?: P2PIncomingGroupMessage['members'];
    sentAt?: number;
  }> | null = null;
  /**
   * 879: Große Dateien im Strom-Modus. Die Bytes liegen NICHT hier, sondern
   * stückweise im `file-chunk-store` — hier stehen nur die Kopfdaten, damit die
   * fertige Datei am Ende der richtigen Nachricht zugeordnet wird.
   * Key = `${roomId}|${chunkId}`.
   */
  private streamingFiles = new Map<string, {
    tid: string; roomId: string; fileName: string; fileMime: string; totalChunks: number;
    groupId?: string; senderDeviceId?: string; senderName?: ShareableName;
    groupMeta?: GroupWireMeta;
    members?: P2PIncomingGroupMessage['members'];
    /** The sender's send time from the file head (`at`, read through `readSentAt`). */
    sentAt?: number;
  }>();
  /**
   * 879: Wer gerade auf den Wiederaufnahme-Punkt der Gegenseite wartet
   * (`file_resume`). Key = `${roomId}|${chunkId}`.
   */
  private fileResumeWaiters = new Map<string, (fromIdx: number) => void>();
  /**
   * 2943 (I MED 4): files the receiver refused for good, `${roomId}|${msgId}` →
   * reason. A resend of such a file goes nowhere (no wire traffic).
   */
  private refusedFiles = new Map<string, IncomingRefusal>();

  /** 2943 (I MED 4): did the receiver of this room refuse this file? */
  isFileRefused(roomId: string, msgId: string): IncomingRefusal | null {
    return this.refusedFiles.get(`${roomId}|${msgId}`) ?? null;
  }

  /** 2943 (I MED 4): the receiver refused my file — remember, stop waiting, tell the app. */
  private takeFileRefusal(roomId: string, msgId: string, reason: IncomingRefusal): void {
    const key = `${roomId}|${msgId}`;
    if (fileRx<{ evictOldest: boolean }>('refuse', { size: this.refusedFiles.size, has: this.refusedFiles.has(key) }).evictOldest) {
      const oldest = this.refusedFiles.keys().next().value;
      if (oldest !== undefined) this.refusedFiles.delete(oldest);
    }
    this.refusedFiles.set(key, reason);
    // A waiting sender stops before the chunks (`awaitResumePoint` → -1).
    this.fileResumeWaiters.get(key)?.(-1);
    // No wake-up for a file the receiver will never take.
    const timer = this.pendingDeliveryAcks.get(key);
    if (timer) { clearTimeout(timer); this.pendingDeliveryAcks.delete(key); }
    logDiag('connection', 'file refused by the receiver', `room=${diagShortId(roomId)} reason=${reason}`);
    try {
      window.dispatchEvent(new CustomEvent(FILE_REFUSED_EVENT, { detail: { roomId, msgId, reason } }));
    } catch { /* no window */ }
  }
  /** 2013: gewickelt in `settleStoredReceipt` — siehe `onMessage`. */
  private messageCb: ((roomId: string, msg: P2PIncomingMessage) => Promise<ReceiptVerdict>) | null = null;
  private statusCb: StatusCb | null = null;
  private contactCb: ContactCb | null = null;
  private callSignalCb: CallSignalCb | null = null;
  // 448bs: bereits verarbeitete Anruf-Signal-Nonces pro Room. Ein Signal kommt
  // über zwei Wege (direkter DataChannel + versiegelter Notweg-Relay) und ggf.
  // mehrfach (Sende-Wiederholungen) — nur der erste Doppelgänger wird verarbeitet.
  private seenCallNonces = new Map<string, Set<string>>();
  // 3721: the tails of the call frames opened per room. A relay copy that does
  // not open is mostly the twin of one the data channel opened already; only one
  // whose twin never opened lost a signal — that one goes into the call trail.
  private openedCallFrames = new Map<string, string[]>();
  private unopenedCallFrames = new Map<string, number>();
  // 4881: the callee's decline, said again a few times (call-decline.ts).
  private declineEcho = new DeclineEcho((roomId, signal) => { void this.sendCallSignal(roomId, signal); });
  // 448ag: Zustell-Quittung. deliveryAckCb feuert, wenn der Empfänger den Empfang
  // bestätigt (Status → 'delivered' bleibt). deliveryAckTimeoutCb feuert, wenn
  // binnen DELIVERY_ACK_TIMEOUT_MS KEINE Quittung kam (Kanal tot/eingefroren) →
  // Empfänger wecken + Nachricht nachsenden. pendingDeliveryAcks hält die
  // laufenden Timer pro Nachrichten-ID, damit eine eintreffende Quittung sie löscht.
  // 1758: `Promise<unknown>` statt `Promise<void>` — der Rückgabewert wird nur
  // ABGEWARTET (1816: das Räumen der Datei-Warteschlange läuft über IndexedDB),
  // nie gelesen. Ihn auf `void` zu verengen zwang den Rückruf, sein Ergebnis
  // wegzuwerfen, obwohl der Aufrufer es gar nicht anschaut.
  private deliveryAckCb: ((roomId: string, msgIds: string[]) => void | Promise<unknown>) | null = null;
  // 802 (4.77): Timeout-Callback trägt KEIN text mehr — die Nachricht liegt seit
  // Outbox-first schon vor dem Senden in der Queue, hier wird nur noch geweckt.
  private deliveryAckTimeoutCb: ((roomId: string, msgId: string, peerDeviceId: string) => void) | null = null;
  private pendingDeliveryAcks = new Map<string, ReturnType<typeof setTimeout>>();
  /**
   * 1818 (Card 0.81): Wer auf den BELEG eines Ziels wartet — je Paar-Raum und
   * Kennung, derselbe Schlüssel wie bei {@link pendingDeliveryAcks}.
   *
   * EINE EIGENE UHR, UND DAS IST ABSICHT. Sie misst dieselbe Frist wie der
   * Quittungs-Wecker (`DELIVERY_ACK_TIMEOUT_MS`), muss aber auch dann ablaufen,
   * wenn der gar nicht gestellt wurde — `armDeliveryAck` steigt ohne bekannte
   * Gegenseite aus. Ein Halt, dessen Uhr fehlt, hielte für immer, und die
   * zurückgehaltenen Geräte bekämen nie etwas (**P16**). Ihr einziger Ausgang
   * nach Ablauf ist „kein Beleg" — also auffächern wie bisher.
   */
  private spreadWaiters = new Map<string, { resolve(spread: boolean): void; timer: ReturnType<typeof setTimeout> }>();
  // 802 (4.77): generische Paket-Quittung (Aufgaben/Listen, `_ob`→`pkt_ack`) und die
  // „was kam seit X?"-Delta-Steuerpakete.
  private packetAckCb: ((roomId: string, ackIds: string[]) => void | Promise<void>) | null = null;
  private deliveryStateRequestCb: ((roomId: string, since: number | null) => void) | null = null;
  private deliveryStateCb: ((roomId: string, maxSeq: number) => void) | null = null;
  // 1816 (Card 0.69): wer darauf wartet, dass sich die Gegenseite auf einer
  // frischen Leitung vorstellt (id-Handshake) — dann steht fest, ob sie die
  // Nachfrage vor dem Nachsenden versteht.
  private haveCapWaiters = new Map<string, Array<(capable: boolean) => void>>();
  private calendarInviteCb: ((roomId: string, invite: CalendarInviteMessage) => ReceiptResult) | null = null;
  private calendarInviteCancelCb: ((roomId: string, msg: CalendarInviteCancelMessage) => ReceiptResult) | null = null;
  private calendarRsvpCb: ((roomId: string, rsvp: CalendarRsvpMessage) => ReceiptResult) | null = null;
  private calendarProposalCb: ((roomId: string, proposal: CalendarProposalMessage) => ReceiptResult) | null = null;
  private calendarProposalResponseCb: ((roomId: string, response: CalendarProposalResponseMessage) => ReceiptResult) | null = null;
  private eventAlternativeProposalCb: ((roomId: string, msg: EventAlternativeProposalMessage) => ReceiptResult) | null = null;
  private bookingRelayCb: ((roomId: string, msg: BookingRelayMessage) => ReceiptResult) | null = null;
  private absenceRelayCb: ((roomId: string, msg: AbsenceRelayMessage) => ReceiptResult) | null = null;
  private taskInviteCb: ((roomId: string, msg: TaskInviteMessage) => ReceiptResult) | null = null;
  private taskStatusUpdateCb: ((roomId: string, msg: TaskStatusUpdateMessage) => ReceiptResult) | null = null;
  private taskListInviteCb: ((roomId: string, msg: TaskListInviteMessage) => ReceiptResult) | null = null;
  private taskListItemStatusCb: ((roomId: string, msg: TaskListItemStatusMessage) => ReceiptResult) | null = null;
  private taskListInviteRevokeCb: ((roomId: string, msg: TaskListInviteRevokeMessage) => ReceiptResult) | null = null;
  private taskInviteRevokeCb: ((roomId: string, msg: TaskInviteRevokeMessage) => ReceiptResult) | null = null;
  private taskInviteDeclineCb: ((roomId: string, msg: TaskInviteDeclineMessage) => ReceiptResult) | null = null;
  private taskApprovalReportCb: ((roomId: string, msg: TaskApprovalReportMessage) => ReceiptResult) | null = null;
  private taskApprovalDecisionCb: ((roomId: string, msg: TaskApprovalDecisionMessage) => ReceiptResult) | null = null;
  private momentPostCb: ((roomId: string, moment: MomentWire & { photo?: string; video?: string; audio?: string }, held?: MomentMediaHeld, small?: { kind: MomentMediaKind; originalBytes: number }) => ReceiptResult) | null = null;
  /** 1490af: may this head's medium be taken in? No callback = take (tests, old wiring). */
  private momentMediaAdmitCb: ((roomId: string, head: { momentId: string; kind: MomentMediaKind; bytes: number }) => 'take' | MomentMediaHoldCause) | null = null;
  private momentMediaRequestCb: ((roomId: string, msg: MomentMediaRequestMessage) => void) | null = null;
  /** 1490bd: how far an incoming moment medium has got — for „Wird übertragen: x von y MB". */
  private momentProgressCb: ((momentId: string, received: number, total: number) => void) | null = null;
  /** 1490af: heads whose medium was not taken in — filed by the `moment_start` branch. */
  private momentHeld = new Map<string, MomentMediaHeld & { sendId?: string }>();
  /** 1490af: running `sendMoment` transfers (sendId → room) and the ones a receiver held. */
  private momentSends = new Map<string, string>();
  private momentSendsHeld = new Set<string>();
  private momentRevokeCb: ((roomId: string, msg: MomentRevokeMessage) => ReceiptResult) | null = null;
  private momentReactCb: ((roomId: string, msg: MomentReactMessage) => ReceiptResult) | null = null;
  private groupCallRingCb: ((roomId: string, msg: GroupCallRingMessage) => void) | null = null;
  private groupCallCancelCb: ((roomId: string, msg: GroupCallCancelMessage) => void) | null = null;
  private groupCallLiveCb: ((roomId: string, msg: GroupCallLiveMessage) => void) | null = null;
  private groupCallKeyCb: ((roomId: string, msg: GroupCallKeyMessage) => void) | null = null;
  private pocketMoneyConfigCb: ((roomId: string, msg: PocketMoneyConfigMessage) => ReceiptResult) | null = null;
  private groupAreaConfigCb: ((roomId: string, msg: GroupAreaConfigMessage) => ReceiptResult) | null = null;
  private pinboardCb: ((roomId: string, msg: PinboardMessage) => ReceiptResult) | null = null;
  private bringListCb: ((roomId: string, msg: BringListMessage) => ReceiptResult) | null = null;
  private foodOfferCb: ((roomId: string, msg: FoodOfferMessage) => ReceiptResult) | null = null;
  private shoppingListCb: ((roomId: string, msg: ShoppingListMessage) => ReceiptResult) | null = null;
  private pollCb: ((roomId: string, msg: PollMessage) => ReceiptResult) | null = null;
  private timetableCb: ((roomId: string, msg: TimetablePlanMessage) => ReceiptResult) | null = null;
  private costItemCb: ((roomId: string, msg: CostItemMessage) => ReceiptResult) | null = null;
  private budgetItemCb: ((roomId: string, msg: BudgetItemMessage) => ReceiptResult) | null = null;
  private pocketMoneyEntryCb: ((roomId: string, msg: PocketMoneyEntryMessage) => ReceiptResult) | null = null;
  private pocketMoneyRequestCb: ((roomId: string, msg: PocketMoneyRequestMessage) => ReceiptResult) | null = null;
  private familyRewardCb: ((roomId: string, msg: FamilyRewardMessage) => ReceiptResult) | null = null;
  private familyRoundCb: ((roomId: string, msg: FamilyRoundMessage) => ReceiptResult) | null = null;
  private momentCommentCb: ((roomId: string, msg: MomentCommentMessage) => ReceiptResult) | null = null;
  /** Reassembly-Puffer für Moment-Medien (Key `roomId|momentId`), analog fileBuffers. */
  private momentBuffers = new Map<string, { moment: MomentWire; totalChunks: number; chunks: Map<number, string>; received: number; mediaKind: MomentMediaKind; mediaBytes?: number; lastAt: number; ob?: string; small?: { originalBytes: number } }>();
  /** 3005x: runs while half moments are open, drops the idle ones (`sweepMomentBuffers`). */
  private momentSweepTimer: ReturnType<typeof setInterval> | null = null;
  private attachmentBuffers = new Map<string, { senderDeviceId: string; mime: string; groupId: string; scope?: 'group' | 'task'; totalChunks: number; chunks: string[]; received: number; lastAt: number; ob?: string }>();
  /** 2944e #2: darf dieser Absender in diesen Container überhaupt einen Anhang legen? Gefragt am KOPF, bevor ein Puffer entsteht. */
  private attachmentAdmitCb: ((roomId: string, head: { senderDeviceId: string; attachmentId: string; groupId: string; scope?: 'group' | 'task' }) => boolean) | null = null;
  private attachmentCb: ((roomId: string, info: { senderDeviceId: string; attachmentId: string; mime: string; groupId: string; scope?: 'group' | 'task'; dataUrl: string }) => ReceiptResult) | null = null;
  private roomTaskUpsertCb: ((roomId: string, msg: RoomTaskUpsertMessage) => ReceiptResult) | null = null;
  private roomTaskRemoveCb: ((roomId: string, msg: RoomTaskRemoveMessage) => ReceiptResult) | null = null;
  private roomTaskCommentCb: ((roomId: string, msg: RoomTaskCommentMessage) => ReceiptResult) | null = null;
  /** 2013: gewickelt in `settleStoredReceipt` — siehe `onGroupMessage`. */
  private groupMessageCb: ((roomId: string, msg: P2PIncomingGroupMessage) => Promise<ReceiptVerdict>) | null = null;
  private fileStartCb: FileStartCb | null = null;
  private fileProgressCb: FileProgressCb | null = null;
  private fileEndCb: FileEndCb | null = null;
  private groupEventCb: GroupEventCb | null = null;
  private profileShareCb: ProfileShareCb | null = null;
  private deviceRosterCb: DeviceRosterCb | null = null;
  private historyRestoreRequestCb: ((roomId: string, msg: HistoryRestoreRequestMessage) => ReceiptResult) | null = null;
  private historyRestoreChunkCb: ((roomId: string, msg: HistoryRestoreChunkMessage) => ReceiptResult) | null = null;
  private calendarResyncOfferCb: ((roomId: string, msg: CalendarResyncOfferMessage) => ReceiptResult) | null = null;
  private mlsWelcomeCb: MlsWelcomeCb | null = null;
  private messageEditCb: ((roomId: string, msgId: string, newText: string) => ReceiptResult) | null = null;
  private messageDeleteCb: ((roomId: string, msgId: string) => ReceiptResult) | null = null;
  private chatClearCb: ((roomId: string) => ReceiptResult) | null = null;
  private globalIdentityPayload: string | undefined;
  /** Der Identitäts-Store der Seite (Registrierungs-ID + Identitätskennung,
   *  `signal-store.ts`; lazy-loaded). Erst mit ihm stehen Olm-Konto und Bündel. */
  private signalStore: SignalStore | null = null;
  /** 1852: Olm-Rahmen, die vor dem Store ankamen und auf ihn warten — in Ankunfts-Reihenfolge. */
  private signalStoreWaiters: Array<() => void> = [];
  /** 1852: Wartezeit eines Olm-Rahmens auf den Store — ein Feld statt nur der
   *  Konstante, damit der Leitungs-Test den Ablauf erreicht, ohne 30 s zu warten. */
  private signalStoreWaitMs = SIGNAL_STORE_WAIT_MS;
  /** Eigenes signiertes Live-Bundle (379e) — geht im id-Handshake direkt P2P
   *  an die Gegenseite. `null`, wenn (noch) keins signiert werden konnte. */
  private localSignalBundle: LocalSignalBundle | null = null;
  /**
   * 740: Die gemeinsame Signaling-Leitung. Statt einer eigenen WS pro Chat-Room
   * (früher 6-7 parallel, Verbindungs-Sturm) läuft alles über EINEN Mux — dieselbe
   * Instanz nutzt auch device-sync-mesh, sodass Chat + Geräteabgleich sich eine
   * Leitung teilen. Der Mux hält die Leitungs-`selfId` (654: Zombie-Verdrängung),
   * den Heartbeat und den Reconnect (früher pro Conn) — der P2PManager steuert nur
   * noch die WebRTC-Schicht pro Room und meldet Rooms über `joinRoom`/`leaveRoom`
   * an. Foreground/Online-Wecken macht der Mux selbst (visibilitychange/online).
   */
  private readonly mux: SignalingMux = getSignalingMux();

  /**
   * Stellt sicher, dass für einen Room eine frische Verbindung steht: legt sie an,
   * wenn keine existiert, sorgt dafür dass der Room auf der gemeinsamen Leitung
   * registriert ist, und probt/reconnectet die (evtl. eingefrorene) Leitung sofort.
   * Genutzt vom Anruf-Push (350d): trifft das Wecksignal eine im Hintergrund
   * eingefrorene App, ist die Leitung zum Anrufer oft ein Zombie — das hier zieht
   * sie sofort hoch, damit der eingehende Anruf-Offer ohne Heartbeat-Wartezeit
   * ankommt und das Klingel-Banner zeigt.
   */
  ensureFreshConnection(roomId: string, urgent = false) {
    const c = this.conns.get(roomId);
    if (!c) { this.connect(roomId); return; }
    // 740: Room auf der Leitung sicherstellen (falls die Verbindung nie stand oder
    // der Room verlassen wurde), dann die gemeinsame Leitung wecken. 666: NUR mit
    // urgent=true (Anruf-Weck-Pfade) gilt die kurze 2-s-Pong-Frist — dort trifft die
    // Probe fast sicher einen aufgetauten Zombie, und die volle Frist verbrannte das
    // Klingelfenster des Anrufers (Forgejo #40). Alle übrigen Aufrufer (Nachrichten-
    // Flush, Fan-out, Kontakt-Anlage) behalten die volle Frist: unter Last würde 2 s
    // dort lebende Sockets fälschlich killen — genau die 654-Regression.
    if (!this.mux.hasRoom(roomId)) this.mux.joinRoom(roomId, this.roomHandlers(c));
    // 1902: registriert ist nicht beigetreten — ein Raum, den der Server aus
    // einem vorübergehenden Grund (`full`) abgelehnt hat, bekommt bei diesem
    // Anlass genau einen neuen `join`, auch nach dem Ende des Nachfassens.
    else this.mux.retryRejected(roomId);
    this.mux.wake(urgent ? CALL_WAKE_PONG_TIMEOUT_MS : undefined);
    // 550v — Beim Anruf-Wecken die geprüfte Signal-Linie sofort nachfordern.
    // Steht der DataChannel (z.B. als nach Netzwechsel wieder „open" gemeldeter
    // Zombie) noch, hängt die Verbindung aber auf der ungeprüften ECDH-Leitung,
    // werden ALLE Anruf-Signale still verworfen (454cn fail-closed: Anrufe nur
    // über Signal). Genau das ist Aras' „klingelt weiter, mal geht mal nicht" am
    // gesperrten/kalten Gerät: Offer/Answer fallen lautlos durch, beide Seiten
    // klingeln endlos. Der erneute id-Handshake trägt das Live-Bundle nach und
    // erzwingt die Konvergenz auf Signal, sodass Offer/Answer durchkommen. Greift
    // NUR bei offenem Kanal ohne Signal-Session — No-Op, wenn Signal schon steht
    // (kein Sicherheits-Aufweichen, die geprüfte Linie bleibt Pflicht). Bei toter
    // Leitung baut der Mux (mux.wake oben) sie neu auf; der frische Kanal sendet
    // den Handshake bei onLineOpen/Aufbau ohnehin.
    if (c.channel?.readyState === 'open' && !c.signalSession) void this.sendIdHandshake(c);
    // 680: Signaling lebt, aber die WebRTC-Schicht liegt flach (DataChannel nach
    // Netz-Blip zu, peer state disconnected). Der Server sendet bei zwei still
    // verbundenen Sockets nie wieder peer_joined — ohne diesen Anstoß bliebe der
    // Room für immer in 'waiting' und jede Nachricht in der Pending-Queue. Ein
    // Sende-Versuch (Fan-out) stößt den Wiederaufbau hier mit an; bei gesunder
    // Verbindung oder laufendem Aufbau ist das ein No-Op.
    if (c.channel?.readyState !== 'open' && c.status !== 'connecting' && !this.renegotiateBuildFresh(c)) {
      // 896: Ein Anstoß von außen (Senden, Anruf-Weckruf, Kontakt-Anlage) fängt
      // die Treppe wieder ganz unten an. Vorher blieb `renegotiateAttempts` nach
      // einer erschöpften Treppe auf dem Höchstwert stehen — der Nutzer drückte
      // „Senden"/„Anrufen" und der ERSTE Versuch kam erst 30 s später (in der
      // Dauerschleife sogar erst nach einer Minute). Genau die gefühlte
      // „mal geht's, mal nicht"-Verzögerung. cancel+schedule stellt einen schon
      // laufenden Timer neu; ein FRISCHER Aufbau wird oben ausgeschlossen.
      this.cancelRenegotiate(c, true);
      this.scheduleRenegotiate(c);
    }
  }

  // ── 680: Wiederaufbau der WebRTC-Schicht bei lebendem Signaling ────────────

  /**
   * true = dieses Gerät ist die deterministische Re-Offer-Seite des 1:1-Pair-
   * Rooms (eigene ID ist die ERSTE der sortierten Room-ID `id1:id2`). Beim
   * Wiederaufbau nach einem Abbruch offeriert genau EINE Seite; die andere
   * bittet per `reoffer`-Stups über das Signaling um einen frischen Offer.
   * So kollidieren nie zwei gleichzeitige Offers (Glare).
   */
  private isPairInitiator(roomId: string): boolean {
    const parts = roomId.split(':');
    if (parts.length !== 2) return false;
    let me: string | undefined;
    try { me = ownIdentityForRoom(roomId)?.deviceId; } catch { me = undefined; }
    return !!me && parts[0] === me;
  }

  /** Geplanten Wiederaufbau stoppen. resetAttempts bei Erfolg ('connected' /
   *  Kanal offen) und bei peer_left (Gegenseite weg → peer_joined übernimmt). */
  private cancelRenegotiate(c: Conn, resetAttempts: boolean) {
    if (c.renegotiateTimer) { clearTimeout(c.renegotiateTimer); c.renegotiateTimer = undefined; }
    // 896: Zurücksetzen heißt auch raus aus der langsamen Dauerschleife — der
    // nächste Bruch bekommt wieder die schnelle Treppe von 1 s an.
    if (resetAttempts) {
      const fresh = renegotiateReset();
      c.renegotiateAttempts = fresh.attempts;
      c.renegotiateSlow = fresh.slow;
    }
  }

  /**
   * true = ein frischer eigener Verbindungsaufbau läuft gerade (Handshake oder
   * pc steht schon, nur der Kanal ist noch nicht offen — auf Relay-Pfaden kann
   * das >1 s dauern). Den darf die Renegotiation nicht zertreten. Nach 20 s
   * ohne offenen Kanal gilt der Aufbau als hängend und darf ersetzt werden
   * (ein Offer in einen leeren Room bleibt z.B. für immer in 'new' — dort
   * feuert nie ein 'failed').
   */
  private renegotiateBuildFresh(c: Conn): boolean {
    const fresh = c.handshakeAt !== undefined && performance.now() - c.handshakeAt < RENEGOTIATE_BUILD_FRESH_MS;
    if (!fresh) return false;
    // Ein schon wieder GESCHLOSSENER Kanal ist kein laufender Aufbau — die
    // Schicht ist tot (z.B. Abbruch kurz nach dem Verbinden), sofort heilen.
    if (c.channel && (c.channel.readyState === 'closed' || c.channel.readyState === 'closing')) return false;
    if (c.status === 'handshake') return true;
    const st = c.pc?.connectionState;
    return st === 'new' || st === 'connecting' || st === 'connected';
  }

  /**
   * Frischen WebRTC-Handshake anstoßen, obwohl das Signaling lebt (der Fall,
   * den peer_joined/offer nicht abdecken — beide Sockets blieben im Room).
   * Gestaffelt über RENEGOTIATE_DELAYS_MS; idempotent (läuft schon ein Timer,
   * passiert nichts). Nur für echte 1:1-Pair-Rooms `id1:id2` mit eigener ID —
   * nur dort ist die Re-Offer-Rolle deterministisch ableitbar. Die Re-Offer-Seite sendet
   * selbst einen frischen Offer; die andere Seite schickt einen inhaltslosen
   * `reoffer`-Stups, den der Server blind an die Gegenseite durchreicht
   * (Eiserne Regel: reine Vermittlung, kein Inhalt, kein Speicher).
   */
  private scheduleRenegotiate(c: Conn) {
    if (c.destroyed || c.renegotiateTimer) return;
    // 1831: Gegen eine Sperre wird gar nicht mehr aufgebaut. Das ist der
    // Unterschied zu jedem anderen Grund, aus dem die Treppe hier stehenbleibt:
    // die übrigen sind „im Moment nicht", dieser ist „nicht". Er hebt sich beim
    // nächsten Beitritt ohne Nein von selbst auf — es gibt also keinen
    // Schalter, der ihn dauerhaft macht (**S12**).
    if (c.pairRefused) return;
    // 740: Room sicher leer (Gegenseite offline) → Treppe zwecklos: der Stups/
    // Offer verpufft (Server puffert nichts) und öffnet nur TURN-Allokationen.
    // Kommt die Gegenseite wieder, übernimmt peer_joined den Aufbau. Nur die
    // GEWISSE Leere (0) blockiert; unbekannt (undefined) bleibt fail-open.
    if (c.peersInRoom === 0) return;
    const parts = c.roomId.split(':');
    if (parts.length !== 2) return;
    let me: string | undefined;
    try { me = ownIdentityForRoom(c.roomId)?.deviceId; } catch { me = undefined; }
    if (!me || (parts[0] !== me && parts[1] !== me)) return;
    // 896: In der Dauerschleife gilt der lange Takt, sonst die schnelle Treppe.
    const delay = renegotiateDelayMs({ attempts: c.renegotiateAttempts, slow: !!c.renegotiateSlow });
    c.renegotiateDueAt = performance.now() + delay;
    c.renegotiateTimer = setTimeout(() => {
      c.renegotiateTimer = undefined;
      if (c.destroyed) return;
      const late = renegotiateLateNote(performance.now() - (c.renegotiateDueAt ?? performance.now()));
      if (c.channel?.readyState === 'open') { c.renegotiateAttempts = 0; return; }
      // Einen frisch laufenden Aufbau nicht zertreten — später erneut prüfen.
      if (this.renegotiateBuildFresh(c)) { this.scheduleRenegotiate(c); return; }
      // Tote Leitung: NICHT eingreifen — der Mux heilt sich selbst (Backoff/
      // Heartbeat, dessen Anti-Sturm-Verhalten hier nicht übersteuert werden
      // darf); nach dem Rejoin löst peer_joined drüben den frischen Offer aus.
      // 740: Gegenseite hat den Room inzwischen verlassen → Treppe beenden;
      // ihr nächster Join löst peer_joined und damit den normalen Aufbau aus.
      // 3630c: both stops say so in the log — silence read as a dead loop.
      const pause = renegotiatePauseNote({ lineOpen: this.mux.isLineOpen(), peersInRoom: c.peersInRoom })
        ?? renegotiateRoomPauseNote({ roomJoined: this.mux.isRoomJoined(c.roomId), rejection: this.mux.joinRejection(c.roomId) });
      if (pause) {
        logDiag('connection', 'renegotiate paused', `room=${diagShortId(c.roomId)} ${pause}${late}`);
        return;
      }
      c.renegotiateAttempts++;
      if (this.isPairInitiator(c.roomId)) {
        logDiag('connection', 'renegotiate (re-offer)', `room=${diagShortId(c.roomId)} try=${c.renegotiateAttempts}${late}`);
        void this.startWebRTC(c, true);
      } else {
        logDiag('connection', 'renegotiate (reoffer-request)', `room=${diagShortId(c.roomId)} try=${c.renegotiateAttempts}${late}`);
        this.mux.sendToRoom(c.roomId, reofferFrame());
      }
      // 896: Die schnelle Treppe steigt weiter; ihre letzte Stufe (und jeder
      // Versuch der Dauerschleife) geht in die Aufräum-Frist, aus der heraus die
      // Dauerschleife den nächsten Versuch stellt. Aufgegeben wird nie.
      const next = renegotiateNextStep({ attempts: c.renegotiateAttempts, slow: !!c.renegotiateSlow });
      if (next === 'ladder') this.scheduleRenegotiate(c);
      else this.armRenegotiateCleanup(c);
    }, delay);
  }

  /**
   * Nach der letzten Treppen-Stufe ohne Erfolg den hängengebliebenen eigenen
   * Aufbau aufräumen. Wichtig für Offers in einen leeren Room (Gegenseite
   * offline): die pc bleibt dort für immer in 'new' — 'failed' feuert nie,
   * der Status bliebe dauerhaft 'handshake' und die TURN-Allokation offen,
   * und kein späterer Sende-Anstoß käme mehr durch den Frische-Guard. Der
   * Watchdog setzt den Room zurück auf 'waiting'; peer_joined (Gegenseite
   * kommt wieder) oder der nächste Sende-Versuch greifen dann normal.
   * 896: Danach ist NICHT Schluss — von hier aus stellt die langsame
   * Dauerschleife den nächsten Versuch (siehe RENEGOTIATE_IDLE_RETRY_MS).
   */
  private armRenegotiateCleanup(c: Conn) {
    if (c.destroyed || c.renegotiateTimer) return;
    c.renegotiateTimer = setTimeout(() => {
      c.renegotiateTimer = undefined;
      if (c.destroyed || c.channel?.readyState === 'open') return;
      this.teardownPeer(c);
      this.setStatus(c, 'waiting');
      // 896: ab hier langsamer Dauertakt statt Stille. scheduleRenegotiate hört
      // von selbst auf, wenn der Room leer ist (peersInRoom === 0) oder die
      // Leitung liegt — dann übernimmt peer_joined/der Reconnect wieder.
      const after = renegotiateAfterCleanup({ attempts: c.renegotiateAttempts, slow: !!c.renegotiateSlow });
      c.renegotiateAttempts = after.attempts;
      c.renegotiateSlow = after.slow;
      this.scheduleRenegotiate(c);
    }, RENEGOTIATE_CLEANUP_MS);
  }

  // ── Callbacks registrieren ─────────────────────────────────────────────────

  /**
   * 2013: Das `yes` dieses Zweigs muss vom Chat-Verlauf stammen — der Typ fragt
   * danach (`HistoryVerdict`), und der Wert wird hier noch einmal geprüft, weil
   * ein Typ sich behaupten lässt (`settleStoredReceipt`).
   */
  onMessage(cb: MessageCb) {
    this.messageCb = (roomId, msg) => settleStoredReceipt(cb(roomId, msg), {
      id: msg.senderMsgId,
      roomMatches: (room) => isPairHistoryRoomOf(roomId, room),
    });
  }
  /**
   * 3522: a file starts arriving (`file_start` / `group_file_start`). A photo
   * can take half a minute on the line; whoever waits for the finished file
   * learns only then which chat it belongs to. The head says it at once.
   */
  onFileStart(cb: FileStartCb) { this.fileStartCb = cb; }
  /** 3522 (0.1.111): how far a file on its way has come, and when it is done. */
  onFileProgress(cb: FileProgressCb) { this.fileProgressCb = cb; }
  onFileEnd(cb: FileEndCb) { this.fileEndCb = cb; }
  /** Tell the receiver a file head arrived — never lets its error into the transfer. */
  private announceFileStart(roomId: string, parsed: any, totalChunks: number, received = 0): void {
    if (typeof parsed.chunkId !== 'string' || !parsed.chunkId) return;
    try {
      this.fileStartCb?.(roomId, {
        chunkId: parsed.chunkId,
        groupId: typeof parsed.groupId === 'string' ? parsed.groupId : undefined,
        senderDeviceId: typeof parsed.senderDeviceId === 'string' ? parsed.senderDeviceId : undefined,
        fileName: typeof parsed.fileName === 'string' ? parsed.fileName : undefined,
        fileMime: typeof parsed.fileMime === 'string' ? parsed.fileMime : undefined,
        size: typeof parsed.size === 'number' && Number.isFinite(parsed.size) ? parsed.size : undefined,
        totalChunks,
      });
      if (received > 0) this.fileProgressCb?.(roomId, parsed.chunkId, received);
    } catch { /* the transfer goes on either way */ }
  }
  private announceFileProgress(roomId: string, chunkId: string, received: number): void {
    try { this.fileProgressCb?.(roomId, chunkId, received); } catch { /* as above */ }
  }
  /** After the receive handler settled (filed or not) — the bubble then gives way to the message. */
  private announceFileEndAfter(roomId: string, chunkId: string, handled?: Promise<unknown>): void {
    void Promise.resolve(handled).catch(() => {}).finally(() => {
      try { this.fileEndCb?.(roomId, chunkId); } catch { /* as above */ }
    });
  }
  onStatusChange(cb: StatusCb) { this.statusCb = cb; }
  onContactDiscovered(cb: ContactCb) { this.contactCb = cb; }
  onCallSignal(cb: CallSignalCb) { this.callSignalCb = cb; }
  // 448ag: Zustell-Quittung bestätigt / blieb aus.
  // Darf ein Versprechen zurückgeben: die Antwort auf die Nachfrage (1816) wartet
  // auf das Räumen, bevor nachgesendet wird — sonst ginge der Eintrag doch raus.
  onDeliveryAck(cb: (roomId: string, msgIds: string[]) => void | Promise<unknown>) { this.deliveryAckCb = cb; }
  onDeliveryAckTimeout(cb: (roomId: string, msgId: string, peerDeviceId: string) => void) { this.deliveryAckTimeoutCb = cb; }
  // 802 (4.77): Empfangs-Bestätigung zwischen Personen.
  onPacketAck(cb: (roomId: string, ackIds: string[]) => void | Promise<void>) { this.packetAckCb = cb; }
  onDeliveryStateRequest(cb: (roomId: string, since: number | null) => void) { this.deliveryStateRequestCb = cb; }
  onDeliveryState(cb: (roomId: string, maxSeq: number) => void) { this.deliveryStateCb = cb; }
  /** 802 (4.77): Versteht die Gegenseite die Empfangs-Bestätigungs-Steuerpakete? */
  peerSupportsDelivery(roomId: string): boolean { return this.conns.get(roomId)?.peerDeliveryCapable === true; }
  /**
   * 3993: may this peer acknowledge a 1:1 file? Yes when it said so — and also
   * while its introduction has not come in on this line yet. Only a peer that
   * introduced itself without the capability is an old client. A fresh line is
   * open (and encrypted) a moment before the introduction is read; a file sent
   * there counted as „old client", was cleared once the channel took it, and
   * if it never arrived nothing sent it again (freund → grosseltern, 1 of 3).
   */
  peerMayAcknowledgeFile(roomId: string): boolean { return this.conns.get(roomId)?.peerDeliveryCapable !== false; }
  /** 1758: Quittiert diese Gegenseite Kreis-Inhalte? Entscheidet, ob ein
   *  Kreis-Foto vorab vorgemerkt wird und ob die Quittung den Eintrag räumt. */
  peerSupportsGroupAck(roomId: string): boolean { return this.conns.get(roomId)?.peerGroupAckCapable === true; }
  /** 1758l: quittiert die Gegenseite Kreis-Bereiche und Momente? */
  peerSupportsGroupAreaAck(roomId: string): boolean { return this.conns.get(roomId)?.peerGroupAreaAckCapable === true; }
  /** 0.1.106: knows and acknowledges „Mahlzeiten teilen". */
  peerSupportsMealSuggestion(roomId: string): boolean { return this.conns.get(roomId)?.peerMealSuggestionCapable === true; }
  /** 4348d: quittiert die Gegenseite den Bereichs-Schalter? */
  peerSupportsGroupAreaSwitchAck(roomId: string): boolean { return this.conns.get(roomId)?.peerGroupAreaSwitchAckCapable === true; }
  /** 4349: quittiert die Gegenseite Bearbeiten, Löschen und „Für beide löschen"? */
  peerSupportsChatSignalAck(roomId: string): boolean { return this.conns.get(roomId)?.peerChatSignalAckCapable === true; }
  /** 4349b: quittiert die Gegenseite die Verlauf-Rückholung? */
  peerSupportsRestoreAck(roomId: string): boolean { return this.conns.get(roomId)?.peerRestoreAckCapable === true; }
  /** 4349c: quittiert die Gegenseite die gemeinsamen Termine zurück? */
  peerSupportsCalendarResyncAck(roomId: string): boolean { return this.conns.get(roomId)?.peerCalendarResyncAckCapable === true; }
  /** 4350a: quittiert die Gegenseite Buchung und Abwesenheit eines Hauses? */
  peerSupportsHouseRelayAck(roomId: string): boolean { return this.conns.get(roomId)?.peerHouseRelayAckCapable === true; }
  /** 4350b: quittiert die Gegenseite Raum-Aufgaben? */
  peerSupportsRoomTaskAck(roomId: string): boolean { return this.conns.get(roomId)?.peerRoomTaskAckCapable === true; }
  /** 4350c: quittiert die Gegenseite die Einkaufsliste? */
  peerSupportsShoppingAck(roomId: string): boolean { return this.conns.get(roomId)?.peerShoppingAckCapable === true; }
  /** 4350d: quittiert die Gegenseite Taschengeld? */
  peerSupportsPocketMoneyAck(roomId: string): boolean { return this.conns.get(roomId)?.peerPocketMoneyAckCapable === true; }
  /** 4350e: quittiert die Gegenseite die Familien-Runde? */
  peerSupportsFamilyRoundAck(roomId: string): boolean { return this.conns.get(roomId)?.peerFamilyRoundAckCapable === true; }
  /** 2950q: quittiert die Gegenseite Kreis-Anhänge? */
  peerSupportsAttachmentAck(roomId: string): boolean { return this.conns.get(roomId)?.peerAttachmentAckCapable === true; }
  /** 1490be: does the peer read a moment's small version (and ask for the original)? */
  peerSupportsMomentSmall(roomId: string): boolean { return this.conns.get(roomId)?.peerMomentSmallCapable === true; }
  /** 1758m: quittiert die Gegenseite Kreis-Lebenslauf-Ereignisse? */
  peerSupportsGroupTimelineAck(roomId: string): boolean { return this.conns.get(roomId)?.peerGroupTimelineAckCapable === true; }
  /**
   * 1975: Quittiert die Gegenseite die acht Termin-, Freigabe- und Familien-Sorten?
   *
   * Gelesen wird sie NICHT nur beim Vormerken, sondern bei JEDEM Sende-Versuch
   * ({@link receiptIdToward} in den beiden Nachsende-Schleifen): ein Eintrag,
   * der vorgemerkt wurde, während die Leitung stand, kennt sie gar nicht, und
   * zwischen zwei Durchläufen kann dort eine andere Fassung sitzen.
   */
  peerSupportsPlanAck(roomId: string): boolean { return this.conns.get(roomId)?.peerPlanAckCapable === true; }
  /** 1816 (Card 0.69): Versteht die Gegenseite die Nachfrage vor dem Nachsenden? */
  peerSupportsHaveAsk(roomId: string): boolean {
    const c = this.conns.get(roomId);
    return c?.peerDeliveryCapable === true && c?.peerHaveCapable === true;
  }
  /**
   * 1816 (Card 0.69): wartet, bis die Gegenseite sich auf dieser Leitung
   * vorgestellt hat (id-Handshake), und sagt dann, ob sie die Nachfrage versteht.
   * Steht es schon fest, sofort; ohne Leitung `false`; nach der Frist `false`
   * (dann wird nachgesendet wie vorher). Auf einer frischen Leitung kommt der
   * erste Flush beim Öffnen des Kanals, BEVOR die Vorstellung der Gegenseite
   * verarbeitet ist — ohne dieses Warten ginge gerade die erste Wiederholung
   * ungefragt hinaus.
   */
  awaitHaveCapability(roomId: string, timeoutMs: number = HAVE_CAPABILITY_WAIT_MS): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!c || !this.isEncryptionReady(c)) return Promise.resolve(false);
    if (c.peerHaveCapable !== undefined) return Promise.resolve(this.peerSupportsHaveAsk(roomId));
    return new Promise<boolean>((resolve) => {
      let done = false;
      const finish = (capable: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(capable && this.peerSupportsHaveAsk(roomId));
      };
      const timer = setTimeout(() => {
        const list = this.haveCapWaiters.get(roomId);
        if (list) this.haveCapWaiters.set(roomId, list.filter((f) => f !== finish));
        finish(false);
      }, timeoutMs);
      const list = this.haveCapWaiters.get(roomId) ?? [];
      list.push(finish);
      this.haveCapWaiters.set(roomId, list);
    });
  }
  onCalendarInvite(cb: (roomId: string, invite: CalendarInviteMessage) => ReceiptResult) { this.calendarInviteCb = cb; }
  onCalendarInviteCancel(cb: (roomId: string, msg: CalendarInviteCancelMessage) => ReceiptResult) { this.calendarInviteCancelCb = cb; }
  onCalendarRsvp(cb: (roomId: string, rsvp: CalendarRsvpMessage) => ReceiptResult) { this.calendarRsvpCb = cb; }
  onCalendarProposal(cb: (roomId: string, proposal: CalendarProposalMessage) => ReceiptResult) { this.calendarProposalCb = cb; }
  onCalendarProposalResponse(cb: (roomId: string, response: CalendarProposalResponseMessage) => ReceiptResult) { this.calendarProposalResponseCb = cb; }
  onEventAlternativeProposal(cb: (roomId: string, msg: EventAlternativeProposalMessage) => ReceiptResult) { this.eventAlternativeProposalCb = cb; }
  /** 4350a: the handler says what became of the message (its verdict) — the sender's receipt hangs on it. */
  onBookingRelay(cb: (roomId: string, msg: BookingRelayMessage) => ReceiptResult) { this.bookingRelayCb = cb; }
  onAbsenceRelay(cb: (roomId: string, msg: AbsenceRelayMessage) => ReceiptResult) { this.absenceRelayCb = cb; }
  onTaskInvite(cb: (roomId: string, msg: TaskInviteMessage) => ReceiptResult) { this.taskInviteCb = cb; }
  onTaskStatusUpdate(cb: (roomId: string, msg: TaskStatusUpdateMessage) => ReceiptResult) { this.taskStatusUpdateCb = cb; }
  onTaskListInvite(cb: (roomId: string, msg: TaskListInviteMessage) => ReceiptResult) { this.taskListInviteCb = cb; }
  onTaskListItemStatus(cb: (roomId: string, msg: TaskListItemStatusMessage) => ReceiptResult) { this.taskListItemStatusCb = cb; }
  onTaskListInviteRevoke(cb: (roomId: string, msg: TaskListInviteRevokeMessage) => ReceiptResult) { this.taskListInviteRevokeCb = cb; }
  onTaskInviteRevoke(cb: (roomId: string, msg: TaskInviteRevokeMessage) => ReceiptResult) { this.taskInviteRevokeCb = cb; }
  onTaskInviteDecline(cb: (roomId: string, msg: TaskInviteDeclineMessage) => ReceiptResult) { this.taskInviteDeclineCb = cb; }
  onTaskApprovalReport(cb: (roomId: string, msg: TaskApprovalReportMessage) => ReceiptResult) { this.taskApprovalReportCb = cb; }
  onTaskApprovalDecision(cb: (roomId: string, msg: TaskApprovalDecisionMessage) => ReceiptResult) { this.taskApprovalDecisionCb = cb; }
  onMomentPost(cb: (roomId: string, moment: MomentWire & { photo?: string; video?: string; audio?: string }, held?: MomentMediaHeld, small?: { kind: MomentMediaKind; originalBytes: number }) => ReceiptResult) { this.momentPostCb = cb; }
  onMomentMediaAdmit(cb: (roomId: string, head: { momentId: string; kind: MomentMediaKind; bytes: number }) => 'take' | MomentMediaHoldCause) { this.momentMediaAdmitCb = cb; }
  onMomentMediaRequest(cb: (roomId: string, msg: MomentMediaRequestMessage) => void) { this.momentMediaRequestCb = cb; }
  onMomentMediaProgress(cb: (momentId: string, received: number, total: number) => void) { this.momentProgressCb = cb; }
  onMomentRevoke(cb: (roomId: string, msg: MomentRevokeMessage) => ReceiptResult) { this.momentRevokeCb = cb; }
  onMomentReact(cb: (roomId: string, msg: MomentReactMessage) => ReceiptResult) { this.momentReactCb = cb; }
  onGroupCallRing(cb: (roomId: string, msg: GroupCallRingMessage) => void) { this.groupCallRingCb = cb; }
  onGroupCallCancel(cb: (roomId: string, msg: GroupCallCancelMessage) => void) { this.groupCallCancelCb = cb; }
  onGroupCallLive(cb: (roomId: string, msg: GroupCallLiveMessage) => void) { this.groupCallLiveCb = cb; }
  onGroupCallKey(cb: (roomId: string, msg: GroupCallKeyMessage) => void) { this.groupCallKeyCb = cb; }
  onPocketMoneyConfig(cb: (roomId: string, msg: PocketMoneyConfigMessage) => ReceiptResult) { this.pocketMoneyConfigCb = cb; }
  onGroupAreaConfig(cb: (roomId: string, msg: GroupAreaConfigMessage) => ReceiptResult) { this.groupAreaConfigCb = cb; }
  onPinboardPost(cb: (roomId: string, msg: PinboardMessage) => ReceiptResult) { this.pinboardCb = cb; }
  onBringList(cb: (roomId: string, msg: BringListMessage) => ReceiptResult) { this.bringListCb = cb; }
  onFoodOffer(cb: (roomId: string, msg: FoodOfferMessage) => ReceiptResult) { this.foodOfferCb = cb; }
  private mealSuggestionCb: ((roomId: string, msg: MealSuggestionMessage) => ReceiptResult) | null = null;
  onMealSuggestion(cb: (roomId: string, msg: MealSuggestionMessage) => ReceiptResult) { this.mealSuggestionCb = cb; }
  /** Sends „Mahlzeiten teilen" (0.1.106) to one device of a contact or group member. */
  async sendMealSuggestion(room: SendRoom, msg: MealSuggestionMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendMealSuggestion');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'meal_suggestion_post', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'meal_suggestion_post');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }
  /** 4350c: the handler says what became of the list (its verdict) — the sender's receipt hangs on it. */
  onShoppingList(cb: (roomId: string, msg: ShoppingListMessage) => ReceiptResult) { this.shoppingListCb = cb; }
  onPoll(cb: (roomId: string, msg: PollMessage) => ReceiptResult) { this.pollCb = cb; }
  onTimetablePlan(cb: (roomId: string, msg: TimetablePlanMessage) => ReceiptResult) { this.timetableCb = cb; }
  onCostItem(cb: (roomId: string, msg: CostItemMessage) => ReceiptResult) { this.costItemCb = cb; }
  onBudgetItem(cb: (roomId: string, msg: BudgetItemMessage) => ReceiptResult) { this.budgetItemCb = cb; }
  onAttachment(cb: (roomId: string, info: { senderDeviceId: string; attachmentId: string; mime: string; groupId: string; scope?: 'group' | 'task'; dataUrl: string }) => ReceiptResult) { this.attachmentCb = cb; }
  onAttachmentAdmit(cb: (roomId: string, head: { senderDeviceId: string; attachmentId: string; groupId: string; scope?: 'group' | 'task' }) => boolean) { this.attachmentAdmitCb = cb; }

  /** 2944e #2: halbe Anhänge, an denen lange nichts mehr ankam, aus dem Speicher nehmen. */
  private sweepAttachmentBuffers(now: number = Date.now()): void {
    for (const [key, buf] of this.attachmentBuffers) {
      if (attachRx<boolean>('idle', { now, lastAt: buf.lastAt })) this.attachmentBuffers.delete(key);
    }
  }
  /**
   * 3005x: half moments that got no chunk for MOMENT_BUFFER_IDLE_MS leave the
   * memory — a peer cannot park started moments forever. Together with
   * MOMENT_BUFFERS_PER_ROOM and the chunk bound (MOMENT_CHUNK_CHARS) this is
   * the whole guard: a contact who actively streams one huge moment is
   * accepted by design (1490l, no size limit for moment media).
   */
  /**
   * 4220i: the first chunk of a moment's original that has not come in on
   * this line yet — what an ask after a broken transfer names as `from`. 0
   * when no half transfer of it lies here (or only its small version).
   */
  momentResumeFrom(roomId: string, momentId: string): number {
    const buf = this.momentBuffers.get(`${roomId}|${momentId}`);
    if (!buf) return 0;
    return momentRx<number>('resumeFrom', { small: !!buf.small, hasBytes: buf.mediaBytes !== undefined, totalChunks: buf.totalChunks, have: [...buf.chunks.keys()] });
  }

  private sweepMomentBuffers(now: number = Date.now()): void {
    for (const [key, buf] of this.momentBuffers) {
      if (momentRx<boolean>('idle', { now, lastAt: buf.lastAt })) this.momentBuffers.delete(key);
    }
    if (this.momentBuffers.size === 0 && this.momentSweepTimer) {
      clearInterval(this.momentSweepTimer);
      this.momentSweepTimer = null;
    }
  }
  onPocketMoneyEntry(cb: (roomId: string, msg: PocketMoneyEntryMessage) => ReceiptResult) { this.pocketMoneyEntryCb = cb; }
  onPocketMoneyRequest(cb: (roomId: string, msg: PocketMoneyRequestMessage) => ReceiptResult) { this.pocketMoneyRequestCb = cb; }
  onFamilyReward(cb: (roomId: string, msg: FamilyRewardMessage) => ReceiptResult) { this.familyRewardCb = cb; }
  /** 4350e: the handler says what became of the round (its verdict) — the sender's receipt hangs on it. */
  onFamilyRound(cb: (roomId: string, msg: FamilyRoundMessage) => ReceiptResult) { this.familyRoundCb = cb; }
  onMomentComment(cb: (roomId: string, msg: MomentCommentMessage) => ReceiptResult) { this.momentCommentCb = cb; }
  onRoomTaskUpsert(cb: (roomId: string, msg: RoomTaskUpsertMessage) => ReceiptResult) { this.roomTaskUpsertCb = cb; }
  onRoomTaskRemove(cb: (roomId: string, msg: RoomTaskRemoveMessage) => ReceiptResult) { this.roomTaskRemoveCb = cb; }
  onRoomTaskComment(cb: (roomId: string, msg: RoomTaskCommentMessage) => ReceiptResult) { this.roomTaskCommentCb = cb; }
  // 2013, wie `onMessage`; das Ja muss für diesen Kreis und diese Kennung ausgestellt sein (2013o).
  onGroupMessage(cb: GroupMessageCb) {
    this.groupMessageCb = (roomId, msg) => settleStoredReceipt(cb(roomId, msg), {
      id: msg.senderMsgId,
      roomMatches: (room) => room === msg.groupId,
    });
  }
  onGroupEvent(cb: GroupEventCb) { this.groupEventCb = cb; }
  onProfileShare(cb: ProfileShareCb) { this.profileShareCb = cb; }
  /**
   * 1843: Die mitgereiste Nachfolge-Kette wird HIER aufgenommen, vor jedem
   * Handler und für JEDEN Absender — auch für einen, der kein Listen-Partner ist
   * (`isRosterPeer`). Genau der ist der Fall, um den es geht: ein Kontakt, der
   * sich mit dem später entfernten Gerät gekoppelt hat, kennt die übrigen Geräte
   * nicht als Kontakt. Ihre Kette muss trotzdem ankommen, sonst erfährt er nie,
   * dass der alte Schlüssel abgelöst ist. Die Aussagen belegen sich selbst.
   *
   * 1843s: Abgelegt wird unter der Gegenstelle DIESER Leitung — so flutet ein
   * Absender nur seinen eigenen Teil des Speichers. Und nur von einer
   * Gegenstelle, mit der dieses Gerät eine Beziehung hat: ein Listen-Partner
   * oder ein Gerät, das in der Liste eines Kontakts steht. Ein Fremder legt
   * hier nichts ab.
   */
  onDeviceRoster(cb: DeviceRosterCb) {
    this.deviceRosterCb = (roomId, msg) => {
      const peer = this.peerForRoom(roomId);
      if (peer && Array.isArray(msg?.accountKeyLineage) && msg.accountKeyLineage.length) {
        void (async () => {
          const [{ isRosterPeer }, { findContactByDevice }] = await Promise.all([
            import('@/app/lib/device-roster-share'),
            import('@/app/lib/contact-device-rosters'),
          ]);
          if (!isRosterPeer(peer) && !findContactByDevice(peer)) return;
          await absorbAccountKeySuccessions(msg.accountKeyLineage, peer);
        })().catch(() => {});
      }
      cb(roomId, msg);
    };
  }
  onHistoryRestoreRequest(cb: (roomId: string, msg: HistoryRestoreRequestMessage) => ReceiptResult) { this.historyRestoreRequestCb = cb; }
  onHistoryRestoreChunk(cb: (roomId: string, msg: HistoryRestoreChunkMessage) => ReceiptResult) { this.historyRestoreChunkCb = cb; }
  onCalendarResyncOffer(cb: (roomId: string, msg: CalendarResyncOfferMessage) => ReceiptResult) { this.calendarResyncOfferCb = cb; }
  onMlsWelcome(cb: MlsWelcomeCb) { this.mlsWelcomeCb = cb; }
  onMessageEdit(cb: (roomId: string, msgId: string, newText: string) => ReceiptResult) { this.messageEditCb = cb; }
  onMessageDelete(cb: (roomId: string, msgId: string) => ReceiptResult) { this.messageDeleteCb = cb; }
  onChatClear(cb: (roomId: string) => ReceiptResult) { this.chatClearCb = cb; }

  setIdentityPayload(payload: string | undefined) {
    this.globalIdentityPayload = payload;
    // 3301 (H4b): a further identity's connection keeps its own.
    for (const conn of this.conns.values()) if (!conn.own) conn.identityPayload = payload;
  }

  /** 3301 (H4b): the Signal store of THIS side of the connection. */
  private storeOf(c: Conn): SignalStore | null {
    return c.own ? c.own.store : this.signalStore;
  }

  /** 3534e: the own identity whose Olm account THIS side talks with (`undefined` = the page's). */
  private olmIdentityOf(c: Conn): string | null | undefined {
    if (c.own) return c.own.identityId;
    return this.signalStore ? this.signalStore.identityId : undefined;
  }

  /**
   * 3534e — the checked live line: Olm whenever the peer can (`olmUsableFor`:
   * its learned bundle carries Olm keys, or a session stands). 3534g: there is
   * no other checked line any more — a peer without Olm keys stays on ECDH,
   * and content to it is held back (`chatFailClosed`).
   */
  private async chooseOlm(c: Conn, peer: string): Promise<boolean> {
    if (isOlmLine(c.signalSession)) return true;
    if (c.own && !c.own.store) await c.own.ready;
    try {
      const { olmUsableFor } = await import('@/app/lib/olm/sessions');
      if (c.destroyed || !(await olmUsableFor(peer, this.olmIdentityOf(c)))) return false;
    } catch {
      return false;
    }
    if (isOlmLine(c.signalSession)) return true;
    c.signalSession = { olm: true, peer, identityId: this.olmIdentityOf(c) };
    return true;
  }

  /**
   * 3534e: one Olm message of the pair-room peer. The live channel may take a first, unbound key
   * of a peer whose bundle is unknown (single-use grant) — the inbox paths
   * never do. A message on a fallback key we rotated away cannot be read: the
   * peer gets our fresh bundle in a new introduction instead of silence.
   */
  private async decryptOlm(c: Conn, type: number, body: Uint8Array): Promise<Uint8Array> {
    const peer = this.peerForRoom(c.roomId);
    if (!peer) throw new Error('olm frame outside a pair room');
    if (c.own && !c.own.store) await c.own.ready;
    // 1852: no checked line before the key manager ran
    // (it sets the store once the identity, its Olm account and its bundle
    // stand). A frame that came first waits; past the wait the line is rebuilt
    // when the store arrives (`rebuildForLostIntroduction`).
    if (!c.own && !this.signalStore) {
      await this.waitForSignalStore();
      if (!this.signalStore) {
        c.signalFrameLostBeforeStore = true;
        throw new Error('olm frame before the store');
      }
    }
    const identityId = this.olmIdentityOf(c);
    const olm = await import('@/app/lib/olm/sessions');
    if (type === 0) olm.allowOlmFirstUseFor(peer, identityId);
    let plain: Uint8Array;
    const info: { restarted?: boolean } = {};
    try {
      plain = await olm.olmDecrypt(peer, { type, body }, identityId, null, info);
    } catch (err) {
      if (err instanceof olm.OlmStaleKeyError) {
        logDiag('connection', 'olm stale fallback key — introduction sent again', `room=${diagShortId(c.roomId)}`);
        void this.sendIdHandshake(c);
      }
      // 4703s: a frame of the peer that no session of ours opens, named with
      // what this side holds — the trail of 12.11.2026 said only „no session"
      // and could not tell a lost session from a peer on another line. The
      // first three per line in full, then at most one line per 30 s (4887c).
      // 4703s: the receiving half. A normal message on a session we do not
      // have means the peer sends on one we lost (or on one we never got the
      // first message of — measured: our pre-key introduction went down with
      // a closing channel). If we hold the peer's Olm keys, we say our id
      // again on Olm: it opens (or carries on) our session to it as a pre-key
      // message, and the peer's next frames go on that newest session. At
      // most once per OLM_REINTRO_EVERY_MS per line.
      if (err instanceof olm.OlmNoSessionError && type === 1) {
        const now = Date.now();
        if (idFrame<boolean>('restart', { at: c.olmRestartAt ?? null, now })) {
          c.olmRestartAt = now;
          // 5034c: the peer opened a new session on us moments ago — this
          // frame went on its old one before that. Dropping ours now would
          // drop the very session it sends on (17.11.2026, ×27/×91 unreadable
          // and lost calls). Keep it; nothing to repair. (5269c: a fresh
          // start no longer drops ours either — it only puts a new one first.)
          if (olm.olmRepairFor(identityId, peer, now) === 'keep') {
            logDiag('connection', 'peer sends on its older Olm session — its new one stands, kept', `room=${diagShortId(c.roomId)}`);
          } else void (async () => {
            // Without the peer's Olm keys we cannot open a session to it: say
            // our id on the layer we have instead — the peer, on Olm, answers
            // a frame of that layer with its keys (`reintroduceOverOlmWedge`).
            // 4703v: with the peer's keys, on a FRESH session — our newest one
            // may be one the peer lacks too (both sides then repaired on dead
            // sessions every minute and never met). A new session's first
            // message is a pre-key message the peer reads on its own key.
            const fresh = await olm.olmStartFresh(peer, identityId);
            const onOlm = await this.chooseOlm(c, peer);
            logDiag('connection', onOlm
              ? (fresh ? 'peer sends on an Olm session we lack — fresh session opened, introduction sent on it' : 'peer sends on an Olm session we lack — introduction sent on ours')
              : 'peer sends Olm, we lack its keys — introduction sent again', `room=${diagShortId(c.roomId)}`);
            await this.sendIdHandshake(c);
          })().catch(() => {});
        }
      }
      if (err instanceof olm.OlmNoSessionError || err instanceof olm.OlmUntrustedError) {
        // 4887c: by time, not by count — see unreadable-log.ts.
        const logSt = (c.olmUnreadable ??= {});
        if (unreadableLogDue(logSt, Date.now())) {
          const n = logSt.count;
          const line = c.signalSession ? 'olm' : c.sessionKey ? 'ecdh' : 'none';
          void olm.olmPeerState(peer, identityId).then((st) => logDiag('connection', 'olm frame unreadable',
            `room=${diagShortId(c.roomId)} why=${err instanceof olm.OlmNoSessionError ? 'no-session' : 'untrusted'} type=${type} line=${line} sessions=${st.sessions} bundle=${st.bundle ? 'olm' : 'none'} bound=${st.bound ? 'yes' : 'no'} ×${n}`)).catch(() => {});
        }
      }
      throw err;
    }
    c.signalProven = true; // 2943 (G MED 8): a checked frame came on this channel
    if (type === 0) olm.notePeerOpenedSession(identityId, peer, Date.now()); // 5034c
    const converged = !c.signalSession;
    if (!c.signalSession) c.signalSession = { olm: true, peer, identityId };
    // 4703s: the peer opened a new session beside ours — it lost the old one,
    // and what we sent on it since is lost there. Resend the unacknowledged at
    // once (the 'connected' flush), now on the newest session.
    if (converged || info.restarted) {
      if (info.restarted) logDiag('connection', 'peer started a new Olm session — unacknowledged resent', `room=${diagShortId(c.roomId)}`);
      this.flushAfterSignalConverged(c.roomId); // 454br
    }
    return plain;
  }

  /** 3301 (H4b): the signed bundle of THIS side of the connection. */
  private bundleOf(c: Conn): LocalSignalBundle | null {
    return c.own ? c.own.bundle : this.localSignalBundle;
  }

  /**
   * 3301 (H4b): which own identity a new connection runs as — the further one
   * on its side of the pair room, with its payload, store and bundle; null for
   * the page's (then the page's store and payload, as always).
   */
  private ownSideFor(roomId: string): { own: OwnSide; payload: string } | null {
    const me = ownIdentityForRoom(roomId);
    const page = loadIdentity();
    if (!me || !page || me.deviceId === page.deviceId) return null;
    const identityId = furtherIdentityOfDevice(me.deviceId);
    if (!identityId) return null;
    const own: OwnSide = {
      identityId, deviceId: me.deviceId, store: null,
      bundle: loadLocalSignalBundle(me.deviceId), ready: Promise.resolve(),
    };
    own.ready = import('@/app/lib/signal')
      .then((signal) => signal.initializeSignal(identityId))
      .then((sig) => { own.store = sig.store; })
      .catch((err) => console.warn('[P2P] Signal store of a further identity not ready', err));
    return {
      own,
      payload: JSON.stringify({ deviceId: me.deviceId, displayName: me.displayName || me.deviceId, publicKeyJwk: me.publicKeyJwk }),
    };
  }

  /** Setzt den Identitäts-Store der Seite (danach stehen Olm-Konto und Bündel). */
  setSignalStore(store: SignalStore) {
    this.signalStore = store;
    // 1852: Wartende Olm-Rahmen in Ankunfts-Reihenfolge weiterlassen, und
    // Leitungen, die schon vor dem Store standen, ihre Olm-Leitung wählen lassen.
    const waiters = this.signalStoreWaiters.splice(0);
    for (const w of waiters) w();
    this.loadSessionsForOpenConns();
  }

  /** Setzt das eigene signierte Live-Bundle (379e) für den id-Handshake. */
  setSignalBundle(bundle: LocalSignalBundle | null) {
    this.localSignalBundle = bundle;
    // 502a — Startup-Race heilen: App.tsx ruft setSignalStore/setSignalBundle
    // ASYNCHRON (await initializeKeyManager), startet die Verbindungen für
    // persistierte Chats aber SYNCHRON davor. Conns, deren DataChannel schon offen
    // ist, haben ihren id-Handshake dann ohne Bundle (über ECDH) verschickt — die
    // Gegenseite konnte keine geprüfte Sitzung bauen, beide blieben fail-closed auf
    // ECDH hängen. Anruf UND Chat werden dann still verworfen (sendCallSignal /
    // dispatchCallSignal / chatFailClosed verlangen die geprüfte Linie). Das
    // ist Aras' „mal geht, mal nicht". Sobald Store + Bundle stehen, den id-
    // Handshake auf allen offenen Conns erneut senden — diesmal MIT Bundle. Beide
    // Seiten tun das symmetrisch, sodass jede das Bundle der anderen lernt und
    // die Olm-Leitung wählt (3534g: Olm kennt keinen Initiator).
    if (this.signalStore && bundle) this.rehandshakeOpenConns();
  }

  /**
   * 502a — id-Handshake auf allen Conns mit offenem DataChannel erneut senden.
   * Nur sinnvoll, wenn Store + Bundle stehen (siehe setSignalBundle). Trägt das
   * jetzt verfügbare Live-Bundle nach, damit eine vor dem Store geöffnete
   * Verbindung von der reinen ECDH-Leitung auf die geprüfte Olm-Linie konvergiert.
   */
  private rehandshakeOpenConns(): void {
    for (const c of this.conns.values()) {
      if (c.channel?.readyState === 'open' && !c.signalSession) void this.sendIdHandshake(c);
    }
  }

  /**
   * 1852 — Eine Leitung, die VOR dem Identitäts-Store aufgebaut wurde (ein
   * Senden oder Anstoß im ersten Moment nach dem Start, bevor
   * `initializeKeyManager` fertig ist), hat in `startWebRTC` keine Olm-Leitung
   * wählen können und steht nur auf ECDH. Die Gegenseite hält ihre Sitzung aber
   * und baut nichts neu — ohne diesen Schritt bliebe der Chat fail-closed, bis
   * die Gegenseite zufällig etwas schickt. Sobald der Store da ist, darum die
   * Olm-Leitung wählen (dieselbe Wahl wie in `startWebRTC`) und den
   * Nachsende-Pfad anstoßen.
   */
  private loadSessionsForOpenConns(): void {
    for (const c of this.conns.values()) {
      if (c.destroyed || !c.roomId.includes(':')) continue;
      if (c.signalFrameLostBeforeStore) {
        c.signalFrameLostBeforeStore = false;
        this.rebuildForLostIntroduction(c);
        continue;
      }
      if (c.signalSession) continue;
      void this.ensureSignalSessionLoaded(c).then(() => {
        if (c.signalSession && !c.destroyed) this.flushAfterSignalConverged(c.roomId);
      });
    }
  }

  /**
   * 1852 — Der Ausweg, wenn die Wartezeit abgelaufen ist, bevor der Store kam.
   * Der verlorene Rahmen kann die Vorstellung der Gegenseite gewesen sein, und
   * die wiederholt sie nie von selbst. Das Nachladen der Sitzung allein brächte
   * die geprüfte Linie zurück, aber ohne ihre Fähigkeiten (Datei-Quittung,
   * Nachfrage, Kreis-Quittungen) — die Leitung liefe still schlechter. Darum die
   * WebRTC-Schicht abbauen und über die Wiederbelebungs-Treppe neu aufbauen: das
   * Schließen des Kanals weckt auch die Gegenseite, beim Öffnen stellen sich
   * beide neu vor, und `startWebRTC` wählt die Olm-Leitung jetzt mit Store;
   * bis der Kanal steht, wartet Liegendes wie bei jedem Abbruch.
   */
  private rebuildForLostIntroduction(c: Conn): void {
    logDiag('connection', 'rebuild — Olm frame lost before the store', `room=${diagShortId(c.roomId)}`);
    this.teardownPeer(c);
    this.setStatus(c, 'waiting');
    this.cancelRenegotiate(c, true);
    this.scheduleRenegotiate(c);
  }

  /**
   * 1852 — Wartet, bis der Identitäts-Store gesetzt ist (höchstens
   * SIGNAL_STORE_WAIT_MS). Ein Olm-Rahmen, der vorher ankam, ging bisher
   * verloren: ohne Store keine Sitzung, der ECDH-Rückfall kann ihn nicht lesen.
   * Traf es die Vorstellung der Gegenseite, blieb die Leitung auf ECDH oder ohne
   * deren Fähigkeiten stehen — und die Gegenseite schickt sie nicht noch einmal.
   */
  private waitForSignalStore(): Promise<void> {
    if (this.signalStore) return Promise.resolve();
    const waitMs = this.signalStoreWaitMs;
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); resolve(); };
      const timer = setTimeout(() => {
        const i = this.signalStoreWaiters.indexOf(done);
        if (i >= 0) this.signalStoreWaiters.splice(i, 1);
        resolve();
      }, waitMs);
      this.signalStoreWaiters.push(done);
    });
  }

  /**
   * Liefert die Peer-Arego-ID für einen Raum, abgeleitet aus der
   * 1:1-Pair-Room-ID `sort([meId, peerId]).join(':')`. So greift Olm
   * auch wenn der Aufrufer nur `connect(roomId)` genutzt hat. Gibt `null` für
   * Nicht-Pair-Rooms (Gruppen-Räume `room-id.ts`, Token-Räume) → ECDH.
   * 2943: `connectWithPeer`/`roomPeerMap` (card 4.18: removed) had no caller
   * left and are gone now.
   */
  private peerForRoom(roomId: string): string | null {
    if (!roomId.includes(':')) return null;
    const parts = roomId.split(':');
    if (parts.length !== 2) return null;
    let me: string | undefined;
    // 3301 (H4b): the own identity on this side of the room (page or profile).
    try { me = ownIdentityForRoom(roomId)?.deviceId; } catch { me = undefined; }
    if (!me) return null;
    if (parts[0] === me) return parts[1] || null;
    if (parts[1] === me) return parts[0] || null;
    return null;
  }

  // ── Öffentliche API ────────────────────────────────────────────────────────

  getStatus(roomId: string): P2PStatus {
    return this.conns.get(roomId)?.status ?? 'disconnected';
  }

  /**
   * 454g — Transport-Sicherheit des Anruf-Kanals einer Pair-Room:
   *  - 'signal' = geprüfte, ID-gebundene Olm-Sitzung (Server kann nicht
   *    mithören) — der Normalweg (3534g: der Name blieb vom alten Signal-Port).
   *  - 'ecdh'   = nur server-vermittelter ECDH-Schlüssel (ungeprüft, das schwache
   *    Erstkontakt-Fenster, MITM-fähig).
   *  - null     = noch keine Session ausgehandelt.
   * Es gibt KEINE sichtbare Anzeige dafür (Aras 454cm) — dies ist allein die
   * Quelle des fail-closed: Chat (`chatFailClosed`) und Anruf (`sendCallSignal` /
   * `dispatchCallSignal`) lassen nur `'signal'` durch.
   */
  getCallChannelSecurity(roomId: string): CallTransport {
    const c = this.conns.get(roomId);
    if (!c) return null;
    if (c.signalSession) return 'signal';
    if (c.sessionKey) return 'ecdh';
    return null;
  }

  /**
   * Anruf-Schnellstart: die geprüfte Olm-Leitung SOFORT in die Conn setzen —
   * nicht erst in startWebRTC (550y), das erst nach peer_joined läuft. Damit
   * sind Anruf-Signale über den call_relay-Notweg zustellbar, sobald nur der
   * Pair-Room-WS steht: Der ganze WebRTC-DataChannel-Aufbau (SDP/ICE/TURN +
   * id-Handshake-Konvergenz) fällt aus dem kritischen Anruf-Pfad. Olm nur, wenn
   * das gelernte, kontosignierte Bündel der Gegenseite Olm-Schlüssel trägt oder
   * schon eine Olm-Sitzung steht (`chooseOlm`; 454cn bleibt fail-closed).
   * Idempotent; parallele Aufrufer teilen sich über c.sessionLoad eine Abfrage.
   */
  private ensureSignalSessionLoaded(c: Conn): Promise<void> {
    // 3301 (H4b): a further identity's store loads with the connection.
    if (c.own && !c.own.store) return c.own.ready.then(() => (c.own?.store ? this.ensureSignalSessionLoaded(c) : undefined));
    const store = this.storeOf(c);
    if (c.signalSession || !store) return Promise.resolve();
    // Negativ-Cache: Der letzte Lookup fand nichts → nicht bei jedem 400-ms-
    // Flush-Retry erneut IndexedDB anfragen (session-loses Fan-out-Ziel).
    if (c.sessionLoadMissAt && Date.now() - c.sessionLoadMissAt < 3_000) return Promise.resolve();
    if (!c.sessionLoad) {
      const peer = this.peerForRoom(c.roomId);
      if (!peer) return Promise.resolve();
      c.sessionLoad = (async () => {
        try {
          // 3534e/3534g: the checked line is Olm — a peer without Olm keys and
          // without an Olm session stays on ECDH.
          if (!c.signalSession && !c.destroyed && (await this.chooseOlm(c, peer))) {
            console.debug(`[P2P] Olm-Leitung früh gewählt (${c.roomId})`);
            return;
          }
          if (!c.signalSession) c.sessionLoadMissAt = Date.now();
        } catch {
          // Kein Treffer/Fehler → der id-Handshake bringt das Bündel nach.
          c.sessionLoadMissAt = Date.now();
        } finally {
          c.sessionLoad = undefined;
        }
      })();
    }
    return c.sessionLoad;
  }

  /**
   * 2958il (P64): did the server say at join (or live, at the block) that
   * nothing gets across this pair room? Carries no reason (**P9**).
   */
  isPairRefused(roomId: string): boolean {
    return !!this.conns.get(roomId)?.pairRefused;
  }

  /**
   * 4138: one line on where a pair room's build stands — for the test mode's
   * red, never shown to a person. Status, the pc's four states, the channel,
   * the build's step and age, the ladder, who is in the room, and the ICE
   * candidate pairs by type and state (never an address). A 'handshake' that
   * holds for hours then says whether a build hung before its pc, an offer
   * was never answered, or ICE checked and never met.
   */
  async pairLineNote(roomId: string): Promise<string> {
    const c = this.conns.get(roomId);
    if (!c) return 'keine Verbindung';
    const pc = c.pc;
    const parts = [
      pc ? `pc ${pc.connectionState}/${pc.iceConnectionState}/${pc.iceGatheringState}/${pc.signalingState}` : 'pc keine',
      `Kanal ${c.channel?.readyState ?? 'keiner'}`,
      `Aufbau ${c.webrtcGen ?? 0}${c.buildStep ? ` bei „${c.buildStep}“` : ''}${c.handshakeAt !== undefined ? ` vor ${Math.round((performance.now() - c.handshakeAt) / 1000)} s` : ''}`,
      `${c.isInitiator === undefined ? 'Rolle ?' : c.isInitiator ? 'bot an' : 'antwortete'}, Re-Offer-Seite ${this.isPairInitiator(roomId) ? 'ja' : 'nein'}`,
      `Treppe ${c.renegotiateAttempts}${c.renegotiateSlow ? ' langsam' : ''}${c.renegotiateTimer ? ' geplant' : ''}`,
      `Raum ${c.peersInRoom ?? '?'} fremd, Gegenseite ${c.otherSideOnLine === undefined ? '?' : c.otherSideOnLine ? 'da' : 'nicht da'}, Sitz ${this.mux.joinState(roomId)}`,
    ];
    if (pc) {
      try {
        const read = (async () => {
          const out = new Map<string, Record<string, unknown>>();
          (await pc.getStats()).forEach((r: Record<string, unknown>) => out.set(String(r.id), r));
          return out;
        })();
        const stats = await Promise.race([read, new Promise<null>((r) => setTimeout(() => r(null), 2_000))]);
        parts.push(`ICE-Paare ${stats ? pairTallyText(stats) : 'Statistik kam nicht'}`);
      } catch {
        parts.push('ICE-Paare nicht lesbar');
      }
    }
    return parts.join(', ');
  }

  /** 3489: this line's seat in a pair room (signaling-mux `joinState`), for the test mode. */
  pairJoinState(roomId: string): string {
    return this.mux.joinState(roomId);
  }

  /**
   * Anruf-Schnellstart: true, wenn Anruf-Signale JETZT zustellbar sind — über
   * den offenen DataChannel ODER den call_relay-Notweg (Pair-Room-WS offen) —
   * und die geprüfte Signal-Session steht (454cn: nie über ECDH). Grundlage für
   * den sofortigen Anruf-Start im ChatScreen (pickReadyTargetRoom), ohne auf
   * den vollen DataChannel-Aufbau der Gegenseite zu warten.
   */
  isCallPathReady(roomId: string): boolean {
    const c = this.conns.get(roomId);
    if (!c || !c.signalSession) return false;
    // 2958il (P64): a refused pair room carries no call signal — the server
    // drops the relay frames. Ready here meant ringing into nothing for 30 s.
    if (c.pairRefused) return false;
    // 740: Notweg zustellbar, wenn die gemeinsame Leitung offen ist UND der
    // Server diesen Room dort bestätigt hat (1847 — registriert allein reicht
    // nicht; der call_relay geht über sendToRoom).
    if (this.mux.isRoomJoined(roomId)) return true;
    return !!c.channel && c.channel.readyState === 'open';
  }

  /**
   * 454az/454cn — Chat fail-closed (analog zum Anruf-fail-closed 454g): Eine
   * 1:1-Nachricht darf NICHT über eine ungeprüfte Leitung hinausgehen — nur die
   * geprüfte, ID-gebundene Signal-Sitzung zählt, eine reine ECDH-Leitung (oder
   * gar keine) nicht. Der Aufrufer hält sie dann still in der Pending-Queue
   * zurück (send() liefert false), bis die geprüfte Signal-Linie steht — kein
   * stilles Senden über die unsichere Leitung. 454cn: gilt für ALLE Konten
   * (ursprünglich 454az nur Kind) — die geprüfte Linie ist Pflicht, darum gibt
   * es auch keine Sicherheits-Anzeige mehr (Aras 454cm).
   *
   * Bleibt `async`: an ~50 Stellen mit `await` gerufen, und der Wächter
   * `tests/content-send-fail-closed.smoke.mjs` prüft genau diese Aufrufe.
   */
  private async chatFailClosed(roomId: string): Promise<boolean> {
    if (!roomId.includes(':')) return false;
    // keine Leitung / nur ECDH → ungeprüft → nichts geht raus.
    return this.getCallChannelSecurity(roomId) !== 'signal';
  }

  /**
   * 454br: ECDH→Signal-Konvergenz ist KEIN neues 'connected'-Ereignis — der Kanal
   * war schon offen, der Reconnect-Flush in use-p2p-handlers feuert also nicht. Eine
   * über die ungeprüfte ECDH-Leitung still zurückgehaltene Kind-Nachricht/-Datei
   * (chatFailClosed) bliebe sonst hängen, bis ein unabhängiges Online-/Sichtbar-
   * Ereignis flusht. Beim Hochstufen auf die geprüfte Signal-Linie stoßen wir den
   * bestehenden 'connected'-Flush-Pfad daher selbst an — deferred, um die laufende
   * Nachrichten-/Handshake-Verarbeitung nicht zu unterbrechen.
   */
  private flushAfterSignalConverged(roomId: string): void {
    // 3207: wer sich über ECDH ohne Namen vorgestellt hat, holt den Namen jetzt
    // über die versiegelte Leitung nach (der Initiator hat das gerade selbst
    // getan, dann steht der Merker schon auf false).
    const c = this.conns.get(roomId);
    if (c?.idNameOwed && c.signalSession) void this.sendIdHandshake(c);
    setTimeout(() => this.statusCb?.(roomId, 'connected', null), 0);
  }

  /**
   * `sentAt` — when the text was FIRST sent (ms epoch); goes out as `at` so the
   * receiver can show the send time instead of its arrival (`message-time.ts`).
   * A resend passes the original moment, never its own. Older clients ignore it.
   */
  async send(room: SendRoom, text: string, msgId?: string, sentAt?: number, re?: WireReply, callback?: boolean): Promise<boolean> {
    const roomId = this.ausweis(room, 'send');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    // 3382y: `re` — the quote of a reply (`reply-quote.ts`); older clients ignore it.
    // 1827: `cb: 1` — a request to call back; older clients show the plain text.
    const payload = msgId
      ? JSON.stringify({ _t: 'msg', id: msgId, text, ...(readSentAt(sentAt) !== null ? { at: sentAt } : {}), ...(re ? { re } : {}), ...(callback ? { cb: 1 } : {}) })
      : text;
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'untagged:message', () => payload);
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, payload, 'untagged:message');
      c.channel.send(encrypted);
      // 448ag: Auf die Empfangs-Quittung des 1:1-Empfängers warten. Der
      // readyState 'open' beweist NICHT, dass die Gegenseite die Nachricht wirklich
      // bekommt — ein gesperrtes/beendetes Android-Gerät lässt den Kanal sekundenlang
      // „offen" erscheinen, während die WebView eingefroren/tot ist. Ohne Quittung
      // weckt der Timeout den Empfänger per Push und merkt die Nachricht zum
      // Nachsenden vor (genau Aras' „Nachrichten kommen gar nicht an", 448ag).
      if (msgId && roomId.includes(':')) this.armDeliveryAck(roomId, msgId);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 448ag: Bewaffnet den Zustell-Quittungs-Timer für eine gesendete 1:1-Nachricht.
   * Quittiert der Empfänger nicht binnen DELIVERY_ACK_TIMEOUT_MS, gilt der Kanal
   * als tot — deliveryAckTimeoutCb weckt den Empfänger und merkt die Nachricht vor.
   */
  private armDeliveryAck(roomId: string, msgId: string, timeoutMs: number = DELIVERY_ACK_TIMEOUT_MS): void {
    const peer = this.peerForRoom(roomId);
    if (!peer) return;
    // 1758: DER SCHLÜSSEL TRÄGT DIE LEITUNG. Dieselbe `msgId` geht an jedes
    // Mitglied eines Kreises (und an jedes Geräte eines Kontakts) über eine
    // eigene Leitung — bei einem Schlüssel aus der blossen `msgId` hätte der
    // zweite Wecker den ersten gelöscht, und wer von beiden still blieb, wäre
    // nie geweckt worden. Eine Sendung, ein Ziel, ein Wecker.
    const key = receiptKey(roomId, msgId);
    const existing = this.pendingDeliveryAcks.get(key);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.pendingDeliveryAcks.delete(key);
      this.deliveryAckTimeoutCb?.(roomId, msgId, peer);
    }, timeoutMs);
    this.pendingDeliveryAcks.set(key, timer);
  }

  /**
   * 1818 (Card 0.81): Auf den BELEG dieses Ziels warten — „abgelegt UND von hier
   * geht es an meine eigenen Geräte weiter".
   *
   * `true` gibt es nur gegen eine Gegenseite, die beides gesagt hat. Alles
   * andere ist `false`, und zwar ohne Unterschied: keine Quittung, eine ältere
   * Gegenseite, eine Quittung ohne Aussage, ein gedrückter Spiegel-Topf drüben.
   * Der Absender fächert dann auf wie bisher — der sichere Ausgang braucht keine
   * Fallunterscheidung (**S10**).
   *
   * WAS DIESER GRIFF NICHT IST: eine Auskunft über die Gegenseite. Er wird allein
   * von der Zustell-Tür gerufen, um die Sendung an die übrigen Geräte DESSELBEN
   * Menschen zu sparen; was er zurückgibt, sieht kein Nutzer und steht in keinem
   * Zustand (**P9**).
   */
  awaitDeliverySpread(roomId: string, msgId: string, timeoutMs: number = DELIVERY_ACK_TIMEOUT_MS): Promise<boolean> {
    const key = receiptKey(roomId, msgId);
    // Ein zweiter Warter auf denselben Schlüssel kann nicht entstehen: je Ziel
    // geht eine Sendung einmal hinaus. Käme er doch, gewänne der erste — der
    // zweite bekäme sein `false` und hielte nichts zurück (the core's `spreadFirst`).
    if (!rxIn<boolean>('spreadFirst', { waiting: this.spreadWaiters.has(key) })) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.spreadWaiters.delete(key);
        resolve(false);
      }, timeoutMs);
      this.spreadWaiters.set(key, { resolve, timer });
    });
  }

  /** 1818: Einen wartenden Halt beenden — mit Beleg oder ohne. */
  private settleSpread(key: string, spread: boolean): void {
    const w = this.spreadWaiters.get(key);
    if (!w) return;
    this.spreadWaiters.delete(key);
    clearTimeout(w.timer);
    w.resolve(spread);
  }

  /**
   * 448ag: Sendet die automatische INTERNE Empfangs-Quittung für 1:1-Nachrichten-IDs
   * zurück an den Absender (eigener Umschlag-Typ 'msg_ack'). Bestätigt, dass eine
   * LEBENDE Gegenseite die Nachricht entgegengenommen hat — der Absender löscht
   * daraufhin seinen Quittungs-Timer und unterlässt den Weck-Push. Best-effort.
   * 454az: Dies ist die UNSICHTBARE Zustell-Bestätigung fürs zuverlässige Nachsenden
   * — sie bleibt, weil ohne sie nichts zuverlässig nachgesendet würde. Sie löst KEINE
   * sichtbare Anzeige aus (kein Häkchen, kein „zugestellt"); die sichtbare Lese-/
   * Zustell-Quittung ('msg_read' + Status-Icons) ist app-weit entfernt.
   * 1844: Der Rahmen auf die Leitung — ohne Gedächtnis und ohne Urteil. Gerufen
   * wird er nur aus {@link issueReceipt}, und der nur für ein abgelegtes Paket.
   */
  private async sendDeliveryAck(roomId: string, msgIds: string[]): Promise<void> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c) || msgIds.length === 0) return;
    try {
      // 1818 (Card 0.81): DIE ZWEITE HÄLFTE DER AUSSAGE. „Abgelegt" allein trägt
      // den Stopp des Absenders nicht — er hört beim ersten Beleg auf zu senden
      // und überlässt meine übrigen Geräte MEINEM Abgleich. Ob der für diese
      // Sorte überhaupt läuft, weiß nur dieses Gerät: der Topf kann hier nicht
      // angemeldet sein, oder der Mensch hat „Bleibt nur auf diesem Gerät"
      // gesetzt. Beides steht in `chatMirrorTravels()`.
      //
      // NUR AN EINE GEGENSEITE, DIE DIE GESTALT ANGESAGT HAT. Ein älterer
      // Absender liest `JSON.parse(text)` und prüft `Array.isArray` — ein Objekt
      // verwürfe er still, und danach räumte er seinen Warteschlangen-Eintrag
      // nie. Die Quittung ist der einzige Weg, auf dem er ihn losbekommt
      // (**P16**); darum bleibt sie für ihn Zeichen für Zeichen dieselbe.
      // 4931e: the shape is the core's (`rx_ack.rs`); the mirror's answer is this device's.
      const spread = rxAck<boolean>('wantsSpread', { capable: c.peerSpreadAckCapable }) ? await this.chatMirrorSpreads() : null;
      const body = rxAck<string>('ackBody', { ids: msgIds, spread });
      const encrypted = await this.encryptForConn(c, body, 'msg_ack');
      c.channel.send(encrypted);
    } catch { /* Quittung ist best-effort */ }
  }

  /**
   * Geht eine abgelegte Nachricht von DIESEM Gerät an die eigenen weiteren
   * Geräte weiter? (1818)
   *
   * Dynamisch geholt wie die übrigen Nachbarn des Managers — der Spiegel hängt
   * am Verlaufs-Speicher, und der zieht den halben Baum. Was hier wirft, heißt
   * `false`: eine Aussage, die wir nicht belegen können, machen wir nicht
   * (**A17**), und der Absender fächert dann auf wie bisher.
   */
  private async chatMirrorSpreads(): Promise<boolean> {
    try {
      const { chatMirrorTravels } = await import('@/app/lib/chat-mirror-sync');
      return chatMirrorTravels();
    } catch { return false; }
  }

  /**
   * DIE EINE TÜR JEDER EMPFANGS-QUITTUNG (Deckblatt 1844, Card 4.77).
   *
   * Bis hierher standen an fünfzehn Empfangs-Zweigen zwei Zeilen nebeneinander:
   * die Quittung ging hinaus, sobald der Handler GERUFEN war, und das
   * Gedächtnis (1816) merkte sie sich, sobald er FERTIG war. Die erste Zeile
   * fragte also gar nicht, was der Handler getan hat — sie quittierte auch, was
   * er verworfen hatte, und bei einem `async` Handler auch, was er noch gar
   * nicht abgelegt hatte. Der Absender räumt auf eine Quittung hin Warteschlange
   * und Sende-Historie; das Paket kommt danach nie wieder (**P16**).
   *
   * Jetzt entscheidet das Urteil des Handlers, und beides hängt daran: erst das
   * Gedächtnis, dann der Rahmen auf die Leitung. Die Reihenfolge ist die von
   * `sendPacketAck` (1816) und gilt jetzt für beide Kanäle — geht die Quittung
   * nicht mehr hinaus, ist das genau der Fall, für den das Gedächtnis da ist.
   *
   * Der Preis ist benannt: die Quittung geht um die Laufzeit des Handlers später
   * hinaus (ein Verlaufs-Schreiber, bei einer Datei zusätzlich der
   * Medien-Speicher). Bleibt sie über die Quittungs-Frist des Absenders aus
   * (6 s für Text, 30 s für Dateien), weckt er die Gegenseite und sendet später
   * noch einmal — Bytes, kein Verlust, und der Empfang entdoppelt an der
   * Kennung.
   */
  /**
   * 3404g: the receipt for a stranger's packet that `unknown_policy === 'block'`
   * drops (card 4.12). Only the delivery ids are read — the chat id of a
   * message (`msg`/`group_msg`), the `chunkId` of a file, the `_ob` of a door
   * frame — and acknowledged as never to be filed, so the sender's queue
   * clears as for any delivered message. The content goes nowhere.
   */
  private acknowledgeDroppedStranger(roomId: string, text: string): void {
    // 4931e: which ids are read is the core's (`rx_ack.rs`).
    const found = JSON.parse(rxAck<string>('strangerIds', { room: roomId, text })) as { messageIds: string[]; ob: string | null } | null;
    if (!found) return;
    const why = 'Fremder bei „Nachrichten und Anrufe von Unbekannten: Blockieren" (`shouldDropFromUnknown`): quittiert und verworfen, nie abgelegt. Ein Nachsenden fiele genauso aus.';
    if (found.messageIds.length) this.ackWhenFiled(roomId, found.messageIds, neverFiled(why), 'message-ack');
    if (found.ob) this.ackWhenFiled(roomId, [found.ob], neverFiled(why), 'door-ack');
  }

  private ackWhenFiled(
    roomId: string,
    ids: string[],
    verdict: ReceiptResult | undefined,
    via: 'message-ack' | 'door-ack',
  ): void {
    if (ids.length === 0) return;
    // 4220ba: a packet taken from the Nest goes only when it is filed — the
    // same answer that would send its receipt (`ingestFromNest`).
    // 4931e: what the verdict lets out is the core's (`rx_ack.rs`, `plan`): a
    // stored yes vouches for exactly one id (2013o), a due receipt for all,
    // a `not-yet` is withheld with its reason — on this device's probe, never
    // on the wire (2042, **P14**, **P9**).
    const planOf = (v: ReceiptVerdict) => rxAck<{ issue: string | null; withheld: Array<{ ids: string; why: 'vouched' | 'verdict' }>; nest: boolean }>('plan', {
      ids, vouched: vouchedIdOf(v), due: receiptIsDue(v), filed: v.filed,
    });
    this.nestIngestVerdicts?.push(
      settleReceipt(verdict).then((v) => planOf(v).nest).catch(() => false),
    );
    void settleReceipt(verdict)
      .then((v) => {
        const plan = planOf(v);
        for (const w of plan.withheld) {
          noteReceiptWithheld(roomId, JSON.parse(w.ids) as string[], w.why === 'vouched' ? VOUCHED_ELSEWHERE_WHY : (v as { why: string }).why);
        }
        return plan.issue === null ? undefined : this.issueReceipt(roomId, JSON.parse(plan.issue) as string[], via);
      })
      // Die Quittung war immer best-effort; daran ändert die Tür nichts. Was
      // hier wirft (voller Speicher beim Gedächtnis), fällt auf denselben Fall
      // zurück wie eine verlorene Quittung: der Absender fragt beim nächsten
      // Verbinden, und was hier nicht steht, heißt „fehlt".
      .catch(() => undefined);
  }

  /**
   * Quittung ausstellen: ins Gedächtnis (1816) und auf die Leitung. Nur von
   * {@link ackWhenFiled} und von {@link acknowledgePacket} gerufen — wer hier
   * hereinkommt, hat die Frage „liegt es?" schon beantwortet.
   */
  private async issueReceipt(roomId: string, ids: string[], via: 'message-ack' | 'door-ack'): Promise<void> {
    recordIssuedAcks(roomId, ids);
    if (rxAck<string>('route', { via }) === 'msg_ack') await this.sendDeliveryAck(roomId, ids);
    else await this.sendPacketAck(roomId, ids);
  }

  /**
   * 802 (4.77): Generische Paket-Quittung. Der Empfänger echot die `_ob`-Ack-IDs
   * eines verarbeiteten Aufgaben-/Listen-Pakets zurück; der Absender räumt daraufhin
   * den Warteschlangen-Eintrag. Best-effort (wie `msg_ack`).
   */
  /**
   * 1817: Dieselbe Quittung, aber von aussen aufrufbar.
   *
   * Die Empfangs-Zweige der Sorten mit eigener Warteschlange liegen im Manager
   * und quittieren dort selbst. Die Geräte-Liste wird eine Ebene höher
   * verarbeitet (`use-p2p-handlers`, weil erst der Speicher sagt, ob sie
   * beglaubigt liegt) — also muss die Quittung von dort ausgelöst werden
   * können. Sie schickt einen Rahmen auf der EIGENEN Leitung, mehr nicht: was
   * ein Aufrufer hier hineingibt, kann er auch selbst behaupten.
   */
  async acknowledgePacket(roomId: string, ackIds: string[]): Promise<void> {
    // 1844: derselbe Weg wie jede andere Quittung (Gedächtnis, dann Leitung).
    // Der Aufrufer hat hier schon gemessen, dass die Liste wirklich liegt
    // (1817w) — er beantwortet die Frage aus `receipt-verdict.ts` selbst.
    if (ackIds.length === 0) return;
    await this.issueReceipt(roomId, ackIds, 'door-ack');
  }

  /**
   * Der Rahmen auf die Leitung — ohne Gedächtnis und ohne Urteil. Beides sitzt
   * eine Ebene höher in {@link issueReceipt}, damit es EINE Stelle bleibt.
   */
  private async sendPacketAck(roomId: string, ackIds: string[]): Promise<void> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c) || ackIds.length === 0) return;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(ackIds), 'pkt_ack');
      c.channel.send(encrypted);
    } catch { /* Quittung ist best-effort */ }
  }

  /**
   * 802 (4.77): Fragt beim (Wieder-)Verbinden „was kam seit X?" — der Peer-Cursor
   * `since` (null = frisches Gerät → nur Cursor-Bootstrap, kein Voll-Stand). Nur an
   * quittungs-fähige Gegenseiten (sonst erschiene das Paket dort als Chat-Text).
   */
  async sendDeliveryStateRequest(roomId: string, since: number | null): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify({ since }), 'delivery_state_request');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * 802 (4.77): Antwort auf `delivery_state_request` — meldet den Sequenz-Stand, bis
   * zu dem der Frager seinen Cursor vorrücken darf (nur so weit, wie WIRKLICH
   * nachgeliefert wurde).
   */
  async sendDeliveryState(roomId: string, maxSeq: number): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify({ maxSeq }), 'delivery_state');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * 1816 (Card 0.69): „das habe ich für dich — hast du es schon?". Geht nur an
   * eine Gegenseite, die die Frage versteht, und nie an eine blockierte.
   *
   * NUR ÜBER DIE GEPRÜFTE LINIE (`chatFailClosed`), obwohl sie keinen Inhalt
   * trägt. Sie trägt die Kennungen GEHALTENER Inhalte — auch solcher, die der
   * Linien-Riegel gerade zurückhält und die nie über eine ungeprüfte Leitung
   * gingen —, und ihre Antwort räumt Warteschlangen. Wer auf einer ungeprüften
   * Leitung dazwischensitzt, bekäme mit der Frage genau die Kennungen, mit denen
   * er eine Antwort fälschen und die gehaltenen Sendungen still verschwinden
   * lassen könnte (Befund der Sicherheits-Prüfung, 1816). Die erste Fassung
   * hatte den Riegel, eine zweite nahm ihn als „Steuer-Signal" heraus — das war
   * falsch. Fragen auf einer ungeprüften Leitung brächte ohnehin nichts: das
   * Nachsenden danach ist dort genauso zurückgehalten. `false` heißt: nicht
   * gefragt — dann wird nachgesendet wie vorher.
   */
  async sendDeliveryHaveRequest(roomId: string, pid: string, items: HaveItem[]): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c) || items.length === 0) return false;
    if (!this.peerSupportsHaveAsk(roomId) || this.isBlockedRoom(roomId)) return false;
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const body = JSON.stringify({ _t: 'delivery_have_request', pid, items });
      const encrypted = await this.encryptForConn(c, body, 'delivery_have_request');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * 1816 (Card 0.69): die Antwort — eine TEILMENGE der gefragten Kennungen, die
   * hier schon liegen. Nie an eine blockierte Gegenseite (deren Frage kommt gar
   * nicht erst an, der Empfangs-Zweig verwirft sie vorher; der Riegel hier deckt
   * den Fall, dass zwischen Frage und Antwort blockiert wurde). Nur über die
   * geprüfte Linie, aus demselben Grund wie die Frage.
   */
  private async sendDeliveryHave(roomId: string, pid: string, have: string[]): Promise<void> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return;
    if (this.isBlockedRoom(roomId) || (await this.chatFailClosed(roomId))) return;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify({ _t: 'delivery_have', pid, have }), 'delivery_have');
      c.channel.send(encrypted);
    } catch { /* ohne Antwort sendet der Fragende nach — der sichere Ausgang */ }
  }

  /**
   * Der EINE Räum-Weg für eine Bestätigung — ob sie als Quittung kam
   * (`msg_ack`/`pkt_ack`) oder als Antwort auf die Nachfrage (1816). `via` sagt
   * nur der Sonde, welche von beiden; geräumt wird identisch, damit kein zweiter
   * Merker entsteht, der anders aufräumt als der erste.
   */
  /**
   * 4220az: the Nest mailbox route (`nest/nest-mail-send.ts`) — built on first
   * use, `null` where it cannot run.
   */
  private nestRoute: NestMailRoute | null | undefined;

  /**
   * 4220az: A send of a delivery kind found no ready line to `roomId`. If the
   * person behind it has a Nest, the same packet is handed to it; its signed
   * receipt then clears the queue entry like the device's own
   * ({@link nestReceipt}). Answers `false` either way: the LINE did not take
   * it, so the door parks and wakes as before.
   */
  private async offerNest(roomId: string, tag: OutboundKey, payload: () => string | Promise<string>): Promise<boolean> {
    try {
      if (!roomId.includes(':')) return false;
      const peerId = this.peerForRoom(roomId);
      if (!peerId) return false;
      if (this.nestRoute === undefined) {
        const { createNestMailRoute } = await import('@/app/lib/nest/nest-mail-send');
        this.nestRoute ??= createNestMailRoute({ mux: this.mux, sink: this });
      }
      if (!this.nestRoute) return false;
      const body = await payload();
      await this.nestRoute.offer({ roomId, peerId, tag, payload: body });
      await this.carryForOwnNest(roomId, peerId, tag, body);
    } catch (err) {
      console.warn('[P2P] Nest-Übergabe fehlgeschlagen', err);
    }
    return false;
  }

  /**
   * 4332d: the same packet, sealed and signed for the target device, hangs on
   * its waiting order (`carry`) — so MY Nest can hand it on while all my
   * devices are off (`nest/nest-carry-send.ts`). Nothing when the packet has no
   * receipt an order waits on, or when nothing can be carried.
   */
  private async carryForOwnNest(roomId: string, peerId: string, tag: OutboundKey, body: string): Promise<void> {
    try {
      const { receiptIdsOf, nestForPeer, nestMailReady } = await import('@/app/lib/nest/nest-mail-send');
      await nestMailReady(); // 4459f: its rules are card 10's
      const ids = receiptIdsOf(tag, body);
      if (!ids) return;
      const { targetOfRoom, attachCarry } = await import('@/app/lib/delivery-queue');
      const target = targetOfRoom(roomId);
      if (!target || target !== peerId) return;
      const { buildCarry } = await import('@/app/lib/nest/nest-carry-send');
      const carry = await buildCarry({ roomId, target, tag, payload: body, targetNest: nestForPeer(peerId) });
      if (carry) attachCarry(target, [...ids.packetIds, ...ids.msgIds], carry);
    } catch (err) {
      console.warn('[P2P] Auftrag ohne Paket', err);
    }
  }

  /**
   * 4220az: The recipient's Nest took a packet of this line (its receipt is
   * checked in `nest-mail-send.ts`). It counts as the device's own receipt —
   * the normal „delivered" (Aras 4220ap B) — and it goes on from there to the
   * recipient's other devices, which take it from their Nest.
   */
  /**
   * 4220bo: {@link offerNest} for a packet of several frames. `build` returns
   * the frames in order, or `null` when the medium is too large for a Nest
   * ({@link NEST_MEDIA_MAX_BYTES}) — then nothing is handed and the packet
   * waits for the recipient's own devices. `receipt` = what its receipt
   * clears (the message id of a file, the door id of a moment or attachment).
   */
  private async offerNestFrames(
    roomId: string,
    receipt: { msgIds: string[]; packetIds: string[] },
    build: () => Promise<NestFrame[] | null>,
    /**
     * 4353d: the same packet as head + body, for a medium above the inbox's
     * limit — handed only over the contact line to their Nest, any size.
     */
    bodyForm?: () => Promise<NestBodyBuild | null>,
  ): Promise<boolean> {
    try {
      if (!roomId.includes(':') || (!receipt.msgIds.length && !receipt.packetIds.length)) return false;
      const peerId = this.peerForRoom(roomId);
      if (!peerId) return false;
      if (this.nestRoute === undefined) {
        const { createNestMailRoute } = await import('@/app/lib/nest/nest-mail-send');
        this.nestRoute ??= createNestMailRoute({ mux: this.mux, sink: this });
      }
      const { nestForPeer, nestMailReady } = await import('@/app/lib/nest/nest-mail-send');
      await nestMailReady(); // 4459f: its rules are card 10's
      const theirNest = !!this.nestRoute && !!nestForPeer(peerId);
      // 4352d: MY Nest carries it too (the order's carry) — whether or not the
      // contact has one.
      const { getOwnNestCard } = await import('@/app/lib/nest/nest-card');
      const myNest = !!getOwnNestCard();
      if (!theirNest && !myNest) return false; // no Nest on either side — the frames are not even read
      const frames = await build();
      if (!frames?.length) {
        // 4353d: too large for one mail — over the line to their Nest, any size.
        if (theirNest && bodyForm && nestForPeer(peerId)?.line) await this.offerNestBody(roomId, peerId, receipt, bodyForm);
        // 4354f: and MY Nest carries it as one body packet.
        if (myNest && bodyForm) await this.bodyCarryForOwnNest(roomId, peerId, receipt, bodyForm);
        return false;
      }
      const payload = JSON.stringify(frames);
      if (theirNest) await this.nestRoute!.offer({ roomId, peerId, tag: NEST_FRAMES_TAG, payload, receipt });
      // 4352d: the same frames hang on the waiting order as its carry, so MY
      // Nest can hand a small file on while all my devices are off (up to the
      // carry's inline size). 4354f: a larger one goes as a body packet whose
      // bytes lie sealed on my Nest.
      if (myNest && !(await this.carryFramesForOwnNest(roomId, peerId, receipt, payload)) && bodyForm) {
        await this.bodyCarryForOwnNest(roomId, peerId, receipt, bodyForm);
      }
    } catch (err) {
      console.warn('[P2P] Nest-Übergabe (mehrteilig) fehlgeschlagen', err);
    }
    return false;
  }

  /**
   * 4353d: a file, moment or attachment of any size as ONE mail with a body,
   * over the contact line (`nest-mail-send.ts`, NEST_BODY_TAG). The body is
   * hashed piece by piece and read by `slice` — never whole in memory.
   */
  private async offerNestBody(
    roomId: string, peerId: string, receipt: { msgIds: string[]; packetIds: string[] },
    bodyForm: () => Promise<NestBodyBuild | null>,
  ): Promise<void> {
    try {
      const bf = await bodyForm();
      if (!bf || !bf.blob.size || !this.nestRoute) return;
      const { sha256HexOfBlob } = await import('@/app/lib/sha256-stream');
      const sha = await sha256HexOfBlob(bf.blob);
      const { NEST_BODY_TAG } = await import('@/app/lib/nest/nest-mail-send');
      const { blobBody } = await import('@/app/lib/nest/nest-contact-line');
      const payload = JSON.stringify({ first: bf.first, chunks: bf.chunks, body: { size: bf.blob.size, sha } });
      await this.nestRoute.offer({ roomId, peerId, tag: NEST_BODY_TAG, payload, receipt, body: blobBody(bf.blob, sha) });
    } catch (err) {
      console.warn('[P2P] Nest-Übergabe (Leitung) fehlgeschlagen', err);
    }
  }

  /** 4352d: {@link carryForOwnNest} for a packet of several frames — the receipt comes with it. */
  private async carryFramesForOwnNest(
    roomId: string, peerId: string, receipt: { msgIds: string[]; packetIds: string[] }, payload: string,
  ): Promise<boolean> {
    try {
      const { targetOfRoom, attachCarry } = await import('@/app/lib/delivery-queue');
      const target = targetOfRoom(roomId);
      if (!target || target !== peerId) return true; // nothing an order waits on here
      const { nestForPeer } = await import('@/app/lib/nest/nest-mail-send');
      const { buildCarry } = await import('@/app/lib/nest/nest-carry-send');
      const carry = await buildCarry({ roomId, target, tag: NEST_FRAMES_TAG, payload, targetNest: nestForPeer(peerId) });
      if (!carry) return false; // too large inline (or nothing to carry) — the body form may
      attachCarry(target, [...receipt.packetIds, ...receipt.msgIds], carry);
      return true;
    } catch (err) {
      console.warn('[P2P] Auftrag ohne Paket (mehrteilig)', err);
      return true;
    }
  }

  /**
   * 4354f: a medium too large for the inline carry, carried by MY Nest as one
   * `nest:body` packet (`nest-carry-send.ts`): the bytes go up to my Nest sealed
   * at rest, under the order's id in the hidden folder (`putCarriedBody`), and
   * the sealed head names the one object key that opens them. Nothing when my
   * Nest's address or keys are not known here — the order waits for my devices.
   */
  private async bodyCarryForOwnNest(
    roomId: string, peerId: string, receipt: { msgIds: string[]; packetIds: string[] },
    bodyForm: () => Promise<NestBodyBuild | null>,
  ): Promise<void> {
    try {
      const { targetOfRoom, attachCarry, loadOrders } = await import('@/app/lib/delivery-queue');
      const target = targetOfRoom(roomId);
      if (!target || target !== peerId) return;
      const { getOwnNestCard, nestCardReady } = await import('@/app/lib/nest/nest-card');
      await nestCardReady(); // 4459g: the own card is read by the core
      const own = getOwnNestCard();
      if (!own) return;
      const { getNestByteTransport } = await import('@/app/lib/nest/nest-byte-transport');
      const t = getNestByteTransport();
      const rest = await t.restKeysOfNest(own.nestId);
      if (!rest) return;
      const bf = await bodyForm();
      if (!bf || !bf.blob.size) return;
      const { sha256HexOfBlob } = await import('@/app/lib/sha256-stream');
      const crypt = await import('@/app/lib/nest/nest-rest-crypto');
      const sha = await sha256HexOfBlob(bf.blob);
      const sealedBody = await crypt.nestRestSealedDigest(rest.keys, sha, bf.blob);
      const addr = await crypt.nestRestAddress(rest.keys, sha);
      const keyRaw = await crypt.nestRestObjectKeyRaw(rest.keys, sha);
      let key = '';
      for (let i = 0; i < keyRaw.length; i++) key += String.fromCharCode(keyRaw[i]);
      keyRaw.fill(0);
      const payload = JSON.stringify({ first: bf.first, chunks: bf.chunks, body: sealedBody, rest: { key: btoa(key), size: bf.blob.size, sha } });
      const { nestForPeer, NEST_BODY_TAG } = await import('@/app/lib/nest/nest-mail-send');
      const { buildCarry } = await import('@/app/lib/nest/nest-carry-send');
      const carry = await buildCarry({ roomId, target, tag: NEST_BODY_TAG, payload, targetNest: nestForPeer(peerId), body: { addr, ...sealedBody } });
      if (!carry) return;
      const ids = [...receipt.packetIds, ...receipt.msgIds];
      attachCarry(target, ids, carry);
      // The bytes up under the order's id — once the order is parked (attachCarry waits for it a minute).
      const { putCarriedBody } = await import('@/app/lib/nest/nest-transit');
      const mime = bf.blob.type || 'application/octet-stream';
      const put = async (): Promise<boolean> => {
        const o = loadOrders(target).find((x) => x.carry?.id === carry.id);
        return !!o && putCarriedBody(t, rest.url, { orderId: o.id, hash: sha, mime, blob: bf.blob });
      };
      if (!(await put())) setTimeout(() => { void put().catch(() => { /* the order waits for my devices */ }); }, 65_000);
    } catch (err) {
      console.warn('[P2P] Auftrag ohne Paket (groß)', err);
    }
  }

  /** 4220bo: the frames of a file as the line would carry them — `null` above the Nest's limit. */
  private async nestFileFrames(
    blob: Blob,
    tag: 'file' | 'file:group',
    meta: () => Promise<string> | string,
    chunk: (idx: number, data: string) => string,
  ): Promise<NestFrame[] | null> {
    if (blob.size > NEST_MEDIA_MAX_BYTES) return null;
    const frames: NestFrame[] = [{ tag, payload: await meta() }];
    const total = chunkCountForSize(blob.size);
    for (let i = 0; i < total; i++) frames.push({ tag, payload: chunk(i, await readChunkBase64(blob, i)) });
    return frames;
  }

  async nestReceipt(roomId: string, msgIds: string[], packetIds: string[]): Promise<void> {
    await this.takeReceipts(roomId, msgIds, packetIds, 'ack', true);
  }

  /** 4220ba: the filed-or-not answers of the packet {@link ingestFromNest} is running. */
  private nestIngestVerdicts: Array<Promise<boolean>> | null = null;

  /**
   * 4220ba: A packet a contact handed to my Nest while this device was away
   * (`nest/nest-mail-take.ts` has checked the contact's own signature). It
   * runs through the same checks and handlers as a frame of the pair line
   * `roomId` — opened the way an Olm text line opens it, so the handlers see
   * exactly what the line would have given them.
   *
   * Only the kinds a sender hands to a Nest (`offerNest`) are taken. `true`
   * when it was handled AND filed where the kind files (the answer its
   * receipt would rest on); `false` leaves it at the Nest for the next round.
   */
  async ingestFromNest(roomId: string, tag: string, payload: string): Promise<boolean> {
    if (!this.peerForRoom(roomId)) return false;
    // 4220bo: several frames in one mail — each one must be a frame tag of a
    // file, moment or attachment, and they run in their order.
    let frames: NestFrame[];
    if (tag === NEST_FRAMES_TAG) {
      let list: unknown;
      try { list = JSON.parse(payload); } catch { return false; }
      if (!Array.isArray(list) || !list.length) return false;
      if (!list.every((f) => f && typeof f === 'object' && NEST_FRAME_TAGS.has((f as NestFrame).tag) && typeof (f as NestFrame).payload === 'string')) return false;
      frames = list as NestFrame[];
    } else {
      if (!NEST_INGEST_TAGS.has(tag as OutboundKey)) return false;
      frames = [{ tag: tag as OutboundKey, payload }];
    }
    const live = this.conns.get(roomId);
    const c = live && !live.destroyed ? live : ({ roomId, destroyed: false } as unknown as Conn);
    const verdicts: Array<Promise<boolean>> = [];
    this.nestIngestVerdicts = verdicts;
    try {
      for (const f of frames) {
        const appType = wireAppType(f.tag);
        const opened = openedOlmText(new TextEncoder().encode(appType ? JSON.stringify({ _st: appType, _sp: f.payload }) : f.payload));
        await this.handleFrame(c, null, opened);
      }
    } finally {
      this.nestIngestVerdicts = null;
    }
    // Every handed kind answers filed-or-not; no answer at all is no yes.
    return verdicts.length > 0 && (await Promise.all(verdicts)).every(Boolean);
  }

  /**
   * 4353e: a mail with a body, taken from my Nest (`nest-mail-take.ts` has
   * checked the contact's signature and the body's hash). The frames the line
   * would have carried — `first`, then one chunk frame per cut of the body —
   * run one after another through the same handlers as {@link ingestFromNest},
   * each chunk read from the body by `slice` (never the whole body in memory;
   * a file's chunks go into its chunk store as on the line). Only the frame
   * tags of a file, moment or attachment are taken.
   */
  async ingestFromNestBody(roomId: string, form: Parameters<NestBodySink>[1], body: Blob): Promise<boolean> {
    if (!this.peerForRoom(roomId)) return false;
    const { first, chunks } = form ?? ({} as Parameters<NestBodySink>[1]);
    if (!first || typeof first.payload !== 'string' || !NEST_FRAME_TAGS.has(first.tag as OutboundKey)) return false;
    if (!chunks || !NEST_FRAME_TAGS.has(chunks.tag as OutboundKey) || (chunks.cut !== 'b64' && chunks.cut !== 'text')) return false;
    if (!Number.isSafeInteger(chunks.unit) || chunks.unit <= 0 || !chunks.base || typeof chunks.base !== 'object') return false;
    const live = this.conns.get(roomId);
    const c = live && !live.destroyed ? live : ({ roomId, destroyed: false } as unknown as Conn);
    const run = async (f: { tag: string; payload: string }) => {
      const appType = wireAppType(f.tag as OutboundKey);
      const opened = openedOlmText(new TextEncoder().encode(appType ? JSON.stringify({ _st: appType, _sp: f.payload }) : f.payload));
      await this.handleFrame(c, null, opened);
    };
    const verdicts: Array<Promise<boolean>> = [];
    this.nestIngestVerdicts = verdicts;
    try {
      await run(first);
      const total = Math.ceil(body.size / chunks.unit);
      for (let i = 0; i < total; i++) {
        const bytes = new Uint8Array(await body.slice(i * chunks.unit, (i + 1) * chunks.unit).arrayBuffer());
        const data = chunks.cut === 'b64' ? bytesToBase64(bytes) : new TextDecoder().decode(bytes);
        await run({ tag: chunks.tag, payload: JSON.stringify({ ...chunks.base, idx: i, data }) });
      }
    } finally {
      this.nestIngestVerdicts = null;
    }
    return verdicts.length > 0 && (await Promise.all(verdicts)).every(Boolean);
  }

  private async takeReceipts(
    roomId: string,
    msgIds: string[],
    packetIds: string[],
    via: 'ack' | 'ask',
    /**
     * 1818: Hat die Quittung gesagt, dass es von dort an die eigenen weiteren
     * Geräte des Empfängers weitergeht? Fehlt die Aussage — ältere Gegenseite,
     * oder sie kam als Antwort auf die Nachfrage (1816) —, gilt `false`: der
     * Absender hält dann nichts zurück.
     */
    spreads = false,
  ): Promise<void> {
    if (msgIds.length) {
      for (const id of msgIds) {
        const key = receiptKey(roomId, id); // 1758: derselbe Schlüssel wie beim Stellen
        const t = this.pendingDeliveryAcks.get(key);
        if (t) { clearTimeout(t); this.pendingDeliveryAcks.delete(key); }
        this.settleSpread(key, spreads);
      }
      noteDeliveryReceipts(roomId, msgIds, via); // Zustell-Sonde, Card 0.68
      await this.deliveryAckCb?.(roomId, msgIds);
    }
    if (packetIds.length) {
      noteDeliveryReceipts(roomId, packetIds, via); // Zustell-Sonde, Card 0.68
      await this.packetAckCb?.(roomId, packetIds);
    }
  }

  /**
   * Sendet einen Container-Diskussions-Kommentar (1155d). Verpackt den Text
   * mit `relatedTaskId` + `relatedTaskTitle` in den bestehenden `_t: 'msg'`-Umschlag
   * — der Empfänger erkennt die Felder im normalen Text-Pfad und macht daraus
   * eine task_discussion_marker-Nachricht.
   *
   * Fail-closed wie `send()`/`sendFile()`: der Kommentar ist Nutzer-Text und darf
   * die ungeprüfte (reine ECDH-) Leitung nicht sehen — er ist derselbe `msg`-
   * Umschlag wie eine normale 1:1-Nachricht und wird auch so behandelt (454cn:
   * die geprüfte Linie ist Pflicht für ALLE Konten). Der Aufrufer hält ihn dann
   * in der Chat-Outbox zurück; der Flush beim Hochstufen auf Signal
   * (flushAfterSignalConverged → 'connected') schickt ihn nach.
   */
  async sendTaskDiscussion(
    room: SendRoom,
    text: string,
    msgId: string,
    relatedTaskId: string,
    relatedTaskTitle: string,
    /** When the comment was first sent — see {@link send}. */
    sentAt?: number,
  ): Promise<boolean> {
    // Verlangt den Ausweis, obwohl er keine eigene Zeile hat: er schickt
    // Einträge der Sorte `message` (dieselbe Warteschlange), und ein Nachsenden,
    // das ihn direkt ruft, ginge sonst ohne Meldung hinaus (1825r, M8).
    const roomId = this.ausweis(room, 'sendTaskDiscussion');
    if (roomId === null) return false;
    const payload = JSON.stringify({
      _t: 'msg',
      id: msgId,
      text,
      relatedTaskId,
      relatedTaskTitle,
      ...(readSentAt(sentAt) !== null ? { at: sentAt } : {}),
    });
    const c = this.conns.get(roomId);
    // 4349: without a line the comment goes to the recipient's Nest as a 1:1
    // text does (the same `msg` envelope, the same receipt on its id) — the
    // entry stays queued.
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'untagged:message', () => payload);
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, payload, 'untagged:message');
      c.channel.send(encrypted);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Schiebt die Stücke einer Datei über eine offene Leitung — der gemeinsame
   * Motor für 1:1 (`sendFile`) und Gruppe (`sendGroupFile`).
   *
   * KEINE GRÖSSEN-GRENZE: Gelesen wird stückweise aus der Quelle (`Blob.slice`),
   * nie die ganze Datei auf einmal. Damit ist die einzige Schranke der Platz auf
   * der Platte, nicht mehr die Länge einer JS-Zeichenkette.
   *
   * Das Draht-Format ist unverändert (14 000 Base64-Zeichen je Stück, aneinander-
   * gereiht ergeben sie das Base64 der ganzen Datei) — ein Client aus der Zeit
   * davor versteht die Stücke weiterhin.
   */
  private async streamFileChunks(
    c: Conn & { channel: RTCDataChannel },
    source: Blob,
    totalChunks: number,
    fromIdx: number,
    /** 2148i: the 1:1 file and the circle file share the `file` tag but not their row. */
    key: 'file' | 'file:group',
    frame: (idx: number, data: string) => string,
    kind: TransferKind = 'menschen',
  ): Promise<void> {
    // Durch die gemeinsame Schleuse (894): Chat-Medien haben Vorrang, eine
    // laufende Sicherung weicht ihnen zurück. Der Platz wird auch bei Abbruch
    // (`channel_closed`) wieder frei.
    const pass = enterTransferGate(kind, 'send');
    try {
      for (let i = fromIdx; i < totalChunks; i++) {
        const data = await readChunkBase64(source, i);
        const chunkEncrypted = await this.encryptForConn(c, frame(i, data), key);
        if (c.destroyed || c.channel.readyState !== 'open') throw new Error('channel_closed');
        await pass.bytes(chunkEncrypted.length);
        c.channel.send(chunkEncrypted);
        // Kurz warten damit DataChannel-Buffer nicht überläuft
        await this.awaitSendDrain(c);
      }
    } finally {
      pass.done();
    }
  }

  /**
   * Der Wiederaufnahme-Punkt der Gegenseite: ab welchem Stück sie die Datei
   * haben will. Der Empfänger antwortet auf `file_start` mit `file_resume`.
   *
   * Nur bei großen Dateien überhaupt gefragt — bei kleinen kostet das Warten
   * mehr, als eine erneute Übertragung sparen würde, und ein Client aus der Zeit
   * davor antwortet gar nicht (dann fängt es wie bisher bei 0 an).
   * 2943 (I MED 4): -1 = the receiver refused the file (`takeFileRefusal`).
   */
  private async awaitResumePoint(roomId: string, chunkId: string, size: number): Promise<number> {
    if (size < RESUME_MIN_BYTES) return 0;
    const key = `${roomId}|${chunkId}`;
    return new Promise<number>((resolve) => {
      const timer = setTimeout(() => {
        this.fileResumeWaiters.delete(key);
        resolve(0);
      }, FILE_RESUME_TIMEOUT_MS);
      this.fileResumeWaiters.set(key, (idx) => {
        clearTimeout(timer);
        this.fileResumeWaiters.delete(key);
        resolve(idx);
      });
    });
  }

  /**
   * Sendet eine Datei gestückelt über den DataChannel — in jeder Größe.
   *
   * `source` ist der Blob der Datei; eine Base64-Zeichenkette wird noch
   * angenommen (Bestands-Einträge der Wiederhol-Queue, kleine Anhänge) und
   * einmalig zum Blob gemacht.
   */
  async sendFile(
    room: SendRoom,
    source: Blob | string,
    fileName: string,
    fileMime: string,
    msgId: string,
    /** When the file was FIRST sent — goes out as `at` on `file_start` only (see {@link send}). */
    sentAt?: number,
  ): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendFile');
    if (roomId === null) return false;
    // 2943 (I MED 4): the receiver refused this file for good — no retry on the wire.
    if (this.isFileRefused(roomId, msgId)) return false;
    const c = this.conns.get(roomId);
    // 4220bo: no ready line — the contact's Nest may take it, up to its limit.
    if (!this.isEncryptionReady(c)) {
      const blobOf = () => (typeof source === 'string' ? base64StringToBlob(source, fileMime) : source);
      const metaOf = (blob: Blob) => JSON.stringify({
        _t: 'file_start', chunkId: msgId, fileName, fileMime, totalChunks: chunkCountForSize(blob.size), size: blob.size,
        ...(readSentAt(sentAt) !== null ? { at: sentAt } : {}),
      });
      return this.offerNestFrames(roomId, { msgIds: [msgId], packetIds: [] }, async () => {
        const blob = blobOf();
        return this.nestFileFrames(blob, 'file', () => metaOf(blob), (idx, data) => JSON.stringify({ _t: 'file_chunk', chunkId: msgId, idx, data }));
      }, async () => {
        const blob = blobOf();
        return { first: { tag: 'file', payload: metaOf(blob) }, chunks: { tag: 'file', base: { _t: 'file_chunk', chunkId: msgId }, cut: 'b64', unit: WIRE_CHUNK_RAW }, blob };
      });
    }
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const blob = typeof source === 'string' ? base64StringToBlob(source, fileMime) : source;
      const totalChunks = chunkCountForSize(blob.size);
      const chunkId = msgId;

      // File-Transfer: pro Chunk verschlüsseln (ECDH bleibt, Signal ratchetet pro Chunk)
      // 1. Metadaten senden. `size` ist neu und sagt der Gegenseite „ich kann
      //    fortsetzen" — ein alter Client überliest das Feld und bekommt genau
      //    den bisherigen Ablauf.
      const meta = JSON.stringify({
        _t: 'file_start', chunkId, fileName, fileMime, totalChunks, size: blob.size,
        ...(readSentAt(sentAt) !== null ? { at: sentAt } : {}),
      });
      const metaEncrypted = await this.encryptForConn(c, meta, 'file');
      c.channel.send(metaEncrypted);

      // 2. Ab wo? Bei einer abgebrochenen Riesen-Datei setzt der Empfänger am
      //    letzten abgelegten Teil auf, statt alles noch einmal zu holen.
      const fromIdx = await this.awaitResumePoint(roomId, chunkId, blob.size);
      if (fromIdx < 0) return false; // 2943 (I MED 4): refused by the receiver

      // 3. Stücke senden
      await this.streamFileChunks(c, blob, totalChunks, fromIdx, 'file', (idx, data) =>
        JSON.stringify({ _t: 'file_chunk', chunkId, idx, data }),
      );
      // 802 (4.77): Auf die Datei-Quittung des Empfängers warten — aber NUR bei
      // quittungs-fähiger Gegenseite (ein alter Client quittiert Dateien nie; sonst
      // wecke ich grundlos und übertrüge die Datei bei jedem Wiederverbinden neu).
      // Der Empfänger quittiert die chunkId (= msgId) über denselben `msg_ack`-Kanal
      // nach dem Zusammenbau. Längere Frist als Text (Reassembly braucht Zeit).
      //
      // 879: NICHT, wenn gar nichts mehr zu senden war (der Empfänger hatte schon
      // alles und hat direkt quittiert) — die Quittung kann dann VOR dem Stellen
      // des Weckers eintreffen, und der liefe danach ins Leere.
      if (fromIdx < totalChunks && roomId.includes(':') && this.peerSupportsDelivery(roomId)) {
        this.armDeliveryAck(roomId, msgId, FILE_DELIVERY_ACK_TIMEOUT_MS);
      }
      return true;
    } catch (err) {
      console.error('[P2P] sendFile FEHLER:', err);
      return false;
    }
  }

  /**
   * Sendet ein Edit-Signal für eine Nachricht verschlüsselt über den DataChannel.
   *
   * Der neue Text ist Nutzer-Inhalt und trägt darum denselben fail-closed-Riegel
   * wie jeder andere Inhalts-Send: über eine ungeprüfte (nur-ECDH) Leitung geht
   * er NICHT raus (`chatFailClosed`; there is no safety number any more, 4.46).
   *
   * 4349: with its row (`message-edit`) through the door and the resend door;
   * `_ob` is the receipt id where the peer acknowledges it. Without a line it
   * goes to the recipient's Nest (the entry stays queued — `false`).
   */
  async sendEdit(room: SendRoom, signal: ChatEditMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendEdit');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'msg_edit', () => JSON.stringify(signal));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(signal), 'msg_edit');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * Sendet ein Delete-Signal für eine Nachricht verschlüsselt über den
   * DataChannel. 4349: row `message-delete`, queued until its receipt (it had
   * no queue at all before), to the Nest without a line.
   */
  async sendDelete(room: SendRoom, signal: ChatDeleteMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendDelete');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'msg_delete', () => JSON.stringify(signal));
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(signal), 'msg_delete');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * Sendet ein Chat-Clear-Signal („Für beide löschen") verschlüsselt über den
   * DataChannel. 4349: row `chat-clear`, queued until its receipt, to the Nest
   * without a line.
   */
  async sendChatClear(room: SendRoom, signal: ChatClearMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendChatClear');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'chat_clear', () => JSON.stringify(signal));
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(signal), 'chat_clear');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet eine Kalender-Einladung verschlüsselt über den DataChannel */
  async sendCalendarInvite(room: SendRoom, invite: CalendarInviteMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendCalendarInvite');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'calendar_invite', () => JSON.stringify(invite));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(invite), 'calendar_invite');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet eine Einladungs-Absage (Organizer → Eingeladener) über den DataChannel (142b) */
  async sendCalendarInviteCancel(room: SendRoom, msg: CalendarInviteCancelMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendCalendarInviteCancel');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'calendar_invite_cancel', () => JSON.stringify(msg));
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'calendar_invite_cancel');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet eine RSVP-Antwort auf eine Kalender-Einladung */
  async sendCalendarRsvp(roomId: string, rsvp: CalendarRsvpMessage): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'calendar_rsvp', () => JSON.stringify(rsvp));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(rsvp), 'calendar_rsvp');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet einen Kind-Termin-Vorschlag an den Verwalter (Kinder-Modus, 1083) */
  async sendCalendarProposal(roomId: string, proposal: CalendarProposalMessage): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'calendar_proposal', () => JSON.stringify(proposal));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(proposal), 'calendar_proposal');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet die Verwalter-Antwort auf einen Kind-Termin-Vorschlag (1083) */
  async sendCalendarProposalResponse(roomId: string, response: CalendarProposalResponseMessage): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'calendar_proposal_response', () => JSON.stringify(response));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(response), 'calendar_proposal_response');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet einen Gegenvorschlag/Ablehnung bei Termin-Konflikt (Welle D / 1080b) */
  async sendEventAlternativeProposal(roomId: string, msg: EventAlternativeProposalMessage): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'event_alternative_proposal', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'event_alternative_proposal');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * 901: Fragt beim Kontakt nach dem gemeinsamen Chat-Verlauf („neues Gerät,
   * Verlauf weg"). Kein Verlauf, aber der eigene Name (`fromName`) — darum
   * geriegelt wie Inhalt (3207): die Frage wartet lokal (`restore-ask`) und geht
   * nach der Konvergenz mit dem 'connected'-Flush raus.
   */
  /**
   * 1490af: ask for a moment's medium the person wants („laden"). A control
   * request like the restore ask — it carries no content; the answer is the
   * moment itself, sent by the holder through the resend door.
   */
  async sendMomentMediaRequest(roomId: string, msg: MomentMediaRequestMessage): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return false;
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'moment_media_request');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** 1490af: tell the sender its transfer was not taken in — answer to a head, like a receipt. */
  private async sendMomentMediaHold(roomId: string, msg: MomentMediaHoldMessage): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'moment_media_hold');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** 901 / 4349b: row `history-restore-ask`, to the contact's Nest without a line. */
  async sendHistoryRestoreRequest(room: SendRoom, msg: HistoryRestoreRequestMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendHistoryRestoreRequest');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'history_restore_request', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'history_restore_request');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * 901: Ein Stück des gemeinsamen Verlaufs — NUR nach dem „Ja" des Nutzers.
   * Fail-closed wie eine normale Chat-Nachricht (`chatFailClosed`): über eine
   * ungeprüfte Leitung geht ein ganzer Verlauf erst recht nicht raus.
   */
  async sendHistoryRestoreChunk(room: SendRoom, msg: HistoryRestoreChunkMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendHistoryRestoreChunk');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    // 4349b: without a line each packet goes to the asker's Nest (one small mail each); the order stays.
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'history_restore_chunk', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'history_restore_chunk');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** 901c: Die gemeinsamen Termine zurück an den Fragenden. */
  async sendCalendarResyncOffer(room: SendRoom, msg: CalendarResyncOfferMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendCalendarResyncOffer');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    // 4349c: without a line each packet goes to the asker's Nest; the order stays.
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'calendar_resync_offer', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'calendar_resync_offer');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * Sendet eine Buchungs-Sync/-Aktion verschlüsselt über den DataChannel (379c).
   * Ersetzt den alten Server-Relay `/booking-relay`: Inhalt ist die bestehende
   * `BookingRelayMessage`, der DataChannel verschlüsselt sie E2E.
   */
  async sendBookingRelay(room: SendRoom, msg: BookingRelayMessage & { _ob?: string }): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendBookingRelay');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    const wire = { _t: 'booking_relay' as const, ...msg };
    // 4350a: without a line it goes to the recipient's Nest; the order stays.
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'booking_relay', () => JSON.stringify(wire));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(wire), 'booking_relay');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * Sendet eine Abwesenheits-Sync/-Meldung verschlüsselt über den DataChannel (379d).
   * Ersetzt den alten Server-Relay `/absence-relay`: Inhalt ist die bestehende
   * `AbsenceRelayMessage`, der DataChannel verschlüsselt sie E2E.
   */
  async sendAbsenceRelay(room: SendRoom, msg: AbsenceRelayMessage & { _ob?: string }): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendAbsenceRelay');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    const wire = { _t: 'absence_relay' as const, ...msg };
    // 4350a: without a line it goes to the recipient's Nest; the order stays.
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'absence_relay', () => JSON.stringify(wire));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(wire), 'absence_relay');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * Sendet ein MLS-Welcome (RFC 9420 §12.4) verschlüsselt über den DataChannel
   * (380a). Ersetzt den alten Server-Relay `/mls/welcome-relay`: das Welcome ist
   * Inhalt (Group-Secrets), kein Adress-Handshake, und läuft darum direkt P2P
   * über die 1:1-Pair-Room zum neuen Gerät. Der DataChannel verschlüsselt es E2E.
   */
  async sendMlsWelcome(roomId: string, inner: MlsWelcomeInner): Promise<boolean> {
    // 2912w: group secrets never over the unverified ECDH line — the welcome
    // outbox (`addWelcomePending`) holds it until the Signal line stands.
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) {
      // 4354m: no line — MY Nest carries it, sealed end to end to that device's
      // key and signed by this one (no line is involved, so 2912w holds).
      await this.carryWelcomeForOwnNest(roomId, inner);
      return false;
    }
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(inner), 'mls_welcome');
      c.channel.send(encrypted);
      // 4354m: delivered directly — the Nest's copy of the order goes.
      void import('@/app/lib/mls/welcome-pending').then((m) => m.dropWelcomeOrder(this.peerForRoom(roomId) ?? '', inner)).catch(() => {});
      return true;
    } catch { return false; }
  }

  /**
   * 4354m: a waiting MLS welcome lives in its own outbox (`mls/welcome-pending.ts`),
   * which my Nest cannot read. So it also stands as ONE order in the travelling
   * pot (`mls/welcome-pending.ts` `parkWelcomeOrder`, family `relay`) whose carry is the welcome sealed
   * to the target device and signed by this device — the 2912w rule holds: the
   * group secrets go only end to end to that device's key, never over an
   * unverified line. Its receipt (the house took it) removes the order; the
   * outbox then drops the welcome (`welcomeGoneViaNest`).
   */
  private async carryWelcomeForOwnNest(roomId: string, inner: MlsWelcomeInner): Promise<void> {
    try {
      const target = this.peerForRoom(roomId);
      if (!target) return;
      const { getOwnNestCard, nestCardReady } = await import('@/app/lib/nest/nest-card');
      await nestCardReady(); // 4459g: the own card is read by the core
      if (!getOwnNestCard()) return;
      const m = await import('@/app/lib/mls/welcome-pending');
      const receipt = m.parkWelcomeOrder(target, inner);
      if (!receipt) return;
      const { attachCarry } = await import('@/app/lib/delivery-queue');
      const { nestForPeer } = await import('@/app/lib/nest/nest-mail-send');
      const { buildCarry } = await import('@/app/lib/nest/nest-carry-send');
      const carry = await buildCarry({ roomId, target, tag: 'mls_welcome', payload: JSON.stringify(inner), targetNest: nestForPeer(target) });
      if (carry) attachCarry(target, [receipt], carry);
    } catch (err) {
      console.warn('[P2P] Welcome ohne Nest-Paket', err);
    }
  }

  /** Sendet eine Aufgaben-Einladung verschlüsselt über den DataChannel (1108d) */
  /**
   * Sendet einen Kreis-Moment: Kopf (Metadaten) + Foto in 14-KB-Chunks nach der
   * Chat-Datei-Mechanik (Backpressure wie sendFile). Fail-closed wie Gruppen-
   * Pakete: über eine ungeprüfte Leitung geht kein Moment raus.
   */
  async sendMoment(
    room: SendRoom,
    moment: MomentWire & { photo?: string; video?: string; audio?: string },
    ob?: string | null,
    /**
     * 1490be: the small version of the medium and how big the original is. A
     * peer that reads the small form gets this instead of the original; any
     * other peer gets the original as before.
     */
    small?: { small: string; originalBytes: number; kind: MomentMediaKind } | null,
    /**
     * 4220i: the chunk to start at — an answer to an ask that names `from`
     * (the asker holds the chunks before it). Only for the original; the head
     * still announces the whole medium, so the asker can match it.
     */
    fromChunk = 0,
  ): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendMoment');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    // 4220bo: no ready line — the member's Nest may take the moment with its
    // original medium, up to its limit; a larger one waits as before.
    if (!this.isEncryptionReady(c)) {
      const media = moment.photo ?? moment.video ?? moment.audio ?? '';
      const comma = media.indexOf(',');
      const mediaBytes = media ? Math.floor(((media.length - comma - 1) * 3) / 4) : 0;
      const totalChunks = media ? Math.ceil(media.length / MOMENT_CHUNK_CHARS) : 0;
      const startFrame = async (): Promise<NestFrame> => {
        const { photo: _p, video: _v, audio: _a, ...wire } = moment;
        const start: MomentStartMessage = {
          _t: 'moment_start', momentId: moment.id, moment: wire, totalChunks, mediaKind: wireMomentKind(moment),
          ...(media ? { mediaBytes, sendId: genCallSignalNonce() } : {}),
          ...(ob ? { _ob: ob } : {}),
        };
        return { tag: 'moment_start', payload: await groupPacketJson(start, moment.groupId) };
      };
      return this.offerNestFrames(roomId, { msgIds: [], packetIds: ob ? [ob] : [] }, async () => {
        if (mediaBytes > NEST_MEDIA_MAX_BYTES) return null;
        const frames: NestFrame[] = [await startFrame()];
        for (let i = 0; i < totalChunks; i++) {
          const chunk: MomentChunkMessage = { _t: 'moment_chunk', momentId: moment.id, idx: i, data: media.slice(i * MOMENT_CHUNK_CHARS, (i + 1) * MOMENT_CHUNK_CHARS) };
          frames.push({ tag: 'moment_chunk', payload: JSON.stringify(chunk) });
        }
        return frames;
      }, async () => (media ? {
        first: await startFrame(),
        chunks: { tag: 'moment_chunk', base: { _t: 'moment_chunk', momentId: moment.id }, cut: 'text', unit: MOMENT_CHUNK_CHARS },
        blob: new Blob([media]),
      } : null));
    }
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const CHUNK_SIZE = MOMENT_CHUNK_CHARS; // 3005x: the receiver holds chunks to this
      const useSmall = !!small && c.peerMomentSmallCapable === true;
      const media = useSmall ? small!.small : (moment.photo ?? moment.video ?? moment.audio ?? '');
      const mediaKind: MomentMediaKind = useSmall ? small!.kind : wireMomentKind(moment);
      const totalChunks = media ? Math.ceil(media.length / CHUNK_SIZE) : 0;
      const { photo: _drop, video: _drop2, audio: _drop3, ...wire } = moment;
      // 1490af: size and transfer id ride on the head — the receiver decides
      // on them before a chunk arrives, and may stop this transfer by its id.
      const comma = media.indexOf(',');
      const mediaBytes = media ? Math.floor(((media.length - comma - 1) * 3) / 4) : 0;
      const sendId = media ? genCallSignalNonce() : '';
      const start: MomentStartMessage = {
        _t: 'moment_start', momentId: moment.id, moment: wire, totalChunks, mediaKind,
        ...(media ? { mediaBytes, sendId } : {}),
        ...(useSmall ? { mediaForm: 'small' as const, originalBytes: small!.originalBytes } : {}),
        ...(ob ? { _ob: ob } : {}),
      };
      const startEncrypted = await this.encryptForConn(c, await groupPacketJson(start, moment.groupId), 'moment_start');
      if (sendId) this.momentSends.set(sendId, roomId);
      c.channel.send(startEncrypted);
      // Momente gehören zum Kreis (11.8) — durch die gemeinsame Schleuse (894).
      const pass = enterTransferGate('kreis', 'send');
      try {
        const first = !useSmall && Number.isSafeInteger(fromChunk) && fromChunk > 0 && fromChunk < totalChunks ? fromChunk : 0;
        for (let i = first; i < totalChunks; i++) {
          // 1490af: the receiver held the medium — its chunks would only be dropped there.
          if (this.momentSendsHeld.has(sendId)) break;
          const data = media.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
          const chunk: MomentChunkMessage = { _t: 'moment_chunk', momentId: moment.id, idx: i, data };
          const chunkEncrypted = await this.encryptForConn(c, JSON.stringify(chunk), 'moment_chunk');
          await pass.bytes(chunkEncrypted.length);
          c.channel.send(chunkEncrypted);
          await this.awaitSendDrain(c);
        }
      } finally {
        pass.done();
        if (sendId) { this.momentSends.delete(sendId); this.momentSendsHeld.delete(sendId); }
      }
      return true;
    } catch (err) {
      console.error('[P2P] sendMoment FEHLER:', err);
      return false;
    }
  }

  /** Zieht einen Moment beim Empfänger zurück (nur der Autor wird akzeptiert). */
  async sendMomentRevoke(room: SendRoom, msg: MomentRevokeMessage, groupId?: string): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendMomentRevoke');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'moment_revoke', async () => await groupPacketJson(msg, groupId, { asFounder: !!msg.removedBy }));
    try {
      // 1673: ein Moderations-Paket trägt zusätzlich den Gründer-Beleg — damit
      // die Gründerin auch vom Ersatzgerät aus angenommen wird, wenn das Gerät
      // in ihrem Mitglieds-Eintrag abgemeldet ist.
      const encrypted = await this.encryptForConn(c, await groupPacketJson(msg, groupId, { asFounder: !!msg.removedBy }), 'moment_revoke');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet eine Herz-Reaktion auf einen Moment. */
  async sendMomentReact(room: SendRoom, msg: MomentReactMessage, groupId?: string): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendMomentReact');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'moment_react', async () => await groupPacketJson(msg, groupId));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, await groupPacketJson(msg, groupId), 'moment_react');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * Klingelt ein Gerät für einen Gruppen-Anruf an (live-only, keine Outbox).
   * Trägt den Namen des Rufenden und der Runde — darum fail-closed wie ein
   * 1:1-Anruf (454cn, 3207): auf einer ungeprüften Leitung geht es nicht raus,
   * der Aufrufer wiederholt im Klingel-Fenster und meldet am Ende das Scheitern.
   */
  async sendGroupCallRing(room: SendRoom, msg: GroupCallRingMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendGroupCallRing');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return false;
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'group_call_ring');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Beendet ein laufendes Gruppen-Anruf-Klingeln beim Empfänger. */
  async sendGroupCallCancel(room: SendRoom, msg: GroupCallCancelMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendGroupCallCancel');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'group_call_cancel');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * 5042: tells a group member's device that a group call runs (or ended).
   * Ids only, no name; fail-closed like the ring — on an unverified line it
   * does not go out, the next repeat tries again.
   */
  async sendGroupCallLive(room: SendRoom, msg: GroupCallLiveMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendGroupCallLive');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return false;
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'group_call_live');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet die Taschengeld-Einstellung an ein Kind-/Mit-Verwalter-Gerät. */
  async sendPocketMoneyConfig(room: SendRoom, msg: PocketMoneyConfigMessage & { _ob?: string }): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendPocketMoneyConfig');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    // 4350d: without a line it goes to the recipient's Nest; the order stays.
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'pocket_money_config', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'pocket_money_config');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * Sendet den geteilten Bereichs-Einschalt-Stand einer Gruppe (11.17). 4348d:
   * with its row (`group-area-switch`) and to the member's Nest while no line stands.
   */
  async sendGroupAreaConfig(room: SendRoom, msg: GroupAreaConfigMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendGroupAreaConfig');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'group_areas', async () => await groupPacketJson(msg, msg.config?.groupId));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, await groupPacketJson(msg, msg.config?.groupId), 'group_areas');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet einen Pinnwand-Eintrag (11.18) an ein Mitglieder-Gerät. */
  async sendPinboard(room: SendRoom, msg: PinboardMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendPinboard');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'pinboard_post', async () => await groupPacketJson(msg, msg.entry?.groupId));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, await groupPacketJson(msg, msg.entry?.groupId), 'pinboard_post');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet eine „Wer bringt was"-Liste (11.19) an ein Mitglieder-Gerät. */
  async sendBringList(room: SendRoom, msg: BringListMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendBringList');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'bring_list_post', async () => await groupPacketJson(msg, msg.list?.groupId));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, await groupPacketJson(msg, msg.list?.groupId), 'bring_list_post');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sends an „Essen" offer (0.1.107) to a member device — with the group actor proof, like „Wer bringt was". */
  async sendFoodOffer(room: SendRoom, msg: FoodOfferMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendFoodOffer');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'food_offer_post', async () => await groupPacketJson(msg, msg.offer?.groupId));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, await groupPacketJson(msg, msg.offer?.groupId), 'food_offer_post');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet die gemeinsame Einkaufsliste (5.62) an ein Haushalts-Mitglieder-Gerät. */
  async sendShoppingList(room: SendRoom, msg: ShoppingListMessage & { _ob?: string }): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendShoppingList');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    // 4350c: without a line it goes to the recipient's Nest; the order stays.
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'shopping_list_post', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'shopping_list_post');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet eine Abstimmung (11.21) an ein Mitglieder-Gerät. */
  async sendPoll(room: SendRoom, msg: PollMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendPoll');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'poll_post', async () => await groupPacketJson(msg, msg.poll?.groupId));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, await groupPacketJson(msg, msg.poll?.groupId), 'poll_post');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet einen Stundenplan (11.28) an ein Mitglieder-Gerät. */
  async sendTimetablePlan(room: SendRoom, msg: TimetablePlanMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendTimetablePlan');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'timetable_plan', async () => await groupPacketJson(msg, msg.plan?.groupId));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, await groupPacketJson(msg, msg.plan?.groupId), 'timetable_plan');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet ein Kosten-Item (11.22) an ein Mitglieder-Gerät. */
  async sendCostItem(room: SendRoom, msg: CostItemMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendCostItem');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'cost_item', async () => await groupPacketJson(msg, msg.item?.groupId));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, await groupPacketJson(msg, msg.item?.groupId), 'cost_item');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet ein Budget-Item (11.23) an ein Mitglieder-Gerät. */
  async sendBudgetItem(room: SendRoom, msg: BudgetItemMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendBudgetItem');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'budget_item', async () => await groupPacketJson(msg, msg.item?.groupId));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, await groupPacketJson(msg, msg.item?.groupId), 'budget_item');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet einen Anhang (11.20) chunked an ein Mitglieder-Gerät (Vorbild sendMoment). */
  async sendAttachment(room: SendRoom, att: { attachmentId: string; dataUrl: string; mime: string; groupId: string; scope?: 'group' | 'task'; senderDeviceId: string }, ob?: string | null): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendAttachment'); // 2943 (G MED 8)
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    // 4220bo: no ready line — the member's Nest may take it, up to its limit.
    if (!this.isEncryptionReady(c)) {
      const CHUNK_SIZE = 14_000;
      const media = att.dataUrl ?? '';
      const totalChunks = Math.ceil(media.length / CHUNK_SIZE);
      const startFrame = async (): Promise<NestFrame> => {
        const start: AttachmentStartMessage = { _t: 'attachment_start', senderDeviceId: att.senderDeviceId, attachmentId: att.attachmentId, mime: att.mime, groupId: att.groupId, scope: att.scope, totalChunks, ...(ob ? { _ob: ob } : {}) };
        return { tag: 'attachment_start', payload: att.scope === 'task' ? JSON.stringify(start) : await groupPacketJson(start, att.groupId) };
      };
      return this.offerNestFrames(roomId, { msgIds: [], packetIds: ob ? [ob] : [] }, async () => {
        if (!media || media.length * 3 / 4 > NEST_MEDIA_MAX_BYTES) return null;
        const frames: NestFrame[] = [await startFrame()];
        for (let i = 0; i < totalChunks; i++) {
          const chunk: AttachmentChunkMessage = { _t: 'attachment_chunk', attachmentId: att.attachmentId, idx: i, data: media.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE) };
          frames.push({ tag: 'attachment_chunk', payload: JSON.stringify(chunk) });
        }
        return frames;
      }, async () => (media ? {
        first: await startFrame(),
        chunks: { tag: 'attachment_chunk', base: { _t: 'attachment_chunk', attachmentId: att.attachmentId }, cut: 'text', unit: CHUNK_SIZE },
        blob: new Blob([media]),
      } : null));
    }
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const CHUNK_SIZE = 14_000;
      const media = att.dataUrl ?? '';
      const totalChunks = media ? Math.ceil(media.length / CHUNK_SIZE) : 0;
      if (totalChunks <= 0) return false;
      const start: AttachmentStartMessage = { _t: 'attachment_start', senderDeviceId: att.senderDeviceId, attachmentId: att.attachmentId, mime: att.mime, groupId: att.groupId, scope: att.scope, totalChunks, ...(ob ? { _ob: ob } : {}) };
      // 1477: Der Anhang gehört einer Gruppe (`scope !== 'task'`) — dann trägt er
      // den Konto-Beleg wie jedes andere Gruppen-Paket. Beim Aufgaben-Anhang ist
      // `groupId` die AUFGABEN-Kennung, dort gibt es keine Gruppe zu belegen.
      const startJson = att.scope === 'task'
        ? JSON.stringify(start)
        : await groupPacketJson(start, att.groupId);
      c.channel.send(await this.encryptForConn(c, startJson, 'attachment_start'));
      // Kreis-Anhänge (11.20) — durch die gemeinsame Schleuse (894).
      const pass = enterTransferGate('kreis', 'send');
      try {
        for (let i = 0; i < totalChunks; i++) {
          const data = media.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
          const chunk: AttachmentChunkMessage = { _t: 'attachment_chunk', attachmentId: att.attachmentId, idx: i, data };
          const chunkEncrypted = await this.encryptForConn(c, JSON.stringify(chunk), 'attachment_chunk');
          await pass.bytes(chunkEncrypted.length);
          c.channel.send(chunkEncrypted);
          await this.awaitSendDrain(c);
        }
      } finally {
        pass.done();
      }
      return true;
    } catch { return false; }
  }

  /** Sendet eine Taschengeld-Buchung (Ausgabe/Quittung). */
  async sendPocketMoneyEntry(room: SendRoom, msg: PocketMoneyEntryMessage & { _ob?: string }): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendPocketMoneyEntry');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    // 4350d: without a line it goes to the recipient's Nest; the order stays.
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'pocket_money_entry', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'pocket_money_entry');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet einen Familien-Belohnungs-Punkt (Verwalter → Kind + Mit-Verwalter, 11.24). */
  async sendFamilyReward(roomId: string, msg: FamilyRewardMessage): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'family_reward', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'family_reward');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet einen Taschengeld-Wunsch / eine Bargeld-Anfrage bzw. deren Auflösung. */
  async sendPocketMoneyRequest(room: SendRoom, msg: PocketMoneyRequestMessage & { _ob?: string }): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendPocketMoneyRequest');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    // 4350d: without a line it goes to the recipient's Nest; the order stays.
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'pocket_money_request', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'pocket_money_request');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Teilt einem Kind-Gerät seine Familien-Runde mit (Momente-Publikum). */
  async sendFamilyRound(room: SendRoom, msg: FamilyRoundMessage & { _ob?: string }): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendFamilyRound');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    // 4350e: without a line it goes to the recipient's Nest; the order stays.
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'family_round', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'family_round');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Verteilt den eigenen Gruppen-Call-Sender-Key P2P an einen Teilnehmer. */
  async sendGroupCallKey(roomId: string, msg: GroupCallKeyMessage): Promise<boolean> {
    // 2912w: the call E2EE key never over the unverified ECDH line; the caller
    // retries (`sendGroupCallKeyWithRetry`) until the Signal line stands.
    if (await this.chatFailClosed(roomId)) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'group_call_key');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet einen Kommentar zu einem Moment. */
  async sendMomentComment(room: SendRoom, msg: MomentCommentMessage, groupId?: string): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendMomentComment');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'moment_comment', async () => await groupPacketJson(msg, groupId));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, await groupPacketJson(msg, groupId), 'moment_comment');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  async sendTaskInvite(room: SendRoom, msg: TaskInviteMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendTaskInvite');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'task_invite', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'task_invite');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet einen Aufgaben-Status-Wechsel eines Mitglieds (1108d) */
  async sendTaskStatusUpdate(roomId: string, msg: TaskStatusUpdateMessage): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'task_status_update', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'task_status_update');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet eine Listen-Einladung verschlüsselt über den DataChannel (1108d) */
  async sendTaskListInvite(room: SendRoom, msg: TaskListInviteMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendTaskListInvite');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'task_list_invite', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'task_list_invite');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet einen Status-Wechsel eines Listen-Items (1108d) */
  async sendTaskListItemStatus(roomId: string, msg: TaskListItemStatusMessage): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'task_list_item_status', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'task_list_item_status');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet den Rückzug einer geteilten Liste (Ersteller hat gelöscht / Mitglied entfernt, 817b) */
  async sendTaskListInviteRevoke(room: SendRoom, msg: TaskListInviteRevokeMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendTaskListInviteRevoke');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'task_list_invite_revoke', () => JSON.stringify(msg));
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'task_list_invite_revoke');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet den Rückzug einer geteilten Aufgabe (Sender hat gelöscht) */
  async sendTaskInviteRevoke(room: SendRoom, msg: TaskInviteRevokeMessage): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendTaskInviteRevoke');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'task_invite_revoke', () => JSON.stringify(msg));
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'task_invite_revoke');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet den Austritt eines Mitglieds aus einer geteilten Aufgabe (Empfänger hat gelöscht) */
  async sendTaskInviteDecline(roomId: string, msg: TaskInviteDeclineMessage): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'task_invite_decline', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'task_invite_decline');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet die Erledigungs-Meldung eines Mitglieds auf einer Freigabe-Aufgabe (5.60) */
  async sendTaskApprovalReport(roomId: string, msg: TaskApprovalReportMessage): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'task_approval_report', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'task_approval_report');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet die Urheber-Entscheidung über eine gemeldete Erledigung (5.60) */
  async sendTaskApprovalDecision(roomId: string, msg: TaskApprovalDecisionMessage): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'task_approval_decision', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'task_approval_decision');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet ein RoomTask-Upsert verschlüsselt über den DataChannel (1158a) */
  async sendRoomTaskUpsert(room: SendRoom, msg: RoomTaskUpsertMessage & { _ob?: string }): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendRoomTaskUpsert');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    // 4350b: without a line it goes to the recipient's Nest; the order stays.
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'room_task_upsert', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'room_task_upsert');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet ein RoomTask-Remove verschlüsselt über den DataChannel (1158a) */
  async sendRoomTaskRemove(room: SendRoom, msg: RoomTaskRemoveMessage & { _ob?: string }): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendRoomTaskRemove');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    // 4350b: without a line it goes to the recipient's Nest; the order stays.
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'room_task_remove', () => JSON.stringify(msg));
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'room_task_remove');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet einen RoomTask-Kommentar verschlüsselt über den DataChannel (1158a) */
  async sendRoomTaskComment(room: SendRoom, msg: RoomTaskCommentMessage & { _ob?: string }): Promise<boolean> {
    const roomId = this.ausweis(room, 'sendRoomTaskComment');
    if (roomId === null) return false;
    const c = this.conns.get(roomId);
    // 4350b: without a line it goes to the recipient's Nest; the order stays.
    if (!this.isEncryptionReady(c)) return this.offerNest(roomId, 'room_task_comment', () => JSON.stringify(msg));
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'room_task_comment');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * Sendet ein Anruf-Signal Ende-zu-Ende versiegelt über ZWEI Wege (448bs):
   *   1. den direkten verschlüsselten DataChannel (schnell, wenn die Leitung lebt),
   *   2. den server-vermittelten Notweg-Relay über den Pair-Room-WS.
   *
   * Warum beides: Das Anruf-Aufbau-Signal (offer/answer/ice) ritt bisher NUR auf
   * dem Chat-DataChannel. Friert Android die Hintergrund-WebView ein, meldet der
   * Kanal sekundenlang „offen", ist aber tot — das Annehmen-Signal kam beim
   * Anrufer nie an, der Anruf verschwand (448au/ay/bd). Der Notweg reicht dasselbe,
   * mit der Pair-Session VERSIEGELTE Paket zusätzlich über den Server; der Server
   * leitet nur den unlesbaren Block weiter und sieht NIE Klartext-SDP/ICE. Das
   * Gespräch selbst bleibt direktes P2P. Der Empfänger dedupliziert über den Nonce,
   * sodass der Doppelgänger genau einmal verarbeitet wird.
   */
  async sendCallSignal(roomId: string, signal: CallSignal): Promise<boolean> {
    // 4881: a decline goes again a few times (same nonce); a new call on the room ends that.
    if (signal.action === 'offer') this.declineEcho.stop(roomId);
    else if (!signal.nonce && isDeclineSignal(signal)) {
      signal.nonce = genCallSignalNonce();
      this.declineEcho.start(roomId, signal);
    }
    const c = this.conns.get(roomId);
    if (!c) { this.noteCallSendHeld(roomId, signal, 'keine Leitung'); return false; }
    if (!signal.nonce) signal.nonce = genCallSignalNonce();
    // Anruf-Schnellstart: fehlt die In-Memory-Session noch (frische Conn, WebRTC
    // lief nie), die persistierte Session nachladen, statt das Signal zu blocken.
    if (!c.signalSession) await this.ensureSignalSessionLoaded(c);
    // 4931g: the way is the core's (`sendWay`) — the proven session, never the ECDH line.
    const way = callGate<'signal' | 'ecdh' | 'none'>('sendWay', { session: !!c.signalSession, key: !!c.sessionKey });
    const transport: 'signal' | 'ecdh' | null = way === 'none' ? null : way;
    if (!transport) {
      console.warn('[P2P] sendCallSignal BLOCKED — keine Pair-Session:', signal.action);
      this.noteCallSendHeld(roomId, signal, 'keine Sitzung');
      return false;
    }
    // 454cn — fail-closed für ALLE Konten: NIEMALS ein Anruf über die ungeprüfte
    // ECDH-Leitung (server-vermittelter Schlüssel, kein ID-Beweis). Lieber kein
    // Anruf als ein mithörbarer. Greift ausgehend hier, eingehend in
    // dispatchCallSignal. Im Normalfall steht die geprüfte Signal-Linie via 454k
    // ab Sekunde 1 — darum gibt es auch keine Sicherheits-Anzeige mehr (454cm).
    if (transport === 'ecdh') {
      console.warn('[P2P] sendCallSignal BLOCKED — ungeprüfte ECDH-Leitung (454cn, fail-closed):', signal.action);
      this.noteCallSendHeld(roomId, signal, 'ungeprüfte Leitung');
      return false;
    }

    // Einmal versiegeln, denselben Block über beide Wege schicken — gleiche Bytes,
    // damit der Empfänger ein Doppel sauber erkennt und der Krypto-Ratchet pro
    // Signal nur einen Schritt macht.
    let sealed: string;
    try {
      console.log('[P2P] sendCallSignal:', signal.action, 'callType:', signal.callType, 'sdp:', signal.sdp ? `${signal.sdp.length} chars` : 'none');
      // Text-Format (Card 0.70): derselbe Block geht auch über den Server-Notweg.
      // N2 P2P step: the signal's text is written by the core (`p2p-signal.ts`).
      sealed = await this.encryptForRelay(c, callSignalText(signal), 'call');
    } catch (err) {
      console.error('[P2P] sendCallSignal Versiegeln FEHLER:', err);
      this.noteCallSendHeld(roomId, signal, `Versiegeln: ${err instanceof Error ? err.message.slice(0, 40) : 'Fehler'}`);
      return false;
    }

    // Notweg: versiegelt über den Pair-Room-WS relayen. Greift auch, wenn der
    // DataChannel gar nicht (mehr) offen ist — die Session lebt im Conn weiter.
    let relayed = false;
    if (this.mux.isRoomJoined(c.roomId)) {
      relayed = this.mux.sendToRoom(c.roomId, relayFrame('call_relay', sealed));
    }

    // Direkter Weg: über den DataChannel, wenn er offen ist.
    let direct = false;
    if (this.isEncryptionReady(c)) {
      try { c.channel.send(sealed); direct = true; }
      catch (err) { console.error('[P2P] sendCallSignal DataChannel FEHLER:', err); }
    }

    // 538x: Erfolg, sobald MINDESTENS EIN Weg das Signal rausgegeben hat — nicht
    // nur der DataChannel. Cross-Netz (verschiedene Netze, NAT/Firewall) kommt der
    // direkte Kanal oft gar nicht zustande; dann trägt allein der Notweg-Relay. Gab
    // sendCallSignal hier trotz erfolgreichem Relay `false` zurück, hielt die
    // CallManager-Warteschlange (flushOutgoing) am Offer/Answer fest und sendete die
    // dahinter eingereihten ICE-Kandidaten NIE → der Anruf klingelte, aber die
    // Medienverbindung kam nie zustande ("klingelt, aber keine Verbindung/kein Ton",
    // Aras 538). Doppel-Zustellung über beide Wege fängt der Nonce-Dedup beim
    // Empfänger ab (isNewCallSignal), die Reihenfolge bleibt erhalten.
    // 3721: without the relay only the data channel carries it — the one that can
    // stand „open" while dead (448au/ay). Said in the call trail; none at all as well.
    const done = callGate<{ ok: boolean; held: string | null }>('sendDone', { relayed, direct });
    if (done.held !== null) this.noteCallSendHeld(roomId, signal, done.held);
    return done.ok;
  }

  private callSendNotes = new Map<string, number>();

  /** 3721: why a call signal did not leave on the relay — once per room, action and reason in 10 s. */
  private noteCallSendHeld(roomId: string, signal: CallSignal, why: string): void {
    const key = JSON.parse(callGate<string>('heldKey', { room: roomId, action: signal.action, why })) as string;
    const now = Date.now();
    const held = callGate<{ note: boolean; evict?: boolean }>('held', { now, last: this.callSendNotes.get(key) ?? null, size: this.callSendNotes.size, known: this.callSendNotes.has(key) });
    if (!held.note) return;
    this.callSendNotes.set(key, now);
    if (held.evict) this.callSendNotes.delete(this.callSendNotes.keys().next().value as string);
    logCallDiag('Anruf-Signal nicht über den Notweg', `${signal.action}: ${why} an=${diagShortId(this.peerForRoom(roomId) ?? '')}`);
  }

  /**
   * 448bs: Anruf-Signal-Dedup. Liefert true, wenn der Nonce NEU ist (verarbeiten),
   * false bei einem bereits gesehenen Doppelgänger (verwerfen) — deckt direkter
   * DataChannel, Notweg-Relay und Sende-Wiederholungen gemeinsam ab.
   */
  private noteCallFrameOpened(roomId: string, raw: unknown): void {
    const kept = callGate<{ tail: string; shift: boolean } | null>('opened', { raw: typeof raw === 'string' ? raw : null, count: this.openedCallFrames.get(roomId)?.length ?? 0 });
    if (!kept) return;
    let opened = this.openedCallFrames.get(roomId);
    if (!opened) { opened = []; this.openedCallFrames.set(roomId, opened); }
    opened.push(JSON.parse(kept.tail) as string);
    if (kept.shift) opened.shift();
  }

  /**
   * 3721: a sealed call frame from the relay did not open. Its data-channel twin
   * may still be opening (one session, one frame at a time) — looked at once
   * more after a moment; still unopened, the signal is lost here, said in the
   * call trail with why. Before, the catch was silent: a caller kept ringing
   * while the callee had long accepted, and nothing named the hop.
   */
  private noteCallFrameUnopened(c: Conn, raw: string, err: unknown): void {
    const isError = err instanceof Error;
    const u = callGate<{ tail: string; why: string; waitMs: number }>('unopened', {
      raw, isError, name: isError ? err.name : null, message: isError ? err.message : null, text: isError ? null : String(err),
    });
    const tail = JSON.parse(u.tail) as string;
    const why = JSON.parse(u.why) as string;
    setTimeout(() => {
      if (this.openedCallFrames.get(c.roomId)?.includes(tail)) return;
      const n = (this.unopenedCallFrames.get(c.roomId) ?? 0) + 1;
      this.unopenedCallFrames.set(c.roomId, n);
      // The first three in full, then every tenth — a broken session loses all of them (the core's `unopenedLog`).
      if (!callGate<boolean>('unopenedLog', { n })) return;
      logCallDiag('Anruf-Signal nicht entsiegelt (Notweg)',
        `${why} von=${diagShortId(this.peerForRoom(c.roomId) ?? '')} ×${n}`);
    }, u.waitMs);
  }

  /** 448bs: the seen nonces of a room, as the core's plan says (`inbound`: add, the oldest giving way). */
  private burnCallNonce(roomId: string, nonce: string, evict: boolean): void {
    let seen = this.seenCallNonces.get(roomId);
    if (!seen) { seen = new Set(); this.seenCallNonces.set(roomId, seen); }
    seen.add(nonce);
    if (evict) seen.delete(seen.values().next().value as string);
  }


  /**
   * 454g/454cn — Eingehendes Anruf-Signal an den Handler geben, mit fail-closed.
   * KEIN Konto nimmt einen Anruf über die ungeprüfte ECDH-Leitung entgegen
   * (454cn: gilt jetzt für ALLE Konten, nicht mehr nur Kind): Trifft das Anruf-
   * ERÖFFNENDE Signal (offer) ein, bevor die geprüfte Signal-Sitzung steht, wird
   * es verworfen — kein Klingeln, kein Banner, keine Annahme. Eine Warn-/Sicher-
   * heits-Anzeige für „durchgelassene, aber ungeprüfte" Anrufe gibt es nicht mehr
   * (Aras 454cm: keine Sicherheits-Anzeige). Folge-Signale (answer/ice/hangup)
   * eines bereits laufenden Anrufs tragen dann ohnehin die Signal-Sitzung.
   * Einziger Dispatch-Pfad — gilt für direkten DataChannel UND Notweg-Relay.
   */
  private dispatchCallSignal(c: Conn, signal: CallSignal): void {
    // 454ar: Einheitliches Empfänger-Gate — ein blockierter, unbekannter oder
    // (beim Kind) nicht-mehr-freigegebener Anrufer wird hier sofort verworfen,
    // genau wie eingehende Nachrichten. Kein Klingeln, kein Banner.
    // Greift für BEIDE SIGNAL-Wege (direkter DataChannel + Notweg-Relay), weil
    // dies der einzige Dispatch-Pfad ist. Sender-ID aus der Pair-Room `id1:id2`.
    //
    // 1654 BERICHTIGT: Hier stand zusätzlich „kein Wecken". Das war zu breit —
    // GEWECKT wird vor diesem Dispatch, und zwar über den Push-Vermittler
    // (`POST /push/call`): der weckt das Gerät, bevor je ein Signal ankommt, also
    // bevor diese Zeile läuft. Gemessen (Tester 1652c/1654d) erreichte ein
    // Unbeteiligter im Browser darüber die volle Anruf-Meldung. Das Wecken gatet
    // darum an seiner eigenen Stelle, aus derselben Quelle: die native Hülle seit
    // 550q, der Service Worker seit 1654 (native-call-gate.ts →
    // `computeCallContactsPayload`). Diese Zeile hier deckt die SIGNALE ab, nicht
    // den Weckruf davor.
    // 4931g: the order — the calls rule, the unproven offer, the dedupe — is the
    // core's (`inbound`); here are read the facts it asks for.
    const f: Record<string, unknown> = {};
    let me: string | null = null;
    try { me = ownIdentityForRoom(c.roomId)?.deviceId ?? null; } catch { f.threw = true; }
    let plan: { v?: 'drop' | 'unproven' | 'twin' | 'deliver'; need?: string[]; peer?: string; add?: boolean; evict?: boolean; stopEcho?: boolean } = {};
    for (let round = 0; round < 4; round++) {
      plan = callGate<typeof plan>('inbound', {
        room: c.roomId, me, action: signal.action, session: !!c.signalSession, nonce: signal.nonce ?? null, restart: !!signal.restart, f,
      });
      if (plan.v) break;
      for (const name of plan.need ?? []) {
        if (name === 'dropFrom') {
          // defensive — bei Fehler weiter, nicht versehentlich blockieren
          try { f.dropFrom = shouldDropIncomingFrom(plan.peer ?? '', me); } catch { f.threw = true; }
        } else if (name === 'seen') f.seen = this.seenCallNonces.get(c.roomId)?.has(signal.nonce ?? '') ?? false;
        else if (name === 'size') f.size = this.seenCallNonces.get(c.roomId)?.size ?? 0;
      }
    }
    if (plan.v === 'drop') {
      console.warn('[P2P] eingehender Anruf verworfen — nicht erlaubter Kontakt (454ar)');
      return;
    }
    if (plan.v === 'unproven') {
      // 666d: fail-closed — Offer auf noch ungeprüfter ECDH-Leitung verwerfen, ABER
      // den Nonce NICHT als gesehen markieren. Der Anrufer wiederholt das Offer alle
      // 2s mit demselben Nonce (538af). Würde es hier gebrannt, verwürfe isNewCallSignal
      // jede Wiederholung — auch die, die nach der ID-Handshake-Konvergenz ankommt —
      // und der Anruf käme nie durch (Annehmen am gesperrten Handy, 666). Beim nächsten
      // Resend erneut prüfen; sobald die Signal-Sitzung steht, wird zugestellt.
      console.warn('[P2P] eingehender Anruf verworfen — ungeprüfte ECDH-Leitung (454cn, fail-closed)');
      logDiag('connection', 'call offer verworfen (ECDH, wartet auf Session)', `room=${diagShortId(c.roomId)}`);
      return;
    }
    // 448bs/666d: Anruf-Signal-Dedup ERST nach dem fail-closed-Gate — nur tatsächlich
    // zugestellte Signale brennen ihren Nonce. Deckt beide Transporte (direkter
    // DataChannel + Notweg-Relay) gemeinsam ab, da dies der einzige Dispatch-Pfad ist.
    if (plan.v !== 'deliver') return;
    if (plan.add && signal.nonce) this.burnCallNonce(c.roomId, signal.nonce, !!plan.evict);
    // 4881: a new call from the peer — our copies of an earlier decline stop.
    if (plan.stopEcho) this.declineEcho.stop(c.roomId);
    this.callSignalCb?.(c.roomId, signal);
  }

  // ── Gruppen-Fanout (1188) ──────────────────────────────────────────────────

  /**
   * Sendet eine Text-Nachricht an alle Mitglieder einer Gruppe. Fanout pro
   * Mitglied über die jeweilige 1:1-Pair-Room — jede Verbindung läuft mit
   * eigener Olm-Sitzung (sonst ECDH), also volles E2E pro Empfänger. Liefert
   * pro Mitglied einen Status-Eintrag zurück (geliefert / pending).
   */
  async sendGroupText(args: {
    groupId: string;
    msgId: string;
    text: string;
    senderDeviceId: string;
    senderName: ShareableName;
    perMemberRoomIds: Array<{ deviceId: string; room: SendRoom }>;
    groupMeta?: GroupWireMeta;
    members?: Array<{ deviceId: string; displayName: ShareableName; avatar?: string; role?: 'owner' | 'admin' | 'member' }>;
    /** When the text was FIRST sent — goes out as `at` (see {@link send}); resends pass the original. */
    sentAt?: number;
    /** 3382y: the quote of a reply (`reply-quote.ts`). */
    re?: WireReply;
  }): Promise<Array<{ deviceId: string; delivered: boolean }>> {
    const results: Array<{ deviceId: string; delivered: boolean }> = [];
    const payload = await groupPacketJson({
      _t: 'group_msg',
      id: args.msgId,
      groupId: args.groupId,
      text: args.text,
      kind: 'text',
      senderDeviceId: args.senderDeviceId,
      senderName: args.senderName,
      groupMeta: args.groupMeta,
      members: args.members,
      ...(readSentAt(args.sentAt) !== null ? { at: args.sentAt } : {}),
      ...(args.re ? { re: args.re } : {}),
    }, args.groupId);
    for (const target of args.perMemberRoomIds) {
      const roomId = this.ausweis(target.room, 'sendGroupText');
      if (roomId === null) {
        results.push({ deviceId: target.deviceId, delivered: false });
        continue;
      }
      const c = this.conns.get(roomId);
      // 664: gleiche Strenge wie der 1:1-send (chatFailClosed) — kein
      // Gruppen-Inhalt ueber die ungepruefte ECDH-Leitung (the old 'changed'
      // safety-number case is gone with safety-number.ts, 4.46). delivered:false legt der Aufrufer pro Ziel-Room in
      // die Pending-Queue; der Signal-Konvergenz-/Reconnect-Flush reicht nach.
      // 2943: a member I blocked gets no group packet either (card 4.60) — the
      // same lock as the 1:1 paths (`isBlockedRoom`).
      if (this.isBlockedRoom(roomId)) {
        results.push({ deviceId: target.deviceId, delivered: false });
        continue;
      }
      // 4220az: no ready line — the member's Nest may take it (`offerNest`).
      if (!this.isEncryptionReady(c)) {
        results.push({ deviceId: target.deviceId, delivered: await this.offerNest(roomId, 'untagged:group-message', () => payload) });
        continue;
      }
      if (await this.chatFailClosed(roomId)) {
        results.push({ deviceId: target.deviceId, delivered: false });
        continue;
      }
      try {
        const encrypted = await this.encryptForConn(c, payload, 'untagged:group-message');
        c.channel.send(encrypted);
        // 1758: auf die Quittung DIESES Mitglieds warten, wie beim 1:1-Text.
        // `readyState: open` beweist nicht, dass die Gegenseite etwas bekommt —
        // ein eingefrorenes Android lässt den Kanal sekundenlang offen aussehen.
        // Nur gegenüber einer Gegenseite, die Kreis-Inhalte quittiert; eine
        // ältere würde sonst bei jeder Kreis-Nachricht grundlos geweckt.
        if (this.peerSupportsGroupAck(roomId)) this.armDeliveryAck(roomId, args.msgId);
        results.push({ deviceId: target.deviceId, delivered: true });
      } catch {
        results.push({ deviceId: target.deviceId, delivered: false });
      }
    }
    return results;
  }

  /**
   * Sendet eine Datei in Chunks an alle Mitglieder einer Gruppe (gleicher
   * Chunk-Mechanismus wie `sendFile`, aber pro Chunk mit `groupId`-Tag).
   */
  async sendGroupFile(args: {
    groupId: string;
    msgId: string;
    fileData: Blob | string;
    fileName: string;
    fileMime: string;
    senderDeviceId: string;
    senderName: ShareableName;
    perMemberRoomIds: Array<{ deviceId: string; room: SendRoom }>;
    groupMeta?: GroupWireMeta;
    members?: Array<{ deviceId: string; displayName: ShareableName; avatar?: string; role?: 'owner' | 'admin' | 'member' }>;
    /** When the file was FIRST sent — `at` on `group_file_start` only (see {@link sendFile}). */
    sentAt?: number;
  }): Promise<Array<{ deviceId: string; delivered: boolean }>> {
    const results: Array<{ deviceId: string; delivered: boolean }> = [];
    // Einmal zum Blob, dann für JEDES Mitglied stückweise gelesen — die Datei
    // liegt nie am Stück im Speicher, auch nicht bei zwanzig Empfängern.
    const blob = typeof args.fileData === 'string'
      ? base64StringToBlob(args.fileData, args.fileMime)
      : args.fileData;
    const totalChunks = chunkCountForSize(blob.size);
    for (const target of args.perMemberRoomIds) {
      const roomId = this.ausweis(target.room, 'sendGroupFile');
      if (roomId === null) {
        results.push({ deviceId: target.deviceId, delivered: false });
        continue;
      }
      // 2943 (I MED 4): this member refused this file for good.
      if (this.isFileRefused(roomId, args.msgId)) {
        results.push({ deviceId: target.deviceId, delivered: false });
        continue;
      }
      const c = this.conns.get(roomId);
      // 664: fail-closed wie beim 1:1-sendFile — keine ungepruefte Leitung.
      // 2943: a member I blocked gets no group packet either (card 4.60) — the
      // same lock as the 1:1 paths (`isBlockedRoom`).
      if (this.isBlockedRoom(roomId)) {
        results.push({ deviceId: target.deviceId, delivered: false });
        continue;
      }
      // 4220bo: no ready line — the member's Nest may take it, up to its limit.
      if (!this.isEncryptionReady(c)) {
        const groupMeta = () => groupPacketJson({
          _t: 'group_file_start', chunkId: args.msgId, groupId: args.groupId, fileName: args.fileName, fileMime: args.fileMime,
          totalChunks, size: blob.size, senderDeviceId: args.senderDeviceId, senderName: args.senderName,
          groupMeta: args.groupMeta, members: args.members,
          ...(readSentAt(args.sentAt) !== null ? { at: args.sentAt } : {}),
        }, args.groupId);
        results.push({ deviceId: target.deviceId, delivered: await this.offerNestFrames(roomId, { msgIds: [args.msgId], packetIds: [] }, () =>
          this.nestFileFrames(blob, 'file:group', groupMeta, (idx, data) => JSON.stringify({ _t: 'group_file_chunk', chunkId: args.msgId, groupId: args.groupId, idx, data })),
        async () => ({
          first: { tag: 'file:group', payload: await groupMeta() },
          chunks: { tag: 'file:group', base: { _t: 'group_file_chunk', chunkId: args.msgId, groupId: args.groupId }, cut: 'b64', unit: WIRE_CHUNK_RAW },
          blob,
        })) });
        continue;
      }
      if (await this.chatFailClosed(roomId)) {
        results.push({ deviceId: target.deviceId, delivered: false });
        continue;
      }
      try {
        const meta = await groupPacketJson({
          _t: 'group_file_start',
          chunkId: args.msgId,
          groupId: args.groupId,
          fileName: args.fileName,
          fileMime: args.fileMime,
          totalChunks,
          size: blob.size,
          senderDeviceId: args.senderDeviceId,
          senderName: args.senderName,
          groupMeta: args.groupMeta,
          members: args.members,
          ...(readSentAt(args.sentAt) !== null ? { at: args.sentAt } : {}),
        }, args.groupId);
        const metaEncrypted = await this.encryptForConn(c, meta, 'file:group');
        c.channel.send(metaEncrypted);
        const fromIdx = await this.awaitResumePoint(roomId, args.msgId, blob.size);
        if (fromIdx < 0) { // 2943 (I MED 4): refused by the receiver
          results.push({ deviceId: target.deviceId, delivered: false });
          continue;
        }
        await this.streamFileChunks(c, blob, totalChunks, fromIdx, 'file:group', (idx, data) =>
          JSON.stringify({
            _t: 'group_file_chunk',
            chunkId: args.msgId,
            groupId: args.groupId,
            idx,
            data,
          }),
          'kreis',
        );
        // 1758: wie beim Kreis-Text, nur mit der laengeren Datei-Frist.
        if (this.peerSupportsGroupAck(roomId)) {
          this.armDeliveryAck(roomId, args.msgId, FILE_DELIVERY_ACK_TIMEOUT_MS);
        }
        results.push({ deviceId: target.deviceId, delivered: true });
      } catch {
        results.push({ deviceId: target.deviceId, delivered: false });
      }
    }
    return results;
  }

  /**
   * Sendet ein Gruppen-Lifecycle-Event (Mitglied-Hinzu/-Entf, Meta-Update,
   * Austritt) an alle adressierten Mitglieder über die jeweilige Pair-Room.
   */
  async sendGroupEvent(args: {
    evt: P2PGroupEvent;
    perMemberRoomIds: Array<{ deviceId: string; room: SendRoom }>;
  }): Promise<Array<{ deviceId: string; delivered: boolean }>> {
    const results: Array<{ deviceId: string; delivered: boolean }> = [];
    const payload = await groupPacketJson(args.evt, args.evt.groupId);
    for (const target of args.perMemberRoomIds) {
      const roomId = this.ausweis(target.room, 'sendGroupEvent');
      if (roomId === null) {
        results.push({ deviceId: target.deviceId, delivered: false });
        continue;
      }
      const c = this.conns.get(roomId);
      // 664: fail-closed — Lifecycle-Events (Namen, Mitgliederlisten) gehen
      // ebenfalls nicht ueber die ungepruefte Leitung. Der Aufrufer wertet die
      // delivered-Ergebnisse aus und legt nicht zugestellte Events in die
      // Event-Outbox (group-event-pending) — der Reconnect-Flush reicht nach.
      // 2943: a member I blocked gets no group packet either (card 4.60) — the
      // same lock as the 1:1 paths (`isBlockedRoom`).
      if (this.isBlockedRoom(roomId)) {
        results.push({ deviceId: target.deviceId, delivered: false });
        continue;
      }
      // 4220az: no ready line — the member's Nest may take it (`offerNest`).
      if (!this.isEncryptionReady(c)) {
        results.push({ deviceId: target.deviceId, delivered: await this.offerNest(roomId, 'group_event', () => payload) });
        continue;
      }
      if (await this.chatFailClosed(roomId)) {
        results.push({ deviceId: target.deviceId, delivered: false });
        continue;
      }
      try {
        const encrypted = await this.encryptForConn(c, payload, 'group_event');
        c.channel.send(encrypted);
        results.push({ deviceId: target.deviceId, delivered: true });
      } catch {
        results.push({ deviceId: target.deviceId, delivered: false });
      }
    }
    return results;
  }

  /**
   * 1197: Habe ich diesen Peer gesperrt? DIE eine Frage für alles, was von MIR
   * zu IHM geht — Profil, Bild-Segmente, Geräte-Liste.
   *
   * Wer sperrt, hat entschieden, wohin seine Daten nicht mehr gehen. Das Sperren
   * entfernt den Kontakt aber NICHT aus `aregoland_contacts` (es ist eine eigene
   * Liste), und die Verteiler filtern nur gegen die Kontaktliste — ohne diesen
   * Riegel liefen Name, Bild und Status-Text also weiter zum Gesperrten.
   *
   * Der Riegel sitzt hier unten am Sende-Weg und nicht an den drei Verteilern
   * darüber (S12): so fällt er auch für den nächsten Verteiler an, den jemand
   * anlegt, ohne an das Sperren zu denken.
   *
   * Für den Gesperrten sieht das aus wie „der Andere hat halt nichts geändert" —
   * die meisten ändern ihr Profil selten. Was schon bei ihm liegt, bleibt bei
   * ihm: kein Fern-Löschbefehl, dieselbe Linie wie beim Haus.
   */
  private isBlockedRoom(roomId: string): boolean {
    try {
      if (!roomId.includes(':')) return false;
      const me = ownIdentityForRoom(roomId)?.deviceId;
      if (!me) return false;
      const peerId = roomId.split(':').find(p => p !== me);
      return !!peerId && isBlocked(peerId);
    } catch {
      return false;
    }
  }

  /** Sendet die eigenen geteilten Profildaten an einen Kontakt (Aufgabe 63a) */
  async sendProfileShare(roomId: string, msg: ProfileShareMessage): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return false;
    if (this.isBlockedRoom(roomId)) return false;
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'profile_share');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /** Sendet die eigene Konto-Geräte-Liste an einen Kontakt (Aufgabe 506, Phase 2). */
  async sendDeviceRoster(roomId: string, msg: DeviceRosterMessage): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return false;
    if (this.isBlockedRoom(roomId)) return false;
    if (await this.chatFailClosed(roomId)) return false;
    try {
      const encrypted = await this.encryptForConn(c, JSON.stringify(msg), 'device_roster');
      c.channel.send(encrypted);
      return true;
    } catch { return false; }
  }

  /**
   * Sendet die Segmente eines großen Avatars stückweise über den
   * `profile_share`-Kanal (Aufgabe 69b). Drosselt wie `sendFile` über
   * `bufferedAmount`, damit der geteilte DataChannel nicht überläuft und der
   * parallele Chat-/Foto-Verkehr nicht abreißt (Regression 75). Sequenziell und
   * awaitbar — kein ungebremstes Feuern vieler großer Nachrichten.
   */
  async sendAvatarChunks(
    roomId: string,
    senderDeviceId: string,
    updatedAt: string,
    chunks: AvatarChunk[],
  ): Promise<boolean> {
    const c = this.conns.get(roomId);
    if (!this.isEncryptionReady(c)) return false;
    if (this.isBlockedRoom(roomId)) return false;
    if (await this.chatFailClosed(roomId)) return false;
    try {
      for (const avatarChunk of chunks) {
        const payload = JSON.stringify({
          _t: 'profile_share', senderDeviceId, updatedAt, avatarChunk,
        });
        const encrypted = await this.encryptForConn(c, payload, 'profile_share');
        c.channel.send(encrypted);
        // Sendepuffer nicht überlaufen lassen (gleiche Drosselung wie sendFile).
        await this.awaitSendDrain(c);
      }
      return true;
    } catch { return false; }
  }

  // ── Olm/ECDH Verschlüsselungs-Adapter ──────────────────────────────────────

  /**
   * Verschlüsselt einen Rahmen, der NUR über den Datenkanal hinausgeht — mit
   * der Olm-Leitung oder Fallback auf ECDH AES-GCM.
   *
   * Card 0.70: Hat die Gegenseite den schlanken Umschlag angesagt, kommt ein
   * Binär-Rahmen heraus (`wire-frame.ts`) statt Text — dieselbe Olm-Sitzung,
   * derselbe Ratchet-Schritt, nur ohne die Text-Umschreibung, die ein Foto fast
   * dreimal so groß machte. Sonst das alte Text-Format, unverändert.
   *
   * Was auch über den Server-Notweg reist (Vorstellung, Anruf-Signal), nimmt
   * `encryptForRelay`: dort trägt ein JSON-Feld den Rahmen, und das muss Text sein.
   *
   * @param tag — the key of the send in `OUTBOUND_P2P` (2148i); it names the app type on the wire
   */
  private async encryptForConn(c: Conn, plaintext: string, tag: OutboundKey): Promise<WireFrame> {
    // 2148i: the tag is a key of `OUTBOUND_P2P` — a send without a row there
    // does not compile. What goes on the wire is exactly the string it was
    // before; the untagged text stays untagged (`wireAppType`).
    const appType = wireAppType(tag);
    if (c.signalSession && (c.peerCompactWire ?? 0) >= COMPACT_WIRE_VERSION) {
      // Die Probe am Ganzen: kommt beim Auspacken nicht genau dieser Text heraus,
      // geht der Rahmen im alten Format — nie verändert (**P16**).
      const packed = packPlaintextChecked(plaintext, appType);
      if (packed) {
        const line = c.signalSession;
        // 3534e: Olm's frame types 0x10/0x11 (wire-frame.ts).
        const { olmEncrypt } = await import('@/app/lib/olm/sessions');
        const msg = await olmEncrypt(line.peer, packed, line.identityId);
        return encodeFrame(olmFrameType(msg.type), msg.body);
      }
      console.warn('[P2P] compact wire: roundtrip check rejected the plaintext, sending legacy format');
    }
    return this.encryptForRelay(c, plaintext, tag);
  }

  /**
   * Das alte Text-Format — für alles, was auch über den Server-Notweg geht, und
   * für jede Gegenseite, die den schlanken Umschlag nicht angesagt hat.
   */
  private async encryptForRelay(c: Conn, plaintext: string, tag: OutboundKey): Promise<string> {
    const appType = wireAppType(tag);
    if (c.signalSession) {
      // App-Typ in den Plaintext einbetten; 3534e: `{t:'olm', type, body}`.
      const wrappedPayload = appType
        ? JSON.stringify({ _st: appType, _sp: plaintext })
        : plaintext;
      const line = c.signalSession;
      const { olmEncryptText } = await import('@/app/lib/olm/sessions');
      return JSON.stringify(await olmEncryptText(line.peer, wrappedPayload, line.identityId));
    }
    if (!c.sessionKey) throw new Error('No session key');
    // `{t, ct}` / `{ct}` untagged — sealed by the core (N2 P2P step).
    return sealEcdhFrame(c.sessionKey, plaintext, appType);
  }

  /**
   * Entschlüsselt eine Olm-Nachricht oder ECDH AES-GCM. 3534g: ein Rahmen des
   * alten Signal-Ports wird nicht mehr gelesen — der Kern lehnt ihn ab
   * (`readLineFrame` wirft).
   *
   * Card 0.70: Ein Binär-Rahmen ist der schlanke Umschlag (`wire-frame.ts`); eine
   * Zeichenkette das alte Text-Format. Beide kommen hier gleich heraus — dieselbe
   * Zeichenkette, die der Absender hineingab, und derselbe App-Typ. Die Zweige
   * dahinter merken keinen Unterschied.
   */
  private async decryptForConn(c: Conn, raw: string | ArrayBuffer | ArrayBufferView): Promise<OpenedLineFrame> {
    // N2 (3851c): which way a frame opens, whether an ECDH frame may open on
    // this line and what the opened text says are the core's rules
    // (`p2p-receive.ts`); the sessions and their stores stay here.
    const frame = readLineFrame(raw);
    if (frame.kind === 'olm') {
      // 3534e: an Olm frame (0x10/0x11) or its text envelope (`olmEncryptText`).
      const plain = await this.decryptOlm(c, frame.olmType, frame.body);
      return frame.packed ? openedPacked(plain) : openedOlmText(plain);
    }
    // 4703p: a peer that writes ECDH to a line this side sends Olm on has no
    // checked line with us at all — the wedge of `reintroduceOverOlmWedge`.
    this.reintroduceOverOlmWedge(c);
    const ct = ecdhCiphertext({ signalProven: !!c.signalProven, sessionKey: !!c.sessionKey, signalSession: !!c.signalSession }, frame.outer);
    const text = await decryptMessage(c.sessionKey!, ct);
    return { text, innerMsg: frame.outer };
  }

  /**
   * 4703g/4703p — the peer writes ECDH to a line this side already sends Olm
   * on. Then it never moved to Olm itself: it has no Olm keys of ours,
   * because the introduction that carries them (our bundle) went out
   * Olm-sealed — on a session it does not have. Every Olm frame of ours is
   * lost there (`OlmNoSessionError` on its side), while it falls back on ECDH
   * (refused here after a checked frame, `AFTER_SIGNAL`). Measured
   * 11./12.11.2026 between Aras' phone and Emma's: calls never connected, his
   * messages never arrived. Nothing ended that: neither side ever sent the
   * other anything it could act on. (Until 3534g the peer could also still
   * be on the old Signal port; that one is gone.)
   *
   * So the introduction goes once more over the layer the peer DOES read —
   * the ECDH layer of this line (as any first contact: the account-signed
   * bundle, no name, 3207). It
   * learns our bundle, moves to Olm (`processIdFrame` → `chooseOlm`) and opens
   * its session to us with a pre-key message, which we read on our own
   * fallback key; our next frames go on that newest session. At most once per
   * {@link OLM_REINTRO_EVERY_MS} per line: a peer that truly cannot speak Olm
   * keeps getting one introduction a minute, not one per frame.
   */
  private reintroduceOverOlmWedge(c: Conn): void {
    const now = Date.now();
    if (!idFrame<boolean>('reintro', { olmLine: isOlmLine(c.signalSession), hasKey: !!c.sessionKey, at: c.olmReintroAt ?? null, now })) return;
    c.olmReintroAt = now;
    logDiag('connection', 'peer still on ECDH — introduction sent over ECDH', `room=${diagShortId(c.roomId)}`);
    void this.sendIdHandshake(c, { via: 'ecdh' });
  }

  /** Prüft ob Conn verschlüsselungsbereit ist (Olm oder ECDH) */
  private isEncryptionReady(c: Conn | undefined): c is Conn & { channel: RTCDataChannel } {
    return !!c?.channel && c.channel.readyState === 'open' && (!!c.sessionKey || !!c.signalSession);
  }

  /** Verbindung für einen Room starten (idempotent) */
  connect(roomId: string) {
    if (this.conns.has(roomId)) return;
    // 3301 (H5g): a pair room of an own identity whose keys are not on this
    // device (its conversation travelled here) is never connected — it would
    // run as the page.
    if (roomId.includes(':') && !ownIdentityForRoom(roomId)) return;
    // 3301 (H4b): a room of a further own identity runs as that identity.
    const side = this.ownSideFor(roomId);
    const conn: Conn = {
      roomId,
      pc: null,
      channel: null,
      sessionKey: null,
      signalSession: null,
      status: 'connecting',
      error: null,
      identityPayload: side ? side.payload : this.globalIdentityPayload,
      ...(side ? { own: side.own } : {}),
      destroyed: false,
      renegotiateAttempts: 0,
    };
    this.conns.set(roomId, conn);
    // 3301 (H4b): once the further identity's store is there, an open channel
    // still on ECDH says its id again — now with that identity's bundle.
    if (conn.own) {
      void conn.own.ready.then(() => {
        if (!conn.destroyed && conn.channel?.readyState === 'open' && !conn.signalSession) void this.sendIdHandshake(conn);
      });
    }
    // Anruf-Schnellstart: persistierte Signal-Session parallel zum Leitungs-Join
    // laden — ein per call_relay eintreffendes Offer ist dann ab dem ersten Join
    // entschlüsselbar, ohne den WebRTC-/id-Handshake abzuwarten (war in boot()).
    void this.ensureSignalSessionLoaded(conn);
    // 740: Room auf der gemeinsamen Leitung registrieren (statt eigener WS).
    this.mux.joinRoom(roomId, this.roomHandlers(conn));
  }

  /** Verbindung für einen Room sauber trennen */
  disconnect(roomId: string) {
    const c = this.conns.get(roomId);
    if (!c) return;
    c.destroyed = true;
    this.cancelRenegotiate(c, true); // 680
    c.channel?.close();
    c.pc?.close();
    this.mux.leaveRoom(roomId); // 740: Room von der gemeinsamen Leitung abmelden
    this.conns.delete(roomId);
    this.seenCallNonces.delete(roomId); // 448bs
    this.openedCallFrames.delete(roomId); // 3721
    this.unopenedCallFrames.delete(roomId);
    // 2912w: half-received transfers of this line go with it — the in-memory
    // buffers otherwise stayed until the app reloads. (Streaming files keep
    // their pieces on disk; only the map entry goes, a resend resumes.)
    const prefix = `${roomId}|`;
    for (const map of [this.fileBuffers, this.groupFileBuffers, this.momentBuffers, this.momentHeld, this.attachmentBuffers, this.streamingFiles] as (Map<string, unknown> | null | undefined)[]) {
      if (!map) continue;
      for (const k of [...map.keys()]) if (k.startsWith(prefix)) map.delete(k);
    }
  }

  /** Alle Verbindungen trennen */
  disconnectAll() {
    for (const id of [...this.conns.keys()]) this.disconnect(id);
  }

  isConnected(roomId: string): boolean {
    return this.conns.get(roomId)?.status === 'connected';
  }

  /** 2943dr: is there a connection object for this room (in any state)? `connect` would do nothing. */
  hasConnection(roomId: string): boolean {
    return this.conns.has(roomId);
  }

  /**
   * 2076: Is the other device of this pair room on the signaling line right now?
   * Read by the delivery probe for the rooms a resend wave could not reach —
   * the one thing that separates „the other device is not there" from „it is
   * there and the line fails". `unknown` wherever nobody said: no connection
   * object, the line is down, or the server did not name the other side.
   */
  peerPresence(roomId: string): PeerPresence {
    const c = this.conns.get(roomId);
    if (!c || c.peersInRoom === undefined) return 'unknown';
    if (c.peersInRoom === 0) return 'absent';
    if (c.otherSideOnLine === true) return 'present';
    if (c.otherSideOnLine === false) return 'own-only';
    return 'unknown';
  }

  /** Gibt alle aktiven Room-IDs zurück */
  getRoomIds(): string[] {
    return [...this.conns.keys()];
  }

  // ── Privat: Verbindung aufbauen ────────────────────────────────────────────

  private setStatus(c: Conn, status: P2PStatus, error: string | null = null) {
    if (c.destroyed) return;
    c.status = status;
    c.error = error;
    this.statusCb?.(c.roomId, status, error);
  }

  /**
   * 740: Handler-Set für einen Room auf der gemeinsamen Leitung. Bündelt, was
   * früher `ws.onopen`/`onmessage`/`onclose` pro eigener WS taten — jetzt ruft der
   * Mux diese Callbacks für genau diesen Room. Die WebRTC-Schicht (pc, channel,
   * Renegotiate, peersInRoom) bleibt pro Room hier; Leitung/Heartbeat/Reconnect/
   * selfId-Zombie-Verdrängung managt der Mux (eine Leitung für alle Rooms).
   */
  private roomHandlers(c: Conn): MuxRoomHandlers {
    return {
      // Leitung (neu) offen, Room (re)gejoint. Der Join selbst macht der Mux (mit
      // selfId + mux:true). Wir laden nur die Signal-Session fürs Anruf-Schnell-
      // start-Fenster nach (war in boot()) und gehen auf 'waiting'.
      onLineOpen: () => {
        if (c.destroyed) return;
        void this.ensureSignalSessionLoaded(c);
        // 2943 (G LOW 9): after a zombie kill the WebRTC channel may still be
        // open — it stays 'connected' instead of being shown as waiting.
        if (c.channel?.readyState === 'open') return;
        this.setStatus(c, 'waiting');
      },
      // Leitung weg (Mux reconnectet). Früher ws.onclose: WebRTC-Schicht abbauen,
      // Anwesenheits-Wissen verwerfen (Rejoin setzt frisch), Renegotiate stoppen.
      onLineDown: () => {
        if (c.destroyed) return;
        c.peersInRoom = undefined; // 740: wir sind raus — Rejoin setzt frisch
        c.otherSideOnLine = undefined;
        this.cancelRenegotiate(c, false); // 680: Rejoin → peer_joined übernimmt
        this.teardownPeer(c);
        this.setStatus(c, 'disconnected');
      },
      // Server hat unseren Join bestätigt (peers = Room-Größe inkl. uns). Kein
      // Aufbau — war die Gegenseite schon da, offeriert SIE (ihr Beitritt löste
      // drüben onPeerJoined aus); wir warten auf ihr offer. Kommt sie NACH uns,
      // triggert ihr Beitritt hier onPeerJoined und WIR offerieren. Status auf
      // 'waiting' — beim Beitritt zu einer schon OFFENEN Leitung feuert der Mux
      // kein onLineOpen, sonst bliebe der Room fälschlich auf 'connecting'.
      onJoined: (peers, gegenseite) => {
        if (c.destroyed) return;
        c.peersInRoom = typeof peers === 'number' ? Math.max(0, peers - 1) : undefined;
        c.otherSideOnLine = c.peersInRoom === 0 ? false : gegenseite;
        if (c.status === 'connecting' || c.status === 'disconnected') this.setStatus(c, 'waiting');
        // 1831: Ein Beitritt OHNE das Nein hebt es auf — eine aufgehobene
        // Sperre meldet sich nicht, sie hört nur auf, sich zu melden. Steht
        // hier und nicht in `onRefused`, weil nur der Beitritt beide Fälle
        // sieht; `onRefused` feuert unmittelbar danach, falls es doch gilt.
        c.pairRefused = false;
        // 1377f: nur wenn der Server sagt, dass die ANDERE Kennung da ist —
        // eine eigene zweite Leitung (Tab, Zombie) zählt in `peers` mit.
        if (gegenseite === true) emitPairPeerPresent(c.roomId);
      },
      // 1831: Der Paar-Raum ist durch eine Sperre getrennt. Aufbau einstellen
      // (keine Treppe, kein Stups, keine TURN-Zuteilung) und die wartenden
      // Sendungen benachrichtigen — sie beenden ihr Versuchen.
      onRefused: () => {
        if (c.destroyed) return;
        c.pairRefused = true;
        this.cancelRenegotiate(c, true);
        // Was gerade an Aufbau läuft, kommt nicht an und darf nichts mehr
        // kosten — abgebaut statt liegengelassen, sonst bliebe eine offene
        // TURN-Zuteilung stehen (Aras, 1831h).
        this.teardownPeer(c);
        this.setStatus(c, 'waiting');
        emitPairRefused(c.roomId);
      },
      onPeerJoined: (peers, gegenseite) => {
        if (c.destroyed) return;
        if (gegenseite === true) emitPairPeerPresent(c.roomId);
        // 740: absoluter Abgleich; ±1 nur als fail-open-Fallback (Server ohne
        // peers-Feld) — nie fälschlich auf „leer" fallen (Forgejo-#49-Heilung).
        c.peersInRoom = typeof peers === 'number' ? Math.max(0, peers - 1) : (c.peersInRoom ?? 0) + 1;
        c.otherSideOnLine = gegenseite;
        this.cancelRenegotiate(c, false); // 680: frischer Peer → normaler Aufbau
        // 896: Die Gegenseite ist frisch im Room — falls wir in der langsamen
        // Dauerschleife hingen, wieder auf die schnelle Treppe.
        c.renegotiateSlow = false;
        void this.startWebRTC(c, true);
      },
      onPeerLeft: (peers) => {
        if (c.destroyed) return;
        c.peersInRoom = typeof peers === 'number' ? Math.max(0, peers - 1) : Math.max(0, (c.peersInRoom ?? 1) - 1);
        // 2076: an empty room says the other side is gone; a room that still
        // holds someone does not say who.
        c.otherSideOnLine = c.peersInRoom === 0 ? false : undefined;
        // 3630c: the hand-over to the other side's next join is visible in the log.
        logDiag('connection', 'peer left room', `room=${diagShortId(c.roomId)} still=${c.peersInRoom}`);
        this.teardownPeer(c);
        this.setStatus(c, 'waiting');
        // 680: kein Wiederaufbau ins Leere; der nächste Join der Gegenseite löst
        // peer_joined aus. Sicherheitsnetz: bleibt laut Server noch jemand im Room
        // (bei den auf 2 gekappten Pair-Rooms praktisch nie), sofort neu aufbauen.
        this.cancelRenegotiate(c, true);
        if ((c.peersInRoom ?? 0) > 0) this.scheduleRenegotiate(c);
      },
      // Der Server lehnte den Join ab. Room bleibt 'waiting'. Ein `full` fasst
      // der Mux selbst begrenzt nach (1902) — ein späteres `joined` läuft durch
      // `onJoined` oben; nach dem letzten Versuch meldet erst ein Anlass
      // (`ensureFreshConnection`) den Raum noch einmal an. Den Grund liest
      // `mux.joinRejection`.
      onRejected: (reason: string) => {
        if (c.destroyed) return;
        logDiag('connection', 'mux join rejected', `room=${diagShortId(c.roomId)} ${reason}`);
        // 1902: ohne Platz im Raum gibt es keine Verbindung, die hier gelten
        // dürfte — auch keine, die vorher stand (`replaced`: eine andere
        // Leitung desselben Geräts hat den Platz übernommen). Abbauen statt
        // weiter als verbunden zu gelten (**P16**).
        this.cancelRenegotiate(c, true);
        this.teardownPeer(c);
        this.setStatus(c, 'waiting');
      },
      // Alle übrigen Signaling-Frames (offer/reoffer/answer/ice/id_relay/call_relay).
      onSignal: (msg: any) => { void this.handleSignal(c, msg); },
    };
  }

  /**
   * Ein Signaling-Frame für einen Room (vom Mux nach `room` demultiplext). Enthält
   * den früheren `ws.onmessage`-Switch OHNE die Lifecycle-Typen (pong/joined/
   * peer_joined/peer_left → jetzt die Mux-Handler oben). Der `if (!c.peersInRoom)
   * = 1`-Fallback bleibt: diese Frames kommen NUR aus dem Room, die Gegenseite ist
   * also präsent, auch wenn ein joined/peer_joined noch nicht verarbeitet war.
   */
  private async handleSignal(c: Conn, msg: any) {
    if (c.destroyed) return;

    // These frames come only from the room: the other side is there (the
    // presence follows the frame's type even when its contents are refused).
    const kind = msg?.type;
    if (kind === 'offer' || kind === 'reoffer' || kind === 'ice' || (kind === 'answer' && c.pc)) {
      if (!c.peersInRoom) c.peersInRoom = 1;
      c.otherSideOnLine = true;
    }
    // N2 P2P step: the frame's shape is read by the core (`p2p-signal.ts`);
    // an offer or answer arrives with its `ek` already read.
    const signal = readRoomSignal(msg);
    if (signal.type === 'refused') {
      logDiag('connection', 'signal refused', `room=${diagShortId(c.roomId)} ${signal.reason}`);
      return;
    }

    if (signal.type === 'offer') {
      this.cancelRenegotiate(c, false); // 680: Gegenseite baut schon auf
      await this.startWebRTC(c, false, signal);
      return;
    }

    // 680: Die Gegenseite meldet eine tote WebRTC-Schicht bei lebendem Signaling
    // und bittet um einen frischen Offer. Nur die deterministische Re-Offer-Seite
    // reagiert (Glare-Schutz); ein frischer eigener Aufbau (< 20 s) wird nicht
    // zertreten (begrenzt zugleich reoffer-Spam).
    if (signal.type === 'reoffer') {
      if (!this.isPairInitiator(c.roomId)) return;
      if (this.renegotiateBuildFresh(c)) return;
      this.cancelRenegotiate(c, false);
      logDiag('connection', 'renegotiate (reoffer received)', `room=${diagShortId(c.roomId)}`);
      await this.startWebRTC(c, true);
      return;
    }

    if (signal.type === 'answer' && c.pc) {
      try {
        // 2912w: only an answer to OUR open offer counts, and the key is taken
        // only after the description was accepted — a duplicate or stray answer
        // no longer replaces the key of a line that is still converging.
        if (c.pc.signalingState !== 'have-local-offer') return;
        const pc = c.pc;
        const key = await deriveSessionKey(c._ephKP!.privateKey, signal.ek);
        await pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
        if (c.pc !== pc) return;
        c.sessionKey = key;
        c.buildStep = 'Answer angenommen'; // 4138
        // 538: vor der Answer getrickelte Kandidaten jetzt nachschieben.
        await this.flushPendingIce(c);
        // 538/550y: ECDH-sessionKey steht (Initiator) → id-Handshake anstoßen; öffnet
        // der Kanal cross-Netz nie, trägt sendIdHandshake ihn über den id_relay-Notweg.
        void this.sendIdHandshake(c);
        // 3309: the responder's introduction that overtook this handler.
        await this.flushPendingIdRelay(c);
      } catch { /* ignorieren */ }
      return;
    }

    if (signal.type === 'ice') {
      // 538: c.pc kann noch fehlen / ohne Remote-Description sein → puffern statt
      // verwerfen (sonst gehen cross-Netz die TURN-Relay-Kandidaten verloren).
      await this.addOrQueueIce(c, signal.candidate);
      return;
    }

    // 538/550y: versiegelter id-Handshake über den Notweg-Relay (Server reicht den
    // unlesbaren Block blind weiter). Mit der Pair-Session entsiegeln + verarbeiten.
    if (signal.type === 'id_relay') {
      const payload = signal.payload;
      if (!c.sessionKey && !c.signalSession) await this.ensureSignalSessionLoaded(c);
      const hold = idFrame<'process' | 'hold' | 'drop'>('relayHold', { hasKey: !!c.sessionKey, hasSession: !!c.signalSession, held: c.pendingIdRelay?.length ?? 0 });
      if (hold !== 'process') {
        // 3309: no key yet — the answer is still being taken. Hold the frame (at most 4, the core's).
        const held = (c.pendingIdRelay ??= []);
        if (hold === 'hold') held.push(payload);
        return;
      }
      await this.processIdRelay(c, payload);
      return;
    }

    // 448bs: versiegeltes Anruf-Signal über den Notweg-Relay. Entsiegeln + an den
    // Anruf-Handler (Dedup per Nonce zentral in dispatchCallSignal).
    if (signal.type === 'call_relay') {
      if (!c.sessionKey && !c.signalSession) await this.ensureSignalSessionLoaded(c);
      if (!c.sessionKey && !c.signalSession) return;
      const payload = signal.payload;
      try {
        const { text, innerMsg } = await this.decryptForConn(c, payload);
        if (innerMsg?.t === 'call') {
          this.noteCallFrameOpened(c.roomId, payload);
          const call = readCallSignal(text) as CallSignal | null;
          if (call) {
            console.log('[P2P] Call-Signal empfangen (Notweg-Relay):', call.action, 'callType:', call.callType);
            this.dispatchCallSignal(c, call);
          }
        }
      } catch (err) { this.noteCallFrameUnopened(c, payload, err); }
      return;
    }
  }

  /**
   * WebRTC-Handshake starten (Initiator oder Responder).
   * Generiert pro Handshake neue ephemere ECDH-Keys → Forward Secrecy.
   * Wählt die Olm-Leitung, wenn Store + Peer-ID + Olm-Bündel da sind.
   */
  /**
   * 538: Eingehenden ICE-Kandidaten der Gegenseite verarbeiten. Solange die lokale
   * RTCPeerConnection noch keine Remote-Description hat (oder noch gar nicht
   * existiert), wirft addIceCandidate — der Kandidat wird stattdessen gepuffert und
   * von flushPendingIce() nach setRemoteDescription nachgeschoben. Sonst direkt
   * hinzufügen.
   */
  private async addOrQueueIce(c: Conn, candidate: RTCIceCandidateInit): Promise<void> {
    if (c.pc && c.pc.remoteDescription) {
      try { await c.pc.addIceCandidate(candidate); } catch { /* ok */ }
      return;
    }
    (c.pendingIce ??= []).push(candidate);
  }

  /** 538: Gepufferte ICE-Kandidaten nachschieben, sobald die Remote-Description
   *  steht. */
  private async flushPendingIce(c: Conn): Promise<void> {
    const queued = c.pendingIce;
    if (!queued || !queued.length || !c.pc) return;
    c.pendingIce = [];
    for (const candidate of queued) {
      try { await c.pc.addIceCandidate(candidate); } catch { /* ok */ }
    }
  }

  /** 538/550y: unseal a relayed introduction and process it. */
  private async processIdRelay(c: Conn, payload: string): Promise<void> {
    try {
      const { text, innerMsg } = await this.decryptForConn(c, payload);
      if (innerMsg?.t === 'id') await this.processIdFrame(c, text);
    } catch { /* Doppel / Session-Race → verwerfen */ }
  }

  /** 3309: replay the introductions held while the key was missing. */
  private async flushPendingIdRelay(c: Conn): Promise<void> {
    const held = c.pendingIdRelay;
    if (!held || !held.length) return;
    c.pendingIdRelay = [];
    for (const payload of held) await this.processIdRelay(c, payload);
  }

  private async startWebRTC(c: Conn, isInitiator: boolean, offerMsg?: SdpSignal) {
    // 1831: Gegen eine Sperre wird nicht aufgebaut. Der Riegel steht hier UND
    // in `scheduleRenegotiate` — nicht doppelt gemoppelt, sondern an beiden
    // Türen: die Treppe ist nur EIN Weg hierher, und ein Aufrufer, der direkt
    // aufbaut, käme sonst daran vorbei (**S12**). Ein `return` ohne Abbau wäre
    // dabei zu wenig: was gerade an TURN-Zuteilung offensteht, soll weg.
    if (c.pairRefused) { this.teardownPeer(c); return; }
    // Alter PC aufräumen
    this.teardownPeer(c);
    const gen = (c.webrtcGen ?? 0) + 1;
    c.webrtcGen = gen;
    // 2912w: true once disconnect/refusal or a newer start took over this line.
    const superseded = () => c.destroyed || !!c.pairRefused || c.webrtcGen !== gen;
    c.handshakeAt = performance.now();
    this.setStatus(c, 'handshake');
    const step = (name: string) => { if (c.webrtcGen === gen) c.buildStep = name; };
    step(isInitiator ? 'Sitzung (Anbieter)' : 'Sitzung (Antwortender)');

    // 379e/3534g: die geprüfte Leitung ist Olm. Peer-Arego-ID wird aus der
    // Pair-Room-ID abgeleitet (peerForRoom). Trägt das gelernte, kontosignierte
    // Bündel der Gegenseite Olm-Schlüssel (oder steht schon eine Olm-Sitzung),
    // wählt `ensureSignalSessionLoaded` die Olm-Leitung — BEIDE Rollen, denn Olm
    // kennt keinen Initiator: jede Seite öffnet ihre Sitzung aus dem Bündel der
    // anderen, und Olm hält mehrere je Gegenseite. Ist noch kein Bündel gelernt
    // (allererster Kontakt), bleibt die Leitung leer, bis es im id-Handshake kommt.
    //
    // 550y — die Leitung steht damit schon vor dem DataChannel: der Notweg-Relay
    // trägt Offer/Answer auch ganz ohne Kanal (der „blinde Live-Bote" der
    // Eisernen Regel), statt dass ein Anruf am gesperrten/kalten Gerät endlos
    // klingelt, weil der Responder fail-closed verwirft.
    c.isInitiator = isInitiator;
    if (!c.signalSession) await this.ensureSignalSessionLoaded(c);
    if (superseded()) return;

    step('Schlüssel');
    const ephKP = await generateEphemeralKeyPair();
    const myPubJwk = await exportECDHPublicKey(ephKP.publicKey);
    if (superseded()) return;
    c._ephKP = ephKP; // temporär für answer-Empfang

    step('ICE-Server');
    const iceServers = await buildIceServers();
    if (superseded()) return;
    let pc: RTCPeerConnection;
    try {
      pc = new RTCPeerConnection({ iceServers });
    } catch (err) {
      // 3425: a runtime without WebRTC (an old Linux shell on Ubuntu's WebKit,
      // a browser with WebRTC switched off) throws here. Before, that ended as
      // an unhandled rejection; now the line says so and waits — every
      // platform of the app carries WebRTC since 3425v.
      logDiag('connection', 'WebRTC nicht verfügbar', `room=${diagShortId(c.roomId)} ${String((err as Error)?.message ?? err)}`);
      this.setStatus(c, 'waiting');
      return;
    }
    c.pc = pc;
    // 2912w: after an await — a stale start closes ITS pc and leaves the line alone.
    const abandon = (): boolean => {
      if (!superseded()) return false;
      if (c.pc === pc) this.teardownPeer(c);
      else { try { pc.close(); } catch { /* already closed */ } }
      return true;
    };

    pc.onicecandidate = ({ candidate }) => {
      if (c.pc !== pc) return;
      // 564b: ein relay-Kandidat heißt: direktes P2P scheitert am Netz, der
      // coturn-Notweg greift (NAT/CGNAT). Nur diesen Fall protokollieren — die
      // host/srflx-Kandidaten feuern zu häufig und sind weniger aussagekräftig.
      if (candidate?.type === 'relay')
        logDiag('connection', 'ICE relay (TURN-Notweg)', `room=${diagShortId(c.roomId)}`);
      if (candidate) this.mux.sendToRoom(c.roomId, iceFrame(candidate.toJSON()));
    };

    pc.onconnectionstatechange = () => {
      if (c.destroyed || c.pc !== pc) return;
      const s = pc.connectionState;
      logDiag('connection', 'peer state', `${s} room=${diagShortId(c.roomId)}`); // 564b
      if (s === 'connected') {
        if (c.handshakeAt) console.debug(`[P2P] connected — ICE/Handshake ${Math.round(performance.now() - c.handshakeAt)}ms (${c.roomId})`);
        this.cancelRenegotiate(c, true); // 680: Schicht steht wieder
        // 1852: `connected` heißt „die Leitung nimmt Bytes" — und das kann sie erst
        // mit offenem Datenkanal (`isEncryptionReady`). Die ICE-Schicht steht ein
        // paar Millisekunden früher; wurde hier schon `connected` gemeldet, lief der
        // Nachsende-Lauf des Empfängers dieser Meldung in genau dieses Fenster und
        // bekam für jede wartende Sendung ein `false`. Beim Öffnen des Kanals meldet
        // `ch.onopen` — wer bis dahin auf die Meldung hört, hat nichts verpasst.
        // Ein Kanal, der schon offen ist (ICE-Neustart auf stehender Leitung),
        // meldet hier weiter sofort.
        if (c.channel?.readyState === 'open') this.setStatus(c, 'connected');
      }
      if (s === 'disconnected' || s === 'failed') {
        this.teardownPeer(c);
        this.setStatus(c, 'waiting');
        // 680: Beide Enden können still im Room weiterleben (Leitung offen, WebRTC
        // tot) — dann kommt NIE wieder ein peer_joined und der Room bliebe für immer
        // in 'waiting' (Nachrichten stauen sich beidseitig lokal). Selbst anstoßen.
        this.scheduleRenegotiate(c);
      }
    };

    pc.ondatachannel = ({ channel }) => { if (c.pc === pc) this.bindChannel(c, channel); };

    if (isInitiator) {
      const ch = pc.createDataChannel('chat', { ordered: true });
      this.bindChannel(c, ch);
      step('Offer bauen');
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (abandon()) return;
      // 379e: signalCapable = „ich kann die geprüfte Leitung" (Store da), nicht
      // „Session steht". 3534g: die Leitung ist Olm; beide Seiten öffnen ihre
      // Sitzung aus dem im id-Handshake empfangenen Bundle.
      this.mux.sendToRoom(c.roomId, sdpFrame('offer', offer.sdp ?? '', myPubJwk, !!this.storeOf(c)));
      step('Offer gesendet, Answer offen');
    } else if (offerMsg) {
      step('Answer bauen');
      // 379e: Kennt der Responder das Bundle des Initiators noch nicht, geht sein
      // id-Handshake (mit eigenem Bundle) über die ECDH-Schicht raus; seine
      // Olm-Leitung kommt mit dem Bundle des Initiators oder mit dessen erster
      // Olm-Nachricht (`decryptOlm`).
      const key = await deriveSessionKey(ephKP.privateKey, offerMsg.ek);
      if (abandon()) return;
      c.sessionKey = key;
      await pc.setRemoteDescription({ type: 'offer', sdp: offerMsg.sdp });
      // 538: vor dem Offer getrickelte Kandidaten jetzt nachschieben.
      await this.flushPendingIce(c);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (abandon()) return;
      // 379e: Capability (Store da), nicht Session-Zustand — siehe offer.
      this.mux.sendToRoom(c.roomId, sdpFrame('answer', answer.sdp ?? '', myPubJwk, !!this.storeOf(c)));
      step('Answer gesendet');
      // 538/550y: Der ECDH-`sessionKey` steht jetzt (Responder). Den id-Handshake
      // (mit eigenem Bundle) sofort anstoßen — öffnet der DataChannel cross-Netz
      // nie, trägt sendIdHandshake ihn über den `id_relay`-Notweg. So lernt der
      // Initiator das Responder-Bundle und wählt die Olm-Leitung auch ohne Kanal.
      void this.sendIdHandshake(c);
      await this.flushPendingIdRelay(c);
    }
    this.armBuildHangWatch(c, gen);
  }

  /**
   * 4185: one look at this build once it is no longer fresh. A pc that never
   * meets a remote candidate (the other side's trickle lost, its page restarted
   * mid-build) stays 'new' — no 'failed' fires, and the line sat in 'handshake'
   * until a send happened to push it (kind2: 77 min). Still not open → the
   * ladder takes over: the re-offer side offers anew, the other asks for it.
   * Idempotent against a ladder already running (`scheduleRenegotiate`).
   */
  private armBuildHangWatch(c: Conn, gen: number): void {
    setTimeout(() => {
      if (c.destroyed || c.webrtcGen !== gen || c.renegotiateTimer) return;
      // 4691c: a build torn down meanwhile (peer left, join refused) is no hung
      // build — its hand-over is the other side's next join. The watch fired
      // hours late after a frozen app and logged „pc none, channel none" (#220).
      if (!c.pc) return;
      const hung = buildHangNote({ channelState: c.channel?.readyState, pcState: c.pc?.connectionState, step: c.buildStep });
      if (!hung) return;
      // 4965c: the ladder does not start against a room the peer has left —
      // say so on the line itself; #253 read „build hung" and then nothing.
      const gone = c.peersInRoom === 0 ? ' — other side left the room, its next join takes over' : '';
      logDiag('connection', 'build hung', `room=${diagShortId(c.roomId)} ${hung}${gone}`);
      this.scheduleRenegotiate(c);
    }, RENEGOTIATE_BUILD_HANG_MS);
  }

  /**
   * Sendet den Identitäts-Handshake (`{t:'id'}`) über den aktuellen Kanal —
   * verschlüsselt mit der besten verfügbaren Schicht (Olm-Leitung, sonst
   * ECDH). Wird beim Kanal-Öffnen gerufen UND erneut, sobald eine Seite die
   * Olm-Leitung aus dem im Handshake gelernten Peer-Bundle gewählt hat (449d).
   *
   * Warum das zweite Senden: Beim Erstkontakt kennt keine Seite das Bundle der
   * anderen beim `onopen` → das erste id geht über ECDH, ohne Namen (3207).
   * Das zweite geht über Olm — die Vor-Schlüssel-Nachricht, die die Sitzung
   * öffnet — und trägt den Namen.
   */
  /**
   * 2943 (K MED 2): may the peer of this room see my name in the id handshake?
   * My own account devices always may. A pair-room peer is judged like a
   * profile-share recipient (blocked → never); a room without a single peer
   * (group/token room) like a new contact. Fails closed.
   */
  private async idNameVisibleTo(roomId: string): Promise<boolean> {
    // 4931h: the rule is the core's (`nameVisible`); here the lookups it asks for.
    const f: Record<string, unknown> = {};
    for (let round = 0; round < 5; round++) {
      const out = idFrame<{ v?: boolean; need?: string[] }>('nameVisible', { f });
      if (out.v !== undefined) return out.v;
      try {
        for (const name of out.need ?? []) {
          if (name === 'peer') f.peer = this.peerForRoom(roomId) ?? null;
          else if (name === 'newPersonal') {
            const { profileFieldsVisibleTo } = await import('@/app/lib/shared-contact-profiles');
            f.newPersonal = profileFieldsVisibleTo({ kind: 'new' }).has('personal');
          } else if (name === 'ownDevice') {
            const { getAccountRoster } = await import('@/app/lib/account-devices');
            f.ownDevice = getAccountRoster().some((d) => d?.deviceId === f.peer);
          } else if (name === 'contactPersonal') {
            const { profileFieldsVisibleTo } = await import('@/app/lib/shared-contact-profiles');
            f.contactPersonal = profileFieldsVisibleTo({ kind: 'contact', deviceId: f.peer as string }).has('personal');
          }
        }
      } catch {
        f.threw = true;
      }
    }
    return false;
  }

  private async sendIdHandshake(c: Conn, opts: { via?: 'ecdh' } = {}): Promise<void> {
    // 538/550y — der id-Handshake reist über GENAU EINEN Transport: den
    // DataChannel, wenn er offen ist, sonst den server-vermittelten Pair-Room-WS-
    // Notweg (`id_relay`, exakt analog zum `call_relay` 448bs). Vorher war er an
    // den offenen DataChannel gefesselt (`ch.send` only) — fand ICE über getrennte
    // NATs/CGNAT keinen Pfad ODER öffnete der Kanal nach dem Aufwachen nie, konnte
    // die geprüfte `signalSession` NIE konvergieren → `getCallChannelSecurity`
    // blieb `null`/`'ecdh'` → der eingehende Offer wurde fail-closed verworfen und
    // die eigene Answer blockiert (454cn): beide Seiten klingelten endlos (Aras
    // 538i/550v). Der Server reicht den verschlüsselten Block nur blind weiter
    // (Eiserne Regel, blinder Live-Bote) — kein Klartext, kein Speicher.
    // NUR EIN Transport pro Versand: dieselbe Olm-Nachricht über beide Wege
    // würde der Empfänger zweimal zu entschlüsseln versuchen.
    const ch = c.channel;
    const channelOpen = !!ch && ch.readyState === 'open';
    const wsOpen = this.mux.isRoomJoined(c.roomId);
    // 4931h: the way, the seal and the name debt are the core's (`send`).
    const plan = idFrame<{ go: boolean; overSignal?: boolean; owed?: boolean | null; askName?: boolean; seal?: 'ecdh' | 'line'; path?: 'channel' | 'relay' }>('send', {
      channelOpen, wsOpen, hasKey: !!c.sessionKey, hasSession: !!c.signalSession, hasPayload: !!c.identityPayload, via: opts.via ?? null, own: !!c.own,
    });
    if (!plan.go) return;
    // 3207: the name travels only sealed on the checked (Olm) line. Decided
    // here, before the first await, so the converge resend
    // (`flushAfterSignalConverged`) sees whether this introduction already
    // carries it. A session that appears between here and the encryption only
    // sends a nameless frame over Olm — the merker stays set and the resend follows.
    // 4703p: the introduction over ECDH to a peer stuck outside Olm
    // (`reintroduceOverOlmWedge`) is a first contact: no name, and it leaves
    // the merker of the line's own introduction alone.
    const overSignal = plan.overSignal === true;
    if (plan.owed !== null && plan.owed !== undefined) c.idNameOwed = plan.owed;
    try {
      // The introduction (N2 P2P step: built by the core, `p2p-signal.ts`):
      // signalCapable + the capabilities, the own signed live bundle (379e),
      // the MLS key package pool (379e/381). It goes out sealed by the ECDH
      // layer (or the standing Olm line); the peer checks the bundle
      // self-certifying against the device id.
      //
      // 2943 (K MED 2 / Aras 2943t): the name travels per recipient, by the same
      // rule as the profile share (`profileFieldsVisibleTo` → „personal"). A
      // blocked peer, or one whose category may not see personal data, gets no
      // name — and is told so, so it drops a name it cached earlier.
      // 3207: over the ECDH layer alone the introduction carries no name at all
      // and says nothing about it either (no `nameWithheld`: that would make
      // the peer drop the name it knows). The receiver learns key and
      // capabilities from it and waits for the sealed one to name the contact.
      // 3301 (H4b): a further identity's name IS its outward nickname — the
      // name the Haus knows it by; the page's privacy rules are not its.
      const nameVisible = plan.askName ? await this.idNameVisibleTo(c.roomId) : true;
      // 3301 (H4b): the bundle and the key packages of the identity this side runs as.
      const ownBundle = this.bundleOf(c);
      let mlsPool: string | null = null;
      let mlsLegacy: string | null = null;
      try {
        mlsPool = readLocal(c.own ? IDENTITY_MLS_POOL_PREFIX + c.own.identityId : 'aregoland_mls_handshake_pool');
        // Migrationsfenster: noch nicht in den Pool überführter Einzel-Key.
        mlsLegacy = c.own ? null : readLocal('aregoland_mls_handshake_keypackage');
      } catch { /* kein localStorage */ }
      const payloadStr = idPayload(c.identityPayload!, {
        signalCapable: !!this.storeOf(c),
        overSignal,
        own: !!c.own,
        nameVisible,
        bundle: ownBundle ? JSON.stringify(ownBundle) : null,
        mlsPool,
        mlsLegacy,
      });
      // Text-Format (Card 0.70): die Vorstellung kann über den Server-Notweg gehen,
      // und erst sie sagt der Gegenseite, dass wir den schlanken Umschlag lesen.
      // 4703p: to a peer stuck outside Olm the introduction goes over the
      // layer it reads (`reintroduceOverOlmWedge`).
      const encrypted = plan.seal === 'ecdh'
        ? await sealEcdhFrame(c.sessionKey!, payloadStr, wireAppType('id'))
        : await this.encryptForRelay(c, payloadStr, 'id');
      // DataChannel bevorzugt (direkt, kein Server im Pfad); sonst Notweg-Relay.
      if (plan.path === 'channel') {
        ch!.send(encrypted);
      } else {
        this.mux.sendToRoom(c.roomId, relayFrame('id_relay', encrypted));
      }
    } catch { /* ignorieren */ }
  }

  /**
   * 454ax/379e — verarbeitet einen entschlüsselten id-Handshake-Rahmen (Identität +
   * Live-Bundle + MLS-KeyPackages der Gegenseite). Ausgelagert, damit BEIDE
   * Eingangs-Wege ihn nutzen: der direkte DataChannel (`ch.onmessage`) UND der
   * Notweg-Relay (`id_relay` im WS-Handler). Selbe self-zertifizierende Prüfung,
   * kein zusätzlicher Server-Einblick. Mehrfach-Aufruf ist unkritisch (idempotent —
   * id wird per 449d/502a/Reconnect ohnehin mehrfach gesendet).
   */
  private async processIdFrame(c: Conn, text: string): Promise<void> {
    try {
      const info = JSON.parse(text) as P2PIdentityInfo;
      // N2 P2P step: what the introduction claims, read by the core (`p2p-signal.ts`).
      const caps = readIdCaps(text);
      // 454ax: Bevor irgendetwas aus dem id-Handshake als Kontakt gespeichert
      // (contactCb → onContactDiscovered → saveContact) oder der Identitäts-
      // Schlüssel gelernt wird, self-zertifizierend nachrechnen, dass der
      // gelieferte Schlüssel wirklich zur behaupteten Arego-ID gehört
      // (Fingerabdruck == ID). Solange die Sitzung noch die schwache ECDH-
      // Erstkontakt-Leitung ist, könnte ein gekaperter Server sonst einen
      // fremden Schlüssel unter fremder ID unterschieben — gleiche Klasse wie
      // 454r (Karten-Pfade) / 454af (Verwalter-Freigabe). fail-closed: bei
      // Abweichung oder Legacy-48-Bit-ID weder Kontakt speichern noch lernen.
      // (Der starke Signal-Bündel-Pfad unten prüft separat über verifyPeerBundle.)
      // 4931h: what the introduction may change is the core's (`take`); the
      // proof is asked for only when it carries an id and a key.
      const introPeer = this.peerForRoom(c.roomId);
      const facts: Record<string, unknown> = {};
      const ask = () => idFrame<{ need?: string[]; contact: boolean; noName: boolean; learnKey: boolean; dropName: boolean; caps: boolean; bundle: boolean; keyPackages: boolean }>('take', {
        deviceId: info.deviceId ?? null, hasKey: !!info.publicKeyJwk, hasName: !!info.displayName, nameWithheld: caps.nameWithheld === true,
        peer: introPeer, hasBundle: !!info.signalBundle, hasStore: !!this.storeOf(c), keyPackages: (caps.keyPackages as string[]).length, f: facts,
      });
      let take = ask();
      if (take.need) {
        try {
          const { isKeySelfCertifying } = await import('@/app/lib/learned-identity-keys');
          facts.selfCert = await isKeySelfCertifying(info.deviceId, info.publicKeyJwk);
        } catch { facts.selfCert = false; }
        take = ask();
      }
      // 2943 (C MED 11): only the pair-room peer itself may introduce itself
      // here — a self-certifying identity of ANOTHER id sent by contact M would
      // otherwise rename/overwrite contact Z (and replicate via syncUpsert).
      // A room that is not a pair room (group/other) names no peer, so there
      // is no proven sender to compare with: there the frame never reaches the
      // contact store (key/capability learning below stays as it was).
      // 2943 (K MED 2): a peer that withholds its name from me still introduces
      // itself — contact, „Unbekannt" row and child-lock routing all hang on
      // this call. It goes on without a name, never with a cached one.
      // 3207: an introduction with neither (the ECDH-only first one) does not
      // reach the contact store — the Signal-sealed one after convergence does.
      if (take.contact) this.contactCb?.(take.noName ? { ...info, displayName: NO_NAME } : info, c.roomId);
      // 374-A: den öffentlichen P-256-Identitäts-Schlüssel der Gegenseite
      // lokal lernen (auch wenn sie KEIN Kontakt ist) — die Cross-Owner-
      // Cloud braucht ihn, um eine Datei verschlüsselt für ein Haus-
      // Mitglied abzulegen, ohne ihn aus dem Server-Verzeichnis zu ziehen.
      // Nur lernen, wenn der Schlüssel self-zertifiziert (454ax) UND die
      // behauptete ID die erwartete Pair-Room-Gegenseite ist.
      if (take.learnKey) {
        try {
          const { storeLearnedIdentityKey } = await import('@/app/lib/learned-identity-keys');
          // 2943 (K MED 2): a withheld name also drops the cached one.
          storeLearnedIdentityKey(info.deviceId, info.publicKeyJwk, info.displayName,
            take.dropName ? { dropName: true } : undefined);
        } catch { /* ignorieren */ }
      }
      // 802 (4.77): Empfangs-Bestätigungs-Fähigkeit der Gegenseite merken — erst
      // NACH der 454ax-Selbstzertifizierung und nur für die erwartete Pair-Room-
      // Gegenseite. Steuert, ob die neuen Delivery-Steuerpakete + die Datei-Quittung
      // rausgehen (peerSupportsDelivery).
      if (take.caps) {
        {
          c.peerDeliveryCapable = caps.deliveryCapable;
          c.peerHaveCapable = caps.haveCapable;
          c.peerGroupAckCapable = caps.groupAckCapable; // 1758
          c.peerGroupAreaAckCapable = caps.groupAreaAckCapable; // 1758l
          c.peerGroupTimelineAckCapable = caps.groupTimelineAckCapable; // 1758m
          c.peerPlanAckCapable = caps.planAckCapable; // 1975
          c.peerSpreadAckCapable = caps.spreadAckCapable; // 1818
          c.peerAttachmentAckCapable = caps.attachmentAckCapable; // 2950q
          c.peerMomentSmallCapable = caps.momentSmallCapable; // 1490be
          c.peerMealSuggestionCapable = caps.mealSuggestionCapable; // 0.1.106
          c.peerGroupAreaSwitchAckCapable = caps.groupAreaSwitchAckCapable; // 4348d
          c.peerChatSignalAckCapable = caps.chatSignalAckCapable; // 4349
          c.peerRestoreAckCapable = caps.restoreAckCapable; // 4349b
          c.peerCalendarResyncAckCapable = caps.calendarResyncAckCapable; // 4349c
          c.peerHouseRelayAckCapable = caps.houseRelayAckCapable; // 4350a
          c.peerRoomTaskAckCapable = caps.roomTaskAckCapable; // 4350b
          c.peerShoppingAckCapable = caps.shoppingAckCapable; // 4350c
          c.peerPocketMoneyAckCapable = caps.pocketMoneyAckCapable; // 4350d
          c.peerFamilyRoundAckCapable = caps.familyRoundAckCapable; // 4350e
          // Card 0.70: welche Fassung des schlanken Umschlags sie liest — nur
          // eine ganze Zahl zählt, alles andere heißt „keine".
          c.peerCompactWire = caps.compactWire;
          // 1816: wer auf die Vorstellung gewartet hat, bekommt jetzt die Antwort.
          const waiters = this.haveCapWaiters.get(c.roomId);
          if (waiters) {
            this.haveCapWaiters.delete(c.roomId);
            for (const w of waiters) w(c.peerHaveCapable === true);
          }
        }
      }
      // 379e: Live-Pre-Key-Bundle der Gegenseite prüfen + lernen. Nur, wenn
      // die behauptete Geräte-ID auch die erwartete Pair-Room-Gegenseite ist;
      // die Prüfung selbst bindet das Bundle self-zertifizierend an die ID.
      if (take.bundle) {
        {
          try {
            const { verifyAndStoreLearnedBundle } = await import('@/app/lib/signal/peer-bundle-store');
            const verified = await verifyAndStoreLearnedBundle(
              info.deviceId, info.publicKeyJwk, info.signalBundle!,
            );
            // 2943 (G MED 5) / 3534g: a peer that re-keyed (wiped its stores,
            // kept the account key) is re-anchored by Olm itself — a bundle
            // with another Olm identity key drops the old sessions at the next
            // encrypt, and its pre-key message is judged by the new bundle
            // (`olm/sessions.ts` `bind`).
            //
            // 3534e: a bundle with Olm keys moves the line to Olm. Both sides
            // may open an Olm session; Olm keeps several per peer.
            if (verified?.olm && !isOlmLine(c.signalSession)) {
              if (await this.chooseOlm(c, info.deviceId)) {
                console.debug(`[P2P] Olm-Leitung aus Live-Bundle gewählt (${c.roomId})`);
                void this.sendIdHandshake(c);
                this.flushAfterSignalConverged(c.roomId); // 454br
              }
            }
          } catch { /* ignorieren → ECDH-Fallback */ }
        }
      }
      // 379e/381: öffentliche MLS-KeyPackages der Gegenseite lernen (Pool
      // für den MLS-Add beim Gruppen-Bootstrap, ersetzt den Server-Vorrat).
      // Ab 381 ein Pool (`mlsKeyPackages`); `mlsKeyPackage` (Einzelwert) wird
      // für alte Clients weiter akzeptiert.
      {
        const learnedKps = caps.keyPackages as string[];
        if (take.keyPackages) {
          {
            try {
              const { storeLearnedKeyPackages } = await import('@/app/lib/mls/key-package');
              storeLearnedKeyPackages(info.deviceId, learnedKps);
            } catch { /* ignorieren */ }
          }
        }
      }
    } catch { /* ignorieren */ }
  }

  /**
   * 879: Nimmt eine große Datei im Strom-Modus an.
   *
   * Der Absender hat `size` mitgeschickt — er kann also fortsetzen. Wir melden
   * die Übertragung beim Stück-Speicher an, der uns sagt, was von einem früheren
   * Anlauf schon auf der Platte liegt, und antworten mit genau diesem
   * Wiederaufnahme-Punkt. Danach fließen die Stücke direkt auf die Platte; die
   * Datei liegt nie am Stück im Arbeitsspeicher.
   */
  private async beginStreamingFile(c: Conn, parsed: any): Promise<void> {
    const key = `${c.roomId}|${parsed.chunkId}`;
    // 2912w / 4931v: a text id, a finite size and a count that is none or the
    // size's — the disk store sizes its bookkeeping by it (`filerx` `streamStart`).
    const head = { chunkId: parsed.chunkId, size: parsed.size, totalChunks: parsed.totalChunks };
    let plan = fileRx<{ v?: 'none' | 'open'; need?: string[]; totalChunks?: number }>('streamStart', head);
    if (plan.need) plan = fileRx('streamStart', { ...head, f: { expected: chunkCountForSize(parsed.size) } });
    if (plan.v !== 'open') return;
    const totalChunks = plan.totalChunks as number;
    // SYNCHRON vor jedem await eintragen: die ersten Stücke können dicht hinter
    // dem Kopf ankommen und müssen den Strom-Modus schon sehen.
    this.streamingFiles.set(key, {
      tid: key,
      roomId: c.roomId,
      fileName: parsed.fileName,
      fileMime: parsed.fileMime,
      totalChunks,
      groupId: parsed.groupId,
      senderDeviceId: parsed.senderDeviceId,
      senderName: parsed.senderName,
      groupMeta: parsed.groupMeta,
      members: parsed.members,
      sentAt: readSentAt(parsed.at) ?? undefined,
    });
    this.announceFileStart(c.roomId, parsed, totalChunks);
    let fromIdx = 0;
    try {
      fromIdx = await beginIncoming({
        tid: key,
        fileName: parsed.fileName ?? '',
        fileMime: parsed.fileMime ?? '',
        size: parsed.size,
        totalChunks,
      });
    } catch (err) {
      // Stück-Speicher nicht offen (anderer Tab hält die alte Fassung): lieber
      // gar nicht annehmen als halb — der Absender behält die Datei in seiner
      // Outbox und versucht es beim nächsten Verbinden erneut.
      this.streamingFiles.delete(key);
      // 2943 (I MED 4): refused for good (too large, no storage, numbers that
      // do not fit) — a retry cannot help, so the sender is told and stops.
      // Same frame as the resume point (`file_resume`), with `refused` and
      // fromIdx -1: an older sender ignores a negative point and just times out.
      // 3522: refused for good — nothing more comes, the bubble goes.
      if (err instanceof IncomingRefusedError) this.announceFileEndAfter(c.roomId, parsed.chunkId);
      if (err instanceof IncomingRefusedError && this.isEncryptionReady(c)) {
        try {
          const reply = fileRx<string>('resumeReply', { chunkId: parsed.chunkId, refused: err.reason });
          c.channel.send(await this.encryptForConn(c, reply, 'file:resume'));
        } catch { /* best effort — the sender then retries and is refused again */ }
      }
      return;
    }
    if (this.isEncryptionReady(c)) {
      try {
        const reply = fileRx<string>('resumeReply', { chunkId: parsed.chunkId, fromIdx });
        c.channel.send(await this.encryptForConn(c, reply, 'file:resume'));
      } catch { /* ohne Antwort fängt der Absender bei 0 an — nur langsamer */ }
    }
    // 3522: a resume starts where the last try stopped; everything already
    // here (the last try failed only at assembling) completes at once.
    const resumed = fileRx<{ progress: number | null; complete: boolean }>('streamResumed', { fromIdx, totalChunks });
    if (resumed.progress !== null) this.announceFileProgress(c.roomId, parsed.chunkId, resumed.progress);
    if (resumed.complete) await this.completeStreamingFile(c, parsed.chunkId);
  }

  /** 879: Ein Stück einer großen Datei — direkt in den Stück-Speicher. */
  private async takeStreamingChunk(c: Conn, parsed: any): Promise<void> {
    const key = `${c.roomId}|${parsed.chunkId}`;
    const entry = this.streamingFiles.get(key);
    if (!entry) return;
    // 4931v: text data and a whole index (`filerx` `streamChunk`).
    const take = fileRx<{ take: boolean; progress: number | null }>('streamChunk', { dataIsText: typeof parsed.data === 'string', idx: parsed.idx, totalChunks: entry.totalChunks });
    if (!take.take) return;
    let ok = false;
    try {
      ok = await appendIncomingChunk(key, parsed.idx, base64ToBytes(parsed.data));
    } catch { ok = false; }
    if (!ok) {
      // Gerissen (zu große Lücke) oder Speicher-Fehler: abbrechen und die schon
      // abgelegten Teile LIEGEN LASSEN — der nächste Anlauf setzt dort auf.
      this.streamingFiles.delete(key);
      return;
    }
    this.announceFileProgress(c.roomId, parsed.chunkId, take.progress as number);
    if (isIncomingComplete(key)) await this.completeStreamingFile(c, parsed.chunkId);
  }

  /**
   * 3425bh: the received parts are dropped only once the handler has stored the
   * bytes — in WebKit the assembled blob reads from them (`finishIncoming`).
   */
  private releaseIncomingAfter(key: string, handled: Promise<unknown> | undefined): void {
    void Promise.resolve(handled).catch(() => {}).finally(() => { void dropIncoming(key); });
  }

  /** 879: Alle Stücke da — Datei zusammensetzen und als Nachricht melden. */
  private async completeStreamingFile(c: Conn, chunkId: string): Promise<void> {
    const key = `${c.roomId}|${chunkId}`;
    const entry = this.streamingFiles.get(key);
    if (!entry) return;
    this.streamingFiles.delete(key);
    const blob = await finishIncoming(key);
    if (!blob) {
      // Etwas fehlt oder die Größe stimmt nicht: nichts halb Fertiges melden.
      await dropIncoming(key);
      return;
    }
    const ts = clockStamp();
    // 4931v: text, kind, group and receipt are the core's (`filerx` `filed`).
    const shape = fileFiled({ fileName: entry.fileName, fileMime: entry.fileMime, room: entry.roomId, stream: true, groupId: entry.groupId });
    const base = {
      text: shape.text,
      timestamp: ts,
      type: shape.type,
      // Die Bytes reisen als Blob weiter, NICHT als DataURL: eine Zeichenkette
      // daraus zu bauen wäre genau die Grenze, die hier fällt.
      fileBlob: blob,
      fileName: entry.fileName,
      fileMime: entry.fileMime,
      senderMsgId: chunkId,
      sentAt: entry.sentAt,
    };
    if (shape.group) {
      const handledGroup = this.groupMessageCb?.(entry.roomId, {
        ...base,
        groupId: entry.groupId as string, // `shape.group`: a group id is there
        senderDeviceId: entry.senderDeviceId ?? '',
        senderName: entry.senderName ?? NO_NAME,
        groupMeta: entry.groupMeta,
        members: entry.members,
      });
      // 1758: die Kreis-Datei quittiert wie die 1:1-Datei — über denselben
      // `msg_ack`-Kanal, auf die chunkId (= msgId). Ohne sie räumte der
      // Absender das Foto aus seiner Warteschlange, sobald der Kanal die Bytes
      // genommen hatte. 1844: erst, wenn sie wirklich abgelegt ist.
      if (shape.ack) {
        this.ackWhenFiled(entry.roomId, [chunkId], handledGroup, 'message-ack');
      }
      this.releaseIncomingAfter(key, handledGroup);
      this.announceFileEndAfter(entry.roomId, chunkId, handledGroup);
      return;
    }
    const handled = this.messageCb?.(entry.roomId, base);
    this.releaseIncomingAfter(key, handled);
    this.announceFileEndAfter(entry.roomId, chunkId, handled);
    // 802 (4.77): Datei quittieren — der Absender räumt sie aus seiner Outbox.
    // 1844: erst, wenn der Empfangs-Handler sie abgelegt hat. Der Medien-Speicher
    // schreibt die Bytes asynchron; bis dahin gibt es nichts zu quittieren.
    if (shape.ack) {
      this.ackWhenFiled(entry.roomId, [chunkId], handled, 'message-ack');
    }
  }

  /**
   * 2943 (G MED 1): runs the frame handlers of one connection one after the
   * other (see `bindChannel`). A step that has not settled after
   * RX_STEP_MAX_MS releases the queue so one hung write cannot stall the line.
   */
  private enqueueRx(c: Conn, step: () => Promise<void>): void {
    const prev = c.rxChain ?? Promise.resolve();
    const next = prev.then(() => new Promise<void>((resolve) => {
      const run = step().catch(() => { /* handled inside */ });
      const timer = setTimeout(() => {
        // 2943 (G MED 1): released, but still running — a chunk frame that
        // finds no buffer waits for these steps before it gives up
        // (`awaitRxOverrun`), so the order does not hang on the timeout.
        const overrun = (c.rxOverrun ??= new Set());
        overrun.add(run);
        void run.finally(() => overrun.delete(run));
        resolve();
      }, RX_STEP_MAX_MS);
      void run.finally(() => { clearTimeout(timer); resolve(); });
    }));
    c.rxChain = next;
    void next.finally(() => { if (c.rxChain === next) c.rxChain = undefined; });
  }

  /**
   * 2943 (G MED 1): a chunk frame whose buffer is missing waits for the frame
   * steps the queue released by timeout while they were still running — one of
   * them may be the start frame that registers it. Returns at once when none.
   */
  private async awaitRxOverrun(c: Conn): Promise<void> {
    const overrun = c.rxOverrun;
    if (!overrun || overrun.size === 0) return;
    await Promise.all([...overrun]);
  }

  /**
   * 2943 (G MED 1): registers the chunk buffer of a moment/attachment start
   * frame SYNCHRONOUSLY, so the chunks behind it find it once the start step
   * is through. 3004 (L3): called AFTER the awaited actor proof
   * (`absorbGroupActorProof`) of the same frame, because the attachment admit
   * check reads what that proof records. Returns the buffer key, or null if
   * the frame is no start frame with chunks.
   */
  private registerStartBuffer(c: Conn, t: unknown, text: string): { map: Map<string, unknown>; key: string } | null {
    if (t !== 'moment_start' && t !== 'attachment_start') return null;
    try {
      // 4931i: a moment's head is judged by the core (`momentrx` `start`);
      // here the receive bound, the buffers and the sweep it asks for.
      if (t === 'moment_start') {
        const f: Record<string, unknown> = {};
        type Plan = { v?: 'none' | 'hold' | 'refuse' | 'open'; need?: string[]; key?: string; held?: string; kind?: MomentMediaKind; bytes?: number; momentId?: string; totalChunks?: number; mediaBytes?: unknown;
          resumed?: boolean; small?: { originalBytes: number } | null; ob?: string | null; moment?: string | null; sweepMs?: number };
        let plan: Plan = {};
        for (let round = 0; round < 5; round++) {
          plan = momentRx<Plan>('start', { t, text, room: c.roomId, hasAdmit: !!this.momentMediaAdmitCb, f });
          if (plan.v) break;
          for (const name of plan.need ?? []) {
            if (name === 'bytes') f.bytes = momentHeadBytes(plan.totalChunks as number, plan.mediaBytes);
            else if (name === 'verdict') f.verdict = this.momentMediaAdmitCb!(c.roomId, { momentId: JSON.parse(plan.momentId as string), kind: plan.kind as MomentMediaKind, bytes: plan.bytes as number });
            else if (name === 'room') {
              const key = JSON.parse(plan.key as string) as string;
              this.momentHeld.delete(key);
              this.sweepMomentBuffers();
              f.perRoom = [...this.momentBuffers.keys()].filter((k) => k.startsWith(`${c.roomId}|`)).length;
              f.hasKey = this.momentBuffers.has(key);
              const before = this.momentBuffers.get(key);
              f.before = before ? { totalChunks: before.totalChunks, small: !!before.small, mediaKind: before.mediaKind, mediaBytes: before.mediaBytes ?? null } : null;
            }
          }
        }
        const key = plan.key ? JSON.parse(plan.key) as string : '';
        if (plan.v === 'hold') {
          // 1490af: a medium this device does not take in gets no buffer at all.
          this.momentBuffers.delete(key);
          this.momentHeld.set(key, JSON.parse(plan.held as string));
          return null;
        }
        if (plan.v !== 'open') return null;
        if (!this.momentSweepTimer) {
          this.momentSweepTimer = setInterval(() => this.sweepMomentBuffers(), plan.sweepMs);
          (this.momentSweepTimer as { unref?: () => void }).unref?.();
        }
        const before = this.momentBuffers.get(key);
        const mediaBytes = plan.mediaBytes === null ? undefined : plan.mediaBytes as number;
        this.momentBuffers.set(key, {
          moment: plan.moment === null || plan.moment === undefined ? undefined : JSON.parse(plan.moment),
          totalChunks: plan.totalChunks as number,
          // Sparse (1490l): only arrived chunks take memory, whatever the count.
          chunks: plan.resumed ? before!.chunks : new Map(),
          received: plan.resumed ? before!.received : 0,
          mediaKind: plan.kind as MomentMediaKind,
          ...(mediaBytes !== undefined ? { mediaBytes } : {}),
          lastAt: Date.now(),
          ...(plan.small ? { small: { originalBytes: plan.small.originalBytes } } : {}),
          // 1758l: die Kennung reist mit dem Kopf; quittiert wird erst,
          // wenn der ganze Moment abgelegt ist.
          ...(plan.ob ? { ob: JSON.parse(plan.ob) } : {}),
        });
        return { map: this.momentBuffers, key };
      }
      {
        // 2944e #2 / 4931u: the head is read, idle buffers go, the container is
        // asked and the line's cap holds before a buffer is laid — the core's
        // (`attachrx`).
        type Head = { senderDeviceId: string; attachmentId: string; mime: string; groupId: string; scope?: 'group' | 'task'; totalChunks: number; ob?: string };
        const ask = (f?: Record<string, unknown>) => attachRx<{ v?: 'none' | 'open' | 'refuse'; need?: string[]; key?: string; head?: string }>('start', { t, text, room: c.roomId, ...(f ? { f } : {}) });
        const first = ask();
        if (!first.need) return null;
        const head = JSON.parse(first.head as string) as Head;
        this.sweepAttachmentBuffers();
        const key = JSON.parse(first.key as string) as string;
        const perRoom = [...this.attachmentBuffers.keys()].filter((k) => k.startsWith(`${c.roomId}|`)).length;
        const admitted = this.attachmentAdmitCb ? this.attachmentAdmitCb(c.roomId, head) : false;
        if (ask({ perRoom, hasKey: this.attachmentBuffers.has(key), admitted }).v !== 'open') return null;
        this.attachmentBuffers.set(key, {
          senderDeviceId: head.senderDeviceId, mime: head.mime, groupId: head.groupId,
          scope: head.scope,
          totalChunks: head.totalChunks, chunks: new Array(head.totalChunks).fill(''), received: 0,
          lastAt: Date.now(),
          // 2950q: quittiert wird erst, wenn der ganze Anhang abgelegt ist.
          ...(head.ob ? { ob: head.ob } : {}),
        });
        return { map: this.attachmentBuffers, key };
      }
    } catch { /* not parseable — the branch below ignores it as well */ }
    return null;
  }

  /**
   * Ein Anhang-Stück (11.20) in seinen Puffer legen; mit dem letzten geht der
   * ganze Anhang an den Empfangs-Handler. 2950q: eigene Methode, damit der
   * Quittungs-Weg (`_ob` → erst quittieren, wenn er liegt) messbar ist.
   */
  /**
   * A moment chunk into its buffer; with the last one the whole moment goes to
   * the moment handler. 3005x: own method so the chunk bound is measurable —
   * a chunk longer than MOMENT_CHUNK_CHARS drops the whole buffer (no sender
   * of ours makes one), an accepted chunk refreshes the idle clock.
   */
  private async absorbMomentChunk(c: Conn, text: string): Promise<void> {
    const chunk = JSON.parse(text) as MomentChunkMessage;
    // 4931i: the chunk's shape, bound and progress are the core's (`momentrx`).
    const shape = momentRx<{ v: 'none' | 'chunk'; key?: string; dataLen?: number | null; tooLong?: boolean }>('chunk', { text, room: c.roomId });
    if (shape.v !== 'chunk') return;
    const key = JSON.parse(shape.key as string) as string;
    if (!this.momentBuffers.has(key)) await this.awaitRxOverrun(c); // 2943 (G MED 1)
    const buf = this.momentBuffers.get(key);
    if (!buf || shape.dataLen === null || shape.dataLen === undefined) return;
    if (shape.tooLong) {
      this.momentBuffers.delete(key);
      return;
    }
    const add = momentRx<{ add: boolean; received?: number; progress?: boolean; complete?: boolean }>('chunkAdd', {
      idx: chunk.idx, totalChunks: buf.totalChunks, has: typeof chunk.idx === 'number' && buf.chunks.has(chunk.idx), received: buf.received, small: !!buf.small,
    });
    if (add.add) {
      buf.chunks.set(chunk.idx, chunk.data);
      buf.received = add.received as number;
      buf.lastAt = Date.now();
      // 1490bd: one report per whole percent — a 300-MB video is ~29,000 chunks.
      if (this.momentProgressCb && add.progress) {
        this.momentProgressCb(chunk.momentId, buf.received, buf.totalChunks);
      }
      if (add.complete) {
        this.momentBuffers.delete(key);
        let media = '';
        for (let i = 0; i < buf.totalChunks; i++) media += buf.chunks.get(i);
        // 1490be: a small version is an image whatever the moment holds; its kind travels beside it.
        const field = momentRx<'photo' | 'video' | 'audio'>('postField', { small: !!buf.small, kind: buf.mediaKind });
        const filed = buf.small
          ? this.momentPostCb?.(c.roomId, { ...buf.moment, photo: media }, undefined, { kind: buf.mediaKind, originalBytes: buf.small.originalBytes })
          : this.momentPostCb?.(c.roomId, { ...buf.moment, [field]: media });
        if (buf.ob) this.ackWhenFiled(c.roomId, [buf.ob], filed, 'door-ack'); // 1758l
      }
    }
  }

  private async absorbAttachmentChunk(c: Conn, text: string): Promise<void> {
    const chunk = JSON.parse(text) as AttachmentChunkMessage;
    // 4931u: the chunk's shape, bound, index and completion are the core's (`attachrx`).
    const shape = attachRx<{ v: 'none' | 'chunk'; key?: string }>('chunk', { text, room: c.roomId });
    if (shape.v === 'chunk') {
      const key = JSON.parse(shape.key as string) as string;
      if (!this.attachmentBuffers.has(key)) await this.awaitRxOverrun(c); // 2943 (G MED 1)
      const buf = this.attachmentBuffers.get(key);
      const add = buf ? attachRx<{ add: boolean; received?: number; complete?: boolean }>('chunkAdd', {
        idx: chunk.idx, totalChunks: buf.totalChunks, empty: typeof chunk.idx === 'number' && buf.chunks[chunk.idx] === '', received: buf.received,
      }) : { add: false };
      if (buf && add.add) {
        buf.chunks[chunk.idx] = chunk.data;
        buf.received = add.received as number;
        buf.lastAt = Date.now();
        if (add.complete) {
          this.attachmentBuffers.delete(key);
          const filed = this.attachmentCb?.(c.roomId, {
            senderDeviceId: buf.senderDeviceId, attachmentId: chunk.attachmentId,
            mime: buf.mime, groupId: buf.groupId, scope: buf.scope, dataUrl: buf.chunks.join(''),
          });
          // 2950q: die Quittung hängt am Speicher — ein voller Speicher
          // schweigt, und der Absender schickt den Anhang wieder.
          if (buf.ob) this.ackWhenFiled(c.roomId, [buf.ob], filed, 'door-ack');
        }
      }
    }
  }

  private bindChannel(c: Conn, ch: RTCDataChannel) {
    c.channel = ch;
    // Card 0.70: Binär-Rahmen als ArrayBuffer, nicht als Blob — ein Blob müsste
    // erst gelesen werden, und die Reihenfolge der Rahmen hinge dann am Lesen.
    ch.binaryType = 'arraybuffer';

    ch.onopen = () => {
      logDiag('connection', 'data channel open', `room=${diagShortId(c.roomId)}`); // 564b
      // 4703s: a new channel is a new chance — the once-a-minute limit of the
      // two Olm wedge repairs starts afresh, so a transient frame of the old
      // channel cannot use up the repair the new one needs.
      c.olmReintroAt = undefined;
      c.olmRestartAt = undefined;
      if (!c.destroyed) { this.cancelRenegotiate(c, true); this.setStatus(c, 'connected'); }
      // Identitäts-Handshake → gegenseitiger Kontakt-Austausch
      void this.sendIdHandshake(c);
    };

    ch.onclose = () => {
      logDiag('connection', 'data channel close', `room=${diagShortId(c.roomId)}`); // 564b
      // 2912w: the async close of a replaced channel must not flip the new one.
      if (c.channel !== ch) return;
      // 2943dl: what went into this channel just now cannot be acknowledged
      // over it any more — the resend after the reconnect must not wait for it.
      forgetFreshSendsOfClosedLine(c.roomId);
      // 680: Nur wenn der Kanal aus dem Stand 'connected' wegbricht (nicht bei
      // eigenem teardown — da ist der Status schon 'waiting'/'handshake'), den
      // Wiederaufbau anstoßen; sonst bliebe der Room bei lebendem Signaling
      // dauerhaft ohne Kanal.
      if (!c.destroyed && c.status === 'connected') {
        this.setStatus(c, 'waiting');
        this.scheduleRenegotiate(c);
      }
    };

    // 2943 (G MED 1): frames of ONE channel are handled strictly in arrival
    // order. A start frame (moment_start / attachment_start / file_start) can
    // carry an actor proof whose check awaits a signature and IndexedDB, while
    // the chunk frames behind it would pass at once — they found no buffer and
    // were dropped silently, so the transfer never completed. The same order
    // also guarantees that the id frame (with the bundle) is filed before the
    // PreKey message that relies on it. A hung handler does not freeze the
    // line: after RX_STEP_MAX_MS the next frame goes on.
    ch.onmessage = ({ data }) => { this.enqueueRx(c, () => this.handleFrame(c, data)); };
  }

  /**
   * One frame of a pair line — opened here, or (4220ba) already opened: a
   * packet a contact handed to my Nest while this device was away
   * ({@link ingestFromNest}). Either way it goes through the same checks
   * (blocked, unknown sender) and the same handlers below.
   */
  private async handleFrame(c: Conn, data: any, opened?: OpenedLineFrame): Promise<void> {
      if (c.destroyed) return;
      if (!opened && !c.sessionKey && !c.signalSession) return;

      // 1146b: Eingehende Pakete von blockierten Sendern oder — wenn
      // `unknown_policy === 'block'` — von Sendern ausserhalb der Kontaktliste
      // werden hier sofort verworfen. Kein Decrypt, kein UI-Eintrag, kein
      // Sound. Sender-ID aus der sortierten Pair-Room-ID `id1:id2` ableiten.
      // 301-Gruppen-Ausnahme: ist der unbekannte Sender Mitglied einer
      // gemeinsamen Chat-Gruppe, wird er NICHT früh verworfen — stattdessen
      // setzt `dropUnknownNonGroup` ein Flag, das nach dem Decrypt nur seine
      // Nicht-Gruppen-Pakete fallenlässt (Gruppen-Pakete kommen durch).
      // 3404g (Aras 3404f): a stranger's packet under `block` is opened in
      // memory only to read its delivery id, acknowledged, and dropped.
      let verdict: SenderVerdict = 'pass';
      try {
        verdict = senderVerdict(c.roomId, ownIdentityForRoom(c.roomId)?.deviceId);
      } catch { /* defensive — bei Fehler weiter, nicht versehentlich blockieren */ }
      if (verdict === 'blocked') return;

      try {
        const { text, innerMsg: msg } = opened ?? await this.decryptForConn(c, data);

        // 4936o: a stranger's call frame is the calls rule's, not the messages
        // rule's — it goes on to `dispatchCallSignal`, whose gate
        // (`shouldDropIncomingFrom` → „Anrufe von Unbekannten" + self-unlock)
        // drops it silently there unless both let it through.
        const onward = verdict === 'pass' ? 'pass' : rxGate<'pass' | 'drop' | 'ack' | 'ackRing'>('frame', { verdict, t: msg.t, text });
        if (onward === 'ack' || onward === 'ackRing') {
          // 3509ao: a group call frame from someone who is no contact and in
          // no group of mine vouched for — said in the call diagnostics.
          if (onward === 'ackRing') logCallDiag('Gruppen-Klingeln verworfen', `grund=fremd-kein-mitglied von=${diagShortId(this.peerForRoom(c.roomId) ?? '')}`);
          this.acknowledgeDroppedStranger(c.roomId, text);
          return;
        }
        if (onward === 'drop') return;

        // 1477: Der Konto-Beleg eines Zweitgeräts — hier aufgenommen und NICHT
        // in den zwölf Gruppen-Handlern darunter (**S12**), damit auch der
        // nächste Gruppen-Weg ihn bekommt, ohne dass jemand daran denkt.
        //
        // Das `await` ist der Kern, nicht Beiwerk: jede Zustellung darunter
        // urteilt sofort danach über die Rechte des Absenders. Liefe die Prüfung
        // nebenher, käme das Ergebnis mal vor und mal nach dem Urteil an — der
        // Fehler wäre dann von der Laufzeit abhängig und nicht mehr reproduzierbar.
        // Ohne Beleg im Paket kostet der Aufruf eine Zeichenketten-Suche.
        await absorbGroupActorProof(text);

        // 2943 (G MED 1): the chunk buffer of a start frame is registered right
        // here, before any further await. 3004 (L3): AFTER the proof — the
        // attachment head is admitted on the sender's account binding
        // (`attachmentAdmitCb`), and a member's second device brings that very
        // binding in this frame. Admitted before it, its first attachment was
        // refused and every chunk dropped, after each restart again (the
        // binding is in memory only). The chunks behind cannot overtake this:
        // the receive queue runs the frames of a line in order, and one it
        // released by timeout is awaited by a chunk without buffer
        // (`awaitRxOverrun`). A proof that does not verify records nothing, so
        // the head is refused as before.
        this.registerStartBuffer(c, msg.t, text);

        if (msg.t === 'id') {
          await this.processIdFrame(c, text);
        } else if (msg.t === 'call') {
          this.noteCallFrameOpened(c.roomId, data);
          // N2 P2P step: read by the core (`p2p-signal.ts`) — the same reader as the relay's.
          const signal = readCallSignal(text) as CallSignal | null;
          if (signal) {
            // 448bs/666d: Dedup läuft jetzt zentral in dispatchCallSignal (nach dem
            // fail-closed-Gate). So brennt ein verworfenes Offer (ungeprüfte Leitung)
            // seinen Nonce nicht — die 2s-Wiederholung kommt nach Session-Konvergenz durch.
            console.log('[P2P] Call-Signal empfangen (DataChannel):', signal.action, 'callType:', signal.callType, 'hasCb:', !!this.callSignalCb);
            this.dispatchCallSignal(c, signal);
          } else console.error('[P2P] Call-Signal: kein Anruf-Signal');
        // 2943 (G MED 8): the `contact_remove` branch is gone — no sender in
        // the app produces that frame any more; `onContactRemoved` and its
        // handler in use-p2p-handlers went with it.
        } else if (msg.t === 'msg_ack') {
          // 448ag: Empfangs-Quittung des Empfängers — laufende Weck-Push-Timer für
          // diese IDs löschen (Zustellung bestätigt) und Status festschreiben.
          // 1818 (Card 0.81): ZWEI GESTALTEN, und die alte bleibt Zeichen für
          // Zeichen dieselbe — eine blanke Kennungs-Liste. Die neue trägt
          // daneben die Aussage „und von hier geht es an meine eigenen Geräte".
          // Ohne Aussage gilt NEIN: der Absender hält dann nichts zurück und
          // fächert auf wie bisher (**P16** — der sichere Zustand ist der, bei
          // dem jedes Gerät seine Sendung bekommt).
          try {
            // 4931f: both shapes are read by the core (`rx_in.rs`, `msgAck`).
            const ack = rxIn<{ ids: string; spreads: boolean } | null>('msgAck', { text });
            if (ack) await this.takeReceipts(c.roomId, JSON.parse(ack.ids) as string[], [], 'ack', ack.spreads);
          } catch { /* ignorieren */ }
        } else if (msg.t === 'pkt_ack') {
          // 802 (4.77): generische Paket-Quittung (Aufgaben/Listen) — der Absender
          // räumt die quittierten Warteschlangen-Einträge (removeTaskPendingByAckIds).
          try {
            const ids = rxIn<string | null>('pktAck', { text });
            if (ids !== null) await this.takeReceipts(c.roomId, [], JSON.parse(ids) as string[], 'ack');
          } catch { /* ignorieren */ }
        } else if (msg.t === 'delivery_have_request') {
          // 1816 (Card 0.69): „das habe ich für dich — hast du es schon?". Die
          // Antwort nennt nur gefragte Kennungen, die dieses Gerät in diesem Raum
          // schon QUITTIERT hat — allein aus dem Quittungs-Gedächtnis, nie aus dem
          // Verlauf (P9). Blockierte Absender kommen hier nicht an — der Riegel
          // oben hat ihr Paket schon vor dem Entschlüsseln verworfen.
          //
          // Der innere `_t` muss derselbe sein wie der Umschlag: der Riegel für
          // Unbekannte (`dropUnknownNonGroup`) liest den inneren, und ein Paket,
          // das sich innen als Kreis-Verkehr ausgibt, käme sonst an ihm vorbei
          // (Befund der Sicherheits-Prüfung). Und höchstens eine Antwort je Raum
          // in kurzem Abstand — eine Frage-Serie bekommt keine Antwort-Serie.
          try {
            // 4931f: the ask's shape is the core's (`rx_in.rs`, `haveRequest`).
            const ask = rxIn<{ pid: string; items: string | null } | null>('haveRequest', { text, room: c.roomId });
            const items = ask ? parseHaveItems(ask.items === null ? undefined : JSON.parse(ask.items)) : [];
            if (ask && items.length && shouldAnswerHaveRequest(c.roomId)) {
              await this.sendDeliveryHave(c.roomId, JSON.parse(ask.pid) as string, answerHaveItems(c.roomId, items));
            }
          } catch { /* ignorieren — der Fragende sendet nach */ }
        } else if (msg.t === 'delivery_have') {
          // 1816 (Card 0.69): die Antwort auf die eigene Frage. Geräumt wird über
          // denselben Weg wie eine Quittung, und NUR, wonach gefragt wurde.
          try {
            const answer = rxIn<{ pid: string | null; have: string | null } | null>('have', { text });
            if (!answer) return;
            const of = (t: string | null): unknown => (t === null ? undefined : JSON.parse(t));
            await applyHaveAnswer(c.roomId, of(answer.pid), of(answer.have), {
              messages: (ids) => this.takeReceipts(c.roomId, ids, [], 'ask'),
              packets: (ids) => this.takeReceipts(c.roomId, [], ids, 'ask'),
            });
          } catch { /* ignorieren — ohne gültige Antwort läuft die Uhr ab */ }
        } else if (msg.t === 'delivery_state_request') {
          // 802 (4.77): „was kam seit X?" — der Handler baut das Delta, rekonstruiert
          // die fehlenden Pakete aus den Domänen-Stores und liefert sie nach.
          try {
            const { since } = JSON.parse(text) as { since: number | null };
            this.deliveryStateRequestCb?.(c.roomId, typeof since === 'number' ? since : null);
          } catch { /* ignorieren */ }
        } else if (msg.t === 'delivery_state') {
          // 802 (4.77): gemeldeter Stand der Gegenseite — der Handler rückt den
          // eigenen Peer-Cursor vor (nur monoton aufwärts).
          try {
            const { maxSeq } = JSON.parse(text) as { maxSeq: number };
            if (typeof maxSeq === 'number') this.deliveryStateCb?.(c.roomId, maxSeq);
          } catch { /* ignorieren */ }
        } else if (msg.t === 'msg_edit') {
          // 4349: quittiert wird das Urteil des Handlers, nicht sein Aufruf (1844).
          try {
            const edit = JSON.parse(text) as Partial<ChatEditMessage>;
            const ob = typeof edit?._ob === 'string' && edit._ob ? edit._ob : null;
            const filed = typeof edit?.msgId === 'string' && edit.msgId && typeof edit.text === 'string' && edit.text
              ? this.messageEditCb?.(c.roomId, edit.msgId, edit.text)
              : neverFiled(CHAT_SIGNAL_MALFORMED_WHY);
            if (ob) this.ackWhenFiled(c.roomId, [ob], filed, 'door-ack');
          } catch { /* ignorieren — ohne Quittung kommt es wieder */ }
        } else if (msg.t === 'msg_delete') {
          try {
            const del = JSON.parse(text) as Partial<ChatDeleteMessage>;
            const ob = typeof del?._ob === 'string' && del._ob ? del._ob : null;
            const filed = typeof del?.msgId === 'string' && del.msgId
              ? this.messageDeleteCb?.(c.roomId, del.msgId)
              : neverFiled(CHAT_SIGNAL_MALFORMED_WHY);
            if (ob) this.ackWhenFiled(c.roomId, [ob], filed, 'door-ack');
          } catch { /* ignorieren — ohne Quittung kommt es wieder */ }
        } else if (msg.t === 'chat_clear') {
          let ob: string | null = null;
          try {
            const clear = JSON.parse(text) as Partial<ChatClearMessage> | null;
            ob = typeof clear?._ob === 'string' && clear._ob ? clear._ob : null;
          } catch { /* an old sender's body — the clear still counts */ }
          const filed = this.chatClearCb?.(c.roomId);
          if (ob) this.ackWhenFiled(c.roomId, [ob], filed, 'door-ack');
        } else if (msg.t === 'calendar_invite') {
          try {
            const invite = JSON.parse(text) as CalendarInviteMessage;
            if (invite._t === 'calendar_invite') {
              // 1844: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.calendarInviteCb?.(c.roomId, invite);
              if (invite._ob) this.ackWhenFiled(c.roomId, [invite._ob], filed, 'door-ack'); // 1645a
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'calendar_invite_cancel') {
          try {
            const cancel = JSON.parse(text) as CalendarInviteCancelMessage;
            if (cancel._t === 'calendar_invite_cancel') {
              // 1844: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.calendarInviteCancelCb?.(c.roomId, cancel);
              if (cancel._ob) this.ackWhenFiled(c.roomId, [cancel._ob], filed, 'door-ack'); // 1645a
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'calendar_rsvp') {
          try {
            const rsvp = JSON.parse(text) as CalendarRsvpMessage;
            if (rsvp._t === 'calendar_rsvp') {
              // 1740: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.calendarRsvpCb?.(c.roomId, rsvp);
              if (rsvp._ob) this.ackWhenFiled(c.roomId, [rsvp._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'calendar_proposal') {
          try {
            const proposal = JSON.parse(text) as CalendarProposalMessage;
            if (proposal._t === 'calendar_proposal') {
              // 1975: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.calendarProposalCb?.(c.roomId, proposal);
              if (proposal._ob) this.ackWhenFiled(c.roomId, [proposal._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'calendar_proposal_response') {
          try {
            const response = JSON.parse(text) as CalendarProposalResponseMessage;
            if (response._t === 'calendar_proposal_response') {
              // 1975: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.calendarProposalResponseCb?.(c.roomId, response);
              if (response._ob) this.ackWhenFiled(c.roomId, [response._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'slot_request' || msg.t === 'slot_response' || msg.t === 'slot_withdraw') {
          // 3300g: „Termin anfragen" is gone (5.33). An older client may still
          // send these packets; they are dropped here — never shown as chat
          // text — and receipted as „never filed", so the sender's outbox
          // stops retrying instead of sending them for a week.
          try {
            const packet = JSON.parse(text) as { _ob?: unknown };
            if (typeof packet._ob === 'string') {
              this.ackWhenFiled(c.roomId, [packet._ob], neverFiled(SLOT_REQUEST_GONE_WHY), 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'event_alternative_proposal') {
          try {
            const altMsg = JSON.parse(text) as EventAlternativeProposalMessage;
            if (altMsg._t === 'event_alternative_proposal') {
              // 1975: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.eventAlternativeProposalCb?.(c.roomId, altMsg);
              if (altMsg._ob) this.ackWhenFiled(c.roomId, [altMsg._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'booking_relay') {
          try {
            const relay = JSON.parse(text) as BookingRelayP2PMessage;
            if (relay._t === 'booking_relay') {
              // 4350a: the receipt id is no part of the Haus message; acknowledged once the handler took it in.
              const { _ob: ob, ...rest } = relay;
              const filed = this.bookingRelayCb?.(c.roomId, rest);
              if (typeof ob === 'string' && ob) this.ackWhenFiled(c.roomId, [ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'absence_relay') {
          try {
            const relay = JSON.parse(text) as AbsenceRelayP2PMessage;
            if (relay._t === 'absence_relay') {
              const { _ob: ob, ...rest } = relay;
              const filed = this.absenceRelayCb?.(c.roomId, rest);
              if (typeof ob === 'string' && ob) this.ackWhenFiled(c.roomId, [ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'moment_start') {
          try {
            const start = JSON.parse(text) as MomentStartMessage;
            if (start._t === 'moment_start' && start.momentId && isChunkCount(start.totalChunks, true)) {
              const heldKey = `${c.roomId}|${start.momentId}`;
              const held = start.totalChunks > 0 ? this.momentHeld.get(heldKey) : undefined;
              if (held) {
                // 1490af: filed WITHOUT its medium, and acknowledged — the
                // moment lies here; the bytes wait for the person's yes.
                this.momentHeld.delete(heldKey);
                const { sendId, ...why } = held;
                const filed = this.momentPostCb?.(c.roomId, start.moment, why);
                if (start._ob) this.ackWhenFiled(c.roomId, [start._ob], filed, 'door-ack');
                if (sendId) void this.sendMomentMediaHold(c.roomId, { _t: 'moment_media_hold', momentId: start.momentId, sendId });
              } else if (start.totalChunks <= 0) {
                // 1758l: quittiert wird das Urteil des Handlers (1844).
                const filed = this.momentPostCb?.(c.roomId, start.moment);
                if (start._ob) this.ackWhenFiled(c.roomId, [start._ob], filed, 'door-ack');
              }
              // totalChunks > 0: the buffer was registered right after the
              // actor proof (`registerStartBuffer`, 2943 G MED 1, 3004 L3).
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'moment_chunk') {
          try {
            await this.absorbMomentChunk(c, text);
          } catch { /* ignorieren */ }
        } else if (msg.t === 'moment_media_hold') {
          try {
            const hold = JSON.parse(text) as MomentMediaHoldMessage;
            // Only a transfer of mine that runs on THIS line can be stopped.
            if (hold._t === 'moment_media_hold' && typeof hold.sendId === 'string' && this.momentSends.get(hold.sendId) === c.roomId) {
              this.momentSendsHeld.add(hold.sendId);
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'moment_media_request') {
          try {
            const req = JSON.parse(text) as MomentMediaRequestMessage;
            if (req._t === 'moment_media_request' && typeof req.momentId === 'string' && req.momentId) this.momentMediaRequestCb?.(c.roomId, req);
          } catch { /* ignorieren */ }
        } else if (msg.t === 'attachment_start') {
          // 2943 (G MED 1, 3004 L3): registered right after the actor proof (`registerStartBuffer`).
        } else if (msg.t === 'attachment_chunk') {
          try {
            await this.absorbAttachmentChunk(c, text);
          } catch { /* ignorieren */ }
        } else if (msg.t === 'moment_revoke') {
          try {
            const revoke = JSON.parse(text) as MomentRevokeMessage;
            if (revoke._t === 'moment_revoke') {
              // 1758l: quittiert wird das Urteil des Handlers, nicht sein Aufruf (1844).
              const filed = this.momentRevokeCb?.(c.roomId, revoke);
              if (revoke._ob) this.ackWhenFiled(c.roomId, [revoke._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'moment_react') {
          try {
            const react = JSON.parse(text) as MomentReactMessage;
            if (react._t === 'moment_react') {
              // 1758l: quittiert wird das Urteil des Handlers, nicht sein Aufruf (1844).
              const filed = this.momentReactCb?.(c.roomId, react);
              if (react._ob) this.ackWhenFiled(c.roomId, [react._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'moment_comment') {
          try {
            const comment = JSON.parse(text) as MomentCommentMessage;
            if (comment._t === 'moment_comment') {
              // 1758l: quittiert wird das Urteil des Handlers, nicht sein Aufruf (1844).
              const filed = this.momentCommentCb?.(c.roomId, comment);
              if (comment._ob) this.ackWhenFiled(c.roomId, [comment._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'group_call_ring') {
          try {
            const ring = JSON.parse(text) as GroupCallRingMessage;
            if (ring._t === 'group_call_ring') this.groupCallRingCb?.(c.roomId, ring);
          } catch { /* ignorieren */ }
        } else if (msg.t === 'group_call_cancel') {
          try {
            const cancel = JSON.parse(text) as GroupCallCancelMessage;
            if (cancel._t === 'group_call_cancel') this.groupCallCancelCb?.(c.roomId, cancel);
          } catch { /* ignorieren */ }
        } else if (msg.t === 'group_call_live') {
          try {
            const live = JSON.parse(text) as GroupCallLiveMessage;
            if (live._t === 'group_call_live') this.groupCallLiveCb?.(c.roomId, live);
          } catch { /* ignorieren */ }
        } else if (msg.t === 'group_call_key') {
          try {
            const key = JSON.parse(text) as GroupCallKeyMessage;
            if (key._t === 'group_call_key') this.groupCallKeyCb?.(c.roomId, key);
          } catch { /* ignorieren */ }
        } else if (msg.t === 'pocket_money_config') {
          try {
            const pm = JSON.parse(text) as PocketMoneyConfigMessage & { _ob?: string };
            if (pm._t === 'pocket_money_config') {
              // 4350d: the receipt id is no part of the packet; acknowledged once the handler took it in.
              const { _ob: ob, ...rest } = pm;
              const filed = this.pocketMoneyConfigCb?.(c.roomId, rest);
              if (typeof ob === 'string' && ob) this.ackWhenFiled(c.roomId, [ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'group_areas') {
          try {
            const ga = JSON.parse(text) as GroupAreaConfigMessage;
            if (ga._t === 'group_areas') {
              // 4348d: quittiert wird das Urteil des Handlers, nicht sein Aufruf (1844).
              const filed = this.groupAreaConfigCb?.(c.roomId, ga);
              if (ga._ob) this.ackWhenFiled(c.roomId, [ga._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'pinboard_post') {
          try {
            const pb = JSON.parse(text) as PinboardMessage;
            if (pb._t === 'pinboard_post') {
              // 1758l: quittiert wird das Urteil des Handlers, nicht sein Aufruf (1844).
              const filed = this.pinboardCb?.(c.roomId, pb);
              if (pb._ob) this.ackWhenFiled(c.roomId, [pb._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'bring_list_post') {
          try {
            const bl = JSON.parse(text) as BringListMessage;
            if (bl._t === 'bring_list_post') {
              // 1758l: quittiert wird das Urteil des Handlers, nicht sein Aufruf (1844).
              const filed = this.bringListCb?.(c.roomId, bl);
              if (bl._ob) this.ackWhenFiled(c.roomId, [bl._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'meal_suggestion_post') {
          try {
            const ms = JSON.parse(text) as MealSuggestionMessage;
            if (ms._t === 'meal_suggestion_post') {
              const filed = this.mealSuggestionCb?.(c.roomId, ms);
              if (ms._ob) this.ackWhenFiled(c.roomId, [ms._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'food_offer_post') {
          try {
            const fo = JSON.parse(text) as FoodOfferMessage;
            if (fo._t === 'food_offer_post') {
              // The handler's verdict is acknowledged, not its call (as for „Wer bringt was").
              const filed = this.foodOfferCb?.(c.roomId, fo);
              if (fo._ob) this.ackWhenFiled(c.roomId, [fo._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'shopping_list_post') {
          try {
            const sl = JSON.parse(text) as ShoppingListMessage & { _ob?: string };
            if (sl._t === 'shopping_list_post') {
              // 4350c: the receipt id is no part of the list; acknowledged once the household took it in.
              const { _ob: ob, ...rest } = sl;
              const filed = this.shoppingListCb?.(c.roomId, rest);
              if (typeof ob === 'string' && ob) this.ackWhenFiled(c.roomId, [ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'poll_post') {
          try {
            const pl = JSON.parse(text) as PollMessage;
            if (pl._t === 'poll_post') {
              // 1758l: quittiert wird das Urteil des Handlers, nicht sein Aufruf (1844).
              const filed = this.pollCb?.(c.roomId, pl);
              if (pl._ob) this.ackWhenFiled(c.roomId, [pl._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'timetable_plan') {
          try {
            const tp = JSON.parse(text) as TimetablePlanMessage;
            if (tp._t === 'timetable_plan') {
              // 1758l: quittiert wird das Urteil des Handlers, nicht sein Aufruf (1844).
              const filed = this.timetableCb?.(c.roomId, tp);
              if (tp._ob) this.ackWhenFiled(c.roomId, [tp._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'cost_item') {
          try {
            const ci = JSON.parse(text) as CostItemMessage;
            if (ci._t === 'cost_item') {
              // 1758l: quittiert wird das Urteil des Handlers, nicht sein Aufruf (1844).
              const filed = this.costItemCb?.(c.roomId, ci);
              if (ci._ob) this.ackWhenFiled(c.roomId, [ci._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'budget_item') {
          try {
            const bi = JSON.parse(text) as BudgetItemMessage;
            if (bi._t === 'budget_item') {
              // 1758l: quittiert wird das Urteil des Handlers, nicht sein Aufruf (1844).
              const filed = this.budgetItemCb?.(c.roomId, bi);
              if (bi._ob) this.ackWhenFiled(c.roomId, [bi._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'pocket_money_entry') {
          try {
            const pm = JSON.parse(text) as PocketMoneyEntryMessage & { _ob?: string };
            if (pm._t === 'pocket_money_entry') {
              // 4350d: the receipt id is no part of the packet; acknowledged once the handler took it in.
              const { _ob: ob, ...rest } = pm;
              const filed = this.pocketMoneyEntryCb?.(c.roomId, rest);
              if (typeof ob === 'string' && ob) this.ackWhenFiled(c.roomId, [ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'pocket_money_request') {
          try {
            const pm = JSON.parse(text) as PocketMoneyRequestMessage & { _ob?: string };
            if (pm._t === 'pocket_money_request') {
              // 4350d: the receipt id is no part of the packet; acknowledged once the handler took it in.
              const { _ob: ob, ...rest } = pm;
              const filed = this.pocketMoneyRequestCb?.(c.roomId, rest);
              if (typeof ob === 'string' && ob) this.ackWhenFiled(c.roomId, [ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'family_reward') {
          try {
            const fr = JSON.parse(text) as FamilyRewardMessage;
            if (fr._t === 'family_reward') {
              // 1975: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.familyRewardCb?.(c.roomId, fr);
              if (fr._ob) this.ackWhenFiled(c.roomId, [fr._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'family_round') {
          try {
            const fr = JSON.parse(text) as FamilyRoundMessage & { _ob?: string };
            if (fr._t === 'family_round') {
              // 4350e: the receipt id is no part of the round; acknowledged once the handler judged it.
              const { _ob: ob, ...rest } = fr;
              const filed = this.familyRoundCb?.(c.roomId, rest);
              if (typeof ob === 'string' && ob) this.ackWhenFiled(c.roomId, [ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'family_group') {
          // Rückgebaute Sorte (Aras 1039b): ein noch nicht aktualisiertes Gerät
          // kann diesen Umschlag weiter schicken. Still verwerfen — nur nicht
          // durchfallen lassen, sonst landete er als roher Text im Chat.
        } else if (msg.t === 'task_invite') {
          try {
            const invite = JSON.parse(text) as TaskInviteMessage;
            if (invite._t === 'task_invite') {
              // 1844: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.taskInviteCb?.(c.roomId, invite);
              if (invite._ob) this.ackWhenFiled(c.roomId, [invite._ob], filed, 'door-ack'); // 802 (4.77)
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'task_status_update') {
          try {
            const update = JSON.parse(text) as TaskStatusUpdateMessage;
            if (update._t === 'task_status_update') {
              // 1844: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.taskStatusUpdateCb?.(c.roomId, update);
              if (update._ob) this.ackWhenFiled(c.roomId, [update._ob], filed, 'door-ack'); // 802 (4.77)
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'task_list_invite') {
          try {
            const invite = JSON.parse(text) as TaskListInviteMessage;
            if (invite._t === 'task_list_invite') {
              // 1844: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.taskListInviteCb?.(c.roomId, invite);
              if (invite._ob) this.ackWhenFiled(c.roomId, [invite._ob], filed, 'door-ack'); // 802 (4.77)
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'task_list_item_status') {
          try {
            const update = JSON.parse(text) as TaskListItemStatusMessage;
            if (update._t === 'task_list_item_status') {
              // 1844: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.taskListItemStatusCb?.(c.roomId, update);
              if (update._ob) this.ackWhenFiled(c.roomId, [update._ob], filed, 'door-ack'); // 802 (4.77)
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'task_list_invite_revoke') {
          try {
            const revoke = JSON.parse(text) as TaskListInviteRevokeMessage;
            if (revoke._t === 'task_list_invite_revoke') {
              // 1844: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.taskListInviteRevokeCb?.(c.roomId, revoke);
              if (revoke._ob) this.ackWhenFiled(c.roomId, [revoke._ob], filed, 'door-ack'); // 1645d
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'task_invite_revoke') {
          try {
            const revoke = JSON.parse(text) as TaskInviteRevokeMessage;
            if (revoke._t === 'task_invite_revoke') {
              // 1844: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.taskInviteRevokeCb?.(c.roomId, revoke);
              if (revoke._ob) this.ackWhenFiled(c.roomId, [revoke._ob], filed, 'door-ack'); // 802 (4.77)
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'task_invite_decline') {
          try {
            const decline = JSON.parse(text) as TaskInviteDeclineMessage;
            if (decline._t === 'task_invite_decline') {
              // 1844: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.taskInviteDeclineCb?.(c.roomId, decline);
              if (decline._ob) this.ackWhenFiled(c.roomId, [decline._ob], filed, 'door-ack'); // 802 (4.77)
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'task_approval_report') {
          try {
            const report = JSON.parse(text) as TaskApprovalReportMessage;
            if (report._t === 'task_approval_report') {
              // 1975: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.taskApprovalReportCb?.(c.roomId, report);
              if (report._ob) this.ackWhenFiled(c.roomId, [report._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'task_approval_decision') {
          try {
            const decision = JSON.parse(text) as TaskApprovalDecisionMessage;
            if (decision._t === 'task_approval_decision') {
              // 1975: quittiert wird das Urteil des Handlers, nicht sein Aufruf.
              const filed = this.taskApprovalDecisionCb?.(c.roomId, decision);
              if (decision._ob) this.ackWhenFiled(c.roomId, [decision._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'room_task_upsert') {
          try {
            const upsert = JSON.parse(text) as RoomTaskUpsertMessage & { _ob?: string };
            if (upsert._t === 'room_task_upsert') {
              // 4350b: the receipt id is no part of the room task; acknowledged once the room-task rules judged it.
              const { _ob: ob, ...rest } = upsert;
              const filed = this.roomTaskUpsertCb?.(c.roomId, rest);
              if (typeof ob === 'string' && ob) this.ackWhenFiled(c.roomId, [ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'room_task_remove') {
          try {
            const rem = JSON.parse(text) as RoomTaskRemoveMessage & { _ob?: string };
            if (rem._t === 'room_task_remove') {
              // 4350b: the receipt id is no part of the room task; acknowledged once the room-task rules judged it.
              const { _ob: ob, ...rest } = rem;
              const filed = this.roomTaskRemoveCb?.(c.roomId, rest);
              if (typeof ob === 'string' && ob) this.ackWhenFiled(c.roomId, [ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'room_task_comment') {
          try {
            const cmt = JSON.parse(text) as RoomTaskCommentMessage & { _ob?: string };
            if (cmt._t === 'room_task_comment') {
              // 4350b: the receipt id is no part of the room task; acknowledged once the room-task rules judged it.
              const { _ob: ob, ...rest } = cmt;
              const filed = this.roomTaskCommentCb?.(c.roomId, rest);
              if (typeof ob === 'string' && ob) this.ackWhenFiled(c.roomId, [ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'group_event') {
          try {
            const evt = JSON.parse(text) as P2PGroupEvent;
            if (evt._t === 'group_event' && evt.groupId) {
              // 1758m: quittiert wird das Urteil des Handlers, nicht sein Aufruf (1844).
              const filed = this.groupEventCb?.(c.roomId, evt);
              if (evt._ob) this.ackWhenFiled(c.roomId, [evt._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'mls_welcome') {
          // 380a: direkt P2P zugestelltes MLS-Welcome — Empfänger tritt der
          // Gruppe bei (handleIncomingWelcome → joinFromWelcome via Callback).
          try {
            const inner = JSON.parse(text) as MlsWelcomeInner;
            if (inner?.v === 1 && typeof inner.welcome === 'string' && inner.spaceId) {
              const taken = this.mlsWelcomeCb?.(c.roomId, inner);
              // 4354m: from the Nest it counts as filed only once the house took it.
              this.nestIngestVerdicts?.push(Promise.resolve(taken).then((v) => v === true).catch(() => false));
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'profile_share') {
          try {
            const share = JSON.parse(text) as ProfileShareMessage;
            if (share._t === 'profile_share' && share.senderDeviceId && (share.profile || share.deleted || share.avatarChunk)) {
              this.profileShareCb?.(c.roomId, share);
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'device_roster') {
          try {
            const roster = JSON.parse(text) as DeviceRosterMessage;
            if (roster._t === 'device_roster' && roster.senderDeviceId && Array.isArray(roster.devices) && roster.updatedAt) {
              this.deviceRosterCb?.(c.roomId, roster);
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'history_restore_request') {
          try {
            const req = JSON.parse(text) as HistoryRestoreRequestMessage;
            if (req._t === 'history_restore_request' && req.requestId) {
              // 4349b: quittiert wird das Urteil des Handlers, nicht sein Aufruf (1844).
              const filed = this.historyRestoreRequestCb?.(c.roomId, req);
              if (typeof req._ob === 'string' && req._ob) this.ackWhenFiled(c.roomId, [req._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'history_restore_chunk') {
          try {
            const chunk = JSON.parse(text) as HistoryRestoreChunkMessage;
            if (chunk._t === 'history_restore_chunk' && chunk.requestId) {
              // 4349b: acknowledged only once the history is complete (the handler's verdict).
              const filed = this.historyRestoreChunkCb?.(c.roomId, chunk);
              if (typeof chunk._ob === 'string' && chunk._ob) this.ackWhenFiled(c.roomId, [chunk._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'calendar_resync_offer') {
          try {
            const offer = JSON.parse(text) as CalendarResyncOfferMessage;
            if (offer._t === 'calendar_resync_offer' && offer.requestId) {
              // 4349c: acknowledged with the last packet, once it was taken in (the handler's verdict).
              const filed = this.calendarResyncOfferCb?.(c.roomId, offer);
              if (typeof offer._ob === 'string' && offer._ob) this.ackWhenFiled(c.roomId, [offer._ob], filed, 'door-ack');
            }
          } catch { /* ignorieren */ }
        } else if (msg.t === 'file') {
          // Chunked File-Transfer — 4931v: what a frame is, the counts and the
          // message a whole file becomes are the core's (`filerx`).
          try {
            const parsed = JSON.parse(text);
            type Frame = { v?: 'none' | 'refused' | 'resume' | 'stream' | 'streamChunk' | 'start' | 'chunk'; need?: string[]; key?: string; chunkId?: string; reason?: IncomingRefusal; fromIdx?: number | null; group?: boolean; totalChunks?: number };
            let frame = fileRx<Frame>('frame', { text, room: c.roomId });
            if (frame.need) frame = fileRx<Frame>('frame', { text, room: c.roomId, f: { streaming: this.streamingFiles.has(JSON.parse(frame.key as string) as string) } });
            const key = frame.key ? JSON.parse(frame.key) as string : '';
            // 879: der Wiederaufnahme-Punkt der Gegenseite auf unser `file_start`;
            // 2943 (I MED 4): or the receiver refused the file for good.
            if (frame.v === 'refused') {
              this.takeFileRefusal(c.roomId, JSON.parse(frame.chunkId as string) as string, frame.reason as IncomingRefusal);
              return;
            }
            if (frame.v === 'resume') {
              const waiter = this.fileResumeWaiters.get(key);
              if (waiter && frame.fromIdx !== null && frame.fromIdx !== undefined) waiter(frame.fromIdx);
              return;
            }
            // 879: Strom-Modus — der Absender hat `size` mitgeschickt, also kann
            // er fortsetzen. Die Stücke wandern sofort auf die Platte statt sich
            // im Arbeitsspeicher zu sammeln; damit gibt es keine Größen-Grenze
            // mehr. Ohne `size` bleibt es beim bisherigen Weg (alter Absender).
            if (frame.v === 'stream') {
              await this.beginStreamingFile(c, parsed);
              return;
            }
            if (frame.v === 'streamChunk') {
              await this.takeStreamingChunk(c, parsed);
              return;
            }
            // 2943 (G MED 8) / 2912w: legacy buffered starts — the peer-set count
            // is bounded (by the core) before an array of that size is allocated.
            if (frame.v === 'start' && frame.group) {
              if (!this.groupFileBuffers) this.groupFileBuffers = new Map();
              this.groupFileBuffers.set(key, {
                fileName: parsed.fileName, fileMime: parsed.fileMime,
                totalChunks: frame.totalChunks as number, chunks: new Array(frame.totalChunks as number).fill(null),
                received: 0, roomId: c.roomId,
                groupId: parsed.groupId,
                senderDeviceId: parsed.senderDeviceId,
                senderName: parsed.senderName,
                groupMeta: parsed.groupMeta,
                members: parsed.members,
                sentAt: readSentAt(parsed.at) ?? undefined,
              });
              this.announceFileStart(c.roomId, parsed, frame.totalChunks as number);
            } else if (frame.v === 'chunk' && frame.group) {
              const buf = this.groupFileBuffers?.get(key);
              const add = buf ? fileRx<{ add: boolean; received?: number; complete?: boolean }>('chunkAdd', { empty: buf.chunks[parsed.idx] === null, received: buf.received, totalChunks: buf.totalChunks }) : null;
              if (buf && add?.add) {
                buf.chunks[parsed.idx] = parsed.data;
                buf.received = add.received as number;
                this.announceFileProgress(c.roomId, parsed.chunkId, buf.received);
                if (add.complete) {
                  const fileData = buf.chunks.join('');
                  const ts = clockStamp();
                  const shape = fileFiled({ fileName: buf.fileName, fileMime: buf.fileMime, room: c.roomId, stream: false });
                  const handledGroupFile = this.groupMessageCb?.(buf.roomId, {
                    text: shape.text,
                    timestamp: ts,
                    type: shape.type,
                    fileData: shape.dataPrefix + fileData,
                    fileName: buf.fileName,
                    fileMime: buf.fileMime,
                    senderMsgId: parsed.chunkId,
                    groupId: buf.groupId,
                    senderDeviceId: buf.senderDeviceId,
                    senderName: buf.senderName,
                    groupMeta: buf.groupMeta,
                    members: buf.members,
                    sentAt: buf.sentAt,
                  });
                  // 1758: auch der gepufferte Alt-Weg quittiert — sonst haengt
                  // die Zusage an der Fassung des ABSENDERS (nur wer `size`
                  // mitschickt, laeuft in den Strom-Modus daneben).
                  if (shape.ack) {
                    this.ackWhenFiled(buf.roomId, [parsed.chunkId], handledGroupFile, 'message-ack');
                  }
                  this.announceFileEndAfter(c.roomId, parsed.chunkId, handledGroupFile);
                  this.groupFileBuffers!.delete(key);
                }
              }
            } else if (frame.v === 'start') {
              // Neuen Transfer starten
              if (!this.fileBuffers) this.fileBuffers = new Map();
              this.fileBuffers.set(key, { // 2912w: per line, like the group map
                fileName: parsed.fileName, fileMime: parsed.fileMime,
                totalChunks: frame.totalChunks as number, chunks: new Array(frame.totalChunks as number).fill(null),
                received: 0, roomId: c.roomId,
                sentAt: readSentAt(parsed.at) ?? undefined,
              });
              this.announceFileStart(c.roomId, parsed, frame.totalChunks as number);
            } else if (frame.v === 'chunk') {
              const buf = this.fileBuffers?.get(key);
              const add = buf ? fileRx<{ add: boolean; received?: number; complete?: boolean }>('chunkAdd', { empty: buf.chunks[parsed.idx] === null, received: buf.received, totalChunks: buf.totalChunks }) : null;
              if (buf && add?.add) {
                buf.chunks[parsed.idx] = parsed.data;
                buf.received = add.received as number;
                this.announceFileProgress(c.roomId, parsed.chunkId, buf.received);
                // Alle Chunks empfangen → zusammensetzen
                if (add.complete) {
                  const fileData = buf.chunks.join('');
                  const ts = clockStamp();
                  const shape = fileFiled({ fileName: buf.fileName, fileMime: buf.fileMime, room: c.roomId, stream: false });
                  const handled = this.messageCb?.(buf.roomId, {
                    text: shape.text,
                    timestamp: ts,
                    type: shape.type,
                    fileData: shape.dataPrefix + fileData,
                    fileName: buf.fileName,
                    fileMime: buf.fileMime,
                    senderMsgId: parsed.chunkId,
                    sentAt: buf.sentAt,
                  });
                  // 802 (4.77): 1:1-Datei quittieren — über denselben `msg_ack`-Kanal
                  // wie Text (ID = chunkId = msgId). Der Absender räumt daraufhin die
                  // Datei aus seiner Outbox (onDeliveryAck → removePendingFiles).
                  if (shape.ack) {
                    this.ackWhenFiled(buf.roomId, [parsed.chunkId], handled, 'message-ack');
                  }
                  this.announceFileEndAfter(c.roomId, parsed.chunkId, handled);
                  this.fileBuffers!.delete(key);
                }
              }
            }
          } catch { /* ignorieren */ }
        } else {
          // Reguläre Chat-Nachricht oder Datei
          const ts = clockStamp();
          try {
            const parsed = JSON.parse(text);
            // 507b: Sicherheitsnetz gegen geleakte Steuerpakete. Hat das Paket
            // unterwegs seinen Envelope-Typ verloren (Transport-Race um 503/506)
            // und landet hier im Chat-Fallback, darf ein internes `_t`-Steuerpaket
            // NIE als rohes JSON in der Unterhaltung erscheinen.
            if (isInternalControlType(parsed?._t)) {
              // device_roster nachträglich auf den richtigen Kanal heben, damit der
              // Multi-Device-Abgleich trotz verlorenem Envelope-Typ greift.
              if (
                parsed._t === 'device_roster' && parsed.senderDeviceId &&
                Array.isArray(parsed.devices) && parsed.updatedAt
              ) {
                this.deviceRosterCb?.(c.roomId, parsed as DeviceRosterMessage);
              }
              // Alle übrigen Steuerpakete still verwerfen — nie als Chat rendern.
              return;
            }
            if (parsed._t === 'file') {
              const isAudio = parsed.fileMime?.startsWith('audio/') || /^voice\./i.test(parsed.fileName ?? '');
              this.messageCb?.(c.roomId, {
                text: isAudio ? 'Sprachnachricht' : (parsed.fileName ?? 'Datei'),
                timestamp: ts,
                type: parsed.fileMime?.startsWith('image/') ? 'image' : isAudio ? 'audio' : 'file',
                fileData: parsed.fileData,
                fileName: parsed.fileName,
                fileMime: parsed.fileMime,
              });
            } else if (parsed._t === 'group_msg' && parsed.id && parsed.groupId) {
              // 1188: Gruppen-Fanout-Text-Nachricht. Empfänger schreibt in den
              // Gruppen-Verlauf statt in den 1:1-Verlauf.
              const handledGroup = this.groupMessageCb?.(c.roomId, {
                text: parsed.text,
                timestamp: ts,
                senderMsgId: parsed.id,
                groupId: parsed.groupId,
                senderDeviceId: parsed.senderDeviceId,
                senderName: parsed.senderName,
                groupMeta: parsed.groupMeta,
                members: parsed.members,
                // The sender's send time — clamped by the handler, as for `msg`.
                sentAt: readSentAt(parsed.at) ?? undefined,
                reply: readWireReply(parsed.re) ?? undefined,
              });
              // 1758: DIE KREIS-QUITTUNG. Bis hierher echote dieser Zweig
              // NICHTS zurück (gemessen 1758a) — der Absender räumte seinen
              // Warteschlangen-Eintrag darum auf den eigenen Sende-Erfolg hin,
              // und der sagt nur, dass der Datenkanal die Bytes genommen hat.
              // Es ist dieselbe Quittung wie beim 1:1-Text, auf dieselbe Kennung
              // (`msg_ack` auf die msgId); der Absender findet damit den Eintrag
              // im Paar-Raum dieses Mitglieds, und genau dieses eine Mitglied
              // ist es, für das sie etwas beweist. Ein Kreis-Text an fünf
              // Mitglieder hat fünf Einträge und bekommt fünf Quittungen.
              // 1844: erst, wenn der Empfangs-Handler sie abgelegt hat.
              this.ackWhenFiled(c.roomId, [parsed.id], handledGroup, 'message-ack');
            } else if (parsed._t === 'msg' && parsed.id) {
              // Nachricht mit Sender-ID → für Lesebestätigungen.
              // 1155d: optionale relatedTaskId/relatedTaskTitle markieren die
              // Nachricht als Container-Diskussions-Kommentar.
              const incoming: P2PIncomingMessage = {
                text: parsed.text,
                timestamp: ts,
                senderMsgId: parsed.id,
              };
              // The sender's send time — the handler clamps it against this
              // device's clock and the chat's previous message.
              const sentAt = readSentAt(parsed.at);
              if (sentAt !== null) incoming.sentAt = sentAt;
              const reply = readWireReply(parsed.re);
              if (reply) incoming.reply = reply;
              if (parsed.cb === 1) incoming.callback = true;
              if (parsed.relatedTaskId) {
                incoming.type = 'task_discussion_marker';
                incoming.relatedTaskId = parsed.relatedTaskId;
                incoming.relatedTaskTitle = parsed.relatedTaskTitle;
              }
              const handled = this.messageCb?.(c.roomId, incoming);
              // 448ag: Automatische Empfangs-Quittung zurück an den Absender —
              // beweist, dass diese (lebende) Gegenseite die Nachricht hat, sodass
              // der Absender seinen Weck-Push-Timer löscht. 1844: sie geht erst
              // hinaus, wenn der Handler die Nachricht abgelegt hat — er ist
              // `async` und hat vor dem Verlaufs-Schreiber ein `await`.
              this.ackWhenFiled(c.roomId, [parsed.id], handled, 'message-ack');
            } else {
              this.messageCb?.(c.roomId, { text, timestamp: ts });
            }
          } catch {
            // 539a: Auch ein NICHT (mehr) sauber parsebares internes Steuerpaket
            // (abgeschnittenes/fragmentiertes Frame, verlorener Envelope-Typ) darf
            // nie als rohes `{"_t":"device_roster",…}` in der Unterhaltung landen.
            // Das Objekt-Netz oben greift nur bei gültigem JSON; dieser String-
            // Marker fängt den Rest ab, bevor er als Chat gerendert wird.
            if (looksLikeInternalControlText(text)) return;
            // Kein JSON → normaler Text
            this.messageCb?.(c.roomId, { text, timestamp: ts });
          }
        }
      } catch { /* Entschlüsselungsfehler → verwerfen */ }
  }

  /**
   * Waits until the channel's send buffer is low again (above 64 kB it takes
   * no more, below 16 kB it goes on) — the one wait of every chunked send.
   * A channel that closes or is replaced ends the wait (2912w); the next send
   * finds it closed. One that stays open but does not drain for
   * {@link SEND_DRAIN_STALL_MS} is closed here and the send fails (3522ay).
   */
  private async awaitSendDrain(c: Conn): Promise<void> {
    const ch = c.channel;
    if (!ch || ch.bufferedAmount <= 64_000) return;
    const drained = await new Promise<boolean>((resolve) => {
      let low = ch.bufferedAmount;
      let movedAt = Date.now();
      const check = () => {
        if (c.channel !== ch || ch.readyState !== 'open' || ch.bufferedAmount < 16_000) { resolve(true); return; }
        if (ch.bufferedAmount < low) { low = ch.bufferedAmount; movedAt = Date.now(); }
        if (Date.now() - movedAt >= SEND_DRAIN_STALL_MS) { resolve(false); return; }
        setTimeout(check, 10);
      };
      check();
    });
    if (drained) return;
    logDiag('connection', 'send stalled, line closed', `room=${diagShortId(c.roomId)} buffered=${ch.bufferedAmount}`);
    ch.close();
    // 4222g: what `onclose` does, done now. A stuck channel's close event can
    // come much later (#163: 50 s, together with „peer disconnected") — all that
    // time the room counted as connected with no channel that carries, and every
    // send into it failed. Afterwards `onclose` finds the room no longer
    // 'connected' and starts nothing twice.
    if (c.channel === ch && !c.destroyed && c.status === 'connected') {
      forgetFreshSendsOfClosedLine(c.roomId);
      this.setStatus(c, 'waiting');
      this.scheduleRenegotiate(c);
    }
    throw new Error('channel_stalled');
  }

  /** RTCPeerConnection + DataChannel aufräumen, WS bleibt offen */
  private teardownPeer(c: Conn) {
    // 1816: die Fähigkeit zur Nachfrage gilt für DIESE Sitzung. Bliebe sie über
    // einen Abriss stehen, ginge die Frage an eine Gegenseite, die inzwischen
    // eine ältere Fassung fahren kann — dort erschiene sie als Chat-Text (Befund
    // der Korrektheits-Prüfung). Die nächste Vorstellung setzt sie neu.
    c.peerHaveCapable = undefined;
    // 1758: dasselbe für die Kreis-Quittung — bliebe sie über einen Abriss
    // stehen, merkte eine Kreis-Datei für eine inzwischen ältere Gegenseite
    // vorab vor und ginge bei jedem Wiederverbinden komplett neu hinaus.
    c.peerGroupAckCapable = undefined;
    c.peerGroupAreaAckCapable = undefined; // 1758l
    c.peerMealSuggestionCapable = undefined; // 0.1.106
    c.peerGroupTimelineAckCapable = undefined; // 1758m
    c.peerSpreadAckCapable = undefined; // 1818
    c.peerAttachmentAckCapable = undefined; // 2950q
    c.peerMomentSmallCapable = undefined; // 1490be
    // Card 0.70: dasselbe für den schlanken Umschlag — ein Binär-Rahmen an eine
    // inzwischen ältere Fassung würde dort still verworfen.
    c.peerCompactWire = undefined;
    // 2943 (G LOW 9): the delivery/plan capabilities are per session as well.
    c.peerDeliveryCapable = undefined;
    c.peerPlanAckCapable = undefined;
    c.signalProven = undefined; // 2943 (G MED 8): a new channel starts open again
    c.channel?.close();
    c.channel = null;
    c.pc?.close();
    c.pc = null;
    c.sessionKey = null;
    c._ephKP = null;
    c.pendingIce = []; // 538: Trickle-ICE-Puffer für den nächsten Handshake leeren
    c.pendingIdRelay = []; // 3309: and the introductions held for it
  }
}
