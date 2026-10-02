import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * Die Neuverbinden-Abfrage (Aufgabe 869, `2 Account Module.md` 2.7.13) an der
 * echt gerenderten Oberfläche.
 *
 * Warum es diesen Test gibt: Die Abfrage ist eine ZUSAGE an den Nutzer, die man
 * dem Code nicht ansieht — „nur das Gewählte wird geholt". Was am Bildschirm
 * angekreuzt wird, muss auch so im Speicher landen; verrutscht die Zuordnung
 * (Zeile → Gruppe), holt das Gerät hinterher etwas anderes, als dastand, und
 * niemand merkt es. Genauso wenig sieht man dem Code an, ob die Mengen-Angabe
 * („wer, was, wie viel") wirklich aus den Angeboten kommt.
 *
 * Geprüft wird:
 *   - die Frage steht da, BEVOR etwas geladen wird (Phase bleibt offen)
 *   - Mengen und Geräte-Namen kommen aus den Angeboten
 *   - Abwählen + Zeitraum landen unverändert im Speicher
 *   - „Nichts zurückholen" wählt wirklich alles ab
 *   - ohne Angebot bleibt die Wahl möglich (offline entscheiden)
 *   - kein Weg vorbei: Esc schließt die Frage nicht
 *   - jedes Bedien-Element trägt einen Screenreader-Namen   → WCAG 4.1.2
 *   - Tap-Ziele mindestens 44×44 px                          → EAA
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

type MountOptions = Parameters<
  typeof import('./restore-choice-dialog.mount')['mountRestoreChoice']
>[0];

async function mount(page: Page, opts: MountOptions): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (o) => {
    const m = await import('/tests/restore-choice-dialog.mount.ts');
    await m.mountRestoreChoice(o);
  }, opts);
  // Erst weiter, wenn der Dialog wirklich steht — sonst laufen Tastendrücke
  // ins Leere und das Ergebnis hängt an der Tagesform des Rechners.
  await page.waitForSelector('[role="dialog"]');
}

async function choice(page: Page): Promise<{ phase: string; groups: string[]; days: number | null; floor: string | null }> {
  return page.evaluate(async () => {
    const m = await import('/tests/restore-choice-dialog.mount.ts');
    return m.readChoice();
  });
}

/** Muss zu `SEARCH_GRACE_MS` in `RestoreChoiceDialog.tsx` passen. */
const GRACE_MS = 2_000;
const SEARCHING = /^Deine anderen Geräte werden gesucht/;
const NO_DEVICES = /Gerade meldet sich kein anderes Gerät/;

test.describe('Neuverbinden — was soll zurückkommen?', () => {
  test('zeigt Geräte, Datenarten und Mengen aus den Angeboten', async ({ page }) => {
    await mount(page, { language: 'de', withOffers: true });

    await expect(page.getByText('Neues Gerät — was soll zurückkommen?')).toBeVisible();
    await expect(page.getByText('2 andere Geräte haben Daten für dich.')).toBeVisible();

    // Mengen-Zeile: Anzahl (Maximum über beide Spiegel, nicht die Summe),
    // Größe und die Namen der Geräte, die etwas anbieten.
    await expect(page.getByText(/1\.200 Einträge · 391 KB · von Altes Handy, Laptop/)).toBeVisible();
    await expect(page.getByText(/40 Einträge · 8 KB · von Altes Handy/)).toBeVisible();

    // Solange nichts gewählt ist, bleibt die Frage offen — es fließt nichts.
    expect((await choice(page)).phase).toBe('pending');

    // Grundlagen stehen nicht zur Wahl (sie kommen immer), aber es wird gesagt.
    await expect(page.getByText(/kommen immer mit/)).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Menschen' })).toHaveCount(0);

    // 1708: Kreise und Momente stehen unter ihrem Namen — nicht unter einem Wort,
    // unter dem niemand seine Gruppen vermutet.
    await expect(page.getByRole('switch', { name: 'Kreise', exact: true })).toBeVisible();
    await expect(page.getByText(/10 Einträge · 4 KB · von Altes Handy/)).toBeVisible();
    // Keine Zeile wirft mehr weg, als dasteht: was der Titel nicht nennt, sagt
    // eine eigene Zeile darunter — nicht an die Mengen-Zeile gehängt.
    await expect(page.getByText(/^Mit Momenten, Pinnwand, Abstimmungen, Kosten teilen/)).toBeVisible();
    await expect(page.getByText(/^Mit Einkaufsliste, Essensplan, Kochbuch/)).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Taschengeld' })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Geld', exact: true })).toHaveCount(0);
    // Das Auffangbecken sagt, was darin liegt.
    await expect(page.getByRole('switch', { name: 'Aus einer neueren App-Fassung' })).toBeVisible();
    await expect(page.getByText(/^Daten, die diese App-Fassung noch nicht kennt\. Sie kommen erst nach einem Update/)).toBeVisible();
    await expect(page.getByText(/ · Daten, die/)).toHaveCount(0);
    await expect(page.getByText('Sonstiges')).toHaveCount(0);
  });

  test('Abwählen und Zeitraum landen unverändert im Speicher', async ({ page }) => {
    await mount(page, { language: 'de', withOffers: true });

    await page.getByRole('radio', { name: '30 Tage' }).click();
    await page.getByRole('switch', { name: 'Kalender' }).click();
    await page.getByRole('button', { name: 'Zurückholen', exact: true }).click();

    const result = await choice(page);
    expect(result.phase).toBe('chosen');
    expect(result.groups).toContain('chats');
    expect(result.groups).not.toContain('calendar');
    expect(result.days).toBe(30);
    // Verlaufs-Grenze für Haus-Kanäle: 30 Tage zurück, nicht leer.
    expect(result.floor).not.toBeNull();

    // Die Frage ist weg — sie kommt genau einmal.
    await expect(page.getByText('Neues Gerät — was soll zurückkommen?')).toHaveCount(0);
  });

  test('„Nichts zurückholen" wählt wirklich alles ab', async ({ page }) => {
    await mount(page, { language: 'de', withOffers: true });

    await page.getByRole('button', { name: 'Nichts zurückholen' }).click();

    const result = await choice(page);
    expect(result.phase).toBe('chosen');
    expect(result.groups).toEqual([]);
  });

  test('ohne erreichbares Gerät bleibt die Wahl möglich', async ({ page }) => {
    await page.clock.install();
    await mount(page, { language: 'de', withOffers: false });
    await page.clock.fastForward(GRACE_MS);

    await expect(page.getByText(/Gerade meldet sich kein anderes Gerät/)).toBeVisible();
    // Alle Datenarten stehen trotzdem zur Wahl — sonst könnte man offline nichts entscheiden.
    await expect(page.getByRole('switch', { name: 'Chats' })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Tagebuch' })).toBeVisible();

    await page.getByRole('button', { name: 'Zurückholen', exact: true }).click();
    expect((await choice(page)).phase).toBe('chosen');
  });

  // 1840: Die Angebote kommen einen Augenblick NACH dem Öffnen. Vorher stand
  // die Warnung eine halbe Sekunde da und nahm sich selbst zurück (P13).
  test('Geräte-Kasten: erst „wird gesucht", Warnung erst nach der Frist', async ({ page }) => {
    await page.clock.install();
    await mount(page, { language: 'de', withOffers: false });

    // Ab hier läuft die Seiten-Uhr nur noch, wenn der Test sie vorstellt — sonst
    // verstriche die Frist schon beim Klicken.
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 250));
    await expect(page.getByText(SEARCHING)).toBeVisible();
    await expect(page.getByText(NO_DEVICES)).toHaveCount(0);
    // Die Frist hält nur die Warnung zurück, nie die Wahl.
    await page.getByRole('switch', { name: 'Kalender' }).click();
    await expect(page.getByRole('switch', { name: 'Kalender' })).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByRole('button', { name: 'Zurückholen', exact: true })).toBeEnabled();

    await page.clock.fastForward(GRACE_MS / 2);
    await expect(page.getByText(SEARCHING)).toBeVisible();
    await page.clock.fastForward(GRACE_MS / 2 + 100);
    await expect(page.getByText(NO_DEVICES)).toBeVisible();
    await expect(page.getByText(SEARCHING)).toHaveCount(0);
  });

  // 1966ah: Ist der Empfang schon bekannt ausgefallen, meldet sich in der Frist
  // sicher niemand — dann steht SOFORT der Grund des Hinweises, nicht erst eine
  // Sekunde „wird gesucht".
  test('Geräte-Kasten: Empfang bekannt ausgefallen — sofort der Grund, kein „wird gesucht"', async ({ page }) => {
    const de = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8'));
    // Das Hintergrund-Stück kommt nicht an: der Riegel bleibt zu, ohne von selbst zu scheitern.
    await page.route('**/src/app/components/BackgroundPiece.tsx*', () => { /* nie beantwortet */ });
    await page.clock.install();
    await page.goto('/');
    await page.evaluate(async () => {
      const latch = await import('/src/app/lib/listen-latch.ts');
      latch.reportListenSetupFailure(new Error('probe: setup threw'));
      const m = await import('/tests/restore-choice-dialog.mount.ts');
      await m.mountRestoreChoice({ language: 'de', withOffers: false });
    });
    await page.waitForSelector('[role="dialog"]');
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 250));
    await expect(page.getByText(de.listenLatch.desc, { exact: true })).toBeVisible();
    await expect(page.getByText(SEARCHING)).toHaveCount(0);
    await expect(page.getByText(NO_DEVICES)).toHaveCount(0);
    // Die Wahl bleibt möglich.
    await expect(page.getByRole('button', { name: 'Zurückholen', exact: true })).toBeEnabled();
  });

  test('Geräte-Kasten: Angebot in der Frist ohne Warnung dazwischen', async ({ page }) => {
    await page.clock.install();
    await mount(page, { language: 'de', withOffers: false });
    await expect(page.getByText(SEARCHING)).toBeVisible();

    // Jede Warnung mitschreiben, die je im Kasten stand — auch eine, die nur
    // einen Frame lang da war und vor der nächsten Abfrage wieder weg ist.
    await page.evaluate((pattern) => {
      const w = window as unknown as { __warned: boolean };
      w.__warned = false;
      const re = new RegExp(pattern);
      new MutationObserver(() => { if (re.test(document.body.textContent ?? '')) w.__warned = true; })
        .observe(document.body, { subtree: true, childList: true, characterData: true });
    }, NO_DEVICES.source);

    await page.clock.fastForward(500);
    await page.evaluate(async () => {
      const m = await import('/tests/restore-choice-dialog.mount.ts');
      m.deliverLateOffer();
    });
    await expect(page.getByText('1 anderes Gerät hat Daten für dich.')).toBeVisible();
    await page.clock.fastForward(GRACE_MS * 2);
    await expect(page.getByText('1 anderes Gerät hat Daten für dich.')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __warned: boolean }).__warned)).toBe(false);
  });

  test('Geräte-Kasten: nach der Warnung nie zurück auf „wird gesucht"', async ({ page }) => {
    await page.clock.install();
    await mount(page, { language: 'de', withOffers: false });
    await page.clock.fastForward(GRACE_MS + 200);
    await expect(page.getByText(NO_DEVICES)).toBeVisible();
    // Uhr anhalten: eine Frist, die neu anläuft, darf nicht während des Wartens
    // unten von selbst ablaufen und das Pumpen verdecken.
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 250));

    await page.evaluate(async () => {
      const m = await import('/tests/restore-choice-dialog.mount.ts');
      m.deliverLateOffer();
    });
    await expect(page.getByText('1 anderes Gerät hat Daten für dich.')).toBeVisible();

    // Das Angebot fällt wieder weg (die Frage beginnt neu) — dann steht die
    // Warnung da, nicht wieder „wird gesucht".
    await page.evaluate(() => {
      localStorage.removeItem('aregoland_restore_offers');
      window.dispatchEvent(new Event('aregoland-restore-choice-changed'));
    });
    await expect(page.getByText(NO_DEVICES)).toBeVisible();
    await expect(page.getByText(SEARCHING)).toHaveCount(0);
  });

  // 2779: Auf dem Rückweg hat die Karte schon gesagt, dass sich gerade kein
  // Gerät meldet — der Dialog sucht nicht noch einmal und warnt nicht.
  test('Rückweg ohne Geschwister: kein „wird gesucht", keine Warnung', async ({ page }) => {
    await page.clock.install();
    await mount(page, { language: 'de', withOffers: false, wayBackSiblings: 0 });
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 250));
    await expect(page.getByText(SEARCHING)).toHaveCount(0);
    await expect(page.getByText(NO_DEVICES)).toHaveCount(0);
    await page.clock.fastForward(GRACE_MS + 200);
    await expect(page.getByText(SEARCHING)).toHaveCount(0);
    await expect(page.getByText(NO_DEVICES)).toHaveCount(0);
    // Die Ansage-Region bleibt stehen, nur leer.
    await expect(page.locator('[role="dialog"] [aria-live]').first()).toBeEmpty();
  });

  test('Rückweg, Empfang bekannt ausgefallen: der Grund bleibt', async ({ page }) => {
    const de = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8'));
    await page.route('**/src/app/components/BackgroundPiece.tsx*', () => { /* nie beantwortet */ });
    await page.clock.install();
    await page.goto('/');
    await page.evaluate(async () => {
      const latch = await import('/src/app/lib/listen-latch.ts');
      latch.reportListenSetupFailure(new Error('probe: setup threw'));
      const m = await import('/tests/restore-choice-dialog.mount.ts');
      await m.mountRestoreChoice({ language: 'de', withOffers: false, wayBackSiblings: 0 });
    });
    await page.waitForSelector('[role="dialog"]');
    await expect(page.getByText(de.listenLatch.desc, { exact: true })).toBeVisible();
    await expect(page.getByText(SEARCHING)).toHaveCount(0);
  });

  test('kein Weg vorbei: Esc lässt die Frage stehen', async ({ page }) => {
    await mount(page, { language: 'de', withOffers: true });

    await page.keyboard.press('Escape');
    await expect(page.getByText('Neues Gerät — was soll zurückkommen?')).toBeVisible();
    expect((await choice(page)).phase).toBe('pending');
  });

  test('EAA: Screenreader-Namen und Tap-Ziele', async ({ page }) => {
    await mount(page, { language: 'de', withOffers: true });

    // Die Einblend-Animation staucht den Dialog kurz (zoom-in-95) — erst
    // messen, wenn sie durch ist, sonst misst man 42 statt 44 px.
    await page.waitForFunction(() => {
      const d = document.querySelector('[role="dialog"]');
      return !!d && d.getAnimations({ subtree: true }).every((a) => a.playState !== 'running');
    });

    const problems = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) return ['Dialog nicht gefunden'];
      const out: string[] = [];
      for (const el of Array.from(dialog.querySelectorAll('button, [role="switch"], [role="radio"], a'))) {
        const name = (
          el.getAttribute('aria-label') ||
          el.getAttribute('title') ||
          el.textContent ||
          ''
        ).trim();
        if (!name) out.push(`ohne Namen: ${el.outerHTML.slice(0, 80)}`);
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.width < 44 || r.height < 44)) {
          out.push(`zu klein (${Math.round(r.width)}×${Math.round(r.height)}): ${name || el.tagName}`);
        }
      }
      // Dekoratives (Icon-Kacheln) darf keinen Screenreader-Lärm machen.
      const tiles = dialog.querySelectorAll('div[aria-hidden="true"]');
      if (tiles.length === 0) out.push('Icon-Kacheln nicht als dekorativ ausgezeichnet');
      return out;
    });
    expect(problems).toEqual([]);
  });
});
