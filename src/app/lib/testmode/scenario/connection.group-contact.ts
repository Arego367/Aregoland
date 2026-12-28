import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { groupContactWayOf } from '@/app/lib/group-contact';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { healAskOutcome } from '@/app/lib/contact-pairing';
import { isAccountUnverified, isChildLocked } from '@/app/lib/child-lock';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 6660 (cards 4.9, 4.15, 4.28, 4.29, 4.30): a contact out of a shared group
 * (group-contact-check.ts). `rule` — who gets „Einfügen", who asks the
 * guardians, who meets the wall. `card` — what the guardian's card says of a
 * child's ask out of a group, with and without the group's name. The rest with made-up accounts over the real server, the switch
 * off: a co-member's request `arrives`, a `stranger`'s and a `blocked`
 * member's do not; `accept` connects both sides; a `contact` gets no button;
 * `ask` — one tap sends, `sent` — it stays so when opened anew, `again` — once
 * connected and removed the window offers „Einfügen" at once (7075). The member opens
 * with a seal key only, like a phone with a hardware key: the answer in `accept`
 * must open with the key its request named, and `ask` names this device's own
 * where it has one (6805). On a device
 * whose own account is locked the rest is left out: its strangers' requests go
 * to a real guardian device.
 */
export default scenarioOf({
  id: 'connection.group-contact',
  texts: {
    title: 'Kontakt aus einer gemeinsamen Gruppe',
    steps: {
      rule: 'Ab 12 geht die Anfrage direkt, darunter an die Verwalter',
      card: 'Die Karte beim Verwalter nennt den Grund und die Gruppe',
      arrives: 'Die Anfrage eines Mitglieds kommt an, auch wenn beide Schalter aus sind',
      guardians: 'Ab 12 geht die Anfrage nicht zusätzlich an die Verwalter',
      stranger: 'Die Anfrage eines Fremden ohne gemeinsame Gruppe kommt nicht an',
      blocked: 'Die Anfrage eines blockierten Mitglieds kommt nicht an',
      accept: 'Annehmen verbindet beide Seiten',
      contact: 'Bei einem Kontakt fehlt „Einfügen“',
      ask: 'Ein Tippen auf „Einfügen“ schickt die Anfrage an das Mitglied',
      sent: 'Neu geöffnet steht weiter „Kontaktanfrage gesendet“',
      again: 'Nach „Kontakt entfernen“ steht im Fenster sofort wieder „Einfügen“',
    },
  },
  // 7008: room for the server's brake at three places (60 s, twice 125 s).
  timeoutMs: 420_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('rule', async () => {
      const base = { speaks: true, contact: false, locked: false, guardians: 1, unverified: false, approved: false };
      const cases: [string, Partial<typeof base>, string][] = [
        ['ab 12 mit Verwalter', {}, 'request'],
        ['ohne Verwalter', { guardians: 0 }, 'request'],
        ['schon Kontakt', { contact: true }, 'none'],
        ['spricht in der Gruppe nicht', { speaks: false }, 'none'],
        ['unter 12', { locked: true }, 'ask'],
        ['unter 12, schon Kontakt', { locked: true, contact: true }, 'none'],
        ['unter 12 ohne Verwalter', { locked: true, guardians: 0 }, 'wall'],
        ['Stufe 0 ohne Nachweis', { unverified: true }, 'wall'],
        ['Stufe 0, vom Verwalter erlaubt', { unverified: true, approved: true }, 'request'],
      ];
      for (const [who, over, want] of cases) {
        const is = groupContactWayOf({ ...base, ...over });
        if (is !== want) throw new Error(`${who}: ${is} statt ${want}`);
      }
      if (healAskOutcome(false, 'none', true) !== 'request') throw new Error('die Nachfrage eines Mitglieds wird nicht als Anfrage gezeigt');
      if (healAskOutcome(false, 'none', false) !== 'drop') throw new Error('die Nachfrage eines Fremden wird nicht verworfen');
    });
    await ctx.step('card', async () => {
      const { guardianCard } = await import('@/app/lib/testmode/group-contact-check');
      await guardianCard(ctx.signal);
    });
    const { identity, manager } = getTestBridge();
    const online = ['arrives', 'guardians', 'stranger', 'blocked', 'accept', 'contact', 'ask', 'sent', 'again'];
    const why = isChildLocked() ? 'the account is locked: requests go to a real guardian device'
      : isAccountUnverified() ? 'level 0 without proof meets the wall' : null;
    if (why) { for (const s of online) ctx.skip(s, why); return; }
    const { groupContactRun } = await import('@/app/lib/testmode/group-contact-check');
    let run: Awaited<ReturnType<typeof groupContactRun>> | null = null;
    try {
      await ctx.step('arrives', async () => {
        run = await groupContactRun(identity, manager, VIRTUAL_SERVER, ctx.signal);
        await run.arrives();
      });
      const r = run!;
      await ctx.step('guardians', () => r.guardiansSilent());
      await ctx.step('stranger', () => r.strangerDropped());
      await ctx.step('blocked', () => r.blockedDropped());
      await ctx.step('accept', () => r.accept());
      await ctx.step('contact', () => r.contactWindow());
      await ctx.step('ask', () => r.ask());
      await ctx.step('sent', () => r.sent());
      await ctx.step('again', () => r.again());
    } finally {
      const made = run as Awaited<ReturnType<typeof groupContactRun>> | null;
      if (made) ctx.figures?.({ deadLines: made.deadLines });
      made?.end();
    }
  },
});
