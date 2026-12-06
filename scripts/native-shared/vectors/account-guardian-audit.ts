/**
 * Guardian audit vectors (N2, 3642o, card 2 guardian side part 4a, 3900d):
 * the two audit logs and their labels — written by the web app's own code in
 * `guardian-audit-local.ts`, `child-guardian-audit.ts` and
 * `child-audit-labels.ts` before they ran on the core:
 *
 *   * the guardian's own log `aregoland_guardian_audit_detail` from every
 *     shape, the attachment-time entries lifted to `srv:<auditId>` and written
 *     back, inserts (new, the same id, broken, extra members kept), the cap of
 *     200;
 *   * the child's log `aregoland_child_guardian_audit` from every shape, newest
 *     first as V8 sorts it (times that are no time compare „equal", past
 *     TimSort's first run of 32), a `null` entry that throws, the pot's check of
 *     an entry, the child's own action, an action checked elsewhere (a time
 *     that is none becomes now), a single note — every refusal, signed by the
 *     guardian, by a stranger, under a key the device does not resolve — and a
 *     rebind of several notes under one signature (all or nothing);
 *   * the label key of every kind.
 *
 * Keys are fixed (`p256FromScalar`) and the environment signs deterministically,
 * so the device ids, the payloads and the signatures are the same in every
 * run. After every step: the answer, the refusal told, the keys asked for, both
 * logs and the events. Built in a process of its own (`isolated.ts`). The
 * committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_account_guardian_audit.rs`).
 */
import { installEnv, p256FromScalar, pattern } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 3, 9, 0, 0);

export async function build() {
  const env = installEnv('account-guardian-audit-vectors-3900d');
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
    const SG = await import('../../../src/app/lib/guardian-grant-signing');
    const GL = await import('../../../src/app/lib/guardian-audit-local');
    const CA = await import('../../../src/app/lib/child-guardian-audit');
    const LB = await import('../../../src/app/lib/child-audit-labels');
    const SC = await import('../../../src/app/lib/share-consent');
    const ID = await import('../../../src/app/auth/identity');
    await core.whenCards();
    localStorage.clear();
    const events: string[] = [];
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = (e: { type?: string }) => { events.push(String(e?.type)); return true; };
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };

    const pair = async (seed: number) => {
      const k = p256FromScalar(pattern(32, seed));
      return { ...k, id: await C.deriveDeviceIdFromJwk(k.publicJwk) };
    };
    const G = await pair(201);
    const S = await pair(202);
    const KID = await pair(203);
    const sign = (who: { privateJwk: JsonWebKey }, data: string) => C.signData({ keyType: 'jwk', privateKeyJwk: who.privateJwk } as never, data);
    const kidIdentity = JSON.stringify({ deviceId: KID.id, displayName: 'Kind', publicKeyJwk: KID.publicJwk, privateKeyJwk: KID.privateJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z', is_child: true, guardians: [G.id] });
    const GLOG = 'aregoland_guardian_audit_detail';
    const CLOG = 'aregoland_child_guardian_audit';

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const _clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const T = (m: number) => new RealDate(Date.UTC(2026, 10, 1, 8, m, 0)).toISOString();
    const entryG = (id: string, extra: Record<string, unknown> = {}) => ({ id, childId: 'A', guardianId: 'G', kategorie: 'konto', aktion: 'account_anchor_read', detail: '', zeitstempel: T(1), ...extra });

    // ── The guardian's own log ───────────────────────────────────────────────
    const legacy = JSON.stringify([
      entryG('e1', { x: 1 }),
      { auditId: 7, childId: 'A', guardianId: 'G', kategorie: 'contact_approval', aktion: 'approve_contact', detail: 'Lena', zeitstempel: T(2) },
      { auditId: 1.5 }, { auditId: '9', childId: 'A' }, null, 5, 'x', [1],
      entryG(''), { auditId: 1e21, detail: 5, kategorie: ['k'] }, { auditId: -0 },
    ]);
    for (const shape of [null, '', 'kaputt', '{}', '5', legacy]) {
      raw(GLOG, shape);
      st({ op: 'gload', label: `shape ${String(shape).slice(0, 10)}` }, () => GL.loadGuardianAuditEntries());
    }
    st({ op: 'gload', label: 'again, nothing to lift' }, () => GL.loadGuardianAuditEntries());
    const ginsert = (label: string, entry: unknown) => st({ op: 'ginsert', label, entry: JSON.stringify(entry ?? null) }, () => GL.recordGuardianAudit(entry as never));
    ginsert('new', entryG('e2'));
    ginsert('the same id', entryG('e2', { detail: 'other' }));
    ginsert('extra members kept', entryG('e3', { extra: [1, { a: 2 }] }));
    ginsert('a detail that is no text', entryG('e4', { detail: 5 }));
    ginsert('no id', entryG(''));
    ginsert('nothing', null);
    ginsert('the lifted id', entryG('srv:7'));
    raw(GLOG, legacy);
    ginsert('into the old shape (lifted, the same id)', entryG('srv:7'));
    raw(GLOG, null);
    st({ op: 'gmany', label: '205 entries (200 kept)' }, () => { for (let i = 0; i < 205; i++) GL.recordGuardianAudit(entryG(`m${i}`)); return GL.loadGuardianAuditEntries().length; });
    raw(GLOG, null);

    // ── The child's log ─────────────────────────────────────────────────────
    const ce = (id: string, z: unknown, extra: Record<string, unknown> = {}) => ({ id, guardianId: 'G', kategorie: 'konto', aktion: 'account_anchor_read', zeitstempel: z, ...extra });
    const mixed = [ce('a', T(5)), ce('b', T(9), { x: 1 }), ce('c', 'kaputt'), ce('d', 1793606400000), ce('e', T(1)), ce('f', null), 5, 'x', ce('g', true), ce('h', '2026-11-01'), { id: 'i' }];
    const many = Array.from({ length: 40 }, (_, i) => ce(`n${i}`, i % 7 === 0 ? 'no time' : T((i * 13) % 50)));
    for (const shape of [null, '', 'kaputt', '{}', JSON.stringify(mixed), JSON.stringify(many), JSON.stringify([null]), JSON.stringify([ce('a', T(1)), null])]) {
      raw(CLOG, shape);
      st({ op: 'clog', label: `shape ${String(shape).slice(0, 10)}` }, () => CA.loadChildGuardianAudit());
      st({ op: 'cnewest', label: `shape ${String(shape).slice(0, 10)}` }, () => CA.loadChildGuardianAuditNewestFirst());
    }
    raw(CLOG, null);
    // The child's own action and an action checked elsewhere.
    raw('aregoland_identity', kidIdentity);
    st({ op: 'own', label: 'removed my guardian', kategorie: 'guardian_link', aktion: 'removed_by_child' }, () => CA.recordOwnAuditEntry('guardian_link', 'removed_by_child'));
    st({ op: 'own', label: 'the same moment again', kategorie: 'guardian_link', aktion: 'removed_by_child' }, () => CA.recordOwnAuditEntry('guardian_link', 'removed_by_child'));
    st({ op: 'own', label: 'no kind', kategorie: '', aktion: 'x' }, () => CA.recordOwnAuditEntry('', 'x'));
    const verified = (label: string, g: string, k: string, a: string, t: string) => st({ op: 'verified', label, guardian: g, kategorie: k, aktion: a, timestamp: t }, () => CA.recordVerifiedGuardianAction(g, k, a, t));
    verified('a contact approved', G.id, 'contact_approval', 'approve_contact', T(3));
    verified('the same again', G.id, 'contact_approval', 'approve_contact', T(3));
    verified('a time that is none (now)', G.id, 'fsk', 'update', 'kaputt');
    verified('no guardian', '', 'fsk', 'update', T(4));
    verified('no action', G.id, 'fsk', '', T(4));
    raw(CLOG, JSON.stringify([null]));
    st({ op: 'own', label: 'a null in the log throws', kategorie: 'guardian_link', aktion: 'removed_by_child' }, () => CA.recordOwnAuditEntry('guardian_link', 'removed_by_child'));
    raw(CLOG, null);
    raw('aregoland_identity', null);
    st({ op: 'own', label: 'no identity', kategorie: 'guardian_link', aktion: 'removed_by_child' }, () => CA.recordOwnAuditEntry('guardian_link', 'removed_by_child'));
    raw('aregoland_identity', kidIdentity);

    // The signed strings of the note kinds.
    for (const aktion of ['removed_by_guardian', 'account_anchor_read', 'account_anchor_created', 'art20_export', 'approve_contact', '']) {
      st({ op: 'data', aktion, child: KID.id, timestamp: T(6) }, () => CA.noteSignedData(KID.id, aktion, T(6)));
    }

    // ── A single note ───────────────────────────────────────────────────────
    type Resolve = 'known' | 'fallback' | 'none' | 'throw' | 'private';
    const keys: Record<string, JsonWebKey> = { [G.id]: G.publicJwk };
    const note = (label: string, build: () => Promise<Record<string, unknown>>, resolve: Resolve = 'known') => {
      const step: Step = { op: 'note', label, resolve };
      steps.push({ step, run: async () => {
        const payload = await build();
        step.payload = JSON.stringify(payload);
        const gid = typeof payload.guardian_id === 'string' ? payload.guardian_id : '';
        step.guardian = SC.isMyGuardianDevice(gid) || ID.wasEverVerwalter(gid);
        const asked: unknown[] = [];
        const refused: string[] = [];
        const ret = await CA.acceptGuardianAuditNote(payload, async (g, fb) => {
          asked.push({ guardianId: g, fallback: fb });
          if (resolve === 'throw') throw new Error('no');
          if (resolve === 'none') return null;
          if (resolve === 'fallback') return fb;
          if (resolve === 'private') return G.privateJwk;
          return keys[g] ?? null;
        }, (r) => refused.push(r));
        step.asked = asked;
        step.refused = refused;
        step.resolved = asked.length === 0 ? null : resolve === 'throw' || resolve === 'none' ? null : resolve === 'fallback' ? (asked[0] as { fallback: unknown }).fallback : resolve === 'private' ? G.privateJwk : keys[(asked[0] as { guardianId: string }).guardianId] ?? null;
        return ret;
      } });
    };
    const signedNote = async (o: { by?: typeof G; as?: string; child?: unknown; aktion?: string; kategorie?: string; at?: string; data?: string; jwk?: unknown; drop?: string } = {}) => {
      const at = o.at ?? T(7);
      const aktion = o.aktion ?? 'account_anchor_read';
      const p: Record<string, unknown> = { t: 'guardian_audit_note', child_id: o.child ?? KID.id, guardian_id: o.as ?? (o.by ?? G).id, kategorie: o.kategorie ?? 'konto', aktion, timestamp: at };
      const data = o.data ?? CA.noteSignedData(KID.id, aktion, at) ?? `x${at}`;
      p.signature = await sign(o.by ?? G, data);
      if (o.jwk !== undefined) p.guardian_public_key_jwk = o.jwk;
      if (o.drop) delete p[o.drop];
      return p;
    };
    note('the anchor read', () => signedNote());
    note('the same note again (accepted, not twice)', () => signedNote());
    note('the guardian left', () => signedNote({ aktion: 'removed_by_guardian', kategorie: 'guardian_link', at: T(8) }));
    note('the export', () => signedNote({ aktion: 'art20_export', kategorie: 'export', at: T(9) }));
    note('another kind name (not signed)', () => signedNote({ kategorie: 'x', at: T(10) }));
    note('for another child', () => signedNote({ child: 'OTHER' }));
    note('a child id that is no text', () => signedNote({ child: 5 }));
    note('no signature', () => signedNote({ drop: 'signature' }));
    note('no time', () => signedNote({ drop: 'timestamp' }));
    note('a time that is none', () => signedNote({ at: 'kaputt' }));
    note('a kind with its own way', () => signedNote({ aktion: 'approve_contact', kategorie: 'contact_approval' }));
    note('from a stranger', () => signedNote({ by: S, jwk: S.publicJwk }));
    note('signed by a stranger in the guardian\'s name, his key carried', () => signedNote({ by: S, as: G.id, jwk: S.publicJwk }), 'known');
    note('the carried key believed (stranger signed)', () => signedNote({ by: S, as: G.id, jwk: S.publicJwk }), 'fallback');
    note('no key resolved', () => signedNote({ at: T(11) }), 'none');
    note('the resolution throws', () => signedNote({ at: T(11) }), 'throw');
    note('a private key resolved', () => signedNote({ at: T(11) }), 'private');
    note('signed over another string', () => signedNote({ at: T(12), data: 'something else' }));
    note('a carried key that is no object', () => signedNote({ at: T(13), jwk: 'k' }), 'fallback');
    note('a carried key as a list', () => signedNote({ at: T(13), jwk: [1] }), 'fallback');
    raw('aregoland_identity', null);
    note('no identity', () => signedNote({ at: T(14) }));
    raw('aregoland_identity', kidIdentity);

    // ── A rebind ────────────────────────────────────────────────────────────
    const rebind = (label: string, build: () => Promise<Record<string, unknown>>, resolve: Resolve = 'known') => {
      const step: Step = { op: 'rebind', label, resolve };
      steps.push({ step, run: async () => {
        const payload = await build();
        step.payload = JSON.stringify(payload);
        const gid = typeof payload.guardian_id === 'string' ? payload.guardian_id : '';
        step.guardian = SC.isMyGuardianDevice(gid) || ID.wasEverVerwalter(gid);
        const asked: unknown[] = [];
        const ret = await CA.acceptGuardianAuditRebind(payload, async (g, fb) => {
          asked.push({ guardianId: g, fallback: fb });
          if (resolve === 'none') return null;
          if (resolve === 'fallback') return fb;
          return keys[g] ?? null;
        });
        step.asked = asked;
        step.resolved = asked.length === 0 || resolve === 'none' ? null : resolve === 'fallback' ? (asked[0] as { fallback: unknown }).fallback : keys[(asked[0] as { guardianId: string }).guardianId] ?? null;
        return ret;
      } });
    };
    const list = [
      { kategorie: 'konto', aktion: 'account_anchor_created', timestamp: T(20) },
      { kategorie: 'konto', aktion: 'account_anchor_read', timestamp: T(7) },
      { kategorie: 'export', aktion: 'art20_export', timestamp: T(21) },
    ];
    const signedRebind = async (o: { by?: typeof G; as?: string; child?: unknown; entries?: unknown[]; signFor?: unknown[]; jwk?: unknown; drop?: string } = {}) => {
      const entries = o.entries ?? list;
      const forList = (o.signFor ?? entries) as { kategorie: string; aktion: string; timestamp: string }[];
      const p: Record<string, unknown> = { t: 'guardian_audit_rebind', child_id: o.child ?? KID.id, guardian_id: o.as ?? (o.by ?? G).id, entries };
      p.signature = await sign(o.by ?? G, SG.guardianAuditRebindSignedData(KID.id, o.as ?? (o.by ?? G).id, SG.guardianAuditRebindListe(forList)));
      if (o.jwk !== undefined) p.guardian_public_key_jwk = o.jwk;
      if (o.drop) delete p[o.drop];
      return p;
    };
    rebind('three notes, one already there', () => signedRebind());
    rebind('the same again', () => signedRebind());
    rebind('one smuggled in', () => signedRebind({ entries: [...list, { kategorie: 'konto', aktion: 'account_anchor_read', timestamp: T(30) }], signFor: list }));
    rebind('a kind with its own way', () => signedRebind({ entries: [{ kategorie: 'fsk', aktion: 'update', timestamp: T(31) }] }));
    rebind('an entry without a time', () => signedRebind({ entries: [{ kategorie: 'konto', aktion: 'account_anchor_read', timestamp: 'kaputt' }] }));
    rebind('an entry that is no object', () => signedRebind({ entries: [5] }));
    rebind('an entry that is a list', () => signedRebind({ entries: [[1]] }));
    rebind('no entries', () => signedRebind({ entries: [] }));
    rebind('entries not a list', () => signedRebind({ entries: 'x' as never, signFor: list }));
    rebind('for another child', () => signedRebind({ child: 'OTHER' }));
    rebind('no signature', () => signedRebind({ drop: 'signature' }));
    rebind('from a stranger', () => signedRebind({ by: S }));
    rebind('a stranger in the guardian\'s name', () => signedRebind({ by: S, as: G.id, jwk: S.publicJwk }));
    rebind('no key', () => signedRebind({ entries: [{ kategorie: 'konto', aktion: 'account_anchor_read', timestamp: T(40) }] }), 'none');
    rebind('the order of the list does not matter', () => signedRebind({ entries: [list[2], list[0]], signFor: [list[0], list[2]] }));

    // ── The labels ──────────────────────────────────────────────────────────
    const kinds: Array<[string, string]> = [
      ['contact_approval', 'approve_contact'], ['calendar_sub_approval', 'approve_calendar_sub'], ['calendar_sub_approval', 'revoke_calendar_sub'],
      ['space_join_approval', ''], ['group_join_approval', ''], ['group_create_approval', ''], ['calendar_invite_approval', ''],
      ...['language', 'start_screen', 'notifications', 'quiet_hours', 'visible_spaces', 'fsk', 'room_likes', 'call_votes', 'world', 'calls', 'allow_links', 'space_search', 'strangers', 'rewards'].map((k) => [k, 'update'] as [string, string]),
      ['konto', 'account_anchor_created'], ['konto', 'account_anchor_read'], ['konto', 'x'],
      ['guardian_link', 'removed_by_child'], ['guardian_link', 'removed_by_guardian'], ['guardian_link', 'x'],
      ['export', 'art20_export'], ['visibility', ''], ['guardian_access', 'deactivated'], ['guardian_access', 'activated'], ['guardian_access', ''],
      ['unknown', 'x'], ['', ''], ['FSK', 'update'],
    ];
    for (const [kategorie, aktion] of kinds) st({ op: 'label', kategorie, aktion }, () => LB.auditEntryLabelKey(kategorie, aktion));

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      out.push({ ...step, now, error, ret, glog: localStorage.getItem(GLOG), clog: localStorage.getItem(CLOG), events: events.splice(0) });
    }
    localStorage.clear();
    return { about: 'the guardian\'s and the child\'s audit logs with their notes and labels (card 2 guardian side part 4a, 3900d)', ids: { guardian: G.id, stranger: S.id, kid: KID.id }, steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; ret: unknown; label?: string }>;
  const thrown = steps.filter((s) => s.error).map((s) => s.label);
  if (thrown.length !== 2) problems.push(`account-guardian-audit: expected two throwing steps, got ${JSON.stringify(thrown)}`);
  if (steps.filter((s) => s.op === 'note' && s.ret === true).length < 4) problems.push('account-guardian-audit: too few notes accepted');
  if (!steps.some((s) => s.op === 'rebind' && s.ret === true)) problems.push('account-guardian-audit: no rebind accepted');
  return problems;
}
