import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { deriveDeviceIdFromJwk, signData } from '@/app/auth/crypto';
import { loadIdentity } from '@/app/auth/identity';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 6008h (card 2.5.3b): a second guardian needs the existing one's consent —
 * on this device, a made-up child, guardian and new parent only; nothing is
 * stored, linked or sent. `strings`: the child's question and the guardian's
 * consent name child, guardian, new parent and the request's time; `consent`:
 * a made-up guardian's key signs a consent and it holds for exactly that
 * request; `refuse`: the same consent does not hold for another new parent,
 * another request, another guardian id, nor once the 24 hours are over;
 * `foreign`: a question addressed to another guardian is refused and lands on
 * no sheet.
 */
export default scenarioOf({
  id: 'family.second-guardian',
  texts: {
    title: 'Zweiter Verwalter mit Zustimmung',
    steps: {
      strings: 'Frage und Zustimmung nennen Kind, Verwalter, neuen Verwalter und Zeit',
      consent: 'Eine Zustimmung gilt für genau ihre Bitte',
      refuse: 'Für eine andere Bitte oder nach 24 Stunden gilt sie nicht',
      foreign: 'Eine Frage an einen anderen Verwalter wird abgewiesen',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    const { childLinkConsentSignedData, childLinkConsentRequestSignedData } = await import('@/app/lib/child-link-pending');
    const { verifyChildLinkConsent, acceptIncomingConsentRequest, loadIncomingConsentRequests } = await import('@/app/lib/child-link-consent');
    const child = `tl-kind-${newNonce()}`;
    const newParent = `tl-neu-${newNonce()}`;
    const childTs = new Date().toISOString();
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const full = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const publicKeyJwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y } as JsonWebKey;
    const guardian = await deriveDeviceIdFromJwk(publicKeyJwk);
    await ctx.step('strings', async () => {
      const ask = childLinkConsentRequestSignedData(child, guardian, newParent, childTs);
      if (ask !== `${child}child_link_consent_request${guardian}${newParent}${childTs}`) throw new Error(`die Frage des Kindes lautet ${ask}`);
      const yes = childLinkConsentSignedData(guardian, child, newParent, childTs, 'T');
      if (yes !== `${guardian}child_link_consent${child}${newParent}${childTs}T`) throw new Error(`die Zustimmung lautet ${yes}`);
    });
    const consent = await ctx.step('consent', async () => {
      const timestamp = new Date().toISOString();
      const signature = await signData({ keyType: 'jwk', privateKeyJwk }, childLinkConsentSignedData(guardian, child, newParent, childTs, timestamp));
      const c = { guardianId: guardian, publicKeyJwk, signature, timestamp };
      if (!(await verifyChildLinkConsent(child, newParent, childTs, c))) throw new Error('die Zustimmung gilt nicht für ihre eigene Bitte');
      return c;
    });
    await ctx.step('refuse', async () => {
      if (await verifyChildLinkConsent(child, `tl-andere-${newNonce()}`, childTs, consent)) throw new Error('die Zustimmung gilt für einen anderen neuen Verwalter');
      if (await verifyChildLinkConsent(child, newParent, new Date(Date.parse(childTs) - 1000).toISOString(), consent)) throw new Error('die Zustimmung gilt für eine andere Bitte');
      if (await verifyChildLinkConsent(child, newParent, childTs, { ...consent, guardianId: `tl-fremd-${newNonce()}` })) throw new Error('die Zustimmung gilt unter einer fremden Kennung');
      const old = new Date(Date.now() - 25 * 3600_000).toISOString();
      const signature = await signData({ keyType: 'jwk', privateKeyJwk }, childLinkConsentSignedData(guardian, child, newParent, old, old));
      if (await verifyChildLinkConsent(child, newParent, old, { ...consent, signature, timestamp: old })) throw new Error('eine Zustimmung nach 24 Stunden gilt noch');
    });
    await ctx.step('foreign', async () => {
      const before = loadIncomingConsentRequests().length;
      const me = loadIdentity()?.deviceId ?? `tl-ich-${newNonce()}`;
      const taken = await acceptIncomingConsentRequest(me, {
        type: 'child_link_consent_request', child_id: child, guardian_id: guardian, new_parent_id: newParent,
        child_timestamp: childTs, signature: 'testlauf', child_public_key_jwk: publicKeyJwk,
      });
      if (taken) throw new Error('eine Frage an einen anderen Verwalter wurde angenommen');
      if (loadIncomingConsentRequests().length !== before) throw new Error('eine fremde Frage steht auf dem Blatt');
    });
  },
});
