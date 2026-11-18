/**
 * People small rules vectors (cover 4458, piece 4458b): six small rule sets
 * of cards 4 and 11, written by the web app's own code before they ran on
 * the core:
 *
 *   * an image address from the wire (`safe-image-src.ts`, 2950f): only a
 *     `data:image/…` or `blob:` address goes into `<img src>`;
 *   * the QR type stamp (`arego-code.ts`, 582a): `AG1<t>:<body>`, its five
 *     letters, what a scanned text reads as;
 *   * the person picker (`person-picker.ts`, 1967b): contacts folded into
 *     people over the PROVEN index (one row per person, the main device as
 *     its representative), the same-person test, one id per person, the
 *     toggle that unpicks every device of a person;
 *   * a Kreis item's audience (`item-audience.ts`, 4115t): the recipients
 *     narrowed to the audience, the audience stored for a new item;
 *   * the decline templates (`reject-templates.ts`, 448t, 2943 D14): the
 *     stored list read raw from every shape, 200 units a text, 50 kept, the
 *     default one first and never removed.
 *
 * After every step: the answer and the stores; a picker step also records
 * the index inputs gathered from other cards (`persons`). The person index is fed the
 * way the app feeds it: the contact store, and the server's family groups
 * through a stubbed `/call/guardian-targets` answer (726). Built in a
 * process of its own (`isolated.ts`). The committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_people_small.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 7, 9, 0, 0);

export async function build() {
  const env = installEnv('people-small-vectors-4458b');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const g = globalThis as unknown as { fetch: unknown };
  const realFetch = g.fetch;
  let targets: unknown = null;
  g.fetch = async () => ({ ok: true, status: 200, json: async () => targets });
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const IMG = await import('../../../src/app/lib/safe-image-src');
    const CODE = await import('../../../src/app/lib/arego-code');
    const PICK = await import('../../../src/app/lib/person-picker');
    const AUD = await import('../../../src/app/lib/item-audience');
    const REJ = await import('../../../src/app/lib/reject-templates');
    const GT = await import('../../../src/app/lib/signal/guardian-targets');
    const PI = await import('../../../src/app/lib/person-identity');
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };

    const KEYS = { contacts: 'aregoland_contacts', reject: 'aregoland_reject_templates' } as const;
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });

    // ── An image address from the wire ──
    for (const src of ['data:image/png;base64,AAAA', 'data:image/', 'data:text/html,<b>', 'DATA:image/png,x', 'blob:https://app/1', 'blob:', 'https://evil.example/a.png', 'http://x', '', ' data:image/png,x', 'javascript:alert(1)', 'data:image', 'blobby:x', null, 5, {}, ['data:image/x'], true]) {
      st({ op: 'imageSrc', src }, () => IMG.localImageSrc(src as string));
    }
    st({ op: 'imageSrc', label: 'undefined' }, () => IMG.localImageSrc(undefined));

    // ── The QR type stamp ──
    for (const type of ['contact', 'device', 'space', 'child', 'vault'] as const) {
      for (const body of ['ABC123.proof', '', 'a:b:c', 'äöü 🦊', ' spaced ']) st({ op: 'stamp', type, body }, () => CODE.stampAregoCode(type, body));
    }
    for (const r of ['AG1c:ABC123.proof', 'AG1d:dev:pt', 'AG1s:CODE', 'AG1k:PARENT', 'AG1v:x', 'AG1x:nope', 'AG1c', 'AG1c:', 'AG1', 'AG1:c', 'AG2c:x', 'ag1c:x', 'xAG1c:x',
      '  AG1c:spaced  ', '\n\tAG1d:x\r\n', ' AG1s:nbsp ', '﻿AG1k:bom　', ' AG1c:ls ', '\u0085AG1c:nel', '᠎AG1c:mvs', 'AG1cc:x', 'AG1c::x', 'AG1c:a b', 'AG1ç:x', 'AG1🦊:x', '', '   ', 'ADP1:legacy', 'AC-123']) {
      st({ op: 'parse', raw: r }, () => ({ parsed: CODE.parseAregoCode(r), type: CODE.aregoCodeType(r) }));
    }

    // ── The person picker ──
    const contact = (deviceId: string) => ({ deviceId, displayName: `K ${deviceId}`, publicKeyJwk: { kty: 'EC' }, addedAt: '2026-11-01T08:00:00.000Z' });
    const contacts = (ids: string[]) => raw(KEYS.contacts, JSON.stringify(ids.map(contact)));
    const family = (label: string, contactId: string, ids: unknown) => st({ op: 'family', label, contact: contactId, targets: ids }, async () => {
      targets = { targets: ids };
      return GT.resolveGuardianTargets('ME', null as never, contactId, {});
    });
    const ALL = ['A1', 'A2', 'A3', 'B1', 'B2', 'C1', 'X9', '', 'ME'];
    const rows = (label: string) => st({ op: 'rows', label }, () => {
      const p = PICK.contactPersonRows();
      const same: boolean[][] = ALL.map((a) => ALL.map((b) => p.samePerson(a, b)));
      return { rows: p.rows.map((r) => r.deviceId), same };
    });
    const onePer = (label: string, ids: string[]) => st({ op: 'onePer', label, ids }, () => PICK.onePerPerson(ids, PICK.contactPersonRows().samePerson));
    const toggle = (label: string, ids: string[], row: string) => st({ op: 'toggle', label, ids, row }, () => PICK.togglePerson(ids, row, PICK.contactPersonRows().samePerson));
    rows('no contacts');
    contacts(['A1', 'B1', 'A2', 'C1']);
    rows('four devices, nothing folded');
    family('A1 is one person with A2 and A3', 'A1', ['A2', 'A3']);
    rows('A1 and A2 one row');
    family('B2 with B1 (the second device not a contact)', 'B1', ['B2']);
    rows('B2 known, not a contact');
    contacts(['A2', 'A1', 'A3', 'B2', 'C1', 'A2']);
    rows('order follows the store, A2 first, a twin row');
    family('odd targets', 'C1', ['', 5, null, 'C1', 'X9']);
    rows('C1 folded with X9');
    family('an empty answer', 'A1', []);
    rows('an empty answer keeps the fold');
    family('no list', 'A1', 'nope');
    rows('no list keeps the fold');
    onePer('none', []);
    onePer('two of one person', ['A1', 'A2', 'B2']);
    onePer('twice the same id', ['A1', 'A1', 'C1', 'X9']);
    onePer('empty ids', ['', 'A1', '', 'ME']);
    onePer('unknowns', ['Q1', 'Q2', 'Q1']);
    toggle('pick a new person', ['A1'], 'B2');
    toggle('unpick every device of a person', ['A1', 'B2', 'A3', 'A2'], 'A2');
    toggle('unpick an id that is no contact', ['Q1', 'C1'], 'Q1');
    toggle('pick into an empty list', [], 'C1');
    toggle('an empty row id', ['A1'], '');
    toggle('an empty id in the selection', ['', 'A1'], '');
    raw(KEYS.contacts, 'kaputt');
    rows('a broken contact store');
    raw(KEYS.contacts, null);
    GT.clearServerVerbuende();

    // ── A Kreis item's audience ──
    const rec = (label: string, ids: string[], audience: unknown) => st({ op: 'recipients', label, ids, audience }, () => AUD.audienceRecipients(ids, audience as string[] | null | undefined));
    rec('no audience', ['d1', 'd2'], null);
    rec('undefined audience', ['d1', 'd2'], undefined);
    rec('empty audience', ['d1', 'd2'], []);
    rec('narrowed', ['d1', 'd2', 'd3'], ['d3', 'd1', 'x']);
    rec('nobody left', ['d1'], ['x']);
    rec('twice in the list', ['d1', 'd1', 'd2'], ['d1']);
    rec('no recipients', [], ['d1']);
    const of = (label: string, members: string[], chosen: string[], devices: Record<string, string[]>, authors: string[]) =>
      st({ op: 'audienceOf', label, members, chosen, devices, authors }, () => AUD.audienceOf(members, new Set(chosen), (m) => devices[m] ?? [], authors));
    of('everyone chosen', ['m1', 'm2'], ['m1', 'm2'], {}, ['me']);
    of('everyone by a device', ['m1', 'm2'], ['m1d', 'm2'], { m1: ['m1d'] }, ['me']);
    of('one of two', ['m1', 'm2'], ['m2'], { m2: ['m2a', 'm2b'] }, ['me', 'me2']);
    of('nobody chosen', ['m1', 'm2'], [], {}, ['me']);
    of('nobody chosen, no author', ['m1', 'm2'], [], {}, []);
    of('no members', [], ['x'], {}, ['me']);
    of('no members, no author', [], [], {}, []);
    of('empty ids out, repeats once', ['m1', 'm2', 'm3'], ['m1', 'm3'], { m1: ['', 'me', 'm1'], m3: ['m1d'] }, ['', 'me', 'me']);
    of('a member chosen twice', ['m1', 'm1', 'm2'], ['m1'], {}, ['me']);
    of('an empty member', ['', 'm2'], [''], {}, ['me']);

    // ── The decline templates ──
    const user = (label: string) => st({ op: 'user', label }, () => REJ.loadUserRejectTemplates());
    const load = (label: string) => st({ op: 'load', label }, () => REJ.loadRejectTemplates().map((t) => (t.isDefault ? { ...t, text: '<default>' } : t)));
    const add = (label: string, text: string) => st({ op: 'add', label, text }, () => REJ.addRejectTemplate(text));
    const remove = (label: string, id: string) => st({ op: 'remove', label, id }, () => REJ.removeRejectTemplate(id));
    const long = 'x'.repeat(199) + '🦊' + 'y';
    const pair = 'x'.repeat(198) + '🦊' + 'y';
    for (const shape of [null, '', 'kaputt', '5', 'null', '{}', '"text"', 'true',
      JSON.stringify([null, 0, 5, 'x', [], {}, { text: 7 }, { id: 'a', text: 'eins' }, { text: 'ohne id' }, { id: 'b', isDefault: true, text: ' zwei ', extra: [1] }, { text: long, id: 'c' }, { id: 'd', text: '' }])]) {
      raw(KEYS.reject, shape);
      user(`shape ${String(shape).slice(0, 12)}`);
    }
    load('the default first');
    add('a new one beside them', '  Bin im Termin  ');
    add('only spaces', '   ');
    add('empty', '');
    clock(1000);
    add('a long one, cut at 200 units (a half pair)', long + 'tail');
    add('201 units', 'z'.repeat(201));
    add('a whole pair at the cut', pair);
    remove('the default is never removed', 'default');
    remove('a', 'a');
    remove('an unknown id', 'nope');
    user('after the removals');
    raw(KEYS.reject, null);
    st({ op: 'add', label: '60 added (50 kept)' }, () => { for (let i = 0; i < 60; i++) { now += 1; REJ.addRejectTemplate(`T${i}`); } return REJ.loadUserRejectTemplates().length; });
    user('the 50 kept');
    raw(KEYS.reject, JSON.stringify(Array.from({ length: 55 }, (_, i) => ({ id: `s${i}`, text: `S${i}` }))));
    user('55 stored, 50 read');
    remove('a removal writes the 50 back', 's1');
    remove('the same id twice in the store', 's54');
    raw(KEYS.reject, JSON.stringify([{ id: 'dup', text: 'a' }, { id: 'dup', text: 'b' }, { id: 'keep', text: 'c' }]));
    remove('both of one id go', 'dup');
    raw(KEYS.reject, null);

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      // What the picker's index is folded from (the other cards' answers), as it crosses to the core.
      if (step.op === 'rows' || step.op === 'onePer' || step.op === 'toggle') step.persons = PI.foldWire(PI.gatherPersonInputs());
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${String((e as Error)?.message ?? e).slice(0, 80)}`; }
      const stores: Record<string, string | null> = {};
      for (const [k, name] of Object.entries(KEYS)) stores[k] = localStorage.getItem(name);
      out.push({ ...step, now, error, ret, stores });
    }
    localStorage.clear();
    return { about: 'people small rules: image address, QR type stamp, person picker, item audience, decline templates (cover 4458, 4458b)', steps: out };
  } finally {
    g.fetch = realFetch;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label?: string; error: string | null; ret: unknown }>;
  if (steps.some((s) => s.error)) problems.push(`people-small: a step threw (${steps.find((s) => s.error)?.label})`);
  if (!steps.some((s) => s.op === 'rows' && Array.isArray((s.ret as { rows?: unknown[] })?.rows) && (s.ret as { rows: unknown[] }).rows.length === 3)) problems.push('people-small: the picker never folded two devices into one row');
  if (!steps.some((s) => s.op === 'parse' && (s.ret as { type?: unknown })?.type === 'vault')) problems.push('people-small: no stamped code was read');
  return problems;
}
