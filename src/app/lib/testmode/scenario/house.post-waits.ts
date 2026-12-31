import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { deriveDeviceIdFromJwk } from '@/app/auth/device-id';
import { exportKeyPairAsJWK, generateIdentityKeyPair } from '@/app/auth/crypto';
import { loadIdentity } from '@/app/auth/identity';
import { deriveRoomId } from '@/app/auth/share';
import { whenCards } from '@/app/lib/core/app-core';
import { layHouseClosed } from '@/app/lib/house-closed';
import { getNestMailSink } from '@/app/lib/nest/nest-mail-sink';
import { extractPayload, findSpaceChatMessage, signSpaceChatMessage, stripPlaintextContent, type SpaceChatMessage } from '@/app/lib/space-chats';
import { purgeChannelData } from '@/app/lib/space-purge';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';

/**
 * 7197av (card 6 6.24): a post that comes before this device knows its chat
 * gets no receipt. Nobody sends it again over a standing line, so the device
 * looks again itself. A made-up member's post goes through the app's own way in:
 *  - `waits`: the house has no such chat yet — nothing is filed, no receipt;
 *  - `comes`: the chat is there — the post stands in it within seconds;
 *  - `house`: the same for a post that came before the house itself.
 * A made-up house and member; nothing leaves the device.
 */
const HOUSE = 'testlauf-haus-wartet';
const COMES_MS = 6_000;

export default scenarioOf({
  id: 'house.post-waits',
  texts: {
    title: 'Ein Beitrag, der vor seinem Chat ankommt, erscheint von selbst',
    steps: {
      waits: 'Fehlt der Chat hier noch, ist der Beitrag nicht abgelegt',
      comes: 'Ist der Chat da, steht der Beitrag darin, ohne dass ihn jemand öffnet',
      house: 'Dasselbe, wenn das Haus selbst noch fehlte',
    },
  },
  timeoutMs: 40_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity()?.deviceId;
    const sink = getNestMailSink();
    if (!me || !sink) throw new Error('die App ist noch nicht bereit');
    const keys = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const member = await deriveDeviceIdFromJwk(keys.publicKeyJwk);
    const chat = `ch-${HOUSE}-${crypto.randomUUID()}`;
    const lay = async (withChat: boolean) => {
      dropMadeUpHouse(HOUSE);
      layMadeUpHouse({
        id: HOUSE, me, role: 'admin', others: [{ deviceId: member, role: 'admin' }],
        channels: withChat ? [{ id: chat, readRoles: ['founder', 'admin'], writeRoles: ['founder', 'admin'] }] : [],
      });
      await layHouseClosed(HOUSE, []);
    };
    /** The post comes in as from their Nest; answers its id and whether it was filed. */
    const comesIn = async () => {
      const msg: SpaceChatMessage = await signSpaceChatMessage({
        id: crypto.randomUUID(), channelId: chat, authorId: member, authorName: 'Testlauf' as SpaceChatMessage['authorName'], text: 'Testlauf', timestamp: new Date().toISOString(), type: 'text',
      }, { keyType: 'jwk', privateKeyJwk: keys.privateKeyJwk }, keys.publicKeyJwk);
      const packet = { _t: 'house_chat', spaceId: HOUSE, post: stripPlaintextContent(msg), body: extractPayload(msg), _ob: crypto.randomUUID() };
      const filed = await sink(deriveRoomId(me, member), 'house_chat', JSON.stringify(packet));
      if (filed || findSpaceChatMessage(chat, msg.id)) throw new Error('der Beitrag gilt als abgelegt, obwohl sein Chat hier fehlt');
      return msg.id;
    };
    const stands = async (id: string) => {
      const end = Date.now() + COMES_MS;
      while (!findSpaceChatMessage(chat, id)) {
        if (ctx.signal.aborted || Date.now() > end) throw new Error(`der Beitrag steht nach ${COMES_MS / 1000} Sekunden nicht im Chat`);
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    try {
      let id = '';
      await ctx.step('waits', async () => { await lay(false); id = await comesIn(); });
      await ctx.step('comes', async () => { await lay(true); await stands(id); });
      await ctx.step('house', async () => {
        // The member stays known through a second house, as a member met elsewhere is.
        layMadeUpHouse({ id: `${HOUSE}-2`, me, role: 'admin', others: [{ deviceId: member, role: 'admin' }] });
        dropMadeUpHouse(HOUSE);
        id = await comesIn();
        await lay(true);
        await stands(id);
      });
    } finally {
      await layHouseClosed(HOUSE, null);
      await purgeChannelData(chat);
      dropMadeUpHouse(HOUSE);
      dropMadeUpHouse(`${HOUSE}-2`);
    }
  },
});
