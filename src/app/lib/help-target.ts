/**
 * 0 App Module.md 0.1.34 — der EINE Weg, aus einer Seite heraus ein **Kapitel**
 * der Bedienungsanleitung zu öffnen. Nur der Hilfe-Verweis (`HelpLink`) ruft
 * hier an; die Hilfe-Seite (`HelpScreen`) holt das Ziel wieder ab.
 *
 * Warum ein gemerktes Ziel statt nur eines Ereignisses: die Hilfe-Seite ist beim
 * Antippen des Verweises noch gar nicht da (sie entsteht erst durch den
 * Bildschirm-Wechsel und lädt die Anleitung nachgelagert). Ein Ereignis allein
 * liefe deshalb ins Leere. Das gemerkte Ziel überbrückt diesen Moment; das
 * Ereignis bleibt für den Fall, dass die Hilfe-Seite schon offen ist.
 */

export interface HelpTarget {
  /** Datei der Anleitung, z.B. `"2 Mein Konto Bedienung.md"`. */
  file: string;
  /** Überschrift des Kapitels, wortgleich zur Anleitung. Fehlt sie, öffnet die Datei oben. */
  section?: string;
}

/** Name des Ereignisses — historisch gewachsen, bleibt für schon offene Hilfe-Seiten. */
export const HELP_TARGET_EVENT = "aregoland-open-bedienung";

let pending: HelpTarget | null = null;

/**
 * Merkt das Ziel und meldet es an. Der Aufrufer wechselt danach selbst auf die
 * Hilfe-Seite (`onOpenHelp`) — dieser Baustein kennt die Navigation nicht.
 */
export function requestHelpTarget(target: HelpTarget): void {
  pending = target;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<HelpTarget>(HELP_TARGET_EVENT, { detail: target }));
  }
}

/**
 * Liest das gemerkte Ziel, ohne es zu löschen. Für den Aufbau der Hilfe-Seite:
 * die entscheidet schon beim ersten Zeichnen, ob sie in der Anleitung startet,
 * und darf dabei nichts verbrauchen — React zeichnet einen Aufbau notfalls
 * zweimal, und beim zweiten Mal wäre das Ziel sonst weg.
 */
export function peekHelpTarget(): HelpTarget | null {
  return pending;
}

/**
 * Löscht das gemerkte Ziel. Wird abgeräumt, sobald die Hilfe-Seite steht — ein
 * liegengebliebenes Ziel darf nicht beim nächsten Öffnen der Hilfe erneut
 * losspringen.
 */
export function takeHelpTarget(): HelpTarget | null {
  const target = pending;
  pending = null;
  return target;
}

/**
 * 2941i — dasselbe gemerkte Ziel für die zwei Unterseiten, die von außen
 * angesprungen werden: der Notfall-Tab (Krisen-Suche, 2.3.5) und das
 * Support-Fenster (Toast einer neuen Antwort, 2.3.9).
 *
 * Vorher wechselte App.tsx auf die Hilfe und schoss das Ereignis 100 ms später
 * hinterher. Die Hilfe-Seite wird aber nachgeladen (`lazy`); war ihr Stück nach
 * 100 ms noch nicht da — kaltes Netz, langsames Gerät —, hörte niemand zu, und
 * wer „Hilfe holen" tippte, landete auf der Startseite der Hilfe statt bei den
 * Notrufnummern. Das gemerkte Ziel wartet, bis die Seite steht.
 */
export type HelpSubpage = "emergency" | "support";

let pendingSubpage: HelpSubpage | null = null;

/** Merkt die Unterseite. Der Aufrufer wechselt danach selbst auf die Hilfe. */
export function requestHelpSubpage(page: HelpSubpage): void {
  pendingSubpage = page;
}

/** Liest die gemerkte Unterseite, ohne sie zu löschen (Aufbau, siehe {@link peekHelpTarget}). */
export function peekHelpSubpage(): HelpSubpage | null {
  return pendingSubpage;
}

/** Löscht die gemerkte Unterseite — sobald die Hilfe-Seite sie übernommen hat. */
export function takeHelpSubpage(): HelpSubpage | null {
  const page = pendingSubpage;
  pendingSubpage = null;
  return page;
}
