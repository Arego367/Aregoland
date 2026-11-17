import { test, expect, type Page } from '@playwright/test';

/**
 * Die Einstellung „Links auf Gefahren prüfen" (Aufgabe 866, 2 Account
 * Module.md → Sicherheit) an der echt gerenderten `SecuritySettingsTab`.
 *
 * Warum es diesen Test gibt: An diesem Schalter hängt eine ZUSAGE an den
 * Nutzer, die man dem Code nicht ansieht — „standardmäßig wird nichts geladen".
 * Bricht die (etwa weil ein Effekt den Abruf beim Rendern anstößt), zieht die
 * App ungefragt Megabyte bei fremden Servern; niemand merkt es beim Lesen des
 * Codes. Genauso wenig sieht man dem Code an, ob die Liste nach dem Laden
 * WIRKLICH in der Ablage landet oder nur die Anzeige so tut.
 *
 * Geprüft wird:
 *   - Standard AUS, und im Aus-Zustand geht KEIN einziger Abruf raus
 *   - die Platz-Angabe steht da, BEVOR man anschaltet
 *   - Anschalten lädt genau die zwei freigegebenen Quellen — und sonst nichts
 *   - das Geladene liegt danach wirklich in der Geräte-Ablage (IndexedDB)
 *   - „Löschen" räumt Anzeige UND Ablage
 *   - scheitert der Abruf, wird das gesagt statt Schutz vorzutäuschen
 *   - Schalter AN ohne Liste (Zweitgerät-Fall: der Schalter wandert mit, die
 *     Liste nicht) zeigt den Lade-Knopf statt stiller Wirkungslosigkeit
 *   - alter Bestand (866c) wird benannt und lässt sich auffrischen
 *   - jedes Bedien-Element trägt einen Screenreader-Namen   → WCAG 4.1.2
 *   - Tap-Ziele mindestens 44×44 px                         → EAA
 *
 * Der Netz-Abruf ist im Mount-Helfer durch eine Attrappe ersetzt (kleine Listen
 * im echten Format) — geprüft wird das Gerüst, nicht fremde Erreichbarkeit.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

type MountOptions = Parameters<
  typeof import('./link-safety-settings.mount')['mountLinkSafetySettings']
>[0];

/** The group head of the links card (4944f: no accordion any more). */
const GROUP_TITLE = 'Links';
/** Ein Listen-Abruf über unseren Server (3410, signaling-server/link-lists-proxy.js). */
const LIST_URL = /\/lists\/(phishing-database|urlhaus)$/;

async function mount(page: Page, opts: MountOptions): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (o) => {
    const m = await import('/tests/link-safety-settings.mount.ts');
    await m.mountLinkSafetySettings(o);
  }, opts);
  // 4944f: the card stands open, nothing to unfold.
  await page.getByRole('switch', { name: /Adressen gegen Gefahren-Listen prüfen/ }).waitFor();
}

/**
 * Adressen, die die Seite tatsächlich abgerufen hat (der Mount-Helfer schreibt
 * jeden `fetch` mit). Nur so lässt sich „es geht NICHTS raus" wirklich prüfen.
 */
/** Ältester Lade-Zeitpunkt aus der Übersicht — steigt nur beim echten Auffrischen. */
async function fetchedAt(page: Page): Promise<number> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('aregoland_link_safety_lists');
    const entries = raw ? (JSON.parse(raw) as { fetchedAt: number }[]) : [];
    return entries.length > 0 ? Math.min(...entries.map(e => e.fetchedAt)) : 0;
  });
}

async function requestedUrls(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const m = await import('/tests/link-safety-settings.mount.ts');
    return m.getFetchedUrls();
  });
}

test.describe('Link-Sicherheitsprüfung — Einstellung', () => {
  test('Standard AUS: Platz-Angabe sichtbar, kein Abruf', async ({ page }) => {
    await mount(page, { language: 'de' });

    const toggle = page.getByRole('switch', { name: /Adressen gegen Gefahren-Listen prüfen/ });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');

    // Die Platz-Angabe muss VOR dem Anschalten dastehen (Zusage aus 866a;
    // 4944f: as the short line „etwa 4 MB" under the switch).
    await expect(page.getByText(/^etwa 4 MB$/)).toBeVisible();

    // Und es darf NICHTS geladen worden sein.
    const urls = await requestedUrls(page);
    expect(urls.filter(u => LIST_URL.test(u))).toEqual([]);

    // Kein „geladen"-Zustand, kein Löschen-Knopf.
    await expect(page.getByText(/liegen auf diesem Gerät/)).toHaveCount(0);
  });

  // Die Zeile nennt, woher die Listen kommen — geladen wird seit 3410 über
  // unseren Server, der sie dort holt.
  test('Quellen-Zeile nennt die Hosts der Anbieter', async ({ page }) => {
    await mount(page, { language: 'de' });
    const line = page.getByText(/^Quellen:/);
    await expect(line).toContainText('raw.githubusercontent.com');
    await expect(line).toContainText('malware-filter.gitlab.io');
  });

  test('Anschalten lädt genau die zwei Quellen und legt sie ab', async ({ page }) => {
    await mount(page, { language: 'de' });

    await page.getByRole('switch', { name: /Adressen gegen Gefahren-Listen prüfen/ }).click();

    // Anzeige: der Bestand steht da (7 Hosts aus den Attrappen-Listen).
    await expect(page.getByText(/liegen auf diesem Gerät/)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Geladen am/)).toBeVisible();

    // Genau die zwei freigegebenen Quellen, über unseren Server (3410) — kein
    // Abruf direkt bei GitHub/GitLab.
    const all = await requestedUrls(page);
    const urls = all.filter(u => LIST_URL.test(u));
    expect(urls).toHaveLength(2);
    expect(urls.some(u => u.endsWith('/lists/phishing-database'))).toBe(true);
    expect(urls.some(u => u.endsWith('/lists/urlhaus'))).toBe(true);
    expect(all.filter(u => /githubusercontent|gitlab\.io/.test(u))).toEqual([]);

    // Ablage: liegt wirklich etwas auf dem Gerät?
    const stored = await page.evaluate(async () => {
      const m = await import('/tests/link-safety-settings.mount.ts');
      return m.readStoredLists();
    });
    expect(stored.ids).toEqual(['phishing-database', 'urlhaus']);
    expect(stored.totalSlots).toBeGreaterThan(0);
  });

  test('Löschen räumt Anzeige und Ablage', async ({ page }) => {
    await mount(page, { language: 'de' });
    await page.getByRole('switch', { name: /Adressen gegen Gefahren-Listen prüfen/ }).click();
    await expect(page.getByText(/liegen auf diesem Gerät/)).toBeVisible({ timeout: 10_000 });

    await page.getByRole('button', { name: 'Löschen' }).click();

    await expect(page.getByText(/liegen auf diesem Gerät/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Laden' })).toBeVisible();

    const stored = await page.evaluate(async () => {
      const m = await import('/tests/link-safety-settings.mount.ts');
      return m.readStoredLists();
    });
    expect(stored.ids).toEqual([]);
  });

  test('Schalter an ohne Liste (Zweitgerät): Lade-Knopf statt stiller Wirkungslosigkeit', async ({ page }) => {
    await mount(page, { language: 'de', enabled: true });

    // Der Schalter ist an (kam per Geräteabgleich), die Liste ist es nicht —
    // und es wird NICHT von selbst geladen.
    await expect(
      page.getByRole('switch', { name: /Adressen gegen Gefahren-Listen prüfen/ }),
    ).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText(/Auf diesem Gerät liegt noch keine Liste/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Laden' })).toBeVisible();
    expect((await requestedUrls(page)).filter(u => LIST_URL.test(u))).toEqual([]);

    // Erst der Knopf löst den Abruf aus.
    await page.getByRole('button', { name: 'Laden' }).click();
    await expect(page.getByText(/liegen auf diesem Gerät/)).toBeVisible({ timeout: 10_000 });
  });

  test('Abruf scheitert: es wird gesagt, nicht Schutz vorgetäuscht', async ({ page }) => {
    await mount(page, { language: 'de', enabled: true, fetchOutcome: 'fail' });

    await page.getByRole('button', { name: 'Laden' }).click();

    await expect(page.getByText(/konnten nicht geladen werden/)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/liegen auf diesem Gerät/)).toHaveCount(0);
  });

  test('alter Bestand: Hinweis plus Auffrisch-Zeile in der Einstellung', async ({ page }) => {
    await mount(page, { language: 'de', enabled: true, withLists: true, ageDays: 12 });

    await expect(page.getByText(/Die Listen sind 12 Tage alt/)).toBeVisible();

    const before = await fetchedAt(page);
    await page.getByRole('button', { name: 'Auffrischen' }).click();

    // Auf den ECHTEN Abschluss warten, nicht auf das Verschwinden des Hinweises:
    // der ist schon weg, solange geladen wird — die Übersicht ist dann noch alt.
    await expect.poll(() => fetchedAt(page), { timeout: 10_000 }).toBeGreaterThan(before);
    await expect(page.getByText(/Die Listen sind 12 Tage alt/)).toHaveCount(0);
  });

  test('EAA: Screenreader-Namen und Tap-Ziele', async ({ page }) => {
    await mount(page, { language: 'de', enabled: true });

    // Jedes Bedien-Element in der Karte hat einen Namen und ein Ziel ≥ 44 px.
    const problems = await page.evaluate((groupTitle) => {
      const card = Array.from(document.querySelectorAll('section h3')).find(
        h => h.textContent?.trim() === groupTitle,
      )?.closest('section');
      if (!card) return ['Karte nicht gefunden'];
      const out: string[] = [];
      for (const el of Array.from(card.querySelectorAll('button, [role="switch"], a'))) {
        const name = (
          el.getAttribute('aria-label') ||
          el.getAttribute('title') ||
          el.textContent ||
          ''
        ).trim();
        if (!name) out.push(`ohne Namen: ${el.outerHTML.slice(0, 80)}`);
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.width < 44 || r.height < 44)) {
          out.push(`zu klein (${Math.round(r.width)}×${Math.round(r.height)}): ${name || el.tagName}`);
        }
      }
      return out;
    }, GROUP_TITLE);
    expect(problems).toEqual([]);
  });
});
