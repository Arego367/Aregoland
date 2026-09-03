/**
 * Gemeinsame Adresse des Vite-Dev-Servers — EINE Quelle für vite.config.ts und
 * playwright.config.ts.
 *
 * Warum es das gibt: Auf dem Aregoland-Server laufen mehrere Checkouts
 * gleichzeitig — der geteilte Haupt-Checkout (/root/Aregoland, systemd-Dienst
 * `aregoland-vite`) und pro Aufgabe ein Git-Worktree (/root/Aregoland-work/<nr>).
 * Solange jeder Checkout denselben Port 5173 wollte, bekam ein Testlauf aus einem
 * Worktree den Dev-Server des HAUPT-Checkouts untergeschoben (playwright.config
 * `reuseExistingServer`) und maß stumm fremden Code — Ergebnis falsch rot oder,
 * schlimmer, falsch grün.
 *
 * ZWEI PORTS, ZWEI ZWECKE — und das ist der Kern dieser Datei:
 *
 *   devServerPort()      Der Server für MENSCHEN. Haupt-Checkout 5173 (daran
 *                        hängen systemd-Dienst, `tauri dev` und start.sh),
 *                        Worktree ein eigener, aus dem Pfad abgeleiteter Port.
 *   testDevServerPort()  Der Server für einen PLAYWRIGHT-LAUF. IMMER aus dem
 *                        Pfad abgeleitet — nie 5173, auch nicht im Haupt-Checkout.
 *
 * WARUM PLAYWRIGHT 5173 NICHT MEHR ANFASST (Fehler #108, Deckblatt 1620):
 * Ein Checkout gilt hier genau dann als Haupt-Checkout, wenn er KEIN verknüpfter
 * Worktree ist — und das ist eine Feststellung durch Ausschluss. Eine von Hand
 * angelegte Kopie des Repos (`cp -r`, ein Bühnen-Ordner zum Nachstellen eines
 * Fehlers) ist ebenfalls kein verknüpfter Worktree und bekommt damit 5173. Von
 * innen ist eine Kopie vom Original nicht zu unterscheiden: bei beiden ist `.git`
 * ein Verzeichnis, bei einer Kopie ohne `.git` erst recht. Es gibt also keine
 * Prüfung, die den Haupt-Checkout positiv erkennt — jede Kopie beansprucht 5173.
 *
 * Real passiert am 03.09.2026: auf dem BAU-Server lag `/root/buehne-1292` mit
 * einem laufenden Dev-Server auf 5173. Das Deploy-Gate lief in /root/Aregoland,
 * nahm ihn per `reuseExistingServer`, und tests/assert-own-dev-server.ts brach
 * richtigerweise ab. Ergebnis: Gate rot, Deploy für ALLE gestoppt — an der App
 * war nichts. Den Preis für einen Ordner neben der Arbeit zahlten alle.
 *
 * Die Folgerung ist nicht ein dritter Melder, sondern: was nicht entführt werden
 * darf, benutzt den geteilten Port gar nicht erst (S12 — Schutz wird unmöglich
 * gemacht, nicht verboten). Ein Playwright-Lauf leitet seinen Port ab wie ein
 * Worktree; eine fremde Kopie liegt auf einem anderen Pfad und damit auf einer
 * anderen Nummer. Damit ist der Regelfall — irgendwer legt eine Kopie an und
 * startet `pnpm dev` — kein Deploy-Stopper mehr.
 *
 * WAS DAS NICHT LEISTET, ausdrücklich: zwei Pfade können auf dieselbe abgeleitete
 * Nummer fallen (FNV-1a über ein 500er-Fenster). Dann liegt wieder ein fremder
 * Server auf dem Port des Laufs. Dagegen hilft hier nichts — es hilft weiterhin
 * tests/assert-own-dev-server.ts, das den Server nach seinem Checkout fragt und
 * abbricht statt fremden Code zu messen. Der Unterschied ist die Häufigkeit: aus
 * „jede Kopie" wird „zwei Pfade mit gleichem Hash". Gemessen auf dem Bau-Server,
 * auf dem das Gate läuft (03.09.2026): 0 Worktrees, 0 weitere Vite-Prozesse —
 * dort gibt es außer solchen Hand-Kopien überhaupt keinen zweiten Checkout.
 *
 * Erkannt wird der Worktree an Git selbst statt an einem festen Pfad: im
 * Haupt-Checkout ist `.git` ein Verzeichnis, in einem verknüpften Worktree eine
 * Datei.
 */
import { statSync } from 'node:fs';
import path from 'node:path';

/** Port des Haupt-Checkouts. Fest — systemd-Dienst, tauri devUrl, start.sh. */
const MAIN_DEV_PORT = 5173;

/**
 * Auskunfts-Adresse des Dev-Servers: liefert `{ root }` — den Checkout, den
 * dieser Server ausliefert. Bedient von `devServerRootPlugin` (vite.config.ts),
 * abgefragt von tests/assert-own-dev-server.ts.
 */
export const DEV_SERVER_ROOT_PATH = '/__dev-server-root';

/** Fenster für abgeleitete Ports: 5200–5699. Hält Abstand zu 5173/5174. */
const WORKTREE_PORT_BASE = 5200;
const WORKTREE_PORT_SPAN = 500;

/** FNV-1a (32 Bit) — streut Pfade gleichmäßig über das Port-Fenster. */
function hashPath(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * Verknüpfter Git-Worktree? Dort ist `.git` eine Datei (Verweis auf das
 * Haupt-Repo), im Haupt-Checkout ein Verzeichnis. Ohne `.git` (Export ohne
 * Git-Daten) gilt der Checkout als Haupt-Checkout.
 */
function isLinkedWorktree(root: string): boolean {
  try {
    return statSync(path.join(root, '.git')).isFile();
  } catch {
    return false;
  }
}

/** Der aus dem Pfad abgeleitete, checkout-eigene Port. */
function derivedPort(root: string): number {
  return WORKTREE_PORT_BASE + (hashPath(root) % WORKTREE_PORT_SPAN);
}

/**
 * `VITE_PORT` sticht beide Vergaben — nötig, wenn ein Checkout ausnahmsweise auf
 * einem festen Port laufen muss (z.B. `tauri dev`, das 5173 erwartet), und der
 * Ausweg, den tests/assert-own-dev-server.ts einem belegten Port entgegenhält.
 */
function portOverride(): number | null {
  const override = process.env.VITE_PORT;
  if (override === undefined || override === '') return null;
  const port = Number(override);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`VITE_PORT ist kein gültiger Port: "${override}"`);
  }
  return port;
}

/**
 * Port des Dev-Servers, den ein MENSCH benutzt (systemd, start.sh, `tauri dev`).
 * Haupt-Checkout 5173, verknüpfter Worktree ein eigener.
 */
export function devServerPort(root: string): number {
  return portOverride() ?? (isLinkedWorktree(root) ? derivedPort(root) : MAIN_DEV_PORT);
}

/**
 * Port des Dev-Servers, gegen den ein PLAYWRIGHT-LAUF misst — immer abgeleitet,
 * nie der geteilte 5173. Begründung oben im Kopf.
 *
 * Im verknüpften Worktree ist das dieselbe Nummer wie `devServerPort`: dort ist
 * ein schon laufender Dev-Server der EIGENE, ihn weiterzubenutzen ist richtig.
 * Nur im Haupt-Checkout laufen die beiden auseinander.
 */
export function testDevServerPort(root: string): number {
  return portOverride() ?? derivedPort(root);
}

/** Basis-Adresse des Dev-Servers für Menschen. */
export function devServerUrl(root: string): string {
  return `http://127.0.0.1:${devServerPort(root)}`;
}

/** Basis-Adresse des Dev-Servers für einen Playwright-Lauf. */
export function testDevServerUrl(root: string): string {
  return `http://127.0.0.1:${testDevServerPort(root)}`;
}
