import { listenEarly } from "@/app/lib/early-events";
import { handRoomTaskToNodes } from "@/app/lib/node-room-tasks";
import { mirrorRoomTaskComment, mirrorRoomTaskRemoval, roomTaskTargets } from "@/app/lib/room-task-devices";
import { useEffect } from "react";
import type { UserIdentity } from "@/app/auth/identity";
import { kreisIdentity } from "@/app/lib/identities/kreis-identity";
import { hausIdentity, ownIdentityForDevice } from "@/app/lib/identities/haus-identity";
import { itemSpeaker } from "@/app/lib/identities/item-identity";
import { getSigningKey } from "@/app/auth/identity";
import { ownShareableName, ownShareableNameAs } from "@/app/lib/app-helpers";
import { sendWakeup, type WakeupKind } from "@/app/lib/signal/push-wakeup";
import { addMomentPending, addMomentPendingMany, removeMomentPending, inlineMomentMedia, momentSmallForWire, sendingGroupIdOfMoment, type Moment } from '@/app/lib/moments';
import { addPocketMoneyPending, removePocketMoneyPending, type PocketMoneyPending, type PocketMoneyConfig, type PocketMoneyEntry, type PocketMoneyRequest } from '@/app/lib/pocket-money';
import { addFamilyRoundPending, removeFamilyRoundPending, type FamilyRound } from '@/app/lib/family-round';
import {
  addNestAnswerPending, addNestInvitePending, removeNestAnswerPending, removeNestInvitePending,
  NEST_INVITE_ANSWER_SEND_EVENT, NEST_INVITE_SEND_EVENT, type NestInvite, type NestInviteAnswer,
} from '@/app/lib/nest/nest-invite';
import type { PocketMoneyConfigMessage, PocketMoneyEntryMessage, PocketMoneyRequestMessage, FamilyRoundMessage, NestInviteMessage, NestInviteAnswerMessage } from '@/app/lib/p2p-manager';
import type { MomentRevokeMessage, MomentReactMessage, MomentCommentMessage } from '@/app/lib/p2p-manager';
import { deriveRoomId } from "@/app/auth/share";
import { idWithoutLine } from "@/app/lib/line-ready";
import { deliver, makeAckId, receiptIdToward, type AckId, type DeliveryKind, type DeliveryTarget } from "@/app/lib/delivery-pipeline";
import { sendDeliveryWake, type DeliveryWaker } from "@/app/lib/delivery-push";
import type { P2PManager } from "@/app/lib/p2p-manager";

/**
 * Ein Wert je Ziel, genau EINMAL gebaut (Deckblatt 1661, Schritt C).
 *
 * Die Zustell-Tür ruft `park` und `send` getrennt; beide brauchen aber DASSELBE
 * Paket — dieselbe Ack-Kennung, dieselbe Einladung. Vorher stand es als eine
 * lokale Variable in der Schleife; hier ist es dieselbe Zusage in einer Form,
 * die die Tür nicht sehen muss.
 */
function jeZiel<T>(bauen: (target: DeliveryTarget) => T): (target: DeliveryTarget) => T {
  const gebaut = new Map<string, T>();
  return (target) => {
    let wert = gebaut.get(target.deviceId);
    if (wert === undefined) {
      wert = bauen(target);
      gebaut.set(target.deviceId, wert);
    }
    return wert;
  };
}

// 1645a: `makeAckId` steht jetzt an der Zustell-Tür. Wer durch sie geht, bekommt
// die Kennung aus seiner ZEILE gereicht; hier wird sie nur noch für die Sorten
// selbst gemintet, die (noch) nicht durch die Tür laufen.
import type { CalendarEvent } from "@/app/types";
import {
  addCalendarPending,
  removeCalendarPending,
  buildCalendarInviteMessage,
  flushCalendarPendingQueue,
  listPendingRooms,
  type PendingCalendarItem,
  invitationReceiverOf,
} from "@/app/lib/calendar-invitations";
import {
  addTaskPending,
  removeTaskPending,
  pendingItemKey as pendingTaskItemKey,
  type PendingTaskItem,
  listTaskPendingRooms,
  flushTaskPendingQueue,
  taskInviteGroups,
  ownAnswerSilenced,
} from "@/app/lib/task-invitations";
import { othersOnly } from "@/app/lib/delivery-targets";
import { recordContactSend, markPacketSent, packetKey } from "@/app/lib/contact-delivery";
import { savePendingMessage, updateMessagesStatus } from "@/app/lib/chats";
import {
  addRoomTaskPending,
  removeRoomTaskPending,
  roomTaskPendingKey,
  listRoomTaskPendingRooms,
  flushRoomTaskPendingQueue,
  sendRoomTaskItem,
  type PendingRoomTaskItem,
} from "@/app/lib/room-task-pending";
import {
  addBookingPending,
  removeBookingPending,
  bookingPendingKey,
  listBookingPendingRooms,
  flushBookingPendingQueue,
} from "@/app/lib/booking-pending";
import {
  addAbsencePending,
  removeAbsencePending,
  absencePendingKey,
  listAbsencePendingRooms,
  flushAbsencePendingQueue,
} from "@/app/lib/absence-pending";
import type { BookingRelayMessage, AbsenceRelayMessage } from "@/app/types";
import type {
  CalendarInviteMessage,
  TaskInviteMessage,
  TaskStatusUpdateMessage,
  TaskListInviteMessage,
  TaskListItemStatusMessage,
  TaskListInviteRevokeMessage,
  TaskInviteRevokeMessage,
  TaskInviteDeclineMessage,
  TaskApprovalReportMessage,
  TaskApprovalDecisionMessage,
  RoomTaskUpsertMessage,
  RoomTaskRemoveMessage,
  RoomTaskCommentMessage,
  GroupAreaConfigMessage,
  PinboardMessage,
  BringListMessage,
  FoodOfferMessage,
  MealSuggestionMessage,
  ShoppingListMessage,
  PollMessage,
  TimetablePlanMessage,
  CostItemMessage,
  BudgetItemMessage,
  PointsItemMessage,
} from "@/app/lib/p2p-manager";
import { addGroupAreasPending, removeGroupAreasPending, type GroupAreaConfig } from "@/app/lib/group-areas";
import { addPinboardPending, removePinboardPending, type PinboardEntry } from "@/app/lib/pinboard";
import { addBringPending, removeBringPending, type BringList } from "@/app/lib/bring-list";
import { addFoodPending, removeFoodPending, FOOD_SEND_EVENT, type FoodOffer } from "@/app/lib/food-offers";
import { addMealSuggestionPending, removeMealSuggestionPending, MEAL_SUGGESTION_SEND_EVENT, type MealSuggestion } from "@/app/lib/meal-suggestions";
import { addShoppingPending, removeShoppingPending } from "@/app/lib/shopping-list";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { distributeOnMemberChange } from "@/app/lib/booking-sync";
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";
import type { ShoppingListPayload } from "@/app/types";
import { addPollPending, removePollPending, type Poll } from "@/app/lib/poll";
import { addTimetablePending, removeTimetablePending, type TimetablePlan } from "@/app/lib/group-timetable";
import { addCostPending, removeCostPending, type Expense, type Settlement, type CostItemKind } from "@/app/lib/cost-split";
import { addHouseChatPending, flushHouseChat, houseChatLoad, houseChatQueue, sendHouseChatLoad, SEND_HOUSE_CHAT_EVENT, type SendHouseChat } from "@/app/lib/house-chat-post";
import { HOUSE_DOORS_KNOWN, houseWire } from "@/app/lib/house-closed";
import { flushHousePoints, housePointsQueue, housePointsWire, SEND_HOUSE_POINTS_EVENT, type SendHousePoints } from "@/app/lib/house-points";
import { addPointsPending, removePointsPending, SEND_POINTS_EVENT, type SendPoints } from "@/app/lib/group-points";
import { addBudgetPending, removeBudgetPending, type BudgetConfig, type BudgetEntry, type BudgetItemKind } from "@/app/lib/group-budget";
import { addAttachmentPending, removeAttachmentPending, withdrawTaskAttachments } from "@/app/lib/group-attachments";
import { noteDoorSend } from "@/app/lib/resend-spacing";
import { claimSendRoomIssuer } from '@/app/lib/send-room';
import { momentCommentWithOwnNameGated, momentRevokeWithOwnNameGated, momentWithOwnNameGated, ownNameTo, taskInviteWithOwnNameGated, taskListInviteWithOwnNameGated, withOwnNameField } from '@/app/lib/own-name-gate';

/**
 * DER EINMAL-AUSWEIS FÜR DAS ERSTE SENDEN EINES AUFGABEN-KOMMENTARS.
 *
 * Der Kommentar geht heute an der Zustell-Tür vorbei (Deckblatt 1851 misst, ob
 * er an andere Geräte gehört als eine Nachricht). Sein Sende-Weg verlangt aber
 * einen Ausweis, denn er schickt Einträge der Sorte `message` — ein Nachsenden,
 * das ihn direkt ruft, ginge sonst ohne Meldung hinaus. Also stellt sich das
 * erste Senden hier seinen Ausweis selbst aus, und der gilt für GENAU EIN
 * Senden. Die Herkunft holt dieses Modul beim Laden; kein anderes kann sie
 * haben. Wandert der Kommentar durch die Tür, fällt diese Herkunft weg.
 */
const beforeDoorIssuer = claimSendRoomIssuer('before-door');
if (import.meta.hot) import.meta.hot.dispose(() => beforeDoorIssuer.release());

/**
 * Calendar/Task/Room-Task outbox: listens to `aregoland-send-*` CustomEvents
 * from the calendar/task screens, fans out to peers via the P2P manager and
 * queues pending items for re-send on reconnect.
 *
 * Also drains all already-buffered pending items on mount.
 */
export function useCalendarSyncOutbox(opts: {
  identity: UserIdentity | null;
  manager: P2PManager;
}) {
  const { identity, manager } = opts;

  useEffect(() => {
    if (!identity) return;
    const myDeviceId = identity.deviceId;
    // 1187: der Name, der mit Einladungen, Zu-/Absagen und Familien-Paketen
    // rausgeht — eigener Name, sonst AL-ID. Der rohe Blob-Wert ist bei einem
    // Konto ohne Namen leer (961) und stünde beim Empfänger als leere Zeile.
    const myName = ownShareableName();
    const signingKey = getSigningKey(identity);

    // 746 (B2): Empfänger einer nicht-live-zugestellten Alltag-Freigabe wecken —
    // INHALTSFREI (nur Typ-Tag). Die eigentliche Sache reist weiter P2P über die
    // Pending-Queue; der Weckruf sorgt nur dafür, dass die geschlossene App online
    // kommt und die generische Meldung („Neuer Termin"/„Neue Aufgabe"/„Neue Liste")
    // baut. Rückzüge/Absagen wecken mit 'revoke' STILL (keine Meldung — eine
    // „Neue Aufgabe" für eine Löschung wäre falsch), die Zustell-Kette ist dieselbe.
    // Best-effort, pro Empfänger gedrosselt (Fehler geschluckt).
    const wakePeer = (peerId: string, kind: WakeupKind) => {
      if (peerId === myDeviceId) return;
      void sendWakeup(myDeviceId, signingKey, peerId, identity.publicKeyJwk, kind);
    };

    // 3301 (H5c, rule A): what belongs to a Kreis group goes out as the own
    // identity that group knows — its device (the rooms), its key (the wake),
    // never the page's. `null` = nobody of this device may speak there (a
    // profile's group whose keys are not here): nothing goes.
    // 1661 (Schritt C): `waker` is the same waking for the kinds that go through
    // the delivery door — WHOM and WITH WHAT the row says there, here stands
    // only with which device and which key it wakes.
    const sideOf = (who: UserIdentity) => {
      const key = getSigningKey(who);
      return {
        myDeviceId: who.deviceId,
        myName: who.deviceId === identity.deviceId ? myName : ownShareableNameAs(who.deviceId),
        waker: { deviceId: who.deviceId, publicKeyJwk: who.publicKeyJwk, signingKey: key } as DeliveryWaker,
        wakePeer: (peerId: string, kind: WakeupKind) => {
          if (peerId === who.deviceId) return;
          void sendWakeup(who.deviceId, key, peerId, who.publicKeyJwk, kind);
        },
      };
    };
    // 3301 (H5c): what is shared with contacts goes as the own identity the item
    // names (its organizer, my member entry, the identity it came to): an own
    // device id → that identity's side; a profile's device whose keys are not
    // here → `null`, nothing goes; anything else → the page.
    const selfSide = (deviceId: string | null | undefined) => {
      if (!deviceId || deviceId === identity.deviceId) return sideOf(identity);
      const who = ownIdentityForDevice(deviceId);
      if (who) return sideOf(who);
      return itemSpeaker([deviceId], identity.deviceId) === '' ? null : sideOf(identity);
    };
    // 3301 (H5c): a Haus's booking, absence and room tasks go as the identity
    // that Haus knows (H1) — its device, rooms and wake key.
    const hausSide = (spaceId: string | null | undefined) => {
      const who = hausIdentity(spaceId);
      return who ? sideOf(who) : null;
    };
    /** The actor a task/list packet names (its sender, else the member it speaks for). */
    const actorOf = (msg: { senderDeviceId?: string; deviceId?: string }) => msg.senderDeviceId ?? msg.deviceId;
    const groupSide = (groupId: string | null | undefined) => {
      if (!groupId) return sideOf(identity);
      const who = kreisIdentity(groupId);
      return who ? sideOf(who) : null;
    };

    /**
     * 1975: BLEIBT DIESER EINTRAG NACH GELUNGENEM SENDEN LIEGEN?
     *
     * Die acht Sorten dieses Hooks gehen nicht durch die Zustell-Tür — ihr
     * Transport bleibt beim Feature (die Zeile BESCHREIBT ihn, `PAIR_ANCHOR_WHY`).
     * Also beantwortet diese Stelle, was die Tür sonst je Ziel beantwortet: bei
     * einer Gegenseite, die quittiert, räumt nur ihre Quittung; bei einer von
     * vor 1975 räumt der eigene Sende-Erfolg, hier und beim Nachsenden gleich.
     * Gefragt wird die Spalte, nicht ein Merkmal direkt — wer die Zeile ändert,
     * ändert damit diese Stelle mit (**A20**).
     */
    const wartetAufQuittung = (kind: DeliveryKind, roomId: string, ackId: string): boolean =>
      receiptIdToward(kind, ackId, manager.peerSupportsPlanAck(roomId)) !== null;

    /**
     * 3642au item 2: the FIRST send of the nine kinds whose transport stays at
     * the feature (1874) — `calendar-rsvp`, `-proposal`, `-proposal-response`,
     * `-counter`, `task-status`, `-decline`, `-approval-report`,
     * `-approval-decision`, `-list-item-status`. They do not
     * pass the door, so nothing noted their send, and the flush's spacing
     * (15 s, doubling, `resend-spacing.ts`) found no record and resent at the
     * next wave. A send the line took is noted here under the receipt id the
     * flush asks with — the same `receiptIdToward` (none towards a peer whose
     * own send success clears the entry: nothing to space).
     */
    const sendFirst = async (kind: DeliveryKind, roomId: string, ackId: string, send: () => Promise<boolean>): Promise<boolean> => {
      const startedAt = Date.now();
      const sent = await send();
      if (sent) noteDoorSend(kind, roomId, receiptIdToward(kind, ackId, manager.peerSupportsPlanAck(roomId)), startedAt);
      return sent;
    };

    const onSendInvite = async (e: Event) => {
      const detail = (e as CustomEvent<{ event: CalendarEvent; inviteeDeviceIds: string[] }>).detail;
      if (!detail?.event || !detail?.inviteeDeviceIds) return;
      // 4098: the calendar queue's rules (and the invitations) are card 5's, in the core's cards module.
      if (!cardsReady()) await whenCards();
      const ev = detail.event;
      const side = selfSide(ev.organizerDeviceId); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker, myName } = side;
      // Was beim Eingeladenen ankommt, entscheidet `buildCalendarInviteMessage`
      // — samt Privacy-Shield (1179). Die Form steht bei der Warteschlange und
      // nicht hier, weil der Delta-Nachlieferer dieselbe braucht (1645a).
      //
      // 1661 (Schritt C): durch die Zustell-Tür, Zeile `calendar`.
      //
      // 1645a: die Zeile trägt jetzt die HALTBARKEIT der Aufgabe — vorgemerkt
      // VOR dem Senden, mit Quittungs-Kennung, in der Sende-Historie, mit
      // Delta-Nachlieferer. Was hier steht, ist deshalb nicht die Reihenfolge:
      // die entscheidet die Tür aus der Zeile. Hier stehen nur die Bytes und die
      // Speicher-Griffe.
      //
      // `ack` kommt von der Tür, weil die ZEILE sagt, dass es eine gibt
      // (`clearedBy: "ack"`) — `park` und `send` bekommen für dasselbe Ziel
      // dieselbe. Genau das war der Defekt: das Minten war Sache der
      // Sende-Stelle, die Aufgabe daneben tat es, der Termin nicht.
      //
      // Das Paket wird je Ziel EINMAL gebaut (`jeZiel`) — die Privacy-Shield-
      // Whitelist (1179) macht es je Empfänger verschieden, und der Eintrag in
      // der Warteschlange muss genau das Paket tragen, das hinausgegangen ist.
      const einladung = jeZiel((t): CalendarInviteMessage => ({
        ...buildCalendarInviteMessage(ev, t.deviceId, myName, myDeviceId),
      }));
      const mitAck = (t: DeliveryTarget, ack: AckId): CalendarInviteMessage =>
        ack ? { ...einladung(t), _ob: ack } : einladung(t);
      await deliver("calendar", { fromDeviceId: myDeviceId, anchors: detail.inviteeDeviceIds }, {
        send: (t, ack) => manager.sendCalendarInvite(t.room, mitAck(t, ack)),
        park: (t, ack) => {
          const item: PendingCalendarItem = {
            kind: 'invite', eventId: ev.id, invite: mitAck(t, ack), ackId: ack ?? undefined,
          };
          addCalendarPending(t.roomId, item);
        },
        // Die Sende-Historie — der dritte Riegel. Ohne sie findet der
        // Delta-Nachlieferer beim Wiedersehen nichts, was er nachreichen
        // müsste; die Zeile sagt `upfront`, gebucht wird also schon beim
        // Vormerken (der „gesendet"-Marker ist dort die Resend-Drossel).
        note: (t, phase) => {
          if (phase === "queued") recordContactSend(t.roomId, 'calendar_invite', ev.id);
          else markPacketSent(packetKey(t.roomId, 'calendar_invite', ev.id));
        },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    // 142b: Einladungs-Absage (Organizer → Eingeladene) — beim Löschen eines
    // Termins oder beim Entfernen von Eingeladenen. Empfänger ruft removeInvitation.
    // Weck-Ruf mit 'revoke' (STILL), nicht 'calendar': sonst stünde beim
    // Ausgeladenen „Neuer Termin" für eine Absage. Ohne Weck-Ruf bliebe der
    // Termin samt Erinnerung unbegrenzt lange stehen, bis sich beide zufällig
    // treffen (flushAllPending).
    const onSendInviteCancel = async (e: Event) => {
      const detail = (e as CustomEvent<{ eventId: string; inviteeDeviceIds: string[]; origin?: 'deleted' | 'removed'; senderDeviceId?: string; deletedAt?: string }>).detail;
      if (!detail?.eventId || !detail?.inviteeDeviceIds) return;
      // 4098: the calendar queue's rules (and the invitations) are card 5's, in the core's cards module.
      if (!cardsReady()) await whenCards();
      const side = selfSide(detail.senderDeviceId); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
      // 817h: origin (deleted/removed) + Organizer-Absender mitgeben, damit der
      // Empfänger den Behalten/Löschen-Banner konto-gebunden zeigen kann.
      const cancel = {
        _t: 'calendar_invite_cancel' as const,
        eventId: detail.eventId,
        senderDeviceId: detail.senderDeviceId,
        origin: detail.origin,
        deletedAt: detail.deletedAt,
      };
      // 1645a: EIGENE Zeile `calendar-revoke` statt `calendar` mit `revoke: true`.
      // Der Maßstab dafür ist unverändert (1661m) — ein Rückzug teilt die Zeile
      // seiner Einladung nur, wenn er sich in KEINER Spalte von ihr
      // unterscheidet. Bis 1645a stimmte das; seitdem hat die Einladung einen
      // Delta-Nachlieferer, den die Absage nicht haben kann (nach dem Löschen
      // fehlt der Termin, aus dem sie sich rekonstruieren ließe).
      //
      // Die STILLE Weck-Sorte kommt weiter aus der Zeile (`kind: "revoke"`),
      // jetzt aus der eigenen statt aus dem `onRevoke` der Einladung.
      //
      // Die Haltbarkeit ist die des Aufgaben-Rückzugs: vorgemerkt VOR dem
      // Senden, geräumt von der Empfangs-Quittung. Eine verlorene Absage lässt
      // beim Empfänger einen Termin stehen, der nicht mehr gilt — dieselbe
      // Klasse Fehler wie die verlorene Einladung.
      await deliver("calendar-revoke", { fromDeviceId: myDeviceId, anchors: detail.inviteeDeviceIds }, {
        send: (t, ack) => manager.sendCalendarInviteCancel(t.room, ack ? { ...cancel, _ob: ack } : cancel),
        park: (t, ack) => {
          const item: PendingCalendarItem = {
            kind: 'invite_cancel',
            eventId: detail.eventId,
            cancel: ack ? { ...cancel, _ob: ack } : cancel,
            ackId: ack ?? undefined,
          };
          addCalendarPending(t.roomId, item);
        },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    const onSendRsvp = async (e: Event) => {
      const detail = (e as CustomEvent<{ eventId: string; organizerDeviceId: string; status: 'accepted' | 'declined' | 'maybe' }>).detail;
      if (!detail?.eventId || !detail?.organizerDeviceId) return;
      // 4098: the calendar queue's rules (and the invitations) are card 5's, in the core's cards module.
      if (!cardsReady()) await whenCards();
      const side = selfSide(invitationReceiverOf(detail.eventId)); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, wakePeer, myName } = side;
      if (detail.organizerDeviceId === myDeviceId) return;
      const roomId = deriveRoomId(myDeviceId, detail.organizerDeviceId);
      // 1740: mit Quittungs-Kennung — dieselbe Form wie der Aufgaben-Austritt
      // (queue-gedeckt, kein Delta-Nachlieferer). Geräumt wird der Eintrag erst
      // von der Empfangs-Quittung, und die stellt der Organisator nur aus, wenn
      // er die Antwort wirklich einem Eingeladenen zugeordnet hat. Bis dahin
      // räumte der eigene Sende-Erfolg: passte die Antwort drüben auf keinen
      // Eintrag, sah der Antwortende „zugesagt" und der Organisator „ausstehend"
      // (**P16**).
      const ackId = makeAckId();
      const rsvp = {
        _t: 'calendar_rsvp' as const,
        eventId: detail.eventId,
        responderDeviceId: myDeviceId,
        responderName: ownNameTo(myName, [detail.organizerDeviceId], myDeviceId), // 3005e
        status: detail.status,
        _ob: ackId,
      };
      // 1874: VORGEMERKT, BEVOR GESENDET WIRD (`parkAt: "before-send"`). Das
      // Vormerken stempelt zugleich die Frist (1874).
      addCalendarPending(roomId, { kind: 'rsvp', eventId: detail.eventId, rsvp, ackId });
      const sent = await sendFirst('calendar-rsvp', roomId, ackId, () => manager.sendCalendarRsvp(roomId, rsvp));
      if (!sent) wakePeer(detail.organizerDeviceId, 'calendar');
    };

    // Aufgabe 1083: Kind-Vorschlag senden (Kind → Verwalter)
    const onSendProposal = async (e: Event) => {
      const detail = (e as CustomEvent<{ proposal: import("@/app/lib/calendar-proposals").CalendarProposal }>).detail;
      const p = detail?.proposal;
      if (!p) return;
      if (p.parentDeviceId === myDeviceId) return;
      // 4098: the calendar queue's rules (and the invitations) are card 5's, in the core's cards module.
      if (!cardsReady()) await whenCards();
      const roomId = deriveRoomId(myDeviceId, p.parentDeviceId);
      // 1975: mit Quittungs-Kennung — wie die Termin-Antwort (1740). Geräumt
      // wird der Eintrag erst, wenn der Verwalter den Wunsch wirklich abgelegt
      // hat; gegen eine Gegenseite von vor 1975 räumt der Sende-Erfolg.
      const ackId = makeAckId();
      const proposalMsg = {
        _t: 'calendar_proposal' as const,
        proposalId: p.proposalId,
        childDeviceId: p.childDeviceId,
        childName: p.childName ?? myName,
        title: p.title,
        date: p.date,
        startTime: p.startTime,
        duration: p.duration,
        customDurationMinutes: p.customDurationMinutes,
        note: p.note,
        _ob: ackId,
      };
      // 1874: vorgemerkt vor dem Senden. 1975: geräumt von der Quittung.
      addCalendarPending(roomId, { kind: 'proposal', proposalId: p.proposalId, proposal: proposalMsg, ackId });
      const sent = await sendFirst('calendar-proposal', roomId, ackId, () => manager.sendCalendarProposal(roomId, proposalMsg));
      if (sent && !wartetAufQuittung('calendar-proposal', roomId, ackId)) {
        removeCalendarPending(roomId, 'proposal', p.proposalId);
      }
      if (!sent) wakePeer(p.parentDeviceId, 'calendar');
    };

    // Aufgabe 1083: Verwalter-Antwort senden (Verwalter → Kind)
    const onSendProposalResponse = async (e: Event) => {
      const detail = (e as CustomEvent<{ proposalId: string; childDeviceId: string; approved: boolean; declineNote?: string; eventId?: string }>).detail;
      if (!detail?.proposalId || !detail?.childDeviceId) return;
      // 4098: the calendar queue's rules (and the invitations) are card 5's, in the core's cards module.
      if (!cardsReady()) await whenCards();
      if (detail.childDeviceId === myDeviceId) return;
      const roomId = deriveRoomId(myDeviceId, detail.childDeviceId);
      // 1975: mit Quittungs-Kennung (wie der Wunsch darüber).
      const ackId = makeAckId();
      const responseMsg = {
        _t: 'calendar_proposal_response' as const,
        proposalId: detail.proposalId,
        parentDeviceId: myDeviceId,
        parentName: myName,
        approved: detail.approved,
        declineNote: detail.declineNote,
        // 2944c #6: die Kennung meines Termins — das Kind legt ihn darunter ab.
        ...(detail.approved && detail.eventId ? { eventId: detail.eventId } : {}),
        _ob: ackId,
      };
      // 1874: vorgemerkt vor dem Senden. 1975: geräumt von der Quittung.
      addCalendarPending(roomId, { kind: 'proposal_response', proposalId: detail.proposalId, response: responseMsg, ackId });
      const sent = await sendFirst('calendar-proposal-response', roomId, ackId, () => manager.sendCalendarProposalResponse(roomId, responseMsg));
      if (sent && !wartetAufQuittung('calendar-proposal-response', roomId, ackId)) {
        removeCalendarPending(roomId, 'proposal_response', detail.proposalId);
      }
      if (!sent) wakePeer(detail.childDeviceId, 'calendar');
    };

    // Welle D / 1080b: Konflikt-Gegenvorschlag senden
    const onSendEventAlt = async (e: Event) => {
      const detail = (e as CustomEvent<{
        targetDeviceId: string;
        eventId: string;
        proposalId: string;
        kind: 'counter' | 'decline';
        counterDate?: string;
        counterStartTime?: string;
        counterDurationMinutes?: number;
        occurrenceDate?: string;
        note?: string;
      }>).detail;
      if (!detail?.targetDeviceId || !detail?.eventId || !detail?.proposalId) return;
      // 4098: the calendar queue's rules (and the invitations) are card 5's, in the core's cards module.
      if (!cardsReady()) await whenCards();
      const side = selfSide(invitationReceiverOf(detail.eventId)); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, wakePeer, myName } = side;
      if (detail.targetDeviceId === myDeviceId) return;
      const roomId = deriveRoomId(myDeviceId, detail.targetDeviceId);
      // 1975: mit Quittungs-Kennung. Der Absender legt von seinem Gegenvorschlag
      // nichts lokal ab — umso mehr hängt daran, dass der Eintrag liegen bleibt,
      // bis die Gegenseite ihn wirklich hat.
      const ackId = makeAckId();
      const altMsg = {
        _t: 'event_alternative_proposal' as const,
        eventId: detail.eventId,
        proposalId: detail.proposalId,
        fromDeviceId: myDeviceId,
        fromName: ownNameTo(myName, [detail.targetDeviceId], myDeviceId), // 3005e
        kind: detail.kind,
        counterDate: detail.counterDate,
        counterStartTime: detail.counterStartTime,
        counterDurationMinutes: detail.counterDurationMinutes,
        occurrenceDate: detail.occurrenceDate,
        note: detail.note,
        _ob: ackId,
      };
      // 1874: vorgemerkt vor dem Senden. 1975: geräumt von der Quittung.
      addCalendarPending(roomId, { kind: 'event_alternative_proposal', proposalId: detail.proposalId, message: altMsg, ackId });
      const sent = await sendFirst('calendar-counter', roomId, ackId, () => manager.sendEventAlternativeProposal(roomId, altMsg));
      if (sent && !wartetAufQuittung('calendar-counter', roomId, ackId)) {
        removeCalendarPending(roomId, 'event_alternative_proposal', detail.proposalId);
      }
      if (!sent) wakePeer(detail.targetDeviceId, 'calendar');
    };

    // Aufgaben-Einladung senden (1108d)
    const onSendTaskInvite = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskInviteMessage; recipientDeviceIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;
      const side = selfSide(actorOf(detail.msg)); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
      // 1661 (Schritt C): durch die Zustell-Tür, Zeile `task`.
      //
      // 802 (4.77): Outbox-first — VOR dem Senden mit Ack-ID (`_ob`) einreihen;
      // die Empfangs-Quittung (pkt_ack) räumt den Eintrag, nicht der
      // Sende-Erfolg. 1645a: DASS es eine Ack-ID gibt, sagt jetzt die ZEILE
      // (`clearedBy: "ack"`), und die Tür reicht dieselbe an `park` und `send` —
      // vorher mintete diese Stelle sie selbst, und ob sie es tat, war eine
      // Eigenschaft der Stelle statt der Sorte. Genau daran ist der Termin
      // nebenan hängengeblieben.
      // 3005e: my name (sender, my member row, my call-offs) only as far as
      // every member of the task may see it — the task reaches them all.
      // 4115t: invitees and viewers get their own packet (a viewer's says
      // `viewer`; who else may look never travels) — one delivery per group.
      for (const group of taskInviteGroups(detail.msg, detail.recipientDeviceIds)) {
        const gated = taskInviteWithOwnNameGated(group.msg, group.recipientDeviceIds);
        const paket = (ack: AckId): TaskInviteMessage =>
          ack ? { ...gated, _ob: ack } : gated;
        await deliver("task", { fromDeviceId: myDeviceId, anchors: group.recipientDeviceIds }, {
          park: (t, ack) => {
            addTaskPending(t.roomId, { kind: 'task_invite', taskId: detail.msg.taskId, msg: paket(ack), ackId: ack ?? undefined });
          },
          note: (t, phase) => {
            if (phase === "queued") recordContactSend(t.roomId, 'task_invite', detail.msg.taskId);
            // `sendHistory: "upfront"` — der „gesendet"-Marker fällt schon beim
            // Vormerken; er ist die Resend-Drossel gegen eine parallele
            // Delta-Nachlieferung, keine Aussage über den Erfolg.
            else markPacketSent(packetKey(t.roomId, 'task_invite', detail.msg.taskId));
          },
          send: (t, ack) => manager.sendTaskInvite(t.room, paket(ack)),
          wake: (t, how) => sendDeliveryWake(waker, t, how),
        });
      }
    };

    // Kreis-Moment an alle Empfänger-Geräte fächern (Foto chunked im Manager);
    // offline → Momente-Outbox pro Leitung + inhaltsloser Weck-Ruf.
    const onSendMoment = async (e: Event) => {
      const detail = (e as CustomEvent<{ moment: Moment; recipientDeviceIds: string[] }>).detail;
      if (!detail?.moment || !detail?.recipientDeviceIds) return;

      const side = groupSide(sendingGroupIdOfMoment(detail.moment.id)); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
     // Die Bytes liegen seit 1461 im Medien-Speicher (`11 Circle Module.md` 11.37);
      // für die Leitung werden sie
      // wieder angehängt — EINMAL für alle Empfänger, nicht je Leitung. `null`
      // heißt: der Moment trägt einen Verweis, aber die Bytes liegen nicht (mehr)
      // hier. Dann geht er gar nicht raus, statt als leere Stelle beim Empfänger
      // zu landen, die nie wieder gefüllt wird.
      const wire = await inlineMomentMedia(detail.moment);
      if (!wire) return;
      // 1490be: the small version once for all members; a member that reads it gets it instead of the original.
      const small = await momentSmallForWire(detail.moment);
      // 1661 (Schritt D): durch die Zustell-Tür, Zeile `group-moment`. Sie steht
      // getrennt von den übrigen sechs Bereichen, weil der Moment sich in zwei
      // Spalten von ihnen unterscheidet: eigene Weck-Sorte (`moment`, mit stillem
      // Rückzug) und als EINZIGER Bereich am Geräte-Abgleich angemeldet.
      await deliver("group-moment", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds }, {
        // Room betreten wie bei JEDEM anderen Gruppen-Inhalt (Pinnwand/Bring/Poll/
        // Kosten/Budget) — der Momente-Versand war als einziger ohne. Steht die
        // Leitung noch nicht, ginge der Versand sonst unnötig erst in die Pending.
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsGroupAreaAck(t.roomId),
        // 3005ai: my name (author, my hearts and comments) per recipient.
        send: (t, ack) => manager.sendMoment(t.room, momentWithOwnNameGated(wire, [t.deviceId], myDeviceId), ack, small),
        // In die Outbox kommt die SPEICHER-Form (ohne Bytes) — genau darum ging
        // es bei 1461: ein Post mit Foto in sechs offline Leitungen füllte den
        // ganzen Schlüssel-Speicher. Beim Zustellen werden die Bytes erneut
        // angehängt (`flushPendingMoments`).
        park: (t, ack) => addMomentPending(t.roomId, { kind: 'post', momentId: detail.moment.id, moment: momentWithOwnNameGated(detail.moment, [t.deviceId], myDeviceId) }, ack),
        // 5309: every offline line in ONE write of the pot, not one each.
        parkMany: (ps) => addMomentPendingMany(ps.map(({ target: t, ack }) => ({ roomId: t.roomId, item: { kind: 'post', momentId: detail.moment.id, moment: momentWithOwnNameGated(detail.moment, [t.deviceId], myDeviceId) }, ack }))),
        unpark: (t) => { removeMomentPending(t.roomId, { kind: 'post', momentId: detail.moment.id, moment: detail.moment }); },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };
    // Weck-Ruf mit 'revoke' (STILL), nicht 'moment': der Moment verschwindet beim
    // Empfänger — „Neuer Moment" für eine Rücknahme wäre eine falsche Meldung
    // (gleiche Regel wie bei Aufgaben-Rückzug/Austritt/Termin-Absage).
    const onSendMomentRevoke = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: MomentRevokeMessage; recipientDeviceIds: string[]; groupId?: string }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;
      // 1673: die Gruppe kommt MIT dem Ereignis. Nachschlagen geht nicht mehr —
      // der Moment ist hier schon weg (erst hier weg, dann hinaus, 1381), und
      // ohne Kennung ginge das Paket ohne jeden Beleg hinaus.
      const groupId = detail.groupId ?? sendingGroupIdOfMoment(detail.msg.momentId);

      const side = groupSide(groupId); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
     // 1661 (Schritt D): dieselbe Zeile `group-moment`, nur mit `revoke: true` —
      // daraus wählt die Tür die STILLE Weck-Sorte. Der Satz darüber stand
      // vorher als getippte Zeichenkette `'revoke'` daneben.
      await deliver("group-moment", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds, revoke: true }, {
        acknowledges: (t) => manager.peerSupportsGroupAreaAck(t.roomId),
        // 3005ai: a moderator's name per recipient.
        send: (t, ack) => { const msg = momentRevokeWithOwnNameGated(detail.msg, [t.deviceId], myDeviceId); return manager.sendMomentRevoke(t.room, (ack ? { ...msg, _ob: ack } : msg), groupId); },
        park: (t, ack) => addMomentPending(t.roomId, { kind: 'revoke', momentId: detail.msg.momentId, msg: momentRevokeWithOwnNameGated(detail.msg, [t.deviceId], myDeviceId), groupId }, ack),
        parkMany: (ps) => addMomentPendingMany(ps.map(({ target: t, ack }) => ({ roomId: t.roomId, item: { kind: 'revoke', momentId: detail.msg.momentId, msg: momentRevokeWithOwnNameGated(detail.msg, [t.deviceId], myDeviceId), groupId }, ack }))),
        unpark: (t) => { removeMomentPending(t.roomId, { kind: 'revoke', momentId: detail.msg.momentId, msg: detail.msg, groupId }); },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };
    const onSendMomentReact = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: MomentReactMessage; recipientDeviceIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;

      const side = groupSide(sendingGroupIdOfMoment(detail.msg.momentId)); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
     await deliver("group-moment", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds }, {
        acknowledges: (t) => manager.peerSupportsGroupAreaAck(t.roomId),
        // 3005ai: my name with the heart per recipient.
        send: (t, ack) => { const msg = withOwnNameField(detail.msg, 'name', [t.deviceId], detail.msg.deviceId); return manager.sendMomentReact(t.room, (ack ? { ...msg, _ob: ack } : msg), sendingGroupIdOfMoment(detail.msg.momentId)); },
        park: (t, ack) => addMomentPending(t.roomId, { kind: 'react', momentId: detail.msg.momentId, msg: withOwnNameField(detail.msg, 'name', [t.deviceId], detail.msg.deviceId) }, ack),
        parkMany: (ps) => addMomentPendingMany(ps.map(({ target: t, ack }) => ({ roomId: t.roomId, item: { kind: 'react', momentId: detail.msg.momentId, msg: withOwnNameField(detail.msg, 'name', [t.deviceId], detail.msg.deviceId) }, ack }))),
        unpark: (t) => { removeMomentPending(t.roomId, { kind: 'react', momentId: detail.msg.momentId, msg: detail.msg }); },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };
    const onSendMomentComment = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: MomentCommentMessage; recipientDeviceIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;

      const side = groupSide(sendingGroupIdOfMoment(detail.msg.momentId)); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
     await deliver("group-moment", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds }, {
        acknowledges: (t) => manager.peerSupportsGroupAreaAck(t.roomId),
        // 3005ai: my name with the comment per recipient.
        send: (t, ack) => { const msg = momentCommentWithOwnNameGated(detail.msg, [t.deviceId]); return manager.sendMomentComment(t.room, (ack ? { ...msg, _ob: ack } : msg), sendingGroupIdOfMoment(detail.msg.momentId)); },
        park: (t, ack) => addMomentPending(t.roomId, { kind: 'comment', momentId: detail.msg.momentId, msg: momentCommentWithOwnNameGated(detail.msg, [t.deviceId]) }, ack),
        parkMany: (ps) => addMomentPendingMany(ps.map(({ target: t, ack }) => ({ roomId: t.roomId, item: { kind: 'comment', momentId: detail.msg.momentId, msg: momentCommentWithOwnNameGated(detail.msg, [t.deviceId]) }, ack }))),
        unpark: (t) => { removeMomentPending(t.roomId, { kind: 'comment', momentId: detail.msg.momentId, msg: detail.msg }); },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    // Aufgaben-Status-Wechsel an alle Eingeladenen + Sender broadcasten (1108d)
    const onSendTaskStatusUpdate = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskStatusUpdateMessage; recipientDeviceIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;
      // 4115t: a viewer's own answer never goes out — nobody asked one.
      if (ownAnswerSilenced('task_status_update', detail.msg.taskId)) return;
      const side = selfSide(actorOf(detail.msg)); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, wakePeer } = side;
      for (const peerId of detail.recipientDeviceIds) {
        if (peerId === myDeviceId) continue;
        const roomId = deriveRoomId(myDeviceId, peerId);
        // 802 (4.77): Outbox-first mit Ack-ID. 3005e: my name per recipient.
        const ackId = makeAckId();
        const msg = { ...withOwnNameField(detail.msg, 'name', [peerId], myDeviceId), _ob: ackId };
        const item: PendingTaskItem = { kind: 'task_status_update', taskId: detail.msg.taskId, msg, ackId };
        addTaskPending(roomId, item);
        // 6659l: one record per day of a series, as in the queue.
        const itemKey = pendingTaskItemKey(item);
        recordContactSend(roomId, 'task_status_update', itemKey);
        markPacketSent(packetKey(roomId, 'task_status_update', itemKey));
        const sent = await sendFirst('task-status', roomId, ackId, () => manager.sendTaskStatusUpdate(roomId, msg));
        if (!sent) wakePeer(peerId, 'task');
      }
    };

    // Rückzug einer geteilten Aufgabe (Sender hat gelöscht) an alle Mitglieder.
    // Ein noch unzugestellter Invite derselben Aufgabe ist damit obsolet und
    // fliegt aus der Queue, damit er den Rückzug nicht überholt.
    // Weck-Ruf mit 'revoke' (STILL), nicht 'task': sonst meldete das Ziel
    // „Neue Aufgabe" für eine gerade gelöschte. Ohne Weck-Ruf bliebe der
    // Eintrag beim Mitglied unbegrenzt lange liegen.
    const onSendTaskInviteRevoke = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskInviteRevokeMessage; recipientDeviceIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;
      const side = selfSide(actorOf(detail.msg)); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
      // 1661 (Schritt M): durch die Zustell-Tür, Zeile `task-revoke` — eine
      // EIGENE Zeile und kein `revoke: true` an der Einladung. Er weicht von ihr
      // in zwei HALTBARKEITS-Feldern ab (keine Sende-Historie, kein
      // Delta-Nachlieferer); eine gemeinsame Zeile müsste sich für je eine
      // Antwort entscheiden und die andere still verlieren.
      //
      // Verhalten unverändert — mit EINER benannten Ausnahme, die für jede
      // `anchor-only`-Sorte gilt: die Tür wirft doppelte Anker weg, die Schleife
      // hier tat das nicht. Sie kann damit keinen Empfänger verlieren, nur einen
      // doppelten Versand verhindern; `dispatchInviteRemovalMessages` baut die
      // Liste je Mitglied einmal, und der Austritts-Zweig daneben entdoppelt
      // ohnehin von Hand.
      //
      // 802 (4.77): Outbox-first mit Ack-ID (kein Delta-Rebuilder — der Rückzug ist
      // queue-gedeckt; ein etwaiger alter Invite-Historie-Eintrag rebuildet sich als
      // 'gone', weil das Mitglied/die Aufgabe lokal schon weg ist).
      const paket = (ack: AckId): TaskInviteRevokeMessage =>
        ack ? { ...detail.msg, _ob: ack } : detail.msg;
      await deliver("task-revoke", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds }, {
        // Der überholte Invite fliegt VOR dem Senden aus der Warteschlange, je
        // Ziel und unabhängig davon, ob gesendet werden kann — sonst überholte
        // er den Rückzug.
        // 6929: the task's photos still waiting for that member go with it.
        ensure: (t) => {
          removeTaskPending(t.roomId, 'task_invite', detail.msg.taskId);
          withdrawTaskAttachments(t.roomId, detail.msg.taskId);
        },
        park: (t, ack) => {
          addTaskPending(t.roomId, { kind: 'task_invite_revoke', taskId: detail.msg.taskId, msg: paket(ack), ackId: ack ?? undefined });
        },
        send: (t, ack) => manager.sendTaskInviteRevoke(t.room, paket(ack)),
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    // Rückzug einer geteilten LISTE (Ersteller hat gelöscht / Mitglied entfernt,
    // 817b) an die betroffenen Mitglieder. Ein noch unzugestellter Listen-Invite
    // derselben Liste ist obsolet und fliegt aus der Queue, damit er den Rückzug
    // nicht überholt. Weck-Ruf mit 'revoke' (STILL): der Empfänger holt nur den
    // Rückzug nach (Behalten/Löschen-Banner), keine „Neuer Listen-Eintrag"-Meldung.
    const onSendTaskListInviteRevoke = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskListInviteRevokeMessage; recipientDeviceIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;
      const side = selfSide(actorOf(detail.msg)); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
      // 1661 (Schritt M): durch die Zustell-Tür, Zeile `task-list-revoke`.
      //
      // 1645d: die Zeile trägt jetzt die Haltbarkeit des Aufgaben-Rückzugs —
      // vorgemerkt VOR dem Senden, geräumt von der Empfangs-Quittung. Vorher
      // stand hier die volle Termin-Form, und die Begründung über den
      // Rebuildern („die Rückzüge sind queue-gedeckt") deckte zwei Fälle, von
      // denen nur einer sie erfüllte. Was der Nutzer davon hatte: der Rückzug
      // räumt zuerst den noch liegenden Einladungs-Eintrag weg und ging dann
      // raus — nahm der Kanal die Bytes und kamen sie nie an, blieb beim
      // Mitglied die zurückgezogene Liste stehen, und die Einladung, die sie
      // noch hätte nachliefern können, war weg.
      //
      // Eine eigene Zeile bleibt es trotzdem: von SEINER Einladung weicht er
      // weiter ab (keine Sende-Historie, kein Delta-Nachlieferer).
      const rueckzug = (ack: AckId): TaskListInviteRevokeMessage =>
        ack ? { ...detail.msg, _ob: ack } : detail.msg;
      await deliver("task-list-revoke", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds }, {
        // Wie beim Aufgaben-Rückzug: der überholte Listen-Invite fliegt vor dem
        // Senden aus der Warteschlange.
        ensure: (t) => { removeTaskPending(t.roomId, 'task_list_invite', detail.msg.listId); },
        send: (t, ack) => manager.sendTaskListInviteRevoke(t.room, rueckzug(ack)),
        park: (t, ack) => {
          addTaskPending(t.roomId, {
            kind: 'task_list_invite_revoke', listId: detail.msg.listId, msg: rueckzug(ack), ackId: ack ?? undefined,
          });
        },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    // Austritt aus einer geteilten Aufgabe (Empfänger hat gelöscht) an Sender +
    // übrige Mitglieder. Eigene unzugestellte Status-Updates sind obsolet.
    // Weck-Ruf mit 'revoke' (STILL) — erfährt der Sender den Austritt nicht,
    // drückt sein nächster Re-Invite (jüngeres updatedAt) dem Ausgetretenen
    // die Aufgabe wieder rein.
    const onSendTaskInviteDecline = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskInviteDeclineMessage; recipientDeviceIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;
      // 4115t: a viewer's own answer never goes out — nobody asked one.
      if (ownAnswerSilenced('task_invite_decline', detail.msg.taskId)) return;
      const side = selfSide(actorOf(detail.msg)); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, wakePeer } = side;
      for (const peerId of detail.recipientDeviceIds) {
        if (peerId === myDeviceId) continue;
        const roomId = deriveRoomId(myDeviceId, peerId);
        removeTaskPending(roomId, 'task_status_update', detail.msg.taskId);
        // 802 (4.77): Outbox-first mit Ack-ID (queue-gedeckt, kein Delta-Rebuilder).
        // 3005e: my name per recipient.
        const ackId = makeAckId();
        const msg = { ...withOwnNameField(detail.msg, 'name', [peerId], myDeviceId), _ob: ackId };
        addTaskPending(roomId, { kind: 'task_invite_decline', taskId: detail.msg.taskId, msg, ackId });
        const sent = await sendFirst('task-decline', roomId, ackId, () => manager.sendTaskInviteDecline(roomId, msg));
        if (!sent) wakePeer(peerId, 'revoke');
      }
    };

    // Erledigungs-Meldung einer Freigabe-Aufgabe an Urheber + Mitglieder (5.60)
    const onSendTaskApprovalReport = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskApprovalReportMessage; recipientDeviceIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;
      // 4115t: a viewer's own answer never goes out — nobody asked one.
      if (ownAnswerSilenced('task_approval_report', detail.msg.taskId)) return;
      const side = selfSide(actorOf(detail.msg)); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, wakePeer } = side;
      for (const peerId of detail.recipientDeviceIds) {
        if (peerId === myDeviceId) continue;
        const roomId = deriveRoomId(myDeviceId, peerId);
        // 1975: mit Quittungs-Kennung — wie der Aufgaben-Austritt daneben.
        // 3005e: my name per recipient.
        const ackId = makeAckId();
        const msg = { ...withOwnNameField(detail.msg, 'name', [peerId], myDeviceId), _ob: ackId };
        // 1874: vorgemerkt vor dem Senden. 1975: geräumt von der Quittung.
        const item = { kind: 'task_approval_report' as const, taskId: msg.taskId, msg, ackId };
        addTaskPending(roomId, item);
        const sent = await sendFirst('task-approval-report', roomId, ackId, () => manager.sendTaskApprovalReport(roomId, msg));
        if (sent && !wartetAufQuittung('task-approval-report', roomId, ackId)) {
          // 2944e #3: Schlüssel samt Vorkommen (`pendingItemKey`).
          removeTaskPending(roomId, 'task_approval_report', pendingTaskItemKey(item));
        }
        if (!sent) wakePeer(peerId, 'task');
      }
    };

    // Urheber-Entscheidung (bestätigt/abgelehnt) an alle Mitglieder (5.60).
    // Eine noch unzugestellte eigene Meldung derselben Aufgabe gibt es beim
    // Urheber nicht (er meldet nie) — nichts vorab zu räumen.
    const onSendTaskApprovalDecision = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskApprovalDecisionMessage; recipientDeviceIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;
      const side = selfSide(actorOf(detail.msg)); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, wakePeer } = side;
      for (const peerId of detail.recipientDeviceIds) {
        if (peerId === myDeviceId) continue;
        const roomId = deriveRoomId(myDeviceId, peerId);
        // 1975: mit Quittungs-Kennung (wie die Meldung, die sie entscheidet).
        const ackId = makeAckId();
        const msg = { ...detail.msg, _ob: ackId };
        // 1874: vorgemerkt vor dem Senden. 1975: geräumt von der Quittung.
        const item = {
          kind: 'task_approval_decision' as const,
          taskId: msg.taskId,
          memberDeviceId: msg.memberDeviceId,
          msg,
          ackId,
        };
        addTaskPending(roomId, item);
        const sent = await sendFirst('task-approval-decision', roomId, ackId, () => manager.sendTaskApprovalDecision(roomId, msg));
        // Der Schlüssel dieser Sorte ist Aufgabe + Mitglied (+ Vorkommen, 2944e #3),
        // nicht die Aufgabe allein.
        if (sent && !wartetAufQuittung('task-approval-decision', roomId, ackId)) {
          removeTaskPending(roomId, 'task_approval_decision', pendingTaskItemKey(item));
        }
        if (!sent) wakePeer(peerId, 'task');
      }
    };

    // Listen-Einladung senden (1108d)
    const onSendTaskListInvite = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskListInviteMessage; recipientDeviceIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;
      const side = selfSide(actorOf(detail.msg)); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
      // 1661 (Schritt C): durch die Zustell-Tür, Zeile `task-list`. Mechanisch
      // die Aufgabe, aber mit eigener Weck-Sorte (`list` → „Neuer
      // Listen-Eintrag") und eigenem Topf — genau darum ist es eine eigene Zeile
      // und keine gemeinsame mit `task`.
      // 3005e: as the task invite — the list reaches every list member.
      // 4115t: as the task invite — invitees and viewers each their own packet.
      for (const group of taskInviteGroups(detail.msg, detail.recipientDeviceIds)) {
        const gated = taskListInviteWithOwnNameGated(group.msg, group.recipientDeviceIds);
        const paket = (ack: AckId): TaskListInviteMessage =>
          ack ? { ...gated, _ob: ack } : gated;
        await deliver("task-list", { fromDeviceId: myDeviceId, anchors: group.recipientDeviceIds }, {
          park: (t, ack) => {
            addTaskPending(t.roomId, { kind: 'task_list_invite', listId: detail.msg.listId, msg: paket(ack), ackId: ack ?? undefined });
          },
          note: (t, phase) => {
            if (phase === "queued") recordContactSend(t.roomId, 'task_list_invite', detail.msg.listId);
            else markPacketSent(packetKey(t.roomId, 'task_list_invite', detail.msg.listId));
          },
          send: (t, ack) => manager.sendTaskListInvite(t.room, paket(ack)),
          wake: (t, how) => sendDeliveryWake(waker, t, how),
        });
      }
    };

    // Listen-Item-Status-Wechsel broadcasten (1108d)
    const onSendTaskListItemStatus = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskListItemStatusMessage; recipientDeviceIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;
      // 4115t: a viewer's own answer never goes out — nobody asked one.
      if (ownAnswerSilenced('task_list_item_status', detail.msg.taskId, detail.msg.listId)) return;
      const side = selfSide(actorOf(detail.msg)); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, wakePeer } = side;
      for (const peerId of detail.recipientDeviceIds) {
        if (peerId === myDeviceId) continue;
        const roomId = deriveRoomId(myDeviceId, peerId);
        // 802 (4.77): Outbox-first mit Ack-ID. 3005e: my name per recipient.
        const ackId = makeAckId();
        const msg = { ...withOwnNameField(detail.msg, 'name', [peerId], myDeviceId), _ob: ackId };
        const item: PendingTaskItem = {
          kind: 'task_list_item_status',
          listId: detail.msg.listId,
          taskId: detail.msg.taskId,
          msg,
          ackId,
        };
        addTaskPending(roomId, item);
        const itemKey = pendingTaskItemKey(item);
        recordContactSend(roomId, 'task_list_item_status', itemKey);
        markPacketSent(packetKey(roomId, 'task_list_item_status', itemKey));
        const sent = await sendFirst('task-list-item-status', roomId, ackId, () => manager.sendTaskListItemStatus(roomId, msg));
        if (!sent) wakePeer(peerId, 'list');
      }
    };

    // ── Räume-Aufgaben Fan-Out (1158a) ──────────────────────────────────────
    // Sender feuert pro Raum-Mitglied (außer sich selbst) eine 1:1-Pair-Room-
    // Nachricht. Bei offline-Peer landet das Paket in der raum-Aufgaben-Outbox
    // und wird beim Reconnect via `flushPendingRoomTasks` nachgereicht.
    //
    // 858: Zusätzlich den offline-Peer wecken (wie die Alltag-Freigaben, 746 B2),
    // damit eine neue/geänderte/gelöschte Raum-Aufgabe SOFORT ankommt statt bis
    // zum nächsten zufälligen P2P-Treffen zu warten. Der Weck-Ruf ist INHALTSFREI
    // (nur Typ-Tag) — die Sache selbst reist weiter ausschließlich P2P über die
    // Pending-Queue. upsert/comment wecken mit 'task', der Rückzug
    // (`room_task_remove`) STILL mit 'revoke' (eine „Neue Aufgabe"-Meldung für
    // eine Löschung wäre falsch — gleiche Regel wie Termin-Absage/Aufgaben-
    // Rückzug/Moment-Rücknahme). Ob der Empfänger daraus eine SICHTBARE Meldung
    // baut, entscheidet dort die Haus-/Raum-Stumm-Einstellung — der Weck-Ruf
    // selbst läuft immer (Synchronisieren ≠ Ping). Server-Rate-Limit von
    // 5 Weckrufen/min pro Sender bleibt: bei großen Räumen werden nur die ersten
    // Mitglieder sofort geweckt, der Rest zieht beim nächsten P2P-Treffen nach.

    const onSendRoomTaskUpsert = async (e: Event) => {
      const detail = (e as CustomEvent<{
        msg: RoomTaskUpsertMessage;
        recipientDeviceIds: string[];
      }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;
      const side = hausSide(detail.msg.spaceId); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
      const item: PendingRoomTaskItem = {
        kind: 'room_task_upsert',
        spaceId: detail.msg.spaceId,
        taskId: detail.msg.task.id,
        msg: detail.msg,
      };
      // 4350b: through the delivery door (row `room-task`): parked in the
      // travelling pot before sending (a parked removal takes the task's queued
      // changes along), cleared by the receipt of a device that acknowledges
      // room tasks (`roomTaskAckCapable`), else by the send success; without a
      // line it goes to the recipient's Nest. Connecting (`ensure`) reaches
      // members with no 1:1 chat open.
      await deliver("room-task", { fromDeviceId: myDeviceId, anchors: roomTaskTargets(detail.msg.spaceId, detail.recipientDeviceIds, myDeviceId) }, houseWire(detail.msg.spaceId, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsRoomTaskAck(t.roomId),
        park: (t, ack) => addRoomTaskPending(t.roomId, item, ack),
        unpark: (t) => removeRoomTaskPending(t.roomId, item.kind, roomTaskPendingKey(item), item.msg),
        send: (t, ack) => sendRoomTaskItem(manager, t.room, item, ack),
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      }));
    };

    const onSendRoomTaskRemove = async (e: Event) => {
      const detail = (e as CustomEvent<{
        msg: RoomTaskRemoveMessage;
        recipientDeviceIds: string[];
        /** The comments that went with the task. */
        commentIds?: string[];
      }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;
      const side = hausSide(detail.msg.spaceId); // 3301 (H5c)
      if (!side) return;
      // 3510ef: the house's node keeps the removal for members who are away.
      void handRoomTaskToNodes(detail.msg.spaceId, { op: 'remove', taskId: detail.msg.taskId, removedAt: detail.msg.removedAt }).catch(() => {});
      mirrorRoomTaskRemoval(detail.msg.spaceId, detail.msg.taskId, detail.commentIds); // 7167: … and my own other devices.
      const { myDeviceId, waker } = side;
      const item: PendingRoomTaskItem = {
        kind: 'room_task_remove',
        spaceId: detail.msg.spaceId,
        taskId: detail.msg.taskId,
        msg: detail.msg,
      };
      // 4350b: through the delivery door (row `room-task-revoke`): parked in the
      // travelling pot before sending (a parked removal takes the task's queued
      // changes along), cleared by the receipt of a device that acknowledges
      // room tasks (`roomTaskAckCapable`), else by the send success; without a
      // line it goes to the recipient's Nest. Connecting (`ensure`) reaches
      // members with no 1:1 chat open.
      await deliver("room-task-revoke", { fromDeviceId: myDeviceId, anchors: roomTaskTargets(detail.msg.spaceId, detail.recipientDeviceIds, myDeviceId) }, houseWire(detail.msg.spaceId, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsRoomTaskAck(t.roomId),
        park: (t, ack) => addRoomTaskPending(t.roomId, item, ack),
        unpark: (t) => removeRoomTaskPending(t.roomId, item.kind, roomTaskPendingKey(item), item.msg),
        send: (t, ack) => sendRoomTaskItem(manager, t.room, item, ack),
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      }));
    };

    const onSendRoomTaskComment = async (e: Event) => {
      const detail = (e as CustomEvent<{
        msg: RoomTaskCommentMessage;
        recipientDeviceIds: string[];
      }>).detail;
      if (!detail?.msg || !detail?.recipientDeviceIds) return;
      const side = hausSide(detail.msg.spaceId); // 3301 (H5c)
      if (!side) return;
      // 3510ef: … and the comment.
      void handRoomTaskToNodes(detail.msg.spaceId, { op: 'comment', comment: detail.msg.comment }).catch(() => {});
      mirrorRoomTaskComment(detail.msg.spaceId, detail.msg.comment); // 7167
      const { myDeviceId, waker } = side;
      const item: PendingRoomTaskItem = {
        kind: 'room_task_comment',
        spaceId: detail.msg.spaceId,
        taskId: detail.msg.comment.roomTaskId,
        commentId: detail.msg.comment.id,
        msg: detail.msg,
      };
      // 4350b: through the delivery door (row `room-task`): parked in the
      // travelling pot before sending (a parked removal takes the task's queued
      // changes along), cleared by the receipt of a device that acknowledges
      // room tasks (`roomTaskAckCapable`), else by the send success; without a
      // line it goes to the recipient's Nest. Connecting (`ensure`) reaches
      // members with no 1:1 chat open.
      await deliver("room-task", { fromDeviceId: myDeviceId, anchors: roomTaskTargets(detail.msg.spaceId, detail.recipientDeviceIds, myDeviceId) }, houseWire(detail.msg.spaceId, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsRoomTaskAck(t.roomId),
        park: (t, ack) => addRoomTaskPending(t.roomId, item, ack),
        unpark: (t) => removeRoomTaskPending(t.roomId, item.kind, roomTaskPendingKey(item), item.msg),
        send: (t, ack) => sendRoomTaskItem(manager, t.room, item, ack),
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      }));
    };

    /**
     * 1155d: Container-Diskussions-Kommentar senden. Wird vom Mini-Chat in
     * der DayView-ContainerBubble gefeuert. Routing: peerDeviceId → 1:1-Room.
     * 802 (4.77): Der Kommentar wird in die Sende-Historie eingetragen (`msg`,
     * wie normaler 1:1-Text) — damit ist er über das „was kam seit X?"-Delta
     * nachlieferbar (ersetzt den früheren Best-Effort ohne Replay).
     */
    const onSendTaskDiscussion = async (e: Event) => {
      const detail = (e as CustomEvent<{
        peerDeviceId: string;
        msgId: string;
        text: string;
        relatedTaskId: string;
        relatedTaskTitle: string;
        /** 3301 (H5c): the own identity the task belongs to (default the page). */
        fromDeviceId?: string;
      }>).detail;
      if (!detail?.peerDeviceId || !detail?.msgId || !detail?.text) return;
      const side = selfSide(detail.fromDeviceId); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId } = side;
      if (detail.peerDeviceId === myDeviceId) return;
      const roomId = deriveRoomId(myDeviceId, detail.peerDeviceId);
      manager.connect(roomId);
      // 886b: Outbox-first wie beim normalen 1:1-Text (fanOutText) — VOR dem Senden
      // in die Chat-Outbox legen (idempotent pro msgId). Der Kommentar geht seit 886b
      // fail-closed raus: auf der noch ungeprüften ECDH-Leitung liefert
      // sendTaskDiscussion `false`, und ohne Outbox wäre er damit lautlos weg (die
      // Delta-Nachlieferung hängt daran, dass die GEGENSEITE fragt — 60s gedrosselt,
      // also kein verlässlicher Weg für den eigenen zurückgehaltenen Kommentar).
      // Mit Outbox schickt ihn der Flush beim 'connected' nach — der feuert auch beim
      // Hochstufen auf die geprüfte Signal-Linie (flushAfterSignalConverged).
      // Der Container-Bezug reist mit, sonst käme er beim Nachreichen als nackter
      // Chat-Text ohne Aufgaben-Pille an.
      // 1817p: Das `false` LESEN. Kommt es, ist nichts vorgemerkt — dann darf
      // auch nichts in die Sende-Historie, sonst hielte der Delta-Nachlieferer
      // den Kommentar für unterwegs, während er nirgends liegt. Ein Nein, das
      // niemand liest, ist genau das stille Ja, das die Rückgabe abschaffen
      // sollte (**P16**).
      // The send moment travels with every resend of the comment (`message-time.ts`).
      const sentAt = Date.now();
      const vorgemerkt = savePendingMessage(roomId, detail.msgId, detail.text, undefined, {
        relatedTaskId: detail.relatedTaskId,
        relatedTaskTitle: detail.relatedTaskTitle,
      }, sentAt);
      // 2944 (e20): ohne Vormerkung bricht der Pfad nicht mehr still ab — der
      // Kommentar steht im Verlauf als „wartet" (MiniChat schreibt `pending`), und
      // ein Live-Versuch läuft trotzdem. Nur ein gelungener Versand macht ihn zu
      // „gesendet"; scheitert auch der, bleibt er sichtbar wartend statt als
      // gesendet dazustehen, während er nirgends liegt.
      // 802 (4.77): in die Sende-Historie eintragen → auch über das Delta nachlieferbar.
      // Die Resend-Drossel NUR nach ERFOLGREICHEM Live-Senden setzen: markierten wir vor
      // dem Senden und der Send scheiterte, hielte der Delta-Rebuilder das Paket
      // fälschlich für „schon gesendet" und schöbe den Cursor darüber.
      if (vorgemerkt) recordContactSend(roomId, 'msg', detail.msgId);
      const sent = await manager.sendTaskDiscussion(
        beforeDoorIssuer.issue(roomId, 'message'),
        detail.text,
        detail.msgId,
        detail.relatedTaskId,
        detail.relatedTaskTitle,
        sentAt,
      );
      if (sent) {
        if (vorgemerkt) markPacketSent(packetKey(roomId, 'msg', detail.msgId));
        updateMessagesStatus(roomId, [detail.msgId], 'sent');
        window.dispatchEvent(new CustomEvent('aregoland-chat-history-changed', { detail: { roomId } }));
      }
    };

    // ── Buchungs-Sync Fan-Out (379c) ───────────────────────────────────────
    // Moderator↔Mitglied-Buchungs-Sync (Modul 6.12) läuft seit dem Server-
    // Teardown rein P2P. booking-sync.ts feuert pro Ziel-Peer dieses Event; wir
    // bauen die 1:1-Verbindung auf, senden E2E über den DataChannel und puffern
    // bei offline-Peer in der Booking-Outbox (flush beim `connected`-Status).
    const onSendBookingRelay = async (e: Event) => {
      const detail = (e as CustomEvent<{ targetUserId: string; message: BookingRelayMessage }>).detail;
      if (!detail?.targetUserId || !detail?.message) return;
      const side = hausSide(detail.message.spaceId); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
      if (detail.targetUserId === myDeviceId) return;
      const message = detail.message;
      const key = bookingPendingKey(message);
      // 4350a: through the delivery door (row `booking`): parked in the travelling
      // pot before sending, cleared by the receipt of a device that acknowledges
      // it (`houseRelayAckCapable`), else by the send success; without a line it
      // goes to the recipient's Nest. The wake stays the Haus's (`space`, 873h/G5).
      await deliver("booking", { fromDeviceId: myDeviceId, anchors: [detail.targetUserId] }, houseWire(message.spaceId, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsHouseRelayAck(t.roomId),
        park: (t, ack) => addBookingPending(t.roomId, message, ack),
        unpark: (t) => removeBookingPending(t.roomId, key, message),
        send: (t, ack) => manager.sendBookingRelay(t.room, ack ? { ...message, _ob: ack } : message),
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      }));
    };

    // ── Abwesenheits-Sync Fan-Out (379d) ───────────────────────────────────
    // Gründer↔Mitglied-Abwesenheits-Sync (Modul 6.11) läuft seit dem Server-
    // Teardown rein P2P. absence-sync.ts feuert pro Ziel-Peer dieses Event; wir
    // bauen die 1:1-Verbindung auf, senden E2E über den DataChannel und puffern
    // bei offline-Peer in der Absence-Outbox (flush beim `connected`-Status).
    const onSendAbsenceRelay = async (e: Event) => {
      const detail = (e as CustomEvent<{ targetUserId: string; message: AbsenceRelayMessage }>).detail;
      if (!detail?.targetUserId || !detail?.message) return;
      const side = hausSide(detail.message.spaceId); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
      if (detail.targetUserId === myDeviceId) return;
      const message = detail.message;
      const key = absencePendingKey(message);
      // 4350a: through the delivery door (row `absence`): parked in the travelling
      // pot before sending, cleared by the receipt of a device that acknowledges
      // it (`houseRelayAckCapable`), else by the send success; without a line it
      // goes to the recipient's Nest. The wake stays the Haus's (`space`, 873h/G5).
      await deliver("absence", { fromDeviceId: myDeviceId, anchors: [detail.targetUserId] }, houseWire(message.spaceId, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsHouseRelayAck(t.roomId),
        park: (t, ack) => addAbsencePending(t.roomId, message, ack),
        unpark: (t) => removeAbsencePending(t.roomId, key, message),
        send: (t, ack) => manager.sendAbsenceRelay(t.room, ack ? { ...message, _ob: ack } : message),
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      }));
    };

    // ── Taschengeld-Einstellung (11.14) ─────────────────────────────────────
    // Der Verwalter verteilt die Einstellung an die Safe-Space-Runde des
    // Kindes (Kind-Geräte + Mit-Verwalter); offline → Pending-Outbox je
    // Leitung (nur die neueste Einstellung je Kind) + inhaltsloser Weck-Ruf.
    const onSendPocketMoneyConfig = async (e: Event) => {
      const detail = (e as CustomEvent<{ config: PocketMoneyConfig; targetDeviceIds: string[]; silent?: boolean }>).detail;
      if (!detail?.config || !Array.isArray(detail.targetDeviceIds)) return;
      const msg: PocketMoneyConfigMessage = { _t: 'pocket_money_config', senderDeviceId: myDeviceId, config: detail.config };
      const { waker } = sideOf(identity);
      const item: PocketMoneyPending = { kind: 'config', config: detail.config };
      // 4350d: through the delivery door (row `pocket-money`): parked in the
      // travelling pot before sending (one item per slot), cleared by the
      // receipt of a device that acknowledges (`pocketMoneyAckCapable`), else by
      // the send success; without a line it goes to the recipient's Nest. 3313:
      // the wake is the circle's (`moment`); `silent` = the carried balance lifted on opening the circle, nothing anyone did.
      await deliver("pocket-money", { fromDeviceId: myDeviceId, anchors: othersOnly(detail.targetDeviceIds, myDeviceId) }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsPocketMoneyAck(t.roomId),
        park: (t, ack) => addPocketMoneyPending(t.roomId, item, ack),
        unpark: (t) => { removePocketMoneyPending(t.roomId, item); },
        send: (t, ack) => manager.sendPocketMoneyConfig(t.room, ack ? { ...msg, _ob: ack } : msg),
        wake: (t, how) => { if (!detail.silent) sendDeliveryWake(waker, t, how); },
      });
    };

    listenEarly(window, 'aregoland-send-calendar-invite', onSendInvite, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-calendar-invite-cancel', onSendInviteCancel, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-calendar-rsvp', onSendRsvp, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-calendar-proposal', onSendProposal, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-calendar-proposal-response', onSendProposalResponse, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-event-alternative-proposal', onSendEventAlt, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-task-invite', onSendTaskInvite, 'use-calendar-sync-outbox');
    // Buchungen (Ausgabe/Quittung) und Wünsche/Anfragen — gleicher Fanout.
    const onSendPocketMoneyEntry = async (e: Event) => {
      const detail = (e as CustomEvent<{ entry: PocketMoneyEntry; targetDeviceIds: string[] }>).detail;
      if (!detail?.entry || !Array.isArray(detail.targetDeviceIds)) return;
      const msg: PocketMoneyEntryMessage = { _t: 'pocket_money_entry', senderDeviceId: myDeviceId, entry: detail.entry };
      const { waker } = sideOf(identity);
      const item: PocketMoneyPending = { kind: 'entry', entry: detail.entry };
      // 4350d: through the delivery door (row `pocket-money`): parked in the
      // travelling pot before sending (one item per slot), cleared by the
      // receipt of a device that acknowledges (`pocketMoneyAckCapable`), else by
      // the send success; without a line it goes to the recipient's Nest. 3313:
      // the wake is the circle's (`moment`).
      await deliver("pocket-money", { fromDeviceId: myDeviceId, anchors: othersOnly(detail.targetDeviceIds, myDeviceId) }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsPocketMoneyAck(t.roomId),
        park: (t, ack) => addPocketMoneyPending(t.roomId, item, ack),
        unpark: (t) => { removePocketMoneyPending(t.roomId, item); },
        send: (t, ack) => manager.sendPocketMoneyEntry(t.room, ack ? { ...msg, _ob: ack } : msg),
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };
    const onSendPocketMoneyRequest = async (e: Event) => {
      const detail = (e as CustomEvent<{ request: PocketMoneyRequest; targetDeviceIds: string[] }>).detail;
      if (!detail?.request || !Array.isArray(detail.targetDeviceIds)) return;
      const msg: PocketMoneyRequestMessage = { _t: 'pocket_money_request', senderDeviceId: myDeviceId, request: detail.request };
      const { waker } = sideOf(identity);
      const item: PocketMoneyPending = { kind: 'request', request: detail.request };
      // 4350d: through the delivery door (row `pocket-money`): parked in the
      // travelling pot before sending (one item per slot), cleared by the
      // receipt of a device that acknowledges (`pocketMoneyAckCapable`), else by
      // the send success; without a line it goes to the recipient's Nest. 3313:
      // the wake is the circle's (`moment`).
      await deliver("pocket-money", { fromDeviceId: myDeviceId, anchors: othersOnly(detail.targetDeviceIds, myDeviceId) }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsPocketMoneyAck(t.roomId),
        park: (t, ack) => addPocketMoneyPending(t.roomId, item, ack),
        unpark: (t) => { removePocketMoneyPending(t.roomId, item); },
        send: (t, ack) => manager.sendPocketMoneyRequest(t.room, ack ? { ...msg, _ob: ack } : msg),
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    // Familien-Runde (11.15): Verwalter → Kind-Geräte, offline in die Outbox.
    const onSendFamilyRound = async (e: Event) => {
      const detail = (e as CustomEvent<{ round: FamilyRound; targetDeviceIds: string[]; silent?: boolean }>).detail;
      if (!detail?.round || !Array.isArray(detail.targetDeviceIds)) return;
      const msg: FamilyRoundMessage = { _t: 'family_round', senderDeviceId: myDeviceId, round: detail.round };
      const { waker } = sideOf(identity);
      // 4350e: through the delivery door (row `family-round`): parked in the
      // travelling pot before sending (one round per child), cleared by the
      // receipt of a device that acknowledges (`familyRoundAckCapable`), else by
      // the send success; without a line it goes to the recipient's Nest.
      // `silent` = reiner Abgleich beim App-Start, kein neues Ereignis — ohne
      // diese Schranke meldete jeder App-Start „Neue Familien-Meldung".
      await deliver("family-round", { fromDeviceId: myDeviceId, anchors: detail.targetDeviceIds.filter((id) => !!id && id !== myDeviceId) }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsFamilyRoundAck(t.roomId),
        park: (t, ack) => addFamilyRoundPending(t.roomId, detail.round, ack),
        unpark: (t) => { removeFamilyRoundPending(t.roomId, detail.round); },
        send: (t, ack) => manager.sendFamilyRound(t.room, ack ? { ...msg, _ob: ack } : msg),
        wake: (t, how) => { if (!detail.silent) sendDeliveryWake(waker, t, how); },
      });
    };

    // 5737c: the Nest invitation (10.77) to every device of the contact, and
    // the contact's decline to every device of the owner — through the
    // delivery door (rows `nest-invite`, `nest-invite-answer`): parked in the
    // travelling pot before sending (one per place and line), cleared only by
    // the receipt (no capability: a device that does not know the invitation
    // cannot take the place), without a line to the recipient's Nest.
    const onSendNestInvite = async (e: Event) => {
      const detail = (e as CustomEvent<{ invite: NestInvite; contactDeviceId: string }>).detail;
      if (!detail?.invite || !detail.contactDeviceId || detail.contactDeviceId === myDeviceId) return;
      const msg: NestInviteMessage = { _t: 'nest_invite', senderDeviceId: myDeviceId, invite: detail.invite };
      const { waker } = sideOf(identity);
      await deliver("nest-invite", { fromDeviceId: myDeviceId, anchors: [detail.contactDeviceId] }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: () => true,
        park: (t, ack) => addNestInvitePending(t.roomId, detail.invite, ack),
        unpark: (t) => { removeNestInvitePending(t.roomId, detail.invite); },
        send: (t, ack) => manager.sendNestInvite(t.room, ack ? { ...msg, _ob: ack } : msg),
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };
    const onSendNestInviteAnswer = async (e: Event) => {
      const detail = (e as CustomEvent<{ answer: NestInviteAnswer; ownerDeviceId: string }>).detail;
      if (!detail?.answer || !detail.ownerDeviceId || detail.ownerDeviceId === myDeviceId) return;
      const msg: NestInviteAnswerMessage = { _t: 'nest_invite_answer', senderDeviceId: myDeviceId, answer: detail.answer };
      const { waker } = sideOf(identity);
      await deliver("nest-invite-answer", { fromDeviceId: myDeviceId, anchors: [detail.ownerDeviceId] }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: () => true,
        park: (t, ack) => addNestAnswerPending(t.roomId, detail.answer, ack),
        unpark: (t) => { removeNestAnswerPending(t.roomId, detail.answer); },
        send: (t, ack) => manager.sendNestInviteAnswer(t.room, ack ? { ...msg, _ob: ack } : msg),
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    // Bereichs-Einschalt-Stand (11.17): geteilt an alle Gruppen-Mitglieder-Geräte.
    const onSendGroupAreas = async (e: Event) => {
      const detail = (e as CustomEvent<{ config: GroupAreaConfig; recipientDeviceIds: string[] }>).detail;
      if (!detail?.config || !Array.isArray(detail.recipientDeviceIds)) return;

      const side = groupSide(detail.config.groupId); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
     const msg: GroupAreaConfigMessage = { _t: 'group_areas', senderDeviceId: myDeviceId, config: detail.config };
      // 4348d: through the delivery door, row `group-area-switch` — parked
      // before sending (in the travelling pot), cleared by the member's
      // receipt where it acknowledges the switch, else by the send success.
      await deliver("group-area-switch", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsGroupAreaSwitchAck(t.roomId),
        send: (t, ack) => manager.sendGroupAreaConfig(t.room, ack ? { ...msg, _ob: ack } : msg),
        park: (t, ack) => addGroupAreasPending(t.roomId, detail.config, ack),
        unpark: (t) => { removeGroupAreasPending(t.roomId, detail.config.groupId, detail.config.updatedAt); },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    // Pinnwand-Eintrag (11.18): P2P an alle Gruppen-Mitglieder-Geräte.
    const onSendPinboard = async (e: Event) => {
      const detail = (e as CustomEvent<{ entry: PinboardEntry; recipientDeviceIds: string[] }>).detail;
      if (!detail?.entry || !Array.isArray(detail.recipientDeviceIds)) return;

      const side = groupSide(detail.entry.groupId); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
     const msg: PinboardMessage = { _t: 'pinboard_post', senderDeviceId: myDeviceId, entry: detail.entry };
      // 1661 (Schritt D): durch die Zustell-Tür, Zeile `group-area`. Verhalten
      // unverändert — die Zeile sagt, was hier vorher als Schleife stand:
      // `person-devices` (jedes belegte Gerät jeder übergebenen Person, über die
      // Empfänger-Tür), vorgemerkt erst nach einem Fehlschlag, keine
      // Sende-Historie, geweckt mit `family`. Dass diese sechs Bereiche keinen
      // Weg zum EIGENEN Zweitgerät haben, steht in der Zeile (`mirror: none`) und
      // hat sein eigenes Deckblatt — 1655. Hier wird nichts repariert.
      //
      // Die Anker sind schon Geräte-Kennungen (`recipientDevicesOf` hat je
      // Mitglied bereits aufgefächert); `person-devices` darüber ist idempotent —
      // die Geschwister eines Geschwister-Geräts sind dieselbe Person. (Der
      // Smoke, der das maß, fiel im Schnitt 2870a69d.)
      await deliver("group-area", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsGroupAreaAck(t.roomId),
        send: (t, ack) => manager.sendPinboard(t.room, ack ? { ...msg, _ob: ack } : msg),
        park: (t, ack) => addPinboardPending(t.roomId, detail.entry, ack),
        unpark: (t) => { removePinboardPending(t.roomId, detail.entry.id, detail.entry.updatedAt); },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    // „Wer bringt was"-Liste (11.19): P2P an alle Gruppen-Mitglieder-Geräte.
    const onSendBringList = async (e: Event) => {
      const detail = (e as CustomEvent<{ list: BringList; recipientDeviceIds: string[] }>).detail;
      if (!detail?.list || !Array.isArray(detail.recipientDeviceIds)) return;

      const side = groupSide(detail.list.groupId); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
     const msg: BringListMessage = { _t: 'bring_list_post', senderDeviceId: myDeviceId, list: detail.list };
      // 1661 (Schritt D): durch die Zustell-Tür, Zeile `group-area` — siehe die
      // Pinnwand oben.
      await deliver("group-area", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsGroupAreaAck(t.roomId),
        send: (t, ack) => manager.sendBringList(t.room, ack ? { ...msg, _ob: ack } : msg),
        park: (t, ack) => addBringPending(t.roomId, detail.list, ack),
        unpark: (t) => { removeBringPending(t.roomId, detail.list.id); },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    // „Essen" (0.1.107): an offer to every member device — the same door and row as „Wer bringt was".
    const onSendFoodOffer = async (e: Event) => {
      const detail = (e as CustomEvent<{ offer: FoodOffer; recipientDeviceIds: string[] }>).detail;
      if (!detail?.offer || !Array.isArray(detail.recipientDeviceIds)) return;
      const side = groupSide(detail.offer.groupId);
      if (!side) return;
      const { myDeviceId, waker } = side;
      const msg: FoodOfferMessage = { _t: 'food_offer_post', senderDeviceId: myDeviceId, offer: detail.offer };
      await deliver("group-area", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsGroupAreaAck(t.roomId),
        send: (t, ack) => manager.sendFoodOffer(t.room, ack ? { ...msg, _ob: ack } : msg),
        park: (t, ack) => addFoodPending(t.roomId, detail.offer, ack),
        unpark: (t) => { removeFoodPending(t.roomId, detail.offer.id); },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    // „Mahlzeiten teilen" (0.1.106): to the picked contacts' and group members'
    // devices, a pair room each, the way a circle area goes.
    const onSendMealSuggestion = async (e: Event) => {
      const detail = (e as CustomEvent<{ suggestion: MealSuggestion; recipientDeviceIds: string[] }>).detail;
      if (!detail?.suggestion || !Array.isArray(detail.recipientDeviceIds)) return;
      const side = selfSide(detail.suggestion.fromDeviceId);
      if (!side) return;
      const { myDeviceId, waker } = side;
      const msg: MealSuggestionMessage = { _t: 'meal_suggestion_post', senderDeviceId: myDeviceId, suggestion: detail.suggestion };
      await deliver("meal-suggestion", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsMealSuggestion(t.roomId),
        // 3005ai: my name per recipient — a suggestion is not passed on.
        send: (t, ack) => {
          const one = { ...msg, suggestion: withOwnNameField(detail.suggestion, 'fromName', [t.deviceId], myDeviceId) };
          return manager.sendMealSuggestion(t.room, ack ? { ...one, _ob: ack } : one);
        },
        park: (t, ack) => addMealSuggestionPending(t.roomId, withOwnNameField(detail.suggestion, 'fromName', [t.deviceId], myDeviceId), ack),
        unpark: (t) => { removeMealSuggestionPending(t.roomId, detail.suggestion.id); },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    // Einkaufsliste (5.62): kontakt-basiert an alle Haushalts-Mitglieder-Geräte —
    // der ganze Listen-Stand reist im Paket; offline → Pending-Outbox (nur der
    // neueste Stand je Room) + inhaltsfreier Weck-Ruf.
    const onSendShoppingList = async (e: Event) => {
      const detail = (e as CustomEvent<{ payload: ShoppingListPayload; recipientDeviceIds: string[]; silent?: boolean; fromDeviceId?: string }>).detail;
      if (!detail?.payload || !Array.isArray(detail.recipientDeviceIds)) return;
      // 3897an: the receipt stamp is card 11's, in the core's cards module.
      if (!cardsReady()) await whenCards();
      // 3301 (H5c): a profile's household list goes as the profile.
      const side = selfSide(detail.fromDeviceId);
      if (!side) return;
      const { myDeviceId, waker } = side;
      const msg: ShoppingListMessage = { _t: 'shopping_list_post', senderDeviceId: myDeviceId, payload: detail.payload };
      // 4350c: through the delivery door (row `shopping-list`): parked in the
      // travelling pot before sending (one version per line — the newest
      // replaces the waiting one), cleared by the receipt of a device that
      // acknowledges (`shoppingAckCapable`), else by the send success; without a
      // line it goes to the recipient's Nest. 3313: the list wakes as a list
      // entry (tap → Alltag); `silent` = the meal-plan reconcile at midnight or
      // app start: nobody did anything, nobody is woken for it.
      await deliver("shopping-list", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds.filter((id) => !!id && id !== myDeviceId) }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsShoppingAck(t.roomId),
        park: (t, ack) => addShoppingPending(t.roomId, msg, ack),
        unpark: (t) => removeShoppingPending(t.roomId, detail.payload),
        send: (t, ack) => manager.sendShoppingList(t.room, ack ? { ...msg, _ob: ack } : msg),
        wake: (t, how) => { if (!detail.silent) sendDeliveryWake(waker, t, how); },
      });
    };

    // Abstimmung (11.21): P2P an alle Gruppen-Mitglieder-Geräte.
    const onSendPoll = async (e: Event) => {
      const detail = (e as CustomEvent<{ poll: Poll; recipientDeviceIds: string[] }>).detail;
      if (!detail?.poll || !Array.isArray(detail.recipientDeviceIds)) return;

      const side = groupSide(detail.poll.groupId); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
     const msg: PollMessage = { _t: 'poll_post', senderDeviceId: myDeviceId, poll: detail.poll };
      // 1661 (Schritt D): durch die Zustell-Tür, Zeile `group-area` — siehe die
      // Pinnwand oben.
      await deliver("group-area", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsGroupAreaAck(t.roomId),
        send: (t, ack) => manager.sendPoll(t.room, ack ? { ...msg, _ob: ack } : msg),
        park: (t, ack) => addPollPending(t.roomId, detail.poll, ack),
        unpark: (t) => { removePollPending(t.roomId, detail.poll.id); },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    // Stundenplan (11.28): P2P an alle Gruppen-Mitglieder-Geräte.
    const onSendTimetable = async (e: Event) => {
      const detail = (e as CustomEvent<{ plan: TimetablePlan; recipientDeviceIds: string[] }>).detail;
      if (!detail?.plan || !Array.isArray(detail.recipientDeviceIds)) return;

      const side = groupSide(detail.plan.groupId); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
     const msg: TimetablePlanMessage = { _t: 'timetable_plan', senderDeviceId: myDeviceId, plan: detail.plan };
      // 1661 (Schritt D): durch die Zustell-Tür, Zeile `group-area` — siehe die
      // Pinnwand oben.
      await deliver("group-area", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsGroupAreaAck(t.roomId),
        send: (t, ack) => manager.sendTimetablePlan(t.room, ack ? { ...msg, _ob: ack } : msg),
        park: (t, ack) => addTimetablePending(t.roomId, detail.plan, ack),
        unpark: (t) => { removeTimetablePending(t.roomId, detail.plan.id); },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    // Kosten-Item (11.22): Ausgabe/Ausgleich P2P an alle Gruppen-Mitglieder-Geräte.
    const onSendCostItem = async (e: Event) => {
      const detail = (e as CustomEvent<{ kind: CostItemKind; item: Expense | Settlement; recipientDeviceIds: string[] }>).detail;
      if (!detail?.item || !detail?.kind || !Array.isArray(detail.recipientDeviceIds)) return;

      const side = groupSide(detail.item.groupId); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
     const msg: CostItemMessage = { _t: 'cost_item', senderDeviceId: myDeviceId, kind: detail.kind, item: detail.item };
      // 1661 (Schritt D): durch die Zustell-Tür, Zeile `group-area` — siehe die
      // Pinnwand oben.
      await deliver("group-area", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsGroupAreaAck(t.roomId),
        send: (t, ack) => manager.sendCostItem(t.room, ack ? { ...msg, _ob: ack } : msg),
        park: (t, ack) => addCostPending(t.roomId, detail.kind, detail.item, ack),
        unpark: (t) => { removeCostPending(t.roomId, detail.item.id); },
        wake: (t, how) => sendDeliveryWake(waker, t, how),
      });
    };

    // Budget-Item (11.23): Einstellung/Ausgabe des persönlichen Frei-Betrags P2P an
    // alle Gruppen-Mitglieder-Geräte. Gutschriften reisen NICHT — die rechnet jedes
    // Gerät selbst aus der Einstellung.
    const onSendBudgetItem = async (e: Event) => {
      const detail = (e as CustomEvent<{ kind: BudgetItemKind; item: BudgetConfig | BudgetEntry; recipientDeviceIds: string[]; silent?: boolean }>).detail;
      if (!detail?.item || !detail?.kind || !Array.isArray(detail.recipientDeviceIds)) return;

      const side = groupSide(detail.item.groupId); // 3301 (H5c)
      if (!side) return;
      const { myDeviceId, waker } = side;
     const msg: BudgetItemMessage = { _t: 'budget_item', senderDeviceId: myDeviceId, kind: detail.kind, item: detail.item };
      // 1661 (Schritt D): durch die Zustell-Tür, Zeile `group-area` — siehe die
      // Pinnwand oben.
      await deliver("group-area", { fromDeviceId: myDeviceId, anchors: detail.recipientDeviceIds }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsGroupAreaAck(t.roomId),
        send: (t, ack) => manager.sendBudgetItem(t.room, ack ? { ...msg, _ob: ack } : msg),
        park: (t, ack) => addBudgetPending(t.roomId, { kind: detail.kind, item: detail.item }, ack),
        unpark: (t) => { removeBudgetPending(t.roomId, { kind: detail.kind, item: detail.item }); },
        // 3313: a migrated setting is no news — parked and delivered, nobody woken.
        wake: (t, how) => { if (!detail.silent) sendDeliveryWake(waker, t, how); },
      });
    };

    // One record of a group's points (11.78), one Sendung per form (`group-points.ts`).
    const onSendPointsItem = async (e: Event) => {
      const { recipientDeviceIds, silent, ...entry } = (e as CustomEvent<SendPoints>).detail;
      const side = groupSide(entry.groupId);
      if (!side) return;
      const { myDeviceId, waker } = side;
      const msg: PointsItemMessage = { _t: 'points_item', senderDeviceId: myDeviceId, ...entry };
      await deliver("group-area", { fromDeviceId: myDeviceId, anchors: recipientDeviceIds }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsGroupAreaAck(t.roomId),
        send: (t, ack) => manager.sendPointsItem(t.room, ack ? { ...msg, _ob: ack } : msg),
        park: (t, ack) => addPointsPending(t.roomId, entry, ack),
        unpark: (t) => { removePointsPending(t.roomId, entry); },
        wake: (t, how) => { if (!silent) sendDeliveryWake(waker, t, how); },
      });
    };

    // 6791g: one record of a house's points (6.142), one Sendung per form (`house-points.ts`).
    const onSendHousePoints = async (e: Event) => {
      const { packet, recipientDeviceIds, silent } = (e as CustomEvent<SendHousePoints>).detail;
      const side = hausSide(packet.spaceId);
      if (!side) return;
      await deliver("house-points", { fromDeviceId: side.myDeviceId, anchors: recipientDeviceIds }, houseWire(packet.spaceId, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: () => true,
        send: (t, ack) => manager.sendHousePoints(t.room, housePointsWire(packet, ack)),
        park: (t, ack) => housePointsQueue.add(t.roomId, packet, ack),
        unpark: (t) => { housePointsQueue.remove(t.roomId, packet); },
        wake: (t, how) => { if (!silent) sendDeliveryWake(side.waker, t, how); },
      }));
    };

    // 7197: a post of a house chat to every device that may read it (6.24, `house-chat-post.ts`).
    const onSendHouseChat = async (e: Event) => {
      const { order, recipientDeviceIds } = (e as CustomEvent<SendHouseChat>).detail;
      const side = hausSide(order.spaceId);
      const load = side ? await houseChatLoad(order) : null;
      if (!side || !load) return;
      await deliver("house-chat", { fromDeviceId: side.myDeviceId, anchors: recipientDeviceIds }, houseWire(order.spaceId, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: () => true,
        send: (t, ack) => sendHouseChatLoad(manager, t.room, t.deviceId, load, ack),
        park: (t, ack) => houseChatQueue.add(t.roomId, order, ack),
        parkMany: (ps) => addHouseChatPending(order, ps.map(({ target: t, ack }) => ({ roomId: t.roomId, ack }))),
        unpark: (t) => { houseChatQueue.remove(t.roomId, order); },
      }));
    };

    listenEarly(window, 'aregoland-send-budget-item', onSendBudgetItem, 'use-calendar-sync-outbox');
    listenEarly(window, SEND_POINTS_EVENT, onSendPointsItem, 'use-calendar-sync-outbox');
    listenEarly(window, SEND_HOUSE_POINTS_EVENT, onSendHousePoints, 'use-calendar-sync-outbox');
    listenEarly(window, SEND_HOUSE_CHAT_EVENT, onSendHouseChat, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-pocket-money-config', onSendPocketMoneyConfig, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-family-round', onSendFamilyRound, 'use-calendar-sync-outbox');
    listenEarly(window, NEST_INVITE_SEND_EVENT, onSendNestInvite, 'use-calendar-sync-outbox');
    listenEarly(window, NEST_INVITE_ANSWER_SEND_EVENT, onSendNestInviteAnswer, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-group-areas', onSendGroupAreas, 'use-calendar-sync-outbox');
    // Anhang (11.20): chunked P2P an alle Gruppen-Mitglieder-Geräte.
    const onSendAttachment = async (e: Event) => {
      const detail = (e as CustomEvent<{ attachmentId: string; dataUrl: string; mime: string; groupId: string; scope?: 'group' | 'task'; speakerDeviceId?: string; recipientDeviceIds: string[] }>).detail;
      if (!detail?.attachmentId || !detail.dataUrl || !Array.isArray(detail.recipientDeviceIds)) return;

      // 3301 (H5c): a group's attachment as the identity the group knows. 3347g:
      // a task's proof as the identity its report goes as (`speakerDeviceId`),
      // not from the page beside a report sent as the profile.
      const side = detail.scope === 'task' ? selfSide(detail.speakerDeviceId) : groupSide(detail.groupId);
      if (!side) return;
      const { myDeviceId, wakePeer } = side;
     for (const target of detail.recipientDeviceIds) {
        if (!target || target === myDeviceId) continue;
        const roomId = deriveRoomId(myDeviceId, target);
        manager.connect(roomId);
        // Park before sending (P16) — see room tasks. 2950q: parked always with
        // a receipt id, as the door parks `group-area` (2912x): whether this
        // member acknowledges is only known at the handshake. Towards one that
        // acknowledges attachments only its receipt clears the entry — it comes
        // once the bytes lie in its store; towards any other the send does.
        const ob = makeAckId();
        const acknowledges = manager.peerSupportsAttachmentAck(roomId);
        const parked = addAttachmentPending(roomId, { attachmentId: detail.attachmentId, groupId: detail.groupId, ...(detail.scope ? { scope: detail.scope } : {}) }, ob);
        const startedAt = Date.now();
        const sent = await manager.sendAttachment(beforeDoorIssuer.issue(roomId, 'group-area'), { // 2943 (G MED 8): one-shot pass
          attachmentId: detail.attachmentId, dataUrl: detail.dataUrl, mime: detail.mime, groupId: detail.groupId, scope: detail.scope, senderDeviceId: myDeviceId,
        }, idWithoutLine(roomId, acknowledges ? ob : null, ob)); // 7063: without a line the Nest needs the id
        if (sent) {
          if (acknowledges) noteDoorSend('group-area', roomId, ob, startedAt);
          else removeAttachmentPending(roomId, detail.attachmentId);
        } else {
          if (!parked) console.warn('[attachment] attachment neither sent nor queued', roomId);
          // 873h: Ein Anhang begleitet einen Gruppen-Chat bzw. eine Aufgabe — mit
          // DEREN Weck-Typ wecken (task-Anhang → 'task', Gruppen-Anhang → 'message'),
          // damit die Meldung zum referenzierenden Inhalt passt statt einen eigenen
          // Datei-Ping zu doppeln. (Kein 'family': Gruppen-Anhänge sind Menschen-
          // Gruppen-Chats, keine Familien-Meldungen.)
          wakePeer(target, detail.scope === 'task' ? 'task' : 'message');
        }
      }
    };

    listenEarly(window, 'aregoland-send-pinboard', onSendPinboard, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-bring-list', onSendBringList, 'use-calendar-sync-outbox');
    listenEarly(window, FOOD_SEND_EVENT, onSendFoodOffer, 'use-calendar-sync-outbox');
    listenEarly(window, MEAL_SUGGESTION_SEND_EVENT, onSendMealSuggestion, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-shopping-list', onSendShoppingList, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-poll', onSendPoll, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-timetable', onSendTimetable, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-cost-item', onSendCostItem, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-attachment', onSendAttachment, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-pocket-money-entry', onSendPocketMoneyEntry, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-pocket-money-request', onSendPocketMoneyRequest, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-moment', onSendMoment, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-moment-revoke', onSendMomentRevoke, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-moment-react', onSendMomentReact, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-moment-comment', onSendMomentComment, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-task-status-update', onSendTaskStatusUpdate, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-task-invite-revoke', onSendTaskInviteRevoke, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-task-list-invite-revoke', onSendTaskListInviteRevoke, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-task-invite-decline', onSendTaskInviteDecline, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-task-approval-report', onSendTaskApprovalReport, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-task-approval-decision', onSendTaskApprovalDecision, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-task-list-invite', onSendTaskListInvite, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-task-list-item-status', onSendTaskListItemStatus, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-task-discussion', onSendTaskDiscussion, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-room-task-upsert', onSendRoomTaskUpsert, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-room-task-remove', onSendRoomTaskRemove, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-room-task-comment', onSendRoomTaskComment, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-booking-relay', onSendBookingRelay, 'use-calendar-sync-outbox');
    listenEarly(window, 'aregoland-send-absence-relay', onSendAbsenceRelay, 'use-calendar-sync-outbox');
    // 4882f: a new member or a changed role gets the booking view of every
    // Haus where this device holds templates (booking-sync.ts). The first look
    // after the start only records who is there.
    let bookingWatchLive = true;
    void whenCards().then(() => { if (bookingWatchLive) distributeOnMemberChange(); });
    const stopBookingWatch = subscribeSpacesChanged(() => {
      if (cardsReady()) distributeOnMemberChange();
    });

    // Beim Mount: alle bereits offenen Verbindungen auf gepufferte Pakete prüfen
    // — über die gemeinsame Flush-Kette in `calendar-invitations.ts`, dieselbe
    // wie beim Reconnect-Flush (`use-p2p-handlers`). Es waren zwei Ketten, und
    // sie waren verschieden: der Reconnect-Flush kannte `slot_request`/
    // `slot_response` nicht, ein solcher Eintrag am Anfang blockierte dort den
    // ganzen Room (1645a, dieselbe Aufräumung wie bei den Aufgaben).
    // 3886b: only where the line stands, as the sentence above says. A room
    // without one went out „nicht erreicht · keine Leitung" on every start
    // (#142/#143) — the return wave connects it, and its 'connected' flushes.
    for (const roomId of listPendingRooms()) {
      if (manager.isConnected(roomId)) void flushCalendarPendingQueue(manager, roomId);
    }

    // Beim Mount: alle gepufferten Task-Pakete nachreichen (1108d) — über die
    // gemeinsame Flush-Kette in task-invitations.ts, dieselbe wie beim
    // Reconnect-Flush (use-p2p-handlers). Eine eigene Typ-Kette hier war eine
    // unvollständige Dublette: Revoke/Decline fehlten, und ein solches Item am
    // Queue-Anfang blockierte den ganzen Mount-Flush der Room-Queue.
    for (const roomId of listTaskPendingRooms()) {
      if (manager.isConnected(roomId)) void flushTaskPendingQueue(manager, roomId);
    }

    // Beim Mount: alle gepufferten Räume-Aufgaben-, Buchungs- und
    // Abwesenheits-Pakete nachreichen (1158a, 379c, 379d) — über dieselben
    // Flush-Funktionen wie der Reconnect-Flush (use-p2p-handlers). Die laufen
    // je Leitung nur einmal gleichzeitig; zwei eigene Ketten hier und dort
    // schickten dieselben Pakete doppelt.
    // 4720c: only where the line stands, as for calendar and tasks above (3886b);
    // 'connected' flushes the rest (use-p2p-handlers).
    const flushHouseQueues = (goes: (roomId: string) => boolean) => {
      for (const roomId of listRoomTaskPendingRooms()) {
        if (goes(roomId)) void flushRoomTaskPendingQueue(manager, roomId).catch((err) => console.warn('[room-tasks] house flush failed', err));
      }
      for (const roomId of housePointsQueue.rooms()) {
        if (goes(roomId)) void flushHousePoints((room, msg) => manager.sendHousePoints(room, msg), roomId).catch((err) => console.warn('[points] house flush failed', err));
      }
      for (const roomId of houseChatQueue.rooms()) {
        if (goes(roomId)) void flushHouseChat(manager, roomId).catch((err) => console.warn('[space-chat] house flush failed', err));
      }
      for (const roomId of listBookingPendingRooms()) {
        if (goes(roomId)) void flushBookingPendingQueue(manager, roomId).catch((err) => console.warn('[booking] house flush failed', err));
      }
      for (const roomId of listAbsencePendingRooms()) {
        if (goes(roomId)) void flushAbsencePendingQueue(manager, roomId).catch((err) => console.warn('[absence] house flush failed', err));
      }
    };
    flushHouseQueues((roomId) => manager.isConnected(roomId));
    // 7197x: the server could not say whom the house has shut out, now it did —
    // also without a line: then the packet goes to their Nest or the relay.
    const onHouseDoorsKnown = () => flushHouseQueues(() => true);
    window.addEventListener(HOUSE_DOORS_KNOWN, onHouseDoorsKnown);

    return () => {
      window.removeEventListener(HOUSE_DOORS_KNOWN, onHouseDoorsKnown);
      window.removeEventListener('aregoland-send-calendar-invite', onSendInvite);
      window.removeEventListener('aregoland-send-calendar-invite-cancel', onSendInviteCancel);
      window.removeEventListener('aregoland-send-calendar-rsvp', onSendRsvp);
      window.removeEventListener('aregoland-send-calendar-proposal', onSendProposal);
      window.removeEventListener('aregoland-send-calendar-proposal-response', onSendProposalResponse);
      window.removeEventListener('aregoland-send-event-alternative-proposal', onSendEventAlt);
      window.removeEventListener('aregoland-send-task-invite', onSendTaskInvite);
      window.removeEventListener('aregoland-send-pocket-money-config', onSendPocketMoneyConfig);
      window.removeEventListener('aregoland-send-group-areas', onSendGroupAreas);
      window.removeEventListener('aregoland-send-pinboard', onSendPinboard);
      window.removeEventListener('aregoland-send-bring-list', onSendBringList);
      window.removeEventListener(FOOD_SEND_EVENT, onSendFoodOffer);
      window.removeEventListener(MEAL_SUGGESTION_SEND_EVENT, onSendMealSuggestion);
      window.removeEventListener('aregoland-send-shopping-list', onSendShoppingList);
      window.removeEventListener('aregoland-send-poll', onSendPoll);
      window.removeEventListener('aregoland-send-timetable', onSendTimetable);
      window.removeEventListener('aregoland-send-cost-item', onSendCostItem);
      window.removeEventListener('aregoland-send-budget-item', onSendBudgetItem);
      window.removeEventListener(SEND_POINTS_EVENT, onSendPointsItem);
      window.removeEventListener(SEND_HOUSE_POINTS_EVENT, onSendHousePoints);
      window.removeEventListener(SEND_HOUSE_CHAT_EVENT, onSendHouseChat);
      window.removeEventListener('aregoland-send-attachment', onSendAttachment);
      window.removeEventListener('aregoland-send-family-round', onSendFamilyRound);
      window.removeEventListener(NEST_INVITE_SEND_EVENT, onSendNestInvite);
      window.removeEventListener(NEST_INVITE_ANSWER_SEND_EVENT, onSendNestInviteAnswer);
      window.removeEventListener('aregoland-send-pocket-money-entry', onSendPocketMoneyEntry);
      window.removeEventListener('aregoland-send-pocket-money-request', onSendPocketMoneyRequest);
      window.removeEventListener('aregoland-send-moment', onSendMoment);
      window.removeEventListener('aregoland-send-moment-revoke', onSendMomentRevoke);
      window.removeEventListener('aregoland-send-moment-react', onSendMomentReact);
      window.removeEventListener('aregoland-send-moment-comment', onSendMomentComment);
      window.removeEventListener('aregoland-send-task-status-update', onSendTaskStatusUpdate);
      window.removeEventListener('aregoland-send-task-invite-revoke', onSendTaskInviteRevoke);
      window.removeEventListener('aregoland-send-task-list-invite-revoke', onSendTaskListInviteRevoke);
      window.removeEventListener('aregoland-send-task-invite-decline', onSendTaskInviteDecline);
      window.removeEventListener('aregoland-send-task-approval-report', onSendTaskApprovalReport);
      window.removeEventListener('aregoland-send-task-approval-decision', onSendTaskApprovalDecision);
      window.removeEventListener('aregoland-send-task-list-invite', onSendTaskListInvite);
      window.removeEventListener('aregoland-send-task-list-item-status', onSendTaskListItemStatus);
      window.removeEventListener('aregoland-send-task-discussion', onSendTaskDiscussion);
      window.removeEventListener('aregoland-send-room-task-upsert', onSendRoomTaskUpsert);
      window.removeEventListener('aregoland-send-room-task-remove', onSendRoomTaskRemove);
      window.removeEventListener('aregoland-send-room-task-comment', onSendRoomTaskComment);
      window.removeEventListener('aregoland-send-booking-relay', onSendBookingRelay);
      window.removeEventListener('aregoland-send-absence-relay', onSendAbsenceRelay);
      bookingWatchLive = false;
      stopBookingWatch();
    };
  }, [identity, manager]);
}
