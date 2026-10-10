/**
 * Aregoland — Entwürfe angefangener Texte (Support #91).
 *
 * Was der Nutzer tippt und noch nicht abgeschickt hat, überlebt hier den
 * Neuaufbau der Oberfläche. Android räumt eine App im Hintergrund jederzeit ab
 * und baut die WebView beim Zurückkommen neu auf — ein Anruf mitten im Tippen
 * hat bis dahin den halb geschriebenen Text gekostet. Genauso greift es beim
 * versehentlichen Zurück-Tippen, beim Schließen eines Dialogs und bei jedem
 * Unmount der Eingabe-Komponente.
 *
 * **Streng lokal.** Entwürfe liegen im `localStorage` dieses Geräts und gehen
 * NIRGENDWO hin: nicht an den Server (eiserne Regel „Der Server speichert
 * NICHTS"), nicht P2P an andere Geräte, nicht in die Wolken-Sicherung (deren
 * Schlüssel-Liste in `cloud-backup-engine.ts` ist eine Positiv-Liste und kennt
 * das Präfix hier nicht). Ein Entwurf ist Kladde, kein Inhalt — er wandert
 * nicht mit.
 *
 * Lebenszyklus: geschrieben beim Tippen, gelöscht sobald der Text abgeschickt
 * oder bewusst verworfen wurde (beides ist „Feld wird leer" → {@link writeDraft}
 * mit leerem Wert löscht). Was liegen bleibt, weil die Stelle nie wieder
 * besucht wurde, räumt {@link pruneDrafts} nach {@link DRAFT_MAX_AGE_MS} weg.
 */

import { writeLocal, readLocal, dropLocal, listLocalKeys, localKeyFamily, type LocalKey } from "@/app/lib/local-store";
const PREFIX = "aregoland_draft:";

/**
 * So lange darf ein unberührter Entwurf liegen bleiben. Großzügig: ein Entwurf
 * im Feld stört nie, ein verlorener ärgert. Er verschwindet ohnehin in dem
 * Moment, in dem der Text abgeschickt oder geleert wird — die Frist greift nur
 * für Stellen, die der Nutzer nie wieder aufgemacht hat.
 */
export const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

interface StoredDraft {
  /** Der getippte Text. */
  v: string;
  /** Zeitpunkt der letzten Änderung — Basis fürs Aufräumen. */
  at: number;
}

const draftKey = localKeyFamily(PREFIX, {
  stays: "device",
  why: "Kladde eines angefangenen Texts auf diesem Gerät, ausdrücklich kein Inhalt.",
});

function storageKey(key: string): LocalKey {
  return draftKey(key);
}

/**
 * Entwurf zu einem Schlüssel lesen. Leerer String, wenn keiner da ist — der
 * Aufrufer kann das Ergebnis direkt als Feld-Inhalt nehmen.
 *
 * Gelesen und entfernt wird über das Nachhol-Brett (`readLocal`/`dropLocal`):
 * bei vollem Speicher liegt der Entwurf nur dort. Ein am Brett vorbei geleerter
 * Entwurf käme sonst zurück, sobald wieder Platz ist — abgeschickter Text stünde
 * erneut im Feld.
 */
export function readDraft(key: string): string {
  try {
    const raw = readLocal(storageKey(key));
    if (!raw) return "";
    const parsed = JSON.parse(raw) as Partial<StoredDraft>;
    return typeof parsed?.v === "string" ? parsed.v : "";
  } catch {
    // Kaputter Eintrag oder Speicher gesperrt → wie „kein Entwurf" behandeln.
    return "";
  }
}

/**
 * Entwurf schreiben. Ein leerer Wert LÖSCHT den Eintrag — abgeschickt und
 * bewusst verworfen sehen für uns gleich aus („das Feld ist leer"), und beides
 * soll den Entwurf loswerden. Dadurch muss keine Aufrufstelle ans Aufräumen
 * denken.
 */
export function writeDraft(key: string, value: string): void {
  try {
    if (!value) {
      dropLocal(storageKey(key));
      return;
    }
    const entry: StoredDraft = { v: value, at: Date.now() };
    writeLocal(storageKey(key), JSON.stringify(entry));
  } catch {
    // Speicher voll oder gesperrt: der Entwurf ist ein Komfort, kein Inhalt —
    // lieber still verlieren als die Eingabe blockieren.
  }
}

/** Entwurf gezielt entfernen (gleichbedeutend mit `writeDraft(key, "")`). */
export function clearDraft(key: string): void {
  writeDraft(key, "");
}

/**
 * Liegengebliebene Entwürfe wegräumen — einmal beim App-Start.
 *
 * Betrifft nur Stellen, die nie wieder aufgemacht wurden: alles, was der
 * Nutzer abschickt oder leert, ist längst weg. Ohne das Aufräumen sammelt ein
 * lange genutztes Gerät Kladde-Reste, die niemand je wieder sieht.
 */
export function pruneDrafts(now: number = Date.now()): void {
  try {
    const stale: string[] = [];
    for (const key of listLocalKeys(PREFIX)) {
      let at = 0;
      try {
        const parsed = JSON.parse(readLocal(key) ?? "{}") as Partial<StoredDraft>;
        at = typeof parsed?.at === "number" ? parsed.at : 0;
      } catch {
        // Unlesbar → wie uralt behandeln und mit wegräumen.
      }
      // `at` in der Zukunft (Uhr zurückgestellt) zählt als frisch, nicht als alt.
      if (now - at > DRAFT_MAX_AGE_MS) stale.push(key);
    }
    for (const key of stale) dropLocal(key);
  } catch {
    // Best-effort; liegengebliebene Reste sind kein Fehlerfall.
  }
}
