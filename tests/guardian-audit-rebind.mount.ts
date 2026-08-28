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
  dropUnreachableAuditOrphans,
} from '@/app/lib/guardian-audit-notify';
import { saveLinkedChildrenFromServer } from '@/app/lib/guardian-children';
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
  // 1375ao: Die neuen Laeufe fuellen den Cache ueber `saveLinkedChildrenFromServer`,
  // und das pflegt das Alias-Gedaechtnis mit (Namen, AL-ID). Bliebe es zwischen
  // zwei Laeufen stehen, erbte ein spaeterer Lauf Wissen, das er gar nicht
  // aufgebaut hat — und waere moeglicherweise aus dem falschen Grund gruen.
  'aregoland_child_alias_memory',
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

// ── 1375ao: Waisen ohne Abholer ──────────────────────────────────────────────

/**
 * Genau das, was der `auth_ok`-Zweig tut, in seiner Reihenfolge: frische Liste
 * vom Server, Umhäng-Aufträge ableiten, dann die Waisen ohne Abholer wegwerfen.
 *
 * Bewusst über `saveLinkedChildrenFromServer` statt per `localStorage.setItem`
 * wie die älteren Helfer: Nur dieser Weg pflegt das Alias-Gedächtnis mit, und
 * genau daran hängt die Unterscheidung „Gerät entfernt" ↔ „Kind weg". Ein Lauf,
 * der den Speicher von Hand setzt, prüft die Unterscheidung nicht, sondern
 * setzt sie voraus.
 */
function authOkMit(
  rows: { child_id: string; group_id?: string | null; al_id?: string | null }[],
): void {
  saveLinkedChildrenFromServer(rows.map((r) => ({ fsk_stufe: 6, ...r })));
  syncAuditRebindFromState();
  dropUnreachableAuditOrphans(rows.length);
}

function waisenZahl(): number {
  const roh = localStorage.getItem('aregoland_audit_rebind_orphans');
  if (!roh) return 0;
  try {
    const liste = JSON.parse(roh) as { entries?: unknown[] }[];
    return Array.isArray(liste) ? liste.length : 0;
  } catch {
    return 0;
  }
}

/** Kind-Zeile für den Server-Stand. `alId: null` = das Konto hat keine AL-ID. */
function zeile(p: Partei, gruppe: Partei, alId: string | null = 'AL-KIND') {
  return { child_id: p.deviceId, group_id: gruppe.deviceId, al_id: alId };
}

/** Gerät entfernen: retten, dann räumen — die Reihenfolge aus 1375aa. */
function geraetEntfernen(p: Partei): void {
  rescueAuditNotesBeforeDeviceRemoval(p.deviceId);
  clearGuardianDeliveriesForChild(p.deviceId);
}

/**
 * DER FALL AUS 1375ao. Das alte Gerät ist entfernt (Waise liegt), dann endet die
 * Verknüpfung — und der `child_unlinked`-Push geht verloren, der Abschied läuft
 * also NIE. Bis hierher blieb der Satz für immer liegen: Jeder Weg, der Waisen
 * anfasst, braucht eine Person aus `loadLinkedChildPersons()`, und das Kind steht
 * dort nicht mehr.
 */
export async function waiseOhneAbschiedVerwaist(): Promise<{
  nachEntfernen: number;
  nachLoesen: number;
  pakete: number;
}> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  authOkMit([zeile(altesGeraet, altesGeraet), zeile(neuesGeraet, altesGeraet)]);
  geraetEntfernen(altesGeraet);
  const nachEntfernen = waisenZahl();
  // Kein farewellAuditAndClear — der Push ist weg. Der Server meldet das Kind
  // beim nächsten Verbindungsaufbau schlicht nicht mehr.
  authOkMit([]);
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return { nachEntfernen, nachLoesen: waisenZahl(), pakete: senderErgebnis().pakete.length };
}

/**
 * DIE GEGENPROBE, und der Grund, warum das Verwerfen an der Alias-Kette hängt und
 * nicht an „passt gerade keine Person": Ein ENTFERNTES Gerät ist kein gelöstes
 * Kind. Hier kennt der Cache das Ersatzgerät beim Entfernen noch nicht (der
 * Normalfall aus 1375ad, L3) — der Satz muss die Runde trotzdem überleben und
 * danach ganz gewöhnlich ankommen.
 */
export async function entfernenDarfDieWaiseNichtVerwerfen(): Promise<{
  nachAuthOk: number;
  pakete: { ziel: string; anzahl: number; erster: string }[];
}> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  authOkMit([zeile(altesGeraet, altesGeraet)]);
  geraetEntfernen(altesGeraet);
  // Erstes `auth_ok` nach dem Entfernen: nur noch das Ersatzgerät, und die
  // Gruppen-Kennung ist auf es gewandert (`repByHash`).
  authOkMit([zeile(neuesGeraet, neuesGeraet)]);
  const nachAuthOk = waisenZahl();
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return { nachAuthOk, pakete: senderErgebnis().pakete };
}

/**
 * Ein ZWEITES Kind koppelt, während für das erste eine Waise liegt. Der frische
 * Server-Stand nennt beide — die Waise des ersten darf davon nicht berührt
 * werden, und die Ableitung darf für das zweite nichts vormerken.
 */
export async function fremdeKopplungLaesstDieWaiseInRuhe(): Promise<{
  waisen: number;
  pakete: number;
}> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  const zweitesKind = await machePartei();
  authOkMit([zeile(altesGeraet, altesGeraet)]);
  geraetEntfernen(altesGeraet);
  authOkMit([
    zeile(neuesGeraet, neuesGeraet),
    { child_id: zweitesKind.deviceId, group_id: zweitesKind.deviceId, al_id: 'AL-ZWEITES' },
  ]);
  return { waisen: waisenZahl(), pakete: senderErgebnis().pakete.length };
}

/**
 * Die eine Verfassung, in der das Verwerfen zuschlägt, OBWOHL das Kind noch
 * verknüpft ist — und der Beleg, dass dabei nichts Zustellbares verlorengeht.
 *
 * Sie braucht beides zugleich: beim Retten war KEINE AL-ID bekannt UND das
 * Ersatzgerät stand noch nicht im Cache. Dann gibt es lokal keine Klammer mehr
 * zwischen altem und neuem Gerät — der Server liefert keine, die den Wechsel
 * überstünde (die Gruppen-Kennung wandert, 1375ad). Gemessen wird darum in
 * dieser Reihenfolge: ERST zustellen versuchen (0 Pakete, der Satz war schon
 * unerreichbar), DANN verwerfen. Das Verwerfen nimmt also nichts weg, was der
 * Zustellweg noch gefunden hätte — beide fragen dieselbe Erkennung.
 */
export async function ohneAlIdSchonVorDemVerwerfenUnzustellbar(): Promise<{
  paketeVorDemVerwerfen: number;
  waisenVorDemVerwerfen: number;
  waisenDanach: number;
}> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  saveLinkedChildrenFromServer([{ ...zeile(altesGeraet, altesGeraet, null), fsk_stufe: 6 }]);
  geraetEntfernen(altesGeraet);
  saveLinkedChildrenFromServer([{ ...zeile(neuesGeraet, neuesGeraet, null), fsk_stufe: 6 }]);
  // Ohne das Verwerfen: findet der Zustellweg das Kind noch?
  syncAuditRebindFromState();
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  const paketeVorDemVerwerfen = senderErgebnis().pakete.length;
  const waisenVorDemVerwerfen = waisenZahl();
  dropUnreachableAuditOrphans();
  return { paketeVorDemVerwerfen, waisenVorDemVerwerfen, waisenDanach: waisenZahl() };
}

/**
 * Der zweite Weg aus 1375ao: Der Abschied LÄUFT, aber das Kind steht nicht (mehr)
 * im Cache. Bis hierher tat er dann nichts — Einsammeln und Verwerfen hingen
 * beide an `if (person)`, die Bremse kehrte zurück und der Satz blieb liegen.
 *
 * `keyType` steuert, welcher der beiden Zweige gemessen wird: `webauthn` = die
 * Bremse aus 1375al (kein Unterschreiben, Waisen fallen), `jwk` = der volle
 * Abschied (zustellen, dann räumen).
 */
export async function abschiedOhnePersonImCache(
  keyType: 'jwk' | 'webauthn',
): Promise<{ waisen: number; pakete: number; ziele: string[] }> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  authOkMit([zeile(altesGeraet, altesGeraet), zeile(neuesGeraet, altesGeraet)]);
  geraetEntfernen(altesGeraet);
  // Der Aufrufer hat den Cache schon abgebaut (`removeLinkedChildFromCache`),
  // bevor der Abschied drankam — genau der Zustand, den 1375ao gemessen hat.
  // Das Alias-Gedaechtnis faellt mit: `removeLinkedChildFromCache` raeumt es beim
  // Loesen ohnehin. So bleibt dem Abschied nur, was der Waisen-Satz selbst ueber
  // sein Kind gemerkt hat — die haertere Variante.
  localStorage.setItem('aregoland_linked_children', '[]');
  localStorage.removeItem('aregoland_child_alias_memory');
  await farewellAuditAndClear(
    { ...verwalter, keyType },
    { privateKeyJwk: verwalter.privateKeyJwk },
    neuesGeraet.deviceId,
  );
  const e = senderErgebnis();
  return { waisen: waisenZahl(), pakete: e.pakete.length, ziele: e.pakete.map((p) => p.ziel) };
}

// ── 1375aq: Der Weg zum Kind bleibt nach dem Lösen offen ─────────────────────

/**
 * Der Verwalter ist KEIN Verwalter mehr — und das Kind nimmt seine Notiz
 * trotzdem an.
 *
 * Das ist die Hälfte, auf der die Entscheidungen 1375af und 1375al ruhen: Was
 * beim Abschied liegen bleibt, ist „unzugestellt, aber ZUSTELLBAR". Fiele diese
 * Annahme, wäre die Kostenrechnung von Weg 2 keine enge Einschränkung mehr,
 * sondern ein Verlust — und zwar ein stiller.
 *
 * Gemessen wird am echten Riegel (`getVerwalter()` bzw. {@link wasEverVerwalter}):
 * die Kennung fliegt aus den aktuellen Verwaltern, das Gedächtnis bleibt.
 */
export async function paketEinreichenAlsExVerwalter(): Promise<EmpfangErgebnis> {
  const roh = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}') as {
    guardians?: string[];
    guardians_seen?: string[];
  };
  if (!roh.guardians?.length) throw new Error('empfaengerAufbauen() zuerst rufen');
  if (!roh.guardians_seen?.length) throw new Error('das Gedaechtnis fehlt — Riegel waere sinnlos');
  localStorage.setItem('aregoland_identity', JSON.stringify({ ...roh, guardians: [] }));
  return paketEinreichen();
}

/**
 * 1375ao — ein wartender Waisen-Satz muss den Merker halten.
 *
 * Kennt der Cache das frisch gekoppelte Gerät noch nicht, bleibt der Merker
 * liegen (siehe oben) — es sei denn, es liegt beweisbar gar nichts mehr offen.
 * Diese Beweisführung war für die Waisen blind: der Merker fiel, obwohl ein
 * Satz wartete. Aufgefangen hat es nur die Zustands-Ableitung beim nächsten
 * `auth_ok` — deshalb bleibt die Paket-Zahl am Ende in beiden Fassungen gleich,
 * und deshalb misst dieser Lauf den MERKER, nicht das Ergebnis.
 */
export async function waiseHaeltDenMerker(): Promise<{
  offenNachErstemAnlauf: boolean;
  pakete: number;
}> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  authOkMit([zeile(altesGeraet, altesGeraet)]);
  geraetEntfernen(altesGeraet);
  // Nach dem Entfernen liegt KEINE Outbox-Notiz mehr (das Raeumen hat sie
  // genommen, die Rettung haelt nur noch die Beschreibung). Damit haengt die
  // Beweisfuehrung allein an den Waisen — genau der blinde Zweig.
  localStorage.setItem('aregoland_linked_children', '[]');
  markDeviceForAuditRebind(neuesGeraet.deviceId);
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  const offenNachErstemAnlauf = hasAuditRebindPending();
  // Der Cache holt auf — ab hier laeuft alles wie gewohnt.
  authOkMit([zeile(neuesGeraet, neuesGeraet)]);
  await flushAuditRebind(verwalter, { privateKeyJwk: verwalter.privateKeyJwk });
  return { offenNachErstemAnlauf, pakete: senderErgebnis().pakete.length };
}

/**
 * 1375ao — der Fail-safe: Ein leerer CACHE ist nicht dasselbe wie keine Kinder.
 *
 * `loadLinkedChildren()` gibt bei jedem Lesefehler `[]` zurück (gesperrter oder
 * voller Speicher). Für einen Wegwerf-Weg ist genau das die gefährliche
 * Richtung — der Server nennt ein Kind, der Cache liest keines, und die Waise
 * wäre weg, obwohl das Kind verknüpft ist. Hier wird der Lesefehler
 * nachgestellt, indem der Cache nach dem Schreiben geleert wird.
 */
export async function serverNenntKindAberCacheLeer(): Promise<{ waisen: number }> {
  if (!verwalter || !altesGeraet || !neuesGeraet) throw new Error('senderAufbauen() zuerst rufen');
  authOkMit([zeile(altesGeraet, altesGeraet)]);
  geraetEntfernen(altesGeraet);
  saveLinkedChildrenFromServer([{ ...zeile(neuesGeraet, neuesGeraet), fsk_stufe: 6 }]);
  localStorage.setItem('aregoland_linked_children', '[]'); // der Lesefehler
  dropUnreachableAuditOrphans(1); // … der Server hatte aber EIN Kind gemeldet
  return { waisen: waisenZahl() };
}
