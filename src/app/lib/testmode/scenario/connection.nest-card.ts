import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadContacts } from '@/app/auth/contacts';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import { loadIdentity, requiresTouchToSign } from '@/app/auth/identity';
import { buildMyDeviceRosterMessage } from '@/app/lib/device-roster-share';
import { getAccountPublicKeyJwk, signWithAccountKey } from '@/app/lib/account-key';
import { getOwnNestCard, sameDeviceId, absorbContactNestCard, contactNestOf, forgetContactNest, nestCardSignedData } from '@/app/lib/nest/nest-card';
import { nestForPeer } from '@/app/lib/nest/nest-mail-send';

/**
 * 6321 (card 10 10.62 „The sender"): a contact's Nest card travels with its
 * roster and is found again when a message waits for that contact. `made`:
 * a card for a made-up Nest, signed by this device's account key. `kept`: it
 * is taken under a made-up contact id with that key. `found`: the hand-over
 * finds the Nest for that contact (before 6321 the sender logged „no Nest
 * card of this person"). `foreign`: the same card under another account key
 * is refused. `own`: with an own Nest, the roster this device sends a contact
 * carries its card. The made-up contact's entry goes again at the end.
 */
export default scenarioOf({
  id: 'connection.nest-card',
  timeoutMs: 30_000,
  async run(ctx) {
    const me = loadIdentity();
    const accountJwk = getAccountPublicKeyJwk();
    if (!me || !accountJwk || requiresTouchToSign(me)) {
      for (const name of ['made', 'kept', 'found', 'foreign']) ctx.skip(name, 'no account key that signs without a touch');
    } else {
      const hex = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');
      const contact = `testlauf-nestkarte-${hex()}`;
      const stranger = `testlauf-nestkarte-${hex()}`;
      let card: Record<string, unknown> | null = null;
      try {
        await ctx.step('made', async () => {
          const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
          const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
          const nestId = await deriveDeviceIdFromJwk(pub);
          const at = new Date().toISOString();
          const sig = await signWithAccountKey(nestCardSignedData(nestId, pub.x as string, pub.y as string, at));
          if (!sig) throw new Error('das Konto unterschreibt keine Nest-Karte');
          card = { v: 1, nestId, jwk: { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y }, at, sig };
        });
        await ctx.step('kept', async () => {
          if (!(await absorbContactNestCard(contact, card, accountJwk))) throw new Error('eine richtig unterschriebene Nest-Karte wurde nicht abgelegt');
          if (contactNestOf(contact)?.nestId !== card!.nestId) throw new Error('abgelegt steht ein anderes Nest als das der Karte');
        });
        await ctx.step('found', async () => {
          if (nestForPeer(contact)?.nestId !== card!.nestId) throw new Error('beim Senden wird das Nest des Kontakts nicht gefunden');
        });
        await ctx.step('foreign', async () => {
          const other = await crypto.subtle.exportKey('jwk', (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])).publicKey);
          if (await absorbContactNestCard(stranger, card, other)) throw new Error('die Karte galt unter einem fremden Konto-Schlüssel');
          if (contactNestOf(stranger)) throw new Error('unter einem fremden Schlüssel steht ein Nest');
        });
      } finally {
        forgetContactNest(contact);
        forgetContactNest(stranger);
      }
    }
    const own = getOwnNestCard();
    const peer = loadContacts().find((c) => c.deviceId)?.deviceId;
    const notHere = !own?.nestId ? 'no own Nest card on this device' : !accountJwk ? 'no account key' : !peer ? 'no contact to send a roster to' : null;
    if (notHere) { ctx.skip('own', notHere); return; }
    await ctx.step('own', async () => {
      const msg = await buildMyDeviceRosterMessage(peer);
      if (!msg) throw new Error('mit eigenem Nest geht keine Geräteliste hinaus');
      if (!msg.nest || !sameDeviceId(msg.nest.nestId, own!.nestId)) throw new Error('die Geräteliste an einen Kontakt trägt die eigene Nest-Karte nicht');
    });
  },
});
