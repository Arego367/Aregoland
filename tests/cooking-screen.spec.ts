import { test, expect, type Page } from '@playwright/test';

/**
 * The tile „Kochen" (0.1.106, card 5.61) on the really rendered surface.
 *
 * Checked:
 *   - the list groups by meal; a recipe with two meals stands under both,
 *     one without a meal under „Ohne Mahlzeit"; the heart toggles
 *   - saved filters: the sheet lists „Alle Rezepte" (bleibt immer) and
 *     „Favoriten"; a new filter is saved and applied; the main window shows no
 *     filter state, only the empty sentence names the filter
 *   - recipe page: persons stepper scales the amounts; delete asks twice
 *   - „+ Rezept": the name is required; saving opens the new recipe; amount
 *     as number and unit, a note, steps each in a field with minutes (5262)
 *   - cooking mode: tick an ingredient, step forward, „Fertig gekocht"
 *   - recipe page and cooking mode show an ingredient's note, a step's
 *     minutes and the media found on this device; a tap opens it large (5283h)
 *   - the gear opens Settings › Kochen with Mahlzeiten open
 */

const MODUL = '/tests/cooking-screen.mount.ts';

async function mount(page: Page, opts: { empty?: boolean; details?: boolean } = {}): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ([m, o]) => {
    const mod = await import(m);
    await mod.mountCooking(o);
  }, [MODUL, opts] as const);
}

const host = (page: Page) => page.locator('#cooking-host');

test.describe('Kochen', () => {
  test('Liste nach Mahlzeit, Herz', async ({ page }) => {
    await mount(page);
    const h = host(page);
    await expect(h.getByRole('heading', { name: /^Frühstück/ })).toBeVisible();
    await expect(h.getByRole('list', { name: 'Frühstück' }).getByText('Pfannkuchen', { exact: true })).toBeVisible();
    await expect(h.getByRole('list', { name: 'Abendessen' }).getByText('Pfannkuchen', { exact: true })).toBeVisible();
    await expect(h.getByRole('list', { name: 'Ohne Mahlzeit' }).getByText('Kartoffelsalat', { exact: true })).toBeVisible();
    const heart = h.getByRole('list', { name: 'Frühstück' }).getByRole('button', { name: '„Müsli“ als Favorit' });
    await expect(heart).toHaveAttribute('aria-pressed', 'false');
    await heart.click();
    await expect(heart).toHaveAttribute('aria-pressed', 'true');
  });

  test('Gespeicherte Filter', async ({ page }) => {
    await mount(page);
    const h = host(page);
    await h.getByRole('button', { name: 'Filter' }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('radio', { name: /Alle Rezepte/ })).toHaveAttribute('aria-checked', 'true');
    await expect(sheet.getByText('bleibt immer')).toBeVisible();
    await expect(sheet.getByRole('radio', { name: /Favoriten.*1 Rezept/ })).toBeVisible();
    await sheet.getByRole('button', { name: 'Neuer Filter' }).click();
    const editor = page.getByRole('dialog', { name: 'Neuer Filter' });
    await editor.getByRole('button', { name: 'Filter speichern' }).click();
    await expect(editor.getByText('Gib dem Filter einen Namen.')).toBeVisible();
    await editor.getByLabel('Name').fill('Nur Mittag');
    await editor.getByRole('group', { name: 'Für welche Mahlzeit?' }).getByRole('checkbox', { name: 'Mittagessen' }).click();
    await expect(editor.getByText('0 Rezepte passen')).toBeVisible();
    await editor.getByRole('button', { name: 'Filter speichern' }).click();
    await page.getByRole('dialog').getByRole('radio', { name: /Nur Mittag/ }).click();
    await expect(h.getByText('Kein Rezept passt zu „Nur Mittag“.')).toBeVisible();
    await expect(h.getByRole('button', { name: 'Anderen Filter wählen' })).toBeVisible();
    await expect(h).not.toContainText('Gefiltert');
  });

  test('Rezept: Personen, Löschen fragt zweimal', async ({ page }) => {
    await mount(page);
    const h = host(page);
    await h.getByRole('list', { name: 'Abendessen' }).getByRole('button', { name: /^Pfannkuchen \d/ }).click();
    await expect(h.getByRole('heading', { name: 'Pfannkuchen' }).first()).toBeVisible();
    await expect(h.getByText('250 g')).toBeVisible();
    await h.getByRole('button', { name: 'Mehr Personen' }).click();
    await h.getByRole('button', { name: 'Mehr Personen' }).click();
    await expect(h.getByText('500 g')).toBeVisible();
    await expect(h.getByText('Egal wo')).toBeVisible();
    await h.getByRole('button', { name: 'Löschen' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Löschen' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Ja, löschen' }).click();
    await expect.poll(() => page.evaluate(async (m) => (await import(m)).recipeNames(), MODUL)).toEqual(['Kartoffelsalat', 'Müsli']);
  });

  test('Neues Rezept: Name Pflicht, danach offen', async ({ page }) => {
    await mount(page, { empty: true });
    const h = host(page);
    await expect(h.getByText('Noch keine Rezepte.')).toBeVisible();
    await h.getByRole('button', { name: 'Rezept', exact: true }).click();
    // In the browser „Rezept hinzufügen" offers Selbst schreiben and Von einem Foto — no link.
    await expect(page.getByRole('dialog').getByText('Aus einem Link')).toHaveCount(0);
    await page.getByRole('dialog').getByRole('button', { name: /Selbst schreiben/ }).click();
    // 4873 (0.1.120): on a wide window the form stands as a column (a named region), not a dialog.
    const form = page.getByRole('dialog', { name: 'Neues Rezept' }).or(page.getByRole('region', { name: 'Neues Rezept' }));
    await form.getByRole('button', { name: 'Rezept anlegen' }).click();
    await expect(form.getByText('Gib dem Rezept einen Namen.')).toBeVisible();
    await form.getByLabel('Name').fill('Linsensuppe');
    await form.getByRole('group', { name: 'Mahlzeit' }).getByRole('checkbox', { name: 'Mittagessen' }).click();
    await form.getByLabel('Zutat 1').fill('Linsen');
    // 5262: amount as number and unit, a note per ingredient, each step its own field (Enter starts the next).
    await form.getByLabel('Menge').fill('250');
    await form.getByRole('button', { name: 'Einheit' }).click();
    await page.getByRole('menuitemradio', { name: /^g\b/ }).click();
    await form.getByLabel('Notiz zu Linsen').fill('rote');
    await form.getByLabel('Schritt 1', { exact: true }).fill('Linsen waschen.');
    await form.getByLabel('Schritt 1', { exact: true }).press('Enter');
    await expect(form.getByLabel('Schritt 2', { exact: true })).toBeFocused();
    await page.keyboard.type('Kochen.');
    await form.getByRole('button', { name: 'Zeit' }).last().click();
    await expect(form.getByLabel('Zeit für Schritt 2 in Minuten')).toBeFocused();
    await page.keyboard.type('20');
    await form.getByRole('button', { name: 'Rezept anlegen' }).click();
    await expect(h.getByRole('heading', { name: 'Linsensuppe' }).first()).toBeVisible();
    const stored = await page.evaluate(async () => (await import('/src/app/lib/recipes.ts')).loadRecipes());
    const saved = stored.find((r: { name: string }) => r.name === 'Linsensuppe');
    expect(saved.ingredients[0]).toMatchObject({ name: 'Linsen', amount: '250 g', note: 'rote' });
    expect(saved.steps).toEqual(['Linsen waschen.', 'Kochen.']);
    expect(saved.stepDetails).toEqual([{}, { minutes: 20 }]);
    await expect(h.getByRole('heading', { name: 'Linsensuppe' }).first()).toBeVisible();
    await expect(h.getByText('Linsen waschen.')).toBeVisible();
  });

  test('Kochmodus', async ({ page }) => {
    await mount(page);
    const h = host(page);
    await h.getByRole('list', { name: 'Abendessen' }).getByRole('button', { name: /^Pfannkuchen \d/ }).click();
    await h.getByRole('button', { name: 'Jetzt kochen' }).click();
    await expect(h.getByText('Zutaten · 0 von 3 bereit')).toBeVisible();
    await h.getByRole('button', { name: /Mehl/ }).click();
    await expect(h.getByText('Zutaten · 1 von 3 bereit')).toBeVisible();
    await expect(h.getByText('Schritt 1 von 2')).toBeVisible();
    await h.getByRole('button', { name: 'Weiter' }).click();
    await expect(h.getByText('Dünn in der Pfanne ausbacken.')).toBeVisible();
    await h.getByRole('button', { name: 'Fertig gekocht' }).click();
    await expect(h.getByRole('button', { name: 'Jetzt kochen' })).toBeVisible();
  });

  test('Kochmodus: mit den Personen der Rezeptseite', async ({ page }) => {
    await mount(page);
    const h = host(page);
    await h.getByRole('list', { name: 'Abendessen' }).getByRole('button', { name: /^Pfannkuchen \d/ }).click();
    await h.getByRole('button', { name: 'Mehr Personen' }).click();
    await h.getByRole('button', { name: 'Mehr Personen' }).click();
    await expect(h.getByText('500 g')).toBeVisible();
    await h.getByRole('button', { name: 'Jetzt kochen' }).click();
    await expect(h.getByText('Zutaten · 0 von 3 bereit')).toBeVisible();
    await expect(h.getByRole('button', { name: /Mehl/ })).toContainText('500 g');
    await h.getByRole('button', { name: 'Weiter' }).click();
    await h.getByRole('button', { name: 'Fertig gekocht' }).click();
    // Back on the page the stepper still stands at the chosen persons; the stored recipe is unchanged.
    await expect(h.getByText('500 g')).toBeVisible();
    expect(await page.evaluate(async (m) => (await import(m)).recipeAmounts('Pfannkuchen'), MODUL)).toEqual(['2', '250 g', '500 ml', '3 Stück']);
    // Back to the list and opened again: the recipe stands at its stored persons.
    // 4873: the recipe page's back — beside the list it is the rightmost one.
    await h.getByRole('button', { name: 'Zurück' }).last().click();
    await h.getByRole('list', { name: 'Abendessen' }).getByRole('button', { name: /^Pfannkuchen \d/ }).click();
    await expect(h.getByText('250 g')).toBeVisible();
    await expect(h.getByText('500 g')).toHaveCount(0);
  });

  test('Notiz und Zeit: Rezeptseite und Kochmodus (5283h)', async ({ page }) => {
    await mount(page, { empty: true, details: true });
    const h = host(page);
    await h.getByRole('button', { name: /^Linsensuppe/ }).first().click();
    await expect(h.getByText('fein gehackt')).toBeVisible();
    await expect(h.getByText('20 Min.')).toBeVisible();
    await expect(h.getByText('Zeit: 20 Minuten')).toHaveCount(1);
    // No media on this device = no tile row.
    await expect(h.getByRole('button', { name: 'Foto ansehen' })).toHaveCount(0);
    await h.getByRole('button', { name: 'Jetzt kochen' }).click();
    await expect(h.getByText('Schritt 1 von 2')).toBeVisible();
    await expect(h.getByText('fein gehackt')).toBeVisible();
    await expect(h.getByText('20 Min.')).toHaveCount(0);
    await h.getByRole('button', { name: /Zwiebel/ }).click();
    await expect(h.getByText('Zwiebel', { exact: true })).toHaveClass(/line-through/);
    await expect(h.getByText('fein gehackt')).not.toHaveClass(/line-through/);
    await h.getByRole('button', { name: 'Weiter' }).click();
    await expect(h.getByText('Schritt 2 von 2')).toBeVisible();
    await expect(h.getByText('20 Min.')).toBeVisible();
  });

  test('Zahnrad: Einstellungen › Kochen', async ({ page }) => {
    await mount(page);
    const h = host(page);
    await h.getByRole('button', { name: 'Kochen einstellen' }).click();
    await expect(h.getByText('Zwischenmahlzeit')).toBeVisible();
    await expect(h.getByText('bleibt immer', { exact: true })).toBeVisible();
    // Fassung 2 (4948f): the groups no longer fold — the switch stands open. 5262: „Meine Einheiten" right under „Meine Läden".
    const heads = await h.getByRole('heading', { level: 3 }).allTextContents();
    expect(heads.indexOf('Meine Einheiten')).toBe(heads.indexOf('Meine Läden') + 1);
    await expect(h.getByText('Stehen bei jeder Zutat zur Auswahl, neben g, ml, TL und den anderen.')).toBeVisible();
    await h.getByRole('switch', { name: 'Kalorien zählen' }).click();
    await expect.poll(() => page.evaluate(async (m) => (await import(m)).settingsNow().kcal, MODUL)).toBe(true);
  });

  test('Wochenplan: eintragen, ansehen, aus dem Plan nehmen', async ({ page }) => {
    await mount(page);
    const h = host(page);
    await h.getByRole('button', { name: /^Ansicht:/ }).click();
    await page.getByRole('menuitem', { name: 'Wochenplan' }).click();
    await expect(h.getByText('Diese Woche')).toBeVisible();
    await h.getByRole('button', { name: /^Essen für .* hinzufügen$/ }).first().click();
    const pick = page.getByRole('dialog');
    await expect(pick.getByText('Was gibt\'s?')).toBeVisible();
    await pick.getByRole('button', { name: /Müsli/ }).click();
    await expect(h.getByRole('button', { name: 'Frühstück: Müsli' })).toBeVisible();
    await h.getByRole('button', { name: 'Frühstück: Müsli' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Aus dem Plan nehmen' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Aus dem Plan nehmen' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Ja, aus dem Plan nehmen', exact: true }).click();
    await expect(h.getByRole('button', { name: 'Frühstück: Müsli' })).toHaveCount(0);
    await expect(h.getByRole('button', { name: 'Zutaten der Woche einkaufen' })).toBeVisible();
  });

  test('Rezept: In den Wochenplan', async ({ page }) => {
    await mount(page);
    const h = host(page);
    await h.getByRole('list', { name: 'Abendessen' }).getByRole('button', { name: /^Pfannkuchen \d/ }).click();
    await h.getByRole('button', { name: 'In den Wochenplan' }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText(/kommt in den Wochenplan und steht an dem Tag in der Essen-Karte von Alltag, die Zutaten kommen auf die Einkaufsliste\./)).toBeVisible();
    await sheet.getByRole('button', { name: 'Eintragen' }).click();
    await expect(page.getByText(/„Pfannkuchen“ heute · 3 Zutaten auf der Einkaufsliste\./).first()).toBeAttached();
    await expect.poll(() => page.evaluate(async (m) => (await import(m)).planNow(), MODUL)).toEqual(['Pfannkuchen|breakfast']);
  });

  test('Vorräte: da, knapp, leer', async ({ page }) => {
    await mount(page);
    const h = host(page);
    await h.getByRole('button', { name: /^Ansicht:/ }).click();
    await page.getByRole('menuitem', { name: 'Vorräte' }).click();
    await expect(h.getByText('Noch keine Vorräte.')).toBeVisible();
    await h.getByRole('button', { name: 'Vorrat hinzufügen' }).click();
    await page.getByRole('dialog').getByLabel('Name').fill('Reis');
    await page.getByRole('dialog').getByRole('button', { name: 'Hinzufügen' }).click();
    const states = h.getByRole('radiogroup', { name: 'Reis: wie viel ist da?' });
    await expect(states.getByRole('radio', { name: 'da' })).toHaveAttribute('aria-checked', 'true');
    await states.getByRole('radio', { name: 'leer' }).click();
    await expect(page.getByText('Reis steht jetzt auf der Einkaufsliste.').first()).toBeAttached();
    await expect.poll(() => page.evaluate(async (m) => (await import(m)).listNow(), MODUL)).toEqual(['reis']);
  });

  test('Im Netz suchen: Wikibooks, übernehmen, Quelle am Rezept', async ({ page }) => {
    await page.route('https://de.wikibooks.org/w/api.php**', async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('list') === 'search') {
        await route.fulfill({ json: { query: { search: [{ title: 'Kochbuch/ Kartoffelsuppe' }] } }, headers: { 'access-control-allow-origin': '*' } });
      } else {
        await route.fulfill({ json: { parse: { wikitext: '== Zutaten ==\n* 800 g Kartoffeln\n== Zubereitung ==\n# Kochen.' } }, headers: { 'access-control-allow-origin': '*' } });
      }
    });
    await mount(page);
    const h = host(page);
    await h.getByRole('button', { name: 'Rezepte suchen' }).click();
    await h.getByRole('searchbox').fill('Kartoffel');
    await expect(h.getByText('Bei Wikibooks-Kochbuch. Dafür geht nur dein Suchwort hinaus.')).toBeVisible();
    await h.getByRole('button', { name: 'Im Netz nach „Kartoffel“ suchen' }).click();
    await h.getByRole('button', { name: '„Kartoffelsuppe“ übernehmen' }).click();
    await h.getByRole('button', { name: 'Bei dir' }).click();
    await expect(h.getByText('Aus: Wikibooks-Kochbuch')).toBeVisible();
    await expect(h.getByText('· CC BY-SA 4.0')).toBeVisible();
    await expect(h.getByText('800 g')).toBeVisible();
  });

  test('Fotos und Videos: Titelbild, weitere Bilder auf dem Gerät, Bild am Schritt (5262j)', async ({ page }) => {
    await mount(page, { empty: true });
    const h = host(page);
    await h.getByRole('button', { name: 'Rezept', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Selbst schreiben/ }).click();
    const form = page.getByRole('dialog', { name: 'Neues Rezept' }).or(page.getByRole('region', { name: 'Neues Rezept' }));
    await expect(form.getByText('Fotos und Videos', { exact: true })).toBeVisible();
    await expect(form.getByText('Foto wählen')).toHaveCount(0);
    await expect(form.getByRole('button', { name: 'Foto aufnehmen' })).toBeVisible();
    await expect(form.getByRole('button', { name: 'Video aufnehmen' })).toBeVisible();
    const png = (color: string) => page.evaluate(async (c) => {
      const cv = document.createElement('canvas');
      cv.width = 40; cv.height = 30;
      const g = cv.getContext('2d')!;
      g.fillStyle = c; g.fillRect(0, 0, 40, 30);
      const blob: Blob = await new Promise((r) => cv.toBlob((b) => r(b!), 'image/png'));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (const x of bytes) bin += String.fromCharCode(x);
      return btoa(bin);
    }, color);
    const gallery = form.locator('input[type=file][multiple]');
    await gallery.setInputFiles([
      { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(await png('#c00'), 'base64') },
      { name: 'b.png', mimeType: 'image/png', buffer: Buffer.from(await png('#0c0'), 'base64') },
    ]);
    await expect(form.getByText('Titelbild', { exact: true })).toBeVisible();
    await expect(form.getByText('Das erste ist das Titelbild.')).toBeVisible();
    await expect(form.getByRole('button', { name: 'Foto entfernen' })).toHaveCount(2);
    await form.getByLabel('Name').fill('Bildersuppe');
    await form.getByLabel('Schritt 1', { exact: true }).fill('Rühren.');
    await form.getByRole('button', { name: 'Foto oder Video' }).click();
    await expect(page.getByRole('menuitem', { name: 'Video aufnehmen' })).toBeVisible();
    await page.getByRole('menuitem', { name: 'Aus der Galerie wählen' }).click();
    await gallery.setInputFiles([{ name: 'c.png', mimeType: 'image/png', buffer: Buffer.from(await png('#00c'), 'base64') }]);
    await expect(form.getByRole('button', { name: 'Foto entfernen' })).toHaveCount(3);
    await form.getByRole('button', { name: 'Rezept anlegen' }).click();
    await expect(h.getByRole('heading', { name: 'Bildersuppe' }).first()).toBeVisible();
    const read = () => page.evaluate(async () => {
      const r = (await import('/src/app/lib/recipes.ts')).loadRecipes().find((x: { name: string }) => x.name === 'Bildersuppe');
      const m = await import('/src/app/lib/recipe-media.ts');
      const ids = [...(r.media ?? []), ...(r.stepDetails?.[0]?.media ?? [])].map((x: { id: string }) => x.id);
      const here = await Promise.all(ids.map((id: string) => m.getRecipeMediaPicture(id)));
      return { photo: typeof r.photo === 'string' && r.photo.startsWith('data:image/'), media: r.media, step: r.stepDetails?.[0]?.media, here: here.map((x) => !!x?.picture), ids };
    });
    const saved = await read();
    expect(saved.photo).toBe(true);
    expect(saved.media).toHaveLength(1);
    expect(saved.step).toHaveLength(1);
    expect(saved.here).toEqual([true, true]);
    // 5283h: the recipe page shows the further photo under the title and the step's photo; a tap opens it large.
    await expect(h.getByRole('button', { name: 'Foto ansehen' })).toHaveCount(2);
    await h.getByRole('button', { name: 'Foto ansehen' }).first().click();
    const big = page.getByRole('dialog', { name: /Bildersuppe/ });
    await expect(big.locator('img[src^="data:image/"]')).toBeVisible();
    await big.getByRole('button', { name: 'Schließen' }).click();
    await expect(big).toHaveCount(0);
    // „Jetzt kochen": the step's first photo stands large above its text.
    await h.getByRole('button', { name: 'Jetzt kochen' }).click();
    await expect(h.getByRole('button', { name: 'Foto ansehen' })).toHaveCount(1);
    await expect(h.getByRole('button', { name: 'Foto ansehen' })).toHaveClass(/h-44/);
    await h.getByRole('button', { name: 'Fertig gekocht' }).click();
    // Bearbeiten: the title removed — the second photo moves up and leaves the device's store for the record.
    await h.getByRole('button', { name: 'Bearbeiten' }).click();
    const edit = page.getByRole('dialog', { name: 'Rezept bearbeiten' }).or(page.getByRole('region', { name: 'Rezept bearbeiten' }));
    await expect(edit.getByRole('button', { name: 'Foto entfernen' })).toHaveCount(3);
    await edit.getByRole('button', { name: 'Foto entfernen' }).first().click();
    await edit.getByRole('button', { name: 'Speichern' }).click();
    await expect.poll(async () => (await read()).media).toBeUndefined();
    const after = await read();
    expect(after.photo).toBe(true);
    expect(after.step).toHaveLength(1);
    const gone = await page.evaluate(async (id) => (await import('/src/app/lib/recipe-media.ts')).getRecipeMediaPicture(id), saved.ids[0]);
    expect(gone).toBeNull();
  });

  test('Video aufnehmen: Kachel, Titel als Video, versiegelt abgelegt (5262j)', async ({ page }) => {
    await mount(page, { empty: true });
    const h = host(page);
    await h.getByRole('button', { name: 'Rezept', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Selbst schreiben/ }).click();
    const form = page.getByRole('dialog', { name: 'Neues Rezept' }).or(page.getByRole('region', { name: 'Neues Rezept' }));
    await form.locator('input[type=file][accept="video/*"]').setInputFiles({ name: 'v.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not really a video, but bytes to keep') });
    await expect(form.getByRole('button', { name: 'Video entfernen' })).toHaveCount(1);
    await form.getByLabel('Name').fill('Videosuppe');
    await form.getByRole('button', { name: 'Rezept anlegen' }).click();
    await expect(h.getByRole('heading', { name: 'Videosuppe' }).first()).toBeVisible();
    const got = await page.evaluate(async () => {
      const r = (await import('/src/app/lib/recipes.ts')).loadRecipes().find((x: { name: string }) => x.name === 'Videosuppe');
      const m = await (await import('/src/app/lib/recipe-media.ts')).getRecipeMedia(r.photoVideo);
      return { id: !!r.photoVideo, kind: m?.kind, text: m?.video ? await m.video.text() : null };
    });
    expect(got).toEqual({ id: true, kind: 'video', text: 'not really a video, but bytes to keep' });
    // 5283h: the title is a video — tapping the title picture plays it.
    await h.getByRole('button', { name: 'Video abspielen' }).click();
    await expect(page.getByRole('dialog', { name: /Videosuppe/ }).locator('video[src^="blob:"]')).toHaveCount(1);
  });

  test('Von einem Foto: auf dem Gerät gelesen, Formular gefüllt', async ({ page }) => {
    test.setTimeout(120_000);
    await mount(page, { empty: true });
    const h = host(page);
    const png = await page.evaluate(async () => {
      const m = await import('/tests/photo-text.mount.ts');
      const blob = await m.cardImage(['Linsensuppe', 'Zutaten', '250 g Linsen', '1 l Brühe', 'Zubereitung', '1. Linsen waschen.', '2. In der Brühe kochen.']);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      return btoa(bin);
    });
    await h.getByRole('button', { name: 'Rezept', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Von einem Foto/ }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('Das Foto bleibt bei dir — gelesen wird auf diesem Gerät.')).toBeVisible();
    await sheet.locator('input[type=file]:not([capture])').setInputFiles({ name: 'karte.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await expect(sheet.getByText('Erkannt: Linsensuppe')).toBeVisible({ timeout: 60_000 });
    await expect(sheet.getByText('2 Zutaten · 2 Schritte.')).toBeVisible();
    await sheet.getByRole('button', { name: 'Übernehmen und prüfen' }).click();
    // 4873 (0.1.120): on a wide window the form stands as a column (a named region), not a dialog.
    const form = page.getByRole('dialog', { name: 'Neues Rezept' }).or(page.getByRole('region', { name: 'Neues Rezept' }));
    await expect(form.getByLabel('Name')).toHaveValue('Linsensuppe');
    await expect(form.getByLabel('Zutat 1')).toHaveValue('Linsen');
    await expect(form.getByLabel('Schritt 1', { exact: true })).toHaveValue('Linsen waschen.');
    await expect(form.getByLabel('Schritt 2', { exact: true })).toHaveValue('In der Brühe kochen.');
  });

  test('Rezept: Teilen › In einer Gruppe anbieten', async ({ page }) => {
    await mount(page);
    const h = host(page);
    await h.getByRole('list', { name: 'Abendessen' }).getByRole('button', { name: /^Pfannkuchen \d/ }).click();
    await h.getByRole('button', { name: 'Teilen' }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('Geteilt wird nur in Gruppen aus Kreis, direkt von Gerät zu Gerät.')).toBeVisible();
    await sheet.getByRole('button', { name: /In einer Gruppe anbieten/ }).click();
    await expect(sheet.getByText('In welcher Gruppe?')).toBeVisible();
    await expect(sheet.getByText('Du bist noch in keiner Gruppe in Kreis.')).toBeVisible();
  });
});
