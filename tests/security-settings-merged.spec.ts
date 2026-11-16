import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Der zusammengelegte Sicherheits-Bereich (Aufgabe 1011b, 2 Account Module.md
 * 2.8.6) an den echt gerenderten Seiten.
 *
 * Warum es diesen Test gibt: Dasselbe Thema lag auf zwei Seiten — PIN,
 * Biometrie und die Sperre bei Untätigkeit unter „App-Einstellungen", die
 * Verbindungs-Sperren und die Selbst-Sperre unter „Sicherheit". Wer sein Gerät
 * absichern wollte, fand die Hälfte nicht. Ein Umzug ist die Sorte Änderung,
 * die beim Lesen des Diffs richtig aussieht und trotzdem halb passiert (Karte
 * kopiert statt verschoben, Reihenfolge vertauscht, Hinweis am alten Platz
 * liegen geblieben). Darum wird hier BEIDES gemessen: dass der Sicherheits-
 * Bereich alles trägt UND dass die App-Einstellungen nichts mehr davon tragen.
 *
 * Geprüft wird:
 *   - alle fünf Schlösser stehen im Sicherheits-Bereich, in der festgelegten
 *     Reihenfolge (gerätenah → Verbindung → Selbst-Sperre → Links)
 *   - der Ehrlichkeits-Hinweis („dein Schlüssel liegt als Software vor") steht
 *     VOR den PIN/Biometrie-Karten und ist ohne Aufklappen sichtbar — er
 *     erklärt genau diese Schalter
 *   - der Hinweis folgt dem gemessenen Zustand des Schlüssels, nicht der
 *     Plattform (1842): Chip nur bei STRONGBOX/TEE, sonst die Warnung
 *   - die App-Einstellungen tragen kein Schloss mehr (kein Duplikat, kein Stub)
 *   - Akkordeon: nur eine Karte gleichzeitig offen, über die ganze Seite hinweg
 *     (die zugezogenen App-Sperre-Karten teilen sich den Zustand der Seite)
 *   - EAA: jedes Bedien-Element hat einen Screenreader-Namen, Tap-Ziel ab
 *     44×44 px, und die Karten sind mit der Tastatur zu öffnen
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#security-settings-merged-host';
/**
 * Die Kopfzeile einer Karte. `aria-expanded` allein trifft auch den Avatar-Knopf
 * im `AppHeader` („Menü") — nur die Aufklapper zeigen zusätzlich per
 * `aria-controls` auf ihren Inhalt.
 */
const CARD_HEADER = `${HOST} button[aria-expanded][aria-controls]`;

const de = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, '../src/i18n/locales/de.json'), 'utf8'),
) as { settings: Record<string, string>; appLock: Record<string, string> };

/**
 * Die Soll-Reihenfolge der Karten, aus der Sprachdatei gezogen statt abgetippt —
 * sonst prüfte der Test bei jeder Text-Änderung an der falschen Stelle rot.
 *
 * Die Reihenfolge selbst ist die Aussage der Aufgabe: erst das Gerätenahe
 * (Biometrie, PIN, Untätigkeit), dann die Verbindungs-Sperren, dann das
 * Entsperr-Geheimnis und die Selbst-Sperre, und ganz unten die Link-Schalter —
 * anderes Thema.
 *
 * Das Entsperr-Geheimnis (1061) steht VOR der Selbst-Sperre, weil es ihre
 * Voraussetzung ist: es ist der Wert, mit dem eine Sperre wieder aufgeht. Wer
 * keinen hat und keinen kennt, soll nichts zusperren.
 */
const EXPECTED_ORDER = [
  de.appLock.settingsBioTitle,
  de.appLock.settingsPinTitle,
  de.appLock.settingsAutoTitle,
  de.settings.securityLockOfflineTitle,
  de.settings.securityLockLastContactTitle,
  de.settings.unlockSecretTitle,
  de.settings.selfLockTitle,
  de.settings.allowLinksTitle,
  de.settings.linkSafetyTitle,
];

/** Die drei Karten, die aus den App-Einstellungen verschwinden mussten. */
const MOVED_AWAY = [
  de.appLock.settingsBioTitle,
  de.appLock.settingsPinTitle,
  de.appLock.settingsAutoTitle,
];

type MountOptions = Parameters<typeof import('./security-settings-merged.mount')['mountSecurity']>[0];

async function mount(page: Page, which: 'security' | 'appSettings', opts: MountOptions): Promise<void> {
  await page.goto('/');
  await page.evaluate(
    async ({ which: w, opts: o }) => {
      let m: typeof import('./security-settings-merged.mount');
      try {
        m = await import('/tests/security-settings-merged.mount.ts');
      } catch (e) {
        // Gegen einen Dev-Server aus einem FREMDEN Arbeitsordner schützt
        // tests/assert-own-dev-server.ts (globalSetup). Dieser Zweig bleibt als
        // lokales Netz: fehlt der Mount-Helfer, liefert der SPA-Fallback
        // index.html mit HTTP 200, und der Import platzt erst beim Auswerten.
        throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
      }
      if (w === 'security') await m.mountSecurity(o);
      else await m.mountAppSettings(o);
    },
    { which, opts },
  );
  await page.waitForSelector(`${HOST} button`, { state: 'visible' });
}

/** Die Karten-Titel in DOM-Reihenfolge — das ist zugleich die Lese-Reihenfolge. */
async function cardTitles(page: Page): Promise<string[]> {
  return page.$$eval(CARD_HEADER, (nodes) => nodes.map((n) => (n.textContent ?? '').trim()));
}

/**
 * Karte aufklappen und warten, bis sie WIRKLICH steht.
 *
 * Nicht nur `aria-expanded="true"`: die Karte fährt animiert auf (ui/motion,
 * 0.18 s Höhe). Mitten darin ist der Inhalt weder vollständig gerendert noch in
 * seiner Endgröße — ein 44-px-Schalter misst dann 42 px, und die 44×44-Prüfung
 * schlüge fälschlich an. Gewartet wird darum, bis die Höhe zwischen zwei
 * Messungen gleich bleibt.
 */
async function openCard(page: Page, index: number): Promise<void> {
  const header = page.locator(CARD_HEADER).nth(index);
  await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'true');

  const panelId = await header.getAttribute('aria-controls');
  const panel = page.locator(`[id="${panelId}"]`);
  await panel.waitFor({ state: 'visible' });
  await expect
    .poll(async () => {
      const before = (await panel.boundingBox())?.height ?? -1;
      await page.waitForTimeout(80);
      const after = (await panel.boundingBox())?.height ?? -2;
      return before === after && after > 0;
    })
    .toBe(true);
}

test.describe('Sicherheits-Bereich — zusammengelegt', () => {
  test('trägt alle fünf Schlösser in der festgelegten Reihenfolge', async ({ page }) => {
    await mount(page, 'security', { language: 'de' });
    expect(await cardTitles(page)).toEqual(EXPECTED_ORDER);
  });

  test('Ehrlichkeits-Hinweis steht ohne Aufklappen über PIN/Biometrie', async ({ page }) => {
    await mount(page, 'security', { language: 'de' });

    // Im Browser (kein Android-Keystore) ist es der Software-Hinweis. Er darf
    // NICHT in einer Karte stecken: zugeklappt wäre er unsichtbar, und dann
    // richtet man PIN und Biometrie ein, ohne zu erfahren, was sie hier wert
    // sind.
    const notice = page.locator(HOST).getByText(de.settings.securityKeySoftware);
    await expect(notice).toBeVisible();

    // „Über PIN/Biometrie" wörtlich genommen: der Hinweis liegt auf dem Schirm
    // höher als die erste Karte (Biometrie). Gemessen statt aus der DOM-Ordnung
    // geschlossen — der Nutzer sieht die Position, nicht die Knotenfolge.
    const noticeBox = await notice.boundingBox();
    const firstCardBox = await page.locator(CARD_HEADER).first().boundingBox();
    expect(noticeBox, 'Ehrlichkeits-Hinweis nicht gefunden').not.toBeNull();
    expect(firstCardBox, 'Erste Karte nicht gefunden').not.toBeNull();
    expect(
      noticeBox!.y,
      'Ehrlichkeits-Hinweis steht nicht über der Biometrie-Karte',
    ).toBeLessThan(firstCardBox!.y);

    // Und die erste Karte ist wirklich Biometrie — sonst erklärte der Hinweis
    // wieder etwas anderes als das, was direkt darunter steht.
    expect((await cardTitles(page))[0]).toBe(de.appLock.settingsBioTitle);
  });

  // 1842: which notice stands is read off the key, never off the shell. A
  // Keystore key whose chip is not confirmed must not get the chip sentence.
  const KEY_CASES: Array<[string, MountOptions['identity'], string]> = [
    ['Chip, an Entsperren gebunden', { keyType: 'android-keystore', hardwareSecurityLevel: 'strongbox', hardwareUnlockRequired: true }, 'securityKeyChipUnlock'],
    ['Chip, nicht gebunden', { keyType: 'android-keystore', hardwareSecurityLevel: 'tee', hardwareUnlockRequired: false }, 'securityKeyChipLocked'],
    ['Chip, Bindung nie gemeldet', { keyType: 'android-keystore', hardwareSecurityLevel: 'tee' }, 'securityKeyChip'],
    ['Keystore meldet SOFTWARE', { keyType: 'android-keystore', hardwareSecurityLevel: 'software', hardwareUnlockRequired: true }, 'securityKeyUnconfirmed'],
    ['Keystore meldet UNKNOWN', { keyType: 'android-keystore', hardwareSecurityLevel: 'unknown' }, 'securityKeyUnconfirmed'],
    ['Passkey', { keyType: 'webauthn' }, 'securityKeyPasskey'],
  ];
  for (const [name, identity, key] of KEY_CASES) {
    test(`Schlüssel-Hinweis folgt dem Schlüssel: ${name}`, async ({ page }) => {
      await mount(page, 'security', { language: 'de', identity });
      await expect(page.locator(HOST).getByText(de.settings[key], { exact: true })).toBeVisible();
      // Exactly one notice, and never a chip sentence where the chip is not confirmed.
      const chipTexts = ['securityKeyChipUnlock', 'securityKeyChipLocked', 'securityKeyChip']
        .filter((k) => k !== key)
        .map((k) => de.settings[k]);
      for (const other of chipTexts) {
        await expect(page.locator(HOST).getByText(other, { exact: true })).toHaveCount(0);
      }
    });
  }

  test('Akkordeon: nur eine Karte gleichzeitig offen — auch über die zugezogenen hinweg', async ({ page }) => {
    await mount(page, 'security', { language: 'de' });
    const headers = page.locator(CARD_HEADER);

    // Eine zugezogene Karte (PIN, aus den App-Einstellungen) …
    await headers.nth(1).click();
    await expect(headers.nth(1)).toHaveAttribute('aria-expanded', 'true');

    // … und dann eine der alteingesessenen (Selbst-Sperre): die erste muss zu
    // sein. Sonst hätten die zwei Gruppen zwei getrennte Akkordeon-Zustände,
    // und die Seite klappte an zwei Stellen gleichzeitig auf.
    await headers.nth(5).click();
    await expect(headers.nth(5)).toHaveAttribute('aria-expanded', 'true');
    await expect(headers.nth(1)).toHaveAttribute('aria-expanded', 'false');
  });
});

test.describe('App-Einstellungen — Schlösser sind weg', () => {
  test('trägt keine der drei App-Sperre-Karten mehr', async ({ page }) => {
    await mount(page, 'appSettings', { language: 'de', pin: true, biometric: true });
    // 4937l: the page has no folding cards any more, only open groups — their
    // heads (h3) are the titles here.
    const titles = (await page.locator(`${HOST} section > div > h3`).allTextContents()).map((x) => x.trim());

    // Untergrenze: ohne sie wäre „keine Sperr-Karte da" auf einer kaputten,
    // leeren Seite trivial erfüllt. Allgemein + Kacheln + Wetter stehen dort.
    expect(titles.length).toBeGreaterThanOrEqual(3);
    for (const gone of MOVED_AWAY) {
      expect(titles, `Sperr-Karte „${gone}" steht noch in den App-Einstellungen`).not.toContain(gone);
    }

    // Auch kein Verweis-Stub im Fließtext — wer die Sperre sucht, findet sie
    // über den Sicherheits-Eintrag, nicht über einen zweiten Halbsatz hier.
    const text = (await page.locator(HOST).textContent()) ?? '';
    expect(text).not.toContain('App-Sperre');
  });
});

interface Control {
  name: string;
  tag: string;
  w: number;
  h: number;
}

/** Name und Tap-Ziel jedes Bedien-Elements des Bereichs. */
async function controls(page: Page): Promise<Control[]> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`Nicht gemountet: ${sel}`);
    return [...el.querySelectorAll('button, input')].map((n) => {
      const r = n.getBoundingClientRect();
      // Eingabefelder tragen ihren Namen teils über das verknüpfte <label>.
      const labelled = n.id ? document.querySelector(`label[for="${n.id}"]`) : null;
      return {
        name: (n.getAttribute('aria-label') ?? labelled?.textContent ?? n.textContent ?? '').trim(),
        tag: n.tagName.toLowerCase(),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    });
  }, HOST);
}

function expectAccessible(found: Control[], atLeast: number): void {
  // Untergrenze: ohne sie wäre „alle haben einen Namen" auf einer leeren Seite
  // trivial erfüllt.
  expect(found.length).toBeGreaterThanOrEqual(atLeast);
  for (const c of found) {
    expect(c.name, `Bedien-Element ohne Screenreader-Namen: ${JSON.stringify(c)}`).not.toBe('');
    expect(c.w, `Tap-Ziel zu schmal: ${JSON.stringify(c)}`).toBeGreaterThanOrEqual(44);
    expect(c.h, `Tap-Ziel zu flach: ${JSON.stringify(c)}`).toBeGreaterThanOrEqual(44);
  }
}

test.describe('Sicherheits-Bereich — EAA', () => {
  test('zugeklappt: jedes Bedien-Element hat Namen und Tap-Ziel ab 44×44', async ({ page }) => {
    await mount(page, 'security', { language: 'de' });
    // Acht Karten-Köpfe + „Zurück" und „Menü" aus der Kopfzeile.
    expectAccessible(await controls(page), 10);
  });

  test('offene Karten: Schalter und Zeitfeld tragen Namen und Tap-Ziel', async ({ page }) => {
    // Beide inhaltsreichen Karten einmal aufmachen: die Auto-Sperre (zwei
    // Schalter + Zeitfeld + drei Einheiten-Pillen) und die Tage-Sperre (Schalter
    // + Zeitfeld + Pillen). Zugeklappt gäbe keine von beiden ihre Bedien-
    // Elemente her — dort ist EAA nicht zu messen.
    await mount(page, 'security', {
      language: 'de',
      pin: true,
      auto: { idleEnabled: true },
      lastContactLock: true,
    });

    await openCard(page, 2);
    expectAccessible(await controls(page), 16);

    // Akkordeon: die Auto-Karte schließt dabei wieder, darum eins weniger.
    await openCard(page, 4);
    expectAccessible(await controls(page), 15);
  });

  test('Tastatur: eine Karte lässt sich ohne Maus öffnen', async ({ page }) => {
    await mount(page, 'security', { language: 'de' });
    const first = page.locator(CARD_HEADER).first();
    await first.focus();
    await expect(first).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(first).toHaveAttribute('aria-expanded', 'true');
  });
});
