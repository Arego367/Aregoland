// Aufgabe 955 — das Aufbau-Fenster nach „Annehmen".
//
// Aras: „bei drucken auf Annehmen ein Anrufs Fenster sofort angezeigt wird,
// nicht App Startseite, dann der Anruf selbst." Dafür hält die App-Ebene ein
// Vollbild-Anruf-Fenster (`acceptedCall`), bis der Chat seinen echten
// Anruf-Bildschirm meldet.
//
// Ein Vollbild-Fenster, das niemand mehr wegräumt, sperrt die GANZE App — und
// eine Annahme, die niemand abbricht, holt den Anruf nach dem Auflegen doch noch
// herein, mit offenem Mikrofon. Beides sind stille Fehler: Sie fallen erst am
// echten Gerät auf, und dort erst, wenn es passiert ist. Darum prüft dieser
// Wächter am QUELLTEXT, dass die Verdrahtung steht. Er ersetzt keinen Geräte-
// Test, aber er fängt das Wegrefactorn einer einzelnen Zeile.
//
// Verhaltens-Tests sind hier nicht möglich: Der Zustand lebt in `App.tsx`
// zwischen React-Effekten, nativen Ereignissen und dem CallManager.
//
// Gegenproben (jede einzeln → rot): Entferne im Quelltext eine der geprüften
// Zeilen, z.B. `nativeRejectedRoomsRef.current.add(roomId)` aus
// `cancelConnectingCall`, den `CALL_CANCEL_EVENT`-Hörer aus ChatScreen oder das
// `CALL_CANCEL_EVENT`-Feuern aus dem `hangup`-Zweig in use-p2p-handlers.
//
// Lauf:  npx tsx tests/call-accept-window.smoke.mjs

import { readFileSync } from "node:fs";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const app = read("src/app/App.tsx");
const chat = read("src/app/components/ChatScreen.tsx");
const p2p = read("src/app/hooks/use-p2p-handlers.ts");
const overlay = read("src/app/components/CallOverlay.tsx");
const bootCall = read("src/app/lib/boot-call.ts");
const mainApp = read("src/main-app.tsx");
const handover = read("src/app/lib/call-accept-handover.ts");

/** Der Rumpf einer Funktion ab ihrem Namen bis zur nächsten Deklaration. */
function body(src, marker, lines = 60) {
  const i = src.indexOf(marker);
  if (i < 0) return "";
  return src.slice(i).split("\n").slice(0, lines).join("\n");
}

// ── 1. Das Fenster erscheint überhaupt — und zwar sofort ────────────────────
console.log("\n— Sofort sichtbar statt Startseite —");

ok(
  "die App liest eine schon angenommene Annahme beim Aufbau ihres Zustands",
  /useState<IncomingCallInfo \| null>\(bootConnectingCall\)/.test(app),
);
ok(
  "und zieht daraus das Aufbau-Fenster",
  app.includes("const connectingCall = acceptedCall ??"),
);
// Die Aufrufstelle, nicht die Import-Zeile ganz oben.
const drainCall = mainApp.indexOf("await drainNativeColdStartCalls(");
ok(
  "der Puffer wird VOR dem ersten Malen abgeholt",
  drainCall > 0 && drainCall < mainApp.indexOf("createRoot("),
);
ok(
  "die Mithörer hängen VOR dem Abholen",
  mainApp.indexOf("initBootCallInbox()") > 0 && mainApp.indexOf("initBootCallInbox()") < drainCall,
);
ok(
  "das Ziel einer angetippten Meldung wird im selben Zug abgewartet",
  /drainNativeColdStartCalls\([\s\S]{0,300}peekPendingNotificationTarget\(\)/.test(mainApp),
);
ok(
  "das Abholen darf den Render nie reißen (im try)",
  /try \{[\s\S]{0,400}drainNativeColdStartCalls[\s\S]{0,200}\} catch/.test(mainApp),
);
ok(
  "das Fenster blendet NICHT ein (sonst schimmert die Startseite durch)",
  /<CallOverlay[\s\S]{0,600}?\n\s*instant\n/.test(app) &&
    /initial=\{\{ opacity: instant \? 1 : 0 \}\}/.test(overlay),
);

// ── 2. Das Fenster verschwindet wieder — auf JEDEM Weg ──────────────────────
console.log("\n— Kein totes Vollbild —");

const clearers = [
  ["der Chat meldet seinen Anruf-Bildschirm", "CALL_SCREEN_VISIBLE_EVENT, onCallScreen"],
  ["der Anruf ist vom Tisch (Auflegen ODER Anrufer gibt auf)", "CALL_CANCEL_EVENT, onCancelled"],
  ["ein anderes eigenes Gerät hat übernommen", "CALL_HANDLED_ELSEWHERE_EVENT"],
];
for (const [was, marker] of clearers) ok(`Räum-Weg vorhanden: ${was}`, app.includes(marker));

ok(
  "Ablehnen räumt das Fenster raumgenau mit ab",
  /setAcceptedCall\(\(c\) => \(c\?\.roomId === roomId \? null : c\)\)/.test(app),
);
ok(
  "das verfallene Vormerken räumt es ebenfalls",
  /Vorgemerktes Annehmen verfallen[\s\S]{0,600}setAcceptedCall\(/.test(app),
);
ok(
  "letzte Frist, falls gar nichts davon greift",
  /setTimeout\(\(\) => setAcceptedCall\(null\), NATIVE_ACCEPT_TTL_MS\)/.test(app),
);

// Der Anrufer gibt auf: BEIDE Wege (P2P-Signal und Abbruch-Push) müssen es sagen,
// sonst wartet das Fenster auf ein Angebot, das nie kommt.
const hangupBranch = body(p2p, "signal.action === 'hangup'", 45);
ok(
  "P2P-hangup meldet den Abbruch an die App-Ebene",
  hangupBranch.includes("CALL_CANCEL_EVENT"),
);
const cancelPush = body(p2p, "kind === 'callcancel'", 20);
ok(
  "der Abbruch-Push tut dasselbe",
  cancelPush.includes("CALL_CANCEL_EVENT"),
);

// ── 3. Auflegen heißt Auflegen ──────────────────────────────────────────────
console.log("\n— Nach dem Auflegen kommt kein Gespräch mehr —");

const cancel = body(app, "const cancelConnectingCall", 45);
ok("Abbruch: die Nachreich-Schleife wird gestoppt", cancel.includes("acceptReplayRef.current.cancelled = true"));
ok("Abbruch: die eigene Vormerkung fällt", cancel.includes("nativeAcceptedRoomsRef.current.delete(roomId)"));
ok("Abbruch: ein noch eintreffendes Angebot wird abgewiesen", cancel.includes("nativeRejectedRoomsRef.current.add(roomId)"));
ok("Abbruch: der Chat erfährt davon", cancel.includes("CALL_CANCEL_EVENT"));
ok("Abbruch: der Anrufer bekommt eine Absage über P2P", cancel.includes("action: 'hangup'"));
ok("Abbruch: … und über den Server-Push (die Leitung steht meist noch nicht)", cancel.includes("sendCallRejectPush"));
ok("Abbruch: der Anruf steht im Verlauf", cancel.includes("appendCallToHistory"));

ok(
  "die Nachreich-Schleife hat eine Abbruch-Marke und einen Deckel",
  // 3793: the loop lives in call-accept-handover.ts (its window: tests/call-accept-handover.smoke.mjs).
  /handOverAcceptedCall\(\{[\s\S]{0,60}token,/.test(app) &&
    /if \(o\.token\.cancelled\) return;/.test(handover) && /waited >= windowMs/.test(handover),
);
ok(
  "der Chat räumt auf den Abbruch hin seine Vormerkung UND legt auf",
  /CALL_CANCEL_EVENT, onCancel/.test(chat) &&
    /const onCancel = [\s\S]{0,300}autoAcceptRef\.current = null;[\s\S]{0,200}cm\.hangup\([^)]*\);[\s\S]{0,20}\};/.test(chat),
);

// ── 4. Die Übergabe an den Chat ─────────────────────────────────────────────
console.log("\n— Übergabe ohne Klingeln dazwischen —");

ok(
  "der Chat meldet erst den VERBUNDENEN Anruf, nicht schon den Klingel-Bildschirm",
  /const active = callState === 'connecting' \|\| callState === 'active';/.test(chat),
);
ok(
  "abgelöst wird nur auf „steht jetzt\"",
  /detail\?\.active !== true\) return;/.test(app),
);
ok(
  "gemeldet wird der ANRUF-Raum, nicht der gerade offene Chat",
  /const callRoom = cm\.getPrimaryRoom\(\) \?\? roomId;/.test(chat),
);
ok(
  "beim vorgemerkten Annehmen klingelt der Chat nicht mehr",
  /const autoAcceptPending\s*=/.test(chat) &&
    /const callSoundEnabled = autoAcceptPending\s*\n?\s*\?\s*false/.test(chat),
);

// ── 5. Ein ZWEITER Anruf bleibt bedienbar ───────────────────────────────────
console.log("\n— Ein zweiter Anrufer geht nicht unter —");

ok(
  "der Banner wird nur für DENSELBEN Raum unterdrückt",
  /incomingCall\.roomId !== connectingCall\?\.roomId \? incomingCall : null/.test(app),
);
ok(
  "das Annehmen eines anderen Anrufs stoppt die alte Nachreich-Schleife",
  /acceptReplayRef\.current\.room !== roomId\) \{[\s\S]{0,120}cancelled = true/.test(app),
);

// ── 6. Die Ton-Route gehört dem, der sie gesetzt hat ────────────────────────
console.log("\n— Das Aufbau-Fenster fasst fremden Anruf-Ton nicht an —");

// 4470: setting and releasing moved into the hook both call views share.
const audioRouteHook = read("src/app/hooks/use-call-audio-route.ts");
ok(
  "nur wer die Route gesetzt hat, stellt sie zurück",
  /useCallAudioRoute\(callState === 'active'[,)]/.test(overlay) &&
    /setRef\.current = true;/.test(audioRouteHook) &&
    /if \(setRef\.current\) void nativeSetCallAudioMode\(false\)/.test(audioRouteHook),
);

// ── 7. Die Ereignis-Namen leben an EINER Stelle ─────────────────────────────
console.log("\n— Ein Name, eine Quelle —");

for (const name of ["CALL_SCREEN_VISIBLE_EVENT", "CALL_CANCEL_EVENT"]) {
  ok(`${name} ist in boot-call.ts definiert`, bootCall.includes(`export const ${name} =`));
  for (const [datei, src] of [["App.tsx", app], ["ChatScreen.tsx", chat]]) {
    ok(
      `${datei} nimmt ${name} von dort (kein zweiter Zeichenketten-Abzug)`,
      !src.includes(`"aregoland-call-screen-visible"`) && !src.includes(`'aregoland-cancel-incoming-call'`),
    );
  }
}

console.log(failed === 0 ? "\n— Alle Prüfungen bestanden —" : `\n${failed} Prüfung(en) fehlgeschlagen`);
process.exit(failed === 0 ? 0 : 1);
