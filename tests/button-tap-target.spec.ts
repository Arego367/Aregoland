import { test, expect } from '@playwright/test';

/**
 * Der Standard-Knopf haelt sein Tap-Ziel SELBST (0.1.7, R5).
 *
 * Anlass (1172a): `size="sm"` war `min-h-[44px] px-3` — hoch genug, aber um ein
 * 16-px-Symbol herum nur 40 px BREIT. Die Zusage der Doku („EAA-Touch-Ziel
 * 44 × 44 in allen Groessen") stimmte damit nicht, und weil `size="sm"` allein
 * an ueber hundert Stellen steht, waere „daran denken" ein Schalter und kein
 * Schutz (S12). Die Untergrenze steht seither in `TAP_ZIEL` und als LETZTES
 * Argument in `cn` — nach dem `className` der Aufrufstelle.
 *
 * Genau das prueft dieser Lauf, in zwei Richtungen:
 *   1. Jede Groesse mit nur einem Symbol darin misst >= 44 x 44 (`lg` >= 48,
 *      `icon-lg` >= 56).
 *   2. Eine Aufrufstelle, die die Grenze ABSICHTLICH unterschreiten will
 *      (`min-h-0 w-7 h-7 px-0` und Verwandte — die Formen, die vor 1172 im Code
 *      standen), kommt trotzdem auf 44 x 44 heraus.
 *
 * Die zweite Richtung ist der eigentliche Punkt und der Grund, warum das hier
 * steht und nicht im UI-Standard-Pruefer: der misst, was die App zeigt. Dass
 * ein Knopf sich nicht selbst kleinmachen KANN, laesst sich nur an einer
 * bewusst boesartigen Aufrufstelle zeigen — und die gehoert in keinen Schirm.
 *
 * Beide Erscheinungsbilder, weil die Groessen-Klassen zwar farbunabhaengig
 * sind, der Baustein seine Klassen aber je Variante zusammensetzt — ein
 * Fehler in der Reihenfolge koennte einseitig auftreten.
 */

const MODUL = '/tests/button-tap-target.mount.ts';

interface Mass {
  id: string;
  breite: number;
  hoehe: number;
}

interface MountModule {
  messen: (dark: boolean) => Promise<Mass[]>;
  ueberlauf: () => { id: string; px: number }[];
  abraeumen: () => Promise<void>;
}

/** Was die jeweilige Groesse mindestens messen muss (siehe `TAP_ZIEL`). */
const SOLL: Record<string, number> = {
  sm: 44,
  md: 44,
  lg: 48,
  icon: 44,
  'icon-lg': 56,
  'sabotage-abzeichen': 44,
  'sabotage-senden': 44,
  'sabotage-null': 44,
  'sabotage-icon': 44,
};

test.use({ viewport: { width: 390, height: 844 } });

for (const dark of [false, true]) {
  test(`Knopf haelt sein Tap-Ziel — ${dark ? 'Dunkel' : 'Hell'}`, async ({ page }) => {
    await page.goto('/');
    // Erst messen, wenn die App gerendert hat: ihre Stile kommen mit dem App-Modul,
    // und das laedt erst nach dem Geraete-Tresor (Card 0.88). Direkt nach `goto`
    // gemessen, lag das Ergebnis vor den Stilen — mit 30-40 ms mehr Startzeit rot.
    await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, null, { timeout: 60_000 });
    let ueberlauf: { id: string; px: number }[] = [];
    const masse = await page.evaluate(async ({ modul, isDark }) => {
      const m = (await import(modul)) as MountModule;
      const out = await m.messen(isDark);
      const ueber = m.ueberlauf();
      await m.abraeumen();
      return { out, ueber };
    }, { modul: MODUL, isDark: dark }).then(({ out, ueber }) => {
      ueberlauf = ueber;
      return out;
    });

    // Erst beweisen, dass ueberhaupt gemessen wurde — sonst ist „kein Verstoss"
    // auf einer leeren Liste trivial erfuellt.
    expect(masse.map((m) => m.id).sort()).toEqual(Object.keys(SOLL).sort());

    // Weich, damit ALLE Verstoesse in einem Lauf herauskommen: sonst verdeckt
    // der erste die uebrigen und man braucht einen Lauf je Groesse.
    for (const { id, breite, hoehe } of masse) {
      const soll = SOLL[id];
      expect
        .soft(Math.round(breite), `${id} — Breite (${Math.round(breite)}x${Math.round(hoehe)} px)`)
        .toBeGreaterThanOrEqual(soll);
      expect
        .soft(Math.round(hoehe), `${id} — Hoehe (${Math.round(breite)}x${Math.round(hoehe)} px)`)
        .toBeGreaterThanOrEqual(soll);
    }

    // 5900: in a shared row of `flex-1` buttons no label runs past its button
    // and the row does not run past its width — the label wraps instead.
    expect(ueberlauf.map((u) => u.id).sort()).toEqual(['reihe', 'zeile-kurz', 'zeile-satz', 'zeile-wort']);
    for (const { id, px } of ueberlauf) {
      expect.soft(px, `${id} — runs ${px} px past its box`).toBeLessThanOrEqual(1);
    }
  });
}
