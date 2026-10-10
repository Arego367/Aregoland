import { test, expect } from '@playwright/test';

/**
 * Der Zeitblock-Editor speichert nie eine veraltete Liste (3192).
 *
 * Warum es diesen Test gibt: Der Editor zog beim Öffnen eine eigene Kopie der
 * Blöcke und schrieb bei jeder Änderung diese Kopie ganz zurück. Was ein
 * anderes Gerät inzwischen geschickt hatte — ein neuer Block, ein gelöschter,
 * ein umbenannter — wurde dabei überschrieben; gelöschte Blöcke standen wieder
 * auf. Auch die Felder eines Blocks waren nur beim ersten Zeichnen gefüllt.
 */
test('Zeitblock-Editor übernimmt, was ein anderes Gerät inzwischen geschickt hat', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/time-block-editor.mount.ts');
    await m.mountTimeBlockEditor([m.block('a', 'Arbeit', 0), m.block('s', 'Schule', 1)]);
  });
  await expect(page.getByText(/^Schule \|/)).toBeVisible();

  // Das andere Gerät: „Arbeit" heißt jetzt „Büro", „Schule" ist gelöscht,
  // „Sport" ist neu.
  await page.evaluate(async () => {
    const m = await import('/tests/time-block-editor.mount.ts');
    m.pushRemote([m.block('a', 'Büro', 0), m.block('p', 'Sport', 1)]);
  });
  await expect(page.getByText(/^Sport \|/)).toBeVisible();

  // Hier „Büro" aufklappen und speichern.
  await page.getByText(/^Büro \|/).click();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();

  const saved = await page.evaluate(async () => {
    const m = await import('/tests/time-block-editor.mount.ts');
    return m.getSaved()?.map((b) => b.name) ?? null;
  });
  expect(saved).toEqual(['Büro', 'Sport']);
});
