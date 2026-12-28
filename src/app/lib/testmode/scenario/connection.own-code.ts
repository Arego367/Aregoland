import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { createSharePayload, encodePayload, decodePayload, registerShortCode, redeemShortCode, contactQrBody, isShortCode, ShortCodeRegisterError } from '@/app/auth/share';
import { classifyScanAsync } from '@/app/lib/scan-classify';
import { stampAregoCode } from '@/app/lib/arego-code';
import { shareLinkUrl } from '@/app/lib/share-link';
import { hasFskFor } from '@/app/lib/fsk-catalog';

/**
 * 5181d (cards 2.2, 2.2.1a–c, 4.16): one's own contact code — what the card
 * „QR-Code zum Scannen" shows on „QR-Code" and first on „Kontakt hinzufügen".
 * The same calls as the card (`useOwnContactCode`): the server takes a fresh
 * short code with its proof of presence; the QR text built from them, read by
 * the one scanner's classifier, comes back as this very account, in person;
 * once read it is spent; from 12 the share link carries this account and a
 * deadline ahead. The code is this account's own and lives 5 minutes — no
 * contact is laid, nothing reaches another person.
 */
export default scenarioOf({
  id: 'connection.own-code',
  texts: {
    title: 'Eigener Kontakt-Code',
    steps: {
      register: 'Server nimmt einen neuen Kurzcode an',
      scan: 'Eigener QR führt zu diesem Konto',
      used: 'Eingelöster Code gilt kein zweites Mal',
      share: 'Teilen-Link trägt dieses Konto',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    if (!hasFskFor('contact:qr-show')) {
      for (const s of ['register', 'scan', 'used', 'share']) ctx.skip(s, 'eigener Code für diese Altersstufe nicht da');
      return;
    }
    const reg = await ctx.step('register', async () => {
      let r;
      try {
        r = await registerShortCode(createSharePayload(identity, 5 * 60 * 1000));
      } catch (err) {
        throw new Error(err instanceof ShortCodeRegisterError ? `der Server nahm den Kurzcode nicht (${err.reason}${err.detail ? `: ${err.detail}` : ''})` : String(err));
      }
      if (!isShortCode(r.code)) throw new Error(`der Kurzcode „${r.code}" hat nicht die Form A–Z/2–9 ×6`);
      if (!r.presence) throw new Error('kein Anwesenheits-Nachweis zum Kurzcode — der QR wäre nur ein getippter Code');
      return r;
    });
    await ctx.step('scan', async () => {
      const res = await classifyScanAsync(stampAregoCode('contact', contactQrBody(reg.code, reg.presence)));
      if (res.type !== 'contact') throw new Error(`der eigene QR liest sich als ${res.type}${res.type === 'contact-failed' ? ` (${res.reason})` : ''}`);
      if (res.payload.deviceId !== identity.deviceId) throw new Error('der eigene QR führt zu einem anderen Konto');
      if (!res.inPerson) throw new Error('der eigene QR zählt nicht als vor Ort gescannt');
    });
    await ctx.step('used', async () => {
      const again = await redeemShortCode(reg.code, reg.presence);
      if (again.ok) throw new Error('der Kurzcode ließ sich ein zweites Mal einlösen');
      if (again.reason !== 'not-found') throw new Error(`zweites Einlösen: ${again.reason} statt „nicht gefunden"`);
    });
    if (!hasFskFor('contact:code-show')) {
      ctx.skip('share', 'Teilen erst ab 12');
      return;
    }
    await ctx.step('share', async () => {
      const url = new URL(shareLinkUrl('qr', encodePayload(createSharePayload(identity, 5 * 60 * 1000))));
      const back = decodePayload(url.searchParams.get('qr') ?? '');
      if (!back) throw new Error('der Teilen-Link trägt keinen lesbaren Kontakt');
      if (back.deviceId !== identity.deviceId) throw new Error('der Teilen-Link führt zu einem anderen Konto');
      if (back.exp <= Date.now()) throw new Error('der Teilen-Link ist schon abgelaufen');
    });
  },
});
