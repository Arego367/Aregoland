/**
 * People vectors (N2, 3882a; card 4): the contact store and the block list,
 * and the small stores beside them, as the web app keeps them — written by the
 * web app's own functions, one file per stored form:
 *
 *   * `people-contacts.json` — `aregoland_contacts` (`auth/contacts.ts`): the
 *     loader (shape, the device-id-as-name heal, the unproven account anchor,
 *     the own entry), every writer step by step (own device, own account,
 *     tombstone, last-write-wins, the account key bound on first use and
 *     re-bound off a retired one), the removal with what goes with it, the
 *     remote side through the distributor (`applySyncState`); the nonce ledger
 *     `aregoland_used_nonces`;
 *   * `people-blocked.json` — `aregoland_blocked` and `aregoland_blocked_labels`
 *     (block, unblock, the label rule, the remote side with its stamps, stored
 *     texts JavaScript reads its own way);
 *   * `people-categories.json` — `aregoland_contact_categories` and their
 *     stamps (`contact-categories.ts`): the remote side, removal, the known
 *     categories;
 *   * `people-notes.json` — `aregoland_contact_notes` (`contact-notes.ts`);
 *   * `people-shares.json` — `aregoland_contact_shares` (`contact-shares.ts`);
 *   * `people-bans.json` — the server mirror's queue
 *     `aregoland_contact_ban_pending` (`contact-bans.ts`) under answers of the
 *     server (2xx, final 4xx, 408/429/5xx, offline);
 *   * `people-sweep.json` — the tombstone sweep's marks
 *     `aregoland_tombstone_sweep_at` / `aregoland_tombstone_404_seen` and its
 *     decisions (`contact-tombstone-prune.ts`).
 *
 * Each step records what the adapter hands the core from other cards (`in`:
 * my device id, my account's devices, the distributor's tombstone, the
 * retired account keys) as the web read it just before the call. The clock
 * moves one minute per step unless a step sets `now`. Records and answers are
 * recorded as JSON TEXT — the file sorts object members, the store keeps the
 * writer's order.
 *
 * Since 3882a these functions are adapters over the core, so writing this file
 * runs the core — and the committed file is the web app's behaviour from
 * before the switch, which the core must keep (`core/tests/vectors_people.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

export const MIN = 60_000;
export const DAY = 24 * 60 * MIN;
export const T0 = FIXED_NOW;

export type Step = Record<string, unknown> & { op: string };
export interface Scenario { name: string; steps: Step[] }

let clock = T0;
/** The clock of the step being played. */
export const nowMs = (): number => clock;
export function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

export const iso = (ms: number) => new Date(ms).toISOString();
export const j = (v: unknown) => JSON.stringify(v);

// Device ids: me, my second device, contacts (12 and 24 hex, the old AC form).
export const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
export const SIS = 'b2b2b2b2b2b2b2b2b2b2b2b2';
export const C1 = 'c3c3c3c3c3c3';
export const C2 = 'd4d4d4d4d4d4d4d4d4d4d4d4';
export const C3 = 'AC-12-34';
export const C4 = 'e5e5e5e5e5e5';
export const PUB = { kty: 'EC', crv: 'P-256', x: 'xx', y: 'yy' };

const contact = (deviceId: string, over: Record<string, unknown> = {}) => j({
  deviceId, displayName: `Name ${deviceId.slice(0, 4)}`, publicKeyJwk: PUB, addedAt: iso(T0), ...over,
});

/** The pieces every file's run shares: store, shelf, events, the full store. */
export interface Rig {
  keys: readonly string[];
  store: typeof import('../../../src/app/lib/local-store');
  events: string[];
  setFull(on: boolean): void;
  committed(): Record<string, string | null>;
  shelved(): Record<string, string | null>;
}

export const text = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

/** What the running op hands in, kept for a call that throws. */
export let given: unknown;
export function give<T>(v: T): T {
  given = v;
  return v;
}

/**
 * The store door's own events (`aregoland-local-store-changed`, `…-write-
 * changed`) are batched by timing; the record keeps this card's events only.
 */
export const LOCAL_STORE_EVENTS = 'aregoland-local-';

/** `undefFront` / `undefBack` members set to `undefined` on a parsed object. */
export function withUndef(step: Step, base: unknown): unknown {
  if (!step.undefFront && !step.undefBack) return base;
  const front = Object.fromEntries(((step.undefFront as string[] | undefined) ?? []).map((k) => [k, undefined]));
  const out: Record<string, unknown> = { ...front, ...(base as object) };
  for (const k of (step.undefBack as string[] | undefined) ?? []) out[k] = undefined;
  return out;
}

export async function withRig<T>(seed: string, keys: readonly string[], body: (rig: Rig) => Promise<T>): Promise<T> {
  const env = installEnv(seed);
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', {
    // A CustomEvent's detail is part of the record (`type detail-as-JSON`).
    value: (e: Event) => { const d = (e as CustomEvent).detail; events.push(d === undefined || d === null ? e.type : `${e.type} ${JSON.stringify(d)}`); return true; },
    configurable: true, writable: true,
  });
  const realSet = Storage.prototype.setItem;
  const quietError = console.error;
  const quietWarn = console.warn;
  console.error = () => {};
  console.warn = () => {};
  try {
    const store = await import('../../../src/app/lib/local-store');
    const rig: Rig = {
      keys,
      store,
      events,
      setFull(on) {
        Storage.prototype.setItem = on
          ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
          : realSet;
        if (!on) store.resetLocalWriteState();
      },
      committed: () => Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)])),
      shelved: () => Object.fromEntries(keys.filter((k) => store.readLocal(k) !== localStorage.getItem(k)).map((k) => [k, store.readLocal(k)])),
    };
    return await body(rig);
  } finally {
    console.error = quietError;
    console.warn = quietWarn;
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    env.restore();
  }
}

/**
 * Runs the scenarios: before each, the store is emptied; `op(step)` gives
 * the step's inputs from other cards (`in`) and its answer. Throws are
 * recorded by name.
 */
export async function play(
  rig: Rig,
  scenarios: Scenario[],
  common: (step: Step) => boolean | Promise<boolean>,
  op: (step: Step) => Promise<{ in?: unknown; ret: unknown; extra?: Record<string, unknown> }>,
) {
  // An op whose call throws still records what it handed in (`given`).
  given = undefined;
  const out = [];
  for (const sc of scenarios) {
    localStorage.clear();
    rig.setFull(false);
    const steps = [];
    let i = 0;
    for (const step of sc.steps) {
      clock = (step.now as number | undefined) ?? T0 + i * MIN;
      i += 1;
      rig.events.length = 0;
      let ret: unknown;
      let input: unknown;
      let extra: Record<string, unknown> = {};
      try {
        if (await common(step)) ret = null;
        else {
          const r = await op(step);
          input = r.in;
          ret = r.ret === undefined ? null : r.ret;
          extra = r.extra ?? {};
        }
      } catch (e) {
        if (e instanceof Error && e.message.startsWith('people vectors:')) throw e;
        ret = { throws: (e as Error).name };
        input = given;
      }
      given = undefined;
      // Async work the call left behind (a pending ban's note) settles here.
      await new Promise((r) => setTimeout(r, 0));
      steps.push({ ...step, now: clock, ...(input === undefined ? {} : { in: input }), ret, events: rig.events.filter((e) => !e.startsWith(LOCAL_STORE_EVENTS)), ...extra, after: { store: rig.committed(), shelf: rig.shelved() } });
    }
    out.push({ name: sc.name, steps });
  }
  localStorage.clear();
  rig.setFull(false);
  clock = T0;
  return out;
}

/** The steps every file knows: raw store text, the full store, identity, roster. */
export function commonOps(rig: Rig, identity: () => Record<string, unknown>) {
  return (step: Step): boolean => {
    switch (step.op) {
      case 'raw':
        if (step.value === null) localStorage.removeItem(step.key as string);
        else localStorage.setItem(step.key as string, step.value as string);
        return true;
      case 'full': rig.setFull(step.on as boolean); return true;
      case 'identity':
        if (step.deviceId === null) localStorage.removeItem('aregoland_identity');
        else localStorage.setItem('aregoland_identity', JSON.stringify({ ...identity(), deviceId: step.deviceId, ...(step.guardians ? { guardians: step.guardians } : {}) }));
        return true;
      case 'roster':
        localStorage.setItem('aregoland_account_devices', JSON.stringify(Object.fromEntries((step.ids as string[]).map((id) => [id, { deviceId: id }]))));
        return true;
      default: return false;
    }
  };
}

export function problemsOf(doc: { scenarios: { steps: { op: string; ret: unknown }[] }[] }, name: string, need: [string, (s: { op: string; ret: unknown }) => boolean][]): string[] {
  const steps = doc.scenarios.flatMap((s) => s.steps);
  return need.filter(([, f]) => !steps.some(f)).map(([what]) => `${name}: ${what}`);
}

export const throws = (s: { ret: unknown }) => typeof s.ret === 'object' && s.ret !== null && 'throws' in s.ret;

/** The distributor's entries as JSON text (the file sorts object members, the store keeps their order). */
export const itemsAsText = (scs: Scenario[]): Scenario[] =>
  scs.map((sc) => ({ ...sc, steps: sc.steps.map((st) => (Array.isArray(st.items) ? { ...st, items: st.items.map((it) => (typeof it === 'string' ? it : j(it))) } : st)) }));

// ── people-contacts.json ────────────────────────────────────────────────────

const CONTACT_KEYS = ['aregoland_contacts', 'aregoland_used_nonces', 'aregoland_contact_notes'] as const;

function contactScenarios(K: Record<string, string>): Scenario[] {
  const anchor = (k: string, cert = `cert-${k}`) => ({ accountKeyJwk: JSON.parse(K[k]), accountKeyCert: cert });
  return [
    {
      name: 'save-load',
      steps: [
        { op: 'load' },
        { op: 'identity', deviceId: ME },
        { op: 'roster', ids: [ME, SIS] },
        { op: 'save', contact: contact(C1, { displayName: 'Anna' }) },
        { op: 'save', contact: contact(C1, { displayName: 'Älter', addedAt: iso(T0 - DAY) }) },
        { op: 'save', contact: contact(C1, { displayName: 'Gleich' }) },
        { op: 'save', contact: contact(C1, { displayName: 'Anna B', alId: 'AL-1', addedAt: iso(T0 + DAY) }) },
        { op: 'save', contact: contact(ME) },
        { op: 'save', contact: contact(SIS) },
        { op: 'save', contact: contact(C2, { displayName: C2 }) },
        { op: 'save', contact: contact(C3, { displayName: ' AL-9 ', alId: 'AL-9' }) },
        { op: 'save', contact: contact(C4, { displayName: '  Bert  ', z: 1, '7': 'sieben' }) },
        { op: 'save', contact: '{"deviceId":"f6f6f6f6f6f6","displayName":"ABCDEFabcdef","publicKeyJwk":{},"addedAt":"2026-10-21"}' },
        { op: 'save', contact: contact('a7a7a7a7a7a7'), undefBack: ['displayName'] },
        { op: 'save', contact: contact('a8a8a8a8a8a8', { displayName: null }) },
        { op: 'save', contact: contact('a9a9a9a9a9a9', { displayName: 'AC-01-02-03' }) },
        { op: 'save', contact: contact('b1b1b1b1b1b1', { displayName: ' Zoë﻿', alId: '' }) },
        { op: 'load' },
        { op: 'updateName', id: C1, name: 'Neu' },
        { op: 'updateName', id: C1, name: '  Neu ' },
        { op: 'updateName', id: C1, name: C1 },
        { op: 'updateName', id: C1, name: 'AL-1' },
        { op: 'updateName', id: '', name: 'x' },
        { op: 'updateName', id: 'ffffffffffff', name: 'Fremd' },
        { op: 'updateName', id: C1, name: '  ' },
        { op: 'clearName', id: C1 },
        { op: 'clearName', id: C1 },
        { op: 'clearName', id: '' },
        { op: 'updateAlId', id: C2, alId: 'AL-2' },
        { op: 'updateAlId', id: C2, alId: 'AL-2' },
        { op: 'updateAlId', id: C2, alId: '' },
        { op: 'updateAlId', id: 'ffffffffffff', alId: 'AL-3' },
        { op: 'bindKey', id: C2, key: 'K1', cert: 'cert-K1' },
        { op: 'bindKey', id: C2, key: 'K2', cert: 'cert-K2' },
        { op: 'bindKey', id: C3, key: 'K1', cert: '' },
        { op: 'bindKey', id: '', key: 'K1', cert: 'c' },
        { op: 'bindKey', id: 'ffffffffffff', key: 'K1', cert: 'c' },
        { op: 'load' },
        { op: 'raw', key: 'aregoland_contact_notes', value: j({ [C2]: { note: 'weg' }, [C1]: { note: 'bleibt' } }) },
        { op: 'remove', id: C2 },
        { op: 'remove', id: C2, via: 'purge' },
        { op: 'remove', id: 'ffffffffffff', via: 'sweep' },
        { op: 'load' },
      ],
    },
    {
      name: 'account-anchor',
      steps: [
        { op: 'identity', deviceId: ME },
        { op: 'save', contact: contact(C1, { accountKeyJwk: PUB }) },
        { op: 'save', contact: contact(C1, { ...anchor('K1'), addedAt: iso(T0 + 1000) }) },
        { op: 'save', contact: contact(C1, { ...anchor('K2'), displayName: 'Später', addedAt: iso(T0 + 2000) }) },
        { op: 'save', contact: contact(C1, { displayName: 'Ohne', addedAt: iso(T0 + 3000) }) },
        { op: 'retire', key: 'K1' },
        { op: 'save', contact: contact(C1, { accountKeyJwk: JSON.parse(K.K3), addedAt: iso(T0 + 4000) }) },
        { op: 'save', contact: contact(C1, { ...anchor('K1', 'neu'), addedAt: iso(T0 + 5000) }) },
        { op: 'save', contact: contact(C1, { ...anchor('K3'), addedAt: iso(T0 + 6000) }) },
        { op: 'save', contact: contact(C1, { ...anchor('K2'), addedAt: iso(T0 + 7000) }) },
        { op: 'save', contact: contact(C2, { ...anchor('K1') }) },
        { op: 'retire', key: 'K3' },
        { op: 'save', contact: contact(C2, { ...anchor('K3'), addedAt: iso(T0 + 1000) }) },
        { op: 'raw', key: 'aregoland_contacts', value: j([{ deviceId: C4, displayName: 'Roh', accountKeyJwk: PUB, publicKeyJwk: PUB, addedAt: 'x' }, { deviceId: 'f6f6f6f6f6f6', displayName: 'Beleg', accountKeyJwk: PUB, accountKeyCert: 'c', addedAt: '' }]) },
        { op: 'load' },
        { op: 'bindKey', id: C4, key: 'K2', cert: 'c2' },
        { op: 'load' },
      ],
    },
    {
      name: 'stored-shapes',
      steps: [
        { op: 'identity', deviceId: ME },
        ...[
          'kaputt', '{}', '5', 'null', '[]', '', '"abc"', '[null]', '[{"displayName":5}]', '[{"displayName":"A","alId":5}]',
          '[1,"ab",true,[7],{"deviceId":"x","displayName":"x"},{"deviceId":"y","displayName":"Y","alId":"Y"}]',
          ' [ {"z":1,"deviceId":"e5e5e5e5e5e5","displayName":"Eva","3":1,"accountKeyJwk":{"kty":"EC"},"addedAt":"2026-01-01T00:00:00.000Z","displayName":"Eva2"} ] ',
          j([{ deviceId: ME, displayName: 'Ich' }, { deviceId: C1, displayName: 'Anna', addedAt: iso(T0) }]),
          '[{"deviceId":"c3c3c3c3c3c3","displayName":null,"alId":null},{"deviceId":5,"displayName":"\\ud83d x"}]',
        ].flatMap((value) => [
          { op: 'raw', key: 'aregoland_contacts', value },
          { op: 'load' },
          { op: 'load' },
        ]),
        { op: 'raw', key: 'aregoland_contacts', value: '[null]' },
        { op: 'save', contact: contact(C1) },
        { op: 'raw', key: 'aregoland_contacts', value: 'kaputt' },
        { op: 'updateName', id: C1, name: 'x' },
        { op: 'raw', key: 'aregoland_contacts', value: j([{ deviceId: ME, displayName: 'Ich' }, { deviceId: C1, displayName: C1, addedAt: 'gestern' }]) },
        { op: 'save', contact: contact(C1, { addedAt: 'vorgestern' }) },
        { op: 'save', contact: contact(C2, { addedAt: '2026-10-21T12:00:00+02:00' }) },
        { op: 'save', contact: contact(C2, { addedAt: '2026-10-21T10:00:00.001Z' }) },
        { op: 'save', contact: contact(C2, { addedAt: '2026-10-21T10:00:00.000Z' }) },
        { op: 'save', contact: contact(C2, { addedAt: '' }) },
        { op: 'save', contact: contact(C4), undefBack: ['addedAt'] },
        { op: 'save', contact: contact(C4, { addedAt: null }) },
        { op: 'save', contact: contact(C4, { addedAt: '2027-01-01' }) },
        { op: 'save', contact: '{"deviceId":5,"displayName":"Zahl","addedAt":"2026-10-21"}' },
        { op: 'remove', id: '5' },
        { op: 'load' },
      ],
    },
    {
      name: 'tombstones',
      steps: [
        { op: 'identity', deviceId: ME },
        { op: 'save', contact: contact(C1) },
        { op: 'remove', id: C1 },
        { op: 'save', contact: contact(C1, { displayName: 'Alt', addedAt: iso(T0 - DAY) }) },
        { op: 'raw', key: 'aregoland_contacts', value: j([{ deviceId: C1, displayName: 'Liegt noch', addedAt: iso(T0 - 2 * DAY) }]) },
        { op: 'raw', key: 'aregoland_contact_notes', value: j({ [C1]: { note: 'x' } }) },
        { op: 'save', contact: contact(C1, { displayName: 'Gleichalt', addedAt: iso(T0 + MIN) }) },
        { op: 'load' },
        { op: 'save', contact: contact(C1, { displayName: 'Jünger', addedAt: iso(T0 + 10 * MIN) }) },
        { op: 'load' },
        { op: 'remove', id: C1, via: 'revoke' },
        { op: 'save', contact: contact(C1, { displayName: 'Ohne Zeit', addedAt: 'nie' }) },
      ],
    },
    {
      name: 'remote',
      steps: [
        { op: 'identity', deviceId: ME },
        { op: 'roster', ids: [ME, SIS] },
        { op: 'apply', pot: 'contact', items: [contact(C1, { displayName: C1 }), contact(C2, { accountKeyJwk: PUB })] },
        { op: 'apply', pot: 'contact', items: [contact(SIS), contact(ME), contact(C1, { displayName: 'Neu', addedAt: iso(T0 + DAY) })] },
        { op: 'apply', pot: 'contact', items: [contact(C1, { displayName: 'Alt', addedAt: iso(T0) })] },
        { op: 'apply', pot: 'contact', removes: [{ id: C2, at: T0 + 3 * MIN }] },
        { op: 'load' },
        { op: 'apply', pot: 'contact', items: [contact(C2, { addedAt: iso(T0 + 2 * MIN) })] },
        { op: 'apply', pot: 'contact', items: [contact(C2, { addedAt: iso(T0 + 30 * MIN) })] },
        { op: 'load' },
        { op: 'state', pot: 'contact' },
      ],
    },
    {
      name: 'full-store',
      steps: [
        { op: 'identity', deviceId: ME },
        { op: 'save', contact: contact(C1) },
        { op: 'full', on: true },
        { op: 'save', contact: contact(C2) },
        { op: 'load' },
        { op: 'updateName', id: C2, name: 'Brett' },
        { op: 'remove', id: C1 },
        { op: 'markNonce', nonce: 'voll' },
        { op: 'nonceUsed', nonce: 'voll' },
        { op: 'full', on: false },
        { op: 'load' },
        { op: 'save', contact: contact(C4) },
      ],
    },
    {
      name: 'nonces',
      steps: [
        { op: 'nonceUsed', nonce: 'n1' },
        { op: 'markNonce', nonce: 'n1' },
        { op: 'nonceUsed', nonce: 'n1' },
        { op: 'markNonce', nonce: 'n1' },
        { op: 'markMany', n: 205 },
        { op: 'nonceUsed', nonce: 'n1' },
        { op: 'nonceUsed', nonce: 'm-204' },
        { op: 'raw', key: 'aregoland_used_nonces', value: '{"n1":1}' },
        { op: 'nonceUsed', nonce: 'n1' },
        { op: 'markNonce', nonce: 'n2' },
        { op: 'raw', key: 'aregoland_used_nonces', value: '["x",5,null,"y"]' },
        { op: 'nonceUsed', nonce: 'x' },
        { op: 'markNonce', nonce: 'z' },
        { op: 'raw', key: 'aregoland_used_nonces', value: 'kaputt' },
        { op: 'nonceUsed', nonce: 'x' },
      ],
    },
  ];
}

export const contacts = {
  async build() {
    return withRig('people-contacts-3882a', CONTACT_KEYS, async (rig) => {
      const crypto = await import('../../../src/app/auth/crypto');
      const lineage = await import('../../../src/app/lib/account-key-lineage');
      const tombs = await import('../../../src/app/lib/device-sync-tombstones');
      const devices = await import('../../../src/app/lib/account-devices');
      const ident = await import('../../../src/app/auth/identity');
      const engine = await import('../../../src/app/lib/sync-engine');
      const c = await import('../../../src/app/auth/contacts');
      c.initContactSync();
      c.wirePersonQueues(() => undefined);
      // Three account keys: K1 → K2 is the succession `retire` K1 lays.
      const pairs: Record<string, { publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey }> = {};
      for (const k of ['K1', 'K2', 'K3', 'K4']) pairs[k] = await crypto.exportKeyPairAsJWK(await crypto.generateIdentityKeyPair());
      const K = Object.fromEntries(Object.entries(pairs).map(([k, p]) => [k, j(p.publicKeyJwk)]));
      const retired = new Set<string>();
      const next: Record<string, string> = { K1: 'K2', K3: 'K4' };
      const me = () => ident.loadIdentity()?.deviceId ?? null;
      const own = () => devices.getAccountRoster().map((d) => d.deviceId);
      const retiredIn = () => [...retired].map((k) => K[k]);
      const contactIn = (id: unknown) => ({ me: me(), own: own(), tomb: tombs.tombstonedAt('contact', id as string), retired: retiredIn() });
      const scenarios = await play(rig, contactScenarios(K), commonOps(rig, () => ({ displayName: 'Ich', publicKeyJwk: PUB, createdAt: iso(T0) })), async (step) => {
        switch (step.op) {
          case 'load': return { in: { me: me() }, ret: text(c.loadContacts()) };
          case 'save': {
            const input = withUndef(step, JSON.parse(step.contact as string)) as { deviceId: string };
            const inn = give(contactIn(input.deviceId));
            return { in: inn, ret: text(c.saveContact(input as never)) };
          }
          case 'remove': {
            const inn = give({ me: me() });
            return { in: inn, ret: text(step.via === undefined ? c.removeContact(step.id as string) : c.removeContact(step.id as string, step.via as never)) };
          }
          case 'updateName': return { in: give({ me: me() }), ret: text(c.updateContactDisplayName(step.id as string, step.name as string)) };
          case 'clearName': return { in: { me: me() }, ret: text(c.clearContactDisplayName(step.id as string)) };
          case 'updateAlId': return { in: { me: me() }, ret: text(c.updateContactAlId(step.id as string, step.alId as string)) };
          case 'bindKey': return { in: { me: me() }, ret: text(c.bindContactAccountKey(step.id as string, JSON.parse(K[step.key as string]), step.cert as string)) };
          case 'retire': {
            const k = step.key as string;
            const s = await lineage.createAccountKeySuccession('rotate', pairs[k], pairs[next[k]]);
            await lineage.absorbAccountKeySuccessions([s], 'people-vectors');
            if (!(await lineage.isAccountKeyRetired(pairs[k].publicKeyJwk))) throw new Error(`people vectors: ${k} did not retire`);
            if (!lineage.isAccountKeyRetiredSync(pairs[k].publicKeyJwk)) throw new Error(`people vectors: ${k} not retired in the session memo`);
            retired.add(k);
            return { ret: undefined };
          }
          case 'apply': {
            const items = ((step.items as string[] | undefined) ?? []).map((t) => JSON.parse(t) as { deviceId: string });
            // What each entry's apply reads (the distributor applies them in order).
            const inn = items.map((it) => contactIn(it.deviceId));
            await engine.applySyncState({
              type: 'sync_state', full: false, maxSeq: 0, ts: iso(clock),
              pots: { [step.pot as string]: items },
              ...(step.removes ? { removes: { [step.pot as string]: step.removes as { id: string; at: number }[] } } : {}),
            }, 'people-vectors');
            return { in: inn, ret: undefined };
          }
          case 'state': {
            const snap = engine.snapshotPots().get(step.pot as string);
            return { ret: text(snap ? [...snap.values()] : null) };
          }
          case 'nonceUsed': return { ret: text(c.isNonceUsed(step.nonce as string)) };
          case 'markNonce': return { ret: text(c.markNonceUsed(step.nonce as string)) };
          case 'markMany':
            for (let n = 0; n < (step.n as number); n++) c.markNonceUsed(`m-${n}`);
            return { ret: undefined };
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: 'People: the contact store aregoland_contacts and the nonce ledger (3882a)', keys: K, scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof contacts.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-contacts', [
      ['no step makes the loader throw away a list', (s) => s.op === 'load' && s.ret === '[]'],
      ['no save was refused', (s) => s.op === 'save' && s.ret === 'false'],
    ]);
  },
};

// ── people-blocked.json ─────────────────────────────────────────────────────

const BLOCKED_KEYS = ['aregoland_blocked', 'aregoland_blocked_labels', 'aregoland_contact_ban_pending'] as const;

const BLOCKED: Scenario[] = [
  {
    name: 'block-unblock',
    steps: [
      { op: 'bLoad' },
      { op: 'isBlocked', id: C1 },
      { op: 'identity', deviceId: ME },
      { op: 'block', id: C1 },
      { op: 'block', id: C1 },
      { op: 'isBlocked', id: C1 },
      { op: 'block', id: C2, label: j({ displayName: '  Mia ', alId: ' AL-7 ', extra: 1 }) },
      { op: 'block', id: C3, label: j({ displayName: C4, alId: 'x'.repeat(201) }) },
      { op: 'block', id: C4, label: j({ displayName: 5, alId: '   ' }) },
      { op: 'block', id: 'f6f6f6f6f6f6', label: j({ alId: 'AL-8' }) },
      { op: 'block', id: 'a7a7a7a7a7a7', label: 'null' },
      { op: 'block', id: 'a8a8a8a8a8a8', label: j({ displayName: 'y'.repeat(200) }) },
      { op: 'bLabel', id: C2 },
      { op: 'bLabel', id: C3 },
      { op: 'bLabel', id: 'nope' },
      { op: 'bLoad' },
      { op: 'state' },
      { op: 'unblock', id: C2 },
      { op: 'unblock', id: C2 },
      { op: 'unblock', id: C1 },
      { op: 'block', id: C1 },
      { op: 'bLoad' },
      { op: 'state' },
    ],
  },
  {
    name: 'remote',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'apply', items: [{ deviceId: C1, blockedAt: iso(T0), displayName: ' Fern ', alId: 'AL-F' }, { deviceId: C2, blockedAt: '' }] },
      { op: 'apply', removes: [{ id: C1, at: T0 + 5 * MIN }] },
      { op: 'apply', items: [{ deviceId: C1, blockedAt: iso(T0 + MIN) }] },
      { op: 'apply', items: [{ deviceId: C1, blockedAt: '' }] },
      { op: 'apply', items: [{ deviceId: C1, blockedAt: 'kaputt' }] },
      { op: 'apply', items: [{ deviceId: C1, blockedAt: iso(T0 + 10 * MIN) }] },
      { op: 'bLoad' },
      { op: 'apply', removes: [{ id: C3, at: T0 }] },
      { op: 'apply', items: [{ deviceId: C3 }] },
      { op: 'apply', items: [{ deviceId: C3, blockedAt: iso(T0 + 20 * MIN), displayName: 7 }] },
      { op: 'bLoad' },
      { op: 'state' },
    ],
  },
  {
    name: 'stored-shapes',
    steps: [
      { op: 'identity', deviceId: ME },
      ...['kaputt', '', '[]', '{"a":1}', '"abc"', 'null', '5', '[1,"c3c3c3c3c3c3",null]'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_blocked', value },
        { op: 'bLoad' },
        { op: 'isBlocked', id: 'b' },
        { op: 'isBlocked', id: C1 },
        { op: 'block', id: 'zz', label: j({ displayName: 'Z' }) },
        { op: 'unblock', id: C1 },
      ]),
      { op: 'raw', key: 'aregoland_blocked', value: '["b"]' },
      ...['kaputt', '[1]', '5', 'null', '{"b":{"displayName":"Alt"},"zz":1}'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_blocked_labels', value },
        { op: 'bLabel', id: 'b' },
        { op: 'block', id: 'q', label: j({ alId: 'AL-Q' }) },
        { op: 'unblock', id: 'b' },
        { op: 'raw', key: 'aregoland_blocked', value: '["b"]' },
      ]),
    ],
  },
  {
    name: 'full-store',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'block', id: C1 },
      { op: 'full', on: true },
      { op: 'block', id: C2, label: j({ displayName: 'Brett' }) },
      { op: 'bLoad' },
      { op: 'isBlocked', id: C2 },
      { op: 'unblock', id: C1 },
      { op: 'full', on: false },
      { op: 'bLoad' },
    ],
  },
];

export const blocked = {
  async build() {
    return withRig('people-blocked-3882a', BLOCKED_KEYS, async (rig) => {
      const tombs = await import('../../../src/app/lib/device-sync-tombstones');
      const engine = await import('../../../src/app/lib/sync-engine');
      const c = await import('../../../src/app/auth/contacts');
      c.initContactSync();
      // The server mirror is offline here: its queue note is part of the record.
      const realFetch = globalThis.fetch;
      globalThis.fetch = (() => Promise.reject(new TypeError('offline'))) as typeof fetch;
      try {
        const tomb = (id: unknown) => tombs.tombstonedAt('blocked', id as string);
        const scenarios = await play(rig, itemsAsText(BLOCKED), commonOps(rig, () => ({ displayName: 'Ich', publicKeyJwk: PUB, createdAt: iso(T0) })), async (step) => {
          switch (step.op) {
            case 'bLoad': return { ret: text(c.loadBlocked()) };
            case 'isBlocked': return { ret: text(c.isBlocked(step.id as string)) };
            case 'bLabel': return { ret: text(c.loadBlockedLabel(step.id as string)) };
            case 'block': {
              const inn = give({ tomb: tomb(step.id) });
              return { in: inn, ret: text(step.label === undefined ? c.blockContact(step.id as string) : c.blockContact(step.id as string, JSON.parse(step.label as string))) };
            }
            case 'unblock': return { ret: text(c.unblockContact(step.id as string)) };
            case 'apply': {
              const items = ((step.items as string[] | undefined) ?? []).map((t) => JSON.parse(t) as { deviceId: string });
              const inn = items.map((it) => ({ tomb: tomb(it.deviceId) }));
              await engine.applySyncState({
                type: 'sync_state', full: false, maxSeq: 0, ts: iso(clock),
                pots: { blocked: items },
                ...(step.removes ? { removes: { blocked: step.removes as { id: string; at: number }[] } } : {}),
              }, 'people-vectors');
              return { in: inn, ret: undefined };
            }
            case 'state': {
              const snap = engine.snapshotPots().get('blocked');
              return { ret: text(snap ? [...snap.values()] : null) };
            }
            default: throw new Error(`people vectors: no op ${step.op}`);
          }
        });
        return { about: 'People: the block list aregoland_blocked and its labels (3882a)', scenarios };
      } finally {
        globalThis.fetch = realFetch;
      }
    });
  },
  async check(doc: Awaited<ReturnType<typeof blocked.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-blocked', [
      ['no step throws', throws],
      ['the substring answer of a stored text never shows', (s) => s.op === 'isBlocked' && s.ret === 'true'],
    ]);
  },
};

// ── people-categories.json ──────────────────────────────────────────────────

const CATEGORY_KEYS = ['aregoland_contact_categories', 'aregoland_contact_categories_at'] as const;

const CATEGORIES: Scenario[] = [
  {
    name: 'remote-remove',
    steps: [
      { op: 'cLoad' },
      { op: 'known' },
      { op: 'apply', items: [{ deviceId: C1, categories: ['family', '', 5, 'family'], updatedAt: iso(T0) }] },
      { op: 'apply', items: [{ deviceId: C1, categories: ['friends'], updatedAt: iso(T0 - MIN) }] },
      { op: 'apply', items: [{ deviceId: C1, categories: ['friends'], updatedAt: iso(T0) }] },
      { op: 'apply', items: [{ deviceId: C1, categories: [], updatedAt: iso(T0 + MIN) }] },
      { op: 'apply', items: [{ deviceId: C2, categories: ['work'] }] },
      { op: 'apply', items: [{ deviceId: C2, categories: ['x'], updatedAt: '' }] },
      { op: 'apply', items: [{ deviceId: C2, categories: ['y'], updatedAt: 'kaputt' }] },
      { op: 'apply', items: [{ deviceId: C2, categories: ['z'], updatedAt: iso(T0) }] },
      { op: 'apply', items: [{ deviceId: C3, categories: 'family', updatedAt: iso(T0) }, { deviceId: '', categories: [], updatedAt: iso(T0) }] },
      { op: 'apply', items: [{ deviceId: C4, categories: ['a'], updatedAt: 5 }] },
      { op: 'cLoad' },
      { op: 'known' },
      { op: 'known', keep: ['vip', '', 'family'] },
      { op: 'state' },
      { op: 'remove', id: C1 },
      { op: 'remove', id: C1 },
      { op: 'removeLocal', id: C2 },
      { op: 'removeLocal', id: C2 },
      { op: 'apply', removes: [{ id: C4, at: T0 + 5 * MIN }] },
      { op: 'apply', removes: [{ id: 'nope', at: T0 + 5 * MIN }] },
      { op: 'cLoad' },
      { op: 'apply', items: [{ deviceId: C1, categories: ['family'], updatedAt: iso(T0 - DAY) }] },
      { op: 'apply', items: [{ deviceId: C1, categories: ['family'], updatedAt: iso(T0 + DAY) }] },
      { op: 'cLoad' },
    ],
  },
  {
    name: 'stored-shapes',
    steps: [
      ...['kaputt', '[]', '5', 'null', '{"c3c3c3c3c3c3":"x","d4":["a",7,"b"],"e5":null}'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_contact_categories', value },
        { op: 'cLoad' },
        { op: 'known' },
        { op: 'state' },
      ]),
      { op: 'raw', key: 'aregoland_contact_categories_at', value: '{"c3c3c3c3c3c3":"2027-01-01T00:00:00.000Z"}' },
      { op: 'apply', items: [{ deviceId: C1, categories: ['neu'], updatedAt: iso(T0) }] },
      { op: 'raw', key: 'aregoland_contact_categories_at', value: '["x"]' },
      { op: 'apply', items: [{ deviceId: C1, categories: ['neu'], updatedAt: iso(T0) }] },
      { op: 'raw', key: 'aregoland_contact_categories', value: '{}' },
      { op: 'raw', key: 'aregoland_contact_categories_at', value: '{"d4d4d4d4d4d4d4d4d4d4d4d4":"x"}' },
      { op: 'remove', id: C2 },
      { op: 'cLoad' },
    ],
  },
  {
    name: 'full-store',
    steps: [
      { op: 'apply', items: [{ deviceId: C1, categories: ['family'], updatedAt: iso(T0) }] },
      { op: 'full', on: true },
      { op: 'apply', items: [{ deviceId: C2, categories: ['work'], updatedAt: iso(T0) }] },
      { op: 'remove', id: C1 },
      { op: 'cLoad' },
      { op: 'full', on: false },
      { op: 'cLoad' },
    ],
  },
];

export const categories = {
  async build() {
    return withRig('people-categories-3882a', CATEGORY_KEYS, async (rig) => {
      const engine = await import('../../../src/app/lib/sync-engine');
      const tombs = await import('../../../src/app/lib/device-sync-tombstones');
      const cat = await import('../../../src/app/lib/contact-categories');
      cat.initContactCategoriesSync();
      const scenarios = await play(rig, itemsAsText(CATEGORIES), commonOps(rig, () => ({})), async (step) => {
        switch (step.op) {
          case 'cLoad': return { ret: text(cat.loadContactCategories()) };
          case 'known': return { ret: text(step.keep === undefined ? cat.knownContactCategoryIds() : cat.knownContactCategoryIds(step.keep as string[])) };
          case 'remove': return { ret: text(cat.removeContactCategories(step.id as string)) };
          case 'removeLocal': return { ret: text(cat.removeContactCategoriesLocal(step.id as string)) };
          case 'apply': {
            const items = ((step.items as string[] | undefined) ?? []).map((t) => JSON.parse(t) as { deviceId: string });
            const inn = items.map((it) => ({ tomb: tombs.tombstonedAt('contact_category', it.deviceId) }));
            await engine.applySyncState({
              type: 'sync_state', full: false, maxSeq: 0, ts: iso(clock),
              pots: { contact_category: items },
              ...(step.removes ? { removes: { contact_category: step.removes as { id: string; at: number }[] } } : {}),
            }, 'people-vectors');
            return { in: inn, ret: undefined };
          }
          case 'state': {
            const snap = engine.snapshotPots().get('contact_category');
            return { ret: text(snap ? [...snap.values()] : null) };
          }
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: 'People: the contact categories and their stamps (3882a)', scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof categories.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-categories', [['no remote state taken', (s) => s.op === 'cLoad' && s.ret !== '{}']]);
  },
};

// ── people-notes.json ───────────────────────────────────────────────────────

const NOTES: Scenario[] = [
  {
    name: 'notes',
    steps: [
      { op: 'nLoad' },
      { op: 'nGet', id: C1 },
      { op: 'nSave', id: C1, fields: j({ phone: ' 0171 ', note: 'Zeile 1\nZeile 2  ', nickname: 'Anni' }) },
      { op: 'nSave', id: C1, fields: j({ email: 'a@b.de', phone: '  ' }) },
      { op: 'nSave', id: C1, fields: j({ unknown: 'x', birthday: '01.02.2003' }) },
      { op: 'nSave', id: C2, fields: j({ address: ' ' }) },
      { op: 'nSave', id: '', fields: j({ note: 'x' }) },
      { op: 'nSave', id: C2, fields: j({ note: 5 }) },
      { op: 'nGet', id: C1 },
      { op: 'nGet', id: C2 },
      { op: 'nGet', id: '' },
      { op: 'nSave', id: C1, fields: j({ phone: '', note: '', nickname: '', email: '', birthday: ' ' }) },
      { op: 'nLoad' },
      { op: 'nSave', id: C3, fields: j({ nickname: 'Drei' }) },
      { op: 'nDelete', id: C3 },
      { op: 'nDelete', id: C3 },
      { op: 'nLoad' },
    ],
  },
  {
    name: 'stored-shapes',
    steps: [
      ...['kaputt', '[]', '5', 'null', '"abc"', '{"c3c3c3c3c3c3":{"z":1,"note":"alt"},"x":7}'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_contact_notes', value },
        { op: 'nLoad' },
        { op: 'nGet', id: C1 },
        { op: 'nGet', id: '1' },
        { op: 'nSave', id: C1, fields: j({ note: 'neu' }) },
        { op: 'raw', key: 'aregoland_contact_notes', value },
        { op: 'nSave', id: C1, fields: j({ note: '' }) },
        { op: 'raw', key: 'aregoland_contact_notes', value },
        { op: 'nDelete', id: C1 },
        { op: 'raw', key: 'aregoland_contact_notes', value },
        { op: 'nDelete', id: 'x' },
      ]),
    ],
  },
  {
    name: 'full-store',
    steps: [
      { op: 'nSave', id: C1, fields: j({ note: 'vorher' }) },
      { op: 'full', on: true },
      { op: 'nSave', id: C1, fields: j({ note: 'Brett' }) },
      { op: 'nGet', id: C1 },
      { op: 'nDelete', id: C1 },
      { op: 'full', on: false },
      { op: 'nLoad' },
    ],
  },
];

export const notes = {
  async build() {
    return withRig('people-notes-3882a', ['aregoland_contact_notes'], async (rig) => {
      const n = await import('../../../src/app/lib/contact-notes');
      const scenarios = await play(rig, NOTES, commonOps(rig, () => ({})), async (step) => {
        switch (step.op) {
          case 'nLoad': return { ret: text(n.loadContactNotes()) };
          case 'nGet': return { ret: text(n.getContactNote(step.id as string)) };
          case 'nSave': return { ret: text(n.saveContactNote(step.id as string, JSON.parse(step.fields as string))) };
          case 'nDelete': return { ret: text(n.deleteContactNote(step.id as string)) };
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: 'People: the own notes on contacts aregoland_contact_notes (3882a)', scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof notes.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-notes', [['no step throws', throws]]);
  },
};

// ── people-shares.json ──────────────────────────────────────────────────────

const share = (rec: string, from: string, over: Record<string, unknown> = {}) => j({
  recommendedDeviceId: rec, recommendedDisplayName: `R ${rec.slice(0, 4)}`, fromDeviceId: from, fromDisplayName: `F ${from.slice(0, 4)}`, receivedAt: T0, ...over,
});

const SHARES: Scenario[] = [
  {
    name: 'shares',
    steps: [
      { op: 'sLoad' },
      { op: 'sGet', id: C1 },
      { op: 'sAdd', share: share(C1, C2) },
      { op: 'sAdd', share: share(C3, C2, { recommendedPublicKeyJwk: PUB, recommendedAlId: 'AL-3' }) },
      { op: 'sAdd', share: share(C1, C4, { receivedAt: T0 + MIN, z: 1 }) },
      { op: 'sGet', id: C1 },
      { op: 'sGet', id: 'nope' },
      { op: 'sLoad' },
      { op: 'sRemove', id: C3 },
      { op: 'sRemove', id: C3 },
      { op: 'sLoad' },
    ],
  },
  {
    name: 'stored-shapes',
    steps: [
      ...['kaputt', '', '{}', '5', 'null', '[null]', '[1,{"recommendedDeviceId":"c3c3c3c3c3c3"},"x"]'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_contact_shares', value },
        { op: 'sLoad' },
        { op: 'sGet', id: C1 },
        { op: 'sAdd', share: share(C2, C4) },
        { op: 'raw', key: 'aregoland_contact_shares', value },
        { op: 'sRemove', id: C1 },
      ]),
    ],
  },
  {
    name: 'full-store',
    steps: [
      { op: 'sAdd', share: share(C1, C2) },
      { op: 'full', on: true },
      { op: 'sAdd', share: share(C3, C2) },
      { op: 'sLoad' },
      { op: 'sRemove', id: C1 },
      { op: 'full', on: false },
      { op: 'sLoad' },
    ],
  },
];

export const shares = {
  async build() {
    return withRig('people-shares-3882a', ['aregoland_contact_shares'], async (rig) => {
      const s = await import('../../../src/app/lib/contact-shares');
      const scenarios = await play(rig, SHARES, commonOps(rig, () => ({})), async (step) => {
        switch (step.op) {
          case 'sLoad': return { ret: text(s.loadContactShares()) };
          case 'sGet': return { ret: text(s.getContactShare(step.id as string)) };
          case 'sAdd': return { ret: text(s.addContactShare(JSON.parse(step.share as string))) };
          case 'sRemove': return { ret: text(s.removeContactShare(step.id as string)) };
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: 'People: incoming contact recommendations aregoland_contact_shares (3882a)', scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof shares.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-shares', [['no step throws', throws]]);
  },
};

// ── people-bans.json ────────────────────────────────────────────────────────

const BANS: Scenario[] = [
  {
    name: 'mirror',
    steps: [
      { op: 'ban', target: C1, answers: [null] },
      { op: 'identity', deviceId: ME },
      { op: 'ban', target: ME, answers: [] },
      { op: 'ban', target: '', answers: [] },
      { op: 'ban', target: C1, answers: [null] },
      { op: 'ban', target: C2, answers: [503] },
      { op: 'unban', target: C1, answers: [429] },
      { op: 'ban', target: C3, answers: [400] },
      { op: 'retry', answers: [500, 408] },
      { op: 'ban', target: C4, answers: [200, 204, 404] },
      { op: 'unban', target: '', answers: [] },
      { op: 'unban', target: C3, answers: [null] },
      { op: 'retry', answers: [null] },
      { op: 'retry', answers: [201] },
    ],
  },
  {
    name: 'stored-shapes',
    steps: [
      { op: 'identity', deviceId: ME },
      ...[
        'kaputt', '{}', 'null',
        j([{ target: C1, op: 'set', at: T0 }, { target: C2, op: 'revoke', at: T0 - 31 * DAY }, { target: C3, op: 'x', at: T0 }, { target: '', op: 'set', at: T0 }, null, { target: C4, op: 'set', at: String(T0) }, { target: 'f6f6f6f6f6f6', op: 'revoke', at: T0 - 29 * DAY, extra: [1] }]),
        j([{ target: C1, op: 'set', at: T0 + 30 * DAY }]),
      ].flatMap((value) => [
        { op: 'raw', key: 'aregoland_contact_ban_pending', value },
        { op: 'retry', answers: [null] },
        { op: 'raw', key: 'aregoland_contact_ban_pending', value },
        { op: 'ban', target: C2, answers: [500] },
        { op: 'raw', key: 'aregoland_contact_ban_pending', value },
        { op: 'retry', answers: [200, 200, 200, 200, 200] },
      ]),
      { op: 'raw', key: 'aregoland_contact_ban_pending', value: j(Array.from({ length: 205 }, (_, i) => ({ target: `t${i}`, op: 'set', at: T0 }))) },
      { op: 'ban', target: C1, answers: [null] },
    ],
  },
  {
    name: 'full-store',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'ban', target: C1, answers: [null] },
      { op: 'full', on: true },
      { op: 'ban', target: C2, answers: [null] },
      { op: 'retry', answers: [200, null] },
      { op: 'full', on: false },
      { op: 'retry', answers: [200, 200, 200] },
    ],
  },
];

export const bans = {
  async build() {
    return withRig('people-bans-3882a', ['aregoland_contact_ban_pending'], async (rig) => {
      const crypto = await import('../../../src/app/auth/crypto');
      const b = await import('../../../src/app/lib/contact-bans');
      const keys = await crypto.exportKeyPairAsJWK(await crypto.generateIdentityKeyPair());
      const realFetch = globalThis.fetch;
      let answers: (number | null)[] = [];
      const sent: string[] = [];
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { target_id?: string };
        sent.push(`${url} ${body.target_id}`);
        // Past the planned answers the device is offline.
        const a = answers.shift() ?? null;
        if (a === null) throw new TypeError('offline');
        return new Response(null, { status: a });
      }) as typeof fetch;
      try {
        const scenarios = await play(rig, BANS, commonOps(rig, () => ({ displayName: 'Ich', ...keys, createdAt: iso(T0) })), async (step) => {
          answers = [...(step.answers as (number | null)[])];
          sent.length = 0;
          const inn = { me: (await import('../../../src/app/auth/identity')).loadIdentity()?.deviceId ?? null };
          let ret: unknown;
          switch (step.op) {
            case 'ban': ret = await b.registerContactBan(step.target as string); break;
            case 'unban': ret = await b.revokeContactBan(step.target as string); break;
            case 'retry': ret = await b.retryPendingContactBans(); break;
            default: throw new Error(`people vectors: no op ${step.op}`);
          }
          // The retry a success starts runs on its own; let it finish.
          for (let n = 0; n < 20; n++) await new Promise((r) => setTimeout(r, 0));
          return { in: inn, ret: text(ret), extra: { sent: [...sent] } };
        });
        return { about: 'People: the server mirror queue of contact blocks aregoland_contact_ban_pending (3882a)', scenarios };
      } finally {
        globalThis.fetch = realFetch;
      }
    });
  },
  async check(doc: Awaited<ReturnType<typeof bans.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-bans', [['no ban mirrored', (s) => s.op === 'ban' && s.ret === 'true']]);
  },
};

// ── people-sweep.json ───────────────────────────────────────────────────────

const SWEEP_KEYS = ['aregoland_tombstone_sweep_at', 'aregoland_tombstone_404_seen', 'aregoland_contacts'] as const;

const sweepContacts = (...ids: string[]) => j(ids.map((id) => ({ deviceId: id, displayName: `N ${id.slice(0, 2)}`, publicKeyJwk: PUB, addedAt: iso(T0 - DAY) })));

const SWEEP: Scenario[] = [
  {
    name: 'window',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_contacts', value: sweepContacts(C1, C2) },
      { op: 'sweep', answers: { [C1]: 200, [C2]: 200 } },
      { op: 'sweep', answers: {}, fresh: false },
      { op: 'sweep', answers: {} },
      { op: 'sweep', answers: { [C1]: 410, [C2]: null }, now: T0 + 8 * DAY },
      { op: 'raw', key: 'aregoland_tombstone_sweep_at', value: String(T0 + 30 * DAY) },
      { op: 'sweep', answers: { [C2]: 200 }, now: T0 + 9 * DAY },
      ...[' 12 ', '0x10', '1e3', 'abc', '-5', '', 'Infinity'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_tombstone_sweep_at', value },
        { op: 'sweep', answers: { [C2]: 200 }, now: T0 + 10 * DAY },
      ]),
      { op: 'raw', key: 'aregoland_tombstone_sweep_at', value: String(T0 + 10 * DAY - 7 * DAY + 1) },
      { op: 'sweep', answers: {}, now: T0 + 10 * DAY },
      { op: 'raw', key: 'aregoland_tombstone_sweep_at', value: String(T0 + 10 * DAY - 7 * DAY) },
      { op: 'sweep', answers: { [C2]: 200 }, now: T0 + 10 * DAY },
    ],
  },
  {
    name: 'not-found-twice',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_contacts', value: sweepContacts(C1, C2, C3, 'nicht-hex') },
      { op: 'sweep', answers: { [C1]: 404, [C2]: 404, [C3]: 404 } },
      { op: 'sweep', answers: { [C1]: 404, [C2]: 200, [C3]: 500 }, now: T0 + 7 * DAY },
      { op: 'sweep', answers: { [C1]: 404, [C2]: 404, [C3]: 404 }, now: T0 + 14 * DAY },
      { op: 'raw', key: 'aregoland_tombstone_404_seen', value: j({ [C2]: T0 + 100 * DAY, [C3]: 'x', gone: T0 }) },
      { op: 'sweep', answers: { [C2]: 404, [C3]: 404 }, now: T0 + 21 * DAY },
      { op: 'sweep', answers: { [C2]: 404, [C3]: 410 }, now: T0 + 28 * DAY },
      { op: 'raw', key: 'aregoland_tombstone_404_seen', value: '[1]' },
      { op: 'sweep', answers: { [C2]: 404 }, now: T0 + 35 * DAY },
      { op: 'raw', key: 'aregoland_tombstone_404_seen', value: 'kaputt' },
      { op: 'sweep', answers: { [C2]: 200 }, now: T0 + 42 * DAY },
    ],
  },
  {
    name: 'heard-and-guardians',
    steps: [
      { op: 'identity', deviceId: ME, guardians: [C1, C2] },
      { op: 'raw', key: 'aregoland_contacts', value: sweepContacts(C3, C4) },
      { op: 'raw', key: 'aregoland_device_last_seen', value: j({ [C3]: iso(T0 - DAY), [C4]: iso(T0 - 8 * DAY), [C1]: iso(T0 + DAY) }) },
      { op: 'raw', key: 'aregoland_call_log', value: j([{ id: 'k1', contactId: C2, contactName: 'x', callType: 'audio', direction: 'missed', timestamp: T0 - DAY, duration: 0 }, { id: 'k2', contactId: C4, contactName: 'y', callType: 'video', direction: 'outgoing', timestamp: T0, duration: 5 }, { id: 'k3', contactId: C2, contactName: 'x', callType: 'audio', direction: 'incoming', timestamp: T0 - 3 * DAY, duration: 9 }]) },
      { op: 'sweep', answers: { [C1]: 410, [C4]: 410 } },
      { op: 'sweep', answers: { [C1]: 410, [C2]: 410, [C3]: 410 }, now: T0 + 8 * DAY },
      { op: 'sweep', answers: { [C2]: 410 }, now: T0 + 16 * DAY },
    ],
  },
];

export const sweep = {
  async build() {
    return withRig('people-sweep-3882a', SWEEP_KEYS, async (rig) => {
      const prune = await import('../../../src/app/lib/contact-tombstone-prune');
      const c = await import('../../../src/app/auth/contacts');
      const rosters = await import('../../../src/app/lib/contact-device-rosters');
      const chats = await import('../../../src/app/lib/chats');
      const calls = await import('../../../src/app/lib/calls');
      const ident = await import('../../../src/app/auth/identity');
      const profiles = await import('../../../src/app/lib/shared-contact-profiles');
      const lastSeen = await import('../../../src/app/lib/device-last-seen');
      const { isDeviceId } = await import('../../../src/app/auth/crypto');
      c.wirePersonQueues(() => undefined);
      /**
       * What the sweep's adapter gathers from other cards before it asks the
       * core (the same reads as `pruneTombstonedKnownDevices`): the candidates
       * in order, whether each may be asked at all, its last incoming call and
       * last-seen mark, and the guardians.
       */
      const gathered = () => {
        const candidates = new Set<string>();
        for (const x of c.loadContacts()) if (x.deviceId) candidates.add(x.deviceId);
        for (const r of rosters.getAllContactRosters()) for (const d of r.devices) if (d?.deviceId) candidates.add(d.deviceId);
        for (const chat of chats.loadPersistedChats()) if (!chat.isGroup && chat.id) candidates.add(chat.id);
        const lastIncomingCall = new Map<string, number>();
        for (const call of calls.loadCallLog()) {
          if (!call.contactId) continue;
          candidates.add(call.contactId);
          if (call.direction === 'outgoing') continue;
          const at = Number(call.timestamp);
          if (Number.isFinite(at) && at > (lastIncomingCall.get(call.contactId) ?? 0)) lastIncomingCall.set(call.contactId, at);
        }
        const guardians = ident.getVerwalter();
        for (const g of guardians) candidates.add(g);
        candidates.delete(ME);
        return {
          candidates: [...candidates].map((id) => ({
            id,
            check: isDeviceId(id) && !profiles.isDeletedAccountContact(id),
            call: lastIncomingCall.get(id) ?? 0,
            seen: lastSeen.getDeviceLastSeen(id),
          })),
          guardians,
        };
      };
      const realFetch = globalThis.fetch;
      let answers: Record<string, number | null> = {};
      const asked: string[] = [];
      globalThis.fetch = (async (url: string) => {
        const m = /^\/whoami\/(.+)$/.exec(String(url));
        if (!m) throw new TypeError('offline');
        const id = decodeURIComponent(m[1]);
        asked.push(id);
        if (!(id in answers)) throw new Error(`people vectors: no answer planned for ${id}`);
        const a = answers[id];
        if (a === null) throw new TypeError('offline');
        return new Response(null, { status: a });
      }) as typeof fetch;
      try {
        const scenarios = await play(rig, SWEEP, commonOps(rig, () => ({ displayName: 'Ich', publicKeyJwk: PUB, createdAt: iso(T0) })), async (step) => {
          answers = step.answers as Record<string, number | null>;
          asked.length = 0;
          if (step.fresh !== false) prune.resetTombstoneSweepSession();
          const inn = gathered();
          const ret = await prune.pruneTombstonedKnownDevices(ME);
          return { in: inn, ret: text(ret), extra: { asked: [...asked] } };
        });
        return { about: 'People: the tombstone sweep — its marks and decisions (3882a)', scenarios };
      } finally {
        globalThis.fetch = realFetch;
      }
    });
  },
  async check(doc: Awaited<ReturnType<typeof sweep.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-sweep', [['nothing was ever purged', (s) => s.op === 'sweep' && s.ret === 'true']]);
  },
};
