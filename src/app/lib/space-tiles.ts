/**
 * Die Kachel-Reihenfolge je Haus (Haus-Startseite).
 *
 * Eigene Datei, damit die Antwort auf „reist das?" nicht mitten in einer
 * Bildschirm-Komponente steht (1685).
 */
import { localKeyFamily } from "@/app/lib/local-store";

export const spaceTilesKey = localKeyFamily("aregoland_space_tiles_", {
  stays: "unserved",
  why: "Die Kachel-Reihenfolge je Haus ist eine persönliche Anordnung, reist aber weder im Haus-Abgleich noch in einem Topf.",
});
