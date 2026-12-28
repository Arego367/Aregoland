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
import type { WakeChatFields, WakeChats } from '@/app/lib/signal/wake-chat-tag';
import { deliveryAct, deliveryAsk } from '@/app/lib/core/delivery-core';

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
    // One more try when the network carried nothing and enough time is left (the core's rule).
    const pause = result === CALL_PUSH_NETWORK_ERROR
      ? deliveryAsk<number | null>({ q: 'wsCallAgain', attempt, leftMs: CALL_PUSH_FETCH_TIMEOUT_MS - (Date.now() - startedAt) })
      : null;
    if (pause === null) {
      noteWakeupSend('call', result);
      return;
    }
    await new Promise((r) => setTimeout(r, pause));
  }
}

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

/*
 * THE WAKE SERIES (1924, on the core since 3998f). When a wake-up to a target
 * goes out, waits or is covered, what a held occasion's catch-up carries, how
 * a refusal is taken back, the house's share of the minute: all decided by
 * `core/src/transport/delivery/wake_series.rs`, asked through card 0's part
 * `delivery` (`ws…`, card 0 §0.134.8 „The wake rhythm") — one series for web
 * and native. Here stays what only the page can do: signing, the request, the
 * one timer per target and the moment the page goes out of sight.
 */

/** What the page's one timer for a target does now: leave it, end it, or ring at this time. */
type WakeTimer = 'keep' | 'clear' | number;
/** A held occasion that knocks now. */
interface WakeCatchUp { target: string; kind: WakeupKind; chats: WakeChats }
type WakeAsked =
  | { do: 'send'; no: number; fields: WakeChatFields; timer: WakeTimer }
  | { do: 'held'; why: 'paused' | 'throttled' | 'houseBudget'; timer: WakeTimer };
/** Who sends: this device and its keys. */
interface WakeSender { deviceId: string; signingKey: SigningKey; publicKeyJwk: JsonWebKey }

/** How a held occasion reads in the wake probe. */
const HELD_RESULT = { paused: 'pausiert', throttled: 'gedrosselt', houseBudget: 'Haus-Kontingent' } as const;

/** The running catch-up timers, each with the sender whose occasion set it. */
interface CatchUpTimer { timer: ReturnType<typeof setTimeout>; sender: WakeSender }
const catchUpTimers = new Map<string, CatchUpTimer>();

function setCatchUpTimer(target: string, sender: WakeSender, timer: WakeTimer): void {
  if (timer === 'keep') return;
  const running = catchUpTimers.get(target);
  if (running) clearTimeout(running.timer);
  catchUpTimers.delete(target);
  if (timer === 'clear') return;
  watchPageHide();
  const mine: CatchUpTimer = {
    sender,
    timer: setTimeout(() => {
      if (catchUpTimers.get(target) !== mine) return;
      catchUpTimers.delete(target);
      const due = deliveryAct<WakeCatchUp | null>({ op: 'wsTake', target });
      if (due) knockAgain(sender, due);
    }, Math.max(0, timer - Date.now())),
  };
  catchUpTimers.set(target, mine);
}

function knockAgain(sender: WakeSender, c: WakeCatchUp): void {
  void wakeTarget(sender, c.target, c.kind, true, c.chats);
}

/** Where a series stands — for the delivery probe, times and counts only. */
export interface WakeSeriesSnapshot {
  /** Wake-ups sent so far. */
  sent: number;
  /** Occasions held back in pauses. */
  held: number;
  /** Time since the series' first wake-up. */
  sinceFirstMs: number;
  /** 0 = in the first five minutes; else the number of the running or last pause. */
  pauseNo: number;
  /** Does the moment lie in a pause? */
  inPause: boolean;
}

/** A made-up series, as the scenario `connection.held-wake-hidden` builds it. */
export interface MadeUpWakeSeries {
  firstAt?: number;
  lastAt?: number;
  lastAnyAt?: number;
  lastSoundAt?: number;
  paused?: number;
  lastChats?: WakeChats;
  lastChatKind?: WakeupKind;
  lastChatAt?: number;
}

/**
 * 6469: until when an occasion of `kind` (naming `chats`) is held in the
 * series' pause — `0` when it may knock now (the 20-s rhythm still applies).
 * The core's rule on a made-up series; nothing runs or is sent.
 */
export function wakePauseHoldUntil(
  series: MadeUpWakeSeries, kind: WakeupKind, chats: WakeChats, now: number, flushed = false,
): number {
  return deliveryAsk({ q: 'wsPauseHold', series, kind, chats, now, flushed });
}

/**
 * 6469: until when the 20-s rhythm holds an occasion back (`until`, 0 = knock
 * now), and whether it knocks then as the catch-up (`keep`) or is covered by a
 * knock a moment ago. The core's rule on a made-up series, as above.
 */
export function wakeRhythmHold(
  series: MadeUpWakeSeries, kind: WakeupKind, chats: WakeChats, now: number, leaving = false,
): { until: number; keep: boolean } {
  return deliveryAsk({ q: 'wsRhythmHold', series, kind, chats, now, leaving });
}

/**
 * 2076v: When does the curve let the next knock at this target through? `now`
 * when no series runs. Read by the resend wake (`resend-wake.ts`) so that it
 * knocks ON this curve and never beside it — and never into a pause, where the
 * call would only leave a catch-up behind.
 */
export function nextWakeDueAt(targetDeviceId: string, now: number = Date.now()): number {
  return deliveryAsk({ q: 'wsNext', target: targetDeviceId, now });
}

/** Where the series at this target stands, or `null` when none runs. */
export function wakeSeriesOf(targetDeviceId: string, now: number = Date.now()): WakeSeriesSnapshot | null {
  return deliveryAsk({ q: 'wsSeries', target: targetDeviceId, now });
}

/** The fields a wake-up request carries for `chats` (3495cd, see wake-chat-tag.ts), or none. */
export async function wakeChatFields(chats: WakeChats): Promise<WakeChatFields> {
  return deliveryAsk<WakeChatFields>({ q: 'wsFields', chats });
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

/**
 * 880: how many house wake-ups the running minute still carries — the house's
 * own share of the server's five a minute and sender, so a house fan-out never
 * displaces the same user's direct message.
 *
 * Read BEFORE the selection instead of letting the refused ones fall out at the
 * door: a call turned away by the quota used to still move the roaming pointer,
 * so the members behind it were skipped without anyone being woken. Whoever
 * plans only what fits also advances the pointer by what really went out.
 */
export function freeSpaceWakeSlots(now: number = Date.now()): number {
  return deliveryAsk({ q: 'wsSpaceFree', now });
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
  const { catchUp, ended } = deliveryAct<{ catchUp: WakeCatchUp | null; ended: WakeSeriesSnapshot | null }>(
    { op: 'wsAlive', target: targetDeviceId, wakeHeld: opts?.wakeHeld === true, now: Date.now() });
  const waiting = catchUpTimers.get(targetDeviceId);
  if (waiting) {
    setCatchUpTimer(targetDeviceId, waiting.sender, 'clear');
    if (catchUp) knockAgain(waiting.sender, catchUp);
  }
  if (ended && seriesEndListener) {
    try {
      seriesEndListener(targetDeviceId, ended);
    } catch {
      /* Diagnose ist Beiwerk — nie den Weck-Pfad gefährden. */
    }
  }
}

/** 3358: an open sync wake-up ends after this, so its target gets a next one. */
const SYNC_WAKEUP_FETCH_TIMEOUT_MS = 20_000;

function appHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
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
  // Which one may go out is the core's (`SyncWakes`): one per target in 15 s and
  // at most one open (3358: a frozen WebView holds them all and lets them go at
  // the thaw, stale), none behind one that ran out while hidden (3471); the
  // „seen" wake has a slot of its own (3495j).
  const slot = { target: targetDeviceId, seen: opts.seen === true };
  if (!deliveryAct<boolean>({ op: 'wsSync', ...slot, hidden: appHidden(), now: Date.now() })) return;
  let answered = false;
  let timedOut = false;
  try {
    const sign = async () => {
      const stampedAt = Date.now();
      const timestamp = new Date(stampedAt).toISOString();
      // 3495j: `seen` is signed as a fourth field — every honoured field is (2955).
      const dataToSign = pushSignedStringV2('push-sync-wakeup', opts.seen ? [deviceId, targetDeviceId, timestamp, 'seen'] : [deviceId, targetDeviceId, timestamp]);
      return { stampedAt, timestamp, signature: await signData(signingKey, dataToSign) };
    };
    let signed = await sign();
    // 3358: the WebView may have frozen in between — stamp and sign anew, once.
    const fresh = () => deliveryAsk<boolean>({ q: 'wsSyncFresh', stampedAt: signed.stampedAt, now: Date.now() });
    if (!fresh()) signed = await sign();
    if (!fresh()) return;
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
    answered = true;
  } catch (e) {
    /* Wecken ist best-effort — Netzfehler nicht eskalieren. */
    timedOut = (e as { name?: unknown } | null)?.name === "TimeoutError";
  } finally {
    deliveryAct({ op: 'wsSyncDone', ...slot, answered, timedOut, hidden: appHidden() });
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
  return wakeTarget({ deviceId, signingKey, publicKeyJwk }, targetDeviceId, kind, false, opts.chats ?? null);
}

/** The wake-up itself; `catchUp` = a held occasion's knock. */
async function wakeTarget(
  sender: WakeSender, targetDeviceId: string, kind: WakeupKind, catchUp: boolean, chats: WakeChats,
): Promise<string> {
  const { deviceId, signingKey, publicKeyJwk } = sender;
  const asked = deliveryAct<WakeAsked>(
    { op: 'wsAsk', target: targetDeviceId, kind, chats, catchUp, hidden: appHidden(), now: Date.now() });
  setCatchUpTimer(targetDeviceId, sender, asked.timer);
  if (asked.do === 'held') return noteWakeupSend(kind, HELD_RESULT[asked.why]);
  /** The server's answer (`null`: none came) — the core takes a refused call back. */
  const answered = (status: number | null) => setCatchUpTimer(targetDeviceId, sender, deliveryAct<WakeTimer>(
    { op: 'wsAnswered', target: targetDeviceId, kind, chats, no: asked.no, status, now: Date.now() }));
  try {
    const timestamp = new Date().toISOString();
    // 2955 (B): v2 covers `kind` (the server ignores an unsigned one); not a test, no delay.
    const dataToSign = pushSignedStringV2('push-wakeup', [deviceId, targetDeviceId, timestamp, kind, '0', 0]);
    // 3495cd: the blinded chat tags — see wake-chat-tag.ts. Not in the signed
    // string: a tag can only silence a notice on the receiver, which the server
    // could do anyway by not pushing; signing it would make every older server
    // refuse the wake-up (403) until it is updated.
    const chatFields = asked.fields;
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
    answered(status);
    return noteWakeupSend(kind, String(status), overLine ? 'line' : undefined);
  } catch (err) {
    /* Wecken ist best-effort — Netzfehler nicht eskalieren. */
    answered(null);
    // 5102e: the result stays „Netzfehler" (= not sent: the core gives the
    // count back); the trail names a locked phone that could not sign.
    return noteWakeupSend(kind, 'Netzfehler', isDeviceLockedSignError(err) ? 'device_locked' : undefined);
  }
}

/**
 * 6469: every held catch-up knocks NOW when the page goes hidden, past its
 * pause. Android freezes a hidden WebView within minutes and its timers with
 * it — a catch-up left to its timer fired only at the next thaw (#414: 17 h).
 * It does not wait for the 20-s rhythm either (P341): those seconds are a timer too.
 */
export function flushHeldWakes(): void {
  for (const c of deliveryAct<WakeCatchUp[]>({ op: 'wsFlush' })) {
    const waiting = catchUpTimers.get(c.target);
    if (!waiting) continue;
    setCatchUpTimer(c.target, waiting.sender, 'clear');
    knockAgain(waiting.sender, c);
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
