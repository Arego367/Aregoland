/**
 * Welt — Mock-Inhalte der Altersstufe FSK 6.
 *
 * Je Altersstufe ein eigenes Modul (2946f): `world-content-source` holt dieses
 * Stück per `import()` erst, wenn die Welt-Obergrenze des Geräts (Konto-FSK inkl.
 * Verwalter-Hebel) FSK 6 erreicht. Darunter wird es nie geladen — ein
 * Inhalt über der Altersstufe liegt dann nicht einmal im Speicher. Nur der
 * Lader importiert diese Datei; ein statischer Import an anderer Stelle zöge
 * sie in ein gemeinsames Stück und höbe die Trennung auf.
 */

import type { WorldContentItem } from "./world-types";

export const WORLD_ITEMS_FSK6: WorldContentItem[] = [
  {
    id: "ard-zdf:logo-2026-05-25-1950",
    source: "ard-zdf",
    broadcaster: "kika",
    showId: "logo",
    showName: "logo!",
    title: "logo! Nachrichten für Kinder",
    description: "Die Welt erklärt für Kinder.",
    durationSec: 10 * 60,
    publishedAt: "2026-05-25T19:50:00+02:00",
    category: "children",
    contentType: "video",
    fsk: 6,
    keywords: ["kinder", "nachrichten"],
  },
  {
    id: "ard-zdf:terra-x-2026-05-18",
    source: "ard-zdf",
    broadcaster: "zdf",
    showId: "terra-x",
    showName: "Terra X",
    title: "Terra X — Wunder der Tiefsee",
    description: "Dokumentation über die unentdeckten Welten der Ozeane.",
    durationSec: 45 * 60,
    publishedAt: "2026-05-18T19:30:00+02:00",
    category: "documentary",
    contentType: "video",
    fsk: 6,
    keywords: ["doku", "natur", "tiefsee"],
  },
];
