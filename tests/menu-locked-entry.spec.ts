import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * A locked menu entry is reachable by keyboard and announced
 * (`0 App Module.md` 0.1.33, "Und mit der Tastatur ist er erreichbar"). For a
 * locked entry the label IS the reason (P14) — an entry that never takes the
 * roving focus is never read out in a `role="menu"`, so the reason is simply
 * not there for keyboard and screen-reader users (R5).
 *
 * Checked on the real `AppMenu` with the two built reasons:
 *   - arrows stop on the locked entry, it takes the real focus, carries
 *     `data-highlighted`, keeps `aria-disabled`, and its name is the reason
 *   - Enter and Space trigger nothing AND leave the menu open
 *   - its highlight is the neutral lift plus the accent ring, never the
 *     accent fill — the triggerable entry keeps that one
 *   - ONE set: Home/End and type-ahead reach it like the arrows; opened by
 *     keyboard the first entry is focused even when locked
 *   - the pointer follows the same rule, in the same form
 *   - Tab leaves the menu; the entry is not in the tab order
 * Counter-check: the select field (0.1.32) keeps skipping a locked option —
 * arrows, type-ahead and the pointer.
 */

const HOST = '#menu-locked-entry-host';
const RAUM_GRUND = 'Nur Gründer und Admins können Räume anlegen';
const KONTAKT_GRUND = 'Neue Kontakte kann nur dein Verwalter für dich freischalten.';

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  // The app's styles arrive with the app module — measure only once it rendered.
  await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, null, { timeout: 60_000 });
  await page.evaluate(async () => {
    const m = await import('/tests/menu-locked-entry.mount.ts');
    await m.mountMenuLockedEntry();
  });
  await page.locator(HOST).getByRole('button', { name: 'Menü Haus' }).waitFor();
}

async function fired(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const m = await import('/tests/menu-locked-entry.mount.ts');
    return m.readFired();
  });
}

/** One key, then a tick — focus moves across a render. */
async function press(page: Page, key: string, times = 1): Promise<void> {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    await page.waitForTimeout(120);
  }
}

async function openByKeyboard(page: Page, name: string): Promise<void> {
  await page.locator(HOST).getByRole('button', { name }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.waitForTimeout(120);
}

async function isFocused(target: Locator): Promise<boolean> {
  return target.evaluate((el) => el === document.activeElement);
}

/** The highlight form: background and ring against the theme roles, resolved in the page. */
async function highlightForm(target: Locator) {
  return target.evaluate((el) => {
    const probe = (cls: string, prop: 'backgroundColor' | 'color') => {
      const p = document.createElement('span');
      p.className = cls;
      el.parentElement!.appendChild(p);
      const v = getComputedStyle(p)[prop];
      p.remove();
      return v;
    };
    const style = getComputedStyle(el);
    return {
      highlighted: el.hasAttribute('data-highlighted'),
      background: style.backgroundColor,
      boxShadow: style.boxShadow,
      surface2: probe('bg-surface-2', 'backgroundColor'),
      accentFill: probe('bg-accent', 'backgroundColor'),
      accent: probe('text-accent', 'color'),
    };
  });
}

test.describe('Gesperrter Menü-Eintrag: Tastatur (0.1.33)', () => {
  test('die Pfeile halten auf ihm, er wird scharf und sagt seinen Grund', async ({ page }) => {
    await mount(page);
    await openByKeyboard(page, 'Menü Haus');
    const menu = page.getByRole('menu');
    const locked = menu.getByRole('menuitem', { name: RAUM_GRUND });

    await expect(menu.getByRole('menuitem', { name: 'Umbenennen' })).toBeFocused();
    await press(page, 'ArrowDown');
    expect(await isFocused(locked), 'ArrowDown ging am gesperrten Eintrag vorbei').toBe(true);
    await expect(locked).toHaveAttribute('data-highlighted', '');
    await expect(locked).toHaveAttribute('aria-disabled', 'true');
    await expect(locked).toHaveAccessibleName(RAUM_GRUND);
    await expect(locked).toHaveAttribute('tabindex', '-1');

    await press(page, 'ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Löschen' })).toBeFocused();
    await press(page, 'ArrowUp');
    expect(await isFocused(locked), 'ArrowUp ging am gesperrten Eintrag vorbei').toBe(true);
  });

  test('Enter und Leertaste lösen nichts aus und lassen das Menü offen', async ({ page }) => {
    await mount(page);
    await openByKeyboard(page, 'Menü Haus');
    const menu = page.getByRole('menu');
    const locked = menu.getByRole('menuitem', { name: RAUM_GRUND });
    await press(page, 'ArrowDown');
    expect(await isFocused(locked)).toBe(true);

    await press(page, 'Enter');
    await expect(menu, 'Enter auf dem gesperrten Eintrag hat das Menü zugemacht').toBeVisible();
    await press(page, ' ');
    await expect(menu, 'Leertaste auf dem gesperrten Eintrag hat das Menü zugemacht').toBeVisible();
    expect(await fired(page), 'der gesperrte Eintrag hat ausgelöst').toEqual([]);
    expect(await isFocused(locked), 'der Fokus ist vom gesperrten Eintrag gewandert').toBe(true);
    // No second announcement: nothing new appeared in a live region.
    await expect(page.locator('[role="alert"], [role="status"]').filter({ hasText: /\S/ })).toHaveCount(0);

    // And the triggerable neighbour still triggers.
    await press(page, 'ArrowDown');
    await press(page, 'Enter');
    expect(await fired(page)).toEqual(['haus:delete']);
  });

  test('ein Klick auf ihn löst nichts aus und lässt das Menü offen', async ({ page }) => {
    await mount(page);
    await page.locator(HOST).getByRole('button', { name: 'Menü Haus' }).click();
    const menu = page.getByRole('menu');
    // force: Playwright itself refuses to click an aria-disabled element.
    await menu.getByRole('menuitem', { name: RAUM_GRUND }).click({ force: true });
    await expect(menu).toBeVisible();
    expect(await fired(page)).toEqual([]);
  });

  test('hervorgehoben in der neutralen Form — nie in der Akzent-Fläche', async ({ page }) => {
    await mount(page);
    await openByKeyboard(page, 'Menü Haus');
    const menu = page.getByRole('menu');
    // Let the colour transition settle before reading the computed background.
    await page.waitForTimeout(300);

    const open = await highlightForm(menu.getByRole('menuitem', { name: 'Umbenennen' }));
    expect(open.highlighted).toBe(true);
    expect(open.background, 'der auslösbare Eintrag steht nicht in der Akzent-Fläche').toBe(open.accentFill);

    await press(page, 'ArrowDown');
    // Let the colour transition settle before reading the computed background.
    await page.waitForTimeout(300);
    const locked = await highlightForm(menu.getByRole('menuitem', { name: RAUM_GRUND }));
    expect(locked.highlighted).toBe(true);
    expect(locked.surface2).not.toBe(locked.accentFill);
    expect(locked.background, 'gesperrt und scharf: nicht die neutrale Anhebung').toBe(locked.surface2);
    expect(locked.background, 'gesperrt und scharf in der Akzent-Fläche').not.toBe(locked.accentFill);
    expect(locked.boxShadow, 'gesperrt und scharf ohne Akzent-Fokus-Ring').toContain(locked.accent);
  });

  test('eine Liste: Pos1/Ende und der Anfangsbuchstabe erreichen ihn ebenso', async ({ page }) => {
    await mount(page);
    await openByKeyboard(page, 'Menü Menschen');
    const menu = page.getByRole('menu');
    const first = menu.getByRole('menuitem', { name: KONTAKT_GRUND });
    const last = menu.getByRole('menuitem', { name: 'Gerät verbinden' });

    expect(await isFocused(first), 'mit der Tastatur geöffnet steht nicht der erste (gesperrte) Eintrag scharf').toBe(true);
    await expect(first).toHaveAccessibleName(KONTAKT_GRUND);
    await press(page, 'End');
    expect(await isFocused(last), 'Ende ging am gesperrten letzten Eintrag vorbei').toBe(true);
    await press(page, 'Home');
    expect(await isFocused(first), 'Pos1 ging am gesperrten ersten Eintrag vorbei').toBe(true);
    await press(page, 'Escape');

    await openByKeyboard(page, 'Menü Haus');
    await expect(page.getByRole('menu').getByRole('menuitem', { name: 'Umbenennen' })).toBeFocused();
    await press(page, 'n');
    expect(
      await isFocused(page.getByRole('menu').getByRole('menuitem', { name: RAUM_GRUND })),
      'der Anfangsbuchstaben-Sprung ging am gesperrten Eintrag vorbei',
    ).toBe(true);
  });

  test('die Maus folgt derselben Regel, in derselben Form', async ({ page }) => {
    await mount(page);
    await page.locator(HOST).getByRole('button', { name: 'Menü Haus' }).click();
    const menu = page.getByRole('menu');
    await page.waitForTimeout(300);
    const locked = menu.getByRole('menuitem', { name: RAUM_GRUND });
    await menu.getByRole('menuitem', { name: 'Umbenennen' }).hover();
    await locked.hover();
    await page.waitForTimeout(300);
    expect(await isFocused(locked), 'Überfahren hebt den gesperrten Eintrag nicht hervor').toBe(true);
    const form = await highlightForm(locked);
    expect(form.highlighted).toBe(true);
    expect(form.background).toBe(form.surface2);
    expect(form.boxShadow).toContain(form.accent);
  });

  test('Tab bleibt draußen: Tab verlässt das Menü', async ({ page }) => {
    await mount(page);
    await openByKeyboard(page, 'Menü Haus');
    const menu = page.getByRole('menu');
    await press(page, 'ArrowDown');
    expect(await isFocused(menu.getByRole('menuitem', { name: RAUM_GRUND }))).toBe(true);
    await press(page, 'Tab');
    await expect(menu, 'Tab hat das Menü nicht verlassen').toBeHidden();
    expect(await fired(page)).toEqual([]);
  });
});

/**
 * Klicks auf einem gesperrten Eintrag zählen, GANZ oben am Dokument und in der
 * Auffang-Phase — also vor der Fläche, die sie stoppt. Damit lassen sich die
 * zwei Schichten des Riegels auseinanderhalten: „es ist gar kein Klick
 * entstanden" (Tasten-Riegel) gegen „ein Klick ist entstanden und wurde
 * gestoppt" (Auffang-Riegel).
 */
async function zaehleKlicks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __lockedClicks?: number };
    w.__lockedClicks = 0;
    document.addEventListener(
      'click',
      (event) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest?.('[role="menuitem"][aria-disabled="true"]')) w.__lockedClicks = (w.__lockedClicks ?? 0) + 1;
      },
      true,
    );
  });
}

async function klicks(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __lockedClicks?: number }).__lockedClicks ?? -1);
}

async function oeffneRoheFlaeche(page: Page): Promise<void> {
  await page.locator(HOST).getByRole('button', { name: 'Rohe Fläche' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.waitForTimeout(120);
}

test.describe('Der Riegel der Grundlage (0.1.33)', () => {
  test('Enter und Leertaste lösen an ihm gar keinen Klick aus', async ({ page }) => {
    await mount(page);
    await zaehleKlicks(page);
    await oeffneRoheFlaeche(page);
    const menu = page.getByRole('menu');
    const locked = menu.getByRole('menuitem', { name: 'Rohe gesperrte Aktion' });
    await expect(menu.getByRole('menuitem', { name: 'Rohe Aktion', exact: true })).toBeFocused();

    await press(page, 'ArrowDown');
    expect(await isFocused(locked), 'der gesperrte Eintrag wurde nicht scharf').toBe(true);
    await press(page, 'Enter');
    await expect(menu, 'Enter hat die rohe Fläche zugemacht').toBeVisible();
    await press(page, ' ');
    await expect(menu, 'Leertaste hat die rohe Fläche zugemacht').toBeVisible();

    expect(await klicks(page), 'Enter oder Leertaste haben einen Klick auf dem gesperrten Eintrag ausgelöst').toBe(0);
    expect(await fired(page), 'der gesperrte Eintrag hat ausgelöst').toEqual([]);
  });

  test('ein echter Klick auf ihn wird abgefangen — ohne jeden Riegel im Eintrag', async ({ page }) => {
    await mount(page);
    await zaehleKlicks(page);
    await oeffneRoheFlaeche(page);
    const menu = page.getByRole('menu');
    const frei = menu.getByRole('menuitem', { name: 'Rohe Aktion', exact: true });
    const locked = menu.getByRole('menuitem', { name: 'Rohe gesperrte Aktion' });

    // force: Playwright itself refuses to click an aria-disabled element.
    await locked.click({ force: true });
    await expect(menu, 'der Klick hat die rohe Fläche zugemacht').toBeVisible();
    expect(await klicks(page), 'der Klick ist gar nicht erst am Eintrag angekommen — dann misst dieser Fall nichts').toBe(1);
    expect(
      await fired(page),
      'der gesperrte Eintrag hat ausgelöst — sein eigener onClick hat keinen Riegel, also hat ihn die Grundlage durchgelassen',
    ).toEqual([]);

    // Der Prüfstand sieht ein echtes Auslösen: der auslösbare Nachbar feuert
    // durch dieselbe Fläche. Ohne das wäre auch ein toter Prüfstand grün.
    await frei.click();
    expect(await fired(page), 'der auslösbare rohe Eintrag hat NICHT ausgelöst').toEqual(['raw:frei']);
  });
});

test.describe('Auswahl-Feld: gesperrte Möglichkeit bleibt übersprungen (0.1.32)', () => {
  test('Pfeile, Anfangsbuchstabe und Maus erreichen sie nicht', async ({ page }) => {
    await mount(page);
    const field = page.locator(HOST).getByRole('button', { name: 'Obst' });
    await field.focus();
    await page.keyboard.press('Enter');
    const apfel = page.getByRole('menuitemradio', { name: 'Apfel' });
    const kirsche = page.getByRole('menuitemradio', { name: 'Kirsche' });
    await expect(apfel).toBeFocused();

    await press(page, 'ArrowDown');
    await expect(page.getByRole('menuitemradio', { name: 'Birne' }), 'Pfeil hielt auf der gesperrten Möglichkeit').toBeFocused();
    await press(page, 'k');
    expect(await isFocused(kirsche), 'Anfangsbuchstabe erreichte die gesperrte Möglichkeit').toBe(false);

    await apfel.hover();
    await kirsche.hover();
    await page.waitForTimeout(200);
    expect(await isFocused(kirsche), 'Überfahren stellte die gesperrte Möglichkeit scharf').toBe(false);
    await expect(kirsche).not.toHaveAttribute('data-highlighted', '');
    expect(await fired(page)).toEqual([]);
  });
});
