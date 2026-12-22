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
// die komplette `SpaceSyncPayload` über die 1:1-Olm-Sitzung zum Ziel
// verschlüsselt; der Server relayt/puffert nur den opaken `SpaceSyncEnvelope`
// (`{ v, sender_device_id, olm_message }`) und sieht den Inhalt nie. `space_id`
// + `target_user_id` bleiben Klartext — sie sind die unvermeidbare Schublade-1-
// Metadaten-Grenze: Raum-Sperre, Bann und Soft-Block hängen server-seitig an der
// Space-/Absender-ID (Payment-/Moderations-Enforcement), Routing an der Ziel-ID.
//
// Den is_child-Lookup, den der Server vorher im Klartext-Payload machte, holt jetzt
// der EMPFÄNGER über den signierten `/is-child/lookup` (ID-Liste statt Klartext-
// Payload, `enrichSpaceIsChild` in spaces-api.ts).
//
// Gibt es keine Olm-Sitzung zum Ziel (kein Bundle mit Olm-Schlüsseln), liefert
// `encryptSpaceSync` `null` und der Aufrufer überspringt den Sync (fire-and-forget;
// die Meta-WS-Version-Probe beim nächsten Haus-Öffnen stößt einen neuen
// Sync-Versuch an). KEIN Klartext-
// Fallback — sonst stünde der Hausstand bei jedem fehlschlagenden Aufbau wieder
// offen (und ein Ziel könnte das durch Weglassen seines Bundles erzwingen).

import type { SpaceSyncPayload } from "@/app/lib/spaces-api";
import { houseLine, houseText, houseValue } from "@/app/lib/core/house-core";
import { logDiag, shortId } from "@/app/lib/diagnostics";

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
  /** 3534e: Olm-Ciphertext (vodozemac) über `JSON.stringify(SpaceSyncPayload)` — `olm/one-to-one.ts`. */
  olm_message: { type: number; body: string };
}

/**
 * 3301 (H2): the identity store of the own identity `myDeviceId` names — a Haus
 * that knows the person under a further identity talks on that identity's
 * store. An id that is not mine falls back to the page's store, as before.
 */
async function storeScopeOf(myDeviceId: string): Promise<string | null> {
  const { signalStoreScope } = await import("@/app/lib/identities/haus-identity");
  return signalStoreScope(myDeviceId);
}

/**
 * Sender-Pfad: verschlüsselt `payload` für `targetUserId` über die 1:1-Sitzung —
 * Olm (`sealOneToOne`, 3534e/3534g). Gibt `null` zurück, wenn keine Sitzung
 * aufgebaut werden kann (kein Bundle mit Olm-Schlüsseln des Ziels gelernt) oder
 * das Modul nicht lädt — der Aufrufer überspringt den Sync
 * (fire-and-forget; die Meta-WS-Version-Probe beim nächsten Haus-Öffnen stößt
 * einen neuen Versuch an).
 */
export async function encryptSpaceSync<T extends SpaceSyncWire = SpaceSyncPayload>(
  myDeviceId: string,
  targetUserId: string,
  payload: T,
): Promise<SpaceSyncEnvelope | null> {
  // 4008a: what is decided around the seal is the core's
  // (`core/src/cards/house/line/envelope.rs`); the seal is the 1:1 session.
  if (!houseLine<boolean>("maySealSpaceSync", { myDeviceId: houseText(myDeviceId), targetUserId: houseText(targetUserId) })) return null;
  try {
    const { sealOneToOne } = await import("@/app/lib/olm/one-to-one");
    const sealed = await sealOneToOne(await storeScopeOf(myDeviceId), targetUserId, JSON.stringify(payload));
    // 3534g: no Olm session to be had — said like every other failed seal (the
    // build drops console lines; the smokes listen for it).
    if (!sealed) console.warn("[space-sync] Verschlüsselung fehlgeschlagen für", targetUserId, "keine Olm-Sitzung");
    const envelope = houseValue<SpaceSyncEnvelope | undefined>(houseLine<string | null>("spaceSyncEnvelope", { myDeviceId: houseText(myDeviceId), sealed: houseText(sealed) }));
    return envelope ?? null;
  } catch (err) {
    console.warn("[space-sync] Verschlüsselung fehlgeschlagen für", targetUserId, err);
    return null;
  }
}

/**
 * Empfänger-Pfad: entschlüsselt einen über die Inbox zugestellten
 * Voll-Sync-Envelope zurück in die `SpaceSyncPayload`. Gibt `null` zurück, wenn
 * der Envelope fehlt, vom eigenen Konto stammt oder beschädigt ist — und wenn
 * ein Erstkontakt einen Identitäts-Schlüssel trägt, der nicht zum gelernten,
 * selbst-zertifizierenden Bundle der genannten Absender-ID passt (`olmDecrypt`
 * bindet ihn, 2945). Erst damit ist `sender_device_id` an den Absender
 * gebunden. 3534g: ein Umschlag des alten Signal-Ports wird nicht gelesen.
 */
export async function decryptSpaceSync<T extends SpaceSyncWire = SpaceSyncPayload>(
  raw: { sender_device_id?: unknown; olm_message?: unknown } | null | undefined,
  myDeviceId: string,
): Promise<T | null> {
  // Only the sender crosses into the core, not the ciphertext beside it.
  const senderId = houseValue<string | undefined>(houseLine<string | null>("spaceSyncEnvelopeSender", { senderDeviceId: houseText(raw?.sender_device_id), myDeviceId: houseText(myDeviceId) }));
  // 5135: every way an envelope stays unopened is said in the `sync` probe —
  // a leave that reached the founder's line but did not open left no trace.
  const notOpened = (why: string) => logDiag("sync", "house sync not opened", `peer=${shortId(String(raw?.sender_device_id ?? "-"))} why=${why}`);
  if (senderId === undefined) { notOpened("own-or-none"); return null; }
  try {
    const { openOneToOne } = await import("@/app/lib/olm/one-to-one");
    const json = await openOneToOne(raw, senderId, await storeScopeOf(myDeviceId));
    if (json === null) { notOpened("olm"); return null; }
    const parsed = JSON.parse(json) as T;
    if (!houseLine<boolean>("spaceSyncOpened", { spaceId: houseText((parsed as { space_id?: unknown } | null)?.space_id) })) { notOpened("no-space"); return null; }
    return parsed;
  } catch (err) {
    console.warn("[space-sync] Entschlüsselung fehlgeschlagen von", senderId, err);
    // 6525dd: which error — „sender's bundle not learned yet“ and „no session“
    // need different cures. The name only, never the message.
    notOpened(`error:${err instanceof Error ? err.name : typeof err}`);
    return null;
  }
}
