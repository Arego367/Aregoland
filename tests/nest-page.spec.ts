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
