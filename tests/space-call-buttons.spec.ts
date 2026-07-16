/**
 * Knöpfe im Kanal-Kopf des Hauses (SpacesScreen) — alle vier, nicht nur die
 * Anruf-Knöpfe: Zurück, Sprachanruf, Videoanruf, Rollen-Übersicht.
 *
 * Klagt die EAA-Punkte an der Stelle ein, an der sie gerissen waren:
 *  - Touch-Ziel >= 44 px (WCAG 2.5.5) — die Anruf-Knöpfe sassen auf `p-2` +
 *    18-px-Symbol = 34 px, der Zurück-Knopf auf `p-1.5` = 30 px, der
 *    Schild-Knopf auf 34 px.
 *  - Zugänglicher Name je Knopf — Anruf- und Schild-Knopf trugen nur `title`,
 *    die Symbole sind `aria-hidden` → kein Name. Bei den Anruf-Knöpfen stand
 *    in beiden `title` derselbe Text („Anruf starten"), für einen Screenreader
 *    also nicht unterscheidbar. Darum auch die Prüfung, dass alle Namen im
 *    Kopf verschieden sind.
 *  - Sichtbarer Fokus-Ring beim Tabben (WCAG 2.4.7) — fehlte am Schild-Knopf.
 *  - `aria-expanded` am Schild-Knopf: er klappt die Rollen-Übersicht auf/zu,
 *    sagte den Zustand aber nicht an (WCAG 4.1.2).
 *
 * Der Kopf hängt im Reiter „Chats" eines geöffneten Hauses; die Anruf-Knöpfe
 * darin nur solange `callsAllowed` (kein gesperrtes Kind) und `spaceCallState
 * === "idle"`. Seed-Vorlage: `role-member-manage.spec.ts`, Mess- und
 * Kontroll-Muster: `call-overlay-ui.spec.ts`.
 *
 * Gegenprobe (jeder Punkt einzeln gebrochen, Rest heil, jedes Mal rot,
 * zurückgebaut jedes Mal wieder grün):
 *  - Am Zurück-Knopf `size="icon"` → `className="p-1.5 w-auto h-auto"`:
 *    „Touch-Ziele unter 44 px" → ["Zurück 30x30"]. Der Punkt, an dem der
 *    geweitete Selektor hängt: an der Anruf-Gruppe allein lief dieser Bruch
 *    still durch, weil der Zurück-Knopf gar nicht gemessen wurde.
 *  - Am Schild-Knopf `aria-label` entfernt: „Knöpfe ohne zugänglichen Namen"
 *    → ["44x44"] (die Größe stimmt, der Name fehlt).
 *  - Am Schild-Knopf `focus-visible:ring-0`: „Knöpfe ohne sichtbaren
 *    Fokus-Ring".
 *  - Am Schild-Knopf `tabIndex={-1}`: „nicht alle Knöpfe im Kopf per Tab
 *    erreicht".
 *  - Am Schild-Knopf `aria-expanded` entfernt: „Schild-Knopf sagt den
 *    Auf-/Zu-Zustand nicht an".
 */

import { test, expect, type Page } from '@playwright/test';

const SPACE_ID = `test-space-callbtn-${Date.now()}`;
const SPACE_NAME = 'Anruf-Knöpfe Test';
const CHANNEL_NAME = 'Global';
const MIN_TOUCH_PX = 44;
const MAX_TAB_STOPS = 40;
/** Alle Knöpfe im Kanal-Kopf, nicht nur die Anruf-Gruppe darin. */
const HEADER_BUTTONS = '[data-testid="space-channel-header"] button';
/** Zurück + Sprachanruf + Videoanruf + Rollen-Übersicht. */
const HEADER_BUTTON_COUNT = 4;
const SHIELD_LABEL = 'Rollen-Zugriff anzeigen';
const ROLE_PANEL_TEXT = 'Wer hat Zugriff auf diesen Kanal?';

function buildSpace(ownerId: string) {
  const now = new Date().toISOString();
  return {
    id: SPACE_ID,
    name: SPACE_NAME,
    description: 'Test',
    template: 'school',
    color: 'from-blue-600 via-purple-600 to-indigo-700',
    identityRule: 'real_name',
    founderId: ownerId,
    createdAt: now,
    visibility: 'private',
    fsk: 18,
    members: [
      { deviceId: ownerId, displayName: 'Aras', role: 'founder', roles: ['founder'], joinedAt: now },
    ],
    posts: [],
    channels: [{
      id: `ch-global-${SPACE_ID}`, spaceId: SPACE_ID, name: CHANNEL_NAME, isGlobal: true,
      readRoles: ['founder', 'admin', 'guest'], writeRoles: ['founder', 'admin'],
      public: true, createdAt: now, unreadCount: 0,
    }],
    rooms: [],
    customRoles: [],
    tags: [],
    features: {
      channels: true, rooms: true, tasks: true, events: true, news: true, timetable: true,
      absence: true, customRoles: true, fsk: true, publicVisibility: true, identityRule: true,
    },
  };
}

async function setFskVerified(page: Page) {
  await page.evaluate(() => {
    const fsk = { level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' };
    localStorage.setItem('aregoland_fsk', JSON.stringify(fsk));
    window.dispatchEvent(new CustomEvent('aregoland-fsk-updated', { detail: fsk }));
  });
}

/** Haus seeden, öffnen, Reiter „Chats", Kanal aufmachen — dort sitzt der Kopf. */
async function openChannelHeader(page: Page) {
  await page.route('**/whoami/**', route => route.abort());
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  // Auf die still erzeugte Identität WARTEN, nicht schlafen: der Boot läuft
  // seit dem Speicher-Umbau asynchron (Rückholung vor dynamischem App-Chunk,
  // src/main.tsx), unter Gate-Last/kaltem Vite dauert er länger als jeder
  // feste Schlaf. Wer VOR der Identität seedet und neu lädt, dem überschreibt
  // der zweite Boot per createIdentity→initFsk das geseedete FSK — und das
  // Onboarding fängt dann jeden Klick ab.
  await page.waitForFunction(() => !!localStorage.getItem('aregoland_identity'), undefined, { timeout: 20_000 });
  await page.waitForTimeout(1500);
  const verstanden = page.locator('text=Verstanden').first();
  if (await verstanden.isVisible({ timeout: 3000 }).catch(() => false)) await verstanden.click();
  await page.waitForTimeout(500);

  const ownerId = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId);
  const space = buildSpace(ownerId);
  await page.evaluate(({ space }) => {
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    localStorage.setItem('aregoland_spaces_order', JSON.stringify([space.id]));
  }, { space });
  await setFskVerified(page);
  await page.reload();
  await page.waitForTimeout(1500);
  const verstanden2 = page.locator('text=Verstanden').first();
  if (await verstanden2.isVisible({ timeout: 2000 }).catch(() => false)) await verstanden2.click();
  await setFskVerified(page);
  await page.waitForTimeout(500);

  await page.locator('text=Haus').first().click();
  await page.waitForTimeout(800);
  await page.getByText(SPACE_NAME).first().click();
  await page.waitForTimeout(800);
  await page.getByText('Chats', { exact: true }).first().click();
  await page.waitForTimeout(600);
  await page.getByText(CHANNEL_NAME, { exact: true }).first().click();
  await page.waitForTimeout(600);

  // Kontrolle vor jeder Messung: ohne den Kopf misst der Test nichts und
  // „alle Knöpfe in Ordnung" wäre trivial erfüllt. Die Anruf-Gruppe extra,
  // weil sie an `callsAllowed` + `spaceCallState === "idle"` hängt: fiele sie
  // weg, stünden nur noch zwei Knöpfe im Kopf und die Messung liefe still an
  // den Anruf-Knöpfen vorbei.
  await expect(
    page.getByTestId('space-channel-header'),
    'Kanal-Kopf kam nicht hoch',
  ).toBeVisible({ timeout: 10_000 });
  await expect(
    page.getByTestId('space-call-actions'),
    'Anruf-Knöpfe fehlen im Kanal-Kopf',
  ).toBeVisible({ timeout: 10_000 });
}

test('Knöpfe im Kanal-Kopf: aria-label und Touch-Ziel ab 44 px', async ({ page }) => {
  test.setTimeout(60_000);
  await openChannelHeader(page);

  const buttons = await page.evaluate(({ min, sel }) => {
    const found = Array.from(
      document.querySelectorAll<HTMLElement>(sel),
    ).map((b) => {
      const r = b.getBoundingClientRect();
      return {
        label: b.getAttribute('aria-label') || (b.textContent || '').trim(),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    });
    return {
      count: found.length,
      labels: found.map((b) => b.label),
      unlabelled: found.filter((b) => !b.label).map((b) => `${b.w}x${b.h}`),
      tooSmall: found
        .filter((b) => b.w < min || b.h < min)
        .map((b) => `${b.label} ${b.w}x${b.h}`),
    };
  }, { min: MIN_TOUCH_PX, sel: HEADER_BUTTONS });

  // Kontrolle: ohne Untergrenze wären „alle beschriftet" und „alle groß genug"
  // auf einem leeren Container trivial erfüllt — der Test könnte nicht mehr
  // durchfallen.
  expect(buttons.count, 'Zu wenige Knöpfe — Kopf nicht gemessen')
    .toBeGreaterThanOrEqual(HEADER_BUTTON_COUNT);
  // „Zugänglicher Name", nicht „aria-label": sichtbarer Text zählt genauso. Für
  // diese reinen Icon-Knöpfe (Symbole sind `aria-hidden`) läuft es auf das
  // aria-label hinaus, aber der Test bliebe richtig, wenn hier je Text stünde.
  expect(buttons.unlabelled, 'Knöpfe ohne zugänglichen Namen').toEqual([]);
  expect(buttons.tooSmall, `Touch-Ziele unter ${MIN_TOUCH_PX} px`).toEqual([]);

  // Die Knöpfe im Kopf müssen unterscheidbar heißen — Audio und Video trugen
  // vorher denselben `title` („Anruf starten"), was ein Screenreader nicht
  // trennen kann. Gilt für den ganzen Kopf: vier gleich klingende Symbol-
  // Knöpfe nebeneinander sind ohne Blick auf den Schirm nicht bedienbar.
  expect(new Set(buttons.labels).size, `Knöpfe klingen gleich: ${buttons.labels.join(' / ')}`)
    .toBe(buttons.labels.length);
});

test('Schild-Knopf im Kanal-Kopf: sagt den Auf-/Zu-Zustand an', async ({ page }) => {
  test.setTimeout(60_000);
  await openChannelHeader(page);

  // Über den zugänglichen Namen gegriffen, nicht über ein Test-Attribut: genau
  // so findet ein Screenreader den Knopf. Fehlt der Name, ist der Knopf hier
  // schon nicht auffindbar — dann ist der Test rot, bevor er `aria-expanded`
  // überhaupt liest, und das ist richtig so.
  const shield = page.getByTestId('space-channel-header')
    .getByRole('button', { name: SHIELD_LABEL });
  await expect(shield, 'Schild-Knopf nicht über seinen Namen auffindbar').toBeVisible();

  const panel = page.getByText(ROLE_PANEL_TEXT);

  // Zu: Zustand angesagt UND Übersicht wirklich zu. Beides zusammen — ein
  // `aria-expanded`, das nicht zum sichtbaren Zustand passt, ist schlimmer als
  // keins, darum wird gegen die Übersicht selbst geprüft, nicht nur gegen das
  // Attribut.
  await expect(shield, 'Schild-Knopf sagt den Auf-/Zu-Zustand nicht an')
    .toHaveAttribute('aria-expanded', 'false');
  await expect(panel, 'Rollen-Übersicht steht offen, bevor geklickt wurde').toBeHidden();

  await shield.click();
  await expect(panel, 'Rollen-Übersicht kam nach dem Klick nicht hoch').toBeVisible();
  await expect(shield, 'Schild-Knopf meldet „zu", obwohl die Übersicht offen ist')
    .toHaveAttribute('aria-expanded', 'true');

  await shield.click();
  await expect(panel, 'Rollen-Übersicht ging nach dem zweiten Klick nicht zu').toBeHidden();
  await expect(shield, 'Schild-Knopf meldet „offen", obwohl die Übersicht zu ist')
    .toHaveAttribute('aria-expanded', 'false');
});

test('Knöpfe im Kanal-Kopf: sichtbarer Fokus-Ring', async ({ page }) => {
  test.setTimeout(60_000);
  await openChannelHeader(page);

  // Übergänge stilllegen, bevor irgendein Bild entsteht: die Knöpfe tragen
  // `transition-colors`, also blendet eine Hover-Tönung nach dem Wegfahren der
  // Maus noch aus und läge im Ruhebild — der Vergleich unten schlüge dann auf
  // eine Farbe an statt auf den Ring. Eigenes Style-Tag statt
  // reduced-motion-Emulation, damit dieser Test nicht an den Klemm-Regeln aus
  // theme.css hängt (Verfahren aus `eaa-basics.spec.ts`).
  await page.addStyleTag({
    content: '*, *::before, *::after { transition-duration: 0s !important; }',
  });

  // Echt durchtabben statt `el.focus()` aus dem Skript: der Ring hängt an
  // `:focus-visible`, und das matcht nur, wenn der Browser die Eingabe als
  // Tastatur-Bedienung führt — programmatischer Fokus malt keinen Ring, der
  // Test wäre falsch-rot. Nebenbei prüft das mit, dass die Knöpfe per Tab
  // überhaupt erreichbar sind.
  //
  // Gemessen wird auf den Pixeln, nicht am berechneten Stil: „sichtbar" ist
  // genau das, was WCAG 2.4.7 verlangt, und der Vergleich hält unabhängig
  // davon, womit der Ring gemalt wird (outline, box-shadow, oklch-Farben …).
  // Ein Stil-Vergleich wäre hier zweimal blind — er zählt schon einen
  // `ring-0`-Schatten ohne Breite als Unterschied, und der Browser-Standard-
  // Ring sähe genauso aus wie ein selbst gesetzter.
  // Ruhebild je Knopf, bevor der Fokus im Kopf ankommt. Danach wandert der
  // Fokus per Tab von selbst weiter — kein `blur()`/`focus()` aus dem Skript,
  // das den Tastatur-Modus wieder verwerfen könnte.
  await page.mouse.move(0, 0); // Hover-Tönung aus dem Bild halten
  const buttons = page.locator(HEADER_BUTTONS);
  const count = await buttons.count();
  const clips: { x: number; y: number; width: number; height: number }[] = [];
  const atRest: Buffer[] = [];
  for (let i = 0; i < count; i++) {
    const box = (await buttons.nth(i).boundingBox())!;
    // Rand mitnehmen: der Ring liegt außerhalb der Knopf-Fläche.
    clips.push({ x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 });
    atRest.push(await page.screenshot({ clip: clips[i] }));
  }

  const withoutRing: string[] = [];
  // Erreichte Knöpfe als Menge führen, nicht als Zähler: die Tab-Kette dieser
  // Ansicht ist endlich und läuft im Kreis, also träfe eine zweite Runde
  // denselben Knopf erneut. Ein Zähler stünde dann auf „alle gemessen",
  // während ein per Tastatur unerreichbarer Knopf (z. B. `tabIndex={-1}`)
  // nie geprüft wurde.
  const seen = new Set<number>();

  for (let i = 0; i < MAX_TAB_STOPS && seen.size < count; i++) {
    await page.keyboard.press('Tab');

    const hit = await page.evaluate((sel) => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const list = Array.from(document.querySelectorAll<HTMLElement>(sel));
      const idx = list.indexOf(el);
      if (idx < 0) return null;
      return { idx, label: el.getAttribute('aria-label') || '(ohne Namen)' };
    }, HEADER_BUTTONS);
    if (!hit || seen.has(hit.idx)) continue;
    seen.add(hit.idx);

    const focused = await page.screenshot({ clip: clips[hit.idx] });
    // Ein Fokus-Ring ist per Definition ein Unterschied zum unfokussierten
    // Zustand — ein dauerhafter Rahmen zeigt keinen Fokus an.
    if (focused.equals(atRest[hit.idx])) withoutRing.push(hit.label);
  }

  // Kontrolle: ohne sie wäre „keiner ohne Ring" auf einer leeren Liste trivial
  // erfüllt — der Test könnte nicht mehr durchfallen. Zugleich die Zusicherung,
  // dass jeder Knopf per Tab erreichbar ist (WCAG 2.1.1).
  expect(count, 'Zu wenige Knöpfe im Kopf').toBeGreaterThanOrEqual(HEADER_BUTTON_COUNT);
  expect(
    [...seen].sort((a, b) => a - b),
    'nicht alle Knöpfe im Kopf per Tab erreicht',
  ).toEqual([...Array(count).keys()]);
  expect(withoutRing, 'Knöpfe ohne sichtbaren Fokus-Ring').toEqual([]);
});
