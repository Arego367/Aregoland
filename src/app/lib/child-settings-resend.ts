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
import { readLocal, readLocalList, writeLocalList, localKey } from "@/app/lib/local-store";
import { loadLinkedChildren, loadChildProfiles, getChildPublicKey } from "@/app/lib/guardian-children";
import { sendGuardianSettingToChildDevices } from "@/app/lib/guardian-settings-send";
import { encryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { sendChildProfileDelivery, waitingGuardianDeliveries, waitingDeliveryKeys, childProfileDeliveryKey, GUARDIAN_DELIVERIES_CHANGED_EVENT } from "@/app/lib/guardian-delivery-outbox";
import { CHILD_GUARDIAN_SETTINGS_KEY, CHILD_VISIBLE_SPACES_KEY, MIRROR_SETTING_KEYS } from "@/app/lib/guardian-mirror";
import { pickByChildAlias } from "@/app/lib/child-device-aliases";
import { GUARDIAN_FSK_LEVELS } from "@/app/auth/fsk";
import { parseGuardianRewardSetting, guardianRewardPayload } from "@/app/lib/task-rewards";

/** Vorgemerkte Kind-Gruppen (Geräte-ID des ältesten Kind-Geräts). */
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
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
  const ok = writeLocalList(PENDING_KEY, ids);
  // 1979c: the family tab counts marked devices as waiting — it has to re-read
  // when a marker comes or goes, exactly as when a held package does.
  if (typeof window !== "undefined") {
    try { window.dispatchEvent(new Event(GUARDIAN_DELIVERIES_CHANGED_EVENT)); } catch { /* noop */ }
  }
  return ok;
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
 * 1979c: Which of these child devices still wait for a re-delivery — their own
 * `dev:` marker, or the group marker of their child. The waiting notice in the
 * family tab adds these to the devices with a held package; before, a device
 * without a key was counted nowhere, and the notice disappeared while it still
 * had nothing (1979b section 3).
 */
export function devicesAwaitingResend(childDeviceIds: readonly string[]): Set<string> {
  const pending = new Set(readList());
  const out = new Set<string>();
  if (!pending.size) return out;
  for (const id of childDeviceIds) {
    if (pending.has(DEVICE_PREFIX + id) || pending.has(groupIdOfDevice(id))) out.add(id);
  }
  return out;
}

/**
 * 1979c: The devices the guardian's „not arrived yet" counts for settings —
 * a held `setting:` package past its grace, or a re-delivery marker. The one
 * place that number is made; the family tab only renders it.
 */
export function settingDevicesWaiting(childDeviceIds: readonly string[], now: number = Date.now()): Set<string> {
  return new Set([
    ...waitingGuardianDeliveries(childDeviceIds, "setting:", now).devices,
    ...devicesAwaitingResend(childDeviceIds),
  ]);
}

/**
 * 1979e: WHICH settings are on their way — the categories, not a device count
 * (0.1.88). The one place the guardian's row mark is decided; the family tab
 * only renders it.
 *
 * Two sources, and they are one state from the guardian's side (0.1.88 §4):
 * a held `setting:<kategorie>` package past its grace („sent, not acknowledged
 * yet"), and every category the mirror holds for a device that is marked for
 * re-delivery („no key yet, nothing sent at all"). He cannot tell the two
 * apart, he does not need to, and the difference is a fact about his child's
 * device (**P18**) — so both carry the same mark and neither carries a reason.
 *
 * `childGroupId` is the child PERSON, under whose identifier the mirror lies;
 * `childDeviceIds` are its devices, which is where a held package hangs.
 */
export function settingCategoriesWaiting(
  childGroupId: string,
  childDeviceIds: readonly string[],
  now: number = Date.now(),
): Set<string> {
  const out = new Set<string>();
  for (const key of waitingDeliveryKeys(childDeviceIds, "setting:", now)) {
    out.add(key.slice("setting:".length));
  }
  if (devicesAwaitingResend(childDeviceIds).size) {
    for (const kategorie of heldSettingCategories(childGroupId)) out.add(kategorie);
  }
  return out;
}

/**
 * 1979e: Ist das Kind-Profil (Name, Bild, Adressen) noch unterwegs? Dieselben
 * zwei Quellen wie {@link settingCategoriesWaiting}, und aus derselben Sicht
 * EIN Zustand: eine gehaltene `childprofile:`-Zustellung, oder ein Gerät, das
 * vorgemerkt ist, während hier ein Profil liegt — ohne Schlüssel wurde für es
 * nie eines eingereiht.
 */
export function profileWaiting(
  childGroupId: string,
  childDeviceIds: readonly string[],
  now: number = Date.now(),
): boolean {
  const held = waitingDeliveryKeys(childDeviceIds, "childprofile:", now);
  if (childDeviceIds.some((id) => held.has(childProfileDeliveryKey(id)))) return true;
  if (!devicesAwaitingResend(childDeviceIds).size) return false;
  const profiles = loadChildProfiles();
  return !!(profiles[childGroupId] ?? childDeviceIds.map((id) => profiles[id]).find(Boolean));
}

/**
 * Baut aus dem verwalter-seitig gehaltenen Zustand die Liste der zuzustellenden
 * Einstellungen. Die Payload-Form muss zu `applyGuardianSetting` (Kind-Seite)
 * passen: Klartext-String bei Sprache/Startseite/Welt, `"true"`/`"false"` bei den
 * Schaltern, JSON bei Benachrichtigungen/Ruhezeiten/Kalender-Layern.
 *
 * 1979d: `incomplete` says that the held entry carries a value this builder
 * could not turn into a payload. A marker is only removed once everything it
 * stood for has gone out — so an incomplete build never clears one. Before,
 * such a value simply produced nothing, and „nothing built" read as „nothing
 * held": the „no list" of the calendar layers (`null`, 1774d) was lost that way.
 */
function buildSettingPayloads(
  childGroupId: string,
): {
  payloads: Array<{ kategorie: string; payload: string; extra?: Record<string, unknown>; at?: string }>;
  incomplete: boolean;
  /** 1979e: held categories that produced no payload — still on their way. */
  unbuilt: string[];
} {
  const out: Array<{ kategorie: string; payload: string; extra?: Record<string, unknown>; at?: string }> = [];
  let held: Record<string, unknown> = {};
  try {
    const map = JSON.parse(readLocal(CHILD_GUARDIAN_SETTINGS_KEY) ?? "{}");
    // 1601: Der Verwalter legt seine Werte unter der Kennung ab, die auf der
    // Kind-Seite gerade offen war — das ist NICHT zwingend der Gruppen-Vertreter.
    // Ohne den Rückfall über die Geschwister-Geräte fände das Nachliefern bei
    // einem Kind mit mehreren Geräten schlicht nichts und meldete „nichts zu tun".
    const entry = map && typeof map === "object"
      ? (map[childGroupId] ?? deviceIdsOf(childGroupId).map((id) => map[id]).find(Boolean))
      : null;
    if (entry && typeof entry === "object") held = entry as Record<string, unknown>;
  } catch { /* kaputter Speicher → nichts nachzuliefern */ }

  const built = new Set<string>();
  // 2950e: the moment the guardian SET it (`_at`), not the moment of this
  // re-delivery. Sent as „now", an old held value outranked a newer change
  // the child already had (stale protection compares the signed stamps), and
  // after a device replacement the stale mirror won.
  const setAt = held._at && typeof held._at === "object" ? held._at as Record<string, unknown> : {};
  const push = (kategorie: string, payload: string, extra?: Record<string, unknown>) => {
    const stamp = setAt[kategorie];
    const at = typeof stamp === "string" && Number.isFinite(Date.parse(stamp)) ? stamp : undefined;
    out.push({ kategorie, payload, ...(extra ? { extra } : {}), ...(at ? { at } : {}) });
    built.add(kategorie);
  };

  if (typeof held.language === "string" && held.language) push("language", held.language);
  if (typeof held.start_screen === "string" && held.start_screen) push("start_screen", held.start_screen);
  if (held.notifications && typeof held.notifications === "object") push("notifications", JSON.stringify(held.notifications));
  if (held.quiet_hours && typeof held.quiet_hours === "object") push("quiet_hours", JSON.stringify(held.quiet_hours));
  if (typeof held.room_likes === "boolean") push("room_likes", String(held.room_likes));
  // 556: upvoting questions in a house call.
  if (typeof held.call_votes === "boolean") push("call_votes", String(held.call_votes));
  if (typeof held.world === "string" && held.world) push("world", held.world);
  if (typeof held.allow_links === "boolean") push("allow_links", String(held.allow_links));
  // 1707: „Häuser finden" fehlte hier — nach einem Geräte-Ersatz stand der
  // Schalter beim Kind wieder auf seiner Vorgabe, obwohl ein Verwalter ihn
  // gesetzt hatte, und niemand erfuhr es.
  if (typeof held.space_search === "boolean") push("space_search", String(held.space_search));
  if (typeof held.strangers === "boolean") push("strangers", String(held.strangers));
  // 2944q: the weekly reward, read as strictly as the child reads it — a held
  // value it would refuse is not sent and stays `unbuilt` (1979d).
  const rewardsHeld = held.rewards !== undefined && held.rewards !== null ? parseGuardianRewardSetting(held.rewards) : null;
  if (rewardsHeld) push("rewards", guardianRewardPayload(rewardsHeld));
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
    // 2950f: every level a guardian may set ({@link GUARDIAN_FSK_LEVELS}).
    if ((GUARDIAN_FSK_LEVELS as readonly unknown[]).includes(level) && typeof fskTs === "string" && fskTs) {
      push("fsk", JSON.stringify({ level, ts: fskTs }), { fsk_level: level });
    } else if (level === 12) {
      // 2990: a 12 held from the time the guardian still set it. The server took
      // it then and the child decides itself from 12 on — there is nothing to
      // send (the server refuses 12 from a guardian now). Counted as done, or
      // the entry would stay incomplete and its marker would never clear.
      built.add("fsk");
    }
  }

  // 1979d: every category the entry holds must have produced its payload.
  // `null`/`undefined` is „not held" — the mirror never stores a `null` value
  // for these keys (`writeGuardianSettingsMirror` skips `undefined`).
  let incomplete = false;
  const unbuilt: string[] = [];
  for (const key of MIRROR_SETTING_KEYS) {
    const value = held[key];
    if (value !== undefined && value !== null && !built.has(key)) { incomplete = true; unbuilt.push(key); }
  }

  // Sichtbare Kalender-Layer liegen in einem eigenen Topf (2.5.18).
  // 1979d: … und „keine Liste" ist ein Wert. `putSpaces` löscht die Liste unter
  // jeder Kennung des Kindes und lässt den Stempel `_at.visible_spaces` im
  // Einstellungs-Eintrag stehen — Stempel ohne Liste heißt also „keine Liste",
  // und die reist als `"null"`, genau wie auf dem Live-Weg. Ohne Stempel und ohne
  // Liste hat nie jemand etwas gesetzt.
  try {
    const map = JSON.parse(readLocal(CHILD_VISIBLE_SPACES_KEY) ?? "{}");
    const ids = pickByChildAlias<unknown>(map && typeof map === "object" ? map : null, childGroupId);
    const stamps = held._at && typeof held._at === "object" ? held._at as Record<string, unknown> : {};
    if (Array.isArray(ids)) push("visible_spaces", JSON.stringify(ids));
    else if (ids !== undefined) { incomplete = true; unbuilt.push("visible_spaces"); } // etwas liegt da, aber keine Liste
    else if (typeof stamps.visible_spaces === "string" && stamps.visible_spaces) push("visible_spaces", "null");
  } catch {
    incomplete = true; // kaputter Speicher: ob eine Liste gehalten war, ist unbekannt
  }

  return { payloads: out, incomplete, unbuilt };
}

/**
 * 1979e: The categories a marked device still has to receive — everything the
 * guardian holds for this child, built or not.
 *
 * A `dev:` marker means „this device got NOTHING yet", not „this one setting":
 * it is set where no key was known, so every held category is still on its way
 * to it. That is why the guardian's row mark is read off the held mirror and
 * not off the marker.
 */
function heldSettingCategories(childGroupId: string): string[] {
  const { payloads, unbuilt } = buildSettingPayloads(childGroupId);
  return [...new Set([...payloads.map((p) => p.kategorie), ...unbuilt])];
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
/** 2943 D14: returns the devices the profile did NOT go to, so they stay marked. */
async function resendChildProfile(guardianId: string, childGroupId: string, deviceIds: string[]): Promise<string[]> {
  const profiles = loadChildProfiles();
  // 1601: Wie bei den Einstellungen liegt das Profil unter der Kennung, die auf
  // der Kind-Seite offen war — bei mehreren Geräten nicht zwingend die der Gruppe.
  const profile = profiles[childGroupId] ?? deviceIds.map((id) => profiles[id]).find(Boolean);
  if (!profile) return [];
  const profileJson = JSON.stringify(profile);
  const missed: string[] = [];
  for (const deviceId of deviceIds) {
    const key = getChildPublicKey(deviceId);
    if (!key) { missed.push(deviceId); continue; }
    try {
      const cipher = await encryptGuardianSettingPayload(deviceId, key, profileJson);
      sendChildProfileDelivery({
        childId: deviceId,
        from: guardianId,
        encryptedProfile: cipher,
        updatedAt: typeof profile.updatedAt === "string" ? profile.updatedAt : "",
      });
    } catch { missed.push(deviceId); /* Schlüssel unbrauchbar → Merker bleibt, nächster Versuch später */ }
  }
  return missed;
}

/**
 * Arbeitet die Vormerkungen ab. Solange kein Schlüssel vorliegt, bleibt ein
 * Merker stehen und der Backoff-Treiber versucht es erneut. Ein Kind/Gerät, das
 * gar nicht mehr in der Verwalter-Liste steht (Verknüpfung gelöst), fällt heraus.
 *
 * 1601: Ein Merker mit `dev:`-Vorsatz meint genau EIN Gerät (siehe Kopf). Er
 * liefert denselben gehaltenen Zustand nach, nur eben nicht an die ganze Gruppe —
 * sonst weckte jeder Takt auch die Geräte, die längst alles haben.
 *
 * 1979d: A marker goes only once everything it stood for has gone out. Every
 * device that did not get EVERY payload (no key, a failed send) keeps its own
 * `dev:` marker; an incomplete build (a held value that cannot be represented)
 * keeps the marker as it is. Before, one delivered category was enough to clear
 * it, and an empty build — the „no list" — cleared it as „nothing held".
 */
// 2943 D12: one run at a time. Callers fire from several places (the child's
// pull, the backoff tick, presence); two runs in parallel sent everything twice
// and the later `writeList` overwrote what the other had kept. A call during a
// run asks for exactly one more run after it.
let resendRun: Promise<void> | null = null;
let resendAgain = false;

export function flushChildSettingsResend(): Promise<void> {
  if (resendRun) { resendAgain = true; return resendRun; }
  resendRun = (async () => {
    try {
      do { resendAgain = false; await runChildSettingsResend(); } while (resendAgain);
    } finally {
      resendRun = null;
    }
  })();
  return resendRun;
}

async function runChildSettingsResend(): Promise<void> {
  const pending = readList();
  if (!pending.length) return;
  const identity = loadIdentity();
  if (!identity) return;
  const remaining: string[] = [];
  const keep = (entry: string) => { if (!remaining.includes(entry)) remaining.push(entry); };
  for (const eintrag of pending) {
    const nurGeraet = eintrag.startsWith(DEVICE_PREFIX) ? eintrag.slice(DEVICE_PREFIX.length) : null;
    const childGroupId = nurGeraet ? groupIdOfDevice(nurGeraet) : eintrag;
    const deviceIds = nurGeraet
      ? (loadLinkedChildren().some((c) => c.childId === nurGeraet) ? [nurGeraet] : [])
      : deviceIdsOf(eintrag);
    if (!deviceIds.length) continue; // Kind/Gerät nicht mehr verknüpft → Merker fällt weg
    if (!deviceIds.some((id) => getChildPublicKey(id))) {
      keep(eintrag); // Schlüssel noch nicht gelernt → später erneut
      continue;
    }
    const { payloads, incomplete } = buildSettingPayloads(childGroupId);
    // Geräte, die nicht ALLES bekommen haben. Ein Gerät ohne Schlüssel steht
    // hier über `undeliveredDevices` jeder Kategorie — und auch dann, wenn gar
    // nichts gehalten ist, damit das Profil unten es nicht still verliert.
    const missed = new Set<string>(deviceIds.filter((id) => !getChildPublicKey(id)));
    for (const { kategorie, payload, extra, at } of payloads) {
      // `hold: false`: die Liste wird unten GESCHRIEBEN, ein Merker mittendrin
      // wäre gleich wieder überschrieben — die Buchführung steht hier.
      const res = await sendGuardianSettingToChildDevices(identity, deviceIds, kategorie, "update", payload, extra, at, { hold: false });
      for (const id of res.undeliveredDevices) missed.add(id);
    }
    for (const id of await resendChildProfile(identity.deviceId, childGroupId, deviceIds)) missed.add(id);
    if (incomplete) { keep(eintrag); continue; }
    // Nichts gehalten und kein Gerät ohne Schlüssel → erledigt. Sonst bekommt
    // jedes Gerät, das nicht alles hat, seinen eigenen Merker; ein `dev:`-Merker
    // ist damit genau dann erledigt, wenn sein Gerät alles bekommen hat.
    for (const id of missed) keep(DEVICE_PREFIX + id);
  }
  // 2943 D12: markers written while this run awaited (a new setting without a
  // key, Support #126 class) are not ours to drop — keep them.
  for (const added of readList()) if (!pending.includes(added)) keep(added);
  writeList(remaining);
}
