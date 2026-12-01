/**
 * Zwei-Türen-Onboarding (Aufgabe 441h) — gemeinsame Kern-Aktionen für die
 * Aktivierung eines Kontos. Beide Türen schreiben am Ende den Aktivierungs-Anker
 * `verified` (Tür A) bzw. den Kind-Status (Tür B). Genutzt vom OnboardingScreen
 * sowie von FskTab (EUDI) und FamilyTab (Verwalter-Anbinden), damit die
 * Netzwerk-/Krypto-Logik nur an einer Stelle lebt.
 */
import { getSigningKey, getEudiHash, generateEudiHashCandidate, registerEudiHash, ensureEudiHashRegistered, getVerwalter, type UserIdentity } from "@/app/auth/identity";
import { isChildAccount } from "@/app/lib/child-lock";
import { signData } from "@/app/auth/crypto";
import { loadFsk, applySelfChosenFsk } from "@/app/auth/fsk";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import { noteServerAccountState } from "@/app/lib/child-lock";
import { ensureAccountSecret } from "@/app/auth/account-secret";
import { addGuardianAnchor } from "@/app/lib/guardian-anchors";
import { ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import {
  savePendingChildLink, flushChildLinkRequests, childLinkSignedData,
  childLinkConsentRequestSignedData, type ChildLinkConsentRequest,
} from "@/app/lib/child-link-pending";

/**
 * 1056b — `upgradeFskViaEudi` ist WEG.
 *
 * Die Funktion nahm eine in der App gewählte Stufe (6/12/16/18) entgegen, meldete
 * sie an `POST /fsk/eudi-upgrade` und schrieb sie lokal als „verifiziert". Die
 * Signatur bewies dabei nur, WER fragt — nicht, dass die Zahl stimmt. Das war
 * Selbstauskunft, und die fällt mit P1 weg (Aras, Deckblatt 1041): die Stufe setzt
 * nur noch ein Sorgeberechtigter fürs Kind oder wir von Hand nach geprüftem
 * Nachweis. Der Server-Endpunkt ist im selben Zug entfernt.
 *
 * Was Tür A stattdessen tut, steht in {@link createOwnAccount}: Konto anlegen,
 * mehr nicht. Die Stufe kommt danach vom Server (`/whoami`, `auth_ok`,
 * `account_fsk_synced`) — die App spiegelt sie nur noch.
 */

/**
 * 1714 — Die eigene Stufe setzen (Entwicklungsphase). Hoch wie runter.
 *
 * **Der Unterschied zu `upgradeFskViaEudi`, das oben mit 1056b gestorben ist,
 * ist nicht die Unterschrift — es ist die BEDEUTUNG der Zahl.** Jene Funktion
 * meldete eine gewählte Stufe und schrieb sie lokal als „verifiziert"; ihre
 * Unterschrift bewies, WER fragt, und wurde als Beweis für das ALTER gelesen.
 * Diese hier behauptet gar kein Alter: die Stufe ist Selbstauskunft, sie steht
 * so auf dem Schirm, und sie landet als `method: "self"` im Speicher — wer sie
 * später liest, sieht ihr an, worauf sie ruht (**S7**).
 *
 * Der Server bleibt die Entscheidung, die App die Bitte (**S17**). Er prüft die
 * Unterschrift gegen den im WS-Login bewiesenen Schlüssel, den Phasen-Hebel und
 * die Verwalter-Ausnahme; erst wenn er zugestimmt hat, spiegelt die App
 * ({@link applySelfChosenFsk}). Ein `ok:false` schreibt NICHTS lokal — sonst
 * stünde in der App eine Stufe, die der Server nicht führt, und die nächste
 * Server-Antwort nähme sie stumm wieder weg (**P16**).
 *
 * `errorCode` ist der Grund, den die Oberfläche hinschreiben kann (**P14**):
 *   `sign`               — die Unterschrift kam nicht zustande (abgebrochen),
 *   `offline`            — der Server war nicht erreichbar,
 *   `guardian_sets_fsk`  — 0 und 6 setzt bei einem betreuten Kind der Verwalter,
 *   `self_set_disabled`  — die Entwicklungsphase ist vorbei,
 *   sonst der rohe Server-Fehler.
 */
/*
 * 4455s: the rules — which levels a person may choose, the string the self-set
 * signs, the error code of a refused answer, whom a link request asks for
 * consent, what a child account's anchor needs — run in the core's account
 * card (part `fskActions`, start module, `core/src/cards/account/soft_blocks.rs`).
 * Here: signing, the requests and the calls into the other parts.
 */
function fskAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { fskActions: question });
}

export interface SelfFskResult {
  ok: boolean;
  /** Nur bei `ok:false` gesetzt. */
  errorCode: string;
}

export async function setOwnFskLevel(identity: UserIdentity, level: number): Promise<SelfFskResult> {
  const timestamp = new Date().toISOString();
  const plan = fskAsk<{ invalid?: true; data?: string }>({ q: "selfSet", device: identity.deviceId, level: level ?? null, timestamp });
  if (plan.invalid) return { ok: false, errorCode: 'fsk_level_invalid' };
  let signature: string;
  try {
    // Die Stufe steht MIT in der unterschriebenen Zeichenkette — sonst wäre eine
    // abgefangene Unterschrift für jede beliebige Stufe gültig. Wortgleich zum
    // Server (`POST /fsk/self-set`).
    signature = await signData(getSigningKey(identity), plan.data as string);
  } catch {
    return { ok: false, errorCode: 'sign' };
  }
  let resp: Response;
  try {
    resp = await fetch('/fsk/self-set', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Der öffentliche Schlüssel reist mit: im EINGANG läuft die WS-Anmeldung
      // gerade erst an, und ohne sie fände der Server keinen Schlüssel zum
      // Prüfen. Er ist kein Ausweis — der Server leitet die Kennung daraus ab
      // und vergleicht sie mit der behaupteten (**S17**, `verifyIdentityOwnership`).
      body: JSON.stringify({
        device_id: identity.deviceId, fsk_level: level, signature, timestamp,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
  } catch {
    return { ok: false, errorCode: 'offline' };
  }
  if (!resp.ok) {
    let body: string | undefined;
    try { body = JSON.stringify(await resp.json()); } catch { /* kein JSON-Körper */ }
    return { ok: false, errorCode: fskAsk<string>({ q: "httpError", status: resp.status, body }) };
  }
  // The server has just agreed: it holds this level now. Tell the mirror of the
  // server's answer too — otherwise the `/whoami` from before the choice (a
  // fresh account: 0) went on counting in this session, and the hard wall
  // (`isAccountUnverified`) and the effective level stayed on 0 until a reload
  // (2958hc: the age wall at „Kontakt hinzufügen" right after sign-up).
  noteServerAccountState({ level });
  applySelfChosenFsk(level);
  return { ok: true, errorCode: '' };
}

/**
 * Tür A — eigenes Konto anlegen. Legt den Konto-Anker (EUDI-Hash) und das
 * Konto-Geheimnis an und meldet den Anker beim Server. Das Konto entsteht dabei
 * im sichersten Zustand: FSK 0, nicht bestätigt (P1).
 *
 * Der Anker ist NUR der Konto-Treffpunkt (Mehrgeräte-Kopplung, Wiederherstellung,
 * Sperrbildschirm) — er verbürgt KEIN Alter. Er entsteht hier trotzdem, denn ohne
 * ihn könnte das Konto später kein zweites Gerät koppeln und sich nicht
 * zurückholen. Zum Live-Gang (~2027) liefert die EUDI-Wallet die Quelle dieses
 * Werts; an dieser Funktion ändert das nichts.
 *
 * Gibt den Anker zurück. Idempotent: ein schon vorhandener Anker wird
 * wiederverwendet und nur beim Server nachgemeldet.
 */
export async function createOwnAccount(): Promise<string> {
  const hash = getEudiHash() ?? generateEudiHashCandidate();
  // 662: Erstes Gerät des Kontos → Konto-Geheimnis erzeugen (client-only Seed für
  // Sync-/Cloud-Schlüssel; geht nie zum Server, weitere Geräte bekommen es über
  // die Geräte-Kopplung).
  ensureAccountSecret();
  // 611j: Server-Anker immer anbieten, auch wenn der Hash lokal schon liegt —
  // sonst bleibt ein Gerät, dessen Anker-Registrierung mal abbrach, ohne
  // Konto-Anker. Idempotent: ist der Anker da, passiert nichts.
  await registerEudiHash(hash);
  return hash;
}

export interface GuardianLinkResult {
  ok: boolean;
  /** Nur bei `ok: false` gesetzt — heute ausschließlich `'sign'` (Unterschrift kam nicht zustande). */
  errorCode: string;
}

/**
 * Tür B — Kind-Gerät an einen Verwalter koppeln.
 *
 * 1353d: Der Scan legt die Verknüpfung NICHT mehr an, er bittet nur darum.
 * Vorher rief diese Funktion direkt `POST /child-link`, und der Server trug die
 * Verknüpfung allein auf die Unterschrift des Kindes ein — der Verwalter erfuhr
 * es hinterher. Sein Code trägt aber nur seine Geräte-Kennung, und die ist kein
 * Geheimnis; wer sie kannte, machte einen Fremden ungefragt zu seinem Verwalter.
 *
 * Was jetzt passiert:
 *  1. Das Kind unterschreibt `<childId>child_link<parentId><ts>.<einmal-teil>` —
 *     genau den String, den `/child-link` prüft (`childLinkSignedData`).
 *  2. Die Bitte wird lokal abgelegt ({@link savePendingChildLink}) und über den
 *     blinden Inbox-Relay an die Geräte des Verwalters geschickt. Der Server
 *     hält dabei nichts vor (**S2**).
 *  3. Erst wenn der Verwalter bestätigt, ruft SEIN Gerät `/child-link`; das Kind
 *     erfährt es über den Push `child_linked` und wird DANN lokal zum
 *     Kind-Konto (`handleChildLinked`).
 *
 * Kein Netz nötig: Die Bitte entsteht auch offline und geht raus, sobald es geht.
 * Ein Fehlschlag heißt hier also nur, dass die Unterschrift nicht zustande kam.
 * Der Einmal-Teil ändert daran nichts — er kommt aus dem Code, den das Kind
 * gerade vor sich hat, nicht vom Server (1357).
 *
 * @param ticket Einmal-Teil aus dem gescannten/getippten Code
 *               (`decodeChildLinkPayload`). Ohne ihn wirft das Empfangs-Gate des
 *               Verwalters die Bitte stumm weg.
 */
export async function requestGuardianLink(
  identity: UserIdentity,
  parentId: string,
  ticket: string,
): Promise<GuardianLinkResult> {
  const childId = identity.deviceId;
  const timestamp = new Date().toISOString();
  let signature: string;
  try {
    signature = await signData(
      getSigningKey(identity),
      childLinkSignedData(childId, parentId, timestamp, ticket),
    );
  } catch {
    return { ok: false, errorCode: 'sign' };
  }
  // 1586: Sitzt schon ein Verwalter auf diesem Konto, muss ER dem zweiten Platz
  // zustimmen — sonst entsteht keiner (`/child-link`). Die Frage an ihn wird HIER
  // unterschrieben, im selben Moment wie die Bitte: nachträglich ginge es bei
  // schlüssel-gebundenen Konten nicht ohne Fingerabdruck-Abfrage aus dem Nichts
  // (derselbe Grund wie oben).
  //
  // Der lokale Stand entscheidet NICHTS — er sagt nur, WEN dieses Gerät fragt
  // (**S17**: der Riegel liegt am Server, und der liest die Verwalter kontoweit).
  // Steht hier versehentlich niemand, weist der Server die Bitte ab, statt sie
  // durchzulassen; steht hier einer zu viel, wird eine Frage gestellt, die
  // niemand beantwortet, und die Bitte läuft ab. Beides ist sichtbar (**P14**).
  const consentRequests: ChildLinkConsentRequest[] = [];
  try {
    for (const guardianId of JSON.parse(fskAsk<string>({ q: "consentTargets", guardians: JSON.stringify(getVerwalter()), parent: parentId })) as string[]) {
      consentRequests.push({
        guardianId,
        signature: await signData(
          getSigningKey(identity),
          childLinkConsentRequestSignedData(childId, guardianId, parentId, timestamp),
        ),
      });
    }
  } catch {
    return { ok: false, errorCode: 'sign' };
  }
  // 834: Den gescannten/getippten Verwalter OUT-OF-BAND verankern. Der Anker ist
  // die Wahrheitsquelle dafür, wer Verwalter sein darf — nur eine hier bezeugte
  // ID darf das server-autoritative `child_linked` später lokal nachziehen. Er
  // entsteht schon jetzt, denn bezeugt hat das Kind die ID in DIESEM Moment
  // (Scan/Eingabe); er erlaubt für sich genommen nichts.
  addGuardianAnchor(parentId);
  savePendingChildLink({
    parentId,
    childId,
    publicKeyJwk: identity.publicKeyJwk,
    signature,
    timestamp,
    ticket,
    ...(consentRequests.length ? { consentRequests } : {}),
  });
  flushChildLinkRequests();
  // 834 (Weg a): Das Scannen ist der interaktive Einrichtungs-Moment — hier den
  // einmaligen Beglaubigungs-Tipp setzen, der den (touch-freien) Konto-Schlüssel
  // des Kindes an sein Gerät bindet. Nötig für die signierte Kind→Verwalter-Bridge
  // (834p). Bleibt bewusst HIER und wandert nicht ans Bestätigen: dort sitzt
  // niemand am Kind-Gerät, eine Fingerabdruck-Abfrage ginge ins Leere.
  void ensureAccountKeyCert({ allowTouch: true });
  return { ok: true, errorCode: '' };
}

/**
 * 755 (Aras W/Y, Support #84) — Konto-Anker fürs verknüpfte Kind.
 *
 * Ein per Verwalter-Verknüpfung (Tür B) eingerichtetes Kind (FSK 0/6, kein EUDI)
 * hat sonst KEINEN `eudi_hash` — den Treffpunkt, über den seine eigenen Geräte
 * sich finden und koppeln. Ohne ihn bricht das Gerät-Koppeln beim Anker-Senden
 * ab (`device_pairing_no_eudi_hash`, `device-pairing.ts`). Der AUSDRÜCKLICHE
 * Verwalter-Link-Akt ist die Vertrauens-Bestätigung, die bei einem Kind ohne
 * EUDI sonst der Ausweis wäre (nur FSK 0/6; ab FSK 12 bleibt EUDI Pflicht).
 *
 * Der Anker ist NUR Multi-Gerät-Treffpunkt, KEINE Alters-Verbürgung:
 * `registerEudiHash` setzt bloß `fsk.eudiHash` und schreibt server-seitig nur die
 * `eudi_hash`-Spalte (`UPDATE user_auth SET eudi_hash` — guardian_1/fsk_stufe
 * bleiben, die Verwalter-Beziehung bricht nicht). FSK bleibt 0 / `method:null`,
 * `isEudiVerifiedAge()` bleibt false → das Kind wird dadurch NICHT auffindbar.
 * Idempotent + selbst-gesichert: kein Kind oder Anker schon da (z.B. Kind kam
 * über Tür A) → passiert nichts.
 */
export async function ensureChildAccountAnchor(opts?: { reuseRecent?: boolean }): Promise<void> {
  // Nur FSK 0/6 (kein EUDI). Ab FSK 12 ist EUDI Pflicht — so ein Kind holt sich
  // den Anker über die echte EUDI-Hochstufung (Tür A/FskTab), NIE als Mock hier.
  const child = isChildAccount();
  const plan = fskAsk<"none" | "check" | "create">({ q: "anchor", child, level: child ? (loadFsk()?.level ?? undefined) : undefined, hasHash: child && !!getEudiHash() });
  if (plan === "none") return;
  if (plan === "check") {
    // Anker lokal da, aber evtl. nur lokal (Support #88): registerEudiHash
    // meldet den Hash nur EINMALIG best-effort — schlug der Server-Teil damals
    // fehl, kannte /eudi/recover das Konto nie und das Koppeln eines zweiten
    // Kind-Geräts lief ins Leere. Server-Kenntnis prüfen und nachmelden.
    await ensureEudiHashRegistered(opts);
    return;
  }
  ensureAccountSecret();
  const hash = generateEudiHashCandidate();
  await registerEudiHash(hash);
}
