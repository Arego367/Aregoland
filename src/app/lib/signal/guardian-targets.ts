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
 * {@link resolveGuardianTargets}, aus dem, was der eigene Server ANTWORTET. Der
 * Aufrufer nennt nur eine Kennung — das ist eine FRAGE, keine Behauptung: für
 * eine Beziehung, die es nicht gibt, antwortet der Server mit 403 und es wird
 * nichts eingetragen. Das ist dieselbe Bauform wie die Override-Map darunter,
 * nur jetzt ausgesprochen.
 */

import { signData, type SigningKey } from '@/app/auth/crypto';
import { getSessionToken } from '@/app/auth/session-token';
import { signalingBaseUrl } from '@/app/lib/signal/base-url';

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
 * jeden Verwalter und jedes verknüpfte Kind. Ohne Token wird wie bisher signiert
 * — der Weg bleibt offen für den Moment, in dem die Leitung noch gar nicht steht.
 */
export async function resolveGuardianTargets(
  deviceId: string,
  signingKey: SigningKey,
  contactDeviceId: string,
  publicKeyJwk: JsonWebKey,
): Promise<string[]> {
  if (!deviceId || !contactDeviceId || deviceId === contactDeviceId) return [];
  try {
    // Erst mit dem Token (billig), und NUR wenn der abgelehnt wird, unterschrieben.
    const token = getSessionToken();
    let resp = await askServer(deviceId, contactDeviceId, publicKeyJwk, token, null);
    if (token && (resp?.status === 401 || resp?.status === 400)) {
      // Der Token trägt nicht — genau EINMAL unterschrieben nachfassen. Zwei
      // Gründe, und beide sind echt:
      //   401 `caller_unproven` — der Token ist abgelaufen oder der Server hat
      //     neu gestartet (er hält sie im Speicher), während er hier noch liegt.
      //   400 — ein Server, der den Token-Weg noch gar nicht kennt. Das ist das
      //     Zeitfenster eines Ausrollens: die Oberfläche ist schon neu, der
      //     Signaling-Teil noch nicht. Ohne diese Zeile bliebe die
      //     Verwalter-Auflösung darin still aus, und ein Kind erreichte das
      //     Zweitgerät seines Verwalters nicht (**P16** — der ehrliche Weg darf
      //     nicht am Umbau hängen).
      // Ein 403 („diese Beziehung gibt es nicht") kommt hier bewusst NICHT an:
      // sonst kostete jeder normale Kontakt im Chat einen Fingerabdruck-Touch
      // für eine Antwort, die ohnehin nein lautet.
      const timestamp = new Date().toISOString();
      const signature = await signData(signingKey, deviceId + contactDeviceId + timestamp);
      resp = await askServer(deviceId, contactDeviceId, publicKeyJwk, null, { signature, timestamp });
    }
    if (!resp?.ok) return [];
    const data = (await resp.json().catch(() => null)) as { targets?: unknown } | null;
    const targets = Array.isArray(data?.targets)
      ? data!.targets.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    if (targets.length) {
      guardianTargetOverrides.set(contactDeviceId, targets);
      // 726: die Auflösung ist zugleich der server-autoritative Beweis, dass diese
      // Geräte-IDs EINE Person sind — als Familien-Verbund-Anker in den Personen-
      // Index speisen, damit doppelte Verwalter-/Kind-Einträge zu EINER Zeile falten.
      if (noteServerVerbund([contactDeviceId, ...targets])) {
        window.dispatchEvent(new CustomEvent('aregoland-contacts-changed'));
      }
    }
    return targets;
  } catch {
    return [];
  }
}

/** Der eine Aufruf — einmal mit Token, im Rückfall einmal unterschrieben. */
async function askServer(
  deviceId: string,
  contactDeviceId: string,
  publicKeyJwk: JsonWebKey,
  token: string | null,
  signed: { signature: string; timestamp: string } | null,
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
    verbundResolvedThisSession.add(id);
    await resolveGuardianTargets(deviceId, signingKey, id, publicKeyJwk);
  }
}

/** Override-Eintrag EINES Kontakts vergessen (Kontakt entfernt). */
export function clearGuardianTarget(contactDeviceId: string): void {
  if (contactDeviceId) guardianTargetOverrides.delete(contactDeviceId);
}

/** Override-Map leeren (vollständiger Account-Reset / Abmelden). */
export function clearGuardianTargets(): void {
  guardianTargetOverrides.clear();
}

/**
 * Familien-Verbund-Gruppen vergessen (vollständiger Account-Reset / Abmelden /
 * Tests). Der Sitzungs-Merker fällt mit — sonst bliebe nach einem Kontowechsel
 * die Auflösung für die alte Familie aus.
 */
export function clearServerVerbuende(): void {
  serverVerbuende.clear();
  verbundResolvedThisSession.clear();
}
