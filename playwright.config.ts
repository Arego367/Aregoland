import { defineConfig } from '@playwright/test';
import { testDevServerPort, testDevServerUrl } from './dev-server';

// Adresse aus DIESEM Checkout ableiten — dieselbe Quelle, aus der auch
// vite.config.ts seinen Port nimmt. Sonst fragt Playwright einen Port ab, auf dem
// der Server eines anderen Arbeitsordners antwortet, und misst dessen Code.
//
// Bewusst der TEST-Port und nicht der Menschen-Port: ein Playwright-Lauf fasst
// den geteilten 5173 nie an, auch nicht im Haupt-Checkout. Jede von Hand
// angelegte Repo-Kopie beansprucht diesen Port ebenfalls — und hat damit am
// 03.09.2026 das Deploy-Gate für alle gestoppt (Fehler #108). Volle Begründung
// im Kopf von dev-server.ts.
const DEV_SERVER_PORT = testDevServerPort(import.meta.dirname);
const DEV_SERVER_URL = testDevServerUrl(import.meta.dirname);

export default defineConfig({
  testDir: './tests',
  timeout: 30_000,
  // Sicherheitsnetz gegen genau diese Verwechslung: fragt VOR allen Tests den
  // Server unter baseURL nach seinem Checkout und bricht ab, wenn es nicht dieser
  // Arbeitsordner ist. Der abgeleitete Port allein reicht nicht — zwei Worktrees
  // können auf denselben Port fallen.
  globalSetup: './tests/assert-own-dev-server.ts',
  // 508d: Der Anruf-Regressionstest war im CI sporadisch rot (z.B. call-e2e.spec
  // "Voller Anruf … aktiv"), lokal beim Wiederholen aber grün — ein echter Flaky.
  // Ursache: die Anruf-Tests bauen ECHTE WebRTC-Verbindungen auf; laufen mehrere
  // davon parallel (Standard: 4 Worker auf dem 8-Kern-Server), hungert die CPU und
  // der Verbindungsaufbau überschreitet vereinzelt das 15-s-Fenster. Im CI darum
  // weniger Worker (weniger gleichzeitige WebRTC-Last = Grundursache entschärft)
  // plus Playwrights Standard-Retries als Sicherheitsnetz für den Rest. Ein
  // echter Bruch fällt 3× durch → rot; ein Flaky läuft beim Retry grün und wird
  // im Log als "flaky" markiert. Lokal (kein CI) bleibt alles deterministisch.
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  use: {
    baseURL: DEV_SERVER_URL,
    // Card 0.31: Ohne gemerkte Sprach-Wahl kommt beim Start die SPRACHWAHL statt
    // der App — richtig so für ein frisches Gerät, aber für die Prüfläufe der
    // falsche Ausgangspunkt: sie messen die laufende App, nicht die Erst-
    // Einrichtung. Darum startet jeder Lauf wie ein Gerät, auf dem die Wahl
    // längst getroffen ist (Deutsch). Die Erst-Einrichtung selbst prüft
    // `tests/language-setup.spec.ts` — der Lauf räumt den Schlüssel dafür
    // ausdrücklich weg.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: DEV_SERVER_URL,
          // 0.1.92: ohne eigene Wahl folgt die App dem Gerät, und das Prüf-
          // Gerät ist hell. Die Läufe stehen darum auf einer gespeicherten
          // Wahl „Dunkel" — der Ausgangspunkt, den sie vorher durch den festen
          // Dunkel-Default hatten. Bewusst KEIN `colorScheme: 'dark'`: das
          // ändert mehr als die Klasse (gemessen: space-look.spec.ts kippt).
          localStorage: [
            { name: 'aregoland_language', value: 'de' },
            { name: 'aregoland_dark_mode', value: 'dark' },
          ],
        },
      ],
    },
    headless: true,
    ignoreHTTPSErrors: true,
    screenshot: 'only-on-failure',
    permissions: ['camera', 'microphone'],
    launchOptions: {
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    },
  },
  webServer: {
    command: 'pnpm dev',
    url: DEV_SERVER_URL,
    ignoreHTTPSErrors: true,
    // Der Kind-Prozess muss auf GENAU diesen Port horchen. Ohne das läse
    // vite.config.ts über devServerPort() den MENSCHEN-Port ab — im Haupt-Checkout
    // also 5173 — und Playwright wartete auf einer Adresse, an der nie jemand
    // aufmacht. `VITE_PORT` sticht beide Vergaben (dev-server.ts), ist hier auf
    // das Kind beschränkt und lässt einen von außen gesetzten Wert unberührt:
    // steht er schon in der Umgebung, gibt testDevServerPort() ihn ohnehin zurück.
    env: { ...(process.env as Record<string, string>), VITE_PORT: String(DEV_SERVER_PORT) },
    // Bleibt an, hat aber nur noch einen Fall: einen Dev-Server, der aus DIESEM
    // Checkout auf DIESEM Port schon läuft (zwei Läufe hintereinander, oder im
    // Worktree der eigene `pnpm dev` — dort ist der Test-Port derselbe). Der
    // systemd-Dienst auf 5173 wird bewusst nicht mehr mitgenommen; er gehört zwar
    // zum Haupt-Checkout, aber der Port ist der, den jede fremde Kopie ebenfalls
    // beansprucht. Der Kaltstart kostet Sekunden, die Verwechslung kostete den
    // Deploy für alle. Dass wirklich der eigene Server antwortet, sichert
    // weiterhin globalSetup ab — hier wird nichts blind genommen.
    reuseExistingServer: true,
    // 1613 — DIE AUSGABE DES DEV-SERVERS GEHÖRT INS PROTOKOLL. Playwright wirft
    // seinen `stdout` sonst weg (Voreinstellung `ignore`), `stderr` nicht.
    //
    // Genau daran ist Fehler #107 hängengeblieben: drei Tests fielen in sieben
    // Sekunden mit `Failed to fetch dynamically imported module` um, das Gate
    // war rot, der Deploy für alle gestoppt — und WARUM der Dev-Server das Modul
    // nicht lieferte, stand nirgends. Die Gegenprobe, dass dieser Weg wirklich
    // trägt: `stderr` ist schon offen, in 111 Gate-Protokollen der letzten Woche
    // stehen `[WebServer]`-Zeilen (die BABEL-Notiz zu SpacesScreen.tsx). Im roten
    // Lauf war es genau EINE, eine Minute vor dem Aussetzer — Vite hat also
    // keinen Fehler gemeldet. Was fehlt, ist der Info-Kanal: Vite schreibt
    // Neu-Bündelung der Abhängigkeiten, Neustart nach Konfig-Änderung und
    // „page reload" nach `stdout`. Ohne ihn ist jede Untersuchung wieder eine
    // Vermutung (A17).
    //
    // Kosten: ein paar Zeilen je Lauf. Vite protokolliert im Betrieb keine
    // einzelnen Anfragen, nur Ereignisse — und ein Ereignis ist hier genau das,
    // was wir sehen wollen.
    stdout: 'pipe',
    // Der Kaltstart ist der Regelfall, nicht die Ausnahme (siehe oben), und beim
    // ersten Start in einem Arbeitsordner bündelt Vite die Abhängigkeiten vor.
    // Die alten 15 s trugen nur, solange immer schon ein warmer Server lief.
    timeout: 60_000,
  },
});
