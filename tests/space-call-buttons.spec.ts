/**
 * Kanal-Kopf im Haus (SpacesScreen) — seit 819 der geteilte `AppHeader`, KEIN
 * selbstgebauter zweiter Kopf mehr (0.1.1 Ausnahme 4, „wie ein normaler Chat").
 *
 * Vorgeschichte: Der offene Kanal trug einen eigenen zweiten Kopf unter dem
 * App-Kopf — zwei Köpfe übereinander, und der Kanalname wurde von vier eigenen
 * Knöpfen (Zurück, Sprachanruf, Videoanruf, Rollen-Übersicht) auf 24 px am
 * schmalen Handy zusammengedrückt. Jetzt IST der App-Kopf der Kanal-Kopf: EIN
 * Kopf, Zurück führt in die Kanal-Liste, in der Mitte der Kanal-Name, rechts die
 * Anruf-Knöpfe sichtbar (wie im Menschen-Chat), die Rollen-Übersicht im
 * Profil-Menü.
 *
 * Dieser Test klagt genau das ein:
 *  - Der alte selbstgebaute Kopf (`data-testid="space-channel-header"`) ist WEG.
 *  - Alle Knöpfe im Kopf erben die AppHeader-EAA: Touch-Ziel ≥ 44 px (WCAG
 *    2.5.5), je ein zugänglicher Name, untereinander verschieden, per Tab
 *    erreichbar (WCAG 2.1.1), sichtbarer Fokus-Ring (WCAG 2.4.7).
 *  - Die Anruf-Knöpfe (Sprach + Video) stehen sichtbar im Kopf, solange
 *    `callsAllowed && spaceCallState === "idle"`.
 *  - Die Rollen-Übersicht ist über das Profil-Menü erreichbar und klappt
 *    das Transparenz-Panel auf/zu.
 *
 * Gegenprobe (jeder Punkt einzeln gebrochen, Rest heil, jedes Mal rot,
 * zurückgebaut jedes Mal wieder grün):
 *  - Den alten Kanal-Kopf-Container wieder rendern → „Alter selbstgebauter
 *    Kanal-Kopf ist noch da" (die 819-Zusicherung).
 *  - `callActions` am Kanal-Kopf weglassen → „Anruf-Knöpfe fehlen im Kanal-Kopf".
 *  - Die Rollen-Übersicht wieder als eigenen Kopf-Knopf statt als Menü-Eintrag →
 *    „Rollen-Zugriff nicht im Profil-Menü".
 *  - Am Zurück-Knopf `size="icon"` → `p-1.5 w-auto h-auto` → „Touch-Ziele unter
 *    44 px". Am Video-Knopf `aria-label` entfernt → „Knöpfe ohne zugänglichen
 *    Namen". Sprach- und Video-Knopf denselben Namen geben → „Knöpfe klingen
 *    gleich". `focus-visible:ring-0` an einem Kopf-Knopf → „Knöpfe ohne
 *    sichtbaren Fokus-Ring". `tabIndex={-1}` → „nicht alle Knöpfe im Kopf per
 *    Tab erreicht".
 *
 * Der Fokus-Ring wird auf PIXELN geprüft (Ruhebild gegen Bild im Fokus), nicht
 * am berechneten Stil: `ring-0` malt einen box-shadow mit Breite 0, den ein
 * Stil-Vergleich als „hat Ring" durchwinkt. Wer die Spec anfasst: das muss so
 * bleiben, sonst prüft der Fokus-Teil nichts.
 */

import { test, expect, type Page } from '@playwright/test';

const SPACE_ID = `test-space-callbtn-${Date.now()}`;
const SPACE_NAME = 'Anruf-Knöpfe Test';
const CHANNEL_NAME = 'Global';
const MIN_TOUCH_PX = 44;
const MAX_TAB_STOPS = 40;
/** Alle Knöpfe im Kanal-Kopf = der geteilte AppHeader (`<header>`). */
const HEADER_BUTTONS = 'header button';
/** Zurück + Videoanruf + Sprachanruf + Profil-Avatar (878: kein Drei-Punkte-Knopf mehr). */
const HEADER_BUTTON_COUNT = 4;
/** Menü-Eintrag der Rollen-Übersicht (`spaces.channelRoleInfo`). */
const SHIELD_LABEL = 'Rollen-Zugriff anzeigen';
/** Das EINE Kopf-Menü am Profil-Avatar (`common.menu`). */
const MENU_LABEL = 'Menü';
const AUDIO_LABEL = 'Sprachanruf starten';
const VIDEO_LABEL = 'Videoanruf starten';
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

  // Kontrolle vor jeder Messung: der Kanal ist offen, wenn der App-Kopf den
  // Kanal-Namen trägt (819 — er IST jetzt der Kanal-Kopf). Genau EIN <header>
  // ist in dieser Ansicht montiert, damit `header button` eindeutig misst.
  await expect(page.locator('header'), 'mehr als ein Kopf montiert — Messung nicht eindeutig')
    .toHaveCount(1);
  await expect(page.locator('header').getByText(CHANNEL_NAME, { exact: false }), 'Kanal-Kopf kam nicht hoch')
    .toBeVisible({ timeout: 10_000 });
  // Der alte selbstgebaute zweite Kopf ist WEG (die 819-Zusicherung).
  await expect(page.getByTestId('space-channel-header'), 'Alter selbstgebauter Kanal-Kopf ist noch da')
    .toHaveCount(0);
  // Anruf-Knöpfe sichtbar (`callsAllowed && spaceCallState === "idle"`). Extra,
  // weil sie an diese Bedingung hängen: fielen sie weg, liefe die Knopf-Messung
  // still an den Anruf-Knöpfen vorbei.
  await expect(page.getByRole('button', { name: VIDEO_LABEL }), 'Anruf-Knöpfe fehlen im Kanal-Kopf')
    .toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: AUDIO_LABEL }), 'Anruf-Knöpfe fehlen im Kanal-Kopf')
    .toBeVisible();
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

  // Die Knöpfe im Kopf müssen unterscheidbar heißen — Sprach- und Video-Anruf
  // trugen früher (im alten Kopf) denselben Text, was ein Screenreader nicht
  // trennen kann. Gilt für den ganzen Kopf: gleich klingende Symbol-Knöpfe
  // nebeneinander sind ohne Blick auf den Schirm nicht bedienbar.
  expect(new Set(buttons.labels).size, `Knöpfe klingen gleich: ${buttons.labels.join(' / ')}`)
    .toBe(buttons.labels.length);
});

test('Rollen-Übersicht im Kanal-Kopf: über das Profil-Menü, klappt das Panel', async ({ page }) => {
  test.setTimeout(60_000);
  await openChannelHeader(page);

  const panel = page.getByText(ROLE_PANEL_TEXT);
  // Zu, bevor das Menü benutzt wurde.
  await expect(panel, 'Rollen-Übersicht steht offen, bevor das Menü benutzt wurde').toBeHidden();

  // Die Rollen-Übersicht sitzt seit 878 in der unteren Gruppe des EINEN
  // Profil-Menüs (kein eigener Kopf-Knopf, kein zweites Kopf-Menü). Über den
  // zugänglichen Namen gegriffen — genau so findet ein Screenreader den Eintrag.
  await page.getByRole('button', { name: MENU_LABEL }).click();
  const item = page.getByRole('menuitem', { name: SHIELD_LABEL });
  await expect(item, 'Rollen-Zugriff nicht im Profil-Menü').toBeVisible();
  await item.click();
  await expect(panel, 'Rollen-Übersicht kam nach dem Klick nicht hoch').toBeVisible();

  // Wieder über das Menü zu — beides zusammen nagelt fest, dass der Eintrag den
  // Zustand wirklich umschaltet (nicht nur einmalig öffnet).
  await page.getByRole('button', { name: MENU_LABEL }).click();
  await page.getByRole('menuitem', { name: SHIELD_LABEL }).click();
  await expect(panel, 'Rollen-Übersicht ging nach dem zweiten Mal nicht zu').toBeHidden();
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
