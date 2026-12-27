/**
 * 7034 (card 3 3.4) — the two lines of the start page's weather button are
 * whole at the phone's largest text size and display zoom (text 1.7 and 2
 * times, 339 px): both get smaller together, only until each stands on one
 * line and both are at most 60 px high. The real lines are drawn off-screen in
 * the room the header leaves them, with made-up texts. Nothing of the person's
 * is read, nothing is stored or sent.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import WeatherLines from '@/app/components/WeatherLines';
import { breathe, probeRoot } from '@/app/lib/testmode/probe-root';

/** What the 339 px header leaves the button beside the profile picture. */
const BUTTON_PX = 247;
const ROOM_PX = 60;
const LEAST_PX = 11;
/** Layout rounding. */
const SLACK = 0.5;
/** Lines that had to shrink use their width or height; less would be smaller than needed. */
const USED = 0.9;

/** The shortest and one of the longest prompts of the 27 languages. */
const PROMPTS = [['Wetter', 'Standort wählen'], ['Погода', 'Выбрать местоположение']] as const;

export type WeatherLinesStep = 'prompt' | 'place' | 'normal';

export async function checkWeatherLines(step: WeatherLinesStep, signal: AbortSignal): Promise<void> {
  await breathe(signal);
  if (step === 'normal') return look(signal, 1, PROMPTS[0], false);
  for (const zoom of [1.7, 2]) {
    if (step === 'place') look(signal, zoom, ['-12°', 'Berlin'], true);
    else for (const prompt of PROMPTS) look(signal, zoom, prompt, false);
  }
}

function look(signal: AbortSignal, zoom: number, [first, second]: readonly [string, string], preview: boolean): void {
  const at = `„${first} / ${second}“ bei Schrift ${zoom}`;
  const { host, root, done } = probeRoot(signal,
    `position:fixed;left:-10000px;top:0;width:${BUTTON_PX}px;visibility:hidden;`
    + `--text-sm:${14 * zoom}px;--text-base:${16 * zoom}px;--weather-second:${11 * zoom}px`);
  try {
    flushSync(() => root.render(createElement('div', { className: 'flex items-center gap-3 px-2' },
      createElement('span', { className: 'shrink-0', style: { width: 32 } }),
      createElement(WeatherLines, { first, second, large: preview }),
      // Stands in for the hour preview, which shares the row.
      preview && createElement('div', { className: 'min-w-0 overflow-hidden' }, createElement('div', { style: { width: 130 } })))));
    const lines = [...host.querySelectorAll('p')];
    if (lines.length !== 2) throw new Error(`${at}: ${lines.length} Zeilen statt 2`);
    let height = 0;
    let used = 0;
    for (const line of lines) {
      const box = line.getBoundingClientRect();
      // `scrollWidth` counts what the dots hide.
      if (line.scrollWidth > Math.ceil(box.width)) throw new Error(`${at}: „${line.textContent}“ endet in Punkten`);
      const text = document.createRange();
      text.selectNodeContents(line);
      used = Math.max(used, text.getBoundingClientRect().width / box.width);
      height += box.height;
    }
    if (height > ROOM_PX + SLACK) throw new Error(`${at}: zusammen ${height.toFixed(1)} px hoch`);
    const size = parseFloat(getComputedStyle(lines[1]).fontSize);
    if (size < LEAST_PX - SLACK) throw new Error(`${at}: zweite Zeile nur ${size.toFixed(1)} px groß`);
    const shrunk = lines.some((line) => line.style.fontSize !== '');
    if (zoom === 1 && shrunk) throw new Error(`${at}: kleiner, obwohl alles passt`);
    if (shrunk && used < USED && height < ROOM_PX * USED) throw new Error(`${at}: kleiner als nötig (${size.toFixed(1)} px)`);
  } finally { done(); }
}
