/**
 * Parts of a manual chapter that explain a feature above the chapter's own
 * level (2941ag). The chapter is gated by `mayReadBedienung`; a part listed
 * here is cut out of its chapter by `scripts/gen-bedienung-index.ts`, written
 * as a module of its own and loaded only when `hasFskFor(feature)` holds — the
 * same "not even loaded" rule as for whole chapters (Aras 2943s).
 *
 * No imports on purpose: the generator reads this file at build time, outside
 * the app's module graph.
 *
 * `start` names the place in `public/bedienung/<file>`:
 *   heading   — a heading line, exactly; the part runs to the next heading of
 *               the same or a higher level.
 *   paragraph — the start of a line; the part runs to the next blank line.
 *   line      — the start of a line; the part is that one line.
 *   rest      — the start of a line; the part runs to the next heading of any
 *               level (the rest of the section).
 * A `start` that is not found leaves the text in the chapter and is reported
 * by the generator and by tests/help-link.smoke.mjs — the text lives in the
 * CEO's `Doku/Bedienung/`, so a renamed heading must not halt every build.
 */
export type BedienungSectionKind = "heading" | "paragraph" | "line" | "rest";

export interface BedienungSection {
  file: string;
  kind: BedienungSectionKind;
  start: string;
  feature: string;
}

export const BEDIENUNG_SECTIONS: BedienungSection[] = [
  // Swapping the AL-ID is 12; choosing one with a voucher is open to every
  // level (ProfileScreen 1042b), so only the swap-only paragraph goes.
  { file: "2 Mein Konto Bedienung.md", kind: "paragraph", start: "**Nach einem Tausch gilt die alte ID nicht mehr.**", feature: "account:al-id-change" },
  // The switch that keeps the lock shut until the unlock secret is typed: 18.
  { file: "2 Mein Konto Bedienung.md", kind: "paragraph", start: "**„Nur mit dem Entsperr-Geheimnis wieder öffnen", feature: "security:lock-escalation" },
  { file: "2 Mein Konto Bedienung.md", kind: "heading", start: "### Mehrere Profile verwenden", feature: "account:identity-create" },
  { file: "6 Haus Bedienung.md", kind: "line", start: "* **Haus erstellen** —", feature: "space:create" },
  { file: "6 Haus Bedienung.md", kind: "rest", start: "**Voraussetzung fürs Erstellen:", feature: "space:create" },
];
