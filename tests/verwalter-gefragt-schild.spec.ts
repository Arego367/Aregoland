/**
 * „Verwalter gefragt" ist ein neutrales Schildchen (2778c, 2888).
 *
 * In „Häuser entdecken" steht das Schildchen an zwei Stellen einer Kachel: an
 * der Beitritts-Bitte (statt „Beitreten") und an der Kalender-Bitte (statt
 * „Kalender abonnieren"). Beide sagen nur: die Bitte liegt beim Verwalter. Das
 * ist kein Warnfall — der Entwurf (Designer/In-Bau/Bitte-an-den-Verwalter-
 * 1983.html, `.schild`) zeigt beide in derselben neutralen Form: Fläche
 * `surface-2`, gedämpfte Schrift, kein Warn-Ton.
 *
 * Gemessen wird am ECHTEN Schirm die berechnete Farbe beider Schildchen gegen
 * eine Probe mit genau den Klassen von `Badge tone="neutral"` — so bleibt der
 * Test in beiden Themen und bei einer neuen Rollen-Farbe richtig. Die
 * Gegenrichtung (nicht warning) steht daneben, sonst wäre ein Ton, der
 * zufällig gleich aussieht, nicht vom Fehler zu unterscheiden.
 *
 * Gegenprobe (gemessen, 2888): in SpacesScreen.tsx eines der beiden
 * `tone="neutral"` zurück auf `tone="warning"` → rot, mit der Stelle im Text.
 */

import { test, expect, type Page } from '@playwright/test';

const HAUS = {
  space_id: 'space-2888-test',
  name: 'Haus mit Bitte',
  beschreibung: '',
  gruender_id: 'AC-FREMD-GRUENDER-2888',
  mitgliederzahl: 3,
  tags: [],
  fsk: 6,
  fsk_levels: [0, 6],
  al_id: 'AL-H-2888A',
  join_identity: 'displayName',
  sprache: 'de',
};

/** FSK-6-Kind mit Verwalter; beide Bitten liegen schon offen im Speicher. */
async function openApp(page: Page): Promise<string[]> {
  const fehler: string[] = [];
  page.on('pageerror', (e) => fehler.push(String(e)));

  // Hinter der Test-Adresse steht nur Vite, kein Signaling-Server.
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );
  await page.route('**/spaces?**', (r) =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ spaces: [HAUS] }) }),
  );
  await page.route('**/spaces/tags', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"tags":[]}' }),
  );
  await page.route('**/join-requests/mine/**', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"space_ids":[],"responses":[]}' }),
  );

  await page.goto('/');
  await page.evaluate(async (h) => {
    const { createIdentity, setKindStatus } = await import('/src/app/auth/identity.ts');
    await createIdentity('Kind Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 6, verified: true, verifiedAt: new Date().toISOString(), method: 'parent' });
    setKindStatus('AC-VERWALTER-2888');
    const { addSpaceJoinWish } = await import('/src/app/lib/space-join-guardian.ts');
    addSpaceJoinWish(h.id);
    const { addGuardianBitte } = await import('/src/app/lib/guardian-bitten.ts');
    addGuardianBitte({ kind: 'calendar', spaceId: h.id, spaceName: h.name, relayId: 'relay-2888', askedAt: Date.now() });
  }, { id: HAUS.space_id, name: HAUS.name });

  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });
  return fehler;
}

async function openDiscover(page: Page): Promise<void> {
  await page.getByTestId('dashboard-tile-community').click();
  await page.getByRole('button', { name: 'Menü' }).click();
  await page.getByRole('menuitem', { name: 'Neues Haus' }).click();
  await page.getByRole('button', { name: /Häuser entdecken/i }).click();
  await expect(page.getByText(HAUS.name)).toBeVisible();
}

type Look = { bg: string; color: string };

/** Farben einer Probe mit den gegebenen Klassen, im selben Dokument gemessen. */
async function probe(page: Page, classes: string): Promise<Look> {
  return page.evaluate((c) => {
    const el = document.createElement('span');
    el.className = c;
    document.body.appendChild(el);
    const cs = getComputedStyle(el);
    const out = { bg: cs.backgroundColor, color: cs.color };
    el.remove();
    return out;
  }, classes);
}

for (const mode of ['light', 'dark'] as const) {
  test(`${mode}: beide „Verwalter gefragt" sind neutral, nicht Warnung`, async ({ page }) => {
    await page.addInitScript((m) => localStorage.setItem('aregoland_dark_mode', m), mode);
    const fehler = await openApp(page);
    await openDiscover(page);

    const schilder = page.getByText('Verwalter gefragt', { exact: true });
    // Zwei Stellen: Beitritt und Kalender. Steht nur eine da, misst der Test
    // die andere nicht — dann ist der Prüfstand kaputt, nicht die Farbe.
    await expect(schilder).toHaveCount(2);

    // Die Klassen aus Badge.tsx (SOFT.neutral / SOFT.warning).
    const neutral = await probe(page, 'bg-surface-2 text-fg-muted');
    const warning = await probe(page, 'bg-warning-soft text-warning');
    expect(neutral.bg, 'Probe: neutral und warning dürfen nicht gleich aussehen').not.toBe(warning.bg);

    const looks: Look[] = await schilder.evaluateAll((els) =>
      els.map((el) => {
        // Der Text liegt in einem inneren Teil — gemessen wird die Hülle des
        // Schildchens, das nächste Element mit eigener Fläche.
        let shell: Element = el;
        while (shell.parentElement && getComputedStyle(shell).backgroundColor === 'rgba(0, 0, 0, 0)') {
          shell = shell.parentElement;
        }
        const cs = getComputedStyle(shell);
        return { bg: cs.backgroundColor, color: cs.color };
      }),
    );
    for (const [i, stelle] of ['Beitritt', 'Kalender'].entries()) {
      expect(looks[i], `${stelle}: Schildchen nicht neutral`).toEqual(neutral);
      expect(looks[i].bg, `${stelle}: Schildchen trägt die Warn-Fläche`).not.toBe(warning.bg);
    }

    expect(fehler, 'kein Fehler in der Konsole').toEqual([]);
  });
}
