import { test, expect, type Page } from '@playwright/test';

/**
 * 4123 (card 11 11.31, Fassung 2): the timetable area of a group as a person
 * meets it. Every new plan starts with the time line (time, colour stripe,
 * room, „Jetzt", breaks as „Pause · 20 Min", a double lesson says so); no
 * source pills over the plan; „Was muss mit" is gone on a day without things;
 * the view is chosen under „Plan bearbeiten" and stays on this device; the
 * week view replaces the list and „Ganze Woche"; the time grid is a compact
 * list where a new start moves only its own row and an overlap shows in red;
 * subjects are chips with their picture, a new one is made inline and carries
 * what to bring; a plan from before keeps its things; with alternating weeks
 * the plan knows by itself which week it is.
 *
 * The clock stands on Wednesday 28.10.2026, 10:05 in Berlin: Sport
 * (09:50–10:35) is on now.
 */
test.use({ timezoneId: 'Europe/Berlin', locale: 'de-DE', viewport: { width: 420, height: 900 } });

const HOST = '#timetable-4123-host';

async function start(page: Page, opts: { legacy?: boolean; alternating?: boolean; empty?: boolean } = {}): Promise<string> {
  await page.clock.install({ time: new Date('2026-10-28T09:05:00Z') });
  await page.goto('/');
  return page.evaluate(async (o) => {
    const m = await import('/tests/group-timetable-4123.mount.ts');
    const id = o.empty ? '' : await m.seed(o);
    if (o.empty) {
      const { createTimetablePlan } = await import('/src/app/lib/group-timetable.ts');
      createTimetablePlan(m.GROUP, 'Leer', { deviceId: 'testlauf-a' });
    }
    m.mount();
    return id;
  }, opts);
}

const mountCall = <T>(page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(async ({ fn, args }) => {
    const m = await import('/tests/group-timetable-4123.mount.ts');
    return (m as unknown as Record<string, (...a: unknown[]) => unknown>)[fn](...args);
  }, { fn, args }) as Promise<T>;

test('time line first: now, breaks, double lesson, room — no source pills over the plan', async ({ page }) => {
  await start(page);
  const host = page.locator(HOST);
  await expect(host.getByText('Heute · Mi · 08:00–11:20')).toBeVisible();
  await expect(host.getByText('Jetzt')).toBeVisible();
  await expect(host.getByText('Pause · 20 Min')).toBeVisible();
  await expect(host.getByText('· Doppelstunde')).toBeVisible();
  await expect(host.getByText('Raum 112')).toBeVisible();
  await expect(host.getByRole('radio')).toHaveCount(0);
  await expect(host.getByText('Aus Haus', { exact: true })).toHaveCount(0);
  await expect(host.getByRole('checkbox', { name: 'Turnbeutel' })).toBeVisible();
  await expect(host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' })).toHaveText('Plan bearbeiten');
  await expect(host.getByText('Namen ändern oder löschen')).toHaveCount(0);
});

test('a day without things to bring has no box; a plan from before keeps its things', async ({ page }) => {
  await start(page, { empty: true });
  const host = page.locator(HOST);
  await expect(host.getByText('noch nichts eingetragen').first()).toBeVisible();
  await expect(host.getByText('Was muss mit')).toHaveCount(0);
  await expect(host.getByText('Heute nichts Besonderes.')).toHaveCount(0);

  await start(page, { legacy: true });
  await expect(host.getByRole('checkbox', { name: 'Malkittel' })).toBeVisible();
  await expect(host.getByRole('checkbox', { name: 'Turnbeutel' })).toBeVisible();
});

test('the view is chosen under „Plan bearbeiten" and stays on this device', async ({ page }) => {
  const id = await start(page);
  const host = page.locator(HOST);
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  let sheet = page.getByRole('dialog', { name: 'Plan bearbeiten' });
  await expect(sheet.getByRole('radiogroup', { name: 'Wie kommt der Plan rein?' })).toBeVisible();
  await expect(sheet.getByRole('radio', { name: /Zeitleiste/ })).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('radio', { name: /Bilderweg/ }).click();
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(host.getByText('Heute · Mittwoch')).toBeVisible();
  await expect(host.getByText('Schluss')).toBeVisible();
  await expect(host.getByText('08:00–09:30')).toHaveCount(0);
  expect(await mountCall<string>(page, 'viewOf', id)).toBe('pictures');
  // The view never travels: the plan record does not carry it.
  expect(JSON.stringify(await mountCall(page, 'plan'))).not.toContain('pictures');

  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  sheet = page.getByRole('dialog', { name: 'Plan bearbeiten' });
  await sheet.getByRole('radio', { name: /Woche/ }).click();
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(host.getByRole('table')).toBeVisible();
  await expect(host.getByRole('button', { name: /Mittwoch, 3\. Stunde, 09:50 bis 10:35, Sport/ })).toHaveText('Sp');
  await expect(host.getByText('Ganze Woche')).toHaveCount(0);
});

test('time grid: a new start moves only its row, an overlap shows red, nothing is added unasked', async ({ page }) => {
  await start(page);
  const host = page.locator(HOST);
  await host.getByRole('button', { name: 'Zeiten der Stunden' }).click();
  const sheet = page.getByRole('dialog', { name: 'Zeiten der Stunden' });
  await expect(sheet.getByRole('button', { name: /1\.–2\. Stunde.*Doppelstunde.*08:00–09:30/ })).toBeVisible();
  const rows = sheet.locator('ul > li');
  await expect(rows).toHaveCount(6);
  await sheet.getByRole('button', { name: /3\. Stunde.*09:50–10:35/ }).click();
  const beginn = sheet.getByLabel('3. Stunde: Beginn');
  await beginn.click();
  await beginn.press('Control+A');
  await page.keyboard.type('1000');
  await expect(beginn).toHaveValue('10:00');
  await expect(sheet.getByRole('button', { name: /3\. Stunde.*10:00–10:45/ })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /4\. Stunde.*10:35–11:20/ })).toBeVisible();
  await expect(sheet.getByText('Überschneidet sich mit der 4. Stunde (ab 10:35).')).toBeVisible();
  await expect(sheet.getByText('Ende: 10:45')).toBeVisible();
  await expect(rows).toHaveCount(6);
  await sheet.getByRole('button', { name: 'Pause', exact: true }).last().click();
  await expect(rows).toHaveCount(7);
  await expect(sheet.getByRole('button', { name: /Pause · 15 Min.*12:25–12:40/ })).toBeVisible();
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  const slots = (await mountCall<{ slots: { from: string; to: string; removed?: boolean }[] }>(page, 'plan')).slots.filter((s) => !s.removed);
  expect(slots.map((s) => `${s.from}-${s.to}`)).toEqual(expect.arrayContaining(['10:00-10:45', '10:35-11:20', '12:25-12:40']));
});

test('lesson sheet: subjects as chips, a new subject inline carries what to bring', async ({ page }) => {
  await start(page);
  const host = page.locator(HOST);
  await host.getByRole('button', { name: 'Stunde eintragen' }).click();
  const sheet = page.getByRole('dialog', { name: 'Stunde' });
  await expect(sheet.getByRole('button', { name: /Sport/ })).toHaveAttribute('aria-pressed', 'false');
  await expect(sheet.getByText('Für alle Stunden mit diesem Fach')).toHaveCount(0);
  await sheet.getByRole('button', { name: /Sport/ }).click();
  await expect(sheet.getByText('Was mitmuss, steht beim Fach: Turnbeutel.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Neues Fach' }).click();
  await sheet.getByLabel('Name', { exact: true }).fill('Werken');
  await sheet.getByRole('radio', { name: 'Hammer' }).click();
  await sheet.getByLabel('Was muss mit').fill('Schutzbrille, Kittel');
  await sheet.getByRole('button', { name: 'Fach anlegen' }).click();
  await expect(sheet.getByRole('button', { name: /Werken/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(sheet.getByText('Was mitmuss, steht beim Fach: Schutzbrille, Kittel.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Stunde', exact: true }).click();
  await page.getByRole('menuitemradio', { name: /5\. Stunde · 11:40–12:25/ }).click();
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(host.getByRole('checkbox', { name: 'Schutzbrille' })).toBeVisible();
  const p = await mountCall<{ subjects: { name: string; symbol: string; bring?: string[] }[] }>(page, 'plan');
  expect(p.subjects.find((s) => s.name === 'Werken')).toMatchObject({ symbol: '🔨', bring: ['Schutzbrille', 'Kittel'] });
});

test('alternating weeks: the plan knows this week and switches every Monday', async ({ page }) => {
  const id = await start(page, { alternating: true });
  const host = page.locator(HOST);
  await expect(host.getByRole('radio', { name: 'Woche B' })).toHaveAttribute('aria-checked', 'true');
  await expect(host.getByText('Jetzt')).toBeVisible();
  expect(await mountCall(page, 'weekOn', id, '2026-11-02')).toBe('A');
  expect(await mountCall(page, 'weekOn', id, '2026-11-09')).toBe('B');
  expect(await mountCall(page, 'weekOn', id, '2026-10-21')).toBe('A');
});
