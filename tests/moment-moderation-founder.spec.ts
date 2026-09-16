/**
 * Moderation am Ersatzgeraet im echten Schirm (1673, Card 11.27/11.41).
 *
 * Die zweite Haelfte zu `moment-moderation-founder.smoke.mjs`: der Smoke nagelt
 * fest, dass die Gegenseite das Paket annimmt — dieser Lauf, dass die
 * Vollansicht des Moments die Antwort liest. Ein Knopf, der wortlos fehlt, und
 * ein Grund, der immer steht, sehen entgegengesetzt aus; darum vier Lagen:
 *
 *   ersatz-anker       Knopf ja,  kein Grund
 *   ohne-beglaubigung  Knopf nein, Grund mit Geste
 *   p14                Knopf nein, Grund (derselbe Wortlaut wie im Profil)
 *   ac-kennung         Knopf nein, Grund ohne Geste (1673f)
 *   fremd              Knopf nein, kein Grund (**P13**)
 *
 * MUTANTEN — gemessen 15.09.2026 gegen 72b2e74c + diesen Bau:
 *   B1  Gruender-Beleg am eigenen Geraet nie vorbereitet  → rot an ersatz-anker (Knopf)
 *   B2  P14-Grund nie gerendert                           → rot an p14 (Grund)
 *   B3  P14-Grund IMMER gerendert                         → rot an ersatz-anker (kein Grund)
 *   B4  Beglaubigungs-Grund nie gerendert                 → rot an ohne-beglaubigung
 *   B5  Grund der alten Kennung nie gerendert             → rot an ac-kennung (16.09.2026)
 * Der Lauf haelt beim ersten roten Halt an; genannt ist also der erste.
 * Heiler Baum gruen.
 *
 * Laeuft als:  npx playwright test tests/moment-moderation-founder.spec.ts
 */
import { test, expect, type Page } from '@playwright/test';

const P14 = 'stehst du noch mit einem Gerät';
const CERT = 'Gerät für eure Gruppe bestätigen';
const ALT = 'Kennung aus einer älteren App-Fassung';

async function oeffne(page: Page, lage: string): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (l) => {
    const m = await import('/tests/moment-moderation-founder.mount.ts');
    await (m as never as { mount: (s: string) => Promise<void> }).mount(l);
  }, lage);
  const host = page.locator('#tmp-1673');
  await host.getByRole('button', { name: /Kegelclub/ }).first().click();
  await page.getByRole('button', { name: 'Beitrag von Ben öffnen' }).click();
  // VORBEDINGUNG: die Vollansicht steht wirklich — sonst waere „nichts da" trivial wahr.
  await expect(page.getByText('Neun Kegel auf einen Wurf.').last()).toBeVisible();
}

test('Moderation am Ersatzgeraet: Knopf und Grund je Lage', async ({ page }) => {
  const knopf = () => page.getByRole('button', { name: 'Moment von Ben aus der Gruppe entfernen' });
  const p14 = () => page.getByText(P14, { exact: false });
  const cert = () => page.getByText(CERT, { exact: false });

  await oeffne(page, 'ersatz-anker');
  await expect(knopf()).toBeVisible();
  await expect(p14()).toHaveCount(0);
  await expect(cert()).toHaveCount(0);

  await oeffne(page, 'ohne-beglaubigung');
  await expect(cert()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Gerät bestätigen' }).last()).toBeVisible();
  await expect(knopf()).toHaveCount(0);

  await oeffne(page, 'p14');
  await expect(p14()).toBeVisible();
  await expect(knopf()).toHaveCount(0);

  // 1673f: die Lage, in der keine Geste hilft — der Grund steht trotzdem, und
  // die Beglaubigungs-Geste ausdruecklich NICHT (sie hielfe nicht).
  await oeffne(page, 'ac-kennung');
  await expect(page.getByText(ALT, { exact: false })).toBeVisible();
  await expect(cert()).toHaveCount(0);
  await expect(knopf()).toHaveCount(0);

  await oeffne(page, 'fremd');
  await expect(knopf()).toHaveCount(0);
  await expect(p14()).toHaveCount(0);
  await expect(cert()).toHaveCount(0);
  await expect(page.getByText(ALT, { exact: false })).toHaveCount(0);
});
