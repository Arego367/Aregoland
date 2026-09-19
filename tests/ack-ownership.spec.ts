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
 * CAREFUL, one assertion here does not hold a wanted state but the measured
 * finding: the run „stock id in the old AC format" nails down that the ack of a
 * stock account is discarded today although its key does belong to its id. Once
 * that is repaired, exactly this run goes red — that is intended, and the hint to
 * turn it to the new state.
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

test('real identity: the ack clears', async ({ page }) => {
  const r = await measure(page, 'real');
  expect(r.frameSeen).toBe(true);
  expect(r.matches).toBe(true);
  expect(r.deviceId).toBe(r.derived);
  expect(r.before).toBe(1);
  expect(r.after).toBe(0);
  expect(r.warnings.join('\n')).not.toContain('passt nicht zum Kind');
});

for (const kind of ['calendar', 'spacejoin', 'groupjoin', 'groupcreate'] as const) {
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
  expect(r.warnings.join('\n')).toContain('[483h] guardian_delivery_ack: Schlüssel passt nicht zum Kind — verworfen');
});

/**
 * The case that is no counter-check but a finding: a stock account from before
 * task 376 carries the same 12 hash bytes in `AC-` groups. The key belongs to the
 * id — the app's canonical answer (`isKeySelfCertifying`) and the server's
 * (`deviceIdSelfCertifies`) both say yes, because they normalise through
 * `deviceIdHex`. The ack check compares character for character and says no.
 */
test('stock id in the old AC format: key belongs — ack falls anyway', async ({ page }) => {
  const r = await measure(page, 'legacy-ac');
  expect(r.selfCertifying).toBe(true);
  expect(r.matches).toBe(false);
  expect(r.before).toBe(1);
  expect(r.after).toBe(1);
  expect(r.warnings.join('\n')).toContain('[483h] guardian_delivery_ack: Schlüssel passt nicht zum Kind — verworfen');
});

test('a real identity is self-certifying', async ({ page }) => {
  const r = await measure(page, 'real');
  expect(r.selfCertifying).toBe(true);
});
