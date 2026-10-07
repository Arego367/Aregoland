/**
 * „Mit Nachricht ablehnen" — Vorlagen-Texte (448t).
 *
 * Eine feste Default-Vorlage („Ich kann jetzt nicht reden", aus i18n) plus
 * vom Nutzer selbst angelegte Vorlagen. Rein lokal in localStorage, kein
 * Server — die eigentliche Ablehn-Nachricht geht über den normalen
 * verschlüsselten P2P-Chat an den Anrufer.
 */

import i18n from "@/i18n/i18n";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

const KEY = localKey("aregoland_reject_templates", {
  stays: "unserved",
  why: "Selbst angelegte Ablehnungs-Texte sind Inhalt des Menschen, bleiben aber auf einem Gerät.",
});

/**
 * 2943 D14: the cap stands HERE, not only in the input field — every writer
 * (and a stored list from an older version) goes through it. The list is
 * bounded too, so the store cannot be filled through this key.
 */
export const REJECT_TEMPLATE_MAX_LEN = 200;
const REJECT_TEMPLATES_MAX = 50;

export interface RejectTemplate {
  id: string;
  text: string;
  /** true nur bei der festen Default-Vorlage (nicht löschbar). */
  isDefault?: boolean;
}

/** Die eine feste Default-Vorlage. Text aus i18n, damit übersetzbar. */
export function defaultRejectTemplate(): RejectTemplate {
  return { id: "default", text: i18n.t("call.rejectMsgDefault"), isDefault: true };
}

/** Nur die selbst angelegten Vorlagen (ohne Default). */
export function loadUserRejectTemplates(): RejectTemplate[] {
  try {
    const raw = JSON.parse(readLocal(KEY) ?? "[]");
    return Array.isArray(raw)
      ? raw
        .filter((t) => t && typeof t.text === "string")
        .map((t) => ({ ...t, text: t.text.slice(0, REJECT_TEMPLATE_MAX_LEN) }))
        .slice(-REJECT_TEMPLATES_MAX)
      : [];
  } catch {
    return [];
  }
}

/** Default-Vorlage + selbst angelegte (Default immer zuerst). */
export function loadRejectTemplates(): RejectTemplate[] {
  return [defaultRejectTemplate(), ...loadUserRejectTemplates()];
}

/** Legt eine eigene Vorlage an (leerer Text wird ignoriert). */
export function addRejectTemplate(text: string): void {
  const trimmed = text.trim().slice(0, REJECT_TEMPLATE_MAX_LEN); // 2943 D14
  if (!trimmed) return;
  const all = loadUserRejectTemplates();
  all.push({ id: `tpl-${Date.now()}`, text: trimmed });
  writeLocal(KEY, JSON.stringify(all.slice(-REJECT_TEMPLATES_MAX)));
}

/** Entfernt eine eigene Vorlage. Die Default-Vorlage ist nicht entfernbar. */
export function removeRejectTemplate(id: string): void {
  if (id === "default") return;
  const all = loadUserRejectTemplates().filter((t) => t.id !== id);
  writeLocal(KEY, JSON.stringify(all));
}
