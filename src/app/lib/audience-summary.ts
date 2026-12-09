/**
 * The words of building block 0.1.110 „Wer es sieht" (cover sheet 1827): the
 * name of a list and the summary under the row — „Alle Kontakte" · „Nur
 * Familie, Karin" · „Alle außer Freunde". Names of lists first, then single
 * contacts; a blocked contact is never named.
 */

import { isBlocked } from "@/app/auth/contacts";
import { resolveSenderDisplayName } from "@/app/lib/app-helpers";
import type { AbsenceAudience } from "@/app/lib/contact-absence";
import { categoryLabel, loadOwnTabs } from "@/app/lib/menschen-tabs";

type T = (key: string, opts?: Record<string, unknown>) => string;

/** A list is a Reiter of Menschen — the category's own word, else its id. */
/** 6084: an own tab by its label; a tab that does not exist on this device: null (see `categoryLabel`). */
export function audienceListLabel(id: string, t: T): string | null {
  return categoryLabel(id, loadOwnTabs(), t);
}

export function summarizeAudience(audience: AbsenceAudience, t: T): string {
  if (audience.mode === "all") return t("absence.audienceAll");
  const names = [
    ...audience.lists.map((l) => audienceListLabel(l, t)).filter((l): l is string => l !== null),
    ...audience.contacts.filter((id) => !isBlocked(id)).map((id) => resolveSenderDisplayName(id)),
  ];
  if (names.length === 0) return audience.mode === "only" ? t("absence.audienceNobody") : t("absence.audienceAll");
  return t(audience.mode === "only" ? "absence.audienceOnlyNames" : "absence.audienceExceptNames", { names: names.join(", ") });
}
