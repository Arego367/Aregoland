// Test-Helfer: Horch-Port fuer einen Smoke — VERGEBEN, nicht ausgedacht.
//
// Anlass 1254 (aufgefallen bei 1177b): Ein neuer Server-Smoke nahm sich den Port
// 30823 — den hielt turn-credentials.smoke.mjs seit 963a als zweiten Server. Die
// Port-Wache in Phase 1b des Gates schlug an, und weil sie VOR dem ersten Test
// laeuft, kam ab da kein Deploy mehr durch, von niemandem: sechs Commits blieben
// 21 Minuten liegen. Den Preis fuer den Irrtum eines Einzelnen zahlten alle.
//
// Der Irrtum war nicht Nachlaessigkeit, sondern unvermeidlich: in
// signaling-server/ und tests/ stehen ueber 110 verschiedene feste Ports. Wer
// einen neuen Smoke schreibt, muesste sie alle im Kopf haben, um einen freien zu
// treffen — und erfaehrt vom Gegenteil erst hinterher, wenn main schon steht.
//
// Darum waehlt der Schreibende hier nicht mehr:
//
//     import { smokePort } from './test-port.mjs';
//     const TEST_PORT = await smokePort();
//
// Was diese Stelle zusichert:
//   * Der Port liegt im reservierten Fenster 29000-29999. Das Fenster beruehrt
//     KEINEN der bestehenden festen Ports (18765/18767 in tests/, 30717-31402 in
//     signaling-server/, Daemon ab 30980) — die gelten unveraendert weiter.
//   * Der Port liegt unter 32768, also unterhalb von `ip_local_port_range`
//     (32768-60999). Aus diesem Bereich zieht der Kernel die Absender-Ports
//     ausgehender Verbindungen; ein fester Horch-Port dort faellt zufaellig mit
//     EADDRINUSE um (die erste Wache in Phase 1b haelt genau das auf).
//   * Der Port ist im Moment der Vergabe wirklich frei — nachgesehen wird, indem
//     genauso gebunden wird, wie server.js es tut (`listen(port)`, alle
//     Schnittstellen). Ein haengengebliebener Server aus einem frueheren Lauf
//     haelt den naechsten damit nicht mehr auf: sein Port wird uebersprungen.
//   * Zwei Aufrufe im selben Prozess geben nie denselben Port — ein Smoke mit
//     zwei Servern ruft schlicht zweimal auf.
//
// Der Wunsch-Port wird aus dem Pfad des laufenden Smokes abgeleitet (FNV-1a, wie
// devServerPort in dev-server.ts). Das ist reine Bequemlichkeit — derselbe Smoke
// landet im Regelfall auf demselben Port, das liest sich in Logs besser — und
// nebenbei streuen zwei Worktrees, die gleichzeitig Smokes fahren, auseinander.
// Verlassen darf man sich darauf NICHT: ist der Wunsch-Port belegt, kommt der
// naechste freie. Wer eine Zahl braucht, nimmt die zurueckgegebene.
import { createServer } from 'node:net';

/** Reserviertes Fenster fuer vergebene Horch-Ports. Beruehrt keinen festen Port. */
export const SMOKE_PORT_BASE = 29000;
export const SMOKE_PORT_SPAN = 1000;

/** Was dieser Prozess schon ausgegeben hat — nie zweimal dasselbe. */
const handedOut = new Set();

/** FNV-1a (32 Bit) — streut Pfade gleichmaessig ueber das Fenster. */
function hashPath(value) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * Ist der Port frei? Gebunden wird wie in server.js — `listen(port)` ohne Adresse,
 * also alle Schnittstellen. Ein Smoke, dessen Mock-Server nur an 127.0.0.1 haengt,
 * wird damit ebenfalls erkannt (Linux laesst die Ueberlappung nicht zu).
 */
function isFree(port) {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port);
  });
}

/**
 * Ein freier Horch-Port aus dem reservierten Fenster.
 * `hint` ist nur der Startpunkt der Suche und wird normalerweise weggelassen —
 * dann ist es der Pfad des laufenden Smokes.
 */
export async function smokePort(hint = process.argv[1] || '') {
  const start = hashPath(String(hint)) % SMOKE_PORT_SPAN;
  for (let i = 0; i < SMOKE_PORT_SPAN; i++) {
    const port = SMOKE_PORT_BASE + ((start + i) % SMOKE_PORT_SPAN);
    if (handedOut.has(port)) continue;
    // eslint-disable-next-line no-await-in-loop -- der Reihe nach ist der Zweck
    if (!(await isFree(port))) continue;
    handedOut.add(port);
    return port;
  }
  throw new Error(
    `Kein freier Horch-Port im Fenster ${SMOKE_PORT_BASE}-${SMOKE_PORT_BASE + SMOKE_PORT_SPAN - 1}. `
    + 'Da haengen vermutlich Server aus frueheren Laeufen: `pkill -f smoke.mjs`.',
  );
}
