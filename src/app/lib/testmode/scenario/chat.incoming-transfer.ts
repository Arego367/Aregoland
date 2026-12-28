import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { endTransfer, isTransferStalled, progressTransfer, startTransfer, transferKind, transferLabel, transferNumbers, transferPercent, transferredBytes, transfersFor } from '@/app/lib/incoming-transfers';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 5595d (card 0 0.1.111): a file on its way into a chat, as the receiving
 * device keeps it — its kind, the bar running and stopped after 20 s without a
 * piece, a piece never running back, a second head (another of the sender's
 * devices) staying one bubble at the furthest point, and the bubble going
 * when the file is handed over. The rules are the core's (card App part
 * `incoming`); this runs them in the build the device carries. Only a made-up
 * chat (`testlauf-…`) gets bubbles — no real chat shows them — and they are
 * ended in every case. Nothing is sent.
 */
export default scenarioOf({
  id: 'chat.incoming-transfer',
  texts: {
    title: 'Datei unterwegs im Chat',
    steps: {
      kind: 'Die Art der Datei wird erkannt',
      running: 'Die Blase zeigt, wie viel angekommen ist',
      stalled: 'Nach 20 Sekunden ohne Stück steht „Angehalten“',
      'second-head': 'Dieselbe Datei von einem zweiten Gerät bleibt eine Blase',
      end: 'Nach der Übergabe verschwindet die Blase',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    const room = `testlauf-${newNonce()}`;
    const lineA = `${room}|a`;
    const lineB = `${room}|b`;
    const t0 = 1_600_000_000_000;
    const MB = 1024 * 1024;
    const tr = (k: string, o?: Record<string, unknown>) => `${k}:${JSON.stringify(o ?? {})}`;
    try {
      await ctx.step('kind', async () => {
        const seen = [
          transferKind('image/png', 'a.png'), transferKind('audio/ogg', 'x'), transferKind(undefined, 'Voice.webm'),
          transferKind('video/mp4', 'v.mp4'), transferKind('application/pdf', 'b.pdf'), transferKind('İmage/png', 'c.png'),
        ].join(',');
        if (seen !== 'image,voice,voice,video,file,file') throw new Error(`die Arten lauten ${seen}`);
        if (transferNumbers().stallMs !== 20_000) throw new Error(`angehalten nach ${transferNumbers().stallMs} ms statt 20 s`);
      });
      await ctx.step('running', async () => {
        startTransfer({ chatRoomId: room, msgId: 'm1', lineKey: lineA, kind: 'file', fileName: 'b.pdf', senderName: 'Test', size: 10 * MB, totalChunks: 10 }, t0);
        progressTransfer(lineA, 4, t0 + 1_000);
        progressTransfer(lineA, 2, t0 + 2_000);
        const [b] = transfersFor(room);
        if (!b) throw new Error('nach dem Kopf der Datei steht keine Blase');
        if (b.received !== 4) throw new Error(`ein späteres Stück setzte den Stand auf ${b.received} zurück`);
        if (transferPercent(b) !== 40 || transferredBytes(b) !== 4 * MB) throw new Error(`der Stand liest ${transferPercent(b)} % / ${transferredBytes(b)} B statt 40 % / 4 MB`);
        const label = transferLabel(tr, b, t0 + 2_000);
        if (!label.startsWith('kreis.momentMediaTransferring:')) throw new Error(`die laufende Blase sagt ${label}`);
      });
      await ctx.step('stalled', async () => {
        const [b] = transfersFor(room);
        if (isTransferStalled(b, t0 + 2_000 + 19_999)) throw new Error('nach knapp 20 s ohne Stück steht schon „Angehalten"');
        if (!isTransferStalled(b, t0 + 2_000 + 20_000)) throw new Error('nach 20 s ohne Stück steht nicht „Angehalten"');
        const label = transferLabel(tr, b, t0 + 25_000);
        if (!label.startsWith('chat.transit.stalled:')) throw new Error(`die angehaltene Blase sagt ${label}`);
        progressTransfer(lineA, 5, t0 + 26_000);
        if (isTransferStalled(transfersFor(room)[0], t0 + 26_000)) throw new Error('ein neues Stück bringt „Wird übertragen" nicht zurück');
      });
      await ctx.step('second-head', async () => {
        startTransfer({ chatRoomId: room, msgId: 'm1', lineKey: lineB, kind: 'file', fileName: 'b.pdf', senderName: 'Test', size: 10 * MB, totalChunks: 10, received: 3 }, t0 + 27_000);
        const list = transfersFor(room);
        if (list.length !== 1) throw new Error(`dieselbe Datei von einem zweiten Gerät steht ${list.length}-mal da`);
        if (list[0].received !== 5) throw new Error(`der zweite Kopf setzte den Stand auf ${list[0].received} statt beim weitesten Punkt 5 zu bleiben`);
      });
      await ctx.step('end', async () => {
        endTransfer(lineB);
        if (transfersFor(room).length) throw new Error('nach der Übergabe steht die Blase noch');
      });
    } finally {
      endTransfer(lineA);
      endTransfer(lineB);
    }
  },
});
