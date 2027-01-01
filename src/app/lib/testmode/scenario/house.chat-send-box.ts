import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { deriveDeviceIdFromJwk } from '@/app/auth/device-id';
import { exportKeyPairAsJWK, generateIdentityKeyPair } from '@/app/auth/crypto';
import { loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';
import { houseRoles, houseText as T } from '@/app/lib/core/house-core';
import { getChatMediaBlob, inlineMediaForWire } from '@/app/lib/chat-media';
import { bytesToBase64, fileFingerprint } from '@/app/lib/file-chunk-store';
import { admitHouseFile, finishHouseFile, postAsFile, type HouseFile, type HouseFileHead } from '@/app/lib/house-chat-media';
import { houseChatLoad, houseChatQueue, houseChatRefused, receiveHouseChat } from '@/app/lib/house-chat-post';
import { forgetPostingBlock, postingBlocked } from '@/app/lib/house-posting-block';
import { channelHasUnseen, forgetChannelRead, markChannelRead } from '@/app/lib/space-chat-unread';
import { extractPayload, findSpaceChatMessage, loadSpaceChatMessages, saveSpaceChatMessage, signSpaceChatMessage, splitPostText, stripPlaintextContent, type SpaceChatMessage } from '@/app/lib/space-chats';
import { purgeChannelData } from '@/app/lib/space-purge';
import { getLearnedIdentityKey } from '@/app/lib/learned-identity-keys';
import { lookupRecipientPublicKey } from '@/app/lib/cloud-api';
import { learnKeyFromRoster, type SpaceMemberBundle } from '@/app/lib/space-member-bundles';
import { loadSpaces, mergeChannelActivityOnly, mergeSpaceChannels, saveSpaces } from '@/app/lib/spaces-domain';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';

/**
 * 7197 (card 6 6.24): a post of a house chat reaches a member who does not
 * have the chat open. `readers` — every device of everybody who may read is a
 * target, my own other one too, and nobody else; `taken` — a post from its
 * author's device stands in the history and marks the chat as new, once;
 * `forged` — changed, or brought by another member, it is refused for good;
 * `key` — what waits on the relay is sealed with the key the member list carries,
 * also for a member never met online, and only when it is that device's own;
 * `media` — a picture, a voice message and a picture another app wrote in its
 * own way, each larger than one message of the line, come together again as
 * they were signed, once;
 * `file` — the bytes of a file from 8 MB count only with the signed fingerprint;
 * `rights` — after a role change the waiting post no longer goes out and is
 * not taken (Vision#314);
 * `block` — once the server refuses me as blocked, a post of mine that waits
 * goes nowhere, and somebody else's order stays;
 * `heard` — a newer post a member only speaks of makes a dot and never the
 * time in the list, and no dot once its author may not write there;
 * `long` — a text above what a receiver takes goes in several posts, each is
 * taken, and they stand in the order written, whichever came first (7344);
 * `order` — posts of two authors stand in the order written, however late one
 * comes, and one from a clock that runs ahead holds no newer one above it
 * (7197aw). A made-up house, chat and author; nothing leaves the device.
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
      key: 'Auch für ein Mitglied, das nie gleichzeitig online war, kann etwas hinterlegt werden',
      media: 'Bild und Sprachnachricht kommen in Stücken an und sind unverändert',
      file: 'Die Bytes einer großen Datei zählen nur mit dem Fingerabdruck des Absenders',
      rights: 'Wer nicht mehr schreiben oder lesen darf, ist sofort raus',
      heard: 'Ein Beitrag, von dem andere nur erzählen, macht einen Punkt, solange er noch kommen kann, und nie die Uhrzeit in der Liste',
      block: 'Wer vom Haus gesperrt ist, dessen wartender Beitrag geht nirgends mehr hin',
      long: 'Ein sehr langer Text kommt ganz und in der richtigen Reihenfolge an',
      order: 'Kommt ein Beitrag verspätet, steht er trotzdem an seiner Stelle',
    },
  },
  timeoutMs: 30_000,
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
    const written = (text: string, more: Partial<SpaceChatMessage> = {}): Promise<SpaceChatMessage> => signSpaceChatMessage({
      id: crypto.randomUUID(), channelId: chat, authorId: author, authorName: 'Testlauf' as SpaceChatMessage['authorName'], text, timestamp: new Date().toISOString(), type: 'text', ...more,
    }, { keyType: 'jwk', privateKeyJwk: keys.privateKeyJwk }, keys.publicKeyJwk);
    const come = (msg: SpaceChatMessage, from: string, body = extractPayload(msg)) =>
      receiveHouseChat({ spaceId: HOUSE, post: stripPlaintextContent(msg), body }, from);
    const bytesOf = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 65_536) crypto.getRandomValues(b.subarray(i, i + 65_536)); return b; };
    const refOf = (msg: SpaceChatMessage) => ({ spaceId: HOUSE, channelId: chat, id: msg.id, author });
    const headOf = ({ id, part, ref, packet, blob }: Omit<HouseFile, 'may' | 'toNest'>): HouseFileHead =>
      ({ _t: 'house_file_start', chunkId: id, part, ref, ...(packet ? { packet } : {}), size: blob.size, totalChunks: 1 });
    /** A post in pieces, as the author's device cuts it. */
    const piecesOf = (msg: SpaceChatMessage) => {
      const file = postAsFile({ _t: 'house_chat', spaceId: HOUSE, post: stripPlaintextContent(msg), body: extractPayload(msg) }, refOf(msg), 160_000, () => true);
      return { file, head: headOf(file) };
    };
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
      await ctx.step('key', async () => {
        const signalBundle = { publicKeyJwk: keys.publicKeyJwk, bundle: {} } as SpaceMemberBundle;
        saveSpaces(loadSpaces().map((h) => (h.id !== HOUSE ? h
          : { ...h, members: h.members.map((m) => (m.deviceId === author || m.deviceId === other ? { ...m, signalBundle } : m)) })));
        is('vorher unbekannt', getLearnedIdentityKey(author), null);
        is('ein fremder Schlüssel', await learnKeyFromRoster(other), null);
        is('der eigene, zum Versiegeln nachgeschlagen', (await lookupRecipientPublicKey(author)).public_key_jwk.x, keys.publicKeyJwk.x);
        is('der eigene', (await learnKeyFromRoster(author))?.x, keys.publicKeyJwk.x);
        is('danach bekannt', getLearnedIdentityKey(author)?.x, keys.publicKeyJwk.x);
      });
      await ctx.step('media', async () => {
        const dataUrl = (mime: string, n: number) => `data:${mime};base64,${bytesToBase64(bytesOf(n))}`;
        const posts: Array<[string, HouseFile['part'], SpaceChatMessage]> = [
          ['das Bild', 'file', await written('', { type: 'image', fileName: 'Testlauf.png', fileMime: 'image/png', fileData: dataUrl('image/png', 300_001) })],
          ['die Sprachnachricht', 'file', await written('', { type: 'audio', fileName: 'voice.webm', fileMime: 'audio/webm;codecs=opus', fileData: dataUrl('audio/webm;codecs=opus', 200_002) })],
          // Loose bits in the last letters: cut and put together it would be another text than the signed one.
          ['das fremde Bild', 'packet', await written('Testlauf ä', { type: 'image', fileName: 'Testlauf.png', fileMime: 'image/png', fileData: dataUrl('image/png', 300_000).slice(0, -4) + 'AB==' })],
        ];
        for (const [what, part, msg] of posts) {
          const { file, head } = piecesOf(msg);
          is(`${what}: die Form`, file.part, part);
          is(`${what}: von einem anderen Mitglied`, admitHouseFile(head, other), 'never');
          is(`${what}: der Kopf`, admitHouseFile(head, author), 'take');
          const changed = new Uint8Array(await file.blob.arrayBuffer());
          changed[file.blob.size - 100] ^= 1;
          is(`${what}: verändert`, await finishHouseFile(head, new Blob([changed]), author, receiveHouseChat), 'never');
          is(`${what}: alle Stücke`, await finishHouseFile(head, file.blob, author, receiveHouseChat), 'filed');
          const stored = findSpaceChatMessage(chat, msg.id);
          const back = stored && await inlineMediaForWire(stored);
          is(`${what}: unverändert`, back?.fileData === msg.fileData && back?.text === msg.text, true);
          is(`${what}: ein zweites Mal`, admitHouseFile(head, author), 'done');
        }
      });
      await ctx.step('file', async () => {
        const blob = new Blob([bytesOf(400_000)], { type: 'application/zip' });
        const msg = await written('', { type: 'file', fileName: 'Testlauf.zip', fileMime: 'application/zip', fileHash: await fileFingerprint(blob), fileSize: blob.size });
        const head = headOf({ id: `${msg.id}|bytes`, part: 'bytes', ref: refOf(msg), blob });
        is('vor ihrem Beitrag', admitHouseFile(head, author), 'early');
        is('der Beitrag', await come(msg, author), 'filed');
        is('mit anderer Größe', admitHouseFile({ ...head, size: blob.size + 1 }, author), 'never');
        is('fremde Bytes', await finishHouseFile(head, new Blob([bytesOf(400_000)]), author, receiveHouseChat), 'never');
        is('die Bytes', await finishHouseFile(head, blob, author, receiveHouseChat), 'filed');
        is('sie liegen hier', (await getChatMediaBlob(findSpaceChatMessage(chat, msg.id)?.mediaId ?? ''))?.size, blob.size);
        is('ein zweites Mal', admitHouseFile(head, author), 'done');
        // The other direction: from the history the post goes without the bytes, and they behind it.
        const order = { spaceId: HOUSE, channelId: chat, id: msg.id, author };
        const post = await houseChatLoad({ ...order, kind: 'post' });
        is('der Beitrag hinaus', !!post && 'packet' in post && 'body' in post.packet && post.packet.body.fileHash, msg.fileHash);
        const bytes = await houseChatLoad({ ...order, kind: 'bytes' });
        is('die Bytes hinaus', !!bytes && 'file' in bytes && bytes.file.blob.size, blob.size);
      });
      await ctx.step('rights', async () => {
        const before = here();
        const { head } = piecesOf(await written('', { type: 'image', fileName: 'Testlauf.png', fileMime: 'image/png', fileData: `data:image/png;base64,${bytesToBase64(bytesOf(200_000))}` }));
        is('mit beiden Rechten', goes(other), true);
        is('an einen Gast', goes(guest), false);
        lay('guest');
        is('ohne Schreibrecht des Autors', goes(other), false);
        is('angekommen ohne Schreibrecht', await come(second, author), 'early');
        lay('admin', 'guest');
        is('angekommen ohne mein Leserecht', await come(second, author), 'early');
        is('ein großer Beitrag ohne mein Leserecht', admitHouseFile(head, author), 'early');
        is('der Verlauf', here() === before, true);
        lay();
        is('mit dem Recht zurück', await come(second, author), 'filed');
      });
      await ctx.step('heard', async () => {
        lay();
        const held = new Date(Date.now() - 120_000).toISOString();
        const told = new Date(Date.now() - 60_000).toISOString();
        const row = { ...loadSpaces().find((s) => s.id === HOUSE)!.channels!.find((c) => c.id === chat)!, lastMessageTime: held };
        const word = { ...row, lastMessageTime: told, lastMessageBy: author, heardAt: '9999-01-01T00:00:00.000Z' };
        forgetChannelRead([chat]);
        markChannelRead(chat, held);
        is('alles gelesen', channelHasUnseen(row), false);
        for (const [way, merged] of [['Verwalter', mergeSpaceChannels([row], [word])], ['Mitglied', mergeChannelActivityOnly([row], [word])]] as const) {
          is(`${way}: die Uhrzeit in der Liste`, merged[0].lastMessageTime, held);
          is(`${way}: wovon erzählt wird`, `${merged[0].heardAt} ${merged[0].heardBy}`, `${told} ${author}`);
          is(`${way}: der Punkt`, channelHasUnseen(merged[0]), true);
          lay('guest');
          is(`${way}: ohne Schreibrecht des Autors`, channelHasUnseen(merged[0]), false);
          lay();
        }
      });
      await ctx.step('block', async () => {
        const wait = (from: string) => ({ kind: 'post' as const, spaceId: HOUSE, channelId: chat, id: crypto.randomUUID(), author: from });
        const [mine, theirs] = [wait(me), wait(author)];
        const roomId = [me, author].sort().join(':');
        const waits = () => houseChatQueue.load(roomId).map((p) => p.id);
        try {
          for (const o of [mine, theirs]) houseChatQueue.add(roomId, o);
          is('beide warten', waits().length, 2);
          houseChatRefused(HOUSE);
          is('nach der Sperre', waits().join(), theirs.id);
          is('und nichts Neues geht', await postingBlocked(HOUSE), true);
        } finally {
          for (const o of [mine, theirs]) houseChatQueue.remove(roomId, o);
          forgetPostingBlock(HOUSE);
        }
      });
      await ctx.step('long', async () => {
        lay();
        is('ein kurzer Text bleibt ganz', splitPostText('Testlauf').length, 1);
        const now = Date.now();
        is('ungeteilt nimmt ihn niemand', await come(await written('x'.repeat(70_000)), author), 'never');
        const texts: Array<[string, string]> = [
          ['mit Absätzen', Array.from({ length: 1500 }, (_, i) => `Zeile ${i} mit „Wörtern“ und 👍🏽 dahinter.\n${i % 7 ? '' : '\n'}`).join('') + 'Ende'],
          ['ohne jede Lücke', '👨‍👩‍👧'.repeat(12_000)],
        ];
        for (const [n, [what, text]] of texts.entries()) {
          const pieces = splitPostText(text);
          is(`${what}: mehrere Stücke`, pieces.length > 1, true);
          is(`${what}: zusammen derselbe Text`, pieces.join('') === text, true);
          const posts: SpaceChatMessage[] = [];
          for (const [i, piece] of pieces.entries()) posts.push(await written(piece, { timestamp: new Date(now + n * 1000 + i).toISOString() }));
          const before = loadSpaceChatMessages(chat).length;
          // The last one first: it is the shortest and is often done before the others.
          for (const post of [...posts].reverse()) is(`${what}: ein Stück`, await come(post, author), 'filed');
          is(`${what}: der Verlauf`, loadSpaceChatMessages(chat).slice(before).map((m) => m.text).join('') === text, true);
        }
      });
      await ctx.step('order', async () => {
        const late = `ch-${HOUSE}-${crypto.randomUUID()}`;
        const now = Date.now();
        const put = async (text: string, by: string, ago: number) => {
          const msg = { id: crypto.randomUUID(), channelId: late, authorId: by, authorName: 'Testlauf' as SpaceChatMessage['authorName'], text, timestamp: new Date(now - ago).toISOString(), type: 'text' } as SpaceChatMessage;
          is(`„${text}“ liegt hier`, await saveSpaceChatMessage(late, msg), true);
        };
        const order = () => loadSpaceChatMessages(late).map((m) => m.text).join(' ');
        try {
          await put('drei', other, 10_000);
          await put('eins', author, 60_000);
          await put('zwei', author, 30_000);
          is('drei zuerst angekommen', order(), 'eins zwei drei');
          await put('voraus', other, -86_400_000);
          await put('vier', author, 5_000);
          is('nach einem Beitrag mit einer Uhr von morgen', order(), 'eins zwei drei voraus vier');
        } finally {
          await purgeChannelData(late);
        }
      });
    } finally {
      await purgeChannelData(chat);
      dropMadeUpHouse(HOUSE);
    }
  },
});
