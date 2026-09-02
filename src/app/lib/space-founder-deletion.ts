/**
 * Aregoland — Übergabe-Stand auffrischen (Deckblatt 1273 Schritt V)
 *
 * EINE Regel, an EINER Stelle: wann darf ein bekannter Erben-Übergabe-Stand
 * lokal weggeräumt werden?
 *
 * DER BEFUND. Die Auffrischung beim Wiederverbinden löschte `founderDeletion`,
 * sobald die Server-Antwort für ein Haus keinen Eintrag trug. Diese Abwesenheit
 * hatte aber DREI Bedeutungen, und alle fielen auf denselben leeren Wert:
 *
 *   1. „nichts in Übergabe"  — echte Aussage, Löschen richtig;
 *   2. „übersprungen"        — der Server belegt die Zugehörigkeit des
 *                              Aufrufers nicht (`provenSpaceInsider`, seit 1273
 *                              Schritt D) und sagt über dieses Haus gar nichts;
 *   3. „konnte nicht fragen" — Netz weg, HTTP-Fehler, kaputte Antwort.
 *
 * Die Folge war nicht ein fehlender Hinweis: der ganze Erben-Block der
 * Oberfläche hängt an `founderDeletion`, und `space_heir_advanced` kann den
 * Stand nur fortschreiben, nicht neu anlegen. Einmal weg heißt: der Erbe sieht
 * sein Angebot nie, die 60-Tage-Frist läuft weiter, danach ist das Haus gelöscht.
 *
 * Die Regel lautet darum: weggeräumt wird nur, was der Server AUSDRÜCKLICH als
 * beantwortet nennt und trotzdem nicht als Übergabe führt. Eine Abwesenheit ist
 * keine Entwarnung (S10: keine Antwort ist ein Nein; P16: im Zweifel bleibt der
 * sichere Zustand stehen, nicht der freiere).
 *
 * WARUM EIGENES MODUL: die Regel steckte als Fließtext im
 * `use-inbox-listener`-Hook, mitten in einem Reconnect-Zweig, den man nur mit
 * einer laufenden Leitung erreicht — prüfen ließ sie sich nur, indem man die
 * Zeilen aus der Datei herausschnitt. So ist sie ein benanntes Ding mit einem
 * eigenen Lauf, und der nächste Umbau am Hook kann sie nicht versehentlich
 * mitnehmen.
 */

/** Wire-Form eines Übergabe-Eintrags, wie der Server ihn liefert. */
export interface FounderDeletionWire {
  old_founder_id: string;
  founder_deleted_at: string;
  grace_ends_at: string;
  current_heir_index?: number;
  current_heir_window_ends_at: string;
  reason?: string;
}

/** Lokale Form am Haus-Datensatz. */
export interface FounderDeletionLocal {
  oldFounderId: string;
  founderDeletedAt: string;
  graceEndsAt: string;
  currentHeirIndex: number;
  currentHeirWindowEndsAt: string;
  reason?: string;
}

/** Was die Abfrage geliefert hat — `null`, wenn sie NICHT beantwortet wurde. */
export interface FounderDeletionAnswer {
  deletions: Record<string, FounderDeletionWire>;
  /**
   * Kennungen, über die diese Antwort wirklich eine Aussage ist. `null` = der
   * Server hat das Feld nicht geschickt (Stand vor 1273): dann ist nichts belegt
   * beantwortet, und es wird nichts weggeräumt.
   */
  answered: Set<string> | null;
}

export function toLocalFounderDeletion(fd: FounderDeletionWire): FounderDeletionLocal {
  return {
    oldFounderId: fd.old_founder_id,
    founderDeletedAt: fd.founder_deleted_at,
    graceEndsAt: fd.grace_ends_at,
    currentHeirIndex: fd.current_heir_index ?? 0,
    currentHeirWindowEndsAt: fd.current_heir_window_ends_at,
    reason: fd.reason ?? 'unpaid',
  };
}

/**
 * ── 1273 Schritt X: Der Fortschritts-Ruf darf den Stand auch ANLEGEN ────────
 *
 * `space_heir_advanced` konnte den Übergabe-Stand bisher nur fortschreiben:
 * `if (idx >= 0 && existing[idx]?.founderDeletion)`. Wer beim EINMALIGEN
 * `space_founder_deleted` offline war, wer erst danach dazukam oder wessen Stand
 * einmal weggeräumt wurde, hatte damit nur noch die Nachhol-Abfrage — und die
 * antwortet nur einem nachgewiesenen Zugehörigen. Hat der Gründer die
 * Anwesenheits-Liste seines Hauses nie publiziert, kann sie niemand mehr
 * nachreichen (den Schlüssel dafür hatte nur der gelöschte Gründer): dann wird
 * kein Mitglied je wieder zugehörig, der Erbe sieht sein Angebot nie, und nach
 * 60 Tagen löscht der Takt das Haus.
 *
 * Der Fortschritts-Ruf feuert dagegen von selbst und trägt seit 1273 alle
 * Felder, die zum Anlegen nötig sind.
 *
 * WIE OFT, gemessen und nicht geschätzt: **genau vier Mal** über die ganze
 * 60-Tage-Frist, an den Tagen 14, 28, 42 und 56. Er hängt nämlich nicht an einem
 * Takt, sondern am ABLAUF eines Erben-Fensters (14 Tage je Erbe); am Tag 60 baut
 * der Takt das Haus ab, statt noch einmal auszurufen. Ein Ablehnen löst
 * zusätzlich einen aus und verschiebt die Reihe.
 *
 * Das ist ein echter Gewinn gegenüber EINEM Augenblick — aber es ist nicht
 * „wer in 60 Tagen einmal online ist". Wer alle vier Momente verpasst, hat
 * weiterhin keinen Stand, und für den bleibt die Lücke offen. Wer das hier
 * ausbaut oder verspricht, muss diese Zahl mit ausbauen (**S7**: ein
 * Versprechen ohne Deckung ist Werbung). Gemessen in
 * `signaling-server/uebergabe-fortschritt-ruf.smoke.mjs`, der die ganze Frist
 * durchläuft und die vier Tage festnagelt.
 *
 * WARUM NICHT EINFACH DEN ERSTEN RUF WIEDERHOLEN: der Einmal-Ruf gehört zu dem
 * EINEN Augenblick, in dem das Konto fällt; ihn zu wiederholen hieße, denselben
 * Augenblick mehrfach zu behaupten. Dieser Weg sendet NICHTS Neues; er hört nur
 * auf, wegzuwerfen, was das Gerät ohnehin schon bekommt.
 *
 * ── 1521: DER RUNDRUF IST VERENGT WORDEN, UND DAS ÄNDERT DEN GRUND HIER ─────
 *
 * An dieser Stelle stand die Warnung „wer den Rundruf verengt, kappt den letzten
 * Zustellweg" — er ging an JEDEN offenen Socket, also auch an ein Mitglied, das
 * der Server nicht als zugehörig erkennt. Genau das war ein Befund (**R6**,
 * **P9**): Haus-Kennung und die Kennung des weggefallenen Gründers gingen an
 * jeden, der gerade online war. Seit 1521 gehen die vier Erben-Meldungen nur
 * noch an nachgewiesene Zugehörige — an dieselbe Menge wie die Nachhol-Abfrage.
 *
 * Einen ERSATZ dafür gibt es nicht, und er wurde auch nicht erfunden: für ein
 * Haus, dessen Gründer die Anwesenheits-Liste nie publiziert hat, erkennt der
 * Server niemanden als zugehörig, und dann erreicht die Übergabe niemanden mehr.
 * Der Rest-Verlust ist gemessen und liegt bei Aras (1521); die Reihenfolge
 * entscheidet **G1** — Recht schlägt Produkt.
 *
 * DIESER WEG BLEIBT TROTZDEM TRAGEND, nur für einen engeren Fall: die
 * Nachhol-Abfrage läuft ausschließlich beim Anmelden. Ein Zugehöriger, der den
 * Einmal-Ruf verpasst hat und seither durchgehend verbunden ist, bekommt seinen
 * Stand einzig hierüber. Ohne die vollständigen Felder legt er nichts an
 * (fail-closed, unten) und sieht sein Angebot nie.
 *
 * Liefert den anzuwendenden Stand oder `null`, wenn nichts zu tun ist.
 */
export function founderDeletionFromAdvance(
  vorher: FounderDeletionLocal | null | undefined,
  ruf: {
    old_founder_id?: string;
    founder_deleted_at?: string;
    grace_ends_at?: string;
    current_heir_index?: number;
    current_heir_window_ends_at?: string;
  },
): FounderDeletionLocal | null {
  if (vorher) {
    // Fortschreiben wie bisher: die unveränderlichen Felder bleiben die des
    // ersten Rufs. Ein Absender kann über diesen Weg also weder den alten
    // Gründer noch den Löschzeitpunkt eines bekannten Standes umschreiben.
    const neu: FounderDeletionLocal = {
      ...vorher,
      currentHeirIndex: ruf.current_heir_index ?? vorher.currentHeirIndex,
      currentHeirWindowEndsAt: ruf.current_heir_window_ends_at ?? vorher.currentHeirWindowEndsAt,
      graceEndsAt: ruf.grace_ends_at ?? vorher.graceEndsAt,
    };
    return founderDeletionUnveraendert(vorher, neu) ? null : neu;
  }
  // Neu anlegen — nur mit VOLLSTÄNDIGEN Angaben. Ein Alt-Server ohne
  // `founder_deleted_at` schreibt hier nichts halbes hin, sondern gar nichts;
  // dann bleibt es beim bisherigen Verhalten (P16: lieber kein Stand als ein
  // erfundener). `reason` fehlt diesem Weg absichtlich: ihn zusätzlich zu senden
  // wäre eine neue Angabe über einen Menschen an jeden offenen Socket, und
  // gelesen wird er nirgends.
  if (!ruf.old_founder_id || !ruf.founder_deleted_at || !ruf.grace_ends_at
      || !ruf.current_heir_window_ends_at) return null;
  return {
    oldFounderId: ruf.old_founder_id,
    founderDeletedAt: ruf.founder_deleted_at,
    graceEndsAt: ruf.grace_ends_at,
    currentHeirIndex: ruf.current_heir_index ?? 0,
    currentHeirWindowEndsAt: ruf.current_heir_window_ends_at,
  };
}

/**
 * Bringt dieser Stand nichts Neues?
 *
 * Verglichen werden genau die drei Felder, die sich WÄHREND einer Übergabe
 * bewegen: der Erben-Index, das Fenster des aktuellen Erben und die 60-Tage-
 * Frist. `oldFounderId`, `founderDeletedAt` und `reason` stehen mit dem ersten
 * Ruf fest und ändern sich nicht mehr — sie mitzuvergleichen brächte nichts und
 * würde bei einem Alt-Server, der ein Feld weglässt, grundlos neu schreiben.
 *
 * Zwei Aufrufer, EINE Regel: die Auffrischung unten und der (seit 1273 Schritt X
 * WIEDERHOLTE) Übergabe-Ruf im `use-inbox-listener`. Der Ruf kommt stündlich,
 * solange die Übergabe läuft; ohne diesen Vergleich schriebe er jedes Mal
 * denselben Stand in den Speicher, stieße die Oberfläche neu an und meldete dem
 * Menschen dieselbe Nachricht noch einmal (P13: nichts bewegt sich ohne Zweck).
 */
export function founderDeletionUnveraendert(
  a: FounderDeletionLocal | null | undefined,
  b: FounderDeletionLocal,
): boolean {
  if (!a) return false;
  return a.currentHeirIndex === b.currentHeirIndex
    && a.currentHeirWindowEndsAt === b.currentHeirWindowEndsAt
    && a.graceEndsAt === b.graceEndsAt;
}

/**
 * Wendet eine Übergabe-Antwort auf die lokale Haus-Liste an — an Ort und Stelle,
 * wie der Aufrufer es braucht (er liest denselben rohen Speicher-Stand).
 *
 * `antwort === null` (Frage nicht beantwortet) → gar nichts anfassen.
 *
 * Liefert `true`, wenn sich etwas geändert hat und geschrieben werden muss.
 */
export function applyFounderDeletionAnswer(
  spaces: { id?: string; founderDeletion?: FounderDeletionLocal }[],
  antwort: FounderDeletionAnswer | null,
): boolean {
  if (!antwort) return false;
  let dirty = false;
  for (const s of spaces) {
    if (!s || typeof s.id !== 'string') continue;
    const fd = antwort.deletions[s.id];
    if (fd) {
      const neu = toLocalFounderDeletion(fd);
      const cur = s.founderDeletion;
      if (!founderDeletionUnveraendert(cur, neu)) {
        s.founderDeletion = neu;
        dirty = true;
      }
      continue;
    }
    // Kein Eintrag — löschen NUR, wenn der Server dieses Haus ausdrücklich
    // beantwortet hat. Sonst bleibt der bekannte Stand stehen.
    if (s.founderDeletion && antwort.answered?.has(s.id)) {
      delete s.founderDeletion;
      dirty = true;
    }
  }
  return dirty;
}
