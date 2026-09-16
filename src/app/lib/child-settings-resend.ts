/**
 * Nachliefern nach einem Kind-Geräte-Ersatz (876p, Card 2.5.20).
 *
 * Hat der Verwalter das verlorene Handy seines Kindes durch ein neues ersetzt,
 * steht dort die Identität wieder — aber die von IHM gesetzten Einstellungen
 * (Sprache, Startseite, Benachrichtigungen, Ruhezeiten, sichtbare Kalender-Layer,
 * „Gefällt mir", Welt, Links) und das Kind-Profil fehlen. Ein bloßes erneutes
 * Flushen der Outbox hilft nicht: `guardian-delivery-outbox` hält nur NICHT
 * quittierte Pakete, und das alte (jetzt tote) Gerät hatte alles quittiert — die
 * Outbox ist leer, und der Kind-Pull beim Verbinden findet nichts.
 *
 * Darum wird der gehaltene Zustand NEU eingereiht. Der Haken dabei: Verschlüsseln
 * geht erst, wenn der Verwalter den Identitäts-Schlüssel des NEUEN Geräts kennt
 * (`getChildPublicKey`) — den lernt er erst, wenn beide gleichzeitig online waren
 * (Anwesenheits-Signal / `contact_reverse` nach `child_linked`). Ein einmaliger
 * Versuch direkt nach dem Koppeln ginge also ins Leere. Deshalb hier ein
 * dauerhafter Merker (überlebt Neustart) + Wiederholung im bestehenden
 * Backoff-Treiber (`App.tsx`), bis es geklappt hat.
 *
 * EISERNE REGEL: nichts davon berührt den Server als Speicher — der Merker liegt
 * lokal beim Verwalter, die Zustellung läuft E2E-verschlüsselt über denselben
 * Relay-/Hold-und-Pull-Weg wie jede andere Verwalter-Einstellung.
 *
 * ── Zweiter Anlass: der Verwalter ändert etwas, BEVOR er den Schlüssel hat ──
 *
 * Support #126 (Aras): frisch verknüpfte Kinder, danach Name und Altersfreigabe
 * gesetzt — beim Kind kam nichts an. Derselbe Haken wie oben, nur früher: direkt
 * nach dem Verknüpfen kennt der Verwalter den Identitäts-Schlüssel des Kind-Geräts
 * oft noch nicht. Bis dahin fiel dieses Gerät im Sende-Weg still heraus (kein
 * Klartext-Rückfall — richtig) und wurde NIRGENDS vorgemerkt (falsch): die
 * Änderung war damit für immer weg, und der Verwalter erfuhr es nicht. Jetzt
 * merkt der Sende-Weg genau diese Geräte hier vor.
 *
 * Darum kennt der Merker zwei Formen — und das ist kein Schnörkel, sondern der
 * Unterschied zwischen den beiden Anlässen:
 *   • `<gruppen-id>`      → das GANZE Kind neu beliefern (Geräte-Ersatz, 876p).
 *   • `dev:<geräte-id>`   → nur DIESES eine Gerät nachliefern (Support #126).
 * Ohne die Trennung träfe man beim Nachliefern entweder zu viel (jeder Takt weckt
 * alle Geräte erneut) oder zu wenig (ein Gerät, das nicht der Gruppen-Vertreter
 * ist, fiele ganz heraus).
 */

import { loadIdentity } from "@/app/auth/identity";
import { readLocalList, writeLocalList, localKey } from "@/app/lib/local-store";
import { loadLinkedChildren, loadChildProfiles, getChildPublicKey } from "@/app/lib/guardian-children";
import { sendGuardianSettingToChildDevices } from "@/app/lib/guardian-settings-send";
import { encryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { sendGuardianDelivery, childProfileDeliveryKey } from "@/app/lib/guardian-delivery-outbox";
import { CHILD_GUARDIAN_SETTINGS_KEY, CHILD_VISIBLE_SPACES_KEY } from "@/app/lib/guardian-mirror";

/** Vorgemerkte Kind-Gruppen (Geräte-ID des ältesten Kind-Geräts). */
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Modul.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const CHILD_RESEND_PENDING_KEY = localKey("aregoland_child_resend_pending", {
  stays: "transport",
  why: "Merker des Verwalters, welche Kind-Geräte die Einstellungen noch nachgeliefert bekommen.",
});
const PENDING_KEY = CHILD_RESEND_PENDING_KEY;
// Die zwei Spiegel-Ablagen sind seit 1707 in `guardian-mirror.ts` deklariert —
// dort, wo sie reisen. Hier nur weitergereicht, damit die Leser nicht wandern.
export { CHILD_GUARDIAN_SETTINGS_KEY, CHILD_VISIBLE_SPACES_KEY };
/** Vorsatz eines Merkers, der nur EIN Gerät meint (siehe Kopf). */
const DEVICE_PREFIX = "dev:";

function readList(): string[] {
  return readLocalList<string>(PENDING_KEY).filter((x): x is string => typeof x === "string" && !!x);
}

/**
 * 1445: `false` = die Vormerkung liegt nicht dauerhaft da. Sie bleibt diese
 * Sitzung über in Reichweite (Nachhol-Brett in `local-store.ts`), damit
 * `hasChildSettingsResend()` nicht „nichts offen" meldet.
 */
function writeList(ids: string[]): boolean {
  return writeLocalList(PENDING_KEY, ids);
}

function markEntry(entry: string): boolean {
  const ids = readList();
  if (ids.includes(entry)) return true;
  return writeList([...ids, entry]);
}

/** Merkt vor: für dieses Kind muss der gehaltene Zustand neu zugestellt werden. */
export function markChildForSettingsResend(childGroupId: string): boolean {
  if (!childGroupId) return false;
  return markEntry(childGroupId);
}

/**
 * 1601: Merkt EIN Gerät des Kindes vor — für den Fall, dass der Verwalter etwas
 * gesetzt hat, bevor er dessen Identitäts-Schlüssel kannte (frisch verknüpft,
 * Support #126). Getrennt vom Gruppen-Merker, damit der Nachliefer-Takt nicht
 * jedes Mal alle Geräte des Kindes weckt: erreichte Geräte sind fertig, nur das
 * eine wartet weiter. Der Merker fällt, sobald das Gerät beliefert wurde oder
 * nicht mehr verknüpft ist.
 */
export function markChildDeviceForResend(childDeviceId: string): boolean {
  if (!childDeviceId) return false;
  return markEntry(DEVICE_PREFIX + childDeviceId);
}

/** Liegt Nachliefer-Arbeit an? Treiber-Vorabprüfung (kein Aufwand ohne Arbeit). */
export function hasChildSettingsResend(): boolean {
  return readList().length > 0;
}

/**
 * Baut aus dem verwalter-seitig gehaltenen Zustand die Liste der zuzustellenden
 * Einstellungen. Die Payload-Form muss zu `applyGuardianSetting` (Kind-Seite)
 * passen: Klartext-String bei Sprache/Startseite/Welt, `"true"`/`"false"` bei den
 * Schaltern, JSON bei Benachrichtigungen/Ruhezeiten/Kalender-Layern.
 */
function buildSettingPayloads(
  childGroupId: string,
): Array<{ kategorie: string; payload: string; extra?: Record<string, unknown> }> {
  const out: Array<{ kategorie: string; payload: string; extra?: Record<string, unknown> }> = [];
  let held: Record<string, unknown> = {};
  try {
    const map = JSON.parse(localStorage.getItem(CHILD_GUARDIAN_SETTINGS_KEY) ?? "{}");
    // 1601: Der Verwalter legt seine Werte unter der Kennung ab, die auf der
    // Kind-Seite gerade offen war — das ist NICHT zwingend der Gruppen-Vertreter.
    // Ohne den Rückfall über die Geschwister-Geräte fände das Nachliefern bei
    // einem Kind mit mehreren Geräten schlicht nichts und meldete „nichts zu tun".
    const entry = map && typeof map === "object"
      ? (map[childGroupId] ?? deviceIdsOf(childGroupId).map((id) => map[id]).find(Boolean))
      : null;
    if (entry && typeof entry === "object") held = entry as Record<string, unknown>;
  } catch { /* kaputter Speicher → nichts nachzuliefern */ }

  if (typeof held.language === "string" && held.language) out.push({ kategorie: "language", payload: held.language });
  if (typeof held.start_screen === "string" && held.start_screen) out.push({ kategorie: "start_screen", payload: held.start_screen });
  if (held.notifications && typeof held.notifications === "object") out.push({ kategorie: "notifications", payload: JSON.stringify(held.notifications) });
  if (held.quiet_hours && typeof held.quiet_hours === "object") out.push({ kategorie: "quiet_hours", payload: JSON.stringify(held.quiet_hours) });
  if (typeof held.room_likes === "boolean") out.push({ kategorie: "room_likes", payload: String(held.room_likes) });
  if (typeof held.world === "string" && held.world) out.push({ kategorie: "world", payload: held.world });
  if (typeof held.allow_links === "boolean") out.push({ kategorie: "allow_links", payload: String(held.allow_links) });
  // 1707: „Häuser finden" fehlte hier — nach einem Geräte-Ersatz stand der
  // Schalter beim Kind wieder auf seiner Vorgabe, obwohl ein Verwalter ihn
  // gesetzt hatte, und niemand erfuhr es.
  if (typeof held.space_search === "boolean") out.push({ kategorie: "space_search", payload: String(held.space_search) });
  // 1601: Die Altersfreigabe fehlte hier — sie war die einzige Verwalter-Vorgabe,
  // die gar nicht nachgeliefert wurde. Sie reist anders als die übrigen: der Wert
  // verschlossen als `{level, ts}` (den Zeitstempel braucht der Stale-Schutz beim
  // Kind, 694), die blanke Stufe zusätzlich als Klartext-Feld `fsk_level` für den
  // server-autoritativen Anker. Der Zeitstempel ist der des SETZENS und wandert
  // deshalb mit dem gehaltenen Wert — ein frisch erfundener machte einen alten
  // Auftrag künstlich jung und höbe den Stale-Schutz aus.
  const fskHeld = held.fsk;
  if (fskHeld && typeof fskHeld === "object") {
    const level = (fskHeld as { level?: unknown }).level;
    const fskTs = (fskHeld as { ts?: unknown }).ts;
    if ((level === 0 || level === 6) && typeof fskTs === "string" && fskTs) {
      out.push({ kategorie: "fsk", payload: JSON.stringify({ level, ts: fskTs }), extra: { fsk_level: level } });
    }
  }

  // Sichtbare Kalender-Layer liegen in einem eigenen Topf (2.5.18).
  try {
    const map = JSON.parse(localStorage.getItem(CHILD_VISIBLE_SPACES_KEY) ?? "{}");
    const ids = map && typeof map === "object" ? map[childGroupId] : null;
    if (Array.isArray(ids)) out.push({ kategorie: "visible_spaces", payload: JSON.stringify(ids) });
  } catch { /* kaputter Speicher → Layer-Whitelist bleibt aus */ }

  return out;
}

/** Alle Geräte-IDs eines Kindes aus dem Verwalter-Cache (Gruppe = ältestes Gerät). */
function deviceIdsOf(childGroupId: string): string[] {
  return loadLinkedChildren()
    .filter((c) => (c.groupId ?? c.childId) === childGroupId)
    .map((c) => c.childId);
}

/** Zu welchem Kind-MENSCHEN gehört dieses Gerät? (Gruppen-Kennung, sonst es selbst) */
function groupIdOfDevice(childDeviceId: string): string {
  const c = loadLinkedChildren().find((x) => x.childId === childDeviceId);
  return c?.groupId ?? childDeviceId;
}

/**
 * Stellt das gehaltene Kind-Profil (Name/Bild, 368i) erneut zu — eigener Weg, weil
 * es nicht über `/child-settings/update` läuft, sondern als E2E-Paket in der
 * Hold-und-Pull-Outbox liegt. Anders als der Speichern-Knopf auf der Kind-Seite
 * geht es hier an ALLE Geräte des Kindes, nicht nur an das Repräsentanten-Gerät.
 */
async function resendChildProfile(guardianId: string, childGroupId: string, deviceIds: string[]): Promise<void> {
  const profiles = loadChildProfiles();
  // 1601: Wie bei den Einstellungen liegt das Profil unter der Kennung, die auf
  // der Kind-Seite offen war — bei mehreren Geräten nicht zwingend die der Gruppe.
  const profile = profiles[childGroupId] ?? deviceIds.map((id) => profiles[id]).find(Boolean);
  if (!profile) return;
  const profileJson = JSON.stringify(profile);
  for (const deviceId of deviceIds) {
    const key = getChildPublicKey(deviceId);
    if (!key) continue;
    try {
      const cipher = await encryptGuardianSettingPayload(deviceId, key, profileJson);
      sendGuardianDelivery(deviceId, childProfileDeliveryKey(deviceId), {
        type: "child_profile_sync",
        child_id: deviceId,
        from: guardianId,
        encrypted_profile: cipher,
      });
    } catch { /* Schlüssel unbrauchbar → Gerät fällt weg, nächster Versuch später */ }
  }
}

/**
 * Arbeitet die Vormerkungen ab. Ein Merker wird erst ausgetragen, wenn mindestens
 * ein Ziel-Gerät erreicht wurde — solange kein Schlüssel vorliegt, bleibt er
 * stehen und der Backoff-Treiber versucht es erneut. Ein Kind/Gerät, das gar
 * nicht mehr in der Verwalter-Liste steht (Verknüpfung gelöst), fällt heraus.
 *
 * 1601: Ein Merker mit `dev:`-Vorsatz meint genau EIN Gerät (siehe Kopf). Er
 * liefert denselben gehaltenen Zustand nach, nur eben nicht an die ganze Gruppe —
 * sonst weckte jeder Takt auch die Geräte, die längst alles haben.
 */
export async function flushChildSettingsResend(): Promise<void> {
  const pending = readList();
  if (!pending.length) return;
  const identity = loadIdentity();
  if (!identity) return;
  const remaining: string[] = [];
  for (const eintrag of pending) {
    const nurGeraet = eintrag.startsWith(DEVICE_PREFIX) ? eintrag.slice(DEVICE_PREFIX.length) : null;
    const childGroupId = nurGeraet ? groupIdOfDevice(nurGeraet) : eintrag;
    const deviceIds = nurGeraet
      ? (loadLinkedChildren().some((c) => c.childId === nurGeraet) ? [nurGeraet] : [])
      : deviceIdsOf(eintrag);
    if (!deviceIds.length) continue; // Kind/Gerät nicht mehr verknüpft → Merker fällt weg
    if (!deviceIds.some((id) => getChildPublicKey(id))) {
      remaining.push(eintrag); // Schlüssel noch nicht gelernt → später erneut
      continue;
    }
    let anyDelivered = false;
    for (const { kategorie, payload, extra } of buildSettingPayloads(childGroupId)) {
      const res = await sendGuardianSettingToChildDevices(identity, deviceIds, kategorie, "update", payload, extra);
      if (res.delivered > 0) anyDelivered = true;
    }
    await resendChildProfile(identity.deviceId, childGroupId, deviceIds);
    // 1601: Ein Gerät der Gruppe, dessen Schlüssel WEITERHIN fehlt, bekommt seinen
    // eigenen Merker. Ohne ihn fiel es hier durch: der Gruppen-Merker wurde
    // ausgetragen, sobald IRGENDEIN Gerät beliefert war — das stumme fiel damit
    // aus jeder Wiederholung heraus, und niemand merkte es.
    // Achtung: über `remaining` und nicht über `markEntry` — die Liste wird unten
    // GESCHRIEBEN, ein Eintrag mittendrin wäre gleich wieder überschrieben.
    for (const id of deviceIds) {
      if (getChildPublicKey(id)) continue;
      const merker = DEVICE_PREFIX + id;
      if (!remaining.includes(merker)) remaining.push(merker);
    }
    // Nichts gehalten (Verwalter hat nie etwas gesetzt) → nichts nachzuliefern,
    // der Merker ist erledigt. Sonst erst austragen, wenn wirklich etwas ankam.
    if (anyDelivered || buildSettingPayloads(childGroupId).length === 0) continue;
    if (!remaining.includes(eintrag)) remaining.push(eintrag);
  }
  writeList(remaining);
}
