import { test, expect, type Page } from '@playwright/test';

/**
 * 3642by (card 0.134.5, CEO 3642bz): the core's cards module — the cards the
 * first screen does not need — loads right after the first paint.
 *
 *   C1  after the start the module stands, nobody was told anything;
 *   C2  while the module cannot load (its .wasm refused), the person is told
 *       once and the module is not there; once it comes (a retry, or at once
 *       on „online"), it stands and the notice goes.
 *   C3  (3729, card 8 the first card in it) a tap on the Entdecken tile while
 *       the module is missing shows the screen's loading state — no
 *       „Entdecken" heading, no empty list; once the module comes, Entdecken
 *       opens.
 *   C4  (3723, card 0's reports and support in it, 3642bz) Hilfe waits the
 *       same way: while the module is missing, „Hilfe" from the menu shows
 *       the loading state — no help page, no error screen; once the module
 *       comes, Hilfe opens.
 *   C5  card 5 (Day, its occurrence model — recurrence, series, day spans,
 *       3642r): the Alltag screen shows its loading state, none of its
 *       appointments, while the module is missing — and today's appointment
 *       once it comes.
 *   C7  card 7 (World, 3642t): the world screen shows its loading state, none
 *       of its filters, while the module is missing — and its filter once it comes.
 *   C7b card 7's link safety (3642t second part): while the module is missing
 *       the switch reads off and no address counts as listed (nothing is
 *       checked, as before the lists were loaded) — never a wrong „listed";
 *       a download asked for meanwhile waits for the module and then checks.
 *   C10 card 10 (Cloud, 3642w): the cloud screen shows its loading state, none
 *       of its folders, while the module is missing; once it comes, the
 *       folders show.
 *   C11 (3749, card 11 Circle, 3642x) while the module cannot load, the
 *       Kreis tile shows no unread number and the Kreis screen shows its
 *       loading state — never content, never a wrong number; once the
 *       module stands, both are there.
 *   C11b card 11's Pinnwand (3826, 3642x second part): while the module is
 *       missing, a group's move leaves its entries where they are and says
 *       so (0 moved) — nothing is lost or half moved; once the module comes,
 *       the move follows and the entries stand under the new group.
 *   C13 card 13 (3750, 3642z): the vault opened while the module is refused
 *       shows its loading state — no list, no empty vault, no entry — and
 *       the entries once the module stands.
 *   C2a (3642, card 2 part 2) card 2's identity is in the START module: with
 *       the cards module missing, the app starts on its first screen and the
 *       identity, its guardians and the main-device choice read — while card
 *       2's pairing part (cards module) is not there yet.
 */

const TOLD = 'Ein Teil der App lädt noch nicht';

async function openAt18(page: Page): Promise<void> {
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/identity/revocation-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }));
  await page.route('**/identity/suspension-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }));
  await page.goto('/');
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Karten Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
  });
}

const ready = (page: Page) => page.evaluate(async () => (await import('/src/app/lib/core/app-core.ts')).cardsReady());

test('C1 the cards module stands after the start', async ({ page }) => {
  await openAt18(page);
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-discover"]', { state: 'visible' });
  await expect.poll(() => ready(page), { timeout: 20_000 }).toBe(true);
  await expect(page.getByText(TOLD)).toHaveCount(0);
});

test('C2 a cards module that does not load is said, waited for, and then used', async ({ page }) => {
  test.setTimeout(90_000);
  await openAt18(page);
  let refuse = true;
  await page.route('**/aregoland_cards_bg*.wasm*', (r) => (refuse ? r.abort() : r.continue()));
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-discover"]', { state: 'visible' });
  await expect(page.getByText(TOLD).first()).toBeVisible({ timeout: 20_000 });
  expect(await ready(page)).toBe(false);
  // The module comes (the retries are 2 s, 5 s, 15 s, … — or at once on „online").
  refuse = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => ready(page), { timeout: 30_000 }).toBe(true);
  await expect(page.getByText(TOLD)).toHaveCount(0, { timeout: 10_000 });
});

test('C3 Entdecken waits in its loading state for the cards module', async ({ page }) => {
  test.setTimeout(90_000);
  await openAt18(page);
  let refuse = true;
  await page.route('**/aregoland_cards_bg*.wasm*', (r) => (refuse ? r.abort() : r.continue()));
  await page.goto('/');
  await page.getByTestId('dashboard-tile-discover').click();
  const heading = page.getByRole('heading', { name: 'Entdecken', exact: true });
  // The screens' loading state (App's Suspense fallback).
  const loading = page.locator('div.min-h-dvh[aria-busy="true"]');
  await expect(loading).toBeVisible({ timeout: 10_000 });
  // Long enough for the screen chunk to have come, were it not waiting.
  await page.waitForTimeout(2_000);
  await expect(loading).toBeVisible();
  await expect(heading).toHaveCount(0);
  await expect(page.getByText('Alle Kategorien sind ausgeblendet.')).toHaveCount(0);
  await expect(page.getByText('Auf diesem Bildschirm ist ein Fehler aufgetreten.')).toHaveCount(0);
  expect(await ready(page)).toBe(false);
  refuse = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(heading).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Freundschaften')).toBeVisible();
});

test('C4 Hilfe waits in its loading state for the cards module', async ({ page }) => {
  test.setTimeout(90_000);
  await openAt18(page);
  let refuse = true;
  await page.route('**/aregoland_cards_bg*.wasm*', (r) => (refuse ? r.abort() : r.continue()));
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-discover"]', { state: 'visible' });
  await page.click('[data-app-menu="header"]');
  await page.getByText('Hilfe', { exact: true }).last().click();
  const help = page.getByText('Wie können wir helfen?');
  const loading = page.locator('div.min-h-dvh[aria-busy="true"]');
  await expect(loading).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(2_000);
  await expect(loading).toBeVisible();
  await expect(help).toHaveCount(0);
  await expect(page.getByText('Auf diesem Bildschirm ist ein Fehler aufgetreten.')).toHaveCount(0);
  expect(await ready(page)).toBe(false);
  refuse = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(help).toBeVisible({ timeout: 30_000 });
});

test('C7 while the cards module is missing, the world shows only its loading state', async ({ page }) => {
  test.setTimeout(90_000);
  await openAt18(page);
  // A filter of one's own: the world screen shows it once its card can be read.
  await page.evaluate(async () => {
    const { whenCards } = await import('/src/app/lib/core/app-core.ts');
    await whenCards();
    const { saveFilter } = await import('/src/app/lib/world-storage.ts');
    const saved = saveFilter({
      id: 'world-filter-3642t', kind: 'filter', name: 'Weltprobe', icon: 'Newspaper', tone: 'blue', source: 'ard-zdf',
      broadcasters: [], categories: [], shows: [], contentTypes: [], hideKeywords: [],
    });
    if (!saved) throw new Error('filter not saved');
  });
  let refuse = true;
  await page.route('**/aregoland_cards_bg*.wasm*', (r) => (refuse ? r.abort() : r.continue()));
  await page.goto('/');
  const tile = page.locator('[data-testid="dashboard-tile-world"]');
  await tile.waitFor({ state: 'visible' });
  await expect(page.getByText(TOLD).first()).toBeVisible({ timeout: 20_000 });
  expect(await ready(page)).toBe(false);
  // The world screen waits: its loading state, none of its content.
  await tile.click();
  await expect(page.locator('[aria-busy="true"]').first()).toBeVisible();
  await page.waitForTimeout(1_500);
  await expect(page.getByText('Weltprobe')).toHaveCount(0);
  await expect(page.locator('[data-testid="dashboard-tile-world"]')).toBeHidden();
  // The module comes: the world stands with its filter.
  refuse = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => ready(page), { timeout: 30_000 }).toBe(true);
  await expect(page.getByText('Weltprobe').first()).toBeVisible({ timeout: 20_000 });
});

test('C7b while the cards module is missing, link safety checks nothing; once it comes, it checks', async ({ page }) => {
  test.setTimeout(90_000);
  await openAt18(page);
  await page.route('**/lists/phishing-database', (r) => r.fulfill({ contentType: 'text/plain', body: '# Probe\nboese.example\n' }));
  await page.route('**/lists/urlhaus', (r) => r.fulfill({ contentType: 'text/plain', body: 'mal.example\n' }));
  // The switch stands on, as a device that switched it on keeps it.
  await page.evaluate(() => localStorage.setItem('aregoland_link_safety', '1'));
  let refuse = true;
  await page.route('**/aregoland_cards_bg*.wasm*', (r) => (refuse ? r.abort() : r.continue()));
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-world"]', { state: 'visible' });
  await expect(page.getByText(TOLD).first()).toBeVisible({ timeout: 20_000 });
  const probe = () => page.evaluate(async () => {
    const ls = await import('/src/app/lib/link-safety.ts');
    const lists = await import('/src/app/lib/link-safety-lists.ts');
    return { on: ls.isLinkSafetyEnabled(), loaded: lists.getLinkSafetyStatus().loaded, listed: lists.isLinkListed('https://boese.example/x') };
  });
  expect(await ready(page)).toBe(false);
  expect(await probe()).toEqual({ on: false, loaded: false, listed: false });
  // A download asked for now waits for the module.
  await page.evaluate(async () => {
    const lists = await import('/src/app/lib/link-safety-lists.ts');
    (window as unknown as { __dl: Promise<unknown> }).__dl = lists.downloadLinkSafetyLists();
  });
  await page.waitForTimeout(1_000);
  expect(await probe()).toEqual({ on: false, loaded: false, listed: false });
  refuse = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => ready(page), { timeout: 30_000 }).toBe(true);
  const result = await page.evaluate(async () => JSON.stringify(await (window as unknown as { __dl: Promise<unknown> }).__dl));
  expect(JSON.parse(result).failed).toEqual([]);
  expect(await probe()).toEqual({ on: true, loaded: true, listed: true });
});

test('C10 while the cards module is missing, the cloud shows only its loading state', async ({ page }) => {
  test.setTimeout(90_000);
  await openAt18(page);
  // A folder of one's own in the cloud index: the cloud screen lists it once its card can be read.
  await page.evaluate(async () => {
    const { whenCards } = await import('/src/app/lib/core/app-core.ts');
    await whenCards();
    const { saveAndBroadcastRecord } = await import('/src/app/lib/cloud-index-sync.ts');
    const saved = saveAndBroadcastRecord('folder', {
      id: 'folder-3642-c10', parentFolderId: null, name: 'Wolkenprobe', storageProvider: 'local',
      storageConfig: null, createdAt: Date.now(),
    } as never);
    if (!saved) throw new Error('folder not saved');
  });
  let refuse = true;
  await page.route('**/aregoland_cards_bg*.wasm*', (r) => (refuse ? r.abort() : r.continue()));
  await page.goto('/');
  const tile = page.locator('[data-testid="dashboard-tile-cloud"]');
  await tile.waitFor({ state: 'visible' });
  await expect(page.getByText(TOLD).first()).toBeVisible({ timeout: 20_000 });
  expect(await ready(page)).toBe(false);
  // The cloud screen waits: its loading state, none of its content — not even
  // once its code is there (fetched here, so the check does not race the chunk).
  await tile.click();
  await expect(page.locator('[aria-busy="true"]').first()).toBeVisible();
  await page.evaluate(async () => { await import('/src/app/components/CloudScreen.tsx'); });
  await page.waitForTimeout(1_500);
  await expect(page.getByText('Wolkenprobe')).toHaveCount(0);
  await expect(page.getByText('Hier landen bald alle deine Dateien')).toHaveCount(0);
  await expect(page.getByText('Deine Wolke')).toHaveCount(0);
  await expect(page.locator('[data-testid="dashboard-tile-cloud"]')).toBeHidden();
  // The module comes: the cloud stands with its folder.
  refuse = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => ready(page), { timeout: 30_000 }).toBe(true);
  await expect(page.getByText('Wolkenprobe').first()).toBeVisible({ timeout: 20_000 });
});

test('C11 while the cards module is missing, the Kreis shows no number and only its loading state', async ({ page }) => {
  test.setTimeout(90_000);
  await openAt18(page);
  // A group chat with three unread messages: the tile says 3 once the count can be made.
  await page.evaluate(async () => {
    const { savePersistedChat, incrementChatUnread } = await import('/src/app/lib/chats.ts');
    savePersistedChat({ id: 'group-3642x', name: 'Ladeprobe', avatarUrl: '', isGroup: true, lastMessage: 'Hallo', roomId: 'group-3642x', time: '10:00', sortKey: Date.now(), unreadCount: 0 });
    for (let i = 0; i < 3; i++) incrementChatUnread('group-3642x');
  });
  let refuse = true;
  await page.route('**/aregoland_cards_bg*.wasm*', (r) => (refuse ? r.abort() : r.continue()));
  await page.goto('/');
  const tile = page.locator('[data-testid="dashboard-tile-kreis"]');
  await tile.waitFor({ state: 'visible' });
  await expect(page.getByText(TOLD).first()).toBeVisible({ timeout: 20_000 });
  expect(await ready(page)).toBe(false);
  // No number at the tile while the count is not known.
  await expect(tile.getByLabel(/ungelesen/)).toHaveCount(0);
  await expect(tile).not.toContainText('3');
  // The Kreis screen waits: its loading state, none of its content.
  await tile.click();
  await expect(page.locator('[aria-busy="true"]').first()).toBeVisible();
  await page.waitForTimeout(1_500);
  await expect(page.getByText('Ladeprobe')).toHaveCount(0);
  // (React keeps the start page mounted but hidden under the Suspense fallback.)
  await expect(page.locator('[data-testid="dashboard-tile-kreis"]')).toBeHidden();
  // The module comes: the Kreis stands with its group, and back on the start page the tile says 3.
  refuse = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => ready(page), { timeout: 30_000 }).toBe(true);
  await expect(page.getByText('Ladeprobe').first()).toBeVisible({ timeout: 20_000 });
  // Back the way a person goes: a reload would reopen the Kreis itself (Support #91,
  // `ui-restore.ts` remembers the open screen), and the start page never came.
  await page.getByRole('button', { name: 'Zurück' }).first().click();
  await page.locator('[data-testid="dashboard-tile-kreis"]').waitFor({ state: 'visible' });
  await expect(page.locator('[data-testid="dashboard-tile-kreis"]').getByLabel('3 ungelesene Nachrichten')).toBeVisible({ timeout: 20_000 });
});

test('C11b while the cards module is missing, a Pinnwand move waits and then follows', async ({ page }) => {
  test.setTimeout(90_000);
  await openAt18(page);
  // Two own entries in a group's Pinnwand, written while the module stands.
  await page.evaluate(async () => {
    const { whenCards } = await import('/src/app/lib/core/app-core.ts');
    await whenCards();
    const pb = await import('/src/app/lib/pinboard.ts');
    const me = { deviceId: 'dev-3826', name: 'Karten Tester' } as never;
    if (!pb.addOwnPinboardEntry('group-3826-alt', { text: 'Erster Zettel' }, me)) throw new Error('entry 1 not stored');
    if (!pb.addOwnPinboardEntry('group-3826-alt', { text: 'Zweiter Zettel' }, me)) throw new Error('entry 2 not stored');
  });
  let refuse = true;
  await page.route('**/aregoland_cards_bg*.wasm*', (r) => (refuse ? r.abort() : r.continue()));
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await expect(page.getByText(TOLD).first()).toBeVisible({ timeout: 20_000 });
  expect(await ready(page)).toBe(false);
  // The move asked for now: nothing moved yet, the record untouched.
  const moved = await page.evaluate(async () => {
    const pb = await import('/src/app/lib/pinboard.ts');
    return pb.moveGroupPinboardLocal('group-3826-alt', 'group-3826-neu');
  });
  expect(moved).toBe(0);
  // The stored record as the platform holds it (no core needed to read it).
  const stored = () => page.evaluate(async () => {
    const { readLocalList } = await import('/src/app/lib/local-store.ts');
    const { PINBOARD_KEY } = await import('/src/app/lib/pinboard.ts');
    const list = readLocalList<{ groupId: string }>(PINBOARD_KEY);
    return { alt: list.filter((e) => e.groupId === 'group-3826-alt').length, neu: list.filter((e) => e.groupId === 'group-3826-neu').length };
  });
  expect(await stored()).toEqual({ alt: 2, neu: 0 });
  // The module comes: the move follows, both entries stand under the new group.
  refuse = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => ready(page), { timeout: 30_000 }).toBe(true);
  await expect.poll(stored, { timeout: 10_000 }).toEqual({ alt: 0, neu: 2 });
  const texts = await page.evaluate(async () => {
    const pb = await import('/src/app/lib/pinboard.ts');
    return pb.loadPinboardEntries('group-3826-neu').map((e) => e.text).sort();
  });
  expect(texts).toEqual(['Erster Zettel', 'Zweiter Zettel']);
});

test('C13 the vault waits for the cards module and never shows a wrong list', async ({ page }) => {
  test.setTimeout(90_000);
  await openAt18(page);
  await page.evaluate(async () => {
    const core = await import('/src/app/lib/core/app-core.ts');
    await core.whenCards();
    const { addPasswordEntry } = await import('/src/app/lib/passwords/entries.ts');
    addPasswordEntry({ name: 'Kartenbank', username: 'aras', password: 'geheim-3642z' });
  });
  let refuse = true;
  await page.route('**/aregoland_cards_bg*.wasm*', (r) => (refuse ? r.abort() : r.continue()));
  await page.goto('/');
  const tile = page.getByTestId('dashboard-tile-passwords');
  await expect(tile).toBeVisible({ timeout: 20_000 });
  await tile.click();
  await expect(page.locator('[aria-busy="true"]').first()).toBeVisible();
  // Held there while the module is missing: no vault, no empty list, no entry.
  await page.waitForTimeout(3_000);
  expect(await ready(page)).toBe(false);
  await expect(page.getByRole('heading', { name: 'Tresor' })).toHaveCount(0);
  await expect(page.getByText('Kartenbank')).toHaveCount(0);
  await expect(page.getByText('Noch nichts im Tresor.', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Neu' })).toHaveCount(0);
  refuse = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('heading', { name: 'Tresor' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Kartenbank')).toBeVisible();
});

test('C5 while the cards module is missing, Alltag shows only its loading state', async ({ page }) => {
  test.setTimeout(90_000);
  // A fixed morning: today's evening appointment is still ahead.
  await page.clock.install({ time: new Date('2026-10-21T08:00:00') });
  await openAt18(page);
  // An appointment today, stored the way the app stores it: Alltag shows it
  // once its days can be computed (card 5 in the cards module).
  await page.evaluate(async () => {
    // 3897a: the event store itself runs in the cards module — seeded once it stands.
    await (await import('/src/app/lib/core/app-core.ts')).whenCards();
    const store = await import('/src/app/lib/calendar-events-store.ts');
    const { todayLocal } = await import('/src/app/lib/calendar-grid.ts');
    const events = store.loadCalendarEvents();
    events.push({ id: 'ev-karten-3642', title: 'Kartenprobe', date: todayLocal(), startTime: '20:00', duration: '30min', reminder: 'none', reminders: [], color: 'blue' });
    store.saveCalendarEvents(events);
  });
  let refuse = true;
  await page.route('**/aregoland_cards_bg*.wasm*', (r) => (refuse ? r.abort() : r.continue()));
  await page.goto('/');
  const tile = page.locator('[data-testid="dashboard-tile-calendar"]');
  await tile.waitFor({ state: 'visible' });
  await expect(page.getByText(TOLD).first()).toBeVisible({ timeout: 20_000 });
  expect(await ready(page)).toBe(false);
  // The Day screen waits: its loading state, none of its content.
  await tile.click();
  await expect(page.locator('[aria-busy="true"]').first()).toBeVisible();
  await page.waitForTimeout(1_500);
  await expect(page.getByText('Kartenprobe')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Alltag', exact: true })).toHaveCount(0);
  await expect(tile).toBeHidden();
  // The module comes: Alltag stands with today's appointment.
  refuse = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => ready(page), { timeout: 30_000 }).toBe(true);
  await expect(page.getByRole('tab', { name: 'Alltag', exact: true })).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
  await expect(page.getByText('Kartenprobe', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
});

test('C2a the identity reads without the cards module', async ({ page }) => {
  await openAt18(page);
  await page.route('**/aregoland_cards_bg*.wasm*', (r) => r.abort());
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-discover"]', { state: 'visible' });
  const seen = await page.evaluate(async () => {
    const id = await import('/src/app/auth/identity.ts');
    const core = await import('/src/app/lib/core/app-core.ts');
    const identity = id.loadIdentity();
    let pairing = 'answered';
    try {
      core.queryCard(core.CoreCard.Account, { pairing: { q: 'pick', typed: 'ABCDEF' } });
    } catch (err) {
      pairing = (err as Error).name;
    }
    return { name: identity?.displayName, main: identity?.isMainDevice, guardians: id.getVerwalter(), elected: id.getElectedMainDeviceId(), cards: core.cardsReady(), pairing };
  });
  expect(seen).toEqual({ name: 'Karten Tester', main: true, guardians: [], elected: null, cards: false, pairing: 'CoreNotReady' });
});
