/**
 * „Ich bin wach — schick jetzt": Rück-Weckruf an den Absender (Deckblatt 956).
 *
 * DAS PROBLEM. Eine Nachricht liegt IMMER beim Absender und fließt nur P2P (der
 * Server speichert nichts, eiserne Regel). Erreicht der Absender den Empfänger
 * nicht, legt er sie in seine Warteschlange und schickt einen inhaltsfreien
 * Weckruf. Bis hierher gut — aber der Weckruf weckt nur EINE Seite. Am gesperrten
 * Handy passiert dann regelmäßig Folgendes:
 *
 *   1. Der Empfänger bekommt den Weckruf. Android hat seine App längst beendet,
 *      also postet allein der native Dienst die Meldung — die Web-Schicht (und
 *      damit P2P) läuft gar nicht.
 *   2. Der Nutzer tippt die Meldung an, die App startet, verbindet sich.
 *   3. Genau jetzt schläft der ABSENDER. Seine App ist eingefroren oder beendet,
 *      also merkt sie nicht, dass die Gegenseite online ist, und schickt nichts.
 *
 * Ergebnis: die Meldung steht da, die Nachricht fehlt — sie kommt erst, wenn der
 * Absender zufällig wieder wach wird (Aras: „es kommt später erst irgendwann an").
 * Beide Seiten müssen im SELBEN Moment wach sein, und dafür sorgte nichts.
 *
 * DIE LÖSUNG. Der Weckruf trägt seit 956 zusätzlich die verschleierte Kennung des
 * Paar-Raums (`rn`/`rt`, gleiches Verfahren wie beim Anruf, 905a). Damit weiß das
 * geweckte Gerät, WER es erreichen will — der Push-Vermittler weiterhin nicht. Es
 * zieht die Leitung zu genau diesem Raum hoch UND weckt den Absender zurück
 * (`kind:'deliver'`). Dessen Hülle taut die Web-Schicht auf, sie sieht die
 * Gegenseite im Raum und schickt die wartende Nachricht los.
 *
 * SO SPARSAM WIE MÖGLICH. Ein Rück-Weckruf ist ein zusätzlicher Push und damit
 * eine zusätzliche Spur beim Push-Vermittler („diese beiden Geräte wieder"). Er
 * geht deshalb nur raus, wenn er wirklich gebraucht wird:
 *  • Bei einem LIVE eingetroffenen Weckruf warten wir erst kurz — kommt die
 *    Leitung von allein zustande (der Absender ist meist noch wach, er hat ja
 *    gerade gesendet), entfällt der Rück-Ruf ganz.
 *  • Nur bei einem NACHGEREICHTEN Weckruf (die App lief beim Eintreffen nicht,
 *    der Ruf ist also älter) geht er fast sofort raus — dort schläft der
 *    Absender mit hoher Wahrscheinlichkeit längst.
 *  • Stille Weck-Typen wecken nie zurück (siehe {@link shouldWakeBack}).
 *  • Pro Gegenüber gilt eine Sperrzeit.
 *
 * KEINE Endlos-Schleife: Auf einen `deliver`-Weckruf antwortet niemand mit einem
 * weiteren — er stößt nur die eigene Warteschlange an.
 *
 * EISERNE REGEL unberührt: Der Rück-Weckruf ist wieder nur ein inhaltsfreies
 * Wecksignal — kein Inhalt, kein Zwischenspeicher, nichts, was der Server sich
 * merken müsste. Die Nachricht selbst nimmt weiter ausschließlich den
 * verschlüsselten P2P-Weg.
 */

import { ownIdentityForRoom } from '@/app/lib/identities/haus-identity';
import { isBlocked } from '@/app/auth/contacts';
import { getSigningKey, loadIdentity } from '@/app/auth/identity';
import { getPeerIdFromRoomId } from '@/app/lib/app-helpers';
import { loadPersistedChats } from '@/app/lib/chats';
import { logDiag, shortId } from '@/app/lib/diagnostics';
import { allowedCallRooms } from '@/app/lib/native-call-gate';
import { recentCallRooms, resolveCallRoomToken } from '@/app/lib/signal/call-room-token';
import { MESSAGE_WAKEUP_THROTTLE_MS, sendWakeup } from '@/app/lib/signal/push-wakeup';

/** Routing-Metadaten eines eingegangenen Weckrufs — inhaltsfrei. */
export interface WakeupRouting {
  /** Weck-Typ (`message`, `file`, `calendar`, … bzw. `deliver` für den Rück-Ruf). */
  kind?: string;
  /** Paar-Raum im Klartext — nur auf dem Web-Push-Weg (Nutzlast dort verschlüsselt). */
  room?: string;
  /** Verschleierte Paar-Raum-Kennung (Nonce) — der Weg über den Google-Push. */
  rn?: string;
  /** Verschleierte Paar-Raum-Kennung (Prüfwert). */
  rt?: string;
  /**
   * Nachgereicht aus dem Speicher der Hülle statt live eingetroffen — die
   * Web-Schicht lief beim Eintreffen nicht (App beendet oder Hintergrund-WebView
   * verworfen). Der Ruf ist dann schon eine Weile alt und der Absender mit hoher
   * Wahrscheinlichkeit längst wieder eingeschlafen.
   */
  replayed?: boolean;
}

/** Ist das der Rück-Weckruf „ich bin wach"? */
export function isDeliveryWake(routing: WakeupRouting | undefined): boolean { // test seam (2943l)
  return routing?.kind === 'deliver';
}

/**
 * Weck-Typen, die KEINEN Rück-Weckruf auslösen:
 *
 *  • `deliver` — sonst würfen sich zwei Geräte den Ruf endlos hin und her.
 *  • `revoke`  — der Rückzug einer Freigabe ist bewusst STILL (das Gerät zeigt
 *    dafür keine Meldung). Würde er zurückwecken, hätte jeder Kontakt eine
 *    lautlose Sonde „bist du gerade wach?" in der Hand: hinschicken, auf den
 *    Rück-Ruf warten, fertig — und das Gegenüber merkt nichts davon. Bei den
 *    sichtbaren Typen fällt so ein Versuch sofort auf, weil eine Meldung
 *    erscheint.
 *  • `sync`    — der Abgleich zwischen den EIGENEN Geräten läuft über einen
 *    eigenen Weg ohne Paar-Raum-Kennung; hier käme ohnehin nie einer an.
 *  • `seen`    — dasselbe: „auf einem eigenen Gerät gelesen" (3495j).
 */
export function shouldWakeBack(routing: WakeupRouting | undefined): boolean {
  const kind = routing?.kind;
  return kind !== 'deliver' && kind !== 'revoke' && kind !== 'sync' && kind !== 'seen';
}

/**
 * Die Räume, gegen die sich ein Weckruf auflösen lässt: alle Paar-Räume der
 * eigenen Kontakte (inkl. ihrer BELEGTEN Zusatz-Geräte) und die Räume offener
 * Unterhaltungen, dazu die gerade aktiven Anruf-Räume. OHNE blockierte —
 * `allowedCallRooms` lässt sie bewusst weg, und die Unterhaltung bleibt beim
 * Blockieren stehen, also käme der Raum sonst durch die Hintertür zurück. Ein
 * Blockierter, der einen Rück-Weckruf bekäme, wüsste damit „das Gerät ist wach
 * und kennt mich noch" — genau davor schützt das Blockieren.
 *
 * DIESE LISTE IST NICHT NUR EINE LESE-FRAGE, UND DAS WAR DER FEHLER BIS 1650.
 * Ihr Ergebnis geht durch {@link resolveWakeupRoom} in `requestDeliveryFrom`
 * (`use-p2p-handlers`) und von dort in {@link sendWakeup} — es entscheidet also,
 * WEM dieses Gerät antwortet. Bis 1650 speiste sich `allowedCallRooms` aus der
 * rohen Geräte-Liste der Kontakte: schrieb ein Kontakt die Kennung eines
 * Unbeteiligten in seine eigene Liste, wuchs diese Liste von 1 auf 2, der Weckruf
 * des Unbeteiligten wurde angenommen statt abgewiesen, und der Rück-Weckruf kam
 * bei ihm an — gefahren vom Tester (1650e, echter Signaling-Server, echte
 * Nutzlast; ohne die Behauptung kam nichts an). Der Satz kommt seit 1650 aus
 * `resolveCallTargets`; der Riegel dafür sitzt in {@link native-call-gate}.
 *
 * Der Absender kann sich seinen Raum dabei nicht selbst aussuchen: der Server
 * leitet ihn aus den signatur-gebundenen Kennungen ab (`pairRoom`), ein
 * mitgeschickter Raum wird ignoriert und eine fremde Identität mit 403 abgewiesen
 * (ebenfalls 1650e). Ein Weckruf auf den Raum ICH↔X kann darum nur von X kommen.
 *
 * Rein lokal — nichts davon verlässt das Gerät.
 */
function candidateRooms(myDeviceId: string): string[] {
  const rooms = new Set<string>();
  const add = (roomId: string | undefined) => {
    if (!roomId || !roomId.includes(':')) return;
    // 3301 (H4e): the peer from the own identity on this side of the room —
    // a profile's room counts with the profile's id, not the page's.
    const peerId = getPeerIdFromRoomId(roomId, ownIdentityForRoom(roomId)?.deviceId ?? myDeviceId);
    if (peerId && isBlocked(peerId)) return;
    rooms.add(roomId);
  };
  for (const roomId of allowedCallRooms()) add(roomId);
  for (const chat of loadPersistedChats()) add(chat.roomId);
  for (const roomId of recentCallRooms()) add(roomId);
  return [...rooms];
}

// Schon behandelte Weckrufe (Kennung `rn` — pro Push frisch gewürfelt, also
// einmalig). Die Hülle hebt einen nicht zugestellten Weckruf auf und reicht ihn
// mehrfach nach (der erste Abruf läuft vor dem Mount der Hörer, siehe
// PendingWakeStore) — diese Liste macht die Mehrfach-Zustellung folgenlos.
const handledWakeNonces = new Set<string>();
// 3536h: the copies come in two bursts half a second apart (#106: n=7 twice,
// 16:30:20 and 16:30:21). The set above is filled only once a copy RESOLVED; on
// a slow start the second burst arrived while the first was still resolving and
// resolved every wake again. A copy whose nonce is being resolved waits for that
// one and then counts as handled — its room comes back once, not twice.
const resolvingWakeNonces = new Map<string, Promise<string>>();

/**
 * Den Paar-Raum eines Weckrufs bestimmen: entweder er steht im Klartext da
 * (Web-Push) oder er wird aus der verschleierten Kennung nachgerechnet. In BEIDEN
 * Fällen muss es ein Raum sein, den dieses Gerät kennt und der nicht zu einem
 * Blockierten gehört — der Klartext-Weg darf die Prüfung nicht umgehen, die der
 * verschleierte Weg von Natur aus hat.
 *
 * Leerer String = gehört zu niemandem, den wir kennen (dann ist auch nichts
 * anzustoßen), oder dieser Ruf wurde hier schon behandelt.
 */
export async function resolveWakeupRoom(routing: WakeupRouting | undefined): Promise<string> {
  if (!routing) return '';
  const me = loadIdentity();
  if (!me?.deviceId) return '';
  const nonce = routing.rn;
  if (nonce && handledWakeNonces.has(nonce)) return '';
  const running = nonce ? resolvingWakeNonces.get(nonce) : undefined;
  if (running) {
    // Resolved → the first copy handles it. Failed → this copy tries anew.
    return (await running) ? '' : resolveWakeupRoom(routing);
  }
  if (!nonce) return resolveOnce(routing, me.deviceId);
  // Dropped before any waiter goes on, so a waiter after a failure starts fresh.
  const run = resolveOnce(routing, me.deviceId).finally(() => resolvingWakeNonces.delete(nonce));
  resolvingWakeNonces.set(nonce, run);
  return run;
}

async function resolveOnce(routing: WakeupRouting, myDeviceId: string): Promise<string> {
  const nonce = routing.rn;
  let room = '';
  try {
    const candidates = candidateRooms(myDeviceId);
    if (routing.room) {
      room = candidates.includes(routing.room) ? routing.room : '';
    } else if (routing.rn && routing.rt) {
      room = (await resolveCallRoomToken(routing.rn, routing.rt, candidates)) ?? '';
    }
  } catch {
    return '';
  }
  // Erst bei ERFOLG abhaken. Scheitert das Auflösen (Kontakte beim Start noch
  // nicht geladen, Krypto-Fehler), muss ein nachgereichter Ruf beim nächsten
  // Anlauf erneut greifen können — sonst wäre er endgültig tot, obwohl der
  // Nachhol-Speicher genau dafür gebaut ist.
  if (room && nonce) {
    handledWakeNonces.add(nonce);
    // Die Liste bleibt klein: die Hülle hebt höchstens eine Handvoll Rufe auf.
    if (handledWakeNonces.size > 64) {
      for (const old of handledWakeNonces) {
        handledWakeNonces.delete(old);
        if (handledWakeNonces.size <= 32) break;
      }
    }
  }
  return room;
}

// Sperrzeit je Gegenüber. Großzügiger als die 20 s der normalen Weckruf-Drossel:
// Ein Rück-Ruf taut die Gegenseite für 45 s auf — in dieser Zeit bringt ein
// zweiter nichts und würde nur das Server-Budget (5 Weckrufe/Minute) verbrennen,
// das für die echten Weckrufe gebraucht wird.
const DELIVERY_WAKE_THROTTLE_MS = 60_000;
const lastDeliveryWakeByPeer = new Map<string, number>();

/**
 * Wie lange wir einem LIVE eingetroffenen Weckruf Zeit geben, die Leitung von
 * allein aufzubauen, bevor wir zurückwecken. Der Absender hat gerade gesendet,
 * ist also meist noch wach — dann kommt P2P in dieser Spanne zustande und der
 * zusätzliche Push entfällt komplett.
 *
 * Bemessen an den ECHTEN Aufbauzeiten des Chat-Kanals, nachgerechnet aus zwei
 * Geräte-Mitschnitten: „connecting → Kanal offen" lag bei 0,2 s in der Mitte und
 * 1,8 s im langsamsten von 36 Fällen; „Leitung offen → Kanal offen" bei 0,6–0,8 s
 * in der Mitte, 18 von 20 unter 5 s. Die Frist liegt also rund das Dreifache über
 * dem Normalfall — großzügig genug, dass ein zäher Aufbau sie nicht sprengt, und
 * kurz genug, dass niemand lange vor einem leeren Chat sitzt.
 *
 * (Vorher stand hier als Begründung „ICE 1–5 s aus der Anruf-Diagnose" — das war
 * die Anruf-Strecke, nicht dieser Kanal. Die Zahl bleibt, die Herleitung stimmt
 * jetzt.)
 */
const LIVE_WAKE_GRACE_MS = 5_000;

/**
 * Dasselbe für einen NACHGEREICHTEN Weckruf — nur kurz. Der Ruf ist schon älter,
 * der Absender schläft mit hoher Wahrscheinlichkeit; lange zu warten hieße nur,
 * den Nutzer länger vor einen leeren Chat zu setzen. Die kurze Spanne fängt
 * trotzdem den Fall ab, dass die Leitung beim Start ohnehin sofort steht.
 */
const REPLAYED_WAKE_GRACE_MS = 800;

/** Wartezeit vor dem Rück-Weckruf für diesen Weckruf. */
export function wakeBackGraceMs(routing: WakeupRouting | undefined): number {
  return routing?.replayed ? REPLAYED_WAKE_GRACE_MS : LIVE_WAKE_GRACE_MS;
}

/**
 * A REFUSED wake-back counts as not having happened, and it is repeated (1897,
 * **P16**).
 *
 * The wake-back falls under the same server limit as every other wakeup: 5 per
 * minute and sender address, across all kinds. Measured at the real signaling
 * server (1890d): a woken device wanting to wake 40 different senders back got
 * 5 accepted and 35 refused with 429 — and those 35 were swallowed. The answer
 * was thrown away and the 60 s block below stayed standing, so the frozen
 * sender stayed frozen and his message stayed lying, even when the minute
 * window had room again seconds later.
 *
 * The pace of the repetition is the server's own: it lets 5 through per 60 s
 * sliding window, which is one per 12 s. At 12,5 s spacing exactly 4 earlier
 * calls sit in the window, so the fifth slot is always free. Firing all 35
 * again at once would only produce 35 more 429s.
 */
const WAKE_BACK_RETRY_SPACING_MS = 12_500;

/**
 * And per counterpart not faster than the GENERAL wakeup throttle one layer
 * down ({@link MESSAGE_WAKEUP_THROTTLE_MS}, 20 s per target across all kinds).
 * After a 429 that one deliberately keeps its slot, so a retry below this span
 * would not reach the server at all — it would come back as `gedrosselt` and
 * spend an attempt on our own brake.
 */
const WAKE_BACK_PEER_RETRY_MS = MESSAGE_WAKEUP_THROTTLE_MS + 500;

/**
 * Where the trying ends — and it ends without anything disappearing (**P16**).
 *
 * Nothing is thrown away at that point, because nothing of the message was ever
 * here: it lies with the SENDER and goes out by itself as soon as his app is
 * awake again. What ends is only our nudging, and the diagnostics say so.
 *
 * The two numbers are measured against the case that made this: 40 counterparts
 * at 12,5 s spacing are one full round in 8,5 minutes, and at that pace nearly
 * every call goes through on its first or second attempt. Whoever is still
 * being refused after six attempts over a quarter of an hour is not being
 * refused by the minute window.
 */
const MAX_WAKE_BACK_ATTEMPTS = 6;
const WAKE_BACK_DEADLINE_MS = 15 * 60_000;

/**
 * How long an attempt may stay outstanding before the queue goes on without it
 * (1897e).
 *
 * Everything that takes an entry out of the queue again — the repetition, the
 * cap, the deadline, the give-up line — used to hang off the answer to one
 * single call, and that call had no deadline. A `fetch` that is ACCEPTED and
 * never answered therefore froze its counterpart in the queue for the rest of
 * the app's life, and `requestDeliveryFrom` refused every later wake-back for
 * him with not one word in the diagnostics — measured against a never-answering
 * socket: one call at 0,9 s, then nothing at 65,9 s and 130,9 s, although the
 * 60 s block had long expired.
 *
 * Two things hold against that now, and they are deliberately not one thing:
 * `WAKEUP_FETCH_TIMEOUT_MS` (`push-wakeup.ts`, 15 s) makes the CALL end, and
 * this span makes the QUEUE end it even if the call does not. The second is what carries
 * the promise of the card — the trying ends and says so — without borrowing it
 * from a foreign module. It sits above the fetch deadline, so in the normal
 * case the answer wins and this span is never reached.
 */
const WAKE_BACK_ANSWER_GRACE_MS = 30_000;

/** A wake-back that has not arrived yet — it is repeated from here. */
interface PendingWakeBack {
  roomId: string;
  /** Sends already made (the first attempt counts). It is the attempt number. */
  attempts: number;
  /**
   * The highest attempt whose answer has been read. Below {@link attempts} it
   * means: the call before this one never answered — that is worth a line, and
   * it is what tells a late answer apart from the one being waited for.
   */
  answered: number;
  /** When the first attempt went out — the deadline runs from there. */
  firstAt: number;
  /**
   * Not before this moment. While an attempt is in flight it stands at
   * {@link WAKE_BACK_ANSWER_GRACE_MS} ahead, so an answer that never comes does
   * not park the entry here for good.
   */
  earliestAt: number;
  alreadyReached?: () => boolean;
}

// Keyed by counterpart; the insertion order IS the queue order. A refused call
// goes to the back before it is repeated, so nobody in front of it starves.
const pendingWakeBacks = new Map<string, PendingWakeBack>();
let wakeBackDrainTimer: ReturnType<typeof setTimeout> | null = null;
let lastWakeBackSentAt = 0;
let retrySpacingMs = WAKE_BACK_RETRY_SPACING_MS;
let peerRetryMs = WAKE_BACK_PEER_RETRY_MS;
let throttleMs = DELIVERY_WAKE_THROTTLE_MS;
let answerGraceMs = WAKE_BACK_ANSWER_GRACE_MS;
// When the timer that is running is due. A later one must give way to an
// earlier one, otherwise an answer that arrives while everything is in flight
// would wait out the whole answer grace before its repetition goes out.
let wakeBackDrainAt = 0;

/** Did the call really reach the server? Only then did it happen at all. */
function wakeBackArrived(result: string): boolean {
  const status = Number(result);
  return Number.isFinite(status) && status >= 200 && status < 300;
}

/**
 * Is another attempt worth anything? 429 (the minute window is full),
 * `gedrosselt` (our own brake) and a network error all pass with time. A 400 or
 * a 403 does not: the same bytes would be refused the same way, and a retry
 * would only spend the budget the real wakeups need.
 */
function wakeBackWorthRetrying(result: string): boolean {
  if (result === 'gedrosselt' || result === 'Netzfehler') return true;
  const status = Number(result);
  if (!Number.isFinite(status)) return false;
  return status === 429 || status >= 500;
}

/**
 * Is this counterpart out of tries? Asked at TWO places on purpose, and they
 * are not the same moment: {@link noteWakeBackResult} ends it the instant a
 * refusal comes in, so the give-up line stands where the refusal stands —
 * {@link sendWakeBack} asks again before every send, because an attempt that
 * never answers never reaches the first place at all (1897e). One predicate for
 * both, so the two can never drift into two different caps.
 */
function wakeBackExhausted(entry: PendingWakeBack, now: number): boolean {
  return entry.attempts >= MAX_WAKE_BACK_ATTEMPTS
    || now - entry.firstAt >= WAKE_BACK_DEADLINE_MS;
}

/** Put the next due repetition on the clock — at most one timer at a time. */
function scheduleWakeBackDrain(): void {
  let earliest = Number.POSITIVE_INFINITY;
  for (const entry of pendingWakeBacks.values()) {
    if (entry.earliestAt < earliest) earliest = entry.earliestAt;
  }
  // The queue is empty — the next wake-back puts the clock on again.
  if (!Number.isFinite(earliest)) return;
  const at = Math.max(earliest, lastWakeBackSentAt + retrySpacingMs);
  if (wakeBackDrainTimer) {
    // A timer that is already due earlier covers this; one due later does not.
    if (at >= wakeBackDrainAt) return;
    clearTimeout(wakeBackDrainTimer);
  }
  wakeBackDrainAt = at;
  wakeBackDrainTimer = setTimeout(drainWakeBacks, Math.max(0, at - Date.now()));
}

/** Exactly ONE repetition per tick — that is what the pace is for. */
function drainWakeBacks(): void {
  wakeBackDrainTimer = null;
  const now = Date.now();
  for (const [peerId, entry] of pendingWakeBacks) {
    if (entry.earliestAt > now) continue;
    // To the back of the queue before sending: whatever the answer is, the
    // others behind it get their turn first.
    pendingWakeBacks.delete(peerId);
    pendingWakeBacks.set(peerId, entry);
    sendWakeBack(peerId, entry);
    break;
  }
  scheduleWakeBackDrain();
}

/** One attempt at the wake-back — and reading what the server answered. */
function sendWakeBack(peerId: string, entry: PendingWakeBack): void {
  // A stale timer from before a reset must not fire.
  if (pendingWakeBacks.get(peerId) !== entry) return;
  // In flight — but only for as long as an answer may reasonably take. Whoever
  // parks it here without an end hands the whole queue to one hanging call.
  entry.earliestAt = Date.now() + answerGraceMs;
  const me = loadIdentity();
  if (!me?.deviceId) {
    dropWakeBack(peerId, entry, 'keine Kennung');
    return;
  }
  if (entry.alreadyReached?.()) {
    // The line stands — the send is on its way anyway, and one push less is one
    // trace less at the push broker. The block is released, so a later genuine
    // need does not hang on a call that was never sent.
    pendingWakeBacks.delete(peerId);
    lastDeliveryWakeByPeer.delete(peerId);
    logDiag('push', 'Rück-Weckruf entfällt (Leitung steht)', `room=${shortId(entry.roomId)}`);
    scheduleWakeBackDrain();
    return;
  }
  const before = Date.now();
  if (entry.attempts > 0 && wakeBackExhausted(entry, before)) {
    // Reached only where no refusal ever came in — an answer would have ended
    // it one layer up. So the reason is the silence itself, or the deadline.
    dropWakeBack(peerId, entry, entry.attempts > entry.answered ? 'ohne Antwort' : 'Frist');
    return;
  }
  if (entry.attempts > entry.answered) {
    // The call before this one never answered. Say so, rather than let it look
    // like an ordinary repetition — this is the state that used to be silent.
    logDiag('push', 'Rück-Weckruf ohne Antwort',
      `room=${shortId(entry.roomId)} versuch=${entry.attempts}`);
    entry.answered = entry.attempts;
  }
  entry.attempts += 1;
  const attempt = entry.attempts;
  const now = Date.now();
  if (attempt === 1) entry.firstAt = now;
  lastWakeBackSentAt = now;
  logDiag('push', 'Rück-Weckruf (ich bin wach)', `room=${shortId(entry.roomId)} versuch=${attempt}`);
  let call: Promise<string>;
  try {
    call = sendWakeup(me.deviceId, getSigningKey(me), peerId, me.publicKeyJwk, 'deliver');
  } catch {
    // Signing failed — same case as a network error: it did not happen.
    noteWakeBackResult(peerId, entry, 'Netzfehler', attempt);
    return;
  }
  void call
    .then((result) => noteWakeBackResult(peerId, entry, result, attempt))
    .catch(() => noteWakeBackResult(peerId, entry, 'Netzfehler', attempt));
  // The clock has to run from HERE, not only from the answer — that was the
  // whole of 1897e: an answer that never comes scheduled nothing, so nothing
  // ever looked at this entry again.
  scheduleWakeBackDrain();
}

/** The answer of the server decides whether this counts as sent (1897). */
function noteWakeBackResult(
  peerId: string, entry: PendingWakeBack, result: string, attempt: number,
): void {
  if (pendingWakeBacks.get(peerId) !== entry) return;
  // An answer to an attempt the queue has already given up on says nothing
  // about the one that is running now.
  if (attempt !== entry.attempts) return;
  entry.answered = attempt;
  const now = Date.now();
  if (wakeBackArrived(result)) {
    pendingWakeBacks.delete(peerId);
    // A real call went out — only now does the 60 s block earn its keep.
    lastDeliveryWakeByPeer.set(peerId, now);
    scheduleWakeBackDrain();
    return;
  }
  // Nothing went out. What keeps a second wake-back away until this one is
  // settled is the QUEUE ENTRY, not the block — so the block is left to the two
  // exits below, which are the only moments at which it can still say anything.
  if (!wakeBackWorthRetrying(result) || wakeBackExhausted(entry, now)) {
    dropWakeBack(peerId, entry, result);
    return;
  }
  entry.earliestAt = now + peerRetryMs;
  logDiag('push', 'Rück-Weckruf abgewiesen, wird wiederholt',
    `room=${shortId(entry.roomId)} ergebnis=${result} versuch=${entry.attempts}`);
  scheduleWakeBackDrain();
}

/**
 * The trying ends here — and the send stays lying (**P16**). There is nothing
 * to throw away: the message lies with the SENDER, untouched, and goes out as
 * soon as his app is awake again. The diagnostics carry the end, so it does not
 * happen silently.
 */
function dropWakeBack(peerId: string, entry: PendingWakeBack, result: string): void {
  pendingWakeBacks.delete(peerId);
  // No call went out, so the block blocks nothing — it must not be what a later
  // genuine need hangs on.
  lastDeliveryWakeByPeer.delete(peerId);
  logDiag('push', 'Rück-Weckruf aufgegeben',
    `room=${shortId(entry.roomId)} ergebnis=${result} versuche=${entry.attempts}`);
  scheduleWakeBackDrain();
}

/**
 * Wake the counterpart of this room back, so that he sends his waiting delivery
 * while WE are online.
 *
 * @param opts.delayMs        How long to wait before the call goes out (see {@link wakeBackGraceMs}).
 * @param opts.alreadyReached Asked shortly before every send: does the line
 *   stand by now? Then the call is dropped — the delivery is on its way anyway,
 *   and one push less is one trace less at the push broker.
 *
 * Throttled per counterpart. NOT best-effort any more in the sense of „fire and
 * forget": what the server refuses counts as not having happened and is
 * repeated (1897, **P16**) — see {@link WAKE_BACK_RETRY_SPACING_MS}.
 */
export function requestDeliveryFrom(
  roomId: string,
  opts?: { delayMs?: number; alreadyReached?: () => boolean },
): void {
  if (!roomId || !roomId.includes(':')) return;
  const me = loadIdentity();
  if (!me?.deviceId) return;
  const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
  // Ein Raum mit sich selbst (Selbst-Test) hat keinen Gegenüber.
  if (!peerId || peerId === me.deviceId) return;
  // Blockierte nie wecken. Der Raum sollte hier gar nicht ankommen
  // (candidateRooms filtert), aber der Riegel gehört an die Stelle, die sendet.
  if (isBlocked(peerId)) return;
  // Already in the queue: a refused call for exactly this counterpart is being
  // repeated. A second one beside it would burn the minute budget that the
  // repetition needs.
  if (pendingWakeBacks.has(peerId)) return;
  const now = Date.now();
  const last = lastDeliveryWakeByPeer.get(peerId) ?? 0;
  if (now - last < throttleMs) return;
  // Platz SOFORT belegen, nicht erst beim Senden: sonst planen mehrere Weckrufe
  // desselben Schwungs (Geräte-Fan-out) parallel je einen Rück-Ruf ein.
  lastDeliveryWakeByPeer.set(peerId, now);

  const entry: PendingWakeBack = {
    roomId,
    attempts: 0,
    answered: 0,
    firstAt: now,
    // The grace period before the first send counts against the answer grace as
    // well — sendWakeBack sets it properly the moment the call really goes out.
    earliestAt: now + (opts?.delayMs ?? 0) + answerGraceMs,
    alreadyReached: opts?.alreadyReached,
  };
  pendingWakeBacks.set(peerId, entry);

  const delay = opts?.delayMs ?? 0;
  if (delay > 0) setTimeout(() => sendWakeBack(peerId, entry), delay);
  else sendWakeBack(peerId, entry);
}

/** Nur für Tests: Sperrzeiten, Entdopplung und Wiederhol-Schlange zurücksetzen. */
export function resetDeliveryWakeStateForTests(): void {
  lastDeliveryWakeByPeer.clear();
  handledWakeNonces.clear();
  pendingWakeBacks.clear();
  if (wakeBackDrainTimer) clearTimeout(wakeBackDrainTimer);
  wakeBackDrainTimer = null;
  lastWakeBackSentAt = 0;
  retrySpacingMs = WAKE_BACK_RETRY_SPACING_MS;
  peerRetryMs = WAKE_BACK_PEER_RETRY_MS;
  throttleMs = DELIVERY_WAKE_THROTTLE_MS;
  answerGraceMs = WAKE_BACK_ANSWER_GRACE_MS;
  wakeBackDrainAt = 0;
}

/**
 * Tests only: shorten the pace of the repetition.
 *
 * Without this a smoke test would have to sit out 12,5 s per repetition, 20,5 s
 * per counterpart, 60 s per block and 30 s per unanswered call — a test that
 * long is a test nobody runs, and then the repetition would be unmeasured. The
 * production values stand in {@link WAKE_BACK_RETRY_SPACING_MS},
 * {@link WAKE_BACK_PEER_RETRY_MS}, {@link DELIVERY_WAKE_THROTTLE_MS} and
 * {@link WAKE_BACK_ANSWER_GRACE_MS}; {@link resetDeliveryWakeStateForTests}
 * puts all four back.
 */
export function setWakeBackPaceForTests(
  spacing: number, perPeer: number, block?: number, answerGrace?: number,
): void {
  retrySpacingMs = spacing;
  peerRetryMs = perPeer;
  if (block !== undefined) throttleMs = block;
  if (answerGrace !== undefined) answerGraceMs = answerGrace;
}
