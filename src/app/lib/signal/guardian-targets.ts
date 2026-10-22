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
import { signalingBaseUrl } from '@/app/lib/signal/base-url';
import { PUSH_SIG_V2, pushSignedStringV2 } from '@/app/lib/signal/push-wakeup';

const SIGNALING_BASE_URL = signalingBaseUrl();

/**
 * In-Memory-Override: bekannte Kontakt-Geräte-ID → server-aufgelöste lebende
 * Geräte des Verbunds. Flüchtig (nur Laufzeit), bewusst KEIN persistenter Speicher
 * — diese Auflösung ist Presence, kein Kontakt-/Geräte-Verzeichnis.
 */
const guardianTargetOverrides = new Map<string, string[]>();

/**
 * 726: Familien-Verbund-Gruppen — kanonischer Gruppen-Schlüssel → Geräte-IDs.
 * Dieselbe Server-Antwort wie oben, nur in der Form, die der Personen-Index
 * braucht: „diese Kennungen gehören EINEM Menschen".
 *
 * Ebenfalls FLÜCHTIG. Abgeleitetes Beziehungs-Wissen, kein persistiertes
 * Verzeichnis — dieselbe Entscheidung wie bei der Override-Map.
 */
const serverVerbuende = new Map<string, string[]>();

/**
 * Die zuletzt server-aufgelösten lebenden Verwalter-/Kind-Geräte zu einer bekannten
 * Kontakt-Geräte-ID (synchron, für den Merge in {@link resolveCallTargets}). Leeres
 * Array, solange für diesen Kontakt nichts aufgelöst wurde (Normalfall: kein
 * Verwalter-Kontakt → der Server liefert nie etwas).
 */
export function getGuardianTargetDeviceIds(contactDeviceId: string): string[] {
  if (!contactDeviceId) return [];
  return guardianTargetOverrides.get(contactDeviceId) ?? [];
}

/**
 * 3359: Can the server have guardian targets for this contact at all? Only for
 * a guardian or linked child (`familyDeviceIds`: `getVerwalter()` + the linked
 * children), a device of a family group the server already named, or a contact
 * resolved before. For any other contact the answer is a 403 by design — asked
 * before every call, it stood as an error in the diagnosis (#21).
 */
export function mayHaveGuardianTargets(contactDeviceId: string, familyDeviceIds: Iterable<string>): boolean {
  if (!contactDeviceId) return false;
  for (const id of familyDeviceIds) if (id === contactDeviceId) return true;
  if (guardianTargetOverrides.has(contactDeviceId)) return true;
  for (const group of serverVerbuende.values()) if (group.includes(contactDeviceId)) return true;
  return false;
}

/**
 * Die server-autoritativen Familien-Verbund-Gruppen für den Beweis-Index. Nur
 * lesend; es gibt keinen Gegenpart, der von außen eine Gruppe hineinlegt.
 */
export function serverVerbundGroups(): string[][] {
  return [...serverVerbuende.values()];
}

/**
 * Eine Server-Antwort als Verbund-Gruppe verbuchen. MODUL-PRIVAT und mit Absicht:
 * das ist die einzige Zeile, die den Beweis-Index füttert, und sie wird nur von
 * {@link resolveGuardianTargets} aus dem Antwort-Körper heraus gerufen. Liefert
 * true, wenn eine NEUE Gruppe dazukam — dann sollten Personen-Listen neu gebaut
 * werden (Event `aregoland-contacts-changed`).
 */
function noteServerVerbund(ids: readonly string[]): boolean {
  const clean = [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))];
  if (clean.length < 2) return false; // Einzelgerät → nichts zu falten
  const key = [...clean].sort().join('\n');
  if (serverVerbuende.has(key)) return false;
  serverVerbuende.set(key, clean);
  return true;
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
  if (!deviceId || !contactDeviceId || deviceId === contactDeviceId) return nichts;
  try {
    // ERST FRAGEN, DANN UNTERSCHREIBEN — und die Reihenfolge ist der Punkt.
    //
    // Der Probe-Aufruf geht mit Token hinaus, wenn einer da ist, und sonst ohne.
    // Unterschrieben wird nur, wenn der Server WIRKLICH geantwortet hat, dass er
    // den Aufrufer nicht erkennt. Das kostet ohne Token einen Umlauf mehr — und
    // spart dafür den Fingerabdruck-Touch in genau der Lage, in der er nichts
    // brächte: kein Netz.
    //
    // ⚠️ HIER STAND BIS 1606e `token &&`, UND DAS WAR DER FEHLER (gemessen vom
    // Tester): ohne Token ging die erste und EINZIGE Anfrage unsigniert hinaus,
    // der Server antwortete 401, und die Bedingung verhinderte das Nachfassen
    // genau dann, wenn es gebraucht wurde. Die Auflösung fiel still aus —
    // gemessen 0 Anruf-Ziele, 0 Verbund-Gruppen —, während der Kommentar darüber
    // das Gegenteil versprach. Betroffen war jeder Aufruf VOR dem ersten
    // `auth_ok`: der Start-Effekt und der Anruf-Weg auf einem frisch gekoppelten
    // Gerät. Vor 1606 wurde immer unterschrieben; die Ersparnis darf den
    // ehrlichen Weg nicht kosten (**P16**).
    //
    // 3359: … and without a token, a key that signs for free (no touch) signs
    // at once: the unsigned probe could only come back 401, and that 401 stood
    // as an error in every cold start's diagnose (#15/#20/#21). The probe stays
    // for a touch key, where it spares the touch when there is no network.
    const token = getSessionToken();
    // 3536j: the Android hardware key signs without a prompt too
    // (`setUserAuthenticationRequired(false)`, HardwareKeyStore.kt) — counted as
    // a touch key, every Android start sent the unsigned probe first and got the
    // 401 before the signed ask (#100, #105, #107, #108). Only a passkey touches.
    // A locked phone cannot sign at all; the probe would not have helped there
    // either (its 401 asks for the same signature).
    const signsFree = !!signingKey && signingKey.keyType !== 'webauthn';
    let resp = token || !signsFree
      ? await askServer(deviceId, contactDeviceId, publicKeyJwk, token, null)
      : null;
    // 3359: a token-only ask that came back 401 — the server no longer knows it.
    if (token && resp?.status === 401) dropRefusedSessionToken(token);
    if ((!token && signsFree) || resp?.status === 401 || resp?.status === 400) {
      // Der Nachweis trug nicht — genau EINMAL unterschrieben nachfassen. Drei
      // Lagen, und alle drei sind echt:
      //   kein Token — das Gerät hatte noch keinen `auth_ok` (frisch gekoppelt,
      //     nach einem Wipe, Anruf vor dem Handshake).
      //   401 `caller_unproven` — der Token ist abgelaufen oder der Server hat
      //     neu gestartet (er hält sie im Speicher), während er hier noch liegt.
      //   400 — ein Server, der den Token-Weg noch gar nicht kennt. Das ist das
      //     Zeitfenster eines Ausrollens: die Oberfläche ist schon neu, der
      //     Signaling-Teil noch nicht.
      // Ein 403 („diese Beziehung gibt es nicht") kommt hier bewusst NICHT an:
      // sonst kostete jeder normale Kontakt im Chat einen Fingerabdruck-Touch
      // für eine Antwort, die ohnehin nein lautet.
      const timestamp = new Date().toISOString();
      // 2955 (C): the v2 string names this route (see push-wakeup.ts).
      const signature = await signData(signingKey,
        pushSignedStringV2('call-guardian-targets', [deviceId, contactDeviceId, timestamp]));
      resp = await askServer(deviceId, contactDeviceId, publicKeyJwk, null, { signature, timestamp, sig_v: PUSH_SIG_V2 });
    }
    if (!resp) return nichts;                       // kein Umlauf zustande gekommen
    // 2943 (G MED 3): only a real "no" is an answer (400/401/403/404/410 —
    // relation unknown, caller refused). 429 and 5xx are a server that did not
    // decide; counting them as answered pinned the family fold and the
    // guardian override for the whole session.
    if (!resp.ok) {
      if (!isAnswerStatus(resp.status)) return nichts;
      // 2943 D14: the server said „no such relation" — an override learnt
      // earlier is stale now and must not keep routing calls.
      guardianTargetOverrides.delete(contactDeviceId);
      return { answered: true, targets: [] };
    }
    const data = (await resp.json().catch(() => null)) as { targets?: unknown } | null;
    const targets = Array.isArray(data?.targets)
      ? data!.targets.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    // 2943 D14: an empty answer drops a stale override as well.
    if (!targets.length) guardianTargetOverrides.delete(contactDeviceId);
    if (targets.length) {
      guardianTargetOverrides.set(contactDeviceId, targets);
      // 726: die Auflösung ist zugleich der server-autoritative Beweis, dass diese
      // Geräte-IDs EINE Person sind — als Familien-Verbund-Anker in den Personen-
      // Index speisen, damit doppelte Verwalter-/Kind-Einträge zu EINER Zeile falten.
      if (noteServerVerbund([contactDeviceId, ...targets])) {
        window.dispatchEvent(new CustomEvent('aregoland-contacts-changed'));
      }
    }
    return { answered: true, targets };
  } catch {
    return nichts;
  }
}

/** 2943: a status that is the server's decision, not its failure (429/5xx). */
export function isAnswerStatus(status: number): boolean {
  return status === 400 || status === 401 || status === 403 || status === 404 || status === 410;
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
const verbundResolvedThisSession = new Set<string>();

export async function resolveFamilyVerbuende(
  deviceId: string,
  signingKey: SigningKey,
  publicKeyJwk: JsonWebKey,
  familyDeviceIds: readonly string[],
): Promise<void> {
  if (!deviceId) return;
  for (const id of familyDeviceIds) {
    if (!id || id === deviceId || verbundResolvedThisSession.has(id)) continue;
    const { answered } = await resolveOnce(deviceId, signingKey, id, publicKeyJwk);
    if (answered) verbundResolvedThisSession.add(id);
  }
}

/** Override-Eintrag EINES Kontakts vergessen (Kontakt entfernt). */
export function clearGuardianTarget(contactDeviceId: string): void {
  if (contactDeviceId) guardianTargetOverrides.delete(contactDeviceId);
}

/**
 * Familien-Verbund-Gruppen vergessen. Der Sitzungs-Merker fällt mit. In der App
 * ruft es niemand mehr (2943: das Konto-Reset lädt die App neu, der Merker lebt
 * nur im Speicher) — test seam (2943l).
 */
export function clearServerVerbuende(): void {
  serverVerbuende.clear();
  verbundResolvedThisSession.clear();
}
