/**
 * Cooking share vectors (4460ci; card 14 0.1.106, 3642aa, 4348): what
 * `meal-suggestions.ts`, `cooking-blocks.ts`, `cooking-settings.ts` and
 * `recipes.ts` still decided on the web after card 14 moved, written by the
 * web app's own functions —
 *
 *   * a new filter's shape (`emptyFilter`), whether a block is one Kochen
 *     keeps (`isCookingMealBlock`), a recipe's media ids (`recipeMediaIds`);
 *   * whom a meal suggestion goes to (`mealSuggestionRecipients`: every device
 *     of the picked groups' members and contacts, never mine, a person counted
 *     once as the sorted set of their devices) and who may send one
 *     (`isMealSuggestionSenderKnown`: a contact or a co-member of a group, one
 *     account proven by card 4's rule);
 *   * what a line's waiting suggestions become when one went out
 *     (`removeMealSuggestionPending`), and a stored suggestion's last-write
 *     anchor (the sync pot's `updatedAtOf`, read through the restore offer).
 *
 * Each step is card 14's query: the part, its body as the adapter sends it,
 * and the answer `ret` the core must give (`{throws: "TypeError"}` where the
 * web threw). The pot's random order ids are written `c-<n>`. Since 4460ci
 * these functions ask the core (`core/tests/vectors_cooking_share.rs`).
 */
import { installEnv } from './env';

type Rec = Record<string, unknown>;
interface Step { part: string; body: Rec; ret: unknown }
interface Scenario { name: string; steps: Step[] }

const j = (v: unknown) => JSON.stringify(v);

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = process.env.TZ || 'Europe/Berlin';
  const env = installEnv('cooking-share-vectors');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  let pendingWrites = 0;
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => { if (e.type === 'aregoland-circle-pending-changed') pendingWrites++; return true; },
    configurable: true, writable: true,
  });
  const hadWindow = Object.getOwnPropertyDescriptor(g, 'window');
  if (!hadWindow) Object.defineProperty(g, 'window', { value: g, configurable: true, writable: true });
  const quiet = [console.error, console.warn, console.info] as const;
  console.error = () => {};
  console.warn = () => {};
  console.info = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { emptyFilter } = await import('../../../src/app/lib/cooking-settings');
    const { isCookingMealBlock } = await import('../../../src/app/lib/cooking-blocks');
    const { recipeMediaIds } = await import('../../../src/app/lib/recipes');
    const ms = await import('../../../src/app/lib/meal-suggestions');
    const { saveGroupMembers, loadGroupMembers } = await import('../../../src/app/lib/menschen-group-members');
    const { savePersistedChat, loadPersistedChats } = await import('../../../src/app/lib/chats');
    const { loadContacts } = await import('../../../src/app/auth/contacts');
    const { buildDeliveryIndex } = await import('../../../src/app/lib/delivery-targets');
    const { isSenderAccountProven } = await import('../../../src/app/lib/task-invitations');
    const { buildRestoreOffer } = await import('../../../src/app/lib/sync-engine');
    ms.initMealSuggestionSync();

    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const sc = (name: string) => { cur = { name, steps: [] }; scenarios.push(cur); };
    const answer = (call: () => unknown): unknown => {
      try { return call(); } catch (e) { if (!(e instanceof TypeError)) throw e; return { throws: 'TypeError' }; }
    };
    const step = (part: string, body: Rec, call: () => unknown) => {
      cur.steps.push({ part, body: JSON.parse(j(body)) as Rec, ret: answer(call) });
    };

    // ── a new filter, Kochen's blocks, a recipe's media ─────────────────────
    sc('a new filter');
    for (const id of ['f1', '', 'ä-ß', 'x'.repeat(40)]) step('settings', { q: 'emptyFilter', id: j(id) }, () => j(emptyFilter(id)));
    sc('a block Kochen keeps');
    for (const id of ['cooking-meal-1', 'cooking-meal-', 'cooking-meal', 'Cooking-meal-1', ' cooking-meal-1', 'shared-meal-1', 'work', '', 5, null, undefined, ['cooking-meal-1']]) {
      step('blocks', { q: 'isMeal', id: j(id) }, () => isCookingMealBlock({ id } as never));
    }
    sc('a recipe\'s media');
    const RECIPES: unknown[] = [
      { id: 'r1' },
      { id: 'r1', photoVideo: 'pv1' },
      { id: 'r1', photoVideo: '', media: [{ id: 'm1' }, { id: 'm2' }] },
      { id: 'r1', photoVideo: 'pv', media: [{ id: 'm1' }], stepDetails: [{ media: [{ id: 's1' }, { id: 's2' }] }, {}, { media: [] }, { media: null }, { media: [{ id: 's3' }] }] },
      { id: 'r1', media: null, stepDetails: null },
      { id: 'r1', media: [{}] },
      { id: 'r1', photoVideo: 7, media: [{ id: 8 }] },
      { id: 'r1', media: [null] },
      { id: 'r1', media: 'x' },
      { id: 'r1', stepDetails: [null] },
      { id: 'r1', stepDetails: [{ media: 'x' }] },
      { id: 'r1', stepDetails: 'ab' },
      null,
    ];
    for (const r of RECIPES) step('rules', { q: 'mediaIds', recipe: j(r) }, () => j(recipeMediaIds(r as never)));

    // ── whom a suggestion goes to, who may send one ─────────────────────────
    localStorage.clear();
    localStorage.setItem('aregoland_contacts', j([
      { deviceId: 'karin1', displayName: 'Karin', publicKeyJwk: {}, addedAt: '2026-10-01T00:00:00.000Z' },
      { deviceId: 'otto1', displayName: 'Otto', publicKeyJwk: {}, addedAt: '2026-10-01T00:00:00.000Z' },
      { deviceId: 'me2', displayName: 'Ich', publicKeyJwk: {}, addedAt: '2026-10-01T00:00:00.000Z' },
    ]));
    savePersistedChat({ id: 'g1', name: 'Familie', avatarUrl: '', isGroup: true, lastMessage: '', time: '', sortKey: 1, unreadCount: 0, roomId: 'g1' } as never);
    saveGroupMembers('g1', [{ deviceId: 'lena1', role: 'member', name: 'Lena' }, { deviceId: 'karin1', role: 'member', name: 'Karin' }, { deviceId: 'me1', role: 'member', name: 'Ich' }, { deviceId: '', role: 'member', name: 'Leer' }] as never);
    savePersistedChat({ id: 'g2', name: 'Verein', avatarUrl: '', isGroup: true, lastMessage: '', time: '', sortKey: 2, unreadCount: 0, roomId: 'g2' } as never);
    saveGroupMembers('g2', [{ deviceId: 'zora1', role: 'member', name: 'Zora' }] as never);
    savePersistedChat({ id: 'd1', name: 'Paul', avatarUrl: '', isGroup: false, lastMessage: '', time: '', sortKey: 3, unreadCount: 0, roomId: 'd1' } as never);
    saveGroupMembers('d1', [{ deviceId: 'paul1', role: 'member', name: 'Paul' }] as never);
    sc('whom a suggestion goes to');
    const index = buildDeliveryIndex();
    for (const [groups, contacts, own] of [
      [['g1'], ['karin1', 'otto1'], ['me1', 'me2']],
      [['g1', 'g2'], [], ['me1']],
      [[], ['otto1', 'otto1', '', 'me2'], ['me2']],
      [['nope'], ['fremd1'], []],
      [[], [], ['me1']],
    ] as Array<[string[], string[], string[]]>) {
      const ids = [...groups.flatMap((gid) => loadGroupMembers(gid).map((m) => m.deviceId)), ...contacts];
      step('suggestions', { q: 'recipients', ids: j(ids), own: j(own), of: j(ids.map((id) => index.devicesOf(id))) }, () => j(ms.mealSuggestionRecipients(groups, contacts, new Set(own))));
    }
    sc('who may send a suggestion');
    for (const sender of ['karin1', 'lena1', 'zora1', 'paul1', 'fremd1', '', 'me2']) {
      const contacts = loadContacts().map((c) => c.deviceId);
      const chats = loadPersistedChats().map((c) => ({ isGroup: c.isGroup, members: loadGroupMembers(c.id).map((m) => m.deviceId) }));
      const answers: Record<string, boolean> = {};
      for (const id of [...contacts, ...chats.flatMap((c) => c.members)]) {
        if (id && sender && id !== sender) answers[j(['accountProven', j(id), j(sender)])] = isSenderAccountProven(id, sender);
      }
      step('suggestions', { q: 'senderKnown', sender: j(sender), contacts: j(contacts), chats: j(chats), answers }, () => ({ known: ms.isMealSuggestionSenderKnown(sender) }));
    }

    // ── the waiting suggestions of a line ───────────────────────────────────
    localStorage.setItem('aregoland_identity', j({ deviceId: 'me', keyType: 'jwk' }));
    sc('what a sent suggestion leaves');
    const S = (id: string) => ({ id, fromDeviceId: 'me', meals: [{ name: 'Mittag', from: '12:00', to: '13:00' }], sentAt: '2026-10-21T12:00:00.000Z' });
    for (const [waiting, id] of [
      [[S('a')], 'a'], [[S('a')], 'b'], [[], 'a'], [[S('a'), S('b'), S('a')], 'a'], [[S('a'), S('b')], 'c'], [[S('a')], ''],
    ] as Array<[unknown[], string]>) {
      ms.writeMealSuggestionPending('me:peer', waiting as never);
      const items = ms.loadMealSuggestionPending('me:peer');
      pendingWrites = 0;
      ms.removeMealSuggestionPending('me:peer', id);
      const wrote = pendingWrites > 0;
      step('suggestions', { q: 'pendingRest', items: j(items), id: j(id) }, () => (wrote ? j(ms.loadMealSuggestionPending('me:peer')) : null));
    }

    // ── a stored suggestion's last-write anchor ─────────────────────────────
    sc('the last-write anchor');
    for (const s of [
      { ...S('a'), decision: 'taken', decidedAt: '2026-10-22T08:00:00.000Z' },
      S('a'),
      { ...S('a'), decidedAt: '' },
      { ...S('a'), sentAt: '2026-10-20T08:00:00.000Z', decidedAt: '2026-10-19T08:00:00.000Z' },
    ]) {
      localStorage.setItem('aregoland_meal_suggestions', j([s]));
      step('suggestions', { q: 'anchor', suggestion: j(s) }, () => j(buildRestoreOffer().meal_suggestion?.newest ?? ''));
    }

    // The pot's order ids are drawn at random: written as `c-<n>` in order of appearance.
    const ids = new Map<string, string>();
    const mask = (t: string) => t.replace(/c-[0-9a-f]{32}/g, (id) => { if (!ids.has(id)) ids.set(id, `c-${ids.size}`); return ids.get(id)!; });
    for (const s of scenarios) for (const st of s.steps) { st.body = JSON.parse(mask(j(st.body))) as Rec; st.ret = JSON.parse(mask(j(st.ret ?? null))); }

    return {
      note: 'Card 14 share rules (4460ci): each step is card 14\'s query — the part, its body as the adapter sends it — and the answer ret the core must give ({throws: "TypeError"} where the web threw). The pot\'s order ids are c-<n>.',
      sources: ['src/app/lib/meal-suggestions.ts', 'src/app/lib/cooking-blocks.ts', 'src/app/lib/cooking-settings.ts', 'src/app/lib/recipes.ts'],
      scenarios,
    };
  } finally {
    [console.error, console.warn, console.info] = quiet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    if (!hadWindow) delete g.window;
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 40) problems.push('cooking-share: fewer steps than written');
  if (!steps.some((s) => s.body.q === 'senderKnown' && (s.ret as Rec).known === false)) problems.push('cooking-share: a stranger is known');
  if (!steps.some((s) => s.body.q === 'pendingRest' && s.ret === null)) problems.push('cooking-share: a send always rewrites the line');
  return problems;
}
