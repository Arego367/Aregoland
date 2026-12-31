import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { deriveDeviceIdFromJwk } from '@/app/auth/device-id';
import { exportKeyPairAsJWK, generateIdentityKeyPair } from '@/app/auth/crypto';
import { loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';
import { houseRoles, houseText as T } from '@/app/lib/core/house-core';
import { receiveHouseChat } from '@/app/lib/house-chat-post';
import { channelHasUnseen } from '@/app/lib/space-chat-unread';
import { extractPayload, loadSpaceChatMessages, signSpaceChatMessage, stripPlaintextContent, type SpaceChatMessage } from '@/app/lib/space-chats';
import { purgeChannelData } from '@/app/lib/space-purge';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';

/**
 * 7197 (card 6 6.24): a post of a house chat reaches a member who does not
 * have the chat open. `readers` — every device of everybody who may read is a
 * target, my own other one too, and nobody else; `taken` — a post from its
 * author's device stands in the history and marks the chat as new, once;
 * `forged` — changed, or brought by another member, it is refused for good;
 * `rights` — after a role change the waiting post no longer goes out and is
 * not taken (Vision#314). A made-up house, chat and author; nothing leaves the device.
 */
const HOUSE = 'testlauf-haus-chatpost';

export default scenarioOf({
  id: 'house.chat-send-box',
  texts: {
    title: 'Ein Beitrag im Haus-Chat kommt an, auch wenn der Chat zu ist',
    steps: {
      readers: 'Der Beitrag geht an jedes Gerät, das den Chat lesen darf',
      taken: 'Er steht hier im Verlauf, ohne dass der Chat offen war',
      forged: 'Ein veränderter oder untergeschobener Beitrag kommt nicht herein',
      rights: 'Wer nicht mehr schreiben oder lesen darf, ist sofort raus',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity()?.deviceId;
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const keys = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const author = await deriveDeviceIdFromJwk(keys.publicKeyJwk);
    const [founder, sister, guest, other] = ['g', 's', 'n', 'c'].map((x) => `${HOUSE}-${x}`);
    // A chat of its own per run: no history of an earlier one is in it.
    const chat = `ch-${HOUSE}-${crypto.randomUUID()}`;
    const lay = (authorRole = 'admin', myRole = 'admin') => {
      dropMadeUpHouse(HOUSE);
      layMadeUpHouse({
        id: HOUSE, me, role: myRole, founder, further: [sister],
        others: [{ deviceId: author, role: authorRole }, { deviceId: other, role: 'admin' }, { deviceId: guest, role: 'guest' }],
        channels: [{ id: chat, readRoles: ['founder', 'admin'], writeRoles: ['founder', 'admin'] }],
      });
    };
    const written = (text: string): Promise<SpaceChatMessage> => signSpaceChatMessage({
      id: crypto.randomUUID(), channelId: chat, authorId: author, authorName: 'Testlauf' as SpaceChatMessage['authorName'], text, timestamp: new Date().toISOString(), type: 'text',
    }, { keyType: 'jwk', privateKeyJwk: keys.privateKeyJwk }, keys.publicKeyJwk);
    const come = (msg: SpaceChatMessage, from: string, body = extractPayload(msg)) =>
      receiveHouseChat({ spaceId: HOUSE, post: stripPlaintextContent(msg), body }, from);
    const goes = (target: string) => houseRoles<boolean | undefined>('chatPostStands', { spaceId: T(HOUSE), channelId: T(chat), author: T(author), target: T(target) });
    const here = () => loadSpaceChatMessages(chat).map((m) => m.text).join('|');
    const is = (what: string, got: unknown, want: unknown) => { if (got !== want) throw new Error(`${what}: ${String(got)} statt ${String(want)}`); };
    try {
      lay();
      await ctx.step('readers', async () => {
        const to = houseRoles<string[] | undefined>('chatPostTargets', { spaceId: T(HOUSE), channelId: T(chat), me: T(me) }) ?? [];
        is('Ziele', [...to].sort().join(), [founder, sister, author, other].sort().join());
        lay('admin', 'guest');
        is('Ziele ohne Schreibrecht', houseRoles('chatPostTargets', { spaceId: T(HOUSE), channelId: T(chat), me: T(me) }), undefined);
        lay();
      });
      const first = await written('Testlauf eins');
      await ctx.step('taken', async () => {
        is('der Beitrag', await come(first, author), 'filed');
        is('derselbe noch einmal', await come(first, author), 'filed');
        is('der Verlauf', here(), 'Testlauf eins');
        const ch = loadSpaces().find((s) => s.id === HOUSE)?.channels?.find((c) => c.id === chat);
        is('die Zeile in der Liste', ch?.lastMessage, 'Testlauf eins');
        is('der Chat ist neu', !!ch && channelHasUnseen(ch), true);
      });
      const second = await written('Testlauf zwei');
      await ctx.step('forged', async () => {
        is('von einem anderen Mitglied gebracht', await come(second, other), 'never');
        is('mit anderem Text', await come(second, author, { ...extractPayload(second), text: 'Testlauf anders' }), 'never');
        is('der Verlauf', here(), 'Testlauf eins');
      });
      await ctx.step('rights', async () => {
        is('mit beiden Rechten', goes(other), true);
        is('an einen Gast', goes(guest), false);
        lay('guest');
        is('ohne Schreibrecht des Autors', goes(other), false);
        is('angekommen ohne Schreibrecht', await come(second, author), 'early');
        lay('admin', 'guest');
        is('angekommen ohne mein Leserecht', await come(second, author), 'early');
        is('der Verlauf', here(), 'Testlauf eins');
        lay();
        is('mit dem Recht zurück', await come(second, author), 'filed');
      });
    } finally {
      await purgeChannelData(chat);
      dropMadeUpHouse(HOUSE);
    }
  },
});
