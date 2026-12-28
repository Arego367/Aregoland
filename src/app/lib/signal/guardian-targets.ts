/**
 * Schicht 1 von Aufgabe 635 — Anruf an einen VERWALTER (oder ein Kind) am
 * server-aufgelösten LEBENDEN Geräte-Verbund festmachen, statt an der beim Kontakt
 * eingefrorenen Geräte-ID.
 *
 * Problem (Befund #25): Ein Kontakt friert GENAU EINE Geräte-ID ein. Wandert die
 * lebende Identität der Person auf ein anderes Gerät (oder wird die alte zum toten
 * Husk), war die Person bisher still unerreichbar — der Anruf ging an die tote ID.
 * Für die berechtigte, server-autoritative Kind↔Verwalter-Beziehung (Kinderschutz)
 * darf der Server das auflösen: er beantwortet „welche Geräte des Verbunds gibt es"
 * (Presence/Signaling), damit der Anruf den lebenden Verbund erreicht.
 *
 * EISERNE REGEL: Der Server LÖST nur auf (POST /call/guardian-targets) — er
 * speichert NICHTS Neues (kein Kontakt, keine Liste, kein Verzeichnis). Auch hier
 * lokal bleibt das Ergebnis FLÜCHTIG: nur eine In-Memory-Override-Map für die
 * laufende Sitzung, KEIN localStorage. Normale (Nicht-Verwalter-)Kontakte bekommen
 * vom Server ein 403 und laufen über den Konto-Schlüssel-Pfad (Schicht 2).
 *
 * SEIT 1606 IST DAS HIER AUCH DIE HEIMAT DES FAMILIEN-VERBUND-ANKERS (726) —
 * jener Gruppen „diese Geräte-IDs sind EINE Person", die der Beweis-Index
 * ({@link person-identity}) im `provenOnly`-Modus vereinigt. Er lag vorher im
 * Index-Modul, hinter einem exportierten Setzer (`registerFamilyVerbund`), dem
 * jeder Aufrufer eine beliebige Gruppe reichen konnte. Gemessen: ein einziger
 * Aufruf mit `[[fremd, verwalter]]` stellte den Fremden in alle fünf
 * Sende-Mengen, ohne dass irgendein Speicher ihn kannte (1561af, in 1606 selbst
 * nachgestellt).
 *
 * Hier gibt es keinen Setzer. Geschrieben wird ausschließlich in
 * {@link resolveOnce}, aus dem, was der eigene Server ANTWORTET. Der
 * Aufrufer nennt nur eine Kennung — das ist eine FRAGE, keine Behauptung: für
 * eine Beziehung, die es nicht gibt, antwortet der Server mit 403 und es wird
 * nichts eingetragen. Das ist dieselbe Bauform wie die Override-Map darunter,
 * nur jetzt ausgesprochen.
 */

import { signData, type SigningKey } from '@/app/auth/crypto';
import { dropRefusedSessionToken, getSessionToken } from '@/app/auth/session-token';
import { CoreCard, actCard, queryCard } from '@/app/lib/core/app-core';
import { signalingBaseUrl } from '@/app/lib/signal/base-url';
import { PUSH_SIG_V2, pushSignedStringV2 } from '@/app/lib/signal/push-wakeup';

const SIGNALING_BASE_URL = signalingBaseUrl();

/*
 * 3998g: what is asked how, which status is an answer, what an answer changes
 * and the memory of it (this session's only, no store) are the core's —
 * `core/src/cards/app/guardian_targets.rs`, card App part `guardiantargets`,
 * card 0 0.134.8 „The guardian targets". Here stay the request, the token, the
 * signature and the event that has lists of people built again.
 */
function targetsAsk<T>(q: string, a: Record<string, unknown> = {}): T {
  return queryCard<T>(CoreCard.App, { guardiantargets: { q, ...a } });
}
function targetsAct<T = null>(op: string, a: Record<string, unknown>): T {
  return actCard<T>(CoreCard.App, { guardiantargets: { op, ...a } });
}

/**
 * Die zuletzt server-aufgelösten lebenden Verwalter-/Kind-Geräte zu einer bekannten
 * Kontakt-Geräte-ID (synchron, für den Merge in {@link resolveCallTargets}). Leeres
 * Array, solange für diesen Kontakt nichts aufgelöst wurde (Normalfall: kein
 * Verwalter-Kontakt → der Server liefert nie etwas).
 */
export function getGuardianTargetDeviceIds(contactDeviceId: string): string[] {
  return targetsAsk('of', { contact: contactDeviceId || '' });
}

/**
 * 3359: Can the server have guardian targets for this contact at all? Only for
 * a guardian or linked child (`familyDeviceIds`: `getVerwalter()` + the linked
 * children), a device of a family group the server already named, or a contact
 * resolved before. For any other contact the answer is a 403 by design — asked
 * before every call, it stood as an error in the diagnosis (#21).
 */
export function mayHaveGuardianTargets(contactDeviceId: string, familyDeviceIds: Iterable<string>): boolean {
  return targetsAsk('may', { contact: contactDeviceId || '', family: [...familyDeviceIds] });
}

/**
 * Die server-autoritativen Familien-Verbund-Gruppen für den Beweis-Index. Nur
 * lesend; es gibt keinen Gegenpart, der von außen eine Gruppe hineinlegt.
 */
export function serverVerbundGroups(): string[][] {
  return targetsAsk('groups');
}

/**
 * Löst die lebenden Geräte einer berechtigten Verwalter-/Kind-Beziehung beim
 * Signaling-Server auf und legt sie in der Override-Map ab. Best-effort: bei 403
 * (keine berechtigte Beziehung) oder Netzfehler bleibt der Override leer und der
 * normale Anruf-Ziel-Pfad unverändert. Gibt die aufgelösten Geräte-IDs zurück.
 *
 * ZWEI NACHWEISE, und der billige zuerst (1606). Der Endpunkt nimmt seit 1606
 * auch den `x-session-token` aus dem signierten WS-Handshake — dieselben zwei
 * Formen, die `callerIsDevice` auf dem Server ohnehin überall akzeptiert. Das ist
 * nicht nur Bequemlichkeit: auf einem Fingerabdruck-Konto kostet JEDE Signatur
 * einen Touch (`requiresTouchToSign`), und diese Auflösung läuft beim Start für
 * jeden Verwalter und jedes verknüpfte Kind. Ohne Token wird unterschrieben —
 * der Weg bleibt offen für den Moment, in dem die Leitung noch gar nicht steht.
 *
 * **Wie** das passiert, steht in {@link resolveOnce}, und es ist bewusst nicht
 * „ohne Token gleich unterschreiben": erst fragen, dann unterschreiben. Der Satz
 * hier stand ab 1606 über einem Code, der genau das NICHT tat — der Kommentar
 * war richtig und der Code falsch (1606e). Wer ihn liest, soll den Weg unten
 * daneben halten, nicht ihn glauben.
 */
export async function resolveGuardianTargets(
  deviceId: string,
  signingKey: SigningKey,
  contactDeviceId: string,
  publicKeyJwk: JsonWebKey,
): Promise<string[]> {
  return (await resolveOnce(deviceId, signingKey, contactDeviceId, publicKeyJwk)).targets;
}

/**
 * Dieselbe Auflösung, aber sie sagt auch, OB der Server geantwortet hat.
 *
 * Der Unterschied ist nicht kosmetisch (Befund des Testers, 1606e): eine leere
 * Antwort und ein ausgefallener Aufruf sehen von außen gleich aus, und
 * {@link resolveFamilyVerbuende} muss sie auseinanderhalten. Ein 403 ist eine
 * ANTWORT — die Sache ist erledigt. Ein Netzfehler ist keine, und wer ihn als
 * erledigt verbucht, verliert den Verbund für die ganze Sitzung.
 */
async function resolveOnce(
  deviceId: string,
  signingKey: SigningKey,
  contactDeviceId: string,
  publicKeyJwk: JsonWebKey,
): Promise<{ answered: boolean; targets: string[] }> {
  const nichts = { answered: false, targets: [] as string[] };
  try {
    // The order is the core's: the token when there is one, a key that signs
    // for free at once, a passkey first unsigned (no network then costs no
    // touch) — and one signed follow-up when the server does not know the
    // caller (401: expired token or restarted server; 400: a server without the
    // token way). Never after a 403: that is the answer.
    const token = getSessionToken();
    // 3536j: only a passkey touches; the Android hardware key signs without a prompt.
    const touch = !signingKey || signingKey.keyType === 'webauthn';
    const first = targetsAsk<'none' | 'token' | 'probe' | 'sign'>(
      'first', { me: deviceId || '', contact: contactDeviceId || '', token: !!token, touch });
    if (first === 'none') return nichts;
    let resp = first === 'sign' ? null : await askServer(deviceId, contactDeviceId, publicKeyJwk, token, null);
    const next = targetsAsk<{ refused: boolean; sign: boolean }>('after', { sent: first, status: resp?.status ?? null });
    if (token && next.refused) dropRefusedSessionToken(token);
    if (first === 'sign' || next.sign) {
      const timestamp = new Date().toISOString();
      // 2955 (C): the v2 string names this route (see push-wakeup.ts).
      const signature = await signData(signingKey,
        pushSignedStringV2('call-guardian-targets', [deviceId, contactDeviceId, timestamp]));
      resp = await askServer(deviceId, contactDeviceId, publicKeyJwk, null, { signature, timestamp, sig_v: PUSH_SIG_V2 });
    }
    if (!resp) return nichts;                       // kein Umlauf zustande gekommen
    const data = resp.ok ? (await resp.json().catch(() => null)) as { targets?: unknown } | null : null;
    const said = targetsAct<{ answered: boolean; targets: string[]; grouped: boolean }>(
      'answer', { contact: contactDeviceId, status: resp.status, targets: data?.targets ?? null });
    // 726: a new family group folds double guardian/child entries into ONE row.
    if (said.grouped) window.dispatchEvent(new CustomEvent('aregoland-contacts-changed'));
    return { answered: said.answered, targets: said.targets };
  } catch {
    return nichts;
  }
}

/** Der eine Aufruf — einmal mit Token, im Rückfall einmal unterschrieben. */
async function askServer(
  deviceId: string,
  contactDeviceId: string,
  publicKeyJwk: JsonWebKey,
  token: string | null,
  signed: { signature: string; timestamp: string; sig_v: number } | null,
): Promise<Response | null> {
  try {
    return await fetch(`${SIGNALING_BASE_URL}/call/guardian-targets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'x-session-token': token } : {}),
      },
      body: JSON.stringify({
        device_id: deviceId,
        target_device_id: contactDeviceId,
        ...(signed ?? {}),
        // Self-zertifizierender Public-Key (424l) — Auflösung greift auch, wenn der
        // WS gerade nicht steht (z.B. direkt beim Anruf-Start).
        public_key_jwk: publicKeyJwk,
      }),
    });
  } catch {
    return null;
  }
}

/**
 * Die Familien-Verbünde EINER Sitzung auflösen — für jeden Verwalter und jedes
 * verknüpfte Kind einmal.
 *
 * Es gibt zwei Anlässe, und beide sollen dieselbe Arbeit nur EINMAL machen: der
 * App-Start (die lokal bekannte Familie) und jedes `auth_ok` (die frische Liste
 * vom Server, die auch beim allerersten Anmelden schon steht). Ohne den Merker
 * liefe die Auflösung bei jedem Reconnect neu — auf einem Fingerabdruck-Konto
 * ohne Token wären das jedes Mal so viele Touches, wie die Familie Mitglieder
 * hat.
 *
 * ⚠️ GEMERKT WIRD EINE ANTWORT, NICHT EIN VERSUCH (1606e). Bis dahin stand der
 * Eintrag VOR dem `await` und wurde bei einem Fehlschlag nie zurückgenommen:
 * gemessen vom Tester kostete EIN Netzfehler beim ersten `auth_ok` den Verbund
 * für die ganze Sitzung — die folgenden Anmeldungen sprangen die Kennung
 * wortlos über (`rufe=0`), und für das Kind stand der Verwalter bis zum
 * Neuladen doppelt in der Liste, ohne Belohnung, Verwalter-Liste, Klingeln und
 * Klingel-Abbruch an seinem Zweitgerät.
 *
 * Das war ein Rückschritt gegenüber dem `auth_ok`-Weg von vorher: der trug die
 * Gruppen bei JEDEM Reconnect kostenlos mit, ein verpasster Anlauf heilte von
 * selbst. Der Merker darf diese Heilung nicht kosten — also zählt nur, was der
 * Server beantwortet hat. Ein 403 ist eine Antwort und beendet die Sache; ein
 * Netzfehler, ein 429 (Deckel 20/min) oder ein abgebrochener Umlauf ist keine,
 * und beim nächsten Anlass wird es wieder versucht.
 *
 * Bewusst NICHT in {@link resolveGuardianTargets} eingebaut: der Anruf-Weg will
 * jedes Mal den frischen Stand, das ist der Sinn der ganzen Schicht.
 */
export async function resolveFamilyVerbuende(
  deviceId: string,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
  familyDeviceIds: readonly string[],
): Promise<void> {
  for (const id of familyDeviceIds) {
    if (!targetsAsk<boolean>('due', { me: deviceId || '', member: id || '' })) continue;
    const { answered } = await resolveOnce(deviceId, signingKey, id, publicKeyJwk);
    if (answered) targetsAct('asked', { member: id });
  }
}

/** Override-Eintrag EINES Kontakts vergessen (Kontakt entfernt). */
export function clearGuardianTarget(contactDeviceId: string): void {
  if (contactDeviceId) targetsAct('forget', { contact: contactDeviceId });
}
