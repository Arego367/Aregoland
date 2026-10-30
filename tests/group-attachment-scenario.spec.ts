import { test, expect } from '@playwright/test';

/**
 * 4006: the test-device scenario `media.group-attachment` (card 11 11.20) runs
 * green in a real page — the head of an attachment is read in its form only,
 * the sender is bound to the line's peer and the group's members, and a line's
 * queue takes an attachment once and lets it go again, on this bundle's start
 * and cards modules — and names 11.20, so a change to it lifts it (3550). It
 * leaves nothing: the person's queues are the same after it as before.
 */
test('group attachment: green on the app, and nothing is left', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const rooms = () => page.evaluate(async () => {
    const { whenCards } = await import('/src/app/lib/core/app-core.ts');
    await whenCards();
    const { listAttachmentPendingRooms } = await import('/src/app/lib/group-attachments.ts');
    return JSON.stringify(listAttachmentPendingRooms().sort());
  });
  const before = await rooms();
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'media.group-attachment');
    if (!s) return 'missing';
    if (!s.sections.includes('11.20')) return 'the scenario does not name 11.20';
    const ctl = new AbortController();
    let at = '';
    try {
      await s.run({ role: 'test', signal: ctl.signal, step: async (name, fn) => { at = name; return fn(); } });
      return 'green';
    } catch (err) {
      return `${at}: ${(err as Error).message}`;
    }
  });
  expect(result).toBe('green');
  expect(await rooms()).toBe(before);
});
