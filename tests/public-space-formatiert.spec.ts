import { test, expect, type Page } from '@playwright/test';

/**
 * Die langen Texte eines Hauses stehen formatiert auf seiner Seite (3400da,
 * card 0.1.102 piece 8; Aras 3400cl: „die sieht schrecklich aus … keine
 * Formatierung"). Überschrift, Liste, fett und der Hinweis-Kasten aus der
 * Schreibweise des Blatts; eine Zeile bleibt eine Zeile; Links bleiben Text.
 *
 * Die Seite über ihre eigene Adresse (`public.html`), die Daten über `page.route`.
 */

const TEXT = [
  '## Unsere Zeiten',
  'Lärchenweg 2',
  '51570 Windeck',
  '',
  '- Montag',
  '- Dienstag',
  '',
  '> [rot] **Achtung:** heute geschlossen',
  '',
  'Mehr unter [unserer Seite](https://example.org).',
].join('\n');

function haus() {
  return {
    slug: 'tsv',
    space: { id: 'space-1', name: 'TSV Musterstadt', description: '', language: 'de', tags: [], created_at: '2026-08-12T10:00:00.000Z', al_h_id: 'AL-H-1' },
    impressum: { name: 'TSV Musterstadt e. V.', address: 'Sportweg 1\n12345 Musterstadt', contact: 'vorstand@example.org' },
    granted_at: '2026-08-27T10:00:00.000Z',
    show_member_count: false,
    events: [],
    downloads: [],
    site: { blocks: { willkommen: { heading: 'Willkommen beim TSV', text: TEXT } } },
  };
}

async function oeffne(page: Page) {
  await page.route('**/public-space/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(haus()) }));
  await page.goto('/tsv');
  await page.waitForSelector('h1');
}

test('Willkommen: Überschrift, Liste, Kasten — Zeilen bleiben, Links bleiben Text', async ({ page }) => {
  await oeffne(page);
  await expect(page.getByRole('heading', { name: 'Unsere Zeiten' })).toBeVisible();
  const liste = page.getByRole('list').filter({ hasText: 'Montag' });
  await expect(liste.getByRole('listitem')).toHaveCount(2);

  const kasten = page.locator('.bg-danger-soft', { hasText: 'heute geschlossen' });
  await expect(kasten).toBeVisible();
  await expect(kasten.locator('strong')).toHaveText('Achtung:');
  await expect(kasten).not.toContainText('[rot]');

  // Eine Zeile bleibt eine Zeile — die Anschrift steht untereinander.
  const anschrift = page.locator('p', { hasText: 'Lärchenweg 2' });
  await expect(anschrift.locator('br')).toHaveCount(1);

  // Text bleibt Text (3312k): die Link-Schreibweise steht da, wie sie getippt
  // wurde — kein Link aus dem Freitext.
  await expect(page.getByText('Mehr unter [unserer Seite](https://example.org).')).toBeVisible();
  await expect(page.getByRole('link', { name: 'unserer Seite' })).toHaveCount(0);
});
