import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox, waitForAppCss } from './stable-box';

/**
 * Die kleinen Bausteine aus `0 App Module.md`: Schildchen (0.1.39), Pfadleiste
 * (0.1.40), Fortschrittsbalken (0.1.41), Farb-Auswahl (0.1.42), Ablesefeld
 * (0.1.46), Symbol-Auswahl (0.1.47) und der Anlege-Knopf (0.1.49). Sie lösen
 * die überall einzeln zusammengesetzten Mini-Pillen, Ordner-Ketten, Balken, den
 * nativen Farbwähler, die selbstgebauten Symbol-Raster und die dreißig von Hand
 * nachgebauten gestrichelten „+"-Knöpfe ab.
 *
 * Warum es diesen Test gibt: Diese Bausteine tragen ihre Bedeutung zu einem
 * großen Teil über Farbe und Position — genau das, was ein Screenreader nicht
 * sieht und was am Code niemandem auffällt. Ob der Zähler wirklich in Worten
 * lesbar ist, ob die Pfadleiste bei Enge kürzt statt über den Rand zu schieben,
 * ob der Balken seinen Stand meldet und ob Farb- und Symbol-Auswahl mehr sind
 * als ein Raster bunter Flächen, sieht man erst im echten DOM.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const HOST = '#small-parts-test-host';

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/small-parts.mount.ts');
    await m.mountSmallParts();
  });
  await page.locator(HOST).getByText('FSK 12').waitFor();
  // Mehrere Pruefungen hier lesen gerechnete STILE (die Warn-Toenung des
  // Balkens) oder gerenderten Text — ohne das App-CSS liefern beide
  // Browser-Standardwerte, und der Test wird unter Last zufaellig rot.
  await waitForAppCss(page);
}

/** Was der Nutzer wirklich ausgelöst hat (Aufrufe, nicht Anzeige). */
async function fired(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const m = await import('/tests/small-parts.mount.ts');
    return m.readFired();
  });
}

test.describe('Schildchen (0.1.39)', () => {
  test('das Merkmal trägt sein Wort, der Zähler seine Zahl in Worten', async ({ page }) => {
    await mount(page);
    await expect(page.locator(HOST)).toContainText('FSK 12');
    await expect(page.locator(HOST)).toContainText('Verwalter');

    // Der Zähler zeigt nur eine Ziffer — ohne Namen wäre für eine Sprachausgabe
    // nicht zu erraten, wovon er 3 meint (0.3).
    const unread = page.locator(HOST).getByLabel('3 ungelesen');
    await expect(unread).toBeVisible();
    await expect(unread).toHaveText('3');
  });

  test('der Zähler kappt die Anzeige, nicht den vorgelesenen Stand', async ({ page }) => {
    await mount(page);
    const many = page.locator(HOST).getByLabel('128 offene Anfragen');
    // Angezeigt „99+", vorgelesen die echte Zahl.
    await expect(many).toHaveText('99+');
  });

  test('ein Zähler auf 0 rendert gar nichts', async ({ page }) => {
    await mount(page);
    // Eine leere Blase ist keine Information, sondern ein Fleck.
    await expect(page.locator(HOST).getByLabel('nichts ungelesen')).toHaveCount(0);
  });

  test('das Entfernen-Kreuz ist benannt, ≥ 44×44 px und nimmt das Schildchen weg', async ({
    page,
  }) => {
    await mount(page);
    const cross = page.getByRole('button', { name: 'Schlagwort Urlaub entfernen' });

    const box = await stableBoundingBox(cross);
    expect(box.width, 'Entfernen-Kreuz unter 44 px breit').toBeGreaterThanOrEqual(44);
    expect(box.height, 'Entfernen-Kreuz unter 44 px hoch').toBeGreaterThanOrEqual(44);

    await cross.click();
    expect(await fired(page)).toEqual(['tag-weg:Urlaub']);
    await expect(page.locator(HOST).getByText('Urlaub', { exact: true })).toHaveCount(0);
    await expect(page.locator(HOST), 'das falsche Schildchen ist weg').toContainText('Rezept');
  });
});

test.describe('Pfadleiste (0.1.40)', () => {
  const wide = (page: Page) => page.locator('#crumb-wide');
  const narrow = (page: Page) => page.locator('#crumb-narrow');

  test('führt zurück, aber der aktuelle Ort ist kein Knopf', async ({ page }) => {
    await mount(page);

    // Der letzte Eintrag ist der Ort, auf dem man steht — ein Knopf, der einen
    // dorthin bringt, wo man schon ist, ist eine Falle.
    await expect(wide(page).getByRole('button', { name: 'Fjorde' })).toHaveCount(0);
    await expect(wide(page).locator('[aria-current="page"]')).toHaveText('Fjorde');

    await wide(page).getByRole('button', { name: 'Bilder' }).click();
    expect(await fired(page), 'die Stufe meldet die falsche Stelle').toEqual(['pfad-breit:1']);
  });

  test('mit Platz steht die ganze Kette da', async ({ page }) => {
    await mount(page);
    for (const name of ['Wolke', 'Bilder', 'Urlaub 2026', 'Norwegen']) {
      await expect(wide(page).getByRole('button', { name })).toBeVisible();
    }
  });

  test('bei Enge kürzt sie von links — statt umzubrechen oder über den Rand zu schieben', async ({
    page,
  }) => {
    await mount(page);
    const nav = narrow(page).getByRole('navigation');

    // Erste Stufe + „…" + die letzten beiden: die Mitte fällt weg.
    await expect(narrow(page).getByRole('button', { name: 'Wolke' })).toBeVisible();
    await expect(narrow(page).getByRole('button', { name: 'Norwegen' })).toBeVisible();
    await expect(narrow(page).locator('[aria-current="page"]')).toHaveText('Fjorde');
    await expect(
      narrow(page).getByRole('button', { name: 'Bilder' }),
      'die Mitte steht noch als Knopf da',
    ).toHaveCount(0);
    await expect(nav).toContainText('…');

    // Die ausgelassenen Stufen bleiben für die Sprachausgabe lesbar.
    await expect(nav).toContainText('Bilder, Urlaub 2026');

    const size = await nav.evaluate((el) => ({
      scroll: el.scrollWidth,
      client: el.clientWidth,
      height: el.getBoundingClientRect().height,
    }));
    expect(size.scroll, 'die Leiste schiebt über den Rand').toBeLessThanOrEqual(size.client + 1);
    expect(size.height, 'die Leiste ist umgebrochen').toBeLessThan(70);
  });

  test('jede Stufe ist mindestens 44 px hoch', async ({ page }) => {
    await mount(page);
    const box = await stableBoundingBox(wide(page).getByRole('button', { name: 'Wolke' }));
    expect(box.height, 'Stufe unter 44 px hoch').toBeGreaterThanOrEqual(44);
  });
});

test.describe('Fortschrittsbalken (0.1.41)', () => {
  const bar = (page: Page, name: string) => page.getByRole('progressbar', { name });

  test('meldet seinen Stand als Zahl UND in Worten', async ({ page }) => {
    await mount(page);
    const storage = bar(page, 'Belegter Speicher');

    await expect(storage).toHaveAttribute('aria-valuenow', '8.1');
    await expect(storage).toHaveAttribute('aria-valuemin', '0');
    await expect(storage).toHaveAttribute('aria-valuemax', '10');
    // Ohne den Text sagt die Sprachausgabe „8,1" — von was, bleibt offen (0.3).
    await expect(storage).toHaveAttribute('aria-valuetext', '8,1 von 10 GB');
    await expect(page.locator(HOST), 'der Stand steht nicht sichtbar daneben').toContainText(
      '8,1 von 10 GB',
    );
  });

  test('ab der Schwelle wechselt die Füllung in die Warn-Rolle', async ({ page }) => {
    await mount(page);
    const read = async (name: string) =>
      bar(page, name).evaluate((el) => {
        const fill = el.firstElementChild as HTMLElement | null;
        return fill ? getComputedStyle(fill).backgroundColor : null;
      });

    // 81 % liegt über `warnAt`, 20 % darunter — dieselbe Bauform, anderer Ton.
    const warned = await read('Belegter Speicher');
    const calm = await read('Erreichte Punkte');
    expect(warned, 'Füllung nicht gefunden').not.toBeNull();
    expect(warned, 'die Schwelle ändert den Ton nicht').not.toBe(calm);
  });

  test('der mehrteilige Balken legt die Anteile nebeneinander', async ({ page }) => {
    await mount(page);
    const parts = bar(page, 'Belegung nach Art');

    await expect(parts).toHaveAttribute('aria-valuenow', '6');
    const widths = await parts.evaluate((el) =>
      Array.from(el.children).map((c) => Math.round((c as HTMLElement).getBoundingClientRect().width)),
    );
    expect(widths.length, 'die Anteile fehlen').toBe(3);
    // 3 : 2 : 1 von 10 GB — der erste Anteil ist der breiteste, keiner füllt alles.
    expect(widths[0]).toBeGreaterThan(widths[1]);
    expect(widths[1]).toBeGreaterThan(widths[2]);
  });

  test('der unbestimmte Balken nennt keinen Wert und steht nicht bei 0 %', async ({ page }) => {
    await mount(page);
    const running = bar(page, 'Wird hochgeladen');

    // Kein `aria-valuenow` IST die Ansage „Ende unbekannt" — eine 0 hier wäre
    // eine Falschaussage.
    await expect(running).not.toHaveAttribute('aria-valuenow', /.*/);
    await expect(page.locator(HOST)).toContainText('Läuft — Ende unbekannt');

    const fill = await running.evaluate((el) => {
      const child = el.firstElementChild as HTMLElement | null;
      return child ? child.getBoundingClientRect().width : 0;
    });
    expect(fill, 'der unbestimmte Balken steht leer da').toBeGreaterThan(0);
  });

  test('der Skalen-Ton nimmt die gegebene Füllung und lässt die Schwellen unbeachtet', async ({
    page,
  }) => {
    await mount(page);
    const read = async (name: string) =>
      bar(page, name).evaluate((el) => {
        const el2 = el.firstElementChild as HTMLElement | null;
        return el2
          ? { klassen: el2.className, farbe: getComputedStyle(el2).backgroundColor }
          : null;
      });

    const norm = await read('Luftgüte nach EU-Norm');
    const mitSchwellen = await read('Derselbe Stand mit Schwellen');
    expect(norm, 'Füllung des Skalen-Balkens nicht gefunden').not.toBeNull();
    expect(mitSchwellen, 'Füllung des Vergleichs-Balkens nicht gefunden').not.toBeNull();

    // Die Füllung ist genau die, die der Aufrufer gegeben hat — nicht eine
    // unserer Rollen.
    expect(norm!.klassen, 'die gegebene Füll-Klasse fehlt').toContain('bg-orange-500');

    // Beide stehen bei 95 % und derselben Bezugsgröße. Der Vergleichs-Balken
    // kippt über `dangerAt` in die Gefahr-Rolle; der Skalen-Balken darf das
    // NICHT tun — bei einer fremden Norm bestimmt die Norm die Farbe.
    expect(
      norm!.farbe,
      'der Skalen-Ton hat sich doch von einer Schwelle umfärben lassen',
    ).not.toBe(mitSchwellen!.farbe);

    // Und der Stand steht auch hier in Worten da (Pflicht-Beschriftung).
    await expect(bar(page, 'Luftgüte nach EU-Norm')).toHaveAttribute(
      'aria-valuetext',
      '95 · sehr schlecht',
    );
  });
});

test.describe('Farb-Auswahl (0.1.42)', () => {
  const group = (page: Page) => page.getByRole('radiogroup', { name: 'Farbe des Kalenders' });

  test('acht Töne, jeder mit lesbarem Namen — kein natives type="color"', async ({ page }) => {
    await mount(page);
    const circles = group(page).getByRole('radio');
    await expect(circles).toHaveCount(8);

    // Genau das ist der Punkt von 0.1.42: der System-Farbwähler ignoriert das
    // Erscheinungsbild und liefert freie Farben.
    expect(await page.locator(`${HOST} input[type="color"]`).count()).toBe(0);

    // `exact`, weil „Blau" sonst auch in „Himmelblau" trifft.
    for (const name of ['Gelb', 'Grün', 'Türkis', 'Himmelblau', 'Blau', 'Indigo', 'Violett', 'Pink']) {
      await expect(
        group(page).getByRole('radio', { name, exact: true }),
        `Ton „${name}" ist nur Farbe, kein Name`,
      ).toHaveCount(1);
    }
  });

  test('die alte Hex-Farbe zeigt weiter — auf dem nächstliegenden Ton', async ({ page }) => {
    await mount(page);
    // Startwert der Harness ist die gespeicherte Hex-Farbe #22c55e.
    await expect(group(page).getByRole('radio', { name: 'Grün' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  test('die Wahl trägt Häkchen und Ring, nicht nur Farbe', async ({ page }) => {
    await mount(page);
    await group(page).getByRole('radio', { name: 'Violett' }).click();

    const chosen = group(page).getByRole('radio', { name: 'Violett' });
    await expect(chosen).toHaveAttribute('aria-checked', 'true');
    await expect(group(page).getByRole('radio', { name: 'Grün' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    expect(await fired(page)).toEqual(['farbe:violet']);

    // Häkchen (Symbol) und Ring — wer Farben nicht unterscheidet, sieht die
    // Wahl trotzdem (0.3).
    await expect(chosen.locator('svg')).toHaveCount(1);
    const ring = await chosen.evaluate((el) => getComputedStyle(el).boxShadow);
    expect(ring, 'die Wahl trägt keinen Ring').not.toBe('none');
  });

  test('mit den Pfeiltasten durch die Töne — ohne acht Tab-Schläge', async ({ page }) => {
    await mount(page);
    await group(page).getByRole('radio', { name: 'Grün' }).focus();
    await page.keyboard.press('ArrowRight');

    // Türkis folgt auf Grün; die Auswahl wandert mit dem Fokus (ARIA-Muster).
    await expect(group(page).getByRole('radio', { name: 'Türkis' })).toBeFocused();
    await expect(group(page).getByRole('radio', { name: 'Türkis' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // Vom ersten Ton nach links geht es hinten weiter, statt in der Ecke zu
    // hängen.
    await page.keyboard.press('Home');
    await expect(group(page).getByRole('radio', { name: 'Gelb' })).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(group(page).getByRole('radio', { name: 'Pink' })).toBeFocused();
  });

  test('jeder Ton ist mindestens 44×44 px groß', async ({ page }) => {
    await mount(page);
    const box = await stableBoundingBox(
      group(page).getByRole('radio', { name: 'Blau', exact: true }),
    );
    expect(box.width, 'Farbkreis unter 44 px breit').toBeGreaterThanOrEqual(44);
    expect(box.height, 'Farbkreis unter 44 px hoch').toBeGreaterThanOrEqual(44);
  });

  // ── Eigener Ton-Satz + sichtbare Namen (die zwei Varianten) ──────────────
  // Beide gebraucht vom Erscheinungsbild (2.4.42): dessen fünf Tönungen sind
  // kein Palette-Ton, und die Namen stehen dort sichtbar unter dem Fleck.
  const eigene = (page: Page) => page.getByRole('radiogroup', { name: 'Hintergrund-Färbung' });

  test('der eigene Ton-Satz ersetzt die acht Palette-Töne', async ({ page }) => {
    await mount(page);
    await expect(eigene(page).getByRole('radio')).toHaveCount(5);

    for (const name of ['Neutral', 'Blau', 'Grün', 'Violett', 'Warm']) {
      await expect(
        eigene(page).getByRole('radio', { name, exact: true }),
        `Ton „${name}" fehlt im eigenen Satz`,
      ).toHaveCount(1);
    }

    // Der Fleck trägt die ÜBERGEBENE Farbe — sonst käme der eigene Satz zwar
    // mit seinen Namen, aber in fremden (oder gar keinen) Farben heraus.
    // Verglichen wird zwischen zwei Tönen statt gegen einen festen Farbwert:
    // wie der Browser `oklch()` zurückgibt, ist seine Sache.
    const fleckFarbe = (name: string) =>
      eigene(page)
        .getByRole('radio', { name, exact: true })
        .locator('span')
        .first()
        .evaluate((el) => getComputedStyle(el).backgroundColor);
    const gruen = await fleckFarbe('Grün');
    expect(gruen, 'der eigene Ton färbt seinen Fleck gar nicht').not.toBe('rgba(0, 0, 0, 0)');
    expect(gruen, 'zwei eigene Töne malen denselben Fleck').not.toBe(await fleckFarbe('Violett'));
  });

  test('der sichtbare Name IST der Name des Flecks — nicht ein zweiter daneben', async ({ page }) => {
    await mount(page);
    const fleck = eigene(page).getByRole('radio', { name: 'Violett', exact: true });

    // Sichtbar lesbar (das ist der Punkt der Variante) …
    await expect(fleck).toContainText('Violett');
    // … und genau EINMAL angesagt: ein `aria-label` daneben ließe die
    // Sprachausgabe den Namen doppelt lesen.
    await expect(fleck).not.toHaveAttribute('aria-label', /./);
  });

  test('Pfeiltasten rechnen am eigenen Satz, nicht an den acht Tönen', async ({ page }) => {
    await mount(page);
    await eigene(page).getByRole('radio', { name: 'Neutral', exact: true }).focus();

    // Ende springt auf den LETZTEN des eigenen Satzes (fünf, nicht acht) …
    await page.keyboard.press('End');
    await expect(eigene(page).getByRole('radio', { name: 'Warm', exact: true })).toBeFocused();
    // … und von dort geht es vorne weiter statt in der Ecke zu hängen.
    await page.keyboard.press('ArrowRight');
    await expect(eigene(page).getByRole('radio', { name: 'Neutral', exact: true })).toBeFocused();
    expect(await fired(page)).toEqual(['toenung:warm', 'toenung:neutral']);
  });

  test('mit sichtbarem Namen bleibt der Fleck mindestens 44×44 px groß', async ({ page }) => {
    await mount(page);
    const box = await stableBoundingBox(eigene(page).getByRole('radio', { name: 'Warm', exact: true }));
    expect(box.width, 'Farbkreis unter 44 px breit').toBeGreaterThanOrEqual(44);
    expect(box.height, 'Farbkreis unter 44 px hoch').toBeGreaterThanOrEqual(44);
  });

  test('ein Wert, den der Satz nicht kennt, sperrt die Reihe nicht aus', async ({ page }) => {
    await mount(page);
    const alte = page.getByRole('radiogroup', { name: 'Färbung der alten Einstellung' });

    // Nichts ist gewählt — der gespeicherte Wert steht nicht mehr zur Wahl.
    await expect(alte.getByRole('radio', { name: 'Neutral', exact: true })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    // Trotzdem führt der erste Fleck hinein, sonst wäre die Reihe mit der
    // Tastatur gar nicht erreichbar.
    await expect(alte.getByRole('radio', { name: 'Neutral', exact: true })).toHaveAttribute(
      'tabindex',
      '0',
    );
  });
});

test.describe('Symbol-Auswahl (0.1.47)', () => {
  const group = (page: Page) => page.getByRole('radiogroup', { name: 'Symbol des Filters' });
  const tiles = (page: Page) => group(page).getByRole('radio');

  /**
   * Wie viele Kacheln in der ersten Zeile stehen. Das Raster fließt (0.1.47:
   * kein `columns`-Prop), also steht die Zahl nirgends im Code — sie ergibt
   * sich erst aus der Breite. Gemessen statt geraten, sonst prüft der Test eine
   * Spaltenzahl, die es gar nicht gibt.
   */
  async function ersteZeile(page: Page): Promise<number> {
    return group(page)
      .getByRole('radio')
      .evaluateAll((els) => {
        const top = els[0].getBoundingClientRect().top;
        return els.filter((el) => Math.abs(el.getBoundingClientRect().top - top) <= 1).length;
      });
  }

  test('jedes Symbol nennt seinen Namen in Worten', async ({ page }) => {
    await mount(page);
    await expect(tiles(page)).toHaveCount(9);

    // Ohne Namen wäre für eine Sprachausgabe nicht zu erraten, was das Bild
    // bedeutet (0.3) — und der Name gehört dem Aufrufer, nicht dem Baustein:
    // hier steht „Nachrichten", nicht der gespeicherte Schlüssel „Newspaper".
    for (const name of ['Nachrichten', 'Gespräch', 'Welt', 'Fernsehen', 'Kopfhörer', 'Musik', 'Film', 'Lesezeichen', 'Filter']) {
      await expect(
        group(page).getByRole('radio', { name, exact: true }),
        `Symbol „${name}" ist nur ein Bild, kein Name`,
      ).toHaveCount(1);
    }
    await expect(
      group(page).getByRole('radio', { name: 'Newspaper' }),
      'die Kachel trägt den rohen Schlüssel statt eines lesbaren Namens',
    ).toHaveCount(0);
  });

  test('die Wahl steht als aria-checked und mit Häkchen da — nicht nur farbig', async ({ page }) => {
    await mount(page);
    await group(page).getByRole('radio', { name: 'Musik', exact: true }).click();

    const chosen = group(page).getByRole('radio', { name: 'Musik', exact: true });
    await expect(chosen).toHaveAttribute('aria-checked', 'true');
    await expect(group(page).getByRole('radio', { name: 'Nachrichten' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    expect(await fired(page)).toEqual(['symbol:Music']);

    // Symbol UND Häkchen — wer Farben nicht unterscheidet, sieht die Wahl
    // trotzdem (0.3). Das Symbol bleibt dabei sichtbar.
    await expect(chosen.locator('svg')).toHaveCount(2);
    const ring = await chosen.evaluate((el) => getComputedStyle(el).boxShadow);
    expect(ring, 'die Wahl trägt keinen Ring').not.toBe('none');
  });

  test('nur die gewählte Kachel ist tabbar', async ({ page }) => {
    await mount(page);
    // Sonst müsste man sich mit einem Tab-Schlag je Symbol durch das Raster
    // schlagen, bevor man am nächsten Feld ist.
    const tabbar = group(page).locator('[role="radio"][tabindex="0"]');
    await expect(tabbar).toHaveCount(1);
    await expect(tabbar).toHaveAttribute('aria-label', 'Nachrichten');

    await group(page).getByRole('radio', { name: 'Film', exact: true }).click();
    await expect(tabbar).toHaveCount(1);
    await expect(tabbar).toHaveAttribute('aria-label', 'Film');
  });

  test('mit den Pfeiltasten durch die Symbole — und die Wahl wandert mit', async ({ page }) => {
    await mount(page);
    await group(page).getByRole('radio', { name: 'Nachrichten' }).focus();
    await page.keyboard.press('ArrowRight');

    const zweites = group(page).getByRole('radio', { name: 'Gespräch' });
    await expect(zweites).toBeFocused();
    await expect(zweites, 'der Fokus wandert, die Wahl bleibt liegen').toHaveAttribute(
      'aria-checked',
      'true',
    );

    // Ende springt ans Ende, von dort geht es vorne weiter statt in der Ecke zu
    // hängen.
    await page.keyboard.press('End');
    await expect(group(page).getByRole('radio', { name: 'Filter', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(group(page).getByRole('radio', { name: 'Nachrichten' })).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(group(page).getByRole('radio', { name: 'Filter', exact: true })).toBeFocused();
  });

  test('Hoch/Runter geht eine ganze Reihe, nicht eine Kachel', async ({ page }) => {
    await mount(page);
    const proZeile = await ersteZeile(page);
    expect(proZeile, 'im schmalen Rahmen müsste das Raster umbrechen').toBeGreaterThan(1);
    expect(proZeile, 'alle neun in einer Zeile — dann prüft der Test nichts').toBeLessThan(9);

    await tiles(page).nth(0).focus();
    await page.keyboard.press('ArrowDown');
    await expect(tiles(page).nth(proZeile)).toBeFocused();
    await expect(tiles(page).nth(proZeile)).toHaveAttribute('aria-checked', 'true');

    await page.keyboard.press('ArrowUp');
    await expect(tiles(page).nth(0)).toBeFocused();
  });

  test('jede Kachel ist mindestens 44×44 px groß', async ({ page }) => {
    await mount(page);
    const box = await stableBoundingBox(group(page).getByRole('radio', { name: 'Musik', exact: true }));
    expect(box.width, 'Symbol-Kachel unter 44 px breit').toBeGreaterThanOrEqual(44);
    expect(box.height, 'Symbol-Kachel unter 44 px hoch').toBeGreaterThanOrEqual(44);
  });

  test('Zeichen-Symbole (Emoji) sind dieselbe Auswahl wie gezeichnete Glyphen', async ({ page }) => {
    await mount(page);
    const zeichen = page.getByRole('radiogroup', { name: 'Symbol des Hauses' });

    // Ein Emoji wird je nach Gerät gar nicht oder anders benannt, als es hier
    // gemeint ist — der Name in Worten ist darum genauso Pflicht wie beim
    // Glyph, und das Zeichen selbst darf NICHT der Name sein (0.3).
    await expect(zeichen.getByRole('radio', { name: 'Fußball', exact: true })).toHaveCount(1);
    await expect(
      zeichen.getByRole('radio', { name: '⚽' }),
      'die Kachel trägt das Zeichen statt eines lesbaren Namens',
    ).toHaveCount(0);

    // …das Zeichen steht aber sehr wohl sichtbar auf der Kachel. Sonst wäre der
    // Name in Worten erfüllt und die Kachel trotzdem leer.
    await expect(
      zeichen.getByRole('radio', { name: 'Haus', exact: true }),
      'die Zeichen-Kachel zeigt ihr Symbol nicht',
    ).toHaveText('🏠');

    // Die Kennzeichnung der Wahl darf nicht am Zeichen hängen: das Emoji bringt
    // seine eigenen Farben mit, die Text-Rolle greift dort nicht. Ring und
    // Häkchen kommen darum von der Kachel.
    await zeichen.getByRole('radio', { name: 'Schule', exact: true }).click();
    const gewaehlt = zeichen.getByRole('radio', { name: 'Schule', exact: true });
    await expect(gewaehlt).toHaveAttribute('aria-checked', 'true');
    await expect(gewaehlt.locator('svg'), 'kein Häkchen auf der Zeichen-Kachel').toHaveCount(1);
    const ring = await gewaehlt.evaluate((el) => getComputedStyle(el).boxShadow);
    expect(ring, 'die Wahl trägt keinen Ring').not.toBe('none');

    // Und die Bedienung ist dieselbe wie bei den Glyphen.
    await page.keyboard.press('ArrowRight');
    await expect(zeichen.getByRole('radio', { name: 'Fußball', exact: true })).toBeFocused();
    expect(await fired(page)).toEqual(['zeichen:🏫', 'zeichen:⚽']);

    const box = await stableBoundingBox(zeichen.getByRole('radio', { name: 'Haus', exact: true }));
    expect(box.width, 'Zeichen-Kachel unter 44 px breit').toBeGreaterThanOrEqual(44);
    expect(box.height, 'Zeichen-Kachel unter 44 px hoch').toBeGreaterThanOrEqual(44);
  });

  test('ein Symbol, das es nicht mehr gibt, sperrt die Gruppe nicht aus', async ({ page }) => {
    await mount(page);
    // Gespeichert steht ein Schlüssel, den die übergebene Menge nicht kennt.
    // Gewählt ist dann nichts — aber die erste Kachel muss trotzdem in die
    // Gruppe hineinführen, sonst wäre KEINE tabbar und das ganze Feld mit der
    // Tastatur unerreichbar (0.1.47).
    const alt = page.getByRole('radiogroup', { name: 'Symbol der alten Liste' });
    await expect(alt.locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);

    const tabbar = alt.locator('[role="radio"][tabindex="0"]');
    await expect(tabbar, 'kein Weg mit der Tastatur in die Gruppe hinein').toHaveCount(1);
    await expect(tabbar).toHaveAttribute('aria-label', 'Nachrichten');

    // Und von dort geht es weiter: die Pfeiltaste wählt wieder etwas Gültiges.
    await tabbar.focus();
    await page.keyboard.press('ArrowRight');
    expect(await fired(page)).toEqual(['altsymbol:MessageSquare']);
  });
});

test.describe('Ablesefeld (0.1.46)', () => {
  test('ist ein <pre> und KEIN gesperrtes Textfeld', async ({ page }) => {
    await mount(page);
    // Genau das war der Grund für den Baustein: die Sprachausgabe meldete ein
    // Textfeld und lud zum Tippen ein, wo nichts zu tippen ist.
    const box = page.locator(HOST).getByRole('group', { name: 'Aufgezeichnete Schritte' });
    await expect(box).toHaveJSProperty('tagName', 'PRE');
    await expect(page.locator(`${HOST} textarea`)).toHaveCount(0);
  });

  test('trägt seinen Namen — aus der sichtbaren Beschriftung oder aus ariaLabel', async ({ page }) => {
    await mount(page);
    const host = page.locator(HOST);
    await expect(host.getByRole('group', { name: 'Aufgezeichnete Schritte' })).toBeVisible();
    // Ohne sichtbare Beschriftung trägt der Kasten den Namen selbst.
    await expect(host.getByRole('group', { name: 'Rettungs-Nachweis' })).toBeVisible();
  });

  test('bricht nicht um und scrollt stattdessen in beide Richtungen', async ({ page }) => {
    await mount(page);
    const box = page.locator(HOST).getByRole('group', { name: 'Aufgezeichnete Schritte' });
    // Kein Umbruch: sonst rutschen die Spalten auseinander und der Kasten ist wertlos.
    await expect(box).toHaveCSS('white-space', 'pre');
    const scroll = await box.evaluate((el) => ({
      breiter: el.scrollWidth > el.clientWidth + 1,
      hoeher: el.scrollHeight > el.clientHeight + 1,
    }));
    expect(scroll.breiter, 'die überlange Zeile müsste waagerecht überstehen').toBe(true);
    expect(scroll.hoeher, '20 Zeilen bei rows=6 müssten senkrecht überstehen').toBe(true);
  });

  test('rows deckelt die Höhe — und der Deckel passt zu Zeilenhöhe, Rand und Abstand', async ({ page }) => {
    await mount(page);
    const box = page.locator(HOST).getByRole('group', { name: 'Aufgezeichnete Schritte' });
    const gemessen = await box.evaluate((el) => {
      const style = getComputedStyle(el);
      const zeile = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
      const rand = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
        + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
      return {
        deckel: parseFloat(style.maxHeight),
        aussen: el.offsetHeight,
        sechsZeilen: zeile * 6 + rand,
        inhalt: el.scrollHeight,
      };
    });
    // Der Deckel wird als `calc` aus Konstanten gebaut, die zu den Klassen des
    // Kastens passen MÜSSEN. Genau das klagt diese Zusicherung ein: weicht eine
    // der drei (Zeilenhöhe, Innenabstand, Rand) von der Klasse ab, driftet der
    // Deckel — im Code sieht man das nicht.
    expect(Math.abs(gemessen.deckel - gemessen.sechsZeilen)).toBeLessThan(2);
    // Und er greift auch wirklich: 20 Zeilen passen nicht in sechs.
    expect(gemessen.aussen).toBeLessThanOrEqual(gemessen.deckel + 1);
    expect(gemessen.inhalt).toBeGreaterThan(gemessen.aussen);
  });

  test('ist per Tastatur erreichbar — sonst kommt man nicht an den unteren Teil', async ({ page }) => {
    await mount(page);
    const box = page.locator(HOST).getByRole('group', { name: 'Aufgezeichnete Schritte' });
    await expect(box).toHaveAttribute('tabindex', '0');
    await box.focus();
    await expect(box).toBeFocused();
  });

  test('leer heißt leer: Ersatztext statt leerer Fläche, Kopier-Knopf gesperrt', async ({ page }) => {
    await mount(page);
    const leer = page.locator(HOST).getByRole('group', { name: 'Vorschau' });
    await expect(leer).toHaveText('Noch nichts beigelegt.');
    await expect(page.locator('#readout-empty').getByRole('button', { name: 'Kopieren' })).toBeDisabled();
  });

  test('der Kopier-Knopf gehört dem Baustein und meldet den Erfolg in Worten', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await mount(page);
    const box = page.locator('#readout-log');
    await box.getByRole('button', { name: 'Kopieren' }).click();
    // Nicht nur ein Symbol-Wechsel: der Stand steht als Wort da.
    await expect(box.getByRole('button', { name: 'Kopiert' })).toBeVisible();
    const inhalt = await page.evaluate(() => navigator.clipboard.readText());
    expect(inhalt.startsWith('10:00:01')).toBe(true);
  });

  test('copy=false lässt den Knopf weg', async ({ page }) => {
    await mount(page);
    await expect(page.locator('#readout-nocopy').getByRole('button')).toHaveCount(0);
  });

  test('der Kopier-Knopf ist mindestens 44×44 px groß', async ({ page }) => {
    await mount(page);
    const knopf = page.locator(HOST).getByRole('button', { name: 'Kopieren' }).first();
    const box = await stableBoundingBox(knopf);
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  });

  test('der Kasten selbst hält 44 px — auch einzeilig, leer und bei rows=1', async ({ page }) => {
    // 2098aa: Der Kasten scrollt, ist darum per Tastatur anfahrbar (Zusicherung
    // oben) — und alles Anfahrbare hält in dieser App 44 × 44 (**R5**). Bei EINER
    // Zeile misst er ohne Boden 43: einen Pixel zu wenig, und der UI-Standard
    // meldet ihn (`MIN_TAP` in `tests/ui-standard-audit.ts`). Die drei Lagen sind
    // genau die, in denen der Inhalt den Kasten nicht von selbst hoch macht.
    await mount(page);
    for (const id of ['#readout-nocopy', '#readout-empty', '#readout-onerow']) {
      const kasten = page.locator(`${id} pre`);
      const box = await stableBoundingBox(kasten);
      expect(box.height, `${id} steht unter dem Tap-Ziel`).toBeGreaterThanOrEqual(44);
    }
  });

  test('bei rows=1 schlägt der Boden den Deckel', async ({ page }) => {
    // Ohne diese Zeile misst die vorige nur „ist hoch genug" und ließe einen
    // Deckel durchgehen, der den Boden überstimmt — dann stünde der Kasten in der
    // App wieder auf 43, obwohl `min-h` daran steht. Gemessen wird beides
    // nebeneinander: der Deckel rechnet WENIGER als 44, die Höhe ist trotzdem 44.
    await mount(page);
    const kasten = page.locator('#readout-onerow pre');
    const gemessen = await kasten.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        deckel: parseFloat(style.maxHeight),
        boden: parseFloat(style.minHeight),
        hoehe: el.getBoundingClientRect().height,
      };
    });
    expect(gemessen.deckel, 'bei rows=1 müsste der Deckel unter 44 liegen').toBeLessThan(44);
    expect(gemessen.boden).toBe(44);
    expect(gemessen.hoehe).toBeGreaterThanOrEqual(44);
  });
});

test.describe('Code zum Weitergeben (0.1.70)', () => {
  test('wird buchstabiert vorgelesen — der sichtbare Code ist verborgen, nicht benannt', async ({ page }) => {
    await mount(page);
    const kasten = page.locator(HOST).getByRole('group', { name: 'Code am neuen Gerät eintippen' });
    await expect(kasten).toBeVisible();
    // Der sichtbare Code steht aria-hidden; buchstabiert steht er im sr-only-Träger.
    await expect(kasten.locator('[aria-hidden="true"]', { hasText: 'K7M2PQ' })).toHaveCount(1);
    await expect(kasten.locator('.sr-only')).toHaveText('K 7 M 2 P Q');
    // Kein aria-label an einem rollenlosen Absatz (ARIA verbietet das).
    await expect(kasten.locator('p[aria-label]')).toHaveCount(0);
    // Die Hinweiszeile beschreibt den Kasten.
    await expect(kasten).toHaveAccessibleDescription('Erst dann wird verbunden.');
  });

  test('steht in der Text-Rolle, nicht im Akzent', async ({ page }) => {
    await mount(page);
    const code = page.locator('#code-plain [aria-hidden="true"]', { hasText: 'K7M2PQ' });
    const farben = await code.evaluate((el) => {
      const probe = (cls: string) => {
        const d = document.createElement('span'); d.className = cls; document.body.appendChild(d);
        const c = getComputedStyle(d).color; d.remove(); return c;
      };
      return { code: getComputedStyle(el).color, fg: probe('text-fg'), accent: probe('text-accent') };
    });
    expect(farben.code).toBe(farben.fg);
    expect(farben.code).not.toBe(farben.accent);
  });

  test('Kopieren ist per Vorgabe aus', async ({ page }) => {
    await mount(page);
    await expect(page.locator('#code-plain').getByRole('button')).toHaveCount(0);
  });

  test('der Kopier-Knopf kopiert genau den Code und meldet den Erfolg in Worten', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await mount(page);
    const kasten = page.locator('#code-copy');
    await kasten.getByRole('button', { name: 'Kopieren' }).click();
    await expect(kasten.getByRole('button', { name: 'Kopiert' })).toBeVisible();
    await expect(kasten.getByRole('status')).toHaveText('Kopiert');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('ZRTJ9Y');
  });

  test('der Kopier-Knopf ist mindestens 44×44 px groß', async ({ page }) => {
    await mount(page);
    const box = await stableBoundingBox(page.locator('#code-copy').getByRole('button', { name: 'Kopieren' }));
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  });

  test('abgelaufen: ausgegraut und Kopieren gesperrt', async ({ page }) => {
    await mount(page);
    await expect(page.locator('#code-dimmed').getByRole('button', { name: 'Kopieren' })).toBeDisabled();
    const deckkraft = await page.locator('#code-dimmed .opacity-40').count();
    expect(deckkraft).toBe(1);
  });

  test('der Code steht mittig — der Zeichenabstand hinter dem letzten Zeichen ist herausgenommen', async ({ page }) => {
    await mount(page);
    const lage = await page.locator('#code-plain').evaluate((host) => {
      const kasten = host.querySelector('[role="group"]') as HTMLElement;
      const code = host.querySelector('[aria-hidden="true"]') as HTMLElement;
      const range = document.createRange();
      range.selectNodeContents(code);
      const text = range.getBoundingClientRect();
      const k = kasten.getBoundingClientRect();
      // Die Zeichen selbst: rechts endet das letzte Zeichen VOR seinem Abstand.
      const abstand = parseFloat(getComputedStyle(code).letterSpacing);
      const links = text.left - k.left;
      const rechts = (k.right) - (text.right - abstand);
      return { links, rechts, abstand };
    });
    expect(lage.abstand).toBeGreaterThan(4);
    expect(Math.abs(lage.links - lage.rechts)).toBeLessThan(2);
  });

  test('ein schmaler Kasten bricht um, statt den Code abzuschneiden', async ({ page }) => {
    await mount(page);
    const lauf = await page.locator('#code-narrow [role="group"]').evaluate((el) => ({
      ueber: el.scrollWidth > el.clientWidth + 1,
      hoch: (el.querySelector('[aria-hidden="true"]') as HTMLElement).getClientRects().length,
    }));
    expect(lauf.ueber, 'der Code läuft über die Kante').toBe(false);
    expect(lauf.hoch, 'sechs Zeichen in 120 px müssen umbrechen').toBeGreaterThan(1);
  });

  test('ein Doppeltipp greift nur den sichtbaren Code, nicht die buchstabierte Fassung', async ({ page }) => {
    await mount(page);
    const auswahl = await page.locator('#code-plain .sr-only').evaluate((el) => getComputedStyle(el).userSelect);
    expect(auswahl).toBe('none');
  });
});

test.describe('Auswahl-Pillen gesperrt (0.1.15)', () => {
  test('die gesperrte Reihe steht sichtbar da und sagt, dass sie gesperrt ist', async ({ page }) => {
    await mount(page);
    const reihe = page.locator('#pills-disabled').getByRole('radiogroup');

    // Sichtbar — nicht ausgeblendet und nicht durch eine Erklärung ersetzt.
    await expect(reihe).toBeVisible();
    await expect(reihe).toHaveAttribute('aria-disabled', 'true');

    // Der Zustand haengt an JEDER Pille, sonst meldet die Sprachausgabe sie
    // beim Durchgehen als bedienbar.
    const pillen = reihe.getByRole('radio');
    await expect(pillen).toHaveCount(3);
    for (let i = 0; i < 3; i++) await expect(pillen.nth(i)).toBeDisabled();
  });

  test('die gewählte Pille behält ihre Tönung, auch gesperrt', async ({ page }) => {
    await mount(page);
    const gewaehlt = page.locator('#pills-disabled').getByRole('radio', { name: 'Ja' });
    await expect(gewaehlt).toHaveAttribute('aria-checked', 'true');
    // Der Ring ist das sichtbare Zeichen der Auswahl — ohne ihn wäre in einer
    // gedimmten Reihe nicht mehr zu sehen, was gewählt ist.
    await expect(gewaehlt).toHaveClass(/ring-accent/);
  });

  test('ein Tipp auf die gesperrte Reihe löst NICHTS aus', async ({ page }) => {
    await mount(page);
    await page.locator('#pills-disabled').getByRole('radio', { name: 'Nein' })
      .click({ force: true, timeout: 3000 }).catch(() => {});
    expect(await fired(page)).toEqual([]);
  });

  test('die offene Reihe daneben löst weiterhin aus', async ({ page }) => {
    await mount(page);
    await page.locator('#pills-open').getByRole('radio', { name: 'Vielleicht' }).click();
    expect(await fired(page)).toEqual(['zusage:maybe']);
  });

  test('auch gesperrt hält jede Pille das 44-px-Tap-Ziel', async ({ page }) => {
    await mount(page);
    const box = await stableBoundingBox(
      page.locator('#pills-disabled').getByRole('radio', { name: 'Vielleicht' }),
    );
    expect(box.height).toBeGreaterThanOrEqual(44);
  });
});

/**
 * Die Reiter-Leiste (0.1.35) in beiden Formen.
 *
 * Warum das hier steht: `size="compact"` ist eine **gerechnete** Untergrenze,
 * keine Vorliebe — waagerecht `px-1`, damit auch das kürzeste Wort seine 44 px
 * hält, und senkrecht eine durchsichtige Verlängerung, damit die Leiste flacher
 * BAUT als sie zu treffen ist (0.3). Beides sieht man dem Code nicht an und auf
 * dem Schirm auch nicht: 43 px sehen aus wie 44. Wer den Abstand später
 * „vereinheitlicht", merkt ohne diesen Abschnitt nichts.
 *
 * Die Beschriftungen sind absichtlich sehr kurz („A", „B", „Ok") — mit den
 * Kalender-Wörtern prüfte der Test nur diesen einen Fall.
 */
test.describe('Reiter-Leiste (0.1.35)', () => {
  const SCHMAL = '#tabs-compact';
  const VOLL = '#tabs-full';

  /** Trefferfläche (der Knopf) und sichtbare Fläche (die Pille darin). */
  async function reiter(page: Page, wo: string) {
    return page.evaluate((sel) => {
      const list = document.querySelector<HTMLElement>(`${sel} [role="tablist"]`);
      if (!list) return null;
      const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')];
      return {
        leisteHoch: list.getBoundingClientRect().height,
        treffer: tabs.map((t) => {
          const b = t.getBoundingClientRect();
          return { name: (t.textContent ?? '').trim(), w: b.width, h: b.height };
        }),
        sichtbar: tabs.map((t) => {
          const b = (t.firstElementChild as HTMLElement).getBoundingClientRect();
          return b.height;
        }),
      };
    }, wo);
  }

  test('schmal: jeder Reiter hält 44 × 44 — auch beim kürzesten Wort', async ({ page }) => {
    await mount(page);
    const r = await reiter(page, SCHMAL);
    expect(r, 'schmale Reiter-Leiste nicht gefunden').not.toBeNull();
    expect(r!.treffer).toHaveLength(3);
    for (const t of r!.treffer) {
      expect(t.h, `Reiter „${t.name}" unter 44 px hoch`).toBeGreaterThanOrEqual(43.5);
      expect(t.w, `Reiter „${t.name}" unter 44 px breit`).toBeGreaterThanOrEqual(43.5);
    }
    // „A" ist ein Zeichen breit — ohne die Untergrenze fiele genau der durch.
    expect(r!.treffer[0].name).toBe('A');
  });

  test('schmal: sichtbar flacher als zu treffen — und flach wie der Nachbar', async ({ page }) => {
    await mount(page);
    const r = await reiter(page, SCHMAL);
    for (const h of r!.sichtbar) {
      expect(h, 'die sichtbare Pille ist nicht flacher als die Trefferfläche').toBeLessThan(40);
    }
    // Die Leiste baut so flach wie das Bedienteil daneben (44 px Trefferfläche,
    // ~22 px sichtbar) — sonst steht sie als zweiter Kopf über dem Inhalt.
    const nachbar = await page.locator('#reiter-nachbar').boundingBox();
    expect(r!.leisteHoch, 'die schmale Leiste baut so hoch wie eine volle')
      .toBeLessThan(nachbar!.height);
  });

  test('voll: gleich breite Reiter, ebenfalls 44 px', async ({ page }) => {
    await mount(page);
    const r = await reiter(page, VOLL);
    const breiten = r!.treffer.map((t) => Math.round(t.w));
    expect(new Set(breiten).size, `volle Reiter nicht gleich breit: ${breiten}`).toBe(1);
    for (const t of r!.treffer) {
      expect(t.h, `Reiter „${t.name}" unter 44 px hoch`).toBeGreaterThanOrEqual(43.5);
    }
  });

  test('ein Tipp auf den schon aktiven Reiter meldet nichts', async ({ page }) => {
    await mount(page);
    const aktiv = page.locator(SCHMAL).getByRole('tab', { name: 'A', exact: true });
    await expect(aktiv).toHaveAttribute('aria-selected', 'true');
    await aktiv.click();
    expect(await fired(page), 'der aktive Reiter hat gemeldet').toEqual([]);
    // Ein echter Wechsel meldet sehr wohl.
    await page.locator(SCHMAL).getByRole('tab', { name: 'B', exact: true }).click();
    expect(await fired(page)).toEqual(['reiter-schmal:b']);
  });
});

test.describe('Anlege-Knopf (0.1.49)', () => {
  const HOST_ADD = '#add-entry';

  /**
   * Der Knopf blendet seine Farben über (`transition-colors`, 150 ms). Wer
   * direkt nach dem Mounten misst, liest einen Zwischenwert der Überblendung
   * und hält ihn für die Rollen-Farbe — dieselbe Falle wie bei den Tap-Zielen
   * mitten in der Animation. Also erst warten, dann messen.
   */
  async function settled(page: Page, ariaLabel: string): Promise<void> {
    await page.evaluate(async (name) => {
      const m = await import('/tests/small-parts.mount.ts');
      await m.waitColorsSettled(name);
    }, ariaLabel);
  }

  /** Fläche und Aufschrift, wie sie auf dem Grund darunter WIRKLICH ankommen. */
  async function look(page: Page, ariaLabel: string): Promise<{ flaeche: number[]; schrift: number[] }> {
    return page.evaluate(async (name) => {
      const m = await import('/tests/small-parts.mount.ts');
      return m.readAddEntryLook(name);
    }, ariaLabel);
  }

  /** Größter Kanal-Abstand zweier Farben — 0 heißt „für das Auge dasselbe". */
  const abstand = (a: number[], b: number[]) =>
    Math.max(...[0, 1, 2].map((i) => Math.abs(a[i] - b[i])));

  test('trägt „+ {label}", und der Screenreader-Name ist das Label', async ({ page }) => {
    await mount(page);
    const knopf = page.locator(HOST_ADD).getByRole('button', { name: 'Neuer Termin' });
    await expect(knopf).toBeVisible();
    await expect(knopf).toHaveText(/Neuer Termin/);

    // Das Symbol ist Schmuck — die Sprachausgabe darf es nicht mitlesen.
    const iconVersteckt = await knopf.locator('svg').first().getAttribute('aria-hidden');
    expect(iconVersteckt, 'das „+"-Symbol ist nicht aria-hidden').toBe('true');
  });

  test('ein eigener Screenreader-Name schlägt die Aufschrift', async ({ page }) => {
    await mount(page);
    // Sichtbar steht „Bar" — allein wäre das für eine Sprachausgabe nicht zu
    // verstehen. Der Knopf heißt darum anders, als er beschriftet ist.
    const knopf = page.locator(HOST_ADD).getByRole('button', { name: 'Bargeld eintragen' });
    await expect(knopf).toBeVisible();
    await expect(knopf).toHaveText(/Bar/);
  });

  test('Tap-Ziel ≥ 44 px — in beiden Größen', async ({ page }) => {
    await mount(page);
    for (const name of ['Neuer Termin', 'Wunsch', 'Bargeld eintragen']) {
      const knopf = page.locator(HOST_ADD).getByRole('button', { name });
      const box = await stableBoundingBox(knopf);
      expect(box!.height, `„${name}" unter 44 px hoch`).toBeGreaterThanOrEqual(43.5);
      expect(box!.width, `„${name}" unter 44 px breit`).toBeGreaterThanOrEqual(43.5);
    }
  });

  test('gestrichelte Umrandung und Akzent-Schrift — nicht gemutet', async ({ page }) => {
    await mount(page);
    await settled(page, 'Neuer Termin');
    const stil = await page.locator(HOST_ADD).getByRole('button', { name: 'Neuer Termin' })
      .evaluate((el) => {
        const cs = getComputedStyle(el);
        const probe = document.createElement('span');
        probe.className = 'text-accent';
        el.appendChild(probe);
        const akzent = getComputedStyle(probe).color;
        probe.className = 'text-fg-muted';
        const gemutet = getComputedStyle(probe).color;
        probe.remove();
        return { stil: cs.borderStyle, farbe: cs.color, akzent, gemutet };
      });
    expect(stil.stil, 'die Umrandung ist nicht gestrichelt').toBe('dashed');
    // Die Aufschrift trägt die Akzent-Rolle — sie ist das Zeichen für „hier
    // wird gehandelt" (0.1.2). Ein gemuteter Knopf sieht aus wie Fließtext.
    expect(stil.farbe, `Aufschrift ${stil.farbe} statt Akzent ${stil.akzent}`).toBe(stil.akzent);
    expect(stil.farbe).not.toBe(stil.gemutet);
  });

  test('Überfahren gibt wirklich eine SICHTBARE Rückmeldung', async ({ page }) => {
    await mount(page);
    const knopf = page.locator(HOST_ADD).getByRole('button', { name: 'Neuer Termin' });
    const ruhe = await look(page, 'Neuer Termin');
    await knopf.hover();
    const drueber = await look(page, 'Neuer Termin');
    // Genau die Falle der Vorlage in `DayView`: sie setzte Schrift- und
    // Randfarbe auf sich selbst und malte `bg-surface` auf eine Karte, die
    // schon `bg-surface` war — drei Klassen, null Rückmeldung. Am
    // `backgroundColor` des Knopfs SIEHT man das nicht: der springt brav von
    // „durchsichtig" auf „Fläche". Erst auf den Grund gerechnet kommt heraus,
    // dass dieselbe Farbe herauskommt wie vorher.
    expect(abstand(ruhe.flaeche, drueber.flaeche), `Fläche ruhend ${ruhe.flaeche} → überfahren ${drueber.flaeche}: für das Auge dasselbe`)
      .toBeGreaterThan(3);
  });

  test('gesperrt: kein Auslösen, keine Tönung', async ({ page }) => {
    await mount(page);
    const knopf = page.locator(HOST_ADD).getByRole('button', { name: 'Gesperrt' });
    await expect(knopf).toBeDisabled();
    const ruhe = await look(page, 'Gesperrt');
    await knopf.hover({ force: true }).catch(() => {});
    const drueber = await look(page, 'Gesperrt');
    expect(abstand(ruhe.flaeche, drueber.flaeche), 'der gesperrte Knopf tönt beim Überfahren').toBeLessThanOrEqual(1);
    await knopf.click({ force: true, timeout: 3000 }).catch(() => {});
    expect(await fired(page), 'der gesperrte Knopf hat ausgelöst').toEqual([]);
  });

  test('der Knopf meldet, was er anlegt — jeder für sich', async ({ page }) => {
    await mount(page);
    await page.locator(HOST_ADD).getByRole('button', { name: 'Neuer Termin' }).click();
    await page.locator(HOST_ADD).getByRole('button', { name: 'Wunsch' }).click();
    expect(await fired(page)).toEqual(['anlegen:termin', 'anlegen:wunsch']);
  });

  test('die Aufschrift hält WCAG-AA — ruhend UND beim Überfahren, in beiden Erscheinungsbildern', async ({ page }) => {
    await mount(page);
    for (const dark of [false, true]) {
      const m = await page.evaluate(async (d) => {
        const mod = await import('/tests/small-parts.mount.ts');
        return mod.measureAddEntryContrast(d);
      }, dark);
      const wo = dark ? 'dunkel' : 'hell';
      expect(m.ruhe, `${wo}: Aufschrift auf der Karte nur ${m.ruhe}:1`).toBeGreaterThanOrEqual(4.5);
      expect(m.ueberfahren, `${wo}: Aufschrift auf der Tönung ${m.toenung} nur ${m.ueberfahren}:1`)
        .toBeGreaterThanOrEqual(4.5);
    }
  });
});

/**
 * 0.1.57 Raster — Spalten mal Zeilen, Zellen antippbar.
 *
 * Warum diese Fälle: Der Baustein trägt seine Bedeutung fast vollständig über
 * POSITION („welches Fach an welchem Tag") — genau das, was eine Sprachausgabe
 * nur über echte Tabellen-Auszeichnung erfährt und was am Code niemandem
 * auffällt. Und er hat eine Zusicherung, die man beim Bauen leicht wieder
 * verliert: er rollt nie quer. Ein `overflow-x-auto` ist schnell dazugeschrieben
 * und sieht am Schreibtisch sogar besser aus — auf dem Handy ist es dann keine
 * Übersicht mehr.
 */
test.describe('Raster (0.1.57)', () => {
  const RASTER = `${HOST} #raster`;

  test('es ist eine echte Tabelle — mit Bezug für die Sprachausgabe', async ({ page }) => {
    await mount(page);
    const tabelle = page.locator(`${RASTER} table`);
    await expect(tabelle).toHaveCount(1);
    // Ohne caption weiss niemand, worum es überhaupt geht.
    await expect(page.locator(`${RASTER} caption`)).toHaveText('Prüfstand-Raster');
    // Jede Spalte und jede Zeile hat ihre Kopfzelle MIT scope — ein aus Kästen
    // nachgebautes Raster sähe gleich aus und wäre ein Haufen loser Wörter.
    expect(await page.locator(`${RASTER} th[scope="col"]`).count()).toBe(6); // 5 Spalten + die Ecke
    expect(await page.locator(`${RASTER} th[scope="row"]`).count()).toBe(2);
  });

  test('es rollt nie quer — der Text wird kürzer, nicht das Raster', async ({ page }) => {
    await mount(page);
    for (const breite of [320, 375, 430]) {
      await page.setViewportSize({ width: breite, height: 900 });
      await page.waitForTimeout(120);
      const mass = await page.locator(RASTER).evaluate((el) => {
        const t = el.querySelector('table')!;
        const raus: { name: string; kind: number; zelle: number }[] = [];
        for (const td of el.querySelectorAll('td')) {
          const tdR = td.getBoundingClientRect();
          for (const kind of td.querySelectorAll('span')) {
            const kR = kind.getBoundingClientRect();
            if (kR.width > tdR.width + 1) {
              raus.push({ name: (kind.textContent ?? '').trim(), kind: Math.round(kR.width), zelle: Math.round(tdR.width) });
            }
          }
        }
        return { quer: t.scrollWidth - t.clientWidth, ueberlauf: raus, wirtQuer: el.scrollWidth - el.clientWidth };
      });
      expect(mass.quer, `${breite} px: die Tabelle rollt quer`).toBeLessThanOrEqual(1);
      expect(mass.wirtQuer, `${breite} px: der Wirt rollt quer`).toBeLessThanOrEqual(1);
      expect(mass.ueberlauf, `${breite} px: Zell-Inhalt ragt über seine Spalte`).toEqual([]);
    }
    await page.setViewportSize({ width: 390, height: 900 });
  });

  test('jede Zelle hält 44 px — auch mit einbuchstabiger Beschriftung', async ({ page }) => {
    await mount(page);
    await page.setViewportSize({ width: 320, height: 900 });
    await waitForAppCss(page);
    // Gemessen wird die TREFFERFLÄCHE, nicht nur die Zelle: ein 44 px hohes
    // Kästchen mit einem 24 px hohen Knopf darin erfüllt R5 nicht, sieht aber
    // genauso aus. Darum beides — der Knopf zuerst.
    const knoepfe = page.locator(`${RASTER} td button`);
    const nb = await knoepfe.count();
    expect(nb, 'kein antippbarer Platz im Prüfstand').toBeGreaterThan(0);
    for (let i = 0; i < nb; i++) {
      const box = await stableBoundingBox(knoepfe.nth(i));
      expect(box.height, `Trefferfläche ${i} nur ${Math.round(box.height)} px hoch`).toBeGreaterThanOrEqual(44);
      expect(box.width, `Trefferfläche ${i} nur ${Math.round(box.width)} px breit`).toBeGreaterThanOrEqual(44);
    }
    const zellen = page.locator(`${RASTER} td`);
    const n = await zellen.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      const box = await stableBoundingBox(zellen.nth(i));
      expect(box.height, `Zelle ${i} nur ${Math.round(box.height)} px hoch`).toBeGreaterThanOrEqual(44);
    }
    await page.setViewportSize({ width: 390, height: 900 });
  });

  test('antippbar ODER anzeigend — nie ein Knopf, der nichts tut', async ({ page }) => {
    await mount(page);
    // Zeile 1 ist antippbar: fünf Knöpfe, jeder mit einem Namen, der den ORT nennt.
    const knoepfe = page.locator(`${RASTER} tbody tr`).first().locator('button');
    await expect(knoepfe).toHaveCount(5);
    await expect(knoepfe.first()).toHaveAttribute('aria-label', /Spalte A, Zeile eins/);
    // Die leere Zelle sagt, dass sie leer ist UND was Antippen bewirkt.
    await expect(knoepfe.nth(2)).toHaveAttribute('aria-label', /leer, antippen zum Eintragen/);
    // Zeile 2 ist anzeigend: KEIN Knopf. Ein Knopf ohne Wirkung wird von der
    // Sprachausgabe angekündigt und fängt die Tastatur ein.
    await expect(page.locator(`${RASTER} tbody tr`).nth(1).locator('button')).toHaveCount(0);
  });

  test('eine Zelle löst aus, und zwar ihre eigene', async ({ page }) => {
    await mount(page);
    await page.locator(`${RASTER} button`).first().click();
    await page.locator(`${RASTER} button`).nth(1).click();
    expect(await fired(page)).toEqual(['raster:a1', 'raster:b1']);
  });

  test('die Hervorhebung trägt ein Wort, nicht nur Farbe', async ({ page }) => {
    await mount(page);
    const koepfe = page.locator(`${RASTER} thead th[scope="col"]`);
    const kopfB = koepfe.nth(2);   // Spalte B ist hervorgehoben
    const kopfC = koepfe.nth(3);   // Spalte C nicht — die Gegenprobe

    // Das Wort ist DA (sonst bliebe nur Farbe) …
    expect(await kopfB.evaluate((el) => el.textContent ?? '')).toContain('hervorgehoben');
    // … und es ist NICHT im Bild: es steckt in einem sr-only-Träger, im
    // sichtbaren Teil steht allein der Buchstabe.
    await expect(kopfB.locator('.sr-only')).toHaveCount(1);
    expect(await kopfB.locator('abbr').innerText()).toBe('B');
    // Ohne Hervorhebung gibt es das Wort nicht — sonst hinge es überall dran
    // und sagte nichts mehr.
    expect(await kopfC.evaluate((el) => el.textContent ?? '')).not.toContain('hervorgehoben');
    await expect(kopfC.locator('.sr-only')).toHaveCount(0);
  });

  test('eine leere Zelle bleibt still — kein Anlege-Knopf je Zelle', async ({ page }) => {
    await mount(page);
    // Der gestrichelte Anlege-Knopf (0.1.49) taucht im Raster nirgends auf:
    // fünfundzwanzig davon nebeneinander wären eine gestrichelte Wand (P13).
    await expect(page.locator(`${RASTER} .border-dashed`)).toHaveCount(0);
  });
});
