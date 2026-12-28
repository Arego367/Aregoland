import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import InlineError from '@/app/components/InlineError';
import NoticeBox from '@/app/components/NoticeBox';
import { InlineError as InlineErrorPlain, NoticeBox as NoticeBoxPlain } from '@/public-page/plain';
import { pageWord } from '@/public-page/words';
import { ERROR_KIND_KEY, NOTICE_KIND_KEY, type NoticeTone } from '@/app/components/notice-tone';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/**
 * 6136: six fixed message kinds (0.1.12, 0.1.56). Every notice box carries the
 * glyph of its kind, its tone and the bold kind word („Warnung:") before its
 * text; the error line writes a bold „Fehler:" and announces itself; the
 * public page's shells carry the German words without the app's vocabulary.
 * Pure: nothing of the person's is read or written; the probe stands off-screen.
 */
export default scenarioOf({
  id: 'connection.message-kinds',
  texts: {
    title: 'Sechs feste Meldungsarten',
    steps: {
      boxes: 'Jede Box zeigt Zeichen, Ton und fettes Art-Wort',
      error: 'Fehlerzeile schreibt fett „Fehler:“ und sagt sich an',
      plain: 'Öffentliche Seite trägt die deutschen Art-Wörter',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { root, host, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:320px;');
    const draw = (el: ReturnType<typeof createElement>) => flushSync(() => root.render(el));
    const tones: NoticeTone[] = ['danger', 'warning', 'accent', 'info', 'safe'];
    const soft: Record<NoticeTone, string> = {
      danger: 'bg-danger-soft', warning: 'bg-warning-soft', accent: 'bg-accent-soft', info: 'bg-surface-2', safe: 'bg-safe-soft',
    };
    const bold = (): string => (host.querySelector('.font-bold')?.textContent ?? '').trim();
    const box = (tone: NoticeTone, word: string) => {
      const el = host.firstElementChild as HTMLElement | null;
      if (!el) throw new Error(`die Box „${tone}" steht nicht`);
      if (!el.classList.contains(soft[tone])) throw new Error(`die Box „${tone}" trägt nicht ihren Ton (${soft[tone]})`);
      if (!el.querySelector('svg')) throw new Error(`die Box „${tone}" zeigt kein Zeichen`);
      if (bold() !== word) throw new Error(`die Box „${tone}" schreibt „${bold()}" statt „${word}" fett`);
      if (!(el.textContent ?? '').includes('Probe')) throw new Error(`der Text der Box „${tone}" fehlt`);
    };
    const glyphs = new Set<string>();
    try {
      await ctx.step('boxes', async () => {
        for (const tone of tones) {
          draw(createElement(NoticeBox, { tone, children: 'Probe' }));
          const word = i18n.t(NOTICE_KIND_KEY[tone]);
          if (!word || word === NOTICE_KIND_KEY[tone]) throw new Error(`das Art-Wort für „${tone}" ist nicht übersetzt`);
          box(tone, word);
          glyphs.add(host.querySelector('svg')?.getAttribute('class') ?? '');
        }
        if (glyphs.size !== tones.length) throw new Error('zwei Arten zeigen dasselbe Zeichen');
      });
      await ctx.step('error', async () => {
        draw(createElement(InlineError, null, 'Speichern ging nicht'));
        const alert = host.querySelector<HTMLElement>('[role="alert"]');
        if (!alert) throw new Error('die Fehlerzeile sagt sich nicht an (role="alert")');
        const word = i18n.t(ERROR_KIND_KEY);
        if (!word || word === ERROR_KIND_KEY) throw new Error('das Art-Wort „Fehler" ist nicht übersetzt');
        if (bold() !== word) throw new Error(`die Fehlerzeile schreibt „${bold()}" statt „${word}" fett`);
        if (!alert.querySelector('.text-danger svg')) throw new Error('die Fehlerzeile zeigt kein Zeichen im Gefahr-Ton');
        if (!(alert.textContent ?? '').includes('Speichern ging nicht')) throw new Error('der Satz steht nicht in der Fehlerzeile');
      });
      await ctx.step('plain', async () => {
        for (const tone of tones) {
          draw(createElement(NoticeBoxPlain, { tone, children: 'Probe' }));
          box(tone, pageWord(({ info: 'kindInfo', accent: 'kindHint', warning: 'kindWarning', danger: 'kindDanger', safe: 'kindConfirmed' } as const)[tone]));
        }
        draw(createElement(InlineErrorPlain, null, 'Senden ging nicht'));
        if (bold() !== pageWord('kindError')) throw new Error(`die öffentliche Fehlerzeile schreibt „${bold()}" statt „${pageWord('kindError')}"`);
      });
    } finally {
      done();
    }
  },
});
