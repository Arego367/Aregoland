/**
 * Crisis help, profile visibility and contact link vectors (cover 4458,
 * piece 4458i; card 4), written by the web app's own code before it ran on
 * the core:
 *
 *   * the crisis search (`crisis-help.ts`, 555e, DSA 552j, 2941/2941i): which
 *     searches lead to the help offers — every term of the 26 languages, as
 *     typed, in capitals, with accents, inside a sentence, the whole-word and
 *     whole-phrase terms in harmless words —, the normalised form;
 *   * the profile visibility (`privacy-visibility.ts`, 367a, 1685, 2943,
 *     4936q, 4988): the stored choice read over the defaults, saved, merged
 *     on the first sync (the stricter level wins, two custom lists meet), a
 *     value from an own device read field by field, which field a recipient
 *     with which categories may see;
 *   * the contact link (`contact-link.ts`, 4.73, 2955ey): a chat for a linked
 *     contact (never for me, never twice), its pair room, the start's
 *     backfill (not for a pending or removed status, not for a blocked one).
 *
 * After every step: the answer, the events, the stores. Crisis steps also
 * record the text the search is matched in (`facts.match`: NFC, lower case,
 * umlauts written out, everything but letters, marks and digits as one
 * space, then the accents folded) — the platform's text service, the same
 * function in both runs. The clock is fixed (Europe/Berlin). Built in a
 * process of its own (`isolated.ts`); the committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_people_privacy.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 18, 9, 0, 0);

/** The match text, as `crisis-help.ts` builds it (normalise, then fold). */
function matchText(raw: string): string {
  const normalized = raw.normalize('NFC').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  return normalized.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC')
    .replace(/ł/g, 'l').replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ħ/g, 'h').replace(/đ/g, 'd').replace(/ґ/g, 'г').replace(/і/g, 'и').replace(/є/g, 'е').replace(/ς/g, 'σ');
}

export async function build() {
  const env = installEnv('people-privacy-vectors-4458i');
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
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
    await core.whenCards();
    const C = await import('../../../src/app/lib/crisis-help');
    const V = await import('../../../src/app/lib/privacy-visibility');
    const L = await import('../../../src/app/lib/contact-link');
    const CH = await import('../../../src/app/lib/chats');
    localStorage.clear();
    const events: unknown[] = [];
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = (e: { type: string; detail?: unknown }) => { events.push(e.detail === undefined ? e.type : [e.type, e.detail]); return true; };
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; detail: unknown; constructor(t: string, o?: { detail?: unknown }) { this.type = t; this.detail = o?.detail; } };
    if (typeof (globalThis as unknown as { Event?: unknown }).Event !== 'function') (globalThis as unknown as { Event: unknown }).Event = class { type: string; constructor(t: string) { this.type = t; } };

    const KEYS = { vis: 'aregoland_privacy_visibility', visAt: 'aregoland_app_setting_at_privacy_visibility', chats: 'aregoland_chats' } as const;
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: unknown) => st({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : JSON.stringify(value) }, () => {
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    });

    // ── The crisis search ──
    const crisis = (q: unknown) => st({ op: 'crisis', q }, () => ({ hit: C.isCrisisQuery(q as string), normalized: typeof q === 'string' ? C.normalizeCrisisQuery(q) : null }));
    const queries: unknown[] = [null, undefined, '', '   ', '?!.', 'Suizid', 'SUIZIDGEDANKEN', 'ich will mich umbringen', 'Selbstmörder', 'selbst-tötung', 'Selbsttötung', 'Vergewaltigung',
      'umbringen', 'Ich will dich nicht umbringen lassen', 'Drogenmissbrauch', 'Vertrauen missbraucht', 'missbraucht', 'Missbrauch', 'ritzen', 'Ritzenfüller',
      'grape juice', 'rape', 'Raped', 'violon', 'viol', 'jeg vil dø', 'jeg vil dokumentere', 'I want to die', 'I want to dine', 'want to die tomorrow', 'suicidio', 'suicídio', 'Suïcide',
      'самоубийство', 'САМОУБИЙСТВО', 'انتحار', 'أريد أن أموت', 'αυτοκτονία', 'ΑΥΤΟΚΤΟΝΊΑ', 'samobójstwo', 'selvmord', 'självmord', 'öngyilkosság', 'intihar', 'sebevražda',
      'Kochrezept Spaghetti', 'Fußball Training', 'Geburtstag Oma', 'über', 'Súizid', 'S u i z i d', 'suizid123', '123', 'café'];
    for (const q of queries) crisis(q);

    // ── The profile visibility ──
    const load = (label: string) => st({ op: 'visLoad', label }, () => ({ vis: V.loadPrivacyVisibility(), setting: V.readPrivacyVisibilitySetting() }));
    st({ op: 'visConsts' }, () => ({ fields: V.PROFILE_VIS_FIELDS, sent: V.VISIBILITY_FIELDS_SENT, newCats: V.NEW_CONTACT_CATEGORIES }));
    load('nothing stored');
    for (const shape of ['kaputt', '[]', '"x"', '5', '{"personal":"none","extra":1}', '{"personal":"custom","personalCats":["Familie"]}']) { raw(KEYS.vis, shape); load(`stored ${shape}`); }
    raw(KEYS.vis, null);
    const vis = (field: string, cats: string[], v?: unknown) => st({ op: 'visible', field, cats, vis: v ?? null }, () => V.isFieldVisibleTo(field as never, cats, v as never));
    for (const v of [undefined, { personal: 'all' }, { personal: 'none' }, { personal: 'custom', personalCats: ['Familie', 'friends'] }, { personal: 'custom' }, { personal: 'weird' }, {}]) {
      for (const cats of [[], ['friends'], ['Arbeit'], ['Arbeit', 'Familie']]) vis('personal', cats, v);
    }
    raw(KEYS.vis, { personal: 'custom', personalCats: ['Arbeit'] });
    vis('personal', ['Arbeit']);
    vis('address', ['Arbeit']);
    raw(KEYS.vis, null);
    const merge = (a: unknown, b: unknown) => st({ op: 'merge', a, b }, () => V.mergePrivacyVisibility(a as never, b as never));
    const A = { personal: 'all', address: 'custom', addressCats: ['Familie', 'Arbeit'], contact: 'none', social: 'custom', socialCats: ['x'] };
    const B = { personal: 'custom', personalCats: ['Familie'], address: 'custom', addressCats: ['Arbeit', 'Sport'], contact: 'all', social: 'all' };
    merge(A, B);
    merge(B, A);
    merge({ personal: 'custom', address: 'all', contact: 'all', social: 'all' }, { personal: 'custom', personalCats: ['a'], address: 'all', contact: 'all', social: 'all' });
    const save = (v: unknown) => st({ op: 'visSave', v }, () => V.savePrivacyVisibility(v as never));
    const apply = (label: string, value: unknown) => st({ op: 'visApply', label, value }, () => V.internalApplyPrivacyVisibility(value));
    apply('nothing to read', null);
    apply('a text', 'x');
    apply('first value, nothing stored here', { personal: 'none', addressCats: ['A', 5], contact: 'bogus' });
    save({ personal: 'all', address: 'custom', addressCats: ['Familie'], contact: 'all', social: 'all' });
    apply('first sync merges, stricter wins', { personal: 'custom', personalCats: ['Arbeit'], address: 'custom', addressCats: ['Familie', 'Sport'], contact: 'none' });
    apply('the same again changes nothing', { personal: 'custom', personalCats: ['Arbeit'], address: 'custom', addressCats: ['Familie', 'Sport'], contact: 'none' });
    raw(KEYS.visAt, '2026-11-18T08:00:00.000Z');
    apply('after a sync the value is taken', { personal: 'all', contact: 'all' });
    apply('a field it says nothing about keeps mine', { social: 'none' });
    raw(KEYS.visAt, null);
    raw(KEYS.vis, 'kaputt');
    apply('over a broken store', { personal: 'none' });
    raw(KEYS.vis, null);

    // ── The contact link ──
    raw('aregoland_contacts', [['A1', 'Anna'], ['B1', 'Bernd'], ['C1', 'Carla'], ['D1', ''], ['ME', 'Ich'], ['E1', 'Eve']].map(([d, n]) => ({ deviceId: d, displayName: n, publicKeyJwk: { kty: 'EC' }, addedAt: '2026-11-01T08:00:00.000Z' })));
    raw('aregoland_blocked', ['E1']);
    st({ op: 'status', id: 'C1', s: 'pending' }, () => CH.setContactStatus('C1', 'pending' as never));
    const ensure = (label: string, me: string, contact: unknown) => st({ op: 'ensure', label, me, contact }, () => L.ensureContactChat(me, contact as never));
    ensure('no me', '', { deviceId: 'A1', displayName: 'Anna' });
    ensure('no contact', 'ME', null);
    ensure('myself', 'ME', { deviceId: 'ME' });
    ensure('Anna gets a chat', 'ME', { deviceId: 'A1', displayName: 'Anna' });
    now += 60_000;
    ensure('again: no second chat, the room again', 'ME', { deviceId: 'A1', displayName: 'Anders' });
    ensure('no name', 'ME', { deviceId: 'Z0' });
    ensure('a smaller id sorts first', 'ZZ', { deviceId: 'AA', displayName: 'X' });
    st({ op: 'backfill', me: '' }, () => L.backfillContactChats(''));
    st({ op: 'backfill', me: 'ME' }, () => L.backfillContactChats('ME'));
    st({ op: 'backfill', label: 'nothing left', me: 'ME' }, () => L.backfillContactChats('ME'));
    raw(KEYS.chats, null);
    st({ op: 'statusRemoved', id: 'B1' }, () => CH.setContactStatus('B1', 'removed' as never));
    st({ op: 'backfill', label: 'removed and pending stay out', me: 'ME' }, () => L.backfillContactChats('ME'));

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      if (step.op === 'crisis') step.facts = { match: typeof step.q === 'string' ? matchText(step.q) : null };
      if (step.op === 'ensure' || step.op === 'backfill') step.facts = { stamp: `${String(new Date(now).getHours()).padStart(2, '0')}:${String(new Date(now).getMinutes()).padStart(2, '0')}`, now };
      events.length = 0;
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${String((e as Error)?.message ?? e).slice(0, 80)}`; }
      await Promise.resolve();
      const stores: Record<string, string | null> = {};
      for (const [k, name] of Object.entries(KEYS)) stores[k] = localStorage.getItem(name);
      out.push({ ...step, now, error, ret, events: [...events], stores });
    }
    localStorage.clear();
    return { about: 'crisis help, profile visibility, contact link (cover 4458, 4458i)', steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label?: string; error: string | null; ret: unknown }>;
  if (steps.some((s) => s.error)) problems.push(`people-privacy: a step threw (${steps.find((s) => s.error)?.label ?? steps.find((s) => s.error)?.op})`);
  const hits = steps.filter((s) => s.op === 'crisis').map((s) => (s.ret as { hit: boolean }).hit);
  if (!hits.includes(true) || !hits.includes(false)) problems.push('people-privacy: the crisis search never saw both answers');
  return problems;
}
