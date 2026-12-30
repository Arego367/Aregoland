import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6878 (cards 10.7, 6.74): what the house says to a delete request stands under
 * the own copy and is told once (delete-answer-check.ts, a made-up house and
 * folder, nothing is sent). `open`: asked as a person does, on the real Wolke.
 * `declined`: answer, whole reason, one notice, none on a repeated sync. `tap`:
 * the notice leads to the file's folder. `again`: a new request is open again.
 * `accepted`: the line outlives the house's file. `final`: then the menu entry
 * is locked, and no request replaces the answer. `trash`, `gone`: only a
 * deletion for good settles an open request, told once. `missing`: a file not
 * here is unknown. `unasked`: gone without an open request, no notice. `bare`: no reason, no
 * „Grund". `others`: another member's answer shows and tells nothing. `quiet`:
 * the switch for houses off. Two accounts and an own profile stay by hand.
 */
export default scenarioOf({
  id: 'connection.delete-answer',
  texts: {
    title: 'Wolke: Antwort des Hauses auf eine Lösch-Anfrage',
    steps: {
      open: 'Nach der Anfrage steht „noch keine Antwort“ an der Datei',
      declined: 'Abgelehnt: Antwort und Grund an der Datei, eine Meldung, auch beim zweiten Abgleich',
      tap: 'Antippen der Meldung führt in den Ordner der Datei',
      again: 'Neue Anfrage nach einer Ablehnung zeigt wieder „noch keine Antwort“',
      accepted: 'Im Haus gelöscht: die Antwort bleibt an der eigenen Datei',
      final: 'Danach ist die Anfrage im Menü gesperrt, und keine verdrängt die Antwort',
      trash: 'Datei im Papierkorb des Hauses und zurück: die Anfrage bleibt offen',
      gone: 'Endgültig gelöscht mit offener Anfrage: „Im Haus gelöscht“, eine Meldung',
      missing: 'Datei fehlt hier nur: nichts sagt „gelöscht“, die Anfrage bleibt möglich',
      unasked: 'Endgültig gelöscht ohne offene Anfrage: gesperrt, keine Meldung',
      bare: 'Ohne Begründung steht kein „Grund“ da',
      others: 'Die Anfrage eines anderen Mitglieds zeigt und meldet nichts',
      quiet: 'Schalter für Häuser aus: keine Meldung, die Antwort steht trotzdem da',
    },
  },
  timeoutMs: 300_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const check = await import('@/app/lib/testmode/delete-answer-check');
    const { withoutCalls } = await import('@/app/lib/testmode/no-call');
    // A call taken meanwhile would put the drawn windows out of reach.
    await withoutCalls(ctx.signal, async () => {
      const own = check.deleteAnswerOpen(me.deviceId);
      try {
        const wolke = await check.deleteAnswerScreen(ctx.signal, own);
        try {
          await ctx.step('open', async () => {
            await wolke.ask('eins');
            await check.mustSay(ctx.signal, wolke, 'eins', 'pending', 'nach der Anfrage');
          });
          await ctx.step('declined', () => check.declinedWithReason(ctx.signal, own, wolke));
          await ctx.step('tap', () => check.tapOpensFolder(ctx.signal, own));
          await ctx.step('again', () => check.askedAgain(ctx.signal, wolke));
          await ctx.step('accepted', () => check.acceptedStays(ctx.signal, own, wolke));
          await ctx.step('final', () => check.acceptedIsFinal(ctx.signal, own, wolke));
          await ctx.step('trash', () => check.trashIsNoAnswer(ctx.signal, own, wolke));
          await ctx.step('gone', () => check.goneAnswers(ctx.signal, own, wolke));
          await ctx.step('missing', () => check.missingIsUnknown(ctx.signal, own, wolke));
          await ctx.step('unasked', () => check.goneUnasked(ctx.signal, own, wolke));
          await ctx.step('bare', () => check.declinedBare(ctx.signal, own, wolke));
          await ctx.step('others', () => check.othersStaySilent(ctx.signal, own, wolke));
          await ctx.step('quiet', () => check.housesOff(ctx.signal, own, wolke));
        } finally {
          wolke.done();
        }
      } finally {
        own.done();
      }
    });
  },
});
