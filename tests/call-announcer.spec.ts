import { test, expect, type Page } from '@playwright/test';

/**
 * Ein Anruf wird angesagt, auch wenn das Anruf-Fenster erst mit ihm erscheint
 * (Deckblatt 1745at, Card 0.1.64, **R5**).
 *
 * WORUM ES GEHT. `CallOverlay` wird eingehängt, wenn ein Anruf beginnt. Ein
 * Ansage-Bereich IN dem Fenster kam mit dem ersten Zustand herein und blieb
 * stumm — beim eingehenden Anruf, während der Chat offen ist, erfuhr also niemand
 * ohne Blick auf den Schirm, dass jemand anruft. Seitdem meldet das Fenster
 * seinen Zustand an `CallAnnouncer`, der an der App-Wurzel steht.
 *
 * WIE GEMESSEN. Vor dem Anruf werden alle Live-Regionen im Wirt markiert. Nach
 * dem Anruf wird gefragt: steht der Anruf-Text in einer MARKIERTEN Region, die
 * ihre Rolle noch trägt? Eine Region, die mit dem Fenster hereinkam, trägt keine
 * Marke und zählt nicht — so fragt der Lauf nach der Wirkung, nicht nach dem
 * Merkmal.
 *
 * EICHUNG IN BEIDE RICHTUNGEN. Ohne `CallAnnouncer` (der Stand vor 1745at) muss
 * dieselbe Messung „nicht angesagt" sagen, obwohl der Text sichtbar dasteht.
 *
 * WAS ER NICHT MISST: was eine echte Sprachausgabe daraus macht; und ob
 * `App.tsx` den Ansager wirklich unbedingt einhängt — das steht dort als Satz.
 */

type Angesagt = { alert: string; status: string; sichtbar: string };
const MODUL = '/tests/call-announcer.mount.ts';

async function helfer(page: Page) {
  await page.goto('/');
  return page.evaluateHandle(async (m) => import(m), MODUL);
}

test('eingehender Anruf: dringend angesagt, mit Namen und Art', async ({ page }) => {
  const m = await helfer(page);
  const vorher = await page.evaluate((mod) => mod.aufbauen({ mitAnsager: true, locked: false, namenErlaubt: false }), m) as number;
  expect(vorher, 'Aufbau: zwei stehende Bereiche vor dem Anruf').toBe(2);
  const t = await page.evaluate((mod) => mod.TEXTE, m) as Record<string, string>;
  const name = await page.evaluate((mod) => mod.NAME, m) as string;

  const leer = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  expect(leer.alert + leer.status, 'Aufbau: vor dem Anruf sagen sie nichts').toBe('');

  await page.evaluate((mod) => mod.zustand('incoming'), m);
  const a = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  // ANKER: das Fenster steht wirklich da.
  expect(a.sichtbar, 'Anker: das Anruf-Fenster zeigt den Anruf').toContain(t.incomingAudio);
  // DIE ZUSAGE.
  expect(a.alert, 'in einem vorher stehenden, dringenden Bereich').toContain(t.incomingAudio);
  expect(a.alert, 'mit dem Namen (offen, keine Sperre)').toContain(name);
  expect(a.status, 'nicht doppelt im höflichen Bereich').toBe('');

  // Weiter zum Aufbau: der dringende Bereich leert sich, der höfliche sagt den Fortgang.
  await page.evaluate((mod) => mod.zustand('connecting'), m);
  const b = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  expect(b.alert, 'nach dem Annehmen ist „eingehend" vorbei').toBe('');
  expect(b.status, 'der Aufbau wird höflich angesagt').toContain(t.connecting);

  // Fenster weg → nichts bleibt stehen.
  await page.evaluate((mod) => mod.zustand('idle'), m);
  const c = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  expect(c.alert + c.status, 'nach dem Anruf steht keine alte Ansage mehr da').toBe('');
  await page.evaluate((mod) => mod.abraeumen(), m);
});

test('eigener Anruf: das Wählen wird höflich angesagt, ohne Namen', async ({ page }) => {
  const m = await helfer(page);
  await page.evaluate((mod) => mod.aufbauen({ mitAnsager: true, locked: false, namenErlaubt: false }), m);
  const t = await page.evaluate((mod) => mod.TEXTE, m) as Record<string, string>;
  const name = await page.evaluate((mod) => mod.NAME, m) as string;
  await page.evaluate((mod) => mod.zustand('dialing'), m);
  const a = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  expect(a.sichtbar, 'Anker: das Fenster zeigt das Wählen').toContain(t.dialing);
  expect(a.status, 'höflich angesagt').toContain(t.dialing);
  expect(a.alert, 'nicht dringend').toBe('');
  expect(a.status, 'ohne Namen — wen er anruft, weiß er').not.toContain(name);
  await page.evaluate((mod) => mod.abraeumen(), m);
});

test('S16: hinter der Sperre und Schalter AUS — der Anruf ja, der Name nein', async ({ page }) => {
  const m = await helfer(page);
  await page.evaluate((mod) => mod.aufbauen({ mitAnsager: true, locked: true, namenErlaubt: false, callType: 'video' }), m);
  const t = await page.evaluate((mod) => mod.TEXTE, m) as Record<string, string>;
  const name = await page.evaluate((mod) => mod.NAME, m) as string;
  await page.evaluate((mod) => mod.zustand('incoming'), m);
  const a = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  // ANKER: angesagt wird überhaupt — sonst bestünde die Abwesenheit des Namens trivial.
  expect(a.alert, 'Anker: der Anruf wird angesagt').toContain(t.incomingVideo);
  expect(a.alert, 'aber ohne Namen').not.toContain(name);
  expect(a.sichtbar, 'und auch sichtbar steht kein Name').not.toContain(name);
  await page.evaluate((mod) => mod.abraeumen(), m);
});

test('S16: hinter der Sperre und Schalter AN — der Name darf gesagt werden', async ({ page }) => {
  const m = await helfer(page);
  await page.evaluate((mod) => mod.aufbauen({ mitAnsager: true, locked: true, namenErlaubt: true }), m);
  const name = await page.evaluate((mod) => mod.NAME, m) as string;
  await page.evaluate((mod) => mod.zustand('incoming'), m);
  const a = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  expect(a.alert, 'die Wahl des Nutzers gilt auch hier').toContain(name);
  await page.evaluate((mod) => mod.abraeumen(), m);
});

test('Eichung: ohne stehende Ansage-Stelle schlägt die Messung an', async ({ page }) => {
  const m = await helfer(page);
  const vorher = await page.evaluate((mod) => mod.aufbauen({ mitAnsager: false, locked: false, namenErlaubt: false }), m) as number;
  expect(vorher, 'Aufbau: vor dem Anruf steht keine Region').toBe(0);
  const t = await page.evaluate((mod) => mod.TEXTE, m) as Record<string, string>;
  await page.evaluate((mod) => mod.zustand('incoming'), m);
  const a = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  expect(a.sichtbar, 'Anker: der Anruf steht sichtbar da').toContain(t.incomingAudio);
  expect(a.alert + a.status, 'aber in keiner vorher stehenden Region — die Messung erkennt es').toBe('');
  await page.evaluate((mod) => mod.abraeumen(), m);
});

// ── Gruppenanruf (1745ay) ────────────────────────────────────────────────────
// `SpaceCallOverlay` hängt genauso erst am Anruf wie das Einzel-Fenster. Ein
// EINGEHENDER Gruppenanruf läuft über den Streifen; hier geht es um die Zustände
// danach, die der Mensch selbst ausgelöst hat — höflich, mit dem Gruppennamen.

test('Gruppenanruf: Beitreten, im Anruf, Verlassen — höflich, mit Gruppenname', async ({ page }) => {
  const m = await helfer(page);
  await page.evaluate((mod) => mod.aufbauen({ mitAnsager: true, locked: false, namenErlaubt: false }), m);
  const t = await page.evaluate((mod) => mod.TEXTE, m) as Record<string, string>;
  const gruppe = await page.evaluate((mod) => mod.GRUPPE, m) as string;

  await page.evaluate((mod) => mod.gruppenZustand('joining'), m);
  const a = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  expect(a.sichtbar, 'Anker: das Gruppen-Fenster zeigt den Beitritt').toContain(t.groupJoining);
  expect(a.status, 'der Beitritt wird höflich angesagt').toContain(t.groupJoining);
  expect(a.status, 'mit dem Gruppennamen').toContain(gruppe);
  expect(a.alert, 'nicht dringend').toBe('');

  await page.evaluate((mod) => mod.gruppenZustand('active'), m);
  const b = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  expect(b.status, 'ob der Beitritt geklappt hat, wird gesagt').toContain(t.groupJoined);
  expect(b.status, 'der Beitritt steht nicht mehr da').not.toContain(t.groupJoining);

  await page.evaluate((mod) => mod.gruppenZustand('leaving'), m);
  const c = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  expect(c.status, 'das Verlassen wird gesagt').toContain(t.groupLeaving);

  await page.evaluate((mod) => mod.gruppenZustand('idle'), m);
  const d = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  expect(d.alert + d.status, 'nach dem Gruppenanruf steht keine alte Ansage mehr da').toBe('');
  await page.evaluate((mod) => mod.abraeumen(), m);
});

test('Gruppenanruf S16: hinter der Sperre und Schalter AUS — der Zustand ja, der Gruppenname nein', async ({ page }) => {
  const m = await helfer(page);
  await page.evaluate((mod) => mod.aufbauen({ mitAnsager: true, locked: true, namenErlaubt: false }), m);
  const t = await page.evaluate((mod) => mod.TEXTE, m) as Record<string, string>;
  const gruppe = await page.evaluate((mod) => mod.GRUPPE, m) as string;
  await page.evaluate((mod) => mod.gruppenZustand('active'), m);
  const a = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  // ANKER: angesagt wird überhaupt — sonst bestünde die Abwesenheit trivial.
  expect(a.status, 'Anker: der Zustand wird angesagt').toContain(t.groupJoined);
  expect(a.status, 'aber ohne Gruppennamen').not.toContain(gruppe);
  expect(a.sichtbar, 'und auch sichtbar steht kein Gruppenname').not.toContain(gruppe);
  await page.evaluate((mod) => mod.abraeumen(), m);
});

test('Gruppenanruf S16: hinter der Sperre und Schalter AN — der Gruppenname darf gesagt werden', async ({ page }) => {
  const m = await helfer(page);
  await page.evaluate((mod) => mod.aufbauen({ mitAnsager: true, locked: true, namenErlaubt: true }), m);
  const gruppe = await page.evaluate((mod) => mod.GRUPPE, m) as string;
  await page.evaluate((mod) => mod.gruppenZustand('joining'), m);
  const a = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  expect(a.status, 'die Wahl des Nutzers gilt auch hier').toContain(gruppe);
  await page.evaluate((mod) => mod.abraeumen(), m);
});

test('Eichung Gruppenanruf: ohne stehende Ansage-Stelle schlägt die Messung an', async ({ page }) => {
  const m = await helfer(page);
  await page.evaluate((mod) => mod.aufbauen({ mitAnsager: false, locked: false, namenErlaubt: false }), m);
  const t = await page.evaluate((mod) => mod.TEXTE, m) as Record<string, string>;
  await page.evaluate((mod) => mod.gruppenZustand('joining'), m);
  const a = await page.evaluate((mod) => mod.angesagt(), m) as Angesagt;
  expect(a.sichtbar, 'Anker: der Beitritt steht sichtbar da').toContain(t.groupJoining);
  expect(a.alert + a.status, 'aber in keiner vorher stehenden Region — die Messung erkennt es').toBe('');
  await page.evaluate((mod) => mod.abraeumen(), m);
});
