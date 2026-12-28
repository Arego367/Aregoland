import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { COMPACT_WIRE_VERSION, OLM_FRAME_TYPE_NORMAL, OLM_FRAME_TYPE_PRE_KEY, binaryStringToBytes, bytesToBase64, decodeFrame, encodeFrame, olmFrameType, olmTypeOfFrame, packPlaintext, packPlaintextChecked, unpackPlaintext } from '@/app/lib/wire-frame';
import { decryptMessage, deriveSessionKey, encryptMessage, exportECDHPublicKey, generateEphemeralKeyPair, importECDHPublicKey, sealEcdhFrame } from '@/app/lib/p2p-crypto';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 3767i (0.134.6): the P2P line's frames on this device's core — the start
 * module, on the device's own engine (WebKit, the Android WebView, WebView2),
 * not only in the gate's browser. The compact frame packs and reads back a
 * text with a lone surrogate and a base64 run; the outer frame keeps its type
 * and body and refuses a cut one; the Olm frame types sit apart from
 * Signal's; two fresh ECDH halves reach one line key (held by the core), a
 * text and a relay frame open on the other side, a changed byte and an `ek`
 * carrying a private key are refused. Nothing is sent, nothing is stored.
 */
export default scenarioOf({
  id: 'connection.p2p-frames',
  texts: {
    title: 'P2P-Rahmen laufen im Kern',
    steps: {
      pack: 'Kurzrahmen packen und wieder lesen',
      frame: 'Äußerer Rahmen hält Typ und Inhalt',
      olm: 'Olm-Rahmentypen getrennt von Signal',
      ecdh: 'Leitungsschlüssel aus zwei Hälften, Text und Weiterleitung öffnen',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const nonce = newNonce();
    await ctx.step('pack', async () => {
      const text = `Testlauf ${nonce} \uD800 ${'QUJD'.repeat(20)}`;
      const back = unpackPlaintext(packPlaintext(text, 'chat'));
      if (back.text !== text) throw new Error('the packed text does not read back as it was');
      if (back.appType !== 'chat') throw new Error(`the app type reads back as ${back.appType}`);
      if (!packPlaintextChecked(text, 'chat')) throw new Error('the checked packer refuses a text it can pack');
      if (unpackPlaintext(packPlaintext(text)).appType !== null) throw new Error('an untagged text reads back with an app type');
    });
    await ctx.step('frame', async () => {
      const body = new Uint8Array([1, 2, 3, 250, 251, 252]);
      const parts = decodeFrame(encodeFrame(3, body));
      if (parts.type !== 3) throw new Error(`the frame type reads back as ${parts.type}`);
      if (parts.body.length !== body.length || parts.body.some((b, i) => b !== body[i])) throw new Error('the frame body does not read back as it was');
      let refused = false;
      try { decodeFrame(new Uint8Array([COMPACT_WIRE_VERSION])); } catch { refused = true; }
      if (!refused) throw new Error('a cut frame was read');
    });
    await ctx.step('olm', async () => {
      if (olmFrameType(0) !== OLM_FRAME_TYPE_PRE_KEY || olmFrameType(1) !== OLM_FRAME_TYPE_NORMAL) throw new Error('the Olm frame types moved');
      if (olmTypeOfFrame(OLM_FRAME_TYPE_NORMAL) !== 1) throw new Error('an Olm frame does not give its type back');
      if (olmTypeOfFrame(1) !== null || olmTypeOfFrame(3) !== null) throw new Error('a Signal frame reads as Olm');
    });
    await ctx.step('ecdh', async () => {
      const a = await generateEphemeralKeyPair();
      const b = await generateEphemeralKeyPair();
      const aEk = await exportECDHPublicKey(a.publicKey);
      const bEk = await exportECDHPublicKey(b.publicKey);
      const ka = await deriveSessionKey(a.privateKey, await importECDHPublicKey(bEk));
      const kb = await deriveSessionKey(b.privateKey, await importECDHPublicKey(aEk));
      const text = `Testlauf ${nonce} ✓`;
      const ct = await encryptMessage(ka, text);
      if ((await decryptMessage(kb, ct)) !== text) throw new Error('the other half does not open the text');
      const frame = JSON.parse(await sealEcdhFrame(ka, text, 'chat')) as { t?: unknown; ct?: unknown };
      if (frame.t !== 'chat' || typeof frame.ct !== 'string') throw new Error('the relay frame lacks its type or text');
      if ((await decryptMessage(kb, frame.ct)) !== text) throw new Error('the other half does not open the relay frame');
      const bytes = binaryStringToBytes(atob(ct));
      bytes[bytes.length - 1] ^= 1;
      let refused = false;
      try { await decryptMessage(kb, bytesToBase64(bytes)); } catch { refused = true; }
      if (!refused) throw new Error('a changed byte was opened');
      const priv = await crypto.subtle.exportKey('jwk', a.privateKey);
      refused = false;
      try { await importECDHPublicKey(priv); } catch { refused = true; }
      if (!refused) throw new Error('an ek carrying a private key was taken');
    });
  },
});
