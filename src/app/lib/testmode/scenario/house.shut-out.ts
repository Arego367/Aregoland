import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { deriveDeviceIdFromJwk } from '@/app/auth/device-id';
import { exportKeyPairAsJWK, generateIdentityKeyPair } from '@/app/auth/crypto';
import { loadIdentity } from '@/app/auth/identity';
import { addAbsencePending } from '@/app/lib/absence-pending';
import { addBookingPending } from '@/app/lib/booking-pending';
import { dropHouseOrdersOfSpace } from '@/app/lib/circle-pot';
import { whenCards } from '@/app/lib/core/app-core';
import type { DeliveryTarget } from '@/app/lib/delivery-pipeline';
import { adoptIdentityOrders, loadOrdersOfFamily, targetDevice, targetOfRoom } from '@/app/lib/delivery-queue';
import { houseChatQueue, receiveHouseChat, stands } from '@/app/lib/house-chat-post';
import { HOUSE_DOORS_KNOWN, houseClosed, houseResend, houseWire, layHouseClosed } from '@/app/lib/house-closed';
import { housePointsQueue } from '@/app/lib/house-points';
import { addRoomTaskPending } from '@/app/lib/room-task-pending';
import { extractPayload, findSpaceChatMessage, signSpaceChatMessage, stripPlaintextContent, type SpaceChatMessage } from '@/app/lib/space-chats';
import { purgeChannelData } from '@/app/lib/space-purge';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';

/**
 * 7197x (card 6 6.71): a house ban leaves the person in the member list, and
 * what goes from device to device passes neither the server's nor the node's
 * door. The server's answer is laid here by hand, naming ONE of the two devices
 * of the banned member:
 *  - `ends`: a post, a task, a booking, an absence and points that wait for
 *    each of their devices end; the same for another member stay;
 *  - `marked`: the same for orders of a house held under a further identity,
 *    whose targets read `<device>@<identity>` (7197ao);
 *  - `sends`: the delivery door's wire sends to the other member alone and takes
 *    the parked order of the banned one back;
 *  - `unknown`: the server does not know the made-up house, so nothing goes
 *    out and nothing is taken back — no answer is not „open". The question is
 *    asked again by itself, and with an answer what waited goes on;
 *  - `takes`: a post the banned member's device brings is refused for good, and
 *    when this device is shut out itself, it takes nothing either;
 *  - `lifted`: with an empty answer everything goes again.
 * A made-up house and members; nothing leaves the device but the one question.
 */
const HOUSE = 'testlauf-haus-sperre';

export default scenarioOf({
  id: 'house.shut-out',
  texts: {
    title: 'Wer aus dem Haus gesperrt ist, bekommt auch auf direktem Weg nichts mehr',
    steps: {
      ends: 'Was auf den Gesperrten wartet, endet, bei den anderen bleibt es',
      marked: 'Das gilt auch in einem Haus, in dem ich mit einem eigenen Profil bin',
      sends: 'Neues geht nur noch an die anderen',
      unknown: 'Ohne Auskunft des Servers geht nichts hinaus und nichts verloren',
      takes: 'Ein Beitrag des Gesperrten kommt nicht mehr herein',
      lifted: 'Nach dem Aufheben geht alles wieder',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity()?.deviceId;
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const person = async () => {
      const keys = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { keys, id: await deriveDeviceIdFromJwk(keys.publicKeyJwk) };
    };
    const [banned, second, other] = await Promise.all([person(), person(), person()]);
    const chat = `ch-${HOUSE}-${crypto.randomUUID()}`;
    const roomOf = (id: string) => [me, id].sort().join(':');
    const everyone = [banned.id, second.id, other.id];
    // The app asks a house it just got for its points by itself, at any moment of this run: not one of ours.
    const ours = () => loadOrdersOfFamily('house').filter((o) => (o.order as { item?: { id?: unknown } } | undefined)?.item?.id !== `ask:${HOUSE}`);
    const waiting = (id: string) => ours().filter((o) => o.target === targetOfRoom(roomOf(id))).length;
    const counts = () => everyone.map(waiting).join(' ');
    const is = (what: string, got: unknown, want: unknown) => { if (got !== want) throw new Error(`${what}: ${String(got)} statt ${String(want)}`); };
    const lay = () => {
      const id = crypto.randomUUID();
      for (const to of everyone) {
        const room = roomOf(to);
        houseChatQueue.add(room, { kind: 'post', spaceId: HOUSE, channelId: chat, id, author: me });
        housePointsQueue.add(room, { kind: 'ask', spaceId: HOUSE, id, item: {} } as never);
        addRoomTaskPending(room, { kind: 'room_task_remove', spaceId: HOUSE, taskId: id, msg: { _t: 'room_task_remove', spaceId: HOUSE, taskId: id, removedAt: new Date().toISOString() } } as never);
        addBookingPending(room, { kind: 'request_sync', spaceId: HOUSE, requesterId: me } as never);
        addAbsencePending(room, { kind: 'request_sync', spaceId: HOUSE, requesterId: me } as never);
      }
    };
    /** Through the door's wire: who was sent to, whose order was taken back. */
    const door = async () => {
      const sent: string[] = [];
      const back: string[] = [];
      const wire = houseWire(HOUSE, {
        send: async (t: { deviceId: string }, _ack: null) => { sent.push(t.deviceId); return true; },
        unpark: (t: { deviceId: string }, _ack: null) => { back.push(t.deviceId); },
      });
      for (const deviceId of everyone) await wire.send({ deviceId, roomId: roomOf(deviceId) } as DeliveryTarget, null);
      const names = (ids: string[]) => ids.map((id) => (id === banned.id ? 'gesperrt' : id === second.id ? 'zweitgerät' : 'andere')).join(' ');
      return `an: ${names(sent)} | zurück: ${names(back)}`;
    };
    const post = async (from: typeof banned) => {
      const msg: SpaceChatMessage = await signSpaceChatMessage({
        id: crypto.randomUUID(), channelId: chat, authorId: from.id, authorName: 'Testlauf' as SpaceChatMessage['authorName'], text: 'Testlauf', timestamp: new Date().toISOString(), type: 'text',
      }, { keyType: 'jwk', privateKeyJwk: from.keys.privateKeyJwk }, from.keys.publicKeyJwk);
      const verdict = await receiveHouseChat({ spaceId: HOUSE, post: stripPlaintextContent(msg), body: extractPayload(msg) }, from.id);
      return `${verdict} ${findSpaceChatMessage(chat, msg.id) ? 'steht hier' : 'steht nicht hier'}`;
    };
    try {
      dropHouseOrdersOfSpace(HOUSE);
      layMadeUpHouse({
        id: HOUSE, me, role: 'admin',
        others: [{ deviceId: banned.id, devices: [second.id], role: 'admin' }, { deviceId: other.id, role: 'admin' }],
        channels: [{ id: chat, readRoles: ['founder', 'admin'], writeRoles: ['founder', 'admin'] }],
      });
      await layHouseClosed(HOUSE, []);
      lay();
      await ctx.step('ends', async () => {
        is('es warten (gesperrt, Zweitgerät, andere)', counts(), '5 5 5');
        await layHouseClosed(HOUSE, [banned.id]);
        is('nach der Sperre', counts(), '0 0 5');
      });
      await ctx.step('marked', async () => {
        await layHouseClosed(HOUSE, []);
        lay();
        const profile = (await person()).id;
        const of = (id: string) => ours().filter((o) => o.target === `${id}@${profile}`).length;
        const all = ours().filter((o) => everyone.includes(targetDevice(o.target)));
        if (!adoptIdentityOrders(all as unknown as Record<string, unknown>[], profile)) throw new Error('die Aufträge des Profils ließen sich nicht ablegen');
        const before = of(other.id);
        is('beim Gesperrten wartet etwas', of(banned.id) > 0 && of(second.id) > 0 && before > 0, true);
        await layHouseClosed(HOUSE, [banned.id]);
        is('nach der Sperre (gesperrt, Zweitgerät, andere)', [banned.id, second.id, other.id].map(of).join(' '), `0 0 ${before}`);
        is('gefragt mit der Kennung des Profils', `${await houseClosed(HOUSE, `${second.id}@${profile}`)} ${await houseClosed(HOUSE, `${other.id}@${profile}`)}`, 'true false');
        const ref = { spaceId: HOUSE, channelId: chat, id: crypto.randomUUID(), author: me };
        is('ein Beitrag an ein Mitglied darf weiter hinaus', stands(`${other.id}@${profile}`, ref), true);
        dropHouseOrdersOfSpace(HOUSE);
        lay();
        await layHouseClosed(HOUSE, [banned.id]);
      });
      await ctx.step('sends', async () => {
        is('die Zustell-Tür', await door(), 'an: andere | zurück: gesperrt zweitgerät');
        let ended = false;
        is('ein neuer Versuch aus der Warteschlange', await houseResend(HOUSE, roomOf(second.id), () => { ended = true; }, async () => true), 'skip');
        is('er endet', ended, true);
      });
      await ctx.step('unknown', async () => {
        await layHouseClosed(HOUSE, null);
        is('die Auskunft über ein erfundenes Haus', await houseClosed(HOUSE, other.id), null);
        is('die Zustell-Tür', await door(), 'an:  | zurück: ');
        is('es wartet weiter', counts(), '0 0 5');
        const known = new Promise<boolean>((done) => {
          const heard = (e: Event) => { if ((e as CustomEvent<{ space_id: string }>).detail.space_id === HOUSE) end(true); };
          const end = (yes: boolean) => { clearTimeout(timer); window.removeEventListener(HOUSE_DOORS_KNOWN, heard); done(yes); };
          const timer = setTimeout(() => end(false), 12_000);
          window.addEventListener(HOUSE_DOORS_KNOWN, heard);
        });
        await layHouseClosed(HOUSE, [banned.id]);
        is('kommt die Auskunft doch noch, geht das Wartende von selbst weiter', await known, true);
      });
      await ctx.step('takes', async () => {
        await layHouseClosed(HOUSE, [banned.id]);
        is('vom Gesperrten', await post(banned), 'never steht nicht hier');
        is('von seinem Zweitgerät', await post(second), 'never steht nicht hier');
        is('von einem anderen', await post(other), 'filed steht hier');
        await layHouseClosed(HOUSE, [me]);
        is('bin ich selbst gesperrt', await post(other), 'never steht nicht hier');
        is('und was von mir wartet, endet', counts(), '0 0 0');
      });
      await ctx.step('lifted', async () => {
        await layHouseClosed(HOUSE, []);
        is('die Zustell-Tür', await door(), 'an: gesperrt zweitgerät andere | zurück: ');
        is('ein Beitrag von ihm', await post(banned), 'filed steht hier');
      });
    } finally {
      dropHouseOrdersOfSpace(HOUSE);
      await layHouseClosed(HOUSE, null);
      await purgeChannelData(chat);
      dropMadeUpHouse(HOUSE);
    }
  },
});
