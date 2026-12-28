import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { callDiagnosticsTrail, trailTail } from '@/app/lib/call-diagnostics';
import { houseInviteText, isTestHouseName, testHouseName } from '@/app/lib/testmode/test-text';
import { fetchOrder } from '@/app/lib/testmode/roles-api';
import { orderStands } from '@/app/lib/testmode/order';
import { isLinkedChildSelfDetermined, isMyChild } from '@/app/lib/guardian-children';
import { publishFounderAcls } from '@/app/lib/space-acl';
import { EMPTY_CALL_QUESTIONS, type CallQuestionsView } from '@/app/lib/call-questions';
import { ERROR_MAX } from '@/app/lib/testmode/runner';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { SpaceCallManager } from '@/app/lib/space-call-manager';
import { houseCallE2EE } from '@/app/lib/testmode/house-call-e2ee';
import { getSigningKey, type UserIdentity } from '@/app/auth/identity';
import { getLineProof } from '@/app/auth/ownership-proof';
import { VIRTUAL_HOST_ROLE } from '@/app/lib/testmode/virtual-accounts';
import { issueHouseInvite, newHouseRecord, tryOwnerAuth } from '@/app/lib/house-actions';
import { getTemplate, loadSpaces, saveSpaces, type Space } from '@/app/lib/spaces-domain';
import { fetchJoinRequests, initSpaceSubscription } from '@/app/lib/spaces-api';
import { approveJoinRequestFromStore } from '@/app/lib/space-join-approve';
import { isSpaceDead } from '@/app/lib/space-death';
import { SPACES_CHANGED_EVENT } from '@/app/lib/spaces-events';
import { getOpeningKey } from '@/app/lib/device-seal-key';
import { SCRIPT_CHILD_ROLE } from '@/app/lib/testmode/script-roles';
import { CHAT_EVENTS, hasReceipt, isContact, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { pollFor, serverFsk, partnerSaid, houseNotSaved, closeTestHouseTidy, HOUSE_CALL_WAIT_MS, houseCallInfo } from '@/app/lib/testmode/scenario-shared';

/**
 * 3964 (card 2 P152, card 6.25 P71): the house call a person checks by hand —
 * elternteil (guardian, founder, call moderator) and its linked child below
 * 12, the server child `skript-kind` (scripts/devices/server-child.mjs, CEO
 * 3824ag d), in one running call of a test house with one question standing —
 * set up on the tester's order and HELD until the tester ends it, so P152
 * itself is the guardian's switch and its screenshots.
 *
 * Never in the round (`onOrder`, order.ts). The child's page must be online
 * — `server-child.mjs hold` runs its partner halves —, then the tester starts
 * it on elternteil and ends it:
 *   kz-host action app dev-testauftrag elternteil house.call-questions
 *   kz-host action app dev-testauftrag elternteil house.call-questions ende
 * It also ends after {@link HELD_MAX_MS} or when the run is paused here. The
 * child is linked first by `family.child-setup`.
 *
 * Steps: skript-kind is a contact and linked here as this account's child
 * below 12 — named when not, never linked from here · a test house · the
 * child gets its code and knocks; its request goes straight to its own
 * guardian as founder (3329au), this device takes it in, the house stands on
 * the child · this device joins the call on its own engine (as `house.call`)
 * · the child joins it on its house screen (house-partner.ts), where
 * `server-child.mjs shot` pictures it · this device asks „Prüf-Frage 1" and
 * reads it back · hold · the child leaves the house, this device hangs up
 * and closes it.
 *
 * Measured against the round (3964): while it holds, the microphone is the
 * house call's here. This device answers partners' call announcements busy
 * (`setOwnCall`) and runs nothing else (its loop is this scenario), so a role
 * whose call scenario picks elternteil waits „besetzt" and goes red after its
 * wait — kept short by ending it after P152. The child holds too
 * (`holdForHouseCall`); a script role's page runs no call scenario and is no
 * other role's partner, so its hold keeps nobody else waiting.
 */
const HELD_MAX_MS = 60 * 60_000;

const ORDER_POLL_MS = 15_000;

/** The child may wait 10 min for its own scenario to end before it joins (house-partner.ts). */
const CHILD_CALL_WAIT_MS = 12 * 60_000;

const CALL_QUESTION_TEXT = 'Prüf-Frage 1';

/**
 * 3964t: the child's request into its own guardian's house. Since 3329az the
 * founder's app takes such a request in by itself the moment it arrives
 * (`approveOwnChildrenJoinRequests`) — the scenario met no pending request
 * any more, waited out its 150 s and went red while the child already stood in
 * the house (its receipt came within a second, twice). So: done when the child
 * stands in this founder's member list — taken in by the app or by this step,
 * which approves a request still pending, as the founder's tap would.
 */
async function admitOwnChild(identity: UserIdentity, spaceId: string, childId: string, waitMs: number, signal: AbortSignal, why: () => string | null): Promise<void> {
  const inRoster = () => !!loadSpaces().find((s) => s.id === spaceId)?.members.some((m) => m.deviceId === childId);
  const done = await pollFor(async () => {
    if (inRoster() || why()) return true;
    const rows = await fetchJoinRequests(identity.deviceId, getSigningKey(identity), identity.publicKeyJwk, getOpeningKey(identity) ?? undefined);
    const row = rows?.find((r) => r.user_id === childId && r.space_id === spaceId && r.status === 'pending');
    if (row) await approveJoinRequestFromStore(identity, row);
    return inRoster();
  }, waitMs, signal);
  const said = why();
  if (said !== null && !inRoster()) throw new Error(`${SCRIPT_CHILD_ROLE}: ${said}`);
  if (!done || !inRoster()) {
    throw new Error(`${SCRIPT_CHILD_ROLE} steht nach ${Math.round(waitMs / 1000)} s nicht in der Mitgliederliste des Gründers — weder selbst aufgenommen noch als offene Anfrage da (\`server-child.mjs hold\` zeigt die Schritte des Kindes)`);
  }
}

export default scenarioOf({
  id: 'house.call-questions',
  texts: {
    title: 'Haus-Anruf mit Frage halten',
    steps: {
      linked: 'Kind ist verknüpft und unter 12',
      found: 'Dieses Gerät gründet ein Haus',
      invite: 'Kind klopft mit dem Code an, Gründer nimmt es auf',
      childIn: 'Haus steht auf dem Kind-Gerät',
      call: 'Dem Haus-Anruf beitreten',
      childCall: 'Kind tritt dem Anruf auf dem Haus-Bildschirm bei',
      question: 'Eine Frage steht im Anruf',
      held: 'Anruf gehalten, bis der Tester ihn beendet',
      leave: 'Kind verlässt das Haus, Auflegen',
      close: 'Gründer schließt das Haus',
    },
  },
  onOrder: true,
  timeoutMs: HELD_MAX_MS + CHILD_CALL_WAIT_MS + 10 * 60_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    const startedOn = await fetchOrder();
    const { identity, calls } = getTestBridge();
    let space: Space | null = null;
    let mgr: SpaceCallManager | null = null;
    let childIn: { deviceId: string; spaceId: string } | null = null;
    try {
      for (const old of loadSpaces().filter((s) => s.founderId === identity.deviceId && isTestHouseName(s.name) && !isSpaceDead(s.id))) {
        await closeTestHouseTidy(identity, old).catch(() => {});
      }
      const child = await ctx.step('linked', async () => {
        const p = (await partners()).find((x) => x.role === SCRIPT_CHILD_ROLE);
        if (!p) throw new Error(`die Rolle ${SCRIPT_CHILD_ROLE} ist nicht vergeben — erst \`node scripts/devices/server-child.mjs setup\``);
        if (!isContact(p.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} ist auf diesem Gerät kein Kontakt — erst \`server-child.mjs setup\`, dann family.child-setup`);
        if (!isMyChild(p.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} ist nicht als Kind dieses Kontos verknüpft — erst family.child-setup`);
        if (isLinkedChildSelfDetermined(p.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} steht hier auf Stufe 12 oder höher — die Verwalter-Schalter wirken erst darunter; das Konto neu einrichten`);
        return p;
      });
      const founded = await ctx.step('found', async () => {
        const fsk = await serverFsk(identity);
        if (fsk < 18) throw new Error(`dieses Gerät steht auf Stufe ${fsk} — das Haus gründet ein Gerät der Stufe 18`);
        const auth = tryOwnerAuth(identity);
        if (!auth) throw new Error('dieses Gerät kann nicht unterschreiben');
        const tmpl = getTemplate('community');
        const sp = await newHouseRecord({
          founderId: identity.deviceId, name: testHouseName(newNonce()), description: '', template: 'community',
          color: tmpl.gradient, tags: [],
          features: { ...tmpl.defaultFeatures, publicVisibility: false },
        });
        if (!saveSpaces([...loadSpaces(), sp])) throw houseNotSaved();
        space = sp;
        const anchored = await initSpaceSubscription(sp.id, identity.deviceId, auth, sp.name, { anchoredBefore: false });
        if (!anchored.ok) throw new Error(`der Server nahm den Gründer-Anker nicht an (${anchored.reason}${anchored.status ? ` ${anchored.status}` : ''})`);
        return sp;
      });
      const nonce = await ctx.step('invite', async () => {
        const r = await issueHouseInvite(identity, founded, 'guest', new Date(Date.now() + 2 * 60 * 60_000).toISOString());
        if (!r.ok) throw new Error(`kein Einladungscode (${r.error})`);
        const n = newNonce();
        await sendText(child.deviceId, houseInviteText(n, r.code));
        await admitOwnChild(identity, founded.id, child.deviceId, 150_000, ctx.signal, () => partnerSaid(child.deviceId, n));
        // 3964w: the house lists as the house screen publishes them on every
        // roster change (space-acl.ts) — without the screen the server held only
        // the list the approval laid, naming the child alone.
        const withChild = loadSpaces().find((s) => s.id === founded.id);
        if (!withChild || !(await publishFounderAcls(withChild, identity))) throw new Error('die Mitglieder-Liste des Hauses ließ sich nicht veröffentlichen');
        childIn = { deviceId: child.deviceId, spaceId: founded.id };
        return n;
      });
      await ctx.step('childIn', async () => {
        try {
          await waitFor(() => hasReceipt(child.deviceId, nonce) || partnerSaid(child.deviceId, nonce) !== null, CHAT_EVENTS, 120_000, ctx.signal, `das Haus kam bei ${SCRIPT_CHILD_ROLE} nicht an`);
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          throw new Error(`das Haus kam bei ${SCRIPT_CHILD_ROLE} nicht an oder es steht dort nicht in der Mitgliederliste (120 s gewartet — läuft \`server-child.mjs hold\`?)`);
        }
        const said = partnerSaid(child.deviceId, nonce);
        if (!hasReceipt(child.deviceId, nonce)) throw new Error(`${SCRIPT_CHILD_ROLE}: ${said}`);
      });
      const questions: { view: CallQuestionsView } = { view: EMPTY_CALL_QUESTIONS };
      const errors: string[] = [];
      mgr = new SpaceCallManager({
        onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
        onError: (e) => { errors.push(e.code); },
        onModeratorsChange: () => {},
        onQuestionsChange: (v) => { questions.view = v; },
        onKicked: () => { errors.push('kicked'); }, onMutedByModerator: () => {}, onScreenShareChange: () => {},
      });
      const m = mgr;
      await ctx.step('call', async () => {
        const giveUp = Date.now() + HOUSE_CALL_WAIT_MS;
        while (servingPartnerCall() || calls.inCall() || pageHidden()) {
          if (Date.now() >= giveUp || ctx.signal.aborted) {
            throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein Partner-Anruf läuft'})`);
          }
          await new Promise((r) => setTimeout(r, 2000));
        }
        setOwnCall('calling', null);
        const since = Date.now();
        void m.join(founded.id, identity.deviceId, 'audio', houseCallE2EE(founded.id, identity.deviceId),
          (ws: WebSocket) => getLineProof(ws, identity, 'auth').catch(() => null) as Promise<Record<string, unknown> | null>);
        const up = await pollFor(async () => m.getState() === 'active' || errors.length > 0 || m.getState() === 'idle', 30_000, ctx.signal);
        if (errors.length || !up || m.getState() !== 'active') {
          const failed = errors.length ? `der Server ließ dieses Gerät nicht in den Haus-Anruf (${errors.join(', ')})` : `der Haus-Anruf kam nicht zustande (Zustand ${m.getState()}, 30 s gewartet)`;
          throw new Error(`${failed} — ${trailTail(callDiagnosticsTrail(since) || 'keine Anruf-Schritte aufgezeichnet', ERROR_MAX - failed.length - 3)}`);
        }
      });
      await ctx.step('childCall', async () => {
        const n = newNonce();
        await sendText(child.deviceId, testText('house.call-join', n));
        try {
          await waitFor(() => hasReceipt(child.deviceId, n) || partnerSaid(child.deviceId, n) !== null, CHAT_EVENTS, CHILD_CALL_WAIT_MS, ctx.signal, `${SCRIPT_CHILD_ROLE} kam nicht in den Anruf`);
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          throw new Error(`${SCRIPT_CHILD_ROLE} hat den Haus-Anruf nicht bestätigt (${Math.round(CHILD_CALL_WAIT_MS / 60_000)} min gewartet)`);
        }
        const said = partnerSaid(child.deviceId, n);
        if (said !== null) throw new Error(`${SCRIPT_CHILD_ROLE}: ${said}`);
        const two = await pollFor(async () => (await houseCallInfo(founded.id)) === 2, 20_000, ctx.signal);
        if (!two) throw new Error(`der Server zählt im Anruf ${await houseCallInfo(founded.id) ?? 'keine Angabe'} statt 2`);
      });
      await ctx.step('question', async () => {
        const q = m.getQuestions();
        if (!q) throw new Error('der Anruf hat keine Fragen');
        if (!(await q.ask(CALL_QUESTION_TEXT, false))) throw new Error(`die Frage ging nicht hinaus (${questions.view.refused ?? 'kein Grund'})`);
        const standing = await pollFor(async () => questions.view.questions.some((x) => x.mine && x.text === CALL_QUESTION_TEXT && x.status === 'open'), 20_000, ctx.signal);
        if (!standing) throw new Error(`„${CALL_QUESTION_TEXT}" steht nicht lesbar und offen im Anruf (${questions.view.questions.length} Fragen da)`);
      });
      await ctx.step('held', async () => {
        const until = Date.now() + HELD_MAX_MS;
        while (Date.now() < until && !ctx.signal.aborted) {
          if (m.getState() === 'idle') throw new Error(`der gehaltene Haus-Anruf brach ab${errors.length ? ` (${errors.join(', ')})` : ''}`);
          // 3964aa (P152): a question of someone else that arrived here gets this
          // device's vote — the child's „Prüf-Frage K" then carries 1, which is
          // both the number P152 looks at and the proof it reached elternteil.
          for (const q of questions.view.questions) {
            if (!q.mine && q.text !== null && q.status === 'open' && !q.voted) m.getQuestions()?.vote(q.id, true);
          }
          if (startedOn && !orderStands(await fetchOrder(), startedOn)) return;
          await new Promise((r) => setTimeout(r, ORDER_POLL_MS));
        }
      });
      await ctx.step('leave', async () => {
        const n = newNonce();
        await sendText(child.deviceId, testText('house.leave', n));
        const gone = () => !loadSpaces().find((s) => s.id === founded.id)?.members.some((x) => x.deviceId === child.deviceId);
        try {
          await waitFor(() => (hasReceipt(child.deviceId, n) && gone()) || partnerSaid(child.deviceId, n) !== null,
            [...CHAT_EVENTS, SPACES_CHANGED_EVENT], 120_000, ctx.signal, 'kein Austritt');
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          throw new Error(hasReceipt(child.deviceId, n)
            ? `${SCRIPT_CHILD_ROLE} hat das Haus verlassen, beim Gründer steht es noch in der Mitgliederliste (120 s gewartet)`
            : `${SCRIPT_CHILD_ROLE} hat das Verlassen nicht bestätigt (120 s gewartet)`);
        }
        const said = partnerSaid(child.deviceId, n);
        if (said !== null) throw new Error(`${SCRIPT_CHILD_ROLE}: ${said}`);
        childIn = null;
        await m.leave();
        if (m.getState() !== 'idle') throw new Error(`nach dem Auflegen steht der Anruf auf „${m.getState()}"`);
      });
      await ctx.step('close', async () => {
        const r = await closeTestHouseTidy(identity, founded);
        if (r !== 'closed') throw new Error(`das Haus ließ sich nicht schließen (${r})`);
        space = null;
      });
    } finally {
      const stillIn = childIn as { deviceId: string } | null;
      if (stillIn) void sendText(stillIn.deviceId, testText('house.leave', newNonce())).catch(() => {});
      if (mgr && mgr.getState() !== 'idle') await mgr.leave().catch(() => {});
      mgr?.destroy();
      setOwnCall(null);
      const open: Space | null = space;
      if (open) await closeTestHouseTidy(identity, open).catch(() => {});
    }
  },
});
