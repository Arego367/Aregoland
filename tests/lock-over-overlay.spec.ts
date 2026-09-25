import { expect, type Page } from '@playwright/test';
import { test } from './fixtures/account-fixture';

/**
 * R3 an der Vollbild-Sperre, wenn beim Sperren schon eine Überlagerung offen
 * stand: der Sperr-Schirm bleibt bedienbar, die App darunter bleibt still
 * (Aufgabe 1732, Card 0.60 in `0 App Module.md`).
 *
 * WARUM DIESER LAUF EXISTIERT. Menü und Dialog legen beim Aufgehen zwei Riegel
 * an den Dokument-Rumpf: `body` auf `pointer-events: none` und `aria-hidden`
 * auf jedes Rumpf-Kind außer der eigenen Ebene — also auch auf `#root`, in dem
 * der Sperr-Schirm liegt. Ging die Sperre darüber zu, erbte der Notfall-Knopf
 * `pointer-events: none` und stand unter einem fremden `aria-hidden`: sichtbar
 * und nicht zu drücken, bis die Seite neu lud. Gemessen vom Prüfer an der
 * echten App mit dem echten Leerlauf-Zeitgeber.
 *
 * WARUM `lock-shield.spec.ts` DAS NICHT FAND. Er sperrt über einen Neustart —
 * nach einem Neustart steht keine Überlagerung mehr offen. Die Lage, um die es
 * geht, gibt es nur, wenn die Sperre ZUR LAUFZEIT zugeht. Dieser Lauf stellt sie
 * darum ohne Neuladen her: erst die Überlagerung aufmachen, dann über denselben
 * Weg sperren, den die App selbst nimmt (Hintergrund-Wechsel, Netz weg,
 * eingerasteter Kontakt-Riegel).
 *
 * WARUM JEDE LAGE EINEN ANKER VOR DER SPERRE HAT. Ohne offene Überlagerung ist
 * alles unten trivial grün — genau die Hälfte, die niemandem auffiel. Vor dem
 * Sperren muss darum gemessen feststehen, dass die Riegel wirklich am Rumpf
 * liegen (`body` auf `none`, `#root` ausgeblendet). Fehlt das, wird der Lauf ROT.
 *
 * WARUM DIE GEGENRICHTUNG DABEI IST. Wer die Riegel zu früh zurückzieht, macht
 * die App unter der Sperre wieder anfassbar — die Rückkehr des Befunds aus 1605.
 * Jede Lage prüft darum zugleich: nichts von der App und nichts aus der offenen
 * Überlagerung im Vorlese-Baum, die Überlagerung nicht zu sehen (ein Menü auf
 * z-[71] lag sonst sichtbar über der Konto-Sperre auf z-[70]), kein Fokus dorthin, kein erzwungenes Ereignis
 * mit Wirkung, und Esc schließt die Überlagerung unter der Sperre NICHT (das
 * wäre eine Bedienung der gesperrten App).
 *
 * UND NACH DEM ENTSPERREN müssen die Riegel zurück sein, sonst wäre die
 * Überlagerung danach nicht mehr modal. Gefahren beim Sicherheits-Gate — das
 * ist die Sperre, die sich zur Laufzeit ohne echten Wert wieder öffnen lässt.
 *
 * GRENZEN, benannt statt zugedeckt:
 *  - Die Selbst-Sperre des Kontos geht über einen Neustart zu
 *    (`SecuritySettingsTab`), die Geräte-Sperre ist unter `vite dev` nicht
 *    herstellbar (`lock-shield.spec.ts`). Mit offener Überlagerung sind beide
 *    hier nicht zu fahren; sie liegen in derselben Stillstellung.
 *  - Der Hintergrund-Wechsel wird über `visibilityState` nachgestellt, nicht
 *    über einen echten App-Wechsel. Der Leerlauf-Zeitgeber (60 s) nimmt danach
 *    denselben `onLock`-Weg.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const ANKER_TIMEOUT = 20_000;
const EREIGNIS_FENSTER_MS = 3_000;
const KOPFZEILE = '- banner';
const NOTFALL_KNOPF = 'Notfall';
const NOTFALL_TITEL = 'Notfall-Anlaufstellen';
const EBENE = '[data-app-overlay]';

type Ebene = {
  name: string;
  /** Macht die Überlagerung auf; danach steht sie sichtbar da. */
  oeffnen: (page: Page) => Promise<void>;
  /** Ein Text, der nur in der offenen Überlagerung im Vorlese-Baum steht. */
  baumMarke: string;
  /** Ein Knopf IN der Überlagerung, dessen Handler sie schließt. */
  zielWaehler: string;
};

const MENUE: Ebene = {
  name: 'Menü',
  oeffnen: async (page) => {
    await page.locator('button[aria-label="Menü"]').first().click();
    await expect(page.getByRole('menu')).toBeVisible({ timeout: ANKER_TIMEOUT });
  },
  baumMarke: 'menuitem "Einstellungen"',
  zielWaehler: '[role="menuitem"]',
};

const DIALOG: Ebene = {
  name: 'Dialog',
  oeffnen: async (page) => {
    // Nach dem Neuladen steht womöglich schon der Wetter-Bildschirm da — die
    // App öffnet den zuletzt besuchten wieder.
    const stadt = page.getByRole('button', { name: 'Stadt eingeben' });
    if (!(await stadt.isVisible())) {
      await page.getByRole('button', { name: 'Wetter öffnen — Standort wählen' }).click();
    }
    await stadt.click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: ANKER_TIMEOUT });
  },
  baumMarke: 'dialog "Standort suchen"',
  zielWaehler: '[role="dialog"] button[aria-label="Schließen"]',
};

type Sperre = {
  name: string;
  titel: string;
  zuziehen: (page: Page) => Promise<void>;
  /** Öffnet die Sperre zur Laufzeit wieder — `null`, wenn das ohne echten Wert nicht geht. */
  oeffnen: ((page: Page) => Promise<void>) | null;
};

const PIN: Sperre = {
  name: 'PIN-Sperre',
  titel: 'App gesperrt',
  zuziehen: (page) =>
    page.evaluate(() => {
      localStorage.setItem('aregoland_app_lock',
        JSON.stringify({ pin: { saltB64: 'c2FsdA==', hashB64: 'aGFzaA==', iters: 200000 } }));
      localStorage.setItem('aregoland_app_lock_auto',
        JSON.stringify({ idleEnabled: false, idleMs: 60_000, lockOnBackground: true }));
      Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
    }),
  oeffnen: null,
};

const GATE: Sperre = {
  name: 'Sicherheits-Gate',
  titel: 'Keine Internet-Verbindung',
  zuziehen: (page) =>
    page.evaluate(() => {
      localStorage.setItem('aregoland_security_lock', JSON.stringify({
        offlineLockEnabled: true, lastContactLockEnabled: false,
        lastContactWindowMs: 86_400_000, lastContactEudiEnabled: false,
      }));
      Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true });
      window.dispatchEvent(new Event('offline'));
    }),
  oeffnen: (page) =>
    page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { get: () => true, configurable: true });
      window.dispatchEvent(new CustomEvent('aregoland-security-contact'));
    }),
};

const KONTAKT: Sperre = {
  name: 'Kontakt-Riegel',
  titel: 'Zu lange ohne Verbindung',
  zuziehen: (page) =>
    page.evaluate(() => {
      localStorage.setItem('aregoland_security_lock', JSON.stringify({
        offlineLockEnabled: false, lastContactLockEnabled: true,
        lastContactWindowMs: 86_400_000, lastContactEudiEnabled: true,
      }));
      localStorage.setItem('aregoland_last_contact_locked', String(Date.now()));
      window.dispatchEvent(new CustomEvent('aregoland-security-lock-changed'));
    }),
  oeffnen: null,
};

/** Die Riegel am Rumpf, so wie eine offene Überlagerung sie hinterlässt. */
async function rumpf(page: Page): Promise<{ body: string; rootHidden: string | null; ebenen: number }> {
  return page.evaluate((ebene) => ({
    body: document.body.style.pointerEvents,
    rootHidden: document.getElementById('root')?.getAttribute('aria-hidden') ?? null,
    ebenen: document.querySelectorAll(ebene).length,
  }), EBENE);
}

/** Ein frischer Start ohne jede Sperre — der Ausgangspunkt jeder Lage. */
async function frisch(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const k of ['aregoland_app_lock', 'aregoland_app_lock_auto', 'aregoland_self_lock',
      'aregoland_security_lock', 'aregoland_last_contact_locked', 'aregoland_last_spot']) localStorage.removeItem(k);
    localStorage.setItem('aregoland_onboarding_done', '1');
  });
  await page.reload();
  await expect(page.locator('button[aria-label="Menü"]').first()).toBeVisible({ timeout: ANKER_TIMEOUT });
}

/** Erzwungenes Ereignis auf ein Ziel; Wirkung = die Zahl der Ebenen am Rumpf ändert sich. */
async function erzwungenesEreignis(page: Page, waehler: string): Promise<{ zielDa: boolean; wirkung: boolean }> {
  return page.evaluate(async ([w, ebene, fensterRoh]) => {
    const ziel = document.querySelector(w) as HTMLElement | null;
    if (!ziel) return { zielDa: false, wirkung: false };
    const vorher = document.querySelectorAll(ebene).length;
    ziel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    ziel.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    ziel.click();
    const frist = Date.now() + Number(fensterRoh);
    for (;;) {
      if (document.querySelectorAll(ebene).length !== vorher) return { zielDa: true, wirkung: true };
      if (Date.now() >= frist) return { zielDa: true, wirkung: false };
      await new Promise<void>((fertig) => setTimeout(fertig, 25));
    }
  }, [waehler, EBENE, String(EREIGNIS_FENSTER_MS)] as const);
}

async function lage(page: Page, sperre: Sperre, ebene: Ebene): Promise<void> {
  const name = `${sperre.name} über offenem ${ebene.name}`;
  await frisch(page);
  await ebene.oeffnen(page);

  // ── Anker: die Riegel liegen WIRKLICH am Rumpf ───────────────────────────
  const offen = await rumpf(page);
  expect(offen.body, `${name}: Anker — die offene Überlagerung muss den Rumpf sperren`).toBe('none');
  expect(offen.rootHidden, `${name}: Anker — die offene Überlagerung muss #root ausblenden`).toBe('true');

  await sperre.zuziehen(page);
  const notfall = page.getByRole('button', { name: NOTFALL_KNOPF, exact: false }).first();
  await expect(page.getByText(sperre.titel).first(), `${name}: Anker — die Sperre steht da`)
    .toBeVisible({ timeout: ANKER_TIMEOUT });
  expect((await rumpf(page)).ebenen, `${name}: Anker — die Überlagerung steht noch offen`).toBeGreaterThan(0);

  // ── 1. Der Sperr-Schirm ist zu treffen und steht unter keinem fremden aria-hidden
  const knopf = await page.evaluate((text) => {
    const b = [...document.querySelectorAll('button')].find((x) => (x.textContent ?? '').includes(text));
    if (!b) return null;
    const r = b.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return {
      pointerEvents: getComputedStyle(b).pointerEvents,
      getroffen: !!hit && b.contains(hit),
      ausgeblendet: !!b.closest('[aria-hidden="true"]'),
    };
  }, NOTFALL_KNOPF);
  expect(knopf, `${name}: der Notfall-Knopf muss im Dokument stehen`).not.toBeNull();
  expect(knopf!.pointerEvents, `${name}: der Notfall-Knopf darf keinen Druck verweigern`).toBe('auto');
  expect(knopf!.getroffen, `${name}: an der Stelle des Notfall-Knopfs muss er selbst liegen`).toBe(true);
  expect(knopf!.ausgeblendet, `${name}: der Sperr-Schirm darf unter keinem aria-hidden stehen`).toBe(false);
  const baum = await page.locator('body').ariaSnapshot();
  expect(baum, `${name}: der Notfall-Knopf muss im Vorlese-Baum stehen`).toContain(NOTFALL_KNOPF);

  // ── 2. Gegenrichtung: App und Überlagerung darunter bleiben still ─────────
  // Auch nicht zu SEHEN: ein Menü (z-[71]) lag sonst sichtbar über der
  // Konto-Sperre (z-[70]) — `inert` nimmt nur Fokus und Zeiger, nicht das Bild.
  await expect(
    page.locator(`${EBENE} [role="menu"], ${EBENE} [role="dialog"]`),
    `${name}: die Überlagerung darf über der Sperre nicht zu sehen sein`,
  ).toBeHidden();
  expect(baum, `${name}: die Kopfzeile darf nicht im Vorlese-Baum stehen`).not.toContain(KOPFZEILE);
  expect(baum, `${name}: die Überlagerung darf nicht im Vorlese-Baum stehen`).not.toContain(ebene.baumMarke);
  expect(
    await page.evaluate((w) => {
      const z = document.querySelector(w) as HTMLElement | null;
      if (!z) return null;
      z.focus();
      return document.activeElement === z;
    }, ebene.zielWaehler),
    `${name}: der Fokus darf nicht in die Überlagerung unter der Sperre wandern`,
  ).toBe(false);
  const ereignis = await erzwungenesEreignis(page, ebene.zielWaehler);
  expect(ereignis.zielDa, `${name}: das Ziel muss im Dokument liegen, sonst misst der Halt nichts`).toBe(true);
  expect(ereignis.wirkung, `${name}: ein erzwungenes Ereignis darf die Überlagerung nicht erreichen`).toBe(false);

  // ── 3. Tastatur: Tab bleibt im Sperr-Schirm, Esc bedient nichts darunter ──
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  expect(
    await page.evaluate((text) => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent ?? '').includes(text));
      const schirm = b?.closest('[role="dialog"],[role="alertdialog"]');
      return !!schirm && schirm.contains(document.activeElement);
    }, NOTFALL_KNOPF),
    `${name}: Tab muss im Sperr-Schirm bleiben`,
  ).toBe(true);
  const vorEsc = (await rumpf(page)).ebenen;
  await page.keyboard.press('Escape');
  await page.waitForTimeout(700);
  expect((await rumpf(page)).ebenen, `${name}: Esc darf die Überlagerung unter der Sperre nicht schließen`)
    .toBe(vorEsc);

  // ── 4. Der echte Klick auf „Notfall" geht auf (R3, R5) ────────────────────
  await notfall.click({ timeout: 5_000 });
  await expect(page.getByText(NOTFALL_TITEL).first(), `${name}: die Notfall-Hilfe muss aufgehen`)
    .toBeVisible({ timeout: ANKER_TIMEOUT });

  if (!sperre.oeffnen) return;

  // ── 5. Nach dem Entsperren ist die Überlagerung wieder modal ──────────────
  await sperre.oeffnen(page);
  await expect(page.getByText(sperre.titel).first()).toBeHidden({ timeout: ANKER_TIMEOUT });
  await expect(
    page.locator(`${EBENE} [role="menu"], ${EBENE} [role="dialog"]`).first(),
    `${name}: nach dem Entsperren ist die Überlagerung wieder zu sehen`,
  ).toBeVisible({ timeout: ANKER_TIMEOUT });
  const zurueck = await rumpf(page);
  expect(zurueck.body, `${name}: nach dem Entsperren sperrt die Überlagerung den Rumpf wieder`).toBe('none');
  expect(zurueck.rootHidden, `${name}: nach dem Entsperren blendet sie #root wieder aus`).toBe('true');
  await page.keyboard.press('Escape');
  // 2339: no navigation can land during this poll — the reload lives in frisch(), awaited, and
  // unlocking these three locks does not reload (the step before would fail on a gone overlay).
  await expect.poll(async () => (await rumpf(page)).ebenen, { timeout: ANKER_TIMEOUT }).toBe(0);
  const zu = await rumpf(page);
  expect(zu.body, `${name}: nach dem Schließen ist der Rumpf wieder frei`).toBe('');
  expect(zu.rootHidden, `${name}: nach dem Schließen ist #root wieder sichtbar`).toBeNull();
}

test('R3: eine Sperre über offener Überlagerung bleibt bedienbar, die App darunter still', async ({ useAccount }) => {
  test.setTimeout(300_000);
  const page = await useAccount('lock-shield');

  for (const ebene of [MENUE, DIALOG]) {
    for (const sperre of [PIN, GATE, KONTAKT]) {
      await lage(page, sperre, ebene);
    }
  }
  await frisch(page);
});
