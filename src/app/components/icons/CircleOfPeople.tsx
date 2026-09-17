import { createLucideIcon } from "lucide-react";

/**
 * 609 (Schritt Y) — Eigenes Kachel-Symbol für den Kreis, nach Aras' Referenzbild:
 * drei Menschen (Kopf + Schultern) zusammenstehend, umschlossen von einem
 * Orbit-Ring mit drei kleinen Knoten-Punkten (oben-rechts, rechts, unten-links).
 * Bewusst KEINE Fremd-Grafik: als echtes Lucide-Icon über `createLucideIcon`
 * gezeichnet, damit Strichstärke, Farbe (currentColor → Theme/Palette) und
 * Render-Verhalten 1:1 zu den übrigen Kachel-Icons passen (0 App Module.md 0.1.2).
 * Klar unterscheidbar von der Menschen-Kachel (dort nur zwei Figuren, kein Ring).
 */
const CircleOfPeople = createLucideIcon("circle-of-people", [
  // Drei Köpfe (Mitte etwas höher/größer — vorderste Figur).
  ["circle", { cx: "7.8", cy: "10", r: "1.5", key: "head-l" }],
  ["circle", { cx: "12", cy: "9.1", r: "1.6", key: "head-c" }],
  ["circle", { cx: "16.2", cy: "10", r: "1.5", key: "head-r" }],
  // Drei Schulter-Bögen (Kopf + Schultern je Figur), nebeneinander.
  ["path", { d: "M6 15a1.9 2.2 0 0 1 3.8 0", key: "sh-l" }],
  ["path", { d: "M9.9 15a2.1 2.4 0 0 1 4.2 0", key: "sh-c" }],
  ["path", { d: "M14.2 15a1.9 2.2 0 0 1 3.8 0", key: "sh-r" }],
  // Orbit-Ring als drei Bögen mit Lücken an den Knoten.
  ["path", { d: "M16.47 2.83A10.2 10.2 0 0 1 22.19 11.47", key: "arc-tr" }],
  ["path", { d: "M21.64 15.32A10.2 10.2 0 0 1 7.85 21.32", key: "arc-br" }],
  ["path", { d: "M4.66 19.09A10.2 10.2 0 0 1 12.71 1.82", key: "arc-l" }],
  // Drei Knoten-Punkte auf dem Ring.
  ["circle", { cx: "14.64", cy: "2.15", r: "1.05", key: "node-t" }],
  ["circle", { cx: "22.1", cy: "13.4", r: "1.05", key: "node-r" }],
  ["circle", { cx: "6.15", cy: "20.35", r: "1.05", key: "node-bl" }],
]);

export default CircleOfPeople;
