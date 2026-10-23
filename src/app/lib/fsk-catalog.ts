/**
 * FSK-Katalog der Oberfläche (1057d).
 *
 * This table and FSK_REQUIRED in signaling-server/server.js ARE the catalogue —
 * the former text file Rules/FSK-Levels.md was removed on purpose (2608bz).
 * Card 2 Account Module.md 2.5.1b says which side decides and which hides.
 *
 * Two kinds of entries live in this table (2942j):
 *
 *  - **Mirrored**: the entries of the server table `FSK_REQUIRED` in
 *    `signaling-server/server.js` (`contact:*`, `space:create`,
 *    `space:publish`, `account:*`). Name and number must match the server; the
 *    server refuses the call below the level.
 *  - **Client-only** ({@link FSK_CLIENT_ONLY}): every `tile:*`,
 *    `security:lock-escalation` and the house's Wünsche area. The server knows none of them, because it
 *    brokers nothing for them (a tile is a door, the escalated day lock is a
 *    setting of this device). For these the hiding here is ALL there is — a
 *    modified client gets past it. Nowhere may they be described as a lock.
 *
 * **Diese Datei entscheidet nichts.** Sie blendet aus — das ist Höflichkeit, kein
 * Schutz (Katalog-Regel 2). Für die gespiegelten Merkmale entscheidet der
 * Server; wo der Server nicht vermittelt (E2E/P2P), beim Empfänger — und für die
 * Client-only-Merkmale entscheidet niemand. Wer hier eine Stufe ändert, ändert
 * nichts an einer Sperre, nur an dem, was der Mensch sieht.
 *
 * **Ausblenden heißt: gar nicht rendern** (Katalog-Regel 1). Kein gesperrter
 * Knopf, kein ausgegrautes Feld, kein Schloss-Symbol, kein Hinweis „ab 18
 * verfügbar". Ein Hinweis weckt bei Kindern nur Begehrlichkeiten — und wer nichts
 * sieht, fragt nicht danach.
 */

// 3642bf: the catalogue and its gates run in the core (card 0, `fsk.rs`) —
// the table below is that table, read lazily: nothing here may call the core
// while modules load (boot starts it before the app's code, card 0.134).
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

function fskAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { fsk: question });
}

interface Catalogue {
  required: Record<string, number>;
  clientOnly: string[];
}
let catalogue: Catalogue | null = null;
const theCatalogue = (): Catalogue => (catalogue ??= fskAsk<Catalogue>({ q: "catalogue" }));

/**
 * Merkmal → Mindeststufe. Namen und Werte müssen zur Server-Tabelle passen;
 * laufen sie auseinander, sieht der Mensch etwas, das der Server ihm verweigert
 * (oder umgekehrt — dann ist eine Funktion unerreichbar, obwohl sie ihm zusteht).
 *
 * Die Kachel-Merkmale (`tile:…`) haben KEINE Server-Entsprechung: eine Kachel ist
 * nur eine Tür, hinter der die eigentlichen Funktionen liegen. Gestuft wird die
 * Tür trotzdem, weil sonst ein Kind eine Dating-Kachel auf dem Schirm hätte.
 */
export const FSK_REQUIRED: Readonly<Record<string, number>> = new Proxy({} as Record<string, number>, {
  get: (_t, k) => (typeof k === "string" ? theCatalogue().required[k] : undefined),
  has: (_t, k) => typeof k === "string" && Object.hasOwn(theCatalogue().required, k),
  ownKeys: () => Object.keys(theCatalogue().required),
  getOwnPropertyDescriptor: (_t, k) =>
    typeof k === "string" && Object.hasOwn(theCatalogue().required, k)
      ? { value: theCatalogue().required[k], enumerable: true, configurable: true, writable: false }
      : undefined,
});

/**
 * Features of {@link FSK_REQUIRED} the server does NOT know (2942j): all tiles,
 * the day-lock escalation (a device setting, 2941bd) and the house's Wünsche
 * area (2702). For them hiding is
 * the only thing that happens. Everything else in the table must equal the server table
 * `FSK_REQUIRED` (checked by `tests/tile-gate.smoke.mjs`).
 */
export const FSK_CLIENT_ONLY: ReadonlySet<string> = {
  get size() { return theCatalogue().clientOnly.length; },
  has: (f: string) => theCatalogue().clientOnly.includes(f),
  forEach: (fn, self) => new Set(theCatalogue().clientOnly).forEach(fn, self),
  entries: () => new Set(theCatalogue().clientOnly).entries(),
  keys: () => theCatalogue().clientOnly.values(),
  values: () => theCatalogue().clientOnly.values(),
  [Symbol.iterator]: () => theCatalogue().clientOnly.values(),
} as ReadonlySet<string>;

/**
 * Reicht die Stufe dieses Kontos für dieses Merkmal?
 *
 * **Vorgabe ist 18, nicht 0** (Katalog „Neue Funktionen", S10 — keine Antwort ist
 * ein Nein): ein Tippfehler im Merkmals-Namen oder eine vergessene Zuordnung
 * blendet aus, statt still durchzurutschen. Fällt beim Bauen sofort auf.
 *
 * Gelesen wird der lokale Spiegel (`loadFsk`), den der Server über `/whoami`,
 * `auth_ok` und `account_fsk_synced` setzt — die App schreibt ihn nie selbst
 * hoch (1056b). Ohne Status gilt 0.
 */
export function hasFskFor(feature: string): boolean {
  return fskAsk<boolean>({ q: "has", feature });
}

/**
 * 2947b: screens that exist only behind an age tile. A screen listed here is
 * blocked for an account below its tile's level, whatever path leads to it
 * (remembered spot, return target, start screen, notification start).
 */
// The screens and their tiles: `SCREEN_TILES` in `fsk.rs`.

export function isScreenFskBlocked(screen: string): boolean {
  return fskAsk<boolean>({ q: "screenBlocked", screen });
}

/**
 * Ereignis, auf das eine Oberfläche hören muss, wenn sie etwas nach Stufe
 * ausblendet. `saveFsk` feuert es bei jeder Änderung — ohne diesen Draht bliebe
 * eine frisch freigeschaltete Kachel bis zum nächsten App-Start unsichtbar
 * (und eine zurückgenommene Stufe bliebe sichtbar).
 */
export const FSK_UPDATED_EVENT = "aregoland-fsk-updated";

/**
 * Modul-Nummer → FSK-Merkmal (1057k, erweitert 1354). Die Bedienungs-Anleitung
 * ist 1:1 nach Modulen aufgebaut (`<N> <Modul> Bedienung.md`), also erbt ein
 * Kapitel die Stufe SEINES Moduls — es gibt keine zweite Zuordnung, die
 * auseinanderlaufen könnte.
 *
 * Darum ist die nächste gestufte Anleitung kein Umbau, sondern gar nichts:
 * sobald ein Modul eine Stufe bekommt, ist sein Kapitel mit gestuft. Für
 * Entdecken (Modul 8) gilt das schon, obwohl es dort heute noch keine eigene
 * Datei gibt.
 *
 * Ein Kapitel hängt an dem Merkmal, das seinen Inhalt trägt — heute ist das für
 * jedes Modul seine Kachel. (Von 1354 bis 2948g hing `9 Geld Bedienung.md` an
 * der Spende, die damals eine eigene Stufe 12 hatte; seit Aras die Schranke
 * aufgehoben hat, steht das Kapitel wie die Kachel bei 0.)
 *
 * Nicht aufgeführte Nummern haben keine Kachel und liegen bei 0: die Übersicht
 * (0), Mein Konto (2) und die Startseite selbst (3).
 */
// The chapter → feature table: `BEDIENUNG_MODUL_MERKMAL` in `fsk.rs`.

/**
 * Darf dieses Konto dieses Bedienungs-Kapitel überhaupt sehen? (1057k)
 *
 * Die Anleitung ist selbst Oberfläche und folgt Katalog-Regel 1. Ein Kapitel
 * eines gestuften Moduls ist unter der Stufe NICHT erreichbar — nicht in der
 * Liste, nicht über die Suche, nicht über einen Sprung-Verweis (0.1.34). Sonst
 * wäre es ein STÄRKERER Hinweis als die graue Kachel, die wir verboten haben:
 * es nennt die Funktion nicht nur, es erklärt sie. Heute trifft das
 * `8 Entdecken`.
 *
 * Der Dateiname beginnt mit der Modul-Nummer; alles ohne führende Zahl oder ohne
 * Eintrag oben ist frei. Das ist bewusst NICHT fail-closed auf 18: die
 * Anleitung ist Hilfe, und eine Hilfe, die sich versehentlich selbst wegsperrt,
 * lässt Menschen im Regen stehen (dieselbe Linie wie „Nie eine Stufe" für Support
 * und Notfall-Hilfe). Die Stufe kommt trotzdem aus derselben einen Quelle — der
 * Merkmals-Zuordnung oben.
 */
export function mayReadBedienung(file: string): boolean {
  return fskAsk<boolean>({ q: "mayReadBedienung", file });
}
