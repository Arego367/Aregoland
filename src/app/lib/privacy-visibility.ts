/**
 * Profil-Sichtbarkeit je Datenfeld (Menschen-Einstellungen, 367a): welche
 * Kontakt-Kategorien persönliche Angaben, Adresse, Kontaktdaten und Soziales
 * sehen.
 *
 * **Die Wahl reist zwischen den eigenen Geräten (1685).** Sie lag bis dahin in
 * der Einstellungs-Seite selbst und je Gerät: wer auf dem Handy seine Adresse
 * auf „niemand" stellte, fand am Tablet den alten Stand. Der Topf
 * `setting_privacy_visibility` steht in `settings-sync.ts`.
 */
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";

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

// 4936q (Aras 4936e „Profil Sichtbarkeit mach es als Standard eingeschaltet
// alle auf Kontakte"): every field defaults to „Alle Kontakte". Until then
// address and contact stood on „Nur Listen" with „Familie". It also reaches
// everyone who never chose — and opens nothing that leaves the device: the
// shared profile carries only the „personal" group (`buildMyProfileShare`);
// address, contact details and social links are sent to no contact at all.
const DEFAULTS: PrivacyVisibility = { personal: "all", address: "all", contact: "all", social: "all" };

/**
 * 4988 (Aras Q867 „Zeilen verschwinden"): the fields whose choice can act —
 * the ones that ever leave the device to a contact. Only „personal" travels
 * (`buildMyProfileShare`); the settings page renders a visibility row only for
 * these. The moment address, contact details or social links start being
 * sent, the field goes in here and its row comes back. Stored choices of the
 * others stay untouched.
 */
export const VISIBILITY_FIELDS_SENT: readonly Field[] = ["personal"];

export function loadPrivacyVisibility(): PrivacyVisibility {
  try { return { ...DEFAULTS, ...JSON.parse(readLocal(PRIVACY_VISIBILITY_KEY) ?? "{}") }; }
  catch { return DEFAULTS; }
}

/** Der Stand, wie er hier liegt — `null`: auf diesem Gerät nie gesetzt. */
export function readPrivacyVisibilitySetting(): PrivacyVisibility | null {
  return readLocal(PRIVACY_VISIBILITY_KEY) === null ? null : loadPrivacyVisibility();
}

export function savePrivacyVisibility(next: PrivacyVisibility): boolean {
  const ok = writeLocal(PRIVACY_VISIBILITY_KEY, JSON.stringify(next));
  try { window.dispatchEvent(new Event(PRIVACY_VISIBILITY_CHANGED_EVENT)); } catch { /* SSR */ }
  return ok;
}

const RANK: Record<VisLevel, number> = { none: 0, custom: 1, all: 2 };

function isLevel(v: unknown): v is VisLevel {
  return v === "all" || v === "custom" || v === "none";
}

/**
 * Zusammenführen beim ERSTEN Abgleich: je Feld gewinnt die engere Stufe, und
 * stehen beide auf „eigene Liste", sieht nur, wer auf BEIDEN Listen steht. Die
 * Regel zeigt nie mehr als vorher, nur weniger — lockern kann der Mensch selbst.
 * Beide Geräte rechnen dasselbe aus, sonst tauschten sie ihre Stände weiter hin
 * und her.
 */
export function mergePrivacyVisibility(a: PrivacyVisibility, b: PrivacyVisibility): PrivacyVisibility {
  const out: PrivacyVisibility = { ...a };
  for (const f of FIELDS) {
    const catsKey = `${f}Cats` as `${Field}Cats`;
    const la = a[f], lb = b[f];
    if (la === "custom" && lb === "custom") {
      const inB = new Set(b[catsKey] ?? []);
      out[f] = "custom";
      out[catsKey] = (a[catsKey] ?? []).filter((c) => inB.has(c));
    } else if (RANK[la] <= RANK[lb]) {
      out[f] = la;
      out[catsKey] = a[catsKey];
    } else {
      out[f] = lb;
      out[catsKey] = b[catsKey];
    }
  }
  return out;
}

/** Fremden Wert lesen; ein Feld, zu dem er nichts sagt, behält den LOKALEN Stand. */
function readIncoming(value: unknown, local: PrivacyVisibility): PrivacyVisibility | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const out: PrivacyVisibility = { ...local };
  for (const f of FIELDS) {
    if (isLevel(raw[f])) out[f] = raw[f];
    const catsKey = `${f}Cats` as `${Field}Cats`;
    const cats = raw[catsKey];
    if (Array.isArray(cats)) out[catsKey] = cats.filter((c): c is string => typeof c === "string");
  }
  return out;
}

/** Empfangsseite des Topfes — beim ersten Abgleich schützend zusammengeführt. */
export function internalApplyPrivacyVisibility(value: unknown): void {
  const local = loadPrivacyVisibility();
  const incoming = readIncoming(value, local);
  if (!incoming) return;
  const everSynced = !!readLocal(PRIVACY_VISIBILITY_SYNC_AT_KEY);
  const next = everSynced || readPrivacyVisibilitySetting() === null ? incoming : mergePrivacyVisibility(local, incoming);
  if (JSON.stringify(next) === JSON.stringify(readPrivacyVisibilitySetting())) return;
  savePrivacyVisibility(next);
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
  vis: PrivacyVisibility = loadPrivacyVisibility(),
): boolean {
  const level = vis[field];
  if (level === "all") return true;
  if (level !== "custom") return false;
  const allowed = vis[`${field}Cats` as `${Field}Cats`] ?? [];
  return categories.some((c) => allowed.includes(c));
}
