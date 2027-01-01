import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { dropMadeUpHouse, layMadeUpHouse, NOBODY } from '@/app/lib/testmode/made-up-house';
import { newNonce } from '@/app/lib/testmode/peer';
import { whenCards } from '@/app/lib/core/app-core';
import {
  applyIncomingSpaceCloudRelay, relayDownloadViaBridge, relayUploadViaBridge, setTestRelayWire, type SpaceCloudRelayMessage,
} from '@/app/lib/space-cloud-relay';

/**
 * 5530mp (card 10.56): the member's side of a file that goes over a bridge, in
 * a made-up house whose founder is nobody; the scenario answers for the founder.
 *  - `up`: one piece gets lost on the way up — it is sent again when the bridge
 *    asks, and never more than eight pieces are under way;
 *  - `down`: one piece of a download gets lost — this device names it, and the
 *    file arrives whole;
 *  - `old`: a bridge from before gets no new word and still delivers.
 */
const PIECE = 256 * 1024;
const WINDOW = 8;

const base64 = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};
const pattern = (length: number): Uint8Array => Uint8Array.from({ length }, (_, i) => (i * 31 + (i >> 9)) & 255);

export default scenarioOf({
  id: 'house.file-stream',
  texts: {
    title: 'Eine große Datei im Haus kommt ganz an, auch wenn unterwegs ein Stück verloren geht',
    steps: {
      up: 'Beim Hochladen wird ein verlorenes Stück noch einmal geschickt',
      down: 'Beim Herunterladen holt dieses Gerät ein verlorenes Stück nach',
      old: 'Mit einer älteren App auf der anderen Seite geht es wie vorher',
    },
  },
  timeoutMs: 90_000,
  async run(ctx) {
    await whenCards();
    const me = getTestBridge().identity.deviceId;
    const id = `testlauf-strom-${newNonce()}`;
    const answer = (msg: Record<string, unknown>) => setTimeout(() => {
      void applyIncomingSpaceCloudRelay({ kind: 'space-cloud-relay', space_id: id, ...msg } as unknown as SpaceCloudRelayMessage, { spaceId: id, senderDeviceId: NOBODY });
    }, 0);
    /** Puts `bridge` at the other end; a throw in it ends the step. */
    const withBridge = async <T>(bridge: (msg: SpaceCloudRelayMessage) => void, work: () => Promise<T>): Promise<T> => {
      let broken: (err: unknown) => void = () => {};
      const failed = new Promise<never>((_, no) => { broken = no; });
      failed.catch(() => {});
      setTestRelayWire((_, msg) => {
        if (msg.space_id !== id) return null;
        try { bridge(msg); } catch (err) { broken(err); }
        return Promise.resolve({ ok: true });
      });
      try { return await Promise.race([work(), failed]); } finally { setTestRelayWire(null); }
    };
    const same = async (got: Blob, want: Uint8Array) => {
      const have = new Uint8Array(await got.arrayBuffer());
      if (have.length !== want.length || have.some((b, i) => b !== want[i])) throw new Error('die Datei kam nicht so an, wie sie war');
    };
    const download = (size: number) => relayDownloadViaBridge({ spaceId: id, folderId: 'testlauf-ordner', provider: 'custom-s3', storageKey: `space-cloud/${id}/datei`, mimeType: 'text/plain', size });
    try {
      layMadeUpHouse({ id, me, role: 'member', channels: [] });
      await ctx.step('up', async () => {
        const bytes = pattern(20 * PIECE - 1000);
        const got = new Map<number, string>();
        let next = 0;
        let lost = false;
        let again: ReturnType<typeof setTimeout> | undefined;
        await withBridge((msg) => {
          const requestId = msg.requestId;
          if (msg.op === 'upload-offer') answer({ requestId, op: 'accept', flow: true });
          if (msg.op !== 'upload-chunk') return;
          if (msg.seq >= next + WINDOW) throw new Error(`Stück ${msg.seq} ging los, obwohl erst ${next} da waren`);
          clearTimeout(again);
          again = setTimeout(() => answer({ requestId, op: 'progress', next, again: true }), 500);
          if (msg.seq === 3 && !lost) { lost = true; return; }
          got.set(msg.seq, msg.data);
          while (got.has(next)) next++;
          answer({ requestId, op: 'progress', next });
          if (next === 20) {
            clearTimeout(again);
            answer({ requestId, op: 'upload-result', ok: true, provider: 'custom-s3', storage_key: 'testlauf' });
          }
        }, () => relayUploadViaBridge({ spaceId: id, folderId: 'testlauf-ordner', storageKey: `space-cloud/${id}/datei`, blob: new Blob([bytes as BlobPart]), contentType: 'text/plain' })).finally(() => clearTimeout(again));
        if (!lost) throw new Error('es ging kein Stück verloren, der Schritt prüft nichts');
        for (let i = 0; i < 20; i++) if (got.get(i) !== base64(bytes.subarray(i * PIECE, (i + 1) * PIECE))) throw new Error(`Stück ${i} kam falsch an`);
      });
      await ctx.step('down', async () => {
        const bytes = pattern(6 * PIECE + 17);
        let asked = false;
        const blob = await withBridge((msg) => {
          const requestId = msg.requestId;
          const piece = (seq: number) => answer({ requestId, op: 'download-chunk', seq, data: base64(bytes.subarray(seq * PIECE, (seq + 1) * PIECE)), last: seq === 6 });
          if (msg.op === 'download-request') answer({ requestId, op: 'accept', flow: true });
          if (msg.op === 'download-go') {
            if (msg.flow !== true) throw new Error('dieses Gerät sagt nicht, dass es mitzählt');
            answer({ requestId, op: 'busy' });
            for (const seq of [0, 1, 3, 4, 5, 6]) piece(seq);
          }
          if (msg.op === 'progress' && msg.again && !asked) {
            if (msg.next !== 2) throw new Error(`verloren ging Stück 2, gefragt wurde nach ${msg.next}`);
            asked = true;
            piece(2);
          }
        }, () => download(bytes.length));
        if (!asked) throw new Error('nach dem verlorenen Stück wurde nicht gefragt');
        await same(blob, bytes);
      });
      await ctx.step('old', async () => {
        const bytes = pattern(3 * PIECE);
        const blob = await withBridge((msg) => {
          const requestId = msg.requestId;
          if (msg.op === 'download-request') answer({ requestId, op: 'accept' });
          if (msg.op === 'progress' || (msg.op === 'download-go' && msg.flow !== undefined)) throw new Error('eine ältere App bekam ein neues Wort');
          if (msg.op === 'download-go') for (const seq of [0, 1, 2]) answer({ requestId, op: 'download-chunk', seq, data: base64(bytes.subarray(seq * PIECE, (seq + 1) * PIECE)), last: seq === 2 });
        }, () => download(bytes.length));
        await same(blob, bytes);
      });
    } finally {
      setTestRelayWire(null);
      dropMadeUpHouse(id);
    }
  },
});
