// Ein Kind ohne Namen heißt bei seinem Verwalter wie seine AL-ID — und wenn die
// sich ändert, muss der Name mitziehen (Aufgabe 1042a).
//
// Warum das auffiel: Löst ein Kind einen AL-ID-Gutschein ein (2.1.17), heißt es
// ab dem Moment anders. Der Server sagt dem Verwalter Bescheid und liefert die
// neue AL-ID in `linked_children` mit — trotzdem stand beim Verwalter für immer
// die alte.
//
// Ursache: `saveLinkedChildrenFromServer` hält einen schon gecachten Namen fest,
// damit ein ECHTER Name nicht zurückgestuft wird, wenn der Server (A3-Privacy)
// keinen mehr liefert (448bd). Als „echt" galt dabei alles außer der Geräte-ID —
// die AL-ID also auch, obwohl sie eine Zeile weiter unten selbst nur der Rückfall
// ist. Sie fror sich damit beim ersten Mal ein und schlug jede neue.
//
// Geprüft wird `saveLinkedChildrenFromServer`:
//   1. Kind ohne Namen: die erste AL-ID wird zum Anzeigenamen.
//   2. Neue AL-ID vom Server → Anzeigename UND `alId` ziehen mit.
//   3. Gegenprobe (448bd hält weiter): ein wirklich gesetzter Name bleibt stehen,
//      auch wenn der Server später gar keinen mehr liefert.
//   4. Und er wird auch nicht von einer neuen AL-ID verdrängt.
//
// Läuft als:  npx tsx tests/linked-child-al-id-refresh.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const { saveLinkedChildrenFromServer, loadLinkedChildren } =
  await import("../src/app/lib/guardian-children.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const KIND = "sonne00sonne00sonne00000";  // Kind ohne Namen
const NAMED = "leon0000leon0000leon0000"; // Kind mit echtem Namen
const eintrag = (id) => loadLinkedChildren().find((c) => c.childId === id);

// ── 1) Erster Stand: kein Name, nur die AL-ID vom Zähler. ──────────────────
saveLinkedChildrenFromServer([{ child_id: KIND, al_id: "AL-10000", fsk_stufe: 6 }]);
ok(eintrag(KIND)?.displayName === "AL-10000",
   `ohne Namen heißt das Kind wie seine AL-ID (bekommen: ${eintrag(KIND)?.displayName})`);

// ── 2) Das Kind löst einen Gutschein ein — der Server meldet die neue ID. ──
saveLinkedChildrenFromServer([{ child_id: KIND, al_id: "AL-Sonne", fsk_stufe: 6 }]);
ok(eintrag(KIND)?.displayName === "AL-Sonne",
   `die neue AL-ID wird zum Anzeigenamen (bekommen: ${eintrag(KIND)?.displayName})`);
ok(eintrag(KIND)?.alId === "AL-Sonne", "und steht auch im Feld alId");

// Auch die Anzeige-Schreibweise darf sich ändern, ohne dass die alte gewinnt.
saveLinkedChildrenFromServer([{ child_id: KIND, al_id: "AL-X7", fsk_stufe: 6 }]);
ok(eintrag(KIND)?.displayName === "AL-X7", "und ein weiteres Mal genauso");

// ── 3) Gegenprobe: ein echter Name wird NICHT zurückgestuft (448bd). ───────
saveLinkedChildrenFromServer([
  { child_id: NAMED, al_id: "AL-20000", firstName: "Leon", lastName: "Wilkat", fsk_stufe: 6 },
]);
ok(eintrag(NAMED)?.displayName === "Leon Wilkat",
   `ein gelieferter Name gilt (bekommen: ${eintrag(NAMED)?.displayName})`);
// Server liefert (A3-Privacy) gar keinen Namen mehr — der bekannte muss bleiben.
saveLinkedChildrenFromServer([{ child_id: NAMED, al_id: "AL-20000", fsk_stufe: 6 }]);
ok(eintrag(NAMED)?.displayName === "Leon Wilkat",
   "ohne Server-Namen bleibt der bekannte echte Name stehen");

// ── 4) Und eine neue AL-ID verdrängt einen echten Namen nicht. ─────────────
saveLinkedChildrenFromServer([{ child_id: NAMED, al_id: "AL-Leon", fsk_stufe: 6 }]);
ok(eintrag(NAMED)?.displayName === "Leon Wilkat",
   `der echte Name schlägt auch die neue AL-ID (bekommen: ${eintrag(NAMED)?.displayName})`);
ok(eintrag(NAMED)?.alId === "AL-Leon", "die neue AL-ID steht trotzdem im Feld alId");

console.log(failed === 0 ? "\nALL PASS" : `\n${failed} FEHLER`);
process.exit(failed === 0 ? 0 : 1);
