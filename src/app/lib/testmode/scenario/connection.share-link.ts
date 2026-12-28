import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 6008g (card 4.33): the contact share link `?qr=` on this device, a made-up
 * card only — nothing is saved, nothing leaves the device. `link`: the card
 * (with umlauts and an emoji in the name) goes into `https://app.aregoland.eu/?qr=`
 * and comes back out of the link's one parameter unchanged; `refuse`: a broken
 * parameter, another version or a card without its nonce reads as no card at
 * all; `server`: what the server may read of the card has the name emptied and
 * no AL-ID, the key, expiry and nonce kept.
 */
export default scenarioOf({
  id: 'connection.share-link',
  texts: {
    title: 'Kontakt-Link teilen',
    steps: {
      link: 'Die Kontaktkarte kommt unverändert aus dem Link zurück',
      refuse: 'Ein kaputter oder fremder Link ergibt keine Karte',
      server: 'Der Server liest weder Namen noch AL-ID',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    const { encodePayload, decodePayload, serverVisiblePayload } = await import('@/app/auth/share');
    const { shareLinkUrl } = await import('@/app/lib/share-link');
    const card = {
      v: 1 as const, deviceId: `tl-geraet-${newNonce()}`, displayName: 'Testlauf Jürgen 🌱',
      publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'testlauf-x', y: 'testlauf-y' } as JsonWebKey,
      exp: Date.now() + 60_000, n: newNonce(), al_id: 'AL-TEST-0001',
    };
    await ctx.step('link', async () => {
      const url = shareLinkUrl('qr', encodePayload(card));
      if (!url.startsWith('https://app.aregoland.eu/?qr=')) throw new Error(`der Link beginnt nicht mit https://app.aregoland.eu/?qr=: ${url.slice(0, 40)}`);
      const params = new URL(url).searchParams;
      if ([...params.keys()].join(',') !== 'qr') throw new Error(`der Link trägt mehr als den einen Parameter: ${[...params.keys()].join(',')}`);
      const back = decodePayload(params.get('qr') ?? '');
      if (!back) throw new Error('die Karte kommt aus dem Link nicht wieder heraus');
      if (back.deviceId !== card.deviceId || back.displayName !== card.displayName || back.n !== card.n || back.exp !== card.exp || back.al_id !== card.al_id) throw new Error('die Karte kommt verändert aus dem Link');
      if (JSON.stringify(back.publicKeyJwk) !== JSON.stringify(card.publicKeyJwk)) throw new Error('der Schlüssel kommt verändert aus dem Link');
    });
    await ctx.step('refuse', async () => {
      if (decodePayload('kaputt!!') !== null) throw new Error('ein kaputter Parameter gilt als Karte');
      if (decodePayload(encodePayload({ ...card, v: 2 } as unknown as typeof card)) !== null) throw new Error('eine Karte einer anderen Fassung gilt');
      if (decodePayload(encodePayload({ ...card, n: undefined } as unknown as typeof card)) !== null) throw new Error('eine Karte ohne Nonce gilt');
    });
    await ctx.step('server', async () => {
      const seen = serverVisiblePayload(card);
      if (seen.displayName !== '') throw new Error('der Server liest den Namen');
      if ('al_id' in seen) throw new Error('der Server liest die AL-ID');
      if (seen.deviceId !== card.deviceId || seen.n !== card.n || seen.exp !== card.exp || JSON.stringify(seen.publicKeyJwk) !== JSON.stringify(card.publicKeyJwk)) throw new Error('Kennung, Schlüssel, Ablauf oder Nonce fehlen dem Server');
    });
  },
});
