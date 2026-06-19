/**
 * Chat-Spiegel — Device-Sync (Aufgabe 506, Multi-Device Phase 4c).
 *
 * Spiegelt jede gesendete/empfangene 1:1- (und Gruppen-) Nachricht E2E zwischen den
 * EIGENEN verknüpften Geräten desselben EUDI-Hash über den `device-sync.ts`-Kanal.
 * Ziel (Aras): „ich schreibe vom PC" / „der Anruf kam aufs Handy" — die Unterhaltung
 * erscheint auf ALLEN eigenen Geräten, nicht nur auf dem Gerät, das die P2P-Nachricht
 * zufällig bekam oder sendete.
 *
 * Server speichert NICHTS: der Spiegel läuft als E2E-verschlüsseltes device-sync-
 * Paket rein P2P über das Relay; es entsteht KEIN Server-Index der Nachrichten.
 * Best-effort — ein gerade offline gewesenes Schwestergerät holt fehlende
 * Nachrichten beim nächsten Treffen über `chat_messages_snapshot` nach (gedeckelt,
 * ohne Datei-Bytes).
 *
 * KANONISCHE Room-ID: gespiegelt wird unter der kanonischen Room-ID (alle Geräte
 * eines Kontakts bündeln sich in EINE Unterhaltung, resolveCanonicalRoomId / 506h),
 * damit verschiedene eigene Geräte nicht in verschiedene Buckets spiegeln.
 *
 * Entdopplung über `message.id` (msgId, wie 454n): trifft ein gespiegelter Eintrag
 * ein, der lokal schon steht, wird er ignoriert; sonst angehängt, gespeichert und
 * ein `aregoland-chat-history-changed`-Event gefeuert (offener Chat / MiniChat laden
 * nach). Da Phase 4b (506k) eingehende Nachrichten ohnehin per Fan-out an alle
 * eigenen Geräte schickt, ist der Spiegel vor allem für (a) EIGENE gesendete
 * Nachrichten (die der Kontakt nicht an meine anderen Geräte zurückschickt) und
 * (b) Backfill eines Geräts, das beim Live-Austausch offline war.
 *
 * Größe/Kosten (EISERNE REGEL): die Live-Spiegel-Nachricht trägt die volle
 * Nachricht inkl. Datei-Bytes; Datei-Spiegel werden aber NICHT in der persistenten
 * Outbox gepuffert (device-sync-outbox.isTransient) — sie laufen rein live. Der
 * Snapshot trägt NIE Datei-Bytes (Media-Einträge werden ausgelassen), bleibt also
 * klein.
 */

import {
  getDeviceSync,
  type DeviceSyncEvent,
} from "@/app/lib/device-sync";
import {
  loadHistory,
  saveHistory,
  listHistoryRoomIds,
  applyMirroredChatPreview,
  isPersistableRoom,
  type StoredMessage,
} from "@/app/lib/chats";
import { loadIdentity } from "@/app/auth/identity";
import { deriveRoomId } from "@/app/auth/share";
import { getAccountRoster } from "@/app/lib/account-devices";
import { findContactByDevice } from "@/app/lib/contact-device-rosters";
import { loadContacts } from "@/app/auth/contacts";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { resolveCanonicalRoomId } from "@/app/lib/app-helpers";

/** Höchstens so viele Nachrichten je Room im Backfill-Snapshot (Größe/Kosten). */
const SNAPSHOT_PER_ROOM = 50;

function nowIso(): string {
  return new Date().toISOString();
}

/** Kurzer Vorschau-Text für die Chat-/Menschen-Liste (analog use-p2p-handlers). */
function previewFor(msg: StoredMessage): string {
  if (msg.type === "image") return "Bild";
  if (msg.type === "audio") return "Sprachnachricht";
  if (msg.type === "file") return msg.fileName ?? "Datei";
  if (msg.type === "call") return "Anruf";
  if (msg.type === "task_discussion_marker" && msg.relatedTaskTitle) {
    return `📋 ${msg.relatedTaskTitle}: ${msg.text}`;
  }
  return msg.text;
}

/**
 * Fügt einen gespiegelten Eintrag in den lokalen Verlauf ein (Entdopplung über
 * msgId). Gibt true zurück, wenn die Nachricht neu war (geschrieben wurde).
 */
/**
 * Übersetzt eine gespiegelte Room-ID auf die LOKALE Room-ID DIESES Geräts für
 * denselben Kontakt. Die Room-ID, unter der das sendende Schwestergerät spiegelt,
 * ist `deriveRoomId(senderGerät, kontaktGerät)` — sie enthält die Geräte-ID des
 * SENDERS, die sich je Gerät unterscheidet. Ohne Übersetzung läge die gespiegelte
 * Nachricht unter einer Room-ID, die dieses Gerät nie anzeigt (sein eigener Chat
 * mit dem Kontakt ist `deriveRoomId(meinGerät, kontaktGerät)`) — der Spiegel wäre
 * unsichtbar (Aras: „schreibe auf PC, sehe es nicht auf dem Handy"). Wir bestimmen
 * den Kontakt-Anteil der Room-ID (der Teil, der NICHT ein eigenes Konto-Gerät ist)
 * und bilden daraus die lokale (kanonische) Room-ID.
 */
function localizeMirroredRoomId(incomingRoomId: string): string {
  const me = loadIdentity()?.deviceId;
  if (!me || !incomingRoomId.includes(":")) return incomingRoomId;
  const parts = incomingRoomId.split(":");
  // Enthält die Room-ID bereits mein Gerät, ist sie schon lokal → nur kanonisieren.
  if (parts.includes(me)) return resolveCanonicalRoomId(incomingRoomId, me);

  // Eigene Konto-Geräte (Schwestergeräte) ausschließen; übrig bleibt der Kontakt.
  const ownIds = new Set<string>(getAccountRoster().map((d) => d.deviceId));
  ownIds.add(me);
  const foreign = parts.filter((p) => !ownIds.has(p));
  let contactId: string | null = foreign.length === 1 ? foreign[0] : null;

  // Mehrdeutig (Konto-Roster noch nicht synchron) → über Kontakt-Wissen auflösen.
  if (!contactId) {
    for (const p of parts) {
      const known = findContactByDevice(p);
      if (known) { contactId = known; break; }
      if (loadContacts().some((c) => c.deviceId === p)) { contactId = p; break; }
      if (loadLinkedChildren().some((c) => c.childId === p)) { contactId = p; break; }
    }
  }
  if (!contactId) return incomingRoomId; // nicht auflösbar → unverändert ablegen
  return resolveCanonicalRoomId(deriveRoomId(me, contactId), me);
}

function mergeMirrored(canonicalRoomId: string, message: StoredMessage): boolean {
  if (!isPersistableRoom(canonicalRoomId)) return false;
  const history = loadHistory(canonicalRoomId);
  if (history.some((m) => m.id === message.id)) return false;
  history.push(message);
  saveHistory(canonicalRoomId, history);
  return true;
}

// ── Schreibseite (lokale Nachricht → an die eigenen Geräte spiegeln) ──────────

/**
 * Spiegelt eine soeben lokal gespeicherte Nachricht an die eigenen verknüpften
 * Geräte. Aufgerufen aus dem Sende-Pfad (ChatScreen, eigene 'me'-Nachrichten) und
 * dem Empfangs-Pfad (use-p2p-handlers, eingehende 'them'-Nachrichten) NACH dem
 * lokalen saveHistory. `canonicalRoomId` muss bereits kanonisch sein.
 */
export function mirrorChatMessage(canonicalRoomId: string, message: StoredMessage): void {
  if (!isPersistableRoom(canonicalRoomId)) return;
  getDeviceSync()
    .broadcast({ type: "chat_message_mirror", canonicalRoomId, message, ts: nowIso() })
    .catch(() => {});
}

// ── Backfill-Snapshot ────────────────────────────────────────────────────────

/**
 * Baut den Backfill-Snapshot: je Room die letzten {@link SNAPSHOT_PER_ROOM}
 * Nachrichten, aber OHNE Datei-Bytes (Media-Einträge werden ausgelassen, statt
 * sie als kaputte Bild-Blase zu spiegeln) — hält den Snapshot klein.
 */
function buildSnapshot(): DeviceSyncEvent {
  const conversations = listHistoryRoomIds()
    .map((roomId) => ({
      roomId,
      messages: loadHistory(roomId)
        .filter((m) => !m.fileData)
        .slice(-SNAPSHOT_PER_ROOM),
    }))
    .filter((c) => c.messages.length > 0);
  return { type: "chat_messages_snapshot", conversations, ts: nowIso() };
}

// ── Empfangs-Listener am Device-Sync registrieren (idempotent) ───────────────

let chatMirrorWired = false;

export function initChatMirrorSync(): void {
  if (chatMirrorWired) return;
  chatMirrorWired = true;
  const sync = getDeviceSync();

  sync.onEvent((event: DeviceSyncEvent) => {
    switch (event.type) {
      case "chat_message_mirror": {
        const localRoomId = localizeMirroredRoomId(event.canonicalRoomId);
        if (mergeMirrored(localRoomId, event.message)) {
          applyMirroredChatPreview(localRoomId, previewFor(event.message));
          window.dispatchEvent(
            new CustomEvent("aregoland-chat-history-changed", {
              detail: { roomId: localRoomId },
            }),
          );
        }
        break;
      }
      case "chat_messages_snapshot": {
        for (const conv of event.conversations) {
          const localRoomId = localizeMirroredRoomId(conv.roomId);
          let changed = false;
          for (const message of conv.messages) {
            if (mergeMirrored(localRoomId, message)) changed = true;
          }
          // Backfill ändert NICHT die Vorschau/Sortierung (kein „nach oben
          // springen" alter Unterhaltungen) — nur ein Refresh-Signal je Room.
          if (changed) {
            window.dispatchEvent(
              new CustomEvent("aregoland-chat-history-changed", {
                detail: { roomId: localRoomId },
              }),
            );
          }
        }
        break;
      }
      case "request_snapshot": {
        sync.broadcast(buildSnapshot()).catch(() => {});
        break;
      }
    }
  });
}
