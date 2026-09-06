import { test, expect, type Page } from '@playwright/test';
import { waitForAppCss } from './stable-box';

/**
 * Der offene Schlüssel-Wechsel steht in der Geräte-Liste (Deckblatt 1531, S6),
 * am echt gerenderten `CloudDeviceBackupTab`.
 *
 * Der Befund, den dieser Test festnagelt (Messung 1531a/c): Wird ein Gerät
 * entfernt, wechselt NUR das Gerät, an dem jemand steht, sofort auf das frische
 * Konto-Geheimnis. Die übrigen bekommen es erst bei ihrem nächsten direkten
 * Treffen mit genau diesem Gerät. Bis dahin ist bei ihnen der alte Schlüssel in
 * Gebrauch — und den kennt auch das entfernte Gerät. Das ist ein herabgesetzter
 * Sicherheits-Zustand; gemessen kam er in KEINER Oberfläche vor.
 *
 * Warum als Browser-Lauf und nicht nur als Smoke: Der Smoke
 * (`account-secret-grace.smoke.mjs`) prüft die Verdrahtung im Quelltext — dass
 * die Seite die Pendenz liest und den Schlüssel nennt. Ob die Karte dann auch
 * WIRKLICH auf dem Schirm steht, sagt das nicht; eine Bedingung daneben, ein
 * ausgeblendeter Zweig, und die Verdrahtung stimmt weiter, während niemand etwas
 * sieht. S6 verlangt das Sichtbare, nicht die Absicht.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

/**
 * Der ERSTE Mount gegen einen kalten Dev-Server sprengt das 30-s-Budget: Vite
 * transformiert dabei den ganzen Abhängigkeits-Baum von `CloudDeviceBackupTab`
 * auf einmal. Gemessen im selben Arbeitsordner, Zwischenspeicher gelöscht und
 * Server neu gestartet: kalt 34,6 s, warm 4–7 s. Also die dreifache Frist
 * (Playwright-Standard `test.slow()`, 90 s) statt einer eigenen Zahl.
 *
 * NICHT darauf verlassen, dass „vorher schon jemand den Server warmgelaufen
 * hat": Im Gate liegen 96 Specs, und welche zuerst dran ist, ist keine Zusage.
 * Ein Lauf, der nur grün ist, weil ein anderer vor ihm lief, ist genau die
 * bequem gelegte Vorbedingung, an der ein Prüflauf wertlos wird.
 */
test.beforeEach(() => test.slow());

const OWN = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const WAITING = 'd4d4d4d4d4d4d4d4d4d4d4d4';

const OWN_NAME = 'Dieses Pruefgeraet Hier';
const WAITING_NAME = 'Wartendes Geraet Sieben';

/**
 * Identität, Anker und Roster VOR dem App-Start legen (gleicher Grund wie in
 * `device-list-cluster.spec.ts`: der Boot schreibt sonst den selbst erkannten
 * Namen). `pending` trägt das Gerät, das den frischen Schlüssel noch nicht hat.
 */
async function mount(page: Page, pendingTargets: string[]): Promise<void> {
  await page.addInitScript(([own, waiting, ownName, waitingName, targets]) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({
      deviceId: own,
      publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
      keyType: 'jwk',
      displayName: 'Prüf-Gerät',
      createdAt: '2026-01-01T00:00:00.000Z',
    }));
    localStorage.setItem('aregoland_eudi_hash', 'hash-1531');
    localStorage.setItem('aregoland_own_device_profile', JSON.stringify({
      name: ownName, kind: 'desktop', profileAt: '2026-01-01T00:00:00.000Z',
    }));
    const entry = (deviceId: string, name: string) => ({
      deviceId, publicKeyJwk: {}, isMain: false,
      updatedAt: '2026-01-01T00:00:00.000Z',
      name, kind: 'desktop', profileAt: '2026-01-01T00:00:00.000Z',
    });
    localStorage.setItem('aregoland_account_devices', JSON.stringify({
      [own]: entry(own, ownName),
      [waiting]: entry(waiting, waitingName),
    }));
    if ((targets as string[]).length) {
      localStorage.setItem('aregoland_account_secret_rotation_pending', JSON.stringify({
        rotatedAt: '2026-01-01T00:00:00.000Z',
        targets,
      }));
    }
  }, [OWN, WAITING, OWN_NAME, WAITING_NAME, pendingTargets] as const);

  await page.route('**/identity/list', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        linked_identities: [OWN, WAITING].map((device_id) => ({
          device_id,
          is_separated: false,
          device_name: null,
          created_at: '2026-01-01T00:00:00.000Z',
          last_seen_at: '2026-01-01T00:00:00.000Z',
        })),
      }),
    });
  });
  await page.goto('/');
  await page.evaluate(async () => {
    let m: typeof import('./device-list-cluster.mount');
    try {
      m = await import('/tests/device-list-cluster.mount.ts');
    } catch {
      m = await import('/tests/device-list-cluster.mount');
    }
    await m.mountDeviceList();
  });
  await waitForAppCss(page);
}

function list(page: Page) {
  return page.locator('#device-list-host');
}

/** Die Karte selbst — über ihren Titel, nicht über eine Klasse. */
function card(page: Page) {
  return list(page).getByText('Schlüssel-Wechsel steht noch aus');
}

test('offener Wechsel steht mit Namen in der Geräte-Liste', async ({ page }) => {
  await mount(page, [WAITING]);
  await expect(card(page)).toBeVisible();
  // Der Name gehört dazu — „ein Gerät" wäre keine Auskunft.
  await expect(list(page).getByText(WAITING_NAME, { exact: false }).first()).toBeVisible();
});

test('ohne offene Pendenz steht die Karte NICHT da', async ({ page }) => {
  // Gegenprobe. Ohne sie misst der Lauf nur, dass irgendwo ein Text steht — eine
  // Fassung, die die Karte IMMER zeigt, wäre genauso grün und würde einen
  // herabgesetzten Zustand behaupten, den es gar nicht gibt (S7).
  await mount(page, []);
  await expect(card(page)).toHaveCount(0);
});

test('die Karte lässt sich nicht wegklicken', async ({ page }) => {
  // S6: kein stilles Herabstufen. Die Notizen daneben sind Nachrichten über
  // etwas Geschehenes und dürfen weg; das hier ist ein LAUFENDER Zustand und
  // geht von selbst, wenn das letzte Gerät quittiert hat. Ein Wegklicken-Knopf
  // wäre genau der Schalter, der den Zustand verschwinden lässt, ohne ihn zu
  // beenden.
  await mount(page, [WAITING]);
  const box = list(page).locator('[role="status"]').filter({ hasText: 'Schlüssel-Wechsel steht noch aus' });
  await expect(box).toHaveCount(1);
  await expect(box.getByRole('button')).toHaveCount(0);
});

test('der Zustand ist als Status ausgezeichnet (R5)', async ({ page }) => {
  // Ein Screenreader muss ihn mitbekommen, ohne dass jemand die Seite absucht.
  await mount(page, [WAITING]);
  await expect(
    list(page).locator('[role="status"]').filter({ hasText: 'Schlüssel-Wechsel steht noch aus' }),
  ).toBeVisible();
});
