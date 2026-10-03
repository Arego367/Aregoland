// Kurze Wochentags-Zusammenfassung der Tage-Ansicht (Deckblatt 2840, Variante C).
//
// Zugeklappt steht neben „Ansicht einstellen“ der Stand; die volle Liste
// „Mo, Di, Mi, Do, Fr, Sa, So“ verdrängte bei 360/390 px den Titel. Der Stand
// wird darum kurz GESAGT: alle sieben → „täglich“, drei und mehr Folge-Tage →
// Bereich, sonst Kürzel.
import assert from 'node:assert/strict';
import { compactWeekdays } from '../src/app/lib/weekday-summary.ts';

const SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const say = (days) => compactWeekdays(days, SHORT, 'täglich');

assert.equal(say([0, 1, 2, 3, 4, 5, 6]), 'täglich');
assert.equal(say([6, 5, 4, 3, 2, 1, 0]), 'täglich', 'Reihenfolge egal');
assert.equal(say([0, 1, 2, 3, 4]), 'Mo–Fr');
assert.equal(say([0, 2, 4, 6]), 'Mo, Mi, Fr, So');
assert.equal(say([0, 1]), 'Mo, Di', 'zwei Folge-Tage bleiben Kürzel');
assert.equal(say([0, 1, 3, 4, 5]), 'Mo, Di, Do–Sa');
assert.equal(say([0, 1, 2, 4, 5, 6]), 'Mo–Mi, Fr–So');
assert.equal(say([3]), 'Do');
assert.equal(say([2, 2, 3, 4]), 'Mi–Fr', 'doppelte Einträge zählen einmal');
assert.equal(say([]), '');

console.log('weekday-summary: ok');
