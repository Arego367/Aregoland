/**
 * 7350 (card 3 3.7–3.11) — the real weather cards, drawn off-screen with made-up
 * weather: every reading with decimals carries the app language's own mark, in
 * the text and in what a screen reader hears. Nothing is stored or sent.
 */
import { createElement, Fragment, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import {
  ClimateBody, renderAirQuality, renderCurrent, renderHourly, renderMarine, renderUv,
} from '@/app/components/WeatherScreen';
import { formatDecimal } from '@/app/lib/clock-format';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import type {
  AirQualitySnapshot, ClimateSnapshot, MarineSnapshot, WeatherLocation, WeatherSnapshot,
} from '@/app/lib/weather';

const HOUR_MS = 3_600_000;

function madeUp() {
  const now = Date.now();
  const first = Math.floor(now / HOUR_MS) * HOUR_MS;
  const iso = (i: number) => new Date(first + i * HOUR_MS).toISOString().slice(0, 16);
  const hours = Array.from({ length: 30 }, (_, i) => iso(i));
  const all = (v: number) => hours.map(() => v);
  const weather: WeatherSnapshot = {
    fetchedAt: now, timezone: 'UTC', utcOffsetSeconds: 0,
    current: {
      temperature: 8, windSpeed: 9, weatherCode: 61, time: iso(0), isDay: true, uvIndex: 3.4, humidity: 80,
      precipitation: 1, cloudCover: 90, apparentTemperature: 6, surfacePressure: 1010, visibility: 8000,
      windDirection: 90, windGusts: 20, dewPoint: 4, cloudCoverLow: 10, cloudCoverMid: 20, cloudCoverHigh: 30,
    },
    hourly: {
      time: hours, temperature: all(8), weatherCode: all(61), precipitationProbability: all(0),
      precipitation: all(1.3), humidity: all(80), snowfall: all(0.7), isDay: all(1),
    },
    daily: {
      time: [iso(0).slice(0, 10)], weatherCode: [61], temperatureMax: [9], temperatureMin: [2],
      precipitationProbabilityMax: [0], uvIndexMax: [4], sunrise: [iso(0)], sunset: [iso(1)],
      precipitationSum: [12.6], snowfallSum: [2.8], sunshineDuration: [0],
    },
  };
  const air: AirQualitySnapshot = {
    fetchedAt: now,
    current: { europeanAqi: 30, pm2_5: 5.1, pm10: 11.2, nitrogenDioxide: 14.3, ozone: 61.4, time: iso(0) },
    pollen: {} as AirQualitySnapshot['pollen'],
  };
  const marine: MarineSnapshot = {
    fetchedAt: now,
    current: {
      waveHeight: 1.25, waveDirection: 90, wavePeriod: 5, windWaveHeight: 0.45, windWaveDirection: 90,
      windWavePeriod: 3.6, swellWaveHeight: 0.85, swellWaveDirection: 90, swellWavePeriod: 7.9,
      seaSurfaceTemperature: 17.4, time: iso(0),
    },
    tides: [{ time: iso(2), height: 1.55, kind: 'high' }, { time: iso(8), height: -0.65, kind: 'low' }],
  };
  // 1980s 9.2, 2010s 10.7.
  const mean = (year: number) => 7.7 + Math.floor((year - 1950) / 10) * 0.5;
  const series = Array.from({ length: 101 }, (_, i) => (
    { year: 1950 + i, temperatureMean: mean(1950 + i), precipitationSum: 700 }));
  const climate: ClimateSnapshot = { fetchedAt: now, series: { optimistic: series, medium: series, pessimistic: series } };
  return { weather, air, marine, climate };
}

export function checkWeatherNumbers(signal: AbortSignal): void {
  const { weather, air, marine, climate } = madeUp();
  const t = i18n.t.bind(i18n) as unknown as Parameters<typeof renderUv>[0]['t'];
  const active: WeatherLocation = { id: 'probe', name: 'Teststadt', kind: 'manual', latitude: 0, longitude: 0 };
  const no = () => {};
  const cards: Array<[string, ReactNode, Array<[number, number]>]> = [
    ['Jetzt', renderCurrent({ active, snapshot: weather, loading: false, t }), [[12.6, 1], [2.8, 1]]],
    ['UV', renderUv({ snapshot: weather, t }), [[3.4, 1]]],
    ['Luft', renderAirQuality({ airSnapshot: air, airDetailOpen: true, setAirDetailOpen: no, t }),
      [[5.1, 1], [11.2, 1], [14.3, 1], [61.4, 1]]],
    ['Wasser', renderMarine({ marineSnapshot: marine, marineDetailOpen: true, setMarineDetailOpen: no, t }),
      [[1.25, 2], [17.4, 1], [1.55, 2], [-0.65, 2], [0.45, 2], [3.6, 1], [0.85, 2], [7.9, 1]]],
    ['Stunden', renderHourly({ snapshot: weather, t }), [[1.3, 1], [0.7, 1]]],
    ['Klima', createElement(ClimateBody, { snapshot: climate, scenario: 'medium', onScenarioChange: no }),
      [[9.2, 1], [10.7, 1], [1.5, 1]]],
  ];
  const point = formatDecimal(1.5, 1).includes('.');
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:360px;visibility:hidden');
  try {
    for (const [name, card, readings] of cards) {
      flushSync(() => root.render(createElement(Fragment, { key: name }, card)));
      const seen = host.textContent ?? '';
      const heard = [...host.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label')).join(' | ');
      for (const [value, digits] of readings) {
        const want = formatDecimal(value, digits);
        if (!seen.includes(want)) throw new Error(`${name}: „${want}“ steht nicht da`);
        const plain = value.toFixed(digits);
        if (!point && `${seen} | ${heard}`.includes(plain)) throw new Error(`${name}: „${plain}“ statt „${want}“`);
      }
      // The charts' axes, whose values the list does not name.
      const axes = [...host.querySelectorAll('svg text')].map((el) => el.textContent ?? '');
      const stray = point ? undefined : axes.find((text) => /\d\.\d/.test(text));
      if (stray) throw new Error(`${name}: „${stray}“ an der Achse mit Punkt`);
    }
  } finally { done(); }
}
