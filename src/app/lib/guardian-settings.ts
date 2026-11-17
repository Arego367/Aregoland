// Aufgabe 80: Verwalter-Einstellungen fürs Kinderkonto wirklich anwenden.
//
// Der Verwalter wählt einen Wert (FamilyTab). Die Zustellung läuft als
// `child_settings_update`-Paket ans Kind-Gerät — live per Server-Relay UND (483h)
// über die lokal gehaltene Verwalter→Kind-Outbox (Hold-und-Pull, Inbox-Relay,
// guardian-delivery-outbox.ts), die ein offline verpasstes Update nachstellt, bis
// das Kind quittiert. Der frühere Server-Offline-Puffer (`guardian_settings_sync`)
// ist ENTFERNT (eiserne Regel). `applyGuardianSetting()` ist die EINE Stelle, die
// die Übernahme auf dem Kind-Gerät erledigt — egal über welchen Zustellweg.
import i18n, { setLanguage } from "@/i18n/i18n";
import { LANGUAGE_CODES } from "@/app/lib/languages";
import { decryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { applyGuardianFsk, loadFsk, type GuardianFskLevel } from "@/app/auth/fsk";
import { isChildSelfDetermined } from "@/app/lib/child-lock";
import {
  saveGuardianQuietHours,
  loadGuardianQuietHours,
  type QuietHoursSettings,
} from "@/app/lib/quiet-hours";
import { loadNotifSettings, saveNotifSettings } from "@/app/lib/notif-settings";
import { recordGuardianLock } from "@/app/lib/guardian-locks";
import { parseGuardianRewardSetting, applyGuardianRewardSetting } from "@/app/lib/task-rewards";
import { lastLocalWriteRejection, localWriteRejections, localKey, type LocalWriteFailure } from "@/app/lib/local-store";
import { actCard, cardsReady, queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";
import { isScreenFskBlocked } from "@/app/lib/fsk-catalog";

// Start-Bildschirm-Auswahl — identische Whitelist wie die Migration in App.tsx
// und das eigene Start-Screen-Setting (StartScreenSettingsTab).

export interface ChildNotifSettings {
  push: boolean;
  messages: boolean;
  calls: boolean;
  sounds: boolean;
}
// 585w: Verwalter-Ansicht (FamilyTab) zeigt diesen Default, solange der Verwalter
// noch keine Benachrichtigungs-Einstellung ans Kind gesendet hat. push=false
// spiegelt den echten Kind-Default (defaultPushEnabled() in notif-settings.ts ->
// !isChildAccount() = false fürs Kind, EU-Leitlinie C/2025/5519 6.3.1.8 / DSA
// Art. 28: Kinder-Push default AUS). Auf dem Verwalter-Gerät selbst greift
// defaultPushEnabled() nicht (der Verwalter ist kein Kind-Konto), darum hier fest.

// 469: ChildVisibility/DEFAULT_CHILD_VISIBILITY entfernt — den Online-Status
// (und damit das Verwalter-Verbergen) gibt es nicht mehr.

// Forgejo #51: Zuletzt vom Verwalter zugestellter FSK-Wert ("0"/"6"). Basis für
// den "changed"-Vergleich der FSK-Zustellung — stabil gegen den transienten
// FSK-Relock während Anruf-Reconnects (siehe case "fsk"). Getrennt vom echten
// FSK-Status (aregoland_fsk), damit ein Relock ihn nicht mitreißt.
// 3900f: read and written by the core's part `guardianApply`; declared here,
// where it always was, for its reach.
export const GUARDIAN_FSK_LAST_KEY = localKey("aregoland_guardian_fsk_last", {
  stays: "transport",
  why: "Zuletzt vom Verwalter zugestellter FSK-Wert als Vergleich gegen Doppel-Meldungen.",
});

/** Kategorien, die der Verwalter setzen darf und die hier angewendet werden. */

/**
 * Ergebnis einer Verwalter-Übernahme.
 * - `applied`: Der Wert war gültig und wurde übernommen. Basis für die Verwalter-
 *   Quittung (Ack) — die muss AUCH bei gleichem Wert feuern, damit der Verwalter
 *   die gehaltene Zustellung löscht und nicht endlos nachliefert.
 * - `changed`: Der effektive Wert war vorher ANDERS. Nur dann bekommt das Kind
 *   eine Meldung ("Dein Verwalter hat … angepasst"). Verhindert die falsche
 *   Meldung bei jedem Sync/jeder Re-Zustellung mit gleichem Wert (Forgejo #51).
 * - `ignored`: Quittiert, aber NICHT übernommen (Selbstbestimmung ab FSK 12,
 *   veralteter FSK-Auftrag). Für den Verwalter sieht das aus wie `applied` —
 *   die gehaltene Zustellung endet. Nur der Sperr-Merker (989) unterscheidet:
 *   ein ignorierter Auftrag darf beim Kind keinen Hinweis erzeugen, der
 *   behauptet, es dürfe etwas nicht.
 */
export interface GuardianApplyResult {
  applied: boolean;
  changed: boolean;
  ignored?: boolean;
  /**
   * 1979f: NOT applied because this app does not understand it — a category it
   * does not know, a value outside the set it knows, a value that does not
   * parse. Usually a newer app sent it (**P18**). Separate from a plain
   * `applied: false` (storage refused, envelope not ours), which is retried as
   * it is: this one is kept, answered with the safe state, and its person is
   * told that an update resolves it.
   */
  unknown?: boolean;
  /**
   * 3356b: NOT applied because the envelope does not open with this device's
   * key — sealed to another key (an old key of this device, or another
   * device's). The signature over it was checked before, so it is the
   * guardian's genuine package; sending the same bytes again cannot change
   * the outcome. The child refuses it for good (`unreadable`).
   */
  unopened?: boolean;
  /**
   * 3471: NOT applied because the key store refused a write while it was being
   * applied — `full` or `blocked`, as the store names it ({@link lastLocalWriteRejection}).
   * Retried as it is (the store may have room again); it is here so the child's
   * diagnosis says WHY the same package keeps arriving (#68: hundreds of plain
   * `apply_null`, nothing to tell a full store from anything else).
   */
  refused?: LocalWriteFailure;
}

/** 1979f: not applied because not understood (see `unknown`). */
const NOT_UNDERSTOOD: GuardianApplyResult = { applied: false, changed: false, unknown: true };
/** 3356b: not applied because the envelope is not ours (see `unopened`). */
const NOT_OPENED: GuardianApplyResult = { applied: false, changed: false, unopened: true };


/**
 * Wendet eine vom Verwalter gesetzte Einstellung auf DIESEM (Kind-)Gerät an.
 * Schreibt in dieselben localStorage-Schlüssel, die der Rest der App liest —
 * dadurch wirkt die Einstellung echt (Sprache, Start-Screen, Push, Sichtbarkeit).
 * Meldet über {@link GuardianApplyResult}, ob übernommen (`applied`) und ob sich
 * der Wert dabei wirklich geändert hat (`changed`) — nur `changed` löst die
 * Kind-Meldung aus.
 *
 * 989: `guardianId` (Absender des Pakets) wird bei jeder ECHTEN Übernahme als
 * Sperr-Merker festgehalten. Daraus baut die Einstellungs-Seite den Hinweis
 * „von deinem Verwalter <Name> eingestellt" — der Name selbst kommt aus dem
 * lokalen Kontakt-Eintrag und verlässt das Gerät nie. Fehlt die ID (Alt-Paket),
 * bleibt der Merker namenlos; die Sperre gilt trotzdem.
 */
export function applyGuardianSetting(
  kategorie: string,
  payload: string,
  guardianId?: string,
): GuardianApplyResult {
  // 1445: „übernommen" nur, wenn dabei nichts am Speicher gescheitert ist.
  // Daran hängt die QUITTUNG: der Verwalter löscht die gehaltene Zustellung,
  // sobald `applied` zurückkommt (`sendGuardianDeliveryAck`). Ein `true` nach
  // einem abgelehnten Schreibvorgang hieße also: der Auftrag ist auf dem
  // Kind-Gerät nie angekommen UND wird nie wieder zugestellt — genau das
  // Gegenteil von **P16**, und hier hängt Kinderschutz dran (**R1**, **R2**).
  // Als nicht übernommen (`refused`) bleibt die Zustellung beim Verwalter liegen und kommt
  // wieder. Ein Zähler statt eines Rückgabewerts je Kategorie: der Schalter
  // wäre sonst in jedem künftigen `case` neu zu setzen (**S12**).
  const rejectionsBefore = localWriteRejections();
  const result = applyGuardianSettingValue(kategorie, payload);
  const rejected = localWriteRejections() !== rejectionsBefore;
  const settled = settleGuardianApply(result, rejected, rejected ? lastLocalWriteRejection() : null);
  if (settled.record) recordGuardianLock(kategorie, guardianId);
  return settled.result;
}

/**
 * What one apply comes to: not applied or ignored stays as it is; a write the
 * store refused is not applied (1445); else the lock is recorded.
 */
export function settleGuardianApply(result: GuardianApplyResult, rejected: boolean, last: LocalWriteFailure | null): { result: GuardianApplyResult; record: boolean } {
  const out = applyAsk<{ result: string; record: boolean }>({ q: "settle", result: JSON.stringify(result), rejected, ...(last === null ? {} : { last: String(last) }) });
  return { result: JSON.parse(out.result) as GuardianApplyResult, record: out.record };
}

/**
 * 1979f: What stands while a guardian setting of this category is waiting that
 * this app cannot read. Leaving it out must not leave the child freer than the
 * guardian can have meant (**P18**, last section) — so each category with a
 * stricter end gets that end, in the payload form `applyGuardianSetting` takes.
 * Missing on purpose: `language`, `start_screen`, `notifications` and
 * `quiet_hours` have no stricter end.
 *
 * 3900f: the table is the core's (`guardianApply`, `SAFE_STATE`).
 */
/**
 * 1979f: Puts the category into its safe state
 * while a setting of it waits that this app cannot read. Goes through the
 * ordinary apply, so it counts as the guardian's (lock hint included) and
 * nothing applies from 12 on. `null` = the category has no stricter end, or
 * this app does not know it at all.
 */
export function applyGuardianSafeState(kategorie: string, guardianId?: string): GuardianApplyResult | null {
  const safe = queryCard<string | null>(CoreCard.Account, { guardianApply: { q: "safeState", kategorie: String(kategorie) } });
  if (safe === null) return null;
  return applyGuardianSetting(kategorie, safe, guardianId);
}

/** What the core decided and what the web still writes for it (3900f). */
interface ApplyPlan {
  result: GuardianApplyResult;
  effect:
    | null
    | { language: string }
    | { notifications: ChildNotifSettings }
    | { quietHours: string }
    | { fsk: GuardianFskLevel }
    | { rewards: true };
  events: string[];
}

/**
 * Reine Übernahme ohne Merker-Pflege — der Kern von {@link applyGuardianSetting}.
 *
 * 3900f: which payload a category understands, what it writes, whether the
 * effective value changed and the 12 bar are decided by the core's account
 * card (card 2, part `guardianApply`, start module), which writes the keys
 * that are this module's. What other cards hold is written here with the
 * value it decided: the language load, card 0's notification record (the
 * guardian's four switches merged in, the rest kept) and the guardian's quiet
 * hours, card 0's age level, card 5's weekly reward. The notices go out in
 * the order the core gives.
 */
function applyGuardianSettingValue(kategorie: string, payload: string): GuardianApplyResult {
  try {
    const plan = actCard<ApplyPlan>(CoreCard.Account, {
      guardianApply: { op: "apply", kategorie: String(kategorie), payload: String(payload ?? ""), facts: applyFacts(kategorie) },
    });
    let result = plan.result;
    const effect = plan.effect;
    if (effect && "language" in effect) {
      // Card 0.30: lädt die Sprache nach; schlägt es fehl (kein Netz), bleibt
      // die Einstellung gespeichert und greift beim nächsten Start.
      void setLanguage(effect.language).catch(() => {});
    } else if (effect && "notifications" in effect) {
      // Nur die VIER Schalter des Verwalters — die übrigen bleiben, wie sie sind.
      saveNotifSettings(mergeChildNotif(loadNotifSettings(), effect.notifications));
    } else if (effect && "quietHours" in effect) {
      saveGuardianQuietHours(JSON.parse(effect.quietHours) as QuietHoursSettings);
    } else if (effect && "fsk" in effect) {
      applyGuardianFsk(effect.fsk);
    } else if (effect && "rewards" in effect) {
      // Aras 2944q: card 5 reads it strictly — unknown fields or bounds are „not understood".
      const setting = parseGuardianRewardSetting(payload ?? "");
      if (!setting) return NOT_UNDERSTOOD;
      result = { applied: true, changed: applyGuardianRewardSetting(setting) };
    }
    if (typeof window !== "undefined") {
      for (const name of plan.events) window.dispatchEvent(new Event(name));
    }
    return result;
  } catch {
    return NOT_UNDERSTOOD;
  }
}

/** What the core needs from other cards for this category — only that. */
/** The four switches a guardian sets, over the device's own notification settings. */
export function mergeChildNotif<T extends object>(current: T, switches: ChildNotifSettings): T {
  return JSON.parse(applyAsk<string>({ q: "mergeNotif", current: JSON.stringify(current), switches: JSON.stringify(switches) })) as T;
}

/** The facts one category's apply needs (their names, in order). */
export function guardianApplyFactNames(kategorie: string): string[] {
  return applyAsk<string[]>({ q: "factNames", kategorie: String(kategorie) });
}

function applyFacts(kategorie: string): Record<string, unknown> {
  // 4456at: which facts a category needs is the core's; reading them stays here.
  const facts: Record<string, unknown> = {};
  for (const name of guardianApplyFactNames(kategorie)) facts[name] = APPLY_FACTS[name]?.();
  return facts;
}

/** How each fact the core names is read on this device. */
const APPLY_FACTS: Record<string, () => unknown> = {
  self: () => isChildSelfDetermined(),
  languages: () => [...LANGUAGE_CODES],
  blockedScreens: () => startScreens().filter((s) => isScreenFskBlocked(s)),
  quiet: () => JSON.stringify(loadGuardianQuietHours()),
  fsk: () => loadFsk(),
};

/**
 * Aufgabe 154f: `payload_encrypted` ist jetzt echt Ende-zu-Ende verschlüsselt
 * (PWCv1 gegen den eigenen Identitäts-Schlüssel). Diese async-Hülle entschlüsselt
 * zuerst lokal mit dem eigenen Private-Key und reicht den Klartext an
 * `applyGuardianSetting`. Wird vom Live-Pfad (`use-child-actions`) und vom
 * Offline-Pfad (`use-inbox-listener`) genutzt — eine Stelle für beide Wege.
 * Ältere Klartext-Payloads (Übergang) erkennt der Decryptor und reicht sie durch.
 */
export async function applyGuardianSettingEncrypted(
  kategorie: string,
  payloadEncrypted: string,
  myPrivateKeyJwk: JsonWebKey,
  myDeviceId: string,
  guardianId?: string,
): Promise<GuardianApplyResult> {
  let plaintext: string;
  try {
    plaintext = await decryptGuardianSettingPayload(
      myPrivateKeyJwk,
      myDeviceId,
      payloadEncrypted,
    );
  } catch {
    // Entschlüsselung fehlgeschlagen (fremder Sender / beschädigt) — nicht anwenden.
    return NOT_OPENED;
  }
  // 3897ad: the reward settings are card 5's, in the core's cards module.
  if (kategorie === "rewards" && !cardsReady()) await whenCards();
  return applyGuardianSetting(kategorie, plaintext, guardianId);
}

/**
 * Kind-seitiger Bestätigungstext (einfache Sprache) je Kategorie — der ganze
 * Satz, mit `who` als Subjekt.
 *
 * 1588: Bis dahin begann er zwölfmal mit „Dein Verwalter hat …". Ein Kind kennt
 * den Menschen, nicht sein Amt (Aras: „kling wie ein Sklavenhändler"). Wer den
 * Satz trägt, löst darum die Aufrufstelle in `hooks/use-child-actions.ts` über
 * `guardianWho(guardianId)` auf — sie kennt die Kennung des Absenders und
 * daraus den Namen: „Papa hat deine App-Sprache geändert." Ohne bekannten Namen
 * „Jemand, der auf dich aufpasst, hat …".
 *
 * 2708: Die Sätze stehen in `guardianNotice.setting.*` statt hier im Code —
 * jeder als EIN Text mit `{{who}}`, nicht als Satz-Ende hinter einem
 * angeklebten Anfang, damit eine Übersetzung die Wortstellung selbst wählt.
 * Die Schlüssel stehen ausgeschrieben, damit die Sprach-Prüfläufe sie finden.
 *
 * Wer hier einen neuen Fall ergänzt, schreibt KEIN Rollenwort hinein. Als
 * Beschriftung an einer gesperrten Einstellung bleibt es dagegen stehen
 * (`settings.guardianLock.*`) — das ist ein Etikett, kein Zuruf.
 */
export function childSettingToastText(kategorie: string, who: string): string {
  switch (kategorie) {
    case "language":
      return i18n.t("guardianNotice.setting.language", { who });
    case "start_screen":
      return i18n.t("guardianNotice.setting.startScreen", { who });
    case "notifications":
      return i18n.t("guardianNotice.setting.notifications", { who });
    case "quiet_hours":
      return i18n.t("guardianNotice.setting.quietHours", { who });
    case "visible_spaces":
      return i18n.t("guardianNotice.setting.visibleSpaces", { who });
    case "fsk":
      return i18n.t("guardianNotice.setting.fsk", { who });
    case "room_likes":
      return i18n.t("guardianNotice.setting.roomLikes", { who });
    case "call_votes":
      return i18n.t("guardianNotice.setting.callVotes", { who });
    case "world":
      return i18n.t("guardianNotice.setting.world", { who });
    case "allow_links":
      return i18n.t("guardianNotice.setting.allowLinks", { who });
    case "space_search":
      return i18n.t("guardianNotice.setting.spaceSearch", { who });
    // 3404i: never shown today (`changed` stays false for `strangers`), but a
    // category of its own keeps its own sentence for whoever asks.
    case "strangers":
      return i18n.t("guardianNotice.setting.strangers", { who });
    case "rewards":
      return i18n.t("guardianNotice.setting.rewards", { who });
    default:
      return i18n.t("guardianNotice.setting.other", { who });
  }
}

/** One start screen a guardian may choose. */
export type StartScreen = "dashboard" | "menschen" | "calendar" | "spaces" | "discover" | "world" | "cloud";

/** The start screens a guardian may choose (4456at: the core's list). */
export function startScreens(): StartScreen[] {
  return lists().startScreens;
}

/** The guardian side's switches while a child has none set. */
export function defaultChildNotif(): ChildNotifSettings {
  return JSON.parse(lists().childNotif) as ChildNotifSettings;
}

/** The categories a guardian may set. */
export function guardianSettingCategories(): string[] {
  return lists().categories;
}

function lists(): { startScreens: StartScreen[]; childNotif: string; categories: string[] } {
  return applyAsk({ q: "lists" });
}

function applyAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { guardianApply: question });
}
