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
 *
 * 4454aw: which wake-up asks for a wake-back, which room it names, and the
 * wake-back's whole pacing — one entry per peer, the block, the answer grace,
 * retries and their spacing, giving up, the drain timer, the nonces answered
 * once — are the core's (card 0 part `delivery`, `transport::delivery::wake_back`,
 * card 0 0.134.8; the reasons for every number stand there). Here the rooms
 * and blocks are read, the token is checked, the wake-up is sent, the „line
 * already stands" check is called, the timers run and the lines are written.
 */

import { ownIdentityForRoom } from '@/app/lib/identities/haus-identity';
import { isBlocked } from '@/app/auth/contacts';
import { getSigningKey, loadIdentity } from '@/app/auth/identity';
import { loadPersistedChats } from '@/app/lib/chats';
import { logDiag, shortId } from '@/app/lib/diagnostics';
import { allowedCallRooms } from '@/app/lib/native-call-gate';
import { recentCallRooms, resolveCallRoomToken } from '@/app/lib/signal/call-room-token';
import { sendWakeup } from '@/app/lib/signal/push-wakeup';
import { deliveryAct, deliveryAsk } from '@/app/lib/core/delivery-core';
import { wakeBackPeer, wakeNonceStep, wakeRoomPeer, wakeWay } from '@/app/lib/delivery-door-wake-rules';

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

type Routing = WakeupRouting | undefined;

function routingRule(routing: Routing): { wakeBack: boolean; delivery: boolean; graceMs: number } {
  const kind = routing?.kind;
  return deliveryAsk({ q: 'wakeRouting', kind: typeof kind === 'string' ? kind : null, replayed: Boolean(routing?.replayed) });
}

/** Ist das der Rück-Weckruf „ich bin wach"? */
export function isDeliveryWake(routing: Routing): boolean { // test seam (2943l)
  return routingRule(routing).delivery;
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
export function shouldWakeBack(routing: Routing): boolean {
  return routingRule(routing).wakeBack;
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
function candidateRooms(myDeviceId: string, named?: string): { candidates: string[]; room: string } {
  const rooms: Array<{ room: string | null; blocked: boolean }> = [];
  const add = (roomId: string | undefined) => {
    if (typeof roomId !== 'string') { rooms.push({ room: null, blocked: false }); return; }
    // 3301 (H4e): the peer from the own identity on this side of the room —
    // a profile's room counts with the profile's id, not the page's.
    // 5987f: which room has a peer at all is the core's (a pair room only).
    const peerId = wakeRoomPeer(roomId, ownIdentityForRoom(roomId)?.deviceId ?? myDeviceId);
    rooms.push({ room: roomId, blocked: Boolean(peerId && isBlocked(peerId)) });
  };
  for (const roomId of allowedCallRooms()) add(roomId);
  for (const chat of loadPersistedChats()) add(chat.roomId);
  for (const roomId of recentCallRooms()) add(roomId);
  return deliveryAsk({ q: 'wakeCandidates', rooms, named: named ?? null });
}

// Schon behandelte Weckrufe (Kennung `rn` — pro Push frisch gewürfelt, also
// einmalig). Die Hülle hebt einen nicht zugestellten Weckruf auf und reicht ihn
// mehrfach nach (der erste Abruf läuft vor dem Mount der Hörer, siehe
// PendingWakeStore) — diese Liste macht die Mehrfach-Zustellung folgenlos. Sie
// führt der Kern (`wbNonce` / `wbNonceDone`, die neuesten 64).
// 3536h: the copies come in two bursts half a second apart (#106: n=7 twice,
// 16:30:20 and 16:30:21). The core's list is filled only once a copy RESOLVED; on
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
export async function resolveWakeupRoom(routing: Routing): Promise<string> {
  if (!routing) return '';
  const me = loadIdentity();
  if (!me?.deviceId) return '';
  const nonce = routing.rn;
  // 5987f: what a copy does at the door is the core's (`wakeNonceStep`).
  const seen = !!nonce && deliveryAct<boolean>({ op: 'wbNonce', nonce });
  const running = nonce ? resolvingWakeNonces.get(nonce) : undefined;
  const step = wakeNonceStep(nonce, seen, !!running);
  if (step === 'handled') return '';
  if (step === 'wait') {
    return wakeNonceStep(nonce, seen, true, await running!) === 'handled' ? '' : resolveWakeupRoom(routing);
  }
  if (step === 'plain' || !nonce) return resolveOnce(routing, me.deviceId);
  const run = resolveOnce(routing, me.deviceId).finally(() => resolvingWakeNonces.delete(nonce));
  resolvingWakeNonces.set(nonce, run);
  return run;
}

async function resolveOnce(routing: WakeupRouting, myDeviceId: string): Promise<string> {
  const nonce = routing.rn;
  let room = '';
  try {
    const { candidates, room: named } = candidateRooms(myDeviceId, routing.room);
    // 5987f: how the wake-up names its room is the core's (`wakeWay`).
    const way = wakeWay(routing);
    if (way === 'named') {
      room = named;
    } else if (way === 'token') {
      room = (await resolveCallRoomToken(routing.rn!, routing.rt!, candidates)) ?? '';
    }
  } catch {
    return '';
  }
  if (room && nonce) deliveryAct({ op: 'wbNonceDone', nonce });
  return room;
}

/** Wartezeit vor dem Rück-Weckruf für diesen Weckruf. */
export function wakeBackGraceMs(routing: Routing): number {
  return routingRule(routing).graceMs;
}

/** The checks „does the line stand already?" per waiting entry (by the core's entry id). */
const reachedChecks = new Map<number, () => boolean>();
/** The one drain timer — armed where the core says. */
let wakeBackDrainTimer: ReturnType<typeof setTimeout> | null = null;

type Arm = { at: number; ms: number } | null;

function armDrain(arm: Arm | undefined): void {
  if (!arm) return;
  if (wakeBackDrainTimer) clearTimeout(wakeBackDrainTimer);
  wakeBackDrainTimer = setTimeout(drainWakeBacks, arm.ms);
}

function drainWakeBacks(): void {
  wakeBackDrainTimer = null;
  const due = deliveryAct<{ peer?: string; id?: number; arm?: Arm }>({ op: 'wbDrain', now: Date.now() });
  if (due.peer === undefined || due.id === undefined) { armDrain(due.arm); return; }
  sendWakeBack(due.peer, due.id);
  armDrain(deliveryAct<{ arm: Arm }>({ op: 'wbArm', now: Date.now() }).arm);
}

function sendWakeBack(peerId: string, id: number): void {
  const me = loadIdentity();
  const check = reachedChecks.get(id);
  const step = deliveryAct<{ do: string; room?: string; why?: string; attempts?: number; attempt?: number; unanswered?: number | null; arm?: Arm }>({
    op: 'wbSend', peer: peerId, id, now: Date.now(), me: Boolean(me?.deviceId), reached: check ? check() : false,
  });
  if (step.do === 'none') return;
  const room = step.room ?? '';
  if (step.do === 'drop') {
    reachedChecks.delete(id);
    logDiag('push', 'Rück-Weckruf aufgegeben', `room=${shortId(room)} ergebnis=${step.why} versuche=${step.attempts}`);
    armDrain(step.arm);
    return;
  }
  if (step.do === 'reached') {
    reachedChecks.delete(id);
    logDiag('push', 'Rück-Weckruf entfällt (Leitung steht)', `room=${shortId(room)}`);
    armDrain(step.arm);
    return;
  }
  if (step.unanswered !== null && step.unanswered !== undefined) {
    logDiag('push', 'Rück-Weckruf ohne Antwort', `room=${shortId(room)} versuch=${step.unanswered}`);
  }
  const attempt = step.attempt ?? 0;
  logDiag('push', 'Rück-Weckruf (ich bin wach)', `room=${shortId(room)} versuch=${attempt}`);
  let call: Promise<string>;
  try {
    call = sendWakeup(me!.deviceId, getSigningKey(me!), peerId, me!.publicKeyJwk, 'deliver');
  } catch {
    noteWakeBackResult(peerId, id, 'Netzfehler', attempt);
    return;
  }
  void call
    .then((result) => noteWakeBackResult(peerId, id, result, attempt))
    .catch(() => noteWakeBackResult(peerId, id, 'Netzfehler', attempt));
  armDrain(deliveryAct<{ arm: Arm }>({ op: 'wbArm', now: Date.now() }).arm);
}

function noteWakeBackResult(peerId: string, id: number, result: string, attempt: number): void {
  const step = deliveryAct<{ do: string; room?: string; attempts?: number; arm?: Arm }>({
    op: 'wbResult', peer: peerId, id, attempt, result, now: Date.now(),
  });
  if (step.do === 'none') return;
  if (step.do === 'drop') {
    reachedChecks.delete(id);
    logDiag('push', 'Rück-Weckruf aufgegeben', `room=${shortId(step.room ?? '')} ergebnis=${result} versuche=${step.attempts}`);
  } else if (step.do === 'retry') {
    logDiag('push', 'Rück-Weckruf abgewiesen, wird wiederholt',
      `room=${shortId(step.room ?? '')} ergebnis=${result} versuch=${step.attempts}`);
  } else {
    reachedChecks.delete(id);
  }
  armDrain(step.arm);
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
  const me = loadIdentity();
  if (!me?.deviceId) return;
  // 5987f: a pair room only, never myself — the core's (`wakePeerOf`).
  const peerId = wakeBackPeer(roomId, me.deviceId);
  if (!peerId) return;
  const go = deliveryAct<{ go: string; id?: number; ms?: number }>({
    op: 'wbRequest', peer: peerId, room: roomId, blocked: isBlocked(peerId), now: Date.now(), delayMs: opts?.delayMs ?? 0,
  });
  if (go.go === 'none' || go.id === undefined) return;
  const id = go.id;
  if (opts?.alreadyReached) reachedChecks.set(id, opts.alreadyReached);
  if (go.go === 'later') setTimeout(() => sendWakeBack(peerId, id), go.ms);
  else sendWakeBack(peerId, id);
}

/** Nur für Tests: Sperrzeiten, Entdopplung und Wiederhol-Schlange zurücksetzen. */
export function resetDeliveryWakeStateForTests(): void {
  deliveryAct({ op: 'wbReset' });
  reachedChecks.clear();
  if (wakeBackDrainTimer) clearTimeout(wakeBackDrainTimer);
  wakeBackDrainTimer = null;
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
  deliveryAct({ op: 'wbPace', spacing, perPeer, block: block ?? null, grace: answerGrace ?? null });
}
