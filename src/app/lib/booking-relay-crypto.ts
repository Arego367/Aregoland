// Aufgabe 226g (Modul 6.12 / 6.52): E2E-Verschlüsselung des Buchungs-Relays.
//
// Aras-Entscheid (226f): der Buchungs-Relay-Inhalt darf NICHT mehr im Klartext
// über den Server laufen — die Frei-Text-Anfragen von Eltern/Kindern ("Slot
// anfragen") müssen E2E sein wie der Messenger ("wir wollen nirgendwo einfach
// frei lesbar haben"). Bis hierher schickte `sendBookingRelay` die komplette
// `BookingRelayMessage` (Vorlagen-Titel, Zeiten, aregolandId UND die Freitexte)
// als Klartext-JSON; der Server pufferte sie 24 h offen lesbar in der Inbox
// (Befund Audit 226a/226c/226d).
//
// Verfahren: dasselbe 1:1-libsignal-Transport wie die Sender-Key-Verteilung
// (sender-key-distribution.ts). Pro Empfänger wird die komplette
// `BookingRelayMessage` über die X3DH-/Double-Ratchet-Session zum Ziel
// verschlüsselt; der Server relayt/puffert nur den opaken Envelope
// (`{ sender_aregoland_id, signal_message }`) und sieht den Inhalt nie.
// `target_user_id` bleibt Klartext (Routing). Der Empfänger entschlüsselt mit
// seiner libsignal-Session und reicht die Klartext-Nachricht an
// `handleBookingRelay` — VOR der sender-seitigen Sicht-Filterung (die lebt im
// Moderator-autoritativen Pfad, 190b).

import type { BookingRelayMessage } from "@/app/types";

export interface BookingRelayEnvelope {
  /** Schema-Marker (Erweiterungs-Reserve). */
  v: 1;
  /** Klartext-Routing-Hilfe: wer hat verschlüsselt — der Empfänger wählt damit die Session. */
  sender_aregoland_id: string;
  /** libsignal-Ciphertext über `JSON.stringify(BookingRelayMessage)`. */
  signal_message: { type: number; body: string };
}

/**
 * Lazy-Import des Signal-Moduls — nur beim ersten Buchungs-Relay geladen, damit
 * der Plaintext-Pfad schlank bleibt (gleiches Muster wie sender-key-distribution).
 */
async function loadSignal() {
  return import("@/app/lib/signal");
}

/**
 * Sender-Pfad: verschlüsselt `message` für `targetUserId` über die
 * 1:1-libsignal-Session. Gibt `null` zurück, wenn keine Session aufgebaut
 * werden kann (Ziel hat kein Pre-Key-Bundle veröffentlicht) oder das
 * Signal-Modul nicht lädt — der Aufrufer behandelt das wie einen nicht
 * zugestellten Relay (fire-and-forget; der nächste Sync-Tick holt nach).
 */
export async function encryptBookingRelay(
  myAregolandId: string,
  targetUserId: string,
  message: BookingRelayMessage,
): Promise<BookingRelayEnvelope | null> {
  if (!targetUserId || targetUserId === myAregolandId) return null;
  try {
    const signal = await loadSignal();
    const identity = await signal.initializeSignal();
    // Bestehende Session wiederverwenden — Raum-Mitglieder teilen i.d.R. schon
    // eine Session aus der Sender-Key-Verteilung; sonst X3DH aufbauen.
    let session = signal.getSessionCipher(identity.store, targetUserId, 1);
    const hasOpen = await signal.hasSignalSession(identity.store, targetUserId, 1);
    if (!hasOpen) {
      const built = await signal.establishSession(identity.store, targetUserId, 1);
      if (!built) return null;
      session = built;
    }
    const signalMessage = await signal.signalEncrypt(session, JSON.stringify(message));
    return { v: 1, sender_aregoland_id: myAregolandId, signal_message: signalMessage };
  } catch (err) {
    console.warn("[booking-relay] Verschlüsselung fehlgeschlagen für", targetUserId, err);
    return null;
  }
}

/**
 * Empfänger-Pfad: entschlüsselt einen über die Inbox zugestellten
 * Buchungs-Relay-Envelope zurück in die `BookingRelayMessage`. Gibt `null`
 * zurück, wenn der Envelope fehlt, vom eigenen Konto stammt oder beschädigt ist.
 */
export async function decryptBookingRelay(
  raw: { sender_aregoland_id?: unknown; signal_message?: unknown },
  myAregolandId: string,
): Promise<BookingRelayMessage | null> {
  const senderId = raw?.sender_aregoland_id;
  const signalMessage = raw?.signal_message as { type?: unknown; body?: unknown } | undefined;
  if (typeof senderId !== "string" || senderId === myAregolandId) return null;
  if (
    !signalMessage ||
    typeof signalMessage !== "object" ||
    typeof signalMessage.type !== "number" ||
    typeof signalMessage.body !== "string"
  ) {
    return null;
  }
  try {
    const signal = await loadSignal();
    const identity = await signal.initializeSignal();
    const session = signal.getSessionCipher(identity.store, senderId, 1);
    const json = await signal.signalDecrypt(session, {
      type: signalMessage.type,
      body: signalMessage.body,
    });
    const parsed = JSON.parse(json) as BookingRelayMessage;
    if (!parsed || typeof (parsed as { kind?: unknown }).kind !== "string") return null;
    return parsed;
  } catch (err) {
    console.warn("[booking-relay] Entschlüsselung fehlgeschlagen von", senderId, err);
    return null;
  }
}
