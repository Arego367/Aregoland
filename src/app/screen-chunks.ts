/**
 * Die nachladbaren Bildschirme an EINER Stelle (Deckblatt 1059).
 *
 * Zwei Verbraucher teilen sich diese Liste, und das ist ihr ganzer Zweck:
 *
 *  1. `App.tsx` macht daraus die `lazy()`-Komponenten — jeder Eintrag wird beim
 *     Bauen ein eigenes Stück, das erst beim ersten Zeigen geholt wird.
 *  2. `preloadLandingScreen()` holt genau EINEN davon schon beim Start — den,
 *     auf dem der Nutzer tatsächlich landet. Ohne das käme sein Bildschirm erst
 *     NACH dem ersten Malen an die Reihe, und er sähe kurz einen Ladezustand.
 *
 * Beide müssen denselben Import-Ausdruck benutzen, sonst entstehen zwei Stücke
 * mit demselben Inhalt und das Vorabholen läuft ins Leere. Darum die gemeinsame
 * Liste statt zweier Aufzählungen.
 *
 * WICHTIG fürs Bündeln: Diese Datei trägt die `import()`-Aufrufe und damit die
 * Namen aller nachladbaren Stücke in sich — sie ändert sich also, sobald sich
 * irgendein Bildschirm ändert. Sie gehört deshalb ins kleine Start-Stück und
 * NICHT in den Unterbau; eingetragen ist das in `vite.config.ts` (BOOT_MODULES).
 *
 * Die Schlüssel sind die Namen aus `currentScreen` in App.tsx. „dashboard"
 * fehlt bewusst: die Startseite bleibt fest im Start-Stück, weil sie der
 * Normalfall des ersten Bildschirms ist.
 */
import { isAppLockActive } from '@/app/auth/app-lock';
import { notificationStartState } from '@/app/lib/notification-start';
import { readSpot } from '@/app/lib/ui-restore';
import { storedStartScreen } from '@/app/lib/start-screen';
import { isScreenFskBlocked } from '@/app/lib/fsk-catalog';
import { mayReloadForMissingChunk, mayReloadForStalledChunk } from '@/app/lib/chunk-reload-guard';
import { whenCards } from '@/app/lib/core/app-core';
import { trackChunk, noteStallWatch, type StallWatchNote } from '@/app/lib/chunk-phase';

export const SCREEN_CHUNKS = {
  // 3642aa: card 14 (Kochen) lives in the cards module, and these screens show
  // its meals, cookbook or settings (card 0.134.5). 3642r: card 5's occurrence
  // model (recurrence, series, day spans) too — the Day screen, Kreis' next
  // dates and the house's room-task form wait for it.
  calendar: () => whenCards().then(() => import('@/app/components/CalendarScreen')),
  // 3836: its phase is asked when an accepted call finds no chat to take it.
  chatConversation: trackChunk('chatConversation', () => import('@/app/components/ChatScreen')),
  // 3642w: card 10 runs in the core's cards module — the screen waits for it
  // in its loading state (card 0.134.5), never shows a cloud without it.
  cloud: () => whenCards().then(() => import('@/app/components/CloudScreen')),
  // 3642y: card 12 (Tagebuch) lives in the cards module (card 0.134.5).
  diary: () => whenCards().then(() => import('@/app/components/DiaryScreen')),
  passwords: () => whenCards().then(() => import('@/app/components/PasswordsScreen')),
  cooking: () => whenCards().then(() => import('@/app/components/CookingScreen')),
  // 3642by: its card lives in the core's cards module — the screen's normal
  // loading state stands until that is there (card 0.134.5).
  discover: () => whenCards().then(() => import('@/app/components/DiscoverScreen')),
  family: () => import('@/app/components/settings/FamilyTab'),
  groupProfile: () => import('@/app/components/GroupProfileScreen'),
  // 3642bz: support and reports live in the cards module too (card 0.134.5).
  help: () => whenCards().then(() => import('@/app/components/HelpScreen')),
  kreis: () => whenCards().then(() => import('@/app/components/KreisScreen')),
  menschen: () => import('@/app/components/MenschenScreen'),
  // 3642v: card 9 lives in the core's cards module (card 0.134.5).
  money: () => whenCards().then(() => import('@/app/components/MoneyScreen')),
  profile: () => import('@/app/components/ProfileScreen'),
  qrcode: () => import('@/app/components/QRCodeScreen'),
  settings: () => whenCards().then(() => import('@/app/components/SettingsScreen')),
  spaces: () => whenCards().then(() => import('@/app/components/SpacesScreen')),
  weather: () => import('@/app/components/WeatherScreen'),
  // 3642t: card 7 runs in the core's cards module — the screen waits for it
  // in its loading state (card 0.134.5), never shows a world without it.
  world: () => whenCards().then(() => import('@/app/components/WorldScreen')),
};

/**
 * Umhüllt einen Lade-Aufruf für `lazy()` und fängt den einen Fall ab, in dem
 * das Aufteilen sonst zum Fehler wird: Das Stück ist auf dem Server nicht mehr
 * da, weil inzwischen ein Update ausgeliefert wurde (siehe `mayReloadForMissingChunk`).
 *
 * Greift die Selbstheilung, wird ein Versprechen zurückgegeben, das NIE
 * einlöst — der Bildschirm bleibt im Ladezustand, bis der Neustart greift.
 * Sonst käme für einen Sekundenbruchteil eine Fehlermeldung, die gleich wieder
 * verschwindet.
 *
 * Nur für `lazy()`. Das Vorabholen bleibt bewusst außen vor: dort wartet noch
 * niemand auf einen Bildschirm, und ein Neustart mitten im Hochfahren wäre
 * schlimmer als das eine ungenutzte Stück.
 */
export function withChunkRecovery<T>(load: () => Promise<T>, name?: string): () => Promise<T> {
  return () => {
    const loading = load().catch((err) => {
      if (mayReloadForMissingChunk()) {
        location.reload();
        return new Promise<T>(() => { /* absichtlich offen — der Neustart kommt */ });
      }
      throw markScreenLoadError(err);
    });
    return Promise.race([loading, stallWatch<T>(loading, PIECE_STALL_MS, STALL_PROBE_EVERY_MS, STALL_RETRY_EVERY_MS, name)]);
  };
}

/** 4156: a piece still pending after this long counts as hung. */
export const PIECE_STALL_MS = 45_000;
/** 4156: how often a hung piece asks whether the server answers again. */
const STALL_PROBE_EVERY_MS = 5_000;
const STALL_PROBE_TIMEOUT_MS = 4_000;
/** 4202: after the load error inside the brake gap — how often it asks again whether it may reload. */
const STALL_RETRY_EVERY_MS = 30_000;

/**
 * 4156: what may hold back a reload for a hung piece — App sets „a call is
 * running": a reload would end it.
 */
let stallReloadHeld: () => boolean = () => false;
export function holdStallReload(held: () => boolean): void { stallReloadHeld = held; }

/** Does the page's own address answer? No data goes out — a HEAD on the page. */
async function serverAnswers(): Promise<boolean> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), STALL_PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(location.href.split('#')[0], { method: 'HEAD', cache: 'no-store', signal: ctl.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 4156: a piece whose fetch neither comes nor fails. elternteil's iPhone
 * (30.10) asked for the chat in a network stall; the import stayed pending
 * 857 s — after the network was back, too: the browser keeps the hung fetch
 * for that module and every later ask gets the same promise, so the chat (and
 * every call into it) stood dead until the page was started fresh.
 *
 * Settles only for a hung piece: once the server answers again, the page
 * reloads (braked, `mayReloadForStalledChunk`; never in a call — it waits for
 * the call to end); inside the brake gap the screen gets the load error — the „nicht geladen" box with its
 * reload button — instead of a loading state forever. Stays open otherwise.
 *
 * 4202: the load error inside the brake gap is not the end of the watch. React's
 * lazy keeps that rejection until the page starts fresh — so far nothing ever
 * started it: elternteil's iPhone (31.10) hung a second time within 10 min of
 * a stall reload, got the load error, and its chat stood dead 2368 s; every
 * call accepted in that time rang into the caller's timeout. The watch now
 * keeps asking (every `retryEveryMs`) and reloads once the brake lets it —
 * still never in a call, and even if the hung import comes after all, since
 * the lazy screen holds the error, not the piece.
 */
export function stallWatch<T>(loading: Promise<T>, stallMs = PIECE_STALL_MS, probeEveryMs = STALL_PROBE_EVERY_MS, retryEveryMs = STALL_RETRY_EVERY_MS, name?: string): Promise<T> {
  // 4409: each finding stands for the call line (chunk-phase.ts `chunkPhaseText`).
  const note = (n: StallWatchNote) => { if (name) noteStallWatch(name, n); };
  return new Promise<T>((_resolve, reject) => {
    note('waiting');
    let settled = false;
    let gaveUp = false;
    loading.then(() => { settled = true; }, () => { settled = true; });
    const probe = async () => {
      if (settled && !gaveUp) return;
      if (!(await serverAnswers())) { note('silent'); if (gaveUp || !settled) setTimeout(probe, gaveUp ? retryEveryMs : probeEveryMs); return; }
      if (settled && !gaveUp) return;
      // 4166: held by a call — wait it out, then reload. The load error here
      // was final: React's lazy keeps a rejected piece until the page starts
      // fresh, so a hang first met while a call rang (the ring preloads the
      // chat) left the chat dead and every later call unanswerable — kind's
      // calls to elternteil's iPhone, 31.10, piece pending 681 s.
      if (stallReloadHeld()) { note('held'); setTimeout(probe, gaveUp ? retryEveryMs : probeEveryMs); return; }
      if (mayReloadForStalledChunk()) {
        note('reloading');
        location.reload();
        return; // absichtlich offen — der Neustart kommt
      }
      note('braked');
      if (!gaveUp) {
        gaveUp = true;
        reject(markScreenLoadError(new Error(`piece hung ${Math.round(stallMs / 1000)}+ s with the server answering`)));
      }
      setTimeout(probe, retryEveryMs);
    };
    setTimeout(probe, stallMs);
  });
}

let testPiecesWatched = false;

/**
 * 6721: a test-mode piece (`test-start`, `TestModeHost`) could not be loaded at
 * this start. kind2's page was renewed while its line was down (22.12.): the
 * service worker answered with the cached page, the test pieces are not in the
 * precache, and the page ran on as the plain playground — for as long as it
 * stayed open, since `lazy()` keeps a rejection and the start asks only once.
 * So: ask until the server answers, then reload — never in a call, at most once
 * per `STALL_RELOAD_GAP_MS`. Called only behind `TEST_APP` (dev's bundle).
 */
export function reloadForTestPieces(err: unknown): void {
  if (testPiecesWatched) return;
  testPiecesWatched = true;
  console.warn('[testmode] a piece did not load - reloading once the server answers', err);
  const probe = async () => {
    if (await serverAnswers() && !stallReloadHeld() && mayReloadForStalledChunk()) {
      location.reload();
      return;
    }
    setTimeout(probe, STALL_RETRY_EVERY_MS);
  };
  setTimeout(probe, STALL_PROBE_EVERY_MS);
}

/** Marks an error as „this piece could not be LOADED" (3200, audit P3-2). */
const SCREEN_LOAD_ERROR = Symbol("aregoland.screenLoad");

/**
 * Tags a failed import, so `ScreenLoadBoundary` can tell it from a screen that
 * crashed in its own render — only the first is helped by a reload or by the
 * network. A non-object rejection is wrapped, since a symbol cannot sit on it.
 */
function markScreenLoadError(err: unknown): object {
  const tagged = err && typeof err === "object" ? err : new Error(String(err));
  (tagged as Record<symbol, unknown>)[SCREEN_LOAD_ERROR] = true;
  return tagged;
}

export function isScreenLoadError(err: unknown): boolean {
  return !!err && typeof err === "object" && (err as Record<symbol, unknown>)[SCREEN_LOAD_ERROR] === true;
}

/**
 * Ein Bildschirm-Stück im Voraus holen. Fehler werden geschluckt: das hier ist
 * reine Beschleunigung — kommt das Stück nicht, holt `lazy()` es später erneut
 * und zeigt so lange den Ladezustand. Der Start darf davon NIE abhängen.
 */
export function preloadScreen(screen: string | null | undefined): void {
  if (!screen) return;
  // 2947d/f: a screen behind an age tile is not even downloaded for an account
  // below its level (Aras 2943s) — a stale spot, return target or a guardian's
  // start screen must not fetch its code at every boot.
  if (isScreenFskBlocked(screen)) return;
  const load = (SCREEN_CHUNKS as Record<string, (() => Promise<unknown>) | undefined>)[screen];
  if (!load) return;
  try {
    void load().catch(() => { /* siehe oben — nur eine Vorabladung */ });
  } catch { /* dito */ }
}

/**
 * Auf welchem Bildschirm landet der Nutzer gleich?
 *
 * Es gibt drei Wege dorthin, und sie gelten in dieser Reihenfolge — dieselbe,
 * nach der sich App.tsx richtet:
 *
 *  1. Eine angetippte Benachrichtigung (bei aktiver App-Sperre nicht, dann kommt
 *     erst der Sperrbildschirm — genauso wie in App.tsx).
 *  2. Der gemerkte letzte Ort — nur im selben Lauf, nie nach einem Neustart
 *     (4872, `ui-restore`).
 *  3. Die Einstellung „Startbildschirm".
 *
 * Greift keiner, kommt `null` zurück: dann bleibt es bei der Startseite, und die
 * liegt ohnehin fest im Start-Stück.
 *
 * Reine Entscheidung ohne Nachladen — getrennt, damit die Reihenfolge prüfbar
 * ist, ohne einen ganzen Bildschirm zu laden (tests/bundle-split.smoke.mjs).
 */
export function landingScreen(): string | null {
  try {
    const fromNotification = isAppLockActive() ? null : notificationStartState()?.screen;
    if (fromNotification) return fromNotification;

    const fromSpot = readSpot()?.screen;
    if (fromSpot) return fromSpot;

    // The setting under its current name (old names like „community" mean
    // „spaces"; the table is the core's, `start-screen.ts`).
    return storedStartScreen();
  } catch {
    // Kein Speicher-Zugriff, kaputter Wert — dann eben ohne Vorabladung.
    return null;
  }
}

/**
 * Den Bildschirm vorab holen, auf dem der Nutzer gleich landet.
 *
 * Aufgerufen aus `main-app.tsx` kurz VOR dem ersten Malen: dort stehen alle drei
 * Quellen fest (die Hülle hat ihr Benachrichtigungs-Ziel abgeliefert), und das
 * Laden überlappt mit Reacts erstem Durchlauf statt danach zu beginnen.
 *
 * 2942ac: `isReachable` is the tile gate (`isTileReachable`). A screen this
 * account does not get is not fetched ahead either — App.tsx sends it home
 * anyway, and a chunk above the device's level must not even be loaded. The
 * parameter is required so the gate cannot be left out at the call site; it is
 * passed in rather than imported to keep `landingScreen` a pure decision.
 */
export function preloadLandingScreen(isReachable: (screen: string) => boolean): void {
  const screen = landingScreen();
  if (screen && isReachable(screen)) preloadScreen(screen);
}
