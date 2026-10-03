import { test, expect, type Page } from '@playwright/test';

/**
 * Die Aufschrift einer Termin-Pille ist weiß (2844c; 0 App Module.md: „What
 * stands on a palette solid is white").
 *
 * Die Pille ist eine volle Palette-Fläche (`bg-icon-<ton>-solid`), die mit dem
 * Thema NICHT kippt. Die Aufschrift stand auf `text-fg` — das kippt: im hellen
 * Thema fast schwarz auf mittlerem Ton. Gemessen wird darum die berechnete
 * Schriftfarbe jeder Pille in Monat und Tage, in beiden Themen.
 *
 * Gegenprobe (gemessen, 2888): in CalendarScreen.tsx jede der drei Stellen
 * einzeln zurück auf `text-fg` → genau die zwei Läufe dieser Pille werden rot,
 * hell und dunkel (dunkel ist `text-fg` hell, aber nicht weiß); die übrigen
 * vier bleiben grün.
 */

const MOUNT = '/tests/termin-pille-weiss.mount.ts';
const WEISS = 'rgb(255, 255, 255)';

type Pill = { title: string; bg: string; color: string };

async function mount(page: Page, mode: 'light' | 'dark'): Promise<void> {
  // Die Wahl liegt vor dem ersten Laden — boot-theme.js setzt die Klasse.
  await page.addInitScript((m) => localStorage.setItem('aregoland_dark_mode', m), mode);
  await page.goto('/');
  await page.evaluate(async (path) => {
    const m = await import(path);
    await m.mountCalendar();
  }, MOUNT);
}

async function pills(page: Page): Promise<Pill[]> {
  return page.evaluate(async (path) => (await import(path)).pills(), MOUNT);
}

async function openView(page: Page, label: string): Promise<void> {
  await page.getByRole('tab', { name: label, exact: true }).or(page.getByText(label, { exact: true })).first().click();
}

for (const mode of ['light', 'dark'] as const) {
  // Monat: die Zeilen-Pille im Tageskästchen. Tage: die Ganztags-Pille über
  // dem Raster und die Zeit-Pille im Raster (DraggableEventPill) — die drei
  // Stellen, die 2844c umgestellt hat. Alltag zeigt Karten, keine Pillen.
  for (const [view, title] of [['Monat', 'Pille Zehn'], ['Tage', 'Pille Ganztag'], ['Tage', 'Pille Zehn']] as const) {
    test(`${mode}: ${view}, „${title}" — die Aufschrift der Pille ist weiß`, async ({ page }) => {
      await mount(page, mode);
      await openView(page, view);
      await expect(page.getByText(title).first()).toBeVisible();
      const found = (await pills(page)).filter((p) => p.title === title);
      expect(found.length, `keine Pille „${title}" in ${view}`).toBeGreaterThan(0);
      for (const p of found) {
        expect(p.color, `${view}: „${p.title}" auf ${p.bg}`).toBe(WEISS);
      }
    });
  }
}
