import { test, expect, type Page } from '@playwright/test';

/**
 * 4123 / 4234 (card 11 11.31, Fassung 2 and 3): the timetable area of a group as a person
 * meets it. Every new plan starts with the time line (time, colour stripe,
 * room, „Jetzt", breaks as „Pause · 20 Min", a double lesson says so); no
 * source pills over the plan; „Was muss mit" is gone on a day without things;
 * the view is chosen under „Plan bearbeiten" (the pencil) and stays on this device; the
 * week view replaces the list and „Ganze Woche"; the time grid is a compact
 * list where a new start moves only its own row and an overlap shows in red;
 * subjects are chips with their picture, a new one is made inline and carries
 * what to bring; a plan from before keeps its things; with alternating weeks
 * the plan knows by itself which week it is. 4316 (Fassung 2 of the view):
 * no day title, no buttons under the plan — the pencil in the head opens the
 * page at the card „Stunden"; „Heute frei" beside it; an empty plan is one
 * sentence and one button; a grid cell on the page (card „Stunden") opens the
 * slim sheet with only the subjects, a tap saves and moves on, „Neues Fach"
 * stays in the sheet. 5113: the week in the view itself is only read.
 *
 * The clock stands on Wednesday 28.10.2026, 10:05 in Berlin: Sport
 * (09:50–10:35) is on now.
 */
test.use({ timezoneId: 'Europe/Berlin', locale: 'de-DE', viewport: { width: 420, height: 900 } });

const HOST = '#timetable-4123-host';

async function start(page: Page, opts: { legacy?: boolean; alternating?: boolean; empty?: boolean; at?: string } = {}): Promise<string> {
  await page.clock.install({ time: new Date(opts.at ?? '2026-10-28T09:05:00Z') });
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
  // 4316: no day title line — the plan starts with its first lesson.
  await expect(host.getByText(/^Heute · /)).toHaveCount(0);
  await expect(host.getByText('Jetzt')).toBeVisible();
  await expect(host.getByText('Pause · 20 Min')).toBeVisible();
  await expect(host.getByText('· Doppelstunde')).toBeVisible();
  await expect(host.getByText('Raum 112')).toBeVisible();
  await expect(host.getByRole('radio')).toHaveCount(0);
  // 5182: lesson number first (a double counts two), read out as „1.–2. Stunde";
  // time and room on one line under the subject.
  await expect(host.getByText('1–2', { exact: true })).toBeVisible();
  await expect(host.getByText('1.–2. Stunde', { exact: true })).toHaveCount(1);
  await expect(host.getByText('3', { exact: true })).toBeVisible();
  await expect(host.getByText(/^08:00–09:30 · Raum 112/)).toBeVisible();
  await expect(host.getByText('Aus Haus', { exact: true })).toHaveCount(0);
  await expect(host.getByRole('checkbox', { name: 'Turnbeutel' })).toBeVisible();
  // 4316: the pencil in the head; no buttons under the plan.
  await expect(host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' })).toHaveText('');
  for (const gone of ['Plan bearbeiten', 'Stunde eintragen', 'Zeiten der Stunden', 'Weiteren Stundenplan anlegen']) {
    await expect(host.getByRole('button', { name: gone, exact: true })).toHaveCount(0);
  }
  // 5113: the area is only read — „Heute frei" moved to the page, no lesson row is a button.
  await expect(host.getByRole('button', { name: 'Heute frei' })).toHaveCount(0);
  await expect(host.getByRole('button', { name: /Sport/ })).toHaveCount(0);
  await expect(host.getByText('Namen ändern oder löschen')).toHaveCount(0);
});

test('an empty plan is one sentence and one button; a plan from before keeps its things', async ({ page }) => {
  await start(page, { empty: true });
  const host = page.locator(HOST);
  await expect(host.getByText('Für Leer ist noch nichts eingetragen.')).toBeVisible();
  await expect(host.getByRole('button', { name: 'Stunde eintragen' })).toBeVisible();
  for (const gone of ['Ganze Woche', 'Heute frei']) await expect(host.getByRole('button', { name: gone })).toHaveCount(0);
  await expect(host.getByText(/^Morgen/)).toHaveCount(0);
  await expect(host.getByText('Was muss mit')).toHaveCount(0);
  // „Stunde eintragen" opens the page; „Stunden" is always open (4938).
  await host.getByRole('button', { name: 'Stunde eintragen' }).click();
  await expect(host.getByRole('heading', { name: 'Stunden', exact: true })).toBeVisible();
  await expect(host.getByText('Tippe auf eine Stunde und wähle das Fach.')).toBeVisible();
  await host.getByRole('button', { name: 'Zurück' }).click();
  await expect(host.getByText('Heute nichts Besonderes.')).toHaveCount(0);

  await start(page, { legacy: true });
  await expect(host.getByRole('checkbox', { name: 'Malkittel' })).toBeVisible();
  await expect(host.getByRole('checkbox', { name: 'Turnbeutel' })).toBeVisible();
});

test('the view is chosen on the page „Plan bearbeiten" and stays on this device', async ({ page }) => {
  const id = await start(page);
  const host = page.locator(HOST);
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  // 4234: a page with cards, not a sheet — 4938 (Fassung 3): the plans as
  // pills with „+ Neu", „Stunden" always open under its head, three cards to
  // open, „Weitere Angaben" always open, Duplizieren · Löschen at the bottom.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(host.getByRole('radio', { name: 'Emma' })).toHaveAttribute('aria-checked', 'true');
  await expect(host.getByRole('button', { name: 'Stundenplan anlegen' })).toHaveText('Neu');
  await expect(host.getByRole('heading', { name: 'Stunden', exact: true })).toBeVisible();
  await expect(host.getByText('Tippe auf eine Stunde und wähle das Fach.')).toBeVisible();
  await expect(host.getByRole('radiogroup', { name: 'Wie kommt der Plan rein?' })).toHaveCount(0);
  await expect(host.getByText('Wechselwochen', { exact: false })).toHaveCount(0);
  for (const card of ['Fächer', 'Zeiten der Stunden', 'Ansicht']) {
    await expect(host.getByRole('button', { name: card, exact: true })).toHaveAttribute('aria-expanded', 'false');
  }
  for (const gone of ['Plan', 'Freie Tage', 'Links', 'Ansicht bei dir', 'Weiteren Stundenplan anlegen', 'Stundenplan löschen']) {
    await expect(host.getByRole('button', { name: gone, exact: true })).toHaveCount(0);
  }
  await expect(host.getByRole('heading', { name: 'Weitere Angaben' })).toBeVisible();
  await expect(host.getByLabel('Für wen')).toHaveValue('Emma');
  await expect(host.getByRole('button', { name: 'Feiertage und Schulferien von selbst' })).toBeVisible();
  await expect(host.getByRole('button', { name: 'Link hinzufügen' })).toBeVisible();
  await expect(host.getByRole('button', { name: 'Duplizieren' })).toHaveClass(/bg-accent-soft/);
  await expect(host.getByRole('button', { name: 'Löschen' })).toHaveClass(/bg-danger-soft/);
  await host.getByRole('button', { name: 'Ansicht', exact: true }).click();
  // One card open at a time.
  await expect(host.getByRole('radiogroup', { name: 'Wie kommt der Plan rein?' })).toHaveCount(0);
  await expect(host.getByRole('radio', { name: /Zeitleiste/ })).toHaveAttribute('aria-checked', 'true');
  // Saved at once — no „Speichern".
  await host.getByRole('radio', { name: /Bilderweg/ }).click();
  await expect(host.getByRole('button', { name: 'Speichern' })).toHaveCount(0);
  await host.getByRole('button', { name: 'Zurück' }).click();
  await expect(host.getByText('Schluss')).toBeVisible();
  await expect(host.getByText('08:00–09:30')).toHaveCount(0);
  expect(await mountCall(page, 'viewOf', id)).toBe('pictures');
  const p = await mountCall<Record<string, unknown>>(page, 'plan');
  expect(JSON.stringify(p)).not.toContain('pictures');
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await host.getByRole('button', { name: 'Ansicht', exact: true }).click();
  await host.getByRole('radio', { name: /^Woche/ }).click();
  await host.getByRole('button', { name: 'Zurück' }).click();
  await expect(host.getByRole('table')).toBeVisible();
  // 4316: every filled cell with its picture above the name, in the subject's colour.
  // 5113: in the view a cell is read, not tapped — no button.
  await expect(host.getByRole('button', { name: /Mittwoch, 3\. Stunde/ })).toHaveCount(0);
  const sport = host.getByRole('cell', { name: /Mittwoch, 3\. Stunde, 09:50 bis 10:35, Sport/ }).locator('span').first();
  await expect(sport).toContainText('⚽Sport');
  await expect(sport).toHaveClass(/bg-icon-green-soft/);
  await expect(host.getByText('Ganze Woche')).toHaveCount(0);
});

test('times as a chain: a later start and a removed row move every row after it', async ({ page }) => {
  await start(page);
  const host = page.locator(HOST);
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await host.getByRole('button', { name: 'Zeiten der Stunden', exact: true }).click();
  // The card Zeiten; a plan from before reads as a chain.
  await expect(host.getByRole('button', { name: 'Zeiten der Stunden', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(host.getByText('Gilt für jede Stunde. Eine Doppelstunde ist doppelt so lang.')).toBeVisible();
  await expect(host.getByRole('radio', { name: '45 Min' })).toHaveAttribute('aria-checked', 'true');
  await expect(host.getByRole('button', { name: /1\.–2\. Stunde.*Doppelstunde.*08:00–09:30/ })).toBeVisible();
  await expect(host.getByText('5. Stunde', { exact: true })).toBeVisible();
  // Only the ✕ on a plain lesson row; it names its row.
  await expect(host.getByRole('button', { name: '3. Stunde entfernen' })).toBeVisible();
  const beginn = host.getByLabel('Erste Stunde beginnt um');
  await beginn.click();
  await beginn.press('End');
  await beginn.press('Backspace');
  await beginn.press('Backspace');
  await beginn.pressSequentially('10');
  await expect(host.getByText('11:50–12:35')).toBeVisible();
  // Removing the first break moves all after it up by 20 minutes.
  await host.getByRole('button', { name: 'Pause · 20 Min entfernen' }).first().click();
  await expect(host.getByText('11:30–12:15')).toBeVisible();
  // A new break takes the last break's length and starts where the chain ends.
  await host.getByRole('button', { name: 'Pause', exact: true }).last().click();
  await expect(host.getByText('12:15–12:35')).toBeVisible();
  await expect(host.getByRole('radio', { name: '20 Min' })).toHaveAttribute('aria-checked', 'true');
  const p = await mountCall<{ chainStart: string; lessonMinutes: number; slots: { kind?: string; removed?: boolean; to: string }[] }>(page, 'plan');
  expect(p.chainStart).toBe('08:10');
  expect(p.lessonMinutes).toBe(45);
  const live = p.slots.filter((x) => !x.removed);
  expect(live.map((x) => x.kind)).toEqual(['double', 'lesson', 'lesson', 'break', 'lesson', 'break']);
});

test('5113: Raum and Lehrkraft in the cell sheet of a filled cell, saved when the field is left', async ({ page }) => {
  await start(page);
  const host = page.locator(HOST);
  await expect(host.getByText('Raum 112')).toBeVisible();
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  // An empty cell has no fields.
  await host.getByRole('button', { name: /^Montag, 1\.–2\. Stunde/ }).click();
  const leer = page.getByRole('dialog', { name: 'Montag · 1.–2. Stunde' });
  await expect(leer.getByText('Ein Fach antippen – dann kommt gleich die nächste Stunde.')).toBeVisible();
  await expect(leer.getByLabel('Raum')).toHaveCount(0);
  await expect(leer.getByLabel('Lehrkraft')).toHaveCount(0);
  await leer.getByRole('button', { name: 'Fertig' }).click();
  // A filled cell (Mittwoch, Mathe in Raum 112): both fields under the hint.
  await host.getByRole('button', { name: /^Mittwoch, 1\.–2\. Stunde.*Mathe/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Mittwoch · 1.–2. Stunde' });
  await expect(sheet.getByLabel('Raum')).toHaveValue('Raum 112');
  await sheet.getByLabel('Lehrkraft').fill('Frau Ahrens');
  await sheet.getByLabel('Raum').fill('Turnhalle');
  await sheet.getByRole('button', { name: 'Fertig' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const p = await mountCall<{ lessons: { slotId: string; weekday: number; room?: string; teacher?: string; subject: string; removed?: boolean }[] }>(page, 'plan');
  expect(p.lessons.find((l) => !l.removed && l.weekday === 2 && l.slotId === 's-08:00')).toMatchObject({ room: 'Turnhalle', teacher: 'Frau Ahrens', subject: 'Mathe' });
  await host.getByRole('button', { name: 'Zurück' }).click();
  await expect(host.getByText('Turnhalle · Frau Ahrens')).toBeVisible();
});

test('free days, „Heute frei" and links', async ({ page }) => {
  const id = await start(page);
  const host = page.locator(HOST);
  // Heute frei (4316, was „Heute krank"; 5113: on the page, first in „Freie Tage"):
  // in the area no lessons, no box, the sentence for everyone.
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await host.getByRole('button', { name: 'Heute frei' }).click();
  await expect(host.getByText('Heute: Emma hat frei')).toBeVisible();
  await expect(host.getByText('Alle in der Gruppe sehen das.')).toBeVisible();
  await host.getByRole('button', { name: 'Zurück' }).click();
  await expect(host.getByText('Heute: Emma hat frei')).toBeVisible();
  await expect(host.getByRole('checkbox', { name: 'Turnbeutel' })).toHaveCount(0);
  await expect(host.getByRole('button', { name: 'Doch zur Schule' })).toHaveCount(0);
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await host.getByRole('button', { name: 'Doch zur Schule' }).click();
  await expect(host.getByRole('button', { name: 'Heute frei' })).toBeVisible();
  await host.getByRole('button', { name: 'Zurück' }).click();
  await expect(host.getByRole('checkbox', { name: 'Turnbeutel' })).toBeVisible();
  // Public holidays computed on the device (5185: the field also names school breaks):
  // Reformationstag in Niedersachsen, „Doch Schule".
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await host.getByRole('button', { name: 'Feiertage und Schulferien von selbst' }).click();
  await page.getByRole('menuitemradio', { name: 'Niedersachsen' }).click();
  await host.getByRole('button', { name: /Reformationstag.*31\.10\.2026/ }).click();
  await host.getByRole('radio', { name: 'Doch Schule' }).click();
  await expect(host.getByText('Reformationstag')).toHaveClass(/line-through/);
  // A link at the plan: a bare address gets https://, it stands under the day.
  await host.getByRole('button', { name: 'Link hinzufügen' }).click();
  await host.getByLabel('Name', { exact: true }).fill('Wochenplan');
  await host.getByLabel('Adresse').fill('javascript:alert(1)');
  await host.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(host.getByText(/Das ist keine Web-Adresse/)).toBeVisible();
  await host.getByLabel('Adresse').fill('schule.example/wochenplan');
  await host.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(host.getByText('schule.example/wochenplan')).toBeVisible();
  await host.getByRole('button', { name: 'Zurück' }).click();
  await expect(host.getByText('Wochenplan', { exact: true })).toBeVisible();
  // An own free day today: „Heute: Herbstferien", no lessons.
  await mountCall(page, 'freeToday', id);
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await host.getByRole('button', { name: 'Zurück' }).click();
  await expect(host.getByText('Heute: Herbstferien')).toBeVisible();
  await expect(host.getByRole('checkbox', { name: 'Turnbeutel' })).toHaveCount(0);
  const p = await mountCall<{ holidayState: string; schoolDays: { date: string; school: boolean }[]; links: { url: string }[] }>(page, 'plan');
  expect(p.holidayState).toBe('NI');
  expect(p.schoolDays).toMatchObject([{ date: '2026-10-31', school: true }]);
  expect(p.links.map((l) => l.url)).toEqual(['https://schule.example/wochenplan']);
});

test('5184: „Ferien und Termine" — a month to read in the group, Ferien or Termin on the page, an entry opens to change', async ({ page }) => {
  const id = await start(page);
  const host = page.locator(HOST);
  await mountCall(page, 'monthEntries', id);
  // In the group: two cards, both closed; the month only to read.
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await host.getByRole('button', { name: 'Zurück' }).click();
  const woche = host.getByRole('button', { name: 'Ganze Woche' });
  const monat = host.getByRole('button', { name: 'Ferien und Termine' });
  await expect(woche).toHaveAttribute('aria-expanded', 'false');
  await expect(monat).toHaveAttribute('aria-expanded', 'false');
  await monat.click();
  await expect(host.getByText('Oktober 2026')).toBeVisible();
  await expect(host.getByText('In diesem Monat ist nichts eingetragen.')).toBeVisible();
  await expect(host.locator('[data-day="2026-10-28"]')).toHaveClass(/ring-accent/);
  await host.getByRole('button', { name: 'Nächster Monat' }).click();
  await expect(host.getByText('November 2026')).toBeVisible();
  const tag = (d: string) => host.locator(`[data-day="2026-11-${d}"]`);
  await expect(tag('04')).toHaveAttribute('data-free', '1');
  await expect(tag('11')).not.toHaveAttribute('data-free', '1');
  await expect(tag('11')).toHaveAttribute('data-event', '1');
  await expect(tag('30')).toHaveAttribute('data-free', '1');
  await expect(tag('12')).not.toHaveAttribute('data-free', '1');
  const liste = host.locator('[data-timetable-month] ul');
  await expect(liste.getByRole('listitem')).toHaveCount(3);
  await expect(liste.getByRole('listitem').nth(0)).toContainText('Pädagogischer Tag');
  await expect(liste.getByRole('listitem').nth(0)).toContainText('Termin · schulfrei');
  await expect(liste.getByRole('listitem').nth(1)).toContainText('Weihnachtsbasar');
  await expect(liste.getByRole('listitem').nth(1)).toContainText(/Termin(?! ·)/);
  await expect(liste.getByRole('listitem').nth(2)).toContainText('Ferien');
  await expect(liste.getByRole('button')).toHaveCount(0);
  // One card at a time.
  await woche.click();
  await expect(monat).toHaveAttribute('aria-expanded', 'false');
  await expect(host.getByText('November 2026')).toHaveCount(0);
  // A Termin with school does not change the day in the plan; the Termin
  // stands nowhere else in the group.
  const p0 = await mountCall<{ freeDays: { id: string; kind: string }[] }>(page, 'plan');
  expect(p0.freeDays.map((d) => d.kind)).toEqual(['holiday', 'event', 'holidays']);

  // On the page: the part is „Ferien und Termine", the kinds are Ferien · Termin.
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await expect(host.getByText('Ferien und Termine', { exact: true })).toBeVisible();
  await expect(host.getByText('An freien Tagen zeigt der Plan keine Stunden. Tipp auf einen Eintrag, um ihn zu ändern.')).toBeVisible();
  await host.getByRole('button', { name: 'Ferien oder Termin eintragen' }).click();
  await expect(host.getByRole('radio', { name: 'Termin' })).toHaveAttribute('aria-checked', 'true');
  await expect(host.getByRole('radio', { name: 'Feiertag' })).toHaveCount(0);
  await expect(host.getByPlaceholder('z. B. Elternsprechtag')).toBeVisible();
  await expect(host.getByRole('switch', { name: 'Ganzer Tag schulfrei' })).toHaveAttribute('aria-checked', 'false');
  await host.getByRole('radio', { name: 'Ferien' }).click();
  await expect(host.getByRole('switch', { name: 'Ganzer Tag schulfrei' })).toHaveCount(0);
  await expect(host.getByPlaceholder('z. B. Osterferien')).toBeVisible();
  // An own entry opens filled in: the school-free Termin with the switch on.
  await host.getByRole('button', { name: /Pädagogischer Tag/ }).click();
  await expect(host.getByLabel('Name', { exact: true }).first()).toHaveValue('Pädagogischer Tag');
  const schalter = host.getByRole('switch', { name: 'Ganzer Tag schulfrei' }).first();
  await expect(schalter).toHaveAttribute('aria-checked', 'true');
  await schalter.click();
  await host.getByRole('button', { name: 'Speichern' }).click();
  await expect(host.getByRole('button', { name: /Pädagogischer Tag/ })).toContainText(/Termin(?! ·)/);
  const p1 = await mountCall<{ freeDays: { id: string; kind: string; updatedAt: string }[] }>(page, 'plan');
  expect(p1.freeDays.find((d) => d.id === 'fd-paed')?.kind).toBe('event');
  expect(p1.freeDays.length).toBe(3);
  // „Entfernen" stays.
  await host.getByRole('button', { name: /Weihnachtsbasar/ }).click();
  await host.getByRole('button', { name: 'Entfernen' }).click();
  await expect(host.getByRole('button', { name: /Weihnachtsbasar/ })).toHaveCount(0);
});

test('„Stundenplan anlegen" asks only the card „Plan"; after „Anlegen" the new plan\'s page opens', async ({ page }) => {
  await start(page);
  const host = page.locator(HOST);
  // 4938: „+ Neu" beside the plans; the page asks only Für wen, source, alternating.
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await host.getByRole('button', { name: 'Stundenplan anlegen' }).click();
  await expect(host.getByRole('heading', { name: 'Plan', exact: true })).toBeVisible();
  await expect(host.getByRole('radiogroup', { name: 'Wie kommt der Plan rein?' })).toBeVisible();
  for (const gone of ['Fächer', 'Zeiten der Stunden', 'Ansicht', 'Duplizieren', 'Löschen']) {
    await expect(host.getByRole('button', { name: gone, exact: true })).toHaveCount(0);
  }
  await expect(host.getByRole('button', { name: 'Anlegen' })).toBeDisabled();
  await host.getByLabel('Für wen').fill('Mia');
  await host.getByRole('button', { name: 'Anlegen' }).click();
  // „Plan bearbeiten" of Mia: her pill chosen, the times from the suggestion.
  await expect(host.getByRole('radio', { name: 'Mia' })).toHaveAttribute('aria-checked', 'true');
  await host.getByRole('button', { name: 'Zeiten der Stunden', exact: true }).click();
  await expect(host.getByText('6. Stunde', { exact: true })).toBeVisible();
  await expect(host.getByText('12:25–13:10')).toBeVisible();
  // A tap on Emma's pill switches the page to her plan.
  await host.getByRole('radio', { name: 'Emma' }).click();
  await expect(host.getByRole('radio', { name: 'Emma' })).toHaveAttribute('aria-checked', 'true');
  await expect(host.getByLabel('Für wen')).toHaveValue('Emma');
  const plans = await page.evaluate(async () => {
    const m = await import('/tests/group-timetable-4123.mount.ts');
    const { loadTimetablePlans } = await import('/src/app/lib/group-timetable.ts');
    return loadTimetablePlans(m.GROUP).map((p) => ({ name: p.name, chainStart: p.chainStart, n: p.slots.length }));
  });
  expect(plans.find((p) => p.name === 'Mia')).toEqual({ name: 'Mia', chainStart: '08:00', n: 8 });
});

test('„Duplizieren": where to, then „Stundenplan anlegen" prefilled; „Anlegen" copies everything', async ({ page }) => {
  await start(page);
  const host = page.locator(HOST);
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await host.getByRole('button', { name: 'Link hinzufügen' }).click();
  await host.getByLabel('Name', { exact: true }).fill('Wochenplan');
  await host.getByLabel('Adresse').fill('schule.example/wochenplan');
  await host.getByRole('button', { name: 'Hinzufügen' }).click();
  await host.getByRole('button', { name: 'Duplizieren' }).click();
  const sheet = page.getByRole('dialog', { name: 'Stundenplan kopieren' });
  await expect(sheet.getByText('Wohin?')).toBeVisible();
  // This group first and chosen, the other after it.
  const chips = sheet.getByRole('radio');
  await expect(chips.first()).toHaveText('Testfamilie· diese Gruppe');
  await expect(chips.first()).toHaveAttribute('aria-checked', 'true');
  await expect(chips.nth(1)).toHaveText('Oma und Opa');
  await sheet.getByRole('button', { name: 'Kopieren' }).click();
  // Same group: „{name} (Kopie)"; „Abbrechen" creates nothing.
  await expect(host.getByLabel('Für wen')).toHaveValue('Emma (Kopie)');
  await host.getByRole('button', { name: 'Abbrechen' }).click();
  expect((await mountCall<unknown[]>(page, 'plansIn', 'testlauf-4123')).length).toBe(1);
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await host.getByRole('button', { name: 'Duplizieren' }).click();
  await page.getByRole('dialog', { name: 'Stundenplan kopieren' }).getByRole('button', { name: 'Kopieren' }).click();
  await host.getByRole('button', { name: 'Anlegen' }).click();
  await expect(host.getByRole('radio', { name: 'Emma (Kopie)' })).toHaveAttribute('aria-checked', 'true');
  const here = await mountCall<{ name: string; lessons: string[]; subjects: string[]; slots: number; links: string[] }[]>(page, 'plansIn', 'testlauf-4123');
  const [orig, copy] = [here.find((p) => p.name === 'Emma')!, here.find((p) => p.name === 'Emma (Kopie)')!];
  expect(copy.lessons).toEqual(orig.lessons);
  expect(copy.subjects).toEqual(orig.subjects);
  expect(copy.slots).toBe(orig.slots);
  expect(copy.links).toEqual(['https://schule.example/wochenplan']);
  // Another group: the name unchanged.
  await host.getByRole('radio', { name: 'Emma', exact: true }).click();
  await host.getByRole('button', { name: 'Duplizieren' }).click();
  const again = page.getByRole('dialog', { name: 'Stundenplan kopieren' });
  await again.getByRole('radio', { name: 'Oma und Opa' }).click();
  await again.getByRole('button', { name: 'Kopieren' }).click();
  await expect(host.getByLabel('Für wen')).toHaveValue('Emma');
  await host.getByRole('button', { name: 'Anlegen' }).click();
  const there = await mountCall<{ name: string; lessons: string[] }[]>(page, 'plansIn', 'testlauf-4123-b');
  expect(there.map((p) => p.name)).toEqual(['Emma']);
  expect(there[0].lessons).toEqual(orig.lessons);
});

test('the forty new pictures stand after today\'s twenty, each with its name', async ({ page }) => {
  await start(page);
  const host = page.locator(HOST);
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await host.getByRole('button', { name: 'Fächer', exact: true }).click();
  await host.getByRole('button', { name: 'Neues Fach' }).click();
  const pics = host.getByRole('radiogroup', { name: 'Bild' }).getByRole('radio');
  await expect(pics).toHaveCount(60);
  await expect(pics.nth(19)).toHaveAccessibleName('Rechenschieber');
  await expect(pics.nth(20)).toHaveAccessibleName('Bleistift');
  await expect(pics.nth(59)).toHaveAccessibleName('Basketball');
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

test('a grid cell: only the subjects, a tap saves and moves on, „Neues Fach" in the same sheet', async ({ page }) => {
  const id = await start(page);
  const host = page.locator(HOST);
  // 5113: the week in the view is only read — its cells are no buttons.
  await host.getByRole('button', { name: 'Ganze Woche' }).click();
  await expect(host.getByRole('columnheader', { name: /Montag/ })).toBeVisible();
  await expect(host.getByRole('button', { name: /^Montag, 1\.–2\. Stunde/ })).toHaveCount(0);
  // Cells are entered behind the pencil, card „Stunden".
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await host.getByRole('button', { name: /^Montag, 1\.–2\. Stunde/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Montag · 1.–2. Stunde' });
  await expect(sheet.getByText('08:00–09:30')).toBeVisible();
  await expect(sheet.getByText('Ein Fach antippen – dann kommt gleich die nächste Stunde.')).toBeVisible();
  // No weekday, no slot, no room or teacher, no „Speichern"; nothing to strike in an empty cell.
  for (const gone of ['Wochentag', 'Raum', 'Lehrkraft']) await expect(sheet.getByLabel(gone)).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Speichern' })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Stunde streichen' })).toHaveCount(0);
  // A chip tap saves at once and the sheet moves on to the next lesson.
  await sheet.getByRole('button', { name: /Sport/ }).click();
  const next = page.getByRole('dialog', { name: 'Montag · 3. Stunde' });
  await expect(next.getByText('09:50–10:35')).toBeVisible();
  // „Neues Fach" stays in the sheet: name, picture, the appointments' colour row.
  await next.getByRole('button', { name: 'Neues Fach' }).click();
  await next.getByLabel('Name', { exact: true }).fill('Werken');
  await next.getByRole('radio', { name: 'Hammer' }).click();
  await expect(next.getByRole('button', { name: 'Mehr Farben' })).toBeVisible();
  await next.getByRole('radiogroup', { name: 'Farbe' }).getByRole('radio').first().click();
  await next.getByRole('button', { name: 'Fach anlegen' }).click();
  // The new subject is in the cell, the sheet stands on the next one.
  const third = page.getByRole('dialog', { name: 'Montag · 4. Stunde' });
  await expect(third).toBeVisible();
  await third.getByRole('button', { name: 'Fertig' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(host.getByRole('button', { name: /^Montag, 1\.–2\. Stunde.*Sport/ })).toHaveText('⚽Sport');
  await expect(host.getByRole('button', { name: /^Montag, 3\. Stunde.*Werken/ })).toHaveText('🔨Werken');
  // A filled cell can be struck.
  await host.getByRole('button', { name: /^Montag, 1\.–2\. Stunde/ }).click();
  await page.getByRole('dialog', { name: 'Montag · 1.–2. Stunde' }).getByRole('button', { name: 'Stunde streichen' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Fertig' }).click();
  await expect(host.getByRole('button', { name: /^Montag, 1\.–2\. Stunde, .*noch kein Fach/ })).toBeVisible();
  const p = await mountCall<{ lessons: { weekday: number; slotId: string; subject: string; removed?: boolean }[]; subjects: { name: string; symbol: string; color?: string }[] }>(page, 'plan');
  const montag = p.lessons.filter((l) => l.weekday === 0 && !l.removed).map((l) => `${l.slotId}:${l.subject}`);
  expect(montag).toEqual(['s-09:50:Werken']);
  expect(p.subjects.find((s) => s.name === 'Werken')).toMatchObject({ symbol: '🔨', color: 'amber' });
  void id;
});

// 5017: „Wer darf ändern" — the creator chooses; who may not sees the plan with a notice.
test('„Wer darf ändern": the creator ticks a member; who may not sees only the pills, „Ansicht" and the notice', async ({ page }) => {
  await start(page);
  const host = page.locator(HOST);
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await expect(host.getByText('Wer darf ändern', { exact: true })).toBeVisible();
  await expect(host.getByText('Nur wer hier angehakt ist, kann den Plan ändern. Alle anderen sehen ihn nur.')).toBeVisible();
  const pills = host.getByRole('radiogroup', { name: 'Wer darf ändern' });
  await expect(pills.getByRole('radio', { name: 'Nur ich' })).toHaveAttribute('aria-checked', 'true');
  await pills.getByRole('radio', { name: 'Ausgewählte' }).click();
  await expect(host.getByText('Aras (du)')).toBeVisible();
  await host.getByText('Emma', { exact: true }).last().click();
  await expect.poll(async () => (await mountCall<{ editMode?: string; editors?: string[] }>(page, 'plan'))?.editors).toEqual(['testlauf-b']);
  expect((await mountCall<{ editMode?: string }>(page, 'plan'))?.editMode).toBe('chosen');
  await pills.getByRole('radio', { name: 'Alle' }).click();
  await expect.poll(async () => (await mountCall<{ editMode?: string }>(page, 'plan'))?.editMode).toBe('all');

  // Who may not.
  await page.evaluate(async () => {
    const m = await import('/tests/group-timetable-4123.mount.ts');
    m.mount(false);
  });
  await host.getByRole('button', { name: 'Stundenplan von Emma bearbeiten' }).click();
  await expect(host.getByText('Nur Aras darf diesen Plan ändern.')).toBeVisible();
  await expect(host.getByRole('button', { name: 'Ansicht', exact: true })).toBeVisible();
  for (const gone of ['Fächer', 'Zeiten der Stunden', 'Duplizieren', 'Löschen', 'Stundenplan anlegen']) {
    await expect(host.getByRole('button', { name: gone, exact: true })).toHaveCount(0);
  }
  await expect(host.getByRole('heading', { name: 'Weitere Angaben' })).toHaveCount(0);
  await expect(host.getByText('Wer darf ändern', { exact: true })).toHaveCount(0);
});

test('5113: a photo plan — „Bild hinzufügen" and the card „Tage" stand on the page, not in the area', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-28T09:05:00Z') });
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/group-timetable-4123.mount.ts');
    await m.photoPlan();
    m.mount();
  });
  const host = page.locator(HOST);
  await expect(host.getByRole('button', { name: 'Stundenplan von Mia bearbeiten' })).toBeVisible();
  await expect(host.getByRole('button', { name: 'Bild hinzufügen' })).toHaveCount(0);
  await expect(host.getByRole('button', { name: /Mittwoch/ })).toHaveCount(0);
  await host.getByRole('button', { name: 'Stundenplan von Mia bearbeiten' }).click();
  await expect(host.getByRole('button', { name: 'Bild hinzufügen' })).toBeVisible();
  await expect(host.getByRole('heading', { name: 'Tage', exact: true })).toBeVisible();
  await expect(host.getByText('Tippe auf einen Tag und trag ein, wann Schluss ist und was mitmuss.')).toBeVisible();
  await expect(host.getByRole('heading', { name: 'Stunden', exact: true })).toHaveCount(0);
  await host.getByRole('button', { name: /Mittwoch/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Mittwoch' });
  await sheet.getByLabel('Schluss').fill('12:25');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(host.getByText('bis 12:25')).toBeVisible();
  await host.getByRole('button', { name: 'Bild hinzufügen' }).click();
  await expect(page.getByRole('dialog', { name: 'Bild des Plans' })).toBeVisible();
});

test('5182: the day bar pages over school days; after the last lesson the next school day stands', async ({ page }) => {
  await start(page);
  const host = page.locator(HOST);
  const date = host.getByRole('button', { name: /– Datum wählen$/ });
  await expect(date).toHaveText('Mittwoch, 28. Oktober');
  await expect(date).toHaveClass(/text-accent/);
  await expect(host.getByText('Jetzt')).toBeVisible();
  // › one school day: Thursday has no lessons in this plan; „Morgen" is Friday's line now.
  await host.getByRole('button', { name: 'Nächster Tag' }).click();
  await expect(date).toHaveText('Donnerstag, 29. Oktober');
  await expect(date).toHaveClass(/text-fg(?!-)/);
  await expect(host.getByText('Jetzt')).toHaveCount(0);
  await expect(host.getByText('Donnerstag · schulfrei')).toBeVisible();
  await expect(host.getByText(/^Freitag · /)).toBeVisible();
  // Saturday and Sunday are skipped.
  await host.getByRole('button', { name: 'Nächster Tag' }).click();
  await host.getByRole('button', { name: 'Nächster Tag' }).click();
  await expect(date).toHaveText('Montag, 2. November');
  await host.getByRole('button', { name: 'Vorheriger Tag' }).click();
  await expect(date).toHaveText('Freitag, 30. Oktober');
  // „Heute" goes back.
  await host.getByRole('button', { name: 'Zu heute springen' }).click();
  await expect(date).toHaveText('Mittwoch, 28. Oktober');
  await expect(host.getByText('Sport', { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => /shown|gezeigt|day/i.test(k) && /timetable/i.test(k)))).toEqual([]);
});

test('5182: after school the default day is the next school day, with its line; paging back shows today without „Jetzt"', async ({ page }) => {
  await start(page, { at: '2026-10-28T11:00:00Z' });
  const host = page.locator(HOST);
  const date = host.getByRole('button', { name: /– Datum wählen$/ });
  await expect(date).toHaveText('Donnerstag, 29. Oktober');
  await expect(host.getByText('Heute ist Schluss – hier steht schon Donnerstag.')).toBeVisible();
  await host.getByRole('button', { name: 'Vorheriger Tag' }).click();
  await expect(date).toHaveText('Mittwoch, 28. Oktober');
  await expect(host.getByText('Heute ist Schluss', { exact: false })).toHaveCount(0);
  await expect(host.getByText('Sport', { exact: true }).first()).toBeVisible();
  await expect(host.getByText('Jetzt')).toHaveCount(0);
  await host.getByRole('button', { name: 'Zu heute springen' }).click();
  await expect(date).toHaveText('Donnerstag, 29. Oktober');
});
