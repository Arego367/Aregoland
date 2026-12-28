import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { isLinkedChildSelfDetermined, isMyChild } from '@/app/lib/guardian-children';
import { VIRTUAL_HOST_ROLE } from '@/app/lib/testmode/virtual-accounts';
import { SCRIPT_CHILD_ROLE } from '@/app/lib/testmode/script-roles';
import { GUARDIAN_RELAY_ACK_WAIT_MS, GUARDIAN_RELAY_SCENARIO } from '@/app/lib/testmode/guardian-relay-partner';
import { CHAT_EVENTS, hasReceipt, isContact, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { partnerSaid } from '@/app/lib/testmode/scenario-shared';

/**
 * 4014az (card 4 4.38, the sealed child→guardian bridge): one report of the
 * server child `skript-kind` reaches this guardian device and comes back
 * acknowledged — the whole way a child's report goes: the child's queue
 * (`sendGuardianRelay`), sealed for every known guardian device, the server's
 * `guardian_relay` → `child_guardian_relay`, opened and filed here
 * (`handleGuardianRelay`), the signed receipt back to the child, booked in its
 * queue. The child's half (guardian-relay-partner.ts) sends a withdrawal of a
 * group wish no wish ever had: a real kind of the bridge that leaves nothing
 * on either screen.
 *
 * Never in the round (`onOrder`) — the child's page must be online
 * (`server-child.mjs hold`), then the tester starts it on elternteil:
 *   kz-host action app dev-testauftrag elternteil family.guardian-relay
 * The child is linked first by `family.child-setup`.
 *
 * Steps: `linked` — skript-kind is a contact and this account's child below
 * 12 (from 12 nothing goes to a guardian, 3023) · `relay` — the child's receipt
 * comes back only after a guardian device acknowledged its report; its trail
 * names what stopped it (not queued, no receipt in 2 min).
 */
export default scenarioOf({
  id: 'family.guardian-relay',
  texts: {
    title: 'Meldung des Kindes an den Verwalter',
    steps: {
      linked: 'Kind ist verknüpft und unter 12',
      relay: 'Meldung des Kindes kommt an und wird quittiert',
    },
  },
  onOrder: true,
  timeoutMs: GUARDIAN_RELAY_ACK_WAIT_MS + 3 * 60_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    const child = await ctx.step('linked', async () => {
      const p = (await partners()).find((x) => x.role === SCRIPT_CHILD_ROLE);
      if (!p) throw new Error(`die Rolle ${SCRIPT_CHILD_ROLE} ist nicht vergeben — erst \`node scripts/devices/server-child.mjs setup\``);
      if (!isContact(p.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} ist auf diesem Gerät kein Kontakt — erst family.child-setup`);
      if (!isMyChild(p.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} ist nicht als Kind dieses Kontos verknüpft — erst family.child-setup`);
      if (isLinkedChildSelfDetermined(p.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} steht hier auf Stufe 12 oder höher — ab 12 geht nichts an den Verwalter; das Konto neu einrichten`);
      return p;
    });
    await ctx.step('relay', async () => {
      const nonce = newNonce();
      await sendText(child.deviceId, testText(GUARDIAN_RELAY_SCENARIO, nonce));
      const waitMs = GUARDIAN_RELAY_ACK_WAIT_MS + 60_000;
      try {
        await waitFor(() => hasReceipt(child.deviceId, nonce) || partnerSaid(child.deviceId, nonce) !== null, CHAT_EVENTS, waitMs, ctx.signal, `${SCRIPT_CHILD_ROLE} hat nicht geantwortet`);
      } catch {
        throw new Error(`${SCRIPT_CHILD_ROLE} hat nicht geantwortet (${Math.round(waitMs / 1000)} s gewartet — läuft \`server-child.mjs hold\`?)`);
      }
      const said = partnerSaid(child.deviceId, nonce);
      if (!hasReceipt(child.deviceId, nonce)) throw new Error(`${SCRIPT_CHILD_ROLE}: ${said}`);
    });
  },
});
