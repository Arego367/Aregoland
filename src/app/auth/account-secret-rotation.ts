/**
 * Konto-Geheimnis-Rotation nach Geräte-Entfernung (Aufgabe 685).
 *
 * Wird ein Gerät aus dem Konto entfernt (oder als verloren gemeldet), kennt es
 * das gemeinsame Konto-Geheimnis (`account-secret.ts`) weiterhin — es könnte
 * künftige Sync-Umschläge und Cloud-Sicherungen mitlesen, falls es sie je zu
 * sehen bekäme. Darum wechseln die VERBLEIBENDEN Geräte nach jedem Entfernen auf
 * ein frisches Geheimnis.
 *
 * WIE WEIT DAS TRÄGT (gemessen, 1531 — hier stand „das entfernte Gerät kommt an
 * nichts Neues mehr heran", und das war zu breit): Sofort wechselt nur der
 * Entferner. Die übrigen Geräte bekommen das neue Geheimnis erst bei ihrem
 * nächsten direkten Treffen mit ihm — bis dahin ist bei ihnen der alte Schlüssel
 * in Gebrauch, und genau den hat auch das entfernte Gerät. Wer noch aussteht,
 * steht in der Pendenz und ist in der Geräte-Liste sichtbar (S6). Und die
 * Lese-Gnadenfrist unten ist die Kehrseite derselben Sache: sie muss enden,
 * sonst bleibt der alte Schlüssel dauerhaft gültig (Befund 1531c/1583n).
 *
 * ── Warum NICHT einfach als Sync-Event verteilen ─────────────────────────────
 * Der Sync-Kanal ist mit dem ALTEN Geheimnis verschlüsselt — genau das kennt das
 * entfernte Gerät noch. Ein sync-verschlüsseltes „hier ist der neue Schlüssel"
 * wäre für den Angreifer lesbar (siehe die 662-Regel in account-secret.ts:
 * niemals über den Sync-Kanal). Stattdessen ein kurzer Handschlag pro Ziel-Gerät
 * über die ohnehin bestehenden Geräte-Leitungen (Mesh-Frames, `_dsrot`):
 *
 *  1. offer   (Entferner → Ziel): signiert „Rotation <rotatedAt> liegt bereit".
 *  2. request (Ziel → Entferner): frisch erzeugter ECDH-EINMAL-Schlüssel des
 *     Ziels, signiert mit dessen Geräte-Schlüssel. Ein Einmal-Schlüssel, weil
 *     Hardware-Geräte (Android Keystore/WebAuthn) mit ihrem Geräte-Schlüssel
 *     nicht ECDH-entschlüsseln können — signieren können alle.
 *  3. deliver (Entferner → Ziel): das neue Geheimnis, PWCv1-versiegelt gegen den
 *     Einmal-Schlüssel, innen zusätzlich vom Entferner signiert.
 *  4. ack     (Ziel → Entferner): übernommen — Ziel wird aus der Pendenz gestrichen.
 *
 * ── Vertrauensmodell (analog device-revocation.ts) ───────────────────────────
 * Beide Seiten verifizieren Signaturen AUSSCHLIESSLICH gegen das lokale,
 * P2P-aufgebaute Konto-Geräte-Roster (`account-devices.ts`, selbst-zertifiziert)
 * — nie gegen Server-Schlüssel. Das Ziel prüft zusätzlich gegen die
 * Geräte-Registry, dass der Aussteller NOCH zum Konto gehört: das frisch
 * entfernte Gerät steht zwar noch im Roster, aber nicht mehr in der Registry —
 * es kann also keine eigene „Rotation" unterschieben. Jeder Zweifel endet ohne
 * Übernahme (bewusst: lieber alter Schlüssel als fremder Schlüssel).
 *
 * ── 1843: der Konto-SCHLÜSSEL wechselt mit ───────────────────────────────────
 * Das Geheimnis ist symmetrisch; der Konto-Schlüssel ist ein Paar, und das
 * entfernte Gerät hält auch dessen privaten Teil. Darum wechselt beim Entfernen
 * auch er ({@link rotateAccountKeyForRemoval}, Card `4 Menschen Modul.md`
 * 4.118). Der neue private Teil reist auf GENAU diesem Handschlag: im
 * versiegelten `deliver`, neben dem Geheimnis. Er ist dort so gut belegt wie
 * das Geheimnis selbst — der Umschlag geht nur auf, wenn das Innere das neue
 * Geheimnis samt Unterschrift des (noch verknüpften) Ausstellers trägt, und
 * beides hat das entfernte Gerät nicht. Übernommen wird er nur über
 * {@link adoptAccountKeyFromIssuer}. Über den Geräte-Topf reist er erst NACH dem
 * Neustart des Abgleichs, also nur mit dem neuen Geheimnis.
 *
 * Zustellung ist beharrlich, nicht flüchtig: die offene Ziel-Liste liegt in
 * localStorage (`aregoland_account_secret_rotation_pending`); bei jedem frischen
 * Treffen mit einem eigenen Gerät (`onPeerReachable` in device-sync.ts) wird der
 * Handschlag erneut angestoßen, bis alle Ziele quittiert haben. Bis dahin lesen
 * rotierte Geräte alte Umschläge über die Lese-Gnadenfrist
 * (`aregoland_account_secret_prev`) weiter — gesendet wird immer mit dem neuen.
 */

import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import { signData, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import {
  generateAccountSecret,
  getAccountSecret,
  getAccountSecretRotatedAt,
  applyRotatedAccountSecret,
  clearPrevAccountSecret,
} from "@/app/auth/account-secret";
import { encryptStringForRecipient, decryptStringFromSender } from "@/app/lib/cross-owner-crypto";
import { bytesToBase64Url, base64UrlToBytes, jwkFromRawPoint } from "@/app/lib/device-pairing";
import { writeLocal, localKey } from "@/app/lib/local-store";

/** Sende-Callback — device-sync reicht `mesh.sendTo` herein (kein Import-Zyklus). */
export type RotationSend = (peerId: string, raw: string) => void;

/** Offene Rotations-Zustellung des Entferners (überlebt Reload/App-Schließen). */
const PENDING_KEY = localKey("aregoland_account_secret_rotation_pending", {
  stays: "transport",
  why: "Offene Zustell-Liste des Rotations-Handschlags, bis jedes Ziel-Gerät quittiert hat.",
});

interface PendingRotation {
  rotatedAt: string;
  targets: string[];
}

function loadPending(): PendingRotation | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingRotation>;
    if (typeof parsed?.rotatedAt !== "string" || !Array.isArray(parsed?.targets)) return null;
    const targets = parsed.targets.filter((t): t is string => typeof t === "string" && !!t);
    return targets.length ? { rotatedAt: parsed.rotatedAt, targets } : null;
  } catch {
    return null;
  }
}

function savePending(p: PendingRotation | null): void {
  try {
    if (p) writeLocal(PENDING_KEY, JSON.stringify(p));
    else localStorage.removeItem(PENDING_KEY);
  } catch { /* Quota — nächster Versuch persistiert */ }
  emitRotationChanged();
}

/**
 * 1531 (S6): Feuert nach jeder Änderung an der Pendenz — die Geräte-Liste hängt
 * daran und zeigt, solange der Wechsel noch aussteht. Ohne diesen Anstoß bliebe
 * die Karte bis zum nächsten Öffnen der Seite stehen, obwohl der Wechsel längst
 * durch ist: genau das stille Weiterbehaupten eines Zustands, das S6 verbietet.
 */
export const ACCOUNT_SECRET_ROTATION_CHANGED_EVENT = "aregoland-account-secret-rotation-changed";

function emitRotationChanged(): void {
  try {
    window.dispatchEvent(new CustomEvent(ACCOUNT_SECRET_ROTATION_CHANGED_EVENT));
  } catch { /* kein window (SSR/Test) — egal */ }
}

/**
 * 1531 (S6): Die Geräte, die den frischen Abgleich-Schlüssel noch NICHT haben —
 * leer, wenn nichts aussteht. Nur der Entferner weiß das: bei ihm liegt die
 * Pendenz, er ist der Einzige, der den neuen Schlüssel ausliefern kann.
 *
 * Ein Ziel-Gerät kann seinen eigenen Rückstand nicht kennen — es erfährt von der
 * Rotation erst in dem Moment, in dem es sie übernimmt. Darum steht die Karte auf
 * dem Gerät, an dem jemand entfernt hat, und nirgends sonst; etwas anderes wäre
 * eine Behauptung ohne Deckung (S7).
 */
export function getPendingRotationTargets(): string[] {
  return loadPending()?.targets ?? [];
}

/**
 * 1531: Rotation abgeschlossen — Pendenz weg UND die Lese-Gnadenfrist beenden.
 *
 * Ab hier sendet kein eigenes Gerät mehr mit dem alten Geheimnis, also braucht es
 * niemand mehr zum Lesen. Es liegen zu lassen hieße: das entfernte Gerät, das
 * genau dieses Geheimnis noch hat, käme auf unbegrenzte Zeit weiter mit Umschlägen
 * durch, die dieses Gerät annimmt (Befund 1531c).
 *
 * `dropPrevKey` zieht denselben Schlüssel auch aus dem laufenden Abgleich — sonst
 * bliebe er bis zum nächsten App-Start im Arbeitsspeicher scharf, und das Löschen
 * im Speicher wäre eine Buchhaltung ohne Wirkung.
 */
function finishRotation(): void {
  savePending(null);
  clearPrevAccountSecret();
  void (async () => {
    try {
      const m = await import("@/app/lib/device-sync");
      m.getDeviceSync().dropPrevKey();
    } catch { /* spätestens der nächste Start setzt ohne Vorgänger-Schlüssel auf */ }
  })();
}

// ── Kanonische Signatur-Zeichenketten (Sender und Empfänger bilden exakt dieselben) ──

function offerData(targetId: string, issuerId: string, rotatedAt: string): string {
  return `${targetId}secret-rotate-offer${issuerId}${rotatedAt}`;
}
function requestData(issuerId: string, targetId: string, rotatedAt: string, ephB64: string): string {
  return `${issuerId}secret-rotate-request${targetId}${rotatedAt}${ephB64}`;
}
function secretData(targetId: string, issuerId: string, rotatedAt: string, secret: string): string {
  return `${targetId}secret-rotate-secret${issuerId}${rotatedAt}${secret}`;
}

// ── Lazy-Zugriffe (device-sync/account-devices importieren dieses Modul — Zyklus vermeiden) ──

async function rosterPubkey(deviceId: string): Promise<JsonWebKey | null> {
  try {
    const m = await import("@/app/lib/account-devices");
    const entry = m.getAccountRoster().find((d) => d.deviceId === deviceId);
    return entry?.publicKeyJwk ?? null;
  } catch {
    return null;
  }
}

async function restartDeviceSync(whileStopped?: () => Promise<void>): Promise<void> {
  try {
    const m = await import("@/app/lib/device-sync");
    m.stopDeviceSync();
    if (whileStopped) { try { await whileStopped(); } catch { /* der Neustart kommt trotzdem */ } }
    await m.startDeviceSync();
  } catch { /* Sync startet spätestens beim nächsten App-Start mit neuem Material */ }
}

/** 1843: Fingerabdruck des aktuellen Konto-Schlüssels — leer ohne Schlüssel. */
async function currentAccountKeyFingerprint(): Promise<string> {
  try {
    const [{ getAccountPublicKeyJwk }, { accountKeyFingerprint }] = await Promise.all([
      import("@/app/lib/account-key"),
      import("@/app/lib/account-key-lineage"),
    ]);
    return await accountKeyFingerprint(getAccountPublicKeyJwk());
  } catch {
    return "";
  }
}

/**
 * 1843: Hat dieses Gerät den Konto-Schlüssel mit Fingerabdruck `fp` schon —
 * oder einen, der ihn abgelöst hat? Dann muss der Handschlag ihn nicht mehr
 * bringen. Ohne `fp` (Aussteller auf altem Stand) gibt es nichts zu holen.
 */
async function holdsAccountKeyAtLeast(fp: string): Promise<boolean> {
  if (!fp) return true;
  if ((await currentAccountKeyFingerprint()) === fp) return true;
  try {
    const { getAccountKeyLineage } = await import("@/app/lib/account-key");
    const { accountKeyFingerprint } = await import("@/app/lib/account-key-lineage");
    for (const r of getAccountKeyLineage()) {
      if ((await accountKeyFingerprint(r.prev)) === fp) return true;
    }
  } catch { /* im Zweifel neu anfragen — harmlos */ }
  return false;
}

/** 1843: Den mitgeschickten Konto-Schlüssel übernehmen — nur über die geprüfte Tür. */
async function adoptDeliveredAccountKey(raw: unknown): Promise<void> {
  if (!raw || typeof raw !== "object") return;
  try {
    const { adoptAccountKeyFromIssuer } = await import("@/app/lib/account-key");
    await adoptAccountKeyFromIssuer(raw as Parameters<typeof adoptAccountKeyFromIssuer>[0]);
  } catch { /* nächster Handschlag bringt ihn erneut */ }
}

/** Registry-Prüfung „gehört Gerät X noch zum Konto?" — gedrosselt gecacht.
 *  Registry nicht erreichbar / leer → Zweifel → `false` (keine Übernahme).
 *  1131a: Fehlt das EIGENE Gerät in der Antwort, handelt sie nicht (mehr) von
 *  diesem Konto-Cluster — auch das ist Zweifel und darf niemandem bescheinigen,
 *  dass er noch dazugehört. Der nächste Durchlauf (60 s) versucht es erneut. */
let clusterCache: { at: number; ids: Set<string> } | null = null;
async function isStillLinked(deviceId: string): Promise<boolean> {
  const now = Date.now();
  if (!clusterCache || now - clusterCache.at > 60_000) {
    try {
      const { readOwnClusterDevices } = await import("@/app/auth/identity");
      const { devices, self: ownEntry } = await readOwnClusterDevices();
      if (ownEntry !== 'listed') return false;
      clusterCache = { at: now, ids: new Set(devices.map((d) => d.deviceId)) };
    } catch {
      return false;
    }
  }
  return clusterCache.ids.has(deviceId);
}

/**
 * ENTFERNER-Seite: startet die Rotation nach einem erfolgreichen Entfernen.
 * Wechselt lokal sofort auf ein frisches Geheimnis (das alte bleibt Lese-
 * Gnadenfrist), merkt sich die noch zu beliefernden Ziel-Geräte und startet den
 * Sync neu — der Mesh-Neuaufbau stößt über `onPeerReachable` die Zustellung an.
 * Auch mit leerer Ziel-Liste (Zwei-Geräte-Konto) wird rotiert: genau dann ist
 * niemand mehr zu beliefern und das entfernte Gerät sofort ausgesperrt.
 */
export async function beginAccountSecretRotation(targetDeviceIds: string[]): Promise<{ keyRotated: boolean }> {
  const identity = loadIdentity();
  if (!identity) return { keyRotated: false };
  const targets = Array.from(new Set(targetDeviceIds.filter((id) => id && id !== identity.deviceId)));
  const rotatedAt = new Date().toISOString();
  applyRotatedAccountSecret(generateAccountSecret(), rotatedAt);
  // 1531: Ohne Ziele ist die Rotation im selben Atemzug fertig (Zwei-Geräte-Konto)
  // — dann braucht auch niemand die Lese-Gnadenfrist, und das entfernte Gerät ist
  // sofort ganz draußen statt für 14 Tage halb drin. Der Reihenfolge wegen VOR dem
  // Sync-Neustart: der liest den Vorgänger-Schlüssel beim Aufsetzen.
  if (targets.length) savePending({ rotatedAt, targets });
  else finishRotation();
  clusterCache = null;
  // 1843: Der Konto-Schlüssel wechselt, WÄHREND der Abgleich steht. Vorher läuft
  // er noch mit dem alten Geheimnis im Arbeitsspeicher — ein Zustands-Austausch
  // in diesem Moment trüge den neuen privaten Teil unter dem Geheimnis hinaus,
  // das das entfernte Gerät kennt. Danach setzt der Abgleich mit dem neuen auf.
  // Auch ohne Ziele (Zwei-Geräte-Konto): der Schlüssel des entfernten Geräts soll
  // nirgends mehr ausweisen.
  // 1843r: Ob der Wechsel wirklich lief, sagt der Aufrufer dem Menschen — nur
  // dann steht in der Notiz, dass sich das Gerät nicht mehr ausweisen kann.
  let keyRotated = false;
  await restartDeviceSync(async () => {
    const { rotateAccountKeyForRemoval } = await import("@/app/lib/account-key");
    keyRotated = !!(await rotateAccountKeyForRemoval());
  });
  return { keyRotated };
}

// Offer-Resends pro Ziel drosseln (onPeerReachable kann rasch mehrfach feuern).
const offerSentAt = new Map<string, number>();
const OFFER_THROTTLE_MS = 10_000;

/**
 * ENTFERNER-Seite: ein eigenes Gerät ist frisch erreichbar — steht es noch auf
 * der Pendenz-Liste, den Handschlag (erneut) anbieten. Von device-sync.ts aus
 * `onPeerReachable` gerufen; No-op ohne offene Rotation.
 */
export function nudgeRotationDelivery(peerId: string, send: RotationSend): void {
  const pending = loadPending();
  if (!pending || !pending.targets.includes(peerId)) return;
  const identity = loadIdentity();
  if (!identity) return;
  const now = Date.now();
  if (now - (offerSentAt.get(peerId) ?? 0) < OFFER_THROTTLE_MS) return;
  offerSentAt.set(peerId, now);
  void (async () => {
    try {
      const sig = await signData(
        getSigningKey(identity),
        offerData(peerId, identity.deviceId, pending.rotatedAt),
      );
      // 1843: Welcher Konto-Schlüssel mitkommt. Nicht unterschrieben und nicht
      // nötig: er entscheidet nur, ob das Ziel noch einmal ANFRAGT — übernommen
      // wird ausschließlich, was im versiegelten `deliver` steckt.
      const keyFp = await currentAccountKeyFingerprint();
      send(peerId, JSON.stringify({
        _dsrot: "offer",
        from: identity.deviceId,
        to: peerId,
        rotated_at: pending.rotatedAt,
        sig,
        ...(keyFp ? { key_fp: keyFp } : {}),
      }));
    } catch { /* nächstes Treffen versucht es erneut */ }
  })();
}

/** Einmal-Schlüssel des Ziels, pro Aussteller+Rotation — nur im Arbeitsspeicher.
 *  Geht er verloren (Reload), beginnt der Handschlag beim nächsten offer neu. */
const ephemeralKeys = new Map<string, JsonWebKey>();

/**
 * Verarbeitet einen `_dsrot`-Frame von einem eigenen Gerät (beide Seiten des
 * Handschlags). Von device-sync.ts aus `handleIncomingFrame` gerufen. Jeder
 * Prüf-Fehlschlag endet still — kein Wipe-Äquivalent, nur keine Übernahme.
 */
export async function handleRotationFrame(
  parsed: Record<string, unknown>,
  fromPeer: string,
  send: RotationSend,
): Promise<void> {
  const identity = loadIdentity();
  if (!identity) return;
  const kind = parsed._dsrot;
  const from = typeof parsed.from === "string" ? parsed.from : null;
  const to = typeof parsed.to === "string" ? parsed.to : null;
  const rotatedAt = typeof parsed.rotated_at === "string" ? parsed.rotated_at : null;
  if (!from || !to || !rotatedAt) return;
  if (to !== identity.deviceId || from === identity.deviceId) return;

  // ZIEL-Seite: Angebot — Aussteller verifizieren, Einmal-Schlüssel zurück.
  if (kind === "offer") {
    const applied = getAccountSecretRotatedAt();
    const offeredKeyFp = typeof parsed.key_fp === "string" ? parsed.key_fp : "";
    if (applied && applied >= rotatedAt && await holdsAccountKeyAtLeast(offeredKeyFp)) {
      // Diese (oder eine neuere) Rotation ist schon übernommen — nur quittieren,
      // damit der Entferner seine Pendenz schließt. 1843: aber nur, wenn auch der
      // Konto-Schlüssel schon da ist; sonst wird er unten neu angefragt.
      send(fromPeer, JSON.stringify({ _dsrot: "ack", from: identity.deviceId, to: from, rotated_at: rotatedAt }));
      return;
    }
    const issuerPub = await rosterPubkey(from);
    if (!issuerPub) return; // unbekannter Aussteller → keine Übernahme
    const sigOk = await verifyAnyIdentitySignature(
      issuerPub, String(parsed.sig ?? ""), offerData(identity.deviceId, from, rotatedAt),
    ).catch(() => false);
    if (!sigOk) return;
    // KERN gegen das entfernte Gerät als falschen Aussteller: es steht noch im
    // Roster, aber nicht mehr in der Registry — nur noch-verknüpfte dürfen rotieren.
    if (!(await isStillLinked(from))) return;
    try {
      const pair = await crypto.subtle.generateKey(
        { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"],
      );
      const pubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
      const privJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
      const ephB64 = bytesToBase64Url(pubRaw);
      ephemeralKeys.set(`${from}:${rotatedAt}`, privJwk);
      const sig = await signData(
        getSigningKey(identity),
        requestData(from, identity.deviceId, rotatedAt, ephB64),
      );
      send(fromPeer, JSON.stringify({
        _dsrot: "request",
        from: identity.deviceId,
        to: from,
        rotated_at: rotatedAt,
        eph: ephB64,
        sig,
      }));
    } catch { /* nächstes offer startet den Handschlag neu */ }
    return;
  }

  // ENTFERNER-Seite: signierte Anfrage eines Pendenz-Ziels — Geheimnis versiegeln.
  if (kind === "request") {
    const pending = loadPending();
    if (!pending || pending.rotatedAt !== rotatedAt || !pending.targets.includes(from)) return;
    const ephB64 = typeof parsed.eph === "string" ? parsed.eph : null;
    if (!ephB64) return;
    const targetPub = await rosterPubkey(from);
    if (!targetPub) return;
    const sigOk = await verifyAnyIdentitySignature(
      targetPub, String(parsed.sig ?? ""), requestData(identity.deviceId, from, rotatedAt, ephB64),
    ).catch(() => false);
    if (!sigOk) return; // niemand kann sich einen fremden Einmal-Schlüssel erschleichen
    const secret = getAccountSecret();
    if (!secret) return;
    try {
      const ephJwk = jwkFromRawPoint(base64UrlToBytes(ephB64));
      if (!ephJwk) return;
      const innerSig = await signData(
        getSigningKey(identity),
        secretData(from, identity.deviceId, rotatedAt, secret),
      );
      // 1843: Der aktuelle Konto-Schlüssel samt Kette reist im selben Umschlag.
      let accountKey: unknown = null;
      try {
        const { getAccountKeyRecordForRotation } = await import("@/app/lib/account-key");
        const rec = getAccountKeyRecordForRotation();
        if (rec && (rec.lineage?.length ?? 0) > 0) accountKey = rec;
      } catch { /* ohne Schlüssel — das Ziel fragt beim nächsten Angebot neu */ }
      const sealed = await encryptStringForRecipient(from, ephJwk, JSON.stringify({
        v: 1,
        secret,
        rotated_at: rotatedAt,
        issuer: identity.deviceId,
        sig: innerSig,
        ...(accountKey ? { account_key: accountKey } : {}),
      }));
      send(fromPeer, JSON.stringify({
        _dsrot: "deliver",
        from: identity.deviceId,
        to: from,
        rotated_at: rotatedAt,
        sealed,
      }));
    } catch { /* nächster Anlauf über offer/request */ }
    return;
  }

  // ZIEL-Seite: versiegeltes Geheimnis — entschlüsseln, innen verifizieren, übernehmen.
  if (kind === "deliver") {
    const ephPriv = ephemeralKeys.get(`${from}:${rotatedAt}`);
    const sealed = typeof parsed.sealed === "string" ? parsed.sealed : null;
    if (!ephPriv || !sealed) return;
    let inner: Record<string, unknown>;
    try {
      inner = JSON.parse(await decryptStringFromSender(ephPriv, identity.deviceId, sealed)) as Record<string, unknown>;
    } catch {
      return;
    }
    if (!inner || inner.v !== 1) return;
    const secret = typeof inner.secret === "string" ? inner.secret : null;
    if (!secret || inner.rotated_at !== rotatedAt || inner.issuer !== from) return;
    const issuerPub = await rosterPubkey(from);
    if (!issuerPub) return;
    const sigOk = await verifyAnyIdentitySignature(
      issuerPub, String(inner.sig ?? ""), secretData(identity.deviceId, from, rotatedAt, secret),
    ).catch(() => false);
    if (!sigOk) return;
    ephemeralKeys.delete(`${from}:${rotatedAt}`);
    // 1843: Aussteller und Geheimnis sind geprüft — jetzt, und nur jetzt, darf
    // der mitgeschickte Konto-Schlüssel herein. Vor dem Neustart des Abgleichs,
    // damit der neue Schlüssel schon gilt, wenn er wieder Listen verschickt.
    await adoptDeliveredAccountKey(inner.account_key);
    const applied = getAccountSecretRotatedAt();
    if (!applied || applied < rotatedAt) {
      applyRotatedAccountSecret(secret, rotatedAt);
      // Eine evtl. schon angelaufene „Abgleich gestört"-Beweislage stammt aus dem
      // Schlüssel-Übergang — mit dem frischen Geheimnis ist sie wertlos.
      try {
        const m = await import("@/app/lib/device-sync");
        m.clearSyncDecryptFailure();
        m.getDeviceSync().resetDecryptFailureCounters();
      } catch { /* rein kosmetisch */ }
      // Ack raus, DANN neu aufsetzen — kleiner Versatz, damit der Frame die
      // Leitung noch verlässt, bevor der Mesh-Neuaufbau sie schließt.
      send(fromPeer, JSON.stringify({ _dsrot: "ack", from: identity.deviceId, to: from, rotated_at: rotatedAt }));
      setTimeout(() => { void restartDeviceSync(); }, 500);
      return;
    }
    send(fromPeer, JSON.stringify({ _dsrot: "ack", from: identity.deviceId, to: from, rotated_at: rotatedAt }));
    return;
  }

  // ENTFERNER-Seite: Quittung — Ziel aus der Pendenz streichen.
  if (kind === "ack") {
    const pending = loadPending();
    if (!pending || pending.rotatedAt !== rotatedAt) return;
    const rest = pending.targets.filter((t) => t !== from);
    // 1531: Das letzte Ziel hat quittiert → alle eigenen Geräte senden mit dem
    // neuen Geheimnis, die Lese-Gnadenfrist hat ihren Zweck erfüllt.
    if (rest.length) savePending({ rotatedAt: pending.rotatedAt, targets: rest });
    else finishRotation();
    return;
  }
}
