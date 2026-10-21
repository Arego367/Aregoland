import { test, expect } from '@playwright/test';

/**
 * 3529: Die Android-Zurück-Taste folgt dem Zurück-Pfeil der App.
 *
 * Die Shell fragt `window.__aregolandDeviceBack()`; nur ein `false` lässt die App
 * gehen. Geprüft wird die Reihenfolge des Routers (device-back.ts):
 *   • offener Dialog: sein eigener Pfeil, sonst sein Esc-Ausgang; ohne Ausgang
 *     bleibt der Druck stehen (true, nichts passiert)
 *   • Vollbild-Fläche: ihr Pfeil, ihr markierter Schleier, sonst geht die App
 *   • Bildschirm: der innerste sichtbare Pfeil (Unteransicht vor Kopf),
 *     nie ein gesperrter oder unsichtbarer
 *   • kein Pfeil: Startseite über den Rückfall; auf der Startseite geht die App
 */

const MODUL = '/tests/device-back.mount.ts';

interface Lage {
  subView: boolean;
  dialog: { open: boolean; dismissable: boolean; withArrow: boolean };
  surface: 'none' | 'withArrow' | 'bare' | 'backdrop';
  screen: 'dashboard' | 'other';
}
interface Befund { answer: boolean; log: string[]; globalInstalled: boolean }

const ZU = { open: false, dismissable: true, withArrow: false };
const base: Lage = { subView: false, dialog: ZU, surface: 'none', screen: 'other' };

const faelle: Array<{ name: string; lage: Lage; answer: boolean; log: string[] }> = [
  { name: 'Kopf-Pfeil', lage: base, answer: true, log: ['head'] },
  { name: 'Unteransicht vor Kopf', lage: { ...base, subView: true }, answer: true, log: ['sub'] },
  { name: 'Dialog: Esc-Ausgang', lage: { ...base, subView: true, dialog: { ...ZU, open: true } }, answer: true, log: ['dialog-esc'] },
  { name: 'Dialog: eigener Pfeil', lage: { ...base, dialog: { open: true, dismissable: true, withArrow: true } }, answer: true, log: ['dialog-arrow'] },
  { name: 'Dialog ohne Ausgang hält', lage: { ...base, dialog: { ...ZU, open: true, dismissable: false } }, answer: true, log: [] },
  { name: 'Fläche: ihr Pfeil', lage: { ...base, subView: true, surface: 'withArrow' }, answer: true, log: ['surface'] },
  { name: 'Fläche: Schleier', lage: { ...base, surface: 'backdrop' }, answer: true, log: ['backdrop'] },
  { name: 'Fläche ohne Pfeil: App geht', lage: { ...base, subView: true, surface: 'bare' }, answer: false, log: [] },
];

test.use({ viewport: { width: 390, height: 844 } });

test.describe('Android-Zurück (3529)', () => {
  for (const f of faelle) {
    test(f.name, async ({ page }) => {
      await page.goto('/');
      const got = await page.evaluate(async ({ modul, lage }) => {
        const m = await import(modul);
        return m.druecken(lage) as Promise<Befund>;
      }, { modul: MODUL, lage: f.lage });
      expect(got.globalInstalled).toBe(true);
      expect(got.log).toEqual(f.log);
      expect(got.answer).toBe(f.answer);
    });
  }

  test('ohne Pfeil: Rückfall zur Startseite, auf der Startseite geht die App', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async ({ modul }) => {
      const m = await import(modul);
      // Den Kopf-Pfeil gibt es auf der Startseite nicht: die Fläche ohne Pfeil
      // ist hier nicht im Spiel, also wird der Kopf ausgeblendet.
      const style = document.createElement('style');
      style.textContent = '#device-back-host header{display:none}';
      document.head.appendChild(style);
      const other = await m.druecken({ subView: false, dialog: { open: false, dismissable: true, withArrow: false }, surface: 'none', screen: 'other' });
      const home = await m.druecken({ subView: false, dialog: { open: false, dismissable: true, withArrow: false }, surface: 'none', screen: 'dashboard' });
      return { other, home };
    }, { modul: MODUL });
    expect(result.other).toEqual({ answer: true, log: ['fallback'], globalInstalled: true });
    expect(result.home).toEqual({ answer: false, log: [], globalInstalled: true });
  });
});
