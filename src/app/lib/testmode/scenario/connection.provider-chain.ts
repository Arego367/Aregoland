import { isDesktopShell } from '@/app/lib/desktop-updater';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { CoreCard, queryCard, whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 5392c (10.2): the house cloud's provider chain lives at each top folder on
 * its own. `empty`: a fresh top folder starts without any provider, and two
 * folders of the same house never show each other's slots. `order`: a chain
 * just set keeps the input order as its positions. `secret`: its answer
 * carries no secret key or password. `offer`: S3 and WebDAV are offered,
 * „Eigener PC" only in the desktop shell. Read only: made-up house and folder
 * ids, nothing is stored.
 */
export default scenarioOf({
  id: 'connection.provider-chain',
  texts: {
    title: 'Haus-Wolke: Anbieter je Ordner',
    steps: {
      empty: 'Neuer Ordner ohne Anbieter, keiner vom Nachbarordner',
      order: 'Reihenfolge bleibt wie eingestellt',
      secret: 'Antwort ohne Passwort und geheimen Schlüssel',
      offer: 'S3 und WebDAV angeboten, „Eigener PC“ nur am PC',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const desktopShell = isDesktopShell();
    const space = `testlauf-${newNonce()}`;
    type Chain = { folder_id: string; providers: Array<{ position: number; provider: string; config: Record<string, unknown> }>; accepted_providers: string[] };
    const chainOf = (folderId: string): Chain => JSON.parse(queryCard<string>(CoreCard.Cloud, { houseApi: { q: 'chain', spaceId: space, folderId, desktopShell } }));
    const bound = [
      { provider: 'webdav', config: { url: 'https://testlauf.invalid/dav', username: 'testlauf', password: 'testlauf-geheim' } },
      { provider: 'custom-s3', config: { endpoint: 'https://testlauf.invalid', bucket: 'testlauf', accessKey: 'testlauf', secretKey: 'testlauf-geheim' } },
    ];
    const result = (): Chain => JSON.parse(queryCard<string>(CoreCard.Cloud, { houseApi: { q: 'chainResult', spaceId: space, folderId: 'testlauf-a', bound: JSON.stringify(bound), desktopShell } }));
    await ctx.step('empty', async () => {
      const a = chainOf('testlauf-a');
      const b = chainOf('testlauf-b');
      if (a.providers.length || b.providers.length) throw new Error('a new top folder already has a provider');
      if (a.folder_id !== 'testlauf-a' || b.folder_id !== 'testlauf-b') throw new Error('the chain names another folder');
    });
    await ctx.step('order', async () => {
      const got = result().providers.map((p) => `${p.position}:${p.provider}`).join(',');
      if (got !== '0:webdav,1:custom-s3') throw new Error(`order ${got}, not 0:webdav,1:custom-s3`);
    });
    await ctx.step('secret', async () => {
      const text = JSON.stringify(result());
      if (text.includes('testlauf-geheim')) throw new Error('the answer carries a password or secret key');
      if (!text.includes('testlauf.invalid')) throw new Error('the answer loses the provider address');
    });
    await ctx.step('offer', async () => {
      const offered = chainOf('testlauf-a').accepted_providers;
      if (!offered.includes('custom-s3') || !offered.includes('webdav')) throw new Error(`offered: ${offered.join(', ')}`);
      if (offered.includes('aregoland-desktop') !== desktopShell) throw new Error(desktopShell ? 'the desktop app lacks „Eigener PC"' : '„Eigener PC" offered outside the desktop app');
    });
  },
});
