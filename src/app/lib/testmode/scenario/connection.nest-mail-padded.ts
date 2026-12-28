import { decryptFromSender, encryptForRecipient } from '@/app/lib/cross-owner-crypto';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { nestRestOpenBlob, nestRestSealPiece } from '@/app/lib/nest/nest-rest-crypto';
import { CoreCard, queryCard, whenCards } from '@/app/lib/core/app-core';

export default scenarioOf({
  id: 'connection.nest-mail-padded',
  texts: {
    title: 'Aufgefüllte Post aus dem Nest öffnen',
    steps: {
      row: 'Aufgefüllte Zeile öffnet genau zum Eintrag',
      plan: 'Anhang: nur die versiegelten Bytes werden geholt',
      open: 'Anhang öffnet bis zum versiegelten Ende',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    await whenCards();
    const SEAL_ID = 'aregoland/nest-mail-rest/v1';
    const OVERHEAD = 4 + 65 + 12 + 16; // PWv1: magic, ephemeral key, IV, tag
    const bucket = (n: number) => { for (const b of [1024, 4096, 16 * 1024, 64 * 1024]) if (n <= b) return b; return Math.ceil(n / (64 * 1024)) * 64 * 1024; };
    const hex = async (b: Uint8Array<ArrayBuffer>) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) => x.toString(16).padStart(2, '0')).join('');
    await ctx.step('row', async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
      const priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
      const pub: JsonWebKey = { kty: 'EC', crv: 'P-256', x: priv.x, y: priv.y };
      const item = { id: `testlauf-${Math.random().toString(36).slice(2, 10)}`, from: 'testlauf', inner: 'Grüße aus dem Testlauf' };
      const json = JSON.stringify(item);
      const plain = new TextEncoder().encode(json).length;
      const chars = bucket(4 * Math.ceil((plain + OVERHEAD) / 3));
      const padded = new TextEncoder().encode(json + ' '.repeat((chars / 4) * 3 - OVERHEAD - plain));
      const sealed = new Uint8Array(await (await encryptForRecipient(SEAL_ID, pub, padded.buffer as ArrayBuffer)).arrayBuffer());
      const b64 = btoa(Array.from(sealed, (c) => String.fromCharCode(c)).join(''));
      if (b64.length !== 1024) throw new Error(`die Zeile ist ${b64.length} Zeichen lang statt 1024`);
      const opened = JSON.parse(new TextDecoder().decode(await decryptFromSender(priv, SEAL_ID, new Blob([sealed]))));
      if (JSON.stringify(opened) !== json) throw new Error('die aufgefüllte Zeile öffnet nicht genau zum Eintrag');
    });
    const body = crypto.getRandomValues(new Uint8Array(3000));
    const keyRaw = crypto.getRandomValues(new Uint8Array(32));
    const objKey = await crypto.subtle.importKey('raw', keyRaw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    const sealedBody = await nestRestSealPiece(objKey, 0, true, body);
    const onDisk = new Uint8Array(bucket(sealedBody.length));
    onDisk.set(sealedBody, 0);
    onDisk.set(crypto.getRandomValues(new Uint8Array(onDisk.length - sealedBody.length)), sealedBody.length);
    const named = { size: body.length, sha: await hex(body), rest: { key: btoa(Array.from(keyRaw, (c) => String.fromCharCode(c)).join('')), size: sealedBody.length } };
    await ctx.step('plan', async () => {
      if (onDisk.length !== 4096) throw new Error(`der Anhang liegt ${onDisk.length} Bytes groß statt 4096`);
      const text = queryCard<string | null>(CoreCard.Cloud, { nestMailTake: { q: 'bodyPlan', body: JSON.stringify(named) } });
      if (text === null) throw new Error('der Kern plant den Anhang nicht');
      const plan = JSON.parse(text) as { total: number; rest: boolean; windows: { from: number; len: number }[] };
      const asked = plan.windows.reduce((a, w) => Math.max(a, w.from + w.len), 0);
      if (!plan.rest || plan.total !== sealedBody.length || asked !== sealedBody.length) {
        throw new Error(`der Plan fragt ${asked} Bytes (gesamt ${plan.total}) statt der ${sealedBody.length} versiegelten`);
      }
    });
    await ctx.step('open', async () => {
      const cut = await nestRestOpenBlob(keyRaw, new Blob([onDisk.slice(0, sealedBody.length)]), named);
      if (!cut) throw new Error('der Anhang öffnet bis zum versiegelten Ende nicht');
      const got = new Uint8Array(await cut.arrayBuffer());
      if (got.length !== body.length || got.some((b, i) => b !== body[i])) throw new Error('der Anhang öffnet nicht zu genau den Bytes');
      if (await nestRestOpenBlob(keyRaw, new Blob([onDisk]), named)) throw new Error('die ganze Datei samt Füllung öffnete auch — die Probe sagt nichts');
    });
  },
});
