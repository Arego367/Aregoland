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
import { isScreenFskBlocked } from '@/app/lib/fsk-catalog';

export const SCREEN_CHUNKS = {
  calendar: () => import('@/app/components/CalendarScreen'),
  chatConversation: () => import('@/app/components/ChatScreen'),
  cloud: () => import('@/app/components/CloudScreen'),
  diary: () => import('@/app/components/DiaryScreen'),
  discover: () => import('@/app/components/DiscoverScreen'),
  family: () => import('@/app/components/settings/FamilyTab'),
  groupProfile: () => import('@/app/components/GroupProfileScreen'),
  help: () => import('@/app/components/HelpScreen'),
  kreis: () => import('@/app/components/KreisScreen'),
  menschen: () => import('@/app/components/MenschenScreen'),
  money: () => import('@/app/components/MoneyScreen'),
  profile: () => import('@/app/components/ProfileScreen'),
  qrcode: () => import('@/app/components/QRCodeScreen'),
  settings: () => import('@/app/components/SettingsScreen'),
  spaces: () => import('@/app/components/SpacesScreen'),
  weather: () => import('@/app/components/WeatherScreen'),
  world: () => import('@/app/components/WorldScreen'),
};

/** Legacy-Namen des gespeicherten Start-Bildschirms (wie in App.tsx). */
const START_SCREEN_ALIASES: Record<string, string> = {
  community: 'spaces', chatList: 'menschen', chats: 'menschen',
  people: 'menschen', contacts: 'menschen', calls: 'menschen', connect: 'discover',
};

declare const __BUILD_COMMIT__: string;

/** Merker, dass wegen eines fehlenden Stücks schon einmal neu geladen wurde. */
const RELOAD_MARKER = 'aregoland_chunk_reload';

const buildCommit = (): string =>
  typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : 'unknown';

/**
 * Darf wegen eines nicht ladbaren Stücks einmal neu geladen werden?
 *
 * Der Fall, um den es geht: Nach einem Update liegen auf dem Server nur noch
 * die NEUEN Dateinamen — die alten sind weg und antworten mit 404 (am Server
 * nachgemessen). Eine Seite, die noch vom alten Stand läuft, kennt aber nur die
 * alten Namen. Ein frischer Start holt die neue `index.html` und damit die
 * neuen Namen; danach lädt der Bildschirm ganz normal.
 *
 * Zwei Bremsen gegen eine Neulade-Schleife:
 *  - Nur mit Netz. Ohne Netz brächte ein Neustart nichts, er nähme dem Nutzer
 *    nur die laufende Sitzung.
 *  - Höchstens einmal pro Bau-Stand. Der Merker trägt den Bau-Stand, unter dem
 *    er gesetzt wurde: der alte Stand lädt einmal neu, und schlägt es im neuen
 *    Stand wieder fehl, bekommt der auch genau einen Versuch. Danach ist Schluss
 *    und der Nutzer sieht eine Erklärung statt einer blinkenden Seite.
 */
function darfNeuLaden(): boolean {
  try {
    if (navigator.onLine === false) return false;
    if (sessionStorage.getItem(RELOAD_MARKER) === buildCommit()) return false;
    sessionStorage.setItem(RELOAD_MARKER, buildCommit());
    return true;
  } catch {
    // Kein Sitzungs-Speicher — dann lieber gar nicht neu laden, als es ohne
    // Bremse zu tun.
    return false;
  }
}

/**
 * Umhüllt einen Lade-Aufruf für `lazy()` und fängt den einen Fall ab, in dem
 * das Aufteilen sonst zum Fehler wird: Das Stück ist auf dem Server nicht mehr
 * da, weil inzwischen ein Update ausgeliefert wurde (siehe `darfNeuLaden`).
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
export function withChunkRecovery<T>(load: () => Promise<T>): () => Promise<T> {
  return () => load().catch((err) => {
    if (darfNeuLaden()) {
      location.reload();
      return new Promise<T>(() => { /* absichtlich offen — der Neustart kommt */ });
    }
    throw err;
  });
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
 *  2. Der gemerkte letzte Ort (12 Stunden, `ui-restore`).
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

    const saved = localStorage.getItem('aregoland_start_screen');
    return saved ? (START_SCREEN_ALIASES[saved] ?? saved) : null;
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
