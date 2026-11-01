/**
 * Beschriftung der Zeilen im Verwalter-Änderungsverlauf (2.5.9).
 *
 * Der Server hält vom Verlauf nur ART + DATUM (368g, Weg A): `kategorie` sagt,
 * WORUM es ging, `aktion` bei manchen Arten zusätzlich, WAS geschah. Hier wird
 * beides in einen kurzen deutschen Satz übersetzt; Verwalter-Sicht und
 * Eigen-Sicht nehmen dieselbe Zuordnung.
 *
 * WARUM DAS EIN EIGENES MODUL IST (1180): Die Zuordnung stand als lokale
 * Funktion in `FamilyTab.tsx` und war damit nur über eine gerenderte Oberfläche
 * erreichbar — geprüft hat sie niemand. Ihr Rückfall gibt die ROHE Kennung aus,
 * ein Mensch las also „konto", „guardian_link" oder „space_search" in seiner
 * Oberfläche, und zwar über Monate: die Kategorien kamen nach und nach dazu, die
 * Beschriftung nicht. Als eigenes, abhängigkeitsfreies Modul lässt sie sich
 * direkt aufrufen — `tests/guardian-audit-categories.smoke.mjs` hält jede Art,
 * die geschrieben werden kann, gegen `auditEntryLabelKey()` und wird rot, sobald
 * eine ohne Beschriftung dazukommt.
 *
 * Darum hat diese Datei bewusst KEINE Importe: jeder davon müsste im
 * Prüf-Lauf mitgeladen werden, und ein Modul, das sich nur im Browser laden
 * lässt, ist genau wieder ungeprüft.
 */

export type AuditTranslateFn = (key: string, opts?: Record<string, unknown>) => string;

/**
 * Der Text-Schlüssel zu einer Art — oder `null`, wenn es für sie (noch) keine
 * Beschriftung gibt.
 *
 * `null` statt eines Ersatztextes, weil beide Aufrufer verschiedenes damit tun:
 * die Oberfläche zeigt notgedrungen die rohe Kennung, der Prüf-Lauf wird rot.
 * Ein „unbekannt"-Text an dieser Stelle hätte die Lücke unsichtbar gemacht.
 */
export function auditEntryLabelKey(kategorie: string, aktion: string): string | null {
  switch (kategorie) {
    // ── Freigaben ────────────────────────────────────────────────────────────
    case "contact_approval": return "settings.childAuditKindContact";
    case "calendar_sub_approval":
      // 2944c #20: die Rücknahme ist dieselbe Art, sagt aber das Gegenteil.
      return aktion === "revoke_calendar_sub" ? "settings.childAuditKindCalendarSubRevoked" : "settings.childAuditKindCalendarSub";
    case "space_join_approval": return "settings.childAuditKindSpaceJoin";
    case "group_join_approval": return "settings.childAuditKindGroupJoin";
    case "group_create_approval": return "settings.childAuditKindGroupCreate";
    case "calendar_invite_approval": return "settings.childAuditKindCalendarInvite"; // 4175

    // ── Die zwölf Verwalter-Einstellungen (GUARDIAN_SETTING_CATEGORIES) ──────
    // Sie laufen alle durch denselben Endpunkt (`/child-settings/update`), der
    // die Kategorie aus dem Auftrag übernimmt — welche es gibt, entscheidet
    // also der Client. Kommt dort eine dazu, muss sie hier mit dazu.
    case "language": return "settings.childAuditKindLanguage";
    case "start_screen": return "settings.childAuditKindStartScreen";
    case "notifications": return "settings.childAuditKindNotifications";
    case "quiet_hours": return "settings.childAuditKindQuietHours";
    case "visible_spaces": return "settings.childAuditKindVisibleSpaces";
    case "fsk": return "settings.childAuditKindFsk";
    case "room_likes": return "settings.childAuditKindRoomLikes";
    case "call_votes": return "settings.childAuditKindCallVotes";
    case "world": return "settings.childAuditKindWorld";
    case "calls": return "settings.childAuditKindCalls";
    case "allow_links": return "settings.childAuditKindAllowLinks";
    case "space_search": return "settings.childAuditKindSpaceSearch";
    case "strangers": return "settings.childAuditKindStrangers";
    case "rewards": return "settings.childAuditKindRewards";

    // ── Konto-Anker ─────────────────────────────────────────────────────────
    // Der Verwalter hat den Anker seines Kindes geholt
    // (`/child-settings/account-anchor`). Er heißt in der App durchgängig
    // „Konto-Anker" (settings.fskAnchorTitle); beim ersten Abruf wird er
    // angelegt, danach nur noch gelesen — das sind zwei verschiedene Aussagen.
    case "konto":
      if (aktion === "account_anchor_created") return "settings.childAuditKindAnchorCreated";
      if (aktion === "account_anchor_read") return "settings.childAuditKindAnchorRead";
      return null;

    // ── Die Verknüpfung wurde gelöst ────────────────────────────────────────
    // Zwei Wege, und sie sagen Verschiedenes: ab FSK 12 entfernt das Kind seinen
    // Verwalter selbst (`/child-settings/remove-guardian`, 987h), und der
    // Verwalter kann sich in jedem Alter selbst herausnehmen (`/child-unlink`,
    // seit 1353j ebenfalls mit Zeile — vorher stand im Verlauf des Kindes
    // nichts darüber). Ein dritter Vorgang bekäme mit einer dieser beiden
    // Beschriftungen eine FALSCHE Aussage und bleibt darum ohne, bis er hier
    // benannt wird.
    case "guardian_link":
      if (aktion === "removed_by_child") return "settings.childAuditKindGuardianRemoved";
      if (aktion === "removed_by_guardian") return "settings.childAuditKindGuardianLeft";
      return null;

    case "export": return "settings.childAuditKindExport";

    // ── Altlasten ───────────────────────────────────────────────────────────
    // Geschrieben wird beides nicht mehr (`visibility` seit 469, der
    // Online-Status ist weg); in Bestands-Zeilen kann es aber noch liegen, und
    // ohne Fall stünde dort die rohe Kennung. `guardian_access` behält seinen
    // weichen Rückfall: welche Aktionen alte Zeilen tragen, weiß heute niemand.
    case "visibility": return "settings.childAuditKindVisibility";
    case "guardian_access":
      return aktion === "deactivated"
        ? "settings.childAuditKindGuardianAccessOff"
        : "settings.childAuditKindGuardianAccessOn";

    default: return null;
  }
}

/** Die fertige Beschriftung. Ohne Zuordnung bleibt nur die rohe Kennung. */
export function auditEntryLabel(t: AuditTranslateFn, kategorie: string, aktion: string): string {
  const key = auditEntryLabelKey(kategorie, aktion);
  return key === null ? kategorie : t(key);
}
