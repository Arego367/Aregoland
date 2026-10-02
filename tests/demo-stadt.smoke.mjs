/**
 * Die Leute auf dev (`src/demo/demo-stadt.ts`, Deckblatt 2736an) — gibt es sie
 * NUR auf dev, und sind sie so erfunden, wie ihr Kopf es zusagt?
 *
 * ── WAS HIER HÄLT ──────────────────────────────────────────────────────────
 *
 * 1. DIE SCHRANKE. Auf der echten App gibt es diese Welt nicht: `?demo=jonas`
 *    landet dort bei Aras Wilkat wie jeder unbekannte Wert. Auf dev.aregoland.*
 *    und am eigenen Dev-Server (`http:` auf Loopback) startet es als Jonas. Eine
 *    Tauri-Hülle läuft auch auf `localhost`, aber nicht über `http:` — sie
 *    gehört zur echten App und muss draußen bleiben. Gemessen an beiden Stellen,
 *    die die Schranke fragen: `sichtAus(…, false)` gibt für `jonas` Aras, und
 *    die Liste der Sichten, die `demo-stelle` dem einbettenden Fenster schickt,
 *    nennt die Leute auf dev nur auf dev (2786f).
 * 2. NICHTS ECHTES. Rufnummern aus den Drama-Blöcken, E-Mail unter
 *    `example.com`, jede AL-ID im Vorrat des Servers (sonst bekäme sie
 *    irgendwann ein echter Mensch, und der stünde in einem Video).
 * 3. DIE WELT HÄLT ZUSAMMEN. Jede Kennung einmal und keine wie eine Wilkat-Sicht;
 *    jeder in einem Kreis; ein Kind hat erwachsene Verwalter aus seiner
 *    Familie; jeder Eintrag nennt nur Menschen, die es gibt, und sein Anleger
 *    ist dabei; Kosten gehen ohne Restcent auf. Und die Welt altert nicht: ein
 *    Alter bleibt an jedem Tag dasselbe (`geboren`).
 *
 * ── WAS NICHT HIER HÄLT ────────────────────────────────────────────────────
 *
 * Dass die App aus diesen Daten das Richtige ZEIGT, misst
 * `tests/demo-mode.spec.ts` am laufenden Dev-Server (Fall „Die Leute auf dev
 * starten als der Mensch, den sie nennen").
 *
 * Mutante: `tests/mutants/tests/demo-stadt.smoke.mjs.patch` lässt die Schranke
 * immer offen — rot an 1.
 */
import assert from 'node:assert/strict';
import {
  STADT_MENSCHEN, STADT_KREISE, STADT_TERMINE, STADT_AUFGABEN, STADT_LISTEN, STADT_PINNWAND, STADT_UMFRAGEN,
  STADT_MITBRINGEN, STADT_AUSGABEN, FREUNDE, geboren, kontakteVon, stadtFreigegeben, stufeAus,
} from '../src/demo/demo-stadt.ts';
import { MENSCHEN, SICHT_NEU } from '../src/demo/demo-menschen.ts';
import { AL_ID_VORRAT_DEMO } from '../signaling-server/al-id-reserved-vorrat.js';
import { GROUP_AREA_KEYS } from '../src/app/lib/group-areas.ts';
import { sichtAus } from '../src/demo/demo-boot.ts';
import { startDemoStelleMeldung, SICHTEN_TYP } from '../src/demo/demo-stelle.ts';

let geprueft = 0;
const ok = (wahr, satz) => { assert.ok(wahr, satz); geprueft++; };

// ── 1. Die Schranke ──────────────────────────────────────────────────────────
const ort = (url) => { const u = new URL(url); return { hostname: u.hostname, protocol: u.protocol }; };
for (const url of ['https://dev.aregoland.de/', 'https://dev.aregoland.eu/', 'https://dev.aregoland.com/',
  'http://127.0.0.1:5173/', 'http://localhost:5173/']) {
  ok(stadtFreigegeben(ort(url)) === true, `1 auf ${url} gibt es die Leute auf dev`);
}
for (const url of ['https://app.aregoland.eu/', 'https://app.aregoland.de/', 'https://app.aregoland.com/',
  'https://aregoland.de/', 'tauri://localhost/', 'http://tauri.localhost/', 'https://localhost/',
  'https://dev.aregoland.de.example.com/', 'https://xdev.aregoland.de/']) {
  ok(stadtFreigegeben(ort(url)) === false, `1 auf ${url} darf es die Leute auf dev NICHT geben`);
}

// Die beiden Stellen, die die Schranke fragen (2786f).
const stadtId = STADT_MENSCHEN[0].id;
ok(sichtAus(`?demo=${stadtId}`, false) === 'aras', `1 sichtAus: ?demo=${stadtId} landet auf der echten App bei Aras`);
ok(sichtAus(`?demo=${stadtId.toUpperCase()}`, false) === 'aras', `1 sichtAus: auch groß geschrieben bei Aras`);
ok(sichtAus(`?demo=${stadtId}`, true) === `stadt:${stadtId}`, `1 sichtAus: auf dev startet ?demo=${stadtId} als ${stadtId}`);
// demo-stelle meldet die Sichten dem einbettenden Fenster — gemessen mit einem
// nachgestellten Fenster, an der echten Funktion, auf dev und außerhalb.
const sichtenAuf = (url) => {
  const gesendet = [];
  const u = new URL(url);
  globalThis.location = { hostname: u.hostname, protocol: u.protocol };
  globalThis.document = { referrer: 'https://aregoland.de/', documentElement: { getAttribute: () => null } };
  globalThis.window = { parent: { postMessage: (m) => gesendet.push(m) } };
  globalThis.MutationObserver = class { observe() {} };
  try { startDemoStelleMeldung(); } finally {
    delete globalThis.location; delete globalThis.document; delete globalThis.window; delete globalThis.MutationObserver;
  }
  const liste = gesendet.find((m) => m?.typ === SICHTEN_TYP);
  assert.ok(liste, `auf ${url} ging keine Liste der Sichten hinaus`);
  return liste.sichten.map((x) => x.id);
};
for (const url of ['https://app.aregoland.de/', 'tauri://localhost/']) {
  const ids = sichtenAuf(url);
  ok(!STADT_MENSCHEN.some((m) => ids.includes(m.id)), `1 demo-stelle: auf ${url} nennt die Liste keinen der Leute auf dev`);
  ok(ids.includes(SICHT_NEU), `1 demo-stelle: auf ${url} steht die Wilkat-Liste weiter da`);
}
ok(STADT_MENSCHEN.every((m) => sichtenAuf('https://dev.aregoland.de/').includes(m.id)), '1 demo-stelle: auf dev nennt die Liste alle Leute auf dev');

// ── 2. Nichts Echtes ─────────────────────────────────────────────────────────
const wilkatNummern = new Set(MENSCHEN.flatMap((m) => [m.mobile, m.landline]).filter(Boolean));
const nummern = new Set();
for (const m of STADT_MENSCHEN) {
  if (m.mobile) {
    ok(/^0171 39200\d\d$/.test(m.mobile) || /^0176 040690\d\d$/.test(m.mobile),
      `2 ${m.id}: ${m.mobile} liegt in keinem Drama-Block (0171 39200xx, 0176 040690xx)`);
    ok(!wilkatNummern.has(m.mobile) && !nummern.has(m.mobile), `2 ${m.id}: ${m.mobile} ist schon vergeben`);
    nummern.add(m.mobile);
  }
  ok(m.landline === null, `2 ${m.id}: ein Festnetz ist nicht vorgesehen`);
  ok(m.email === null || /^[a-z.]+@example\.com$/.test(m.email), `2 ${m.id}: ${m.email} liegt nicht unter example.com`);
  const kern = m.alId.replace(/^AL-/, '');
  ok(/^AL-[0-9A-HJKMNP-TV-Z]{5}$/.test(m.alId), `2 ${m.id}: ${m.alId} hat nicht die Form des Zählers`);
  ok(AL_ID_VORRAT_DEMO.includes(kern), `2 ${m.id}: ${m.alId} steht nicht im Vorrat (AL_ID_VORRAT_DEMO)`);
}

// ── 3. Die Welt hält zusammen ────────────────────────────────────────────────
const ids = STADT_MENSCHEN.map((m) => m.id);
const da = new Set(ids);
ok(ids.length >= 20 && ids.length <= 50, `3 es sind ${ids.length} Menschen — verlangt sind 20 bis 50`);
ok(da.size === ids.length, '3 eine Kennung kommt doppelt vor');
for (const id of ids) {
  ok(/^[a-z]+$/.test(id), `3 „${id}" taugt nicht als Adresswert`);
  ok(id !== SICHT_NEU && !MENSCHEN.some((w) => w.id === id), `3 „${id}" ist schon eine Wilkat-Sicht`);
}
const alIds = STADT_MENSCHEN.map((m) => m.alId).concat(MENSCHEN.map((m) => m.alId));
ok(new Set(alIds).size === alIds.length, '3 eine AL-ID kommt doppelt vor');
const kreisId = new Set(STADT_KREISE.map((k) => k.id));
ok(kreisId.size === STADT_KREISE.length, '3 eine Kreis-Kennung kommt doppelt vor');
for (const k of STADT_KREISE) {
  for (const m of k.mitglieder) ok(da.has(m), `3 Kreis ${k.id}: ${m} gibt es nicht`);
  ok(k.mitglieder.includes(k.gruender), `3 Kreis ${k.id}: der Gründer ist kein Mitglied`);
  for (const b of k.bereiche) ok(GROUP_AREA_KEYS.includes(b), `3 Kreis ${k.id}: Bereich ${b} gibt es nicht`);
}
for (const m of STADT_MENSCHEN) {
  ok(STADT_KREISE.some((k) => k.mitglieder.includes(m.id)), `3 ${m.id} ist in keinem Kreis`);
  ok(m.fskLevel === stufeAus(m.birthday), `3 ${m.id}: Stufe ${m.fskLevel} passt nicht zum Geburtsdatum`);
  ok(m.geraete.length > 0 && m.geraete.filter((g) => g.isMain).length === 1, `3 ${m.id}: genau ein Hauptgerät`);
  const minderjaehrig = m.fskLevel < 18;
  ok(minderjaehrig === m.verwalter.length > 0, `3 ${m.id}: minderjährig genau dann, wenn verwaltet`);
  ok((m.taschengeld === null) || minderjaehrig, `3 ${m.id}: Taschengeld nur für Kinder`);
  for (const v of m.verwalter) {
    const vw = STADT_MENSCHEN.find((x) => x.id === v);
    ok(vw && vw.fskLevel === 18, `3 ${m.id}: Verwalter ${v} fehlt oder ist nicht erwachsen`);
    ok(STADT_KREISE.some((k) => k.mitglieder.includes(m.id) && k.mitglieder.includes(v)),
      `3 ${m.id}: Verwalter ${v} teilt keinen Kreis mit dem Kind`);
  }
  if (minderjaehrig) {
    // Ein Kind kennt seine Familie — und niemanden sonst.
    for (const k of kontakteVon(m.id)) {
      ok(STADT_KREISE.some((kr) => kr.mitglieder.includes(m.id) && kr.mitglieder.includes(k.id)),
        `3 ${m.id} kennt ${k.id} außerhalb seiner Familie`);
    }
  }
  for (const k of kontakteVon(m.id)) {
    ok(kontakteVon(k.id).some((x) => x.id === m.id), `3 ${m.id} kennt ${k.id}, aber nicht umgekehrt`);
  }
}
// Die Welt altert nicht: wer heute 14 ist, ist es an jedem Tag, an dem die
// Demo lädt — auch am Tag vor und am Tag seines Geburtstags.
const stufe = (a) => (a >= 18 ? 18 : a >= 16 ? 16 : a >= 12 ? 12 : a >= 6 ? 6 : 0);
for (const tag of ['2026-10-02', '2028-03-13', '2028-03-14', '2031-12-31', '2032-01-01']) {
  const heute = new Date(`${tag}T12:00:00`);
  for (const [a, md] of [[9, '07-29'], [14, '02-11'], [16, '03-14'], [11, '09-12'], [17, '12-31'], [41, '01-01']]) {
    ok(stufeAus(geboren(a, md, heute), heute) === stufe(a), `3 am ${tag} ist, wer ${a} ist (${md}), nicht ${a}`);
  }
}
for (const [a, b] of FREUNDE) ok(da.has(a) && da.has(b) && a !== b, `3 Freundschaft ${a}–${b}`);

const mitliste = [
  ...STADT_TERMINE.map((e) => ({ was: `Termin „${e.titel}"`, von: e.von, mit: e.mit })),
  ...STADT_AUFGABEN.map((e) => ({ was: `Aufgabe „${e.titel}"`, von: e.von, mit: e.mit })),
  ...STADT_LISTEN.map((e) => ({ was: `Liste „${e.titel}"`, von: e.von, mit: e.mit })),
];
for (const e of mitliste) {
  ok(e.mit.includes(e.von), `3 ${e.was}: der Anleger ${e.von} ist nicht dabei`);
  for (const p of e.mit) ok(da.has(p), `3 ${e.was}: ${p} gibt es nicht`);
  ok(new Set(e.mit).size === e.mit.length, `3 ${e.was}: jemand steht doppelt drin`);
}
for (const t of STADT_TERMINE) {
  ok(t.wochentag >= 0 && t.wochentag <= 6, `3 Termin „${t.titel}": Wochentag ${t.wochentag}`);
  ok(/^\d\d:\d\d$/.test(t.zeit), `3 Termin „${t.titel}": Uhrzeit ${t.zeit}`);
}
const mitgliedVon = (kreis, wer) => STADT_KREISE.find((k) => k.id === kreis)?.mitglieder.includes(wer);
for (const p of STADT_PINNWAND) ok(mitgliedVon(p.kreis, p.von), `3 Pinnwand ${p.kreis}: ${p.von} ist kein Mitglied`);
for (const u of STADT_UMFRAGEN) {
  ok(mitgliedVon(u.kreis, u.von), `3 Umfrage ${u.kreis}: ${u.von} ist kein Mitglied`);
  for (const [wer, wahl] of Object.entries(u.stimmen)) {
    ok(mitgliedVon(u.kreis, wer), `3 Umfrage ${u.kreis}: ${wer} stimmt ab, ist aber kein Mitglied`);
    ok(Number.isInteger(wahl) && wahl >= 0 && wahl < u.optionen.length, `3 Umfrage ${u.kreis}: Wahl ${wahl}`);
  }
}
for (const b of STADT_MITBRINGEN) {
  ok(mitgliedVon(b.kreis, b.von), `3 Mitbringen ${b.kreis}: ${b.von} ist kein Mitglied`);
  for (const e of b.eintraege) if (e.wer) ok(mitgliedVon(b.kreis, e.wer), `3 Mitbringen ${b.kreis}: ${e.wer}`);
}
for (const a of STADT_AUSGABEN) {
  const k = STADT_KREISE.find((x) => x.id === a.kreis);
  ok(k && k.mitglieder.includes(a.zahler), `3 Ausgabe ${a.notiz}: ${a.zahler} ist kein Mitglied`);
  ok(k && Number.isInteger(a.cent) && a.cent % k.mitglieder.length === 0,
    `3 Ausgabe ${a.notiz}: ${a.cent} Cent gehen durch ${k?.mitglieder.length} nicht ohne Rest auf`);
}

console.log(`demo-stadt: ${STADT_MENSCHEN.length} Menschen, ${STADT_KREISE.length} Kreise — ${geprueft} Prüfungen grün.`);
