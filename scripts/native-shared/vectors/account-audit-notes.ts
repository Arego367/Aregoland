/**
 * Audit note vectors (N2, 3642o, card 2 guardian side part 4b, 3900al): the
 * guardian's audit notes to the child and their rebind onto a replacement
 * device — written by the web app's own code in `guardian-audit-notify.ts`
 * before it ran on the core:
 *
 *   * a guardian action in both logs: the own entry, and a note to every
 *     device of the child-person when the action's signature is handed in
 *     (named devices, an unknown child, no signature, no signed time, no key);
 *   * the rebind: a removed device's notes rescued (again, nothing to rescue),
 *     marks from the state, a run that signs and sends to the new device, one
 *     that finds nothing, one whose child is not known yet (kept, or dropped
 *     when no note is open), one whose signing fails (kept); orphans dropped
 *     when no linked child takes them (not while the server names children the
 *     cache does not), once every device is served; the done memory's cap;
 *   * the farewell when a link is undone: signed then cleared and sent, nothing
 *     to send, the signing failing (nothing touched), a touch-bound key (only
 *     the other deliveries cleared, the orphans dropped).
 *
 * Fixed keys and a deterministic signer, so the packages are the same in every
 * run. After every step: the answer, the three rebind stores, the outbox, the
 * guardian's own log and what went out on the relay. Built in a process of its
 * own (`isolated.ts`). The committed file is the web app's behaviour from
 * before the switch (`core/tests/vectors_account_audit_notes.rs`).
 */
import { installEnv, p256FromScalar, pattern } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 3, 10, 0, 0);
const relayed: unknown[] = [];
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

function installSocket(): () => void {
  const g = globalThis as Record<string, unknown>;
  const had = g.WebSocket;
  class FakeSocket {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    readyState = 1;
    private sent = false;
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onmessage: (() => void) | null = null;
    constructor() { setTimeout(() => this.onopen?.(), 0); }
    addEventListener() {}
    removeEventListener() {}
    send(text: string) {
      const frame = JSON.parse(text) as { type?: string };
      if (this.sent || frame.type === 'join') return;
      this.sent = true;
      relayed.push(frame);
    }
    close() { this.readyState = 3; }
  }
  g.WebSocket = FakeSocket;
  const hadLocation = Object.getOwnPropertyDescriptor(g, 'location');
  Object.defineProperty(g, 'location', { configurable: true, writable: true, value: { origin: 'https://app.aregoland.eu', protocol: 'https:', host: 'app.aregoland.eu', hostname: 'app.aregoland.eu', href: 'https://app.aregoland.eu/' } });
  return () => {
    g.WebSocket = had;
    if (hadLocation) Object.defineProperty(g, 'location', hadLocation); else delete g.location;
  };
}

export async function build() {
  const env = installEnv('account-audit-notes-vectors-3900al');
  const unsocket = installSocket();
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const C = await import('../../../src/app/auth/crypto');
    const N = await import('../../../src/app/lib/guardian-audit-notify');
    const OB = await import('../../../src/app/lib/guardian-delivery-outbox');
    await core.whenCards();
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    win.addEventListener = () => {};
    if (typeof (globalThis as unknown as { document?: unknown }).document !== 'object') (globalThis as unknown as { document: unknown }).document = { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' };
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };

    const k = p256FromScalar(pattern(32, 211));
    const GID = await C.deriveDeviceIdFromJwk(k.publicJwk);
    const me = { deviceId: GID, publicKeyJwk: k.publicJwk, keyType: 'jwk' };
    const touch = { ...me, keyType: 'webauthn' };
    const signer = { keyType: 'jwk', privateKeyJwk: k.privateJwk } as never;
    const broken = { keyType: 'jwk', privateKeyJwk: { kty: 'EC' } } as never;
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: GID, displayName: 'Mama', publicKeyJwk: k.publicJwk, privateKeyJwk: k.privateJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' }));

    const KEYS = {
      pending: 'aregoland_audit_rebind_pending', done: 'aregoland_audit_rebind_done', orphans: 'aregoland_audit_rebind_orphans',
      outbox: 'aregoland_pending_guardian_deliveries', glog: 'aregoland_guardian_audit_detail', linked: 'aregoland_linked_children',
    };
    const T = (m: number) => new RealDate(Date.UTC(2026, 10, 2, 8, m, 0)).toISOString();
    const rows = (...r: Array<[string, string | null, string | null]>) => JSON.stringify(r.map(([childId, groupId, alId]) => ({ childId, ...(groupId ? { groupId } : {}), ...(alId ? { alId } : {}), displayName: 'Kind' })));

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const action = (label: string, child: string, kategorie: string, aktion: string, opts: Record<string, unknown> = {}, who: Record<string, unknown> = me) =>
      st({ op: 'note', label, guardian: who.deviceId, jwk: who.publicKeyJwk === undefined ? null : JSON.stringify(who.publicKeyJwk), child, kategorie, aktion, opts: JSON.stringify(opts) }, () => N.noteGuardianAction(who as never, child, kategorie, aktion, opts as never));
    const sig = (n: number) => `sig-${n}`;

    // ── A guardian action in both logs ──────────────────────────────────────
    raw(KEYS.linked, rows(['A1', 'A1', 'AL-A'], ['A2', 'A1', 'AL-A'], ['B1', null, null]));
    action('the anchor read, to every device of the child', 'A1', 'konto', 'account_anchor_read', { signature: sig(1), signedTimestamp: T(1) });
    action('the export, named by the second device', 'A2', 'export', 'art20_export', { signature: sig(2), signedTimestamp: T(2) });
    action('a contact approved (no note: its own package)', 'A1', 'contact_approval', 'approve_contact', { detail: 'Lena' });
    action('named devices only', 'A1', 'konto', 'account_anchor_read', { signature: sig(3), signedTimestamp: T(3), childDeviceIds: ['A2', '', 'X9'] });
    action('a child the cache does not know', 'Z1', 'guardian_link', 'removed_by_guardian', { signature: sig(4), signedTimestamp: T(4) });
    action('a signed time that is empty', 'B1', 'konto', 'account_anchor_read', { signature: sig(5), signedTimestamp: '' });
    action('a signature without its time (now)', 'B1', 'konto', 'account_anchor_read', { signature: sig(6) });
    action('no key to carry', 'B1', 'konto', 'account_anchor_created', { signature: sig(7), signedTimestamp: T(7) }, { deviceId: GID });
    action('no action', 'B1', 'konto', '', { signature: sig(8), signedTimestamp: T(8) });
    st({ op: 'key', aktion: 'account_anchor_read', timestamp: T(1) }, () => N.auditNoteDeliveryKey('account_anchor_read', T(1)));

    // ── The rebind ──────────────────────────────────────────────────────────
    const rescue = (label: string, device: string) => st({ op: 'rescue', label, device }, () => N.rescueAuditNotesBeforeDeviceRemoval(device));
    const flush = (label: string, s: unknown = signer) => st({ op: 'flush', label, failing: s === broken }, () => N.flushAuditRebind(me as never, s as never));
    const mark = (label: string, device: string) => st({ op: 'mark', label, device }, () => N.markDeviceForAuditRebind(device));
    const sync = (label: string) => st({ op: 'sync', label }, () => N.syncAuditRebindFromState());
    const has = (label: string) => st({ op: 'has', label }, () => N.hasAuditRebindPending());
    const drop = (label: string, count: number) => st({ op: 'drop', label, count }, () => N.dropUnreachableAuditOrphans(count));
    const clear = (label: string, device: string) => st({ op: 'clear', label, device }, () => OB.clearGuardianDeliveriesForChild(device));
    const farewell = (label: string, device: string, who: unknown = me, s: unknown = signer) => st({ op: 'farewell', label, device, touch: who === touch, failing: s === broken }, () => N.farewellAuditAndClear(who as never, s as never, device));

    has('nothing marked');
    rescue('the first device is removed', 'A1');
    has('its sibling is marked');
    rescue('the same device again (nothing lost, nothing twice)', 'A1');
    rescue('a device without notes', 'B1');
    rescue('no device', '');
    clear('the outbox of the removed device cleared', 'A1');
    flush('the sibling has its own notes: nothing to rebind');
    // The replacement device joins.
    raw(KEYS.linked, rows(['A2', 'A2', 'AL-A'], ['A3', 'A2', 'AL-A'], ['B1', null, null]));
    sync('the state marks the new device');
    mark('a device already served', 'A2');
    mark('no device', '');
    flush('signing fails: the mark stays', broken);
    clock(60_000);
    flush('signed and sent to the new device; the orphans go once all are served');
    flush('nothing left');
    // A device the cache does not know yet.
    mark('a device not in the cache', 'N1');
    flush('its child is not known yet, notes are open: kept');
    clear('every note gone', 'A2');
    clear('every note gone (2)', 'A3');
    clear('every note gone (3)', 'Z1');
    clear('every note gone (4)', 'X9');
    clear('every note gone (5)', 'B1');
    flush('an orphan is still open: the mark stays');

    // Orphans without a child.
    action('a note for the child to be removed', 'A2', 'konto', 'account_anchor_read', { signature: sig(9), signedTimestamp: T(9) });
    rescue('removed again', 'A2');
    raw(KEYS.linked, null);
    drop('the server names a child the cache does not: kept', 1);
    drop('no child left: dropped', 0);
    raw(KEYS.linked, rows(['B1', null, null]));
    action('a note for B', 'B1', 'konto', 'account_anchor_read', { signature: sig(10), signedTimestamp: T(10) });
    rescue('B removed', 'B1');
    raw(KEYS.linked, rows(['C1', null, 'AL-C']));
    drop('another child only: dropped', 1);

    // The done memory's cap.
    raw(KEYS.done, JSON.stringify(Array.from({ length: 500 }, (_, i) => `D${i}`)));
    raw(KEYS.linked, rows(['C1', null, 'AL-C']));
    mark('a device with nothing', 'C1');
    flush('nothing to rebind: into the full memory');

    // ── The farewell ────────────────────────────────────────────────────────
    raw(KEYS.done, null);
    raw(KEYS.linked, rows(['F1', 'F1', 'AL-F'], ['F2', 'F1', 'AL-F']));
    action('a note before the farewell', 'F1', 'konto', 'account_anchor_read', { signature: sig(11), signedTimestamp: T(11) });
    st({ op: 'setting', label: 'a setting held for F1' }, () => OB.sendGuardianDelivery('F1', 'setting:fsk', { type: 'child_setting_update', child_id: 'F1', kategorie: 'fsk' }));
    farewell('the signing fails: nothing touched', 'F1', me, broken);
    farewell('signed, cleared, sent to every device', 'F1');
    action('another note', 'F2', 'konto', 'account_anchor_read', { signature: sig(12), signedTimestamp: T(12) });
    st({ op: 'setting', label: 'a setting held for F2' }, () => OB.sendGuardianDelivery('F2', 'setting:fsk', { type: 'child_setting_update', child_id: 'F2', kategorie: 'fsk' }));
    rescue('F1 removed, its notes rescued', 'F1');
    farewell('a touch-bound key: only the other deliveries go, and the orphans', 'F2', touch);
    farewell('the kept note is signed and sent now', 'F2');
    raw(KEYS.outbox, null);
    farewell('nothing to send: cleared', 'F2');
    raw(KEYS.linked, null);
    farewell('a device the cache does not know', 'Q1');
    farewell('no device', '');

    raw(KEYS.orphans, null);
    flush('no note open anywhere: the mark goes');

    // ── Every shape of the three stores ─────────────────────────────────────
    for (const shape of [null, '', 'kaputt', '{}', '[1,"",null,"A3",["x"]]']) {
      raw(KEYS.pending, shape);
      has(`pending ${String(shape).slice(0, 8)}`);
    }
    raw(KEYS.pending, null);
    raw(KEYS.linked, rows(['G1', 'G1', null], ['G2', 'G1', null]));
    raw(KEYS.orphans, JSON.stringify([null, 5, { removed: 7, entries: [], siblings: [] }, { removed: 'G0', entries: [{ kategorie: 'konto', aktion: 'account_anchor_read', timestamp: T(20) }, { aktion: 'x' }], siblings: ['G1'], alId: null, extra: 1 }, { removed: 'H0', entries: 'x', siblings: [] }]));
    sync('broken orphans read past; an entry without fields');
    raw(KEYS.orphans, JSON.stringify([{ removed: 'G0', entries: [null], siblings: ['G1'] }]));
    sync('a null entry throws');
    raw(KEYS.orphans, null);

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      await settle();
      const at: Record<string, unknown> = {};
      for (const [name, key] of Object.entries(KEYS)) if (name !== 'linked') at[name] = localStorage.getItem(key);
      out.push({ ...step, now, error, ret, ...at, relayed: relayed.splice(0) });
    }
    localStorage.clear();
    return { about: 'the guardian\'s audit notes to the child and their rebind (card 2 guardian side part 4b, 3900al)', ids: { guardian: GID }, steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    unsocket();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; label?: string; outbox: string | null; relayed: unknown[] }>;
  const thrown = steps.filter((s) => s.error).map((s) => s.label);
  if (thrown.length !== 1) problems.push(`account-audit-notes: expected one throwing step, got ${JSON.stringify(thrown)}`);
  if (!steps.some((s) => s.op === 'flush' && (s.outbox ?? '').includes('guardian_audit_rebind'))) problems.push('account-audit-notes: no rebind was sent');
  if (!steps.some((s) => s.op === 'farewell' && (s.outbox ?? '').includes('guardian_audit_rebind'))) problems.push('account-audit-notes: no farewell was sent');
  return problems;
}
