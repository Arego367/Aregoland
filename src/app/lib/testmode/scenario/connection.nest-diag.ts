import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 5355 (card 10 10.85): the Nest page's card „Diagnose" as this device builds
 * it from the Nest's answer — read only, nothing sent. `reader`: an answer of
 * `GET /nest/diag` is read with its words; a word that is no label (an id, a
 * path) is left out, and a foreign answer is none. `rows`: Läuft, Verbindung
 * and Post from a sample answer („3 Tagen, 14 Stunden", „Update", „aktuell",
 * „verbunden", the refusals' sum and top reason); Fundsachen and Fehler only
 * when they hold something, the card's line „Läuft · 2 Fundsachen". `text`:
 * what „Diagnose jetzt senden" would send — labels and counts in English, no
 * address, no id. `words`: the card's texts stand.
 */
export default scenarioOf({
  id: 'connection.nest-diag',
  texts: {
    title: 'Nest-Karte „Diagnose“ lesen',
    steps: {
      reader: 'Antwort des Nests lesen',
      rows: 'Zeilen der Karte',
      text: 'Was „Diagnose jetzt senden“ schickt',
      words: 'Texte der Karte',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const { diagGroups, nestDiagText } = await import('@/app/components/cloud/nest-state');
    const { readNestDiag } = await import('@/app/lib/nest/nest-byte-transport');
    const now = Date.UTC(2026, 11, 4, 12, 0);
    const H = 3600_000;
    const answer = {
      ok: true, v: 1, version: '1.60',
      start: { at: now - (3 * 24 + 14) * H, reason: 'update' },
      host: { securityPending: 0, reboot: false },
      line: { online: true, lastOkAt: now - 2 * H },
      mail: { count: 12, waiting: 0, refused: { total: 3, top: 'full', byReason: { full: 3 } } },
      found: [{ kind: 'mail', size: 4096, at: now - 24 * H, why: 'unreadable' }, { kind: 'mail', size: 9, at: null, why: 'unreadable' }],
      errors: [{ at: now - 30 * H, area: 'update', code: 'failed' }, { at: now - 40 * H, area: 'mail', code: 'unreadable' }],
    };
    // 5815: a found item none of the owner's devices took in 60 days („Absender unbekannt").
    const unassigned = { ...answer, found: [...answer.found, { kind: 'mail', size: 2048, at: now - 48 * H, why: 'unassigned' }] };
    const fmt = {
      size: (b: number) => `${b} B`, day: () => 'DAY', time: () => 'TIME', weekday: () => 'WD', ago: () => 'AGO',
    };
    const tt = (k: string, o?: Record<string, unknown>) => (o ? `${k}${JSON.stringify(o)}` : k);
    await ctx.step('reader', async () => {
      const d = readNestDiag(answer);
      if (!d || d.found.length !== 2 || d.errors.length !== 2 || d.start?.reason !== 'update') throw new Error('the answer is not read whole');
      const odd = readNestDiag({ ...answer, start: { at: 1, reason: 'AC-1234' }, errors: [{ at: 1, area: '/var/lib', code: 'x' }] });
      if (!odd || odd.start !== null || odd.errors.length) throw new Error('a word that is no label is kept');
      if (readNestDiag({ ok: true, v: 2 }) || readNestDiag(null) || readNestDiag({ guests: [] })) throw new Error('a foreign answer is read');
    });
    await ctx.step('rows', async () => {
      const d = readNestDiag(answer)!;
      const g = diagGroups(d, i18n.t.bind(i18n) as never, fmt, 'address', now);
      const vals = (rows: { value: string }[]) => rows.map((r) => r.value);
      const de = i18n.language === 'de';
      if (de && vals(g.run)[0] !== '3 Tagen, 14 Stunden') throw new Error(`Läuft seit reads ${vals(g.run)[0]}`);
      if (de && vals(g.run)[1] !== 'WD um TIME · Update') throw new Error(`Letzter Neustart reads ${vals(g.run)[1]}`);
      if (de && vals(g.run)[2] !== 'aktuell') throw new Error(`Server reads ${vals(g.run)[2]}`);
      if (de && vals(g.line).join('|') !== 'verbunden|erreichbar|AGO') throw new Error(`Verbindung reads ${vals(g.line).join('|')}`);
      if (de && vals(g.mail).join('|') !== '12 Nachrichten|keine|3 · Nest voll') throw new Error(`Post reads ${vals(g.mail).join('|')}`);
      if (g.found.length !== 2 || g.errors.length !== 2 || !g.errors.every((r) => r.warn)) throw new Error('Fundsachen / Fehler rows wrong');
      const u = diagGroups(readNestDiag(unassigned)!, i18n.t.bind(i18n) as never, fmt, 'address', now);
      if (u.found.length !== 3) throw new Error('an unassigned found item is not read');
      if (de && vals(u.found).join('|') !== 'DAY · nicht lesbar|nicht lesbar|DAY · Absender unbekannt') throw new Error(`Fundsachen read ${vals(u.found).join('|')}`);
      const calm = diagGroups({ ...d, found: [], errors: [] }, tt, fmt, null, now);
      if (calm.found.length || calm.errors.length) throw new Error('empty Fundsachen / Fehler give rows');
      if (calm.line.some((r) => r.key === 'address')) throw new Error('an unknown way still gives „Eigene Adresse"');
      const reboot = diagGroups({ ...d, host: { securityPending: 2, reboot: true } }, tt, fmt, 'line', now);
      if (!reboot.run.find((r) => r.key === 'server')?.warn) throw new Error('a needed reboot is not a warning');
    });
    await ctx.step('text', async () => {
      const text = nestDiagText(readNestDiag(answer)!, 'line', now);
      for (const want of ['Nest diagnostics', 'nest version: 1.60', 'refused last 7 days: 3 (most: full)', 'update/failed', 'not reachable (line only)']) {
        if (!text.includes(want)) throw new Error(`the text lacks „${want}"`);
      }
      if (/AC-|https?:|\d+\.\d+\.\d+\.\d+/.test(text)) throw new Error('the text carries an id or an address');
    });
    await ctx.step('words', async () => {
      for (const key of [
        'cloud.nestPage.diagTitle', 'cloud.nestPage.diagIntro', 'cloud.nestPage.diagGroupRun', 'cloud.nestPage.diagGroupLine',
        'cloud.nestPage.diagGroupMail', 'cloud.nestPage.diagGroupFound', 'cloud.nestPage.diagGroupErrors', 'cloud.nestPage.diagFoundIntro',
        'settings.diagnostics.sendNow.button',
      ]) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});
