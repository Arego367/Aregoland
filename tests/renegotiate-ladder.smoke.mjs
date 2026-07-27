// Aufgabe 896 (Schritt A/B) — Takt der Wiederbelebungs-Treppe (renegotiate-ladder.ts).
//
// ANLASS — echte Geräte-Daten, kein Labor-Gedankenspiel. Die Anruf-Diagnose aus
// Support-Ticket #89 (Deckblatt 874, Samsung SM-S721B, Android-Hülle Build 661)
// zeigt denselben Ablauf den ganzen Tag über wieder und wieder:
//
//   09:03:48  renegotiate (re-offer) try=1
//   09:04:09  renegotiate (re-offer) try=2   → data channel close
//   09:04:33  renegotiate (re-offer) try=3   → data channel close
//   09:04:53  renegotiate (re-offer) try=4   → data channel close
//   09:05:23  renegotiate (re-offer) try=5   → data channel close
//   09:05:48  data channel close
//   [ NICHTS bis 09:11:55 — erst der zufällige Leitungs-Neuaufbau ]
//
// Nach der fünften Stufe hörte die Treppe GANZ auf. Signaling-Leitung offen,
// Gegenseite im Room, Kanal tot — und kein einziger Versuch mehr. In diesem
// Loch klingelt kein Anruf und kommt keine Nachricht an; im Log stehen Lücken
// von 90 Minuten. Genau Aras' „mal geht's, mal nicht".
//
// ABGESICHERT — die Zusicherung, die brach:
//   1. Die schnelle Treppe hält ihre Stufen (1/3/8/20/30 s).
//   2. Nach der letzten Stufe kommt die Aufräum-Frist, NICHT das Ende.
//   3. Danach läuft eine langsame Dauerschleife — und zwar unbegrenzt.
//      Über 24 h simuliert: es hört nie auf, und der Takt bleibt in dem
//      Fenster, das gewollt ist (nicht schneller als ~1/Minute → Akku/TURN,
//      nicht langsamer als alle 2 Minuten → Verbindung kommt zurück).
//   4. Erfolg / neuer Anstoß setzt zurück auf die schnelle Treppe.
//
// GEGENPROBE vor dem Eintragen ins Gate (Quelltext gebrochen, jedes Mal wie
// erwartet rot, danach wieder grün):
//   • `renegotiateAfterCleanup` gibt `slow: false` zurück (die Aufräum-Frist
//     führt nicht mehr in die Dauerschleife) → 2 rot in Schritt 2.
//   • `RENEGOTIATE_IDLE_RETRY_MS` auf 6 h → 3 rot in Schritt 3 (in 24 h nur
//     noch 9 Versuche, größter Abstand 21625 s, das Diagnose-Loch wieder offen).
//   • `renegotiateDelayMs` gibt in der Dauerschleife 1 s zurück (Hämmern) →
//     3 rot (Schritt 2/3/4).
//   • `renegotiateReset` gibt `slow: true` zurück → 7 rot (Schritt 1 und 4).
//
// Was dieser Test NICHT prüft, damit niemand sich darauf verlässt: ob der
// P2PManager diesen Takt auch WIRKLICH abfährt. Das prüft der Browser-Test
// `tests/p2p-renegotiate.spec.ts` an echten Verbindungen (beide stehen im
// Gate). Hier geht es allein um den Takt selbst.
//
// Reine Rechenlogik: kein Browser, kein WebRTC, keine echten Timer —
// Millisekunden, deterministisch.
//
// Läuft als:  npx tsx tests/renegotiate-ladder.smoke.mjs

const {
  RENEGOTIATE_DELAYS_MS,
  RENEGOTIATE_IDLE_RETRY_MS,
  RENEGOTIATE_CLEANUP_MS,
  renegotiateReset,
  renegotiateDelayMs,
  renegotiateNextStep,
  renegotiateAfterCleanup,
} = await import("../src/app/lib/renegotiate-ladder.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}
function eq(a, b, msg) {
  ok(JSON.stringify(a) === JSON.stringify(b), `${msg}  (erwartet ${JSON.stringify(b)}, war ${JSON.stringify(a)})`);
}

// ── 1. Schnelle Treppe: die Stufen direkt nach dem Bruch ─────────────────────
console.log("\n── 1. Schnelle Treppe ──");
{
  let l = renegotiateReset();
  eq(l, { attempts: 0, slow: false }, "Startzustand: Stufe 0, schnell");

  const gemessen = [];
  for (let i = 0; i < RENEGOTIATE_DELAYS_MS.length; i++) {
    gemessen.push(renegotiateDelayMs(l));
    l = { ...l, attempts: l.attempts + 1 };          // ein Versuch gelaufen
  }
  eq(gemessen, [...RENEGOTIATE_DELAYS_MS], "Stufen 1..5 in der gewollten Staffelung");
  ok(gemessen[0] <= 2_000, "erste Stufe kommt schnell (≤ 2 s) — Netz-Blip heilt sofort");
}

// ── 2. Ende der schnellen Treppe: Aufräum-Frist statt Schluss ────────────────
console.log("\n── 2. Ende der schnellen Treppe ──");
{
  // Vier Versuche gelaufen: es geht schnell weiter.
  eq(renegotiateNextStep({ attempts: 4, slow: false }), "ladder", "nach Versuch 4 geht die schnelle Treppe weiter");
  // Fünf Versuche gelaufen: Aufräum-Frist.
  eq(renegotiateNextStep({ attempts: RENEGOTIATE_DELAYS_MS.length, slow: false }), "cleanup",
    "nach der letzten schnellen Stufe kommt die Aufräum-Frist");
  // DIE Zusicherung: aus der Aufräum-Frist geht es weiter, nicht aus.
  const nachher = renegotiateAfterCleanup({ attempts: RENEGOTIATE_DELAYS_MS.length, slow: false });
  ok(nachher.slow === true, "nach der Aufräum-Frist läuft die langsame Dauerschleife (kein Stillstand)");
  ok(renegotiateDelayMs(nachher) === RENEGOTIATE_IDLE_RETRY_MS, "Dauerschleife wartet den langen Takt ab");
}

// ── 3. Dauerschleife: hört über 24 h nicht auf, und der Takt stimmt ──────────
console.log("\n── 3. Dauerschleife über 24 h ──");
{
  const EIN_TAG_MS = 24 * 60 * 60 * 1000;
  let l = renegotiateReset();
  let jetzt = 0;
  const versuche = [];   // Zeitpunkte aller Verbindungsversuche
  let abgebrochen = false;

  // Der Ablauf im P2PManager, nachgespielt: warten → Versuch → nächster Schritt.
  // Die Gegenseite bleibt im Room, die Leitung offen, der Aufbau scheitert immer.
  while (jetzt < EIN_TAG_MS) {
    const warte = renegotiateDelayMs(l);
    if (!Number.isFinite(warte) || warte <= 0) { abgebrochen = true; break; }
    jetzt += warte;
    l = { ...l, attempts: l.attempts + 1 };
    versuche.push(jetzt);

    const next = renegotiateNextStep(l);
    if (next === "cleanup") {
      jetzt += RENEGOTIATE_CLEANUP_MS;          // Frist für den hängenden Aufbau
      l = renegotiateAfterCleanup(l);
    }
    if (versuche.length > 100_000) { abgebrochen = true; break; }  // Endlos-Riegel des Tests
  }

  ok(!abgebrochen, "die Treppe endet über 24 h nie (kein 'aufgegeben', keine Endlos-Schleife)");
  ok(versuche.length > 500, `in 24 h kommen laufend Versuche (waren ${versuche.length})`);

  // Abstände zwischen den Versuchen, nachdem die schnelle Treppe durch ist.
  const spaet = versuche.slice(RENEGOTIATE_DELAYS_MS.length + 1);
  const abstaende = spaet.slice(1).map((t, i) => t - spaet[i]);
  const groesster = Math.max(...abstaende);
  const kleinster = Math.min(...abstaende);
  ok(groesster <= 2 * 60_000, `Verbindung kommt zügig zurück — größter Abstand ${Math.round(groesster / 1000)} s (≤ 120 s)`);
  ok(kleinster >= 30_000, `kein Hämmern auf Akku/TURN — kleinster Abstand ${Math.round(kleinster / 1000)} s (≥ 30 s)`);

  // Das Loch aus der echten Diagnose (09:05:48 → 09:11:55 = 6 Minuten ohne
  // einen einzigen Versuch) darf nicht mehr entstehen.
  ok(groesster < 6 * 60_000, "das 6-Minuten-Loch aus der Geräte-Diagnose ist zu");
}

// ── 4. Erfolg / neuer Anstoß: zurück auf die schnelle Treppe ─────────────────
console.log("\n── 4. Zurücksetzen ──");
{
  const nachDauerschleife = { attempts: 42, slow: true };
  const frisch = renegotiateReset();
  eq(frisch, { attempts: 0, slow: false }, "Zurücksetzen räumt Zähler UND Dauerschleife");
  ok(renegotiateDelayMs(frisch) === RENEGOTIATE_DELAYS_MS[0],
    "nach dem Zurücksetzen kommt der nächste Versuch wieder in der ersten Stufe");
  ok(renegotiateDelayMs(nachDauerschleife) > renegotiateDelayMs(frisch),
    "ohne Zurücksetzen bliebe der lange Takt stehen (belegt, dass Schritt 4 überhaupt etwas prüft)");
  eq(renegotiateNextStep(frisch), "ladder", "frisch zurückgesetzt steigt die schnelle Treppe wieder");
}

// ── Ergebnis ────────────────────────────────────────────────────────────────
console.log(failed === 0 ? "\nAlle Prüfungen gruen." : `\n${failed} Pruefung(en) ROT.`);
process.exit(failed === 0 ? 0 : 1);
