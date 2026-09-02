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
  "tile:money": 18,      // Spenden-QR, IBAN — keine Zahlungs-Aufforderung an Kinder (R1, Art. 28 DSA)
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
  // 1133j: von 18 auf 12. Der Grund für die 18 war nie das Gründen, sondern der
  // frei weiterreichbare Einladungs-Kurzcode samt Teilen-Link. Den gibt es für
  // ein Haus unter FSK 16 seit 1133i nicht mehr — dort nur noch einen QR, den
  // der Gründer in Person zeigt (2 Minuten, ein Scan). Die Zahl, die hier steht,
  // ist die Höflichkeits-Hälfte; durchgesetzt wird sie am Server (FSK_REQUIRED).
  "space:create": 12,           // Haus gründen — auch eines, das nie in der Suche steht
  "space:publish": 16,          // öffentliches Haus veröffentlichen

  // Mein Konto
  "account:al-id-change": 12,   // AL-ID wechseln
  "account:profile-split": 18,  // abgespaltenes Profil anlegen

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
 * Modul-Nummer → Kachel (1057k). Die Bedienungs-Anleitung ist 1:1 nach Modulen
 * aufgebaut (`<N> <Modul> Bedienung.md`), also erbt ein Kapitel die Stufe SEINES
 * Moduls — es gibt keine zweite Zuordnung, die auseinanderlaufen könnte.
 *
 * **Darum ist die nächste gestufte Anleitung kein Umbau, sondern gar nichts:**
 * sobald die Kachel eines Moduls eine Stufe bekommt, ist sein Kapitel mit
 * gestuft. Für Entdecken (Modul 8) gilt das schon, obwohl es dort heute noch
 * keine eigene Datei gibt.
 *
 * Nicht aufgeführte Nummern haben keine Kachel und liegen bei 0: die Übersicht
 * (0), Mein Konto (2) und die Startseite selbst (3).
 */
const BEDIENUNG_MODUL_KACHEL: Record<string, string> = {
  "4": "menschen",
  "5": "calendar",
  "6": "community",
  "7": "world",
  "8": "discover",
  "9": "money",
  "10": "cloud",
  "11": "kreis",
  "12": "diary",
};

/**
 * Darf dieses Konto dieses Bedienungs-Kapitel überhaupt sehen? (1057k)
 *
 * Die Anleitung ist selbst Oberfläche und folgt Katalog-Regel 1. Ein Kapitel
 * eines gestuften Moduls ist unter der Stufe **nicht erreichbar** — nicht in der
 * Liste, nicht über die Suche, nicht über einen Sprung-Verweis (0.1.34). Sonst
 * wäre es ein STÄRKERER Hinweis als die graue Kachel, die wir verboten haben:
 * es nennt die Funktion nicht nur, es erklärt sie. Heute trifft das
 * `9 Geld Bedienung.md` — mit Konto-Nummer und Anleitung zum Überweisen.
 *
 * Der Dateiname beginnt mit der Modul-Nummer; alles ohne führende Zahl oder ohne
 * Eintrag oben ist frei. Das ist bewusst **nicht** fail-closed auf 18: die
 * Anleitung ist Hilfe, und eine Hilfe, die sich versehentlich selbst wegsperrt,
 * lässt Menschen im Regen stehen (dieselbe Linie wie „Nie eine Stufe" für Support
 * und Notfall-Hilfe). Die Stufe kommt trotzdem aus derselben einen Quelle — der
 * Kachel-Zuordnung oben.
 */
export function mayReadBedienung(file: string): boolean {
  const nummer = /^(\d+)\s/.exec(file)?.[1];
  const kachel = nummer ? BEDIENUNG_MODUL_KACHEL[nummer] : undefined;
  if (!kachel) return true;
  return hasFskFor(`tile:${kachel}`);
}
