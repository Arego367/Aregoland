// Aufgabe 366c (Server-vs-P2P-Audit 366, Modul 6.x): E2E-Verschlüsselung des
// Haus-Voll-Syncs (`/space-sync`).
//
// Aras-Grundsatz (366, Aregoland.md „Was Aregoland von anderen unterscheidet"):
// über den Server läuft nur, was technisch unvermeidbar ist, und wo er vermitteln
// muss, sieht er nur Ciphertext. Der Voll-Sync schickte bis hierher den KOMPLETTEN
// Hausstand als Klartext-JSON über `/space-sync` — Mitgliederliste mit Klarnamen,
// Raumstruktur, Posts, Kind-Konfigs, base64-Emojis — und der Server las den Payload
// sogar inhaltlich aus (FSK/is_child-Lookup) und pufferte ihn 24 h offen in der
// Inbox (Audit-Befund Schublade 3, Aufgabe 366b/366c).
//
// Verfahren wie die 1:1-Sender-Key-Verteilung (sender-key-distribution.ts):
// `sendSpaceSync` richtet sich immer an EINEN `target_user_id`; pro Empfänger wird
// die komplette `SpaceSyncPayload` über die 1:1-libsignal-Session zum Ziel
// verschlüsselt; der Server relayt/puffert nur den opaken `SpaceSyncEnvelope`
// (`{ v, sender_device_id, signal_message }`) und sieht den Inhalt nie. `space_id`
// + `target_user_id` bleiben Klartext — sie sind die unvermeidbare Schublade-1-
// Metadaten-Grenze: Raum-Sperre, Bann und Soft-Block hängen server-seitig an der
// Space-/Absender-ID (Payment-/Moderations-Enforcement), Routing an der Ziel-ID.
//
// Den is_child-Lookup, den der Server vorher im Klartext-Payload machte, holt jetzt
// der EMPFÄNGER über den signierten `/is-child/lookup` (ID-Liste statt Klartext-
// Payload, `enrichSpaceIsChild` in spaces-api.ts).
//
// Gibt es keine libsignal-Session zum Ziel (kein Pre-Key-Bundle), liefert
// `encryptSpaceSync` `null` und der Aufrufer überspringt den Sync (fire-and-forget;
// die Meta-WS-Version-Probe beim nächsten Haus-Öffnen stößt einen neuen
// Sync-Versuch an). KEIN Klartext-
// Fallback — sonst stünde der Hausstand bei jedem fehlschlagenden Aufbau wieder
// offen (und ein Ziel könnte das durch Weglassen seines Bundles erzwingen).

import type { SpaceSyncPayload } from "@/app/lib/spaces-api";

// 418f: Über denselben opaken Envelope reist nicht nur der Voll-Sync, sondern
// auch der gewrappte Ordner-Schlüssel (`CloudFolderKeyMessage`,
// `space-cloud-folder-key-sync.ts`). Beide tragen ein `space_id`-Feld — das ist
// die einzige Invariante, die `encryptSpaceSync`/`decryptSpaceSync` brauchen
// (Routing + Null-Check). Darum sind die Funktionen generisch über jede
// `space_id`-tragende Nutzlast; der Server sieht weiterhin nur Ciphertext.
export type SpaceSyncWire = { space_id: string };

export interface SpaceSyncEnvelope {
  /** Schema-Marker (Erweiterungs-Reserve). */
  v: 1;
  /** Klartext-Routing-Hilfe: wer hat verschlüsselt — der Empfänger wählt damit die Session. */
  sender_device_id: string;
  /** libsignal-Ciphertext über `JSON.stringify(SpaceSyncPayload)`. */
  signal_message: { type: number; body: string };
}

/**
 * Lazy-Import des Signal-Moduls — nur beim ersten Voll-Sync geladen, damit der
 * restliche Pfad schlank bleibt (gleiches Muster wie sender-key-distribution).
 */
async function loadSignal() {
  return import("@/app/lib/signal");
}

/** Same base64 form as `LocalSignalBundle.signalIdentityKey` (key-manager). */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/**
 * 3301 (H2): the Signal store of the own identity `myDeviceId` names — a Haus
 * that knows the person under a further identity talks on that identity's
 * store. An id that is not mine falls back to the page's store, as before.
 */
async function storeScopeOf(myDeviceId: string): Promise<string | null> {
  const { signalStoreScope } = await import("@/app/lib/identities/haus-identity");
  return signalStoreScope(myDeviceId);
}

/**
 * Sender-Pfad: verschlüsselt `payload` für `targetUserId` über die
 * 1:1-libsignal-Session. Gibt `null` zurück, wenn keine Session aufgebaut werden
 * kann (Ziel hat kein Pre-Key-Bundle veröffentlicht) oder das Signal-Modul nicht
 * lädt — der Aufrufer überspringt den Sync (fire-and-forget; die Meta-WS-
 * Version-Probe beim nächsten Haus-Öffnen stößt einen neuen Versuch an).
 */
export async function encryptSpaceSync<T extends SpaceSyncWire = SpaceSyncPayload>(
  myDeviceId: string,
  targetUserId: string,
  payload: T,
): Promise<SpaceSyncEnvelope | null> {
  if (!myDeviceId || !targetUserId || targetUserId === myDeviceId) return null;
  try {
    const signal = await loadSignal();
    const identity = await signal.initializeSignal(await storeScopeOf(myDeviceId));
    // Bestehende Session wiederverwenden — Haus-Mitglieder teilen i.d.R. schon
    // eine Session aus der Sender-Key-Verteilung; sonst X3DH aufbauen.
    let session = signal.getSessionCipher(identity.store, targetUserId, 1);
    const hasOpen = await signal.hasSignalSession(identity.store, targetUserId, 1);
    if (!hasOpen) {
      const built = await signal.establishSession(identity.store, targetUserId, 1);
      if (!built) return null;
      session = built;
    }
    const signalMessage = await signal.signalEncrypt(session, JSON.stringify(payload));
    return { v: 1, sender_device_id: myDeviceId, signal_message: signalMessage };
  } catch (err) {
    console.warn("[space-sync] Verschlüsselung fehlgeschlagen für", targetUserId, err);
    return null;
  }
}

/**
 * Empfänger-Pfad: entschlüsselt einen über die Inbox zugestellten
 * Voll-Sync-Envelope zurück in die `SpaceSyncPayload`. Gibt `null` zurück, wenn
 * der Envelope fehlt, vom eigenen Konto stammt oder beschädigt ist — und (2945)
 * wenn ein Erstkontakt (PreKeyWhisperMessage) einen Identitäts-Schlüssel trägt,
 * der nicht zum gelernten, selbst-zertifizierenden Bundle der genannten
 * Absender-ID passt. Erst damit ist `sender_device_id` an den Absender gebunden.
 */
export async function decryptSpaceSync<T extends SpaceSyncWire = SpaceSyncPayload>(
  raw: { sender_device_id?: unknown; signal_message?: unknown } | null | undefined,
  myDeviceId: string,
): Promise<T | null> {
  const senderId = raw?.sender_device_id;
  const signalMessage = raw?.signal_message as { type?: unknown; body?: unknown } | undefined;
  if (typeof senderId !== "string" || senderId === myDeviceId) return null;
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
    // 2945: bind a FIRST-CONTACT message to its claimed sender before the
    // library sees it. A PreKeyWhisperMessage (type 3) builds a session for
    // whatever `sender_device_id` the envelope names, and libsignal 0.0.16 does
    // not enforce `isTrustedIdentity` on that path (see
    // `preKeyMessageIdentityKey`) — anyone with our bundle could otherwise open
    // a session "as the founder" and every consumer of `encSender` would believe
    // it. The identity key in the message must be the one in the
    // self-certifying bundle we learned for exactly that id (device id = hash of
    // the account key, bundle signed by it). No learned bundle → no first
    // contact; the sender's next attempt succeeds once the bundle has travelled
    // (meta line, join answer, roster). A type-1 message cannot be forged
    // without the session keys, so it needs no extra check.
    if (signalMessage.type === 3) {
      const claimed = signal.preKeyMessageIdentityKey(signalMessage.body);
      const learned = await signal.getLearnedBundle(senderId);
      if (!claimed || !learned || learned.deviceId !== senderId
        || bytesToBase64(claimed) !== learned.signalIdentityKey) {
        console.warn("[space-sync] Erstkontakt ohne passendes Bundle verworfen von", senderId);
        return null;
      }
    }
    const identity = await signal.initializeSignal(await storeScopeOf(myDeviceId));
    const session = signal.getSessionCipher(identity.store, senderId, 1);
    const json = await signal.signalDecrypt(session, {
      type: signalMessage.type,
      body: signalMessage.body,
    });
    const parsed = JSON.parse(json) as T;
    if (!parsed || typeof (parsed as { space_id?: unknown }).space_id !== "string") return null;
    return parsed;
  } catch (err) {
    console.warn("[space-sync] Entschlüsselung fehlgeschlagen von", senderId, err);
    return null;
  }
}
