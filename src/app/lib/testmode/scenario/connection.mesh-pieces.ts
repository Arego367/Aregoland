import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { dropFramePieces, framePieces, takeFramePiece } from '@/app/lib/device-sync-mesh';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 4092 (card 2 part 7d, 2.10; 0.133): the own-device mesh's pieces on this
 * device's core — the same calls `device-sync-mesh.ts` makes on a pair room's
 * link. A frame of 150,010 characters is cut into four pieces under its id, a
 * short one stays whole; the pieces, shuffled and one sent twice, give the
 * frame back exactly once; a piece naming another total for the same frame, a
 * total of 0 or over 4,000 and a broken index are not handed up; after the
 * room's pieces are dropped (the link torn down) the rest of a frame gives
 * nothing. It runs on a test room of its own, never a real pair room; nothing
 * is sent, nothing is stored. The two-device half — such a frame over a real
 * DataChannel — needs two linked devices of one account, which the test world
 * has not: `tests/device-sync-mesh-2ctx.spec.ts` runs it in the rig.
 */
export default scenarioOf({
  id: 'connection.mesh-pieces',
  texts: {
    title: 'Große Abgleich-Rahmen in Stücken',
    steps: {
      split: 'Ein großer Rahmen wird in Stücke geteilt, ein kleiner bleibt ganz',
      join: 'Die Stücke ergeben in jeder Reihenfolge wieder den Rahmen',
      refuse: 'Falsche oder fremde Stücke werden nicht weitergegeben',
      drop: 'Nach dem Abbau einer Leitung sind halbe Rahmen weg',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const room = `testlauf-stuecke-${newNonce()}`;
    const id = `testlauf-${newNonce()}`;
    const big = `{"t":"testlauf","d":"${'x'.repeat(150_010 - 22)}"}`;
    let pieces: string[] = [];
    const piece = (i: number, n: number, d: string) => JSON.stringify({ __dsc: id, i, n, d });
    try {
      await ctx.step('split', async () => {
        pieces = framePieces(big, id);
        if (pieces.length !== 4) throw new Error(`${pieces.length} pieces for ${big.length} characters, 4 expected`);
        for (const p of pieces) {
          const o = JSON.parse(p) as { __dsc?: unknown; n?: unknown };
          if (o.__dsc !== id || o.n !== 4) throw new Error('a piece does not carry the frame id and its total');
        }
        const small = '{"t":"testlauf"}';
        const whole = framePieces(small, id);
        if (whole.length !== 1 || whole[0] !== small) throw new Error('a short frame was cut');
      });
      await ctx.step('join', async () => {
        const order = [pieces[2], pieces[0], pieces[2], pieces[3]];
        for (const p of order) {
          if (takeFramePiece(room, p) !== null) throw new Error('a frame came up before its last piece');
        }
        if (takeFramePiece(room, pieces[1]) !== big) throw new Error('the last piece did not give the frame back as it was');
        if (takeFramePiece(room, pieces[1]) !== null) throw new Error('a repeated piece gave the frame a second time');
        const plain = '{"t":"testlauf"}';
        if (takeFramePiece(room, plain) !== plain) throw new Error('a text that is no piece did not go up as it came');
      });
      await ctx.step('refuse', async () => {
        const other = `testlauf-${newNonce()}`;
        const p0 = JSON.stringify({ __dsc: other, i: 0, n: 2, d: '{"t":' });
        if (takeFramePiece(room, p0) !== null) throw new Error('the first of two pieces came up');
        const wrongTotal = JSON.stringify({ __dsc: other, i: 1, n: 3, d: '"y"}' });
        if (takeFramePiece(room, wrongTotal) !== null) throw new Error('a piece naming another total was handed up');
        const right = JSON.stringify({ __dsc: other, i: 1, n: 2, d: '"x"}' });
        const got = takeFramePiece(room, right);
        if (got !== '{"t":"x"}') throw new Error(`the frame came back as ${got} — a piece naming another total got into it`);
        for (const bad of [piece(0, 0, 'x'), piece(0, 4_001, 'x'), piece(1.5, 4, 'x'), piece(4, 4, 'x')]) {
          if (takeFramePiece(room, bad) !== null) throw new Error(`a broken piece was handed up: ${bad.slice(0, 80)}`);
        }
      });
      await ctx.step('drop', async () => {
        const again = framePieces(big, `${id}-2`);
        takeFramePiece(room, again[0]);
        takeFramePiece(room, again[1]);
        dropFramePieces(room);
        if (takeFramePiece(room, again[2]) !== null || takeFramePiece(room, again[3]) !== null) {
          throw new Error('half a frame survived dropping the room');
        }
      });
    } finally {
      dropFramePieces(room);
    }
  },
});
