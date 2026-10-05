/**
 * Welt — Mock-Inhalte der Altersstufe FSK 0.
 *
 * Je Altersstufe ein eigenes Modul (2946f): `world-content-source` holt dieses
 * Stück per `import()` erst, wenn die Welt-Obergrenze des Geräts (Konto-FSK inkl.
 * Verwalter-Hebel) FSK 0 erreicht. Darunter wird es nie geladen — ein
 * Inhalt über der Altersstufe liegt dann nicht einmal im Speicher. Nur der
 * Lader importiert diese Datei; ein statischer Import an anderer Stelle zöge
 * sie in ein gemeinsames Stück und höbe die Trennung auf.
 */

import type { WorldContentItem } from "./world-types";

export const WORLD_ITEMS_FSK0: WorldContentItem[] = [
  {
    id: "ard-zdf:maus-2026-05-25-0930",
    source: "ard-zdf",
    broadcaster: "wdr",
    showId: "maus",
    showName: "Die Sendung mit der Maus",
    title: "Die Maus — Wie kommt der Strom in die Steckdose?",
    description: "Lach- und Sachgeschichten.",
    durationSec: 30 * 60,
    publishedAt: "2026-05-25T09:30:00+02:00",
    category: "children",
    contentType: "video",
    // FSK 0: der einzige Eintrag ohne Altersstufe — damit der Verwalter-Modus
    // „begrenzt" (Obergrenze 0) etwas zeigt und nicht aussieht wie „aus".
    fsk: 0,
    keywords: ["kinder", "wissen"],
  },
];
