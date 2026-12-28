import { decryptFromSender } from '@/app/lib/cross-owner-crypto';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { deriveDeviceIdFromJwk, verifyData } from '@/app/auth/crypto';
import { loadIdentity, requiresTouchToSign } from '@/app/auth/identity';
import { deriveRoomId } from '@/app/auth/share';
import { buildCarry } from '@/app/lib/nest/nest-carry-send';
import { fetchTransitBytes, reconcileTransit, TRANSIT_FOLDER_ID, type TransitNest } from '@/app/lib/nest/nest-transit';
import { type DeliveryOrder } from '@/app/lib/delivery-queue';
import { nestCarrySignedData } from '@/app/lib/nest/nest-carry-receive';
import { getOwnNestCard } from '@/app/lib/nest/nest-card';
import { whenCards } from '@/app/lib/core/app-core';
import { getProbeText, isProbeEnabled, probeMark, setProbeEnabled } from '@/app/lib/diagnostics';

/**
 * 4355a (card 0 0.79 „What my Nest carries", card 10 10.66 „The Nest is a
 * device"): the packet a waiting order carries for my Nest. `none`: nothing is
 * carried to this device itself or on a line that is not of my own identity.
 * With an own Nest entered and an identity that signs without a touch:
 * `seal` — a packet for a made-up device (a fresh key, never stored) opens
 * only with that device's key, names that device and holds exactly the packet;
 * the signature over it is this device's; `tamper` — the same signature does
 * not hold for a changed packet or another target. `transit` (4355w, 10.65,
 * on every device): a made-up waiting file of this device goes up to an
 * in-memory Nest once, named under its order's id in the hidden folder; it
 * comes back for its hash and not for another; once its order is gone the
 * entry goes and the Nest frees the bytes — what to put up and take out is
 * this device's core (`transitPlan`). Nothing is sent, nothing is parked.
 */
/** 4355w: one waiting file through a made-up Nest held in memory (the folder door's shape, 10.64/10.65). */
async function transitRound(me: string): Promise<void> {
  const objects = new Map<string, Blob>();
  const folder = new Map<string, { path: string; hash: string; size: number; mtime: number }>();
  const named = (h: string) => [...folder.values()].some((e) => e.hash === h);
  const hex = async (b: Uint8Array<ArrayBuffer>) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) => x.toString(16).padStart(2, '0')).join('');
  const t: TransitNest = {
    getEndpoints: () => [{ url: 'http://testlauf.nest' }] as unknown as ReturnType<TransitNest['getEndpoints']>,
    folderEntries: async (_u, id) => (id === TRANSIT_FOLDER_ID ? [...folder.values()].map((e) => ({ ...e })) : []) as never,
    folderUpload: async (_u, job) => { objects.set(job.hash, job.blob); return true; },
    folderChange: (async (_u: string, _id: string, patch: { put?: { path: string; hash: string; size: number; mtime: number }[]; remove?: string[] }) => {
      let put = 0; let removed = 0;
      for (const e of patch.put ?? []) if (objects.has(e.hash)) { folder.set(e.path, { ...e }); put++; }
      for (const p of patch.remove ?? []) if (folder.delete(p)) removed++;
      for (const h of [...objects.keys()]) if (!named(h)) objects.delete(h); // unnamed, unpinned → freed
      return { put, removed, missing: [], refused: [] };
    }) as unknown as TransitNest['folderChange'],
    folderDownload: async (_u, hash) => {
      const b = objects.get(hash);
      return b && (await hex(new Uint8Array(await b.arrayBuffer()))) === hash ? b : null;
    },
  };
  const bytes = new TextEncoder().encode(`testlauf 4355w ${Date.now()}`);
  const hash = await hex(bytes);
  const orderId = 'testlauf-b|testlauf-4355w';
  const order = { id: orderId, createdBy: me, order: { mediaId: 'testlauf-medium', hash, size: bytes.length, fileMime: 'text/plain' } } as unknown as DeliveryOrder;
  let gone = false;
  const pot = { fileOrders: () => [order], me: () => me, gone: (id: string) => gone && id === orderId, bytes: async () => new Blob([bytes]) };
  const first = await reconcileTransit(t, pot);
  if (first.put !== 1 || !folder.has(orderId)) throw new Error(`die wartende Datei ging nicht genau einmal unter ihrem Auftrag hoch (put ${first.put})`);
  const again = await reconcileTransit(t, pot);
  const sizes = () => ({ entries: folder.size, held: objects.size });
  if (again.put !== 0 || sizes().entries !== 1) throw new Error('eine zweite Runde legte die Datei noch einmal hoch');
  const back = await fetchTransitBytes(t, hash);
  if (!back || (await hex(new Uint8Array(await back.arrayBuffer()))) !== hash) throw new Error('die Bytes kamen für ihre Prüfsumme nicht zurück');
  if (await fetchTransitBytes(t, '0'.repeat(64))) throw new Error('für eine fremde Prüfsumme kamen Bytes');
  gone = true;
  const out = await reconcileTransit(t, pot);
  if (out.removed !== 1 || sizes().entries !== 0 || sizes().held !== 0) throw new Error('nach dem Empfang blieb der Eintrag oder die Datei im Nest');
}

export default scenarioOf({
  id: 'connection.nest-carry',
  texts: {
    title: 'Nest trägt wartende Sendungen',
    steps: {
      admit: 'Der Eingang lässt Nest-Pakete zu ihrer Prüfung durch und meldet Rahmen anderer Hörer nicht als abgewiesen',
      none: 'Nichts an mich selbst oder auf fremder Leitung',
      seal: 'Paket öffnet nur beim Ziel und ist unterschrieben',
      tamper: 'Geändertes Paket fällt durch',
      transit: 'Wartende Datei einmal ins Nest, nach Empfang wieder raus',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    // 6314: the inbox bolt let no carry through for days ("no-entry") — every
    // Nest frame the inbox handles must pass it to its own branch's checks.
    await ctx.step('admit', async () => {
      const { admitInboxMessage, OTHER_EAR_TYPES } = await import('@/app/lib/inbox-sender-proof');
      for (const type of ['nest_carry', 'nest_line_knock', 'nest_pair_anchor_ack', 'recovery_copy_requested']) {
        const a = admitInboxMessage(type, {});
        if (!a.pass) throw new Error(`der Eingang lässt ${type} nicht durch (${a.reason})`);
      }
      // 6558: the server's own line frames are refused without a line on the
      // Diagnose page (they came at every line start and read as a refused
      // delivery); a type nobody knows still writes its line.
      // 6616: every type of the other-ear set, read from the set itself, so a
      // type added there is checked here too (push_wakeup_result, #428).
      const quiet = [...OTHER_EAR_TYPES];
      if (!quiet.includes('push_wakeup_result')) throw new Error('die Antwort auf den Weckruf über die Leitung (push_wakeup_result) fehlt in der Liste der anderen Hörer');
      const wasOn = isProbeEnabled('delivery');
      if (!wasOn) setProbeEnabled('delivery', true);
      try {
        const since = probeMark();
        for (const type of [...quiet, 'testlauf_6558_unknown']) admitInboxMessage(type, { serverFrame: true });
        const lines = getProbeText('delivery', 'delivery', since);
        for (const type of quiet) {
          if (lines.includes(`inbox refused  ${type} `) || lines.includes(`inbox refused ${type} `)) throw new Error(`der Eingang schreibt für den Server-Rahmen ${type} „inbox refused"`);
        }
        if (!lines.includes('testlauf_6558_unknown')) throw new Error('ein unbekannter Typ schrieb keine „inbox refused"-Zeile — die Prüfung liest nichts');
      } finally {
        if (!wasOn) setProbeEnabled('delivery', false);
      }
    });
    await ctx.step('none', async () => {
      const self = await buildCarry({ roomId: deriveRoomId(me.deviceId, me.deviceId), target: me.deviceId, tag: 'testlauf', payload: 'x' });
      if (self) throw new Error('ein Paket an dieses Gerät selbst wurde getragen');
      const foreign = await buildCarry({ roomId: 'testlauf-a:testlauf-b', target: 'testlauf-b', tag: 'testlauf', payload: 'x', targetJwk: me.publicKeyJwk });
      if (foreign) throw new Error('ein Paket auf einer fremden Leitung wurde getragen');
    });
    await ctx.step('transit', () => transitRound(me.deviceId));
    // 4355o: say why seal/tamper did not run — a green with only `none` is no proof of the carry.
    const notHere = !getOwnNestCard() ? 'no own Nest entered on this device' : requiresTouchToSign(me) ? 'the identity needs a touch to sign' : null;
    if (notHere) {
      ctx.skip('seal', notHere);
      ctx.skip('tamper', notHere);
      return;
    }
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
    const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const targetJwk = { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y };
    const target = await deriveDeviceIdFromJwk(targetJwk);
    const payload = JSON.stringify({ text: 'testlauf 4355a' });
    const hex = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))), (b) => b.toString(16).padStart(2, '0')).join('');
    let opened: { inner: string; sig: string; to: string } | null = null;
    let id = '';
    await ctx.step('seal', async () => {
      const carry = await buildCarry({ roomId: deriveRoomId(me.deviceId, target), target, tag: 'testlauf', payload, targetJwk });
      if (!carry) throw new Error('mit eigenem Nest wurde kein Paket getragen');
      if (carry.from !== me.deviceId) throw new Error('das Paket nennt nicht dieses Gerät als Absender');
      const bin = atob(carry.sealed);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const plain = await decryptFromSender({ kty: 'EC', crv: 'P-256', x: priv.x, y: priv.y, d: priv.d }, target, new Blob([bytes]));
      opened = JSON.parse(new TextDecoder().decode(plain));
      id = carry.id;
      if (!opened || opened.to !== target) throw new Error('das Paket nennt ein anderes Zielgerät');
      if (opened.inner !== JSON.stringify({ tag: 'testlauf', payload })) throw new Error('das Paket hält nicht genau die Sendung');
      if (!(await verifyData(me.publicKeyJwk, opened.sig, nestCarrySignedData(target, me.deviceId, id, await hex(opened.inner))))) throw new Error('die Unterschrift über das Paket hält nicht');
    });
    await ctx.step('tamper', async () => {
      const o = opened as { inner: string; sig: string; to: string } | null;
      if (!o) throw new Error('kein geöffnetes Paket');
      if (await verifyData(me.publicKeyJwk, o.sig, nestCarrySignedData(target, me.deviceId, id, await hex(`${o.inner} `)))) throw new Error('die Unterschrift hielt für ein geändertes Paket');
      if (await verifyData(me.publicKeyJwk, o.sig, nestCarrySignedData(me.deviceId, me.deviceId, id, await hex(o.inner)))) throw new Error('die Unterschrift hielt für ein anderes Zielgerät');
    });
  },
});
