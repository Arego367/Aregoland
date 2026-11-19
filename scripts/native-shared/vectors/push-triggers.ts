/**
 * Push trigger vectors (N2 follow-up 4460c; card 0 0.30-notifications, card 5
 * 5.41/5.60, 1155e, 2941f, 4393): the triggers around shared tasks and lists,
 * written by the web app's own `push-triggers.ts` —
 *
 *   * the table: the seven trigger keys, the three a child account still gets
 *     (FSK 4.9), the defaults (all on);
 *   * the stored switches `aregoland_push_triggers` read over the defaults
 *     (JavaScript's spread of whatever the text parses to) and saved;
 *   * a trigger fired: off by its switch, held back on a child account, the
 *     gate's category and answer, the Android wake notice when the app is not
 *     visible (its kind `list` or `task`), the web notification only with the
 *     permission — what it showed, its tag, silent without sound, its target;
 *   * what a notification shows by the preview level (`none`, `sender`,
 *     `full`) and the Alltag wake notice's words (4393: kind words only when
 *     not named or no sender; the title only at `full`, trimmed).
 *
 * The six modules it asks are stood in by `push-triggers-rig.ts` (a resolve
 * hook): the step gives their answers, `calls` records what they were asked,
 * in order. Same harness as `people.ts`: arguments as JSON text in the day
 * border's form (`day-core.ts`; absent = `undefined`), the answer `ret`, the
 * store after. Since 4460c `push-triggers.ts` is an adapter over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_push_triggers.rs`).
 */
import { register } from 'node:module';
import { type Scenario, type Step, play, problemsOf, text, withRig } from './people';
import { dayText, dayValue } from '../../../src/app/lib/day-core';

const KEY = 'aregoland_push_triggers';
const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = dayText(v);
  return out;
};
const put = (raw: string | null): Step => ({ op: 'put', raw });

const KEYS = ['task_member_done', 'task_member_snoozed', 'list_item_member_done', 'task_threshold_reached', 'task_parent_auto_done', 'task_member_reported', 'task_approval_decided'];

const RAWS: (string | null)[] = [
  null, '', '{}', '{"task_member_done":false}', '{"list_item_member_done":false,"task_approval_decided":false}', '{"extra":1,"task_member_done":0}',
  '{"2":true,"a":1,"1":false,"task_member_done":"no"}', '[false]', '"ab"', '5', 'true', 'null', '{', 'x', ' {"task_member_snoozed":false} ',
  '{"task_member_done":null,"task_member_snoozed":[],"task_threshold_reached":{}}', '{"__proto__":{"task_member_done":false},"toString":1}',
  '{"task_member_done":true,"task_member_done":false}',
];

const TABLE: Scenario = { name: 'the table', steps: [step('table')] };

const STORE: Scenario = {
  name: 'the stored switches',
  steps: [
    ...RAWS.flatMap((raw) => [put(raw), step('load')]),
    step('save', { settings: { task_member_done: false, task_member_snoozed: true } }), step('load'),
    step('save', { settings: { a: 1, '3': 2, task_member_done: true } }), step('load'),
    step('save', { settings: {} }), step('load'),
    { op: 'full', on: true }, step('save', { settings: { task_member_done: false } }), step('load'), { op: 'full', on: false },
  ],
};

const opts = (o: Record<string, unknown> = {}) => ({ title: 'Müll rausbringen', body: 'Kim hat erledigt', ...o });
const fire = (key: string, o: Record<string, unknown> = {}, rig: Record<string, unknown> = {}) =>
  step('fire', { key, opts: opts(o), child: false, decision: { show: true, sound: true }, level: 'full', visible: true, perm: 'granted', ...rig });

const FIRE: Scenario = {
  name: 'a trigger fired',
  steps: [
    ...KEYS.flatMap((k) => [
      fire(k), fire(k, {}, { child: true }), fire(k, {}, { visible: false }), fire(k, {}, { decision: { show: false, sound: true } }),
      fire(k, {}, { level: 'none', visible: false }), fire(k, {}, { level: 'sender' }),
    ]),
    fire('x'), fire('task_member_done', {}, { child: 1 }), fire('task_member_done', {}, { child: '' }),
    fire('task_member_done', {}, { decision: { show: 1, sound: 0 } }), fire('task_member_done', {}, { decision: { show: true } }),
    fire('task_member_done', {}, { decision: { show: true, sound: false } }), fire('task_member_done', {}, { decision: {} }),
    fire('task_member_done', {}, { perm: 'denied' }), fire('task_member_done', {}, { perm: 'default', visible: false }), fire('task_member_done', {}, { perm: undefined }),
    fire('task_member_done', { tag: 'mein-tag' }), fire('task_member_done', { tag: '' }), fire('task_member_done', { target: { screen: 'chat', chatId: 'c1' } }),
    fire('task_member_done', { target: null }), fire('list_item_member_done', { target: { screen: 'lists' } }, { visible: false }),
    fire('task_member_done', { senderDeviceId: 'a1a1a1a1a1a1' }), fire('task_member_done', { senderDeviceId: null }), fire('task_member_done', { senderDeviceId: '' }),
    fire('task_member_done', { title: '', body: '' }, { visible: false }), fire('task_member_done', { title: undefined, body: undefined }, { level: 'sender', visible: false }),
    fire('task_member_done', {}, { level: 'weird', visible: false }), fire('list_item_member_done', {}, { level: 'none' }),
    fire('task_member_done', {}, { visible: 0 }), fire('task_member_done', {}, { visible: 'yes' }),
    put('{"task_member_done":false,"list_item_member_done":0}'), fire('task_member_done'), fire('list_item_member_done'), fire('task_member_snoozed'),
    put('{"x":true}'), fire('x', {}, { visible: false }),
    put('broken'), fire('task_member_done'),
  ],
};

const SHOWN: Scenario = {
  name: 'what a notification shows',
  steps: KEYS.flatMap((key) => ['full', 'sender', 'none', 'x', undefined].map((level) => step('shown', { key, level, opts: opts() })))
    .concat([step('shown', { key: 'x', level: 'none', opts: opts() }), step('shown', { key: 'task_member_done', level: 'full', opts: { title: 5, body: null } })]),
};

const WHATS = ['calendar', 'task', 'listItem', 'list'];
const wake = (what: string, o: Record<string, unknown>) => step('wake', { what, opts: { senderName: 'Kim', objectTitle: 'Einkauf', level: 'full', named: true, ...o } });
const WAKE: Scenario = {
  name: 'the Alltag wake notice',
  steps: [
    ...WHATS.flatMap((what) => [
      wake(what, {}), wake(what, { level: 'sender' }), wake(what, { level: 'none' }), wake(what, { named: false }), wake(what, { senderName: null }),
      wake(what, { senderName: '' }), wake(what, { objectTitle: null }), wake(what, { objectTitle: '   ' }), wake(what, { objectTitle: '  Brot \n' }),
    ]),
    wake('task', { level: 'weird' }), wake('task', { named: 1 }), wake('task', { named: 0 }), wake('task', { senderName: 5 }), wake('task', { objectTitle: ' ﻿X　' }),
    wake('task', { objectTitle: '᠎X' }), wake('task', { objectTitle: undefined }), wake('task', { senderName: undefined }), wake('x', {}), wake('x', { level: 'none' }),
  ],
};

export const SCENARIOS = [TABLE, STORE, FIRE, SHOWN, WAKE];

const val = (t: unknown): unknown => (t === undefined ? undefined : dayValue(JSON.parse(t as string)));
const u = (v: unknown) => (v === undefined ? '(undefined)' : v);

let hooked = false;
function hookRig() {
  if (hooked) return;
  hooked = true;
  const stub = new URL('./push-triggers-rig.ts', import.meta.url).href;
  const hooks = `const STUB = ${JSON.stringify(stub)}; export async function resolve(s, c, n) { if (/(^|\\/)(child-lock|notif-gate|notif-content|app-notification|native\\/bridge|i18n\\/i18n)(\\.ts)?$/.test(s) && c.parentURL !== STUB) return { url: STUB, shortCircuit: true }; return n(s, c); }`;
  register(`data:text/javascript,${encodeURIComponent(hooks)}`);
}

async function rigOps() {
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const P = await import('../../../src/app/lib/push-triggers');
  const g = globalThis as Record<string, unknown>;
  return async (st: Step): Promise<{ ret: unknown; extra?: Record<string, unknown> }> => {
    const a = st as Record<string, unknown>;
    const v = (k: string) => val(a[k]) as never;
    const t = (k: string, vars?: Record<string, unknown>) => (vars === undefined ? `T(${k})` : `T(${k}|${JSON.stringify(vars)})`);
    switch (st.op) {
      case 'put':
        if (a.raw === null) localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, a.raw as string);
        return { ret: null };
      case 'table':
        return { ret: text({ keys: P.PUSH_TRIGGER_KEYS, childAllowed: P.CHILD_ALLOWED_TRIGGERS, defaults: P.PUSH_TRIGGER_DEFAULTS, key: P.PUSH_TRIGGER_KEY }) };
      case 'load': return { ret: text(P.loadPushTriggerSettings()) };
      case 'save': return { ret: text(P.savePushTriggerSettings(v('settings'))) };
      case 'shown': {
        const rig = { calls: [] as unknown[], level: v('level') };
        g.__pushRig = rig;
        try {
          return { ret: text(P.pushTriggerShownText(v('key'), v('opts'), t)), extra: { calls: rig.calls } };
        } finally { delete g.__pushRig; }
      }
      case 'wake': return { ret: text(P.dayWakeNoticeText(v('what'), v('opts'), t as never)) };
      case 'fire': {
        const rig = { calls: [] as unknown[], child: v('child'), decision: v('decision'), level: v('level'), visible: v('visible') };
        g.__pushRig = rig;
        const perm = v('perm') as unknown;
        if (perm === undefined) delete g.Notification;
        else g.Notification = { permission: perm };
        try {
          const r = P.firePushTrigger(v('key'), v('opts'));
          return { ret: text(u(r)), extra: { calls: rig.calls } };
        } finally { delete g.__pushRig; delete g.Notification; }
      }
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  hookRig();
  return withRig('push-triggers-4460c', [KEY], async (rig) => {
    const op = await rigOps();
    const full = async (st: Step) => {
      if (st.op !== 'full') return false;
      rig.setFull(st.on === true);
      return true;
    };
    const played = await play(rig, SCENARIOS, full, op);
    return {
      note: 'Card 0 push triggers (4460c): every step is one web function of push-triggers.ts with its arguments as JSON text in the day border form (absent = undefined), its answer ret (JSON text, or the error it threw), the events it fired and the store key after it (put: a raw store text; full: the store refuses writes). fire/shown: the six asked modules stood in (child, decision, level, visible = their answers; perm = Notification.permission, absent = no Notification), calls = what they were asked in order, an undefined written "(undefined)"; the words are T(key) / T(key|values).',
      sources: ['src/app/lib/push-triggers.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  type S = { op: string; ret: unknown; calls?: unknown };
  return problemsOf(doc, 'push-triggers', [
    ['no trigger posted a notification', (s) => (s as S).op === 'fire' && JSON.stringify((s as S).calls).includes('"post"')],
    ['no trigger woke the shell', (s) => (s as S).op === 'fire' && JSON.stringify((s as S).calls).includes('"wake"')],
    ['no switch was read off', (s) => s.op === 'load' && typeof s.ret === 'string' && s.ret.includes('"task_member_done":false')],
  ]);
}
