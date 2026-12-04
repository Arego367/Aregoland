import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, mkdirSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
// The REAL Nest byte server (daemon/nest) — the page talks to it over HTTP like the app.
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { startByteServer, readNestVersion } from '../daemon/nest/byte-server.js';
import { createFolderStore } from '../daemon/nest/folder-store.js';
import { writeStatusFile } from '../daemon/nest/nest-update.js';
import { openPlaceRegistry } from '../daemon/nest/places.js';
import { createPlaceDoors } from '../daemon/nest/place-claim.js';
import { openNestDiag, diagView } from '../daemon/nest/nest-diag.js';
import { openMailStore } from '../daemon/nest/nest-mail.js';
import { smokePort } from '../signaling-server/test-port.mjs';

/**
 * The Nest in the Wolke (4225w, sheet Nest-Wolke-4225.html; card 10.13/10.60).
 *
 *   1. The card on the root: name, „Erreichbar · Version … · Update bereit",
 *      the storage bar.
 *   2. The page: one open card „Einstellungen" — version with the waiting one,
 *      „Sofort" chosen, „Jetzt aktualisieren" lays the Nest's request file;
 *      „Geplant" + „Einmal pro Woche" reach the Nest's policy file.
 *   3. The limit is checked against the disk („So viel hat die Platte nicht"),
 *      0 is refused, a real limit is saved on the Nest.
 *   4. „Was im Nest liegt" lists what lies there.
 *   5. „Entfernen" takes the address off this device.
 *   7. (4225av) A Nest that does not answer now names when it last did
 *      („Nicht erreichbar · zuletzt vor 2 h", nest-seen.ts / device-last-seen.ts).
 *   6. (4225x) The root rows Fotos / Videos / Dokumente with count and size;
 *   8. (5354a/g) „Gäste": the guest list from the Nest's owner door (an
 *      active guest with „… von … · online"-line, an invitation), „Höchstens
 *      so viele Gäste" reaches the Nest, „Gast einladen" opens the form —
 *      only contacts not yet guests, the child's sentence for an own child,
 *      „Einladen" opens a child's place on the Nest and lists it „kommt gleich an";
 *      (5354p, Fassung 2) „Frei sind noch …", a tapped invitation is withdrawn,
 *      „Höchstens" at / below the guests shows the notice in place of the button
 *      and removes nobody, a tapped active guest's place is ended („Platz
 *      beendet · wird am … gelöscht").
 *   9. (5355a) „Diagnose" at the bottom: the groups from the Nest's door
 *      (Läuft, Verbindung, Post, Fundsachen, Fehler), „Läuft · 1 Fundsache" on
 *      the card, and „Diagnose jetzt senden" sends the Nest's lines once, as a
 *      manual report, without any id of the Nest.
 *      the Dokumente page lists the file and a tap brings it from the Nest;
 *      (4237g) a synced folder stands above it, opens into its subfolders
 *      and files, a file comes from the Nest, back goes one level up
 *      (a download with its name); the Fotos page is the gallery.
 *
 * Runs as:  npx playwright test tests/nest-page.spec.ts
 */

const SECRET = 'secret-4225w';
let dir = '';
let dataDir = '';
let statusDir = '';
let url = '';
let handle: { server: import('node:http').Server | null; close?: () => void } | null = null;
let store: ReturnType<typeof openNestStore> | null = null;

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nest-page-'));
  dataDir = join(dir, 'data');
  statusDir = join(dir, 'status');
  mkdirSync(dataDir, { recursive: true });
  store = openNestStore(dir);
  store.set('device_name', 'Nest zu Hause');
  const nest = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
  await nest.accept('a'.repeat(64), 'photos', Buffer.alloc(2048, 1), { name: 'a.jpg', mime: 'image/jpeg' });
  // 4225x: a document whose fingerprint is real — the transport checks it on the way.
  const doc = Buffer.from('%PDF-1.4 Brief an die Bank');
  await nest.accept(createHash('sha256').update(doc).digest('hex'), 'documents', doc, { name: 'brief.pdf', mime: 'application/pdf' });
  // 4237g: a folder a PC syncs — „Schule" with a file and a subfolder „2026".
  const folderFile = async (path: string, text: string) => {
    const b = Buffer.from(text);
    const hash = createHash('sha256').update(b).digest('hex');
    await nest.accept(hash, 'folders', b, { name: path.split('/').pop()!, mime: 'application/pdf' });
    return { path, hash, size: b.length, mtime: Date.UTC(2026, 6, 18) };
  };
  const put = [await folderFile('Zeugnis.pdf', '%PDF Zeugnis'), await folderFile('2026/Elternbrief.pdf', '%PDF Elternbrief')];
  createFolderStore(store.db).change('ordner-4237g', { name: 'Schule', device: 'Laptop', put }, () => true);
  // 4237r: a second PC syncs a folder of the same name — the rows tell them apart by device.
  createFolderStore(store.db).change('ordner-4237r', { name: 'Schule', device: 'Windows-PC', put: [await folderFile('Plan.pdf', '%PDF Plan')] }, () => true);
  // 5353: an updater that set the host's auto updates on (the switch's real state).
  writeStatusFile(statusDir, {
    state: 'idle', available: '9.9', installedVersion: readNestVersion(),
    host: { system: 'Debian 12', auto: true, autoWant: 'on', securityPending: 0, reboot: false, at: new Date().toISOString() },
  });
  const port = await smokePort();
  handle = startByteServer({
    cfg: { bytePort: port, byteHost: '127.0.0.1', byteMaxBytes: 1024 * 1024, allowedOrigins: '', dataDir, updateStatusDir: statusDir },
    nestStorage: nest, accountSecret: SECRET, store, account: { deviceId: 'AC-4225-W000', deviceName: 'Nest (t)' },
  });
  await once(handle.server!, 'listening');
  url = `http://127.0.0.1:${port}`;
});

test.afterAll(() => {
  handle?.close?.();
  handle?.server?.close();
  store?.close();
  rmSync(dir, { recursive: true, force: true });
});

async function call(page: Page, fn: string, ...args: unknown[]): Promise<unknown> {
  return page.evaluate(async ([f, a]) => {
    const m = (await import('/tests/nest-page.mount.ts')) as unknown as Record<string, (...x: unknown[]) => unknown>;
    return m[f as string]!(...(a as unknown[]));
  }, [fn, args] as const);
}

test('the Nest card on the Wolke root', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountRootCard', url, SECRET);
  const host = page.locator('#nest-host');
  await expect(host.getByText('Nest zu Hause')).toBeVisible();
  await expect(host.getByText(`Erreichbar · Version ${readNestVersion()} · Update bereit`)).toBeVisible();
  await expect(host.getByRole('progressbar')).toHaveCount(1);
  // 4307ak: the older plain files laid above are counted on a line of their
  // own — whole, not cut off with the state line (the device locks them anew).
  const left = host.getByText(/^Noch \d+ ältere Dateien? (wird|werden) verschlossen$/);
  await expect(left).toBeVisible();
  const box = await left.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, ellipsis: getComputedStyle(el).textOverflow }));
  expect(box.ellipsis).not.toBe('ellipsis');
  expect(box.scroll).toBeLessThanOrEqual(box.client + 1);
  // … and it goes by itself once the Nest says nothing is left (it was stale
  // until Wolke was opened anew). The Nest closes its plain routes only for this check.
  store!.set('legacy_closed', '1');
  try {
    await expect(left).toBeHidden({ timeout: 25_000 });
  } finally {
    store!.set('legacy_closed', '');
  }
});

test('the Nest page: updates, limit check, content, remove', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountPage', url, SECRET);
  const host = page.locator('#nest-host');
  const v = readNestVersion();

  // 1. Zustand, open (5121): reachable, the way it came, the version row, the waiting one.
  await expect(host.getByRole('heading', { name: 'Zustand' })).toBeVisible();
  await expect(host.getByText('Erreichbar', { exact: true })).toBeVisible();
  await expect(host.getByText('Im Heimnetz', { exact: true })).toBeVisible();
  await expect(host.getByText(`${v} · 9.9 bereit`, { exact: true })).toBeVisible();
  await expect(host.getByText('Version 9.9 kommt gleich.')).toBeVisible();
  // Sofort is no reason for „Braucht deine Aufmerksamkeit".
  await expect(host.getByText('Braucht deine Aufmerksamkeit')).toHaveCount(0);
  await host.getByRole('button', { name: 'Jetzt aktualisieren' }).click();
  await expect.poll(() => existsSync(join(dataDir, 'update', 'now'))).toBe(true);
  await expect(host.getByText('Wird aktualisiert …', { exact: true })).toBeVisible();
  // What the root updater does with the request: it takes it away.
  rmSync(join(dataDir, 'update', 'now'));

  // 2. Einstellungen, closed (5121): opened, the version head and Sofort.
  await expect(host.getByRole('radio', { name: 'Sofort' })).toHaveCount(0);
  await host.getByRole('button', { name: /^Einstellungen/ }).click();
  await expect(host.getByRole('radio', { name: 'Sofort' })).toHaveAttribute('aria-checked', 'true');

  await host.getByRole('radio', { name: 'Geplant' }).click();
  await expect(host.getByText('Eine neue Version wartet bis zu deiner Zeit.')).toBeVisible();
  await host.getByRole('radio', { name: 'Einmal pro Woche' }).click();
  await expect.poll(() => JSON.parse(readFileSync(join(dataDir, 'update', 'policy.json'), 'utf8'))).toMatchObject({ mode: 'geplant', every: 'week' });
  await expect(host.getByText(/^Version 9\.9 kommt (am \S+|heute) um \d\d:\d\d\.$/)).toBeVisible();

  // 5353: „Sicherheitsupdates des Servers" — the real state; off waits for the updater.
  await expect(host.getByText('Updates, Server-Updates, Name, Speicher-Limit')).toBeVisible();
  const sw = host.getByRole('switch', { name: 'Sicherheitsupdates des Servers' });
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect(host.getByText(/^An: Der Server spielt Sicherheitsupdates selbst ein/)).toBeVisible();
  await sw.click();
  await expect.poll(() => JSON.parse(readFileSync(join(dataDir, 'update', 'policy.json'), 'utf8')).hostUpdates).toBe('off');
  await expect(sw).toHaveAttribute('aria-checked', 'true'); // the host has not changed yet
  await expect(sw).toBeDisabled();
  writeStatusFile(statusDir, {
    state: 'idle', available: '9.9', installedVersion: readNestVersion(),
    host: { system: 'Debian 12', auto: false, autoWant: 'off', securityPending: 0, reboot: false, at: new Date().toISOString() },
  });
  await expect(sw).toHaveAttribute('aria-checked', 'false', { timeout: 15_000 });
  await expect(sw).toBeEnabled();
  await expect(host.getByText(/^Aus: Sicherheitsupdates spielst du auf dem Server selbst ein\./)).toBeVisible();

  // 3. The limit against the disk.
  // The number of „Speicher-Limit" (number + GB/TB, a group of two controls).
  const limit = host.getByRole('group', { name: 'Speicher-Limit' }).locator('input');
  await limit.first().fill('9999999'); // TB (the start unit) — more than any disk here
  await expect(host.getByText(/^So viel hat die Platte nicht: sie fasst .+\. Höchstens .+\.$/)).toBeVisible();
  await expect(host.getByRole('button', { name: 'Speichern' })).toBeDisabled();
  await limit.first().fill('0');
  await expect(host.getByText('0 geht nicht. Leer lassen = der freie Platz der Platte.')).toBeVisible();
  // A Nest without a limit starts at TB; one gigabyte is below any disk.
  await host.getByRole('button', { name: 'Einheit des Speicherplatzes' }).click();
  await page.getByRole('menuitemradio', { name: 'GB' }).click();
  await limit.first().fill('1');
  await expect(host.getByRole('button', { name: 'Speichern' })).toBeEnabled();
  await host.getByRole('button', { name: 'Speichern' }).click();
  await expect.poll(() => store!.get('storage_limit_raw')).toBe('1 GB');

  // 4. What lies there.
  await host.getByRole('button', { name: /Was im Nest liegt/ }).click();
  await expect(host.getByText('1 Foto · 2 kB')).toBeVisible();
  await expect(host.getByText('Kontakte, Chats, Anrufe')).toBeVisible();

  // 5. Remove — the address leaves this device.
  await host.getByRole('button', { name: new RegExp(`entfernen|Entfernen`) }).last().click();
  await expect.poll(() => call(page, 'endpointsLeft')).toBe(0);
});

test('Fotos / Videos / Dokumente: the root rows and their pages (4225x)', async ({ page }) => {
  await page.goto('/');
  const host = page.locator('#nest-host');
  await call(page, 'mountAreaRows', url, SECRET);
  await expect(host.getByText('1 Foto · 2 kB')).toBeVisible();
  await expect(host.getByText('0 Videos · 0 B')).toBeVisible();
  // 4238r: Dokumente counts the synced folder's two files beside the one document.
  await expect(host.getByText(/^4 Dateien · [\d,.]+ k?B$/)).toBeVisible();
  await host.getByRole('button', { name: /Dokumente/ }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __area?: string }).__area)).toBe('documents');

  await call(page, 'mountArea', url, SECRET, 'documents');
  await expect(host.getByText('Liegt im Nest zu Hause. Die Ordner kommen so vom PC, wie sie dort heißen.')).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    host.getByRole('button', { name: /brief\.pdf/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('brief.pdf');

  // 4237g: the synced folder above the loose documents; inside, subfolders and files by their PC names.
  await expect(host.getByText('1 Datei · Windows-PC')).toBeVisible();
  await expect(host.getByText('2 Dateien · Laptop')).toBeVisible();
  await host.getByRole('button', { name: /Schule.*2 Dateien/ }).click();
  await expect(host.getByRole('button', { name: /2026.*1 Datei/ })).toBeVisible();
  await host.getByRole('button', { name: /2026/ }).click();
  const [fromFolder] = await Promise.all([
    page.waitForEvent('download'),
    host.getByRole('button', { name: /Elternbrief\.pdf/ }).click(),
  ]);
  expect(fromFolder.suggestedFilename()).toBe('Elternbrief.pdf');
  expect(readFileSync(await fromFolder.path()).toString()).toBe('%PDF Elternbrief');
  await host.getByRole('button', { name: 'Zurück' }).first().click();
  await expect(host.getByRole('button', { name: /Zeugnis\.pdf/ })).toBeVisible();
  await host.getByRole('button', { name: 'Zurück' }).first().click();
  await expect(host.getByRole('button', { name: /brief\.pdf/ })).toBeVisible();

  await call(page, 'mountArea', url, SECRET, 'photos');
  await expect(host.getByText('Liegt im Nest zu Hause. Hier siehst du kleine Vorschauen, das Original kommt beim Öffnen.')).toBeVisible();
  // exact: since 4317aj the tile also carries the label „Bild a.jpg ansehen".
  await expect(host.getByText('a.jpg', { exact: true })).toBeVisible();
});

test('a put-up shows on the open area page at once (4307aq)', async ({ page }) => {
  await page.goto('/');
  const host = page.locator('#nest-host');
  await call(page, 'mountArea', url, SECRET, 'videos');
  await expect(host.getByText('Hier liegt noch nichts', { exact: false })).toBeVisible();
  // „In mein Nest legen" while the page stays open — before 4307aq the page
  // kept saying „Hier liegt noch nichts" until it was opened anew.
  const confirmed = await call(page, 'putUp', 'videos', 'Sommerfest-4307aq.mp4', 'video/mp4', 'Sommerfest 4307aq Video-Bytes');
  expect(confirmed).toBeGreaterThan(0);
  await expect(host.getByText('Sommerfest-4307aq.mp4', { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(host.getByText('Hier liegt noch nichts', { exact: false })).toHaveCount(0);
});

test('a Nest that does not answer names when it was last seen (4225av)', async ({ page }) => {
  await page.goto('/');
  // Port 1 answers nothing; the notebook of this device saw the Nest two hours ago.
  await call(page, 'mountRootCardSeen', 'http://127.0.0.1:1', SECRET, 'AC-4225-AV00', 2 * 3600_000);
  await expect(page.locator('#nest-host').getByText('Nicht erreichbar · zuletzt vor 2 h')).toBeVisible({ timeout: 20_000 });
});

test('Gäste: list, Höchstens so viele Gäste, the invitation form (5354a/g)', async ({ page }) => {
  const gdir = mkdtempSync(join(tmpdir(), 'nest-guests-'));
  const gstore = openNestStore(gdir);
  const LIMIT = 400 * 1e9;
  const registry = openPlaceRegistry({ store: gstore });
  const doors = createPlaceDoors({
    dataDir: gdir, registry, serverUrl: 'http://server.invalid', deviceName: 'Nest (t)',
    splitLimit: async () => LIMIT, link: async () => {}, onClaimed: async () => {},
  });
  // Karin is a guest already (her place claimed, here only marked active).
  registry.add({ id: 'karin', name: 'Karin Wilkat', share: 100 * 1e9, limit: LIMIT });
  registry.activate('karin');
  registry.touch('karin');
  const nest = createNestStorage({ backend: createFsStorage(gdir), store: gstore, limitBytes: LIMIT });
  const port = await smokePort();
  const h = startByteServer({
    cfg: { bytePort: port, byteHost: '127.0.0.1', byteMaxBytes: 1024 * 1024, allowedOrigins: '', dataDir: join(gdir, 'data') },
    nestStorage: nest, accountSecret: SECRET, store: gstore, account: { deviceId: 'AC-5354-G000', deviceName: 'Nest (t)' },
    guests: { registry, usedOf: () => 35 * 1e9, splitLimit: async () => LIMIT, doors },
  });
  await once(h.server!, 'listening');
  const gurl = `http://127.0.0.1:${port}`;
  try {
    await page.goto('/');
    await call(page, 'mountGuestsPage', gurl, SECRET);
    const host = page.locator('#nest-host');
    await host.getByRole('button', { name: /Gäste/ }).click();
    await expect(host.getByText('1 von 3 Plätzen belegt')).toBeVisible();
    await expect(host.getByText('Karin Wilkat', { exact: true })).toBeVisible();
    await expect(host.getByText('35 GB von 100 GB · online', { exact: true })).toBeVisible();
    await expect(host.getByText('Mehr als 5 Gäste gehen nicht.')).toBeVisible();

    // Höchstens so viele Gäste → the Nest.
    await host.getByLabel('Höchstens so viele Gäste').click();
    await page.getByRole('menuitemradio', { name: '4', exact: true }).click();
    await expect.poll(() => registry.guestsMax()).toBe(4);
    await expect(host.getByText('1 von 4 Plätzen belegt')).toBeVisible();

    // Gast einladen: only Mia (Karin is a guest here), the child's sentence, the share prefilled.
    await host.getByRole('button', { name: 'Gast einladen' }).click();
    const form = host.getByTestId('nest-guest-invite-form');
    await form.getByLabel('Wen lädst du ein?').click();
    await expect(page.getByRole('menuitemradio', { name: 'Karin Wilkat' })).toHaveCount(0);
    await page.getByRole('menuitemradio', { name: 'Mia Wilkat' }).click();
    await expect(form.getByText('Mia Wilkat ist dein Kind.', { exact: false })).toBeVisible();
    await expect(form.getByText('Frei sind noch 300 GB. Mehr kann Mia Wilkat auf deinem Nest nicht belegen.')).toBeVisible();
    await expect(form.getByRole('textbox', { name: 'Platz für Mia Wilkat' })).not.toHaveValue('');
    await form.getByRole('button', { name: 'Einladen' }).click();
    await expect(form).toHaveCount(0);
    await expect(host.getByText('Eingeladen · kommt gleich an', { exact: true })).toBeVisible();
    const row = registry.list().find((p) => p.name === 'Mia Wilkat');
    expect(row?.child).toBe(true);
    expect(row?.state).toBe('invited');
    const sent = await call(page, 'sentInvites') as { contactDeviceId: string; child?: boolean }[];
    expect(sent.map((x) => [x.contactDeviceId, x.child])).toEqual([['mia-5354', true]]);

    // Abbrechen closes the form without an offer; nobody left to invite.
    await host.getByRole('button', { name: 'Gast einladen' }).click();
    await host.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(host.getByTestId('nest-guest-invite-form')).toHaveCount(0);

    // 5354p: a tap on the invitation → withdraw it.
    await host.getByRole('button', { name: /Mia Wilkat/ }).click();
    const box = host.getByTestId('nest-guest-end');
    await expect(box.getByText('Die Einladung an Mia Wilkat gilt dann nicht mehr.')).toBeVisible();
    await box.getByRole('button', { name: 'Einladung zurückziehen' }).click();
    await expect(box).toHaveCount(0);
    await expect.poll(() => registry.list().some((p) => p.name === 'Mia Wilkat')).toBe(false);
    await expect(host.getByText('Mia Wilkat', { exact: true })).toHaveCount(0);

    // 5354p: „Höchstens" at the guests there → the full notice in place of the button;
    // below them → the longer notice, and nobody leaves (Aras Q1345).
    await host.getByLabel('Höchstens so viele Gäste').click();
    await page.getByRole('menuitemradio', { name: '1', exact: true }).click();
    await expect(host.getByText('Alle 1 Plätze sind belegt.')).toBeVisible();
    await expect(host.getByRole('button', { name: 'Gast einladen' })).toHaveCount(0);
    await host.getByLabel('Höchstens so viele Gäste').click();
    await page.getByRole('menuitemradio', { name: '0', exact: true }).click();
    // 5354t: „Höchstens" = 0 has its own sentence, singular with one guest.
    await expect(host.getByText('Du erlaubst gerade keine Gäste. Es ist 1 Gast da, niemand muss gehen.')).toBeVisible();
    await expect(host.getByText('1 von 0 Plätzen belegt')).toBeVisible();
    expect(registry.leavingUntil('karin')).toBeNull();

    // 5354p: a tap on an active guest → end the place: 30 days read-only, the row says until when.
    await host.getByRole('button', { name: /Karin Wilkat/ }).click();
    await expect(box.getByText('Karin Wilkat kann danach noch 30 Tage lang alles abholen', { exact: false })).toBeVisible();
    await box.getByRole('button', { name: 'Platz beenden' }).click();
    await expect.poll(() => registry.leavingUntil('karin')).not.toBeNull();
    await expect(host.getByText(/^Platz beendet · wird am \d+\. \S+ gelöscht$/)).toBeVisible();
    await expect(host.getByRole('button', { name: /Karin Wilkat/ })).toHaveCount(0);
    // 5354t: a leaving place takes no seat — „Höchstens" = 0 with nobody staying.
    await expect(host.getByText('Du erlaubst gerade keine Gäste.', { exact: true })).toBeVisible();
    // 5354s: no „zuletzt" anywhere on the card.
    await expect(host.getByTestId('nest-guests-card').getByText(/zuletzt/)).toHaveCount(0);
  } finally {
    h.close?.();
    h.server?.close();
    gstore.close();
    rmSync(gdir, { recursive: true, force: true });
  }
});

test('Diagnose: the groups from the Nest and „Diagnose jetzt senden" (5355a)', async ({ page }) => {
  const ddir = mkdtempSync(join(tmpdir(), 'nest-diag-'));
  const dstore = openNestStore(ddir);
  const t0 = Date.now();
  const diag = openNestDiag(dstore.db, { store: dstore, hostUptimeS: () => 3600, now: () => t0 - (3 * 24 + 14) * 3600_000 });
  dstore.set('diag_version', '1.59');
  diag.started('1.60');
  const ring = openNestDiag(dstore.db, { store: dstore });
  ring.refused('full');
  ring.refused('full');
  ring.refused('busy');
  const mail = openMailStore(dstore.db, { diag: ring });
  dstore.db.prepare("INSERT INTO nest_mail (id, sender, body, kept_at, seq) VALUES ('m-5355', 'AC-5355-SENDER', '{broken', ?, 1)").run(t0 - 3600_000);
  mail.list(0);
  const nest = createNestStorage({ backend: createFsStorage(ddir), store: dstore, limitBytes: null });
  const line = { isOnline: () => true, lastOkAt: () => t0 - 2 * 3600_000 };
  const port = await smokePort();
  const h = startByteServer({
    cfg: { bytePort: port, byteHost: '127.0.0.1', byteMaxBytes: 1024 * 1024, allowedOrigins: '', dataDir: join(ddir, 'data') },
    nestStorage: nest, accountSecret: SECRET, store: dstore, account: { deviceId: 'AC-5355-D000', deviceName: 'Nest (t)' },
    diag: () => diagView({ diag: ring, version: '1.60', host: { securityPending: 0, reboot: false }, line, mailCount: mail.count(), waiting: 0, found: mail.unreadableRows() }),
  });
  await once(h.server!, 'listening');
  const durl = `http://127.0.0.1:${port}`;
  const sent: { headers: Record<string, string>; body: { diagnostics?: string } }[] = [];
  await page.route('**/support/diagnostics', async (r) => {
    sent.push({ headers: r.request().headers(), body: JSON.parse(r.request().postData() ?? '{}') });
    await r.fulfill({ status: 200, json: { ok: true } });
  });
  try {
    await page.goto('/');
    await call(page, 'mountDiagPage', durl, SECRET);
    const host = page.locator('#nest-host');
    await expect(host.getByText('Läuft · 1 Fundsache', { exact: true })).toBeVisible();
    await host.getByRole('button', { name: /Diagnose/ }).first().click();
    const card = host.getByTestId('nest-diag-card');
    await expect(card.getByText('Das Nest schreibt hier mit, wie es ihm geht.', { exact: false })).toBeVisible();
    await expect(card.getByText('3 Tagen, 14 Stunden', { exact: true })).toBeVisible();
    await expect(card.getByText(/ um \d\d:\d\d · Update$/)).toBeVisible();
    await expect(card.getByText('aktuell', { exact: true })).toBeVisible();
    await expect(card.getByText('verbunden', { exact: true })).toBeVisible();
    await expect(card.getByText('vor 2 h', { exact: true })).toBeVisible();
    await expect(card.getByText('1 Nachricht', { exact: true })).toBeVisible();
    await expect(card.getByText('3 · Nest voll', { exact: true })).toBeVisible();
    await expect(card.getByText(/^Nachricht · /)).toBeVisible();
    await expect(card.getByText(/· nicht lesbar$/)).toBeVisible();
    await expect(card.getByText('Nachricht nicht lesbar', { exact: true })).toBeVisible();
    expect(sent).toHaveLength(0);
    await card.getByRole('button', { name: 'Diagnose jetzt senden' }).click();
    await expect(card.getByText('Gesendet. Die Entwickler sehen deine Diagnose jetzt.')).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(sent[0].headers['x-diagnostics-kind']).toBe('manual');
    const text = sent[0].body.diagnostics ?? '';
    expect(text).toContain('Nest diagnostics');
    expect(text).toContain('mail/unreadable');
    expect(text).toContain('refused last 7 days: 3 (most: full)');
    for (const bad of ['AC-5355', 'm-5355', '127.0.0.1']) expect(text).not.toContain(bad);
  } finally {
    h.close?.();
    h.server?.close();
    dstore.close();
    rmSync(ddir, { recursive: true, force: true });
  }
});
