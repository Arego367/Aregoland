import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox, waitForAppCss } from './stable-box';

/**
 * AL-ID wechseln, melden und aussuchen im Profil (997b/1001, `2 Mein Konto
 * Modul.md` 2.1.12 / 2.1.13 / 2.1.16), am echt gerenderten `ProfileScreen`.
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
 *   - Das Aussuchen (1001) erscheint erst ab FSK 18 — und darunter gibt es auch
 *     KEINEN Hinweis darauf, dass es das ab 18 gäbe.
 *   - Jede Ablehnung kommt als Satz beim Nutzer an, nie als Fehlercode.
 *   - Über Preise steht dort nichts — nicht weil ein Grundsatz es verbietet
 *     (P15 verlangt umgekehrt den Betrag in Euro), sondern weil über
 *     AL-ID-Preise nichts entschieden ist. Eine Gratis-Behauptung bleibt
 *     verboten.
 *   - Jeder Knopf hat einen Screenreader-Namen (WCAG 4.1.2) und ein Tap-Ziel
 *     von mindestens 44×44 px (EAA).
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const OLD_ID = 'AL-7K3';
const NEW_ID = 'AL-9QT';
/**
 * Eine Ansage, die gerade etwas sagt. Seit 1745 steht der Ansage-Bereich
 * (0.1.64) auch leer im Baum — gefragt ist hier, was angesagt WIRD, nicht ob
 * der Bereich existiert.
 */
const GEFUELLT_ALERT = '[role="alert"]:not(:empty)';
const GEFUELLT_STATUS = '[role="status"]:not(:empty)';

/** Antwort-Attrappe für einen Endpunkt; `null` = Route nicht bedienen. */
type Stub = { status: number; body: Record<string, unknown> } | null;

interface MountOpts {
  /** Attrappe für POST /identity/change-al-id (997b). */
  change?: Stub;
  /** Attrappe für POST /identity/wish-al-id (1001). */
  wish?: Stub;
  /**
   * 1042b: Attrappe für POST /identity/redeem-al-id-voucher — bekommt den
   * gesendeten Code und antwortet je nachdem, damit ein Test „falsch getippt"
   * und „richtig" nacheinander durchspielen kann.
   */
  voucher?: (code: string, wish: string) => Stub;
  /**
   * Attrappe für die Sofort-Auskunft (1001) — bekommt die angefragte ID und
   * antwortet je nachdem, damit ein Test „frei" und „vergeben" nacheinander
   * durchspielen kann.
   */
  available?: (alId: string) => Record<string, unknown>;
  /**
   * 1031: Lässt die Sofort-Auskunft absichtlich trödeln. Nur so liegt sie beim
   * Abschicken noch in der Luft — genau die Lage, in der sie früher die Absage
   * des Servers überschrieb. Ohne die Bremse entschied der Zufall, ob der Test
   * den Fehler überhaupt zu sehen bekam.
   */
  availableDelayMs?: number;
  /** FSK-Stufe des Kontos. „Aussuchen" gibt es erst ab 18. */
  fskLevel?: number;
  /** Ausweis für die Sofort-Auskunft. Ohne ihn fragt die App gar nicht erst. */
  sessionToken?: string | null;
}

async function mount(page: Page, alId: string | null, opts: MountOpts = {}): Promise<void> {
  // /whoami würde die gestellte AL-ID sonst gleich wieder überschreiben.
  await page.route('**/whoami/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ al_id: alId }) }));
  if (opts.change) {
    await page.route('**/identity/change-al-id', (route) =>
      route.fulfill({ status: opts.change!.status, contentType: 'application/json', body: JSON.stringify(opts.change!.body) }));
  }
  if (opts.wish) {
    await page.route('**/identity/wish-al-id', (route) =>
      route.fulfill({ status: opts.wish!.status, contentType: 'application/json', body: JSON.stringify(opts.wish!.body) }));
  }
  if (opts.voucher) {
    await page.route('**/identity/redeem-al-id-voucher', (route) => {
      const geschickt = String(route.request().postDataJSON()?.code ?? '');
      // 1342es: Der offene Gutschein schickt die selbst gewaehlte ID mit.
      const gewuenscht = String(route.request().postDataJSON()?.wish ?? '');
      const antwort = opts.voucher!(geschickt, gewuenscht);
      if (!antwort) return route.continue();
      return route.fulfill({
        status: antwort.status, contentType: 'application/json', body: JSON.stringify(antwort.body),
      });
    });
  }
  if (opts.available) {
    await page.route('**/identity/al-id-available', async (route) => {
      const gefragt = String(route.request().postDataJSON()?.al_id ?? '');
      if (opts.availableDelayMs) await new Promise((r) => setTimeout(r, opts.availableDelayMs));
      return route.fulfill({
        status: 200, contentType: 'application/json', body: JSON.stringify(opts.available!(gefragt)),
      });
    });
  }
  await page.goto('/');
  await page.evaluate(async ({ id, fskLevel, sessionToken }) => {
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
    await m.mountAlIdSection(id, { fskLevel, sessionToken });
  }, { id: alId, fskLevel: opts.fskLevel ?? 0, sessionToken: opts.sessionToken ?? null });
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

/**
 * „Es kam KEIN Toast" — an der QUELLE gemessen.
 *
 * Nicht `toHaveText('')`/`toBeEmpty()` auf den Toast-Bereich: eine
 * Playwright-Zusicherung wiederholt, bis sie zutrifft, und ein Toast blendet
 * sich nach `durationMs` selbst aus. Die Abwesenheit wird damit spätestens beim
 * Verschwinden wahr und geht grün durch, obwohl der Toast dastand. Der
 * Mount-Helfer hört darum am Kanal mit und behält jeden Text, der herausging.
 */
async function erwarteKeinToast(page: Page, wobei: string): Promise<void> {
  const gesehen = await page.evaluate(async () => {
    const m = await import('/tests/al-id-section.mount.ts');
    return m.toastsSeen();
  });
  expect(gesehen, `${wobei}: die Rückmeldung gehört an ihren Ort, nicht in eine Einblendung (0.1.56)`).toEqual([]);
}

const changeBtn = (page: Page) => host(page).getByRole('button', { name: 'AL-ID wechseln' });
const reportBtn = (page: Page) => host(page).getByRole('button', { name: 'AL-ID melden' }).first();

test('Beide Knöpfe stehen an der AL-ID, sind benannt und groß genug zum Tippen', async ({ page }) => {
  await mount(page, OLD_ID, { fskLevel: 12 });

  for (const btn of [changeBtn(page), reportBtn(page)]) {
    await expect(btn).toBeVisible();
    await stableBoundingBox(btn);
    const box = await btn.boundingBox();
    expect(box!.height, 'EAA-Tap-Ziel mindestens 44 px hoch').toBeGreaterThanOrEqual(44);
    expect(box!.width, 'EAA-Tap-Ziel mindestens 44 px breit').toBeGreaterThanOrEqual(44);
  }
});

test('Unter FSK 12 gibt es den Wechsel-Knopf gar nicht — und keinen Hinweis darauf', async ({ page }) => {
  // 1057d: „AL-ID wechseln" liegt laut Katalog (`Agenten/FSK-Stufen.md`) bei 12.
  // Regel 1 ist schärfer als „gesperrt": darunter steht der Knopf NICHT da, und
  // es gibt auch keinen Satz, der ihn erwähnt — ein Hinweis weckt bei Kindern
  // nur Begehrlichkeiten. „Melden" bleibt für JEDE Stufe da: wer melden will,
  // ist gerade in Not.
  await mount(page, OLD_ID, { fskLevel: 6 });

  await expect(changeBtn(page)).toHaveCount(0);
  await expect(reportBtn(page)).toBeVisible();

  const text = (await host(page).innerText()).toLowerCase();
  for (const wort of ['wechseln', 'ab 12', 'ab 18', 'gesperrt']) {
    expect(text, `„${wort}" darf unter der Stufe nicht dastehen`).not.toContain(wort);
  }
});

test('Ohne AL-ID gibt es nichts zu wechseln — der Knopf ist gesperrt', async ({ page }) => {
  await mount(page, null, { fskLevel: 12 });

  await expect(host(page).getByText('Wird geladen …')).toBeVisible();
  await expect(changeBtn(page)).toBeDisabled();
  // Melden geht trotzdem: man kann eine FREMDE ID melden.
  await expect(reportBtn(page)).toBeEnabled();
});

test('Der Wechsel warnt vorher — und die neue ID steht sofort in der Anzeige', async ({ page }) => {
  await mount(page, OLD_ID, { fskLevel: 12, change: { status: 200, body: { ok: true, al_id: NEW_ID } } });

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

  // Die Anzeige oben springt ohne Neu-Öffnen um — und genau DAS ist seit dem
  // Umbau auf die Absage am Ort die ganze Rückmeldung (`0 App Modul.md`
  // 0.1.56): der geänderte Zustand sagt es, kein Erfolgs-Toast daneben.
  await expect(host(page).getByText(NEW_ID, { exact: true })).toBeVisible();
  await expect(host(page).getByText(OLD_ID, { exact: true })).toHaveCount(0);
  await erwarteKeinToast(page, 'AL-ID gewechselt');
});

test('Abbrechen wechselt nichts', async ({ page }) => {
  await mount(page, OLD_ID, { fskLevel: 12, change: { status: 200, body: { ok: true, al_id: NEW_ID } } });

  await changeBtn(page).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Abbrechen' }).click();

  await expect(host(page).getByText(OLD_ID, { exact: true })).toBeVisible();
  await expect(host(page).getByText(NEW_ID, { exact: true })).toHaveCount(0);
});

test('Die Sperrfrist kommt als Satz mit Zeitpunkt an, nicht als stiller Nicht-Effekt', async ({ page }) => {
  const next = new Date(Date.now() + 20 * 60 * 60 * 1000);
  await mount(page, OLD_ID, {
    fskLevel: 12,
    change: { status: 429, body: { error: 'change_too_soon', next_change_at: next.toISOString() } },
  });

  await changeBtn(page).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Wechseln' }).click();

  await expect(host(page).getByText(/Wechseln geht einmal am Tag\. Ab .+ wieder\./)).toBeVisible();
  await expect(host(page).getByText(OLD_ID, { exact: true }), 'Die AL-ID darf sich nicht geändert haben').toBeVisible();
});

test('Scheitert der Wechsel, sagt die App es — statt so zu tun, als sei nichts gewesen', async ({ page }) => {
  await mount(page, OLD_ID, { fskLevel: 12, change: { status: 500, body: { error: 'change_failed' } } });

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
  // 1094b: Die Meldung selbst ändert weiterhin nichts — die frühere Zusage
  // „Niemand wird aus seiner ID gedrängt" gilt dagegen NICHT mehr: steht das Wort
  // erst auf der Sperrliste, tauscht der Zwangstausch (2.1.19) die AL-ID.
  await expect(sheet).toContainText('ändert von allein nichts');
  await expect(sheet, 'die überholte Zusage darf nicht zurückkommen').not.toContainText('gedrängt');
  // Die eigene ID steht schon drin — der häufigste Fall.
  await expect(sheet.getByLabel('Welche AL-ID?')).toHaveValue(OLD_ID);

  // Halb ausgefüllt → sichtbarer Hinweis, kein stilles Nichts.
  await sheet.getByRole('button', { name: 'Weiter zum Support' }).click();
  await expect(sheet.locator(GEFUELLT_ALERT)).toContainText('Bitte alle drei Felder ausfüllen.');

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

/**
 * Support #100 (1024): Auf einem kleinen Schirm lag der Sende-Knopf des
 * Melde-Blattes UNTERHALB des Fensterrands und war nicht bloß abgeschnitten,
 * sondern unerreichbar — das Blatt deckelt sich auf 92 % der Fensterhöhe, konnte
 * aber nicht rollen (`BottomSheet`, 0.1.8). Auf 320 × 568 fehlten 126 px, auf
 * 375 × 667 ging es nur aus Zufall (0,6 px übrig) — deshalb wirkte derselbe
 * Bildschirm mal kaputt, mal heil.
 *
 * Geprüft wird an mehreren Fenstergrößen, denn genau EINE Größe hätte den Fehler
 * damals nicht gesehen. „Erreichbar" heißt: hinrollen und wirklich drücken
 * können — sichtbar allein reicht nicht.
 */
for (const fenster of [
  { name: 'schmal', width: 320, height: 568 },
  { name: 'mittel', width: 375, height: 667 },
  { name: 'breit und niedrig', width: 425, height: 568 },
  { name: 'sehr niedrig', width: 320, height: 400 },
]) {
  test(`Der Sende-Knopf der Meldung steht ganz im Bild — ${fenster.name}`, async ({ page }) => {
    await page.setViewportSize({ width: fenster.width, height: fenster.height });
    await mount(page, OLD_ID);
    await reportBtn(page).click();

    const sheet = page.getByRole('dialog', { name: 'AL-ID melden' });
    await expect(sheet).toBeVisible();
    const submit = sheet.getByRole('button', { name: 'Weiter zum Support' });
    await submit.scrollIntoViewIfNeeded();
    await stableBoundingBox(submit);

    const box = (await submit.boundingBox())!;
    expect(box.y, 'Knopf ragt oben aus dem Fenster').toBeGreaterThanOrEqual(-1);
    expect(box.y + box.height, 'Knopf ragt unten aus dem Fenster').toBeLessThanOrEqual(fenster.height + 1);
    expect(box.height, 'EAA-Tap-Ziel mindestens 44 px hoch').toBeGreaterThanOrEqual(44);
    // Die Beschriftung muss IN den Knopf passen — ein Knopf ohne lesbaren Text
    // ist derselbe Fehler noch einmal, nur waagerecht.
    const eng = await submit.evaluate((b) => b.scrollWidth > b.clientWidth + 1);
    expect(eng, 'Beschriftung passt nicht in den Knopf').toBe(false);
    // Sichtbar reicht nicht: er muss auch drückbar sein (nichts liegt darüber).
    await submit.click({ trial: true });
  });
}

// ── 1001: AL-ID aussuchen ────────────────────────────────────────────────────

const wishBtn = (page: Page) => host(page).getByRole('button', { name: 'AL-ID aussuchen' });
const wishSheet = (page: Page) => page.getByRole('dialog', { name: 'AL-ID aussuchen' });
const wishField = (page: Page) => wishSheet(page).getByLabel('Deine Wunsch-AL-ID');
const wishSubmit = (page: Page) => wishSheet(page).getByRole('button', { name: 'AL-ID übernehmen' });

test('Unter 18 gibt es das Aussuchen nicht — und keinen Hinweis, dass es das gäbe', async ({ page }) => {
  await mount(page, OLD_ID, { fskLevel: 16, sessionToken: 'tok' });

  await expect(wishBtn(page)).toHaveCount(0);
  // Melden bleibt für alle sichtbar.
  await expect(reportBtn(page)).toBeVisible();
  // Der Satz unter der ID bleibt der alte — und nirgends steht „ab 18".
  await expect(host(page).getByText(/Aussuchen kannst du sie nicht/)).toBeVisible();
  await expect(host(page).getByText(/ab 18/i), 'kein Hinweis, der Begehrlichkeiten weckt').toHaveCount(0);
});

test('Ab 18 steht „AL-ID aussuchen" da, benannt und groß genug zum Tippen', async ({ page }) => {
  await mount(page, OLD_ID, { fskLevel: 18, sessionToken: 'tok' });

  const btn = wishBtn(page);
  await expect(btn).toBeVisible();
  await stableBoundingBox(btn);
  const box = await btn.boundingBox();
  expect(box!.height, 'EAA-Tap-Ziel mindestens 44 px hoch').toBeGreaterThanOrEqual(44);
  expect(box!.width, 'EAA-Tap-Ziel mindestens 44 px breit').toBeGreaterThanOrEqual(44);
  // Für Erwachsene stimmt „aussuchen kannst du sie nicht" nicht mehr.
  await expect(host(page).getByText(/Du kannst sie dir aussuchen/)).toBeVisible();
});

test('Das Blatt sagt, warum kurze IDs nicht gehen — und kein Wort über Preise', async ({ page }) => {
  await mount(page, OLD_ID, { fskLevel: 18, sessionToken: 'tok' });
  await wishBtn(page).click();

  const sheet = wishSheet(page);
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('AL-IDs mit weniger als 5 Zeichen sind reserviert und werden nicht frei vergeben.');
  // Dass die bisherige ID danach tot ist, muss VORHER dastehen.
  await expect(sheet).toContainText('gilt danach nicht mehr');
  await expect(sheet).toContainText('Kontakte bleiben');
  // Kein Wort über Geld in diesem Blatt. Zwei Gründe, wie bei GELD_WOERTER
  // weiter unten ausgeschrieben: „kostenlos"/„gratis" verbietet P15 selbst,
  // die Preis-Wörter stehen hier, weil über AL-ID-Preise nichts entschieden
  // ist — nicht mehr, weil ein Grundsatz jede Preis-Wendung verböte.
  const text = (await sheet.innerText()).toLowerCase();
  for (const wort of ['kostenlos', 'kostet', 'kosten', 'preis', 'euro', '€', 'gratis', 'bezahl', 'kaufen']) {
    expect(text.includes(wort), `„${wort}" darf im Aussuch-Blatt nicht vorkommen`).toBe(false);
  }
});

test('Beim Tippen sagt die App sofort, ob die Wunsch-ID frei ist', async ({ page }) => {
  await mount(page, OLD_ID, {
    fskLevel: 18,
    sessionToken: 'tok',
    available: (id) => ({ available: true, al_id: `AL-${id}` }),
  });
  await wishBtn(page).click();
  await wishField(page).fill('SONNE23');

  await expect(wishSheet(page).locator(GEFUELLT_STATUS)).toContainText('AL-SONNE23 ist frei.');
  await expect(wishSubmit(page)).toBeEnabled();
});

test('Vergeben und gesperrt bekommen je einen Satz, nie einen Fehlercode', async ({ page }) => {
  await mount(page, OLD_ID, {
    fskLevel: 18,
    sessionToken: 'tok',
    available: (id) => (id === 'AREG0X'
      ? { available: false, reason: 'blocked' }
      : { available: false, reason: 'taken' }),
  });
  await wishBtn(page).click();

  await wishField(page).fill('BANANE');
  await expect(wishSheet(page)).toContainText('Diese AL-ID ist schon vergeben.');
  await expect(wishSubmit(page)).toBeDisabled();

  // Aras' Probe: die Null muss genauso abprallen wie das O.
  await wishField(page).fill('Areg0X');
  await expect(wishSheet(page)).toContainText('Dieses Wort geht nicht.');
  await expect(wishSubmit(page)).toBeDisabled();
});

test('Zu kurz fragt gar nicht erst beim Server nach und lässt sich nicht abschicken', async ({ page }) => {
  let gefragt = 0;
  await mount(page, OLD_ID, {
    fskLevel: 18,
    sessionToken: 'tok',
    available: () => { gefragt += 1; return { available: true, al_id: 'AL-EGAL' }; },
  });
  await wishBtn(page).click();
  await wishField(page).fill('ABCD');

  await expect(wishSubmit(page)).toBeDisabled();
  // Bewusst warten: die Frage käme mit Verzögerung, „noch nicht da" wäre kein Beweis.
  await page.waitForTimeout(900);
  expect(gefragt, 'unter der Mindestlänge braucht es keine Frage ans Netz').toBe(0);
  // Und es steht kein Fehler am Feld — beim Tippen der ersten Zeichen wäre das Nörgeln.
  await expect(wishSheet(page).locator(GEFUELLT_ALERT)).toHaveCount(0);
});

test('Der ausgesuchte Wunsch steht sofort in der Anzeige, das Blatt geht zu', async ({ page }) => {
  await mount(page, OLD_ID, {
    fskLevel: 18,
    sessionToken: 'tok',
    available: (id) => ({ available: true, al_id: `AL-${id}` }),
    wish: { status: 200, body: { ok: true, al_id: 'AL-SONNE23' } },
  });
  await wishBtn(page).click();
  await wishField(page).fill('SONNE23');
  await expect(wishSubmit(page)).toBeEnabled();
  await wishSubmit(page).click();

  await expect(wishSheet(page)).toBeHidden();
  await expect(host(page).getByText('AL-SONNE23', { exact: true })).toBeVisible();
  await expect(host(page).getByText(OLD_ID, { exact: true })).toHaveCount(0);
  await erwarteKeinToast(page, 'Wunsch-AL-ID vergeben');
});

/**
 * 1031: Die Auskunft beim Tippen und das Urteil des Servers sind zwei
 * verschiedene Dinge — und das Urteil ist das spätere und das verbindliche.
 * Wer innerhalb der 400 ms nach dem letzten Tastendruck abschickt, hatte die
 * Auskunft noch unterwegs; sie kam nach der Absage an und schrieb „ist frei"
 * über eine ID, die der Server gerade abgelehnt hatte. Die Absage sah damit aus
 * wie eine Zusage. Die Auskunft wird hier absichtlich ausgebremst, damit dieser
 * Ablauf jedes Mal eintritt statt nur in jedem vierten Lauf.
 */
test('Schnappt jemand die ID im letzten Moment weg, bleibt das Blatt offen und sagt warum', async ({ page }) => {
  await mount(page, OLD_ID, {
    fskLevel: 18,
    sessionToken: 'tok',
    // Die Auskunft sagt „frei" — verbindlich ist erst das Abschicken.
    available: (id) => ({ available: true, al_id: `AL-${id}` }),
    availableDelayMs: 1200,
    wish: { status: 409, body: { error: 'taken' } },
  });
  await wishBtn(page).click();
  await wishField(page).fill('SONNE23');
  await wishSubmit(page).click();

  await expect(wishSheet(page)).toBeVisible();
  await expect(wishSheet(page)).toContainText('Diese AL-ID ist schon vergeben.');
  await expect(host(page).getByText(OLD_ID, { exact: true }), 'die AL-ID darf sich nicht geändert haben').toBeVisible();

  // Bewusst über die Bremse hinaus warten: „steht noch da" ist erst dann ein
  // Beweis, wenn die nachlaufende Auskunft ihre Gelegenheit gehabt hätte.
  await page.waitForTimeout(1800);
  await expect(wishSheet(page)).toContainText('Diese AL-ID ist schon vergeben.');
  await expect(wishSheet(page).locator(GEFUELLT_STATUS), 'kein „ist frei" über der Absage').toHaveCount(0);
  await expect(wishSubmit(page), 'derselbe Wunsch bleibt gesperrt, bis etwas anderes dasteht').toBeDisabled();
});

test('Nach der Absage öffnet ein anderer Wunsch den Weg wieder', async ({ page }) => {
  await mount(page, OLD_ID, {
    fskLevel: 18,
    sessionToken: 'tok',
    available: (id) => ({ available: true, al_id: `AL-${id}` }),
    wish: { status: 409, body: { error: 'taken' } },
  });
  await wishBtn(page).click();
  await wishField(page).fill('SONNE23');
  await wishSubmit(page).click();
  await expect(wishSheet(page)).toContainText('Diese AL-ID ist schon vergeben.');
  await expect(wishSubmit(page)).toBeDisabled();

  // Die Absage galt jenem Text, nicht diesem — sonst säße der Mensch fest.
  await wishField(page).fill('MONDLICHT');
  await expect(wishSheet(page).locator(GEFUELLT_STATUS)).toContainText('AL-MONDLICHT ist frei.');
  await expect(wishSheet(page)).not.toContainText('Diese AL-ID ist schon vergeben.');
  await expect(wishSubmit(page)).toBeEnabled();
});

test('„Hat nicht geklappt" ist kein Nein zum Wunsch — derselbe Versuch geht noch einmal', async ({ page }) => {
  await mount(page, OLD_ID, {
    fskLevel: 18,
    sessionToken: 'tok',
    available: (id) => ({ available: true, al_id: `AL-${id}` }),
    // Netz weg oder Unterschrift weggeklickt: über den Text sagt das nichts.
    wish: { status: 500, body: { error: 'wish_failed' } },
  });
  await wishBtn(page).click();
  await wishField(page).fill('SONNE23');
  // Erst die Auskunft abwarten und DANN abschicken: sonst liefe noch eine
  // Auskunft mit, die den Knopf von selbst wieder aufmacht — der Test bewiese
  // dann nicht, dass die Absage ihn offen lässt.
  await expect(wishSheet(page).locator(GEFUELLT_STATUS)).toContainText('AL-SONNE23 ist frei.');
  await wishSubmit(page).click();

  await expect(wishSheet(page)).toContainText('Das hat nicht geklappt. Versuch es später noch einmal.');
  // Wer „versuch es noch einmal" liest, muss es auch noch einmal drücken können.
  await expect(wishSubmit(page)).toBeEnabled();
});

test('Die Sperrfrist kommt auch beim Aussuchen als Satz mit Zeitpunkt an', async ({ page }) => {
  const next = new Date(Date.now() + 20 * 60 * 60 * 1000);
  await mount(page, OLD_ID, {
    fskLevel: 18,
    sessionToken: 'tok',
    available: (id) => ({ available: true, al_id: `AL-${id}` }),
    wish: { status: 429, body: { error: 'change_too_soon', next_change_at: next.toISOString() } },
  });
  await wishBtn(page).click();
  await wishField(page).fill('SONNE23');
  await wishSubmit(page).click();

  await expect(host(page).getByText(/Wechseln geht einmal am Tag\. Ab .+ wieder\./)).toBeVisible();
  await expect(host(page).getByText(OLD_ID, { exact: true })).toBeVisible();
});

// ── 1042b: Gutschein einlösen ───────────────────────────────────────────────
//
// Der Unterschied zum Aussuchen, den die Oberfläche halten muss: hier sucht sich
// NIEMAND etwas aus — die AL-ID steht schon auf dem Gutschein und ist von uns
// geprüft. Darum steht der Weg allen offen, auch unter FSK 18. Und darum steht
// hier kein Wort über Geld: ein Gutschein trägt eine AL-ID, keinen Betrag.

const VOUCHER_CODE = '4KQ7-W1XM-9TB2';
const voucherBtn = (page: Page) => host(page).getByRole('button', { name: 'Gutschein einlösen' });
const voucherSheet = (page: Page) => page.getByRole('dialog', { name: 'Gutschein einlösen' });
const voucherField = (page: Page) => voucherSheet(page).getByLabel('Dein Gutschein-Code');
const voucherSubmit = (page: Page) => voucherSheet(page).getByRole('button', { name: 'Gutschein einlösen' });
// 1342es: das zweite Feld des OFFENEN Gutscheins und sein eigener Knopf.
const vWishField = (page: Page) => voucherSheet(page).getByLabel('Deine Wunsch-ID');
const vWishSubmit = (page: Page) => voucherSheet(page).getByRole('button', { name: 'ID nehmen' });
// 1491c: der Aufklapper „Was nicht geht" und der Rechte-Hinweis darunter.
const vRules = (page: Page) => voucherSheet(page).getByRole('button', { name: 'Was nicht geht' });

/**
 * Kein Preis, aber auch kein „geschenkt"/„kostenlos" — über Geld sagt dieses
 * Blatt gar nichts, in keine Richtung. Die Liste steht hier EINMAL, damit jeder
 * Zustand des Blattes gegen dieselbe gemessen wird; ein zweiter Abzug wäre die
 * Stelle, an der ein neuer Text an der Prüfung vorbeiliefe.
 *
 * DER GRUND HAT SEIT 1290 ZWEI HÄLFTEN, und sie sind verschieden stark.
 * Bis dahin trug die ganze Liste den alten Grundsatz P8 („über Preise sagen wir
 * nichts"). Der ist entfallen; **P15** verlangt das Gegenteil — was etwas
 * kostet, nennt seinen Betrag in Euro. Gegengelesen bleibt die Liste trotzdem
 * vollständig, aber aus zwei Gründen statt einem:
 *
 *   * „kostenlos", „gratis", „geschenk" — verbietet P15 selbst: eine
 *     Gratis-Behauptung. Diese Hälfte ist ein Grundsatz und bleibt.
 *   * „kostet", „preis", „euro", „€", „bezahl", „kaufen", „gutschrift",
 *     „guthaben", „wert" — verbietet P15 NICHT. Sie stehen hier, weil über
 *     AL-ID-Preise nichts entschieden ist: es gibt keinen Betrag zu nennen, und
 *     ein erfundener wäre falsch. Diese Hälfte ist eine Entscheidung über
 *     DIESES Blatt, kein Grundsatz — wird ein AL-ID-Preis beschlossen, gehört
 *     sie neu gefasst (dann steht der Betrag nach P15 in Euro dabei), und der
 *     Test ist dann anzupassen, nicht der Text.
 */
const GELD_WOERTER = ['kostenlos', 'kostet', 'kosten', 'preis', 'euro', '€', 'gratis',
                      'bezahl', 'kaufen', 'geschenk', 'gutschrift', 'guthaben', 'wert'];

async function erwarteKeinGeldWort(text: string, wobei: string): Promise<void> {
  for (const wort of GELD_WOERTER) {
    expect(text.toLowerCase().includes(wort), `„${wort}" darf ${wobei} nicht vorkommen`).toBe(false);
  }
}

test('Den Gutschein können ALLE einlösen — auch ein Kind, benannt und groß genug zum Tippen', async ({ page }) => {
  await mount(page, OLD_ID, { fskLevel: 6 });

  const btn = voucherBtn(page);
  await expect(btn, 'unter 18 gibt es kein Aussuchen, aber sehr wohl das Einlösen').toBeVisible();
  await expect(wishBtn(page), 'Gegenprobe: das Aussuchen bleibt unter 18 weg').toHaveCount(0);
  await stableBoundingBox(btn);
  const box = await btn.boundingBox();
  expect(box!.height, 'EAA-Tap-Ziel mindestens 44 px hoch').toBeGreaterThanOrEqual(44);
  expect(box!.width, 'EAA-Tap-Ziel mindestens 44 px breit').toBeGreaterThanOrEqual(44);
});

test('Ohne AL-ID gibt es nichts einzulösen — der Knopf ist gesperrt', async ({ page }) => {
  await mount(page, null);
  await expect(voucherBtn(page)).toBeDisabled();
});

test('Das Gutschein-Blatt warnt vorher — und sagt kein Wort über Geld', async ({ page }) => {
  await mount(page, OLD_ID, { fskLevel: 6 });
  await voucherBtn(page).click();

  const sheet = voucherSheet(page);
  await expect(sheet).toBeVisible();
  // Dass die bisherige ID danach tot ist, muss VORHER dastehen — derselbe klare
  // Hinweis wie beim Wechseln.
  await expect(sheet).toContainText('gilt danach nicht mehr');
  await expect(sheet).toContainText('Kontakte bleiben');
  // 1042h: Die echte Folge ist ERKENNEN, nicht Finden — suchen kann über die
  // AL-ID ohnehin niemand.
  await expect(sheet).toContainText('erkennt dich daran nicht wieder');
  await erwarteKeinGeldWort(await sheet.innerText(), 'im Gutschein-Blatt');
});

// Das Blatt hat mit Warn-Kasten, Feld und Knopf genug Höhe, um auf einem kleinen
// Schirm unter den 92-%-Deckel des BottomSheet zu rutschen — genau das ist dem
// Melde-Blatt schon passiert (2.1.13). Darum an mehreren Größen messen, dass der
// Knopf im Bild steht und drückbar ist; eine einzelne Größe hätte den Fehler
// damals grün gemeldet.
for (const [name, w, h] of [['schmal', 320, 568], ['mittel', 375, 667], ['sehr niedrig', 320, 400]] as const) {
  test(`Der Einlösen-Knopf steht ganz im Bild — ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await mount(page, OLD_ID, { fskLevel: 6 });
    await voucherBtn(page).click();
    // Erst tippen: ohne Code ist der Knopf gesperrt, und ein gesperrter Knopf
    // ließe sich nicht auf „drückbar" prüfen.
    await voucherField(page).fill(VOUCHER_CODE);

    const btn = voucherSubmit(page);
    await expect(btn).toBeVisible();
    // „Erreichbar" heißt hinrollen und drücken können — genau wie beim
    // Melde-Blatt (2.1.13); das Blatt selbst scrollt.
    await btn.scrollIntoViewIfNeeded();
    await stableBoundingBox(btn);
    const box = (await btn.boundingBox())!;
    expect(box.y, 'Knopf ragt oben aus dem Fenster').toBeGreaterThanOrEqual(-1);
    expect(box.y + box.height, 'Knopf ragt unten aus dem Fenster').toBeLessThanOrEqual(h + 1);
    expect(box.height, 'EAA-Tap-Ziel mindestens 44 px hoch').toBeGreaterThanOrEqual(44);
    const eng = await btn.evaluate((b) => b.scrollWidth > b.clientWidth + 1);
    expect(eng, 'Beschriftung passt nicht in den Knopf').toBe(false);
    await btn.click({ trial: true });
  });
}

// 1100e: Eine Wunsch-AL-ID darf 32 Zeichen haben (`AL_ID_WISH_MAX_LEN`), mit dem
// Präfix also 35 — für einen Firmen- oder Einrichtungsnamen ist zwölf zu kurz
// (Aras 1100b). Die Anzeige stand vorher auf `text-2xl tracking-widest` und
// steckte in einem Kasten mit `overflow-hidden`: eine lange AL-ID wäre dort STUMM
// abgeschnitten worden — der Mensch hätte eine falsche ID abgelesen und nie
// erfahren, dass sie unvollständig ist. Genau das prüft dieser Test, und zwar am
// schmalsten Schirm, denn nur dort fällt es auf.
const LANGE_ID = 'AL-KINDERSCHUTZBUNDBERLINBRANDENBRG';

test('Eine lange AL-ID steht ganz da — nichts abgeschnitten, nichts über dem Rand', async ({ page }) => {
  expect(LANGE_ID.length, 'Die Probe muss die volle erlaubte Länge haben').toBe(35);
  await page.setViewportSize({ width: 320, height: 568 });
  await mount(page, LANGE_ID, { fskLevel: 12 });

  const anzeige = host(page).getByText(LANGE_ID, { exact: true });
  await expect(anzeige).toBeVisible();
  await stableBoundingBox(anzeige);

  // Gemessen wird gegen den Kasten, der `overflow-hidden` trägt — er ist der,
  // der abschneiden würde. Beides zusammen: der Text ragt nicht über ihn hinaus,
  // und der Kasten selbst hat nichts zu verbergen (kein waagerechter Überlauf).
  const mass = await anzeige.evaluate((el) => {
    const kasten = el.closest('.bg-accent-soft') as HTMLElement;
    const t = el.getBoundingClientRect();
    const k = kasten.getBoundingClientRect();
    return {
      linksDrueber: k.left - t.left,
      rechtsDrueber: t.right - k.right,
      ueberlauf: kasten.scrollWidth - kasten.clientWidth,
      sichtbar: t.width > 0 && t.height > 0,
    };
  });
  expect(mass.sichtbar, 'AL-ID wird gar nicht gerendert').toBe(true);
  expect(mass.linksDrueber, 'AL-ID ragt links aus ihrem Kasten').toBeLessThanOrEqual(1);
  expect(mass.rechtsDrueber, 'AL-ID ragt rechts aus ihrem Kasten — overflow-hidden schneidet sie ab').toBeLessThanOrEqual(1);
  expect(mass.ueberlauf, 'Der Kasten läuft waagerecht über').toBeLessThanOrEqual(1);

  // Und der Kopieren-Knopf daneben darf dabei nicht zusammengedrückt werden —
  // er ist der einzige Weg, eine 35-Zeichen-ID fehlerfrei weiterzugeben.
  const kopieren = host(page).getByRole('button', { name: 'ID kopieren' });
  await expect(kopieren).toBeVisible();
  await stableBoundingBox(kopieren);
  const kBox = (await kopieren.boundingBox())!;
  expect(kBox.width, 'EAA-Tap-Ziel mindestens 44 px breit').toBeGreaterThanOrEqual(44);
  expect(kBox.height, 'EAA-Tap-Ziel mindestens 44 px hoch').toBeGreaterThanOrEqual(44);
  expect(kBox.x + kBox.width, 'Kopieren-Knopf aus dem Fenster gedrückt').toBeLessThanOrEqual(321);
  await kopieren.click({ trial: true });
});

// Aras' Befund (1042h): Die Hinweise behaupteten, wer die alte AL-ID notiert hat,
// „findet dich damit nicht mehr". Das ist falsch — SUCHEN kann einen über die AL-ID
// überhaupt niemand: die Verzeichnis-Suche filtert über Namen und Geräte-ID
// (`server.js`, nameFilter), `al_id` steht nur im Ergebnis, nie in der Bedingung;
// der lokale Filter in AddContactScreen ebenso. Die AL-ID dient zum ERKENNEN, nicht
// zum Finden. Der Test hält das an allen drei Blättern fest, damit die Behauptung
// nicht zurückkommt.
const FALSCHE_FINDBARKEIT = [
  'findet dich', 'finden dich', 'dich darüber finden', 'über die AL-ID finden',
  'nach AL-ID suchen', 'AL-ID suchen',
];

test('Kein Blatt behauptet, man könne über die AL-ID gefunden werden', async ({ page }) => {
  await mount(page, OLD_ID, { fskLevel: 18, sessionToken: 'tok' });

  // Der erklärende Satz unter der AL-ID selbst.
  const anzeige = (await host(page).innerText()).toLowerCase();
  for (const satz of FALSCHE_FINDBARKEIT) {
    expect(anzeige.includes(satz.toLowerCase()), `„${satz}" steht an der AL-ID-Anzeige`).toBe(false);
  }
  // Und was stattdessen dastehen muss: die AL-ID identifiziert, sie findet nicht.
  await expect(host(page).getByText(/Suchen kann dich damit niemand/)).toBeVisible();

  // Die drei Blätter: wechseln, aussuchen, einlösen.
  await changeBtn(page).click();
  const dialogText = (await page.getByRole('alertdialog').innerText()).toLowerCase();
  for (const satz of FALSCHE_FINDBARKEIT) {
    expect(dialogText.includes(satz.toLowerCase()), `„${satz}" steht im Wechsel-Dialog`).toBe(false);
  }
  await page.getByRole('button', { name: 'Abbrechen' }).click();

  await wishBtn(page).click();
  const wishText = (await wishSheet(page).innerText()).toLowerCase();
  for (const satz of FALSCHE_FINDBARKEIT) {
    expect(wishText.includes(satz.toLowerCase()), `„${satz}" steht im Aussuch-Blatt`).toBe(false);
  }
  await wishSheet(page).getByRole('button', { name: 'Schließen' }).click();

  await voucherBtn(page).click();
  const voucherText = (await voucherSheet(page).innerText()).toLowerCase();
  for (const satz of FALSCHE_FINDBARKEIT) {
    expect(voucherText.includes(satz.toLowerCase()), `„${satz}" steht im Gutschein-Blatt`).toBe(false);
  }
});

test('Der eingelöste Gutschein steht sofort in der Anzeige, das Blatt geht zu', async ({ page }) => {
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: () => ({ status: 200, body: { ok: true, al_id: 'AL-Arego' } }),
  });
  await expect(host(page).getByText(OLD_ID, { exact: true })).toBeVisible();
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();

  await expect(voucherSheet(page)).toBeHidden();
  // Die Anzeige-Schreibweise vom Gutschein bleibt stehen — nicht großgebügelt.
  await expect(host(page).getByText('AL-Arego', { exact: true })).toBeVisible();
  await expect(host(page).getByText(OLD_ID, { exact: true })).toHaveCount(0);
  await erwarteKeinToast(page, 'Gutschein eingelöst');
});

test('Der getippte Code darf beliebig aussehen — geschickt wird, was dasteht', async ({ page }) => {
  let gesehen = '';
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: (code) => { gesehen = code; return { status: 200, body: { ok: true, al_id: 'AL-Arego' } }; },
  });
  await voucherBtn(page).click();
  // Klein getippt, mit Leerzeichen statt Strichen — aufräumen tut der Server, der
  // muss ja genau das prüfen, was unterschrieben wurde.
  await voucherField(page).fill('  4kq7 w1xm 9tb2  ');
  await voucherSubmit(page).click();

  await expect(voucherSheet(page)).toBeHidden();
  expect(gesehen, 'die Eingabe reist unverbogen zum Server (nur außen getrimmt)').toBe('4kq7 w1xm 9tb2');
});

test('Jede Absage ist ein Satz, nie ein Fehlercode — und das Blatt bleibt offen', async ({ page }) => {
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: (code) => code.startsWith('X')
      ? { status: 409, body: { error: 'voucher_used' } }
      : { status: 404, body: { error: 'unknown_voucher' } },
  });
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();

  const sheet = voucherSheet(page);
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Diesen Gutschein gibt es nicht.');
  await expect(sheet).not.toContainText('404');
  await expect(sheet).not.toContainText('unknown_voucher');
  // Zu DIESEM Code hat der Server gesprochen — nicht noch einmal drücken lassen.
  await expect(voucherSubmit(page)).toBeDisabled();
  // Ein anderer Code macht den Weg wieder auf, und bekommt seinen eigenen Satz.
  await voucherField(page).fill('XXXX-XXXX-XXXX');
  await expect(voucherSubmit(page)).toBeEnabled();
  await voucherSubmit(page).click();
  await expect(sheet).toContainText('Dieser Gutschein wurde schon eingelöst.');
  // Und die AL-ID hat sich bei alldem nicht gerührt.
  await expect(host(page).getByText(OLD_ID, { exact: true })).toBeVisible();
});

test('„Hat nicht geklappt" ist kein Nein zum Gutschein — derselbe Code geht noch einmal', async ({ page }) => {
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: () => ({ status: 500, body: { error: 'change_failed' } }),
  });
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();

  await expect(voucherSheet(page)).toContainText('Das hat nicht geklappt. Versuch es später noch einmal.');
  // Wer „versuch es noch einmal" liest, muss es auch noch einmal drücken können.
  await expect(voucherSubmit(page)).toBeEnabled();
});

test('Zu viele Versuche kommen als Satz an — und sperren den Code nicht für immer', async ({ page }) => {
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: () => ({ status: 429, body: { error: 'rate_limit' } }),
  });
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();

  await expect(voucherSheet(page)).toContainText('Das waren zu viele Versuche. Probier es in einer Stunde noch einmal.');
  await expect(voucherSubmit(page)).toBeEnabled();
});

// ── 1342es: Der OFFENE Gutschein in der Oberfläche ──────────────────────────
//
// Auf dem Zettel steht kein Name, sondern ein Muster. Der Server sagt das erst
// auf den ersten Versuch hin (`wish_required` samt Muster) — klappt das zweite
// Feld daraufhin nicht auf, kann der Käufer seinen Gutschein GAR NICHT einlösen
// und sieht dazu einen Satz, der ihn auf ein Feld verweist, das es nicht gibt.
// Genau das prüfen die vier Tests hier; die Server-Seite steht in
// `signaling-server/al-id-voucher.smoke.mjs` (2d).

const OFFEN_MUSTER = { praefix: 'ST26', kern_min: 4, kern_max: 4 };

test('Der offene Gutschein klappt sein zweites Feld auf — mit dem Muster im Klartext', async ({ page }) => {
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: (_code, wish) => wish
      ? { status: 200, body: { ok: true, al_id: 'AL-ST26-Lisa' } }
      : { status: 400, body: { error: 'wish_required', ...OFFEN_MUSTER } },
  });
  await voucherBtn(page).click();
  const sheet = voucherSheet(page);
  // Vorher steht das Feld NICHT da — bei einem gewöhnlichen Gutschein wäre es im Weg.
  await expect(vWishField(page)).toHaveCount(0);
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();

  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Auf diesem Gutschein steht noch keine ID.');
  await expect(vWishField(page)).toBeVisible();
  // Das Muster im Klartext, nicht als Zahlenpaar.
  await expect(sheet).toContainText('AL-ST26- und genau 4 Zeichen von dir.');
  // „Such dir unten eine aus" ist kein Nein zum Code — der Knopf darf nicht
  // gesperrt sein, sonst steht der Mensch in einer Sackgasse. Er wartet nur
  // noch auf die Wahl.
  await expect(vWishSubmit(page)).toBeDisabled();
  await vWishField(page).fill('Lisa');
  await expect(vWishSubmit(page)).toBeEnabled();
  await vWishSubmit(page).click();

  await expect(sheet).toBeHidden();
  await expect(host(page).getByText('AL-ST26-Lisa', { exact: true })).toBeVisible();
});

test('Die Wahl reist mit — und die Absage hängt am Wunsch-Feld, nicht am Code', async ({ page }) => {
  let gesehen = '';
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: (_code, wish) => {
      gesehen = wish;
      if (!wish) return { status: 400, body: { error: 'wish_required', ...OFFEN_MUSTER } };
      return wish.length === 4
        ? { status: 409, body: { error: 'taken' } }
        : { status: 400, body: { error: 'wrong_length', ...OFFEN_MUSTER } };
    },
  });
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();
  await expect(vWishField(page)).toBeVisible();

  // Zu kurz: ein Satz, der sagt, was zu ändern ist — kein „ging nicht" (P14).
  await vWishField(page).fill('Li');
  await vWishSubmit(page).click();
  const sheet = voucherSheet(page);
  await expect(sheet).toContainText('Das passt nicht zur Länge auf deinem Gutschein.');
  expect(gesehen, 'die Wahl geht wirklich mit zum Server').toBe('Li');
  await expect(sheet).not.toContainText('wrong_length');
  // Das Muster bleibt stehen: die zweite Absage bringt es nicht noch einmal mit,
  // und ein vergessenes Muster ließe das Feld mitten im Tippen verschwinden.
  await expect(sheet).toContainText('AL-ST26- und genau 4 Zeichen von dir.');

  // Nur die WAHL ändern macht den Knopf wieder auf — der Code blieb derselbe.
  await vWishField(page).fill('Lisa');
  await expect(vWishSubmit(page)).toBeEnabled();
  await vWishSubmit(page).click();
  await expect(sheet).toContainText('Die AL-ID von diesem Gutschein hat inzwischen jemand anderes.');
  await expect(vWishSubmit(page)).toBeDisabled();
  // Und dieselbe Wahl noch einmal bleibt gesperrt — das Urteil gilt ihr.
  await vWishField(page).fill('Lis');
  await expect(vWishSubmit(page)).toBeEnabled();
  await vWishField(page).fill('Lisa');
  await expect(vWishSubmit(page)).toBeDisabled();
  await expect(host(page).getByText(OLD_ID, { exact: true })).toBeVisible();
});

test('„5 und mehr" steht auch so da — nicht als „genau 5"', async ({ page }) => {
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: () => ({ status: 400, body: { error: 'wish_required', praefix: 'ST26', kern_min: 5, kern_max: null } }),
  });
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();

  const sheet = voucherSheet(page);
  await expect(sheet).toContainText('AL-ST26- und 5 Zeichen oder mehr von dir.');
  await expect(sheet).not.toContainText('genau 5 Zeichen');
});

test('Der gewöhnliche Gutschein bleibt einfeldrig — kein Wunsch-Feld, kein Wunsch im Aufruf', async ({ page }) => {
  let gesehen: string | null = null;
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: (_code, wish) => { gesehen = wish; return { status: 200, body: { ok: true, al_id: 'AL-Arego' } }; },
  });
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await expect(vWishField(page)).toHaveCount(0);
  await voucherSubmit(page).click();

  await expect(voucherSheet(page)).toBeHidden();
  await expect(host(page).getByText('AL-Arego', { exact: true })).toBeVisible();
  // Leer, nicht „undefined": genau so bleibt der signierte Text derselbe wie
  // vor 1342es, und eine ältere App löst ihren festen Zettel weiter ein.
  expect(gesehen, 'ohne Muster geht eine leere Wahl mit').toBe('');
});

test('Ein zweites „such dir eine aus" sperrt den Knopf nicht — sonst wäre das Blatt tot', async ({ page }) => {
  // Der Server bleibt bei der Rückfrage, obwohl eine Wahl mitkam (Aussetzer,
  // verlorener Zustand). Wäre das ein Urteil über die Eingabe, stünde der Mensch
  // vor einem gesperrten Knopf UND einem ausgefüllten Feld — ohne Ausweg. Es ist
  // keins: es ist dieselbe Rückfrage wie beim ersten Mal.
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: () => ({ status: 400, body: { error: 'wish_required', ...OFFEN_MUSTER } }),
  });
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();
  await expect(vWishField(page)).toBeVisible();

  await vWishField(page).fill('Lisa');
  await vWishSubmit(page).click();
  const sheet = voucherSheet(page);
  await expect(sheet).toContainText('Auf diesem Gutschein steht noch keine ID.');
  // Dieselbe Wahl noch einmal drücken können — und das Muster steht weiter da.
  await expect(vWishSubmit(page)).toBeEnabled();
  await expect(sheet).toContainText('AL-ST26- und genau 4 Zeichen von dir.');
});

// ── 1491c: Was nicht geht, und unter welcher Bedingung die ID wieder weggeht ──
//
// Der offene Gutschein ist die Stelle, an der zum ersten Mal ein FREMDER die
// Nummer wählt — und er hat dafür bezahlt. Beide Sperrlisten gelten dort
// ungebrochen (2.1.17); beim festen sticht der Gutschein die reservierte Liste.
// Diesen Unterschied kann niemand erraten, und wer ihn erst aus der Absage
// erfährt, steht mit einem Zettel da (P14).
//
// Zwei Sorten Aussage, und sie werden bewusst verschieden behandelt:
//   * Was nicht geht, sagt der Server ohnehin, wenn man es versucht — das darf
//     zugeklappt sein und stünde offen als Wand vor dem Feld (P13).
//   * Dass eine fremde Marke die Nummer später wieder wegnimmt, sagt NIEMAND
//     beim Einlösen (wir prüfen es gar nicht). Das lässt sich durch Probieren
//     nicht herausfinden und steht darum offen da (Aras, 1491a).

test('Der offene Gutschein sagt vorher, was nicht geht — zugeklappt, aber da', async ({ page }) => {
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: () => ({ status: 400, body: { error: 'wish_required', ...OFFEN_MUSTER } }),
  });
  await voucherBtn(page).click();
  const sheet = voucherSheet(page);
  // Gegenprobe zuerst: ohne Muster gibt es den Aufklapper NICHT. Ohne sie wäre
  // ein Sucher, der überhaupt nichts trifft, von einem richtigen nicht zu
  // unterscheiden.
  await expect(vRules(page)).toHaveCount(0);

  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();
  await expect(vWishField(page)).toBeVisible();

  const kopf = vRules(page);
  await expect(kopf).toBeVisible();
  // Zugeklappt: der Inhalt steht noch nicht da.
  await expect(kopf).toHaveAttribute('aria-expanded', 'false');
  await expect(sheet).not.toContainText('Schimpfwörter gehen nie');
  // R5: ein Aufklapper ist ein Bedienelement — Name, Zustand und Tap-Ziel.
  await stableBoundingBox(kopf);
  expect((await kopf.boundingBox())!.height, 'EAA-Tap-Ziel mindestens 44 px hoch')
    .toBeGreaterThanOrEqual(44);

  await kopf.click();
  await expect(kopf).toHaveAttribute('aria-expanded', 'true');
  // Die vier Punkte, die den offenen Gutschein vom festen unterscheiden — und
  // der eine, der sagt, was sehr wohl geht.
  await expect(sheet).toContainText('Schimpfwörter gehen nie');
  await expect(sheet).toContainText('NOTRUF');
  await expect(sheet).toContainText('Städte, Länder');
  await expect(sheet).toContainText('O wie 0, I und L wie 1, Ü wie U');
  await expect(sheet).toContainText('kyrillisch und griechisch gehen nicht');
  // Auch mit aufgeklappten Regeln kein Wort über Geld — das Blatt hier hat
  // mehr Text als das einfeldrige, und genau der ist ungeprüft, solange nur der
  // Anfangszustand gemessen wird.
  await erwarteKeinGeldWort(await sheet.innerText(), 'im offenen Gutschein-Blatt');
});

test('Die Regeln stehen hinter DIESEM Präfix — nicht hinter einem eingebauten', async ({ page }) => {
  // Das Präfix der Kampagne ist `ST26`. Stünde es fest im Text, sähe der Käufer
  // einer späteren Kampagne Beispiele, die für ihn nicht gelten — und die Regel
  // „auch hinter dem Präfix" wäre gar keine Aussage über SEINE Nummer mehr.
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: () => ({ status: 400, body: { error: 'wish_required', praefix: 'XY99', kern_min: 2, kern_max: 2 } }),
  });
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();
  await vRules(page).click();

  const sheet = voucherSheet(page);
  await expect(sheet).toContainText('AL-XY99-BERLIN');
  await expect(sheet).toContainText('hinter dem AL-XY99-');
  // Weder ein fremdes Präfix noch ein stehengebliebener Platzhalter.
  await expect(sheet).not.toContainText('ST26');
  await expect(sheet).not.toContainText('praefix');
});

test('Dass eine fremde Marke die ID wieder wegnimmt, steht OFFEN da', async ({ page }) => {
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: () => ({ status: 400, body: { error: 'wish_required', ...OFFEN_MUSTER } }),
  });
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();

  const sheet = voucherSheet(page);
  // OHNE irgendetwas aufzuklappen — der Aufklapper ist hier ausdrücklich noch zu.
  await expect(vRules(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(sheet).toContainText('Fremde Namen und Marken prüfen wir vorher nicht');
  await expect(sheet).toContainText('bekommst du eine andere AL-ID');
  // Und was NICHT weggeht, gehört in denselben Satz: sonst liest sich der
  // Hinweis wie „dann ist dein Konto weg" (2.1.19 — die Nummer wird ersetzt,
  // das Konto bleibt).
  await expect(sheet).toContainText('dein Konto und deine Kontakte bleiben');
});

test('Der gewöhnliche Gutschein trägt nichts davon — dort wählt niemand', async ({ page }) => {
  // Beim festen Gutschein steht die Nummer schon drauf und ist von uns geprüft.
  // Regeln fürs Aussuchen wären dort Text ohne Anlass (P13) — und der
  // Rechte-Hinweis wäre schlicht falsch: was WIR vergeben haben, holt der
  // Zwangstausch nicht zurück (2.1.19).
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: () => ({ status: 409, body: { error: 'taken' } }),
  });
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();

  const sheet = voucherSheet(page);
  // Das Blatt ist wirklich noch offen und hat wirklich geantwortet — sonst
  // prüften die drei Zeilen darunter nur, dass nichts da ist.
  await expect(sheet).toContainText('hat inzwischen jemand anderes');
  await expect(vRules(page)).toHaveCount(0);
  await expect(sheet).not.toContainText('Fremde Namen und Marken');
  await expect(sheet).not.toContainText('Schimpfwörter');
});

test('Die Regeln bleiben offen, wenn die nächste Absage kommt', async ({ page }) => {
  // Wer aufgeklappt hat, liest gerade nach, warum seine Wahl nicht ging. Würde
  // die nächste Antwort den Aufklapper zuschnappen lassen, verschwände die
  // Erklärung genau in dem Moment, in dem sie gebraucht wird — derselbe Fehler
  // wie ein vergessenes Muster (1342es).
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: (_code, wish) => wish
      ? { status: 400, body: { error: 'wrong_length' } }
      : { status: 400, body: { error: 'wish_required', ...OFFEN_MUSTER } },
  });
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();
  await vRules(page).click();
  await expect(vRules(page)).toHaveAttribute('aria-expanded', 'true');

  await vWishField(page).fill('Li');
  await vWishSubmit(page).click();
  await expect(voucherSheet(page)).toContainText('Das passt nicht zur Länge');
  await expect(vRules(page), 'die Absage klappt die Erklärung nicht weg')
    .toHaveAttribute('aria-expanded', 'true');
  await expect(voucherSheet(page)).toContainText('Schimpfwörter gehen nie');
});

test('Beim nächsten Öffnen fängt das Blatt wieder ruhig an', async ({ page }) => {
  // Ein aufgeklappter Rest aus dem letzten Versuch wäre ein Zustand, den
  // niemand gesetzt hat: das Blatt beginnt bei jedem Öffnen von vorn (leeres
  // Feld, kein Muster) — die Regeln gehören dazu.
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: () => ({ status: 400, body: { error: 'wish_required', ...OFFEN_MUSTER } }),
  });
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();
  await vRules(page).click();
  await expect(vRules(page)).toHaveAttribute('aria-expanded', 'true');

  await voucherSheet(page).getByRole('button', { name: 'Schließen' }).click();
  await expect(voucherSheet(page)).toBeHidden();
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();
  await expect(vWishField(page)).toBeVisible();
  await expect(vRules(page)).toHaveAttribute('aria-expanded', 'false');
});

// Auf 320 px ist das Blatt am engsten, und die Regeln bringen das Einzige mit,
// was dort nicht umbrechen kann: ganze AL-IDs (`AL-ST26-MUENCHEN`). Ein Wort,
// das breiter ist als das Blatt, wird von dessen `overflow-y-auto` waagerecht
// ABGESCHNITTEN — der Mensch liest dann eine halbe Regel und merkt nichts davon.
//
// Die Höhe ist dagegen KEIN Fall, und das ist gemessen, nicht vermutet: mit
// achtfach verlängerten Regeltexten und mit einem Blatt ohne `overflow-y-auto`
// blieb der Knopf 10 von 10 Läufen erreichbar — das Blatt rollt, und
// `scrollIntoViewIfNeeded` rollt auch in einem `overflow-hidden`-Kasten. Ein
// Fenster-Test auf den Knopf im offenen Zustand wäre also ein Riegel, den kein
// Rückfall erreicht; die drei Läufe am einfeldrigen Blatt (oben) bleiben, weil
// sie den Fall aus 2.1.13 festhalten.
test('Auf dem schmalsten Schirm steht jede Regel ganz da', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await mount(page, OLD_ID, {
    fskLevel: 6,
    voucher: () => ({ status: 400, body: { error: 'wish_required', ...OFFEN_MUSTER } }),
  });
  await voucherBtn(page).click();
  await voucherField(page).fill(VOUCHER_CODE);
  await voucherSubmit(page).click();

  const kopf = vRules(page);
  await stableBoundingBox(kopf);
  const kBox = (await kopf.boundingBox())!;
  expect(kBox.height, 'EAA-Tap-Ziel mindestens 44 px hoch').toBeGreaterThanOrEqual(44);
  expect(kBox.width, 'EAA-Tap-Ziel mindestens 44 px breit').toBeGreaterThanOrEqual(44);
  await kopf.click();

  const punkte = voucherSheet(page).locator('li');
  await expect(punkte).toHaveCount(5);
  // Gemessen wird der Punkt gegen SICH SELBST (`scrollWidth` gegen
  // `clientWidth`), nicht gegen den Rand des Blattes. Der Unterschied ist das
  // ganze Ergebnis: ein Listenpunkt ist ein Block und behält die Breite seines
  // Kastens, auch wenn der Text darin nicht umbricht — sein Rechteck steht dann
  // brav im Blatt, während die Hälfte des Satzes abgeschnitten daneben liegt.
  // Am Blatt selbst ist ebenfalls nichts zu sehen: es trägt `overflow-x: auto`
  // und schneidet still ab, statt zu wachsen. Mit `whitespace-nowrap` an der
  // Liste gemessen: 366 px Inhalt in einem 258-px-Kasten, Rechteck und
  // Blatt-Überlauf beide unauffällig.
  const ueberlauf = await punkte.first().evaluate((el) => {
    const liste = el.parentElement as HTMLElement;
    return Array.from(liste.children)
      .map((li) => li.scrollWidth - li.clientWidth)
      .reduce((a, b) => Math.max(a, b), 0);
  });
  expect(ueberlauf, 'eine Regel ist breiter als ihr Kasten — sie wird abgeschnitten')
    .toBeLessThanOrEqual(1);
});
