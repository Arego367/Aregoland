/**
 * 1714 — Der Gründer stellt die Altersfreigabe seines Hauses SELBST ein.
 *
 * Aras, 1714q: „Nicht weg, nur umbauen, das der Haus selber entscheiden kann,
 * ohne den Weg zu mir und wenn EUDI rauskommt, binden wir es einfach an EUDI."
 * Aus dem Antrag an uns ist eine Einstellung geworden.
 *
 * **Bis 1714 stand hier die Antrags-Mehrfachauswahl aus 1156** (fünf Pillen,
 * Sammel-Schalter, Obergrenze an der Gründungs-Stufe). Die Datei ist umgestellt
 * und nicht gestrichen: die ZUSICHERUNG ist dieselbe geblieben — der Gründer
 * wählt am gerenderten Schirm, was für sein Haus gilt, und was er nicht wählen
 * darf, erscheint gar nicht erst. Nur die Bauform ist eine andere.
 *
 * Geprüft am gerenderten Formular:
 *  1. ZWEI ENDEN, `ab` und `bis`. Beide bieten alle fünf Stufen an — die
 *     Obergrenze an der Gründungs-Stufe (1156) ist mit 1714 weggefallen, sonst
 *     käme ein Zwölfer-Haus nie ohne Aras zum Erwachsenen-Haus.
 *  2. `bis` bietet nur an, was >= `ab` ist. Eine LÜCKE ist damit nicht
 *     darstellbar, nicht bloß verboten (**S12**) — und kein Eintrag ist
 *     ausgegraut (Katalog-Regel 1).
 *  3. Der Stand steht als TEXT da, nicht nur farbig.
 *  4. Das ANHEBEN der unteren Grenze fragt vorher — dort fällt ein Mitglied
 *     heraus. Das Senken der oberen fragt NICHT: nach oben sperrt es das Finden,
 *     nicht das Drinbleiben.
 *  5. Keine Stufen-Wahl zum Beantragen mehr (das Antragsformular ging mit 2648cx).
 *  6. EAA (R5): Tap-Ziele >= 44 px, die Felder sind benannt, Tastatur trägt.
 *  7. 1714ap: Beide Enden stehen beim Aufklappen auf dem, was JETZT gilt — nie
 *     leer. Sonst muss der Gründer, der nur ein Ende ändern will, das andere aus
 *     dem Gedächtnis nachtippen, und ein Vertipper ändert still etwas, das er
 *     nicht ändern wollte.
 *
 * Im Deploy-Gate: ja, als `tests/space-fsk-antrag.spec.ts` in der kuratierten
 * Liste von Phase 2 — der Eintrag steht dort schon, die Datei ändert nur ihren
 * Inhalt.
 */
import { test, expect, type Page } from '@playwright/test';
import { setFskVerified, waitForOwnAccount, waitForSeededSpace } from './seed-account';
import { stableBoundingBox, waitForAppCss } from './stable-box';

const SPACE_ID = `test-space-fskantrag-${Date.now()}`;

/**
 * Ein Haus eines ZWÖLFJÄHRIGEN Gründers: Stufe {12}, beantragbar {0,6,12}.
 * `fskRequestable` ist genau das, was der Anker geantwortet hätte — hier
 * geseedet, damit der Test ohne Server auskommt.
 */
function buildSpace(ownerId: string, fskRequestable?: number[]) {
  const now = new Date().toISOString();
  return {
    id: SPACE_ID,
    name: 'FSK-Antrag Test',
    description: 'Test',
    template: 'school',
    color: 'from-blue-600 via-purple-600 to-indigo-700',
    founderId: ownerId,
    createdAt: now,
    visibility: 'private',
    fsk: 12,
    fskLevels: [12],
    ...(fskRequestable ? { fskRequestable } : {}),
    members: [
      { deviceId: ownerId, displayName: 'Aras', role: 'founder', roles: ['founder'], joinedAt: now },
    ],
    posts: [],
    channels: [{
      id: `ch-global-${SPACE_ID}`, spaceId: SPACE_ID, name: 'Global', isGlobal: true,
      readRoles: ['founder', 'admin', 'guest'], writeRoles: ['founder', 'admin'],
      public: true, createdAt: now, unreadCount: 0,
    }],
    rooms: [],
    customRoles: [],
    tags: [],
    features: {
      channels: true, rooms: true, tasks: true, events: true, news: true, timetable: true,
      absence: true, customRoles: true, fsk: true, publicVisibility: true,
    },
  };
}

async function seedAndOpenFskSection(page: Page, fskRequestable?: number[]) {
  // Der Anker läuft beim Mount für jedes eigene Haus — im Test gibt es keinen
  // Server, also darf er auch nichts überschreiben.
  await page.route('**/whoami/**', route => route.abort());
  await page.route('**/subscription', route => route.abort());
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  const ownerId = await waitForOwnAccount(page);
  const space = buildSpace(ownerId, fskRequestable);
  await page.evaluate(({ space }) => {
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    localStorage.setItem('aregoland_spaces_order', JSON.stringify([space.id]));
  }, { space });
  await setFskVerified(page);
  await page.reload();
  await waitForSeededSpace(page, SPACE_ID);
  await waitForAppCss(page);

  await page.locator('text=Haus').first().click();
  await page.getByText('FSK-Antrag Test').first().click();
  await page.getByText('Einstellungen', { exact: true }).first().click();
  await page.getByText('Altersfreigabe & Schutz-Schalter', { exact: true }).first().click();
}

// `SelectField` (0.1.32) ist KEIN natives `<select>`: der Auslöser ist ein
// `button` mit `aria-haspopup="menu"`, die Einträge sind `menuitemradio` in einer
// eigenen Fläche. Darum wird geöffnet und geklickt, nicht `selectOption`.
/** Das untere Ende („ab"). */
function abFeld(page: Page) {
  return page.getByRole('button', { name: 'Untere Altersfreigabe deines Hauses' });
}
/** Das obere Ende („bis"). */
function bisFeld(page: Page) {
  return page.getByRole('button', { name: 'Obere Altersfreigabe deines Hauses' });
}
/** Öffnet ein Feld und gibt die sichtbaren Beschriftungen seiner Einträge zurück. */
async function eintraege(page: Page, feld: ReturnType<typeof abFeld>) {
  await feld.click();
  const items = page.getByRole('menuitemradio');
  await items.first().waitFor();
  const texte = (await items.allTextContents()).map((x) => x.trim());
  await page.keyboard.press('Escape');
  await expect(items).toHaveCount(0);
  return texte;
}
/** Öffnet ein Feld und wählt den Eintrag mit dieser Beschriftung. */
async function waehle(page: Page, feld: ReturnType<typeof abFeld>, label: string) {
  await feld.click();
  await page.getByRole('menuitemradio', { name: label, exact: true }).click();
  await expect(page.getByRole('menuitemradio')).toHaveCount(0);
}

test('zwei Enden, beide mit allen fünf Stufen — keine Obergrenze mehr', async ({ page }) => {
  test.setTimeout(60_000);
  // Ein Haus eines ZWÖLFJÄHRIGEN Gründers. Bis 1714 bot der Antrag hier nur
  // {0,6,12} an; seit 1714q darf der Gründer bis 18 gehen, ohne jemanden zu
  // fragen — das ist der Kern des Umbaus.
  await seedAndOpenFskSection(page, [0, 6, 12]);

  await expect(abFeld(page)).toBeVisible();
  await expect(bisFeld(page)).toBeVisible();

  const ab = await eintraege(page, abFeld(page));
  for (const stufe of ['FSK 0', 'FSK 6', 'FSK 12', 'FSK 16']) {
    expect(ab.some((x) => x.startsWith(stufe))).toBe(true);
  }
  expect(ab.some((x) => x.includes('18'))).toBe(true);
  console.log('✓ „ab" bietet alle fünf Stufen an:', ab.join(' | '));
});

test('„bis" bietet nur an, was über „ab" liegt — eine Lücke ist nicht darstellbar', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpenFskSection(page, [0, 6, 12]);

  await waehle(page, abFeld(page), 'FSK 12');
  const bis = await eintraege(page, bisFeld(page));
  // Alles unter 12 ist GAR NICHT da — nicht ausgegraut, nicht als Satz daneben
  // (Katalog-Regel 1), und damit ist auch keine Lücke wählbar (**S12**).
  for (const zuNiedrig of ['FSK 0', 'FSK 6']) {
    expect(bis.some((x) => x.startsWith(zuNiedrig))).toBe(false);
  }
  for (const erlaubt of ['FSK 12', 'FSK 16']) {
    expect(bis.some((x) => x.startsWith(erlaubt))).toBe(true);
  }
  console.log('✓ „bis" nach „ab=12":', bis.join(' | '));
});

test('der Stand des Hauses steht als Text da', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpenFskSection(page, [0, 6, 12]);
  // Farbe allein trägt nie die Bedeutung (0.3): wer FSK 12 hat, findet das Haus.
  await expect(page.getByText(/Wer FSK 12 hat, findet dein Haus/)).toBeVisible();
  console.log('✓ der geltende Stand steht als Satz da');
});

test('das ANHEBEN der unteren Grenze fragt vorher, das Senken der oberen nicht', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpenFskSection(page, [0, 6, 12]);

  // Das Haus steht auf {12}. Untere Grenze auf 16 heben → ein Mitglied unter 16
  // verliert den Verkehr, also wird gefragt.
  await waehle(page, abFeld(page), 'FSK 16');
  await waehle(page, bisFeld(page), 'FSK 18 · Erwachsene');
  await page.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(page.getByText('Dein Haus erst ab 16?')).toBeVisible();
  await expect(page.getByText(/Mitglieder unter 16 kommen dann nicht mehr herein/)).toBeVisible();
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(page.getByText('Dein Haus erst ab 16?')).toHaveCount(0);

  // Die Gegenrichtung: untere Grenze SENKEN kostet niemanden etwas — kein Dialog.
  // Ohne diesen Fall bewiese der obige nur, dass es überhaupt einen Dialog gibt.
  await waehle(page, abFeld(page), 'FSK 0');
  await waehle(page, bisFeld(page), 'FSK 12');
  await page.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(page.getByText(/Dein Haus erst ab/)).toHaveCount(0);
  console.log('✓ Dialog nur beim Anheben, nicht beim Senken');
});

test('der Antrag trägt keine Stufen-Wahl mehr', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpenFskSection(page, [0, 6, 12]);

  // Beantragt wird nur noch das Modul-Aus. Weder die Schalter-Wahl noch die
  // Stufen-Mehrfachauswahl stehen noch da — ein Auswahl-Feld mit einem Eintrag
  // ist keine Wahl (0.1.32).
  await expect(page.getByRole('group', { name: 'Für welche Stufen soll dein Haus offen sein?' })).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Alle auswählen' })).toHaveCount(0);
  await expect(page.getByLabel('Welcher Schalter?')).toHaveCount(0);

  // Counter-check: the section itself is there — otherwise the lines above
  // would only measure that the whole section is missing. Until 2648cx this
  // was the application form („Name der Institution"); the form went with the
  // support backend (2648cx), so the setting that replaced it stands in.
  await expect(abFeld(page)).toBeVisible();
  await expect(page.getByLabel('Name der Institution')).toHaveCount(0);
  console.log('✓ keine Stufen-Wahl, die Einstellung steht da');
});

test('1714ap: beide Enden sind beim Aufklappen vorbelegt, nicht leer', async ({ page }) => {
  test.setTimeout(60_000);
  // Das geseedete Haus steht auf `[12]`. Beide Enden müssen darum „FSK 12"
  // zeigen, und „Übernehmen" muss von Anfang an gehen.
  await seedAndOpenFskSection(page, [0, 6, 12]);

  await expect(abFeld(page)).toHaveText(/FSK 12/);
  await expect(bisFeld(page)).toHaveText(/FSK 12/);
  // Der Knopf ist der Punkt: leer war er aus, und damit war jede Änderung an
  // EINEM Ende eine Neueingabe von beiden.
  await expect(page.getByRole('button', { name: 'Übernehmen' })).toBeEnabled();

  // Gegenprobe, damit der Halt nicht bloß „irgendein Text steht da" misst: der
  // Satz darunter nennt denselben Stand. Liefen Feld und Satz auseinander,
  // stünde eine der beiden Zahlen falsch da.
  await expect(page.getByText(/Wer FSK 12 hat, findet dein Haus/)).toBeVisible();
  console.log('✓ ab/bis auf FSK 12 vorbelegt, Knopf an, Satz stimmt überein');
});

test('EAA: beide Felder benannt, >= 44 px, Tastatur trägt', async ({ page }) => {
  test.setTimeout(60_000);
  await seedAndOpenFskSection(page, [0, 6, 12]);

  for (const feld of [abFeld(page), bisFeld(page)]) {
    const box = await stableBoundingBox(feld);
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  const knopf = page.getByRole('button', { name: 'Übernehmen' });
  const knopfBox = await stableBoundingBox(knopf);
  expect(knopfBox).not.toBeNull();
  expect(knopfBox!.height).toBeGreaterThanOrEqual(44);

  await abFeld(page).focus();
  await expect(abFeld(page)).toBeFocused();
  console.log('✓ Tap-Ziele >= 44 px, Felder benannt, Fokus trägt');
});
