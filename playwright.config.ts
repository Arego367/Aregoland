import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 30_000,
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
    baseURL: 'http://127.0.0.1:5173',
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
    url: 'http://127.0.0.1:5173',
    ignoreHTTPSErrors: true,
    reuseExistingServer: true,
    timeout: 15_000,
  },
});
