/**
 * Aufgabe 787a — Anruf-Knöpfe im Kanal-Kopf des Hauses (SpacesScreen).
 *
 * Klagt die EAA-Punkte an der Stelle ein, an der sie gerissen waren:
 *  - Touch-Ziel >= 44 px (WCAG 2.5.5) — vorher `p-2` + 18-px-Symbol = 34 px.
 *  - `aria-label` je Knopf — vorher nur `title`, für beide Knöpfe derselbe
 *    Text („Anruf starten"), Symbole `aria-hidden` → kein zugänglicher Name
 *    und Audio/Video für einen Screenreader nicht unterscheidbar. Darum auch
 *    die Prüfung, dass die beiden Namen verschieden sind.
 *  - Sichtbarer Fokus-Ring beim Tabben (WCAG 2.4.7).
 *
 * Die Knöpfe hängen im Reiter „Chats" eines geöffneten Hauses, im Kopf eines
 * geöffneten Kanals, und nur solange `callsAllowed` (kein gesperrtes Kind) und
 * `spaceCallState === "idle"`. Seed-Vorlage: `role-member-manage.spec.ts`,
 * Mess- und Kontroll-Muster: `call-overlay-ui.spec.ts`.
 *
 * Gegenprobe (jeder Punkt einzeln gebrochen, Rest heil):
 *  - `size="icon"` → `className="p-2 w-auto h-auto"`: rot, „Touch-Ziele unter
 *    44 px — Sprachanruf starten 34x44".
 *  - `aria-label` entfernt: rot, „Knöpfe ohne aria-label — 44x44".
 *  - `className="focus-visible:ring-0"`: rot, „Knöpfe ohne sichtbaren
 *    Fokus-Ring". Zurückgebaut jeweils wieder grün.
 */

import { test, expect, type Page } from '@playwright/test';

const SPACE_ID = `test-space-callbtn-${Date.now()}`;
const SPACE_NAME = 'Anruf-Knöpfe Test';
const CHANNEL_NAME = 'Global';
const MIN_TOUCH_PX = 44;
const MAX_TAB_STOPS = 40;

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
  // „alle Knöpfe in Ordnung" wäre trivial erfüllt.
  await expect(
    page.getByTestId('space-call-actions'),
    'Kanal-Kopf mit Anruf-Knöpfen kam nicht hoch',
  ).toBeVisible({ timeout: 10_000 });
}

test('Anruf-Knöpfe im Kanal-Kopf: aria-label und Touch-Ziel ab 44 px', async ({ page }) => {
  test.setTimeout(60_000);
  await openChannelHeader(page);

  const buttons = await page.evaluate((min) => {
    const found = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="space-call-actions"] button'),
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
  }, MIN_TOUCH_PX);

  // Kontrolle: ohne Untergrenze wären „alle beschriftet" und „alle groß genug"
  // auf einem leeren Container trivial erfüllt — der Test könnte nicht mehr
  // durchfallen.
  expect(buttons.count, 'Zu wenige Knöpfe — Kopf nicht gemessen').toBeGreaterThanOrEqual(2);
  // „Zugänglicher Name", nicht „aria-label": sichtbarer Text zählt genauso. Für
  // diese reinen Icon-Knöpfe (Symbole sind `aria-hidden`) läuft es auf das
  // aria-label hinaus, aber der Test bliebe richtig, wenn hier je Text stünde.
  expect(buttons.unlabelled, 'Knöpfe ohne zugänglichen Namen').toEqual([]);
  expect(buttons.tooSmall, `Touch-Ziele unter ${MIN_TOUCH_PX} px`).toEqual([]);

  // Audio und Video müssen unterscheidbar heißen — vorher trugen beide
  // denselben `title` („Anruf starten"), was ein Screenreader nicht trennen kann.
  expect(new Set(buttons.labels).size, `Knöpfe klingen gleich: ${buttons.labels.join(' / ')}`)
    .toBe(buttons.labels.length);
});

test('Anruf-Knöpfe im Kanal-Kopf: sichtbarer Fokus-Ring', async ({ page }) => {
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
  const buttons = page.locator('[data-testid="space-call-actions"] button');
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

    const hit = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const list = Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="space-call-actions"] button'),
      );
      const idx = list.indexOf(el);
      if (idx < 0) return null;
      return { idx, label: el.getAttribute('aria-label') || '(ohne Namen)' };
    });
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
  expect(count, 'Zu wenige Knöpfe im Kopf').toBeGreaterThanOrEqual(2);
  expect(
    [...seen].sort(),
    'nicht alle Anruf-Knöpfe per Tab erreicht',
  ).toEqual([...Array(count).keys()]);
  expect(withoutRing, 'Knöpfe ohne sichtbaren Fokus-Ring').toEqual([]);
});
