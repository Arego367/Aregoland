import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox, waitForAppCss } from './stable-box';

/**
 * Zwangstausch der AL-ID — die Meldung an den Menschen (1094b/1094d, `2 Account
 * Module.md` 2.1.19), am echt gerenderten Dialog.
 *
 * Den Tausch selbst prüft `signaling-server/al-id-forced-swap.smoke.mjs`. Hier
 * wird geprüft, was der Smoke nicht sehen kann — dass der Mensch WIRKLICH
 * erfährt, was passiert ist:
 *   - Wort, Sprache, Bedeutung und die neue AL-ID stehen da. Fehlte eins davon,
 *     wäre es die stille Umstellung, die es nicht geben soll.
 *   - Es steht ausdrücklich da, dass es kein Urteil über ihn ist (S11) und dass
 *     seine Kontakte bleiben.
 *   - Der Widerspruch geht über den Support-Chat, den es schon gibt: der Text
 *     landet als ENTWURF, abgeschickt wird nichts von selbst.
 *   - „Verstanden" hakt ab — und die Meldung kommt nicht wieder.
 *   - Esc hakt NICHT ab: eine Erklärung, die man versehentlich für immer
 *     verliert, wäre keine.
 *   - Beim GESCHÜTZTEN Namen (1094d) steht der andere Grund da — wer seinen
 *     Künstlernamen abgeben muss, darf nicht den Schimpfwort-Satz lesen.
 *   - Steht das Wort nicht mehr auf der Liste (keine Sprache, keine Bedeutung),
 *     bleibt der Dialog trotzdem lesbar.
 *   - Jeder Knopf hat einen Screenreader-Namen (WCAG 4.1.2) und ein Tap-Ziel von
 *     mindestens 44×44 px (EAA).
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const NOTICE = {
  word: 'FUCK',
  kind: 'blocked',
  lang: 'en',
  meaning: 'derbes Wort für Geschlechtsverkehr',
  at: '2026-08-12T10:00:00.000Z',
  alId: 'AL-10042',
};

const AL_ID_FORCED_KEY = 'aregoland_al_id_forced';
// Der Entwurf liegt unter dem Präfix der Entwurfs-Ablage (`drafts.ts`), nicht
// unter dem nackten Schlüssel — hier bewusst wörtlich, damit ein stiller
// Umbau der Ablage hier auffällt und nicht im Support.
const SUPPORT_DRAFT_KEY = 'aregoland_draft:support-message';

/**
 * Counts, before any app code runs, every listener registered for the forced
 * notice event — the app's own dialog registers it in the same effect that
 * does its one storage read. The mount helper waits for that before it stores
 * the notice, so the app's copy can never pick it up (2073).
 */
async function markAppDialogListening(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __alIdForcedListeners?: number };
    w.__alIdForcedListeners = 0;
    const add = window.addEventListener.bind(window);
    window.addEventListener = ((type: string, ...rest: unknown[]) => {
      if (type === 'aregoland-al-id-forced') w.__alIdForcedListeners = (w.__alIdForcedListeners ?? 0) + 1;
      return (add as (...a: unknown[]) => void)(type, ...rest);
    }) as typeof window.addEventListener;
  });
}

async function mount(page: Page, notice: Record<string, unknown> | null): Promise<void> {
  await markAppDialogListening(page);
  await page.goto('/');
  await page.evaluate(async (n) => {
    let m: typeof import('./al-id-forced-notice.mount');
    try {
      m = await import('/tests/al-id-forced-notice.mount.ts');
    } catch (e) {
      // Gegen einen Dev-Server aus einem FREMDEN Arbeitsordner schützt
      // tests/assert-own-dev-server.ts (globalSetup). Dieser Zweig bleibt als
      // lokales Netz: fehlt der Mount-Helfer, liefert der SPA-Fallback
      // index.html mit HTTP 200, und der Import platzt erst beim Auswerten.
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountForcedNotice(n as never);
  }, notice);
  await waitForAppCss(page);
}

const dialog = (page: Page) => page.getByRole('alertdialog');
const okBtn = (page: Page) => dialog(page).getByRole('button', { name: 'Verstanden' });
const objectBtn = (page: Page) => dialog(page).getByRole('button', { name: 'Widerspruch schreiben' });

test('Die Meldung nennt Wort, Sprache, Bedeutung und die neue AL-ID', async ({ page }) => {
  await mount(page, NOTICE);

  const d = dialog(page);
  await expect(d).toBeVisible();
  // Genau EINER: die echte App rendert denselben Dialog, und käme sie hier mit
  // hoch, klickten die Tests unten am falschen herum (siehe Mount-Helfer).
  await expect(d).toHaveCount(1);
  // Counted in the DOM, not by role: the modal marks a second copy aria-hidden,
  // so `getByRole` sees one even when two stand there (2073).
  await expect(page.locator('[role="alertdialog"]')).toHaveCount(1);
  await expect(d).toContainText('FUCK');
  await expect(d).toContainText('Englisch');       // aus dem Kürzel „en"
  await expect(d).toContainText('derbes Wort für Geschlechtsverkehr');
  await expect(d).toContainText('AL-10042');
  // Der Mensch kann nichts dafür — das muss dastehen, nicht bloß gemeint sein.
  await expect(d).toContainText('Ausgesucht hast du sie dir nicht');
  await expect(d).toContainText('kein Urteil über dich');
  await expect(d).toContainText('Kontakte bleiben');
});

test('Beide Knöpfe sind benannt und groß genug zum Tippen', async ({ page }) => {
  await mount(page, NOTICE);

  for (const btn of [okBtn(page), objectBtn(page)]) {
    await expect(btn).toBeVisible();
    await stableBoundingBox(btn);
    const box = await btn.boundingBox();
    expect(box!.height, 'EAA-Tap-Ziel mindestens 44 px hoch').toBeGreaterThanOrEqual(44);
    expect(box!.width, 'EAA-Tap-Ziel mindestens 44 px breit').toBeGreaterThanOrEqual(44);
  }
});

// Der Text ist mit Absicht LANG (der Mensch hat sich seine ID nicht ausgesucht) —
// und damit läuft der Dialog auf einem kleinen Schirm über. Genau daran ist das
// Melde-Blatt schon einmal gescheitert (2.1.13: „Weiter zum Support" lag
// unterhalb des Fensterrands und war unerreichbar). Darum an mehreren Größen
// messen, nicht an einer: bei 375 × 667 endete der Knopf dort 0,6 px zu tief.
for (const groesse of [{ w: 320, h: 568 }, { w: 375, h: 667 }, { w: 320, h: 400 }]) {
  test(`Der Widerspruch-Knopf ist bei ${groesse.w} × ${groesse.h} erreichbar`, async ({ page }) => {
    await page.setViewportSize({ width: groesse.w, height: groesse.h });
    await mount(page, NOTICE);

    const btn = objectBtn(page);
    await btn.scrollIntoViewIfNeeded();
    await stableBoundingBox(btn);
    const box = await btn.boundingBox();
    expect(box!.y, 'oberer Rand im Bild').toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height, 'unterer Rand im Bild').toBeLessThanOrEqual(groesse.h);
    expect(box!.height, 'EAA-Tap-Ziel mindestens 44 px hoch').toBeGreaterThanOrEqual(44);
    // Wirklich drückbar (nicht von der Überlagerung verdeckt) — ohne zu klicken.
    await btn.click({ trial: true });
  });
}

test('„Verstanden" hakt ab — und die Meldung kommt nicht wieder', async ({ page }) => {
  await mount(page, NOTICE);

  await okBtn(page).click();
  await expect(dialog(page)).toHaveCount(0);

  // Abgehakt heißt: der Merker liegt lokal. Der Server wiederholt die Meldung
  // bis zu seiner Frist — ohne ihn stünde der Dialog beim nächsten Anmelden wieder da.
  const gespeichert = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), AL_ID_FORCED_KEY);
  expect(gespeichert?.seen).toBe(true);

  // Gegenprobe: frisch gemountet mit genau diesem Stand bleibt er weg.
  await mount(page, { ...NOTICE, seen: true });
  await expect(dialog(page)).toHaveCount(0);
});

test('Esc hakt NICHT ab — die Erklärung geht nicht versehentlich verloren', async ({ page }) => {
  await mount(page, NOTICE);

  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);

  const gespeichert = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), AL_ID_FORCED_KEY);
  expect(gespeichert?.seen, 'weggeklickt ist nicht gelesen').not.toBe(true);
});

test('Der Widerspruch legt einen Entwurf in den Support — abgeschickt wird nichts', async ({ page }) => {
  await mount(page, NOTICE);

  await objectBtn(page).click();
  await expect(dialog(page)).toHaveCount(0);

  const entwurf = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null')?.v ?? null, SUPPORT_DRAFT_KEY);
  expect(entwurf, 'der fertige Text liegt in der Support-Schreibzeile').toContain('FUCK');
  expect(entwurf).toContain('Englisch');
  expect(entwurf).toContain('AL-10042');
  expect(entwurf).toContain('Warum ich widerspreche');

  // Und der Weg dorthin: erst die Hilfe, dann — kurz danach — der Deep-Link auf
  // den Support-Chat. Die Reihenfolge ist Absicht (App.tsx wechselt zuerst den
  // Bildschirm), darum wird auf den zweiten Schritt gewartet statt sofort gemessen.
  const hilfe = await page.evaluate(() => (window as unknown as { __forcedOpenedHelp?: number }).__forcedOpenedHelp ?? 0);
  expect(hilfe).toBe(1);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __forcedOpenSupport?: number }).__forcedOpenSupport ?? 0))
    .toBe(1);
});

test('Beim geschützten Namen steht der andere Grund da — kein Schimpfwort-Satz', async ({ page }) => {
  // 1094d: Zweiter Anlass. Ein Künstler weist seinen Namensschutz nach, der Name
  // kommt in Liste 2 — wer ihn trägt, muss ihn abgeben. Dem Menschen davor darf
  // dabei nicht der Schimpfwort-Satz vorgesetzt werden.
  await mount(page, {
    word: 'AREGO',
    kind: 'reserved',
    note: 'unser eigener Name',
    at: NOTICE.at,
    alId: NOTICE.alId,
  });

  const d = dialog(page);
  await expect(d).toBeVisible();
  await expect(d).toContainText('AREGO');
  await expect(d).toContainText('Geschützter Name:');
  await expect(d).toContainText('unser eigener Name');
  await expect(d).toContainText('AL-10042');
  await expect(d, 'kein Wort von Schimpfwort').not.toContainText('Schimpfwort');
  await expect(d).not.toContainText('Gesperrtes Wort:');
  await expect(d).not.toContainText('Sprache:');
  await expect(d).toContainText('kein Urteil über dich');

  // Und der Widerspruch trägt den passenden Grund, nicht „Sprache: …".
  await objectBtn(page).click();
  const entwurf = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null')?.v ?? null, SUPPORT_DRAFT_KEY);
  expect(entwurf).toContain('Geschützter Name: AREGO');
  expect(entwurf).toContain('Warum geschützt: unser eigener Name');
  expect(entwurf).not.toContain('Sprache:');
});

test('Ohne Sprache und Bedeutung bleibt die Meldung lesbar', async ({ page }) => {
  // Das Wort ist inzwischen von der Liste — dann kann der Server Sprache und
  // Bedeutung nicht mehr nachschlagen. Das Wort allein ist immer noch mehr als
  // eine stille Umstellung.
  await mount(page, { word: 'FUCK', at: NOTICE.at, alId: NOTICE.alId });

  const d = dialog(page);
  await expect(d).toBeVisible();
  await expect(d).toContainText('FUCK');
  await expect(d).toContainText('AL-10042');
  await expect(d).not.toContainText('Sprache:');
  await expect(d).not.toContainText('Heißt dort:');
  await expect(okBtn(page)).toBeVisible();
});

test('Ohne Meldung steht kein Dialog im Weg', async ({ page }) => {
  await mount(page, null);
  await expect(dialog(page)).toHaveCount(0);
});

// ── Haus-Meldungen (1099d) und die von Hand gesetzte Adresse (1100m) ────────
//
// Derselbe Dialog trägt drei Anlässe. Zwei davon nehmen etwas weg und brauchen
// darum Grund, Entlastung und einen Weg zum Widerspruch. Der dritte gibt etwas —
// dort wären „das ist kein Urteil über dich" und ein Widerspruch-Knopf schief:
// der Gründer hat die Adresse selbst beantragt und nachgewiesen.
async function mountHaus(page: Page, notice: Record<string, unknown> | null): Promise<void> {
  await markAppDialogListening(page);
  await page.goto('/');
  await page.evaluate(async (n) => {
    const m = await import('/tests/al-id-forced-notice.mount.ts');
    await m.mountForcedSpaceNotice(n as never);
  }, notice);
  await waitForAppCss(page);
}

const HAUS_GETAUSCHT = {
  spaceId: 'haus-1', spaceName: 'Nachbarschaft Nord',
  word: 'SHIT', kind: 'blocked', lang: 'en', meaning: 'Kot (derb), als Fluch gebraucht',
  at: '2026-08-12T10:00:00.000Z', alId: 'AL-H-10007',
};

test('Eine getauschte Haus-Adresse nennt Grund und Weg zum Widerspruch', async ({ page }) => {
  await mountHaus(page, HAUS_GETAUSCHT);

  const d = dialog(page);
  await expect(d).toBeVisible();
  await expect(d).toContainText('Nachbarschaft Nord');
  await expect(d).toContainText('SHIT');
  await expect(d).toContainText('AL-H-10007');
  await expect(objectBtn(page)).toBeVisible();
});

test('Eine von Hand gesetzte Haus-Adresse ist keine Wegnahme — kein Grund, kein Widerspruch', async ({ page }) => {
  await mountHaus(page, {
    spaceId: 'haus-2', spaceName: 'Musikschule Musterstadt',
    kind: 'assigned', at: '2026-08-12T11:00:00.000Z', alId: 'AL-H-42',
  });

  const d = dialog(page);
  await expect(d).toBeVisible();
  await expect(d).toHaveCount(1);
  // Was dastehen muss: um welches Haus es geht und wie die Adresse jetzt lautet.
  await expect(d).toContainText('Musikschule Musterstadt');
  await expect(d).toContainText('AL-H-42');
  // Und was NICHT dastehen darf — sonst läse sich ein Geschenk wie ein Vorwurf.
  await expect(d).not.toContainText('gesperrt');
  await expect(d).not.toContainText('Schimpfwort');
  await expect(d).not.toContainText('Getroffenes Wort');
  await expect(objectBtn(page)).toHaveCount(0);
  // Weggeklickt wird sie trotzdem wie jede andere.
  await expect(okBtn(page)).toBeVisible();
  await okBtn(page).click();
  await expect(dialog(page)).toHaveCount(0);
});
