import { apiUrl } from '@/app/lib/server-base';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { EMPTY_CALL_QUESTIONS, type CallQuestionsView } from '@/app/lib/call-questions';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { SpaceCallManager } from '@/app/lib/space-call-manager';
import { houseCallE2EE } from '@/app/lib/testmode/house-call-e2ee';
import { onHouseLineFrame, sendOnHouseLine } from '@/app/lib/house-line';
import { houseCallCount, houseRelayFor, onHouseCallFrame } from '@/app/lib/house-call-line';
import { spaceAdmissionTicket } from '@/app/lib/space-admission';
import { type DrawnPicture } from '@/app/lib/testmode/drawn-picture';
import { drawnCameraOn, NODE_CALL_FREE_WAIT_MS, NODE_CALL_JOIN_SCENARIO, NODE_CALL_LEAVE_SCENARIO, NODE_CALL_MIC_SCENARIO, NODE_CALL_PICTURE_SCENARIO, NODE_CALL_SFU_SCENARIO, NODE_CALL_SIGNAL_WAIT_MS, NODE_CALL_THIRD_SCENARIO } from '@/app/lib/testmode/node-call-partner';
import { chosenEnds, countPictures, countSound, notOnNode, PICTURES_ENOUGH, relayHosts, soundOverRelay } from '@/app/lib/testmode/node-call-media';
import { getLineProof } from '@/app/auth/ownership-proof';
import { hausIdentity, hausSessionToken } from '@/app/lib/identities/haus-identity';
import { type Space } from '@/app/lib/spaces-domain';
import { CHAT_EVENTS, hasReceipt, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { pollFor, partnerSaid, standingTesthaus, testhausDiag, testhausHas, testhausLine, houseLineAnswer, HOUSE_CALL_WAIT_MS } from '@/app/lib/testmode/scenario-shared';

/**
 * 5661 (card 6.25/6.73 „A house call over the house's node", P242): the
 * founder of the standing Testhaus (5794, edge-laptop) holds a house call
 * in it and reads, ON THE HOUSE LINE to the real test node (5793), that the
 * node carries the call — since 5530ac it has no other way:
 *  - `line`: the line to the node stands open (as `house.testhaus` `line`);
 *  - `free`: the microphone is free (as `house.call`);
 *  - `join` (5658a): the call is joined as on the house screen
 *    (`SpaceCallManager`); the node answers the join over the line with
 *    `space_call_joined` for this house — the node seats the device;
 *  - `relay` (5660a/5764a): the call's relay is the house's own — the node's
 *    TURN (`node`) or none at all (`none`, the node has no relay) — and never
 *    ours;
 *  - `turn` (5661d): this device's microphone goes from one line to another,
 *    both allowed only the node's relay — it arrives, and both ends of the
 *    chosen pair are relay addresses on the node's own machine;
 *  - `question` (5659a, P242): a question asked in the call comes back over
 *    the line as the node's `space_call_qa_question` under the id the asker
 *    gave it — the nonce of its sealed text, the same id under which this
 *    device's own question view (the asker's) holds it;
 *  - `member` (5661c): an adult member of the Testhaus (another each hour,
 *    `nodeCallMembers`) is asked in by text and joins on its own call engine
 *    (node-call-partner.ts); its receipt says the node seated it and handed
 *    it this device's sdp and ice;
 *  - `own-only` (5530ac): while the node counts both, our server holds no call
 *    of this house — nobody asked it for one;
 *  - `signals` (5657a): the node hands this device the member's
 *    `space_call_sdp` and `space_call_ice` on the house line;
 *  - `third` (6784): a second adult member joins as the third person without
 *    a call cap ticket — the node refuses it (cap 2, fail-closed), and the
 *    call here goes on with two;
 *  - `third-ticket` (6784): the same member joins anew, now with its ticket,
 *    and the node seats it as the third;
 *  - `member-left`: the member hangs up on the founder's text and the node
 *    says so here (`space_call_participant_left` for that member);
 *  - `leave`: hung up, the call is idle and holds no microphone.
 *  - `sfu` (5661d): the call once more, moving to the node's SFU above one
 *    participant (`setSfuAbove`) instead of six — founder and the same member
 *    walk the app's own way there (the node's token, LiveKit, the frame keys);
 *    this device's first try is lost on purpose (7089) and the next one gets there;
 *    the member's receipt says the founder's sound reached it;
 *  - `sfu-node` (5530aa): asked on the house line alone, the node gives this
 *    device a token for its own SFU and counts both devices in the call —
 *    neither needs our server;
 *  - `guest-node` (5530du): asked on the house line, the node keeps a seat in the
 *    call for a made-up guest device and none for a member; skipped on a node
 *    that does not answer (an older program).
 *  - `sfu-sound`: the member's sound arrives here from the node's own machine
 *    and decodes — the call's keys fit, the SFU only passed sealed frames on;
 *  - `sfu-picture` (6802): both turn a drawn camera on in that call; the
 *    member's receipt says it decoded this device's pictures and its own
 *    camera sends (7089), and the member's are decoded here;
 *  - `sfu-mute` (6873): the member's microphone, on since the move (6831: off
 *    before it and still off after it, then switched on), muted by this device as
 *    the moderator — the SFU holds it muted — and on again by the member's own
 *    switch: the SFU passes it on again.
 * Figures: `nodeFrames` (the node's call and question frames on the line),
 * `signals` (the member's sdp + ice from the node), `relay` (1 = node, 0 =
 * none), `turnPackets` and `sfuPackets` (sound that arrived over each),
 * `sfuPictures` (pictures decoded here), `member<Role>` = 1 (who was asked in).
 */
const NODE_CALL_QUESTION_TEXT = 'Prüf-Frage über den Knoten';

const NODE_CALL_WAIT_MS = 30_000;

const idHexOf = (id: unknown): string => String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();

/**
 * 5661c: the member asked into the call — an adult partner in the Testhaus'
 * roster (the children's call caps are their own points), a different one
 * each hour so every member's way to the node gets its turn.
 */
async function nodeCallMembers(sp: Space): Promise<{ role: string; deviceId: string }[]> {
  const adults = (await partners())
    .filter((p) => p.role !== 'kind' && p.role !== 'kind2' && testhausHas(sp.id, p.deviceId))
    .sort((a, b) => a.role.localeCompare(b.role));
  // 6784: the first is the member, the second the third person.
  const from = Math.floor(Date.now() / 3_600_000) % Math.max(1, adults.length);
  return [...adults.slice(from), ...adults.slice(0, from)].slice(0, 2);
}

export default scenarioOf({
  id: 'house.node-call',
  texts: {
    title: 'Ein Haus-Anruf im Testhaus läuft über seinen Knoten',
    steps: {
      line: 'Die Leitung dieses Geräts zum Knoten steht',
      free: 'Das Mikrofon ist frei',
      join: 'Der Knoten setzt das Gerät in den Anruf',
      relay: 'Der Anruf nimmt das Relais des Hauses, nie unseres',
      turn: 'Der Ton kommt über das Relais des Knotens an',
      question: 'Eine Frage steht beim Knoten unter der Nummer des Fragenden',
      member: 'Ein zweites Mitglied kommt über den Knoten in den Anruf',
      signals: 'Der Knoten reicht die Verbindungsdaten des Mitglieds weiter',
      'own-only': 'Unser Server weiß von diesem Anruf nichts',
      third: 'Eine dritte Person ohne Deckel-Schein lässt der Knoten nicht in den Anruf',
      'third-ticket': 'Mit Deckel-Schein setzt der Knoten sie als dritte Person in den Anruf',
      'member-left': 'Der Knoten meldet, dass das Mitglied aufgelegt hat',
      leave: 'Nach dem Auflegen ist das Mikrofon frei',
      sfu: 'Beide Geräte gehen im Anruf auf den Video-Server des Knotens',
      'sfu-node': 'Der Knoten gibt den Zugang zu seinem Video-Server auch ohne unseren Server',
      'guest-node': 'Der Knoten hält für einen Gast einen Platz im Anruf frei, für ein Mitglied nicht',
      'sfu-sound': 'Der Ton des Mitglieds kommt über den Video-Server des Knotens an',
      'sfu-picture': 'Beide sehen die Kamera des anderen über den Video-Server des Knotens',
      'sfu-mute': 'Stummgeschaltet und selbst wieder eingeschaltet: der Video-Server gibt den Ton wieder weiter',
    },
  },
  timeoutMs: 2_400_000,
  async run(ctx) {
    const steps = ['line', 'free', 'join', 'relay', 'turn', 'question', 'member', 'signals', 'own-only', 'third', 'third-ticket', 'member-left', 'leave', 'sfu', 'sfu-node', 'guest-node', 'sfu-sound', 'sfu-picture', 'sfu-mute'];
    if (ctx.role !== TESTHAUS_FOUNDER_ROLE) {
      for (const step of steps) ctx.skip(step, `the Testhaus' founder ${TESTHAUS_FOUNDER_ROLE} holds this call`);
      return;
    }
    const { identity, calls } = getTestBridge();
    const sp = standingTesthaus(identity.deviceId);
    if (!sp) {
      for (const step of steps) ctx.skip(step, 'no Testhaus on this device yet — house.testhaus founds it');
      return;
    }
    let nodeFrames = 0;
    let signals = 0;
    let relayVia: 'node' | 'none' | null = null;
    let nodeRelay: RTCIceServer[] = [];
    let turnPackets = 0;
    let sfuPackets = 0;
    let sfuPictures = 0;
    let memberFigure: Record<string, number> = {};
    const countOff = onHouseLineFrame((s, f) => {
      if (s === sp.id && typeof f.type === 'string' && f.type.startsWith('space_call_')) nodeFrames++;
    });
    let mgr: SpaceCallManager | null = null;
    let sfuCall: SpaceCallManager | null = null;
    try {
      await ctx.step('line', () => testhausLine(sp.id, ctx.signal));
      await ctx.step('free', async () => {
        const giveUp = Date.now() + HOUSE_CALL_WAIT_MS;
        while (servingPartnerCall() || calls.inCall() || pageHidden()) {
          if (Date.now() >= giveUp || ctx.signal.aborted) {
            throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein Partner-Anruf läuft'})`);
          }
          await new Promise((r) => setTimeout(r, 2000));
        }
        setOwnCall('calling', null);
      });
      const errors: string[] = [];
      let view: CallQuestionsView = EMPTY_CALL_QUESTIONS;
      mgr = new SpaceCallManager({
        onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
        onError: (e) => { errors.push(e.code); },
        onModeratorsChange: () => {},
        onKicked: () => { errors.push('kicked'); }, onMutedByModerator: () => {}, onScreenShareChange: () => {},
        onQuestionsChange: (v) => { view = v; },
      });
      const m = mgr;
      await ctx.step('join', async () => {
        if (hausIdentity(sp.id)?.deviceId !== identity.deviceId) throw new Error('die Hausleitung des Testhauses spricht hier nicht als dieses Gerät — der Knoten setzt es nicht in den Anruf');
        await houseLineAnswer(sp.id,
          (f) => f.type === 'space_call_joined' && f.spaceId === sp.id,
          () => {
            void m.join(sp.id, identity.deviceId, 'audio', houseCallE2EE(sp.id, identity.deviceId),
              (ws: WebSocket) => getLineProof(ws, identity, 'auth').catch(() => null) as Promise<Record<string, unknown> | null>);
          }, NODE_CALL_WAIT_MS, ctx.signal, 'die Zusage des Knotens für den Anruf');
        const up = await pollFor(async () => m.getState() === 'active' || errors.length > 0, NODE_CALL_WAIT_MS, ctx.signal);
        if (errors.length) throw new Error(`der Haus-Anruf meldete ${errors.join(', ')}`);
        if (!up || m.getState() !== 'active') throw new Error(`der Haus-Anruf kam nicht zustande (Zustand ${m.getState()})`);
        testhausDiag('node-call-joined', sp.id);
      });
      await ctx.step('relay', async () => {
        const relay = await houseRelayFor(sp.id);
        relayVia = relay.via;
        nodeRelay = relay.iceServers;
        testhausDiag(`node-call-relay-${relay.via}`, sp.id);
      });
      const nodeHosts = relayHosts(nodeRelay);
      if (relayVia !== 'node') ctx.skip('turn', 'the node offers no relay');
      else await ctx.step('turn', async () => {
        const mic = m.getLocalStream()?.getAudioTracks()[0];
        if (!mic) throw new Error('der Anruf hält kein Mikrofon');
        const got = await soundOverRelay(nodeRelay, mic, NODE_CALL_WAIT_MS, ctx.signal);
        turnPackets = got.packets;
        if (!got.ends || got.packets < 20) throw new Error(`über das Relais des Knotens kamen ${got.packets} Ton-Pakete an (Leitung ${got.ice}, ${NODE_CALL_WAIT_MS / 1000} s gewartet)`);
        for (const end of [got.ends.local, got.ends.remote]) {
          if (end.type !== 'relay' && end.type !== 'prflx') throw new Error(`die Leitung lief über „${end.type}“ statt über das Relais`);
          if (end.address && !nodeHosts.includes(end.address)) throw new Error('die Leitung lief über ein Relais, das nicht der Knoten ist');
        }
        testhausDiag(`node-call-turn:${got.packets}`, sp.id);
      });
      await ctx.step('question', async () => {
        const qs = m.getQuestions();
        if (!qs) throw new Error('der Anruf hat keine Fragen (kein Schlüssel)');
        let asked: string | null = null;
        const nodeIds: string[] = [];
        let nodeKey: string | null = null;
        const off = onHouseLineFrame((s, f) => {
          if (s !== sp.id || f.spaceId !== sp.id) return;
          if (f.type === 'space_call_qa_meta' && typeof f.keyId === 'string') nodeKey = f.keyId;
          if (f.type !== 'space_call_qa_question') return;
          const q = f.question as { id?: unknown } | undefined;
          if (typeof q?.id === 'string') nodeIds.push(q.id);
        });
        // 5661j: a red names where the question stopped — the node's answer to
        // the key claim, the node's echo, the own view.
        const where = async (): Promise<string> => {
          const own = view.questions.filter((q) => q.mine);
          return `Knoten zählt ${await houseCallCount(sp.id) ?? '?'} im Anruf, Schlüssel ${nodeKey ?? 'nicht bestätigt'}, ${nodeIds.length} Fragen zurück; eigene Liste: ${view.questions.length} Fragen, ${own.length} eigene, ${own.filter((q) => q.text !== null).length} lesbar${view.refused ? `, abgelehnt: ${view.refused}` : ''}`;
        };
        try {
          if (!await qs.ask(NODE_CALL_QUESTION_TEXT, false)) throw new Error(`die Frage ging nicht hinaus (${view.refused ?? 'keine Leitung'})`);
          const ok = await pollFor(async () => {
            asked = view.questions.find((q) => q.mine && q.text === NODE_CALL_QUESTION_TEXT)?.id ?? null;
            return !!asked && nodeIds.includes(asked);
          }, NODE_CALL_WAIT_MS, ctx.signal);
          if (!ok) {
            if (!asked) throw new Error(`die eigene Frage steht nicht in der Fragenliste des Anrufs (${NODE_CALL_WAIT_MS / 1000} s gewartet; ${await where()})`);
            throw new Error(nodeIds.length
              ? `der Knoten nennt die Frage ${nodeIds.join(', ')} statt ${asked}`
              : `die Frage ${asked} kam nicht über die Leitung des Knotens zurück (${NODE_CALL_WAIT_MS / 1000} s gewartet)`);
          }
        } finally {
          off();
        }
        testhausDiag('node-call-question', sp.id);
      });
      // 5661c: a second member in the call — the node carries the call's signals
      // both ways and the member's leave (node-call-partner.ts).
      const [member = null, thirdMember = null] = await nodeCallMembers(sp);
      // Letters and digits only: the door drops any other figure name.
      if (member) memberFigure = { [`member${member.role.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join('')}`]: 1 };
      if (!member) {
        for (const step of ['member', 'signals', 'own-only', 'third', 'third-ticket', 'member-left']) ctx.skip(step, 'no adult member of the Testhaus among the partners');
      } else {
        let sdp = 0;
        let ice = 0;
        const signalsOff = onHouseCallFrame(sp.id, identity.deviceId, (f) => {
          if (idHexOf(f.fromId) !== idHexOf(member.deviceId)) return;
          if (f.type === 'space_call_sdp') sdp++;
          if (f.type === 'space_call_ice') ice++;
        });
        let memberIn = false;
        try {
          await ctx.step('member', async () => {
            const nonce = newNonce();
            await sendText(member.deviceId, testText(NODE_CALL_JOIN_SCENARIO, nonce));
            await waitFor(() => hasReceipt(member.deviceId, nonce) || partnerSaid(member.deviceId, nonce) !== null,
              CHAT_EVENTS, NODE_CALL_FREE_WAIT_MS + 2 * NODE_CALL_SIGNAL_WAIT_MS + 30_000, ctx.signal, `${member.role} kam nicht in den Anruf`);
            const said = partnerSaid(member.deviceId, nonce);
            if (said !== null) throw new Error(`${member.role}: ${said}`);
            memberIn = true;
          });
          await ctx.step('signals', async () => {
            const ok = await pollFor(async () => sdp > 0 && ice > 0, NODE_CALL_WAIT_MS, ctx.signal);
            if (!ok) throw new Error(`über den Knoten kamen von ${member.role} ${sdp} SDP und ${ice} ICE (${NODE_CALL_WAIT_MS / 1000} s gewartet)`);
            testhausDiag(`node-call-signals:${sdp}/${ice}`, sp.id);
          });
          await ctx.step('own-only', async () => {
            const there = await houseCallCount(sp.id);
            if (there === null || there < 2) throw new Error(`der Knoten zählt ${there ?? 'nichts'} im Anruf, es sind zwei Geräte`);
            const token = hausSessionToken(sp.id);
            if (!token) throw new Error('keine Anmeldung, mit der sich unser Server fragen ließe');
            const res = await fetch(apiUrl(`/space-call/${encodeURIComponent(sp.id)}/info`), { headers: { 'x-session-token': token } });
            const said = res.ok ? (await res.json() as { participantCount?: unknown }).participantCount : 0;
            if (said !== 0) throw new Error(`unser Server zählt ${String(said)} im Haus-Anruf, er darf von ihm nichts wissen`);
          });
          if (!thirdMember) {
            for (const step of ['third', 'third-ticket']) ctx.skip(step, 'no second adult member of the Testhaus among the partners');
          } else {
            const comes = async (scenario: string, seats: boolean) => {
              const nonce = newNonce();
              await sendText(thirdMember.deviceId, testText(scenario, nonce));
              await waitFor(() => hasReceipt(thirdMember.deviceId, nonce) || partnerSaid(thirdMember.deviceId, nonce) !== null,
                CHAT_EVENTS, NODE_CALL_FREE_WAIT_MS + 2 * NODE_CALL_SIGNAL_WAIT_MS + 30_000, ctx.signal, `${thirdMember.role} kam nicht als dritte Person in den Anruf`);
              const said = partnerSaid(thirdMember.deviceId, nonce);
              if (said !== null) throw new Error(`${thirdMember.role}: ${said}`);
              if (!seats) {
                if (m.getState() !== 'active' || m.getParticipants().some((x) => idHexOf(x.deviceId) === idHexOf(thirdMember.deviceId))) throw new Error(`nach dem Nein des Knotens an ${thirdMember.role} stimmt der Anruf hier nicht (Zustand ${m.getState()})`);
                return;
              }
              const inCall = () => [member, thirdMember].filter((p) => m.getParticipants().some((x) => idHexOf(x.deviceId) === idHexOf(p.deviceId)));
              if (!await pollFor(async () => inCall().length === 2, NODE_CALL_WAIT_MS, ctx.signal)) {
                throw new Error(`hier stehen neben diesem Gerät nur ${inCall().map((p) => p.role).join(', ') || 'keine anderen'} im Anruf`);
              }
            };
            try {
              await ctx.step('third', () => comes(NODE_CALL_THIRD_SCENARIO, false));
              await ctx.step('third-ticket', () => comes(NODE_CALL_JOIN_SCENARIO, true));
            } finally {
              void sendText(thirdMember.deviceId, testText(NODE_CALL_LEAVE_SCENARIO, newNonce())).catch(() => {});
            }
          }
          await ctx.step('member-left', async () => {
            await houseLineAnswer(sp.id,
              (f) => f.type === 'space_call_participant_left' && f.spaceId === sp.id && idHexOf(f.deviceId) === idHexOf(member.deviceId),
              () => { void sendText(member.deviceId, testText(NODE_CALL_LEAVE_SCENARIO, newNonce())); }, NODE_CALL_WAIT_MS, ctx.signal, `das Auflegen von ${member.role}`);
            memberIn = false;
          });
        } finally {
          signalsOff();
          if (memberIn) void sendText(member.deviceId, testText(NODE_CALL_LEAVE_SCENARIO, newNonce())).catch(() => {});
          signals = sdp + ice;
        }
      }
      await ctx.step('leave', async () => {
        await m.leave();
        if (m.getState() !== 'idle') throw new Error(`nach dem Auflegen steht der Anruf auf „${m.getState()}"`);
        if (m.getLocalStream()) throw new Error('nach dem Auflegen hält der Anruf das Mikrofon noch');
      });
      if (!member) {
        for (const step of ['sfu', 'sfu-node', 'guest-node', 'sfu-sound', 'sfu-picture', 'sfu-mute']) ctx.skip(step, 'no adult member of the Testhaus among the partners');
      } else {
        const sfuErrors: string[] = [];
        sfuCall = new SpaceCallManager({
          onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
          onError: (e) => { sfuErrors.push(e.code); },
          onModeratorsChange: () => {},
          onKicked: () => { sfuErrors.push('kicked'); }, onMutedByModerator: () => {}, onScreenShareChange: () => {},
        });
        const c = sfuCall;
        c.setSfuAbove(1);
        c.loseNextSfuTry(); // 7089: one try that fails must not keep this device off the SFU
        const player = new Audio();
        player.muted = true;
        let camera: DrawnPicture | null = null;
        let asked = false;
        try {
          await ctx.step('sfu', async () => {
            void c.join(sp.id, identity.deviceId, 'audio', houseCallE2EE(sp.id, identity.deviceId),
              (ws: WebSocket) => getLineProof(ws, identity, 'auth').catch(() => null) as Promise<Record<string, unknown> | null>)
              .catch((e: unknown) => { sfuErrors.push(e instanceof Error ? e.message : String(e)); });
            await pollFor(async () => c.getState() === 'active' || sfuErrors.length > 0, NODE_CALL_WAIT_MS, ctx.signal);
            if (sfuErrors.length) throw new Error(`der Haus-Anruf meldete ${sfuErrors.join(', ')}`);
            if (c.getState() !== 'active') throw new Error(`der zweite Haus-Anruf kam nicht zustande (Zustand ${c.getState()})`);
            if (!c.sfuWay().available) throw new Error(c.sfuWay().error ?? 'der Knoten bietet dem Anruf keinen Video-Server an');
            // 6831: a test device's microphone starts off, and one that is off passes no sound over the SFU.
            if (!c.isMicEnabled()) c.toggleMic();
            const nonce = newNonce();
            asked = true;
            await sendText(member.deviceId, testText(NODE_CALL_SFU_SCENARIO, nonce));
            await waitFor(() => hasReceipt(member.deviceId, nonce) || partnerSaid(member.deviceId, nonce) !== null,
              CHAT_EVENTS, NODE_CALL_FREE_WAIT_MS + 2 * NODE_CALL_SIGNAL_WAIT_MS + 30_000, ctx.signal,
              `${member.role} kam nicht auf den Video-Server des Knotens (hier: ${c.getMode()}${c.sfuWay().error ? `, ${c.sfuWay().error}` : ''})`);
            const said = partnerSaid(member.deviceId, nonce);
            // 7089: the member hears nothing when this device never got there — so say where it stands.
            const here = c.sfuWay();
            if (said !== null) throw new Error(`${member.role}: ${said} · hier: ${here.mode}, ${here.tries} Versuche, ${here.failed} gescheitert${here.error ? `, zuletzt „${here.error}“` : ''}, Mikrofon ${c.isMicEnabled() ? 'an' : 'aus'}, dort ${c.sfuMicMuted() === null ? 'keins' : c.sfuMicMuted() ? 'stumm' : 'nicht stumm'}`);
            if (here.failed < 1) throw new Error('der verlorene erste Versuch zum Video-Server kam nicht vor');
            if (c.getMode() !== 'sfu') throw new Error(`der Anruf ging hier nicht auf den Video-Server des Knotens (${c.sfuWay().error ?? 'kein Wechsel'})`);
            testhausDiag('node-call-sfu', sp.id);
          });
          await ctx.step('sfu-node', async () => {
            const admission = await spaceAdmissionTicket(sp.id);
            if (!admission) throw new Error('unser Server gab keinen Zutritts-Schein für den Video-Server');
            const requestId = `probe-${newNonce()}`;
            let answer: { token?: unknown; url?: unknown; error?: unknown } | null = null;
            const off = onHouseLineFrame((space, frame) => {
              if (space === sp.id && frame.type === 'space_call_sfu_token' && frame.requestId === requestId) answer = { token: frame.token, url: frame.url, error: frame.error };
            });
            try {
              if (!sendOnHouseLine(sp.id, { type: 'space_call_sfu_token_request', spaceId: sp.id, requestId, admission })) {
                throw new Error('die Leitung zum Knoten nahm die Frage nach dem Video-Server nicht an');
              }
              await pollFor(async () => answer !== null, NODE_CALL_WAIT_MS, ctx.signal);
            } finally { off(); }
            const got = answer as { token?: unknown; url?: unknown; error?: unknown } | null;
            if (!got) throw new Error(`der Knoten antwortete auf die Frage nach dem Video-Server nicht (${NODE_CALL_WAIT_MS / 1000} s gewartet)`);
            if (!got.token || !got.url) throw new Error(`der Knoten gab keinen Zugang zu seinem Video-Server (${String(got.error ?? 'ohne Grund')})`);
            const count = await houseCallCount(sp.id);
            if (count === null || count < 2) throw new Error(`der Knoten zählt ${count ?? 'nichts'} im Anruf, es sind zwei Geräte`);
            testhausDiag('node-call-sfu-node', sp.id);
          });
          // 5530du: a made-up device: nobody rings, the seat goes with the call.
          const guestId = `AC-${[...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
          const guest = await c.admitGuest([guestId]);
          if ('refused' in guest && guest.refused === 'no_answer') ctx.skip('guest-node', 'the node does not answer an admission (a program older than 5530du?)');
          else await ctx.step('guest-node', async () => {
            if ('refused' in guest || guest.admitted.join() !== guestId) throw new Error('der Knoten gab einem Gast keinen Platz im Anruf');
            if (!guest.node?.door.url) throw new Error('mit dem Platz kam die Adresse des Knotens nicht, der Gast fände nicht hin');
            const forMember = await c.admitGuest([member.deviceId]);
            if (!('refused' in forMember)) throw new Error('der Knoten gab einem Mitglied einen Gast-Platz');
            if (forMember.refused === 'no_answer') throw new Error('der Knoten antwortete auf die zweite Frage nach einem Gast-Platz nicht');
          });
          await ctx.step('sfu-sound', async () => {
            let decoded = 0;
            let ends: ReturnType<typeof chosenEnds> = null;
            const ok = await pollFor(async () => {
              // Chromium decodes a remote track only while something plays it.
              const stream = c.getParticipants().find((p) => idHexOf(p.deviceId) === idHexOf(member.deviceId))?.stream ?? null;
              if (stream && player.srcObject !== stream) { player.srcObject = stream; void player.play().catch(() => {}); }
              const report = await c.sfuSoundStats(member.deviceId);
              const got = countSound(report);
              sfuPackets = got.packets;
              decoded = got.decoded;
              ends = chosenEnds(report);
              return sfuPackets > 0 && decoded > 0 && !!ends;
            }, NODE_CALL_WAIT_MS, ctx.signal);
            if (!ok) throw new Error(`vom Ton von ${member.role} kamen über den Video-Server ${sfuPackets} Pakete an, ${decoded} Töne lesbar${ends ? '' : ', keine Leitung gewählt'} (${NODE_CALL_WAIT_MS / 1000} s gewartet)`);
            const elsewhere = nodeHosts.length ? notOnNode(await c.sfuConnectionStats(), nodeHosts) : null;
            if (elsewhere) throw new Error(`der Ton von ${member.role} kam nicht vom Rechner des Knotens (${elsewhere})`);
            testhausDiag(`node-call-sfu-sound:${sfuPackets}`, sp.id);
          });
          await ctx.step('sfu-picture', async () => {
            camera = await drawnCameraOn(c);
            if (!camera) throw new Error(`die Kamera ging im Anruf nicht an (Zustand ${c.getState()})`);
            const nonce = newNonce();
            await sendText(member.deviceId, testText(NODE_CALL_PICTURE_SCENARIO, nonce));
            let packets = 0;
            const ok = await pollFor(async () => {
              const got = countPictures(await c.sfuPictureStats(member.deviceId));
              packets = got.packets;
              sfuPictures = got.decoded;
              return sfuPictures >= PICTURES_ENOUGH || partnerSaid(member.deviceId, nonce) !== null;
            }, NODE_CALL_SIGNAL_WAIT_MS + 10_000, ctx.signal);
            if (ok) {
              await waitFor(() => hasReceipt(member.deviceId, nonce) || partnerSaid(member.deviceId, nonce) !== null,
                CHAT_EVENTS, NODE_CALL_SIGNAL_WAIT_MS + 30_000, ctx.signal, `${member.role} meldete die Kamera dieses Geräts nicht`);
            }
            const said = partnerSaid(member.deviceId, nonce);
            const mine = await c.sfuOwnCamera();
            const here = `hier: ${c.getMode()}, von dort ${packets} Pakete, eigene Kamera ${mine?.sent ?? 0} gesendet (${mine?.state ?? 'kein Video-Server'})`;
            if (said !== null) throw new Error(`${member.role}: ${said} · ${here}`);
            if (sfuPictures < PICTURES_ENOUGH) throw new Error(`von der Kamera von ${member.role} kamen über den Video-Server ${packets} Pakete an, ${sfuPictures} Bilder lesbar (${NODE_CALL_SIGNAL_WAIT_MS / 1000 + 10} s gewartet), dort ${hasReceipt(member.deviceId, nonce) ? 'ging sie hinaus' : 'kam keine Antwort'} · ${here}`);
            testhausDiag(`node-call-sfu-picture:${sfuPictures}`, sp.id);
          });
          await ctx.step('sfu-mute', async () => {
            const micOn = async (when: string) => {
              const nonce = newNonce();
              await sendText(member.deviceId, testText(NODE_CALL_MIC_SCENARIO, nonce));
              await waitFor(() => hasReceipt(member.deviceId, nonce) || partnerSaid(member.deviceId, nonce) !== null,
                CHAT_EVENTS, NODE_CALL_SIGNAL_WAIT_MS + 30_000, ctx.signal, `${when}: ${member.role} meldete sein Mikrofon nicht`);
              const said = partnerSaid(member.deviceId, nonce);
              if (said !== null) throw new Error(`${when}: ${member.role}: ${said}`);
              if (!await pollFor(async () => c.sfuMicMuted(member.deviceId) === false, NODE_CALL_WAIT_MS, ctx.signal)) {
                throw new Error(`${when}: der Video-Server hält das Mikrofon von ${member.role} stumm, dort ist es an`);
              }
            };
            await micOn('vor dem Stummschalten');
            const named = c.getParticipants().find((p) => idHexOf(p.deviceId) === idHexOf(member.deviceId))?.deviceId ?? member.deviceId;
            c.muteRemote(named);
            if (!await pollFor(async () => c.sfuMicMuted(member.deviceId) === true, NODE_CALL_WAIT_MS, ctx.signal)) {
              throw new Error(`nach dem Stummschalten ist das Mikrofon von ${member.role} auf dem Video-Server nicht stumm (${c.isModerator() ? 'dieses Gerät ist' : 'dieses Gerät ist NICHT'} Moderator)`);
            }
            await new Promise((r) => setTimeout(r, 2_000)); // the call's signal and the SFU's order both through
            await micOn('nach dem Stummschalten');
            testhausDiag('node-call-sfu-mute', sp.id);
          });
        } finally {
          player.pause();
          player.srcObject = null;
          (camera as DrawnPicture | null)?.stop();
          if (asked) void sendText(member.deviceId, testText(NODE_CALL_LEAVE_SCENARIO, newNonce())).catch(() => {});
          await c.leave().catch(() => {});
        }
      }
    } finally {
      countOff();
      if (mgr && mgr.getState() !== 'idle') await mgr.leave().catch(() => {});
      mgr?.destroy();
      sfuCall?.destroy();
      setOwnCall(null);
      // 5661an: also on a red — how far the sound came is what a red is read by.
      ctx.figures?.({ nodeFrames, signals, relay: relayVia === 'node' ? 1 : 0, turnPackets, sfuPackets, sfuPictures, ...memberFigure });
    }
  },
});
