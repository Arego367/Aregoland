import { decryptStringFromSender, encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { groupMemberLabel, resolveContactDetailName } from '@/app/lib/app-helpers';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import { contactSharePreview } from '@/app/lib/menschen';
import { checkContactShare, checkForgedContactShare, WHOAMI_BRAKE_WAIT_MS } from '@/app/lib/testmode/virtual-accounts';
import { VIRTUAL_SERVER, virtualWorld } from '@/app/lib/testmode/scenario-shared';

/**
 * 6088 (4477): the contact detail and „Teilen".
 * 4.23: the detail's name is the core's rule (`names` `detailName`) — a row
 * whose only name is the device id never shows that id, a real name stands.
 * 4.29: the recommended card is sealed for the target alone (PWCv1, as
 * `sendContactShare`) — its key opens it, another does not; the server takes
 * the sealed recommendation from the guardian to the founder and refuses one
 * signed in the guardian's name by someone else. Server half as scenario
 * accounts; the receiving app's list entry needs an app running as the target.
 * 6328 (4.29, 4.15): a recommender without a profile name is named in the
 * list row's preview, and a group member without one in the group profile,
 * by the shared label — never an empty name, never the device id.
 */
export default scenarioOf({
  id: 'connection.contact-detail-share',
  texts: {
    title: 'Kontakt-Profil und Kontakt teilen',
    steps: {
      world: 'Szenario-Konten anmelden',
      name: 'Profil zeigt nie die Gerätekennung als Namen',
      preview: 'Empfehlung in der Liste nennt den Empfehlenden',
      member: 'Gruppenmitglied ohne Profilnamen trägt einen Namen',
      seal: 'Empfehlung nur für das Ziel lesbar',
      share: 'Server nimmt die versiegelte Empfehlung an',
      forged: 'Empfehlung in fremdem Namen abgelehnt',
    },
  },
  // 4397: plus one braked /whoami waited out (WHOAMI_BRAKE_WAIT_MS).
  timeoutMs: 60_000 + WHOAMI_BRAKE_WAIT_MS,
  async run(ctx) {
    const w = await virtualWorld(ctx);
    if (!w) return;
    try {
      await ctx.step('name', async () => {
        const bare = w.child.id;
        const shown = resolveContactDetailName(bare, bare);
        if (!shown || shown === bare) throw new Error(`das Profil zeigte die Gerätekennung als Namen („${shown}")`);
        const named = resolveContactDetailName(bare, 'Mia Prüf');
        if (named !== 'Mia Prüf') throw new Error(`ein echter Name stand nicht im Profil („${named}" statt „Mia Prüf")`);
      });
      await ctx.step('preview', async () => {
        const bare = w.child.id;
        const empty = contactSharePreview({ deviceId: bare, displayName: '' });
        const label = groupMemberLabel({ deviceId: bare, displayName: '' });
        if (!label.trim() || label === bare) throw new Error(`der Empfehlende ohne Profilnamen hieß „${label}"`);
        if (!empty.includes(label)) throw new Error(`die Vorschau „${empty}" nannte den Empfehlenden nicht („${label}")`);
        if (/\s{2}/.test(empty) || empty.includes(bare)) throw new Error(`die Vorschau „${empty}" trug einen leeren Namen oder die Gerätekennung`);
        const named = contactSharePreview({ deviceId: bare, displayName: 'Mia Prüf' });
        if (!named.includes('Mia Prüf')) throw new Error(`ein echter Name stand nicht in der Vorschau („${named}")`);
      });
      await ctx.step('member', async () => {
        const bare = w.child.id;
        for (const wire of ['', undefined]) {
          const shown = groupMemberLabel({ deviceId: bare, displayName: wire });
          if (!shown.trim() || shown === bare) throw new Error(`das Gruppenmitglied ohne Profilnamen hieß „${shown}"`);
        }
        const named = groupMemberLabel({ deviceId: bare, displayName: 'Mia Prüf' });
        if (named !== 'Mia Prüf') throw new Error(`ein echter Name stand nicht beim Mitglied („${named}" statt „Mia Prüf")`);
      });
      const sealed = await ctx.step('seal', async () => {
        const target = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        const pub = await crypto.subtle.exportKey('jwk', target.publicKey);
        const priv = await crypto.subtle.exportKey('jwk', target.privateKey);
        const targetId = await deriveDeviceIdFromJwk(pub);
        const card = JSON.stringify({ recId: w.founder.id, recName: 'Prüfhaus Gründer' });
        const blob = await encryptStringForRecipient(targetId, pub, card);
        if (blob.includes('Prüfhaus') || !blob.startsWith('enc:pw1:')) throw new Error('die Karte stand nicht versiegelt im Blob');
        if (await decryptStringFromSender(priv, targetId, blob) !== card) throw new Error('das Ziel konnte die Karte nicht öffnen');
        const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        const otherPriv = await crypto.subtle.exportKey('jwk', other.privateKey);
        const opened = await decryptStringFromSender(otherPriv, targetId, blob).then(() => true, () => false);
        if (opened) throw new Error('ein fremder Schlüssel öffnete die Karte');
        return blob;
      });
      await ctx.step('share', () => checkContactShare(VIRTUAL_SERVER, w, sealed));
      await ctx.step('forged', () => checkForgedContactShare(VIRTUAL_SERVER, w, sealed));
    } finally {
      w.close();
    }
  },
});
