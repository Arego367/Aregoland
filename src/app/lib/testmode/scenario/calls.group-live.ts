import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 5042 (card 11 11.12, 11.1, 11.2): a running group call seen by the
 * members not in it. One page plays both sides of the notice: a
 * `group_call_live` as the receive handler files it, the card's reading of it
 * (who is in it, full at eight), my own call hiding it, my leaving forgetting
 * it (5092o), the last one's end and a record nobody repeated. A test group id of its own — the real cards never
 * show it; every record it filed goes again with its end.
 */
export default scenarioOf({
  id: 'calls.group-live',
  texts: {
    title: 'Gruppenanruf läuft – Karte zum Beitreten',
    steps: {
      notice: 'Meldung „Anruf läuft“ aufgenommen',
      names: 'Wer drin ist (1, 2, mehr)',
      full: 'Voll bei 8',
      mine: 'Eigener Anruf zeigt keine Karte',
      left: 'Nach meinem Auflegen keine alte Karte',
      ended: 'Letzter legt auf – Karte weg',
      stale: 'Ohne Wiederholung nach 60 s weg',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const live = await import('@/app/lib/group-call-live');
    const groupId = `testlauf-gruppe-${Date.now().toString(36)}`;
    const callSpaceId = 'group:5042aaaabbbbccccddddeeee';
    const ME = 'testlauf-ich';
    const notice = (over: Record<string, unknown> = {}) => ({
      _t: 'group_call_live', groupId, callSpaceId, callType: 'video', senderDeviceId: 'testlauf-b',
      participantDeviceIds: ['testlauf-b', 'testlauf-c'], memberDeviceIds: ['testlauf-b', 'testlauf-c', ME],
      ts: new Date().toISOString(), ...over,
    });
    const end = () => {
      const rec = live.readGroupCallLive(notice({ ended: true, participantDeviceIds: [] }), ME);
      if (rec) live.fileGroupCallLive(rec);
    };
    try {
      await ctx.step('notice', async () => {
        const rec = live.readGroupCallLive(notice(), ME);
        if (!rec) throw new Error('die Meldung wurde nicht aufgenommen');
        live.fileGroupCallLive(rec);
        const shown = live.groupCallLiveOf(groupId);
        if (shown?.callSpaceId !== callSpaceId || shown.callType !== 'video') throw new Error('die Gruppe zeigt den Anruf nicht');
        if (live.readGroupCallLive(notice({ memberDeviceIds: ['testlauf-b'] }), ME)) throw new Error('eine Meldung für ein Gerät außerhalb der Liste wurde aufgenommen');
        if (live.readGroupCallLive(notice({ senderDeviceId: 'testlauf-x' }), ME)) throw new Error('eine Meldung von einem, der nicht drin ist, wurde aufgenommen');
        if (live.readGroupCallLive(notice({ ts: new Date(Date.now() - 60_000).toISOString() }), ME)) throw new Error('eine alte Meldung wurde aufgenommen');
      });
      await ctx.step('names', async () => {
        const one = live.groupCallLiveWho(['Karin']);
        const two = live.groupCallLiveWho(['Emma', 'Karin']);
        const more = live.groupCallLiveWho(['Emma', 'Karin', 'Jan', 'Ole', 'Mia']);
        if (one.key !== 'one' || two.key !== 'two' || more.key !== 'more' || more.count !== 3) {
          throw new Error(`falsche Sätze: ${JSON.stringify([one, two, more])}`);
        }
      });
      await ctx.step('full', async () => {
        if (!live.groupCallLiveFull(8)) throw new Error('acht im Anruf gilt nicht als voll');
        if (live.groupCallLiveFull(7)) throw new Error('sieben im Anruf gilt schon als voll');
      });
      await ctx.step('mine', async () => {
        const before = live.ownGroupCallSpace();
        live.setOwnGroupCallSpace(callSpaceId);
        const hidden = live.groupCallLiveOf(groupId) === null;
        live.setOwnGroupCallSpace(before);
        if (!hidden) throw new Error('im eigenen Anruf stand die Karte trotzdem');
      });
      await ctx.step('left', async () => {
        // 5092o: leaving the call forgets what I knew of it — the last one out
        // gets no `ended`, the old card must not come back; the next notice
        // of those still inside files it anew.
        if (live.groupCallLiveOf(groupId) !== null) throw new Error('nach meinem Auflegen stand die alte Karte wieder da');
        const rec = live.readGroupCallLive(notice(), ME);
        if (!rec) throw new Error('die neue Meldung wurde nicht aufgenommen');
        live.fileGroupCallLive(rec);
        if (live.groupCallLiveOf(groupId)?.callSpaceId !== callSpaceId) throw new Error('die neue Meldung der anderen zeigt den Anruf nicht');
        if (live.groupCallLiveOf(groupId, new Set(['testlauf-c'])) !== null) throw new Error('mein anderes Gerät ist drin, und die Karte stand trotzdem');
      });
      await ctx.step('ended', async () => {
        end();
        if (live.groupCallLiveOf(groupId) !== null) throw new Error('nach dem Auflegen des Letzten stand die Karte noch');
      });
      await ctx.step('stale', async () => {
        const then = Date.now() - 61_000;
        const rec = live.readGroupCallLive(notice({ ts: new Date(then).toISOString() }), ME, then);
        if (!rec) throw new Error('die Meldung wurde nicht aufgenommen');
        live.fileGroupCallLive(rec);
        if (live.groupCallLiveOf(groupId) !== null) throw new Error('eine Meldung ohne Wiederholung seit 61 s stand noch');
      });
    } finally {
      end();
    }
  },
});
