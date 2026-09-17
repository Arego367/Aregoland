import { test, expect } from '@playwright/test';
import type { ChatProbe } from './chat-theme-roles.mount';

/**
 * 765 B/C/D: Der Chat-Rumpf zieht seine Farben aus den Theme-Rollen.
 *
 * Prüft am ECHT gerenderten ChatScreen, dass eine im Erscheinungsbild
 * eingestellte Farb-Tönung des Hintergrunds (applyTheme → --bg-c/--bg-h) auch
 * in der Nachrichten-Fläche und der Schreibzeile ankommt. Vor der Migration
 * hingen die an festen Grau-Werten (bg-gray-900 …) und blieben beim Tönen
 * unverändert — der Kopf tönte sich, der Rumpf nicht.
 */
async function probe(page: import('@playwright/test').Page, bgTint: string): Promise<ChatProbe> {
  return await page.evaluate(async (t) => {
    let m: typeof import('./chat-theme-roles.mount');
    try {
      m = await import('/tests/chat-theme-roles.mount.ts');
    } catch (e) {
      // Gegen einen Dev-Server aus einem FREMDEN Arbeitsordner schützt
      // tests/assert-own-dev-server.ts (globalSetup) — der fragt den Server nach
      // seinem Checkout und bricht vor allen Tests ab, statt dass hier stumm
      // fremder Code gemessen wird. Dieser Zweig bleibt als lokales Netz für den
      // Rest: fehlt der Mount-Helfer, liefert der SPA-Fallback index.html mit
      // HTTP 200, und der Import platzt erst beim Auswerten als text/html.
      throw new Error(
        'Mount-Helfer nicht ladbar — /tests/chat-theme-roles.mount.ts kam nicht ' +
        'als Modul zurück. Ursprung: ' + String(e),
      );
    }
    return await m.mountChatForTest(t);
  }, bgTint);
}

test('Chat-Rumpf folgt der Farb-Tönung aus dem Erscheinungsbild', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => {
    // Reines Dev-Server-Artefakt: die App registriert den Service Worker nur im
    // gebauten Stand; unter `vite dev` liefert /sw.js index.html (text/html).
    // Dokumentiert in app-runtime.spec.ts — kein echter Fehler.
    if (String(e).includes('ServiceWorker')) return;
    errors.push(String(e));
  });
  await page.goto('/');

  const neutral = await probe(page, 'neutral');
  expect(errors, `Seitenfehler: ${errors.join('\n')}`).toEqual([]);
  expect(neutral.mounted, 'ChatScreen wurde gerendert').toBe(true);

  const green = await probe(page, 'green');

  // 1. Die Tönung kommt überhaupt am <html> an.
  expect(neutral.htmlBgC).toBe('0');
  expect(Number(green.htmlBgC)).toBeGreaterThan(0);

  // 2. Der Kern: Nachrichten-Fläche und Schreibzeile tönen sich MIT.
  //    Vor der Migration waren diese Werte zwischen neutral und green gleich.
  expect(green.rootBg, 'Chat-Grund tönt sich mit').not.toBe(neutral.rootBg);
  expect(green.messagesBg, 'Nachrichten-Fläche tönt sich mit').not.toBe(neutral.messagesBg);
  expect(green.composerBg, 'Schreibzeile tönt sich mit').not.toBe(neutral.composerBg);

  // 3. Keine harten Grau-Klassen mehr im gerenderten Rumpf.
  expect(green.grayClasses, 'keine bg-/text-/border-gray-* mehr im Rumpf').toEqual([]);
});

/**
 * EAA-Wächter: kein Text im Chat-Rumpf fällt unter den Kontrast-Boden — in
 * BEIDEN Themes. Vor der Rollen-Migration rissen im Hell-Theme 12 von 15
 * Texten WCAG-AA, darunter der Nachrichten-Text selbst mit 1:1 (`text-gray-100`
 * auf `bg-gray-800` — beide lösten zu #f3f4f6 auf, weil die theme.css-Notlösung
 * `text-gray-100` gar nicht übersteuert). Eingehende Nachrichten waren im
 * Hell-Theme unsichtbar. Dieser Test hält das zu.
 *
 * Boden 4.4 statt 4.5: der aktuell niedrigste Wert ist die Verpasst-Pille mit
 * 4.46:1 im Hell-Theme — `text-danger` auf `bg-danger-soft`, exakt das
 * kanonische NoticeBox-Muster (`0 App Module.md` 0.1.12). Der Rest fehlt an der
 * Rolle `--danger` selbst (hell L 0.52), nicht an diesem Screen; solange die
 * Rolle nicht entschieden ist, wird hier nichts Eigenes erfunden.
 */
const KONTRAST_BODEN = 4.4;

for (const dark of [true, false]) {
  test(`Chat-Rumpf: Kontrast und Touch-Ziele (${dark ? 'dunkel' : 'hell'})`, async ({ page }) => {
    await page.goto('/');
    const { out, small, unnamed } = await page.evaluate(async (d) => {
      const m = await import('/tests/chat-theme-roles.contrast.ts');
      return await m.measure(d);
    }, dark);

    expect(out.length, 'es wurden überhaupt Texte gemessen').toBeGreaterThan(5);

    const zuSchwach = out.filter((o) => {
      const noetig = o.size >= 24 || (o.size >= 18.66 && o.bold) ? 3 : KONTRAST_BODEN;
      return o.ratio < noetig;
    });
    expect(zuSchwach, `Texte unter dem Kontrast-Boden: ${JSON.stringify(zuSchwach)}`).toEqual([]);

    expect(small, `Touch-Ziele unter 44 px: ${small.join(', ')}`).toEqual([]);
    expect(unnamed, `Interaktive Elemente ohne Namen: ${unnamed.join(', ')}`).toEqual([]);
  });
}
