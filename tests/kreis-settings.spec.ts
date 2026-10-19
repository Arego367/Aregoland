/**
 * Einstellungen › Kreis (1490bf, card 0.1.105 / 11.9).
 *
 * Holds: the page is reached from Settings (row „Kreis" among the modules); it
 * is an accordion with its summaries; „Original immer holen" and the default
 * of „Bleibt klein" are stored on this device and their summaries follow;
 * the place of „Große Dateien laden" is named, not copied.
 *
 * Runs as:  npx playwright test tests/kreis-settings.spec.ts
 */
import { test, expect } from '@playwright/test';

test('Einstellungen › Kreis: Originale and Teilen', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/kreis-settings.mount.ts');
    await (m as never as { mount: () => Promise<void> }).mount();
  });
  const host = page.locator('#tmp-1490bf');
  await host.getByRole('button', { name: 'Kreis', exact: true }).click();
  await expect(host.getByRole('heading', { name: 'Kreis' })).toBeVisible();
  await expect(host.getByText('Klein holen, Original nachfragen')).toBeVisible();
  await expect(host.getByText('Klein und Original')).toBeVisible();

  await host.getByRole('button', { name: /Originale/ }).click();
  await expect(host.getByText('Ab welcher Größe gefragt wird, stellst du unter Einstellungen › App › Große Dateien laden ein.')).toBeVisible();
  await host.getByRole('switch', { name: 'Original immer holen' }).click();
  await expect(host.getByRole('switch', { name: 'Original immer holen' })).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => localStorage.getItem('aregoland_moments_original_always'))).toBe('1');

  await host.getByRole('button', { name: /Teilen/ }).click();
  // One section open at a time (0.1.61).
  await expect(host.getByRole('switch', { name: 'Original immer holen' })).toHaveCount(0);
  await host.getByRole('switch', { name: 'Bleibt klein' }).click();
  await expect(host.getByRole('switch', { name: 'Bleibt klein' })).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => localStorage.getItem('aregoland_moments_keep_small_default'))).toBe('1');
  await expect(host.getByText('Bleibt klein · ohne Ort')).toBeVisible();
  // 1490bu: the default of „Ort mitschicken" (off).
  await host.getByRole('switch', { name: 'Ort mitschicken' }).click();
  expect(await page.evaluate(() => localStorage.getItem('aregoland_moments_send_place_default'))).toBe('1');
  await expect(host.getByText('Bleibt klein · mit Ort')).toBeVisible();
});

/** 3444: a child account has no „Ort mitschicken" default — not even one stored before. */
test('Einstellungen › Kreis: no „Ort mitschicken" for a child', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/kreis-settings.mount.ts');
    await (m as never as { mount: (o: { child: boolean }) => Promise<void> }).mount({ child: true });
  });
  const host = page.locator('#tmp-1490bf');
  await host.getByRole('button', { name: 'Kreis', exact: true }).click();
  await host.getByRole('button', { name: /Teilen/ }).click();
  await expect(host.getByRole('switch', { name: 'Bleibt klein' })).toBeVisible();
  await expect(host.getByRole('switch', { name: 'Ort mitschicken' })).toHaveCount(0);
  await expect(host.getByText('mit Ort', { exact: false })).toHaveCount(0);
  await expect(host.getByText('ohne Ort', { exact: false })).toHaveCount(0);
});

/**
 * 1490bq: „Momente aufbewahren" — RadioCards with their values as pills, the
 * summary follows, the rule is stored on this device; without the own cloud
 * the notice says the rule does nothing; one row per group. The gear's way in
 * (deep link `kreis-keep`) opens the page with this section open.
 */
test('Einstellungen › Kreis: Momente aufbewahren', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/kreis-settings.mount.ts');
    await (m as never as { mount: (o: unknown) => Promise<void> }).mount({ group: true, keepLink: true });
  });
  const host = page.locator('#tmp-1490bf');
  // Opened like the gear does: the page Kreis, „Momente aufbewahren" open.
  await expect(host.getByRole('heading', { name: 'Kreis' })).toBeVisible();
  const age = host.getByRole('radio', { name: /Nach Alter/ });
  await expect(age).toBeVisible();
  await expect(host.getByRole('radio', { name: /Alles behalten/ })).toHaveAttribute('aria-checked', 'true');
  await expect(host.getByText('Ohne Wolke tut die Regel nichts. Alles bleibt auf diesem Gerät. Die Regel bleibt eingestellt und greift, sobald eine Wolke da ist.')).toBeVisible();

  await age.click();
  await expect(host.getByText('Älter als', { exact: true })).toBeVisible();
  await host.getByRole('radio', { name: '2 Jahre' }).click();
  await expect(host.getByText('Älter als 2 Jahre').first()).toBeVisible();
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments_keep_rule') ?? 'null'))).toMatchObject({ mode: 'age', age: '2y' });

  await host.getByRole('radio', { name: /Beides/ }).click();
  await host.getByRole('radio', { name: '5 GB' }).click();
  await expect(host.getByText('5 GB frei oder älter als 2 Jahre')).toBeVisible();

  // One row per group.
  await expect(host.getByText('Je Gruppe')).toBeVisible();
  await host.getByRole('button', { name: 'Kegelclub' }).click();
  await page.getByRole('menuitemradio', { name: 'Nie auslagern' }).click();
  await expect(host.getByRole('button', { name: 'Kegelclub' })).toContainText('Nie auslagern');
  const rule = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments_keep_rule') ?? 'null'));
  expect(Object.values(rule.groups)).toEqual(['never']);
});

/** 1490bh: „An diesem Tag" — on by default, can be switched off; the never-show list with „Zeigen". */
test('Einstellungen › Kreis: An diesem Tag', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/kreis-settings.mount.ts');
    await (m as never as { mount: (o: unknown) => Promise<void> }).mount({ hiddenDay: true });
  });
  const host = page.locator('#tmp-1490bf');
  await host.getByRole('button', { name: 'Kreis', exact: true }).click();
  await host.getByRole('button', { name: /An diesem Tag/ }).click();
  const sw = host.getByRole('switch', { name: '„An diesem Tag“ zeigen' });
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect(host.getByText('18. Oktober 2019')).toBeVisible();
  await host.getByRole('button', { name: '18. Oktober 2019 wieder zeigen' }).click();
  await expect(host.getByText('Nichts. Im Rückblick tippst du auf das Auge an einem Bild, einem Tag oder einem Ordner.')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('aregoland_moments_on_this_day_hidden'))).toBe('[]');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  expect(await page.evaluate(() => localStorage.getItem('aregoland_moments_on_this_day'))).toBe('0');
  await expect(host.getByText('Aus', { exact: true })).toBeVisible();
});

/** 1490bv: „Stichwörter und Personen" — giving and taking, both off; each its own switch. */
test('Einstellungen › Kreis: Stichwörter und Personen', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/kreis-settings.mount.ts');
    await (m as never as { mount: () => Promise<void> }).mount();
  });
  const host = page.locator('#tmp-1490bf');
  await host.getByRole('button', { name: 'Kreis', exact: true }).click();
  await host.getByRole('button', { name: /Stichwörter und Personen/ }).click();
  await expect(host.getByText('Beide aus: Deine Namen und Stichwörter bleiben nur auf deinem Handy.')).toBeVisible();
  const give = host.getByRole('switch', { name: 'Meine mitgeben' });
  const take = host.getByRole('switch', { name: 'Von anderen annehmen' });
  await expect(give).toHaveAttribute('aria-checked', 'false');
  await expect(take).toHaveAttribute('aria-checked', 'false');
  await take.click();
  expect(await page.evaluate(() => [localStorage.getItem('aregoland_moments_tags_give'), localStorage.getItem('aregoland_moments_tags_take')])).toEqual([null, '1']);
  await expect(host.getByText('annehmen', { exact: true })).toBeVisible();
});

/** 1490bw: „Ausgeblendet" — the hidden person with „Zeigen", and a period added by hand. */
test('Einstellungen › Kreis: Ausgeblendet', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/kreis-settings.mount.ts');
    await (m as never as { mount: (o: unknown) => Promise<void> }).mount({ hiddenPerson: true });
  });
  const host = page.locator('#tmp-1490bf');
  await host.getByRole('button', { name: 'Kreis', exact: true }).click();
  await host.getByRole('button', { name: /Ausgeblendet/ }).click();
  await host.getByRole('button', { name: 'Ben wieder zeigen' }).click();
  await expect(host.getByText('Nichts ausgeblendet.')).toBeVisible();
  await host.getByRole('button', { name: 'Zeitraum ausblenden' }).click();
  await host.getByLabel('Ausblenden ab').fill('01.01.2016');
  await host.getByLabel('Ausblenden bis').fill('31.12.2017');
  await host.getByRole('button', { name: 'Ausblenden', exact: true }).click();
  await expect(host.getByText('1. Januar 2016 bis 31. Dezember 2017').first()).toBeVisible();
  const stored = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments_hidden') ?? '{}'));
  expect(stored).toEqual({ people: [], periods: [{ from: '2016-01-01', to: '2017-12-31' }] });
});
