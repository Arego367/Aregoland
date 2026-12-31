import { accountKeyCertPayload } from '@/app/lib/account-key-cert';
import { groupNotMineReasonFrom } from '@/app/lib/group-call-ring-gate';
import { verifyOwnerHandoverChain, type GroupOwnerHandover } from '@/app/lib/group-owner-handover';
import { groupVouchesRule, type GroupMember } from '@/app/lib/menschen-group-members';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { freshAccount, signAs, type VirtualAccount } from '@/app/lib/testmode/virtual-accounts';
import { wireName } from '@/app/lib/shareable-name';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 7277 (cards 4.12, 11.49): the founder of a group left and handed it over.
 * The members who stay are often no contacts of each other — the wall for
 * unknown senders has to know them through the founder's signed handover,
 * else everything between them is acknowledged and dropped. Five made-up
 * people with real keys and real signatures; the app's own check of the chain
 * and its own rules answer. Nothing is stored, nothing is sent.
 */
export default scenarioOf({
  id: 'family.founder-left',
  texts: {
    title: 'Gruppe: Der Gründer geht, die anderen erreichen sich weiter',
    steps: {
      before: 'Vor dem Austritt kennt die Gruppe alle Mitglieder über den Gründer',
      handover: 'Nach der Übergabe kommen der neue Eigentümer und jedes Mitglied weiter durch',
      ring: 'Auch ein Gruppen-Anruf klingelt nach der Übergabe noch',
      second: 'Gibt der neue Eigentümer die Gruppe weiter, gilt das genauso',
      ownerless: 'Ging der Gründer ohne Übergabe, erreichen sich die anderen trotzdem',
      stranger: 'Ein Fremder kommt damit nicht herein',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const [founder, ben, cleo, dora, me, foreign] = await Promise.all(Array.from({ length: 6 }, () => freshAccount()));
    const groupId = `group-testlauf-${crypto.randomUUID()}`;
    const row = (a: VirtualAccount, role: GroupMember['role'] = 'member'): GroupMember => ({ deviceId: a.id, displayName: wireName('Testlauf'), role });

    /** One handover as the leaving owner's device signs it; `signer` = whose device really signs. */
    const link = async (from: VirtualAccount, to: VirtualAccount, at: number, signer = from): Promise<GroupOwnerHandover> => {
      const account = await freshAccount();
      const said = { group_id: groupId, from: from.id, to: to.id, issued_at: at };
      return {
        v: 1, group_id: groupId, from_member_id: from.id, to_member_id: to.id, issued_at: at, account_key_jwk: account.jwk,
        from_identity_public_key_jwk: signer.jwk,
        from_account_key_cert: await signAs(signer, accountKeyCertPayload(account.jwk)),
        sig: await signAs(account, `group-owner-handover|v1|${JSON.stringify(said)}`),
      };
    };
    /** The chain as this device takes it in: checked from the owner its list names. */
    const checked = (raw: GroupOwnerHandover[], owner: VirtualAccount) =>
      verifyOwnerHandoverChain(raw, { groupId, anchor: null, isRoot: (id) => id === owner.id });
    /** Does the wall let `from` through — for somebody whose only contact is `known`? */
    const passes = (from: VirtualAccount, list: GroupMember[], meta: Record<string, unknown>, known: VirtualAccount[]) =>
      groupVouchesRule(from.id, list, meta, [me.id], known.map((a) => a.id));
    const rings = (list: GroupMember[], meta: Record<string, unknown>, known: VirtualAccount[]) => groupNotMineReasonFrom(groupId, me.id, {
      meta: { id: groupId, name: 'Testlauf', ...meta }, members: list, own: [me.id],
      blocked: () => false, removed: () => false, ended: () => false, accountProven: () => false,
      unknown: (id) => !known.some((a) => a.id === id),
    });

    const now = Date.now();
    const benOwns = [row(ben, 'owner'), row(cleo), row(dora), row(me)];
    const cleoOwns = [row(cleo, 'owner'), row(dora), row(me)];
    let first: GroupOwnerHandover[] = [];

    await ctx.step('before', async () => {
      const list = [row(founder, 'owner'), row(ben), row(cleo), row(dora), row(me)];
      for (const m of [founder, ben, cleo, dora]) if (!passes(m, list, {}, [founder])) throw new Error('ein Mitglied gilt schon vor dem Austritt als Fremder');
    });
    await ctx.step('handover', async () => {
      const got = await checked([await link(founder, ben, now - 2000)], founder);
      if (!got) throw new Error('die echte Übergabe des Gründers wird abgelehnt');
      first = got;
      for (const m of [ben, cleo, dora]) {
        if (!passes(m, benOwns, { ownerHandover: got }, [founder])) throw new Error('nach der Übergabe gilt ein Mitglied als Fremder — was es schreibt, wird quittiert und verworfen');
        if (!passes(m, benOwns, { founderProof: { founder_member_id: founder.id, owner_handover: got } }, [founder])) throw new Error('dasselbe in einer Gruppe mit Gründer-Nachweis');
      }
      // The founder is no contact any more, but brought me in as one.
      const arrival = { by: founder.id, byContact: true, at: new Date(now).toISOString() };
      if (!passes(cleo, benOwns, { ownerHandover: got, arrival }, [])) throw new Error('nach dem Löschen des Gründers als Kontakt gilt ein Mitglied als Fremder');
    });
    await ctx.step('ring', async () => {
      const why = rings(benOwns, { ownerHandover: first }, [founder]);
      if (why !== null) throw new Error(`ein Gruppen-Anruf klingelt nach der Übergabe nicht mehr (${why})`);
      if (rings(benOwns, { ownerHandover: first }, []) === null) throw new Error('die Gruppe eines Fremden darf klingeln');
    });
    await ctx.step('second', async () => {
      const got = await checked([...first, await link(ben, cleo, now - 1000)], founder);
      if (got?.length !== 2) throw new Error('die zweite Übergabe wird abgelehnt');
      for (const m of [cleo, dora]) if (!passes(m, cleoOwns, { ownerHandover: got }, [founder])) throw new Error('nach der zweiten Übergabe gilt ein Mitglied als Fremder');
    });
    await ctx.step('ownerless', async () => {
      const list = [row(ben), row(cleo), row(dora), row(me)];
      const meta = { founderProof: { founder_member_id: founder.id } };
      for (const m of [ben, cleo, dora]) if (!passes(m, list, meta, [founder])) throw new Error('ohne Übergabe gilt ein Mitglied als Fremder');
      if (passes(ben, list, meta, [])) throw new Error('die Gruppe eines Fremden ohne Eigentümer bürgt für ihre Mitglieder');
    });
    await ctx.step('stranger', async () => {
      if (passes(foreign, benOwns, { ownerHandover: first }, [founder])) throw new Error('jemand, der nicht in der Gruppe ist, kommt durch');
      if (passes(ben, benOwns, { ownerHandover: first }, [])) throw new Error('eine Gruppe, deren Gründer ich nicht kenne, bürgt für ihre Mitglieder');
      if (passes(ben, benOwns, { ownerHandover: first }, [cleo])) throw new Error('ein einfaches Mitglied, das ich kenne, bürgt für einen fremden Eigentümer');
      if (passes(ben, benOwns, { ownerHandover: first, membershipEndedAt: new Date(now).toISOString() }, [founder])) throw new Error('eine Gruppe, aus der ich entfernt wurde, bürgt noch');
      // A chain that ends at somebody else says nothing about the owner of this list.
      if (passes(foreign, [row(foreign, 'owner'), row(me)], { ownerHandover: first }, [founder])) throw new Error('die Übergabe an jemand anderen öffnet einem fremden Eigentümer die Tür');
      if (await checked([await link(founder, foreign, now - 500, foreign)], founder)) throw new Error('eine gefälschte Übergabe wird angenommen');
    });
  },
});
