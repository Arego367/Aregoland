import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { trailText } from '@/app/lib/testmode/test-text';
import { TESTHAUS_FOUNDER_ROLE, type TestRoleName } from '@/app/lib/testmode/roles-api';
import { onHouseLineFrame, sendOnHouseLine } from '@/app/lib/house-line';
import { houseRoomsHeld, sendToHouseRoom } from '@/app/lib/house-rooms';
import type { SpaceChatMessage } from '@/app/lib/space-chats';
import { AUTHOR_AWAY_END_WAIT_MS, AUTHOR_AWAY_FREE_WAIT_MS, AUTHOR_AWAY_JOIN_MS, AUTHOR_AWAY_MS, AUTHOR_AWAY_SCENARIO, authorAwayNonce, authorAwayText, joinRoomOnNodeLine } from '@/app/lib/testmode/author-away-partner';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { buildDigest } from '@/app/lib/gossip';
import { CHAT_EVENTS, hasReceipt, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { partnerSaid, testhausInput, testhausDiag, testhausLine } from '@/app/lib/testmode/scenario-shared';

/**
 * 6525cd (card 6.73 „A chat message opens although its author is away",
 * P180, 3510ee): a member opens a post whose author is off the server — the
 * Testhaus' node hands it back. Measured between two devices of the
 * standing Testhaus against the real test node. Runs on
 * {@link AUTHOR_AWAY_ROLE} (Prüf-B, the reader); the founder edge-laptop
 * (Prüf-A) is the author and answers in author-away-partner.ts:
 *  - `line`: this device's house line to the node stands open;
 *  - `written`: the founder adds „Prüf-Kanal <nonce>" (readable by the founder
 *    and this member's role, written by the founder only), posts
 *    „Prüf-<nonce> Ich bin dann weg" into it over the node line — signed and
 *    sealed for the house's MLS group as the house screen sends — and steps
 *    off the server for {@link AUTHOR_AWAY_MS}; this device never sat in
 *    that chat, so it holds nothing of it;
 *  - `room`: this device joins the chat's room on the node line (the node
 *    answers `joined`);
 *  - `open`: this device asks what it misses (`space-chat-digest`, holding
 *    nothing, again every 10 s) and the node hands the post back
 *    (`space-chat-backfill` to this device) while the author is still away —
 *    no other device holds the post: the founder alone may write there and
 *    nobody else sits in the room. It opens with this device's MLS state,
 *    reads the text, is the founder's, and its signature holds. The node
 *    logs „[catchup] 1 Beiträge an … @ space-chat:…" (read there, not here);
 *  - `founder-back`: the founder is back, deleted the chat (and its history
 *    on its device) and answered with its receipt.
 * Only MLS: a house on sender keys would need the node's key hand-over
 * („[keys] … weitergegeben (Autor nicht da)"), which stays with P180's hand
 * check. The opened post is not stored here — the chat goes at the end.
 * Once a day. Figures: `openMs` (from the first ask to the opened post), `asks`.
 */
const AUTHOR_AWAY_ROLE: TestRoleName = 'freund';

const AUTHOR_AWAY_OPEN_MS = 60_000;

export default scenarioOf({
  id: 'house.author-away',
  texts: {
    title: 'Ein Beitrag öffnet sich, obwohl sein Autor weg ist',
    steps: {
      line: 'Dieses Gerät steht im Testhaus, seine Leitung ist offen',
      written: 'Der Gründer schreibt in einen Prüf-Kanal und geht vom Server',
      room: 'Dieses Gerät tritt über den Knoten in den Prüf-Kanal ein',
      open: 'Der Knoten gibt den Beitrag heraus, dieses Gerät öffnet ihn',
      'founder-back': 'Der Gründer ist zurück und hat den Prüf-Kanal gelöscht',
    },
  },
  timeoutMs: AUTHOR_AWAY_FREE_WAIT_MS + AUTHOR_AWAY_MS + AUTHOR_AWAY_END_WAIT_MS + 3 * AUTHOR_AWAY_JOIN_MS,
  async run(outer) {
    const steps = ['line', 'written', 'room', 'open', 'founder-back'];
    if (outer.role !== AUTHOR_AWAY_ROLE) {
      for (const step of steps) outer.skip(step, `runs on ${AUTHOR_AWAY_ROLE}, a member of the Testhaus; the founder's half answers there`);
      return;
    }
    const th = await testhausInput(outer, 'house.author-away', steps);
    if (!th) return;
    const { ctx, sp } = th;
    const founder = (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
    if (!founder) throw new Error(`${TESTHAUS_FOUNDER_ROLE} steht nicht in der Partner-Liste`);
    const asker = hausIdentity(sp.id)?.deviceId ?? getTestBridge().identity.deviceId;
    const founderHouseId = sp.founderId;
    const nonce = newNonce();
    const founderSaid = () => partnerSaid(founder.deviceId, nonce);
    const sleep = (ms: number) => new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, Math.max(0, ms));
      ctx.signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('abgebrochen')); }, { once: true });
    });
    let channelId = '';
    let msgId = '';
    let awayAt = 0;
    let room = '';
    let joinedHere = false;
    let openMs: number | null = null;
    let asks = 0;
    try {
      await ctx.step('line', () => testhausLine(sp.id, ctx.signal));
      await ctx.step('written', async () => {
        await sendText(founder.deviceId, testText(AUTHOR_AWAY_SCENARIO, nonce));
        const k = authorAwayNonce.written(nonce);
        await waitFor(() => partnerSaid(founder.deviceId, k) !== null || founderSaid() !== null, CHAT_EVENTS,
          AUTHOR_AWAY_FREE_WAIT_MS + 2 * AUTHOR_AWAY_JOIN_MS + 30_000, ctx.signal, `${TESTHAUS_FOUNDER_ROLE} schrieb nichts in den Prüf-Kanal`);
        const said = founderSaid();
        if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
        awayAt = Date.now();
        [channelId, msgId] = (partnerSaid(founder.deviceId, k) ?? '').split(' ');
        if (!channelId || !msgId) throw new Error(`${TESTHAUS_FOUNDER_ROLE} nannte Chat und Beitrag nicht`);
        room = `space-chat:${sp.id}:${channelId}`;
      });
      // The author is surely off before this device asks.
      await sleep(10_000);
      await ctx.step('room', async () => {
        const held = houseRoomsHeld().includes(room);
        const join = await joinRoomOnNodeLine(sp.id, room, AUTHOR_AWAY_JOIN_MS);
        if (join !== true) throw new Error(join ? `der Knoten ließ dieses Mitglied nicht in den Prüf-Kanal (${join})` : `der Knoten antwortete ${AUTHOR_AWAY_JOIN_MS / 1000} s nicht auf den Eintritt in den Prüf-Kanal`);
        joinedHere = !held;
      });
      await ctx.step('open', async () => {
        let wire: SpaceChatMessage | null = null;
        const off = onHouseLineFrame((s, f) => {
          if (s !== sp.id || f.room !== room || f.type !== 'space-chat-backfill' || f.targetId !== asker || !Array.isArray(f.messages)) return;
          const hit = (f.messages as unknown[]).find((m) => !!m && typeof m === 'object' && (m as { id?: unknown }).id === msgId);
          if (hit) wire = hit as SpaceChatMessage;
        });
        const t0 = Date.now();
        try {
          let lastAsk = 0;
          while (!wire) {
            if (Date.now() - t0 >= AUTHOR_AWAY_OPEN_MS) {
              throw new Error(`der Knoten gab den Beitrag des abwesenden Autors in ${AUTHOR_AWAY_OPEN_MS / 1000} s nicht heraus (${asks} Nachfragen; Knoten-Log: „[catchup] … Beiträge an …", hat der Knoten einen Haus-Speicher?)`);
            }
            if (Date.now() - lastAsk >= 10_000) {
              lastAsk = Date.now();
              asks++;
              const digest = buildDigest(channelId, [], asker, { held: [], wantFrom: null });
              sendToHouseRoom(sp.id, room, JSON.stringify({ type: 'space-chat-digest', ...digest }));
            }
            await sleep(500);
          }
        } finally {
          off();
        }
        if (Date.now() - awayAt >= AUTHOR_AWAY_MS - 5_000) throw new Error('der Beitrag kam erst, als der Autor schon wieder da sein konnte — nicht bewiesen, dass der Knoten ihn gab');
        const got = wire as SpaceChatMessage;
        const { decryptSpaceChatMessageMls, verifySpaceChatMessage } = await import('@/app/lib/space-chats');
        const { getMlsRegistrationId } = await import('@/app/lib/mls');
        const opened = await decryptSpaceChatMessageMls({ msg: got, spaceId: sp.id, registrationId: await getMlsRegistrationId(sp.id) });
        if (opened.result !== 'decrypted') throw new Error(`der Beitrag kam vom Knoten, ließ sich hier aber nicht öffnen (${opened.result})`);
        if (opened.msg.text !== authorAwayText(nonce)) throw new Error(`der geöffnete Beitrag sagt „${String(opened.msg.text ?? '').slice(0, 60)}" statt „${authorAwayText(nonce)}"`);
        if (opened.msg.authorId !== founderHouseId) throw new Error('der geöffnete Beitrag nennt nicht den Gründer als Autor');
        const sig = await verifySpaceChatMessage(opened.msg);
        if (sig !== 'valid') throw new Error(`die Unterschrift des geöffneten Beitrags hält nicht (${sig})`);
        openMs = Date.now() - t0;
        testhausDiag(`author-away:open ${Math.round(openMs / 1000)}s`, sp.id);
      });
    } finally {
      if (joinedHere && room && !houseRoomsHeld().includes(room)) sendOnHouseLine(sp.id, { type: 'room_leave', room });
      // The founder ends on this word whatever happened (it reads it once back): it deletes the chat.
      await sendText(founder.deviceId, trailText(authorAwayNonce.end(nonce), 'ende')).catch(() => {});
      ctx.figures?.({ openMs, asks });
    }
    await ctx.step('founder-back', async () => {
      await waitFor(() => hasReceipt(founder.deviceId, nonce) || founderSaid() !== null, CHAT_EVENTS,
        Math.max(0, awayAt + AUTHOR_AWAY_MS - Date.now()) + 120_000, ctx.signal,
        `${TESTHAUS_FOUNDER_ROLE} gab nach seiner Abwesenheit keine Quittung — ob der Prüf-Kanal noch steht, sagt Diagnose am Gründer`);
      const said = founderSaid();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
    });
  },
});
