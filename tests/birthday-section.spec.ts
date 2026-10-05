import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Die Geburtstags-Sektion im Profil (4 People Module.md 4.66), am echt
 * gerenderten `ProfileScreen`.
 *
 * Geprüft wird, was ein Unit-Test (der Smoke dazu fiel im Schnitt 2870a69d) NICHT sehen kann:
 * dass die freie Auswahl auch bedienbar ankommt. Der Auslöser (Support #87) war
 * „sieht schön aus, aber etwas verwirrend" — die Sektion muss also lesbar sein
 * und darf nichts wirkungslos anbieten:
 *   - jeder Schalter trägt einen Screenreader-Namen        → WCAG 4.1.2
 *   - Tap-Ziele mindestens 44×44 px                        → EAA
 *   - die Einheiten sind gesperrt, solange kein Alter berechenbar ist, und
 *     sagen sichtbar warum — statt still nichts zu tun
 *   - die Vorschau zeigt genau das, was rausgeht
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const FULL_PROFILE = {
  firstName: 'Test', lastName: 'Mensch', nickname: '', status: '',
  birthday: '1985-03-15',
  birthdayVisibility: 'contacts',
  birthdayParts: { day: true, month: true, year: true },
  birthdayAgeUnits: ['years', 'months', 'days', 'hours', 'minutes', 'seconds'],
  socialLinks: [], addresses: [], contactEntries: [], avatarBase64: null,
};

async function mount(page: Page, profile: Record<string, unknown>): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (p) => {
    let m: typeof import('./birthday-section.mount');
    try {
      m = await import('/tests/birthday-section.mount.ts');
    } catch (e) {
      // Gegen einen Dev-Server aus einem FREMDEN Arbeitsordner schützt
      // tests/assert-own-dev-server.ts (globalSetup). Dieser Zweig bleibt als
      // lokales Netz: fehlt der Mount-Helfer, liefert der SPA-Fallback
      // index.html mit HTTP 200, und der Import platzt erst beim Auswerten.
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountProfile(p);
  }, profile);
}

/**
 * Die Schalter-Zeile mit genau diesem Titel (Tag / Monat / Jahr). `exact`, weil
 * „Tag" sonst auch „Tage" fängt — die beiden Gruppen liegen bewusst dicht
 * beieinander.
 */
function row(page: Page, title: string) {
  return page.getByRole('switch', { name: title, exact: true });
}

/**
 * Eine Alters-Einheit (Jahre / Monate / …). Sie sind keine einzelnen Schalter
 * mehr, sondern die Zeilen der Mehrfachauswahl (0.1.38) — die meldet sich als
 * Häkchen-Zeile, nicht als Schalter.
 */
function unit(page: Page, title: string) {
  return page.getByRole('checkbox', { name: title, exact: true });
}

test('Die drei Datums-Schalter sind da, benannt und bedienbar', async ({ page }) => {
  await mount(page, FULL_PROFILE);

  for (const name of ['Tag', 'Monat', 'Jahr']) {
    const sw = row(page, name);
    await expect(sw, `Schalter „${name}" fehlt oder hat keinen Screenreader-Namen`).toBeVisible();
    await expect(sw).toHaveAttribute('aria-checked', 'true');

    // EAA: Tap-Ziel mindestens 44×44.
    const box = await stableBoundingBox(sw);
    expect(box, `Schalter „${name}" hat keine Box`).not.toBeNull();
    expect(box!.width, `Schalter „${name}" zu schmal`).toBeGreaterThanOrEqual(44);
    expect(box!.height, `Schalter „${name}" zu niedrig`).toBeGreaterThanOrEqual(44);
  }
});

test('Jahr abschalten sperrt die Alters-Einheiten und sagt sichtbar warum', async ({ page }) => {
  await mount(page, FULL_PROFILE);

  // Mit vollem Datum sind die Einheiten bedienbar.
  await expect(unit(page, 'Jahre')).toBeEnabled();

  await row(page, 'Jahr').click();
  await expect(row(page, 'Jahr')).toHaveAttribute('aria-checked', 'false');

  // Ohne Jahr ist kein Alter berechenbar → Einheiten gesperrt, mit Begründung.
  for (const name of ['Jahre', 'Monate', 'Tage', 'Stunden', 'Minuten', 'Sekunden']) {
    await expect(unit(page, name), `Einheit „${name}" müsste gesperrt sein`).toBeDisabled();
  }
  await expect(page.getByText(/Ein Alter lässt sich nur ausrechnen/)).toBeVisible();
});

test('Ohne jeden Teil wird nichts geteilt — und das steht da', async ({ page }) => {
  await mount(page, { ...FULL_PROFILE, birthdayParts: { day: false, month: false, year: false } });

  await expect(page.getByText(/wird an niemanden geteilt/i)).toBeVisible();
  // Keine Vorschau: es geht ja nichts raus.
  await expect(page.getByText(/Vorschau/)).toBeHidden();
});

test('Die Vorschau steht auch bei Sichtbarkeit „Niemand" da', async ({ page }) => {
  // Aras' Rückmeldung: „Vorhin war da ein Beispiel was andere sehen, der soll
  // auch wieder angezeigt werden." Die Vorschau hing an der Sichtbarkeit — und
  // `none` ist die VOREINSTELLUNG. Wer seinen Geburtstag einträgt, bekam also
  // ausgerechnet beim Einstellen keine Rückmeldung, was die Schalter bewirken.
  await mount(page, { ...FULL_PROFILE, birthdayVisibility: 'none' });

  await expect(page.getByText('Vorschau — so sehen es andere')).toBeVisible();
  await expect(page.getByRole('group', { name: /Jahre alt/ })).toBeVisible();
  // Dass gerade niemand ihn bekommt, muss trotzdem dastehen.
  await expect(page.getByText(/Wird an niemanden geteilt/)).toBeVisible();
});

test('Ohne Alters-Einheiten klebt die Vorschau nicht an der Überschrift', async ({ page }) => {
  // Ohne Alter ist die Anzeige ein Inline-Element; ohne `block` am Label floss
  // beides in EINE Zeile („Vorschau — so sehen es andere🎂 15. März 1985").
  await mount(page, { ...FULL_PROFILE, birthdayAgeUnits: [] });

  const label = page.getByText('Vorschau — so sehen es andere');
  // Volles Datum ohne Einheiten → das blanke Datum, ohne „Geburtstag:"-Präfix
  // (das trägt nur ein Teil-Datum).
  const datum = page.getByText('15. März 1985', { exact: true });
  await expect(label).toBeVisible();
  await expect(datum).toBeVisible();

  const l = await label.boundingBox();
  const d = await datum.boundingBox();
  expect(d!.y, 'Die Anzeige muss UNTER der Überschrift stehen, nicht daneben')
    .toBeGreaterThanOrEqual(l!.y + l!.height);
});

test('Die Schalter-Hinweise behaupten nichts Falsches, wenn der Schalter aus ist', async ({ page }) => {
  // „Andere sehen: März" war gelogen, sobald der Monat-Schalter aus stand.
  // Der Hinweis nennt jetzt neutral den Wert; was rausgeht, sagt die Vorschau.
  await mount(page, { ...FULL_PROFILE, birthdayParts: { day: false, month: false, year: false } });

  await expect(page.getByText(/Andere sehen:/)).toHaveCount(0);
  await expect(page.getByText('Dein Monat: März')).toBeVisible();
});

test('Die Vorschau zeigt nur die gewählten Einheiten', async ({ page }) => {
  await mount(page, { ...FULL_PROFILE, birthdayAgeUnits: ['years'] });

  const preview = page.getByRole('group', { name: /Jahre alt/ });
  await expect(preview).toBeVisible();
  // Jahre ja, Spielerei-Zeile nein.
  await expect(preview).toContainText(/Jahre alt/);
  await expect(preview).not.toContainText(/das sind/);
});

test('Ein Bestandsprofil mit alter Stufe „Tag und Monat" teilt sein Jahr nicht', async ({ page }) => {
  // Genau der Zustand aus dem Speicher vor dem Umbau: keine `birthdayParts`,
  // nur die alte feste Stufe. Stünde die Auswahl danach auf „alles an", würde
  // hier ein Geburtsjahr geteilt, das der Nutzer bewusst verborgen hatte.
  const legacy = { ...FULL_PROFILE, birthdayPrecision: 'monthday' };
  delete (legacy as Record<string, unknown>).birthdayParts;
  delete (legacy as Record<string, unknown>).birthdayAgeUnits;
  await mount(page, legacy);

  await expect(row(page, 'Tag')).toHaveAttribute('aria-checked', 'true');
  await expect(row(page, 'Monat')).toHaveAttribute('aria-checked', 'true');
  await expect(row(page, 'Jahr'), 'Das Jahr war verborgen und muss verborgen bleiben')
    .toHaveAttribute('aria-checked', 'false');
});
