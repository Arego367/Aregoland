import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 6008g (card 4.45): withdrawing a call approval on this device's core, a
 * made-up child and contact only — nothing is withdrawn, held or sent.
 * `pot`: a held revoke is named by child and contact; `signed`: what the child
 * signs back names child, contact and time, and binds the guardian's stamp and
 * an outcome only when there is one; `stamp`: only a stamp of digits is read,
 * anything else as none; `forged`: an answer without a signature or with
 * a key that is not the child's changes nothing.
 */
export default scenarioOf({
  id: 'family.revoke-call',
  texts: {
    title: 'Anruf-Freigabe zurücknehmen',
    steps: {
      pot: 'Ein gehaltener Widerruf heißt nach Kind und Kontakt',
      signed: 'Die Antwort des Kindes nennt Kind, Kontakt, Zeit und Stempel',
      stamp: 'Nur ein Stempel aus Ziffern zählt',
      forged: 'Eine gefälschte Antwort ändert nichts',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    const g = await import('@/app/lib/contact-grants');
    const child = `tl-kind-${newNonce()}`;
    const contact = `tl-kontakt-${newNonce()}`;
    const ts = '2026-12-07T00:00:00.000Z';
    await ctx.step('pot', async () => {
      const id = g.revokePotId({ childId: child, contactId: contact });
      if (id !== `${child}|${contact}`) throw new Error(`der gehaltene Widerruf heißt ${id}`);
    });
    await ctx.step('signed', async () => {
      const plain = g.contactRevokeAckSignedData(child, contact, ts, '');
      if (plain !== `${child}revoke_contact_child_ack${contact}${ts}`) throw new Error(`die Antwort ohne Stempel lautet ${plain}`);
      const stamped = g.contactRevokeAckSignedData(child, contact, ts, '1796600000000');
      if (stamped !== `${plain}|1796600000000`) throw new Error(`die Antwort bindet den Stempel nicht: ${stamped}`);
      const failed = g.contactRevokeAckSignedData(child, contact, ts, '1796600000000', 'failed');
      if (failed !== `${stamped}|failed`) throw new Error(`die Antwort bindet den Ausgang nicht: ${failed}`);
    });
    await ctx.step('stamp', async () => {
      if (g.revokeDeliveryAt('1796600000000') !== '1796600000000') throw new Error('ein Stempel aus Ziffern wird nicht gelesen');
      for (const raw of ['abc', '12abc', '-5', null, 1.5]) {
        if (g.revokeDeliveryAt(raw) !== '') throw new Error(`${JSON.stringify(raw)} wird als Stempel gelesen`);
      }
    });
    await ctx.step('forged', async () => {
      const grantsBefore = g.loadCallGrants().length;
      await g.handleContactRevokedAck({ child_id: child, contact_device_id: contact, timestamp: ts });
      await g.handleContactRevokedAck({
        child_id: child, contact_device_id: contact, timestamp: ts, delivery_at: '1796600000000',
        child_public_key_jwk: { kty: 'EC', crv: 'P-256', x: 'testlauf-x', y: 'testlauf-y' }, signature: 'testlauf',
      });
      if (g.loadCallGrants().length !== grantsBefore) throw new Error('eine gefälschte Antwort änderte die Freigaben');
      if (g.loadHeldContactRevokes([child]).length !== 0) throw new Error('eine gefälschte Antwort legte einen Widerruf an');
    });
  },
});
