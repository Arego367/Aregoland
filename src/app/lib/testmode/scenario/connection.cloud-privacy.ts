import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { serverHttpBase } from '@/app/lib/server-base';
import { loadIdentity } from '@/app/auth/identity';
import i18n, { knowsLanguage } from '@/i18n/i18n';
import { loadLocale, loadLocaleFromBundle } from '@/i18n/locale-loader';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { fetchUntilAnswered } from '@/app/lib/testmode/scenario-shared';

/**
 * 5213 (card 10.10): the GDPR model of the own cloud as this device keeps it.
 * `seal`: what goes to any connected provider (WebDAV, NextCloud, own S3,
 * Google Drive — one upload door, `cloud-file-io.ts`) is the encrypted form:
 * a made-up file through `encryptForUpload` carries none of its bytes in the
 * clear and opens again with this device's key. `statement`: the device's own
 * language names the own cloud providers in §7 (`officialPrivacyS7Li8`, Google
 * Drive and WebDAV by name). `page`: the public page carries the German
 * sentence word for word. Nothing is uploaded, stored or sent but the page GET.
 */
export default scenarioOf({
  id: 'connection.cloud-privacy',
  texts: {
    title: 'Wolke: Datenschutz der eigenen Cloud',
    steps: {
      seal: 'Hochzuladende Fassung ist verschlüsselt und öffnet sich wieder',
      statement: 'Erklärung nennt die eigenen Cloud-Anbieter in der Gerätesprache',
      page: 'Öffentliche Seite trägt den Absatz wortgleich',
    },
  },
  timeoutMs: 45_000,
  async run(ctx) {
    await whenCards();
    const { encryptForUpload, decryptDownload } = await import('@/app/lib/cloud-crypto');
    const me = loadIdentity();
    if (!me?.deviceId) throw new Error('dieses Gerät hat keine Identität');
    await ctx.step('seal', async () => {
      const marker = new TextEncoder().encode(`testlauf-wolke-${newNonce()}`);
      const plain = new Uint8Array(marker.length * 8);
      for (let i = 0; i < 8; i++) plain.set(marker, i * marker.length);
      const sealed = new Uint8Array(await (await encryptForUpload(me.deviceId, plain.buffer.slice(0))).arrayBuffer());
      const at = (hay: Uint8Array, needle: Uint8Array) => {
        outer: for (let i = 0; i + needle.length <= hay.length; i++) {
          for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
          return true;
        }
        return false;
      };
      if (at(sealed, marker)) throw new Error('die hochzuladende Fassung trägt den Inhalt im Klartext');
      const back = new Uint8Array(await decryptDownload(me.deviceId, new Blob([sealed])));
      if (back.length !== plain.length || back.some((b, i) => b !== plain[i])) throw new Error('die verschlüsselte Fassung öffnet sich mit dem Schlüssel dieses Geräts nicht zum Inhalt');
    });
    const de = await ctx.step('statement', async () => {
      const deSpaces = ((await loadLocaleFromBundle('de')).spaces ?? {}) as Record<string, unknown>;
      const lang = knowsLanguage(i18n.language) ? i18n.language : 'de';
      const own = lang === 'de' ? deSpaces : (((await loadLocale(lang)).data.spaces ?? {}) as Record<string, unknown>);
      const line = own.officialPrivacyS7Li8;
      if (typeof line !== 'string' || !line.trim()) throw new Error(`${lang} hat keinen Absatz zur eigenen Cloud (officialPrivacyS7Li8)`);
      const lacking = ['Google Drive', 'WebDAV'].filter((w) => !line.includes(w));
      if (lacking.length) throw new Error(`${lang}: der Absatz zur eigenen Cloud nennt ${lacking.join(', ')} nicht`);
      return deSpaces;
    });
    await ctx.step('page', async () => {
      const res = await fetchUntilAnswered(`${serverHttpBase()}/datenschutz.html`, 'datenschutz.html', { cache: 'no-store' }, ctx.signal);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = (await res.text()).replace(/\s+/g, ' ');
      if (typeof de.officialPrivacyS7Li8 !== 'string' || !html.includes(de.officialPrivacyS7Li8)) throw new Error('die öffentliche Seite trägt den Absatz zur eigenen Cloud nicht wortgleich');
    });
  },
});
