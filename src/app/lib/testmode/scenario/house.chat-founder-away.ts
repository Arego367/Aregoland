import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { trailText } from '@/app/lib/testmode/test-text';
import { TESTHAUS_FOUNDER_ROLE, type TestRoleName } from '@/app/lib/testmode/roles-api';
import { createSpaceItemId } from '@/app/lib/space-id';
import { sendSpaceSyncTo } from '@/app/lib/space-sync-send';
import { CHAT_AWAY_FOUNDER_MS, CHAT_AWAY_FREE_WAIT_MS, CHAT_AWAY_LOOK_SCENARIO, CHAT_AWAY_SCENARIO, CHAT_AWAY_STEP_WAIT_MS, chatAwayDescTail, chatAwayName, chatAwayNonce } from '@/app/lib/testmode/chat-away-partner';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { loadSpaces, memberHasDevice, memberRoleList, saveSpaces, type SpaceChannel } from '@/app/lib/spaces-domain';
import { SpaceVersionStore } from '@/app/lib/gossip';
import { requestSpaceSyncFromFounder } from '@/app/lib/spaces-api';
import { CHAT_EVENTS, hasReceipt, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { partnerSaid, testhausInput, testhausHas, testhausLine } from '@/app/lib/testmode/scenario-shared';

/**
 * 6525ce (card 6.50/6.73 „A chat made while the founder was away survives his
 * change, measured", P27; 3004, 2957cx/dd, 5937): a member's chat made while
 * the founder is away, and the founder's description changed while away,
 * both stand afterwards on every device. Runs on {@link CHAT_AWAY_ROLE}
 * (Prüf-B); the founder edge-laptop (Prüf-A) and member
 * {@link CHAT_AWAY_WATCHER_ROLE} (Prüf-C) answer in chat-away-partner.ts:
 *  - `line`: this device's house line to the node stands open;
 *  - `role`: the founder gives this member „Admin" for the run (a Testhaus
 *    member is a guest and may not add chats — receivers take a chat only from
 *    the founder, an admin or a role with „Chats verwalten"); within 60 s
 *    this device's copy holds the role (asking every 15 s);
 *  - `made`: the founder steps off the server and changes the description
 *    while away; this device adds „Prüf-Neu <nonce>" (readers „Gast" and
 *    „Gründer") as „Chat erstellen" stores it and shows its house to C as
 *    the meta line's answer does; within 60 s C lists it (`<nonce>s`);
 *  - `founder`: the founder is back and shows its own state (2957dd) — the
 *    description, without the chat; this device shows the founder its state;
 *  - `kept`: within 60 s this device still lists the chat AND shows the
 *    founder's description, and C says the same (`<nonce>t`);
 *  - `lists`: the founder's stored copy (what a reload reads) lists the chat
 *    and kept its description;
 *  - `gone`: the founder deletes the chat; within 60 s it is gone here and at C
 *    (`<nonce>u`);
 *  - `founder-back`: the founder took the description and the role back and
 *    deleted what stood — its receipt — and within 60 s this device's copy no
 *    longer holds „Admin".
 * Not here: „hallo neu" in the chat (P27's post — the list survives with or
 * without it; a post's way is house.author-away), the founder's page reload
 * itself (its stored copy is what a reload reads). Once a day. Figures:
 * `keptMs` (founder's word → chat and description here), `goneMs`.
 */
const CHAT_AWAY_ROLE: TestRoleName = 'freund';

const CHAT_AWAY_WATCHER_ROLE: TestRoleName = 'grosseltern';

const CHAT_AWAY_SEE_MS = 60_000;

export default scenarioOf({
  id: 'house.chat-founder-away',
  texts: {
    title: 'Ein Chat, angelegt während der Gründer weg war, übersteht seine Änderung',
    steps: {
      line: 'Dieses Gerät steht im Testhaus, seine Leitung ist offen',
      role: 'Der Gründer gibt diesem Mitglied für den Lauf die Rolle Admin',
      made: 'Der Gründer geht vom Server, dieses Mitglied legt einen Chat an, ein zweites sieht ihn',
      founder: 'Der Gründer ist zurück und zeigt seinen Stand mit neuer Beschreibung',
      kept: 'Beide Mitglieder behalten den Chat und zeigen die neue Beschreibung',
      lists: 'Der Gründer führt den Chat und behält seine Beschreibung',
      gone: 'Der Gründer löscht den Chat, er verschwindet bei beiden Mitgliedern',
      'founder-back': 'Rolle, Beschreibung und Chat sind wieder wie vorher',
    },
  },
  timeoutMs: CHAT_AWAY_FREE_WAIT_MS + CHAT_AWAY_FOUNDER_MS + 6 * CHAT_AWAY_STEP_WAIT_MS,
  async run(outer) {
    const steps = ['line', 'role', 'made', 'founder', 'kept', 'lists', 'gone', 'founder-back'];
    if (outer.role !== CHAT_AWAY_ROLE) {
      for (const step of steps) outer.skip(step, `runs on ${CHAT_AWAY_ROLE}, a member of the Testhaus; the founder and ${CHAT_AWAY_WATCHER_ROLE} answer there`);
      return;
    }
    const th = await testhausInput(outer, 'house.chat-founder-away', steps);
    if (!th) return;
    const { ctx, sp } = th;
    const all = await partners();
    const founder = all.find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
    if (!founder) throw new Error(`${TESTHAUS_FOUNDER_ROLE} steht nicht in der Partner-Liste`);
    const watcher = all.find((p) => p.role === CHAT_AWAY_WATCHER_ROLE && testhausHas(sp.id, p.deviceId));
    if (!watcher) throw new Error(`${CHAT_AWAY_WATCHER_ROLE} steht nicht als Mitglied im Testhaus`);
    const me = hausIdentity(sp.id) ?? getTestBridge().identity;
    const nonce = newNonce();
    const name = chatAwayName(nonce);
    const tail = chatAwayDescTail(nonce);
    const founderSaid = () => partnerSaid(founder.deviceId, nonce);
    const watcherSaid = () => partnerSaid(watcher.deviceId, chatAwayNonce.watcher(nonce));
    const sleep = (ms: number) => new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, Math.max(0, ms));
      ctx.signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('abgebrochen')); }, { once: true });
    });
    const word = async (n: string, ms: number, what: string): Promise<number> => {
      await waitFor(() => partnerSaid(founder.deviceId, n) !== null || founderSaid() !== null, CHAT_EVENTS, ms, ctx.signal, `${TESTHAUS_FOUNDER_ROLE} ${what}`);
      const said = founderSaid();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
      return Date.now();
    };
    const fromWatcher = async (n: string, what: string) => {
      await waitFor(() => partnerSaid(watcher.deviceId, n) !== null || watcherSaid() !== null, CHAT_EVENTS, CHAT_AWAY_SEE_MS, ctx.signal, `${CHAT_AWAY_WATCHER_ROLE} ${what}`);
      const said = watcherSaid();
      if (said !== null) throw new Error(`${CHAT_AWAY_WATCHER_ROLE}: ${said}`);
    };
    const house = () => loadSpaces().find((s) => s.id === sp.id);
    const until = async (done: () => boolean, fail: () => string): Promise<number> => {
      const t0 = Date.now();
      let lastAsk = 0;
      for (;;) {
        if (done()) return Date.now() - t0;
        if (Date.now() - t0 >= CHAT_AWAY_SEE_MS) throw new Error(fail());
        if (Date.now() - lastAsk >= 15_000) { lastAsk = Date.now(); void requestSpaceSyncFromFounder(sp.id, sp.founderId); }
        await sleep(1_000);
      }
    };
    const myRoles = () => memberRoleList((house()?.members ?? []).find((m) => memberHasDevice(m, me.deviceId)) ?? { role: 'guest' }).map(String);
    const listed = () => (house()?.channels ?? []).some((c) => c.name === name);
    let keptMs: number | null = null;
    let goneMs: number | null = null;
    let ordered = false;
    try {
      await ctx.step('line', () => testhausLine(sp.id, ctx.signal));
      await ctx.step('role', async () => {
        await sendText(founder.deviceId, testText(CHAT_AWAY_SCENARIO, nonce));
        ordered = true;
        await word(chatAwayNonce.granted(nonce), CHAT_AWAY_FREE_WAIT_MS + 60_000, 'gab diesem Mitglied keine Rolle');
        await until(() => myRoles().includes('admin'), () => `die Rolle „Admin" steht nach 60 s nicht in der Kopie dieses Mitglieds (${myRoles().join(', ')})`);
      });
      await ctx.step('made', async () => {
        await sendText(watcher.deviceId, testText(CHAT_AWAY_LOOK_SCENARIO, nonce));
        await sendText(founder.deviceId, trailText(chatAwayNonce.away(nonce), 'geh'));
        // The founder is off before the chat is made.
        await sleep(15_000);
        const fresh = house();
        if (!fresh) throw new Error('das Testhaus steht nicht mehr auf diesem Gerät');
        const channel: SpaceChannel = {
          id: createSpaceItemId('ch'), spaceId: sp.id, name, isGlobal: false,
          readRoles: ['guest', 'founder'], writeRoles: ['guest', 'founder'], public: false,
          createdAt: new Date().toISOString(), unreadCount: 0,
        };
        // As „Chat erstellen" stores it (`updateSpace`): the house, a new version of this member.
        const next = { ...fresh, channels: [...(fresh.channels ?? []), channel] };
        if (!saveSpaces(loadSpaces().map((s) => (s.id === sp.id ? next : s)))) throw new Error('der Chat ließ sich auf diesem Gerät nicht speichern');
        SpaceVersionStore.increment(sp.id, me.deviceId, 'admin');
        void sendSpaceSyncTo(watcher.deviceId, next);
        await fromWatcher(chatAwayNonce.seen(nonce), `listete „${name}" nicht`);
      });
      await ctx.step('founder', async () => {
        await word(chatAwayNonce.returned(nonce), CHAT_AWAY_FOUNDER_MS + CHAT_AWAY_STEP_WAIT_MS, 'kam nicht zurück');
        const h = house();
        if (h) void sendSpaceSyncTo(founder.deviceId, h);
        await sendText(founder.deviceId, trailText(chatAwayNonce.mine(nonce), 'gezeigt'));
      });
      await ctx.step('kept', async () => {
        keptMs = await until(() => listed() && (house()?.description ?? '').endsWith(tail),
          () => !listed() ? `„${name}" ging hier verloren, als der Stand des Gründers kam` : 'die Beschreibung des Gründers kam hier in 60 s nicht an');
        await fromWatcher(chatAwayNonce.seenWithText(nonce), `zeigte „${name}" nicht zusammen mit der Beschreibung des Gründers`);
      });
      await ctx.step('lists', async () => {
        await word(chatAwayNonce.lists(nonce), CHAT_AWAY_STEP_WAIT_MS, 'sagte nichts zu seiner Liste');
        const said = partnerSaid(founder.deviceId, chatAwayNonce.lists(nonce));
        if (said !== 'ok') throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
      });
      await ctx.step('gone', async () => {
        await sendText(founder.deviceId, trailText(chatAwayNonce.del(nonce), 'löschen'));
        await word(chatAwayNonce.deleted(nonce), CHAT_AWAY_STEP_WAIT_MS, 'löschte den Chat nicht');
        goneMs = await until(() => !listed(), () => `„${name}" steht 60 s nach dem Löschen beim Gründer noch hier`);
        await fromWatcher(chatAwayNonce.seenGone(nonce), `verlor „${name}" nach dem Löschen nicht`);
      });
    } finally {
      // The founder ends on this word whatever happened: chat, description and role go back.
      if (ordered) await sendText(founder.deviceId, trailText(chatAwayNonce.end(nonce), 'ende')).catch(() => {});
      ctx.figures?.({ keptMs, goneMs });
    }
    await ctx.step('founder-back', async () => {
      await waitFor(() => hasReceipt(founder.deviceId, nonce) || founderSaid() !== null, CHAT_EVENTS, CHAT_AWAY_STEP_WAIT_MS, ctx.signal,
        `${TESTHAUS_FOUNDER_ROLE} gab keine Quittung — ob Rolle, Beschreibung oder Chat noch stehen, sagt Diagnose am Gründer`);
      const said = founderSaid();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
      await until(() => !myRoles().includes('admin'), () => `dieses Mitglied ist 60 s nach der Quittung noch „Admin" (${myRoles().join(', ')})`);
    });
  },
});
