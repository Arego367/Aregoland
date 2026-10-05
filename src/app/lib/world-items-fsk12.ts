/**
 * Welt — Mock-Inhalte der Altersstufe FSK 12.
 *
 * Je Altersstufe ein eigenes Modul (2946f): `world-content-source` holt dieses
 * Stück per `import()` erst, wenn die Welt-Obergrenze des Geräts (Konto-FSK inkl.
 * Verwalter-Hebel) FSK 12 erreicht. Darunter wird es nie geladen — ein
 * Inhalt über der Altersstufe liegt dann nicht einmal im Speicher. Nur der
 * Lader importiert diese Datei; ein statischer Import an anderer Stelle zöge
 * sie in ein gemeinsames Stück und höbe die Trennung auf.
 */

import type { WorldContentItem } from "./world-types";

export const WORLD_ITEMS_FSK12: WorldContentItem[] = [
  {
    id: "ard-zdf:tagesschau-2026-05-25-2000",
    source: "ard-zdf",
    broadcaster: "das-erste",
    showId: "tagesschau",
    showName: "Tagesschau",
    title: "Tagesschau 20:00 Uhr",
    description: "Die wichtigsten Nachrichten des Tages.",
    durationSec: 15 * 60,
    publishedAt: "2026-05-25T20:00:00+02:00",
    category: "news",
    contentType: "video",
    fsk: 12,
    keywords: ["nachrichten", "deutschland", "ard"],
  },
  {
    id: "ard-zdf:heute-2026-05-25-1900",
    source: "ard-zdf",
    broadcaster: "zdf",
    showId: "heute",
    showName: "heute",
    title: "heute 19:00 Uhr",
    description: "ZDF-Hauptnachrichten.",
    durationSec: 20 * 60,
    publishedAt: "2026-05-25T19:00:00+02:00",
    category: "news",
    contentType: "video",
    fsk: 12,
    keywords: ["nachrichten", "deutschland", "zdf"],
  },
  {
    id: "ard-zdf:markus-lanz-2026-05-22",
    source: "ard-zdf",
    broadcaster: "zdf",
    showId: "markus-lanz",
    showName: "Markus Lanz",
    title: "Markus Lanz — Talk vom 22.05.",
    description: "Diskussion zu aktuellen politischen Themen.",
    durationSec: 75 * 60,
    publishedAt: "2026-05-22T23:15:00+02:00",
    category: "politics",
    contentType: "video",
    fsk: 12,
    keywords: ["talk", "politik"],
  },
  {
    id: "ard-zdf:tatort-2026-05-24",
    source: "ard-zdf",
    broadcaster: "das-erste",
    showId: "tatort",
    showName: "Tatort",
    title: "Tatort — Münster: Letzte Spur",
    description: "Krimi-Folge mit Boerne und Thiel.",
    durationSec: 90 * 60,
    publishedAt: "2026-05-24T20:15:00+02:00",
    category: "series",
    contentType: "video",
    fsk: 12,
    keywords: ["krimi", "münster"],
  },
  {
    id: "ard-zdf:kulturzeit-2026-05-25",
    source: "ard-zdf",
    broadcaster: "3sat",
    showId: "kulturzeit",
    showName: "Kulturzeit",
    title: "Kulturzeit",
    description: "Kultur-Magazin mit Reportagen aus Film, Buch und Theater.",
    durationSec: 40 * 60,
    publishedAt: "2026-05-25T19:20:00+02:00",
    category: "culture",
    contentType: "video",
    fsk: 12,
    keywords: ["kultur", "magazin"],
  },
];
