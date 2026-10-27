// Aufgabe 80: Verwalter-Einstellungen fürs Kinderkonto wirklich anwenden.
//
// Der Verwalter wählt einen Wert (FamilyTab). Die Zustellung läuft als
// `child_settings_update`-Paket ans Kind-Gerät — live per Server-Relay UND (483h)
// über die lokal gehaltene Verwalter→Kind-Outbox (Hold-und-Pull, Inbox-Relay,
// guardian-delivery-outbox.ts), die ein offline verpasstes Update nachstellt, bis
// das Kind quittiert. Der frühere Server-Offline-Puffer (`guardian_settings_sync`)
// ist ENTFERNT (eiserne Regel). `applyGuardianSetting()` ist die EINE Stelle, die
// die Übernahme auf dem Kind-Gerät erledigt — egal über welchen Zustellweg.
import i18n, { setLanguage, LANGUAGE_KEY } from "@/i18n/i18n";
import { saveVisibleSpaceIds, loadVisibleSpaceIds } from "@/app/lib/calendar-proposals";
import { LANGUAGE_CODES } from "@/app/lib/languages";
import { decryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { applyGuardianFsk, loadFsk, isStaleGuardianFsk, isGuardianFskLocked, GUARDIAN_FSK_LEVELS, type GuardianFskLevel } from "@/app/auth/fsk";
import { loadChildCallsEnabled, saveChildCallsEnabled, CHILD_ALLOW_LINKS_KEY, CHILD_SPACE_SEARCH_KEY, CHILD_STRANGERS_KEY, CHILD_WORLD_MODE_KEY, CHILD_ROOM_LIKES_KEY, CHILD_CALL_VOTES_KEY } from "@/app/lib/child-lock";
import {
  saveGuardianQuietHours,
  loadGuardianQuietHours,
  type QuietHoursSettings,
} from "@/app/lib/quiet-hours";
import { loadNotifSettings, saveNotifSettings } from "@/app/lib/notif-settings";
import { recordGuardianLock, isGuardianCategorySelfDetermined } from "@/app/lib/guardian-locks";
import { parseGuardianRewardSetting, applyGuardianRewardSetting } from "@/app/lib/task-rewards";
import { lastLocalWriteRejection, localWriteRejections, writeLocal, localKey, type LocalWriteFailure } from "@/app/lib/local-store";
import { START_SCREEN_KEY } from "@/app/lib/start-screen";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { isScreenFskBlocked } from "@/app/lib/fsk-catalog";

// Start-Bildschirm-Auswahl — identische Whitelist wie die Migration in App.tsx
// und das eigene Start-Screen-Setting (StartScreenSettingsTab).
export const START_SCREENS = [
  "dashboard",
  "menschen",
  "calendar",
  "spaces",
  "discover",
  "world",
  "cloud",
] as const;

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
export const DEFAULT_CHILD_NOTIF: ChildNotifSettings = {
  push: false,
  messages: true,
  calls: true,
  sounds: true,
};

// 469: ChildVisibility/DEFAULT_CHILD_VISIBILITY entfernt — den Online-Status
// (und damit das Verwalter-Verbergen) gibt es nicht mehr.

// Forgejo #51: Zuletzt vom Verwalter zugestellter FSK-Wert ("0"/"6"). Basis für
// den "changed"-Vergleich der FSK-Zustellung — stabil gegen den transienten
// FSK-Relock während Anruf-Reconnects (siehe case "fsk"). Getrennt vom echten
// FSK-Status (aregoland_fsk), damit ein Relock ihn nicht mitreißt.
const GUARDIAN_FSK_LAST_KEY = localKey("aregoland_guardian_fsk_last", {
  stays: "transport",
  why: "Zuletzt vom Verwalter zugestellter FSK-Wert als Vergleich gegen Doppel-Meldungen.",
});

/** Kategorien, die der Verwalter setzen darf und die hier angewendet werden. */
export const GUARDIAN_SETTING_CATEGORIES = [
  "language",
  "start_screen",
  "notifications",
  "quiet_hours",
  "visible_spaces",
  "fsk",
  "room_likes",
  // 556: upvoting questions in a house call, child under 12 (default ON).
  "call_votes",
  "world",
  "calls",
  "allow_links",
  // 1129b: Verwalter-Schalter „Häuser finden" fürs FSK-0/6-Kind (Default AN).
  "space_search",
  // 3404i (Aras 3404r): Verwalter-Schalter „Nachrichten von Unbekannten" fürs
  // Kind unter 12 (Default AN = Weiterleitung an den Verwalter).
  "strangers",
  // Aras 2944q: die Wochen-Belohnung eines Kind-Kontos setzt nur der Verwalter
  // (JSON `{enabled, preset, scheme}`, nie die festgeschriebenen Wochen). Die
  // eine Kategorie, die auch ab FSK 12 gilt (Aras 2944z, Ausnahme von 987).
  "rewards",
  // 569a: 'call_diagnostics'/'diagnostics' entfernt — das Kind schaltet die
  // Diagnose auf seinem eigenen Gerät selbst, der Verwalter steuert sie nicht.
];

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
 * 1979f: What stands while a guardian setting of this category is waiting that
 * this app cannot read. Leaving it out must not leave the child freer than the
 * guardian can have meant (**P18**, last section) — so each category with a
 * stricter end gets that end, in the payload form `applyGuardianSetting` takes.
 * Missing on purpose: `language`, `start_screen`, `notifications` and
 * `quiet_hours` have no stricter end; `calls` has its truth on the server
 * (`calls_enabled`, re-read at every start) and reaches the device on that
 * path whatever the format.
 */
export const GUARDIAN_SAFE_STATE: Readonly<Record<string, string>> = {
  allow_links: "false",
  room_likes: "false",
  call_votes: "false",
  space_search: "false",
  strangers: "false",
  world: "off",
  visible_spaces: "[]",
  fsk: "0",
};
/** Quittiert, aber bewusst nicht übernommen (siehe `ignored`). */
const ACKED_ONLY: GuardianApplyResult = { applied: true, changed: false, ignored: true };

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
  if (!result.applied || result.ignored) return result;
  if (localWriteRejections() !== rejectionsBefore) {
    return { applied: false, changed: false, refused: lastLocalWriteRejection() ?? "full" };
  }
  recordGuardianLock(kategorie, guardianId);
  return result;
}

/**
 * 1979f: Puts the category into its safe state ({@link GUARDIAN_SAFE_STATE})
 * while a setting of it waits that this app cannot read. Goes through the
 * ordinary apply, so it counts as the guardian's (lock hint included) and
 * nothing applies from 12 on. `null` = the category has no stricter end, or
 * this app does not know it at all.
 */
export function applyGuardianSafeState(kategorie: string, guardianId?: string): GuardianApplyResult | null {
  const safe = Object.prototype.hasOwnProperty.call(GUARDIAN_SAFE_STATE, kategorie) ? GUARDIAN_SAFE_STATE[kategorie] : undefined;
  if (safe === undefined) return null;
  return applyGuardianSetting(kategorie, safe, guardianId);
}

/** Reine Übernahme ohne Merker-Pflege — der Kern von {@link applyGuardianSetting}. */
function applyGuardianSettingValue(kategorie: string, payload: string): GuardianApplyResult {
  try {
    // 987 (Aras-Grundsatz aus 921): Ab FSK 12 hat KEINE Verwalter-Einstellung
    // mehr Wirkung — ausnahmslos, für jede Kategorie. Der Auftrag wird nicht
    // angewendet, aber als `applied` QUITTIERT: sonst hielte das Verwalter-Gerät
    // ihn in seiner Outbox und stellte ihn bis in alle Ewigkeit neu zu
    // (guardian-delivery-outbox wartet auf die Kind-Quittung). Genau die Form,
    // die der FSK-Zweig unten seit 694 schon einzeln hatte — jetzt für alle.
    //
    // Der Server weist den Auftrag ohnehin schon ab (`child_self_verified`);
    // dieser Riegel deckt den zweiten Weg ab, den der Server nicht sieht: die
    // gehaltene Zustellung des Verwalter-Geräts über den Inbox-Relay, die nicht
    // durch /child-settings/update läuft. Eine Regel, die nur an einer Stelle
    // greift, ist keine (Lehre aus 863).
    //
    // Aras 2944z: die eine Ausnahme ist `rewards` — die Wochen-Belohnung setzt
    // der Verwalter auch ab 12 (`isGuardianCategorySelfDetermined`).
    if (isGuardianCategorySelfDetermined(kategorie)) {
      return ACKED_ONLY;
    }
    switch (kategorie) {
      case "language": {
        const code = (payload ?? "").trim();
        if (!LANGUAGE_CODES.has(code)) return NOT_UNDERSTOOD;
        const changed = localStorage.getItem("aregoland_language") !== code;
        writeLocal(LANGUAGE_KEY, code);
        // Card 0.30: lädt die Sprache nach (einmal, dann bleibt sie auf dem
        // Gerät) und räumt die vorherige weg. Schlägt es fehl — der Verwalter
        // stellt um, während das Kind-Gerät kein Netz hat —, bleibt die
        // Einstellung trotzdem gespeichert: beim nächsten Start mit Netz greift
        // sie. Der Auftrag gilt darum als angenommen.
        void setLanguage(code).catch(() => {});
        return { applied: true, changed };
      }
      case "start_screen": {
        const screen = (payload ?? "").trim();
        if (!(START_SCREENS as readonly string[]).includes(screen)) return NOT_UNDERSTOOD;
        // 2947b: a screen behind an age tile this account lacks (Entdecken, 18)
        // is never a start screen here — acknowledged, not applied, and not
        // reported back to the guardian as set.
        if (isScreenFskBlocked(screen)) return ACKED_ONLY;
        const changed = localStorage.getItem("aregoland_start_screen") !== screen;
        writeLocal(START_SCREEN_KEY, screen);
        window.dispatchEvent(new Event("aregoland-start-screen-changed"));
        return { applied: true, changed };
      }
      case "notifications": {
        const parsed = JSON.parse(payload);
        if (!parsed || typeof parsed !== "object") return NOT_UNDERSTOOD;
        const next: ChildNotifSettings = {
          push: !!parsed.push,
          messages: !!parsed.messages,
          calls: !!parsed.calls,
          sounds: !!parsed.sounds,
        };
        const prev = readNotifSettings();
        const changed =
          prev.push !== next.push ||
          prev.messages !== next.messages ||
          prev.calls !== next.calls ||
          prev.sounds !== next.sounds;
        // Der Verwalter setzt nur diese VIER Schalter — die übrigen sind seine
        // Sache nicht und müssen den Befehl überstehen. Darum mischen statt
        // ersetzen und über `saveNotifSettings` gehen: Ein direktes
        // `setItem(JSON.stringify(next))` schriebe ein Vier-Feld-Objekt über den
        // ganzen Schlüssel und ließe alles andere auf den Default zurückfallen —
        // die Per-Typ-Schalter (Default AN) gingen dem Kind wieder AN, obwohl der
        // Verwalter sie abgestellt hat, und der Termin-Name in der Erinnerung
        // spränge still auf aus. `saveNotifSettings` spiegelt zugleich in die
        // Hintergrund-Pfade (Service Worker + native Hülle), was hier fehlte.
        saveNotifSettings({ ...loadNotifSettings(), ...next });
        window.dispatchEvent(new Event("aregoland-notifications-changed"));
        return { applied: true, changed };
      }
      case "quiet_hours": {
        // Aufgabe 446f: Der Verwalter setzt Ruhezeiten fürs Kind (Schule, Schlaf).
        // Das Kind kann sie sehen, aber nicht abschalten. saveGuardianQuietHours
        // schreibt in den separaten Verwalter-Schlüssel und stößt die Hintergrund-
        // Synchronisation (Android-Hülle / Service-Worker) an.
        const parsed = JSON.parse(payload);
        if (!parsed || typeof parsed !== "object") return NOT_UNDERSTOOD;
        // 2943 D14: the windows are checked, not stored as they came — HH:MM
        // times, weekdays 0..6, short texts, a bounded count. One bad window
        // makes the whole order „not understood": the previous quiet hours
        // stay rather than a silently shortened set.
        const windows = validQuietWindows(parsed.windows);
        if (windows === null) return NOT_UNDERSTOOD;
        const settings: QuietHoursSettings = {
          enabled: !!parsed.enabled,
          windows,
        };
        const changed = JSON.stringify(loadGuardianQuietHours()) !== JSON.stringify(settings);
        saveGuardianQuietHours(settings);
        return { applied: true, changed };
      }
      // 469: case "visibility" entfernt — Online-Status gibt es nicht mehr.
      case "visible_spaces": {
        // `null` = der Verwalter nimmt seine Auswahl ganz zurück („alle"), das
        // Kind hat danach keine Whitelist mehr. Ohne diesen Weg bliebe nach dem
        // ersten Anfassen für immer eine Liste stehen.
        const parsed = JSON.parse(payload);
        if (parsed !== null && !Array.isArray(parsed)) return NOT_UNDERSTOOD;
        const nextIds = parsed === null ? null : parsed.filter((x: unknown): x is string => typeof x === "string");
        const prevIds = loadVisibleSpaceIds();
        const changed = prevIds === null || nextIds === null
          ? prevIds !== nextIds
          : prevIds.length !== nextIds.length ||
            [...prevIds].sort().join(",") !== [...nextIds].sort().join(",");
        saveVisibleSpaceIds(nextIds);
        return { applied: true, changed };
      }
      case "fsk": {
        // Aufgabe 369: Der Verwalter setzt die Stufe seines Kindes (ohne EUDI).
        // 2990: Erlaubt sind 0 und 6 ({@link GUARDIAN_FSK_LEVELS}); 12 und
        // darüber schaltet das Kind selbst frei. FSK 6 entsperrt die sozialen
        // Bereiche, FSK 0 ist dicht.
        // 694: Der Auftrag trägt jetzt seinen Setz-Zeitstempel im Payload
        // (JSON {level, ts}); ältere/in-flight-Aufträge kommen noch als blanke
        // Stufe ("0"/"6") ohne Zeitstempel.
        const order = parseGuardianFskPayload(payload);
        if (!order) {
          // 2990: Ein Auftrag auf 12 stammt aus der Zeit, als der Verwalter sie
          // noch setzte — der Server hat sie damals schon eingetragen, und der
          // Konto-Abgleich bringt sie her. Kein „aktualisiere deine App": das
          // wäre der falsche Grund. Quittiert, damit die Zustellung endet.
          if (isLegacyGuardianTwelve(payload)) return ACKED_ONLY;
          return NOT_UNDERSTOOD;
        }
        const nextLevel = order.level;
        // 694 (Aras-Grundsatz): Ab FSK 12 greift KEIN Verwalter-FSK-Auftrag mehr —
        // weder alt noch frisch. Das (später EUDI-verbürgte) Alter des Kindes
        // bestimmt die FSK; der Verwalter haelt nur 0↔6 (GUARDIAN_FSK_LEVELS).
        // Ein Auftrag gegen ein 12+-Kind wird NICHT
        // angewendet, aber als `applied` quittiert (die gehaltene Zustellung
        // endet). Deckt auch den FRISCHEN Auftrag ab, den der
        // reine Stale-Zeitvergleich noch durchgelassen hätte.
        if (isGuardianFskLocked(loadFsk())) {
          return ACKED_ONLY;
        }
        // 694 Stale-Auftrag-Schutz: Ein veralteter, nie quittierter Auftrag darf
        // einen neueren/EUDI-verbürgten Zustand nicht mehr herunterstufen. Er wird
        // NICHT angewendet (FSK bleibt unangetastet, kein Toast), aber trotzdem als
        // `applied` quittiert — damit der Verwalter die veraltete gehaltene
        // Zustellung löscht und nicht endlos nachliefert.
        if (isStaleGuardianFsk(loadFsk(), nextLevel, order.ts)) {
          return ACKED_ONLY;
        }
        // Forgejo #51: Ob sich WIRKLICH etwas geändert hat, wird gegen den ZULETZT
        // vom Verwalter zugestellten FSK-Wert geprüft — NICHT gegen den live
        // gespeicherten FSK-Status. Grund: Während eines Anrufs flappt die geteilte
        // Inbox-Verbindung (Sichtbarkeit hidden/visible); bei jedem Reconnect meldet
        // der Server kurzzeitig is_child=false, was relockAfterGuardianLoss() die
        // lokale FSK transient auf 0 zurücksetzt (auth.ts). Wird dann die gehaltene
        // FSK-6-Zustellung erneut geflusht, sähe der live-Vergleich 0≠6 und würde
        // den "Verwalter hat die FSK angepasst"-Toast auslösen, obwohl der Verwalter
        // nichts geändert hat — genau das Anruf-Störbild aus Forgejo #51. Der
        // persistierte Verwalter-Wert übersteht diesen transienten Relock, so meldet
        // nur eine ECHTE neue Verwalter-Vorgabe. Erst-Zustellung (noch kein Wert
        // gespeichert): Rückfall auf die live-Stufe (Default 0), damit die erste
        // echte Hochstufung 0→6 einmalig gemeldet wird.
        const storedRaw = localStorage.getItem(GUARDIAN_FSK_LAST_KEY);
        const prevLevel = storedRaw === "0" || storedRaw === "6" ? Number(storedRaw) : (loadFsk()?.level ?? 0);
        applyGuardianFsk(nextLevel);
        writeLocal(GUARDIAN_FSK_LAST_KEY, String(nextLevel));
        return { applied: true, changed: prevLevel !== nextLevel };
      }
      case "room_likes": {
        // 552h: EU-Leitlinie 6.3.1.9 — Like-/Upvote-Zähler im Haus sind für
        // Kind-Konten per Default aus; der Verwalter schaltet sie hier bewusst
        // frei ("true") oder wieder zu. Gelesen von areChildRoomLikesBlocked()
        // (child-lock); das Event hält den Haus-Feed live (SpacesScreen).
        // 1979f: only the two values it knows — a third one from a newer app is
        // not quietly read as „off" and acknowledged as if it had arrived.
        const raw = (payload ?? "").trim();
        if (raw !== "true" && raw !== "false") return NOT_UNDERSTOOD;
        const enabled = raw === "true";
        const changed = (localStorage.getItem("aregoland_child_room_likes") === "true") !== enabled;
        writeLocal(CHILD_ROOM_LIKES_KEY, enabled ? "true" : "false");
        window.dispatchEvent(new Event("aregoland-room-likes-changed"));
        return { applied: true, changed };
      }
      case "call_votes": {
        // 556: may the child under 12 upvote other people's questions in a
        // house call and see the counts? Asking stays allowed either way.
        // Default ON (unlike `room_likes`): only "false" blocks, so `changed`
        // compares against the effective value, absent = on. "true" is written
        // too, like `space_search`, so the stored value shows the guardian set
        // it. Read by areChildCallVotesBlocked() (child-lock); the event keeps
        // the call overlay live.
        const raw = (payload ?? "").trim();
        if (raw !== "true" && raw !== "false") return NOT_UNDERSTOOD;
        const enabled = raw === "true";
        const changed = (localStorage.getItem(CHILD_CALL_VOTES_KEY) !== "false") !== enabled;
        writeLocal(CHILD_CALL_VOTES_KEY, raw);
        window.dispatchEvent(new Event("aregoland-call-votes-changed"));
        return { applied: true, changed };
      }
      case "allow_links": {
        // 838: Der Verwalter erlaubt/sperrt das Öffnen von Links fürs FSK-0/6-Kind
        // ("true"/"false"). Default AUS: bis der Verwalter freigibt, sieht das Kind
        // Links als reinen Text. Gelesen von areLinksAllowed() (allow-links.ts); das
        // Event hält Sicherheit-Seite + Link-Renderer live. Reine Anzeige-Regel,
        // kein Server — das Kind kann den Schalter nicht selbst umlegen.
        const raw = (payload ?? "").trim();
        if (raw !== "true" && raw !== "false") return NOT_UNDERSTOOD;
        const enabled = raw === "true";
        const changed = (localStorage.getItem(CHILD_ALLOW_LINKS_KEY) === "true") !== enabled;
        writeLocal(CHILD_ALLOW_LINKS_KEY, enabled ? "true" : "false");
        window.dispatchEvent(new Event("aregoland-allow-links-changed"));
        return { applied: true, changed };
      }
      case "world": {
        // 694 (Aras-Grundsatz): Der Verwalter darf bei FSK-0/6-Kindern die WELT
        // (öffentlicher Feed) zusätzlich begrenzen oder ganz abschalten — ein
        // eigener Hebel neben der FSK. Werte: "on" (normal, nach FSK gefiltert),
        // "limited" (nur die harmlosesten Inhalte, FSK 0) oder "off" (Welt ganz
        // aus). Ab FSK 12 verschwindet der Hebel (loadChildWorldMode() liefert
        // dann "on") — das echte Alter bestimmt, kein Verwalter-Eingriff mehr.
        const mode = (payload ?? "").trim();
        if (mode !== "on" && mode !== "limited" && mode !== "off") return NOT_UNDERSTOOD;
        const prev = localStorage.getItem("aregoland_child_world_mode") ?? "on";
        const changed = prev !== mode;
        writeLocal(CHILD_WORLD_MODE_KEY, mode);
        window.dispatchEvent(new Event("aregoland-world-mode-changed"));
        return { applied: true, changed };
      }
      case "calls": {
        // Verwalter-Hauptschalter „Anrufe" ("true"/"false"). AUS heißt ausnahmslos
        // aus — nicht angeklingelt werden UND nicht selbst anrufen können, 1:1 wie
        // Haus-Runde. Nicht zu verwechseln mit `notifications.calls` oben: das ist
        // nur der Klingelton, hier geht es um die Erlaubnis selbst.
        //
        // Wahrheitsquelle bleibt der Server (`user_auth.calls_enabled`, gesetzt
        // über POST /child-settings), der die Sperre dort durchsetzt, wo er
        // vermittelt (Weck-Ruf, Haus-Beitritt). Diese Zustellung ist der LIVE-Weg
        // aufs Gerät: sie gated den 1:1-Anruf, der direkt über den Daten-Kanal
        // läuft und den der Server gar nicht sieht. Den Grundstand (auch nach
        // Neuinstallation) holt der Boot-`/whoami` in App.tsx.
        const raw = (payload ?? "").trim();
        if (raw !== "true" && raw !== "false") return NOT_UNDERSTOOD;
        const enabled = raw === "true";
        // Nie zugestellt → galt bisher als erlaubt (Server-Default 1).
        const changed = (loadChildCallsEnabled() ?? true) !== enabled;
        saveChildCallsEnabled(enabled);
        return { applied: true, changed };
      }
      case "space_search": {
        // 1129b (Aras): Der Verwalter schaltet die Haus-SUCHE fürs Kind an oder
        // aus — mehr nicht. „Inhalt bleibt wie überall gleich": WAS das Kind
        // findet, entscheidet allein der Stufenfilter am Server (1057c), es gibt
        // keine kuratierte Kinder-Auswahl.
        //
        // Default AN (anders als `allow_links`/`room_likes`, die ab Werk zu
        // sind): die Stufe filtert bereits, und beitreten kann das Kind ohnehin
        // nicht allein (1129a). Darum wird auch ein "true" GESCHRIEBEN statt der
        // Schlüssel gelöscht — der Merker (989) soll zeigen, dass der Verwalter
        // hier etwas gesetzt hat, und `isChildSpaceSearchOff` prüft ausdrücklich
        // auf "false".
        //
        // Reine Anzeige-Regel, kein Schutzversprechen (S7): der Schutz sitzt im
        // Stufenfilter und in der Beitritts-Zustimmung.
        const raw = (payload ?? "").trim();
        if (raw !== "true" && raw !== "false") return NOT_UNDERSTOOD;
        const enabled = raw === "true";
        const changed = (localStorage.getItem(CHILD_SPACE_SEARCH_KEY) !== "false") !== enabled;
        writeLocal(CHILD_SPACE_SEARCH_KEY, enabled ? "true" : "false");
        window.dispatchEvent(new Event("aregoland-space-search-changed"));
        return { applied: true, changed };
      }
      case "strangers": {
        // 3404i (Aras 3404f): „Nachrichten von Unbekannten". AUS = ein Fremder
        // wird auf diesem Gerät quittiert und sofort verworfen (Nachricht,
        // Anruf, Kontakt-Anfrage) — nichts an den Verwalter, nichts gespeichert
        // (`routeStrangerForChildLock`, Inbox `contact_request`). AN (Default) =
        // die Weiterleitung an den Verwalter wie bisher. Wie `space_search`
        // wird auch ein "true" geschrieben, damit der Merker zeigt, dass der
        // Verwalter hier etwas gesetzt hat.
        //
        // `changed` bleibt false: das Kind bekommt dazu keine Meldung — „Kind
        // sieht nichts davon" (Aras 3404f), auch nicht, dass es den Schalter gibt.
        const raw = (payload ?? "").trim();
        if (raw !== "true" && raw !== "false") return NOT_UNDERSTOOD;
        writeLocal(CHILD_STRANGERS_KEY, raw);
        return { applied: true, changed: false };
      }
      case "rewards": {
        // Aras 2944q: der Verwalter stellt die Wochen-Belohnung des Kindes ein
        // (an/aus, Beispiel, eigenes Wochenziel/Bonus); das Kind sieht sie nur
        // (Einstellungen → Alltag, gesperrt mit Hinweis). Gilt auch ab FSK 12
        // (Aras 2944z, siehe oben). Streng gelesen: ein Feld, das diese App
        // nicht kennt (auch `ledger`), oder ein Wert außerhalb der Grenzen ist
        // „nicht verstanden" — nichts wird still geklemmt. Die festgeschriebenen
        // Wochen des Kindes bleiben, wie sie sind (`saveRewardConfig`).
        const setting = parseGuardianRewardSetting(payload ?? "");
        if (!setting) return NOT_UNDERSTOOD;
        const changed = applyGuardianRewardSetting(setting);
        return { applied: true, changed };
      }
      // 569a: case "call_diagnostics"/"diagnostics" entfernt — das Kind schaltet
      // die Diagnose auf seinem eigenen Gerät selbst (kein Verwalter-Zwang).
      default:
        return NOT_UNDERSTOOD;
    }
  } catch {
    return NOT_UNDERSTOOD;
  }
}

/** 2990: Ein Verwalter-Auftrag auf 12 aus der Zeit vor 2990 (blank oder `{level, ts}`). */
function isLegacyGuardianTwelve(payload: string): boolean {
  const raw = (payload ?? "").trim();
  if (raw === "12") return true;
  try {
    const parsed = JSON.parse(raw);
    return !!parsed && typeof parsed === "object" && Number((parsed as { level?: unknown }).level) === 12;
  } catch {
    return false;
  }
}

/**
 * 694: FSK-Auftrag-Payload lesen. Neuer Verwalter-Auftrag: JSON `{level, ts}` mit
 * dem Setz-Zeitstempel für den Stale-Schutz. Alt/in-flight: blanke Stufe "0"/"6"
 * ohne Zeitstempel. Erlaubt ist genau {@link GUARDIAN_FSK_LEVELS}; 12/16/18
 * schaltet das Kind selbst frei (2990). Die Liste steht bewusst nicht ein zweites Mal hier: der Prüfer unten
 * liest sie, dieser Satz nennt sie nur. Ungültiges → null.
 */
function parseGuardianFskPayload(payload: string): { level: GuardianFskLevel; ts?: string } | null {
  const raw = (payload ?? "").trim();
  const asLevel = (v: string): GuardianFskLevel | null =>
    (GUARDIAN_FSK_LEVELS as readonly number[]).includes(Number(v)) ? (Number(v) as GuardianFskLevel) : null;
  const direct = asLevel(raw);
  if (direct !== null) return { level: direct };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const lvl = asLevel(String((parsed as { level?: unknown }).level ?? "").trim());
    if (lvl === null) return null;
    const tsRaw = (parsed as { ts?: unknown }).ts;
    return { level: lvl, ts: typeof tsRaw === "string" ? tsRaw : undefined };
  } catch {
    return null;
  }
}

/** Aktuell gespeicherte Kind-Benachrichtigungen (Default, falls noch keine gesetzt). */
function readNotifSettings(): ChildNotifSettings {
  try {
    const raw = localStorage.getItem("aregoland_notifications");
    if (!raw) return DEFAULT_CHILD_NOTIF;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT_CHILD_NOTIF;
    return {
      push: !!parsed.push,
      messages: !!parsed.messages,
      calls: !!parsed.calls,
      sounds: !!parsed.sounds,
    };
  } catch {
    return DEFAULT_CHILD_NOTIF;
  }
}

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
    case "calls":
      return i18n.t("guardianNotice.setting.calls", { who });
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

/** 2943 D14: bounds for guardian-set quiet hours. */
const QUIET_WINDOWS_MAX = 20;
const QUIET_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** `null` = not a list of valid windows; an absent list is an empty one. */
function validQuietWindows(raw: unknown): QuietHoursSettings["windows"] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > QUIET_WINDOWS_MAX) return null;
  const out: QuietHoursSettings["windows"] = [];
  for (const w of raw) {
    if (!w || typeof w !== "object") return null;
    const { id, label, start, end, days } = w as Record<string, unknown>;
    if (typeof start !== "string" || !QUIET_TIME_RE.test(start)) return null;
    if (typeof end !== "string" || !QUIET_TIME_RE.test(end)) return null;
    if (!Array.isArray(days) || days.length > 7) return null;
    if (!days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return null;
    out.push({
      id: typeof id === "string" && id ? id.slice(0, 64) : `qw-${out.length}`,
      label: typeof label === "string" ? label.slice(0, 60) : "",
      start,
      end,
      days: Array.from(new Set(days as number[])),
    });
  }
  return out;
}
