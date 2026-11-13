/**
 * Who a delivery goes to (4454ag, card 0 part `delivery`): written by the
 * web's own `delivery-targets.ts` and `deliveryTargetsFor` of
 * `delivery-pipeline.ts` over a world of real persons — two contacts with
 * proven device lists (built and received over the real roster way, as
 * `tests/delivery-targets.smoke.mjs` builds them), one contact without, an
 * unknown device and this device itself —:
 *
 *   * the targets of every row that asks the contact book (`anchor-fanout`,
 *     `person-devices`) for several anchor lists;
 *   * `deliveryFanOut` with and without an excluded device;
 *   * the index's answers (`devicesOf`, `sameAccount`, `isMain`) for every pair.
 *
 * With each anchor what the other cards answer for it (`resolveCallTargets`,
 * the person index's devices and main flags) — the answers the platform hands
 * the core. Since 4454ag the fan-out is the core's; the committed file is the
 * web's behaviour from before (`core/tests/vectors_delivery_targets.rs`).
 */
import { installEnv } from './env';

const STAMP = '2026-10-21T12:00:00.000Z';

export async function build() {
  const env = installEnv('delivery-targets-vectors-4454');
  const g = globalThis as Record<string, any>;
  try {
    const win = (g.window ??= g) as Record<string, any>;
    const listeners = new Map<string, Set<(e: Event) => void>>();
    win.addEventListener ??= (t: string, fn: (e: Event) => void) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t)!.add(fn); };
    win.removeEventListener ??= (t: string, fn: (e: Event) => void) => { listeners.get(t)?.delete(fn); };
    win.dispatchEvent ??= (e: Event) => { for (const fn of listeners.get(e.type) ?? []) fn(e); return true; };
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } = await import('../../../src/app/lib/device-roster-share');
    const dt = await import('../../../src/app/lib/delivery-targets');
    const dp = await import('../../../src/app/lib/delivery-pipeline');
    const { resolveCallTargets } = await import('../../../src/app/lib/call-targets');
    const { buildPersonIndex } = await import('../../../src/app/lib/person-identity');

    const newDevice = async () => {
      const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
    };
    const asDevice = (d: { deviceId: string; publicKeyJwk: unknown; privateKeyJwk: unknown }, extra: Record<string, unknown> = {}) =>
      localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk, keyType: 'jwk', createdAt: STAMP, ...extra }));
    const buildPerson = async (count: number) => {
      const devices = [];
      for (let i = 0; i < count; i++) devices.push(await newDevice());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      localStorage.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: STAMP }));
      const certs: Record<string, unknown> = {};
      for (const d of [...devices.slice(1), devices[0]]) {
        asDevice(d);
        localStorage.removeItem('aregoland_account_key_cert');
        certs[d.deviceId] = await ensureAccountKeyCert({ allowTouch: false });
      }
      asDevice(devices[0], { isMainDevice: true });
      const roster: Record<string, unknown> = {};
      devices.forEach((d, i) => { roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0, updatedAt: STAMP, accountKeyCert: certs[d.deviceId] }; });
      localStorage.setItem('aregoland_account_devices', JSON.stringify(roster));
      localStorage.setItem('aregoland_account_devices_share_at', STAMP);
      localStorage.removeItem('aregoland_account_devices_share_sig');
      return { devices: devices.map((d) => d.deviceId), msg: await buildMyDeviceRosterMessage() };
    };

    // Each person in its own world first, then this device receives their lists.
    localStorage.clear();
    const anna = await buildPerson(2);
    localStorage.clear();
    const ben = await buildPerson(3);
    localStorage.clear();
    const carl = (await newDevice()).deviceId; // a contact without a list
    const stranger = (await newDevice()).deviceId; // nobody this device knows
    const me = await newDevice();
    asDevice(me, { displayName: 'Ich' });
    localStorage.setItem('aregoland_contacts', JSON.stringify([anna.devices[0], ben.devices[1], carl].map((id) => ({ deviceId: id, displayName: 'X', addedAt: STAMP }))));
    const annaTaken = await handleIncomingDeviceRoster(anna.devices[0], anna.msg as never);
    const benTaken = await handleIncomingDeviceRoster(ben.devices[1], ben.msg as never);

    // Ids as names in the file: the keys differ from run to run only if the env's draw does.
    const ids = [...anna.devices, ...ben.devices, carl, stranger, me.deviceId];
    const anchorLists = [
      [anna.devices[0]], [ben.devices[1]], [anna.devices[1], carl], [ben.devices[0], ben.devices[2], stranger, me.deviceId],
      [anna.devices[0], ben.devices[1], carl, stranger], [], [''],
    ];
    const kinds = (Object.keys(dp.DELIVERY_RULES) as Array<keyof typeof dp.DELIVERY_RULES>)
      .filter((k) => ['anchor-fanout', 'person-devices'].includes(dp.DELIVERY_RULES[k].targets.how)).sort();
    const targets = [];
    for (const kind of kinds) {
      for (const anchors of anchorLists) {
        targets.push({ kind, anchors, result: dp.deliveryTargetsFor(kind, { fromDeviceId: me.deviceId, anchors }) });
      }
    }
    const fanOut = anchorLists.flatMap((anchors) => [
      { anchors, exclude: null, result: dt.deliveryFanOut(anchors) },
      { anchors, exclude: anna.devices[1], result: dt.deliveryFanOut(anchors, { exclude: anna.devices[1] }) },
    ]);
    const index = dt.buildDeliveryIndex();
    const pairs = [];
    for (const a of [...ids, '']) for (const b of [...ids, '']) pairs.push({ a, b, same: index.sameAccount(a, b) });
    const devices = [...ids, ''].map((id) => ({ id, devicesOf: index.devicesOf(id), isMain: index.isMain(id) }));
    // What the other cards answer for each id: the call targets and the proven person index.
    const proven = buildPersonIndex({ provenOnly: true });
    const book = Object.fromEntries([...ids, ''].map((id) => [id, {
      calls: resolveCallTargets(me.deviceId, id),
      devices: proven.devicesOf(id),
      person: proven.personIdOf(id),
      main: proven.isMain(id),
    }]));
    return { about: 'who a delivery goes to (4454ag, card 0 part `delivery`)', me: me.deviceId, ids, taken: [annaTaken, benTaken], targets, fanOut, pairs, devices, book };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.taken.every((t) => t)) bad.push('delivery-targets: a contact list was not taken in');
  if (!doc.targets.some((t) => t.result.length > 2)) bad.push('delivery-targets: no anchor fanned out to its person');
  return bad;
}
