import { expect, type Page } from '@playwright/test';
import { test } from './fixtures/account-fixture';

/**
 * S16 am Beglaubigungs-Hinweis: hinter einer Sperre steht er NICHT im
 * Zugänglichkeits-Baum (Aufgabe 1562, Card 4.79).
 *
 * WARUM DIESER LAUF ÜBERHAUPT EXISTIERT. Der `GuardianCertBanner` steht seit
 * 1562 app-weit, über jedem Bildschirm. Anders als seine beiden Nachbarn
 * (`DeviceUnlistedBanner`, `ProofMissingBanner`, die nur über DIESES Gerät
 * reden) sagt er etwas über eine BEZIEHUNG: „damit dein Kind …" verrät, dass
 * dieser Mensch ein Kind hat; der Kontakt-Wortlaut, dass er Kontakte hat.
 * Gemessen (Befund des Testers, 1562ae): optisch deckte jede Sperre voll — im
 * Vorlese-Baum stand er trotzdem, und als `aria-live` wurde er dort ANGESAGT.
 * Er entsteht dort sogar WÄHREND der Sperre: kommt ein Zweitgerät dazu, während
 * das Gerät in der Tasche liegt, erfährt es jeder, der es in der Hand hält.
 * Das ist **S16** — ohne Entsperren sieht niemand etwas.
 *
 * WARUM NICHT IN DER BAUFORM DER NACHBARN. `device-unlisted-banner.spec.ts`
 * montiert seine Komponente einzeln in einen Test-Wirt; die App bootet dort gar
 * nicht, es gibt also keine Sperre, und die Zusicherung ließe sich nicht einmal
 * stellen. Dasselbe gilt für alle vier bestehenden Sperr-Läufe im Gate
 * (`lock-screen`, `lock-emergency`, `unlock-secret-ui`, `app-lock-settings`).
 * Und `lock-screen.spec.ts` prüft den TABULATOR — der kommt gemessen nicht an
 * den Knopf heran, während der Vorlese-Baum ihn trug. Das bestehende Netz misst
 * also genau die Ebene, die durchgeht. Darum hier: echte App, echte Sperre,
 * gefragt wird der Baum, den eine Vorlese-Hilfe benutzt.
 *
 * WAS DIESER LAUF NICHT IST: eine Quelltext-Prüfung. Er liest keine Zeile
 * `App.tsx`, hängt an keinem Bezeichner und an keiner JSX-Form — er fragt das
 * Ergebnis im Browser. Ein Umbau, der die Zusage hält, macht ihn nicht rot.
 *
 * GRENZEN, benannt statt zugedeckt:
 *  - Die **Geräte-Sperre** (z-90) ist unter `vite dev` nicht herstellbar: ihr
 *    Netz-Riegel (`installDeviceLockNetworkGate`) kappt `fetch`/`WebSocket`, und
 *    der Dev-Server lädt seine Bildschirm-Stücke über genau dieses Netz nach —
 *    die App stirbt beim Aufbau statt zu sperren. Der Tester hat es in fünf
 *    Anläufen nicht hinbekommen (1562ao). Sie ist der erste Term derselben
 *    Oder-Kette, deren übrige drei hier gefahren werden; dass sie darin steht,
 *    ist ablesbar, nicht gemessen.
 *  - Keine echte Vorlese-Hilfe. Gefragt ist der Baum, den sie benutzt — nicht
 *    TalkBack oder VoiceOver selbst.
 *  - Vier weitere Vollbild-Überlagerungen (Onboarding, Profil-Wähler, die zwei
 *    Update-Zwänge) decken ebenfalls, sind aber KEINE Sperren: wer sie sieht,
 *    ist längst drin. Sie stehen darum bewusst nicht im Riegel und nicht hier.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts).
 */

/** Der Wortlaut, an dem die Beziehung hängt — genau der darf nicht durchkommen. */
const VERRAET_KIND = 'dein Kind';
const HINWEIS_TITEL = 'Gerät für dein Kind bestätigen';

/**
 * Die Welt, in der der Hinweis fällig ist: Fingerabdruck-Konto, kein
 * Kind-Konto, ein verknüpftes Kind, ein ZWEITES eigenes Gerät, keine gültige
 * Beglaubigung. Genau die vier Vorbedingungen aus `device-cert-hint.ts`.
 */
async function hinweisFaelligMachen(page: Page): Promise<void> {
  await page.evaluate(() => {
    const roh = localStorage.getItem('aregoland_identity');
    if (!roh) throw new Error('Aufbau: keine Identität im Speicher');
    const id = JSON.parse(roh);
    id.keyType = 'webauthn';           // Fingerabdruck-Konto
    id.credentialId = 'test-credential';
    delete id.is_child;
    localStorage.setItem('aregoland_identity', JSON.stringify(id));

    localStorage.setItem('aregoland_linked_children',
      JSON.stringify([{ childId: 'kind-1', displayName: 'Test-Kind' }]));

    // Ein zweites eigenes Gerät. Für die Hinweis-Bedingung zählt nur, DASS es
    // eines gibt — sie liest die Liste, sie prüft keine Schlüssel.
    const fremdeId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    localStorage.setItem('aregoland_account_devices', JSON.stringify({
      [id.deviceId]: { deviceId: id.deviceId, publicKeyJwk: id.publicKeyJwk, isMain: true, updatedAt: '2026-02-01T00:00:00.000Z' },
      [fremdeId]: { deviceId: fremdeId, publicKeyJwk: id.publicKeyJwk, isMain: false, updatedAt: '2026-02-01T00:00:00.000Z' },
    }));

    localStorage.removeItem('aregoland_account_key_cert');
  });
}

/** Der Baum, den eine Vorlese-Hilfe benutzt — die ganze Seite. */
async function vorleseBaum(page: Page): Promise<string> {
  return page.locator('body').ariaSnapshot();
}

test('S16: der Beglaubigungs-Hinweis steht hinter keiner Sperre im Vorlese-Baum', async ({ useAccount }) => {
  const page = await useAccount('cert-hint-locked');

  // ── Vorbedingung: OHNE Sperre steht er da ────────────────────────────────
  // Ohne diese Zeile wäre alles darunter trivial wahr: ein Aufbau, der den
  // Hinweis gar nicht erst erzeugt, besteht jede Abwesenheits-Prüfung. Genau
  // die Falle, an der ein Negativ-Test still grün wird.
  await hinweisFaelligMachen(page);
  await page.reload();
  await expect(page.getByText(HINWEIS_TITEL)).toBeVisible({ timeout: 15_000 });
  const offen = await vorleseBaum(page);
  expect(offen, 'Vorbedingung: ohne Sperre steht der Hinweis im Vorlese-Baum').toContain(VERRAET_KIND);

  // ── 1. PIN-Sperre (z-80) ─────────────────────────────────────────────────
  await page.evaluate(() => localStorage.setItem('aregoland_app_lock',
    JSON.stringify({ pin: { saltB64: 'c2FsdA==', hashB64: 'aGFzaA==', iters: 200000 } })));
  await page.reload();
  await page.waitForTimeout(2000);
  const beiPin = await vorleseBaum(page);
  expect(beiPin, 'PIN-Sperre: der Hinweis darf nicht im Vorlese-Baum stehen').not.toContain(HINWEIS_TITEL);
  expect(beiPin, 'PIN-Sperre: die Beziehung darf nicht durchkommen').not.toContain(VERRAET_KIND);

  // ── 2. Selbst-Sperre des Kontos (z-70) ───────────────────────────────────
  // Die hatte niemand gemessen — sie stand im Riegel, weil ich die Overlays
  // aufgezählt habe. Hier wird sie gefahren.
  await page.evaluate(() => {
    localStorage.removeItem('aregoland_app_lock');
    localStorage.setItem('aregoland_self_lock', JSON.stringify({ at: Date.now() }));
  });
  await page.reload();
  await page.waitForTimeout(2000);
  const beiSelbst = await vorleseBaum(page);
  expect(beiSelbst, 'Selbst-Sperre: der Hinweis darf nicht im Vorlese-Baum stehen').not.toContain(HINWEIS_TITEL);
  expect(beiSelbst, 'Selbst-Sperre: die Beziehung darf nicht durchkommen').not.toContain(VERRAET_KIND);

  // ── 3. Sicherheits-Gate (z-75, „kein Internet") ──────────────────────────
  // Das ist die Sperre, an der der erste Entwurf des Riegels durchfiel:
  // `isAppLockedNow()` ist hier `false`, und der Hinweis stand weiter im Baum.
  //
  // `navigator.onLine` wird nachgestellt statt das echte Netz gekappt — genau
  // aus dem Grund, den `security-gate-574e.spec.ts` ausführlich nennt: unter
  // `vite dev` holt die App ihren eigenen Quelltext über dieses Netz nach.
  await page.evaluate(() => {
    localStorage.removeItem('aregoland_self_lock');
    localStorage.setItem('aregoland_security_lock', JSON.stringify({
      offlineLockEnabled: true, lastContactLockEnabled: false,
      lastContactWindowMs: 86_400_000, lastContactEudiEnabled: false,
    }));
  });
  await page.addInitScript(() => {
    Object.defineProperty(window.navigator, 'onLine', { get: () => false, configurable: true });
  });
  await page.reload();
  await page.waitForTimeout(2000);
  const beiGate = await vorleseBaum(page);
  expect(beiGate, 'Sicherheits-Gate: der Hinweis darf nicht im Vorlese-Baum stehen').not.toContain(HINWEIS_TITEL);
  expect(beiGate, 'Sicherheits-Gate: die Beziehung darf nicht durchkommen').not.toContain(VERRAET_KIND);
});
