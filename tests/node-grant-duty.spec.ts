import { test, expect, type Page } from '@playwright/test';

/**
 * 3278f — the founder's node-grant duty (`node-grant-duty.ts`).
 *
 * THE FINDING (tester, 3278 round): a node an admin paired while the founder
 * was away kept „Bekommt die Vollmacht …" for 8–10 minutes after the founder's
 * app was open, and on the admin's own list longer still. Two causes:
 *  - right after the start the node list read failed (the server did not know
 *    the device's login yet), but it counted as a run — the two-minute
 *    throttle and the ten-minute tick held the next one back;
 *  - a signed grant stayed on the founder's device until the next house change
 *    sent the house state, which is what carries it to the members.
 *
 * The real duty runs on a blank page of the dev server; its neighbours that
 * talk to the server or sign are stand-ins (`page.route`), so what is measured
 * is the duty's own order: read → sign → store → send → post.
 */

const STUBS: Record<string, string> = {
  'space-nodes': `
    export async function readSpaceNodes() {
      window.__reads = (window.__reads || 0) + 1;
      const next = (window.__answers || []).shift();
      return next === undefined ? [] : next;
    }
    export async function postNodeGrant() { window.__posts = (window.__posts || 0) + 1; return true; }
  `,
  'node-grant': `
    export function nodeGrantsToSign(space, nodes) {
      const held = new Set((space.nodeGrants || []).map((g) => g.node_id));
      return nodes.filter((n) => !held.has(n.id)).map((n) => ({ nodeId: n.id, nodeKeyJwk: {}, active: true }));
    }
    export async function createNodeGrant(a) { return { node_id: a.nodeId, issued_at: 1, active: true, founder_id: a.founderId, space_id: a.spaceId }; }
    export function combineNodeGrants(a, b) { return [...(a || []), ...(b || [])]; }
  `,
  'space-sync-send': `
    export function sendSpaceSyncTo(id, space) { (window.__sent ||= []).push([id, (space.nodeGrants || []).length]); return Promise.resolve(); }
  `,
};

async function setUp(page: Page) {
  // Each stand-in re-exports the real module and overrides only its own
  // functions (a local export shadows the `export *` one) — other importers
  // of the module still find everything they need.
  for (const [name, body] of Object.entries(STUBS)) {
    await page.route(new RegExp(`/src/app/lib/${name}\\.ts(?!\\?real)`), (route) =>
      route.fulfill({ contentType: 'text/javascript', body: `export * from '/src/app/lib/${name}.ts?real';\n${body}` }));
  }
  await page.route(/\/__node-grant-duty\.html$/, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>t</title>' }));
  await page.goto('/__node-grant-duty.html');
  await page.evaluate(() => {
    localStorage.setItem('aregoland_spaces', JSON.stringify([{
      id: 'S1', name: 'Haus', founderId: 'AC-F', template: 'community',
      members: [{ deviceId: 'AC-F', role: 'founder' }, { deviceId: 'AC-M1', role: 'admin' }, { deviceId: 'AC-M2', role: 'guest' }],
      posts: [], channels: [], rooms: [], customRoles: [],
    }]));
  });
}

const NODE = { id: 'N1', status: 'active', kind: 'main', scoped_rooms: [], public_key: {} };

test('a node list the server did not answer is no run — the next call reads at once', async ({ page }) => {
  await setUp(page);
  const r = await page.evaluate(async (node) => {
    (window as any).__answers = [null, [node]];
    const { maintainNodeGrants } = await import('/src/app/lib/node-grant-duty.ts');
    const me = { deviceId: 'AC-F', keyType: 'jwk', privateKeyJwk: {} } as any;
    const first = await maintainNodeGrants('S1', me);
    const second = await maintainNodeGrants('S1', me);
    return { first, second, reads: (window as any).__reads };
  }, NODE);
  expect(r.first).toEqual({ signed: 0, posted: 0, unread: true });
  // Not held back by the two-minute throttle.
  expect(r.reads).toBe(2);
  expect(r.second.signed).toBe(1);
});

test('a fresh grant goes to the members with the house state at once', async ({ page }) => {
  await setUp(page);
  const r = await page.evaluate(async (node) => {
    (window as any).__answers = [[node]];
    const { maintainNodeGrants } = await import('/src/app/lib/node-grant-duty.ts');
    const me = { deviceId: 'AC-F', keyType: 'jwk', privateKeyJwk: {} } as any;
    const run = await maintainNodeGrants('S1', me);
    const stored = JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]')[0]?.nodeGrants ?? [];
    return { run, sent: (window as any).__sent ?? [], stored: stored.length };
  }, NODE);
  expect(r.run).toEqual({ signed: 1, posted: 1 });
  expect(r.stored).toBe(1);
  // Every member but this device, each with the house carrying the grant.
  expect(r.sent.sort()).toEqual([['AC-M1', 1], ['AC-M2', 1]]);
});
