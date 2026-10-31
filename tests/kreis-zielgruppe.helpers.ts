/** Shared steps of the „… zuweisen" audience specs (4115t) — see `kreis-zielgruppe.mount.ts`. */
import { expect, type Locator, type Page } from '@playwright/test';

export const ANNA = 'AL-TEST-ANNA-0002';
export const BENE = 'AL-TEST-BENE-0003';
export const CARO = 'AL-TEST-CARO-0004';
const MODUL = '/tests/kreis-zielgruppe.mount.ts';

export type Sent = { kind: string; id: string; to: string[]; audience: string[] | null };

export async function sends(page: Page, kind: string): Promise<Sent[]> {
  const all = await page.evaluate(async (m) => (await import(m)).sendsNow(), MODUL) as Sent[];
  return all.filter((s) => s.kind === kind);
}

/**
 * Mounts the group, taps the area's add button, unticks `untick` in the
 * assign window and confirms — returns the compose sheet that opens then
 * (or the page's last dialog when no sheet follows).
 */
export async function zuweisen(page: Page, addLabel: string, assignTitle: string, untick: string[]): Promise<Locator> {
  await page.goto('/');
  await page.evaluate(async (m) => { await (await import(m)).mountZielgruppe(); }, MODUL);
  await page.locator('#zielgruppe-host').getByRole('button', { name: addLabel, exact: true }).first().click();
  const assign = page.getByRole('dialog', { name: assignTitle });
  await expect(assign).toBeVisible();
  // No „Ich selbst" row in an area's window (4115t): the author always has it.
  await expect(assign.getByRole('checkbox', { name: 'Ich selbst' })).toHaveCount(0);
  for (const name of untick) await assign.getByRole('checkbox', { name }).click();
  await assign.getByRole('button', { name: 'Anlegen' }).click();
  await expect(assign).toHaveCount(0);
  const sheet = page.getByRole('dialog').last();
  await expect(sheet).toBeVisible();
  return sheet;
}

/** The send reached Anna and Bene, never Caro (the one unticked). */
export function onlyChosen(s: Sent): void {
  expect(s.to).toEqual(expect.arrayContaining([ANNA, BENE]));
  expect(s.to).not.toContain(CARO);
}
