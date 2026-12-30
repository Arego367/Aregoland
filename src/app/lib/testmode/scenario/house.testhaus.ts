import { scenarioOf, type ScenarioContext } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { TESTHAUS_FOUNDER_ROLE, TESTHAUS_NAME } from '@/app/lib/testmode/roles-api';
import { sweepTesthausStrangers, sweepText } from '@/app/lib/testmode/testhaus-sweep';
import { isNodeOnline, readSpaceNodes } from '@/app/lib/space-nodes';
import { maintainNodeGrants } from '@/app/lib/node-grant-duty';
import { houseNodeReadersOf } from '@/app/lib/node-sender-keys';
import { getSigningKey } from '@/app/auth/identity';
import { fskLevelsFloor } from '@/app/auth/fsk';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { shortId } from '@/app/lib/diagnostics';
import { newHouseRecord, tryOwnerAuth } from '@/app/lib/house-actions';
import { getTemplate, loadSpaces, memberHasDevice, saveSpaces, type Space } from '@/app/lib/spaces-domain';
import { initSpaceSubscription, setSpaceFskLevels } from '@/app/lib/spaces-api';
import { isScriptRole } from '@/app/lib/testmode/script-roles';
import { STANDING_ROLES } from '@/app/lib/testmode/everyday';
import { CHAT_EVENTS, hasReceipt, isContact, knownRoles, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { TESTHAUS_ENTER_SCENARIO, TESTHAUS_ENTER_WAIT_MS } from '@/app/lib/testmode/testhaus-enter-partner';
import { serverFsk, houseNotSaved, closeTestHouseTidy, partnerSaid, TESTHAUS_LEVELS, standingTesthaus, testhausDiag, testhausHas, testhausLine, testhausTakeIn } from '@/app/lib/testmode/scenario-shared';

/**
 * 6299s: the anchor's answer carries the house's AL-H-ID (1101c) — the app's
 * house screen keeps it on the house (`syncSpaceAnchor`, `alId`), and the
 * page's short name is that id (`buildSitePacket`). The upkeep anchored the
 * Testhaus but dropped the answer, so the Testhaus never had one and its page
 * never left the founder (house.web-events red, „an keinen Knoten"). Kept the
 * same way: `?? kept` — a known id is never lost to an answer without it.
 */
function keepTesthausAlId(house: Space, alId: string | null | undefined): Space {
  if (!alId || house.alId === alId) return house;
  if (!saveSpaces(loadSpaces().map((s) => (s.id === house.id ? { ...s, alId } : s)))) throw houseNotSaved();
  testhausDiag('al-id-kept', house.id);
  return { ...house, alId };
}

/** A member this long in the house without its Welcome is a fault, not a wait. */
const TESTHAUS_WELCOME_MS = 2 * 60 * 60_000;

/** How long the founder waits for its app to take a missing member into the group (its look comes every 3 minutes). */
const TESTHAUS_LEAF_WAIT_MS = 200_000;

/**
 * 6525l (Aras Q1777, P186): the standing Testhaus runs on MLS — the
 * encryption of large houses — although it stands far below the threshold
 * (1000), so a member joining while the founder is away is taken into the
 * house group by the node (6.27, 3510dd). Only this one house: the founder
 * runs the switch for it alone (`runMlsBootstrapForSpace` with
 * `belowThreshold`), the device's threshold stays, no other house switches.
 * The switch cannot be taken back (Aras knew it, Q1777). On the founder:
 * switched once and locked (`encryptionProtocol` 'mls', `testhaus:mls-switched`);
 * green when its copy says MLS, it holds the group and every member has a leaf (7095). On a member: green
 * when its copy says MLS (the founder's sync or the node carry the mark,
 * 6553) and it holds the group; while the mark or its Welcome has not come
 * yet the step is skipped with that reason (`testhaus:mls-waiting`), red once it
 * has been a member for two hours (7095).
 */
/** 6527n: a standing role runs all the time; any other is woken for a check and sleeps again. */
const isStanding = (role: string): boolean => (STANDING_ROLES as readonly string[]).includes(role);

/**
 * 6527n: a role that is not a standing one asks the founder in
 * (testhaus-enter-partner.ts), whose own list names only roles awake.
 * Answers the house as it stands here then.
 */
async function enterTesthaus(ctx: ScenarioContext, founderId: string): Promise<Space> {
  const { identity } = getTestBridge();
  if (!isContact(founderId)) throw new Error(`${TESTHAUS_FOUNDER_ROLE} ist kein Kontakt — connection.contacts legt den Kontakt an`);
  const nonce = newNonce();
  await sendText(founderId, testText(TESTHAUS_ENTER_SCENARIO, nonce));
  await waitFor(() => hasReceipt(founderId, nonce) || partnerSaid(founderId, nonce) !== null,
    CHAT_EVENTS, TESTHAUS_ENTER_WAIT_MS, ctx.signal, `${TESTHAUS_FOUNDER_ROLE} antwortete nicht auf die Bitte, ins Testhaus aufgenommen zu werden`);
  if (!hasReceipt(founderId, nonce)) throw new Error(`nicht im Testhaus: ${partnerSaid(founderId, nonce)}`);
  const sp = standingTesthaus(founderId);
  if (!sp || !testhausHas(sp.id, identity.deviceId)) throw new Error('der Gründer nahm dieses Gerät auf, aber das Testhaus steht hier nicht');
  testhausDiag('entered', sp.id);
  return sp;
}

async function testhausMls(ctx: ScenarioContext, sp: Space): Promise<void> {
  const { identity } = getTestBridge();
  const groupHere = async () => {
    const signal = await import('@/app/lib/signal');
    const { hausSignalScope } = await import('@/app/lib/identities/haus-identity');
    const { registrationId } = await signal.initializeSignal(hausSignalScope(sp.id));
    const { hasGroupForSpace } = await import('@/app/lib/mls/group-manager');
    return hasGroupForSpace(sp.id, registrationId);
  };
  if (ctx.role !== TESTHAUS_FOUNDER_ROLE) {
    const now = loadSpaces().find((s) => s.id === sp.id) ?? sp;
    if (now.encryptionProtocol !== 'mls' || !(await groupHere())) {
      testhausDiag('mls-waiting', sp.id);
      // 7095: a Welcome comes within minutes of joining; one still missing after hours will not come by itself.
      const mine = now.members.find((m) => memberHasDevice(m, identity.deviceId));
      const since = Date.parse(mine?.joinedAt ?? '');
      if (isStanding(ctx.role) && now.encryptionProtocol === 'mls' && Date.now() - since > TESTHAUS_WELCOME_MS) {
        await ctx.step('mls', async () => {
          throw new Error(`dieses Gerät ist seit ${new Date(since).toISOString()} im Testhaus, hält aber die Hausgruppe nicht: das Willkommen des Gründers kam nie an — es kann keinen Beitrag des Hauses öffnen`);
        });
        return;
      }
      ctx.skip('mls', now.encryptionProtocol !== 'mls'
        ? "this device's copy of the Testhaus does not say MLS yet — the founder's sync or the node brings the mark"
        : 'the Testhaus runs on MLS, this device waits for its Welcome into the group');
      return;
    }
    await ctx.step('mls', async () => { testhausDiag('mls', sp.id); });
    return;
  }
  await ctx.step('mls', async () => {
    const now = loadSpaces().find((s) => s.id === sp.id) ?? sp;
    if (now.encryptionProtocol !== 'mls') {
      const { runMlsBootstrapForSpace } = await import('@/app/lib/mls/auto-switch');
      const r = await runMlsBootstrapForSpace({ space: now as never, identity: hausIdentity(sp.id) ?? identity, belowThreshold: true });
      if (!(await groupHere())) throw new Error(`der Wechsel des Testhauses auf MLS kam nicht zustande (${r.reason})`);
      if (!saveSpaces(loadSpaces().map((s) => (s.id === sp.id ? { ...s, encryptionProtocol: 'mls' as const } : s)))) throw houseNotSaved();
      testhausDiag(`mls-switched:${r.addedDevices ?? 0}`, sp.id);
      return;
    }
    if (!(await groupHere())) throw new Error('das Testhaus steht auf MLS, aber der Gründer hält die Gruppe nicht');
    // 7095: every member has its leaf. The app's own duty puts it there (`use-mls-group-duty.ts`,
    // every 3 minutes on any screen); this step only looks, it takes nobody in.
    const { listGroupMemberIdentities } = await import('@/app/lib/mls/group-manager');
    const { getMlsRegistrationId } = await import('@/app/lib/mls');
    const registrationId = await getMlsRegistrationId(sp.id);
    // 6527n: a role asleep gives no key package; its leaf comes when it is awake.
    const asleep = new Set((await knownRoles()).filter((p) => p.asleep).map((p) => p.deviceId));
    const outside = async () => {
      const leaves = await listGroupMemberIdentities(sp.id, registrationId);
      return (loadSpaces().find((s) => s.id === sp.id) ?? sp).members.filter((m) => ![...asleep].some((id) => memberHasDevice(m, id))).map((m) => m.deviceId).filter((id) => !leaves.includes(id));
    };
    const until = Date.now() + TESTHAUS_LEAF_WAIT_MS;
    let missing = await outside();
    while (missing.length && Date.now() < until && !ctx.signal.aborted) {
      await new Promise((r) => setTimeout(r, 5_000));
      missing = await outside();
    }
    if (missing.length) {
      const known = await partners();
      const names = missing.map((id) => known.find((p) => p.deviceId === id)?.role ?? id.slice(0, 8)).join(', ');
      testhausDiag(`mls-outside:${names}`, sp.id);
      throw new Error(`in der Hausgruppe fehlen ${names}: sie können keinen Beitrag des Testhauses öffnen (${TESTHAUS_LEAF_WAIT_MS / 1000} s gewartet; die App des Gründers nimmt sie auf, sobald sie ein Schlüsselpaket von ihnen hat)`);
    }
    testhausDiag('mls', sp.id);
  });
}

export default scenarioOf({
  id: 'house.testhaus',
  texts: {
    title: 'Stehendes Testhaus pflegen',
    steps: {
      house: 'Das Testhaus steht (sonst gründet Chrome (Laptop) es neu)',
      level: 'Das Testhaus gilt ab 6 Jahren',
      node: 'Der Testknoten ist dem Haus zugeordnet und erreichbar',
      members: 'Jede Testrolle ist Mitglied',
      line: 'Die Leitung dieses Geräts zum Knoten steht',
      mls: 'Das Testhaus läuft auf MLS und dieses Gerät ist in der Gruppe',
    },
  },
  // 5794e: the founder may take several roles in at once (each up to 150 s + 120 s);
  // 7095: then up to 200 s for the last leaf in the house's group.
  timeoutMs: 580_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    if (ctx.role !== TESTHAUS_FOUNDER_ROLE) {
      for (const step of ['house', 'level', 'node']) ctx.skip(step, `the founder (${TESTHAUS_FOUNDER_ROLE}) keeps them`);
      // 6816a: the founder moved from chrome-laptop to edge-laptop. A device that founded
      // the Testhaus before closes its own one, so no role stands in two of them.
      const former = standingTesthaus(identity.deviceId);
      if (former) {
        const r = await closeTestHouseTidy(hausIdentity(former.id) ?? identity, former);
        testhausDiag(`former-closed:${r}`, former.id);
      }
      const founder = (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
      let sp = founder ? standingTesthaus(founder.deviceId) : null;
      if (founder && !isStanding(ctx.role) && !isScriptRole(ctx.role) && !(sp && testhausHas(sp.id, identity.deviceId))) {
        sp = await ctx.step('members', () => enterTesthaus(ctx, founder.deviceId));
        await ctx.step('line', () => testhausLine(sp!.id, ctx.signal));
        await testhausMls(ctx, sp);
        return;
      }
      if (!sp || !testhausHas(sp.id, identity.deviceId)) {
        testhausDiag('not-member', sp?.id);
        ctx.skip('members', `not yet a member — ${TESTHAUS_FOUNDER_ROLE} takes this device in on its own run`);
        ctx.skip('line', 'no line without membership');
        ctx.skip('mls', 'no group without membership');
        return;
      }
      const house = sp;
      await ctx.step('members', async () => {
        testhausDiag('member', house.id);
      });
      await ctx.step('line', () => testhausLine(house.id, ctx.signal));
      await testhausMls(ctx, house);
      return;
    }
    let founded = 0;
    let levelSet = 0;
    const house = await ctx.step('house', async () => {
      const kept = standingTesthaus(identity.deviceId);
      if (kept) {
        // Anchored again as the app does at every start — a lost anchor comes back here.
        const auth = tryOwnerAuth(identity);
        if (!auth) throw new Error('dieses Gerät kann nicht unterschreiben');
        const anchored = await initSpaceSubscription(kept.id, identity.deviceId, auth, kept.name, { anchoredBefore: !!kept.alId });
        if (!anchored.ok) throw new Error(`der Server nahm den Gründer-Anker des Testhauses nicht an (${anchored.reason}${anchored.status ? ` ${anchored.status}` : ''})`);
        return keepTesthausAlId(kept, anchored.state.al_id);
      }
      const fsk = await serverFsk(identity);
      if (fsk < 18) throw new Error(`dieses Gerät steht auf Stufe ${fsk} — das Testhaus gründet ein Gerät der Stufe 18`);
      const auth = tryOwnerAuth(identity);
      if (!auth) throw new Error('dieses Gerät kann nicht unterschreiben');
      const tmpl = getTemplate('community');
      const sp = await newHouseRecord({
        founderId: identity.deviceId, name: TESTHAUS_NAME, description: 'Das stehende Haus der Testgeräte auf dev (5794).', template: 'community',
        color: tmpl.gradient, tags: [],
        features: { ...tmpl.defaultFeatures, publicVisibility: false },
      });
      if (!saveSpaces([...loadSpaces(), sp])) throw houseNotSaved();
      const anchored = await initSpaceSubscription(sp.id, identity.deviceId, auth, sp.name, { anchoredBefore: false });
      if (!anchored.ok) throw new Error(`der Server nahm den Gründer-Anker nicht an (${anchored.reason}${anchored.status ? ` ${anchored.status}` : ''})`);
      founded = 1;
      keepTesthausAlId(sp, anchored.state.al_id);
      testhausDiag('founded', sp.id);
      return sp;
    });
    await ctx.step('level', async () => {
      const now = loadSpaces().find((s) => s.id === house.id) ?? house;
      const want = JSON.stringify(TESTHAUS_LEVELS);
      if (JSON.stringify(now.fskLevels ?? []) === want) return;
      const auth = tryOwnerAuth(identity);
      if (!auth) throw new Error('dieses Gerät kann nicht unterschreiben');
      const res = await setSpaceFskLevels(house.id, identity.deviceId, TESTHAUS_LEVELS, auth);
      if (!res.ok) throw new Error(`der Server nahm die Stufen 6/12/16/18 nicht an (${res.error})`);
      if (JSON.stringify(res.fsk_stufen) !== want) throw new Error(`der Server führt die Stufen ${JSON.stringify(res.fsk_stufen)} statt ${want}`);
      if (!saveSpaces(loadSpaces().map((s) => (s.id === house.id ? { ...s, fskLevels: res.fsk_stufen, fsk: fskLevelsFloor(res.fsk_stufen) } : s)))) throw houseNotSaved();
      levelSet = 1;
      testhausDiag('level-set', house.id);
    });
    let granted = 0;
    await ctx.step('node', async () => {
      const read = () => readSpaceNodes(house.id, identity.deviceId, getSigningKey(identity), identity.publicKeyJwk);
      const houseWide = (list: Awaited<ReturnType<typeof read>>) => (list ?? []).filter((n) => n.status === 'active' && (n.kind ?? 'main') === 'main' && !n.scoped_rooms?.length);
      const before = await read();
      if (before === null) throw new Error('die Knotenliste des Testhauses war nicht lesbar');
      if (!houseWide(before).length) {
        testhausDiag('node-missing', house.id);
        throw new Error('dem Testhaus ist kein Knoten für das ganze Haus gekoppelt — koppeln wie Karte 6.73 „Pairing the test node" (house.testhaus-pair)');
      }
      // The founder's own duty signs what is missing, as the app does after a pairing.
      const duty = await maintainNodeGrants(house.id, identity, { force: true });
      if (duty.unread) throw new Error('die Vollmacht-Pflicht konnte die Knotenliste nicht lesen');
      granted = duty.signed;
      if (duty.signed) testhausDiag('node-granted', house.id);
      const node = houseWide(await read())[0];
      if (!node) throw new Error('der Knoten verschwand während der Vollmacht');
      const missing: string[] = [];
      if (node.grant_issued_at == null) missing.push('der Server hält keine Vollmacht');
      if (!houseNodeReadersOf(house.id).includes(node.id)) missing.push('das Haus auf diesem Gerät nennt ihn nicht als Leser');
      if (!node.house_line?.url) missing.push('er nennt keine Hausleitung');
      if (!isNodeOnline(node)) missing.push('er ist nicht online');
      if (missing.length) {
        testhausDiag('node-incomplete', house.id);
        throw new Error(`der Testknoten (${shortId(node.id)}): ${missing.join(', ')}`);
      }
    });
    let joined = 0;
    let declined = 0;
    let removed = 0;
    await ctx.step('members', async () => {
      // 6525co: requests and members no role has (dead probe profiles) go first.
      const swept = await sweepTesthausStrangers(house.id);
      declined = swept.declined;
      removed = swept.removed;
      if (declined || removed) testhausDiag(`swept:${declined}/${removed}`, house.id);
      const roles = (await partners()).filter((p) => p.role !== TESTHAUS_FOUNDER_ROLE && !isScriptRole(p.role));
      const missing = roles.filter((p) => !testhausHas(house.id, p.deviceId));
      if (!missing.length) {
        if (swept.problems.length) throw new Error(`Aufräumen des Testhauses: ${sweepText(swept)}`);
        return;
      }
      const failed = missing.filter((p) => !isContact(p.deviceId)).map((p) => `${p.role}: kein Kontakt des Gründers`);
      const asked = missing.filter((p) => isContact(p.deviceId));
      const results = await Promise.allSettled(asked.map((p) => testhausTakeIn(identity, house, p, ctx.signal)));
      results.forEach((r, i) => {
        const role = asked[i].role;
        if (r.status === 'fulfilled') {
          joined++;
          testhausDiag(`member-joined:${role}`, house.id);
        } else {
          failed.push(`${role}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
        }
      });
      if (failed.length) {
        testhausDiag(`members-missing:${failed.map((f) => f.split(':')[0]).join(',')}`, house.id);
        throw new Error(`nicht im Testhaus: ${failed.join('; ')}`);
      }
      if (swept.problems.length) throw new Error(`Aufräumen des Testhauses: ${sweepText(swept)}`);
    });
    await ctx.step('line', () => testhausLine(house.id, ctx.signal));
    await testhausMls(ctx, house);
    ctx.figures?.({ founded, levelSet, granted, joined, declined, removed });
  },
});
