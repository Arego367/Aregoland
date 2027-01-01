import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { isLinkedChildSelfDetermined, isMyChild } from '@/app/lib/guardian-children';
import { issueChildLinkTicket } from '@/app/lib/child-link-tickets';
import { confirmChildLinkRequest, loadIncomingChildLinkRequests } from '@/app/lib/child-link-requests';
import { sendGuardianSettingToChildDevices } from '@/app/lib/guardian-settings-send';
import { writeGuardianSettingsMirror } from '@/app/lib/guardian-mirror';
import { childLinkText } from '@/app/lib/testmode/child-link-partner';
import { createChildLinkPayload } from '@/app/auth/identity';
import { VIRTUAL_HOST_ROLE } from '@/app/lib/testmode/virtual-accounts';
import { SCRIPT_CHILD_ROLE } from '@/app/lib/testmode/script-roles';
import { isContact, newNonce, partners, sendText } from '@/app/lib/testmode/peer';
import { pollFor, partnerSaid, linkedChildRows } from '@/app/lib/testmode/scenario-shared';

/**
 * 3964i (card 2 2.5.3a, 2.5.14; P152's child): the server child `skript-kind`
 * (scripts/devices/server-child.mjs) becomes elternteil's child below 12 —
 * the way a guardian and a child do it, with no hand on either device.
 *
 * Never in the round (`onOrder`) — the tester starts it on elternteil while
 * `server-child.mjs hold` keeps the child's page online:
 *   kz-host action app dev-testauftrag elternteil family.child-setup
 *
 * Steps: `partner` — the role skript-kind is held (5735: no contact needed —
 * a fresh child stands at 0 and may ask nobody, 441i; the guardian's code and
 * the link make the contact) · `ticket` — „Kind hinzufügen": a one-time part
 * (`issueChildLinkTicket`) in this device's stamped code
 * (`createChildLinkPayload`); none while the child's request already waits ·
 * `request` — the signed request arrives through this device's receive gate
 * (`loadIncomingChildLinkRequests`). A child that is a contact gets the code
 * as `[Testlauf-Kind]`, whose partner half asks to be linked as its
 * „Verknüpfen" does (child-link-partner.ts); no answer in time names the code.
 * 5735: a child that is no contact (every fresh one, at 0) cannot get a text —
 * the run ends at once naming the code for `server-child.mjs link <code>` (the
 * child's „Kein QR? Code eingeben", as a person types it), and the next run
 * finds the request waiting · `confirm` — the guardian's own yes (`confirmChildLinkRequest`,
 * 2.5.3a), the server's list then names the child · `level` — a child at 0
 * gets 6, the guardian's level choice (`sendGuardianSettingToChildDevices`
 * 'fsk', as FamilyTab's `pushFskLevel`); one at 12 or above is named — from 12
 * no guardian sets a level any more (`child_self_verified`), its account has
 * to be set up anew · `linked` — `isMyChild` and not
 * `isLinkedChildSelfDetermined`, and (5735) the child a contact here — the
 * family cards both sides hand over at the link (`handFamilyCardAtLink`),
 * which the scenarios with this child need. A child linked below 12 already passes
 * every step: nothing is issued, sent or set again.
 */
const CHILD_CONTACT_WAIT_MS = 2 * 60_000;

const CHILD_SETUP_WAIT_MS = 5 * 60_000;

const CHILD_SETUP_LEVEL = 6;

export default scenarioOf({
  id: 'family.child-setup',
  texts: {
    title: 'Skript-Kind verknüpfen',
    steps: {
      partner: 'Skript-Kind-Rolle ist vergeben',
      ticket: 'Verknüpfungscode ausstellen',
      request: 'Bitte des Kindes kommt an',
      confirm: 'Verwalter bestätigt selbst',
      level: 'Stufe unter 12',
      linked: 'Kind verknüpft, unter 12, Kontakt',
    },
  },
  onOrder: true,
  timeoutMs: CHILD_SETUP_WAIT_MS + 5 * 60_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    const { identity } = getTestBridge();
    const child = await ctx.step('partner', async () => {
      const p = (await partners()).find((x) => x.role === SCRIPT_CHILD_ROLE);
      if (!p) throw new Error(`die Rolle ${SCRIPT_CHILD_ROLE} ist nicht vergeben — erst \`node scripts/devices/server-child.mjs setup\``);
      return p;
    });
    const groupOf = (rows: Awaited<ReturnType<typeof linkedChildRows>>) => {
      const row = rows.find((r) => r.child_id === child.deviceId);
      return row ? rows.filter((r) => (r.group_id ?? r.child_id) === (row.group_id ?? row.child_id)) : [];
    };
    const linkedBefore = groupOf(await linkedChildRows(identity)).length > 0;
    let nonce = '';
    let code = '';
    const waiting = () => loadIncomingChildLinkRequests().find((r) => r.childId === child.deviceId) ?? null;
    await ctx.step('ticket', async () => {
      if (linkedBefore || waiting()) return;
      const issued = issueChildLinkTicket();
      if (!issued.stored) throw new Error('der Einmal-Teil ließ sich nicht ablegen — der Code wäre tot (Speicher voll?)');
      code = createChildLinkPayload(identity, issued.ticket);
      nonce = newNonce();
    });
    const req = await ctx.step('request', async () => {
      if (linkedBefore) return null;
      if (waiting()) return waiting();
      if (!isContact(child.deviceId)) {
        throw new Error(`${SCRIPT_CHILD_ROLE} ist kein Kontakt (ein neues Kind-Konto steht auf Stufe 0 und fragt niemanden) — den Code beim Kind eingeben: \`server-child.mjs link ${code}\`, dann family.child-setup neu (unter \`hold\`)`);
      }
      await sendText(child.deviceId, childLinkText(nonce, code));
      const came = await pollFor(async () => !!waiting() || partnerSaid(child.deviceId, nonce) !== null, CHILD_SETUP_WAIT_MS, ctx.signal);
      const said = partnerSaid(child.deviceId, nonce);
      if (said !== null && !waiting()) throw new Error(`${SCRIPT_CHILD_ROLE}: ${said}`);
      if (!came) throw new Error(`keine Verknüpfungs-Bitte von ${SCRIPT_CHILD_ROLE} (${Math.round(CHILD_SETUP_WAIT_MS / 60_000)} min gewartet — läuft \`server-child.mjs hold\`?). Von Hand: \`server-child.mjs link ${code}\`, dann neu starten`);
      return waiting();
    });
    await ctx.step('confirm', async () => {
      if (!req) return;
      const r = await confirmChildLinkRequest(identity, req);
      if (!r.ok) throw new Error(`der Server nahm die Bestätigung nicht an (${r.status} ${r.errorCode})`);
      const listed = await pollFor(async () => groupOf(await linkedChildRows(identity)).length > 0, 30_000, ctx.signal);
      if (!listed) throw new Error(`nach der Bestätigung nennt der Server ${SCRIPT_CHILD_ROLE} nicht unter den eigenen Kindern`);
    });
    await ctx.step('level', async () => {
      const group = groupOf(await linkedChildRows(identity));
      if (!group.length) throw new Error(`${SCRIPT_CHILD_ROLE} steht nicht unter den eigenen Kindern`);
      const level = Math.max(...group.map((r) => r.fsk_stufe ?? 0));
      if (level >= 12) throw new Error(`${SCRIPT_CHILD_ROLE} steht auf Stufe ${level} — ab 12 setzt kein Verwalter die Stufe mehr; das Konto neu einrichten (freigeben, \`server-child.mjs setup\`)`);
      if (level > 0) return;
      const ts = new Date().toISOString();
      writeGuardianSettingsMirror(child.deviceId, { fsk: { level: CHILD_SETUP_LEVEL, ts } }, ts);
      const sent = await sendGuardianSettingToChildDevices(identity, group.map((r) => r.child_id), 'fsk', 'update',
        JSON.stringify({ level: CHILD_SETUP_LEVEL, ts }), { fsk_level: CHILD_SETUP_LEVEL }, ts);
      if (sent.refusalCode) throw new Error(`der Server nahm die Stufe nicht an (${sent.refusalCode})`);
      const set = await pollFor(async () => groupOf(await linkedChildRows(identity)).some((r) => r.fsk_stufe === CHILD_SETUP_LEVEL), 30_000, ctx.signal);
      if (!set) throw new Error(`der Server führt ${SCRIPT_CHILD_ROLE} nach 30 s nicht auf Stufe ${CHILD_SETUP_LEVEL}`);
    });
    await ctx.step('linked', async () => {
      await linkedChildRows(identity);
      if (!isMyChild(child.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} gilt auf diesem Gerät nicht als eigenes Kind`);
      if (isLinkedChildSelfDetermined(child.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} gilt auf diesem Gerät als ab 12`);
      // 5735: the family cards of the link make the contact — the child's comes while its page is online.
      const known = await pollFor(async () => isContact(child.deviceId), CHILD_CONTACT_WAIT_MS, ctx.signal);
      if (!known) throw new Error(`${SCRIPT_CHILD_ROLE} ist verknüpft, aber nach ${CHILD_CONTACT_WAIT_MS / 60_000} min kein Kontakt hier — läuft \`server-child.mjs hold\`?`);
    });
  },
});
