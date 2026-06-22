// Krisen-Erkennung in Suchfeldern (Aufgabe 555e, DSA-Audit 552j).
// EU-Leitlinie 6.5.1.10/11: Tippt ein Kind eine Suchanfrage mit eindeutigen
// Krisen-Begriffen (Suizid, Selbstverletzung, sexuelle Gewalt/Missbrauch),
// leiten die Suchfelder AKTIV auf den Notfall-Tab (EmergencyContactsTab) mit
// Hilfsangeboten — statt Treffer zu zeigen. Bewusst ENGE, eindeutige Begriffe,
// damit harmlose Suchen NICHT fälschlich umgeleitet werden: das ist Hilfe-
// Angebot, keine breite Inhalts-Zensur. Greift für alle Konten (schadet keinem,
// hilft jedem) — kein FSK-/Verwalter-Gating.

// Normalisiert die Eingabe: klein, Umlaute zu ae/oe/ue/ss aufgelöst (fängt
// gängige Schreibvarianten), alles Nicht-Buchstaben zu einzelnen Leerzeichen.
// Die Begriffslisten unten stehen schon in dieser normalisierten Form.
function normalize(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Eindeutige Wortstämme/Phrasen — sicher als Teilstring, weil sie in keinem
// harmlosen Wort stecken. „vergewaltig" deckt -ung/-t/-te/-en ab.
const CRISIS_SUBSTRINGS: readonly string[] = [
  "suizid", // suizid, suizidgedanken, suizidal
  "selbstmord",
  "selbsttoetung",
  "selbst toeten",
  "sich toeten",
  "mich toeten",
  "freitod",
  "selbstverletzung",
  "mich umbringen",
  "uns umbringen",
  "selbst umbringen",
  "nicht mehr leben",
  "leben beenden",
  "vergewaltig",
  "kindesmissbrauch",
  "sexueller missbrauch",
  "sexuellen missbrauch",
  "sexuelle gewalt",
  "sexueller gewalt",
  "sexuell missbraucht",
];

// Mehrdeutige Einzelwörter — nur als ganzes Token gewertet (also wenn der
// Nutzer GENAU dieses Wort sucht), damit z.B. „Drogenmissbrauch" oder
// „Vertrauen missbraucht" nicht falsch auslösen.
const CRISIS_TOKENS: ReadonlySet<string> = new Set([
  "umbringen",
  "ritzen",
  "missbrauch",
  "missbraucht",
  "toeten",
]);

/**
 * True, wenn die Suchanfrage eindeutig auf eine Krise (Suizid,
 * Selbstverletzung, sexuelle Gewalt) hindeutet und auf den Notfall-Tab
 * geleitet werden soll. Eng gehalten — im Zweifel false (keine Umleitung).
 */
export function isCrisisQuery(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const text = normalize(raw);
  if (!text) return false;
  if (CRISIS_SUBSTRINGS.some((term) => text.includes(term))) return true;
  return text.split(" ").some((token) => CRISIS_TOKENS.has(token));
}

/**
 * Öffnet von überall aus den Notfall-Tab mit den Hilfsangeboten. App.tsx hört
 * auf dieses Ereignis, wechselt auf den Hilfe-Screen und schaltet dort den
 * Notfall-Tab frei (gleiche Mechanik wie IntrusionAlertBanner/AccountLocked).
 */
export function openEmergencyHelp(): void {
  window.dispatchEvent(new CustomEvent("aregoland-open-emergency-help"));
}
