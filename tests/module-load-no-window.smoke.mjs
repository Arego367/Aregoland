// Die Push-/Signaling-Module müssen sich OHNE Fenster laden lassen.
//
// Anlass: Vier Module (`signal/push-wakeup`, `web-push`, `reminder-sync`,
// `signal/guardian-targets`) berechneten die Server-Adresse als rohen Ausdruck
// im Modul-Kopf und fassten dabei beim LADEN `window` an. Das fällt so lange
// nicht auf, wie kein Node-Lauf sie importiert — bis ein Modul irgendwo tief in
// der Kette neu darauf zeigt. Genau das passierte, als `spaces-domain` auf
// `app-helpers`/`crypto` zeigte: der reine Funktions-Test
// `space-access-notify.smoke.mjs` zog die Push-Module mit herein und starb mit
// `ReferenceError: window is not defined`, BEVOR eine einzige Testzeile lief.
// Das Kern-Ablauf-Gate war rot, der Deploy stand — und die Ursache lag in einer
// Datei, die mit dem Test nichts zu tun hat.
//
// Dieser Test nagelt die Regel fest: Fenster-Zugriffe gehören in Funktionen, die
// erst im Browser laufen, nicht in den Modul-Rumpf. BEWUSST OHNE die sonst
// üblichen Browser-Attrappen (kein `globalThis.window = …`) — die Attrappe wäre
// hier genau das, was der Test verhindern soll.
//
// Gegenprobe (nachgestellt, beide rot gesehen):
//   • in `signal/base-url.ts` die `typeof window`-Prüfung entfernt → alle vier
//     Importe schlagen mit `window is not defined` fehl;
//   • in `push-wakeup.ts` `const X = window.location.host;` in den Modul-Rumpf
//     gesetzt → dieser Import fällt aus, und mit ihm jeder, der ihn nachzieht
//     (4 weitere) — genau die Kettenwirkung, die das Gate umwarf.
//
// Läuft als:  npx tsx tests/module-load-no-window.smoke.mjs

let failed = 0;
function ok(cond, msg) {
  if (cond) {
    console.log(`✓ ${msg}`);
  } else {
    failed++;
    console.error(`✗ ${msg}`);
  }
}

ok(typeof globalThis.window === "undefined", "Vorbedingung: kein Fenster in dieser Umgebung");

// Module, die die Signaling-Adresse brauchen — jedes muss ohne Fenster importierbar sein.
const MODULES = [
  "../src/app/lib/signal/base-url.ts",
  "../src/app/lib/signal/push-wakeup.ts",
  "../src/app/lib/signal/guardian-targets.ts",
  "../src/app/lib/web-push.ts",
  "../src/app/lib/reminder-sync.ts",
  // Der reine Funktions-Test, an dem der Bruch hochkam: seine Kette zieht über
  // `spaces-domain` → `app-helpers`/`crypto` die Push-Module mit.
  "../src/app/lib/space-access-notify.ts",
];

for (const spec of MODULES) {
  const name = spec.replace("../src/app/lib/", "");
  try {
    await import(spec);
    ok(true, `${name} lädt ohne Fenster`);
  } catch (err) {
    ok(false, `${name} lädt ohne Fenster — ${err?.message ?? err}`);
  }
}

// Ohne Fenster gibt es keine Adresse; im Browser steht sie in derselben Funktion.
const { signalingBaseUrl } = await import("../src/app/lib/signal/base-url.ts");
ok(signalingBaseUrl() === "", "signalingBaseUrl() ohne Fenster: leer statt Absturz");

if (failed > 0) {
  console.error(`\n${failed} Prüfung(en) rot.`);
  process.exit(1);
}
console.log("\n— Modul-Ladbarkeit ohne Fenster OK —");
