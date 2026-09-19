/**
 * Push-Token-Registrierung beim Signaling-Server.
 *
 * Genutzt von src/app/lib/native/bridge.ts (1052), wenn die native Huelle
 * einen FCM-Token anbietet. Server-Endpoint /push/register signiert via
 * ECDSA aus der Identitaet im WebView.
 */

import { signData, type SigningKey } from '@/app/auth/crypto';
import { signalingBaseUrl } from '@/app/lib/signal/base-url';
import { noteCallRoom } from '@/app/lib/signal/call-room-token';

const SIGNALING_BASE_URL = signalingBaseUrl();

/**
 * 459f: Empfänger-Benachrichtigungs-Einstellungen, die der Server für den
 * ZUVERLÄSSIGEN (system-angezeigten) Nachrichten-Push braucht. Inhaltsfrei —
 * nur Schalter und die Anzeige-Stufe.
 * 535l: Ruhezeiten/Zeitzone gehören NICHT mehr hierher — der Server kennt sie
 * nicht (eiserne Regel), das Empfangsgerät unterdrückt eingehende Pushes lokal.
 */
export interface PushPrefs {
  /** Nachrichten-Benachrichtigungen an (Master-Push UND Nachrichten an). */
  messages: boolean;
  /** Benachrichtigungstöne an. */
  sounds: boolean;
  /** Anzeige-Stufe: 'none' (generisch), 'sender' (Absender), 'full' (+Inhalt). */
  reveal: 'none' | 'sender' | 'full';
}

export async function registerPushToken(
  deviceId: string,
  signingKey: SigningKey,
  token: string,
  provider: 'fcm',
  publicKeyJwk: JsonWebKey,
  prefs?: PushPrefs,
): Promise<void> {
  const timestamp = new Date().toISOString();
  const dataToSign = deviceId + token + timestamp;
  const signature = await signData(signingKey, dataToSign);

  const resp = await fetch(`${SIGNALING_BASE_URL}/push/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // public_key_jwk macht die Prüfung self-zertifizierend (Aufgabe 424l): die
    // Registrierung feuert beim Vordergrund-Return, oft BEVOR der WebSocket
    // (wieder) steht. Ohne offene WS hat der Server keinen Online-Schlüssel des
    // Geräts (374) und wies bisher ~jeden zweiten Versuch als 'invalid_signature'
    // ab. Mit mitgeliefertem Public-Key prüft der Server gegen den Schlüssel,
    // dessen Fingerabdruck die device_id IST — unabhängig vom WS-Zustand.
    // 459f: prefs spiegelt die Benachrichtigungs-Einstellungen, damit der Server
    // den zuverlässigen Nachrichten-Push richtig formt (siehe PushPrefs).
    body: JSON.stringify({ device_id: deviceId, token, provider, signature, timestamp, public_key_jwk: publicKeyJwk, prefs }),
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(`Push register failed: ${resp.status} ${(err as any).error || ''}`);
  }
}

/**
 * Stößt beim Start eines ausgehenden Anrufs einen High-Priority-Anruf-Push an
 * den Signaling-Server an (84a). Weckt die geschlossene/gesperrte App des
 * Empfängers. Best-effort — Fehler werden geschluckt (das Wecken ist optional,
 * der P2P-Anruf läuft parallel weiter).
 *
 * 550a: Kein Anruf-Erlaubnis-Schein mehr — der Server gatet nicht nach Kontakt.
 * Das Anruf-Gate liegt allein auf dem Empfänger-Gerät (Kontaktliste).
 */
export async function sendCallPush(
  deviceId: string,
  signingKey: SigningKey,
  targetDeviceId: string,
  room: string,
  publicKeyJwk: JsonWebKey,
  // 448ab: Anruf-Art mitgeben, damit die geschlossene/gesperrte App des
  // Empfängers schon in der nativen Anruf-Benachrichtigung sieht, ob es ein
  // Video-Anruf ist (vorher stand dort immer „Eingehender Anruf"). callType ist
  // KEINE schützenswerte Information (nur Routing-Metadatum wie room) und geht
  // daher NICHT in die Signatur ein — der Server prüft weiterhin nur
  // device_id + target_device_id + room + timestamp.
  callType: 'audio' | 'video' = 'audio',
): Promise<void> {
  // 905a: Diesen Anruf-Raum lokal merken. Die Gegen-Pushes (Rücknahme/Ablehnen/
  // Annehmen) tragen die Raum-ID nur noch als Zufalls-Kennung — ohne diesen Merker
  // ließe sie sich hier gegen nichts auflösen, wenn der Gegenüber in keinem Kontakt
  // steht (etwa ein über den Verwalter-/Kind-Verbund aufgelöstes Gerät).
  noteCallRoom(room);
  try {
    const timestamp = new Date().toISOString();
    const dataToSign = deviceId + targetDeviceId + room + timestamp;
    const signature = await signData(signingKey, dataToSign);
    await fetch(`${SIGNALING_BASE_URL}/push/call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: deviceId,
        target_device_id: targetDeviceId,
        room,
        callType,
        signature,
        timestamp,
        // Self-zertifizierender Public-Key (Aufgabe 424l) — Anrufer-Prüfung
        // funktioniert auch, wenn der WS gerade nicht steht.
        public_key_jwk: publicKeyJwk,
      }),
    });
  } catch {
    /* Wecken ist best-effort — Netzfehler nicht eskalieren. */
  }
}

/**
 * Nimmt einen ausgehenden Anruf zurück (424n): Der Anrufer hat aufgelegt, BEVOR
 * der Angerufene angenommen hat. Schickt ein { _t:'callcancel', room } an alle
 * Geräte des Angerufenen, damit deren noch klingelnde Benachrichtigung weggeräumt
 * wird (sonst klingelt ein geschlossenes/gesperrtes Gerät endlos weiter).
 *
 * Signatur-Vertrag identisch zu sendCallPush (deviceId + targetDeviceId + room +
 * timestamp). Best-effort — Fehler werden geschluckt.
 */
export async function sendCallCancelPush(
  deviceId: string,
  signingKey: SigningKey,
  targetDeviceId: string,
  room: string,
  publicKeyJwk: JsonWebKey,
): Promise<void> {
  // 905a: Diesen Anruf-Raum lokal merken. Die Gegen-Pushes (Rücknahme/Ablehnen/
  // Annehmen) tragen die Raum-ID nur noch als Zufalls-Kennung — ohne diesen Merker
  // ließe sie sich hier gegen nichts auflösen, wenn der Gegenüber in keinem Kontakt
  // steht (etwa ein über den Verwalter-/Kind-Verbund aufgelöstes Gerät).
  noteCallRoom(room);
  try {
    const timestamp = new Date().toISOString();
    const dataToSign = deviceId + targetDeviceId + room + timestamp;
    const signature = await signData(signingKey, dataToSign);
    await fetch(`${SIGNALING_BASE_URL}/push/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: deviceId,
        target_device_id: targetDeviceId,
        room,
        signature,
        timestamp,
        public_key_jwk: publicKeyJwk,
      }),
    });
  } catch {
    /* Zurücknehmen ist best-effort — Netzfehler nicht eskalieren. */
  }
}

/**
 * Lehnt einen eingehenden Anruf gegenüber dem ANRUFER ab (440an): Gegenstück zu
 * {@link sendCallCancelPush}. Schickt ein { _t:'callreject', room } an alle Geräte
 * des Anrufers, damit dessen Wähl-/Klingel-Bildschirm sofort verstummt und „Anruf
 * abgelehnt" zeigt — zuverlässig auch dann, wenn die P2P-Verbindung zwischen
 * beiden noch nicht stand und das Ablehnen-Signal über den P2P-Kanal nicht ankam.
 *
 * @param targetDeviceId  Die Arego-ID des ANRUFERS (Empfänger der Absage).
 *
 * Signatur-Vertrag identisch zu sendCallPush (deviceId + targetDeviceId + room +
 * timestamp). Best-effort — Fehler werden geschluckt (der P2P-Kanal liefert das
 * hangup-Signal parallel, sobald die Verbindung steht).
 */
export async function sendCallRejectPush(
  deviceId: string,
  signingKey: SigningKey,
  targetDeviceId: string,
  room: string,
  publicKeyJwk: JsonWebKey,
): Promise<void> {
  // 905a: Diesen Anruf-Raum lokal merken. Die Gegen-Pushes (Rücknahme/Ablehnen/
  // Annehmen) tragen die Raum-ID nur noch als Zufalls-Kennung — ohne diesen Merker
  // ließe sie sich hier gegen nichts auflösen, wenn der Gegenüber in keinem Kontakt
  // steht (etwa ein über den Verwalter-/Kind-Verbund aufgelöstes Gerät).
  noteCallRoom(room);
  try {
    const timestamp = new Date().toISOString();
    const dataToSign = deviceId + targetDeviceId + room + timestamp;
    const signature = await signData(signingKey, dataToSign);
    await fetch(`${SIGNALING_BASE_URL}/push/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: deviceId,
        target_device_id: targetDeviceId,
        room,
        signature,
        timestamp,
        public_key_jwk: publicKeyJwk,
      }),
    });
  } catch {
    /* Ablehnen-Push ist best-effort — Netzfehler nicht eskalieren. */
  }
}

/**
 * Meldet dem ANRUFER, dass der Angerufene ANGENOMMEN hat, die P2P-Leitung aber
 * noch nicht steht (666, Forgejo #40): Beim Annehmen am gesperrten Gerät taut
 * die WebView erst auf und braucht mehrere Sekunden für Reconnect + Signal-
 * Konvergenz — länger als das 30-s-Klingelfenster des Anrufers oft noch hergibt.
 * Dieses Signal { _t:'callaccept', room } verlängert beim Anrufer das Klingel-
 * fenster (Offer-Wiederholung läuft weiter), sodass das Offer die Aufwach-Kette
 * des Angerufenen überlebt und die Verbindung zustande kommt.
 *
 * @param targetDeviceId  Die Arego-ID des ANRUFERS (Empfänger des Signals).
 *
 * Inhaltsfrei (nur Routing-Metadaten, kein Server-Speicher — Eiserne Regel).
 * Signatur-Vertrag identisch zu sendCallPush (deviceId + targetDeviceId + room +
 * timestamp). Best-effort — Fehler werden geschluckt (steht die P2P-Leitung
 * rechtzeitig, verbindet der Anruf auch ohne dieses Signal).
 */
export async function sendCallAcceptPush(
  deviceId: string,
  signingKey: SigningKey,
  targetDeviceId: string,
  room: string,
  publicKeyJwk: JsonWebKey,
): Promise<void> {
  // 905a: Diesen Anruf-Raum lokal merken. Die Gegen-Pushes (Rücknahme/Ablehnen/
  // Annehmen) tragen die Raum-ID nur noch als Zufalls-Kennung — ohne diesen Merker
  // ließe sie sich hier gegen nichts auflösen, wenn der Gegenüber in keinem Kontakt
  // steht (etwa ein über den Verwalter-/Kind-Verbund aufgelöstes Gerät).
  noteCallRoom(room);
  try {
    const timestamp = new Date().toISOString();
    const dataToSign = deviceId + targetDeviceId + room + timestamp;
    const signature = await signData(signingKey, dataToSign);
    await fetch(`${SIGNALING_BASE_URL}/push/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: deviceId,
        target_device_id: targetDeviceId,
        room,
        signature,
        timestamp,
        public_key_jwk: publicKeyJwk,
      }),
    });
  } catch {
    /* Annehmen-Signal ist best-effort — Netzfehler nicht eskalieren. */
  }
}

// Pro Empfänger gedrosselt, damit eine schnelle Nachrichten-Folge an dieselbe
// offline Person das server-seitige Rate-Limit von /push/wakeup (5/min pro
// Absender = 1 alle 12 s) nicht ausreizt.
//
// 448s — Fenster von 60 s auf 20 s verkürzt: 60 s war zu grob. Weckte der erste
// Push das Gerät nur kurz (Doze/OEM-Akku-Manager) und es schlief wieder ein,
// BEVOR die P2P-Verbindung stand, blieb jede weitere Nachricht innerhalb der
// 60 s ohne Weckruf — das Gerät schlief durch und der Nutzer sah nichts (genau
// Aras' Schmerz „kommt nichts an"). 20 s (server erlaubt 12 s) gibt mehr
// Weckversuche, solange das Ziel offline bleibt. Folge-Wecksignale fallen über
// den FCM-notification-Tag `aregoland-message` (459f) bzw. den Web-Push-Tag zu
// EINER Benachrichtigung zusammen — also kein Ton-/Vibrations-Spam.
/**
 * 1824i: exportiert, weil ein Aufrufer wissen muss, WANN ein `'gedrosselt'`
 * wieder einen Versuch wert ist. `guardian-relay-outbox.ts` holt damit den einen
 * Weck-Ruf nach, den diese Drossel geschluckt hat — sonst bliebe ein
 * Verwalter-Gerät ungeweckt, das die Meldung nachweislich nicht hat.
 */
export const MESSAGE_WAKEUP_THROTTLE_MS = 20_000;

/**
 * Wie lange ein Weck-Ruf auf Antwort wartet, bevor er als nicht geschehen gilt
 * (1897e).
 *
 * Ohne diese Frist kann eine `fetch` im WebView unbegrenzt offen stehen, wenn
 * die Gegenstelle die Verbindung ANNIMMT und nie antwortet — das Versprechen
 * löst sich dann nie auf, und wer auf das Ergebnis wartet, wartet für immer.
 * Gemessen am echten Client-Code gegen einen solchen Socket: der Rück-Weckruf
 * ging einmal raus und blieb dann still liegen, über die ganze App-Sitzung.
 *
 * 15 s ist dieselbe Zahl und derselbe Grund wie bei den Nest-Abrufen
 * (`RETRIEVE_FETCH_TIMEOUT_MS`, 843): großzügig für einen kleinen POST auf einer
 * zähen Mobilfunk-Strecke, kurz genug, dass niemand darauf sitzen bleibt. Der
 * Rück-Weckruf wiederholt danach ohnehin (`delivery-wake.ts`), für alle anderen
 * Weck-Rufe ist eine abgelaufene Frist dasselbe wie ein Netzfehler: der
 * Drossel-Platz wird freigegeben, der nächste Anlass weckt sofort wieder.
 */
export const WAKEUP_FETCH_TIMEOUT_MS = 15_000;
const lastMessageWakeupByTarget = new Map<string, number>();

/**
 * 880: HOUSE QUOTA — a house fan-out must never displace the same user's
 * 1:1 message.
 *
 * The server allows 5 wake-up calls per minute and SENDER (ARE-345), across ALL
 * kinds. Whoever writes in a house fans out to several members — without a brake
 * the minute budget would be spent, and the same user's next direct message
 * would run silently into the 429. That failure weighs heavier than a house
 * notice that did not arrive: the direct message is addressed to ONE person who
 * is waiting for it.
 *
 * So `space` wake-up calls take at most {@link SPACE_WAKE_BUDGET} of the five
 * slots per minute; the rest stay safe for direct delivery. The count is local
 * and therefore only an approximation of the server window — deliberately
 * conservative: it can brake the house call too early, never too late.
 *
 * 1296: this number is now also the only cap on a house event. A wake-up call
 * reaches the PERSON, so one member can cost several sends (their devices), and
 * a second cap counted in members would have been a number measured against
 * nothing — what it protects against is the send limit, and that is this budget.
 * {@link freeSpaceWakeSlots} is what the selection in `space-wake.ts` reads.
 */
export const SPACE_WAKE_BUDGET = 2;
const SPACE_WAKE_WINDOW_MS = 60_000;
const spaceWakeSends: number[] = [];

/** How many house wake-up calls are still sitting in the running minute window? */
function spaceWakesInWindow(now: number): number {
  while (spaceWakeSends.length > 0 && now - spaceWakeSends[0] >= SPACE_WAKE_WINDOW_MS) {
    spaceWakeSends.shift();
  }
  return spaceWakeSends.length;
}

/**
 * How many house wake-up calls the running minute window still carries.
 *
 * Read BEFORE the selection instead of letting the refused ones fall out at the
 * door: a call turned away by the quota used to still move the roaming pointer,
 * so the members behind it were skipped without anyone being woken. Whoever
 * plans only what fits also advances the pointer by what really went out.
 */
export function freeSpaceWakeSlots(now: number = Date.now()): number {
  return Math.max(0, SPACE_WAKE_BUDGET - spaceWakesInWindow(now));
}

/** Tests only: reset the house quota. */
export function resetSpaceWakeBudgetForTests(): void {
  spaceWakeSends.length = 0;
}

/**
 * Löscht die Wakeup-Drossel für ein Ziel (448s). Aufzurufen, sobald die
 * P2P-Verbindung zu diesem Gerät steht (Status 'connected') — dann sind die
 * wartenden Nachrichten ohnehin per Flush zugestellt. Geht das Ziel SPÄTER
 * wieder offline, weckt die nächste Nachricht es SOFORT, statt ein veraltetes
 * Drossel-Fenster aus der vorigen Offline-Phase abzuwarten.
 */
export function clearMessageWakeupThrottle(targetDeviceId: string): void {
  lastMessageWakeupByTarget.delete(targetDeviceId);
}

// Stiller Geräte-Abgleich-Weckruf (483g), pro Ziel-Gerät gedrosselt. Ein rascher
// Änderungs-Schwung (mehrere Profil-/Kontakt-Edits) soll das Server-Rate-Limit
// von /push/sync-wakeup (5/min pro Sender) nicht ausreizen.
const SYNC_WAKEUP_THROTTLE_MS = 15_000;
const lastSyncWakeupByTarget = new Map<string, number>();

/**
 * STILLER Weck-Ruf an ein ANDERES verknüpftes Gerät DESSELBEN Nutzers (483g),
 * damit es online kommt und sich im device-sync-Raum trifft (Profil/Kontakte/
 * Kalender/… per P2P nachziehen). Anders als {@link sendMessageWakeup} zeigt das
 * Ziel KEINE sichtbare Benachrichtigung — der Server löst nur ein stilles
 * { _t:'wakeup', kind:'sync' } aus (kein Inhalt, kein Server-Speicher, Eiserne
 * Regel). Best-effort und pro Ziel gedrosselt — Fehler werden geschluckt (der
 * P2P-Abgleich + Snapshot-Catch-up laufen unabhängig).
 */
export async function sendSyncWakeup(
  deviceId: string,
  signingKey: SigningKey,
  targetDeviceId: string,
  publicKeyJwk: JsonWebKey,
): Promise<void> {
  const now = Date.now();
  const last = lastSyncWakeupByTarget.get(targetDeviceId) ?? 0;
  if (now - last < SYNC_WAKEUP_THROTTLE_MS) return;
  lastSyncWakeupByTarget.set(targetDeviceId, now);
  try {
    const timestamp = new Date().toISOString();
    const dataToSign = deviceId + targetDeviceId + timestamp;
    const signature = await signData(signingKey, dataToSign);
    await fetch(`${SIGNALING_BASE_URL}/push/sync-wakeup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: deviceId,
        target_device_id: targetDeviceId,
        signature,
        timestamp,
        // Self-zertifizierender Public-Key (424l) — Weckruf greift auch, wenn der
        // WS gerade nicht steht (z.B. direkt beim App-Start).
        public_key_jwk: publicKeyJwk,
      }),
    });
  } catch {
    /* Wecken ist best-effort — Netzfehler nicht eskalieren. */
  }
}

/**
 * Weck-Typ (`kind`) für {@link sendWakeup} — ein INHALTSFREIES Routing-Tag, damit
 * das Empfangsgerät die passende generische Meldung baut (native Hülle:
 * WakeupNotifier; Web: Service Worker). KEIN Inhalt, kein Name — nur der Typ.
 * 'message'/'file' = Chat/Datei; 'contact' = Kontakt-Anfrage; 'calendar'/'task'/
 * 'list' = Alltag-Freigaben; 'moment' = Kreis-Moment; 'space' = Haus/Raum;
 * 'family' = Verwalter-/Familien-Ereignis (kanonisch — löst das alte, nie
 * gesendete 'guardian' ab, das nur noch als Legacy-Synonym mitläuft); 'reminder'
 * setzt der Server-Ticker selbst.
 *
 * 'revoke' = Rückzug/Absage einer Freigabe (Aufgabe zurückgezogen, Austritt,
 * Termin abgesagt, Moment zurückgezogen) — bewusst STILL: die geweckte App holt
 * die Rücknahme P2P nach und der Eintrag verschwindet; eine sichtbare „Neue
 * Aufgabe"/„Neuer Termin"-Meldung wäre für eine Löschung falsch. Die native
 * Hülle zeigt nichts (WakeupNotifier.resolve → null, Weck-Broadcast läuft); der
 * Service Worker zeigt keinen Typ-Text (wakeupKindBody → null) — bei
 * geschlossener App bleibt wegen userVisibleOnly nur die stille NEUTRALE
 * Meldung, wie beim sync-Weckruf. Der Weck-Pfad (WebView wecken / P2P-Leitung +
 * Queue anstoßen) läuft normal.
 *
 * 'deliver' = Rück-Weckruf „ich bin wach, schick jetzt" (956) — die einzige
 * Richtung, die NICHT von einer neuen Sache handelt: Das geweckte Gerät weckt
 * damit den ABSENDER zurück, dessen App inzwischen eingefroren/beendet ist und
 * die wartende Sendung sonst nicht losschicken kann. Ebenfalls STILL (keine
 * Meldung — es gibt für den Absender nichts Neues zu sehen); die geweckte App
 * stößt nur ihre eigene Warteschlange an. Auf einen 'deliver' folgt NIE ein
 * weiterer (sonst Endlos-Schleife) — siehe `delivery-wake.ts`.
 */
export type WakeupKind =
  | 'message' | 'file' | 'contact' | 'calendar' | 'task' | 'list'
  | 'moment' | 'space' | 'family'
  // 'guardian' bleibt als Legacy-Synonym in der Union (nie gesendet; die
  // Empfangsseite behandelt es wie 'family') — neuer Code nutzt 'family'.
  | 'guardian' | 'revoke' | 'deliver';

/**
 * Weckt den Empfänger, wenn die Live-Zustellung über den P2P-Kanal nicht griff
 * (Empfänger offline / App geschlossen) — Aufgabe 350c, erweitert 746 (B2) um
 * `kind`. Schickt nur ein inhaltsfreies Wecksignal an /push/wakeup; die eigentliche
 * Sache (Nachricht/Termin/Aufgabe/Liste/Kontakt-Anfrage) fließt weiter ausschließlich
 * über den verschlüsselten P2P-Kanal (Pending-Queue + Flush beim Reconnect). KEIN
 * Inhalt, kein Absendername an den Push-Vermittler (Datenschutz 350a); der `kind`
 * ist nur ein Typ-Tag (wie `callType` beim Anruf) und geht daher NICHT in die
 * Signatur ein — der Server prüft weiter nur device_id + target + timestamp.
 *
 * Best-effort und pro Empfänger gedrosselt (Drossel bewusst über alle `kind`
 * geteilt — schützt das Server-Rate-Limit von 5/min pro Sender). Fehler werden
 * geschluckt; das Wecken ist optional (der P2P-Catch-up läuft unabhängig).
 *
 * Das Ergebnis kommt zurück — derselbe Text, den auch die Push-Sonde bekommt
 * (HTTP-Status, „gedrosselt", „Netzfehler", „Haus-Kontingent"). Gelesen wird er
 * nur von der Zustell-Sonde (`delivery-diag.ts`), die ihn dem Ziel zuordnet,
 * dem der Weckruf galt; alle anderen Aufrufer werfen ihn weg wie bisher.
 */
export async function sendWakeup(
  deviceId: string,
  signingKey: SigningKey,
  targetDeviceId: string,
  publicKeyJwk: JsonWebKey,
  kind: WakeupKind = 'message',
): Promise<string> {
  const now = Date.now();
  // 880: Haus-Kontingent VOR der Ziel-Drossel prüfen — ein am Kontingent
  // abgewiesener Ruf darf den 20-s-Platz des Ziels nicht verbrauchen, sonst
  // bliebe das Ziel auch für den nächsten, erlaubten Ruf gesperrt.
  if (kind === 'space' && spaceWakesInWindow(now) >= SPACE_WAKE_BUDGET) {
    return noteWakeupSend(kind, 'Haus-Kontingent');
  }
  const last = lastMessageWakeupByTarget.get(targetDeviceId) ?? 0;
  if (now - last < MESSAGE_WAKEUP_THROTTLE_MS) {
    return noteWakeupSend(kind, 'gedrosselt');
  }
  lastMessageWakeupByTarget.set(targetDeviceId, now);
  if (kind === 'space') spaceWakeSends.push(now);
  try {
    const timestamp = new Date().toISOString();
    const dataToSign = deviceId + targetDeviceId + timestamp;
    const signature = await signData(signingKey, dataToSign);
    const resp = await fetch(`${SIGNALING_BASE_URL}/push/wakeup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: deviceId,
        target_device_id: targetDeviceId,
        kind,
        signature,
        timestamp,
        // 876v: Selbst-zertifizierender Public-Key (424l-Muster, wie bei
        // /push/register, /push/call, /push/cancel, /push/sync-wakeup). Ohne ihn
        // prüft der Server nur gegen den live im WS bewiesenen Schlüssel — und
        // ein Weck-Ruf geht ja gerade dann raus, wenn die Live-Zustellung NICHT
        // griff, also oft ohne stehenden eigenen WS. Genau das erzeugte Aras'
        // Dauer-403 (`wakeup typ=family ergebnis=403`).
        public_key_jwk: publicKeyJwk,
      }),
      // 1897e: ohne Frist steht diese Anfrage unbegrenzt offen, wenn die
      // Gegenstelle annimmt und nie antwortet — siehe WAKEUP_FETCH_TIMEOUT_MS.
      signal: AbortSignal.timeout(WAKEUP_FETCH_TIMEOUT_MS),
    });
    if (!resp.ok) {
      // 876v: Ein fehlgeschlagener Weck-Ruf darf den Drossel-Platz nicht
      // verbrauchen — sonst schluckt die 20-s-Sperre den nächsten Versuch als
      // `gedrosselt` und der Empfänger wird gar nicht geweckt (genau das steht
      // in Aras' Log direkt hinter jedem 403). Bei 429 (Server-Rate-Limit)
      // bleibt die Sperre bewusst stehen — dort ist Zurückhalten richtig.
      if (resp.status !== 429) lastMessageWakeupByTarget.delete(targetDeviceId);
      // 880: Dasselbe für das Haus-Kontingent — was der Server nicht angenommen
      // hat, zählt dort auch nicht gegen die 5/Minute. Bei 429 bleibt der Platz
      // belegt: dann war das Budget ja tatsächlich schon voll.
      if (kind === 'space' && resp.status !== 429) releaseSpaceWakeSlot(now);
    }
    return noteWakeupSend(kind, String(resp.status));
  } catch {
    /* Wecken ist best-effort — Netzfehler nicht eskalieren. */
    lastMessageWakeupByTarget.delete(targetDeviceId);
    if (kind === 'space') releaseSpaceWakeSlot(now);
    return noteWakeupSend(kind, 'Netzfehler');
  }
}

/** Einen nicht angekommenen Haus-Weck-Ruf wieder aus dem Minuten-Fenster nehmen.
 * Gezielt über den Zeitstempel statt `pop()` — zwischen Absenden und Antwort
 * können weitere Rufe dazugekommen sein, dann läge der eigene nicht mehr hinten. */
function releaseSpaceWakeSlot(stamp: number): void {
  const at = spaceWakeSends.indexOf(stamp);
  if (at >= 0) spaceWakeSends.splice(at, 1);
}

/**
 * Sende-Seite der Push-Sonde sichtbar machen.
 *
 * Vorher protokollierte NICHTS, dass ein Weck-Ruf rausgeht — bei „beim Empfänger
 * kommt nichts an" ließ sich darum nicht unterscheiden, ob gar keiner gesendet
 * wurde oder ob er unterwegs verloren geht. Jetzt steht der Versuch samt Ergebnis
 * in der Sonde.
 *
 * INHALTSFREI: nur Typ + HTTP-Ergebnis (bzw. „gedrosselt"/„Netzfehler") — KEIN
 * Ziel-Gerät, kein Absender, kein Inhalt. Über ein window-Event statt Direkt-Import,
 * weil `diagnostics` → `native/bridge` → hierher importiert (Modul-Zyklus).
 */
function noteWakeupSend(kind: WakeupKind | 'test', result: string): string {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('aregoland-wakeup-sent', { detail: { kind, result } }));
    }
  } catch {
    /* Diagnose ist Beiwerk — nie den Weck-Pfad gefährden. */
  }
  return result;
}

/** Antwort des Servers auf einen Test-Weckruf (siehe {@link sendTestWakeup}). */
export interface TestWakeupResult {
  /** Server hat den Test angenommen und die Zustellung eingeplant. */
  ok: boolean;
  /**
   * Warum es NICHT klappt, in Server-Worten:
   *  • 'no_tokens'  — dieses Gerät ist beim Server gar nicht für Weckrufe
   *    angemeldet (keine Push-Erlaubnis / kein Abo) → es kann NIE etwas ankommen.
   *  • 'rate_limit' — zu viele Tests in kurzer Zeit (3/min).
   *  • sonst der HTTP-Fehler bzw. 'network'.
   */
  reason?: string;
}

/**
 * SELBST-TEST der Benachrichtigungen: schickt einen Weckruf an das EIGENE Gerät.
 *
 * Nimmt bewusst denselben Weg wie eine echte Meldung — Weckruf zum Server, von
 * dort über den Plattform-Push zurück aufs Gerät, Anzeige durch die native Hülle
 * bzw. den Service Worker. Nur zwei Unterschiede zum echten Weckruf:
 *  • `test` markiert ihn, damit die Meldung „Test-Benachrichtigung" heißt und den
 *    getesteten Typ nennt (sonst suchte der Nutzer nach einer Nachricht, die es
 *    nie gab). Inhaltsfreies Routing-Tag wie `kind`.
 *  • `delayMs` lässt den SERVER ein paar Sekunden warten, damit der Nutzer die
 *    App zumachen / das Handy sperren kann. Die Wartezeit MUSS beim Server
 *    liegen: eine weggeschaltete App friert das Handy ein, ein eigener Zeitgeber
 *    liefe nie ab — genau der Fall (Meldung am gesperrten Bildschirm) wäre dann
 *    nicht testbar.
 *
 * Der Server nimmt beides NUR an, wenn Absender und Ziel dasselbe Gerät sind.
 * Anders als {@link sendWakeup} NICHT gedrosselt und Fehler NICHT verschluckt —
 * der Nutzer soll sehen, woran es liegt.
 */
export async function sendTestWakeup(
  deviceId: string,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
  kind: string,
  delayMs: number,
): Promise<TestWakeupResult> {
  try {
    const timestamp = new Date().toISOString();
    // Signatur-Vertrag wie beim normalen Weckruf: kind/test/delay sind reine
    // Routing-Tags und gehen NICHT ein.
    const signature = await signData(signingKey, deviceId + deviceId + timestamp);
    const resp = await fetch(`${SIGNALING_BASE_URL}/push/wakeup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: deviceId,
        target_device_id: deviceId,
        kind,
        test: true,
        delay_ms: delayMs,
        signature,
        timestamp,
        public_key_jwk: publicKeyJwk,
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as { ok?: boolean; reason?: string; error?: string };
    noteWakeupSend('test', String(resp.status));
    if (!resp.ok) return { ok: false, reason: json.error || String(resp.status) };
    // 200 mit `reason` heißt: angenommen, aber es geht nichts raus (no_tokens).
    if (json.reason) return { ok: false, reason: json.reason };
    return { ok: true };
  } catch {
    noteWakeupSend('test', 'Netzfehler');
    return { ok: false, reason: 'network' };
  }
}

/**
 * Rückwärtskompatibler Alias für den Chat-Nachrichten-Weckruf (viele Bestands-
 * Aufrufer). Entspricht {@link sendWakeup} mit `kind:'message'`.
 */
export async function sendMessageWakeup(
  deviceId: string,
  signingKey: SigningKey,
  targetDeviceId: string,
  publicKeyJwk: JsonWebKey,
): Promise<void> {
  await sendWakeup(deviceId, signingKey, targetDeviceId, publicKeyJwk, 'message');
}
