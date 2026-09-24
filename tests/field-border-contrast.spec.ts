import { test, expect } from '@playwright/test';

/**
 * EAA-Wächter für die Rand-Rolle der Bedienelemente (`0 App Module.md` 0.1.2
 * → `--line-strong`).
 *
 * Ein Eingabefeld hebt sich vom Seitengrund weder durch seine Fläche
 * (`--surface`, 1,04:1) noch durch seinen Rand ab, solange dieser Rand aus
 * `--line` kommt (1,4:1 hell / 1,5:1 dunkel). Wer schlecht sieht, erkennt dann
 * nicht, wo das Feld anfängt und aufhört. WCAG 1.4.11 verlangt für die
 * Begrenzung eines Bedienelements **3:1** — dafür gibt es `--line-strong`
 * (50 % Text-auf-Transparent, der knappste tragende Wert).
 *
 * Genau die „leise kaputt"-Klasse: Die Zusicherung steht als Kommentar in
 * theme.css, aber niemand merkt, wenn sie bricht — ein gesenkter Prozentwert
 * oder ein `border-line` statt `border-line-strong` in einem der vier
 * Bausteine sieht auf dem Bildschirm des Sehenden unverändert aus. Erst wer die
 * App mit schwachen Augen bedient, findet die Felder nicht mehr.
 *
 * Gemessen wird an den ECHT gerenderten Bausteinen (Eingabefeld 0.1.37,
 * Auswahl-Feld 0.1.32, Zahlen-Feld 0.1.31, Dauer 0.1.18), in BEIDEN
 * Erscheinungsbildern und über allen drei Flächen (`background`, `surface`,
 * `surface-2`) — ein Feld kann auf jeder davon sitzen, und `surface-2` ist
 * immer der engste Fall.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

/** WCAG 1.4.11 für die Begrenzung eines Bedienelements. */
const NOETIG = 3;

interface Messung {
  ground: string;
  feld: string;
  ratio: number;
  rand: string;
  grund: string;
}

test.describe('Rand-Kontrast der Bedienelemente', () => {
  for (const dark of [false, true]) {
    test(`Feld-Ränder halten 3:1 (${dark ? 'dunkel' : 'hell'})`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => {
        // Reines Dev-Server-Artefakt: die App registriert den Service Worker
        // nur im gebauten Stand; unter `vite dev` liefert /sw.js index.html.
        if (String(e).includes('ServiceWorker')) return;
        errors.push(String(e));
      });
      await page.goto('/');
      await page.waitForSelector('button', { state: 'visible' });

      const groundCount: number = await page.evaluate(async (d) => {
        const m = await import('/tests/field-border-contrast.mount.ts');
        return await m.mountFieldsForTest(d);
      }, dark);
      expect(errors, `Seitenfehler: ${errors.join('\n')}`).toEqual([]);
      expect(groundCount, 'alle drei Flächen wurden gerendert').toBe(3);

      const messungen: Messung[] = await page.evaluate(() => {
        /**
         * Farb-String → sRGB. Das Theme rechnet in oklch()/color-mix(); ein
         * Regex auf Zahlen würde dessen L/C/H als R/G/B missdeuten. Darum die
         * Umrechnung dem Browser selbst überlassen: auf ein 1×1-Canvas malen
         * und das Pixel zurücklesen — dabei bildet er auch Farben ab, die
         * ausserhalb von sRGB liegen (wie bei `--danger`).
         */
        const cv = document.createElement('canvas');
        cv.width = cv.height = 1;
        const ctx = cv.getContext('2d', { willReadFrequently: true })!;
        const toRgba = (color: string): [number, number, number, number] => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = '#000';
          ctx.fillStyle = color; // ungültig → bleibt #000, fällt als Ausreisser auf
          ctx.globalCompositeOperation = 'copy';
          ctx.fillRect(0, 0, 1, 1);
          const d = ctx.getImageData(0, 0, 1, 1).data;
          return [d[0], d[1], d[2], d[3] / 255];
        };
        const over = (fg: [number, number, number, number], bg: number[]) =>
          [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
        const relLum = ([r, g, b]: number[]) => {
          const f = (v: number) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        /** Deckende Fläche hinter einem Element: den Baum hoch, Schicht für Schicht. */
        const bgOf = (el: Element): number[] => {
          const stack: [number, number, number, number][] = [];
          for (let cur: Element | null = el; cur; cur = cur.parentElement) {
            const c = toRgba(getComputedStyle(cur).backgroundColor);
            if (c[3] > 0) stack.push(c);
            if (c[3] >= 0.999) break;
          }
          let base = [255, 255, 255];
          for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base);
          return base;
        };

        const out: Messung[] = [];
        for (const box of document.querySelectorAll<HTMLElement>('[data-ground]')) {
          const ground = box.dataset.ground!;
          const grundRgb = bgOf(box);
          for (const el of box.querySelectorAll<HTMLElement>('*')) {
            // The button has a test of its own below (rest and hover).
            if (el.closest('[data-knopf]')) continue;
            const cs = getComputedStyle(el);
            // Nur die BEGRENZUNG eines Elements zählt — ein Rand auf allen vier
            // Seiten in derselben Farbe. Ein einseitiger Strich ist ein
            // Trennstrich INNERHALB eines Bausteins (etwa zwischen Zahl und
            // Einheit im Zahlen-Feld); der trägt nach 0.1.2 weiter `--line` und
            // darf hier nicht als Feld-Rand durchgehen.
            const seiten = [
              [cs.borderTopWidth, cs.borderTopColor],
              [cs.borderRightWidth, cs.borderRightColor],
              [cs.borderBottomWidth, cs.borderBottomColor],
              [cs.borderLeftWidth, cs.borderLeftColor],
            ] as const;
            if (seiten.some(([w]) => !parseFloat(w))) continue;
            if (new Set(seiten.map(([, c]) => c)).size !== 1) continue;
            const randFarbe = toRgba(cs.borderTopColor);
            if (randFarbe[3] === 0) continue;
            // Der Rand liegt AUF der eigenen Fläche des Feldes (border-box) und
            // grenzt nach aussen an die Fläche, auf der das Feld sitzt.
            const eigen = bgOf(el);
            const rand = over(randFarbe, eigen);
            const [hi, lo] = [relLum(rand), relLum(grundRgb)].sort((a, b) => b - a);
            const r = (el as HTMLElement).getBoundingClientRect();
            if (r.width < 4 || r.height < 4) continue;
            out.push({
              ground,
              feld: (el.getAttribute('aria-label') ?? el.className ?? el.tagName).slice(0, 60),
              ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100,
              rand: rand.map(Math.round).join(','),
              grund: grundRgb.map(Math.round).join(','),
            });
          }
        }
        return out;
      });

      // Untergrenze: ohne sie wäre „alle halten 3:1" auf einer leeren Seite
      // trivial erfüllt — der Test könnte gar nicht mehr durchfallen. Fünf
      // Bausteine × drei Flächen, jeder mit mindestens einem Rand.
      expect(messungen.length, 'es wurden überhaupt Ränder gemessen').toBeGreaterThanOrEqual(15);

      const zuSchwach = messungen.filter((m) => m.ratio < NOETIG);
      expect(
        zuSchwach,
        `Feld-Ränder unter ${NOETIG}:1 (WCAG 1.4.11):\n${zuSchwach
          .map((m) => `  ${m.ratio}:1 auf ${m.ground} — rand(${m.rand}) grund(${m.grund}) — ${m.feld}`)
          .join('\n')}`,
      ).toEqual([]);
    });
  }

  // 0.1.7: the `secondary` button's fill is no boundary on any ground
  // (surface-2 on surface-2 is 1:1), so its edge is the `border-line-strong`
  // border — and that edge has to hold 3:1 at rest AND on hover. Hover is
  // measured because a `brightness` filter there would lighten the border
  // toward its ground in the light theme; the edge itself is the feedback.
  for (const dark of [false, true]) {
    test(`Secondary button edge holds 3:1 at rest and on hover (${dark ? 'dark' : 'light'})`, async ({ page }) => {
      // The test host stacks all three grounds and the app page does not
      // scroll — tall enough that the pointer can reach every button.
      await page.setViewportSize({ width: 800, height: 2400 });
      await page.goto('/');
      await page.waitForSelector('button', { state: 'visible' });
      await page.evaluate(async (d) => {
        const m = await import('/tests/field-border-contrast.mount.ts');
        return await m.mountFieldsForTest(d);
      }, dark);

      type M = Awaited<ReturnType<typeof import('./field-border-contrast.mount').measureSecondaryButtons>>;
      const rest: M = await page.evaluate(async () => {
        const m = await import('/tests/field-border-contrast.mount.ts');
        return await m.measureSecondaryButtons();
      });

      const hover: M = [];
      for (const ground of ['background', 'surface', 'surface-2']) {
        await page.hover(`#field-border-test-host [data-ground="${ground}"] [data-knopf="secondary"]`);
        hover.push(
          ...(await page.evaluate(async (g) => {
            const m = await import('/tests/field-border-contrast.mount.ts');
            return await m.measureSecondaryButtons(g);
          }, ground)),
        );
      }
      await page.mouse.move(0, 0);

      const all = [
        ...rest.map((m) => ({ ...m, state: 'rest' })),
        ...hover.map((m) => ({ ...m, state: 'hover' })),
      ];
      const report = all
        .map((m) => `  ${m.state} on ${m.ground}: ${m.ratio}:1 — edge(${m.edge}) ground(${m.groundRgb}) border ${m.borderWidth} filter ${m.filter}`)
        .join('\n');
      console.log(`secondary button (${dark ? 'dark' : 'light'}):\n${report}`);

      // Floor: three grounds × two states, or "all hold" is trivially true.
      expect(rest.length, 'a secondary button on every ground (rest)').toBe(3);
      expect(hover.length, 'a secondary button on every ground (hover)').toBe(3);

      const tooWeak = all.filter((m) => m.ratio < NOETIG);
      expect(tooWeak, `secondary button edge under ${NOETIG}:1 (WCAG 1.4.11):\n${report}`).toEqual([]);
    });
  }
});
