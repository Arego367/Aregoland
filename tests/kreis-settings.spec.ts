/**
 * Einstellungen › Kreis (1490bf, card 11.9; Fassung 2 4949f).
 *
 * Holds: the page is reached from Settings (row „Kreis" among the modules); it
 * shows six groups, all open, without summaries or explanation sentences;
 * „Original immer holen" and the default of „Bleibt klein" are stored on this
 * device; the keep rule is two switches on the one mode of `moment-keep.ts`.
 *
 * Runs as:  npx playwright test tests/kreis-settings.spec.ts
 */
import { test, expect } from '@playwright/test';

test('Einstellungen › Kreis: Empfangen and Teilen', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/kreis-settings.mount.ts');
    await (m as never as { mount: () => Promise<void> }).mount();
  });
  const host = page.locator('#tmp-1490bf');
  await host.getByRole('button', { name: 'Kreis', exact: true }).click();
  await expect(host.getByRole('heading', { name: 'Kreis' })).toBeVisible();
  // 4949f: six group heads, no accordion.
  for (const head of ['Momente aufbewahren', 'Empfangen', 'Teilen', 'Übertragen', 'An diesem Tag', 'Ausgeblendet']) {
    await expect(host.getByRole('heading', { name: head, exact: true })).toBeVisible();
  }
  // No summaries under the heads, no old section heads.
  await expect(host.getByText('Klein holen, Original nachfragen')).toHaveCount(0);
  await expect(host.getByText('Vorrang beim Übertragen')).toHaveCount(0);
  await expect(host.getByText('Ab welcher Größe gefragt wird', { exact: false })).toHaveCount(0);

  await host.getByRole('switch', { name: 'Original immer holen' }).click();
  await expect(host.getByRole('switch', { name: 'Original immer holen' })).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => localStorage.getItem('aregoland_moments_original_always'))).toBe('1');

  await host.getByRole('switch', { name: 'Bleibt klein' }).click();
  await expect(host.getByRole('switch', { name: 'Bleibt klein' })).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => localStorage.getItem('aregoland_moments_keep_small_default'))).toBe('1');
  // 1490bu: the default of „Ort mitschicken" (off).
  await host.getByRole('switch', { name: 'Ort mitschicken' }).click();
  expect(await page.evaluate(() => localStorage.getItem('aregoland_moments_send_place_default'))).toBe('1');

  // „Übertragen": the Kreis row with its own label.
  await expect(host.getByText('Gruppen-Dateien, Momente und Anhänge', { exact: true })).toBeVisible();
  await expect(host.getByRole('radio', { name: 'Normal' })).toBeVisible();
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
  await expect(host.getByRole('switch', { name: 'Bleibt klein' })).toBeVisible();
  await expect(host.getByRole('switch', { name: 'Ort mitschicken' })).toHaveCount(0);
});

/**
 * 1490bq / 4949f: „Momente aufbewahren" — two switches on the one mode, their
 * pills under them, the rule stored on this device; without the own cloud the
 * short notice; one row per group. The gear's way in (deep link `kreis-keep`)
 * opens the page at this group.
 */
test('Einstellungen › Kreis: Momente aufbewahren', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/kreis-settings.mount.ts');
    await (m as never as { mount: (o: unknown) => Promise<void> }).mount({ group: true, keepLink: true });
  });
  const host = page.locator('#tmp-1490bf');
  await expect(host.getByRole('heading', { name: 'Kreis' })).toBeVisible();
  const space = host.getByRole('switch', { name: 'Originale auslagern, wenn der Platz knapp wird' });
  const age = host.getByRole('switch', { name: 'Originale auslagern nach Alter' });
  await expect(space).toHaveAttribute('aria-checked', 'false');
  await expect(age).toHaveAttribute('aria-checked', 'false');
  await expect(host.getByText('Ohne Wolke tut die Regel nichts.', { exact: true })).toBeVisible();
  await expect(host.getByText('Älter als', { exact: true })).toHaveCount(0);

  await age.click();
  await expect(host.getByText('Älter als', { exact: true })).toBeVisible();
  await host.getByRole('radio', { name: '2 Jahre' }).click();
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments_keep_rule') ?? 'null'))).toMatchObject({ mode: 'age', age: '2y' });

  await space.click();
  await host.getByRole('radio', { name: '5 GB' }).click();
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments_keep_rule') ?? 'null'))).toMatchObject({ mode: 'both', age: '2y', freeGb: 5 });
  await age.click();
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments_keep_rule') ?? 'null'))).toMatchObject({ mode: 'space' });
  await space.click();
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments_keep_rule') ?? 'null'))).toMatchObject({ mode: 'all' });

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
  const sw = host.getByRole('switch', { name: '„An diesem Tag“ zeigen' });
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect(host.getByText('18. Oktober 2019')).toBeVisible();
  await host.getByRole('button', { name: '18. Oktober 2019 wieder zeigen' }).click();
  await expect(host.getByText('Nichts', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('aregoland_moments_on_this_day_hidden'))).toBe('[]');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  expect(await page.evaluate(() => localStorage.getItem('aregoland_moments_on_this_day'))).toBe('0');
});

/** 1490bv: giving („Teilen") and taking („Empfangen") tags, both off; each its own switch. */
test('Einstellungen › Kreis: Stichwörter', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/kreis-settings.mount.ts');
    await (m as never as { mount: () => Promise<void> }).mount();
  });
  const host = page.locator('#tmp-1490bf');
  await host.getByRole('button', { name: 'Kreis', exact: true }).click();
  const give = host.getByRole('switch', { name: 'Meine Stichwörter mitgeben' });
  const take = host.getByRole('switch', { name: 'Stichwörter von anderen annehmen' });
  await expect(give).toHaveAttribute('aria-checked', 'false');
  await expect(take).toHaveAttribute('aria-checked', 'false');
  await take.click();
  expect(await page.evaluate(() => [localStorage.getItem('aregoland_moments_tags_give'), localStorage.getItem('aregoland_moments_tags_take')])).toEqual([null, '1']);
});

/** 1490bw / 4949f: „Ausgeblendet" — the hidden person with „Zeigen", and a period added with the tick. */
test('Einstellungen › Kreis: Ausgeblendet', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/kreis-settings.mount.ts');
    await (m as never as { mount: (o: unknown) => Promise<void> }).mount({ hiddenPerson: true });
  });
  const host = page.locator('#tmp-1490bf');
  await host.getByRole('button', { name: 'Kreis', exact: true }).click();
  await host.getByRole('button', { name: 'Ben wieder zeigen' }).click();
  await expect(host.getByText('Ben', { exact: true })).toHaveCount(0);
  await host.getByRole('button', { name: 'Zeitraum ausblenden' }).click();
  const tick = host.getByRole('button', { name: 'Zeitraum ausblenden' });
  await expect(tick).toBeDisabled();
  await host.getByLabel('Ausblenden ab').fill('01.01.2016');
  await host.getByLabel('Ausblenden bis').fill('31.12.2017');
  await expect(tick).toBeEnabled();
  await tick.click();
  await expect(host.getByText('1. Januar 2016 bis 31. Dezember 2017').first()).toBeVisible();
  await expect(host.getByLabel('Ausblenden ab')).toHaveCount(0);
  const stored = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments_hidden') ?? '{}'));
  expect(stored).toEqual({ people: [], periods: [{ from: '2016-01-01', to: '2017-12-31' }] });
});
