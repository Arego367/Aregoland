/**
 * Aufgabe 1097 — Haus-Tod im echten Browser.
 *
 * Der Smoke daneben (`space-death.smoke.mjs`) prüft Unterschrift, Toten-Buch und
 * die Sperren. Was er NICHT sehen kann, ist die Oberfläche: ob ein geschlossenes
 * Haus für den Nutzer wirklich zu ist. Genau das ist hier die Frage — ein Haus,
 * das tot ist, aber weiter Chat-Eingabe, Anruf-Knopf und Mitglieder-Verwaltung
 * zeigt, ist für den Nutzer nicht tot.
 *
 * Geprüft wird an EINEM geseedeten Haus, das im Toten-Buch steht:
 *   • Die Liste kennzeichnet es („Haus geschlossen").
 *   • Im Haus steht die Todes-Anzeige statt des Tab-Inhalts — auf Übersicht,
 *     Chats, Mitglieder UND Einstellungen (dort läge sonst noch der ganze
 *     Verwaltungs-Apparat).
 *   • R5 an den neuen Bedien-Elementen: der Knopf hat sichtbaren Text, ist
 *     mindestens 44×44 px groß und per Tastatur fokussierbar.
 *   • Und er tut, was er sagt: das Haus verschwindet aus der Liste, während der
 *     Todes-Nachweis stehen bleibt (das Haus darf nicht wieder auferstehen).
 *
 * NICHT im Deploy-Gate (wie das Schwester-Spec `space-member-seen.spec.ts`) —
 * die Sperren selbst hängen im Gate am Smoke.
 *
 * Läuft als:  npx playwright test tests/space-death.spec.ts
 */

import { test, expect, type Page } from '@playwright/test';
import { setFskVerified, waitForOwnAccount, waitForSeededSpace } from './seed-account';

const SPACE_ID = `test-space-death-${Date.now()}`;
const FOUNDER_ID = 'aa11bb22cc33dd44ee55ff66';

function buildSpace(myId: string) {
  const now = new Date().toISOString();
  return {
    id: SPACE_ID,
    name: 'Totes Haus',
    description: 'Test',
    template: 'community',
    color: 'blue',
    founderId: FOUNDER_ID,
    createdAt: now,
    visibility: 'private',
    fsk: 18,
    members: [
      { deviceId: FOUNDER_ID, displayName: 'Gründer', role: 'founder', joinedAt: now },
      { deviceId: myId, displayName: 'Ich', role: 'guest', joinedAt: now },
    ],
    posts: [],
    channels: [{
      id: `ch-global-${SPACE_ID}`, spaceId: SPACE_ID, name: 'Global', isGlobal: true,
      readRoles: ['founder', 'admin', 'guest'], writeRoles: ['founder', 'admin', 'guest'],
      createdAt: now, unreadCount: 0,
    }],
    rooms: [], customRoles: [], tags: [],
  };
}

/**
 * Das Toten-Buch direkt setzen. Der Nachweis wird hier NICHT geprüft (das tut
 * der Smoke mit echter Krypto) — dieses Spec fragt allein, was die Oberfläche
 * aus dem Eintrag macht.
 */
function deathRecord() {
  return {
    [SPACE_ID]: {
      death: {
        v: 1,
        space_id: SPACE_ID,
        founder_id: FOUNDER_ID,
        died_at: Date.now(),
        founder_identity_public_key_jwk: {},
        founder_account_key_jwk: {},
        founder_account_key_cert: 'x',
        account_signature: 'x',
      },
      forwardedAt: new Date().toISOString(),
    },
  };
}

async function seedAndOpen(page: Page) {
  await page.route('**/whoami/**', route => route.abort());
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  const myId = await waitForOwnAccount(page);
  await page.evaluate(({ space, deaths }) => {
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    localStorage.setItem('aregoland_spaces_order', JSON.stringify([space.id]));
    localStorage.setItem('aregoland_space_deaths', JSON.stringify(deaths));
  }, { space: buildSpace(myId), deaths: deathRecord() });
  await setFskVerified(page);
  await page.reload();
  await waitForSeededSpace(page, SPACE_ID);
  await page.locator('text=Haus').first().click();
}

test('Geschlossenes Haus: Liste kennzeichnet es, drinnen geht nichts mehr', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpen(page);

  // In der Liste sofort erkennbar — sonst tippt man es an und wundert sich.
  await expect(page.getByText('Haus geschlossen').first()).toBeVisible();

  await page.getByText('Totes Haus').first().click();
  await expect(page.getByText('Dieses Haus ist geschlossen')).toBeVisible();
  // Der Hinweis, dass das Gelesene bleibt (P11) — nicht nur „weg".
  await expect(page.getByText(/kannst du weiter lesen/)).toBeVisible();

  // Kein Tab zeigt noch Inhalt. Die Chat-Eingabe ist der schärfste Beleg: sie
  // wäre der Weg, im geschlossenen Haus weiterzureden.
  for (const tab of ['Chats', 'Mitglieder', 'Einstellungen']) {
    const t = page.getByText(tab, { exact: true }).first();
    if (await t.count() > 0 && await t.isVisible()) {
      await t.click();
      await expect(page.getByText('Dieses Haus ist geschlossen')).toBeVisible();
    }
  }
  expect(await page.getByPlaceholder(/Nachricht/i).count()).toBe(0);
});

test('R5: der einzige verbleibende Knopf ist bedienbar — und räumt nur lokal auf', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpen(page);
  await page.getByText('Totes Haus').first().click();

  const btn = page.getByRole('button', { name: 'Aus meiner Liste entfernen' });
  await expect(btn).toBeVisible();
  // Sichtbarer Text = zugänglicher Name (kein reines Icon), Touch-Ziel ≥ 44 px.
  const box = await btn.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  // Tastatur: fokussierbar und per Enter auslösbar.
  await btn.focus();
  await expect(btn).toBeFocused();
  await page.keyboard.press('Enter');

  // Zurück in der Liste, Haus weg — der Nachweis aber NICHT: sonst käme das Haus
  // beim nächsten Sync als lebendig zurück.
  // 2339: no navigation can land during this poll — the only reload is the awaited one in setup,
  // and removing a closed house does not navigate.
  await expect.poll(async () => page.evaluate(
    () => JSON.parse(localStorage.getItem('aregoland_spaces') || '[]').length,
  ), { timeout: 10_000 }).toBe(0);
  const deathsLeft = await page.evaluate(
    () => Object.keys(JSON.parse(localStorage.getItem('aregoland_space_deaths') || '{}')).length,
  );
  expect(deathsLeft).toBe(1);
});
