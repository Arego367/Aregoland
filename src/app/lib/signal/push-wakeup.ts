/**
 * Push-Token-Registrierung beim Signaling-Server.
 *
 * Genutzt von src/app/lib/native/bridge.ts (1052), wenn die native Huelle
 * einen FCM-Token anbietet. Server-Endpoint /push/register signiert via
 * ECDSA aus der Identitaet im WebView.
 */

import { signData, type SigningKey } from '@/app/auth/crypto';
import { isDeviceLockedSignError } from '@/app/auth/sign-unlock';
import { wakeOverLine } from '@/app/lib/signal/line-wake';
import { signalingBaseUrl } from '@/app/lib/signal/base-url';
import { noteCallRoom } from '@/app/lib/signal/call-room-token';
import { mergeWakeChats, wakeChatFields, wakeChatsCovered, type WakeChats } from '@/app/lib/signal/wake-chat-tag';

const SIGNALING_BASE_URL = signalingBaseUrl();

/**
 * 2955 (B/C): the v2 signed string of the push and call routes — it names its
 * route (no signature carries over to another route) and covers every field
 * the server honours. Sent with `sig_v: 2`; the server builds the same string
 * (`pushSignedStringV2` in server.js).
 */
export const PUSH_SIG_V2 = 2;
export function pushSignedStringV2(route: string, fields: Array<string | number>): string {
  return `aregoland/${route}/v2|${fields.map((f) => String(f)).join('|')}`;
}

export async function registerPushToken(
  deviceId: string,
  signingKey: SigningKey,
  token: string,
  provider: 'fcm' | 'apns' | 'apns-dev' | 'apns-voip' | 'apns-voip-dev',
  publicKeyJwk: JsonWebKey,
  // 3407: the install's wake key — the server seals the kind of each wake-up
  // under it (signaling-server/wake-seal.js). Signed with the rest.
  wakeKey: string | null = null,
): Promise<void> {
  const timestamp = new Date().toISOString();
  const dataToSign = pushSignedStringV2('push-register',
    wakeKey ? [deviceId, provider, timestamp, token, wakeKey] : [deviceId, provider, timestamp, token]);
  const signature = await signData(signingKey, dataToSign);
  // 3301 (F5): the other identities on this install share the channel.
  const { pushIdentityProofs } = await import('@/app/lib/identities/push-identities');
  const identities = await pushIdentityProofs(deviceId, provider, timestamp, token).catch(() => []);

  const resp = await fetch(`${SIGNALING_BASE_URL}/push/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // public_key_jwk macht die Prüfung self-zertifizierend (Aufgabe 424l): die
    // Registrierung feuert beim Vordergrund-Return, oft BEVOR der WebSocket
    // (wieder) steht. Ohne offene WS hat der Server keinen Online-Schlüssel des
    // Geräts (374) und wies bisher ~jeden zweiten Versuch als 'invalid_signature'
    // ab. Mit mitgeliefertem Public-Key prüft der Server gegen den Schlüssel,
    // dessen Fingerabdruck die device_id IST — unabhängig vom WS-Zustand.
    // 2941c: keine Benachrichtigungs-Einstellungen mehr (459f) — der Server hat
    // sie nie gelesen; Schalter, Ruhezeiten und Anzeige-Stufe bleiben auf dem Gerät.
    body: JSON.stringify({
      device_id: deviceId, token, provider, signature, timestamp, public_key_jwk: publicKeyJwk, sig_v: PUSH_SIG_V2,
      ...(wakeKey ? { wake_key: wakeKey } : {}),
      ...(identities.length ? { identities } : {}),
    }),
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(`Push register failed: ${resp.status} ${(err as any).error || ''}`);
  }
}

/** 3803: how long a ring push may stay open — under the call scenario's 20 s wait for its answer. */
export const CALL_PUSH_FETCH_TIMEOUT_MS = 15_000;
/** 3803: what the Push-Sonde notes when the ring push ran into that limit. */
export const CALL_PUSH_NO_ANSWER = `keine Antwort (${CALL_PUSH_FETCH_TIMEOUT_MS / 1000} s)`;
/** 4279: what the Push-Sonde notes when the ring push threw before any answer. */
export const CALL_PUSH_NETWORK_ERROR = 'Netzfehler';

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
  // Video-Anruf ist (vorher stand dort immer „Eingehender Anruf").
  // 2955: signed in the v2 string — the server honours it only when signed.
  callType: 'audio' | 'video' = 'audio',
  // 3509p: a GROUP ring — signed, so the server blinds the room under the
  // group label (`groupRingTag`) and the web push says `group`. The sleeping
  // device then rings for a co-member of a group that is really mine, and the
  // same person's direct call (no kind) still meets the contact gate.
  kind?: 'group',
): Promise<void> {
  // 905a: Diesen Anruf-Raum lokal merken. Die Gegen-Pushes (Rücknahme/Ablehnen/
  // Annehmen) tragen die Raum-ID nur noch als Zufalls-Kennung — ohne diesen Merker
  // ließe sie sich hier gegen nichts auflösen, wenn der Gegenüber in keinem Kontakt
  // steht (etwa ein über den Verwalter-/Kind-Verbund aufgelöstes Gerät).
  noteCallRoom(room);
  // 5028: a ring whose request threw before any answer (Safari/iPhone drop a
  // single fetch now and then while the line stays healthy: 4712, 5001, 5028)
  // is sent once more after a short pause, inside the same limit — otherwise
  // the sleeping callee never rings. A timeout is not retried: the limit is
  // spent. The Push-Sonde notes only the last attempt's result.
  const startedAt = Date.now();
  for (let attempt = 0; ; attempt++) {
    const left = CALL_PUSH_FETCH_TIMEOUT_MS - (Date.now() - startedAt);
    const result = await ringOnce(deviceId, signingKey, targetDeviceId, room, publicKeyJwk, callType, kind, left);
    const leftAfter = CALL_PUSH_FETCH_TIMEOUT_MS - (Date.now() - startedAt) - CALL_PUSH_RETRY_PAUSE_MS;
    if (result !== CALL_PUSH_NETWORK_ERROR || attempt >= CALL_PUSH_RETRIES || leftAfter < CALL_PUSH_RETRY_MIN_LEFT_MS) {
      noteWakeupSend('call', result);
      return;
    }
    await new Promise((r) => setTimeout(r, CALL_PUSH_RETRY_PAUSE_MS));
  }
}

/** 5028: how often a thrown ring push is sent again, the pause before it, and the least time left for it. */
export const CALL_PUSH_RETRIES = 1;
const CALL_PUSH_RETRY_PAUSE_MS = 1_000;
const CALL_PUSH_RETRY_MIN_LEFT_MS = 3_000;

/** One ring POST; answers its HTTP status, CALL_PUSH_NO_ANSWER or CALL_PUSH_NETWORK_ERROR. */
async function ringOnce(
  deviceId: string,
  signingKey: SigningKey,
  targetDeviceId: string,
  room: string,
  publicKeyJwk: JsonWebKey,
  callType: 'audio' | 'video',
  kind: 'group' | undefined,
  limitMs: number,
): Promise<string> {
  try {
    const timestamp = new Date().toISOString();
    const dataToSign = pushSignedStringV2('push-call', [deviceId, targetDeviceId, room, callType, timestamp, ...(kind ? [kind] : [])]);
    const signature = await signData(signingKey, dataToSign);
    const resp = await fetch(`${SIGNALING_BASE_URL}/push/call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: deviceId,
        target_device_id: targetDeviceId,
        room,
        callType,
        ...(kind ? { kind } : {}),
        signature,
        timestamp,
        sig_v: PUSH_SIG_V2,
        // Self-zertifizierender Public-Key (Aufgabe 424l) — Anrufer-Prüfung
        // funktioniert auch, wenn der WS gerade nicht steht.
        public_key_jwk: publicKeyJwk,
      }),
      // 3803: without a limit a request the network swallows stays open for
      // ever — the ring never reported anything, and „no push sent" could not
      // be told from „sent, no answer" (iPhone 24.10., HTTP hanging meanwhile).
      signal: AbortSignal.timeout(Math.max(1_000, limitMs)),
    });
    // 2955iu: the server's answer to the ring, content-free like the wake-ups
    // (Push-Sonde; the test mode's call scenarios read it).
    return String(resp.status);
  } catch (e) {
    /* Wecken ist best-effort — Netzfehler nicht eskalieren. */
    return (e as { name?: unknown } | null)?.name === 'TimeoutError' ? CALL_PUSH_NO_ANSWER : CALL_PUSH_NETWORK_ERROR;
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
    const dataToSign = pushSignedStringV2('push-cancel', [deviceId, targetDeviceId, room, timestamp]);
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
        sig_v: PUSH_SIG_V2,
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
    const dataToSign = pushSignedStringV2('push-reject', [deviceId, targetDeviceId, room, timestamp]);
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
        sig_v: PUSH_SIG_V2,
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
    const dataToSign = pushSignedStringV2('push-accept', [deviceId, targetDeviceId, room, timestamp]);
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
        sig_v: PUSH_SIG_V2,
        public_key_jwk: publicKeyJwk,
      }),
    });
  } catch {
    /* Annehmen-Signal ist best-effort — Netzfehler nicht eskalieren. */
  }
}

// Pro Empfänger gedrosselt, damit eine schnelle Nachrichten-Folge an dieselbe
// offline Person das server-seitige Rate-Limit von /push/wakeup (5/min per
// sender AND target, 15/min per sender since 6728) nicht ausreizt.
//
// 448s — Fenster von 60 s auf 20 s verkürzt: 60 s war zu grob. Weckte der erste
// Push das Gerät nur kurz (Doze/OEM-Akku-Manager) und es schlief wieder ein,
// BEVOR die P2P-Verbindung stand, blieb jede weitere Nachricht innerhalb der
// 60 s ohne Weckruf — das Gerät schlief durch und der Nutzer sah nichts (genau
// Aras' Schmerz „kommt nichts an"). 20 s (server erlaubt 12 s) gibt mehr
// Weckversuche, solange das Ziel offline bleibt. Folge-Wecksignale fallen über
// den FCM-notification-Tag `aregoland-message` (459f) bzw. den Web-Push-Tag zu
// EINER Benachrichtigung zusammen — also kein Ton-/Vibrations-Spam.
//
// 1924: Die 20 s gelten weiter — aber nur in den ersten fünf Minuten. Wer nicht
// aufwacht, wird danach seltener angeklopft; siehe {@link WAKE_FIRST_WINDOW_MS}.
/**
 * 1824i: exportiert, weil ein Aufrufer wissen muss, WANN ein `'gedrosselt'`
 * wieder einen Versuch wert ist. `guardian-relay-outbox.ts` holt damit den einen
 * Weck-Ruf nach, den diese Drossel geschluckt hat — sonst bliebe ein
 * Verwalter-Gerät ungeweckt, das die Meldung nachweislich nicht hat.
 */
export const MESSAGE_WAKEUP_THROTTLE_MS = 20_000;

/*
 * ── DAS NACHLASSEN (Deckblatt 1924, Form von Aras aus 1845ae, umgeformt 1924i) ─
 *
 * WAS ES IST. Ein Absender klopft ein Ziel, das nicht aufwacht, nach den ersten
 * fünf Minuten seltener an statt flach alle 20 s, unbegrenzt lange. Die Kurve
 * mit den Werten unten:
 *
 *     0 – 5 min      alle 20 s (genau der Stand vor 1924)
 *     danach         je Weckruf eine Pause: 1, 2, 4 min, dann 5 min — dabei bleibt es
 *
 * Die Pause zählt ab dem LETZTEN GESENDETEN Weckruf, nicht nach einem festen
 * Raster: ein Anlass, der nach Ablauf der laufenden Pause kommt, klopft sofort.
 * Seltener Verkehr (etwa stündlich) wartet darum nie. Geklopft wird nur, wenn es
 * einen Anlass gibt (eine Sendung) — die Zeiten sind Höchsttakte, keine
 * Zeitgeber. Fällt ein Anlass IN eine Pause, klopft ein einziger Nachschlag, wenn
 * sie abläuft (`scheduleCatchUp`). Eine Meldung wartet darum höchstens eine
 * Pause länger als vor 1924 — im schlimmsten Fall 5 min.
 *
 * WARUM DIESE ZAHLEN (1924i, nach der Messung 1924h). Die erste Fassung ließ bis
 * zu 60 min Pause zu, in Fenstern auf einem festen Raster. Gemessen kostete das
 * bei 95 % der Anlässe bis zu 60 min Wartezeit und sparte bei seltenem Verkehr
 * fast nichts. Schnell geht vor gespartem Verkehr: mit 5 min Obergrenze ist die
 * Mehr-Wartezeit auf 5 min begrenzt, und an ein totes Ziel gehen bei dichtem
 * Verkehr trotzdem rund 300 statt 4321 Weckrufe am Tag.
 *
 * JEDES LEBENSZEICHEN des Ziels setzt sofort auf den Anfang zurück
 * ({@link clearMessageWakeupThrottle}: die Paar-Leitung steht, das Ziel weckt
 * uns selbst, oder ein Haus-Umschlag von ihm kommt live an). Wer aus dem
 * Funkloch kommt, wartet also nicht auf eine Pause.
 *
 * WARUM SO SPÄT. 448s hat die 20 s ausdrücklich von 60 s HERUNTERgesetzt: ein
 * kurz geweckter Android-Bildschirm schlief wieder ein, bevor die P2P-Leitung
 * stand, und jede weitere Nachricht blieb ohne Weckruf. Ein Nachlassen, das
 * diesen Fall trifft, holt „kommt nichts an" zurück. Darum bleiben die ersten
 * fünf Minuten flach (15 Anläufe) statt Aras' einer Minute: kurz wach und wieder
 * eingeschlafen geschieht in Sekunden, nicht in Minuten. Sendet ein kurz
 * geweckter Android den Rück-Weckruf nicht, bevor er wieder einschläft, greift
 * die Kurve dort nach 5 min doch — das ist auf echten Geräten noch nicht
 * gemessen, und die 5 min Obergrenze ist die bewusst angenommene Schranke
 * (1924i). Wer diese Zahlen anfasst, kennt jetzt BEIDE Richtungen: 448s zog
 * nach unten, 1924 zieht nach oben.
 *
 * WAS DER PUSH-DIENST SELBST TUT — nachgelesen im Server-Code, NICHT gefahren
 * (1924c): `/push/wakeup` schickt an FCM eine reine Daten-Nachricht
 * (`sendFcmWakeup` in `signaling-server/server.js`, `notify` ist dort `null`)
 * mit `android.priority: 'HIGH'` und OHNE `android.ttl` und OHNE `collapse_key`.
 * Nach FCM-Dokumentation heißt das: Lebensdauer 4 Wochen, nicht zusammengefasst
 * — Google hält für ein ausgeschaltetes Gerät JEDEN Weckruf bereit und stellt
 * ihn beim Wiederverbinden zu. Für Android bringt Weiterklopfen an ein
 * ausgeschaltetes Gerät also nichts; es stapelt nur. Web-Push dagegen
 * (`sendWebPush` in `signaling-server/web-push.js`) geht mit `TTL: 60` und ohne
 * `Topic` raus — der Dienst verwirft jeden Weckruf nach einer Minute, dort hilft
 * nur der nächste. APNs spricht der Server nicht an. Die Kurve gilt für beide
 * Wege gleich.
 *
 * WAS ES NICHT IST: KEIN SCHUTZ. Ein Angreifer benutzt unsere App nicht, er
 * spricht den Server direkt an — dort gelten die Grenze je Ziel (1890) und der
 * Deckel je Adresse (1845e). Das Nachlassen spart Verkehr, sonst nichts. Wer es
 * als Sicherheitsmaßnahme zitiert, zitiert falsch.
 *
 * Ausgenommen ist der Rück-Weckruf `'deliver'` (956): er antwortet auf ein
 * Lebenszeichen, hat seine eigene Obergrenze (`delivery-wake.ts`, 6 Anläufe in
 * 15 min) und ist der Schritt, der die Zustellung erst möglich macht. Für ihn
 * gilt nur der 20-s-Takt, und er nimmt keinem zurückgehaltenen Anlass seinen
 * Nachschlag.
 */

/** Wie lange ab dem ersten Weckruf flach im 20-s-Takt geklopft wird — der Stand vor 1924 (448s). */
export const WAKE_FIRST_WINDOW_MS = 5 * 60_000;
/** Die erste Pause nach den ersten fünf Minuten. */
export const WAKE_FIRST_PAUSE_MS = 60_000;
/** Um diesen Faktor wächst jede weitere Pause. */
export const WAKE_PAUSE_GROWTH = 2;
/** Die Obergrenze: länger wird keine Pause (1924i) — höchstens so viel Mehr-Wartezeit. */
export const WAKE_MAX_PAUSE_MS = 5 * 60_000;

/** Die `pauseNo`-te Pause (1-basiert). */
export function wakePause(pauseNo: number): number {
  return Math.min(WAKE_MAX_PAUSE_MS, WAKE_FIRST_PAUSE_MS * WAKE_PAUSE_GROWTH ** (pauseNo - 1));
}

/**
 * Die laufende Serie an EIN Ziel: vom ersten Weckruf bis zum nächsten
 * Lebenszeichen. Nur im Arbeitsspeicher — ein Neustart der App beginnt wieder
 * vorn (die sichere Richtung).
 */
interface WakeSeries {
  /** Wann der erste Weckruf dieser Serie rausging. */
  firstAt: number;
  /** Wann zuletzt ein Weckruf rausging, der die Kurve bewegt (alle außer `deliver`). */
  lastAt: number;
  /** Wann zuletzt irgendein Weckruf rausging — dagegen gilt der 20-s-Takt. */
  lastAnyAt: number;
  /** Wie viele Weckrufe nach den ersten fünf Minuten rausgingen — je einer beginnt eine Pause. */
  paused: number;
  /** Wie viele Weckrufe rausgingen. */
  sent: number;
  /** Wie viele Anlässe in eine Pause fielen und darum nicht sofort klopften. */
  held: number;
  /** Der Weck-Typ, den der Nachschlag trägt (`space` nur, wenn nichts anderes wartet). */
  heldKind: WakeupKind | null;
  /**
   * 3495cd: the chats the held occasions are about (`undefined` = none held,
   * `null` = one of them is not known) — the catch-up carries their tags.
   */
  heldChats?: WakeChats;
  /**
   * 3495cd: the chats the last message/file wake-up named. A receiver stays
   * silent for a wake-up that names only muted chats, so a later occasion for
   * ANOTHER chat inside the 20-s rhythm is no longer covered by that one's
   * notice — it is held and knocks as the catch-up instead of being dropped.
   */
  lastChats?: WakeChats;
  /**
   * 3522am: the kind of that last message/file wake-up. The receiver posts one
   * notice per kind („Neue Nachricht", „Neue Datei"), so a text's wake-up does
   * not cover a file for the same chat: P98 measured the file's „Neue Datei"
   * never showing when a resend's text wake-up had gone out seconds before.
   */
  lastChatKind?: WakeupKind;
  /** 6469: when that last message/file wake-up went out. */
  lastChatAt?: number;
  /** 6469: when the last wake-up that can show a notice went out (not `revoke`/`deliver`). */
  lastSoundAt?: number;
  /** 6469: counts the sends — a refusal takes back only the newest one's state. */
  sendNo?: number;
  /** Der eine Nachschlag am Ende der Pause, falls einer ansteht. */
  catchUp: ReturnType<typeof setTimeout> | null;
  /** Was der Nachschlag tut — für ein Lebenszeichen, das ihn vorzieht. */
  catchUpFire?: (flush?: boolean) => void;
}

/** Wo eine Serie gerade steht — für die Zustell-Sonde, nur Zeiten und Zähler. */
export interface WakeSeriesSnapshot {
  /** Wie viele Weckrufe bisher rausgingen. */
  sent: number;
  /** In Pausen zurückgehaltene Anlässe. */
  held: number;
  /** Zeit seit dem ersten Weckruf der Serie. */
  sinceFirstMs: number;
  /** 0 = in den ersten fünf Minuten; sonst die Nummer der laufenden bzw. letzten Pause. */
  pauseNo: number;
  /** Liegt der Zeitpunkt in einer Pause? */
  inPause: boolean;
}

const wakeSeriesByTarget = new Map<string, WakeSeries>();

/** Bis wann die Serie pausiert (0 = keine Pause, nur der 20-s-Takt). */
function pausedUntil(s: Pick<WakeSeries, 'firstAt' | 'lastAt' | 'paused'>, now: number): number {
  if (now - s.firstAt < WAKE_FIRST_WINDOW_MS) return 0;
  return s.lastAt + wakePause(s.paused + 1);
}

/**
 * 6469: does the series' last chat notice stand for this occasion? Same kind,
 * its chats, and not older than the longest pause. A chat wake it does not
 * cover never waits out a pause (#414: a text held behind a `revoke` knock
 * whose catch-up timer died with the frozen page, 17 h late).
 */
function chatNoticeCovers(s: WakePauseState, kind: WakeupKind, chats: WakeChats, now: number): boolean {
  return kind === s.lastChatKind && wakeChatsCovered(s.lastChats, chats)
    && s.lastChatAt !== undefined && now - s.lastChatAt < WAKE_MAX_PAUSE_MS;
}

/** 6469: what of a series decides whether an occasion waits out a pause. */
export type WakePauseState = Pick<WakeSeries, 'firstAt' | 'lastAt' | 'paused' | 'lastChats' | 'lastChatKind' | 'lastChatAt'>;

/**
 * 6469: until when an occasion of `kind` (naming `chats`) is held in the
 * series' pause — `0` when it may knock now (the 20-s rhythm still applies).
 * `deliver`, a chat occasion the last chat notice does not cover and a
 * catch-up flushed at hiding never wait out a pause. Pure: the scenario
 * `connection.held-wake-hidden` reads it on made-up series.
 */
export function wakePauseHoldUntil(
  s: WakePauseState, kind: WakeupKind, chats: WakeChats, now: number, flushedCatchUp = false,
): number {
  if (kind === 'deliver' || flushedCatchUp) return 0;
  const c: WakeChats = CHAT_WAKE_KINDS.has(kind) ? chats : null;
  if (CHAT_WAKE_KINDS.has(kind) && !chatNoticeCovers(s, kind, c, now)) return 0;
  const until = pausedUntil(s, now);
  return now < until ? until : 0;
}

/** 6469: the kinds that never show a notice; the server counts them in a pot of their own (3536c). */
const SILENT_WAKE_KINDS: ReadonlySet<WakeupKind> = new Set<WakeupKind>(['revoke', 'deliver']);

/** 6469: what of a series decides whether an occasion waits for the 20-s rhythm. */
export type WakeRhythmState = Pick<WakeSeries, 'lastAnyAt' | 'lastSoundAt' | 'lastChats' | 'lastChatKind' | 'lastChatAt'>;

/**
 * 6469: until when the 20-s rhythm holds an occasion back (`until`, 0 = knock
 * now), and whether it knocks then as the catch-up (`keep`) or is covered by a
 * knock a moment ago. For a chat occasion only a chat wake-up INSIDE the
 * rhythm covers — same kind, its chats (3495cd, 3522am) — never an older one
 * behind a silent knock: P341 swallowed a text 7 s after a `revoke`, its last
 * notice 7 min old. Such a text also does not wait for the silent knock's 20 s
 * (another pot on the server), because the page may be hidden by then. `leaving`
 * = no timer may be trusted (a catch-up flushed at hiding, a chat occasion on
 * a page already hidden): it knocks now. Pure: the scenario
 * `connection.held-wake-hidden` reads it on made-up series.
 */
export function wakeRhythmHold(
  s: WakeRhythmState, kind: WakeupKind, chats: WakeChats, now: number, leaving = false,
): { until: number; keep: boolean } {
  const chat = CHAT_WAKE_KINDS.has(kind);
  if (chat && kind === s.lastChatKind && wakeChatsCovered(s.lastChats, chats)
    && s.lastChatAt !== undefined && now - s.lastChatAt < MESSAGE_WAKEUP_THROTTLE_MS) {
    return { until: s.lastChatAt + MESSAGE_WAKEUP_THROTTLE_MS, keep: false };
  }
  if (leaving) return { until: 0, keep: false };
  const until = (chat ? (s.lastSoundAt ?? 0) : s.lastAnyAt) + MESSAGE_WAKEUP_THROTTLE_MS;
  return now < until ? { until, keep: kind !== 'deliver' } : { until: 0, keep: false };
}

function seriesSnapshot(s: WakeSeries, now: number): WakeSeriesSnapshot {
  const inPause = now < pausedUntil(s, now);
  return {
    sent: s.sent,
    held: s.held,
    sinceFirstMs: now - s.firstAt,
    pauseNo: now - s.firstAt < WAKE_FIRST_WINDOW_MS ? 0 : s.paused + (inPause ? 1 : 0),
    inPause,
  };
}

/**
 * 2076v: When does the curve let the next knock at this target through? `now`
 * when no series runs; otherwise the later of the running pause's end and the
 * 20-s rhythm. Read by the resend wake (`resend-wake.ts`) so that it knocks ON
 * this curve and never beside it (one curve, not two) — and never into a pause,
 * where the call would only leave a catch-up behind.
 */
export function nextWakeDueAt(targetDeviceId: string, now: number = Date.now()): number {
  const s = wakeSeriesByTarget.get(targetDeviceId);
  if (!s) return now;
  return Math.max(now, pausedUntil(s, now), s.lastAnyAt + MESSAGE_WAKEUP_THROTTLE_MS);
}

/** Wo die Serie an dieses Ziel gerade steht, oder `null`, wenn keine läuft. */
export function wakeSeriesOf(targetDeviceId: string, now: number = Date.now()): WakeSeriesSnapshot | null {
  const s = wakeSeriesByTarget.get(targetDeviceId);
  return s ? seriesSnapshot(s, now) : null;
}

type SeriesEndListener = (targetDeviceId: string, snapshot: WakeSeriesSnapshot) => void;
let seriesEndListener: SeriesEndListener | null = null;

/**
 * Die Zustell-Sonde meldet sich hier an, um das Ende einer Serie zu sehen: nach
 * wie vielen Weckrufen und nach welcher Zeit ein Ziel zurückkam und in welchem
 * Pause das lag. Ein Rückruf statt Import, weil `diagnostics` hierher
 * importiert (Modul-Zyklus, siehe `noteWakeupSend`).
 */
export function onWakeSeriesEnd(fn: SeriesEndListener | null): void {
  seriesEndListener = fn;
}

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

/** 3630d: after a 429 the server's sender minute is full; the held call tries again after it. */
export const WAKE_RATE_LIMIT_RETRY_MS = 60_000;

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
 * Drossel-Fenster abzuwarten.
 *
 * 1924: Das ist zugleich das LEBENSZEICHEN, das das Nachlassen auf den Anfang
 * zurücksetzt — die Serie endet hier. Jeder Beleg, dass das Ziel wach ist,
 * gehört hierher: die Paar-Leitung steht, das Ziel weckt uns selbst, ein
 * Haus-Umschlag von ihm kommt live an (1924i).
 *
 * `wakeHeld`: Was eine Pause zurückhielt, klopft JETZT, statt zu entfallen. Für
 * ein Lebenszeichen ohne Leitung zu uns (der Haus-Umschlag): das Ziel ist wach,
 * aber nichts zieht die Zustellung an — der Weckruf tut es. Steht die Leitung
 * oder zieht das Ziel sie selbst hoch, reicht der Flush, und der Nachschlag
 * entfällt.
 */
export function clearMessageWakeupThrottle(targetDeviceId: string, opts?: { wakeHeld?: boolean }): void {
  const s = wakeSeriesByTarget.get(targetDeviceId);
  if (!s) return;
  wakeSeriesByTarget.delete(targetDeviceId);
  if (s.catchUp) {
    clearTimeout(s.catchUp);
    if (opts?.wakeHeld) s.catchUpFire?.();
  }
  if (s.sent > 0 && seriesEndListener) {
    try {
      seriesEndListener(targetDeviceId, seriesSnapshot(s, Date.now()));
    } catch {
      /* Diagnose ist Beiwerk — nie den Weck-Pfad gefährden. */
    }
  }
}

/** Nur für Tests: alle Serien vergessen, ohne ein Ende zu melden. */
export function resetWakeSeriesForTests(): void {
  for (const s of wakeSeriesByTarget.values()) if (s.catchUp) clearTimeout(s.catchUp);
  wakeSeriesByTarget.clear();
}

// Stiller Geräte-Abgleich-Weckruf (483g), pro Ziel-Gerät gedrosselt. Ein rascher
// Änderungs-Schwung (mehrere Profil-/Kontakt-Edits) soll das Server-Rate-Limit
// von /push/sync-wakeup (5/min pro Sender) nicht ausreizen.
const SYNC_WAKEUP_THROTTLE_MS = 15_000;
const lastSyncWakeupByTarget = new Map<string, number>();
// 3358: at most ONE request per sibling on the way. A frozen Android WebView
// still runs JS on plugin events but holds its network requests; each wake-up
// started meanwhile waited in that queue with its stamp and went out at the
// thaw all at once — ~33 POSTs to the same 3 siblings, the first ~30 refused as
// `timestamp_expired` (server: ±5 min), the rest into the 5/min pair pot
// (diagnose reports #14/#22, 17.10.). Now a sibling with a request still open
// gets no second one, and the open one ends after SYNC_WAKEUP_FETCH_TIMEOUT_MS.
const syncWakeupInFlight = new Set<string>();
const SYNC_WAKEUP_FETCH_TIMEOUT_MS = 20_000;
// 3358: the stamp is taken right before the signature; if the signature came
// back later than this (the WebView froze in between), stamp and sign anew.
const SYNC_WAKEUP_SIGN_FRESH_MS = 30_000;
// 3471: the timeout ends the request for THIS code, not for the frozen WebView —
// it still holds the request and sends it at the thaw, stamp and all. #75 (a
// build with 3358) sent ~33 to its 3 siblings in one moment of a thaw, most of
// them refused `timestamp_expired`, the rest into the pair pot (429): one per
// timeout, while JS ran on plugin events and the network did not. A sibling
// whose request ran into its timeout while the app was hidden gets no next one
// until a request comes back again (the network releases them) or the app is
// in front.
const syncWakeupStalled = new Set<string>();

function appHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

/** Nur für Tests: Drossel und offene Anfragen des Sync-Weckrufs vergessen. */
export function resetSyncWakeupForTests(): void {
  lastSyncWakeupByTarget.clear();
  syncWakeupInFlight.clear();
  syncWakeupStalled.clear();
}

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
  opts: { seen?: boolean } = {},
): Promise<void> {
  const now = Date.now();
  // 3495j: the „seen" wake has its own throttle and slot — a sync wake a moment
  // earlier must not swallow it, or the sibling's notice stays.
  const slot = opts.seen ? `${targetDeviceId}|seen` : targetDeviceId;
  const last = lastSyncWakeupByTarget.get(slot) ?? 0;
  if (now - last < SYNC_WAKEUP_THROTTLE_MS) return;
  if (syncWakeupInFlight.has(slot)) return;
  if (syncWakeupStalled.has(targetDeviceId) && appHidden()) return;
  syncWakeupStalled.delete(targetDeviceId);
  lastSyncWakeupByTarget.set(slot, now);
  syncWakeupInFlight.add(slot);
  try {
    const sign = async () => {
      const stampedAt = Date.now();
      const timestamp = new Date(stampedAt).toISOString();
      // 3495j: `seen` is signed as a fourth field — every honoured field is (2955).
      const dataToSign = pushSignedStringV2('push-sync-wakeup', opts.seen ? [deviceId, targetDeviceId, timestamp, 'seen'] : [deviceId, targetDeviceId, timestamp]);
      return { stampedAt, timestamp, signature: await signData(signingKey, dataToSign) };
    };
    let signed = await sign();
    if (Date.now() - signed.stampedAt > SYNC_WAKEUP_SIGN_FRESH_MS) signed = await sign();
    if (Date.now() - signed.stampedAt > SYNC_WAKEUP_SIGN_FRESH_MS) return;
    const { timestamp, signature } = signed;
    await fetch(`${SIGNALING_BASE_URL}/push/sync-wakeup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(SYNC_WAKEUP_FETCH_TIMEOUT_MS),
      body: JSON.stringify({
        device_id: deviceId,
        target_device_id: targetDeviceId,
        signature,
        timestamp,
        sig_v: PUSH_SIG_V2,
        // Self-zertifizierender Public-Key (424l) — Weckruf greift auch, wenn der
        // WS gerade nicht steht (z.B. direkt beim App-Start).
        public_key_jwk: publicKeyJwk,
        // 3495j: „read here, nothing unread any more" — the sibling's shell
        // withdraws its message notices without a WebView.
        ...(opts.seen ? { seen: true } : {}),
      }),
    });
    // 3471: an answer came back — whatever the frozen WebView held is out.
    syncWakeupStalled.clear();
  } catch (e) {
    /* Wecken ist best-effort — Netzfehler nicht eskalieren. */
    if ((e as { name?: unknown } | null)?.name === "TimeoutError" && appHidden()) syncWakeupStalled.add(targetDeviceId);
  } finally {
    syncWakeupInFlight.delete(slot);
  }
}

/**
 * Weck-Typ (`kind`) für {@link sendWakeup} — ein INHALTSFREIES Routing-Tag, damit
 * das Empfangsgerät die passende generische Meldung baut (native Hülle:
 * WakeupNotifier; Web: Service Worker). KEIN Inhalt, kein Name — nur der Typ.
 * 'message'/'file' = Chat/Datei; 'contact' = Kontakt-Anfrage; 'calendar'/'task'/
 * 'list' = Alltag-Freigaben (auch die Einkaufsliste); 'moment' = alles Neue im
 * Kreis — Momente, die Gruppen-Bereiche, Taschengeld, Familien-Punkte („Neues im
 * Kreis", Tap → Kreis, 3313); 'space' = Haus/Raum; 'family' = Meldung eines
 * Kindes an seine Verwalter („Neue Meldung zu deinem Kind", Tap → Familie &
 * Kinder; kanonisch — löst das alte, nie gesendete 'guardian' ab, das nur noch
 * als Legacy-Synonym mitläuft); 'reminder' setzt der Server-Ticker selbst.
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
 * (HTTP-Status, „gedrosselt", „pausiert" (1924: Pause im Nachlassen),
 * „Netzfehler", „Haus-Kontingent"). Gelesen wird er
 * nur von der Zustell-Sonde (`delivery-diag.ts`), die ihn dem Ziel zuordnet,
 * dem der Weckruf galt; alle anderen Aufrufer werfen ihn weg wie bisher.
 */
export async function sendWakeup(
  deviceId: string,
  signingKey: SigningKey,
  targetDeviceId: string,
  publicKeyJwk: JsonWebKey,
  kind: WakeupKind = 'message',
  // 3495cd: the chat(s) a message/file wake-up is about — pair room or group id.
  opts: { chats?: WakeChats } = {},
): Promise<string> {
  return wakeTarget(deviceId, signingKey, targetDeviceId, publicKeyJwk, kind, false, opts);
}

/** 3495cd: the kinds that name their chat — the ones a muted chat silences. */
const CHAT_WAKE_KINDS: ReadonlySet<WakeupKind> = new Set<WakeupKind>(['message', 'file']);

/** Der eigentliche Weckruf; `isCatchUp` = der Nachschlag am Ende einer Pause. */
async function wakeTarget(
  deviceId: string,
  signingKey: SigningKey,
  targetDeviceId: string,
  publicKeyJwk: JsonWebKey,
  kind: WakeupKind,
  isCatchUp: boolean,
  // 6469: `flush` = a catch-up fired as the page goes hidden — it skips the pause.
  opts: { chats?: WakeChats; flush?: boolean } = {},
): Promise<string> {
  const now = Date.now();
  // 880: Haus-Kontingent VOR der Ziel-Drossel prüfen — ein am Kontingent
  // abgewiesener Ruf darf den 20-s-Platz des Ziels nicht verbrauchen, sonst
  // bliebe das Ziel auch für den nächsten, erlaubten Ruf gesperrt.
  if (kind === 'space' && spaceWakesInWindow(now) >= SPACE_WAKE_BUDGET) {
    return noteWakeupSend(kind, 'Haus-Kontingent');
  }
  // 1924: das Nachlassen — Pause oder 20-s-Takt (siehe WAKE_FIRST_WINDOW_MS).
  const running = wakeSeriesByTarget.get(targetDeviceId);
  const series: WakeSeries = running
    ?? { firstAt: now, lastAt: 0, lastAnyAt: 0, paused: 0, sent: 0, held: 0, heldKind: null, catchUp: null };
  // 3495cd: only a message or a file names its chat — a muted chat silences only those.
  const chats: WakeChats = CHAT_WAKE_KINDS.has(kind) ? (opts.chats ?? null) : null;
  if (!running) wakeSeriesByTarget.set(targetDeviceId, series);
  const retry = (at: number, flushed = false) => scheduleCatchUp(series, at - Date.now(), (flush?: boolean) =>
    void wakeTarget(deviceId, signingKey, targetDeviceId, publicKeyJwk, series.heldKind ?? kind, true,
      { chats: series.heldChats === undefined ? chats : series.heldChats, flush: flushed || flush }));
  // 6469: a chat occasion the last chat notice does not cover, and a catch-up
  // flushed at hiding, knock in the 20-s rhythm only — never into a pause.
  const pauseUntil = wakePauseHoldUntil(series, kind, chats, now, isCatchUp && opts.flush === true);
  if (pauseUntil > 0) {
    if (!isCatchUp) series.held++;
    holdKind(series, kind, chats);
    retry(Math.max(pauseUntil, series.lastAnyAt + MESSAGE_WAKEUP_THROTTLE_MS));
    return noteWakeupSend(kind, 'pausiert');
  }
  // 6469: a flushed catch-up, and a chat occasion on a page already hidden,
  // cannot trust a timer — the page may be frozen before it fires.
  const flushed = isCatchUp && opts.flush === true;
  const rhythm = wakeRhythmHold(series, kind, chats, now, flushed || (CHAT_WAKE_KINDS.has(kind) && appHidden()));
  if (rhythm.until > 0) {
    // Held for the catch-up when the rhythm opens:
    // - the catch-up itself (a `deliver` may just have taken the slot);
    // - 3495cd/3522am: a chat occasion the wake-up a moment ago does not stand
    //   for — other chats (perhaps only muted ones), or the other kind;
    // - 5523ad: a house report, booking, appointment, task … — the wake-up a
    //   moment ago had not brought the line up (a line clears the series,
    //   `clearMessageWakeupThrottle`), and nothing else knocks for it (P203: a
    //   „Krank" never reached the board).
    // `deliver` never knocks again (956).
    if (isCatchUp || rhythm.keep) {
      holdKind(series, kind, chats);
      retry(rhythm.until, flushed);
    }
    return noteWakeupSend(kind, 'gedrosselt');
  }
  const prev = { lastAt: series.lastAt, lastAnyAt: series.lastAnyAt, paused: series.paused,
    heldKind: series.heldKind, heldChats: series.heldChats, lastChats: series.lastChats, lastChatKind: series.lastChatKind,
    lastChatAt: series.lastChatAt, lastSoundAt: series.lastSoundAt };
  const sendNo = series.sendNo = (series.sendNo ?? 0) + 1;
  series.lastAnyAt = now;
  if (!SILENT_WAKE_KINDS.has(kind)) series.lastSoundAt = now;
  series.sent++;
  if (kind !== 'deliver') {
    if (now - series.firstAt >= WAKE_FIRST_WINDOW_MS) series.paused++;
    series.lastAt = now;
    // Dieser Ruf deckt, was zurückgehalten war: der Nachschlag entfällt.
    series.heldKind = null;
    series.heldChats = undefined;
    if (CHAT_WAKE_KINDS.has(kind)) { series.lastChats = chats; series.lastChatKind = kind; series.lastChatAt = now; }
    if (series.catchUp) { clearTimeout(series.catchUp); series.catchUp = null; }
  }
  // 876v: Ein Ruf, den der Server nicht angenommen hat, zählt nicht — weder für
  // den 20-s-Platz noch als Weckruf der Serie.
  const unsend = () => {
    if (wakeSeriesByTarget.get(targetDeviceId) !== series) return;
    // 6469: a text may go out while a silent knock's answer is still open — the
    // older call's refusal must not take back what the newer one recorded.
    if (series.sendNo !== sendNo) { series.sent--; return; }
    series.lastAt = prev.lastAt;
    series.lastAnyAt = prev.lastAnyAt;
    series.paused = prev.paused;
    series.sent--;
    // Was dieser Ruf decken sollte, wartet wieder — samt seinem Nachschlag.
    series.lastChats = prev.lastChats;
    series.lastChatKind = prev.lastChatKind;
    series.lastChatAt = prev.lastChatAt;
    series.lastSoundAt = prev.lastSoundAt;
    if (prev.heldKind && kind !== 'deliver') {
      series.heldKind = prev.heldKind;
      series.heldChats = prev.heldChats;
      const t = Date.now();
      retry(Math.max(pausedUntil(series, t), series.lastAnyAt + MESSAGE_WAKEUP_THROTTLE_MS));
    }
    // Kam noch KEIN Ruf an, gab es auch keine Serie: sie beginnt mit dem ersten,
    // der ankommt — sonst liefe die Kurve, ohne dass je geklopft wurde.
    if (series.sent === 0) {
      if (series.catchUp) clearTimeout(series.catchUp);
      wakeSeriesByTarget.delete(targetDeviceId);
    }
  };
  if (kind === 'space') spaceWakeSends.push(now);
  try {
    const timestamp = new Date().toISOString();
    // 2955 (B): v2 covers `kind` (the server ignores an unsigned one); not a test, no delay.
    const dataToSign = pushSignedStringV2('push-wakeup', [deviceId, targetDeviceId, timestamp, kind, '0', 0]);
    // 3495cd: the blinded chat tags — see wake-chat-tag.ts. Not in the signed
    // string: a tag can only silence a notice on the receiver, which the server
    // could do anyway by not pushing; signing it would make every older server
    // refuse the wake-up (403) until it is updated.
    const chatFields = await wakeChatFields(chats);
    let signature: string | null = null;
    let status = 0;
    try {
      signature = await signData(signingKey, dataToSign);
    } catch (err) {
      // 5207h: a locked phone cannot sign — the wake-up goes over the proven
      // line instead (line-wake.ts). No line: the job is kept, as before.
      if (!isDeviceLockedSignError(err)) throw err;
      const viaLine = await wakeOverLine({ device_id: deviceId, target_device_id: targetDeviceId, kind, ...chatFields });
      if (viaLine === null) throw err;
      status = viaLine;
    }
    if (signature !== null) {
      const resp = await fetch(`${SIGNALING_BASE_URL}/push/wakeup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          device_id: deviceId,
          target_device_id: targetDeviceId,
          kind,
          signature,
          timestamp,
          sig_v: PUSH_SIG_V2,
          // 876v: Selbst-zertifizierender Public-Key (424l-Muster, wie bei
          // /push/register, /push/call, /push/cancel, /push/sync-wakeup). Ohne ihn
          // prüft der Server nur gegen den live im WS bewiesenen Schlüssel — und
          // ein Weck-Ruf geht ja gerade dann raus, wenn die Live-Zustellung NICHT
          // griff, also oft ohne stehenden eigenen WS. Genau das erzeugte Aras'
          // Dauer-403 (`wakeup typ=family ergebnis=403`).
          public_key_jwk: publicKeyJwk,
          ...chatFields,
        }),
        // 1897e: ohne Frist steht diese Anfrage unbegrenzt offen, wenn die
        // Gegenstelle annimmt und nie antwortet — siehe WAKEUP_FETCH_TIMEOUT_MS.
        signal: AbortSignal.timeout(WAKEUP_FETCH_TIMEOUT_MS),
      });
      status = resp.status;
    }
    const overLine = signature === null;
    if (status < 200 || status > 299) {
      // 876v: Ein fehlgeschlagener Weck-Ruf darf den Drossel-Platz nicht
      // verbrauchen — sonst schluckt die 20-s-Sperre den nächsten Versuch als
      // `gedrosselt` und der Empfänger wird gar nicht geweckt (genau das steht
      // in Aras' Log direkt hinter jedem 403). Bei 429 (Server-Rate-Limit)
      // bleibt die Sperre bewusst stehen — dort ist Zurückhalten richtig.
      if (status !== 429) unsend();
      // 3630d: … but the occasion is not dropped. The server counts 5 wake-ups
      // a minute per SENDER, so a second group file to three targets ran into
      // it 20 s after the first (#124, 22.10.); that target got no wake for it.
      // The refused call is not counted as sent and comes back as the catch-up
      // once the minute is free.
      else if (kind !== 'deliver' && kind !== 'space' && wakeSeriesByTarget.get(targetDeviceId) === series) {
        series.sent--;
        // 6469: a refused call posted no notice — it covers no later occasion,
        // or its own catch-up would wait out a pause behind it.
        if (series.sendNo === sendNo) {
          series.lastChats = prev.lastChats;
          series.lastChatKind = prev.lastChatKind;
          series.lastChatAt = prev.lastChatAt;
        }
        holdKind(series, kind, chats);
        retry(Date.now() + WAKE_RATE_LIMIT_RETRY_MS);
      }
      // 880: Dasselbe für das Haus-Kontingent — was der Server nicht angenommen
      // hat, zählt dort auch nicht gegen die 5/Minute. Bei 429 bleibt der Platz
      // belegt: dann war das Budget ja tatsächlich schon voll.
      if (kind === 'space' && status !== 429) releaseSpaceWakeSlot(now);
    }
    return noteWakeupSend(kind, String(status), overLine ? 'line' : undefined);
  } catch (err) {
    /* Wecken ist best-effort — Netzfehler nicht eskalieren. */
    unsend();
    if (kind === 'space') releaseSpaceWakeSlot(now);
    // 5102e: the result stays „Netzfehler" (= not sent: the core gives the
    // count back); the trail names a locked phone that could not sign.
    return noteWakeupSend(kind, 'Netzfehler', isDeviceLockedSignError(err) ? 'device_locked' : undefined);
  }
}

/**
 * Welchen Typ der Nachschlag trägt (1924i): der zuletzt zurückgehaltene — außer
 * `space`, das nur gilt, wenn nichts anderes wartet. Eine Nachricht verliert
 * ihren Weckruf so nie an das Haus-Kontingent, weil ein späterer Haus-Anlass
 * ihren Typ überschrieben hätte.
 */
function holdKind(series: WakeSeries, kind: WakeupKind, chats: WakeChats = null): void {
  if (kind === 'deliver') return;
  // 3522am: a held file is not turned into a text by a later text — the one
  // catch-up says „Neue Datei", and the woken page posts the text itself.
  const keepFile = series.heldKind === 'file' && kind === 'message';
  if ((kind !== 'space' || !series.heldKind) && !keepFile) series.heldKind = kind;
  // 3495cd: the catch-up names every held chat — a held occasion without one
  // makes it untagged, and an untagged wake-up always shows its notice.
  if (CHAT_WAKE_KINDS.has(kind)) series.heldChats = mergeWakeChats(series.heldChats, chats);
}

/**
 * Ein Anlass fiel in die Pause (1924): EIN Nachschlag klopft, wenn sie abläuft.
 * Ohne ihn hinge die Meldung am nächsten Anlass, der vielleicht nie kommt — so
 * wartet sie höchstens eine Pause. Mehrere Anlässe in derselben Pause ergeben
 * einen Nachschlag (Typ: {@link holdKind}). Ein Lebenszeichen oder ein
 * regulärer Weckruf davor nimmt ihn zurück; ein `deliver` nicht.
 */
function scheduleCatchUp(series: WakeSeries, delayMs: number, fire: (flush?: boolean) => void): void {
  watchPageHide();
  if (series.catchUp) clearTimeout(series.catchUp);
  const timer = setTimeout(() => {
    if (series.catchUp !== timer) return;
    series.catchUp = null;
    fire();
  }, Math.max(0, delayMs));
  series.catchUp = timer;
  series.catchUpFire = fire;
}

/**
 * 6469: every held catch-up knocks NOW when the page goes hidden, past its
 * pause. Android freezes a hidden WebView within minutes and its timers with
 * it — a catch-up left to its timer fired only at the next thaw (#414: 17 h).
 * It does not wait for the 20-s rhythm either (P341): those seconds are a timer too.
 */
export function flushHeldWakes(): void {
  for (const s of wakeSeriesByTarget.values()) {
    if (!s.catchUp) continue;
    clearTimeout(s.catchUp);
    s.catchUp = null;
    s.catchUpFire?.(true);
  }
}

let pageHideWatched = false;
function watchPageHide(): void {
  if (pageHideWatched || typeof document === 'undefined' || typeof window === 'undefined') return;
  pageHideWatched = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushHeldWakes();
  });
  window.addEventListener('pagehide', () => flushHeldWakes());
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
export const WAKEUP_SENT_EVENT = 'aregoland-wakeup-sent';

function noteWakeupSend(kind: WakeupKind | 'test' | 'call', result: string, why?: 'device_locked' | 'line'): string {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(WAKEUP_SENT_EVENT, { detail: why ? { kind, result, why } : { kind, result } }));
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
   *  • 'not_pushed' — 3633: Tokens da, aber der Push-Dienst (Google/Apple/
   *    Web-Push) hat bei keinem angenommen (`pushed: 0`) — es geht nichts raus.
   *  • 'timeout'    — 3810: the POST stayed unanswered for
   *    {@link TEST_WAKEUP_FETCH_TIMEOUT_MS} (the device's HTTP stood still).
   *  • sonst der HTTP-Fehler bzw. 'network'.
   */
  reason?: string;
}

/**
 * 3810: how long the self-test POST may stay open. The server answers at once
 * (a delayed test is only scheduled; an immediate one waits on the push
 * services, each bounded well below this) — under the scenario's 90 s.
 */
export const TEST_WAKEUP_FETCH_TIMEOUT_MS = 20_000;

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
    // 2955 (B): kind/test/delay are signed (v2) — unsigned, the server ignores them.
    const delay = Math.floor(Number(delayMs)) || 0;
    const signature = await signData(signingKey,
      pushSignedStringV2('push-wakeup', [deviceId, deviceId, timestamp, kind, '1', delay]));
    const resp = await fetch(`${SIGNALING_BASE_URL}/push/wakeup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: deviceId,
        target_device_id: deviceId,
        kind,
        test: true,
        delay_ms: delay,
        signature,
        timestamp,
        sig_v: PUSH_SIG_V2,
        public_key_jwk: publicKeyJwk,
      }),
      // 3810: without a limit a POST the network swallows kept the button on
      // „sending" and the scenario's `send` until its 90 s ran out, saying nothing.
      signal: AbortSignal.timeout(TEST_WAKEUP_FETCH_TIMEOUT_MS),
    });
    const json = (await resp.json().catch(() => ({}))) as { ok?: boolean; reason?: string; error?: string; pushed?: number };
    // 3633: the server counts what the push service ACCEPTED (`pushed`, only on
    // the immediate self-test). Read before, a refusal at Google and a wake
    // that never reached the device both read „200" and ended alike after 60 s.
    const notPushed = resp.ok && !json.reason && json.pushed === 0;
    noteWakeupSend('test', notPushed ? `${resp.status} pushed=0` : String(resp.status));
    if (!resp.ok) return { ok: false, reason: json.error || String(resp.status) };
    // 200 mit `reason` heißt: angenommen, aber es geht nichts raus (no_tokens).
    if (json.reason) return { ok: false, reason: json.reason };
    if (notPushed) return { ok: false, reason: 'not_pushed' };
    return { ok: true };
  } catch (e) {
    if ((e as { name?: unknown } | null)?.name === 'TimeoutError') {
      noteWakeupSend('test', `keine Antwort (${TEST_WAKEUP_FETCH_TIMEOUT_MS / 1000} s)`);
      return { ok: false, reason: 'timeout' };
    }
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
  // 3495cd: the chat(s) it is about — see wake-chat-tag.ts.
  opts: { chats?: WakeChats } = {},
): Promise<void> {
  await sendWakeup(deviceId, signingKey, targetDeviceId, publicKeyJwk, 'message', opts);
}
