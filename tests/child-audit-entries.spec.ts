import { test, expect, type Page } from '@playwright/test';

/**
 * Der Aenderungsverlauf eines Kindes in der Verwalter-Sicht (Aufgabe 1180).
 *
 * Zwei Dinge muessen dort stimmen, und beide fallen beim Lesen des Codes nicht
 * auf, weil die Zeile in beiden Faellen freundlich und vollstaendig AUSSIEHT:
 *
 *   1. Jede Art traegt eine Beschriftung in Menschensprache. Die Zuordnung ist
 *      ein `switch` mit einem Rueckfall auf den Rohwert — jede Art, die der
 *      Server schreibt und die dort fehlt, steht als nackte Kennung („konto",
 *      „guardian_link", „space_search") in der Oberflaeche eines Menschen.
 *   2. Die „von …"-Zeile nennt den RICHTIGEN Handelnden. Der Server gibt vom
 *      Verlauf nur `guardian_id` zurueck; die Zeilen, die das Kind selbst
 *      schreibt, tragen dort seine eigene Kennung. Ohne Unterscheidung las ein
 *      Verwalter „von einem anderen Verwalter" — eine Handlung, zugeschrieben
 *      an einen Menschen, der sie nicht getan hat. Eine falsche Zuschreibung
 *      ist schlimmer als eine fehlende Beschriftung.
 *
 * Dazu die Barrierefreiheits-Zusagen an der Liste (R5): der Text laeuft nicht
 * aus seiner Flaeche heraus, und Beschriftung wie Handelnden-Zeile halten den
 * WCAG-AA-Kontrast — hell wie dunkel.
 *
 * Laeuft ueber die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#child-audit-host';

/**
 * Der Vorrat, den der Einhaeng-Helfer unterschiebt — Kennungen und Anzahl
 * kommen aus IHM, nicht aus einer zweiten Abschrift hier. Die Liste der
 * Verwalter-Einstellungen erzeugt er selbst aus der App
 * (`GUARDIAN_SETTING_CATEGORIES`), eine neue steht also von selbst mit drin.
 */
async function vorrat(page: Page): Promise<{ kategorie: string; aktion: string }[]> {
  return page.evaluate(async () => {
    const m = await import('/tests/child-audit-entries.mount.ts');
    return m.AUDIT_ROWS.map((r) => ({ kategorie: r.kategorie, aktion: r.aktion }));
  });
}

async function mount(page: Page, opts: { named?: boolean } = {}): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (o) => {
    let m: typeof import('./child-audit-entries.mount');
    try {
      m = await import('/tests/child-audit-entries.mount.ts');
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountChildAudit(o);
  }, opts);
  // In die Kind-Detailansicht ist der Schirm ueber `initialChildId` schon
  // gesprungen; der Verlauf haengt hinter dem Reiter „Aktivitaet".
  await page.waitForSelector(`${HOST} [role="tab"]`, { state: 'visible' });
  await page.locator(`${HOST} [role="tab"]`, { hasText: 'Aktivität' }).click();
  await page.waitForSelector(`${HOST} :text("Konto-Anker angelegt")`, { state: 'visible' });
}

/** Die Verlaufs-Zeilen als Paare (Beschriftung, „von …"-Zeile). */
async function zeilen(page: Page): Promise<{ art: string; von: string }[]> {
  return page.evaluate((sel) => {
    const host = document.querySelector(sel);
    if (!host) return [];
    // Eine Zeile ist der Kasten, der eine Art-Beschriftung UND eine
    // „von …"-Zeile traegt — beides sind Geschwister im selben Kasten.
    const out: { art: string; von: string }[] = [];
    for (const box of Array.from(host.querySelectorAll('div'))) {
      const art = box.querySelector(':scope > div > span:first-child');
      const von = box.querySelector(':scope > p:last-child');
      if (art && von && von.textContent?.startsWith('von ')) {
        out.push({ art: art.textContent?.trim() ?? '', von: von.textContent.trim() });
      }
    }
    return out;
  }, HOST);
}

test('jede Art des Verlaufs traegt eine Beschriftung — keine nackte Kennung', async ({ page }) => {
  await mount(page);
  const soll = await vorrat(page);
  const rows = await zeilen(page);
  // Jede Zeile des Vorrats muss auch wirklich dastehen — sonst misst der Rest
  // unten nur die Zeilen, die zufaellig gerendert wurden.
  expect(rows.length).toBe(soll.length);

  const arten = rows.map(r => r.art);
  for (const { kategorie } of soll) {
    expect(arten, `„${kategorie}" steht als nackte Kennung in der Oberflaeche`).not.toContain(kategorie);
  }
  // Und die beiden, um die es in 1180 ging, im Wortlaut.
  expect(arten).toContain('Konto-Anker angelegt');
  expect(arten).toContain('Konto-Anker abgerufen');
  expect(arten).toContain('Verwalter entfernt');
  // Keine Beschriftung darf leer sein.
  for (const a of arten) expect(a.length).toBeGreaterThan(0);
});

test('„Verwalter entfernt" nennt das Kind, nicht einen fremden Verwalter', async ({ page }) => {
  await mount(page);
  const rows = await zeilen(page);
  const entfernt = rows.filter(r => r.art === 'Verwalter entfernt');
  // Zwei Zeilen: eine je Geraet des Kindes.
  expect(entfernt.length).toBe(2);
  for (const r of entfernt) {
    expect(r.von, 'die Handlung des Kindes wird einem Verwalter zugeschrieben')
      .not.toBe('von einem anderen Verwalter');
    expect(r.von).toBe('von Mia Wilkat selbst');
  }
});

test('bei den Verwalter-Zeilen bleibt „von dir" / „von einem anderen Verwalter"', async ({ page }) => {
  await mount(page);
  const rows = await zeilen(page);
  // Ich selbst habe den Anker ANGELEGT, der zweite Verwalter hat ihn nur gelesen.
  expect(rows.find(r => r.art === 'Konto-Anker angelegt')?.von).toBe('von dir');
  expect(rows.find(r => r.art === 'Konto-Anker abgerufen')?.von).toBe('von einem anderen Verwalter');
  expect(rows.find(r => r.art === 'Daten-Export')?.von).toBe('von einem anderen Verwalter');
  // Mein ZWEITES Geraet bin immer noch ich: „von dir" meint den Menschen, nicht
  // das Geraet. Der blanke Vergleich mit der eigenen Kennung schrieb hier
  // „von einem anderen Verwalter" — dieselbe falsche Zuschreibung.
  expect(rows.find(r => r.art === 'Raum-Kalender freigegeben')?.von).toBe('von dir');
});

test('ohne Kind-Namen bleibt die Zeile wahr (Rueckfall auf die AL-ID)', async ({ page }) => {
  await mount(page, { named: false });
  const rows = await zeilen(page);
  const entfernt = rows.filter(r => r.art === 'Verwalter entfernt');
  expect(entfernt.length).toBe(2);
  for (const r of entfernt) {
    expect(r.von).not.toBe('von einem anderen Verwalter');
    expect(r.von).toBe('von AL-TEST-KIND-0009 selbst');
  }
});

/** WCAG-AA (R5): 4.5:1 fuer normalen Text. */
function kontrast(vorne: [number, number, number], hinten: [number, number, number]): number {
  const lum = (c: [number, number, number]): number => {
    const [r, g, b] = c.map(v => {
      const t = v / 255;
      return t <= 0.03928 ? t / 12.92 : ((t + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = lum(vorne), b = lum(hinten);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

for (const modus of ['light', 'dark'] as const) {
  test(`Beschriftung und Handelnden-Zeile halten den Kontrast (${modus})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: modus });
    await mount(page);
    await page.evaluate((m) => {
      document.documentElement.classList.toggle('dark', m === 'dark');
    }, modus);

    const gemessen = await page.evaluate((sel) => {
      const host = document.querySelector(sel);
      if (!host) return [];

      // Die App rechnet in `oklch`/`oklab` — das versteht keine Handrechnung
      // aus einem `rgb(...)`-Text. Der Browser kann es aber selbst: Farbe auf
      // eine 1x1-Flaeche malen und das Pixel zurueckfragen. Das loest jede
      // CSS-Farbe nach sRGB auf, inklusive Deckkraft.
      const c = document.createElement('canvas');
      c.width = c.height = 1;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      const rgba = (css: string): [number, number, number, number] => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = '#000';
        ctx.fillStyle = css;
        ctx.fillRect(0, 0, 1, 1);
        const d = ctx.getImageData(0, 0, 1, 1).data;
        return [d[0], d[1], d[2], d[3] / 255];
      };
      /** Halbdurchsichtige Flaechen uebereinander legen — von unten nach oben. */
      const ueber = (oben: [number, number, number, number], unten: [number, number, number]): [number, number, number] =>
        [0, 1, 2].map(i => Math.round(oben[i] * oben[3] + unten[i] * (1 - oben[3]))) as [number, number, number];

      /**
       * Die wirklich sichtbare Flaeche hinter einem Element. Nicht die naechste
       * `background-color` nehmen: die Beschriftung sitzt auf `bg-accent-soft`
       * mit 16 % Deckkraft — gemessen gegen DIE Farbe kaeme ein Wert heraus, den
       * kein Auge je sieht. Es zaehlt der Stapel bis zur ersten deckenden Flaeche.
       */
      const hinter = (el: Element): [number, number, number] => {
        const schichten: [number, number, number, number][] = [];
        let grund: [number, number, number] = [255, 255, 255];
        let cur: Element | null = el;
        while (cur) {
          const f = rgba(getComputedStyle(cur).backgroundColor);
          if (f[3] >= 1) { grund = [f[0], f[1], f[2]]; break; }
          if (f[3] > 0) schichten.push(f);
          cur = cur.parentElement;
        }
        // Von unten nach oben auflegen — die zuerst gefundene liegt oben.
        let ergebnis = grund;
        for (const f of schichten.reverse()) ergebnis = ueber(f, ergebnis);
        return ergebnis;
      };

      const out: { was: string; vorne: [number, number, number]; hinten: [number, number, number]; ueberlauf: number }[] = [];
      for (const box of Array.from(host.querySelectorAll('div'))) {
        const art = box.querySelector(':scope > div > span:first-child');
        const von = box.querySelector(':scope > p:last-child');
        if (!art || !von || !von.textContent?.startsWith('von ')) continue;
        for (const [was, el] of [['Art', art], ['Von', von]] as [string, Element][]) {
          const flaeche = hinter(el);
          const schrift = rgba(getComputedStyle(el).color);
          out.push({
            was: `${was}: ${el.textContent?.trim()}`,
            // Schrift kann selbst halbdurchsichtig sein — dann zaehlt, was ankommt.
            vorne: ueber(schrift, flaeche),
            hinten: flaeche,
            // Laeuft der Text aus seiner Flaeche heraus (abgeschnitten)?
            ueberlauf: (el as HTMLElement).scrollWidth - (el as HTMLElement).clientWidth,
          });
        }
      }
      return out;
    }, HOST);

    expect(gemessen.length).toBeGreaterThan(0);
    for (const m of gemessen) {
      expect(kontrast(m.vorne, m.hinten), `${m.was} — rgb(${m.vorne}) auf rgb(${m.hinten})`)
        .toBeGreaterThanOrEqual(4.5);
      expect(m.ueberlauf, `${m.was} — Text laeuft aus seiner Flaeche`).toBeLessThanOrEqual(1);
    }
  });
}
