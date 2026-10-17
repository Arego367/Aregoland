/**
 * Entsperr-Geheimnis — der Wert, gegen den dieses Konto lokal aufsperrt (1061).
 *
 * DAS LOCH, DAS DAS HIER SCHLIESST: Bis hierher entsperrten Sperrbildschirm,
 * Notknopf, „Gerät entfernt" und das versteckte Profil gegen den `eudi_hash`.
 * Der ist aber der ÖFFENTLICHE Konto-Anker: er geht im Klartext an den Server
 * (`/eudi/register`) und liegt dort dauerhaft (`user_auth.eudi_hash`,
 * `eudi_identity_link.eudi_hash`). Der Server kannte damit genau den Wert, der
 * die Tür aufmacht — jeder Sperr-Text, der „da kommt niemand rein, auch wir
 * nicht" sagte, war falsch (S7). Genau dieselbe Trennung hat der Krypto-Audit
 * 662 schon für das SCHLÜSSELMATERIAL gezogen (`account-secret.ts`); die Tür
 * war die letzte Stelle, an der der Anker noch etwas aufmachte.
 *
 * DAS MODELL (gleiche Bauform wie der Nest-Nachweis, `eudi-recovery.ts`):
 *  - `eudi_hash` bleibt, was er ist: der öffentliche Konto-Treffpunkt am Server
 *    (Geräte-Registry, Wiederherstellungs-Suche, Bann-Liste). Er macht nur keine
 *    Tür mehr auf.
 *  - Das Entsperr-Geheimnis ist ein eigener, frisch gewürfelter Wert (120 Bit,
 *    abtippbar). Er geht NIE an einen Server — hier muss auch gar nichts hinaus:
 *    die Prüfung ist rein lokal, es gibt nichts abzuleiten und nichts zu melden.
 *  - Zu den EIGENEN Geräten reist er über den Geräte-Abgleich (P2P, E2E mit dem
 *    Konto-Geheimnis — `unlock-secret-sync.ts`). Ein Konto, ein aufgeschriebener
 *    Wert, alle eigenen Geräte. Der Server kann diesen Kanal nicht öffnen.
 *  - Es ist NICHT der Nest-Nachweis. Der holt das ganze Konto auf ein fremdes
 *    Gerät; das hier macht nur eine Sperre auf. Ein Blick über die Schulter beim
 *    Aufsperren darf nicht das Konto kosten — darum zwei getrennte Werte.
 *
 * ÜBERGANG — niemand sperrt sich aus (harte Bedingung aus 1061a): Ein
 * Bestandsgerät hat noch kein eigenes Geheimnis, und der Mensch dort kennt nur
 * den alten Anker. Solange auf einem Gerät KEIN Entsperr-Geheimnis liegt, öffnet
 * der `eudi_hash` darum weiter. Sobald eins da ist, ist diese Tür zu — und der
 * Server kennt keinen Wert mehr, der aufmacht. Jede Stelle, die eine Sperre
 * SCHARF stellt, zeigt vorher ein Geheimnis und schreibt es fest (Aras' Regel
 * aus 1011c: nachgewiesener Besitz, nicht bloße Anwesenheit) — so schrumpft der
 * Übergang auf genau die Geräte, an denen noch nie eine Sperre eingeschaltet
 * wurde. Angelegt wird nur, was der Mensch im selben Moment auf dem Schirm hat:
 * ein still im Hintergrund gewürfeltes Geheimnis wäre kein Schutz, sondern eine
 * Falle — es macht den Übergangs-Weg zu, ohne dass jemand den neuen Wert kennt.
 * Darum würfelt `generateUnlockSecret()` nur, und erst `setUnlockSecret()`
 * schreibt fest; ein Abbruch im Dialog lässt nichts zurück.
 *
 * EHRLICHE GRENZE (S7): Der Wert liegt im Klartext auf dem Gerät — wie der
 * Nest-Nachweis und wie der Anker vorher. Er hält jeden auf, der den Knopf nur
 * drückt; er hält niemanden auf, der den Gerätespeicher direkt ausliest. Eine
 * Prüfsumme statt des Werts würde daran nichts ändern (wer den Speicher liest,
 * löscht ebenso gut das Sperr-Flag) — sie würde nur verhindern, dass der Mensch
 * seinen Wert je wieder nachschlagen kann.
 */

import { getEudiHash } from "@/app/auth/identity";
import {
  generateReadableSecret,
  formatReadableSecret,
  normalizeReadableSecret,
} from "@/app/auth/readable-secret";
import { writeLocal, readLocal, localKey } from "@/app/lib/local-store";

/** Der Wert selbst. Profil-lokal (`profiles.ts` tauscht alle `aregoland_*`-Schlüssel). */
const UNLOCK_SECRET_KEY = localKey("aregoland_unlock_secret", { travels: "pot", pot: "unlock_secret" });

/** LWW-Stempel des Geräte-Abgleichs (verwaltet die Sync-Engine über `atKey`). */
export const UNLOCK_SECRET_AT_KEY = localKey("aregoland_unlock_secret_at", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

/**
 * Lokale Änderung. Der Geräte-Abgleich hängt daran (`changeEvents`) und verteilt
 * den neuen Wert an die eigenen Geräte; die UI frischt daran ihre Anzeige auf.
 */
export const UNLOCK_SECRET_EVENT = "aregoland-unlock-secret-changed";

/**
 * Sitzungs-Halt für den Fall, dass localStorage nicht schreibbar ist (Quota).
 * Ohne ihn würde ein frisch erzeugtes Geheimnis sofort wieder verschwinden — der
 * Mensch hätte es abgeschrieben und käme trotzdem nicht mehr rein.
 */
let memoryFallbackSecret: string | null = null;

/** Das Entsperr-Geheimnis dieses Kontos auf diesem Gerät, oder null. */
export function getUnlockSecret(): string | null {
  // Through the door, not `localStorage` directly (3372i): a value the full
  // store refused lies on the door's shelf, and only `readLocal` sees it there.
  // Read raw, the OLD secret still on the disk won — the new one, just shown
  // and written down, did not open, and the old one still did.
  const normalized = normalizeReadableSecret(readLocal(UNLOCK_SECRET_KEY) ?? "");
  if (normalized) return normalized;
  return memoryFallbackSecret;
}

/**
 * Läuft dieses Gerät noch auf dem alten Anker? Dann liegt hier noch kein eigenes
 * Geheimnis, und der `eudi_hash` öffnet die Sperre — den kennt der Server. Die
 * Eingabefelder benennen deshalb den anderen Wert, und die Sperr-Texte
 * versprechen dann weniger (S7).
 */
export function isUnlockOnLegacyAnchor(): boolean {
  return getUnlockSecret() === null;
}

/**
 * Die Sackgasse: auf diesem Gerät liegt GAR KEIN Wert, gegen den eine Eingabe je
 * aufginge — weder ein eigenes Entsperr-Geheimnis noch der Übergangs-Anker. Das
 * ist genau die Negation von „`verifyUnlockInput` kann hier überhaupt Ja sagen".
 *
 * DIE EINE STELLE (1261): Dieselbe Bedingung wird an sechs Stellen gebraucht —
 * die beiden Wahrheits-Zeilen (`AccountLockedModal`, `LockScreen`) und die vier
 * Prüfungen in `app-lock-recovery.ts`, `AccountLockedModal.tryUnlock`,
 * `CloudDeviceBackupTab` und „Deine Profile" (`OwnProfilesSection`). Ausgeschrieben lief sie schon einmal
 * auseinander: die Wahrheits-Zeile über dem Feld hing nur an der HALBEN
 * Bedingung (`isUnlockOnLegacyAnchor()`) und versprach in dieser Lage weiter,
 * das Gerät sperre „noch mit deinem EUDI-Hash" auf — den es hier gar nicht mehr
 * gibt (S7). Wer eine siebte Stelle baut, ruft hier an, statt abzuschreiben.
 *
 * Der Anker wird getrimmt geprüft, genau wie in `verifyUnlockInput`: ein Anker
 * aus lauter Leerzeichen macht dort nichts auf, also ist er auch hier keiner.
 * Sonst wäre die Sackgasse nicht die Negation, sondern nur fast.
 */
export function hasNoUnlockValue(): boolean {
  if (getUnlockSecret() !== null) return false;
  return (getEudiHash() ?? "").trim().length === 0;
}

/** Schreibt den Wert und meldet die Änderung. Gibt die normalisierte Form zurück. */
function writeUnlockSecret(value: string, announce: boolean): string {
  const normalized = normalizeReadableSecret(value);
  // Nur greifen lassen, wenn der Speicher NICHT trägt. Sonst überlebte der Wert
  // ein Räumen des Speichers im selben Lauf (Profil-Wechsel, Konto-Wipe) und
  // machte weiter Türen auf, die schon zu einem anderen Konto gehören.
  // 1445: Der ehrliche Schreibweg wirft nicht mehr, er meldet — der Rückfall
  // in den Arbeitsspeicher hängt jetzt am Rückgabewert statt an einem `catch`.
  memoryFallbackSecret = writeLocal(UNLOCK_SECRET_KEY, normalized) ? null : normalized;
  if (announce && typeof window !== "undefined") {
    try { window.dispatchEvent(new Event(UNLOCK_SECRET_EVENT)); } catch { /* noop */ }
  }
  return normalized;
}

/**
 * Würfelt einen Wert, OHNE ihn zu übernehmen. Für den Einrichtungs-Dialog: er
 * zeigt den Vorschlag erst und lässt ihn abtippen; festgeschrieben wird er erst,
 * wenn der Mensch ihn wirklich hat. Ein Abbruch lässt so nichts zurück.
 */
export function generateUnlockSecret(): string {
  return generateReadableSecret();
}

/**
 * Übernimmt einen Wert — vom Einrichtungs-Dialog oder von einem eigenen Gerät
 * (Geräte-Abgleich, darum `unknown`). Meldet die Änderung: die Sync-Engine
 * verteilt sie an die Geschwister und schützt sich dabei selbst gegen das Echo
 * (sie merkt sich den Wert VOR dem Anwenden), und offene Einstellungs-Seiten
 * frischen ihre Anzeige auf.
 */
export function setUnlockSecret(value: unknown): void {
  if (typeof value !== "string") return;
  const normalized = normalizeReadableSecret(value);
  if (!normalized) return;
  if (getUnlockSecret() === normalized) return;
  writeUnlockSecret(normalized, true);
}

/** Zum Abschreiben: Vierer-Gruppen. Nie zum Vergleichen benutzen. */
export function formatUnlockSecret(value: string): string {
  return formatReadableSecret(value);
}

/**
 * DIE Prüfung für alle Entsperr-Stellen (Sperrbildschirm, Notknopf, „Gerät
 * entfernt", verstecktes Profil, eigenes Gerät entfernen).
 *
 * Liegt ein Entsperr-Geheimnis vor, zählt NUR das — der `eudi_hash` macht dann
 * nichts mehr auf, und der Server kennt keinen öffnenden Wert. Liegt keins vor
 * (Bestandsgerät), öffnet der alte Anker weiter, damit sich niemand aussperrt.
 */
export function verifyUnlockInput(input: string): boolean {
  const typed = (input ?? "").trim();
  if (!typed) return false;

  const secret = getUnlockSecret();
  if (secret) return normalizeReadableSecret(typed) === secret;

  // Übergang: dieses Gerät hat noch keinen eigenen Wert.
  const legacy = (getEudiHash() ?? "").trim();
  return legacy.length > 0 && typed === legacy;
}
