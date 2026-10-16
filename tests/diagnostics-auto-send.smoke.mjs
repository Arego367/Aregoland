// Smoke-Test 2166 — die Diagnose in der Entwicklungsphase (Karte 2.3.6): jede Sonde und die
// Anruf-Diagnose sind AN, wo niemand gewählt hat, ein gespeichertes „aus" bleibt aus;
// „Automatisch senden" ist an, sendet höchstens einmal in 24 Stunden (3329aj: nicht stündlich),
// nur mit Sitzung, nur wenn seit dem letzten Senden etwas aufgezeichnet wurde, und dann nur das
// Neue. „Jetzt senden" (3329af) schickt sofort alles, mit dem Kopf `x-diagnostics-kind: manual`,
// sagt „nichts da", „zu oft" und „keine Sitzung" auseinander und zählt fürs automatische Senden mit.
//
// Läuft als:  npx tsx tests/diagnostics-auto-send.smoke.mjs
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
  clear: () => store.clear(),
};

const { DEVELOPMENT_PHASE } = await import("../src/app/lib/development-phase.ts");
const { isProbeEnabled, setProbeEnabled, logDiag, clearProbe, DIAG_PROBES } = await import("../src/app/lib/diagnostics.ts");
const { isCallDiagnosticsEnabled, setCallDiagnosticsEnabled, clearCallDiagnostics } = await import("../src/app/lib/call-diagnostics.ts");
const { buildSupportDiagnostics, supportDiagnosticsCount } = await import("../src/app/lib/support-diagnostics.ts");
const { setSessionToken, clearSessionToken } = await import("../src/app/auth/session-token.ts");
const auto = await import("../src/app/lib/diagnostics-auto-send.ts");

let failed = 0;
function check(name, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — ${detail}`}`);
}
const title = (id) => `Titel ${id}`;

check("die Entwicklungsphase steht", DEVELOPMENT_PHASE === true);
check("jede Sonde ist an, wo niemand gewählt hat", DIAG_PROBES.every((id) => isProbeEnabled(id)));
check("die Anruf-Diagnose auch", isCallDiagnosticsEnabled());
setProbeEnabled("sync", false);
setCallDiagnosticsEnabled(false);
check("ein gespeichertes „aus“ bleibt aus", !isProbeEnabled("sync") && !isCallDiagnosticsEnabled());
check("„Automatisch senden“ ist an, wo niemand gewählt hat", auto.isDiagnosticsAutoSendOn());

// Der Mitschnitt seit einem Zeitpunkt.
logDiag("connection", "alt");
const mitte = Date.now();
await new Promise((r) => setTimeout(r, 5));
logDiag("connection", "neu");
logDiag("sync", "abgeschaltet"); // die Sonde ist aus: nichts
const seit = buildSupportDiagnostics(title, mitte);
check("mit `since` nur die Einträge danach", seit.includes("neu") && !seit.includes("  alt") && supportDiagnosticsCount(mitte) === 1, seit);
check("ohne `since` alles", buildSupportDiagnostics(title).includes("alt") && supportDiagnosticsCount() === 2);

// Das tägliche Senden — fetch und Zeit vorgegeben.
const sent = [];
let answer = { status: 200, body: { ok: true } };
globalThis.fetch = async (url, init) => {
  sent.push({ url: String(url), init });
  return new Response(JSON.stringify(answer.body), { status: answer.status });
};
const T = Date.now();
clearSessionToken();
check("ohne Sitzung geht nichts", (await auto.diagnosticsAutoSendTick(T)) === "no-session" && sent.length === 0);
setSessionToken("tok-1");
check("mit Sitzung und Mitschnitt: gesendet", (await auto.diagnosticsAutoSendTick(T)) === "sent" && sent.length === 1);
const first = sent[0];
const body = JSON.parse(first.init.body);
check("an /support/diagnostics, Token im Kopf", first.url.endsWith("/support/diagnostics") && first.init.headers["x-session-token"] === "tok-1", first.url);
check("nur der Mitschnitt und drei kurze Felder", Object.keys(body).sort().join() === "diagnostics,locale,platform,version" && body.diagnostics.includes("neu"), Object.keys(body).join());
check("der Zeitpunkt ist gemerkt", auto.lastDiagnosticsAutoSend() === T);
check("der Abstand ist ein Tag (3329aj: „kein Stündlich“)", auto.AUTO_SEND_EVERY_MS === 24 * 60 * 60_000, String(auto.AUTO_SEND_EVERY_MS));
check("das automatische Senden trägt keinen „von Hand“-Kopf", !("x-diagnostics-kind" in first.init.headers));
check("vor Ablauf von 24 Stunden: nichts", (await auto.diagnosticsAutoSendTick(T + auto.AUTO_SEND_EVERY_MS - 1)) === "not-due" && sent.length === 1);
check("nach 24 Stunden, nichts Neues: nichts", (await auto.diagnosticsAutoSendTick(T + auto.AUTO_SEND_EVERY_MS)) === "nothing-new" && sent.length === 1);
logDiag("push", "später");
const T2 = Date.now() + auto.AUTO_SEND_EVERY_MS + 10;
answer = { status: 503, body: { error: "support_not_configured" } };
check("ein Fehler zählt nicht als gesendet", (await auto.diagnosticsAutoSendTick(T2)) === "failed" && auto.lastDiagnosticsAutoSend() === T);
answer = { status: 429, body: { error: "daily_done" } };
check("„heute schon“ vom Server zählt als gesendet", (await auto.diagnosticsAutoSendTick(T2)) === "sent" && auto.lastDiagnosticsAutoSend() === T2);
const zweiter = JSON.parse(sent.at(-1).init.body).diagnostics;
check("der zweite Bericht trägt nur das Neue", zweiter.includes("später") && !zweiter.includes("  neu"), zweiter);
auto.setDiagnosticsAutoSend(false);
check("ausgeschaltet: nichts", !auto.isDiagnosticsAutoSendOn() && (await auto.diagnosticsAutoSendTick(T2 * 2)) === "off");

// „Jetzt senden" (3329af) — auch bei ausgeschaltetem automatischem Senden.
answer = { status: 200, body: { ok: true } };
const vorher = sent.length;
const T3 = T2 + 5;
check("„Jetzt senden“: gesendet", (await auto.sendDiagnosticsNow(T3)) === "sent" && sent.length === vorher + 1);
const jetzt = sent.at(-1);
check("„Jetzt senden“ trägt den Kopf `x-diagnostics-kind: manual`", jetzt.init.headers["x-diagnostics-kind"] === "manual");
const jetztText = JSON.parse(jetzt.init.body).diagnostics;
check("„Jetzt senden“ schickt ALLES, nicht nur das Neue", jetztText.includes("alt") && jetztText.includes("später"), jetztText);
check("„Jetzt senden“ zählt fürs automatische Senden mit", auto.lastDiagnosticsAutoSend() === T3);
answer = { status: 429, body: { error: "manual_rate_limited" } };
check("die Bremse des Servers heißt „zu oft“", (await auto.sendDiagnosticsNow(T3 + 1)) === "too-often" && auto.lastDiagnosticsAutoSend() === T3);
answer = { status: 502, body: { error: "support_unreachable" } };
check("ein anderer Fehler heißt „ging nicht“", (await auto.sendDiagnosticsNow(T3 + 2)) === "failed");
clearSessionToken();
check("ohne Sitzung: „keine Sitzung“, nichts gesendet", (await auto.sendDiagnosticsNow(T3 + 3)) === "no-session");
setSessionToken("tok-1");
for (const id of DIAG_PROBES) clearProbe(id);
clearCallDiagnostics();
check("nichts mitgeschrieben: „nichts da“, nichts gesendet", (await auto.sendDiagnosticsNow(T3 + 4)) === "nothing");

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot.`);
  process.exit(1);
}
console.log("\nalle Prüfungen grün.");
