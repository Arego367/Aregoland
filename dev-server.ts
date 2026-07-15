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
 * Regel: Der Haupt-Checkout behält 5173 (daran hängen der systemd-Dienst, das
 * Deploy-Gate und `tauri dev`). Jeder verknüpfte Worktree bekommt einen eigenen,
 * aus seinem Pfad abgeleiteten Port und damit seinen eigenen Server.
 *
 * Erkannt wird das an Git selbst statt an einem festen Pfad: im Haupt-Checkout
 * ist `.git` ein Verzeichnis, in einem verknüpften Worktree eine Datei.
 *
 * Der abgeleitete Port ist nur die halbe Miete — zwei Worktrees können auf
 * denselben Port fallen. Ob ein Lauf wirklich den EIGENEN Code misst, prüft
 * tests/assert-own-dev-server.ts (globalSetup), indem es den Server nach seinem
 * Checkout fragt; passt er nicht, bricht der Lauf ab.
 */
import { statSync } from 'node:fs';
import path from 'node:path';

/** Port des Haupt-Checkouts. Fest — systemd-Dienst, Deploy-Gate, tauri devUrl. */
const MAIN_DEV_PORT = 5173;

/**
 * Auskunfts-Adresse des Dev-Servers: liefert `{ root }` — den Checkout, den
 * dieser Server ausliefert. Bedient von `devServerRootPlugin` (vite.config.ts),
 * abgefragt von tests/assert-own-dev-server.ts.
 */
export const DEV_SERVER_ROOT_PATH = '/__dev-server-root';

/** Fenster für Worktree-Ports: 5200–5699. Hält Abstand zu 5173/5174. */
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

/**
 * Port des Dev-Servers für diesen Checkout.
 * `VITE_PORT` sticht alles — nötig, wenn ein Worktree ausnahmsweise auf einem
 * festen Port laufen muss (z.B. `tauri dev`, das 5173 erwartet).
 */
export function devServerPort(root: string): number {
  const override = process.env.VITE_PORT;
  if (override !== undefined && override !== '') {
    const port = Number(override);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`VITE_PORT ist kein gültiger Port: "${override}"`);
    }
    return port;
  }
  if (!isLinkedWorktree(root)) return MAIN_DEV_PORT;
  return WORKTREE_PORT_BASE + (hashPath(root) % WORKTREE_PORT_SPAN);
}

/** Basis-Adresse des Dev-Servers für diesen Checkout. */
export function devServerUrl(root: string): string {
  return `http://127.0.0.1:${devServerPort(root)}`;
}
