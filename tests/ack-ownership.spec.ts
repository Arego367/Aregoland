import { test, expect, type Page } from '@playwright/test';

/**
 * Can a child device whose identity the app itself created send an ack that the
 * guardian throws away as „Schlüssel passt nicht zum Kind"? (Cover sheet 1949,
 * finding from 1707ai.)
 *
 * What is measured is the REAL frame: `sendGuardianDeliveryAck` sends it through
 * `relayToInbox`, the WebSocket is a stub, and what the stub sees goes unchanged
 * into `handleGuardianDeliveryAck`. Nothing is rebuilt.
 *
 * Counter-check (so the run does not merely ride along): the same stretch with an
 * identity whose id does NOT come from its key — the way a hand-built rig lays one
 * (`tests/accounts/factory.ts`). There the reported line MUST appear and the entry
 * MUST stay.
 *
 * SINCE STEP D THE FILE MEASURES THE REPAIR, not the finding any more: the ack
 * check no longer hand-rolls `derived !== childId` but asks the app's one
 * canonical answer (`isKeySelfCertifying`), so the stock `AC-` account clears
 * like any other while the genuinely foreign key stays rejected. Both directions
 * stand below, and `measureBacklog` starts in the broken state instead of
 * converging into a healthy one first.
 *
 * Runs over the baseURL against the dev server of THIS work folder.
 */

async function measure(page: Page, variant: 'real' | 'handmade' | 'legacy-ac', kind = 'setting') {
  await page.goto('/');
  return page.evaluate(async ([v, k]) => {
    const m = await import('/tests/ack-ownership.mount.ts');
    return m.measure(v, k);
  }, [variant, kind] as const);
}

/**
 * The five kinds the guardian holds that have NO second clearing path (measured
 * in 1949c): the signed child report (1707ac) carries only profile, settings and
 * contacts. For these the ack is the only routine way out — so this is the half
 * that decides whether something falls out silently.
 */
const OHNE_ZWEITEN_WEG = ['calendar', 'spacejoin', 'groupjoin', 'groupcreate', 'auditnote'] as const;

test('real identity: the ack clears', async ({ page }) => {
  const r = await measure(page, 'real');
  expect(r.frameSeen).toBe(true);
  expect(r.matches).toBe(true);
  expect(r.deviceId).toBe(r.derived);
  expect(r.before).toBe(1);
  expect(r.after).toBe(0);
  expect(r.warnings.join('\n')).not.toContain('Kind-Kennung');
});

for (const kind of OHNE_ZWEITEN_WEG) {
  test(`real identity: ${kind} clears the same way`, async ({ page }) => {
    const r = await measure(page, 'real', kind);
    expect(r.after).toBe(0);
  });
}

test('counter-check: hand-laid id — exactly the reported line', async ({ page }) => {
  const r = await measure(page, 'handmade');
  expect(r.frameSeen).toBe(true);
  expect(r.matches).toBe(false);
  expect(r.before).toBe(1);
  expect(r.after).toBe(1);
  expect(r.warnings.join('\n')).toContain('[483h] guardian_delivery_ack: fremder Schlüssel unter der Kind-Kennung — Quittung verworfen');
});

/**
 * The case that was the finding and is now the repair: a stock account from
 * before task 376 carries the same 12 hash bytes in `AC-` groups. The key belongs
 * to the id — the app's canonical answer (`isKeySelfCertifying`) and the server's
 * (`deviceIdSelfCertifies`) both say yes, because they normalise through
 * `deviceIdHex`. `matches` stays false on purpose: it holds the raw comparison of
 * the finding, and it is exactly that difference the ack must no longer read as a
 * foreign key.
 */
test('stock id in the old AC format: key belongs — and the ack clears', async ({ page }) => {
  const r = await measure(page, 'legacy-ac');
  expect(r.selfCertifying).toBe(true);
  expect(r.matches).toBe(false);
  expect(r.before).toBe(1);
  expect(r.after).toBe(0);
  expect(r.warnings.join('\n')).not.toContain('Kind-Kennung');
});

for (const kind of OHNE_ZWEITEN_WEG) {
  test(`stock AC id: ${kind} clears over the repaired ack`, async ({ page }) => {
    const r = await measure(page, 'legacy-ac', kind);
    expect(r.frameSeen).toBe(true);
    expect(r.before).toBe(1);
    expect(r.after).toBe(0);
  });
}

/**
 * THE BACKLOG (step D, point 2). An entry that has been held all along because
 * its ack was discarded: does it drain by itself after the repair — next flush,
 * next ack — or does it stay stuck forever because no new ack ever comes for it?
 *
 * The run starts in the broken state the finding names and does not converge
 * first: three acks are thrown away by the arithmetic of the finding, and only
 * then does the repaired handler see the next one. Asserted is the whole end
 * state, not just that something arrived.
 */
test('backlog: an entry held by discarded acks drains on the next one', async ({ page }) => {
  await page.goto('/');
  const r = await page.evaluate(async () => {
    const m = await import('/tests/ack-ownership.mount.ts');
    return m.measureBacklog('calendar');
  });
  // The broken state really is the one the finding names.
  expect(r.oldCheckDiscards).toBe(true);
  expect(r.heldAfterOldChecks).toBe(2);
  // A new ack occasion recurs at all — the flush relays the held entry again.
  expect(r.reRelayed).toBe(true);
  // And the next ack clears it, with no extra nudge.
  expect(r.heldAfterRepairedAck).toBe(0);
  // The whole end state: the second child's entry, which nobody acked, stays.
  expect(r.remainingKeys).toHaveLength(1);
  expect(r.remainingKeys[0]).toContain('groupjoin:');
  expect(r.warnings.join('\n')).not.toContain('Kind-Kennung');
});

test('a real identity is self-certifying', async ({ page }) => {
  const r = await measure(page, 'real');
  expect(r.selfCertifying).toBe(true);
});
