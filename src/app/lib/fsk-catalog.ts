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
 *    `security:lock-escalation` and today's profile page `account:profile-split`
 *    (its server gate is `account:identity-create`, 3301). The server knows none of them, because it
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

import { loadFskLevel } from "@/app/lib/child-lock";

/**
 * Merkmal → Mindeststufe. Namen und Werte müssen zur Server-Tabelle passen;
 * laufen sie auseinander, sieht der Mensch etwas, das der Server ihm verweigert
 * (oder umgekehrt — dann ist eine Funktion unerreichbar, obwohl sie ihm zusteht).
 *
 * Die Kachel-Merkmale (`tile:…`) haben KEINE Server-Entsprechung: eine Kachel ist
 * nur eine Tür, hinter der die eigentlichen Funktionen liegen. Gestuft wird die
 * Tür trotzdem, weil sonst ein Kind eine Dating-Kachel auf dem Schirm hätte.
 */
export const FSK_REQUIRED: Record<string, number> = {
  // Kacheln (Startseite) — CLIENT-ONLY (2942j, see FSK_CLIENT_ONLY).
  // ALLE ZEHN stehen hier, auch die mit Stufe 0.
  // Die Vorgabe unten ist 18; eine Kachel, die hier fehlt, verschwände also für
  // jeden unter 18. Das ist gewollt (S10, „eine vergessene Zuordnung fällt sofort
  // auf") — aber nur, wenn die Liste vollständig ist. Wer eine Kachel hinzufügt,
  // trägt sie hier ein.
  "tile:menschen": 0,    // Chat, Anrufe, Kontakte — der Kind-Schutz ist genau dafür gebaut
  "tile:calendar": 0,    // Alltag: Kalender, Aufgaben, Listen — Aras ausdrücklich für Kinder
  "tile:kreis": 0,       // Gruppen, samt Kinder-Bereich, Taschengeld, Familien-Belohnung
  "tile:diary": 0,       // Tagebuch, rein lokal
  "tile:community": 0,   // Haus — die Kachel ist nur die Liste, gestuft ist der Inhalt
  "tile:world": 0,       // Welt — Inhalte nach eigener Stufe gefiltert
  "tile:cloud": 0,       // Wolke — eigenes Gerät/Nest harmlos, Fremd-Anbieter siehe unten
  // 1354: von 18 auf 0. Die 18 war mit Art. 28 DSA begründet — der bindet uns
  // nach Art. 19 gar nicht (`Doku/Rules/Legal-Duties.md`), und er zielt auf
  // Werbung und Druck, nicht auf eine stehende Seite mit einer IBAN. Aras,
  // 1354g: „Das mit der Spende für mich ist keine Aufforderung."
  // 2948g: Auch die Spende darin hat keine eigene Stufe mehr (früher
  // `money:donate`, 12). Aras: „es soll keine Schranke geben, egal wer spenden
  // will, soll es dürfen" — dass ein Kind kein Bankkonto hat, ist eine andere
  // Sache, und keine Sperre gehört dorthin. Der ganze Geld-Bereich steht bei 0.
  "tile:money": 0,
  "tile:discover": 18,   // Dating, Freundschaften, Reisen, Events, Networking
  "tile:passwords": 0,   // Tresor (597) — eigene Passwörter und 2FA-Codes, nichts Fremdes darin

  // Menschen
  // 1349e: Zeigen und Einlösen sind je ZWEI Funktionen. Der QR trägt einen
  // Anwesenheits-Nachweis, den niemand durchsagen kann — damit trennt der
  // Server „vor Ort" vom weiterreichbaren Kurzcode, und erst dadurch kann das
  // Scannen bei 0 liegen, während das Tippen bei 16 bleibt.
  "contact:qr-show": 0,         // eigenen QR auf dem Schirm zeigen (nur das Bild)
  "contact:code-show": 12,      // denselben Code auch durchsagen/teilen/herunterladen
  "contact:qr-scan": 0,         // fremden Code vor Ort scannen
  "contact:code-redeem": 16,    // fremden Kurzcode einlösen (getippt, durchgesagt)
  // 2952jn (Aras 2952je): ab 12, wie jede eigene Kontakt-Entscheidung — kein EUDI-Riegel.
  "contact:accept-unknown": 12, // Anfragen von Nicht-Kontakten annehmen (z. B. über eine Empfehlung)

  // Haus
  // 1714et: von 12 auf 16, und die Zahl kommt nicht aus einer Risiko-Abwägung,
  // sondern aus dem Gegenstand. Aras (08.09.2026): „Früher war es als
  // Familien-Ort gedacht, aber daraus wurde Kreis und das hier geblieben, was mit
  // Unternehmen usw. mehr zu tun hat. … Aber lassen wir es für FSK 16, wenn die
  // da sowas wie Content Creator werden wollen, das geht. Die dürfen das."
  //
  // Der frühere Weg nach unten (1133j: 18 → 12) hing am weiterreichbaren
  // Einladungs-Kurzcode, den es für ein Haus unter FSK 16 seit 1133i nicht mehr
  // gibt. Diese Mechanik bleibt vollständig — sie hängt an der Stufe des HAUSES,
  // nicht am Alter seines Gründers.
  //
  // Die Zahl, die hier steht, ist die Höflichkeits-Hälfte; durchgesetzt wird sie
  // am Server (FSK_REQUIRED). Wer sie ändert, ändert BEIDE — und findet sie nur,
  // wenn er ohne Anführungszeichen sucht: dort steht `'space:create'`, hier
  // `"space:create"` (Fund des CEO, 1714fa).
  "space:create": 16,           // Haus gründen — auch eines, das nie in der Suche steht; das eigene, schon verankerte Haus erneuert der Gründer auf jeder Stufe (2942bb)
  "space:publish": 16,          // öffentliches Haus veröffentlichen
  // 2702 (Aras 2702b): the house's Wünsche area — the tile carries „FSK 12",
  // below 12 it is not rendered at all. CLIENT-ONLY: the records travel in the
  // house sync like everything else in the house (6.92: display, not protection).
  "space-feature:wishes": 12,

  // Mein Konto
  "account:al-id-change": 12,   // AL-ID wechseln
  // 3301 (F2): an own profile from 12, purpose-free (Aras 3217) — the server's gate.
  "account:identity-create": 12, // eigenes Profil (eigene Identität) anlegen
  // Today's switch-profile page keeps its 18 until the new profile page (3301 U)
  // replaces it — client-only; the server checks `account:identity-create`.
  "account:profile-split": 18,  // abgespaltenes Profil anlegen (heutige Profil-Seite)
  "security:lock-escalation": 18, // Tage-Sperre nur mit dem Entsperr-Geheimnis wieder öffnen (einschalten; 1011c)
};

/**
 * Features of {@link FSK_REQUIRED} the server does NOT know (2942j): all tiles,
 * the day-lock escalation (a device setting, 2941bd) and the house's Wünsche
 * area (2702). For them hiding is
 * the only thing that happens. Everything else in the table must equal the server table
 * `FSK_REQUIRED` (checked by `tests/tile-gate.smoke.mjs`).
 */
export const FSK_CLIENT_ONLY: ReadonlySet<string> = new Set([
  ...Object.keys(FSK_REQUIRED).filter((f) => f.startsWith("tile:")),
  "security:lock-escalation",
  "space-feature:wishes",
  "account:profile-split",
]);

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
  const needed = Object.prototype.hasOwnProperty.call(FSK_REQUIRED, feature)
    ? FSK_REQUIRED[feature]
    : 18;
  // 2943cx: the stricter of the stored level and the last server answer (D8).
  return loadFskLevel() >= needed;
}

/**
 * 2947b: screens that exist only behind an age tile. A screen listed here is
 * blocked for an account below its tile's level, whatever path leads to it
 * (remembered spot, return target, start screen, notification start).
 */
const SCREEN_TILES: Record<string, string> = {
  discover: "tile:discover",
  money: "tile:money",
};

export function isScreenFskBlocked(screen: string): boolean {
  const tile = Object.prototype.hasOwnProperty.call(SCREEN_TILES, screen)
    ? SCREEN_TILES[screen]
    : null;
  return tile !== null && !hasFskFor(tile);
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
const BEDIENUNG_MODUL_MERKMAL: Record<string, string> = {
  "4": "tile:menschen",
  "5": "tile:calendar",
  "6": "tile:community",
  "7": "tile:world",
  "8": "tile:discover",
  "9": "tile:money",
  "10": "tile:cloud",
  "11": "tile:kreis",
  "12": "tile:diary",
  "13": "tile:passwords",
};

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
  const nummer = /^(\d+)\s/.exec(file)?.[1];
  const merkmal = nummer ? BEDIENUNG_MODUL_MERKMAL[nummer] : undefined;
  if (!merkmal) return true;
  return hasFskFor(merkmal);
}
