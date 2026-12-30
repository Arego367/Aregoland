import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { trailText } from '@/app/lib/testmode/test-text';
import { TESTHAUS_FOUNDER_ROLE, type Partner, type TestRoleName } from '@/app/lib/testmode/roles-api';
import { JOIN_AWAY_ADMIN_ROLE, JOIN_AWAY_ADMIN_SCENARIO, JOIN_AWAY_BACK_WAIT_MS, JOIN_AWAY_FOUNDER_MS, JOIN_AWAY_FREE_WAIT_MS, JOIN_AWAY_LEAVE_WAIT_MS, JOIN_AWAY_LOOK_SCENARIO, JOIN_AWAY_MEMBER_ROLE, JOIN_AWAY_MINUTE_MS, JOIN_AWAY_SCENARIO, joinAwayName, joinAwayNonce, joinerText } from '@/app/lib/testmode/join-away-partner';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { tryOwnerAuth } from '@/app/lib/house-actions';
import { loadPendingRequests, removePendingRequest } from '@/app/lib/spaces-api';
import { loadSpaces, memberHasDevice } from '@/app/lib/spaces-domain';
import { SPACES_CHANGED_EVENT } from '@/app/lib/spaces-events';
import { CHAT_EVENTS, hasReceipt, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { partnerSaid, pause, testhausDiag, testhausHas, testhausInput, testhausLine } from '@/app/lib/testmode/scenario-shared';

/**
 * 6526e/f/g (card 6.73/6.14 „Newcomers join while the founder is away,
 * measured", P182, P183 second half, P184; 3510do, 3510en, 3510eo): what the
 * house's node does with join requests while no founder device is on —
 * measured in the standing Testhaus, no stand-in. Runs on
 * {@link JOIN_AWAY_ROLE} (J): a house allows one identity per device and every
 * role is a member, so J's main identity leaves, J asks under fresh separated
 * profiles made for this run, and at the end the founder takes J's main
 * identity back in. The founder edge-laptop (Prüf-A), {@link JOIN_AWAY_ADMIN_ROLE}
 * (Prüf-C, Admin for the run) and {@link JOIN_AWAY_MEMBER_ROLE} (Prüf-B, plain
 * member) answer in join-away-partner.ts:
 *  - `line`: J stands in the Testhaus, its house line stands open;
 *  - `order`: the founder gives C „Admin" and lays a guest code; C lays one too;
 *  - `leave`: J's main identity leaves; the founder says „weg" and steps off
 *    the server for {@link JOIN_AWAY_FOUNDER_MS};
 *  - `founder-code` (P182): a newcomer with the founder's code is in within a
 *    minute, with the house's chats, and B lists it under its name;
 *  - `admin-code` (P183): the same with C's code; the founder stays the
 *    house's founder there;
 *  - `admin-sees` (P184): a newcomer without a code — C's device shows the
 *    request under its name, B's shows none, the newcomer is not in;
 *  - `admin-lets-in`: C accepts — in within a minute, B lists it under its
 *    name, the row leaves C's list;
 *  - `admin-declines`: another newcomer without a code, C declines — it gets
 *    the no and is not in, the row leaves C's list;
 *  - `stays-open` (P182): it asks once more without a code and nobody answers —
 *    the request is open until the founder is back, who finds it and declines;
 *  - `back`: the last profile is gone, the founder's receipt (C's role put back,
 *    no stranger left), and J's main identity stands in the Testhaus again.
 * Every newcomer let in leaves again right after its step. What came only
 * after the founder's return counts as red. The node's lines („[haus] …
 * aufgenommen (von einem Admin angenommen, mit Namen)") are for a developer
 * reading a red, at the minutes the diagnosis names (`testhaus:join-founder-away:…`).
 * Once a day — the founder is off the server for 8 min. Figures:
 * `founderCodeMs`, `adminCodeMs` (knock → in), `admitMs` (C's word → in).
 */
const JOIN_AWAY_ROLE: TestRoleName = 'freund';

/** The founder's „weg" leaves 8 s before its sockets close; the server then needs a moment to see it gone. */
const GONE_WAIT_MS = 20_000;

export default scenarioOf({
  id: 'house.join-founder-away',
  texts: {
    title: 'Neue kommen ins Haus, während der Gründer weg ist: mit seinem Code, mit dem Code eines Admins und auf das Ja eines Admins',
    steps: {
      line: 'Dieses Gerät steht im Testhaus, seine Leitung ist offen',
      order: 'Der Gründer und ein Admin legen je einen Einladungscode',
      leave: 'Dieses Gerät verlässt das Testhaus, der Gründer geht vom Server',
      'founder-code': 'Mit dem Code des Gründers ist ein Neuer binnen einer Minute im Haus',
      'admin-code': 'Mit dem Code des Admins ist ein Neuer binnen einer Minute im Haus',
      'admin-sees': 'Eine Anfrage ohne Code sieht nur der Admin, mit dem Namen des Neuen',
      'admin-lets-in': 'Der Admin nimmt an, der Neue ist binnen einer Minute im Haus',
      'admin-declines': 'Der Admin lehnt den nächsten ab, er kommt nicht hinein',
      'stays-open': 'Eine Anfrage ohne Antwort bleibt offen, bis der Gründer zurück ist',
      back: 'Alle Prüf-Profile sind fort, dieses Gerät ist zurück im Testhaus',
    },
  },
  timeoutMs: JOIN_AWAY_FREE_WAIT_MS + JOIN_AWAY_LEAVE_WAIT_MS + JOIN_AWAY_FOUNDER_MS + 4 * JOIN_AWAY_BACK_WAIT_MS + 6 * 60_000,
  async run(outer) {
    const steps = ['line', 'order', 'leave', 'founder-code', 'admin-code', 'admin-sees', 'admin-lets-in', 'admin-declines', 'stays-open', 'back'];
    if (outer.role !== JOIN_AWAY_ROLE) {
      for (const step of steps) outer.skip(step, `runs on ${JOIN_AWAY_ROLE} (J), a member of the Testhaus; the founder, ${JOIN_AWAY_ADMIN_ROLE} and ${JOIN_AWAY_MEMBER_ROLE} answer there`);
      return;
    }
    const th = await testhausInput(outer, 'house.join-founder-away', steps);
    if (!th) return;
    const { ctx, sp } = th;
    const all = await partners();
    const founder = all.find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
    if (!founder) throw new Error(`${TESTHAUS_FOUNDER_ROLE} steht nicht in der Partner-Liste`);
    const memberPartner = (role: TestRoleName): Partner => {
      const p = all.find((x) => x.role === role && testhausHas(sp.id, x.deviceId));
      if (!p) throw new Error(`${role} steht nicht als Mitglied im Testhaus`);
      return p;
    };
    const admin = memberPartner(JOIN_AWAY_ADMIN_ROLE);
    const member = memberPartner(JOIN_AWAY_MEMBER_ROLE);
    const { identity } = getTestBridge();
    if ((hausIdentity(sp.id)?.deviceId ?? identity.deviceId) !== identity.deviceId) {
      throw new Error('J steht nicht unter seiner Hauptidentität im Testhaus (ein Prüf-Profil eines früheren Laufs?) — house.testhaus holt es nach');
    }
    const nonce = newNonce();
    const say = (p: Partner, n: string, text: string) => sendText(p.deviceId, trailText(n, text));
    /** The word `p` says under `n`; what it says under the run's own nonce ends the step. */
    const word = async (p: Partner, n: string, ms: number, what: string): Promise<string> => {
      const failed = () => partnerSaid(p.deviceId, nonce);
      await waitFor(() => partnerSaid(p.deviceId, n) !== null || failed() !== null, CHAT_EVENTS, ms, ctx.signal, `${p.role} ${what}`);
      const said = partnerSaid(p.deviceId, n);
      if (said === null) throw new Error(`${p.role}: ${failed()}`);
      return said.trim();
    };
    const wordOk = async (p: Partner, n: string, ms: number, what: string) => {
      const said = await word(p, n, ms, what);
      if (said !== 'ok') throw new Error(`${p.role}: ${said}`);
    };

    const { startSpaceLeave } = await import('@/app/lib/space-leave-sync');
    const { purgeSpaceData } = await import('@/app/lib/space-purge');
    const { lookupHouseInvite, sendHouseJoin } = await import('@/app/lib/house-actions');
    const { bindJoinProfile } = await import('@/app/lib/identities/join-profile');
    const { forgetIdentity } = await import('@/app/lib/identities/registry');
    const { dropIdentityKeys } = await import('@/app/lib/identities/keys');
    const { ownShareableNameAs } = await import('@/app/lib/app-helpers');

    const leaveHere = async () => {
      const r = await startSpaceLeave(sp.id, { allowTouch: false });
      if (r !== 'parked') throw new Error(`Haus verlassen ging nicht (${r})`);
      await purgeSpaceData(sp.id);
    };
    type Probe = { k: number; id: string; deviceId: string; name: string };
    let profile: Probe | null = null;
    /** Every profile the run made — the founder takes them off the house by these ids. */
    const made: string[] = [];
    /** J's main identity left the Testhaus — from here on it must come back, whatever fails. */
    let leftMain = false;
    let reachedEnd = false;
    /** When the founder may be back at the earliest, by this device's clock. */
    let founderBackAt = 0;
    const figures = { founderCodeMs: null as number | null, adminCodeMs: null as number | null, admitMs: null as number | null };

    const newProfile = async (k: number): Promise<Probe> => {
      const name = joinAwayName(nonce, k);
      const bound = await bindJoinProfile(sp.id, { useMain: false, pick: 'neu', nick: name }, true);
      if (bound.status !== 'bound') throw new Error(`kein Prüf-Profil anlegbar (${bound.status})`);
      const pid = hausIdentity(sp.id);
      profile = { k, id: bound.profileId, deviceId: pid?.deviceId ?? '', name };
      if (pid && pid.deviceId !== identity.deviceId) made.push(pid.deviceId);
      if (!pid || pid.deviceId === identity.deviceId) throw new Error('das Prüf-Profil ist nicht an das Testhaus gebunden');
      return profile;
    };
    /** Asks to join as the join dialog does, under the profile bound to the house; returns when it knocked. */
    const knock = async (p: Probe, code?: string): Promise<number> => {
      let invite: { spaceName?: string; founderId?: string; inviteCode?: string } = { spaceName: sp.name, founderId: sp.founderId };
      if (code) {
        const looked = await lookupHouseInvite(code);
        if (!looked.ok) throw new Error(`Code nicht eingelöst (${looked.reason})`);
        if (looked.invite.spaceId !== sp.id) throw new Error('der Code gehört nicht zum Testhaus');
        if (looked.invite.founderId && looked.invite.founderId !== sp.founderId) throw new Error('der Code nennt nicht den Gründer des Testhauses');
        invite = looked.invite;
      }
      const pid = hausIdentity(sp.id);
      const auth = pid ? tryOwnerAuth(pid) : null;
      if (!pid || !auth) throw new Error('das Prüf-Profil kann nicht unterschreiben');
      const at = Date.now();
      testhausDiag(`join-founder-away:knock ${p.k}${code ? ' code' : ''}`, sp.id);
      const r = await sendHouseJoin(pid, auth, {
        spaceId: sp.id, spaceName: invite.spaceName ?? '', founderId: invite.founderId ?? sp.founderId, user_name: ownShareableNameAs(pid.deviceId),
        name_kind: 'displayName', ...(invite.inviteCode ? { inviteCode: invite.inviteCode } : {}),
      });
      if (!r.ok) throw new Error(`Beitrittsanfrage abgelehnt (${r.reason}${r.code ? ` ${r.code}` : ''})`);
      return at;
    };
    const stillAway = (what: string) => {
      if (Date.now() > founderBackAt) throw new Error(`${what}, aber erst nach der Rückkehr des Gründers`);
    };
    const isIn = (p: Probe) => testhausHas(sp.id, p.deviceId);
    const asked = () => loadPendingRequests().some((r) => r.space_id === sp.id);
    /** The newcomer is in within a minute of `since`, with the house's chats. */
    const comesIn = async (p: Probe, since: number): Promise<number> => {
      const chats = () => (loadSpaces().find((s) => s.id === sp.id)?.channels ?? []).length;
      await waitFor(() => isIn(p) || !asked(), [SPACES_CHANGED_EVENT], Math.max(1_000, since + JOIN_AWAY_MINUTE_MS - Date.now()), ctx.signal, 'das Testhaus kam unter dem Prüf-Profil nicht an (60 s)');
      // The mark goes a moment after the house is laid down; without the house it was a no.
      if (!isIn(p)) throw new Error('die Anfrage wurde abgelehnt');
      const ms = Date.now() - since;
      if (sp.channels.length) await waitFor(() => chats() > 0, [SPACES_CHANGED_EVENT], JOIN_AWAY_MINUTE_MS, ctx.signal, 'im Haus, aber ohne seine Chats (60 s)');
      stillAway('im Haus');
      testhausDiag(`join-founder-away:in ${p.k} ${Math.round(ms / 1000)}s`, sp.id);
      return ms;
    };
    /** The plain member lists the newcomer under the name it gave. */
    const memberSees = async (p: Probe) => {
      await say(member, joinAwayNonce.joiner(nonce, p.k), joinerText(p.deviceId, p.name));
      await wordOk(member, joinAwayNonce.seen(nonce, p.k), JOIN_AWAY_MINUTE_MS + 30_000, 'sagte nicht, ob der Neue in seiner Liste steht');
      stillAway('mit Namen beim Mitglied');
    };
    /** The probe profile leaves the house and is forgotten, its keys and an open request mark too. */
    const profileGoes = async () => {
      const p = profile as Probe | null;
      if (!p) return;
      profile = null;
      try {
        if (isIn(p)) await leaveHere();
      } finally {
        forgetIdentity(p.id);
        dropIdentityKeys(p.id);
        if (asked()) removePendingRequest(sp.id);
        testhausDiag(`join-founder-away:gone ${p.k}`, sp.id);
      }
    };
    const endPartners = async () => {
      for (const p of [admin, member]) await say(p, joinAwayNonce.end(nonce), 'Ende').catch(() => {});
    };
    const withCode = async (k: number, code: string): Promise<number> => {
      const p = await newProfile(k);
      const ms = await comesIn(p, await knock(p, code));
      if (loadSpaces().find((s) => s.id === sp.id)?.founderId !== sp.founderId) throw new Error('im Haus des Neuen steht ein anderer als Gründer');
      await memberSees(p);
      await profileGoes();
      return ms;
    };
    /** A request without a code, until the admin's device shows it under the newcomer's name. */
    const asksAdmin = async (p: Probe, k: number) => {
      await knock(p);
      await say(admin, joinAwayNonce.joiner(nonce, k), joinerText(p.deviceId, p.name));
      await wordOk(admin, joinAwayNonce.request(nonce, k), JOIN_AWAY_MINUTE_MS + 30_000, 'sagte nicht, ob die Anfrage bei ihm steht');
      stillAway('beim Admin gezeigt');
      if (isIn(p)) throw new Error('der Neue ist im Haus, bevor jemand zugestimmt hat');
    };

    let founderCode = '';
    let adminCode = '';
    try {
      await ctx.step('line', () => testhausLine(sp.id, ctx.signal));
      await ctx.step('order', async () => {
        await sendText(founder.deviceId, testText(JOIN_AWAY_SCENARIO, nonce));
        founderCode = await word(founder, joinAwayNonce.code(nonce), JOIN_AWAY_FREE_WAIT_MS + 60_000, 'hat keinen Code gesagt');
        await sendText(member.deviceId, testText(JOIN_AWAY_LOOK_SCENARIO, nonce));
        await sendText(admin.deviceId, testText(JOIN_AWAY_ADMIN_SCENARIO, nonce));
        adminCode = await word(admin, joinAwayNonce.code(nonce), 2 * 60_000 + 30_000, 'hat keinen Code gesagt');
        if (!founderCode || !adminCode) throw new Error('ein Einladungscode kam leer an');
      });
      await ctx.step('leave', async () => {
        await leaveHere();
        leftMain = true;
        await say(founder, joinAwayNonce.left(nonce), 'ausgetreten');
        await word(founder, joinAwayNonce.away(nonce), 3 * 60_000, 'sagte nicht „weg"');
        founderBackAt = Date.now() + JOIN_AWAY_FOUNDER_MS - 10_000;
        await pause(GONE_WAIT_MS, ctx.signal);
      });
      await ctx.step('founder-code', async () => { figures.founderCodeMs = await withCode(1, founderCode); });
      await ctx.step('admin-code', async () => { figures.adminCodeMs = await withCode(2, adminCode); });
      await ctx.step('admin-sees', async () => {
        const p = await newProfile(3);
        await asksAdmin(p, 3);
        await say(member, joinAwayNonce.look(nonce, 3), 'siehst du eine Anfrage?');
        await wordOk(member, joinAwayNonce.looked(nonce, 3), JOIN_AWAY_MINUTE_MS, 'sagte nicht, ob es eine Anfrage sieht');
        if (isIn(p)) throw new Error('der Neue ist im Haus, bevor jemand zugestimmt hat');
      });
      await ctx.step('admin-lets-in', async () => {
        const p = profile as Probe | null;
        if (!p) throw new Error('kein Prüf-Profil');
        const at = Date.now();
        await say(admin, joinAwayNonce.decide(nonce, 3), 'approve');
        figures.admitMs = await comesIn(p, at);
        await wordOk(admin, joinAwayNonce.decided(nonce, 3), JOIN_AWAY_MINUTE_MS, 'sagte nichts zu seiner Zusage');
        await memberSees(p);
        await profileGoes();
      });
      await ctx.step('admin-declines', async () => {
        const p = await newProfile(4);
        await asksAdmin(p, 4);
        await say(admin, joinAwayNonce.decide(nonce, 4), 'reject');
        await wordOk(admin, joinAwayNonce.decided(nonce, 4), JOIN_AWAY_MINUTE_MS, 'sagte nichts zu seiner Absage');
        await waitFor(() => !asked(), [SPACES_CHANGED_EVENT], JOIN_AWAY_MINUTE_MS, ctx.signal, 'die Absage des Admins kam beim Neuen nicht an (60 s)');
        if (isIn(p)) throw new Error('abgelehnt, aber trotzdem im Haus');
        stillAway('abgelehnt');
      });
      await ctx.step('stays-open', async () => {
        const p = profile as Probe | null;
        if (!p) throw new Error('kein Prüf-Profil');
        // The first answer is acknowledged at the server before the same profile asks again.
        await pause(3_000, ctx.signal);
        await asksAdmin(p, 5);
        await say(founder, joinAwayNonce.open(nonce), p.deviceId);
        const heard = () => partnerSaid(founder.deviceId, joinAwayNonce.back(nonce)) ?? partnerSaid(founder.deviceId, nonce);
        await waitFor(() => heard() !== null || isIn(p) || !asked(), [...CHAT_EVENTS, SPACES_CHANGED_EVENT],
          Math.max(0, founderBackAt - Date.now()) + JOIN_AWAY_BACK_WAIT_MS, ctx.signal, `${TESTHAUS_FOUNDER_ROLE} meldete sich nach seiner Abwesenheit nicht zurück`);
        if (isIn(p)) throw new Error('ohne Code und ohne Zusage im Haus');
        if (heard() === null) throw new Error('die Anfrage wurde beantwortet, bevor der Gründer zurück war');
        const said = (partnerSaid(founder.deviceId, joinAwayNonce.back(nonce)) ?? partnerSaid(founder.deviceId, nonce) ?? '').trim();
        if (said !== 'offen') throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
        await say(founder, joinAwayNonce.decline(nonce), 'bitte ablehnen');
        await waitFor(() => !asked(), [SPACES_CHANGED_EVENT], 2 * JOIN_AWAY_MINUTE_MS, ctx.signal, 'die Absage des Gründers kam beim Neuen nicht an');
      });
      reachedEnd = true;
    } finally {
      ctx.figures?.(figures);
      await endPartners();
      // After a red the profile still goes, and the founder puts everything back
      // on this word (J's main identity in the house too, when it had left) —
      // not awaited past the run, the red stays the step that failed.
      if (!reachedEnd) {
        if (leftMain) await profileGoes().catch(() => testhausDiag('join-founder-away:return-failed', sp.id));
        await say(founder, joinAwayNonce.gone(nonce), made.join(',') || '-').catch(() => {});
      }
    }
    await ctx.step('back', async () => {
      await profileGoes();
      await say(founder, joinAwayNonce.gone(nonce), made.join(',') || '-');
      await waitFor(() => hasReceipt(founder.deviceId, nonce) || partnerSaid(founder.deviceId, nonce) !== null, CHAT_EVENTS, 10 * 60_000, ctx.signal, `${TESTHAUS_FOUNDER_ROLE} gab keine Quittung`);
      const said = partnerSaid(founder.deviceId, nonce);
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
      await waitFor(() => testhausHas(sp.id, identity.deviceId), [SPACES_CHANGED_EVENT], 120_000, ctx.signal, 'J steht unter seiner Hauptidentität nicht wieder im Testhaus — house.testhaus holt es nach');
    });
  },
});
