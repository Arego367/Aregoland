import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox, waitForAppCss } from './stable-box';

/**
 * AL-ID wechseln und melden im Profil (997b, `2 Mein Konto Modul.md` 2.1.12 /
 * 2.1.13), am echt gerenderten `ProfileScreen`.
 *
 * Der Server-Teil (997a) hat seine eigene Regression
 * (`signaling-server/al-id-account-anchor.smoke.mjs`). Hier wird geprüft, was
 * die nicht sehen kann — dass die Oberfläche das Versprechen hält:
 *   - Der Wechsel warnt VORHER, dass die alte ID danach tot ist. Ein Klick ohne
 *     Warnung wäre der eigentliche Fehler, den es hier zu verhindern gibt.
 *   - Die neue ID steht danach sofort in der Anzeige (kein Neu-Öffnen nötig).
 *   - Die Sperrfrist des Servers kommt beim Nutzer als Satz mit Zeitpunkt an,
 *     nicht als stiller Nicht-Effekt.
 *   - Die Meldung schickt NICHTS von selbst ab: sie legt den Text vor und
 *     biegt in den Support ab, wo ein Mensch entscheidet.
 *   - Jeder Knopf hat einen Screenreader-Namen (WCAG 4.1.2) und ein Tap-Ziel
 *     von mindestens 44×44 px (EAA).
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const OLD_ID = 'AL-7K3';
const NEW_ID = 'AL-9QT';

/** Antwort-Attrappe für den Wechsel-Endpunkt; `null` = Route nicht bedienen. */
type ChangeStub = { status: number; body: Record<string, unknown> } | null;

async function mount(page: Page, alId: string | null, stub: ChangeStub = null): Promise<void> {
  // /whoami würde die gestellte AL-ID sonst gleich wieder überschreiben.
  await page.route('**/whoami/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ al_id: alId }) }));
  if (stub) {
    await page.route('**/identity/change-al-id', (route) =>
      route.fulfill({ status: stub.status, contentType: 'application/json', body: JSON.stringify(stub.body) }));
  }
  await page.goto('/');
  await page.evaluate(async (id) => {
    let m: typeof import('./al-id-section.mount');
    try {
      m = await import('/tests/al-id-section.mount.ts');
    } catch (e) {
      // Gegen einen Dev-Server aus einem FREMDEN Arbeitsordner schützt
      // tests/assert-own-dev-server.ts (globalSetup). Dieser Zweig bleibt als
      // lokales Netz: fehlt der Mount-Helfer, liefert der SPA-Fallback
      // index.html mit HTTP 200, und der Import platzt erst beim Auswerten.
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountAlIdSection(id);
  }, alId);
  await waitForAppCss(page);
}

/**
 * Alles, was der Mount selbst rendert (Anzeige, Knöpfe, Toast), liegt in diesem
 * Host. Die ausgeblendete App darunter (`#root`) hängt am selben Toast-Speicher
 * und rendert denselben Hinweis unsichtbar mit — ohne diese Eingrenzung fände
 * ein Textabgleich ihn doppelt. Dialoge und Blätter sind NICHT hier drin: die
 * hängen als Portal am Dokument-Rumpf und werden über `page` gesucht.
 */
const host = (page: Page) => page.locator('#al-id-host');
const changeBtn = (page: Page) => host(page).getByRole('button', { name: 'AL-ID wechseln' });
const reportBtn = (page: Page) => host(page).getByRole('button', { name: 'AL-ID melden' }).first();

test('Beide Knöpfe stehen an der AL-ID, sind benannt und groß genug zum Tippen', async ({ page }) => {
  await mount(page, OLD_ID);

  for (const btn of [changeBtn(page), reportBtn(page)]) {
    await expect(btn).toBeVisible();
    await stableBoundingBox(btn);
    const box = await btn.boundingBox();
    expect(box!.height, 'EAA-Tap-Ziel mindestens 44 px hoch').toBeGreaterThanOrEqual(44);
    expect(box!.width, 'EAA-Tap-Ziel mindestens 44 px breit').toBeGreaterThanOrEqual(44);
  }
});

test('Ohne AL-ID gibt es nichts zu wechseln — der Knopf ist gesperrt', async ({ page }) => {
  await mount(page, null);

  await expect(host(page).getByText('Wird geladen …')).toBeVisible();
  await expect(changeBtn(page)).toBeDisabled();
  // Melden geht trotzdem: man kann eine FREMDE ID melden.
  await expect(reportBtn(page)).toBeEnabled();
});

test('Der Wechsel warnt vorher — und die neue ID steht sofort in der Anzeige', async ({ page }) => {
  await mount(page, OLD_ID, { status: 200, body: { ok: true, al_id: NEW_ID } });

  await expect(host(page).getByText(OLD_ID, { exact: true })).toBeVisible();
  await changeBtn(page).click();

  // Die Warnung muss die drei Dinge sagen, um die es geht: neue ID, alte tot,
  // Kontakte bleiben. Ohne sie wäre der Knopf eine Falle.
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Die alte gilt danach nicht mehr');
  await expect(dialog).toContainText('Kontakte bleiben');
  await expect(dialog).toContainText('einmal am Tag');
  await expect(dialog.getByRole('button', { name: 'Abbrechen' })).toBeVisible();

  await dialog.getByRole('button', { name: 'Wechseln' }).click();

  // `exact`, weil der Erfolgs-Toast die neue ID ebenfalls nennt — gemeint ist
  // hier die Anzeige oben, die ohne Neu-Öffnen umspringen muss.
  await expect(host(page).getByText(NEW_ID, { exact: true })).toBeVisible();
  await expect(host(page).getByText(OLD_ID, { exact: true })).toHaveCount(0);
  await expect(host(page).getByText(`Deine neue AL-ID: ${NEW_ID}`)).toBeVisible();
});

test('Abbrechen wechselt nichts', async ({ page }) => {
  await mount(page, OLD_ID, { status: 200, body: { ok: true, al_id: NEW_ID } });

  await changeBtn(page).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Abbrechen' }).click();

  await expect(host(page).getByText(OLD_ID, { exact: true })).toBeVisible();
  await expect(host(page).getByText(NEW_ID, { exact: true })).toHaveCount(0);
});

test('Die Sperrfrist kommt als Satz mit Zeitpunkt an, nicht als stiller Nicht-Effekt', async ({ page }) => {
  const next = new Date(Date.now() + 20 * 60 * 60 * 1000);
  await mount(page, OLD_ID, {
    status: 429,
    body: { error: 'change_too_soon', next_change_at: next.toISOString() },
  });

  await changeBtn(page).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Wechseln' }).click();

  await expect(host(page).getByText(/Wechseln geht einmal am Tag\. Ab .+ wieder\./)).toBeVisible();
  await expect(host(page).getByText(OLD_ID, { exact: true }), 'Die AL-ID darf sich nicht geändert haben').toBeVisible();
});

test('Scheitert der Wechsel, sagt die App es — statt so zu tun, als sei nichts gewesen', async ({ page }) => {
  await mount(page, OLD_ID, { status: 500, body: { error: 'change_failed' } });

  await changeBtn(page).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Wechseln' }).click();

  await expect(host(page).getByText('Das hat nicht geklappt. Versuch es später noch einmal.')).toBeVisible();
  await expect(host(page).getByText(OLD_ID, { exact: true })).toBeVisible();
});

test('Melden legt den Text vor und biegt in den Support ab — schickt aber nichts von selbst', async ({ page }) => {
  // Käme hier ein POST an, wäre genau das Versprechen gebrochen, dass eine
  // Meldung nichts automatisch auslöst.
  let posted = 0;
  await page.route('**/support', (route) => { posted += 1; return route.abort(); });

  await mount(page, OLD_ID);
  await reportBtn(page).click();

  const sheet = page.getByRole('dialog', { name: 'AL-ID melden' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('ein Mensch schaut sich das an');
  await expect(sheet).toContainText('Niemand wird aus seiner ID gedrängt');
  // Die eigene ID steht schon drin — der häufigste Fall.
  await expect(sheet.getByLabel('Welche AL-ID?')).toHaveValue(OLD_ID);

  // Halb ausgefüllt → sichtbarer Hinweis, kein stilles Nichts.
  await sheet.getByRole('button', { name: 'Weiter zum Support' }).click();
  await expect(sheet.getByRole('alert')).toContainText('Bitte alle drei Felder ausfüllen.');

  await sheet.getByLabel('In welcher Sprache klingt sie übel?').fill('Türkisch');
  await sheet.getByLabel('Was heißt sie dort?').fill('klingt wie ein Schimpfwort');
  await sheet.getByRole('button', { name: 'Weiter zum Support' }).click();

  await expect(sheet).toBeHidden();
  const state = await page.evaluate(() => {
    const w = window as unknown as { __alIdOpenedHelp?: number; __alIdOpenSupport?: number };
    const raw = localStorage.getItem('aregoland_draft:support-message');
    return { help: w.__alIdOpenedHelp ?? 0, support: w.__alIdOpenSupport ?? 0, raw };
  });
  expect(state.help, 'Die Hilfe muss geöffnet worden sein').toBe(1);
  expect(state.support, 'Der Deep-Link auf den Support-Chat muss gefeuert haben').toBe(1);
  expect(posted, 'Die Meldung darf NICHT von selbst abgeschickt werden').toBe(0);

  const draft = JSON.parse(state.raw ?? '{}').v as string;
  expect(draft).toContain(`AL-ID: ${OLD_ID}`);
  expect(draft).toContain('Sprache: Türkisch');
  expect(draft).toContain('Bedeutung dort: klingt wie ein Schimpfwort');
});

test('Eine fremde AL-ID lässt sich genauso melden', async ({ page }) => {
  await mount(page, OLD_ID);
  await reportBtn(page).click();

  const sheet = page.getByRole('dialog', { name: 'AL-ID melden' });
  await sheet.getByLabel('Welche AL-ID?').fill('AL-4XZ');
  await sheet.getByLabel('In welcher Sprache klingt sie übel?').fill('Polnisch');
  await sheet.getByLabel('Was heißt sie dort?').fill('unschöne Bedeutung');
  await sheet.getByRole('button', { name: 'Weiter zum Support' }).click();

  const draft = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('aregoland_draft:support-message') ?? '{}').v as string);
  expect(draft).toContain('AL-ID: AL-4XZ');
  expect(draft).not.toContain(OLD_ID);
});

test('Ein schon getippter Support-Entwurf geht durch die Meldung nicht verloren', async ({ page }) => {
  await mount(page, OLD_ID);
  await page.evaluate(() => localStorage.setItem(
    'aregoland_draft:support-message',
    JSON.stringify({ v: 'Mein halb getippter Text', at: Date.now() }),
  ));

  await reportBtn(page).click();
  const sheet = page.getByRole('dialog', { name: 'AL-ID melden' });
  await sheet.getByLabel('In welcher Sprache klingt sie übel?').fill('Türkisch');
  await sheet.getByLabel('Was heißt sie dort?').fill('klingt übel');
  await sheet.getByRole('button', { name: 'Weiter zum Support' }).click();

  const draft = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('aregoland_draft:support-message') ?? '{}').v as string);
  expect(draft.startsWith('Mein halb getippter Text'), 'Der eigene Text muss vorne stehen bleiben').toBe(true);
  expect(draft).toContain('AL-ID melden');
});
