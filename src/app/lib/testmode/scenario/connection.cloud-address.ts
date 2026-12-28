import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { normalizeProviderConfig, providerConfigProblem, providerUrlProblemText } from '@/app/components/cloud/CredProviderFields';
import { normalizeNextcloudUrl, providerConfigUrlProblem, providerUrlProblem, URL_INSECURE_HTTP } from '@/app/lib/cloud-provider-url';
import { s3EndpointProblem } from '@/app/lib/s3-endpoint';
import { walletCreateProblem } from '@/app/lib/cloud-provider-api';

/**
 * 6251aw (card 10 10.4, P14/P18/P26): the addresses a person types for an own
 * cloud, through the form's own rules — nothing is saved, nothing is asked of
 * any server. `webdav`: plain http to the internet is refused with the form's
 * sentence (`providerUrlProblem` + `providerUrlProblemText`), and the save
 * path refuses it too („Übernehmen" asks `providerConfigUrlProblem`, the
 * wallet's create asks `walletCreateProblem`); a home-network address passes
 * both. `nextcloud`: the pasted address bar is stored as the server root
 * (`normalizeNextcloudUrl`, as `normalizeProviderConfig` saves it).
 * `home-names`: Tailscale names (`*.ts.net`) and `.home` names count as home
 * network, Tailscale IPs (100.64/10) do not. `s3`: the same four addresses on
 * an own S3 — the form's notice and its save path (`providerConfigProblem`)
 * refuse the two IPs with the S3 sentence and pass the two names.
 */
export default scenarioOf({
  id: 'connection.cloud-address',
  texts: {
    title: 'Adressen der eigenen Cloud prüfen',
    steps: {
      webdav: 'WebDAV: http ins Internet abgelehnt, Heimnetz angenommen',
      nextcloud: 'NextCloud: Adresszeile wird zur Server-Adresse',
      'home-names': 'Tailscale- und .home-Namen angenommen, Tailscale-IPs abgelehnt',
      s3: 'Eigenes S3: dieselben Adressen, S3-Satz bei Ablehnung',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const t = (k: string) => i18n.t(k) as string;
    const tf = ((k: string) => i18n.t(k)) as unknown as Parameters<typeof providerUrlProblemText>[0];
    const insecure = t('cloud.providers.setup.urlInsecureHttp');
    const webdavRefused = (url: string) => {
      const problem = providerUrlProblem('webdav', url);
      if (problem !== URL_INSECURE_HTTP) throw new Error(`WebDAV ${url}: the form answers ${problem ?? 'nothing'} instead of the http refusal`);
      if (providerUrlProblemText(tf, problem) !== insecure) throw new Error(`WebDAV ${url}: the field does not say „${insecure}“`);
      if (!providerConfigUrlProblem('webdav', { url })) throw new Error(`WebDAV ${url}: „Übernehmen“ would take it`);
      if (!walletCreateProblem('webdav', { url, username: 'pruef', password: 'pruef' })) throw new Error(`WebDAV ${url}: the wallet would make an account of it`);
    };
    const webdavTaken = (url: string) => {
      const problem = providerUrlProblem('webdav', url);
      if (problem) throw new Error(`WebDAV ${url}: refused (${problem}) though it is in the home network`);
      if (providerConfigUrlProblem('webdav', { url })) throw new Error(`WebDAV ${url}: „Übernehmen“ refuses it`);
      if (walletCreateProblem('webdav', { url, username: 'pruef', password: 'pruef' })) throw new Error(`WebDAV ${url}: the wallet refuses it`);
    };
    await ctx.step('webdav', async () => {
      webdavRefused('http://example.com/dav');
      webdavTaken('http://192.168.1.10/dav');
    });
    await ctx.step('nextcloud', async () => {
      const typed = 'https://cloud.example.com/index.php/apps/files';
      if (providerUrlProblem('nextcloud', typed)) throw new Error(`NextCloud ${typed} is refused`);
      const root = normalizeNextcloudUrl(typed);
      if (root !== 'https://cloud.example.com') throw new Error(`NextCloud ${typed} is stored as ${root}`);
      const saved = normalizeProviderConfig('nextcloud', { url: typed });
      if (saved.url !== 'https://cloud.example.com') throw new Error(`the save path stores ${String(saved.url)}`);
    });
    await ctx.step('home-names', async () => {
      webdavTaken('http://nas.tail1234.ts.net/dav');
      webdavTaken('http://nas.home/dav');
      webdavRefused('http://100.101.102.103/dav');
      webdavRefused('http://100.200.1.1/dav');
    });
    await ctx.step('s3', async () => {
      const refusal = 'cloud.providers.setup.s3.httpRefused';
      if (t(refusal) === refusal) throw new Error('the S3 refusal has no text');
      const cfg = (endpoint: string) => ({ endpoint, bucket: 'pruef', accessKeyId: 'pruef', secretAccessKey: 'pruef', region: 'eu' });
      for (const endpoint of ['http://nas.tail1234.ts.net', 'http://nas.home']) {
        if (s3EndpointProblem(endpoint, 'pruef')) throw new Error(`S3 ${endpoint}: the form refuses it`);
        if (providerConfigProblem('custom-s3', cfg(endpoint))) throw new Error(`S3 ${endpoint}: saving refuses it`);
      }
      for (const endpoint of ['http://100.101.102.103', 'http://100.200.1.1']) {
        if (s3EndpointProblem(endpoint, 'pruef') !== refusal) throw new Error(`S3 ${endpoint}: the form does not refuse it with the S3 sentence`);
        if (providerConfigProblem('custom-s3', cfg(endpoint)) !== refusal) throw new Error(`S3 ${endpoint}: saving takes it`);
      }
    });
  },
});
