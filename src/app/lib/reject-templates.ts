/**
 * „Mit Nachricht ablehnen" — Vorlagen-Texte (448t).
 *
 * Eine feste Default-Vorlage („Ich kann jetzt nicht reden", aus i18n) plus
 * vom Nutzer selbst angelegte Vorlagen. Rein lokal in localStorage, kein
 * Server — die eigentliche Ablehn-Nachricht geht über den normalen
 * verschlüsselten P2P-Chat an den Anrufer.
 *
 * 4458b: Lesen, Kürzen, Deckel, Anlegen und Entfernen laufen im Kern
 * (Karte 4, Teil `reject`, `core/src/cards/people/reject.rs`); hier bleiben
 * die Schlüssel-Erklärung und der Text der festen Vorlage (i18n).
 */

import i18n from "@/i18n/i18n";
import { localKey } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";

localKey("aregoland_reject_templates", {
  stays: "unserved",
  why: "Selbst angelegte Ablehnungs-Texte sind Inhalt des Menschen, bleiben aber auf einem Gerät.",
});

/*
 * 2943 D14: the cap (200 units a text, 50 texts) stands in the core, not
 * only in the input field — every writer (and a stored list from an older
 * version) goes through it, so the store cannot be filled through this key.
 */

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
  return JSON.parse(peopleAsk<string>("reject", { q: "user" })) as RejectTemplate[];
}

/** Default-Vorlage + selbst angelegte (Default immer zuerst). */
export function loadRejectTemplates(): RejectTemplate[] {
  return [defaultRejectTemplate(), ...loadUserRejectTemplates()];
}

/** Legt eine eigene Vorlage an (leerer Text wird ignoriert). */
export function addRejectTemplate(text: string): void {
  peopleAct("reject", { op: "add", text: JSON.stringify(text), now: Date.now() });
}

/** Entfernt eine eigene Vorlage. Die Default-Vorlage ist nicht entfernbar. */
export function removeRejectTemplate(id: string): void {
  peopleAct("reject", { op: "remove", id });
}
