/**
 * 7034 (card 3 3.4) — the start page's weather button is whole at the phone's
 * largest text size and display zoom (text 1.7 and 2 times, 339 px) and at
 * normal text: both lines without dots and at most 60 px high, the preview
 * beside them at most 60 px high and only with whole hours. The real lines are
 * drawn off-screen in the room the header leaves them, with made-up texts.
 * Nothing of the person's is read, nothing is stored or sent.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import WeatherLines, { type WeatherHour } from '@/app/components/WeatherLines';
import { breathe, probeRoot } from '@/app/lib/testmode/probe-root';

/** What the 339 px header leaves the button beside the profile picture. */
const BUTTON_PX = 263;
const ROOM_PX = 60;
const LEAST_PX = 11;
/** Layout rounding. */
const SLACK = 0.5;
/** What had to shrink uses the width or the height; less would be smaller than needed. */
const USED = 0.9;

/** An hour at its smallest with divider and gaps needs less than this. */
const HOUR_PX = 70;

/** The shortest and one of the longest prompts of the 27 languages. */
const PROMPTS = [['Wetter', 'Standort wählen'], ['Погода', 'Выбрать местоположение']] as const;
const PLACES = {
  place: ['Berlin', 3],
  stand: ['Berlin · Stand 14:05', 3],
  long: ['Garmisch-Partenkirchen', 3],
  six: ['Berlin', 6],
} as const;

export type WeatherLinesStep = 'prompt' | keyof typeof PLACES | 'normal';

export async function checkWeatherLines(step: WeatherLinesStep, signal: AbortSignal): Promise<void> {
  await breathe(signal);
  if (step === 'normal') return look(signal, 1, PROMPTS[0], 0);
  for (const zoom of step === 'prompt' ? [1.7, 2] : [1, 1.7, 2]) {
    if (step === 'prompt') for (const prompt of PROMPTS) look(signal, zoom, prompt, 0);
    else look(signal, zoom, ['-12°', PLACES[step][0]], PLACES[step][1]);
  }
}

function look(signal: AbortSignal, zoom: number, [first, second]: readonly [string, string], chosen: number): void {
  const at = `„${first} / ${second}“, ${chosen} Stunden, Schrift ${zoom}`;
  const { host, root, done } = probeRoot(signal,
    `position:fixed;left:-10000px;top:0;width:${BUTTON_PX}px;visibility:hidden;`
    + `--text-sm:${14 * zoom}px;--text-base:${16 * zoom}px;--weather-px:${zoom}px`);
  const hours: WeatherHour[] = Array.from({ length: chosen }, (_, i) => (
    { iso: String(i), hour: `${14 + i} Uhr`, emoji: '🌤️', degrees: '18°' }));
  try {
    flushSync(() => root.render(createElement('div', { className: 'flex items-center gap-3 px-2' },
      createElement('span', { className: 'shrink-0', style: { width: 32 } }),
      createElement(WeatherLines, { first, second, large: chosen > 0, hours }))));
    const lines = [...host.querySelectorAll('p')];
    if (lines.length !== 2) throw new Error(`${at}: ${lines.length} Zeilen statt 2`);
    const room = host.getBoundingClientRect();
    const end = room.right - 8;
    let height = 0;
    let used = 0;
    for (const line of lines) {
      const box = line.getBoundingClientRect();
      // `scrollWidth` counts what the dots hide.
      if (line.scrollWidth > Math.ceil(box.width)) throw new Error(`${at}: „${line.textContent}“ endet in Punkten`);
      height += box.height;
      used = Math.max(used, box.right);
    }
    if (height > ROOM_PX + SLACK) throw new Error(`${at}: Zeilen zusammen ${height.toFixed(1)} px hoch`);
    const size = parseFloat(getComputedStyle(lines[1]).fontSize);
    if (size < LEAST_PX - SLACK) throw new Error(`${at}: zweite Zeile nur ${size.toFixed(1)} px groß`);

    const preview = host.querySelector<HTMLElement>('[data-hours]');
    const shown = preview ? [...preview.querySelectorAll<HTMLElement>(':scope > div')].filter((h) => h.offsetWidth > 0) : [];
    if (preview && shown.length > 0) {
      const box = preview.getBoundingClientRect();
      if (box.height > ROOM_PX + SLACK) throw new Error(`${at}: Vorschau ${box.height.toFixed(1)} px hoch`);
      used = shown[shown.length - 1].getBoundingClientRect().right;
      if (used > end + SLACK) throw new Error(`${at}: die letzte Stunde ist abgeschnitten`);
    } else if (preview && preview.offsetWidth > 0) throw new Error(`${at}: Trennlinie ohne Stunde`);
    if (chosen > 0 && shown.length === 0 && end - used > HOUR_PX) throw new Error(`${at}: keine Stunde trotz Platz`);

    const shrunk = lines[0].closest<HTMLElement>('[style*="--lines"]') !== null;
    if (zoom === 1 && shrunk) throw new Error(`${at}: Zeilen kleiner, obwohl eine Stunde weichen könnte`);
    const width = room.width - 2 * 8 - 32 - 12;
    if (shrunk && height < ROOM_PX * USED && end - used > width * (1 - USED)) {
      throw new Error(`${at}: kleiner als nötig (${size.toFixed(1)} px)`);
    }
  } finally { done(); }
}
