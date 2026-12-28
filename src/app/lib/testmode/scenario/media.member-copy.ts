import { decryptFromSender, encryptForRecipient } from '@/app/lib/cross-owner-crypto';
import { crossOwnerRules, takeCarriedCrossOwnerCopy } from '@/app/lib/cross-owner-delivery';
import { buildNestDoor } from '@/app/lib/nest/nest-carry-send';
import { nestDoorSignedData } from '@/app/lib/nest/nest-carry-receive';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { deriveDeviceIdFromJwk, verifyData } from '@/app/auth/crypto';
import { loadIdentity, requiresTouchToSign } from '@/app/auth/identity';
import { getOwnNestCard, sameDeviceId, doorLineKey } from '@/app/lib/nest/nest-card';
import { whenCards } from '@/app/lib/core/app-core';
import { getOpeningKey } from '@/app/lib/device-seal-key';
import { ownNestLeavingReason } from '@/app/lib/testmode/scenario-shared';

/**
 * 4896 (card 10 10.7 „Patienten-Wolke", 10.66 „The Haus file to a member's
 * own cloud is carried since 4896"): a house file copied into a member's own
 * cloud. Made-up member keys only, nothing is sent, parked or filed.
 * `seal` — the copy sealed for a made-up member opens with that member's key
 * and holds exactly the file, and not with this device's key; `limits` — 100
 * MiB pass, one byte more does not; `keeps` (6575) — a made-up copy parked 400
 * days ago still waits after the outbox's own sweep and goes only once its
 * member is named as gone from the house (one synchronous move, nothing is
 * sent, no other copy is touched); `gate` — a carried copy from a device that
 * shares no house with this one is refused and leaves nothing behind; `door`
 * (an own Nest with its line key entered, an identity that signs without a
 * touch) — the door for a member who holds no card of my Nest opens only with
 * that member's key, names exactly my Nest and the door key my Nest keeps for
 * that member (5146j, never the shared card key), and its signature
 * is this device's and holds for nothing changed. An own Nest that is a
 * leaving guest place (6602, 10.81) takes no new door key: `door` is skipped.
 * 6803: right after a start the line to the Nest may still be opening — `door`
 * waits for it up to 15 s (it stands ~2-5 s after the start) and then says so.
 */
export default scenarioOf({
  id: 'media.member-copy',
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
    const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const memberJwk = { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y };
    const memberKey = { kty: 'EC', crv: 'P-256', x: priv.x, y: priv.y, d: priv.d };
    const member = await deriveDeviceIdFromJwk(memberJwk);
    const unb64 = (t: string) => { const bin = atob(t); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
    await ctx.step('seal', async () => {
      const file = new TextEncoder().encode('testlauf 4896 Befund');
      const sealed = await encryptForRecipient(member, memberJwk, file.slice().buffer);
      const opened = new Uint8Array(await decryptFromSender(memberKey, member, sealed));
      if (new TextDecoder().decode(opened) !== 'testlauf 4896 Befund') throw new Error('die Kopie hält nicht genau die Datei');
      let mine = true;
      try { const own = getOpeningKey(me); if (!own) throw new Error('none'); await decryptFromSender(own, me.deviceId, sealed); } catch { mine = false; }
      if (mine) throw new Error('die Kopie für das Mitglied ließ sich mit dem Schlüssel dieses Geräts öffnen');
    });
    await ctx.step('limits', async () => {
      if (!crossOwnerRules.fileFits(100 * 1024 * 1024)) throw new Error('eine Datei von 100 MiB wurde abgelehnt');
      if (crossOwnerRules.fileFits(100 * 1024 * 1024 + 1)) throw new Error('eine Datei über 100 MiB ging durch');
    });
    await ctx.step('keeps', async () => {
      const deliveryId = `testlauf-keeps-${Date.now().toString(36)}`;
      const waits = () => crossOwnerRules.outbox().some((i) => i.deliveryId === deliveryId);
      const item = {
        deliveryId, recipientDeviceId: member, recipientName: 'testlauf', spaceId: 'testlauf-haus', sourceSpaceFileId: 'testlauf',
        encName: '', encSourceSpaceName: '', mimeType: 'text/plain', plaintextSize: 1, totalBytes: 1, queuedAt: Date.now() - 400 * 86_400_000, status: 'pending' as const,
      };
      // No await between parking and removal: no flush of the app can meet the made-up copy.
      try {
        if (!crossOwnerRules.enqueue(item, []).ok) throw new Error('die erfundene Kopie ließ sich nicht ablegen (Ausgang voll?)');
        if (crossOwnerRules.expire([]).length || !waits()) throw new Error('eine 400 Tage wartende Kopie geht von selbst');
        const gone = crossOwnerRules.expire([deliveryId]).map((i) => i.deliveryId);
        if (gone.join() !== deliveryId || waits()) throw new Error('die Kopie bleibt liegen, obwohl das Mitglied das Haus verlassen hat');
      } finally {
        if (waits()) crossOwnerRules.remove(deliveryId);
      }
    });
    await ctx.step('gate', async () => {
      const deliveryId = `testlauf-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
      const copy = new Blob([new Uint8Array(64)]);
      const offer = { kind: 'cross-owner-delivery', op: 'offer', space_id: 'testlauf-haus', deliveryId, sourceSpaceFileId: 'testlauf', encName: '', encSourceSpaceName: '', mimeType: 'application/pdf', plaintextSize: 1, totalBytes: copy.size };
      const got = await takeCarriedCrossOwnerCopy(offer, member, copy);
      if (got !== 'refused') throw new Error(`eine Kopie von einem Gerät ohne gemeinsames Haus wurde nicht abgelehnt (${got})`);
      if (crossOwnerRules.isReceived(deliveryId)) throw new Error('die abgelehnte Kopie steht als abgelegt da');
    });
    const card = getOwnNestCard();
    const notHere = !card?.line?.key ? 'no own Nest with its line key entered on this device' : requiresTouchToSign(me) ? 'the identity needs a touch to sign' : null;
    if (notHere) { ctx.skip('door', notHere); return; }
    // 6602: a leaving guest place takes nothing new (10.81) — its door key is refused (409 place_leaving).
    const leaving = await ownNestLeavingReason(card!.nestId);
    if (leaving) { ctx.skip('door', leaving); return; }
    await ctx.step('door', async () => {
      const build = () => buildNestDoor({ target: member, targetJwk: memberJwk, space: 'testlauf-haus' });
      const t = getNestByteTransport();
      const lineOpen = () => t.reachableHolders(t.getEndpoints().flatMap((e) => (e.deviceId && sameDeviceId(e.deviceId, card!.nestId) ? [e.deviceId] : []))).length > 0;
      let door = await build();
      if (!door && !lineOpen()) {
        for (const until = Date.now() + 15_000; !lineOpen() && Date.now() < until;) await new Promise((r) => setTimeout(r, 250));
        door = await build();
      }
      if (!door) throw new Error(`mit eigenem Nest wurde keine Tür gebaut (Leitung zum Nest ${lineOpen() ? 'offen' : 'nach 15 s nicht offen'})`);
      let mine = true;
      try { const own = getOpeningKey(me); if (!own) throw new Error('none'); await decryptFromSender(own, me.deviceId, new Blob([unb64(door)])); } catch { mine = false; }
      if (mine) throw new Error('die Tür ließ sich mit dem Schlüssel dieses Geräts öffnen');
      const f = JSON.parse(new TextDecoder().decode(await decryptFromSender(memberKey, member, new Blob([unb64(door)])))) as Record<string, string>;
      // 5146j/5146g: the door carries the key my Nest keeps for this one target, never the shared card key.
      const kept = await doorLineKey(member);
      const wrong = [f.to !== member && 'to', f.nest !== card!.nestId && 'nest', (!kept || f.line !== kept) && 'line', f.line === card!.line!.key && 'line=shared', f.space !== 'testlauf-haus' && 'space'].filter(Boolean);
      if (wrong.length) throw new Error(`die Tür nennt nicht genau mein Nest, seinen Schlüssel und das Mitglied (${wrong.join(', ')})`);
      const data = { to: f.to, from: me.deviceId, nest: f.nest, x: f.x, y: f.y, line: f.line, space: f.space, at: f.at };
      if (!(await verifyData(me.publicKeyJwk, f.sig, nestDoorSignedData(data)))) throw new Error('die Unterschrift über die Tür hält nicht');
      if (await verifyData(me.publicKeyJwk, f.sig, nestDoorSignedData({ ...data, space: 'testlauf-anderes-haus' }))) throw new Error('die Unterschrift hielt für ein anderes Haus');
    });
  },
});
