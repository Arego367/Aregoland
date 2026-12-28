import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { trailText } from '@/app/lib/testmode/test-text';
import { TESTHAUS_FOUNDER_ROLE, type TestRoleName } from '@/app/lib/testmode/roles-api';
import { joinNonce, MEMBER_JOIN_BACK_WAIT_MS, MEMBER_JOIN_FOUNDER_MS, MEMBER_JOIN_FREE_WAIT_MS, MEMBER_JOIN_LEAVE_WAIT_MS, MEMBER_JOIN_SCENARIO, MEMBER_JOIN_WELCOME_SCENARIO, MEMBER_JOIN_WRITER_ROLE, memberJoinWelcomeText } from '@/app/lib/testmode/member-join-partner';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { tryOwnerAuth } from '@/app/lib/house-actions';
import { loadSpaces, memberHasDevice } from '@/app/lib/spaces-domain';
import { SPACES_CHANGED_EVENT } from '@/app/lib/spaces-events';
import { CHAT_EVENTS, hasReceipt, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { partnerSaid, testhausInput, testhausDiag, testhausLine } from '@/app/lib/testmode/scenario-shared';

/**
 * 6525m (card 6.73 „A new member is taken into the house group while the
 * founder is away", P186, 3510dd/6553; Aras Q1777, Q1816): a member who joins
 * the MLS Testhaus while no founder device is on is admitted by the house's
 * node, taken into the house group by it, and reads what a member writes —
 * measured against the laptop test node, no stand-in. Runs on
 * {@link MEMBER_JOIN_ROLE} (J): a house allows one identity per device and
 * every role is a member, so J's main identity leaves, J joins under a fresh
 * separated profile made for this run, and at the end the profile leaves and
 * is forgotten while the founder takes J's main identity back in. The founder
 * edge-laptop (Prüf-A) and the member {@link MEMBER_JOIN_WRITER_ROLE}
 * (Prüf-B) answer in member-join-partner.ts:
 *  - `line`: J stands in the Testhaus, its copy says MLS, its house line stands open;
 *  - `order`: the founder lays a guest code once its own round is free;
 *  - `leave`: J's main identity leaves the Testhaus (as „Haus verlassen") — the
 *    founder sees it and removes its leaf, then says „weg" and steps off the
 *    server (away.ts) for {@link MEMBER_JOIN_FOUNDER_MS};
 *  - `join`: as the founder leaves, J makes the profile „Prüf-J <nonce>"
 *    as the join dialog does (`bindJoinProfile`, „neu"), looks the code up and
 *    knocks under it (`sendHouseJoin`); the node carries the founder's code out
 *    (3510do) — green when the house stands here with the profile in its roster;
 *  - `mls`: the profile holds the house group (the node's Welcome, 3510dd)
 *    within one reconcile of the node and a margin (240 s), its copy of the
 *    house carries the MLS mark (6553) and its KeyPackage offer reached a node
 *    (`lastKeyPackageOffer`, 6832);
 *  - `welcome`: the member's device, once its own group holds the profile (the
 *    node's commit), seals „Prüf-Willkommen <nonce>" with the house group as a
 *    house post is sealed and sends the sealed bytes here; J opens them with the
 *    group the node gave it — as text, before the founder is back. No post is
 *    left in a channel of the Testhaus; the channel's own way stays with
 *    `house.transport`;
 *  - `founder-back`: the founder is back, and its own group holds the profile too;
 *  - `back`: the profile leaves and is forgotten (its keys too); the founder
 *    removes its leaf and takes J's main identity in again — green when the
 *    Testhaus stands here again under the main identity.
 * The node's lines („[mls] Haus-Gruppe abgeglichen: 1 aufgenommen … (kein
 * Gründer-Gerät da)", before it perhaps „… fehlt, kein KeyPackage von ihm da …")
 * are read with `kz-device nest start <folder> testknoten log [n]` for the
 * minutes the diagnosis names (`testhaus:member-join:…`). Once a day — the
 * founder is off the server for 8 min; partners' scenarios with it in that
 * window may wait. Figures: `joinMs` (knock → house here), `groupMs` (house
 * here → group held).
 */
const MEMBER_JOIN_ROLE: TestRoleName = 'freund';

export default scenarioOf({
  id: 'house.member-join-away',
  texts: {
    title: 'Ein neues Mitglied kommt über den Knoten ins MLS-Haus und liest mit, während der Gründer weg ist',
    steps: {
      line: 'Dieses Gerät steht im Testhaus, das auf MLS läuft',
      order: 'Der Gründer legt einen Einladungscode',
      leave: 'Dieses Gerät verlässt das Testhaus, der Gründer geht vom Server',
      join: 'Ein neues Prüf-Profil tritt bei, der Knoten nimmt es auf',
      mls: 'Das Prüf-Profil bekommt die Hausgruppe vom Knoten',
      welcome: 'Das Prüf-Profil liest das Willkommen eines Mitglieds',
      'founder-back': 'Der Gründer ist zurück und sieht das Prüf-Profil in der Gruppe',
      back: 'Das Prüf-Profil geht wieder, dieses Gerät ist zurück im Testhaus',
    },
  },
  timeoutMs: MEMBER_JOIN_FREE_WAIT_MS + MEMBER_JOIN_LEAVE_WAIT_MS + MEMBER_JOIN_FOUNDER_MS + 3 * MEMBER_JOIN_BACK_WAIT_MS + 6 * 60_000,
  async run(outer) {
    const steps = ['line', 'order', 'leave', 'join', 'mls', 'welcome', 'founder-back', 'back'];
    if (outer.role !== MEMBER_JOIN_ROLE) {
      for (const step of steps) outer.skip(step, `runs on ${MEMBER_JOIN_ROLE} (J), a member of the Testhaus; the founder's and ${MEMBER_JOIN_WRITER_ROLE}'s halves answer there`);
      return;
    }
    const th = await testhausInput(outer, 'house.member-join-away', steps);
    if (!th) return;
    const { ctx, sp } = th;
    if (sp.encryptionProtocol !== 'mls') {
      for (const step of steps) ctx.skip(step, 'the Testhaus does not run on MLS here yet — house.testhaus step mls switches it');
      return;
    }
    const all = await partners();
    const founder = all.find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
    const writer = all.find((p) => p.role === MEMBER_JOIN_WRITER_ROLE);
    if (!founder) throw new Error(`${TESTHAUS_FOUNDER_ROLE} steht nicht in der Partner-Liste`);
    if (!writer) throw new Error(`${MEMBER_JOIN_WRITER_ROLE} steht nicht in der Partner-Liste`);
    const { identity } = getTestBridge();
    if ((hausIdentity(sp.id)?.deviceId ?? identity.deviceId) !== identity.deviceId) {
      throw new Error('J steht nicht unter seiner Hauptidentität im Testhaus (ein Prüf-Profil eines früheren Laufs?) — house.testhaus holt es nach');
    }
    const nonce = newNonce();
    const founderSaid = () => partnerSaid(founder.deviceId, nonce);
    const fromFounder = (n: string) => partnerSaid(founder.deviceId, n);
    const ask = (test: () => boolean, ms: number, what: string) =>
      waitFor(() => test() || founderSaid() !== null, CHAT_EVENTS, ms, ctx.signal, what).then(() => {
        const said = founderSaid();
        if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
      });
    const { startSpaceLeave } = await import('@/app/lib/space-leave-sync');
    const { purgeSpaceData } = await import('@/app/lib/space-purge');
    const { lookupHouseInvite, sendHouseJoin } = await import('@/app/lib/house-actions');
    const { bindJoinProfile } = await import('@/app/lib/identities/join-profile');
    const { forgetIdentity } = await import('@/app/lib/identities/registry');
    const { dropIdentityKeys } = await import('@/app/lib/identities/keys');
    const { hausSignalScope } = await import('@/app/lib/identities/haus-identity');
    const { ownShareableNameAs } = await import('@/app/lib/app-helpers');
    const gm = await import('@/app/lib/mls/group-manager');
    const { lastKeyPackageOffer } = await import('@/app/lib/node-mls');
    const signalLib = await import('@/app/lib/signal');
    const leaveHere = async (spaceId: string) => {
      const r = await startSpaceLeave(spaceId, { allowTouch: false });
      if (r !== 'parked') throw new Error(`Haus verlassen ging nicht (${r})`);
      await purgeSpaceData(spaceId);
    };

    let code = '';
    let profile: { id: string; deviceId: string } | null = null;
    let joinMs: number | null = null;
    let groupMs: number | null = null;
    /** J's main identity left the Testhaus — from here on it must come back, whatever fails. */
    let leftMain = false;
    let reachedEnd = false;
    /** The profile goes and is forgotten; the founder is told, and takes J's main identity in again. */
    const profileGoes = async () => {
      const p = profile as { id: string; deviceId: string } | null;
      if (p) {
        try {
          if ((loadSpaces().find((s) => s.id === sp.id)?.members ?? []).some((m) => memberHasDevice(m, p.deviceId))) await leaveHere(sp.id);
        } finally {
          forgetIdentity(p.id);
          dropIdentityKeys(p.id);
        }
        testhausDiag('member-join:profile-gone', sp.id);
      }
      await sendText(founder.deviceId, trailText(joinNonce.profileLeft(nonce), 'Prüf-Profil ausgetreten'));
    };
    try {
      await ctx.step('line', () => testhausLine(sp.id, ctx.signal));
      await ctx.step('order', async () => {
        await sendText(founder.deviceId, testText(MEMBER_JOIN_SCENARIO, nonce));
        await ask(() => fromFounder(joinNonce.code(nonce)) !== null, MEMBER_JOIN_FREE_WAIT_MS + 60_000, `${TESTHAUS_FOUNDER_ROLE} hat keinen Code gesagt`);
        code = (fromFounder(joinNonce.code(nonce)) ?? '').replace(/^code\s+/, '').trim();
        if (!code) throw new Error(`${TESTHAUS_FOUNDER_ROLE} sagte einen leeren Code`);
      });
      await ctx.step('leave', async () => {
        await leaveHere(sp.id);
        leftMain = true;
        testhausDiag('member-join:left', sp.id);
        await sendText(founder.deviceId, trailText(joinNonce.left(nonce), 'ausgetreten'));
        await ask(() => fromFounder(joinNonce.away(nonce)) !== null, MEMBER_JOIN_LEAVE_WAIT_MS + 2 * 60_000, `${TESTHAUS_FOUNDER_ROLE} sagte nicht „weg"`);
      });
      // The founder's „weg" leaves 8 s before its sockets close, so the knock
      // usually still finds it online: the server hands the request to the node
      // about 10 s after the founder left (6832). No tap answers it before — the
      // founder's app takes nobody in by itself.
      const awayAt = Date.now();
      await ctx.step('join', async () => {
        const looked = await lookupHouseInvite(code);
        if (!looked.ok) throw new Error(`Code nicht eingelöst (${looked.reason})`);
        const inv = looked.invite;
        if (inv.spaceId !== sp.id) throw new Error('der Code gehört nicht zum Testhaus');
        const bound = await bindJoinProfile(sp.id, { useMain: false, pick: 'neu', nick: `Prüf-J ${nonce}` }, true);
        if (bound.status !== 'bound') throw new Error(`kein Prüf-Profil anlegbar (${bound.status})`);
        const pid = hausIdentity(sp.id);
        if (!pid || pid.deviceId === identity.deviceId) throw new Error('das Prüf-Profil ist nicht an das Testhaus gebunden');
        profile = { id: bound.profileId, deviceId: pid.deviceId };
        const auth = tryOwnerAuth(pid);
        if (!auth) throw new Error('das Prüf-Profil kann nicht unterschreiben');
        const knock = Date.now();
        testhausDiag('member-join:knock', sp.id);
        const r = await sendHouseJoin(pid, auth, {
          spaceId: sp.id, spaceName: inv.spaceName ?? '', founderId: inv.founderId ?? sp.founderId, user_name: ownShareableNameAs(pid.deviceId),
          name_kind: 'displayName', inviteCode: inv.inviteCode,
        });
        if (!r.ok) throw new Error(`Beitrittsanfrage abgelehnt (${r.reason}${r.code ? ` ${r.code}` : ''})`);
        const here = () => (loadSpaces().find((s) => s.id === sp.id)?.members ?? []).some((m) => memberHasDevice(m, pid.deviceId));
        await waitFor(here, [SPACES_CHANGED_EVENT], 180_000, ctx.signal, 'das Testhaus kam unter dem Prüf-Profil nicht an (180 s) — der Knoten nahm die Anfrage nicht an');
        joinMs = Date.now() - knock;
        testhausDiag(`member-join:in ${Math.round(joinMs / 1000)}s`, sp.id);
        await sendText(founder.deviceId, trailText(joinNonce.profile(nonce), pid.deviceId));
      });
      await ctx.step('mls', async () => {
        const start = Date.now();
        const { registrationId } = await signalLib.initializeSignal(hausSignalScope(sp.id));
        const held = async () => gm.hasGroupForSpace(sp.id, registrationId);
        // The state itself, not a console line: a build carries none (6832).
        const keyState = () => {
          const offer = lastKeyPackageOffer(sp.id);
          const own = offer && offer.deviceId === profile?.deviceId ? offer : null;
          return {
            mark: loadSpaces().find((s) => s.id === sp.id)?.encryptionProtocol === 'mls',
            reached: !!own && own.reached >= 1,
            text: own ? `${own.reached} von ${own.of} Knoten erreicht` : 'keins gemacht',
          };
        };
        while (!(await held())) {
          if (Date.now() - start > 240_000) {
            const { mark, text } = keyState();
            testhausDiag('member-join:no-group', sp.id);
            throw new Error(`das Prüf-Profil bekam die Hausgruppe nicht (240 s; MLS-Zeichen am Haus: ${mark ? 'ja' : 'nein'}; Schlüssel-Angebot: ${text}; Knoten-Log: testknoten log)`);
          }
          await new Promise((r) => setTimeout(r, 2_000));
        }
        groupMs = Date.now() - start;
        testhausDiag(`member-join:group ${Math.round(groupMs / 1000)}s`, sp.id);
        const { mark, reached, text } = keyState();
        const missing = [mark ? null : 'MLS-Zeichen am Haus fehlt', reached ? null : `Schlüssel-Angebot: ${text}`].filter(Boolean);
        if (missing.length) throw new Error(`Gruppe da, aber ${missing.join('; ')}`);
      });
      await ctx.step('welcome', async () => {
        const p = profile;
        if (!p) throw new Error('kein Prüf-Profil');
        await sendText(writer.deviceId, trailText(joinNonce.profile(nonce), p.deviceId));
        await sendText(writer.deviceId, testText(MEMBER_JOIN_WELCOME_SCENARIO, nonce));
        const writerSaid = () => partnerSaid(writer.deviceId, nonce);
        await waitFor(() => partnerSaid(writer.deviceId, joinNonce.welcome(nonce)) !== null || writerSaid() !== null,
          CHAT_EVENTS, 4 * 60_000, ctx.signal, `${MEMBER_JOIN_WRITER_ROLE} schickte kein Willkommen`);
        const said = writerSaid();
        if (said !== null) throw new Error(`${MEMBER_JOIN_WRITER_ROLE}: ${said}`);
        const { registrationId } = await signalLib.initializeSignal(hausSignalScope(sp.id));
        const opened = await gm.decryptApplicationMessage({ spaceId: sp.id, registrationId, encodedMessage: (partnerSaid(writer.deviceId, joinNonce.welcome(nonce)) ?? '').trim() });
        if (!opened) throw new Error('das Willkommen ließ sich mit der Hausgruppe des Prüf-Profils nicht öffnen');
        if (opened.plaintext !== memberJoinWelcomeText(nonce)) throw new Error(`geöffnet, aber ein anderer Text: „${opened.plaintext.slice(0, 40)}"`);
        if (Date.now() > awayAt + MEMBER_JOIN_FOUNDER_MS) throw new Error('gelesen, aber erst nach der Rückkehr des Gründers');
        testhausDiag('member-join:welcome', sp.id);
      });
      await ctx.step('founder-back', async () => {
        await ask(() => fromFounder(joinNonce.back(nonce)) !== null, MEMBER_JOIN_FOUNDER_MS + MEMBER_JOIN_BACK_WAIT_MS + 60_000,
          `${TESTHAUS_FOUNDER_ROLE} meldete sich nach seiner Abwesenheit nicht zurück`);
      });
      reachedEnd = true;
    } finally {
      ctx.figures?.({ joinMs, groupMs });
      // A red after the main identity left: the profile still goes and the
      // founder still takes J back in (its half waits for this word) — not
      // awaited past the run, the red stays the step that failed.
      if (leftMain && !reachedEnd) {
        await profileGoes().catch(() => testhausDiag('member-join:return-failed', sp.id));
      }
    }
    await ctx.step('back', async () => {
      await profileGoes();
      await ask(() => hasReceipt(founder.deviceId, nonce), 10 * 60_000, `${TESTHAUS_FOUNDER_ROLE} gab keine Quittung`);
      const mainBack = () => (loadSpaces().find((s) => s.id === sp.id)?.members ?? []).some((m) => memberHasDevice(m, identity.deviceId));
      await waitFor(mainBack, [SPACES_CHANGED_EVENT], 120_000, ctx.signal, 'J steht unter seiner Hauptidentität nicht wieder im Testhaus — house.testhaus holt es nach');
    });
  },
});
