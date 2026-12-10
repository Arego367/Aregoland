/**
 * The sync engine's reconnect gates (5985w, card 0 §0.134.8, start module;
 * 869, 1708, 2780): `sync-reconnect-gates.ts` — the state request this
 * device sends a sibling it meets (none while the restore question is open,
 * since the peer's watermark or `null` when a full state is forced, the
 * request filter) and what a sibling's single change meets (held while the
 * question holds its pot, dropped by the choice in force, taken) — over every
 * phase: none, the open question, chosen (everything, some rows, a period,
 * nothing), widened on the way back, done, and stored shapes the app did not
 * write; watermarks as numbers, a text and null. Each answer as JSON text.
 */
import { installEnv } from './env';

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const PEERS = ['p-num', 'p-text', 'p-null', 'p-zero', 'p-unknown'];
const POTS = ['account_device', 'setting_theme', 'contact', 'chat_message', 'cal_event', 'task', 'password_entry', 'cloudidx_a', 'zz_new_pot', ''];
const ATS: Array<number | undefined> = [undefined, NaN, 0, NOW - 400 * DAY, NOW - 10 * DAY, NOW - DAY, NOW - 1, NOW, NOW + 1, Infinity];

export async function build() {
  const env = installEnv('sync-reconnect-gates-5985w');
  const realUuid = crypto.randomUUID;
  let n = 0;
  Object.defineProperty(crypto, 'randomUUID', { value: () => `ask-${++n}`, configurable: true, writable: true });
  try {
    return await write();
  } finally {
    Object.defineProperty(crypto, 'randomUUID', { value: realUuid, configurable: true, writable: true });
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const store = await import('../../../src/app/lib/local-store');
  const R = await import('../../../src/app/lib/restore-choice');
  const { stateRequest, changeGate } = await import('../../../src/app/lib/sync-reconnect-gates');
  const KEYS = ['aregoland_restore_phase', 'aregoland_restore_choice', 'aregoland_restore_floor', 'aregoland_restore_offers'];
  const clear = () => { for (const k of KEYS) { store.dropLocal(k as never); localStorage.removeItem(k); } };
  localStorage.setItem('aregoland_sync_peer_seq', JSON.stringify({ 'p-num': 41, 'p-text': 'x', 'p-null': null, 'p-zero': 0 }));
  const cases: Array<{ label: string; requests: Array<{ peer: string; forceFull: boolean; answer: string }>; gates: Array<{ pot: string; at: string; gate: string }> }> = [];
  const look = (label: string) => {
    const requests: Array<{ peer: string; forceFull: boolean; answer: string }> = [];
    for (const peer of PEERS) for (const forceFull of [false, true]) requests.push({ peer, forceFull, answer: JSON.stringify(stateRequest(peer, forceFull)) });
    const gates: Array<{ pot: string; at: string; gate: string }> = [];
    for (const pot of POTS) for (const at of ATS) gates.push({ pot, at: at === undefined ? 'undefined' : String(at), gate: changeGate(pot, at) });
    cases.push({ label, requests, gates });
  };
  const raw = (phase: string | null, choice: unknown) => {
    clear();
    if (phase !== null) localStorage.setItem('aregoland_restore_phase', phase);
    if (choice !== undefined) localStorage.setItem('aregoland_restore_choice', typeof choice === 'string' ? choice : JSON.stringify(choice));
  };

  clear();
  look('none');
  R.beginRestoreChoice();
  look('pending');
  R.saveRestoreChoice(R.selectableGroupIds(), null, NOW - 2 * DAY);
  look('chosen everything');
  R.completeRestore();
  look('done everything');
  clear(); R.beginRestoreChoice();
  R.saveRestoreChoice(['people', 'chats'], 30, NOW - 2 * DAY);
  look('chosen people+chats, 30 days');
  clear(); R.beginRestoreChoice();
  R.saveRestoreChoice([], null, NOW - 2 * DAY);
  look('chosen nothing');
  R.completeRestore();
  look('done nothing');
  clear(); R.beginRestoreChoice();
  R.saveRestoreChoice(['calendar'], 7, NOW - 3 * DAY);
  R.completeRestore();
  R.widenRestoreChoice(['calendar', 'tasks', 'chats'], 90, NOW - DAY);
  look('widened calendar+tasks+chats, 90 days');
  raw('chosen', '{broken');
  look('chosen, choice unreadable');
  raw('pending', { groups: [], days: null, decidedAt: 'x' });
  look('pending, a choice lying');
  raw('done', { groups: ['people'], days: 3, minChangedAtMs: NOW - 3 * DAY, decidedAt: new Date(NOW - DAY).toISOString() });
  look('done, stored people 3 days');
  raw('chosen', { groups: ['people'], days: null, decidedAt: new Date(NOW - DAY).toISOString(), fetchAsk: 'stamp-1' });
  look('chosen with a fetch stamp');
  raw('weird', undefined);
  look('unknown phase');
  return {
    about: "the sync engine's reconnect gates (5985w, card 0 §0.134.8): sync-reconnect-gates.ts",
    cases,
    sources: ['src/app/lib/sync-reconnect-gates.ts'],
  };
}

export async function check(doc: Awaited<ReturnType<typeof write>>): Promise<string[]> {
  const bad: string[] = [];
  const all = doc.cases.flatMap((c) => c.gates.map((g) => g.gate));
  for (const g of ['hold', 'drop', 'take']) if (!all.includes(g)) bad.push(`sync-reconnect-gates: no change is ever ${g}`);
  if (!doc.cases.some((c) => c.requests.some((r) => r.answer === 'null'))) bad.push('sync-reconnect-gates: the open question never stops a request');
  if (!doc.cases.some((c) => c.requests.some((r) => r.answer.includes('"since":41')))) bad.push('sync-reconnect-gates: a watermark is never asked from');
  return bad;
}
