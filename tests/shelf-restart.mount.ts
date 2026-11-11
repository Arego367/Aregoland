/**
 * Prüffall für das Nachhol-Brett über den Neustart (0.48, Aufgabe 1445t).
 *
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert — so lösen sich die nackten Import-Namen wie
 * im echten App-Code auf. Vorbild: `storage-failure-notice.mount.ts`.
 *
 * **Warum im echten Browser und nicht in Node.** Die Zusage lautet „ein
 * Neustart verschluckt es nicht". Der Beweis dafür braucht ein echtes
 * IndexedDB, ein echtes `localStorage` mit echtem Kontingent und ein echtes
 * Neuladen der Seite. Ein Nachbau in Node könnte nur zeigen, dass mein Nachbau
 * tut, was ich erwarte — der Neustart ist ja gerade das, was dort NICHT
 * stattfindet.
 *
 * Die Stücke hier sind mit Absicht klein: der Prüflauf setzt sie über ein
 * echtes `page.reload()` zusammen, und genau dazwischen liegt die Frage.
 */
import {
  dropLocal,
  readLocal,
  resetLocalWriteState,
  restoreShelf,
  shelfWritesSettled,
  writeLocal,
} from '@/app/lib/local-store';

/** Der Schlüssel, an dem gemessen wird — eine Warteschlange, kein Inhalt. */
export const KEY = 'aregoland_pruef_brett_warteschlange';
/** Der Ballast, der den Speicher wirklich vollmacht. */
const BALLAST_PREFIX = 'aregoland_pruef_ballast_';
/** Der Stand, den der volle Speicher NICHT annehmen soll. */
export const WERT = JSON.stringify([{ id: 'widerruf-1', kind: 'contact_revoke' }]);

/**
 * Den Schlüssel-Speicher wirklich vollmachen — nicht gestellt.
 *
 * In Blöcken schreiben, bis der Browser ablehnt. Das ist derselbe Zustand, den
 * ein Mensch mit rund 20 Momenten voller Fotos hat (1445b), nur schneller
 * erreicht.
 */
function speicherVollMachen(): number {
  let n = 0;
  // Von grob nach fein. Nur mit grossen Bloecken zu fuellen reicht NICHT: nach
  // dem ersten abgelehnten 256-KiB-Block koennen immer noch fast 256 KiB frei
  // sein — genug fuer die kleine Warteschlange, die hier gemessen wird. Dann
  // ginge der Schreibvorgang durch und der Lauf pruefte gar nicht das Brett,
  // sondern eine ganz normale Ablage. Also nachfuellen, bis auch ein winziger
  // Wert nicht mehr hineinpasst.
  for (const groesse of [256 * 1024, 16 * 1024, 1024, 64]) {
    const block = 'x'.repeat(groesse);
    for (let i = 0; i < 400; i++) {
      try {
        localStorage.setItem(BALLAST_PREFIX + n, block);
        n++;
      } catch {
        break; // diese Koernung passt nicht mehr — feiner weitermachen
      }
    }
  }
  return n;
}

function ballastWeg(): void {
  try {
    for (const key of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) as string) /* not Object.keys: behind the device vault (0.88) that lists sealed names */) {
      if (key.startsWith(BALLAST_PREFIX)) localStorage.removeItem(key);
    }
  } catch { /* gesperrt — dann liegt dort auch nichts */ }
}

/**
 * VOR dem Neustart: vollmachen, einreihen, und feststellen, dass der Speicher
 * es wirklich abgelehnt hat.
 */
export async function einreihenAmVollenSpeicher(): Promise<{
  bloecke: number;
  abgelehnt: boolean;
  ueberBrettLesbar: boolean;
  echtAbgelegt: boolean;
}> {
  await abraeumen();
  const bloecke = speicherVollMachen();
  // `writeLocal` meldet ehrlich `false` und legt den Stand aufs Brett.
  const abgelehnt = writeLocal(KEY, WERT) === false;
  // Schon vor dem Neustart muss die Warteschlange ihn wiederfinden (**P16**).
  const ueberBrettLesbar = readLocal(KEY) === WERT;
  // Und er liegt WIRKLICH nicht im Schlüssel-Speicher — sonst misst der Lauf
  // hinterher gar nicht das Brett, sondern einen ganz normalen Schreibvorgang.
  const echtAbgelegt = localStorage.getItem(KEY) !== null;
  // Warten, bis das Brett in IndexedDB angekommen ist (die Ablage läuft
  // asynchron und versiegelt erst, 4617) — nicht auf eine geschätzte Zeit.
  await shelfWritesSettled();
  return { bloecke, abgelehnt, ueberBrettLesbar, echtAbgelegt };
}

/** Wie {@link einreihenAmVollenSpeicher}, aber die Sendung gilt danach als erledigt. */
export async function einreihenUndAbraeumen(): Promise<void> {
  await einreihenAmVollenSpeicher();
  dropLocal(KEY); // zugestellt — vom Brett UND von der Platte
  await shelfWritesSettled();
}

/**
 * NACH dem Neustart (frisch geladene Seite, leerer Arbeitsspeicher): ist der
 * Stand noch da?
 *
 * `stillAufDemBrett` misst mit: solange der Ballast liegt, kann `restoreShelf`
 * den Stand nicht richtig ablegen und muss ihn auf dem Brett halten. Wird Platz
 * geschaffen, gehört er in den echten Speicher — beide Richtungen zählen.
 */
export async function nachNeustart(): Promise<{
  vorRestoreLeer: boolean;
  nachRestoreDa: boolean;
  stillAufDemBrett: boolean;
  nachAufraeumenEchtAbgelegt: boolean;
}> {
  // Frischer Arbeitsspeicher: das Brett ist leer, bis es eingelesen wird.
  const vorRestoreLeer = readLocal(KEY) === null;

  await restoreShelf();
  const nachRestoreDa = readLocal(KEY) === WERT;
  const stillAufDemBrett = localStorage.getItem(KEY) === null;

  // Jetzt Platz schaffen und einen Schreibvorgang gelingen lassen — der ist der
  // einzige Beleg dafür, dass wieder etwas hineingeht, und zieht die Nachzügler
  // mit.
  ballastWeg();
  writeLocal('aregoland_pruef_ausloeser', 'x');
  const nachAufraeumenEchtAbgelegt = localStorage.getItem(KEY) === WERT;

  await abraeumen();
  return { vorRestoreLeer, nachRestoreDa, stillAufDemBrett, nachAufraeumenEchtAbgelegt };
}

/**
 * Gegenprobe nach dem Neustart: Was ZUGESTELLT wurde, darf nicht wieder
 * auferstehen. Sonst hätte die Reparatur den einen Verlust gegen einen Geist
 * getauscht — eine Sendung, die ein zweites Mal rausgeht, weil das Brett sie
 * festhielt.
 */
export async function nachNeustartWiederauferstanden(): Promise<boolean> {
  await restoreShelf();
  const da = readLocal(KEY) !== null;
  await abraeumen();
  return da;
}

export async function abraeumen(): Promise<void> {
  ballastWeg();
  resetLocalWriteState();
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem('aregoland_pruef_ausloeser');
  } catch { /* egal */ }
  await new Promise((r) => setTimeout(r, 250));
}

/**
 * 4617: what lies on the DISK for the key — read straight from IndexedDB, past
 * the app. The shelf can hold message text (a refused house-chat history), so
 * it is sealed like the key store: no plain string, no readable value.
 */
export async function plattenWert(): Promise<{ da: boolean; klartext: boolean }> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('aregoland-local-shelf', 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('shelf')) req.result.createObjectStore('shelf');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const value = await new Promise<unknown>((resolve) => {
    const req = db.transaction('shelf', 'readonly').objectStore('shelf').get(KEY);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(undefined);
  });
  db.close();
  if (value === undefined) return { da: false, klartext: false };
  const bytes = value && typeof value === 'object' && (value as { data?: unknown }).data instanceof ArrayBuffer
    ? new TextDecoder().decode((value as { data: ArrayBuffer }).data)
    : '';
  return { da: true, klartext: typeof value === 'string' || bytes.includes('widerruf-1') };
}
