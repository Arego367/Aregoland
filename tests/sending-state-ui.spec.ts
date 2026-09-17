import { test, expect, type Page } from '@playwright/test';

/**
 * Der Zustand einer Sendung im echten DOM (1834, Baustein 0.1.68, Card 0.89).
 *
 * Am Code sieht man nicht, ob ein Zeichen vorgelesen wird, ob ein gesperrter
 * Grund-Satz lesbar bleibt, ob kurzes Tippen das Menü wirklich öffnet — und ob
 * ein Bild darin sein eigenes Tippen behält. Geprüft an den echten Bausteinen
 * mit den echten Lesern, der Speicher belegt über die echten Schreib-Griffe:
 *
 *   - Uhr, Haken, X hinter der Uhrzeit, das Zeichen `aria-hidden`, sein Wort
 *     unsichtbar dabei; ohne Wissen kein Zeichen
 *   - kurzes Tippen öffnet das Menü NUR bei X, „Erneut senden" zuoberst; ein
 *     Bild in der Blase behält sein Tippen
 *   - die Datei ohne Bytes: der Grund steht zuoberst, gesperrt, in VOLLER
 *     Deckung auf der gedämpften Text-Rolle — Wort und Glyph (0.1.33) — und
 *     ein Klick darauf lässt das Menü stehen
 *   - der Zustand kippt von Uhr auf X, wenn die Frist abläuft — ohne Schreiben
 *   - Termin: eine Zeile mit Wort, „Erneut senden" geht nur an den, dessen
 *     Einladung endete; Antwort: vor der ersten Antwort keine Zeile
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const HOST = '#sending-state-ui-host';

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/sending-state-ui.mount.ts');
    await m.mountSendingStateUi();
  });
  await page.locator(`${HOST} [data-bubble="m-haken"] [data-sending-state]`).waitFor();
}

const bubble = (page: Page, id: string) => page.locator(`${HOST} [data-bubble="${id}"]`);

test.describe('Zustand einer Sendung (0.1.68)', () => {
  test('drei Zeichen, vorgelesen mit Wort, ohne Wissen keines', async ({ page }) => {
    await mount(page);
    const erwartet: Record<string, [string, string]> = {
      'm-uhr': ['in-delivery', 'in Zustellung'],
      'm-haken': ['delivered', 'zugestellt'],
      'm-x': ['not-delivered', 'nicht zugestellt'],
    };
    for (const [id, [state, wort]] of Object.entries(erwartet)) {
      const zeichen = bubble(page, id).locator('[data-sending-state]');
      await expect(zeichen).toHaveAttribute('data-sending-state', state);
      await expect(zeichen.locator('svg')).toHaveAttribute('aria-hidden', 'true');
      await expect(zeichen.locator('.sr-only')).toHaveText(wort);
    }
    await expect(bubble(page, 'm-unbekannt').locator('[data-sending-state]')).toHaveCount(0);
  });

  test('kurzes Tippen öffnet das Menü nur bei X — ein Bild behält sein Tippen', async ({ page }) => {
    await mount(page);
    await bubble(page, 'm-uhr').locator('p').click();
    await expect(page.getByRole('menu')).toHaveCount(0);

    await bubble(page, 'm-x').locator('img').click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    expect(await page.evaluate(async () => (await import('/tests/sending-state-ui.mount.ts')).readFired())).toContain('image');

    await bubble(page, 'm-x').locator('p').click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem').first()).toHaveText('Erneut senden');
    await menu.getByRole('menuitem').first().click();
    expect(await page.evaluate(async () => (await import('/tests/sending-state-ui.mount.ts')).readFired())).toContain('resend:m-x');
  });

  test('Datei ohne Bytes: der Grund zuoberst, gesperrt, in voller Deckung', async ({ page }) => {
    await mount(page);
    await expect(bubble(page, 'f-weg').locator('[data-sending-state]')).toHaveAttribute('data-sending-state', 'not-delivered');
    await bubble(page, 'f-weg').locator('p').click();
    const erster = page.getByRole('menu').getByRole('menuitem').first();
    await expect(erster).toHaveText('Die Datei ist auf diesem Gerät nicht mehr da. Wenn du sie noch hast, kannst du sie neu schicken.');
    await expect(erster).toHaveAttribute('aria-disabled', 'true');
    const deckung = await erster.evaluate((el) => getComputedStyle(el).opacity);
    expect(deckung).toBe('1');
    // 0.1.33: word AND glyph dim by the muted text role, never by opacity —
    // not on the entry, and not one level further in on the label or the icon.
    const inneres = await erster.evaluate((el) => {
      const probe = document.createElement('span');
      probe.className = 'text-fg-muted';
      el.appendChild(probe);
      const muted = getComputedStyle(probe).color;
      probe.remove();
      const parts = [el.querySelector('span'), el.querySelector('svg')];
      return {
        opacities: parts.map((part) => (part ? getComputedStyle(part).opacity : null)),
        colors: parts.map((part) => (part ? getComputedStyle(part).color : null)),
        muted,
      };
    });
    expect(inneres.opacities, 'Aufschrift oder Glyph des gesperrten Eintrags abgeblendet').toEqual(['1', '1']);
    expect(inneres.colors, 'gesperrter Eintrag steht nicht auf der gedämpften Text-Rolle').toEqual([inneres.muted, inneres.muted]);
    // Readable must not mean clickable: a click leaves the menu standing.
    await erster.click({ force: true });
    await expect(page.getByRole('menu'), 'Klick auf den gesperrten Eintrag hat das Menü zugemacht').toBeVisible();
    await expect(page.getByRole('menu').getByRole('menuitem', { name: 'Erneut senden' })).toHaveCount(0);
  });

  test('die Uhr kippt auf X, wenn die Frist abläuft — ohne dass jemand schreibt', async ({ page }) => {
    await mount(page);
    const zeichen = bubble(page, 'm-kippt').locator('[data-sending-state]');
    await expect(zeichen).toHaveAttribute('data-sending-state', 'in-delivery');
    await expect(zeichen).toHaveAttribute('data-sending-state', 'not-delivered', { timeout: 5000 });
  });

  test('Termin und Antwort: eine Zeile mit Wort, erneut senden nur an den Beendeten', async ({ page }) => {
    await mount(page);
    const einladung = page.locator(`${HOST} [data-invitation]`);
    await expect(einladung).toContainText('Einladung nicht zugestellt');
    await expect(einladung).not.toContainText('Anna');
    await einladung.getByRole('button', { name: 'Erneut senden' }).click();
    expect(await page.evaluate(async () => (await import('/tests/sending-state-ui.mount.ts')).readFired())).toContain('invite:c1c1c1c1c1c1c1c1c1c1c1c1');

    await expect(page.locator(`${HOST} [data-answer="ev-2"]`)).toContainText('Antwort in Zustellung');
    await expect(page.locator(`${HOST} [data-answer="ev-2"]`).getByRole('button')).toHaveCount(0);
    await expect(page.locator(`${HOST} [data-answer="ev-none"]`)).toHaveText('');
  });
});
