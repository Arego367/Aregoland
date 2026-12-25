/**
 * Profil-Sichtbarkeit je Datenfeld (Menschen-Einstellungen, 367a): welche
 * Kontakt-Kategorien persönliche Angaben, Adresse, Kontaktdaten und Soziales
 * sehen.
 *
 * **Die Wahl reist zwischen den eigenen Geräten (1685).** Sie lag bis dahin in
 * der Einstellungs-Seite selbst und je Gerät: wer auf dem Handy seine Adresse
 * auf „niemand" stellte, fand am Tablet den alten Stand. Der Topf
 * `setting_privacy_visibility` steht in `settings-sync.ts`.
 *
 * 4458i: die Regeln stehen im Kern (Karte 4, Teil `visibility`,
 * `core/src/cards/people/visibility.rs`, Startmodul): die Voreinstellung, das
 * Lesen, das Zusammenführen beim ersten Abgleich, das Übernehmen eines
 * fremden Werts, wer welches Feld sieht. Hier bleiben die Schlüssel, die
 * Listen der Felder (the core holds the same: change both together) und das Ereignis.
 */
import { localKey } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";

export const PRIVACY_VISIBILITY_KEY = localKey("aregoland_privacy_visibility", { travels: "pot", pot: "setting_privacy_visibility" });

/** Die Sichtbarkeit hat sich geändert (lokal oder von einem eigenen Gerät). */
export const PRIVACY_VISIBILITY_CHANGED_EVENT = "aregoland-privacy-visibility-changed";

/** Änderungs-Stempel; zeigt zugleich, ob dieses Gerät schon abgeglichen hat. */
export const PRIVACY_VISIBILITY_SYNC_AT_KEY = localKey("aregoland_app_setting_at_privacy_visibility", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

export type VisLevel = "all" | "custom" | "none";

export interface PrivacyVisibility {
  personal: VisLevel; address: VisLevel; contact: VisLevel; social: VisLevel;
  personalCats?: string[]; addressCats?: string[]; contactCats?: string[]; socialCats?: string[];
}

const FIELDS = ["personal", "address", "contact", "social"] as const;
type Field = (typeof FIELDS)[number];
// (the rank none < custom < all and the defaults are the core's)

// 4936q (Aras 4936e „Profil Sichtbarkeit mach es als Standard eingeschaltet
// alle auf Kontakte"): every field defaults to „Alle Kontakte" — in the core.
// „personal", „contact" and „address" leave the device (`buildMyProfileShare`).

/**
 * 4988 (Aras Q867 „Zeilen verschwinden"): the fields whose choice can act —
 * the ones that ever leave the device to a contact. „personal" travels, and
 * since 6053 (Aras Q1472) „contact" (first phone, first e-mail) and „address"
 * (first address) too (`buildMyProfileShare`); the settings page renders a
 * visibility row only for these. The moment social links start being sent,
 * the field goes in here and its row comes back. Stored choices of the others
 * stay untouched.
 */
export const VISIBILITY_FIELDS_SENT: readonly Field[] = ["personal", "address", "contact"];

function loaded(): { vis: PrivacyVisibility; setting: PrivacyVisibility | null } {
  return JSON.parse(peopleAsk<string>("visibility", { q: "load" })) as { vis: PrivacyVisibility; setting: PrivacyVisibility | null };
}

export function loadPrivacyVisibility(): PrivacyVisibility {
  return loaded().vis;
}

/** Der Stand, wie er hier liegt — `null`: auf diesem Gerät nie gesetzt. */
export function readPrivacyVisibilitySetting(): PrivacyVisibility | null {
  return loaded().setting;
}

function changed(): void {
  try { window.dispatchEvent(new Event(PRIVACY_VISIBILITY_CHANGED_EVENT)); } catch { /* SSR */ }
}

export function savePrivacyVisibility(next: PrivacyVisibility): boolean {
  const ok = peopleAct<{ ok: boolean }>("visibility", { op: "save", next: JSON.stringify(next) }).ok;
  changed();
  return ok;
}

/**
 * Zusammenführen beim ERSTEN Abgleich: je Feld gewinnt die engere Stufe, und
 * stehen beide auf „eigene Liste", sieht nur, wer auf BEIDEN Listen steht (im Kern).
 */
export function mergePrivacyVisibility(a: PrivacyVisibility, b: PrivacyVisibility): PrivacyVisibility {
  return JSON.parse(peopleAsk<string>("visibility", { q: "merge", a: JSON.stringify(a), b: JSON.stringify(b) })) as PrivacyVisibility;
}

/** Empfangsseite des Topfes — beim ersten Abgleich schützend zusammengeführt (im Kern). */
export function internalApplyPrivacyVisibility(value: unknown): void {
  if (peopleAct<{ changed: boolean }>("visibility", { op: "apply", value: JSON.stringify(value === undefined ? null : value) ?? "null" }).changed) changed();
}

// ── Durchsetzung je Empfänger (2943, Audit K MED 2) ──────────────────────────
//
// Bis hier las niemand die Wahl außer der Einstellungs-Seite: das geteilte
// Profil ging mit Name, Bild, Status und AL-ID an JEDEN Kontakt, auch an
// blockierte. Jetzt entscheidet {@link isFieldVisibleTo} je Empfänger, und
// jeder Weg, der eigene Angaben an einen Kontakt trägt, fragt hier.

/** Die vier Feld-Gruppen der Einstellung. */
export type ProfileVisField = Field;
export const PROFILE_VIS_FIELDS: readonly ProfileVisField[] = FIELDS;

/**
 * Kategorien, die ein Kontakt OHNE eigene Zuordnung trägt — und die ein Mensch,
 * der gerade erst scannt (QR, Teilen-Link, Kurzcode), bekommt, sobald er
 * Kontakt ist. Dieselbe Regel wie in der Menschen-Liste (`menschen.ts`: kein
 * Eintrag = „friends"). Ein Fremder sieht also, was „Freunde" sehen.
 */
export const NEW_CONTACT_CATEGORIES: readonly string[] = ["friends"];

/**
 * Darf ein Empfänger mit diesen Kategorien die Feld-Gruppe sehen?
 * „all" → ja, „none" → nein, „custom" → nur bei Überschneidung mit der Liste.
 * Ein unlesbarer Stand gilt als „nein" (lieber zu wenig zeigen als zu viel).
 */
export function isFieldVisibleTo(
  field: ProfileVisField,
  categories: readonly string[],
  vis?: PrivacyVisibility,
): boolean {
  return peopleAsk<boolean>("visibility", { q: "visible", field, categories: JSON.stringify(categories), vis: vis === undefined ? "null" : JSON.stringify(vis) });
}
