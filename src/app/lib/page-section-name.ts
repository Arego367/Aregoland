/**
 * The name of a section of a house's public page, as the app shows it in a
 * report (6785di): the founder's „Meldungen", the report window and the kept
 * copy. A report carries the section's id — a German word — and the name it
 * had on the page: the heading the house wrote, or our own word in its stored
 * German form. Our own words the app says in its language; a house's heading
 * stays as written. Native: `ui/house/PageSection.kt`.
 */
import type { TFunction } from "@/i18n/lookup";

/** Sections named by us, whatever a report says. */
const OURS: ReadonlySet<string> = new Set(["schreiben", "links", "kontakt", "news", "termine", "dateien", "recht"]);
/** Sections a house may head itself, with the stored name of one it did not (PublicSpace.tsx `gespeichert`). */
const HEADED: Readonly<Record<string, string>> = { willkommen: "Willkommen", angebot: "Was wir machen", beitreten: "" };

export function pageSectionName(target: { id: string | null; title: string | null }, t: TFunction): string {
  const id = target.id ?? "";
  const ours = OURS.has(id) || (Object.hasOwn(HEADED, id) && (!target.title || target.title === HEADED[id]));
  return ours ? t(`spaces.siteName_${id}`) : target.title || id;
}
