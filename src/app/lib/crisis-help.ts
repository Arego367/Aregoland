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
//
// 2941i: „Buchstabe" heißt hier jeder Buchstabe jeder Schrift (`\p{L}`, dazu
// die Zeichen-Zusätze `\p{M}` — ohne sie zerfielen Devanagari, Thai oder
// Arabisch mit Vokalzeichen in Bruchstücke). Vorher blieb nur `a-z0-9` stehen:
// eine griechische, kyrillische oder arabische Suche wurde zu einem leeren
// Text und konnte nie etwas auslösen, egal welche Begriffe die Listen trügen.
// NFC zuerst, damit ein zerlegtes „ü" (u + Trema) dieselbe Form hat wie das
// fertige.
export function normalizeCrisisQuery(raw: string): string {
  return raw
    .normalize("NFC")
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

// 4458i: Die Begriffslisten (deutsch und die übrigen 25 App-Sprachen) und die
// Regel, wie sie treffen, stehen im Kern (Karte 4, Teil `crisis`,
// `core/src/cards/people/crisis.rs`, Liste in `crisis_terms.rs` — schon in der
// Vergleichsform unten). Regeln für neue Einträge bleiben dieselben: ein Stamm
// nur, wenn er in keinem harmlosen Wort steckt, sonst als ganzes Wort; ein `|`
// am Ende einer Phrase heißt „nur als ganze Wörter". Diese Datei behält die
// Text-Aufbereitung (NFC, klein, Umlaute, Buchstaben-Klassen, Akzente) — den
// Textdienst der Plattform, wie `Intl` für Daten.
import { peopleAsk } from "@/app/lib/core/people-core";

// Vergleichsform: Akzente weg (`é`, Tonos, Haken, Ogonek …) und ein paar
// Sonderbuchstaben, die sich nicht zerlegen lassen, auf ihren Grundbuchstaben.
// NUR für den Vergleich — [normalizeCrisisQuery] bleibt wie es ist. Arabische
// Zeichen-Zusätze und Devanagari-Vokalzeichen liegen außerhalb des entfernten
// Bereichs und bleiben stehen.
function foldForMatch(normalized: string): string {
  return normalized
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .normalize("NFC")
    .replace(/ł/g, "l")
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
    .replace(/ħ/g, "h")
    .replace(/đ/g, "d")
    .replace(/ґ/g, "г")
    .replace(/і/g, "и")
    .replace(/є/g, "е")
    .replace(/ς/g, "σ");
}

/**
 * True, wenn die Suchanfrage eindeutig auf eine Krise (Suizid,
 * Selbstverletzung, sexuelle Gewalt) hindeutet — in jeder der 26 App-Sprachen,
 * unabhängig von der gerade eingestellten Oberfläche — und auf den Notfall-Tab
 * geleitet werden soll. Eng gehalten — im Zweifel false (keine Umleitung).
 */
export function isCrisisQuery(raw: string | null | undefined): boolean {
  return peopleAsk<boolean>("crisis", { q: "hit", text: JSON.stringify(raw ? foldForMatch(normalizeCrisisQuery(raw)) : null) });
}

/**
 * Öffnet von überall aus den Notfall-Tab mit den Hilfsangeboten. App.tsx hört
 * auf dieses Ereignis, wechselt auf den Hilfe-Screen und schaltet dort den
 * Notfall-Tab frei (gleiche Mechanik wie AccountLockedModal).
 */
export function openEmergencyHelp(): void {
  window.dispatchEvent(new CustomEvent("aregoland-open-emergency-help"));
}
