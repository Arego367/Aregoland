/**
 * FSK-Katalog der Oberfläche (1057d).
 *
 * Spiegel der Server-Tabelle `FSK_REQUIRED` in `signaling-server/server.js`. Der
 * verbindliche Katalog steht in `Doku/Agenten/FSK-Stufen.md`; hier liegt nur die
 * Fassung, die die Oberfläche zum Ausblenden braucht.
 *
 * **Diese Datei entscheidet nichts.** Sie blendet aus — das ist Höflichkeit, kein
 * Schutz (Katalog-Regel 2). Entschieden wird jede dieser Funktionen am Server;
 * wo der Server nicht vermittelt (E2E/P2P), beim Empfänger. Wer hier eine Stufe
 * ändert, ändert nichts an der Sperre, nur an dem, was der Mensch sieht.
 *
 * **Ausblenden heißt: gar nicht rendern** (Katalog-Regel 1). Kein gesperrter
 * Knopf, kein ausgegrautes Feld, kein Schloss-Symbol, kein Hinweis „ab 18
 * verfügbar". Ein Hinweis weckt bei Kindern nur Begehrlichkeiten — und wer nichts
 * sieht, fragt nicht danach.
 */

import { loadFsk } from "@/app/auth/fsk";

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
  // Kacheln (Startseite) — ALLE NEUN stehen hier, auch die mit Stufe 0.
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
  // nach Art. 19 gar nicht (`Doku/Agenten/Rechtspflichten.md`), und er zielt auf
  // Werbung und Druck, nicht auf eine stehende Seite mit einer IBAN. Aras,
  // 1354g: „Das mit der Spende für mich ist keine Aufforderung." Getragen wird
  // die 0 davon, dass die Spende DARIN ihre eigene Stufe trägt (`money:donate`,
  // 12) — die Kachel ist die Tür, gestuft ist, was dahinter liegt.
  "tile:money": 0,
  "tile:discover": 18,   // Dating, Freundschaften, Reisen, Events, Networking

  // Menschen
  // 1349e: Zeigen und Einlösen sind je ZWEI Funktionen. Der QR trägt einen
  // Anwesenheits-Nachweis, den niemand durchsagen kann — damit trennt der
  // Server „vor Ort" vom weiterreichbaren Kurzcode, und erst dadurch kann das
  // Scannen bei 0 liegen, während das Tippen bei 16 bleibt.
  "contact:qr-show": 0,         // eigenen QR auf dem Schirm zeigen (nur das Bild)
  "contact:code-show": 12,      // denselben Code auch durchsagen/teilen/herunterladen
  "contact:qr-scan": 0,         // fremden Code vor Ort scannen
  "contact:code-redeem": 16,    // fremden Kurzcode einlösen (getippt, durchgesagt)
  "contact:directory": 16,      // Verzeichnis-Suche und -Browse
  "contact:accept-unknown": 16, // Anfragen von Unbekannten annehmen
  "contact:group-create": 12,   // Gruppe anlegen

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
  "space:create": 16,           // Haus gründen — auch eines, das nie in der Suche steht
  "space:publish": 16,          // öffentliches Haus veröffentlichen

  // Mein Konto
  "account:al-id-change": 12,   // AL-ID wechseln
  "account:profile-split": 18,  // abgespaltenes Profil anlegen

  // Geld
  // 1354r: Die Kachel steht auf 0, der Spenden-Teil darin auf 12 — Aras hat ihn
  // eigens mit einer Stufe versehen, damit ein Kind die Kachel öffnen kann und
  // nur die Spende zubleibt. Was das Merkmal deckt, steht in `9 Geld Modul.md`
  // (9.6): Leitsatz-Karte, Überweisungs-QR, die drei Kopier-Felder, der
  // Freiwilligkeits-Hinweis und das Geräte-Banner darüber.
  //
  // Am Server hängt daran nichts, und das ist keine Auslassung: die
  // Spenden-Seite ist IBAN, QR und Text, alles im Gerät — er vermittelt nichts,
  // also gibt es nichts zu verweigern. Das hier ist damit AUSBLENDEN und wird
  // nirgends als Riegel beschrieben (S7). Vermittelt er eines Tages doch etwas
  // dazu, gehört dieselbe Zahl in seine Tabelle.
  "money:donate": 12,          // Spenden-Teil im Geld-Bereich

  // Wolke
  "cloud:external-provider": 16, // Fremd-Anbieter anbinden (DSGVO Art. 8: 16 in Deutschland)
};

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
  return (loadFsk()?.level ?? 0) >= needed;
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
 * Hier stand bis 1354 die KACHEL, nicht das Merkmal. Das trug, solange jedes
 * Modul genau eine Stufe hatte — an seiner Kachel. Beim Geld sind es seit 1354
 * zwei: die Kachel auf 0, die Spende darin auf 12. Über die Kachel gemessen
 * wäre `9 Geld Bedienung.md` damit für JEDES Konto frei, mit IBAN und Anleitung
 * zum Überweisen — also die Erklärung einer Funktion, die der Leser gar nicht
 * hat. Genau das verbietet der Katalog schärfer als jede graue Kachel. Ein
 * Kapitel hängt darum an dem Merkmal, das seinen Inhalt trägt.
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
  "9": "money:donate",   // 1354: das Kapitel erklärt die Spende, nicht die Kachel
  "10": "tile:cloud",
  "11": "tile:kreis",
  "12": "tile:diary",
};

/**
 * Darf dieses Konto dieses Bedienungs-Kapitel überhaupt sehen? (1057k)
 *
 * Die Anleitung ist selbst Oberfläche und folgt Katalog-Regel 1. Ein Kapitel
 * eines gestuften Moduls ist unter der Stufe NICHT erreichbar — nicht in der
 * Liste, nicht über die Suche, nicht über einen Sprung-Verweis (0.1.34). Sonst
 * wäre es ein STÄRKERER Hinweis als die graue Kachel, die wir verboten haben:
 * es nennt die Funktion nicht nur, es erklärt sie. Heute trifft das
 * `9 Geld Bedienung.md` — mit Konto-Nummer und Anleitung zum Überweisen.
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
