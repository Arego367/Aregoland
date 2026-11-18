import { test, expect, type Page } from '@playwright/test';

/**
 * Der Sperr-Hinweis an einer vom Verwalter festgesetzten Einstellung
 * (Aufgabe 989) an zwei echt gerenderten Einstellungs-Flächen.
 *
 * Warum es diesen Test gibt: Aras (959g) — „Kind sieht sich diese Einstellung
 * aber die für ihn ausgegraut ist, dann sollte er ein kleines Hinweis sehen …
 * von seinem Verwalter (Name des Verwalters) gesperrt". Drei Dinge müssen dafür
 * gleichzeitig stimmen, und keines davon fällt beim Lesen des Codes auf:
 *
 *   1. Der Schalter steht SICHTBAR da und ist trotzdem nicht bedienbar — ein
 *      still verschluckter Klick liest sich als kaputt und ist für Sprachausgabe
 *      und Tastatur überhaupt nicht wahrnehmbar.
 *   2. Der Hinweis nennt den NAMEN aus dem lokalen Kontakt-Eintrag. Kennt das
 *      Gerät den Verwalter nicht, steht dort „dein Verwalter" — nie eine rohe
 *      Kennung (439k).
 *   3. Ohne Vorgabe sieht die Seite aus wie vorher: kein Hinweis, nichts
 *      gesperrt. Ein Hinweis auf Vorrat wäre schlimmer als keiner.
 *
 * Dazu die Barrierefreiheits-Zusagen an den neuen Flächen (R5): jedes
 * Bedien-Element trägt einen Screenreader-Namen, Tap-Ziele ≥ 44×44 px.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#guardian-lock-host';
const GUARDIAN_NAME = 'Mama';

type MountOptions = Parameters<typeof import('./guardian-lock-notice.mount')['mountGuardianLock']>[0];

async function mount(page: Page, opts: MountOptions): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (o) => {
    let m: typeof import('./guardian-lock-notice.mount');
    try {
      m = await import('/tests/guardian-lock-notice.mount.ts');
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountGuardianLock(o);
  }, opts);
  await page.waitForSelector(`${HOST} button`, { state: 'visible' });
}

/** Alles, was der Bereich ausgibt — sichtbar wie vorgelesen. */
async function shownText(page: Page): Promise<string> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`Nicht gemountet: ${sel}`);
    const parts = [el.textContent ?? ''];
    for (const attr of ['aria-label', 'title']) {
      el.querySelectorAll(`[${attr}]`).forEach((n) => parts.push(n.getAttribute(attr) ?? ''));
    }
    return parts.join('\n');
  }, HOST);
}

/** Öffnet eine Struktur-A-Karte über ihren Aufklapp-Knopf (nur eine ist offen). */
async function openCard(page: Page, title: string): Promise<void> {
  // 4950f: Haus has no collapsible cards any more — the locked switch stands
  // open in the group „Alle Häuser".
  if (title === '„Gefällt mir“ im Haus') {
    await expect(page.locator(HOST).getByRole('switch', { name: title })).toBeVisible();
    return;
  }
  // 4951f: Welt neither — the locked group „Welt" stands open above ALLGEMEIN.
  if (title === 'Welt') {
    await seeGroup(page, title);
    return;
  }
  const header = page.locator(`${HOST} button[aria-expanded]`, { hasText: title }).first();
  if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'true');
}

/**
 * 4943g: Benachrichtigungen has no collapsible cards any more — every group
 * stands open under its head (h3). This only checks the head is there.
 */
async function seeGroup(page: Page, title: string): Promise<void> {
  await expect(page.locator(`${HOST} h3`, { hasText: title }).first()).toBeVisible();
}

/**
 * Die vier Grund-Schalter der Benachrichtigungen (role=switch). 4943g: in page
 * order push, sounds (Grundeinstellungen), messages, calls (Benachrichtigen bei).
 */
function switches(page: Page) {
  return page.locator(`${HOST} [role="switch"]`);
}

test.describe('Verwalter-Sperre — Benachrichtigungen', () => {
  test('gesetzt: sichtbar, gesperrt, mit Namen des Verwalters', async ({ page }) => {
    await mount(page, { screen: 'notifications', child: true, locked: true });
    await seeGroup(page, 'Grundeinstellungen');

    const text = await shownText(page);
    // Der Hinweis steht da — mit dem Namen aus dem lokalen Kontakt-Eintrag.
    expect(text).toContain('Dein Verwalter entscheidet, worüber du Bescheid bekommst.');
    expect(text).toContain(`Eingestellt von ${GUARDIAN_NAME}.`);
    // Die rohe Kennung darf nirgends auftauchen.
    expect(text).not.toContain('guardian-mama-1');

    // Die vier Grund-Schalter sind sichtbar UND gesperrt — nicht weggeblendet.
    const basics = switches(page);
    const count = await basics.count();
    expect(count).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < 4; i++) {
      const sw = basics.nth(i);
      await expect(sw).toBeVisible();
      await expect(sw).toBeDisabled();
    }
    // Der Zustand wird angesagt, nicht nur gemalt: der Master-Schalter steht auf
    // „aus", weil der Verwalter push=false gesetzt hat.
    await expect(basics.nth(0)).toHaveAttribute('aria-checked', 'false');

    // Ein Tipp auf den gesperrten Schalter ändert nichts (kein still
    // verschluckter Klick, der den Wert doch umlegt).
    // 4943g: nth(2) is „Nachrichten" (set to true by the guardian).
    await basics.nth(2).click({ force: true });
    await expect(basics.nth(2)).toHaveAttribute('aria-checked', 'true');

    // Ruhezeiten: eigener Hinweis in seiner eigenen Karte, ebenfalls mit Namen.
    await seeGroup(page, 'Ruhezeiten');
    const quietText = await shownText(page);
    expect(quietText).toContain('Dein Verwalter hat Ruhezeiten für dich festgelegt.');
    expect(quietText).toContain(`Eingestellt von ${GUARDIAN_NAME}.`);
  });

  test('nicht gesetzt: Seite wie bisher — kein Hinweis, nichts gesperrt', async ({ page }) => {
    await mount(page, { screen: 'notifications', child: true, locked: false });
    await seeGroup(page, 'Grundeinstellungen');

    const text = await shownText(page);
    expect(text).not.toContain('Eingestellt von');
    expect(text).not.toContain('Dein Verwalter entscheidet, worüber du Bescheid bekommst.');
    await expect(switches(page).nth(0)).toBeEnabled();
  });

  test('Erwachsener: nie eine Verwalter-Sperre', async ({ page }) => {
    await mount(page, { screen: 'notifications', child: false, locked: true });
    await seeGroup(page, 'Grundeinstellungen');

    const text = await shownText(page);
    expect(text).not.toContain('Eingestellt von');
    await expect(switches(page).nth(0)).toBeEnabled();
  });

  test('ab FSK 12 fällt die Sperre (987)', async ({ page }) => {
    await mount(page, { screen: 'notifications', child: true, locked: true, fsk: 12 });
    await seeGroup(page, 'Grundeinstellungen');

    const text = await shownText(page);
    expect(text).not.toContain('Eingestellt von');
    await expect(switches(page).nth(0)).toBeEnabled();
  });

  test('unbekannter Verwalter: „dein Verwalter" statt einer Kennung', async ({ page }) => {
    await mount(page, { screen: 'notifications', child: true, locked: true, guardianKnown: false });
    await seeGroup(page, 'Grundeinstellungen');

    const text = await shownText(page);
    expect(text).toContain('Eingestellt von deinem Verwalter.');
    expect(text).not.toContain('guardian-mama-1');
  });
});

test.describe('Verwalter-Sperre — Startseite', () => {
  test('gesetzte Startseite: Auswahl sichtbar, gesperrt, Wahl bleibt markiert', async ({ page }) => {
    await mount(page, { screen: 'startScreen', child: true, locked: true });

    const text = await shownText(page);
    expect(text).toContain('Dein Verwalter hat deinen Start-Bildschirm eingestellt.');
    expect(text).toContain(`Eingestellt von ${GUARDIAN_NAME}.`);

    // 4937l: „App öffnet mit" is a selection field — locked = the field itself
    // is disabled, and it still shows the guardian's choice („Alltag" = calendar):
    // gesperrt heißt nicht, dass die Seite ihren Stand vergisst.
    const field = page.locator(`${HOST} #start-screen-field`);
    await expect(field).toBeDisabled();
    await expect(field).toContainText('Alltag');

    // Ein Tipp öffnet keine Liste und verschiebt die Wahl nicht.
    await field.click({ force: true });
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(field).toContainText('Alltag');
  });

  test('nicht gesetzt: Auswahl bedienbar, kein Hinweis', async ({ page }) => {
    await mount(page, { screen: 'startScreen', child: true, locked: false });

    const text = await shownText(page);
    expect(text).not.toContain('Eingestellt von');
    const field = page.locator(`${HOST} #start-screen-field`);
    await expect(field).toBeEnabled();
    await field.click();
    await expect(page.getByRole('menu').getByRole('menuitemradio').first()).toBeVisible();
  });
});

/**
 * Die Kategorien, für die es beim Kind bisher GAR KEINEN sichtbaren Schalter
 * gab: Welt, Gefällt-mir im Haus. Der Verwalter-Hebel wirkte unsichtbar (der
 * Knopf war einfach weg) — genau der Fall aus 959g. Die Karte erscheint nur,
 * wenn er die Kategorie wirklich gesetzt hat. (Anrufen stand hier auch; den
 * Schalter gibt es seit 4703 nicht mehr — Test darunter.)
 */
test.describe('Verwalter-Sperre — Flächen ohne bisherigen Schalter', () => {
  const cases = [
    { screen: 'world' as const, card: 'Welt', hint: 'Dein Verwalter entscheidet, was du in der Welt sehen darfst.' },
    { screen: 'haus' as const, card: '„Gefällt mir“ im Haus', hint: 'Dein Verwalter entscheidet, ob du im Haus „Gefällt mir“ siehst.' },
  ];

  for (const c of cases) {
    test(`${c.screen}: gesetzt → sichtbare, gesperrte Karte mit Namen`, async ({ page }) => {
      await mount(page, { screen: c.screen, child: true, locked: true });
      await openCard(page, c.card);

      const text = await shownText(page);
      expect(text).toContain(c.hint);
      expect(text).toContain(`Eingestellt von ${GUARDIAN_NAME}.`);
      expect(text).not.toContain('guardian-mama-1');

      // Was in der Karte steht, ist zu sehen — aber nicht zu bedienen.
      // 4950f: Haus shows its groups open — the transfer pills beside the
      // locked group are the child's own, so only the locked switches count.
      // 4951f: Welt shows ALLGEMEIN open below the locked group — the child's
      // own choices there stay usable, so only the locked group counts.
      const controls = c.screen === 'haus'
        ? page.locator(`${HOST} [role="switch"]:visible`)
        : c.screen === 'world'
          ? page.locator(`${HOST} #world-settings-guardian [role="radio"]:visible`)
          : page.locator(`${HOST} [role="switch"]:visible, ${HOST} [role="radio"]:visible`);
      const total = await controls.count();
      expect(total).toBeGreaterThan(0);
      for (let i = 0; i < total; i++) await expect(controls.nth(i)).toBeDisabled();
    });

    test(`${c.screen}: nicht gesetzt → die Karte gibt es gar nicht`, async ({ page }) => {
      await mount(page, { screen: c.screen, child: true, locked: false });
      const text = await shownText(page);
      // 4950f: in Haus the row stands open by default (see below), with its
      // notice — so the name check holds for the other screens only.
      if (c.screen !== 'haus') expect(text).not.toContain('Eingestellt von');
      // Ausnahme Haus: „Gefällt mir" ist ab Werk zu, bis der Verwalter freigibt
      // (552h) — die Karte steht dort auch ohne Zustellung, mit dem allgemeinen
      // Hinweis. Für die Welt darf ohne Vorgabe nichts erscheinen.
      if (c.screen !== 'haus') expect(text).not.toContain(c.hint);
    });
  }

  // 4703 (Aras 4703d): der Verwalter-Schalter „Anrufe" ist ausgebaut — auch mit
  // allen Merkern gesetzt steht in Einstellungen → Menschen keine Karte dazu.
  test('menschen: keine Anruf-Karte mehr, auch mit gesetzten Merkern', async ({ page }) => {
    await mount(page, { screen: 'menschen', child: true, locked: true });
    const text = await shownText(page);
    expect(text).not.toContain('Anrufen');
    expect(text).not.toContain('ob du anrufen und angerufen werden darfst');
  });
});

test.describe('Barrierefreiheit an den gesperrten Flächen (R5)', () => {
  test('jedes Bedien-Element hat einen Namen, Tap-Ziele ≥ 44 px', async ({ page }) => {
    await mount(page, { screen: 'notifications', child: true, locked: true });
    await seeGroup(page, 'Grundeinstellungen');

    const problems = await page.evaluate((sel) => {
      const root = document.querySelector(sel);
      if (!root) throw new Error('nicht gemountet');
      const bad: string[] = [];
      root.querySelectorAll('button, [role="switch"], [role="radio"], a[href]').forEach((el) => {
        const node = el as HTMLElement;
        // Nur wirklich sichtbare Elemente messen (zugeklappte Karten zählen nicht).
        const box = node.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) return;
        const name = (node.getAttribute('aria-label') ?? node.textContent ?? '').trim();
        if (!name) bad.push(`ohne Namen: ${node.outerHTML.slice(0, 90)}`);
        if (box.width < 44 || box.height < 44) {
          bad.push(`zu klein (${Math.round(box.width)}×${Math.round(box.height)}): ${name || node.outerHTML.slice(0, 60)}`);
        }
      });
      return bad;
    }, HOST);

    expect(problems).toEqual([]);
  });
});
