import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { MAX_DIARY_QUESTIONS, addDiaryQuestion, deleteDiaryEntry, entriesOnThisDay, loadDiaryEntries, loadDiarySettings, moodWeek, removeDiaryQuestion, saveDiaryEntry, setDiaryQuestionsEnabled, todayYmd, type DiaryEntry, type DiaryMood } from '@/app/lib/diary';
import { storeNotSaved } from '@/app/lib/testmode/scenario-shared';

/**
 * 3732d (card 12): the diary as this device's core keeps it (cards module,
 * 0.134.5). An entry is written — title trimmed, the place only its name, the
 * local day — reads back, and is deleted again; the look back „An diesem Tag"
 * and the mood week answer on a made-up list; an own daily question is added
 * and removed, the questions switch put back as it was. The one entry it
 * writes is gone at the end; between own devices it travels and its delete
 * follows, as any entry's does.
 */
function diaryDay(d: Date, years: number, days = 0): string {
  const x = new Date(d.getFullYear() - years, d.getMonth(), d.getDate() - days);
  return todayYmd(x);
}

function madeUpEntry(id: string, date: string, mood: DiaryMood | null, updatedAt: string): DiaryEntry {
  return { id, date, text: id, mood, photos: [], voices: [], createdAt: updatedAt, updatedAt };
}

export default scenarioOf({
  id: 'connection.diary',
  texts: {
    title: 'Tagebuch: schreiben, zurückblicken, löschen',
    steps: {
      write: 'Eintrag schreiben',
      read: 'Eintrag wieder lesen',
      lookback: '„An diesem Tag“ findet frühere Jahre',
      mood: 'Stimmung der letzten 7 Tage',
      questions: 'Eigene Frage anlegen und entfernen',
      delete: 'Eintrag löschen',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    let id = '';
    try {
      await ctx.step('write', async () => {
        const place = { name: 'Testort', lat: 52.5, lon: 13.4 };
        const entry = saveDiaryEntry({ title: '  Testlauf  ', text: `Testlauf ${nonce}`, mood: 4, place });
        if (!entry) throw storeNotSaved('der Tagebuch-Eintrag', 'aregoland_diary_entries');
        id = entry.id;
        if (entry.title !== 'Testlauf') throw new Error(`title ${JSON.stringify(entry.title)}`);
        if (entry.date !== todayYmd()) throw new Error(`day ${entry.date}, today is ${todayYmd()}`);
        if (JSON.stringify(entry.place) !== '{"name":"Testort"}') throw new Error(`place kept ${JSON.stringify(entry.place)}`);
      });
      await ctx.step('read', async () => {
        const found = loadDiaryEntries().find((e) => e.id === id);
        if (!found) throw new Error('the entry does not read back');
        if (found.text !== `Testlauf ${nonce}` || found.mood !== 4) throw new Error(`read back ${JSON.stringify({ text: found.text, mood: found.mood })}`);
      });
      const now = new Date();
      await ctx.step('lookback', async () => {
        const at = '2020-01-01T00:00:00.000Z';
        const list = [
          madeUpEntry('a', diaryDay(now, 1), 3, at),
          madeUpEntry('b', diaryDay(now, 2), 2, at),
          madeUpEntry('c', diaryDay(now, 1, 1), 1, at),
          madeUpEntry('d', diaryDay(now, 0), 5, at),
        ];
        const hits = entriesOnThisDay(list, now).map((m) => `${m.yearsAgo}:${m.entry.id}`).sort().join(' ');
        if (hits !== '1:a 2:b') throw new Error(`„An diesem Tag" shows ${hits || 'nothing'}`);
      });
      await ctx.step('mood', async () => {
        const list = [
          madeUpEntry('old', diaryDay(now, 0), 1, '2020-01-01T00:00:00.000Z'),
          madeUpEntry('new', diaryDay(now, 0), 5, '2020-01-02T00:00:00.000Z'),
          madeUpEntry('two', diaryDay(now, 0, 2), 3, '2020-01-01T00:00:00.000Z'),
          madeUpEntry('far', diaryDay(now, 0, 9), 2, '2020-01-01T00:00:00.000Z'),
        ];
        const week = moodWeek(list, now);
        if (week.length !== 7) throw new Error(`${week.length} days, not 7`);
        const last = week[week.length - 1];
        if (last.date !== diaryDay(now, 0) || last.mood !== 5) throw new Error(`today ${JSON.stringify(last)}`);
        const shown = week.map((d) => d.mood ?? '-').join('');
        if (shown !== '----3-5') throw new Error(`week ${shown}`);
      });
      await ctx.step('questions', async () => {
        const before = loadDiarySettings();
        try {
          if (!setDiaryQuestionsEnabled(!before.questionsEnabled)) throw new Error('the switch lies nowhere');
          if (loadDiarySettings().questionsEnabled === before.questionsEnabled) throw new Error('the switch did not change');
          const text = `Testlauf ${nonce}`;
          const added = addDiaryQuestion(`  ${text}  `);
          const asked = loadDiarySettings().questions;
          if (before.questions.length >= MAX_DIARY_QUESTIONS) {
            if (added || asked.length > MAX_DIARY_QUESTIONS) throw new Error(`a question past ${MAX_DIARY_QUESTIONS} was taken`);
            return;
          }
          const mine = asked.find((q) => q.text === text);
          if (!added || !mine) throw new Error('the question was not added');
          if (!removeDiaryQuestion(mine.id) || loadDiarySettings().questions.some((q) => q.id === mine.id)) throw new Error('the question did not go');
        } finally {
          for (const q of loadDiarySettings().questions) if (q.text.includes(nonce)) removeDiaryQuestion(q.id);
          if (loadDiarySettings().questionsEnabled !== before.questionsEnabled) setDiaryQuestionsEnabled(before.questionsEnabled);
        }
        if (loadDiarySettings().questionsEnabled !== before.questionsEnabled) throw new Error('the questions switch did not come back as it was');
      });
      await ctx.step('delete', async () => {
        if (!(await deleteDiaryEntry(id))) throw new Error('the delete lies nowhere');
        if (loadDiaryEntries().some((e) => e.id === id)) throw new Error('the entry is still there');
        id = '';
      });
    } finally {
      if (id) await deleteDiaryEntry(id).catch(() => false);
    }
  },
});
