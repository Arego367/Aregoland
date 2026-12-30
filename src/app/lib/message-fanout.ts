/**
 * Nachrichten-Fan-out über mehrere Geräte — Multi-Device Phase 4b (Aufgabe 506).
 *
 * SEIT 1661 (Schritt B) IST DAS HIER KEIN EIGENER SENDE-WEG MEHR, sondern die
 * BYTES-Seite von zwei Zeilen der Zustell-Tabelle: `message` und `file`. Wer
 * bekommt es, was weckt ihn, wann wird vorgemerkt, was steht in der
 * Sende-Historie — all das steht jetzt in {@link DELIVERY_RULES} und wird von
 * {@link deliver} ausgeführt; diese Datei liefert nur noch die Griffe dafür
 * (senden, vormerken, eintragen, wecken). Verhalten unverändert: die
 * Reihenfolge, die vorher hier als Schleife stand, steht jetzt dort als Zeile.
 *
 * Was das ändert: der Unterschied zwischen Text und Datei ist keine Eigenheit
 * zweier Funktionen mehr, die man nebeneinanderlegen muss, sondern eine
 * sichtbare Spalte. Er hat beim Umhängen auch gleich eine Korrektur an der
 * Tabelle erzwungen — bei der Datei räumt nur gegenüber einer QUITTIERENDEN
 * Gegenseite die Quittung (`clearedBy: "ack-if-acknowledged"`, seit 1758h; davor
 * `parkAt: "before-send-if-acked"`); in Schritt A stand dort `before-send` mit
 * dem Vorbehalt als Halbsatz im Kommentar.
 *
 * Heute geht eine 1:1-Nachricht an GENAU EINE Pair-Room `deriveRoomId(meinGerät,
 * kontaktBekanntesGerät)` — nur das eine bekannte (Haupt-)Gerät der Gegenseite
 * bekommt sie. Schreibt der Nutzer von einem Zweitgerät (PC) oder hat der Kontakt
 * mehrere Geräte, sieht die jeweils andere Seite nichts (genau Aras' „ich schreibe
 * vom PC, keiner sieht es"). Damit JEDES Gerät des Kontakts die Nachricht bekommt,
 * fächert der Sender sie über jede Geräte-ID aus der vom Kontakt geteilten Liste
 * auf ({@link contact-device-rosters}, Phase 2): eine eigene Pair-Room — und damit
 * eine eigene geprüfte Signal-Session — pro Ziel-Gerät, mit DERSELBEN msgId. Der
 * Empfänger entdoppelt bereits über die msgId (use-p2p-handlers), und die eigenen
 * Geräte spiegeln sich über device-sync (Phase 4c).
 *
 * Die Ziel-Auflösung teilt sich den Apparat mit dem Anruf-Fan-out
 * ({@link resolveCallTargets}): „alle Pair-Rooms zu den Geräten eines Kontakts" ist
 * dieselbe Frage für Anruf und Chat. Gefragt wird sie seit 1661 über
 * {@link deliveryTargetsFor} — dieselbe Auflösung, nur aus der Zeile statt aus
 * dem Aufruf.
 *
 * 1561: „alle Geräte" heißt seither die BELEGTEN. Das bekannte Gerät des
 * Kontakts ist unverändert immer dabei — es ist der Anker, an den der Nutzer
 * geschrieben hat. Aufgefächert wird nur noch an Geschwister-Geräte, die ihre
 * Zugehörigkeit belegen; eine bloß behauptete Geräte-Liste trägt hier sonst
 * einen Fremden in die Empfänger-Menge einer 1:1-Nachricht (**S13**, gemessen
 * 1561e). Siehe {@link delivery-targets}. Die Pro-Gerät-Verschlüsselung (X3DH/Signal)
 * baut der bestehende Pair-Room-Apparat im {@link P2PManager} je Ziel-Room selbst
 * auf — hier wird kein Schlüssel durchgereicht.
 *
 * FAST-PATH (zwingend, null Regression): hat der Kontakt nur EIN bekanntes Gerät
 * (oder noch keine geteilte Liste), gibt es genau ein Ziel und der Fan-out fällt
 * exakt auf den heutigen Einzel-Geräte-Pfad zurück — eine Pair-Room, ein send().
 *
 * EISERNE REGEL: Der Server vermittelt nur (Signaling/Presence/inhaltsloser Weck-
 * Push); die Geräte-Liste stammt P2P vom Kontakt, kein Inhalt und kein Index liegt
 * auf dem Server. Eine nicht zustellbare Nachricht wartet pro Ziel-Room lokal in
 * der Pending-Queue und geht beim (Wieder-)Verbinden dieses Geräts raus.
 */

import { takeBack } from "@/app/lib/send-withdraw";
import { savePendingMessage, savePendingFile, removePendingMessages, removePendingFiles, updatePendingMessageText, type PendingFile } from "@/app/lib/chats";
import { recordContactSend, forgetContactSend, markPacketSent, packetKey } from "@/app/lib/contact-delivery";
import { deliver, type DeliveryTarget, type DeliveryWire } from "@/app/lib/delivery-pipeline";
import { sendDeliveryWake, type DeliveryWaker } from "@/app/lib/delivery-push";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import type { WireReply } from "@/app/lib/reply-quote";
import type { ChatClearReach, P2PManager } from "@/app/lib/p2p-manager";
import {
  addDeletePending, addEditPending, clearPendingChatClear, removeDeletePending, removeEditPending, savePendingChatClear, type PendingDeleteItem, type PendingEditItem,
} from "@/app/lib/chat-signals";
import type { SendRoom } from "@/app/lib/send-room";
import { resolveAllKnownRooms } from "@/app/lib/call-targets";

/** Ergebnis eines Fan-outs über alle Geräte eines Kontakts. */
export interface FanoutResult {
  /** Mindestens ein Ziel-Gerät hat die Nachricht live entgegengenommen. */
  delivered: boolean;
  /**
   * Geräte-IDs, die NICHT live erreicht wurden — die Nachricht wartet pro Ziel-Room
   * in der Pending-Queue. Diese Geräte sind bereits geweckt (die Zeile sagt
   * `audience: "unreached"`), der Reconnect-Flush sendet die wartende Nachricht
   * dann über die geprüfte Leitung nach.
   */
  pendingDeviceIds: string[];
  /**
   * 1818: Geräte, die ZURÜCKGEHALTEN wurden — nicht angestossen, nicht gesendet,
   * nicht geweckt, aber vorgemerkt. Sie sind weder zugestellt noch offen: ein
   * anderes Gerät desselben Menschen bekommt die Nachricht und gibt sie weiter.
   */
  heldDeviceIds: string[];
  /**
   * Wann die Halte zu Ende sind — `null`, wenn keiner lief.
   *
   * Der Absender wartet NICHT darauf: was er von seiner Sendung sieht, hängt am
   * Anker-Zweig (1834). Es steht hier, damit das offene Ende ablesbar ist statt
   * unsichtbar (**P16**) — und damit ein Prüflauf daran misst statt auf Zeit zu
   * hoffen.
   */
  heldSettled: Promise<void> | null;
}

/**
 * Wer weckt. PFLICHT und nicht optional: ein Aufrufer, der ihn weglässt,
 * verschickt sonst still ohne Weckruf — und genau diese Sorte Auslassung sammelt
 * Deckblatt 1661 ein. Fehlt er, meldet der Übersetzer es (**S12**).
 */
export type FanoutWaker = DeliveryWaker;

/**
 * Sendet eine Text-Nachricht an ALLE Geräte des Kontakts. Bei genau einem Ziel
 * identisch zum heutigen `manager.send(roomId, …)`-Pfad. Zusatz-Geräte-Rooms werden
 * vorher angestoßen (lazy mesh: `ensureFreshConnection` ist idempotent — eine
 * stehende Verbindung bleibt unangetastet).
 */
export async function fanOutText(
  manager: P2PManager,
  myDeviceId: string,
  contactDeviceId: string,
  text: string,
  msgId: string,
  waker: FanoutWaker,
  /**
   * When the text was sent — one moment for the first send, the parked order
   * and every resend from it, so the receiver shows when it was written.
   */
  sentAt: number = Date.now(),
  /** 3382y: the quote of a reply — on the first send, in the parked order and on every resend. */
  reply?: WireReply,
  /** 1827: a request to call back — the marker rides on the first send, the parked order and every resend. */
  callback?: boolean,
): Promise<FanoutResult> {
  const wire: DeliveryWire = {
    // JEDE Ziel-Leitung anstoßen — auch die des bekannten Geräts. „Ohnehin
    // verbunden" galt nicht mehr, sobald die WebRTC-Schicht nach einem Netz-Blip
    // weg war (Room hing dauerhaft in 'waiting', Nachricht nur noch in der
    // Queue). ensureFreshConnection ist idempotent: gesunde Leitung = nur ein
    // Liveness-Ping, tote Schicht = Wiederaufbau (Re-Offer/reoffer-Stups).
    ensure: (t) => manager.ensureFreshConnection(t.roomId),
    // 802 (4.77): Outbox-first — die Zeile sagt `before-send`, also merkt die
    // Tür VOR dem Senden vor (idempotent pro msgId). Erst die Empfangs-Quittung
    // des Empfängers (`msg_ack` → onDeliveryAck) räumt den Eintrag; zuckt die
    // Verbindung direkt nach `send()` oder stirbt die App im Quittungs-Fenster,
    // liegt die Nachricht bereits sicher in der Queue.
    park: (t) => savePendingMessage(t.roomId, msgId, text, undefined, undefined, sentAt, reply, callback),
    // 1818 (Card 0.81): DIE GEGENSEITE VON `park` FÜR EIN ZURÜCKGEHALTENES
    // GERÄT. Gerufen nur, wenn der Anker BELEGT hat — die Nachricht liegt bei
    // diesem Menschen und geht über seinen eigenen Abgleich an seine übrigen
    // Geräte.
    //
    // ZWEI SACHEN MÜSSEN WEG, NICHT EINE. Der Warteschlangen-Eintrag, sonst
    // schickt ihn der nächste Flush doch noch hinaus. UND der Eintrag in der
    // Sende-Historie, denn aus ihr baut der Delta-Nachlieferer sein „was kam
    // seit X?" — bliebe er stehen, ginge die Nachricht beim nächsten Treffen
    // dieses Geräts auf dem anderen Weg hinaus. Beides zusammen ist erst der
    // Halt; eines allein verschiebt ihn nur.
    unpark: (t) => {
      removePendingMessages(t.roomId, [msgId]);
      forgetContactSend(t.roomId, "msg", msgId);
    },
    // 1818: Auf den Beleg des Ankers warten — „abgelegt (1844) UND von dort in
    // meinen Abgleich". Der Text quittiert auf die msgId, darum steht sie hier
    // und nicht die Kennung der Tür. Die Frist ist die des Quittungs-Fensters;
    // eine zweite Zahl daneben liefe von ihr weg.
    awaitSpread: (t) => manager.awaitDeliverySpread(t.roomId, msgId),
    note: (t, phase) => {
      if (phase === "queued") recordContactSend(t.roomId, "msg", msgId);
      else markPacketSent(packetKey(t.roomId, "msg", msgId));
    },
    send: async (t) => {
      const ok = await manager.send(t.room, text, msgId, sentAt, reply, callback);
      // 571 chat-Sonde: belegt „direkt P2P, nichts am Server" — nur die Tatsache,
      // niemals der Text (Inhaltsfreiheit, eiserne Regel).
      if (ok) logDiag("chat", "text sent (P2P direct)", `room=${shortId(t.roomId)}`);
      else logDiag("chat", "text queued (peer offline, local)", `room=${shortId(t.roomId)}`);
      return ok;
    },
    // 3495cd: a 1:1 chat is named by its pair room — the receiver knows it as well.
    wake: (t, how) => sendDeliveryWake(waker, t, how, { chat: t.roomId }),
  };
  // `receiptId`: die Gegenseite quittiert Text auf die msgId (`msg_ack`), nicht
  // auf die Kennung der Tür — die Zustell-Sonde misst daran die Zeit bis zur
  // Quittung (Card 0.68). Am Versand ändert es nichts.
  const out = await deliver("message", { fromDeviceId: myDeviceId, anchors: [contactDeviceId], receiptId: msgId }, wire);
  return {
    delivered: out.delivered,
    pendingDeviceIds: out.pendingDeviceIds,
    heldDeviceIds: out.heldDeviceIds,
    heldSettled: out.heldSettled,
  };
}

/**
 * Sendet eine Datei an ALLE Geräte des Kontakts (chunked, gleiche msgId). Analog
 * zu {@link fanOutText}: nicht zugestellte Ziele landen in der Datei-Wiederhol-Queue
 * (IndexedDB) und gehen beim (Wieder-)Verbinden des jeweiligen Geräts raus.
 */
export async function fanOutFile(
  manager: P2PManager,
  myDeviceId: string,
  contactDeviceId: string,
  fileData: Blob | string,
  fileName: string,
  fileMime: string,
  msgId: string,
  waker: FanoutWaker,
  /**
   * 879: Wo die Bytes im Medien-Speicher liegen. Gesetzt ⟹ die Wiederhol-Queue
   * merkt sich nur diesen Verweis statt die Datei je Ziel-Gerät ein weiteres Mal
   * abzulegen. Ohne ihn bleibt es beim bisherigen Weg (Bytes in der Queue) —
   * das gilt für kleine Anhänge und für Aufrufer, die kein Medium angelegt haben.
   */
  mediaId?: string,
  /**
   * When the file was sent — on the first send, in the parked entry and so on
   * every resend from it (`at` on `file_start`), as {@link fanOutText}.
   */
  sentAt: number = Date.now(),
): Promise<FanoutResult> {
  const bytes = typeof fileData === 'string' ? fileData.length : fileData.size;
  // Was in der Wiederhol-Queue landet: der Verweis, wenn die Bytes im
  // Medien-Speicher liegen — sonst die Bytes selbst (kleiner/alter Weg). Ein
  // Blob OHNE Verweis ließe sich nicht vormerken; dann wird gar nicht erst
  // vorgemerkt, statt einen Eintrag ohne Inhalt zu hinterlassen.
  const queued: Omit<PendingFile, 'msgId'> | null = mediaId
    ? { mediaId, fileName, fileMime, sentAt }
    : typeof fileData === 'string'
      ? { fileData, fileName, fileMime, sentAt }
      : null;
  // 802 (4.77): Ein alter Client quittiert Dateien nie (kein `msg_ack` auf die
  // chunkId); räumte die Quittung seinen Eintrag, würde die Datei bei jedem
  // Wiederverbinden komplett neu übertragen. Seit 1758h ist das die Spalte
  // `clearedBy: "ack-if-acknowledged"`: vorgemerkt wird für jede Gegenseite,
  // und für den alten Client räumt die Tür nach gelungenem Senden (`unpark`).
  // Dies ist die Antwort auf die Frage, welche von beiden ein Ziel ist.
  // 3435l: an answer about the TARGET only. It used to be `!!queued && …`: a
  // file that could not be parked (the media store refused it, so no
  // `mediaId`) then counted as „this peer does not acknowledge files" — the
  // probe blamed an older peer, no receipt was awaited, and the sent file
  // never turned „zugestellt" although the peer acknowledged it (Mac → iPhone,
  // 0 of 2). Whether anything is parked is `park`'s answer, not this one.
  // 3993: a peer not introduced yet on this line counts as acknowledging — its
  // entry waits for the receipt; the resend decides again on the live line.
  const acknowledges = (t: DeliveryTarget) => manager.peerMayAcknowledgeFile(t.roomId);

  const wire: DeliveryWire = {
    // Wie bei fanOutText: auch die Leitung des bekannten Geräts anstoßen.
    ensure: (t) => manager.ensureFreshConnection(t.roomId),
    acknowledges,
    park: async (t) => {
      if (!queued) return false;
      await savePendingFile(t.roomId, { msgId, ...queued });
      return true;
    },
    unpark: async (t) => { await removePendingFiles(t.roomId, [msgId]); },
    note: (t, phase) => {
      // NUR für die quittierende Gegenseite — für einen Alt-Client wird nichts
      // eingetragen und nichts gedrosselt (er quittiert nie, die Drossel hinge
      // sonst für immer). Die Sende-Historie hängt hier also an derselben
      // Bedingung wie das Vormerken, und das ist eine Eigenschaft des ZIELS,
      // keine der Sorte — darum steht sie hier und nicht in der Zeile.
      if (!acknowledges(t)) return;
      if (phase === "queued") recordContactSend(t.roomId, "file", msgId);
      // Dass dieser Marker schon beim Vormerken fällt (Resend-Drossel gegen eine
      // parallele Delta-Nachlieferung während des langen Transfers), sagt die
      // Zeile: `sendHistory: "upfront"`.
      else markPacketSent(packetKey(t.roomId, "file", msgId));
    },
    send: async (t) => {
      const ok = await manager.sendFile(t.room, fileData, fileName, fileMime, msgId, sentAt);
      // 571 chat-Sonde: nur Größe, nie Datei-Inhalt/-Name (Inhaltsfreiheit).
      if (ok) logDiag("chat", "file sent (P2P direct)", `room=${shortId(t.roomId)} bytes=${bytes}`);
      else logDiag("chat", "file queued (peer offline, local)", `room=${shortId(t.roomId)} bytes=${bytes}`);
      return ok;
    },
    // 3495cd: a 1:1 chat is named by its pair room — the receiver knows it as well.
    wake: (t, how) => sendDeliveryWake(waker, t, how, { chat: t.roomId }),
  };
  // Wie beim Text: die Datei-Quittung kommt auf die msgId (= chunkId).
  const out = await deliver("file", { fromDeviceId: myDeviceId, anchors: [contactDeviceId], receiptId: msgId }, wire);
  // 1818: Die Datei hält nicht (`spread: "never"`, ihr Spiegel trägt die Bytes
  // nicht) — die zwei Felder stehen trotzdem hier und sind leer bzw. `null`.
  // Ein Aufrufer soll die Antwort nicht an der SORTE ablesen müssen.
  return {
    delivered: out.delivered,
    pendingDeviceIds: out.pendingDeviceIds,
    heldDeviceIds: out.heldDeviceIds,
    heldSettled: out.heldSettled,
  };
}

/**
 * 4349: one chat signal — the corrected text of a message, „delete" of one
 * message for both, or „delete for both" of the whole chat — to EVERY device
 * of the contact, as the message went (`anchor-fanout`). Through the delivery
 * door: parked before sending in the travelling pot (`chat-signals.ts`),
 * cleared by the receipt of a device that acknowledges chat signals, else by
 * the send success; without a line it goes to the contact's Nest and waits.
 * `delivered`: at least one device took it now; `parked`: something was laid
 * into the pot; neither: nothing went out and nothing waits (the store refused it).
 */
export type ChatSignal =
  | { kind: "message-edit"; msgId: string; text: string; groupId?: string }
  | { kind: "message-delete"; msgId: string; groupId?: string }
  | { kind: "chat-clear"; reach: ChatClearReach };

/** `to`: the contact — or, for a message in a group (`signal.groupId`, 7140), its members. */
export async function fanOutChatSignal(
  manager: P2PManager,
  myDeviceId: string,
  to: string | string[],
  signal: ChatSignal,
  waker: FanoutWaker,
): Promise<{ delivered: boolean; parked: boolean }> {
  const groupId = signal.kind === "chat-clear" ? undefined : signal.groupId;
  const wire: DeliveryWire = {
    ensure: (t) => manager.ensureFreshConnection(t.roomId),
    acknowledges: (t) => manager.peerSupportsChatSignalAck(t.roomId),
    park: (t, ack) => signal.kind === "message-edit" ? addEditPending(t.roomId, signal.msgId, signal.text, ack, groupId)
      : signal.kind === "message-delete" ? addDeletePending(t.roomId, signal.msgId, ack, groupId)
        : savePendingChatClear(t.roomId, ack, signal.reach),
    unpark: (t) => {
      if (signal.kind === "message-edit") removeEditPending(t.roomId, signal.msgId);
      else if (signal.kind === "message-delete") removeDeletePending(t.roomId, signal.msgId);
      else clearPendingChatClear(t.roomId);
    },
    send: (t, ack) => {
      const ob = ack ? { _ob: ack } : {};
      return signal.kind === "message-edit" ? sendMessageEdit(manager, t.room, { msgId: signal.msgId, text: signal.text, groupId }, ob)
        : signal.kind === "message-delete" ? sendMessageDelete(manager, t.room, { msgId: signal.msgId, groupId }, ob)
          : manager.sendChatClear(t.room, { roomId: t.roomId, ...signal.reach, ...ob });
    },
    // As the message itself: a group is named by its id (3495cd).
    wake: (t, how) => sendDeliveryWake(waker, t, how, { chat: groupId ?? t.roomId }),
  };
  const out = await deliver(signal.kind, { fromDeviceId: myDeviceId, anchors: typeof to === "string" ? [to] : to }, wire);
  return { delivered: out.delivered, parked: out.parkedDeviceIds.length > 0 };
}

/** One correction on one line, in the 1:1 or the group form — the first send and every resend (7140). */
export function sendMessageEdit(manager: P2PManager, room: SendRoom, item: PendingEditItem, ob: { _ob?: string }): Promise<boolean> {
  const { msgId, text, groupId } = item;
  return groupId ? manager.sendGroupEdit(room, { groupId, msgId, text, ...ob }) : manager.sendEdit(room, { msgId, text, ...ob });
}

/** One deletion on one line — as {@link sendMessageEdit}. */
export function sendMessageDelete(manager: P2PManager, room: SendRoom, item: PendingDeleteItem, ob: { _ob?: string }): Promise<boolean> {
  const { msgId, groupId } = item;
  return groupId ? manager.sendGroupDelete(room, { groupId, msgId, ...ob }) : manager.sendDelete(room, { msgId, ...ob });
}

/**
 * 7140: my corrected message in a group, to every member: a copy still waiting
 * for one takes the new text, and the correction goes out beside it.
 */
export async function correctGroupMessage(
  manager: P2PManager, myDeviceId: string, groupId: string, members: string[], msgId: string, text: string, waker: FanoutWaker,
): Promise<boolean> {
  if (members.length === 0) return true;
  for (const t of members.flatMap((m) => resolveAllKnownRooms(myDeviceId, m))) updatePendingMessageText(t.roomId, msgId, text);
  return (await fanOutChatSignal(manager, myDeviceId, members, { kind: "message-edit", msgId, text, groupId }, waker)).delivered;
}

/** 7140: „Für alle löschen" of my message in a group: out of what still waits, then the deletion to every member. */
export async function deleteGroupMessage(
  manager: P2PManager, myDeviceId: string, groupId: string, members: string[], msgId: string, waker: FanoutWaker,
): Promise<boolean> {
  if (members.length === 0) return true;
  for (const m of members) dropWaiting(myDeviceId, m, msgId);
  return (await fanOutChatSignal(manager, myDeviceId, members, { kind: "message-delete", msgId, groupId }, waker)).delivered;
}

/** A deleted message leaves every queue that could still send it to this person. */
function dropWaiting(myDeviceId: string, peerId: string, msgId: string): void {
  takeBack([msgId]); // 7218: with the copies on the relay and at a Nest
  for (const t of resolveAllKnownRooms(myDeviceId, peerId)) {
    removePendingMessages(t.roomId, [msgId]);
    // Eine noch wartende Text-Korrektur derselben Nachricht mit-räumen: das
    // Löschen ersetzt sie. Sonst käme die Korrektur nach dem Löschen an.
    removeEditPending(t.roomId, msgId);
    void removePendingFiles(t.roomId, [msgId]);
    forgetContactSend(t.roomId, "msg", msgId);
    forgetContactSend(t.roomId, "file", msgId);
  }
}

/**
 * „Für beide löschen" of one message (4.72): out of every queue that could
 * still send it, then the delete signal to every device of the contact. The
 * chat menu (App's `sendP2PDelete`) and the scenario `media.picture` (6251aq,
 * card 4 P38) both go through here, so the scenario deletes as a person does.
 */
export async function deleteMessageForBoth(
  manager: P2PManager,
  myDeviceId: string,
  peerId: string,
  msgId: string,
  waker: FanoutWaker,
): Promise<boolean> {
  // 802 (4.77): Queue + Sende-Historie der Nachricht über ALLE Ziel-Rooms räumen —
  // sonst erstünde die gelöschte Nachricht beim nächsten Flush aus der Outbox wieder
  // auf (der Empfänger-Dedupe greift nach seinem eigenen Delete nicht mehr).
  // Der WEITE Satz, aus demselben Grund wie beim Bearbeiten (1561): einen
  // Room zu viel zu räumen ist folgenlos, einen zu wenig nicht.
  dropWaiting(myDeviceId, peerId, msgId);
  // 4349: through the delivery door (row `message-delete`) — until 4349 a
  // one-way call that was lost while the other side was off.
  const out = await fanOutChatSignal(manager, myDeviceId, peerId, { kind: "message-delete", msgId }, waker);
  return out.delivered;
}
