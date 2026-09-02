/**
 * Nachrichten-Fan-out über mehrere Geräte — Multi-Device Phase 4b (Aufgabe 506).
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
 * dieselbe Frage für Anruf und Chat.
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

import { resolveCallTargets } from "@/app/lib/call-targets";
import { savePendingMessage, savePendingFile, type PendingFile } from "@/app/lib/chats";
import { recordContactSend, markPacketSent, packetKey } from "@/app/lib/contact-delivery";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import type { P2PManager } from "@/app/lib/p2p-manager";

/** Ergebnis eines Fan-outs über alle Geräte eines Kontakts. */
export interface FanoutResult {
  /** Mindestens ein Ziel-Gerät hat die Nachricht live entgegengenommen. */
  delivered: boolean;
  /**
   * Geräte-IDs, die NICHT live erreicht wurden — die Nachricht wartet pro Ziel-Room
   * in der Pending-Queue. Der Aufrufer weckt diese Geräte per inhaltslosem Push, der
   * Reconnect-Flush sendet die wartende Nachricht dann über die geprüfte Leitung nach.
   */
  pendingDeviceIds: string[];
}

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
): Promise<FanoutResult> {
  const targets = resolveCallTargets(myDeviceId, contactDeviceId);
  let delivered = false;
  const pendingDeviceIds: string[] = [];
  for (const t of targets) {
    // JEDE Ziel-Leitung anstoßen — auch die des bekannten Geräts. „Ohnehin
    // verbunden" galt nicht mehr, sobald die WebRTC-Schicht nach einem Netz-Blip
    // weg war (Room hing dauerhaft in 'waiting', Nachricht nur noch in der
    // Queue). ensureFreshConnection ist idempotent: gesunde Leitung = nur ein
    // Liveness-Ping, tote Schicht = Wiederaufbau (Re-Offer/reoffer-Stups).
    manager.ensureFreshConnection(t.roomId);
    // 802 (4.77): Outbox-first — VOR dem Senden persistent vormerken (idempotent pro
    // msgId) und in die Sende-Historie eintragen. Erst die Empfangs-Quittung des
    // Empfängers (`msg_ack` → onDeliveryAck) räumt den Eintrag; zuckt die Verbindung
    // direkt nach `send()` oder stirbt die App im Quittungs-Fenster, liegt die
    // Nachricht bereits sicher in der Queue (kein „send()==true = weg" mehr).
    savePendingMessage(t.roomId, msgId, text);
    recordContactSend(t.roomId, "msg", msgId);
    const ok = await manager.send(t.roomId, text, msgId);
    if (ok) {
      delivered = true;
      markPacketSent(packetKey(t.roomId, "msg", msgId));
      // 571 chat-Sonde: belegt „direkt P2P, nichts am Server" — nur die Tatsache,
      // niemals der Text (Inhaltsfreiheit, eiserne Regel).
      logDiag("chat", "text sent (P2P direct)", `room=${shortId(t.roomId)}`);
    } else {
      pendingDeviceIds.push(t.deviceId);
      logDiag("chat", "text queued (peer offline, local)", `room=${shortId(t.roomId)}`);
    }
  }
  return { delivered, pendingDeviceIds };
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
  /**
   * 879: Wo die Bytes im Medien-Speicher liegen. Gesetzt ⟹ die Wiederhol-Queue
   * merkt sich nur diesen Verweis statt die Datei je Ziel-Gerät ein weiteres Mal
   * abzulegen. Ohne ihn bleibt es beim bisherigen Weg (Bytes in der Queue) —
   * das gilt für kleine Anhänge und für Aufrufer, die kein Medium angelegt haben.
   */
  mediaId?: string,
): Promise<FanoutResult> {
  const targets = resolveCallTargets(myDeviceId, contactDeviceId);
  let delivered = false;
  const pendingDeviceIds: string[] = [];
  const bytes = typeof fileData === 'string' ? fileData.length : fileData.size;
  // Was in der Wiederhol-Queue landet: der Verweis, wenn die Bytes im
  // Medien-Speicher liegen — sonst die Bytes selbst (kleiner/alter Weg). Ein
  // Blob OHNE Verweis ließe sich nicht vormerken; dann wird gar nicht erst
  // vorgemerkt, statt einen Eintrag ohne Inhalt zu hinterlassen.
  const queued: Omit<PendingFile, 'msgId'> | null = mediaId
    ? { mediaId, fileName, fileMime }
    : typeof fileData === 'string'
      ? { fileData, fileName, fileMime }
      : null;
  for (const t of targets) {
    // Wie bei fanOutText: auch die Leitung des bekannten Geräts anstoßen.
    manager.ensureFreshConnection(t.roomId);
    // 802 (4.77): Outbox-first NUR bei quittungs-fähiger Gegenseite — ein alter Client
    // quittiert Dateien nie (kein `msg_ack` auf die chunkId), die Datei würde sonst bei
    // jedem Wiederverbinden komplett neu übertragen. Für Alt-Peers bleibt es beim
    // bisherigen Verhalten (erst bei Sende-Fehler vormerken).
    const capable = manager.peerSupportsDelivery(t.roomId);
    if (capable && queued) {
      await savePendingFile(t.roomId, { msgId, ...queued });
      recordContactSend(t.roomId, "file", msgId);
      // 802 (4.77): Resend-Drossel VOR dem (langen) Transfer setzen — verhindert, dass
      // eine parallele Delta-Nachlieferung dieselbe Datei ein zweites Mal KOMPLETT
      // überträgt. Die Outbox hält die Datei ohnehin bis zur Quittung, ein false-'sent'
      // im Delta ist hier folgenlos.
      markPacketSent(packetKey(t.roomId, "file", msgId));
    }
    const ok = await manager.sendFile(t.roomId, fileData, fileName, fileMime, msgId);
    if (ok) {
      delivered = true;
      // 571 chat-Sonde: nur Größe, nie Datei-Inhalt/-Name (Inhaltsfreiheit).
      logDiag("chat", "file sent (P2P direct)", `room=${shortId(t.roomId)} bytes=${bytes}`);
    } else {
      if (!capable && queued) await savePendingFile(t.roomId, { msgId, ...queued });
      pendingDeviceIds.push(t.deviceId);
      logDiag("chat", "file queued (peer offline, local)", `room=${shortId(t.roomId)} bytes=${bytes}`);
    }
  }
  return { delivered, pendingDeviceIds };
}
