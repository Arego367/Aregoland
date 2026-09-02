/**
 * Kontakte-only-Anruf-Gate für das gesperrte Gerät — Web-Seite (Aufgabe 550q,
 * Aras' Variante B).
 *
 * Am gesperrten/zugeklappten Gerät trifft ein Anruf zuerst als FCM-Wecksignal
 * ein, BEVOR die WebView wach ist — das Web-Gate ({@link shouldDropIncomingFrom})
 * greift dort noch nicht. Damit auch dann nur ein KONTAKT klingelt (Aras 550n/
 * 550q), spiegelt dieses Modul die erlaubten Anruf-Pair-Rooms in die native Hülle
 * ({@link nativeSetCallContacts}); der FCM-Dienst prüft sie und weist einen
 * Nicht-Kontakt STILL ab.
 *
 * Was gespiegelt wird, ist inhaltsfrei und verlässt das Gerät nie: nur die OPAKEN
 * Raum-IDs `deriveRoomId(meinGerät, kontaktGerät)` (laufen ohnehin durchs
 * Signaling) plus ein „Fremde erlauben"-Flag. KEINE Kontaktliste, keine Namen,
 * keine IDs — der Server kennt nichts davon (eiserne Regel).
 *
 * Der erlaubte Raum-Satz ist der WEITE ({@link resolveAllKnownRooms}): alle
 * Geräte jedes Kontakts, wie seine Listen ankommen. So klingelt jedes Gerät
 * eines Kontakts, ein Fremder nie.
 *
 * Seit 1561 ist er damit WEITER als der, über den der Anrufer fan-outet — der
 * ist auf die belegten Geräte verengt (**S13**: hinaus geht nichts über einen
 * Nutzer). Hier wäre dieselbe Enge kein Gewinn: es geht nichts hinaus, es kommt
 * etwas herein, und ein ehrliches Zweitgerät ohne beglaubigte Liste erreichte
 * mein gesperrtes Gerät sonst nicht mehr. Ob der Eingang eigenständig enger
 * werden sollte, ist die umgekehrte Richtung und ausdrücklich NICHT mit 1561
 * beantwortet — gemessen hat sie niemand (**A17**).
 */

import { resolveAllKnownRooms } from "@/app/lib/call-targets";
import { loadContacts, isBlocked } from "@/app/auth/contacts";
import { loadIdentity } from "@/app/auth/identity";
import { strangerCallsAllowed } from "@/app/lib/menschen-unknown";
import { nativeSetCallContacts } from "@/app/lib/native/bridge";

/**
 * Die erlaubten Anruf-Pair-Rooms dieses Geräts.
 *
 * Doppelt genutzt: als Spiegel-Satz für die native Hülle (Gate am gesperrten
 * Gerät) UND als Kandidaten-Satz, gegen den die verschleierte Raum-Kennung eines
 * Anruf-Weckrufs aufgelöst wird (905a, siehe `call-room-token.ts`).
 */
export function allowedCallRooms(): string[] {
  const id = loadIdentity();
  if (!id?.deviceId) return [];
  const me = id.deviceId;
  const rooms = new Set<string>();
  for (const c of loadContacts()) {
    if (!c.deviceId) continue;
    // Blockierte Kontakte NICHT spiegeln — sonst klingelt das gesperrte Gerät
    // für einen blockierten Anrufer (Block entfernt den Kontakt nicht aus
    // `aregoland_contacts`, ist eine eigene Liste). Parität zum Web-Gate, das
    // `isBlocked` vor allem anderen prüft (shouldDropIncomingFrom).
    if (isBlocked(c.deviceId)) continue;
    for (const t of resolveAllKnownRooms(me, c.deviceId)) rooms.add(t.roomId);
  }
  return [...rooms];
}

/** JSON-Payload für die native Hülle: erlaubte Anruf-Rooms + Fremd-Flag. */
export function computeCallContactsPayload(): string {
  return JSON.stringify({ allowStrangers: strangerCallsAllowed(), rooms: allowedCallRooms() });
}

/** Spiegelt den aktuellen Stand in die native Hülle. No-Op im Browser. */
export function syncCallContactsToNative(): void {
  try {
    nativeSetCallContacts(computeCallContactsPayload());
  } catch {
    /* keine native Hülle */
  }
}

/**
 * Hängt die Spiegelung an alle Ereignisse, die den erlaubten Raum-Satz ändern
 * können: Kontakte (hinzugefügt/entfernt/blockiert), Geräte-Listen der Kontakte,
 * FSK-Stufe und der „Anfragen erlauben"-Schalter (beeinflussen das Fremd-Flag).
 * Spiegelt einmal sofort. Gibt eine Cleanup-Funktion zurück.
 */
export function setupNativeCallContactsSync(): () => void {
  const sync = () => syncCallContactsToNative();
  sync();
  // Kontakte (Add/Entfernen/Block) und ihre Geräte-Listen laufen über
  // „contacts-changed"; FSK-Stufe und „Anfragen erlauben" beeinflussen das
  // Fremd-Flag. Roster-Updates ohne Kontakt-Änderung holt der nächste
  // contacts-changed / App-Start nach.
  const events = [
    "aregoland-contacts-changed",
    "aregoland-fsk-updated",
    "aregoland-contact-request-policy-changed",
  ];
  for (const e of events) window.addEventListener(e, sync);
  return () => {
    for (const e of events) window.removeEventListener(e, sync);
  };
}
