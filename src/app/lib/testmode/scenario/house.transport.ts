import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { onHouseLineFrame, sendOnHouseLine } from '@/app/lib/house-line';
import { houseRoomsHeld, sendToHouseRoom } from '@/app/lib/house-rooms';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { memberHasDevice, type Space, type SpaceChannel } from '@/app/lib/spaces-domain';
import { buildDigest } from '@/app/lib/gossip';
import { requestSpaceSyncFromFounder } from '@/app/lib/spaces-api';
import { partners } from '@/app/lib/testmode/peer';
import { standingTesthaus, testhausDiag, testhausHas, testhausLine, houseLineAnswer } from '@/app/lib/testmode/scenario-shared';

/**
 * 5646 (card 6.73 „The house's way over its node"): the house's frames go
 * over the Testhaus' node line both ways, measured on every member of the
 * standing Testhaus (5794) against the real test node (5793) — no stand-in.
 * Each step sends one real frame of a house kind on this device's house line
 * and waits for the node's answer ON THAT LINE (`onHouseLineFrame`); the
 * server's way beside it does not count:
 *  - `line`: the line to the node stands open (as `house.testhaus` `line`);
 *  - `room` (5642a, room relay): `room_join` for a channel this device may
 *    read (`space-chat:<house>:<channel>`) → the node answers `joined`;
 *    skipped as joined when the app already sits in that room;
 *  - `node` (5645a, the node's own frames): a `space-chat-digest` that holds
 *    nothing (`buildDigest`, this house identity as asker) goes into that
 *    room → the node answers with its `node_backfill` frames, at least the
 *    closing `space-chat-backfill-end` to this device — a node frame that
 *    never passed our server; the posts it brings are counted, not opened;
 *  - `sync` (5643a/5644a, house sync + sync ask): the ask for the house
 *    state (`requestSpaceSyncFromFounder`, on the line) reaches the
 *    founder's lines through the node, edge-laptop answers with its sealed
 *    envelope, and the node hands it here as `space_sync_enc` for
 *    the Testhaus. The ask goes out again every 15 s, as the app's own return
 *    asks do (`RETURN_ASK_RETRY_MS`): a delivery reloads all devices within
 *    seconds, and an ask that reaches the founder's page as it closes is gone
 *    (7062). On the founder itself skipped: it is the side that answers.
 * The room is left again when this run joined it. Sender-key shares and MLS
 * commits ride the same two node paths (key share beside the sync ask in
 * house-keys-line.js; commits, file chunks and posts as room frames byte for
 * byte) and are held by their smokes, not sent here: a made-up key or commit
 * would land in the other members' houses. Figures: `backfill` (posts the
 * node handed back), `syncMs` (from the last ask to the answer), `syncAsks`
 * (asks until the answer came — more than 1 is a finding only when the founder
 * neither reloaded nor was off the server for another check, away.ts: its
 * `device.metrics` row then reads `ws.open` 0; a row's `at` is the run's start).
 */
const TRANSPORT_WAIT_MS = 20_000;

const TRANSPORT_SYNC_WAIT_MS = 60_000;

const TRANSPORT_SYNC_ASK_EVERY_MS = 15_000;

/** 5646: a channel of the Testhaus this device may read — the open ones („Vorraum") first. */
function transportChannel(house: Space, deviceId: string): SpaceChannel | null {
  const me = (house.members ?? []).find((m) => memberHasDevice(m, deviceId));
  const founder = house.founderId === deviceId;
  const readable = (house.channels ?? []).filter((c) => founder || c.public === true || (!!me && c.readRoles.includes(me.role)));
  return readable.find((c) => c.public === true) ?? readable[0] ?? null;
}

export default scenarioOf({
  id: 'house.transport',
  texts: {
    title: 'Hausdaten laufen über den Knoten des Testhauses',
    steps: {
      line: 'Die Leitung dieses Geräts zum Knoten steht',
      room: 'Der Knoten lässt das Gerät in einen Kanal des Testhauses',
      node: 'Der Knoten beantwortet die Nachfrage nach verpassten Beiträgen über die Leitung',
      sync: 'Der Hausstand vom Gründer kommt über den Knoten an',
    },
  },
  timeoutMs: 150_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const founder = ctx.role === TESTHAUS_FOUNDER_ROLE
      ? { deviceId: identity.deviceId }
      : (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
    const sp = founder ? standingTesthaus(founder.deviceId) : null;
    if (!sp || !testhausHas(sp.id, identity.deviceId)) {
      for (const step of ['line', 'room', 'node', 'sync']) ctx.skip(step, `not a member of ${TESTHAUS_FOUNDER_ROLE}'s Testhaus yet — house.testhaus takes it in`);
      return;
    }
    const asker = hausIdentity(sp.id)?.deviceId ?? identity.deviceId;
    await ctx.step('line', () => testhausLine(sp.id, ctx.signal));
    const channel = transportChannel(sp, identity.deviceId);
    if (!channel) throw new Error('im Testhaus steht kein Kanal, den dieses Gerät lesen darf');
    const room = `space-chat:${sp.id}:${channel.id}`;
    const held = houseRoomsHeld().includes(room);
    let joinedHere = false;
    let backfill = 0;
    let syncMs = 0;
    let syncAsks = 0;
    try {
      await ctx.step('room', async () => {
        if (held) return;
        const answer = await houseLineAnswer(sp.id,
          (f) => f.room === room && (f.type === 'joined' || f.type === 'join_rejected'),
          () => sendOnHouseLine(sp.id, { type: 'room_join', room }), TRANSPORT_WAIT_MS, ctx.signal, 'die Antwort auf den Raumeintritt');
        if (answer.type === 'join_rejected') throw new Error(`der Knoten ließ dieses Gerät nicht in „${channel.name}" (${String(answer.reason ?? '?')})`);
        joinedHere = true;
        testhausDiag('transport-room', sp.id);
      });
      await ctx.step('node', async () => {
        const digest = buildDigest(channel.id, [], asker, { held: [], wantFrom: null });
        const off = onHouseLineFrame((s, f) => {
          if (s === sp.id && f.room === room && f.type === 'space-chat-backfill' && f.targetId === asker) backfill += Array.isArray(f.messages) ? f.messages.length : 0;
        });
        try {
          await houseLineAnswer(sp.id,
            (f) => f.room === room && f.type === 'space-chat-backfill-end' && f.targetId === asker,
            () => sendToHouseRoom(sp.id, room, JSON.stringify({ type: 'space-chat-digest', ...digest })), TRANSPORT_WAIT_MS, ctx.signal, 'die Antwort des Knotens auf die Nachfrage');
        } finally {
          off();
        }
        testhausDiag(`transport-node:${backfill}`, sp.id);
      });
      if (ctx.role === TESTHAUS_FOUNDER_ROLE) {
        ctx.skip('sync', 'the founder answers this ask on the members’ runs');
      } else {
        await ctx.step('sync', async () => {
          let askedAt = 0;
          const ask = () => { askedAt = Date.now(); syncAsks++; void requestSpaceSyncFromFounder(sp.id, sp.founderId); };
          const again = setInterval(ask, TRANSPORT_SYNC_ASK_EVERY_MS);
          try {
            await houseLineAnswer(sp.id,
              (f) => f.type === 'space_sync_enc' && f.space_id === sp.id,
              ask, TRANSPORT_SYNC_WAIT_MS, ctx.signal, 'der Hausstand vom Gründer');
          } finally {
            clearInterval(again);
          }
          syncMs = Date.now() - askedAt;
          testhausDiag('transport-sync', sp.id);
        });
      }
    } finally {
      if (joinedHere && !houseRoomsHeld().includes(room)) sendOnHouseLine(sp.id, { type: 'room_leave', room });
    }
    ctx.figures?.({ backfill, syncMs, syncAsks });
  },
});
