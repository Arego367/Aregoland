/**
 * Test-Helfer zu `guardian-audit-rebind.spec.ts` (Deckblatt 1375r).
 *
 * Fährt BEIDE Seiten des Umhängens mit den echten Modulen und echten Schlüsseln:
 * `flushAuditRebind` (Verwalter-Gerät) und `acceptGuardianAuditRebind`
 * (Kind-Gerät). Kein Nachbau — nachgebaute Krypto prüft am Ende nur sich selbst.
 *
 * WORUM ES GEHT: Eine Verlaufs-Notiz erreicht nur das Gerät, für das sie
 * unterschrieben wurde. Hat ein Kind nur EIN Gerät und geht genau das verloren,
 * kommt sie nirgends an — beim Konto-Anker ist das der Regelfall, weil „Gerät
 * meines Kindes ersetzen" ihn mit der Kennung des verlorenen Handys holt
 * (gemessen 1375o). Der Verwalter bindet sie darum beim Koppeln des
 * Ersatzgeräts neu, mit EINER Unterschrift über die ganze Liste.
 */
import { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import {
  markDeviceForAuditRebind,
  flushAuditRebind,
  hasAuditRebindPending,
  syncAuditRebindFromState,
  rescueAuditNotesBeforeDeviceRemoval,
  farewellAuditAndClear,
} from '@/app/lib/guardian-audit-notify';
import { clearGuardianDeliveriesForChild } from '@/app/lib/guardian-delivery-outbox';
import { loadGuardianDeliveries } from '@/app/lib/guardian-delivery-outbox';
import {
  acceptGuardianAuditRebind,
  loadChildGuardianAudit,
  recordVerifiedGuardianAction,
} from '@/app/lib/child-guardian-audit';

interface Partei {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
}

/** Kennung aus dem Schlüssel gerechnet — sonst greift der Selbst-Zertifizierungs-Riegel. */
async function machePartei(): Promise<Partei> {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

const KEYS = [
  'aregoland_audit_rebind_done',
  'aregoland_audit_rebind_orphans',
  'aregoland_identity',
  'aregoland_linked_children',
  'aregoland_pending_guardian_deliveries',
  'aregoland_guardian_audit_detail',
  'aregoland_child_guardian_audit',
  'aregoland_audit_rebind_pending',
];

let verwalter: Partei | null = null;
let altesGeraet: Partei | null = null;
let neuesGeraet: Partei | null = null;

/** Der Vorgang, der beim alten Gerät hängen blieb. */
const VORGANG = { kategorie: 'konto', aktion: 'account_anchor_read', timestamp: '2026-08-20T10:00:00.000Z' };

// ── Verwalter-Seite ──────────────────────────────────────────────────────────

/**
 * Ein Kind mit einem VERLORENEN Gerät und einem frisch gekoppelten Ersatz. Für
 * das alte Gerät liegt eine Verlaufs-Notiz in der Outbox — genau der Zustand,
 * den der Anker-Abruf beim Geräte-Ersatz hinterlässt.
 */
export async function senderAufbauen(): Promise<void> {
  for (const k of KEYS) localStorage.removeItem(k);
  verwalter = await machePartei();
  altesGeraet = await machePartei();
  neuesGeraet = await machePartei();

  // Beide Geräte gehören DEMSELBEN Kind-Menschen (gleiche `groupId`).
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: altesGeraet.deviceId, groupId: altesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
      { childId: neuesGeraet.deviceId, groupId: altesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  // Die hängengebliebene Notiz — genau so legt `noteGuardianAction` sie ab.
  localStorage.setItem(
    'aregoland_pending_guardian_deliveries',
    JSON.stringify([
      {
        childId: altesGeraet.deviceId,
        key: `audit:${VORGANG.aktion}:${VORGANG.timestamp}`,
        createdAt: 1_755_000_000_000,
        message: {
          type: 'guardian_audit_note',
          child_id: altesGeraet.deviceId,
          guardian_id: verwalter.deviceId,
          kategorie: VORGANG.kategorie,
          aktion: VORGANG.aktion,
          timestamp: VORGANG.timestamp,
          signature: 'alte-handlungs-unterschrift',
          guardian_public_key_jwk: verwalter.publicKeyJwk,
        },
      },
    ]),
  );
}

export interface SenderErgebnis {
  /** Steht der Umhäng-Auftrag noch offen? */
  offen: boolean;
  /** Die eingereihten Umhäng-Pakete: Ziel + Zahl der Einträge. */
  pakete: { ziel: string; anzahl: number; erster: string }[];
}

function senderErgebnis(): SenderErgebnis {
  const pakete = loadGuardianDeliveries()
    .filter((i) => (i.message as { type?: string }).type === 'guardian_audit_rebind')
    .map((i) => {
      const m = i.message as { entries?: { kategorie: string; aktion: string; timestamp: string }[] };
      return {
        ziel: i.childId,
        anzahl: m.entries?.length ?? 0,
        erster: m.entries?.[0] ? `${m.entries[0].aktion}@${m.entries[0].timestamp}` : '',
      };
    });
  return { offen: hasAuditRebindPending(), pakete };
}

/** Das Ersatzgerät koppelt → vormerken → abarbeiten. */
export async function koppelnUndUmhaengen(): Promise<SenderErgebnis> {
  if (!verwalter || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  markDeviceForAuditRebind(neuesGeraet.deviceId);
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return senderErgebnis();
}

/**
 * Dasselbe, aber das Unterschreiben scheitert (Fingerabdruck abgelehnt / kein
 * Schlüssel greifbar). Der Merker muss LIEGEN BLEIBEN (**P16**).
 */
export async function umhaengenMitFehlschlag(): Promise<SenderErgebnis> {
  if (!verwalter || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  markDeviceForAuditRebind(neuesGeraet.deviceId);
  // Ein Schlüssel, den `signData` nicht importieren kann → wirft.
  await flushAuditRebind(verwalter, { privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'kaputt' } as JsonWebKey });
  return senderErgebnis();
}

/**
 * Der ECHTE Zustand unmittelbar nach dem Koppeln: Der Verwalter-Cache
 * `aregoland_linked_children` kennt das frische Gerät noch NICHT — er füllt sich
 * nur aus `auth_ok`, und der Verwalter hängt schon an einer offenen Verbindung.
 *
 * Wird das mit „nichts umzuhängen" verwechselt, räumt der Hintergrund-Takt den
 * Merker binnen 30 s ab und die Notizen sind für immer verwaist — ausgerechnet
 * im Ein-Geräte-Fall, für den dieser Weg gebaut ist. Der Merker muss also
 * LIEGEN BLEIBEN, bis der Cache aufholt.
 */
export async function koppelnBevorDerCacheAufholt(): Promise<SenderErgebnis> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: altesGeraet.deviceId, groupId: altesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  markDeviceForAuditRebind(neuesGeraet.deviceId);
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return senderErgebnis();
}

/** Und sobald der Cache aufgeholt hat (`auth_ok`), läuft das Umhängen nach. */
export async function cacheHoltAufUndDannUmhaengen(): Promise<SenderErgebnis> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  await koppelnBevorDerCacheAufholt();
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: altesGeraet.deviceId, groupId: altesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
      { childId: neuesGeraet.deviceId, groupId: altesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return senderErgebnis();
}

/**
 * Unbekanntes Gerät UND gar keine Notiz offen: Dann ist beweisbar nichts mehr
 * umzuhängen, der Merker darf weg — sonst bliebe er unsterblich, wenn das Gerät
 * nie auftaucht (Kind zwischenzeitlich gelöst).
 */
export async function unbekanntesGeraetUndNichtsOffen(): Promise<SenderErgebnis> {
  if (!verwalter || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  localStorage.removeItem('aregoland_pending_guardian_deliveries');
  localStorage.setItem('aregoland_linked_children', JSON.stringify([]));
  markDeviceForAuditRebind(neuesGeraet.deviceId);
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return senderErgebnis();
}

/**
 * 1375w — DER PUSH GEHT VERLOREN. `child_linked` ist live-only: kommt er nicht
 * an, sendet der Server nur einen inhaltslosen Weck-Ruf und puffert nichts.
 * Hier wird also NICHT vorgemerkt; stattdessen holt der Verwalter den Zustand
 * beim naechsten `auth_ok` (Cache frisch) selbst nach.
 *
 * Ohne die Ableitung passiert gar nichts: Cache kennt beide Geraete, die Notiz
 * liegt da — und niemand haengt sie um.
 */
export async function ohnePushDannAuthOk(): Promise<SenderErgebnis> {
  if (!verwalter || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  // Kein markDeviceForAuditRebind — der Push ist weg.
  syncAuditRebindFromState();
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return senderErgebnis();
}

/**
 * 1375w — der Weg ganz ohne Push: Das KIND geht online und fragt seine Verwalter
 * nach Offenem (`child_pull_guardian_settings`). Derselbe Zustands-Abgleich.
 */
export async function ohnePushDannKindPull(): Promise<SenderErgebnis> {
  if (!verwalter || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  syncAuditRebindFromState();
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return senderErgebnis();
}

/**
 * 1375w — der Abgleich darf NICHT bei jedem Verbindungsaufbau neu unterschreiben.
 * Die Notizen des toten Geraets bleiben ja liegen, die Bedingung waere sonst fuer
 * immer wahr — bei einem Passkey-Konto ein Fingerabdruck-Dialog je `auth_ok`.
 */
export async function zweiterAbgleichUnterschreibtNichtNochmal(): Promise<{ ersteRunde: number; zweiteRunde: number }> {
  if (!verwalter || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  syncAuditRebindFromState();
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  const ersteRunde = senderErgebnis().pakete.length;
  // Das Kind quittiert — das Umhaeng-Paket faellt aus der Outbox, die alte Notiz
  // fuer das tote Geraet bleibt (sie wird nie quittiert). Genau der Zustand, in
  // dem ein naiver Abgleich erneut vormerken wuerde.
  const rest = loadGuardianDeliveries().filter(
    (i) => (i.message as { type?: string }).type !== 'guardian_audit_rebind',
  );
  localStorage.setItem('aregoland_pending_guardian_deliveries', JSON.stringify(rest));
  syncAuditRebindFromState();
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return { ersteRunde, zweiteRunde: senderErgebnis().pakete.length };
}

/**
 * 1375w — zwei LEBENDE Geraete duerfen den Abgleich nicht ausloesen. Beide haben
 * aus dem Fan-out je eine eigene Notiz zum selben Vorgang; da ist nichts
 * umzuhaengen, und niemand soll dafuer unterschreiben.
 */
export async function zweiLebendeGeraeteLoesenNichtsAus(): Promise<SenderErgebnis> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  const vorhandene = loadGuardianDeliveries();
  // Dem neuen Geraet seine EIGENE Notiz zum selben Vorgang danebenlegen.
  vorhandene.push({
    childId: neuesGeraet.deviceId,
    key: `audit:${VORGANG.aktion}:${VORGANG.timestamp}`,
    createdAt: 1_755_000_000_000,
    message: {
      type: 'guardian_audit_note',
      child_id: neuesGeraet.deviceId,
      guardian_id: verwalter.deviceId,
      kategorie: VORGANG.kategorie,
      aktion: VORGANG.aktion,
      timestamp: VORGANG.timestamp,
      signature: 'eigene-handlungs-unterschrift',
      guardian_public_key_jwk: verwalter.publicKeyJwk,
    },
  } as never);
  localStorage.setItem('aregoland_pending_guardian_deliveries', JSON.stringify(vorhandene));
  syncAuditRebindFromState();
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return senderErgebnis();
}

/**
 * 1375al — Schluessel-gebundenes Konto: beim Abschied wird NICHT unterschrieben.
 *
 * Der Unterschied zum Fehlschlag-Fall ist mit Absicht messbar: Wuerde hier doch
 * `signData` gerufen, wuerfe der kaputte Schluessel, und die Waisen blieben
 * liegen (das ist der 1375aj-Weg). Sind sie weg, ist bewiesen, dass gar nicht
 * erst unterschrieben wurde.
 *
 * Die gehaltenen Notizen bleiben — sie tragen ihre Handlungs-Unterschrift und
 * reisen gewoehnlich weiter. Alles andere fuer das Geraet wird geraeumt (483h).
 */
export async function abschiedBeiHardwareKonto(): Promise<{ notizen: number; einstellungen: number; waisen: number; pakete: number }> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  // Eine Waise anlegen (kommt immer von einem ersetzten Geraet).
  rescueAuditNotesBeforeDeviceRemoval(altesGeraet.deviceId);
  clearGuardianDeliveriesForChild(altesGeraet.deviceId);
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: neuesGeraet.deviceId, groupId: neuesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  // Dazu eine gehaltene Verlaufs-Notiz UND eine Einstellung fuer das Kind.
  const rest = loadGuardianDeliveries();
  rest.push({
    childId: neuesGeraet.deviceId,
    key: 'audit:art20_export:2026-08-28T09:00:00.000Z',
    createdAt: 1_755_000_000_000,
    message: {
      type: 'guardian_audit_note', child_id: neuesGeraet.deviceId, guardian_id: verwalter.deviceId,
      kategorie: 'export', aktion: 'art20_export', timestamp: '2026-08-28T09:00:00.000Z',
      signature: 'echte-handlungs-unterschrift', guardian_public_key_jwk: verwalter.publicKeyJwk,
    },
  } as never);
  rest.push({
    childId: neuesGeraet.deviceId,
    key: 'setting:language',
    createdAt: 1_755_000_000_000,
    message: { type: 'child_settings_update', child_id: neuesGeraet.deviceId, kategorie: 'language' },
  } as never);
  localStorage.setItem('aregoland_pending_guardian_deliveries', JSON.stringify(rest));

  await farewellAuditAndClear(
    { ...verwalter, keyType: 'webauthn' },
    { privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'kaputt' } as JsonWebKey },
    neuesGeraet.deviceId,
  );

  const alle = loadGuardianDeliveries();
  const waisen = JSON.parse(localStorage.getItem('aregoland_audit_rebind_orphans') ?? '[]');
  return {
    notizen: alle.filter((i) => (i.message as { type?: string }).type === 'guardian_audit_note').length,
    einstellungen: alle.filter((i) => (i.message as { type?: string }).type === 'child_settings_update').length,
    waisen: Array.isArray(waisen) ? waisen.length : 0,
    pakete: alle.filter((i) => (i.message as { type?: string }).type === 'guardian_audit_rebind').length,
  };
}

/**
 * 1375aj — Scheitert die Unterschrift BEIM ABSCHIED, darf nichts angefasst sein.
 *
 * Vorher lag das Räumen vor dem `await`: Unterschrift abgelehnt hiess 0 Notizen,
 * 0 Waisen, 0 Pakete — alles weg, und der `catch` schrieb nur in die Konsole.
 * Bei einem schluessel-gebundenen Konto ist das kein Randfall, sondern ein
 * Fingerabdruck-Dialog, den man wegdrueckt.
 */
export async function abschiedMitFehlschlagLaesstAllesLiegen(): Promise<{ notizen: number; waisen: number; pakete: number }> {
  if (!verwalter || !altesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  await farewellAuditAndClear(
    verwalter,
    { privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'kaputt' } as JsonWebKey },
    altesGeraet.deviceId,
  );
  const alle = loadGuardianDeliveries();
  const waisen = JSON.parse(localStorage.getItem('aregoland_audit_rebind_orphans') ?? '[]');
  return {
    notizen: alle.filter((i) => (i.message as { type?: string }).type === 'guardian_audit_note').length,
    waisen: Array.isArray(waisen) ? waisen.length : 0,
    pakete: alle.filter((i) => (i.message as { type?: string }).type === 'guardian_audit_rebind').length,
  };
}

/** Dasselbe mit vorher geretteten Waisen — auch die duerfen nicht verschwinden. */
export async function abschiedMitFehlschlagLaesstWaisenLiegen(): Promise<{ waisen: number; pakete: number }> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  rescueAuditNotesBeforeDeviceRemoval(altesGeraet.deviceId);
  clearGuardianDeliveriesForChild(altesGeraet.deviceId);
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: neuesGeraet.deviceId, groupId: neuesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  await farewellAuditAndClear(
    verwalter,
    { privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'kaputt' } as JsonWebKey },
    neuesGeraet.deviceId,
  );
  const waisen = JSON.parse(localStorage.getItem('aregoland_audit_rebind_orphans') ?? '[]');
  return {
    waisen: Array.isArray(waisen) ? waisen.length : 0,
    pakete: loadGuardianDeliveries().filter((i) => (i.message as { type?: string }).type === 'guardian_audit_rebind').length,
  };
}

/**
 * 1375af — Beim LÖSEN wird zugestellt, dann geräumt.
 *
 * Vorher warf das Räumen die noch offene Notiz weg; danach erreicht sie niemand
 * mehr, weil der Weg zum Umhängen allein über die Kind-Liste geht. Jetzt reist
 * sie im selben Zug mit — und der Speicher des Verwalters ist danach leer.
 */
export async function loesenStelltVorherZu(): Promise<{ pakete: number; ziele: string[]; anzahl: number; notizenDanach: number; waisenDanach: boolean }> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  await farewellAuditAndClear(verwalter, { privateKeyJwk: verwalter.privateKeyJwk }, altesGeraet.deviceId);
  const alle = loadGuardianDeliveries();
  const pakete = alle.filter((i) => (i.message as { type?: string }).type === 'guardian_audit_rebind');
  const waisen = localStorage.getItem('aregoland_audit_rebind_orphans');
  return {
    pakete: pakete.length,
    ziele: pakete.map((i) => i.childId).sort(),
    anzahl: (pakete[0]?.message as { entries?: unknown[] })?.entries?.length ?? 0,
    notizenDanach: alle.filter((i) => (i.message as { type?: string }).type === 'guardian_audit_note').length,
    waisenDanach: !!waisen && waisen !== '[]',
  };
}

/**
 * 1375af — auch die schon GERETTETEN Beschreibungen eines entfernten Geräts
 * reisen beim Lösen mit. Sonst bliebe genau der Rest liegen, den 1375ae als
 * unzustellbar gemessen hat.
 */
export async function loesenNimmtAuchDieWaisenMit(): Promise<{ anzahl: number; waisenDanach: boolean }> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  // Altes Gerät entfernen -> Beschreibung liegt als Waise.
  rescueAuditNotesBeforeDeviceRemoval(altesGeraet.deviceId);
  clearGuardianDeliveriesForChild(altesGeraet.deviceId);
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: neuesGeraet.deviceId, groupId: neuesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  // Und jetzt wird die ganze Verknüpfung gelöst.
  await farewellAuditAndClear(verwalter, { privateKeyJwk: verwalter.privateKeyJwk }, neuesGeraet.deviceId);
  const paket = loadGuardianDeliveries().find(
    (i) => (i.message as { type?: string }).type === 'guardian_audit_rebind',
  );
  const waisen = localStorage.getItem('aregoland_audit_rebind_orphans');
  return {
    anzahl: (paket?.message as { entries?: unknown[] })?.entries?.length ?? 0,
    waisenDanach: !!waisen && waisen !== '[]',
  };
}

/**
 * 1375ad — L2: Zwischen Entfernen und Umhaengen liegt ein `auth_ok`.
 *
 * Der Server rechnet die Gruppen-Kennung bei jedem `auth_ok` neu (aeltestes noch
 * vorhandenes Geraet). Beim Ersatz ist das alte Geraet das aeltere, also der
 * Repraesentant — nach dem Entfernen wandert die Gruppe auf das Ersatzgeraet.
 * Wer unter der alten Gruppe abgelegt hat, findet nichts mehr wieder.
 */
export async function entfernenDannAuthOkMitNeuerGruppe(): Promise<SenderErgebnis> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  rescueAuditNotesBeforeDeviceRemoval(altesGeraet.deviceId);
  clearGuardianDeliveriesForChild(altesGeraet.deviceId);
  // auth_ok NACH dem Entfernen: das alte Geraet ist raus, und die Gruppen-Kennung
  // ist jetzt die des ERSATZGERAETS — genau wie `repByHash` sie rechnet.
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: neuesGeraet.deviceId, groupId: neuesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  syncAuditRebindFromState();
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return senderErgebnis();
}

/**
 * 1375ad — L3: der von mir selbst beschriebene Normalfall. Beim Entfernen kennt
 * der Cache das Ersatzgeraet noch NICHT, danach kommt das erste `auth_ok` mit
 * neuer Gruppen-Kennung.
 */
export async function entfernenOhneErsatzImCacheDannAuthOk(): Promise<SenderErgebnis> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: altesGeraet.deviceId, groupId: altesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  rescueAuditNotesBeforeDeviceRemoval(altesGeraet.deviceId);
  clearGuardianDeliveriesForChild(altesGeraet.deviceId);
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: neuesGeraet.deviceId, groupId: neuesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  syncAuditRebindFromState();
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return senderErgebnis();
}

/**
 * 1375ad — L4, der schlimmste: Das Kind meldet sich, bevor der Verwalter neu
 * verbindet. Der Cache fuehrt das entfernte Geraet noch — es darf trotzdem NIE
 * Ziel werden, sonst wird an ein Geraet zugestellt, das nicht mehr zum Konto
 * gehoert, und der Rueckhalt ist danach weg.
 */
export async function kindPullVorAuthOkNachEntfernen(): Promise<{ zieleEntferntesGeraet: number; pakete: number; waisenDa: boolean }> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: altesGeraet.deviceId, groupId: altesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  rescueAuditNotesBeforeDeviceRemoval(altesGeraet.deviceId);
  clearGuardianDeliveriesForChild(altesGeraet.deviceId);
  // Cache noch NICHT aufgeholt: das entfernte Geraet steht weiter drin.
  syncAuditRebindFromState();
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  const pakete = loadGuardianDeliveries().filter(
    (i) => (i.message as { type?: string }).type === 'guardian_audit_rebind',
  );
  const waisen = localStorage.getItem('aregoland_audit_rebind_orphans');
  return {
    zieleEntferntesGeraet: pakete.filter((i) => i.childId === altesGeraet!.deviceId).length,
    pakete: pakete.length,
    waisenDa: !!waisen && waisen !== '[]',
  };
}

/**
 * 1375ad — zwei verbliebene Geraete duerfen nicht auf eines eingeengt werden.
 * Frueher warf der erste Erfolg die Waisen weg, das zweite Geraet ging leer aus.
 */
export async function zweiVerbliebeneGeraeteBeideBedient(): Promise<{ ziele: string[]; anzahlen: number[] }> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  const zweites = await machePartei();
  rescueAuditNotesBeforeDeviceRemoval(altesGeraet.deviceId);
  clearGuardianDeliveriesForChild(altesGeraet.deviceId);
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: neuesGeraet.deviceId, groupId: neuesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
      { childId: zweites.deviceId, groupId: neuesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  syncAuditRebindFromState();
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  const pakete = loadGuardianDeliveries().filter(
    (i) => (i.message as { type?: string }).type === 'guardian_audit_rebind',
  );
  return {
    ziele: pakete.map((i) => i.childId).sort(),
    anzahlen: pakete.map((i) => (i.message as { entries?: unknown[] }).entries?.length ?? 0),
  };
}

/**
 * 1375aa — DER ANGELEITETE ABLAUF: Nach dem Koppeln rät die App selbst, das alte
 * Gerät zu entfernen (`childDeviceReplaceOldHint`), und der Knopf liegt im
 * selben Bild. Das Entfernen räumt die Outbox dieses Geräts — und damit die
 * Verlaufs-Notiz, bevor sie umgehängt werden konnte.
 *
 * In der gemessenen Reihenfolge: Anker -> koppeln -> Takt (Cache kennt B noch
 * nicht) -> ENTFERNEN -> Takt. Ohne die Rettung steht am Ende nichts.
 */
export async function ersatzAblaufMitEntfernen(): Promise<SenderErgebnis & { notizenNachEntfernen: number }> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  // Der Cache kennt das frisch gekoppelte Geraet noch nicht — so ist es echt.
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: altesGeraet.deviceId, groupId: altesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  markDeviceForAuditRebind(neuesGeraet.deviceId);
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });

  // Der Verwalter entfernt das alte Geraet — genau so, wie die App es ihm sagt.
  rescueAuditNotesBeforeDeviceRemoval(altesGeraet.deviceId);
  clearGuardianDeliveriesForChild(altesGeraet.deviceId);
  const notizenNachEntfernen = loadGuardianDeliveries().filter(
    (i) => (i.message as { type?: string }).type === 'guardian_audit_note',
  ).length;

  // Danach holt der Cache auf (auth_ok) und der Takt laeuft erneut.
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: neuesGeraet.deviceId, groupId: altesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  syncAuditRebindFromState();
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return { ...senderErgebnis(), notizenNachEntfernen };
}

/**
 * 1375aa — dasselbe, aber das Ersatzgerät steht beim Entfernen schon im Cache.
 * Dann darf es gar nicht erst zum Waisen-Umweg kommen.
 */
export async function entfernenWennErsatzSchonBekannt(): Promise<SenderErgebnis> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  rescueAuditNotesBeforeDeviceRemoval(altesGeraet.deviceId);
  clearGuardianDeliveriesForChild(altesGeraet.deviceId);
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: neuesGeraet.deviceId, groupId: altesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return senderErgebnis();
}

/**
 * 1375aa — scheitert die Unterschrift NACH dem Entfernen, dürfen die geretteten
 * Notizen nicht verloren sein: der naechste Anlauf stellt sie zu (**P16**).
 */
export async function entfernenDannFehlschlagDannErfolg(): Promise<{ nachFehlschlag: number; offenNachFehlschlag: boolean; nachErfolg: number }> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  rescueAuditNotesBeforeDeviceRemoval(altesGeraet.deviceId);
  clearGuardianDeliveriesForChild(altesGeraet.deviceId);
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: neuesGeraet.deviceId, groupId: altesGeraet.deviceId, alId: 'AL-KIND', displayName: 'Mia', fsk_stufe: 6 },
    ]),
  );
  await flushAuditRebind(verwalter, { privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'kaputt' } as JsonWebKey });
  const nachFehlschlag = senderErgebnis().pakete.length;
  const offenNachFehlschlag = hasAuditRebindPending();
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return { nachFehlschlag, offenNachFehlschlag, nachErfolg: senderErgebnis().pakete.length };
}

/** Ein Gerät koppelt, ohne dass etwas offen liegt — es darf kein Paket entstehen. */
export async function koppelnOhneOffenes(): Promise<SenderErgebnis> {
  if (!verwalter || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  localStorage.removeItem('aregoland_pending_guardian_deliveries');
  markDeviceForAuditRebind(neuesGeraet.deviceId);
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return senderErgebnis();
}

// ── Kind-Seite ───────────────────────────────────────────────────────────────

/** Das Ersatzgerät als aktuelles Konto, mit dem Verwalter im Gedächtnis. */
export async function empfaengerAufbauen(): Promise<void> {
  if (!verwalter || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  localStorage.removeItem('aregoland_child_guardian_audit');
  localStorage.removeItem('aregoland_identity');
  const identity = await import('@/app/auth/identity');
  localStorage.setItem(
    'aregoland_identity',
    JSON.stringify({
      deviceId: neuesGeraet.deviceId,
      displayName: 'Mia',
      publicKeyJwk: neuesGeraet.publicKeyJwk,
      privateKeyJwk: neuesGeraet.privateKeyJwk,
      createdAt: '2026-01-01T08:00:00.000Z',
      keyType: 'jwk',
    }),
  );
  identity.setKindStatus(verwalter.deviceId);
}

async function aufloesen(guardianId: string, fallback: JsonWebKey | null): Promise<JsonWebKey | null> {
  if (!fallback) return null;
  const { isKeySelfCertifying } = await import('@/app/lib/learned-identity-keys');
  return (await isKeySelfCertifying(guardianId, fallback)) ? fallback : null;
}

export interface EmpfangWunsch {
  /** Das Paket an ein ANDERES Konto richten. */
  fremdesKonto?: boolean;
  /** Der Liste nach dem Unterschreiben einen Eintrag anhängen. */
  eintragUnterschieben?: boolean;
  /** Vorher denselben Vorgang als frisch geprüfte Handlung ablegen. */
  vorherSchonDa?: boolean;
}

export interface EmpfangErgebnis {
  ok: boolean;
  anzahl: number;
  /** Zeitstempel der abgelegten Einträge — muss der des ECHTEN Vorgangs sein. */
  zeiten: string[];
}

/** Nimmt das zuletzt eingereihte Umhäng-Paket und reicht es der Empfangsseite. */
export async function paketEinreichen(w: EmpfangWunsch = {}): Promise<EmpfangErgebnis> {
  if (!verwalter || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  if (w.vorherSchonDa) {
    recordVerifiedGuardianAction(verwalter.deviceId, VORGANG.kategorie, VORGANG.aktion, VORGANG.timestamp);
  }
  const paket = loadGuardianDeliveries().find(
    (i) => (i.message as { type?: string }).type === 'guardian_audit_rebind',
  );
  if (!paket) throw new Error('kein Umhäng-Paket in der Outbox');
  const msg = { ...(paket.message as Record<string, unknown>) };
  if (w.fremdesKonto) msg.child_id = 'jemand-anders-0001';
  if (w.eintragUnterschieben) {
    msg.entries = [
      ...(msg.entries as unknown[]),
      { kategorie: 'guardian_link', aktion: 'removed_by_guardian', timestamp: '2026-08-21T10:00:00.000Z' },
    ];
  }
  const ok = await acceptGuardianAuditRebind(msg, aufloesen);
  const liste = loadChildGuardianAudit();
  return { ok, anzahl: liste.length, zeiten: liste.map((e) => e.zeitstempel) };
}
