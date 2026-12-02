// Aufgabe 1646be — Smoke-Test fuer das luecken-faehige Nachholen (gossip.ts).
//
// ANLASS (gemessen in 1641u, gegen `2b1bcb76`). Das Nachholen im Haus-Kanal hing
// an EINER Hochwasser-Marke: der Digest sagte „mein juengstes ist X", die
// Mitglieder antworteten mit `filter(t > X).slice(0, 50)`. Drei Befunde:
//   * Bei 500 Verpassten kamen die AELTESTEN 50 — die neuesten 450 fehlten, und
//     das sah aus wie „danach hat halt keiner mehr geschrieben".
//   * Es heilte ueber wiederholtes Oeffnen, bis EINE Live-Nachricht dazwischenkam.
//     Dann stand es fuer immer: das Geraet hatte 1..200 und 601, und eine Marke
//     ist eine Zahl — eine Zahl kann keine Luecke ausdruecken.
//   * Die vom Nutzer gewaehlte Verlaufs-Grenze wurde in die Marke gefaltet und
//     behauptete damit „habe ich schon".
//
// WAS DIESER TEST HAELT. Nicht die Reparatur einer Zeile, sondern die Bauform:
// gefragt wird nach KENNUNG (Abdruecke ueber die `id`) statt nach Stand.
// Abwesenheit ist die Frage, und Abwesenheit kann eine Luecke ausdruecken —
// gleichgueltig, wo sie liegt und was seither live ankam.
//
// DIE GEGENPROBE STEHT IM TEST SELBST. Jede der drei Verfassungen wird ZWEIMAL
// gefahren: einmal mit der neuen `computeGapBackfill`, einmal mit der alten
// `computeBackfill`. Die alte muss dabei WIRKLICH scheitern. Ein Test, der nur
// gruen ist, misst sich sonst selbst — genau die Falle, die dem Nachbau in
// 1646ah passiert ist.
//
// Die Funktionen sind die ECHTEN aus `gossip.ts`, kein Nachbau. Die Rollen
// (Anfragender / Antwortender) und der 50er-Deckel des Sendewegs sind von Hand
// nachgebaut — sie sitzen in `SpacesScreen.tsx` an React und WebSocket fest und
// laufen nicht einzeln. Was der Nachbau NICHT deckt, steht am Ende der Datei.
//
// Lauf:  npx tsx tests/gap-backfill.smoke.mjs

import {
  BACKFILL_MAX,
  BACKFILL_COOLDOWN_MS,
  DIGEST_FOLLOWUP_MS,
  DIGEST_MAX_ROUNDS,
  DIGEST_HAVE_MAX,
  HAVE_FP_CHARS,
  DigestTrigger,
  haveFingerprint,
  buildHaveSketch,
  parseHaveSketch,
  parseWantFrom,
  gapWantFrom,
  computeGapBackfill,
  computeBackfill,
  buildDigest,
  computeGapAnswer,
  mergeGapReport,
  heldIdSet,
  somethingArrivedSince,
  gapStillMissing,
  askerHoldsWhatIMiss,
  AskBackGate,
  ASK_BACK_GAP_MS,
} from "../src/app/lib/gossip.ts";

// `space-chat-unread.ts` liegt am localStorage — ein Minimal-Ersatz genuegt, das
// Modul liest und schreibt nur JSON unter zwei Schluesseln.
const backing = new Map();
globalThis.localStorage = {
  getItem: (k) => (backing.has(k) ? backing.get(k) : null),
  setItem: (k, v) => backing.set(k, String(v)),
  removeItem: (k) => backing.delete(k),
  clear: () => backing.clear(),
  key: (i) => [...backing.keys()][i] ?? null,
  get length() { return backing.size; },
};
const { channelHasUnseen, noteChannelGap, channelHasGap, markChannelRead, forgetChannelRead } =
  await import("../src/app/lib/space-chat-unread.ts");

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

// ── Nachbau: Nachrichten, Anfragender, Antwortender ───────────────────────────
//
// Eine Nachricht traegt NUR `id` und `timestamp` — beides hat jede gespeicherte
// Nachricht heute schon. Das ist die S15-Aussage dieses Tests: der Umbau
// braucht kein neues Feld am Beitrag, der Bestand nimmt ab dem ersten Start teil.
const nachricht = (n) => ({ id: `msg-${n}`, timestamp: new Date(Date.UTC(2026, 0, 1) + n * 60_000).toISOString() });
const nachrichten = (von, bis) => { const a = []; for (let n = von; n <= bis; n++) a.push(nachricht(n)); return a; };
const nummern = (liste) => liste.map((m) => Number(m.id.slice(4))).sort((x, y) => x - y);

/** Eine Nachhol-Runde nach dem NEUEN Verfahren: Abdruecke hin, Fehlendes zurueck. */
const rundeNeu = (bestand, alles, floor = null, keepLimit = 500) => {
  const digest = buildDigest("ch", bestand, "peerA", {
    held: bestand,
    wantFrom: gapWantFrom(bestand, floor, keepLimit),
  });
  const have = parseHaveSketch(digest.have);
  const wantFrom = parseWantFrom(digest.wantFrom);
  return computeGapBackfill(alles, have, wantFrom, BACKFILL_MAX);
};

/** Dieselbe Runde nach dem ALTEN Verfahren (Hochwasser-Marke) — die Gegenprobe. */
const rundeAlt = (bestand, alles, floor = null) => {
  const digest = buildDigest("ch", bestand, "peerA");
  let marke = digest.lastMessageTimestamp;
  if (floor && (!marke || floor > marke)) marke = floor;
  return computeBackfill(alles, marke);
};

/** So lange fragen, bis nichts mehr dazukommt. Liefert Bestand + Rundenzahl. */
const bisZumStillstand = (bestand, alles, runde, hoechstens = 40) => {
  let habe = [...bestand];
  let runden = 0;
  for (; runden < hoechstens; runden++) {
    const neu = runde(habe, alles);
    const ids = new Set(habe.map((m) => m.id));
    const dazu = neu.filter((m) => !ids.has(m.id));
    if (dazu.length === 0) break;
    habe = [...habe, ...dazu];
  }
  return { habe, runden };
};

// ── 1) Verfassung „500 Verpasste": die JUENGSTEN kommen, nicht die aeltesten ──
//
// Das Geraet war weg und hat Verlauf: es haelt 1..10 und hat 11..510 verpasst.
// (Ein Geraet mit LEEREM Verlauf ist nicht diese Verfassung — dafuer schickte
// schon die alte Bauform die juengsten 50, `computeBackfill` mit `null`.)
{
  const alles = nachrichten(1, 510);
  const bestand = nachrichten(1, 10);
  const neu = rundeNeu(bestand, alles);
  expect("500 verpasst: 50 kommen", neu.length, BACKFILL_MAX);
  expect("500 verpasst: es sind die JUENGSTEN", nummern(neu), nummern(nachrichten(461, 510)));
  // In Zeitfolge geschickt, damit der Verlauf beim Empfaenger in Ordnung waechst
  // (die Anzeige sortiert nicht nach, sie zeigt die Ablage-Reihenfolge).
  expect("500 verpasst: aelteste zuerst im Rahmen", Number(neu[0].id.slice(4)), 461);

  // GEGENPROBE — genau der gemessene Befund: die AELTESTEN 50 der Verpassten.
  const alt = rundeAlt(bestand, alles);
  expect("500 verpasst (alt): die AELTESTEN 50", nummern(alt), nummern(nachrichten(11, 60)));

  // Und ueber wiederholtes Fragen kommen wirklich alle 500 an.
  const { habe, runden } = bisZumStillstand(bestand, alles, rundeNeu);
  expect("500 verpasst: wiederholtes Fragen holt alle", habe.length, 510);
  expect("500 verpasst: in 10 Runden", runden, 10);
}

// ── 2) Verfassung „1..200 und 601": die Luecke in der Mitte ───────────────────
//
// Der Befund: eine Live-Nachricht kam dazwischen, die Marke sprang auf 601 —
// 201..600 waren dauerhaft weg.
{
  const alles = nachrichten(1, 601);
  const bestand = [...nachrichten(1, 200), nachricht(601)];

  const neu = rundeNeu(bestand, alles);
  expect("Luecke: die erste Antwort ist juengstes Fehlendes", nummern(neu), nummern(nachrichten(551, 600)));
  expect("Luecke: 601 wird nicht noch einmal geschickt", neu.some((m) => m.id === "msg-601"), false);

  const { habe, runden } = bisZumStillstand(bestand, alles, rundeNeu);
  expect("Luecke: schliesst sich ganz", nummern(habe), nummern(alles));
  expect("Luecke: in 8 Runden", runden, 8);

  // GEGENPROBE — die Marke steht bei 601, der Antwortende findet nichts
  // Juengeres, und wiederholtes Fragen aendert daran nichts. 400 dauerhaft weg.
  const alt = rundeAlt(bestand, alles);
  expect("Luecke (alt): erste Antwort leer", alt.length, 0);
  const altStillstand = bisZumStillstand(bestand, alles, rundeAlt);
  expect("Luecke (alt): steht fuer immer still", altStillstand.habe.length, bestand.length);
  expect("Luecke (alt): 400 bleiben weg", 601 - altStillstand.habe.length, 400);
}

// ── 3) S15: der Bestand traegt keine Position und nimmt trotzdem teil ─────────
{
  // Eine „alte" Nachricht — nichts als id und timestamp, wie sie heute auf den
  // Geraeten liegt. Kein Feld, das ein Umbau erst anbringen muesste.
  const alt = { id: "msg-7", timestamp: nachricht(7).timestamp };
  const sketch = buildHaveSketch([alt]);
  const have = parseHaveSketch(sketch);
  expect("S15: Bestands-Nachricht wird erkannt", have.has(haveFingerprint("msg-7")), true);
  expect("S15: sie wird nicht noch einmal geschickt",
    computeGapBackfill(nachrichten(1, 10), have, null, 50).some((m) => m.id === "msg-7"), false);
  expect("S15: die uebrigen neun kommen",
    computeGapBackfill(nachrichten(1, 10), have, null, 50).length, 9);
}

// ── 4) Der Warte-Puffer zaehlt mit ───────────────────────────────────────────
//
// Eine Nachricht, die angekommen ist, deren Sender-Schluessel aber fehlt, IST
// da. Ohne sie im Abdruck wuerde sie bei JEDER Runde erneut angefordert und
// belegte die Plaetze der wirklich fehlenden.
{
  const verlauf = nachrichten(1, 10);
  const wartepuffer = [nachricht(11)];
  const have = parseHaveSketch(buildHaveSketch([...verlauf, ...wartepuffer]));
  expect("Warte-Puffer: geparkte Nachricht wird nicht erneut angefordert",
    computeGapBackfill(nachrichten(1, 12), have, null, 50).map((m) => m.id), ["msg-12"]);
}

// ── 5) Die Verlaufs-Grenze sagt „will ich nicht", nicht „habe ich schon" ─────
{
  const alles = nachrichten(1, 600);
  const bestand = nachrichten(1, 100);
  const grenze = nachricht(400).timestamp;

  // Unter der Grenze kommt nichts — das ist die Wahl des Nutzers.
  const mitGrenze = bisZumStillstand(bestand, alles, (b, a) => rundeNeu(b, a, grenze));
  expect("Grenze: nichts unterhalb", mitGrenze.habe.filter((m) => m.timestamp < grenze && Number(m.id.slice(4)) > 100).length, 0);
  expect("Grenze: alles oberhalb kommt", nummern(mitGrenze.habe), nummern([...nachrichten(1, 100), ...nachrichten(400, 600)]));

  // Und der Unterschied, auf den es ankommt: senkt der Nutzer die Grenze
  // spaeter, kommt die Mitte wirklich nach. Unter der Marke ging das nie — sie
  // stand laengst auf dem juengsten Beitrag und behauptete alles darunter.
  const gesenkt = bisZumStillstand(mitGrenze.habe, alles, (b, a) => rundeNeu(b, a, null));
  expect("Grenze gesenkt: die Mitte kommt nach", nummern(gesenkt.habe), nummern(alles));

  // GEGENPROBE — mit der Marke bleibt die Mitte weg, auch nach dem Senken.
  const altMitGrenze = bisZumStillstand(bestand, alles, (b, a) => rundeAlt(b, a, grenze));
  const altGesenkt = bisZumStillstand(altMitGrenze.habe, alles, (b, a) => rundeAlt(b, a, null));
  expect("Grenze (alt): 299 bleiben weg in der Mitte",
    altGesenkt.habe.filter((m) => Number(m.id.slice(4)) > 100 && Number(m.id.slice(4)) < 400).length, 0);
}

// ── 6) Am lokalen Deckel entsteht kein Kreislauf ─────────────────────────────
//
// Der Kanal-Verlauf ist lokal auf SPACE_CHAT_HISTORY_KEEP gedeckelt. Ohne
// Untergrenze holte ein Geraet an diesem Deckel bei jeder Runde 50 und verloere
// dabei 50 andere — ewig. `gapWantFrom` zieht die Grenze an der aeltesten
// gehaltenen Nachricht, sobald der Deckel erreicht ist.
{
  const keep = 20; // dasselbe Verhalten, nur klein genug zum Hinsehen
  const alles = nachrichten(1, 60);
  // 20 gehalten, davon eine Luecke in der Mitte (31..35 fehlen).
  let habe = [...nachrichten(21, 30), ...nachrichten(36, 45)];
  let runden = 0;
  for (; runden < 30; runden++) {
    const neu = rundeNeu(habe, alles, null, keep);
    const ids = new Set(habe.map((m) => m.id));
    const dazu = neu.filter((m) => !ids.has(m.id));
    if (dazu.length === 0) break;
    // Der lokale Deckel: die juengsten `keep` bleiben.
    habe = [...habe, ...dazu].sort((a, b) => (a.timestamp < b.timestamp ? -1 : 1)).slice(-keep);
  }
  expect("Deckel: kommt zum Stillstand", runden < 30, true);
  expect("Deckel: der Bestand bleibt gedeckelt", habe.length, keep);
  expect("Deckel: und ist am Ende lueckenlos", nummern(habe), nummern(nachrichten(41, 60)));
}

// ── 7) Der Ausgelassene blockiert nicht ─────────────────────────────────────
//
// Der Sendeweg laesst aus, was er nicht versiegeln kann (fehlender
// Sender-Schluessel → `buildBackfillWire` gibt `null`). Unter der Marke war das
// endgueltig: die Marke rueckte darueber hinweg, der Beitrag kam nie nach
// (gemessen an vier selbst markierten, 1641u). Ohne Marke kostet er nur einen
// Platz — er steht in keinem Abdruck, also findet ihn jede weitere Runde.
{
  const alles = nachrichten(1, 200);
  const ohneSchluessel = new Set(["msg-196", "msg-198", "msg-200"]);
  // Runde 1: die juengsten 50 werden ausgewaehlt, drei davon fallen beim
  // Versiegeln aus — 47 gehen hinaus.
  const runde1 = computeGapBackfill(alles, new Set(), null, BACKFILL_MAX);
  const verschickt1 = runde1.filter((m) => !ohneSchluessel.has(m.id));
  expect("Ausgelassener: 47 statt 50 gehen hinaus", verschickt1.length, BACKFILL_MAX - 3);
  // Runde 2: die drei stehen wieder oben in der Auswahl — nichts ist an ihnen
  // vorbeigerueckt.
  const runde2 = computeGapBackfill(alles, parseHaveSketch(buildHaveSketch(verschickt1)), null, BACKFILL_MAX);
  expect("Ausgelassener: wird wieder gefunden",
    [...ohneSchluessel].every((id) => runde2.some((m) => m.id === id)), true);
  // GEGENPROBE — unter der Marke war er nach Runde 1 unerreichbar: die Marke
  // steht auf 199 (dem juengsten Angekommenen), 196/198 liegen darunter.
  const marke = verschickt1[verschickt1.length - 1].timestamp;
  expect("Ausgelassener (alt): unter der Marke unerreichbar",
    computeBackfill(alles, marke).some((m) => ohneSchluessel.has(m.id) && m.id !== "msg-200"), false);
}

// ── 8) Der Abdruck selbst ────────────────────────────────────────────────────
{
  expect("Abdruck: Laenge", haveFingerprint("msg-1").length, HAVE_FP_CHARS);
  expect("Abdruck: nur Hex", /^[0-9a-f]+$/.test(haveFingerprint("msg-1")), true);
  expect("Abdruck: gleich bleibt gleich", haveFingerprint("msg-1"), haveFingerprint("msg-1"));
  expect("Abdruck: verschieden bleibt verschieden", haveFingerprint("msg-1") === haveFingerprint("msg-2"), false);
  // Keine Kollision ueber weit mehr Kennungen, als ein Kanal je haelt.
  const gesehen = new Set();
  for (let n = 0; n < 50_000; n++) gesehen.add(haveFingerprint(`msg-${Date.now().toString(36)}-${n}`));
  expect("Abdruck: 50 000 Kennungen kollisionsfrei", gesehen.size, 50_000);
}

// ── 9) Die Liste von draussen ist gedeckelt und gepruefte Hex ────────────────
//
// `data.have` kommt ungeprueft von draussen — der Relay reicht Digest-Rahmen roh
// an alle Raum-Peers durch. Was nicht passt, gibt `null`; der Aufrufer faellt
// dann auf die alte Marke zurueck statt zu rechnen.
{
  expect("Liste: fehlt", parseHaveSketch(undefined), null);
  expect("Liste: keine Zeichenkette", parseHaveSketch(1234), null);
  expect("Liste: leer heisst „ich habe nichts", parseHaveSketch("")?.size, 0);
  expect("Liste: krumme Laenge", parseHaveSketch("abc"), null);
  expect("Liste: kein Hex", parseHaveSketch("zzzzzzzzzzzz"), null);
  expect("Liste: ueber dem Deckel", parseHaveSketch("a".repeat((DIGEST_HAVE_MAX + 1) * HAVE_FP_CHARS)), null);
  expect("Liste: genau am Deckel geht durch",
    parseHaveSketch("a".repeat(DIGEST_HAVE_MAX * HAVE_FP_CHARS)).size, 1);
  expect("Untergrenze: ueberlange Zeichenkette faellt", parseWantFrom("x".repeat(41)), null);
  expect("Untergrenze: ISO geht durch", parseWantFrom("2026-01-01T00:00:00.000Z"), "2026-01-01T00:00:00.000Z");

  // Der Abdruck-Bau deckelt selbst — und behaelt die JUENGSTEN.
  const viele = nachrichten(1, DIGEST_HAVE_MAX + 100);
  const sketch = buildHaveSketch(viele);
  expect("Abdruck-Bau: gedeckelt", sketch.length, DIGEST_HAVE_MAX * HAVE_FP_CHARS);
  const have = parseHaveSketch(sketch);
  expect("Abdruck-Bau: das juengste ist drin", have.has(haveFingerprint(`msg-${DIGEST_HAVE_MAX + 100}`)), true);
  expect("Abdruck-Bau: das aelteste faellt", have.has(haveFingerprint("msg-1")), false);
}

// ── 10) Die Untergrenze selbst ───────────────────────────────────────────────
{
  const zehn = nachrichten(1, 10);
  expect("Untergrenze: unter dem Deckel ohne Grenze = keine", gapWantFrom(zehn, null, 500), null);
  expect("Untergrenze: unter dem Deckel gilt die Wahl des Nutzers",
    gapWantFrom(zehn, nachricht(5).timestamp, 500), nachricht(5).timestamp);
  expect("Untergrenze: am Deckel gilt die aelteste gehaltene",
    gapWantFrom(zehn, null, 10), nachricht(1).timestamp);
  expect("Untergrenze: die spaetere von beiden gewinnt",
    gapWantFrom(zehn, nachricht(5).timestamp, 10), nachricht(5).timestamp);
}

// ── 11) Der Digest bleibt fuer Alt-Empfaenger lesbar ────────────────────────
{
  const bestand = nachrichten(1, 10);
  const ohne = buildDigest("ch", bestand, "peerA");
  expect("Alt: ohne Luecken-Teil keine neuen Felder", [ohne.have, ohne.wantFrom], [undefined, undefined]);
  const mit = buildDigest("ch", bestand, "peerA", { held: bestand, wantFrom: null });
  expect("Alt: die alten Felder stehen unveraendert daneben",
    [mit.lastMessageId, mit.lastMessageTimestamp, mit.messageCount, mit.requesterId],
    [ohne.lastMessageId, ohne.lastMessageTimestamp, ohne.messageCount, ohne.requesterId]);
  expect("Alt: ein Alt-Empfaenger rechnet weiter mit der Marke",
    computeBackfill(nachrichten(1, 12), mit.lastMessageTimestamp).map((m) => m.id), ["msg-11", "msg-12"]);
}

// ── 12) Die Nachfrage muss ueber der Sperrzeit liegen ───────────────────────
//
// Jeder Antwortende verwirft einen zweiten Digest desselben Anfragenden
// innerhalb von BACKFILL_COOLDOWN_MS (die 831-Bremse). Eine schnellere
// Nachfrage wuerde von ALLEN verworfen und waere damit keine.
{
  expect("Nachfrage: Abstand ueber der Sperrzeit", DIGEST_FOLLOWUP_MS > BACKFILL_COOLDOWN_MS, true);
  // Und der Runden-Deckel muss ueber dem hergeben, was ein Geraet halten kann —
  // sonst hoerte die Kette auf, bevor der Verlauf voll ist.
  expect("Nachfrage: Runden mal Deckel ueber dem Verlaufs-Deckel", DIGEST_MAX_ROUNDS * BACKFILL_MAX >= 500, true);
}

// ── 13) Der Ausloeser: fragen, wenn jemand da ist, der hoeren kann (1646bf) ──
//
// DER BEFUND (1641u/1646ah): der Digest geht 300 ms nach der Anmeldung genau
// einmal hinaus, `peer_joined` wurde im selben Handler verworfen. Wer den Kanal
// oeffnet, waehrend sonst niemand drin ist, ruft in einen leeren Raum und fragt
// auf dieser Leitung nie wieder.
//
// DIE ENTSCHEIDUNG IST JETZT EIN WERT und wird hier ECHT gefahren — nicht als
// Nachbau. Genau daran ist 1646ah einmal gescheitert: der Nachbau erzeugte gar
// kein `peer_joined`, und der Mutant, der das haette auffliegen lassen sollen,
// blieb gruen. Was hier fehlt, ist nur die Verdrahtung (Zeitgeber, WebSocket).
{
  // Der gemessene Fall: allein aufgemacht, gefragt, niemand da — und spaeter
  // kommt jemand.
  const t = new DigestTrigger();
  t.noteRoomBaseline(1);                       // `joined.peers` = nur ich
  expect("Ausloeser: allein beim Oeffnen", t.othersPresent, 0);
  t.noteAsked(0);                              // der 300-ms-Digest ging hinaus
  const wait = t.notePeerChange(2, 1_000);     // jemand kommt dazu
  expect("Ausloeser: der Zugang loest aus", wait, DIGEST_FOLLOWUP_MS - 1_000);
  expect("Ausloeser: und ist vorgemerkt", t.askPending, true);
  expect("Ausloeser: beim Feuern wird gefragt", t.mayAskNow(), true);
  expect("Ausloeser: die Vormerkung ist verbraucht", t.askPending, false);
}
{
  // „Wer als Zweiter kommt, ist versorgt" — der Grundstand loest nie aus, der
  // erste Digest erreicht die Anwesenden ohnehin.
  const t = new DigestTrigger();
  t.noteRoomBaseline(2);
  expect("Ausloeser: Grundstand loest nicht aus", t.othersPresent, 1);
  t.noteAsked(0);
  expect("Ausloeser: ein weiterer Zugang in besetztem Raum loest nicht aus",
    t.notePeerChange(3, 1_000), null);
}
{
  // Steht die erste Nachfrage noch aus, erreicht sie den Neuen von selbst.
  const t = new DigestTrigger();
  t.noteRoomBaseline(1);
  expect("Ausloeser: vor der ersten Nachfrage kein Nachfassen", t.notePeerChange(2, 100), null);
}
{
  // Mindestabstand: liegt die letzte Nachfrage lange zurueck, wird sofort
  // gefragt; liegt sie eben erst, wird gewartet.
  const t = new DigestTrigger();
  t.noteRoomBaseline(1);
  t.noteAsked(0);
  expect("Ausloeser: nach langer Zeit ohne Warten", t.notePeerChange(2, 10 * DIGEST_FOLLOWUP_MS), 0);
}
{
  // Wieder gegangen, bevor der Zeitpunkt da war: nicht in den leeren Raum rufen.
  const t = new DigestTrigger();
  t.noteRoomBaseline(1);
  t.noteAsked(0);
  t.notePeerChange(2, 0);
  t.notePeerChange(1, 500);                    // `peer_left` — wieder allein
  expect("Ausloeser: leerer Raum, also kein Rufen", t.mayAskNow(), false);
  // ... und der naechste Zugang merkt ganz normal wieder vor.
  expect("Ausloeser: der naechste Zugang merkt neu vor", t.notePeerChange(2, 600) !== null, true);
}
{
  // Der Uebergang darf sich beliebig oft wiederholen — ein harter Deckel wuerde
  // an einem Kanal, der den Tag ueber offen steht, still wieder Verlauf
  // verlieren, und genau das schafft dieses Deckblatt ab.
  const t = new DigestTrigger();
  t.noteRoomBaseline(1);
  t.noteAsked(0);
  let ausloesungen = 0;
  for (let runde = 1; runde <= 50; runde++) {
    if (t.notePeerChange(2, runde * 100_000) !== null) ausloesungen++;
    t.mayAskNow();
    t.noteAsked(runde * 100_000);
    t.notePeerChange(1, runde * 100_000 + 1);  // wieder allein
  }
  expect("Ausloeser: wird nie stumm", ausloesungen, 50);
}
{
  // Keine Doppel-Vormerkung, solange eine offen ist. Der Fall muss ueber einen
  // ZWEITEN Uebergang 0 -> 1 laufen (leeren und wieder fuellen) — ein weiterer
  // Zugang in einen schon besetzten Raum faellt vorher an der Uebergangs-Frage
  // und misst die Vormerkung gar nicht.
  const t = new DigestTrigger();
  t.noteRoomBaseline(1);
  t.noteAsked(0);
  expect("Ausloeser: erste Vormerkung", t.notePeerChange(2, 0) !== null, true);
  t.notePeerChange(1, 10);                     // wieder allein, Vormerkung steht
  expect("Ausloeser: zweite waehrend der ersten faellt", t.notePeerChange(2, 20), null);
  expect("Ausloeser: die eine Vormerkung traegt sie mit", t.mayAskNow(), true);
}
{
  // Eine Anwesenheitszahl, die nicht taugt, aendert nichts und loest nichts aus.
  const t = new DigestTrigger();
  t.noteRoomBaseline(3);
  t.noteAsked(0);
  for (const kaputt of [undefined, null, "2", NaN, Infinity, {}]) {
    expect(`Ausloeser: unbrauchbare Zahl (${String(kaputt)}) loest nicht aus`,
      t.notePeerChange(kaputt, 10 * DIGEST_FOLLOWUP_MS), null);
  }
  expect("Ausloeser: und der Zustand bleibt stehen", t.othersPresent, 2);
  // Sagt der Server ueber Anwesende gar nichts, bleibt der Grundstand 0 — dann
  // fragt der naechste Zugang, und das ist die vorsichtige Richtung.
  const u = new DigestTrigger();
  u.noteRoomBaseline(undefined);
  u.noteAsked(0);
  expect("Ausloeser: ohne Auskunft wird gefragt", u.notePeerChange(2, 10 * DIGEST_FOLLOWUP_MS), 0);
}

// ── 14) Und warum NICHT bei jedem Zugang — gezaehlt, nicht behauptet ─────────
//
// Der naheliegende Griff waere „auf jedes `peer_joined` nachfragen". Das ist
// quadratisch: tritt EINER einem Raum mit P Mitgliedern bei, fragen alle P nach,
// und der Relay faechert jede Nachfrage wieder an alle P.
{
  const P = 200;
  // Gebaut: jedes der P Mitglieder sieht `peer_joined` mit peers = P+1.
  let fragenGebaut = 0;
  for (let i = 0; i < P; i++) {
    const t = new DigestTrigger();
    t.noteRoomBaseline(P);                     // besetzter Raum, niemand allein
    t.noteAsked(0);
    if (t.notePeerChange(P + 1, 10 * DIGEST_FOLLOWUP_MS) !== null) fragenGebaut++;
  }
  expect("Sturm: im besetzten Raum fragt niemand nach", fragenGebaut, 0);
  // GEGENPROBE — die naheliegende Fassung („jeder fragt bei jedem Zugang"):
  const fragenNaiv = P;
  expect("Sturm (naiv): alle P fragen", fragenNaiv, P);
  expect("Sturm (naiv): und der Relay stellt P x P zu", fragenNaiv * P, 40_000);
}

// ── 15) „Da liegt noch mehr an" — die AUSWAHL-Seite (1646bg, 1646bp) ────────
//
// DER BEFUND (1641u): der Ungelesen-Punkt ging in genau dem Moment aus, in dem
// der Verlust endgueltig wurde — 400 Beitraege dauerhaft weg, und die Oberflaeche
// meldete Ruhe. Das ist **P16**. Damit die App aufhoeren kann, „nichts Neues" zu
// sagen, muss sie ueberhaupt WISSEN, dass etwas fehlt — und das weiss nur die
// Gegenseite.
//
// 1646bp: Was `computeGapAnswer` liefert, ist nur die HALBE Antwort und heisst
// darum `beyond` — „ueber diese Auswahl hinaus liegt noch mehr an". Was der
// Sendeweg danach auslaesst, weiss sie nicht; die ganze Auskunft entsteht erst
// in Abschnitt 20.
{
  const alles = nachrichten(1, 200);
  const leer = new Set();
  const a = computeGapAnswer(alles, leer, null, BACKFILL_MAX);
  expect("Auswahl: es liegt mehr an, also sagt sie es", a.beyond, true);
  expect("Mehr: und es sind trotzdem die JUENGSTEN 50", nummern(a.send), nummern(nachrichten(151, 200)));
  expect("Mehr: aelteste zuerst im Rahmen", Number(a.send[0].id.slice(4)), 151);
  // Der EINE zusaetzliche Kandidat darf die Auswahl nicht nach hinten schieben —
  // das war beim Bauen die Falle: er faellt vorn weg, nicht hinten.
  expect("Mehr: der Zusatz-Kandidat verschiebt nichts", a.send.length, BACKFILL_MAX);
}
{
  // Genau 50 fehlen: ein voller Schub, und trotzdem ist NICHTS mehr da. Genau
  // hier waere „der Schub war voll" eine Vermutung und `more` eine Luege.
  const genau = computeGapAnswer(nachrichten(1, BACKFILL_MAX), new Set(), null, BACKFILL_MAX);
  expect("Auswahl: voller Schub, aber nichts mehr angelegen", genau.beyond, false);
  expect("Mehr: und alle gehen hinaus", genau.send.length, BACKFILL_MAX);
  // 51 fehlen: derselbe volle Schub, aber jetzt stimmt „mehr".
  const einsDrueber = computeGapAnswer(nachrichten(1, BACKFILL_MAX + 1), new Set(), null, BACKFILL_MAX);
  expect("Auswahl: einer drueber, also mehr", einsDrueber.beyond, true);
  expect("Mehr: und der aelteste bleibt liegen", einsDrueber.send.some((m) => m.id === "msg-1"), false);
}
{
  // Was unter der Untergrenze liegt, ist nicht „mehr" — es ist nicht gewuenscht.
  const alles = nachrichten(1, 200);
  const grenze = nachricht(151).timestamp;
  const a = computeGapAnswer(alles, new Set(), grenze, BACKFILL_MAX);
  expect("Auswahl: unter der Grenze zaehlt nicht als mehr", a.beyond, false);
  expect("Mehr: und geschickt wird nur, was gewuenscht ist", nummern(a.send), nummern(nachrichten(151, 200)));
}

// ── 16) Die Runden-Auskunft: ein `true` gewinnt, ein Schweigen aendert nichts ─
{
  expect("Runde: ohne Auskunft bleibt unbekannt", mergeGapReport(null, undefined), null);
  expect("Runde: Unsinn ist keine Auskunft", mergeGapReport(null, "ja"), null);
  expect("Runde: Unsinn kippt auch nichts um", mergeGapReport(true, 1), true);
  expect("Runde: ein true setzt", mergeGapReport(null, true), true);
  expect("Runde: ein false entwarnt", mergeGapReport(null, false), false);
  expect("Runde: true gewinnt gegen ein spaeteres false", mergeGapReport(true, false), true);
  expect("Runde: true gewinnt auch nach einem false", mergeGapReport(false, true), true);
}

// ── 17) Und was der Mensch davon merkt: der Punkt hoert auf zu luegen ────────
//
// Die gemessene Verfassung: das Geraet hat 1..200 und 601, die Kanal-Zeit steht
// auf 601, die Lese-Marke ebenfalls — 400 Beitraege fehlen, und die App meldete
// Ruhe.
{
  const kanal = { id: "ch-luecke", lastMessageTime: nachricht(601).timestamp };
  markChannelRead(kanal.id, nachricht(601).timestamp);
  // GEGENPROBE — so war es, und so sah es aus:
  expect("Punkt (alt): meldet Ruhe, waehrend 400 fehlen", channelHasUnseen(kanal), false);
  // Ein Mitglied hat gesagt, es hat noch mehr:
  noteChannelGap(kanal.id, true);
  expect("Punkt: die Luecke ist gemerkt", channelHasGap(kanal.id), true);
  expect("Punkt: und der Kanal meldet nicht mehr Ruhe", channelHasUnseen(kanal), true);
  // Der Merker ueberlebt, bis ihn jemand widerlegt — nicht bis jemand hinsieht.
  markChannelRead(kanal.id, nachricht(601).timestamp);
  expect("Punkt: Lesen allein raeumt ihn nicht weg", channelHasUnseen(kanal), true);
  // Eine Runde ohne Rest raeumt ihn.
  noteChannelGap(kanal.id, false);
  expect("Punkt: eine Runde ohne Rest raeumt ihn", channelHasUnseen(kanal), false);
}
{
  // Ein Kanal ohne Kanal-Zeit hat keinen Punkt — es sei denn, eine Luecke ist
  // bekannt. (Vorher stieg die Funktion an der fehlenden Zeit sofort aus.)
  const ohneZeit = { id: "ch-ohne-zeit" };
  expect("Punkt: ohne Kanal-Zeit und ohne Luecke kein Punkt", channelHasUnseen(ohneZeit), false);
  noteChannelGap(ohneZeit.id, true);
  expect("Punkt: ohne Kanal-Zeit, aber mit Luecke schon", channelHasUnseen(ohneZeit), true);
  // Und mit dem Kanal geht der Merker.
  forgetChannelRead([ohneZeit.id]);
  expect("Punkt: geloeschter Kanal nimmt den Merker mit", channelHasGap(ohneZeit.id), false);
}

// ── 18) Nachfassen am Verlaufs-Deckel (1646bm) ──────────────────────────────
//
// DER FEHLER WAR DERSELBE WIE DER DES GANZEN DECKBLATTS, eine Etage tiefer: die
// Nachfass-Kette fragte „ist mein Bestand LAENGER geworden?". Am 500er-Deckel
// kann er das nicht — `saveSpaceChatMessage` legt 50 ab und `slice(-500)` wirft
// vorn dieselbe Zahl heraus. Die Kette brach ab, waehrend der Antwortende im
// selben Rahmen `more: true` gesagt hatte.
//
// GEMESSEN vom Pruefer gegen `4813ee23`: Geraet am Deckel, 500 verpasst → 50 je
// Kanal-Besuch, **10 Besuche**. Genau diese Zahlen stehen unten als Gegenprobe;
// mein frueherer Rauchtest hat sie nicht gesehen, weil er den Deckel gar nicht
// nachbaute. Er tut es jetzt.
{
  const KEEP = 500;
  // Eine Runde: Abdruecke hin, Fehlendes zurueck, ablegen — mit dem Deckel des
  // echten Speicherwegs (`push` ans Ende, dann `slice(-KEEP)`).
  const besuch = (start, alles, fortschritt, keep = KEEP) => {
    let habe = [...start];
    let runden = 0;
    let nochmalGeholt = 0;
    while (runden < DIGEST_MAX_ROUNDS) {
      const vorher = heldIdSet(habe);
      const have = parseHaveSketch(buildHaveSketch(habe));
      const { send } = computeGapAnswer(alles, have, gapWantFrom(habe, null, keep), BACKFILL_MAX);
      runden++;
      if (send.length === 0) break;
      nochmalGeholt += send.filter((m) => vorher.has(m.id)).length;
      habe = [...habe, ...send].slice(-keep);
      if (!fortschritt(vorher, habe)) break;
    }
    return { habe, runden, nochmalGeholt };
  };
  const besuche = (start, alles, fortschritt, keep = KEEP) => {
    let habe = [...start];
    let anzahl = 0;
    let nochmalGeholt = 0;
    for (; anzahl < 40; anzahl++) {
      const vorher = habe.map((m) => m.id).join("|");
      const b = besuch(habe, alles, fortschritt, keep);
      habe = b.habe;
      nochmalGeholt += b.nochmalGeholt;
      if (habe.map((m) => m.id).join("|") === vorher) break;
    }
    return { habe, besuche: anzahl, nochmalGeholt };
  };
  const ankunft = (vorher, habe) => somethingArrivedSince(vorher, habe);
  const laenge = (vorher, habe) => habe.length > vorher.size;   // die alte Fassung

  // Verfassung des Pruefers: Geraet am Deckel (haelt 1..500), 500 verpasst.
  const alles = nachrichten(1, 1000);
  const amDeckel = nachrichten(1, 500);

  const neu = besuch(amDeckel, alles, ankunft);
  // Harte Zahl statt „<= Deckel": 10 Runden bringen je 50, die 11. kommt leer
  // zurueck und beendet die Kette. Ein `<=`-Vergleich waere innerhalb einer
  // Schleife, die selbst auf DIGEST_MAX_ROUNDS laeuft, immer wahr — er misst
  // nichts.
  expect("Deckel: elf Runden in EINEM Besuch", neu.runden, 11);
  expect("Deckel: und nicht am Runden-Deckel abgebrochen", neu.runden < DIGEST_MAX_ROUNDS, true);
  expect("Deckel: und die 500 Verpassten sind da", nummern(neu.habe), nummern(nachrichten(501, 1000)));
  expect("Deckel: nichts doppelt geholt", neu.nochmalGeholt, 0);

  // GEGENPROBE — genau die gemessenen Zahlen: eine Runde je Besuch, 50 je Besuch,
  // zehn Besuche.
  const altEin = besuch(amDeckel, alles, laenge);
  expect("Deckel (alt): eine einzige Runde", altEin.runden, 1);
  expect("Deckel (alt): 50 je Besuch",
    altEin.habe.filter((m) => Number(m.id.slice(4)) > 500).length, BACKFILL_MAX);
  const altAlle = besuche(amDeckel, alles, laenge);
  expect("Deckel (alt): zehn Besuche", altAlle.besuche, 10);
  expect("Deckel (alt): am Ende doch vollstaendig", nummern(altAlle.habe), nummern(nachrichten(501, 1000)));

  // Und die zweite gemessene Verfassung: 1..200 und 601.
  const luecke = [...nachrichten(1, 200), nachricht(601)];
  const l = besuch(luecke, nachrichten(1, 601), ankunft);
  expect("Deckel: die Luecke schliesst in EINEM Besuch", l.runden, 9);
  expect("Deckel: auch hier nicht am Runden-Deckel abgebrochen", l.runden < DIGEST_MAX_ROUNDS, true);
  expect("Deckel: und sie ist wirklich zu",
    nummern(l.habe), nummern(nachrichten(102, 601)));
  const lAlt = besuche(luecke, nachrichten(1, 601), laenge);
  expect("Deckel (alt): dieselbe Luecke brauchte zwei Besuche", lAlt.besuche, 2);

  // Gegenprobe zur Gegenprobe: ein Geraet MIT Platz lief auch vorher schon in
  // einem Besuch durch — der Deckel ist die Ursache, nicht das Rechnen.
  const mitPlatz = besuch(nachrichten(1, 10), nachrichten(1, 510), laenge, 5000);
  expect("Deckel: mit Platz lief auch die alte Fassung durch", mitPlatz.habe.length, 510);
}

// ── 19) „Angekommen" selbst ─────────────────────────────────────────────────
{
  const drei = nachrichten(1, 3);
  const vorher = heldIdSet(drei);
  expect("Ankunft: nichts Neues", somethingArrivedSince(vorher, drei), false);
  expect("Ankunft: einer dazu", somethingArrivedSince(vorher, [...drei, nachricht(4)]), true);
  // Der Fall, an dem die Zahl scheiterte: gleich viele, aber andere.
  const getauscht = [...nachrichten(2, 3), nachricht(4)];
  expect("Ankunft: gleich viele, aber ein anderer", somethingArrivedSince(vorher, getauscht), true);
  expect("Ankunft (alt): die Zahl sieht da nichts", getauscht.length > vorher.size, false);
  // Und Verdraengung allein gibt es nicht — aber falls doch, ist sie keine Ankunft.
  expect("Ankunft: weniger geworden ist keine Ankunft",
    somethingArrivedSince(vorher, nachrichten(1, 2)), false);
  expect("Ankunft: leerer Bestand", somethingArrivedSince(vorher, []), false);
  expect("Ankunft: leere Marke, irgendetwas da", somethingArrivedSince(new Set(), drei), true);
}

// ── 20) Was die Auskunft BEDEUTET (1646bp) ──────────────────────────────────
//
// DER BEFUND (Pruefer, gegen `409c623e`, mit echtem Versiegeln): `more` entstand
// VOR dem Versiegeln. `computeGapAnswer` rechnet ueber die AUSWAHL — „habe ich
// noch etwas, das ich auswaehlen koennte" —, der Aufrufer liest daraus „fehlt
// dir noch etwas", und dazwischen laesst der Sendeweg aus, was er nicht
// versiegeln kann. Gemessen sagte der Antwortende in Runde 2 „nichts fehlt
// mehr", waehrend er 20 Beitraege auslies; der Anfragende loeschte daraufhin
// seinen Luecken-Merker, und die App meldete Ruhe. Derselbe **P16**-Bruch wie
// 1641u, nur durch die andere Tuer.
//
// Gefahren ist hier die ENTSCHEIDUNG, nicht das Versiegeln: statt echter
// Schluessel steht ein `kannVersiegeln`-Praedikat. Was das nicht deckt, steht am
// Ende der Datei.
{
  // 60 Beitraege; die juengsten 20 sind von einem Autor, dessen Sender-Schluessel
  // diesem Antwortenden fehlt.
  const alles = nachrichten(1, 60);
  const ohneSchluessel = new Set(nummern(nachrichten(41, 60)).map((n) => `msg-${n}`));
  const kannVersiegeln = (m) => !ohneSchluessel.has(m.id);

  const runde = (habe, versiegelt) => {
    const have = parseHaveSketch(buildHaveSketch(habe));
    const { send, beyond } = computeGapAnswer(alles, have, gapWantFrom(habe, null, 500), BACKFILL_MAX);
    if (send.length === 0) return { raus: [], skipped: 0, urteil: null, altUrteil: null };
    const raus = send.filter(versiegelt);
    const skipped = send.length - raus.length;
    return {
      ausgewaehlt: send.length,
      raus,
      skipped,
      // Neu: die Auskunft entsteht NACH der Schleife und traegt beide Haelften.
      urteil: gapStillMissing(beyond, skipped),
      // Alt: `more` war `beyond` und reiste an den Nachrichten-Rahmen mit —
      // gingen gar keine hinaus, ging auch keine Auskunft hinaus.
      altUrteil: raus.length === 0 ? null : beyond,
    };
  };

  let habe = [];
  const r1 = runde(habe, kannVersiegeln);
  expect("Bedeutung R1: ausgewaehlt 50", r1.ausgewaehlt, BACKFILL_MAX);
  expect("Bedeutung R1: 20 ausgelassen", r1.skipped, 20);
  expect("Bedeutung R1: Urteil wahr", r1.urteil, true);
  habe = [...habe, ...r1.raus];

  const r2 = runde(habe, kannVersiegeln);
  expect("Bedeutung R2: nichts liegt mehr darueber hinaus", r2.ausgewaehlt, 30);
  expect("Bedeutung R2: 20 ausgelassen, 10 raus", [r2.skipped, r2.raus.length], [20, 10]);
  expect("Bedeutung R2: Urteil wahr — es fehlt WIRKLICH noch etwas", r2.urteil, true);
  // GEGENPROBE — genau der gemessene Befund.
  expect("Bedeutung R2 (alt): Entwarnung, waehrend 20 fehlen", r2.altUrteil, false);
  habe = [...habe, ...r2.raus];

  const r3 = runde(habe, kannVersiegeln);
  expect("Bedeutung R3: alles ausgelassen, kein Rahmen raus", [r3.skipped, r3.raus.length], [20, 0]);
  expect("Bedeutung R3: Urteil geht trotzdem hinaus und ist wahr", r3.urteil, true);
  // GEGENPROBE — zweiter Teil des Befunds: gar keine Auskunft, also blieb die
  // falsche Entwarnung aus R2 unwidersprochen stehen.
  expect("Bedeutung R3 (alt): gar keine Auskunft", r3.altUrteil, null);

  // Und was beim MENSCHEN ankommt — derselbe Weg wie in Abschnitt 17.
  const kanal = { id: "ch-bedeutung", lastMessageTime: nachricht(60).timestamp };
  markChannelRead(kanal.id, nachricht(60).timestamp);
  noteChannelGap(kanal.id, mergeGapReport(null, r2.urteil));
  expect("Bedeutung: der Punkt bleibt an", channelHasUnseen(kanal), true);
  // GEGENPROBE: mit der alten Auskunft geht er aus, waehrend 20 fehlen — das
  // Paar ist der Riegel, „Punkt aus" allein waere ohne Auslassung ja richtig.
  noteChannelGap(kanal.id, mergeGapReport(null, r2.altUrteil));
  expect("Bedeutung (alt): Punkt aus UND 20 fehlen",
    [channelHasUnseen(kanal), r2.skipped], [false, 20]);

  // Ein zweites Mitglied MIT Schluessel liefert nach — und dann entwarnt die
  // neue Auskunft auch wirklich. Sonst staende der Hinweis fuer immer.
  const alleSchluessel = () => true;
  let habe2 = [...habe];
  let letztes = null;
  for (let i = 0; i < 5; i++) {
    const r = runde(habe2, alleSchluessel);
    if (r.raus.length === 0 && r.urteil === null) break;
    habe2 = [...habe2, ...r.raus];
    letztes = r.urteil;
  }
  expect("Bedeutung: zweites Mitglied liefert alles nach", nummern(habe2), nummern(alles));
  expect("Bedeutung: und die letzte Auskunft entwarnt", letztes, false);
  noteChannelGap(kanal.id, mergeGapReport(null, letztes));
  expect("Bedeutung: der Punkt geht dann aus", channelHasUnseen(kanal), false);
}

// Und die andere Haelfte einzeln: ein Antwortender, der alles versiegeln kann,
// aber mehr hat, als in einen Schub passt — ohne diese Zeile waere die
// Auswahl-Seite nur an der Einheiten-Pruefung unten festgemacht.
{
  const viele = nachrichten(1, 60);
  const have = parseHaveSketch(buildHaveSketch([]));
  const { send, beyond } = computeGapAnswer(viele, have, null, BACKFILL_MAX);
  expect("Bedeutung: nichts ausgelassen, aber mehr angelegen",
    [send.length, beyond, gapStillMissing(beyond, 0)], [BACKFILL_MAX, true, true]);
}

// ── 21) Die Auskunft selbst ─────────────────────────────────────────────────
{
  expect("Auskunft: nichts darueber, nichts ausgelassen", gapStillMissing(false, 0), false);
  expect("Auskunft: etwas darueber hinaus", gapStillMissing(true, 0), true);
  expect("Auskunft: etwas ausgelassen", gapStillMissing(false, 1), true);
  expect("Auskunft: beides", gapStillMissing(true, 3), true);
}

// ── 5724: the ask back — the asker holds what I miss ─────────────────────────
//
// Measured on dev (5724): B and C sit in „Global" without A's post; A comes back
// into „Global". A's join digest asks for what A lacks (nothing), B and C were
// not alone, so nobody asked — the post moved only at a reload. Now a line that
// reads in an asker's `have` a post it lacks asks once itself (`back: true`).
{
  const post = { id: "msg-a-global", timestamp: "2026-12-02T07:43:12.000Z" };
  const older = { id: "msg-old", timestamp: "2026-12-02T07:00:00.000Z" };
  const aHave = parseHaveSketch(buildHaveSketch([older, post]));
  // The roles as in SpacesScreen: B holds only the older post, A holds both.
  expect("ask back: B lacks A's post, so B asks", askerHoldsWhatIMiss(aHave, [older]), true);
  expect("ask back: B holding everything asks nothing", askerHoldsWhatIMiss(aHave, [older, post]), false);
  expect("ask back: B holding more than A asks nothing", askerHoldsWhatIMiss(parseHaveSketch(buildHaveSketch([older])), [older, post]), false);
  expect("ask back: an empty line lacks what A has", askerHoldsWhatIMiss(aHave, []), true);
  expect("ask back: a digest without a have list asks nothing", askerHoldsWhatIMiss(null, []), false);
  expect("ask back: an empty have list asks nothing", askerHoldsWhatIMiss(new Set(), []), false);

  // Once per asker per gap; another asker is its own; after the gap again.
  const g = new AskBackGate();
  expect("ask back gate: the first is due", g.due("dev-a", 1_000), true);
  expect("ask back gate: the same asker again within the gap is not", g.due("dev-a", 1_000 + ASK_BACK_GAP_MS - 1), false);
  expect("ask back gate: another asker is due", g.due("dev-b", 2_000), true);
  expect("ask back gate: after the gap the same asker is due again", g.due("dev-a", 1_000 + ASK_BACK_GAP_MS), true);
  // Bounded: a flood of askers does not grow it without end, and the oldest goes.
  for (let i = 0; i < 300; i++) g.due(`flood-${i}`, 10_000);
  expect("ask back gate: the oldest asker was forgotten", g.due("dev-b", 10_001), true);
}

// ── Was dieser Nachbau NICHT deckt ───────────────────────────────────────────
//
// * Die VERDRAHTUNG des Ausloesers. Gefahren ist die Entscheidung („fragen? und
//   wann?"); dass `peer_joined` wirklich dort ankommt, dass der Zeitgeber laeuft
//   und dass er mit der Leitung endet, sitzt in `SpacesScreen.tsx` an React und
//   WebSocket fest und ist hier NICHT gefahren.
// * Das Versiegeln. `buildBackfillWire` (und damit die vier Auslass-Tueren) ist
//   hier durch eine Menge von Kennungen ersetzt; gemessen ist nur, dass ein
//   Ausgelassener wiedergefunden wird, nicht WIE OFT ausgelassen wird.
// * Den Empfangsweg. Ob eine angelieferte Nachricht wirklich im Verlauf landet,
//   entscheidet `processIncomingMsg` mit seinen Toren — hier zaehlt sie als
//   angekommen, sobald sie geschickt wurde.
// * Den Weg der Auskunft durch die Leitung. Dass der Abschluss-Rahmen
//   (`BACKFILL_END_TYPE`) wirklich nach der Schleife hinausgeht, dass die Runde
//   am richtigen Punkt festgehalten wird und dass der Hinweis im Kanal steht,
//   sitzt in `SpacesScreen.tsx` und ist hier NICHT gefahren — gefahren sind die
//   Entscheidungen dahinter. Das Versiegeln selbst ist hier ein Praedikat; ob
//   `buildBackfillWire` in denselben Faellen `null` gibt, ist im Code gelesen
//   (vier Auslass-Tueren) und vom Pruefer echt gefahren (1646bp/1646bq).
// * Die Anwesenheitszahl selbst. Dass `joined.peers` / `peer_joined.peers` die
//   Leitungen des Raums zaehlen (einschliesslich der eigenen), ist im Server
//   GELESEN (`raumAnwesenheit`, `meldeAbgang`), nicht am Draht gemessen.
// * 5724: the wiring of the ask back — that the digest handler asks with
//   `back: true` and never asks back on a marked digest — sits in
//   `SpacesScreen.tsx`; driven here are the decision and the gate.

console.log(failed ? "\nFEHLGESCHLAGEN" : "\nalle Checks gruen");
process.exit(failed ? 1 : 0);
