/**
 * globalSetup: Misst dieser Lauf wirklich den EIGENEN Code?
 *
 * Die Falle: playwright.config nutzt `reuseExistingServer` — läuft unter der
 * baseURL schon ein Dev-Server, nimmt Playwright ihn kommentarlos. Gehört der zu
 * einem ANDEREN Checkout (auf dem Aregoland-Server läuft im geteilten
 * /root/Aregoland ein Dienst, dazu je Aufgabe ein Git-Worktree), liefert er
 * seinen eigenen Quelltext aus — mit HTTP 200 und plausibler Antwort. 19 der 27
 * Specs importieren Code direkt vom Dev-Server (`import('/src/…')`) und merken
 * davon nichts. Real passiert: ein Fix galt als kaputt, weil ein monatealtes
 * call-manager.ts ausgeliefert wurde. Falsch grün ist genauso möglich und
 * schlimmer — dann rutscht ein echter Fehler durch.
 *
 * Gefragt wird der Server selbst: `devServerRootPlugin` (vite.config.ts) meldet
 * unter DEV_SERVER_ROOT_PATH seinen `config.root` — genau das Verzeichnis, gegen
 * das er die `import('/src/…')` der Specs auflöst. Nur diese Auskunft ist
 * beweiskräftig; von außen ist der Root nicht zuverlässig erkennbar, weil Vite
 * jede unbekannte Adresse per SPA-Fallback mit index.html und HTTP 200
 * beantwortet. Darum zählt hier weder der Status noch bloße Erreichbarkeit,
 * sondern allein eine gültige Antwort mit passendem Root.
 *
 * Läuft einmal im Runner-Prozess, nach dem Start des webServers und vor allen
 * Tests. Keine gültige Auskunft (fremder Server, alter Stand ohne das Plugin,
 * gar kein Vite) → Abbruch statt stiller Falschmessung.
 */
import type { FullConfig } from '@playwright/test';
import path from 'node:path';
import { testDevServerUrl, DEV_SERVER_ROOT_PATH } from '../dev-server';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

/** Vite baut seine Middlewares beim Config-Neustart neu — kurzes Fenster überbrücken. */
const PROBE_ATTEMPTS = 5;
const PROBE_DELAY_MS = 1000;

/** Root laut Server — oder null, wenn keine verwertbare Auskunft kam. */
async function askServerRoot(baseURL: string): Promise<string | null> {
  let response: Response;
  try {
    response = await fetch(`${baseURL}${DEV_SERVER_ROOT_PATH}`);
  } catch {
    return null; // nicht erreichbar
  }
  if (!response.ok) return null;
  // SPA-Fallback liefert hier index.html mit HTTP 200 — der JSON-Parser wirft.
  try {
    const body: unknown = await response.json();
    const root = (body as { root?: unknown }).root;
    return typeof root === 'string' && root !== '' ? path.resolve(root) : null;
  } catch {
    return null;
  }
}

function mismatch(baseURL: string, foreignRoot: string): Error {
  return new Error(
    [
      '',
      '  Der Dev-Server unter ' + baseURL + ' gehört NICHT zu diesem Arbeitsordner.',
      '',
      '    Dieser Arbeitsordner: ' + REPO_ROOT,
      '    Der Server liefert:   ' + foreignRoot,
      '',
      '  Der Lauf würde fremden Code messen — das Ergebnis wäre wertlos, egal ob',
      '  rot oder grün. Darum Abbruch statt Messung.',
      '',
      '  Abhilfe: den fremden Server auf diesem Port beenden — dann startet',
      '  Playwright sich selbst einen aus diesem Arbeitsordner. Oder mit',
      '  VITE_PORT=<freier Port> auf einen eigenen Port ausweichen.',
      '',
    ].join('\n'),
  );
}

function noAnswer(baseURL: string): Error {
  return new Error(
    [
      '',
      '  Der Dev-Server unter ' + baseURL + ' gibt keine Auskunft über seinen',
      '  Checkout — es ist nicht feststellbar, wessen Code hier gemessen würde.',
      '',
      '    Dieser Arbeitsordner: ' + REPO_ROOT,
      '    Abgefragt:            ' + baseURL + DEV_SERVER_ROOT_PATH,
      '',
      '  Erwartet wird `{ "root": "…" }` von devServerRootPlugin (vite.config.ts).',
      '  Typische Ursachen: auf dem Port antwortet ein fremder Server aus einem',
      '  älteren Stand (ohne das Plugin) oder gar kein Vite.',
      '',
      '  Ein Lauf gegen einen Server unbekannter Herkunft misst am Ende vielleicht',
      '  fremden Code — darum Abbruch statt Messung.',
      '',
    ].join('\n'),
  );
}

export default async function assertOwnDevServer(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use?.baseURL ?? testDevServerUrl(REPO_ROOT);

  for (let attempt = 1; attempt <= PROBE_ATTEMPTS; attempt++) {
    const serverRoot = await askServerRoot(baseURL);
    if (serverRoot !== null) {
      // Gültige Auskunft: hier fällt die Entscheidung, ohne weiteren Versuch.
      if (serverRoot === REPO_ROOT) return;
      throw mismatch(baseURL, serverRoot);
    }
    if (attempt < PROBE_ATTEMPTS) {
      await new Promise((resolve) => setTimeout(resolve, PROBE_DELAY_MS));
    }
  }
  throw noAnswer(baseURL);
}
