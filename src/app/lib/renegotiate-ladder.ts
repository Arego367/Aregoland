/**
 * 896 — Takt der Wiederbelebungs-Treppe für die WebRTC-Schicht.
 *
 * Reine Rechenlogik, absichtlich OHNE WebRTC/Timer/DOM: sie beantwortet nur
 * „wie lange bis zum nächsten Versuch?" und „was kommt nach diesem Versuch?".
 * Der P2PManager (`scheduleRenegotiate`/`armRenegotiateCleanup`) hängt die
 * Timer daran. Ausgelagert, weil genau hier die Zusicherung sitzt, die auf
 * echten Geräten brach — und die sich so in Millisekunden nachprüfen lässt
 * statt nur in einem Browser-Test mit Minuten-Wartezeiten (der Smoke dazu fiel
 * im Schnitt 2870a69d; `tests/p2p-renegotiate.spec.ts` steht noch).
 *
 * Der Befund (Anruf-Diagnose eines Testgeräts, Deckblatt 896): Die Treppe stieg
 * fünf Stufen — `renegotiate try=1..5` — und hörte danach GANZ auf. Leitung
 * offen, Gegenseite im Room, Kanal tot: stundenlang kein Versuch mehr. In dieser
 * Zeit klingelt kein Anruf und keine Nachricht kommt an. Zurück kam die
 * Verbindung nur zufällig (Leitungs-Neuaufbau) oder wenn der Nutzer selbst etwas
 * tat. Darum gibt die Treppe nicht mehr auf: nach der schnellen Treppe folgt
 * eine langsame Dauerschleife.
 *
 * Warum langsam: scheitert der Aufbau so hartnäckig, liegt es am Netz — dann
 * kostet schnelles Hämmern nur Akku und TURN-Allokationen und bringt nichts. Ein
 * Versuch pro Minute reicht, um die Verbindung zurückzuholen, sobald das Netz
 * wieder mitspielt.
 *
 * 3491 — die Dauerschleife wird länger, aber hört nicht auf. Ein Windows-
 * Rechner bat sein eingefrorenes Android-Geschwister 40 Minuten lang alle 85 s
 * um einen frischen Offer (`try=1..28+`, #89, 20.10.): die Gegenseite stand mit
 * ihrem Socket im Room, ihre Web-Schicht schlief und antwortete nie. Jeder
 * Versuch der langsamen Schleife verdoppelt jetzt die Pause, bis
 * {@link RenegotiateNumbers.idleRetryMaxMs}. Kommt die Gegenseite wirklich zurück,
 * löst ihr Beitritt (`peer_joined`) den Aufbau ohnehin sofort aus.
 *
 * 4454b — auf dem Kern: die Treppe, die Dauerschleife und jede Notiz rechnet
 * card 0's part `line` (`core/src/cards/app/line.rs`, card 0 0.134.8) —
 * dieselbe für die nativen Apps. Hier bleiben die Namen, an denen der
 * P2PManager seine Zeitgeber stellt. 5984d: auch die Zahlen sind die des
 * Kerns ({@link renegotiateNumbers}, `line` `names`) — keine Web-Kopie mehr.
 */
import { lineAsk, lineNum } from "@/app/lib/core/line-core";

/** 5984d: the ladder's numbers — the core's (`line.rs`, `names`), asked once. */
export interface RenegotiateNumbers {
  /** Schnelle Treppe direkt nach dem Bruch (Netz-Blip, Pfadwechsel): 1, 3, 8, 20, 30 s. */
  delaysMs: number[];
  /** Langsame Dauerschleife, wenn die schnelle Treppe durch ist (60 s). */
  idleRetryMs: number;
  /** 3491: Obergrenze der wachsenden Pause in der Dauerschleife (15 min). */
  idleRetryMaxMs: number;
  /** Frist, die ein angestoßener Versuch zum Verbinden bekommt, bevor der
   *  hängengebliebene Aufbau abgeräumt und der nächste Versuch gestellt wird (25 s). */
  cleanupMs: number;
  /** 3630c: a timer this much later than planned slept with the app (10 s). */
  lateMs: number;
  /** How long an own build counts as running — a re-offer does not trample it (20 s). */
  buildFreshMs: number;
  /** 4185: when a build that has not opened its channel is looked at again (just past `buildFreshMs`). */
  buildHangMs: number;
  /** 6491r: how long a `disconnected` line is held before it counts as dropped (6 s). */
  disconnectGraceMs: number;
}
let numbersKnown: RenegotiateNumbers | null = null;
/** 5984d: the ladder's numbers, read from the core (no web copy). */
export function renegotiateNumbers(): RenegotiateNumbers {
  return (numbersKnown ??= lineAsk<{ renegotiate: RenegotiateNumbers }>({ q: "names" }).renegotiate);
}

export interface RenegotiateLadder {
  /** Wie viele Versuche seit dem letzten Zurücksetzen. */
  attempts: number;
  /** Schnelle Treppe durch → langsamer Dauertakt. */
  slow: boolean;
}

/** Startzustand — auch der Zustand nach Erfolg oder echtem neuem Anstoß. */
export function renegotiateReset(): RenegotiateLadder {
  return lineAsk<RenegotiateLadder>({ q: "renegotiateReset" });
}

/** Wartezeit bis zum nächsten Versuch. */
export function renegotiateDelayMs(l: RenegotiateLadder): number {
  // 3491: jede Runde der Dauerschleife verdoppelt die Pause (Zähler läuft weiter, s. unten).
  // A count that is no whole number names no step (null) — JavaScript read `undefined` there.
  return lineAsk<number | null>({ q: "renegotiateDelay", attempts: l.attempts, slow: l.slow }) ?? (undefined as unknown as number);
}

/**
 * Was folgt auf einen (erfolglosen) Versuch?
 * `'ladder'` = nächste Stufe der schnellen Treppe direkt hinterher.
 * `'cleanup'` = Aufräum-Frist; danach geht es im langsamen Takt weiter.
 * Es gibt bewusst KEIN `'stop'` — genau das war der Fehler.
 */
export function renegotiateNextStep(l: RenegotiateLadder): 'ladder' | 'cleanup' {
  return lineAsk<'ladder' | 'cleanup'>({ q: "renegotiateNext", attempts: l.attempts, slow: l.slow });
}

/**
 * Zustand nach abgelaufener Aufräum-Frist ohne Verbindung: ab hier langsamer
 * Dauertakt. Der Zähler bleibt stehen — er zählt die Runden der Dauerschleife
 * mit (3491: daraus wächst ihre Pause); das Zurücksetzen macht allein
 * `renegotiateReset` (Erfolg / neuer Anstoß).
 */
export function renegotiateAfterCleanup(l: RenegotiateLadder): RenegotiateLadder {
  return lineAsk<RenegotiateLadder>({ q: "renegotiateAfterCleanup", attempts: l.attempts, slow: l.slow });
}

/**
 * 3630c — a timer that fires {@link RenegotiateNumbers.lateMs} later than
 * planned slept with the app (Android/iOS freeze a hidden web layer).
 * Diagnose #124: `try=2` came 124 s after `try=1` instead of 3 s, then 40 min
 * of nothing — the loop had not ended, the app was hidden the whole time. The
 * line says so.
 *
 * Suffix for the try line: empty when on time, else how late and why. */
export function renegotiateLateNote(lateMs: number): string {
  return lineAsk<string>({ q: "lateNote", lateMs: lineNum(lateMs) });
}

/**
 * 3630c — why the loop stands still without a try. Both are hand-overs, not
 * an end: the rejoin of the line or the other side's next join starts the
 * build again. Diagnose #119 showed `try=1` and then 15 min of silence; the
 * other side had left the room, and nothing said so.
 */
export function renegotiatePauseNote(s: { lineOpen: boolean; peersInRoom: number | undefined }): string | null {
  return lineAsk<string | null>({ q: "pauseNote", lineOpen: s.lineOpen, peersInRoom: s.peersInRoom });
}

/**
 * 4120 — the room this connection lives in is not joined on the open line
 * (refused, or the join still on its way). A re-offer then goes nowhere: the
 * server drops a frame into a room the line is not in, and every try tears the
 * connection down first. Measured on a child's phone woken by a push while
 * locked (diagnose #156): all four joins refused `proof_required`, then
 * `renegotiate (re-offer)` try=1…5 each followed by `data channel close`. The
 * join takes over: once it stands, the other side's `peer_joined` builds.
 */
export function renegotiateRoomPauseNote(s: { roomJoined: boolean; rejection: string | undefined }): string | null {
  return lineAsk<string | null>({ q: "roomPauseNote", roomJoined: s.roomJoined, rejection: s.rejection });
}

/**
 * 4185 — has a build hung? Measured on test devices 31.10: kind answered an
 * offer of the iPhone (fresh after a page restart) and waited 129 s with
 * `pc new/new/complete/stable`, no ICE pair, ladder 0; kind2 sat 77 min in
 * „Answer angenommen" the same way. A pc that never meets a remote candidate
 * stays 'new' — 'failed' never fires, and nothing but a send attempt ever
 * started the ladder. A build is hung when its channel did not open; the
 * answer says where it stood, or null when the line stands.
 */
export function buildHangNote(s: { channelState: string | undefined; pcState: string | undefined; step: string | undefined }): string | null {
  return lineAsk<string | null>({ q: "buildHangNote", channelState: s.channelState, pcState: s.pcState, step: s.step });
}

/** 5984aw: what `scheduleRenegotiate` knows of its line when it is asked to arm a try. */
export interface RenegotiateArmFacts {
  /** The connection is torn down for good. */
  destroyed: boolean;
  /** A try or the cleanup is already armed (idempotent). */
  pending: boolean;
  /** 1831: the other side refused this pair (`pairRefused`). */
  refused: boolean;
  /** The server's count of others in the room; undefined = not known. */
  peersInRoom: number | undefined;
  roomId: string;
  /** This device's id in the room's identity, undefined when none is known. */
  me: string | undefined;
}

/**
 * 5984aw — may the ladder arm a try at all? Not on a torn-down line, not
 * twice, never against a refusal (1831, **S12**: the others are „not now",
 * this one is „not"), not into a room CERTAINLY empty (740: the nudge or
 * offer goes nowhere, the server buffers nothing; unknown stays fail-open),
 * and only in a real 1:1 pair room `id1:id2` that names this device — only
 * there is the re-offer role derivable.
 */
export function renegotiateMayArm(s: RenegotiateArmFacts): boolean {
  return lineAsk<boolean>({
    q: "renegotiateGate", destroyed: s.destroyed, pending: s.pending, refused: s.refused,
    peersInRoom: s.peersInRoom, roomId: s.roomId, me: s.me,
  });
}

/**
 * 5984aw — the glare role: true = this device is the deterministic re-offer
 * side of the 1:1 pair room (its id is the FIRST of the sorted room id
 * `id1:id2`). After a break exactly ONE side offers; the other asks for a
 * fresh offer with a `reoffer` nudge. Two offers never cross.
 */
export function isPairInitiator(roomId: string, me: string | undefined): boolean {
  return lineAsk<boolean>({ q: "pairInitiator", roomId, me });
}

/** 5984aw: what `renegotiateBuildFresh` knows of the line's own build. */
export interface BuildFreshFacts {
  /** ms since the own handshake started; undefined = none started. */
  ageMs: number | undefined;
  channelState: string | undefined;
  status: string;
  pcState: string | undefined;
}

/**
 * 5984aw — is a fresh own build running (handshake, or the pc stands and only
 * the channel is not open yet — on relay paths that takes >1 s)? The
 * renegotiation must not trample it. After {@link RenegotiateNumbers.buildFreshMs}
 * without an open channel the build counts as hung and may be replaced (an
 * offer into an empty room stays 'new' for ever — 'failed' never fires). A
 * channel already closed again is no running build: the layer is dead.
 */
export function renegotiateBuildFresh(s: BuildFreshFacts): boolean {
  return lineAsk<boolean>({
    q: "buildFresh", ageMs: s.ageMs === undefined ? undefined : lineNum(s.ageMs),
    channelState: s.channelState, status: s.status, pcState: s.pcState,
  });
}
